/**
 * The Design System on a phone or tablet: the plan system-generate.mjs writes for a native app (its registry from the platform's
 * adapter, the columns each phone can draw, Dark and Large text on iPhone with Pressed left out) and for an app whose parts are
 * cut from its screens; the capture through the app driver (tool/system-capture-device.mjs: the specimen opened at its address,
 * the cells read from the tree, one pair of shots per scroll, cropped, the same manifest as the browser's); the one line that
 * sends system-capture.mjs there; and the Cleanup items read from pictures, marked lower confidence. A fake driver and a fake
 * device stand in for the phone: no simulator, no browser.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { auditItems } from "../cleanup.mjs";
import { jobOf } from "../components.mjs";
import { decodePng, encodePng, isPictureLook, lookString, pictureLook, cropImage } from "../device-look.mjs";
import { createFakeDriver } from "../drivers/fake.mjs";
import { captureSystemOnDevice, dispatch, onDevice } from "../system-capture-device.mjs";
import { deviceStatesOf, generateSystem, setsFor, specimenOf, systemPlan } from "../system-generate.mjs";

const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
const tempRoot = (name) => {
  const root = mkdtempSync(path.join(tmpdir(), `system-device-${name}-`));
  made.push(root);
  mkdirSync(path.join(root, "design-canvas", "generated"), { recursive: true });
  return root;
};

/* ------------------------------------------------------------------ the plan */

test("which specimen a project draws its parts with: today's for Next and for a phone app with no adapter, the adapter's otherwise", () => {
  assert.equal(specimenOf(null), "next-route");
  assert.equal(specimenOf({ platform: "web", file: null, stack: { kind: "next", specimen: "next-route" } }), "next-route");
  assert.equal(specimenOf({ platform: "web", file: "web-vue.mjs", stack: { kind: "vue", specimen: "page-slot" } }), "page-slot");
  assert.equal(specimenOf({ platform: "web", file: "web-plain.mjs", stack: { kind: "plain", specimen: "cuts" } }), "cuts");
  assert.equal(specimenOf({ platform: "react-native", file: null, capabilities: { specimen: false, system: false } }), "next-route", "React Native keeps today's specimen until its adapter lands");
  assert.equal(specimenOf({ platform: "ios", file: "ios.mjs", capabilities: { specimen: true, system: true } }), "native");
  assert.equal(specimenOf({ platform: "android", file: "android.mjs", capabilities: { specimen: false, system: true } }), "cuts");
});

test("the columns a phone part is drawn in: iPhone adds Dark and Large text and leaves Pressed out with a note; Android presses and focuses", () => {
  const ios = deviceStatesOf("ios", "button", ["struct PrimaryButton: View {\n  var title: String\n  var isLoading = false\n}"], new Set());
  assert.deepEqual(ios.columns, ["default", "disabled", "busy", "dark", "large-text"]);
  assert.equal(ios.busy, "isLoading");
  assert.match(ios.note, /Pressed is left out/);
  assert.deepEqual(deviceStatesOf("ios", "pill or badge", ["struct BadgeView: View {}"], new Set()).columns, ["default", "disabled", "dark", "large-text"]);
  assert.deepEqual(deviceStatesOf("ios", "card", ["struct CardView: View {}"], new Set()), { columns: ["default"], busy: null, note: null }, "a part cut from its screens has its Default only");
  assert.deepEqual(deviceStatesOf("android", "button", ["@Composable fun AppButton(text: String, enabled: Boolean = true, onClick: () -> Unit)"], new Set()), { columns: ["default", "pressed", "disabled"], busy: null, note: null });
  assert.deepEqual(deviceStatesOf("android", "text field", ["@Composable fun AppTextField(value: String, onValueChange: (String) -> Unit)"], new Set()).columns, ["default", "focus"]);
  assert.deepEqual(deviceStatesOf("flutter", "button", ["class AppButton extends StatelessWidget { final VoidCallback? onPressed; }"], new Set()).columns, ["default", "pressed", "disabled", "dark", "large-text"], "Flutter ends with the iPhone's Dark and Large text");
});

const swiftIndex = {
  components: {
    "Sources/PrimaryButton.swift": { exports: ["PrimaryButton"], imports: [], importers: 4 },
    "Sources/CardView.swift": { exports: ["CardView"], imports: [], importers: 2 },
  },
};
const swiftText = {
  "Sources/PrimaryButton.swift": "import SwiftUI\nstruct PrimaryButton: View {\n  var title: String\n  var isLoading = false\n  var body: some View { Text(title) }\n}\n",
  "Sources/CardView.swift": "struct CardView<Content: View>: View { let content: Content }\n",
};
const use = (part, screens) => ({
  part,
  handed: [],
  screens: new Set(screens),
  on: new Map(screens.map((one, at) => [one, [{ x: 20, y: 40 + at * 10, w: 240, h: 88 }]])),
  pictures: new Map(screens.map((one) => [one, { canvas: "main", file: `${one.split("/")[1]}.webp`, frame: { w: 402, h: 874 } }])),
});
const swiftDrawn = [
  { file: "Sources/PrimaryButton.swift", part: "PrimaryButton", local: false, job: "button", label: "Primary Button", screens: 3, use: use("PrimaryButton", ["main/home", "main/cart", "main/pay"]) },
  { file: "Sources/CardView.swift", part: "CardView", local: false, job: "card", label: "Card View", screens: 2, use: use("CardView", ["main/home", "main/cart"]) },
];

test("a native app's sets: a control the phone draws again from its source (no TypeScript export needed), a card cut from its screens", () => {
  const sets = setsFor(swiftIndex, { fileFrom: (file) => file, readFile: (file) => swiftText[file] ?? null, drawn: swiftDrawn, specimen: "native", platform: "ios" });
  const [buttonSet, card] = sets;
  assert.equal(buttonSet.exported, "named");
  assert.equal(buttonSet.importPath, null, "the adapter writes its own import from the set's source");
  assert.deepEqual(buttonSet.columns, ["default", "disabled", "busy", "dark", "large-text"]);
  assert.equal(buttonSet.busy, "isLoading");
  assert.match(buttonSet.note, /Pressed is left out/);
  assert.deepEqual(buttonSet.variants.map((one) => [one.id, one.replay]), [["default", true]], "drawn again: the specimen takes the part's own preview or call site");
  assert.deepEqual(card.columns, ["default"]);
  assert.deepEqual(card.variants.map((one) => [one.id, one.replay]), [["default", false]]);

  const plan = systemPlan(sets, { specimen: "native", registry: "generated/ios/CanvasSpecimens.swift" });
  assert.equal(plan.specimen, "native");
  assert.equal(plan.registry, "generated/ios/CanvasSpecimens.swift");
  assert.match(plan.sets[0].note, /Pressed is left out/);
  assert.equal(plan.sets[1].note, undefined);
  const today = systemPlan(sets);
  assert.deepEqual(Object.keys(today), ["sets"], "today's plan has no new field");
  assert.deepEqual(Object.keys(today.sets[1]), ["id", "name", "group", "source", "columns", "variants"]);
});

test("cuts: every variant is its picture from a screen, with the states the capture takes in place (Disabled only when a screen has one)", () => {
  const index = { components: { "styles/app.css": { exports: [".btn"], imports: [], importers: 3 } } };
  const handed = [{ name: ".btn", p: { variant: "primary" }, c: ["Pay"], b: { x: 0, y: 0, w: 80, h: 36 }, screen: "main/home" }, { name: ".btn", p: { variant: "primary", disabled: true }, c: ["Pay"], b: { x: 0, y: 0, w: 80, h: 36 }, screen: "main/cart" }];
  const drawn = [{ file: "styles/app.css", part: ".btn", local: false, job: "button", label: "Button", screens: 2, use: { ...use(".btn", ["main/home", "main/cart"]), handed } }];
  const [set] = setsFor(index, { fileFrom: (file) => file, readFile: () => ".btn { color: red }", drawn, specimen: "cuts" });
  assert.deepEqual(set.columns, ["default", "hover", "focus", "disabled"]);
  assert.ok(set.variants.every((one) => one.replay === false));
  assert.equal(systemPlan([set], { specimen: "cuts" }).specimen, "cuts");
});

test("the generated files: the adapter's registry and the plan for a native app, the plan alone for cuts, today's two files otherwise", async () => {
  const root = tempRoot("generate");
  const canvasDir = path.join(root, "design-canvas");
  const sets = setsFor(swiftIndex, { fileFrom: (file) => file, readFile: (file) => swiftText[file] ?? null, drawn: swiftDrawn, specimen: "native", platform: "ios" });
  let asked = null;
  const ios = {
    platform: "ios",
    file: "/skill/tool/platforms/ios.mjs",
    capabilities: { capture: "device", system: true, specimen: true },
    specimenSource: (given, ctx) => {
      asked = { ids: given.map((one) => one.id), root: ctx.root, canvasDir: ctx.canvasDir, planSets: ctx.plan.sets.length };
      return { file: "generated/ios/CanvasSpecimens.swift", text: "// specimens\n" };
    },
  };
  const native = await generateSystem({ root, canvasDir, settings: {}, adapter: ios, sets });
  assert.equal(native.specimen, "native");
  assert.deepEqual(native.files.map((one) => path.relative(canvasDir, one.file)), [path.join("generated", "ios", "CanvasSpecimens.swift"), path.join("generated", "system-plan.json")]);
  assert.deepEqual(asked, { ids: ["primary-button", "card-view"], root, canvasDir, planSets: 2 });
  assert.equal(JSON.parse(native.files[1].text).registry, "generated/ios/CanvasSpecimens.swift");
  assert.match(native.notes.join("\n"), /Pressed is left out/);

  const escaping = { ...ios, specimenSource: () => ({ file: "../../elsewhere/Specimens.swift", text: "" }) };
  await assert.rejects(generateSystem({ root, canvasDir, settings: {}, adapter: escaping, sets }), /outside the project/);

  const plain = { platform: "web", file: "/skill/tool/platforms/web-plain.mjs", stack: { kind: "plain", specimen: "cuts" }, capabilities: { system: true } };
  const cut = await generateSystem({ root, canvasDir, settings: {}, adapter: plain, sets: [] });
  assert.deepEqual(cut.files.map((one) => path.basename(one.file)), ["system-plan.json"]);
  assert.equal(JSON.parse(cut.files[0].text).specimen, "cuts");

  const today = await generateSystem({ root, canvasDir, settings: {}, adapter: null, sets: [] });
  assert.deepEqual(today.files.map((one) => path.basename(one.file)), ["system.tsx", "system-plan.json"]);
  assert.deepEqual(JSON.parse(today.files[1].text), { sets: [] });
});

/* ------------------------------------------------------------------ the capture on the phone */

const SCALE = 2;
const SCREEN = { w: 390, h: 300 };
const WHITE = [255, 255, 255];
const TEAL = [26, 129, 153];
const GREY = [200, 200, 200];
const RED = [200, 40, 40];
const ORANGE = [240, 140, 20];

const blank = (w, h) => {
  const data = new Uint8Array(w * h * 4);
  for (let at = 0; at < w * h; at += 1) data.set([...WHITE, 255], at * 4);
  return { w, h, data };
};
/** A filled box with a block of words in it, at points times the scale. */
const paint = (image, { x, y, w, h }, fill, words = WHITE) => {
  const fillBox = (bx, by, bw, bh, color) => {
    for (let py = Math.max(0, Math.round(by * SCALE)); py < Math.min(image.h, Math.round((by + bh) * SCALE)); py += 1)
      for (let px = Math.max(0, Math.round(bx * SCALE)); px < Math.min(image.w, Math.round((bx + bw) * SCALE)); px += 1) image.data.set([...color, 255], (py * image.w + px) * 4);
  };
  fillBox(x, y, w, h, fill);
  if (words) fillBox(x + w / 4, y + h / 3, w / 2, h / 3, words);
};
const node = (id, tag, box) => ({ id, tag, role: tag ? "group" : "text", label: id, value: null, hint: null, box, actions: [], enabled: true, selected: false, focused: false, surface: null });

/* The specimen sheet as the app draws it: three sets, the last two below the fold until the sheet is scrolled. */
const cells = [
  { tag: "canvas-cell:primary-button/primary/default", box: { x: 20, y: 20, w: 120, h: 44 }, fill: TEAL },
  { tag: "canvas-cell:primary-button/primary/disabled", box: { x: 160, y: 20, w: 120, h: 44 }, fill: GREY },
  { tag: "canvas-cell:primary-button/primary/dark", box: { x: 20, y: 80, w: 120, h: 44 }, fill: TEAL },
  { tag: "canvas-cell:primary-button/primary/large-text", box: { x: 160, y: 80, w: 140, h: 56 }, fill: TEAL },
  { tag: "canvas-cell:primary-button/secondary/default", box: { x: 20, y: 150, w: 120, h: 44 }, fill: TEAL },
  { tag: "canvas-cell:badge-view/default/default", box: { x: 20, y: 320, w: 60, h: 24 }, fill: ORANGE },
  { tag: "canvas-cell:empty-part/default/default", box: { x: 20, y: 360, w: 60, h: 24 }, fill: null },
];
const sheetAt = (offset) => ({
  route: "/",
  surfaces: [],
  nodes: [node("ready", "canvas-system-ready", { x: 0, y: 0, w: 1, h: 1 }), ...cells.map((one, at) => node(`c${at}`, one.tag, { ...one.box, y: one.box.y - offset }))],
});
const pictureAt = (offset) => {
  const image = blank(SCREEN.w * SCALE, SCREEN.h * SCALE);
  for (const one of cells) if (one.fill) paint(image, { ...one.box, y: one.box.y - offset }, one.fill);
  return image;
};
const plan = {
  specimen: "native",
  registry: "generated/ios/CanvasSpecimens.swift",
  sets: [
    {
      id: "primary-button",
      name: "Primary Button",
      group: "Buttons",
      source: "Sources/PrimaryButton.swift",
      columns: ["default", "disabled", "dark", "large-text"],
      note: "Pressed is left out on iPhone",
      variants: [
        { id: "primary", label: "Primary", screens: ["main/home", "main/cart"], replay: true, size: { w: 120, h: 44 }, from: null },
        { id: "secondary", label: "Secondary", screens: ["main/pay"], replay: true, size: { w: 120, h: 44 }, from: null },
        { id: "ghost", label: "Ghost", screens: ["main/cart"], replay: false, size: { w: 120, h: 44 }, from: { canvas: "main", file: "home.png", box: { x: 30, y: 400, w: 240, h: 88 } } },
      ],
    },
    { id: "badge-view", name: "Badge", group: "Badges", source: "Sources/BadgeView.swift", columns: ["default"], variants: [{ id: "default", label: "Default", screens: ["main/home", "main/cart"], replay: true, size: null, from: null }] },
    { id: "empty-part", name: "Empty Part", group: "Other", source: "Sources/EmptyPart.swift", columns: ["default"], variants: [{ id: "default", label: "Default", screens: ["main/home", "main/cart"], replay: true, size: null, from: null }] },
  ],
};
/** A project with the plan, the parts' sources and one screen picture to cut the ghost button from. */
const deviceProject = () => {
  const root = tempRoot("capture");
  const canvasDir = path.join(root, "design-canvas");
  writeFileSync(path.join(canvasDir, "generated", "system-plan.json"), JSON.stringify(plan));
  mkdirSync(path.join(canvasDir, "generated", "ios"), { recursive: true });
  writeFileSync(path.join(canvasDir, "generated", "ios", "CanvasSpecimens.swift"), "// specimens\n");
  mkdirSync(path.join(root, "Sources"), { recursive: true });
  for (const one of plan.sets) writeFileSync(path.join(root, one.source), `struct ${one.name.replace(/\s/g, "")} {}\n`);
  mkdirSync(path.join(canvasDir, "shots", "main"), { recursive: true });
  const home = blank(SCREEN.w * SCALE, SCREEN.h * SCALE);
  paint(home, { x: 15, y: 200, w: 120, h: 44 }, RED);
  writeFileSync(path.join(canvasDir, "shots", "main", "home.png"), encodePng(home));
  writeFileSync(path.join(canvasDir, "shots", "main", "manifest.json"), JSON.stringify({ shots: [{ screenId: "home", file: "home.png", w: SCREEN.w, h: SCREEN.h }] }));
  return { root, canvasDir };
};
/** A phone whose screenshot is the sheet as the driver last read it. */
const fakeDevice = (driver, shots) => ({
  async screenshot(file) {
    const state = driver.calls.filter((one) => one.op === "tree").at(-1)?.state;
    const image = state === "bottom" ? pictureAt(300) : pictureAt(0);
    writeFileSync(file, encodePng(image));
    shots.push(state);
    return { ok: true, file, w: image.w, h: image.h };
  },
  async scale() {
    return { ok: true, scale: SCALE };
  },
});
const quiet = () => {
  const lines = [];
  return { lines, log: (line) => lines.push(String(line)), err: (line) => lines.push(String(line)) };
};

test("the specimen through the app driver: cells read from the tree, one pair of shots per scroll, cropped with room, the browser's manifest", async () => {
  const { root, canvasDir } = deviceProject();
  const driver = createFakeDriver({
    states: { top: sheetAt(0), bottom: sheetAt(300) },
    routes: { "/design-canvas/system/primary-button,badge-view,empty-part": "top" },
    on: [{ in: "top", node: "tag=canvas-cell:badge-view/default/default", action: "scroll", go: "bottom" }],
  });
  const shots = [];
  const out = quiet();
  const result = await captureSystemOnDevice({ root, canvasDir, settings: {}, adapter: { platform: "ios", file: "ios.mjs" }, driver, device: fakeDevice(driver, shots), argv: [], review: false, ...out });
  assert.equal(result.code, 0, out.lines.join("\n"));
  const opens = driver.calls.filter((one) => one.op === "open");
  assert.deepEqual(opens.map((one) => [one.address, one.fresh]), [["/design-canvas/system/primary-button,badge-view,empty-part", true]], "one open for the batch, at the specimen's own address");
  assert.deepEqual(shots, ["top", "top", "bottom", "bottom"], "two equal shots at each scroll position, and one scroll");
  assert.ok(driver.calls.some((one) => one.op === "act" && one.action === "scroll" && one.node.tag === "canvas-cell:badge-view/default/default"));
  assert.ok(driver.calls.some((one) => one.op === "prepare") && driver.calls.at(-1).op === "close");

  const manifest = JSON.parse(readFileSync(path.join(canvasDir, "shots", "_system", "manifest.json"), "utf8"));
  assert.deepEqual(manifest.sets.map((one) => one.id), ["primary-button", "badge-view"]);
  assert.deepEqual(Object.keys(manifest.left ?? {}), ["empty-part"], "a part that draws nothing alone is left out, as in the browser");
  const [buttonSet, badge] = manifest.sets;
  const [block] = buttonSet.blocks;
  assert.deepEqual(block.columns, [
    { id: "default", label: "Default" },
    { id: "disabled", label: "Disabled" },
    { id: "dark", label: "Dark" },
    { id: "large-text", label: "Large text" },
  ]);
  assert.deepEqual(block.rows, [{ id: "primary", label: "Primary", screens: 3 }, { id: "ghost", label: "Ghost", screens: 1 }], "twin variants are one, their screens together; the ghost is cut from its screen");
  assert.deepEqual(Object.keys(block.cells).sort(), ["variants/ghost/default", "variants/primary/default", "variants/primary/disabled", "variants/primary/large-text"], "Dark drawn exactly like Default is dropped");
  const primary = block.cells["variants/primary/default"];
  assert.deepEqual({ w: primary.w, h: primary.h }, { w: 132, h: 56 }, "the part's box with room, in points");
  assert.ok(isPictureLook(primary.look), "a resting cell carries its picture look");
  assert.equal(block.cells["variants/primary/disabled"].look, undefined, "a state is no look a screen rests in");
  assert.deepEqual({ ...block.cells["variants/ghost/default"], hash: undefined, look: undefined }, { w: 120, h: 44, hash: undefined, look: undefined, from: "main/home.png" });
  const picture = decodePng(readFileSync(path.join(canvasDir, "shots", "_system", "primary-button", "variants--primary--default.png")));
  assert.deepEqual({ w: picture.w, h: picture.h }, { w: 132 * SCALE, h: 56 * SCALE });
  assert.equal(existsSync(path.join(canvasDir, "shots", "_system", "primary-button", "variants--primary--dark.png")), false);
  assert.deepEqual(Object.keys(badge.blocks[0].cells), ["variants/default/default"]);
  assert.ok(buttonSet.stamp && buttonSet.code, "stamped, so the next run can skip what did not change");
  assert.match(out.lines.join("\n"), /Pressed is left out on iPhone/);

  const again = quiet();
  const second = await captureSystemOnDevice({ root, canvasDir, settings: {}, adapter: { platform: "ios", file: "ios.mjs" }, driver, device: fakeDevice(driver, []), argv: ["--skip-unchanged"], review: false, ...again });
  assert.equal(second.code, 0);
  assert.match(again.lines.join("\n"), /no part changed since its pictures/);
});

test("a driver that draws a part alone (renderPart) is asked cell by cell; nothing is opened, and the look is read on the part itself", async () => {
  const { root, canvasDir } = deviceProject();
  const drawn = new Map([
    ["primary-button/variants/primary/default", TEAL],
    ["primary-button/variants/primary/disabled", GREY],
    ["badge-view/variants/default/default", ORANGE],
  ]);
  const asked = [];
  const driver = {
    name: "flutter",
    calls: [],
    prepare: async () => ({ rebuilt: false }),
    open: async () => assert.fail("a driver that renders parts never opens the specimen"),
    tree: async () => null,
    act: async () => ({ ok: true }),
    idle: async () => ({ ok: true }),
    close: async () => {},
    renderPart: async ({ set, cell, state }) => {
      asked.push(`${set}/${cell}/${state}`);
      const fill = drawn.get(`${set}/${cell}`);
      if (!fill) return null;
      const image = blank(140 * SCALE, 60 * SCALE);
      paint(image, { x: 10, y: 8, w: 120, h: 44 }, fill);
      return { png: encodePng(image), scale: SCALE };
    },
  };
  const out = quiet();
  const result = await captureSystemOnDevice({ root, canvasDir, settings: {}, adapter: { platform: "flutter", file: "flutter.mjs" }, driver, device: { scale: async () => ({ ok: true, scale: 3 }) }, argv: ["--only", "primary-button,badge-view"], review: false, ...out });
  assert.equal(result.code, 0, out.lines.join("\n"));
  assert.ok(asked.includes("primary-button/variants/primary/default/default") && asked.includes("primary-button/variants/primary/large-text/large-text"));
  const manifest = JSON.parse(readFileSync(path.join(canvasDir, "shots", "_system", "manifest.json"), "utf8"));
  const cellsOf = (id) => manifest.sets.find((one) => one.id === id).blocks[0].cells;
  assert.deepEqual({ w: cellsOf("primary-button")["variants/primary/default"].w, h: cellsOf("primary-button")["variants/primary/default"].h }, { w: 140, h: 60 }, "in points, at the picture's own scale");
  assert.match(cellsOf("primary-button")["variants/primary/default"].look, /\|44px\|/, "the look is the part's, its room trimmed");
  assert.deepEqual(Object.keys(cellsOf("badge-view")), ["variants/default/default"]);
});

test("onDevice and the dispatch: a phone app with an adapter and a Design System is photographed on the phone; the web never is", async () => {
  assert.equal(onDevice({ platform: "ios", file: "ios.mjs", capabilities: { capture: "device", system: true } }), true);
  assert.equal(onDevice({ platform: "web", file: null, stack: { kind: "next" }, capabilities: { capture: "browser", system: true } }), false);
  assert.equal(onDevice({ platform: "react-native", file: null, capabilities: { capture: "device", system: false } }), false, "React Native with no adapter keeps today's path");
  assert.equal(onDevice(null), false);

  const { root, canvasDir } = deviceProject();
  assert.equal(await dispatch({ root, canvasDir, settings: {}, adapter: { platform: "web", file: null, capabilities: { capture: "browser", system: true } } }), false, "a web project goes on to the browser capture");
  const driver = createFakeDriver({
    states: { top: sheetAt(0), bottom: sheetAt(300) },
    routes: { "/design-canvas/system/badge-view": "top" },
    on: [{ in: "top", node: "tag=canvas-cell:badge-view/default/default", action: "scroll", go: "bottom" }],
  });
  const ran = await dispatch({ root, canvasDir, settings: {}, adapter: { platform: "ios", file: "ios.mjs", capabilities: { capture: "device", system: true } }, driver, device: fakeDevice(driver, []), argv: ["--only", "badge-view"], review: false, ...quiet() });
  assert.equal(ran, true);
  assert.equal(process.exitCode ?? 0, 0);
  assert.deepEqual(JSON.parse(readFileSync(path.join(canvasDir, "shots", "_system", "manifest.json"), "utf8")).sets.map((one) => one.id), ["badge-view"]);
});

/* ------------------------------------------------------------------ Cleanup from pictures */

test("copies read from pictures are lower confidence: they look like a variant or like none, drawn by something else", () => {
  const image = blank(200, 100);
  paint(image, { x: 10, y: 10, w: 60, h: 22 }, TEAL);
  const primaryLook = lookString(pictureLook(cropImage(image, { x: 20, y: 20, w: 120, h: 44 }), { scale: SCALE }));
  const tall = primaryLook.replace("|22px|", "|30px|");
  const red = primaryLook.replace(/^rgb\([^)]*\)/, "rgb(200, 40, 40)");
  const cell = (look) => ({ w: 80, h: 36, hash: "abc", look });
  const set = (id, name, source, cells) => ({ id, name, group: "Buttons", source, blocks: [{ id: "variants", title: "Variants", rows: Object.keys(cells).map((row) => ({ id: row, label: row[0].toUpperCase() + row.slice(1) })), columns: [{ id: "default", label: "Default" }], cells: Object.fromEntries(Object.entries(cells).map(([row, one]) => [`variants/${row}/default`, one])) }] });
  const system = { sets: [set("primary-button", "Primary Button", "Sources/PrimaryButton.swift", { primary: cell(primaryLook) }), set("action-button", "Action Button", "Sources/ActionButton.swift", { default: cell(primaryLook) })] };
  const index = { components: { "Sources/PrimaryButton.swift": { exports: ["PrimaryButton"], importers: 5, imports: [] }, "Sources/ActionButton.swift": { exports: ["ActionButton"], importers: 2, imports: [] } } };
  const box = (x, look) => ({ x, y: 10, w: 120, h: 44, by: null, look });
  const shots = [{ canvas: "main", screenId: "home", file: "home.webp", copies: { button: [box(10, tall), box(200, red), box(400, red)] } }];
  const items = auditItems({ index, system, shared: { button: system.sets[0] }, jobOf, shots });
  /* The one tall copy is no item: a copies item needs at least two. */
  const lines = items.map((one) => `${one.kind} ${one.confidence ?? "measured"}: ${one.title} | ${one.suggestion}`);
  assert.deepEqual(lines, [
    "copies lower: 2 buttons drawn by something other than Primary Button | Check what draws them; add their look to Primary Button as a variant, then use Primary Button for them",
    "alike lower: Primary Button and Action Button look and work alike | Merge into one Primary Button, with a Action variant",
  ]);
  assert.deepEqual(items[0].files, [], "nothing says which file drew them");
});

test("a driver that reads no tree (deep links only) cannot find the cells: the run says so, keeps nothing half done, and exits 1", async () => {
  const { root, canvasDir } = deviceProject();
  const driver = { name: "link", prepare: async () => ({}), open: async () => ({ ok: true }), tree: async () => null, act: async () => ({ ok: false }), idle: async () => ({ ok: true }), close: async () => {} };
  const out = quiet();
  const result = await captureSystemOnDevice({ root, canvasDir, settings: {}, adapter: { platform: "ios", file: "ios.mjs" }, driver, device: fakeDevice(createFakeDriver(), []), argv: ["--only", "badge-view"], review: false, ...out });
  assert.equal(result.code, 1);
  assert.match(out.lines.join("\n"), /badge-view: not photographed \(the app's driver reads no tree/);
  assert.deepEqual(result.manifest.sets, []);
});
