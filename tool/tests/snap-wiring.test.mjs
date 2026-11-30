/**
 * snap joins the other tools' parts in the one command a person runs. It proves:
 *
 *   - the start checks: every blocker the run can know is listed together in its first seconds, before the install, the build or
 *     the explorer (`startChecks` in snap-preflight.mjs), and they read the project's memory setting
 *   - the server: "captureFrom": "dev" in settings.json photographs the dev server at `appUrl`, and the first line names the setting
 *   - one cause: a capture that stops on one cause (`ONE_CAUSE_EXIT`) skips its canvas's check, says the cause and the
 *     works-only-in-development line, and records NOT READY with the cause
 *   - an interrupted run: a canvas whose last run was killed before its verdict is said in one line at the next run's start
 *   - the saved scope: a canvas keeps the scope it was explored within (`scope` in generated/<slug>.json), every later run that
 *     names none explores within it again and says it, widening is asked for, and a canvas with no saved scope runs as before
 *   - the closing count: one line before the verdict, frames declared by hand and added by exploring, beside the last run's
 *
 *   node --test tool/tests/snap-wiring.test.mjs
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

/* Read as a namespace, so each test fails on its own line while a rule is missing, not the whole file at its import. */
import * as snap from "../snap.mjs";
import { snapRunFile } from "../check-canvas.mjs";
import { scratchSkill, TOOL } from "./skill-tools.mjs";

const { canvasOutcome, canvasesAtOnce, CANVASES_AT_ONCE, deviceExplorerTurn, framesLine, noScreenLine, inTurns, installOwed, interruptedRuns, keepScope, recordSnapRun, recordedCounts, savedScope, scopeFor, serverChoice, snapVerdict, runPlan, systemOnly } = snap;

const made = [];
const servers = [];
after(() => {
  for (const server of servers) server.close();
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
const scratch = (name) => {
  const dir = mkdtempSync(path.join(tmpdir(), `snap-wiring-${name}-`));
  made.push(dir);
  return dir;
};

const START = '[{"waitFor":"Shutter","seconds":60},{"click":"Shutter"}]';

/* ------------------------------------------------------------------ the rules, alone */

test("the saved scope: kept in the canvas's explorer output and read back; none for a canvas explored before scopes were kept", () => {
  const canvasDir = scratch("scope");
  mkdirSync(path.join(canvasDir, "generated"), { recursive: true });
  const file = path.join(canvasDir, "generated", "scan.json");
  writeFileSync(file, JSON.stringify({ generatedAt: null, appUrl: null, pages: ["/scan"], kinds: [], flows: [] }));
  assert.equal(savedScope?.(canvasDir, "scan"), null, "an output with no scope has none");
  assert.equal(savedScope?.(canvasDir, "never"), null);
  assert.equal(keepScope?.(canvasDir, "scan", { routes: "/scan", flags: ["--start", START, "--skip", "Settings,Grid"] }), true);
  assert.deepEqual(savedScope(canvasDir, "scan"), { routes: "/scan", flags: ["--start", START, "--skip", "Settings,Grid"] });
  const kept = JSON.parse(readFileSync(file, "utf8"));
  assert.deepEqual(kept.pages, ["/scan"], "the rest of the output is left as it was");
  assert.equal(keepScope(canvasDir, "never", { routes: null, flags: [] }), false, "no output, nothing written");
});

test("a run that names no scope explores within the saved one, and says it with the flags that give it", () => {
  const saved = { routes: "/scan", flags: ["--start", START, "--skip", "Settings,Grid", "--depth", "2"] };
  const reused = scopeFor?.({ slug: "scan-flows", saved });
  assert.equal(reused.routes, "/scan");
  assert.deepEqual(reused.flags, saved.flags);
  assert.equal(
    reused.line,
    `scan-flows is explored within its saved scope: --routes /scan --start '${START}' --skip Settings,Grid --depth 2 (explorer flags or --routes replace it; --whole-page explores the whole page)`,
  );
  /* The same pages named again, in another order: still the saved scope. */
  assert.deepEqual(scopeFor({ slug: "x", saved: { routes: "/a,/b", flags: ["--depth", "1"] }, routes: "/b,/a" }).flags, ["--depth", "1"]);
});

test("widening is asked for: flags given replace the saved ones, other pages replace the scope, --whole-page drops the flags", () => {
  const saved = { routes: "/scan", flags: ["--start", START, "--skip", "Settings"] };
  const replaced = scopeFor({ slug: "scan-flows", saved, flags: ["--depth", "1"] });
  assert.deepEqual([replaced.routes, replaced.flags], ["/scan", ["--depth", "1"]], "the saved pages, this run's flags");
  assert.match(replaced.line, /^scan-flows was explored within --routes \/scan --start .* --skip Settings; this run's explorer flags replace that, and --routes \/scan --depth 1 is its saved scope from now on$/);
  const other = scopeFor({ slug: "scan-flows", saved, routes: "/settings" });
  assert.deepEqual([other.routes, other.flags], ["/settings", []]);
  assert.match(other.line, /this run names other pages, so it explores --routes \/settings with no narrowing flags, and that is its saved scope from now on$/);
  const whole = scopeFor({ slug: "scan-flows", saved, wholePage: true });
  assert.deepEqual([whole.routes, whole.flags], ["/scan", []]);
  assert.match(whole.line, /^--whole-page: scan-flows was explored within .*; this run explores the whole of \/scan without its narrowing flags, and that is its saved scope from now on$/);
  /* The same flags given again are no change. */
  assert.match(scopeFor({ slug: "scan-flows", saved, flags: saved.flags }).line, /^scan-flows is explored within its saved scope: /);
});

test("a canvas with no saved scope runs as the run names it, and says nothing", () => {
  assert.deepEqual(scopeFor({ slug: "x", saved: null, flags: ["--depth", "1"], routes: "/a" }), { routes: "/a", flags: ["--depth", "1"], line: null });
  assert.deepEqual(scopeFor({ slug: "x", saved: { routes: null, flags: [] } }), { routes: null, flags: [], line: null });
});

test("an interrupted run: a record still deciding whose process is gone is said; a live one, or a finished one, is not", () => {
  const canvasDir = scratch("interrupted");
  recordSnapRun(canvasDir, "killed", { ready: null, pid: 999_999 });
  recordSnapRun(canvasDir, "running", { ready: null, pid: process.pid });
  recordSnapRun(canvasDir, "done", { ready: false, line: "its capture failed (exit 1)" });
  const lines = interruptedRuns?.({ canvasDir, slugs: ["killed", "running", "done", "never"], isAlive: (pid) => pid === process.pid }) ?? [];
  assert.equal(lines.length, 1, lines.join("\n"));
  assert.match(lines[0], /^the last snap run of killed \(started \d{4}-\d\d-\d\dT[^)]+\) was interrupted before it ended, so the canvas was never checked: this run starts it again and checks it$/);
});

test("a Design System asked for again, every canvas with a verdict, redoes no page; anything else about the pages, or a first one, does", () => {
  const canvasDir = scratch("system-only");
  recordSnapRun(canvasDir, "a", { ready: true, line: "PASS" });
  recordSnapRun(canvasDir, "b", { ready: true, line: "PASS" });
  const base = { canvasDir, slugs: ["a", "b"], asked: true, firstSystem: false };
  assert.equal(systemOnly?.(base), true);
  assert.equal(systemOnly({ ...base, asked: false }), false, "not asked for");
  assert.equal(systemOnly({ ...base, firstSystem: true }), false, "a first Design System re-photographs every frame");
  assert.equal(systemOnly({ ...base, all: true }), false, "--all");
  assert.equal(systemOnly({ ...base, named: "a" }), false, "a canvas named");
  assert.equal(systemOnly({ ...base, routes: "/x" }), false, "routes named");
  assert.equal(systemOnly({ ...base, device: true }), false, "a device app");
  assert.equal(systemOnly({ ...base, slugs: ["a", "b", "never"] }), false, "a canvas with no finished run");
  recordSnapRun(canvasDir, "b", { ready: false, line: "its capture failed (exit 1)" });
  assert.equal(systemOnly(base), true, "a canvas whose last run was not ready keeps its verdict; the Design System does not need it");
  recordSnapRun(canvasDir, "b", { ready: null, pid: 999_999 });
  assert.equal(systemOnly(base), false, "a canvas whose last run was stopped before its verdict");
});

test("canvases are captured and checked several at a time, one at a time on a device, never more at once than there are", () => {
  assert.equal(CANVASES_AT_ONCE, 4);
  assert.equal(canvasesAtOnce?.({ count: 33 }), CANVASES_AT_ONCE);
  assert.equal(canvasesAtOnce({ count: 2 }), 2, "two canvases, two at once");
  assert.equal(canvasesAtOnce({ count: 0 }), 1, "no canvas: one turn, which does nothing");
  assert.equal(canvasesAtOnce({ count: 33, device: true }), 1, "a device shows one screen at a time");
});

test("in turns: every item once, never more at once than asked, the answers in the items' order however long each takes", async () => {
  let running = 0;
  let most = 0;
  const started = [];
  const answers = await inTurns?.([5, 1, 4, 2, 3, 1], 3, async (ms, index) => {
    started.push(index);
    running += 1;
    most = Math.max(most, running);
    await new Promise((done) => setTimeout(done, ms * 5));
    running -= 1;
    return ms * 10;
  });
  assert.deepEqual(answers, [50, 10, 40, 20, 30, 10]);
  assert.deepEqual(started, [0, 1, 2, 3, 4, 5], "started in the items' order");
  assert.equal(most, 3);
  assert.deepEqual(await inTurns([], 4, async () => 1), []);
});

test("the install is owed again only when the sets just written are the project's first: changed sets need nothing new", () => {
  assert.equal(installOwed?.({ before: false, after: true }), true, "a first set needs the specimen page");
  assert.equal(installOwed({ before: true, after: true }), false, "sets declared before: the check before them holds");
  assert.equal(installOwed({ before: false, after: false }), false, "no set written: nothing is owed");
  assert.equal(installOwed({ before: true, after: false }), false);
});

test("the closing count: frames by hand and by exploring, beside the last run's; the counts are kept in the run record", () => {
  const canvasDir = scratch("counts");
  recordSnapRun(canvasDir, "scan-flows", { ready: true, line: "PASS", frames: { hand: 30, explored: 0 } });
  assert.deepEqual(JSON.parse(readFileSync(snapRunFile(canvasDir, "scan-flows"), "utf8")).frames, { hand: 30, explored: 0 });
  const last = recordedCounts?.(canvasDir, ["scan-flows", "never"]) ?? new Map();
  assert.deepEqual([...last], [["scan-flows", { hand: 30, explored: 0 }]]);
  assert.equal(
    framesLine?.({ counts: new Map([["scan-flows", { hand: 30, explored: 30 }]]), last }),
    "frames: scan-flows has 30 declared by hand and 30 added by exploring (last run: 30 by hand and 0 by exploring)",
  );
  assert.equal(framesLine({ counts: new Map([["a", { hand: 0, explored: 4 }]]), last: new Map() }), "frames: a has 0 declared by hand and 4 added by exploring (no earlier run on record)");
  assert.equal(
    framesLine({ counts: new Map([["a", { hand: 1, explored: 4 }], ["b", { hand: 2, explored: 3 }]]), last: new Map([["a", { hand: 1, explored: 2 }]]) }),
    "frames: the 2 canvases have 3 declared by hand and 7 added by exploring (last run: 1 by hand and 2 by exploring, for 1 of them)",
  );
});

test("one cause: the canvas's reason is the cause, and the verdict says its check did not run because of it", () => {
  const cause = "stopped on one cause: 3 frame(s) of /scan failed at step 1 (waitFor Shutter) the same way and no frame of that page got past it";
  assert.deepEqual(canvasOutcome({ capture: { status: 5, output: "" }, check: null, cause }), { ready: false, line: cause });
  const verdict = snapVerdict({ results: [{ slug: "scan", capture: { status: 5, output: "" }, check: null, cause }] });
  assert.equal(verdict.ready, false);
  assert.match(verdict.line, /\(check: not run, the capture stopped on one cause\)$/);
});

test("no screen of the app: never ready though the Design System passed, the explorer's page and line named", () => {
  const output = [
    "design system: no part changed since its pictures",
    'FAIL /                            0 state(s), 0 press(es): step 1 (waitFor "Managing health is hard..." for up to 120s): no visible control named "Managing health is hard..." within 120s. Matches: 0 in the tree',
    "",
    "explored 0 page(s): 0 state(s), 0 press(es) in 163s",
  ].join("\n");
  const line = noScreenLine?.(output);
  assert.equal(line, 'the explorer photographed no screen of the app: /: step 1 (waitFor "Managing health is hard..." for up to 120s): no visible control named "Managing health is hard..." within 120s. Matches: 0 in the tree');
  const verdict = snapVerdict({ results: [], systemCheck: { status: 0, output: "52 part(s) checked\n\nPASS\n" }, noScreens: line });
  assert.equal(verdict.ready, false);
  assert.equal(verdict.line, `NOT READY: ${line} (check: design system: PASS)`);
  /* A page that showed nothing, and a run that names no page at all. */
  assert.equal(noScreenLine("off  /                            shows nothing\n\nexplored 0 page(s): 0 state(s), 0 press(es) in 94s"), "the explorer photographed no screen of the app: /: shows nothing");
  assert.match(noScreenLine("explored 0 page(s)"), /^the explorer photographed no screen of the app and named no page it tried/);
  /* Without it, the Design System alone is ready as before. */
  assert.equal(snapVerdict({ results: [], systemCheck: { status: 0, output: "PASS" } }).ready, true);
});

test("on a device the explorer waits its turn: after this run's Design System pictures and a background run of an earlier one, one line each", async () => {
  const said = [];
  let finish;
  const systemRun = new Promise((done) => (finish = done));
  let order = [];
  const turn = deviceExplorerTurn({ systemRun: systemRun.then((one) => (order.push("system"), one)), say: (line) => said.push(line), sleep: async () => {} });
  await new Promise((done) => setImmediate(done));
  assert.deepEqual(said, ["the explorer waits for the Design System's pictures to be in: they open the same app on the same device"]);
  finish({ status: 0, output: "" });
  assert.equal(await turn, null);
  order.push("explorer");
  assert.deepEqual(order, ["system", "explorer"]);

  /* Already in, and no background run: nothing said. */
  said.length = 0;
  assert.equal(await deviceExplorerTurn({ systemRun: Promise.resolve({ status: 0 }), say: (line) => said.push(line) }), null);
  assert.deepEqual(said, []);

  /* A background run that ends while waited for, and one that outlasts the wait. */
  let reads = 0;
  assert.equal(await deviceExplorerTurn({ systemRun: Promise.resolve({ status: 0 }), laterRunning: () => (reads += 1) < 4, say: (line) => said.push(line), sleep: async () => {} }), null);
  assert.match(said.at(-1), /^the explorer waits for the background run of an earlier Design System to end \(design-canvas\/rounds\/system-later\.log\)/);
  const stuck = await deviceExplorerTurn({ systemRun: Promise.resolve({ status: 0 }), laterRunning: () => true, sleep: async () => {}, waitMs: 10_000, gapMs: 2000 });
  assert.match(stuck, /^the background run of an earlier Design System is still going .*run snap again once it ends/);
  /* snap takes the turn on a device run only, right before its explorer step. */
  const source = readFileSync(path.join(TOOL, "snap.mjs"), "utf8");
  const turnAt = source.indexOf("if (!onlySystem && onDevice) {");
  assert.ok(turnAt !== -1 && source.indexOf("await deviceExplorerTurn({ systemRun", turnAt) > turnAt);
  assert.ok(source.indexOf("await deviceExplorerTurn({ systemRun", turnAt) < source.indexOf("const explore = onlySystem ?", turnAt));
});

test("the reuse line names the setting that asked for it", () => {
  const line = serverChoice({ plan: runPlan(null, {}), reuse: true, port: 3100, mode: "dev", reason: snap.CAPTURE_FROM_DEV }).line;
  assert.match(line, /^server: the server already answering at http:\/\/localhost:3100, because "captureFrom": "dev" in design-canvas\/settings\.json says so: nothing is built; it is a dev server/);
});

test("the start checks read the project's memory setting, as every other check does", () => {
  const source = readFileSync(path.join(TOOL, "snap-preflight.mjs"), "utf8");
  assert.match(source, /checkAppHealth\(\{ \.\.\.args, serverLimitGb: settings\?\.memory\?\.serverLimitGb \?\? null, baselineFile: baselineFileOf\(canvasDir\)/);
});

test("capture-run says a stop on one cause, and the round's summary carries the cause", () => {
  const run = readFileSync(path.join(TOOL, "capture-run.mjs"), "utf8");
  assert.match(run, /status === ONE_CAUSE_EXIT\) say\("the capture stopped on one cause, named in its last lines above/);
  const round = readFileSync(path.join(TOOL, "explore-round.mjs"), "utf8");
  assert.match(round, /startsWith\(CAUSE_PREFIX\) \|\| line\.trim\(\)\.startsWith\(DEV_ONLY_PREFIX\)/);
});

/* ------------------------------------------------------------------ the whole run, its tools stubbed */

/**
 * A tool that logs how it was called (`SNAP_STUB_LOG`) and does the least of its job. The explorer writes one frame of /scan
 * when it is given --start, and three (the whole page) when it is not; the capture stops on one cause when SNAP_STUB_CAUSE is set.
 */
const STUB = `#!/usr/bin/env node
import { appendFileSync, mkdirSync, realpathSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
export const snapRunFile = (canvasDir, slug) => path.join(canvasDir, "generated", \`\${slug}.snap.json\`);
const main = (() => { try { return realpathSync(process.argv[1]) === fileURLToPath(import.meta.url); } catch { return false; } })();
if (main) {
  const argv = process.argv.slice(2);
  const at = (name) => { const i = argv.indexOf(\`--\${name}\`); return i === -1 ? null : argv[i + 1]; };
  const tool = path.basename(process.argv[1]);
  appendFileSync(process.env.SNAP_STUB_LOG, JSON.stringify({ tool, argv }) + "\\n");
  if (tool === "explore.mjs" && process.env.SNAP_STUB_NOTHING) {
    console.log('FAIL /scan                        0 state(s), 0 press(es): step 1 (waitFor "Scanner ready" for up to 120s): no visible control named "Scanner ready" within 120s. Matches: 0 in the tree');
    console.log("\\nexplored 0 page(s): 0 state(s), 0 press(es) in 121s");
    const dir = path.join(at("project"), "design-canvas", "generated");
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, \`\${at("canvas")}.json\`), JSON.stringify({ generatedAt: new Date().toISOString(), appUrl: null, pages: [], kinds: [], flows: [] }));
  } else if (tool === "explore.mjs") {
    const ids = at("start") ? ["scan-bar"] : ["scan", "scan-settings", "scan-grid"];
    const out = { generatedAt: new Date().toISOString(), appUrl: at("url"), pages: ["/scan"], kinds: [{ id: "Scan", whatBelongs: "the page" }],
      flows: [{ id: "page-scan", title: "Scan", screens: ids.map((id) => ({ id, label: id, route: "/scan", kind: "Scan", stateKind: "page", steps: [] })), edges: [] }] };
    const dir = path.join(at("project"), "design-canvas", "generated");
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, \`\${at("canvas")}.json\`), JSON.stringify(out));
  }
  if (tool === "capture.mjs" && process.env.SNAP_STUB_CAUSE) {
    console.log("stopped on one cause: 3 frame(s) of /scan failed at step 1 (waitFor Shutter) the same way and no frame of that page got past it: no visible element matches Shutter. Fix that one cause, then run the capture again");
    console.log("works only in development: /scan gets past step 1 (waitFor Shutter) on your running app at http://localhost:1 but not on the production build this run photographs (http://localhost:2), so the page depends on something only development has");
    process.exit(5);
  }
  if (tool === "check-canvas.mjs") console.log("PASS");
  if (tool === "serve.mjs") console.log("http://localhost:4999/design-canvas");
}
`;

/** A Next dev server as the dev-server probe sees it: the HMR upgrade answered with 101, every page with 200. */
async function fakeDevServer() {
  const server = http.createServer((request, response) => response.writeHead(200, { "content-type": "text/html" }).end("<h1>Scan</h1>"));
  server.on("upgrade", (request, socket) => {
    socket.write("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n");
    setTimeout(() => socket.destroy(), 200);
  });
  await new Promise((done) => server.listen(0, done));
  servers.push(server);
  return server.address().port;
}

const runSnap = (tools, root, args, log, env = {}) =>
  new Promise((resolve) => {
    let output = "";
    const child = spawn(process.execPath, [path.join(tools, "snap.mjs"), ...args, "--project", root], {
      cwd: root,
      env: { ...process.env, SNAP_STUB_LOG: log, CANVAS_SWAP_RATE_MB: "100000", ...env },
      stdio: ["ignore", "pipe", "pipe"],
    });
    child.stdout.on("data", (chunk) => (output += chunk));
    child.stderr.on("data", (chunk) => (output += chunk));
    child.on("close", (status) => resolve({ status, output }));
  });

/** A Next app with a /scan page, a canvas folder whose settings name the fake dev server, and a skill whose heavy tools are stubs. */
async function project(name, { settings = {}, handFrames = 0 } = {}) {
  const dir = scratch(name);
  const tools = scratchSkill(dir, { installer: true });
  for (const one of ["explore.mjs", "capture.mjs", "check-canvas.mjs", "serve.mjs"]) writeFileSync(path.join(tools, one), STUB);
  writeFileSync(path.join(dir, "skill", "scripts", "check-install.mjs"), "process.exit(0);\n");
  const root = path.join(dir, "app");
  mkdirSync(path.join(root, "app", "scan"), { recursive: true });
  spawnSync("git", ["init", "-q"], { cwd: root });
  writeFileSync(path.join(root, "package.json"), JSON.stringify({ name: "scan-app", scripts: { dev: "next dev -p 3100" }, dependencies: { next: "15.1.0", react: "19.0.0" } }));
  writeFileSync(path.join(root, "next.config.mjs"), 'const nextConfig = {\n  distDir: process.env.CANVAS_BUILD_DIR || ".next", // design-canvas:local\n};\nexport default nextConfig;\n');
  writeFileSync(path.join(root, "app", "scan", "page.tsx"), "export default function Scan() { return <h1>Scan</h1>; }\n");
  const port = await fakeDevServer();
  const canvasDir = path.join(root, "design-canvas");
  mkdirSync(path.join(canvasDir, "project", "canvases"), { recursive: true });
  mkdirSync(path.join(canvasDir, "generated"), { recursive: true });
  /* The dev server is photographed, so nothing is built (`captureFrom`). */
  writeFileSync(path.join(canvasDir, "settings.json"), JSON.stringify({ appUrl: `http://localhost:${port}`, captureFrom: "dev", ...settings }));
  if (handFrames > 0) {
    /* A canvas made to review changes: frames written by hand after what the explorer reached, as a canvas file keeps them. */
    const screens = Array.from({ length: handFrames }, (_, at) => `{ id: "hand-${at + 1}", label: "Hand ${at + 1}", route: "/scan" }`).join(", ");
    writeFileSync(
      path.join(canvasDir, "project", "canvases", "scan-flows.ts"),
      `import type { CanvasDeclaration, CanvasFlow } from "../../core/types";\nimport explored from "../../generated/scan-flows.json";\n\n` +
        `export const ScanFlowsCanvas: CanvasDeclaration = {\n  title: "Scan flows",\n  note: "The scan flows under review",\n  viewport: { w: 1440, h: 900 },\n` +
        `  kinds: [...explored.kinds, { id: "Hand", whatBelongs: "frames written by hand" }],\n` +
        `  flows: [...(explored.flows as unknown as CanvasFlow[]), { id: "hand", title: "Hand", screens: [${screens}], edges: [] }],\n};\n`,
    );
    writeFileSync(
      path.join(canvasDir, "project", "flows.ts"),
      'import type { CanvasRegistry } from "../core/types";\nimport { ScanFlowsCanvas } from "./canvases/scan-flows";\n\nexport const CANVASES: CanvasRegistry = {\n  "scan-flows": ScanFlowsCanvas,\n};\n',
    );
    writeFileSync(path.join(canvasDir, "generated", "scan-flows.json"), JSON.stringify({ generatedAt: null, appUrl: null, pages: [], kinds: [], flows: [] }));
  } else writeFileSync(path.join(canvasDir, "project", "flows.ts"), 'import type { CanvasRegistry } from "../core/types";\n\nexport const CANVASES: CanvasRegistry = {\n};\n');
  const log = path.join(dir, "calls.jsonl");
  writeFileSync(log, "");
  const calls = () => readFileSync(log, "utf8").trim().split("\n").filter(Boolean).map((line) => JSON.parse(line));
  return { dir, tools, root, port, canvasDir, log, calls };
}

const valueOf = (argv, name) => (argv.includes(`--${name}`) ? argv[argv.indexOf(`--${name}`) + 1] : null);

test("captureFrom dev: the dev server at appUrl is photographed, nothing is built, and the first line names the setting", { timeout: 120_000 }, async () => {
  const { tools, root, log, calls, port } = await project("dev");
  const run = await runSnap(tools, root, ["--canvas", "scan", "--routes", "/scan", "--no-tablet", "--no-phone"], log);
  assert.equal(run.status, 0, run.output);
  assert.match(run.output, new RegExp(`\\] server: the server already answering at http://localhost:${port}, because "captureFrom": "dev" in design-canvas/settings\\.json says so: nothing is built; it is a dev server`));
  assert.doesNotMatch(run.output, /building into|starting it on :/);
  const explore = calls().find((one) => one.tool === "explore.mjs");
  assert.equal(valueOf(explore.argv, "url"), `http://localhost:${port}`);
  assert.equal(valueOf(explore.argv, "lanes"), "4");
});

test("the start checks: every blocker together, in the first seconds, before the install, the build or the explorer", { timeout: 120_000 }, async () => {
  const { tools, root, log, calls, canvasDir } = await project("start");
  /* A next config the install cannot add the build folder line to, and a hand-written answer that lacks a field its operation asks for. */
  writeFileSync(path.join(root, "next.config.mjs"), "export default withPlugins({});\n");
  mkdirSync(path.join(root, "src"), { recursive: true });
  writeFileSync(path.join(root, "src", "queries.graphql"), "query ScanResult { scan { code status } }\n");
  writeFileSync(
    path.join(canvasDir, "project", "canvases", "scan.ts"),
    'import type { CanvasDeclaration } from "../../core/types";\n\nexport const ScanCanvas: CanvasDeclaration = {\n  title: "Scan",\n  note: "The scan page",\n  viewport: { w: 1440, h: 900 },\n' +
      '  kinds: [{ id: "Scan", whatBelongs: "the page" }],\n  flows: [{ id: "scan", title: "Scan", screens: [{ id: "scan-found", label: "Found", route: "/scan", kind: "Scan", network: [{ answer: "ScanResult", data: { scan: { code: "A1" } } }] }], edges: [] }],\n};\n',
  );
  writeFileSync(
    path.join(canvasDir, "project", "flows.ts"),
    'import type { CanvasRegistry } from "../core/types";\nimport { ScanCanvas } from "./canvases/scan";\n\nexport const CANVASES: CanvasRegistry = {\n  scan: ScanCanvas,\n};\n',
  );
  const at = Date.now();
  const run = await runSnap(tools, root, ["--canvas", "scan", "--routes", "/scan"], log);
  const seconds = (Date.now() - at) / 1000;
  assert.equal(run.status, 2, run.output);
  assert.match(run.output, /snap: 2 thing\(s\) to fix before this run can start:/);
  assert.match(run.output, /- next\.config\.mjs does not read CANVAS_BUILD_DIR/);
  assert.match(run.output, /- .*ScanResult.*status/);
  assert.doesNotMatch(run.output, /checking the install|installing the canvas/);
  assert.deepEqual(calls(), [], "no tool ran");
  assert.ok(seconds < 30, `it took ${seconds} s`);
});

test("one cause: the check is skipped, the cause and the development line are said, and NOT READY is recorded with the cause", { timeout: 120_000 }, async () => {
  const { tools, root, log, calls, canvasDir } = await project("cause");
  const run = await runSnap(tools, root, ["--canvas", "scan", "--routes", "/scan", "--no-tablet", "--no-phone"], log, { SNAP_STUB_CAUSE: "1" });
  assert.equal(run.status, 1, run.output);
  assert.equal(calls().filter((one) => one.tool === "check-canvas.mjs").length, 0, "no check of a canvas stopped on one cause");
  assert.match(run.output, /\] no check of scan: its capture stopped on one cause, said in its last lines and at the end, so the canvas is NOT READY until that is fixed and snap runs again/);
  /* The cause and the development line lead the list of what needs judgment. */
  const listed = run.output.slice(run.output.indexOf("need judgment"));
  assert.match(listed, /^need judgment, the agent's part:\n {2}- stopped on one cause: 3 frame\(s\) of \/scan failed at step 1.*\n {2}- works only in development: \/scan gets past step 1/);
  assert.match(run.output.trim().split("\n").at(-1), /^NOT READY: .* \(check: not run, the capture stopped on one cause\)$/);
  const record = JSON.parse(readFileSync(snapRunFile(canvasDir, "scan"), "utf8"));
  assert.equal(record.ready, false);
  assert.match(record.line, /^stopped on one cause: 3 frame\(s\) of \/scan/);
});

test("an explorer that photographed no screen of the app: NOT READY, naming the page and the explorer's own failure line", { timeout: 120_000 }, async () => {
  const { tools, root, log, calls } = await project("nothing");
  const run = await runSnap(tools, root, ["--routes", "/scan", "--no-tablet", "--no-phone"], log, { SNAP_STUB_NOTHING: "1" });
  assert.equal(run.status, 1, run.output);
  assert.equal(calls().filter((one) => one.tool === "capture.mjs").length, 0, "nothing to capture");
  const last = run.output.trim().split("\n").at(-1);
  assert.equal(
    last,
    'NOT READY: the explorer photographed no screen of the app: /scan: step 1 (waitFor "Scanner ready" for up to 120s): no visible control named "Scanner ready" within 120s. Matches: 0 in the tree (check: not run)',
  );
  assert.doesNotMatch(run.output, /nothing needs judgment|READY FOR REVIEW/);
  assert.match(run.output.slice(run.output.indexOf("need judgment")), /^need judgment, the agent's part:\n {2}- the explorer photographed no screen of the app: \/scan: /);
});

test("an interrupted run is said at the next run's start, which ends it", { timeout: 120_000 }, async () => {
  const { tools, root, log, canvasDir } = await project("killed");
  mkdirSync(path.join(canvasDir, "generated"), { recursive: true });
  writeFileSync(path.join(canvasDir, "generated", "scan.json"), JSON.stringify({ generatedAt: null, appUrl: null, pages: ["/scan"], kinds: [], flows: [] }));
  writeFileSync(snapRunFile(canvasDir, "scan"), JSON.stringify({ at: "2026-11-17T09:00:00.000Z", ready: null, pid: 999_999, route: "/scan" }));
  const run = await runSnap(tools, root, ["--canvas", "scan", "--routes", "/scan", "--no-tablet", "--no-phone"], log);
  assert.equal(run.status, 0, run.output);
  assert.match(run.output, /\] the last snap run of scan \(started 2026-11-17T09:00:00\.000Z\) was interrupted before it ended, so the canvas was never checked: this run starts it again and checks it/);
  assert.equal(JSON.parse(readFileSync(snapRunFile(canvasDir, "scan"), "utf8")).ready, true);
});

test("a narrowed canvas keeps its scope: the next run without flags explores within it, says it, and counts its frames", { timeout: 180_000 }, async () => {
  const { tools, root, log, calls, canvasDir } = await project("narrow", { handFrames: 30 });
  const first = await runSnap(tools, root, ["--canvas", "scan-flows", "--routes", "/scan", "--no-tablet", "--no-phone", "--start", START, "--skip", "Settings,Grid"], log);
  assert.equal(first.status, 0, first.output);
  assert.deepEqual(savedScope(canvasDir, "scan-flows"), { routes: "/scan", flags: ["--start", START, "--skip", "Settings,Grid"] });
  const firstLines = first.output.trim().split("\n");
  assert.equal(firstLines.at(-2), "frames: scan-flows has 30 declared by hand and 1 added by exploring (no earlier run on record)");
  assert.match(firstLines.at(-1), /^READY FOR REVIEW/);

  writeFileSync(log, "");
  const second = await runSnap(tools, root, ["--canvas", "scan-flows", "--no-tablet", "--no-phone"], log);
  assert.equal(second.status, 0, second.output);
  assert.match(second.output, /\] scan-flows is explored within its saved scope: --routes \/scan --start '\[.*\]' --skip Settings,Grid \(explorer flags or --routes replace it; --whole-page explores the whole page\)/);
  const explore = calls().find((one) => one.tool === "explore.mjs");
  assert.equal(valueOf(explore.argv, "routes"), "/scan");
  assert.equal(valueOf(explore.argv, "start"), START);
  assert.equal(valueOf(explore.argv, "skip"), "Settings,Grid");
  assert.equal(second.output.trim().split("\n").at(-2), "frames: scan-flows has 30 declared by hand and 1 added by exploring (last run: 30 by hand and 1 by exploring)");

  /* Widened on purpose: the whole page, said, kept from then on, and the count shows the canvas grew. */
  writeFileSync(log, "");
  const wide = await runSnap(tools, root, ["--canvas", "scan-flows", "--whole-page", "--no-tablet", "--no-phone"], log);
  assert.equal(wide.status, 0, wide.output);
  assert.match(wide.output, /\] --whole-page: scan-flows was explored within --routes \/scan --start .*; this run explores the whole of \/scan without its narrowing flags, and that is its saved scope from now on/);
  const widened = calls().find((one) => one.tool === "explore.mjs");
  assert.equal(valueOf(widened.argv, "start"), null);
  assert.deepEqual(savedScope(canvasDir, "scan-flows"), { routes: "/scan", flags: [] });
  assert.equal(wide.output.trim().split("\n").at(-2), "frames: scan-flows has 30 declared by hand and 3 added by exploring (last run: 30 by hand and 1 by exploring)");
});

test("--whole-page with narrowing flags is refused before anything is done", { timeout: 60_000 }, async () => {
  const { tools, root, log, calls } = await project("both");
  const run = await runSnap(tools, root, ["--canvas", "scan", "--whole-page", "--depth", "1"], log);
  assert.equal(run.status, 2, run.output);
  assert.match(run.output, /snap: --whole-page explores the whole page without narrowing flags, and this run gives --depth: give one or the other/);
  assert.deepEqual(calls(), []);
});

test("a rerun settles first: the finished canvases are recorded and the run is marked under way before it installs or explores", () => {
  const source = readFileSync(path.join(TOOL, "snap.mjs"), "utf8");
  const settle = source.indexOf("await settleBeforeRun(");
  assert.ok(settle > 0, "snap settles the reviewer's page before it writes");
  assert.ok(settle < source.indexOf("startOfRun({"), "before the install");
  assert.ok(settle < source.indexOf("await step(exploring.label"), "before the explorer rewrites the screen list");
  assert.match(source.slice(settle, settle + 200), /process\.once\("exit", end\)/, "the mark is removed whenever the run ends");
});
