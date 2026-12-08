/**
 * snap's reruns, run whole against a throwaway project whose heavy tools are stubs:
 *
 *   - a Next app's run that asks for no Design System writes, photographs and says nothing of it
 *   - a scope said at a run's start survives that run being stopped before its explorer wrote anything: the next run without
 *     flags explores within it
 *   - a plain run after one that ended NOT READY only on failed frames retakes those frames and checks again, without exploring
 *   - on a device: a rerun with nothing changed under the explored pages takes the last exploration as it is; a changed page file
 *     explores again
 *   - on a device: --redesign with no original build reachable declares the canvas without redesign: true, in one line
 *
 *   node --test tool/tests/snap-r26-runs.test.mjs
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { savedScope } from "../snap.mjs";
import { snapRunFile } from "../check-canvas.mjs";
import { scratchSkill, TOOL } from "./skill-tools.mjs";

const made = [];
const servers = [];
after(() => {
  for (const server of servers) server.close();
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
const scratch = (name) => {
  const dir = mkdtempSync(path.join(tmpdir(), `snap-r26-runs-${name}-`));
  made.push(dir);
  return dir;
};

/**
 * A tool that logs how it was called (`SNAP_STUB_LOG`) and does the least of its job. An explorer writes three frames of /scan,
 * or stops at once with `SNAP_STUB_EXPLORE_DIE`; a capture writes its pictures' manifest and its failed frames
 * (`SNAP_STUB_FAIL`, one id), and a check fails on that frame alone while it is set.
 */
const STUB = `#!/usr/bin/env node
import { appendFileSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
export const snapRunFile = (canvasDir, slug) => path.join(canvasDir, "generated", \`\${slug}.snap.json\`);
const main = (() => { try { return realpathSync(process.argv[1]) === fileURLToPath(import.meta.url); } catch { return false; } })();
if (main) {
  const argv = process.argv.slice(2);
  const at = (name) => { const i = argv.indexOf(\`--\${name}\`); return i === -1 ? null : argv[i + 1]; };
  const tool = path.basename(process.argv[1]);
  appendFileSync(process.env.SNAP_STUB_LOG, JSON.stringify({ tool, argv }) + "\\n");
  const canvasDir = path.join(at("project"), "design-canvas");
  if (/^explore/.test(tool)) {
    if (process.env.SNAP_STUB_EXPLORE_DIE) process.exit(1);
    const ids = ["scan", "scan-settings", "scan-grid"];
    const out = { generatedAt: new Date().toISOString(), appUrl: at("url"), pages: ["/scan"], kinds: [{ id: "Scan", whatBelongs: "the page" }],
      flows: [{ id: "page-scan", title: "Scan", screens: ids.map((id) => ({ id, label: id, route: "/scan", kind: "Scan", stateKind: "page", steps: [] })), edges: [] }] };
    mkdirSync(path.join(canvasDir, "generated"), { recursive: true });
    writeFileSync(path.join(canvasDir, "generated", \`\${at("canvas")}.json\`), JSON.stringify(out));
  }
  if (/^capture/.test(tool)) {
    const slug = at("canvas");
    const fail = process.env.SNAP_STUB_FAIL ?? null;
    const ids = ["scan", "scan-settings", "scan-grid"];
    mkdirSync(path.join(canvasDir, "shots", slug), { recursive: true });
    writeFileSync(path.join(canvasDir, "shots", slug, "manifest.json"), JSON.stringify({ shots: ids.filter((id) => id !== fail).map((id) => ({ id, file: \`\${id}.png\` })) }));
    mkdirSync(path.join(canvasDir, "rounds", slug), { recursive: true });
    writeFileSync(path.join(canvasDir, "rounds", slug, "last-run.json"), JSON.stringify({ at: new Date().toISOString(), captured: ids.filter((id) => id !== fail), failed: fail ? [fail] : [], why: {} }));
    if (fail) process.exit(1);
  }
  if (tool === "check-canvas.mjs") {
    if (process.env.SNAP_STUB_FAIL) {
      console.log(\`1 FAILURE(S):\\n  - \${process.env.SNAP_STUB_FAIL}: the frame failed in the capture\\nFAIL (1): failed frame 1\`);
      process.exit(1);
    }
    console.log("PASS");
  }
  if (tool === "serve.mjs") console.log("http://localhost:4999/design-canvas");
}
`;

/** A phone app as snap's plan reads it, for the runs that set `SNAP_STUB_DEVICE`: its explorer and capture are the device's. */
const DEVICE_ADAPTER = `
export async function adapterFor(root, options) {
  if (process.env.SNAP_STUB_DEVICE)
    return { id: "ios", file: "ios.mjs", platform: "ios", why: "a stand-in phone app", capabilities: { system: false },
      routeFiles: () => [{ route: "/scan", file: "app/scan/page.tsx", dynamic: false }] };
  return realAdapterFor(root, options);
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
async function project(name) {
  const dir = scratch(name);
  const tools = scratchSkill(dir, { installer: true });
  for (const one of ["explore.mjs", "explore-device.mjs", "capture.mjs", "capture-device.mjs", "check-canvas.mjs", "serve.mjs"]) writeFileSync(path.join(tools, one), STUB);
  /* The phone's turn reads whether an earlier run's background Design System is still going (ios/later.mjs). */
  cpSync(path.join(TOOL, "ios"), path.join(tools, "ios"), { recursive: true });
  const registry = path.join(tools, "platforms", "index.mjs");
  writeFileSync(registry, readFileSync(registry, "utf8").replace("export async function adapterFor(", "async function realAdapterFor(") + DEVICE_ADAPTER);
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
  const log = path.join(dir, "calls.jsonl");
  writeFileSync(log, "");
  const calls = () => readFileSync(log, "utf8").trim().split("\n").filter(Boolean).map((line) => JSON.parse(line));
  return { dir, tools, root, canvasDir, log, calls };
}

const valueOf = (argv, name) => (argv.includes(`--${name}`) ? argv[argv.indexOf(`--${name}`) + 1] : null);
const lastLine = (run) => run.output.trim().split("\n").at(-1);

test("a Next app's run that asks for no Design System writes, photographs and says nothing of it", { timeout: 120_000 }, async () => {
  const { tools, root, log, canvasDir } = await project("system");
  const run = await runSnap(tools, root, ["--canvas", "scan", "--routes", "/scan", "--no-tablet", "--no-phone"], log);
  assert.equal(run.status, 0, run.output);
  assert.doesNotMatch(run.output, /Design System/, "no step of it and no line about it");
  assert.equal(existsSync(path.join(canvasDir, "generated", "system-plan.json")), false);
  assert.equal(existsSync(path.join(canvasDir, "shots", "_system")), false);
  assert.match(lastLine(run), /^READY FOR REVIEW/);
});

test("a scope said at the start survives a run stopped before its explorer wrote anything; the next run explores within it", { timeout: 180_000 }, async () => {
  const { tools, root, log, calls, canvasDir } = await project("scope");
  const first = await runSnap(tools, root, ["--canvas", "scan", "--routes", "/scan", "--no-tablet", "--no-phone"], log);
  assert.equal(first.status, 0, first.output);
  assert.deepEqual(savedScope(canvasDir, "scan"), { routes: "/scan", flags: [] });

  /* New flags, and the run is stopped before its explorer finished. */
  writeFileSync(log, "");
  const stopped = await runSnap(tools, root, ["--canvas", "scan", "--skip", "Settings,Grid", "--no-tablet", "--no-phone"], log, { SNAP_STUB_EXPLORE_DIE: "1" });
  assert.notEqual(stopped.status, 0, stopped.output);
  assert.match(stopped.output, /\] scan was explored within --routes \/scan; this run's explorer flags replace that, and --routes \/scan --skip Settings,Grid is its saved scope from now on/);
  assert.deepEqual(savedScope(canvasDir, "scan"), { routes: "/scan", flags: ["--skip", "Settings,Grid"] }, "kept when it was said");

  writeFileSync(log, "");
  const next = await runSnap(tools, root, ["--canvas", "scan", "--no-tablet", "--no-phone"], log);
  assert.equal(next.status, 0, next.output);
  assert.match(next.output, /\] scan is explored within its saved scope: --routes \/scan --skip Settings,Grid/);
  const explore = calls().find((one) => one.tool === "explore.mjs");
  assert.equal(valueOf(explore.argv, "skip"), "Settings,Grid");
  assert.deepEqual(savedScope(canvasDir, "scan"), { routes: "/scan", flags: ["--skip", "Settings,Grid"] });
  assert.equal(existsSync(path.join(canvasDir, "generated", "scan.scope.json")), false, "the output holds it once the run ends");
});

test("a plain run after one that ended NOT READY only on a failed frame retakes that frame and checks again, without exploring", { timeout: 180_000 }, async () => {
  const { tools, root, log, calls, canvasDir } = await project("retake");
  const first = await runSnap(tools, root, ["--canvas", "scan", "--routes", "/scan", "--no-tablet", "--no-phone"], log, { SNAP_STUB_FAIL: "scan-grid" });
  assert.equal(first.status, 1, first.output);
  assert.match(lastLine(first), /^NOT READY: .*\(check: FAIL \(1\): failed frame 1\)$/);
  const record = JSON.parse(readFileSync(snapRunFile(canvasDir, "scan"), "utf8"));
  assert.equal(record.check, "FAIL (1): failed frame 1");

  writeFileSync(log, "");
  const retake = await runSnap(tools, root, ["--canvas", "scan", "--no-tablet", "--no-phone"], log);
  assert.equal(retake.status, 0, retake.output);
  assert.match(retake.output, /\] the last run ended NOT READY only on 1 failed frame\(s\) \(scan: scan-grid\): this run retakes exactly those, with any frame changed since its picture, and checks again, without exploring \(--all runs everything\)/);
  assert.equal(calls().filter((one) => one.tool === "explore.mjs").length, 0, "nothing explored");
  const capture = calls().find((one) => one.tool === "capture.mjs");
  assert.equal(valueOf(capture.argv, "only")?.split(",")[0], "scan-grid", "the failed frame first");
  assert.equal(capture.argv.includes("--all"), false);
  assert.match(lastLine(retake), /^READY FOR REVIEW/);
  const after = JSON.parse(readFileSync(snapRunFile(canvasDir, "scan"), "utf8"));
  assert.equal(after.ready, true);
  assert.equal(after.route, "/scan", "the canvas keeps how its last run explored it");

  /* Ready now: the next plain run is a whole one again. */
  writeFileSync(log, "");
  const whole = await runSnap(tools, root, ["--canvas", "scan", "--no-tablet", "--no-phone"], log);
  assert.equal(whole.status, 0, whole.output);
  assert.doesNotMatch(whole.output, /retakes exactly those/);
  assert.equal(calls().filter((one) => one.tool === "explore.mjs").length, 1);
});

test("on a device: nothing changed under the explored pages takes the last exploration as it is; a changed page explores again", { timeout: 240_000 }, async () => {
  const { tools, root, log, calls, canvasDir } = await project("device");
  const device = { SNAP_STUB_DEVICE: "1" };
  const first = await runSnap(tools, root, ["--canvas", "scan", "--routes", "/scan"], log, device);
  assert.equal(first.status, 0, first.output);
  assert.equal(calls().filter((one) => one.tool === "explore-device.mjs").length, 1, first.output);

  writeFileSync(log, "");
  const again = await runSnap(tools, root, ["--canvas", "scan"], log, device);
  assert.equal(again.status, 0, again.output);
  assert.match(again.output, /\] nothing changed under the 1 page\(s\) explored at .*: that exploration is used again, not repeated \(--all explores again\)/);
  assert.equal(calls().filter((one) => one.tool === "explore-device.mjs").length, 0, "not explored again");
  assert.match(lastLine(again), /^READY FOR REVIEW/);
  assert.ok(JSON.parse(readFileSync(path.join(canvasDir, "generated", "scan.json"), "utf8")).flows.length > 0, "the canvas still reads its explored frames");

  writeFileSync(path.join(root, "app", "scan", "page.tsx"), "export default function Scan() { return <h1>Scan again</h1>; }\n");
  writeFileSync(log, "");
  const changed = await runSnap(tools, root, ["--canvas", "scan"], log, device);
  assert.equal(changed.status, 0, changed.output);
  assert.doesNotMatch(changed.output, /that exploration is used again/);
  assert.equal(calls().filter((one) => one.tool === "explore-device.mjs").length, 1, "the changed page is explored again");

  writeFileSync(log, "");
  const all = await runSnap(tools, root, ["--canvas", "scan", "--all"], log, device);
  assert.equal(all.status, 0, all.output);
  assert.equal(calls().filter((one) => one.tool === "explore-device.mjs").length, 1, "--all explores again");
});

test("on a device: --redesign with no original build reachable leaves the originals off, in one line, and the canvas declares none", { timeout: 120_000 }, async () => {
  const { tools, root, log, canvasDir } = await project("redesign");
  const run = await runSnap(tools, root, ["--canvas", "scan", "--routes", "/scan", "--redesign"], log, { SNAP_STUB_DEVICE: "1" });
  assert.equal(run.status, 0, run.output);
  const lines = run.output.split("\n").filter((line) => /--redesign:/.test(line));
  assert.equal(lines.length, 1, run.output);
  assert.match(lines[0], /\] --redesign: no original build of this phone app is reachable \(design-canvas\/settings\.json "apps" names none\), so the originals are left off: each frame keeps Add Original, and the check does not ask for them$/);
  assert.doesNotMatch(readFileSync(path.join(canvasDir, "project", "canvases", "scan.ts"), "utf8"), /redesign: true/);
  assert.match(lastLine(run), /^READY FOR REVIEW/);
});

test("on the web, --redesign still declares redesign: true", { timeout: 120_000 }, async () => {
  const { tools, root, log, canvasDir } = await project("redesign-web");
  const run = await runSnap(tools, root, ["--canvas", "scan", "--routes", "/scan", "--redesign", "--no-tablet", "--no-phone"], log);
  assert.equal(run.status, 0, run.output);
  assert.doesNotMatch(run.output, /--redesign: no original build/);
  assert.match(readFileSync(path.join(canvasDir, "project", "canvases", "scan.ts"), "utf8"), /redesign: true/);
});
