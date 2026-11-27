/**
 * The settings keys every platform reads (`tool/project-settings.mjs`), and the core's production guard on a bundler that is not
 * Next's (`canvasHidden` in core/types.ts).
 *
 *   1. Every settings file the tests wrote before these keys existed reads as the same object it read as then (the snapshot below
 *      was recorded from the reader at 3c9cb5b), so a Next project's settings mean exactly what they meant.
 *   2. Each new key is read into one shape and refused with one line when it is wrong.
 *   3. `canvasHidden()` answers without throwing where the page has no `process` (a Vite build replaces only
 *      `process.env.NODE_ENV`).
 *
 *   node --test tool/tests/settings-platforms.test.mjs
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

import { transformSync } from "esbuild";

import { readSettingsSafe } from "../project-settings.mjs";

const SKILL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

/** A project holding `raw` as its settings file; `root` is its real path, which every path in the result starts with. */
function settingsOf(raw) {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "canvas-settings-platforms-")));
  made.push(root);
  mkdirSync(path.join(root, "design-canvas"));
  if (raw !== undefined) writeFileSync(path.join(root, "design-canvas", "settings.json"), typeof raw === "string" ? raw : JSON.stringify(raw));
  return { root, ...readSettingsSafe(path.join(root, "design-canvas")) };
}

/** The result with the project's path written as `<root>`, so it compares with a recorded value. */
const portable = (value, root) => JSON.parse(JSON.stringify(value).split(root).join("<root>"));

/* ------------------------------------------------------------------ 1. today's files read the same */

/** What the reader at 3c9cb5b returned for an empty settings file. */
const EMPTY = {
  file: "<root>/design-canvas/settings.json",
  appUrl: null,
  apps: {},
  port: null,
  storageState: null,
  cameraFeed: null,
  browserChannel: null,
  loginRoute: null,
  buildCommand: null,
  serveCommand: null,
  locales: [],
  flagPct: null,
  allowWrites: [],
  canvasPort: null,
  simulator: null,
};

/** Each settings file the existing tests write, and what the reader at 3c9cb5b made of it (only the fields that differ from EMPTY). */
const TODAY = [
  [{}, {}],
  [
    { appUrl: "http://localhost:3042", storageState: "design-canvas/auth-state.json", browserChannel: "chrome", loginRoute: "/welcome", locales: ["messages/en.json"] },
    { appUrl: "http://localhost:3042", port: 3042, storageState: "<root>/design-canvas/auth-state.json", browserChannel: "chrome", loginRoute: "/welcome", locales: ["<root>/messages/en.json"] },
  ],
  [{ appUrl: "http://localhost:3042/" }, { appUrl: "http://localhost:3042", port: 3042 }],
  [{ appUrl: "https://app.example.test" }, { appUrl: "https://app.example.test" }],
  [{ appUrl: "http://localhost:3000", buildFrom: ["tasks"], designFiles: ["app/"], designMarkers: ["hifi"] }, { appUrl: "http://localhost:3000", port: 3000 }],
  [{ appUrl: "http://localhost:3102", apps: { original: "http://localhost:3101" } }, { appUrl: "http://localhost:3102", apps: { original: "http://localhost:3101" }, port: 3102 }],
  [
    { appUrl: "http://localhost:3100", apps: { prototype: "http://localhost:3102", billing: "http://localhost:3105" } },
    { appUrl: "http://localhost:3100", apps: { prototype: "http://localhost:3102", billing: "http://localhost:3105" }, port: 3100 },
  ],
  [{ apps: { original: "http://localhost:3101/" } }, { apps: { original: "http://localhost:3101" } }],
  [
    { appUrl: "http://localhost:3100", apps: { original: "http://localhost:3101" }, storageState: "design-canvas/session.json" },
    { appUrl: "http://localhost:3100", apps: { original: "http://localhost:3101" }, port: 3100, storageState: "<root>/design-canvas/session.json" },
  ],
  [{ simulator: { linkBase: "exp://127.0.0.1:1/--" } }, { simulator: { linkBase: "exp://127.0.0.1:1/--", device: "booted", settle: 2500, bundleId: "host.exp.Exponent" } }],
  [
    { simulator: { linkBase: "shop://", device: "ABC-123", settle: 800, bundleId: "com.acme.shop" } },
    { simulator: { linkBase: "shop:", device: "ABC-123", settle: 800, bundleId: "com.acme.shop" } },
  ],
  [
    { simulator: { linkBase: "exp://127.0.0.1:8081/--/", device: "booted", settle: 0 } },
    { simulator: { linkBase: "exp://127.0.0.1:8081/--", device: "booted", settle: 0, bundleId: "host.exp.Exponent" } },
  ],
  [{ appUrl: "http://localhost:4000", allowWrites: ["/api/auth/verify"] }, { appUrl: "http://localhost:4000", port: 4000, allowWrites: ["/api/auth/verify"] }],
  [{ locales: ["messages/en.json"] }, { locales: ["<root>/messages/en.json"] }],
  [{ appUrl: "http://localhost:3000", cameraFeed: "design-canvas/feed.mjpeg" }, { appUrl: "http://localhost:3000", port: 3000, cameraFeed: "<root>/design-canvas/feed.mjpeg" }],
  [
    { appUrl: "http://localhost:3042", flagPct: 50, canvasPort: 4100, buildCommand: "npx dotenv -- next build", serveCommand: "npx dotenv -- next start --port {port}" },
    { appUrl: "http://localhost:3042", port: 3042, buildCommand: "npx dotenv -- next build", serveCommand: "npx dotenv -- next start --port {port}", flagPct: 50, canvasPort: 4100 },
  ],
];

test("every settings file valid before the platform keys reads as the same object, field for field", () => {
  for (const [raw, differs] of TODAY) {
    const { root, settings, error } = settingsOf(raw);
    assert.equal(error, null, JSON.stringify(raw));
    assert.deepEqual(portable(settings, root), { ...EMPTY, ...differs }, JSON.stringify(raw));
  }
});

test("no settings file reads as the same empty settings as before", () => {
  const { settings, error } = settingsOf(undefined);
  assert.equal(error, null);
  assert.deepEqual(settings, { ...EMPTY, file: null });
});

test("a simulator with keys today's reader never read still reads as today's four fields", () => {
  const { settings, error } = settingsOf({ simulator: { linkBase: "exp://127.0.0.1:8081/--", note: "kept by hand" } });
  assert.equal(error, null);
  assert.deepEqual(settings.simulator, { linkBase: "exp://127.0.0.1:8081/--", device: "booted", settle: 2500, bundleId: "host.exp.Exponent" });
});

/* ------------------------------------------------------------------ 2. the new keys */

/** The one-line refusal for `raw`, which must exist. */
function refusal(raw) {
  const { settings, error } = settingsOf(raw);
  assert.equal(settings, null, `expected a refusal for ${JSON.stringify(raw)}`);
  return error;
}

test("an unknown key still stops the read, and the list it prints names the platform keys", () => {
  const error = refusal({ platfrom: "ios" });
  assert.match(error, /unknown key "platfrom"/);
  for (const key of ["platform", "stack", "prepare", "prepareWatch", "storage", "clock", "devices", "backendSafe", "emulator", "xcode", "gradle", "flutter"])
    assert.ok(error.includes(key), `${key} is listed`);
});

test("platform names one of five, and an Expo app is React Native", () => {
  for (const platform of ["web", "react-native", "ios", "android", "flutter"]) assert.equal(settingsOf({ platform }).settings.platform, platform);
  assert.match(refusal({ platform: "expo" }), /"platform" is one of web, react-native, ios, android, flutter \(an Expo app is react-native\)/);
  assert.match(refusal({ platform: 1 }), /"platform" is one of web, react-native, ios, android, flutter/);
});

test("stack names a web app's framework, and only on the web", () => {
  for (const stack of ["next", "react", "vue", "svelte", "angular", "plain"]) assert.equal(settingsOf({ stack }).settings.stack, stack);
  assert.equal(settingsOf({ platform: "web", stack: "plain" }).settings.stack, "plain");
  assert.match(refusal({ stack: "nuxt" }), /"stack" is one of next, react, vue, svelte, angular, plain/);
  assert.match(refusal({ platform: "ios", stack: "vue" }), /"stack" names a web app's framework, and "platform" is "ios"/);
});

test("stack may instead be an object of the stack record's fields, with or without a kind", () => {
  assert.deepEqual(settingsOf({ stack: { router: "hash" } }).settings.stack, { router: "hash" });
  const whole = { kind: "plain", router: "hash", desktop: null, sourceExts: [".html", ".js"], build: { cmd: "python3 build.py", serve: null, static: "public" }, devOverlays: ["#overlay"] };
  assert.deepEqual(settingsOf({ stack: whole }).settings.stack, whole);
  assert.match(refusal({ stack: { routing: "hash" } }), /"stack" has an unknown key "routing". The keys are: kind, router, bundler/);
  assert.match(refusal({ stack: { kind: "nuxt" } }), /stack "kind" is one of next, react, vue, svelte, angular, plain/);
  assert.match(refusal({ stack: { router: "memory" } }), /stack "router" is one of file, history, hash, none/);
  assert.match(refusal({ stack: { sourceExts: ["html"] } }), /stack "sourceExts" is a list of file extensions/);
  assert.match(refusal({ stack: { build: { cmd: "make", watch: true } } }), /stack "build" is \{ "cmd"\?/);
  assert.match(refusal({ stack: ["vue"] }), /"stack" is one of next, react, vue, svelte, angular, plain, or an object of the stack's fields/);
  assert.match(refusal({ platform: "android", stack: { router: "hash" } }), /"stack" names a web app's framework, and "platform" is "android"/);
});

test("prepare is a command, prepareWatch the files whose change runs it again", () => {
  const { root, settings } = settingsOf({ prepare: "python3 build.py", prepareWatch: ["src/pocket.html", "src/"] });
  assert.equal(settings.prepare, "python3 build.py");
  assert.deepEqual(settings.prepareWatch, [path.join(root, "src", "pocket.html"), path.join(root, "src")]);
  assert.deepEqual(settingsOf({ prepare: "npm run build" }).settings.prepareWatch, [], "no watch list means run it every time it is asked");
  assert.match(refusal({ prepare: " " }), /"prepare" must be a non-empty string/);
  assert.match(refusal({ prepare: "make", prepareWatch: "src" }), /"prepareWatch" must be a list of file paths/);
  assert.match(refusal({ prepareWatch: ["src/app.html"] }), /"prepareWatch" names the files whose change runs "prepare" again, and there is no "prepare"/);
});

test("storage holds local and session values, each a string or a file inside the project", () => {
  const { root, settings } = settingsOf({
    storage: { local: { "pocket.v1": { file: "design-canvas/project/seeds/budget.json" }, theme: "dark" }, session: { tab: "history" } },
  });
  assert.deepEqual(settings.storage, {
    local: { "pocket.v1": { file: path.join(root, "design-canvas", "project", "seeds", "budget.json") }, theme: "dark" },
    session: { tab: "history" },
  });
  assert.deepEqual(settingsOf({ storage: { session: { a: "" } } }).settings.storage, { local: {}, session: { a: "" } }, "an empty string is a value");
  assert.match(refusal({ storage: [] }), /"storage" is \{ "local"\?: \{ "<key>": "<value>" \}, "session"\?: \{ \.\.\. \} \}/);
  assert.match(refusal({ storage: { cookies: {} } }), /"storage" holds "local" and "session", not "cookies"/);
  assert.match(refusal({ storage: { local: { count: 1 } } }), /storage\.local "count" is a string, or \{ "file": "<path inside the project>" \}/);
  assert.match(refusal({ storage: { local: { seed: { file: "" } } } }), /storage\.local "seed" is a string, or \{ "file"/);
  assert.match(refusal({ storage: { local: { seed: { file: "a.json", more: 1 } } } }), /storage\.local "seed" is a string, or \{ "file"/);
  assert.match(refusal({ storage: { session: { seed: { file: "../outside.json" } } } }), /storage\.session "seed" names \.\.\/outside\.json, which is not inside the project/);
});

test("clock is an ISO date or time", () => {
  for (const clock of ["2026-10-31", "2026-10-31T09:41", "2026-10-31T09:41:00", "2026-10-31T09:41:00.250Z", "2026-10-31T09:41:00+02:00"])
    assert.equal(settingsOf({ clock }).settings.clock, clock);
  for (const clock of ["yesterday", "2026-13-01", "2026-02-30", "31/10/2026", 1761900000000, ""])
    assert.match(refusal({ clock }), /"clock" is an ISO date or time, like "2026-10-31T09:41:00"/, String(clock));
});

test("devices says per phone and tablet whether frames are taken as by touch", () => {
  assert.deepEqual(settingsOf({ devices: { phone: { touch: true }, tablet: { touch: false } } }).settings.devices, { phone: { touch: true }, tablet: { touch: false } });
  assert.deepEqual(settingsOf({ devices: { phone: {} } }).settings.devices, { phone: { touch: false } });
  assert.match(refusal({ devices: { desktop: { touch: true } } }), /"devices" names "phone" and "tablet", not "desktop"/);
  assert.match(refusal({ devices: { phone: true } }), /devices\.phone is \{ "touch": true \}/);
  assert.match(refusal({ devices: { phone: { touch: "yes" } } }), /devices\.phone "touch" is true or false/);
  assert.match(refusal({ devices: { phone: { size: 390 } } }), /devices\.phone has an unknown key "size"/);
});

test("backendSafe is true or false", () => {
  assert.equal(settingsOf({ backendSafe: true }).settings.backendSafe, true);
  assert.equal(settingsOf({ backendSafe: false }).settings.backendSafe, false);
  assert.match(refusal({ backendSafe: "yes" }), /"backendSafe" is true or false/);
});

test("the new keys are absent from the result when the file does not name them", () => {
  const { settings } = settingsOf({ appUrl: "http://localhost:3042" });
  for (const key of ["platform", "stack", "prepare", "prepareWatch", "storage", "clock", "devices", "backendSafe", "emulator", "xcode", "gradle", "flutter", "appWorktrees"])
    assert.equal(key in settings, false, key);
});

test("simulator widens: a driver, the app by either name, a phone and a tablet, and a link base only the link driver needs", () => {
  const wide = settingsOf({ simulator: { driver: "xcuitest", app: "com.acme.shop", devices: { phone: "UDID-PHONE", tablet: "UDID-TABLET" } } });
  assert.equal(wide.error, null);
  assert.deepEqual(wide.settings.simulator, {
    linkBase: null,
    device: "booted",
    settle: 2500,
    bundleId: "com.acme.shop",
    driver: "xcuitest",
    devices: { phone: "UDID-PHONE", tablet: "UDID-TABLET" },
  });
  assert.equal(settingsOf({ simulator: { driver: "rn-probe" } }).settings.simulator.bundleId, null);
  assert.deepEqual(settingsOf({ simulator: { driver: "link", linkBase: "exp://127.0.0.1:8081/--", bundleId: "host.exp.Exponent", app: "host.exp.Exponent" } }).settings.simulator, {
    linkBase: "exp://127.0.0.1:8081/--",
    device: "booted",
    settle: 2500,
    bundleId: "host.exp.Exponent",
    driver: "link",
  });
  assert.equal(settingsOf({ simulator: { driver: "flutter", linkBase: "shop://" } }).settings.simulator.linkBase, "shop:", "a link base given to another driver is read as today");
  assert.match(refusal({ simulator: {} }), /"simulator" is \{ "linkBase": "exp:\/\/127\.0\.0\.1:8081\/--"/);
  assert.match(refusal({ simulator: { driver: "link" } }), /"simulator" is \{ "linkBase"/);
  assert.match(refusal({ simulator: { driver: "xcuitest", linkBase: "nope" } }), /simulator "linkBase" is a deep link base like "exp:\/\/127\.0\.0\.1:8081\/--" or "<scheme>:\/\/"/);
  assert.match(refusal({ simulator: { driver: "compose", linkBase: "x://" } }), /simulator "driver" is one of link, xcuitest, rn-probe, flutter/);
  assert.match(refusal({ simulator: { linkBase: "x://", app: "com.a", bundleId: "com.b" } }), /simulator "app" and "bundleId" are one value under two names: keep one/);
  assert.match(refusal({ simulator: { linkBase: "x://", app: "com a" } }), /simulator "app" is an app id like "host\.exp\.Exponent"/);
  assert.match(refusal({ simulator: { linkBase: "x://", devices: { desktop: "UDID" } } }), /simulator "devices" names "phone" and "tablet", each a UDID/);
  assert.match(refusal({ simulator: { linkBase: "x://", devices: { phone: "a b" } } }), /simulator "devices" names "phone" and "tablet", each a UDID/);
});

test("emulator is the Android emulator, read into one shape with its defaults", () => {
  assert.deepEqual(settingsOf({ emulator: { linkBase: "exp://10.0.2.2:8081/--/" } }).settings.emulator, {
    driver: "link",
    device: "booted",
    app: "host.exp.exponent",
    linkBase: "exp://10.0.2.2:8081/--",
    settle: 2500,
    devices: null,
  });
  assert.deepEqual(
    settingsOf({ emulator: { driver: "compose", device: "emulator-5554", app: "com.example.fixture", settle: 1500, devices: { phone: "Pixel_9_API_36", tablet: "192.168.1.5:5555" } } }).settings.emulator,
    { driver: "compose", device: "emulator-5554", app: "com.example.fixture", linkBase: null, settle: 1500, devices: { phone: "Pixel_9_API_36", tablet: "192.168.1.5:5555" } },
  );
  assert.match(refusal({ emulator: "Pixel_9" }), /"emulator" is \{ "driver"\?: "link" \| "uiautomator" \| "compose" \| "rn-probe" \| "flutter"/);
  assert.match(refusal({ emulator: {} }), /emulator "linkBase" is needed by the link driver/);
  assert.match(refusal({ emulator: { driver: "xcuitest" } }), /emulator "driver" is one of link, uiautomator, compose, rn-probe, flutter/);
  assert.match(refusal({ emulator: { driver: "compose", device: "a b" } }), /emulator "device" is an AVD name or an adb serial/);
  assert.match(refusal({ emulator: { driver: "compose", app: "com/x" } }), /emulator "app" is a package name like "com\.example\.app"/);
  assert.match(refusal({ emulator: { driver: "compose", settle: -1 } }), /emulator "settle" is whole milliseconds, 0 to 60000/);
  assert.match(refusal({ emulator: { driver: "compose", appid: "com.x" } }), /emulator has an unknown key "appid"/);
});

test("emulator reads serial and avd as its device and appId as its app, as the device layer does", () => {
  const read = (emulator) => settingsOf({ emulator: { driver: "compose", ...emulator } }).settings.emulator;
  assert.equal(read({ serial: "emulator-5554" }).device, "emulator-5554");
  assert.equal(read({ avd: "Pixel_9_API_36" }).device, "Pixel_9_API_36");
  assert.equal(read({ device: "emulator-5554", serial: "emulator-5554" }).device, "emulator-5554", "the same value under two names is one value");
  assert.equal(read({ appId: "com.example.fixture" }).app, "com.example.fixture");
  assert.equal("serial" in read({ serial: "emulator-5554" }), false, "the result names it once, as device");
  assert.match(refusal({ emulator: { driver: "compose", device: "emulator-5554", avd: "Pixel_9" } }), /emulator "device" and "avd" name one phone: keep one/);
  assert.match(refusal({ emulator: { driver: "compose", app: "com.a", appId: "com.b" } }), /emulator "app" and "appId" name one app: keep one/);
  assert.match(refusal({ emulator: { driver: "compose", serial: "a b" } }), /emulator "serial" is an AVD name or an adb serial/);
  assert.match(refusal({ emulator: { driver: "compose", appId: "x" } }), /emulator "appId" is a package name like "com\.example\.app"/);
});

test("xcode names the project or workspace and the scheme a build uses", () => {
  const { root, settings } = settingsOf({ xcode: { project: "Shop.xcodeproj", scheme: "Shop", appFolder: "Shop", urlScheme: "shopfixture" } });
  assert.deepEqual(settings.xcode, { project: path.join(root, "Shop.xcodeproj"), workspace: null, scheme: "Shop", appFolder: path.join(root, "Shop"), urlScheme: "shopfixture" });
  const workspace = settingsOf({ xcode: { workspace: "ios/Shop.xcworkspace", scheme: "Shop Debug" } });
  assert.deepEqual(workspace.settings.xcode, { project: null, workspace: path.join(workspace.root, "ios", "Shop.xcworkspace"), scheme: "Shop Debug", appFolder: null, urlScheme: null });
  assert.match(refusal({ xcode: { scheme: "Shop" } }), /xcode names one of "project" \(a \.xcodeproj\) or "workspace" \(a \.xcworkspace\)/);
  assert.match(refusal({ xcode: { project: "Shop.xcodeproj", workspace: "Shop.xcworkspace", scheme: "Shop" } }), /xcode names one of "project" \(a \.xcodeproj\) or "workspace"/);
  assert.match(refusal({ xcode: { project: "Shop", scheme: "Shop" } }), /xcode "project" is a \.xcodeproj/);
  assert.match(refusal({ xcode: { workspace: "Shop.xcodeproj", scheme: "Shop" } }), /xcode "workspace" is a \.xcworkspace/);
  assert.match(refusal({ xcode: { project: "Shop.xcodeproj" } }), /xcode "scheme" must be a non-empty string/);
  assert.match(refusal({ xcode: { project: "Shop.xcodeproj", scheme: "Shop", urlScheme: "shop://" } }), /xcode "urlScheme" is the scheme alone, like "shop"/);
  assert.match(refusal({ xcode: { project: "Shop.xcodeproj", scheme: "Shop", bundleId: "com.x" } }), /xcode has an unknown key "bundleId"/);
});

test("gradle names the app module and the variant a build installs", () => {
  assert.deepEqual(settingsOf({ gradle: {} }).settings.gradle, { module: ":app", variant: "debug" });
  assert.deepEqual(settingsOf({ gradle: { module: ":mobile:app", variant: "stagingDebug" } }).settings.gradle, { module: ":mobile:app", variant: "stagingDebug" });
  assert.match(refusal({ gradle: { module: "app" } }), /gradle "module" is a Gradle project path like ":app"/);
  assert.match(refusal({ gradle: { variant: "Debug" } }), /gradle "variant" is a build variant like "debug" or "stagingDebug"/);
  assert.match(refusal({ gradle: { task: "installDebug" } }), /gradle has an unknown key "task"/);
});

test("flutter names the canvas entrypoint and where flutter run writes its address and process id", () => {
  const { root, settings } = settingsOf({ flutter: {} });
  assert.deepEqual(settings.flutter, {
    target: path.join(root, "design-canvas", "flutter", "canvas_main.dart"),
    vmService: path.join(root, "design-canvas", "rounds", "vm-service.txt"),
    pidFile: path.join(root, "design-canvas", "rounds", "flutter.pid"),
  });
  const custom = settingsOf({ flutter: { target: "tool/canvas.dart", vmService: "build/vm.txt", pidFile: "build/app.pid" } });
  assert.equal(custom.settings.flutter.target, path.join(custom.root, "tool", "canvas.dart"));
  assert.match(refusal({ flutter: { target: "main.js" } }), /flutter "target" is a \.dart file/);
  assert.match(refusal({ flutter: { vmService: "" } }), /flutter "vmService" must be a non-empty string/);
  assert.match(refusal({ flutter: { device: "x" } }), /flutter has an unknown key "device"/);
});

test("apps may name a worktree on a native app, kept apart from the addresses the web tools read", () => {
  const { root, settings, error } = settingsOf({ platform: "ios", apps: { original: { worktree: "../shop-original" } } });
  assert.equal(error, null);
  assert.deepEqual(settings.apps, {}, "the address map keeps only addresses");
  assert.deepEqual(settings.appWorktrees, { original: path.resolve(root, "..", "shop-original") });
  const both = settingsOf({ appUrl: "http://localhost:3100", apps: { original: "http://localhost:3101", before: { worktree: "../before" } } });
  assert.deepEqual(both.settings.apps, { original: "http://localhost:3101" });
  assert.deepEqual(both.settings.appWorktrees, { before: path.resolve(both.root, "..", "before") });
  assert.match(refusal({ platform: "web", apps: { original: { worktree: "../x" } } }), /"apps\.original" names a worktree, which only a phone app builds: a web app's other app runs on a port of its own/);
  assert.match(refusal({ stack: "vue", apps: { original: { worktree: "../x" } } }), /"apps\.original" names a worktree, which only a phone app builds/);
  assert.match(refusal({ apps: { original: { worktree: "" } } }), /"apps\.original" is an address \("http:\/\/localhost:3101"\) or, for a phone app, \{ "worktree"\?: "<folder>", "simulator": \{ "bundleId"/);
  assert.match(refusal({ apps: { original: { worktree: "../x", port: 1 } } }), /"apps\.original" is an address \("http:\/\/localhost:3101"\) or, for a phone app, \{ "worktree"/);
  assert.match(refusal({ apps: { original: { worktree: "." } } }), /"apps\.original" names this project's own folder: the other app is a worktree of its own/);
});

/* ------------------------------------------------------------------ 3. canvasHidden without process */

/**
 * core/types.ts compiled as a bundler would ship it (`define` is what that bundler replaces at build time) and run in a page that
 * has a `process` only when `env` is given.
 */
function canvasHiddenIn({ define = {}, env } = {}) {
  const { code } = transformSync(readFileSync(path.join(SKILL, "core", "types.ts"), "utf8"), { loader: "ts", format: "cjs", define });
  const module = { exports: {} };
  const page = { module, exports: module.exports, ...(env ? { process: { env } } : {}) };
  vm.runInNewContext(code, page);
  return module.exports.canvasHidden();
}

test("canvasHidden answers on a page with no process: a Vite build replaces only NODE_ENV", () => {
  assert.equal(canvasHiddenIn({ define: { "process.env.NODE_ENV": '"production"' } }), true, "a Vite production build has no canvas");
  assert.equal(canvasHiddenIn({ define: { "process.env.NODE_ENV": '"development"' } }), false, "a Vite dev server shows it");
  assert.equal(canvasHiddenIn(), true, "a page whose build named no mode is treated as production");
});

test("canvasHidden answers as before where process exists (Node, Next, the viewer's own page)", () => {
  assert.equal(canvasHiddenIn({ env: { NODE_ENV: "production" } }), true);
  assert.equal(canvasHiddenIn({ env: { NODE_ENV: "production", NEXT_PUBLIC_CANVAS_PINS: "1" } }), false, "the canvas's own production build keeps it");
  assert.equal(canvasHiddenIn({ env: { NODE_ENV: "development" } }), false);
  assert.equal(canvasHiddenIn({ env: {} }), false);
  assert.equal(
    canvasHiddenIn({ define: { "process.env.NODE_ENV": '"production"', "process.env.NEXT_PUBLIC_CANVAS_PINS": '"1"' }, env: {} }),
    false,
    "Next replaces both names in client code",
  );
});
