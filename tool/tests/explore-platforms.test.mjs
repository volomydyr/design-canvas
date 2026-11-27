/**
 * Explorations on every platform: the question map and the option check read what the project's platform can do from its adapter
 * (tool/platforms/index.mjs), and a project with no adapter file keeps today's behavior.
 *
 *   node --test tool/tests/explore-platforms.test.mjs
 *
 * What these tests prove:
 *   - Whether an option is drawn inside the real screen follows the adapter's `capabilities.slot`; a boolean `native` still means
 *     today's (no slot on a phone). A phone app whose adapter can slot is no longer refused "only by hand", and its slot is
 *     checked like a web one; a phone app without that capability is refused as today, in its own platform's words.
 *   - A phone app's question may be a tablet question once the project's settings name a tablet (`simulator` or `emulator`
 *     `devices.tablet`); its frames are filed under the tablet, at the device's own size. Without a tablet named, it is refused
 *     as today, with the fix.
 *   - Option files, their ids and the registry come from the adapter's `option` (pattern, idOf, registry); the default is
 *     today's `<n>-<name>.tsx` and today's `generated/explore.tsx`, byte for byte.
 *   - The map's `at` (a DOM slot's selector) is checked: `css=<selector>`, only beside a slot, required where the stack's slot is
 *     the DOM, refused where the slot is written in the app's files; read from the capture's DOM, it matches exactly one element
 *     on today's surface and none on the canvas's other frames.
 *   - The option check calls the adapter's `lintOption`, and reads options with TypeScript only for a `.tsx` stack.
 */
import assert from "node:assert/strict";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

import { atProblems, domSlots, mapProblems, mapText, optionFiles, roundFrames, slotProblems, slottedIn, writeOptionRegistry } from "../explore-map.mjs";
import { lintCanvas, NO_TYPESCRIPT, questionOfFile } from "../option-lint.mjs";
import { adapterFor, defaultsFor } from "../platforms/index.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DETECT = path.join(HERE, "fixtures", "detect");
const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
const scratch = (prefix = "explore-platforms-") => {
  const root = mkdtempSync(path.join(tmpdir(), prefix));
  made.push(root);
  return root;
};
const write = (root, file, text) => {
  mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  writeFileSync(path.join(root, file), text);
};
/** A detection fixture copied out, so its canvas folder and settings can be written. */
function fixture(name, settings) {
  const root = scratch(`explore-platforms-${name}-`);
  cpSync(path.join(DETECT, name), root, { recursive: true });
  mkdirSync(path.join(root, "design-canvas", "project"), { recursive: true });
  if (settings) write(root, "design-canvas/settings.json", JSON.stringify(settings));
  return root;
}
const rnProject = (settings) => {
  const root = scratch("explore-platforms-rn-");
  write(root, "package.json", JSON.stringify({ name: "shop", private: true, dependencies: { "react-native": "0.85.0", "expo-router": "56.0.0" } }));
  write(root, "app/settings.tsx", "export default function Settings() {\n  return <Row title=\"Alerts\" />;\n}\n");
  mkdirSync(path.join(root, "design-canvas", "project"), { recursive: true });
  if (settings) write(root, "design-canvas/settings.json", JSON.stringify(settings));
  return root;
};
const nextProject = () => {
  const root = scratch("explore-platforms-next-");
  write(root, "package.json", JSON.stringify({ name: "web", private: true, dependencies: { next: "16.0.0" } }));
  write(root, "app/page.tsx", "export default function Page() {\n  return <main className=\"hero\">Hi</main>;\n}\n");
  mkdirSync(path.join(root, "design-canvas", "project"), { recursive: true });
  return root;
};
const plainProject = () => fixture("plain");
/** A plain HTML app's adapter, read through adapterFor from an adapter file that only exists here. */
const plainAdapterOf = async (root) => {
  const dir = scratch("explore-platforms-adapters-");
  write(dir, "web-plain.mjs", "export const option = { ext: \".js\" };\n");
  return adapterFor(root, { dir });
};

const question = (extra = {}) => ({
  id: "alerts",
  surface: "The Alert Settings",
  title: "How Are Alerts Chosen?",
  note: "Today every alert is one long list of switches",
  asked: "group the alerts so the list reads quickly",
  options: 2,
  plan: [{ answers: "Alerts grouped by topic" }, { answers: "One switch per channel" }],
  reuse: [],
  states: [{ id: "default", label: "Alerts Listed", new: true }],
  cases: [],
  ...extra,
});
const mapOf = (slug, ...questions) => ({ canvas: slug, title: "Settings", note: "How alerts are chosen", questions });
const options = (questionId) => [
  { question: questionId, id: "1-grouped", file: `design-canvas/project/explore/shop/${questionId}/1-grouped.tsx`, states: ["default"], fields: { label: "Grouped", note: "By topic" } },
  { question: questionId, id: "2-channels", file: `design-canvas/project/explore/shop/${questionId}/2-channels.tsx`, states: ["default"], fields: { label: "Channels", note: "By channel" } },
];
const framesOf = ({ explorations, reference }) => [...explorations.flatMap((one) => one.screens), ...reference.screens];
/** An adapter record as `adapterFor` returns it, for the platform of `root`, with some fields replaced. */
const adapterOf = async (root, own = {}) => {
  const base = await adapterFor(root, { dir: scratch("explore-platforms-none-") });
  return { ...base, ...own, capabilities: { ...base.capabilities, ...own.capabilities }, option: { ...base.option, ...own.option } };
};

/* ------------------------------------------------------------------ the slot by capability */

test("an option is drawn inside the real screen by the platform's slot capability; a boolean still means today's", () => {
  const one = question({ today: { route: "/settings" }, slot: "app/settings.tsx:2" });
  assert.equal(slottedIn(one), true, "the web, as today");
  assert.equal(slottedIn(one, false), true);
  assert.equal(slottedIn(one, true), false, "a phone app, as today");
  assert.equal(slottedIn(one, { slot: true }), true, "a platform that can slot");
  assert.equal(slottedIn(one, { slot: false }), false, "a platform that cannot");
  assert.equal(slottedIn(one, { capabilities: { slot: true } }), true, "an adapter record");
  assert.equal(slottedIn(one, { capabilities: { slot: false } }), false);
  assert.equal(slottedIn({ ...one, standalone: true }, { slot: true }), false, "a page of its own wins, as today");
  assert.equal(slottedIn({ ...one, slot: undefined }, { slot: true }), false, "no slot named, nothing slotted");
});

test("a phone app's question inside its real screen is refused only when its platform cannot slot, and then its slot is checked", async () => {
  const root = rnProject();
  const inside = (slot) => mapOf("shop", question({ today: { route: "/settings" }, slot }));
  const today = mapProblems(inside("app/settings.tsx:2"), { root, slug: "shop" }).join("\n");
  assert.match(today, /an option is built inside a React Native screen only by hand for now: ask the reviewer whether its options may have a screen of their own \("standalone": true\)/, "today's refusal, word for word");

  const canSlot = await adapterOf(root, { capabilities: { slot: true } });
  const lifted = mapProblems(inside("app/settings.tsx:2"), { root, slug: "shop", adapter: canSlot }).join("\n");
  assert.doesNotMatch(lifted, /only by hand/, "the capability lifts the refusal");
  assert.equal(lifted, "", "and the map is whole");
  const wrong = mapProblems(inside("app/settings.tsx:40"), { root, slug: "shop", adapter: canSlot }).join("\n");
  assert.match(wrong, /"slot" app\/settings\.tsx has 4 lines, not 40/, "the slot is checked as on the web");
  const missing = mapProblems(mapOf("shop", question({ today: { route: "/settings" } })), { root, slug: "shop", adapter: canSlot }).join("\n");
  assert.match(missing, /name the part they redesign as "slot"/, "and required as on the web");

  const ios = fixture("ios-swiftui");
  const iosMap = mapOf("shop", question({ today: { route: "/orders" }, slot: "Shop/ShopApp.swift:1" }));
  assert.match(mapProblems(iosMap, { root: ios, slug: "shop" }).join("\n"), /an option is built inside an iPhone screen only by hand for now/, "in the platform's own words");
  const iosAdapter = await adapterOf(ios, { capabilities: { slot: true } });
  assert.equal(mapProblems(iosMap, { root: ios, slug: "shop", adapter: iosAdapter }).join("\n"), "");
});

test("an adapter file that declares the slot capability is read through adapterFor", async () => {
  const ios = fixture("ios-swiftui");
  const dir = scratch("explore-platforms-adapters-");
  write(dir, "ios.mjs", "export const capabilities = { slot: true };\n");
  const adapter = await adapterFor(ios, { dir });
  assert.equal(adapter.capabilities.slot, true);
  const iosMap = mapOf("shop", question({ today: { route: "/orders" }, slot: "Shop/ShopApp.swift:1" }));
  assert.equal(mapProblems(iosMap, { root: ios, slug: "shop", adapter }).join("\n"), "");
  assert.equal(slottedIn(iosMap.questions[0], adapter), true);
});

test("a phone app's round draws a slotted question inside its real screen when the platform can slot", () => {
  const one = mapOf("shop", question({ today: { route: "/settings", steps: [{ press: "Alerts" }], network: [{ match: "/api/alerts", status: 200, body: [] }] }, slot: "app/settings.tsx:2" }));
  const pageForm = framesOf(roundFrames({ slug: "shop", map: one, built: one.questions, options: options("alerts"), native: true }));
  /* The screen exists today, so its original is photographed beside the options, steps and data included. */
  assert.deepEqual(pageForm.map((frame) => frame.route), ["/design-canvas/explore/shop/alerts/1-grouped?state=default", "/design-canvas/explore/shop/alerts/2-channels?state=default", "/settings"], "a page of their own, then the original");
  const slotted = framesOf(roundFrames({ slug: "shop", map: one, built: one.questions, options: options("alerts"), native: true, capabilities: { slot: true } }));
  assert.deepEqual(slotted.map((frame) => frame.route), ["/settings?explore=shop/alerts/1-grouped&state=default", "/settings?explore=shop/alerts/2-channels&state=default", "/settings"]);
  assert.deepEqual(slotted[0].steps, [{ press: "Alerts" }], "today's steps reach the screen");
  assert.deepEqual(slotted[0].network, [{ match: "/api/alerts", status: 200, body: [] }], "and today's data rules");
  assert.ok(slotted[0].source.includes("app/settings.tsx"), "the slot's file is a source of the frame");
  assert.equal(slotted[0].device, "phone");
});

/* ------------------------------------------------------------------ tablets on phone canvases */

test("a phone app's question is a tablet question once the settings name a tablet", async () => {
  const tabletQuestion = mapOf("shop", question({ device: "tablet", standalone: true, today: { route: "/settings" } }));
  const none = rnProject({ simulator: { linkBase: "exp://127.0.0.1:8081/--" } });
  assert.match(
    mapProblems(tabletQuestion, { root: none, slug: "shop" }).join("\n"),
    /a React Native app is photographed in the iPhone simulator, so its questions are phone questions: take "device" out, or name a tablet in design-canvas\/settings\.json/,
    "today's refusal, with the fix",
  );
  const named = rnProject({ simulator: { linkBase: "exp://127.0.0.1:8081/--", devices: { phone: "AAAA-1111", tablet: "BBBB-2222" } } });
  assert.equal(mapProblems(tabletQuestion, { root: named, slug: "shop" }).join("\n"), "", "a named tablet takes tablet questions");
  assert.match(mapProblems(mapOf("shop", question({ device: "desktop", standalone: true, today: { route: "/settings" } })), { root: named, slug: "shop" }).join("\n"), /take "device" out/, "a desktop question stays refused");

  const android = fixture("android-compose", { emulator: { driver: "uiautomator", devices: { phone: "canvas-phone", tablet: "canvas-tablet" } } });
  assert.equal(mapProblems(tabletQuestion, { root: android, slug: "shop" }).join("\n"), "", "the emulator's tablet counts too");
  const androidNone = fixture("android-compose", { emulator: { driver: "uiautomator" } });
  assert.match(mapProblems(tabletQuestion, { root: androidNone, slug: "shop" }).join("\n"), /an Android app is photographed on the phone, so its questions are phone questions: take "device" out, or name a tablet/);
  /* A setting passed in is read in place of the file. */
  assert.equal(mapProblems(tabletQuestion, { root: androidNone, slug: "shop", settings: { emulator: { devices: { tablet: "canvas-tablet" } } } }).join("\n"), "");
});

test("a phone app's tablet question files its frames under the tablet, at the device's own size", () => {
  const both = mapOf("shop", question({ id: "phone-one", surface: "The Phone List", standalone: true, today: { route: "/a" } }), question({ id: "tablet-one", device: "tablet", standalone: true, today: { route: "/b" } }));
  const frames = framesOf(roundFrames({ slug: "shop", map: both, built: both.questions, options: [...options("phone-one"), ...options("tablet-one")], native: true }));
  const optionFrames = frames.filter((frame) => !frame.id.endsWith("-today"));
  assert.deepEqual(optionFrames.map((frame) => `${frame.id}:${frame.device}`), ["phone-one-1-grouped:phone", "phone-one-2-channels:phone", "tablet-one-1-grouped:tablet", "tablet-one-2-channels:tablet"]);
  /* Each page's original is filed under the same device as its options. */
  assert.deepEqual(frames.filter((frame) => frame.id.endsWith("-today")).map((frame) => `${frame.id}:${frame.device}`).sort(), ["phone-one-today:phone", "tablet-one-today:tablet"]);
  assert.ok(frames.every((frame) => frame.viewport === undefined), "no size guessed: the device gives it");
  const text = mapText(both, { native: true });
  assert.match(text, /On the tablet: every frame of this panel is filed under the Tablet tab, at the tablet's own size/);
  assert.doesNotMatch(text, /On the tablet, at \d+ by \d+/, "no web size printed for a device");
});

/* ------------------------------------------------------------------ option files by the adapter */

const DART = {
  ext: ".dart",
  file: (n, name) => `${n}_${name.replace(/-/g, "_")}.dart`,
  pattern: /^\d+_[a-z0-9_]+\.dart$/,
  idOf: (file) => path.basename(file, ".dart").replace(/_/g, "-"),
};

test("option files and their ids come from the adapter's option record; the default is today's", () => {
  const root = scratch();
  const canvasDir = path.join(root, "design-canvas");
  const folder = path.join(canvasDir, "project", "explore", "shop", "alerts");
  for (const name of ["2_by_channel.dart", "1_grouped.dart", "notes.txt", "1-today.tsx", "inside.tsx"]) write(folder, name, "x\n");
  assert.deepEqual(optionFiles(canvasDir, "shop", "alerts").map((file) => path.basename(file)), ["1-today.tsx"], "today's pattern");
  assert.deepEqual(optionFiles(canvasDir, "shop", "alerts", defaultsFor("web").option).map((file) => path.basename(file)), ["1-today.tsx"], "the default record is today's");
  const dart = optionFiles(canvasDir, "shop", "alerts", DART);
  assert.deepEqual(dart.map((file) => path.basename(file)), ["1_grouped.dart", "2_by_channel.dart"], "in number order");
  assert.deepEqual(dart.map((file) => DART.idOf(file)), ["1-grouped", "2-by-channel"]);
  assert.deepEqual(questionOfFile(canvasDir, path.join(folder, "1_grouped.dart"), DART), { slug: "shop", question: "alerts", shared: false });
  assert.equal(questionOfFile(canvasDir, path.join(folder, "1_grouped.dart")), null, "not an option file of today's kind");
  assert.deepEqual(questionOfFile(canvasDir, path.join(folder, "1-today.tsx")), { slug: "shop", question: "alerts", shared: false });
  assert.deepEqual(questionOfFile(canvasDir, path.join(folder, "inside.dart"), DART), { slug: "shop", question: "alerts", shared: true }, "the shared page takes the stack's extension");
});

test("the option registry is the adapter's when it writes one, none when it bundles them, and today's byte for byte by default", () => {
  const root = scratch();
  const canvasDir = path.join(root, "design-canvas");
  write(canvasDir, "project/explore/shop/map.json", JSON.stringify(mapOf("shop", question())));
  write(canvasDir, "project/explore/shop/alerts/1-grouped.tsx", "x\n");
  write(canvasDir, "project/explore/shop/alerts/1_grouped.dart", "x\n");
  assert.equal(writeOptionRegistry(canvasDir), true);
  const today = readFileSync(path.join(canvasDir, "generated", "explore.tsx"), "utf8");
  assert.match(today, /import \* as o1 from "\.\.\/project\/explore\/shop\/alerts\/1-grouped";/);
  rmSync(path.join(canvasDir, "generated"), { recursive: true });
  assert.equal(writeOptionRegistry(canvasDir, { option: defaultsFor("web").option }), true);
  assert.equal(readFileSync(path.join(canvasDir, "generated", "explore.tsx"), "utf8"), today, "the default record writes today's registry");
  assert.equal(writeOptionRegistry(canvasDir, { option: defaultsFor("web").option }), false, "written only when it changes, as today");

  rmSync(path.join(canvasDir, "generated"), { recursive: true });
  const seen = [];
  const registry = (list, ctx) => {
    seen.push({ list, ctx });
    return { file: "generated/explore.dart", text: list.map((one) => `${one.key} ${path.basename(one.file)}`).join("\n") };
  };
  assert.equal(writeOptionRegistry(canvasDir, { option: { ...DART, registry } }), true);
  assert.equal(readFileSync(path.join(canvasDir, "generated", "explore.dart"), "utf8"), "shop/alerts/1-grouped 1_grouped.dart");
  assert.deepEqual(seen[0].list.map(({ slug, question: q, id }) => ({ slug, question: q, id })), [{ slug: "shop", question: "alerts", id: "1-grouped" }]);
  assert.equal(seen[0].ctx.canvasDir, canvasDir);
  assert.ok(!existsSync(path.join(canvasDir, "generated", "explore.tsx")), "no React registry beside it");
  assert.equal(writeOptionRegistry(canvasDir, { option: { ...DART, registry } }), false, "written only when it changes");

  rmSync(path.join(canvasDir, "generated"), { recursive: true });
  assert.equal(writeOptionRegistry(canvasDir, { option: { ...DART, registry: () => null } }), false, "options bundled elsewhere: no registry");
  assert.ok(!existsSync(path.join(canvasDir, "generated")), "nothing written");
});

/* ------------------------------------------------------------------ the map's `at` */

test("the map's at is a css= selector beside a slot, required where the slot is the DOM, refused where it is in the app's files", async () => {
  const plain = plainProject();
  const plainAdapter = await plainAdapterOf(plain);
  assert.equal(plainAdapter.stack.slot, "dom");
  assert.ok(plainAdapter.file, "the stack's slot form is read only from an adapter file");
  const slotted = (extra) => mapOf("shop", question({ today: { route: "/" }, slot: "src/app.html:1", ...extra }));
  const say = (map, root = plain, adapter = plainAdapter) => mapProblems(map, { root, slug: "shop", adapter }).join("\n");
  assert.equal(say(slotted({ at: "css=.hero" })), "", "a DOM slot with its selector");
  assert.match(say(slotted({})), /"at" is required: this app has no component at the slot's element, so the options take the place of the element "at" names on the running page \("at": "css=<selector>"\)/);
  assert.match(say(slotted({ at: ".hero" })), /"at" is "css=<selector>"/, "the css= prefix");
  assert.match(say(slotted({ at: "css=" })), /"at" is "css=<selector>"/, "a selector after it");
  assert.match(say(slotted({ at: 3 })), /"at" is "css=<selector>"/);
  assert.match(say(mapOf("shop", question({ today: { route: "/" }, standalone: true, at: "css=.hero" }))), /"at" goes beside "slot", on a question whose options are drawn inside the real screen/, "no slot, no at");
  assert.match(say(mapOf("shop", question({ today: null, at: "css=.hero" }))), /"at" goes beside "slot"/);

  const next = nextProject();
  const withoutFile = await adapterOf(plain);
  assert.equal(say(slotted({}), plain, withoutFile), "", "no adapter file: today's path, which asks for no at");
  assert.match(say(slotted({ at: "css=.hero" }), plain, withoutFile), /take "at" out/);
  const nextMap = mapOf("web", question({ today: { route: "/" }, slot: "app/page.tsx:2", at: "css=.hero" }));
  assert.match(mapProblems(nextMap, { root: next, slug: "web" }).join("\n"), /"at" is read only where the slot is on the running page: this app's options are drawn through the slot lines in its own file \(CanvasSlot\), so take "at" out/);
  const { at: _unused, ...withoutAt } = nextMap.questions[0];
  void _unused;
  assert.equal(mapProblems(mapOf("web", withoutAt), { root: next, slug: "web" }).join("\n"), "", "today's map, unchanged");
});

test("a DOM-slotted question asks for no slot lines in the app's file; a slot of another language is found by its name", () => {
  const plain = plainProject();
  const question1 = question({ today: { route: "/" }, slot: "src/app.html:1", at: "css=.hero" });
  assert.deepEqual(slotProblems({ root: plain, slug: "shop", questions: [question1], kind: "dom" }), [], "the runtime places it: nothing to write");

  const ios = fixture("ios-swiftui");
  const swift = question({ today: { route: "/orders" }, slot: "Shop/ShopApp.swift:1" });
  const told = slotProblems({ root: ios, slug: "shop", questions: [swift], kind: "swift" }).join("\n");
  assert.match(told, /alerts: its options are drawn inside Shop\/ShopApp\.swift, at line 1, and the slot is not there yet: wrap the element on that line in the canvas's slot named "shop\/alerts"/);
  assert.doesNotMatch(told, /CanvasSlot name=/, "no JSX lines for a Swift file");
  const text = readFileSync(path.join(ios, "Shop/ShopApp.swift"), "utf8");
  write(ios, "Shop/ShopApp.swift", `${text}\nCanvasSlot("shop/alerts") { EmptyView() } // design-canvas:local\n`);
  assert.deepEqual(slotProblems({ root: ios, slug: "shop", questions: [swift], kind: "swift" }), [], "placed once its name is in the file");

  const next = nextProject();
  const jsx = question({ today: { route: "/" }, slot: "app/page.tsx:2" });
  assert.deepEqual(slotProblems({ root: next, slug: "web", questions: [jsx] }), slotProblems({ root: next, slug: "web", questions: [jsx], kind: "jsx" }), "today's JSX lines by default");
});

test("at, read from the capture's DOM, matches exactly one element on today's surface and none on the canvas's other frames", () => {
  const map = mapOf(
    "shop",
    question({ today: { route: "/#/budget", steps: [{ press: "Budget" }, { waitText: "Spent" }] }, slot: "src/app.html:1", at: "css=.hero" }),
    question({ id: "jsx-like", surface: "The Other", today: { route: "/" }, slot: "src/app.html:1" }),
  );
  assert.deepEqual(domSlots("shop", map), [{ question: "alerts", name: "shop/alerts", at: "css=.hero" }], "only the questions with a selector");
  const frames = [
    { id: "budget", route: "/#/budget", steps: [{ press: "Budget" }, { waitText: "Spent" }] },
    { id: "history", route: "/#/budget", steps: [{ press: "History" }] },
    { id: "alerts-1-grouped", route: "/#/budget?explore=shop/alerts/1-grouped&state=default", steps: [{ press: "Budget" }] },
    { id: "alerts-2-channels", route: "/#/budget?explore=shop/alerts/2-channels&state=default", steps: [{ press: "Budget" }] },
    { id: "settings", route: "/#/settings" },
  ];
  const good = { budget: { "css=.hero": 1 }, history: { "css=.hero": 0 }, "alerts-1-grouped": { "css=.hero": 1 }, "alerts-2-channels": { "css=.hero": 1 }, settings: { "css=.hero": 0 } };
  assert.deepEqual(atProblems({ slug: "shop", map, frames, found: good }), []);
  const loose = { ...good, history: { "css=.hero": 1 }, "alerts-2-channels": { "css=.hero": 2 } };
  assert.deepEqual(atProblems({ slug: "shop", map, frames, found: loose }), [
    `alerts: "at" css=.hero matches 1 element(s) on history, a frame of another page: a loose selector puts the option there too, so make it match only on today's surface`,
    `alerts: "at" css=.hero matches 2 element(s) on alerts-2-channels (today's surface): it must match exactly one, the element the options take the place of`,
  ]);
  assert.deepEqual(atProblems({ slug: "shop", map, frames, found: { budget: { "css=.hero": 0 } } }), [
    `alerts: "at" css=.hero matches 0 element(s) on budget (today's surface): it must match exactly one, the element the options take the place of`,
  ], "a frame not read is not judged");
});

/* ------------------------------------------------------------------ the option check */

test("the option check calls the adapter's lintOption, and reads options with TypeScript only for a .tsx stack", async () => {
  const root = fixture("flutter");
  const canvasDir = path.join(root, "design-canvas");
  const map = mapOf("shop", question({ today: null }));
  write(canvasDir, "project/explore/shop/alerts/1_grouped.dart", "// one\n");
  write(canvasDir, "project/explore/shop/alerts/2_by_channel.dart", "// two\n");
  const calls = [];
  const lint = (file, ctx) => {
    calls.push({ file: path.basename(file), ctx });
    return file.endsWith("2_by_channel.dart") ? [`${path.basename(file)}:1: a raw ElevatedButton`] : { problems: [], newCopy: ["Grouped"], states: ["default"], fields: { label: "Grouped", note: "By topic" } };
  };
  const adapter = await adapterOf(root, { option: DART, lintOption: lint });
  const result = lintCanvas({ root, canvasDir, slug: "shop", map, adapter });
  assert.deepEqual(calls.map((one) => one.file), ["1_grouped.dart", "2_by_channel.dart"]);
  const ctx = calls[0].ctx;
  assert.equal(ctx.root, root);
  assert.equal(ctx.question.id, "alerts");
  assert.equal(ctx.text, "// one\n");
  assert.equal(ctx.inScreen, false);
  assert.equal(ctx.shared, false);
  assert.deepEqual(result.problems, ["2_by_channel.dart:1: a raw ElevatedButton"], "no TypeScript asked for: the project has none, and needs none");
  assert.deepEqual(result.options.map((one) => [one.id, one.states, one.fields.label ?? null]), [["1-grouped", ["default"], "Grouped"], ["2-by-channel", [], null]], "ids by the adapter; a bare list of problems leaves the rest empty");

  const noLint = await adapterOf(root, { option: DART });
  assert.match(lintCanvas({ root, canvasDir, slug: "shop", map, adapter: noLint }).problems.join("\n"), /no option check for \.dart options: this project's platform adapter \(flutter\) gives none/);

  const tsx = await adapterOf(root);
  write(canvasDir, "project/explore/shop/alerts/1-grouped.tsx", "export const option = {};\n");
  /* A .tsx stack with no TypeScript anywhere: the machine's npx cache is pointed at an empty folder, and a TypeScript installed
     beside this node would still be found, so that case is left out. */
  /* The skill's own TypeScript (one of its dependencies), when installed, reads it: the option's own problems, never NO_TYPESCRIPT. */
  if (existsSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "node_modules", "typescript", "package.json"))) {
    const problems = lintCanvas({ root, canvasDir, slug: "shop", map, adapter: tsx }).problems;
    assert.ok(!problems.includes(NO_TYPESCRIPT), "the skill's TypeScript is found");
    assert.ok(problems.some((one) => /1-grouped\.tsx:1: exports no `states` object/.test(one)), "a .tsx stack still reads with TypeScript, as today");
  } else if (!existsSync(path.join(path.dirname(process.execPath), "..", "lib", "node_modules", "typescript"))) {
    const cacheBefore = process.env.npm_config_cache;
    process.env.npm_config_cache = mkdtempSync(path.join(tmpdir(), "explore-platforms-npm-"));
    made.push(process.env.npm_config_cache);
    try {
      assert.deepEqual(lintCanvas({ root, canvasDir, slug: "shop", map, adapter: tsx }).problems, [NO_TYPESCRIPT], "a .tsx stack still reads with TypeScript, as today");
      assert.deepEqual(lintCanvas({ root, canvasDir, slug: "shop", map }).problems, [NO_TYPESCRIPT], "and with no adapter given");
    } finally {
      if (cacheBefore === undefined) delete process.env.npm_config_cache;
      else process.env.npm_config_cache = cacheBefore;
    }
  }
});
