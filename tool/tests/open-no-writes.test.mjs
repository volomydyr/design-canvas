/**
 * A frame's Open replays its presses without saving anything, and leaves the person's own browser data alone:
 *
 *   1. On the web, every press the replay makes runs under the capture's save rules (`writeVerdict`, `socketWriteVerdict` in
 *      network.mjs): a POST by fetch, XHR or beacon, a GraphQL mutation, a native form post, a worker's post and a save on the
 *      app's socket never reach the app while the frame replays; a GraphQL read does.
 *   2. The page runs on the canvas server's own address, never the app's: what the replay presses (an "erase everything" included)
 *      never touches the localStorage or IndexedDB the person keeps on the app's address, and the canvas's own record on its address
 *      survives the fresh Open and the app's own clear().
 *   3. Once the steps are done the page is the app again: the person's own press saves, and the page says so in one line.
 *   4. On a phone or tablet, the replayed presses run under the in-app save guard, and an app whose saves cannot be stopped there
 *      gets no presses at all.
 *
 *   CANVAS_TEST_PROJECT is not needed: playwright comes from the skill's own node_modules.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import vm from "node:vm";
import { pathToFileURL } from "node:url";

import { createFakeDriver, fakeClock } from "../drivers/fake.mjs";
import { NO_SKILL_DEPS, SKILL, TOOL } from "./skill-tools.mjs";

const made = [];
const scratch = (name) => {
  const dir = mkdtempSync(path.join(tmpdir(), `open-no-writes-${name}-`));
  made.push(dir);
  return realpathSync(dir);
};
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

const chromium = (() => {
  try {
    return createRequire(path.join(SKILL, "package.json"))("playwright").chromium;
  } catch {
    return null;
  }
})();
const inBrowser = { skip: NO_SKILL_DEPS || !chromium, timeout: 120_000 };

/* ------------------------------------------------------------------ the app: a page whose buttons save in every way a page can */

const PAGE = `<!doctype html><html><head><meta charset="utf-8"><title>Notes</title></head><body>
<h1>Notes</h1>
<p id="out"></p>
<button id="b-save">Save</button>
<button id="b-xhr">Save by XHR</button>
<button id="b-rename">Rename</button>
<button id="b-load">Load</button>
<button id="b-beacon">Beacon</button>
<button id="b-worker">Worker save</button>
<button id="b-join">Join</button>
<button id="b-post">Post</button>
<button id="b-erase">Erase everything</button>
<form method="post" action="/api/form"><input name="t" value="x"><button type="submit">Send form</button></form>
<script>
  const say = (line) => { document.getElementById("out").textContent += line + ". "; };
  const on = (id, fn) => document.getElementById(id).addEventListener("click", fn);
  on("b-save", () => fetch("/api/save", { method: "POST", body: "{}" }).then(() => say("saved"), () => say("save failed")));
  on("b-xhr", () => { const x = new XMLHttpRequest(); x.open("POST", "/api/items"); x.onload = () => say("xhr saved"); x.onerror = () => say("xhr failed"); x.send("{}"); });
  on("b-rename", () => fetch("/graphql", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ query: "mutation Rename { rename }" }) }).then(() => say("renamed"), () => say("rename failed")));
  on("b-load", () => fetch("/graphql", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ query: "query Load { notes }" }) }).then(() => say("loaded"), () => say("load failed")));
  on("b-beacon", () => { navigator.sendBeacon("/api/beacon", "b"); say("beacon sent"); });
  on("b-worker", () => {
    const code = 'fetch(new URL("/api/worker", self.location.origin), { method: "POST", body: "w" }).then((r) => postMessage(r.ok ? "worker saved" : "worker held"), () => postMessage("worker failed"));';
    const worker = new Worker(URL.createObjectURL(new Blob([code], { type: "text/javascript" })));
    worker.onmessage = (event) => say(event.data);
  });
  let socket = null;
  const connect = () => {
    socket = new WebSocket((location.protocol === "https:" ? "wss://" : "ws://") + location.host + "/socket/websocket");
    socket.onopen = () => say("connected");
    socket.onmessage = (event) => { if (/phx_reply/.test(event.data) && /error/.test(event.data)) say("post refused"); };
  };
  connect();
  on("b-join", () => socket.send(JSON.stringify(["1", "1", "room:1", "phx_join", {}])));
  on("b-post", () => socket.send(JSON.stringify(["1", "2", "room:1", "event", { event: "save", value: 1 }])));
  const notes = indexedDB.open("notes", 1);
  notes.onupgradeneeded = () => notes.result.createObjectStore("notes");
  notes.onsuccess = () => {
    const get = notes.result.transaction("notes").objectStore("notes").get("one");
    get.onsuccess = () => {
      say(get.result ? "found note" : "no note");
      notes.result.close();
    };
  };
  window.addNote = () =>
    new Promise((done) => {
      const ask = indexedDB.open("notes", 1);
      ask.onsuccess = () => {
        const tx = ask.result.transaction("notes", "readwrite");
        tx.objectStore("notes").put("left by an earlier Open", "one");
        tx.oncomplete = () => (ask.result.close(), done());
      };
    });
  on("b-erase", () => {
    localStorage.clear();
    indexedDB.deleteDatabase("notes");
    say("erased");
  });
</script></body></html>`;

/** The app: records every request and every message its socket gets. */
async function startApp() {
  const seen = [];
  const messages = [];
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      seen.push({ method: req.method, url: req.url, body, cookie: req.headers.cookie ?? "" });
      if (req.url === "/" || req.url.startsWith("/?")) {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        return res.end(PAGE);
      }
      if (req.url === "/api/form") {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        return res.end("<html><head></head><body>Form received</body></html>");
      }
      res.writeHead(200, { "content-type": "application/json", "access-control-allow-origin": "*" });
      res.end(JSON.stringify({ data: { ok: true } }));
    });
  });
  /* A websocket that records the text frames the page sends (the least of RFC 6455: masked frames up to 64 KiB). */
  server.on("upgrade", (req, socket) => {
    const accept = createHash("sha1").update(`${req.headers["sec-websocket-key"]}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest("base64");
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    let buffer = Buffer.alloc(0);
    socket.on("data", (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      for (;;) {
        if (buffer.length < 2) return;
        const opcode = buffer[0] & 0x0f;
        let length = buffer[1] & 0x7f;
        let at = 2;
        if (length === 126) {
          if (buffer.length < 4) return;
          length = buffer.readUInt16BE(2);
          at = 4;
        }
        if (buffer.length < at + 4 + length) return;
        const mask = buffer.subarray(at, at + 4);
        const payload = Buffer.from(buffer.subarray(at + 4, at + 4 + length)).map((byte, index) => byte ^ mask[index % 4]);
        buffer = buffer.subarray(at + 4 + length);
        if (opcode === 1) messages.push(payload.toString("utf8"));
        if (opcode === 8) return socket.end();
      }
    });
    socket.on("error", () => {});
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  return { url: `http://127.0.0.1:${server.address().port}`, seen, messages, close: () => server.close() };
}

const WRITE_STEPS = [
  { waitText: "connected" },
  { click: "Join" },
  { click: "Save" },
  { click: "Save by XHR" },
  { click: "Rename" },
  { click: "Load" },
  { click: "Beacon" },
  { click: "Worker save" },
  { click: "Post" },
  { click: "Send form" },
];
const SCREENS = [
  { id: "saves", label: "Every save", route: "/", steps: WRITE_STEPS },
  { id: "erased", label: "Erased", route: "/", steps: [{ click: "Erase everything" }] },
  { id: "plain", label: "Plain", route: "/" },
];

function project(appUrl, { network = null, settings = {} } = {}) {
  const root = scratch("project");
  mkdirSync(path.join(root, "design-canvas", "project"), { recursive: true });
  const canvas = { title: "T", note: "n", viewport: { w: 800, h: 600 }, ...(network ? { network } : {}), flows: [{ id: "a", title: "A", screens: SCREENS, edges: [] }] };
  writeFileSync(path.join(root, "design-canvas", "project", "flows.ts"), `export const CANVASES = ${JSON.stringify({ main: canvas })};\n`);
  writeFileSync(path.join(root, "design-canvas", "settings.json"), JSON.stringify({ appUrl, ...settings }));
  return root;
}

/** The canvas server, in this process, on a port of its own, on this machine's name (the app is on 127.0.0.1). */
async function canvasServer(root) {
  const { canvasApp, listenAnyPort } = await import(pathToFileURL(path.join(TOOL, "server", "app.mjs")).href);
  const canvas = await canvasApp({ projectRoot: root });
  const listening = await listenAnyPort(canvas.handle, canvas.upgrade);
  return { url: `http://localhost:${listening.port}`, canvas, stop: async () => (await listening.close(), canvas.stop()) };
}

/** A second canvas server's handler, not listening: for requests answered in the process. */
async function canvasApp(root) {
  const { canvasApp: make } = await import(pathToFileURL(path.join(TOOL, "server", "app.mjs")).href);
  const canvas = await make({ projectRoot: root });
  return { canvas, stop: () => canvas.stop() };
}

/** A person's browser: no write guard, no route, nothing a test adds; only `webdriver` read as a person's browser reads it. */
async function personContext(browser) {
  const context = await browser.newContext({ viewport: { width: 800, height: 600 } });
  await context.addInitScript(() => Object.defineProperty(Navigator.prototype, "webdriver", { get: () => false, configurable: true }));
  return context;
}

const replayed = (page) => page.waitForFunction(() => window.__designCanvasReplay?.done === true || Boolean(window.__designCanvasReplay?.problem), null, { timeout: 60_000 });
const writesIn = (seen) => seen.filter((one) => !["GET", "HEAD", "OPTIONS"].includes(one.method)).map((one) => `${one.method} ${one.url} ${one.body.includes("mutation") ? "mutation" : one.body.includes("query") ? "query" : ""}`.trim());

/* ------------------------------------------------------------------ 1 and 3. saves on the web */

test("in a person's browser, a frame's Open replays its presses and nothing it presses reaches the app as a save; then the person's own presses do", inBrowser, async () => {
  const app = await startApp();
  const root = project(app.url);
  const server = await canvasServer(root);
  const browser = await chromium.launch();
  try {
    const context = await personContext(browser);
    const page = await context.newPage();
    await page.goto(`${server.url}/?design-canvas-open=main~saves`);
    await replayed(page);
    /* A worker's post and a beacon arrive a moment later, if at all. */
    await page.waitForTimeout(1500);
    const report = await page.evaluate(() => window.__designCanvasReplay);
    assert.equal(report.problem, null, `the replay ran every step: ${report.problem}`);
    assert.deepEqual(writesIn(app.seen), ["POST /graphql query"], "only the GraphQL read reached the app while the frame replayed");
    assert.equal(new URL(page.url()).pathname, "/", "the native form post was held, so the page stayed where the steps left it");
    assert.deepEqual(app.messages.map((one) => JSON.parse(one)[3]), ["phx_join"], "the socket's join passed, its save was held");
    const shown = await page.textContent("#out");
    assert.match(shown, /save failed/, "the page met the failure the capture's page met");
    assert.match(shown, /post refused/, "the held socket save got the protocol's error reply");
    assert.match(shown, /loaded/, "a read is a read");

    /* The hand-over: the page is the app again, and says so. */
    assert.equal(report.handedOver, true, "the replay hands the page to the person once its steps are done");
    assert.match(String(report.note ?? ""), /live app/i, "one plain line tells the person the page is the live app now");
    assert.doesNotMatch(await page.evaluate(() => document.cookie), /design-canvas-replay=/, "nothing marks the person's own requests as the replay's");
    await page.click("#b-save");
    await page.click("#b-post");
    await page.waitForTimeout(800);
    assert.ok(writesIn(app.seen).includes("POST /api/save"), `the person's own Save reached the app: ${JSON.stringify(writesIn(app.seen))}`);
    assert.deepEqual(app.messages.map((one) => JSON.parse(one)[3]), ["phx_join", "event"], "the person's own socket save reached the app");
  } finally {
    await browser.close();
    await server.stop();
    app.close();
  }
});

test("a canvas that declares writes allowed (a throwaway sandbox) still saves nothing while its frame replays, then saves for the person", inBrowser, async () => {
  const app = await startApp();
  const root = project(app.url, { network: [{ writes: "allow" }] });
  const server = await canvasServer(root);
  const browser = await chromium.launch();
  try {
    const page = await (await personContext(browser)).newPage();
    await page.goto(`${server.url}/?design-canvas-open=main~saves`);
    await replayed(page);
    await page.waitForTimeout(1500);
    assert.deepEqual(writesIn(app.seen), ["POST /graphql query"], "Open never saves, on a sandbox canvas too");
    assert.equal(await page.evaluate(() => window.__designCanvasReplay.handedOver), true);
    await page.click("#b-save");
    await page.waitForTimeout(500);
    assert.ok(writesIn(app.seen).includes("POST /api/save"), "the person's own Save after the hand-over reaches the app");
  } finally {
    await browser.close();
    await server.stop();
    app.close();
  }
});

/* ------------------------------------------------------------------ 1. the canvas server's own hold, for what no page patch sees */

test("the canvas server holds a save that carries the replay's mark, whatever sent it, and lets reads and unmarked saves through", async () => {
  const app = await startApp();
  const root = project(app.url, { settings: { allowWrites: ["/api/session"] } });
  const server = await canvasServer(root);
  const ask = (address, init = {}) =>
    server.canvas.answer(new Request(`http://localhost:4100${address}`, { ...init, headers: { host: "localhost:4100", ...(init.headers ?? {}) } }));
  try {
    const opened = await ask("/?design-canvas-open=main~saves", { headers: { "sec-fetch-mode": "navigate", "sec-fetch-site": "none" } });
    assert.equal(opened.status, 200);
    const mark = opened.headers.getSetCookie().find((one) => one.startsWith("design-canvas-replay="));
    assert.ok(mark, "a fresh Open whose frame presses marks the browser while its replay runs");
    const cookie = mark.split(";")[0];
    const before = app.seen.length;
    const held = await ask("/api/save", { method: "POST", body: "{}", headers: { cookie } });
    assert.equal(held.status, 503, "a marked save is answered here");
    const mutation = await ask("/graphql", { method: "POST", body: JSON.stringify({ query: "mutation Rename { rename }" }), headers: { cookie, "content-type": "application/json" } });
    assert.equal(mutation.status, 503, "a marked GraphQL mutation too");
    assert.equal(app.seen.length, before, "neither reached the app");
    const read = await ask("/graphql", { method: "POST", body: JSON.stringify({ query: "query Load { notes }" }), headers: { cookie, "content-type": "application/json" } });
    assert.equal(read.status, 200, "a marked GraphQL read goes on");
    assert.match(app.seen.at(-1).body, /query Load/, "with its body intact");
    assert.equal((await ask("/api/session", { method: "POST", body: "{}", headers: { cookie } })).status, 200, "an address the project lists in allowWrites goes on");
    assert.equal((await ask("/api/save", { method: "POST", body: "{}" })).status, 200, "an unmarked save is the person's own");
    assert.equal((await ask("/api/save", { method: "POST", body: "{}", headers: { cookie: "design-canvas-replay=forged" } })).status, 200, "a mark the server never gave holds nothing");
    const sandbox = canvasApp(project(app.url, { network: [{ writes: "allow" }] }));
    const sandboxed = await (await sandbox).canvas.answer(
      new Request("http://localhost:4100/?design-canvas-open=main~saves", { headers: { host: "localhost:4100", "sec-fetch-mode": "navigate", "sec-fetch-site": "none" } }),
    );
    assert.ok(sandboxed.headers.getSetCookie().some((one) => one.startsWith("design-canvas-replay=")), "a sandbox canvas's replay is marked too: Open never saves");
    (await sandbox).stop();
    const plain = await ask("/?design-canvas-open=main~plain", { headers: { "sec-fetch-mode": "navigate", "sec-fetch-site": "none" } });
    assert.equal(plain.headers.getSetCookie().find((one) => one.startsWith("design-canvas-replay=")), undefined, "a frame with no presses replays nothing, so nothing is marked");
  } finally {
    await server.stop();
    app.close();
  }
});

/* ------------------------------------------------------------------ 1. one verdict, in the page and in the tools */

test("the page's save verdicts are the tools' own functions: the same answers for the same requests and socket messages", async () => {
  const network = await import(pathToFileURL(path.join(TOOL, "network.mjs")).href);
  assert.equal(typeof network.PAGE_VERDICTS, "string", "network.mjs gives the page its verdicts as script text");
  const page = vm.runInNewContext(`(${network.PAGE_VERDICTS})`, { URL, TextDecoder, JSON, Set, Array, Object, String, Number, RegExp });
  const request = (method, href, body = null) => ({ method: () => method, url: () => href, postData: () => body });
  const requests = [
    ["POST", "http://localhost:3000/api/save", "{}"],
    ["GET", "http://localhost:3000/api/notes", null],
    ["POST", "http://localhost:3000/graphql", JSON.stringify({ query: "mutation Rename { rename }" })],
    ["POST", "http://localhost:3000/graphql", JSON.stringify({ query: "query Load { notes }" })],
    ["GET", "http://localhost:3000/graphql?query=mutation%20X%20%7B%20x%20%7D", null],
    ["POST", "http://localhost:3000/graphql", JSON.stringify({ operationName: "Persisted", extensions: {} })],
    ["POST", "http://localhost:3000/api/session/refresh", "{}"],
    ["PUT", "https://api.elsewhere.test/v1/notes/1", "{}"],
  ];
  for (const [method, href, body] of requests)
    for (const allowed of [[], ["/api/session"]])
      assert.deepEqual(
        JSON.parse(JSON.stringify(page.writeVerdict(request(method, href, body), { allowed }))),
        network.writeVerdict(request(method, href, body), { allowed }),
        `${method} ${href} ${allowed}`,
      );
  const messages = [
    ["ws://localhost:3000/socket/websocket", JSON.stringify(["1", "2", "room:1", "event", { event: "save" }])],
    ["ws://localhost:3000/socket/websocket", JSON.stringify(["1", "1", "room:1", "phx_join", {}])],
    ["ws://localhost:3000/graphql", JSON.stringify({ id: "1", type: "subscribe", payload: { query: "mutation Add { add }" } })],
    ["ws://localhost:3000/graphql", JSON.stringify({ id: "1", type: "subscribe", payload: { query: "subscription Feed { feed }" } })],
    ["ws://localhost:3000/socket.io/?EIO=4&transport=websocket", '42["save",{"a":1}]'],
    ["ws://localhost:3000/cable", JSON.stringify({ command: "message", identifier: "{}", data: JSON.stringify({ action: "speak" }) })],
    ["ws://localhost:3000/_blazor?id=1", new Uint8Array([0x95, ...Buffer.from("BeginInvokeDotNetFromJS")])],
  ];
  for (const [href, message] of messages) {
    assert.equal(page.socketWatched(new URL(href)), network.socketWatched(new URL(href)), href);
    assert.deepEqual(JSON.parse(JSON.stringify(page.socketWriteVerdict(new URL(href), message, {}))), network.socketWriteVerdict(new URL(href), message, {}), `${href} ${message}`);
  }
});

/* ------------------------------------------------------------------ 2. the person's own data */

test("an Open that erases everything touches neither the person's data on the app's address nor the canvas's own record on its address", inBrowser, async () => {
  const app = await startApp();
  const root = project(app.url);
  const server = await canvasServer(root);
  const browser = await chromium.launch();
  try {
    const context = await personContext(browser);
    const page = await context.newPage();
    /* The person's own notes, kept by the app on its own address, in localStorage and in IndexedDB. */
    await page.goto(app.url);
    await page.evaluate(
      () =>
        new Promise((done) => {
          localStorage.setItem("notes.v1", "mine");
          const ask = indexedDB.open("notes", 1);
          ask.onupgradeneeded = () => ask.result.createObjectStore("notes");
          ask.onsuccess = () => {
            const tx = ask.result.transaction("notes", "readwrite");
            tx.objectStore("notes").put("my note", "one");
            tx.oncomplete = () => (ask.result.close(), done());
          };
        }),
    );
    /* The canvas's own record on its address (the last hand-off), and an earlier Open's leftovers there. */
    await page.goto(`${server.url}/api/design-canvas/server`);
    await page.evaluate(() => {
      localStorage.setItem("design-canvas:handed-off:main", JSON.stringify({ ids: ["c1"], summary: "One note", outcome: "sent" }));
      localStorage.setItem("notes.v1", "left by an earlier Open");
    });

    await page.goto(`${server.url}/?design-canvas-open=main~erased`);
    await replayed(page);
    assert.match(await page.textContent("#out"), /erased/, "the frame's erase was replayed");
    assert.equal(await page.evaluate(() => location.origin), server.url, "Open runs on the canvas server's address, not the app's");
    assert.equal(await page.evaluate(() => localStorage.getItem("design-canvas:handed-off:main")), JSON.stringify({ ids: ["c1"], summary: "One note", outcome: "sent" }), "the canvas's own record on its address survives the Open and the app's clear()");
    assert.equal(await page.evaluate(() => localStorage.getItem("notes.v1")), null, "the app's keys on the canvas's address start from the capture's storage, as before");

    await page.goto(app.url);
    assert.equal(await page.evaluate(() => localStorage.getItem("notes.v1")), "mine", "the person's localStorage on the app's address is untouched");
    const note = await page.evaluate(
      () =>
        new Promise((done) => {
          const ask = indexedDB.open("notes", 1);
          ask.onsuccess = () => {
            const get = ask.result.transaction("notes").objectStore("notes").get("one");
            get.onsuccess = () => (ask.result.close(), done(get.result ?? null));
            get.onerror = () => done(null);
          };
          ask.onerror = () => done(null);
        }),
    );
    assert.equal(note, "my note", "the person's IndexedDB on the app's address is untouched");
  } finally {
    await browser.close();
    await server.stop();
    app.close();
  }
});

test("a fresh Open starts IndexedDB on the canvas's address from nothing, as the capture's browser does, and keeps the canvas's own databases", inBrowser, async () => {
  const app = await startApp();
  const root = project(app.url);
  const server = await canvasServer(root);
  const browser = await chromium.launch();
  const names = (page) => page.evaluate(async () => (await indexedDB.databases()).map((one) => one.name).sort());
  try {
    const page = await (await personContext(browser)).newPage();
    /* An earlier Open: the app kept a note in IndexedDB on the canvas's address. */
    await page.goto(`${server.url}/?design-canvas-open=main~plain`);
    await page.waitForFunction(() => /note/.test(document.getElementById("out").textContent));
    await page.evaluate(() => window.addNote());
    /* A database the replay never saw opened, and one of the canvas's own, on the same address. */
    await page.goto(`${server.url}/api/design-canvas/server`);
    await page.evaluate(
      () =>
        Promise.all(
          ["unseen", "design-canvas-kept"].map(
            (name) =>
              new Promise((done) => {
                const ask = indexedDB.open(name, 1);
                ask.onupgradeneeded = () => ask.result.createObjectStore("s");
                ask.onsuccess = () => (ask.result.close(), done());
              }),
          ),
        ),
    );
    assert.deepEqual(await names(page), ["design-canvas-kept", "notes", "unseen"]);

    await page.goto(`${server.url}/?design-canvas-open=main~plain`);
    await page.waitForFunction(() => /note/.test(document.getElementById("out").textContent));
    assert.match(await page.textContent("#out"), /no note/, "the app's own database starts empty, as in the capture");
    await page.waitForTimeout(500);
    assert.deepEqual(await names(page), ["design-canvas-kept", "notes"], "every other database of the app is gone; the canvas's own stays");
  } finally {
    await browser.close();
    await server.stop();
    app.close();
  }
});

/* ------------------------------------------------------------------ 4. on a phone or tablet */

const SHOP = {
  title: "Shop",
  note: "n",
  viewport: { w: 402, h: 874 },
  flows: [{ id: "f", title: "F", screens: [{ id: "home", label: "Home", route: "/" }, { id: "home-filter", label: "Filter", route: "/", steps: [{ click: "Filter" }], network: [{ hold: "query Products" }] }], edges: [] }],
};
const node = (id, role, label) => ({ id, tag: null, role, label, value: null, hint: null, box: { x: 16, y: 60, w: 120, h: 40 }, actions: role === "button" ? ["tap"] : [], enabled: true, selected: false, focused: false, surface: null });
const HOME = { route: "/", surfaces: [], nodes: [node("h", "heading", "Products"), node("f", "button", "Filter")] };
const FILTER = { route: "/", surfaces: [{ role: "sheet", title: "Filter" }], nodes: [...HOME.nodes, node("a", "button", "Apply")] };

async function deviceCanvas(settings, files = {}) {
  const root = scratch("device");
  for (const [name, text] of Object.entries(files)) writeFileSync(path.join(root, name), text);
  mkdirSync(path.join(root, "design-canvas", "project"), { recursive: true });
  writeFileSync(path.join(root, "design-canvas", "project", "flows.ts"), `export const CANVASES = ${JSON.stringify({ shop: SHOP })};\n`);
  writeFileSync(path.join(root, "design-canvas", "settings.json"), JSON.stringify(settings));
  const phone = { id: "PHONE-1", name: "iPhone 17 Pro", booted: true };
  const device = {
    platform: "ios",
    async pick() {
      return { ok: true, device: { ...phone }, devices: [{ ...phone }] };
    },
    async shown() {
      return [];
    },
    at() {
      return device;
    },
    async window() {
      return { ok: true };
    },
    async front() {
      return { ok: true };
    },
  };
  const drivers = [];
  const { canvasApp } = await import(pathToFileURL(path.join(TOOL, "server", "app.mjs")).href);
  const app = await canvasApp({
    projectRoot: root,
    deviceTools: {
      deviceFor: () => device,
      openDriver: async () => {
        const driver = createFakeDriver({ states: { home: HOME, filter: FILTER }, routes: { "/": "home" }, on: [{ in: "home", node: "Filter", action: "tap", go: "filter" }] });
        drivers.push(driver);
        return driver;
      },
      openInSimulator: async () => ({ ok: true }),
      simulatorIcon: async () => null,
      clock: fakeClock(),
    },
  });
  const press = async (to) => {
    const log = console.log;
    console.log = () => {};
    try {
      return await (
        await app.answer(new Request(`http://localhost:4100/api/design-canvas/open-in-simulator?to=${encodeURIComponent(to)}`, { method: "POST", headers: { host: "localhost:4100", origin: "http://localhost:4100" } }))
      ).json();
    } finally {
      console.log = log;
    }
  };
  return { app, drivers, press };
}

test("on a phone, a frame's presses replay under the in-app save guard; a frame with no presses opens as the person's", async () => {
  const one = await deviceCanvas({ platform: "ios", simulator: { driver: "xcuitest" }, backendSafe: true });
  try {
    assert.equal((await one.press("/?design-canvas-open=shop~home-filter")).ok, true);
    const opened = one.drivers[0].calls.find((call) => call.op === "open");
    assert.equal(opened.person, false, "the presses run as the tools' own: the app's save guard on, as in the capture");
    assert.ok(one.drivers[0].calls.some((call) => call.op === "act"), "the presses were replayed");
    assert.equal((await one.press("/?design-canvas-open=shop~home")).ok, true);
    assert.equal(one.drivers[1].calls.find((call) => call.op === "open").person, true, "nothing to press: the app opens as the person's");
  } finally {
    one.app.stop();
  }
});

test("on a phone whose app's saves cannot be stopped there, Open presses nothing and says why", async () => {
  /* An app that saves through Firebase, which the in-app guard does not see. */
  const one = await deviceCanvas({ platform: "ios", simulator: { driver: "xcuitest" } }, { Podfile: "target 'Shop' do\n  pod 'Firebase/Firestore'\nend\n" });
  try {
    const answer = await one.press("/?design-canvas-open=shop~home-filter");
    assert.equal(answer.ok, false);
    assert.match(answer.why, /backendSafe/);
    assert.equal(one.drivers[0]?.calls.some((call) => call.op === "act") ?? false, false, "not one press reached the app");
  } finally {
    one.app.stop();
  }
});
