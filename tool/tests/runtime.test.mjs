/**
 * The canvas runtime (tool/runtime/canvas-runtime.js) and what the capture feeds it per frame (tool/runtime-bundle.mjs). It proves:
 *
 *   - the frame's inputs: storage from the settings and the screen (a screen's key replaces the project's, a `{ file }` value is
 *     read inside the project), the clock (a screen's replaces the project's; a date alone is local midnight), touch for a phone
 *     or tablet frame only when the settings ask for it, and the stack and page file drawn-parts reads a shot with
 *   - the bundle: `bundleRuntime({ states, options, hostBridge })` builds one script with the skill's esbuild and names its inputs
 *   - in a page: session storage planted before the app's scripts and an app's own write kept on the next document; the named
 *     state of `design-canvas/project/states.js` in both shapes (`id() {}` and `{ before, ready }`) marking `data-canvas-pinned`,
 *     and an unknown one marking "unknown"; a DOM option kept in place across the app's re-renders and switched with the address;
 *     the clock for a page no test driver controls; the host bridge's globals and a Tauri command
 *   - the capture: per-frame storage (a first-run frame and a seeded frame on one canvas), the fixed date, a phone frame taken by
 *     touch with a phone's user agent at 2x, a pinned state and a DOM option from the runtime, and the `at` counts per frame
 *
 * The page checks use the skill's own Playwright. The capture runs need a project with Playwright and esbuild:
 *
 *   CANVAS_TEST_PROJECT=/path/to/project node --test tool/tests/runtime.test.mjs
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";

import { chromium } from "playwright";

import { toolArgs } from "./skill-tools.mjs";

const PROJECT = process.env.CANVAS_TEST_PROJECT;
const made = [];
const scratch = (name) => {
  const dir = mkdtempSync(path.join(tmpdir(), `canvas-runtime-${name}-`));
  made.push(dir);
  return dir;
};
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

/* Imported per test, so a missing module fails each test on its own instead of the whole file. */
const runtimeBundle = () => import("../runtime-bundle.mjs");
const runtime = () => import("../runtime/canvas-runtime.js");

/** A WebP's size in pixels, from its header. */
function pixelSize(bytes) {
  const chunk = bytes.subarray(12, 16).toString("latin1");
  if (chunk === "VP8 ") return { w: bytes.readUInt16LE(26) & 0x3fff, h: bytes.readUInt16LE(28) & 0x3fff };
  if (chunk === "VP8L") {
    const bits = bytes.readUInt32LE(21);
    return { w: (bits & 0x3fff) + 1, h: ((bits >> 14) & 0x3fff) + 1 };
  }
  if (chunk === "VP8X") return { w: bytes.readUIntLE(24, 3) + 1, h: bytes.readUIntLE(27, 3) + 1 };
  throw new Error(`not a picture this test reads (${chunk})`);
}

/* ------------------------------------------------------------------ the frame's inputs */

test("storage: the project's for every frame, a screen's key replaces it, a file value is read inside the project", async () => {
  const { frameStorage } = await runtimeBundle();
  const root = scratch("storage");
  mkdirSync(path.join(root, "design-canvas", "project", "seeds"), { recursive: true });
  writeFileSync(path.join(root, "design-canvas", "project", "seeds", "budget.json"), '{"spent":1168}');
  const settings = { storage: { local: { theme: "dark", "budget.v1": "{}" }, session: {} } };
  assert.equal(frameStorage({ id: "plain" }, {}, root), null, "nothing named: nothing planted");
  assert.deepEqual(frameStorage({ id: "a" }, settings, root), { local: { theme: "dark", "budget.v1": "{}" }, session: {} });
  assert.deepEqual(
    frameStorage({ id: "b", storage: { local: { "budget.v1": { file: "design-canvas/project/seeds/budget.json" } }, session: { tab: "history" } } }, settings, root),
    { local: { theme: "dark", "budget.v1": '{"spent":1168}' }, session: { tab: "history" } },
  );
  /* The settings hold a file value already resolved to its absolute path (project-settings.mjs). */
  const absolute = { storage: { local: { "budget.v1": { file: path.join(root, "design-canvas", "project", "seeds", "budget.json") } }, session: {} } };
  assert.deepEqual(frameStorage({ id: "c" }, absolute, root), { local: { "budget.v1": '{"spent":1168}' }, session: {} });
  assert.throws(() => frameStorage({ id: "d", storage: { local: { x: { file: "../outside.json" } } } }, {}, root), /d: storage\.local "x" names \.\.\/outside\.json, which is not inside the project/);
  assert.throws(() => frameStorage({ id: "e", storage: { local: { x: { file: "design-canvas/project/seeds/none.json" } } } }, {}, root), /e: storage\.local "x" names design-canvas\/project\/seeds\/none\.json, which does not exist/);
});

test("clock: a screen's replaces the project's, and a date alone is local midnight", async () => {
  const { frameClock } = await runtimeBundle();
  const { parseClock } = await runtime();
  assert.equal(frameClock({ id: "a" }, {}), null);
  assert.equal(frameClock({ id: "a" }, { clock: "2026-10-31T09:41:00" }), "2026-10-31T09:41:00");
  assert.equal(frameClock({ id: "a", clock: "2026-11-13" }, { clock: "2026-10-31T09:41:00" }), "2026-11-13");
  assert.equal(parseClock("2026-10-31T09:41:00"), new Date(2026, 9, 31, 9, 41, 0).getTime());
  assert.equal(parseClock("2026-10-31"), new Date(2026, 9, 31).getTime(), "a date with no time is that day's start where the page runs");
  assert.equal(parseClock("2026-10-31T09:41:00Z"), Date.UTC(2026, 9, 31, 9, 41, 0));
  assert.ok(Number.isNaN(parseClock("soon")));
});

test("touch: a phone or tablet frame only, only when the settings ask, with a phone's user agent", async () => {
  const { touchOf, touchContext } = await runtimeBundle();
  const settings = { devices: { phone: { touch: true }, tablet: { touch: false } } };
  assert.equal(touchOf({ id: "a" }, settings), null, "a desktop frame is never taken by touch");
  assert.equal(touchOf({ id: "a", device: "desktop" }, settings), null);
  assert.equal(touchOf({ id: "a", device: "tablet" }, settings), null, "the tablet was not asked for");
  assert.equal(touchOf({ id: "a", device: "phone" }, settings), "phone");
  assert.equal(touchOf({ id: "a", device: "phone" }, {}), null, "off unless the settings say so");
  const phone = touchContext("phone");
  assert.equal(phone.isMobile, true);
  assert.equal(phone.hasTouch, true);
  assert.match(phone.userAgent, /iPhone/);
  assert.match(touchContext("tablet").userAgent, /iPad/);
});

test("drawn parts read a shot with the project's stack and the page's own file", async () => {
  const { drawnPartsOptions } = await runtimeBundle();
  assert.deepEqual(drawnPartsOptions(null, "/p", "/"), { stack: null, pageFile: null }, "no adapter: today's reading");
  const stack = { kind: "plain", ownerReader: "dom" };
  assert.deepEqual(drawnPartsOptions({ stack }, "/p", "/"), { stack, pageFile: null }, "an adapter that does not own pages");
  const pageOwner = (root, route) => (route.split("?")[0] === "/settings" ? `${root}/public/settings.html` : null);
  assert.deepEqual(drawnPartsOptions({ stack, pageOwner }, "/p", "/settings?canvas=x"), { stack, pageFile: "/p/public/settings.html" });
});

test("the at counts of a run, keyed by frame, as atProblems reads them", async () => {
  const { atFound } = await runtimeBundle();
  assert.deepEqual(atFound([{ screenId: "a", atCounts: { "css=.hero": 1 } }, { screenId: "b" }, { screenId: "c", atCounts: { "css=.hero": 0 } }]), {
    a: { "css=.hero": 1 },
    c: { "css=.hero": 0 },
  });
});

/* ------------------------------------------------------------------ the bundle */

/** A project folder holding a states file, one DOM option and a host bridge. */
function runtimeProject() {
  const root = scratch("bundle");
  const project = path.join(root, "design-canvas", "project");
  mkdirSync(path.join(project, "explore", "w1", "hero"), { recursive: true });
  writeFileSync(path.join(project, "states.js"), 'import { OVER } from "./seeds.js";\nexport const STATES = {\n  over() { localStorage.setItem("over", OVER); },\n  later: { before() { window.__before = true; }, ready() { document.body.dataset.ready = "yes"; } },\n};\n');
  writeFileSync(path.join(project, "seeds.js"), 'export const OVER = "1";\n');
  writeFileSync(
    path.join(project, "explore", "w1", "hero", "1-paste-first.js"),
    'export const option = { label: "Paste first" };\nexport const states = {\n  default: () => `<section class="hero">Paste first</section>`,\n  empty: () => `<section class="hero">Nothing pasted</section>`,\n};\nexport const replace = "element";\n',
  );
  writeFileSync(
    path.join(project, "host-bridge.js"),
    'export const expose = { electron: { ipcRenderer: { invoke: async (channel) => (channel === "app:version" ? "9.9.9" : null) } } };\nexport function tauri(command, args) { return command === "greet" ? `Hello, ${args.name}` : null; }\n',
  );
  return {
    root,
    states: path.join(project, "states.js"),
    options: [{ name: "w1/hero/1-paste-first", file: path.join(project, "explore", "w1", "hero", "1-paste-first.js"), at: "css=.hero" }],
    hostBridge: path.join(project, "host-bridge.js"),
  };
}

test("bundleRuntime builds one script from the runtime, the states file, the options and the host bridge", async () => {
  const { bundleRuntime } = await runtimeBundle();
  const one = runtimeProject();
  const bundle = await bundleRuntime({ states: one.states, options: one.options, hostBridge: one.hostBridge });
  assert.equal(typeof bundle.code, "string");
  assert.ok(bundle.code.length > 0);
  assert.doesNotMatch(bundle.code, /^\s*(import|export)\b/m, "a classic script the page runs as it is");
  for (const file of [one.states, path.join(path.dirname(one.states), "seeds.js"), one.options[0].file, one.hostBridge])
    assert.ok(bundle.inputs.includes(realpathSync(file)), `${path.basename(file)} is an input of the bundle`);
  const bare = await bundleRuntime({});
  assert.ok(bare.code.length > 0, "the runtime alone, for storage");
  assert.ok(bare.inputs.every((file) => !file.includes(`${path.sep}design-canvas${path.sep}`)), "no project file in a bare bundle");
});

/* ------------------------------------------------------------------ in a page */

let browser;
before(async () => {
  browser = await chromium.launch();
});
after(async () => browser?.close());

/** A small HTTP app: `routes` maps a path to the HTML it answers. Resolves to `{ base, close }`. */
async function serve(routes) {
  const server = http.createServer((request, response) => {
    const html = routes[new URL(request.url, "http://x").pathname];
    response.writeHead(html ? 200 : 404, { "content-type": "text/html; charset=utf-8" });
    response.end(html ?? "not found");
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { base: `http://127.0.0.1:${server.address().port}`, close: () => server.close() };
}

/** A page whose script reads, as an app would, what the runtime planted before it ran. */
const APP = `<!doctype html><html><head><meta charset="utf-8"><title>App</title></head><body><main id="main"><section class="hero">Today's hero</section></main><p id="out"></p>
<script>
  window.__readAtStart = { tab: sessionStorage.getItem("tab"), theme: localStorage.getItem("theme"), over: localStorage.getItem("over"), before: Boolean(window.__before), year: new Date().getFullYear() };
  sessionStorage.setItem("seen", "1");
</script><a href="/next">Next</a></body></html>`;

/** A fresh context with the bundle for `one` and the frame's `config`, at `url`. */
async function openWith(code, config, url, { runtimeScript }) {
  const context = await browser.newContext();
  await context.addInitScript(runtimeScript(code, config));
  const page = await context.newPage();
  const errors = [];
  page.on("console", (message) => message.type() === "error" && errors.push(message.text()));
  await page.goto(url);
  return { context, page, errors };
}

test("in a page: storage before the app's scripts, an app's own write kept, and the clock for a page with no driver", async () => {
  const { bundleRuntime, runtimeScript } = await runtimeBundle();
  const app = await serve({ "/": APP, "/next": APP });
  try {
    const { code } = await bundleRuntime({});
    const { context, page } = await openWith(code, { storage: { local: { theme: "dark" }, session: { tab: "history" } }, clock: "2030-05-01T10:00:00" }, `${app.base}/`, { runtimeScript });
    try {
      const first = await page.evaluate(() => window.__readAtStart);
      assert.equal(first.tab, "history", "session storage is there before the app reads it");
      assert.equal(first.theme, "dark");
      assert.equal(first.year, 2030, "the page believes it is the clock's time");
      assert.equal(await page.evaluate(() => new Date().getMonth()), 4);
      assert.ok(await page.evaluate(() => Date.now() >= new Date(2030, 4, 1, 10).getTime()), "and its time moves on from there");
      await page.evaluate(() => sessionStorage.setItem("tab", "trends"));
      await page.click("text=Next");
      await page.waitForURL("**/next");
      assert.equal(await page.evaluate(() => window.__readAtStart.tab), "trends", "a value the app wrote is kept on its next page");
    } finally {
      await context.close();
    }
  } finally {
    app.close();
  }
});

test("in a page: the named state in both shapes marks the page, an unknown one marks it unknown", async () => {
  const { bundleRuntime, runtimeScript } = await runtimeBundle();
  const one = runtimeProject();
  const app = await serve({ "/": APP });
  try {
    const { code } = await bundleRuntime({ states: one.states });
    const mark = (page) => page.waitForFunction(() => document.documentElement.getAttribute("data-canvas-pinned"), null, { timeout: 5000 }).then((handle) => handle.jsonValue());

    const over = await openWith(code, {}, `${app.base}/?canvas=over`, { runtimeScript });
    assert.equal(await mark(over.page), "1");
    assert.equal(await over.page.evaluate(() => window.__readAtStart.over), "1", "id() {} ran before the app's scripts");
    await over.context.close();

    const later = await openWith(code, {}, `${app.base}/?canvas=later`, { runtimeScript });
    assert.equal(await mark(later.page), "1");
    assert.equal(await later.page.evaluate(() => window.__readAtStart.before), true, "before() ran before the app's scripts");
    assert.equal(await later.page.evaluate(() => document.body.dataset.ready), "yes", "ready() ran once the app had loaded, before the mark");
    await later.context.close();

    const none = await openWith(code, {}, `${app.base}/?canvas=gone`, { runtimeScript });
    assert.equal(await mark(none.page), "unknown");
    assert.ok(none.errors.some((line) => /Unknown pinned state "gone"/.test(line)), "the console names the missing state, as the capture reads it");
    await none.context.close();

    const unpinned = await openWith(code, {}, `${app.base}/`, { runtimeScript });
    await unpinned.page.waitForTimeout(300);
    assert.equal(await unpinned.page.evaluate(() => document.documentElement.getAttribute("data-canvas-pinned")), null, "no state asked, no mark");
    await unpinned.context.close();
  } finally {
    app.close();
  }
});

test("in a page: a DOM option takes the element's place, stays there when the app redraws, and follows the address", async () => {
  const { bundleRuntime, runtimeScript } = await runtimeBundle();
  const one = runtimeProject();
  const app = await serve({ "/": APP });
  try {
    const { code } = await bundleRuntime({ options: one.options });
    const { context, page, errors } = await openWith(code, {}, `${app.base}/?explore=w1/hero/1-paste-first&state=default`, { runtimeScript });
    try {
      const placed = () =>
        page.evaluate(() => ({
          option: [...document.querySelectorAll("[data-explore-state]")].map((one) => `${one.getAttribute("data-explore-state")}:${one.textContent}`),
          shown: [...document.querySelectorAll(".hero")].filter((one) => one.offsetParent !== null).map((one) => one.textContent),
        }));
      await page.waitForSelector("[data-explore-state]");
      assert.deepEqual(await placed(), { option: ["w1/hero/1-paste-first:default:Paste first"], shown: ["Paste first"] }, "the option in place of the element, the element hidden");
      /* The mark is the frame's claim as the exploration map writes it (explore-map.mjs), the same one the other stacks' slots carry. */
      assert.equal(await page.evaluate(() => Boolean(document.querySelector('[data-explore-state="w1/hero/1-paste-first:default"]:not(:empty)'))), true, "the option frame's claim holds");
      /* The app redraws its main area, as a tab switch does. */
      await page.evaluate(() => {
        document.getElementById("main").innerHTML = `<section class="hero">Today's hero, again</section>`;
      });
      await page.waitForFunction(() => document.querySelector("[data-explore-state]")?.isConnected && document.querySelectorAll(".hero:not([data-explore-state] .hero)").length >= 1);
      await page.waitForTimeout(100);
      assert.deepEqual(await placed(), { option: ["w1/hero/1-paste-first:default:Paste first"], shown: ["Paste first"] }, "placed again after the redraw");
      await page.evaluate(() => window.history.pushState(null, "", "/?explore=w1/hero/1-paste-first&state=empty"));
      await page.waitForFunction(() => document.querySelector("[data-explore-state]")?.getAttribute("data-explore-state") === "w1/hero/1-paste-first:empty");
      assert.deepEqual(await placed(), { option: ["w1/hero/1-paste-first:empty:Nothing pasted"], shown: ["Nothing pasted"] }, "the next state, from the address");
      assert.deepEqual(errors, []);
    } finally {
      await context.close();
    }
  } finally {
    app.close();
  }
});

test("in a page: the host bridge answers what a desktop shell's preload and Tauri's invoke would", async () => {
  const { bundleRuntime, runtimeScript } = await runtimeBundle();
  const one = runtimeProject();
  const app = await serve({ "/": APP });
  try {
    const { code } = await bundleRuntime({ hostBridge: one.hostBridge });
    const { context, page } = await openWith(code, {}, `${app.base}/`, { runtimeScript });
    try {
      assert.equal(await page.evaluate(() => window.electron.ipcRenderer.invoke("app:version")), "9.9.9");
      assert.equal(await page.evaluate(() => window.__TAURI_INTERNALS__.invoke("greet", { name: "Ada" })), "Hello, Ada");
    } finally {
      await context.close();
    }
  } finally {
    app.close();
  }
});

/* ------------------------------------------------------------------ the capture */

const needsProject = (name, run) =>
  PROJECT ? test(name, { timeout: 400_000 }, run) : test(name, { skip: "set CANVAS_TEST_PROJECT to a project that has playwright and esbuild to run this test" }, run);

/** A plain app with no framework: it prints the date, its storage, and how the browser says it is held. */
const PLAIN = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Plain</title>
<style>body{margin:0;font:16px sans-serif;background:#fff} .hero{padding:12px;background:#eef} #out div{padding:2px 12px}</style></head>
<body><main id="main"><section class="hero">Today's hero</section></main><div id="out"></div>
<script>
  const pad = (n) => String(n).padStart(2, "0");
  const d = new Date();
  const lines = ["Today is " + d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate())];
  const budget = localStorage.getItem("budget.v1");
  lines.push(budget ? "Budget: " + budget : "Getting started");
  const tab = sessionStorage.getItem("tab");
  if (tab) lines.push("Tab: " + tab);
  if (localStorage.getItem("over") === "1") lines.push("Over the plan");
  lines.push("pointer: " + (matchMedia("(pointer: coarse)").matches ? "coarse" : "fine"));
  lines.push("hover: " + (matchMedia("(hover: none)").matches ? "none" : "hover"));
  lines.push("touch: " + (navigator.maxTouchPoints > 0 ? "yes" : "no"));
  lines.push("ua: " + (/iPhone/.test(navigator.userAgent) ? "iPhone" : "other"));
  document.getElementById("out").innerHTML = lines.map((line) => "<div>" + line + "</div>").join("");
</script></body></html>`;

needsProject("the capture plants each frame's storage and the fixed date, takes a phone frame by touch, and pins and slots through the runtime", async () => {
  const app = await serve({ "/": PLAIN });
  try {
    const dir = scratch("capture");
    symlinkSync(path.join(PROJECT, "node_modules"), path.join(dir, "node_modules"));
    const canvas = path.join(dir, "design-canvas");
    const project = path.join(canvas, "project");
    mkdirSync(path.join(project, "seeds"), { recursive: true });
    mkdirSync(path.join(project, "explore", "w1", "hero"), { recursive: true });
    writeFileSync(path.join(dir, "index.html"), PLAIN);
    writeFileSync(path.join(project, "seeds", "budget.txt"), "1168");
    writeFileSync(path.join(project, "states.js"), 'export const STATES = { over() { localStorage.setItem("over", "1"); } };\n');
    writeFileSync(
      path.join(project, "explore", "w1", "hero", "1-paste-first.js"),
      'export const option = { label: "Paste first" };\nexport const states = { default: () => `<section class="hero">Paste first</section>` };\nexport const replace = "element";\n',
    );
    writeFileSync(
      path.join(project, "explore", "w1", "map.json"),
      JSON.stringify({ questions: [{ id: "hero", slot: "index.html:4", at: "css=.hero", today: { route: "/" }, states: [{ id: "default" }], reuse: [] }] }),
    );
    const screen = (id, extra = {}) => ({ id, label: id, note: `The ${id} frame.`, route: "/", ...extra });
    const declaration = {
      title: "W1",
      note: "Frames of the plain fixture.",
      viewport: { w: 800, h: 600 },
      devices: { phone: { w: 402, h: 874 } },
      flows: [
        {
          id: "w1",
          title: "W1",
          note: "Frames of the plain fixture.",
          screens: [
            screen("seeded", { storage: { local: { "budget.v1": { file: "design-canvas/project/seeds/budget.txt" } }, session: { tab: "history" } }, expect: ["Budget: 1168", "Tab: history", "Today is 2026-10-31", "pointer: fine"] }),
            screen("first-run", { expect: ["Getting started", "Today is 2026-10-31"], expectMissing: ["Budget:", "Tab:"] }),
            screen("own-clock", { clock: "2026-11-13T18:40:00", expect: ["Today is 2026-11-13"] }),
            screen("phone", { device: "phone", expect: ["pointer: coarse", "hover: none", "touch: yes", "ua: iPhone"] }),
            screen("pinned", { state: "over", expect: ["Over the plan"] }),
            screen("option", { route: "/?explore=w1/hero/1-paste-first&state=default", expect: ["Paste first"], expectMissing: ["Today's hero"] }),
          ],
          edges: [],
        },
      ],
    };
    writeFileSync(path.join(project, "flows.ts"), `export const CANVASES = ${JSON.stringify({ w1: declaration }, null, 2)};\n`);
    writeFileSync(
      path.join(canvas, "settings.json"),
      JSON.stringify({ appUrl: app.base, stack: "plain", clock: "2026-10-31T09:41:00", devices: { phone: { touch: true } }, pictureScale: 2 }),
    );
    const dumped = spawnSync(process.execPath, toolArgs("dump-screens.mjs", dir, ["--canvas", "w1"]), { cwd: dir, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
    assert.equal(dumped.status, 0, `dump-screens failed: ${dumped.stderr}`);
    writeFileSync(path.join(dir, "w1.screens.json"), dumped.stdout);
    const run = await new Promise((resolve) => {
      let out = "";
      const child = spawn(
        process.execPath,
        toolArgs("capture.mjs", dir, ["--canvas", "w1", "--url", app.base, "--no-login-check", "--no-delta", "--screens-file", path.join(dir, "w1.screens.json"), "--no-warm", "--all"]),
        { cwd: dir },
      );
      child.stdout.on("data", (chunk) => (out += chunk));
      child.stderr.on("data", (chunk) => (out += chunk));
      child.on("close", (code) => resolve({ code, out }));
    });
    const manifest = JSON.parse(readFileSync(path.join(canvas, "shots", "w1", "manifest.json"), "utf8"));
    const shotOf = (id) => manifest.shots.find((one) => one.screenId === id);
    for (const id of ["seeded", "first-run", "own-clock", "phone", "pinned", "option"]) {
      const shot = shotOf(id);
      assert.ok(shot, `${id} was photographed\n${run.out}`);
      assert.deepEqual(shot.claims.filter((one) => !one.met), [], `${id} proves its claims\n${run.out}`);
    }
    const phone = shotOf("phone");
    assert.equal(phone.w, 402, "the manifest keeps the phone's CSS width");
    assert.equal(phone.scale, 2);
    assert.deepEqual(pixelSize(readFileSync(path.join(canvas, "shots", "w1", phone.file))), { w: 804, h: phone.h * 2 }, "the phone's picture at twice its pixels");
    /* The map's `at`, counted on every frame of the canvas: one on today's surface and on the option's own frame, before the option. */
    for (const id of ["seeded", "first-run", "own-clock", "phone", "pinned", "option"]) assert.deepEqual(shotOf(id).atCounts, { "css=.hero": 1 }, `${id} counts the map's at`);
    /* The files a frame's picture is made of: its seed, the states file of a pinned frame, the option's file. */
    assert.ok(Object.keys(shotOf("seeded").stamp.sources).includes("design-canvas/project/seeds/budget.txt"), "the seed file is in the seeded frame's stamp");
    assert.ok(Object.keys(shotOf("pinned").stamp.sources).includes("design-canvas/project/states.js"), "the states file is in the pinned frame's stamp");
    assert.ok(Object.keys(shotOf("option").stamp.sources).includes("design-canvas/project/explore/w1/hero/1-paste-first.js"), "the option file is in its frame's stamp");
    const plainSources = Object.keys(shotOf("first-run").stamp.sources);
    for (const file of ["design-canvas/project/seeds/budget.txt", "design-canvas/project/states.js", "design-canvas/project/explore/w1/hero/1-paste-first.js"])
      assert.ok(!plainSources.includes(file), `a frame with no seed, pin or option is not made of ${file}`);
  } finally {
    app.close();
  }
});
