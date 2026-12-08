/**
 * The explorer on a real page (`explore.mjs`), for what it must never get wrong about the pages it is given:
 *   - the overlays declared in design-canvas/dismiss.json (a first-visit welcome seeded away, a promotion clicked away) are never
 *     explored as the page's states, and the run says what it clicked; without the file, the explorer finds them on every page
 *     itself, dismisses them and records them there;
 *   - every address named in `--routes` is explored, two records of one page template included; the one-per-template rule is for
 *     the links it finds itself;
 *   - the tablet and the phone: with `--tablet` or `--phone`, or a canvas that declares `devices.tablet` or `devices.phone`, each
 *     page is explored at that device's size too, its states written as that device's screens (`device: "tablet"` or "phone",
 *     the page at rest the desktop's twin) with the sizes in `devices`, which snap's per-page canvases and the canvas file it
 *     declares carry on.
 *
 *   node --test tool/tests/explore-devices.test.mjs
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";

import { chromium } from "playwright";

import { project } from "../dump-screens.mjs";
import { cachedJobs, deviceFlag, devicePlan, devicePlans, DEVICE_VIEWPORTS, twinsOf } from "../explore-pages.mjs";
import { pageCanvases } from "../page-canvases.mjs";
import { declareCanvas, deviceArgs } from "../snap.mjs";
import { NO_SKILL_DEPS, toolArgs } from "./skill-tools.mjs";

const made = [];
let server;
let base;

/**
 * A small workspace: a task page per record (`/tasks/<n>`) with a details dialog, a wide layout with a side list of links and a
 * narrow one with a Menu button instead, a welcome dialog on a first visit (gone once `welcome-seen` is stored) and a promotion
 * on every visit (gone on No Thanks).
 */
const page = (n) => `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Task ${n}</title>
<style>
  body{margin:0;font:16px/1.4 sans-serif} main{padding:24px} .wide{display:block} .narrow{display:none}
  @media (max-width: 600px){ .wide{display:none} .narrow{display:block} }
  [role=dialog]{position:fixed;inset:80px 40px auto;background:#fff;border:1px solid #333;padding:16px}
  [role=menu]{position:fixed;top:60px;left:16px;background:#fff;border:1px solid #333;padding:8px}
</style></head><body>
<nav class="wide"><a href="/tasks/7">Task seven</a> <a href="/tasks/9">Task nine</a></nav>
<div class="narrow"><button id="menu-button" aria-haspopup="menu">Menu</button></div>
<main><h1>Task ${n}</h1><p>Opened by a returning member</p><button id="details">Show Details</button> <button id="phone">Call</button></main>
<script>
  const modal = (id, title, button, done) => {
    const box = document.createElement("div");
    box.id = id; box.setAttribute("role", "dialog"); box.setAttribute("aria-modal", "true");
    box.innerHTML = "<h2>" + title + "</h2><p>" + title + " text</p><button>" + button + "</button>";
    box.querySelector("button").onclick = () => { done?.(); box.remove(); };
    document.body.append(box);
  };
  document.getElementById("details").onclick = () => modal("details-box", "Details of task ${n}", "Close");
  /* A dialog titled "Phone": its desktop state's id ends in "-phone", as a phone state's once did. */
  document.getElementById("phone").onclick = () => modal("phone-box", "Phone", "Close");
  document.getElementById("menu-button").onclick = () => {
    const menu = document.createElement("div");
    menu.setAttribute("role", "menu");
    menu.innerHTML = '<div role="menuitem">Account settings</div><div role="menuitem">Help center</div>';
    document.body.append(menu);
    document.addEventListener("keydown", (e) => e.key === "Escape" && menu.remove(), { once: true });
  };
  if (!localStorage.getItem("welcome-seen")) modal("welcome", "Welcome aboard", "Got It", () => localStorage.setItem("welcome-seen", "1"));
  setTimeout(() => modal("promo", "Holiday offer", "No Thanks"), 150);
</script></body></html>`;

/**
 * A slow record page (`/items/<n>`): a "Loading..." skeleton until its data arrives, asked by a POST answered as an event stream
 * after `ITEM_DELAY_MS`, then the record's own name and a button. `/stuck` never finishes loading.
 */
const ITEM_DELAY_MS = 3000;
const NAMES = { 3: "Brass Lamp", 5: "Oak Table" };
const item = (n) => `<!doctype html><html><head><meta charset="utf-8"><title>Item</title>
<style>body{margin:0;font:16px/1.4 sans-serif} main{padding:24px} .skeleton{height:80px;background:#ddd} [role=dialog]{position:fixed;inset:80px 40px auto;background:#fff;border:1px solid #333;padding:16px}</style>
</head><body><main><h1>Record details</h1><div id="body"><div class="skeleton"></div><p>Loading...</p></div></main>
<script>
  fetch("/api/graphql/stream", { method: "POST", headers: { "content-type": "application/json", accept: "text/event-stream" }, body: JSON.stringify({ operationName: "RecordDetails", query: "query RecordDetails { item }", variables: { id: ${n} } }) })
    .then((r) => r.text())
    .then((text) => {
      const data = JSON.parse(text.split("\\n").find((line) => line.startsWith("data: ")).slice(6));
      const body = document.getElementById("body");
      body.textContent = "";
      const name = document.createElement("h2");
      name.textContent = data.data.item.name;
      const button = document.createElement("button");
      button.textContent = "Show History";
      button.onclick = () => {
        const box = document.createElement("div");
        box.setAttribute("role", "dialog"); box.setAttribute("aria-modal", "true");
        box.textContent = "History of " + data.data.item.name;
        document.body.append(box);
      };
      body.append(name, button);
    });
</script></body></html>`;

/**
 * A loaded board (`/live/<n>`) that keeps two marks the capture's placeholder list names: a small pulsing status dot on the page,
 * and in each of its four panels a wide pulsing "live" bar that never stops.
 */
const live = (n) => `<!doctype html><html><head><meta charset="utf-8"><title>Board</title>
<style>body{margin:0;font:16px/1.4 sans-serif} main{padding:24px} @keyframes pulse{50%{opacity:.4}} .animate-pulse{animation:pulse 1.2s infinite} .dot{display:inline-block;width:8px;height:8px;border-radius:4px;background:#2b2} .bar{height:6px;width:120px;background:#2b2} [role=dialog]{position:fixed;inset:80px 40px auto;background:#fff;border:1px solid #333;padding:16px}</style>
</head><body><main><h1>Board ${n} <span class="dot animate-pulse"></span></h1><p>Every line is live</p>
${["North", "South", "East", "West"].map((one) => `<button data-panel="${one}">Open ${one}</button>`).join(" ")}</main>
<script>
  for (const button of document.querySelectorAll("[data-panel]"))
    button.onclick = () => {
      const box = document.createElement("div");
      box.setAttribute("role", "dialog"); box.setAttribute("aria-modal", "true");
      const title = document.createElement("h2");
      title.textContent = button.dataset.panel + " line";
      const bar = document.createElement("div");
      bar.className = "bar animate-pulse";
      box.append(title, bar);
      document.body.append(box);
    };
</script></body></html>`;

before(async () => {
  server = http.createServer((req, res) => {
    const pathname = new URL(req.url, "http://x").pathname;
    const liveMatch = /^\/live\/(\d+)$/.exec(pathname);
    if (liveMatch) {
      res.writeHead(200, { "content-type": "text/html" });
      return res.end(live(liveMatch[1]));
    }
    if (req.method === "POST" && pathname === "/api/graphql/stream") {
      let raw = "";
      req.on("data", (chunk) => (raw += chunk));
      req.on("end", () => {
        const id = JSON.parse(raw).variables.id;
        setTimeout(() => {
          res.writeHead(200, { "content-type": "text/event-stream" });
          res.end(`event: next\ndata: ${JSON.stringify({ data: { item: { id, name: NAMES[id] ?? `Item ${id}` } } })}\n\nevent: complete\ndata:\n\n`);
        }, ITEM_DELAY_MS);
      });
      return;
    }
    const itemMatch = /^\/items\/(\d+)$/.exec(pathname);
    if (itemMatch || pathname === "/stuck") {
      res.writeHead(200, { "content-type": "text/html" });
      return res.end(itemMatch ? item(itemMatch[1]) : "<!doctype html><html><body><h1>Reports</h1><p>Loading...</p></body></html>");
    }
    const match = /^\/tasks\/(\d+)$/.exec(pathname);
    if (req.url === "/") {
      res.writeHead(302, { location: "/tasks/7" });
      return res.end();
    }
    if (!match) {
      res.writeHead(404, { "content-type": "text/plain" });
      return res.end("nothing here");
    }
    res.writeHead(200, { "content-type": "text/html" });
    res.end(page(match[1]));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  await new Promise((resolve) => server?.close(resolve));
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

const write = (root, file, text) => {
  mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  writeFileSync(path.join(root, file), text);
};
function workspace({ dismiss = true, flows = null } = {}) {
  const root = mkdtempSync(path.join(tmpdir(), "explore-devices-"));
  made.push(root);
  write(root, "package.json", JSON.stringify({ name: "workspace", private: true }));
  write(root, "design-canvas/settings.json", JSON.stringify({ appUrl: base }));
  if (dismiss) write(root, "design-canvas/dismiss.json", JSON.stringify({ "*": [{ localStorage: { "welcome-seen": "1" } }, { click: "No Thanks" }] }));
  if (flows) write(root, "design-canvas/project/flows.ts", flows);
  return root;
}
const explore = (root, args) =>
  new Promise((resolve) => {
    const child = spawn(process.execPath, toolArgs("explore.mjs", root, ["--canvas", "tasks", "--lanes", "2", "--depth", "2", ...args]), { cwd: root });
    let output = "";
    child.stdout.on("data", (chunk) => (output += chunk));
    child.stderr.on("data", (chunk) => (output += chunk));
    child.on("close", (status) => resolve({ status, output }));
  });
const generated = (root) => JSON.parse(readFileSync(path.join(root, "design-canvas", "generated", "tasks.json"), "utf8"));
const screensOf = (out) => out.flows.flatMap((flow) => flow.screens);
const textOf = (screens) => JSON.stringify(screens.map((one) => [one.label, one.expect, one.surface ?? null]));

test("--phone reads a size or none; a canvas with a phone covers its own pages, by template, and a run's own canvas every page", () => {
  assert.equal(deviceFlag(["--routes", "/a"], "phone"), null);
  assert.equal(deviceFlag(["--phone"], "phone"), true);
  assert.equal(deviceFlag(["--phone", "--routes", "/a"], "phone"), true);
  assert.deepEqual(deviceFlag(["--phone", "402x874"], "phone"), { w: 402, h: 874 });
  const phone = { w: 402, h: 874 };
  const canvases = [
    { slug: "signup", devices: { phone }, routes: ["/tasks/7?canvas=paid", "/inbox"] },
    { slug: "settings", devices: {}, routes: ["/settings"] },
  ];
  const phonePlan = (args) => devicePlan({ device: "phone", ...args });
  assert.equal(phonePlan({ slug: "settings", canvases: [canvases[1]] }), null, "no canvas declares a phone");
  const byPage = phonePlan({ slug: "product", canvases });
  assert.equal(byPage.all, false);
  assert.deepEqual([...byPage.templates].sort(), ["/inbox", "/tasks/:id"]);
  assert.deepEqual(byPage.viewport, phone);
  assert.deepEqual(phonePlan({ slug: "signup", canvases }), { viewport: phone, all: true, templates: new Set() });
  assert.deepEqual(phonePlan({ flag: true, slug: "settings", canvases: [canvases[1]] }).viewport, DEVICE_VIEWPORTS.phone);
  assert.deepEqual(phonePlan({ flag: { w: 375, h: 667 }, slug: "signup", canvases }).viewport, { w: 375, h: 667 });
  const twins = twinsOf(
    [{ id: "a", steps: [] }, { id: "b", steps: [{ click: "Show Details" }] }],
    [{ id: "a-phone", steps: [] }, { id: "m-phone", steps: [{ click: "Menu" }] }, { id: "b-phone", steps: [{ click: "Show Details" }] }],
  );
  assert.deepEqual([...twins], [["a-phone", "a"], ["b-phone", "b"]]);
});

test("the tablet is planned as the phone is: an iPad held landscape unless sized, a canvas with a tablet covers its pages, and --no-tablet leaves it out", () => {
  assert.deepEqual(DEVICE_VIEWPORTS.tablet, { w: 1024, h: 768 });
  assert.equal(deviceFlag(["--tablet", "--phone"], "tablet"), true);
  assert.deepEqual(deviceFlag(["--tablet", "768x1024"], "tablet"), { w: 768, h: 1024 });
  assert.equal(deviceFlag(["--phone", "390x844"], "tablet"), null);
  const tablet = { w: 1180, h: 820 };
  const canvases = [
    { slug: "board", devices: { tablet }, routes: ["/board/3"] },
    { slug: "signup", devices: { phone: { w: 402, h: 874 } }, routes: ["/inbox"] },
  ];
  /* Asked for: every page, at the size the run's own canvas, else any canvas, declares, else the iPad. */
  assert.deepEqual(devicePlans(["--tablet"], { slug: "board", canvases }).tablet, { viewport: tablet, all: true, templates: new Set() });
  assert.deepEqual(devicePlans(["--tablet"], { slug: "fresh", canvases: [] }).tablet.viewport, { w: 1024, h: 768 });
  assert.deepEqual(devicePlans(["--tablet", "768x1024"], { slug: "board", canvases }).tablet.viewport, { w: 768, h: 1024 });
  /* Not asked for: the pages a canvas with a tablet draws, and the phone apart from it. */
  const plans = devicePlans([], { slug: "product", canvases });
  assert.deepEqual([...plans.tablet.templates], ["/board/:id"]);
  assert.equal(plans.tablet.all, false);
  assert.deepEqual([...plans.phone.templates], ["/inbox"]);
  assert.deepEqual(plans.phone.viewport, { w: 402, h: 874 });
  /* Left out: --no-tablet keeps the phone, --no-phone keeps the tablet. */
  assert.equal(devicePlans(["--tablet", "--no-tablet"], { slug: "board", canvases }).tablet, null);
  assert.ok(devicePlans(["--no-tablet"], { slug: "product", canvases }).phone);
  assert.equal(devicePlans(["--no-phone"], { slug: "product", canvases }).phone, null);
  assert.ok(devicePlans(["--no-phone"], { slug: "product", canvases }).tablet);
  assert.equal(devicePlans([], { slug: "product", canvases: [] }).tablet, null, "no canvas declares a tablet and none was asked for");
});

test("the capture's declaration lays a tablet screen out where the canvas draws it: 1024 by 768 with no devices.tablet, its own viewport upright", () => {
  const declaration = (devices) => ({
    title: "T",
    note: "n",
    viewport: { w: 1440, h: 900 },
    ...(devices ? { devices } : {}),
    frameScale: 0.8,
    flows: [
      {
        id: "f",
        title: "F",
        screens: [
          { id: "home", label: "Home", route: "/" },
          { id: "home--tablet", label: "Home", route: "/", device: "tablet", twin: "home" },
          { id: "home-upright--tablet", label: "Home", route: "/", device: "tablet", viewport: { w: 768, h: 1024 } },
          { id: "home--phone", label: "Home", route: "/", device: "phone" },
        ],
        edges: [],
      },
    ],
  });
  const sizes = (served) => Object.fromEntries(served.screens.map((one) => [one.id, one.deviceViewport]));
  assert.deepEqual(sizes(project(declaration(null))), {
    home: { w: 1440, h: 900 },
    "home--tablet": { w: 1024, h: 768 },
    "home-upright--tablet": { w: 768, h: 1024 },
    /* A phone with no declared size is the desktop's, as before; the explorer says so when it writes phone screens. */
    "home--phone": { w: 1440, h: 900 },
  });
  const sized = sizes(project(declaration({ tablet: { w: 1180, h: 820 }, phone: { w: 390, h: 844 } })));
  assert.deepEqual(sized["home--tablet"], { w: 1180, h: 820 });
  assert.deepEqual(sized["home-upright--tablet"], { w: 768, h: 1024 });
  assert.deepEqual(sized["home--phone"], { w: 390, h: 844 });
});

test("a resumed run queues each page's desktop visit before its tablet and phone visits, whatever order the cache holds them in", () => {
  assert.deepEqual(cachedJobs(["/tasks/7 @tablet", "/inbox", "/tasks/7", "/tasks/7 @phone", "/board @phone"]), [
    { route: "/tasks/7", device: "desktop" },
    { route: "/tasks/7", device: "tablet" },
    { route: "/tasks/7", device: "phone" },
    { route: "/inbox", device: "desktop" },
    /* Only a device's visit kept: the desktop one is queued too, since the device's waits for it. */
    { route: "/board", device: "desktop" },
    { route: "/board", device: "phone" },
  ]);
});

test("snap passes the explorer only the device flags and sizes it reads", () => {
  assert.deepEqual(deviceArgs(["--canvas", "x"]).flags, []);
  assert.deepEqual(deviceArgs(["--tablet", "--phone", "402x874"]).flags, ["--tablet", "--phone", "402x874"]);
  assert.deepEqual(deviceArgs(["--tablet", "768x1024", "--no-phone"]).flags, ["--tablet", "768x1024", "--no-phone"]);
  assert.deepEqual(deviceArgs(["--no-tablet", "--no-phone"]).flags, ["--no-tablet", "--no-phone"]);
  assert.match(deviceArgs(["--phone", "40x50"]).error, /--phone 40x50 is not a size the explorer reads: .*--phone 390x844/);
  assert.match(deviceArgs(["--tablet", "10240x768"]).error, /--tablet 10240x768 is not a size/);
});

test("a page with tablet and phone screens keeps both sizes through snap, and a desktop-only page names none", () => {
  const sizes = { tablet: { w: 1024, h: 768 }, phone: { w: 390, h: 844 } };
  const explored = {
    pages: ["/tasks/7", "/board", "/inbox"],
    devices: sizes,
    kinds: [],
    flows: [
      { id: "page-tasks", title: "Task 7", screens: [{ id: "o", route: "/tasks/7", label: "Task 7", steps: [] }, { id: "o--tablet", route: "/tasks/7", label: "Task 7", steps: [], device: "tablet", twin: "o" }, { id: "o--phone", route: "/tasks/7", label: "Task 7", steps: [], device: "phone", twin: "o" }], edges: [] },
      { id: "page-board", title: "Board", screens: [{ id: "b", route: "/board", label: "Board", steps: [] }, { id: "b--tablet", route: "/board", label: "Board", steps: [], device: "tablet", twin: "b" }], edges: [] },
      { id: "pages", title: "Pages", screens: [{ id: "c", route: "/inbox", label: "Inbox", steps: [] }], edges: [] },
    ],
  };
  const pages = pageCanvases(explored);
  assert.deepEqual(pages.find((one) => one.route === "/tasks/7").explored.devices, sizes);
  assert.deepEqual(pages.find((one) => one.route === "/board").explored.devices, { tablet: sizes.tablet }, "only the devices the page has");
  assert.equal(pages.find((one) => one.route === "/inbox").explored.devices, undefined);
});

test("a phone page keeps its size through snap: the page's canvas output holds devices, and the declared canvas file reads it", () => {
  const explored = {
    generatedAt: null,
    appUrl: null,
    pages: ["/tasks/7", "/inbox"],
    devices: { phone: { w: 390, h: 844 } },
    kinds: [],
    flows: [
      { id: "page-tasks", title: "Task 7", screens: [{ id: "o", route: "/tasks/7", label: "Task 7", steps: [] }, { id: "o-phone", route: "/tasks/7", label: "Task 7", steps: [], device: "phone", twin: "o" }], edges: [] },
      { id: "pages", title: "Pages", screens: [{ id: "c", route: "/inbox", label: "Inbox", steps: [] }], edges: [] },
    ],
  };
  const pages = pageCanvases(explored);
  assert.deepEqual(pages.find((one) => one.route === "/tasks/7").explored.devices, { phone: { w: 390, h: 844 } });
  assert.equal(pages.find((one) => one.route === "/inbox").explored.devices, undefined, "a page with no phone screens names no phone");
  const root = mkdtempSync(path.join(tmpdir(), "explore-devices-declare-"));
  made.push(root);
  const canvasDir = path.join(root, "design-canvas");
  write(root, "design-canvas/project/flows.ts", 'import type { CanvasRegistry } from "../core/types";\n\nexport const CANVASES: CanvasRegistry = {\n};\n');
  assert.equal(declareCanvas({ root, canvasDir, slug: "tasks", title: "Tasks" }), true);
  const file = readFileSync(path.join(canvasDir, "project", "canvases", "tasks.ts"), "utf8");
  assert.match(file, /const \{ devices \} = explored as unknown as Pick<CanvasDeclaration, "devices">;/);
  assert.match(file, /\.\.\.\(devices \? \{ devices \} : \{\}\),/);
});

test("declared overlays are dismissed, never explored as states, and every named record of one template is explored", { skip: NO_SKILL_DEPS, timeout: 240_000 }, async () => {
  const root = workspace();
  const run = await explore(root, ["--routes", "/tasks/7,/tasks/9", "--no-phone"]);
  assert.equal(run.status, 0, run.output);
  const out = generated(root);
  assert.deepEqual(out.pages, ["/tasks/7", "/tasks/9"], run.output);
  const screens = screensOf(out);
  assert.doesNotMatch(textOf(screens), /Welcome aboard|Holiday offer/, "an overlay became a state");
  for (const n of [7, 9]) {
    assert.ok(screens.some((one) => one.route === `/tasks/${n}` && (one.steps ?? []).length === 0), `the page at rest of task ${n}`);
    assert.ok(screens.some((one) => one.route === `/tasks/${n}` && one.expect.some((line) => line.includes(`Details of task ${n}`))), `the details of task ${n}`);
  }
  assert.ok(screens.every((one) => !one.device), "no phone asked for");
  assert.equal(out.devices, undefined);
  assert.match(run.output, /dismissed from design-canvas\/dismiss\.json: "No Thanks" x\d+/);

  /* The same app without the dismissals: a plain load shows the overlays, and the explorer finds them on every page it looks at,
     presses them closed itself and writes them to dismiss.json, so no state holds them (dismiss-notices.mjs). */
  const browser = await chromium.launch();
  try {
    const shown = await browser.newPage();
    await shown.goto(`${base}/tasks/7`);
    await shown.getByText("Holiday offer", { exact: true }).waitFor({ timeout: 5000 });
    assert.ok(await shown.getByText("Welcome aboard", { exact: true }).isVisible(), "the fixture's overlays do show without dismiss.json");
  } finally {
    await browser.close();
  }
  const bare = workspace({ dismiss: false });
  const plain = await explore(bare, ["--routes", "/tasks/7", "--no-phone"]);
  assert.equal(plain.status, 0, plain.output);
  assert.match(plain.output, /^notice: "Holiday offer.*pressed its "No Thanks" on every load/m, plain.output);
  const clicks = JSON.parse(readFileSync(path.join(bare, "design-canvas", "dismiss.json"), "utf8"))["*"].filter((one) => one.click).map((one) => one.click);
  assert.ok(clicks.includes("No Thanks"), `the explorer recorded the promotion's close: ${clicks.join(", ")}`);
  assert.doesNotMatch(textOf(screensOf(generated(bare))), /Welcome aboard|Holiday offer/, "an overlay the explorer found itself became a state");
});

test("with --phone every page is explored at the phone's size too: phone screens, the phone-only menu, twins and the size", { skip: NO_SKILL_DEPS, timeout: 240_000 }, async () => {
  const root = workspace();
  const run = await explore(root, ["--routes", "/tasks/7", "--phone", "390x844"]);
  assert.equal(run.status, 0, run.output);
  const out = generated(root);
  assert.deepEqual(out.devices, { phone: { w: 390, h: 844 } });
  const screens = screensOf(out);
  const phone = screens.filter((one) => one.device === "phone");
  const desktop = screens.filter((one) => !one.device);
  assert.ok(desktop.length >= 2 && phone.length >= 2, run.output);
  assert.ok(phone.every((one) => one.id.endsWith("--phone") && !one.viewport), "a phone screen takes its size from the canvas");
  /* A desktop state named Phone and the phone page at rest are two screens, each with its arrows. */
  assert.ok(desktop.some((one) => one.id === "tasks-7-phone"), screens.map((one) => one.id).join(", "));
  assert.ok(phone.some((one) => one.id === "tasks-7--phone"), screens.map((one) => one.id).join(", "));
  const arrows = out.flows.flatMap((flow) => flow.edges);
  assert.ok(arrows.some((one) => one.from === "tasks-7--phone"), "the phone page at rest keeps its arrows");
  assert.ok(arrows.some((one) => one.from === "tasks-7" && one.to === "tasks-7-phone"));
  assert.ok(phone.some((one) => one.expect.some((line) => /Account settings|Help center/.test(line))), "the menu only a phone shows");
  assert.ok(!desktop.some((one) => one.expect.some((line) => /Account settings|Help center/.test(line))), "the desktop has no Menu button");
  const rest = phone.find((one) => (one.steps ?? []).length === 0);
  assert.equal(rest.twin, desktop.find((one) => (one.steps ?? []).length === 0).id);
  assert.doesNotMatch(textOf(screens), /Welcome aboard|Holiday offer/);
  assert.match(run.output, /at the phone's 390 by 844/);
  assert.equal(new Set(screens.map((one) => one.id)).size, screens.length, "ids never repeat");
});

test("with --tablet and --phone a page is explored on all three devices: tablet ids, the wide layout at the tablet's size, twins to the desktop", { skip: NO_SKILL_DEPS, timeout: 240_000 }, async () => {
  const root = workspace();
  const run = await explore(root, ["--routes", "/tasks/7", "--tablet", "--phone", "390x844"]);
  assert.equal(run.status, 0, run.output);
  const out = generated(root);
  assert.deepEqual(out.devices, { tablet: { w: 1024, h: 768 }, phone: { w: 390, h: 844 } });
  const screens = screensOf(out);
  const tablet = screens.filter((one) => one.device === "tablet");
  const desktop = screens.filter((one) => !one.device);
  assert.ok(tablet.length >= 2, run.output);
  assert.ok(tablet.every((one) => one.id.endsWith("--tablet") && !one.viewport), "a tablet screen takes its size from the canvas");
  /* The fixture narrows below 600px: the tablet shows the wide layout, so no Menu state as on the phone. */
  assert.ok(!tablet.some((one) => one.expect.some((line) => /Account settings|Help center/.test(line))), "the tablet has no Menu button");
  const desktopRest = desktop.find((one) => (one.steps ?? []).length === 0).id;
  assert.equal(tablet.find((one) => (one.steps ?? []).length === 0).twin, desktopRest);
  assert.equal(screens.find((one) => one.device === "phone" && (one.steps ?? []).length === 0).twin, desktopRest);
  /* One flow per page, its devices in the canvas's order. */
  const order = out.flows.find((flow) => flow.screens.some((one) => one.device === "tablet")).screens.map((one) => one.device ?? "desktop");
  assert.deepEqual([...new Set(order)], ["desktop", "tablet", "phone"]);
  assert.match(run.output, /at the tablet's 1024 by 768, \d+ at the phone's 390 by 844/);
  assert.equal(new Set(screens.map((one) => one.id)).size, screens.length, "ids never repeat");
});

test("a canvas that declares devices.phone has its pages explored on the phone with no flag, at its size", { skip: NO_SKILL_DEPS, timeout: 240_000 }, async () => {
  const flows = `export const CANVASES = {
  tasks: {
    title: "Tasks", note: "n", viewport: { w: 1440, h: 900 }, devices: { phone: { w: 402, h: 874 } }, frameScale: 0.8,
    flows: [{ id: "f", title: "F", note: "n", screens: [{ id: "a", label: "A", note: "n", route: "/tasks/7", expect: ["Task 7"] }], edges: [] }],
  },
};
`;
  const root = workspace({ flows });
  const run = await explore(root, ["--routes", "/tasks/9"]);
  assert.equal(run.status, 0, run.output);
  const out = generated(root);
  assert.deepEqual(out.devices, { phone: { w: 402, h: 874 } }, run.output);
  assert.ok(screensOf(out).some((one) => one.device === "phone" && one.route === "/tasks/9"));
  assert.ok(existsSync(path.join(root, "design-canvas", "rounds", "explore-tasks.json")));
});

test("a slow page is read once loaded: two records whose data streams in seconds later are two pages, never one; one that never loads is said", { skip: NO_SKILL_DEPS, timeout: 240_000 }, async () => {
  const root = workspace({ dismiss: false });
  const run = await explore(root, ["--routes", "/items/3,/items/5,/stuck", "--load-seconds", "8", "--no-phone"]);
  assert.equal(run.status, 0, run.output);
  assert.doesNotMatch(run.output, /shows what \/items\//, "two records taken for one page");
  assert.match(run.output, /FAIL \/stuck\s.*it never finished loading in 8s \(it says "Loading\.\.\."\)/);
  const screens = screensOf(generated(root));
  assert.doesNotMatch(textOf(screens), /Loading\.\.\./, "a state read while the page was loading");
  for (const [n, name] of [[3, "Brass Lamp"], [5, "Oak Table"]]) {
    const mine = screens.filter((one) => one.route === `/items/${n}`);
    assert.ok(mine.some((one) => (one.steps ?? []).length === 0 && one.expect.includes(name)), `${name} at rest:\n${run.output}`);
    assert.ok(mine.some((one) => one.expect.includes(`History of ${name}`)), `${name}'s history, pressed once loaded`);
  }
  assert.ok(!screens.some((one) => one.route === "/stuck"), "a page that never loaded has no states");
});

test("marks that never stop are no loading: a pulsing dot is ignored, a pulsing bar in a panel is waited out once and said, not per press", { skip: NO_SKILL_DEPS, timeout: 240_000 }, async () => {
  const root = workspace({ dismiss: false });
  const started = Date.now();
  const run = await explore(root, ["--routes", "/live/1", "--no-phone", "--lanes", "1"]);
  const seconds = (Date.now() - started) / 1000;
  assert.equal(run.status, 0, run.output);
  assert.doesNotMatch(run.output, /FAIL/);
  const screens = screensOf(generated(root));
  for (const one of ["North", "South", "East", "West"]) assert.ok(screens.some((screen) => screen.expect.includes(`${one} line`)), `the ${one} panel:\n${run.output}`);
  assert.equal((run.output.match(/explored as it shows/g) ?? []).length, 1, run.output);
  /* One wait of the capture's budget (25 s) for the first panel, none for the other three. */
  assert.ok(seconds < 50, `${seconds.toFixed(0)}s:\n${run.output}`);
});

test("a stopped run keeps every page it finished, and the same command run again takes them from the cache", { skip: NO_SKILL_DEPS, timeout: 240_000 }, async () => {
  const root = workspace();
  /* A page is kept between runs with a stamp of the file that draws it. */
  write(root, "app/tasks/[id]/page.tsx", "export default function Task() {\n  return null;\n}\n");
  write(root, "app/stuck/page.tsx", "export default function Stuck() {\n  return null;\n}\n");
  const args = ["--canvas", "tasks", "--lanes", "1", "--routes", "/tasks/7,/stuck", "--no-phone", "--load-seconds", "4"];
  await new Promise((resolve) => {
    const child = spawn(process.execPath, toolArgs("explore.mjs", root, args), { cwd: root });
    let output = "";
    child.stdout.on("data", (chunk) => {
      output += chunk;
      if (/ok {3}\/tasks\/7/.test(output)) child.kill("SIGKILL");
    });
    child.on("close", resolve);
  });
  assert.ok(screensOf(generated(root)).some((one) => one.route === "/tasks/7"), "the finished page is in the output");
  const cache = JSON.parse(readFileSync(path.join(root, "design-canvas", "rounds", "explore-tasks.json"), "utf8"));
  assert.deepEqual(Object.keys(cache.results), ["/tasks/7"]);
  const again = await new Promise((resolve) => {
    const child = spawn(process.execPath, toolArgs("explore.mjs", root, args), { cwd: root });
    let output = "";
    child.stdout.on("data", (chunk) => (output += chunk));
    child.stderr.on("data", (chunk) => (output += chunk));
    child.on("close", () => resolve(output));
  });
  assert.match(again, /kept \/tasks\/7/);
  assert.match(again, /FAIL \/stuck/);
});
