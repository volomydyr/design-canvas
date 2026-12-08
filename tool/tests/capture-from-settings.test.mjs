/**
 * Where a capture is taken from and how the canvas's build is made, as the project's settings say (tool/project-settings.mjs,
 * tool/production-app.mjs): `captureFrom` picks the running dev server over a build, `buildEnv` adds variables to the build and
 * the server it starts, and a build that runs out of memory is built once more with a larger heap, saying which setting makes it
 * the start.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { after, test } from "node:test";

import { machineHeapMb, productionApp, retryHeapMb } from "../production-app.mjs";
import { buildOptions, captureServer, readSettingsSafe } from "../project-settings.mjs";

const TOOL_DIR = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const GB = 1024 ** 3;
const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

/** The settings a project with this settings.json reads, or the one line that refuses it. */
function settingsOf(raw) {
  const root = mkdtempSync(path.join(tmpdir(), "capture-from-"));
  made.push(root);
  mkdirSync(path.join(root, "design-canvas"));
  writeFileSync(path.join(root, "design-canvas", "settings.json"), JSON.stringify(raw));
  return readSettingsSafe(path.join(root, "design-canvas"));
}
const refusal = (raw) => settingsOf(raw).error ?? "";

/* ------------------------------------------------------------------ the settings */

test("captureFrom, buildEnv and memory are read, and a file without them reads as before", () => {
  const { settings, error } = settingsOf({ appUrl: "http://localhost:3042", captureFrom: "dev", buildEnv: { NEXT_PUBLIC_FEATURE: "1", EMPTY: "" }, memory: { serverLimitGb: 12, buildHeapMb: 10240 } });
  assert.equal(error, null);
  assert.equal(settings.captureFrom, "dev");
  assert.deepEqual(settings.buildEnv, { NEXT_PUBLIC_FEATURE: "1", EMPTY: "" });
  assert.deepEqual(settings.memory, { serverLimitGb: 12, buildHeapMb: 10240 });
  const plain = settingsOf({ appUrl: "http://localhost:3042" }).settings;
  for (const key of ["captureFrom", "buildEnv", "memory"]) assert.equal(key in plain, false, `${key} is absent when the file does not name it`);
  assert.equal(settingsOf({ appUrl: "http://localhost:3042", captureFrom: "build" }).settings.captureFrom, "build");
  assert.deepEqual(settingsOf({ memory: { buildHeapMb: 8192 } }).settings.memory, { buildHeapMb: 8192 });
});

test("a wrong captureFrom, buildEnv or memory is refused in one line that says what it takes", () => {
  assert.match(refusal({ appUrl: "http://localhost:3042", captureFrom: "development" }), /"captureFrom" is "build" .* or "dev"/);
  assert.match(refusal({ captureFrom: "dev" }), /"captureFrom": "dev" photographs the dev server running at "appUrl", and there is no "appUrl"/);
  assert.match(refusal({ buildEnv: ["FLAG=1"] }), /"buildEnv" is an object of variables/);
  assert.match(refusal({ buildEnv: { "MY-FLAG": "1" } }), /"MY-FLAG" in "buildEnv" is not a variable name/);
  assert.match(refusal({ buildEnv: { FLAG: 1 } }), /buildEnv "FLAG" must be a string, like "1"/);
  const nodeEnv = refusal({ buildEnv: { NODE_ENV: "development" } });
  assert.match(nodeEnv, /cannot set NODE_ENV: the canvas sets it for its own build \(production for a Next build, development for a Vite build\)/);
  assert.match(nodeEnv, /"captureFrom": "dev"/, "names the setting that does work for a page gated on development");
  assert.match(refusal({ buildEnv: { CANVAS_BUILD_DIR: "out" } }), /CANVAS_BUILD_DIR is set by the canvas itself/);
  assert.match(refusal({ memory: { serverLimit: 12 } }), /"memory" has an unknown key "serverLimit". The keys are: serverLimitGb, buildHeapMb/);
  assert.match(refusal({ memory: { serverLimitGb: "12" } }), /memory "serverLimitGb" is a number of gigabytes/);
  assert.match(refusal({ memory: { serverLimitGb: 0 } }), /memory "serverLimitGb" is a number of gigabytes/);
  assert.match(refusal({ memory: { buildHeapMb: 100 } }), /memory "buildHeapMb" is whole megabytes, 1024 or more/);
  assert.match(refusal({ memory: 12 }), /"memory" is \{ "serverLimitGb"\?/);
  for (const raw of [{ captureFrom: "dev" }, { buildEnv: { NODE_ENV: "x" } }, { memory: { a: 1 } }]) assert.doesNotMatch(refusal(raw), /\n|[–—]/);
});

test("captureServer: --reuse wins, then captureFrom dev reuses the dev server at appUrl, else a build on the asked port", () => {
  const dev = settingsOf({ appUrl: "http://localhost:3042", captureFrom: "dev" }).settings;
  assert.deepEqual(captureServer(dev, {}), { reuse: true, port: 3042, from: "settings" });
  assert.deepEqual(captureServer(dev, { reuse: true, port: "3100" }), { reuse: true, port: 3100, from: "flag" });
  const build = settingsOf({ appUrl: "http://localhost:3042" }).settings;
  assert.deepEqual(captureServer(build, {}), { reuse: false, port: null, from: "build" });
  assert.deepEqual(captureServer(build, { port: "3060" }), { reuse: false, port: 3060, from: "build" });
  assert.deepEqual(captureServer(settingsOf({ appUrl: "http://localhost", captureFrom: "dev" }).settings, {}), { reuse: true, port: 80, from: "settings" }, "the address's default port");
  assert.deepEqual(captureServer(undefined, {}), { reuse: false, port: null, from: "build" });
});

test("buildOptions hands productionApp the build variables and the heap, and nothing when the file names neither", () => {
  assert.deepEqual(buildOptions(settingsOf({ buildEnv: { FLAG: "1" }, memory: { buildHeapMb: 10240, serverLimitGb: 12 } }).settings), { buildEnv: { FLAG: "1" }, buildHeapMb: 10240 });
  assert.deepEqual(buildOptions(settingsOf({ memory: { serverLimitGb: 12 } }).settings), {});
  assert.deepEqual(buildOptions(settingsOf({}).settings), {});
  assert.deepEqual(buildOptions(undefined), {});
});

/* ------------------------------------------------------------------ the build */

/** A port nothing listens on right now. */
const freePort = () =>
  new Promise((resolve) => {
    const probe = createServer().listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });

/** The heap a build was given, from its NODE_OPTIONS, or null. */
const HEAP_OF = `const heap = (process.env.NODE_OPTIONS ?? "").match(/--max-old-space-size=(\\d+)/)?.[1] ?? null;`;

/**
 * A project whose build records its environment in `build-env.json` (each run appended) and runs out of memory, the way node says
 * it, while its heap is under `needsMb` (never, for 0); its server records its own in `serve-env.json` and answers every request.
 */
function project({ needsMb = 0, fails = false } = {}) {
  const root = mkdtempSync(path.join(tmpdir(), "build-heap-"));
  made.push(root);
  writeFileSync(
    path.join(root, "build.mjs"),
    `import { appendFileSync } from "node:fs";
${HEAP_OF}
appendFileSync("build-env.json", JSON.stringify({ heap, NODE_OPTIONS: process.env.NODE_OPTIONS ?? null, FLAG: process.env.FLAG ?? null, CANVAS_BUILD_DIR: process.env.CANVAS_BUILD_DIR ?? null }) + "\\n");
if (${fails}) { console.error("Type error: something else broke"); process.exit(1); }
if (${needsMb} && Number(heap ?? 0) < ${needsMb}) {
  console.error("<--- Last few GCs --->");
  console.error("FATAL ERROR: Reached heap limit Allocation failed - JavaScript heap out of memory");
  process.exit(134);
}
`,
  );
  writeFileSync(
    path.join(root, "server.mjs"),
    `import http from "node:http";
import { writeFileSync } from "node:fs";
writeFileSync("serve-env.json", JSON.stringify({ FLAG: process.env.FLAG ?? null, NODE_OPTIONS: process.env.NODE_OPTIONS ?? null }));
http.createServer((request, response) => response.writeHead(404).end()).listen(Number(process.argv[2]));
`,
  );
  return root;
}

const builds = (root) => readFileSync(path.join(root, "build-env.json"), "utf8").trim().split("\n").map((line) => JSON.parse(line));

async function start(root, extra = {}) {
  const said = [];
  const app = await productionApp({
    root,
    canvas: "tasks",
    port: await freePort(),
    pinned: true,
    buildCmd: "node build.mjs",
    serveCmd: "node server.mjs {port}",
    startTimeoutMs: 20_000,
    totalMemBytes: 24 * GB,
    say: (line) => said.push(line),
    ...extra,
  });
  app.stop?.();
  return { app, said };
}

test("buildEnv reaches the build and the server it starts, beside the canvas's own variables", async () => {
  const root = project();
  const { app } = await start(root, { buildEnv: { FLAG: "on" } });
  assert.equal(app.error, undefined, app.error);
  assert.deepEqual(builds(root).map((one) => [one.FLAG, one.CANVAS_BUILD_DIR]), [["on", ".next-canvas"]]);
  assert.equal(JSON.parse(readFileSync(path.join(root, "serve-env.json"), "utf8")).FLAG, "on");
});

test("buildHeapMb starts the build with that heap, and the server is started without it", async () => {
  const root = project({ needsMb: 8000 });
  const { app, said } = await start(root, { buildHeapMb: 10240 });
  assert.equal(app.error, undefined, app.error);
  assert.deepEqual(builds(root).map((one) => one.heap), ["10240"], "one build, with the asked heap");
  assert.equal(said.some((line) => /ran out of memory/.test(line)), false);
  /* The server the run starts gets the same asked heap as the build. */
  assert.match(JSON.parse(readFileSync(path.join(root, "serve-env.json"), "utf8")).NODE_OPTIONS ?? "", /max-old-space-size=10240/);
});

test("a build that runs out of memory is built once more with a larger heap, in one line naming the setting", async () => {
  const root = project({ needsMb: 8000 });
  const { app, said } = await start(root);
  assert.equal(app.error, undefined, app.error);
  assert.deepEqual(builds(root).map((one) => one.heap), [null, "12288"], "node's default first, then half of this 24 GB machine");
  const line = said.find((one) => /ran out of memory/.test(one));
  assert.ok(line, said.join("\n"));
  assert.doesNotMatch(line, /\n|[–—]/);
  assert.match(line, /^the build ran out of memory with node's default heap, so it is built once more with a 12288 MB heap; "memory": \{ "buildHeapMb": 12288 \} in design-canvas\/settings\.json starts every build with it$/);
});

test("a heap the person set in NODE_OPTIONS is the one doubled, and their other node options are kept", async () => {
  const root = project({ needsMb: 9000 });
  const before = process.env.NODE_OPTIONS;
  process.env.NODE_OPTIONS = "--max-old-space-size=8192 --trace-warnings";
  try {
    const { app, said } = await start(root);
    assert.equal(app.error, undefined, app.error);
    assert.deepEqual(builds(root).map((one) => one.heap), ["8192", "16384"]);
    assert.match(builds(root)[1].NODE_OPTIONS, /--trace-warnings/);
    assert.doesNotMatch(builds(root)[1].NODE_OPTIONS, /8192/, "one heap size, not two");
    assert.match(said.find((one) => /ran out of memory/.test(one)) ?? "", /with a 8192 MB heap, so it is built once more with a 16384 MB heap/);
  } finally {
    if (before === undefined) delete process.env.NODE_OPTIONS;
    else process.env.NODE_OPTIONS = before;
  }
});

test("a build that runs out of memory twice stops in one line; any other failure is not built again", async () => {
  const root = project({ needsMb: 999_999 });
  const { app } = await start(root);
  assert.deepEqual(builds(root).map((one) => one.heap), [null, "12288"], "built again once, never more");
  assert.doesNotMatch(app.error, /\n|[–—]/);
  assert.match(app.error, /^the build ran out of memory again with a 12288 MB heap/);
  assert.doesNotMatch(app.error, /build failed/, "not read as a build broken by its code");
  const broken = project({ fails: true });
  const second = await start(broken);
  assert.equal(builds(broken).length, 1);
  assert.match(second.app.error, /the build failed/);
});

test("the larger heap is half the machine's memory, from 4 GB to 16 GB, and never past three quarters of it", () => {
  assert.equal(machineHeapMb(24 * GB), 12288);
  assert.equal(machineHeapMb(8 * GB), 4096);
  assert.equal(machineHeapMb(64 * GB), 16384);
  assert.equal(machineHeapMb(null), 8192);
  assert.equal(retryHeapMb({ ram: 24 * GB, tried: null }), 12288);
  assert.equal(retryHeapMb({ ram: 24 * GB, tried: 8192 }), 16384);
  assert.equal(retryHeapMb({ ram: 24 * GB, tried: 16384 }), 18432, "three quarters of 24 GB");
  assert.equal(retryHeapMb({ ram: 24 * GB, tried: 18432 }), null, "nothing larger fits");
});

/* ------------------------------------------------------------------ capture-run */

test("capture-run takes its server and its build options from the settings", () => {
  const source = readFileSync(path.join(TOOL_DIR, "capture-run.mjs"), "utf8");
  assert.match(source, /captureServer\(projectSettings/);
  assert.match(source, /\.\.\.buildOptions\(projectSettings\)/);
  assert.ok(existsSync(path.join(TOOL_DIR, "capture-run.mjs")));
});

test("a reused server says why it is reused: --reuse, or the setting that asked for the dev server", async () => {
  const said = [];
  const port = await freePort();
  await productionApp({ root: tmpdir(), canvas: "tasks", port, reuse: true, say: (line) => said.push(line) });
  await productionApp({ root: tmpdir(), canvas: "tasks", port, reuse: true, reuseReason: `"captureFrom": "dev" in design-canvas/settings.json says so`, say: (line) => said.push(line) });
  assert.deepEqual(said, [
    `reusing whatever is already serving http://localhost:${port}, because --reuse says so`,
    `reusing whatever is already serving http://localhost:${port}, because "captureFrom": "dev" in design-canvas/settings.json says so`,
  ]);
});
