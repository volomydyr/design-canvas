/**
 * design-canvas: the iOS Simulator half of the device layer (see index.mjs for the interface). Everything goes through
 * `xcrun simctl`; the phone's window is DeviceHub from Xcode 27 on, Simulator.app before it.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import zlib from "node:zlib";

import { lastLine, oneAtATime, pngSize, runCommand, wantedOf } from "./index.mjs";

/** DeviceHub is the simulator's window from Xcode 27 on; Simulator.app before it. */
export const DEVICE_HUB = "/Applications/Xcode.app/Contents/Applications/DeviceHub.app";
export const SIMULATOR_APP = "/Applications/Xcode.app/Contents/Developer/Applications/Simulator.app";
const EXPO_GO = "host.exp.Exponent";
/* Where the simulator keeps which app a link scheme may open without asking, and the process that opens `simctl openurl` links. */
const SCHEME_APPROVALS = "com.apple.launchservices.schemeapproval";
const LINK_OPENER = "com.apple.CoreSimulator.CoreSimulatorBridge";
const SETTINGS_FIX = '"simulator": { "device": "<udid>" }';

/** Simulators start one at a time on this Mac, whichever canvas asks. */
const bootQueue = oneAtATime();

/**
 * The phones in view: each DeviceHub window is opened on one phone (`-lastSelectedDeviceIdentifier`, the device id in quotes, hex
 * encoded), so its arguments say which phones the reviewer is looking at. Empty when no window names one.
 */
export function phonesInWindows(processArgs) {
  const ids = String(processArgs)
    .split("\n")
    .filter((line) => line.includes("DeviceHub"))
    .map((line) => /-lastSelectedDeviceIdentifier <([0-9a-f]+)>/i.exec(line)?.[1])
    .filter(Boolean)
    .map((hex) => Buffer.from(hex, "hex").toString("utf8").replace(/^"|"$/g, ""));
  return [...new Set(ids)];
}

/** The app that shows the simulator's window on this Mac: DeviceHub from Xcode 27 on, Simulator.app before it; null without either. */
export function viewerApp({ deviceHub = DEVICE_HUB, simulatorApp = SIMULATOR_APP } = {}) {
  return existsSync(deviceHub) ? deviceHub : existsSync(simulatorApp) ? simulatorApp : null;
}

/** "com.apple.CoreSimulator.SimRuntime.iOS-26-4" -> "iOS 26.4". */
const osOf = (runtime) => {
  const [name, ...version] = String(runtime).split(".").pop().split("-");
  return version.length ? `${name} ${version.join(".")}` : name;
};
const named = (devices) => devices.map((one) => `${one.name} (${one.id})`).join(", ");

export class IosSimulator {
  platform = "ios";
  label = "the iOS Simulator";

  constructor(conf = {}, options = {}, id = null) {
    this.conf = conf;
    this.options = options;
    this.env = options.env ?? process.env;
    this.wanted = wantedOf(conf, options, "device");
    this.app = conf.app ?? conf.bundleId ?? null;
    this.deviceHub = options.deviceHub ?? DEVICE_HUB;
    this.simulatorApp = options.simulatorApp ?? SIMULATOR_APP;
    this.id = id;
    this.snapshot = null;
  }

  /** The same layer bound to another phone, so one Open can send to every phone in view. */
  at(id) {
    return new IosSimulator(this.conf, this.options, id);
  }

  simctl(args, more = {}) {
    return runCommand("xcrun", ["simctl", ...args], { env: this.env, ...more });
  }

  async list() {
    const listed = await this.simctl(["list", "devices", "available", "--json"], { timeout: 30_000 });
    if (!listed.ok) return { ok: false, code: "tools", why: "Xcode's simulator tools did not answer (xcrun simctl)" };
    let runtimes;
    try {
      runtimes = JSON.parse(listed.stdout).devices ?? {};
    } catch {
      return { ok: false, code: "tools", why: "Xcode's simulator tools answered something other than JSON (xcrun simctl list)" };
    }
    const devices = Object.entries(runtimes).flatMap(([runtime, phones]) =>
      phones.map((one) => ({
        id: one.udid,
        name: one.name,
        state: one.state,
        booted: one.state === "Booted",
        kind: /iPad/.test(`${one.deviceTypeIdentifier} ${one.name}`) ? "tablet" : "phone",
        os: osOf(runtime),
        type: one.deviceTypeIdentifier,
      })),
    );
    this.typeOf = new Map(devices.map((one) => [one.id, one.type]));
    return { ok: true, devices };
  }

  /**
   * The phone to work on: a UDID, or "booted" for the one running (the only iPhone on the Mac when none runs). Several booted
   * phones are refused by name, since simctl would pick one of them silently; `firstBooted` keeps Open's older rule (the
   * first booted phone) for the case where no window says which one is in view.
   */
  async pick(wanted = this.wanted, { firstBooted = false } = {}) {
    const listed = await this.list();
    if (!listed.ok) return listed;
    const { devices } = listed;
    let device;
    if (wanted && wanted !== "booted") {
      device = devices.find((one) => one.id === wanted);
      if (!device) return { ok: false, code: "missing", why: `no simulator ${wanted} on this Mac` };
    } else {
      const phones = devices.filter((one) => one.os.startsWith("iOS"));
      const booted = phones.filter((one) => one.booted);
      if (booted.length > 1 && !firstBooted)
        return { ok: false, code: "several", why: `several simulators are booted (${named(booted)}): name one in design-canvas/settings.json (${SETTINGS_FIX})` };
      const iphones = phones.filter((one) => /iPhone/.test(one.name));
      device = booted[0] ?? (iphones.length === 1 ? iphones[0] : null);
      if (!device) return { ok: false, code: "missing", why: `no simulator is running: name the phone in design-canvas/settings.json (${SETTINGS_FIX})` };
    }
    this.id = device.id;
    return { ok: true, device, devices };
  }

  /** The phone this object works on, picked from the settings on first use. */
  async target() {
    if (this.id) return { ok: true, id: this.id };
    const picked = await this.pick();
    return picked.ok ? { ok: true, id: picked.device.id } : picked;
  }

  async ready() {
    const picked = await this.pick();
    if (!picked.ok) return picked;
    const { device } = picked;
    if (!device.booted) return { ok: false, why: `${device.name} is not running`, fix: `xcrun simctl boot ${device.id}` };
    return { ok: true, device };
  }

  /**
   * Starts the phone and waits until it has finished starting: for Open only, never for a capture. One at a time. `known` is a
   * device record the caller has just listed, so Open lists the phones once.
   */
  boot(id = this.wanted, { known = null } = {}) {
    return bootQueue(async () => {
      let device = known;
      if (!device) {
        const picked = await this.pick(id);
        if (!picked.ok) return picked;
        device = picked.device;
      }
      this.id = device.id;
      if (device.booted) return { ok: true, started: false, device };
      /* Its answer is not read: a phone booted meanwhile says so, and bootstatus is what tells. */
      await this.simctl(["boot", device.id]);
      const done = await this.simctl(["bootstatus", device.id, "-b"], { timeout: 180_000 });
      if (!done.ok) return { ok: false, why: `${device.name} did not finish starting` };
      return { ok: true, started: true, device: { ...device, state: "Booted", booted: true } };
    });
  }

  /** The phones the open DeviceHub windows show, by UDID; empty before Xcode 27 or with no window. */
  async shown() {
    if (!existsSync(this.deviceHub)) return [];
    const listed = await runCommand("ps", ["-ax", "-o", "args="], { env: this.env, timeout: 5_000 });
    return phonesInWindows(listed.stdout);
  }

  /** The phone's window: DeviceHub opened on this phone when no DeviceHub runs, or Simulator.app on an older Xcode. */
  async window(id) {
    if (existsSync(this.deviceHub)) {
      const running = await runCommand("pgrep", ["-x", "DeviceHub"], { env: this.env, timeout: 5_000 });
      if (running.ok) return { ok: true };
      let udid = id;
      if (!udid) {
        const phone = await this.target();
        if (!phone.ok) return phone;
        udid = phone.id;
      }
      /* DeviceHub reads the phone as plist data: the UDID in double quotes, hex encoded. */
      const hex = Buffer.from(`"${udid}"`).toString("hex");
      const opened = await runCommand("open", ["-n", this.deviceHub, "--args", "-ApplePersistenceIgnoreState", "YES", "-lastSelectedDeviceIdentifier", `<${hex}>`], { env: this.env, timeout: 30_000 });
      return opened.ok ? { ok: true } : { ok: false, why: lastLine(opened.stderr, "DeviceHub did not open") };
    }
    /* Simulator.app shows every booted phone itself. */
    if (existsSync(this.simulatorApp)) {
      const opened = await runCommand("open", ["-a", this.simulatorApp], { env: this.env, timeout: 30_000 });
      return opened.ok ? { ok: true } : { ok: false, why: lastLine(opened.stderr, "Simulator did not open") };
    }
    return { ok: false, why: "this Mac has neither DeviceHub nor Simulator.app to show the phone in" };
  }

  /** The simulator's windows to the front, over the browser, so the phone is what the reviewer sees next. */
  async front() {
    const app = viewerApp(this);
    if (!app) return { ok: false, why: "this Mac has neither DeviceHub nor Simulator.app" };
    const opened = await runCommand("open", ["-a", app], { env: this.env, timeout: 10_000 });
    return opened.ok ? { ok: true } : { ok: false, why: lastLine(opened.stderr, "the simulator window did not come forward") };
  }

  /** One simctl command on the phone (`args` after the UDID); `{ ok, why }`. */
  async on(verb, args = [], more = {}) {
    const phone = await this.target();
    if (!phone.ok) return phone;
    const done = await this.simctl([...verb, phone.id, ...args], more);
    return done.ok ? { ok: true, stdout: done.stdout } : { ok: false, why: lastLine(done.stderr, `simctl ${verb.join(" ")} failed`) };
  }

  async install(file) {
    return strip(await this.on(["install"], [file]));
  }

  /** Starts the app; `fresh` stops a running copy first. Launch arguments reach the app's UserDefaults; `env` its environment. */
  async launch(appId = this.app, { args = [], env = {}, extras = null, fresh = false } = {}) {
    if (extras && Object.keys(extras).length > 0) return { ok: false, why: "extras are for the Android emulator: on the iOS Simulator pass launch arguments (args) or env" };
    if (fresh) await this.terminate(appId);
    const childEnv = { ...this.env, ...Object.fromEntries(Object.entries(env).map(([key, value]) => [`SIMCTL_CHILD_${key}`, String(value)])) };
    return strip(await this.on(["launch"], [appId, ...args], { env: childEnv }));
  }

  async terminate(appId = this.app) {
    return strip(await this.on(["terminate"], [appId]));
  }

  /** The link opened once on the phone; the app it lands in is the system's choice, so `appId` is not used on iOS. */
  async openLink(url) {
    const phone = await this.target();
    if (!phone.ok) return phone;
    const sent = await this.simctl(["openurl", phone.id, url], { timeout: 20_000 });
    return sent.ok ? { ok: true } : { ok: false, why: lastLine(sent.stderr, "no answer") };
  }

  /**
   * The phone's own screens, read from `simctl io enumerate` (`screensOf`) and kept for the phone: one on most phones, two on a
   * foldable. Which screens a phone has never changes while it runs; which one is lit does, so that is read from the pictures.
   */
  async screens() {
    const phone = await this.target();
    if (!phone.ok) return phone;
    if (this.screenList?.id === phone.id) return { ok: true, screens: this.screenList.screens };
    const listed = await this.simctl(["io", phone.id, "enumerate"], { timeout: 30_000 });
    if (!listed.ok) return { ok: false, why: lastLine(listed.stderr, "simctl io enumerate failed") };
    const screens = screensOf(listed.stdout);
    this.screenList = { id: phone.id, screens };
    return { ok: true, screens };
  }

  /**
   * One picture of the screen in use: `{ ok, file, w, h }`. A phone with one screen is photographed as it always was. On a phone
   * with two (a foldable), simctl refuses to choose ("Cannot choose between 2 displays"), so the screens are read once and each is
   * photographed by its id, the one lit last time first; the one not in use photographs black, so the first picture that is not
   * all black is the answer, with `screen` (its id, name and pixel size) and `fold` ("folded" on the smaller, outer screen,
   * "unfolded" on the larger, inner one).
   */
  async screenshot(file) {
    const phone = await this.target();
    if (!phone.ok) return phone;
    if (this.screenList?.id !== phone.id || this.screenList.screens.length < 2) {
      const shot = await this.simctl(["io", phone.id, "screenshot", file]);
      if (shot.ok) {
        const size = existsSync(file) ? pngSize(readFileSync(file)) : null;
        return size ? { ok: true, file, ...size } : { ok: false, why: "the screenshot did not appear as a PNG" };
      }
      /* simctl names the refusal on a line of its own and ends with the error's name ("Invalid argument"). */
      const refusal = /Cannot choose between \d+ displays[^\n]*/.exec(shot.stderr)?.[0]?.replace(/:$/, "");
      if (!refusal) return { ok: false, why: lastLine(shot.stderr, "simctl io screenshot failed") };
      const listed = await this.screens();
      if (!listed.ok) return { ok: false, why: `${refusal} (the phone's screens could not be listed: ${listed.why})` };
      if (listed.screens.length < 2) return { ok: false, why: `${refusal} (simctl io enumerate names ${listed.screens.length} screen(s) of the phone's own)` };
    }
    return this.litScreenshot(file, this.screenList.screens);
  }

  /**
   * How the phone is folded now, read from one picture: `{ ok, fold, screen }`, `fold` null on a phone with one screen. For a
   * capture that photographs a foldable's frames one fold at a time.
   */
  async foldState() {
    const dir = mkdtempSync(path.join(tmpdir(), "canvas-fold-"));
    try {
      const shot = await this.screenshot(path.join(dir, "fold.png"));
      if (!shot.ok) return shot;
      return { ok: true, fold: shot.fold ?? null, ...(shot.screen ? { screen: shot.screen } : {}) };
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  /**
   * The screens in use, as Xcode's device tool (`devicectl device info displays`, whose JSON output is the stable one) reports them:
   * `{ ok, active: [screen id] }`. A hint for which screen to photograph first, never the answer: the picture still has to be lit.
   */
  async activeScreens() {
    const phone = await this.target();
    if (!phone.ok) return phone;
    const asked = await runCommand("xcrun", ["devicectl", "device", "info", "displays", "--device", phone.id, "-q", "-j", "-"], { env: this.env, timeout: 30_000 });
    let displays;
    try {
      displays = JSON.parse(asked.stdout).result?.displays;
    } catch {
      displays = null;
    }
    if (!asked.ok || !Array.isArray(displays)) return { ok: false, why: lastLine(asked.stderr, "devicectl did not list the phone's displays") };
    return { ok: true, active: displays.filter((one) => one?.active === true && one.type?.integrated).map((one) => String(one.displayId)) };
  }

  /** The screen of `screens` that is lit, photographed (see `screenshot`). */
  async litScreenshot(file, screens) {
    /* The screen lit last time first; with none, the screens Xcode's device tool says are in use, so the first try is the right one. */
    const first = this.litScreen ? [this.litScreen] : ((await this.activeScreens()).active ?? []);
    const rank = (one) => (first.includes(one.id) ? 0 : 1);
    const order = [...screens].sort((a, b) => rank(a) - rank(b));
    const dark = [];
    const failed = [];
    for (const screen of order) {
      rmSync(file, { force: true });
      /* A screen that is switched off has no picture at all ("Timeout waiting for screen surfaces"): not the one in use either. */
      const shot = await this.on(["io"], ["screenshot", `--display=${screen.id}`, file]);
      const bytes = shot.ok && existsSync(file) ? readFileSync(file) : null;
      const size = bytes ? pngSize(bytes) : null;
      if (!size) {
        failed.push(`${screen.id} ${screen.name}: ${shot.ok ? "no PNG" : shot.why}`);
        continue;
      }
      if (allBlack(bytes)) {
        dark.push(screen);
        continue;
      }
      this.litScreen = screen.id;
      return { ok: true, file, ...size, screen: { id: screen.id, name: screen.name, w: screen.w, h: screen.h }, fold: foldOf(screen, screens) };
    }
    rmSync(file, { force: true });
    this.litScreen = null;
    const black = dark.length > 0 ? `black (${dark.map((one) => `${one.id} ${one.name}`).join(", ")})` : "";
    const none = failed.length > 0 ? `no picture (${failed.join("; ")})` : "";
    return {
      ok: false,
      why: `no screen of the phone is in use: ${[black, none].filter(Boolean).join(", and ")}; it may still be starting, or nothing is shown yet: try again once the app is on screen`,
    };
  }

  /** Pixels per point, from the device type's own description of its screen. */
  async scale() {
    const phone = await this.target();
    if (!phone.ok) return phone;
    if (!this.typeOf?.has(phone.id)) {
      const listed = await this.list();
      if (!listed.ok) return listed;
    }
    const type = this.typeOf.get(phone.id);
    const types = await this.simctl(["list", "devicetypes", "--json"], { timeout: 30_000 });
    let bundle;
    try {
      bundle = types.ok ? JSON.parse(types.stdout).devicetypes?.find((one) => one.identifier === type)?.bundlePath : null;
    } catch {
      bundle = null;
    }
    if (!types.ok) return { ok: false, why: "Xcode's simulator tools did not list the device types" };
    if (!bundle) return { ok: false, why: `no device type ${type} on this Mac` };
    const read = await runCommand("plutil", ["-extract", "capabilities.ScreenDimensionsCapability.main-screen-scale", "raw", path.join(bundle, "Contents", "Resources", "capabilities.plist")], { env: this.env, timeout: 10_000 });
    const scale = Number.parseFloat(read.stdout);
    return read.ok && scale > 0 ? { ok: true, scale } : { ok: false, why: `the screen scale of ${type} could not be read` };
  }

  /** The status bar fixed at 9:41 with full battery, wifi and cellular bars, so two pictures of a still screen are equal. */
  async quietStatusBar() {
    const args = ["override", "--time", "9:41", "--dataNetwork", "wifi", "--wifiMode", "active", "--wifiBars", "3", "--cellularMode", "active", "--cellularBars", "4", "--batteryState", "charged", "--batteryLevel", "100"];
    return strip(await this.on(["status_bar"], args));
  }

  async restoreStatusBar() {
    return strip(await this.on(["status_bar"], ["clear"]));
  }

  /** Whether an app is installed on this phone: `{ ok, installed }`, read from its app container; ok false when simctl cannot say. */
  async installed(appId) {
    const found = await this.on(["get_app_container"], [appId, "app"], { timeout: 15_000 });
    if (found.ok) return { ok: true, installed: Boolean(found.stdout.trim()) };
    return /No such file|not installed|Unable to locate|domain=NSPOSIXErrorDomain, code=2|found nothing/i.test(`${found.why ?? ""} ${found.stderr ?? ""}`) ? { ok: true, installed: false } : { ok: false, why: found.why };
  }

  /** The app's data container copied aside (to `into`, else a scratch folder), so a run can put it back as it found it. */
  async dataSnapshot(appId = this.app, into = null) {
    if (!appId) return { ok: false, why: "the data snapshot needs the app's bundle id (\"simulator\": { \"app\": \"<bundle id>\" })" };
    const found = await this.on(["get_app_container"], [appId, "data"], { timeout: 30_000 });
    if (!found.ok) return found;
    const container = found.stdout.trim();
    if (!container || !existsSync(container)) return { ok: false, why: `${appId} has no data container on this phone` };
    const copy = into ?? mkdtempSync(path.join(tmpdir(), "design-canvas-data-"));
    rmSync(copy, { recursive: true, force: true });
    cpSync(container, copy, { recursive: true, verbatimSymlinks: true });
    this.snapshot = { appId, container, copy };
    return { ok: true, container, copy };
  }

  /** The snapshot put back whole, with the app stopped first so it does not write while its data is replaced. */
  async dataRestore() {
    if (!this.snapshot) return { ok: false, why: "no data snapshot was taken on this phone" };
    const { appId, container, copy } = this.snapshot;
    await this.terminate(appId);
    for (const entry of readdirSync(container)) rmSync(path.join(container, entry), { recursive: true, force: true });
    cpSync(copy, container, { recursive: true, verbatimSymlinks: true });
    return { ok: true };
  }

  /** The simulator shares the Mac's network: nothing to forward. */
  async reverse() {
    return { ok: true };
  }

  /**
   * Expo Go made ready for links: its first-run dev-menu intro, which covers the app on a fresh phone, marked as seen, and its
   * `exp` scheme approved for links the simulator opens, so no "Open in Expo Go?" prompt covers the first screen.
   */
  async prepareExpoGo() {
    const intro = strip(await this.on(["spawn"], ["defaults", "write", EXPO_GO, "EXDevMenuIsOnboardingFinished", "-bool", "YES"]));
    if (!intro.ok) return intro;
    return this.approveScheme("exp", EXPO_GO);
  }

  /**
   * iOS's first-use tips marked as seen inside this simulator, so none is drawn over a frame: the keyboard's (`FIRST_USE_TIPS`, the
   * domain com.apple.keyboard.preferences). Written with `defaults` inside the simulator only: this layer drives `xcrun simctl`,
   * which reaches simulators and never a real device. Best effort: `{ ok, written }`.
   */
  async quietFirstUse() {
    const written = [];
    /* What is set already is read from the simulator's own preference files on the Mac (one plutil per domain, no simulator
       process started), so a run on a phone readied before writes nothing. */
    const already = await this.preferencesSet(FIRST_USE_TIPS);
    for (const [domain, key] of FIRST_USE_TIPS.filter(([domain, key]) => !already.has(`${domain} ${key}`))) {
      const done = strip(await this.on(["spawn"], ["defaults", "write", domain, key, "-bool", "YES"]));
      if (done.ok) written.push(`${domain} ${key}`);
    }
    return { ok: true, written };
  }

  /** The folder that holds this simulator's own data on the Mac (`~/Library/Developer/CoreSimulator/Devices/<udid>/data`). */
  async dataFolder() {
    const phone = await this.target();
    if (!phone.ok) return null;
    const home = this.env.HOME ?? process.env.HOME ?? "";
    return path.join(home, "Library", "Developer", "CoreSimulator", "Devices", phone.id, "data");
  }

  /** Which `[domain, key]` pairs are already true in the simulator's preference files, as "domain key" strings. */
  async preferencesSet(pairs) {
    const set = new Set();
    const data = await this.dataFolder();
    if (!data) return set;
    for (const domain of [...new Set(pairs.map(([one]) => one))]) {
      const file = path.join(data, "Library", "Preferences", `${domain}.plist`);
      if (!existsSync(file)) continue;
      /* XML, not JSON: the keyboard's preferences hold dates, which plutil cannot write as JSON. */
      const read = await runCommand("plutil", ["-convert", "xml1", "-o", "-", file], { env: this.env, timeout: 10_000 });
      if (!read.ok) continue;
      for (const [one, key] of pairs) if (one === domain && new RegExp(`<key>${key}</key>\\s*<true/>`).test(read.stdout)) set.add(`${domain} ${key}`);
    }
    return set;
  }

  /**
   * The `simctl privacy` services this app is granted already on this simulator, read from its own records on the Mac: the
   * privacy database (TCC.db, read only) and the location clients file. Empty when they cannot be read, so the grant runs.
   */
  async grantedServices(appId) {
    const out = new Set();
    const data = await this.dataFolder();
    if (!data || !/^[\w.-]+$/.test(String(appId ?? ""))) return out;
    const db = path.join(data, "Library", "TCC", "TCC.db");
    if (existsSync(db)) {
      const read = await runCommand("sqlite3", ["-readonly", db, `select service from access where client = '${appId}' and auth_value = 2;`], { env: this.env, timeout: 10_000 });
      for (const line of read.ok ? read.stdout.split("\n") : []) for (const [service, tcc] of Object.entries(TCC_SERVICES)) if (line.trim() === tcc) out.add(service);
    }
    const clients = path.join(data, "Library", "Caches", "locationd", "clients.plist");
    if (existsSync(clients)) {
      const read = await runCommand("plutil", ["-convert", "xml1", "-o", "-", clients], { env: this.env, timeout: 10_000 });
      const block = read.ok ? read.stdout.split(`<key>i${appId}:</key>`)[1]?.split("</dict>")[0] : null;
      const level = Number(/<key>Authorization<\/key>\s*<integer>(\d+)<\/integer>/.exec(block ?? "")?.[1]);
      /* 3 is always, 4 while in use: either one asks no more for a frame. */
      if (level === 3 || level === 4) {
        out.add("location");
        out.add("location-always");
      }
    }
    return out;
  }

  /**
   * The permissions the app declares (its Info.plist's usage descriptions) granted inside this simulator before a run, so no
   * permission prompt comes up mid-run: `simctl privacy grant`, only for the services it can grant (`PRIVACY_SERVICES`). The
   * camera and notifications have no such service, so their prompts can still come up (`ungrantable`). `{ ok, granted,
   * ungrantable, why }`; nothing is granted when the app is not installed here.
   */
  async grantDeclared(appId = this.app) {
    if (!appId) return { ok: false, granted: [], ungrantable: [], why: "no app id to grant permissions to" };
    const found = await this.on(["get_app_container"], [appId, "app"], { timeout: 30_000 });
    if (!found.ok) return { ok: false, granted: [], ungrantable: [], why: `${appId} is not installed on this simulator` };
    const plist = path.join(found.stdout.trim(), "Info.plist");
    const read = await runCommand("plutil", ["-convert", "json", "-o", "-", plist], { env: this.env, timeout: 10_000 });
    let info = {};
    try {
      info = JSON.parse(read.stdout);
    } catch {
      return { ok: false, granted: [], ungrantable: [], why: `the app's Info.plist could not be read (${plist})` };
    }
    const { services, ungrantable } = declaredServices(info);
    const granted = [];
    /* Only what is not granted yet: each grant can stop the running app, which the next frame then starts again. */
    const already = await this.grantedServices(appId);
    for (const service of services.filter((one) => !already.has(one))) {
      const done = strip(await this.on(["privacy"], ["grant", service, appId], { timeout: 30_000 }));
      if (done.ok) granted.push(service);
    }
    return { ok: true, granted, ungrantable };
  }

  /**
   * A link scheme approved for the app it opens, inside the phone, so a link sent with `simctl openurl` opens it without iOS's
   * "Open in" prompt (a prompt nothing here can press, which then stays over every picture).
   */
  async approveScheme(scheme, appId) {
    if (!/^[a-z][a-z\d+.-]*$/i.test(String(scheme ?? "")) || !/^[\w.-]+$/.test(String(appId ?? ""))) return { ok: false, why: "a scheme and an app id are needed" };
    return strip(await this.on(["spawn"], ["defaults", "write", SCHEME_APPROVALS, `${LINK_OPENER}-->${scheme}`, "-string", appId]));
  }
}

/** iOS's first-use tips, by the preference that marks each seen: the keyboard's swipe typing, gesture keyboard and tip cards. */
export const FIRST_USE_TIPS = Object.freeze([
  ["com.apple.keyboard.preferences", "DidShowContinuousPathIntroduction"],
  ["com.apple.keyboard.preferences", "DidShowGestureKeyboardIntroduction"],
  ["com.apple.keyboard.preferences", "DidShowInlineCompletionEducationTip"],
  ["com.apple.keyboard.preferences", "KeyboardDidShowProductivityTutorial"],
  ["com.apple.keyboard.preferences", "KeyboardDidShowGenmojiTip"],
  ["com.apple.keyboard.preferences", "UIKeyboardDidShowInternationalInfoIntroduction"],
]);

/** The privacy database's name for each `simctl privacy` service it records (location is kept apart, by locationd). */
export const TCC_SERVICES = Object.freeze({
  photos: "kTCCServicePhotos",
  "photos-add": "kTCCServicePhotosAdd",
  contacts: "kTCCServiceAddressBook",
  calendar: "kTCCServiceCalendar",
  reminders: "kTCCServiceReminders",
  microphone: "kTCCServiceMicrophone",
  motion: "kTCCServiceMotion",
  "media-library": "kTCCServiceMediaLibrary",
  siri: "kTCCServiceSiri",
});

/** Each usage description an app can declare, and the `simctl privacy` service that grants it (null: none can). */
export const PRIVACY_SERVICES = Object.freeze({
  NSPhotoLibraryUsageDescription: "photos",
  NSPhotoLibraryAddUsageDescription: "photos-add",
  NSLocationWhenInUseUsageDescription: "location",
  NSLocationAlwaysAndWhenInUseUsageDescription: "location-always",
  NSLocationAlwaysUsageDescription: "location-always",
  NSContactsUsageDescription: "contacts",
  NSCalendarsUsageDescription: "calendar",
  NSCalendarsFullAccessUsageDescription: "calendar",
  NSRemindersUsageDescription: "reminders",
  NSRemindersFullAccessUsageDescription: "reminders",
  NSMicrophoneUsageDescription: "microphone",
  NSMotionUsageDescription: "motion",
  NSAppleMusicUsageDescription: "media-library",
  NSSiriUsageDescription: "siri",
  NSCameraUsageDescription: null,
  NSUserTrackingUsageDescription: null,
});

/** The services to grant for an app's Info.plist, in a stable order, and the declared ones no service grants (by their key). */
export function declaredServices(info = {}) {
  const services = [];
  const ungrantable = [];
  for (const [key, service] of Object.entries(PRIVACY_SERVICES)) {
    if (typeof info[key] !== "string") continue;
    if (service === null) ungrantable.push(key.replace(/^NS|UsageDescription$/g, "").toLowerCase());
    else if (!services.includes(service)) services.push(service);
  }
  return { services, ungrantable };
}

/**
 * The phone's own screens from `simctl io enumerate`'s "Connected Screens": `[{ id, name, device, w, h, scale }]`, integrated
 * screens only (a TV out, CarPlay or resizable scene is never the phone), in the order simctl lists them. Empty when the text has
 * no such list (an older simctl), which the screenshot reads as one screen.
 */
export function screensOf(text) {
  const out = [];
  let one = null;
  const close = () => {
    if (one && /^integrated$/i.test(one.type ?? "") && one.id && one.w > 0 && one.h > 0) {
      const { type, ...screen } = one;
      out.push(screen);
    }
    one = null;
  };
  for (const line of String(text ?? "").split("\n")) {
    const pair = /^\s*([A-Za-z][A-Za-z ]*?):\s*(.*)$/.exec(line);
    if (!pair) continue;
    const [, key, value] = pair;
    if (key === "Screen ID") {
      close();
      one = { id: value.trim() };
    } else if (!one) continue;
    else if (key === "Name") one.name = value.trim();
    else if (key === "Device Name") one.device = value.trim();
    else if (key === "Screen Type") one.type = value.trim();
    else if (key === "Preferred UI Scale") one.scale = Number.parseFloat(value) || undefined;
    else if (key === "Pixel Size") {
      const size = /\{\s*(\d+)\s*,\s*(\d+)\s*\}/.exec(value);
      if (size) [one.w, one.h] = [Number(size[1]), Number(size[2])];
    } else if (key === "Port" || key === "Class") close();
  }
  close();
  return out;
}

/**
 * Which way a two-screen phone is folded, from the screen in use: the smaller (outer) screen is "folded", the larger (inner) one
 * "unfolded"; null on a phone with one screen.
 */
export function foldOf(screen, screens) {
  if (!screen || screens.length < 2) return null;
  const area = (one) => one.w * one.h;
  return screens.every((one) => one === screen || area(screen) <= area(one)) ? "folded" : "unfolded";
}

/** A pixel this dark or darker in each of red, green and blue counts as black. */
const BLACK_AT = 8;
const CHANNELS = { 2: 3, 6: 4 };

/**
 * Whether a PNG is black all over, read row by row and stopped at the first lit pixel, so a screen in use costs one row or two.
 * Only the 8-bit RGB and RGBA pictures simctl writes are read; any other picture is not called black.
 */
export function allBlack(bytes) {
  const buffer = Buffer.from(bytes ?? []);
  if (buffer.length < 33 || buffer.readUInt32BE(0) !== 0x89504e47) return false;
  let header = null;
  const parts = [];
  for (let at = 8; at + 8 <= buffer.length; ) {
    const length = buffer.readUInt32BE(at);
    const type = buffer.toString("latin1", at + 4, at + 8);
    const body = buffer.subarray(at + 8, at + 8 + length);
    if (type === "IHDR") header = { w: body.readUInt32BE(0), h: body.readUInt32BE(4), depth: body[8], color: body[9], interlace: body[12] };
    else if (type === "IDAT") parts.push(body);
    else if (type === "IEND") break;
    at += 12 + length;
  }
  const channels = CHANNELS[header?.color];
  if (!channels || header.depth !== 8 || header.interlace !== 0) return false;
  let raw;
  try {
    raw = zlib.inflateSync(Buffer.concat(parts));
  } catch {
    return false;
  }
  const stride = header.w * channels;
  if (raw.length < header.h * (stride + 1)) return false;
  let previous = new Uint8Array(stride);
  for (let y = 0; y < header.h; y += 1) {
    const filter = raw[y * (stride + 1)];
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    const row = new Uint8Array(stride);
    for (let x = 0; x < stride; x += 1) {
      const a = x >= channels ? row[x - channels] : 0;
      const b = previous[x];
      const c = x >= channels ? previous[x - channels] : 0;
      let value = line[x];
      if (filter === 1) value += a;
      else if (filter === 2) value += b;
      else if (filter === 3) value += (a + b) >> 1;
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        value += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      } else if (filter !== 0) return false;
      row[x] = value & 255;
      /* The fourth byte of an RGBA pixel is its alpha, which says nothing about light. */
      if (row[x] > BLACK_AT && !(channels === 4 && x % 4 === 3)) return false;
    }
    previous = row;
  }
  return true;
}

/** An answer without the command's printed output. */
const strip = ({ stdout, ...rest }) => (void stdout, rest);
