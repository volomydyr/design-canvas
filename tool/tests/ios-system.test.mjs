/**
 * The iPhone Design System read from the code (ios/catalog.mjs, ios/samples.mjs): which types are parts and which are screens,
 * the app target's files, the design tokens, the samples written once and kept in project/samples.swift, a sample the compiler
 * refuses taken out without costing the build, the cells and columns, the stamps that keep an unchanged part's pictures, where
 * each part is used, and the capture photographing only the sets whose stamp moved and a Pressed cell while a press is held.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { buildIndex } from "../components.mjs";
import { encodePng } from "../device-look.mjs";
import { alwaysLight, codeSets, compiledFilter, partsInPlace, screenWhy, setStamps, swiftCatalog, swiftEnums, swiftTokens, swiftTypes, tokenGroup } from "../ios/catalog.mjs";
import { SAMPLES_MARK, breakBlocks, codeCells, draftBlock, healAfterBuild, keepSamples, literalTable, readSamples, sampleColumns, selfContained, tokenView, withSamples } from "../ios/samples.mjs";
import { swiftIndex } from "../lang/swift.mjs";
import { captureSystemOnDevice } from "../system-capture-device.mjs";
import { iosSetFields, systemPlan } from "../system-generate.mjs";

const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
function project(files) {
  const root = mkdtempSync(path.join(tmpdir(), "ios-system-"));
  made.push(root);
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    writeFileSync(path.join(root, rel), text);
  }
  mkdirSync(path.join(root, "design-canvas", "generated"), { recursive: true });
  return root;
}
const indexOf = (root) => buildIndex({ root, source: swiftIndex(root) });

const APP = {
  "App/Components/PrimaryButton.swift": `import SwiftUI
struct PrimaryButton: View {
  enum Kind {
    case filled(title: String, icon: String? = nil)
    case stateful(state: Phase, text: String)
    case plain
  }
  enum Phase { case idle, loading }
  let kind: Kind
  let action: () -> Void
  var isDisabled: Bool = false
  var body: some View {
    Button(action: action) { Text("x") }
  }
}
`,
  "App/Components/Chip.swift": `import SwiftUI
struct Chip: View {
  let text: String
  let isSelected: Bool
  let isLoading: Bool
  var body: some View { Text(text).padding(DesignTokens.spacing8) }
}
private struct ChipDot: View {
  var body: some View { Circle() }
}
#Preview { Chip(text: "Asthma", isSelected: true, isLoading: false) }
`,
  "App/Components/Unused.swift": `import SwiftUI
struct Unused: View { var body: some View { Text("u") } }
`,
  "App/Design/Styles.swift": `import SwiftUI
struct GlowStyle: ButtonStyle {
  var isDisabled: Bool = false
  func makeBody(configuration: Configuration) -> some View { configuration.label }
}
struct Inset: ViewModifier {
  let amount: CGFloat
  func body(content: Content) -> some View { content.padding(amount) }
}
`,
  "App/Design/Tokens.swift": `import SwiftUI
struct DesignTokens {
  static let red600 = Color(red: 0.76, green: 0.13, blue: 0.13) // #C22222 (primary)
  static let spacing8: CGFloat = 8
  static let buttonCornerRadius: CGFloat = 16
  static let fastDuration: Double = 0.2
  static let shadowOpacity: Double = 0.1
  static let title = Font.system(size: 24, weight: .bold)
}
extension Color {
  static let brand = DesignTokens.red600
}
extension Animation {
  static let quick = Animation.easeOut(duration: DesignTokens.fastDuration)
}
extension View {
  func titleFont() -> some View { self.font(DesignTokens.title) }
  func centered() -> some View { self.multilineTextAlignment(.center) }
}
`,
  "App/Settings/SettingsView.swift": `import SwiftUI
struct SettingsView: View {
  var body: some View { VStack { Chip(text: "One", isSelected: false, isLoading: false); PrimaryButton(kind: .plain, action: {}) } }
}
`,
  "App/Old/OldCard.swift": `import SwiftUI
struct OldCard: View { var body: some View { Text("old") } }
`,
  "Demo.xcodeproj/project.pbxproj": `
    A1 /* PrimaryButton.swift in Sources */ = {isa = PBXBuildFile; };
    A2 /* Chip.swift in Sources */ = {isa = PBXBuildFile; };
    A3 /* Unused.swift in Sources */ = {isa = PBXBuildFile; };
    A4 /* Styles.swift in Sources */ = {isa = PBXBuildFile; };
    A5 /* Tokens.swift in Sources */ = {isa = PBXBuildFile; };
    A6 /* SettingsView.swift in Sources */ = {isa = PBXBuildFile; };
`,
};

test("the app target: an older project compiles the files its Sources phase names; a synchronized folder all but its exceptions", () => {
  const root = project(APP);
  const inTarget = compiledFilter(root);
  assert.equal(inTarget("App/Components/Unused.swift"), true);
  assert.equal(inTarget("App/Old/Gone.swift"), false);
  const synced = project({ "S.xcodeproj/project.pbxproj": "PBXFileSystemSynchronizedRootGroup\nmembershipExceptions = (\n Skipped.swift,\n);" });
  const syncedTarget = compiledFilter(synced);
  assert.equal(syncedTarget("App/Any.swift"), true);
  assert.equal(syncedTarget("App/Skipped.swift"), false);
  assert.equal(compiledFilter(project({ "a.swift": "" })), null, "no project file read: every file counts");
});

test("a whole screen is not a part: its file's own view outside a components folder, or one routes.swift shows", () => {
  assert.match(screenWhy("SettingsView", "App/Settings/SettingsView.swift"), /whole screen/);
  assert.equal(screenWhy("ChipView", "App/Components/ChipView.swift"), null, "a components folder holds parts");
  assert.equal(screenWhy("Helper", "App/Settings/SettingsView.swift"), null, "a helper inside a screen's file is a part");
  assert.match(screenWhy("Chip", "App/Components/Chip.swift", { routes: "case \"/x\": return AnyView(Chip(text: \"a\"))" }), /routes\.swift/);
});

test("the catalog: every view, style and modifier the target compiles, a private one cut from its screen, screens and other files left out", () => {
  const root = project(APP);
  const catalog = swiftCatalog(root, indexOf(root));
  const names = catalog.parts.map((one) => one.name).sort();
  assert.deepEqual(names, ["Chip", "ChipDot", "GlowStyle", "Inset", "PrimaryButton", "Unused"]);
  const dot = catalog.parts.find((one) => one.name === "ChipDot");
  assert.equal(dot.alone, false);
  assert.match(dot.why, /private to App\/Components\/Chip\.swift/);
  const left = Object.fromEntries(catalog.left.map((one) => [one.part, one.why]));
  assert.match(left.SettingsView, /whole screen/);
  assert.match(left.OldCard, /not in the app target/);
  assert.equal(catalog.parts.find((one) => one.name === "PrimaryButton").pressable, true);
  assert.equal(catalog.parts.find((one) => one.name === "Inset").group, "Layout modifiers");
  assert.equal(catalog.parts.find((one) => one.name === "GlowStyle").group, "Buttons");
  assert.deepEqual([...new Set(catalog.parts.map((one) => one.id))].length, catalog.parts.length, "every set id is its own");
});

test("the design code: colors, type, text styles, spacing, radius and motion by type and name, an alias as its token, the comment beside each", () => {
  const root = project(APP);
  const { tokens, left } = swiftTokens(root);
  const byRef = Object.fromEntries(tokens.map((one) => [one.ref, one]));
  assert.equal(byRef["DesignTokens.red600"].group, "Colors");
  assert.equal(byRef["DesignTokens.red600"].value, "Color(red: 0.76, green: 0.13, blue: 0.13)");
  assert.equal(byRef["DesignTokens.red600"].note, "#C22222 (primary)");
  assert.equal(byRef["DesignTokens.spacing8"].group, "Spacing");
  assert.equal(byRef["DesignTokens.buttonCornerRadius"].group, "Corner radius");
  assert.equal(byRef["DesignTokens.fastDuration"].group, "Motion");
  assert.equal(byRef["DesignTokens.title"].group, "Type");
  assert.equal(byRef["Color.brand"].group, "Colors", "an alias of a color is a color");
  assert.equal(byRef["Animation.quick"].group, "Motion");
  assert.equal(byRef[".titleFont()"].group, "Text styles");
  assert.equal(byRef[".centered()"], undefined, "an alignment is no text style");
  assert.deepEqual(left.map((one) => one.token), ["DesignTokens.shadowOpacity"], "a constant of a design file that is none of them, named");
  assert.equal(tokenGroup("cardMaxWidth", "CGFloat", "362"), "Sizes");
  assert.equal(tokenGroup("convexURL", "String", '"https://x"'), null);
});

test("a new part's samples: each enum case a variant (a case's own plain enum too), an is... switch off unless it is the variant, the state handed in", () => {
  const root = project(APP);
  const index = indexOf(root);
  const catalog = swiftCatalog(root, index);
  const ctx = { enums: swiftEnums(root), types: swiftTypes(root), literals: literalTable(index) };
  const button = draftBlock(catalog.parts.find((one) => one.name === "PrimaryButton"), ctx);
  assert.deepEqual(button.variants.map((one) => one.variant), ["filled", "stateful-idle", "stateful-loading", "plain"]);
  assert.match(button.text, /PrimaryButton\(kind: \.filled\(title: "Continue"\), action: \{\}, isDisabled: s\.disabled\)/);
  assert.match(button.text, /kind: \.stateful\(state: \.loading, text: "Continue"\)/);
  const chip = draftBlock(catalog.parts.find((one) => one.name === "Chip"), ctx);
  assert.deepEqual(chip.variants.map((one) => [one.variant, one.label]), [["default", "Default"], ["selected", "Selected"]]);
  assert.match(chip.text, /Chip\(text: "Asthma", isSelected: false, isLoading: s\.busy\)/, "the preview's literal, the switch off, Busy handed in");
  assert.match(chip.text, /Chip\(text: "Asthma", isSelected: true, isLoading: s\.busy\)/);
  const style = draftBlock(catalog.parts.find((one) => one.name === "GlowStyle"), ctx);
  assert.match(style.text, /Button\(action: \{\}\) \{ Text\("Continue"\) \}\.buttonStyle\(GlowStyle\(isDisabled: s\.disabled\)\)/);
  const inset = draftBlock(catalog.parts.find((one) => one.name === "Inset"), ctx);
  assert.match(inset.text, /\/\/ left: inset it only lays out what it is given \(padding, frames, stacks\): listed, not drawn/, "a layout modifier has no look of its own");
  const dot = draftBlock(catalog.parts.find((one) => one.name === "ChipDot"), ctx);
  assert.equal(dot.variants.length, 0);
  assert.match(dot.text, /\/\/ left: chip-dot private to/);
  assert.equal(selfContained('Chip(text: "a", isSelected: true)'), true);
  assert.equal(selfContained("Chip(text: record.title)"), false, "a caller's variable cannot be written anywhere");
});

test("the samples file is written once and kept: an edited block stays as it is, a new part gets one, a removed part loses its", () => {
  const root = project(APP);
  const canvasDir = path.join(root, "design-canvas");
  const index = indexOf(root);
  const ctx = { enums: swiftEnums(root), types: swiftTypes(root), literals: literalTable(index) };
  const catalog = swiftCatalog(root, index);
  const first = keepSamples({ canvasDir, catalog, ctx });
  assert.equal(first.changed, true);
  assert.equal(first.added.length, catalog.parts.length);
  const file = path.join(canvasDir, "project", "samples.swift");
  mkdirSync(path.dirname(file), { recursive: true });
  const edited = first.text.replace('Chip(text: "Asthma", isSelected: false', 'Chip(text: "Hay fever", isSelected: false');
  writeFileSync(file, edited);
  const shorter = { ...catalog, parts: catalog.parts.filter((one) => one.name !== "Unused") };
  const second = keepSamples({ canvasDir, catalog: shorter, ctx });
  assert.deepEqual(second.added, []);
  assert.deepEqual(second.dropped, ["unused"]);
  assert.match(second.text, /Hay fever/, "the person's change is kept");
  assert.doesNotMatch(second.text, /part: unused /);
  const blocks = readSamples(second.text);
  assert.deepEqual(blocks.get("chip").variants.map((one) => one.variant), ["default", "selected"]);
  assert.equal(blocks.get("chip-dot").left !== null, true);
  writeFileSync(file, second.text);
  const again = keepSamples({ canvasDir, catalog: shorter, ctx: { ...ctx, literals: new Map() } });
  assert.equal(again.changed, false, "nothing new: the file is left as it is");
});

test("a sample the compiler refuses: its block becomes a left-out line with the error, its cells leave the registry, the rest stays", () => {
  const root = project(APP);
  const canvasDir = path.join(root, "design-canvas");
  const index = indexOf(root);
  const ctx = { enums: swiftEnums(root), types: swiftTypes(root), literals: literalTable(index) };
  const kept = keepSamples({ canvasDir, catalog: swiftCatalog(root, index), ctx });
  mkdirSync(path.join(canvasDir, "project"), { recursive: true });
  mkdirSync(path.join(canvasDir, "generated", "ios"), { recursive: true });
  writeFileSync(path.join(canvasDir, "project", "samples.swift"), kept.text);
  const registry = path.join(canvasDir, "generated", "ios", "CanvasSpecimens.swift");
  const head = ['    DesignCanvasCell(set: "chip", variant: "default", state: "default", view: AnyView(DesignCanvasSamples.chipDefault(DesignCanvasSampleState()))),', '    DesignCanvasCell(set: "unused", variant: "default", state: "default", view: AnyView(DesignCanvasSamples.unusedDefault(DesignCanvasSampleState()))),'].join("\n");
  writeFileSync(registry, withSamples(head, kept.text));
  const lines = readFileSync(registry, "utf8").split("\n");
  const mark = lines.indexOf(SAMPLES_MARK);
  const chipLine = kept.text.split("\n").findIndex((line) => line.includes("Chip(text:")) + 1;
  const healed = healAfterBuild(canvasDir, [{ file: registry, line: mark + 1 + chipLine, message: "cannot find 'x' in scope" }], { registry });
  assert.deepEqual(healed, { samples: ["chip"], cells: 1 });
  const samples = readFileSync(path.join(canvasDir, "project", "samples.swift"), "utf8");
  assert.match(samples, /\/\/ left: chip its sample does not compile \(cannot find 'x' in scope\)/);
  assert.doesNotMatch(readFileSync(registry, "utf8").split(SAMPLES_MARK)[0], /set: "chip"/);
  assert.match(readFileSync(registry, "utf8").split(SAMPLES_MARK)[0], /set: "unused"/);
  assert.equal(readSamples(samples).get("chip").variants.length, 0);
  assert.deepEqual(healAfterBuild(canvasDir, [{ file: "/elsewhere/App.swift", line: 3, message: "x" }], { registry }), { samples: [], cells: 0 }, "an error elsewhere is the app's");
  assert.equal(breakBlocks("no blocks", [{ line: 1, message: "x" }]).broken.length, 0);
});

test("the columns: Pressed and Disabled for a part a person presses, Busy when a sample reads it, nothing but Default for a layout modifier", () => {
  assert.deepEqual(sampleColumns({ pressable: true, job: "button", group: "Buttons" }, "x"), ["default", "pressed", "disabled", "dark", "large-text"]);
  assert.deepEqual(sampleColumns({ pressable: false, job: "card", group: "Cards" }, "isLoading: s.busy"), ["default", "busy", "dark", "large-text"]);
  assert.deepEqual(sampleColumns({ pressable: false, job: null, group: "Layout modifiers" }, ""), ["default"]);
});

test("the sets and their cells: a part's from its samples with the state handed in, a token's drawn by its group, a part with no sample cut", () => {
  const root = project(APP);
  const index = indexOf(root);
  const catalog = swiftCatalog(root, index);
  const { tokens } = swiftTokens(root);
  const ctx = { enums: swiftEnums(root), types: swiftTypes(root), literals: literalTable(index) };
  const kept = keepSamples({ canvasDir: path.join(root, "design-canvas"), catalog, ctx });
  const box = { canvas: "main", file: "home.webp", box: { x: 0, y: 0, w: 30, h: 30 } };
  const sets = codeSets(catalog, tokens, kept.samples, { drawnOn: (part) => (part.name === "ChipDot" ? ["main/home"] : []), fromOf: (part) => (part.name === "ChipDot" ? box : null) });
  const dot = sets.find((one) => one.id === "chip-dot");
  assert.deepEqual(dot.variants.map((one) => [one.replay, one.from]), [[false, box]], "cut from the screen that draws it");
  for (const set of sets) {
    const own = kept.samples.get(set.id);
    if (own) for (const variant of set.variants) variant.fn = own.variants.find((one) => one.variant === variant.id)?.fn;
  }
  const cells = codeCells(sets);
  const chip = cells.filter((one) => one.set === "chip");
  assert.deepEqual([...new Set(chip.map((one) => one.state))], ["default", "busy", "dark", "large-text"]);
  assert.match(chip.find((one) => one.state === "busy").view, /DesignCanvasSamples\.chipDefault\(DesignCanvasSampleState\(disabled: false, busy: true\)\)/);
  const colors = sets.find((one) => one.kind === "tokens" && one.name === "Colors");
  assert.deepEqual(colors.columns, ["default", "dark"]);
  assert.equal(colors.variants[0].value, "Color(red: 0.76, green: 0.13, blue: 0.13)");
  assert.equal(colors.variants[0].note, "#C22222 (primary)");
  const semantic = sets.find((one) => one.kind === "tokens" && one.name === "Colors: semantic");
  assert.deepEqual(semantic.variants.map((one) => [one.label, one.value]), [["brand", "= red600"]], "an alias shows the base token it points at");
  assert.ok(sets.findIndex((one) => one === colors) < sets.findIndex((one) => one === semantic), "the base palette first");
  assert.equal(tokenView({ group: "Colors", ref: "DesignTokens.red600" }), "DesignCanvasToken.color(DesignTokens.red600)");
  assert.equal(tokenView({ group: "Motion", ref: "Animation.quick", type: null, owner: "Animation", value: "Animation.easeOut(duration: 0.2)" }), 'DesignCanvasToken.curve("easeOut")');
  assert.equal(tokenView({ group: "Motion", ref: "DesignTokens.fastDuration", type: "Double", owner: "DesignTokens", value: "0.2" }), "DesignCanvasToken.duration(Double(DesignTokens.fastDuration))");
  assert.equal(tokenView({ group: "Text styles", ref: ".titleFont()" }), 'DesignCanvasToken.text(Text("The quick brown fox jumps").titleFont())');
  const plan = systemPlan(sets.map((one) => ({ ...one, stamp: "abc" })), { specimen: "native" });
  const planned = plan.sets.find((one) => one.id === "chip");
  assert.equal(planned.kind, "view");
  assert.equal(planned.stamp, "abc");
  assert.equal(plan.sets.find((one) => one.id === colors.id).variants[0].note, "#C22222 (primary)");
  assert.deepEqual(iosSetFields({ id: "x" }), {}, "a set not read from the code carries nothing new");
});

test("the stamps: a change to one part's file moves its stamp and those of the parts that draw it, never another's", () => {
  const root = project(APP);
  const index = indexOf(root);
  const catalog = swiftCatalog(root, index);
  const { tokens } = swiftTokens(root);
  const samples = new Map();
  const before = setStamps(root, { catalog, tokens, samples, index });
  writeFileSync(path.join(root, "App/Components/Unused.swift"), 'import SwiftUI\nstruct Unused: View { var body: some View { Text("v") } }\n');
  const after1 = setStamps(root, { catalog, tokens, samples, index });
  const moved = [...before.keys()].filter((id) => before.get(id) !== after1.get(id));
  assert.deepEqual(moved, ["unused"]);
  writeFileSync(path.join(root, "App/Design/Tokens.swift"), APP["App/Design/Tokens.swift"].replace("spacing8: CGFloat = 8", "spacing8: CGFloat = 10"));
  const after2 = setStamps(root, { catalog, tokens, samples, index });
  assert.ok(after2.get("chip") !== after1.get("chip"), "Chip names DesignTokens, so a token change moves it");
  assert.equal(after2.get("unused"), after1.get("unused"));
  writeFileSync(path.join(root, "App/Components/Unused.swift"), 'import SwiftUI\nstruct Unused: View { var body: some View { Text("v") } }\n    DesignCanvasPart("Unused") { // design-canvas:local\n    } // design-canvas:local\n');
  const after3 = setStamps(root, { catalog, tokens, samples, index });
  assert.equal(after3.get("unused"), after2.get("unused"), "the canvas's local lines are no change to a part");
});

test("where each part is used: each screen's recorded boxes written into it by set id, nothing else changed", () => {
  const root = project({});
  const canvasDir = path.join(root, "design-canvas");
  mkdirSync(path.join(canvasDir, "shots", "main"), { recursive: true });
  writeFileSync(path.join(canvasDir, "generated", "system-plan.json"), JSON.stringify({ sets: [{ id: "chip", kind: "view", part: "Chip", source: "App/Components/Chip.swift" }, { id: "chip-dot", kind: "view", part: "ChipDot", source: "App/Components/Chip.swift" }, { id: "tokens-colors", kind: "tokens", source: "App/Design/Tokens.swift" }] }));
  const drew = { Chip: { file: "App/Components/Chip.swift", boxes: [{ x: 3, y: 6, w: 90, h: 30 }] }, Other: { file: "x.swift", boxes: [{ x: 0, y: 0, w: 1, h: 1 }] }, ChipDot: { boxes: [], partial: [{ x: 0, y: 0, w: 9, h: 9 }] } };
  writeFileSync(path.join(canvasDir, "shots", "main", "manifest.json"), JSON.stringify({ shots: [{ screenId: "home", file: "home.webp", drew }, { screenId: "empty" }] }));
  assert.equal(partsInPlace(canvasDir), 1);
  const shots = JSON.parse(readFileSync(path.join(canvasDir, "shots", "main", "manifest.json"), "utf8")).shots;
  assert.deepEqual(shots[0].parts, { chip: [{ x: 3, y: 6, w: 90, h: 30 }], "chip-dot": [{ x: 0, y: 0, w: 9, h: 9 }] }, "a private part by its name, partly on screen by what shows");
  assert.equal(shots[1].parts, undefined);
  assert.equal(partsInPlace(canvasDir), 0, "a second run writes nothing new");
});

/* ------------------------------------------------------------------ the capture */

const SCALE = 3;
const blank = (w, h) => ({ w, h, data: new Uint8Array(w * h * 4).fill(255) });
function paint(image, box, [r, g, b]) {
  for (let y = box.y; y < box.y + box.h; y += 1)
    for (let x = box.x; x < box.x + box.w; x += 1) {
      const at = (y * image.w + x) * 4;
      image.data[at] = r;
      image.data[at + 1] = g;
      image.data[at + 2] = b;
      image.data[at + 3] = 255;
    }
}

test("the capture: only the sets whose stamp moved are photographed again; a Pressed cell is taken while a press is held on it", async () => {
  const root = project({ "App/A.swift": "a", "App/B.swift": "b" });
  const canvasDir = path.join(root, "design-canvas");
  const plan = (stampB) => ({
    specimen: "native",
    sets: [
      { id: "a", name: "A", group: "Buttons", source: "App/A.swift", part: "A", kind: "view", pressable: true, stamp: "s-a", columns: ["default", "pressed"], variants: [{ id: "default", label: "Default", screens: [], replay: true }] },
      { id: "b", name: "B", group: "Cards", source: "App/B.swift", part: "B", kind: "view", stamp: stampB, columns: ["default"], variants: [{ id: "default", label: "Default", screens: [], replay: true }] },
    ],
  });
  writeFileSync(path.join(canvasDir, "generated", "system-plan.json"), JSON.stringify(plan("s-b1")));
  const W = 200;
  const H = 400;
  const node = (tag, y) => ({ tag, role: "group", box: { x: 10, y, w: 100, h: 40 } });
  const nodes = [node("canvas-cell:a/default/default", 10), node("canvas-cell:a/default/pressed", 60), node("canvas-cell:b/default/default", 110), { tag: "canvas-system-ready", role: "text", box: { x: 0, y: 0, w: 1, h: 1 } }];
  let holding = false;
  const opened = [];
  const holds = [];
  const driver = {
    prepare: async () => ({}),
    open: async ({ address }) => (opened.push(address), { ok: true }),
    tree: async () => ({ nodes: nodes.filter((one) => opened.at(-1).split("/").pop().split(",").some((id) => one.tag === "canvas-system-ready" || one.tag.startsWith(`canvas-cell:${id}/`))) }),
    act: async () => ({ ok: true }),
    idle: async () => ({ ok: true }),
    hold: async ({ node: held }) => {
      holds.push(held.tag);
      holding = true;
      await new Promise((resolve) => setTimeout(resolve, 300));
      holding = false;
      return { ok: true };
    },
    close: async () => {},
  };
  const device = {
    scale: async () => ({ ok: true, scale: SCALE }),
    screenshot: async (file) => {
      const image = blank(W * SCALE, H * SCALE);
      paint(image, { x: 12 * SCALE, y: 12 * SCALE, w: 90 * SCALE, h: 30 * SCALE }, [10, 120, 130]);
      paint(image, { x: 12 * SCALE, y: 62 * SCALE, w: 90 * SCALE, h: 30 * SCALE }, holding ? [5, 60, 65] : [10, 120, 130]);
      paint(image, { x: 12 * SCALE, y: 112 * SCALE, w: 90 * SCALE, h: 30 * SCALE }, [200, 90, 20]);
      writeFileSync(file, encodePng(image));
      return { ok: true };
    },
  };
  const lines = [];
  const quiet = { log: (line) => lines.push(line), err: (line) => lines.push(line) };
  const first = await captureSystemOnDevice({ root, canvasDir, settings: {}, adapter: { platform: "ios", file: "ios.mjs" }, driver, device, argv: [], review: false, ...quiet });
  assert.equal(first.code, 0, lines.join("\n"));
  assert.deepEqual(holds, ["canvas-cell:a/default/pressed"]);
  const manifest = JSON.parse(readFileSync(path.join(canvasDir, "shots", "_system", "manifest.json"), "utf8"));
  assert.deepEqual(Object.keys(manifest.sets[0].blocks[0].cells).sort(), ["variants/default/default", "variants/default/pressed"], "the held picture differs from Default, so it is kept");
  assert.equal(manifest.sets[0].stamp, "s-a");
  assert.equal(manifest.sets[0].kind, "view");
  assert.ok(existsSync(path.join(canvasDir, "rounds", "system-cells-timing.json")));

  writeFileSync(path.join(canvasDir, "generated", "system-plan.json"), JSON.stringify(plan("s-b2")));
  opened.length = 0;
  holds.length = 0;
  const second = await captureSystemOnDevice({ root, canvasDir, settings: {}, adapter: { platform: "ios", file: "ios.mjs" }, driver, device, argv: ["--skip-unchanged"], review: false, ...quiet });
  assert.equal(second.code, 0);
  assert.deepEqual(opened, ["/design-canvas/system/b"], "only the set whose stamp moved");
  assert.deepEqual(holds, []);
  const again = JSON.parse(readFileSync(path.join(canvasDir, "shots", "_system", "manifest.json"), "utf8"));
  assert.deepEqual(again.sets.map((one) => [one.id, one.stamp]), [["a", "s-a"], ["b", "s-b2"]]);
});

test("a part that reads an object from its environment, itself or through a part it draws, is handed one in its sample", () => {
  const root = project({
    "App/Components/Card.swift": "import SwiftUI\nstruct TiltCard: View {\n  @EnvironmentObject private var motion: MotionManager\n  var body: some View { Text(\"t\") }\n}\nstruct CardRow: View {\n  var body: some View { TiltCard() }\n}\n",
    "App/Motion.swift": "import Combine\nfinal class MotionManager: ObservableObject {\n  static let shared = MotionManager()\n}\n",
  });
  const index = indexOf(root);
  const catalog = swiftCatalog(root, index);
  const row = catalog.parts.find((one) => one.name === "CardRow");
  assert.deepEqual(row.environment, ["MotionManager"]);
  const ctx = { enums: swiftEnums(root), types: swiftTypes(root), literals: literalTable(index) };
  assert.match(draftBlock(row, ctx).text, /AnyView\(CardRow\(\)\.environmentObject\(MotionManager\.shared\)\)/);
});

test("the app draws its cells to pictures itself: read from its data container, a part that stops the app lost alone and the rest drawn again, Pressed held on the screen", async () => {
  const root = project({ "App/A.swift": "a", "App/B.swift": "b", "App/C.swift": "c" });
  const canvasDir = path.join(root, "design-canvas");
  const data = path.join(root, "container");
  const set = (id, columns, extra = {}) => ({ id, name: id, group: "Cards", source: `App/${id.toUpperCase()}.swift`, part: id, kind: "view", stamp: `s-${id}`, columns, variants: [{ id: "default", label: "Default", screens: [], replay: true }], ...extra });
  writeFileSync(path.join(canvasDir, "generated", "system-plan.json"), JSON.stringify({ specimen: "native", sets: [set("a", ["default", "dark"]), set("boom", ["default"]), set("c", ["default", "pressed"], { pressable: true })] }));
  const picture = (fill) => {
    const image = blank(40 * SCALE, 20 * SCALE);
    paint(image, { x: 6 * SCALE, y: 6 * SCALE, w: 28 * SCALE, h: 8 * SCALE }, fill);
    return encodePng(image);
  };
  const opened = [];
  const holds = [];
  const nodes = [{ tag: "canvas-cell:c/default/pressed", role: "group", box: { x: 10, y: 10, w: 100, h: 40 } }, { tag: "canvas-system-ready", role: "text", box: { x: 0, y: 0, w: 1, h: 1 } }];
  const driver = {
    prepare: async () => ({}),
    drawingApp: () => ({
      scale: SCALE,
      dataDir: async () => data,
      alive: () => false,
      launch: async (address) => {
        opened.push(address);
        const token = /render=([^&]+)/.exec(address)?.[1];
        const ids = address.split("/").pop().split("?")[0].split(",");
        const dir = path.join(data, "tmp", "design-canvas-cells", token);
        mkdirSync(dir, { recursive: true });
        const lines = [];
        for (const id of ids) {
          writeFileSync(path.join(dir, "doing.txt"), `${id}/default/default`);
          if (id === "boom") {
            writeFileSync(path.join(dir, "cells.jsonl"), lines.map((one) => JSON.stringify(one)).join("\n"));
            return { ok: true, pid: 1 };
          }
          for (const column of id === "a" ? ["default", "dark"] : ["default"]) {
            const file = `${id}-${column}.png`;
            writeFileSync(path.join(dir, file), picture(column === "dark" ? [30, 30, 30] : [10, 120, 130]));
            lines.push({ id: `${id}/default/${column}`, file, w: 40, h: 20, stable: true });
          }
        }
        writeFileSync(path.join(dir, "index.json"), JSON.stringify({ scale: SCALE, room: 6, cells: lines }));
        return { ok: true, pid: 1 };
      },
    }),
    open: async ({ address }) => {
      opened.push(address);
      const token = /render=([^&]+)/.exec(address)?.[1];
      if (!token) return { ok: true };
      const ids = address.split("/").pop().split("?")[0].split(",");
      if (ids.includes("boom")) return { ok: true };
      const dir = path.join(data, "tmp", "design-canvas-cells", token);
      mkdirSync(dir, { recursive: true });
      const cells = [];
      for (const id of ids)
        for (const column of id === "a" ? ["default", "dark"] : ["default"]) {
          const file = `${cells.length}.png`;
          writeFileSync(path.join(dir, file), picture(column === "dark" ? [30, 30, 30] : [10, 120, 130]));
          cells.push({ id: `${id}/default/${column}`, file, w: 40, h: 20, stable: true });
        }
      writeFileSync(path.join(dir, "index.json"), JSON.stringify({ scale: SCALE, room: 6, cells }));
      return { ok: true };
    },
    tree: async () => ({ nodes }),
    act: async () => ({ ok: true }),
    idle: async () => ({ ok: true }),
    hold: async ({ node: held }) => (holds.push(held.tag), new Promise((resolve) => setTimeout(() => resolve({ ok: true }), 300))),
    close: async () => {},
  };
  const device = {
    scale: async () => ({ ok: true, scale: SCALE }),
    screenshot: async (file) => {
      const image = blank(200 * SCALE, 400 * SCALE);
      paint(image, { x: 12 * SCALE, y: 12 * SCALE, w: 90 * SCALE, h: 30 * SCALE }, holds.length > 0 ? [5, 60, 65] : [10, 120, 130]);
      writeFileSync(file, encodePng(image));
      return { ok: true };
    },
  };
  const lines = [];
  const result = await captureSystemOnDevice({ root, canvasDir, settings: {}, adapter: { platform: "ios", file: "ios.mjs" }, driver, device, argv: [], review: false, log: (line) => lines.push(line), err: (line) => lines.push(line), appQuietMs: 300 });
  assert.equal(result.code, 1, "a part that stops the app is a run that could not do its whole job");
  assert.match(lines.join("\n"), /boom: not photographed \(the app does not draw it alone: the app stopped while drawing it\)/);
  assert.deepEqual(opened.filter((one) => one.includes("render=")).map((one) => one.split("?")[0]), ["/design-canvas/system/a,boom,c", "/design-canvas/system/a", "/design-canvas/system/boom", "/design-canvas/system/c"], "the page it stopped on drawn again part by part, so only the part that stops it alone is lost; the sets after it together");
  assert.ok(opened.some((one) => one.includes("?column=pressed")), "Pressed is photographed on the screen");
  assert.deepEqual(holds, ["canvas-cell:c/default/pressed"]);
  const manifest = JSON.parse(readFileSync(path.join(canvasDir, "shots", "_system", "manifest.json"), "utf8"));
  assert.deepEqual(manifest.sets.map((one) => one.id), ["a", "c"]);
  assert.deepEqual(Object.keys(manifest.sets[0].blocks[0].cells), ["variants/default/default", "variants/default/dark"]);
  assert.deepEqual(manifest.sets[0].blocks[0].cells["variants/default/default"].w, 40, "the drawing's size in points, room included");
  assert.deepEqual(Object.keys(manifest.sets[1].blocks[0].cells).sort(), ["variants/default/default", "variants/default/pressed"]);
  assert.deepEqual(readdirSync(path.join(data, "tmp", "design-canvas-cells")), [], "the drawings are taken out after they are read");
});

test("--pressed-only adds the Pressed cells to the pictures a part already has, and photographs nothing else", async () => {
  const root = project({ "App/C.swift": "c", "App/D.swift": "d" });
  const canvasDir = path.join(root, "design-canvas");
  const out = path.join(canvasDir, "shots", "_system");
  mkdirSync(path.join(out, "c"), { recursive: true });
  const resting = blank(40 * SCALE, 20 * SCALE);
  paint(resting, { x: 6 * SCALE, y: 6 * SCALE, w: 28 * SCALE, h: 8 * SCALE }, [10, 120, 130]);
  writeFileSync(path.join(out, "c", "variants--default--default.png"), encodePng(resting));
  const earlier = (id) => ({ id, name: id, group: "Buttons", source: `App/${id.toUpperCase()}.swift`, stamp: `s-${id}`, blocks: [{ id: "variants", title: "Variants", rows: [{ id: "default", label: "Default", screens: 0 }], columns: [{ id: "default", label: "Default" }], cells: { "variants/default/default": { w: 40, h: 20, hash: "abc" } } }] });
  writeFileSync(path.join(out, "manifest.json"), JSON.stringify({ builtAt: "x", sets: [earlier("c"), earlier("d")], left: { gone: { source: "App/G.swift", stamp: "s-g", w: 0, h: 0 } } }));
  const set = (id, columns) => ({ id, name: id, group: "Buttons", source: `App/${id.toUpperCase()}.swift`, part: id, kind: "style", stamp: `s-${id}`, columns, variants: [{ id: "default", label: "Default", screens: [], replay: true }] });
  writeFileSync(path.join(canvasDir, "generated", "system-plan.json"), JSON.stringify({ specimen: "native", sets: [set("c", ["default", "pressed"]), set("d", ["default"]), set("gone", ["default"])] }));
  const opened = [];
  let holding = false;
  const driver = {
    prepare: async () => ({}),
    drawingApp: () => ({ scale: SCALE, dataDir: async () => assert.fail("nothing is drawn by the app in --pressed-only"), launch: async () => assert.fail("no launch to draw"), alive: () => true }),
    open: async ({ address }) => (opened.push(address), { ok: true }),
    tree: async () => ({ nodes: [{ tag: "canvas-cell:c/default/pressed", role: "group", box: { x: 10, y: 10, w: 100, h: 40 } }, { tag: "canvas-system-ready", role: "text", box: { x: 0, y: 0, w: 1, h: 1 } }] }),
    act: async () => ({ ok: true }),
    idle: async () => ({ ok: true }),
    hold: async () => ((holding = true), new Promise((resolve) => setTimeout(() => ((holding = false), resolve({ ok: true })), 300))),
    close: async () => {},
  };
  const device = {
    scale: async () => ({ ok: true, scale: SCALE }),
    screenshot: async (file) => {
      const image = blank(200 * SCALE, 400 * SCALE);
      paint(image, { x: 12 * SCALE, y: 12 * SCALE, w: 90 * SCALE, h: 30 * SCALE }, holding ? [5, 60, 65] : [10, 120, 130]);
      writeFileSync(file, encodePng(image));
      return { ok: true };
    },
  };
  const result = await captureSystemOnDevice({ root, canvasDir, settings: {}, adapter: { platform: "ios", file: "ios.mjs" }, driver, device, argv: ["--pressed-only"], review: false, log: () => {}, err: () => {} });
  assert.equal(result.code, 0);
  assert.deepEqual(opened, ["/design-canvas/system/c?column=pressed"]);
  const manifest = JSON.parse(readFileSync(path.join(out, "manifest.json"), "utf8"));
  assert.deepEqual(manifest.sets.map((one) => one.id), ["c", "d"]);
  assert.deepEqual(Object.keys(manifest.sets[0].blocks[0].cells).sort(), ["variants/default/default", "variants/default/pressed"]);
  assert.equal(manifest.sets[0].blocks[0].cells["variants/default/default"].hash, "abc", "the resting picture is kept as it was");
  assert.ok(existsSync(path.join(out, "c", "variants--default--default.png")) && existsSync(path.join(out, "c", "variants--default--pressed.png")));
  assert.deepEqual(manifest.sets[1].blocks[0].cells, { "variants/default/default": { w: 40, h: 20, hash: "abc" } }, "a part with no Pressed column is left as it was");
  assert.equal(manifest.sets[0].pressed, true, "its Pressed cells were taken");
  assert.deepEqual(Object.keys(manifest.left), ["gone"], "a part left out stays named");
  opened.length = 0;
  const again = await captureSystemOnDevice({ root, canvasDir, settings: {}, adapter: { platform: "ios", file: "ios.mjs" }, driver, device, argv: ["--pressed-only", "--skip-unchanged"], review: false, log: () => {}, err: () => {} });
  assert.equal(again.code, 0);
  assert.deepEqual(opened, [], "taken already: nothing is held again");
});

test("the rest of an iPhone Design System in the background: the parts wrapped and built, the frames again, Where It's Used, the sets that changed, Pressed, Cleanup; one at a time", async () => {
  const { laterSteps, startLater, laterRunning, LATER_STATE } = await import("../ios/later.mjs");
  const steps = laterSteps([{ slug: "records", frames: ["today", "empty"] }]);
  assert.deepEqual(
    steps.map(([, file, args]) => [file, ...args].join(" ")),
    ["system-generate.mjs --wrap-parts", "ios/prepare.mjs", "capture-device.mjs --canvas records --only today,empty", "system-generate.mjs --parts-in-place", "system-generate.mjs", "system-capture.mjs --skip-unchanged --no-pressed", "system-capture.mjs --pressed-only", "components.mjs audit", "ios/token-cleanup.mjs"],
  );
  const root = project({});
  const canvasDir = path.join(root, "design-canvas");
  const spawned = [];
  const line = startLater({ root, canvasDir, spawnFn: (file, args, options) => (spawned.push({ args, detached: options.detached }), { pid: process.pid, unref() {} }) });
  assert.match(line, /in the background/);
  assert.equal(spawned.length, 1);
  assert.equal(spawned[0].detached, true);
  assert.equal(laterRunning(canvasDir), true, "its state names a living process");
  assert.equal(startLater({ root, canvasDir, spawnFn: () => assert.fail("a second one is never started") }), null);
  writeFileSync(path.join(canvasDir, LATER_STATE), JSON.stringify({ status: "done", pid: process.pid }));
  assert.equal(laterRunning(canvasDir), false);
});

test("two tokens with one value stay two rows: a token sheet has no twins", async () => {
  const root = project({ "App/T.swift": "t" });
  const canvasDir = path.join(root, "design-canvas");
  const data = path.join(root, "container");
  const variants = ["spacing16", "padding16"].map((id) => ({ id, label: id, screens: [], replay: true, value: "16" }));
  writeFileSync(path.join(canvasDir, "generated", "system-plan.json"), JSON.stringify({ specimen: "native", sets: [{ id: "tokens-spacing", name: "Spacing: T", group: "Spacing", source: "App/T.swift", kind: "tokens", stamp: "t", columns: ["default"], variants }] }));
  const bar = blank(30 * SCALE, 20 * SCALE);
  paint(bar, { x: 6 * SCALE, y: 6 * SCALE, w: 16 * SCALE, h: 8 * SCALE }, [10, 120, 130]);
  const driver = {
    drawingApp: () => ({
      scale: SCALE,
      dataDir: async () => data,
      alive: () => true,
      launch: async (address) => {
        const dir = path.join(data, "tmp", "design-canvas-cells", /render=([^&]+)/.exec(address)[1]);
        mkdirSync(dir, { recursive: true });
        writeFileSync(path.join(dir, "0.png"), encodePng(bar));
        writeFileSync(path.join(dir, "1.png"), encodePng(bar));
        writeFileSync(path.join(dir, "index.json"), JSON.stringify({ scale: SCALE, room: 6, cells: [{ id: "tokens-spacing/spacing16/default", file: "0.png", w: 30, h: 20 }, { id: "tokens-spacing/padding16/default", file: "1.png", w: 30, h: 20 }] }));
        return { ok: true, pid: 1 };
      },
    }),
    close: async () => {},
  };
  const device = { scale: async () => ({ ok: true, scale: SCALE }) };
  const result = await captureSystemOnDevice({ root, canvasDir, settings: {}, adapter: { platform: "ios", file: "ios.mjs" }, driver, device, argv: [], review: false, log: () => {}, err: () => {} });
  assert.equal(result.code, 0);
  const [set] = JSON.parse(readFileSync(path.join(canvasDir, "shots", "_system", "manifest.json"), "utf8")).sets;
  assert.deepEqual(set.blocks[0].rows.map((one) => [one.id, one.value]), [["spacing16", "16"], ["padding16", "16"]]);
  assert.equal(set.kind, "tokens");
});

test("an app that keeps itself light has no Dark column, and says why; a part that fills what holds it is drawn in the phone's size", () => {
  const root = project({
    ...APP,
    "App/Main.swift": "import SwiftUI\n@main struct DemoApp: App {\n  init() { UIWindow.appearance().overrideUserInterfaceStyle = .light }\n  var body: some Scene { WindowGroup { Text(\"a\") } }\n}\n",
    "App/Components/ConditionsSheet.swift": "import SwiftUI\nstruct ConditionsSheet: View {\n  let title: String\n  var body: some View { ScrollView { Text(title) } }\n}\n#Preview { ConditionsSheet(title: \"Your conditions\") }\n",
  });
  const index = indexOf(root);
  const catalog = swiftCatalog(root, index, { compiled: null });
  const light = alwaysLight(root);
  assert.match(light, /Dark is left out: the app keeps itself light in dark mode \(App\/Main\.swift\)/);
  assert.equal(alwaysLight(project(APP)), null, "an app that follows the system keeps its Dark column");
  const plist = project({ "Info.plist": "<dict><key>UIUserInterfaceStyle</key>\n<string>Light</string></dict>" });
  assert.match(alwaysLight(plist), /UIUserInterfaceStyle Light in Info\.plist/);
  const { tokens } = swiftTokens(root);
  const ctx = { enums: swiftEnums(root), types: swiftTypes(root), literals: literalTable(index) };
  const kept = keepSamples({ canvasDir: path.join(root, "design-canvas"), catalog, ctx });
  const sets = codeSets(catalog, tokens, kept.samples, { light });
  assert.ok(sets.every((set) => !set.columns.includes("dark")), "no set has a Dark column");
  assert.ok(sets.every((set) => set.note === light));
  const sheet = sets.find((one) => one.id === "conditions-sheet");
  assert.equal(sheet.screen, true);
  assert.equal(sets.find((one) => one.id === "chip").screen, undefined);
  for (const set of sets) {
    const own = kept.samples.get(set.id);
    if (own) for (const variant of set.variants) variant.fn = own.variants.find((one) => one.variant === variant.id)?.fn;
  }
  const cells = codeCells(sets);
  assert.match(cells.find((one) => one.set === "conditions-sheet").view, /^DesignCanvasPhoneSize \{ DesignCanvasSamples\.conditionsSheetDefault\(/);
  assert.doesNotMatch(cells.find((one) => one.set === "chip").view, /DesignCanvasPhoneSize/);
  assert.deepEqual(sets.find((one) => one.kind === "tokens" && one.group === "Colors").columns, ["default"]);
});

test("a part that came out empty among the others is drawn once more on its own, and kept when it draws then", async () => {
  const root = project({ "App/P.swift": "p", "App/Q.swift": "q" });
  const canvasDir = path.join(root, "design-canvas");
  const data = path.join(root, "container");
  const set = (id) => ({ id, name: id, group: "Badges", source: `App/${id.toUpperCase()}.swift`, part: id, kind: "view", stamp: id, columns: ["default"], variants: [{ id: "default", label: "Default", screens: [], replay: true }] });
  writeFileSync(path.join(canvasDir, "generated", "system-plan.json"), JSON.stringify({ specimen: "native", sets: [set("p"), set("q")] }));
  const drawn = blank(30 * SCALE, 20 * SCALE);
  paint(drawn, { x: 6 * SCALE, y: 6 * SCALE, w: 16 * SCALE, h: 8 * SCALE }, [200, 30, 30]);
  const launches = [];
  const driver = {
    drawingApp: () => ({
      scale: SCALE,
      dataDir: async () => data,
      alive: () => true,
      launch: async (address) => {
        const ids = address.split("/").pop().split("?")[0].split(",");
        launches.push(ids.join(","));
        const dir = path.join(data, "tmp", "design-canvas-cells", /render=([^&]+)/.exec(address)[1]);
        mkdirSync(dir, { recursive: true });
        const cells = ids.map((id, at) => {
          writeFileSync(path.join(dir, `${at}.png`), encodePng(id === "q" && launches.length === 1 ? blank(30 * SCALE, 20 * SCALE) : drawn));
          return { id: `${id}/default/default`, file: `${at}.png`, w: 30, h: 20 };
        });
        writeFileSync(path.join(dir, "index.json"), JSON.stringify({ scale: SCALE, room: 6, cells }));
        return { ok: true, pid: 1 };
      },
    }),
    close: async () => {},
  };
  const result = await captureSystemOnDevice({ root, canvasDir, settings: {}, adapter: { platform: "ios", file: "ios.mjs" }, driver, device: { scale: async () => ({ ok: true, scale: SCALE }) }, argv: [], review: false, log: () => {}, err: () => {} });
  assert.equal(result.code, 0);
  assert.deepEqual(launches, ["p,q", "q"]);
  const manifest = JSON.parse(readFileSync(path.join(canvasDir, "shots", "_system", "manifest.json"), "utf8"));
  assert.deepEqual(manifest.sets.map((one) => one.id), ["p", "q"]);
  assert.equal(manifest.left, undefined);
});

test("a part drawn alone as one plain color is left out with why, never cut from a screen that shows what sits on it", async () => {
  const root = project({ "App/S.swift": "s" });
  const canvasDir = path.join(root, "design-canvas");
  const data = path.join(root, "container");
  mkdirSync(path.join(canvasDir, "shots", "main"), { recursive: true });
  const screenPicture = blank(100 * SCALE, 100 * SCALE);
  paint(screenPicture, { x: 0, y: 0, w: 60 * SCALE, h: 20 * SCALE }, [20, 20, 20]);
  writeFileSync(path.join(canvasDir, "shots", "main", "home.png"), encodePng(screenPicture));
  writeFileSync(path.join(canvasDir, "shots", "main", "manifest.json"), JSON.stringify({ shots: [{ screenId: "home", file: "home.png", w: 100, h: 100 }] }));
  const from = { canvas: "main", file: "home.png", box: { x: 0, y: 0, w: 60 * SCALE, h: 20 * SCALE } };
  writeFileSync(path.join(canvasDir, "generated", "system-plan.json"), JSON.stringify({ specimen: "native", sets: [{ id: "status-fill", name: "Status Fill", group: "Other", source: "App/S.swift", part: "StatusFill", kind: "view", stamp: "s", columns: ["default"], variants: [{ id: "default", label: "Default", screens: ["main/home"], replay: true, from }] }] }));
  const driver = {
    drawingApp: () => ({
      scale: SCALE,
      dataDir: async () => data,
      alive: () => true,
      launch: async (address) => {
        const dir = path.join(data, "tmp", "design-canvas-cells", /render=([^&]+)/.exec(address)[1]);
        mkdirSync(dir, { recursive: true });
        writeFileSync(path.join(dir, "0.png"), encodePng(blank(30 * SCALE, 20 * SCALE)));
        writeFileSync(path.join(dir, "index.json"), JSON.stringify({ scale: SCALE, room: 6, cells: [{ id: "status-fill/default/default", file: "0.png", w: 30, h: 20 }] }));
        return { ok: true, pid: 1 };
      },
    }),
    close: async () => {},
  };
  const lines = [];
  await captureSystemOnDevice({ root, canvasDir, settings: {}, adapter: { platform: "ios", file: "ios.mjs" }, driver, device: { scale: async () => ({ ok: true, scale: SCALE }) }, argv: [], review: false, log: (line) => lines.push(line), err: (line) => lines.push(line) });
  const manifest = JSON.parse(readFileSync(path.join(canvasDir, "shots", "_system", "manifest.json"), "utf8"));
  assert.deepEqual(manifest.sets, []);
  assert.deepEqual(Object.keys(manifest.left), ["status-fill"]);
  assert.match(lines.join("\n"), /status-fill: left out: drawn alone it is one plain color, a background under other parts, so it has no picture of its own/);
});

test("a Design System run on the phone waits for the background rest of an earlier one, which writes the same pictures", async () => {
  const { LATER_STATE } = await import("../ios/later.mjs");
  const root = project({});
  const canvasDir = path.join(root, "design-canvas");
  mkdirSync(path.join(canvasDir, "rounds"), { recursive: true });
  writeFileSync(path.join(canvasDir, LATER_STATE), JSON.stringify({ status: "running", pid: process.pid }));
  setTimeout(() => writeFileSync(path.join(canvasDir, LATER_STATE), JSON.stringify({ status: "done", pid: process.pid })), 300);
  const lines = [];
  const result = await captureSystemOnDevice({ root, canvasDir, settings: {}, adapter: { platform: "ios", file: "ios.mjs" }, argv: [], review: false, log: (line) => lines.push(line), err: (line) => lines.push(line) });
  assert.match(lines[0], /waiting for the background run of an earlier Design System to end/);
  assert.equal(result.code, 1, "then it goes on: here there is no plan to photograph");
  assert.match(lines.join("\n"), /no Design System plan/);
});

test("a part handed a URL is drawn with a file on the phone, never a web address a file preview cannot open", () => {
  const root = project({ "App/Components/FilePreview.swift": "import SwiftUI\nstruct FilePreview: View {\n  let url: URL\n  var body: some View { Text(url.lastPathComponent) }\n}\n" });
  const index = indexOf(root);
  const part = swiftCatalog(root, index).parts.find((one) => one.name === "FilePreview");
  const block = draftBlock(part, { enums: swiftEnums(root), types: swiftTypes(root), literals: literalTable(index) });
  assert.match(block.text, /FilePreview\(url: \{ \(\) -> URL in let url = FileManager\.default\.temporaryDirectory\.appendingPathComponent\("Blood test results\.txt"\)/);
  assert.doesNotMatch(block.text, /https:/);
});

test("a part that shows one of iOS's own screens (a file preview) is named with why, never drawn as its empty frame", () => {
  const root = project({
    "App/Components/Preview.swift": "import SwiftUI\nimport QuickLook\nstruct FileLook: View {\n  let url: URL\n  var body: some View { ZStack { NativeLook(url: url); Text(\"x\") } }\n}\nprivate struct NativeLook: UIViewControllerRepresentable {\n  let url: URL\n  func makeUIViewController(context: Context) -> QLPreviewController { QLPreviewController() }\n  func updateUIViewController(_ controller: QLPreviewController, context: Context) {}\n}\nstruct Plain: View { var body: some View { Text(\"p\") } }\n",
  });
  const catalog = swiftCatalog(root, indexOf(root));
  assert.deepEqual(catalog.parts.map((one) => one.name), ["Plain"]);
  assert.match(catalog.left.find((one) => one.part === "FileLook").why, /iOS's own file preview \(Quick Look\), which the system draws outside the app/);
});

test("a part the plan no longer holds leaves the tab even when no other part changed", async () => {
  const root = project({ "App/A.swift": "a" });
  const canvasDir = path.join(root, "design-canvas");
  const out = path.join(canvasDir, "shots", "_system");
  mkdirSync(path.join(out, "gone"), { recursive: true });
  const entry = (id) => ({ id, name: id, group: "Other", source: "App/A.swift", stamp: `s-${id}`, blocks: [{ id: "variants", title: "Variants", rows: [{ id: "default", label: "Default" }], columns: [{ id: "default", label: "Default" }], cells: { "variants/default/default": { w: 4, h: 4, hash: "h" } } }] });
  writeFileSync(path.join(out, "manifest.json"), JSON.stringify({ builtAt: "x", sets: [entry("a"), entry("gone")] }));
  writeFileSync(path.join(canvasDir, "generated", "system-plan.json"), JSON.stringify({ specimen: "native", sets: [{ id: "a", name: "a", group: "Other", source: "App/A.swift", kind: "view", stamp: "s-a", columns: ["default"], variants: [{ id: "default", label: "Default", screens: [], replay: true }] }] }));
  const lines = [];
  const result = await captureSystemOnDevice({ root, canvasDir, settings: {}, adapter: { platform: "ios", file: "ios.mjs" }, driver: { drawingApp: () => assert.fail("nothing is drawn"), close: async () => {} }, device: { scale: async () => ({ ok: true, scale: 3 }) }, argv: ["--skip-unchanged"], review: false, log: (line) => lines.push(line), err: (line) => lines.push(line) });
  assert.equal(result.code, 0, lines.join("\n"));
  const manifest = JSON.parse(readFileSync(path.join(out, "manifest.json"), "utf8"));
  assert.deepEqual(manifest.sets.map((one) => one.id), ["a"]);
  assert.equal(existsSync(path.join(out, "gone")), false);
});

test("the design code by meaning: a token declared twice is one row, a color-only text modifier is a text color, sizes are dimensions", async () => {
  const { sizeAxis } = await import("../ios/samples.mjs");
  const root = project({
    ...APP,
    "App/Design/Colors.swift": "import SwiftUI\nextension Color {\n  static let red600 = DesignTokens.red600\n  static let peach = Color(red: 0.76, green: 0.13, blue: 0.13)\n}\nextension View {\n  func redText() -> some View { self.foregroundColor(.red600) }\n  func titleStyle() -> some View { self.font(DesignTokens.title).foregroundColor(.red600) }\n}\n",
  });
  const { tokens, duplicates } = swiftTokens(root, { compiled: null });
  assert.deepEqual(duplicates.map((one) => [one.token, one.again]), [["DesignTokens.red600", "Color.red600"]]);
  assert.equal(tokens.filter((one) => one.name === "red600").length, 1, "one row");
  assert.deepEqual(tokens.find((one) => one.name === "red600").also, ["Color.red600"]);
  const redText = tokens.find((one) => one.name === "redText");
  assert.equal(redText.group, "Colors");
  assert.equal(redText.textColor, true);
  assert.equal(tokens.find((one) => one.name === "titleStyle").group, "Text styles");
  assert.equal(tokenView(redText), 'DesignCanvasToken.text(Text("The quick brown fox jumps").redText())');
  assert.equal(sizeAxis("buttonHeight"), ".vertical");
  assert.equal(sizeAxis("cardMaxWidth"), ".horizontal");
  assert.equal(sizeAxis("iconSizeSmall"), ".square");
  assert.equal(tokenView({ group: "Sizes", name: "buttonHeight", ref: "DesignTokens.buttonHeight" }), "DesignCanvasToken.dimension(CGFloat(DesignTokens.buttonHeight), axis: .vertical)");
  assert.equal(tokenView({ group: "Spacing", name: "spacing8", ref: "DesignTokens.spacing8" }), "DesignCanvasToken.dimension(CGFloat(DesignTokens.spacing8), axis: .horizontal)");
  const { tokenItems } = await import("../ios/token-cleanup.mjs");
  const items = tokenItems({ tokens, duplicates, sources: [{ file: "App/Views/Home.swift", text: "Text(\"a\").foregroundColor(Color(red: 1, green: 0, blue: 0)).padding(DesignTokens.spacing8)" }] });
  const kinds = items.map((one) => one.kind);
  assert.ok(kinds.includes("names") && kinds.includes("alike") && kinds.includes("unused") && kinds.includes("copies"), kinds.join(","));
  assert.match(items.find((one) => one.kind === "alike").title, /(?:red600 and peach|peach and red600) are the same color/);
  assert.ok(items.every((one) => one.id.startsWith("tokens-") && Array.isArray(one.pictures) && Array.isArray(one.files)));
});

test("every part has a group by its role, never Other; a style's label is the one the app writes, a modifier is drawn on its first caller", async () => {
  const { roleGroup, styleLabelOf } = await import("../ios/catalog.mjs");
  assert.equal(roleGroup("BottomTabBar", "", null), "Navigation");
  assert.equal(roleGroup("WorkInProgressView", "", null), "Empty and status states");
  assert.equal(roleGroup("PaginationDots", "", null), "Carousels and paging");
  assert.equal(roleGroup("RecordWithInterpretation", "VStack { RecordCard(x: 1) }", null), "Cards");
  assert.equal(roleGroup("Thing", "VStack { Text(\"a\"); Image(\"b\") }", null), "Layout");
  assert.notEqual(roleGroup("Anything", "", null), "Other");
  const root = project({
    "App/Design/Primary.swift": "import SwiftUI\nstruct PrimaryStyle: ButtonStyle {\n  func makeBody(configuration: Configuration) -> some View { configuration.label.padding() }\n}\nstruct Glow: ViewModifier {\n  func body(content: Content) -> some View { content.shadow(color: .red, radius: 4) }\n}\nextension View { func glow() -> some View { modifier(Glow()) } }\n",
    "App/Components/Pay.swift": "import SwiftUI\nstruct PayButton: View {\n  let title: String\n  var body: some View {\n    Button(action: {}) {\n      Text(title)\n        .font(.headline) // the label's own look\n        .foregroundColor(.white)\n    }\n    .buttonStyle(PrimaryStyle())\n    .glow()\n  }\n}\n",
  });
  const index = indexOf(root);
  const catalog = swiftCatalog(root, index);
  const style = catalog.parts.find((one) => one.name === "PrimaryStyle");
  assert.equal(styleLabelOf(root, style, { selfContained }), 'Text("Continue").font(.headline) .foregroundColor(.white)');
  const ctx = { enums: swiftEnums(root), types: swiftTypes(root), literals: literalTable(index), styleLabel: (part) => styleLabelOf(root, part, { selfContained }), catalog };
  assert.match(draftBlock(style, ctx).text, /Button\(action: \{\}\) \{ Text\("Continue"\)\.font\(\.headline\) \.foregroundColor\(\.white\) \}\.buttonStyle\(PrimaryStyle\(\)\)/);
  const glow = draftBlock(catalog.parts.find((one) => one.name === "Glow"), ctx);
  assert.match(glow.text, /drawn through PayButton/);
  assert.match(glow.text, /DesignCanvasSamples\.payButtonDefault\(s\)/);
  assert.equal(catalog.parts.every((one) => one.group !== "Other"), true);
});

test("the design code's Cleanup items in the shape the web side writes: kind tokens, a finding, the tokens, the hand-written uses", async () => {
  const { tokenFindings } = await import("../ios/token-cleanup.mjs");
  const root = project({ ...APP, "App/Design/Colors.swift": "import SwiftUI\nextension Color {\n  static let red600 = DesignTokens.red600\n  static let peach = Color(red: 0.76, green: 0.13, blue: 0.13)\n  static let blue = Color(red: 0.1, green: 0.3, blue: 0.7)\n}\n" });
  const { tokens, duplicates } = swiftTokens(root, { compiled: null });
  const items = tokenFindings({ tokens, duplicates, sources: [{ file: "App/Views/Home.swift", text: "Text(\"a\").foregroundColor(Color(red: 1, green: 0, blue: 0))" }] });
  const findings = items.map((one) => one.finding);
  for (const want of ["defined-twice", "same-value", "unused", "hard-coded"]) assert.ok(findings.includes(want), `${want} in ${findings}`);
  for (const one of items) {
    assert.equal(one.kind, "tokens");
    assert.deepEqual(one.pictures, []);
    assert.ok(Array.isArray(one.uses) && Array.isArray(one.files) && one.id.startsWith("tokens-"));
  }
  const twice = items.find((one) => one.finding === "defined-twice");
  assert.deepEqual(twice.tokens.map((one) => one.name), ["DesignTokens.red600", "Color.red600"]);
  assert.equal(twice.tokens[0].kind, "color");
  assert.deepEqual(items.find((one) => one.finding === "hard-coded").uses[0], { file: "App/Views/Home.swift", line: 1, text: "Color(red: 1, green: 0, blue: 0)", value: "Color(red: 1, green: 0, blue: 0)" });
});

test("a phone app's Design System says it is drawn on the phone, a tablet-only app's on the tablet", async () => {
  const { systemDevice } = await import("../system-capture-device.mjs");
  assert.equal(systemDevice({ devices: { phone: { touch: true, only: true } } }), "phone");
  assert.equal(systemDevice({}), "phone");
  assert.equal(systemDevice({ devices: { tablet: { only: true } } }), "tablet");
  assert.equal(systemDevice({ devices: { tablet: {} } }), "tablet");
});

test("a run made with another tool keeps a card's earlier pictures only when the part's own code changed; old records are dropped", async () => {
  const { keepSystemPrevious, readSystemPrevious, partChanged } = await import("../previous-pictures.mjs");
  const root = project({});
  const canvasDir = path.join(root, "design-canvas");
  const shots = path.join(canvasDir, "shots", "_system", "a");
  mkdirSync(shots, { recursive: true });
  writeFileSync(path.join(shots, "variants--default--default.png"), encodePng(blank(4, 4)));
  const card = (hash, code) => ({ id: "a", code, blocks: [{ id: "variants", cells: { "variants/default/default": { w: 4, h: 4, hash } } }] });
  assert.equal(partChanged(card("x", "c1"), card("y", "c1")), false);
  assert.equal(partChanged(card("x", "c1"), card("y", "c2")), true);
  const same = keepSystemPrevious({ canvasDir, before: [card("x", "c1")], after: [card("y", "c1")], replacing: new Set(["a"]), toolChanged: true, tool: "t2" });
  assert.deepEqual(same.set, [], "new pictures of an unchanged part (a new tool, new samples) are no before");
  const changed = keepSystemPrevious({ canvasDir, before: [card("x", "c1")], after: [card("y", "c2")], replacing: new Set(["a"]), toolChanged: true, tool: "t2" });
  assert.deepEqual(changed.set, ["a"]);
  assert.equal(readSystemPrevious(canvasDir).sets.a.code, "c1");
  const now = blank(4, 4);
  paint(now, { x: 0, y: 0, w: 4, h: 4 }, [200, 30, 30]);
  writeFileSync(path.join(shots, "variants--default--default.png"), encodePng(now));
  const kept = keepSystemPrevious({ canvasDir, before: [card("y", "c2")], after: [card("y", "c2")], replacing: new Set(), dropUntooled: true });
  assert.deepEqual(kept.removed, [], "a record made by this rule stays while its change waits");
  const { writeFileSync: write } = await import("node:fs");
  write(path.join(canvasDir, "shots", "_system-previous", "index.json"), JSON.stringify({ sets: { a: { hash: "x", current: "y", cells: [] } } }));
  const old = keepSystemPrevious({ canvasDir, before: [card("y", "c2")], after: [card("y", "c2")], replacing: new Set(), dropUntooled: true });
  assert.deepEqual(old.removed, ["a"], "a record kept before the rule, for no change of the part, is dropped");
  const sameTool = keepSystemPrevious({ canvasDir, before: [card("y", "c2")], after: [card("z", "c2")], replacing: new Set(["a"]) });
  assert.deepEqual(sameTool.set, ["a"], "with the same tool a new picture is the app's look changing: kept");
});
