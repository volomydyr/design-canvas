#!/usr/bin/env node
/**
 * design-canvas — install the canvas into a project.
 *
 *   node <skill>/scripts/install-canvas.mjs [--target <repo root>] [--force] [--share]
 *
 * Before it overwrites anything it reads the project's current declaration and runs the new version's declaration checks
 * over it (the declaration lint, every screen's steps, variants), so an upgrade that newly fails existing edges is found now
 * rather than at the next oracle run. Every declaration the new version will fail is listed as a warning and the install goes
 * ahead, so an upgrade is never blocked; a declaration the installed version already fails is listed apart.
 *
 * The canvas runs from the skill. Its viewer, its server (`tool/serve.mjs`) and every tool live once, in the skill, and run against
 * the project; nothing of them is copied in. The project keeps only its data and the little the app itself compiles.
 *
 * It writes:
 *   <skill>/node_modules         the skill's own packages (esbuild, Playwright), installed once from its lockfile with `npm ci --omit=dev`
 *                                when they are missing or stale (`ensureSkillDeps` in seams.mjs), then the capture's headless browser
 *                                into Playwright's browser folder on this computer (`ensureSkillBrowser`), each after one line saying
 *                                what it downloads. Without the network it prints the one command and exits 1 before anything is written.
 *   design-canvas/project/*      the screen list starters (flows.ts, states.ts, system.tsx), only when they are not there yet: the
 *                                project's own, never overwritten, not even with --force. The state pin starter
 *                                (canvas-state-pin.tsx) joins them once a screen declares a state. A plan that writes states.js
 *                                (a plain page, Vue, Svelte, Angular) gets no states.ts beside it. The Next specimen page is never
 *                                overwritten either, except when it is byte for byte a stub an earlier version wrote.
 *   a missing canvas file        any canvas file a canvas line in an app file imports and that is not there (the exploration slot
 *                                after a canvas folder was removed), written back when the skill writes it, with the canvas files it
 *                                imports; one it does not write is named, by app file and line, in the to-do list (`canvas-imports.mjs`).
 *   design-canvas/settings.json  only when there is none: the app's address when the dev script names its port, else the address of
 *                                the app already running when one answers (`runningApp` in running-app.mjs), else one line saying
 *                                what to add, and for a web app a fixed date (`clock`, the install's day at 9:41), so a new canvas
 *                                photographs as if it were always that day. Never overwritten, so an existing canvas keeps its pictures.
 *   design-canvas/dismiss.json   only when there is none and another worktree of the same repository has a canvas with one: a copy
 *                                of the one whose canvas uses the same saved session, else the most recently changed, named in one
 *                                line, with a note when its marks may be another account's. Never overwritten.
 *   design-canvas/shots/, comments/   the empty data folders.
 *   design-canvas/core/          the kit the app compiles (`KIT` in in-project.mjs): types.ts, system.ts and system-specimen.tsx, byte
 *                                for byte the skill's, rewritten on every install. Nothing else of the core.
 *   .claude/settings.local.json  the canvas's local hook entries, merged in on every install, running the skill's `tool/hook.mjs`
 *                                (see the local hooks section below). Every other key and entry is kept.
 *   CLAUDE.md, AGENTS.md         nothing new. An older install's local block of agent lines (`design-canvas:agents`) is taken out,
 *                                with the local begin and end lines around it, and the rest of the file is kept byte for byte; a
 *                                committed one is left alone and named (see the agent lines section below).
 *   app/design-canvas/system/[set]/page.tsx   the Design System specimen page, once project/system.tsx declares a set: it renders
 *                                the project's own components, so it is the one canvas page that lives in the app. Never
 *                                overwritten. In `src/app` when the project keeps its App Router there.
 *   <git folder>/info/exclude    the canvas stays on this machine by default: design-canvas/, its app folders and .next-canvas/ are
 *                                excluded here (`excludeCanvas` in ignore-rules.mjs), never in .gitignore, so the developers'
 *                                repository never receives canvas files or pictures. Canvas files git already tracks are named
 *                                with the command that untracks them; `--share` opts a repository in (`canvasMode`).
 *   <git folder>                 the overlay (`tool/overlay.mjs install`, the skill's own): its filter in the local config,
 *                                `info/attributes`, a pre-commit and a pre-push hook chained in front of any the project has, all
 *                                calling the skill's overlay by its absolute path on this machine. Nothing tracked.
 *   the root layout, the next config, tsconfig.json   the canvas's lines in the project's own files, each marked
 *                                `design-canvas:local` so the overlay keeps it out of every commit (`writeSeams` in seams.mjs): the
 *                                state pin (once a screen declares a state), and the capture build's folder and its types. A file
 *                                with no place for a line of its own gets the line printed instead. An older install's unmarked lines
 *                                there are marked when they are lines of their own, and named otherwise.
 *   .gitignore                   a shared canvas only: its scratch (comments, session, share pages, rounds), appended when git does
 *                                not ignore it yet, and never written when the project keeps canvas files local through its own
 *                                exclude list: git is asked (`ignore-rules.mjs`), then one line names what to add and where.
 *   an adapter's install plan    for a platform whose adapter gives one (`installPlanOf` in in-project.mjs), in place of the Next
 *                                pieces above: its files and links in the app (those outside design-canvas/ in the exclude list, in
 *                                every mode), its lines in the team's files (marked, added lines only), its settings for a new canvas
 *                                and its kit. A new phone-only web app's canvas also takes its phone frames by touch.
 *
 * The project is any platform the skill knows (`platformOf` in tool/stack.mjs): a folder with no package.json installs when it is a
 * plain web app, an iPhone, Android or Flutter app, and one that is none of them is refused as before. An iPhone, Android or Flutter
 * app with no adapter yet gets the canvas's data and kit only; each piece its app would need (the pin, the specimen, the option
 * screen) is a to-do, since it has no place there yet.
 *
 * An older install is moved out by the same run, with no flag (`moveOut` in in-project.mjs): the tools, the core beyond the kit, the
 * share page, the tool's half of design-canvas/README.md, a package.json and node_modules beside the canvas, and the canvas's pages
 * and routes in the app (all but the specimen page). Each one is kept first under design-canvas/rounds/older-install/, at its project
 * path. The data (project/, shots/, comments/ with its history, evidence/, review/, settings.json) is left byte for byte.
 *
 * It does not touch the Tailwind config or the app shell. The canvas is its own app, styled by its own stylesheet; the app shell
 * differs in every project, and the printout says what the specimen page needs from it.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  lstatSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { hookFiles, refuseUnsupported, runnerTarget } from "./catch-up.mjs";
import { appDir, canvasMode, canvasWideGlobs, excludeCanvas, NO_GIT_YET, optInToSharing, planIgnores, trackedCanvas, trackedLine } from "./ignore-rules.mjs";
import { overlayProblems } from "../tool/overlay.mjs";
import { nativeApp, toolCommand } from "../tool/project-root.mjs";
import { platformOf } from "../tool/stack.mjs";
import { appNeeds, inertKept, installPlanOf, moveOut, newCanvasSettings, planAppFiles, supportLabel, writeKit, writePlanFiles } from "./in-project.mjs";
import { cleanOlder, ensureSkillBrowser, ensureSkillDeps, hookCommand, isCanvasHook, LOCAL_MARK, MIN_NODE, nodeIsEnough, OLDER_COPIES, skillBrowserCommand, skillDepsCommand, withPinsGuard, writeLocalLines, writeSeams } from "./seams.mjs";

/* The copy this install runs from, links resolved: the hooks and the overlay's runner are wired to it, never to another installed copy. */
const SKILL = (() => {
  const own = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  try {
    return realpathSync(own);
  } catch {
    return own;
  }
})();
/** A path with its links resolved, or as given when it is gone. */
const realOr = (at) => {
  try {
    return realpathSync(at);
  } catch {
    return path.resolve(at);
  }
};

function argOf(name) {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] : undefined;
}
/* Only the installer's own flags: anything else (a --help, a typo) prints the usage and writes nothing, since treating an
   unknown flag as no flag would install into the folder it was run from. */
{
  const USAGE = "node <skill>/scripts/install-canvas.mjs [--target <repo root>] [--force] [--share]";
  const known = new Set(["--target", "--force", "--share"]);
  const args = process.argv.slice(2);
  for (let at = 0; at < args.length; at += 1) {
    const arg = args[at];
    if (arg === "--target") at += 1;
    else if (!known.has(arg)) {
      const asked = arg === "--help" || arg === "-h";
      (asked ? console.log : console.error)(`${asked ? "" : `install-canvas: unknown argument "${arg}", so nothing was installed.\n`}usage: ${USAGE}`);
      process.exit(asked ? 0 : 2);
    }
  }
}
/* Before anything is written: a system the skill does not run on gets one line, not a half-made install. */
refuseUnsupported("install-canvas");
const target = path.resolve(argOf("target") ?? process.cwd());
const force = process.argv.includes("--force");
/* The user asked for the canvas to be shared through git: recorded in the repository's local config (see `canvasMode`). */
const share = process.argv.includes("--share");
/* Which platform the project is (`platformOf` in tool/stack.mjs). A folder with no package.json installs when it is a plain web app,
   an iPhone, Android or Flutter app; a folder that is none of them is refused as before. */
const record = platformOf(target);
if (!record) {
  console.error(
    `No package.json in ${target}. Point --target at the repo root.`,
  );
  process.exit(1);
}
/* Apps with no web address of their own: their frames come from a simulator or an emulator. */
const DEVICE_ONLY = new Set(["ios", "android", "flutter"]);

/* What the tools need on this machine, checked and installed before anything is written: a recent Node, the skill's own
   packages (the declaration checks below already need esbuild), and the headless browser the capture photographs with. */
{
  const node = nodeIsEnough();
  if (!node.ok) {
    console.error(`install-canvas: the canvas's tools need Node ${MIN_NODE} or newer, and this is Node ${node.have}. Install a current Node (nodejs.org), then run this installer again.`);
    process.exit(1);
  }
}
/* Said around a slow step, straight to the output: a write that waits for the event loop would only appear after the step. */
const sayNow = (line) => writeSync(1, `${line}\n`);
/* Each download this run made, from the line said before it: repeated as the output's last line (`downloadsLine`), since a caller
   that keeps only the end of the output (`| tail`) would otherwise cut the lines said first. */
const downloads = [];
const sayDownload = (line) => {
  sayNow(line);
  const said = /^Canvas tools: downloading (.+?), (about \d+ MB(?: \([^)]*\))?)/.exec(line);
  if (said) downloads.push({ what: said[1], size: said[2], from: Date.now(), seconds: null });
};
const downloaded = () => {
  const last = downloads.at(-1);
  if (last && last.seconds === null) last.seconds = Math.max(1, Math.round((Date.now() - last.from) / 1000));
};
{
  const deps = ensureSkillDeps(SKILL, { say: sayDownload });
  if (deps.error) {
    console.error(`install-canvas: the canvas's tools need their packages and npm could not install them (${deps.error}). Run ${skillDepsCommand(SKILL)}, then this installer again.`);
    process.exit(1);
  }
  if (deps.ran) {
    downloaded();
    sayNow(`Canvas tools: their packages are installed once, inside the skill (${path.join(SKILL, "node_modules")}).\n`);
  }
}
{
  const browser = ensureSkillBrowser(SKILL, { say: sayDownload });
  if (browser.error) {
    console.error(`install-canvas: the capture's headless browser could not be installed (${browser.error}). Run ${skillBrowserCommand(SKILL)}, then this installer again.`);
    process.exit(1);
  }
  if (browser.ran) downloaded();
  if (browser.ran)
    sayNow(
      browser.folder
        ? `Canvas tools: the capture's browser is installed, in Playwright's browser folder on this computer (${browser.folder}).\n`
        : "Canvas tools: the capture's browser is installed, in Playwright's browser folder on this computer.\n",
    );
}
/* A Tauri app's pages are captured in Safari's engine (tool/page-engine.mjs): installed here, only for such a project. */
if ((await import("../tool/page-engine.mjs").then((m) => m.pageEngine(target, m.settingsFileOf(target)))) === "webkit") {
  const webkit = ensureSkillBrowser(SKILL, { kind: "webkit", say: sayDownload });
  if (webkit.error) {
    console.error(`install-canvas: Safari's engine, which this Tauri app's pages are captured in, could not be installed (${webkit.error}). Run ${skillBrowserCommand(SKILL, "webkit")}, then this installer again.`);
    process.exit(1);
  }
  if (webkit.ran) {
    downloaded();
    sayNow("Canvas tools: Safari's engine is installed for this Tauri app, in Playwright's browser folder on this computer.\n");
  }
}

/**
 * The new version's declaration checks, run over the project's current declaration before anything is written.
 *
 * The skill's own `dump-screens.mjs` reads the project's `project/flows.ts` (`--dir`), so the declaration is expanded by the new
 * core's variants and judged by the new rules in `tool/preflight-rules.mjs`. The rules the project has installed (when it has
 * them) judge the same declaration, so what the upgrade itself breaks can be told from what was already broken, and only the
 * first is the upgrade's to report. With no installed rules to compare against, everything the new ones fail counts as new, which is the safe side.
 *
 * It returns what the new rules fail, split into `fresh` (the upgrade's own) and `known` (already failing), how many canvases
 * it checked, and their slugs (`slugs`, null when the declaration could not be read). Nothing here blocks: the install warns and goes ahead. A declaration that cannot be read at all is reported too:
 * the install is how a project gets the tools that would read it better.
 */
async function declarationChecks() {
  const canvasDir = path.join(target, "design-canvas");
  if (!existsSync(path.join(canvasDir, "project", "flows.ts"))) return { fresh: [], known: [], checked: 0, slugs: null, decls: [] };
  const dump = (args) =>
    spawnSync(process.execPath, [path.join(SKILL, "tool", "dump-screens.mjs"), "--dir", canvasDir, ...args], {
      cwd: target,
      encoding: "utf8",
      maxBuffer: 256 * 1024 * 1024,
    });
  const firstLine = (text) => String(text ?? "").trim().split("\n")[0] || "no output";
  const listed = dump(["--list"]);
  if (listed.status !== 0) {
    console.log(`declaration checks skipped: the declaration could not be read (${firstLine(listed.stderr)})\n`);
    return { fresh: [], known: [], checked: 0, slugs: null, decls: null };
  }
  const slugs = JSON.parse(listed.stdout);
  const rules = await import(pathToFileURL(path.join(SKILL, "tool", "preflight-rules.mjs")).href);
  /* The rules this project has installed, when it has any and they load: the baseline for "already failing". */
  let installed = null;
  try {
    const file = path.join(canvasDir, "preflight-rules.mjs");
    if (existsSync(file)) installed = await import(pathToFileURL(file).href);
  } catch {
    installed = null;
  }
  const judge = (module, decl) => [...module.lintDeclaration(decl), ...module.lintSteps(decl.screens)];
  const fresh = [];
  const known = [];
  /* Every canvas's declaration, for what the app needs from the canvas (`appNeeds`); null when one could not be read. */
  let decls = [];
  for (const slug of slugs) {
    const dumped = dump(["--canvas", slug]);
    if (dumped.status !== 0) {
      /* The new version cannot expand it (a variants screen with a bad list): the upgrade's own failure. */
      fresh.push({ slug, text: firstLine(dumped.stderr) });
      decls = null;
      continue;
    }
    const decl = JSON.parse(dumped.stdout);
    decls?.push(decl);
    let before = null;
    if (installed) {
      try {
        before = new Set(judge(installed, decl));
      } catch {
        before = null;
      }
    }
    for (const text of judge(rules, decl)) (before?.has(text) ? known : fresh).push({ slug, text });
  }
  return { fresh, known, checked: slugs.length, slugs, decls };
}

let declaredSlugs = null;
let declarations = null;
{
  const { fresh, known, checked, slugs, decls } = await declarationChecks();
  declaredSlugs = slugs;
  declarations = decls;
  const list = (items) => {
    const bySlug = new Map();
    for (const item of items) bySlug.set(item.slug, [...(bySlug.get(item.slug) ?? []), item.text]);
    return [...bySlug].map(([slug, texts]) => `  ${slug}\n${texts.map((text) => `    - ${text}`).join("\n")}`).join("\n");
  };
  if (known.length > 0)
    console.log(`${known.length} thing(s) in the declaration already fail the installed version's checks, so this upgrade did not cause them:\n${list(known)}\n`);
  if (fresh.length > 0)
    console.log(
      `Warning: the new version's declaration checks fail ${fresh.length} thing(s) in this project's declaration that the installed version accepts:\n\n${list(fresh)}\n\n` +
        `Installing anyway. Each is about the canvas it is listed under, and only that canvas's capture, preflight and oracle refuse it, so fix them (each line names its rule) before that canvas's next capture.\n`,
    );
  else if (known.length > 0) console.log(`declaration checks: the new version's rules add nothing to the list above\n`);
  else if (checked > 0) console.log(`declaration checks: ${checked} canvas(es) pass the new version's rules\n`);
}

/**
 * The platform adapter's install plan (`installPlanOf` in in-project.mjs), read before anything is written: what the canvas puts into
 * that platform's app. With none (Next, always, and every platform whose adapter is not written yet) the install is today's. A plan
 * that is not valid stops the install here, with nothing written.
 */
const planned = await installPlanOf(target, SKILL, { needs: appNeeds(target, SKILL, declarations), declarations });
if (planned.problems.length > 0) {
  console.error(`install-canvas: the ${planned.label} support's install plan is not valid: ${planned.problems.join("; ")}. Nothing was installed.`);
  process.exit(1);
}
const plan = planned.plan;

const written = [];
const kept = [];

/* Layout migration (scripts/migrate-layout.mjs): an older install's flat comments.json, flat shots/ and seen/changed review
   fields move to the current layout once, here, so no runtime code reads an old layout. What the old layouts leave behind is
   retired right after (`retireOlder`). */
{
  const canvasDir = path.join(target, "design-canvas");
  const copiedBefore = existsSync(path.join(canvasDir, "shots", "manifest.json.migrated"));
  if (existsSync(canvasDir)) for (const line of (await import("./migrate-layout.mjs")).migrateLayout(canvasDir)) console.log(`migrated: ${line}`);
  if (existsSync(canvasDir)) for (const line of await retireOlder(canvasDir, declaredSlugs, copiedBefore)) console.log(`retired: ${line}`);
}

/**
 * What the old layouts leave behind, retired once their contents live elsewhere, so nothing stale sits where live files do:
 *
 *   comments/<slug>.json.<n>      the copies a review file kept of itself before every write was a commit in comments/.history:
 *                                 moved into comments/.migrated/, beside what the migration keeps.
 *   comments/<slug>.json          a review for a canvas the declaration does not name (the flat layout's `main`, most often) that
 *                                 holds no comments: committed to the history one last time, then removed. One that holds comments
 *                                 is kept and named.
 *   the contract text             every review file carries the current protocol text, which the core writes only when it writes the
 *                                 file; one that has not been written since an upgrade gets it here, its records untouched, and
 *                                 the text it had is committed to the history first.
 *   shots/*.webp, shots/small/    the flat pictures an earlier run copied into each canvas's folder, with shots/manifest.json.migrated:
 *                                 removed on the next run (`copiedBefore`), never in the run that copied them.
 *
 * `slugs` are the declared canvases, or null when the declaration could not be read, and then no review is retired. Returns the
 * lines to print.
 */
async function retireOlder(canvasDir, slugs, copiedBefore) {
  const said = [];
  const comments = path.join(canvasDir, "comments");
  const kept = path.join(comments, ".migrated");
  if (existsSync(comments)) {
    const core = await import(pathToFileURL(path.join(SKILL, "core", "comment-file.mjs")).href);
    /* A running canvas may rename a temporary file away between the listing and the look at it. */
    const isFile = (name) => {
      try {
        return statSync(path.join(comments, name)).isFile();
      } catch {
        return false;
      }
    };
    const names = () => readdirSync(comments).filter(isFile);
    const copies = names().filter((name) => /^[a-z0-9][a-z0-9-]*\.json\.\d+$/.test(name));
    if (copies.length > 0) {
      mkdirSync(kept, { recursive: true });
      for (const name of copies) renameSync(path.join(comments, name), path.join(kept, existsSync(path.join(kept, name)) ? `${name}.${Date.now()}` : name));
      said.push(`comments/: ${copies.length} numbered cop${copies.length === 1 ? "y" : "ies"} of review files, from before every write was kept in comments/.history, moved into comments/.migrated/`);
    }
    let refreshed = 0;
    for (const name of names().filter((one) => /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.json$/.test(one))) {
      const slug = name.slice(0, -".json".length);
      const paths = core.commentPaths(canvasDir, slug);
      let review;
      try {
        review = JSON.parse(readFileSync(paths.json, "utf8"));
      } catch {
        continue;
      }
      if (!review || typeof review !== "object" || Array.isArray(review)) continue;
      const count = Array.isArray(review.comments) ? review.comments.length : 0;
      const orphan = Boolean(slugs) && !slugs.includes(slug);
      if (orphan && count > 0) said.push(`comments/${name} holds ${count} comment(s) for a canvas called ${slug}, which the declaration does not name: kept, and shown again once that canvas is declared`);
      if (orphan && count === 0) {
        await core.commitHistory(paths, "retired, no canvas has this name");
        rmSync(paths.json);
        if (existsSync(paths.images)) {
          if (readdirSync(paths.images).length === 0) rmSync(paths.images, { recursive: true });
          else if (!existsSync(path.join(kept, slug))) {
            mkdirSync(kept, { recursive: true });
            renameSync(paths.images, path.join(kept, slug));
          }
        }
        said.push(`comments/${name}: no canvas is called ${slug} and it held no comments, so it is removed (its last version is in comments/.history)`);
        continue;
      }
      if (review.contract === core.CONTRACT) continue;
      /* A file changed outside the canvas is never signed as it stands: it is named, and left for --restore-signed. */
      const current = await core.readCommentFile(paths);
      const changedOutside = core.integrityProblem(current, slug);
      if (changedOutside) {
        said.push(changedOutside);
        continue;
      }
      /* The file as it is goes into the history first, so the text it had stays readable there. */
      await core.commitHistory(paths, "before the contract update");
      await core.updateCommentFile(paths, (file) => file, "contract", { keepUpdatedAt: true });
      refreshed += 1;
    }
    if (refreshed > 0) said.push(`comments/: ${refreshed} review file(s) now carry today's contract text, their records unchanged (the earlier text is in comments/.history)`);
  }
  const flat = path.join(canvasDir, "shots", "manifest.json.migrated");
  if (copiedBefore && existsSync(flat)) {
    let pictures = 0;
    let manifest = null;
    try {
      manifest = JSON.parse(readFileSync(flat, "utf8"));
    } catch {
      manifest = null;
    }
    if (manifest) {
      for (const shot of manifest.shots ?? []) {
        const file = path.basename(String(shot.file ?? ""));
        if (!file) continue;
        for (const sub of ["", "small"]) {
          const at = path.join(canvasDir, "shots", sub, file);
          if (existsSync(at) && statSync(at).isFile()) {
            rmSync(at);
            if (!sub) pictures += 1;
          }
        }
      }
      rmSync(flat);
      const small = path.join(canvasDir, "shots", "small");
      if (existsSync(small) && readdirSync(small).length === 0) rmSync(small, { recursive: true });
      said.push(`shots/: the flat pictures an earlier upgrade copied into each canvas's folder are removed (${pictures} picture(s)), with shots/manifest.json.migrated`);
    }
  }
  return said;
}

/**
 * `overwrite: false` marks a file that belongs to the project (the declaration, the states, the route stubs), and `--force` does not
 * override it: a re-install never replaces a project's declaration with the starter.
 */
function put(from, to, { overwrite = true, transform } = {}) {
  const absolute = path.join(target, to);
  /* Nothing is written outside `--target`: a path that escapes it is a bug, and stops the install rather than editing another
     checkout. */
  const root = path.resolve(target);
  const inside = path.resolve(absolute);
  if (inside !== root && !inside.startsWith(root + path.sep)) {
    console.error(`install-canvas: refusing to write outside --target.\n  target: ${root}\n  path:   ${inside}`);
    process.exit(1);
  }
  if (existsSync(absolute) && !overwrite) {
    kept.push(to);
    return;
  }
  mkdirSync(path.dirname(absolute), { recursive: true });
  writeFileSync(absolute, transform ? transform(readFileSync(from, "utf8")) : readFileSync(from));
  written.push(to);
}

/**
 * An older install's copies move out (`moveOut` in in-project.mjs), then the kit the app compiles is written (`writeKit`). The tools,
 * the core beyond the kit, the share page, the tool's half of the README and the canvas's pages and routes in the app run from the
 * skill; each one is kept under design-canvas/rounds/older-install/ first. The data is not touched.
 */
const moveLines = [];
{
  const out = moveOut(target, { kit: plan?.kit ?? undefined });
  if (out.moved.length > 0) {
    moveLines.push(
      `Older install: ${out.moved.length} cop${out.moved.length === 1 ? "y" : "ies"} of the canvas moved out (the tools, the core beyond the three files the app compiles, ` +
        `the share page, the canvas's pages and routes in the app). The canvas runs from the skill now. Each one is kept in ${OLDER_COPIES}/.`,
    );
    for (const item of out.moved) written.push(`${item} (moved out to ${OLDER_COPIES}/)`);
  }
  if (out.readme === "trimmed") written.push(`design-canvas/README.md (the tool's half taken out, this project's half kept)`);
  if (out.readme === "moved") written.push(`design-canvas/README.md (the tool's text, moved out to ${OLDER_COPIES}/)`);
  if (out.tracked > 0) moveLines.push(`Older install: ${out.tracked} of the moved paths are tracked in git, so the team commits their removal with the canvas.`);
  for (const file of writeKit(target, SKILL, { keepOld: out.moved.length > 0, kit: plan?.kit ?? undefined })) written.push(`${file} (the core file the app compiles)`);
}

/**
 * The agent lines an older install wrote: a block of rules for agents in the project's CLAUDE.md or AGENTS.md. The canvas's Claude
 * Code hook (`tool/hook.mjs`) enforces those rules instead, so the block is taken out of both files: exactly its lines, with the local
 * begin line (and the blank line after it) and the local end line around it, so the rest of the file is byte for byte what it was.
 * The file itself always stays, even when the block was all it held. A block whose end line is missing is left alone and named.
 * Only a local block goes: a block the repository has committed is the team's text, so that file is left untouched and one line
 * says the block is stale.
 * The overlay's record of the file is cleaned up after the overlay install below (`overlay.mjs release`), so no later checkout
 * puts the lines back.
 */
const AGENTS_OPEN = "<!-- design-canvas:agents";
const AGENTS_CLOSE = "<!-- /design-canvas:agents -->";
const BEGIN_LINE = `<!-- ${LOCAL_MARK} begin -->`;
const END_LINE = `<!-- ${LOCAL_MARK} end -->`;
const agentLines = [];
const agentsReleased = [];

/** The text without the old agent lines: `{ text, removed, broken }`, `broken` the line number of an open with no close. */
function withoutAgentsBlock(text) {
  const lines = text === "" ? [] : text.match(/[^\n]*\n|[^\n]+$/g);
  const bare = (at) => (lines[at] ?? "").replace(/\r?\n$/, "").trim();
  let removed = 0;
  for (;;) {
    const from = lines.findIndex((line) => line.trimStart().startsWith(AGENTS_OPEN));
    if (from < 0) return { text: lines.join(""), removed, broken: null };
    const to = lines.findIndex((line, at) => at > from && line.includes(AGENTS_CLOSE));
    if (to < 0) return { text: lines.join(""), removed, broken: from + 1 };
    let first = from;
    let last = to;
    if (bare(first - 1) === BEGIN_LINE) first -= 1;
    else if (bare(first - 1) === "" && bare(first - 2) === BEGIN_LINE) first -= 2;
    if (first < from && bare(last + 1) === END_LINE) last += 1;
    else first = from;
    lines.splice(first, last - first + 1);
    removed += 1;
  }
}

for (const agentsFile of ["CLAUDE.md", "AGENTS.md"]) {
  const absolute = path.join(target, agentsFile);
  if (!existsSync(absolute) || !statSync(absolute).isFile()) continue;
  const existing = readFileSync(absolute, "utf8");
  if (!existing.includes(AGENTS_OPEN)) continue;
  /* A block the repository has committed is the team's text: the file is left exactly as it is, and one line says so. */
  const committed = spawnSync("git", ["-C", target, "show", `HEAD:./${agentsFile}`], { encoding: "utf8" });
  if (committed.status === 0 && committed.stdout.includes(AGENTS_OPEN)) {
    agentLines.push(`Agent lines: ${agentsFile} has the canvas's old agent lines committed. They are stale (the canvas's hook says these rules now), and the file was left untouched: whether to remove them is the team's call.`);
    continue;
  }
  const result = withoutAgentsBlock(existing);
  if (result.broken !== null)
    agentLines.push(`Agent lines: ${agentsFile} line ${result.broken} opens the canvas's old agent lines with no end line, so it was left as it is. Remove those lines by hand: the canvas's hook says these rules now.`);
  if (result.removed === 0) continue;
  let next = result.text;
  /* The installer added a line break to a file that ended without one. The committed version shows whether it had one. */
  if (committed.status === 0 && next.endsWith("\n") && committed.stdout === next.slice(0, -1)) next = committed.stdout;
  writeFileSync(absolute, next, "utf8");
  agentsReleased.push(agentsFile);
  written.push(`${agentsFile} (the canvas's old agent lines taken out, the rest of the file unchanged)`);
  if (next.trim() === "") agentLines.push(`Agent lines: ${agentsFile} holds nothing now that the canvas's old lines are out. It is the project's own file, so it is kept.`);
}

/* The adapter, only if there is not one already: it is the project's own work. */
put(path.join(SKILL, "stubs", "project-flows.starter.ts"), "design-canvas/project/flows.ts", { overwrite: false });
/* A plan that writes design-canvas/project/states.js gives the app's states there, so no TypeScript starter sits beside it; React's
   own canvas files import the TypeScript one (canvasPinsAllowed), so a React app keeps it. */
const statesInJs = Boolean(plan?.files?.some((one) => one.path === "design-canvas/project/states.js")) && record.stack?.kind !== "react";
if (!statesInJs) put(path.join(SKILL, "stubs", "project-states.starter.ts"), "design-canvas/project/states.ts", { overwrite: false });
/* The design system's sets, the project's own like the declaration. Starts empty: no set, no Design System tab. */
put(path.join(SKILL, "stubs", "project-system.starter.tsx"), "design-canvas/project/system.tsx", { overwrite: false });
/* The empty data folders the tools write into. */
for (const folder of ["shots", "comments"]) mkdirSync(path.join(target, "design-canvas", folder), { recursive: true });

/**
 * The settings, only when there are none. The app's address is written when the dev script names its port (`-p`, `--port`, `PORT=`);
 * when it names none, the app already running is looked for (`runningApp` in running-app.mjs: the framework's dev lock, a server
 * started from this folder, the framework's default port) and its address written only when it answers, with one line saying which
 * was taken and why. Otherwise the file has no address and one line says what to add: no address is guessed.
 */
const settingsLines = [];
{
  const file = path.join(target, "design-canvas", "settings.json");
  if (!existsSync(file)) {
    let dev = "";
    let deps = {};
    try {
      const pkg = JSON.parse(readFileSync(path.join(target, "package.json"), "utf8"));
      dev = String(pkg?.scripts?.dev ?? "");
      deps = { ...(pkg?.dependencies ?? {}), ...(pkg?.devDependencies ?? {}) };
    } catch {
      dev = "";
    }
    const port = /(?:^|\s)(?:-p|--port)(?:\s+|=)(\d{2,5})\b/.exec(dev)?.[1] ?? /\bPORT=(\d{2,5})\b/.exec(dev)?.[1] ?? null;
    /* A phone app's frames come from its simulator or emulator, so it has no web address to look for. */
    const running =
      port || DEVICE_ONLY.has(record.platform) || plan?.settings?.appUrl
        ? null
        : await (await import("./running-app.mjs")).runningApp({ target, record, deps, skill: SKILL });
    const base = port ? { appUrl: `http://localhost:${port}` } : running?.url ? { appUrl: running.url } : {};
    /* A new canvas's defaults (`newCanvasSettings`): the plan's settings, a fixed date for a web app, touch and phone frames only
       for a phone-only one. */
    const { settings, added } = newCanvasSettings(record, plan, base);
    writeFileSync(file, `${JSON.stringify(settings, null, 2)}\n`, "utf8");
    written.push("design-canvas/settings.json");
    if (port)
      settingsLines.push(`Settings: the app's address is http://localhost:${port}, read from the dev script. Change "appUrl" in design-canvas/settings.json if it runs elsewhere.`);
    else if (running?.url)
      settingsLines.push(`Settings: the app's address is ${running.url}: ${running.why}. Change "appUrl" in design-canvas/settings.json if the app runs elsewhere.`);
    else if (settings.appUrl)
      settingsLines.push(`Settings: the app's address is ${settings.appUrl}. Change "appUrl" in design-canvas/settings.json if it runs elsewhere.`);
    else if (!DEVICE_ONLY.has(record.platform))
      settingsLines.push(
        `Settings: the dev script names no port and ${running?.why ?? "no running server of this app answers"}, so design-canvas/settings.json has no app address yet. ` +
          `Start the app the way it is normally run, then add "appUrl": "http://localhost:<the dev server's port>".`,
      );
    if (added.length > 0)
      settingsLines.push(
        `Settings: a new canvas, so every frame is taken as at ${settings.clock} (the "clock" setting)` +
          (added.includes("touch") ? `, and phone frames as by touch (devices.phone.touch)` : "") +
          (added.includes("only") ? `; the app is made for phones, so the explorer takes phone frames only (devices.phone.only)` : "") +
          `. Its pictures stay the same from day to day; change or remove ${added.length > 2 ? "any of them" : added.length > 1 ? "either" : "it"} in design-canvas/settings.json.`,
      );
  }
}

/**
 * The popup dismissals, only when there are none: a new worktree of a repository whose other worktree already has a canvas starts
 * with that canvas's `dismiss.json`, so its first map does not photograph the app's first-visit popups again. The file holds only
 * storage marks and button names (`loadDismissals` in browser-guards.mjs); the session lives elsewhere.
 *
 * An app often keys those marks by the signed-in account (`user-welcomed-908`), so the source is picked by the saved session, from
 * the settings' paths alone (the session file is never opened): first a canvas whose `storageState` is the same file as this one's,
 * then one whose marks end in an id this session's file name carries, then the most recently changed. A copy not picked by its
 * session says plainly that its marks may belong to another account, with the id they end in. A source that is not valid JSON is
 * passed over. A mark that does not match only means that popup comes back, as without the copy.
 */
const popupLines = [];
{
  const file = path.join(target, "design-canvas", "dismiss.json");
  const run = (...args) => spawnSync("git", ["-C", target, ...args], { encoding: "utf8" });
  const prefix = run("rev-parse", "--show-prefix");
  const listed = prefix.status === 0 ? run("worktree", "list", "--porcelain") : null;
  if (!existsSync(file) && listed?.status === 0) {
    const real = (one) => {
      try {
        return realpathSync(one);
      } catch {
        return null;
      }
    };
    /* A canvas's saved session as a path, resolved from its project root as the settings are; null when its settings name none. */
    const sessionOf = (project) => {
      try {
        const named = JSON.parse(readFileSync(path.join(project, "design-canvas", "settings.json"), "utf8"))?.storageState;
        if (typeof named !== "string" || !named.trim()) return null;
        const at = path.resolve(project, named.trim());
        return real(at) ?? at;
      } catch {
        return null;
      }
    };
    /* The id the marks end in, when two or more end in the same number (or the only one does): `-908`, `:908`. */
    const accountOf = (raw) => {
      const keys = (Array.isArray(raw) ? [raw] : Object.values(raw ?? {}))
        .flatMap((list) => (Array.isArray(list) ? list : []))
        .flatMap((step) => ["localStorage", "sessionStorage"].flatMap((area) => (step?.[area] && typeof step[area] === "object" ? Object.keys(step[area]) : [])));
      const ends = keys.map((key) => /[-:_.](\d{2,})$/.exec(key)?.[1]).filter(Boolean);
      const counts = new Map();
      for (const one of ends) counts.set(one, (counts.get(one) ?? 0) + 1);
      const top = [...counts].sort((a, b) => b[1] - a[1])[0];
      return top && (top[1] >= 2 || keys.length === 1) ? top[0] : null;
    };
    const here = real(target);
    const mine = sessionOf(target);
    /* The numbers in this session's file name, which an account id may be among. */
    const mineIds = mine ? (path.basename(mine).match(/\d{2,}/g) ?? []) : [];
    const sources = [];
    for (const line of listed.stdout.split("\n")) {
      if (!line.startsWith("worktree ")) continue;
      const project = path.join(line.slice("worktree ".length), prefix.stdout.trim());
      if (real(project) === here) continue;
      const source = path.join(project, "design-canvas", "dismiss.json");
      try {
        const changed = statSync(source).mtimeMs;
        const account = accountOf(JSON.parse(readFileSync(source, "utf8")));
        const session = sessionOf(project);
        const rank = mine && session === mine ? 2 : account && mineIds.includes(account) ? 1 : 0;
        sources.push({ source, changed, account, rank });
      } catch {
        /* No canvas there, or a dismiss file that does not parse: not a source. */
      }
    }
    sources.sort((a, b) => b.rank - a.rank || b.changed - a.changed);
    const best = sources[0];
    if (best) {
      writeFileSync(file, readFileSync(best.source));
      const why = best.rank === 2 ? `, picked because its canvas logs in with the same saved session (${mine})` : best.rank === 1 ? `, picked because its marks end in ${best.account}, as this canvas's saved session's file name does` : "";
      written.push(`design-canvas/dismiss.json (the popup dismissals, copied from ${best.source}, another worktree of this repository${why})`);
      if (best.rank === 0) {
        const others = [...new Set(sources.filter((one) => one.account && one.account !== best.account).map((one) => one.account))];
        const mismatch = best.account && mineIds.length > 0 ? ` This canvas's saved session's file name carries ${mineIds.join(", ")}, which looks like another account.` : "";
        popupLines.push(
          `Popup marks: the canvas they were copied from may log in as another account, and an app often keeps these marks per account` +
            (best.account ? `: its marks end in ${best.account}, which reads as that account's id.` : ".") +
            mismatch +
            (others.length > 0 ? ` Other canvases of this repository hold marks ending in ${others.join(", ")}.` : "") +
            ` If a first-visit popup still shows, the marks are another account's: change those endings to this account's id, or delete the copy.`,
        );
      }
    }
  }
}

/**
 * What the app needs from the canvas (`appNeeds` in in-project.mjs), and only then: the state pin once a screen declares a state (its
 * starter here, its two lines in the root layout below), and the Design System specimen page once project/system.tsx declares a set.
 * The specimen page renders the project's own components, so it is the one canvas page in the app. Its imports are relative to `app/`,
 * so under `src/app` each climbs one folder more. Never overwritten: a project may have wired it differently.
 */
const APP = appDir(target);
/** The SHA-256 of every Next specimen page stub earlier versions shipped, as written under app/ and under src/app/. */
const OLDER_SYSTEM_PAGES = new Set([
  "63b98945fbd5595800d240d748273da6c52a347b7887c3bd7a8ffcf041bb2c58",
  "44064369ff96cc1092280310b62eb5336d83e096a04f1a06424c8794017c0c11",
  "dac9980cba2c87a45ff6a83516343d16d2df197357bcde0e6aa63b2165664d1d",
  "2bb90147f51abcf481f59e2d7100d92cc6203386758f32fab1b0a91cc893befd",
  "5afae3d03d037e9fedacdf6afce0b38cf7a8f31ca0543d06c6ec386dfbe4a9b8",
  "ca71af67ea22537601dea2e35bc677b26491a5918bf58bed37a75ced3f62ab1d",
  "0521c29ed68ae00f9cd86ef4b340e61a78ee60108840f3258bb82de60f7e81b6",
  "c8f59d791cbdc6d2815b3d6f23286e4723e099722ae9d4acde07a804e2d1052b",
]);
const needs = appNeeds(target, SKILL, declarations);
/* What the app needs and the install cannot place: printed with the to-do list. */
const noPlace = [];
const native = nativeApp(target);
if (plan) {
  /* An adapter's plan answers for every piece in the app (its files and lines, written below), so no Next page or pin is written. */
  needs.pin = false;
  needs.specimen = false;
  needs.explore = false;
  const files = writePlanFiles(target, plan);
  written.push(...files.written);
  kept.push(...files.kept);
} else if (native) {
  /* A phone app takes none of the canvas's web pages. A React Native app's exploration options render in an Expo Router screen (in
     its workspace's app folder when it is one of a monorepo); an iPhone, Android or Flutter app has no place for them, nor for the
     pin or the specimen, until its platform's support exists, so each piece it needs is a to-do. */
  const label = supportLabel(record);
  if (native.platform !== "react-native") {
    if (needs.pin) noPlace.push(`a screen declares a state, and this ${label} app has no place for the canvas's state pin yet, so a frame that names a state shows the screen as it opens`);
    if (needs.specimen) noPlace.push(`project/system.tsx declares a set, and this ${label} app has no place for the Design System specimen yet, so system-capture.mjs has nothing to photograph`);
    if (needs.explore) noPlace.push(`a question map exists, and this ${label} app has no place for exploration options yet, so no option can render in it`);
    needs.explore = false;
  }
  needs.pin = false;
  needs.specimen = false;
  if (needs.explore) {
    const { nativeOptionRoute } = await import("../tool/option-lint.mjs");
    const route = nativeOptionRoute({ root: path.join(target, record.appDir), skillDir: SKILL, canvasDir: path.join(target, "design-canvas") });
    if (route) written.push(path.posix.join(record.appDir.split(path.sep).join("/"), route));
    put(path.join(SKILL, "stubs", "generated-explore.starter.tsx"), "design-canvas/generated/explore.tsx", { overwrite: false });
    needs.explore = false;
  }
}
if (needs.pin) put(path.join(SKILL, "stubs", "project-canvas-state-pin.tsx"), "design-canvas/project/canvas-state-pin.tsx", { overwrite: false });
const deeper = (text) => (APP === "app" ? text : text.replace(/from "\.\.\//g, 'from "../../'));
if (needs.specimen) {
  const page = `${APP}/design-canvas/system/[set]/page.tsx`;
  /* The page an older install wrote, byte for byte as the canvas wrote it (under app/ or src/app/), is the canvas's to bring up to
     date; a page anyone changed is left as it is. */
  const at = path.join(target, page);
  const sha = (text) => createHash("sha256").update(text).digest("hex");
  if (existsSync(at) && OLDER_SYSTEM_PAGES.has(sha(readFileSync(at)))) {
    writeFileSync(at, deeper(readFileSync(path.join(SKILL, "stubs", "app-design-canvas-system-page.tsx"), "utf8")));
    written.push(`${page} (the canvas's older specimen page, replaced)`);
  } else put(path.join(SKILL, "stubs", "app-design-canvas-system-page.tsx"), page, { overwrite: false, transform: deeper });
  /* The layout the parts are drawn inside, which the page imports: system-generate.mjs writes the app's own, this one until then. */
  put(path.join(SKILL, "stubs", "generated-system-frame.starter.tsx"), "design-canvas/generated/system-frame.tsx", { overwrite: false });
}
/* The option page, once a question map exists: each option of an exploration rendered alone, in one state. */
if (needs.explore) {
  put(path.join(SKILL, "stubs", "app-design-canvas-explore-page.tsx"), `${APP}/design-canvas/explore/[slug]/[question]/[option]/page.tsx`, { overwrite: false, transform: deeper });
  put(path.join(SKILL, "stubs", "generated-explore.starter.tsx"), "design-canvas/generated/explore.tsx", { overwrite: false });
  /* What an option is drawn inside the real screen with (the question map's slot): the skill's own file, kept up to date. */
  put(path.join(SKILL, "stubs", "project-canvas-slot.tsx"), "design-canvas/project/canvas-slot.tsx");
}

/**
 * Canvas lines in app files that import a canvas file which is not there (a canvas folder removed and installed anew leaves the
 * exploration slot's import behind, and then every page of the app fails to compile): each file the skill writes is written back,
 * with the canvas files it imports, and each one it does not write is named in the to-do list (`canvasImportPlan`).
 */
const importTodo = [];
{
  const { canvasImportPlan, unknownImportLine } = await import("./canvas-imports.mjs");
  const { restore, unknown } = await canvasImportPlan(target, SKILL, { plan, declarations });
  for (const file of restore) {
    const absolute = path.join(target, file.path);
    mkdirSync(path.dirname(absolute), { recursive: true });
    writeFileSync(absolute, file.text !== undefined ? file.text : readFileSync(file.from));
    written.push(`${file.path} (written back: it was missing and ${file.by} imports it)`);
  }
  importTodo.push(...unknown.map(unknownImportLine));
}

/**
 * What is ignored, and what deliberately is not.
 *
 * The comments are working notes plus large annotated PNGs, consumed and then obsolete, and merge conflicts in them help nobody.
 * Ignored.
 *
 * What a teammate needs is not ignored: the core, the declaration, the captured screens and their manifests, the Design System
 * tab's pictures, the evidence, settings.json and the specimen page (`SHARED` in ignore-rules.mjs). `capture.mjs` regenerates the
 * pictures, but a checkout without them opens the canvas on empty frames. `check-install.mjs` fails when a `.gitignore` hides
 * any of them. A checkout that keeps them local on purpose lists them in its own exclude list (`.git/info/exclude`), which no clone
 * shares, and the check says so as a note.
 */
/**
 * The lines themselves are in `ignore-rules.mjs` (`IGNORE_RULES`), beside the sample path each one has to cover:
 *   design-canvas/comments/, comments.json   the review notes, and an older install's flat file until it is migrated
 *   design-canvas/auth-state.json   the Playwright storage state the capture logs in with. Live session tokens: never committed.
 *   design-canvas/review/*, then a slash   built share pages (review-build.mjs output): pictures copied from shots/ and the team's
 *                                   review.json, both regenerated or read back from the live page. The template and the
 *                                   review/<slug>.json settings stay committed.
 *   design-canvas/rounds/           what a round leaves behind (round.mjs, capture.mjs): the dumped declaration, the pictures a
 *                                   capture replaced, the visual change report and the contact sheet. Scratch; the record of a
 *                                   round is git and the comments history.
 *
 * Git is asked, not the file. `git check-ignore` says, per path and through whichever source, what is ignored already (see
 * `planIgnores`): all of it, and `.gitignore` is not touched; some of it through a source that is not a `.gitignore`, so the project
 * keeps its canvas files local, `.gitignore` is never touched, and one line names the paths git does not ignore yet and the exclude
 * file to add them to (this installer writes only inside `--target`, so it never edits an exclude list); otherwise only the lines
 * git still misses are appended. Outside a git checkout it reads the file.
 */
/**
 * Local or shared. A local canvas (the default) is excluded whole through the repository's exclude list, which covers its scratch
 * too, so `.gitignore` and `.gitattributes` are not written at all. A shared canvas gets the lines below.
 */
/** One line each about what the install decided for the ignore rules and the project has to do by hand. Printed with the receipt. */
const ignoreLines = [];
if (share && !optInToSharing(target)) ignoreLines.push("Sharing: this is not a git checkout, so there is nothing to share the canvas through.");
const mode = canvasMode(target);
/* Not a git repository yet: nothing goes in .gitignore or .gitattributes, which a later commit would carry; a run after git init
   puts the canvas in the repository's exclude list instead. */
const keptOut = mode.mode !== "shared";
if (mode.mode === "none") ignoreLines.push(NO_GIT_YET);
if (mode.mode !== "none") {
  const excluded = excludeCanvas(target, mode.mode === "shared", planAppFiles(plan));
  if (excluded.changed) written.push(`${path.relative(target, excluded.file) || excluded.file} (the canvas's lines)`);
}
if (mode.mode === "local")
  ignoreLines.push(
    "Canvas: it stays on this machine. design-canvas/, its app folders and .next-canvas/ are in the repository's exclude list, so no commit carries them. " +
      "If the user asks for the canvas to be shared through git, run this installer again with --share.",
  );
if (mode.mode === "local" && trackedCanvas(target).length > 0) ignoreLines.push(`Canvas: ${trackedLine(target, trackedCanvas(target))}.`);
if (mode.why === "opted in")
  ignoreLines.push("Canvas: shared through git. Commit design-canvas/ and its routes for teammates to get it. Its lines in app files still stay local.");
const gitignorePath = path.join(target, ".gitignore");
const gitignore = existsSync(gitignorePath)
  ? readFileSync(gitignorePath, "utf8")
  : "";
const ignorePlan = keptOut ? { kind: "covered", lines: [] } : planIgnores(target, gitignore);
if (ignorePlan.kind === "local" && ignorePlan.missing.length > 0) {
  ignoreLines.push(
    `Ignore rules: .gitignore was left alone, because this project keeps canvas files out of git through ${ignorePlan.exclude}. ` +
      `git does not ignore ${ignorePlan.missing.map((one) => one.probe).join(", ")} yet: add ${ignorePlan.missing.map((one) => one.line).join(", ")} to that file.`,
  );
}
const missingIgnores = ignorePlan.lines;
if (missingIgnores.length > 0) {
  writeFileSync(
    gitignorePath,
    `${gitignore}${gitignore.endsWith("\n") || gitignore === "" ? "" : "\n"}
# design feedback from the review canvas, with its annotated pictures. One reviewer's working notes:
# consumed and then dead. The captured screens in design-canvas/shots/ are committed on purpose, so a
# fresh checkout of this shared canvas opens on real frames.
# DELETE WITH: the design-canvas/ folder.
${missingIgnores.join("\n")}
`,
    "utf8",
  );
  written.push(".gitignore");
}

/**
 * The capture manifest (`shots/<canvas>/manifest.json`) is generated and carries a per-file hash map, so one capture can add
 * thousands of changed lines to a diff. It is committed (the oracle reads it and a fresh checkout needs it), so it is marked as
 * generated: git shows it as one changed file and GitHub collapses it, and the tools read it as before.
 */
const ATTRIBUTES = [
  "design-canvas/shots/**/manifest.json -diff linguist-generated=true",
];
const attributesPath = path.join(target, ".gitattributes");
const attributes = existsSync(attributesPath) ? readFileSync(attributesPath, "utf8") : "";
const missingAttributes = keptOut ? [] : ATTRIBUTES.filter((line) => !attributes.includes(line.split(" ")[0]));
if (missingAttributes.length > 0) {
  writeFileSync(
    attributesPath,
    `${attributes}${attributes.endsWith("\n") || attributes === "" ? "" : "\n"}
# The capture manifest is generated by design-canvas and carries a per-file hash map. Committed on
# purpose, shown as one line rather than thousands.
# DELETE WITH: the design-canvas/ folder.
${missingAttributes.join("\n")}
`,
    "utf8",
  );
  written.push(".gitattributes");
}

/**
 * The canvas's local hooks, and how they stay local.
 *
 * Four entries in `.claude/settings.local.json`, the one settings file Claude Code keeps out of version control, running
 * the skill's `tool/hook.mjs` with the project named (`hookCommand` in seams.mjs): PreToolUse for Bash (the early refusals, and the
 * overlay before a git command, which may scan a long push, so it gets a minute), for Write, Edit and MultiEdit (the
 * early refusals before an edit, ten seconds) and for Read, Agent and Task (only a part's pending hand-over, ten seconds), and
 * PostToolUse for Bash, Write, Edit, MultiEdit and Read (the overlay and the parity
 * bases after a git command, the overlay after an edit, a picture opened after a Read, which drain.mjs asks for before a note is
 * marked worked: opened-pictures.mjs). Claude Code keys hooks by event, so one entry cannot serve them all. Entries an
 * older install wrote for other events are taken out. Four things keep the entries local rather than assumed to be:
 *
 *   - A tracked file is refused. If git tracks `.claude/settings.local.json`, an entry written into it would be committed, so
 *     nothing is written and one line says so.
 *   - The file is merged, never replaced. Whatever permissions, env and unrelated hooks the checkout already has stay exactly as
 *     they were; an entry is recognized by the tag its command ends with, or an older install's hook path, so a second run adds
 *     nothing and an older install's entries (a copied `design-canvas/hook.mjs`, and the three hook files before it) are replaced. An empty or whitespace-only file counts as `{}` and a leading byte-order mark
 *     is ignored.
 *   - Git is asked, not assumed. `git check-ignore` says whether the file is ignored here (a global ignore file often already covers
 *     it). When it is not, the rule goes into the repository's exclude list (`git rev-parse --git-path info/exclude`), never into a
 *     tracked .gitignore, anchored at the project: the same list the canvas's own lines go in (`excludeCanvas`), which no clone
 *     receives, in a linked worktree and in a project in a subfolder too.
 *   - A file that cannot be read is left alone. A settings file that is not valid JSON may be a work in progress.
 *
 * A failure is one line, and the install goes on.
 *
 * The command is a shell one-liner and not a bare `node` call because Claude Code can be started in a subfolder of the project:
 * `$CLAUDE_PROJECT_DIR` is tried first, then the git top level of it, and if neither holds a `design-canvas/` folder (a checkout the
 * canvas is not installed in), or the skill's hook is not where the install found it, it exits 0. A hook that fails must never block
 * an edit, so every way out is exit 0: node's stderr is dropped and its exit code ignored (a hook file with a missing import or a
 * syntax error makes node exit 1 before the hook's own handler exists). What the hook prints on stdout still reaches Claude Code.
 */
const LOCAL_SETTINGS = ".claude/settings.local.json";
/* The skill's own hook, by its absolute path on this machine: the entries are local to this checkout and this machine. */
const HOOK_COMMAND = hookCommand(path.join(SKILL, "tool", "hook.mjs"));
const HOOK_ENTRIES = {
  PreToolUse: [
    { matcher: "Bash", hooks: [{ type: "command", command: HOOK_COMMAND, timeout: 60 }] },
    { matcher: "Write|Edit|MultiEdit", hooks: [{ type: "command", command: HOOK_COMMAND, timeout: 10 }] },
    { matcher: "Read|Agent|Task", hooks: [{ type: "command", command: HOOK_COMMAND, timeout: 10 }] },
  ],
  PostToolUse: [
    { matcher: "Bash|Write|Edit|MultiEdit|Read", hooks: [{ type: "command", command: HOOK_COMMAND, timeout: 60 }] },
  ],
};
const hookLines = [];
const git = (...args) => spawnSync("git", ["-C", target, ...args], { encoding: "utf8" });
const isGit = (() => {
  const inside = git("rev-parse", "--is-inside-work-tree");
  return inside.status === 0 && inside.stdout.trim() === "true";
})();

/** One JSON object from a file: `{ value }` (an empty object when there is no file, or it is empty or only whitespace) or `{ error }`
 *  when it is not an object. A leading byte-order mark, which some editors write, is not part of the JSON. */
function readJsonObject(file) {
  if (!existsSync(file)) return { value: {} };
  try {
    const text = readFileSync(file, "utf8").replace(/^﻿/, "");
    if (text.trim() === "") return { value: {} };
    const value = JSON.parse(text);
    if (!value || typeof value !== "object" || Array.isArray(value)) return { error: "it is not one JSON object" };
    return { value };
  } catch (error) {
    return { error: `it is not valid JSON (${String(error.message).split("\n")[0]})` };
  }
}

/**
 * The settings file with the canvas's entries in place and the retired ones out, or `{ why }` when it cannot be written. Every
 * other key, entry and hook is kept where it was; an entry that also holds somebody else's hook keeps that hook.
 */
function mergeHooks() {
  /* `.claude` there as something other than a folder (a regular file, or a link that leads nowhere) can never hold the file. */
  const claudeDir = path.join(target, ".claude");
  const attempt = (probe) => {
    try {
      return probe();
    } catch {
      return false;
    }
  };
  if (attempt(() => lstatSync(claudeDir)) && !attempt(() => statSync(claudeDir).isDirectory())) return { why: `.claude exists in ${target} but is not a folder, so ${LOCAL_SETTINGS} cannot be created. Move it away and run again` };
  const read = readJsonObject(path.join(target, LOCAL_SETTINGS));
  if (read.error) return { why: `${LOCAL_SETTINGS} was left untouched because ${read.error}. Fix it and run again` };
  const settings = read.value;
  const hooks = settings.hooks ?? {};
  if (typeof hooks !== "object" || Array.isArray(hooks) || Object.keys(HOOK_ENTRIES).some((event) => !Array.isArray(hooks[event] ?? [])))
    return { why: `${LOCAL_SETTINGS} was left untouched because its "hooks" are not in the shape Claude Code reads. Fix it and run again` };
  const ours = (hook) => isCanvasHook(hook?.command);
  const next = { ...hooks };
  for (const event of new Set([...Object.keys(HOOK_ENTRIES), ...Object.keys(hooks)])) {
    if (!Array.isArray(hooks[event])) continue;
    const kept = [];
    for (const entry of hooks[event]) {
      if (!Array.isArray(entry?.hooks) || !entry.hooks.some(ours)) kept.push(entry);
      else if (entry.hooks.some((hook) => !ours(hook))) kept.push({ ...entry, hooks: entry.hooks.filter((hook) => !ours(hook)) });
    }
    if (kept.length > 0 || event in HOOK_ENTRIES) next[event] = kept;
    else delete next[event];
  }
  for (const [event, entries] of Object.entries(HOOK_ENTRIES)) next[event] = [...(next[event] ?? []), ...entries];
  /* Already exactly this (a second install): nothing to write. */
  return { settings: { ...settings, hooks: next }, unchanged: JSON.stringify(next) === JSON.stringify(hooks) };
}
/**
 * Prove git ignores the local settings file; when it does not, add the rule to the repository's exclude list. Returns null, or the
 * line that says what to do instead.
 */
function ignoreLocalSettings() {
  if (git("check-ignore", "-q", LOCAL_SETTINGS).status === 0) return null;
  /* An exclude pattern with a slash is anchored at the top of the repository, so a project in a subfolder needs its prefix. */
  const rule = `${git("rev-parse", "--show-prefix").stdout.trim()}${LOCAL_SETTINGS}`;
  const where = git("rev-parse", "--git-path", "info/exclude");
  if (where.status !== 0 || where.stdout.trim() === "") return `git does not ignore ${LOCAL_SETTINGS} and its exclude list could not be found. Add the line ${LOCAL_SETTINGS} to your global git ignore`;
  const exclude = path.resolve(target, where.stdout.trim());
  try {
    const existing = existsSync(exclude) ? readFileSync(exclude, "utf8") : "";
    mkdirSync(path.dirname(exclude), { recursive: true });
    writeFileSync(exclude, `${existing}${existing === "" || existing.endsWith("\n") ? "" : "\n"}${rule}\n`, "utf8");
  } catch (error) {
    return `git does not ignore ${LOCAL_SETTINGS} and the exclude list (${exclude}) could not be written (${String(error.message).split("\n")[0]}). Add the line ${rule} to it, then run again`;
  }
  if (git("check-ignore", "-q", LOCAL_SETTINGS).status !== 0) return `git still does not ignore ${LOCAL_SETTINGS} after the rule was added to ${exclude}. Add the line ${rule} to your global git ignore`;
  hookLines.push(`Canvas hooks: ${LOCAL_SETTINGS} was not ignored by git, so the rule is now in ${exclude} (the repository's own exclude list, nothing tracked).`);
  return null;
}

{
  /* The entries, on every install. Entries that ran another copy of the skill are rewritten to this one, said in one line. */
  const ownHook = path.join(SKILL, "tool", "hook.mjs");
  const elsewhere = hookFiles(target).filter((file) => realOr(path.dirname(path.dirname(file))) !== SKILL);
  let why = null;
  if (isGit && git("ls-files", "--error-unmatch", "--", LOCAL_SETTINGS).status === 0)
    why = `${LOCAL_SETTINGS} is tracked by git, so the hooks cannot be added privately (the entries would be committed): untrack that file and run again`;
  const merged = why ? null : mergeHooks();
  if (merged?.why) why = merged.why;
  if (!why && isGit && git("check-ignore", "-q", LOCAL_SETTINGS).status !== 0) why = ignoreLocalSettings();
  if (!why && !merged.unchanged) {
    try {
      mkdirSync(path.join(target, ".claude"), { recursive: true });
      writeFileSync(path.join(target, LOCAL_SETTINGS), `${JSON.stringify(merged.settings, null, 2)}\n`, "utf8");
      written.push(`${LOCAL_SETTINGS} (the canvas's hooks)`);
      if (elsewhere.length > 0) hookLines.push(`Canvas hooks: they ran ${elsewhere[0]}${existsSync(elsewhere[0]) ? ", another copy of the skill" : ", which is gone"}; they now run this copy, ${ownHook}.`);
    } catch (error) {
      why = `${LOCAL_SETTINGS} could not be written (${String(error.message).split("\n")[0]})`;
    }
  }
  if (why) hookLines.push(`Canvas hooks: not added. ${why}.`);
}

/**
 * An older install's leftovers, taken out before the seams are written (`cleanOlder` in seams.mjs): its setup in the team's files
 * goes back to the team's lines, a new file that holds only canvas lines goes, Playwright leaves the team's dependencies (the canvas
 * loads it from the skill), and an older starter's pin check gets the test-runner guard. What cannot be done safely is one line in `manual`, and the install then exits 1.
 */
const manual = [];
const olderLines = [];
const olderChanged = [];
{
  const older = mode.mode === "none" ? { changed: [], removed: [], manual: [], playwright: null } : cleanOlder(target, { local: mode.mode === "local" });
  manual.push(...older.manual);
  if (older.changed.length > 0)
    olderLines.push(
      `Older install: its setup lines are taken out of ${older.changed.join(", ")}, so ${older.changed.length === 1 ? "it is the team's file" : "they are the team's files"} again. ` +
        `Each file as it was is in ${OLDER_COPIES}/.`,
    );
  if (older.removed.length > 0)
    olderLines.push(`Older install: ${older.removed.join(", ")} held only canvas lines and git would have added ${older.removed.length === 1 ? "it" : "them"}, so ${older.removed.length === 1 ? "it is" : "they are"} removed (a copy is in ${OLDER_COPIES}/).`);
  for (const file of older.changed) written.push(`${file} (an older install's lines taken out)`);
  for (const file of older.removed) written.push(`${file} (an older install's file, removed)`);
  olderChanged.push(...older.changed);
  if (older.playwright !== null) olderLines.push("Playwright: it was among the team's dependencies for the canvas, so it is out of package.json. The canvas loads it from the skill.");
  const statesFile = path.join(target, "design-canvas", "project", "states.ts");
  const guarded = existsSync(statesFile) ? withPinsGuard(readFileSync(statesFile, "utf8")) : null;
  if (guarded !== null) {
    writeFileSync(statesFile, guarded);
    olderLines.push("Older starter: canvasPinsAllowed() in design-canvas/project/states.ts now says no under a test runner, as the shipped starter does.");
  }
}

/**
 * The canvas's lines in the project's own files, then the overlay that keeps them out of every commit (`tool/overlay.mjs`). The seams
 * are written first so the overlay's first sync registers their files. Outside a git checkout there is nothing to keep them out of.
 */
const seams = writeSeams(target, APP, { pin: needs.pin });
for (const file of seams.written) written.push(`${file} (the canvas's lines, marked ${LOCAL_MARK})`);
const at = (one) => `${one.file}:${one.line}`;
const seamLines = [];
if (seams.marked.length > 0)
  seamLines.push(`Older lines: an earlier install left ${seams.marked.length} canvas line(s) unmarked; they are marked ${LOCAL_MARK} now, so no commit carries them: ${seams.marked.map(at).join(", ")}.`);
for (const one of seams.manual)
  manual.push(`${at(one)}: an earlier install's canvas line ${JSON.stringify(one.text.slice(0, 80))} changes the team's own lines, so it was not marked: put the team's version back and add the canvas's part as a marked line of its own, or remove it`);
/* The adapter's lines in the team's files (`writeLocalLines` in seams.mjs), written before the overlay so its sync registers them. */
const planTodo = [];
if (plan) {
  const lines = writeLocalLines(target, plan.localLines, { label: planned.label });
  for (const file of lines.written) written.push(`${file} (the canvas's lines, marked ${LOCAL_MARK})`);
  for (const one of lines.marked)
    seamLines.push(`${one.file}: ${one.count} canvas line(s) had lost the ${LOCAL_MARK} mark and are marked again (a tool rewrote the file), so no commit carries them.`);
  manual.push(...lines.refused);
  /* The plan was read before the settings were written: once they hold the app's address, its to-do to set one is done. */
  let addressNow = null;
  try {
    addressNow = JSON.parse(readFileSync(path.join(target, "design-canvas", "settings.json"), "utf8"))?.appUrl ?? null;
  } catch {
    addressNow = null;
  }
  planTodo.push(...lines.todo, ...plan.todo.filter((line) => !(addressNow && /\bhas no address yet\b/.test(line))));
}
const overlayLines = [];
let overlayFailed = false;
if (mode.mode !== "none") {
  /* The skill's own overlay: the git hooks and the filter call it by its absolute path on this machine (`install` in overlay.mjs). */
  const OVERLAY = path.join(SKILL, "tool", "overlay.mjs");
  /* The runner is shared by every worktree of the repository, so another worktree's install from another copy may have written it. */
  const runnerBefore = runnerTarget(target);
  const run = spawnSync(process.execPath, [OVERLAY, "install"], { cwd: target, encoding: "utf8" });
  if (run.status === 0) {
    overlayLines.push(...run.stdout.split("\n").filter(Boolean));
    const runnerNow = runnerTarget(target);
    if (runnerNow && realOr(runnerNow) !== OVERLAY) {
      overlayLines.push(`Overlay: its runner still calls ${runnerNow}, not this copy's ${OVERLAY}, so git filters canvas lines with another copy. Run this install again.`);
      process.exitCode = 1;
    } else if (runnerBefore && realOr(runnerBefore) !== OVERLAY)
      overlayLines.push(`Overlay: its runner (shared by every worktree of this repository) called ${runnerBefore}${existsSync(runnerBefore) ? ", another copy of the skill" : ", which is gone"}; it now calls this copy, ${OVERLAY}.`);
    /* The retired agent lines were local lines: the overlay forgets them, so no checkout puts them back. */
    for (const file of agentsReleased) spawnSync(process.execPath, [OVERLAY, "release", file, "design-canvas:agents"], { cwd: target, encoding: "utf8" });
    /* The files an older install's lines were taken out of: the overlay's record of them is rewritten, so no checkout puts them back. */
    for (const file of olderChanged) spawnSync(process.execPath, [OVERLAY, "release", file], { cwd: target, encoding: "utf8" });
    /* An exploration's option files: kept out of commits like the rest of the canvas (`keepOptionsLocal` in overlay.mjs). */
    const options = spawnSync(process.execPath, [OVERLAY, "options", "--project", target], { cwd: target, encoding: "utf8" });
    if (options.status === 0) overlayLines.push(...options.stdout.split("\n").filter(Boolean));
  } else {
    overlayLines.push(`Overlay: not installed (${String(run.stderr || run.stdout).trim().split("\n")[0] || `exit ${run.status}`}), so canvas lines in app files could be committed. Fix it and run again.`);
    overlayFailed = true;
    process.exitCode = 1;
  }
}

console.log(`installed into ${target}\n`);
for (const file of written) console.log(`  wrote  ${file}`);
for (const file of kept)
  console.log(`  kept   ${file} (already there, not overwritten)`);

for (const line of agentLines) console.log(line);
if (agentLines.length > 0) console.log("");
const notes = [...moveLines, ...settingsLines, ...popupLines, ...ignoreLines, ...olderLines, ...seamLines, ...overlayLines];
for (const line of notes) console.log(line);
if (notes.length > 0) console.log("");
for (const line of hookLines) console.log(line);
if (hookLines.length > 0) console.log("");

/* The screen list is still the starter while its example flow is there. */
const starterFlows = (() => {
  try {
    return readFileSync(path.join(target, "design-canvas", "project", "flows.ts"), "utf8").includes('id: "example"');
  } catch {
    return true;
  }
})();
/* The list holds only what the agent adds by hand to the app's own files. The canvases themselves are snap's to declare (SKILL.md,
   "One command"): the hook refuses a canvas file written by hand, so a new install's starter is named after the list, beside the
   command, never as a file to write. */
const todo = [
  ...(needs.specimen
    ? [
        "No app shell on the specimen page. However this project decides a route renders without app chrome, put /design-canvas in " +
          "it (the whole subtree), so system-capture.mjs photographs each part alone and each exploration option draws only what it composes.",
      ]
    : []),
  ...seams.todo,
  ...importTodo,
  ...noPlace,
  ...planTodo,
  /* The check stops a capture on this, so it is named here, before a round finds it. */
  ...canvasWideGlobs(target).map(
    ({ file, glob }) =>
      `In ${file}, replace "${glob}" with "./design-canvas/project/**/*.{ts,tsx}" and end that line with a \`${LOCAL_MARK}\` comment: the ` +
      `wider glob rebuilds the app on every picture a capture writes and blanks the frames. The team's old line then shows as removed ` +
      `in git, so put it back before a commit meant for the team.`,
  ),
];
const tool = (name) => toolCommand(name);
console.log(`
Still to do by the agent, because every project does these differently. Each line added to an app file is
an added line only, ending in a \`${LOCAL_MARK}\` comment (or inside a \`${LOCAL_MARK} begin\` ... \`end\` block),
so it stays in this working copy and no commit carries it:

${todo.length > 0 ? todo.map((line, at) => `  ${at + 1}. ${line}`).join("\n") : "  Nothing: every piece is in place."}
${seams.written.length > 0 ? `\nMarked canvas lines written this run: ${seams.written.join(", ")}.\n` : ""}
${
  plan || DEVICE_ONLY.has(record.platform)
    ? `The canvas runs from the skill, beside the app, and nothing of it is in this project but its data and what
the ${supportLabel(record)} app compiles. Once a screen declares a state, project/system.tsx declares a set or a
question map exists, run this installer again: it adds what the app needs for it, or names it above when the
app has no place for it yet.`
    : `The canvas runs from the skill, beside the app, and nothing of it is in this project but its data. Once a screen
declares a state, or project/system.tsx declares a set, run this installer again: it adds the state pin or the
Design System specimen page, the only canvas pieces the app itself compiles.`
}

Each canvas is addressed by its slug, and the slug namespaces its pictures and its review:

  /design-canvas/<slug>                     the canvas, on its own server
  design-canvas/shots/<slug>/               its pictures
  design-canvas/comments/<slug>.json        its review
  design-canvas/comments/.history           every review's history, a git repo of its own

${
  starterFlows ? "No canvas is declared yet: snap declares each one from the running app, and the hook refuses a canvas file written by hand.\n" : ""
}Then one command makes, checks and serves the canvases (SKILL.md, "One command"):
  ${tool("snap.mjs")}                       one canvas per page of the app
  ${tool("snap.mjs")} --explore <slug>      an exploration round, from its question map

Both default to \`main\`, which is the starter registry's one entry, so a single-canvas project can pass
nothing. Upgrading an existing install: this installer moves an older install's copies out (kept in
${OLDER_COPIES}/), moves an older flat layout (design-canvas/comments.json, design-canvas/shots/) to the
namespaced paths once, retires what older layouts leave behind (the retired: lines), and takes an older install's
setup out of the team's files. The first capture after a flat layout moved recaptures every screen, because the
old manifest is set aside, not reused.
`);
/* What the install kept under rounds/older-install/ compiles nothing: its code files are renamed last, once every move is done. */
inertKept(target);

/**
 * The install check's verdict on what a commit would carry, asked after everything above (`overlayProblems`, the same function
 * `check-install.mjs` runs): whatever an older install left that this run could not take out safely is named, one line each with
 * its fix, together with the lines above that could not be done, and the install exits 1 so the agent acts on them.
 */
if (mode.mode !== "none" && !overlayFailed) {
  const here = process.cwd();
  process.chdir(target);
  try {
    const named = new Set(seams.manual.map((one) => JSON.stringify(at(one))));
    for (const failure of overlayProblems({ local: mode.mode === "local" }).failures) if (![...named].some((one) => failure.startsWith(one))) manual.push(failure);
  } finally {
    process.chdir(here);
  }
}
if (manual.length > 0) {
  console.log(`\nNot done, because it could not be done safely. Fix each, then run this installer again:\n${manual.map((line) => `  - ${line}`).join("\n")}`);
  process.exitCode = 1;
}

/* The downloads again, last: the lines said before them came first, and an output cut to its end keeps this one. */
const downloadsLine = (list) =>
  `Canvas tools: this install downloaded ${list
    .map(({ what, size, seconds }) => `${what}, ${size}, in ${seconds} second${seconds === 1 ? "" : "s"}`)
    .join(", and ")}.`;
const done = downloads.filter((one) => one.seconds !== null);
if (done.length > 0) console.log(`\n${downloadsLine(done)}`);
