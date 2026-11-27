/**
 * The device layer on the iOS Simulator, against a stand-in `xcrun` (and `open`, `pgrep`, `ps`, `plutil`) on a PATH that holds
 * nothing else: the exact argument list of every command, the refusal when several phones are booted, the fixed status bar, one
 * boot at a time, and Open's command sequence, unchanged from before the device layer. No simulator is started.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";

import { deviceFor } from "../device/index.mjs";
import { openInSimulator } from "../server/simulator.mjs";
import { fakeWorld, record, simList } from "./fixtures/device-records/fake-world.mjs";

const PRO = "9F3C924F-1ED9-48D0-928B-546CAFD6FAEB"; // iPhone 17 Pro, iOS 26.4
const SEVENTEEN = "27AE74C0-6948-4678-A7FD-9C7A2299DB66"; // iPhone 17, iOS 26.4
const IPAD = "30CF46D6-9DB8-45C3-9297-73BE8A0F86C3"; // iPad Pro 13-inch (M5), iOS 26.4
const LIST = ["simctl", "list", "devices", "available", "--json"];

let world;
let viewers;
before(() => {
  world = fakeWorld();
  viewers = mkdtempSync(path.join(tmpdir(), "canvas-viewers-"));
  mkdirSync(path.join(viewers, "DeviceHub.app"));
});
after(() => {
  world.done();
  rmSync(viewers, { recursive: true, force: true });
});
const listed = (...booted) => ({ bin: "xcrun", args: LIST, stdout: simList(...booted) });
const ios = (simulator = {}, more = {}) =>
  deviceFor({ simulator: { linkBase: "myapp://", ...simulator } }, "ios", { env: world.env, deviceHub: path.join(viewers, "DeviceHub.app"), simulatorApp: path.join(viewers, "none.app"), pollMs: 1, ...more });

test("the list is the recorded simctl answer: id, name, state, phone or tablet, the iOS version", async () => {
  world.script([listed(SEVENTEEN)]);
  const { ok, devices } = await ios().list();
  assert.equal(ok, true);
  assert.deepEqual(world.lines(), [`xcrun ${LIST.join(" ")}`]);
  assert.equal(devices.length, 5);
  assert.deepEqual(
    devices.find((one) => one.id === IPAD),
    { id: IPAD, name: "iPad Pro 13-inch (M5)", state: "Shutdown", booted: false, kind: "tablet", os: "iOS 26.4", type: "com.apple.CoreSimulator.SimDeviceType.iPad-Pro-13-inch-M5-12GB" },
  );
  assert.equal(devices.find((one) => one.id === SEVENTEEN).booted, true);
  assert.equal(devices.find((one) => one.id === PRO).kind, "phone");
});

test("a phone is picked by its UDID, or as the one booted; several booted phones are refused by name, never picked silently", async () => {
  world.script([listed(PRO)]);
  const named = ios({ device: SEVENTEEN });
  assert.equal((await named.pick()).device.id, SEVENTEEN, "the settings' device");
  assert.equal(named.id, SEVENTEEN, "the pick is kept for the next commands");
  assert.equal((await ios().pick()).device.id, PRO, "the only booted phone");
  assert.equal((await ios().pick("booted")).device.id, PRO);

  world.script([listed(PRO, SEVENTEEN)]);
  const several = await ios().pick();
  assert.equal(several.ok, false);
  assert.match(several.why, /several simulators are booted/);
  assert.match(several.why, new RegExp(`iPhone 17 Pro \\(${PRO}\\)`));
  assert.match(several.why, new RegExp(`iPhone 17 \\(${SEVENTEEN}\\)`));
  assert.match(several.why, /"simulator": \{ "device": "<udid>" \}/, "the fix is in the refusal");
  assert.equal((await ios().pick("booted", { firstBooted: true })).device.id, PRO, "Open's rule: the first booted phone");
  assert.equal((await ios().pick(SEVENTEEN)).device.id, SEVENTEEN, "a named phone among several booted ones is fine");

  world.script([listed()]);
  assert.deepEqual(await ios().pick("0000-NOPE"), { ok: false, code: "missing", why: "no simulator 0000-NOPE on this Mac" });
  assert.deepEqual(await ios().pick(), { ok: false, code: "missing", why: 'no simulator is running: name the phone in design-canvas/settings.json ("simulator": { "device": "<udid>" })' });

  const oneIphone = { devices: { "com.apple.CoreSimulator.SimRuntime.iOS-26-4": [{ udid: PRO, name: "iPhone 17 Pro", state: "Shutdown", isAvailable: true, deviceTypeIdentifier: "x" }, { udid: IPAD, name: "iPad Pro 13-inch (M5)", state: "Shutdown", isAvailable: true, deviceTypeIdentifier: "y" }] } };
  world.script([{ bin: "xcrun", args: LIST, stdout: JSON.stringify(oneIphone) }]);
  assert.equal((await ios().pick()).device.id, PRO, "nothing booted and one iPhone on the Mac: that iPhone");

  world.script([{ bin: "xcrun", args: LIST, code: 1, stderr: "xcrun: error" }]);
  assert.deepEqual(await ios().pick(), { ok: false, code: "tools", why: "Xcode's simulator tools did not answer (xcrun simctl)" });
});

test("ready says what is off in one line, with the command that fixes it", async () => {
  world.script([listed(PRO)]);
  assert.equal((await ios({ device: PRO }).ready()).ok, true);
  const off = await ios({ device: SEVENTEEN }).ready();
  assert.equal(off.ok, false);
  assert.equal(off.why, "iPhone 17 is not running");
  assert.equal(off.fix, `xcrun simctl boot ${SEVENTEEN}`);
  assert.ok(!world.lines().some((line) => line.includes("simctl boot")), "ready never boots");
});

test("each command's exact argument list on the picked phone", async () => {
  world.script([listed(PRO), { bin: "xcrun", args: ["simctl", "io", PRO, "screenshot", "*"], copy: { from: record("shot.png"), toArg: -1 } }]);
  const phone = ios({ device: PRO });
  const shot = path.join(world.dir, "a.png");
  assert.equal((await phone.install("/apps/Shop.app")).ok, true);
  assert.equal((await phone.launch("com.example.shop", { args: ["-designCanvasAddress", "/orders?canvas=empty&x=1"], env: { DESIGN_CANVAS_NETWORK: '{"a":1}' }, fresh: true })).ok, true);
  assert.equal((await phone.terminate("com.example.shop")).ok, true);
  assert.equal((await phone.openLink("myapp://orders/1?canvas=a&b=c d;e")).ok, true);
  assert.deepEqual(await phone.screenshot(shot), { ok: true, file: shot, w: 6, h: 13 });
  assert.equal((await phone.prepareExpoGo()).ok, true);
  assert.deepEqual(world.lines().slice(1), [
    `xcrun simctl install ${PRO} /apps/Shop.app`,
    `xcrun simctl terminate ${PRO} com.example.shop`,
    `xcrun simctl launch ${PRO} com.example.shop -designCanvasAddress /orders?canvas=empty&x=1`,
    `xcrun simctl terminate ${PRO} com.example.shop`,
    `xcrun simctl openurl ${PRO} myapp://orders/1?canvas=a&b=c d;e`,
    `xcrun simctl io ${PRO} screenshot ${shot}`,
    `xcrun simctl spawn ${PRO} defaults write host.exp.Exponent EXDevMenuIsOnboardingFinished -bool YES`,
    `xcrun simctl spawn ${PRO} defaults write com.apple.launchservices.schemeapproval com.apple.CoreSimulator.CoreSimulatorBridge-->exp -string host.exp.Exponent`,
  ]);
  const calls = world.calls();
  assert.deepEqual(calls[5].args.at(-1), "myapp://orders/1?canvas=a&b=c d;e", "the link is one argument, spaces and all");
  assert.deepEqual(calls[3].env, { SIMCTL_CHILD_DESIGN_CANVAS_NETWORK: '{"a":1}' }, "launch environment goes through simctl's SIMCTL_CHILD_ prefix");
  assert.equal(calls[1].env, undefined, "and only to the launch");
  assert.ok(existsSync(shot));
});

test("the status bar is fixed at 9:41 with full battery and bars, and given back after", async () => {
  world.script([listed(PRO)]);
  const phone = ios({ device: PRO });
  assert.equal((await phone.quietStatusBar()).ok, true);
  assert.equal((await phone.restoreStatusBar()).ok, true);
  assert.deepEqual(world.lines().slice(1), [
    `xcrun simctl status_bar ${PRO} override --time 9:41 --dataNetwork wifi --wifiMode active --wifiBars 3 --cellularMode active --cellularBars 4 --batteryState charged --batteryLevel 100`,
    `xcrun simctl status_bar ${PRO} clear`,
  ]);
  world.script([listed(PRO), { bin: "xcrun", args: ["simctl", "status_bar"], prefix: true, code: 1, stderr: "Operation not supported" }]);
  const refused = await ios({ device: PRO }).quietStatusBar();
  assert.equal(refused.ok, false);
  assert.match(refused.why, /Operation not supported/);
});

test("what iOS has no use for: Android extras are refused, reverse is a no-op, the scale comes from the device type", async () => {
  world.script([
    listed(PRO),
    { bin: "xcrun", args: ["simctl", "list", "devicetypes", "--json"], stdoutFile: record("simctl-list-devicetypes.json") },
    { bin: "plutil", args: ["-extract", "capabilities.ScreenDimensionsCapability.main-screen-scale", "raw", "/Library/Developer/CoreSimulator/Profiles/DeviceTypes/iPhone 17 Pro.simdevicetype/Contents/Resources/capabilities.plist"], stdout: "3.000000\n" },
  ]);
  const phone = ios({ device: PRO });
  const extras = await phone.launch("com.example.shop", { extras: { a: "b" } });
  assert.equal(extras.ok, false);
  assert.match(extras.why, /Android/);
  assert.deepEqual(await phone.reverse(8081), { ok: true });
  assert.deepEqual(await phone.scale(), { ok: true, scale: 3 });
  assert.deepEqual(world.lines().slice(1), [
    "xcrun simctl list devicetypes --json",
    "plutil -extract capabilities.ScreenDimensionsCapability.main-screen-scale raw /Library/Developer/CoreSimulator/Profiles/DeviceTypes/iPhone 17 Pro.simdevicetype/Contents/Resources/capabilities.plist",
  ]);
});

test("boot starts the phone and waits until it has finished; an already booted phone is left alone", async () => {
  world.script([listed(PRO)]);
  const started = await ios({ device: SEVENTEEN }).boot();
  assert.equal(started.ok, true);
  assert.equal(started.started, true);
  assert.deepEqual(world.lines().slice(1), [`xcrun simctl boot ${SEVENTEEN}`, `xcrun simctl bootstatus ${SEVENTEEN} -b`]);

  world.script([listed(PRO)]);
  assert.deepEqual(await ios({ device: PRO }).boot(), { ok: true, started: false, device: (await ios().list()).devices.find((one) => one.id === PRO) });
  assert.deepEqual(world.lines(), [`xcrun ${LIST.join(" ")}`, `xcrun ${LIST.join(" ")}`]);

  world.script([listed(), { bin: "xcrun", args: ["simctl", "bootstatus"], prefix: true, code: 1 }]);
  assert.deepEqual(await ios({ device: PRO }).boot(), { ok: false, why: "iPhone 17 Pro did not finish starting" });
});

test("never two boots at once: a second boot waits until the first has finished", async () => {
  world.script([listed()]);
  await Promise.all([ios().boot(PRO), ios().boot(SEVENTEEN)]);
  const boots = world.lines().filter((line) => / boot(status)? /.test(line));
  assert.deepEqual(boots, [`xcrun simctl boot ${PRO}`, `xcrun simctl bootstatus ${PRO} -b`, `xcrun simctl boot ${SEVENTEEN}`, `xcrun simctl bootstatus ${SEVENTEEN} -b`]);
});

test("the window: DeviceHub opened on this phone when none runs, the phones its windows show, Simulator.app before Xcode 27", async () => {
  const hub = path.join(viewers, "DeviceHub.app");
  const hex = Buffer.from(`"${PRO}"`).toString("hex");
  world.script([listed(PRO), { bin: "pgrep", args: ["-x", "DeviceHub"], code: 1 }]);
  assert.equal((await ios({ device: PRO }).window()).ok, true);
  assert.deepEqual(world.lines(), ["pgrep -x DeviceHub", `xcrun ${LIST.join(" ")}`, `open -n ${hub} --args -ApplePersistenceIgnoreState YES -lastSelectedDeviceIdentifier <${hex}>`]);

  world.script([listed(PRO), { bin: "pgrep", args: ["-x", "DeviceHub"], stdout: "123\n" }]);
  await ios({ device: PRO }).window();
  assert.deepEqual(world.lines(), ["pgrep -x DeviceHub"], "a running DeviceHub is left as it is");

  world.script([{ bin: "ps", args: ["-ax", "-o", "args="], stdout: `${hub}/Contents/MacOS/DeviceHub -ApplePersistenceIgnoreState YES -lastSelectedDeviceIdentifier <${hex}>\n/usr/bin/node x\n` }]);
  assert.deepEqual(await ios().shown(), [PRO]);
  await ios().front();
  assert.deepEqual(world.lines(), ["ps -ax -o args=", `open -a ${hub}`]);

  mkdirSync(path.join(viewers, "Simulator.app"), { recursive: true });
  world.script([listed(PRO)]);
  const old = ios({ device: PRO }, { deviceHub: path.join(viewers, "none.app"), simulatorApp: path.join(viewers, "Simulator.app") });
  await old.window();
  assert.deepEqual(await old.shown(), []);
  assert.deepEqual(world.lines(), [`open -a ${path.join(viewers, "Simulator.app")}`], "Simulator.app shows every booted phone, so none is picked");
  rmSync(path.join(viewers, "Simulator.app"), { recursive: true });
});

test("the app's data is copied aside and put back whole, with the app stopped first", async () => {
  const container = path.join(world.dir, "container");
  mkdirSync(path.join(container, "Documents"), { recursive: true });
  writeFileSync(path.join(container, "Documents", "store.sqlite"), "before");
  world.script([listed(PRO), { bin: "xcrun", args: ["simctl", "get_app_container", PRO, "com.example.shop", "data"], stdout: `${container}\n` }]);
  const phone = ios({ device: PRO, app: "com.example.shop" });
  const aside = path.join(world.dir, "aside");
  assert.equal((await phone.dataSnapshot(undefined, aside)).ok, true);
  writeFileSync(path.join(container, "Documents", "store.sqlite"), "after");
  writeFileSync(path.join(container, "Documents", "new.txt"), "new");
  assert.equal((await phone.dataRestore()).ok, true);
  assert.equal(readFileSync(path.join(container, "Documents", "store.sqlite"), "utf8"), "before");
  assert.equal(existsSync(path.join(container, "Documents", "new.txt")), false);
  assert.deepEqual(world.lines().slice(1), [
    `xcrun simctl get_app_container ${PRO} com.example.shop data`,
    `xcrun simctl terminate ${PRO} com.example.shop`,
  ]);
  assert.equal((await ios({ device: PRO }).dataRestore()).ok, false, "no snapshot taken: nothing to put back");
});

/* Open's commands, unchanged by the device layer: recorded from the server's own code before the move. It looks for
   DeviceHub where Xcode installs it, so it runs only on a Mac that has it. */
const HUB = "/Applications/Xcode.app/Contents/Applications/DeviceHub.app";
test("Open sends the same commands as before: boot, DeviceHub on the phone, the link, the window to the front", { skip: !existsSync(HUB) && "no DeviceHub on this Mac" }, async () => {
  const saved = { PATH: process.env.PATH, FAKE_DEVICE_DIR: process.env.FAKE_DEVICE_DIR };
  Object.assign(process.env, { PATH: world.env.PATH, FAKE_DEVICE_DIR: world.env.FAKE_DEVICE_DIR });
  try {
    const hex = Buffer.from(`"${PRO}"`).toString("hex");
    world.script([listed(), { bin: "pgrep", args: ["-x", "DeviceHub"], code: 1 }]);
    const cold = await openInSimulator({ sim: { linkBase: "myapp://", device: PRO }, link: "myapp://orders?canvasOpen=1" });
    assert.deepEqual(cold, { ok: true, started: true, device: "iPhone 17 Pro", devices: ["iPhone 17 Pro"] });
    assert.deepEqual(world.lines(), [
      `xcrun ${LIST.join(" ")}`,
      "ps -ax -o args=",
      `xcrun simctl boot ${PRO}`,
      `xcrun simctl bootstatus ${PRO} -b`,
      "pgrep -x DeviceHub",
      `open -n ${HUB} --args -ApplePersistenceIgnoreState YES -lastSelectedDeviceIdentifier <${hex}>`,
      `xcrun simctl openurl ${PRO} myapp://orders?canvasOpen=1`,
      `open -a ${HUB}`,
    ]);

    world.script([listed(PRO, SEVENTEEN), { bin: "ps", args: ["-ax", "-o", "args="], stdout: `${HUB}/Contents/MacOS/DeviceHub -lastSelectedDeviceIdentifier <${Buffer.from(`"${SEVENTEEN}"`).toString("hex")}>\n` }]);
    const shown = await openInSimulator({ sim: { linkBase: "myapp://", device: "booted" }, link: "myapp://home?canvasOpen=2" });
    assert.deepEqual(shown, { ok: true, started: false, device: "iPhone 17", devices: ["iPhone 17"] });
    assert.deepEqual(world.lines(), [`xcrun ${LIST.join(" ")}`, "ps -ax -o args=", `xcrun simctl openurl ${SEVENTEEN} myapp://home?canvasOpen=2`, `open -a ${HUB}`]);

    world.script([listed()]);
    assert.deepEqual(await openInSimulator({ sim: { linkBase: "myapp://", device: "booted" }, link: "myapp://home" }), {
      ok: false,
      why: 'no simulator is running: name the phone in design-canvas/settings.json ("simulator": { "device": "<udid>" })',
    });
    world.script([{ bin: "xcrun", args: LIST, code: 1 }]);
    assert.deepEqual(await openInSimulator({ sim: { linkBase: "myapp://", device: PRO }, link: "myapp://home" }), {
      ok: false,
      why: "Xcode's simulator tools did not answer (xcrun simctl), so nothing could be opened",
    });
  } finally {
    Object.assign(process.env, saved);
  }
});
