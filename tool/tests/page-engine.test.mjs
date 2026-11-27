/**
 * The engine a project's pages open in (page-engine.mjs): Safari's (WebKit) for a Tauri app, Chromium for every other web app,
 * the setting or CANVAS_BROWSER_ENGINE over both; a Tauri app's desktop frames at its window's size; Safari's engine installed as
 * the skill's third browser build; the setting refused when it names neither engine.
 *
 *   node --test tool/tests/page-engine.test.mjs
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { SKILL_BROWSERS, skillBrowserCommand } from "../../scripts/seams.mjs";
import { desktopViewport, isTauriApp, pageEngine, settingsFileOf, tauriWindow } from "../page-engine.mjs";
import { readSettingsSafe } from "../project-settings.mjs";

const made = [];
after(() => made.forEach((dir) => rmSync(dir, { recursive: true, force: true })));
const project = (files = {}) => {
  const dir = mkdtempSync(path.join(tmpdir(), "page-engine-"));
  made.push(dir);
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    writeFileSync(path.join(dir, name), typeof text === "string" ? text : JSON.stringify(text));
  }
  return dir;
};
const NO_ENV = {};

test("a Tauri app is told by its config, its Cargo manifest or its packages; a plain web app is not one", () => {
  assert.equal(isTauriApp(project({ "src-tauri/tauri.conf.json": {} })), true);
  assert.equal(isTauriApp(project({ "src-tauri/Cargo.toml": '[dependencies]\ntauri = { version = "2" }\n' })), true);
  assert.equal(isTauriApp(project({ "package.json": { devDependencies: { "@tauri-apps/cli": "^2" } } })), true);
  assert.equal(isTauriApp(project({ "package.json": { dependencies: { react: "^19" } }, "index.html": "<h1>Hi</h1>" })), false);
  assert.equal(isTauriApp(project({ "src-tauri/Cargo.toml": "[dependencies]\nserde = \"1\"\n" })), false, "a Rust folder without Tauri");
});

test("Safari's engine for a Tauri app, Chromium for every other; the setting and the variable decide over both", () => {
  const tauri = project({ "src-tauri/tauri.conf.json": {} });
  const web = project({ "index.html": "<h1>Hi</h1>" });
  assert.equal(pageEngine(tauri, {}, NO_ENV), "webkit");
  assert.equal(pageEngine(web, {}, NO_ENV), "chromium");
  assert.equal(pageEngine(tauri, { browserEngine: "chromium" }, NO_ENV), "chromium", "the setting takes Chromium back");
  assert.equal(pageEngine(web, { browserEngine: "webkit" }, NO_ENV), "webkit", "any web app can ask for Safari's engine");
  assert.equal(pageEngine(web, { browserEngine: "chromium" }, { CANVAS_BROWSER_ENGINE: "webkit" }), "webkit", "the variable over the setting");
  assert.equal(pageEngine(web, { browserEngine: "gecko" }, NO_ENV), "chromium", "an unknown name changes nothing here (the settings refuse it)");
});

test("a Tauri app's desktop frames are its first window's size (v2 and v1 configs), else Tauri's default; other apps keep theirs", () => {
  assert.deepEqual(tauriWindow(project({ "src-tauri/tauri.conf.json": { app: { windows: [{ width: 1000, height: 680 }] } } })), { w: 1000, h: 680 });
  assert.deepEqual(tauriWindow(project({ "src-tauri/tauri.conf.json": { tauri: { windows: [{ width: 900.4, height: 640 }] } } })), { w: 900, h: 640 });
  assert.deepEqual(tauriWindow(project({ "src-tauri/tauri.conf.json": { app: { windows: [] } } })), { w: 800, h: 600 });
  assert.deepEqual(desktopViewport(project({ "src-tauri/tauri.conf.json": { app: { windows: [{ width: 1200, height: 800 }] } } })), { w: 1200, h: 800 });
  assert.deepEqual(desktopViewport(project({ "index.html": "x" })), { w: 1440, h: 900 });
});

test("Safari's engine is the skill's third browser build, installed by its own command", () => {
  assert.equal(SKILL_BROWSERS.webkit.browser, "webkit");
  assert.match(skillBrowserCommand("/skill", "webkit"), /cli\.js" install webkit$/);
  assert.match(skillBrowserCommand("/skill"), /install --only-shell chromium$/, "the capture's own build is unchanged");
  assert.match(skillBrowserCommand("/skill", "window"), /install --no-shell chromium$/);
});

test("settings.json takes browserEngine as chromium or webkit and refuses anything else", () => {
  const good = project({ "design-canvas/settings.json": { appUrl: "http://localhost:3000", browserEngine: "webkit" } });
  assert.equal(readSettingsSafe(path.join(good, "design-canvas")).settings?.browserEngine, "webkit");
  assert.equal(settingsFileOf(good).browserEngine, "webkit");
  const bad = project({ "design-canvas/settings.json": { appUrl: "http://localhost:3000", browserEngine: "gecko" } });
  const read = readSettingsSafe(path.join(bad, "design-canvas"));
  assert.match(String(read.error ?? read.problem ?? ""), /"browserEngine" is "chromium" or "webkit"/);
});
