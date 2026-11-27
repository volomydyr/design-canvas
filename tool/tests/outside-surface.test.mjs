/**
 * A surface outside the app over a phone frame: the system photo picker, a share sheet, a permission alert, iOS's "Open in"
 * prompt. None of them is in the app's tree, so the picture's words (macOS text recognition) are held against the tree:
 * `coveredBy` decides, the explorer never keeps a press that opens one, and the capture never writes a covered frame as good:
 * it starts the app again and takes the frame once more, then fails it by name. Also an explored page's name, the phone tab for
 * explored frames, and the explorer's way back to a state. No simulator: recorded words, fake drivers and a fake phone.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { captureDevice } from "../capture-device.mjs";
import { coveredBy, tokensOf } from "../device/screen-words.mjs";
import { createFakeDriver, fakeClock } from "../drivers/fake.mjs";
import { exploreDevice, pageNameOf } from "../explore-device.mjs";

const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

const TAPPED = new Set(["button", "link", "tab", "switch", "cell"]);
function tree(route, nodes, surfaces = []) {
  return {
    route,
    surfaces,
    nodes: nodes.map(([role, label, { tag = null, selected = false, y, surface = null } = {}], at) => ({
      id: `n${at}`,
      tag,
      role,
      label,
      value: null,
      hint: null,
      box: { x: 16, y: y ?? 60 + at * 50, w: 120, h: 40 },
      actions: TAPPED.has(role) ? ["tap"] : [],
      enabled: true,
      selected,
      focused: false,
      surface,
    })),
  };
}
const words = (...texts) => texts.map((text) => ({ text, confidence: 0.9 }));

/* The Home page of the prototype, as its tree says it. */
const HOME_NODES = [
  ["text", "Recent Products"],
  ["button", "See All"],
  ["button", "Upload media"],
  ["tab", "Home", { selected: true, y: 800 }],
  ["tab", "Media", { y: 800 }],
];
const HOME = tree("/", HOME_NODES);
/* A list page: four lines drawn as text, and an icon-only tab whose label is never drawn. */
const LIST = tree("/products", [["text", "Recent Products"], ["text", "Our latest pieces"], ["text", "Rings"], ["text", "Necklaces"], ["tab", "Profile", { y: 800 }]]);

/* ------------------------------------------------------------------ the rule */

test("a clean picture: the tree's drawn text is in it, the status bar's clock and signal aside, is not covered", () => {
  assert.equal(coveredBy({ words: words("9:41", "Recent Products", "See All", "Upload media", "Home", "Media", "LTE", "100%"), tree: HOME, claims: ["Recent Products"] }), null);
  assert.equal(coveredBy({ words: words("Recent Prod...", "Our latest pieces", "Rings", "Necklaces"), tree: LIST, claims: [] }), null, "a line cut short with an ellipsis");
});

test("words in the picture the tree lacks are no sign by themselves: text inside an image, a placeholder, another script", () => {
  const seen = words("Recent Products", "Our latest pieces", "Rings", "Necklaces", "BLACK FRIDAY", "Studio sale ends Nov 30", "Enter your email", "f514x");
  assert.equal(coveredBy({ words: seen, tree: LIST }), null);
});

test("an icon's label is never drawn as text: a claim on a tab or button the picture does not print covers nothing", () => {
  assert.equal(coveredBy({ words: words("Recent Products", "Our latest pieces", "Rings", "Necklaces"), tree: LIST, claims: ["Profile"] }), null);
});

test("the system photo picker over a page: the page's drawn text is gone from the picture", () => {
  const picker = words("Cancel", "Photos", "Collections", "Search", "Add", "Recents", "Favorites", "9:41");
  const verdict = coveredBy({ words: picker, tree: LIST, claims: ["Recent Products"] });
  assert.ok(verdict, "covered");
  assert.deepEqual(verdict.hidden.sort(), ["Necklaces", "Our latest pieces", "Recent Products", "Rings"]);
  assert.match(verdict.why, /does not show 4 of the 4 lines the app's tree draws \("Recent Products" among them\): either a surface outside the app \(a system sheet, picker or alert\) covers the screen, or the app's tree lists content that is not visible, such as a closed panel kept in the tree at zero opacity/);
});

test("iOS's Open in prompt over the app: named, even with the app's text still showing around it", () => {
  const prompt = words("Recent Products", "Our latest pieces", "Rings", "Necklaces", "Open in “Expo Go”?", "Cancel", "Open");
  const verdict = coveredBy({ words: prompt, tree: LIST });
  assert.ok(verdict, "covered");
  assert.equal(verdict.prompt, "Open in “Expo Go”?");
  assert.match(verdict.why, /iOS's "Open in “Expo Go”\?", which is not the app's/);
  assert.match(coveredBy({ words: words("Recent Products", "“Prototype” Would Like to Access Your Photos", "Don't Allow"), tree: LIST }).why, /Would Like to Access/);
});

test("words are compared the same way on both sides: case, quotes and short words left out", () => {
  assert.deepEqual(tokensOf("Open in “Expo Go”? 9:41 100% a"), ["open", "expo"]);
});

/* ------------------------------------------------------------------ page names */

test("an explored page is named by its heading, else its selected tab, else its address in words, never the bare address", () => {
  assert.equal(pageNameOf(tree("/", [["heading", "Products"], ...HOME_NODES]), "/"), "Products");
  assert.equal(pageNameOf(HOME, "/"), "Home", "the selected tab");
  assert.equal(pageNameOf(tree("/", [["text", "Hi"]]), "/"), "Home", "the app's first page");
  assert.equal(pageNameOf(tree("/settings/account", [["text", "Hi"]]), "/settings/account"), "Account");
  assert.equal(pageNameOf(tree("/(tabs)/media-library", [["text", "Hi"]]), "/(tabs)/media-library"), "Media library");
});

/* ------------------------------------------------------------------ the explorer */

const PICKER = "the-system-picker";
const STATES = {
  home: HOME,
  /* The picker is drawn by iOS: the app's tree under it hardly changes (here, one busy word). */
  picked: tree("/", [...HOME_NODES, ["text", PICKER]]),
  sheet: tree("/", [...HOME_NODES, ["heading", "All products", { y: 400, surface: 0 }], ["button", "Close", { y: 450, surface: 0 }]], [{ role: "sheet", title: "All products" }]),
};
const ON = [
  { in: "home", node: "Upload media", action: "tap", go: "picked" },
  { in: "home", node: "See All", action: "tap", go: "sheet" },
];
const ADAPTER = { platform: "react-native", appDir: ".", capabilities: { explorer: "device", abortsWrites: true }, routeFiles: () => [] };

async function explore() {
  const driver = createFakeDriver({ states: STATES, routes: { "/": "home" }, on: ON, clock: fakeClock() });
  const phone = { calls: [], async terminate(app) {
    this.calls.push(`terminate ${app}`);
    return { ok: true };
  } };
  const lines = [];
  const explored = await exploreDevice({
    driver,
    root: "/nowhere",
    adapter: ADAPTER,
    settings: {},
    routes: ["/"],
    clock: driver.clock,
    log: (line) => lines.push(line),
    device: phone,
    appId: "com.example.prototype",
    deviceKind: "phone",
    covered: async (seen) => ((seen.nodes ?? []).some((node) => node.label === PICKER) ? { why: "the picture does not show 3 of the 3 lines the app's tree draws", hidden: [], prompt: null } : null),
  });
  return { explored, driver, phone, lines };
}

test("the explorer never keeps a press that opens a surface outside the app, starts the app again, and goes on", async () => {
  const { explored, phone, lines } = await explore();
  const ids = explored.flows.flatMap((flow) => flow.screens).map((one) => one.id);
  assert.ok(!ids.some((id) => /upload/.test(id)), `no state for the picker press: ${ids.join(", ")}`);
  assert.ok(ids.some((id) => /all-products/.test(id)), "the press after it is explored as before");
  assert.deepEqual(explored.outside, [{ route: "/", steps: [{ click: "Upload media", role: "button" }], label: "Upload media" }]);
  assert.ok(phone.calls.includes("terminate com.example.prototype"), "the app is stopped, which takes the picker with it");
  assert.ok(lines.some((line) => /skip Upload media: it opens a surface outside the app/.test(line)), lines.join("\n"));
});

test("explored frames are the phone's, and the page is named, not the address", async () => {
  const { explored } = await explore();
  const screens = explored.flows.flatMap((flow) => flow.screens);
  assert.ok(screens.every((one) => one.device === "phone"));
  const root = screens.find((one) => one.stateKind === "page");
  assert.equal(root.label, "Home");
  assert.ok(explored.flows.every((flow) => flow.title !== "/"));
});

/* ------------------------------------------------------------------ the capture */

const FLOWS = `export const MAIN = { title: "Prototype", flows: [{ id: "pages", title: "Pages", note: "Pages", edges: [], screens: [
  { id: "home", label: "Home", route: "/", device: "phone", expect: ["Recent Products"] },
  { id: "media", label: "Media", route: "/media", device: "phone" },
  { id: "more", label: "More", route: "/more", device: "phone" },
] }] };\n`;

function project() {
  const root = mkdtempSync(path.join(tmpdir(), "outside-surface-"));
  made.push(root);
  const put = (file, text) => {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), text);
  };
  put("package.json", JSON.stringify({ name: "prototype", private: true, dependencies: { expo: "56.0.0", "expo-router": "6.0.0", "react-native": "0.85.0" } }));
  put("design-canvas/settings.json", JSON.stringify({ simulator: { driver: "rn-probe", bundleId: "com.example.prototype", settle: 0 } }));
  put("design-canvas/project/flows.ts", FLOWS);
  return { root, canvasDir: path.join(root, "design-canvas") };
}
function fakePhone() {
  let tag = 0;
  return {
    platform: "ios",
    label: "the iOS Simulator",
    calls: [],
    async ready() {
      return { ok: true, device: { id: "PHONE-1", name: "iPhone Duo", booted: true } };
    },
    async scale() {
      return { ok: true, scale: 3 };
    },
    async terminate(app) {
      this.calls.push(`terminate ${app}`);
      return { ok: true };
    },
    async screenshot(file) {
      const head = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 30, 0, 0, 0, 60]);
      writeFileSync(file, Buffer.concat([head, Buffer.from(`shot-${Math.floor(tag++ / 2)}`)]));
      return { ok: true, file, w: 30, h: 60 };
    },
  };
}

async function capture({ coveredTimes }) {
  const app = project();
  const routes = { "/": "home", "/media": "media", "/more": "more" };
  const driver = createFakeDriver({
    states: { home: HOME, media: tree("/media", [["text", "Media"]]), more: tree("/more", [["text", "More"]]) },
    routes,
    clock: fakeClock(),
  });
  const phone = fakePhone();
  const checked = [];
  /* The picker is over the frame the first `coveredTimes` checks of "media". */
  let mediaChecks = 0;
  const result = await captureDevice({
    root: app.root,
    canvasDir: app.canvasDir,
    slug: "main",
    device: phone,
    driver,
    clock: fakeClock(),
    log: () => {},
    platform: "react-native",
    writePictures: async (from, to, small) => {
      writeFileSync(to, readFileSync(from));
      writeFileSync(small, readFileSync(from));
    },
    screenCheck: async (png, seen, claims) => {
      checked.push({ route: seen.route, claims });
      if (seen.route === "/media" && mediaChecks++ < coveredTimes) return { why: "the picture does not show 1 of the 1 lines the app's tree draws: a surface outside the app (a system sheet, picker or alert) covers it", hidden: ["Media"], prompt: null };
      return null;
    },
  });
  return { result, driver, phone, checked };
}

test("a covered frame is taken once more from an app started again, and the frames after it start fresh", async () => {
  const { result, driver, phone, checked } = await capture({ coveredTimes: 1 });
  assert.deepEqual(result.failures, []);
  assert.deepEqual(result.written, ["home", "media", "more"]);
  assert.ok(phone.calls.includes("terminate com.example.prototype"));
  const opens = driver.calls.filter((one) => one.op === "open").map((one) => [one.address, one.fresh]);
  assert.deepEqual(opens, [["/", true], ["/media", false], ["/media", true], ["/more", false]]);
  assert.deepEqual(checked[0].claims, ["Recent Products"], "the claims the tree holds go to the picture check");
  assert.ok(result.notes.some((one) => /media: .*covers it; the app was started again and the frame taken once more/.test(one)));
});

test("a frame covered twice fails by name and keeps its previous picture; it is never written as good", async () => {
  const { result } = await capture({ coveredTimes: 2 });
  assert.deepEqual(result.written, ["home", "more"]);
  assert.match(result.failures.join("\n"), /media: the picture does not show 1 of the 1 lines the app's tree draws: a surface outside the app .* covers it, so the previous picture was kept/);
});
