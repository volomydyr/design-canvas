/**
 * A picture of the system over the app. On the real emulator every frame of one canvas came out as the Quick Settings panel
 * pulled down over the app: the claims passed (they are read from the app's own semantics, which the panel does not hide), so
 * only the pictures were wrong. The panel takes the window focus (`dumpsys window`: `mCurrentFocus=... NotificationShade`,
 * focus-shade.txt, recorded with the panel open; focus-app.txt with the app in front), so the device layer closes it
 * (`cmd statusbar collapse`) before a screenshot, and the picture is the app's.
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
const phone = () => deviceFor({ emulator: { app: "com.example.tripplanner", device: S } }, "android", { env: world.env, pollMs: 1, bootMs: 5_000 });
const running = [
  { bin: "adb", args: ["devices"], stdoutFile: record("adb-devices-one.txt") },
  { bin: "adb", args: ["-s", S, "emu", "avd", "name"], stdoutFile: record("emu-avd-name-phone.txt") },
  { bin: "emulator", args: ["-list-avds"], stdoutFile: record("emulator-list-avds.txt") },
];
const FOCUS = ["-s", S, "shell", "dumpsys", "window", "|", "grep", "mCurrentFocus="];
const shot = { bin: "adb", args: ["-s", S, "exec-out", "screencap", "-p"], stdoutFile: record("shot-android.png") };
const onPhone = () => world.lines().filter((line) => line.startsWith(`adb -s ${S} `)).map((line) => line.slice(`adb -s ${S} `.length));

test("the Quick Settings panel over the app is closed before the screenshot", async () => {
  world.script([...running, { bin: "adb", args: FOCUS, stdoutFile: record("focus-shade.txt"), times: 1 }, { bin: "adb", args: FOCUS, stdoutFile: record("focus-app.txt") }, shot]);
  const taken = await phone().screenshot(path.join(world.dir, "a.png"));
  assert.equal(taken.ok, true, taken.why);
  assert.deepEqual(onPhone().filter((line) => !/emu avd name/.test(line)), [
    "shell dumpsys window | grep mCurrentFocus=",
    "shell cmd statusbar collapse",
    "shell dumpsys window | grep mCurrentFocus=",
    "exec-out screencap -p",
  ]);
});

test("with the app in front the screenshot is taken at once", async () => {
  world.script([...running, { bin: "adb", args: FOCUS, stdoutFile: record("focus-app.txt") }, shot]);
  const taken = await phone().screenshot(path.join(world.dir, "b.png"));
  assert.equal(taken.ok, true, taken.why);
  assert.deepEqual(onPhone().filter((line) => !/emu avd name/.test(line)), ["shell dumpsys window | grep mCurrentFocus=", "exec-out screencap -p"]);
});

test("a panel that will not close is a failed screenshot, never a picture of the panel", async () => {
  world.script([...running, { bin: "adb", args: FOCUS, stdoutFile: record("focus-shade.txt") }, shot]);
  const taken = await phone().screenshot(path.join(world.dir, "c.png"));
  assert.equal(taken.ok, false);
  assert.match(taken.why, /Quick Settings|notification/i);
  assert.ok(!onPhone().includes("exec-out screencap -p"), "no picture is taken");
});
