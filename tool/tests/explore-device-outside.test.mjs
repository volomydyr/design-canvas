/**
 * The device explorer and capture against what the system draws over an app, as a real React Native app on the iOS Simulator
 * met it: a photo picker that takes seconds to come up after its press, an alert the platform draws for the app (its words in no
 * tree), a permission prompt that stays over the phone after the app is stopped, a page whose words count up every second, and on
 * Android another app's window in front. No simulator: a scripted phone whose pictures follow what the fake app pressed, and the
 * recognizer's words for each picture.
 */
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { captureDevice } from "../capture-device.mjs";
import { windowOutside } from "../device/android-emulator.mjs";
import { buildScreenWords, coveredBy, screenWordsTool } from "../device/screen-words.mjs";
import { createFakeDriver, fakeClock } from "../drivers/fake.mjs";
import { closingLines, exploreDevice, LATE_MS, pictureCheck, windowCheck } from "../explore-device.mjs";

const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
const scratch = () => {
  const dir = mkdtempSync(path.join(tmpdir(), "explore-outside-"));
  made.push(dir);
  return dir;
};

const TAPPED = new Set(["button", "link", "tab", "switch", "cell"]);
function tree(route, nodes, surfaces = []) {
  return {
    route,
    surfaces,
    nodes: nodes.map(([role, label, { surface = null } = {}], at) => ({
      id: `n${at}`,
      tag: null,
      role,
      label,
      value: null,
      hint: null,
      box: { x: 16, y: 60 + at * 50, w: 300, h: 40 },
      actions: TAPPED.has(role) ? ["tap"] : [],
      enabled: true,
      selected: false,
      focused: false,
      surface,
    })),
  };
}
const words = (...texts) => texts.map((text) => ({ text, confidence: 0.9 }));

/* The home page of a small studio app: four lines of text and the controls a real run pressed. */
const HOME_LINES = ["Studio home", "Recent uploads from this week", "Three drafts are waiting for review", "Storage is almost full"];
const HOME = tree("/", [["heading", HOME_LINES[0]], ...HOME_LINES.slice(1).map((one) => ["text", one]), ["button", "Upload media"], ["button", "Remove draft"], ["button", "Show details"]]);
const DETAILS = tree("/", [...HOME.nodes.map((one) => [one.role, one.label]), ["heading", "Draft details", { surface: 0 }], ["button", "Close details", { surface: 0 }]], [{ role: "sheet", title: "Draft details" }]);
const ADAPTER = { platform: "react-native", appDir: ".", capabilities: { explorer: "device", abortsWrites: true }, routeFiles: () => [] };

/**
 * The phone: its picture follows the app. A press of "Upload media" brings the picker up only after `pickerAfter` more pictures
 * (it took seconds on the real phone); "Remove draft" brings up an alert the platform draws over the app at once. Stopping the app
 * takes both away, unless `stays` (a permission prompt iOS keeps up). Each picture is a file holding the name of what it shows; the
 * recognizer reads that name back as words.
 */
function scriptedPhone({ driver, pickerAfter = 3, stays = false } = {}) {
  const phone = { platform: "ios", over: null, pending: 0, calls: [] };
  const original = driver.act.bind(driver);
  driver.act = async (request) => {
    const answer = await original(request);
    if (request.node?.label === "Upload media") phone.pending = pickerAfter;
    if (request.node?.label === "Remove draft") phone.over = "alert";
    return answer;
  };
  phone.scale = async () => ({ ok: true, scale: 3 });
  phone.terminate = async (app) => {
    phone.calls.push(`terminate ${app}`);
    if (!stays) {
      phone.over = null;
      phone.pending = 0;
    }
    return { ok: true };
  };
  phone.screenshot = async (file) => {
    if (phone.pending > 0) {
      phone.pending -= 1;
      if (phone.pending === 0) phone.over = "picker";
    }
    const now = await driver.tree();
    const shows = phone.over ?? `app ${now ? [...now.nodes.map((one) => one.label), ...(now.surfaces ?? []).map((one) => one.title)].join("|") : "none"}`;
    writeFileSync(file, shows);
    phone.calls.push(`shot ${phone.over ?? "app"}`);
    return { ok: true, file, w: 1206, h: 2622 };
  };
  const reader = async (files) => {
    const pictures = new Map();
    for (const file of files) {
      const shows = readFileSync(file, "utf8");
      if (shows === "picker") pictures.set(file, { width: 1206, height: 2622, words: words("Photos", "Collections", "Cancel", "Recents") });
      else if (shows === "alert") pictures.set(file, { width: 1206, height: 2622, words: words(...HOME_LINES, "Remove this draft?", "It cannot be brought back", "Cancel", "Remove") });
      else pictures.set(file, { width: 1206, height: 2622, words: words(...shows.replace(/^app /, "").split("|")) });
    }
    return { ok: true, pictures };
  };
  return { phone, reader };
}

async function explore({ pickerAfter = 3, stays = false, routes = ["/"] } = {}) {
  const clock = fakeClock();
  const driver = createFakeDriver({
    states: { home: HOME, details: DETAILS, about: tree("/about", [["heading", "About the studio"], ["text", "Made for small teams"]]) },
    routes: { "/": "home", "/about": "about" },
    on: [{ in: "home", node: "Show details", action: "tap", go: "details" }, { in: "details", node: "Close details", action: "tap", go: "home" }],
    clock,
  });
  const { phone, reader } = scriptedPhone({ driver, pickerAfter, stays });
  const lines = [];
  const explored = await exploreDevice({
    driver,
    root: "/nowhere",
    adapter: ADAPTER,
    settings: {},
    routes,
    clock,
    log: (line) => lines.push(line),
    device: phone,
    appId: "host.exp.Exponent",
    deviceKind: "phone",
    covered: pictureCheck(phone, scratch(), { reader, clock }),
  });
  return { explored, lines, phone, driver };
}

/* ------------------------------------------------------------------ the picture against the tree, with the screen before */

test("after a press that changed nothing in the tree, new lines the tree does not hold are a surface over the app; old ones are not", () => {
  const before = words(...HOME_LINES, "SALE 50% OFF");
  const alert = coveredBy({ words: [...before, ...words("Remove this draft?", "It cannot be brought back", "Cancel")], tree: HOME, before });
  assert.ok(alert, "the alert the platform draws for the app");
  assert.deepEqual(alert.appeared, ["It cannot be brought back", "Cancel"]);
  assert.match(alert.why, /a surface the app's tree does not hold/);
  assert.equal(coveredBy({ words: before, tree: HOME, before }), null, "text inside an image was there before the press");
  assert.equal(coveredBy({ words: [...before, ...words("Cancel")], tree: HOME, before }), null, "one new line is not enough");
  assert.equal(coveredBy({ words: [...before, ...words("It cannot be brought back", "Cancel")], tree: HOME }), null, "without the screen before, new words are no sign, as before");
});

test("a press's picture is watched until it changes: a picker that comes up seconds later is caught on its own press", async () => {
  const dir = scratch();
  const clock = fakeClock();
  let shows = "app";
  let shots = 0;
  const phone = {
    platform: "ios",
    scale: async () => ({ ok: true, scale: 3 }),
    screenshot: async (file) => {
      shots += 1;
      if (shots === 4) shows = "picker";
      writeFileSync(file, shows);
      return { ok: true, file, w: 1206, h: 2622 };
    },
  };
  const read = [];
  const reader = async (files) => {
    read.push(...files.map((file) => readFileSync(file, "utf8")));
    return { ok: true, pictures: new Map(files.map((file) => [file, { words: readFileSync(file, "utf8") === "picker" ? words("Photos", "Collections") : words(...HOME_LINES) }])) };
  };
  const check = pictureCheck(phone, dir, { reader, clock });
  const first = await check(HOME);
  assert.ok(first.words && first.bytes && !first.why, "a clear picture answers with what it read, for the next press");
  const late = await check(HOME, { before: first });
  assert.ok(late?.why, "the picker that came up on the third picture after the press");
  assert.deepEqual(read, ["app", "picker"], "read once before the press and once the picture held still");

  /* Nothing comes up: the picture never changes, and it is not read again. */
  const quiet = pictureCheck({ ...phone, screenshot: async (file) => (writeFileSync(file, "app"), { ok: true, file, w: 1206, h: 2622 }) }, dir, { reader, clock });
  const start = clock.now();
  const base = await quiet(HOME);
  read.length = 0;
  const after = await quiet(HOME, { before: base });
  assert.ok(!after.why);
  assert.deepEqual(read, [], "an unchanged picture needs no reading");
  assert.ok(clock.now() - start >= LATE_MS, "watched for the whole wait");
});

/* ------------------------------------------------------------------ the explorer */

test("the explorer names the press that opened a slow picker, never the next one, and starts the app again", async () => {
  const { explored, lines, phone } = await explore({ pickerAfter: 3 });
  assert.deepEqual(
    (explored.outside ?? []).map((one) => one.label),
    ["Upload media", "Remove draft"],
    `the picker is the upload's and the alert the remove's: ${lines.join("\n")}`,
  );
  assert.ok(phone.calls.filter((one) => one.startsWith("terminate")).length >= 2, "the app is started again after each");
  const ids = explored.flows.flatMap((flow) => flow.screens).map((one) => one.id);
  assert.ok(ids.some((id) => /draft-details/.test(id)), `the in-app sheet is still a state: ${ids.join(", ")}`);
  assert.ok(!ids.some((id) => /upload|remove/.test(id)), `nothing outside the app is a state: ${ids.join(", ")}`);
});

test("the run's closing lines name every control that was not followed, and where", async () => {
  const { explored } = await explore({ pickerAfter: 1 });
  const lines = closingLines(explored, { file: "design-canvas/generated/shop.json", seconds: 12 });
  assert.match(lines[0], /explored 1 page\(s\): \d+ state\(s\), \d+ press\(es\) in 12s/);
  assert.equal(lines[1], "wrote design-canvas/generated/shop.json");
  assert.match(lines[2], /^not followed: 2 control\(s\) open a surface outside the app/);
  assert.deepEqual(lines.slice(3), ["  Upload media on /", "  Remove draft on /"]);
});

test("a prompt that stays after the app is stopped ends the run with what it found, naming the press, and nothing on it is pressed", async () => {
  const { explored, phone, driver } = await explore({ pickerAfter: 1, stays: true, routes: ["/about", "/"] });
  assert.match(explored.stopped, /stays over it after the app was started again/);
  assert.match(explored.stopped, /pressing Upload media on \/ raised it/);
  assert.match(explored.stopped, /add "Upload media" to --skip/);
  assert.ok(explored.pages.includes("/about"), "the page explored before it is kept");
  assert.ok(!driver.calls.some((one) => one.op === "act" && /allow|cancel|ok/i.test(one.node?.label ?? "")), "nothing on the system's surface is pressed");
  assert.ok(phone.calls.some((one) => one.startsWith("terminate")));
  assert.match(closingLines(explored, { file: "x.json" }).at(-1), /^stopped early: /);
});

test("a page whose words count up is reached again without a fresh app for each state", async () => {
  let seconds = 0;
  const clock = fakeClock();
  const live = () => tree("/live", [["heading", "Live orders"], ["text", `Synced ${seconds} seconds ago`], ["button", "Show map"], ["button", "Show list"], ...(shown ? [["text", `${shown} is open`]] : [])]);
  let shown = "";
  const driver = createFakeDriver({ states: { live: live() }, routes: { "/live": "live" }, clock });
  const open = driver.open.bind(driver);
  driver.open = async (request) => {
    shown = "";
    return open(request);
  };
  driver.tree = async () => {
    driver.calls.push({ op: "tree" });
    seconds += 1;
    return live();
  };
  driver.act = async ({ node }) => {
    driver.calls.push({ op: "act", node });
    shown = node.label.replace(/^Show /, "").replace(/^./, (one) => one.toUpperCase());
    return { ok: true };
  };
  const explored = await exploreDevice({ driver, root: "/nowhere", adapter: ADAPTER, settings: {}, routes: ["/live"], clock, log: () => {} });
  const ids = explored.flows.flatMap((flow) => flow.screens).map((one) => one.id);
  assert.deepEqual(ids, ["live", "live-show-map", "live-show-list"]);
  const fresh = driver.calls.filter((one) => one.op === "open" && one.fresh).length;
  assert.equal(fresh, 1, `one fresh app, for the page's first open: ${fresh}`);
});

/* ------------------------------------------------------------------ Android: another app's window in front */

test("Android: the window in front named as another app's activity is outside the app; the app's own, a pop-up or none is not", () => {
  assert.match(windowOutside("com.android.intentresolver/com.android.intentresolver.ChooserActivity", "com.example.trips"), /another app's/);
  assert.match(windowOutside("com.google.android.permissioncontroller/com.android.permissioncontroller.permission.ui.GrantPermissionsActivity", "com.example.trips"), /permissioncontroller/);
  assert.equal(windowOutside("com.example.trips/com.example.trips.MainActivity", "com.example.trips"), null);
  assert.equal(windowOutside("PopupWindow:3f2a1b", "com.example.trips"), null);
  assert.equal(windowOutside(null, "com.example.trips"), null);
  assert.equal(windowOutside("com.android.intentresolver/.ChooserActivity", null), null, "an app id unknown: nothing is claimed");
});

test("Android: the explorer records a press that brings another app's window to the front, and starts the app again", async () => {
  const clock = fakeClock();
  const driver = createFakeDriver({
    states: { home: HOME, shared: tree("/", [["heading", "Share"], ["button", "Copy"], ["button", "Nearby"]], [{ role: "dialog", title: "Share" }]) },
    routes: { "/": "home" },
    on: [{ in: "home", node: "Upload media", action: "tap", go: "shared" }],
    clock,
  });
  let front = "com.example.trips/com.example.trips.MainActivity";
  const phone = {
    platform: "android",
    calls: [],
    focused: async () => front,
    terminate: async (app) => {
      phone.calls.push(`terminate ${app}`);
      front = "com.example.trips/com.example.trips.MainActivity";
      return { ok: true };
    },
  };
  const act = driver.act.bind(driver);
  driver.act = async (request) => {
    const answer = await act(request);
    if (request.node?.label === "Upload media") front = "com.google.android.providers.media.module/com.android.providers.media.photopicker.PhotoPickerActivity";
    return answer;
  };
  const explored = await exploreDevice({ driver, root: "/nowhere", adapter: ADAPTER, settings: {}, routes: ["/"], clock, log: () => {}, device: phone, appId: "com.example.trips", covered: windowCheck(phone, "com.example.trips") });
  assert.deepEqual((explored.outside ?? []).map((one) => one.label), ["Upload media"]);
  assert.ok(!driver.calls.some((one) => one.op === "act" && /Copy|Nearby/.test(one.node?.label ?? "")), "nothing in the other app's window is pressed");
  assert.deepEqual(phone.calls, ["terminate com.example.trips"]);
});

test("Android: a frame photographed while another app's window is in front is never written as good", async () => {
  const root = scratch();
  const put = (file, text) => {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), text);
  };
  put("package.json", JSON.stringify({ name: "trips", private: true }));
  put("design-canvas/settings.json", JSON.stringify({ emulator: { driver: "uiautomator", app: "com.example.trips", settle: 0 } }));
  put("design-canvas/project/flows.ts", `export const MAIN = { title: "Trips", flows: [{ id: "pages", title: "Pages", note: "Pages", edges: [], screens: [
  { id: "home", label: "Home", route: "/", device: "phone" },
  { id: "about", label: "About", route: "/about", device: "phone" },
] }] };\n`);
  const driver = createFakeDriver({ states: { home: HOME, about: tree("/about", [["heading", "About"]]) }, routes: { "/": "home", "/about": "about" }, clock: fakeClock() });
  let aboutShots = 0;
  const phone = {
    platform: "android",
    label: "the Android emulator",
    calls: [],
    async ready() {
      return { ok: true, device: { id: "emulator-5554", name: "Pixel", booted: true } };
    },
    async scale() {
      return { ok: true, scale: 2.625 };
    },
    async focused() {
      const opened = driver.calls.filter((one) => one.op === "open").at(-1);
      return opened?.address === "/about" && aboutShots++ < 5 ? "com.android.intentresolver/com.android.intentresolver.ChooserActivity" : "com.example.trips/com.example.trips.MainActivity";
    },
    async terminate(app) {
      this.calls.push(`terminate ${app}`);
      return { ok: true };
    },
    async screenshot(file) {
      const head = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 30, 0, 0, 0, 60]);
      writeFileSync(file, Buffer.concat([head, Buffer.from("still")]));
      return { ok: true, file, w: 30, h: 60 };
    },
  };
  const result = await captureDevice({
    root,
    canvasDir: path.join(root, "design-canvas"),
    slug: "main",
    device: phone,
    driver,
    clock: fakeClock(),
    log: () => {},
    platform: "android",
    writePictures: async (from, to, small) => {
      writeFileSync(to, readFileSync(from));
      writeFileSync(small, readFileSync(from));
    },
  });
  assert.deepEqual(result.written, ["home"]);
  assert.match(result.failures.join("\n"), /about: the window in front is com\.android\.intentresolver\/.*another app's.*so the previous picture was kept/);
  assert.ok(phone.calls.includes("terminate com.example.trips"));
});

/* ------------------------------------------------------------------ the reader, found once */

test("the screen reader is found once per run: Xcode is asked its version once, not once per picture", async () => {
  const dir = scratch();
  const bin = path.join(dir, "bin");
  mkdirSync(bin);
  const asked = path.join(dir, "asked.txt");
  writeFileSync(path.join(bin, "xcodebuild"), `#!/bin/sh\necho x >> "${asked}"\necho "Xcode 27.0"\necho "Build version 27A1"\n`);
  chmodSync(path.join(bin, "xcodebuild"), 0o755);
  const cacheRoot = path.join(dir, "cache");
  const tool = screenWordsTool({ cacheRoot, xcodeBuild: "27A1" });
  mkdirSync(path.dirname(tool), { recursive: true });
  writeFileSync(tool, "");
  const env = { ...process.env, PATH: `${bin}:${process.env.PATH}` };
  for (let one = 0; one < 3; one += 1) assert.deepEqual(await buildScreenWords({ env, cacheRoot }), { ok: true, tool });
  assert.equal(readFileSync(asked, "utf8").trim().split("\n").length, 1);
  assert.ok(existsSync(tool));
});

/* ------------------------------------------------------------------ the Open proof compares like with like */

test("the Open proof's live picture is encoded as the frame's was before the two are compared", async () => {
  const { settledDevice } = await import("../check-device-open.mjs");
  const { webpLikeCapture } = await import("../capture-device.mjs");
  const dir = scratch();
  /* sips as the capture runs it: here a stand-in that writes a marked copy, as a WebP encoder would. */
  const bin = path.join(dir, "bin");
  mkdirSync(bin);
  writeFileSync(path.join(bin, "sips"), `#!/bin/sh\nfor last; do :; done\nin="$4"\nprintf 'webp of ' > "$last"\ncat "$in" >> "$last"\n`);
  chmodSync(path.join(bin, "sips"), 0o755);
  const env = { ...process.env, PATH: `${bin}:${process.env.PATH}` };
  const png = path.join(dir, "live.png");
  writeFileSync(png, "screen");
  assert.equal(String(await webpLikeCapture(png, { w: 3, h: 6 }, { env })), "webp of screen");
  assert.ok(!existsSync(`${png}.like.webp`), "the encoded copy is not left behind");

  const head = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 3, 0, 0, 0, 6]);
  const phone = { screenshot: async (file) => (writeFileSync(file, Buffer.concat([head, Buffer.from("still")])), { ok: true, file, w: 3, h: 6 }) };
  const encoded = [];
  const device = settledDevice(phone, { settleMs: 0, clock: fakeClock(), encode: async (file, size) => (encoded.push(size), Buffer.from("encoded")) });
  const shot = await device.screenshot(path.join(dir, "frame.png"));
  assert.equal(shot.ok, true);
  assert.equal(readFileSync(path.join(dir, "frame.png"), "utf8"), "encoded");
  assert.deepEqual(encoded, [{ w: 3, h: 6 }]);
});

/* ------------------------------------------------------------------ the app not in front, as the iOS runner says it */

test("iOS runner: an app that is not in front is said on its tree; one in front, or a runner that does not say, is not", async () => {
  const { awayOf } = await import("../drivers/xcuitest.mjs");
  assert.match(awayOf({ ok: true, state: "runningBackground" }), /not in front \(it is runningBackground\)/);
  assert.equal(awayOf({ ok: true, state: "runningForeground", alert: 'a system alert ("Allow?") was answered with "Allow"' }), null);
  assert.equal(awayOf({ ok: true }), null);
});

test("a press after which the driver says the app is not in front is recorded as leaving the app", async () => {
  const clock = fakeClock();
  const driver = createFakeDriver({
    states: { home: HOME, away: { ...HOME, outside: "the app is not in front (it is runningBackground): another app or the system took over the screen" } },
    routes: { "/": "home" },
    on: [{ in: "home", node: "Upload media", action: "tap", go: "away" }],
    clock,
  });
  const phone = { calls: [], terminate: async (app) => (phone.calls.push(app), { ok: true }) };
  const explored = await exploreDevice({ driver, root: "/nowhere", adapter: ADAPTER, settings: {}, routes: ["/"], clock, log: () => {}, device: phone, appId: "com.example.studio" });
  assert.deepEqual((explored.outside ?? []).map((one) => one.label), ["Upload media"]);
  assert.deepEqual(phone.calls, ["com.example.studio"]);
});

test("the capture never writes a frame whose tree says the app is not in front", async () => {
  const root = scratch();
  const put = (file, text) => {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), text);
  };
  put("package.json", JSON.stringify({ name: "studio", private: true }));
  put("design-canvas/settings.json", JSON.stringify({ simulator: { driver: "xcuitest", bundleId: "com.example.studio", settle: 0 } }));
  put("design-canvas/project/flows.ts", `export const MAIN = { title: "Studio", flows: [{ id: "pages", title: "Pages", note: "Pages", edges: [], screens: [
  { id: "home", label: "Home", route: "/", device: "phone" },
] }] };\n`);
  const away = { ...HOME, outside: "the app is not in front (it is runningBackground): another app or the system took over the screen" };
  const driver = createFakeDriver({ states: { away }, routes: { "/": "away" }, clock: fakeClock() });
  const head = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 30, 0, 0, 0, 60]);
  const phone = {
    platform: "ios",
    calls: [],
    ready: async () => ({ ok: true, device: { id: "PHONE-1", name: "iPhone", booted: true } }),
    scale: async () => ({ ok: true, scale: 3 }),
    terminate: async (app) => (phone.calls.push(app), { ok: true }),
    screenshot: async (file) => (writeFileSync(file, Buffer.concat([head, Buffer.from("still")])), { ok: true, file, w: 30, h: 60 }),
  };
  const result = await captureDevice({
    root,
    canvasDir: path.join(root, "design-canvas"),
    slug: "main",
    device: phone,
    driver,
    clock: fakeClock(),
    log: () => {},
    platform: "ios",
    writePictures: async (from, to, small) => {
      writeFileSync(to, readFileSync(from));
      writeFileSync(small, readFileSync(from));
    },
  });
  assert.deepEqual(result.written, []);
  assert.match(result.failures.join("\n"), /home: the app is not in front .*so the previous picture was kept/);
});

/* ------------------------------------------------------------------ Android, as the emulator showed it */

test("Android, as met on the emulator: the share resolver of the package named android, and a System UI dialog in the dump", async () => {
  assert.match(windowOutside("android/com.android.internal.app.ResolverActivity", "com.example.trips"), /android\/com\.android\.internal\.app\.ResolverActivity, another app's/);
  assert.match(windowOutside("com.google.android.photopicker/com.android.photopicker.MainActivity", "com.example.trips"), /another app's/);
  const { parseDump } = await import("../drivers/uiautomator.mjs");
  const node = (pkg, text, bounds, clickable = false) =>
    `<node index="0" text="${text}" resource-id="" class="android.widget.${clickable ? "Button" : "TextView"}" package="${pkg}" content-desc="" checkable="false" checked="false" clickable="${clickable}" enabled="true" focusable="${clickable}" focused="false" scrollable="false" long-clickable="false" password="false" selected="false" bounds="${bounds}" />`;
  const xml = (...roots) => `<?xml version="1.0"?><hierarchy rotation="0">${roots.join("")}</hierarchy>`;
  const app = node("com.example.trips", "Trips", "[0,0][1080,2424]");
  const anr = `<node index="0" text="" resource-id="" class="android.widget.FrameLayout" package="com.android.systemui" content-desc="" checkable="false" checked="false" clickable="false" enabled="true" focusable="false" focused="false" scrollable="false" long-clickable="false" password="false" selected="false" bounds="[100,900][980,1500]">${node("com.android.systemui", "System UI isn't responding", "[120,920][960,1000]")}${node("com.android.systemui", "Close app", "[120,1100][960,1200]", true)}</node>`;
  const covered = parseDump(xml(app, anr), { scale: 2.625, screen: { w: 1080, h: 2424 }, app: "com.example.trips" });
  assert.match(covered.outside, /com\.android\.systemui's window, not com\.example\.trips's/);
  assert.equal(parseDump(xml(app), { scale: 2.625, screen: { w: 1080, h: 2424 }, app: "com.example.trips" }).outside, undefined);
  assert.equal(parseDump(xml(app, anr), { scale: 2.625, screen: { w: 1080, h: 2424 } }).outside, undefined, "with no app id nothing is claimed, as before");
});
