/**
 * The device Open pass across the phones a canvas was photographed on (`openOnDevices`, device/open-devices.mjs): each frame on the
 * device its picture was taken on, one device at a time, the passes combined; a device that is off, missing or without the app
 * makes its frames wait, named once with the command that proves them. Stubbed device list and passes, no simulator.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { openOnDevices } from "../device/open-devices.mjs";

const DUO = { id: "DUO-1", name: "iPhone Duo", booted: true };
const FOLDED = { id: "DUO-2", name: "iPhone Duo iOS27", booted: true };
const PRO = { id: "PRO-1", name: "iPhone 17 Pro", booted: true };
const OLD_PRO = { id: "PRO-0", name: "iPhone 17 Pro", booted: false };

/** A settings layer over these devices; `pick` answers the settings' phone, as the real layers do. */
const layerOf = (devices, home = "DUO-1") => ({
  list: async () => ({ ok: true, devices }),
  pick: async (wanted) => {
    const device = devices.find((one) => one.id === (wanted && wanted !== "booted" ? wanted : home));
    return device ? { ok: true, device, devices } : { ok: false, why: `no simulator ${wanted}` };
  },
});
const frames = [
  ["home-open", "iPhone Duo"],
  ["list-open", "iPhone Duo"],
  ["home-folded", "iPhone Duo iOS27"],
  ["home-pro", "iPhone 17 Pro"],
  ["legacy", null],
];
const screens = frames.map(([id]) => ({ id }));
const shotOf = new Map(frames.map(([id, device]) => [id, device ? { screenId: id, device } : { screenId: id }]));
const command = (id) => `node check-canvas.mjs --canvas main --device ${id}`;
/** A pass that proves what it is handed, or fails to start on the devices named in `off` (the app not there). */
const passes = (off = {}) => {
  const calls = [];
  const prove = async (id, list) => {
    calls.push([id, list.map((one) => one.id)]);
    if (off[id]) return { clean: [], byId: new Map(), failed: `the Open pass could not reach the app on the device: ${off[id]}; the frames waiting for it keep waiting` };
    return { clean: list.map((one) => one.id), byId: new Map(list.map((one) => [one.id, []])), failed: null };
  };
  return { calls, prove };
};

test("three devices, all running: each frame on its own device, one device after another, the passes combined", async () => {
  const { calls, prove } = passes();
  const out = await openOnDevices({ screens, shotOf, layer: layerOf([DUO, FOLDED, PRO, OLD_PRO]), wanted: "DUO-1", prove, command });
  assert.deepEqual(calls, [
    ["DUO-1", ["home-open", "list-open", "legacy"]],
    ["DUO-2", ["home-folded"]],
    ["PRO-1", ["home-pro"]],
  ]);
  assert.deepEqual(out.clean.sort(), ["home-folded", "home-open", "home-pro", "legacy", "list-open"]);
  assert.equal(out.failed, null);
  assert.deepEqual(out.waiting, []);
});

test("before each device's pass the app is stopped on the other devices, so the copy on the device being proved holds the connection", async () => {
  const order = [];
  const { prove } = passes();
  const out = await openOnDevices({
    screens,
    shotOf,
    layer: layerOf([DUO, FOLDED, PRO]),
    wanted: "DUO-1",
    prove: async (id, list) => (order.push(`prove ${id}`), prove(id, list)),
    release: async (id) => order.push(`stop ${id}`),
    command,
  });
  assert.deepEqual(order, ["stop DUO-2", "stop PRO-1", "prove DUO-1", "stop DUO-1", "stop PRO-1", "prove DUO-2", "stop DUO-1", "stop DUO-2", "prove PRO-1"]);
  assert.match(out.notes[0], /^open: the frames were proved one device at a time \(iPhone Duo, iPhone Duo iOS27, iPhone 17 Pro\), the app stopped on the others meanwhile/);
});

test("one device not running: its frames wait, named once with the command that proves them; the others are proved", async () => {
  const { calls, prove } = passes();
  const out = await openOnDevices({ screens, shotOf, layer: layerOf([DUO, { ...FOLDED, booted: false }, PRO]), wanted: "DUO-1", prove, command });
  assert.deepEqual(calls.map(([id]) => id), ["DUO-1", "PRO-1"]);
  assert.deepEqual(out.waiting, [
    "open: 1 frame(s) photographed on iPhone Duo iOS27 wait: that simulator is not running. Start it and the app on it, then prove them with node check-canvas.mjs --canvas main --device DUO-2 (home-folded)",
  ]);
  assert.ok(!out.clean.includes("home-folded") && !out.byId.has("home-folded"), "a waiting frame is neither passed nor failed");
  const gone = await openOnDevices({ screens, shotOf, layer: layerOf([DUO, FOLDED]), wanted: "DUO-1", prove: passes().prove, command });
  assert.deepEqual(gone.waiting, ["open: 1 frame(s) photographed on iPhone 17 Pro wait: no simulator of that name is on this machine (home-pro)"]);
});

test("the app connected on another device than the settings one: the settings phone's frames wait, the other's are proved", async () => {
  const refusal = "the app connected to the canvas runs on iPhone 17 Pro (PRO-1), not on iPhone Duo (DUO-1), the simulator being photographed";
  const { prove } = passes({ "DUO-1": refusal, "DUO-2": "it did not connect within 90 s" });
  const out = await openOnDevices({ screens, shotOf, layer: layerOf([DUO, FOLDED, PRO]), wanted: "DUO-1", prove, command });
  assert.deepEqual(out.clean, ["home-pro"]);
  assert.equal(out.failed, null, "a phone the app is not on is waited for, not failed");
  assert.equal(out.waiting.length, 2);
  assert.match(out.waiting[0], /^open: 3 frame\(s\) photographed on iPhone Duo wait: the Open pass could not reach the app on the device: the app connected to the canvas runs on iPhone 17 Pro.*With the app running there, prove them with node check-canvas.mjs --canvas main --device DUO-1 \(home-open, list-open, legacy\)$/);
  assert.ok(!out.waiting[0].includes("keep waiting"));
});

test("--device proves only that device's frames; one device alone keeps today's pass, a pass that cannot start failing it", async () => {
  const { calls, prove } = passes();
  const out = await openOnDevices({ screens, shotOf, layer: layerOf([DUO, FOLDED, PRO]), wanted: "DUO-1", only: "DUO-2", prove, command });
  assert.deepEqual(calls, [["DUO-2", ["home-folded", "legacy"]]], "a frame that records no device goes to the one --device names, as before");
  assert.equal(out.waiting.length, 2);
  assert.match(out.waiting[0], /photographed on iPhone Duo wait for the check on it, which proves them with .*--device DUO-1/);
  const lone = [{ id: "a" }, { id: "b" }];
  const one = await openOnDevices({ screens: lone, shotOf: new Map(lone.map(({ id }) => [id, { device: "iPhone Duo" }])), layer: layerOf([DUO]), wanted: "DUO-1", prove: passes({ "DUO-1": "not ready" }).prove, command });
  assert.match(one.failed, /could not reach the app/);
  assert.deepEqual(one.waiting, []);
});

test("the Open line counts only the frames visited; frames that wait for their device are said in the same line", async () => {
  const { describeLive } = await import("../live-pass.mjs");
  const choice = { visit: [{ id: "a" }, { id: "b" }, { id: "c" }, { id: "d" }], eligible: 4, why: "every frame (--live-all)", left: 0, mode: "all" };
  assert.equal(describeLive(choice), "4 of 4 live Open destination(s) visited: every frame (--live-all)", "nothing waits: the line as it always was");
  assert.equal(describeLive(choice, { waiting: 2 }), "2 of 4 live Open destination(s) visited, 2 wait for their device: every frame (--live-all)");
  const out = await openOnDevices({ screens, shotOf, layer: layerOf([DUO, { ...FOLDED, booted: false }, PRO]), wanted: "DUO-1", prove: passes({ "PRO-1": "no app" }).prove, command });
  assert.deepEqual(out.waitingIds.sort(), ["home-folded", "home-pro"], "the frames of the device that is off and of the one without the app");
});

test("snap's verdict: ready as before when nothing waits; with frames waiting, ready with what is not proved and the command that proves it", async () => {
  const { snapVerdict } = await import("../snap.mjs");
  const ok = { status: 0 };
  const clean = { status: 0, output: "4 frame(s) checked on main in 12.0s\n\nnotes:\n  - open: 4 of 4 live Open destination(s) visited: every frame\n\nPASS" };
  assert.equal(snapVerdict({ results: [{ slug: "main", capture: ok, check: clean }] }).line, "READY FOR REVIEW (check: PASS)");
  const waiting = {
    status: 0,
    output: [
      "4 frame(s) checked on main in 31.6s",
      "",
      "notes:",
      "  - open: 2 frame(s) photographed on Phone B wait: that simulator is not running. Start it and the app on it, then prove them with node tool/check-canvas.mjs --canvas main --device B-1 (about-credits, reviews)",
      "  - open: 2 of 4 live Open destination(s) visited, 2 wait for their device: every frame (--live-all)",
      "",
      "PASS, but the Open of 2 frame(s) is not proved yet: they wait for their device (see the notes)",
    ].join("\n"),
  };
  const verdict = snapVerdict({ results: [{ slug: "main", capture: ok, check: waiting }] });
  assert.equal(verdict.ready, true);
  assert.equal(
    verdict.line,
    "READY FOR REVIEW, but the Open of 2 frame(s) is not proved yet: they wait for their device; prove them with node tool/check-canvas.mjs --canvas main --device B-1 (check: PASS, but the Open of 2 frame(s) is not proved yet: they wait for their device (see the notes))",
  );
});
