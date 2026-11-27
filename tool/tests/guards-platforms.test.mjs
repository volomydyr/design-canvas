/**
 * The guards and the staleness walk on stacks other than Next (PLAN 2.11): the import walk, what a comment reaches, the copies
 * guard, the reminders and the hook read the project's extra source extensions (`stack.sourceExts`, or the native platform's
 * language), and a Next project keeps today's rules exactly.
 *
 *   node --test tool/tests/guards-platforms.test.mjs
 *
 * What these tests prove:
 *   - Next: `EXTENSIONS` is today's list, the project has no extra extension and `.tsx` options, and neither a `.vue` file nor a
 *     plain `<script src>` is entered, so no Next stamp moves.
 *   - Vue and Svelte: a component file's own imports are walked, and an import with no extension finds the component file.
 *   - Angular: a component's `templateUrl` and `styleUrl(s)` files are listed; the template is not entered.
 *   - Plain HTML (no package.json): `<script src>` and `<link href>` are followed, relative to the page or, for an absolute path,
 *     to the served folder; addresses on another host are not. A Next project never follows them.
 *   - Native: iOS, Android and Flutter name their own language as the extra extension and option extension; React Native keeps
 *     today's.
 *   - What a comment reaches follows the same files, and an option file of the stack's own extension is an option.
 *   - The copies guard judges `.vue`, `.svelte` and Angular templates like JSX, ignores markup in an HTML comment, judges plain
 *     pages and their template strings by the part's class, and phone code by the adapter's raw-control names; with nothing to
 *     go on it refuses nothing.
 *   - The reminders know an option file and a route file by the stack's extension; with none given they answer as today.
 *   - The hook refuses a hand-drawn copy in a `.vue` edit of a Vue project, lets the same edit through in a Next project, and hands
 *     the option checklist for an option file of the stack's extension.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { EXTENSIONS, filesReachedFrom, resolveSpecifier, stackFacts } from "../closure.mjs";
import { filesUsedFrom, framesOf } from "../affected.mjs";
import { checkedAs, copiesVerdict, rawJobs } from "../copies-guard.mjs";
import { actionsForEdit, isRouteFile } from "../reminders.mjs";
import { toolFile } from "./skill-tools.mjs";

const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

/** A throwaway project: `files` maps a relative path to its text. */
function project(files) {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "canvas-guards-platforms-")));
  made.push(root);
  for (const [rel, text] of Object.entries(files)) {
    const at = path.join(root, rel);
    mkdirSync(path.dirname(at), { recursive: true });
    writeFileSync(at, text);
  }
  return root;
}
const pkg = (deps) => JSON.stringify({ name: "app", dependencies: deps });

/* ------------------------------------------------------------------ the import walk */

test("a Next project keeps today's walk: no extra extension, .tsx options, no .vue entered, no script src followed", () => {
  assert.deepEqual(EXTENSIONS, [".tsx", ".ts", ".jsx", ".js", ".mjs", ".css"]);
  const root = project({
    "package.json": pkg({ next: "16.0.0", react: "19.0.0" }),
    "app/page.tsx": 'import Card from "./card.vue";\nimport "./side";\nexport default function Page() { return null; }\n',
    "app/card.vue": '<script setup>\nimport { format } from "../lib/format";\n</script>\n',
    "lib/format.ts": "export const format = (n) => String(n);\n",
    "public/legacy.html": '<script src="legacy.js"></script>\n',
    "public/legacy.js": "export {};\n",
  });
  const facts = stackFacts(root);
  assert.deepEqual([facts.platform, facts.kind, facts.sourceExts, facts.optionExt], ["web", "next", [], ".tsx"]);
  assert.deepEqual(filesReachedFrom(["app/page.tsx"], root), ["app/card.vue", "app/page.tsx"], "the .vue file is listed, never entered");
  assert.deepEqual(filesReachedFrom(["public/legacy.html"], root), ["public/legacy.html"], "a page's script is followed only in a plain app");
});

test("a folder with no project in it answers today's rules", () => {
  const root = project({ "a.tsx": 'import "./b";\n' });
  const facts = stackFacts(root);
  assert.deepEqual([facts.platform, facts.sourceExts, facts.optionExt], [null, [], ".tsx"]);
});

test("Vue: a component file's imports are walked, and an import with no extension finds the component", () => {
  const root = project({
    "package.json": pkg({ vue: "3.5.0", "vue-router": "4.5.0", vite: "7.0.0" }),
    "src/App.vue": '<template><Card /></template>\n<script setup lang="ts">\nimport Card from "./components/Card.vue";\nimport Badge from "./components/Badge";\n</script>\n',
    "src/components/Card.vue": '<script setup>\nimport { format } from "../lib/format";\n</script>\n<template><div /></template>\n',
    "src/components/Badge.vue": "<template><span /></template>\n",
    "src/lib/format.ts": "export const format = (n) => String(n);\n",
  });
  assert.deepEqual(stackFacts(root).sourceExts, [".vue"]);
  assert.equal(stackFacts(root).optionExt, ".vue");
  assert.equal(resolveSpecifier("./components/Badge", path.join(root, "src/App.vue"), root), path.join(root, "src/components/Badge.vue"));
  assert.deepEqual(filesReachedFrom(["src/App.vue"], root), ["src/App.vue", "src/components/Badge.vue", "src/components/Card.vue", "src/lib/format.ts"]);
});

test("Svelte: a component file's imports are walked", () => {
  const root = project({
    "package.json": pkg({ svelte: "5.0.0", vite: "7.0.0" }),
    "src/App.svelte": '<script>\n  import Row from "./Row.svelte";\n</script>\n<Row />\n',
    "src/Row.svelte": '<script>\n  import { total } from "./sum.js";\n</script>\n',
    "src/sum.js": "export const total = 1;\n",
  });
  assert.deepEqual(stackFacts(root).sourceExts, [".svelte"]);
  assert.deepEqual(filesReachedFrom(["src/App.svelte"], root), ["src/App.svelte", "src/Row.svelte", "src/sum.js"]);
});

test("Angular: a component's template and styles are listed, the template is not entered", () => {
  const root = project({
    "package.json": pkg({ "@angular/core": "20.0.0", "@angular/router": "20.0.0" }),
    "src/app/app.component.ts":
      'import { Component } from "@angular/core";\nimport { RowComponent } from "./row.component";\n@Component({\n  selector: "app-root",\n  templateUrl: "./app.component.html",\n  styleUrls: ["./app.component.css", "./theme.css"],\n  imports: [RowComponent],\n})\nexport class AppComponent {}\n',
    "src/app/app.component.html": '<app-row></app-row>\n<script src="./never.js"></script>\n',
    "src/app/app.component.css": ".a {}\n",
    "src/app/theme.css": ".b {}\n",
    "src/app/never.js": "export {};\n",
    "src/app/row.component.ts": 'import { Component } from "@angular/core";\n@Component({ selector: "app-row", templateUrl: "row.component.html", styleUrl: "./row.component.css" })\nexport class RowComponent {}\n',
    "src/app/row.component.html": "<p>row</p>\n",
    "src/app/row.component.css": "p {}\n",
  });
  assert.deepEqual(stackFacts(root).sourceExts, [".component.html"]);
  assert.deepEqual(filesReachedFrom(["src/app/app.component.ts"], root), [
    "src/app/app.component.css",
    "src/app/app.component.html",
    "src/app/app.component.ts",
    "src/app/row.component.css",
    "src/app/row.component.html",
    "src/app/row.component.ts",
    "src/app/theme.css",
  ]);
});

test("plain HTML: script src and link href are followed, from the page or from the served folder, never another host", () => {
  const root = project({
    "public/index.html":
      '<!doctype html>\n<link rel="stylesheet" href="css/app.css?v=3">\n<link rel="preconnect" href="https://fonts.example.com">\n<link rel="icon" href="//cdn.example.com/i.png">\n<!-- <script src="old.js"></script> -->\n<script type="module" src="/js/main.js"></script>\n<script src=vendor.js defer></script>\n<script src="missing.js"></script>\n<a href="settings.html">Settings</a>\n',
    "public/css/app.css": "body {}\n",
    "public/js/main.js": 'import { draw } from "./draw.js";\ndraw();\n',
    "public/js/draw.js": "export const draw = () => {};\n",
    "public/vendor.js": "window.x = 1;\n",
    "public/old.js": "export {};\n",
    "public/settings.html": "<p>settings</p>\n",
  });
  const facts = stackFacts(root);
  assert.deepEqual([facts.platform, facts.kind, facts.sourceExts, facts.optionExt, facts.served], ["web", "plain", [".html"], ".js", "public"]);
  assert.deepEqual(filesReachedFrom(["public/index.html"], root), ["public/css/app.css", "public/index.html", "public/js/draw.js", "public/js/main.js", "public/vendor.js"]);
});

test("plain HTML: an inline module script's imports are followed, and nothing outside the project is listed", () => {
  const root = project({
    "index.html": '<script type="module">\n  import { start } from "./app.js";\n  start();\n</script>\n<script src="../outside.js"></script>\n',
    "app.js": "export const start = () => {};\n",
  });
  assert.equal(stackFacts(root).served, ".");
  assert.deepEqual(filesReachedFrom(["index.html"], root), ["app.js", "index.html"]);
});

test("native platforms name their own language; React Native keeps today's", () => {
  const ios = project({ "Shop.xcodeproj/project.pbxproj": "// x\n", "Shop/ContentView.swift": "struct ContentView {}\n" });
  const android = project({ "app/build.gradle.kts": 'plugins { id("com.android.application") }\n' });
  const flutter = project({ "pubspec.yaml": "name: app\ndependencies:\n  flutter:\n    sdk: flutter\n" });
  const rn = project({ "package.json": pkg({ expo: "56.0.0", "react-native": "0.82.0", "expo-router": "6.0.0" }) });
  const of = (root) => {
    const facts = stackFacts(root);
    return [facts.platform, facts.sourceExts, facts.optionExt];
  };
  assert.deepEqual(of(ios), ["ios", [".swift"], ".swift"]);
  assert.deepEqual(of(android), ["android", [".kt"], ".kt"]);
  assert.deepEqual(of(flutter), ["flutter", [".dart"], ".dart"]);
  assert.deepEqual(of(rn), ["react-native", [], ".tsx"]);
  /* A Swift file named as a frame's source is listed; it has no file imports to walk. */
  assert.deepEqual(filesReachedFrom(["Shop/ContentView.swift"], ios), ["Shop/ContentView.swift"]);
});

/* ------------------------------------------------------------------ what a comment reaches */

test("what a comment reaches walks the same component files, and an option of the stack's extension is an option", () => {
  const root = project({
    "package.json": pkg({ vue: "3.5.0", vite: "7.0.0" }),
    "src/App.vue": '<script setup>\nimport Card from "./Card.vue";\n</script>\n',
    "src/Card.vue": '<script setup>\nimport { format } from "./format";\n</script>\n',
    "src/format.ts": "export const format = 1;\n",
  });
  assert.deepEqual(filesUsedFrom(["src/App.vue"], root), ["src/App.vue", "src/Card.vue", "src/format.ts"]);
  const option = "design-canvas/project/explore/orders/header/1-tight.vue";
  const declaration = { explorations: [{ screens: [{ id: "o1", route: "/orders", source: [option, "src/App.vue"] }] }] };
  assert.equal(framesOf("main", declaration)[0].option, undefined, "today's .tsx option files only, by default");
  assert.deepEqual([framesOf("main", declaration, { optionExt: ".vue" })[0].option, framesOf("main", declaration, { optionExt: ".vue" })[0].slot], [option, "src/App.vue"]);
  const dart = { explorations: [{ screens: [{ id: "o1", route: "/", source: ["design-canvas/project/explore/home/top/2_bold_title.dart"] }] }] };
  assert.equal(framesOf("main", dart, { optionExt: ".dart" })[0].option, "design-canvas/project/explore/home/top/2_bold_title.dart");
});

test("a plain page's scripts are reached by what a comment reaches too", () => {
  const root = project({ "index.html": '<script src="app.js"></script>\n<link rel="stylesheet" href="app.css">\n', "app.js": 'import { a } from "./a.js";\n', "a.js": "export const a = 1;\n", "app.css": "body {}\n" });
  assert.deepEqual(filesUsedFrom(["index.html"], root), ["a.js", "app.css", "app.js", "index.html"]);
});

/* ------------------------------------------------------------------ the copies guard */

const set = (name, source) => ({ id: name.toLowerCase(), name, source });
const sharedVue = { button: { set: set("AppButton", "src/ui/AppButton.vue"), file: "src/ui/AppButton.vue", under: [] } };

test("which files the copies guard judges, and how: JSX as today, component templates, plain pages, phone code", () => {
  assert.equal(checkedAs("app/page.tsx"), "jsx");
  assert.equal(checkedAs("app/page.jsx", [".vue"]), "jsx");
  assert.equal(checkedAs("src/App.vue"), null, "no extra extension: today's rule");
  assert.equal(checkedAs("src/App.vue", [".vue"]), "markup");
  assert.equal(checkedAs("src/App.svelte", [".svelte"]), "markup");
  assert.equal(checkedAs("src/app/a.component.html", [".component.html"]), "markup");
  assert.equal(checkedAs("src/app/a.component.ts", [".component.html"]), null);
  assert.equal(checkedAs("public/index.html", [".html"]), "classes");
  assert.equal(checkedAs("public/js/app.js", [".html"]), "classes");
  assert.equal(checkedAs("lib/helper.js"), null);
  assert.equal(checkedAs("Shop/Pay.swift", [".swift"]), "calls");
  assert.equal(checkedAs("app/src/main/Pay.kt", [".kt"]), "calls");
  assert.equal(checkedAs("lib/pay.dart", [".dart"]), "calls");
});

test("a .vue, .svelte or Angular template edit that adds a hand-drawn button is refused; an HTML comment is no element", () => {
  const before = "<template>\n  <AppButton>Save</AppButton>\n</template>\n";
  const after = '<template>\n  <AppButton>Save</AppButton>\n  <button class="ghost" @click="cancel">Cancel</button>\n  <!-- <button>Old</button> -->\n</template>\n';
  const vue = copiesVerdict({ rel: "src/pages/Orders.vue", before, after, shared: sharedVue, index: {}, exts: [".vue"] });
  assert.deepEqual(vue.refused.map((one) => [one.job, one.part, one.added]), [["button", "AppButton", 1]]);
  assert.match(vue.message, /draws a button with AppButton \(src\/ui\/AppButton\.vue\)/);
  assert.equal(copiesVerdict({ rel: "src/pages/Orders.vue", before, after, shared: sharedVue, index: {} }).message, null, "a Next project never judges a .vue file");
  assert.equal(copiesVerdict({ rel: "src/ui/AppButton.vue", before: "", after: "<template><button><slot /></button></template>\n", shared: sharedVue, index: {}, exts: [".vue"] }).message, null, "the part's own file");
  const svelte = copiesVerdict({ rel: "src/Row.svelte", before: "<p />\n", after: "<p />\n<button on:click={go}>Go</button>\n", shared: sharedVue, index: {}, exts: [".svelte"] });
  assert.equal(svelte.refused.length, 1);
  const angular = copiesVerdict({ rel: "src/app/row.component.html", before: "<p></p>\n", after: '<p></p>\n<button (click)="go()">Go</button>\n', shared: sharedVue, index: {}, exts: [".component.html"] });
  assert.equal(angular.refused.length, 1);
  const bespoke = copiesVerdict({ rel: "src/Shutter.vue", before: "", after: "<!-- design-canvas:bespoke a round shutter over live video -->\n<template><button /></template>\n", shared: sharedVue, index: {}, exts: [".vue"] });
  assert.equal(bespoke.message, null);
  assert.equal(bespoke.bespoke, "a round shutter over live video");
});

test("a plain page is judged by the part's class: a button carrying it is the part, one without it is a copy", () => {
  const shared = { button: { set: set("Button", "public/css/app.css"), file: "public/css/app.css", under: [], classes: ["btn"] } };
  const page = (body) => `<main>\n${body}\n</main>\n`;
  const judge = (before, after, rel = "public/index.html") => copiesVerdict({ rel, before, after, shared, index: {}, exts: [".html"] });
  assert.equal(judge(page(""), page('<button class="btn primary">Pay</button>')).message, null);
  assert.deepEqual(judge(page(""), page('<button class="pill">Pay</button>')).refused.map((one) => [one.job, one.part]), [["button", "Button"]]);
  const js = "export const row = (item) => `<div class=\"row\">${item.name}</div>`;\n";
  assert.equal(judge(js, js.replace("</div>", '<button class="btn">Edit</button></div>'), "public/js/app.js").message, null);
  assert.equal(judge(js, js.replace("</div>", "<button>Edit</button></div>"), "public/js/app.js").refused.length, 1);
  /* No class known for the part: nothing to tell the part from a copy by, so nothing is refused. */
  const unknown = { button: { ...shared.button, classes: undefined } };
  assert.equal(copiesVerdict({ rel: "public/index.html", before: page(""), after: page("<button>Pay</button>"), shared: unknown, index: {}, exts: [".html"] }).message, null);
});

test("phone code is judged by the adapter's raw-control names; without them nothing is refused", () => {
  const shared = { button: { set: set("PrimaryButton", "Shop/PrimaryButton.swift"), file: "Shop/PrimaryButton.swift", under: [] } };
  const rawControls = { button: ["Button"], field: ["TextField", "SecureField"], toggle: ["Toggle"], dialog: [".alert"] };
  const before = 'struct Pay: View {\n  var body: some View {\n    PrimaryButton("Pay") { pay() }\n  }\n}\n';
  const after = before.replace('PrimaryButton("Pay") { pay() }', 'PrimaryButton("Pay") { pay() }\n    Button("Cancel") { cancel() }\n    // Button("Old") {}\n    Text("Button(")');
  assert.deepEqual(rawJobs(after, { mode: "calls", rawControls }), { button: 1 }, "a comment and a string are no call");
  const verdict = copiesVerdict({ rel: "Shop/Pay.swift", before, after, shared, index: {}, exts: [".swift"], rawControls });
  assert.deepEqual(verdict.refused.map((one) => [one.job, one.part, one.added]), [["button", "PrimaryButton", 1]]);
  assert.equal(copiesVerdict({ rel: "Shop/Pay.swift", before, after, shared, index: {}, exts: [".swift"] }).message, null);
  assert.equal(copiesVerdict({ rel: "Shop/PrimaryButton.swift", before: "", after: 'Button("x") {}\n', shared, index: {}, exts: [".swift"], rawControls }).message, null);
  assert.deepEqual(rawJobs('TextField("Name", text: $n)\nSecureField("Pin", text: $p)\nToggle(isOn: $on) {}\n.alert("Gone", isPresented: $shown) {}\n', { mode: "calls", rawControls }), { "text field": 2, toggle: 1, dialog: 1 });
});

test("JSX is judged exactly as before when no mode is given", () => {
  const text = '<button role="tab">A</button><input type="hidden" /><input value={v} /><button>B</button>\n<!-- <button>C</button> -->';
  assert.deepEqual(rawJobs(text), { "text field": 1, button: 2 });
});

/* ------------------------------------------------------------------ the reminders */

test("an option file of the stack's extension is an option edit; with none given, only .tsx is", () => {
  assert.deepEqual(actionsForEdit("design-canvas/project/explore/orders/header/1-tight.tsx"), ["option"]);
  assert.deepEqual(actionsForEdit("design-canvas/project/explore/orders/header/1-tight.vue"), []);
  assert.deepEqual(actionsForEdit("design-canvas/project/explore/orders/header/1-tight.vue", { optionExt: ".vue" }), ["option"]);
  assert.deepEqual(actionsForEdit("design-canvas/project/explore/orders/header/1-tight.tsx", { optionExt: ".vue" }), []);
  assert.deepEqual(actionsForEdit("design-canvas/project/explore/home/top/2_bold_title.dart", { optionExt: ".dart" }), ["option"]);
  assert.deepEqual(actionsForEdit("design-canvas/project/explore/home/top/1-row.js", { optionExt: ".js" }), ["option"]);
});

test("a route file by the stack's extension; with none given, Next's names only", () => {
  assert.equal(isRouteFile("app/orders/page.tsx"), true);
  assert.equal(isRouteFile("src/routes/orders/+page.svelte"), false);
  assert.equal(isRouteFile("src/routes/orders/+page.svelte", [".svelte"]), true);
  assert.equal(isRouteFile("src/routes/+layout.svelte", [".svelte"]), true);
  assert.equal(isRouteFile("src/lib/Row.svelte", [".svelte"]), false);
  assert.equal(isRouteFile("src/pages/Orders.vue", [".vue"]), true);
  assert.equal(isRouteFile("src/views/orders/Detail.vue", [".vue"]), true);
  assert.equal(isRouteFile("src/components/Row.vue", [".vue"]), false);
  assert.equal(isRouteFile("public/settings.html", [".html"]), true);
  assert.equal(isRouteFile("src/app/row.component.html", [".component.html"]), false);
  assert.equal(isRouteFile("app/orders/page.tsx", [".vue"]), true);
});

/* ------------------------------------------------------------------ the hook */

const ENV = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };

/** A git project with the given files, its hook run from the skill as installs run it; returns `{ root, hook }`. */
function hooked(files) {
  const root = project(files);
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd: root, env: ENV });
  const hook = (event) => {
    const out = spawnSync(process.execPath, [toolFile("hook.mjs"), "--project", root], { cwd: root, env: ENV, encoding: "utf8", input: JSON.stringify(event) });
    assert.equal(out.status, 0, out.stderr);
    return out.stdout === "" ? {} : JSON.parse(out.stdout).hookSpecificOutput;
  };
  return { root, hook };
}
const edit = (root, rel, tool_input, session_id = "s1") => ({ hook_event_name: "PreToolUse", session_id, tool_name: "Edit", tool_input: { file_path: path.join(root, rel), ...tool_input } });
const SYSTEM = JSON.stringify({ builtAt: "", sets: [{ id: "button", name: "Button", source: "components/ui/button.tsx", blocks: [] }] });
const appFiles = (deps) => ({
  "package.json": pkg(deps),
  "components/ui/button.tsx": "export function Button(props) {\n  return <button {...props} />;\n}\n",
  "app/tasks/page.tsx": 'import { Button } from "../../components/ui/button";\nexport default function Page() {\n  return <Button>Save</Button>;\n}\n',
  "src/Orders.vue": "<template>\n  <Button>Save</Button>\n</template>\n",
  "design-canvas/shots/_system/manifest.json": SYSTEM,
});

test("the hook refuses a hand-drawn copy in a .vue edit of a Vue project, and lets the same edit through in a Next project", () => {
  const addRaw = (root) => edit(root, "src/Orders.vue", { old_string: "<Button>Save</Button>", new_string: "<Button>Save</Button>\n  <button>Cancel</button>" }, "copies");
  const vue = hooked(appFiles({ vue: "3.5.0", vite: "7.0.0" }));
  const refused = vue.hook(addRaw(vue.root));
  assert.equal(refused.permissionDecision, "deny");
  assert.match(refused.permissionDecisionReason, /src\/Orders\.vue: this edit adds a copy of a Design System part/);
  assert.match(refused.permissionDecisionReason, /1 hand-drawn button: the Design System draws a button with Button \(components\/ui\/button\.tsx\)/);
  const next = hooked(appFiles({ next: "16.0.0", react: "19.0.0" }));
  assert.notEqual(next.hook(addRaw(next.root)).permissionDecision, "deny");
  /* A JSX edit is judged in both, as today. */
  const tsx = (root) => edit(root, "app/tasks/page.tsx", { old_string: "<Button>Save</Button>", new_string: "<main><Button>Save</Button><button>Cancel</button></main>" }, "copies");
  assert.equal(next.hook(tsx(next.root)).permissionDecision, "deny");
  assert.equal(vue.hook(tsx(vue.root)).permissionDecision, "deny");
});

test("the hook hands the option checklist for an option file of the stack's extension, and not for another extension", () => {
  const option = "design-canvas/project/explore/orders/header/1-tight.vue";
  const files = (deps) => ({ "package.json": pkg(deps), [option]: "<template><div /></template>\n" });
  const vue = hooked(files({ vue: "3.5.0", vite: "7.0.0" }));
  const answer = vue.hook(edit(vue.root, option, { old_string: "<div />", new_string: "<section />" }));
  assert.match(answer.additionalContext ?? "", /references\/actions\/option\.md/);
  const next = hooked(files({ next: "16.0.0", react: "19.0.0" }));
  assert.doesNotMatch(next.hook(edit(next.root, option, { old_string: "<div />", new_string: "<section />" })).additionalContext ?? "", /references\/actions\/option\.md/);
});
