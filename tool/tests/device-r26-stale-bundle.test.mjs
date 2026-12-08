/**
 * A bundler that does not watch files (Metro started with CI set) keeps serving the code it read when it started. When a canvas
 * file the app imports was written after that start (an install added an import of a new canvas file), the rn-probe driver says
 * so in one line with the restart before its first open, and never waits out the app's start timeout first.
 *
 * No simulator, Metro or canvas server: a stand-in `run` for lsof and ps, a stand-in channel and device.
 *
 *   node --test tool/tests/device-r26-stale-bundle.test.mjs
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { bundlerProcess, canvasImports, createProbeDriver, elapsedSeconds, servesProject, staleImportsWhy } from "../drivers/rn-probe.mjs";

const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

const NOW = Date.parse("2026-12-01T17:00:00");
const STARTED = NOW - 60 * 60_000;

/** A project whose in-app part imports a canvas file the install has just added. */
function project() {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "device-r26-stale-")));
  made.push(root);
  const write = (rel, text, at) => {
    const file = path.join(root, rel);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, text);
    utimesSync(file, at / 1000, at / 1000);
  };
  const before = STARTED - 10 * 60_000;
  write("package.json", JSON.stringify({ name: "shop", private: true }), before);
  write("design-canvas/project/canvas-native.tsx", 'import { PORT } from "../generated/canvas-server";\nimport { OPTIONS } from "../generated/explore";\nexport const X = [PORT, OPTIONS];\n', before);
  write("design-canvas/project/canvas-slot.tsx", 'import { X } from "./canvas-native";\nexport const Y = X;\n', before);
  write("design-canvas/project/states.ts", "export const pinCanvasState = () => null;\n", before);
  write("design-canvas/generated/canvas-server.ts", "export const PORT = 4125;\n", before);
  write("design-canvas/generated/explore.tsx", "export const OPTIONS = {};\n", before);
  /* Written after the bundler started, and never imported by the app: never a reason to restart. */
  write("design-canvas/project/flows.ts", "export const MAIN = {};\n", NOW - 60_000);
  return { root, write };
}

/** A stand-in for lsof and ps: answers by the command's first words. */
function stand(answers) {
  const asked = [];
  const run = async (file, args) => {
    asked.push([file, ...args].join(" "));
    const key = Object.keys(answers).find((one) => [file, ...args].join(" ").startsWith(one));
    return key ? { ok: true, stdout: answers[key] } : { ok: false, stdout: "" };
  };
  return { run, asked };
}

test("ps's elapsed time reads in every form it prints", () => {
  assert.equal(elapsedSeconds("05:07"), 307);
  assert.equal(elapsedSeconds(" 01:17:58\n"), 4678);
  assert.equal(elapsedSeconds("2-03:00:01"), 2 * 86400 + 3 * 3600 + 1);
  assert.equal(elapsedSeconds(""), null);
});

test("the bundler on a port: its folder, its start, and whether it watches files (CI set, or not)", async () => {
  const ci = stand({
    "lsof -nP -iTCP:8112": "59753\n",
    "ps -o etime=": "01:00:00\n",
    "ps -E": "node /p/node_modules/.bin/expo start --port 8112 PATH=/usr/bin CI=1 HOME=/Users/x\n",
    "lsof -a -p 59753": "p59753\nfcwd\nn/p\n",
  });
  assert.deepEqual(await bundlerProcess(8112, { run: ci.run, now: NOW }), { pid: 59753, cwd: "/p", startedAt: STARTED, watches: false, expo: true });

  const watching = stand({
    "lsof -nP -iTCP:8081": "7\n",
    "ps -o etime=": "10:00\n",
    "ps -E": "node /p/node_modules/.bin/react-native start PATH=/usr/bin\n",
    "lsof -a -p 7": "p7\nfcwd\nn/p\n",
  });
  const plain = await bundlerProcess(8081, { run: watching.run, now: NOW });
  assert.equal(plain.watches, true);
  assert.equal(plain.expo, false);

  assert.equal(await bundlerProcess(8112, { run: stand({}).run, now: NOW }), null, "nothing listens there");
});

test("the canvas files the app imports are the ones reached from its in-app part, nothing else of design-canvas/", () => {
  const { root } = project();
  assert.deepEqual(canvasImports(root), [
    "design-canvas/generated/canvas-server.ts",
    "design-canvas/generated/explore.tsx",
    "design-canvas/project/canvas-native.tsx",
    "design-canvas/project/canvas-slot.tsx",
    "design-canvas/project/states.ts",
  ]);
});

test("a new canvas file the app imports, written after a bundler that does not watch: one line with the restart", async () => {
  const { root, write } = project();
  const bundler = { pid: 1, cwd: root, startedAt: STARTED, watches: false, expo: true };
  const metro = { host: "127.0.0.1", port: 8112, local: true };
  assert.equal(await staleImportsWhy({ root, metro, bundler }), null, "only flows.ts changed, which the app does not import");

  /* The install adds an import of a new canvas file. */
  write("design-canvas/project/canvas-pins.ts", "export const PINS = [];\n", NOW - 120_000);
  write("design-canvas/project/canvas-native.tsx", 'import { PORT } from "../generated/canvas-server";\nimport { OPTIONS } from "../generated/explore";\nimport { PINS } from "./canvas-pins";\nexport const X = [PORT, OPTIONS, PINS];\n', NOW - 30_000);
  const line = await staleImportsWhy({ root, metro, bundler });
  const at = (ms) => new Date(ms).toTimeString().slice(0, 5);
  assert.equal(
    line,
    `the app's bundle is older than design-canvas/project/canvas-native.tsx (written ${at(NOW - 30_000)}): the bundler on port 8112 started at ${at(STARTED)} with CI set, so it does not watch files and still serves the code from before. Restart it: stop it and start it again in the app's folder (npx expo start --port 8112; without CI set it picks up later changes itself), then run this again`,
  );

  /* A bundler that watches files, one serving another folder, or one on another Mac: nothing to say. */
  assert.equal(await staleImportsWhy({ root, metro, bundler: { ...bundler, watches: true } }), null);
  assert.equal(await staleImportsWhy({ root, metro, bundler: { ...bundler, watches: null } }), null);
  assert.equal(await staleImportsWhy({ root, metro, bundler: { ...bundler, cwd: "/elsewhere" } }), null);
  assert.equal(await staleImportsWhy({ root, metro: { ...metro, local: false }, bundler }), null);
  assert.equal(servesProject(path.join(root, "apps", "phone"), root), true, "a bundler started in the app's folder inside the project");
});

/** A stand-in channel with no app connected, and a phone that records what it was asked to start. */
function quietLine() {
  const sent = [];
  return {
    sent,
    async send(command, params) {
      sent.push({ command, params });
      return { ok: true, reply: { ok: true } };
    },
    async waitForHello() {
      return { connected: false, hello: null, generation: 0 };
    },
  };
}
const phone = () => ({
  platform: "ios",
  label: "the iOS Simulator",
  id: "11111111-2222-3333-4444-555555555555",
  launched: [],
  async launch(appId, options = {}) {
    this.launched.push({ appId, ...options });
    return { ok: true };
  },
  async terminate() {
    return { ok: true };
  },
});

test("the driver refuses an open at once with that line, asks once per run, and never starts the app to wait on it", async () => {
  const line = quietLine();
  const device = phone();
  let asked = 0;
  const why = "the app's bundle is older than design-canvas/project/canvas-pins.ts (written 16:59): restart it";
  const driver = createProbeDriver({
    channel: line,
    device,
    settings: {},
    startServer: null,
    coldMs: 10 * 60_000,
    staleCheck: async () => {
      asked += 1;
      return why;
    },
  });
  const started = Date.now();
  const first = await driver.open({ address: "/orders" });
  const second = await driver.open({ address: "/orders", fresh: true });
  assert.deepEqual(first, { ok: false, why });
  assert.deepEqual(second, { ok: false, why });
  assert.equal(asked, 1);
  assert.deepEqual(device.launched, []);
  assert.deepEqual(line.sent, []);
  assert.ok(Date.now() - started < 2000, "no start timeout was waited out");
});

test("a current bundle opens as before", async () => {
  const line = {
    ...quietLine(),
    async waitForHello() {
      return { connected: true, hello: { type: "hello", app: "design-canvas", platform: "ios" }, generation: 1 };
    },
  };
  const driver = createProbeDriver({ channel: line, device: phone(), settings: {}, startServer: null, staleCheck: async () => null });
  const opened = await driver.open({ address: "/orders" });
  assert.equal(opened.ok, true);
});
