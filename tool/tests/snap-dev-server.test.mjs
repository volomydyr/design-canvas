/**
 * Which server snap photographs, said in one line at its start, and a first canvas against the dev server that is already
 * running, without a build (`--reuse --port <the dev server's port>`), for a page that works only there (an env flag a production
 * build ignores). It proves:
 *
 *   - the line: a production build of its own (and how to use the dev server instead), the server `--reuse` names, the
 *     reviewer's app for a stack with no production server, or the device
 *   - a dev server carries fewer lanes: the explorer and the capture open `DEV_SERVER_LANES` pages at a time there, the number
 *     snap's own check already opens the reviewer's dev server with, and the capture warms its routes as it does on a dev server
 *   - the whole run, its tools stubbed (no browser, no build): on a fake Next dev server, the line comes before the install
 *     check, nothing is built, the explorer and the capture get the dev lanes, the explorer gets the narrowing flags, and a second
 *     run of the same pages, given none, explores with the same flags
 *
 *   node --test tool/tests/snap-dev-server.test.mjs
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
import { TOOL, scratchSkill } from "./skill-tools.mjs";

const { BUILD_LANES, DEV_SERVER_LANES, runPlan, serverChoice } = snap;
const made = [];
const servers = [];
after(async () => {
  for (const server of servers) await new Promise((done) => server.close(done));
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
const scratch = (name) => {
  const dir = mkdtempSync(path.join(tmpdir(), `snap-dev-${name}-`));
  made.push(dir);
  return dir;
};

const nextPlan = runPlan(null, {});
const noServerPlan = { ...nextPlan, production: null };

test("the server line: a build of its own by default, saying how to use the dev server instead", () => {
  const built = serverChoice({ plan: nextPlan, appUrl: "http://localhost:3100" });
  assert.equal(built.source, "build");
  assert.equal(built.lanes, BUILD_LANES);
  assert.equal(built.dev, false);
  assert.match(
    built.line,
    /^server: a production build this run makes and serves on its own port \(:3055, or the next free one above it\), not the reviewer's app at http:\/\/localhost:3100, which stays theirs; for a page that works only on the dev server \(an env flag a build ignores\), write "captureFrom": "dev" in design-canvas\/settings\.json, or run once with --reuse --port <the dev server's port>: nothing is built$/,
  );
  assert.match(serverChoice({ plan: nextPlan, port: "4000" }).line, /on its own port \(:4000, or the next free one above it\)/);
});

test("the server line: --reuse names the server already answering, and a dev server there drops the lanes", () => {
  const reused = serverChoice({ plan: nextPlan, reuse: true, port: "3100" });
  assert.equal(reused.source, "reuse");
  assert.equal(reused.base, "http://localhost:3100");
  const dev = serverChoice({ plan: nextPlan, reuse: true, port: "3100", mode: "dev" });
  assert.equal(dev.dev, true);
  assert.equal(dev.lanes, DEV_SERVER_LANES);
  assert.match(dev.line, /^server: the server already answering at http:\/\/localhost:3100, because --reuse says so: nothing is built; it is a dev server, so the explorer and the capture open 4 pages at a time, not 8$/);
  const production = serverChoice({ plan: nextPlan, reuse: true, mode: "production" });
  assert.equal(production.base, "http://localhost:3055");
  assert.equal(production.lanes, BUILD_LANES);
  assert.match(production.line, /^server: the server already answering at http:\/\/localhost:3055, because --reuse says so: nothing is built$/);
});

test("the server line: a stack with no production server photographs the reviewer's app, and a device its device", () => {
  const app = serverChoice({ plan: noServerPlan, appUrl: "http://localhost:5173/", mode: "dev" });
  assert.equal(app.source, "app");
  assert.equal(app.base, "http://localhost:5173");
  assert.equal(app.lanes, DEV_SERVER_LANES);
  assert.match(app.line, /^server: the reviewer's app at http:\/\/localhost:5173, because this app's stack has no production server of its own: nothing is built; it is a dev server/);
  assert.equal(serverChoice({ plan: noServerPlan, appUrl: "http://localhost:8000", mode: "unknown" }).lanes, BUILD_LANES);
  assert.match(serverChoice({ plan: noServerPlan, appUrl: null }).line, /the reviewer's app at the address design-canvas\/settings\.json names \("appUrl"\)/);
  const device = serverChoice({ plan: { kind: "device", explorer: "explore-device.mjs" } });
  assert.equal(device.source, "device");
  assert.equal(device.base, null);
  assert.match(device.line, /^server: none: the app is photographed on its device, as design-canvas\/settings\.json names it$/);
});

test("the dev server's lanes are the ones snap's check already opens the reviewer's dev server with", () => {
  assert.equal(DEV_SERVER_LANES, 4);
  assert.equal(BUILD_LANES, 8);
  const source = readFileSync(path.join(TOOL, "snap.mjs"), "utf8");
  assert.match(source, /const checkLanes = servedAsIs \? 16 : DEV_SERVER_LANES;/);
});

/* ------------------------------------------------------------------ the whole run, its tools stubbed */

/** A tool that logs how it was called (`SNAP_STUB_LOG`) and does the least of its job: no browser, no build. */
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
  if (tool === "explore.mjs") {
    const steps = [...(at("ready") ? [{ waitFor: at("ready"), seconds: 120 }] : []), ...JSON.parse(at("start") ?? "[]")];
    const out = { generatedAt: new Date().toISOString(), appUrl: at("url"), pages: ["/camera"], kinds: [{ id: "Camera", whatBelongs: "the page" }],
      flows: [{ id: "page-camera", title: "Camera", screens: [{ id: "camera-drawer", label: "Camera", route: "/camera", kind: "Camera", stateKind: "page", steps }], edges: [] }] };
    const dir = path.join(at("project"), "design-canvas", "generated");
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, \`\${at("canvas")}.json\`), JSON.stringify(out));
  }
  if (tool === "check-canvas.mjs") console.log("PASS");
  if (tool === "serve.mjs") console.log("http://localhost:4999/design-canvas");
}
`;

/** A Next dev server as the dev-server probe sees it: the HMR upgrade answered with 101, every page with 200. */
async function fakeDevServer() {
  const server = http.createServer((request, response) => response.writeHead(200, { "content-type": "text/html" }).end("<h1>Camera</h1>"));
  server.on("upgrade", (request, socket) => {
    socket.write("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n");
    setTimeout(() => socket.destroy(), 200);
  });
  await new Promise((done) => server.listen(0, done));
  servers.push(server);
  return server.address().port;
}

const runSnap = (tools, root, args, log) =>
  new Promise((resolve) => {
    let output = "";
    const child = spawn(process.execPath, [path.join(tools, "snap.mjs"), ...args, "--project", root], {
      cwd: root,
      env: { ...process.env, SNAP_STUB_LOG: log, CANVAS_SWAP_RATE_MB: "100000" },
      stdio: ["ignore", "pipe", "pipe"],
    });
    child.stdout.on("data", (chunk) => (output += chunk));
    child.stderr.on("data", (chunk) => (output += chunk));
    child.on("close", (status) => resolve({ status, output }));
  });

test("a first canvas against the running dev server: no build, the dev lanes, the narrowing flags, and the same flags on a later run", { timeout: 120_000 }, async () => {
  const dir = scratch("run");
  const tools = scratchSkill(dir, { installer: true });
  for (const name of ["explore.mjs", "capture.mjs", "check-canvas.mjs", "serve.mjs"]) writeFileSync(path.join(tools, name), STUB);
  writeFileSync(path.join(dir, "skill", "scripts", "check-install.mjs"), "process.exit(0);\n");

  const root = path.join(dir, "app");
  mkdirSync(path.join(root, "app", "camera"), { recursive: true });
  spawnSync("git", ["init", "-q"], { cwd: root });
  writeFileSync(path.join(root, "package.json"), JSON.stringify({ name: "camera-app", scripts: { dev: "next dev -p 3100" }, dependencies: { next: "14.2.0", react: "18.3.1" } }));
  writeFileSync(path.join(root, "app", "camera", "page.tsx"), "export default function Camera() { return <h1>Camera</h1>; }\n");
  const port = await fakeDevServer();
  const canvasDir = path.join(root, "design-canvas");
  mkdirSync(path.join(canvasDir, "project"), { recursive: true });
  writeFileSync(path.join(canvasDir, "settings.json"), JSON.stringify({ appUrl: `http://localhost:${port}` }));
  writeFileSync(path.join(canvasDir, "project", "flows.ts"), 'import type { CanvasRegistry } from "../core/types";\n\nexport const CANVASES: CanvasRegistry = {\n};\n');

  const log = path.join(dir, "calls.jsonl");
  const calls = () => readFileSync(log, "utf8").trim().split("\n").map((line) => JSON.parse(line));
  const valueOf = (argv, name) => argv[argv.indexOf(`--${name}`) + 1];
  const start = '[{"waitFor":"Later","seconds":60},{"click":"Later"}]';
  const first = await runSnap(tools, root, ["--reuse", "--port", String(port), "--canvas", "camera-workflows", "--routes", "/camera", "--no-tablet", "--no-phone", "--start", start, "--ready", "css=.shutter", "--depth", "1"], log);
  assert.equal(first.status, 0, first.output);
  const lines = first.output.split("\n");
  const serverAt = lines.findIndex((line) => /\] server: the server already answering at http:\/\/localhost:\d+, because --reuse says so: nothing is built; it is a dev server, so the explorer and the capture open 4 pages at a time, not 8$/.test(line));
  assert.ok(serverAt >= 0, `the server line:\n${first.output}`);
  assert.ok(serverAt < lines.findIndex((line) => /checking the install/.test(line)), "said before anything else is done");
  assert.doesNotMatch(first.output, /building into|starting it on :/, "nothing is built or started");
  assert.match(first.output, /READY FOR REVIEW/);

  const explored = calls().filter((one) => one.tool === "explore.mjs");
  assert.equal(explored.length, 1);
  assert.equal(valueOf(explored[0].argv, "lanes"), "4", "the explorer opens the dev lanes");
  assert.equal(valueOf(explored[0].argv, "url"), `http://localhost:${port}`);
  assert.equal(valueOf(explored[0].argv, "start"), start);
  assert.equal(valueOf(explored[0].argv, "ready"), "css=.shutter");
  assert.equal(valueOf(explored[0].argv, "depth"), "1");
  const captured = calls().filter((one) => one.tool === "capture.mjs");
  assert.equal(captured.length, 1);
  assert.equal(valueOf(captured[0].argv, "lanes"), "4", "the capture opens the dev lanes");
  assert.ok(!captured[0].argv.includes("--no-warm"), "the capture warms the dev server's routes");
  const record = JSON.parse(readFileSync(path.join(canvasDir, "generated", "camera-workflows.snap.json"), "utf8"));
  assert.equal(record.ready, true);
  assert.deepEqual(record.explorer, { flags: ["--start", start, "--ready", "css=.shutter", "--depth", "1"], routes: "/camera" });

  /* The check's own command for the canvas, with no explorer flag: the canvas's saved scope again, said in one line. */
  writeFileSync(log, "");
  const second = await runSnap(tools, root, ["--reuse", "--port", String(port), "--canvas", "camera-workflows", "--routes", "/camera", "--no-tablet", "--no-phone"], log);
  assert.equal(second.status, 0, second.output);
  assert.match(second.output, /camera-workflows is explored within its saved scope: --routes \/camera --start .* --ready css=\.shutter --depth 1 \(/);
  const again = calls().find((one) => one.tool === "explore.mjs");
  assert.equal(valueOf(again.argv, "start"), start);
  assert.equal(valueOf(again.argv, "depth"), "1");
  const kept = JSON.parse(readFileSync(path.join(canvasDir, "generated", "camera-workflows.snap.json"), "utf8"));
  assert.deepEqual(kept.explorer.flags, ["--start", start, "--ready", "css=.shutter", "--depth", "1"], "still remembered for the run after");
});
