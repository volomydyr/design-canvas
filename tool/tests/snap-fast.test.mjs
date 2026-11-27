/**
 * The fast whole-app canvas: a one-page phone app explored, photographed while it is explored, and its pictures adopted by the
 * capture instead of taken again. It proves:
 *
 *   - one copy of the rules: the explorer and the capture take pictures with one shutter (`shootFrame` in shoot.mjs), and the
 *     explorer opens pages with the runtime's own storage, clock and touch rules (runtime-bundle.mjs), no copies of its own
 *   - prepare: one implementation (prepare.mjs) that follows a watched folder's files and reads the adapter's record shape
 *   - coverage: a state whose words were all seen before but whose look is new is kept, and a state the tab reached with a history
 *     its own presses do not give is reached again from a load before it is kept
 *   - a hash-routed one-file app's `#/` links are pages of their own
 *   - the pictures: every page state full length with its bottom bar at the bottom, every arrow starting where its picture shows
 *     the control (none from a control below a sheet's fold), and the capture adopting every picture, visiting nothing, with the
 *     very bytes it takes itself of the same frame (`--no-adopt`)
 *
 * The capture runs need a project with Playwright and esbuild:
 *
 *   CANVAS_TEST_PROJECT=/path/to/project node --test tool/tests/snap-fast.test.mjs
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { chromium } from "playwright";

import { NO_SKILL_DEPS, TOOL, toolArgs } from "./skill-tools.mjs";

const PROJECT = process.env.CANVAS_TEST_PROJECT;
const made = [];
const servers = [];
after(async () => {
  for (const server of servers) await new Promise((done) => server.close(done));
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
const scratch = (name) => {
  const dir = mkdtempSync(path.join(tmpdir(), `snap-fast-${name}-`));
  made.push(dir);
  return dir;
};
const write = (root, rel, text) => {
  mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  writeFileSync(path.join(root, rel), text);
};
const read = (file) => readFileSync(file, "utf8");

/** Run a command; resolves with its exit code and everything it printed. */
const run = (command, args, options = {}) =>
  new Promise((resolve) => {
    let output = "";
    const child = spawn(command, args, { ...options, stdio: ["ignore", "pipe", "pipe"] });
    child.stdout.on("data", (chunk) => (output += chunk));
    child.stderr.on("data", (chunk) => (output += chunk));
    child.on("close", (code) => resolve({ code, output }));
  });

/** Serve `html` at `/` (and 404 elsewhere); resolves with the address. */
async function serve(html) {
  const server = http.createServer((request, response) => {
    if (new URL(request.url, "http://x").pathname !== "/") return response.writeHead(404).end();
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(html);
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  servers.push(server);
  return `http://127.0.0.1:${server.address().port}`;
}

/* ------------------------------------------------------------------ one copy of the rules */

test("the explorer and the capture photograph with one shutter, and the explorer opens pages by the runtime's own rules", () => {
  const explore = read(path.join(TOOL, "explore.mjs"));
  const capture = read(path.join(TOOL, "capture.mjs"));
  assert.ok(existsSync(path.join(TOOL, "shoot.mjs")), "tool/shoot.mjs holds the shutter");
  for (const [name, text] of [["explore.mjs", explore], ["capture.mjs", capture]]) {
    assert.match(text, /import \{[^}]*\bshootFrame\b[^}]*\} from "\.\/shoot\.mjs"/, `${name} imports the shutter`);
    assert.doesNotMatch(text, /captureBeyondViewport/, `${name} has no shutter of its own`);
    assert.doesNotMatch(text, /const FREEZE = /, `${name} has no freeze of its own`);
  }
  assert.match(explore, /import \{[^}]*\bframeStorage\b[^}]*\bframeClock\b|import \{[^}]*\bframeClock\b[^}]*\bframeStorage\b/, "the explorer reads storage and the clock as the capture does");
  for (const name of ["frameStorage", "frameClock", "touchOf", "touchContext"]) assert.match(explore, new RegExp(`import \\{[^}]*\\b${name}\\b[^}]*\\} from "\\./runtime-bundle\\.mjs"`), `explore.mjs imports ${name}`);
  assert.doesNotMatch(explore, /iPhone; CPU iPhone OS/, "no user agent of its own");
  assert.doesNotMatch(explore, /const touchContext = /, "no touch context of its own");
});

/* ------------------------------------------------------------------ prepare: one implementation */

test("prepare: a watched folder runs it again when a file inside it changed, and the adapter's record counts as a run", async () => {
  const { prepareProject } = await import("../prepare.mjs");
  const root = scratch("prepare");
  write(root, "src/app.html", "<p>one</p>\n");
  write(root, "build.mjs", 'import { readFileSync, writeFileSync, mkdirSync, appendFileSync } from "node:fs"; mkdirSync("public", { recursive: true }); writeFileSync("public/index.html", readFileSync("src/app.html")); appendFileSync("runs.txt", "x");\n');
  const settings = { prepare: `${process.execPath} build.mjs`, prepareWatch: ["src"] };
  const runs = () => (existsSync(path.join(root, "runs.txt")) ? read(path.join(root, "runs.txt")).length : 0);
  /* A record in the adapter's shape (`{ command, at }`), newer than the files: nothing to do. */
  write(root, "design-canvas/rounds/prepare.json", JSON.stringify({ command: settings.prepare, at: Date.now() + 5_000 }));
  const kept = await prepareProject({ root, settings });
  assert.equal(kept.rebuilt, false, JSON.stringify(kept));
  assert.equal(runs(), 0);
  /* A file inside the watched folder edited after the last run: run again (the folder's own time does not move). */
  const later = new Date(Date.now() + 60_000);
  utimesSync(path.join(root, "src/app.html"), later, later);
  const again = await prepareProject({ root, settings });
  assert.equal(again.rebuilt, true, JSON.stringify(again));
  assert.equal(runs(), 1);
  /* And the record it leaves holds both shapes, so the adapter's own check and this one agree. */
  const record = JSON.parse(read(path.join(root, "design-canvas/rounds/prepare.json")));
  assert.equal(record.command, settings.prepare);
  assert.ok(Number.isFinite(record.at) && Number.isFinite(record.startedAt), JSON.stringify(record));
  assert.equal((await prepareProject({ root, settings })).rebuilt, false, "nothing changed since: not run again");
  assert.equal(runs(), 1);
});

/* ------------------------------------------------------------------ a hash-routed one-file app */

test("a hash-routed one-file app: a #/ link is a page of its own", { skip: NO_SKILL_DEPS, timeout: 240_000 }, async () => {
  const base = await serve(`<!doctype html><html><head><meta charset="utf-8"><title>Hash</title></head><body>
<nav><a href="#/">Home</a> <a href="#/settings">Settings</a></nav><main id="view"></main>
<script>
  const render = () => { document.getElementById("view").innerHTML = location.hash === "#/settings" ? "<h1>Settings</h1><p>Your preferences</p>" : "<h1>Home</h1><p>Welcome home</p>"; };
  addEventListener("hashchange", render); render();
</script></body></html>`);
  const root = scratch("hash");
  write(root, "index.html", '<!doctype html><a href="#/settings">Settings</a>\n');
  write(root, "design-canvas/settings.json", JSON.stringify({ appUrl: base }));
  const { code, output } = await run(process.execPath, toolArgs("explore.mjs", root, ["--canvas", "hash", "--lanes", "2", "--no-phone", "--no-tablet"]), { cwd: root });
  assert.equal(code, 0, output);
  const out = JSON.parse(read(path.join(root, "design-canvas/generated/hash.json")));
  assert.ok(out.pages.includes("/#/settings"), `the #/settings link is a page: ${JSON.stringify(out.pages)}\n${output}`);
  assert.ok(out.flows.flatMap((flow) => flow.screens).some((one) => one.route === "/#/settings" && (one.expect ?? []).includes("Settings")), output);
});

/* ------------------------------------------------------------------ the fast canvas */

/**
 * A one-page phone app: a long page of rows with a bar pinned to the bottom of the window; two sheets of one look (a list of goals)
 * whose goals lead to different places, the deeper one (from a goal's own sheet) met first by the one tab, the nearer (from the
 * page) after it; two sheets of different looks whose empty answer is the
 * same words; a sheet that scrolls inside itself with a control below its fold.
 */
const PHONE_APP = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Pocket</title>
<style>
  body{margin:0;font:16px/1.4 sans-serif;background:#fff;color:#111} main{padding:16px 16px 80px}
  .row{display:block;width:100%;height:44px;margin:4px 0;text-align:left;background:#f2f2f2;border:0}
  #bar{position:fixed;left:0;right:0;bottom:0;height:56px;background:#1f6f8b;display:flex;gap:8px;align-items:center;padding:0 12px}
  #bar button{background:#fff;border:0;height:36px}
  .sheet{position:fixed;left:0;right:0;bottom:0;background:#fff;border-top:1px solid #999;padding:16px;max-height:420px;overflow:auto}
  .err{color:#b00020} .spacer{height:600px} .goal{display:block;margin:6px 0}
</style></head><body>
<main id="main"></main>
<nav id="bar"><button id="t-home">Home</button><button id="t-more">More</button></nav>
<section id="sheet" class="sheet" role="dialog" aria-modal="true" aria-labelledby="sheet-title" hidden><h2 id="sheet-title"></h2><div id="sheet-body"></div></section>
<script>
  const $ = (id) => document.getElementById(id);
  const button = (text, onclick, cls) => { const b = document.createElement("button"); b.type = "button"; b.textContent = text; b.onclick = onclick; if (cls) b.className = cls; return b; };
  addEventListener("keydown", (e) => { if (e.key === "Escape") $("sheet").hidden = true; });
  function sheet(title, build) { $("sheet-title").textContent = title; const body = $("sheet-body"); body.textContent = ""; build(body); $("sheet").hidden = false; $("sheet").scrollTop = 0; }
  function goals(title, after) {
    sheet(title, (body) => { for (const goal of ["Savings", "Car"]) body.append(button(goal, () => sheet(title, (b) => { const p = document.createElement("p"); p.textContent = after(goal); b.append(p); }), "goal")); });
  }
  function income(title, note, label) {
    sheet(title, (body) => {
      const p = document.createElement("p"); p.textContent = note; body.append(p);
      body.append(button(label, () => { if (!body.querySelector(".err")) { const e = document.createElement("p"); e.className = "err"; e.textContent = "Enter your income."; body.append(e); } }));
    });
  }
  function render(tab) {
    const main = $("main"); main.textContent = "";
    if (tab === "more") { main.innerHTML = "<h1>More</h1><p>Everything else</p>"; return; }
    main.innerHTML = "<h1>Pocket</h1><p>Friday, all of it</p>";
    main.append(
      button("Savings", () => sheet("Savings", (body) => { const p = document.createElement("p"); p.textContent = "The main goal"; body.append(p, button("Remove", () => goals("Hand over", (goal) => goal + " gets what is left"))); })),
      button("Choose main", () => goals("Main goal", (goal) => "Make " + goal + " the main goal?")),
      button("Add income", () => income("Extra income", "Money that came in", "Add to savings")),
      button("First income", () => sheet("First income", (body) => { const w = document.createElement("div"); w.className = "wide"; w.append(button("Distribute", () => { if (!w.querySelector(".err")) { const e = document.createElement("p"); e.className = "err"; e.textContent = "Enter your income."; w.append(e); } })); body.append(w); })),
      button("Export", () => sheet("Export", (body) => { const s = document.createElement("div"); s.className = "spacer"; body.append(s, button("Copy all", () => sheet("Copied", (b) => { b.textContent = "Copied to the clipboard"; }))); })),
    );
    for (let n = 1; n <= 24; n += 1) main.append(button("Entry " + n, () => sheet("Entry", (body) => { const p = document.createElement("p"); p.textContent = "Spent on entry " + n; body.append(p); }), "row"));
  }
  $("t-home").onclick = () => render("home");
  $("t-more").onclick = () => render("more");
  render("home");
</script></body></html>`;

/** The colors of a picture at CSS points `[x, y]`, as `[r, g, b]` (`scale`: its device pixels per CSS pixel). */
async function colorsAt(bytes, points, scale) {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    return await page.evaluate(
      async ({ b64, points: at, scale: k }) => {
        const bitmap = await createImageBitmap(await (await fetch(`data:image/webp;base64,${b64}`)).blob());
        const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
        const draw = canvas.getContext("2d", { willReadFrequently: true });
        draw.drawImage(bitmap, 0, 0);
        return { size: [bitmap.width, bitmap.height], colors: at.map(([x, y]) => [...draw.getImageData(Math.floor(x * k), Math.floor(y * k), 1, 1).data.slice(0, 3)]) };
      },
      { b64: bytes.toString("base64"), points, scale },
    );
  } finally {
    await browser.close();
  }
}

const needsProject = (name, run) =>
  PROJECT && !NO_SKILL_DEPS ? test(name, { timeout: 600_000 }, run) : test(name, { skip: "set CANVAS_TEST_PROJECT to a project that has playwright and esbuild to run this test" }, run);

needsProject("a one-page phone app: explored whole in any order, photographed as explored, and every picture adopted by the capture as the capture takes it", async () => {
  const base = await serve(PHONE_APP);
  const root = scratch("phone");
  symlinkSync(path.join(PROJECT, "node_modules"), path.join(root, "node_modules"));
  write(root, "index.html", "<!doctype html><p>Pocket</p>\n");
  write(root, "design-canvas/settings.json", JSON.stringify({ appUrl: base, clock: "2026-11-13T18:40:00", devices: { phone: { touch: true, only: true } }, pictureScale: 2 }));
  const explored = await run(process.execPath, toolArgs("explore.mjs", root, ["--canvas", "pocket", "--lanes", "1"]), { cwd: root });
  assert.equal(explored.code, 0, explored.output);
  const out = JSON.parse(read(path.join(root, "design-canvas/generated/pocket.json")));
  const screens = out.flows.flatMap((flow) => flow.screens).filter((one) => one.device === "phone");
  const edges = out.flows.flatMap((flow) => flow.edges);
  const said = (words) => screens.filter((one) => (one.expect ?? []).some((line) => line.includes(words)));
  const list = JSON.stringify(screens.map((one) => [one.id, one.expect, one.steps.map((step) => Object.values(step)[0])]), null, 1);

  /* Coverage that does not depend on order. */
  assert.ok(said("gets what is left").length >= 1, `the hand-over sheet's goals are pressed:\n${list}`);
  const errors = screens.filter((one) => one.steps.some((step) => Object.values(step)[0] === "Distribute") || one.steps.some((step) => Object.values(step)[0] === "Add to savings"));
  const lastPress = (one) => Object.values(one.steps.at(-1))[0];
  assert.ok(errors.some((one) => lastPress(one) === "Distribute"), `the first income's empty answer is kept: same words, another look:\n${list}`);
  assert.ok(errors.some((one) => lastPress(one) === "Add to savings"), `and the extra income's:\n${list}`);
  assert.ok(said("Spent on entry").length >= 1 && said("Spent on entry").length <= 2, `rows of one list are twins:\n${list}`);

  /* Every state photographed, full length where the page is what it shows. */
  const index = JSON.parse(read(path.join(root, "design-canvas/rounds/explored/pocket/index.json")));
  assert.equal(index.base, base);
  assert.equal(index.scale, 2);
  const handed = Object.keys(index.shots);
  for (const one of screens) assert.ok(handed.includes(one.id), `${one.id} was photographed as it was explored (${handed.length} of ${screens.length})\n${explored.output}`);
  const home = index.shots["home--phone"].entry;
  assert.equal(home.wholePage, true, JSON.stringify(home));
  assert.ok(home.h > 844, `the page is longer than one window: ${home.h}`);
  const picture = readFileSync(path.join(root, "design-canvas/rounds/explored/pocket/pictures/home--phone.webp"));
  const { size, colors } = await colorsAt(picture, [[200, home.h - 10], [200, 834]], 2);
  assert.deepEqual(size, [home.w * 2, home.h * 2], "at the settings' scale");
  const bar = (color) => color.every((value, at) => Math.abs(value - [31, 111, 139][at]) <= 4);
  assert.ok(bar(colors[0]), `the bar sits at the bottom of the full-length picture: ${colors[0]}`);
  assert.ok(!bar(colors[1]), `and not where the first window's bottom was: ${colors[1]}`);

  /* Arrows start where the picture shows the control; the control below the export sheet's fold starts none. */
  const copied = said("Copied to the clipboard")[0];
  assert.ok(copied, list);
  const fromExport = edges.find((one) => one.to === copied.id);
  assert.ok(fromExport && !("origin" in fromExport), `the arrow from a control below the sheet's fold starts at the frame: ${JSON.stringify(fromExport)}`);
  for (const edge of edges.filter((one) => one.origin && index.shots[one.from])) {
    const boxes = index.shots[edge.from].entry.origins ?? [];
    assert.ok(boxes.some((box) => box.to === edge.to && box.origin === edge.origin), `${edge.from} -> ${edge.to}: its origin is measured on the picture`);
  }

  /* The capture adopts every picture, and they are the very bytes it takes itself. */
  const { pageCanvases } = await import("../page-canvases.mjs");
  const [page] = pageCanvases(out, { taken: ["pocket"], single: "pocket" });
  const declaration = { title: "Pocket", note: "Every state", viewport: { w: 1440, h: 900 }, frameScale: 0.8, ...(out.devices ? { devices: out.devices } : {}), kinds: page.explored.kinds, flows: page.explored.flows };
  write(root, "design-canvas/project/flows.ts", `export const CANVASES = ${JSON.stringify({ pocket: declaration }, null, 2)};\n`);
  const dumped = await run(process.execPath, toolArgs("dump-screens.mjs", root, ["--canvas", "pocket"]), { cwd: root });
  assert.equal(dumped.code, 0, dumped.output);
  write(root, "pocket.screens.json", dumped.output);
  const declared = JSON.parse(dumped.output).screens;
  const copy = scratch("phone-copy");
  cpSync(root, copy, { recursive: true, verbatimSymlinks: true });
  const capture = (dir, extra = []) => run(process.execPath, toolArgs("capture.mjs", dir, ["--canvas", "pocket", "--url", base, "--no-login-check", "--no-delta", "--screens-file", path.join(dir, "pocket.screens.json"), "--no-warm", "--all", ...extra]), { cwd: dir });
  const adopted = await capture(root);
  assert.equal(adopted.code, 0, adopted.output);
  const taken = Number(/adopted (\d+) picture/.exec(adopted.output)?.[1] ?? 0);
  /* A frame a journey shows again by the very steps of its screen (`repeats`) takes a copy of that screen's picture. */
  const copies = Number(/(\d+) frame\(s\) show another frame again on purpose/.exec(adopted.output)?.[1] ?? 0);
  const phoneFrames = declared.filter((one) => one.device === "phone");
  assert.equal(taken + copies, declared.length, `every frame adopted or copied, nothing visited (${phoneFrames.length} phone frames):\n${adopted.output}`);
  /* A screen a journey shows again carries its repeats' arrows besides its own; its picture is still the explorer's, never taken again. */
  const repeated = [...new Set(declared.filter((one) => one.repeats && one.flowOnly).map((one) => one.repeats))];
  assert.ok(repeated.length > 0 && copies > 0, `the app's journeys show a screen again:\n${adopted.output}`);
  assert.match(adopted.output, /; 0 to photograph/, `a screen shown again is adopted with its gathered arrows (${repeated.join(", ")})`);
  const own = await capture(copy, ["--no-adopt"]);
  assert.equal(own.code, 0, own.output);
  const hashes = (dir) => Object.fromEntries(JSON.parse(read(path.join(dir, "design-canvas/shots/pocket/manifest.json"))).shots.map((one) => [one.screenId, one.hash]));
  const mine = hashes(root);
  const theirs = hashes(copy);
  const differ = Object.keys(theirs).filter((id) => mine[id] !== theirs[id]);
  assert.deepEqual(differ, [], `the explorer's pictures are the capture's, byte for byte (${Object.keys(theirs).length} frames)`);
  const manifest = JSON.parse(read(path.join(root, "design-canvas/shots/pocket/manifest.json")));
  const ownManifest = JSON.parse(read(path.join(copy, "design-canvas/shots/pocket/manifest.json")));
  for (const shot of manifest.shots) {
    const other = ownManifest.shots.find((one) => one.screenId === shot.screenId);
    const strip = ({ capturedAt: _a, tries: _t, ...rest }) => rest;
    assert.deepEqual(strip(shot), strip(other), `${shot.screenId}: the manifest entry is the capture's own`);
  }
});
