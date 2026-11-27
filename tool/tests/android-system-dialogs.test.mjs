/**
 * A system dialog over the app at screenshot time. On the real emulator, under load, Android showed "Pixel Launcher isn't
 * responding" over the screen; the window focus then names it (focus-anr.txt: `mCurrentFocus=Window{... u0 Application Not
 * Responding: com.google.android.apps.wellbeing}`, a title with spaces). The shell may close it with the system's own broadcast
 * (close-system-dialogs.txt: `am broadcast -a android.intent.action.CLOSE_SYSTEM_DIALOGS`, which closed it there), so the
 * device layer does that before the picture instead of photographing the dialog.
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
const CLOSE = ["-s", S, "shell", "am", "broadcast", "-a", "android.intent.action.CLOSE_SYSTEM_DIALOGS"];
const shot = { bin: "adb", args: ["-s", S, "exec-out", "screencap", "-p"], stdoutFile: record("shot-android.png") };
const onPhone = () => world.lines().filter((line) => line.startsWith(`adb -s ${S} `) && !/emu avd name/.test(line)).map((line) => line.slice(`adb -s ${S} `.length));

test("the window in front is read whole, a title with spaces included", async () => {
  world.script([...running, { bin: "adb", args: FOCUS, stdoutFile: record("focus-anr.txt") }]);
  assert.equal(await phone().focused(), "Application Not Responding: com.google.android.apps.wellbeing");
});

test("an app-not-responding dialog in front is closed before the screenshot", async () => {
  world.script([...running, { bin: "adb", args: FOCUS, stdoutFile: record("focus-anr.txt"), times: 1 }, { bin: "adb", args: CLOSE, stdoutFile: record("close-system-dialogs.txt") }, { bin: "adb", args: FOCUS, stdoutFile: record("focus-app.txt") }, shot]);
  const taken = await phone().screenshot(path.join(world.dir, "a.png"));
  assert.equal(taken.ok, true, taken.why);
  assert.deepEqual(onPhone(), [
    "shell dumpsys window | grep mCurrentFocus=",
    "shell am broadcast -a android.intent.action.CLOSE_SYSTEM_DIALOGS",
    "shell dumpsys window | grep mCurrentFocus=",
    "exec-out screencap -p",
  ]);
});

test("a dialog that stays is a failed screenshot that names it", async () => {
  world.script([...running, { bin: "adb", args: FOCUS, stdoutFile: record("focus-anr.txt") }, { bin: "adb", args: CLOSE, stdoutFile: record("close-system-dialogs.txt") }, shot]);
  const taken = await phone().screenshot(path.join(world.dir, "b.png"));
  assert.equal(taken.ok, false);
  assert.match(taken.why, /Application Not Responding: com\.google\.android\.apps\.wellbeing/);
  assert.ok(!onPhone().includes("exec-out screencap -p"));
});
