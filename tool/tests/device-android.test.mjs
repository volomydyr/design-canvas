/**
 * The device layer on the Android emulator, against a stand-in `adb` and `emulator` on a PATH that holds nothing else: the exact
 * argument list of every command, values quoted once for the phone's own shell, the refusal when several emulators run, the
 * SystemUI demo-mode status bar, the scale from `wm density`, and one emulator at a time. No Android SDK is needed.
 * The recorded outputs are real, from the canvas-phone AVD (Android 16, API 36) on this Mac: adb-devices-one.txt, emu-avd-name-phone.txt,
 * emulator-list-avds.txt, getprop-boot-completed.txt, wm-*.txt, shot-android.png. Two running at once was not recorded (one
 * emulator at a time): adb-devices-two.txt is the real one-device answer with a second line, and emu-avd-name-tablet.txt the
 * phone's answer with the tablet AVD's name. adb-devices-offline.txt is what adb answered as its daemon started beside a running
 * emulator; adb-devices-none.txt is the answer with no emulator running.
 */
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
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
const PHONE_AVD = "canvas-phone";
const TABLET_AVD = "canvas-tablet";
const devicesOne = { bin: "adb", args: ["devices"], stdoutFile: record("adb-devices-one.txt") };
const devicesTwo = { bin: "adb", args: ["devices"], stdoutFile: record("adb-devices-two.txt") };
const avds = { bin: "emulator", args: ["-list-avds"], stdoutFile: record("emulator-list-avds.txt") };
const avdName = (serial, file) => ({ bin: "adb", args: ["-s", serial, "emu", "avd", "name"], stdoutFile: record(file) });
const booted = (serial) => ({ bin: "adb", args: ["-s", serial, "shell", "getprop", "sys.boot_completed"], stdoutFile: record("getprop-boot-completed.txt") });
const oneRunning = () => [devicesOne, avdName(S, "emu-avd-name-phone.txt"), avds];
const android = (emulator = {}) => deviceFor({ emulator: { app: "com.example.trips", ...emulator } }, "android", { env: world.env, pollMs: 1, bootMs: 5_000 });
const LISTING = ["adb devices", `adb -s ${S} emu avd name`, "emulator -list-avds"];
/** The launcher activity of the fixture app, as `cmd package resolve-activity --brief` names it on the emulator. */
const resolveTrips = {
  bin: "adb",
  args: ["-s", S, "shell", "cmd", "package", "resolve-activity", "--brief", "-a", "android.intent.action.MAIN", "-c", "android.intent.category.LAUNCHER", "com.example.trips"],
  stdoutFile: record("resolve-activity-trips.txt"),
};

test("the list joins the running emulators (adb) with the phones that could start (AVDs), each once", async () => {
  world.script(oneRunning());
  const { ok, devices } = await android().list();
  assert.equal(ok, true);
  assert.deepEqual(world.lines(), LISTING);
  assert.deepEqual(devices, [
    { id: S, name: PHONE_AVD, state: "Booted", booted: true, kind: "phone", serial: S, avd: PHONE_AVD },
    { id: TABLET_AVD, name: TABLET_AVD, state: "Shutdown", booted: false, kind: "tablet", serial: null, avd: TABLET_AVD },
  ]);
});

test("an emulator is picked by serial or AVD name, or as the one running; several running are refused by name", async () => {
  world.script(oneRunning());
  assert.equal((await android({ device: S }).pick()).device.id, S);
  assert.equal((await android({ device: PHONE_AVD }).pick()).device.id, S, "a running AVD is reached by its serial");
  assert.equal((await android({ device: TABLET_AVD }).pick()).device.id, TABLET_AVD, "an AVD that is off is picked by name, to be started");
  assert.equal((await android().pick()).device.id, S, "the only one running");

  world.script([devicesTwo, avdName(S, "emu-avd-name-phone.txt"), avdName("emulator-5556", "emu-avd-name-tablet.txt"), avds]);
  const several = await android().pick();
  assert.equal(several.ok, false);
  assert.match(several.why, /several emulators are running/);
  assert.match(several.why, /canvas-phone \(emulator-5554\)/);
  assert.match(several.why, /canvas-tablet \(emulator-5556\)/);
  assert.match(several.why, /"emulator": \{ "device": "<serial or AVD name>" \}/);

  world.script(oneRunning());
  assert.deepEqual(await android({ device: "Pixel_Nope" }).pick(), { ok: false, code: "missing", why: "no emulator or AVD named Pixel_Nope on this Mac" });
  world.script([{ bin: "adb", args: ["devices"], stdoutFile: record("adb-devices-none.txt") }, avds]);
  const none = await android().pick();
  assert.equal(none.ok, false);
  assert.match(none.why, /no emulator is running/);
  world.script([{ bin: "adb", args: ["devices"], code: 127, stderr: "adb: not found" }]);
  assert.deepEqual(await android().pick(), { ok: false, code: "tools", why: "the Android SDK's adb did not answer (adb devices)" });
});

test("ready: a running emulator that has not finished starting is not ready yet; an AVD that is off names the command", async () => {
  world.script([...oneRunning(), booted(S)]);
  assert.equal((await android({ device: S }).ready()).ok, true);
  world.script([...oneRunning(), { bin: "adb", args: ["-s", S, "shell", "getprop", "sys.boot_completed"], stdout: "\n" }]);
  const starting = await android({ device: S }).ready();
  assert.deepEqual([starting.ok, starting.why], [false, "canvas-phone is still starting"]);
  world.script(oneRunning());
  const off = await android({ device: TABLET_AVD }).ready();
  assert.deepEqual(off, { ok: false, why: "canvas-tablet is not running", fix: "emulator -avd canvas-tablet" });
});

test("each command's exact argument list; a value the phone's shell would split is quoted once for it", async () => {
  world.script([...oneRunning(), resolveTrips, { bin: "adb", args: ["-s", S, "exec-out", "screencap", "-p"], stdoutFile: record("shot-android.png") }]);
  const phone = android({ device: S });
  const shot = path.join(world.dir, "a.png");
  assert.equal((await phone.install("/apps/app-debug.apk")).ok, true);
  assert.equal((await phone.launch("com.example.trips", { extras: { "designcanvas.address": "/trips?canvas=empty&explore=s/q/1", "designcanvas.press": "it's 2" }, fresh: true })).ok, true);
  assert.equal((await phone.launch("com.example.trips")).ok, true);
  assert.equal((await phone.terminate("com.example.trips")).ok, true);
  assert.equal((await phone.openLink("trips://trips/1?canvas=a&b=c", "com.example.trips")).ok, true);
  assert.equal((await phone.openLink("trips://home")).ok, true);
  assert.deepEqual(await phone.screenshot(shot), { ok: true, file: shot, w: 1080, h: 2424 });
  assert.deepEqual(await phone.reverse(8081), { ok: true });
  assert.deepEqual(world.lines().slice(LISTING.length), [
    `adb -s ${S} install -r -t /apps/app-debug.apk`,
    `adb -s ${S} shell cmd package resolve-activity --brief -a android.intent.action.MAIN -c android.intent.category.LAUNCHER com.example.trips`,
    `adb -s ${S} shell am start -W -S -n com.example.trips/.MainActivity --es designcanvas.address '/trips?canvas=empty&explore=s/q/1' --es designcanvas.press 'it'\\''s 2'`,
    `adb -s ${S} shell am start -W -n com.example.trips/.MainActivity`,
    `adb -s ${S} shell am force-stop com.example.trips`,
    `adb -s ${S} shell am start -W -a android.intent.action.VIEW -d 'trips://trips/1?canvas=a&b=c' -p com.example.trips`,
    `adb -s ${S} shell am start -W -a android.intent.action.VIEW -d trips://home`,
    `adb -s ${S} shell dumpsys window | grep mCurrentFocus=`,
    `adb -s ${S} exec-out screencap -p`,
    `adb -s ${S} reverse tcp:8081 tcp:8081`,
  ]);
  assert.ok(existsSync(shot));
});

test("failures the tools report on their output are failures: am start's Error line, a screencap that is not a picture", async () => {
  world.script([
    ...oneRunning(),
    { bin: "adb", args: ["-s", S, "shell", "am", "start"], prefix: true, stdout: "Starting: Intent { act=android.intent.action.VIEW }\nError: Activity not started, unable to resolve Intent\n" },
    { bin: "adb", args: ["-s", S, "exec-out", "screencap", "-p"], stdout: "error: device offline\n" },
  ]);
  const phone = android({ device: S });
  const link = await phone.openLink("nope://x");
  assert.deepEqual([link.ok, link.why], [false, "Error: Activity not started, unable to resolve Intent"]);
  const shot = await phone.screenshot(path.join(world.dir, "b.png"));
  assert.equal(shot.ok, false);
  assert.match(shot.why, /not a PNG/);
});

test("what Android has no use for: launch arguments and environment are refused; the data snapshot waits for a later version", async () => {
  world.script(oneRunning());
  const phone = android({ device: S });
  const args = await phone.launch("com.example.trips", { args: ["-x"] });
  assert.equal(args.ok, false);
  assert.match(args.why, /extras/);
  assert.equal((await phone.launch("com.example.trips", { env: { A: "1" } })).ok, false);
  assert.equal((await phone.dataSnapshot()).ok, false);
  assert.equal((await phone.dataRestore()).ok, false);
  const expo = await phone.prepareExpoGo();
  assert.equal(expo.ok, true);
  assert.ok(expo.skipped);
  assert.deepEqual(world.lines(), [], "none of them ran a command");
});

test("the scale is wm density over 160, an override winning; the size in dp comes from wm size", async () => {
  const size = { bin: "adb", args: ["-s", S, "shell", "wm", "size"], stdoutFile: record("wm-size.txt") };
  world.script([...oneRunning(), { bin: "adb", args: ["-s", S, "shell", "wm", "density"], stdoutFile: record("wm-density.txt") }, size]);
  assert.deepEqual(await android({ device: S }).scale(), { ok: true, scale: 2.625, pixels: { w: 1080, h: 2424 }, points: { w: 411, h: 923 } });
  assert.deepEqual(world.lines().slice(LISTING.length), [`adb -s ${S} shell wm density`, `adb -s ${S} shell wm size`]);
  world.script([...oneRunning(), { bin: "adb", args: ["-s", S, "shell", "wm", "density"], stdoutFile: record("wm-density-override.txt") }, size]);
  assert.equal((await android({ device: S }).scale()).scale, 3);
});

test("the status bar: SystemUI demo mode at 09:41 with full battery and bars, and the earlier setting given back", async () => {
  world.script([...oneRunning(), { bin: "adb", args: ["-s", S, "shell", "settings", "get", "global", "sysui_demo_allowed"], stdout: "null\n" }]);
  const phone = android({ device: S });
  assert.equal((await phone.quietStatusBar()).ok, true);
  assert.equal((await phone.restoreStatusBar()).ok, true);
  const demo = `adb -s ${S} shell am broadcast -a com.android.systemui.demo -e command`;
  assert.deepEqual(world.lines().slice(LISTING.length), [
    `adb -s ${S} shell settings get global sysui_demo_allowed`,
    `adb -s ${S} shell settings put global sysui_demo_allowed 1`,
    `${demo} enter`,
    `${demo} clock -e hhmm 0941`,
    `${demo} battery -e level 100 -e plugged false`,
    `${demo} network -e wifi show -e level 4`,
    `${demo} network -e mobile show -e datatype none -e level 4`,
    `${demo} notifications -e visible false`,
    `${demo} exit`,
    `adb -s ${S} shell settings delete global sysui_demo_allowed`,
  ]);
});

test("boot starts the AVD and waits for the phone to finish starting; it is then reached by its serial", async () => {
  world.script([
    { bin: "adb", args: ["devices"], stdoutFile: record("adb-devices-none.txt"), times: 2 },
    devicesOne,
    avdName(S, "emu-avd-name-phone.txt"),
    avds,
    { bin: "adb", args: ["-s", S, "shell", "getprop", "sys.boot_completed"], stdout: "\n", times: 1 },
    booted(S),
  ]);
  const phone = android({ device: PHONE_AVD });
  const started = await phone.boot();
  assert.equal(started.ok, true, started.why);
  assert.equal(started.started, true);
  assert.equal(started.device.id, S);
  assert.equal(phone.id, S, "later commands go to the started emulator");
  const lines = world.lines();
  assert.ok(lines.includes(`emulator -avd ${PHONE_AVD} -no-snapshot-save`), "started detached, its window its own");
  assert.equal(lines.filter((line) => line === `adb -s ${S} shell getprop sys.boot_completed`).length, 2, "watched until it says 1");
});

test("one emulator at a time: starting another while one runs is refused, naming the one to stop", async () => {
  world.script(oneRunning());
  const refused = await android({ device: TABLET_AVD }).boot();
  assert.equal(refused.ok, false);
  assert.match(refused.why, /canvas-phone \(emulator-5554\) is running/);
  assert.match(refused.why, /adb -s emulator-5554 emu kill/);
  assert.ok(!world.lines().some((line) => line.startsWith("emulator -avd")));
  world.script([...oneRunning(), booted(S)]);
  assert.equal((await android({ device: S }).boot()).started, false, "the running one is already started");
});

test("the window is the emulator's own; no Mac app is opened for it", async () => {
  world.script(oneRunning());
  const phone = android({ device: S });
  assert.equal((await phone.window()).ok, true);
  assert.equal((await phone.front()).ok, true);
  assert.deepEqual(await phone.shown(), []);
  assert.ok(!world.lines().some((line) => line.startsWith("open ")));
});
