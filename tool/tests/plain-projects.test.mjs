/**
 * Projects shaped the way their own starter templates leave them, not the way a Next project is: a Vite app whose import aliases
 * live in a tsconfig the root one lists under `references`, an i18next app whose translated words live under `public/`, and a
 * plain JavaScript app with no TypeScript package of its own.
 *
 *   CANVAS_TEST_PROJECT=<a project with typescript> node --test tool/tests/plain-projects.test.mjs
 *
 * What these tests prove:
 *   - closure.mjs resolves `@/` through the tsconfig a solution-style root config lists under `references`, so a code change is
 *     traced to the screens it reaches instead of falling back to the project root.
 *   - option-lint.mjs counts the words of the product's locale files under `public/` (JSON only, never the scripts there) and
 *     of the locale files settings.json names, so an option that prints the product's own translated words lists no new copy.
 *   - the option check of a project with no `typescript` package reads options with a TypeScript found on this machine, and
 *     only when none is found anywhere says so in one line with what to do. The machine copy is taken from
 *     CANVAS_TEST_PROJECT, so that part skips without it.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { aliasesOf, resolveSpecifier } from "../closure.mjs";
import { lintCanvas, productWords, projectTypescript } from "../option-lint.mjs";

const TS_FROM = process.env.CANVAS_TEST_PROJECT && path.join(process.env.CANVAS_TEST_PROJECT, "node_modules", "typescript");
const HAS_TS = Boolean(TS_FROM && existsSync(path.join(TS_FROM, "package.json")));
/* A TypeScript beside the running node (a global install) is found by the fallback whatever the test does with the npx cache. */
const GLOBAL_TS = existsSync(path.join(path.dirname(process.execPath), "..", "lib", "node_modules", "typescript", "package.json"));
/* The skill's own TypeScript (one of its dependencies): installed, it is found for every project, so none-anywhere cannot happen. */
const SKILL_TS = existsSync(path.join(path.dirname(new URL(import.meta.url).pathname), "..", "..", "node_modules", "typescript", "package.json"));

const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
/** A throwaway project: `files` maps a relative path to its text. */
function project(files) {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "canvas-plain-projects-")));
  made.push(root);
  for (const [rel, text] of Object.entries(files)) {
    const at = path.join(root, rel);
    mkdirSync(path.dirname(at), { recursive: true });
    writeFileSync(at, text);
  }
  return root;
}

/** Runs `run` with `npm_config_cache` set to `dir`, then puts it back. */
function withNpmCache(dir, run) {
  const before = process.env.npm_config_cache;
  process.env.npm_config_cache = dir;
  try {
    return run();
  } finally {
    if (before === undefined) delete process.env.npm_config_cache;
    else process.env.npm_config_cache = before;
  }
}

test("a solution-style tsconfig (Vite's template) finds its aliases in the file it lists under references", () => {
  const root = project({
    "tsconfig.json": `{\n  // The root config only points at the others.\n  "files": [],\n  "references": [{ "path": "./tsconfig.app.json" }, { "path": "./tsconfig.node.json" }],\n}\n`,
    "tsconfig.app.json": JSON.stringify({ compilerOptions: { baseUrl: ".", paths: { "@/*": ["./src/*"] } }, include: ["src"] }),
    "tsconfig.node.json": JSON.stringify({ compilerOptions: { module: "ESNext" }, include: ["vite.config.ts"] }),
    "src/ui/button.tsx": "export const Button = 1;\n",
    "src/pages/home.tsx": `import { Button } from "@/ui/button";\nexport const Home = () => Button;\n`,
  });
  assert.deepEqual(
    aliasesOf(root).map((one) => [one.prefix, one.targets]),
    [["@/", [path.join(root, "src", "*")]]],
    "the alias comes from tsconfig.app.json, relative to it",
  );
  assert.equal(resolveSpecifier("@/ui/button", path.join(root, "src", "pages", "home.tsx"), root), path.join(root, "src", "ui", "button.tsx"));
});

test("a reference named by its folder reads that folder's tsconfig.json, and one with its own paths keeps them", () => {
  const root = project({
    "tsconfig.json": JSON.stringify({ files: [], references: [{ path: "./web" }] }),
    "web/tsconfig.json": JSON.stringify({ compilerOptions: { paths: { "~/*": ["./app/*"] } } }),
    "web/app/card.tsx": "export const Card = 1;\n",
  });
  assert.equal(resolveSpecifier("~/card", path.join(root, "web", "app", "list.tsx"), root), path.join(root, "web", "app", "card.tsx"));
  const own = project({
    "tsconfig.json": JSON.stringify({ compilerOptions: { paths: { "@/*": ["./lib/*"] } }, references: [{ path: "./tsconfig.app.json" }] }),
    "tsconfig.app.json": JSON.stringify({ compilerOptions: { paths: { "@/*": ["./src/*"] } } }),
    "lib/x.ts": "export const x = 1;\n",
  });
  assert.equal(resolveSpecifier("@/x", path.join(own, "a.ts"), own), path.join(own, "lib", "x.ts"), "the root's own paths win over a referenced file's");
});

test("references that point back at each other end, and a project with none still gets @/ as its root", () => {
  const root = project({
    "tsconfig.json": JSON.stringify({ files: [], references: [{ path: "./tsconfig.a.json" }] }),
    "tsconfig.a.json": JSON.stringify({ references: [{ path: "./tsconfig.json" }] }),
    "lib/x.ts": "export const x = 1;\n",
  });
  assert.equal(resolveSpecifier("@/lib/x", path.join(root, "a.ts"), root), path.join(root, "lib", "x.ts"));
});

test("the product's words include its locale files under public/ and the ones settings.json names, never public/'s scripts", () => {
  const root = project({
    "package.json": JSON.stringify({ name: "shop", private: true }),
    "src/app.tsx": `export const App = () => "Basket";\n`,
    "public/locales/en/translation.json": JSON.stringify({ basket: { empty: "Your basket waits for you" } }),
    "public/locales/de/translation.json": JSON.stringify({ basket: { empty: "Ihr Warenkorb wartet auf Sie" } }),
    "public/vendor/chart.js": `window.chartWords = "Rendered by a bundled chart library";\n`,
    "vendor-strings/en.json": JSON.stringify({ greeting: "Welcome back to the shop" }),
  });
  const named = path.join(root, "vendor-strings", "en.json");
  const words = productWords(root, [], [named]);
  assert.ok(words.includes("your basket waits for you"), "an English locale file under public/");
  assert.ok(words.includes("ihr warenkorb wartet auf sie"), "every language under public/, not only English");
  assert.ok(words.includes("welcome back to the shop"), "a locale file settings.json names");
  assert.ok(!words.includes("rendered by a bundled chart library"), "a script under public/ is a bundle, not the product's words");
});

/** A plain JavaScript project with one question map and one option of it, its words taken from public/. */
function plainProject() {
  const root = project({
    "package.json": JSON.stringify({ name: "plain-shop", private: true, dependencies: { react: "18.3.1" } }),
    "src/app.jsx": `export const App = () => null;\n`,
    "public/locales/fr/translation.json": JSON.stringify({ cart: { title: "Votre panier" } }),
    "design-canvas/settings.json": JSON.stringify({ appUrl: "http://localhost:5173" }),
    "design-canvas/project/explore/shop/map.json": JSON.stringify({
      canvas: "shop",
      title: "Shop",
      questions: [{ id: "cart", surface: "The Cart", title: "How Does the Cart Open?", options: 2, standalone: true, today: null, states: [{ id: "main", label: "Main" }] }],
    }),
    "design-canvas/project/explore/shop/cart/1-panel.tsx": `export const option = { label: "Panel", note: "The cart slides in" };\nexport const states = { main: () => <p>Votre panier</p> };\n`,
  });
  return { root, canvasDir: path.join(root, "design-canvas"), map: { canvas: "shop", questions: [{ id: "cart", surface: "The Cart", title: "How Does the Cart Open?", options: 2, standalone: true, today: null, states: [{ id: "main", label: "Main" }] }] } };
}

test("with no TypeScript anywhere, the option check says so once, with what to do", { skip: GLOBAL_TS ? "a TypeScript is installed beside this node, so none-anywhere cannot be shown here" : SKILL_TS ? "the skill's own TypeScript is installed, so none-anywhere cannot happen" : false }, () => {
  const { root, canvasDir, map } = plainProject();
  const empty = project({});
  const result = withNpmCache(empty, () => lintCanvas({ root, canvasDir, slug: "shop", map }));
  assert.deepEqual(result.problems, [
    "no TypeScript was found in the skill's own packages, the project or this machine, and the option check reads .tsx options with it: run the canvas install again, which installs the skill's packages, or install it once for this machine (npm i -g typescript)",
  ]);
});

test("a plain JavaScript project's options are read with a TypeScript found on this machine", { skip: HAS_TS ? false : "set CANVAS_TEST_PROJECT to a project with typescript" }, () => {
  const { root, canvasDir, map } = plainProject();
  /* The machine's copy, where npx keeps one: a cache folder of its own, so the test does not depend on what this machine holds. */
  const cache = project({});
  mkdirSync(path.join(cache, "_npx", "0a1b2c", "node_modules"), { recursive: true });
  symlinkSync(TS_FROM, path.join(cache, "_npx", "0a1b2c", "node_modules", "typescript"));
  withNpmCache(cache, () => {
    assert.ok(projectTypescript(root), "a TypeScript is found for a project that has none");
    const result = lintCanvas({ root, canvasDir, slug: "shop", map });
    assert.deepEqual(result.problems, [], "the option is read, not refused for the project's missing TypeScript");
    assert.deepEqual(
      result.options.map((one) => [one.id, one.states, one.newCopy]),
      [["1-panel", ["main"], []]],
      "and its words, the product's own French ones from public/, are no new copy",
    );
  });
});
