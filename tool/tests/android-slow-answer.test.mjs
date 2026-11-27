/**
 * A running emulator that answers too slowly is not "still starting". On the real emulator, under load, `adb shell getprop
 * sys.boot_completed` took longer than its 10 s limit on a phone that had been up for an hour, and the capture stopped with
 * "canvas-phone is still starting", which sent the reader to wait for a boot that had long finished. The answer that never came
 * is now said as such.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import { deviceFor } from "../device/index.mjs";
import { fakeWorld, record } from "./fixtures/device-records/fake-world.mjs";

let world;
before(() => {
  world = fakeWorld();
});
after(() => world.done());

const S = "emulator-5554";
const running = [
  { bin: "adb", args: ["devices"], stdoutFile: record("adb-devices-one.txt") },
  { bin: "adb", args: ["-s", S, "emu", "avd", "name"], stdoutFile: record("emu-avd-name-phone.txt") },
  { bin: "emulator", args: ["-list-avds"], stdoutFile: record("emulator-list-avds.txt") },
];
const phone = () => deviceFor({ emulator: { device: S } }, "android", { env: world.env, pollMs: 1, answerMs: 400 });

test("a boot check that does not answer in time says so, never that the phone is still starting", async () => {
  world.script([...running, { bin: "adb", args: ["-s", S, "shell", "getprop", "sys.boot_completed"], stdoutFile: record("getprop-boot-completed.txt"), delayMs: 2_000 }]);
  const ready = await phone().ready();
  assert.equal(ready.ok, false);
  assert.doesNotMatch(ready.why, /still starting/);
  assert.match(ready.why, /did not answer/);
});

test("a phone that answers 1 is ready, and one that answers nothing is still starting, as before", async () => {
  world.script([...running, { bin: "adb", args: ["-s", S, "shell", "getprop", "sys.boot_completed"], stdoutFile: record("getprop-boot-completed.txt") }]);
  assert.equal((await phone().ready()).ok, true);
  world.script([...running, { bin: "adb", args: ["-s", S, "shell", "getprop", "sys.boot_completed"], stdout: "\n" }]);
  assert.match((await phone().ready()).why, /still starting/);
});
