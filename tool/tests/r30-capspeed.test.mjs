/**
 * Capturing and checking many canvases on a production build (`canvasPools`, `turns` in snap.mjs): the captures photograph the
 * build and the checks open the reviewer's app, so each takes its own turns, more captures at once with fewer pages each and the
 * pages the build serves at once unchanged; and the words an explorer-made data state claims are its own (`dataClaimLines`,
 * `DATA_CLAIM_PLACES` in data-states.mjs), never a line pinned to the window, covered, an app-wide notice's or the page's at rest.
 *
 *   node --test tool/tests/r30-capspeed.test.mjs
 *
 * The last test runs the real capture.mjs and check-canvas.mjs on 40 small canvases of the fixture app, once in the old turns and
 * once in the new, and holds the new to a measured margin with the same pictures and verdicts.
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import http from "node:http";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { BUILD_CAPTURES_AT_ONCE, BUILD_LANES, BUILD_PAGES_AT_ONCE, CANVASES_AT_ONCE, canvasPools, DEV_SERVER_LANES, inTurns, turns } from "../snap.mjs";
import { DATA_CLAIM_PLACES, dataClaimLines } from "../data-states.mjs";
import { NOTICES_IN_PAGE } from "../dismiss-notices.mjs";
import { NO_SKILL_DEPS, TOOL, toolArgs } from "./skill-tools.mjs";

const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

test("on a build of its own, captures and checks take separate turns, the build's pages at once unchanged", () => {
  assert.equal(BUILD_CAPTURES_AT_ONCE, BUILD_LANES);
  assert.equal(BUILD_PAGES_AT_ONCE, CANVASES_AT_ONCE * BUILD_LANES);
  const many = canvasPools({ count: 46, build: true, lanes: BUILD_LANES });
  assert.deepEqual(many, { captures: 8, checks: 4, captureLanes: 4, split: true });
  assert.ok(many.captures * many.captureLanes <= BUILD_PAGES_AT_ONCE);
  assert.deepEqual(canvasPools({ count: 2, build: true, lanes: BUILD_LANES }), { captures: 2, checks: 2, captureLanes: BUILD_LANES, split: true }, "few canvases keep every lane");
  assert.deepEqual(canvasPools({ count: 46, build: false, lanes: DEV_SERVER_LANES }), { captures: 4, checks: 4, captureLanes: DEV_SERVER_LANES, split: false }, "one server for both: as before");
  assert.deepEqual(canvasPools({ count: 46, device: true, build: true }), { captures: 1, checks: 1, captureLanes: BUILD_LANES, split: false }, "a device: one at a time");
  assert.deepEqual(canvasPools({ count: 0, build: true }).captures, 1);
});

test("turns: never more at once than asked, the waiting ones started in the order they asked", async () => {
  const turn = turns(2);
  let running = 0;
  let most = 0;
  const started = [];
  const answers = await Promise.all(
    [30, 5, 5, 5, 5].map((ms, index) =>
      turn(async () => {
        started.push(index);
        running += 1;
        most = Math.max(most, running);
        await new Promise((done) => setTimeout(done, ms));
        running -= 1;
        return index;
      }),
    ),
  );
  assert.deepEqual(answers, [0, 1, 2, 3, 4]);
  assert.deepEqual(started, [0, 1, 2, 3, 4]);
  assert.equal(most, 2);
  await assert.rejects(turn(async () => Promise.reject(new Error("no"))), /no/);
  assert.equal(await turn(async () => "free again"), "free again", "a failed work gives its turn back");
});

test("snap captures with the pool's lanes and checks in the check turns", () => {
  const source = readFileSync(path.join(TOOL, "snap.mjs"), "utf8");
  assert.match(source, /const pools = canvasPools\(\{ count: canvases\.length, device: onDevice, build: server\.source === "build", lanes: server\.lanes \}\);/);
  assert.match(source, /await captureTurn\(\(\) =>\s+step\(/);
  assert.match(source, /"--lanes", String\(pools\.captureLanes\)/);
  assert.match(source, /await checkTurn\(\(\) => checkOne\(canvas\)\)/);
  assert.doesNotMatch(source, /"--lanes", String\(server\.lanes\), \.\.\.\(whole/, "no capture of a canvas opens the explorer's lanes");
});

test("a data state claims only its own words: not the page's at rest, a notice's, a pinned or a covered line", () => {
  const lines = ["Loading websites", "Total: 7", "A new version is available", "Header line", "Under the header", "No websites yet"];
  const kept = dataClaimLines(lines, {
    atRest: new Set(["Total: 7"]),
    notices: ["A new version is available Dismiss"],
    places: { "Header line": "inside a fixed or sticky surface", "Under the header": "under a fixed or sticky surface", "No websites yet": null },
  });
  assert.deepEqual(kept, ["Loading websites", "No websites yet"]);
  assert.deepEqual(dataClaimLines(new Set(["Only at rest"]), { atRest: new Set(["Only at rest"]) }), [], "nothing of its own: nothing to claim");
  assert.deepEqual(dataClaimLines(["A new version is available Dismiss", "Retry"], { notices: ["A new version is available", "OK"] }), ["Retry"], "a line holding a notice's words, and a short notice word matching nothing");
});

test("in a browser: a line in a sticky header, one under it, one under a dialog and the page's own are told apart", { skip: NO_SKILL_DEPS, timeout: 60_000 }, async () => {
  const { chromium } = await import("playwright");
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
    await page.setContent(`<body style="margin:0;font:16px sans-serif">
      <header style="position:sticky;top:0;height:60px;background:#222;color:#fff;z-index:2">Header line</header>
      <div style="margin-top:-50px;height:40px">Under the header</div>
      <div role="status" class="update-banner" style="margin-top:80px">A new version is available <button>Dismiss</button></div>
      <main><p>Loading websites</p><p id="hidden-by">Behind the sheet</p></main>
      <div style="position:absolute;left:0;top:180px;width:800px;height:60px;background:#fff">A sheet</div>
    </body>`);
    const lines = ["Header line", "Under the header", "A new version is available", "Loading websites", "Behind the sheet", "Not on the page"];
    const places = await page.evaluate(DATA_CLAIM_PLACES, lines);
    assert.equal(places["Header line"], "inside a fixed or sticky surface");
    assert.equal(places["Under the header"], "under a fixed or sticky surface");
    assert.equal(places["A new version is available"], "inside a notice");
    assert.equal(places["Loading websites"], null);
    assert.equal(places["Not on the page"], null);
    const box = await page.evaluate(() => document.getElementById("hidden-by").getBoundingClientRect().top);
    if (box >= 180 && box < 240) assert.equal(places["Behind the sheet"], "under another surface");
    const notices = (await page.evaluate(NOTICES_IN_PAGE)).map((one) => one.text);
    assert.deepEqual(dataClaimLines(lines, { places, notices }), box >= 180 && box < 240 ? ["Loading websites", "Not on the page"] : ["Loading websites", "Behind the sheet", "Not on the page"]);
  } finally {
    await browser.close();
  }
});

/* A list page with a sticky header that says "Syncing" while its list loads, and an app-wide update notice that shows up when the
   list fails: neither is a word of the state, so the explorer's Loading and Failed frames claim only the list's own words. */
const LIST_PAGE = `<!doctype html><html><head><meta charset="utf-8"><title>Items</title></head><body style="margin:0;font:16px sans-serif">
<header style="position:sticky;top:0;height:56px;background:#222;color:#fff;padding:0 16px;z-index:2"><b>Shop</b> <span id="sync"></span></header>
<div id="notice"></div>
<main style="padding:16px;min-height:900px"><h1>Items</h1><div id="list">Loading items</div></main>
<script>
document.getElementById("sync").textContent = "Syncing";
fetch("/api/items").then((r) => (r.ok ? r.json() : Promise.reject(r.status))).then((rows) => {
  document.getElementById("sync").textContent = "";
  document.getElementById("list").innerHTML = rows.length ? "<ul>" + rows.map((row) => "<li>" + row.name + "</li>").join("") + "</ul>" : "<p>No items yet</p>";
}).catch(() => {
  document.getElementById("sync").textContent = "";
  document.getElementById("list").innerHTML = "<p>Could not load items</p>";
  document.getElementById("notice").innerHTML = '<div role="status" class="update-banner" style="padding:8px;background:#ffe">A new version of Shop is available <button>Dismiss</button></div>';
});
</script></body></html>`;

test("the explorer's data states claim the list's own words: never a sticky header's, nor an app-wide notice's", { skip: NO_SKILL_DEPS, timeout: 180_000 }, async () => {
  const server = http.createServer((req, res) => {
    if (req.url.startsWith("/api/items")) {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify([{ id: 1, name: "Ring 1" }, { id: 2, name: "Ring 2" }, { id: 3, name: "Ring 3" }]));
      return;
    }
    res.writeHead(200, { "content-type": "text/html" });
    res.end(LIST_PAGE);
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  try {
    const base = `http://127.0.0.1:${server.address().port}`;
    const root = mkdtempSync(path.join(tmpdir(), "capspeed-claims-"));
    made.push(root);
    writeFileSync(path.join(root, "package.json"), JSON.stringify({ name: "workspace", private: true }));
    mkdirSync(path.join(root, "design-canvas"), { recursive: true });
    writeFileSync(path.join(root, "design-canvas", "settings.json"), JSON.stringify({ appUrl: base }));
    const { code, out } = await run(root, "explore.mjs", ["--canvas", "items", "--routes", "/items", "--depth", "1", "--lanes", "1", "--no-phone", "--no-tablet", "--no-pictures"]);
    assert.equal(code, 0, out);
    const explored = JSON.parse(readFileSync(path.join(root, "design-canvas", "generated", "items.json"), "utf8"));
    const states = [...(explored.flows ?? []).flatMap((flow) => flow.screens), ...(explored.screens ?? [])].filter((one) => one.dataState);
    const byKind = Object.fromEntries(states.map((one) => [one.dataState, one.expect]));
    assert.deepEqual(byKind.loading, ["Loading items"], JSON.stringify(states));
    assert.deepEqual(byKind.failed, ["Could not load items"], JSON.stringify(states));
    for (const one of states) for (const claim of one.expect ?? []) assert.doesNotMatch(claim, /Syncing|new version|Shop/, one.id);
  } finally {
    server.close();
  }
});

/* ------------------------------------------------------------------ 40 canvases, old turns and new */

/* The app the canvases photograph: a few small pages, and one whose data the server answers only after `slowMs`, so its frame
   waits on its words the way a capture waits on a slow page (or on words that never show), holding a page and little else. */
const shell = (title, body, script = "") =>
  `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title><style>body{margin:0;font:16px/1.4 sans-serif;padding:24px}.banner{height:140px;margin:0 0 16px;background:linear-gradient(100deg,#ff6b6b,#4dabf7 35%,#51cf66 65%,#ffa94d)}</style></head><body><div class="banner"></div><h1>Speed App</h1>${body}<script>${script}</script></body></html>`;
const PAGES = {
  "/plain": shell("Plain", "<p>Nothing else is on this page</p>"),
  "/goals": shell("Goals", "<main><h2>Goals</h2><button>New Goal</button> <button>Goal Report</button></main>"),
  "/report": shell("Report", "<h2>Weekly Report</h2><p>Visitors this week</p>"),
  "/slow": shell("Totals", `<h2>Totals</h2><p id="t">Counting</p>`, `fetch("/api/total").then((r) => r.json()).then((j) => { document.getElementById("t").textContent = "Total: " + j.total; });`),
};
async function startApp({ slowMs = 0 } = {}) {
  const server = http.createServer((req, res) => {
    const at = new URL(req.url, "http://x").pathname;
    if (at === "/api/total") {
      setTimeout(() => res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ total: 7 })), slowMs);
      return;
    }
    if (!PAGES[at]) return res.writeHead(404).end("not found");
    res.writeHead(200, { "content-type": "text/html" }).end(PAGES[at]);
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  return { url: `http://127.0.0.1:${server.address().port}`, close: () => (server.closeAllConnections?.(), server.close()) };
}

/** A project of `count` small canvases, three or four frames each, two in three with a frame that waits on slow data. */
function project(count, appUrl) {
  const root = mkdtempSync(path.join(tmpdir(), "canvas-capspeed-"));
  made.push(root);
  const canvas = path.join(root, "design-canvas");
  mkdirSync(path.join(canvas, "project"), { recursive: true });
  writeFileSync(path.join(root, "package.json"), "{}\n");
  writeFileSync(path.join(canvas, "settings.json"), JSON.stringify({ appUrl }));
  const screen = (id, route, expect) => ({ id, label: id, note: "A frame of the fixture app", route, kind: "Fixture", expect, oneViewport: true });
  const canvases = {};
  for (let i = 0; i < count; i += 1) {
    const slug = `c${String(i).padStart(2, "0")}`;
    canvases[slug] = {
      title: `Canvas ${i}`,
      note: "A fixture canvas.",
      viewport: { w: 1280, h: 800 },
      frameScale: 0.8,
      flows: [
        {
          id: "fx",
          title: "Fixture",
          note: "Frames of the fixture app.",
          screens: [
            screen(`${slug}-plain`, "/plain", ["Nothing else is on this page"]),
            screen(`${slug}-goals`, "/goals", ["Goal Report"]),
            screen(`${slug}-report`, "/report", ["Weekly Report"]),
            ...(i % 3 === 0 ? [] : [screen(`${slug}-slow`, "/slow", ["Total: 7"])]),
          ],
          edges: [],
        },
      ],
    };
  }
  writeFileSync(path.join(canvas, "project", "flows.ts"), `export const CANVASES = ${JSON.stringify(canvases, null, 2)};\n`);
  return { root, slugs: Object.keys(canvases) };
}

const run = (root, script, args) =>
  new Promise((resolve) => {
    const child = spawn(process.execPath, toolArgs(script, root, args), { cwd: root });
    let out = "";
    child.stdout.on("data", (chunk) => (out += chunk));
    child.stderr.on("data", (chunk) => (out += chunk));
    child.on("close", (code) => resolve({ code, out }));
  });

/** Every canvas captured on `buildUrl` and checked, in snap's turns for `pools`; the wall time, verdicts and pictures. */
async function canvasLoop({ root, slugs }, buildUrl, pools) {
  spawnSync(process.execPath, toolArgs("serve.mjs", root), { cwd: root });
  const captureTurn = turns(pools.captures);
  const checkTurn = pools.split ? turns(pools.checks) : (work) => work();
  const at = Date.now();
  const verdicts = await inTurns(slugs, pools.split ? pools.captures + pools.checks : pools.captures, async (slug) => {
    const capture = await captureTurn(() => run(root, "capture.mjs", ["--canvas", slug, "--url", buildUrl, "--no-warm", "--lanes", String(pools.captureLanes), "--all"]));
    const check = await checkTurn(() => run(root, "check-canvas.mjs", ["--canvas", slug, "--lanes", String(DEV_SERVER_LANES)]));
    return `${slug} ${capture.code}/${check.code} ${check.out.trim().split("\n").at(-1)}`;
  });
  const ms = Date.now() - at;
  spawnSync(process.execPath, toolArgs("serve.mjs", root, ["--stop"]), { cwd: root });
  const pictures = Object.fromEntries(
    slugs.map((slug) => [
      slug,
      JSON.parse(readFileSync(path.join(root, "design-canvas", "shots", slug, "manifest.json"), "utf8"))
        .shots.map((shot) => ({ id: shot.screenId, file: shot.file, hash: shot.hash, w: shot.w, h: shot.h, stable: shot.stable, claims: shot.claims }))
        .sort((a, b) => (a.id < b.id ? -1 : 1)),
    ]),
  );
  return { ms, verdicts, pictures };
}

test(
  "40 small canvases, most waiting on slow data: the new turns capture and check faster than the old, same pictures and verdicts",
  { skip: NO_SKILL_DEPS || (process.env.CANVAS_CAPSPEED_BENCH ? false : "set CANVAS_CAPSPEED_BENCH=1: several minutes of browsers"), timeout: 1_800_000 },
  async () => {
    /* The build answers the slow data late; the reviewer's app, where Open is proved, at once. */
    const build = await startApp({ slowMs: 9_000 });
    const reviewer = await startApp();
    try {
      const count = 40;
      const before = await canvasLoop(project(count, reviewer.url), build.url, { captures: CANVASES_AT_ONCE, checks: CANVASES_AT_ONCE, captureLanes: BUILD_LANES, split: false });
      const now = await canvasLoop(project(count, reviewer.url), build.url, canvasPools({ count, build: true, lanes: BUILD_LANES }));
      console.log(`40 canvases: old turns ${(before.ms / 1000).toFixed(1)} s, new turns ${(now.ms / 1000).toFixed(1)} s`);
      assert.deepEqual(now.verdicts, before.verdicts);
      assert.ok(before.verdicts.every((line) => / 0\/0 PASS$/.test(line)), before.verdicts.join("\n"));
      assert.deepEqual(now.pictures, before.pictures);
      assert.ok(now.ms < before.ms * 0.85, `new ${now.ms} ms against old ${before.ms} ms`);
    } finally {
      build.close();
      reviewer.close();
    }
  },
);
