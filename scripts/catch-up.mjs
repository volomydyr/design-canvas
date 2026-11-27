/**
 * design-canvas — what every entry tool does before its own work: refuse a system the skill does not run on, in one line, and bring
 * the project up to the skill that is running it.
 *
 * Why a project falls behind. The tools live once, in the skill, and the project holds a few absolute paths into it, written by the
 * installer (scripts/install-canvas.mjs):
 *
 *   .claude/settings.local.json      the canvas's Claude Code hook entries, each running <skill>/tool/hook.mjs (`hookCommand` in
 *                                    seams.mjs)
 *   <git common dir>/design-canvas/run   the overlay's runner, which git's filter and the pre-commit and pre-push hooks call; it runs
 *                                    <skill>/tool/overlay.mjs (`install` in tool/overlay.mjs)
 *
 * and copies of a few of its files (the kit in design-canvas/core/, an adapter's files in the app). A plugin install keeps each
 * version of the skill in a folder of its own, named by its commit, so every update moves the skill and the old folder may be
 * removed. Until the installer runs again from the new folder, those paths name the old one.
 *
 * What happens before the catch-up runs (each one is held by tool/tests/catch-up.test.mjs):
 *   - a hook entry whose file is gone does nothing and exits 0 (`[ -f "$f" ] || exit 0`), so the person's session is never blocked;
 *     the canvas's reminders and push guard are off until the catch-up;
 *   - the overlay's runner exits 127 when its file is gone: git's filter then passes files through unfiltered (git prints an error
 *     line per filtered file, and `git add` still succeeds), and the pre-commit and pre-push hooks fall back to their own shell check,
 *     which refuses a commit or a push that carries a marked canvas line.
 *
 * The catch-up (`catchUp`), run by every entry tool:
 *   - `full` (snap.mjs and explore-round.mjs, which build a canvas): the install check every time, the installer when it fails, and
 *     the check again, which must pass. This is the step the two tools always had. With `installFirst` (snap, right after the
 *     Design System sets make the app need the specimen page) the installer runs at once, then the check.
 *   - otherwise (every other entry tool): a few file reads decide (`behind`): a hook entry or the overlay's runner names a skill
 *     folder other than this one, or the skill's own packages are missing (a new folder has none). Only then the installer runs, then
 *     the check. Nothing is printed when the project is current. A check that still fails is said in lines and the tool goes on; the next run tries again.
 *
 * Only `node:` modules and the skill's own scripts are imported, so this loads before the skill's packages are installed.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { hookFileOf, skillDepsOff } from "./seams.mjs";

/** The skill this file belongs to. */
export const SKILL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const real = (at) => {
  try {
    return realpathSync(at);
  } catch {
    return path.resolve(at);
  }
};

/* ------------------------------------------------------------------ the systems the skill runs on */

/**
 * The line for a system the skill does not run on, or null. Windows: the overlay's git hooks and runner are `/bin/sh` scripts, the
 * Claude Code hook entries run through `sh -c`, and the browser cleanup reads `ps` and process groups, so a run would fail somewhere
 * deep inside instead of at its start.
 */
export function unsupportedLine(platform = process.platform) {
  if (platform !== "win32") return null;
  return (
    "Design Canvas does not run on Windows: its git hooks, its Claude Code hook and its browser cleanup are written for a Unix shell. " +
    "It is built and tested on macOS; Linux should work for web apps but has not been tested yet"
  );
}

/** Stop at once, in one line, on a system the skill does not run on. Exit 2: the run could not start. */
export function refuseUnsupported(who, platform = process.platform) {
  const line = unsupportedLine(platform);
  if (!line) return;
  console.error(`${who}: ${line}`);
  process.exit(2);
}

/* ------------------------------------------------------------------ where the project points */

/** The hook files the project's Claude Code hook entries run, as written (an older install's entries name none). */
export function hookFiles(root) {
  let hooks = {};
  try {
    hooks = JSON.parse(readFileSync(path.join(root, ".claude", "settings.local.json"), "utf8").replace(/^\uFEFF/, ""))?.hooks ?? {};
  } catch {
    return [];
  }
  const files = new Set();
  for (const list of Object.values(hooks ?? {}))
    for (const entry of Array.isArray(list) ? list : []) for (const hook of entry?.hooks ?? []) if (typeof hook?.command === "string") files.add(hookFileOf(hook.command));
  files.delete(null);
  return [...files];
}

/** The overlay file the repository's runner calls, or null when the repository has no runner (no git, or no install). */
export function runnerTarget(root) {
  const common = spawnSync("git", ["-C", root, "rev-parse", "--git-common-dir"], { encoding: "utf8" });
  if (common.status !== 0) return null;
  const runner = path.join(path.resolve(root, common.stdout.trim()), "design-canvas", "run");
  let text;
  try {
    text = readFileSync(runner, "utf8");
  } catch {
    return null;
  }
  return /^T='((?:[^']|'\\'')*)'$/m.exec(text)?.[1]?.replace(/'\\''/g, "'") ?? null;
}

/**
 * Why the project is behind the skill at `skill`, as plain reasons, or an empty list when it is current. File reads only, and one
 * `git rev-parse`: every entry tool asks it.
 */
export function behind({ root, skill = SKILL }) {
  const here = real(skill);
  const ours = (file, name) => real(path.dirname(path.dirname(file))) === here && path.basename(file) === name;
  const reasons = [];
  const elsewhere = hookFiles(root).filter((file) => !ours(file, "hook.mjs"));
  if (elsewhere.length > 0)
    reasons.push(`its Claude Code hook runs ${elsewhere[0]}${existsSync(elsewhere[0]) ? ", another copy of the skill" : ", which is gone"}`);
  const runner = runnerTarget(root);
  if (runner && !ours(runner, "overlay.mjs")) reasons.push(`its git overlay runs ${runner}${existsSync(runner) ? ", another copy of the skill" : ", which is gone"}`);
  if (skillDepsOff(skill).length > 0) reasons.push("the skill's own packages are not installed in its folder yet");
  return reasons;
}

/* ------------------------------------------------------------------ the catch-up */

/** A script run with this node, its output collected and not shown: `{ status, output }`. */
function quietRun(file, args, cwd) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [file, ...args], { cwd, stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    child.stdout.on("data", (chunk) => (output += chunk));
    child.stderr.on("data", (chunk) => (output += chunk));
    child.on("error", () => resolve({ status: 1, output }));
    child.on("close", (status) => resolve({ status: status ?? 1, output }));
  });
}

/** The failure lines of the install check (`  - ...` after its count line). */
const failuresOf = (output) => {
  const lines = String(output).split("\n");
  const at = lines.findIndex((line) => /FAILURE\(S\):$/.test(line));
  return at < 0 ? [] : lines.slice(at + 1).filter((line) => line.startsWith("  - ")).map((line) => line.slice(4));
};

/**
 * Bring the project at `root` up to the skill at `skill`. Returns `{ ran, ok }`: whether the installer ran, and whether the check
 * after it passed (true when nothing had to run).
 *
 * `run(name, file, args, { must })` runs one script and returns `{ status, output }`; a `full` caller passes its own step (its
 * output shown, its timing kept, a `must` failure ending the run). `afterInstall()` runs between the installer and the check
 * again. `say(line)` prints one line for the person.
 */
export async function catchUp({ root, who = "design-canvas", full = false, installFirst = false, skill = SKILL, run = null, say = (line) => console.error(`${who}: ${line}`), afterInstall = () => undefined }) {
  const runOne = run ?? ((name, file, args) => quietRun(file, args, root));
  const check = (must, name = "checking the install") => runOne(name, path.join(skill, "scripts", "check-install.mjs"), ["--target", root, "--working"], { must, project: false });
  const install = () => runOne("installing the canvas", path.join(skill, "scripts", "install-canvas.mjs"), ["--target", root], { must: false, project: false });

  if (full) {
    /* `installFirst`: the caller knows the project owes the install something new (the sets it has just written need the specimen
       page), so the check that would only fail is not run first. */
    if (!installFirst) {
      const first = await check(false);
      if (first.status === 0) return { ran: false, ok: true };
    }
    /* The check that follows decides: the installer also names what a commit would carry, which a round does not stop on. */
    const installed = await install();
    afterInstall();
    const again = await check(true, "checking the install again");
    /* What the installer could not do and the round does not need, kept in view rather than dropped. */
    if (installed.status !== 0) {
      const lines = installed.output.split("\n");
      const at = lines.findIndex((line) => line.startsWith("Not done"));
      for (const line of at < 0 ? [] : lines.slice(at + 1).filter((one) => one.startsWith("  - "))) say(`note from the install: ${line.slice(4)}`);
    }
    return { ran: true, ok: again.status === 0 };
  }

  /* A folder with no canvas yet is the building tools' to install; nothing else catches it up. */
  if (!existsSync(path.join(root, "design-canvas"))) return { ran: false, ok: true };
  const reasons = behind({ root, skill });
  if (reasons.length === 0) return { ran: false, ok: true };
  say(`the skill was updated or moved (${reasons[0]}), so this project catches up first: the installer runs from ${real(skill)}`);
  const installed = await install();
  afterInstall();
  const again = await check(false, "checking the install again");
  if (again.status === 0) {
    say("the project is caught up with the skill");
    return { ran: true, ok: true };
  }
  const failures = failuresOf(again.output);
  const said = failures.length > 0 ? failures : installed.output.trim().split("\n").slice(-3);
  say(`the project could not catch up with the skill, so this run goes on as it is; the next run tries again. What stands in the way:`);
  for (const line of said.slice(0, 5)) say(`  ${line}`);
  return { ran: true, ok: false };
}

/**
 * The start of every entry tool's run: the system check, then the catch-up. `full` for the tools that build a canvas, which pass
 * their own `run` (see `catchUp`).
 */
export async function startOfRun({ who, root, ...rest }) {
  refuseUnsupported(who);
  return catchUp({ who, root, ...rest });
}
