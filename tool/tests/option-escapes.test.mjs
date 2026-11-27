/**
 * The option check's escapes on every stack but plain web (plain web: option-escapes-plain.test.mjs), each one a case that an
 * independent review showed passing while the option was a drawing over the real screen, or a part of its own:
 *
 *   - a bespoke marker counts only as a comment, only for the control on its own line or the next code line, only in the file
 *     that holds it, and never for a control drawn many times by a list; the product-edit guard reads it the same way;
 *   - iOS: the app's own style modifier excuses the control it is applied to, never every raw control of that job in the file;
 *   - React, React Native, Vue, Svelte, Angular, iOS, Android and Flutter refuse what plain web refuses whatever bespoke says:
 *     a stylesheet of its own, an inline style that positions or paints, a class the product does not have, a hand-drawn
 *     interactive element, a picture carried as data, and a stylesheet or picture imported from the exploration folder.
 *
 * The .tsx parts need a project with typescript (`CANVAS_TEST_PROJECT`).
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

import * as guard from "../copies-guard.mjs";
import { lintSwiftOption } from "../ios/options.mjs";
import { lintOption, projectTypescript } from "../option-lint.mjs";
import * as android from "../platforms/android.mjs";
import { adapterFor } from "../platforms/index.mjs";
import * as plain from "../platforms/web-plain.mjs";

const { copiesVerdict, excusedUses } = guard;
const HERE = path.dirname(fileURLToPath(import.meta.url));
const TOOL = path.dirname(HERE);
const SKILL = path.dirname(TOOL);
const TS_FROM = process.env.CANVAS_TEST_PROJECT && path.join(process.env.CANVAS_TEST_PROJECT, "node_modules", "typescript");
const withTs = TS_FROM && existsSync(TS_FROM) ? test : (name, run) => test(name, { skip: "set CANVAS_TEST_PROJECT to a project with typescript" }, run);

const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
function project(files = {}) {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "option-escapes-")));
  made.push(root);
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    writeFileSync(path.join(root, rel), text);
  }
  return root;
}
const lines = (text, at) => text.slice(0, at).split("\n").length;

/* ------------------------------------------------------------------ the shared bespoke rule */

test("a marker counts only as a comment: inside a string or in a comment's words it excuses nothing", () => {
  const inString = `const why = "// design-canvas:bespoke a round shutter over video";\n<button>Shoot</button>\n`;
  assert.equal(excusedUses(inString, [{ line: 2 }]).size, 0, "a marker written in a string is copy, not a comment");
  const template = "const page = `\n// design-canvas:bespoke a round shutter over video\n<button>Shoot</button>`;\n";
  assert.equal(excusedUses(template, [{ line: 3 }]).size, 0, "a // line inside a template string is the string's text");
  const real = `// design-canvas:bespoke a round shutter over video\n<button>Shoot</button>\n`;
  assert.equal(excusedUses(real, [{ line: 2 }]).size, 1);
  const html = `<!-- design-canvas:bespoke a round shutter over video -->\n<button>Shoot</button>\n`;
  assert.equal(excusedUses(html, [{ line: 2 }], { lang: "markup" }).size, 1, "an HTML comment in markup");
});

test("a marker excuses only the control on its own line or the next code line, never one further down", () => {
  const far = `// design-canvas:bespoke a round shutter over video\nexport function Shutter() {\n  return <button />;\n}\n`;
  assert.equal(excusedUses(far, [{ line: 3 }]).size, 0, "a marker at the top of a file no longer reaches a control lines below");
  const two = `// design-canvas:bespoke one\n// design-canvas:bespoke a second marker here\nconst a = 1;\nconst b = 2;\n<button />\n<button />\n`;
  assert.equal(excusedUses(two, [{ line: 5 }, { line: 6 }]).size, 0, "markers at the top excuse nothing anywhere");
  const above = `const a = 1;\n// design-canvas:bespoke a round shutter over video\n\n<button />\n<button />\n`;
  assert.deepEqual([...excusedUses(above, [{ line: 4 }, { line: 5 }])].map((one) => one.line), [4], "a blank line between is no code line");
  const same = `<button /> {/* design-canvas:bespoke a round shutter over video */}\n<button />\n`;
  assert.deepEqual([...excusedUses(same, [{ line: 1 }, { line: 2 }])].map((one) => one.line), [1]);
});

test("plain web: a marker names the control written beside it in code, with its classes written out", () => {
  const { bespokeControls } = plain;
  assert.deepEqual(bespokeControls("// design-canvas:bespoke a one-off <button> for the shutter\nconst x = 1;\n"), [], "a tag in the comment's own words is no control");
  assert.deepEqual(bespokeControls('// design-canvas:bespoke a round shutter over video\nconst b = `<button class="${cls}">Go</button>`;\n'), [], "a class not written out excuses nothing");
  assert.deepEqual(bespokeControls('// design-canvas:bespoke a round shutter over video\nconst b = `<button class="shutter">Go</button>`;\n'), [{ tag: "button", classes: ["shutter"] }]);
  assert.deepEqual(bespokeControls('const s = "// design-canvas:bespoke a round shutter over video";\nconst b = `<button>Go</button>`;\n'), [], "a marker in a string");
});

test("the product-edit guard reads a marker per control: a new product file with a marker at its top and raw buttons is refused", () => {
  const shared = { button: { set: { id: "button", name: "Button", source: "src/ui/Button.tsx" }, file: "src/ui/Button.tsx", under: [] } };
  const look = `// design-canvas:bespoke the Penny look, drawn for the exploration\nexport function LookPenny() {\n  return (\n    <main>\n      <button className="s-row">Rent</button>\n      <button className="s-row">Food</button>\n    </main>\n  );\n}\n`;
  const verdict = copiesVerdict({ rel: "src/LookPenny.tsx", before: "", after: look, shared, index: {} });
  assert.notEqual(verdict.message, null, "the marker at the top excuses neither button");
  assert.deepEqual(verdict.refused.map((one) => one.added), [2]);
  const one = look.replace('      <button className="s-row">Rent</button>', '      {/* design-canvas:bespoke a round shutter drawn over live video */}\n      <button className="s-row">Rent</button>');
  const kept = copiesVerdict({ rel: "src/LookPenny.tsx", before: "", after: one, shared, index: {} });
  assert.deepEqual(kept.refused.map((x) => x.added), [1], "the marked button stays, the other is still a copy");
  const string = `export const why = "design-canvas:bespoke a round shutter drawn over video";\nexport function Shutter() {\n  return <button />;\n}\n`;
  assert.notEqual(copiesVerdict({ rel: "src/Shutter.tsx", before: "", after: string, shared, index: {} }).message, null, "a marker in a string excuses nothing");
});

/* ------------------------------------------------------------------ iOS: the app's style modifier, per call site */

test("iOS: the app's button style excuses the Button it is applied to, never another raw Button in the file", async () => {
  const option = (body) => `import SwiftUI

struct Option_checkout_summary_1_compact: View {
  static let label = "Compact summary"
  static let note = "One line per item"
  static let states = ["default", "empty"]
  let state: String
  let props: [String: Any]

  var body: some View {
    VStack {
${body}
    }
  }
}
`;
  const lint = (text) =>
    lintSwiftOption("/p/design-canvas/project/explore/checkout/summary/1-compact.swift", {
      root: "/p",
      canvasDir: "/p/design-canvas",
      slug: "checkout",
      question: { id: "summary", states: [{ id: "default" }, { id: "empty" }] },
      text,
      parse: async () => [],
      names: new Set(["PrimaryButton"]),
      words: "pay",
      index: {
        components: {
          "Shop/Parts/PrimaryButton.swift": { swift: { parts: { PrimaryButton: { kind: "view", conforms: ["View"], bodyRaw: {} } } } },
          "Shop/Parts/PrimaryStyle.swift": { swift: { parts: { PrimaryStyle: { kind: "style", conforms: ["ButtonStyle"], bodyRaw: {} } } } },
        },
      },
    });
  const styled = await lint(option('      Button("Pay") {}.buttonStyle(PrimaryStyle())'));
  assert.deepEqual(styled.problems, [], "a raw Button dressed in the app's own style is the app's button");
  const second = await lint(option('      Button("Pay") {}.buttonStyle(PrimaryStyle())\n      Button("Tip") {}'));
  assert.match(second.problems.join("\n"), /:13: a raw Button/, "the second Button has no style of the app's: one modifier never excuses the file");
  const header = readFileSync(path.join(TOOL, "ios", "options.mjs"), "utf8").split("*/")[0];
  assert.doesNotMatch(header, /unless\s+\*?\s*the file applies/, "the header describes the per-control rule");
  const doc = readFileSync(path.join(SKILL, "references", "declaration.md"), "utf8");
  assert.doesNotMatch(doc, /\(unless the file says `\/\/ design-canvas:bespoke <why>`\)/, "declaration.md describes the per-control rule");
});

test("iOS: a literal color, a layer over the safe area, a picture from data and a tap gesture are refused, whatever bespoke says", async () => {
  const option = (body) => `import SwiftUI

struct Option_checkout_summary_1_compact: View {
  static let label = "Compact summary"
  static let note = "One line per item"
  static let states = ["default", "empty"]
  let state: String
  let props: [String: Any]

  var body: some View {
    // design-canvas:bespoke a one-off tip jar the app has no part for
${body}
  }
}
`;
  const lint = (text) =>
    lintSwiftOption("/p/design-canvas/project/explore/checkout/summary/1-compact.swift", {
      root: "/p",
      canvasDir: "/p/design-canvas",
      slug: "checkout",
      question: { id: "summary", states: [{ id: "default" }, { id: "empty" }] },
      text,
      parse: async () => [],
      names: new Set(["PrimaryButton"]),
      words: "pay",
      index: { components: { "Shop/Parts/PrimaryButton.swift": { swift: { parts: { PrimaryButton: { kind: "view", conforms: ["View"], bodyRaw: {} } } } } } },
    });
  const said = async (body) => (await lint(option(body))).problems.join("\n");
  assert.match(await said('    Text("Pay").background(Color(red: 1, green: 0.9, blue: 0.8))'), /a color of its own \(Color\(red:/);
  assert.match(await said('    VStack { Text("Pay") }.ignoresSafeArea()'), /\.ignoresSafeArea/);
  assert.match(await said('    Image(uiImage: UIImage(data: Data(base64Encoded: "iVBORw0")!)!)'), /a picture carried as data/);
  assert.match(await said('    VStack {\n      Text("Pay").onTapGesture {}\n    }'), /a raw \.onTapGesture/);
  assert.deepEqual((await lint(option('    PrimaryButton("Pay") {}'))).problems, []);
});

/* ------------------------------------------------------------------ Android and Flutter */

test("Android: a literal color, an absolute offset, a picture from data and a clickable modifier are refused, whatever bespoke says", () => {
  const file = "/p/design-canvas/project/explore/trips/header/1-grouped.kt";
  const kotlin = (body) => `@file:JvmName("Option1Grouped")
package designcanvas.explore.trips.header.o1_grouped

import androidx.compose.runtime.Composable
import designcanvas.OptionInfo

val option = OptionInfo(label = "Grouped by month", note = "Trips under a heading per month")

val states: Map<String, @Composable (Map<String, Any?>) -> Unit> = mapOf(
    // design-canvas:bespoke a one-off map pin for the exploration
${body}
)
`;
  const root = project({
    "settings.gradle.kts": 'rootProject.name = "Trips"\ninclude(":app")\n',
    "app/build.gradle.kts": 'plugins {\n    alias(libs.plugins.android.application)\n    alias(libs.plugins.kotlin.compose)\n}\nandroid {\n    namespace = "com.example.trips"\n    buildFeatures { compose = true }\n}\n',
    "app/src/main/AndroidManifest.xml": '<manifest xmlns:android="http://schemas.android.com/apk/res/android" />\n',
    "app/src/main/java/com/example/trips/ui/AppButton.kt":
      "package com.example.trips.ui\n\nimport androidx.compose.material3.Button\nimport androidx.compose.material3.Text\nimport androidx.compose.runtime.Composable\n\n@Composable\nfun AppButton(text: String, onClick: () -> Unit) {\n    Button(onClick = onClick) { Text(text) }\n}\n",
  });
  const said = (body) => android.lintOption(file, { root, slug: "trips", question: { id: "header", states: [{ id: "default" }] }, text: kotlin(body) }).problems.join("\n");
  assert.match(said('    "default" to { _ -> Box(Modifier.background(Color(0xFFFFF7D6))) {} },'), /a color of its own \(Color\(0xFFFFF7D6\)\)/);
  assert.match(said('    "default" to { _ -> Box(Modifier.absoluteOffset(x = 0.dp, y = 0.dp)) {} },'), /absoluteOffset/);
  assert.match(said('    "default" to { _ -> Image(BitmapFactory.decodeByteArray(Base64.decode("iVBO", 0), 0, 4).asImageBitmap(), null) },'), /a picture carried as data/);
  assert.match(said('    "default" to { _ ->\n        Box(Modifier.clickable {}) {}\n    },'), /a hand-drawn control \(\.clickable\)/);
  assert.equal(said('    "default" to { _ -> Text("Book a trip") },'), "");
});

test("Flutter: a literal color, a positioned layer, a picture from data and a gesture detector are refused, whatever bespoke says", async () => {
  const root = project({
    "pubspec.yaml": "name: shop\nenvironment:\n  sdk: ^3.8.0\ndependencies:\n  flutter:\n    sdk: flutter\n",
    "lib/main.dart": "import 'package:flutter/material.dart';\nvoid main() => runApp(const MaterialApp());\n",
    "lib/widgets/app_button.dart": "import 'package:flutter/material.dart';\nclass AppButton extends StatelessWidget {\n  const AppButton({super.key, required this.label});\n  final String label;\n  @override\n  Widget build(BuildContext context) => ElevatedButton(onPressed: () {}, child: Text(label));\n}\n",
    "design-canvas/flutter/design_canvas.dart": readFileSync(path.join(SKILL, "stubs", "flutter", "design_canvas.dart"), "utf8"),
  });
  const adapter = await adapterFor(root, { settings: null });
  const rel = "design-canvas/project/explore/shop/alerts/1_grouped.dart";
  const dart = (body) => `import 'package:flutter/material.dart';
import 'package:shop/widgets/app_button.dart';

import '../../../../flutter/design_canvas.dart';

const OptionInfo option = OptionInfo(label: 'Grouped', note: 'Alerts by topic');

final Map<String, CanvasOptionState> states = <String, CanvasOptionState>{
  // design-canvas:bespoke a one-off map pin for the exploration
  'default': (Map<String, Object?> props) => ${body},
};
`;
  const said = async (body) => {
    const text = dart(body);
    mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    writeFileSync(path.join(root, rel), text);
    const result = await adapter.lintOption(path.join(root, rel), { root, canvasDir: path.join(root, "design-canvas"), slug: "shop", question: { id: "alerts", today: { route: "/" }, states: [{ id: "default" }] }, text, words: "", shared: false, inScreen: true, adapter });
    return result.problems.join("\n");
  };
  assert.match(await said("Container(color: const Color(0xFFFFF7D6))"), /a color of its own \(Color\(0xFFFFF7D6\)\)/);
  assert.match(await said("Stack(children: [Positioned.fill(child: Container())])"), /a positioned layer \(Positioned/);
  assert.match(await said("Image.memory(base64Decode('iVBO'))"), /a picture carried as data/);
  assert.match(await said("Column(children: [\n    GestureDetector(onTap: () {}, child: const Text('Go')),\n  ])"), /a hand-drawn control \(GestureDetector\)/);
  assert.equal(await said("const AppButton(label: 'Go')"), "");
});

/* ------------------------------------------------------------------ Vue, Svelte, Angular */

const pkg = (deps) => `${JSON.stringify({ name: "app", private: true, dependencies: deps }, null, 2)}\n`;
const OPTION_DIR = "design-canvas/project/explore/shop/alerts";
const QUESTION = { id: "alerts", states: [{ id: "default" }], options: 2 };
async function markupLint(files, rel) {
  const root = project(files);
  const adapter = await adapterFor(root, { settings: null });
  const file = path.join(root, rel);
  return adapter.lintOption(file, { root, canvasDir: path.join(root, "design-canvas"), slug: "shop", question: QUESTION, text: readFileSync(file, "utf8"), words: "save changes", shared: false, inScreen: true, adapter });
}

test("Vue, Svelte, Angular: a stylesheet of its own, a painting style, an unknown class, a hand-drawn control, a data picture and a CSS import are refused", async () => {
  const vueProduct = {
    "package.json": pkg({ vue: "3.5.13", vite: "7.3.1" }),
    "src/components/PrimaryButton.vue": '<template><button class="btn"><slot /></button></template>\n<style>.btn { padding: 8px; } .card { border-radius: 12px; }</style>\n',
    [`${OPTION_DIR}/look.css`]: ".fake { background: #fff7d6; }\n",
  };
  const vue = (template, more = "") => `<script lang="ts">
export const option = { label: "Grouped", note: "Alerts grouped by trip" };
export const states = ["default"];
</script>

<script setup lang="ts">
import PrimaryButton from "../../../../../src/components/PrimaryButton.vue";
${more}
</script>

<!-- design-canvas:bespoke a one-off look for the exploration -->
<template>
  <section class="card">
${template}
  </section>
</template>
`;
  const rel = `${OPTION_DIR}/1-grouped.vue`;
  const said = async (text) => (await markupLint({ ...vueProduct, [rel]: text }, rel)).problems.join("\n");
  assert.deepEqual((await markupLint({ ...vueProduct, [rel]: vue("    <PrimaryButton>Save changes</PrimaryButton>") }, rel)).problems, []);
  assert.match(await said(`${vue("    <PrimaryButton>Save changes</PrimaryButton>")}<style>.card { background: #fff7d6; }</style>\n`), /a <style> block of its own/);
  assert.match(await said(vue('    <main style="position: fixed; inset: 0; background: #fff">x</main>')), /a style that positions or paints \(position: fixed; inset: 0; background: #fff\)/);
  assert.match(await said(vue("    <main :style=\"{ position: 'fixed', background: '#fff' }\">x</main>")), /a style that positions or paints/);
  assert.match(await said(vue('    <div class="fake bg-[#123456]">x</div>')), /the class "fake", which the product's code never uses/);
  assert.match(await said(vue('    <div class="fake bg-[#123456]">x</div>')), /the class "bg-\[#123456\]"/);
  assert.match(await said(vue('    <div role="button" @click="go">Go</div>')), /a hand-drawn control \(<div role="button">\)/);
  assert.match(await said(vue('    <img src="data:image/png;base64,iVBORw0KGgo=" alt="" />')), /a picture carried as data/);
  assert.match(await said(vue("    <PrimaryButton>Save changes</PrimaryButton>", 'import "./look.css";')), /imports "\.\/look\.css", a stylesheet of the exploration's own/);

  const svelteRel = `${OPTION_DIR}/1-grouped.svelte`;
  const svelte = `<script module lang="ts">
  export const option = { label: "Grouped", note: "Alerts grouped by trip" };
  export const states = ["default"];
</script>

<section class="card">x</section>
<style>
  .card { background: #fff7d6; }
</style>
`;
  const svelteSaid = (await markupLint({ "package.json": pkg({ svelte: "5.57.3", vite: "7.3.1" }), "src/lib/Card.svelte": '<div class="card"><slot /></div>\n', [svelteRel]: svelte }, svelteRel)).problems.join("\n");
  assert.match(svelteSaid, /a <style> block of its own/);

  const ngRel = `${OPTION_DIR}/1-grouped.ts`;
  const angular = `import { Component, Input } from "@angular/core";

export const option = { label: "Grouped", note: "Alerts grouped by trip" };
export const states = ["default"];

@Component({
  standalone: true,
  styles: [".card { background: #fff7d6; }"],
  template: \`<section class="card">x</section>\`,
})
export default class GroupedOption {
  @Input() state = "";
  @Input() props: Record<string, unknown> = {};
}
`;
  const ngSaid = (
    await markupLint(
      {
        "package.json": pkg({ "@angular/core": "20.0.0", "@angular/router": "20.0.0", "@angular/cli": "20.0.0" }),
        "src/app/card.component.ts": "export class CardComponent {}\n",
        "src/styles.css": ".card { border-radius: 12px; }\n",
        "node_modules/@angular/core/package.json": '{ "name": "@angular/core", "main": "index.js" }\n',
        "node_modules/@angular/core/index.js": "exports.Component = () => () => {};\n",
        [ngRel]: angular,
      },
      ngRel,
    )
  ).problems.join("\n");
  assert.match(ngSaid, /styles of its own \(styles:/);
});

/* ------------------------------------------------------------------ the .tsx check (React and React Native) */

function tsProject(files = {}) {
  const root = project({ "package.json": JSON.stringify({ name: "budget", private: true }), ...files });
  mkdirSync(path.join(root, "node_modules"), { recursive: true });
  symlinkSync(TS_FROM, path.join(root, "node_modules", "typescript"));
  return root;
}
const TSX_PRODUCT = {
  "src/ui/Card.tsx": 'export function Card({ children }) {\n  return <section className="card rounded-xl p-4 bg-white">{children}</section>;\n}\n',
  "src/ui/Button.tsx": 'export function Button({ children }) {\n  return <button className="btn">{children}</button>;\n}\n',
  "src/app.css": ".card { box-shadow: 0 1px 2px #0001; }\n.btn { padding: 8px; }\n",
};
const tsxOption = (body, head = "") => `import { Card } from "../../../../../src/ui/Card";
${head}
export const option = { label: "Penny", note: "A look" };
export const states = {
  default: () => (
    // design-canvas:bespoke a one-off look for the exploration
${body}
  ),
};
`;

withTs(".tsx: a painting style object, a <style>, unknown classes, a full-size svg, a hand-drawn control, a data picture and exploration imports are refused", () => {
  const root = tsProject({ ...TSX_PRODUCT, "design-canvas/project/explore/home/budget/look.css": ".fake { color: red; }\n", "design-canvas/project/explore/home/budget/look.png": "png" });
  const file = path.join(root, "design-canvas", "project", "explore", "home", "budget", "1-penny.tsx");
  const lint = (text) => lintOption({ ts: projectTypescript(root), root, file, text, question: { id: "budget", states: [{ id: "default" }] }, words: "", inScreen: true }).problems.join("\n");
  assert.equal(lint(tsxOption('    <Card><p className="p-4">Left</p></Card>')), "", "the product's parts and classes");
  assert.match(lint(tsxOption('    <main style={{ position: "fixed", inset: 0, background: "#fff" }}>x</main>')), /a style that positions or paints \(position, inset, background\)/);
  assert.match(lint(tsxOption("    <div><style>{`.x { color: red }`}</style>x</div>")), /a <style> element of its own/);
  assert.match(lint(tsxOption('    <div className="fake bg-[#123456]">x</div>')), /the class "fake", which the product's code never uses/);
  assert.match(lint(tsxOption('    <div className="fake bg-[#123456]">x</div>')), /the class "bg-\[#123456\]"/);
  assert.match(lint(tsxOption('    <svg width="402" height="874" viewBox="0 0 402 874"><rect width="402" height="874" fill="#fff7d6" /></svg>')), /a drawn <svg> picture/);
  assert.match(lint(tsxOption('    <div>\n      <div role="button" onClick={() => null}>Go</div>\n    </div>')), /a hand-drawn control \(<div role="button">\)/);
  assert.match(lint(tsxOption('    <img src="data:image/png;base64,iVBORw0KGgo=" alt="" />')), /a picture carried as data/);
  assert.match(lint(tsxOption("    <Card>x</Card>", 'import "./look.css";')), /imports "\.\/look\.css", a stylesheet of the exploration's own/);
  assert.match(lint(tsxOption("    <Card>x</Card>", 'import look from "./look.png";')), /imports "\.\/look\.png", a picture of the exploration's own/);
});

withTs(".tsx: a bespoke control drawn by a list is many controls, so the marker excuses none of them", () => {
  const root = tsProject(TSX_PRODUCT);
  const file = path.join(root, "design-canvas", "project", "explore", "home", "budget", "1-penny.tsx");
  const text = `export const option = { label: "Penny", note: "A look" };
export const states = {
  default: () => (
    <div>
      {["Rent", "Food"].map((name) => (
        // design-canvas:bespoke a round shutter drawn over live video
        <button key={name}>{name}</button>
      ))}
    </div>
  ),
};
`;
  const problems = lintOption({ ts: projectTypescript(root), root, file, text, question: { id: "budget", states: [{ id: "default" }] }, words: "", inScreen: true }).problems.join("\n");
  assert.match(problems, /:7: a raw <button>.*drawn by a list/);
});

withTs("React Native: own StyleSheet, a painting style object and a hand-drawn Pressable are refused in a .tsx option", () => {
  const root = tsProject({
    "node_modules/react-native/package.json": '{ "name": "react-native", "main": "index.js" }\n',
    "node_modules/react-native/index.js": "module.exports = {};\n",
    "src/ui/AppButton.tsx": 'import { Pressable, Text } from "react-native";\nexport function AppButton({ label }) {\n  return <Pressable><Text>{label}</Text></Pressable>;\n}\n',
  });
  const file = path.join(root, "design-canvas", "project", "explore", "home", "budget", "1-penny.tsx");
  const rn = (body) => `import { Pressable, StyleSheet, Text, View } from "react-native";
export const option = { label: "Penny", note: "A look" };
const styles = StyleSheet.create({ screen: { flex: 1 } });
export const states = {
  default: () => (
    // design-canvas:bespoke a one-off look for the exploration
${body}
  ),
};
`;
  const rawControls = { button: ["button", "Pressable", "TouchableOpacity"], "text field": ["input", "textarea", "TextInput"], toggle: ["Switch"], dialog: ["dialog", "Modal"] };
  const lint = (text) => lintOption({ ts: projectTypescript(root), root, file, text, question: { id: "budget", states: [{ id: "default" }] }, words: "", inScreen: true, rawControls }).problems.join("\n");
  const said = lint(rn('    <View style={{ position: "absolute", top: 0, backgroundColor: "#fff7d6" }}>\n      <Pressable><Text>Go</Text></Pressable>\n      <Pressable><Text>Again</Text></Pressable>\n    </View>'));
  assert.match(said, /StyleSheet\.create: styles of its own/);
  assert.match(said, /a style that positions or paints \(position, top, backgroundColor\)/);
  assert.match(said, /:9: a raw <Pressable>/, "the second Pressable is a hand-drawn button");
});
