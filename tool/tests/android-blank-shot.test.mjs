/**
 * A screenshot taken before the emulator drew anything. On the real emulator under load the trips frame was photographed as one
 * black picture (shot-android-black.png, that frame: 1080 x 2424, every pixel 0,0,0, status bar included) while its claims
 * passed, since they are read from the app's semantics, which exist before the display shows them; two black pictures in a row
 * also count as "stable". A whole screen of one color is no app's screen (its status bar alone draws icons), so the device layer
 * takes the picture again, and says so when the screen stays blank.
 */
import assert from "node:assert/strict";
import path from "node:path";
import { after, before, test } from "node:test";

import { deviceFor } from "../device/index.mjs";
import { fakeWorld, record } from "./fixtures/device-records/fake-world.mjs";

let world;
before(() => {
  world = fakeWorld();
});
after(() => world.done());

const S = "emulator-5554";
const phone = () => deviceFor({ emulator: { device: S } }, "android", { env: world.env, pollMs: 1 });
const running = [
  { bin: "adb", args: ["devices"], stdoutFile: record("adb-devices-one.txt") },
  { bin: "adb", args: ["-s", S, "emu", "avd", "name"], stdoutFile: record("emu-avd-name-phone.txt") },
  { bin: "emulator", args: ["-list-avds"], stdoutFile: record("emulator-list-avds.txt") },
];
const SHOT = ["-s", S, "exec-out", "screencap", "-p"];
const shots = () => world.lines().filter((line) => line.endsWith("exec-out screencap -p")).length;

test("a black screen is photographed again until the app shows", async () => {
  world.script([...running, { bin: "adb", args: SHOT, stdoutFile: record("shot-android-black.png"), times: 2 }, { bin: "adb", args: SHOT, stdoutFile: record("shot-android.png") }]);
  const taken = await phone().screenshot(path.join(world.dir, "a.png"));
  assert.equal(taken.ok, true, taken.why);
  assert.equal(shots(), 3);
});

test("a screen that stays one color is a failed screenshot", async () => {
  world.script([...running, { bin: "adb", args: SHOT, stdoutFile: record("shot-android-black.png") }]);
  const taken = await phone().screenshot(path.join(world.dir, "b.png"));
  assert.equal(taken.ok, false);
  assert.match(taken.why, /one color|nothing drawn/);
});

test("an app's screen is taken once", async () => {
  world.script([...running, { bin: "adb", args: SHOT, stdoutFile: record("shot-android.png") }]);
  assert.equal((await phone().screenshot(path.join(world.dir, "c.png"))).ok, true);
  assert.equal(shots(), 1);
});
