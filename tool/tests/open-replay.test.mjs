/**
 * The app passed through the canvas server, and a frame's state replayed in it (tool/server/proxy.mjs, open-replay.js): which
 * frame an Open names, what the replay is given, where the script goes, and the pass-through itself against a small local app.
 * The replay script itself runs in a browser, when one is installed.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { CAMERA_FEED_PATH, CAMERA_FEED_REMEDY, cameraFeedFile, cameraFeedProblem, canvasOwn, frameFor, OPEN_PARAM, openData, openedBy, passThrough, withReplay } from "../server/proxy.mjs";
import { replayedAddress } from "../live-pass.mjs";
import { NO_SKILL_DEPS as NO_ESBUILD } from "./skill-tools.mjs";

const canvases = {
  trips: {
    network: [{ writes: "abort" }, { answer: "Plan", data: { items: [1] } }],
    flows: [{ id: "buy", title: "Buy", screens: [{ id: "plan-open", route: "/plan", steps: [{ click: "Open plan", role: "button" }], network: [{ answer: "Plan", data: { items: [] } }, { hold: "/api/price" }] }], edges: [] }],
  },
};

test("an Open names a frame as canvas~frame, and nothing else", () => {
  assert.equal(frameFor(canvases, "trips~plan-open").screen.id, "plan-open");
  assert.equal(frameFor(canvases, "trips~missing"), null);
  assert.equal(frameFor(canvases, "nope~plan-open"), null);
  assert.equal(frameFor(canvases, "plan-open"), null);
});

test("the replay gets the frame's steps, its rules over the canvas's, and the capture's storage", () => {
  const root = mkdtempSync(path.join(tmpdir(), "open-replay-"));
  const canvasDir = path.join(root, "design-canvas");
  mkdirSync(canvasDir);
  writeFileSync(path.join(root, "session.json"), JSON.stringify({ cookies: [], origins: [{ origin: "http://localhost:3000", localStorage: [{ name: "token", value: "t" }] }, { origin: "https://elsewhere.test", localStorage: [{ name: "other", value: "x" }] }] }));
  writeFileSync(path.join(canvasDir, "dismiss.json"), JSON.stringify({ "*": [{ localStorage: { tour: "done" } }], trips: [{ localStorage: { promo: { seen: true } } }] }));
  const data = openData({ canvasDir, settings: { storageState: "session.json" }, appUrl: "http://localhost:3000", frame: frameFor(canvases, "trips~plan-open") });
  assert.deepEqual(data.steps, [{ click: "Open plan", role: "button" }]);
  assert.deepEqual(data.network.map((rule) => [rule.kind, rule.op, rule.data]), [["answer", "Plan", { items: [] }], ["hold", "/api/price", undefined]]);
  assert.deepEqual(data.storage, { token: "t", tour: "done", promo: '{"seen":true}' });
});

test("a project whose pages film gives the replay its camera clip, only a .mjpeg or .y4m inside the project", () => {
  const root = mkdtempSync(path.join(tmpdir(), "open-camera-"));
  const canvasDir = path.join(root, "design-canvas");
  mkdirSync(canvasDir);
  writeFileSync(path.join(canvasDir, "feed.mjpeg"), "x");
  writeFileSync(path.join(root, "notes.txt"), "x");
  const frame = frameFor(canvases, "trips~plan-open");
  const appUrl = "http://localhost:3000";
  assert.deepEqual(openData({ canvasDir, settings: { cameraFeed: "design-canvas/feed.mjpeg" }, appUrl, frame }).camera, { url: CAMERA_FEED_PATH });
  for (const cameraFeed of [undefined, "design-canvas/missing.mjpeg", "notes.txt", "../outside.mjpeg", path.join(tmpdir(), "elsewhere.y4m")])
    assert.equal(openData({ canvasDir, settings: { cameraFeed }, appUrl, frame }).camera, undefined, String(cameraFeed));
  assert.equal(cameraFeedFile(canvasDir, { cameraFeed: path.join(canvasDir, "feed.mjpeg") }), realpathSync(path.join(canvasDir, "feed.mjpeg")), "an absolute path inside the project counts");
});

test("a clip's real path decides: a link that leads outside the project, or to another kind of file, is no clip, and says why", () => {
  const root = mkdtempSync(path.join(tmpdir(), "open-camera-link-"));
  const canvasDir = path.join(root, "design-canvas");
  mkdirSync(canvasDir);
  const outside = mkdtempSync(path.join(tmpdir(), "open-camera-outside-"));
  writeFileSync(path.join(outside, "secret.txt"), "x");
  writeFileSync(path.join(outside, "far.mjpeg"), "x");
  writeFileSync(path.join(root, "notes.txt"), "x");
  writeFileSync(path.join(canvasDir, "real.mjpeg"), "x");
  symlinkSync(path.join(outside, "secret.txt"), path.join(canvasDir, "to-secret.mjpeg"));
  symlinkSync(path.join(outside, "far.mjpeg"), path.join(canvasDir, "to-far.mjpeg"));
  symlinkSync(path.join(root, "notes.txt"), path.join(canvasDir, "to-notes.mjpeg"));
  symlinkSync(path.join(canvasDir, "real.mjpeg"), path.join(canvasDir, "to-real.mjpeg"));
  const why = (cameraFeed) => cameraFeedProblem(canvasDir, { cameraFeed });
  assert.equal(why(undefined), null, "no clip named is no problem");
  assert.equal(why("design-canvas/to-real.mjpeg"), null);
  assert.equal(cameraFeedFile(canvasDir, { cameraFeed: "design-canvas/to-real.mjpeg" }), realpathSync(path.join(canvasDir, "real.mjpeg")));
  assert.match(why("design-canvas/to-secret.mjpeg"), /not inside the project/);
  assert.match(why("design-canvas/to-far.mjpeg"), /not inside the project/);
  assert.match(why("design-canvas/to-notes.mjpeg"), /not a \.mjpeg or \.y4m/);
  assert.match(why("design-canvas/gone.mjpeg"), /does not exist/);
  assert.match(why("design-canvas/real.mp4"), /must name a \.mjpeg or \.y4m file/);
  for (const cameraFeed of ["design-canvas/to-secret.mjpeg", "design-canvas/to-far.mjpeg", "design-canvas/to-notes.mjpeg"]) assert.equal(cameraFeedFile(canvasDir, { cameraFeed }), null, cameraFeed);
  assert.match(CAMERA_FEED_REMEDY, /"cameraFeed"/);
  assert.match(CAMERA_FEED_REMEDY, /ffmpeg -loop 1 -i <photo>/);
});

test("a pinned frame's Open replays its steps on the pinned page, as the capture takes it; a pin alone presses nothing", () => {
  const pinned = { trips: { flows: [{ id: "f", screens: [{ id: "held", route: "/plan", state: "open", steps: [{ click: "Open plan" }] }, { id: "pin", route: "/plan", state: "open" }] }] } };
  const open = (id) => openData({ canvasDir: mkdtempSync(path.join(tmpdir(), "open-pin-")), settings: {}, appUrl: "http://localhost:3000", frame: frameFor(pinned, `trips~${id}`) });
  assert.deepEqual(open("held").steps, [{ click: "Open plan" }]);
  assert.deepEqual(open("pin").steps, []);
});

test("the live check visits the address the viewer's Open links: every frame through the canvas server, a pinned one with its pin", () => {
  const where = { slug: "trips", canvasBase: "http://localhost:4100", base: "http://localhost:3000" };
  const pressed = { id: "plan-open", route: "/plan", steps: [{ click: "Open plan" }] };
  assert.equal(replayedAddress(pressed, where), "http://localhost:4100/plan?design-canvas-open=trips~plan-open");
  assert.equal(replayedAddress({ id: "plain", route: "/plan?camera=none" }, where), "http://localhost:4100/plan?camera=none&design-canvas-open=trips~plain");
  assert.equal(replayedAddress({ ...pressed, state: "open" }, where), "http://localhost:4100/plan?canvas=open&design-canvas-open=trips~plan-open");
  assert.equal(replayedAddress({ ...pressed, opens: "/plan/open" }, where), null);
  assert.equal(replayedAddress(pressed, { ...where, canvasBase: "http://localhost:3000" }), null, "a canvas on the app's own address replays nothing");
  assert.equal(replayedAddress(pressed, { ...where, canvasBase: "http://127.0.0.1:4100" }), "http://localhost:4100/plan?design-canvas-open=trips~plan-open", "on the app's host name");
});

test("through the canvas server, every page of a filming project gets the camera, and the clip is served", async () => {
  const app = http.createServer((req, res) => {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end("<html><head></head><body>Camera page</body></html>");
  });
  await new Promise((done) => app.listen(0, "127.0.0.1", done));
  const root = mkdtempSync(path.join(tmpdir(), "open-films-"));
  const canvasDir = path.join(root, "design-canvas");
  mkdirSync(path.join(canvasDir, "project"), { recursive: true });
  writeFileSync(path.join(canvasDir, "project", "flows.ts"), 'export const CANVASES = { main: { title: "T", note: "n", viewport: { w: 1, h: 1 }, flows: [{ id: "a", title: "A", screens: [{ id: "cam", label: "Cam", route: "/camera" }], edges: [] }] } };\n');
  writeFileSync(path.join(canvasDir, "feed.mjpeg"), Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
  const settings = (more) => writeFileSync(path.join(canvasDir, "settings.json"), JSON.stringify({ appUrl: `http://localhost:${app.address().port}`, ...more }));
  settings({ cameraFeed: "design-canvas/feed.mjpeg" });
  const { canvasApp } = await import(pathToFileURL(path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "server", "app.mjs")).href);
  const canvas = await canvasApp({ projectRoot: root });
  const get = (address) => canvas.answer(new Request(`http://localhost:4100${address}`, { headers: { host: "localhost:4100", "sec-fetch-mode": "navigate" } }));
  try {
    const opened = await (await get(`/camera?${OPEN_PARAM}=main~cam`)).text();
    assert.match(opened, /"camera":\{"url":"\/api\/design-canvas\/camera-feed"\}/);
    assert.match(opened, /"fresh":true/);
    assert.match(await (await get("/camera")).text(), /"camera":\{"url":/, "a page reached without an Open films too");
    /* An exploration's option page is the app's, served by its dev server: it goes on to the app, with the replay. */
    const option = await get(`/design-canvas/explore/main/q/1-a?state=default&${OPEN_PARAM}=main~cam`);
    assert.equal(option.status, 200);
    const optionPage = await option.text();
    assert.match(optionPage, /__designCanvasOpen/);
    assert.match(optionPage, /Camera page/);
    const clip = await get(CAMERA_FEED_PATH);
    assert.equal(clip.status, 200);
    assert.deepEqual([...new Uint8Array(await clip.arrayBuffer())], [0xff, 0xd8, 0xff, 0xd9]);
    settings({});
    assert.doesNotMatch(await (await get("/camera")).text(), /__designCanvasOpen/);
    assert.equal((await get(CAMERA_FEED_PATH)).status, 404);
  } finally {
    canvas.stop();
    app.close();
  }
});

test("the script goes first in the head, and no data can close it", () => {
  const html = withReplay('<!doctype html><html><head><meta charset="utf-8"></head><body></body></html>', { steps: [{ fill: "Search", with: "</script><b>" }] });
  assert.match(html, /^<!doctype html><html><head><script>window.__designCanvasOpen=/);
  assert.ok(html.indexOf("__designCanvasOpen") < html.indexOf('<meta charset="utf-8">'));
  assert.ok(!html.includes("</script><b>"));
});

test("the canvas keeps its own addresses", () => {
  for (const one of ["/design-canvas", "/design-canvas/trips", "/_canvas/canvas.js", "/api/design-canvas/comments"]) assert.ok(canvasOwn(one), one);
  for (const one of ["/", "/plan", "/api/plan", "/_next/static/a.js", "/design-canvasx", "/design-canvas/explore/j3/help/1-checklist"]) assert.ok(!canvasOwn(one), one);
  /* A canvas named "explore" keeps its page and its share page; an option page of an exploration still goes to the app. */
  const named = { canvases: { explore: {} } };
  for (const one of ["/design-canvas/explore", "/design-canvas/explore/", "/design-canvas/explore/share/", "/design-canvas/explore/share/shots/a.webp"]) assert.ok(canvasOwn(one, named), one);
  assert.ok(!canvasOwn("/design-canvas/explore/j3/help/1-checklist", named));
});

test("the pass-through sends the request on, keeps redirects on its own address, and injects only into the opened page", async () => {
  const seen = [];
  const app = http.createServer((req, res) => {
    seen.push({ url: req.url, method: req.method, cookie: req.headers.cookie });
    if (req.url === "/old") {
      res.writeHead(302, { location: `http://localhost:${app.address().port}/new?x=1` });
      return res.end();
    }
    if (req.url.startsWith("/page")) {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8", "set-cookie": ["a=1; Path=/", "b=2; Path=/"] });
      return res.end("<html><head></head><body>Hello</body></html>");
    }
    res.writeHead(200, { "content-type": "application/json" });
    req.pipe(res);
  });
  await new Promise((done) => app.listen(0, "127.0.0.1", done));
  const appUrl = `http://localhost:${app.address().port}`;
  try {
    const opened = await passThrough(new Request(`http://localhost:4100/page?${OPEN_PARAM}=trips~plan-open`), { appUrl, replay: { steps: [] } });
    assert.match(await opened.text(), /__designCanvasOpen/);
    assert.equal(seen.at(-1).url, "/page", "the parameter is the canvas's, not the app's");
    assert.deepEqual(opened.headers.getSetCookie(), ["a=1; Path=/", "b=2; Path=/"]);

    const plain = await passThrough(new Request("http://localhost:4100/page"), { appUrl, replay: null });
    assert.doesNotMatch(await plain.text(), /__designCanvasOpen/);

    /* A path that starts with two slashes is a path of the app, never an address of another host. */
    const doubled = await passThrough(new Request("http://localhost:4100//api/echo?x=1", { method: "POST", body: "{}", headers: { "content-type": "application/json" }, duplex: "half" }), { appUrl, replay: null });
    assert.equal(doubled.status, 200);
    assert.equal(seen.at(-1).url, "//api/echo?x=1");

    const moved = await passThrough(new Request("http://localhost:4100/old"), { appUrl, replay: null });
    assert.equal(moved.status, 302);
    assert.equal(moved.headers.get("location"), "/new?x=1");

    const posted = await passThrough(new Request("http://localhost:4100/api/echo", { method: "POST", body: '{"a":1}', headers: { cookie: "s=1", "content-type": "application/json" }, duplex: "half" }), { appUrl, replay: null });
    assert.equal(await posted.text(), '{"a":1}');
    assert.equal(seen.at(-1).cookie, "s=1");
  } finally {
    app.close();
  }
  const down = await passThrough(new Request("http://localhost:4100/page"), { appUrl: "http://127.0.0.1:9", replay: null });
  assert.equal(down.status, 502);
});

test("every frame's Open, pressed in a browser that never signed in, lands signed in with the saved session, on the app and on another app's door", { skip: NO_ESBUILD }, async () => {
  /* Two apps whose server lets a page in only with the session cookie, and sends every other request to a sign-in elsewhere. */
  const seen = [];
  const signedIn = () =>
    http.createServer((req, res) => {
      seen.push({ url: req.url, cookie: req.headers.cookie ?? "" });
      if (!/(?:^|;\s*)sid=good(?:;|$)/.test(req.headers.cookie ?? "")) {
        res.writeHead(307, { location: "http://localhost:3030/auth/login" });
        return res.end();
      }
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(`<html><head></head><body>Signed in at ${req.url}</body></html>`);
    });
  const main = signedIn();
  const original = signedIn();
  await Promise.all([main, original].map((one) => new Promise((done) => one.listen(0, "127.0.0.1", done))));
  const appUrl = `http://localhost:${main.address().port}`;
  const originalUrl = `http://localhost:${original.address().port}`;
  const root = mkdtempSync(path.join(tmpdir(), "open-session-"));
  const canvasDir = path.join(root, "design-canvas");
  mkdirSync(path.join(canvasDir, "project"), { recursive: true });
  const screens = {
    plain: { id: "plain", label: "Plain", route: "/product/1" },
    opens: { id: "edit", label: "Edit", route: "/product/1", opens: "/product/1/edit", steps: [{ click: "Edit" }] },
    original: { id: "orig", label: "Original", route: "/product/1" },
  };
  writeFileSync(
    path.join(canvasDir, "project", "flows.ts"),
    `export const CANVASES = { main: { title: "T", note: "n", viewport: { w: 1, h: 1 }, flows: [{ id: "a", title: "A", screens: ${JSON.stringify([screens.plain, screens.opens])}, edges: [] }, { id: "b", title: "B", app: "original", screens: ${JSON.stringify([screens.original])}, edges: [] }] } };\n`,
  );
  const session = { name: "sid", value: "good", domain: "localhost", path: "/", expires: -1, httpOnly: true, secure: false, sameSite: "Lax" };
  writeFileSync(
    path.join(canvasDir, "session.json"),
    JSON.stringify({
      cookies: [session, { ...session, name: "elsewhere", domain: "elsewhere.test" }, { ...session, name: "gone", expires: 1 }, { ...session, name: "deeper", path: "/admin" }],
      origins: [],
    }),
  );
  writeFileSync(path.join(canvasDir, "settings.json"), JSON.stringify({ appUrl, apps: { original: originalUrl }, storageState: "design-canvas/session.json" }));

  /* The links the viewer's Open buttons carry, from the core itself. */
  const { build } = await import("esbuild");
  const typesOut = path.join(root, "types.mjs");
  await build({ entryPoints: [path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "core", "types.ts")], bundle: true, format: "esm", platform: "node", outfile: typesOut, logLevel: "silent" });
  const types = await import(pathToFileURL(typesOut).href);
  const was = globalThis.window;
  globalThis.window = { location: { pathname: "/design-canvas/main" } };
  types.setAppBase(appUrl);
  types.setApps({ original: { url: originalUrl, door: "http://localhost:4200" } });
  types.setOpenThrough(true);
  const links = { plain: types.openHref(screens.plain), opens: types.openHref(screens.opens), original: types.openHref({ ...screens.original, app: "original" }) };
  globalThis.window = was;
  assert.equal(links.plain, `/product/1?${OPEN_PARAM}=main~plain`, "a plain frame goes through the canvas server, never to the app's own address");
  assert.equal(links.opens, `/product/1/edit?${OPEN_PARAM}=main~edit`);
  assert.equal(links.original, `http://localhost:4200/product/1?${OPEN_PARAM}=main~orig`);

  const { canvasApp } = await import(pathToFileURL(path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "server", "app.mjs")).href);
  const canvas = await canvasApp({ projectRoot: root });
  /* A browser with no cookie at all, as a reviewer's that never signed in. */
  const press = (link, cookie) => {
    const headers = { host: "localhost:4100", "sec-fetch-mode": "navigate", "sec-fetch-site": "same-origin", ...(cookie ? { cookie } : {}) };
    return link.startsWith("http://localhost:4200")
      ? canvas.doorAnswer(new Request(link, { headers: { ...headers, host: "localhost:4200" } }), "original")
      : canvas.answer(new Request(`http://localhost:4100${link}`, { headers }));
  };
  try {
    for (const [which, link, at] of [["plain", links.plain, "/product/1"], ["opens", links.opens, "/product/1/edit"], ["original", links.original, "/product/1"]]) {
      const answer = await press(link);
      assert.equal(answer.status, 200, `${which}: signed in, not sent to the sign-in`);
      const page = await answer.text();
      assert.match(page, new RegExp(`Signed in at ${at}<`), which);
      assert.match(page, /__designCanvasOpen/, which);
      assert.match(seen.at(-1).cookie, /(?:^|; )sid=good(?:;|$)/, which);
      assert.doesNotMatch(seen.at(-1).cookie, /elsewhere|gone|deeper/, `${which}: only the app host's live cookies for this path`);
      /* The browser keeps the session, so the page's own later requests are signed in too. */
      const kept = answer.headers.getSetCookie().filter((one) => !one.startsWith(`${OPEN_PARAM}=`));
      assert.deepEqual(kept, ["sid=good; Path=/; HttpOnly; SameSite=Lax"], which);
    }
    assert.match(await (await press(links.opens)).text(), /"steps":\[\]/, "an opens link lands in its state: no presses");
    const next = await press("/product/2", "sid=good");
    assert.equal(next.status, 200, "the next page, with the cookie the Open set, is signed in");
    assert.equal(next.headers.getSetCookie().length, 0, "only a fresh Open sets the session");
    assert.equal((await press("/product/2")).status, 307, "nothing is signed in without an Open");
    /* A browser's own cookie of the session's name gives way to the saved one on a fresh Open; its other cookies go on. */
    await press(links.plain, "sid=stale; theme=dark");
    assert.equal(seen.at(-1).cookie, "theme=dark; sid=good");
    /* Only a page load the reviewer started carries the session: a link or form from another site, or a script's request,
       reaches the app signed out. */
    for (const [which, extra] of [
      ["another site's link", { "sec-fetch-site": "cross-site" }],
      ["a script's request", { "sec-fetch-mode": "cors" }],
      ["no fetch headers", { "sec-fetch-mode": "", "sec-fetch-site": "" }],
    ]) {
      const headers = { host: "localhost:4100", "sec-fetch-mode": "navigate", "sec-fetch-site": "same-origin", ...extra };
      const answer = await canvas.answer(new Request(`http://localhost:4100${links.plain}`, { headers }));
      assert.equal(answer.status, 307, `${which}: not signed in`);
      assert.deepEqual(answer.headers.getSetCookie().filter((one) => !one.startsWith(`${OPEN_PARAM}=`)), [], `${which}: no session set`);
    }
    const posted = await canvas.answer(
      new Request(`http://localhost:4100${links.plain}`, { method: "POST", body: "x", headers: { host: "localhost:4100", "sec-fetch-mode": "navigate", "sec-fetch-site": "cross-site" } }),
    );
    assert.equal(posted.status, 307, "a form posted from another site is not signed in");
  } finally {
    canvas.stop();
    main.close();
    original.close();
  }
});

test("a page load continues the opened frame: by its address, else by the half-minute cookie on a navigation only", () => {
  assert.deepEqual(openedBy(new Request(`http://localhost:4100/plan?${OPEN_PARAM}=trips~plan-open`)), { value: "trips~plan-open", fresh: true });
  const cookie = { cookie: `a=1; ${OPEN_PARAM}=trips%7Eplan-open` };
  assert.deepEqual(openedBy(new Request("http://localhost:4100/dashboard", { headers: { ...cookie, "sec-fetch-mode": "navigate" } })), { value: "trips~plan-open", fresh: false });
  assert.equal(openedBy(new Request("http://localhost:4100/api/trips", { headers: { ...cookie, accept: "application/json" } })), null);
  assert.equal(openedBy(new Request("http://localhost:4100/dashboard", { headers: { "sec-fetch-mode": "navigate" } })), null);
});

/* ------------------------------------------------------------------ in a browser */

const project = process.env.CANVAS_TEST_PROJECT;
const chromium = (() => {
  try {
    return project ? createRequire(path.join(project, "package.json"))("playwright").chromium : null;
  } catch {
    return null;
  }
})();
const inBrowser = chromium ? {} : { skip: "set CANVAS_TEST_PROJECT to a project that has playwright to run the browser tests" };

test("in a browser: the replay reads a selector's words as Playwright does, in either quote and any case, and reports the step it is on", inBrowser, async () => {
  const script = readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "server", "open-replay.js"), "utf8");
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const steps = [
      { waitFor: "css=button:has-text('share')", seconds: 5 },
      { click: "css=button:has-text(\"Share\")" },
      { waitFor: "css=p.pm-title:has-text('Page is Live')", seconds: 5 },
      /* A list of parts, the words in the middle of one, as a dialog that may be either kind is named. */
      { click: "css=[role=alertdialog] button:text-is('Change'), [role=dialog] button:text-is('Change')" },
      { waitFor: "css=section:has-text('changed') > b", seconds: 5 },
      /* Until a cover is gone: words inside :has inside :not, which the browser itself cannot read. */
      { waitFor: "css=body:not(:has(span:has-text('Switching to Deutsch')))", seconds: 5 },
      { waitFor: "css=main:has(i:text-is('ready'))", seconds: 5 },
    ];
    await page.setContent(
      `<html><head><script>window.__designCanvasOpen = ${JSON.stringify({ steps })};</script><script>${script}</script></head>` +
        `<body><button onclick="setTimeout(() => document.body.insertAdjacentHTML('beforeend', '<p class=pm-title>Page is Live</p>'), 300)">Share</button>` +
        `<div role="dialog"><button>Change it</button><button onclick="document.body.insertAdjacentHTML('beforeend', '<section>Language changed <b>Deutsch</b></section>')">Change</button></div>` +
        `<span id="cover">Switching to Deutsch</span><main></main>` +
        `<script>setTimeout(() => { document.getElementById("cover").remove(); document.querySelector("main").innerHTML = "<i>ready</i>"; }, 1500)</script></body></html>`,
    );
    await page.waitForFunction(() => window.__designCanvasReplay?.done || window.__designCanvasReplay?.problem, null, { timeout: 15_000 });
    const report = await page.evaluate(() => window.__designCanvasReplay);
    assert.equal(report.problem, null);
    assert.equal(report.done, true);
    assert.deepEqual([report.step, report.steps], [7, 7]);
  } finally {
    await browser.close();
  }
});

test("in a browser with no camera and no permission: a page that films gets a named camera playing the clip, .mjpeg or .y4m", inBrowser, async () => {
  const script = readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "server", "open-replay.js"), "utf8");
  const browser = await chromium.launch({ args: [] });
  try {
    const blank = await browser.newPage();
    /* Two JPEG pictures one after another, red then blue, as an .mjpeg holds them; and a red 4:2:0 frame as a .y4m holds it. */
    const jpegs = await blank.evaluate(async () => {
      const one = async (color) => {
        const canvas = new OffscreenCanvas(32, 24);
        const draw = canvas.getContext("2d");
        draw.fillStyle = color;
        draw.fillRect(0, 0, 32, 24);
        return [...new Uint8Array(await (await canvas.convertToBlob({ type: "image/jpeg", quality: 1 })).arrayBuffer())];
      };
      return [...(await one("#ff0000")), ...(await one("#0000ff"))];
    });
    const y4m = Buffer.concat([Buffer.from("YUV4MPEG2 W4 H2 F10:1 Ip A1:1 C420jpeg\nFRAME\n"), Buffer.alloc(8, 76), Buffer.alloc(2, 85), Buffer.alloc(2, 255)]);
    const clips = { "/feed.mjpeg": Buffer.from(jpegs), "/feed.y4m": y4m };
    /* A page of its own for each run, so one run's replay never patches the next one's page. */
    const fresh = async () => {
      const one = await browser.newPage();
      await one.route("http://localhost:9/**", (route) => {
        const url = new URL(route.request().url());
        return route.fulfill(url.pathname === "/" ? { contentType: "text/html", body: "<html><body>Camera</body></html>" } : { body: clips[url.pathname] });
      });
      return one;
    };
    for (const file of Object.keys(clips)) {
      const page = await fresh();
      await page.addInitScript(({ url, code }) => {
        /* A data rule on every address with "/feed" in it: the clip is fetched past it, and never counts as its hit. */
        window.__designCanvasOpen = { steps: [], camera: { url }, network: [{ kind: "fail", op: "/feed" }] };
        window.__designCanvasReplayed = false;
        new Function(code)();
      }, { url: file, code: script });
      await page.goto("http://localhost:9/");
      const seen = await page.evaluate(async () => {
        const labels = (await navigator.mediaDevices.enumerateDevices()).filter((one) => one.kind === "videoinput").map((one) => one.label);
        const permission = (await navigator.permissions.query({ name: "camera" })).state;
        const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
        const video = document.createElement("video");
        video.muted = true;
        video.srcObject = stream;
        await video.play();
        await new Promise((done) => setTimeout(done, 300));
        const canvas = document.createElement("canvas");
        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;
        canvas.getContext("2d").drawImage(video, 0, 0);
        const [r, g, b] = canvas.getContext("2d").getImageData(1, 1, 1, 1).data;
        return { labels, permission, size: [video.videoWidth, video.videoHeight], kinds: stream.getTracks().map((one) => one.kind).sort(), live: stream.getVideoTracks()[0].readyState, rgb: [r, g, b], hits: window.__designCanvasReplay.hits };
      });
      assert.deepEqual(seen.labels, ["Design Canvas Camera"], file);
      assert.equal(seen.permission, "granted", file);
      assert.deepEqual(seen.kinds, ["audio", "video"], file);
      assert.equal(seen.live, "live", file);
      assert.deepEqual(seen.hits, {}, `${file}: the clip passed no data rule`);
      if (file.endsWith(".y4m")) {
        assert.deepEqual(seen.size, [4, 2]);
        assert.ok(seen.rgb[0] > 200 && seen.rgb[2] < 80, `${file}: a red frame, got ${seen.rgb}`);
      } else {
        assert.deepEqual(seen.size, [32, 24]);
        assert.ok((seen.rgb[0] > 200 && seen.rgb[2] < 60) || (seen.rgb[2] > 200 && seen.rgb[0] < 60), `${file}: a frame of the clip, got ${seen.rgb}`);
      }
    }
    /* No clip named: the page keeps the browser's camera (none here), and the report says the page asked for one. */
    const page = await fresh();
    await page.addInitScript(({ code }) => {
      window.__designCanvasOpen = { steps: [] };
      window.__designCanvasReplayed = false;
      new Function(code)();
    }, { code: script });
    await page.goto("http://localhost:9/");
    const asked = await page.evaluate(async () => {
      const failed = await navigator.mediaDevices.getUserMedia({ video: true }).then(() => false, () => true);
      return { failed, asked: window.__designCanvasReplay.cameraAsked === true };
    });
    assert.deepEqual(asked, { failed: true, asked: true });
  } finally {
    await browser.close();
  }
});
