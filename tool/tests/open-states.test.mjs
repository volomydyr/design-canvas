/**
 * States a frame reaches by presses and data, proved twice on one small app: by the capture (Playwright drives the page) and by
 * the check's Open visit (the canvas server's replay drives it, `tool/server/open-replay.js`). The pages:
 *
 *   /coupon   a coupon field in a form with no button: Enter submits it (the browser's implicit submission)
 *   /task     a GraphQL read sent as a POST and answered as an event stream by code that arrives after the page, so its loading
 *             line shows before the request leaves; a failed read is retried for over twenty seconds before its error line shows
 *   /edit     a count field that takes typed text only (`beforeinput`), a Save button that appears with an edit, a save sent
 *             as a mutation, and a clock that keeps the page's text changing
 *   /share    a Copy Address button that fetches the address, then writes it to the clipboard, then says so
 *   /stream   a client that accepts only an event stream, as a GraphQL-over-SSE client does
 *   /details  a React record whose controlled title field is reset by every answer of its read, read twice on arrival
 *   /record   a React record whose read heals itself (four retries when it settles empty), then says it could not load
 *   /flash    a Copy Address button whose check shows for 1.5 seconds and turns back (a `fleeting` frame)
 *
 * The real capture and check run as child processes against a scratch project; they need the skill's own Playwright and esbuild.
 * The replay's own parts (keys, typing, request bodies, the clipboard, the reads, the held moment) are tested first, in one
 * browser page each.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { NO_SKILL_DEPS, SKILL, stopCanvasServer, TOOL, toolArgs } from "./skill-tools.mjs";

const REPLAY = readFileSync(path.join(TOOL, "server", "open-replay.js"), "utf8");

/* React, as an app's pages run it: its state updates are batched, which is what makes the timing of an answer matter. */
const UMD = { "/react.js": "react/umd/react.production.min.js", "/react-dom.js": "react-dom/umd/react-dom.production.min.js" };
const umd = (file) => {
  const [name, ...rest] = UMD[file].split("/");
  return readFileSync(path.join(path.dirname(createRequire(path.join(SKILL, "package.json")).resolve(`${name}/package.json`)), ...rest), "utf8");
};
const REACT = `<script src="/react.js"></script><script src="/react-dom.js"></script>`;

/** A GraphQL request as a client that reads event streams sends it: a POST, answered as `text/event-stream`. */
const ASK = `
const ask = async (operationName, query, accept = "application/graphql-response+json, application/json, text/event-stream") => {
  const answer = await fetch("/api/graphql", { method: "POST", headers: { "content-type": "application/json", accept }, body: JSON.stringify({ operationName, query, variables: {} }) });
  const type = answer.headers.get("content-type") || "";
  if (!type.includes("text/event-stream")) {
    if (!accept.includes("json")) throw new Error("not an event stream");
    return answer.json();
  }
  const text = await answer.text();
  const line = text.split("\\n").find((one) => one.startsWith("data: ") && one.length > 6);
  if (!line) throw new Error("no event in the stream");
  return JSON.parse(line.slice(6));
};`;

/** A read as a query hook keeps it: `fetching` set when it is sent, then the answer, as two updates React may batch. */
const USE_READ = `
const e = React.createElement;
function useRead(name) {
  const [state, set] = React.useState({ fetching: true, data: null });
  const run = React.useCallback(() => {
    set((was) => ({ ...was, fetching: true }));
    ask(name, "query " + name + " { record { title } }").then((answer) => set({ fetching: false, data: answer.errors ? null : answer.data }), () => set({ fetching: false, data: null }));
  }, []);
  React.useEffect(run, []);
  return [state, run];
}`;

/**
 * A record whose title is edited in a controlled field. Its read is answered twice (the page reads it again as soon as the first
 * answer lands, as a page with a second, dependent read does), and every answer resets the draft to the saved title. An Update
 * button shows once the draft differs from it.
 */
const DETAILS = `${ASK}${USE_READ}
function Details() {
  const [read, again] = useRead("RecordDetails");
  const reads = React.useRef(0);
  const [draft, setDraft] = React.useState("");
  const [status, setStatus] = React.useState("");
  const saved = read.data ? read.data.record.title : null;
  React.useEffect(() => {
    if (!read.data) return;
    setDraft(read.data.record.title);
    if (++reads.current === 1) again();
  }, [read.data]);
  if (saved === null) return e("p", null, "Loading the record");
  return e("div", { "data-field": "title" },
    e("textarea", { "aria-label": "Title", value: draft, onChange: (event) => setDraft(event.target.value) }),
    draft !== saved ? e("button", { type: "button", onClick: () => { setStatus("Updating"); ask("UpdateRecord", "mutation UpdateRecord { ok }"); } }, "Update") : null,
    e("p", null, status));
}
ReactDOM.createRoot(document.getElementById("root")).render(e(Details));`;

/**
 * A record whose read heals itself: when it settles with no data it is sent again, four times at most, then the page says it
 * could not load. The retry follows the hook's \`fetching\` going false, so an answer that lands within the same breath as the
 * request (never rendered as fetching) is never retried, and the page stays on its loading line.
 */
const HEALING = `${ASK}${USE_READ}
function Healing() {
  const [read, again] = useRead("RecordHeal");
  const tries = React.useRef(0);
  const [failed, setFailed] = React.useState(false);
  React.useEffect(() => {
    if (read.data || read.fetching) return;
    if (tries.current >= 4) return setFailed(true);
    tries.current += 1;
    again();
  }, [read.fetching, read.data]);
  if (failed) return e("p", null, "Could not load the record");
  return e("p", { "aria-busy": read.data ? undefined : "true" }, read.data ? "Record: " + read.data.record.title : "Loading the record");
}
ReactDOM.createRoot(document.getElementById("root")).render(e(Healing));`;

/**
 * A Copy Address button that fetches the address, writes it, then shows a check for 1.5 seconds and turns back. The press also
 * sends a slow report of itself, so a wait for the page's requests outlasts the check.
 */
const FLASH_BODY = `<button id="copy" type="button" aria-label="Copy Address">Copy Address</button>`;

/* A label just above a phone's fold, on a page long enough to be photographed full length, and the read such a page makes. */
const LABEL = `<p style="position:absolute;top:812px;left:24px;margin:0">Count</p><div style="height:1700px"></div>`;
const BAR_READ = `${ASK} ask("BarRead", "query BarRead { bar { ok } }");`;
const FLASH = `
document.getElementById("copy").addEventListener("click", async () => {
  fetch("/api/report?event=copy").catch(() => undefined);
  const address = await fetch("/api/address").then((answer) => answer.text());
  await navigator.clipboard.writeText(address).catch(() => undefined);
  const button = document.getElementById("copy");
  button.setAttribute("aria-label", "Address copied");
  button.textContent = "Copied";
  setTimeout(() => { button.setAttribute("aria-label", "Copy Address"); button.textContent = "Copy Address"; }, 1500);
});`;

/**
 * A Copy Link icon button in the page's header. Its words are only its label and its tooltip: the label turns to "Link copied"
 * for 1.5 seconds after a copy, and the tooltip (opened by the pointer moving onto the button, after a short delay) says the
 * same meanwhile. A press closes the tooltip, which opens again only once the pointer has left and come back. The link comes
 * from a mutation, and the copy hands the clipboard a write that settles when the link arrives, falling back to a plain write.
 */
const LINK_BODY = `<header><button id="link" type="button" aria-label="Copy Link"><svg width="16" height="16" aria-hidden="true"><rect width="16" height="16"></rect></svg></button></header><div id="tip" role="tooltip" style="position:fixed;top:8px;right:8px" hidden></div>`;
const LINK = `${ASK}
const button = document.getElementById("link");
const tip = document.getElementById("tip");
let copied = false;
let moved = false;
let pressed = false;
let opening = null;
const words = () => (copied ? "Link copied" : "Copies the link to the shared page");
const show = () => { tip.textContent = words(); tip.hidden = false; };
const hide = () => { clearTimeout(opening); tip.hidden = true; };
button.addEventListener("pointermove", () => { if (moved || pressed) return; moved = true; opening = setTimeout(show, 700); });
button.addEventListener("pointerleave", () => { moved = false; hide(); });
button.addEventListener("pointerdown", () => { pressed = true; hide(); document.addEventListener("pointerup", () => (pressed = false), { once: true }); });
const copyLazy = async (source) => {
  if (typeof ClipboardItem !== "undefined" && navigator.clipboard && navigator.clipboard.write) {
    const blob = source.then((text) => { if (!text) throw new Error("nothing to copy"); return new Blob([text], { type: "text/plain" }); });
    blob.catch(() => undefined);
    try { await navigator.clipboard.write([new ClipboardItem({ "text/plain": blob })]); return true; } catch {}
  }
  const text = await source.catch(() => null);
  if (!text) return false;
  try { await navigator.clipboard.writeText(text); return true; } catch { return false; }
};
let flashing = null;
button.addEventListener("click", () => {
  hide();
  const link = ask("AddressResolve", "mutation AddressResolve { addressResolve { url } }").then((answer) => answer.data && answer.data.addressResolve.url);
  copyLazy(link).then((ok) => {
    if (!ok) return;
    copied = true;
    button.setAttribute("aria-label", "Link copied");
    if (!tip.hidden) tip.textContent = words();
    clearTimeout(flashing);
    flashing = setTimeout(() => { copied = false; button.setAttribute("aria-label", "Copy Link"); if (!tip.hidden) tip.textContent = words(); }, 1500);
  });
});`;

/**
 * One page of `html` with the replay in it, given `open` as the canvas server gives it, after `before` (code that stands in for the
 * browser, run first). Resolves to the page once the replay finished or stopped. `api(name)` answers a GraphQL operation the
 * rules let through, as `{ data, ms }`.
 */
async function replayed(browser, html, open, before = "", api = () => ({ data: { live: true } })) {
  const page = await browser.newPage();
  await page.route("http://localhost:9/**", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/") return route.fulfill({ contentType: "text/html", body: html });
    if (UMD[url.pathname]) return route.fulfill({ contentType: "text/javascript", body: umd(url.pathname) });
    if (url.pathname === "/api/address") return route.fulfill({ contentType: "text/plain", body: "https://example.test/o/1" });
    const said = api(JSON.parse(route.request().postData() || "{}").operationName);
    if (said.ms) await new Promise((done) => setTimeout(done, said.ms));
    return route.fulfill({ contentType: "application/json", body: JSON.stringify({ data: said.data }) }).catch(() => undefined);
  });
  await page.addInitScript(({ code, data, stand }) => {
    new Function(stand)();
    window.__designCanvasOpen = data;
    new Function(code)();
  }, { code: REPLAY, data: { steps: [], network: [], ...open }, stand: before });
  await page.goto("http://localhost:9/");
  await page.waitForFunction(() => window.__designCanvasReplay?.done || window.__designCanvasReplay?.problem, null, { timeout: 30_000 });
  return page;
}

test("the replay's keys do what the browser does with them: Enter submits a form or presses a native button, and pages that read keyCode get it", { skip: NO_SKILL_DEPS, timeout: 120_000 }, async () => {
  const { chromium } = createRequire(path.join(SKILL, "package.json"))("playwright");
  const browser = await chromium.launch();
  try {
    const html = `<html><body>
      <form id="one" onsubmit="event.preventDefault(); log('one submitted')"><label for="a">Coupon code</label><input id="a"></form>
      <form id="two" onsubmit="event.preventDefault(); log('two submitted by ' + (event.submitter && event.submitter.id))"><label for="b">Name</label><input id="b"><button id="go">Go</button></form>
      <form id="three" onsubmit="event.preventDefault(); log('three submitted')"><label for="c">First</label><input id="c"><label for="d">Last</label><input id="d"></form>
      <button id="plain" type="button" onclick="log('plain pressed')">Plain</button>
      <div id="toggle" role="button" tabindex="0" onclick="log('toggle clicked')" onkeydown="if (event.key === 'Enter' || event.key === ' ') log('toggle key ' + event.code)">Toggle</div>
      <a id="far" href="#far" onclick="log('link followed')">Further down</a>
      <label for="e">Code</label><input id="e" onkeydown="if (event.keyCode === 13) log('keyCode 13 on ' + event.code)">
      <script>window.seen = []; function log(line) { window.seen.push(line); }</script></body></html>`;
    const steps = [
      { fill: "Coupon code", with: "12345" },
      { press: "Enter" },
      { press: "Enter", on: "Name" },
      { press: "Enter", on: "First" },
      { press: "Enter", on: "Code" },
    ];
    const page = await replayed(browser, html, { steps });
    assert.equal(await page.evaluate(() => window.__designCanvasReplay.problem), null);
    assert.deepEqual(await page.evaluate(() => window.seen), ["one submitted", "two submitted by go", "keyCode 13 on Enter"], "a form of two fields and no button is not submitted by Enter, as in a browser");
    const tabbed = await replayed(browser, html, { steps: [{ fill: "First", with: "A" }, { press: "Tab" }] });
    assert.equal(await tabbed.evaluate(() => document.activeElement.id), "d", "Tab moves the focus to the next field");
    const focused = (id, key) => replayed(browser, `${html}<script>document.getElementById("${id}").focus()</script>`, { steps: [{ press: key }] }).then((one) => one.evaluate(() => window.seen));
    assert.deepEqual(await focused("plain", "Enter"), ["plain pressed"], "Enter on a button presses it");
    assert.deepEqual(await focused("toggle", "Enter"), ["toggle key Enter"], "a role=button acts through its own key handler, once: a browser gives it no click");
    assert.deepEqual(await focused("toggle", "Space"), ["toggle key Space"]);
    assert.deepEqual(await focused("far", "Enter"), ["link followed"], "Enter on a link follows it");
    assert.deepEqual(await focused("far", "Space"), [], "Space on a link scrolls the page, as in a browser, and follows nothing");
  } finally {
    await browser.close();
  }
});

test("the replay types a fill as a keyboard does, so a field that takes typed text itself gets it, and a plain field holds the value", { skip: NO_SKILL_DEPS, timeout: 120_000 }, async () => {
  const { chromium } = createRequire(path.join(SKILL, "package.json"))("playwright");
  const browser = await chromium.launch();
  try {
    const html = `<html><body>
      <label for="amount">Amount</label><input id="amount" value="100">
      <label for="note">Note</label><textarea id="note"></textarea>
      <script>
        window.seen = [];
        const amount = document.getElementById("amount");
        amount.addEventListener("beforeinput", (event) => { event.preventDefault(); window.seen.push(event.inputType + " " + event.data); amount.value = "$" + event.data; });
        document.getElementById("note").addEventListener("input", (event) => window.seen.push("note " + event.target.value));
      </script></body></html>`;
    const page = await replayed(browser, html, { steps: [{ fill: "Amount", with: "250" }, { fill: "Note", with: "Leave at the door" }] });
    assert.deepEqual(await page.evaluate(() => window.seen), ["insertText 250", "note Leave at the door"]);
    assert.deepEqual(await page.evaluate(() => [document.getElementById("amount").value, document.getElementById("note").value]), ["$250", "Leave at the door"]);
  } finally {
    await browser.close();
  }
});

test("the replay's rules meet a request whatever its body is, and answer an event-stream-only client with an event", { skip: NO_SKILL_DEPS, timeout: 120_000 }, async () => {
  const { chromium } = createRequire(path.join(SKILL, "package.json"))("playwright");
  const browser = await chromium.launch();
  try {
    const network = [{ kind: "answer", op: "Stock", data: { stock: 0 } }, { kind: "hold", op: "Held" }, { kind: "fail", op: "Failed" }];
    const page = await replayed(browser, "<html><body>Workspace</body></html>", { network });
    const said = await page.evaluate(async () => {
      const payload = (name) => JSON.stringify({ operationName: name, query: `query ${name} { a }` });
      const url = "/api/graphql";
      const read = (answer) => answer.then(async (one) => `${one.headers.get("content-type")} ${await one.text()}`);
      const xhr = (body) =>
        new Promise((done) => {
          const one = new XMLHttpRequest();
          one.open("POST", url);
          one.onload = () => done(one.responseText);
          one.send(body);
        });
      return {
        request: await read(fetch(new Request(url, { method: "POST", body: payload("Stock") }))),
        blob: await read(fetch(url, { method: "POST", body: new Blob([payload("Failed")]) })),
        bytes: await read(fetch(url, { method: "POST", body: new TextEncoder().encode(payload("Stock")) })),
        stream: await read(fetch(url, { method: "POST", headers: { accept: "text/event-stream" }, body: payload("Stock") })),
        other: await read(fetch(url, { method: "POST", body: payload("Live") })),
        xhr: await xhr(new TextEncoder().encode(payload("Stock")).buffer),
        held: await Promise.race([fetch(url, { method: "POST", body: payload("Held") }).then(() => "answered"), new Promise((done) => setTimeout(() => done("still held"), 500))]),
        hits: window.__designCanvasReplay.hits,
      };
    });
    assert.equal(said.request, 'application/json {"data":{"stock":0}}', "a Request object's body is read");
    assert.equal(said.blob, 'application/json {"data":null,"errors":[{"message":"The capture made this request fail"}]}', "a file body is read");
    assert.equal(said.bytes, 'application/json {"data":{"stock":0}}');
    assert.equal(said.stream, 'text/event-stream event: next\ndata: {"data":{"stock":0}}\n\nevent: complete\ndata:\n\n');
    assert.equal(said.other, 'application/json {"data":{"live":true}}', "a request no rule names goes on to the app");
    assert.equal(said.xhr, '{"data":{"stock":0}}');
    assert.equal(said.held, "still held");
    assert.deepEqual(said.hits, { Stock: 4, Failed: 1, Held: 1 });
  } finally {
    await browser.close();
  }
});

test("while the steps replay and for a while after, a clipboard write the browser refuses still resolves; then the browser decides again", { skip: NO_SKILL_DEPS, timeout: 120_000 }, async () => {
  const { chromium } = createRequire(path.join(SKILL, "package.json"))("playwright");
  const browser = await chromium.launch();
  try {
    /* The address is fetched first, so the write comes after the last step has settled. */
    const html = `<html><body><button onclick="setTimeout(() => navigator.clipboard.writeText('address').then(() => (document.getElementById('said').textContent = 'Address copied'), () => (document.getElementById('said').textContent = 'Could not copy')), 4000)">Copy Address</button><p id="said"></p></body></html>`;
    /* A browser that refuses every write, as one with no permission and no person's press does; it counts the calls it gets. */
    const refuse = `window.calls = 0; Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: () => { window.calls += 1; return Promise.reject(new DOMException("Write permission denied.", "NotAllowedError")); } } });`;
    const page = await replayed(browser, html, { steps: [{ click: "Copy Address" }] }, refuse);
    assert.equal(await page.evaluate(() => window.__designCanvasReplay.problem), null);
    await page.waitForFunction(() => document.getElementById("said").textContent, null, { timeout: 10_000 });
    assert.equal(await page.textContent("#said"), "Address copied", "a write after the steps ended is still told it worked");
    /* The real write is called at once, inside the page's own call: a person's press keeps its activation. */
    assert.equal(await page.evaluate(() => (navigator.clipboard.writeText("now").catch(() => undefined), window.calls)), 2);
    await page.evaluate(() => (window.__designCanvasReplay.copyUntil = 0));
    assert.equal(await page.evaluate(() => navigator.clipboard.writeText("later").then(() => "written", (error) => error.name)), "NotAllowedError", "once the while is over, a refusal is the page's");
  } finally {
    await browser.close();
  }
});

test("the replay presses only once the page's own reads are in, so a field a second read resets keeps what the fill typed", { skip: NO_SKILL_DEPS, timeout: 120_000 }, async () => {
  const { chromium } = createRequire(path.join(SKILL, "package.json"))("playwright");
  const browser = await chromium.launch();
  try {
    const html = `<html><body><h1>Record</h1><div id="root"></div>${REACT}<script>${DETAILS}</script></body></html>`;
    const steps = [{ fill: "css=[data-field=title] textarea", with: "Desk lamp, edited" }, { click: "Update" }];
    const page = await replayed(browser, html, { steps, network: [{ kind: "hold", op: "UpdateRecord" }] }, "", (name) => ({ data: { record: { title: "Desk lamp" } }, ms: name === "RecordDetails" ? 800 : 0 }));
    assert.equal(await page.evaluate(() => window.__designCanvasReplay.problem), null);
    assert.equal(await page.inputValue("textarea"), "Desk lamp, edited");
    assert.match(await page.textContent("body"), /Updating/);
    assert.deepEqual(await page.evaluate(() => window.__designCanvasReplay.hits), { UpdateRecord: 1 });
  } finally {
    await browser.close();
  }
});

test("a failed read is answered as the network answers it, a moment later, so a page that retries on the change does retry and gives up", { skip: NO_SKILL_DEPS, timeout: 120_000 }, async () => {
  const { chromium } = createRequire(path.join(SKILL, "package.json"))("playwright");
  const browser = await chromium.launch();
  try {
    const html = `<html><body><div id="root"></div>${REACT}<script>${HEALING}</script></body></html>`;
    const page = await replayed(browser, html, { network: [{ kind: "fail", op: "RecordHeal" }] });
    await page.waitForFunction(() => document.body.innerText.includes("Could not load the record"), null, { timeout: 15_000 });
    assert.equal(await page.evaluate(() => window.__designCanvasReplay.hits.RecordHeal), 5, "the first read and its four retries");
  } finally {
    await browser.close();
  }
});

test("a fleeting frame's moment is held once its claims show: the page's timer that turns it back never fires, later ones do", { skip: NO_SKILL_DEPS, timeout: 120_000 }, async () => {
  const { chromium } = createRequire(path.join(SKILL, "package.json"))("playwright");
  const browser = await chromium.launch();
  try {
    const html = `<html><body>${FLASH_BODY}<p id="later"></p><script>${FLASH}</script></body></html>`;
    const page = await replayed(browser, html, { steps: [{ click: "Copy Address" }], fleeting: true, expect: ["Copied"] });
    await page.waitForTimeout(2500);
    assert.equal(await page.getAttribute("#copy", "aria-label"), "Address copied", "still showing well after the page's own 1.5 seconds");
    await page.evaluate(() => setTimeout(() => (document.getElementById("later").textContent = "later timers run"), 50));
    await page.waitForFunction(() => document.getElementById("later").textContent === "later timers run", null, { timeout: 2_000 });
  } finally {
    await browser.close();
  }
});

test("a hover after a press brings the pointer back from outside, so a tooltip the press closed opens again; a fleeting copy is held with it", { skip: NO_SKILL_DEPS, timeout: 120_000 }, async () => {
  const { chromium } = createRequire(path.join(SKILL, "package.json"))("playwright");
  const browser = await chromium.launch();
  try {
    const html = `<html><body><h1>Product</h1>${LINK_BODY}<script>${LINK}</script></body></html>`;
    const open = {
      steps: [{ click: "Copy Link" }, { hover: 'css=header button[aria-label="Link copied"]' }],
      network: [{ kind: "answer", op: "AddressResolve", data: { addressResolve: { url: "https://example.test/p/1" } } }],
      fleeting: true,
      expect: ["Link copied"],
    };
    const page = await replayed(browser, html, open);
    assert.equal(await page.evaluate(() => window.__designCanvasReplay.problem), null);
    await page.waitForTimeout(2500);
    assert.equal(await page.getAttribute("#link", "aria-label"), "Link copied");
    assert.equal(await page.evaluate(() => document.getElementById("tip").hidden ? "" : document.getElementById("tip").textContent), "Link copied");
  } finally {
    await browser.close();
  }
});

test("a hover whose target never shows fails its step, in the capture's steps and in Open's replay, as a click does", { skip: NO_SKILL_DEPS, timeout: 120_000 }, async () => {
  const { chromium } = createRequire(path.join(SKILL, "package.json"))("playwright");
  const { runSteps } = await import("../steps.mjs");
  const browser = await chromium.launch();
  try {
    const html = `<html><body><h1>Product</h1>${LINK_BODY}<script>${LINK}</script></body></html>`;
    const steps = [{ click: "Copy Link" }, { hover: 'css=header button[aria-label="Nothing like this"]' }];
    const page = await replayed(browser, html, { steps, network: [{ kind: "answer", op: "AddressResolve", data: { addressResolve: { url: "https://example.test/p/1" } } }] });
    assert.match(await page.evaluate(() => window.__designCanvasReplay.problem), /^step 2 of 2 .*no visible control .*\(the controls showing: "(Copy Link|Link copied)"\)$/);
    const plain = await browser.newPage();
    await plain.setContent(html);
    await assert.rejects(runSteps(plain, steps), /step 2 \(hover "css=header button\[aria-label=\\"Nothing like this\\"\]"\): no visible element matching/);
  } finally {
    await browser.close();
  }
});

/** A hover menu: Products opens its list while the pointer is over the menu, and leaving the menu closes it. */
const MENU = `<h1>Workspace</h1><nav id="menu" style="display:inline-block;padding:8px"><a href="#p" id="products">Products</a><div id="sub" hidden><a href="#s" id="shoes">Shoes</a></div></nav><p id="said"></p>
<script>
document.getElementById("menu").addEventListener("pointerleave", () => (document.getElementById("sub").hidden = true));
document.getElementById("products").addEventListener("pointerenter", () => (document.getElementById("sub").hidden = false));
document.getElementById("shoes").addEventListener("pointerenter", () => (document.getElementById("said").textContent = "Shoes highlighted"));
</script>`;

test("a hover right after a hover goes straight on, so a hover menu stays open, in the capture's steps and in Open's replay", { skip: NO_SKILL_DEPS, timeout: 120_000 }, async () => {
  const { chromium } = createRequire(path.join(SKILL, "package.json"))("playwright");
  const { runSteps } = await import("../steps.mjs");
  const browser = await chromium.launch();
  try {
    const steps = [{ hover: "Products" }, { hover: "Shoes" }];
    const page = await replayed(browser, `<html><body>${MENU}</body></html>`, { steps });
    assert.equal(await page.evaluate(() => window.__designCanvasReplay.problem), null);
    assert.equal(await page.textContent("#said"), "Shoes highlighted");
    const plain = await browser.newPage();
    await plain.setContent(MENU);
    await runSteps(plain, steps);
    assert.equal(await plain.textContent("#said"), "Shoes highlighted");
  } finally {
    await browser.close();
  }
});

test("the replay presses a control only once it is enabled, as Playwright waits, and names controls as the accessibility tree does", { skip: NO_SKILL_DEPS, timeout: 120_000 }, async () => {
  const { chromium } = createRequire(path.join(SKILL, "package.json"))("playwright");
  const browser = await chromium.launch();
  try {
    /* Apply turns on only once the check's request returns. The save button keeps its three labels in one cell, so its width
       never changes: the two not on show are hidden from readers and moved out of view. */
    const html = `<html><body><h1>Task</h1>
      <button id="check" type="button">Check Code</button> <button id="apply" type="button" disabled>Apply</button>
      <button id="save" type="button" style="display:inline-grid;overflow:hidden"><span style="grid-area:1/1">Save Task</span><span aria-hidden="true" style="grid-area:1/1;transform:translateY(200%)">Saving</span><span aria-hidden="true" style="grid-area:1/1;transform:translateY(400%)">Saved</span></button>
      <p id="said"></p>
      <script>
        const said = (line) => (document.getElementById("said").textContent += line + ". ");
        document.getElementById("check").addEventListener("click", () => fetch("/api/check").then(() => (document.getElementById("apply").disabled = false)));
        document.getElementById("apply").addEventListener("click", () => said("Applied"));
        document.getElementById("save").addEventListener("click", () => said("Saving the task"));
      </script></body></html>`;
    const steps = [{ click: "Check Code" }, { click: "Apply" }, { click: "Save Task" }, { click: "Nothing like this" }];
    const page = await replayed(browser, html, { steps }, "", () => ({ data: { ok: true }, ms: 1200 }));
    assert.equal(await page.textContent("#said"), "Applied. Saving the task. ");
    const problem = await page.evaluate(() => window.__designCanvasReplay.problem);
    assert.match(problem, /^step 4 of 4 .*no visible control "Nothing like this" \(the controls showing: /);
    assert.match(problem, /"Save Task"/);
    assert.doesNotMatch(problem, /Saving|Saved/, "a label hidden from readers is not part of the name");
  } finally {
    await browser.close();
  }
});

test("a fleeting frame with no words to claim waits for its selector before it holds the moment", { skip: NO_SKILL_DEPS, timeout: 120_000 }, async () => {
  const { chromium } = createRequire(path.join(SKILL, "package.json"))("playwright");
  const { openData } = await import("../server/proxy.mjs");
  const screen = { id: "copied", route: "/", steps: [{ click: "Copy Address" }], fleeting: true, expectSelector: 'button[aria-label="Address copied"]' };
  const data = openData({ canvasDir: path.join(tmpdir(), "no-canvas-here", "design-canvas"), settings: {}, appUrl: "http://localhost:9", frame: { slug: "workspace", declaration: {}, screen } });
  assert.equal(data.expectSelector, screen.expectSelector);
  const browser = await chromium.launch();
  try {
    const page = await replayed(browser, `<html><body><h1>Workspace</h1>${FLASH_BODY}<script>${FLASH}</script></body></html>`, { steps: data.steps, fleeting: true, expect: [], expectSelector: data.expectSelector });
    await page.waitForTimeout(2500);
    assert.equal(await page.getAttribute("#copy", "aria-label"), "Address copied");
  } finally {
    await browser.close();
  }
});

test("the shared claim reader: words under an opaque layer are covered even when it ignores the pointer; a tooltip that ignores it is seen", { skip: NO_SKILL_DEPS, timeout: 60_000 }, async () => {
  const { chromium } = createRequire(path.join(SKILL, "package.json"))("playwright");
  const { SURFACE_TEXT } = await import("../steps.mjs");
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.setContent(`<p style="position:absolute;top:10px;margin:0">Draft notes</p><p id="under" style="position:absolute;top:100px;margin:0">Hidden total</p>
      <div style="position:fixed;top:0;left:0;width:100%;height:40px;pointer-events:none"></div>
      <div style="position:fixed;left:0;right:0;top:60px;height:80px;background:#fff;pointer-events:none;z-index:5"></div>
      <div role="tooltip" style="position:fixed;top:300px;left:20px;pointer-events:none;background:#333;color:#fff;z-index:9">Address copied</div>`);
    const box = await page.evaluate(() => document.getElementById("under").getBoundingClientRect().top);
    assert.ok(box > 60 && box < 140, `the covered line sits under the layer (${box})`);
    const read = await page.evaluate(SURFACE_TEXT, { claims: ["Draft notes", "Hidden total", "Address copied"], selector: "#under" });
    assert.deepEqual(read.seen, ["Draft notes", "Address copied"]);
    assert.deepEqual(read.covered, ["Hidden total"]);
    assert.equal(read.selector, false);
    assert.equal(typeof (await page.evaluate(SURFACE_TEXT)), "string", "asked nothing, it is the text it always was");
  } finally {
    await browser.close();
  }
});

/*
 * Controls the capture's steps and Open's replay must pick alike: a combobox labelled "Color" that holds its value and a
 * clear button, beside a button whose name only contains the word; and a radio group whose items are buttons with
 * `role="radio"`, each named by the label beside it, one with "Current" next to it.
 */
const PICKS = `<h1>Item</h1>
  <label for="color">Color</label>
  <button id="color" type="button" role="combobox" aria-expanded="false" onclick="log('color')"><span>Teal</span> <span role="button" aria-label="Clear Color" onclick="event.stopPropagation(); log('clear')">x</span> <span>Color</span></button>
  <button type="button" onclick="log('another')">Clear Color choice</button>
  <div role="radiogroup" aria-label="Status">
    <p><button type="button" role="radio" id="s1" aria-checked="false" style="width:14px;height:14px" onclick="log('available')"></button> <label for="s1"><span>Available</span></label> <span>Current</span></p>
    <p><button type="button" role="radio" id="s2" aria-checked="false" style="width:14px;height:14px" onclick="log('out for service')"></button> <label for="s2"><span>Out for Service</span></label></p>
  </div>
  <script>window.seen = []; function log(line) { window.seen.push(line); }</script>`;

test("the capture's steps and Open's replay pick the same control: a combobox by its label, a radio by the label beside it", { skip: NO_SKILL_DEPS, timeout: 120_000 }, async () => {
  const { chromium } = createRequire(path.join(SKILL, "package.json"))("playwright");
  const { runSteps, CLICK_ROLES, FIELD_ROLES } = await import("../steps.mjs");
  const browser = await chromium.launch();
  try {
    const steps = [{ click: "Color", role: "combobox" }, { click: "Out for Service", role: "radio" }, { click: "Available" }];
    const plain = await browser.newPage();
    await plain.setContent(`<html><body>${PICKS}</body></html>`);
    await runSteps(plain, steps);
    const captured = await plain.evaluate(() => window.seen);
    const roles = `window.__designCanvasRoles = ${JSON.stringify({ click: CLICK_ROLES, field: FIELD_ROLES })};`;
    const page = await replayed(browser, `<html><body>${PICKS}</body></html>`, { steps }, roles);
    assert.equal(await page.evaluate(() => window.__designCanvasReplay.problem), null);
    assert.deepEqual(captured, ["color", "out for service", "available"]);
    assert.deepEqual(await page.evaluate(() => window.seen), captured, "Open pressed what the capture pressed");
  } finally {
    await browser.close();
  }
});

test("the shared claim reader: a sticky table header over a row is a cover, not a bar along the bottom", { skip: NO_SKILL_DEPS, timeout: 60_000 }, async () => {
  const { chromium } = createRequire(path.join(SKILL, "package.json"))("playwright");
  const { SURFACE_TEXT, PLACEHOLDERS } = await import("../steps.mjs");
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.setContent(`<div style="height:300px;overflow:auto" id="box"><table style="border-collapse:collapse"><thead><tr><th style="position:sticky;top:0;background:#fff;height:30px">Column</th></tr></thead>
      <tbody>${Array.from({ length: 30 }, (_, at) => `<tr><td style="height:30px">Row ${at}x</td></tr>`).join("")}</tbody></table></div>`);
    /* Row 2x scrolled up under the sticky header. */
    await page.evaluate(() => {
      const box = document.getElementById("box");
      const row = [...document.querySelectorAll("td")].find((one) => one.textContent === "Row 2x");
      box.scrollTop += row.getBoundingClientRect().top - box.getBoundingClientRect().top;
    });
    const read = await page.evaluate(SURFACE_TEXT, { claims: ["Row 2x"], placeholders: PLACEHOLDERS });
    assert.deepEqual([read.covered, read.below], [["Row 2x"], []], JSON.stringify(read));
    assert.match(read.covers["Row 2x"], /^th, sticky/);
  } finally {
    await browser.close();
  }
});

test("the replay finds what the capture's steps find: a date field by its label, an editable area by its aria-label, a selector under aria-hidden; and fails on two alike", { skip: NO_SKILL_DEPS, timeout: 120_000 }, async () => {
  const { chromium } = createRequire(path.join(SKILL, "package.json"))("playwright");
  const { runSteps, CLICK_ROLES, FIELD_ROLES } = await import("../steps.mjs");
  const browser = await chromium.launch();
  try {
    const html = `<html><body><h1>Booking</h1>
      <label for="day">Delivery day</label> <input id="day" type="date">
      <div contenteditable="true" aria-label="Note to the courier" style="min-height:20px;border:1px solid #ccc"></div>
      <div aria-hidden="true"><button id="hidden-go" type="button" onclick="window.seen.push('behind')">Go</button></div>
      <button type="button" onclick="window.seen.push('first')">Twice</button> <button type="button" onclick="window.seen.push('second')">Twice</button>
      <script>window.seen = [];</script></body></html>`;
    const steps = [{ fill: "Delivery day", with: "2026-03-14" }, { fill: "Note to the courier", with: "Leave at the door" }, { click: "css=#hidden-go" }];
    const plain = await browser.newPage();
    await plain.setContent(html);
    await runSteps(plain, steps);
    const read = (page) => page.evaluate(() => [document.getElementById("day").value, document.querySelector("[contenteditable]").textContent, window.seen.join(",")]);
    const captured = await read(plain);
    assert.deepEqual(captured, ["2026-03-14", "Leave at the door", "behind"]);
    const roles = `window.__designCanvasRoles = ${JSON.stringify({ click: CLICK_ROLES, field: FIELD_ROLES })};`;
    const page = await replayed(browser, html, { steps }, roles);
    assert.equal(await page.evaluate(() => window.__designCanvasReplay.problem), null);
    assert.deepEqual(await read(page), captured, "Open filled and pressed what the capture did");
    await assert.rejects(runSteps(plain, [{ click: "Twice" }]), /2 visible controls are named "Twice"/);
    const twice = await replayed(browser, html, { steps: [{ click: "Twice" }] }, roles);
    assert.match(await twice.evaluate(() => window.__designCanvasReplay.problem), /2 visible controls are named "Twice": add nth/);
    assert.equal(await twice.evaluate(() => window.seen.length), 0, "nothing pressed");
  } finally {
    await browser.close();
  }
});

test("the replay scrolls a control into view only when it is not in view, and waits for words on the open dialog, not the page behind it", { skip: NO_SKILL_DEPS, timeout: 120_000 }, async () => {
  const { chromium } = createRequire(path.join(SKILL, "package.json"))("playwright");
  const { SURFACE_TEXT } = await import("../steps.mjs");
  const browser = await chromium.launch();
  try {
    const html = `<html><body style="margin:0"><header style="position:sticky;top:0;height:60px;background:#fff">Workspace</header><div style="height:300px"></div>
      <button id="near" type="button" onclick="window.seen.push(document.getElementById('said').textContent ? 'near after the dialog said it' : 'near')">Near</button><div style="height:2000px"></div>
      <button id="far" type="button" onclick="window.seen.push('far')">Far</button>
      <p>Saved behind</p><div role="dialog"><p>Saving the task</p><p id="said"></p></div>
      <script>window.seen = []; document.getElementById("far").addEventListener("click", () => setTimeout(() => (document.getElementById("said").textContent = "Saved"), 600));</script></body></html>`;
    const surface = `window.__designCanvasSurface = (${String(SURFACE_TEXT)});`;
    const near = await replayed(browser, html, { steps: [{ click: "Near" }] }, surface);
    assert.deepEqual([await near.evaluate(() => window.seen), await near.evaluate(() => scrollY)], [["near"], 0], "a control in view is pressed where it is");
    const far = await replayed(browser, html, { steps: [{ click: "Far" }, { waitText: "Saved" }, { click: "Near" }] }, surface);
    assert.ok((await far.evaluate(() => scrollY)) > 0, "a control out of view is brought into it");
    /* "Saved" stood behind the dialog from the start; the wait held until the dialog itself said it, then Near was pressed. */
    assert.deepEqual(await far.evaluate(() => window.seen), ["far", "near after the dialog said it"]);
    assert.equal(await far.evaluate(() => window.__designCanvasReplay.problem), null);
  } finally {
    await browser.close();
  }
});

const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

const shell = (title, body, script) =>
  `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title><style>body{margin:0;font:16px/1.4 sans-serif;padding:24px}.banner{height:140px;margin:0 0 16px;background:linear-gradient(100deg,#ff6b6b,#4dabf7 35%,#51cf66 65%,#ffa94d)}</style></head>` +
  `<body><div class="banner"></div><h1>Sample Workspace</h1>${body}<script>${script}</script></body></html>`;

const PAGES = {
  "/coupon": shell(
    "Coupon",
    `<form id="coupon"><label for="code">Coupon code</label> <input id="code" autocomplete="off"></form><p id="result"></p>`,
    `document.getElementById("coupon").addEventListener("submit", (event) => { event.preventDefault(); document.getElementById("result").textContent = "No coupon matches " + document.getElementById("code").value; });`,
  ),
  /* The page's loading line is in its HTML; the code that reads arrives later, as a dev server's chunks do. */
  "/task": shell("Task", `<main id="task" aria-busy="true">Loading the task</main><script async src="/task.js"></script>`, ASK),
  "/task.js": `
const task = document.getElementById("task");
(async () => {
  for (const wait of [0, 2000, 4000, 8000, 9000]) {
    await new Promise((done) => setTimeout(done, wait));
    try {
      const answer = await ask("TaskDetails", "query TaskDetails { task { product } }");
      if (answer.errors) throw new Error(answer.errors[0].message);
      task.removeAttribute("aria-busy");
      task.textContent = "Task: " + answer.data.task.product;
      return;
    } catch {}
  }
  task.removeAttribute("aria-busy");
  task.textContent = "Could not load the task";
})();`,
  "/edit": shell(
    "Edit",
    `<p id="clock"></p><label for="count">Count</label> <input id="count" value="1"> <span id="actions"></span><p id="status"></p>`,
    `${ASK}
const started = Date.now();
setInterval(() => (document.getElementById("clock").textContent = "Open for " + (Date.now() - started) + " ms"), 100);
const count = document.getElementById("count");
/* Typed text only: the field takes each insertion itself and keeps digits, as a formatted number field does. */
count.addEventListener("beforeinput", (event) => {
  event.preventDefault();
  const typed = (event.data ?? "").replace(/\\D/g, "");
  const start = count.selectionStart ?? count.value.length;
  const end = count.selectionEnd ?? start;
  count.value = event.inputType.startsWith("delete") ? count.value.slice(0, start) + count.value.slice(end) : count.value.slice(0, start) + typed + count.value.slice(end);
  if (count.value !== "1" && !document.getElementById("save")) {
    document.getElementById("actions").innerHTML = '<button id="save" type="button">Save</button>';
    document.getElementById("save").addEventListener("click", async () => {
      document.getElementById("status").textContent = "Saving";
      try {
        const answer = await ask("SaveTask", "mutation SaveTask { saveTask { ok } }");
        document.getElementById("status").textContent = answer.errors ? "Could not save" : "Saved";
      } catch {
        document.getElementById("status").textContent = "Could not save";
      }
    });
  }
});`,
  ),
  "/share": shell(
    "Share",
    `<button id="copy" type="button">Copy Address</button><p id="said"></p>`,
    `document.getElementById("copy").addEventListener("click", async () => {
  try {
    const address = await fetch("/api/address").then((answer) => answer.text());
    await navigator.clipboard.writeText(address);
    document.getElementById("said").textContent = "Address copied";
  } catch (error) {
    document.getElementById("said").textContent = "Could not copy";
  }
});`,
  ),
  "/stream": shell(
    "Stream",
    `<p id="stock">Counting stock</p>`,
    `${ASK}
ask("StockCount", "query StockCount { stock { count } }", "text/event-stream").then(
  (answer) => (document.getElementById("stock").textContent = answer.data.stock.count === 0 ? "No stock left" : "Stock: " + answer.data.stock.count),
  () => (document.getElementById("stock").textContent = "Stock could not be read"),
);`,
  ),
  "/details": shell("Details", `<div id="root"></div>${REACT}`, DETAILS),
  "/record": shell("Record", `<div id="root"></div>${REACT}`, HEALING),
  "/flash": shell("Flash", FLASH_BODY, FLASH),
  "/link": shell("Link", LINK_BODY, LINK),
  /* The task page again, whose reading code arrives only after ten seconds, as on a busy dev server. */
  "/task-late": shell("Task", `<main id="task" aria-busy="true" data-testid="task-loading">Loading the task</main><script async src="/task-late.js"></script>`, ASK),
  /* An editor under a panel that covers the whole page: its words are in the page, and nobody sees them. */
  "/covered": shell("Covered", `<p id="editor">Draft notes for the task</p><aside style="position:fixed;inset:0;background:#fff;z-index:10;padding:24px"><p>Details panel</p></aside>`, ""),
  /* A dialog over its page: the backdrop covers the page, and the dialog's words are on top of it. */
  "/dialog": shell(
    "Dialog",
    `<p>Task list</p><div style="position:fixed;inset:0;background:rgba(0,0,0,.5);z-index:1"></div><div role="dialog" style="position:fixed;top:120px;left:120px;background:#fff;padding:24px;z-index:2"><p>Confirm the task</p><button type="button">Confirm</button></div>`,
    "",
  ),
  /*
   * Phone pages with a bar along the window's bottom, and a label just above the fold that the bar covers at a phone's size.
   * Each reads its data, so a frame with a rule on that read opens through the canvas server's replay. The bar three ways: fixed
   * itself; a static strip at the end of a fixed, clear, full-window wrapper; and sticky at the end of the page's content.
   */
  "/bar": shell("Bar", `${LABEL}<nav data-testid="bar" style="position:fixed;left:0;right:0;bottom:0;height:74px;background:#fff;border-top:1px solid #ccc">Add to Task</nav>`, BAR_READ),
  "/bar-wrapped": shell(
    "Bar",
    `${LABEL}<div style="position:fixed;inset:0;display:flex;flex-direction:column;justify-content:flex-end;pointer-events:none"><nav class="action-bar" style="height:74px;background:#fff;border-top:1px solid #ccc;pointer-events:auto">Add to Task</nav></div>`,
    BAR_READ,
  ),
  "/bar-sticky": shell("Bar", `<main>${LABEL}<nav style="position:sticky;bottom:0;height:74px;background:#fff;border-top:1px solid #ccc">Add to Task</nav></main>`, BAR_READ),
  /*
   * The shape of a window whose page scrolls inside it above a static action bar: a column the height of the window, its
   * scroller cut at the bar, the label below the scroller's fold. And fields being written: one with a partly transparent
   * shimmer laid over it, one with an opaque layer inside its own small box (the field's own decoration).
   */
  "/bar-flex": `<!doctype html><html><head><meta charset="utf-8"><title>Window</title><style>body{margin:0;font:16px/1.4 sans-serif}</style></head><body>
<div style="height:100vh;display:flex;flex-direction:column"><header style="height:56px;flex:none;border-bottom:1px solid #ccc">Product</header>
<div class="scroller" style="flex:1;min-height:0;overflow-y:auto;position:relative"><div style="height:756px;background:linear-gradient(#4dabf7,#51cf66)"></div><label><input type="checkbox"> Count</label><div style="height:1200px"></div></div>
<div class="action-bar" style="flex:none;height:62px;border-top:1px solid #ccc;padding:12px 16px max(12px,env(safe-area-inset-bottom))">Share</div></div>
<script>${BAR_READ}</script></body></html>`,
  "/bar-flex-deep": `<!doctype html><html><head><meta charset="utf-8"><title>Window</title><style>body{margin:0;font:16px/1.4 sans-serif}</style></head><body>
<div style="height:100vh;display:flex;flex-direction:column"><header style="height:56px;flex:none;border-bottom:1px solid #ccc">Product</header>
<div class="scroller" style="flex:1;min-height:0;overflow-y:auto;position:relative"><div style="height:1756px;background:linear-gradient(#4dabf7,#51cf66)"></div><label><input type="checkbox"> Count</label><div style="height:400px"></div></div>
<div class="action-bar" style="flex:none;height:62px;border-top:1px solid #ccc;padding:12px 16px">Share</div></div>
<script>${BAR_READ}</script></body></html>`,
  "/writing": shell(
    "Writing",
    `<div style="position:relative;height:40px;width:300px;margin:8px 0"><div data-testid="writing-title" style="position:absolute;inset:0;display:flex;flex-direction:column;justify-content:center"><span style="display:block;height:11px;border-radius:999px;background:#e8edf0"></span></div><div style="position:absolute;inset:0;pointer-events:none;background:linear-gradient(90deg,rgba(255,255,255,0) 0%,rgba(255,255,255,.7) 50%,rgba(255,255,255,0) 100%)"></div></div>
<div style="position:relative;height:40px;width:300px;margin:8px 0"><div data-testid="writing-notes" style="position:absolute;inset:0;display:flex;flex-direction:column;justify-content:center"><span style="display:block;height:11px;border-radius:999px;background:#e8edf0"></span></div><div style="position:absolute;inset:0;pointer-events:none;background:linear-gradient(90deg,oklab(1 0 0 / 0),oklab(1 0 0 / 0.7),oklab(1 0 0 / 0))"></div></div>
<div style="position:relative;height:40px;width:300px;margin:8px 0"><p style="margin:0">Writing the description</p><div class="field-skeleton" style="position:absolute;inset:0;background:#f3f6f8"></div></div>`,
    BAR_READ,
  ),
  /* A price in a small card with an opaque "Sold" overlay inside the same card: covered, whatever box it sits in. */
  "/card-sold": shell(
    "Card",
    `<div class="card" style="position:relative;height:140px;width:240px;border:1px solid #ccc"><p style="margin:16px">Price 120</p><div class="sold" style="position:absolute;inset:0;background:#fff;display:grid;place-items:center">Sold</div></div>`,
    "",
  ),
  /* Words under layers that hide nothing: a closed overlay drawn in a colour with no alpha left, and a full-window decorative
     canvas that ignores the pointer. */
  "/veils": shell(
    "Veils",
    `<p>Delivery on Tuesday</p><div style="position:fixed;inset:0;z-index:5;background:oklab(0 0 0 / 0)"></div><canvas width="800" height="600" style="position:fixed;inset:0;width:100%;height:100%;z-index:6;pointer-events:none"></canvas>`,
    "",
  ),
  /* Words under a light header that still hides them: a translucent bar of 0.94, and one at 0.9 that blurs what is behind it. */
  "/frosted": shell(
    "Frosted",
    `<p style="position:absolute;top:20px;left:24px;margin:0">Task summary</p><p style="position:absolute;top:90px;left:24px;margin:0">Contact address</p>
<header style="position:fixed;top:0;left:0;right:0;height:60px;z-index:5;background:rgba(249,249,249,0.94)"></header>
<header style="position:fixed;top:70px;left:0;right:0;height:60px;z-index:5;background:oklab(1 0 0 / 0.9);backdrop-filter:blur(8px)"></header>`,
    "",
  ),
  /* A Share button whose tooltip, shown while the pointer rests on it, covers the line the press brings. */
  "/share-hover": shell(
    "Share",
    `<style>.tip{display:none;position:absolute;top:44px;left:0;width:280px;height:60px;background:#222;color:#fff;z-index:3}.wrap:hover .tip{display:block}</style>
<div class="wrap" style="position:relative;display:inline-block"><button id="share" type="button">Share</button><div class="tip">Copies the link</div></div>
<p id="ready" style="position:relative;top:16px;margin:0"></p>`,
    `document.getElementById("share").addEventListener("click", () => (document.getElementById("ready").textContent = "Link ready"));`,
  ),
  /* A phone page barely taller than its window, with a bar fixed to the bottom over its last line: one screen whatever the
     frame asks, so the line is below that screen. */
  "/short-bar": shell("Short", `<p style="position:absolute;top:812px;left:24px;margin:0">Count</p><div style="height:600px"></div><nav style="position:fixed;left:0;right:0;bottom:0;height:74px;background:#fff;border-top:1px solid #ccc">Add to Task</nav>`, ""),
  /* Words far below the fold, under a full-window layer that shows nothing (a clear wrapper, and one at no opacity). */
  "/long": shell(
    "Long",
    `<p>Top of the page</p><div style="height:3000px"></div><p>Footer note</p><div style="position:fixed;inset:0;z-index:50"></div><div style="position:fixed;inset:0;z-index:60;background:#000;opacity:0"></div>`,
    "",
  ),
  /*
   * A long item page whose status is read again and again: once it loads, a second later, and on every resize (a full-length
   * picture grows the window). A item that came back shows Restock; any other shows nothing.
   */
  "/item-state": shell(
    "Item",
    `<main id="item">Reading the item</main><div style="height:2400px"></div><p>End of the item</p>`,
    `${ASK}
const show = () => ask("ItemState", "query ItemState { item { status } }").then((answer) => {
  const back = answer.data && answer.data.item.status === "returned";
  document.getElementById("item").innerHTML = back ? 'Returned, waiting for review <button type="button">Restock</button>' : "Available";
});
show();
setTimeout(show, 1000);
addEventListener("resize", show);`,
  ),
  /* A check whose result shows for a moment, then goes; the press also sends a slow report of itself and logs the check (a write). */
  "/item-check": shell(
    "Item check",
    `<button id="check" type="button">Check Item</button><p id="result"></p>`,
    `${ASK}
document.getElementById("check").addEventListener("click", () => {
  fetch("/api/report?event=check").catch(() => undefined);
  ask("CheckLog", "mutation CheckLog { checkLog { ok } }").catch(() => undefined);
  ask("ItemState", "query ItemState { item { status } }").then(() => {
    document.getElementById("result").textContent = "Item checked";
    setTimeout(() => (document.getElementById("result").textContent = ""), 1200);
  });
});`,
  ),
};
PAGES["/task-late.js"] = PAGES["/task.js"];
/* How long a page's late script takes to arrive, by its address. */
const SCRIPT_MS = { "/task-late.js": 10_000 };

const ANSWERS = {
  TaskDetails: { task: { product: "Desk lamp" } },
  SaveTask: { saveTask: { ok: true } },
  StockCount: { stock: { count: 4 } },
  RecordDetails: { record: { title: "Desk lamp" } },
  RecordHeal: { record: { title: "Desk lamp" } },
  ItemState: { item: { status: "available" } },
};
/* A read the server takes its time over: the page's second read of it is still out when its text has settled. */
const SLOW = { RecordDetails: 800 };

/** The app: its pages, a script and an address that arrive late, and a GraphQL API that answers every operation as an event stream. */
async function startApp() {
  const asked = [];
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, "http://app");
    if (UMD[url.pathname]) return res.writeHead(200, { "content-type": "text/javascript" }).end(umd(url.pathname));
    if (url.pathname.endsWith(".js")) return setTimeout(() => res.writeHead(200, { "content-type": "text/javascript" }).end(PAGES[url.pathname]), SCRIPT_MS[url.pathname] ?? 1500);
    if (url.pathname === "/api/address") return setTimeout(() => res.writeHead(200, { "content-type": "text/plain" }).end("https://example.test/o/1"), 1500);
    if (url.pathname === "/api/report") return setTimeout(() => res.writeHead(204).end(), 4000);
    if (url.pathname === "/api/graphql") {
      let body = "";
      req.on("data", (chunk) => (body += chunk));
      req.on("end", () => {
        const { operationName } = JSON.parse(body || "{}");
        asked.push(operationName);
        setTimeout(() => {
          res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
          res.end(`event: next\ndata: ${JSON.stringify({ data: ANSWERS[operationName] ?? null })}\n\nevent: complete\ndata:\n\n`);
        }, SLOW[operationName] ?? 0);
      });
      return undefined;
    }
    const page = PAGES[url.pathname];
    if (!page) return res.writeHead(404).end("not found");
    return res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(page);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { url: `http://127.0.0.1:${server.address().port}`, asked, close: () => server.close() };
}

const screen = (id, route, extra) => ({ id, label: id.split("-").map((word) => word[0].toUpperCase() + word.slice(1)).join(" "), note: "A frame of the sample workspace", route, kind: "Sample", oneViewport: true, ...extra });

const FRAMES = [
  screen("coupon-none", "/coupon", { steps: [{ fill: "Coupon code", with: "12345" }, { press: "Enter" }], expect: ["No coupon matches 12345"] }),
  screen("task-loading", "/task", { network: [{ hold: "TaskDetails" }], expect: ["Loading the task"], loading: true }),
  screen("task-failed", "/task", { network: [{ fail: "TaskDetails" }], expect: ["Could not load the task"] }),
  screen("edit-saving", "/edit", { steps: [{ fill: "Count", with: "3" }, { click: "Save" }], network: [{ hold: "SaveTask" }], expect: ["Saving"], animated: true }),
  screen("share-copied", "/share", { steps: [{ click: "Copy Address" }], expect: ["Address copied"] }),
  screen("stream-empty", "/stream", { network: [{ answer: "StockCount", data: { stock: { count: 0 } } }], expect: ["No stock left"] }),
  screen("details-updating", "/details", { steps: [{ fill: "css=[data-field=title] textarea", with: "Desk lamp, edited" }, { click: "Update" }], network: [{ hold: "UpdateRecord" }], expect: ["Updating"] }),
  screen("record-failed", "/record", { network: [{ fail: "RecordHeal" }], expect: ["Could not load the record"] }),
  screen("flash-copied", "/flash", { steps: [{ click: "Copy Address" }], fleeting: true, expect: ["Copied"], expectSelector: 'button[aria-label="Address copied"]' }),
  screen("link-copied", "/link", {
    steps: [{ click: "Copy Link" }, { hover: 'css=header button[aria-label="Link copied"]' }],
    network: [{ answer: "AddressResolve", data: { addressResolve: { url: "https://example.test/p/1" } } }],
    fleeting: true,
    expect: ["Link copied"],
    expectSelector: 'header button[aria-label="Link copied"]',
  }),
];

function run(root, script, args) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, toolArgs(script, root, args), { cwd: root });
    let out = "";
    child.stdout.on("data", (chunk) => (out += chunk));
    child.stderr.on("data", (chunk) => (out += chunk));
    child.on("close", (code) => resolve({ code, out }));
  });
}

test("a coupon submitted by Enter, held reads and saves, retried failed reads, a field a second read resets, a late clipboard write and a fleeting check: captured, and landed on by Open", { skip: NO_SKILL_DEPS, timeout: 400_000 }, async () => {
  const app = await startApp();
  const root = mkdtempSync(path.join(tmpdir(), "open-states-"));
  made.push(root);
  try {
    const canvas = path.join(root, "design-canvas");
    mkdirSync(path.join(canvas, "project"), { recursive: true });
    writeFileSync(path.join(canvas, "settings.json"), JSON.stringify({ appUrl: app.url }));
    const declaration = { title: "Sample", note: "The sample workspace.", viewport: { w: 1280, h: 800 }, frameScale: 0.8, flows: [{ id: "sample", title: "Sample", note: "Frames of the sample workspace.", screens: FRAMES, edges: [] }] };
    writeFileSync(path.join(canvas, "project", "flows.ts"), `export const CANVASES = ${JSON.stringify({ workspace: declaration }, null, 2)};\n`);

    const captured = await run(root, "capture.mjs", ["--canvas", "workspace", "--url", app.url, "--no-login-check", "--all", "--no-warm"]);
    /* The check runs whatever the capture said, so one run shows both sides. */
    const checked = await run(root, "check-canvas.mjs", ["--canvas", "workspace", "--url", app.url, "--live-all"]);
    const both = `capture:\n${captured.out}\ncheck:\n${checked.out}`;
    assert.equal(captured.code, 0, both);
    const manifest = JSON.parse(readFileSync(path.join(canvas, "shots", "workspace", "manifest.json"), "utf8"));
    for (const frame of FRAMES) {
      const shot = manifest.shots.find((one) => one.screenId === frame.id);
      assert.ok(shot && shot.claims.every((one) => one.met), `${frame.id} captured: ${JSON.stringify(shot?.claims)}`);
    }
    assert.equal(checked.out.trim().split("\n").at(-1), "PASS", both);
    assert.match(checked.out, /10 of 10 live Open destination\(s\) visited/);
    assert.ok(!app.asked.includes("SaveTask") && !app.asked.includes("UpdateRecord"), "a held save never reached the server, in the capture or in Open");
  } finally {
    stopCanvasServer(root);
    app.close();
  }
});

/* The frames whose claims are about what is seen: words under a panel fail, words in a dialog over its page pass, words below the
   fold and under a layer that shows nothing pass, and a loading line whose read goes out ten seconds late is proved too. */
const SEEN = [
  screen("editor-covered", "/covered", { expect: ["Draft notes for the task"] }),
  screen("editor-selector-covered", "/covered?selector=1", { expect: ["Details panel"], expectSelector: "#editor" }),
  screen("panel-on-top", "/covered?panel=1", { expect: ["Details panel"] }),
  screen("dialog-over-page", "/dialog", { expect: ["Confirm the task"], expectSelector: '[role="dialog"] button' }),
  screen("footer-below", "/long", { expect: ["Footer note", "Top of the page"] }),
  screen("task-loading-late", "/task-late", { network: [{ hold: "TaskDetails" }], expect: ["Loading the task"], loading: true, expectSelector: '[data-testid="task-loading"]' }),
  /* At a phone's size, a label the window's bottom bar covers: seen on a full-length picture, below the first screen of one that
     is not. Each has a rule on the page's read, so its Open goes through the canvas server's replay. */
  ...[
    ["bar-full-length", "/bar?long=1", true],
    ["bar-first-screen", "/bar", false],
    ["bar-wrapped-full-length", "/bar-wrapped?long=1", true],
    /* The same picture as the bar's first screen, which it says (`repeats`), as the capture's same-bytes rule asks of different pages. */
    ["bar-wrapped-first-screen", "/bar-wrapped", false, "bar-first-screen"],
    ["bar-sticky-full-length", "/bar-sticky?long=1", true],
    ["bar-flex-full-length", "/bar-flex?long=1", true],
    ["bar-flex-first-screen", "/bar-flex", false],
    ["bar-flex-deep-first-screen", "/bar-flex-deep", false],
  ].map(([id, route, full, repeats]) =>
    screen(id, route, { expect: ["Count"], viewport: { w: 402, h: 874 }, network: [{ answer: "BarRead", data: { bar: { ok: true } } }], ...(full ? { fullPage: true, oneViewport: false } : {}), ...(repeats ? { repeats } : {}) }),
  ),
  /* A frame that asks for its full length on a page barely taller than its window: one screen in every tool. Its first screen
     draws the same picture as the bar's, so it says so (`repeats`), as the capture's same-bytes rule asks of different pages. */
  screen("short-bar-full-length", "/short-bar", { expect: ["Count"], viewport: { w: 402, h: 874 }, fullPage: true, oneViewport: false, repeats: "bar-first-screen" }),
  /* Fields being written: a shimmer in rgba and one in Tailwind's oklab let the field through; a placeholder in the field's
     own box is the field's own state. */
  screen("fields-writing", "/writing", { expect: ["Writing the description"], expectSelector: '[data-testid="writing-title"]', loading: true, network: [{ answer: "BarRead", data: { bar: { ok: true } } }] }),
  screen("fields-writing-oklab", "/writing?oklab=1", { expectSelector: '[data-testid="writing-notes"]', loading: true, network: [{ answer: "BarRead", data: { bar: { ok: true } } }] }),
  screen("card-sold", "/card-sold", { expect: ["Price 120"] }),
  screen("veils", "/veils", { expect: ["Delivery on Tuesday"] }),
  screen("frosted-translucent", "/frosted", { expect: ["Task summary"] }),
  screen("frosted-blurred", "/frosted?blur=1", { expect: ["Contact address"] }),
  screen("share-hover", "/share-hover", { steps: [{ click: "Share" }], expect: ["Link ready"] }),
];
const BLIND = [
  "editor-covered",
  "editor-selector-covered",
  "bar-first-screen",
  "bar-wrapped-first-screen",
  "bar-flex-first-screen",
  "bar-flex-deep-first-screen",
  "short-bar-full-length",
  "card-sold",
  "frosted-translucent",
  "frosted-blurred",
];

test("a claim counts only where it is seen on top: covered words fail, a dialog over its page passes; in the capture, the live preflight and Open", { skip: NO_SKILL_DEPS, timeout: 1_500_000 }, async () => {
  const app = await startApp();
  const root = mkdtempSync(path.join(tmpdir(), "open-seen-"));
  made.push(root);
  try {
    const canvas = path.join(root, "design-canvas");
    mkdirSync(path.join(canvas, "project"), { recursive: true });
    writeFileSync(path.join(canvas, "settings.json"), JSON.stringify({ appUrl: app.url }));
    const declaration = { title: "Sample", note: "The sample workspace.", viewport: { w: 1280, h: 800 }, frameScale: 0.8, flows: [{ id: "sample", title: "Sample", note: "Frames of the sample workspace.", screens: SEEN, edges: [] }] };
    writeFileSync(path.join(canvas, "project", "flows.ts"), `export const CANVASES = ${JSON.stringify({ seen: declaration }, null, 2)};\n`);

    const live = await run(root, "preflight.mjs", ["--canvas", "seen", "--live", "--live-all", "--url", app.url]);
    const captured = await run(root, "capture.mjs", ["--canvas", "seen", "--url", app.url, "--no-login-check", "--all", "--no-warm"]);
    /* Ten frames fail on purpose, each after its claim budget: four lanes keep the run short. */
    const checked = await run(root, "check-canvas.mjs", ["--canvas", "seen", "--url", app.url, "--live-all", "--lanes", "4"]);
    const all = `preflight:\n${live.out}\ncapture:\n${captured.out}\ncheck:\n${checked.out}`;

    const manifest = JSON.parse(readFileSync(path.join(canvas, "shots", "seen", "manifest.json"), "utf8"));
    for (const frame of SEEN) {
      const shot = manifest.shots.find((one) => one.screenId === frame.id);
      const met = Boolean(shot) && shot.claims.every((one) => one.met);
      assert.equal(met, !BLIND.includes(frame.id), `capture, ${frame.id}: ${JSON.stringify(shot?.claims)}\n${all}`);
    }
    assert.match(captured.out, /editor-covered: .*Draft notes for the task \(on the page, but under another surface \(aside, fixed, at y 0-800\)\)/, all);

    assert.match(captured.out, /bar-first-screen: .*Count \(on the page, but below the first screen of a first-screen picture, under a bar along the bottom \(nav\[data-testid="bar"\], fixed, at y 799-874\)\)/, all);
    assert.match(live.out, /bar-first-screen: the served page has "Count" below the first screen of a first-screen picture/, all);
    assert.match(checked.out, /bar-first-screen: its Open destination has "Count" below the first screen of a first-screen picture, under a bar along the bottom \(nav\[data-testid="bar"\], fixed, at y 799-874\)/, all);
    assert.match(checked.out, /bar-wrapped-first-screen: its Open destination has "Count" below the first screen of a first-screen picture, under a bar along the bottom \(nav\.action-bar, static, at y 799-874\)/, all);
    for (const out of [live.out, checked.out]) assert.match(out, /bar-flex-first-screen: (the served page|its Open destination) has "Count" below the first screen of a first-screen picture, under a bar along the bottom \(div\.action-bar, static, at y \d+-874\)/, all);
    for (const id of BLIND.slice(0, 2)) assert.match(live.out, new RegExp(`(FAIL|-)\\s+${id}: the served page (has "Draft notes for the task" under another surface|does not show "#editor")`), all);
    for (const frame of SEEN.filter((one) => !BLIND.includes(one.id))) assert.match(live.out, new RegExp(`ok\\s+${frame.id}\\b`), all);

    assert.match(checked.out, /editor-covered: its Open destination has "Draft notes for the task" under another surface/, all);
    assert.match(checked.out, /editor-selector-covered: its Open destination does not show "#editor" on the served app, or only under another surface/, all);
    for (const frame of SEEN.filter((one) => !BLIND.includes(one.id))) assert.doesNotMatch(checked.out, new RegExp(`- ${frame.id}: its Open destination`), all);

    /* Every unseen frame fails in all three tools alike, and its line names what is on top. */
    for (const id of BLIND) {
      assert.match(live.out, new RegExp(`FAIL\\s+${id}: `), `preflight, ${id}\n${all}`);
      assert.match(checked.out, new RegExp(`- ${id}: its Open destination`), `check, ${id}\n${all}`);
    }
    assert.match(captured.out, /editor-selector-covered: .*#editor \(on the page, but under another surface \(aside, fixed, at y 0-800\)\)/, all);
    for (const [id, words, cover] of [
      ["card-sold", "Price 120", "under another surface \\(div\\.sold, absolute"],
      ["frosted-translucent", "Task summary", "under another surface \\(header, fixed, at y 0-60\\)"],
      ["frosted-blurred", "Contact address", "under another surface \\(header, fixed, at y 70-130\\)"],
      ["bar-flex-deep-first-screen", "Count", "below the first screen of a first-screen picture"],
      ["short-bar-full-length", "Count", "below the first screen of a first-screen picture"],
    ]) {
      assert.match(live.out, new RegExp(`${id}: the served page has "${words}" ${cover}`), all);
      assert.match(checked.out, new RegExp(`${id}: its Open destination has "${words}" ${cover}`), all);
      assert.match(captured.out, new RegExp(`${id}: .*${words} \\(on the page, but ${cover}`), all);
    }
  } finally {
    stopCanvasServer(root);
    app.close();
  }
});

/* An item whose status the page reads again after the first answer and on every resize, answered by a rule: a desktop frame,
   one photographed full length, and one at a phone's size full length. */
const ANSWERED = [
  screen("item-returned", "/item-state", { network: [{ answer: "ItemState", data: { item: { status: "returned" } } }], expect: ["Restock"] }),
  screen("item-returned-long", "/item-state?long=1", { network: [{ answer: "ItemState", data: { item: { status: "returned" } } }], expect: ["Restock"], fullPage: true, oneViewport: false }),
  screen("item-returned-phone", "/item-state?phone=1", { network: [{ answer: "ItemState", data: { item: { status: "returned" } } }], expect: ["Restock"], fullPage: true, oneViewport: false, viewport: { w: 402, h: 874 } }),
];

test("an answer rule answers every request it names for the whole capture: a read again after the first answer, and on every resize", { skip: NO_SKILL_DEPS, timeout: 400_000 }, async () => {
  const app = await startApp();
  const root = mkdtempSync(path.join(tmpdir(), "open-answered-"));
  made.push(root);
  try {
    const canvas = path.join(root, "design-canvas");
    mkdirSync(path.join(canvas, "project"), { recursive: true });
    writeFileSync(path.join(canvas, "settings.json"), JSON.stringify({ appUrl: app.url }));
    const declaration = { title: "Sample", note: "The sample workspace.", viewport: { w: 1280, h: 800 }, frameScale: 0.8, flows: [{ id: "sample", title: "Sample", note: "Frames of the sample workspace.", screens: ANSWERED, edges: [] }] };
    writeFileSync(path.join(canvas, "project", "flows.ts"), `export const CANVASES = ${JSON.stringify({ answered: declaration }, null, 2)};\n`);
    const captured = await run(root, "capture.mjs", ["--canvas", "answered", "--url", app.url, "--no-login-check", "--all", "--no-warm"]);
    const checked = await run(root, "check-canvas.mjs", ["--canvas", "answered", "--url", app.url, "--live-all"]);
    const all = `capture:\n${captured.out}\ncheck:\n${checked.out}`;
    assert.equal(captured.code, 0, all);
    const manifest = JSON.parse(readFileSync(path.join(canvas, "shots", "answered", "manifest.json"), "utf8"));
    for (const frame of ANSWERED) {
      const shot = manifest.shots.find((one) => one.screenId === frame.id);
      assert.ok(shot.claims.every((one) => one.met), `${frame.id}: ${JSON.stringify(shot.claims)}\n${all}`);
      const hits = shot.network.find((one) => one.rule === "answer ItemState").hits;
      assert.ok(hits >= 2, `${frame.id}: every read was answered, ${hits} of them`);
    }
    assert.ok(!app.asked.includes("ItemState"), "no read of the item reached the server");
    assert.equal(checked.out.trim().split("\n").at(-1), "PASS", all);
  } finally {
    stopCanvasServer(root);
    app.close();
  }
});

test("a claim that showed after the steps and went before the picture says so, with the rules' answers and what the page asked for from its first step", { skip: NO_SKILL_DEPS, timeout: 300_000 }, async () => {
  const app = await startApp();
  const root = mkdtempSync(path.join(tmpdir(), "open-gone-"));
  made.push(root);
  try {
    const canvas = path.join(root, "design-canvas");
    mkdirSync(path.join(canvas, "project"), { recursive: true });
    writeFileSync(path.join(canvas, "settings.json"), JSON.stringify({ appUrl: app.url }));
    const frame = screen("item-checked", "/item-check", {
      steps: [{ click: "Check Item" }, { waitText: "Item checked" }],
      network: [{ answer: "ItemState", data: { item: { status: "returned" } } }],
      expect: ["Item checked"],
    });
    const declaration = { title: "Sample", note: "The sample workspace.", viewport: { w: 1280, h: 800 }, frameScale: 0.8, flows: [{ id: "sample", title: "Sample", note: "Frames of the sample workspace.", screens: [frame], edges: [] }] };
    writeFileSync(path.join(canvas, "project", "flows.ts"), `export const CANVASES = ${JSON.stringify({ gone: declaration }, null, 2)};\n`);
    const captured = await run(root, "capture.mjs", ["--canvas", "gone", "--url", app.url, "--no-login-check", "--all", "--no-warm"]);
    assert.equal(captured.code, 1, captured.out);
    const line = captured.out.split("\n").find((one) => /item-checked: (captured a page that|the page) does not have "Item checked" \(/.test(one)) ?? "";
    assert.match(line, /"Item checked" showed right after its steps and was gone by the picture/, captured.out);
    assert.match(line, /the rules answered answer ItemState x\d/, captured.out);
    assert.match(line, /from its first step on the page asked for .*CheckLog \(stopped by the write guard\) x1/, captured.out);
    assert.match(line, /ItemState x\d/, captured.out);
    assert.doesNotMatch(line, /may carry the same record/, "every read after the steps was answered or stopped, so no cache hint");
  } finally {
    stopCanvasServer(root);
    app.close();
  }
});

test("an edge whose origin sits below the first screen of a first-screen picture says so and names the remedy; the full-length picture holds it", { skip: NO_SKILL_DEPS, timeout: 300_000 }, async () => {
  const app = await startApp();
  const root = mkdtempSync(path.join(tmpdir(), "open-origin-"));
  made.push(root);
  try {
    const canvas = path.join(root, "design-canvas");
    mkdirSync(path.join(canvas, "project"), { recursive: true });
    writeFileSync(path.join(canvas, "settings.json"), JSON.stringify({ appUrl: app.url }));
    /* "Footer note" sits 3000 px down the page: below a first screen, inside a full-length picture. */
    const frames = [
      screen("long-top", "/long", { expect: ["Top of the page"] }),
      screen("long-whole", "/long?whole=1", { expect: ["Top of the page"], fullPage: true, oneViewport: false }),
      screen("long-next", "/coupon", { expect: ["Coupon code"] }),
    ];
    const edges = [
      { from: "long-top", to: "long-next", label: "Presses the footer note", origin: "Footer note" },
      { from: "long-whole", to: "long-next", label: "Presses the footer note", origin: "Footer note" },
    ];
    const declaration = { title: "Sample", note: "The sample workspace.", viewport: { w: 1280, h: 800 }, frameScale: 0.8, flows: [{ id: "sample", title: "Sample", note: "Frames of the sample workspace.", screens: frames, edges }] };
    writeFileSync(path.join(canvas, "project", "flows.ts"), `export const CANVASES = ${JSON.stringify({ origin: declaration }, null, 2)};\n`);
    const captured = await run(root, "capture.mjs", ["--canvas", "origin", "--url", app.url, "--no-login-check", "--all", "--no-warm"]);
    assert.match(
      captured.out,
      /long-top: .*origin "Footer note" \(edge to long-next\) sits inside the captured picture, and it sits below the first screen of a first-screen picture \(at y \d+ on a 1280x800 shot\): make the frame fullPage or point the edge at a place on the first screen/,
      captured.out,
    );
    const manifest = JSON.parse(readFileSync(path.join(canvas, "shots", "origin", "manifest.json"), "utf8"));
    const whole = manifest.shots.find((one) => one.screenId === "long-whole");
    assert.ok(whole.claims.every((one) => one.met), JSON.stringify(whole.claims));
    assert.equal(whole.origins?.[0]?.to, "long-next");
  } finally {
    stopCanvasServer(root);
    app.close();
  }
});
