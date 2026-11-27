/**
 * Starting an app on the Android emulator, against answers recorded on a real emulator (canvas-phone, Android 16, API 36):
 *
 *   am-start-unresolved.txt      `am start -W -a android.intent.action.MAIN -c android.intent.category.LAUNCHER -p <package>`:
 *                                an implicit start needs the DEFAULT category, which a launcher activity does not declare, so
 *                                Android refuses it ("unable to resolve Intent") for every app
 *   resolve-activity-launcher.txt   `cmd package resolve-activity --brief -a ...MAIN -c ...LAUNCHER <package>`: the launcher
 *                                activity, its component on the last line
 *   resolve-activity-none.txt    the same for a package that is not installed: "No activity found", exit 0
 *   am-start-component.txt       `am start -W -S -n <component> --es ...`: the app started cold at its launcher activity
 *
 * So the device layer finds the launcher activity once per app and starts it by its component.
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
const APP = "com.example.tripplanner";
const COMPONENT = "com.example.tripplanner/com.example.trips.MainActivity";
const RESOLVE = ["-s", S, "shell", "cmd", "package", "resolve-activity", "--brief", "-a", "android.intent.action.MAIN", "-c", "android.intent.category.LAUNCHER"];
const android = () => deviceFor({ emulator: { app: APP, device: S } }, "android", { env: world.env, pollMs: 1, bootMs: 5_000 });
const running = [
  { bin: "adb", args: ["devices"], stdoutFile: record("adb-devices-one.txt") },
  { bin: "adb", args: ["-s", S, "emu", "avd", "name"], stdoutFile: record("emu-avd-name-phone.txt") },
  { bin: "emulator", args: ["-list-avds"], stdoutFile: record("emulator-list-avds.txt") },
];
const answers = (resolved = "resolve-activity-launcher.txt") => [
  ...running,
  { bin: "adb", args: [...RESOLVE, "*"], stdoutFile: record(resolved) },
  { bin: "adb", args: ["-s", S, "shell", "am", "start", "-W", "-S", "-n"], prefix: true, stdoutFile: record("am-start-component.txt") },
  { bin: "adb", args: ["-s", S, "shell", "am", "start", "-W", "-n"], prefix: true, stdoutFile: record("am-start-component.txt") },
  /* What the emulator answers a start by package with the launcher category: refused for every app. */
  { bin: "adb", args: ["-s", S, "shell", "am", "start"], prefix: true, stdoutFile: record("am-start-unresolved.txt") },
];
const starts = () => world.lines().filter((line) => / shell (am start|cmd package resolve-activity) /.test(line));

test("the app starts at its launcher activity, found by resolve-activity and started by its component", async () => {
  world.script(answers());
  const phone = android();
  const started = await phone.launch(APP, { extras: { "designcanvas.address": "/trips?canvas=empty" }, fresh: true });
  assert.deepEqual(started, { ok: true });
  assert.deepEqual(starts(), [
    `adb -s ${S} shell cmd package resolve-activity --brief -a android.intent.action.MAIN -c android.intent.category.LAUNCHER ${APP}`,
    `adb -s ${S} shell am start -W -S -n ${COMPONENT} --es designcanvas.address '/trips?canvas=empty'`,
  ]);
});

test("the launcher activity is looked up once per app: a second start goes straight to the component", async () => {
  world.script(answers());
  const phone = android();
  assert.equal((await phone.launch(APP, { fresh: true })).ok, true);
  assert.equal((await phone.launch(APP)).ok, true);
  assert.deepEqual(starts(), [
    `adb -s ${S} shell cmd package resolve-activity --brief -a android.intent.action.MAIN -c android.intent.category.LAUNCHER ${APP}`,
    `adb -s ${S} shell am start -W -S -n ${COMPONENT}`,
    `adb -s ${S} shell am start -W -n ${COMPONENT}`,
  ]);
});

test("an app the emulator has no launcher activity for is refused by name, before anything starts", async () => {
  world.script(answers("resolve-activity-none.txt"));
  const started = await android().launch("com.example.nope", { fresh: true });
  assert.equal(started.ok, false);
  assert.match(started.why, /com\.example\.nope/);
  assert.match(started.why, /no launcher activity/);
  assert.ok(!starts().some((line) => / am start /.test(line)), "nothing is started");
});
