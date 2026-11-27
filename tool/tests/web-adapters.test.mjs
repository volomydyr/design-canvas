/**
 * The web framework adapters outside Next (tool/platforms/web-react.mjs, web-vue.mjs, web-svelte.mjs, web-angular.mjs) and their
 * stubs (stubs/web/): option files and registries per stack, the slot lines per stack, the page slot around the router outlet,
 * route files per router, the install plan per stack, and the states starter's guard on a Vite build.
 *
 *   node --test tool/tests/web-adapters.test.mjs
 *
 * What these tests prove:
 *   - A React app outside Next, a Vue, a Svelte and an Angular app each load their own adapter file; a Next app never loads one.
 *   - React keeps today's option files and registry; Vue, Svelte and Angular options are files of their own kind, and each stack's
 *     registry imports every option relative to design-canvas/generated/ under its `<slug>/<question>/<option>` key.
 *   - Each stack's slot lines, page slot lines included, are local lines the overlay keeps out of every commit, and the page slot is
 *     written around the router outlet only as added, marked lines (or is a to-do when the outlet is not one clear line).
 *   - Route files are read from each router's own declaration: nested children joined, dynamic segments marked, catch-alls left out.
 *   - Each install plan passes the installer's own check, writes the stubs its stack compiles only once they are needed, gives a
 *     new canvas the dev server's address, and never overwrites the project's own states.
 *   - The states starter keeps Next's guard exactly (dev yes, production no, opted-in production yes, test runner no), no longer
 *     throws in a bundle with no `process`, and a React app on Vite gets the Vite guard.
 *
 * Projects are throwaway folders; nothing here starts a server or a browser.
 */
import assert from "node:assert/strict";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

import { checkPlan, KIT } from "../../scripts/in-project.mjs";
import { addedLinesProblem } from "../../scripts/seams.mjs";
import { writeOptionRegistry } from "../explore-map.mjs";
import { lineKind } from "../overlay.mjs";
import { adapterFor } from "../platforms/index.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SKILL = path.resolve(HERE, "..", "..");
const TREES = path.join(HERE, "fixtures", "detect");
const STUBS = path.join(SKILL, "stubs");

const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
const scratch = (prefix = "canvas-web-adapters-") => {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), prefix)));
  made.push(dir);
  return dir;
};
/** A throwaway project: a copy of a marker tree when `tree` is given, then `files` (relative path -> text) over it. */
function project({ tree = null, files = {} } = {}) {
  const root = path.join(scratch(), "app");
  if (tree) cpSync(path.join(TREES, tree), root, { recursive: true });
  else mkdirSync(root, { recursive: true });
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    writeFileSync(path.join(root, rel), text);
  }
  return root;
}
const pkg = (deps, scripts = {}) => `${JSON.stringify({ name: "app", private: true, scripts, dependencies: deps }, null, 2)}\n`;
const REACT = { react: "19.2.0", "react-dom": "19.2.0", "react-router-dom": "7.0.0", vite: "7.3.1" };
const VUE = { vue: "3.5.13", "vue-router": "4.5.0", vite: "7.3.1" };
const SVELTE = { svelte: "5.57.3", vite: "7.3.1" };
const ANGULAR = { "@angular/core": "20.0.0", "@angular/router": "20.0.0", "@angular/cli": "20.0.0" };
const ctxOf = (adapter, root, needs = {}, extra = {}) => ({
  root,
  skill: SKILL,
  canvasDir: path.join(root, "design-canvas"),
  platform: adapter.platform,
  stack: adapter.stack,
  expoRouter: false,
  appDir: adapter.appDir,
  why: adapter.why,
  needs: { pin: false, specimen: false, explore: false, ...needs },
  declarations: null,
  settings: null,
  fresh: true,
  ...extra,
});
const planOf = async (root, needs = {}, extra = {}) => {
  const adapter = await adapterFor(root, { settings: null });
  const raw = await adapter.installPlan(ctxOf(adapter, root, needs, extra));
  const { plan, problems } = checkPlan(raw, { target: root, skill: SKILL });
  assert.deepEqual(problems, [], `${adapter.id}'s plan passes the installer's check`);
  return { adapter, plan };
};
const filePaths = (plan) => plan.files.map((one) => one.path).sort();
/** The plan's lines applied to the project's files as the installer writes them: each must be added, marked lines only. */
function applyLines(root, plan) {
  const after = {};
  for (const entry of plan.localLines) {
    const before = readFileSync(path.join(root, entry.file), "utf8");
    const next = entry.add(before);
    assert.equal(typeof next, "string", `${entry.file}: a place for the line`);
    assert.equal(addedLinesProblem(before, next), null, `${entry.file}: added, marked lines only`);
    assert.ok(!entry.has(before) && entry.has(next), `${entry.file}: has() tells the line is there`);
    after[entry.file] = next;
  }
  return after;
}

/* The states starter's guard line, as Next compiles it, and the two lines a Vite build compiles instead. */
const NEXT_LINE = 'return process.env.NODE_ENV !== "production" || process.env.NEXT_PUBLIC_CANVAS_PINS === "1";';
const VITE_LINES =
  'const env = (import.meta as unknown as { env: { DEV?: boolean; MODE?: string; VITE_CANVAS_PINS?: string } }).env;\n' +
  '    return Boolean(env.DEV) || env.MODE === "development" || env.VITE_CANVAS_PINS === "1";';
const NEXT_GUARD = /return process\.env\.NODE_ENV !== "production" \|\| process\.env\.NEXT_PUBLIC_CANVAS_PINS === "1";/;

/* ------------------------------------------------------------------ which adapter */

test("a React app outside Next, a Vue, a Svelte and an Angular app load their own adapter file; Next loads none", async () => {
  for (const [tree, id] of [
    ["vite-react", "web-react"],
    ["electron", "web-react"],
    ["vue", "web-vue"],
    ["svelte", "web-svelte"],
    ["angular", "web-angular"],
  ]) {
    const adapter = await adapterFor(path.join(TREES, tree), { settings: null });
    assert.equal(adapter.id, id, tree);
    assert.equal(adapter.file, path.join(SKILL, "tool", "platforms", `${id}.mjs`), tree);
    assert.equal(typeof adapter.installPlan, "function", tree);
    assert.equal(typeof adapter.routeFiles, "function", tree);
    assert.equal(typeof adapter.slotForm, "function", tree);
  }
  const next = await adapterFor(path.join(TREES, "next"), { settings: null });
  assert.equal(next.file, null, "Next keeps today's code path");
  assert.equal(next.installPlan, null);
  assert.ok(!existsSync(path.join(SKILL, "tool", "platforms", "web-next.mjs")));
});

/* ------------------------------------------------------------------ option files and registries */

test("React keeps today's option files and registry; Vue, Svelte and Angular options are files of their own kind", async () => {
  const react = await adapterFor(path.join(TREES, "vite-react"), { settings: null });
  assert.equal(react.option.ext, ".tsx");
  assert.equal(react.option.registry, null, "today's generated/explore.tsx");
  assert.equal(react.option.file(1, "grouped"), "1-grouped.tsx");
  for (const [tree, ext] of [
    ["vue", ".vue"],
    ["svelte", ".svelte"],
    ["angular", ".ts"],
  ]) {
    const { option } = await adapterFor(path.join(TREES, tree), { settings: null });
    assert.equal(option.ext, ext, tree);
    assert.equal(option.file(2, "paste-first"), `2-paste-first${ext}`, tree);
    assert.ok(option.pattern.test(`2-paste-first${ext}`), tree);
    assert.ok(!option.pattern.test("2-paste-first.tsx") || ext === ".tsx", tree);
    assert.ok(!option.pattern.test(`inside${ext}`), `${tree}: the shared file is no option`);
    assert.equal(option.idOf(`/x/explore/shop/alerts/2-paste-first${ext}`), "2-paste-first", tree);
    assert.equal(typeof option.registry, "function", tree);
  }
});

test("each stack's registry imports every option relative to generated/ under its key, and its empty form is the starter's shape", async () => {
  const canvasDir = "/p/design-canvas";
  const options = (ext) => [
    { slug: "shop", question: "alerts", id: "1-grouped", key: "shop/alerts/1-grouped", file: `${canvasDir}/project/explore/shop/alerts/1-grouped${ext}` },
    { slug: "shop", question: "alerts", id: "2-paste-first", key: "shop/alerts/2-paste-first", file: `${canvasDir}/project/explore/shop/alerts/2-paste-first${ext}` },
  ];
  for (const [tree, ext, file, spec] of [
    ["vue", ".vue", "generated/explore.vue.ts", "../project/explore/shop/alerts/1-grouped.vue"],
    ["svelte", ".svelte", "generated/explore.svelte.ts", "../project/explore/shop/alerts/1-grouped.svelte"],
    ["angular", ".ts", "generated/explore.angular.ts", "../project/explore/shop/alerts/1-grouped"],
  ]) {
    const { option } = await adapterFor(path.join(TREES, tree), { settings: null });
    const written = option.registry(options(ext), { canvasDir });
    assert.equal(written.file, file, tree);
    assert.ok(written.text.includes(`import O1, * as o1 from ${JSON.stringify(spec)};`), `${tree}: ${written.text}`);
    assert.ok(written.text.includes(`"shop/alerts/1-grouped": entry(O1, o1),`), tree);
    assert.ok(written.text.includes(`"shop/alerts/2-paste-first": entry(O2, o2),`), tree);
    assert.match(written.text, /export const OPTIONS\b/, tree);
    const empty = option.registry([], { canvasDir }).text;
    const starter = readFileSync(path.join(STUBS, "web", `generated-explore.${file.split(".").slice(1, -1).join(".")}.ts`), "utf8");
    for (const one of [empty, starter]) {
      assert.match(one, /export const OPTIONS: Record<string, CanvasOption> = \{\s*\};/, tree);
      assert.doesNotMatch(one, /from "react"/, `${tree}: no React in its registry`);
    }
  }
});

test("writeOptionRegistry writes a Vue canvas's registry through the adapter's option record", async () => {
  const root = project({ tree: "vue" });
  const adapter = await adapterFor(root, { settings: null });
  const canvasDir = path.join(root, "design-canvas");
  mkdirSync(path.join(canvasDir, "project", "explore", "shop", "alerts"), { recursive: true });
  writeFileSync(path.join(canvasDir, "project", "explore", "shop", "map.json"), JSON.stringify({ canvas: "shop", title: "Shop", questions: [{ id: "alerts" }] }));
  writeFileSync(path.join(canvasDir, "project", "explore", "shop", "alerts", "1-grouped.vue"), "<template><div /></template>\n");
  writeFileSync(path.join(canvasDir, "project", "explore", "shop", "alerts", "inside.vue"), "<template><div /></template>\n");
  assert.equal(writeOptionRegistry(canvasDir, { option: adapter.option }), true);
  const text = readFileSync(path.join(canvasDir, "generated", "explore.vue.ts"), "utf8");
  assert.ok(text.includes('import O1, * as o1 from "../project/explore/shop/alerts/1-grouped.vue";'));
  assert.doesNotMatch(text, /inside\.vue/);
  assert.ok(!existsSync(path.join(canvasDir, "generated", "explore.tsx")), "no React registry in a Vue app");
});

/* ------------------------------------------------------------------ slot lines */

test("each stack's slot lines name the slot, import the stack's slot component, and are local lines", async () => {
  const expected = {
    "vite-react": {
      from: "src/pages/Trips.tsx",
      imports: ['import { CanvasSlot } from "../../design-canvas/project/canvas-slot"; // design-canvas:local'],
      open: '<CanvasSlot name="trips/header" props={{ <the values the options need> }}>{/* design-canvas:local */}',
      close: "</CanvasSlot>{/* design-canvas:local */}",
    },
    vue: {
      from: "src/views/Trips.vue",
      imports: ['import CanvasSlot from "../../design-canvas/project/canvas-slot.vue"; // design-canvas:local'],
      open: '<CanvasSlot name="trips/header" :props="{ <the values the options need> }"><!-- design-canvas:local -->',
      close: "</CanvasSlot><!-- design-canvas:local -->",
    },
    svelte: {
      from: "src/Trips.svelte",
      imports: ['import CanvasSlot from "../design-canvas/project/canvas-slot.svelte"; // design-canvas:local'],
      open: '<CanvasSlot name="trips/header" props={{ <the values the options need> }}><!-- design-canvas:local -->',
      close: "</CanvasSlot><!-- design-canvas:local -->",
    },
    angular: {
      from: "src/app/trips/trips.component.html",
      imports: ['import { CanvasSlot } from "../../../design-canvas/project/canvas-slot.angular"; // design-canvas:local', "CanvasSlot, // design-canvas:local"],
      open: '<canvas-slot name="trips/header" [props]="{ <the values the options need> }"><!-- design-canvas:local -->',
      close: "</canvas-slot><!-- design-canvas:local -->",
    },
  };
  for (const [tree, want] of Object.entries(expected)) {
    const adapter = await adapterFor(path.join(TREES, tree), { settings: null });
    const form = adapter.slotForm("trips/header", { from: want.from });
    assert.deepEqual(form.imports, want.imports, tree);
    assert.equal(form.open, want.open, tree);
    assert.equal(form.close, want.close, tree);
    for (const line of [...form.imports, form.open, form.close]) assert.equal(lineKind(line), "local", `${tree}: ${line}`);
  }
  /* React's closing line as the outermost element of an expression is a line comment, as today's JSX slot. */
  const react = await adapterFor(path.join(TREES, "vite-react"), { settings: null });
  assert.equal(react.slotForm("trips/header", { from: "src/a.tsx", outermost: true }).close, "</CanvasSlot> // design-canvas:local");
});

/* ------------------------------------------------------------------ the page slot around the router outlet */

const VUE_APP = '<script setup lang="ts">\nimport NavBar from "./NavBar.vue";\n</script>\n\n<template>\n  <NavBar />\n  <main>\n    <RouterView />\n  </main>\n</template>\n';
const REACT_LAYOUT = 'import { Outlet } from "react-router-dom";\nimport { NavBar } from "./NavBar";\n\nexport default function Layout() {\n  return (\n    <div className="shell">\n      <NavBar />\n      <Outlet />\n    </div>\n  );\n}\n';
const SVELTE_LAYOUT = '<script lang="ts">\n  import NavBar from "$lib/NavBar.svelte";\n  let { children } = $props();\n</script>\n\n<NavBar />\n<main>\n  {@render children()}\n</main>\n';
const ANGULAR_TS =
  'import { Component } from "@angular/core";\nimport { RouterOutlet } from "@angular/router";\n\n@Component({\n  selector: "app-root",\n  imports: [\n    RouterOutlet,\n  ],\n  templateUrl: "./app.component.html",\n})\nexport class AppComponent {}\n';
const ANGULAR_HTML = '<app-nav />\n<main>\n  <router-outlet />\n</main>\n';

test("the page slot wraps the router outlet in each stack as added, marked lines, and only once something needs it", async () => {
  const cases = [
    {
      name: "vue",
      files: { "package.json": pkg(VUE), "src/App.vue": VUE_APP },
      want: {
        "src/App.vue":
          '<script setup lang="ts">\nimport CanvasSlot from "../design-canvas/project/canvas-slot.vue"; // design-canvas:local\nimport NavBar from "./NavBar.vue";\n</script>\n\n<template>\n  <NavBar />\n  <main>\n    <CanvasSlot name="*page"><!-- design-canvas:local -->\n    <RouterView />\n    </CanvasSlot><!-- design-canvas:local -->\n  </main>\n</template>\n',
      },
    },
    {
      name: "react",
      files: { "package.json": pkg(REACT), "src/Layout.tsx": REACT_LAYOUT },
      want: {
        "src/Layout.tsx":
          'import { Outlet } from "react-router-dom";\nimport { NavBar } from "./NavBar";\nimport { CanvasPage } from "../design-canvas/project/canvas-page"; // design-canvas:local\n\nexport default function Layout() {\n  return (\n    <div className="shell">\n      <NavBar />\n      <CanvasPage>{/* design-canvas:local */}\n      <Outlet />\n      </CanvasPage>{/* design-canvas:local */}\n    </div>\n  );\n}\n',
      },
    },
    {
      name: "svelte",
      files: { "package.json": pkg({ ...SVELTE, "@sveltejs/kit": "2.0.0" }), "src/routes/+layout.svelte": SVELTE_LAYOUT },
      want: {
        "src/routes/+layout.svelte":
          '<script lang="ts">\n  import CanvasSlot from "../../design-canvas/project/canvas-slot.svelte"; // design-canvas:local\n  import NavBar from "$lib/NavBar.svelte";\n  let { children } = $props();\n</script>\n\n<NavBar />\n<main>\n  <CanvasSlot name="*page"><!-- design-canvas:local -->\n  {@render children()}\n  </CanvasSlot><!-- design-canvas:local -->\n</main>\n',
      },
    },
    {
      name: "angular",
      files: { "package.json": pkg(ANGULAR), "src/app/app.component.ts": ANGULAR_TS, "src/app/app.component.html": ANGULAR_HTML },
      want: {
        "src/app/app.component.html":
          '<app-nav />\n<main>\n  <canvas-slot name="*page"><!-- design-canvas:local -->\n  <router-outlet />\n  </canvas-slot><!-- design-canvas:local -->\n</main>\n',
        "src/app/app.component.ts":
          'import { Component } from "@angular/core";\nimport { RouterOutlet } from "@angular/router";\nimport { CanvasSlot } from "../../design-canvas/project/canvas-slot.angular"; // design-canvas:local\n\n@Component({\n  selector: "app-root",\n  imports: [\n    CanvasSlot, // design-canvas:local\n    RouterOutlet,\n  ],\n  templateUrl: "./app.component.html",\n})\nexport class AppComponent {}\n',
      },
    },
  ];
  for (const one of cases) {
    const root = project({ files: one.files });
    const quiet = (await planOf(root)).plan;
    assert.deepEqual(quiet.localLines, [], `${one.name}: nothing needs the page slot yet`);
    const { plan } = await planOf(root, { explore: true });
    assert.deepEqual(plan.localLines.map((entry) => entry.file).sort(), Object.keys(one.want).sort(), one.name);
    const after = applyLines(root, plan);
    for (const [file, text] of Object.entries(one.want)) assert.equal(after[file], text, `${one.name}: ${file}`);
    assert.deepEqual(plan.todo, [], `${one.name}: nothing left to do by hand`);
  }
});

test("an outlet that is not one clear line is a to-do with the exact lines, never a guess", async () => {
  const two = project({
    files: { "package.json": pkg(VUE), "src/App.vue": VUE_APP, "src/views/Account.vue": '<script setup>\n</script>\n<template>\n  <RouterView />\n</template>\n' },
  });
  const { plan } = await planOf(two, { explore: true });
  assert.deepEqual(plan.localLines, []);
  assert.equal(plan.todo.length, 1);
  assert.match(plan.todo[0], /src\/App\.vue:8 and src\/views\/Account\.vue:4/);
  assert.match(plan.todo[0], /<CanvasSlot name="\*page"><!-- design-canvas:local -->/);
  assert.match(plan.todo[0], /import CanvasSlot from "<path to>\/design-canvas\/project\/canvas-slot\.vue"; \/\/ design-canvas:local/);
  /* An Angular root whose imports list is on one line has no place for an added line: the lines are a to-do. */
  const inline = project({
    files: { "package.json": pkg(ANGULAR), "src/app/app.component.ts": ANGULAR_TS.replace("imports: [\n    RouterOutlet,\n  ],", "imports: [RouterOutlet],"), "src/app/app.component.html": ANGULAR_HTML },
  });
  const angular = (await planOf(inline, { specimen: true })).plan;
  const ts = angular.localLines.find((entry) => entry.file === "src/app/app.component.ts");
  assert.equal(ts.add(readFileSync(path.join(inline, ts.file), "utf8")), null, "no place: the installer prints its to-do");
  assert.match(ts.todo, /CanvasSlot, \/\/ design-canvas:local/);
  /* No router at all: no outlet, so the page slot is a to-do naming the app's root. */
  const bare = project({ files: { "package.json": pkg(SVELTE), "src/App.svelte": "<main>Home</main>\n" } });
  const svelte = (await planOf(bare, { explore: true })).plan;
  assert.deepEqual(svelte.localLines, []);
  assert.match(svelte.todo.join("\n"), /no router outlet/);
});

/* ------------------------------------------------------------------ route files */

test("route files are read from each router's own declaration: children joined, dynamic segments marked, catch-alls out", async () => {
  const routesOf = async (files) => {
    const root = project({ files });
    return (await adapterFor(root, { settings: null })).routeFiles(root).map((one) => `${one.route} ${one.file}${one.dynamic ? " dynamic" : ""}`);
  };
  assert.deepEqual(
    await routesOf({
      "package.json": pkg(REACT),
      "src/router.tsx":
        'import { createBrowserRouter } from "react-router-dom";\n// { path: "/old" } is gone\nexport const router = createBrowserRouter([\n  {\n    path: "/",\n    element: <Layout />,\n    children: [\n      { index: true, element: <Home /> },\n      { path: "settings", element: <Settings /> },\n      { path: "trips/:id", element: <Trip /> },\n      { path: "account", children: [{ path: "billing", element: <Billing /> }] },\n    ],\n  },\n  { path: "/login", element: <Login /> },\n  { path: "*", element: <NotFound /> },\n]);\n',
      "src/App.tsx":
        'import { Routes, Route } from "react-router-dom";\nexport function App() {\n  return (\n    <Routes>\n      <Route path="/help" element={<Help tone={{ a: 1 }} />}>\n        <Route path="faq" element={<Faq />} />\n      </Route>\n      <Route path="/about" element={<About />} />\n    </Routes>\n  );\n}\n',
    }),
    ["/ src/router.tsx", "/about src/App.tsx", "/account src/router.tsx", "/account/billing src/router.tsx", "/help src/App.tsx", "/help/faq src/App.tsx", "/login src/router.tsx", "/settings src/router.tsx", "/trips/:id src/router.tsx dynamic"],
  );
  assert.deepEqual(
    await routesOf({
      "package.json": pkg(VUE),
      "src/router/index.ts":
        'import { createRouter, createWebHistory } from "vue-router";\nexport default createRouter({\n  history: createWebHistory(),\n  routes: [\n    { path: "/", component: Home },\n    { path: "/trips", component: Trips, children: [{ path: ":id", component: Trip }, { path: "new", component: NewTrip }] },\n    { path: "/:pathMatch(.*)*", component: NotFound },\n  ],\n});\n',
    }),
    ["/ src/router/index.ts", "/trips src/router/index.ts", "/trips/:id src/router/index.ts dynamic", "/trips/new src/router/index.ts"],
  );
  assert.deepEqual(
    await routesOf({
      "package.json": pkg({ ...SVELTE, "@sveltejs/kit": "2.0.0" }),
      "src/routes/+page.svelte": "<h1>Home</h1>\n",
      "src/routes/(app)/settings/+page.svelte": "<h1>Settings</h1>\n",
      "src/routes/trips/[id]/+page.svelte": "<h1>Trip</h1>\n",
      "src/routes/+layout.svelte": "<slot />\n",
    }),
    ["/ src/routes/+page.svelte", "/settings src/routes/(app)/settings/+page.svelte", "/trips/[id] src/routes/trips/[id]/+page.svelte dynamic"],
  );
  assert.deepEqual(
    await routesOf({
      "package.json": pkg({ ...SVELTE, "svelte-spa-router": "4.0.0" }),
      "src/routes.js": 'import Home from "./Home.svelte";\nimport wrap from "svelte-spa-router/wrap";\nexport default {\n  "/": Home,\n  "/settings": Settings,\n  "/trips/:id": Trip,\n  "*": NotFound,\n};\n',
      "src/App.svelte": '<script>\n  import Router from "svelte-spa-router";\n  import routes from "./routes.js";\n</script>\n<Router {routes} />\n',
    }),
    ["/ src/routes.js", "/#/settings src/routes.js", "/#/trips/:id src/routes.js dynamic"],
  );
  assert.deepEqual(
    await routesOf({
      "package.json": pkg(ANGULAR),
      "src/app/app.routes.ts":
        "import { Routes } from '@angular/router';\nexport const routes: Routes = [\n  { path: '', component: HomeComponent },\n  { path: 'settings', component: SettingsComponent },\n  { path: 'trips', children: [{ path: ':id', component: TripComponent }] },\n  { path: 'old', redirectTo: 'settings' },\n  { path: '**', component: NotFoundComponent },\n];\n",
    }),
    ["/ src/app/app.routes.ts", "/settings src/app/app.routes.ts", "/trips src/app/app.routes.ts", "/trips/:id src/app/app.routes.ts dynamic"],
  );
});

/* ------------------------------------------------------------------ install plans */

test("each install plan writes the runtime states starter, and the stubs its stack compiles only once they are needed", async () => {
  const cases = [
    ["react", { "package.json": pkg(REACT), "src/Layout.tsx": REACT_LAYOUT }, ["design-canvas/generated/explore.tsx", "design-canvas/project/canvas-page.tsx", "design-canvas/project/canvas-slot.tsx"]],
    ["vue", { "package.json": pkg(VUE), "src/App.vue": VUE_APP }, ["design-canvas/generated/explore.vue.ts", "design-canvas/project/canvas-slot.vue", "design-canvas/project/system-specimen.vue"]],
    ["svelte", { "package.json": pkg(SVELTE), "src/App.svelte": "<main />\n" }, ["design-canvas/generated/explore.svelte.ts", "design-canvas/project/canvas-slot.svelte", "design-canvas/project/system-specimen.svelte"]],
    [
      "angular",
      { "package.json": pkg(ANGULAR), "src/app/app.component.ts": ANGULAR_TS, "src/app/app.component.html": ANGULAR_HTML },
      ["design-canvas/generated/explore.angular.ts", "design-canvas/generated/system.angular.ts", "design-canvas/project/canvas-slot.angular.ts", "design-canvas/project/system-specimen.angular.ts", "design-canvas/project/system.angular.ts"],
    ],
  ];
  for (const [name, files, slotFiles] of cases) {
    const root = project({ files });
    const base = (await planOf(root)).plan;
    const always = name === "react" ? ["design-canvas/project/states.js", "design-canvas/project/states.ts"] : ["design-canvas/project/states.js"];
    assert.deepEqual(filePaths(base), always, `${name}: nothing else before an exploration`);
    assert.equal(base.files.find((one) => one.path === "design-canvas/project/states.js").overwrite, false, "the project's own once written");
    const explore = (await planOf(root, { explore: true })).plan;
    assert.deepEqual(filePaths(explore), [...always, ...slotFiles].sort(), name);
    for (const file of explore.files) {
      const starter = /\/generated\/|\/states\.|\/system\.angular\.ts$/.test(file.path);
      assert.equal(file.overwrite, !starter || file.path.endsWith("states.ts"), `${name}: ${file.path} ${starter ? "is the project's once written" : "is the skill's"}`);
    }
    const specimen = (await planOf(root, { specimen: true })).plan;
    if (name === "react") {
      assert.deepEqual(filePaths(specimen), [...always, "design-canvas/generated/explore.tsx", "design-canvas/project/canvas-page.tsx"].sort(), "React's specimen is drawn in the page slot: its page, no option slot");
      assert.ok(!specimen.todo.some((line) => /router/.test(line)), `react: no to-do about Next's router\n${specimen.todo.join("\n")}`);
    } else assert.deepEqual(filePaths(specimen), filePaths(explore), `${name}: the specimen is drawn in the page slot`);
  }
});

test("the kit is the core files each stack compiles", async () => {
  for (const [name, files, kit] of [
    ["vue", { "package.json": pkg(VUE) }, ["types.ts", "system.ts"]],
    ["svelte", { "package.json": pkg(SVELTE) }, ["types.ts", "system.ts"]],
    ["angular", { "package.json": pkg(ANGULAR) }, ["types.ts", "system.ts"]],
  ]) {
    assert.deepEqual((await planOf(project({ files }))).plan.kit, kit, name);
  }
  /* React outside Next compiles the specimen only once it no longer imports Next's router. */
  const react = (await planOf(project({ files: { "package.json": pkg(REACT) } }))).plan.kit;
  const nextBound = /from "next\//.test(readFileSync(path.join(SKILL, "core", "system-specimen.tsx"), "utf8"));
  assert.deepEqual(react, nextBound ? ["types.ts", "system.ts"] : KIT);
});

test("a new canvas gets the dev server's address from the stack; the dev script's own port is left to the installer", async () => {
  const appUrl = async (files, extra = {}) => (await planOf(project({ files }), {}, extra)).plan.settings.appUrl;
  assert.equal(await appUrl({ "package.json": pkg(VUE, { dev: "vite" }) }), "http://localhost:5173");
  assert.equal(await appUrl({ "package.json": pkg(VUE, { dev: "vite" }), "vite.config.ts": "export default defineConfig({\n  server: { port: 4000, host: true },\n});\n" }), "http://localhost:4000");
  assert.equal(await appUrl({ "package.json": pkg(VUE, { dev: "vite --port 3001" }) }), undefined, "read from the dev script by the installer");
  assert.equal(await appUrl({ "package.json": pkg(ANGULAR, { start: "ng serve" }) }), "http://localhost:4200");
  assert.equal(
    await appUrl({ "package.json": pkg(ANGULAR, { start: "ng serve" }), "angular.json": JSON.stringify({ projects: { shop: { architect: { serve: { options: { port: 4300 } } } } } }) }),
    "http://localhost:4300",
  );
  assert.equal(await appUrl({ "package.json": pkg(VUE, { dev: "vite" }) }, { fresh: false, settings: { appUrl: "http://localhost:9" } }), undefined, "existing settings stay");
});

test("a React app on Vite gets the Vite guard in states.ts, which never overwrites the project's own states", async () => {
  const starter = readFileSync(path.join(STUBS, "project-states.starter.ts"), "utf8");
  const root = project({ files: { "package.json": pkg(REACT) } });
  const fresh = (await planOf(root)).plan.files.find((one) => one.path === "design-canvas/project/states.ts");
  assert.equal(fresh.overwrite, true);
  assert.match(fresh.text, /import\.meta/);
  assert.equal(fresh.text.replace(VITE_LINES, NEXT_LINE), starter, "the starter with its one guard line swapped");
  assert.equal(fresh.text.split(NEXT_LINE).length, 2, "the code's line is the one swapped; the comment quoting it stays");
  /* The untouched Next starter (an earlier install) is replaced; the Vite one is kept current; the project's own is never touched. */
  mkdirSync(path.join(root, "design-canvas", "project"), { recursive: true });
  for (const [text, overwrite] of [
    [starter, true],
    [fresh.text, true],
    [starter.replace("const STATES: Record<string, () => void> = {", 'const STATES: Record<string, () => void> = {\n  empty() {},'), false],
  ]) {
    writeFileSync(path.join(root, "design-canvas", "project", "states.ts"), text);
    const one = (await planOf(root)).plan.files.find((file) => file.path === "design-canvas/project/states.ts");
    assert.equal(one.overwrite, overwrite);
  }
  /* A React app built by webpack keeps the starter as it is. */
  const webpack = project({ files: { "package.json": pkg({ react: "19.2.0", "react-dom": "19.2.0", webpack: "5.0.0" }) } });
  assert.equal((await planOf(webpack)).plan.files.find((one) => one.path === "design-canvas/project/states.ts"), undefined);
});

/* ------------------------------------------------------------------ the states starter's guard */


/**
 * The starter's `canvasPinsAllowed()` as a bundle would run it: types stripped by the skill's esbuild, `define` replacing what the
 * bundler replaces, evaluated in a context that has `process` only when one is given. Returns the answer, or the error's name.
 */
async function pinsAllowed(text, { define = {}, process: proc } = {}) {
  const { transform } = await import("esbuild");
  const { code } = await transform(text, { loader: "ts", format: "iife", globalName: "states", define, logLevel: "silent" });
  const context = { console: { error() {} }, ...(proc ? { process: proc } : {}) };
  try {
    vm.runInNewContext(code, context);
    return context.states.canvasPinsAllowed();
  } catch (error) {
    return error.name;
  }
}

test("the states starter keeps Next's guard exactly and no longer throws in a bundle with no process", async () => {
  const starter = readFileSync(path.join(STUBS, "project-states.starter.ts"), "utf8");
  assert.match(starter, NEXT_GUARD, "Next's line, unchanged");
  const next = (env) => ({ define: Object.fromEntries(Object.entries(env).map(([key, value]) => [`process.env.${key}`, JSON.stringify(value)])), process: { env: {} } });
  assert.equal(await pinsAllowed(starter, next({ NODE_ENV: "development" })), true, "next dev");
  assert.equal(await pinsAllowed(starter, next({ NODE_ENV: "production" })), false, "next build");
  assert.equal(await pinsAllowed(starter, next({ NODE_ENV: "production", NEXT_PUBLIC_CANVAS_PINS: "1" })), true, "the canvas's own build");
  assert.equal(await pinsAllowed(starter, { process: { env: { NODE_ENV: "test" } } }), false, "a test runner");
  assert.equal(await pinsAllowed(starter, { process: { env: { NODE_ENV: "development", VITEST: "true" } } }), false, "vitest");
  /* A Vite production build replaces NODE_ENV alone, and the page has no process. */
  assert.equal(await pinsAllowed(starter, { define: { "process.env.NODE_ENV": '"production"' } }), false, "no pins, and no throw");
});

test("the Vite guard: dev and the canvas's development-mode build pin, a production build does not, the opt-in does", async () => {
  const root = project({ files: { "package.json": pkg(REACT) } });
  const text = (await planOf(root)).plan.files.find((one) => one.path === "design-canvas/project/states.ts").text;
  const vite = (env, nodeEnv) => ({ define: { "import.meta.env": JSON.stringify(env), "process.env.NODE_ENV": JSON.stringify(nodeEnv) } });
  assert.equal(await pinsAllowed(text, vite({ DEV: true, MODE: "development", PROD: false }, "development")), true, "vite dev");
  assert.equal(await pinsAllowed(text, vite({ DEV: false, MODE: "development", PROD: true }, "production")), true, "vite build --mode development");
  assert.equal(await pinsAllowed(text, vite({ DEV: false, MODE: "production", PROD: true }, "production")), false, "vite build");
  assert.equal(await pinsAllowed(text, vite({ DEV: false, MODE: "production", PROD: true, VITE_CANVAS_PINS: "1" }, "production")), true, "opted in");
});

/* ------------------------------------------------------------------ the stubs */

test("every stack's stubs keep the canvas's page contract: the explore and system addresses, the marks the capture reads", () => {
  const read = (name) => readFileSync(path.join(STUBS, "web", name), "utf8");
  for (const name of ["canvas-slot.vue", "canvas-slot.svelte", "canvas-slot.angular.ts", "canvas-page.tsx"]) {
    const text = read(name);
    for (const word of ["data-explore-state", "data-explore-missing", '"explore"', '"state"', "/design-canvas/explore/"]) assert.ok(text.includes(word), `${name} names ${word}`);
    assert.match(text, /DELETE (?:THIS FILE )?WITH: the design-canvas\/ folder/, name);
  }
  for (const name of ["canvas-slot.vue", "canvas-slot.svelte", "canvas-slot.angular.ts"]) {
    const text = read(name);
    assert.ok(text.includes('"*page"'), `${name}: the page slot`);
    assert.ok(text.includes('"design-canvas-system"') && text.includes("/design-canvas/system/"), `${name}: the specimen address`);
  }
  for (const name of ["system-specimen.vue", "system-specimen.svelte", "system-specimen.angular.ts"]) {
    const text = read(name);
    for (const word of ["data-system-ready", "data-system-showing", "data-system-set", "data-system-cell", "data-system-force", "data-system-target", "data-system-failed", "canvas-system-cell", '"canvas-system"', '"cell"'])
      assert.ok(text.includes(word), `${name} names ${word}`);
  }
  const states = read("project-states.starter.js");
  assert.match(states, /export const STATES = \{/);
  assert.doesNotMatch(states, /\bimport\b.*from/, "a states file imports no app code");
});

/* ------------------------------------------------------------------ the component index */

test("the component index names each part as the stack's owner reader does, with Angular's selector tag as an alias", async () => {
  const indexOf = async (files) => {
    const root = project({ files });
    const adapter = await adapterFor(root, { settings: null });
    return adapter.sourceIndex(root, { appDir: adapter.appDir }).components;
  };
  const vue = await indexOf({
    "package.json": pkg(VUE),
    "src/components/PrimaryButton.vue": '<script setup lang="ts">\ndefineProps<{ tone?: string }>();\n</script>\n<template><button class="btn"><slot /></button></template>\n',
    "src/components/Legacy.vue": '<script>\nexport default {\n  name: "OldCard",\n};\n</script>\n<template><div /></template>\n',
    "src/views/Home.vue": '<script setup>\nimport PrimaryButton from "@/components/PrimaryButton.vue";\n</script>\n<template><PrimaryButton /></template>\n',
  });
  assert.deepEqual(vue["src/components/PrimaryButton.vue"].exports, ["PrimaryButton"]);
  assert.deepEqual(vue["src/components/PrimaryButton.vue"].importedBy, ["src/views/Home.vue"]);
  assert.deepEqual(vue["src/components/Legacy.vue"].exports, ["OldCard"], "Vue's own name for it");
  const svelte = await indexOf({
    "package.json": pkg({ ...SVELTE, "@sveltejs/kit": "2.0.0" }),
    "src/lib/Chip.svelte": "<span class=\"chip\"><slot /></span>\n",
    "src/routes/trips/[id]/+page.svelte": '<script>\n  import Chip from "$lib/Chip.svelte";\n</script>\n<Chip />\n',
    "src/routes/(app)/+layout.svelte": "<slot />\n",
  });
  assert.deepEqual(svelte["src/lib/Chip.svelte"].exports, ["Chip"]);
  assert.deepEqual(svelte["src/lib/Chip.svelte"].importedBy, ["src/routes/trips/[id]/+page.svelte"]);
  assert.deepEqual(svelte["src/routes/trips/[id]/+page.svelte"].exports, ["/trips/[id]"], "a route file by its route");
  assert.deepEqual(svelte["src/routes/(app)/+layout.svelte"].exports, ["/"]);
  assert.deepEqual(svelte["src/lib/Chip.svelte"].props, {}, "Svelte hands no props over");
  const angular = await indexOf({
    "package.json": pkg(ANGULAR),
    "src/app/button/button.component.ts": "import { Component } from '@angular/core';\n@Component({ selector: 'app-button', template: '<button><ng-content /></button>' })\nexport class _ButtonComponent {}\n",
    "src/app/app.component.ts": ANGULAR_TS.replace('import { RouterOutlet } from "@angular/router";', 'import { RouterOutlet } from "@angular/router";\nimport { _ButtonComponent } from "./button/button.component";'),
    "src/app/app.routes.ts": "export const routes = [];\n",
  });
  assert.deepEqual(angular["src/app/button/button.component.ts"].exports, ["ButtonComponent"], "the class name without its leading _");
  assert.deepEqual(angular["src/app/button/button.component.ts"].aliases, ["app-button"]);
  assert.deepEqual(angular["src/app/button/button.component.ts"].importedBy, ["src/app/app.component.ts"]);
  assert.equal(angular["src/app/app.routes.ts"], undefined, "no component, no part");
  /* React's parts are the TSX walk's: its adapter adds no reader. */
  assert.equal((await adapterFor(path.join(TREES, "vite-react"), { settings: null })).sourceIndex, null);
});

/* ------------------------------------------------------------------ the option check per stack */

const QUESTION = { id: "alerts", states: [{ id: "default" }, { id: "empty" }], options: 2 };
/** One option judged by its stack's check, as option-lint's `optionChecker` calls it. */
async function lintOf(files, rel, { question = QUESTION, shared = false, inScreen = false, words = "save changes trips" } = {}) {
  const root = project({ files });
  const adapter = await adapterFor(root, { settings: null });
  const file = path.join(root, rel);
  return adapter.lintOption(file, { root, canvasDir: path.join(root, "design-canvas"), slug: "shop", question, text: readFileSync(file, "utf8"), words, shared, inScreen, adapter });
}
const OPTION_DIR = "design-canvas/project/explore/shop/alerts";
const PRODUCT = {
  vue: { "package.json": pkg(VUE), "src/components/PrimaryButton.vue": "<template><button class=\"btn\"><slot /></button></template>\n" },
  svelte: { "package.json": pkg(SVELTE), "src/lib/PrimaryButton.svelte": "<button class=\"btn\"><slot /></button>\n" },
  angular: {
    "package.json": pkg(ANGULAR),
    "src/app/button.component.ts": "export class ButtonComponent {}\n",
    /* The package an option imports must be installed: a stand-in for Angular's own. */
    "node_modules/@angular/core/package.json": '{ "name": "@angular/core", "main": "index.js" }\n',
    "node_modules/@angular/core/index.js": "exports.Component = () => () => {};\n",
  },
};
const GOOD = {
  vue: `<script lang="ts">
export const option = { label: "Grouped", note: "Alerts grouped by trip" };
export const states = ["default", "empty"];
</script>

<script setup lang="ts">
import PrimaryButton from "../../../../../src/components/PrimaryButton.vue";
defineProps<{ state: string; props: Record<string, unknown> }>();
</script>

<template>
  <section>
    <PrimaryButton>Save Changes</PrimaryButton>
    <p v-if="state === 'empty'">{{ count }} trips</p>
  </section>
</template>
`,
  svelte: `<script module lang="ts">
  export const option = { label: "Grouped", note: "Alerts grouped by trip" };
  export const states = ["default", "empty"];
</script>

<script lang="ts">
  import PrimaryButton from "../../../../../src/lib/PrimaryButton.svelte";
  let { state, props } = $props();
</script>

<section>
  <PrimaryButton>Save Changes</PrimaryButton>
  {#if state === "empty"}<p>{props.count} trips</p>{/if}
</section>
`,
  angular: `import { Component, Input } from "@angular/core";
import { ButtonComponent } from "../../../../../src/app/button.component";

export const option = { label: "Grouped", note: "Alerts grouped by trip" };
export const states = ["default", "empty"];

@Component({
  standalone: true,
  imports: [ButtonComponent],
  template: \`
    <section>
      <app-button>Save Changes</app-button>
      @if (state === "empty") { <p>{{ count }} trips</p> }
    </section>
  \`,
})
export default class GroupedOption {
  @Input() state = "";
  @Input() props: Record<string, unknown> = {};
}
`,
};
const EXT = { vue: ".vue", svelte: ".svelte", angular: ".ts" };

test("each stack's option check passes an option built from the product's parts, with its label, note and states", async () => {
  for (const stack of ["vue", "svelte", "angular"]) {
    const rel = `${OPTION_DIR}/1-grouped${EXT[stack]}`;
    const result = await lintOf({ ...PRODUCT[stack], [rel]: GOOD[stack] }, rel);
    assert.deepEqual(result.problems, [], stack);
    assert.deepEqual(result.states, ["default", "empty"], stack);
    assert.deepEqual(result.fields, { label: "Grouped", note: "Alerts grouped by trip" }, stack);
    assert.equal(result.page, false, stack);
    assert.deepEqual(result.newCopy, [], `${stack}: the words are the product's`);
  }
});

test("each stack's option check refuses what the .tsx check refuses: raw controls, unimported parts, broken imports, missing exports and states", async () => {
  const bad = {
    vue: GOOD.vue
      .replace('label: "Grouped", ', "")
      .replace('["default", "empty"]', '["empty", "later"]')
      .replace("<PrimaryButton>Save Changes</PrimaryButton>", '<button class="btn">Archive all</button>\n    <TripCard />')
      .replace("../../../../../src/components/PrimaryButton.vue", "../../../../../src/components/Gone.vue"),
    svelte: GOOD.svelte
      .replace('label: "Grouped", ', "")
      .replace('["default", "empty"]', '["empty", "later"]')
      .replace("<PrimaryButton>Save Changes</PrimaryButton>", '<button class="btn">Archive all</button>\n  <TripCard />')
      .replace("../../../../../src/lib/PrimaryButton.svelte", "../../../../../src/lib/Gone.svelte"),
    angular: GOOD.angular
      .replace('label: "Grouped", ', "")
      .replace('["default", "empty"]', '["empty", "later"]')
      .replace("<app-button>Save Changes</app-button>", '<button class="btn">Archive all</button>')
      .replace("imports: [ButtonComponent]", "imports: [ButtonComponent, TripCardComponent]")
      .replace("../../../../../src/app/button.component", "../../../../../src/app/gone.component"),
  };
  for (const stack of ["vue", "svelte", "angular"]) {
    const rel = `${OPTION_DIR}/1-grouped${EXT[stack]}`;
    const result = await lintOf({ ...PRODUCT[stack], [rel]: bad[stack] }, rel);
    const all = result.problems.join("\n");
    assert.match(all, /a raw <button>: the product draws this job with its own part/, stack);
    assert.match(all, /imports ".*Gone\.vue"|imports ".*Gone\.svelte"|imports ".*gone\.component"/, stack);
    assert.match(all, stack === "angular" ? /TripCardComponent is not imported from anywhere/ : /<TripCard> is not imported from anywhere/, stack);
    assert.match(all, /`option` has no "label" written as plain text/, stack);
    assert.match(all, /renders no "default", the main state every option is drawn in first/, stack);
    assert.match(all, /renders "later", which the question map does not name/, stack);
    assert.deepEqual(result.newCopy, ["Archive all"], `${stack}: new copy is listed`);
    for (const line of result.problems) assert.match(line, new RegExp(`^${OPTION_DIR}/1-grouped\\${EXT[stack]}:\\d+: `), `${stack}: file and line`);
    /* A one-of-a-kind part says so, with why, and keeps its raw controls. */
    const bespoke = bad[stack].replace('<button class="btn">', '<!-- design-canvas:bespoke a one-off archive control -->\n    <button class="btn">');
    const kept = await lintOf({ ...PRODUCT[stack], [rel]: bespoke }, rel);
    assert.doesNotMatch(kept.problems.join("\n"), /a raw <button>/, `${stack}: bespoke`);
  }
});

test("the option check reads a page, refuses one inside a screen, and refuses a shared file drawn around in-screen options", async () => {
  const rel = `${OPTION_DIR}/1-grouped.vue`;
  const paged = GOOD.vue.replace('export const states = ["default", "empty"];', 'export const states = ["default", "empty"];\nexport const page = "/trips";');
  assert.equal((await lintOf({ ...PRODUCT.vue, [rel]: paged }, rel)).page, "/trips");
  assert.match((await lintOf({ ...PRODUCT.vue, [rel]: paged }, rel, { inScreen: true })).problems.join("\n"), /never on a page of their own/);
  const exportsInSetup = GOOD.vue.replace("<script lang=\"ts\">\nexport const option", "<script setup lang=\"ts\">\nexport const option");
  assert.match((await lintOf({ ...PRODUCT.vue, [rel]: exportsInSetup }, rel)).problems.join("\n"), /normal <script> block/);
  const shared = `${OPTION_DIR}/inside.svelte`;
  const around = await lintOf({ ...PRODUCT.svelte, [shared]: "<main><slot /></main>\n" }, shared, { shared: true, inScreen: true });
  assert.match(around.problems.join("\n"), /draws a page around the options/);
  const box = `${OPTION_DIR}/2-boxed.svelte`;
  const boxed = await lintOf({ ...PRODUCT.svelte, [box]: GOOD.svelte.replace("<section>", '<section>\n  <div class="bg-gray-200 h-24"></div>') }, box, { inScreen: true });
  assert.match(boxed.problems.join("\n"), /an empty box standing for a part of the screen/);
});

test("the option check runs the stack's own compiler when the project has it, and names what does not compile", async () => {
  const fakes = {
    vue: { "node_modules/vue/package.json": '{ "name": "vue", "exports": { "./compiler-sfc": "./compiler-sfc.js" } }', "node_modules/vue/compiler-sfc.js": 'exports.parse = (text) => ({ descriptor: {}, errors: text.includes("<broken") ? [{ message: "Element is missing end tag.", loc: { start: { line: 12 } } }] : [] });\n' },
    svelte: { "node_modules/svelte/package.json": '{ "name": "svelte", "exports": { "./compiler": "./compiler.js" } }', "node_modules/svelte/compiler.js": 'exports.parse = (text) => { if (text.includes("<broken")) { const e = new Error("Unexpected end of input"); e.start = { line: 9 }; throw e; } return {}; };\n' },
  };
  for (const stack of ["vue", "svelte"]) {
    const rel = `${OPTION_DIR}/1-grouped${EXT[stack]}`;
    const fine = await lintOf({ ...PRODUCT[stack], ...fakes[stack], [rel]: GOOD[stack] }, rel);
    assert.deepEqual(fine.problems, [], stack);
    const broken = await lintOf({ ...PRODUCT[stack], ...fakes[stack], [rel]: GOOD[stack].replace("<section>", "<section><broken") }, rel);
    assert.match(broken.problems.join("\n"), /does not compile: (Element is missing end tag|Unexpected end of input)/, stack);
  }
});

/* ------------------------------------------------------------------ the specimen sets per stack */

const SETS = [
  {
    id: "primary-button",
    name: "Primary button",
    group: "Buttons",
    source: "src/components/PrimaryButton.vue",
    part: "PrimaryButton",
    exported: "default",
    importPath: "../../src/components/PrimaryButton.vue",
    job: "button",
    columns: ["default", "hover", "disabled", "busy"],
    busy: "loading",
    variants: [
      { id: "solid", label: "Solid", screens: ["a", "b"], props: { tone: "solid", icon: { $c: "PlusIcon" } }, children: ["Save Changes"], replay: true },
      { id: "cut", label: "Cut", screens: ["c"], props: {}, children: [], replay: false },
    ],
    icons: { PlusIcon: "../../src/icons" },
  },
];
const setsFor = (source, part) => SETS.map((one) => ({ ...one, source, part }));

test("each stack's specimen sets are written in the stack's own form, never React's", async () => {
  const cases = [
    ["vue", "src/components/PrimaryButton.vue", "PrimaryButton", "generated/system.ts", [/import \{ h \} from "vue";/, /import Part0 from "\.\.\/\.\.\/src\/components\/PrimaryButton\.vue";/, /return h\(Part0, \{ \.\.\.\{ "tone": "solid", "icon": Icon0 \}, \.\.\.state \}, \(\) => \["Save Changes"\]\);/]],
    ["svelte", "src/lib/PrimaryButton.svelte", "PrimaryButton", "generated/system.ts", [/import \{ createRawSnippet \} from "svelte";/, /import Part0 from "\.\.\/\.\.\/src\/lib\/PrimaryButton\.svelte";/, /return \{ component: Part0, props: \{ \.\.\.\{ "tone": "solid", "icon": Icon0 \}, \.\.\.state, children: text\("Save Changes"\) \} \};/]],
    ["angular", "src/app/button.component.ts", "ButtonComponent", "generated/system.angular.ts", [/import \{ ButtonComponent as Part0 \} from "\.\.\/\.\.\/src\/app\/button\.component";/, /return \{ component: Part0, inputs: \{ \.\.\.\{ "tone": "solid", "icon": Icon0 \}, \.\.\.state \}, text: "Save Changes" \};/]],
  ];
  for (const [stack, source, part, file, wanted] of cases) {
    const root = project({ files: { "package.json": pkg({ vue: VUE, svelte: SVELTE, angular: ANGULAR }[stack]) } });
    const adapter = await adapterFor(root, { settings: null });
    const written = await adapter.specimenSource(setsFor(source, part), { root, canvasDir: path.join(root, "design-canvas"), settings: {}, adapter, plan: { sets: [] } });
    assert.equal(written.file, file, stack);
    for (const pattern of wanted) assert.match(written.text, pattern, `${stack}:\n${written.text}`);
    assert.match(written.text, /case "solid":/, stack);
    assert.doesNotMatch(written.text, /case "cut":/, `${stack}: a variant cut from its screen is not drawn again`);
    assert.match(written.text, /column === "disabled" \? \{ disabled: true \} : column === "busy" \? \{ "loading": true \} : \{\}/, stack);
    assert.match(written.text, /columns: \[\{"id":"default","label":"Default"\},\{"id":"hover","label":"Hover","force":"hover"\}/, stack);
    assert.match(written.text, /export const GENERATED/, stack);
    assert.doesNotMatch(written.text, /from "react"|<Part0/, `${stack}: no React, no JSX`);
  }
  /* Angular's own declaration takes the generated sets, as project/system.tsx does on the other stacks. */
  const starter = readFileSync(path.join(STUBS, "web", "project-system.angular.starter.ts"), "utf8");
  assert.match(starter, /import \{ GENERATED \} from "\.\.\/generated\/system\.angular";/);
  const { plan } = await planOf(project({ files: { "package.json": pkg(ANGULAR) } }), { specimen: true });
  assert.ok(plan.files.some((one) => one.path === "design-canvas/generated/system.angular.ts" && one.overwrite === false), "its empty starter, so the slot compiles before the first generation");
});

test("an Angular option is compiled by the project's TypeScript, and a syntax error is named with its line", { skip: process.env.CANVAS_TEST_PROJECT ? false : "set CANVAS_TEST_PROJECT to a project that has typescript" }, async (t) => {
  const typescript = path.join(process.env.CANVAS_TEST_PROJECT, "node_modules", "typescript");
  if (!existsSync(typescript)) return t.skip("CANVAS_TEST_PROJECT has no typescript");
  const rel = `${OPTION_DIR}/1-grouped.ts`;
  const lint = async (text) => {
    const root = project({ files: { ...PRODUCT.angular, [rel]: text } });
    symlinkSync(typescript, path.join(root, "node_modules", "typescript"));
    const adapter = await adapterFor(root, { settings: null });
    const file = path.join(root, rel);
    return adapter.lintOption(file, { root, question: QUESTION, text, words: "save changes trips", adapter });
  };
  assert.deepEqual((await lint(GOOD.angular)).problems, []);
  const broken = await lint(GOOD.angular.replace('export const states = ["default", "empty"];', 'export const states = ["default", "empty";'));
  assert.match(broken.problems.join("\n"), /1-grouped\.ts:5: does not compile: /);
});
