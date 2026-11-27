/**
 * Phone capture and explorer, as a real React Native app on an iPhone Duo met them: an arrow whose press sits below the phone's
 * first screen, sheets the app opens as routes, and a frame whose steps open the system share sheet over the frames after it.
 * No device: fake apps and phones.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { captureDevice } from "../capture-device.mjs";
import { createFakeDriver, fakeClock } from "../drivers/fake.mjs";

const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

const TAPPED = new Set(["button", "link", "tab", "cell"]);
function tree(route, nodes, surfaces = []) {
  return {
    route,
    surfaces,
    nodes: nodes.map(([role, label, { y, surface = null, h = 40 } = {}], at) => ({
      id: `n${at}`,
      tag: null,
      role,
      label,
      value: null,
      hint: null,
      box: { x: 16, y: y ?? 60 + at * 50, w: 300, h },
      actions: TAPPED.has(role) ? ["tap"] : [],
      enabled: true,
      selected: false,
      focused: false,
      surface,
    })),
  };
}

function project(flows) {
  const root = mkdtempSync(path.join(tmpdir(), "device-real-app-"));
  made.push(root);
  const put = (file, text) => {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), text);
  };
  put("package.json", JSON.stringify({ name: "studio", private: true, dependencies: { expo: "56.0.0", "expo-router": "6.0.0", "react-native": "0.85.0" } }));
  put("design-canvas/settings.json", JSON.stringify({ simulator: { driver: "rn-probe", bundleId: "com.example.studio", settle: 0 } }));
  put("design-canvas/project/flows.ts", `export const MAIN = ${JSON.stringify({ title: "Studio", flows })};\n`);
  return { root, canvasDir: path.join(root, "design-canvas") };
}

const HEAD = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 0xc9, 0, 0, 0, 0xd2]);
/** A phone 402 by 874 points at scale 3 whose picture is what `shows()` says. */
function fakePhone(shows) {
  return {
    platform: "ios",
    label: "the iOS Simulator",
    calls: [],
    ready: async () => ({ ok: true, device: { id: "PHONE-1", name: "iPhone", booted: true } }),
    scale: async () => ({ ok: true, scale: 0.5 }),
    async terminate(app) {
      this.calls.push(`terminate ${app}`);
      return { ok: true };
    },
    async screenshot(file) {
      writeFileSync(file, Buffer.concat([HEAD, Buffer.from(String(shows()))]));
      return { ok: true, file, w: 201, h: 437 };
    },
  };
}
const copyPictures = async (from, to, small) => {
  writeFileSync(to, readFileSync(from));
  writeFileSync(small, readFileSync(from));
};

/* ------------------------------------------------------------------ an arrow whose press is below the first screen */

test("an origin below the phone's first screen keeps its arrow: the frame is written, the arrow starts at the frame, and a note says so", async () => {
  const LIST = tree("/products", [["heading", "Products"], ["text", "Rings"], ["button", "See all products", { y: 1200 }], ["button", "Filters", { y: 80 }]]);
  const app = project([
    {
      id: "shop",
      title: "Shop",
      note: "n",
      screens: [
        { id: "products", label: "Products", route: "/products", device: "phone" },
        { id: "all", label: "All", route: "/all", device: "phone" },
        { id: "filters", label: "Filters", route: "/filters", device: "phone" },
      ],
      edges: [
        { from: "products", to: "all", label: "Presses See all", origin: "See all products" },
        { from: "products", to: "filters", label: "Presses Filters", origin: "Filters" },
      ],
    },
  ]);
  const driver = createFakeDriver({ states: { products: LIST, all: tree("/all", [["heading", "All"]]), filters: tree("/filters", [["heading", "Filters"]]) }, routes: { "/products": "products", "/all": "all", "/filters": "filters" }, clock: fakeClock() });
  const result = await captureDevice({ root: app.root, canvasDir: app.canvasDir, slug: "main", device: fakePhone(() => "still"), driver, clock: fakeClock(), log: () => {}, platform: "react-native", screenCheck: null, writePictures: copyPictures });
  assert.deepEqual(result.failures, []);
  assert.ok(result.written.includes("products"));
  const entry = result.entries.find((one) => one.screenId === "products");
  assert.deepEqual(entry.origins.map((one) => one.origin), ["Filters"], "only the origin on the first screen is measured");
  assert.ok(result.notes.some((one) => /products: origin "See all products" \(edge to all\) sits below the phone's first screen .*its arrow starts at the frame/.test(one)), result.notes.join("\n"));
});

test("an origin that names nothing, or two places, still fails the frame on a phone", async () => {
  const LIST = tree("/products", [["heading", "Products"], ["button", "Edit"], ["button", "Edit"]]);
  const app = project([
    {
      id: "shop",
      title: "Shop",
      note: "n",
      screens: [
        { id: "products", label: "Products", route: "/products", device: "phone" },
        { id: "edit", label: "Edit", route: "/edit", device: "phone" },
      ],
      edges: [{ from: "products", to: "edit", label: "Presses Edit", origin: "Edit" }],
    },
  ]);
  const driver = createFakeDriver({ states: { products: LIST, edit: tree("/edit", [["heading", "Edit"]]) }, routes: { "/products": "products", "/edit": "edit" }, clock: fakeClock() });
  const result = await captureDevice({ root: app.root, canvasDir: app.canvasDir, slug: "main", device: fakePhone(() => "still"), driver, clock: fakeClock(), log: () => {}, platform: "react-native", screenCheck: null, writePictures: copyPictures });
  assert.match(result.failures.join("\n"), /products: .*origin "Edit" \(edge to edit\) resolves to exactly one visible place, and it resolved to 2/);
});

/* ------------------------------------------------------------------ sheets the app opens as routes */

const { exploreDevice, closingLines, leftPage } = await import("../explore-device.mjs");
const ADAPTER = { platform: "react-native", appDir: ".", capabilities: { explorer: "device", abortsWrites: true }, routeFiles: () => [] };
const PRODUCT_NODES = [["heading", "Product details"], ["text", "Gold ring"], ["button", "Choose size"], ["button", "Reviews"]];
const SHEET = tree(
  "/choose/sku",
  [...PRODUCT_NODES, ["heading", "Choose size", { surface: 0, y: 500 }], ["button", "Size 6", { surface: 0, y: 560 }], ["button", "Size 7", { surface: 0, y: 610 }]],
  [{ role: "sheet", title: "Choose size" }],
);

async function exploreProduct() {
  const clock = fakeClock();
  const driver = createFakeDriver({
    states: {
      product: tree("/product", PRODUCT_NODES),
      sheet: SHEET,
      picked: tree("/choose/sku", [...PRODUCT_NODES, ["heading", "Choose size", { surface: 0, y: 500 }], ["text", "Size 7 picked", { surface: 0, y: 560 }]], [{ role: "sheet", title: "Choose size" }]),
      reviews: tree("/reviews", [["heading", "Reviews"], ["text", "Lovely ring"]]),
    },
    routes: { "/product": "product" },
    on: [
      { in: "product", node: "Choose size", action: "tap", go: "sheet" },
      { in: "sheet", node: "Size 7", action: "tap", go: "picked" },
      { in: "product", node: "Reviews", action: "tap", go: "reviews" },
    ],
    clock,
  });
  const lines = [];
  const explored = await exploreDevice({ driver, root: "/nowhere", adapter: ADAPTER, settings: {}, routes: ["/product"], clock, log: (line) => lines.push(line) });
  return { explored, lines };
}

test("a sheet the app opens as a route over the page is a state of that page, explored with its presses, under --routes", async () => {
  const { explored } = await exploreProduct();
  const screens = explored.flows.flatMap((flow) => flow.screens);
  const sheet = screens.find((one) => one.surface === "Choose size");
  assert.ok(sheet, `the sheet is a state: ${screens.map((one) => one.id).join(", ")}`);
  assert.equal(sheet.route, "/product");
  assert.deepEqual(sheet.steps, [{ click: "Choose size", role: "button" }]);
  assert.ok(screens.some((one) => /size-7/i.test(one.id) || (one.expect ?? []).includes("Size 7 picked")), "its own presses are explored");
});

test("a press that replaces the page with another route is a page found: not explored under --routes, kept in the output and named", async () => {
  const { explored } = await exploreProduct();
  const screens = explored.flows.flatMap((flow) => flow.screens);
  assert.ok(!screens.some((one) => (one.expect ?? []).includes("Lovely ring")), "the reviews page is not explored under --routes");
  assert.deepEqual(explored.notExplored, [{ route: "/reviews", from: "/product", label: "Reviews" }]);
  const lines = closingLines(explored, { file: "design-canvas/generated/main.json" });
  assert.ok(lines.includes("not explored: 1 page(s) a press opens are outside the pages named in --routes (add them to --routes to explore them):"), lines.join("\n"));
  assert.ok(lines.includes("  /reviews, from Reviews on /product"), lines.join("\n"));
});

test("leftPage: a route change that opens a surface over the page stays on the page; one that replaces it leaves", () => {
  const product = tree("/product", PRODUCT_NODES);
  assert.equal(leftPage(product, SHEET, { role: "button" }), null);
  assert.deepEqual(leftPage(product, tree("/reviews", [["heading", "Reviews"]]), { role: "button" }), { route: "/reviews" });
});

/* ------------------------------------------------------------------ a system surface a frame's steps leave open */

const { coveredBy } = await import("../device/screen-words.mjs");
const sure = (...texts) => texts.map((text) => ({ text, confidence: 0.9 }));
/* The words macOS read from the share sheet over the home page on the simulator (iOS 27). */
const SHARE_WORDS = sure("2:31", "index", "Studio home", "Recent uploads from this week", "Weekly summary is ready to read", "Share summary", "Weekly summary", "Reminders", "More", "Copy", "Save to Files");
const HOME_TREE = tree("/", [["heading", "Studio home"], ["text", "Recent uploads from this week"], ["text", "Weekly summary is ready to read"], ["button", "Share summary"]]);

test("the iOS share sheet is a surface outside the app: its own lines that the tree does not hold, with or without a tree", () => {
  assert.match(coveredBy({ words: SHARE_WORDS, tree: HOME_TREE }).why, /iOS's share sheet \(Save to Files/);
  assert.match(coveredBy({ words: SHARE_WORDS, tree: null }).why, /share sheet/);
  const ownCopy = tree("/", [["heading", "Studio home"], ["button", "Copy"], ["button", "More"]]);
  assert.equal(coveredBy({ words: sure("Studio home", "Copy", "More"), tree: ownCopy }), null, "an app's own Copy and More are not the sheet");
});

test("the keyboard's first-use tip is a surface outside the app", () => {
  const tip = sure("Studio home", "Speed up your typing by sliding your finger across the letters to compose a word.", "Continue");
  assert.match(coveredBy({ words: tip, tree: HOME_TREE }).why, /Speed up your typing/);
});

test("a frame whose steps fail stops the app, so a sheet its press opened is not over the next frame", async () => {
  const app = project([
    {
      id: "studio",
      title: "Studio",
      note: "n",
      groupedOnly: true,
      edges: [],
      screens: [
        { id: "home-share", label: "Share", route: "/", device: "phone", steps: [{ click: "Share summary" }] },
        { id: "about", label: "About", route: "/about", device: "phone" },
      ],
    },
  ]);
  const driver = createFakeDriver({ states: { home: HOME_TREE, about: tree("/about", [["heading", "About the studio"]]) }, routes: { "/": "home", "/about": "about" }, clock: fakeClock() });
  const phone = fakePhone(() => "still");
  const result = await captureDevice({ root: app.root, canvasDir: app.canvasDir, slug: "main", device: phone, driver, clock: fakeClock(), log: () => {}, platform: "react-native", screenCheck: null, writePictures: copyPictures });
  assert.match(result.failures.join("\n"), /home-share: .*did not change after its steps/);
  assert.deepEqual(phone.calls, ["terminate com.example.studio"]);
  const opens = driver.calls.filter((one) => one.op === "open").map((one) => [one.address, one.fresh]);
  assert.deepEqual(opens, [["/", true], ["/about", true]], "the frame after it opens a fresh app");
});

test("the Open pass stops the app after a live picture with a system surface over it, and names the frame", async () => {
  const { settledDevice } = await import("../check-device-open.mjs");
  const dir = mkdtempSync(path.join(tmpdir(), "open-outside-"));
  made.push(dir);
  const phone = fakePhone(() => "share sheet");
  const named = [];
  const device = settledDevice(phone, {
    settleMs: 0,
    clock: fakeClock(),
    outside: async (file) => (readFileSync(file).includes("share sheet") ? "the picture shows iOS's share sheet (Save to Files)" : null),
    stop: () => phone.terminate("host.exp.Exponent"),
    onOutside: (id, why) => named.push(`${id}: ${why}`),
  });
  assert.equal((await device.screenshot(path.join(dir, "home-share.png"))).ok, true);
  assert.deepEqual(phone.calls, ["terminate host.exp.Exponent"]);
  assert.deepEqual(named, ["home-share: the picture shows iOS's share sheet (Save to Files)"]);
});

test("the Open pass's own check reads only the picture: prompts and the share sheet, from the words", async () => {
  const { outsideCheck } = await import("../check-device-open.mjs");
  const phone = { ...fakePhone(() => ""), platform: "ios" };
  const reader = async (files) => ({ ok: true, pictures: new Map(files.map((file) => [file, { words: file.endsWith("share.png") ? SHARE_WORDS : sure("Studio home") }])) });
  const check = await outsideCheck({ device: phone, settings: { simulator: { bundleId: "com.example.studio" } }, reader });
  assert.match(await check.outside("/x/share.png"), /share sheet/);
  assert.equal(await check.outside("/x/home.png"), null);
  await check.stop();
  assert.deepEqual(phone.calls, ["terminate com.example.studio"]);
  assert.equal(await outsideCheck({ device: { platform: "android" } }), null, "on Android the window in front is checked instead");
});

/* ------------------------------------------------------------------ a run readied: first-use tips and permissions */

test("before a run, the simulator's first-use tips are marked seen and the app's declared permissions granted, in one line", async () => {
  const { readyForRun } = await import("../device/index.mjs");
  const { declaredServices, FIRST_USE_TIPS } = await import("../device/ios-simulator.mjs");
  assert.deepEqual(declaredServices({ NSCameraUsageDescription: "x", NSPhotoLibraryUsageDescription: "x", NSPhotoLibraryAddUsageDescription: "x", NSLocationWhenInUseUsageDescription: "x", CFBundleName: "x" }), {
    services: ["photos", "photos-add", "location"],
    ungrantable: ["camera"],
  });
  assert.ok(FIRST_USE_TIPS.some(([domain, key]) => domain === "com.apple.keyboard.preferences" && key === "DidShowContinuousPathIntroduction"));
  const calls = [];
  const sim = {
    platform: "ios",
    quietFirstUse: async () => (calls.push("tips"), { ok: true, written: [] }),
    grantDeclared: async (app) => (calls.push(`grant ${app}`), { ok: true, granted: ["photos", "location"], ungrantable: ["camera"] }),
  };
  assert.equal(await readyForRun(sim, "host.exp.Exponent"), "permissions granted for this run on the simulator: photos, location; camera cannot be granted ahead, so its prompt can still come up");
  assert.deepEqual(calls, ["tips", "grant host.exp.Exponent"]);
});

test("the iOS layer writes the tips and grants inside the simulator with simctl, and reads the declared ones from the installed app", async () => {
  const { IosSimulator } = await import("../device/ios-simulator.mjs");
  const dir = mkdtempSync(path.join(tmpdir(), "simctl-grant-"));
  made.push(dir);
  const bin = path.join(dir, "bin");
  mkdirSync(bin);
  const appDir = path.join(dir, "Studio.app");
  mkdirSync(appDir);
  writeFileSync(path.join(appDir, "Info.plist"), "plist");
  const log = path.join(dir, "calls.txt");
  writeFileSync(
    path.join(bin, "xcrun"),
    `#!/bin/sh\necho "$@" >> "${log}"\nif [ "$3" = "get_app_container" ]; then echo "${appDir}"; fi\nexit 0\n`,
  );
  writeFileSync(path.join(bin, "plutil"), `#!/bin/sh\necho '{"NSCameraUsageDescription":"x","NSMicrophoneUsageDescription":"x"}'\n`);
  for (const name of ["xcrun", "plutil"]) (await import("node:fs")).chmodSync(path.join(bin, name), 0o755);
  const sim = new IosSimulator({}, { env: { ...process.env, PATH: `${bin}:${process.env.PATH}` } }, "SIM-1");
  const tips = await sim.quietFirstUse();
  assert.equal(tips.ok, true);
  const granted = await sim.grantDeclared("com.example.studio");
  assert.deepEqual(granted, { ok: true, granted: ["microphone"], ungrantable: ["camera"] });
  const lines = readFileSync(log, "utf8").trim().split("\n");
  assert.ok(lines.includes("simctl spawn SIM-1 defaults write com.apple.keyboard.preferences DidShowContinuousPathIntroduction -bool YES"), lines.join("\n"));
  assert.ok(lines.includes("simctl privacy SIM-1 grant microphone com.example.studio"), lines.join("\n"));
  assert.ok(!lines.some((line) => /grant camera/.test(line)));
});

test("the Android layer grants the manifest's runtime permissions not granted yet, with pm grant", async () => {
  const { ungrantedRuntime } = await import("../device/android-emulator.mjs");
  const dumped = [
    "Packages:",
    "  Package [com.example.trips] (abc):",
    "    install permissions:",
    "      android.permission.INTERNET: granted=true",
    "    User 0: ceDataInode=1 installed=true",
    "      runtime permissions:",
    "        android.permission.CAMERA: granted=false, flags=[ USER_SENSITIVE_WHEN_GRANTED ]",
    "        android.permission.ACCESS_FINE_LOCATION: granted=false",
    "        android.permission.POST_NOTIFICATIONS: granted=true",
    "      enabledComponents:",
  ].join("\n");
  assert.deepEqual(ungrantedRuntime(dumped), ["android.permission.CAMERA", "android.permission.ACCESS_FINE_LOCATION"]);
});

/* ------------------------------------------------------------------ a page's name */

const { pageNameOf } = await import("../explore-device.mjs");
const withScroller = (nodes, surfaces = []) => {
  const page = tree("/product/90200", nodes, surfaces);
  /* The scrolled content: a scroll view from y 100 down, holding the sections. */
  page.nodes.unshift({ id: "scroll", tag: null, role: "list", label: "", value: null, hint: null, box: { x: 0, y: 100, w: 402, h: 700 }, actions: ["scroll"], enabled: true, selected: false, focused: false, surface: null });
  return page;
};

test("a phone page is named as the app names it: the screen's title, then a heading outside the scrolled content, never a section heading inside it", () => {
  const sectionsOnly = withScroller([["heading", "Price and Stock", { y: 160 }], ["text", "In stock: 4"]]);
  assert.equal(pageNameOf(sectionsOnly, "/product/90200"), "Product", "a section heading is skipped; the address's last word stands in");
  const barAndSections = withScroller([["heading", "Price and Stock", { y: 160 }], ["heading", "Product Details", { y: 50 }]]);
  assert.equal(pageNameOf(barAndSections, "/product/90200"), "Product Details", "the title in the bar above the scrolled content");
  assert.equal(pageNameOf({ ...sectionsOnly, title: "Product Details" }, "/product/90200"), "Product Details", "the screen title the driver reads");
  const tabbed = withScroller([["heading", "Price and Stock", { y: 160 }], ["tab", "Media", { y: 820 }]]);
  tabbed.nodes.find((one) => one.label === "Media").selected = true;
  assert.equal(pageNameOf(tabbed, "/media"), "Media", "the selected tab before the address");
});

test("the Android layer sends pm grant for each runtime permission the app requests and lacks, on the emulator it drives", async () => {
  const { fakeWorld, record } = await import("./fixtures/device-records/fake-world.mjs");
  const { deviceFor } = await import("../device/index.mjs");
  const world = fakeWorld();
  try {
    const S = "emulator-5554";
    world.script([
      { bin: "adb", args: ["devices"], stdoutFile: record("adb-devices-one.txt") },
      { bin: "adb", args: ["-s", S, "emu", "avd", "name"], stdoutFile: record("emu-avd-name-phone.txt") },
      { bin: "emulator", args: ["-list-avds"], stdoutFile: record("emulator-list-avds.txt") },
      { bin: "adb", args: ["-s", S, "shell", "dumpsys", "package", "com.example.trips"], stdout: "      runtime permissions:\n        android.permission.CAMERA: granted=false\n        android.permission.READ_MEDIA_IMAGES: granted=true\n" },
      { bin: "adb", args: ["-s", S, "shell", "pm", "grant", "com.example.trips", "android.permission.CAMERA"], stdout: "" },
    ]);
    const phone = deviceFor({ emulator: { app: "com.example.trips", device: S } }, "android", { env: world.env, pollMs: 1 });
    assert.deepEqual(await phone.grantDeclared("com.example.trips"), { ok: true, granted: ["android.permission.CAMERA"], ungrantable: [] });
    assert.ok(world.lines().some((line) => line === `adb -s ${S} shell pm grant com.example.trips android.permission.CAMERA`), world.lines().join("\n"));
  } finally {
    world.done();
  }
});

test("a system prompt that stays over two frames in a row, each from an app started again, stops the capture with one line", async () => {
  const app = project([
    {
      id: "studio",
      title: "Studio",
      note: "n",
      groupedOnly: true,
      edges: [],
      screens: ["a", "b", "c", "d"].map((id) => ({ id, label: id, route: `/${id}`, device: "phone" })),
    },
  ]);
  const states = Object.fromEntries(["a", "b", "c", "d"].map((id) => [id, tree(`/${id}`, [["heading", `Page ${id}`]])]));
  const driver = createFakeDriver({ states, routes: Object.fromEntries(Object.keys(states).map((id) => [`/${id}`, id])), clock: fakeClock() });
  const phone = fakePhone(() => "prompt");
  const prompt = { why: `the picture shows iOS's "Don't Allow", which is not the app's: a surface outside the app (a system sheet, picker or alert) covers it`, hidden: [], prompt: "Don't Allow" };
  const result = await captureDevice({ root: app.root, canvasDir: app.canvasDir, slug: "main", device: phone, driver, clock: fakeClock(), log: () => {}, platform: "react-native", screenCheck: async () => prompt, writePictures: copyPictures });
  assert.deepEqual(result.written, []);
  assert.match(result.failures.at(-1), /^stopped: iOS's "Don't Allow" stays over the phone after the app is stopped, so the 2 frame\(s\) left \(c, d\) were not taken/);
  assert.equal(driver.calls.filter((one) => one.op === "open").length, 4, "two frames, each taken twice, and no more");
});

test("a frame whose steps leave the tree as it was is watched: a share sheet that comes up seconds later is caught on that frame, not the next", async () => {
  const app = project([
    {
      id: "studio",
      title: "Studio",
      note: "n",
      groupedOnly: true,
      edges: [],
      screens: [
        { id: "home-share", label: "Share", route: "/", device: "phone", steps: [{ click: "Share summary" }], expect: ["Studio home"] },
        { id: "about", label: "About", route: "/about", device: "phone", expect: ["About the studio"] },
      ],
    },
  ]);
  const driver = createFakeDriver({ states: { home: HOME_TREE, about: tree("/about", [["heading", "About the studio"]]) }, routes: { "/": "home", "/about": "about" }, clock: fakeClock() });
  /* The sheet comes up on the fourth picture after the press, and only the app's stop takes it away. */
  let sheet = false;
  let pending = 0;
  const act = driver.act.bind(driver);
  driver.act = async (request) => {
    if (request.node?.label === "Share summary") pending = 4;
    return act(request);
  };
  const phone = fakePhone(() => {
    if (pending > 0 && (pending -= 1) === 0) sheet = true;
    return sheet ? "share sheet" : driver.calls.filter((one) => one.op === "open").at(-1)?.address;
  });
  const terminate = phone.terminate.bind(phone);
  phone.terminate = async (app) => {
    sheet = false;
    pending = 0;
    return terminate(app);
  };
  const screenCheck = async (png) => (readFileSync(png).includes("share sheet") ? { why: "the picture shows iOS's share sheet (Save to Files), which is not the app's: a surface outside the app (a system sheet, picker or alert) covers it", hidden: [], prompt: "the share sheet (Save to Files)" } : null);
  const result = await captureDevice({ root: app.root, canvasDir: app.canvasDir, slug: "main", device: phone, driver, clock: fakeClock(), log: () => {}, platform: "react-native", screenCheck, writePictures: copyPictures });
  assert.deepEqual(result.written, ["about"], "the frame whose press opened the sheet is never written; the next one is");
  assert.match(result.failures.join("\n"), /home-share: the picture shows iOS's share sheet.*came up \d+\.\d s after this frame's steps, so its own press raises it/);
  assert.equal(driver.calls.filter((one) => one.op === "open" && one.address === "/").length, 1, "refused once, never retried: a retry would raise it again");
});

test("the late watch runs only after a press: steps that only scroll or wait take no extra pictures", async () => {
  const { stepsPress } = await import("../capture-device.mjs");
  assert.equal(stepsPress([{ scroll: "Rings" }, { waitText: "Rings" }]), false);
  assert.equal(stepsPress([{ click: "Share summary" }]), true);
  assert.equal(stepsPress([{ press: "Enter", on: "Search" }]), true);
  const app = project([{ id: "studio", title: "Studio", note: "n", groupedOnly: true, edges: [], screens: [{ id: "home-scrolled", label: "Scrolled", route: "/", device: "phone", steps: [{ waitText: "Studio home" }], expect: ["Studio home"] }] }]);
  const driver = createFakeDriver({ states: { home: HOME_TREE }, routes: { "/": "home" }, clock: fakeClock() });
  let shots = 0;
  const phone = fakePhone(() => (shots += 1, "still"));
  const result = await captureDevice({ root: app.root, canvasDir: app.canvasDir, slug: "main", device: phone, driver, clock: fakeClock(), log: () => {}, platform: "react-native", screenCheck: async () => null, writePictures: copyPictures });
  assert.deepEqual(result.written, ["home-scrolled"]);
  assert.equal(shots, 2, "the two pictures of the stable shot, no watch");
});

test("a phone readied before grants nothing and writes no tip: already granted or set is read from the simulator's own files", async () => {
  const { IosSimulator } = await import("../device/ios-simulator.mjs");
  const { readyForRun } = await import("../device/index.mjs");
  const dir = mkdtempSync(path.join(tmpdir(), "simctl-steady-"));
  made.push(dir);
  const data = path.join(dir, "Library", "Developer", "CoreSimulator", "Devices", "SIM-1", "data");
  mkdirSync(path.join(data, "Library", "Preferences"), { recursive: true });
  mkdirSync(path.join(data, "Library", "TCC"), { recursive: true });
  const { FIRST_USE_TIPS } = await import("../device/ios-simulator.mjs");
  writeFileSync(path.join(data, "Library", "Preferences", "com.apple.keyboard.preferences.plist"), JSON.stringify(Object.fromEntries(FIRST_USE_TIPS.map(([, key]) => [key, true]))));
  const { spawnSync } = await import("node:child_process");
  spawnSync("sqlite3", [path.join(data, "Library", "TCC", "TCC.db"), "create table access (service text, client text, auth_value integer); insert into access values ('kTCCServiceMicrophone', 'com.example.studio', 2);"]);
  const bin = path.join(dir, "bin");
  mkdirSync(bin);
  const appDir = path.join(dir, "Studio.app");
  mkdirSync(appDir);
  const log = path.join(dir, "calls.txt");
  writeFileSync(path.join(bin, "xcrun"), `#!/bin/sh\necho "$@" >> "${log}"\nif [ "$2" = "get_app_container" ]; then echo "${appDir}"; fi\nexit 0\n`);
  (await import("node:fs")).chmodSync(path.join(bin, "xcrun"), 0o755);
  writeFileSync(path.join(appDir, "Info.plist"), JSON.stringify({ NSMicrophoneUsageDescription: "x", NSCameraUsageDescription: "x" }));
  const sim = new IosSimulator({}, { env: { ...process.env, HOME: dir, PATH: `${bin}:${process.env.PATH}` } }, "SIM-1");
  assert.equal(await readyForRun(sim, "com.example.studio"), null, "nothing granted this run, so no line");
  const lines = readFileSync(log, "utf8").trim().split("\n");
  assert.ok(!lines.some((line) => /defaults write|privacy/.test(line)), lines.join("\n"));
});

test("a device scroll to a target already in full view fails, when the driver says how big the screen is", async () => {
  const { runDeviceSteps } = await import("../device-steps.mjs");
  const page = tree("/settings", [["heading", "Settings"], ["cell", "Edit profile", { y: 120 }], ["cell", "Delete my data", { y: 1400 }]]);
  page.nodes.forEach((one) => one.actions.push("scroll"));
  const driver = createFakeDriver({ states: { settings: page }, routes: { "/settings": "settings" }, clock: fakeClock() });
  driver.screen = async () => ({ w: 402, h: 874 });
  await driver.open({ address: "/settings" });
  await assert.rejects(() => runDeviceSteps(driver, [{ scroll: "Edit profile", role: "cell" }], { clock: fakeClock() }), (error) => error.kind === "scroll-no-move" && /Point the scroll at something below the first screen/.test(error.message));
  assert.equal(driver.calls.filter((one) => one.op === "act").length, 0, "nothing scrolled");
});
