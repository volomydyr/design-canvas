/**
 * design-canvas: the device layer, the only code that runs `xcrun simctl` or `adb`. `deviceFor(settings, platform)` gives one
 * object with the same methods for the iOS Simulator (ios-simulator.mjs) and the Android emulator (android-emulator.mjs), so the
 * capture, Open and the explorer each have one native code path. How an app is steered and read is a driver's job
 * (tool/drivers/), never this layer's.
 *
 *   list()                                  -> { ok, devices: [{ id, name, state, booted, kind: "phone"|"tablet", ... }] }
 *   pick(wanted?)                           -> { ok, device, devices }  a UDID, serial or AVD name, or the one booted
 *   ready()                                 -> { ok } | { ok: false, why, fix }  never starts anything
 *   boot(id?)                               -> { ok, started, device }  for Open only; one boot at a time
 *   window(id?) / front() / shown()         the phone's window, brought forward; the phones the windows show
 *   install(file) / launch(appId, { args, env, extras, fresh }) / terminate(appId) / openLink(url, appId?)
 *   screenshot(png)                         -> { ok, file, w, h }  pixels
 *   scale()                                 -> { ok, scale }  pixels per point (iOS) or per dp (Android)
 *   quietStatusBar() / restoreStatusBar()   9:41, full battery and bars, so the clock never changes a picture
 *   dataSnapshot(appId?, into?) / dataRestore()   the app's data copied aside and put back (iOS)
 *   reverse(port)                           the phone reaches the Mac's port (Android; nothing to do on iOS)
 *   prepareExpoGo()                         Expo Go's first-run dev-menu intro turned off
 *   at(id)                                  the same device layer, bound to another phone
 *
 * Every answer is `{ ok, ... }`, with `why` in words when it is false. Every command runs through execFile, one value per
 * argument and no shell on the Mac, so no route, link or device name becomes a command.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { execFile } from "node:child_process";

import { AndroidEmulator } from "./android-emulator.mjs";
import { IosSimulator } from "./ios-simulator.mjs";

const IOS = new Set(["ios", "ios-simulator", "simulator"]);
const ANDROID = new Set(["android", "android-emulator", "emulator"]);

/**
 * The device layer for a project. `platform` names the device ("ios", "android", or the manifest's "ios-simulator",
 * "android-emulator"); for an app that runs on both (React Native, Flutter) it may be the app's platform, and then the settings
 * decide: the Android emulator when only "emulator" is set, else the iOS Simulator.
 *
 * Options: `env` for every command (default the process's), `size` "phone" | "tablet" to take the device named under
 * `devices`, and, for tests and other Macs, `deviceHub`, `simulatorApp`, `pollMs`, `bootMs`.
 */
export function deviceFor(settings = {}, platform, options = {}) {
  const kind = deviceKindOf(settings, platform);
  return kind === "android" ? new AndroidEmulator(settings.emulator ?? {}, options) : new IosSimulator(settings.simulator ?? {}, options);
}

/** "ios" or "android" for a platform name and the settings that name the devices. */
export function deviceKindOf(settings = {}, platform) {
  if (IOS.has(platform)) return "ios";
  if (ANDROID.has(platform)) return "android";
  return settings.emulator && !settings.simulator ? "android" : "ios";
}

/** The device named for a size (`devices.phone` / `devices.tablet`) or the settings' one device, else "booted". */
export function wantedOf(conf, options, ...keys) {
  const sized = options.size ? conf.devices?.[options.size] : undefined;
  return sized ?? keys.map((key) => conf[key]).find((one) => typeof one === "string" && one !== "") ?? "booted";
}

/**
 * One command, no shell: `{ ok, code, stdout, stderr }`, never a throw. `encoding: "buffer"` keeps a picture's bytes whole.
 */
export function runCommand(file, args, { env = process.env, timeout = 120_000, encoding = "utf8", maxBuffer = 64 * 1024 * 1024 } = {}) {
  return new Promise((done) =>
    execFile(file, args, { env, timeout, encoding, maxBuffer }, (error, stdout, stderr) =>
      done({
        ok: !error,
        code: error ? (typeof error.code === "number" ? error.code : -1) : 0,
        missing: error?.code === "ENOENT",
        timedOut: Boolean(error?.killed && error?.signal),
        stdout: encoding === "buffer" ? (stdout ?? Buffer.alloc(0)) : String(stdout ?? ""),
        stderr: String(stderr ?? ""),
      }),
    ),
  );
}

/** The last line a failed command printed, for a `why`. */
export const lastLine = (text, otherwise) => String(text ?? "").trim().split("\n").pop()?.trim() || otherwise;

export const wait = (ms) => new Promise((done) => setTimeout(done, ms));

/** A PNG's size from its header (IHDR: width and height, big-endian, at bytes 16 to 24); null when the bytes are not a PNG. */
export function pngSize(bytes) {
  const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (!bytes || bytes.length < 24 || PNG.some((one, at) => bytes[at] !== one)) return null;
  return { w: bytes.readUInt32BE(16), h: bytes.readUInt32BE(20) };
}

/**
 * Commands that must never overlap (starting a phone): each waits for the one before it. One queue per device kind, so a
 * second Open pressed during a cold start waits instead of starting a second phone beside it.
 */
export function oneAtATime() {
  let last = Promise.resolve();
  return (work) => {
    const turn = last.then(work);
    last = turn.catch(() => {});
    return turn;
  };
}

/**
 * A simulator or emulator readied for a run the tools drive: its first-use tips marked as seen (`quietFirstUse`) and the
 * permissions the app declares granted (`grantDeclared`), so no tip or permission prompt comes up over a frame. The device layer only
 * ever drives a simulator or an emulator. Returns the one line the run prints about the permissions, or null when there is nothing
 * to say (no app id, a layer without these methods).
 */
export async function readyForRun(device, appId) {
  if (typeof device?.quietFirstUse === "function") await device.quietFirstUse().catch(() => null);
  if (!appId || typeof device?.grantDeclared !== "function") return null;
  const done = await device.grantDeclared(appId).catch((error) => ({ ok: false, granted: [], ungrantable: [], why: String(error?.message ?? error) }));
  const where = device.platform === "android" ? "the emulator" : "the simulator";
  if (!done.ok) return `permissions: none granted for this run (${done.why})`;
  /* Said only when this run granted something: a phone readied before needs no line. */
  if (done.granted.length === 0) return null;
  const left = (done.ungrantable ?? []).length > 0 ? `; ${done.ungrantable.join(", ")} cannot be granted ahead, so its prompt can still come up` : "";
  return `permissions granted for this run on ${where}: ${done.granted.join(", ")}${left}`;
}
