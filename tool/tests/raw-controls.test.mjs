/**
 * The raw-control tables (`tool/lang/raw-controls.mjs`) and the component index's language seam (`components.mjs`): which
 * hand-drawn controls count as a job done with no part, per platform; the walk's skipped native folders; an adapter's
 * `sourceIndex` merged in for languages other than TSX; and the Next path's index unchanged apart from its version.
 *
 *   node --test tool/tests/raw-controls.test.mjs
 *
 * Everything runs in throwaway project folders. With CANVAS_TEST_PROJECT set, one test also builds the index of that project
 * (read only: the cache is written to a throwaway file) with and without its detected adapter.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { buildIndex, hardCodedCopies, INDEX_VERSION, loadIndex, lookalikes, RAW_TAG_JOB, rawSites, walkComponentFiles } from "../components.mjs";
import { isNeverDesign } from "../component-exports.mjs";
import { codeOf, countRaw, languageOf, RAW_CONTROLS, rawTableFor } from "../lang/raw-controls.mjs";
import { adapterFor } from "../platforms/index.mjs";

const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
function project(files) {
  const root = mkdtempSync(path.join(tmpdir(), "raw-controls-"));
  made.push(root);
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    writeFileSync(path.join(root, rel), text);
  }
  return root;
}

/* The jobs components.mjs knows (its KINDS table): every table entry must name one of them. */
const JOBS = ["button", "menu", "dialog", "sheet", "pill or badge", "text field", "select", "tabs", "card", "toggle", "tooltip", "table"];

/* ------------------------------------------------------------------ the tables */

test("the web table is today's raw tags, in today's order, and components.mjs still exports it as RAW_TAG_JOB", () => {
  const today = { button: "button", dialog: "dialog", input: "text field", select: "select", table: "table", textarea: "text field" };
  assert.deepEqual(RAW_CONTROLS.web, today);
  assert.deepEqual(Object.keys(RAW_CONTROLS.web), Object.keys(today));
  assert.deepEqual(RAW_TAG_JOB, today);
  assert.deepEqual(Object.keys(RAW_TAG_JOB), Object.keys(today));
});

test("every table names only known jobs, and one name means one job on every platform", () => {
  const seen = {};
  for (const [family, table] of Object.entries(RAW_CONTROLS)) {
    for (const [name, job] of Object.entries(table)) {
      assert.ok(JOBS.includes(job), `${family}: ${name} -> ${job}`);
      if (seen[name]) assert.equal(job, seen[name], `${name} is ${seen[name]} elsewhere`);
      seen[name] = job;
    }
  }
  assert.equal(RAW_CONTROLS["react-native"].Pressable, "button");
  assert.equal(RAW_CONTROLS["react-native"].TouchableOpacity, "button");
  assert.equal(RAW_CONTROLS["react-native"].TextInput, "text field");
  assert.equal(RAW_CONTROLS["react-native"].Switch, "toggle");
  assert.equal(RAW_CONTROLS["react-native"].Modal, "dialog");
  for (const [name, job] of Object.entries({ Button: "button", TextField: "text field", SecureField: "text field", Picker: "select", Toggle: "toggle", Menu: "menu", ".sheet": "sheet", ".alert": "dialog", Table: "table", List: "table" }))
    assert.equal(RAW_CONTROLS.swiftui[name], job, `SwiftUI ${name}`);
  for (const [name, job] of Object.entries({ UIButton: "button", UITextField: "text field", UISwitch: "toggle" })) assert.equal(RAW_CONTROLS.uikit[name], job, `UIKit ${name}`);
  for (const [name, job] of Object.entries({ Button: "button", TextField: "text field", OutlinedTextField: "text field", Switch: "toggle", AlertDialog: "dialog" }))
    assert.equal(RAW_CONTROLS.compose[name], job, `Compose ${name}`);
  for (const [name, job] of Object.entries({ ElevatedButton: "button", TextButton: "button", TextField: "text field", Switch: "toggle", AlertDialog: "dialog" }))
    assert.equal(RAW_CONTROLS.flutter[name], job, `Flutter ${name}`);
});

test("the table a platform reads: web is today's; React Native adds its controls; each native platform its own language", () => {
  assert.deepEqual(rawTableFor("web"), { jsx: RAW_CONTROLS.web, markup: RAW_CONTROLS.web });
  assert.deepEqual(rawTableFor(undefined), rawTableFor("web"), "no platform known: today's table");
  const rn = rawTableFor("react-native").jsx;
  assert.equal(rn.button, "button", "a web tag in an RN file still counts, as today");
  assert.equal(rn.Pressable, "button");
  assert.deepEqual(Object.keys(rawTableFor("ios")), ["swift"]);
  assert.equal(rawTableFor("ios").swift.UIButton, "button");
  assert.equal(rawTableFor("ios").swift.Toggle, "toggle");
  assert.deepEqual(Object.keys(rawTableFor("android")), ["kotlin"]);
  assert.deepEqual(Object.keys(rawTableFor("flutter")), ["dart"]);
});

test("an adapter's rawControls replaces the table, in the registry's job-to-names shape (`field` read as a text field)", () => {
  const table = rawTableFor("android", { rawControls: { button: ["Clickable", "MaterialButton"], field: ["EditText"] } });
  assert.deepEqual(table, { kotlin: { Clickable: "button", MaterialButton: "button", EditText: "text field" } });
  assert.throws(() => rawTableFor("android", { rawControls: { gizmo: ["X"] } }), /gizmo/);
});

test("languageOf: by extension; files nothing reads give null", () => {
  assert.equal(languageOf("a/b.tsx"), "jsx");
  assert.equal(languageOf("a/b.jsx"), "jsx");
  assert.equal(languageOf("V.swift"), "swift");
  assert.equal(languageOf("V.kt"), "kotlin");
  assert.equal(languageOf("lib/v.dart"), "dart");
  assert.equal(languageOf("a.vue"), "markup");
  assert.equal(languageOf("a.svelte"), "markup");
  assert.equal(languageOf("a.component.html"), "markup");
  assert.equal(languageOf("lib/x.ts"), null);
});

/* ------------------------------------------------------------------ counting */

test("JSX counting is today's rawSites, and React Native controls are counted by tag", () => {
  const text = `// <button> in a comment\nexport function A() {\n  return <div><button /><input/><textarea>x</textarea><Pressable onPress={go}><Text /></Pressable><TouchableOpacity>\n<Switch value /><Modal visible><Button /></Modal></div>;\n}\n`;
  assert.deepEqual(countRaw(text, RAW_CONTROLS.web, "jsx"), rawSites(text));
  assert.deepEqual(rawSites(text), { button: 1, input: 1, textarea: 1 });
  /* A pressable is a button only around a single text label: the unclosed TouchableOpacity wraps no label. */
  assert.deepEqual(countRaw(text, rawTableFor("react-native").jsx, "jsx"), { button: 1, input: 1, textarea: 1, Pressable: 1, Switch: 1, Modal: 1 });
});

test("Swift: calls and trailing closures count; declarations, members, types, strings and comments do not", () => {
  const swift = [
    "// Button(\"in a comment\")",
    "/* Toggle(isOn: $x) /* nested */ still a comment */",
    "struct Button: View { var body: some View { Text(\"Button(\") } }",
    "func TextField() {}",
    "let label = \"Picker(\"",
    "let kind: Button<Text>? = nil",
    "var body: some View {",
    "  Button(\"Pay\") { pay() }",
    "  Button { pay() } label: { Text(\"Go\") }",
    "  Toggle(isOn: $on) { Text(\"On\") }",
    "  List { Text(\"x\") }",
    "  shared.Menu(x)",
    "  UIButton(type: .system)",
    "  .sheet(isPresented: $open) { Sheet() }",
    "  .alert(\"Sure?\", isPresented: $ask) {}",
    "  let note = \"\"\"",
    "  Button(",
    "  \"\"\"",
    "}",
  ].join("\n");
  assert.deepEqual(countRaw(swift, rawTableFor("ios").swift, "swift"), { Button: 2, Toggle: 1, List: 1, ".sheet": 1, ".alert": 1, UIButton: 1 });
});

test("Kotlin and Dart: calls and named constructors count; a project's own declaration of the name does not", () => {
  const kotlin = `@Composable\nfun Button(onClick: () -> Unit) {}\nfun Screen() {\n  Button(onClick = {}) { Text("Pay") }\n  OutlinedTextField(value = v, onValueChange = {})\n  Switch(checked = on, onCheckedChange = {})\n  val s = "AlertDialog("\n}\n`;
  assert.deepEqual(countRaw(kotlin, rawTableFor("android").kotlin, "kotlin"), { Button: 1, OutlinedTextField: 1, Switch: 1 });
  const dart = `class TextButton extends StatelessWidget {}\nWidget build(c) => Column(children: [\n  ElevatedButton(onPressed: go, child: Text('Pay')),\n  const ElevatedButton.icon(onPressed: null, icon: x, label: y),\n  TextField(decoration: d),\n  Text('Switch('),\n]);\n`;
  assert.deepEqual(countRaw(dart, rawTableFor("flutter").dart, "dart"), { ElevatedButton: 2, TextField: 1 });
});

test("codeOf blanks comments and string contents and keeps every line", () => {
  const text = `a("b") // c\n/* d\ne */ f('g')\n"""\nh\n"""`;
  const out = codeOf(text);
  assert.equal(out.split("\n").length, text.split("\n").length);
  assert.ok(!/[bcdegh]/.test(out.replace(/\bf\b/, "")), out);
  assert.match(out, /^a\(/);
});

/* ------------------------------------------------------------------ the walk */

test("the walk skips native shells and tool caches, never a web route that happens to be named ios or android", () => {
  const root = project({
    "app/page.tsx": "export default function Page() { return <div />; }\n",
    "app/ios/page.tsx": "export default function IosPage() { return <div />; }\n",
    "components/android/promo.tsx": "export function Promo() { return <div />; }\n",
    "ios/Podfile": "platform :ios\n",
    "ios/App/Shell.tsx": "export function Shell() { return <div />; }\n",
    "android/build.gradle": "",
    "android/app/Gen.tsx": "export function Gen() { return <div />; }\n",
    "mobile/ios/App/App.xcodeproj/project.pbxproj": "",
    "mobile/ios/App/Cap.tsx": "export function Cap() { return <div />; }\n",
    "Pods/Lib/X.tsx": "export function X() { return <div />; }\n",
    ".expo/web/E.tsx": "export function E() { return <div />; }\n",
    ".dart_tool/D.tsx": "export function D() { return <div />; }\n",
    ".gradle/G.tsx": "export function G() { return <div />; }\n",
    "build/B.tsx": "export function B() { return <div />; }\n",
  });
  const { files, folders } = walkComponentFiles(root);
  assert.deepEqual(files, ["app/ios/page.tsx", "app/page.tsx", "components/android/promo.tsx"]);
  for (const skipped of ["ios", "android", "mobile/ios", "Pods", ".expo", ".dart_tool", ".gradle", "build"]) assert.ok(!folders.includes(skipped), skipped);
  assert.ok(folders.includes("app/ios"));
});

test("isNeverDesign also leaves out the native tool caches", () => {
  for (const one of ["ios/Pods/A/x.tsx", "Pods/x.tsx", ".expo/x.tsx", "a/.dart_tool/x.dart", ".gradle/x.kt"]) assert.equal(isNeverDesign(one), true, one);
  for (const one of ["app/ios/page.tsx", "components/x.tsx", "lib/pods.ts"]) assert.equal(isNeverDesign(one), false, one);
});

/* ------------------------------------------------------------------ the index */

const RN_FILES = {
  "components/button.tsx": `import { Pressable, Text } from "react-native";\nexport function Button({ title }) {\n  return <Pressable><Text>{title}</Text></Pressable>;\n}\n`,
  "components/row-toggle.tsx": `import { Switch } from "react-native";\nexport function RowToggle() {\n  return <Switch />;\n}\n`,
  "app/index.tsx": `import { Button } from "@/components/button";\nimport { Pressable, Text, TouchableOpacity, TextInput, Modal } from "react-native";\nexport default function Home() {\n  return <><Button title="a" /><Pressable onPress={go}><Text>Go</Text></Pressable><TouchableOpacity><Text>Skip</Text></TouchableOpacity><Pressable onPress={back} /><TextInput /><Modal visible /></>;\n}\n`,
  "app/settings.tsx": `import { Pressable, Text } from "react-native";\nexport default function Settings() {\n  return <Pressable><Text>Save</Text></Pressable>;\n}\n`,
};

test("the index version is bumped once", () => {
  assert.equal(INDEX_VERSION, 11);
});

test("a Next project's index: web tags only, no table recorded, and the same with or without its detected adapter", async () => {
  const root = project({
    "package.json": JSON.stringify({ dependencies: { next: "15.0.0", react: "19.0.0" } }),
    "components/ui/button.tsx": "export function Button() { return <button />; }\n",
    "app/page.tsx": `import { Button } from "@/components/ui/button";\nexport default function Page() { return <div><Button /><button /><Pressable /></div>; }\n`,
  });
  const plain = buildIndex({ root, registry: null });
  const adapter = await adapterFor(root);
  assert.equal(adapter.platform, "web");
  const withAdapter = buildIndex({ root, registry: null, adapter });
  assert.equal(plain.version, 11);
  assert.equal("rawJobs" in plain, false);
  assert.deepEqual(plain.raw, { "app/page.tsx": { button: 1 }, "components/ui/button.tsx": { button: 1 } });
  const { builtAt: _a, ...one } = plain;
  const { builtAt: _b, ...two } = withAdapter;
  assert.deepEqual(two, one);
});

test("a React Native project counts its raw controls, and look-alikes and hard-coded copies read them by job", () => {
  const root = project({ "package.json": JSON.stringify({ dependencies: { expo: "54.0.0", "react-native": "0.81.0", "expo-router": "6.0.0" } }), ...RN_FILES });
  const index = buildIndex({ root, registry: null, adapter: { platform: "react-native" } });
  /* The childless Pressable is not a button: only the two around a single text label count. */
  assert.deepEqual(index.raw["app/index.tsx"], { Pressable: 1, TouchableOpacity: 1, TextInput: 1, Modal: 1 });
  assert.deepEqual(index.raw["components/button.tsx"], { Pressable: 1 });
  assert.equal(index.rawJobs.Pressable, "button");
  assert.equal(index.rawJobs.button, "button");

  const button = lookalikes(index).find((one) => one.kind === "button");
  assert.deepEqual(button.raw, { sites: 3, files: 2 }, "the shared Button's own Pressable is not a copy");
  assert.ok(button.rawNames.includes("Pressable") && button.rawNames.includes("TouchableOpacity"));
  assert.equal(button.tag, "button");
  const toggle = lookalikes(index).find((one) => one.kind === "toggle");
  assert.deepEqual(toggle.raw, { sites: 0, files: 0 }, "RowToggle is the shared toggle; its own Switch is not a copy");

  const copies = hardCodedCopies(index);
  assert.deepEqual(copies["components/button.tsx"], { job: "button", part: "Button", count: 3, files: [{ file: "app/index.tsx", count: 2 }, { file: "app/settings.tsx", count: 1 }] });
});

const SWIFT = {
  "Sources/PrimaryButton.swift": "// The one primary action.\n// 2026-01-02: one primary per screen.\nstruct PrimaryButton: View {\n  var body: some View { Button(\"x\") {} }\n}\n",
  "Sources/Checkout.swift": "struct Checkout: View {\n  var body: some View {\n    PrimaryButton()\n    Button(\"Pay\") {}\n    Toggle(isOn: $a) {}\n    .sheet(isPresented: $b) {}\n  }\n}\n",
  "web/Widget.tsx": "export function Widget() { return <button />; }\n",
};

function swiftAdapter(extra = {}) {
  return {
    platform: "ios",
    sourceIndex(root, ctx) {
      assert.equal(ctx.platform, "ios");
      assert.equal(typeof ctx.rawTable.swift, "object");
      return {
        components: {
          "Sources/PrimaryButton.swift": { exports: ["PrimaryButton"], importers: 1, importedBy: ["Sources/Checkout.swift"], imports: [], draws: ["Button"], props: {} },
          "web/Widget.tsx": { exports: ["NotTheWalks"] },
        },
        raw: { "Sources/PrimaryButton.swift": { Button: 1 } },
        files: ["Sources/PrimaryButton.swift", "Sources/Checkout.swift"],
        folders: ["Sources"],
      };
    },
    ...extra,
  };
}

test("an adapter's sourceIndex adds its languages' parts, filled in, and its files' raw controls are counted by language", () => {
  const root = project(SWIFT);
  const index = buildIndex({ root, registry: null, adapter: swiftAdapter() });
  const part = index.components["Sources/PrimaryButton.swift"];
  assert.deepEqual(part.exports, ["PrimaryButton"]);
  assert.equal(part.importers, 1);
  assert.equal(part.folder, "Sources");
  assert.equal(part.approved, false);
  assert.equal(part.doc, "The one primary action.");
  assert.equal(part.decisions[0].at, "2026-01-02");
  assert.equal(part.example, null);
  assert.deepEqual(index.components["web/Widget.tsx"].exports, ["Widget"], "a TSX file stays the walk's");
  assert.deepEqual(index.raw["Sources/PrimaryButton.swift"], { Button: 1 }, "the adapter's own count wins");
  assert.deepEqual(index.raw["Sources/Checkout.swift"], { Button: 1, Toggle: 1, ".sheet": 1 });
  assert.ok(index.files["Sources/Checkout.swift"] > 0 && index.folders.Sources > 0, "the adapter's files and folders are cache keys");
  assert.equal(index.counts.files, 2);
  assert.equal(index.rawJobs.Toggle, "toggle");
  const button = lookalikes(index).find((one) => one.kind === "button");
  /* Checkout's Button, and the TSX file's <button> (TSX is still read with the web tags); PrimaryButton's own is not a copy. */
  assert.deepEqual(button.raw, { sites: 2, files: 2 });
  assert.deepEqual(index.raw["web/Widget.tsx"], { button: 1 });
});

test("an async sourceIndex goes through loadIndex; buildIndex says so instead of indexing half the project", async () => {
  const root = project(SWIFT);
  const sync = swiftAdapter();
  const adapter = { ...sync, sourceIndex: async (r, ctx) => sync.sourceIndex(r, ctx) };
  assert.throws(() => buildIndex({ root, registry: null, adapter }), /loadIndex/);
  /* Where a project keeps it: inside the canvas folder the walk skips, made before the first build as install makes it. */
  mkdirSync(path.join(root, "design-canvas", "rounds"), { recursive: true });
  const cachePath = path.join(root, "design-canvas", "rounds", "components.json");
  const index = await loadIndex({ root, canvasDir: path.join(root, "design-canvas"), cachePath, adapter });
  assert.deepEqual(index.raw["Sources/Checkout.swift"], { Button: 1, Toggle: 1, ".sheet": 1 });
  assert.ok(existsSync(cachePath));

  /* Edited Swift file: the cache no longer holds. */
  let calls = 0;
  const counted = { ...adapter, sourceIndex: async (r, ctx) => (calls++, sync.sourceIndex(r, ctx)) };
  await loadIndex({ root, canvasDir: path.join(root, "design-canvas"), cachePath, adapter: counted });
  assert.equal(calls, 0, "fresh cache: nothing rebuilt");
  const later = new Date(Date.now() + 5000);
  utimesSync(path.join(root, "Sources", "Checkout.swift"), later, later);
  await loadIndex({ root, canvasDir: path.join(root, "design-canvas"), cachePath, adapter: counted });
  assert.equal(calls, 1, "edited Swift file: rebuilt");
});

test("loadIndex finds the project's adapter itself when none is passed", async () => {
  const root = project({ "package.json": JSON.stringify({ dependencies: { expo: "54.0.0", "react-native": "0.81.0" } }), ...RN_FILES });
  const index = await loadIndex({ root, canvasDir: path.join(root, "design-canvas"), cachePath: path.join(root, "cache", "c.json") });
  assert.equal(index.rawJobs?.Pressable, "button", "the skill's React Native adapter file is found: the React Native table");
  /* The same project once its adapter file exists: the React Native table. */
  const dir = project({ "react-native.mjs": "export const capabilities = {};\n" });
  const adapter = await adapterFor(root, { dir });
  const withFile = await loadIndex({ root, canvasDir: path.join(root, "design-canvas"), cachePath: path.join(root, "cache", "with-file.json"), adapter });
  assert.equal(withFile.rawJobs?.Pressable, "button");
});

test("the test project's index is the same with its detected adapter as with none (Next path)", { skip: !process.env.CANVAS_TEST_PROJECT && "CANVAS_TEST_PROJECT not set" }, async () => {
  const root = process.env.CANVAS_TEST_PROJECT;
  const adapter = await adapterFor(root);
  assert.equal(adapter.platform, "web");
  const { builtAt: _a, ...plain } = buildIndex({ root, registry: null });
  const { builtAt: _b, ...seen } = buildIndex({ root, registry: null, adapter });
  assert.equal("rawJobs" in plain, false);
  assert.deepEqual(seen, plain);
  for (const sites of Object.values(plain.raw)) for (const name of Object.keys(sites)) assert.ok(name in RAW_CONTROLS.web, name);
});
