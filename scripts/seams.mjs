/**
 * design-canvas — what the installer and `check-install.mjs` both need to know about the project outside the canvas's folder, read
 * from the project's own files and never guessed.
 *
 * DELETE WITH: the design-canvas/ folder's installer.
 */
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

import { forbiddenIn, inCanvas, lineKind, splitLines } from "../tool/overlay.mjs";

const readJson = (file) => {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
};

/** The major version of the Next the project has installed, or 0 when it has none. */
export const nextMajor = (target) =>
  Number(String(readJson(path.join(target, "node_modules", "next", "package.json"))?.version ?? "0").split(".")[0]) || 0;

/** What to do about a root `app` that an older install wrote beside the project's `src/app` (`canvasOnlyRootApp`). */
export const STALE_ROOT_APP =
  "app/ holds only the canvas's routes, from an older install, beside the project's pages in src/app. While it exists Next serves " +
  "app/ and ignores src/app, so every page of the app is gone: delete the app/ folder (the routes are in src/app now)";

/** Does the project build Tailwind: its package.json names it (v3, or v4's PostCSS or Vite plugin). */
export function usesTailwind(target) {
  const pkg = readJson(path.join(target, "package.json")) ?? {};
  return ["dependencies", "devDependencies"].some((key) =>
    ["tailwindcss", "@tailwindcss/postcss", "@tailwindcss/vite"].some((name) => pkg[key]?.[name] !== undefined),
  );
}

/* ------------------------------------------------------------------ the skill's own packages */

/**
 * The skill's own packages (esbuild, which reads the screen list, and Playwright, which every capture drives). They are installed once
 * inside the skill, from its committed lockfile, and every tool loads them from there, so a project never needs them. Returns one line
 * per package of package.json's `dependencies` that is missing or at another version than the one named, or an empty list.
 */
export function skillDepsOff(skill) {
  const wanted = readJson(path.join(skill, "package.json"))?.dependencies ?? {};
  const off = [];
  for (const [name, version] of Object.entries(wanted)) {
    const have = readJson(path.join(skill, "node_modules", name, "package.json"))?.version;
    if (have !== version) off.push(have ? `${name} ${have} where ${version} is named` : `${name} is not installed`);
  }
  return off;
}

/**
 * The command that installs the skill's packages, for a person to run as it is. `--omit=dev`: the devDependencies build the viewer
 * and are never loaded by a tool a person runs.
 */
export const skillDepsCommand = (skill) => `npm ci --omit=dev --prefix ${/[\s"'$`\\]/.test(skill) ? JSON.stringify(skill) : skill}`;

/* What the first install downloads, for the line said before it starts: measured on a clean install (npm ci --omit=dev). */
const DEPS_DOWNLOAD = "about 14 MB (about 52 MB on disk), this takes under a minute";

/**
 * Install the skill's packages when they are missing or stale (`skillDepsOff`): `npm ci --omit=dev` at the skill's root, from its
 * lockfile. `say(line)` is called with one plain line before npm starts, since npm's own output is not shown and the step takes a
 * while on a first run. Returns `{ ran: false }` when nothing was needed, `{ ran: true }` when it installed them, or `{ error }`
 * with the reason npm gave. `run` is the spawn, for the tests.
 */
export function ensureSkillDeps(skill, { say = () => {}, run = spawnSync } = {}) {
  if (skillDepsOff(skill).length === 0) return { ran: false };
  say(`Canvas tools: downloading their packages into the skill, ${DEPS_DOWNLOAD}`);
  const done = run("npm", ["ci", "--omit=dev", "--no-audit", "--no-fund", "--loglevel=error"], { cwd: skill, encoding: "utf8", timeout: 600_000 });
  if (done.status === 0 && skillDepsOff(skill).length === 0) return { ran: true };
  const said = `${done.stderr ?? ""}`.trim().split("\n").filter(Boolean).find((line) => /err/i.test(line)) ?? done.error?.message ?? `exit ${done.status}`;
  return { error: said.replace(/^npm (?:ERR!|error)\s*/i, "").trim() || `exit ${done.status}` };
}

/** The oldest Node the tools run on: `node:test`, `fetch` and the module features they use. */
export const MIN_NODE = 20;

/** Whether this Node is new enough, as `{ ok, have }`. */
export function nodeIsEnough(version = process.versions.node) {
  const major = Number(String(version).split(".")[0]);
  return { ok: Number.isFinite(major) && major >= MIN_NODE, have: String(version) };
}

/**
 * The two Chromium builds Playwright installs, each in its own folder of Playwright's browser folder on this computer (shared by
 * every project's Playwright of the same version, or `PLAYWRIGHT_BROWSERS_PATH`):
 *
 *   shell    the headless shell, which every capture, the explorer and the option check launch (headless, no channel). It is all
 *            a person's captures need, so it is the one the installer puts in place.
 *   window   the full Chromium, which a visible window needs (the sign-in window) and a launch on channel "chromium" asks for
 *            (the maintainers' reference render). It is installed the first time something needs it.
 *
 * `download` is what a person is told before it starts, measured on a clean install.
 */
/** The longest one of the two builds' downloads may take before it is given up: the sign-in tool counts it in the longest it can take. */
export const BROWSER_INSTALL_MS = 900_000;

export const SKILL_BROWSERS = {
  shell: { flag: "--only-shell", browser: "chromium", what: "the capture's browser", download: "about 100 MB (about 210 MB on disk), this can take a few minutes" },
  window: { flag: "--no-shell", browser: "chromium", what: "the browser for the sign-in window", download: "about 180 MB (about 350 MB on disk), this can take a few minutes" },
  /* Safari's engine, for a Tauri app (its window draws with WebKit on macOS): installed the first time a Tauri app is captured. */
  webkit: { flag: null, browser: "webkit", what: "Safari's engine, for this Tauri app", download: "about 80 MB (about 290 MB on disk), this can take a few minutes" },
};

/** The arguments of Playwright's install command for one of the builds, `--dry-run` first when asked. */
const installArgs = (kind, dryRun = false) => ["install", ...(dryRun ? ["--dry-run"] : []), ...(SKILL_BROWSERS[kind].flag ? [SKILL_BROWSERS[kind].flag] : []), SKILL_BROWSERS[kind].browser];

const playwrightCli = (skill) => path.join(skill, "node_modules", "playwright", "cli.js");

/**
 * Where Playwright keeps one of the two builds (`SKILL_BROWSERS`) on this computer, as the skill's own Playwright says it with
 * `install --dry-run`, which reads the folder settings and downloads nothing; null when it cannot say.
 */
function browserFolderOf(skill, kind, { run = spawnSync, env = process.env } = {}) {
  const asked = run(process.execPath, [playwrightCli(skill), ...installArgs(kind, true)], { cwd: skill, env, encoding: "utf8" });
  if (asked.status !== 0) return null;
  return /Install location:\s*(.+)/.exec(asked.stdout ?? "")?.[1]?.trim() || null;
}

/**
 * Is that build in place: its folder holds the mark Playwright writes once a download is complete. `chromium.executablePath()`
 * names the full Chromium only, so it cannot answer for the shell.
 */
export function browserReady(skill, kind = "shell", options = {}) {
  const folder = browserFolderOf(skill, kind, options);
  return folder !== null && existsSync(path.join(folder, "INSTALLATION_COMPLETE"));
}

/**
 * Install one of the two builds when it is not in place (`kind`, "shell" by default: the capture's), so a new machine's first
 * capture does not fail on a missing browser. `say(line)` is called with one plain line before the download starts, since
 * Playwright's own output is not shown. Returns `{ ran: false }`, `{ ran: true, folder }` (`folder`: Playwright's browser folder
 * on this computer) or `{ error }`. `run` and `env` are for the tests.
 */
export function ensureSkillBrowser(skill, { kind = "shell", say = () => {}, run = spawnSync, env = process.env } = {}) {
  const folder = browserFolderOf(skill, kind, { run, env });
  if (folder !== null && existsSync(path.join(folder, "INSTALLATION_COMPLETE"))) return { ran: false };
  const { what, download } = SKILL_BROWSERS[kind];
  say(`Canvas tools: downloading ${what}, ${download}`);
  const done = run(process.execPath, [playwrightCli(skill), ...installArgs(kind)], { cwd: skill, env, encoding: "utf8", timeout: BROWSER_INSTALL_MS });
  if (done.status === 0) return { ran: true, folder: folder === null ? null : path.dirname(folder) };
  const said = `${done.stderr ?? ""}${done.stdout ?? ""}`.trim().split("\n").filter(Boolean).at(-1) ?? done.error?.message ?? `exit ${done.status}`;
  return { error: said };
}

/** The command that installs one of the two builds (the capture's by default), for a person to run as it is. */
export const skillBrowserCommand = (skill, kind = "shell") => `node ${JSON.stringify(playwrightCli(skill))} ${installArgs(kind).join(" ")}`;

/**
 * The seams the installer writes into the project's own files, each as a marked overlay line (`tool/overlay.mjs`), so they live in
 * this working copy for the life of the project and no commit ever carries them:
 *
 *   the root layout    the pin component's import, and `<CanvasStatePin />` as the first child of `<body>`, once a screen
 *                      declares a state (`pin`)
 *   the next config    `distDir: process.env.CANVAS_BUILD_DIR || ".next"`, the capture's own build folder
 *   tsconfig.json      `".next-canvas/types/**\/*.ts"` and `".next-canvas/dev/types/**\/*.ts"` first in `include`: the two type
 *                      folders Next adds for a build folder, so a capture build never rewrites the file
 *
 * Each is an added line only, never an edited one: a file without its marked lines is exactly the team's file. When a file has no
 * place for a line of its own (a body tag that holds its children on the same line, a config wrapped in a function call, an include
 * list on one line), nothing is written there and `todo` says what to add, marked, by hand; so it does when a screen declares a state
 * and the project has no root layout, and when Next is installed with no config file. A seam that is already there is not
 * written again. An older install's unmarked canvas lines in these files are marked in place when that is safe: a line the committed
 * version does not have, that is the seam line itself or a comment about the canvas (`markOlder`). Any other unmarked canvas line is
 * named in `manual`, for the agent to mark or remove. Returns `{ written, marked, manual, todo }`, `marked` and `manual` as
 * `{ file, line, text }`.
 */
export const LOCAL_MARK = "design-canvas:local";

const linesOf = (text) => text.split("\n");
const indentOf = (line, fallback) => /^\s*/.exec(line ?? "")?.[0] || fallback;
const posixRelative = (from, to) => {
  const rel = path.relative(from, to).split(path.sep).join("/");
  return rel.startsWith(".") ? rel : `./${rel}`;
};

/** The layout with the pin's two lines added, or null when the body tag has no line of its own to add beside. */
export function withPin(text, importPath) {
  const lines = linesOf(text);
  const body = lines.findIndex((line) => /^\s*<body\b[^<]*>\s*$/.test(line) && !/\/>\s*$/.test(line));
  if (body < 0) return null;
  const childIndent = indentOf(lines[body + 1], `${indentOf(lines[body], "")}  `);
  lines.splice(body + 1, 0, `${childIndent}<CanvasStatePin /> {/* ${LOCAL_MARK} */}`);
  /* After the last import, a multi-line one included (its last line is `} from "..."`); at the top after any directive otherwise. */
  let at = -1;
  lines.forEach((line, index) => {
    if (/^(?:import\s.*|\}\s*from\s.*)["'];?\s*$/.test(line)) at = index;
  });
  if (at < 0) while (/^\s*["']use \w+["'];?\s*$/.test(lines[at + 1] ?? "")) at += 1;
  lines.splice(at + 1, 0, `import { CanvasStatePin } from "${importPath}"; // ${LOCAL_MARK}`);
  return lines.join("\n");
}

/** The name the next config exports (`export default nextConfig`, `module.exports = nextConfig`), or undefined. */
const exportedName = (lines) => lines.map((line) => /^\s*(?:export\s+default|module\.exports\s*=)\s*(\w+)\s*;?\s*$/.exec(line)?.[1]).find(Boolean);

/**
 * The line that opens the object the next config exports: `export default {` or `module.exports = {`, or the `const <name> = {` of
 * the name it exports. A file that exports nothing it can read (a config wrapped in a function call) has none: -1. A file with no
 * export line at all is read as before, its first plain object.
 */
function exportedObjectAt(lines) {
  const literal = lines.findIndex((line) => /^(?:module\.exports\s*=|export\s+default)\s*\{\s*$/.test(line));
  if (literal >= 0) return literal;
  const named = exportedName(lines);
  const declares = (name) => new RegExp(`^(?:export\\s+)?(?:const|let|var)\\s+${name}(?:\\s*:\\s*[\\w.]+)?\\s*=\\s*\\{\\s*$`);
  if (named) return lines.findIndex((line) => declares(named).test(line));
  if (lines.some((line) => /^\s*(?:export\s+default\b|module\.exports\b)/.test(line))) return -1;
  return lines.findIndex((line) => declares("\\w+").test(line));
}

/**
 * The exported config declared as an empty object on one line, as create-next-app 13.4 to 15 write it (`const nextConfig = {};`,
 * `const nextConfig: NextConfig = {};`), declared before its export: `{ name, at, typed }`, `at` being the declaration's line;
 * or null. Such an object has no line of its own to add a key on, so its keys go on marked lines after it (`nextConfig.distDir = ...`).
 */
function emptyExportedObject(lines) {
  const name = exportedName(lines);
  if (!name) return null;
  const at = lines.findIndex((line) => new RegExp(`^(?:const|let|var)\\s+${name}(\\s*:\\s*[\\w.]+)?\\s*=\\s*\\{\\s*\\}\\s*;?\\s*$`).test(line));
  const exportAt = lines.findIndex((line) => /^\s*(?:export\s+default|module\.exports\s*=)\s*\w+\s*;?\s*$/.test(line));
  if (at < 0 || exportAt < at) return null;
  return { name, at, typed: /^(?:const|let|var)\s+\w+\s*:/.test(lines[at]) };
}

/**
 * One canvas key of the exported config, `key: value` inside its object, or on a marked line `<name>.key = value;` after a
 * one-line empty object (`emptyExportedObject`). In a TypeScript config (`typescript`) an untyped `{}` takes no new key, so that
 * one has no place. Null when there is no place.
 */
function withConfigKey(text, key, value, { typescript = false } = {}) {
  const lines = linesOf(text);
  const open = exportedObjectAt(lines);
  if (open >= 0) {
    lines.splice(open + 1, 0, `${indentOf(lines[open + 1], "  ")}${key}: ${value}, // ${LOCAL_MARK}`);
    return lines.join("\n");
  }
  const empty = emptyExportedObject(lines);
  if (!empty || (typescript && !empty.typed)) return null;
  lines.splice(empty.at + 1, 0, `${empty.name}.${key} = ${value}; // ${LOCAL_MARK}`);
  return lines.join("\n");
}

const BUILD_DIR_VALUE = 'process.env.CANVAS_BUILD_DIR || ".next"';

/** The next config with the build folder line added as the exported config object's first key, or null when there is no plain object. */
export const withBuildDir = (text, options) => withConfigKey(text, "distDir", BUILD_DIR_VALUE, options);

/**
 * The build folder line to tell a person to add by hand: the key, or the marked line after a one-line empty config
 * (`emptyExportedObject`), with where it goes.
 */
export function buildDirAdvice(text) {
  const empty = emptyExportedObject(linesOf(text));
  return empty
    ? `\`${empty.name}.distDir = ${BUILD_DIR_VALUE}; // ${LOCAL_MARK}\` on the line after its declaration`
    : `\`distDir: ${BUILD_DIR_VALUE}\``;
}

/**
 * Names kept in the canvas's build, Next 13 and 14: their default minifier renames every function even with `--no-mangling`, and
 * the capture reads which component drew each element by its name (drawn-parts.mjs). The older minifier honors the flag, so the
 * canvas's own build (and only it) uses that one. Next 15 and later honor the flag themselves and need no line.
 */
export const KEPT_NAMES_LINE = `swcMinify: !process.env.CANVAS_BUILD_DIR, // ${LOCAL_MARK}`;
/** A config that keeps names in the canvas's build: the line above, as a key or an assignment, or the older minifier for every build. */
export const KEPT_NAMES_SET = /\bswcMinify\s*(?::|=)\s*(?:!\s*process\.env\.CANVAS_BUILD_DIR|false)\b/;
export const withKeptNames = (text, options) => withConfigKey(text, "swcMinify", "!process.env.CANVAS_BUILD_DIR", options);

/**
 * Does the build folder line sit inside the object the config exports, or on the exported name after its declaration (the
 * one-line form)? false when it sits elsewhere (an earlier object, another name), null when that cannot be read (a wrapped
 * config, no such line). Braces are counted per line, which a config of plain keys allows.
 */
export function buildDirInExport(text) {
  const lines = linesOf(text);
  /* The build folder's own line: the kept-names line reads the same variable and may come first. */
  const own = lines.findIndex((line) => /\bdistDir\b/.test(line) && /\bCANVAS_BUILD_DIR\b/.test(line));
  const at = own >= 0 ? own : lines.findIndex((line) => /\bCANVAS_BUILD_DIR\b/.test(line));
  if (at < 0) return null;
  const assigned = /^\s*(\w+)\.distDir\s*=/.exec(lines[at])?.[1];
  if (assigned) {
    const empty = emptyExportedObject(lines);
    if (!exportedName(lines)) return null;
    return Boolean(empty) && assigned === empty.name && at > empty.at;
  }
  const open = exportedObjectAt(lines);
  if (open < 0) return null;
  if (at < open) return false;
  let depth = 0;
  for (let index = open; index < lines.length; index += 1) {
    depth += (lines[index].match(/\{/g) ?? []).length - (lines[index].match(/\}/g) ?? []).length;
    if (index === at) return depth >= 1;
    if (depth <= 0) return false;
  }
  return false;
}

/* The type folders Next adds to `include` for the capture's build folder (both since Next 16), each missing one rewriting the file. */
export const CANVAS_TYPES = [".next-canvas/types/**/*.ts", ".next-canvas/dev/types/**/*.ts"];

/** tsconfig.json with the capture build's types it lacks first in `include`, or null when the list is not one entry per line. */
export function withCanvasTypes(text) {
  const lines = linesOf(text);
  const open = lines.findIndex((line) => /^\s*"include"\s*:\s*\[\s*$/.test(line));
  if (open < 0 || /^\s*\]/.test(lines[open + 1] ?? "]")) return null;
  const missing = CANVAS_TYPES.filter((one) => !text.includes(`"${one}"`));
  lines.splice(open + 1, 0, ...missing.map((one) => `${indentOf(lines[open + 1], "    ")}"${one}", // ${LOCAL_MARK}`));
  return lines.join("\n");
}

/* What makes a line in a seam file the canvas's. */
const CANVAS_LINE = /design-canvas|CanvasStatePin|canvasPinsAllowed|canvasStateId|CANVAS_BUILD_DIR|NEXT_PUBLIC_CANVAS_PINS|\.next-canvas/;
/* The seam lines the installer writes, without their marker, and a comment line of its own. */
const BUILD_DIR_SHAPE = /^\s*distDir:\s*process\.env\.CANVAS_BUILD_DIR\s*\|\|\s*["'][^"']*["'],?\s*$/;
/* The build folder line on the exported name after a one-line empty config (`withConfigKey`). */
const BUILD_DIR_SET_SHAPE = /^\s*\w+\.distDir\s*=\s*process\.env\.CANVAS_BUILD_DIR\s*\|\|\s*["'][^"']*["'];?\s*$/;
const TYPES_SHAPE = /^\s*["']\.next-canvas\/(?:dev\/)?types\/\*\*\/\*\.ts["'],?\s*$/;
const SEAM_SHAPES = [
  /^\s*import \{ CanvasStatePin \} from ["'][^"']+["'];?\s*$/,
  /^\s*<CanvasStatePin\s*\/>\s*$/,
  BUILD_DIR_SHAPE,
  BUILD_DIR_SET_SHAPE,
  /* The kept-names line set the same way (`withKeptNames`). */
  /^\s*\w+\.swcMinify\s*=\s*!process\.env\.CANVAS_BUILD_DIR;?\s*$/,
  TYPES_SHAPE,
  /^\s*(?:\/\/.*|\/\*.*\*\/\s*|\{\s*\/\*.*\*\/\s*\}\s*)$/,
];
const isMarked = (line) => line.includes(LOCAL_MARK);

/**
 * An older install's canvas lines in one seam file, marked where that is safe: unmarked, absent from the committed version (so
 * taking it out of commits changes nothing the team has), and the seam line itself or a comment. A comment is marked whole: the
 * lines of a comment that mentions the canvas on one of them go with it, so no half of it is committed. Any other such line is
 * returned in `manual`. Returns `{ text, marked, manual }`.
 */
export function markOlder(text, committed, file) {
  const have = new Set(linesOf(committed ?? "").map((line) => line.trim()));
  const lines = linesOf(text);
  /* A line the committed version holds is the team's text, whatever it mentions. */
  const open = (line) => line.trim() !== "" && !isMarked(line) && !have.has(line.trim());
  const isComment = (line) => SEAM_SHAPES[SEAM_SHAPES.length - 1].test(line);
  const mark = new Set();
  const manual = [];
  lines.forEach((line, at) => {
    if (!CANVAS_LINE.test(line) || !open(line)) return;
    if (SEAM_SHAPES.some((shape) => shape.test(line))) mark.add(at);
    else manual.push({ file, line: at + 1, text: line.trim() });
  });
  for (const at of [...mark].filter((one) => isComment(lines[one]))) {
    for (let up = at - 1; up >= 0 && isComment(lines[up]) && open(lines[up]); up -= 1) mark.add(up);
    for (let down = at + 1; down < lines.length && isComment(lines[down]) && open(lines[down]); down += 1) mark.add(down);
  }
  const marked = [...mark].sort((a, b) => a - b).map((at) => ({ file, line: at + 1, text: lines[at].trim() }));
  for (const at of mark) {
    const jsx = /^\s*(?:<|\{\s*\/\*)/.test(lines[at]);
    lines[at] = `${lines[at].replace(/\s+$/, "")} ${jsx ? `{/* ${LOCAL_MARK} */}` : `// ${LOCAL_MARK}`}`;
  }
  return { text: lines.join("\n"), marked, manual };
}

/** The committed version of a file, or null (no git, no commit, a file it does not have). */
function committedText(target, rel) {
  const run = spawnSync("git", ["-C", target, "show", `HEAD:./${rel}`], { encoding: "utf8" });
  return run.status === 0 ? run.stdout : null;
}

export function writeSeams(target, app, { pin = true } = {}) {
  const written = [];
  const marked = [];
  const manual = [];
  const todo = [];
  const find = (names) => names.map((name) => path.join(target, name)).find((file) => existsSync(file));
  const NEXT_CONFIGS = ["next.config.mjs", "next.config.js", "next.config.ts", "next.config.cjs"];
  const apply = (file, already, add, missing) => {
    if (!file) return;
    const rel = path.relative(target, file).split(path.sep).join("/");
    let text = readFileSync(file, "utf8");
    const older = markOlder(text, committedText(target, rel), rel);
    if (older.marked.length > 0) {
      text = older.text;
      writeFileSync(file, text);
      marked.push(...older.marked);
    }
    manual.push(...older.manual);
    if (already.test(text)) return;
    const next = add(text);
    if (next === null) todo.push(`${rel}: ${missing}`);
    else {
      writeFileSync(file, next);
      if (!written.includes(rel)) written.push(rel);
    }
  };
  /* A project with no App Router folder (a phone app) has no layout: its pin is its platform's to place. */
  const layout = app === null ? undefined : find(["tsx", "jsx", "js", "ts"].map((ext) => `${app}/layout.${ext}`));
  /* A screen declares a state and there is no root layout to render the pin in: the agent places it, so it is a to-do. */
  if (pin && app !== null && !layout)
    todo.push(
      `${app}/layout: a screen declares a state, and this project has no root layout to render the state pin in: render <CanvasStatePin /> ` +
        `(from design-canvas/project/canvas-state-pin) first inside the element the app renders everything in, with its import, each line ` +
        `ending in {/* ${LOCAL_MARK} */} or // ${LOCAL_MARK}. Until then a frame that names a state shows the screen as it opens`,
    );
  /* The pin goes in only once a screen declares a state; a layout that has it already keeps it, its lines marked as before. */
  if (layout && (pin || /\bCanvasStatePin\b/.test(readFileSync(layout, "utf8"))))
    apply(
      layout,
      /\bCanvasStatePin\b/,
      (text) => withPin(text, posixRelative(path.dirname(layout), path.join(target, "design-canvas", "project", "canvas-state-pin"))),
      `render <CanvasStatePin /> (from design-canvas/project/canvas-state-pin) as the first child of <body>, with its import, each line ` +
        `ending in {/* ${LOCAL_MARK} */} or // ${LOCAL_MARK}. The body tag holds its children on its own line, so first put them on a line ` +
        `of their own (a formatting change the team receives), then add the pin above them`,
    );
  if (nextMajor(target) === 0 && !find(NEXT_CONFIGS)) return { written, marked, manual, todo };
  /* Next is installed and has no config file: the build folder line has no place, so it is a to-do. */
  if (!find(NEXT_CONFIGS))
    todo.push(
      `next.config: this Next app has no next config, so the capture's build folder has no place: add next.config.mjs exporting a config ` +
        `that sets distDir: process.env.CANVAS_BUILD_DIR || ".next" on a line of its own ending in // ${LOCAL_MARK}. Without it a capture ` +
        `build overwrites .next and stops the dev server`,
    );
  const config = find(NEXT_CONFIGS);
  const typescript = Boolean(config && /\.ts$/.test(config));
  apply(
    config,
    /CANVAS_BUILD_DIR/,
    (text) => (/\bdistDir\b/.test(text) ? null : withBuildDir(text, { typescript })),
    `make the build folder come from the environment, distDir: process.env.CANVAS_BUILD_DIR || ".next", on a line of its own inside the ` +
      `exported config, ending in // ${LOCAL_MARK}. Without it a capture build overwrites .next and stops the dev server`,
  );
  const major = nextMajor(target);
  if (major > 0 && major < 15)
    apply(
      config,
      KEPT_NAMES_SET,
      (text) => (/\bswcMinify\b/.test(text) ? null : withKeptNames(text, { typescript })),
      `keep component names in the canvas's own build, ${KEPT_NAMES_LINE.replace(` // ${LOCAL_MARK}`, "")}, on a line of its own inside the ` +
        `exported config, ending in // ${LOCAL_MARK} (the config sets swcMinify already: make it false when CANVAS_BUILD_DIR is set). ` +
        `Without it a capture of a production build cannot tell which part drew what`,
    );
  apply(
    find(["tsconfig.json"]),
    { test: (text) => CANVAS_TYPES.every((one) => text.includes(`"${one}"`)) },
    withCanvasTypes,
    `add ${CANVAS_TYPES.map((one) => `"${one}"`).join(" and ")} to include, each on a line of its own ending in // ${LOCAL_MARK}, so a capture build never rewrites the file`,
  );
  return { written, marked, manual, todo };
}

/* ------------------------------------------------------------------ an adapter's lines in the team's files */

/**
 * The one-line mark for a file's syntax, put at the end of a canvas line: `/* ... *\/` in an Xcode project file and a stylesheet,
 * `<!-- ... -->` in markup (XML, HTML, property lists, storyboards), `#` in YAML, TOML, properties, Ruby, Python and shell files, and
 * `//` everywhere else (Swift, Kotlin, Gradle, Dart, JavaScript, TypeScript). The overlay reads every one of them (`lineKind`).
 */
export function markFor(file) {
  const base = path.posix.basename(String(file).split(path.sep).join("/"));
  if (/\.(?:pbxproj|css|scss|less)$/i.test(base)) return `/* ${LOCAL_MARK} */`;
  if (/\.(?:xml|html?|plist|storyboard|xib|xcscheme|entitlements)$/i.test(base)) return `<!-- ${LOCAL_MARK} -->`;
  if (/\.(?:ya?ml|toml|properties|rb|py|sh|cfg|ini|podspec)$/i.test(base) || /^(?:Podfile|Gemfile|Makefile|Fastfile|\.[\w.-]*ignore)$/.test(base)) return `# ${LOCAL_MARK}`;
  return `// ${LOCAL_MARK}`;
}

/** Which lines of a text the overlay keeps local: a marked line, a begin or end line, and every line between them. */
function keptLocal(lines) {
  let open = false;
  return lines.map((line) => {
    const kind = lineKind(line.replace(/\r?\n$/, ""));
    if (kind === "begin") open = true;
    if (kind === "end") {
      open = false;
      return true;
    }
    return open || kind === "begin" || kind === "local";
  });
}

/**
 * A file's canvas lines marked again after a tool wrote the file anew and dropped every comment it did not write (Xcode does this
 * to a project file whenever the project is changed in it). A line is marked again when it matches `canvasLine`, has no mark and is
 * kept by no block, and the team's committed version does not hold it (that one is the team's text, whatever it names). Returns
 * `{ text, marked }`, `marked` as `{ file, line, text }`.
 */
export function markAgain(text, committed, canvasLine, file) {
  const have = new Set(linesOf(committed ?? "").map((line) => line.trim()));
  const lines = text.split("\n");
  const kept = keptLocal(lines);
  const marked = [];
  const out = lines.map((line, at) => {
    const bare = line.replace(/\r$/, "");
    if (kept[at] || bare.trim() === "" || lineKind(bare) !== null || have.has(bare.trim())) return line;
    canvasLine.lastIndex = 0;
    if (!canvasLine.test(bare)) return line;
    marked.push({ file, line: at + 1, text: bare.trim() });
    return `${bare.replace(/\s+$/, "")} ${markFor(file)}${line.endsWith("\r") ? "\r" : ""}`;
  });
  return { text: out.join("\n"), marked };
}

/**
 * Why `after` is not `before` with canvas lines added, or null when it is: every line of `before` is still there, unchanged and in
 * order, and every line added is one the overlay keeps local (a marked line, or a line of a begin ... end block). A team line
 * changed or removed would be carried by a commit, and so would an added line without its mark.
 */
export function addedLinesProblem(before, after) {
  const a = splitLines(before);
  const b = splitLines(after);
  const regions = changedRegions(a, b);
  if (regions === null) return "the file is too large to compare line by line";
  const kept = keptLocal(b);
  for (const region of regions) {
    if (region.aTo > region.aFrom) return `it changes the team's line ${region.aFrom + 1}`;
    for (let at = region.bFrom; at < region.bTo; at += 1)
      if (!kept[at]) return `line ${at + 1} (${JSON.stringify(b[at].replace(/\r?\n$/, "").trim())}) would be committed: it ends in no ${LOCAL_MARK} mark`;
  }
  return null;
}

/** Does the file's text already hold an adapter line (`has`: a pattern or a function of the text)? */
const holds = (entry, text) => {
  if (typeof entry.has === "function") return Boolean(entry.has(text));
  entry.has.lastIndex = 0;
  return entry.has.test(text);
};

/**
 * An adapter's lines in the team's files (`localLines` of its install plan, see in-project.mjs), each written as added, marked
 * lines only, as `writeSeams` writes the canvas's own. Per entry `{ file, has, add, todo, canvasLine }`: lines `canvasLine` matches
 * that lost their mark are marked again first (`markAgain`); then, unless `has` finds the line there already, `add(text)` gives the
 * file with it. A file that is not there, or an `add` that finds no place (null, or the text unchanged), is a to-do (`todo`). A
 * result that is not added, marked lines only (`addedLinesProblem`) is not written and is named in `refused`, with `label` saying
 * whose line it is. Returns `{ written, marked, todo, refused }`, `marked` as `{ file, count }`.
 */
export function writeLocalLines(target, entries, { label = "platform" } = {}) {
  const out = { written: [], marked: [], todo: [], refused: [] };
  for (const entry of entries) {
    const rel = entry.file;
    const file = path.join(target, rel);
    if (!existsSync(file)) {
      out.todo.push(`${rel}: ${entry.todo}`);
      continue;
    }
    let text = readFileSync(file, "utf8");
    if (entry.canvasLine) {
      const again = markAgain(text, committedText(target, rel), entry.canvasLine, rel);
      if (again.marked.length > 0) {
        text = again.text;
        writeFileSync(file, text);
        out.marked.push({ file: rel, count: again.marked.length });
      }
    }
    if (holds(entry, text)) continue;
    const next = entry.add(text);
    if (typeof next !== "string" || next === text) {
      out.todo.push(`${rel}: ${entry.todo}`);
      continue;
    }
    const problem = addedLinesProblem(text, next);
    if (problem) {
      out.refused.push(`${rel}: the ${label} support's line for this file is not written, because ${problem}`);
      continue;
    }
    writeFileSync(file, next);
    out.written.push(rel);
  }
  return out;
}

/**
 * What `check-install.mjs` says about an adapter's lines: a file that is there and lacks its line (`has`), and a canvas line that
 * lost its mark (`markAgain`, which a commit would carry). Returns `{ missing, unmarked }`, one line each.
 */
export function localLineProblems(target, entries) {
  const missing = [];
  const unmarked = [];
  for (const entry of entries) {
    const file = path.join(target, entry.file);
    if (!existsSync(file)) continue;
    const text = readFileSync(file, "utf8");
    if (entry.canvasLine)
      for (const one of markAgain(text, committedText(target, entry.file), entry.canvasLine, entry.file).marked)
        unmarked.push(
          `${one.file}:${one.line} is the canvas's line without the ${LOCAL_MARK} mark, as when a tool rewrites the file, so a commit would ` +
            `carry it: run install-canvas.mjs, which marks it again: ${one.text.slice(0, 80)}`,
        );
    if (!holds(entry, text)) missing.push(`${entry.file} is missing the canvas's line: ${entry.todo}: run install-canvas.mjs`);
  }
  return { missing, unmarked };
}

/* ------------------------------------------------------------------ an older install's leftovers */

/**
 * What an older install left in the team's files, taken out before the seams are written, so an upgrade needs no hand fix: setup
 * written into tracked files without the marker (an ignore block, a linter exclusion, a Tailwind setup for a stylesheet of the
 * canvas's own, a build folder and its comments, the types the capture build added, Playwright among the team's dependencies) and
 * new files beside them (an attributes file). The canvas needs only its marked seam lines, so these are leftovers a commit would
 * carry.
 *
 * A change is the canvas's when it is one region of the file against its committed version in which every added line is canvas
 * text (`CANVAS_LINE`), a comment or a blank line, a line under a comment that names the canvas (the old "DELETE WITH" lines that
 * say what they cover), or a team line again with only its trailing comma changed by the lines added after it. Only setup files are
 * judged (ignore and attribute files, JSON, YAML, TOML, tool configs); app code is never rewritten here. A region the canvas owns is
 * put back to the team's lines, which drops the old seam lines too: `writeSeams` adds them again, marked, where they belong. A
 * region that also holds a local line of the user's own is left alone. In a shared canvas the ignore and attribute files are the
 * canvas's to keep and are not touched, and linter exclusions are the team's call, so only the lines a push would refuse go.
 *
 * In package.json, Playwright added for a local canvas (it loads from the skill) and Tailwind added only for the old
 * stylesheet go too; when package.json is then the team's file again, its lockfile is put back with it. A new file outside the
 * canvas folders that holds only canvas lines is removed in a local canvas. Every file changed or removed is copied first, as it
 * was, to `design-canvas/rounds/older-install/`. Returns `{ changed, removed, manual, playwright }`: the files put back, the files
 * removed, one line each for what could not be done safely, and the Playwright version the team's package.json had for the canvas.
 */
export const OLDER_COPIES = "design-canvas/rounds/older-install";
const SETUP_FILE = /(?:^|\/)(?:\.[\w.-]*ignore|\.gitattributes|[^/]+\.(?:json|jsonc|ya?ml|toml)|[\w.-]+\.config\.[cm]?[jt]s|\.[\w-]+rc(?:\.[\w]+)?)$/;
const TSCONFIG = /(?:^|\/)tsconfig\.json$/;
const PATTERN_FILE = /(?:^|\/)(?:\.[\w.-]*ignore|\.gitattributes)$/;
const COMMENT_START = /^\s*(?:\/\/|#|\/\*|\*|<!--|\{\s*\/\*)/;
const LOCKFILES = ["pnpm-lock.yaml", "package-lock.json", "yarn.lock", "bun.lock"];
const DEP_KEYS = ["dependencies", "devDependencies", "optionalDependencies"];
const TAILWIND = ["tailwindcss", "@tailwindcss/postcss", "@tailwindcss/vite", "@tailwindcss/cli"];

const bare = (line) => line.replace(/\r?\n$/, "");
const escapeRe = (text) => text.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");

/**
 * The regions where `b` differs from `a`, as `{ aFrom, aTo, bFrom, bTo }` (line indexes, ends excluded), or null when the files are
 * too far apart to compare cheaply. Lines are compared without their endings.
 */
export function changedRegions(a, b) {
  const x = a.map(bare);
  const y = b.map(bare);
  let head = 0;
  while (head < x.length && head < y.length && x[head] === y[head]) head += 1;
  let tail = 0;
  while (tail < x.length - head && tail < y.length - head && x[x.length - 1 - tail] === y[y.length - 1 - tail]) tail += 1;
  const n = x.length - head - tail;
  const m = y.length - head - tail;
  if (n * m > 4_000_000) return null;
  const same = (i, j) => x[head + i] === y[head + j];
  const table = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i -= 1) for (let j = m - 1; j >= 0; j -= 1) table[i][j] = same(i, j) ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1]);
  const regions = [];
  let open = null;
  let i = 0;
  let j = 0;
  const close = () => {
    if (open) regions.push({ ...open, aTo: head + i, bTo: head + j });
    open = null;
  };
  while (i < n || j < m) {
    if (i < n && j < m && same(i, j)) {
      close();
      i += 1;
      j += 1;
      continue;
    }
    open ??= { aFrom: head + i, bFrom: head + j };
    if (j < m && (i >= n || table[i][j + 1] >= table[i + 1][j])) j += 1;
    else i += 1;
  }
  close();
  return regions;
}

/* The build seams a config file keeps (the build folder and the capture's types), and a line without its marker. */
const BUILD_SEAMS = [BUILD_DIR_SHAPE, TYPES_SHAPE];
const withoutMark = (line) => line.replace(/\s*(?:\/\/|#|\{\s*\/\*|\/\*|<!--)\s*design-canvas:local\s*(?:\*\/\s*\}?|-->)?\s*$/, "");

/**
 * Is this region the canvas's to put back: `true`, `false`, or "own" when it holds a local line of the user's own (a marked line
 * that is not a seam line or a comment, or a block). `extra` says which other lines count as canvas text in this file.
 */
export function canvasRegion(added, removed, extra = () => false) {
  const team = new Set(removed.map((line) => bare(line).trim().replace(/,$/, "")));
  let under = false;
  let canvas = false;
  for (const raw of added) {
    const line = bare(raw);
    const kind = lineKind(line);
    if (kind === "begin" || kind === "end" || kind === "handoff") return "own";
    if (kind === "local") {
      const without = withoutMark(line);
      if (!SEAM_SHAPES.some((shape) => shape.test(without)) && without.trim() !== "") return "own";
    }
    if (line.trim() === "") {
      under = false;
      continue;
    }
    const comment = COMMENT_START.test(line);
    if (CANVAS_LINE.test(line) || extra(line)) {
      canvas = true;
      if (comment) under = true;
      continue;
    }
    if (comment || under || team.has(line.trim().replace(/,$/, ""))) continue;
    return false;
  }
  return canvas;
}

/** A dependency named in one of package.json's dependency lists. */
const hasDep = (pkg, name) => DEP_KEYS.some((key) => pkg?.[key]?.[name] !== undefined);
const depOf = (pkg, name) => DEP_KEYS.map((key) => pkg?.[key]?.[name]).find((one) => one !== undefined);
const parse = (text) => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};

export function cleanOlder(target, { local = true } = {}) {
  const out = { changed: [], removed: [], manual: [], playwright: null };
  const git = (...args) => spawnSync("git", ["-C", target, ...args], { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
  if (git("rev-parse", "--verify", "--quiet", "HEAD").status !== 0) return out;
  const raw = ["-c", "filter.design-canvas-local.clean=cat", "-c", "core.quotePath=false"];
  const list = (run) => (run.status === 0 ? run.stdout.split("\0").filter((file) => file && !inCanvas(file)) : []);
  const changed = list(git(...raw, "diff", "HEAD", "--name-only", "--relative", "--no-renames", "-z"));
  const headText = (rel) => {
    const run = git("show", `HEAD:./${rel}`);
    return run.status === 0 ? run.stdout : null;
  };
  const keepCopy = (rel) => {
    const copy = path.join(target, OLDER_COPIES, rel);
    if (existsSync(copy)) return;
    mkdirSync(path.dirname(copy), { recursive: true });
    copyFileSync(path.join(target, rel), copy);
  };
  const putBack = (rel, text) => {
    keepCopy(rel);
    writeFileSync(path.join(target, rel), text);
    out.changed.push(rel);
  };
  /* Which lines a push refuses in a shared canvas: what it keeps local in every mode. */
  const sharedRefuses = (rel, line) => Boolean(forbiddenIn(rel, line)) || /\.next-canvas/.test(line);
  const judged = (rel) => SETUP_FILE.test(rel) && (local || !PATTERN_FILE.test(rel));

  /** The working text with every region the canvas owns put back to the team's lines, or null when nothing changed. */
  const cleaned = (rel, head, work, extra) => {
    const a = splitLines(head);
    const b = splitLines(work);
    const regions = changedRegions(a, b);
    if (regions === null) return null;
    let next = b.slice();
    let touched = false;
    for (const region of [...regions].reverse()) {
      const added = b.slice(region.bFrom, region.bTo);
      const removed = a.slice(region.aFrom, region.aTo);
      /* tsconfig.json as a build rewrote it: the same entries laid out again. The capture build is what rewrites it. */
      const squash = (lines) => lines.map(bare).join("").replace(/\s+/g, "");
      if (TSCONFIG.test(rel) && added.length > 0 && squash(added) === squash(removed)) {
        next.splice(region.bFrom, region.bTo - region.bFrom, ...removed);
        touched = true;
        continue;
      }
      if (canvasRegion(added, removed, extra) !== true) continue;
      /* Only marked lines added: current seams, already as they should be. */
      if (removed.length === 0 && added.every((line) => lineKind(bare(line)) === "local")) continue;
      if (!local && !added.some((line) => sharedRefuses(rel, bare(line)) || extra(bare(line)))) continue;
      /* A seam line of the current shape stays, ahead of the team's lines and ending in a comma, so it still parses in a list or an
         object: some files have no place `writeSeams` could add it again (a config wrapped in a function call). It is marked there. */
      const seams = added
        .filter((line) => !COMMENT_START.test(line) && BUILD_SEAMS.some((shape) => shape.test(withoutMark(bare(line)))))
        .map((line) => {
          const text = withoutMark(bare(line));
          const ending = line.slice(bare(line).length) || "\n";
          return `${text.endsWith(",") ? text : `${text},`}${ending}`;
        });
      next.splice(region.bFrom, region.bTo - region.bFrom, ...seams, ...removed);
      touched = true;
    }
    if (!touched) return null;
    let text = next.join("");
    /* The last line of the team's version may have had no line ending; a region that ended the file keeps the team's ending. */
    if (head.endsWith("\n") === false && text === `${head}\n`) text = head;
    return text;
  };

  for (const rel of changed.filter((one) => judged(one) && path.posix.basename(one) !== "package.json" && !LOCKFILES.includes(path.posix.basename(one)))) {
    const head = headText(rel);
    const file = path.join(target, rel);
    if (head === null || !existsSync(file)) continue;
    const next = cleaned(rel, head, readFileSync(file, "utf8"), () => false);
    if (next !== null) putBack(rel, next);
  }

  /* package.json, after the configs: Tailwind is the canvas's only when nothing outside the canvas uses it once they are clean. */
  const pkgRel = "package.json";
  if (changed.includes(pkgRel)) {
    const head = headText(pkgRel);
    const work = readFileSync(path.join(target, pkgRel), "utf8");
    const headPkg = parse(head ?? "");
    const workPkg = parse(work);
    if (headPkg && workPkg) {
      const names = [];
      if (local && hasDep(workPkg, "playwright") && !hasDep(headPkg, "playwright")) names.push("playwright");
      const tailwind = TAILWIND.filter((name) => hasDep(workPkg, name) && !hasDep(headPkg, name));
      if (tailwind.length > 0 && !TAILWIND.some((name) => hasDep(headPkg, name)) && !usesTailwindOutsideCanvas(target)) names.push(...tailwind);
      if (names.length > 0) {
        const dep = new RegExp(`^\\s*"(?:${names.map(escapeRe).join("|")})"\\s*:\\s*"[^"]*"\\s*,?\\s*$`);
        const next = cleaned(pkgRel, head, work, (line) => dep.test(line));
        const after = parse(next ?? work);
        const left = names.filter((name) => hasDep(after, name));
        if (next !== null) putBack(pkgRel, next);
        if (left.length > 0) out.manual.push(`package.json: take ${left.map((name) => `"${name}"`).join(", ")} out of its dependencies (an older install added ${left.length === 1 ? "it" : "them"} for the canvas), then run the project's install`);
        if (names.includes("playwright") && !left.includes("playwright")) out.playwright = String(depOf(workPkg, "playwright"));
        /* The lockfile follows package.json: once that is the team's file again, so is the lockfile. */
        if (next !== null)
          for (const lock of LOCKFILES.filter((one) => changed.includes(one))) {
            if (next === head) {
              const lockHead = headText(lock);
              if (lockHead !== null) putBack(lock, lockHead);
            } else out.manual.push(`${lock}: run the project's install so the lockfile drops what package.json no longer lists (${names.join(", ")})`);
          }
      }
    }
  }

  /* New files outside the canvas folders that hold only canvas lines, which git would add: removed, in a local canvas. */
  if (local)
    for (const rel of list(git("ls-files", "-o", "--exclude-standard", "-z"))) {
      if (!SETUP_FILE.test(rel)) continue;
      const file = path.join(target, rel);
      let text;
      try {
        text = readFileSync(file, "utf8");
      } catch {
        continue;
      }
      if (text.length > 64 * 1024 || canvasRegion(splitLines(text), []) !== true) continue;
      keepCopy(rel);
      rmSync(file);
      out.removed.push(rel);
    }
  return out;
}

/** Does a file outside the canvas folders use Tailwind: a stylesheet with its directives, or a build config that loads it? */
function usesTailwindOutsideCanvas(target) {
  const run = spawnSync(
    "git",
    ["-C", target, "grep", "-l", "-I", "--untracked", "-E", "-e", "@tailwind\\b", "-e", "@import\\s+[\"']tailwindcss", "-e", "tailwindcss", "--", "*.css", "*.scss", "postcss.config.*", "tailwind.config.*", "vite.config.*"],
    { encoding: "utf8" },
  );
  return run.status === 0 && run.stdout.split("\n").some((file) => file && !inCanvas(file));
}

/** The test-runner guard an older starter's `canvasPinsAllowed()` lacks, added as its first line, or null when it has it or no place. */
export const PINS_GUARD = 'if (process.env.NODE_ENV === "test" || process.env.VITEST || process.env.JEST_WORKER_ID) return false;';
export function withPinsGuard(text) {
  if (/VITEST|JEST_WORKER_ID/.test(text)) return null;
  const lines = text.split("\n");
  const at = lines.findIndex((line) => /\bfunction canvasPinsAllowed\b[^{]*\{\s*$/.test(line));
  if (at < 0) return null;
  lines.splice(at + 1, 0, `${indentOf(lines[at + 1], `${indentOf(lines[at], "")}  `)}${PINS_GUARD}`);
  return lines.join("\n");
}

/* ------------------------------------------------------------------ the canvas's Claude Code hook entries */

/** The text an older install's hook entry runs (`design-canvas/hook.mjs`, a copy inside the project). */
export const OLDER_HOOK_MARK = "design-canvas/hook.mjs";
/** The hook files an even older install wired in one entry each. */
export const RETIRED_HOOK_MARKS = ["design-canvas/checks-hook.mjs", "design-canvas/reminder-hook.mjs", "design-canvas/recapture.mjs"];
/** The comment every entry this version writes ends with, so it is found again whatever folder the skill is in. */
export const HOOK_TAG = "design-canvas hook";

const shellQuote = (text) => `'${String(text).replace(/'/g, `'\\''`)}'`;
const doubleQuoted = (text) => `"${String(text).replace(/[\\"$`]/g, "\\$&")}"`;

/**
 * The command of every hook entry: the skill's own `tool/hook.mjs`, by the absolute path it has on this machine (`hookFile`), with
 * the project the event came from. Claude Code can be started in a subfolder of the project, so `$CLAUDE_PROJECT_DIR` is tried
 * first, then the git top level of it; the first one that holds a `design-canvas/` folder is the project. A checkout without the
 * canvas, a skill folder that moved, or no node: exit 0. A hook that fails must never block an edit, so every way out is exit 0:
 * node's stderr is dropped and its exit code ignored. What the hook prints on stdout still reaches Claude Code.
 */
export function hookCommand(hookFile) {
  const script =
    `command -v node >/dev/null 2>&1 || exit 0; f=${doubleQuoted(hookFile)}; [ -f "$f" ] || exit 0; ` +
    `for d in "$CLAUDE_PROJECT_DIR" "$(git -C "$CLAUDE_PROJECT_DIR" rev-parse --show-toplevel 2>/dev/null)"; do ` +
    `if [ -n "$d" ] && [ -d "$d/design-canvas" ]; then node "$f" --project "$d" 2>/dev/null; exit 0; fi; done; exit 0 # ${HOOK_TAG}`;
  return `sh -c ${shellQuote(script)}`;
}

/** Is this hook command one of the canvas's: this version's, an older install's, or a retired one? */
export const isCanvasHook = (command) =>
  typeof command === "string" && (command.includes(HOOK_TAG) || [OLDER_HOOK_MARK, ...RETIRED_HOOK_MARKS].some((mark) => command.includes(mark)));

/** Is this hook command the canvas's current entry or an older install's (the ones that still run the hook)? */
export const runsCanvasHook = (command) => typeof command === "string" && (command.includes(HOOK_TAG) || command.includes(OLDER_HOOK_MARK));

/** The hook file a command of this version names, or null (an older entry, or another hook). */
export function hookFileOf(command) {
  if (typeof command !== "string" || !command.includes(HOOK_TAG)) return null;
  const found = /f="((?:[^"\\]|\\.)*)"/.exec(command.replace(/'\\''/g, "'"));
  return found ? found[1].replace(/\\(.)/g, "$1") : null;
}
