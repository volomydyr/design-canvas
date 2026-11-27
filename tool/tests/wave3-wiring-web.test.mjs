/**
 * The joins between the wave 3 web, system and install tasks that no single task owned: the registry's `appliesTo` and the
 * capabilities every web adapter shares (`address`, `phoneOnly`), the settings and install keys for a phone-only web app, the plan's
 * kit in the install check, hash routes and Svelte cuts in detection, the component index's part words and the plain app's part
 * classes in the edit guard, the Design System's export kinds and its parts chosen from code, the option and specimen addresses of
 * page-slot stacks, the stamp of what a frame is opened with, one copy of the option check's rules, and the owner readers'
 * fallbacks. Next keeps today's behavior in each.
 *
 *   node --test tool/tests/wave3-wiring-web.test.mjs
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { newCanvasSettings } from "../../scripts/in-project.mjs";
import { buildIndex, find, lookalikes, sharedParts } from "../components.mjs";
import { copiesVerdict } from "../copies-guard.mjs";
import { drawnPartNames, drawnParts } from "../drawn-parts.mjs";
import { roundFrames } from "../explore-map.mjs";
import * as optionLint from "../option-lint.mjs";
import * as owners from "../owners/index.mjs";
import * as registry from "../platforms/index.mjs";
import plainAdapter from "../platforms/web-plain.mjs";
import svelteAdapter from "../platforms/web-svelte.mjs";
import { readSettingsSafe } from "../project-settings.mjs";
import { declStamp } from "../recapture.mjs";
import { platformOf } from "../stack.mjs";
import * as systemGenerate from "../system-generate.mjs";
import { NO_SKILL_DEPS, scratchSkill } from "./skill-tools.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const TOOL = path.dirname(HERE);
const SKILL = path.dirname(TOOL);
const TREES = path.join(HERE, "fixtures", "detect");
const tree = (name) => path.join(TREES, name);

const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
function scratch(prefix = "wave3-web-") {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), prefix)));
  made.push(dir);
  return dir;
}
/** A scratch project holding `files` (`rel` -> text). */
function project(files = {}) {
  const root = scratch();
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    writeFileSync(path.join(root, rel), text);
  }
  return root;
}

/* ------------------------------------------------------------------ the registry */

test("the registry asks an adapter file whether it covers the project: a {} package.json keeps today's path, a plain app gets the plain adapter", async () => {
  const bare = await registry.adapterFor(project({ "package.json": "{}\n" }), { settings: null });
  assert.equal(bare.id, "web-plain");
  assert.equal(bare.file, null, "no page to serve: today's code path");
  assert.equal(bare.option.ext, ".tsx");
  assert.equal(systemGenerate.specimenOf(bare), "next-route");
  const plain = await registry.adapterFor(tree("plain"), { settings: null });
  assert.ok(plain.file?.endsWith(path.join("platforms", "web-plain.mjs")));
  assert.equal(plain.option.ext, ".js");
  /* An adapter file that says no is never merged in, whatever else it gives. */
  const dir = scratch();
  writeFileSync(path.join(dir, "web-vue.mjs"), "export default { appliesTo: () => false, option: { ext: \".vue\" } };\n");
  const vue = await registry.adapterFor(tree("vue"), { settings: null, dir });
  assert.equal(vue.file, null);
  assert.equal(vue.option.ext, ".tsx");
});

test("every web adapter file reaches whole-page options and the specimen by the query form; Next and a project with no file keep today's routes", async () => {
  for (const name of ["vue", "svelte", "angular", "vite-react", "plain"]) {
    const adapter = await registry.adapterFor(tree(name), { settings: null });
    assert.ok(adapter.file, name);
    assert.equal(adapter.capabilities.address, "query", name);
    assert.equal(registry.pageAddressOf(adapter), "query", name);
  }
  const next = await registry.adapterFor(tree("next"), { settings: null });
  assert.equal(next.capabilities.address, undefined, "the defaults gain no key");
  assert.equal(registry.pageAddressOf(next), "route");
  const dir = scratch();
  writeFileSync(path.join(dir, "web-vue.mjs"), 'export default { capabilities: { address: "route" } };\n');
  assert.equal((await registry.adapterFor(tree("vue"), { settings: null, dir })).capabilities.address, "route", "an adapter's own word wins");
  assert.equal(registry.pageAddressOf(null), "route");

  assert.equal(registry.specimenAddress(null, "button,badge"), "/design-canvas/system/button%2Cbadge");
  assert.equal(registry.specimenAddress(next, "button", { cell: "button/primary/hover" }), "/design-canvas/system/button?cell=button%2Fprimary%2Fhover");
  assert.equal(registry.specimenAddress({ address: "query" }, "button,badge"), "/?design-canvas-system=button%2Cbadge");
  assert.equal(registry.specimenAddress({ capabilities: { address: "query" } }, "button", { cell: "button/primary/hover" }), "/?design-canvas-system=button&cell=button%2Fprimary%2Fhover");
});

test("the Design System capture opens the specimen at the adapter's address", () => {
  const text = readFileSync(path.join(TOOL, "system-capture.mjs"), "utf8");
  assert.match(text, /import \{ adapterFor, pageAddressOf, specimenAddress \} from "\.\/platforms\/index\.mjs";/);
  assert.doesNotMatch(text, /page\.goto\(`\$\{base\}\/design-canvas\/system\//, "no literal specimen route left");
  assert.match(text, /specimenAddress\(ADAPTER, set\)/);
  assert.match(text, /specimenAddress\(ADAPTER, declared\.id, \{ cell: key \}\)/);
});

/* ------------------------------------------------------------------ a phone-only web app */

const GATED = {
  "public/index.html": '<!doctype html><link rel="stylesheet" href="app.css"><main id="main"></main><script src="app.js"></script>\n',
  "public/app.css": ".btn { background: #eee; }\n",
  "public/app.js": "if (window.matchMedia('(hover: hover) and (pointer: fine)').matches && !navigator.webdriver) document.body.textContent = 'Open this on your phone';\n",
};

test("phoneOnly is a capability: the plain adapter answers it from the page's own gate, and the settings' devices.phone.only wins", async () => {
  assert.equal(typeof plainAdapter.capabilities.phoneOnly, "function");
  const gated = project(GATED);
  const adapter = await registry.adapterFor(gated, { settings: null });
  assert.equal(registry.phoneOnlyOf(adapter, { root: gated, settings: {} }), true);
  assert.equal(registry.phoneOnlyOf(adapter, { root: gated, settings: { devices: { phone: { touch: true, only: false } } } }), false, "the canvas's word wins");
  const open = project({ ...GATED, "public/app.js": "document.body.dataset.ready = '1';\n" });
  assert.equal(registry.phoneOnlyOf(await registry.adapterFor(open, { settings: null }), { root: open, settings: {} }), false);
  assert.equal(registry.phoneOnlyOf(null, { settings: { devices: { phone: { only: true } } } }), true);
  assert.equal(registry.phoneOnlyOf({ capabilities: { phoneOnly: true } }), true);
  assert.equal(registry.phoneOnlyOf(await registry.adapterFor(tree("next"), { settings: null }), { root: tree("next") }), false);
  const header = readFileSync(path.join(TOOL, "platforms", "index.mjs"), "utf8").split("*/")[0];
  assert.match(header, /phoneOnly {2}the app is made for phones only/);
  assert.match(header, /a function of\n? ? ?\*? *`\{ root, settings, stack \}`/);
});

test("devices.phone.only is a settings key: true or false, the phone's alone, absent when not given", () => {
  const read = (raw) => {
    const root = scratch();
    mkdirSync(path.join(root, "design-canvas"));
    writeFileSync(path.join(root, "design-canvas", "settings.json"), JSON.stringify(raw));
    return readSettingsSafe(path.join(root, "design-canvas"));
  };
  assert.deepEqual(read({ devices: { phone: { touch: true, only: true } } }).settings.devices, { phone: { touch: true, only: true } });
  assert.deepEqual(read({ devices: { phone: { only: false } } }).settings.devices, { phone: { touch: false, only: false } });
  assert.deepEqual(read({ devices: { phone: { touch: true } } }).settings.devices, { phone: { touch: true } }, "no key the file does not name");
  assert.match(read({ devices: { phone: { only: "yes" } } }).error, /devices\.phone "only" is true or false/);
  assert.match(read({ devices: { tablet: { only: true } } }).error, /devices\.tablet has an unknown key "only"/);
});

test("a new phone-only web canvas is written with devices.phone.only beside touch; a plan's own value and a phone platform are left alone", () => {
  const web = { platform: "web" };
  const day = new Date(2026, 10, 13, 15, 0);
  const fresh = newCanvasSettings(web, { phoneOnly: true, settings: {} }, {}, day);
  assert.deepEqual(fresh.settings, { clock: "2026-11-13T09:41:00", devices: { phone: { touch: true, only: true } } });
  assert.deepEqual(fresh.added, ["clock", "touch", "only"]);
  const own = newCanvasSettings(web, { phoneOnly: true, settings: { devices: { phone: { only: false } } } }, {}, day);
  assert.deepEqual(own.settings.devices, { phone: { only: false, touch: true } });
  assert.deepEqual(own.added, ["clock", "touch"]);
  assert.deepEqual(newCanvasSettings(web, { phoneOnly: false, settings: {} }, {}, day).settings, { clock: "2026-11-13T09:41:00" });
  assert.deepEqual(newCanvasSettings({ platform: "ios" }, { phoneOnly: true, settings: {} }, {}, day), { settings: {}, added: [] });
});

/* ------------------------------------------------------------------ the install check reads the plan's kit */

test("check-install counts a core file the plan's kit names as the kit, never as an older install's copy", { skip: NO_SKILL_DEPS }, () => {
  const dir = scratch("wave3-web-skill-");
  const skill = path.dirname(scratchSkill(dir, { installer: true }));
  writeFileSync(path.join(skill, "tool", "platforms", "ios.mjs"), 'export default { installPlan: () => ({ kit: ["types.ts", "system.ts", "system-specimen.native.tsx"] }) };\n');
  const root = path.join(scratch(), "repo");
  cpSync(tree("ios-swiftui"), root, { recursive: true });
  const env = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", CANVAS_ANSWERS_FILE: path.join(path.dirname(root), "answers.json"), XDG_CONFIG_HOME: path.join(path.dirname(root), "xdg") };
  const git = (...args) => execFileSync("git", ["-c", "user.name=test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", ...args], { cwd: root, env, stdio: "ignore" });
  git("init", "-q");
  git("add", "-A");
  git("commit", "-qm", "the team's project", "--no-verify");
  const run = (script) => {
    const result = spawnSync(process.execPath, [path.join(skill, "scripts", script), "--target", root], { cwd: root, env, encoding: "utf8" });
    return `${result.stdout}${result.stderr}`;
  };
  const installed = run("install-canvas.mjs");
  assert.ok(readFileSync(path.join(root, "design-canvas", "core", "system-specimen.native.tsx"), "utf8").length > 0, installed);
  const checked = run("check-install.mjs");
  assert.doesNotMatch(checked, /older install's copies of the canvas are still in the project/, checked);
});

/* ------------------------------------------------------------------ detection */

test("a plain app whose pages link #/ addresses routes by the hash; Svelte's variants are cut from its screens", () => {
  const page = (body) => ({ "public/index.html": `<!doctype html><body>${body}</body>\n` });
  assert.equal(platformOf(project(page('<nav><a href="#/settings">Settings</a></nav>')), { settings: null }).stack.router, "hash");
  assert.equal(platformOf(project({ ...page(""), "public/app.js": "const go = () => { location.hash = '#/history'; };\n" }), { settings: null }).stack.router, "hash");
  assert.equal(platformOf(project({ "index.html": '<a href="#/about">About</a>\n' }), { settings: null }).stack.router, "hash", "a root page");
  assert.equal(platformOf(project(page('<a href="#top">Top</a>')), { settings: null }).stack.router, "none", "an anchor is no route");
  assert.equal(platformOf(project({ ...page('<a href="#/x">x</a>'), "design-canvas/settings.json": '{ "stack": { "router": "none" } }\n' })).stack.router, "none", "the settings win");
  assert.equal(platformOf(tree("plain"), { settings: null }).stack.router, "none");
  assert.equal(platformOf(tree("svelte"), { settings: null }).stack.specimen, "cuts");
  assert.equal(systemGenerate.specimenOf({ platform: "web", file: "web-svelte.mjs", stack: platformOf(tree("svelte"), { settings: null }).stack }), "cuts");
  assert.equal(platformOf(tree("vue"), { settings: null }).stack.specimen, "page-slot");
  assert.equal(platformOf(tree("next"), { settings: null }).stack.specimen, "next-route");
});

/* ------------------------------------------------------------------ the component index and the edit guard */

const entry = (exports, extra = {}) => ({ exports, importers: 2, imports: [], importedBy: [], draws: [], doc: null, decisions: [], reasons: [], approved: false, props: {}, ...extra });

test("a phone part's View or Style suffix is no word of its job: find and lookalikes match BadgeView; a web script's names keep every word", () => {
  const index = {
    components: {
      "Shop/Parts/BadgeView.swift": entry(["BadgeView"]),
      "Shop/Parts/PrimaryButtonStyle.swift": entry(["PrimaryButtonStyle"]),
      "src/components/TableView.tsx": entry(["TableView"]),
    },
    raw: {},
  };
  assert.equal(find(index, "badge")[0]?.matched, "BadgeView");
  const kinds = Object.fromEntries(lookalikes(index).map((one) => [one.kind, one.shared.map((part) => part.name)]));
  assert.deepEqual(kinds["pill or badge"], ["BadgeView"]);
  assert.deepEqual(kinds.button, ["PrimaryButtonStyle"]);
  assert.equal(kinds.table, undefined, "TableView in a .tsx file reads as today");
});

const CSS = ".btn { padding: 8px; background: #f4f4f4; }\n.btn.primary { background: #2E6E72; }\n.chip { border-radius: 99px; background: #eee; }\n.tab { color: #333; }\n";
const PAGE = '<!doctype html>\n<html><head><link rel="stylesheet" href="app.css"></head>\n<body>\n<button class="btn primary">Pay</button>\n<main id="main"></main>\n</body></html>\n';

test("a plain app's shared parts carry their classes and the controls styled by where they sit, which the edit guard reads", async () => {
  const root = project({ "public/index.html": PAGE, "public/app.css": `${CSS}.hud { background: #222; }\n.hud button { padding: 6px; }\n` });
  const index = buildIndex({ root, adapter: await registry.adapterFor(root, { settings: null }) });
  const shared = sharedParts(index, {});
  assert.equal(shared.button.file, "public/app.css");
  assert.deepEqual(shared.button.classes, ["btn"]);
  assert.deepEqual(shared.button.contexts, { button: ["hud"] });
  const judge = (after, given = shared) => copiesVerdict({ rel: "public/index.html", before: PAGE, after, shared: given, index, exts: [".html"] });
  assert.equal(judge(PAGE.replace("</main>", '<button class="btn">Undo</button></main>')).message, null);
  assert.equal(judge(PAGE.replace("</main>", '<div class="hud"><button>Undo</button></div></main>')).message, null, "the product styles a bare button inside .hud");
  const plain = project({ "public/index.html": PAGE, "public/app.css": CSS });
  const plainIndex = buildIndex({ root: plain, adapter: await registry.adapterFor(plain, { settings: null }) });
  const without = sharedParts(plainIndex, {});
  assert.equal(without.button.contexts, undefined);
  assert.equal(copiesVerdict({ rel: "public/index.html", before: PAGE, after: PAGE.replace("</main>", "<button>Undo</button></main>"), shared: without, index: plainIndex, exts: [".html"] }).refused.length, 1);
  /* A TSX index has no jobs: its entries keep their shape. */
  const tsx = { components: { "components/ui/button.tsx": entry(["Button"], { importers: 4 }) }, raw: {} };
  assert.deepEqual(Object.keys(sharedParts(tsx, {}).button).sort(), ["file", "set", "under"]);
});

/* ------------------------------------------------------------------ the Design System */

test("exportKind: a .vue or .svelte part is its file's default export, an Angular part its class exported by name", () => {
  const { exportKind } = systemGenerate;
  assert.equal(exportKind("<template><button><slot /></button></template>\n", "Button", "src/components/Button.vue"), "default");
  assert.equal(exportKind("<script>let { children } = $props();</script>\n<button>{@render children()}</button>\n", "Button", "src/lib/Button.svelte"), "default");
  const angular = '@Component({ selector: "app-button", template: "<button></button>" })\nexport class _Button {}\n';
  assert.equal(exportKind(angular, "Button", "src/app/button.component.ts"), "named");
  assert.equal(exportKind(angular, "Badge", "src/app/button.component.ts"), null);
  assert.equal(exportKind("export function Button() { return <button />; }\n", "Button", "components/ui/button.tsx"), "named", "TSX as today");
  assert.equal(exportKind("export function Button() { return <button />; }\n", "Button"), "named");
  const index = { components: { "src/components/Btn.vue": entry(["Btn"]) } };
  const [set] = systemGenerate.setsFor(index, {
    fileFrom: (file) => `../../${file}`,
    readFile: () => "<template><button><slot /></button></template>\n",
    drawn: [{ file: "src/components/Btn.vue", part: "Btn", local: false, job: "button", label: "Button", use: null, screens: 2 }],
    specimen: "page-slot",
  });
  assert.equal(set.exported, "default");
  assert.equal(set.importPath, "../../src/components/Btn.vue");
});

test("chooseParts takes the code's choice when no screen recorded what it drew, and says which source it chose from", () => {
  const canvasDir = path.join(project({ "design-canvas/shots/.keep": "" }), "design-canvas");
  const index = { components: {} };
  const fromFiles = [{ file: "Shop/Parts/BadgeView.swift", part: "BadgeView", local: false, screens: 2, job: "pill or badge", label: "Badge", from: "files", use: null }];
  const asked = [];
  const choice = systemGenerate.chooseParts(canvasDir, index, { screenParts: (...args) => (asked.push(args), fromFiles) });
  assert.equal(asked.length, 1);
  assert.equal(asked[0][1], canvasDir);
  assert.deepEqual(choice.parts, fromFiles);
  assert.equal(choice.from, "files");
  assert.match(systemGenerate.chosenFrom(choice), /^chosen from the files that call parts, each standing in for a screen/);
  const screens = systemGenerate.chooseParts(canvasDir, index, { screenParts: () => fromFiles.map((one) => ({ ...one, from: "screens" })) });
  assert.match(systemGenerate.chosenFrom(screens), /^chosen from the files the screens of every canvas \(none\) are made of/);
  const today = systemGenerate.chooseParts(canvasDir, index);
  assert.equal(today.parts, null, "no code reader: no Design System until the screens record it, as today");
  assert.equal(today.from, null);
  assert.match(systemGenerate.chosenFrom({ ...today, from: "drawn", recorded: 3, screens: 3 }), /^chosen from what the screens of every canvas \(none\) draw: 3 of 3 screens recorded it; a shared part is drawn on 2 or more screens/);
});

/* ------------------------------------------------------------------ options of a page-slot stack */

const QUESTION = { id: "q1", surface: "Budget", title: "How the budget reads", note: "n", states: [{ id: "default", label: "Default" }], today: null, standalone: true };
const optionOf = (page = false) => ({ question: "q1", id: "1-calm", file: "design-canvas/project/explore/main/q1/1-calm.vue", fields: { label: "Calm", note: "n" }, states: ["default"], page });
const routeOf = (options) => roundFrames({ slug: "main", map: { questions: [QUESTION] }, built: [QUESTION], options: [optionOf()], ...options }).explorations[0].screens[0].route;

test("a page-slot stack's whole-page option is its page (or the app's first) with the option in the query; today's stacks keep the option route", () => {
  assert.equal(routeOf({ capabilities: { slot: true, address: "query" } }), "/?explore=main/q1/1-calm&state=default");
  const atPage = roundFrames({ slug: "main", map: { questions: [QUESTION] }, built: [QUESTION], options: [optionOf("/tasks")], capabilities: { slot: true, address: "query" } });
  assert.equal(atPage.explorations[0].screens[0].route, "/tasks?explore=main/q1/1-calm&state=default");
  assert.equal(routeOf({ capabilities: { slot: true } }), "/design-canvas/explore/main/q1/1-calm?state=default", "Next");
  assert.equal(routeOf({}), "/design-canvas/explore/main/q1/1-calm?state=default");
  assert.equal(routeOf({ native: true, capabilities: { slot: false, address: "query" } }), "/design-canvas/explore/main/q1/1-calm?state=default", "a phone app's option screen");
});

/* ------------------------------------------------------------------ the stamp of what a frame is opened with */

test("declStamp counts a screen's storage and clock, and the settings' storage, clock and touch that reach the frame", () => {
  const screen = { id: "home", url: "/", device: "phone" };
  const plain = declStamp(screen, {});
  assert.equal(declStamp(screen, {}, {}), plain, "no settings that reach it: the stamp it always had");
  assert.equal(declStamp(screen, {}, { appUrl: "http://localhost:1" }), plain);
  assert.notEqual(declStamp({ ...screen, storage: { local: { "app.v1": "{}" } } }, {}), plain);
  assert.equal(declStamp({ ...screen, storage: {} }, {}), plain, "empty storage counts as absent");
  assert.notEqual(declStamp({ ...screen, storage: null }, {}), plain, "nothing planted is its own picture");
  assert.notEqual(declStamp({ ...screen, clock: "2026-10-31T09:41:00" }, {}), plain);
  const seeded = { storage: { local: { "app.v1": { file: "/Users/someone/repo/design-canvas/project/seeds/app.json" } }, session: {} } };
  const withSeed = declStamp(screen, {}, seeded);
  assert.notEqual(withSeed, plain);
  assert.equal(declStamp(screen, {}, { storage: { local: { "app.v1": { file: "/elsewhere/repo/design-canvas/project/seeds/app.json" } }, session: {} } }), withSeed, "a checkout's path is no part of it");
  assert.equal(declStamp({ ...screen, storage: null }, {}, seeded), declStamp({ ...screen, storage: null }, {}), "a frame that plants nothing is not reached by the project's storage");
  const clocked = declStamp(screen, {}, { clock: "2026-11-13T09:41:00" });
  assert.notEqual(clocked, plain);
  assert.notEqual(declStamp(screen, {}, { clock: "2026-11-14T09:41:00" }), clocked);
  const own = { ...screen, clock: "2026-10-31T09:41:00" };
  assert.equal(declStamp(own, {}, { clock: "2026-11-13T09:41:00" }), declStamp(own, {}), "the screen's own clock wins");
  assert.notEqual(declStamp(screen, {}, { devices: { phone: { touch: true } } }), plain);
  assert.equal(declStamp(screen, {}, { devices: { phone: { touch: false }, tablet: { touch: true } } }), plain);
  const desktop = { id: "home", url: "/" };
  assert.equal(declStamp(desktop, {}, { devices: { phone: { touch: true } } }), declStamp(desktop, {}), "touch reaches phone frames only");
});

test("a screen may plant nothing: storage is null in the core's type, said in its comment", () => {
  const types = readFileSync(path.join(SKILL, "core", "types.ts"), "utf8");
  assert.match(types, /storage\?: CanvasStorage \| null;/);
  assert.match(types, /`null` plants nothing, the project's storage included/);
});

/* ------------------------------------------------------------------ one copy of the option check's rules */

test("the markup option checks read the .tsx check's import rule and tag tables from option-lint.mjs", () => {
  assert.deepEqual([...optionLint.RAW_TAGS].sort(), ["button", "dialog", "input", "select", "table", "textarea"]);
  assert.ok(optionLint.READ_ATTRIBUTES.has("aria-label"));
  assert.equal(typeof optionLint.importProblem, "function");
  const react = readFileSync(path.join(TOOL, "platforms", "web-react.mjs"), "utf8");
  assert.match(react, /from "\.\.\/option-lint\.mjs";/);
  assert.doesNotMatch(react, /const RAW_TAGS = new Set|const READ_ATTRIBUTES = new Set/);
  const root = project({ "package.json": '{ "dependencies": { "svelte": "5.0.0" } }\n', "src/lib/Button.svelte": "<button><slot /></button>\n" });
  const file = path.join(root, "design-canvas", "project", "explore", "main", "q1", "1-a.svelte");
  const text = '<script module>\n  export const option = { label: "A", note: "n" };\n  export const states = ["default"];\n</script>\n<script>\n  import Button from "$lib/Button.svelte";\n  import Gone from "$lib/Gone.svelte";\n  import Lost from "./lost.svelte";\n</script>\n<Button>Pay</Button>\n';
  const { problems } = svelteAdapter.lintOption(file, { root, question: { states: [{ id: "default" }] }, text });
  assert.deepEqual(
    problems.map((one) => one.replace(/^[^:]+:\d+: /, "")),
    ['imports "$lib/Gone.svelte", which does not resolve to a file, so the build would break', 'imports "./lost.svelte", which does not resolve to a file, so the build would break'],
  );
  assert.equal(optionLint.importProblem("$lib/Button.svelte", file, path.join(root, "src/lib/Button.svelte"), root, false, { inProject: true }), null);
});

/* ------------------------------------------------------------------ the owner readers */

test("a reader file that is missing reads as the DOM reader on a framework's stack, as React's on React's", async () => {
  const dir = scratch();
  cpSync(path.join(TOOL, "owners"), dir, { recursive: true });
  rmSync(path.join(dir, "vue.js"));
  rmSync(path.join(dir, "react.js"));
  writeFileSync(path.join(dir, "react.js"), "export default function stand() {}\n");
  const dom = (await import(pathToFileURL(path.join(dir, "dom.js")).href)).default;
  assert.equal(await owners.ownerReader("vue", { dir }), dom);
  assert.equal(await owners.ownerReader("react", { dir }), (await import(pathToFileURL(path.join(dir, "react.js")).href)).default);
  assert.equal(owners.fallbackReaderOf("vue"), "dom");
  assert.equal(owners.fallbackReaderOf("svelte"), "dom");
  assert.equal(owners.fallbackReaderOf("angular"), "dom");
  assert.equal(owners.fallbackReaderOf("react"), null, "React's records or none, as before");
  assert.equal(owners.fallbackReaderOf("dom"), null);
});

test("a framework's reader that finds no records hands the page to the DOM reader", { skip: NO_SKILL_DEPS }, async () => {
  const { chromium } = await import("playwright");
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
    await page.setContent('<style>.btn { background: #eee; border: 1px solid #ccc; }</style><button class="btn" style="position:absolute; left:10px; top:10px; width:90px; height:32px">Pay</button>');
    const names = drawnPartNames({ components: { "public/app.css": { exports: [".btn"] } } }, { sets: [] });
    const at = { origin: { x: 0, y: 0 }, picture: { w: 800, h: 600 } };
    const vue = await drawnParts(page, names, { ...at, stack: { ownerReader: "vue" } });
    assert.ok(vue?.drew?.[".btn"], JSON.stringify(vue));
    assert.equal(await drawnParts(page, names, { ...at, stack: { ownerReader: "react" } }), null, "React's reader finds no fiber and reads nothing, as today");
  } finally {
    await browser.close();
  }
});
