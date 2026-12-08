/**
 * One pass on a phone app, and one XCUITest runner for a whole snap run. No simulator, no emulator, no browser: a scripted app (the
 * fake driver) on a scripted phone whose pictures are drawn from the state the app shows, and stand-ins for the runner.
 *
 *   - the switch: snap explores and photographs a phone app in one pass, `--two-pass` keeps the old path, and a device capture
 *     adopts only what this run's own explorer photographed
 *   - one pass against two pass, on the same app: the explorer explores exactly the same (the same opens and presses, the same
 *     output), and every canvas has the same frame ids, claims, manifest entries (but when each picture was taken), Open records
 *     and capture verdict
 *   - the reach count: each frame the explorer photographed is reached by no capture visit at all in one pass, and by one in two
 *     pass; the explorer's own reaches are the same in both
 *   - a picture is adopted once, and never once a file it is made of changed after it was taken
 *   - the runner: started once and handed to every later step through its environment, taken as `runnerPort` and `runnerToken`, and
 *     replaced by a step's own when it does not answer or serves another simulator
 *
 *   node --test tool/tests/r35-phonepass.test.mjs
 */
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { deflateSync } from "node:zlib";

import { adoptable, captureDevice, readyRefusal } from "../capture-device.mjs";
import { readDeviceHandOver } from "../device/shutter.mjs";
import { createFakeDriver, fakeClock } from "../drivers/fake.mjs";
import { createXcuitestDriver, SHARED_RUNNER_ENV, sharedRunnerOf, startSharedRunner } from "../drivers/xcuitest.mjs";
import { exploreDevice, handOverLine, phonePictures, pressesAsStep } from "../explore-device.mjs";
import { writeExplored } from "../explorer-removals.mjs";
import { readCapturedOn } from "../live-pass.mjs";
import { pageCanvases } from "../page-canvases.mjs";
import { declareCanvas, deviceAdoption, explorerStep, onePassFor, onePassLine, sharedRunnerFor } from "../snap.mjs";

const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
const scratch = (name) => {
  const dir = mkdtempSync(path.join(tmpdir(), `r35-${name}-`));
  made.push(dir);
  return dir;
};

/* ------------------------------------------------------------------ the switch */

test("snap explores and photographs a phone app in one pass; --two-pass keeps the old path; the capture adopts only this run's pictures", () => {
  const phone = { kind: "device", explorer: "explore-device.mjs", capture: "capture-device.mjs" };
  assert.deepEqual(onePassFor(phone, { flags: [] }), { on: true, why: null });
  assert.deepEqual(onePassFor(phone, { flags: ["--two-pass"] }), { on: false, why: "--two-pass" });
  assert.equal(onePassFor({ ...phone, browserExplorer: true, explorer: "explore.mjs" }, { flags: [] }).on, false, "a phone app explored by deep links adopts nothing");
  assert.equal(onePassFor({ kind: "device" }, { flags: [] }).on, false, "no device explorer, nothing to adopt");
  const on = explorerStep(phone, { slug: "shop", onePass: true });
  assert.ok(on.args.includes("--one-pass"), on.args.join(" "));
  assert.match(on.label, /photographing/);
  assert.ok(!explorerStep(phone, { slug: "shop", onePass: false }).args.includes("--one-pass"));
  assert.deepEqual(deviceAdoption({ on: true }, { explored: true }), ["--adopt"]);
  assert.deepEqual(deviceAdoption({ on: true }, { explored: false }), [], "an exploration taken again as it was hands nothing over");
  assert.deepEqual(deviceAdoption({ on: false }, { explored: true }), []);
  assert.equal(onePassLine("photographed 4 state(s) for the capture to adopt (design-canvas/rounds/explored/shop); left to the capture: 1 not reached by a fresh open and its own steps"), "one pass: photographed 4 state(s) for the capture to adopt; left to the capture: 1 not reached by a fresh open and its own steps");
});

/* ------------------------------------------------------------------ the fixture app and phone */

const TAPPED = new Set(["button", "link", "tab", "cell"]);
function tree(name, surfaces, nodes) {
  return {
    name,
    route: "/shop",
    surfaces,
    nodes: nodes.map(([role, label, { surface = null, y = null } = {}], at) => ({
      id: `n${at}`,
      tag: null,
      role,
      label,
      value: null,
      hint: null,
      box: { x: 16, y: y ?? 60 + at * 50, w: 300, h: 40 },
      actions: TAPPED.has(role) ? ["tap"] : [],
      enabled: true,
      selected: false,
      focused: false,
      surface,
    })),
  };
}

/**
 * A shop of one page and five doors: three plain states, a sheet closed by its own Close, and Help, which the walk reaches only after
 * the sheet's Close (so not by its own steps) and which the explorer's replay leaves out (it replays the first three).
 */
const STATES = {
  page: tree("page", [], [["heading", "Shop"], ["text", "Three rings in stock"], ["button", "Orders"], ["button", "Sale"], ["button", "Gifts"], ["button", "Filters"], ["button", "Help"]]),
  orders: tree("orders", [], [["heading", "Orders"], ["text", "Order 1041 ships Friday"]]),
  sale: tree("sale", [], [["heading", "Sale"], ["text", "Twenty percent off silver"]]),
  gifts: tree("gifts", [], [["heading", "Gifts"], ["text", "Wrapped in a blue box"]]),
  filters: tree("filters", [{ role: "sheet", title: "Filters" }], [["text", "Filter by metal", { surface: 0 }], ["button", "Close", { surface: 0 }]]),
  help: tree("help", [], [["heading", "Help"], ["text", "Call the shop any weekday"]]),
};
const DOORS = { Orders: "orders", Sale: "sale", Gifts: "gifts", Filters: "filters", Help: "help" };
const ADAPTER = { platform: "ios", appDir: ".", capabilities: { explorer: "device", abortsWrites: true }, routeFiles: () => [] };
const PHONE = { id: "PHONE-1", name: "iPhone 17 Pro", booted: true };

/**
 * The app as one run sees it: the fake driver, wrapped to count how often each state is reached. The explorer's count is every
 * arrival at a state (an open, or an act that changed the state); the capture's is each visit's destination, the state the app shows
 * when the next open comes or the capture ends (`settle()`), since a capture visit opens its frame's address and runs its steps to
 * reach that one frame. `who.now` says whose reaches are counted; `now()` is the state shown.
 */
function shopApp() {
  const fake = createFakeDriver({
    states: STATES,
    routes: { "/shop": "page" },
    on: [...Object.entries(DOORS).map(([node, go]) => ({ in: "page", node, action: "tap", go })), { in: "filters", node: "Close", action: "tap", go: "page" }],
    clock: fakeClock(),
  });
  let shown = null;
  let visiting = false;
  const arrivals = { explore: new Map(), capture: new Map() };
  const who = { now: "explore" };
  const count = (side, state) => arrivals[side].set(state, (arrivals[side].get(state) ?? 0) + 1);
  const settle = () => {
    if (visiting && shown) count("capture", shown);
    visiting = false;
  };
  const arrive = async (fresh) => {
    const state = (await fake.tree())?.name ?? null;
    if (who.now === "explore" && state && (fresh || state !== shown)) count("explore", state);
    shown = state;
  };
  const driver = {
    ...fake,
    name: "fake",
    async open(request) {
      if (who.now === "capture") settle();
      const done = await fake.open(request);
      if (done.ok) {
        visiting = who.now === "capture";
        await arrive(true);
      }
      return done;
    },
    async act(request) {
      const done = await fake.act(request);
      if (done.ok) await arrive(false);
      return done;
    },
  };
  return { driver, fake, arrivals, who, settle, now: () => shown };
}

/** A PNG of `w` by `h`, striped in colors of its own for each state, so no two states' pictures are alike and none is flat. */
function pngOf(state, w = 40, h = 80) {
  const seed = [...state].reduce((sum, letter) => sum * 31 + letter.charCodeAt(0), 7);
  const rows = [];
  for (let y = 0; y < h; y += 1) {
    const row = [0];
    for (let x = 0; x < w; x += 1) {
      const band = Math.floor((x + y) / 4) % 3;
      row.push((seed >> (band * 3)) & 255, (seed >> (band * 5)) & 255, (band * 90 + y) & 255, 255);
    }
    rows.push(Buffer.from(row));
  }
  const chunk = (type, data) => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body) >>> 0);
    return Buffer.concat([length, body, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(w, 0);
  header.writeUInt32BE(h, 4);
  header[8] = 8;
  header[9] = 6;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", header), chunk("IDAT", deflateSync(Buffer.concat(rows))), chunk("IEND", Buffer.alloc(0))]);
}
function crc32(bytes) {
  let crc = -1;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return ~crc;
}

/** The phone: its picture is the state the app shows, 40 by 88 pixels at a tenth of a pixel per point (a 400 by 880 screen). */
const phoneOf = (app) => ({
  platform: "ios",
  label: "the iOS Simulator",
  ready: async () => ({ ok: true, device: PHONE }),
  target: async () => ({ ok: true, id: PHONE.id }),
  scale: async () => ({ ok: true, scale: 0.1 }),
  terminate: async () => ({ ok: true }),
  async screenshot(file) {
    writeFileSync(file, pngOf(app.now() ?? "none", 40, 88));
    return { ok: true, file, w: 40, h: 88 };
  },
});

const SETTINGS = { simulator: { driver: "fake", bundleId: "com.example.shop", settle: 0 }, backendSafe: true };

function project(name) {
  const root = scratch(name);
  const canvasDir = path.join(root, "design-canvas");
  mkdirSync(path.join(canvasDir, "project"), { recursive: true });
  writeFileSync(path.join(root, "package.json"), JSON.stringify({ name: "shop", private: true }));
  writeFileSync(path.join(canvasDir, "settings.json"), JSON.stringify(SETTINGS));
  writeFileSync(path.join(canvasDir, "project", "flows.ts"), "export const CANVASES = {\n};\n");
  return { root, canvasDir };
}

/** WebP stands in as the PNG itself: the same bytes on both paths, with no encoder run. */
const writePictures = async (png, out, small) => {
  copyFileSync(png, out);
  copyFileSync(png, small);
};

/**
 * One run as snap runs it on a phone: the explorer (one pass or not), its output split into page canvases and declared, then each
 * canvas captured (adopting, or `--no-adopt`). Returns what the comparison reads.
 */
async function onePath({ onePass }) {
  const { root, canvasDir } = project(onePass ? "one" : "two");
  const app = shopApp();
  const device = phoneOf(app);
  const clock = app.fake.clock;
  const photograph = onePass ? phonePictures({ root, canvasDir, slug: "shop", settings: SETTINGS, device, phone: PHONE, appId: "com.example.shop" }) : null;
  const explored = await exploreDevice({ driver: app.driver, root, adapter: ADAPTER, settings: SETTINGS, routes: ["/shop"], clock, log: () => undefined, device, appId: "com.example.shop", photograph });
  writeExplored(canvasDir, "shop", explored);
  const handed = onePass ? handOverLine(canvasDir, "shop", explored, { root }) : null;
  const walked = app.fake.calls.filter((one) => one.op === "open" || one.op === "act").map((one) => (one.op === "open" ? `open ${one.address}` : `${one.action} ${one.node?.label ?? one.text ?? ""}`));
  const pages = pageCanvases(JSON.parse(readFileSync(path.join(canvasDir, "generated", "shop.json"), "utf8")), { taken: ["design-system", "shop"] });
  app.who.now = "capture";
  const canvases = {};
  for (const page of pages) {
    writeExplored(canvasDir, page.slug, page.explored);
    declareCanvas({ root, canvasDir, slug: page.slug, title: page.title });
    const lines = [];
    const result = await captureDevice({ root, canvasDir, slug: page.slug, settings: SETTINGS, platform: "ios", device, driver: app.driver, clock, log: (line) => lines.push(line), screenCheck: async () => null, writePictures, adopt: onePass });
    const manifest = JSON.parse(readFileSync(path.join(canvasDir, "shots", page.slug, "manifest.json"), "utf8"));
    canvases[page.slug] = { result, lines, manifest, open: readCapturedOn(canvasDir, page.slug) };
  }
  app.settle();
  return { root, canvasDir, explored, handed, walked, canvases, arrivals: app.arrivals };
}

const sorted = (value) => (Array.isArray(value) ? value.map(sorted) : value && typeof value === "object" ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, sorted(value[key])])) : value);

test("one pass against two pass on the same phone app: the same exploration, frames, claims, entries, Open records and verdicts", async () => {
  const two = await onePath({ onePass: false });
  const one = await onePath({ onePass: true });

  /* Pictures never decide what is explored: the same opens and presses, in the same order, and the same output. */
  assert.deepEqual(one.walked, two.walked);
  const flows = (run) => sorted(run.explored.flows);
  assert.deepEqual(flows(one), flows(two));

  assert.match(one.handed, /^photographed 5 state\(s\) for the capture to adopt \(design-canvas\/rounds\/explored\/shop\); left to the capture: 1 not reached by a fresh open and its own steps$/);
  assert.deepEqual(Object.keys(one.canvases).sort(), Object.keys(two.canvases).sort());
  let adopted = 0;
  let frames = 0;
  for (const [slug, theirs] of Object.entries(two.canvases)) {
    const mine = one.canvases[slug];
    const ids = (canvas) => canvas.manifest.shots.map((shot) => shot.screenId).sort();
    assert.deepEqual(ids(mine), ids(theirs), `${slug}: the same frames`);
    const ours = new Map(mine.manifest.shots.map((shot) => [shot.screenId, shot]));
    for (const shot of theirs.manifest.shots) {
      const other = ours.get(shot.screenId);
      assert.deepEqual(other.claims, shot.claims, `${slug}/${shot.screenId}: the same claims`);
      const kept = ({ capturedAt: _at, ...rest }) => sorted(rest);
      assert.deepEqual(kept(other), kept(shot), `${slug}/${shot.screenId}: the same manifest entry but when it was taken`);
    }
    /* The verdict: what was written, what failed, what was noted, and whether the capture ends ready. */
    assert.deepEqual([...mine.result.written].sort(), [...theirs.result.written].sort(), `${slug}: the same frames written`);
    assert.deepEqual(mine.result.failures, theirs.result.failures, `${slug}: the same failures`);
    assert.deepEqual(mine.result.notes, theirs.result.notes, `${slug}: the same notes`);
    assert.equal(readyRefusal(mine.result), readyRefusal(theirs.result));
    assert.equal(mine.result.failures.length, 0, mine.result.failures.join("\n"));
    /* The check's Open pass reads which frames the capture proved on this phone: the same frames, on the same address. */
    const proved = (canvas) => [...canvas.open].map(([id, one]) => [id, one.address]).sort();
    assert.deepEqual(proved(mine), proved(theirs), `${slug}: the same Open records`);
    assert.doesNotMatch(theirs.lines.join("\n"), /adopted \d+ picture/, "the old path adopts nothing");
    adopted += Number(/adopted (\d+) picture\(s\)/.exec(mine.lines.join("\n"))?.[1] ?? 0);
    frames += mine.manifest.shots.length;
  }
  assert.equal(frames, 6);
  assert.equal(adopted, 5, "every picture handed over was adopted");

  /* The reach count: in one pass the capture reaches only the one frame the explorer left to it; in two pass, every frame. The
     explorer reaches each state the same number of times either way. */
  assert.deepEqual(sorted(Object.fromEntries(one.arrivals.explore)), sorted(Object.fromEntries(two.arrivals.explore)));
  assert.deepEqual(Object.fromEntries(one.arrivals.capture), { help: 1 });
  for (const state of Object.keys(STATES)) assert.equal(two.arrivals.capture.get(state), 1, `two pass: ${state} is reached by the capture once`);
  const counts = Object.fromEntries(Object.keys(STATES).map((state) => [state, { explore: one.arrivals.explore.get(state) ?? 0, onePassCapture: one.arrivals.capture.get(state) ?? 0, twoPassCapture: two.arrivals.capture.get(state) ?? 0 }]));
  console.log(`reaches per state: ${JSON.stringify(counts)}`);
  /* A state the walk reached once and the replay did not reach again is reached once in the whole one-pass run. */
  for (const state of ["filters"]) assert.equal((one.arrivals.explore.get(state) ?? 0) + (one.arrivals.capture.get(state) ?? 0), 1, `${state}: reached once in one pass`);

  /* Adopted once: the pictures are taken out of the hand-over, so a later capture of the same frames photographs them for real. */
  assert.equal(readDeviceHandOver(one.canvasDir).size, 0);
});

test("a picture is not adopted once a file it is made of changed after it was taken, nor when its steps, phone, rules or settle differ", async () => {
  const { root, canvasDir } = project("stale");
  const app = shopApp();
  const device = phoneOf(app);
  const clock = app.fake.clock;
  /* A file every frame is made of (`globalInputs` in live-pass.mjs). */
  writeFileSync(path.join(root, "tailwind.config.js"), "module.exports = { theme: {} };\n");
  const adapter = { ...ADAPTER, routeFiles: () => [] };
  const photograph = phonePictures({ root, canvasDir, slug: "shop", settings: SETTINGS, device, phone: PHONE, appId: "com.example.shop" });
  const explored = await exploreDevice({ driver: app.driver, root, adapter, settings: SETTINGS, routes: ["/shop"], clock, log: () => undefined, device, photograph });
  writeExplored(canvasDir, "shop", explored);
  handOverLine(canvasDir, "shop", explored, { root });
  const handed = readDeviceHandOver(canvasDir);
  const record = handed.get("shop").record;
  const screen = { id: "shop", url: "/shop", route: "/shop", steps: [] };
  const context = { phone: PHONE, settleMs: 0 };
  assert.equal(adoptable(screen, record, context), null);
  assert.equal(adoptable({ ...screen, steps: [{ click: "Orders", role: "button" }] }, record, context), "other steps");
  assert.equal(adoptable(screen, record, { ...context, phone: { ...PHONE, name: "iPhone 17" } }), "another phone");
  assert.equal(adoptable(screen, record, { ...context, rules: [{ api: "/orders", status: 500 }] }), "a frame with network rules");
  assert.equal(adoptable({ ...screen, app: "studio" }, record, context), "a frame of another app");
  assert.equal(adoptable(screen, { ...record, settleMs: 2500 }, context), "another settle");
  assert.equal(adoptable({ ...screen, origins: [{ to: "x", origin: "Orders" }] }, { ...record, rested: false }, context), "its origins were not measured on a screen at rest");

  /* The page's file changes after its picture: the frame is photographed again, not adopted. */
  const pages = pageCanvases(JSON.parse(readFileSync(path.join(canvasDir, "generated", "shop.json"), "utf8")), { taken: ["design-system", "shop"] });
  for (const page of pages) {
    writeExplored(canvasDir, page.slug, page.explored);
    declareCanvas({ root, canvasDir, slug: page.slug, title: page.title });
  }
  writeFileSync(path.join(root, "tailwind.config.js"), "module.exports = { theme: { extend: {} } };\n");
  app.who.now = "capture";
  const lines = [];
  const slug = pages[0].slug;
  const result = await captureDevice({ root, canvasDir, slug, settings: SETTINGS, platform: "ios", device, driver: app.driver, clock, log: (line) => lines.push(line), screenCheck: async () => null, writePictures, adopt: true });
  assert.equal(result.failures.length, 0, result.failures.join("\n"));
  assert.doesNotMatch(lines.join("\n"), /adopted \d+ picture/, `a file every frame is made of changed after the pictures: ${lines.join("\n")}`);
  assert.ok(result.written.length > 0, "the frames are photographed instead");
});

test("pressesAsStep: a press is the capture's step only where the step finds that very control, enabled and on the screen", () => {
  const page = tree("page", [], [["button", "Edit"], ["button", "Edit"], ["button", "Save", { y: 900 }]]);
  const [first, second, save] = page.nodes;
  assert.equal(pressesAsStep(page, first, { click: "Edit", role: "button", nth: 0 }), true);
  assert.equal(pressesAsStep(page, second, { click: "Edit", role: "button", nth: 0 }), false, "nth 0 finds the first Edit");
  assert.equal(pressesAsStep(page, save, { click: "Save", role: "button" }, { w: 402, h: 874 }), false, "below the fold a step scrolls it into view first");
  assert.equal(pressesAsStep(page, save, { click: "Save", role: "button" }), true, "with no screen size, where it sits is not known");
  assert.equal(pressesAsStep({ ...page, beside: 2 }, first, { click: "Edit", role: "button", nth: 0 }), false, "nodes beside the screen were left out of the tree read");
  assert.equal(pressesAsStep(page, { ...first, enabled: false }, { click: "Edit", role: "button", nth: 0 }), false);
  assert.equal(pressesAsStep(page, first, { fill: "Edit", with: "a" }), false, "typing is not a press");
});

/* ------------------------------------------------------------------ one runner per run */

async function fakeRunner(answers = {}) {
  const heard = [];
  const server = createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => (body += chunk));
    request.on("end", () => {
      const command = JSON.parse(body || "{}");
      heard.push({ ...command, token: request.headers["x-canvas-token"] ?? null });
      const answer = typeof answers[command.cmd] === "function" ? answers[command.cmd](command) : (answers[command.cmd] ?? { ok: true });
      response.writeHead(200, { "content-type": "application/json", connection: "close" });
      response.end(JSON.stringify(answer));
    });
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  return { port: server.address().port, heard, close: () => new Promise((done) => server.close(done)) };
}
/** xcodebuild's stand-in: each start a child that keeps running until killed. */
function fakeServe() {
  const started = [];
  const spawnImpl = (cmd, args, options) => {
    const child = new EventEmitter();
    child.exitCode = null;
    child.signalCode = null;
    child.kill = () => {
      child.signalCode = "SIGTERM";
      child.emit("exit", null, "SIGTERM");
    };
    started.push({ cmd, args, env: options?.env ?? {} });
    return child;
  };
  return { started, spawnImpl };
}
function fakeBuild(cacheRoot) {
  return async (cmd, args) => {
    if (args[0] === "-version") return { ok: true, stdout: "Xcode 27.2\nBuild version 27B52\n", stderr: "" };
    const products = path.join(cacheRoot, "ios-driver", "27B52", "Build", "Products");
    mkdirSync(products, { recursive: true });
    writeFileSync(path.join(products, "CanvasDriver_iphonesimulator.xctestrun"), "");
    return { ok: true, stdout: "", stderr: "" };
  };
}
const instantClock = () => {
  let now = 0;
  return { now: () => now, sleep: async (ms) => void (now += ms) };
};
const iphone = (id = "U-1") => ({ platform: "ios", target: async () => ({ ok: true, id }), terminate: async () => ({ ok: true }) });
const SHOP = { simulator: { app: "com.acme.shop" } };
const noStart = () => {
  throw new Error("this step must not start a runner of its own");
};

test("the run's runner is started once and every later step takes it from its environment as runnerPort and runnerToken", async () => {
  const cacheRoot = scratch("runner");
  const runner = await fakeRunner();
  const serve = fakeServe();
  try {
    const shared = await startSharedRunner({ device: iphone(), settings: SHOP, env: {}, port: runner.port, cacheRoot, run: fakeBuild(cacheRoot), spawn: serve.spawnImpl, clock: instantClock() });
    assert.equal(serve.started.length, 1, "started once");
    const handed = JSON.parse(shared.value);
    assert.deepEqual({ port: handed.port, app: handed.app, udid: handed.udid }, { port: runner.port, app: "com.acme.shop", udid: "U-1" });
    assert.equal(handed.token, serve.started[0].env.TEST_RUNNER_CANVAS_TOKEN, "the token the runner was started with");
    const env = { [SHARED_RUNNER_ENV]: shared.value };
    assert.deepEqual(sharedRunnerOf(env, "com.acme.shop"), { port: runner.port, token: handed.token, udid: "U-1" });
    assert.equal(sharedRunnerOf(env, "com.other.app"), null, "another app's driver starts its own");

    /* Three later steps (an explorer, a capture, a check), each its own driver: none starts a runner, and none stops this one. */
    for (let n = 0; n < 3; n += 1) {
      const step = createXcuitestDriver({ device: iphone(), settings: SHOP, env, spawn: noStart, clock: instantClock() });
      assert.deepEqual(await step.prepare(), { rebuilt: false, why: `the canvas driver already answers on port ${runner.port}` });
      assert.deepEqual(await step.open({ address: "/orders" }), { ok: true });
      assert.equal(step.runner, null, "a handed runner is not the step's own");
      await step.close();
    }
    assert.equal(serve.started.length, 1, "still the one start");
    assert.ok(runner.heard.every((one) => one.token === handed.token), "every request carries the run's token");
    assert.ok(!runner.heard.some((one) => one.cmd === "quit"), "no step stopped the run's runner");
    await shared.stop();
    assert.equal(runner.heard.at(-1).cmd, "quit", "the run stops it once at the end");
  } finally {
    await runner.close();
  }
});

test("a step whose handed runner does not answer, or serves another simulator, starts its own", async () => {
  const cacheRoot = scratch("fallback");
  const gone = await fakeRunner();
  const port = gone.port;
  await gone.close();
  const own = await fakeRunner();
  try {
    const env = { [SHARED_RUNNER_ENV]: JSON.stringify({ port, token: "t", app: "com.acme.shop", udid: "U-1" }) };
    const said = [];
    const serve = fakeServe();
    const step = createXcuitestDriver({ device: iphone(), settings: SHOP, env, port: own.port, cacheRoot, run: fakeBuild(cacheRoot), spawn: serve.spawnImpl, log: (line) => said.push(line), clock: instantClock() });
    await step.prepare();
    assert.equal(serve.started.length, 1, "its own runner");
    assert.ok(said.some((line) => new RegExp(`handed to this step does not answer on port ${port}`).test(line)), said.join("\n"));
    assert.equal(step.port, own.port);
    await step.close();
    assert.equal(own.heard.at(-1).cmd, "quit", "its own runner is stopped by it");

    const elsewhere = fakeServe();
    const other = createXcuitestDriver({ device: iphone("U-2"), settings: SHOP, env: { [SHARED_RUNNER_ENV]: JSON.stringify({ port: own.port, token: "t", app: "com.acme.shop", udid: "U-1" }) }, port: own.port, cacheRoot, run: fakeBuild(cacheRoot), spawn: elsewhere.spawnImpl, clock: instantClock() });
    await other.prepare();
    assert.equal(elsewhere.started.length, 1, "a runner on another simulator is not this step's");
    await other.close();
  } finally {
    await own.close();
  }
});

test("snap starts the runner once, before the first step on the phone, and takes it back from the environment at the end", async () => {
  const plan = { kind: "device", platform: "ios", explorer: "explore-device.mjs", capture: "capture-device.mjs" };
  assert.equal(sharedRunnerFor({ plan: { ...plan, platform: "react-native" }, settings: {} }), null, "React Native drives its app another way");
  assert.equal(sharedRunnerFor({ plan: { kind: "web" }, settings: {} }), null);
  const env = {};
  const said = [];
  let starts = 0;
  let stops = 0;
  const runner = sharedRunnerFor({
    plan,
    settings: { simulator: { app: "com.acme.shop" } },
    root: "/p",
    env,
    say: (line) => said.push(line),
    start: async () => ((starts += 1), { value: '{"port":1}', port: 1, stop: async () => void (stops += 1), stopNow: () => undefined }),
  });
  /* Two steps asking at once both wait for the one start. */
  await Promise.all([runner.start(), runner.start()]);
  await runner.start();
  assert.equal(starts, 1);
  assert.equal(env[SHARED_RUNNER_ENV], '{"port":1}');
  assert.match(said.join("\n"), /started once for the whole run/);
  await runner.stop();
  assert.equal(stops, 1);
  assert.equal(env[SHARED_RUNNER_ENV], undefined);

  const failing = sharedRunnerFor({ plan, settings: { simulator: { app: "com.acme.shop" } }, env: {}, say: (line) => said.push(line), start: async () => Promise.reject(new Error("no booted simulator")) });
  await failing.start();
  assert.match(said.at(-1), /could not be started for the whole run \(no booted simulator\): each step on the phone starts its own/);
});
