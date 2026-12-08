/**
 * The device explorer's `--skip` names, its controls that save data, and its reading of a picture the app's own views cover, as a
 * React Native iOS session met them: "More actions" skipped every row's menu, a bottom sheet's opaque footer was taken for a
 * surface outside the app, and presses on favorites, "Don't remind me again", Generate and Submit for Review changed what later
 * frames showed. No simulator: fake drivers, a scripted phone and recorded words.
 */
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { createFakeDriver, fakeClock } from "../drivers/fake.mjs";
import { closingLines, exploreDevice, foreignLines, pictureCheck, savesData, skipMatches, skipRules } from "../explore-device.mjs";

const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
const scratch = () => {
  const dir = mkdtempSync(path.join(tmpdir(), "explore-r26-"));
  made.push(dir);
  return dir;
};

const TAPPED = new Set(["button", "link", "tab", "switch", "cell"]);
function tree(route, surfaces, nodes) {
  return {
    route,
    surfaces,
    nodes: nodes.map(([role, label, { tag = null, surface = null, paint, y, h = 40 } = {}], at) => ({
      id: `n${at}`,
      tag,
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
      ...(paint ? { paint } : {}),
    })),
  };
}
const ADAPTER = { platform: "react-native", appDir: ".", capabilities: { explorer: "device", abortsWrites: true }, routeFiles: () => [] };
const explore = (driver, options = {}) =>
  exploreDevice({ driver, root: "/nowhere", adapter: ADAPTER, settings: {}, routes: ["/studio"], clock: driver.clock, log: () => undefined, ...options });
const pressed = (driver) => driver.calls.filter((one) => one.op === "act" && one.node).map((one) => one.node.label);

/* ------------------------------------------------------------------ --skip */

test("--skip names match a control's whole name, case and spacing aside; a trailing * keeps the prefix form", () => {
  const [exact, prefix, first] = skipRules(["More  Actions", "Add Walnut*", "first:More actions*"]);
  assert.equal(skipMatches(exact, "More actions"), true);
  assert.equal(skipMatches(exact, " more ACTIONS "), true);
  assert.equal(skipMatches(exact, "More actions for Sofia"), false, "a whole name, never a prefix");
  assert.equal(skipMatches(prefix, "Add Walnut Tabletop to Favorites"), true);
  assert.equal(skipMatches(prefix, "Add Linen Cushion to Favorites"), false);
  assert.deepEqual(first, { text: "more actions", prefix: true, first: true });
  assert.equal(skipMatches(skipRules(["Don't remind"])[0], "Don’t remind"), true, "a curly apostrophe reads as a straight one");
  assert.deepEqual(skipRules(["", "  ", "*", "Remove "]), [{ text: "remove", prefix: false, first: false }]);
});

/** A model list: each row has its own menu button, every menu the same sheet with the row's name. */
function modelsApp() {
  const names = ["Sofia", "Maeve", "James"];
  const page = tree("/studio", [], [["heading", "Choose a Model"], ...names.flatMap((one) => [["text", one], ["button", `More actions for ${one}`]]), ["button", "More actions"]]);
  const menu = (one) => tree("/studio", [{ role: "actionsheet", title: `${one} options` }], [["text", `${one} options`, { surface: 0 }], ["button", "Rename", { surface: 0 }]]);
  const studio = tree("/studio", [{ role: "actionsheet", title: "Studio options" }], [["text", "Studio options", { surface: 0 }], ["button", "Help", { surface: 0 }]]);
  return createFakeDriver({
    states: { page, studio, ...Object.fromEntries(names.map((one) => [one, menu(one)])) },
    routes: { "/studio": "page" },
    on: [...names.map((one) => ({ in: "page", node: `More actions for ${one}`, action: "tap", go: one })), { in: "page", node: "More actions", action: "tap", go: "studio" }],
    clock: fakeClock(),
  });
}

test("explorer: --skip \"More actions\" skips only the control named exactly that, never each row's \"More actions for ...\"", async () => {
  const driver = modelsApp();
  const explored = await explore(driver, { skip: ["More actions"] });
  const done = pressed(driver);
  for (const one of ["More actions for Sofia", "More actions for Maeve", "More actions for James"]) assert.ok(done.includes(one), `${one} is pressed (${done.join(", ")})`);
  assert.ok(!done.includes("More actions"));
  assert.deepEqual(explored.skipped.map((one) => one.label), ["More actions"]);
});

test("explorer: --skip \"More actions*\" skips every name that starts with it", async () => {
  const driver = modelsApp();
  const explored = await explore(driver, { skip: ["More actions*"] });
  assert.ok(!pressed(driver).some((one) => one.startsWith("More actions")), pressed(driver).join(", "));
  assert.equal(explored.skipped.length, 4);
});

test("explorer: --skip \"first:More actions*\" presses the first control it matches and skips the others", async () => {
  const driver = modelsApp();
  const explored = await explore(driver, { skip: ["first:More actions*"] });
  const done = pressed(driver).filter((one) => one.startsWith("More actions"));
  assert.deepEqual([...new Set(done)], ["More actions for Sofia"]);
  assert.deepEqual(explored.skipped.map((one) => one.label), ["More actions for Maeve", "More actions for James", "More actions"]);
  assert.ok(explored.flows.flatMap((flow) => flow.screens).some((one) => one.surface === "Sofia options"), "the first menu is on the canvas");
});

/* ------------------------------------------------------------------ controls that save */

test("savesData: a remembered choice, a submission, a favorite; a Delete only inside a confirmation", () => {
  const node = (label, more = {}) => ({ role: "button", label, tag: null, surface: null, ...more });
  for (const label of ["Don't remind me again", "Don’t show this again", "Remind me later", "Generate · 1 credit", "Submit for Review", "Choose an image first Submit for Review", "Publish", "Send invoice", "Regenerate", "Add Walnut Tabletop to Favorites", "Remove from favorites", "Favorite", "Star", "Mark as favorite"])
    assert.ok(savesData(node(label)), `${label} saves`);
  for (const label of ["Favorites", "Generated images", "Save", "Done", "Remove draft", "Delete item", "Starting soon", "More actions for Sofia", "Sent", "Posts"]) assert.equal(savesData(node(label)), null, `${label} does not`);
  assert.equal(savesData(node("Heart", { tag: "favorite-toggle" })), "it marks a favorite", "a test id that names a favorite");
  const confirm = { surfaces: [{ role: "alert", title: "Delete this model?" }] };
  assert.equal(savesData(node("Delete", { surface: 0 }), confirm), "it confirms a deletion");
  assert.equal(savesData(node("Delete", { surface: 0 }), { surfaces: [{ role: "sheet", title: "Model" }] }), null, "a Delete on a sheet usually only asks");
});

/** A background picker: a favorite per row, a reminder sheet behind Generate, a submit; the page's own doors beside them. */
function backgroundsApp() {
  const page = tree("/studio", [], [
    ["heading", "Lifestyle Image"],
    ["text", "Walnut Tabletop"],
    ["button", "Add Walnut Tabletop to Favorites"],
    ["button", "Generate · 1 credit"],
    ["button", "Submit for Review"],
    ["button", "Tips"],
    ["button", "Delete background"],
  ]);
  const tips = tree("/studio", [{ role: "sheet", title: "Before you generate" }], [["text", "Before you generate", { surface: 0 }], ["button", "Don't remind me again", { surface: 0 }], ["button", "Continue", { surface: 0 }]]);
  const confirm = tree("/studio", [{ role: "alert", title: "Delete this background?" }], [["text", "Delete this background?", { surface: 0 }], ["button", "Delete", { surface: 0 }], ["button", "Cancel", { surface: 0 }]]);
  return createFakeDriver({
    states: { page, tips, confirm, favored: page, generating: page, submitted: page, deleted: page },
    routes: { "/studio": "page" },
    on: [
      { in: "page", node: "Tips", action: "tap", go: "tips" },
      { in: "page", node: "Delete background", action: "tap", go: "confirm" },
      { in: "confirm", node: "Cancel", action: "tap", go: "page" },
    ],
    clock: fakeClock(),
  });
}

test("explorer: controls whose press saves data are never pressed and are named as such in the closing lines", async () => {
  const driver = backgroundsApp();
  const explored = await explore(driver);
  const done = pressed(driver);
  for (const one of ["Add Walnut Tabletop to Favorites", "Generate · 1 credit", "Submit for Review", "Don't remind me again", "Delete"]) assert.ok(!done.includes(one), `${one} is not pressed (${done.join(", ")})`);
  assert.ok(done.includes("Tips") && done.includes("Delete background") && done.includes("Continue"), "the other doors are pressed, the one asking for a deletion among them");
  const surfaces = explored.flows.flatMap((flow) => flow.screens).map((one) => one.surface).filter(Boolean);
  assert.ok(surfaces.includes("Delete this background?"), surfaces.join(", "));
  const lines = closingLines(explored, { file: "design-canvas/generated/studio.json" }).join("\n");
  assert.match(lines, /not pressed: 5 control\(s\) save data when pressed/);
  assert.match(lines, /Add Walnut Tabletop to Favorites on \/studio: saves data \(it marks a favorite\)/);
  assert.match(lines, /Don't remind me again on \/studio \(after click "Tips"\): saves data \(a choice the app remembers\)/);
  assert.match(lines, /Delete on \/studio \(after click "Delete background"\): saves data \(it confirms a deletion\)/);
  assert.equal(JSON.stringify(explored).includes("saves data"), false, "the canvas file keeps the web explorer's shape");
});

test("explorer: a press whose effect the app keeps is named when a state shows other data after it", async () => {
  const page = tree("/studio", [], [["heading", "Ring 12"], ["text", "In stock"], ["button", "Mark sold"], ["button", "Details"]]);
  const sold = tree("/studio", [], [["heading", "Ring 12"], ["text", "Sold"], ["button", "Mark sold"], ["button", "Details"]]);
  const details = tree("/studio", [{ role: "sheet", title: "Ring details" }], [["text", "Ring details", { surface: 0 }], ["button", "Close", { surface: 0 }]]);
  const routes = { "/studio": "page" };
  const driver = createFakeDriver({
    states: { page, sold, details },
    routes,
    on: [
      { in: "page", node: "Mark sold", action: "tap", go: "sold" },
      { in: "page", node: "Details", action: "tap", go: "details" },
      { in: "sold", node: "Details", action: "tap", go: "details" },
    ],
    clock: fakeClock(),
  });
  /* The app keeps what the press saved: the page opens sold from then on. */
  const act = driver.act.bind(driver);
  driver.act = async (request) => {
    const answer = await act(request);
    if (request.node?.label === "Mark sold") routes["/studio"] = "sold";
    return answer;
  };
  const explored = await explore(driver);
  assert.deepEqual(explored.dataChanges.map((one) => [one.label, one.presses]), [["Ring 12", ["Mark sold"]]]);
  assert.match(closingLines(explored, { file: "x.json" }).join("\n"), /changed the app's data: 1 state\(s\) showed other data when reached again.*\n {2}Ring 12 on \/studio, after "Mark sold"/);
});

test("closing lines say whether the app's data was put back after the run", () => {
  const explored = { pages: [], flows: [] };
  Object.defineProperty(explored, "dataPutBack", { value: "app data: put back as it was before the run", enumerable: false });
  assert.ok(closingLines(explored, { file: "x.json" }).includes("app data: put back as it was before the run"));
});

/* ------------------------------------------------------------------ the app's own views over its text */

test("foreignLines: lines the tree holds, or the picture before held, are the app's; a picker's own lines are not", () => {
  const page = tree("/studio", [], [["text", "Choose a Model"], ["text", "Custom Model"], ["button", "Cancel"]]);
  const words = (...texts) => texts.map((text) => ({ text, confidence: 0.9 }));
  assert.deepEqual(foreignLines(words("Choose a Model", "Cancel", "9:41"), page), []);
  assert.deepEqual(foreignLines(words("Photos", "Collections", "Cancel", "Recents"), page), ["Photos", "Collections", "Recents"]);
  assert.deepEqual(foreignLines(words("BLACK FRIDAY", "Custom Model"), page, { before: words("BLACK FRIDAY") }), [], "text an image of the app printed before");
});

/**
 * A model sheet whose opaque footer covers most of its rows in the picture: the tree lists five lines, the picture prints only
 * the title and the footer's button. On a phone that shows `system` (a picker's lines) instead, the cover is outside the app.
 */
function coveredSheet({ system = false } = {}) {
  const lines = ["Choose a Model", "Female Models", "Male Models", "Custom Model", "Set age, ethnicity and more"];
  const page = tree("/studio", [], [...lines.map((one) => ["text", one]), ["layer", "", { paint: "opaque", y: 300, h: 400 }], ["button", "New Model", { y: 320 }], ["button", "Male", { y: 380 }]]);
  const male = tree("/studio", [], [["heading", "Male Models"], ["text", "James"], ["text", "Erik"], ["button", "Back to all"]]);
  const clock = fakeClock();
  const driver = createFakeDriver({ states: { page, male }, routes: { "/studio": "page" }, on: [{ in: "page", node: "Male", action: "tap", go: "male" }], clock });
  const phone = { platform: "ios", terminated: 0 };
  phone.scale = async () => ({ ok: true, scale: 3 });
  phone.terminate = async () => {
    phone.terminated += 1;
    return { ok: true };
  };
  phone.screenshot = async (file) => {
    const now = await driver.tree();
    writeFileSync(file, now?.nodes?.[0]?.label ?? "none");
    return { ok: true, file, w: 1206, h: 2622 };
  };
  const reader = async (files) => {
    const pictures = new Map();
    for (const file of files) {
      const first = readFileSync(file, "utf8");
      const texts = first === "Choose a Model" ? (system ? ["Photos", "Collections", "Recents", "Cancel"] : ["Choose a Model", "New Model"]) : ["Male Models", "James", "Erik", "Back to all"];
      pictures.set(file, { width: 1206, height: 2622, words: texts.map((text) => ({ text, confidence: 0.9 })) });
    }
    return { ok: true, pictures };
  };
  return { driver, phone, covered: pictureCheck(phone, scratch(), { reader, clock }) };
}

test("explorer: text the app's own sheet covers is never a surface outside the app; the walk goes on", async () => {
  const { driver, phone, covered } = coveredSheet();
  const notes = [];
  const explored = await explore(driver, { device: phone, appId: "com.example.studio", covered, log: (line) => notes.push(line) });
  assert.equal(explored.stopped, undefined, notes.join("\n"));
  assert.deepEqual(explored.outside ?? [], []);
  assert.ok(explored.flows.flatMap((flow) => flow.screens).length >= 2, "the page and what Male opens");
  assert.equal(phone.terminated, 0, "the app is never stopped for it");
  assert.ok(notes.some((one) => /the app's own views cover them, not a surface outside the app; the walk goes on/.test(one)), notes.join("\n"));
});

test("explorer: a picture that prints a system picker's own lines over the app is still a surface outside it", async () => {
  const { driver, phone, covered } = coveredSheet({ system: true });
  const explored = await explore(driver, { device: phone, appId: "com.example.studio", covered });
  assert.match(explored.stopped ?? "", /a surface outside the app stays over it/);
});
