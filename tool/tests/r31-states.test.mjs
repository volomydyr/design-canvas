/**
 * Data states with no words of their own (data-states.mjs, explore.mjs, capture.mjs): the explorer still makes them, with an empty
 * claim (nothing to wait for), and the capture proves them by their picture against the page at rest:
 *
 *   - `claimsNothing` tells a frame with no claim of any kind; `dataStatesLine` counts what the explorer made and left out, and why;
 *   - `restNoiseOnly` finds a picture that is its page at rest's up to rendering noise, never one with an icon changed;
 *   - on a real page whose empty and failed states only lose the list (and, failed, turn an icon red), the explorer makes both with
 *     no words to claim, and the loading state, which has words of its own, still claims them; a read the page never draws gives a
 *     failed state the capture drops with one note, as its page at rest; the others are kept, proved by picture, and the check passes;
 *   - on an image-only grid, whose rows have no words to name as gone, the empty state is made claiming nothing, passes the
 *     preflight's empty-state rule (`emptyAnswerProblems`, which still holds a frame written by hand to it), and is kept by picture.
 *
 * The browser parts need the skill's own node_modules (`npm install` at the skill root); without them they are skipped by name.
 *
 *   node --test tool/tests/r31-states.test.mjs
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import http from "node:http";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { readRun } from "../capture-gates.mjs";
import { claimsNothing, DATA_LEFT_OUT, dataStatesLine, readDropped, restNoiseOnly } from "../data-states.mjs";
import { emptyAnswerProblems } from "../preflight-rules.mjs";
import { NO_SKILL_DEPS, stopCanvasServer, toolArgs } from "./skill-tools.mjs";

const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

const run = (root, script, args) =>
  new Promise((resolve) => {
    const child = spawn(process.execPath, toolArgs(script, root, args), { cwd: root });
    let out = "";
    child.stdout.on("data", (chunk) => (out += chunk));
    child.stderr.on("data", (chunk) => (out += chunk));
    child.on("close", (code) => resolve({ code, out }));
  });

test("a frame claims nothing only with no words, no words it must not show and no selector", () => {
  assert.equal(claimsNothing({ expect: [] }), true);
  assert.equal(claimsNothing({}), true);
  assert.equal(claimsNothing({ expect: ["  "] }), true);
  assert.equal(claimsNothing({ expect: ["Loading items"] }), false);
  assert.equal(claimsNothing({ expect: [], expectMissing: ["Ring 1"] }), false);
  assert.equal(claimsNothing({ expect: [], expectSelector: "main" }), false);
});

test("the explorer's closing line counts the data states made, how each is proved, and the ones left out with why", () => {
  const made = [
    { dataState: "loading", expect: ["Loading items"] },
    { dataState: "empty", expect: [], expectMissing: ["Ring 1"] },
    { dataState: "failed", expect: [] },
    { dataState: "failed", expect: [] },
  ];
  assert.equal(
    dataStatesLine({ made, left: ["repeat", "same", "repeat"] }),
    `data states: 4 made (1 loading, 1 empty, 2 failed; 2 proved by words they show or no longer show, 2 by their picture against the page at rest), 3 left out (2 ${DATA_LEFT_OUT.repeat}; 1 ${DATA_LEFT_OUT.same})`,
  );
  assert.equal(dataStatesLine({}), "data states: 0 made, 0 left out");
});

const PICTURE = (body) => `<!doctype html><html><body style="margin:0;font:16px sans-serif;background:#fff"><header style="height:48px;background:#222;color:#fff;padding:12px">Shop ${body}</header><main style="padding:16px"><h1>Items</h1></main></body></html>`;

test("in a browser: a picture is its page at rest's up to noise, never with an icon changed or a size apart", { skip: NO_SKILL_DEPS, timeout: 60_000 }, async () => {
  const { chromium } = await import("playwright");
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ viewport: { width: 400, height: 240 } });
    const page = await context.newPage();
    const shot = async (html) => {
      await page.setContent(html);
      return { bytes: await page.screenshot({ type: "png" }), scale: 1 };
    };
    const dot = (color) => `<svg width="16" height="16" style="vertical-align:middle"><circle cx="8" cy="8" r="7" fill="${color}"/></svg>`;
    const rest = await shot(PICTURE(dot("#2b8a3e")));
    const same = await shot(PICTURE(dot("#2b8a3e")));
    const speck = await shot(PICTURE(dot("#2b8a3e")).replace("</body>", '<i style="position:absolute;left:300px;top:200px;width:1px;height:1px;background:#f4f4f4"></i></body>'));
    const icon = await shot(PICTURE(dot("#e03131")));
    await page.setViewportSize({ width: 400, height: 260 });
    const taller = await shot(PICTURE(dot("#2b8a3e")));
    const found = await restNoiseOnly({
      context,
      pairs: [
        { id: "same", state: same, rest },
        { id: "speck", state: speck, rest },
        { id: "icon", state: icon, rest },
        { id: "taller", state: taller, rest },
      ],
    });
    assert.deepEqual([...found].sort(), ["same", "speck"]);
    assert.deepEqual([...(await restNoiseOnly({ context, pairs: [] }))], []);
  } finally {
    await browser.close();
  }
});

const BANNER = `<div style="height:140px;margin:16px;background:linear-gradient(100deg,#ff6b6b,#4dabf7 35%,#51cf66 65%,#ffa94d)"></div>`;

/* A list page: its loading state says "Loading items"; its empty state only loses the list, and its failed state loses the list and
   turns the status dot red, so neither has a word the page at rest lacks. A second read it never draws changes nothing when it fails. */
const LIST_PAGE = `<!doctype html><html><head><meta charset="utf-8"><title>Items</title></head><body style="margin:0;font:16px sans-serif;background:#fff">
<header style="height:56px;background:#222;color:#fff;padding:0 16px;display:flex;align-items:center;gap:8px"><b>Shop</b><svg width="20" height="20"><circle id="dot" cx="10" cy="10" r="9" fill="#2b8a3e"/></svg></header>
${BANNER}
<main style="padding:16px"><h1>Items</h1><p>Every ring in the shop, newest first, with its stone and its metal</p><div id="list">Loading items</div></main>
<script>
fetch("/api/prefetch").then((r) => r.json()).catch(() => null);
fetch("/api/items").then((r) => (r.ok ? r.json() : Promise.reject(r.status))).then((rows) => {
  document.getElementById("list").innerHTML = rows.length ? "<ul>" + rows.map((row) => "<li style='padding:12px;background:#eef'>" + row.name + "</li>").join("") + "</ul>" : "";
}).catch(() => {
  document.getElementById("list").innerHTML = "";
  document.getElementById("dot").setAttribute("fill", "#e03131");
});
</script></body></html>`;

/* An image-only grid: its tiles are pictures with no words, grey placeholders while they load, gone when the list is empty or fails. */
const tile = (color) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="160" height="120"><rect width="160" height="120" fill="${color}"/><circle cx="80" cy="60" r="30" fill="#fff8"/></svg>`)}`;
const GRID_PAGE = `<!doctype html><html><head><meta charset="utf-8"><title>Photos</title></head><body style="margin:0;font:16px sans-serif;background:#fff">
<header style="height:56px;background:#222;color:#fff;padding:0 16px;display:flex;align-items:center"><b>Gallery</b></header>
${BANNER}
<main style="padding:16px"><h1>Photos</h1><div id="grid" style="display:grid;grid-template-columns:repeat(3,160px);gap:12px"><div style="height:120px;background:#ddd"></div><div style="height:120px;background:#ddd"></div><div style="height:120px;background:#ddd"></div></div></main>
<script>
fetch("/api/photos").then((r) => (r.ok ? r.json() : Promise.reject(r.status))).then((rows) => {
  document.getElementById("grid").innerHTML = rows.map((row) => "<img alt='' width='160' height='120' src='" + row.src + "'>").join("");
}).catch(() => {
  document.getElementById("grid").innerHTML = "";
});
</script></body></html>`;

const ANSWERS = {
  "/api/items": [{ id: 1, name: "Ring 1" }, { id: 2, name: "Ring 2" }, { id: 3, name: "Ring 3" }],
  "/api/prefetch": [{ id: 1, warm: true }],
  "/api/photos": [{ id: 1, src: tile("#4dabf7") }, { id: 2, src: tile("#51cf66") }, { id: 3, src: tile("#ffa94d") }],
};

/** The fixture app and a project on it, explored at `route` for the canvas `slug`, with the canvas declared from the output. */
async function explored(route, slug) {
  const server = http.createServer((req, res) => {
    const at = new URL(req.url, "http://x").pathname;
    if (ANSWERS[at]) return res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(ANSWERS[at]));
    res.writeHead(200, { "content-type": "text/html" }).end(at === "/grid" ? GRID_PAGE : LIST_PAGE);
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const base = `http://127.0.0.1:${server.address().port}`;
  const root = mkdtempSync(path.join(tmpdir(), "r31-states-"));
  made.push(root);
  const canvas = path.join(root, "design-canvas");
  writeFileSync(path.join(root, "package.json"), JSON.stringify({ name: "workspace", private: true }));
  mkdirSync(path.join(canvas, "project"), { recursive: true });
  writeFileSync(path.join(canvas, "settings.json"), JSON.stringify({ appUrl: base }));
  const close = () => {
    stopCanvasServer(root);
    server.close();
  };
  const explore = await run(root, "explore.mjs", ["--canvas", slug, "--routes", route, "--depth", "1", "--lanes", "1", "--no-phone", "--no-tablet", "--no-pictures"]);
  const output = JSON.parse(readFileSync(path.join(canvas, "generated", `${slug}.json`), "utf8"));
  const screens = (output.flows ?? []).flatMap((flow) => flow.screens);
  const states = screens.filter((one) => one.dataState);
  const of = (word, target) => states.find((one) => one.dataState === word && one.network[0][Object.keys(one.network[0]).find((key) => key !== "data")] === target);
  writeFileSync(
    path.join(canvas, "project", "flows.ts"),
    `import explored from "../generated/${slug}.json";\n` +
      `export const CANVASES = { ${slug}: { title: "Fixture", note: "The fixture canvas.", viewport: { w: 1280, h: 800 }, frameScale: 0.8, ` +
      `...((explored as any).kinds ? { kinds: (explored as any).kinds } : {}), flows: (explored as any).flows } };\n`,
  );
  return { base, root, canvas, close, explore, screens, states, of, rest: screens.find((one) => !one.dataState && one.route === route) };
}

const shotsOf = (canvas, slug) => {
  const manifest = JSON.parse(readFileSync(path.join(canvas, "shots", slug, "manifest.json"), "utf8"));
  return (id) => manifest.shots.find((one) => one.screenId === id);
};

test(
  "data states with no words of their own are made, proved by their picture with no claim wait; ones that are their page at rest are dropped with a note",
  { skip: NO_SKILL_DEPS, timeout: 600_000 },
  async () => {
    const fx = await explored("/items", "items");
    try {
      /* The explorer: every state made, the wordless ones claiming nothing, the one with words claiming them. */
      assert.equal(fx.explore.code, 0, fx.explore.out);
      const { of, states } = fx;
      assert.deepEqual(of("loading", "/api/items")?.expect, ["Loading items"], JSON.stringify(states));
      assert.deepEqual(of("empty", "/api/items")?.expect, [], JSON.stringify(states));
      assert.deepEqual(of("empty", "/api/items")?.expectMissing, ["Ring 1", "Ring 2"]);
      assert.deepEqual(of("failed", "/api/items")?.expect, [], JSON.stringify(states));
      assert.deepEqual(of("empty", "/api/prefetch")?.expect, [], JSON.stringify(states));
      assert.equal(of("empty", "/api/prefetch")?.expectMissing, undefined);
      assert.deepEqual(of("failed", "/api/prefetch")?.expect, [], JSON.stringify(states));
      assert.equal(states.length, 5, JSON.stringify(states.map((one) => one.id)));
      assert.match(
        fx.explore.out,
        new RegExp(`data states: 5 made \\(1 loading, 2 empty, 2 failed; 2 proved by words they show or no longer show, 3 by their picture against the page at rest\\), 1 left out \\(1 ${DATA_LEFT_OUT.repeat}\\)`),
      );

      /* The capture: the read the page never draws is its page at rest when empty and when failed, dropped with one note each; the
         rest kept, the wordless ones by their picture. */
      const failedItems = of("failed", "/api/items").id;
      const emptyItems = of("empty", "/api/items").id;
      const emptyPrefetch = of("empty", "/api/prefetch").id;
      const failedPrefetch = of("failed", "/api/prefetch").id;
      const started = Date.now();
      const captured = await run(fx.root, "capture.mjs", ["--canvas", "items", "--url", fx.base, "--no-login-check", "--all", "--no-warm"]);
      const seconds = (Date.now() - started) / 1000;
      assert.equal(captured.code, 0, captured.out);
      assert.match(
        captured.out,
        new RegExp(`${failedPrefetch} dropped, a data state the explorer made: the page shows the same when its data fails to load as at rest \\(${fx.rest.id}\\), so its failed state is the page itself`),
      );
      assert.match(captured.out, new RegExp(`${emptyPrefetch} dropped, a data state the explorer made: the page shows the same when its data comes back empty as at rest \\(${fx.rest.id}\\)`));
      assert.match(captured.out, new RegExp(`proved by their picture[^\\n]*: ${failedItems}\\n`));
      assert.deepEqual(readDropped(fx.canvas, "items").map((one) => one.id).sort(), [emptyPrefetch, failedPrefetch].sort());
      assert.deepEqual(readRun(fx.canvas, "items").failed, []);
      const shot = shotsOf(fx.canvas, "items");
      assert.ok(shot(failedItems) && shot(emptyItems), "both wordless states of the list are photographed");
      assert.ok(!shot(failedPrefetch) && !existsSync(path.join(fx.canvas, "shots", "items", `${failedPrefetch}.webp`)));
      assert.deepEqual(shot(failedItems).claims, [], "nothing claimed, so nothing waited for");
      assert.ok(shot(emptyItems).claims.every((one) => one.met && /^nothing saying /.test(one.claim)), JSON.stringify(shot(emptyItems).claims));
      /* No claim wait: the frames finish well inside the one claim budget (CLAIM_BUDGET_MS, 25 s) each would take. */
      assert.ok(seconds < 60, `the capture took ${seconds}s`);

      const checked = await run(fx.root, "check-canvas.mjs", ["--canvas", "items", "--url", fx.base, "--live-all"]);
      assert.equal(checked.code, 0, checked.out);
      assert.equal(checked.out.trim().split("\n").at(-1), "PASS");
    } finally {
      fx.close();
    }
  },
);

test(
  "an image-only grid's empty state is made claiming nothing, passes the empty-state rule and is kept by its picture",
  { skip: NO_SKILL_DEPS, timeout: 600_000 },
  async () => {
    const fx = await explored("/grid", "grid");
    try {
      assert.equal(fx.explore.code, 0, fx.explore.out);
      const empty = fx.of("empty", "/api/photos");
      const failed = fx.of("failed", "/api/photos");
      const loading = fx.of("loading", "/api/photos");
      assert.ok(empty && failed && loading, JSON.stringify(fx.states.map((one) => one.id)));
      for (const one of [empty, failed, loading]) assert.ok(claimsNothing(one), JSON.stringify(one));
      /* The rule lets the explorer's wordless empty state pass; the same frame written by hand is still held to it. */
      const asDeclared = fx.screens.map((one) => ({ ...one, url: one.route }));
      assert.deepEqual(emptyAnswerProblems(asDeclared), []);
      const { stateKind: _kind, dataState: _mark, ...byHand } = { ...empty, url: empty.route, network: [{ answer: "TaskList", data: { taskList: { data: [] } } }] };
      assert.equal(emptyAnswerProblems([byHand]).length, 1);
      assert.equal(emptyAnswerProblems([{ ...byHand, stateKind: "page" }]).length, 1, "a frame with no data-state mark keeps the rule");

      /* The capture: loading and empty differ from the grid and are kept by picture; failed draws what empty draws, so it goes. */
      const captured = await run(fx.root, "capture.mjs", ["--canvas", "grid", "--url", fx.base, "--no-login-check", "--all", "--no-warm"]);
      assert.equal(captured.code, 0, captured.out);
      assert.match(captured.out, new RegExp(`proved by their picture[^\\n]*\\b${empty.id}\\b`));
      assert.match(captured.out, new RegExp(`${failed.id} dropped, a data state the explorer made: its picture is the same as ${empty.id}'s`));
      const shot = shotsOf(fx.canvas, "grid");
      assert.ok(shot(empty.id) && shot(loading.id) && !shot(failed.id));
      assert.deepEqual(shot(empty.id).claims, []);
      assert.deepEqual(readRun(fx.canvas, "grid").failed, []);

      const checked = await run(fx.root, "check-canvas.mjs", ["--canvas", "grid", "--url", fx.base, "--live-all"]);
      assert.equal(checked.code, 0, checked.out);
      assert.equal(checked.out.trim().split("\n").at(-1), "PASS");
    } finally {
      fx.close();
    }
  },
);
