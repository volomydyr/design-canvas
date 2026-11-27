/**
 * The switch to the original screen on frames of Grouped Screens and User Flows, and the original app on a port of its own.
 *
 *   node --test tool/tests/original-switch.test.mjs
 *
 * First the rules, with no browser: the settings' `apps`, which app a frame is taken from, what the preflight refuses and notes
 * about `redesigns` on an ordinary frame, what the capture remembers, the check's reading of the switches the canvas page draws,
 * the layout's switch on flow and grouped frames, Open on a frame of another app, and the sign-in line for that app.
 *
 * Then the real tools on two tiny apps, each on a port of its own: the original app and the redesign. A canvas of three frames,
 * one linked straight to its original (same route), one whose original is reached by presses of its own, and one the original
 * app has nothing like (`redesigns: null`). The live preflight, the capture and the check pass; the canvas page draws the switch
 * under every frame; a press flips the first two to the original's picture with its caption and its Open on the original app, and
 * the third to the note that it has no original version,
 * and a sign-in on the original app's port stops the capture in seconds with the command that logs in there.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { pathToFileURL } from "node:url";

import { loginFixMessage, sessionFor } from "../browser-guards.mjs";
import { todaySwitchDrawnProblems } from "../check-canvas.mjs";
import { lintAll, plainTodayProblems, recordToday } from "../preflight-rules.mjs";
import { appsUsed, frameBase, readSettingsSafe, unknownApps } from "../project-settings.mjs";
import { NO_SKILL_DEPS, SKILL, stopCanvasServer, toolArgs } from "./skill-tools.mjs";

const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
const scratch = (name) => {
  const dir = mkdtempSync(path.join(tmpdir(), `${name}-`));
  made.push(dir);
  return dir;
};

/* ------------------------------------------------------------------ settings */

const settingsOf = (value) => {
  const root = scratch("original-settings");
  mkdirSync(path.join(root, "design-canvas"), { recursive: true });
  writeFileSync(path.join(root, "design-canvas", "settings.json"), JSON.stringify(value));
  return readSettingsSafe(path.join(root, "design-canvas"));
};

test("settings name other apps by name, each on an address of its own", () => {
  const { settings, error } = settingsOf({ appUrl: "http://localhost:3100", apps: { original: "http://localhost:3101/" } });
  assert.equal(error, null);
  assert.deepEqual(settings.apps, { original: "http://localhost:3101" });
  assert.deepEqual(settingsOf({ appUrl: "http://localhost:3100" }).settings.apps, {});
  assert.match(settingsOf({ apps: ["http://localhost:3101"] }).error, /"apps" names other apps by name, like \{ "original": "http:\/\/localhost:3101" \}/);
  assert.match(settingsOf({ apps: { Original: "http://localhost:3101" } }).error, /the app name "Original" in "apps" is lowercase letters/);
  assert.match(settingsOf({ apps: { original: "localhost:3101" } }).error, /"apps.original" must start with http:\/\/ or https:\/\//);
  assert.match(settingsOf({ appUrl: "http://localhost:3100", apps: { original: "http://localhost:3100" } }).error, /is the address of "appUrl"/);
});

test("a frame is photographed on its own app: the project's, or the one it is taken from", () => {
  const settings = { apps: { original: "http://localhost:3101" } };
  const base = "http://localhost:3100";
  assert.equal(frameBase({ id: "a" }, { base, settings }), base);
  assert.equal(frameBase({ id: "b", app: "original" }, { base, settings }), "http://localhost:3101");
  assert.equal(frameBase({ id: "c", app: "old" }, { base, settings }), null);
  assert.deepEqual(unknownApps([{ id: "a" }, { id: "b", app: "original" }, { id: "c", app: "old" }], settings), [
    'c: is taken from the app "old", which design-canvas/settings.json does not name: add "apps": { "old": "http://localhost:<its port>" }',
  ]);
  assert.deepEqual(appsUsed([{ id: "a" }, { id: "b", app: "original" }, { id: "d", app: "original" }], settings), [{ name: "original", url: "http://localhost:3101" }]);
});

/* ------------------------------------------------------------------ the preflight's rules */

/* The served shape: the redesign's frames, and the original app's frames in a reference flow. */
const SCREENS = [
  { id: "tasks-original-list", view: "reference", flowId: "workspace-original", app: "original", url: "/tasks" },
  { id: "tasks-original-filter", view: "reference", flowId: "workspace-original", app: "original", url: "/tasks", steps: [{ click: "Filter" }] },
  { id: "tasks-original-unused", view: "reference", flowId: "workspace-original", app: "original", url: "/archive" },
  { id: "tasks-list", view: "flow", flowId: "tasks", url: "/tasks", redesigns: "tasks-original-list" },
  { id: "tasks-refine", view: "flow", flowId: "tasks", url: "/tasks", steps: [{ click: "Refine" }], redesigns: "tasks-original-filter" },
  { id: "tasks-views", view: "kinds", flowId: "tasks", url: "/views", redesigns: null },
  { id: "tasks-help", view: "flowOnly", flowId: "tasks", url: "/help" },
];

test("an ordinary frame names a frame of a reference flow; null and nothing link nothing; an unnamed original frame is a note", () => {
  const { problems, without, unnamed } = plainTodayProblems({ explorations: [], screens: SCREENS });
  assert.deepEqual(problems, []);
  assert.deepEqual(without, ["tasks-views"]);
  assert.deepEqual(unnamed, ["tasks-original-unused"]);
});

test("a redesigns naming no frame, or a frame the canvas draws itself, is refused", () => {
  const screens = [
    ...SCREENS.slice(0, 3),
    { id: "tasks-list", view: "flow", url: "/tasks", redesigns: "tasks-original-lsit" },
    { id: "tasks-views", view: "kinds", url: "/views", redesigns: "tasks-help" },
    { id: "tasks-help", view: "flowOnly", url: "/help" },
  ];
  const { problems } = plainTodayProblems({ explorations: [], screens });
  assert.equal(problems.length, 2);
  assert.match(problems[0], /^"tasks-list" redesigns "tasks-original-lsit", which is no original frame of this canvas: name a frame of a reference flow/);
  assert.match(problems[1], /^"tasks-views" redesigns "tasks-help", a frame the canvas draws itself: the original frame comes from a reference flow/);
  /* The same through the preflight's whole static pass, beside its notes. */
  const lint = lintAll({ screens, groups: [], explorations: [] });
  assert.ok(lint.declaration.some((line) => line.includes("tasks-original-lsit")));
  assert.deepEqual(lintAll({ screens: SCREENS, groups: [], explorations: [] }).unnamedToday, ["tasks-original-unused"]);
});

test("the original and the redesign at one address and state are two pictures, not one twice", () => {
  const lint = lintAll({ screens: SCREENS, groups: [], explorations: [] });
  assert.ok(!lint.declaration.some((line) => line.includes("one picture twice")), lint.declaration.join("\n"));
});

test("the capture remembers an ordinary frame's link, and a dropped link is refused while its original frame is declared", () => {
  const shots = SCREENS.map((one) => ({ screenId: one.id, hash: one.id }));
  const recorded = recordToday({ shots, previous: [], explorations: [], screens: SCREENS });
  assert.deepEqual(
    recorded.filter((one) => one.today).map((one) => [one.screenId, one.today]),
    [["tasks-list", "tasks-original-list"], ["tasks-refine", "tasks-original-filter"]],
  );
  const dropped = SCREENS.map((one) => (one.id === "tasks-refine" ? { ...one, redesigns: undefined } : one));
  const remembered = new Map(recorded.filter((one) => one.today).map((one) => [one.screenId, one.today]));
  const { problems } = plainTodayProblems({ explorations: [], screens: dropped, remembered });
  assert.deepEqual(problems, ['"tasks-refine" switched to the original "tasks-original-filter" when it was last captured and now declares no redesigns: put redesigns: "tasks-original-filter" back, or name the original frame of the same state']);
  /* The original frame itself gone: the link goes with it. */
  const gone = dropped.filter((one) => one.id !== "tasks-original-filter");
  assert.deepEqual(plainTodayProblems({ explorations: [], screens: gone, remembered }).problems, []);
});

test("the check reads the switches the canvas page draws against the declaration", () => {
  const drawn = ["tasks-list", "tasks-refine", "tasks-views"];
  assert.deepEqual(todaySwitchDrawnProblems({ screens: SCREENS, drawn, switches: [["tasks-list", "tasks-original-list"], ["tasks-refine", "tasks-original-filter"], ["tasks-views", ""]] }), []);
  assert.deepEqual(todaySwitchDrawnProblems({ screens: SCREENS, drawn, switches: [["tasks-list", "tasks-original-list"], ["tasks-views", "tasks-original-list"]] }), [
    'tasks-refine: redesigns "tasks-original-filter", and the canvas page draws no switch under it',
    'tasks-views: names no original frame, and the canvas page draws a switch to "tasks-original-list" under it',
  ]);
  /* A frame linked to none still carries the switch; a context frame carries none. */
  assert.deepEqual(todaySwitchDrawnProblems({ screens: SCREENS, drawn, switches: [["tasks-list", "tasks-original-list"], ["tasks-refine", "tasks-original-filter"]] }), [
    "tasks-views: names no original frame, and the canvas page draws no switch under it, where the switch shows that there is no original version",
  ]);
  const context = [...SCREENS, { id: "q-around", view: "exploration", context: true, url: "/tasks" }];
  assert.deepEqual(todaySwitchDrawnProblems({ screens: context, drawn: ["q-around"], switches: [["q-around", ""]] }), ["q-around: a real screen around the options, and the canvas page draws a switch under it"]);
});

/* ------------------------------------------------------------------ the core: layout and Open */

/** A core file, bundled with the skill's own esbuild and imported, so the test needs no TypeScript runner. */
async function core(file) {
  const { build } = await import("esbuild");
  const out = path.join(scratch("original-core"), `${path.basename(file, ".ts")}.mjs`);
  await build({ entryPoints: [path.join(SKILL, "core", file)], bundle: true, format: "esm", platform: "node", outfile: out, logLevel: "silent", jsx: "automatic" });
  return import(pathToFileURL(out).href);
}

const DECLARATION = {
  title: "Workspace",
  note: "The workspace",
  viewport: { w: 1200, h: 800 },
  frameScale: 0.5,
  flows: [
    {
      id: "workspace-original",
      title: "Original",
      note: "The original app",
      reference: true,
      app: "original",
      edges: [],
      screens: [
        { id: "tasks-original-list", label: "Tasks", note: "The list", route: "/tasks", expect: ["Tasks"] },
        { id: "tasks-original-filter", label: "Filter", note: "The filter", route: "/tasks", steps: [{ click: "Filter" }], expect: ["Status"] },
      ],
    },
    {
      id: "tasks",
      title: "Tasks",
      note: "Finding a task",
      edges: [{ from: "tasks-list", to: "tasks-refine", label: "Presses Refine", origin: "Refine" }],
      screens: [
        { id: "tasks-list", label: "Tasks", note: "The list", route: "/tasks", kind: "Pages", expect: ["Tasks"], redesigns: "tasks-original-list" },
        { id: "tasks-refine", label: "Refine", note: "The panel", route: "/tasks", kind: "Pages", steps: [{ click: "Refine" }], expect: ["Refine tasks"], redesigns: "tasks-original-filter" },
        { id: "tasks-views", label: "Saved Views", note: "New", route: "/views", kind: "Pages", expect: ["Saved views"], redesigns: null },
      ],
    },
  ],
};

test("the layout gives a flow frame and a grouped frame the switch to the frame it redesigns, and draws no original frame", { skip: NO_SKILL_DEPS }, async () => {
  const { layoutFlows, layoutKinds } = await core("graph-layout.ts");
  for (const layout of [layoutFlows(DECLARATION), layoutKinds(DECLARATION)]) {
    const nodes = layout.groups.flatMap((group) => group.nodes);
    assert.deepEqual(
      nodes.map((node) => [node.screen.id, node.today ?? null]),
      [["tasks-list", "tasks-original-list"], ["tasks-refine", "tasks-original-filter"], ["tasks-views", null]],
    );
  }
});

test("Open on a frame of another app lands on that app: through the canvas server's door to replay it, else on its address", { skip: NO_SKILL_DEPS }, async () => {
  const types = await core("types.ts");
  const { allScreens, openHref, openHint, setAppBase, setApps } = types;
  assert.equal(allScreens(DECLARATION).find((one) => one.screen.id === "tasks-original-list").app, "original");
  assert.equal(allScreens(DECLARATION).find((one) => one.screen.id === "tasks-list").app, undefined);
  setAppBase("http://localhost:3100");
  setApps({ original: { url: "http://localhost:3101", door: "http://localhost:51000" } });
  const list = { ...DECLARATION.flows[0].screens[0], app: "original" };
  assert.equal(openHref(list), "http://localhost:3101/tasks");
  assert.equal(openHint(list), "Open /tasks in the original app in a new tab");
  assert.equal(openHref(DECLARATION.flows[1].screens[0]), "http://localhost:3100/tasks");
  /* No door known and no app known: never the project's address for another app's frame. */
  setApps({});
  assert.equal(openHref(list), undefined);
});

/* ------------------------------------------------------------------ the session and the sign-in on another app */

test("the saved session goes with the pages to both apps, and a sign-in on the other app names the login that keeps both", () => {
  const dir = scratch("original-session");
  const file = path.join(dir, "auth.json");
  writeFileSync(file, JSON.stringify({ cookies: [], origins: [{ origin: "http://localhost:3000", localStorage: [{ name: "token", value: "t" }] }] }));
  const state = sessionFor(file, ["http://localhost:3100", "http://localhost:3101"]);
  assert.deepEqual(state.origins.map((one) => one.origin), ["http://localhost:3000", "http://localhost:3100", "http://localhost:3101"]);
  const line = loginFixMessage({ from: "/tasks", to: "/login" }, { storageState: file, appUrl: "http://localhost:3101", app: "original", blocked: [] });
  assert.equal(line, `the original app at http://localhost:3101 sent /tasks to its sign-in (/login): sign in once on that port with "node ${path.join(SKILL, "tool", "sign-in.mjs")} --url http://localhost:3101/login --file ${file} --keep" (the project's own login stays in the file), then run this again`);
});

/* ------------------------------------------------------------------ the real tools on two apps */

/* A banner with a gradient, so a plain page is a picture of a real size (the capture's blank-page floor is not under test). */
const shell = (title, body, script = "") =>
  `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title><style>body{margin:0;font:16px/1.4 sans-serif;padding:24px}.banner{height:140px;margin:0 0 16px;background:linear-gradient(100deg,${title.includes("Original") ? "#495057,#adb5bd" : "#ff6b6b,#4dabf7 35%,#51cf66 65%,#ffa94d"})}</style></head><body><div class="banner"></div>${body}<script>${script}</script></body></html>`;

/** The original app: a table of tasks and a Filter button that opens a status dialog; no saved views. `signIn` sends every page to /login. */
const ORIGINAL = {
  "/tasks": () =>
    shell(
      "Original Tasks",
      `<h1>Tasks</h1><table border="1"><tr><th>Task</th><th>Status</th></tr><tr><td>1001</td><td>Open</td></tr><tr><td>1002</td><td>Done</td></tr></table><button id="filter">Filter</button>`,
      `document.getElementById("filter").onclick = () => document.body.insertAdjacentHTML("beforeend", '<div role="dialog" aria-label="Filter" style="position:fixed;top:60px;left:60px;background:#fff;border:2px solid #333;padding:24px"><h2>Status</h2><label><input type="checkbox"> Open</label></div>');`,
    ),
  "/login": () => shell("Original Sign In", `<h1>Sign in</h1>`),
};
/** The redesign: cards of tasks, a Refine button that opens a side panel, and a new Saved Views page. */
const REDESIGN = {
  "/tasks": () =>
    shell(
      "Tasks",
      `<h1>Tasks</h1><div style="display:flex;gap:16px"><div style="padding:16px;border-radius:12px;background:#e7f5ff">Task 1001, open</div><div style="padding:16px;border-radius:12px;background:#ebfbee">Task 1002, done</div></div><button id="refine">Refine</button>`,
      `document.getElementById("refine").onclick = () => document.body.insertAdjacentHTML("beforeend", '<aside role="dialog" aria-label="Refine" style="position:fixed;top:0;right:0;bottom:0;width:320px;background:#fff;box-shadow:0 0 24px #0003;padding:24px"><h2>Refine tasks</h2><p>By status, by date</p></aside>');`,
    ),
  "/views": () => shell("Saved Views", `<h1>Saved views</h1><ul><li>Open this week</li><li>Shipped to Berlin</li></ul>`),
};

async function startApp(pages, { signIn = false } = {}) {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, "http://app");
    if (signIn && url.pathname !== "/login") return res.writeHead(302, { location: "/login" }).end();
    const page = pages[url.pathname];
    if (!page) return res.writeHead(404, { "content-type": "text/plain" }).end("not found");
    return res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(page());
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { url: `http://127.0.0.1:${server.address().port}`, close: () => server.close() };
}

function run(root, script, args) {
  return new Promise((resolve) => {
    const started = Date.now();
    const child = spawn(process.execPath, toolArgs(script, root, args), { cwd: root });
    let out = "";
    child.stdout.on("data", (chunk) => (out += chunk));
    child.stderr.on("data", (chunk) => (out += chunk));
    child.on("close", (code) => resolve({ code, out, seconds: (Date.now() - started) / 1000 }));
  });
}

/** A scratch project whose canvas `workspace` is DECLARATION, the redesign at `appUrl` and the original app as `apps.original`. */
function project(redesign, original, extra = {}) {
  const root = scratch("original-switch");
  const canvas = path.join(root, "design-canvas");
  mkdirSync(path.join(canvas, "project"), { recursive: true });
  writeFileSync(path.join(canvas, "settings.json"), JSON.stringify({ appUrl: redesign.url, apps: { original: original.url }, ...extra }));
  writeFileSync(path.join(canvas, "project", "flows.ts"), `export const CANVASES = ${JSON.stringify({ workspace: DECLARATION }, null, 2)};\n`);
  return { root, canvas };
}

test("two apps on two ports: the live preflight, the capture and the check pass, and every frame has the switch: the linked ones flip to their original, the other to the note that it has none", { skip: NO_SKILL_DEPS, timeout: 400_000 }, async () => {
  const original = await startApp(ORIGINAL);
  const redesign = await startApp(REDESIGN);
  const { root, canvas } = project(redesign, original);
  try {
    const preflight = await run(root, "preflight.mjs", ["--canvas", "workspace", "--live", "--live-all", "--no-claims"]);
    assert.match(preflight.out, /1 frame\(s\) declare that the original app has nothing like them \(redesigns: null\), so their switch shows that there is no original version: tasks-views/, preflight.out);
    assert.equal(preflight.out.trim().split("\n").at(-1), "PREFLIGHT PASS", preflight.out);

    const captured = await run(root, "capture.mjs", ["--canvas", "workspace", "--all", "--no-warm"]);
    assert.equal(captured.code, 0, captured.out);
    const manifest = JSON.parse(readFileSync(path.join(canvas, "shots", "workspace", "manifest.json"), "utf8"));
    const shotOf = (id) => manifest.shots.find((one) => one.screenId === id);
    for (const frame of DECLARATION.flows.flatMap((flow) => flow.screens))
      assert.ok(shotOf(frame.id)?.claims.every((one) => one.met), `${frame.id}: ${JSON.stringify(shotOf(frame.id)?.claims)}\n${captured.out}`);
    /* The original frames are pictures of the original app: its words, never the redesign's. */
    assert.notEqual(shotOf("tasks-list").hash, shotOf("tasks-original-list").hash);
    assert.equal(shotOf("tasks-list").today, "tasks-original-list");
    assert.equal(shotOf("tasks-refine").today, "tasks-original-filter");
    assert.equal(shotOf("tasks-views").today, undefined);

    const checked = await run(root, "check-canvas.mjs", ["--canvas", "workspace", "--live-all"]);
    assert.equal(checked.out.trim().split("\n").at(-1), "PASS", checked.out);
    assert.match(checked.out, /5 of 5 live Open destination\(s\) visited/, checked.out);

    /* The canvas page, as a reviewer sees it: one small browser. */
    const { chromium } = await import("playwright");
    const server = JSON.parse(readFileSync(path.join(canvas, "rounds", "server.json"), "utf8"));
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
      for (const tab of ["kinds", "flows"]) {
        await page.goto(`http://localhost:${server.port}/design-canvas/workspace`, { waitUntil: "domcontentloaded" });
        await page.waitForFunction(() => Boolean(window.__devCanvas), null, { timeout: 15_000 });
        if ((await page.evaluate(() => window.__devCanvas.view())) !== tab) await page.evaluate((to) => window.__devCanvas.setView?.(to), tab);
        /* The tab switches on the canvas's next render: wait for it, so the checks below read the tab they are written for. */
        await page.waitForFunction((to) => window.__devCanvas.view() === to, tab, { timeout: 15_000 });
        await page.waitForSelector('[data-canvas-screen="tasks-views"]', { timeout: 15_000 });
        const view = await page.evaluate(() => window.__devCanvas.view());
        const switches = await page.evaluate(() =>
          Object.fromEntries([...document.querySelectorAll("[data-canvas-screen]")].map((frame) => [frame.getAttribute("data-canvas-screen"), frame.querySelector("[data-canvas-today]")?.getAttribute("data-canvas-today") ?? null])),
        );
        assert.deepEqual(switches, { "tasks-list": "tasks-original-list", "tasks-refine": "tasks-original-filter", "tasks-views": null }, `on ${view}`);
        /* The frame linked to no original carries the switch too, with the same hint; a press shows the note that there is no
           original version in place of its picture, a second press the redesign. */
        const missing = await page.evaluate(() => [...document.querySelectorAll("[data-canvas-screen]")].filter((frame) => frame.querySelector("[data-canvas-today-missing]")).map((frame) => frame.getAttribute("data-canvas-screen")));
        assert.deepEqual(missing, ["tasks-views"], `on ${view}`);
        /* The frame brought into view first: a pointer can only rest on what the window shows. */
        await page.evaluate(() => window.__devCanvas.goTo("tasks-views"));
        const unlinked = page.locator('[data-canvas-screen="tasks-views"] [data-canvas-today-missing]');
        assert.equal(await unlinked.getAttribute("aria-disabled"), null, "pressable");
        const hint = page.getByText("Show the original, before the redesign", { exact: true });
        for (let tries = 0; tries < 10 && !(await hint.isVisible()); tries += 1) {
          await page.mouse.move(5, 500);
          await page.waitForTimeout(300);
          await unlinked.hover({ force: true });
          await page.waitForTimeout(300);
        }
        await hint.waitFor({ timeout: 5_000 });
        await unlinked.click({ force: true });
        await page.waitForFunction(() => document.querySelector('[data-canvas-screen="tasks-views"]')?.getAttribute("data-canvas-showing") === "no-original");
        assert.equal(await unlinked.getAttribute("aria-pressed"), "true");
        assert.deepEqual(await page.locator('[data-canvas-screen="tasks-views"] [data-canvas-no-original] p').allInnerTexts(), ["No original version", "If this screen existed before your changes, how it looked shows up here"]);
        assert.deepEqual(await page.locator('[data-canvas-screen="tasks-views"] [data-canvas-no-original] button').allInnerTexts(), ["Add Original", "Copy"]);
        if (view === "kinds") assert.match(await page.locator('[data-canvas-screen="tasks-views"] figcaption').first().innerText(), /^Original: Saved Views/);
        await unlinked.click({ force: true });
        await page.waitForFunction(() => !document.querySelector('[data-canvas-screen="tasks-views"]')?.hasAttribute("data-canvas-showing"));
        await page.mouse.move(5, 500);
        /* The whole canvas in view again, so every frame's switch is under the window. */
        await page.evaluate(() => window.__devCanvas.fit());
        await page.waitForTimeout(600);
        /* Flip the first frame: the original's picture, Open through the door to the original app, and back. Every Open goes
           through the canvas server or its door, which signs the page in with the saved session. */
        const frame = page.locator('[data-canvas-screen="tasks-list"]');
        const open = frame.locator("[data-canvas-open]");
        assert.equal(await open.getAttribute("href"), "/tasks?design-canvas-open=workspace~tasks-list");
        await frame.locator("[data-canvas-today]").click({ force: true });
        await page.waitForFunction(() => document.querySelector('[data-canvas-screen="tasks-list"]')?.getAttribute("data-canvas-showing") === "today");
        assert.match(await frame.locator("img").first().getAttribute("src"), /id=tasks-original-list/);
        assert.match(await open.getAttribute("href"), /^http:\/\/127\.0\.0\.1:\d+\/tasks\?design-canvas-open=workspace~tasks-original-list$/);
        if (view === "kinds") assert.match(await frame.locator("figcaption").first().innerText(), /^Original: Tasks/);
        /* The second frame's original is reached by presses of its own: its Open replays them through the door to that app. */
        const refine = page.locator('[data-canvas-screen="tasks-refine"]');
        await refine.locator("[data-canvas-today]").click({ force: true });
        const doorHref = await refine.locator("[data-canvas-open]").getAttribute("href");
        assert.match(doorHref, /^http:\/\/127\.0\.0\.1:\d+\/tasks\?design-canvas-open=workspace~tasks-original-filter$/);
        assert.ok(!doorHref.startsWith(original.url) && !doorHref.includes(`:${server.port}/`), doorHref);
        await frame.locator("[data-canvas-today]").click({ force: true });
        await page.waitForFunction(() => !document.querySelector('[data-canvas-screen="tasks-list"]')?.hasAttribute("data-canvas-showing"));
      }
    } finally {
      await browser.close();
    }
  } finally {
    stopCanvasServer(root);
    original.close();
    redesign.close();
  }
});

test("a sign-in on the original app's port stops the capture in seconds, with the login that keeps the project's own", { skip: NO_SKILL_DEPS, timeout: 120_000 }, async () => {
  const original = await startApp(ORIGINAL, { signIn: true });
  const redesign = await startApp(REDESIGN);
  const { root, canvas } = project(redesign, original, { storageState: "design-canvas/auth.json" });
  writeFileSync(path.join(canvas, "auth.json"), JSON.stringify({ cookies: [], origins: [] }));
  try {
    const captured = await run(root, "capture.mjs", ["--canvas", "workspace", "--all", "--no-warm"]);
    assert.notEqual(captured.code, 0, captured.out);
    assert.match(captured.out, new RegExp(`the original app at ${original.url.replace(/[.]/g, "\\.")} sent /tasks to its sign-in \\(/login\\): sign in once on that port with "node \\S+tool/sign-in\\.mjs --url ${original.url.replace(/[.]/g, "\\.")}/login --file \\S+auth\\.json --keep"`), captured.out);
    assert.ok(captured.seconds < 30, `stopped after ${captured.seconds}s`);
  } finally {
    original.close();
    redesign.close();
  }
});
