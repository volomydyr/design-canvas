#!/usr/bin/env node
/**
 * design-canvas — the boundary check. Run it before capturing anything.
 *
 *   node <skill>/scripts/check-install.mjs [--target <repo root>] [--working]
 *
 * `check-canvas.mjs` proves the canvas works. This proves the project is in the shape the canvas runs in: the canvas lives in the
 * skill and the project holds only its data. Six claims:
 *
 *   1. No copy of the canvas is in the project (`copiesIn` in in-project.mjs): no tools, no core beyond the kit the app compiles, no
 *      share page, no tool README, no canvas pages or routes in the app beyond the Design System specimen page. The kit
 *      (design-canvas/core/types.ts, system.ts, system-specimen.tsx) is byte for byte the skill's and imports nothing else.
 *   2. design-canvas/project/ holds only the adapter files. Anything else there is core work in the wrong place, or a screen being
 *      reimplemented instead of viewed.
 *   3. The pieces the app compiles are where they must be, and only once they are needed: the state pin in the root layout once a
 *      screen declares a state, the specimen page once project/system.tsx declares a set, and the capture build's folder line in a
 *      Next config. Every canvas file a canvas line in an app file imports is there (`canvas-imports.mjs`).
 *   4. Git: the reviewer's comments, the saved session and the canvas's build folder (design-canvas/.build/, the iPhone app's
 *      copied data) are ignored and untracked (asked of git, which answers for any source: a .gitignore, the
 *      repository's exclude list or a global file). A local canvas (the default, `canvasMode`) is kept out of git whole; a shared one
 *      is not ignored through a .gitignore where a teammate needs it (`SHARED` in ignore-rules.mjs). The overlay is in place
 *      (`overlayProblems` in tool/overlay.mjs): its filter and hooks calling the skill's overlay, every file with canvas lines under
 *      the filter, no canvas line unmarked in what would be committed (the commits not pushed yet are a note: the push guard
 *      refuses them at the push). And for a local canvas, `git status` shows nothing of the canvas.
 *   5. The canvas's Claude Code hook entries are in .claude/settings.local.json and run the skill's own `tool/hook.mjs`, which exists,
 *      and git ignores that file.
 *   6. The skill's own packages (esbuild, Playwright) are installed in the skill at the versions its package.json names.
 *
 * A failure here is a build error, not a note. With `--working` (what snap.mjs and explore-round.mjs run), what git would take on a
 * commit, other than the reviewer's comments and the saved session, is a note: a round commits nothing, and the overlay's hooks and
 * the push guard keep canvas lines in app files out of a commit and a push.
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { unreadableChecks } from "../tool/design-skill-guard.mjs";
import { nativeApp } from "../tool/project-root.mjs";
import { strayProjectFiles } from "../tool/snap-preflight.mjs";
import { inCanvas, overlayProblems } from "../tool/overlay.mjs";
import { appNeeds, copiesIn, installPlanOf, KIT, kitProblems, planAppFiles, planFileProblems, readmePlan } from "./in-project.mjs";
import { appDir, askGit, canvasMode, canvasWideGlobs, localProblems, NO_GIT_YET, secretProblems, sharingProblems, trackedCanvas, trackedLine } from "./ignore-rules.mjs";
import { browserReady, buildDirAdvice, buildDirInExport, CANVAS_TYPES, hookFileOf, isCanvasHook, KEPT_NAMES_LINE, KEPT_NAMES_SET, LOCAL_MARK, localLineProblems, MIN_NODE, nextMajor, nodeIsEnough, OLDER_COPIES, runsCanvasHook, skillBrowserCommand, skillDepsCommand, skillDepsOff } from "./seams.mjs";

const SKILL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function argOf(name) {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] : undefined;
}
const target = path.resolve(argOf("target") ?? process.cwd());
const CANVAS = path.join(target, "design-canvas");

const failures = [];
const notes = [];

/** Does this checkout's .claude/settings.local.json run the canvas's hook (the skill's tool/hook.mjs) for this event and tool? */
function hasHookEntry(event, tool) {
  let hooks = {};
  try {
    hooks = JSON.parse(readFileSync(path.join(target, ".claude", "settings.local.json"), "utf8").replace(/^\uFEFF/, ""))?.hooks ?? {};
  } catch {
    return false;
  }
  const covers = (matcher) => {
    if (matcher === undefined || matcher === "" || matcher === "*") return true;
    try {
      return new RegExp(`^(?:${matcher})$`).test(tool);
    } catch {
      return false;
    }
  };
  return (Array.isArray(hooks?.[event]) ? hooks[event] : []).some(
    (entry) => covers(entry?.matcher) && Array.isArray(entry?.hooks) && entry.hooks.some((hook) => runsCanvasHook(hook?.command)),
  );
}

if (!existsSync(CANVAS)) {
  console.error(`No design-canvas/ in ${target}. Run install-canvas.mjs first.`);
  process.exit(1);
}

/* The platform adapter's install plan, when it gives one (`installPlanOf` in in-project.mjs): its kit, files and lines are checked
   below in place of the Next pieces. With none, the check is today's. */
/* What the app needs from the canvas, read once: it dumps the declaration, which takes a moment per canvas. */
const appNeedsNow = appNeeds(target, SKILL);
const planned = await installPlanOf(target, SKILL, { needs: appNeedsNow });
const plan = planned.plan;
if (planned.problems.length > 0) failures.push(`the ${planned.label} support's install plan is not valid: ${planned.problems.join("; ")}`);

/* ------------------------------------------------- 1. no copy of the canvas, and the kit is current */

{
  /* The plan's kit is the project's own: a core file it names (a phone app's native specimen) is no older copy. */
  const copies = copiesIn(target, { kit: plan?.kit ?? undefined });
  if (copies.length > 0)
    failures.push(
      `an older install's copies of the canvas are still in the project (${copies.slice(0, 4).join(", ")}${copies.length > 4 ? `, and ${copies.length - 4} more` : ""}). ` +
        `The canvas runs from the skill: run install-canvas.mjs, which moves them out to ${OLDER_COPIES}/ and leaves the data as it is`,
    );
  const readme = readmePlan(target);
  if (readme.action !== "none")
    failures.push(`design-canvas/README.md holds the tool's own text from an older install: run install-canvas.mjs, which moves it out and keeps this project's half`);
}
failures.push(...kitProblems(target, SKILL, { kit: plan?.kit ?? undefined }));

/* The kit imports nothing beyond itself, React and Next: the app compiles it, and one import of another core file breaks the app's build. */
const ALLOWED = [/^\.\/(?:types|system)$/, /^react$/, /^react\//, /^react-dom$/, /^react-dom\//, /^next\//];
for (const file of KIT) {
  const at = path.join(CANVAS, "core", file);
  if (!existsSync(at)) continue;
  for (const match of readFileSync(at, "utf8").matchAll(/^\s*(?:import|export)[^"';]*?from\s*["']([^"']+)["']/gm))
    if (!ALLOWED.some((allowed) => allowed.test(match[1]))) failures.push(`design-canvas/core/${file} imports "${match[1]}", and the app's copy of the core may import only itself, React and Next`);
}

/* A Tailwind content glob over all of design-canvas/ makes every file a capture writes rebuild the app and blank the frame being
   photographed. Only the option files carry classes, so `./design-canvas/project/**` is enough. */
for (const { file, glob } of canvasWideGlobs(target))
  failures.push(
    `${file} lists "${glob}", which makes the app's dev server rebuild on every picture and record a capture writes under ` +
      `design-canvas/, and blanks the frames it photographs: write "./design-canvas/project/**/*.{ts,tsx}" in its place, the option ` +
      `files the canvas draws with the app's classes`,
  );

/* ------------------------------------------------------ 2. the adapter is the project's files only */

/* The adapter's files (`ADAPTER_FILES` in tool/snap-preflight.mjs): system.tsx, the design system's component sets, the project's
   own like the declaration; canvas-slot.tsx, what an exploration option is drawn inside the real screen with (the map's slot). */
/* The files an install plan keeps in project/ (a platform's own states file, for one) are adapter files too. */
const PLANNED = (plan?.files ?? []).map((file) => /^design-canvas\/project\/([^/]+)/.exec(file.path)?.[1]).filter(Boolean);
const projectDir = path.join(CANVAS, "project");
if (!existsSync(path.join(projectDir, "flows.ts")))
  failures.push("project/flows.ts is missing, and it is the only place screens are named");
else if (
  !/export const CANVASES\b/.test(
    readFileSync(path.join(projectDir, "flows.ts"), "utf8"),
  )
)
  /* The canvas's server and every tool read the registry by name. An older declaration lacks it; the fix is to keep the declaration
     and add `export const CANVASES = { <slug>: CANVAS }`. */
  failures.push(
    "project/flows.ts must `export const CANVASES`: the canvas's server and every tool read the canvases by that name",
  );
/* A large declaration may keep a canvas in its own file under project/canvases/; flows.ts is still the one place a canvas is
   named. project/explore/ holds the question maps and their option files (explore-map.mjs, snap.mjs --explore).
   project/system-later.txt is the Design System's hold marker (system-generate.mjs --later), project/cleanup-kept.json
   the Cleanup items kept as they are (components.mjs audit --keep), project/parity-exceptions.json the parity check's
   signed entries (parity.mjs --remove and --mode simple), project/system-scope.json the Design System's chosen scope, and
   project/samples.json what each part of a Design System built from the code is drawn with (code-system.mjs).
   Each other file is refused with where it belongs (`strayProjectFiles`, which a run's start checks read too). */
failures.push(...strayProjectFiles(projectDir, PLANNED));
const flows = existsSync(path.join(projectDir, "flows.ts"))
  ? readFileSync(path.join(projectDir, "flows.ts"), "utf8")
  : "";
if (flows.includes("REPLACE ME") || flows.includes('id: "example"'))
  failures.push(
    'project/flows.ts is still the starter: no canvas is declared yet. Run snap (SKILL.md, "One command"), which declares each canvas from the running app; the hook refuses a canvas file written by hand.',
  );

/* --------------------------------------------------------------- 3. the pieces the app compiles */

const APP = appDir(target);
{
  const needs = { ...appNeedsNow };
  /* A phone app takes no web page of the canvas: no state pin, no specimen page. Only a React Native one has a place for exploration
     options (an Expo Router screen); an adapter's plan answers for every piece it places, checked below. */
  const native = nativeApp(target);
  if (native) Object.assign(needs, { pin: false, specimen: false });
  if (native && native.platform !== "react-native") needs.explore = false;
  if (plan) Object.assign(needs, { pin: false, specimen: false, explore: false });
  const layout = APP === null ? undefined : ["tsx", "jsx", "js", "ts"].map((ext) => path.join(target, APP, `layout.${ext}`)).find((file) => existsSync(file));
  if (needs.pin && !(layout && /\bCanvasStatePin\b/.test(readFileSync(layout, "utf8"))))
    failures.push(`a screen declares a state, and ${layout ? path.relative(target, layout) : `${APP}/layout`} does not render the state pin, so every pinned frame shows the default: run install-canvas.mjs`);
  if (needs.pin && !existsSync(path.join(CANVAS, "project", "canvas-state-pin.tsx")))
    failures.push("a screen declares a state, and design-canvas/project/canvas-state-pin.tsx is missing: run install-canvas.mjs");
  const specimen = `${APP}/design-canvas/system/[set]/page.tsx`;
  if (needs.specimen && !existsSync(path.join(target, specimen)))
    failures.push(`project/system.tsx declares a set, and ${specimen} is missing, so system-capture.mjs has nothing to photograph: run install-canvas.mjs`);
  const optionPage = native ? `${APP}/design-canvas/explore/[slug]/[question]/[option].tsx` : `${APP}/design-canvas/explore/[slug]/[question]/[option]/page.tsx`;
  if (needs.explore && !existsSync(path.join(target, optionPage)))
    failures.push(`a question map exists, and ${optionPage} is missing, so no exploration option can render: run install-canvas.mjs`);
}
/* A canvas line in an app file that imports a canvas file which is not there: the app fails to compile that file, and with it every
   page that uses it (`canvasImportPlan` in canvas-imports.mjs, which the installer writes back from). */
{
  const { canvasImportPlan, restorableImportLine, unknownImportLine } = await import("./canvas-imports.mjs");
  const { restore, unknown } = await canvasImportPlan(target, SKILL, { plan });
  failures.push(...restore.map(restorableImportLine), ...unknown.map(unknownImportLine));
}

/* The plan's files and links, and its lines in the team's files: each one missing is a failure, and a canvas line that lost its mark
   is what a commit would carry (`gitRisk`, below). */
const planUnmarked = [];
if (plan) {
  failures.push(...planFileProblems(target, plan));
  const lines = localLineProblems(target, plan.localLines);
  failures.push(...lines.missing);
  planUnmarked.push(...lines.unmarked);
}

/**
 * The canvas's lines in the next config and tsconfig.json, every missing one named in the same run (only for Next projects):
 *   - The capture's build folder. `capture-run.mjs` captures against a production build (`next dev` compiles each route inside the
 *     capture's load budget, which makes runs unreliable) and sets `CANVAS_BUILD_DIR` so that build lands apart. A next config that
 *     does not read the variable lets the build overwrite `.next` and stop the running dev server, with no other symptom.
 *   - On Next 13 and 14, the kept names line (`KEPT_NAMES_LINE` in seams.mjs): without it the canvas's build renames every
 *     component, and a capture cannot tell which part drew what. `swcMinify: false` keeps names for every build and needs none.
 *     Under `--working` it is a note: the frames are still photographed, only the parts in them go unnamed.
 *   - The type folders the capture build adds to `include` (`CANVAS_TYPES`): without them the build rewrites the team's tsconfig.json,
 *     which a commit would carry, so it is checked like the other git notes.
 */
const nextConfigs = [
  "next.config.mjs",
  "next.config.js",
  "next.config.ts",
  "next.config.cjs",
].map((name) => path.join(target, name));
const nextConfig = nextConfigs.find((file) => existsSync(file));
const keptNames = [];
if (nextConfig) {
  const config = readFileSync(nextConfig, "utf8");
  if (!config.includes("CANVAS_BUILD_DIR"))
    failures.push(
      `${path.basename(nextConfig)} does not read CANVAS_BUILD_DIR: add ${buildDirAdvice(config)}, or capture-run.mjs will build over .next and ` +
        `stop the dev server mid-review`,
    );
  /* The line in another object than the exported config does nothing, and the capture build then overwrites .next. */
  else if (buildDirInExport(config) === false)
    failures.push(
      `${path.basename(nextConfig)} sets distDir from CANVAS_BUILD_DIR outside the config object it exports, so the setting does nothing ` +
        `and capture-run.mjs will build over .next: move the line into the exported config`,
    );
  /* Kept apart until `--working` is read below: for a round it is a note, since the frames are still photographed. */
  const major = nextMajor(target);
  if (major > 0 && major < 15 && !KEPT_NAMES_SET.test(config))
    keptNames.push(
      `${path.basename(nextConfig)} does not keep component names in the canvas's own build: add ` +
        `\`${KEPT_NAMES_LINE.replace(` // ${LOCAL_MARK}`, "")}\` inside the exported config (when it sets swcMinify already, make it false ` +
        `while CANVAS_BUILD_DIR is set), or a capture of the build cannot tell which part drew what`,
    );
}

/* Git is asked whether it ignores each path, through whichever source (`git check-ignore`, see ignore-rules.mjs), so an exclude
   list or a global file counts. Outside a git repository nothing can be committed yet, and the installer writes no ignore lines. */
const asked = askGit(target);
const mode = canvasMode(target);
/**
 * `--working`, for a round: only what stops the canvas from working fails. What git would take on a commit (tracked or unignored
 * canvas files, unmarked lines in app files) is a note, since a round commits nothing. The overlay's hooks and the push guard
 * cover canvas lines in app files only, never files inside the canvas folders, so the reviewer's comments and the saved session
 * stay failures whenever git tracks them (below).
 */
const working = process.argv.includes("--working");
(working ? notes : failures).push(...keptNames);
/* The notes a commit would carry, kept apart so the last line speaks of git only when one of them is there. */
const commitNotes = [];
const gitRisk = (line) => {
  if (working) commitNotes.push(line);
  (working ? notes : failures).push(line);
};
/* The capture build's type folders in tsconfig.json, which the build writes into the team's file itself when they are missing. */
if (nextConfig || nextMajor(target) > 0) {
  const tsconfig = path.join(target, "tsconfig.json");
  const text = existsSync(tsconfig) ? readFileSync(tsconfig, "utf8") : null;
  const missing = text === null ? [] : CANVAS_TYPES.filter((one) => !text.includes(`"${one}"`));
  if (missing.length > 0)
    gitRisk(
      `tsconfig.json does not list ${missing.map((one) => `"${one}"`).join(" and ")} in include, so the capture build adds ${missing.length > 1 ? "them" : "it"} ` +
        `and changes the team's file: run install-canvas.mjs, or add each on a line of its own ending in // ${LOCAL_MARK}`,
    );
}
/* What must never be committed: the reviewer's comments, the saved session (live tokens) and the canvas's build folder (the
   iPhone app's copied data, sign-in included), whether git would take them as unignored or as tracked files (`secretProblems`). */
if (asked.git) {
  failures.push(...secretProblems(asked, trackedCanvas(target)));
  for (const line of planUnmarked) gitRisk(line);
  /* The plan's files in the app outside the canvas folder stay on this machine in every mode, as the installer lists them. */
  for (const file of planAppFiles(plan))
    if (spawnSync("git", ["-C", target, "check-ignore", "-q", "--no-index", "--", file], { encoding: "utf8" }).status !== 0)
      gitRisk(`git does not ignore ${file}, a canvas file in the app, so a commit could carry it: run install-canvas.mjs, which lists it in the repository's exclude list`);
  if (mode.mode === "local") {
    /* A local canvas: git takes none of it. Tracked files are carried by every commit whatever the exclude list says. */
    const tracked = trackedCanvas(target);
    if (tracked.length > 0) gitRisk(trackedLine(target, tracked));
    else for (const line of localProblems(asked)) gitRisk(line);
  } else {
    /* A shared canvas: what a teammate needs is not ignored, so the canvas a clone opens is the one this checkout sees. */
    const sharing = sharingProblems(asked);
    failures.push(...sharing.failures);
    notes.push(...sharing.notes);
  }
  /* The overlay, asked from inside the project: its filter, its hooks, and nothing unmarked on its way to a commit or a push. */
  const here = process.cwd();
  process.chdir(target);
  const overlay = overlayProblems({ local: mode.mode === "local" });
  process.chdir(here);
  for (const line of overlay.failures) ((overlay.carried ?? []).includes(line) ? gitRisk : (one) => failures.push(one))(line);
  notes.push(...overlay.notes);
  /* The overlay's notes are all about what a commit or a push would carry. */
  commitNotes.push(...overlay.notes);
  /* Where git hooks could not be written, the canvas's Claude Code hook is the only push guard: its entries must be there. */
  if (overlay.agentGuard)
    for (const [event, tool] of [["PreToolUse", "Bash"], ["PostToolUse", "Bash"]])
      if (!hasHookEntry(event, tool))
        failures.push(
          `this project's git hooks live in its own folder, so only the canvas's Claude Code hook keeps canvas lines out of a push, and ` +
            `.claude/settings.local.json has no ${event} entry for the canvas's hook (tool/hook.mjs) that covers ${tool}: run install-canvas.mjs`,
        );
  /* The git hooks and the filter run the overlay through one runner, which must call this skill's overlay, not a copy. */
  {
    const common = spawnSync("git", ["-C", target, "rev-parse", "--git-common-dir"], { encoding: "utf8" }).stdout.trim();
    const runner = common ? path.join(path.resolve(target, common), "design-canvas", "run") : null;
    const named = runner && existsSync(runner) ? /^T='((?:[^']|'\\'')*)'$/m.exec(readFileSync(runner, "utf8"))?.[1]?.replace(/'\\''/g, "'") : null;
    const ours = path.join(SKILL, "tool", "overlay.mjs");
    if (named && existsSync(named) && path.resolve(named) !== path.resolve(ours))
      failures.push(`the overlay's runner calls ${named}, an older install's copy, not the skill's overlay (${ours}): run install-canvas.mjs`);
  }
  /* A local canvas leaves nothing in git status: its folders are excluded, its lines in app files are filtered by the overlay. */
  if (mode.mode === "local") {
    const status = spawnSync("git", ["-C", target, "-c", "core.quotePath=false", "status", "--porcelain", "--untracked-files=all", "-z"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
    const prefix = asked.prefix ?? "";
    const canvasLines = (status.stdout ?? "")
      .split("\0")
      .filter(Boolean)
      .map((entry) => entry.slice(3))
      .map((file) => (prefix && file.startsWith(prefix) ? file.slice(prefix.length) : file))
      .filter((file) => file === "design-canvas" || inCanvas(file) || file.startsWith("design-canvas/") || file.startsWith(".next-canvas") || file === ".claude/settings.local.json");
    if (canvasLines.length > 0)
      gitRisk(`git status shows the canvas's files (${canvasLines.slice(0, 4).join(", ")}${canvasLines.length > 4 ? ", ..." : ""}), and a local canvas shows nothing there: run install-canvas.mjs`);
  }
} else notes.push(NO_GIT_YET.replace(/^Canvas: this folder/, "this folder").replace("run this installer again", "run install-canvas.mjs again"));

/* The two seams a script cannot see from outside: whether /design-canvas escapes the app shell, and
   whether the state pin is mounted. check-canvas.mjs asserts the first from the DOM; the second shows up
   as a frame that renders the default while claiming a state. */
if (!flows.includes("state:"))
  notes.push(
    "no screen declares a state, so there is nothing to pin and project/states.ts can be deleted",
  );
/* A test run in the app must never see a pin: the starter's canvasPinsAllowed() says no under a test runner. */
{
  const states = path.join(projectDir, "states.ts");
  const text = existsSync(states) ? readFileSync(states, "utf8") : "";
  if (/function canvasPinsAllowed\b/.test(text) && !/VITEST|JEST_WORKER_ID/.test(text))
    notes.push(
      'project/states.ts lets pins through under a test runner: start canvasPinsAllowed() with `if (process.env.NODE_ENV === "test" || ' +
        'process.env.VITEST || process.env.JEST_WORKER_ID) return false;` as the shipped starter does',
    );
}

/* The hook's design-skill check reads each agent's own record; when it could not, nothing held those designs to the skill. */
{
  const missed = unreadableChecks(CANVAS);
  if (missed.length > 0)
    notes.push(
      `the hook could not check that the designs were made with the design skill in ${missed.length} session(s) (the last on ${missed.at(-1).at}): ` +
        "this Claude Code version keeps an agent's own record where the check does not look, so that check is not running here",
    );
}

/* ------------------------------------------------------------- 6. the skill's own packages, and the settings */

{
  const off = skillDepsOff(SKILL);
  if (off.length > 0) failures.push(`the skill's own packages are not in place (${off.join(", ")}), and every capture and every tool that reads the screen list needs them: run ${skillDepsCommand(SKILL)}`);
  const node = nodeIsEnough();
  if (!node.ok) failures.push(`the canvas's tools need Node ${MIN_NODE} or newer, and this is Node ${node.have}`);
  if (off.length === 0 && !browserReady(SKILL, "shell"))
    failures.push(`the capture's headless browser is not installed, so no capture can run: run ${skillBrowserCommand(SKILL)}`);
  if (off.length === 0 && (await import("../tool/page-engine.mjs").then((m) => m.pageEngine(target, m.settingsFileOf(target)))) === "webkit" && !browserReady(SKILL, "webkit"))
    failures.push(`Safari's engine is not installed, and this Tauri app's pages are captured in it: run ${skillBrowserCommand(SKILL, "webkit")}`);
  if (!existsSync(path.join(CANVAS, "settings.json")))
    notes.push(
      "no design-canvas/settings.json: every tool (round, preflight, capture, check-canvas, drain) reads the app's " +
        'address, the saved session and the browser from it, once, and none guesses a port. Write it: { "appUrl": "http://localhost:<this project\'s dev port>", ' +
        '"storageState": "design-canvas/auth-state.json", "locales": ["messages/en.json"] }',
    );
}

/* ------------------------------------------------------------- 5. the canvas's Claude Code hook */

/**
 * The canvas's local hook entries, which every install writes: before and after a tool, each running the skill's `tool/hook.mjs` by a
 * path that exists, in this checkout's `.claude/settings.local.json` (a new git worktree does not have it), which git must ignore so
 * they are never committed. An older install's entry that runs a copy (`design-canvas/hook.mjs`) is named.
 */
{
  const local = ".claude/settings.local.json";
  let hooks = {};
  try {
    hooks = JSON.parse(readFileSync(path.join(target, local), "utf8").replace(/^\uFEFF/, ""))?.hooks ?? {};
  } catch {
    hooks = {};
  }
  for (const event of ["PreToolUse", "PostToolUse"]) {
    const list = hooks?.[event];
    if (!(Array.isArray(list) && list.some((entry) => Array.isArray(entry?.hooks) && entry.hooks.some((hook) => runsCanvasHook(hook?.command)))))
      failures.push(`${local} has no ${event} entry for the canvas's hook (tool/hook.mjs): run install-canvas.mjs in this checkout (a new worktree needs it too)`);
  }
  const commands = [];
  for (const list of Object.values(hooks ?? {})) for (const entry of Array.isArray(list) ? list : []) for (const hook of entry?.hooks ?? []) if (typeof hook?.command === "string") commands.push(hook.command);
  /* An entry that names the skill's hook by a path that is gone (the skill moved) runs nothing. */
  for (const file of new Set(commands.map(hookFileOf).filter(Boolean)))
    if (!existsSync(file)) failures.push(`${local} runs the canvas's hook at ${file}, which is gone, so no hook runs: run install-canvas.mjs again from the skill where it is now`);
  if (commands.some((command) => isCanvasHook(command) && !hookFileOf(command)))
    failures.push(`${local} has an older install's hook entry, which runs a copy inside the project: run install-canvas.mjs, which replaces it with the skill's`);
  const gitRun = (...args) => spawnSync("git", ["-C", target, ...args], { encoding: "utf8" });
  const inGit = gitRun("rev-parse", "--is-inside-work-tree");
  if (inGit.status === 0 && inGit.stdout.trim() === "true" && gitRun("check-ignore", "-q", local).status !== 0)
    failures.push(`git does not ignore ${local}, so the hook entries could be committed: run install-canvas.mjs, which adds it to this checkout's exclude list`);
}

/* --------------------------------------------------------------------------- report */

if (notes.length > 0) {
  console.log("notes:");
  for (const note of notes) console.log(`  - ${note}`);
  console.log("");
}
if (failures.length > 0) {
  console.log(`${failures.length} FAILURE(S):`);
  for (const failure of failures) console.log(`  - ${failure}`);
  process.exit(1);
}
console.log(
  `the canvas runs from the skill: no copy of it is in the project, the ${KIT.length} core files the app compiles are current, ` +
    `every piece the app needs is in place` +
    (mode.mode !== "local"
      ? ""
      : commitNotes.length
        ? ` (the git notes above are what a commit would carry: fix them before one)`
        : ", and git status shows nothing of the canvas"),
);
