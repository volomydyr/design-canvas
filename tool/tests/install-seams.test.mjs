/**
 * Tests for what the installer puts outside the canvas's data and what `check-install.mjs` reads there: the two pieces the app
 * compiles (the state pin, the Design System specimen page), each only once it is needed, the kit of three core files, an older
 * install's root `app/` beside `src/app`, and the skill's own packages.
 *
 *   node --test tool/tests/install-seams.test.mjs
 *
 * Every project here is a throwaway folder with a package.json. The packages tests run the installer of a scratch copy of the skill
 * with no node_modules, against npm's cache only (offline); the one that needs the cache to hold the packages skips without them.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

import { KIT } from "../../scripts/in-project.mjs";
import { skillDepsCommand, skillDepsOff } from "../../scripts/seams.mjs";
import { scratchSkill } from "./skill-tools.mjs";

const SKILL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const INSTALLER = path.join(SKILL, "scripts", "install-canvas.mjs");
const CHECKER = path.join(SKILL, "scripts", "check-install.mjs");

const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

/** A throwaway project: `files` maps a relative path to its text; `package.json` defaults to `{}`. */
function project(files = {}) {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "canvas-seams-")));
  made.push(root);
  for (const [rel, text] of Object.entries({ "package.json": "{}\n", ...files })) {
    mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    writeFileSync(path.join(root, rel), text);
  }
  return root;
}
const env = (root, extra = {}) => ({ ...process.env, CANVAS_ANSWERS_FILE: path.join(root, ".answers.json"), GIT_CONFIG_GLOBAL: "/dev/null", ...extra });
const install = (root, installer = INSTALLER, extra = {}) => spawnSync(process.execPath, [installer, "--target", root], { cwd: root, env: env(root, extra), encoding: "utf8" });
const check = (root) => spawnSync(process.execPath, [CHECKER, "--target", root], { cwd: root, env: env(root), encoding: "utf8" });
const read = (root, rel) => readFileSync(path.join(root, rel), "utf8");
const LAYOUT = "export default function Layout({ children }) {\n  return (\n    <html>\n      <body>\n        {children}\n      </body>\n    </html>\n  );\n}\n";
const SET = `import type { SystemDeclaration } from "../core/system";\n\nexport const SYSTEM: SystemDeclaration = {\n  sets: [{ id: "button", name: "Button", level: "atoms", group: "Actions", source: "x.tsx", blocks: [] }],\n};\n`;
/** A declaration with one screen that names a state. */
const withState = (root) =>
  writeFileSync(
    path.join(root, "design-canvas/project/flows.ts"),
    read(root, "design-canvas/project/flows.ts").replace('route: "/second",', 'route: "/second",\n          state: "empty",'),
  );

/* ------------------------------------------------------------------ the kit */

test("the kit is three core files whose imports stay inside it, React and Next, and the starters name the core's state parameter", () => {
  const core = readFileSync(path.join(SKILL, "core", "types.ts"), "utf8");
  const param = /export const CANVAS_STATE_PARAM = ("[^"]+")/.exec(core)?.[1];
  assert.ok(param);
  for (const file of KIT) {
    const text = readFileSync(path.join(SKILL, "core", file), "utf8");
    for (const match of text.matchAll(/^\s*(?:import|export)[^"';]*?from\s*["']([^"']+)["']/gm))
      assert.match(match[1], /^(?:\.\/(?:types|system)|react|react-dom|next\/[\w/-]+)$/, `${file} imports ${match[1]}`);
  }
  for (const stub of ["project-states.starter.ts", "project-canvas-state-pin.tsx"]) {
    const text = readFileSync(path.join(SKILL, "stubs", stub), "utf8");
    assert.doesNotMatch(text, /^import \{[^}]*\} from "\.\.\/core\//m, `${stub} imports a value from the core`);
    assert.equal(/const CANVAS_STATE_PARAM = ("[^"]+")/.exec(text)?.[1], param, `${stub} names the core's parameter`);
  }
});

test("a fresh install writes the kit byte for byte and nothing else of the core, and check-install names a kit file that drifted", () => {
  const root = project({ "app/layout.tsx": LAYOUT });
  assert.equal(install(root).status, 0);
  assert.deepEqual(readdirSync(path.join(root, "design-canvas/core")).sort(), [...KIT].sort());
  for (const file of KIT) assert.equal(read(root, `design-canvas/core/${file}`), readFileSync(path.join(SKILL, "core", file), "utf8"));
  writeFileSync(path.join(root, "design-canvas/core/types.ts"), `${read(root, "design-canvas/core/types.ts")}\n// edited\n`);
  assert.match(check(root).stdout, /- design-canvas\/core\/types\.ts differs from the skill's/);
  install(root);
  assert.doesNotMatch(check(root).stdout, /differs from the skill's/);
});

/* ------------------------------------------------------------------ the state pin */

test("the state pin goes into the root layout only once a screen declares a state, and check-install asks for it then", () => {
  const root = project({ "app/layout.tsx": LAYOUT });
  assert.equal(install(root).status, 0);
  assert.doesNotMatch(read(root, "app/layout.tsx"), /CanvasStatePin/, "no state declared, no pin");
  assert.ok(!existsSync(path.join(root, "design-canvas/project/canvas-state-pin.tsx")));
  withState(root);
  assert.match(check(root).stdout, /- a screen declares a state, and app\/layout\.tsx does not render the state pin/);
  const again = install(root);
  assert.equal(again.status, 0, again.stdout);
  assert.match(read(root, "app/layout.tsx"), /^import \{ CanvasStatePin \} from "\.\.\/design-canvas\/project\/canvas-state-pin"; \/\/ design-canvas:local$/m);
  assert.match(read(root, "app/layout.tsx"), /<CanvasStatePin \/> \{\/\* design-canvas:local \*\/\}/);
  assert.ok(existsSync(path.join(root, "design-canvas/project/canvas-state-pin.tsx")));
  assert.doesNotMatch(check(root).stdout, /does not render the state pin/);
});

/* ------------------------------------------------------------------ the specimen page */

test("the specimen page lands only once a set exists, in src/app one folder deeper and in app byte for byte, and check-install asks for it", () => {
  const stub = readFileSync(path.join(SKILL, "stubs", "app-design-canvas-system-page.tsx"), "utf8");
  for (const [files, app] of [
    [{}, "app"],
    [{ "src/app/layout.tsx": "x\n" }, "src/app"],
  ]) {
    const root = project(files);
    assert.equal(install(root).status, 0);
    const page = `${app}/design-canvas/system/[set]/page.tsx`;
    assert.ok(!existsSync(path.join(root, page)), "no set, no specimen page");
    assert.ok(!existsSync(path.join(root, app, "design-canvas")) && !existsSync(path.join(root, app, "api")), "no canvas pages or routes in the app");
    writeFileSync(path.join(root, "design-canvas/project/system.tsx"), SET);
    assert.match(check(root).stdout, new RegExp(`- project/system\\.tsx declares a set, and ${page.replace(/[[\]/.]/g, "\\$&")} is missing`));
    assert.equal(install(root).status, 0);
    assert.equal(read(root, page), app === "app" ? stub : stub.replace(/from "\.\.\//g, 'from "../../'));
    const up = app === "app" ? "../../../../" : "../../../../../";
    assert.ok(read(root, page).includes(`from "${up}design-canvas/core/system-specimen"`));
    assert.doesNotMatch(check(root).stdout, /declares a set, and/);
  }
});

test("a root app holding only an older install's canvas routes beside src/app is moved out, and the project's src/app is served again", () => {
  const leftover = project({
    "src/app/layout.tsx": "export default function Layout({ children }) {\n  return children;\n}\n",
    "app/design-canvas/page.tsx": 'import { CanvasIndex } from "../../design-canvas/canvas-page";\n',
    "app/api/design-canvas/comments/route.ts": 'export { GET } from "../../../../design-canvas/core/comments-route";\n',
  });
  const result = install(leftover);
  assert.equal(result.status, 0, result.stderr);
  assert.ok(!existsSync(path.join(leftover, "app")));
  assert.equal(read(leftover, "design-canvas/rounds/older-install/app/design-canvas/page.tsx.kept"), 'import { CanvasIndex } from "../../design-canvas/canvas-page";\n');
  assert.match(result.stdout, /Older install: \d+ cop(?:y|ies) of the canvas moved out/);
  assert.doesNotMatch(check(leftover).stdout, /holds only the canvas's routes|older install's copies/);

  /* A root app with pages of its own is the project's App Router: nothing in it is moved. */
  const own = project({ "src/app/layout.tsx": "x\n", "app/page.tsx": "export default function Page() { return null; }\n" });
  install(own);
  assert.ok(existsSync(path.join(own, "app/page.tsx")));
  assert.ok(!existsSync(path.join(own, "design-canvas/rounds/older-install")));
});

/* ------------------------------------------------------------------ the skill's own packages */

test("a package missing or at another version than package.json names is reported, with the one command", () => {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), "canvas-deps-")));
  made.push(dir);
  writeFileSync(path.join(dir, "package.json"), JSON.stringify({ dependencies: { esbuild: "1.0.0", playwright: "2.0.0" } }));
  mkdirSync(path.join(dir, "node_modules", "esbuild"), { recursive: true });
  writeFileSync(path.join(dir, "node_modules", "esbuild", "package.json"), JSON.stringify({ version: "0.9.0" }));
  assert.deepEqual(skillDepsOff(dir), ["esbuild 0.9.0 where 1.0.0 is named", "playwright is not installed"]);
  assert.equal(skillDepsCommand("/a/skill"), "npm ci --omit=dev --prefix /a/skill");
  assert.equal(skillDepsCommand("/a b/skill"), 'npm ci --omit=dev --prefix "/a b/skill"');
  assert.deepEqual(skillDepsOff(SKILL), [], "the skill's own packages are in place for this suite");
});

/** A scratch copy of the skill with its package files and no node_modules. */
function bareSkill() {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), "canvas-bare-skill-")));
  made.push(dir);
  const skill = path.dirname(scratchSkill(dir, { installer: true }));
  if (existsSync(path.join(skill, "node_modules"))) unlinkSync(path.join(skill, "node_modules"));
  for (const file of ["package.json", "package-lock.json"]) copyFileSync(path.join(SKILL, file), path.join(skill, file));
  return skill;
}

test("without npm reaching its packages, the install prints the one command and exits 1 before writing anything", () => {
  const skill = bareSkill();
  const root = project({ "app/layout.tsx": LAYOUT });
  const emptyCache = realpathSync(mkdtempSync(path.join(tmpdir(), "canvas-npm-cache-")));
  made.push(emptyCache);
  const result = install(root, path.join(skill, "scripts", "install-canvas.mjs"), { npm_config_cache: emptyCache, npm_config_offline: "true" });
  assert.equal(result.status, 1);
  const lines = result.stderr.trim().split("\n");
  assert.equal(lines.length, 1, result.stderr);
  assert.ok(lines[0].startsWith("install-canvas: the canvas's tools need their packages and npm could not install them ("), lines[0]);
  assert.ok(lines[0].endsWith(`Run npm ci --omit=dev --prefix ${skill}, then this installer again.`), lines[0]);
  assert.ok(!existsSync(path.join(root, "design-canvas")), "nothing written");
  assert.doesNotMatch(`${result.stdout}${result.stderr}`, /--prefix design-canvas/);
});

test("with the packages missing from the skill, the install puts them there once, with a line before and one after, from npm's cache", (t) => {
  const skill = bareSkill();
  const probe = spawnSync("npm", ["ci", "--dry-run", "--offline", "--no-audit", "--no-fund"], { cwd: skill, encoding: "utf8" });
  if (probe.status !== 0) {
    t.skip("npm's cache does not hold the skill's packages");
    return;
  }
  const root = project({ "app/layout.tsx": LAYOUT });
  const result = install(root, path.join(skill, "scripts", "install-canvas.mjs"), { npm_config_offline: "true" });
  assert.equal(result.status, 0, result.stderr);
  /* The line before, the one after, and the download again as the output's last line (install-download-recap.test.mjs). */
  assert.equal(result.stdout.split("\n").filter((line) => /^Canvas tools: /.test(line)).length, 3);
  assert.match(result.stdout.trimEnd().split("\n").at(-1), /^Canvas tools: this install downloaded their packages into the skill, about \d+ MB \(about \d+ MB on disk\), in \d+ seconds?\.$/);
  assert.match(result.stdout, /^Canvas tools: downloading their packages into the skill, about \d+ MB \(about \d+ MB on disk\), this takes under a minute$/m);
  assert.match(result.stdout, /^Canvas tools: their packages are installed once, inside the skill \(.+node_modules\)\.$/m);
  assert.deepEqual(skillDepsOff(skill), []);
  assert.doesNotMatch(install(root, path.join(skill, "scripts", "install-canvas.mjs")).stdout, /Canvas tools:/, "a second install installs nothing");
});
