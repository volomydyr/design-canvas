/**
 * design-canvas — the project's settings, written once and read by the tools that would otherwise be told every time.
 *
 *   design-canvas/settings.json      committed, the project's own, never overwritten by an install
 *
 *   {
 *     "appUrl": "http://localhost:3042",              where this project's dev server answers
 *     "storageState": "design-canvas/auth-state.json", the saved login (a path; its contents are never read here)
 *     "browserChannel": "chrome",                      the installed Chrome, headless, only for an app whose video needs its codecs
 *     "browserEngine": "webkit",                       the engine the app's pages open in; a Tauri app gets "webkit" unasked
 *     "loginRoute": "/login",                          a sign-in route that is not called login or sign-in
 *     "locales": ["messages/en.json"],                 the shipped copy, for the preflight's claim check
 *     "allowWrites": ["/api/auth/verify"],             parts of an address the write guard lets through: a POST that only reads
 *     "allowReads": ["api.staging.example.com"],       hosts besides the app's the pages may send more than reads to (a backend
 *                                                      that lives elsewhere); reads reach any host, anything else is refused
 *     "apps": { "original": "http://localhost:3101" }  a second app the frames of a flow that says `app: "original"` are taken from
 *     "pictureScale": 2                                device pixels per CSS pixel in every web picture: 1 (the default) or 2,
 *                                                      for pictures that stay sharp when a recording zooms in close
 *   }
 *
 * And, for an app that does not build with `next build` and serve with `next start` (snap.mjs, capture-run.mjs):
 *
 *     "buildCommand": "npx dotenv -- next build"       the production build
 *     "serveCommand": "npx dotenv -- next start --port {port}"   serving it, `{port}` filled in
 *
 * Where a capture is taken from, and how the canvas's own build is made (snap.mjs, capture-run.mjs), each absent from the result
 * when the file does not name it:
 *
 *     "captureFrom": "dev"                             "build" (the default): a production build the run makes on its own port;
 *                                                      "dev": the dev server already running at "appUrl", nothing built, for
 *                                                      pages that work only in development (code gated on NODE_ENV)
 *     "buildEnv": { "NEXT_PUBLIC_FLAG": "1" }          variables the canvas's build and the server it starts get. NODE_ENV is
 *                                                      the canvas's own (production for a Next build, development for a Vite
 *                                                      build), whatever is written here; "captureFrom": "dev" is what shows a
 *                                                      page that works only on the dev server
 *     "memory": { "serverLimitGb": 12, "buildHeapMb": 10240 }
 *                                                      for a large app: the size above which an app server is named in a
 *                                                      line (6 GB, or a quarter of the memory on a bigger machine, when not
 *                                                      set; CANVAS_SERVER_LIMIT_GB still wins for one run), and the heap the
 *                                                      canvas's build starts with (node's default when not set; a build that
 *                                                      runs out of memory is built once more with a larger one, and says so)
 *
 * "buildFrom", "designFiles" and "designMarkers" are accepted and ignored, so a settings file that still holds them keeps
 * loading.
 *
 * Keys for an app that is not a Next app, each read into one shape below and absent from the result when the file does not
 * name it (a file without them reads exactly as it did before they existed):
 *
 *     "platform": "ios"                                web, react-native, ios, android or flutter: overrides what the files say
 *     "stack": "plain"                                 a web app's framework: next, react, vue, svelte, angular or plain, or an
 *                                                      object of the stack record's fields (tool/stack.mjs): { "router": "hash" }
 *     "prepare": "python3 build.py"                    run before pages are opened, for an app whose served files are built
 *     "prepareWatch": ["src/app.html"]                 run it again only when one of these is newer than the last run
 *     "storage": { "local": { "<key>": "<value>" | { "file": "<path>" } }, "session": { ... } }   planted on every frame
 *     "clock": "2026-10-31T09:41:00"                   the time every frame is taken at
 *     "devices": { "phone": { "touch": true } }        phone and tablet frames taken as by touch; "phone": { "only": true } for an
 *                                                      app made for phones only, which the web explorer takes no desktop frames of
 *     "backendSafe": true                              the app talks to a test or local backend, so a phone explorer may press Save
 *     "simulator": { "driver", "app", "devices", ... } the iOS Simulator (below); "own": true gives the project a simulator
 *                                                      of its own, made on the next device run (device/own-simulator.mjs)
 *     "emulator": { "driver", "device", "app", "linkBase", "settle", "devices" }   the Android emulator ("serial" and "avd"
 *                                                      are read as "device", "appId" as "app")
 *     "xcode": { "project" | "workspace", "scheme", "appFolder"?, "urlScheme"? }    how an iPhone app is built
 *     "gradle": { "module"?: ":app", "variant"?: "debug" }                          how an Android app is built and installed
 *     "flutter": { "target"?, "vmService"?, "pidFile"? }                            the canvas entrypoint and flutter run's files
 *     "apps": { "original": { "worktree": "../shop-original", "simulator": { "bundleId", "driver", "metroPort"? } } }
 *                                                      a phone app's original, installed beside it on the same phone
 *
 * The installer's answer to its one question (add the local hook or not) is not here: this file is committed and an answer is
 * about one machine, so the installer keeps it in a file on the machine.
 *
 * These are facts about the project (the session, the browser, the port, the login route), so they live in the project once
 * instead of being typed into every command.
 *
 * There is no default port: on a machine with several apps running, a guessed port is often another project's dev server. A
 * tool that cannot find the port says where to write it. `round.mjs` also proves the server it reaches serves this project's
 * declaration.
 *
 * Unknown keys are refused, because a typo in a settings file ("browserchannel") would otherwise read as no setting at all.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { existsSync, readFileSync, realpathSync } from "node:fs";
import path from "node:path";

import { baselineFileOf, useProjectMemory } from "./app-health.mjs";
import { die } from "./browser-guards.mjs";
import { allowReads, allowWrites } from "./network.mjs";

const KEYS = [
  "appUrl",
  "simulator",
  "storageState",
  "browserChannel",
  "browserEngine",
  "loginRoute",
  "locales",
  "flagPct",
  "pictureScale",
  /* Accepted and ignored. */
  "buildFrom",
  "designFiles",
  "designMarkers",
  "allowWrites",
  "allowReads",
  "canvasPort",
  "cameraFeed",
  "buildCommand",
  "serveCommand",
  "apps",
  /* For apps that are not Next apps: platforms, web stacks and phone builds. */
  "platform",
  "stack",
  "prepare",
  "prepareWatch",
  "storage",
  "clock",
  "devices",
  "backendSafe",
  "emulator",
  "xcode",
  "gradle",
  "flutter",
  /* Where a capture is taken from, and the canvas's build. */
  "captureFrom",
  "buildEnv",
  "memory",
];

/** What `captureFrom` may name. */
export const CAPTURE_FROM = ["build", "dev"];
/** The variables the canvas sets on its own build, which `buildEnv` may not change. */
const CANVAS_VARIABLES = ["CANVAS_BUILD_DIR", "NEXT_PUBLIC_CANVAS_PINS"];

/** What `platform` may name. An Expo app is a React Native app. */
export const PLATFORMS = ["web", "react-native", "ios", "android", "flutter"];

/** What `stack` may name: a web app's framework, or none (`plain`). */
export const STACKS = ["next", "react", "vue", "svelte", "angular", "plain"];

/** The fields of the web stack record `stack` may set as an object (tool/stack.mjs), each with what it must be. */
const filled = (value) => typeof value === "string" && value.trim() !== "";
const filledList = (value) => Array.isArray(value) && value.every(filled);
const STACK_RECORD = {
  kind: { ok: (value) => STACKS.includes(value), is: `one of ${STACKS.join(", ")}` },
  router: { ok: (value) => ["file", "history", "hash", "none"].includes(value), is: "one of file, history, hash, none" },
  bundler: { ok: (value) => ["next", "vite", "angular", "webpack", "none"].includes(value), is: "one of next, vite, angular, webpack, none" },
  desktop: { ok: (value) => value === null || ["electron", "tauri"].includes(value), is: `"electron", "tauri" or null` },
  optionExt: { ok: (value) => filled(value) && value.startsWith("."), is: `a file extension like ".js"` },
  sourceExts: { ok: (value) => filledList(value) && value.every((one) => one.startsWith(".")), is: `a list of file extensions like [".html"]` },
  ownerReader: { ok: (value) => ["react", "vue", "svelte", "angular", "dom"].includes(value), is: "one of react, vue, svelte, angular, dom" },
  pin: { ok: (value) => ["layout", "runtime"].includes(value), is: "layout or runtime" },
  slot: { ok: (value) => ["jsx", "vue", "svelte", "angular", "dom"].includes(value), is: "one of jsx, vue, svelte, angular, dom" },
  specimen: { ok: (value) => ["next-route", "page-slot", "cuts"].includes(value), is: "one of next-route, page-slot, cuts" },
  devProbe: { ok: (value) => value === null || isPlainObject(value), is: "an object or null" },
  build: {
    ok: (value) => isPlainObject(value) && Object.entries(value).every(([key, one]) => ["cmd", "serve", "static"].includes(key) && (one === null || filled(one))),
    is: `{ "cmd"?: "<command>", "serve"?: "<command with {port}>", "static"?: "<folder>" }, each a string or null`,
  },
  devOverlays: { ok: filledList, is: "a list of CSS selectors" },
  hmrSockets: { ok: filledList, is: "a list of patterns, as text" },
};

/** How each phone is steered. `link` is today's: a deep link per frame, nothing read back. */
export const SIMULATOR_DRIVERS = ["link", "xcuitest", "rn-probe", "flutter"];
export const EMULATOR_DRIVERS = ["link", "uiautomator", "compose", "rn-probe", "flutter"];

/** A deep link base: a scheme and `//`, anything after it. */
const LINK_BASE = /^[a-z][a-z\d+.-]*:\/\//i;

/** An ISO date, or a date and a time with optional seconds, fraction and zone. */
const ISO_TIME = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})?)?$/;

/** A second app's name in `apps`: lowercase letters, digits and dashes. */
export const APP_NAME = /^[a-z][a-z0-9-]*$/;

/** What to write when there is no file: printed in the one line that says so. */
export const SETTINGS_EXAMPLE = `{ "appUrl": "http://localhost:<this project's dev port>", "storageState": "design-canvas/auth-state.json", "locales": ["messages/en.json"] }`;

/**
 * Read `design-canvas/settings.json`. A missing file is an empty settings object, not an error (every tool works without
 * one); the tools that cannot work without an address call `requireAppUrl`.
 *
 * Paths in it are relative to the project root (the folder that holds `design-canvas/`), which is where a person would
 * type them from.
 */
/** Whether `relative` (resolved against the project) lies inside it: by real paths when the file exists, else as written. */
function insideProject(root, relative) {
  const real = (at) => {
    try {
      return realpathSync(at);
    } catch {
      return null;
    }
  };
  const where = path.resolve(root, relative);
  const file = real(where);
  const base = file ? real(root) ?? root : root;
  return (file ?? where).startsWith(`${base}${path.sep}`);
}

export function loadSettings(canvasDir, who) {
  const settings = parseSettings(canvasDir, (message) => die(who, message));
  /* Every tool that opens a browser reads its settings here first, so the write guard always knows the project's list. */
  allowWrites(settings.allowWrites);
  /* And the data guard knows which hosts are the project's own. */
  allowReads({ apps: [settings.appUrl, ...Object.values(settings.apps ?? {})].filter(Boolean), hosts: settings.allowReads ?? [] });
  /* And the memory check knows the project's server limit and where a fresh server's size is kept. */
  useProjectMemory({ serverLimitGb: settings.memory?.serverLimitGb ?? null, baselineFile: baselineFileOf(canvasDir) });
  return settings;
}

/** Thrown by the safe reader's `fail`, so one validation serves both a tool that exits and a hook that must not. */
class SettingsProblem extends Error {}

/**
 * The same read and the same validation as `loadSettings`, for a caller that must never exit the process. `die` exits with
 * code 2, and in a Claude Code PreToolUse hook exit code 2 means "block this edit": a typo in settings.json would then block
 * every edit in the project. So the hook reads through here and gets `{ settings, error }` back: `settings` is the parsed
 * object (null when there is a problem) and `error` is one line (null when there is none).
 */
export function readSettingsSafe(canvasDir) {
  try {
    const settings = parseSettings(canvasDir, (message) => {
      throw new SettingsProblem(message);
    });
    return { settings, error: null };
  } catch (error) {
    return { settings: null, error: String(error?.message ?? error).split("\n")[0] };
  }
}

/** The validation itself. `fail(message)` ends the read: the exiting tools pass `die`, the safe reader passes a thrower. */
function parseSettings(canvasDir, fail) {
  const file = path.join(canvasDir, "settings.json");
  const none = {
    file: null,
    appUrl: null,
    port: null,
    storageState: null,
    browserChannel: null,
    loginRoute: null,
    locales: [],
    flagPct: null,
    allowWrites: [],
    canvasPort: null,
    cameraFeed: null,
    buildCommand: null,
    serveCommand: null,
    simulator: null,
    apps: {},
  };
  if (!existsSync(file)) return none;
  let raw;
  try {
    raw = JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    return fail(`design-canvas/settings.json is not valid JSON (${String(error.message).split("\n")[0]})`);
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return fail("design-canvas/settings.json must be one object, like " + SETTINGS_EXAMPLE);
  /* "port" was a second way to give the address; one way is enough. */
  if (raw.port !== undefined) return fail(`design-canvas/settings.json: "port" is no longer read; write the address instead: "appUrl": "http://localhost:${raw.port}"`);
  for (const key of Object.keys(raw))
    if (!KEYS.includes(key)) return fail(`design-canvas/settings.json has an unknown key "${key}". The keys are: ${KEYS.join(", ")}`);
  const root = path.dirname(canvasDir);
  const text = (key) => {
    if (raw[key] === undefined) return null;
    if (typeof raw[key] !== "string" || raw[key].trim() === "") return fail(`design-canvas/settings.json: "${key}" must be a non-empty string`);
    return raw[key].trim();
  };
  /* The engine the app's pages open in: "chromium" or "webkit"; left out, a Tauri app gets Safari's engine (page-engine.mjs). */
  const engineOf = () => {
    const named = text("browserEngine");
    if (named === null || ["chromium", "webkit"].includes(named)) return named;
    return fail(`design-canvas/settings.json: "browserEngine" is "chromium" or "webkit", not "${named}"`);
  };
  /* A React Native app photographed in the iOS Simulator: `linkBase` is what each route is appended to for its deep link (Expo
     Go: "exp://127.0.0.1:<metro port>/--"; a built app: "<scheme>://"), `device` the simulator (a UDID, default the booted one),
     `settle` the wait after a link in milliseconds, `bundleId` the app the capture starts again after a frame that asks for it
     (Expo Go's by default).
     Any app in the iOS Simulator may also name `driver` (how frames are reached: `link` is the deep link above; the others steer
     the app from inside and need no `linkBase`), `app` (another name for `bundleId`) and `devices` (a phone and a tablet by
     UDID). `driver` and `devices` are in the result only when given, so a file written for the link driver reads as before. */
  const simulator = raw.simulator === undefined ? null : readSimulator(raw.simulator, fail);
  const platformKeys = readPlatformKeys(raw, root, fail);
  let appUrl = text("appUrl");
  if (appUrl !== null) {
    if (!/^https?:\/\/[^\s/]+/.test(appUrl)) return fail(`design-canvas/settings.json: "appUrl" must start with http:// or https://, got "${appUrl}"`);
    appUrl = appUrl.replace(/\/+$/, "");
  }
  /* The port, read out of the address, for the tools that print it. */
  const port = appUrl !== null && new URL(appUrl).port ? Number(new URL(appUrl).port) : null;
  const locales = raw.locales === undefined ? [] : raw.locales;
  if (!Array.isArray(locales) || locales.some((one) => typeof one !== "string" || one.trim() === ""))
    return fail(`design-canvas/settings.json: "locales" must be a list of file paths`);
  const flagPct = raw.flagPct === undefined ? null : raw.flagPct;
  if (flagPct !== null && !(typeof flagPct === "number" && flagPct >= 0 && flagPct <= 100)) return fail(`design-canvas/settings.json: "flagPct" must be a number from 0 to 100`);
  /* Absent from the result when the file does not name it, so a file without it reads exactly as before. */
  if (raw.pictureScale !== undefined && raw.pictureScale !== 1 && raw.pictureScale !== 2)
    return fail(`design-canvas/settings.json: "pictureScale" is 1 or 2 (device pixels per CSS pixel in every picture)`);
  const strings = (key, what) => {
    const value = raw[key] === undefined ? [] : raw[key];
    if (!Array.isArray(value) || value.some((one) => typeof one !== "string" || one.trim() === ""))
      return fail(`design-canvas/settings.json: "${key}" must be a list of ${what}`);
    return value.map((one) => one.trim());
  };
  const allowed = strings("allowWrites", "parts of an address");
  /* Host names, with a port when only that port is meant: an address part or a scheme here would never match a host. */
  if (raw.allowReads !== undefined) {
    if (!Array.isArray(raw.allowReads))
      return fail(`design-canvas/settings.json: "allowReads" must be a list of host names, like ["api.staging.example.com"]`);
    for (const one of raw.allowReads) {
      const entry = typeof one === "string" ? one.trim() : "";
      if (/^[a-z0-9.-]+(?::\d{1,5})?$/i.test(entry) && /[a-z0-9]/i.test(entry)) continue;
      let host = null;
      try {
        host = /^[a-z][a-z0-9+.-]*:\/\//i.test(entry) ? new URL(entry).host : null;
      } catch {
        host = null;
      }
      return fail(
        `design-canvas/settings.json: "allowReads" takes host names, like "api.staging.example.com", got ${JSON.stringify(one)}` +
          (host ? `: write "${host}"` : ""),
      );
    }
  }
  const capture = readCaptureKeys(raw, appUrl, fail);
  const storage = text("storageState");
  const feed = text("cameraFeed");
  if (feed !== null && !/\.(y4m|mjpeg)$/i.test(feed)) return fail(`design-canvas/settings.json: "cameraFeed" must name a .y4m or .mjpeg file, which is what Chromium's fake camera plays`);
  /* The clip lives inside the project, judged by its real path (a link is followed): the canvas server plays it to every page it
     opens, so it never reaches a file elsewhere on the machine. */
  if (feed !== null && !insideProject(root, feed))
    return fail(`design-canvas/settings.json: "cameraFeed" names ${feed}, which is not inside the project: keep the clip inside the project, for example design-canvas/camera-feed.mjpeg`);
  /* The port the canvas tool itself is served on (tool/serve.mjs); without it the first free one from 4100. */
  const canvasPort = raw.canvasPort === undefined ? null : raw.canvasPort;
  if (canvasPort !== null && !(Number.isInteger(canvasPort) && canvasPort > 0 && canvasPort < 65536)) return fail(`design-canvas/settings.json: "canvasPort" must be a port number`);
  /* Other apps beside the project's own, by name: today's app, run from the commit a redesign branched from on a port of its own,
     whose frames the switch under a redesigned frame flips to. A flow or a screen that says `app: "<name>"` is photographed there. */
  const apps = {};
  /* A phone app's original is built from a worktree instead of served on a port. It is kept out of `apps`, which every web tool
     reads as addresses, so a name with a worktree is simply not an address there. */
  const worktrees = {};
  /* Every phone app by name, with how it is reached (`readPhoneApp`): what the device capture opens an `app` frame with. */
  const phoneApps = {};
  if (raw.apps !== undefined) {
    if (!raw.apps || typeof raw.apps !== "object" || Array.isArray(raw.apps))
      return fail(`design-canvas/settings.json: "apps" names other apps by name, like { "original": "http://localhost:3101" }`);
    for (const [name, url] of Object.entries(raw.apps)) {
      if (!APP_NAME.test(name)) return fail(`design-canvas/settings.json: the app name "${name}" in "apps" is lowercase letters, digits and dashes`);
      if (isPlainObject(url)) {
        if (raw.platform === "web" || raw.stack !== undefined)
          return fail(`design-canvas/settings.json: "apps.${name}" names a worktree, which only a phone app builds: a web app's other app runs on a port of its own, like "http://localhost:3101"`);
        const phoneApp = readPhoneApp(name, url, root, fail);
        if (phoneApp.worktree) worktrees[name] = phoneApp.worktree;
        phoneApps[name] = phoneApp;
        continue;
      }
      if (typeof url !== "string" || !/^https?:\/\/[^\s/]+/.test(url.trim())) return fail(`design-canvas/settings.json: "apps.${name}" must start with http:// or https://, got "${url}"`);
      const at = url.trim().replace(/\/+$/, "");
      if (appUrl !== null && new URL(at).origin === new URL(appUrl).origin)
        return fail(`design-canvas/settings.json: "apps.${name}" is the address of "appUrl" (${appUrl}): a second app runs on a port of its own`);
      apps[name] = at;
    }
  }
  return {
    file,
    appUrl,
    apps,
    port,
    storageState: storage === null ? null : path.resolve(root, storage),
    cameraFeed: feed === null ? null : path.resolve(root, feed),
    browserChannel: text("browserChannel"),
    /* Present only when named, so a settings file without it reads exactly as before. */
    ...(raw.browserEngine !== undefined ? { browserEngine: engineOf() } : {}),
    loginRoute: text("loginRoute"),
    /* How the app builds and serves itself as a production build, when not `next build` and `next start --port {port}` (an app
       that reads its environment through a wrapper, another framework). `{port}` is filled in. */
    buildCommand: text("buildCommand"),
    serveCommand: text("serveCommand"),
    locales: locales.map((one) => path.resolve(root, one)),
    flagPct,
    ...(raw.pictureScale !== undefined ? { pictureScale: raw.pictureScale } : {}),
    allowWrites: allowed,
    ...(raw.allowReads !== undefined ? { allowReads: raw.allowReads.map((one) => one.trim().toLowerCase()) } : {}),
    canvasPort,
    simulator,
    ...capture,
    ...platformKeys,
    ...(Object.keys(worktrees).length > 0 ? { appWorktrees: worktrees } : {}),
    ...(Object.keys(phoneApps).length > 0 ? { phoneApps } : {}),
  };
}

/**
 * A `simulator` block, the project's own or another phone app's (`apps.<name>.simulator`, `label` says which), checked and read
 * into its shape. `metroPort` is the port Metro serves a React Native app's bundle on, when not 8081 and not in its scripts.
 */
function readSimulator(sim, fail, label = "simulator") {
  const usage = `design-canvas/settings.json: "${label}" is { "linkBase": "exp://127.0.0.1:8081/--" (or "<scheme>://"), "device"?: "<udid>", "settle"?: 2500, "bundleId"?: "<app id>" } (a "driver" other than "link" needs no "linkBase")`;
  if (!sim || typeof sim !== "object") return fail(usage);
  if (sim.driver !== undefined && !SIMULATOR_DRIVERS.includes(sim.driver))
    return fail(`design-canvas/settings.json: ${label} "driver" is one of ${SIMULATOR_DRIVERS.join(", ")}`);
  const link = (sim.driver ?? "link") === "link";
  if (link && (typeof sim.linkBase !== "string" || !LINK_BASE.test(sim.linkBase))) return fail(usage);
  if (sim.linkBase !== undefined && (typeof sim.linkBase !== "string" || !LINK_BASE.test(sim.linkBase)))
    return fail(`design-canvas/settings.json: ${label} "linkBase" is a deep link base like "exp://127.0.0.1:8081/--" or "<scheme>://"`);
  if (sim.device !== undefined && (typeof sim.device !== "string" || !/^[\w-]+$/.test(sim.device))) return fail(`design-canvas/settings.json: ${label} "device" is a UDID or "booted"`);
  if (sim.settle !== undefined && !(Number.isInteger(sim.settle) && sim.settle >= 0 && sim.settle <= 60000)) return fail(`design-canvas/settings.json: ${label} "settle" is whole milliseconds, 0 to 60000`);
  for (const key of ["bundleId", "app"])
    if (sim[key] !== undefined && (typeof sim[key] !== "string" || !/^[\w.-]+$/.test(sim[key]))) return fail(`design-canvas/settings.json: ${label} "${key}" is an app id like "host.exp.Exponent"`);
  if (sim.app !== undefined && sim.bundleId !== undefined && sim.app !== sim.bundleId)
    return fail(`design-canvas/settings.json: ${label} "app" and "bundleId" are one value under two names: keep one`);
  if (sim.own !== undefined && typeof sim.own !== "boolean")
    return fail(`design-canvas/settings.json: ${label} "own" is true or false: true gives the project a simulator of its own (device/own-simulator.mjs)`);
  if (sim.metroPort !== undefined && !(Number.isInteger(sim.metroPort) && sim.metroPort > 0 && sim.metroPort < 65536))
    return fail(`design-canvas/settings.json: ${label} "metroPort" is a port number, the one Metro serves the app's bundle on`);
  const devices = sim.devices === undefined ? null : phoneDevices(sim.devices, /^[\w-]+$/);
  if (devices === false)
    return fail(`design-canvas/settings.json: ${label} "devices" names "phone" and "tablet", each a UDID: { "phone": "<udid>", "tablet": "<udid>" }`);
  return {
    linkBase: sim.linkBase === undefined ? null : sim.linkBase.replace(/\/+$/, ""),
    device: sim.device ?? "booted",
    settle: sim.settle ?? 2500,
    bundleId: sim.bundleId ?? sim.app ?? (sim.linkBase?.startsWith("exp://") ? "host.exp.Exponent" : null),
    ...(sim.driver !== undefined ? { driver: sim.driver } : {}),
    ...(sim.metroPort !== undefined ? { metroPort: sim.metroPort } : {}),
    ...(devices ? { devices } : {}),
    ...(sim.own !== undefined ? { own: sim.own } : {}),
  };
}

/**
 * Another phone app (`apps.<name>` as an object): the app a redesign replaces, installed beside it on the same phone. `simulator`
 * says how it is reached, in the words of the project's own block, without a phone of its own (it is photographed on the
 * project's); `worktree` is its folder, which the rn-probe driver needs (the canvas's part in that app reads its own canvas
 * server). `{ "worktree" }` alone names a folder and nothing to reach it with yet. `{ name, worktree?, simulator? }`.
 */
function readPhoneApp(name, entry, root, fail) {
  const label = `apps.${name}`;
  const usage = `design-canvas/settings.json: "${label}" is an address ("http://localhost:3101") or, for a phone app, { "worktree"?: "<folder>", "simulator": { "bundleId": "<its app id>", "driver": "rn-probe" | "xcuitest" | "link", "metroPort"?: <port> } }`;
  const keys = Object.keys(entry);
  if (keys.length === 0 || keys.some((key) => key !== "worktree" && key !== "simulator")) return fail(usage);
  let worktree;
  if (entry.worktree !== undefined) {
    if (typeof entry.worktree !== "string" || entry.worktree.trim() === "") return fail(usage);
    worktree = path.resolve(root, entry.worktree.trim());
    if (worktree === path.resolve(root))
      return fail(`design-canvas/settings.json: "${label}" names this project's own folder: the other app is a worktree of its own, like "../<project>-original"`);
  }
  if (entry.simulator === undefined) return { worktree };
  for (const key of ["device", "devices"])
    if (entry.simulator?.[key] !== undefined)
      return fail(`design-canvas/settings.json: "${label}" is photographed on the project's own phone, so its "simulator" names no "${key}": take "${key}" out`);
  const simulator = readSimulator(entry.simulator, fail, `${label}.simulator`);
  delete simulator.device;
  if (!simulator.bundleId) return fail(`design-canvas/settings.json: "${label}.simulator" names the app by its "bundleId", which the run brings to the front before its frames`);
  if (simulator.driver === "rn-probe" && !worktree)
    return fail(`design-canvas/settings.json: "${label}" is reached by the rn-probe driver, whose part in that app talks to that app's own canvas server: name its folder, "worktree": "../<its folder>"`);
  return { ...(worktree ? { worktree } : {}), simulator };
}

const isPlainObject = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);

/**
 * `captureFrom`, `buildEnv` and `memory`, each in the result only when the file names it. `appUrl` is the file's address, which
 * "captureFrom": "dev" photographs. `fail` ends the read, as in `parseSettings`.
 */
function readCaptureKeys(raw, appUrl, fail) {
  const say = (message) => fail(`design-canvas/settings.json: ${message}`);
  const out = {};
  if (raw.captureFrom !== undefined) {
    if (!CAPTURE_FROM.includes(raw.captureFrom))
      return say(`"captureFrom" is "build" (a production build the run makes, the default) or "dev" (the dev server running at "appUrl", for pages that work only in development)`);
    if (raw.captureFrom === "dev" && appUrl === null) return say(`"captureFrom": "dev" photographs the dev server running at "appUrl", and there is no "appUrl": write its address`);
    out.captureFrom = raw.captureFrom;
  }
  if (raw.buildEnv !== undefined) {
    if (!isPlainObject(raw.buildEnv)) return say(`"buildEnv" is an object of variables for the canvas's build, like { "NEXT_PUBLIC_FLAG": "1" }`);
    for (const [name, value] of Object.entries(raw.buildEnv)) {
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) return say(`"${name}" in "buildEnv" is not a variable name: letters, digits and underscores, not starting with a digit`);
      if (name === "NODE_ENV")
        return say(
          `"buildEnv" cannot set NODE_ENV: the canvas sets it for its own build (production for a Next build, development for a Vite build), whatever is written here; for pages that work only on the dev server, write "captureFrom": "dev" to photograph the running dev server`,
        );
      if (CANVAS_VARIABLES.includes(name)) return say(`"buildEnv" cannot set ${name}: ${name} is set by the canvas itself`);
      if (typeof value !== "string") return say(`buildEnv "${name}" must be a string, like "1"`);
    }
    out.buildEnv = { ...raw.buildEnv };
  }
  if (raw.memory !== undefined) {
    const memory = raw.memory;
    const keys = ["serverLimitGb", "buildHeapMb"];
    if (!isPlainObject(memory)) return say(`"memory" is { "serverLimitGb"?: <gigabytes an app server may hold>, "buildHeapMb"?: <megabytes of heap for the canvas's build> }`);
    for (const key of Object.keys(memory)) if (!keys.includes(key)) return say(`"memory" has an unknown key "${key}". The keys are: ${keys.join(", ")}`);
    if (memory.serverLimitGb !== undefined && !(typeof memory.serverLimitGb === "number" && memory.serverLimitGb > 0 && memory.serverLimitGb <= 1024))
      return say(`memory "serverLimitGb" is a number of gigabytes, like 12: the size above which an app server is named in a line (a run goes on)`);
    if (memory.buildHeapMb !== undefined && !(Number.isInteger(memory.buildHeapMb) && memory.buildHeapMb >= 1024 && memory.buildHeapMb <= 1024 * 1024))
      return say(`memory "buildHeapMb" is whole megabytes, 1024 or more, like 10240: the heap the canvas's build starts with`);
    out.memory = { ...memory };
  }
  return out;
}

/**
 * Which server a capture is taken from: `{ reuse, port, from }`. `--reuse` (`reuse`, with `port` from `--port`) wins, "flag";
 * then "captureFrom": "dev", which reuses the dev server at `appUrl` on its port, "settings"; else a production build this run
 * makes, on `port` when one was asked, "build". `port` is a number or null (the caller's default).
 */
export function captureServer(settings, { reuse = false, port = null } = {}) {
  const asked = port === null || port === undefined ? null : Number(port);
  if (reuse) return { reuse: true, port: asked, from: "flag" };
  if (settings?.captureFrom === "dev" && settings.appUrl) {
    const url = new URL(settings.appUrl);
    return { reuse: true, port: Number(url.port || (url.protocol === "https:" ? 443 : 80)), from: "settings" };
  }
  return { reuse: false, port: asked, from: "build" };
}

/** What `productionApp` takes from the settings for the canvas's build: `{ buildEnv?, buildHeapMb? }`, each only when named. */
export function buildOptions(settings) {
  return {
    ...(settings?.buildEnv ? { buildEnv: { ...settings.buildEnv } } : {}),
    ...(settings?.memory?.buildHeapMb ? { buildHeapMb: settings.memory.buildHeapMb } : {}),
  };
}

/** `{ phone?, tablet? }`, each a device id matching `pattern`, or false when it is anything else. */
function phoneDevices(value, pattern) {
  if (!isPlainObject(value)) return false;
  for (const [name, id] of Object.entries(value)) if (!["phone", "tablet"].includes(name) || typeof id !== "string" || !pattern.test(id)) return false;
  return { ...value };
}

/** True for a real calendar date and clock time written the ISO way (`ISO_TIME`). */
function isoTime(value) {
  if (typeof value !== "string" || !ISO_TIME.test(value) || Number.isNaN(Date.parse(value))) return false;
  const [year, month, day] = value.slice(0, 10).split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

/**
 * The keys of an app that is not a Next app (the list at the top of this file), each in the result only when the file names it.
 * `fail` ends the read, as in `parseSettings`.
 */
function readPlatformKeys(raw, root, fail) {
  const say = (message) => fail(`design-canvas/settings.json: ${message}`);
  const out = {};
  /* A key's own object refuses keys it does not have, as the file does, so a typo inside one is not read as no setting. */
  const only = (where, value, keys) => {
    for (const key of Object.keys(value)) if (!keys.includes(key)) return say(`${where} has an unknown key "${key}". The keys are: ${keys.join(", ")}`);
  };
  const word = (where, value, key) => {
    if (value[key] === undefined) return null;
    if (typeof value[key] !== "string" || value[key].trim() === "") return say(`${where} "${key}" must be a non-empty string`);
    return value[key].trim();
  };

  if (raw.platform !== undefined) {
    if (!PLATFORMS.includes(raw.platform)) return say(`"platform" is one of ${PLATFORMS.join(", ")} (an Expo app is react-native)`);
    out.platform = raw.platform;
  }
  /* A kind name, or an object of the web stack record's own fields (tool/stack.mjs), with or without a kind: { "router": "hash" }
     keeps what the files say and changes the router only. */
  if (raw.stack !== undefined) {
    if (isPlainObject(raw.stack)) {
      for (const [key, value] of Object.entries(raw.stack)) {
        const check = STACK_RECORD[key];
        if (!check) return say(`"stack" has an unknown key "${key}". The keys are: ${Object.keys(STACK_RECORD).join(", ")}`);
        if (!check.ok(value)) return say(`stack "${key}" is ${check.is}`);
      }
      out.stack = structuredClone(raw.stack);
    } else if (STACKS.includes(raw.stack)) out.stack = raw.stack;
    else return say(`"stack" is one of ${STACKS.join(", ")}, or an object of the stack's fields like { "router": "hash" }`);
    if (raw.platform !== undefined && raw.platform !== "web") return say(`"stack" names a web app's framework, and "platform" is "${raw.platform}"`);
  }

  /* A build step the served files come from (a script that writes public/ from src/). */
  if (raw.prepare !== undefined) {
    if (typeof raw.prepare !== "string" || raw.prepare.trim() === "") return say(`"prepare" must be a non-empty string`);
    out.prepare = raw.prepare.trim();
  }
  if (raw.prepareWatch !== undefined) {
    if (!Array.isArray(raw.prepareWatch) || raw.prepareWatch.some((one) => typeof one !== "string" || one.trim() === "")) return say(`"prepareWatch" must be a list of file paths`);
    if (out.prepare === undefined) return say(`"prepareWatch" names the files whose change runs "prepare" again, and there is no "prepare"`);
  }
  if (out.prepare !== undefined) out.prepareWatch = (raw.prepareWatch ?? []).map((one) => path.resolve(root, one.trim()));

  /* Storage planted on every frame before the app's own scripts run. A value too long for this file lives in a file of its own,
     read by the tool that plants it, so it stays inside the project like the camera clip. */
  if (raw.storage !== undefined) {
    if (!isPlainObject(raw.storage))
      return say(`"storage" is { "local"?: { "<key>": "<value>" }, "session"?: { ... } }, each value a string or { "file": "<path inside the project>" }`);
    const storage = { local: {}, session: {} };
    for (const [area, values] of Object.entries(raw.storage)) {
      if (!(area in storage)) return say(`"storage" holds "local" and "session", not "${area}"`);
      if (!isPlainObject(values)) return say(`storage.${area} is { "<key>": "<value>" }`);
      for (const [name, value] of Object.entries(values)) {
        if (typeof value === "string") {
          storage[area][name] = value;
          continue;
        }
        const fileKeys = Object.keys(isPlainObject(value) ? value : {}).sort().join();
        if (!isPlainObject(value) || !["file", "file,theirs"].includes(fileKeys) || typeof value.file !== "string" || value.file.trim() === "")
          return say(`storage.${area} "${name}" is a string, or { "file": "<path inside the project>" } holding the value (with "theirs": true for data the reviewer gave)`);
        if (value.theirs !== undefined && value.theirs !== true) return say(`storage.${area} "${name}" "theirs" is true, for data the reviewer gave, or left out`);
        const file = value.file.trim();
        if (!insideProject(root, file))
          return say(`storage.${area} "${name}" names ${file}, which is not inside the project: keep the value inside it, for example design-canvas/seeds/${name}.json`);
        storage[area][name] = { file: path.resolve(root, file), ...(value.theirs ? { theirs: true } : {}) };
      }
    }
    out.storage = storage;
  }

  if (raw.clock !== undefined) {
    if (!isoTime(raw.clock)) return say(`"clock" is an ISO date or time, like "2026-10-31T09:41:00"`);
    out.clock = raw.clock;
  }

  /* Touch changes what a page draws (hover styles, phone-only gates), so it is asked for per device and off unless said. */
  if (raw.devices !== undefined) {
    if (!isPlainObject(raw.devices)) return say(`"devices" is { "phone"?: { "touch": true }, "tablet"?: { "touch": true } }`);
    const devices = {};
    for (const [name, value] of Object.entries(raw.devices)) {
      if (!["phone", "tablet"].includes(name)) return say(`"devices" names "phone" and "tablet", not "${name}"`);
      if (!isPlainObject(value)) return say(`devices.${name} is { "touch": true } or { "touch": false }`);
      /* Phone-only is said of the phone: a tablet frame is never the only kind an app is made for. */
      only(`devices.${name}`, value, name === "phone" ? ["touch", "only"] : ["touch"]);
      if (value.touch !== undefined && typeof value.touch !== "boolean") return say(`devices.${name} "touch" is true or false`);
      if (value.only !== undefined && typeof value.only !== "boolean")
        return say(`devices.phone "only" is true or false: true for an app made for phones only, so the explorer takes no desktop frames`);
      devices[name] = { touch: value.touch ?? false, ...(value.only !== undefined ? { only: value.only } : {}) };
    }
    out.devices = devices;
  }

  if (raw.backendSafe !== undefined) {
    if (typeof raw.backendSafe !== "boolean")
      return say(`"backendSafe" is true or false: true once the app talks to a test or local backend, so a phone explorer may press its saves`);
    out.backendSafe = raw.backendSafe;
  }

  /* The Android emulator, the counterpart of `simulator`. New, so it always reads into its whole shape. */
  if (raw.emulator !== undefined) {
    const emu = raw.emulator;
    if (!isPlainObject(emu))
      return say(
        `"emulator" is { "driver"?: ${EMULATOR_DRIVERS.map((one) => `"${one}"`).join(" | ")}, "device"?: "<AVD name or adb serial>", "app"?: "<package>", "linkBase"?: "exp://10.0.2.2:8081/--", "settle"?: 2500, "devices"?: { "phone": "<AVD>", "tablet": "<AVD>" } }`,
      );
    /* `serial` and `avd` are other names for `device`, `appId` for `app`: the device layer reads the same fallbacks. */
    only("emulator", emu, ["driver", "device", "serial", "avd", "app", "appId", "linkBase", "settle", "devices"]);
    for (const [key, names] of [["device", ["device", "serial", "avd"]], ["app", ["app", "appId"]]]) {
      const given = names.filter((name) => emu[name] !== undefined);
      if (new Set(given.map((name) => JSON.stringify(emu[name]))).size > 1)
        return say(`emulator ${given.map((name) => `"${name}"`).join(" and ")} name one ${key === "device" ? "phone" : "app"}: keep one`);
    }
    if (emu.driver !== undefined && !EMULATOR_DRIVERS.includes(emu.driver)) return say(`emulator "driver" is one of ${EMULATOR_DRIVERS.join(", ")}`);
    const driver = emu.driver ?? "link";
    if (emu.linkBase === undefined && driver === "link") return say(`emulator "linkBase" is needed by the link driver: a deep link base like "exp://10.0.2.2:8081/--" or "<scheme>://"`);
    if (emu.linkBase !== undefined && (typeof emu.linkBase !== "string" || !LINK_BASE.test(emu.linkBase)))
      return say(`emulator "linkBase" is a deep link base like "exp://10.0.2.2:8081/--" or "<scheme>://"`);
    const serial = /^[\w.:-]+$/;
    for (const key of ["device", "serial", "avd"])
      if (emu[key] !== undefined && (typeof emu[key] !== "string" || !serial.test(emu[key]))) return say(`emulator "${key}" is an AVD name or an adb serial, or "booted"`);
    for (const key of ["app", "appId"])
      if (emu[key] !== undefined && (typeof emu[key] !== "string" || !/^[A-Za-z]\w*(\.[A-Za-z]\w*)+$/.test(emu[key]))) return say(`emulator "${key}" is a package name like "com.example.app"`);
    if (emu.settle !== undefined && !(Number.isInteger(emu.settle) && emu.settle >= 0 && emu.settle <= 60000)) return say(`emulator "settle" is whole milliseconds, 0 to 60000`);
    const devices = emu.devices === undefined ? null : phoneDevices(emu.devices, serial);
    if (devices === false) return say(`emulator "devices" names "phone" and "tablet", each an AVD name or an adb serial`);
    out.emulator = {
      driver,
      device: emu.device ?? emu.serial ?? emu.avd ?? "booted",
      app: emu.app ?? emu.appId ?? (emu.linkBase?.startsWith("exp://") ? "host.exp.exponent" : null),
      linkBase: emu.linkBase === undefined ? null : emu.linkBase.replace(/\/+$/, ""),
      settle: emu.settle ?? 2500,
      devices,
    };
  }

  /* How an iPhone app is built: one project or one workspace, the scheme, the folder the canvas's Swift files go into when the
     project syncs a folder, and the app's own URL scheme when it has one. */
  if (raw.xcode !== undefined) {
    const x = raw.xcode;
    if (!isPlainObject(x))
      return say(`"xcode" is { "project": "<name>.xcodeproj" (or "workspace": "<name>.xcworkspace"), "scheme": "<scheme>", "appFolder"?: "<folder>", "urlScheme"?: "<scheme>" }`);
    only("xcode", x, ["project", "workspace", "scheme", "appFolder", "urlScheme"]);
    if ((x.project === undefined) === (x.workspace === undefined))
      return say(`xcode names one of "project" (a .xcodeproj) or "workspace" (a .xcworkspace), not both and not neither`);
    const project = word("xcode", x, "project");
    const workspace = word("xcode", x, "workspace");
    if (project !== null && !project.endsWith(".xcodeproj")) return say(`xcode "project" is a .xcodeproj, like "Shop.xcodeproj"`);
    if (workspace !== null && !workspace.endsWith(".xcworkspace")) return say(`xcode "workspace" is a .xcworkspace, like "Shop.xcworkspace"`);
    if (x.scheme === undefined) return say(`xcode "scheme" must be a non-empty string`);
    const scheme = word("xcode", x, "scheme");
    const appFolder = word("xcode", x, "appFolder");
    if (x.urlScheme !== undefined && (typeof x.urlScheme !== "string" || !/^[a-z][a-z\d+.-]*$/i.test(x.urlScheme))) return say(`xcode "urlScheme" is the scheme alone, like "shop"`);
    out.xcode = {
      project: project === null ? null : path.resolve(root, project),
      workspace: workspace === null ? null : path.resolve(root, workspace),
      scheme,
      appFolder: appFolder === null ? null : path.resolve(root, appFolder),
      urlScheme: x.urlScheme ?? null,
    };
  }

  /* How an Android app is built and installed: `./gradlew <module>:install<Variant>`. */
  if (raw.gradle !== undefined) {
    const g = raw.gradle;
    if (!isPlainObject(g)) return say(`"gradle" is { "module"?: ":app", "variant"?: "debug" }`);
    only("gradle", g, ["module", "variant"]);
    if (g.module !== undefined && (typeof g.module !== "string" || !/^(:[\w-]+)+$/.test(g.module))) return say(`gradle "module" is a Gradle project path like ":app"`);
    if (g.variant !== undefined && (typeof g.variant !== "string" || !/^[a-z][A-Za-z0-9]*$/.test(g.variant))) return say(`gradle "variant" is a build variant like "debug" or "stagingDebug"`);
    out.gradle = { module: g.module ?? ":app", variant: g.variant ?? "debug" };
  }

  /* A Flutter app runs from the canvas's own entrypoint; `flutter run` writes the VM service address and its process id where
     the tools read them. */
  if (raw.flutter !== undefined) {
    const f = raw.flutter;
    if (!isPlainObject(f)) return say(`"flutter" is { "target"?: "design-canvas/flutter/canvas_main.dart", "vmService"?: "<file>", "pidFile"?: "<file>" }`);
    only("flutter", f, ["target", "vmService", "pidFile"]);
    const target = word("flutter", f, "target") ?? "design-canvas/flutter/canvas_main.dart";
    if (!target.endsWith(".dart")) return say(`flutter "target" is a .dart file, like "design-canvas/flutter/canvas_main.dart"`);
    out.flutter = {
      target: path.resolve(root, target),
      vmService: path.resolve(root, word("flutter", f, "vmService") ?? "design-canvas/rounds/vm-service.txt"),
      pidFile: path.resolve(root, word("flutter", f, "pidFile") ?? "design-canvas/rounds/flutter.pid"),
    };
  }
  return out;
}

/** The address of this project's app, or the one line that says where to write it. Never a guess. */
export function requireAppUrl(settings, who) {
  if (settings.appUrl) return settings.appUrl;
  return die(
    who,
    settings.file
      ? `design-canvas/settings.json names no "appUrl": write where this project's dev server answers`
      : `there is no design-canvas/settings.json, and this tool does not guess a port (3000 is usually a neighbor's app). Write it once: ${SETTINGS_EXAMPLE}`,
  );
}

/**
 * The address a frame is photographed and opened at: `base` (the run's address for the project's own app), or the address of the
 * app the frame says it is taken from (`app`, served on each screen from its flow or itself). A frame naming an app the settings do
 * not have gets null, and the tools say so before anything opens (`unknownApps`).
 */
export function frameBase(screen, { base, settings }) {
  if (!screen?.app) return base;
  return settings?.apps?.[screen.app] ?? null;
}

/** The frames that name an app the settings do not list, as one line each. */
export function unknownApps(screens, settings) {
  const out = [];
  const phone = Boolean(settings?.simulator || settings?.emulator);
  for (const screen of screens ?? [])
    if (screen?.app && !settings?.apps?.[screen.app] && !settings?.phoneApps?.[screen.app]?.simulator)
      out.push(
        `${screen.id}: is taken from the app "${screen.app}", which design-canvas/settings.json does not name: add "apps": { "${screen.app}": ` +
          (phone ? `{ "simulator": { "bundleId": "<its app id>", "driver": "rn-probe" }, "worktree": "../<its folder>" } }` : `"http://localhost:<its port>" }`),
      );
  return out;
}

/**
 * The settings and the folder a frame of another phone app is opened with (`apps.<name>` with a `simulator` block): the
 * project's settings with that app's `simulator` in place of the project's own, on the project's own phone, and that app's
 * folder as the root when it names one. Null for a name that is no phone app the settings can reach.
 */
export function phoneAppContext(settings, name, root) {
  const app = settings?.phoneApps?.[name];
  if (!app?.simulator) return null;
  const device = settings.simulator?.device ?? "booted";
  return { name, root: app.worktree ?? root, settings: { ...settings, simulator: { ...app.simulator, device, ...(settings.simulator?.devices ? { devices: settings.simulator.devices } : {}) } } };
}

/**
 * A screen of another app is the original behind a frame's switch: a frame of a reference flow, reached through `redesigns`.
 * The one drawn exception is an exploration option photographed from the app that builds it (its option page address).
 * Any other frame with `app` would sit beside the redesign as a frame of its own, so it is refused, naming the switch.
 */
export function drawnFromOtherApp(screens) {
  const out = [];
  for (const screen of screens ?? []) {
    if (!screen?.app || screen.explain || screen.view === "reference" || screen.view === "explain") continue;
    const where = String(screen.route ?? "").split(/[?#]/)[0];
    if (screen.view === "exploration" && !screen.context && /\/design-canvas\/explore\//.test(where)) continue;
    out.push(
      `${screen.id}: is taken from the app "${screen.app}" and drawn as a frame of its own beside the redesign. A screen of another ` +
        `app is the original behind a frame's switch: move it into a reference flow (reference: true, app: "${screen.app}") and name it ` +
        `from the redesigned frame with redesigns: "${screen.id}" (each frame of an exploration names its own)`,
    );
  }
  return out;
}

/** The second apps the given frames are taken from, by name, each with its address. */
export function appsUsed(screens, settings) {
  const names = [...new Set((screens ?? []).map((screen) => screen?.app).filter(Boolean))];
  return names.filter((name) => settings?.apps?.[name]).map((name) => ({ name, url: settings.apps[name] }));
}

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * The address a run opens: `--url` when given, else the file's `appUrl`, without a trailing slash, or null when neither names one.
 * A `--url` naming the file's own server under another loopback name (localhost, 127.0.0.1, [::1], the same port) is read as the
 * file's address: a saved login belongs to the exact address it was saved at, and the same server under another name opens
 * logged out. Another port (a production build) is used as given.
 */
export function appAddress(url, settings) {
  const own = settings?.appUrl ? settings.appUrl.replace(/\/+$/, "") : null;
  if (!url) return own;
  const given = url.replace(/\/+$/, "");
  try {
    const [a, b] = [new URL(given), new URL(own)];
    if (a.origin !== b.origin && a.protocol === b.protocol && a.port === b.port && LOOPBACK.has(a.hostname) && LOOPBACK.has(b.hostname)) return own;
  } catch {
    /* No file address, or not an address: the flag as given. */
  }
  return given;
}

/**
 * What one run uses: a flag (`--url`, `--storage-state`, `--browser-channel`, `--login-route`) wins, then the `CANVAS_*` variable,
 * then the file. `appUrl` is null when neither a flag nor the file names it; the tools that need it say where to write it.
 */
export function runSettings(argv, settings) {
  const flag = (name) => {
    const at = argv.indexOf(`--${name}`);
    return at === -1 ? undefined : argv[at + 1];
  };
  return {
    appUrl: appAddress(flag("url"), settings),
    storageState: flag("storage-state") ?? process.env.CANVAS_STORAGE_STATE ?? settings.storageState ?? undefined,
    browserChannel: flag("browser-channel") ?? process.env.CANVAS_BROWSER_CHANNEL ?? settings.browserChannel ?? undefined,
    loginRoute: flag("login-route") ?? process.env.CANVAS_LOGIN_ROUTE ?? settings.loginRoute ?? undefined,
  };
}

/**
 * The environment the other tools read their settings from, built from the file: the capture and the oracle both take the
 * session, the browser and the login route from `CANVAS_*` variables (or flags), so one file
 * serves them without either tool learning about it.
 */
export function settingsEnv(settings) {
  return {
    ...(settings.storageState ? { CANVAS_STORAGE_STATE: settings.storageState } : {}),
    ...(settings.browserChannel ? { CANVAS_BROWSER_CHANNEL: settings.browserChannel } : {}),
    ...(settings.browserEngine ? { CANVAS_BROWSER_ENGINE: settings.browserEngine } : {}),
    ...(settings.loginRoute ? { CANVAS_LOGIN_ROUTE: settings.loginRoute } : {}),
  };
}
