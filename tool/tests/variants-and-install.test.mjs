/**
 * Tests for two features that share one reader of the declaration (`declarations.mjs`):
 *
 *   Variants. A screen may declare `variants: ["a", "b"]` (or a count) and the declaration expands into one frame per variant
 *   (`core/variants.ts`, which the core's own vitest suite holds). Here: the dump the capture and the preflight read carries
 *   the expanded frames, the lint names what points at the id that was expanded away, and the oracle's check that variants of
 *   one component are different pictures.
 *
 *   The upgrade warning. `install-canvas.mjs` runs the new version's declaration checks over the declaration a project has
 *   today before it overwrites anything, lists every declaration the new version will fail as a warning, and installs, so an
 *   upgrade never fails existing edges silently.
 *
 *   node --test tool/tests/variants-and-install.test.mjs
 *
 * Everything that bundles a declaration from source needs esbuild, which a project carries and the skill does not:
 *
 *   CANVAS_TEST_PROJECT=/path/to/project node --test tool/tests/variants-and-install.test.mjs
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

import { bareOpens, lintDeclaration, sameLookProblems, variantPictureProblems } from "../preflight-rules.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SKILL = path.join(HERE, "..", "..");
const TOOL = path.join(SKILL, "tool");
const PROJECT = process.env.CANVAS_TEST_PROJECT;
const made = [];
const scratch = () => {
  const dir = mkdtempSync(path.join(tmpdir(), "canvas-variants-test-"));
  made.push(dir);
  return dir;
};
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
const needsProject = (name, run) => (PROJECT ? test(name, run) : test(name, { skip: "set CANVAS_TEST_PROJECT to a project that has esbuild to run this test" }, run));

/* ------------------------------------------------------------------ the lint */

const frame = (id, extra = {}) => ({ id, flowId: "f", url: `/${id}`, ...extra });
const decl = (extra = {}) => ({
  screens: [frame("today"), frame("nav-a", { variantOf: "nav", variant: "a", url: "/nav?variant=a" }), frame("nav-b", { variantOf: "nav", variant: "b", url: "/nav?variant=b" })],
  groups: [{ id: "f", edges: [] }],
  explorations: [],
  kinds: [],
  ...extra,
});

test("variants frames are ordinary screens to the lint, and a declaration with them passes", () => {
  assert.deepEqual(lintDeclaration(decl()), []);
});

test("an arrow, an original, an `under` or a `redesigns` that names the id a variants screen expanded away is told to name a frame", () => {
  const problems = lintDeclaration(
    decl({
      groups: [{ id: "f", edges: [{ from: "today", to: "nav", label: "Opens the navigation" }] }],
      explorations: [{ id: "round", original: "nav", screens: [] }],
      screens: [
        frame("today", { redesigns: "nav" }),
        frame("nav-a", { variantOf: "nav", variant: "a", url: "/nav?variant=a" }),
        frame("nav-b", { variantOf: "nav", variant: "b", url: "/nav?variant=b", under: "nav" }),
      ],
    }),
  );
  assert.equal(problems.length, 4, problems.join("\n"));
  for (const line of problems) assert.match(line, /"nav", which declares variants and so is no frame itself: name one of its frames \(nav-a, nav-b\)/);
  assert.ok(problems.some((one) => one.includes("edge today → nav")));
  assert.ok(problems.some((one) => one.includes("exploration round: original")));
  assert.ok(problems.some((one) => one.includes("today: redesigns")));
  assert.ok(problems.some((one) => one.includes("nav-b: under")));
});

test("a frame name that collides with another screen says it is a frame of a variants screen", () => {
  const problems = lintDeclaration(decl({ screens: [...decl().screens, frame("nav-a", { url: "/elsewhere" })] }));
  assert.match(problems.join("\n"), /screen id "nav-a" is declared twice/);
});

test("variants of one component that were captured as the same picture are named, with the parameter to look at", () => {
  const screens = decl().screens;
  const same = variantPictureProblems(screens, [
    { screenId: "nav-a", hash: "h1" },
    { screenId: "nav-b", hash: "h1" },
    { screenId: "today", hash: "h1" },
  ]);
  assert.equal(same.length, 1);
  assert.match(same[0], /the variants "a" and "b" of "nav" were captured as the same picture: the page at \/nav does not show the variant that \?variant= names/);
  assert.deepEqual(variantPictureProblems(screens, [{ screenId: "nav-a", hash: "h1" }, { screenId: "nav-b", hash: "h2" }]), []);
  assert.deepEqual(variantPictureProblems(screens, [{ screenId: "nav-a", hash: "h1" }]), [], "a frame with no picture yet is the capture's to report");
});

test("frames of one canvas that look the same fail, except variants of one screen and a frame that names what it repeats", () => {
  const screens = [...decl().screens, frame("fixed-a"), frame("fixed-b"), frame("fixed-c"), frame("back", { repeats: "today" })];
  const [problem, ...rest] = sameLookProblems([["fixed-a", "fixed-b", "fixed-c"]], screens);
  assert.equal(rest.length, 0);
  assert.match(problem, /^fixed-a, fixed-b, fixed-c look the same: 3 frames show one picture, so they are one state/);
  assert.deepEqual(sameLookProblems([["nav-a", "nav-b"]], screens), [], "two variants of one screen are the variants check's to name");
  assert.deepEqual(sameLookProblems([["today", "back"]], screens), [], "a frame that names the one it repeats passes");
  assert.equal(sameLookProblems([["today", "nav-a", "nav-b"]], screens).length, 1, "a variant that looks like another screen still fails");
});

test("repeats names a declared frame other than itself, and lets a deliberate repeat share its address", () => {
  const problems = (screens) => lintDeclaration(decl({ screens: [...decl().screens, ...screens] })).join("\n");
  assert.match(problems([frame("back", { repeats: "gone" })]), /back: repeats "gone", which is not a screen this canvas declares/);
  assert.match(problems([frame("back", { repeats: "back" })]), /back: repeats "back", which is itself/);
  assert.doesNotMatch(problems([frame("back", { url: "/today", repeats: "today" })]), /one picture twice/);
  assert.match(problems([frame("again", { url: "/today" })]), /again and today are both \/today/);
});

test("the same page at its own size is another picture, and two frames at one size are still one", () => {
  const problems = (screens) => lintDeclaration(decl({ screens: [...decl().screens, ...screens] })).join("\n");
  assert.doesNotMatch(problems([frame("today-1024", { url: "/today", viewport: { w: 1024, h: 768 } })]), /one picture twice/);
  assert.match(
    problems([frame("wide-a", { url: "/today", viewport: { w: 768, h: 1024 } }), frame("wide-b", { url: "/today", viewport: { w: 768, h: 1024 } })]),
    /wide-b and wide-a are both \/today at 768x1024, so they are one picture twice/,
  );
});

test("a frame reached by steps fails only where nothing replays its Open, pinned or not, and the declaration lint stays out of it", () => {
  const steps = [{ click: "Open" }];
  const screens = [frame("menu", { route: "/menu", steps }), frame("pinned", { route: "/menu", steps, state: "menu-open" }), frame("plain", { route: "/plain" })];
  assert.deepEqual(bareOpens(screens, { replays: true }), []);
  const failed = bareOpens(screens, { replays: false });
  assert.equal(failed.length, 2);
  assert.match(failed[0], /^menu: its Open lands on the bare route \/menu while the picture shows a state reached by steps/);
  assert.match(failed[1], /^pinned: its Open lands on the pinned state "menu-open" of \/menu without its presses/);
  assert.doesNotMatch(lintDeclaration(decl({ screens: [...decl().screens, frame("menu", { steps })] })).join("\n"), /pin/);
});

/* ------------------------------------------------------------------ the dump */

/** A project whose `design-canvas/` folder holds only a declaration (the tools and the core are the skill's), and esbuild reachable. */
function canvasFolder(flows) {
  const root = scratch();
  const canvas = path.join(root, "design-canvas");
  mkdirSync(path.join(canvas, "project"), { recursive: true });
  writeFileSync(path.join(canvas, "project", "flows.ts"), flows);
  if (PROJECT) symlinkSync(path.join(PROJECT, "node_modules"), path.join(root, "node_modules"));
  return { root, canvas };
}

const FLOWS = `import type { CanvasDeclaration, CanvasRegistry } from "../core/types";
const base = { note: "Demo", viewport: { w: 1440, h: 900 }, frameScale: 0.8 };
export const LAB: CanvasDeclaration = {
  ...base,
  title: "Lab",
  flows: [{ id: "tour", title: "Tour", note: "A tour", edges: [], screens: [
    { id: "today", label: "Today", note: "Today", route: "/lab/today", kind: "Cards" },
    { id: "card", label: "Card", note: "One shape", route: "/lab/card", kind: "Cards", variants: ["chips", "tabs"], expect: "Shape {variant}" },
  ] }],
};
export const OTHER: CanvasDeclaration = { ...base, title: "Other", flows: [{ id: "o", title: "O", note: "O", edges: [], screens: [{ id: "x", label: "X", note: "X", route: "/x" }] }] };
export const CANVASES: CanvasRegistry = { lab: LAB, other: OTHER };
`;

needsProject("dump-screens expands variants, so the capture, the preflight and the round all see the frames the canvas draws", () => {
  const { root, canvas } = canvasFolder(FLOWS);
  const out = spawnSync(process.execPath, [path.join(TOOL, "dump-screens.mjs"), "--canvas", "lab", "--project", root], { cwd: path.dirname(canvas), encoding: "utf8" });
  assert.equal(out.status, 0, out.stderr);
  const dumped = JSON.parse(out.stdout);
  assert.deepEqual(
    dumped.screens.map((one) => [one.id, one.url, one.variantOf ?? null, one.label, one.expect ?? null]),
    [
      ["today", "/lab/today", null, "Today", null],
      ["card-chips", "/lab/card?variant=chips", "card", "Card Chips", ["Shape chips"]],
      ["card-tabs", "/lab/card?variant=tabs", "card", "Card Tabs", ["Shape tabs"]],
    ],
  );
});

needsProject("dump-screens --list names the canvases, and --dir reads another folder's declaration with this folder's rules", () => {
  const { root, canvas } = canvasFolder(FLOWS);
  const elsewhere = scratch();
  const list = spawnSync(process.execPath, [path.join(TOOL, "dump-screens.mjs"), "--list", "--project", root], { cwd: elsewhere, encoding: "utf8" });
  assert.deepEqual(JSON.parse(list.stdout), ["lab", "other"]);
  /* The skill's own copy reading a project's folder by `--dir`: the installer's way of judging a declaration. */
  const viaDir = spawnSync(process.execPath, [path.join(TOOL, "dump-screens.mjs"), "--dir", canvas, "--canvas", "lab"], { cwd: path.dirname(canvas), encoding: "utf8" });
  assert.equal(viaDir.status, 0, viaDir.stderr);
  assert.equal(JSON.parse(viaDir.stdout).screens.length, 3, "expanded by the skill's own core/variants.ts");
});

needsProject("dump-screens names a variants screen it cannot expand in one line, and stops", () => {
  const { root, canvas } = canvasFolder(FLOWS.replace('variants: ["chips", "tabs"]', 'variants: ["solo"]'));
  const out = spawnSync(process.execPath, [path.join(TOOL, "dump-screens.mjs"), "--canvas", "lab", "--project", root], { cwd: path.dirname(canvas), encoding: "utf8" });
  assert.equal(out.status, 1);
  assert.match(out.stderr.trim(), /^1 screen\(s\) declare variants that cannot expand: screen "card": variants must hold from 2 to 12 names/);
  assert.equal(out.stderr.trim().split("\n").length, 1);
});

/* ------------------------------------------------------------------ the upgrade warning */

const BAD = `import type { CanvasDeclaration, CanvasRegistry } from "../core/types";
export const PLANNER: CanvasDeclaration = {
  title: "Planner", note: "A planner", viewport: { w: 1440, h: 900 }, frameScale: 0.8,
  flows: [{ id: "f", title: "Flow", note: "A flow", screens: [
    { id: "a", label: "A", note: "A", route: "/a", kind: "K" },
    { id: "b", label: "B", note: "B", route: "/b", kind: "K" },
  ], edges: [
    { from: "a", to: "ghost", label: "Goes to it" },
    { from: "b", to: "nobody", label: "Flips back" },
  ] }],
};
export const CANVASES: CanvasRegistry = { planner: PLANNER };
`;
const GOOD = BAD.replace('to: "ghost", label: "Goes to it"', 'to: "b", label: "Opens the second", origin: "Second"').replace('to: "nobody", label: "Flips back"', 'to: "a", label: "Opens the first", origin: "First"');

/** A target project: a package.json, esbuild reachable, and a declaration already in `design-canvas/project/`. */
function target(flows, { installedRules } = {}) {
  const root = scratch();
  writeFileSync(path.join(root, "package.json"), "{}\n");
  symlinkSync(path.join(PROJECT, "node_modules"), path.join(root, "node_modules"));
  if (flows !== null) {
    mkdirSync(path.join(root, "design-canvas", "project"), { recursive: true });
    writeFileSync(path.join(root, "design-canvas", "project", "flows.ts"), flows);
  }
  if (installedRules) {
    /* The rules this project has installed: the skill's own (with everything they import, as a real install has), or a lenient
       older set that accepts whatever the declaration says. */
    if (installedRules === "same") {
      for (const file of readdirSync(TOOL)) if (file.endsWith(".mjs")) copyFileSync(path.join(TOOL, file), path.join(root, "design-canvas", file));
      /* The tool's subfolders the rules import, in the same layout. */
      for (const folder of ["platforms", "lang", "device", "drivers", "owners", "server", "runtime"]) {
        if (!existsSync(path.join(TOOL, folder))) continue;
        for (const one of readdirSync(path.join(TOOL, folder), { recursive: true, withFileTypes: true })) {
          if (!one.isFile()) continue;
          const to = path.join(root, "design-canvas", path.relative(TOOL, path.join(one.parentPath, one.name)));
          mkdirSync(path.dirname(to), { recursive: true });
          copyFileSync(path.join(one.parentPath, one.name), to);
        }
      }
      /* The core modules the rules import (`../core/...` from the tool folder), one folder up from the copied tools as in the skill. */
      mkdirSync(path.join(root, "core"), { recursive: true });
      for (const file of readdirSync(path.join(SKILL, "core"))) if (file.endsWith(".mjs")) copyFileSync(path.join(SKILL, "core", file), path.join(root, "core", file));
    } else {
      writeFileSync(path.join(root, "design-canvas", "preflight-rules.mjs"), "export const lintDeclaration = () => [];\nexport const lintSteps = () => [];\n");
    }
  }
  return root;
}
const install = (root, ...flags) => spawnSync(process.execPath, [path.join(SKILL, "scripts", "install-canvas.mjs"), "--target", root, ...flags], { encoding: "utf8", cwd: root });

needsProject("an upgrade that will fail the declaration lists every failure as a warning and installs", () => {
  const root = target(BAD, { installedRules: "lenient" });
  const out = install(root);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.match(out.stdout, /Warning: the new version's declaration checks fail 2 thing\(s\) in this project's declaration that the installed version accepts/);
  assert.match(out.stdout, /planner\n\s+- flow "f": edge a → ghost names "ghost", which is no screen on this canvas/);
  assert.match(out.stdout, /edge b → nobody names "nobody"/);
  assert.match(out.stdout, /Installing anyway/);
  assert.ok(existsSync(path.join(root, "design-canvas", "core", "types.ts")), "the kit the app compiles is written");
  assert.ok(!existsSync(path.join(root, "design-canvas", "core", "variants.ts")), "and nothing else of the core");
  assert.ok(!existsSync(path.join(root, "design-canvas", "preflight-rules.mjs")), "the older rules it compared against are moved out");
});

needsProject("what the installed version already fails is listed and does not block, because the upgrade did not cause it", () => {
  const root = target(BAD, { installedRules: "same" });
  const out = install(root);
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stdout, /2 thing\(s\) in the declaration already fail the installed version's checks, so this upgrade did not cause them/);
  /* Never followed by a line that says every canvas passes. */
  assert.doesNotMatch(out.stdout, /pass the new version's rules/);
  assert.match(out.stdout, /declaration checks: the new version's rules add nothing to the list above/);
  assert.ok(existsSync(path.join(root, "design-canvas", "rounds", "older-install", "design-canvas", "preflight-rules.mjs.kept")), "the installed rules are kept where the move puts them, compiled by nothing");
  assert.ok(!existsSync(path.join(root, "design-canvas", "core", "variants.ts")));
});

needsProject("with no installed rules to compare against, everything the new ones fail counts as new", () => {
  const root = target(BAD);
  const out = install(root);
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stdout, /Warning[^\n]*fail[\s\S]*ghost/);
});

needsProject("a variants screen the new core cannot expand is one of the things an upgrade warns about", () => {
  const root = target(GOOD.replace('{ id: "b", label: "B", note: "B", route: "/b", kind: "K" }', '{ id: "b", label: "B", note: "B", route: "/b", kind: "K", variants: ["only"] }'), { installedRules: "lenient" });
  const out = install(root);
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stdout, /planner\n\s+- 1 screen\(s\) declare variants that cannot expand: screen "b"/);
});

needsProject("a declaration that passes installs without a question, and the receipt says so; a fresh project has nothing to check", () => {
  const passing = install(target(GOOD, { installedRules: "same" }));
  assert.equal(passing.status, 0, passing.stderr);
  assert.match(passing.stdout, /declaration checks: 1 canvas\(es\) pass the new version's rules/);
  const fresh = target(null);
  const out = install(fresh);
  assert.equal(out.status, 0, out.stderr);
  assert.doesNotMatch(out.stdout, /declaration checks/);
  assert.ok(!existsSync(path.join(fresh, "design-canvas", "live-pass.mjs")), "no tool is copied into the project");
});

needsProject("no agent file is written or printed, an old local block goes from the project's own one, and a retired tool goes", () => {
  /* No agent file: none is created, nothing is printed for one, and check-install says nothing about agent lines. */
  const fresh = target(null);
  mkdirSync(path.join(fresh, "design-canvas", "core", "__tests__"), { recursive: true });
  writeFileSync(path.join(fresh, "design-canvas", "system-knowledge.mjs"), "// retired\n");
  writeFileSync(path.join(fresh, "design-canvas", "adopt.mjs"), "// retired\n");
  writeFileSync(path.join(fresh, "design-canvas", "core", "__tests__", "old.test.ts"), "// shipped once\n");
  const out = install(fresh);
  assert.equal(out.status, 0);
  assert.ok(!existsSync(path.join(fresh, "CLAUDE.md")) && !existsSync(path.join(fresh, "AGENTS.md")), "no agent file is created");
  assert.doesNotMatch(out.stdout, /Agent lines|design-canvas:agents/, "and none is printed");
  assert.ok(!existsSync(path.join(SKILL, "stubs", "agents-block.md")), "the block is retired from the skill");
  const checked = spawnSync(process.execPath, [path.join(SKILL, "scripts", "check-install.mjs"), "--target", fresh], { encoding: "utf8" });
  assert.doesNotMatch(checked.stdout, /CLAUDE\.md|AGENTS\.md|lines for agents/);
  assert.ok(!existsSync(path.join(fresh, "design-canvas", "system-knowledge.mjs")), "a tool the skill no longer ships moves out");
  assert.ok(!existsSync(path.join(fresh, "design-canvas", "adopt.mjs")), "the hand-run first-delivery step included");
  assert.ok(!existsSync(path.join(fresh, "design-canvas", "core", "__tests__")), "and so is a copy of the core's own tests");
  assert.ok(existsSync(path.join(fresh, "design-canvas", "rounds", "older-install", "design-canvas", "adopt.mjs.kept")), "each kept first, compiled by nothing");
  /* The project's own AGENTS.md with an older install's local block after its own words: the block goes, the words stay. */
  const own = target(null);
  const words = "# Our rules\n\nUse tabs.\n";
  writeFileSync(path.join(own, "AGENTS.md"), `${words}<!-- design-canvas:local begin -->\n\n<!-- design-canvas:agents. old -->\n1. old\n<!-- /design-canvas:agents -->\n<!-- design-canvas:local end -->\n`);
  install(own);
  assert.equal(readFileSync(path.join(own, "AGENTS.md"), "utf8"), words, "the project's own lines, byte for byte");
  install(own);
  assert.equal(readFileSync(path.join(own, "AGENTS.md"), "utf8"), words, "a second install changes nothing");
  assert.ok(!existsSync(path.join(own, "CLAUDE.md")), "no second agent file");
});

test("every module a tool imports is a file in tool/, where every tool runs from", () => {
  const missing = [];
  for (const file of readdirSync(TOOL)) {
    if (!file.endsWith(".mjs")) continue;
    for (const match of readFileSync(path.join(TOOL, file), "utf8").matchAll(/^\s*(?:import|export)\s[^"']*["']\.\/([\w.-]+\.mjs)["']/gm))
      if (!existsSync(path.join(TOOL, match[1]))) missing.push(`${file} imports ${match[1]}`);
  }
  assert.deepEqual(missing, []);
  assert.ok(execFileSync("node", ["--check", path.join(SKILL, "scripts", "install-canvas.mjs")]) !== null);
});

needsProject("the shipped starter declaration passes the version's own checks: the install's declaration checks and the preflight", () => {
  const root = target(readFileSync(path.join(SKILL, "stubs", "project-flows.starter.ts"), "utf8"), { installedRules: "lenient" });
  const out = install(root);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.match(out.stdout, /declaration checks: 1 canvas\(es\) pass the new version's rules/);
  /* The pages the starter names exist in this project; a missing one is named by the preflight. */
  for (const page of ["app/page.tsx", "app/second/page.tsx"]) {
    mkdirSync(path.dirname(path.join(root, page)), { recursive: true });
    writeFileSync(path.join(root, page), "export default function Page() { return null; }\n");
  }
  const preflight = spawnSync(process.execPath, [path.join(TOOL, "preflight.mjs"), "--canvas", "main", "--project", root], { cwd: root, encoding: "utf8" });
  assert.match(preflight.stdout, /PREFLIGHT PASS\s*$/, preflight.stdout + preflight.stderr);
  rmSync(path.join(root, "app", "second", "page.tsx"));
  const missing = spawnSync(process.execPath, [path.join(TOOL, "preflight.mjs"), "--canvas", "main", "--project", root], { cwd: root, encoding: "utf8" });
  assert.match(missing.stdout, /names the file app\/second\/page\.tsx and there is no such file/, missing.stdout + missing.stderr);
  assert.match(missing.stdout, /PREFLIGHT FAIL/);
  /* And it is still recognized as the starter, so check-install says to replace it. */
  const checked = spawnSync(process.execPath, [path.join(SKILL, "scripts", "check-install.mjs"), "--target", root], { cwd: root, encoding: "utf8" });
  assert.match(checked.stdout, /project\/flows\.ts is still the starter/);
});
