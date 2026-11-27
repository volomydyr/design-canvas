/**
 * The causes behind the web end-to-end runs (web-plain.e2e, web-frameworks.e2e), each reproduced without a browser:
 *
 *   - a hash-routed page's Open goes through the canvas server with its parameter in the query, before the `#/...` the app reads
 *     (core/types.ts `replayedOpen`, the viewer's link; tool/live-pass.mjs `replayedAddress`, the check's visit)
 *   - an app with no router package that switches pages on `#/` addresses in its component files is a hash-routed app
 *     (tool/stack.mjs), so the explorer finds those pages
 *   - a Vite app's canvas build keeps what the capture reads of which component drew what: the components' names and the
 *     framework's development records (tool/production-app.mjs)
 *
 *   node --test tool/tests/web-e2e-causes.test.mjs
 *
 * WEB_E2E_CAUSES_SKILL names another copy of the skill to read the same files from (to see the defects on a copy without the fixes).
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { pathToFileURL } from "node:url";

import { NO_SKILL_DEPS, SKILL } from "./skill-tools.mjs";

const UNDER_TEST = process.env.WEB_E2E_CAUSES_SKILL ? path.resolve(process.env.WEB_E2E_CAUSES_SKILL) : SKILL;
const load = (rel) => import(pathToFileURL(path.join(UNDER_TEST, rel)).href);

const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
function project(files) {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "web-causes-")));
  made.push(root);
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    writeFileSync(path.join(root, rel), text);
  }
  return root;
}

test("a hash-routed page's Open carries its parameter in the query, before the hash the app reads", async () => {
  const { replayedAddress } = await load("tool/live-pass.mjs");
  const where = { slug: "pages", canvasBase: "http://localhost:4100", base: "http://127.0.0.1:3000" };
  assert.equal(replayedAddress({ id: "settings", route: "/#/settings" }, where), "http://127.0.0.1:4100/?design-canvas-open=pages~settings#/settings");
  assert.equal(replayedAddress({ id: "about", route: "/app/#/about?tab=2" }, where), "http://127.0.0.1:4100/app/?design-canvas-open=pages~about#/about?tab=2");
  assert.equal(replayedAddress({ id: "plan", route: "/plan" }, where), "http://127.0.0.1:4100/plan?design-canvas-open=pages~plan", "an address without a hash is as before");

  const types = await load("core/types.ts");
  const had = globalThis.window;
  globalThis.window = { location: { pathname: "/design-canvas/pages" } };
  try {
    types.setOpenThrough(true);
    assert.equal(types.replayedOpen({ id: "settings", route: "/#/settings" }), "/?design-canvas-open=pages~settings#/settings", "the viewer's Open links the same address");
    assert.equal(types.replayedOpen({ id: "plan", route: "/plan?tab=2" }), "/plan?tab=2&design-canvas-open=pages~plan");
  } finally {
    types.setOpenThrough(false);
    globalThis.window = had;
  }
});

test("an app with no router package whose components link #/ addresses routes by the hash", async () => {
  const { platformOf } = await load("tool/stack.mjs");
  const vite = (deps, files) => project({ "package.json": JSON.stringify({ name: "app", devDependencies: { vite: "7.3.1", ...deps } }), "index.html": "<!doctype html><div id=app></div>\n", ...files });
  const svelte = vite({ svelte: "5.57.2", "@sveltejs/vite-plugin-svelte": "6.2.4" }, { "src/App.svelte": '<header><a href="#/settings">Settings</a></header>\n<button onclick={() => (location.hash = "#/")}>Done</button>\n' });
  assert.equal(platformOf(svelte, { settings: null }).stack.router, "hash", "a Svelte app's own #/ link");
  const vue = vite({ vue: "3.5.0" }, { "src/App.vue": '<template><a href="#/about">About</a></template>\n' });
  assert.equal(platformOf(vue, { settings: null }).stack.router, "hash", "a Vue app without vue-router");
  const react = vite({ react: "18.3.1", "react-dom": "18.3.1" }, { "src/App.jsx": 'export default () => <a href="#/stats">Stats</a>;\n' });
  assert.equal(platformOf(react, { settings: null }).stack.router, "hash", "a React app without a router");
  const anchors = vite({ svelte: "5.57.2" }, { "src/App.svelte": '<a href="#top">Top</a>\n' });
  assert.equal(platformOf(anchors, { settings: null }).stack.router, "none", "an anchor is no route");
  const routed = vite({ vue: "3.5.0", "vue-router": "4.5.0" }, { "src/App.vue": '<template><a href="#/about">About</a></template>\n' });
  assert.equal(platformOf(routed, { settings: null }).stack.router, "history", "a router package still decides");
});

test("a Vite canvas build keeps the components' names and the framework's development records", async () => {
  const app = await load("tool/production-app.mjs");
  const cmd = "npx vite build --outDir .canvas-build --mode development";
  assert.match(app.keepNames(cmd), /\bvite build --minify false\b/, "names are not mangled");
  assert.equal(app.keepNames(`${cmd} --minify esbuild`), `${cmd} --minify esbuild`, "a command that names its minifier keeps it");
  assert.equal(app.keepNames("npx next build"), "npx next build --no-mangling", "Next as before");
  assert.equal(typeof app.ownerRecordsEnv, "function", "production-app.mjs says what the build's environment adds");
  assert.deepEqual(app.ownerRecordsEnv(cmd), { NODE_ENV: "development" }, "a Vite build is built in development, which keeps the records");
  assert.deepEqual(app.ownerRecordsEnv("npx next build"), {}, "a Next build stays a production build");
  assert.deepEqual(app.ownerRecordsEnv("python3 build.py"), {});
});

test("a project whose generated sets are written in its stack's own form (generated/system.ts) declares sets, so the install mounts the specimen", async () => {
  const { declaresSets } = await load("scripts/in-project.mjs");
  const system = 'import { GENERATED } from "../generated/system";\nexport const SYSTEM = { sets: [] };\nSYSTEM.sets.push(...GENERATED.sets);\n';
  const vue = project({ "design-canvas/project/system.tsx": system, "design-canvas/generated/system.ts": 'export const GENERATED = { sets: [{ id: "app-button", name: "AppButton" }] };\n' });
  assert.equal(declaresSets(vue), true, "a Vue app's generated/system.ts holds sets");
  const react = project({ "design-canvas/project/system.tsx": system, "design-canvas/generated/system.tsx": 'export const GENERATED = { sets: [{ id: "button" }] };\n' });
  assert.equal(declaresSets(react), true, "a React app's generated/system.tsx, as before");
  const none = project({ "design-canvas/project/system.tsx": system, "design-canvas/generated/system.ts": "export const GENERATED = { sets: [] };\n" });
  assert.equal(declaresSets(none), false, "no set generated, none declared");
});

test("the page slot of a React app outside Next imports the states file that holds canvasPinsAllowed, beside the runtime's states.js", { skip: NO_SKILL_DEPS }, async () => {
  const { build } = await import("esbuild");
  const { readFileSync } = await import("node:fs");
  const root = project({
    "design-canvas/project/canvas-page.tsx": readFileSync(path.join(UNDER_TEST, "stubs", "web", "canvas-page.tsx"), "utf8"),
    "design-canvas/project/states.ts": "export const canvasPinsAllowed = () => true;\n",
    "design-canvas/project/states.js": "export const STATES = {};\n",
  });
  /* Vite's own order of extensions: a bare "./states" is states.js. Everything but the states file is left out of the bundle. */
  const resolved = [];
  await build({
    entryPoints: [path.join(root, "design-canvas", "project", "canvas-page.tsx")],
    bundle: true,
    write: false,
    logLevel: "silent",
    resolveExtensions: [".mjs", ".js", ".mts", ".ts", ".jsx", ".tsx", ".json"],
    plugins: [
      {
        name: "only-states",
        setup(on) {
          on.onResolve({ filter: /.*/ }, (args) => (args.kind === "entry-point" || /^\.\/states(?:\.\w+)?$/.test(args.path) ? undefined : { path: args.path, external: true }));
          on.onLoad({ filter: /states\.(?:ts|js)$/ }, (args) => {
            resolved.push(path.basename(args.path));
            return undefined;
          });
        },
      },
    ],
  });
  assert.deepEqual(resolved, ["states.ts"], "the page slot reads canvasPinsAllowed from states.ts");
});

test("a part's Default is drawn at rest: the instance it replays is not pressed or selected when one at rest was recorded", async () => {
  const { partVariants } = await load("tool/system-generate.mjs");
  const frame = { w: 1440 };
  const handed = [
    { name: "Chip", screen: "home/home", p: { pressed: true }, c: ["Spending"], n: 1, b: { x: 0, y: 0, w: 94, h: 33 }, frame },
    { name: "Chip", screen: "home/home-bills", p: { pressed: true }, c: ["Bills"], n: 1, b: { x: 0, y: 0, w: 60, h: 33 }, frame },
    { name: "Chip", screen: "home/home", p: { pressed: false }, c: ["Bills"], n: 1, b: { x: 100, y: 0, w: 60, h: 33 }, frame },
  ];
  const use = { part: "Chip", screens: new Set(["home/home", "home/home-bills"]), handed, pictures: new Map([["home/home", { canvas: "home", file: "home.webp", frame }], ["home/home-bills", { canvas: "home", file: "home-bills.webp", frame }]]) };
  const [only, ...rest] = partVariants(use, { declared: { pressed: {} }, job: "pill or badge" });
  assert.equal(rest.length, 0, "pressed is a state, not a variant");
  assert.deepEqual(only.props, { pressed: false }, "its Default replays the chip at rest");
});
