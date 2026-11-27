/**
 * A builder's look on a device app (look-device.mjs, and explore-look.mjs on a device app).
 *
 *   node --test tool/tests/look-device.test.mjs
 *
 * What these tests prove, with a stand-in phone, the fake driver and no simulator:
 *   - Each page of the direction is opened on the phone at the address the round gives it, its steps run, and its picture is
 *     written as <page>.png in the direction's folder; the app is made ready first through the adapter (built only when stale).
 *   - A page the app does not open, the app's own error screen, a failed picture and an app that cannot be made ready are each
 *     one line to fix; the other pages are still photographed.
 *   - The web-only measurements are named as skipped, never silently.
 *   - explore-look.mjs on a device app runs look-device.mjs instead of the craft check, and on the run that would pass only the
 *     option check: no web browser is started for a phone app.
 */
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

import { createFakeDriver, fakeClock } from "../drivers/fake.mjs";
import { AGAIN_CODE, lookRun } from "../explore-look.mjs";
import { DEVICE_NOTE, lookOnDevice } from "../look-device.mjs";

const tree = (label) => ({ nodes: [{ id: "root", label, children: [] }] });

/** A stand-in phone whose screenshot writes a small file and keeps each call. */
function standInPhone({ failOn = [] } = {}) {
  const shots = [];
  return {
    shots,
    device: {
      screenshot: async (file) => {
        shots.push(file);
        if (failOn.some((one) => file.endsWith(one))) return { ok: false, why: "the simulator is busy" };
        writeFileSync(file, "png");
        return { ok: true, w: 402, h: 874 };
      },
    },
    shoot: async (device, file) => {
      const shot = await device.screenshot(file);
      return shot.ok ? { ok: true, stable: true } : shot;
    },
  };
}

const FRAMES = [
  { id: "records-1-by-month", page: "records", label: "Records / 1-by-month", route: "/records?explore=main/records/1-by-month&state=default", steps: [] },
  { id: "detail-1-by-month", page: "detail", label: "Record / 1-by-month", route: "/records/1?explore=main/detail/1-by-month&state=default", steps: [{ click: "Open" }] },
];

test("each page is opened on the phone at its address, its steps run, and its picture written as <page>.png", async () => {
  const shots = mkdtempSync(path.join(tmpdir(), "look-device-"));
  const driver = createFakeDriver({ states: { list: tree("Records"), detail: tree("Record") }, routes: { "/records": "list", "/records/1": "detail" }, clock: fakeClock() });
  const phone = standInPhone();
  const prepared = [];
  const stepsRun = [];
  const result = await lookOnDevice({
    root: shots,
    canvasDir: path.join(shots, "design-canvas"),
    frames: FRAMES,
    shots,
    adapter: { platform: "ios", prepare: async (ctx) => (prepared.push(ctx.root), { rebuilt: false, why: "the Debug build is current" }) },
    device: phone.device,
    driver,
    shoot: phone.shoot,
    steps: async (_driver, steps) => stepsRun.push(steps),
    clock: fakeClock(),
    settleMs: 0,
  });
  assert.deepEqual(result.fixes, []);
  assert.deepEqual(prepared, [shots], "the app is made ready once, before the first page");
  assert.deepEqual(result.pictures, [path.join(shots, "records.png"), path.join(shots, "detail.png")]);
  assert.ok(existsSync(path.join(shots, "detail.png")));
  assert.deepEqual(stepsRun, [[{ click: "Open" }]], "only the page with steps runs them");
  assert.deepEqual(driver.calls.filter((one) => one.op === "open").map((one) => [one.address, one.fresh]), FRAMES.map((one) => [one.route, true]), "each page opened fresh at its address");
  assert.deepEqual(result.notes, [DEVICE_NOTE], "the web-only measurements are named as skipped");
});

test("a page the app does not open, its error screen, or a failed picture is one line to fix; the other pages go on", async () => {
  const shots = mkdtempSync(path.join(tmpdir(), "look-device-"));
  const phone = standInPhone({ failOn: ["third.png"] });
  const frames = [
    { page: "first", label: "First / 1-x", route: "/first", steps: [] },
    { page: "second", label: "Second / 1-x", route: "/second", steps: [] },
    { page: "third", label: "Third / 1-x", route: "/third", steps: [] },
    { page: "fourth", label: "Fourth / 1-x", route: "/fourth", steps: [] },
  ];
  const driver = {
    prepare: async () => undefined,
    open: async ({ address }) => (address === "/first" ? { ok: false, why: "no such route" } : { ok: true }),
    idle: async () => undefined,
    tree: async () => (driver.at === "/second" ? { appError: "Fatal error: index out of range" } : tree("ok")),
    close: async () => undefined,
  };
  const opening = driver.open;
  driver.open = async (args) => ((driver.at = args.address), opening(args));
  const result = await lookOnDevice({ root: shots, canvasDir: shots, frames, shots, device: phone.device, driver, shoot: phone.shoot, steps: async () => undefined, clock: fakeClock(), settleMs: 0 });
  assert.deepEqual(result.fixes, [
    "First / 1-x: the app did not open /first (no such route)",
    "Second / 1-x: the app showed its own error screen: Fatal error: index out of range",
    "Third / 1-x: no picture (the simulator is busy)",
  ]);
  assert.deepEqual(result.pictures, [path.join(shots, "fourth.png")]);
});

test("an app that cannot be made ready is one line to fix, and nothing is opened", async () => {
  const shots = mkdtempSync(path.join(tmpdir(), "look-device-"));
  let opened = 0;
  const result = await lookOnDevice({
    root: shots,
    canvasDir: shots,
    frames: FRAMES,
    shots,
    adapter: { platform: "ios", prepare: async () => ({ rebuilt: false, error: "the build failed in RecordsOption1.swift" }), openDriver: async () => (opened += 1, {}) },
    device: standInPhone().device,
    shoot: async () => ({ ok: true }),
    steps: async () => undefined,
    clock: fakeClock(),
    settleMs: 0,
  });
  assert.deepEqual(result.fixes, ["the app could not be made ready on the phone: the build failed in RecordsOption1.swift"]);
  assert.equal(opened, 0);
});

test("explore-look on a device app photographs on the phone and runs only the option check on the run that would pass", async () => {
  const calls = [];
  const said = [];
  const SHOTS = "/project/design-canvas/evidence/main/built/1-by-month";
  const saved = [`${SHOTS}/records.png`];
  const args = {
    root: "/project",
    canvasDir: "/project/design-canvas",
    slug: "main",
    id: "1-by-month",
    onDevice: true,
    now: () => 1_000_000,
    sleep: async () => undefined,
    ready: () => true,
    say: (line) => said.push(line),
    tool: (name) => `/skill/tool/${name}`,
    pictures: () => saved,
    record: { read: () => ({ hashes: { "records.png": "old" } }), write: () => undefined },
    hashes: () => ({ "records.png": "new" }),
    compare: () => true,
    foundation: async () => [],
    drawn: async () => [],
    passed: () => undefined,
    run: async (command, argv) => {
      const name = path.basename(argv[0]);
      calls.push({ name, argv });
      if (name === "look-device.mjs") return { code: 0, stdout: "CRAFT PASS (1 page(s) photographed on the phone)\n", stderr: `note: ${DEVICE_NOTE}\n` };
      return { code: 0, stdout: "", stderr: "" };
    },
  };
  const result = await lookRun(args);
  assert.equal(result.code, 0, said.join("\n"));
  assert.deepEqual(calls.map((one) => one.name), ["look-device.mjs", "explore-map.mjs", "option-lint.mjs"], "no craft check, no browser, on a phone app");
  assert.deepEqual(calls[0].argv.slice(1), ["--canvas", "main", "--project", "/project", "--direction", "1-by-month", "--shots", SHOTS]);
  assert.ok(said.includes("== the pages on the phone"));
  assert.ok(said.some((one) => one.includes(DEVICE_NOTE)), "the skipped measurements are said");
  assert.ok(said.includes("== checks of the run that would pass: the option check (the craft check measures in a web browser only)"));
  assert.ok(!said.some((one) => one === "== craft check, with Impeccable's detector"));
  assert.notEqual(result.code, AGAIN_CODE);
});

test("the builder brief tells a phone app's builder the look step builds and photographs on the phone", async () => {
  const { briefText } = await import("../explore-brief.mjs");
  const source = readFileSync(new URL("../explore-brief.mjs", import.meta.url), "utf8");
  assert.match(source, /opens each page on the canvas's phone with your option drawn/);
  assert.equal(typeof briefText, "function");
});
