/**
 * design-canvas: what the canvas keeps in a project, and how an older install's copies move out. The installer and `check-install.mjs`
 * both read it, so the two cannot disagree about what belongs there.
 *
 * The canvas runs from the skill: its viewer, its server and every tool. A project's `design-canvas/` folder holds the project's data
 * (the screen list in project/, settings.json, the pictures in shots/, the reviews in comments/, evidence/, review/, rounds/) and one
 * small kit the app itself compiles:
 *
 *   design-canvas/core/types.ts, system.ts, system-specimen.tsx   the three self-contained core files the app's own build reads: the
 *                         screen list's types and the state parameter (project/ imports them from `../core/`), and the Design
 *                         System specimen page, which renders the project's components and so lives in the app. Byte for byte the
 *                         skill's, rewritten by every install. The canvas never reads them: its server and the screen-list loader use
 *                         the skill's own core.
 *
 * An older install copied the whole core, every tool, the share page and the canvas pages and routes into the project. The same install
 * moves them out (`moveOut`), each one kept first under `design-canvas/rounds/older-install/`, and leaves the data as it is.
 *
 * DELETE WITH: the design-canvas/ folder's installer.
 */
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, readlinkSync, renameSync, rmdirSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { appDir, canvasOnlyRootApp } from "./ignore-rules.mjs";
import { OLDER_COPIES } from "./seams.mjs";
import { nativeApp } from "../tool/project-root.mjs";

/** The core files the app compiles, and nothing else of the core: their imports stay inside this list (a test proves it). */
export const KIT = ["types.ts", "system.ts", "system-specimen.tsx"];
/**
 * The kit of this project: `kit` when an adapter's install plan names one, else the platform's. A phone app (React Native, iPhone,
 * Android, Flutter) compiles no web page of the canvas: the Design System specimen imports Next and would fail its type check, while
 * the declaration's types stay, since project/ is TypeScript on every platform.
 */
export const kitOf = (target, { kit } = {}) => kit ?? (nativeApp(target) ? KIT.filter((name) => name !== "system-specimen.tsx") : KIT);

/** The names in `design-canvas/` that hold the project's data, never moved. */
const DATA = new Set(["project", "shots", "comments", "evidence", "review", "rounds", "settings.json", "auth-state.json", "core", "README.md"]);
/** The names in `design-canvas/` an older install copied there besides its tools (`*.mjs`). */
const COPIED_NAMES = new Set(["canvas-page.tsx", "canvas.css", "package.json", "package-lock.json", "node_modules", "tool", ".checksums.json"]);
/** The marker above the project's own half of an older install's README. */
const README_MARKER = "<!-- design-canvas:project";

const rel = (target, file) => path.relative(target, file).split(path.sep).join("/");
const exists = (file) => {
  try {
    lstatSync(file);
    return true;
  } catch {
    return false;
  }
};
const names = (dir) => (existsSync(dir) && statSync(dir).isDirectory() ? readdirSync(dir).sort() : []);
const mentionsCanvas = (file) => {
  try {
    return !statSync(file).isFile() || readFileSync(file, "utf8").includes("design-canvas");
  } catch {
    return false;
  }
};

/**
 * Write the kit (`KIT`) from the skill's core into the project's `design-canvas/core/`. Returns the files written (changed ones only).
 * `keepOld`: while an older install moves out, a kit file that differs is kept under rounds/older-install/ before it is replaced.
 */
export function writeKit(target, skill, { keepOld = false, kit } = {}) {
  const written = [];
  for (const name of kitOf(target, { kit })) {
    const from = path.join(skill, "core", name);
    const to = path.join(target, "design-canvas", "core", name);
    const want = readFileSync(from);
    if (existsSync(to) && readFileSync(to).equals(want)) continue;
    if (keepOld && existsSync(to)) {
      const kept = keepPlace(target, rel(target, to));
      mkdirSync(path.dirname(kept), { recursive: true });
      copyFileSync(to, kept);
    }
    mkdirSync(path.dirname(to), { recursive: true });
    writeFileSync(to, want);
    written.push(rel(target, to));
  }
  return written;
}

/** One line per way the kit is not what the skill ships: a file missing or different. `kit` as in `kitOf`. */
export function kitProblems(target, skill, { kit } = {}) {
  const problems = [];
  for (const name of kitOf(target, { kit })) {
    const at = path.join(target, "design-canvas", "core", name);
    if (!existsSync(at)) problems.push(`design-canvas/core/${name} is missing, and the app compiles it: run install-canvas.mjs`);
    else if (!readFileSync(at).equals(readFileSync(path.join(skill, "core", name))))
      problems.push(
        `design-canvas/core/${name} differs from the skill's: the project is behind, or the file was edited here. Run install-canvas.mjs ` +
          "to bring it current. Project-specific work goes in design-canvas/project/, and a change to the core is made in the skill",
      );
  }
  return problems;
}

/**
 * Everything of an older install that is not the project's, as project paths: the tools and every core file but the kit in
 * `design-canvas/`, the share page in `design-canvas/review/`, and the canvas's pages and routes in the app (App Router or pages router)
 * except the Design System specimen page, plus a root `app/` that holds nothing but the canvas's routes beside `src/app`.
 */
export function copiesIn(target, { kit } = {}) {
  const found = [];
  const canvas = path.join(target, "design-canvas");
  for (const name of names(canvas)) {
    if (DATA.has(name)) continue;
    if (COPIED_NAMES.has(name) || /\.(?:mjs|cjs|d\.mts)$/.test(name)) found.push(`design-canvas/${name}`);
  }
  for (const name of names(path.join(canvas, "core"))) if (!kitOf(target, { kit }).includes(name)) found.push(`design-canvas/core/${name}`);
  if (existsSync(path.join(canvas, "review", "page.html"))) found.push("design-canvas/review/page.html");
  /* An app with no App Router folder (iPhone, Android, Flutter) never had the canvas's pages or routes; its app/ is the team's. */
  if (appDir(target) === null) return found;
  const rootAppOnlyCanvas = canvasOnlyRootApp(target);
  if (rootAppOnlyCanvas) found.push("app");
  const apps = [...new Set([appDir(target), "app", "src/app"])].filter((one) => !(rootAppOnlyCanvas && one === "app"));
  for (const app of apps) {
    const pages = path.join(target, app, "design-canvas");
    for (const name of names(pages)) if (name !== "system" && name !== "explore" && mentionsCanvas(path.join(pages, name))) found.push(`${app}/design-canvas/${name}`);
    if (exists(path.join(target, app, "api", "design-canvas"))) found.push(`${app}/api/design-canvas`);
  }
  for (const pages of ["pages", "src/pages"])
    for (const dir of [pages, `${pages}/api`])
      for (const name of names(path.join(target, dir)))
        if (/^design-canvas(?:\.[jt]sx?)?$/.test(name) && mentionsCanvas(path.join(target, dir, name))) found.push(`${dir}/${name}`);
  return found;
}

/**
 * The older install's README: the tool's own half goes, the project's half (from the marker down) stays as the whole file when it holds
 * anything but the placeholder. `{ action: "none" | "move" | "trim", projectHalf }`.
 */
export function readmePlan(target) {
  const file = path.join(target, "design-canvas", "README.md");
  if (!existsSync(file)) return { action: "none" };
  const text = readFileSync(file, "utf8");
  const at = text.indexOf(README_MARKER);
  /* Every README an older install wrote carried the marker: one without it is the project's own notes, never moved. */
  if (at < 0) return { action: "none" };
  const projectHalf = text.slice(at);
  if (at === 0) return { action: "none" };
  if (projectHalf.includes("Nothing written here yet")) return { action: "move" };
  return { action: "trim", projectHalf };
}

/**
 * Kept copies compile nothing: a code file kept under rounds/older-install/ is still inside the project, where the app's type check
 * and linter would read it (a kept specimen fails with "cannot find next/navigation" in an app without Next). Each one gets
 * `.kept` after its name, on every install, so copies kept by an earlier one are made inert too. Returns how many were renamed.
 */
export function inertKept(target) {
  let renamed = 0;
  const walk = (dir) => {
    for (const entry of names(dir)) {
      const at = path.join(dir, entry);
      if (entry === "node_modules") continue;
      /* A link is never followed or renamed: it may point out of the project. Only real folders and real files are touched. */
      const kind = lstatSync(at);
      if (kind.isSymbolicLink()) continue;
      if (kind.isDirectory()) walk(at);
      else if (kind.isFile() && /\.(?:tsx?|jsx?|mjs|cjs|mts|cts)$/.test(entry)) {
        renameSync(at, `${at}.kept`);
        renamed += 1;
      }
    }
  };
  const top = path.join(target, OLDER_COPIES);
  if (exists(top) && !lstatSync(top).isSymbolicLink()) walk(top);
  return renamed;
}

/** Where a file moved out is kept: `design-canvas/rounds/older-install/<path>`, numbered when that name is taken. */
function keepPlace(target, relPath) {
  const base = path.join(target, OLDER_COPIES, relPath);
  if (!exists(base)) return base;
  for (let n = 1; ; n += 1) if (!exists(`${base}.${n}`)) return `${base}.${n}`;
}

/** Remove the folders a move left empty, from `dir` up to (not including) `stop`. */
function dropEmpty(dir, stop) {
  for (let at = dir; at.startsWith(stop + path.sep) && existsSync(at); at = path.dirname(at)) {
    if (readdirSync(at).length > 0) return;
    rmdirSync(at);
  }
}

/**
 * Move an older install's copies out (`copiesIn` and the README's tool half), each one kept first under `design-canvas/rounds/older-install/`
 * at its project path. The data is not touched. Returns `{ moved, readme, tracked }`: the paths moved, what happened to the README
 * ("moved", "trimmed" or null), and how many of the moved paths git tracks (a shared canvas: the team commits their removal).
 */
export function moveOut(target, { kit } = {}) {
  const moved = [];
  const items = copiesIn(target, { kit });
  for (const item of items) {
    const from = path.join(target, item);
    const to = keepPlace(target, item);
    mkdirSync(path.dirname(to), { recursive: true });
    renameSync(from, to);
    moved.push(item);
    dropEmpty(path.dirname(from), target);
  }
  let readme = null;
  const plan = readmePlan(target);
  const readmeFile = path.join(target, "design-canvas", "README.md");
  if (plan.action !== "none") {
    const to = keepPlace(target, "design-canvas/README.md");
    mkdirSync(path.dirname(to), { recursive: true });
    if (plan.action === "move") {
      renameSync(readmeFile, to);
      readme = "moved";
    } else {
      copyFileSync(readmeFile, to);
      writeFileSync(readmeFile, plan.projectHalf);
      readme = "trimmed";
    }
  }
  const tracked = moved.length === 0 ? 0 : spawnSync("git", ["-C", target, "ls-files", "--", ...moved], { encoding: "utf8" }).stdout.split("\n").filter(Boolean).length;
  return { moved, readme, tracked };
}

/* ------------------------------------------------------------------ what the app needs from the canvas */

/** Does any declared screen name a state? Read from the dumped declarations (one object per canvas). */
export function declaresState(declarations) {
  const walk = (value) => {
    if (Array.isArray(value)) return value.some(walk);
    if (!value || typeof value !== "object") return false;
    if (typeof value.state === "string" && value.state !== "" && ("route" in value || "id" in value)) return true;
    return Object.values(value).some(walk);
  };
  return declarations.some(walk);
}

/** The declaration's files, read as text: the fallback when the declaration cannot be loaded. */
function declarationText(target) {
  const project = path.join(target, "design-canvas", "project");
  const files = [path.join(project, "flows.ts")];
  const walk = (dir) => {
    for (const name of names(dir)) {
      const at = path.join(dir, name);
      if (statSync(at).isDirectory()) walk(at);
      else if (/\.[cm]?[jt]sx?$/.test(name)) files.push(at);
    }
  };
  walk(path.join(project, "canvases"));
  return files.filter((file) => existsSync(file)).map((file) => readFileSync(file, "utf8")).join("\n");
}

/** Does the declaration's text name a state on a line of its own (`state: "..."`)? */
export const textDeclaresState = (target) => /^\s*state\s*:\s*\S/m.test(declarationText(target));

/** Does `design-canvas/project/system.tsx` declare at least one Design System set? */
export function declaresSets(target) {
  const file = path.join(target, "design-canvas", "project", "system.tsx");
  if (!existsSync(file)) return false;
  const text = readFileSync(file, "utf8");
  if (/\bsets\s*:/.test(text) && !/\bsets\s*:\s*\[\s*\]/.test(text)) return true;
  /* A system file that takes the generated sets (`takeGenerated`) declares them too, when the generated file holds any: system.tsx,
     or system.ts where the stack's specimen is written in its own form (Vue, Svelte, Angular: `specimenSource`). */
  if (!text.includes("generated/system")) return false;
  return ["system.tsx", "system.ts"].some((name) => {
    const generated = path.join(target, "design-canvas", "generated", name);
    return existsSync(generated) && /\bid\s*:/.test(readFileSync(generated, "utf8"));
  });
}

/**
 * The declarations of every canvas, through the skill's own `dump-screens.mjs`, or null when the declaration cannot be read.
 */
export function dumpDeclarations(target, skill) {
  const canvasDir = path.join(target, "design-canvas");
  if (!existsSync(path.join(canvasDir, "project", "flows.ts"))) return [];
  const dump = (args) =>
    spawnSync(process.execPath, [path.join(skill, "tool", "dump-screens.mjs"), "--dir", canvasDir, ...args], { cwd: target, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
  const listed = dump(["--list"]);
  if (listed.status !== 0) return null;
  const out = [];
  for (const slug of JSON.parse(listed.stdout)) {
    const one = dump(["--canvas", slug]);
    if (one.status !== 0) return null;
    out.push(JSON.parse(one.stdout));
  }
  return out;
}

/** Whether the project holds a question map, so its explorations are option pages the app renders. */
export function declaresExplorations(target) {
  const dir = path.join(target, "design-canvas", "project", "explore");
  try {
    return readdirSync(dir).some((slug) => existsSync(path.join(dir, slug, "map.json")));
  } catch {
    return false;
  }
}

/** What the app needs from the canvas: `{ pin, specimen, explore }`, the state pin when a screen declares a state, the specimen page
 * when a set exists, the option page when a question map exists. */
export function appNeeds(target, skill, declarations = undefined) {
  const decls = declarations === undefined ? dumpDeclarations(target, skill) : declarations;
  return {
    pin: decls === null ? textDeclaresState(target) : declaresState(decls),
    specimen: declaresSets(target),
    explore: declaresExplorations(target),
  };
}

/* ------------------------------------------------------------------ an adapter's install plan */

/**
 * A platform adapter (`tool/platforms/<id>.mjs`, see tool/platforms/index.mjs) may give `installPlan(ctx)`: what the canvas puts into
 * that platform's app, which the installer writes and `check-install.mjs` checks again. A project whose adapter gives none (Next,
 * always, and every platform until its adapter is written) installs exactly as before.
 *
 * `ctx` is `{ root, skill, canvasDir, platform, stack, expoRouter, appDir, why, needs, declarations, settings, fresh }`: the detection
 * record (`platformOf` in tool/stack.mjs, `appDir` there being the workspace folder), `needs` as `appNeeds` gives it (`pin` once a
 * screen declares a state, `specimen` once a set exists, `explore` once a question map exists), the dumped declarations (null when
 * they could not be read), the project's settings as written (null when there are none yet) and `fresh` (no settings yet: a new
 * canvas). `installPlan` reads files and decides; it never writes, because the check calls it too.
 *
 * It returns, every field optional:
 *
 *   files       [{ path, text | from | link, overwrite }]   a file the canvas keeps in the app, by project path: `text`, a copy of
 *               `from` (a file of the skill, absolute or relative to the skill), or a symbolic link whose target is `link` (as
 *               written, relative to the link's folder). Rewritten while it differs, unless `overwrite: false` (the project's own once
 *               written, such as a states starter). A path outside `design-canvas/` goes into the repository's exclude list, in every
 *               mode, as the canvas's lines in app files stay local.
 *   localLines  [{ file, has, add, todo, canvasLine }]      a line, or lines, in one of the team's files (`writeLocalLines` in
 *               seams.mjs): `has` (a pattern, or a function of the text) says it is there; `add(text)` returns the text with it added
 *               (each added line marked `design-canvas:local`, never a team line changed), or null when the file has no place for it;
 *               `todo` is what to do by hand then, or when the file is missing; `canvasLine` (a pattern) names the canvas's lines in a
 *               file a tool rewrites without its marks, such as an Xcode project file, so they are marked again on every install and
 *               the check names them while they are not.
 *   todo        [string]                                     lines for the agent, printed with the installer's to-do list.
 *   settings    { ... }                                      keys of design-canvas/settings.json, written only when the file is new.
 *   phoneOnly   boolean                                      a web app made only for phones: a new canvas takes its phone frames as
 *                                                            by touch (`devices.phone.touch`) and no desktop frames
 *                                                            (`devices.phone.only`).
 *   kit         [name]                                       the core files the app compiles (`kitOf`), each a file of the skill's core.
 *
 * Every new canvas of a web app, with a plan or without, gets a fixed date (`clock`, the install's day at 9:41), so its pictures stay
 * the same day after day; an existing canvas keeps its settings and its pictures (`newCanvasSettings`).
 */

/** How printed lines name a platform's support. */
export function supportLabel(record) {
  if (!record) return "platform";
  if (record.platform !== "web") return { "react-native": "React Native", ios: "iPhone", android: "Android", flutter: "Flutter" }[record.platform] ?? record.platform;
  return { next: "Next", react: "React", vue: "Vue", svelte: "Svelte", angular: "Angular", plain: "plain web" }[record.stack?.kind] ?? "web";
}

/**
 * The project's adapter when the skill has an adapter file for its platform, else null: then the install is today's. A copy of the
 * skill without its platforms folder has no adapter file at all.
 */
export async function adapterOf(target, skill) {
  const registry = path.join(skill, "tool", "platforms", "index.mjs");
  if (!existsSync(registry)) return null;
  const { adapterFor } = await import(pathToFileURL(registry).href);
  const adapter = await adapterFor(target);
  return adapter?.file ? adapter : null;
}

const isObject = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const isPattern = (value) => value instanceof RegExp;

/**
 * An install plan checked and filled in: `{ plan, problems }`, `plan` with every field present and every `from` absolute, or
 * `problems` naming what is not valid (a path outside the project, a missing skill file, a kit file the core does not have, a field
 * of the wrong kind).
 */
export function checkPlan(raw, { target, skill }) {
  const problems = [];
  const plan = { files: [], localLines: [], todo: [], settings: {}, phoneOnly: false, kit: null };
  if (!isObject(raw)) return { plan, problems: ["installPlan returned no object"] };
  const inside = (rel) => {
    if (typeof rel !== "string" || rel.trim() === "" || path.isAbsolute(rel)) return false;
    const at = path.resolve(target, rel);
    return at.startsWith(path.resolve(target) + path.sep);
  };
  if (raw.files !== undefined && !Array.isArray(raw.files)) problems.push("files is not a list");
  for (const [index, file] of (Array.isArray(raw.files) ? raw.files : []).entries()) {
    const at = `files[${index}]`;
    if (!isObject(file)) {
      problems.push(`${at} is not an object`);
      continue;
    }
    if (!inside(file.path)) {
      problems.push(`${at}.path ${JSON.stringify(file.path)} is outside the project`);
      continue;
    }
    const sources = ["text", "from", "link"].filter((key) => file[key] !== undefined);
    if (sources.length !== 1) {
      problems.push(`${at} gives ${sources.length === 0 ? "none" : sources.join(" and ")} of text, from and link: exactly one`);
      continue;
    }
    const one = { path: file.path.split(path.sep).join("/").replace(/^\.\//, ""), overwrite: file.overwrite !== false };
    if (file.text !== undefined) {
      if (typeof file.text !== "string") problems.push(`${at}.text is not a string`);
      one.text = String(file.text);
    } else if (file.from !== undefined) {
      const from = typeof file.from === "string" ? path.resolve(skill, file.from) : null;
      if (!from || !existsSync(from)) problems.push(`${at}.from ${JSON.stringify(file.from)} is not a file of the skill`);
      one.from = from;
    } else {
      if (typeof file.link !== "string" || file.link === "") problems.push(`${at}.link is not a path`);
      one.link = String(file.link);
    }
    plan.files.push(one);
  }
  for (const [index, entry] of (Array.isArray(raw.localLines) ? raw.localLines : []).entries()) {
    const at = `localLines[${index}]`;
    if (!isObject(entry) || !inside(entry.file)) problems.push(`${at}.file ${JSON.stringify(entry?.file)} is outside the project`);
    else if (typeof entry.add !== "function") problems.push(`${at}.add is not a function`);
    else if (!(isPattern(entry.has) || typeof entry.has === "function")) problems.push(`${at}.has is neither a pattern nor a function`);
    else if (typeof entry.todo !== "string" || entry.todo.trim() === "") problems.push(`${at}.todo is not a sentence`);
    else if (entry.canvasLine !== undefined && !isPattern(entry.canvasLine)) problems.push(`${at}.canvasLine is not a pattern`);
    else plan.localLines.push({ ...entry, file: entry.file.split(path.sep).join("/").replace(/^\.\//, "") });
  }
  if (raw.localLines !== undefined && !Array.isArray(raw.localLines)) problems.push("localLines is not a list");
  if (raw.todo !== undefined && !(Array.isArray(raw.todo) && raw.todo.every((line) => typeof line === "string"))) problems.push("todo is not a list of lines");
  else plan.todo = [...(raw.todo ?? [])];
  if (raw.settings !== undefined && !isObject(raw.settings)) problems.push("settings is not an object");
  else plan.settings = { ...(raw.settings ?? {}) };
  if (raw.phoneOnly !== undefined && typeof raw.phoneOnly !== "boolean") problems.push("phoneOnly is not true or false");
  else plan.phoneOnly = raw.phoneOnly === true;
  if (raw.kit !== undefined) {
    if (!Array.isArray(raw.kit) || raw.kit.some((name) => typeof name !== "string")) problems.push("kit is not a list of file names");
    else {
      for (const name of raw.kit)
        if (name.includes("/") || name.includes(path.sep) || !existsSync(path.join(skill, "core", name))) problems.push(`kit names ${name}, which is not a file of the skill's core`);
      plan.kit = [...raw.kit];
    }
  }
  return { plan, problems };
}

/**
 * The project's install plan: `{ adapter, plan, problems, label }`. `adapter` and `plan` are null when the skill has no adapter for
 * the platform or the adapter gives no `installPlan`, and the install is today's then. `needs` and `declarations` as the installer
 * holds them.
 */
export async function installPlanOf(target, skill, { needs, declarations = null }) {
  const adapter = await adapterOf(target, skill);
  const label = supportLabel(adapter);
  if (!adapter || typeof adapter.installPlan !== "function") return { adapter, plan: null, problems: [], label };
  const settingsFile = path.join(target, "design-canvas", "settings.json");
  const fresh = !existsSync(settingsFile);
  let settings = null;
  if (!fresh) {
    try {
      settings = JSON.parse(readFileSync(settingsFile, "utf8"));
    } catch {
      settings = null;
    }
  }
  const ctx = {
    root: target,
    skill,
    canvasDir: path.join(target, "design-canvas"),
    platform: adapter.platform,
    stack: adapter.stack,
    expoRouter: adapter.expoRouter,
    appDir: adapter.appDir,
    why: adapter.why,
    needs: { pin: Boolean(needs?.pin), specimen: Boolean(needs?.specimen), explore: Boolean(needs?.explore) },
    declarations,
    settings,
    fresh,
  };
  let raw;
  try {
    raw = await adapter.installPlan(ctx);
  } catch (error) {
    return { adapter, plan: null, problems: [`installPlan threw (${String(error?.message ?? error).split("\n")[0]})`], label };
  }
  const { plan, problems } = checkPlan(raw ?? {}, { target, skill });
  return { adapter, plan, problems, label };
}

/** The local date `now` falls on, at 9:41 (the time phones show in their own pictures). */
export function fixedClock(now = new Date()) {
  const two = (n) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}T09:41:00`;
}

/**
 * The settings of a new canvas: `base` (what the installer read, such as the dev script's port) with the install plan's `settings`
 * over it when there is a plan (`plan` may be null), then, for a web app of any stack, Next included, a fixed date (`clock`) and, for
 * a phone-only one, touch on its phone frames and phone frames only, each only when the plan did not set it. A phone platform gets
 * none of them: its pictures take their fixed time from the device's status bar. Returns `{ settings, added }`, `added` naming
 * "clock", "touch" and "only" when they were added.
 */
export function newCanvasSettings(record, plan, base = {}, now = new Date()) {
  const settings = { ...base, ...(plan?.settings ?? {}) };
  const added = [];
  if (record?.platform === "web") {
    if (settings.clock === undefined) {
      settings.clock = fixedClock(now);
      added.push("clock");
    }
    for (const key of ["touch", "only"]) {
      if (!plan?.phoneOnly || settings.devices?.phone?.[key] !== undefined) continue;
      settings.devices = { ...(isObject(settings.devices) ? settings.devices : {}), phone: { ...(isObject(settings.devices?.phone) ? settings.devices.phone : {}), [key]: true } };
      added.push(key);
    }
  }
  return { settings, added };
}

/** The plan's files outside the canvas folder, by project path: the repository's exclude list keeps them on this machine. */
export const planAppFiles = (plan) => (plan?.files ?? []).map((file) => file.path).filter((rel) => !rel.startsWith("design-canvas/"));

/** Write the plan's files and links. Returns `{ written, kept }` as the installer prints them. */
export function writePlanFiles(target, plan) {
  const written = [];
  const kept = [];
  for (const file of plan.files) {
    const at = path.join(target, file.path);
    const there = exists(at);
    if (file.link !== undefined) {
      const isLink = there && lstatSync(at).isSymbolicLink();
      if (isLink && readlinkSync(at) === file.link) continue;
      if (there && !file.overwrite) {
        kept.push(file.path);
        continue;
      }
      if (there) rmSync(at, { recursive: !isLink && lstatSync(at).isDirectory(), force: true });
      mkdirSync(path.dirname(at), { recursive: true });
      symlinkSync(file.link, at);
      written.push(`${file.path} (a link to ${file.link})`);
      continue;
    }
    const want = file.text !== undefined ? Buffer.from(file.text) : readFileSync(file.from);
    if (there && !file.overwrite) {
      kept.push(file.path);
      continue;
    }
    if (there && !lstatSync(at).isSymbolicLink() && statSync(at).isFile() && readFileSync(at).equals(want)) continue;
    if (there && lstatSync(at).isSymbolicLink()) rmSync(at);
    mkdirSync(path.dirname(at), { recursive: true });
    writeFileSync(at, want);
    written.push(file.path);
  }
  return { written, kept };
}

/** What `check-install.mjs` says about the plan's files: one line each for a file or link that is missing or not the canvas's. */
export function planFileProblems(target, plan) {
  const problems = [];
  for (const file of plan.files) {
    const at = path.join(target, file.path);
    if (!exists(at)) {
      problems.push(`${file.path} is missing: run install-canvas.mjs`);
      continue;
    }
    if (file.link !== undefined) {
      if (!lstatSync(at).isSymbolicLink() || readlinkSync(at) !== file.link) problems.push(`${file.path} is not the canvas's link to ${file.link}: run install-canvas.mjs`);
      continue;
    }
    if (!file.overwrite) continue;
    const want = file.text !== undefined ? Buffer.from(file.text) : readFileSync(file.from);
    let have = null;
    try {
      have = readFileSync(at);
    } catch {
      have = null;
    }
    if (!have || !have.equals(want)) problems.push(`${file.path} differs from the canvas's: run install-canvas.mjs to bring it current`);
  }
  return problems;
}
