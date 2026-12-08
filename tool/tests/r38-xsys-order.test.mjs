/**
 * The Design System never delays a narrowed canvas run's link and never runs beside another capture. A whole snap, run against
 * a throwaway Next app whose heavy tools are stubs that log when they start and end:
 *
 *   - a run narrowed by --canvas and --routes on the dev server, the Design System already photographed: nothing of it is
 *     photographed before the canvas is served, and the background job that photographs it after the link overlaps no explorer
 *     or capture; the job writes its lock (rounds/system-rest.json, its pid) and ends by recording the Design System's pass
 *   - the same narrowed run with a first Design System built from the code (`--system-scope all`): the core is no longer
 *     photographed before the explorer; the whole Design System is photographed after the link, in the background
 *
 *   node --test tool/tests/r38-xsys-order.test.mjs
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { scratchSkill } from "./skill-tools.mjs";

const made = [];
const servers = [];
const jobs = [];
after(() => {
  for (const pid of jobs) {
    try {
      process.kill(-pid, "SIGKILL");
    } catch {
      /* Already ended. */
    }
  }
  for (const server of servers) server.close();
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

/**
 * A tool that logs each call with its start and end (`SNAP_STUB_LOG`) and does the least of its job. The Design System's capture
 * takes `SNAP_STUB_SYSTEM_MS`, the explorer and the capture a little less, so any overlap shows in the times.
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
  const start = Date.now();
  const canvasDir = path.join(at("project") ?? process.cwd(), "design-canvas");
  const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
  if (/^explore/.test(tool)) {
    await sleep(800);
    const ids = ["scan", "scan-settings"];
    const out = { generatedAt: new Date().toISOString(), appUrl: at("url"), pages: ["/scan"], kinds: [{ id: "Scan", whatBelongs: "the page" }],
      flows: [{ id: "page-scan", title: "Scan", screens: ids.map((id) => ({ id, label: id, route: "/scan", kind: "Scan", stateKind: "page", steps: [] })), edges: [] }] };
    mkdirSync(path.join(canvasDir, "generated"), { recursive: true });
    writeFileSync(path.join(canvasDir, "generated", \`\${at("canvas")}.json\`), JSON.stringify(out));
  }
  if (tool === "capture.mjs") {
    await sleep(800);
    const slug = at("canvas");
    const ids = ["scan", "scan-settings"];
    mkdirSync(path.join(canvasDir, "shots", slug), { recursive: true });
    writeFileSync(path.join(canvasDir, "shots", slug, "manifest.json"), JSON.stringify({ shots: ids.map((id) => ({ id, file: \`\${id}.png\` })) }));
    mkdirSync(path.join(canvasDir, "rounds", slug), { recursive: true });
    writeFileSync(path.join(canvasDir, "rounds", slug, "last-run.json"), JSON.stringify({ at: new Date().toISOString(), captured: ids, failed: [], why: {} }));
  }
  if (tool === "system-capture.mjs") {
    await sleep(Number(process.env.SNAP_STUB_SYSTEM_MS ?? 2500));
    mkdirSync(path.join(canvasDir, "shots", "_system"), { recursive: true });
    writeFileSync(path.join(canvasDir, "shots", "_system", "manifest.json"), JSON.stringify({ sets: [] }));
  }
  if (tool === "check-canvas.mjs") console.log("PASS");
  if (tool === "serve.mjs") console.log("http://localhost:4999/design-canvas");
  appendFileSync(process.env.SNAP_STUB_LOG, JSON.stringify({ tool, argv, start, end: Date.now(), pid: process.pid }) + "\\n");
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

/** A Next app with a /scan page on the fake dev server ("captureFrom": "dev"), a Design System plan of 120 parts, stub tools. */
async function project(name, { photographed }) {
  const dir = mkdtempSync(path.join(tmpdir(), `r38-xsys-${name}-`));
  made.push(dir);
  const tools = scratchSkill(dir, { installer: true });
  for (const one of ["explore.mjs", "capture.mjs", "serve.mjs", "system-capture.mjs"]) writeFileSync(path.join(tools, one), STUB);
  /* A module snap imports from keeps its real exports (it runs nothing when imported) and does the stub's job when run. */
  for (const one of ["check-canvas.mjs", "system-generate.mjs", "components.mjs", "pass-system.mjs"]) {
    const real = one.replace(/\.mjs$/, ".real.mjs");
    renameSync(path.join(tools, one), path.join(tools, real));
    writeFileSync(path.join(tools, one), STUB.replace("#!/usr/bin/env node\n", `#!/usr/bin/env node\nexport * from "./${real}";\n`));
  }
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
  writeFileSync(path.join(canvasDir, "settings.json"), JSON.stringify({ appUrl: `http://localhost:${port}`, captureFrom: "dev" }));
  writeFileSync(path.join(canvasDir, "project", "flows.ts"), 'import type { CanvasRegistry } from "../core/types";\n\nexport const CANVASES: CanvasRegistry = {\n};\n');
  /* 120 parts at the measured 1.43 s each is past the all-at-once limit: a first build takes the core-first route. */
  const sets = Array.from({ length: 120 }, (_, at) => ({ id: `part-${at}`, group: at < 60 ? "Buttons" : "Pages" }));
  writeFileSync(path.join(canvasDir, "generated", "system-plan.json"), JSON.stringify({ sets }));
  if (photographed) {
    mkdirSync(path.join(canvasDir, "shots", "_system"), { recursive: true });
    writeFileSync(path.join(canvasDir, "shots", "_system", "manifest.json"), JSON.stringify({ sets: [] }));
  }
  const log = path.join(dir, "calls.jsonl");
  writeFileSync(log, "");
  const calls = () => readFileSync(log, "utf8").trim().split("\n").filter(Boolean).map((line) => JSON.parse(line));
  return { dir, tools, root, canvasDir, log, calls };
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

const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
/** The background job's pid from its line, waited for until it ends. */
async function jobEnded(output, ms = 30_000) {
  const pid = Number((/in the background \(pid (\d+)/.exec(output) ?? [])[1]);
  if (!pid) return null;
  jobs.push(pid);
  for (const until = Date.now() + ms; alive(pid) && Date.now() < until; ) await new Promise((done) => setTimeout(done, 200));
  return pid;
}
const overlaps = (one, other) => one.start < other.end && other.start < one.end;
const sayAt = (output, pattern) => output.split("\n").findIndex((line) => pattern.test(line));

for (const [name, args, photographed] of [
  ["photographed before", ["--canvas", "scan", "--routes", "/scan", "--no-tablet", "--no-phone"], true],
  ["a first one from the code", ["--canvas", "scan", "--routes", "/scan", "--no-tablet", "--no-phone", "--system-scope", "all"], false],
]) {
  test(`narrowed on the dev server, the Design System ${name}: the link first, then the Design System alone`, { timeout: 180_000 }, async () => {
    const { tools, root, canvasDir, log, calls } = await project(name.replace(/\W+/g, "-"), { photographed });
    const run = await runSnap(tools, root, args, log);
    assert.equal(run.status, 0, run.output);
    const serve = calls().find((one) => one.tool === "serve.mjs");
    assert.ok(serve, run.output);
    const inRun = calls().filter((one) => one.tool === "system-capture.mjs");
    assert.deepEqual(inRun, [], `no Design System picture before the link:\n${run.output}`);
    const served = sayAt(run.output, /\] serving the canvas$/);
    const photographing = sayAt(run.output, /\] (writing and )?photographing the (Design System|other)/);
    assert.ok(served > -1 && photographing > served, `the link is served before any Design System photograph:\n${run.output}`);

    /* The job: its lock names it while it runs; it ends by recording the pass. */
    const lock = JSON.parse(readFileSync(path.join(canvasDir, "rounds", "system-rest.json"), "utf8"));
    assert.ok(lock.pid > 0, "the job's lock names its pid");
    assert.ok(Array.isArray(lock.steps) && lock.steps.length > 0, "and the steps that start it again");
    const pid = await jobEnded(run.output);
    assert.equal(pid, lock.pid);
    assert.equal(alive(pid), false, "the job ended");
    const all = calls();
    const system = all.filter((one) => one.tool === "system-capture.mjs");
    assert.equal(system.length, 1, JSON.stringify(all));
    assert.ok(system[0].start >= serve.end, "photographed after the canvas was served");
    for (const other of all.filter((one) => /^(explore|capture)/.test(one.tool))) assert.equal(overlaps(system[0], other), false, `${other.tool} ran beside the Design System`);
    const writes = all.filter((one) => one.tool === "system-generate.mjs" && !one.argv.includes("--parts-in-place"));
    assert.ok(writes.length === 1 && writes[0].start >= serve.end && writes[0].end <= system[0].start, "the sets are written after the link, before the pictures");
    assert.ok(all.some((one) => one.tool === "check-canvas.mjs" && one.argv.includes("design-system") && one.start >= system[0].end), "checked after the pictures");
    assert.ok(all.some((one) => one.tool === "pass-system.mjs" && one.start >= system[0].end), "the pass is recorded after the pictures");
    assert.ok(existsSync(path.join(canvasDir, "shots", "_system", "manifest.json")));
  });
}

test("a second narrowed run stops the first one's background job before it explores, and starts its own after its link", { timeout: 180_000 }, async () => {
  const { tools, root, canvasDir, log, calls } = await project("second", { photographed: true });
  const args = ["--canvas", "scan", "--routes", "/scan", "--no-tablet", "--no-phone"];
  const first = await runSnap(tools, root, args, log, { SNAP_STUB_SYSTEM_MS: "20000" });
  assert.equal(first.status, 0, first.output);
  const firstJob = JSON.parse(readFileSync(path.join(canvasDir, "rounds", "system-rest.json"), "utf8")).pid;
  jobs.push(firstJob);
  assert.ok(alive(firstJob), "the first job is photographing");
  const second = await runSnap(tools, root, args, log, { SNAP_STUB_SYSTEM_MS: "500" });
  assert.equal(second.status, 0, second.output);
  const stopped = sayAt(second.output, /background job is stopped while this run uses the app server/);
  const exploring = sayAt(second.output, /\] exploring/);
  assert.ok(stopped > -1 && stopped < exploring, `stopped before the explorer:\n${second.output}`);
  assert.equal(alive(firstJob), false);
  const pid = await jobEnded(second.output);
  assert.notEqual(pid, firstJob);
  const system = calls().filter((one) => one.tool === "system-capture.mjs");
  assert.equal(system.length, 1, "only the second job's pictures finished");
  for (const other of calls().filter((one) => /^(explore|capture)/.test(one.tool))) assert.equal(overlaps(system[0], other), false);
});
