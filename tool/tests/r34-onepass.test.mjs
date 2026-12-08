/**
 * One pass on a web app of several pages: the explorer photographs each state where its tab stands on it, reached by a fresh load
 * and the state's own presses (explore.mjs `--one-pass`), and the capture adopts those pictures instead of opening every state
 * again. snap chooses it for a web run (`onePassFor`, `--two-pass` for the old path). It proves, against the old path run from the
 * same copy of the skill on the same fixture app (three pages; desktop, tablet and phone; a list read from an API, so loading,
 * empty and failed data states; a dialog with an entrance animation; data that arrives late with no skeleton; a lazy picture):
 *
 *   - the explorer's output is the same: the same frames, steps, claims and arrows (pictures never decide what is explored)
 *   - every canvas has the same frame ids, the same claims and the same manifest entries but for when and how they were taken
 *   - every picture is the old path's within the change report's own noise measure (`reportVisualChange` in visual-delta.mjs)
 *   - the check's verdict on every canvas is the same
 *   - every state is adopted, its data states included (photographed where the explorer opened them under their rules), but a
 *     frame whose arrow starts below its picture, which is left to the capture and fails there as it does on the old path
 *
 * It prints the wall time of both paths.
 *
 *   node --test tool/tests/r34-onepass.test.mjs
 *
 * The browser part needs the skill's own node_modules (`npm install` at the skill root); without them it is skipped by name.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { captureAdoption, explorerStep, onePassFor, onePassLine } from "../snap.mjs";
import { NO_SKILL_DEPS, stopCanvasServer, TOOL, toolArgs } from "./skill-tools.mjs";

const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

/* ------------------------------------------------------------------ the switch */

test("snap chooses one pass for a web app, not for a device plan without the device explorer (r35-phonepass covers that one), and --two-pass keeps the old path", () => {
  const web = { kind: "web", explorer: "explore.mjs" };
  assert.deepEqual(onePassFor(web, { flags: [] }), { on: true, why: null });
  assert.deepEqual(onePassFor(web, { flags: ["--two-pass"] }), { on: false, why: "--two-pass" });
  for (const kind of ["device", "rn-today"]) assert.equal(onePassFor({ kind }, { flags: [] }).on, false, `${kind} without the device explorer: one pass is off`);
  const on = explorerStep(web, { slug: "product", appBase: "http://127.0.0.1:3000", lanes: 4, onePass: true });
  assert.ok(on.args.includes("--one-pass"), on.args.join(" "));
  assert.match(on.label, /photographing/);
  assert.ok(!explorerStep(web, { slug: "product", appBase: "http://127.0.0.1:3000", lanes: 4, onePass: false }).args.includes("--one-pass"));
  assert.deepEqual(captureAdoption(web, { on: false }), ["--no-adopt"], "the old path photographs every frame itself");
  assert.deepEqual(captureAdoption(web, { on: true }), []);
  assert.deepEqual(captureAdoption({ kind: "device" }, { on: false }), []);
  const browserOnDevice = explorerStep({ kind: "device", browserExplorer: true }, { slug: "product", appBase: "http://127.0.0.1:3000", lanes: 4, onePass: true });
  assert.ok(!browserOnDevice.args.includes("--one-pass"), "a device capture adopts nothing, so its explorer takes no pictures");
});

test("the run says what the explorer handed over and why the rest is left to the capture", () => {
  const output = "kept ...\nphotographed 27 state(s) for the capture to adopt (design-canvas/rounds/explored/fx); left to the capture: 9 data state\nexplored 3 page(s)";
  assert.equal(onePassLine(output), "one pass: photographed 27 state(s) for the capture to adopt; left to the capture: 9 data state");
  assert.equal(onePassLine("explored 3 page(s)"), null);
});

test("pictures never decide what a page of several states explores: the one-page app's picture-led ways stay its own", () => {
  const explore = readFileSync(path.join(TOOL, "explore.mjs"), "utf8");
  assert.match(explore, /const PHOTOGRAPH = \(WHOLE_APP \|\| ONE_PASS\) && !argv\.includes\("--no-pictures"\);/);
  assert.match(explore, /const PICTURE_LED = PHOTOGRAPH && WHOLE_APP;/);
  /* Listing, the picture fold, the retake jobs and the page at rest listed by its picture are the one-page app's alone. */
  assert.match(explore, /if \(newState && ticket && !PICTURE_LED && recordByKey/);
  assert.match(explore, /if \(PICTURE_LED\) \{\n\s+const byPicture = new Map\(\);/);
  assert.match(explore, /one\.relist \|\| \(PICTURE_LED && !PHOTOS\.has\(one\.id\)\)/);
  assert.match(explore, /if \(PICTURE_LED\) \{\n\s+queue\[0\]\.claimed = true;/);
  /* A state is photographed only where its own presses from a fresh load put the tab. */
  assert.match(explore, /if \(onOwnWay \|\| byOwnPresses\) await photograph\(w, newState/);
});

/* ------------------------------------------------------------------ the fixture app */

const shell = (title, body, script = "") =>
  `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><style>
body{margin:0;font:16px/1.5 sans-serif;color:#1d2433;background:#f6f7fb}
nav{display:flex;gap:16px;padding:12px 24px;background:#1f3a5f}nav a{color:#fff;text-decoration:none}
main{padding:24px;max-width:960px}
.banner{height:120px;margin:0 0 16px;border-radius:12px;background:linear-gradient(100deg,#ff6b6b,#4dabf7 35%,#51cf66 65%,#ffa94d)}
[role=tablist]{display:flex;gap:8px;margin:16px 0}[role=tab]{padding:8px 14px;border:1px solid #c9d1e0;border-radius:8px;background:#fff}
[role=tab][aria-selected=true]{background:#1f3a5f;color:#fff}
.card{background:#fff;border:1px solid #e1e5ee;border-radius:10px;padding:16px;margin:12px 0}
@keyframes rise{from{opacity:0;transform:translate(-50%,24px)}to{opacity:1;transform:translate(-50%,0)}}
[role=dialog]{animation:rise .3s ease-out}
[role=dialog]{position:fixed;inset:120px auto auto 50%;transform:translateX(-50%);width:min(420px,90vw);background:#fff;border:1px solid #c9d1e0;border-radius:12px;padding:20px;box-shadow:0 10px 40px #0003}
[role=menu]{position:absolute;background:#fff;border:1px solid #c9d1e0;border-radius:8px;padding:6px;margin-top:4px}
[role=menuitem]{display:block;padding:6px 12px;border:0;background:none;width:100%;text-align:left}
button{font:inherit;cursor:pointer}
</style></head><body><nav><a href="/board">Board</a><a href="/items">Items</a><a href="/guide">Guide</a></nav><main><div class="banner"></div>${body}</main><script>${script}</script></body></html>`;

const PAGES = {
  "/board": shell(
    "Board",
    `<h1>Team Board</h1>
<div role="tablist"><button role="tab" aria-selected="true" data-tab="todo">To Do</button><button role="tab" aria-selected="false" data-tab="doing">In Progress</button><button role="tab" aria-selected="false" data-tab="done">Finished</button></div>
<section id="panel"></section>
<p><button id="new">New Card</button> <span style="position:relative"><button id="more" aria-haspopup="menu">Board Options</button><span id="menu-slot"></span></span></p>
<div id="dialog-slot"></div>`,
    `const panels = {
  todo: '<div class="card"><h3>Write the release notes</h3><p>Due next week</p></div><div class="card"><h3>Plan the spring sale</h3><p>Two weeks out</p></div>',
  doing: '<div class="card"><h3>Photograph the new rings</h3><p>Half the trays are done</p></div>',
  done: '<div class="card"><h3>Order gift boxes</h3><p>Arrived on Monday</p></div><div class="card"><h3>Fix the price labels</h3><p>All shelves updated</p></div>',
};
const show = (name) => {
  document.getElementById("panel").innerHTML = panels[name];
  for (const tab of document.querySelectorAll("[role=tab]")) tab.setAttribute("aria-selected", String(tab.dataset.tab === name));
};
for (const tab of document.querySelectorAll("[role=tab]")) tab.onclick = () => show(tab.dataset.tab);
show("todo");
document.getElementById("new").onclick = () => {
  document.getElementById("dialog-slot").innerHTML = '<div role="dialog" aria-modal="true" aria-label="New card"><h2>Add a card</h2><label>Title <input placeholder="What needs doing"></label><p><button id="close">Cancel</button> <button>Add Card</button></p></div>';
  document.getElementById("close").onclick = () => (document.getElementById("dialog-slot").innerHTML = "");
};
document.getElementById("more").onclick = () => {
  const slot = document.getElementById("menu-slot");
  slot.innerHTML = slot.innerHTML ? "" : '<div role="menu"><button role="menuitem" id="archive">Archive Board</button><button role="menuitem">Rename Board</button></div>';
  const archive = document.getElementById("archive");
  if (archive) archive.onclick = () => { slot.innerHTML = ""; document.getElementById("dialog-slot").innerHTML = '<div role="dialog" aria-modal="true" aria-label="Archive"><h2>Archive this board?</h2><p>Cards stay readable for a year</p><button>Keep Board</button></div>'; };
};`,
  ),
  "/items": shell(
    "Items",
    `<h1>Stock Items</h1><p id="stats"></p><div id="list" class="card">Loading items</div><p><button id="filter">Filter Items</button></p><div id="dialog-slot"></div>`,
    `fetch("/api/items").then((r) => (r.ok ? r.json() : Promise.reject(r.status))).then((rows) => {
  document.getElementById("list").innerHTML = rows.length ? "<ul>" + rows.map((row) => "<li>" + row.name + " <b>" + row.count + " in stock</b></li>").join("") + "</ul>" : "<p>No items yet</p>";
}).catch(() => { document.getElementById("list").innerHTML = "<p>Could not load items</p>"; });
fetch("/api/stats").then((r) => r.json()).then((s) => { document.getElementById("stats").textContent = "Counted " + s.counted + " pieces this morning"; }).catch(() => undefined);
document.getElementById("filter").onclick = () => {
  document.getElementById("dialog-slot").innerHTML = '<div role="dialog" aria-modal="true" aria-label="Filter"><h2>Filter by metal</h2><label><input type="checkbox"> Gold</label><br><label><input type="checkbox"> Silver</label><p><button id="close">Done</button></p></div>';
  document.getElementById("close").onclick = () => (document.getElementById("dialog-slot").innerHTML = "");
};`,
  ),
  "/guide": shell(
    "Guide",
    `<h1>Store Guide</h1>${Array.from({ length: 14 }, (_, n) => `<div class="card"><h3>Chapter ${n + 1}</h3><p>How the shop handles part ${n + 1} of the day, from opening the safe to closing the till.</p></div>`).join("")}
<img loading="lazy" alt="Shop floor plan" width="600" height="200" src="data:image/svg+xml;utf8,%3Csvg xmlns='http://www.w3.org/2000/svg' width='600' height='200'%3E%3Crect width='600' height='200' fill='%23cfe3ff'/%3E%3Ccircle cx='300' cy='100' r='70' fill='%231f3a5f'/%3E%3C/svg%3E">
<details><summary>Show the opening checklist</summary><ol><li>Unlock the cases</li><li>Count the trays</li></ol></details>`,
  ),
};

/* The list answers after a moment; the morning count arrives late with no placeholder, so only a wait for the network holds for it. */
async function startApp() {
  const server = http.createServer((request, response) => {
    const at = new URL(request.url, "http://x").pathname;
    if (at === "/api/items") {
      setTimeout(() => response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify([{ name: "Gold band", count: 4 }, { name: "Silver chain", count: 9 }, { name: "Pearl studs", count: 2 }])), 250);
      return;
    }
    if (at === "/api/stats") {
      setTimeout(() => response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ counted: 41 })), 1200);
      return;
    }
    if (!PAGES[at]) return response.writeHead(404, { "content-type": "text/plain" }).end("not found");
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(PAGES[at]);
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  return { url: `http://127.0.0.1:${server.address().port}`, close: () => (server.closeAllConnections?.(), server.close()) };
}

/** One of the tools run for real against `root`: resolves to `{ code, out, ms }`. */
function run(root, script, args, env = {}) {
  return new Promise((resolve) => {
    const at = Date.now();
    const child = spawn(process.execPath, toolArgs(script, root, args), { cwd: root, env: { ...process.env, ...env } });
    let out = "";
    child.stdout.on("data", (chunk) => (out += chunk));
    child.stderr.on("data", (chunk) => (out += chunk));
    child.on("close", (code) => resolve({ code, out, ms: Date.now() - at }));
  });
}

const read = (file) => JSON.parse(readFileSync(file, "utf8"));
const sorted = (value) => (Array.isArray(value) ? value.map(sorted) : value && typeof value === "object" ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, sorted(value[key])])) : value);
const verdictOf = (out) => out.trim().split("\n").filter((line) => /^(PASS|FAIL)\b/.test(line)).at(-1) ?? null;
/**
 * What the check found and noted, one line each, with the project's own folder taken out. The Open note says which visit proved a
 * frame (the explorer's or the capture's), which is the point of one pass, so it is compared by its count alone (`liveOf`).
 */
const problemsOf = (out, root) =>
  out
    .split("\n")
    .filter((line) => /^\s+- /.test(line) && !/^\s+- open: \d+ of \d+ live Open/.test(line))
    .map((line) => line.split(root).join("<root>"))
    .sort();
/** How many live Open visits the check made, of how many it could. */
const liveOf = (out) => /(\d+) of (\d+) live Open destination\(s\) visited/.exec(out)?.slice(1, 3).join(" of ") ?? null;

/**
 * One path, as snap runs it: explore (with `--one-pass` or not), one canvas per page declared the way snap declares it, then each
 * canvas captured whole and checked. Returns what the comparison reads and the wall time of each part.
 */
async function onePath(url, { onePass, env = {} }) {
  const { pageCanvases } = await import("../page-canvases.mjs");
  const { writeExplored } = await import("../explorer-removals.mjs");
  const { declareCanvas } = await import("../snap.mjs");
  const root = mkdtempSync(path.join(tmpdir(), `r34-${onePass ? "one" : "two"}-`));
  made.push(root);
  const canvasDir = path.join(root, "design-canvas");
  mkdirSync(path.join(canvasDir, "project"), { recursive: true });
  writeFileSync(path.join(root, "package.json"), JSON.stringify({ name: "fixture", private: true }));
  writeFileSync(path.join(canvasDir, "settings.json"), JSON.stringify({ appUrl: url, clock: "2026-11-16T09:41:00" }));
  writeFileSync(path.join(canvasDir, "project", "flows.ts"), "export const CANVASES = {\n};\n");
  const times = {};
  const explored = await run(root, "explore.mjs", ["--canvas", "product", "--url", url, "--routes", "/board,/items,/guide", "--lanes", "2", "--tablet", "--phone", ...(onePass ? ["--one-pass"] : [])], env);
  assert.equal(explored.code, 0, explored.out);
  times.explore = explored.ms;
  /* The canvas is not touched by exploring: the pictures wait in the hand-over until a capture adopts them. */
  assert.equal(existsSync(path.join(canvasDir, "shots")), false, "no picture reaches the canvas while exploring");
  const output = read(path.join(canvasDir, "generated", "product.json"));
  const pages = pageCanvases(output, { taken: ["design-system", "product"] });
  for (const page of pages) {
    writeExplored(canvasDir, page.slug, page.explored);
    declareCanvas({ root, canvasDir, slug: page.slug, title: page.title });
  }
  const canvases = {};
  times.capture = 0;
  times.check = 0;
  try {
    for (const page of pages) {
      const captured = await run(root, "capture.mjs", ["--canvas", page.slug, "--url", url, "--no-login-check", "--no-delta", "--no-warm", "--all", "--lanes", "2", ...(onePass ? [] : ["--no-adopt"])]);
      times.capture += captured.ms;
      const checked = await run(root, "check-canvas.mjs", ["--canvas", page.slug, "--url", url]);
      times.check += checked.ms;
      const manifest = read(path.join(canvasDir, "shots", page.slug, "manifest.json"));
      canvases[page.slug] = { captured, checked, manifest, dir: path.join(canvasDir, "shots", page.slug) };
    }
  } finally {
    stopCanvasServer(root);
  }
  return { root, output, explored, canvases, times };
}

/**
 * One pass (`one`) held to the old path (`old`): the same explorer output, frames, claims, entries, problems and verdicts, every
 * picture within the change report's noise, and every state but one adopted. Returns the counts it read.
 */
async function sameAsOld(old, one, { label }) {
  const flows = (output) => sorted(output.flows);
  assert.deepEqual(flows(one.output), flows(old.output), `${label}: the same frames, steps, claims and arrows`);
  const handed = /photographed (\d+) state\(s\) for the capture to adopt[^\n]*/.exec(one.explored.out);
  assert.ok(handed, one.explored.out);
  assert.deepEqual(Object.keys(one.canvases).sort(), Object.keys(old.canvases).sort());
  const { chromium } = await import("playwright");
  const { reportVisualChange } = await import("../visual-delta.mjs");
  const browser = await chromium.launch();
  const counts = { adopted: 0, frames: 0, dataStates: 0, identical: 0, handed };
  try {
    const context = await browser.newContext();
    for (const [slug, theirs] of Object.entries(old.canvases)) {
      const mine = one.canvases[slug];
      const ids = (canvas) => canvas.manifest.shots.map((shot) => shot.screenId).sort();
      assert.deepEqual(ids(mine), ids(theirs), `${label} ${slug}: the same frames`);
      const ours = new Map(mine.manifest.shots.map((shot) => [shot.screenId, shot]));
      const inputs = new Map();
      for (const shot of theirs.manifest.shots) {
        const id = shot.screenId;
        const other = ours.get(id);
        assert.deepEqual(other.claims, shot.claims, `${label} ${slug}/${id}: the same claims`);
        /* Everything recorded but when and how the picture was taken, its bytes, and its flatness measure (read from those bytes). */
        const kept = ({ capturedAt: _at, tries: _tries, hash: _hash, bytes: _bytes, flat: _flat, ...rest }) => sorted(rest);
        assert.deepEqual(kept(other), kept(shot), `${label} ${slug}/${id}: the same manifest entry`);
        inputs.set(id, { before: readFileSync(path.join(theirs.dir, shot.file)), beforeScale: shot.scale ?? 1, after: readFileSync(path.join(mine.dir, other.file)), scale: other.scale ?? 1 });
        if (other.network) counts.dataStates += 1;
      }
      const outDir = mkdtempSync(path.join(tmpdir(), "r34-delta-"));
      made.push(outDir);
      const report = await reportVisualChange({ context, inputs, comments: [], outDir, canvasSlug: slug, log: () => undefined });
      for (const frame of report.frames ?? report) {
        assert.ok(frame.status === "identical" || (frame.status === "changed" && !frame.flag), `${label} ${slug}/${frame.id}: the picture is the old path's within the noise (${frame.status}, ${frame.changedPct?.toFixed(3)}% changed, ${frame.flag ?? "no flag"})`);
        if (frame.status === "identical") counts.identical += 1;
      }
      const both = `${mine.checked.out}\n---\n${theirs.checked.out}`;
      assert.equal(mine.checked.code, theirs.checked.code, `${label} ${slug}: the same check exit\n${both}`);
      assert.equal(verdictOf(mine.checked.out), verdictOf(theirs.checked.out), `${label} ${slug}: the same verdict`);
      assert.deepEqual(problemsOf(mine.checked.out, one.root), problemsOf(theirs.checked.out, old.root), `${label} ${slug}: the same problems\n${both}`);
      assert.equal(liveOf(mine.checked.out), liveOf(theirs.checked.out), `${label} ${slug}: as many live Open visits\n${both}`);
      assert.equal(mine.captured.code, theirs.captured.code, `${label} ${slug}: the same capture exit`);
      counts.adopted += Number(/adopted (\d+) picture\(s\)/.exec(mine.captured.out)?.[1] ?? 0);
      assert.doesNotMatch(theirs.captured.out, /adopted \d+ picture/, `${slug}: the old path adopts nothing`);
      counts.frames += mine.manifest.shots.length;
    }
  } finally {
    await browser.close();
  }
  /* Every state but the one whose arrow starts below its first screen was handed over and adopted, data states included. */
  assert.equal(Number(handed[1]), counts.adopted, `${label}: every picture handed over was adopted`);
  assert.equal(counts.adopted, counts.frames - 1, `${label}: adopted ${counts.adopted} of ${counts.frames}: ${handed[0]}`);
  assert.match(handed[0], /1 an arrow's control is not in its picture/);
  assert.ok(counts.dataStates >= 3, "loading, empty and failed data states are in the comparison");
  return counts;
}

test(
  "one pass against the old path, from the same copy: the same frames, claims, entries, problems and verdicts, and pictures within the change report's noise",
  { skip: NO_SKILL_DEPS, timeout: 1_500_000 },
  async () => {
    const app = await startApp();
    try {
      /* One after the other, never side by side: each path's time is its own. */
      const old = await onePath(app.url, { onePass: false });
      const one = await onePath(app.url, { onePass: true });
      const wall = (times) => Object.values(times).reduce((sum, ms) => sum + ms, 0);
      const seconds = (ms) => `${(ms / 1000).toFixed(1)}s`;
      const timeLine = (name, times) => `${name}: explore ${seconds(times.explore)}, capture ${seconds(times.capture)}, check ${seconds(times.check)}, total ${seconds(wall(times))}`;
      console.log(timeLine("old path", old.times));
      console.log(timeLine("one pass", one.times));
      assert.doesNotMatch(old.explored.out, /photographed \d+ state/, "the old path takes no pictures while exploring");

      const counts = await sameAsOld(old, one, { label: "one pass" });
      console.log(`one pass: ${counts.adopted} of ${counts.frames} frames adopted (${counts.dataStates} of them data states), ${counts.identical} pictures identical or noise only; ${counts.handed[0]}`);
      /* The verdicts themselves, so a new problem on a failing canvas cannot hide behind the same last line. */
      const verdicts = Object.fromEntries(Object.entries(one.canvases).map(([slug, canvas]) => [slug, verdictOf(canvas.checked.out)?.split(" ")[0]]));
      assert.equal(Object.values(verdicts).filter((one) => one === "PASS").length, Object.keys(verdicts).length - 1, JSON.stringify(verdicts));
      assert.ok([...Object.values(one.canvases)].some((canvas) => canvas.manifest.shots.some((shot) => shot.screenId.endsWith("--tablet"))), "tablet frames");
      assert.ok([...Object.values(one.canvases)].some((canvas) => canvas.manifest.shots.some((shot) => shot.screenId.endsWith("--phone"))), "phone frames");
      assert.ok(one.times.capture < old.times.capture, `the capture takes less time: ${one.times.capture} ms against ${old.times.capture} ms`);

      /* A picture is adopted once: a frame taken again (a retake, a comment round) is photographed for real. */
      const [slug, canvas] = Object.entries(one.canvases).find(([, one]) => one.manifest.shots.length > 1);
      const again = canvas.manifest.shots[0].screenId;
      const retaken = await run(one.root, "capture.mjs", ["--canvas", slug, "--url", app.url, "--no-login-check", "--no-delta", "--no-warm", "--only", again, "--lanes", "1"]);
      assert.equal(retaken.code, 0, retaken.out);
      assert.doesNotMatch(retaken.out, /adopted \d+ picture/, retaken.out);
      assert.match(retaken.out, new RegExp(`^ok\\s+${again}\\s`, "m"), retaken.out);

      /* The old path run again where one pass ran: no picture of the earlier run is adopted. */
      const twoPass = await run(one.root, "explore.mjs", ["--canvas", "product", "--url", app.url, "--routes", "/board,/items,/guide", "--lanes", "2", "--tablet", "--phone"]);
      assert.equal(twoPass.code, 0, twoPass.out);
      const captured = await run(one.root, "capture.mjs", ["--canvas", slug, "--url", app.url, "--no-login-check", "--no-delta", "--no-warm", "--all", "--lanes", "2"]);
      assert.equal(captured.code, 0, captured.out);
      assert.doesNotMatch(captured.out, /adopted \d+ picture/, captured.out);
      stopCanvasServer(one.root);

      /* The retake on the spot: every first try refused, each picture taken again on the open page with the capture's own waits. */
      const retakes = await onePath(app.url, { onePass: true, env: { CANVAS_EXPLORE_RETAKE_ALL: "1" } });
      console.log(timeLine("one pass, every picture retaken", retakes.times));
      const retook = /(\d+) retaken on the spot/.exec(retakes.explored.out);
      assert.ok(retook && Number(retook[1]) >= counts.adopted, retakes.explored.out.split("\n").filter((line) => /pictures' time|photographed/.test(line)).join("\n"));
      await sameAsOld(old, retakes, { label: "retaken" });
    } finally {
      app.close();
    }
  },
);
