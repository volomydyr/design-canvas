/**
 * design-canvas: what git ignores of the canvas's scratch, asked of git and never read off a file.
 *
 * A project may ignore canvas files through `.gitignore`, its exclude list (`.git/info/exclude`) or a global excludes file, so
 * whether a path is ignored is git's to say. `git check-ignore` answers it with the source file and the pattern, and both the
 * installer and `check-install.mjs` use that answer, so they cannot disagree.
 *
 * The question is asked of sample paths under each ignored folder (`design-canvas/comments/x`, `design-canvas/review/x/y`), not of
 * patterns, because a project may cover the same files with different patterns. `--no-index` asks about the patterns alone, so a
 * committed file does not read as "not ignored". With `-v` git names the source of each answer: a `.gitignore` is the tracked kind,
 * anything else (the exclude list, a global file) keeps canvas files local.
 *
 * Outside a git checkout `askGit` says so and the callers read the lines of `.gitignore` instead.
 *
 * A local canvas, the default (`canvasMode`), is excluded whole through the repository's exclude list, so its scratch is ignored with
 * it and `.gitignore` is never written. The scratch lines below matter for a canvas that is shared through git.
 *
 * DELETE WITH: the design-canvas/ folder's installer.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";

import { platformOf } from "../tool/stack.mjs";

/**
 * What the installer ignores, as the line it writes and a path that line must cover. `what` says in words what the path is, for the
 * failure that names it.
 */
export const IGNORE_RULES = [
  { line: "design-canvas/comments/", probe: "design-canvas/comments/x", what: "the reviewer's comments" },
  { line: "design-canvas/comments.json", probe: "design-canvas/comments.json", what: "the reviewer's comments file" },
  { line: "design-canvas/auth-state.json", probe: "design-canvas/auth-state.json", what: "the saved login session, which holds live tokens" },
  { line: "design-canvas/review/*/", probe: "design-canvas/review/x/y", what: "the share pages built for the team" },
  { line: "design-canvas/rounds/", probe: "design-canvas/rounds/x", what: "what a round leaves behind" },
];

/**
 * The canvas's build folder: the iPhone app's simulator build, its build log and the copy of the app's data container the capture
 * restores between frames (tool/ios/sandbox.mjs), which holds the person's own sign-in (cookies, preferences, caches). It is kept
 * out of git through the repository's exclude list in every mode (`excludeCanvas`), never a `.gitignore` line, so a web project's
 * `.gitignore` is what it was, and `check-install.mjs` fails a checkout where git would take it (`secretProblems`).
 */
export const BUILD_RULE = Object.freeze({ line: "design-canvas/.build/", probe: "design-canvas/.build/x", what: "the canvas's builds and the app's copied data, sign-in included" });

/**
 * What a platform adds to `IGNORE_RULES`: a React Native app's canvas part finds the canvas server through a file serve.mjs writes
 * with this machine's port, which is never a teammate's.
 */
const PLATFORM_RULES = {
  "react-native": [{ line: "design-canvas/generated/canvas-server.ts", probe: "design-canvas/generated/canvas-server.ts", what: "the canvas server's port on this machine" }],
};

/** The ignore lines a project needs: `IGNORE_RULES`, and its platform's own (none for a web app, so a Next project's are today's). */
export const ignoreRulesFor = (target) => [...IGNORE_RULES, ...(PLATFORM_RULES[platformOf(target)?.platform] ?? [])];

/**
 * What a teammate needs to open the same canvas, as a path each, with the file types the tools really write (a project rule such as
 * `*.png` or `shots/` hides pictures as surely as a canvas line does). A local canvas (the default, `canvasMode`) keeps every one of
 * them out of git, and `check-install.mjs` fails one that git would take (`localProblems`). A shared canvas commits them: ignored
 * through a `.gitignore`, which every clone shares, it is a canvas that only the person who captured it can see, and the check fails;
 * ignored through the repository's exclude list or a global file, it is that checkout's choice, and the check says so.
 */
export const SHARED = [
  { probe: "design-canvas/core/types.ts", what: "the core files the app compiles" },
  { probe: "design-canvas/project/flows.ts", what: "the declaration" },
  { probe: "design-canvas/shots/x/x.webp", what: "the captured screens" },
  { probe: "design-canvas/shots/x/manifest.json", what: "the capture manifest" },
  { probe: "design-canvas/shots/_system/x/x.png", what: "the Design System tab's pictures" },
  { probe: "design-canvas/evidence/x/x.png", what: "the evidence screenshots" },
  { probe: "design-canvas/settings.json", what: "the tools' settings" },
  { probe: "app/design-canvas/system/x/page.tsx", what: "the Design System specimen page" },
];

/** The names in a folder, hidden ones left out. */
const namesIn = (dir) => readdirSync(dir).filter((name) => !name.startsWith("."));
/**
 * A root `app` that holds nothing but the canvas's own routes, beside a `src/app` that holds the project's pages, as an older
 * install could leave it. Next serves the root `app` and ignores `src/app`, so the project's pages disappear.
 */
export const canvasOnlyRootApp = (target) => {
  const root = path.join(target, "app");
  if (!existsSync(path.join(target, "src", "app")) || !existsSync(root)) return false;
  const api = path.join(root, "api");
  return namesIn(root).every((name) => name === "design-canvas" || name === "api") && (!existsSync(api) || namesIn(api).every((name) => name === "design-canvas"));
};
/** The platforms whose apps have no App Router folder: the canvas writes no page or route into them. */
const NO_APP_ROUTER = new Set(["ios", "android", "flutter"]);

/**
 * The project's App Router folder: `src/app` when the project keeps it there and has no root `app` of its own (Next ignores
 * `src/app` when a root `app` exists), else `app`. The route stubs go in it, and the paths below that name `app/` are read inside it.
 * Null for an iPhone, Android or Flutter app, which has none (an Android app's `app/` is its Gradle module). A React Native app in a
 * workspace of a monorepo keeps its Expo Router folder inside that workspace, found by the rule its option route is written by
 * (`nativeOptionRoute` in option-lint.mjs).
 */
export const appDir = (target) => {
  const found = platformOf(target);
  if (found && NO_APP_ROUTER.has(found.platform)) return null;
  if (found?.platform === "react-native" && found.appDir !== ".") {
    const workspace = path.join(target, found.appDir);
    return `${found.appDir}/${existsSync(path.join(workspace, "src", "app")) && !existsSync(path.join(workspace, "app")) ? "src/app" : "app"}`;
  }
  return existsSync(path.join(target, "src", "app")) && (!existsSync(path.join(target, "app")) || canvasOnlyRootApp(target)) ? "src/app" : "app";
};
/** A path written for a root `app/`, moved into the project's own App Router folder; null when the project has none. */
const inApp = (target, rel, app = appDir(target)) => (!/^app\//.test(rel) ? rel : app === null ? null : rel.replace(/^app\//, `${app}/`));

/** Where the canvas's files are in the project. */
export const canvasPaths = (target) => {
  const app = appDir(target);
  return ["design-canvas", "app/design-canvas", "app/api/design-canvas"].map((one) => inApp(target, one, app)).filter(Boolean);
};

/**
 * Ask git whether it ignores each sample path, and through which file. Returns `{ git: false }` outside a git checkout (or when git
 * cannot answer), else `{ git: true, prefix, rules, shared, build }`: `rules` is `ignoreRulesFor(target)` with `ignored` (true or false), `source`
 * (the file that ignores it, resolved, or null), `pattern` (the line that does it, as `<file>:<line>: <pattern>`) and
 * `viaGitignore` (true when that file is a `.gitignore`) added to each; `shared` is the same answer for `SHARED` and `build` for
 * `BUILD_RULE`; `prefix` is where
 * the target sits inside the repository (empty at its root), which an exclude pattern that has a slash in it needs, because such a
 * pattern is anchored at the top of the repository.
 */
export function askGit(target) {
  const run = (...args) => spawnSync("git", ["-C", target, ...args], { encoding: "utf8" });
  const inside = run("rev-parse", "--is-inside-work-tree");
  if (inside.status !== 0 || inside.stdout.trim() !== "true") return { git: false };
  const app = appDir(target);
  const shared = SHARED.map((one) => ({ ...one, probe: inApp(target, one.probe, app) })).filter((one) => one.probe !== null);
  const rules = ignoreRulesFor(target);
  const probes = [...rules.map((rule) => rule.probe), ...shared.map((one) => one.probe), BUILD_RULE.probe];
  /* `-n` makes git print a line for the paths it does NOT ignore too (`::<tab>path`), so every probe has an answer. Exit 0 says some
     were ignored and 1 that none was; anything else is git unable to answer, which is "not a checkout" to the callers. */
  const asked = run("check-ignore", "-v", "-n", "--no-index", "--", ...probes);
  if (asked.status !== 0 && asked.status !== 1) return { git: false };
  const top = run("rev-parse", "--show-toplevel").stdout.trim() || target;
  const answers = new Map();
  for (const line of asked.stdout.split("\n")) {
    const tab = line.lastIndexOf("\t");
    if (tab < 0) continue;
    const found = /^(.*?):(\d+):(.*)$/.exec(line.slice(0, tab));
    /* A pattern that starts with `!` is the rule that re-includes the path: not ignored. */
    const ignored = Boolean(found) && !found[3].startsWith("!");
    const source = ignored ? (path.isAbsolute(found[1]) ? found[1] : path.resolve(top, found[1])) : null;
    answers.set(line.slice(tab + 1), {
      ignored,
      source,
      pattern: ignored ? `${found[1]}:${found[2]}: ${found[3]}` : null,
      viaGitignore: ignored && path.basename(source) === ".gitignore",
    });
  }
  const of = (probe) => answers.get(probe) ?? { ignored: false, source: null, pattern: null, viaGitignore: false };
  return {
    git: true,
    prefix: run("rev-parse", "--show-prefix").stdout.trim(),
    rules: rules.map((rule) => ({ ...rule, ...of(rule.probe) })),
    shared: shared.map((one) => ({ ...one, ...of(one.probe) })),
    build: { ...BUILD_RULE, ...of(BUILD_RULE.probe) },
  };
}

/** What must never be committed, by its ignore line: the reviewer's comments, the saved session (live tokens), the build folder. */
export const SECRET_LINES = ["design-canvas/comments/", "design-canvas/comments.json", "design-canvas/auth-state.json"];
const SECRET_FILE = /(?:^|\/)design-canvas\/(?:comments\/|comments\.json$|auth-state\.json$|\.build\/)/;

/**
 * The failures a commit could carry a secret through, from `askGit`'s answer and the canvas files git tracks (`trackedCanvas`):
 * one per secret path git does not ignore, and one naming the tracked ones, since an ignore line does not stop a commit of a
 * tracked file. Pure, for the tests; `check-install.mjs` fails on each, in every mode.
 */
export function secretProblems(asked, tracked = []) {
  if (!asked.git) return [];
  const failures = [];
  for (const rule of asked.rules.filter((one) => SECRET_LINES.includes(one.line)))
    if (!rule.ignored)
      failures.push(
        `git does not ignore ${rule.probe} (${rule.what}): add ${asked.prefix}${rule.line} to .gitignore, which install-canvas.mjs does, ` +
          `or to this repository's exclude list when the project keeps canvas files local`,
      );
  if (asked.build && !asked.build.ignored)
    failures.push(
      `git would take ${asked.prefix}${asked.build.probe} (${asked.build.what}) on a commit: run install-canvas.mjs, which keeps ` +
        `/${asked.prefix}${BUILD_RULE.line} in the repository's exclude list`,
    );
  const secret = tracked.filter((file) => SECRET_FILE.test(file));
  if (secret.length > 0)
    failures.push(
      `git tracks ${secret.slice(0, 3).join(", ")}${secret.length > 3 ? `, and ${secret.length - 3} more` : ""}, the reviewer's comments, the saved ` +
        `session (which holds live tokens) or the canvas's build folder (the app's copied data), so a commit carries them although they are ignored: ` +
        `git rm -r --cached -- ${secret.map((one) => JSON.stringify(one)).join(" ")} and commit that`,
    );
  return failures;
}

/**
 * Whether a teammate sees the canvas this checkout sees, decided from `askGit`'s answers. Pure, for the tests.
 * A shared path ignored through a `.gitignore` is a failure, naming the line. Ignored through anything else, it is a note naming
 * the source: the project, or this machine, keeps it local on purpose, and the check respects that.
 */
export function sharingProblems(asked) {
  const failures = [];
  const notes = [];
  if (!asked.git) return { failures, notes };
  const ignored = asked.shared.filter((one) => one.ignored);
  for (const one of ignored.filter((one) => one.viaGitignore))
    failures.push(
      `git ignores ${asked.prefix}${one.probe} (${one.what}) through ${one.pattern}, so a teammate who clones or pulls does not get it ` +
        `and sees a different canvas: remove that line, or move it to the repository's exclude list to keep it local on purpose`,
    );
  const local = ignored.filter((one) => !one.viaGitignore);
  for (const source of [...new Set(local.map((one) => one.source))])
    notes.push(
      `kept local through ${source}: ${local.filter((one) => one.source === source).map((one) => one.what).join(", ")}. ` +
        "A teammate who clones the project does not get them",
    );
  return { failures, notes };
}

/** A local canvas: every path a teammate would need is kept out of git, or one failure names what git would take. */
export function localProblems(asked) {
  if (!asked.git) return [];
  return asked.shared
    .filter((one) => !one.ignored)
    .map(
      (one) =>
        `git does not ignore ${asked.prefix}${one.probe} (${one.what}), so it could be committed although this canvas stays on this machine: ` +
        "run install-canvas.mjs, which keeps the canvas in the repository's exclude list",
    );
}

/**
 * What the installer does about `.gitignore`, decided from git's answers:
 *   `covered`  git ignores every path already, through whatever: leave `.gitignore` alone, whatever its text says.
 *   `local`    some path is ignored through a source that is not a `.gitignore` (the repository's exclude list, a global file): the
 *              project keeps canvas files local, so `.gitignore` is never touched; `missing` names the paths git does not ignore yet
 *              and `exclude` the file that already ignores the others, which is where to add them (the installer writes only inside
 *              `--target`, so it names the file and never edits one).
 *   `append`   the project ignores through `.gitignore`, or through nothing yet: append the lines git still misses, and only those
 *              the file does not already say (a line that is there and does not work is not made to work by saying it twice).
 *   `text`     not a git checkout: append the lines the file does not contain.
 */
export function planIgnores(target, gitignoreText) {
  const asked = askGit(target);
  if (!asked.git) return { kind: "text", lines: ignoreRulesFor(target).map((rule) => rule.line).filter((line) => !gitignoreText.includes(line)) };
  const missing = asked.rules.filter((rule) => !rule.ignored);
  if (missing.length === 0) return { kind: "covered", lines: [] };
  const local = asked.rules.find((rule) => rule.ignored && !rule.viaGitignore);
  if (local)
    return {
      kind: "local",
      lines: [],
      exclude: local.source,
      missing: missing.map((rule) => ({ line: `${asked.prefix}${rule.line}`, probe: rule.probe })),
    };
  return { kind: "append", lines: missing.map((rule) => rule.line).filter((line) => !gitignoreText.includes(line)) };
}

/**
 * Whether the canvas is shared through git or stays on this machine, which is the default: the developers' repository never receives
 * canvas files or pictures, and the team comments through the team page.
 *
 *   `shared`  this repository opted in with `install-canvas.mjs --share`, recorded in its local git config
 *             (`design-canvas.shared`), never in a file a clone receives. Only on purpose: a canvas folder git already tracks is
 *             local like any other, and its tracked files are named (`trackedCanvas`) with the command that untracks them.
 *   `local`   every other git checkout: the canvas folder, its routes and the capture's build folders are in the repository's
 *             exclude list (`excludeCanvas`).
 *   `none`    not a git checkout.
 *
 * Returns `{ mode, why }`, `why` being "opted in" for a shared canvas.
 */
export function canvasMode(target) {
  const run = (...args) => spawnSync("git", ["-C", target, ...args], { encoding: "utf8" });
  const inside = run("rev-parse", "--is-inside-work-tree");
  if (inside.status !== 0 || inside.stdout.trim() !== "true") return { mode: "none", why: null };
  if (run("config", "--get", "design-canvas.shared").stdout.trim() === "true") return { mode: "shared", why: "opted in" };
  return { mode: "local", why: null };
}

/** The one line said when the project is not a git repository yet (`canvasMode` "none"), by the installer and its check. */
export const NO_GIT_YET = "Canvas: this folder is not a git repository yet. After git init, run this installer again and it keeps the canvas out of commits.";

/** The canvas files git tracks in a local canvas: every commit still carries them, whatever the exclude list says. */
export function trackedCanvas(target) {
  const run = spawnSync("git", ["-C", target, "ls-files", "--", ...canvasPaths(target)], { encoding: "utf8" });
  return run.status === 0 ? run.stdout.split("\n").filter(Boolean) : [];
}
/**
 * A Tailwind content glob over the whole canvas folder, as `{ file, glob }` entries: Tailwind watches the folder a glob starts from,
 * so every picture and record a capture writes under design-canvas/ rebuilds the app on its dev server and blanks the frame being
 * photographed. Only the option files carry classes, so `./design-canvas/project/**` is the whole of what it needs.
 */
export function canvasWideGlobs(target) {
  const found = [];
  for (const name of ["tailwind.config.ts", "tailwind.config.js", "tailwind.config.mjs", "tailwind.config.cjs"]) {
    const at = path.join(target, name);
    if (!existsSync(at)) continue;
    for (const match of readFileSync(at, "utf8").matchAll(/["'`]((?:\.\/)?design-canvas\/\*\*[^"'`]*)["'`]/g)) found.push({ file: name, glob: match[1] });
  }
  return found;
}

/** The one line that names the tracked canvas files, and what to do: untrack them, or share the canvas on purpose. */
export const trackedLine = (target, files) =>
  `git tracks ${files.length} canvas file(s) (${files.slice(0, 3).join(", ")}${files.length > 3 ? ", ..." : ""}), so every commit still carries them although ` +
  `this canvas stays on this machine: untrack them with git rm -r --cached -- ${canvasPaths(target).join(" ")} and commit that, ` +
  "or run install-canvas.mjs --share when the canvas is meant to be shared through git";

/** Record the opt-in to sharing the canvas through git, in this repository's local config. */
export const optInToSharing = (target) => spawnSync("git", ["-C", target, "config", "--local", "design-canvas.shared", "true"]).status === 0;

const EXCLUDE_HEADER = "# design-canvas: the canvas stays on this machine (its installer keeps these lines)";

/**
 * The exclude lines the installer keeps: the canvas folder and its routes (a local canvas only), the capture's build folder and
 * the canvas's own (`BUILD_RULE`: the iPhone app's copied data, kept local in every mode), and
 * `app` (the files an adapter's install plan writes into the app outside the canvas folder, kept on this machine in every mode, as
 * the canvas's lines in app files are).
 */
export function localLines(target, appFiles = []) {
  const prefix = spawnSync("git", ["-C", target, "rev-parse", "--show-prefix"], { encoding: "utf8" }).stdout.trim();
  const app = appDir(target);
  /* A whole-page option's route sits in a design-canvas folder beside the page it stands for (`optionPages` in option-lint.mjs). */
  return {
    canvas: [...canvasPaths(target).map((one) => `/${prefix}${one}/`), ...(app === null ? [] : [`/${prefix}${app}/**/design-canvas/`])],
    build: `/${prefix}.next-canvas/`,
    canvasBuild: `/${prefix}${BUILD_RULE.line}`,
    app: appFiles.map((one) => `/${prefix}${one}`),
  };
}

/**
 * Keep the canvas out of git through the repository's exclude list: the canvas folder and its routes for a local canvas, and the
 * capture's build folder, the canvas's own build folder (`BUILD_RULE`) and `appFiles` (project paths an adapter's install plan wrote outside the canvas folder) always. For a
 * shared canvas the installer's canvas lines are taken back out. The list is the repository's own and never travels with a clone; in
 * a linked worktree or a project in a folder of a repository it is the repository's list, and the lines are anchored at the project.
 * Returns `{ file, changed }`.
 */
export function excludeCanvas(target, shared, appFiles = []) {
  const where = spawnSync("git", ["-C", target, "rev-parse", "--git-path", "info/exclude"], { encoding: "utf8" });
  const file = path.resolve(target, where.stdout.trim());
  const text = existsSync(file) ? readFileSync(file, "utf8") : "";
  const { canvas, build, canvasBuild, app } = localLines(target, appFiles);
  const wanted = shared ? [build, canvasBuild, ...app] : [...canvas, build, canvasBuild, ...app];
  const unwanted = shared ? canvas : [];
  const have = text.split("\n");
  const kept = have.filter((line) => !unwanted.includes(line));
  const missing = wanted.filter((line) => !kept.includes(line));
  if (missing.length === 0 && kept.length === have.length) return { file, changed: false };
  /* A line missing from the installer's own block goes inside that block, never after the file's last line: the block that
     follows it (the option files', `keepOptionsLocal` in overlay.mjs) is rewritten with every path line under its header. */
  const own = kept.indexOf(EXCLUDE_HEADER);
  let next;
  if (missing.length > 0 && own >= 0) {
    let end = own + 1;
    while (end < kept.length && kept[end].startsWith("/")) end += 1;
    next = [...kept.slice(0, end), ...missing, ...kept.slice(end)].join("\n");
  } else {
    const base = kept.join("\n");
    next = missing.length === 0 ? base : `${base}${base === "" || base.endsWith("\n") ? "" : "\n"}${[EXCLUDE_HEADER, ...missing].join("\n")}\n`;
  }
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, next);
  return { file, changed: true };
}
