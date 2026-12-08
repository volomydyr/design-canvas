/**
 * A sheet still sliding in when the device capture judges its press origins: the driver's idle does not see an animation the
 * native side runs, so the capture reads the tree again until two readings of the origins' positions agree, and judges them
 * then. A screen that never holds still fails with its measurement and says it was still moving. The web origin check
 * (`measureOrigins` in shoot.mjs) reads a missed origin again the same way.
 *
 * No simulator or browser: the fake driver on an in-memory phone, and a stand-in page.
 *
 *   node --test tool/tests/device-r26-resting.test.mjs
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { captureDevice, positionsOf, REST_CAP_MS, restingTree } from "../capture-device.mjs";
import { createFakeDriver, fakeClock } from "../drivers/fake.mjs";
import { judgeOrigins, measureOrigins } from "../shoot.mjs";

const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

const node = (id, role, label, box) => ({ id, tag: null, role, label, value: null, hint: null, box, actions: role === "button" ? ["tap"] : [], enabled: true, selected: false, focused: false, surface: null });
/** The model sheet at a horizontal offset: the segment "Male" slides in from the right with the sheet. */
const sheetAt = (dx) => ({
  route: "/media",
  surfaces: [],
  nodes: [node("t", "heading", "Choose a Model", { x: 16 + dx, y: 120, w: 200, h: 30 }), node("m", "button", "Male", { x: 200 + dx, y: 195, w: 179, h: 44 })],
});

const FLOWS = `export const MAIN = {
  title: "Media",
  viewport: { w: 402, h: 874 },
  flows: [
    {
      id: "media",
      title: "Media",
      screens: [
        { id: "choose-a-model", label: "Choose a Model", route: "/media", expect: ["Choose a Model"] },
        { id: "male", label: "Male", route: "/media/male" },
      ],
      edges: [{ from: "choose-a-model", to: "male", origin: "Male" }],
    },
  ],
};
`;

function project() {
  const root = mkdtempSync(path.join(tmpdir(), "device-r26-resting-"));
  made.push(root);
  const write = (file, text) => {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), text);
  };
  write("package.json", JSON.stringify({ name: "media", private: true }));
  write("design-canvas/settings.json", JSON.stringify({ simulator: { driver: "xcuitest", app: "com.example.media", device: "PHONE-1", settle: 0 } }));
  write("design-canvas/project/flows.ts", FLOWS);
  return { root, canvasDir: path.join(root, "design-canvas") };
}

const png = (w, h, tag) => {
  const head = Buffer.alloc(24);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(head, 0);
  head.writeUInt32BE(13, 8);
  head.write("IHDR", 12, "ascii");
  head.writeUInt32BE(w, 16);
  head.writeUInt32BE(h, 20);
  return Buffer.concat([head, Buffer.from(tag)]);
};
/** A phone whose every picture is the same, 402x874 points at 3 pixels per point. */
const phone = () => ({
  platform: "ios",
  label: "the iOS Simulator",
  calls: [],
  async ready() {
    return { ok: true, device: { id: "PHONE-1", name: "iPhone 17 Pro", booted: true } };
  },
  async quietStatusBar() {
    return { ok: true };
  },
  async restoreStatusBar() {
    return { ok: true };
  },
  async scale() {
    return { ok: true, scale: 3 };
  },
  async screenshot(file) {
    writeFileSync(file, png(1206, 2622, "still"));
    return { ok: true, file, w: 1206, h: 2622 };
  },
  async terminate() {
    return { ok: true };
  },
  async window() {
    return { ok: true };
  },
  async front() {
    return { ok: true };
  },
});
const copyPictures = async (from, to, small) => {
  writeFileSync(to, readFileSync(from));
  writeFileSync(small, readFileSync(from));
};

test("a sheet sliding in is judged where it comes to rest, not where the idle left it", async () => {
  const { root, canvasDir } = project();
  /* Each reading of the tree moves the sheet on, until it rests at offset 0: 80, 20, then 0 for good. */
  const driver = createFakeDriver({
    states: { s160: sheetAt(160), s80: sheetAt(80), s20: sheetAt(20), rest: sheetAt(0) },
    routes: { "/media": "s160", "/media/male": "rest" },
    later: { s160: { reads: 0, go: "s80" }, s80: { reads: 0, go: "s20" }, s20: { reads: 0, go: "rest" } },
  });
  const result = await captureDevice({ root, canvasDir, slug: "main", device: phone(), driver, clock: fakeClock(), log: () => {}, writePictures: copyPictures, platform: "ios" });
  assert.deepEqual(result.failures, []);
  const shots = Object.fromEntries(JSON.parse(readFileSync(path.join(canvasDir, "shots", "main", "manifest.json"), "utf8")).shots.map((one) => [one.screenId, one]));
  assert.deepEqual(shots["choose-a-model"].origins, [{ to: "male", origin: "Male", x: 200, y: 195, w: 179, h: 44 }]);
});

test("a screen still moving at the cap fails with its measurement and says it was still moving", async () => {
  const { root, canvasDir } = project();
  /* Two states that swap on every reading: the sheet never holds still. */
  const driver = createFakeDriver({
    states: { a: sheetAt(150), b: sheetAt(140) },
    routes: { "/media": "a", "/media/male": "a" },
    later: { a: { reads: 0, go: "b" }, b: { reads: 0, go: "a" } },
  });
  const result = await captureDevice({ root, canvasDir, slug: "main", device: phone(), driver, clock: fakeClock(), log: () => {}, writePictures: copyPictures, platform: "ios", only: ["choose-a-model"] });
  const line = result.failures.find((one) => one.startsWith("choose-a-model:"));
  assert.ok(line, result.failures.join("\n"));
  assert.match(line, /origin "Male" \(edge to male\) sits inside the captured picture, and it measured at \d+,195 179x44 on a 402x874 shot \(its positions were still changing after \d+\.\d s\)/);
});

test("restingTree: equal positions end the wait at once; a failed read keeps the last good tree; the cap holds", async () => {
  const clock = fakeClock();
  const still = sheetAt(0);
  const once = await restingTree(async () => sheetAt(0), still, clock, { specs: ["Male"] });
  assert.equal(once.resting, true);
  assert.equal(once.waitedMs, 250);

  const broken = await restingTree(async () => null, still, fakeClock(), { specs: ["Male"] });
  assert.equal(broken.resting, false);
  assert.equal(broken.tree, still);

  let dx = 0;
  const moving = await restingTree(async () => sheetAt((dx += 10)), still, fakeClock(), { specs: ["Male"] });
  assert.equal(moving.resting, false);
  assert.ok(moving.waitedMs >= REST_CAP_MS && moving.waitedMs < REST_CAP_MS + 300, String(moving.waitedMs));
});

test("positionsOf compares only the nodes the origins name, so a spinner elsewhere does not keep the frame waiting", () => {
  const a = sheetAt(0);
  const b = { ...a, nodes: [...a.nodes, node("sp", "image", "Loading", { x: 10, y: 10, w: 20, h: 20 })] };
  const c = { ...a, nodes: [...a.nodes, node("sp", "image", "Loading", { x: 12, y: 10, w: 20, h: 20 })] };
  assert.equal(positionsOf(b, ["Male"]), positionsOf(c, ["Male"]));
  assert.notEqual(positionsOf(b, []), positionsOf(c, []));
  /* An origin not on the screen yet: every node counts, so a screen still arriving is waited for. */
  assert.notEqual(positionsOf(b, ["Female"]), positionsOf(c, ["Female"]));
});

/* ------------------------------------------------------------------ the web check */

/** A stand-in page whose origin readings follow `xs` (one per reading, the last repeated). */
function page(xs) {
  let at = 0;
  const waits = [];
  return {
    waits,
    locator: () => ({
      evaluateAll: async () => {
        const x = xs[Math.min(at, xs.length - 1)];
        at += 1;
        return { count: 1, x, y: 195, w: 179, h: 44 };
      },
    }),
    waitForTimeout: async (ms) => {
      waits.push(ms);
    },
  };
}
const AT = { view: { x: 0, y: 0 }, width: 402, height: 874, wholePage: false };
const WANTED = [{ to: "male", origin: "Male" }];

test("web: an origin outside the picture is read again until two readings agree, then judged", async () => {
  const sliding = page([349, 260, 200, 200]);
  const measured = await measureOrigins(sliding, WANTED, AT);
  assert.deepEqual(measured.misses, []);
  assert.deepEqual(measured.origins, [{ to: "male", origin: "Male", x: 200, y: 195, w: 179, h: 44 }]);
  assert.equal(sliding.waits.length, 3);
});

test("web: an origin inside the picture costs no second reading; one truly outside still fails", async () => {
  const still = page([200]);
  assert.deepEqual((await measureOrigins(still, WANTED, AT)).misses, []);
  assert.equal(still.waits.length, 0);

  const outside = page([349]);
  const measured = await measureOrigins(outside, WANTED, AT);
  assert.equal(measured.misses.length, 1);
  assert.match(measured.misses[0].claim, /measured at 349,195 179x44 on a 402x874 shot$/);
  assert.deepEqual(judgeOrigins(WANTED, [{ count: 0 }], AT).misses[0].claim, 'origin "Male" (edge to male) resolves to exactly one visible place, and it resolved to 0');
});
