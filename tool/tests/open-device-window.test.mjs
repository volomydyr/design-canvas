/**
 * Open on the web for a phone or tablet frame (tool/server/proxy.mjs, tool/server/open-replay.js, core/canvas-frame.tsx): the page
 * a frame's Open lands on is the one its picture shows, in a person's desktop browser too.
 *
 *   1. What the replay is given for a frame: the frame's localStorage between the saved session's and the dismissal seeds, its
 *      sessionStorage, its clock, and for a phone or tablet taken by touch, that device and its user agent.
 *   2. The canvas runtime goes in right after the replay only when the page needs it (the clock, a named state, a DOM option, the
 *      host bridge), and nothing inside it can end its script early.
 *   3. In a desktop browser that reports no test driver, as a person's does: a phone-only app (a finance tracker served as static
 *      files, which shows a "made for phones" notice to a mouse and a fine pointer) starts on the frame's screen, with its data,
 *      its tab and its date, after a fresh Open cleared what an earlier visit stored. A browser that a test drives reads
 *      `navigator.webdriver` false there, so the check's Open pass reads the page as a person's browser does.
 *   4. On the same app, the real capture and the real check (`--live-all`) agree, and the viewer's Open button opens the phone frame
 *      in a new tab of the reviewer's own browser, never a separate window: the progress page first, then the frame's page.
 *
 * Browser tests need the skill's own Playwright and esbuild (npm install at the skill root).
 *
 *   node --test tool/tests/open-device-window.test.mjs
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { pathToFileURL } from "node:url";

import { frameFor, OPEN_PARAM, openData, withReplay } from "../server/proxy.mjs";
import { NO_SKILL_DEPS, SKILL, stopCanvasServer, TOOL, toolArgs } from "./skill-tools.mjs";

const made = [];
const scratch = (name) => {
  const dir = mkdtempSync(path.join(tmpdir(), `open-device-${name}-`));
  made.push(dir);
  return dir;
};
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

/* The proxy's runtime lookup, loaded only where it exists, so each test fails on its own assertion before the change. */
const proxy = await import(pathToFileURL(path.join(TOOL, "server", "proxy.mjs")).href);

/* ------------------------------------------------------------------ the phone-only app */

/** The month's budget the frame is taken with, as the app keeps it. */
const BUDGET = { month: "2026-10", spent: 1168, plan: 1128 };
const CLOCK = "2026-10-31T09:41:00";

/**
 * A one-file phone app, served as static files with no package.json: a desktop browser with no test driver gets a notice, a test
 * browser is named on the page, the header is the month of the page's own date, the data is localStorage, the tab sessionStorage.
 */
const INDEX = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Pocket</title>
<style>
  body { margin: 0; font: 17px/1.4 system-ui, sans-serif; color: #1d2b2a; background: linear-gradient(160deg, #f4efe6, #dfe9e4 60%, #c9dcd6); min-height: 100vh; }
  header { padding: 28px 20px 16px; font-size: 28px; font-weight: 700; background: #1f6f63; color: #fff; }
  main p { margin: 12px 16px; padding: 16px; border-radius: 14px; background: #fff; box-shadow: 0 2px 8px rgba(0, 40, 30, 0.12); }
  main p:nth-child(2n) { background: #fbf6ee; border-left: 6px solid #e0a43b; }
</style></head>
<body><header id="top"></header><main id="main"></main><script src="/app.js"></script></body></html>`;
const APP = `(() => {
  const main = document.getElementById("main");
  if (matchMedia("(hover: hover) and (pointer: fine)").matches && !navigator.webdriver) {
    main.textContent = "Made for phones: open it on your phone";
    return;
  }
  const lines = [];
  if (navigator.webdriver) lines.push("Seen by a test browser");
  document.getElementById("top").textContent = new Date().toLocaleString("en-US", { month: "long", year: "numeric" });
  const data = JSON.parse(localStorage.getItem("pocket.v1") || "null");
  lines.push(data ? "$" + data.spent.toLocaleString("en-US") + " spent" : "Add your first budget");
  lines.push((sessionStorage.getItem("pocket.tab") || "Home") + " tab");
  lines.push(/iPhone/.test(navigator.userAgent) ? "On an iPhone" : "On a computer");
  if (localStorage.getItem("pocket.stale")) lines.push("Left over from an earlier visit");
  main.innerHTML = lines.map((line) => "<p>" + line + "</p>").join("");
})();`;

function startApp() {
  const server = http.createServer((req, res) => {
    const pathname = new URL(req.url, "http://x").pathname;
    if (pathname === "/app.js") {
      res.writeHead(200, { "content-type": "text/javascript; charset=utf-8" });
      return res.end(APP);
    }
    if (pathname === "/app") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      return res.end(INDEX);
    }
    res.writeHead(404, { "content-type": "text/plain" });
    res.end("not here");
  });
  return new Promise((done) => server.listen(0, "127.0.0.1", () => done({ url: `http://localhost:${server.address().port}`, close: () => server.close() })));
}

const PHONE = { w: 390, h: 844 };
const SCREEN = {
  id: "october",
  label: "October budget",
  route: "/app",
  device: "phone",
  storage: { local: { "pocket.v1": JSON.stringify(BUDGET) }, session: { "pocket.tab": "Budget" } },
  clock: CLOCK,
  expect: ["October 2026", "$1,168 spent", "Budget tab", "On an iPhone"],
  expectMissing: ["Made for phones", "Seen by a test browser", "Left over from an earlier visit"],
};

/** A project that holds only the canvas folder: the app is served from elsewhere, as static files. */
function project(appUrl, { slug = "budget", screen = SCREEN, settings = {} } = {}) {
  const root = scratch("project");
  const canvas = path.join(root, "design-canvas");
  mkdirSync(path.join(canvas, "project"), { recursive: true });
  mkdirSync(path.join(root, "public"));
  writeFileSync(path.join(root, "public", "index.html"), INDEX);
  writeFileSync(path.join(root, "public", "app.js"), APP);
  writeFileSync(path.join(canvas, "settings.json"), JSON.stringify({ appUrl, devices: { phone: { touch: true } }, ...settings }));
  const declaration = {
    title: "Budget",
    note: "The phone app's budget.",
    viewport: { w: 1280, h: 800 },
    devices: { phone: PHONE },
    frameScale: 0.8,
    flows: [{ id: "money", title: "Money", note: "The month's budget.", screens: [screen], edges: [] }],
  };
  writeFileSync(path.join(canvas, "project", "flows.ts"), `export const CANVASES = ${JSON.stringify({ [slug]: declaration }, null, 2)};\n`);
  return { root, canvas, declaration, slug };
}

/* ------------------------------------------------------------------ 1. what the replay is given */

test("a phone frame taken by touch gives the replay its storage, its session storage, its clock and the phone, as the capture takes it", () => {
  const root = scratch("data");
  const canvasDir = path.join(root, "design-canvas");
  mkdirSync(path.join(canvasDir, "seeds"), { recursive: true });
  writeFileSync(path.join(canvasDir, "seeds", "budget.json"), JSON.stringify(BUDGET));
  writeFileSync(path.join(root, "session.json"), JSON.stringify({ cookies: [], origins: [{ origin: "http://localhost:3000", localStorage: [{ name: "token", value: "t" }, { name: "theme", value: "light" }] }] }));
  writeFileSync(path.join(canvasDir, "dismiss.json"), JSON.stringify({ "*": [{ localStorage: { tour: "done", theme: "dark" } }] }));
  const screen = {
    id: "october",
    route: "/",
    device: "phone",
    storage: { local: { "pocket.v1": { file: "design-canvas/seeds/budget.json" }, theme: "sepia", token: "frame" }, session: { "pocket.tab": "Budget" } },
    clock: CLOCK,
  };
  const canvases = { budget: { flows: [{ id: "f", screens: [screen, { id: "desk", route: "/" }, { id: "tablet", route: "/", device: "tablet" }, { id: "first", route: "/", device: "phone", storage: null }] }] } };
  const settings = { storageState: "session.json", devices: { phone: { touch: true } }, storage: { local: { lang: "en" } }, clock: "2026-11-01" };
  const appUrl = "http://localhost:3000";
  const data = openData({ canvasDir, settings, appUrl, frame: frameFor(canvases, "budget~october") });
  /* The saved session's, the frame's own over it (the project's under the frame's), then the dismissal seeds, which the capture
     plants at the start of every page. */
  assert.deepEqual(data.storage, { token: "frame", theme: "dark", lang: "en", "pocket.v1": JSON.stringify(BUDGET), tour: "done" });
  assert.deepEqual(data.session, { "pocket.tab": "Budget" });
  assert.equal(data.clock, CLOCK, "the frame's clock over the project's");
  assert.equal(data.touch?.device, "phone");
  assert.match(data.touch.userAgent, /iPhone/);

  const desk = openData({ canvasDir, settings, appUrl, frame: frameFor(canvases, "budget~desk") });
  assert.equal(desk.touch, undefined, "a desktop frame is a desktop");
  assert.equal(desk.clock, "2026-11-01", "the project's clock");
  assert.equal(desk.session, undefined, "no session storage named, none planted");
  assert.equal(openData({ canvasDir, settings, appUrl, frame: frameFor(canvases, "budget~tablet") }).touch, undefined, "a tablet the settings do not take by touch");
  assert.equal(openData({ canvasDir, settings: { ...settings, devices: { tablet: { touch: true } } }, appUrl, frame: frameFor(canvases, "budget~tablet") }).touch?.device, "tablet");
  /* A first run (`storage: null`) plants nothing of the project's or its own: the saved session and the seeds only. */
  assert.deepEqual(openData({ canvasDir, settings, appUrl, frame: frameFor(canvases, "budget~first") }).storage, { token: "t", theme: "dark", tour: "done" });
  /* A file that cannot be read plants nothing of the frame's and says why, instead of failing the page. */
  const broken = { budget: { flows: [{ id: "f", screens: [{ ...screen, storage: { local: { x: { file: "design-canvas/seeds/gone.json" } } } }] }] } };
  assert.match(openData({ canvasDir, settings, appUrl, frame: frameFor(broken, "budget~october") }).storageProblem, /does not exist/);
});

/* ------------------------------------------------------------------ 2. the runtime beside the replay */

test("the canvas runtime goes in after the replay only for what it alone does, and no </script> inside it ends it", { skip: NO_SKILL_DEPS }, async () => {
  assert.equal(typeof proxy.runtimeFor, "function", "the proxy looks up the runtime an opened page needs");
  const root = scratch("runtime");
  const canvasDir = path.join(root, "design-canvas");
  mkdirSync(path.join(canvasDir, "project"), { recursive: true });
  writeFileSync(path.join(root, "index.html"), INDEX);
  const plain = { id: "plain", route: "/" };
  const dated = { id: "dated", route: "/", clock: CLOCK };
  const canvases = { budget: { flows: [{ id: "f", screens: [plain, dated] }] } };
  const page = (frame) => openData({ canvasDir, settings: {}, appUrl: "http://localhost:3000", frame: frameFor(canvases, `budget~${frame}`) });

  assert.equal(await proxy.runtimeFor(page("plain"), "http://localhost:4100/"), null, "nothing only the runtime does: no runtime, the page as before");
  const camera = { steps: [], network: [], storage: {}, camera: { url: "/x" } };
  assert.equal(await proxy.runtimeFor(camera, "http://localhost:4100/"), null, "a page that only films has no frame");

  const runtime = await proxy.runtimeFor(page("dated"), "http://localhost:4100/");
  assert.ok(runtime?.script, "a dated frame's clock is the runtime's");
  assert.match(runtime.script, new RegExp(`__designCanvasRuntimeConfig = \\{"clock":"${CLOCK}"\\}`));
  const html = withReplay("<html><head><title>T</title></head><body></body></html>", { steps: [] }, runtime.script);
  assert.ok(html.indexOf("__designCanvasOpen") < html.indexOf("__designCanvasRuntimeConfig"), "the replay first, so it plants the storage the runtime's state may read");
  assert.ok(html.indexOf("__designCanvasRuntimeConfig") < html.indexOf("<title>"), "both before anything of the page");

  /* A named state on a stack that pins through the runtime, whose file holds a closing tag in a string. */
  writeFileSync(path.join(canvasDir, "project", "states.js"), 'export const STATES = { open() { document.title = "</script><b>"; } };\n');
  const pinned = await proxy.runtimeFor(page("plain"), "http://localhost:4100/?canvas=open");
  assert.ok(pinned?.script, "a pinned address on a plain app gets the runtime for its state");
  assert.equal(await proxy.runtimeFor(page("plain"), "http://localhost:4100/"), null, "an address with no state does not");
  const pinnedHtml = withReplay("<html><head></head><body></body></html>", { steps: [] }, pinned.script);
  assert.equal(pinnedHtml.match(/<\/script>/gi).length, 3, "three scripts, each ended once: the replay's data, the replay, the runtime");
});

/* ------------------------------------------------------------------ 3 and 4. in a browser */

const chromium = (() => {
  try {
    return createRequire(path.join(SKILL, "package.json"))("playwright").chromium;
  } catch {
    return null;
  }
})();

/** The canvas server, in this process, on a port of its own; its own module, so the proxy under test is the one it runs. */
async function canvasServer(root) {
  const { canvasApp, listenAnyPort } = await import(pathToFileURL(path.join(TOOL, "server", "app.mjs")).href);
  const canvas = await canvasApp({ projectRoot: root });
  const listening = await listenAnyPort(canvas.handle, canvas.upgrade);
  return { url: `http://localhost:${listening.port}`, stop: async () => (await listening.close(), canvas.stop()) };
}

/** What the page shows: its words, its header, and what it believes about itself. */
const shown = (page) =>
  page.evaluate(() => ({ text: document.body.innerText, webdriver: navigator.webdriver, hover: matchMedia("(hover: hover)").matches, coarse: matchMedia("(pointer: coarse)").matches, size: [innerWidth, innerHeight] }));

test("in a desktop browser with no test driver, a phone frame's Open starts the phone-only app on its screen, with its data, tab and date, after clearing an earlier visit", { skip: NO_SKILL_DEPS || !chromium, timeout: 120_000 }, async () => {
  const app = await startApp();
  const { root, slug } = project(app.url);
  const server = await canvasServer(root);
  const browser = await chromium.launch();
  try {
    /* A person's browser: a mouse and a fine pointer, and no test driver to report. */
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await context.addInitScript(() => Object.defineProperty(Navigator.prototype, "webdriver", { get: () => false, configurable: true }));
    const page = await context.newPage();
    /* An earlier visit in the same tab left its own things behind. */
    await page.goto(`${server.url}/app`);
    assert.match((await shown(page)).text, /Made for phones/, "the app itself turns a desktop browser away");
    await page.evaluate(() => {
      localStorage.setItem("pocket.stale", "1");
      localStorage.setItem("pocket.v1", JSON.stringify({ spent: 5 }));
      sessionStorage.setItem("pocket.tab", "Settings");
    });

    await page.goto(`${server.url}/app?${OPEN_PARAM}=${slug}~${SCREEN.id}`);
    await page.waitForFunction(() => /spent|Made for phones/.test(document.body.innerText), null, { timeout: 15_000 });
    const opened = await shown(page);
    for (const claim of SCREEN.expect) assert.ok(opened.text.includes(claim), `shows "${claim}": ${JSON.stringify(opened.text)}`);
    for (const nope of SCREEN.expectMissing) assert.ok(!opened.text.includes(nope), `does not show "${nope}": ${JSON.stringify(opened.text)}`);
    assert.deepEqual([opened.hover, opened.coarse], [false, true], "it answers as a phone: no hover, a coarse pointer");
    assert.equal(await page.evaluate(() => matchMedia("(hover: hover) and (pointer: fine)").media), "(hover: hover) and (pointer: fine)", "the list keeps the words it was asked");
    assert.equal(await page.evaluate(() => localStorage.getItem("pocket.stale")), null, "a fresh Open starts from the capture's storage only");

    /* A browser a test drives (the check's) reads the page as a person's browser does. */
    const driven = await browser.newPage();
    await driven.goto(`${server.url}/app?${OPEN_PARAM}=${slug}~${SCREEN.id}`);
    await driven.waitForFunction(() => /spent/.test(document.body.innerText), null, { timeout: 15_000 });
    const read = await shown(driven);
    assert.equal(read.webdriver, false);
    assert.ok(!read.text.includes("Seen by a test browser"), read.text);
  } finally {
    await browser.close();
    await server.stop();
    app.close();
  }
});

function run(root, script, args) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, toolArgs(script, root, args), { cwd: root });
    let out = "";
    child.stdout.on("data", (chunk) => (out += chunk));
    child.stderr.on("data", (chunk) => (out += chunk));
    child.on("close", (code) => resolve({ code, out }));
  });
}

test("the capture and the check agree on the phone frame, and the viewer's Open opens it in a phone-sized window on its screen", { skip: NO_SKILL_DEPS || !chromium, timeout: 400_000 }, async () => {
  const app = await startApp();
  const { root, canvas, slug } = project(app.url);
  let server = null;
  const browser = await chromium.launch();
  try {
    const captured = await run(root, "capture.mjs", ["--canvas", slug, "--url", app.url, "--no-login-check", "--all", "--no-warm"]);
    const checked = await run(root, "check-canvas.mjs", ["--canvas", slug, "--url", app.url, "--live-all"]);
    const both = `capture:\n${captured.out}\ncheck:\n${checked.out}`;
    assert.equal(captured.code, 0, both);
    const manifest = JSON.parse(readFileSync(path.join(canvas, "shots", slug, "manifest.json"), "utf8"));
    const shot = manifest.shots.find((one) => one.screenId === SCREEN.id);
    assert.ok(shot && shot.claims.every((one) => one.met), `captured: ${JSON.stringify(shot?.claims)}\n${both}`);
    assert.match(checked.out, /1 of 1 live Open destination\(s\) visited/, both);
    assert.doesNotMatch(checked.out, new RegExp(`${SCREEN.id}: its Open destination`), both);
    assert.equal(checked.out.trim().split("\n").at(-1), "PASS", both);
    stopCanvasServer(root);

    /* The viewer, as a reviewer opens it on a desktop. */
    server = await canvasServer(root);
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await context.addInitScript(() => {
      const real = window.open;
      window.__opened = 0;
      window.open = function (...args) {
        window.__opened += 1;
        return real.apply(this, args);
      };
    });
    /* The documents the Open's address was answered with, in order: the progress page says so by its framing rule. */
    const answers = [];
    context.on("response", (response) => {
      if (response.request().resourceType() !== "document" || !new URL(response.url()).searchParams.has(OPEN_PARAM)) return;
      answers.push(/frame-ancestors 'none'/.test(response.headers()["content-security-policy"] ?? "") ? "progress" : "page");
    });
    const page = await context.newPage();
    await page.goto(`${server.url}/design-canvas/${slug}`, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => Boolean(window.__devCanvas), null, { timeout: 30_000 });
    await page.evaluate((id) => {
      window.__devCanvas.setDevice("phone");
      window.__devCanvas.goTo(id);
    }, SCREEN.id);
    const button = page.locator("[data-canvas-open]").first();
    await button.waitFor({ timeout: 15_000 });
    const [tab] = await Promise.all([context.waitForEvent("page", { timeout: 15_000 }), button.click()]);
    await tab.waitForLoadState("domcontentloaded");
    await tab.waitForFunction(() => /spent|Made for phones/.test(document.body.innerText), null, { timeout: 15_000 });
    const opened = await shown(tab);
    assert.equal(await page.evaluate(() => window.__opened), 0, "Open is a plain link, never a script's window");
    assert.deepEqual(opened.size, [1440, 900], "a tab of the reviewer's browser, not a window of the phone's size");
    assert.deepEqual(answers, ["progress", "page"], "the progress page first, then the frame's page in the same tab");
    for (const claim of SCREEN.expect) assert.ok(opened.text.includes(claim), `shows "${claim}": ${JSON.stringify(opened.text)}`);
    assert.ok(new URL(tab.url()).searchParams.has(OPEN_PARAM), tab.url());
    /* The link itself: a new tab, and a copied address still goes to the same frame. */
    assert.equal(await button.getAttribute("target"), "_blank");
    assert.match(await button.getAttribute("href"), new RegExp(`${OPEN_PARAM}=${slug}~${SCREEN.id}`));
  } finally {
    await browser.close();
    if (server) await server.stop();
    stopCanvasServer(root);
    app.close();
  }
});
