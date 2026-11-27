/**
 * design-canvas: the Android emulator half of the device layer (see index.mjs for the interface). Everything goes through `adb`
 * and, to start a phone, the SDK's `emulator`. One emulator runs at a time.
 *
 * `adb shell` hands its arguments to the phone's own shell as one line, so every value that shell would split or read (a link
 * with `&`, an extra with a quote) is quoted once for it here; on the Mac each value is still one argument, with no shell.
 *
 * Checked against a real emulator (canvas-phone, Android 16, API 36): the answers in tool/tests/fixtures/device-records/ are
 * recorded from it.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";

import { blankImage, decodePng } from "../device-look.mjs";
import { lastLine, oneAtATime, pngSize, runCommand, wait, wantedOf } from "./index.mjs";

/** How many screenshots a screen that has drawn nothing yet gets. */
const BLANK_TRIES = 5;

/** Whether a PNG is one color from edge to edge; a picture that cannot be read counts as drawn. */
function oneColor(bytes) {
  try {
    return blankImage(decodePng(bytes));
  } catch {
    return false;
  }
}

const SETTINGS_FIX = '"emulator": { "device": "<serial or AVD name>" }';
const DEMO = ["am", "broadcast", "-a", "com.android.systemui.demo", "-e", "command"];

/** Emulators start one at a time on this Mac. */
const bootQueue = oneAtATime();

/** The demo-mode commands that make the status bar the same in every picture: the clock at 09:41, full battery and bars. */
const DEMO_LOOK = [
  [...DEMO, "enter"],
  [...DEMO, "clock", "-e", "hhmm", "0941"],
  [...DEMO, "battery", "-e", "level", "100", "-e", "plugged", "false"],
  [...DEMO, "network", "-e", "wifi", "show", "-e", "level", "4"],
  [...DEMO, "network", "-e", "mobile", "show", "-e", "datatype", "none", "-e", "level", "4"],
  [...DEMO, "notifications", "-e", "visible", "false"],
];

/**
 * The emulators (by serial) whose status bar a run holds quiet, from quietStatusBar to restoreStatusBar: every layer on that
 * phone in this process (the capture's, an Open proof's) asserts demo mode again before each picture, since SystemUI can drop it
 * mid-run and the real clock would then make two pictures of one screen differ.
 */
const HELD_QUIET = new Set();

/**
 * Why the window in front is not the app's, or null: a window named as `<package>/<activity>` of another package (the system's
 * share sheet, photo picker or permission dialog, a browser the app handed a link to). The notification panel and an
 * app-not-responding dialog are closed before each picture (`clearPanel`); a title in any other form (a pop-up, the keyboard)
 * says nothing, so it is never read as the app having left.
 */
export function windowOutside(title, appId) {
  const component = /^([A-Za-z]\w*(?:\.\w+)*)\/[\w.$]+$/.exec(String(title ?? "").trim());
  if (!component || !appId || component[1] === appId) return null;
  return `the window in front is ${title}, another app's, not ${appId}'s: a system sheet, picker or dialog, or another app, is over it`;
}

/**
 * The runtime permissions `dumpsys package` lists for an app as not granted yet (`android.permission.CAMERA: granted=false`), from
 * the "runtime permissions:" blocks of its install state. Pure, for the tests.
 */
export function ungrantedRuntime(text) {
  const out = [];
  let inRuntime = false;
  for (const line of String(text ?? "").split("\n")) {
    if (/^\s*runtime permissions:\s*$/.test(line)) {
      inRuntime = true;
      continue;
    }
    if (!inRuntime) continue;
    const one = /^\s*([\w.]+):\s*granted=(true|false)/.exec(line);
    if (!one) {
      if (line.trim() !== "") inRuntime = false;
      continue;
    }
    if (one[2] === "false" && !out.includes(one[1])) out.push(one[1]);
  }
  return out;
}

/** A value as the phone's shell reads it: left bare when nothing in it is special there, else in single quotes. */
export function shellQuote(value) {
  const text = String(value);
  return /^[\w@%+=:,./-]+$/.test(text) ? text : `'${text.replace(/'/g, `'\\''`)}'`;
}

const named = (devices) => devices.map((one) => `${one.name} (${one.id})`).join(", ");
const kindOf = (name) => (/tablet|pad\b|fold/i.test(name ?? "") ? "tablet" : "phone");
const STATES = { device: "Booted", offline: "Offline", unauthorized: "Unauthorized" };

export class AndroidEmulator {
  platform = "android";
  label = "the Android emulator";

  constructor(conf = {}, options = {}, id = null) {
    this.conf = conf;
    this.options = options;
    this.env = options.env ?? process.env;
    this.wanted = wantedOf(conf, options, "device", "serial", "avd");
    this.app = conf.app ?? conf.appId ?? null;
    this.pollMs = options.pollMs ?? 2_000;
    this.bootMs = options.bootMs ?? 180_000;
    /** How long a quick question to the phone may take before it counts as unanswered. */
    this.answerMs = options.answerMs ?? 10_000;
    this.id = id;
    this.demoBefore = undefined;
  }

  at(id) {
    return new AndroidEmulator(this.conf, this.options, id);
  }

  adb(args, more = {}) {
    return runCommand("adb", args, { env: this.env, ...more });
  }

  /** The phones adb reaches, each with its AVD name when it is an emulator. */
  async running() {
    const listed = await this.adb(["devices"], { timeout: 30_000 });
    if (!listed.ok) return { ok: false, code: "tools", why: "the Android SDK's adb did not answer (adb devices)" };
    const devices = [];
    for (const line of listed.stdout.split("\n")) {
      const found = /^(\S+)\t(\S+)/.exec(line);
      if (!found) continue;
      const [, serial, state] = found;
      let avd = null;
      if (serial.startsWith("emulator-") && state === "device") {
        const asked = await this.adb(["-s", serial, "emu", "avd", "name"], { timeout: 10_000 });
        avd = asked.ok ? asked.stdout.split(/\r?\n/)[0].trim() || null : null;
      }
      const name = avd ?? serial;
      devices.push({ id: serial, name, state: STATES[state] ?? state, booted: state === "device", kind: kindOf(name), serial, avd });
    }
    return { ok: true, devices };
  }

  /** The running phones, then the AVDs that could start and are not running. */
  async list() {
    const running = await this.running();
    if (!running.ok) return running;
    /* No `emulator` binary is fine: phones started some other way still list. */
    const avds = await runCommand("emulator", ["-list-avds"], { env: this.env, timeout: 30_000 });
    const off = (avds.ok ? avds.stdout.split(/\r?\n/) : [])
      .map((one) => one.trim())
      .filter((one) => one && /^[\w.-]+$/.test(one) && !running.devices.some((device) => device.avd === one))
      .map((avd) => ({ id: avd, name: avd, state: "Shutdown", booted: false, kind: kindOf(avd), serial: null, avd }));
    return { ok: true, devices: [...running.devices, ...off] };
  }

  /**
   * The phone to work on: a serial, an AVD name (its serial when it runs), or "booted" for the one running (the only AVD when
   * none runs). Several running phones are refused by name.
   */
  async pick(wanted = this.wanted) {
    const listed = await this.list();
    if (!listed.ok) return listed;
    const { devices } = listed;
    let device;
    if (wanted && wanted !== "booted") {
      device = devices.find((one) => one.serial === wanted) ?? devices.find((one) => one.avd === wanted);
      if (!device) return { ok: false, code: "missing", why: `no emulator or AVD named ${wanted} on this Mac` };
    } else {
      const booted = devices.filter((one) => one.booted);
      if (booted.length > 1) return { ok: false, code: "several", why: `several emulators are running (${named(booted)}): name one in design-canvas/settings.json (${SETTINGS_FIX})` };
      const avds = devices.filter((one) => one.avd);
      device = booted[0] ?? (avds.length === 1 ? avds[0] : null);
      if (!device) return { ok: false, code: "missing", why: `no emulator is running: start one (emulator -avd <name>) or name it in design-canvas/settings.json (${SETTINGS_FIX})` };
    }
    this.id = device.id;
    return { ok: true, device, devices };
  }

  async target() {
    if (this.id) return { ok: true, id: this.id };
    const picked = await this.pick();
    return picked.ok ? { ok: true, id: picked.device.id } : picked;
  }

  /** Has the phone finished starting (`sys.boot_completed` is 1)? null when it did not answer in time. */
  async started(serial) {
    const asked = await this.adb(["-s", serial, "shell", "getprop", "sys.boot_completed"], { timeout: this.answerMs });
    if (asked.timedOut) return null;
    return asked.ok && asked.stdout.trim() === "1";
  }

  async ready() {
    const picked = await this.pick();
    if (!picked.ok) return picked;
    const { device } = picked;
    if (!device.serial) return { ok: false, why: `${device.name} is not running`, fix: `emulator -avd ${device.avd}` };
    if (!device.booted) return { ok: false, why: `${device.name} is ${device.state.toLowerCase()}`, fix: `adb -s ${device.serial} reconnect` };
    const started = await this.started(device.serial);
    if (started === null)
      return { ok: false, why: `${device.name} did not answer within ${Math.round(this.answerMs / 1000)} s (adb shell getprop sys.boot_completed): the emulator is too slow or stuck`, fix: `adb -s ${device.serial} shell getprop sys.boot_completed` };
    if (!started) return { ok: false, why: `${device.name} is still starting`, fix: `adb -s ${device.serial} wait-for-device` };
    return { ok: true, device };
  }

  /**
   * Starts the AVD and waits until the phone has finished starting: for Open only, never for a capture. Refused while another
   * emulator runs (one at a time); the emulator draws its own window.
   */
  boot(id = this.wanted) {
    return bootQueue(async () => {
      const picked = await this.pick(id);
      if (!picked.ok) return picked;
      const { device, devices } = picked;
      if (device.serial) {
        this.id = device.serial;
        return { ok: true, started: false, device };
      }
      const others = devices.filter((one) => one.serial && one.booted);
      if (others.length > 0)
        return { ok: false, why: `${named(others)} is running: one emulator at a time, stop it first (${others.map((one) => `adb -s ${one.serial} emu kill`).join("; ")})` };
      let failed = null;
      const child = spawn("emulator", ["-avd", device.avd, "-no-snapshot-save"], { env: this.env, detached: true, stdio: "ignore" });
      child.on("error", (error) => {
        failed = error.code === "ENOENT" ? "the Android emulator is not installed (no emulator command)" : String(error.message);
      });
      child.unref();
      const until = Date.now() + this.bootMs;
      let serial = null;
      while (Date.now() < until) {
        await wait(this.pollMs);
        if (failed) return { ok: false, why: failed };
        if (!serial) {
          const now = await this.running();
          serial = now.ok ? (now.devices.find((one) => one.avd === device.avd && one.booted)?.serial ?? null) : null;
        }
        if (serial && (await this.started(serial))) {
          this.id = serial;
          return { ok: true, started: true, device: { ...device, id: serial, serial, state: "Booted", booted: true } };
        }
      }
      return { ok: false, why: `${device.name} did not finish starting` };
    });
  }

  /** No Mac app shows an emulator: the emulator draws its own window when it starts. */
  async shown() {
    return [];
  }

  async window() {
    return { ok: true, shown: false, why: "the emulator shows its own window" };
  }

  async front() {
    return { ok: true };
  }

  /** One `adb -s <serial>` command; `shell` commands' output is read for the errors they print instead of failing. */
  async on(args, more = {}) {
    const phone = await this.target();
    if (!phone.ok) return phone;
    const done = await this.adb(["-s", phone.id, ...args], more);
    if (done.timedOut) return { ok: false, why: `adb ${args.slice(0, 3).join(" ")} did not answer within ${Math.round((more.timeout ?? 120_000) / 1000)} s: the emulator is too slow or stuck` };
    if (!done.ok) return { ok: false, why: lastLine(done.stderr || done.stdout, `adb ${args[0]} failed`) };
    const printed = typeof done.stdout === "string" ? /^(Error[:\s].*|.*Exception.*)$/m.exec(done.stdout)?.[1] : null;
    return printed ? { ok: false, why: printed.trim() } : { ok: true, stdout: done.stdout };
  }

  async install(file) {
    return strip(await this.on(["install", "-r", "-t", file], { timeout: 300_000 }));
  }

  /**
   * The app's launcher activity as a component (`<package>/<activity>`), looked up once per app. A start by package with the
   * launcher category is refused by `am start` (an implicit start needs the DEFAULT category, which launcher activities do not
   * declare), so the activity is found the way the launcher finds it and started by name.
   */
  async launcherOf(appId) {
    this.components ??= new Map();
    if (this.components.has(appId)) return { ok: true, component: this.components.get(appId) };
    const asked = await this.on(["shell", "cmd", "package", "resolve-activity", "--brief", "-a", "android.intent.action.MAIN", "-c", "android.intent.category.LAUNCHER", shellQuote(appId)]);
    if (!asked.ok) return strip(asked);
    const last = asked.stdout.trim().split(/\r?\n/).pop()?.trim() ?? "";
    if (!/^[\w.]+\/[\w.$]+$/.test(last) || !last.startsWith(`${appId}/`))
      return { ok: false, why: `the emulator has no launcher activity of ${appId}: install the app's debug build on it` };
    this.components.set(appId, last);
    return { ok: true, component: last };
  }

  /**
   * Starts the app's launcher activity by its component; `fresh` stops a running copy first (`am start -S`). Values reach the
   * app as string extras (`--es`); launch arguments and environment are the iOS Simulator's and are refused here.
   */
  async launch(appId = this.app, { args = [], env = {}, extras = {}, fresh = false } = {}) {
    if (args.length > 0 || Object.keys(env).length > 0) return { ok: false, why: "launch arguments and environment are for the iOS Simulator: on the Android emulator pass extras" };
    const found = await this.launcherOf(appId);
    if (!found.ok) return found;
    const values = Object.entries(extras ?? {}).flatMap(([key, value]) => ["--es", shellQuote(key), shellQuote(value)]);
    const start = ["am", "start", "-W", ...(fresh ? ["-S"] : []), "-n", shellQuote(found.component)];
    return strip(await this.on(["shell", ...start, ...values], { timeout: 60_000 }));
  }

  async terminate(appId = this.app) {
    return strip(await this.on(["shell", "am", "force-stop", shellQuote(appId)]));
  }

  /** The link opened once, in `appId` when given (else the app the system picks); `am start -W` waits for its first frame. */
  async openLink(url, appId) {
    return strip(await this.on(["shell", "am", "start", "-W", "-a", "android.intent.action.VIEW", "-d", shellQuote(url), ...(appId ? ["-p", shellQuote(appId)] : [])], { timeout: 60_000 }));
  }

  /** The window that has the focus now, by its title ("NotificationShade", "<package>/<activity>"), or null when unread. */
  async focused() {
    const asked = await this.on(["shell", "dumpsys", "window", "|", "grep", "mCurrentFocus="]);
    return asked.ok ? (/mCurrentFocus=Window\{\S+ u\d+ ([^}]+)\}/.exec(asked.stdout)?.[1]?.trim() ?? null) : null;
  }

  /**
   * The system's own windows closed when one is over the app: the Quick Settings and notification panel (`cmd statusbar
   * collapse`) and an app-not-responding or crash dialog of any app (the CLOSE_SYSTEM_DIALOGS broadcast, which the shell may
   * send). Each covers the picture while the app's own tree still reads as the app, so a frame would pass its claims with the
   * system window photographed.
   */
  async clearPanel() {
    const covers = (title) => title === "NotificationShade" || /^Application (?:Not Responding|Error)\b/.test(title ?? "");
    const first = await this.focused();
    if (!covers(first)) return { ok: true };
    if (first === "NotificationShade") await this.on(["shell", "cmd", "statusbar", "collapse"]);
    else await this.on(["shell", "am", "broadcast", "-a", "android.intent.action.CLOSE_SYSTEM_DIALOGS"]);
    let now = first;
    for (let tries = 0; tries < 5; tries += 1) {
      now = await this.focused();
      if (!covers(now)) return { ok: true };
      await wait(Math.min(this.pollMs, 500));
    }
    return now === "NotificationShade"
      ? { ok: false, why: "the Quick Settings and notification panel is pulled down over the app and did not close (cmd statusbar collapse)" }
      : { ok: false, why: `a system dialog is over the app and did not close (${now})` };
  }

  async screenshot(file) {
    const phone = await this.target();
    if (!phone.ok) return phone;
    const clear = await this.clearPanel();
    if (!clear.ok) return clear;
    /* Best effort: a picture is still taken when SystemUI does not answer, and the comparison then says what differs. */
    if (HELD_QUIET.has(phone.id)) await this.on(["shell", ...DEMO_LOOK.flatMap((step, at) => (at === 0 ? step : [";", ...step]))]);
    /* A whole screen of one color is the display before it drew (the status bar alone draws icons): taken again. */
    for (let tries = 1; ; tries += 1) {
      const shot = await this.adb(["-s", phone.id, "exec-out", "screencap", "-p"], { encoding: "buffer" });
      if (!shot.ok) return { ok: false, why: lastLine(shot.stderr, "screencap failed") };
      const size = pngSize(shot.stdout);
      if (!size) return { ok: false, why: `the screenshot is not a PNG (${lastLine(shot.stdout.subarray(0, 200).toString("utf8"), "empty")})` };
      if (!oneColor(shot.stdout)) {
        writeFileSync(file, shot.stdout);
        return { ok: true, file, ...size };
      }
      if (tries >= BLANK_TRIES) return { ok: false, why: `the emulator's screen stayed one color, nothing drawn on it, through ${BLANK_TRIES} screenshots` };
      await wait(Math.min(this.pollMs, 1_000));
    }
  }

  /** Pixels per dp: the screen density over 160, an override winning; with the screen's size in pixels and in dp. */
  async scale() {
    const density = await this.on(["shell", "wm", "density"]);
    if (!density.ok) return strip(density);
    const dpi = Number(/Override density:\s*(\d+)/.exec(density.stdout)?.[1] ?? /Physical density:\s*(\d+)/.exec(density.stdout)?.[1]);
    if (!(dpi > 0)) return { ok: false, why: "wm density gave no density" };
    const scale = dpi / 160;
    const size = await this.on(["shell", "wm", "size"]);
    const found = size.ok ? (/Override size:\s*(\d+)x(\d+)/.exec(size.stdout) ?? /Physical size:\s*(\d+)x(\d+)/.exec(size.stdout)) : null;
    if (!found) return { ok: true, scale };
    const pixels = { w: Number(found[1]), h: Number(found[2]) };
    return { ok: true, scale, pixels, points: { w: Math.round(pixels.w / scale), h: Math.round(pixels.h / scale) } };
  }

  /**
   * SystemUI demo mode: the clock at 09:41, full battery, wifi and mobile bars, no notification icons. Held until
   * restoreStatusBar: each screenshot on this phone asserts it again first (`HELD_QUIET`).
   */
  async quietStatusBar() {
    const before = await this.on(["shell", "settings", "get", "global", "sysui_demo_allowed"]);
    if (!before.ok) return strip(before);
    this.demoBefore = before.stdout.trim();
    for (const step of [["settings", "put", "global", "sysui_demo_allowed", "1"], ...DEMO_LOOK]) {
      const done = await this.on(["shell", ...step]);
      if (!done.ok) return strip(done);
    }
    const phone = await this.target();
    if (phone.ok) HELD_QUIET.add(phone.id);
    return { ok: true };
  }

  /** Demo mode left, and the phone's own setting for it given back as it was before. */
  async restoreStatusBar() {
    const phone = await this.target();
    if (phone.ok) HELD_QUIET.delete(phone.id);
    const left = await this.on(["shell", ...DEMO, "exit"]);
    if (!left.ok) return strip(left);
    const before = this.demoBefore;
    if (before === undefined || before === "1") return { ok: true };
    const put = /^\d+$/.test(before) ? ["settings", "put", "global", "sysui_demo_allowed", before] : ["settings", "delete", "global", "sysui_demo_allowed"];
    return strip(await this.on(["shell", ...put]));
  }

  /** No first-use tip of Android's is known to cover an app's frames: nothing to write. */
  async quietFirstUse() {
    return { ok: true, written: [] };
  }

  /**
   * The runtime permissions the app's manifest requests granted on this emulator before a run (`pm grant`), so no permission dialog
   * comes up mid-run. Read from `dumpsys package`: only those listed as runtime permissions and not granted yet. This layer drives
   * `adb` against the emulator the settings name. `{ ok, granted, ungrantable, why }`.
   */
  async grantDeclared(appId = this.app) {
    if (!appId) return { ok: false, granted: [], ungrantable: [], why: "no app package to grant permissions to" };
    const dumped = await this.on(["shell", "dumpsys", "package", shellQuote(appId)], { timeout: 30_000 });
    if (!dumped.ok) return { ok: false, granted: [], ungrantable: [], why: dumped.why };
    const granted = [];
    const ungrantable = [];
    for (const permission of ungrantedRuntime(dumped.stdout)) {
      const done = await this.on(["shell", "pm", "grant", shellQuote(appId), shellQuote(permission)]);
      if (done.ok) granted.push(permission);
      else ungrantable.push(permission);
    }
    return { ok: true, granted, ungrantable };
  }

  async dataSnapshot() {
    return { ok: false, why: "the app data snapshot is not built for the Android emulator yet" };
  }

  async dataRestore() {
    return { ok: false, why: "the app data snapshot is not built for the Android emulator yet" };
  }

  /** The phone's `localhost:<port>` reaches the Mac's, for the dev server and the canvas server. */
  async reverse(port) {
    if (!Number.isInteger(Number(port)) || Number(port) <= 0) return { ok: false, why: `${port} is not a port` };
    return strip(await this.on(["reverse", `tcp:${Number(port)}`, `tcp:${Number(port)}`]));
  }

  /** Expo Go on Android has no known setting for its first-run intro: nothing is changed. */
  async prepareExpoGo() {
    return { ok: true, skipped: "Expo Go on Android has no known setting for its first-run intro" };
  }
}

const strip = ({ stdout, ...rest }) => (void stdout, rest);
