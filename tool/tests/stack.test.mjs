/**
 * Which platform and which web stack a project is (`tool/stack.mjs`), the adapter registry over it (`tool/platforms/index.mjs`),
 * and `nativeApp` in project-root.mjs, which now asks the same detector.
 *
 * The marker trees under `fixtures/detect/` hold only the files detection reads (package.json, pubspec.yaml, Gradle and Xcode
 * markers, index.html). The Next record is compared field by field with the literals today's tools use, read from their source,
 * so a Next project keeps exactly today's behavior.
 *
 *   node --test tool/tests/stack.test.mjs
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

import { DEV_OVERLAY_CSS } from "../browser-guards.mjs";
import { adapterFor, defaultsFor } from "../platforms/index.mjs";
import { nativeApp } from "../project-root.mjs";
import { PLATFORMS, platformOf, STACK_KINDS } from "../stack.mjs";

const TOOL = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const TREES = path.join(TOOL, "tests", "fixtures", "detect");
const tree = (name) => path.join(TREES, name);
const source = (name) => readFileSync(path.join(TOOL, name), "utf8");

const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
function scratch(files = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), "stack-"));
  made.push(dir);
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    writeFileSync(path.join(dir, rel), text);
  }
  return dir;
}
const pkg = (fields) => JSON.stringify({ name: "x", private: true, ...fields });

/* ------------------------------------------------------------------ the Next record is today's literals */

const NEXT_TODAY = {
  kind: "next",
  router: "file",
  bundler: "next",
  desktop: null,
  optionExt: ".tsx",
  sourceExts: [],
  ownerReader: "react",
  pin: "layout",
  slot: "jsx",
  specimen: "next-route",
  devProbe: { hmrPath: "/_next/webpack-hmr", productionPath: "/__nextjs_launch-editor", poweredBy: "Next.js" },
  build: { cmd: "npx next build", serve: "npx next start --port {port}" },
  devOverlays: ["nextjs-portal", "#__next-build-watcher"],
  hmrSockets: [/_next\/webpack-hmr|turbopack-hmr|__nextjs_hmr/],
};

test("a Next app's record is today's literal values, field by field", () => {
  const found = platformOf(tree("next"), { settings: null });
  assert.equal(found.platform, "web");
  assert.equal(found.expoRouter, false);
  assert.equal(found.why, "package.json names next");
  assert.deepEqual(Object.keys(found.stack).sort(), Object.keys(NEXT_TODAY).sort(), "no field more or less than the plan's record");
  for (const [field, value] of Object.entries(NEXT_TODAY)) assert.deepEqual(found.stack[field], value, `stack.${field}`);
});

test("the Next literals are the ones today's tools hold in their own source", () => {
  const next = platformOf(tree("next"), { settings: null }).stack;
  assert.equal(DEV_OVERLAY_CSS, `${next.devOverlays.join(", ")} { display: none !important; }`, "browser-guards.mjs DEV_OVERLAY_CSS");
  assert.ok(source("system-capture.mjs").includes(`routeWebSocket(${next.hmrSockets[0]}`), "system-capture.mjs closes the same HMR sockets");
  assert.ok(source("capture-run.mjs").includes(`?? "${next.build.cmd}"`), "capture-run.mjs build default");
  assert.ok(source("capture-run.mjs").includes(`?? "${next.build.serve}"`), "capture-run.mjs serve default");
  assert.ok(source("production-app.mjs").includes(`buildCmd = "${next.build.cmd}", serveCmd = "${next.build.serve}"`), "production-app.mjs defaults");
  const dev = source("dev-server.mjs");
  assert.ok(dev.includes(`"${next.devProbe.hmrPath}"`) && dev.includes(`"${next.devProbe.productionPath}"`) && dev.includes("Next\\.js"), "dev-server.mjs probe");
  assert.ok(source("explore-map.mjs").includes(`/^\\d+-[a-z0-9-]+\\${next.optionExt}$/`), "explore-map.mjs option file pattern");
});

/* ------------------------------------------------------------------ every marker tree */

const EXPECTED = {
  next: { platform: "web", kind: "next" },
  "next-with-android-folder": { platform: "web", kind: "next" },
  capacitor: { platform: "web", kind: "react", bundler: "vite", desktop: null },
  "vite-react": { platform: "web", kind: "react", router: "history", bundler: "vite", optionExt: ".tsx", ownerReader: "react", pin: "runtime", slot: "jsx", specimen: "page-slot" },
  vue: { platform: "web", kind: "vue", router: "history", bundler: "vite", optionExt: ".vue", sourceExts: [".vue"], ownerReader: "vue", slot: "vue", specimen: "page-slot" },
  svelte: { platform: "web", kind: "svelte", router: "none", bundler: "vite", optionExt: ".svelte", sourceExts: [".svelte"], ownerReader: "svelte", slot: "svelte" },
  angular: { platform: "web", kind: "angular", router: "history", bundler: "angular", optionExt: ".ts", sourceExts: [".component.html"], ownerReader: "angular", slot: "angular" },
  plain: { platform: "web", kind: "plain", router: "none", bundler: "none", optionExt: ".js", sourceExts: [".html"], ownerReader: "dom", pin: "runtime", slot: "dom", specimen: "cuts" },
  electron: { platform: "web", kind: "react", bundler: "vite", desktop: "electron" },
  tauri: { platform: "web", kind: "svelte", bundler: "vite", desktop: "tauri" },
  expo: { platform: "react-native", expoRouter: true },
  "rn-bare": { platform: "react-native", expoRouter: false },
  "monorepo-rn": { platform: "react-native", expoRouter: true, appDir: "apps/mobile" },
  "ios-swiftui": { platform: "ios" },
  "ios-xcodegen": { platform: "ios" },
  "android-compose": { platform: "android" },
  flutter: { platform: "flutter" },
};

for (const [name, wanted] of Object.entries(EXPECTED)) {
  test(`the ${name} tree is ${wanted.platform}${wanted.kind ? `/${wanted.kind}` : ""}`, () => {
    const found = platformOf(tree(name), { settings: null });
    assert.ok(found, "a record");
    assert.equal(found.platform, wanted.platform);
    assert.ok(PLATFORMS.includes(found.platform));
    assert.equal(typeof found.why, "string");
    assert.ok(found.why.length > 0 && !found.why.includes("\n"), "why is one line");
    assert.equal(found.expoRouter, wanted.expoRouter ?? false);
    assert.equal(found.appDir, wanted.appDir ?? ".");
    if (wanted.platform !== "web") {
      assert.equal(found.stack, null, "a native platform has no web stack");
      return;
    }
    assert.ok(STACK_KINDS.includes(found.stack.kind));
    for (const [field, value] of Object.entries(wanted)) {
      if (["platform", "expoRouter", "appDir"].includes(field)) continue;
      assert.deepEqual(found.stack[field], value, `stack.${field}`);
    }
  });
}

test("each tree's one-line reason names what decided it", () => {
  const why = (name) => platformOf(tree(name), { settings: null }).why;
  assert.equal(why("next-with-android-folder"), "package.json names next");
  assert.equal(why("expo"), "package.json names react-native");
  assert.equal(why("monorepo-rn"), "apps/mobile/package.json names react-native (a workspace of the root package.json)");
  assert.equal(why("flutter"), "pubspec.yaml depends on the Flutter SDK");
  assert.equal(why("vue"), "package.json names vue");
  assert.equal(why("android-compose"), "app/build.gradle.kts applies com.android.application");
  assert.equal(why("ios-swiftui"), "Shop.xcodeproj is an Xcode project");
  assert.equal(why("ios-xcodegen"), "project.yml is an XcodeGen project with an iOS app target");
  assert.equal(why("plain"), "public/index.html, and no package.json");
});

/* ------------------------------------------------------------------ edges */

test("a package.json naming no UI framework, or one that cannot be read, is a plain web app", () => {
  const bare = platformOf(scratch({ "package.json": pkg({ devDependencies: { "http-server": "14.0.0" } }) }), { settings: null });
  assert.equal(bare.platform, "web");
  assert.equal(bare.stack.kind, "plain");
  assert.equal(bare.why, "package.json names no UI framework");
  const broken = platformOf(scratch({ "package.json": "{ not json", "android/app/build.gradle": "apply plugin: 'com.android.application'" }), { settings: null });
  assert.equal(broken.platform, "web", "any package.json is a web project, even one that does not parse");
  assert.equal(broken.stack.kind, "plain");
});

test("a folder with none of the markers is no project, and a Swift library package is not an app", () => {
  assert.equal(platformOf(scratch({ "notes.txt": "hello" }), { settings: null }), null);
  assert.equal(platformOf(scratch({ "Package.swift": 'let package = Package(name: "Lib", targets: [.target(name: "Lib")])' }), { settings: null }), null);
  const app = platformOf(scratch({ "Package.swift": 'let package = Package(name: "App", products: [.iOSApplication(name: "App", targets: ["App"])])' }), { settings: null });
  assert.equal(app.platform, "ios");
  const below = platformOf(scratch({ "Shop/Shop.xcworkspace/contents.xcworkspacedata": "<Workspace/>" }), { settings: null });
  assert.equal(below.platform, "ios", "an Xcode workspace one folder down");
});

test("a monorepo with a Next workspace stays on today's Next path; one with only web workspaces takes their stack", () => {
  const next = platformOf(
    scratch({
      "package.json": pkg({ workspaces: ["apps/*"] }),
      "apps/web/package.json": pkg({ dependencies: { next: "16.0.0", react: "19.2.0" } }),
      "apps/mobile/package.json": pkg({ dependencies: { "react-native": "0.85.0" } }),
    }),
    { settings: null },
  );
  assert.equal(next.platform, "web");
  assert.equal(next.stack.kind, "next");
  assert.equal(next.appDir, "apps/web");
  const vue = platformOf(
    scratch({ "package.json": pkg({ workspaces: { packages: ["apps/*"] } }), "apps/site/package.json": pkg({ dependencies: { vue: "3.5.13" }, devDependencies: { vite: "7.3.1" } }) }),
    { settings: null },
  );
  assert.equal(vue.stack.kind, "vue");
  const pnpm = platformOf(
    scratch({ "package.json": pkg({}), "pnpm-workspace.yaml": "packages:\n  - 'apps/*'\n", "apps/mobile/package.json": pkg({ dependencies: { expo: "56.0.0" } }) }),
    { settings: null },
  );
  assert.equal(pnpm.platform, "react-native", "pnpm workspaces count too");
});

test("settings name the platform or the stack, and win over detection", () => {
  assert.equal(platformOf(tree("next"), { settings: { platform: "ios" } }).platform, "ios");
  assert.equal(platformOf(tree("next"), { settings: { platform: "ios" } }).why, "settings.json names platform ios");
  const vue = platformOf(tree("plain"), { settings: { stack: "vue" } });
  assert.equal(vue.platform, "web");
  assert.equal(vue.stack.kind, "vue");
  assert.equal(vue.stack.optionExt, ".vue");
  assert.equal(vue.why, "settings.json names stack vue");
  const hash = platformOf(tree("plain"), { settings: { stack: { router: "hash" } } });
  assert.equal(hash.stack.kind, "plain");
  assert.equal(hash.stack.router, "hash", "an object stack overrides single fields");
  const prepared = platformOf(tree("plain"), { settings: { prepare: "python3 build.py" } });
  assert.equal(prepared.stack.build.cmd, "python3 build.py", "a plain app builds with its prepare command");
  assert.equal(prepared.stack.build.static, "public");
  assert.equal(platformOf(tree("next"), { settings: { platform: "windows", stack: "ember" } }).stack.kind, "next", "unknown values are left to the settings check");
  const forcedWeb = platformOf(tree("expo"), { settings: { platform: "web" } });
  assert.equal(forcedWeb.platform, "web");
  assert.equal(forcedWeb.stack.kind, "react");
});

test("without a settings object, the project's design-canvas/settings.json is read", () => {
  const root = scratch({ "package.json": pkg({ dependencies: { next: "16.0.0" } }), "design-canvas/settings.json": JSON.stringify({ appUrl: "http://localhost:3000", platform: "android" }) });
  assert.equal(platformOf(root).platform, "android");
  assert.equal(platformOf(root, { settings: null }).platform, "web", "settings: null reads none");
  const broken = scratch({ "package.json": pkg({ dependencies: { next: "16.0.0" } }), "design-canvas/settings.json": "{ nope" });
  assert.equal(platformOf(broken).stack.kind, "next", "a settings file that does not parse is left to the settings check");
});

/* ------------------------------------------------------------------ nativeApp answers as today */

test("nativeApp answers today's values for Next and Expo trees, and names the platform", () => {
  assert.equal(nativeApp(tree("next")), null);
  assert.equal(nativeApp(tree("next-with-android-folder")), null);
  assert.equal(nativeApp(tree("vite-react")), null);
  assert.equal(nativeApp(tree("plain")), null);
  assert.equal(nativeApp(scratch({ "notes.txt": "x" })), null, "no package as today");
  assert.deepEqual(nativeApp(tree("expo")), { expoRouter: true });
  assert.equal(nativeApp(tree("expo")).platform, "react-native");
  assert.deepEqual(nativeApp(tree("rn-bare")), { expoRouter: false });
  const both = scratch({ "package.json": pkg({ dependencies: { next: "16.0.0", "react-native": "0.85.0" } }) });
  assert.equal(nativeApp(both), null, "a package naming next and react-native is web, as today");
  for (const name of ["ios-swiftui", "android-compose", "flutter"]) {
    const native = nativeApp(tree(name));
    assert.deepEqual(native, { expoRouter: false });
    assert.equal(native.platform, EXPECTED[name].platform);
  }
});

/* ------------------------------------------------------------------ the adapter registry */

test("adapterFor with no adapter file returns the platform's defaults only", async () => {
  const empty = scratch();
  for (const name of Object.keys(EXPECTED)) {
    const found = platformOf(tree(name), { settings: null });
    const adapter = await adapterFor(tree(name), { settings: null, dir: empty });
    assert.equal(adapter.file, null, name);
    assert.equal(adapter.platform, found.platform);
    assert.deepEqual(adapter.stack, found.stack);
    assert.equal(adapter.id, found.platform === "web" ? `web-${found.stack.kind}` : found.platform);
    const { id, file, platform, stack, expoRouter, appDir, why, ...rest } = adapter;
    assert.deepEqual(rest, defaultsFor(found.platform, found.stack), `${name}: nothing but the defaults`);
  }
  assert.equal(await adapterFor(scratch({ "notes.txt": "x" }), { settings: null }), null, "no project, no adapter");
});

test("the defaults are today's behavior: a web app in the browser, a React Native app as today's Expo path", () => {
  const web = defaultsFor("web", platformOf(tree("next"), { settings: null }).stack);
  assert.deepEqual(web.capabilities, { capture: "browser", explorer: "browser", slot: true, page: true, specimen: true, system: true, openProof: "browser", network: "browser", abortsWrites: true });
  assert.equal(web.option.ext, ".tsx");
  assert.equal(web.option.file(2, "calm-list"), "2-calm-list.tsx");
  assert.equal(web.option.idOf("design-canvas/project/explore/a/q1/2-calm-list.tsx"), "2-calm-list");
  assert.ok(web.option.pattern.test("2-calm-list.tsx") && !web.option.pattern.test("inside.tsx"));
  for (const hook of ["lintOption", "routeFiles", "sourceIndex", "installPlan", "prepare", "openDriver", "specimenSource"]) assert.equal(web[hook], null, hook);
  assert.equal(web.option.registry, null);
  const rn = defaultsFor("react-native", null);
  assert.deepEqual(rn.capabilities, { capture: "device", explorer: "browser", slot: false, page: true, specimen: false, system: false, openProof: "later", network: "none", abortsWrites: false });
});

test("an adapter file is merged over the defaults, and Next never loads one", async () => {
  const dir = scratch({
    "web-vue.mjs": `export default { capabilities: { slot: false }, option: { ext: ".vue" }, routeFiles: () => [{ route: "/", file: "src/App.vue", dynamic: false }] };\n`,
    "web-next.mjs": `export default { capabilities: { capture: "device" } };\n`,
  });
  const vue = await adapterFor(tree("vue"), { settings: null, dir });
  assert.equal(vue.file, path.join(dir, "web-vue.mjs"));
  assert.equal(vue.capabilities.slot, false);
  assert.equal(vue.capabilities.capture, "browser", "capabilities merge field by field");
  assert.equal(vue.option.ext, ".vue");
  assert.equal(typeof vue.option.file, "function", "option merges field by field");
  assert.deepEqual(vue.routeFiles(), [{ route: "/", file: "src/App.vue", dynamic: false }]);
  assert.equal(vue.lintOption, null);
  const next = await adapterFor(tree("next"), { settings: null, dir });
  assert.equal(next.file, null, "Next keeps today's code path");
  assert.equal(next.capabilities.capture, "browser");
});
