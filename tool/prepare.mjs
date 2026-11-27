/**
 * design-canvas — a build-step app's `prepare` command, run before anything opens its pages.
 *
 *   prepareProject({ root, settings, say, force }) -> { rebuilt, why } | { rebuilt: false, why: null, error }
 *
 * Some apps serve files a build writes (a plain app whose `src/app.html` a script turns into `public/index.html`): an edit is
 * seen only once that build has run. The project names it in design-canvas/settings.json:
 *
 *   "prepare": "python3 build.py",              the command, run in the project's folder
 *   "prepareWatch": ["src"]                     run it again only when a file in one of these is newer than the last run
 *
 * The explorer, the capture run and the check every round makes before it opens anything (`checkDevServer` in dev-server.mjs)
 * call this, and a platform adapter may use it as its `prepare` hook (the same answer shape). The command runs:
 *   - when it has never run, or the last run was another command;
 *   - with a watch list, when a watched file, or any file inside a watched folder, changed after the last run (a folder's own time
 *     moves only when an entry is added or removed, so its files are read one by one);
 *   - with no watch list, on every call, except inside a run that already prepared the app: the tool that ran it marks its own
 *     process (`DESIGN_CANVAS_PREPARED`), and the tools it starts inherit that mark.
 * The last successful run is kept in design-canvas/rounds/prepare.json as `{ command, at, startedAt, seconds }`: `at` is the later of
 * the run's start and the newest watched file then (a file dated ahead of the clock does not run it on every call), the time a
 * watched file must pass to run it again. A record holding only `at` (a platform adapter's `prepare` hook writes that shape) counts
 * the same. A command that fails returns `error` (its exit and its last lines) and leaves no record, so the next call runs it
 * again. No `prepare` setting: nothing runs. This is the one implementation: an adapter's `prepare` hook calls it.
 *
 * The command is split into words and run without a shell, as `buildCommand` and `serveCommand` are (`parts` in production-app.mjs).
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { spawn } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";

import { parts } from "./production-app.mjs";
import { readSettingsSafe } from "./project-settings.mjs";

/** The mark a run that prepared the app leaves in its environment, holding the command it ran. */
export const PREPARED_MARK = "DESIGN_CANVAS_PREPARED";
/** How many of the command's last lines explain a failure. */
const TAIL_LINES = 12;
/** A build that has not finished in this long is stopped and reported. */
const DEFAULT_TIMEOUT_MS = 10 * 60 * 1000;

const recordFile = (root) => path.join(root, "design-canvas", "rounds", "prepare.json");
const relative = (root, file) => path.relative(root, file).split(path.sep).join("/");

function lastRun(root) {
  try {
    const record = JSON.parse(readFileSync(recordFile(root), "utf8"));
    const since = Number.isFinite(record?.at) ? record.at : record?.startedAt;
    return typeof record?.command === "string" && Number.isFinite(since) ? { ...record, since } : null;
  } catch {
    return null;
  }
}

/** The newest modification time among files and folders (a folder by every file in it), with that file, or null when none exists. */
function newest(paths) {
  let found = null;
  const visit = (at, depth) => {
    let stat;
    try {
      stat = statSync(at);
    } catch {
      return;
    }
    if (!stat.isDirectory()) {
      if (!found || stat.mtimeMs > found.time) found = { time: stat.mtimeMs, file: at };
      return;
    }
    if (depth > 8) return;
    for (const name of readdirSync(at)) if (!name.startsWith(".") && name !== "node_modules") visit(path.join(at, name), depth + 1);
  };
  for (const one of paths) visit(one, 0);
  return found;
}

/** Run `command` in `root`, its output kept: `{ code, tail }`. */
function runCommand(command, root, timeoutMs) {
  return new Promise((resolve) => {
    const [bin, ...args] = parts(command);
    const tail = [];
    const keep = (chunk) => {
      for (const line of String(chunk).split(/\r?\n/)) if (line.trim()) tail.push(line);
      tail.splice(0, Math.max(0, tail.length - TAIL_LINES));
    };
    let child;
    try {
      child = spawn(bin, args, { cwd: root, stdio: ["ignore", "pipe", "pipe"], env: process.env });
    } catch (error) {
      resolve({ code: null, tail: [String(error?.message ?? error)] });
      return;
    }
    child.stdout.on("data", keep);
    child.stderr.on("data", keep);
    const timer = setTimeout(() => {
      keep(`stopped after ${Math.round(timeoutMs / 1000)} s`);
      child.kill("SIGTERM");
    }, timeoutMs);
    child.on("error", (error) => {
      clearTimeout(timer);
      resolve({ code: null, tail: [...tail, `could not be started (${error.message})`] });
    });
    child.on("close", (code, signal) => {
      clearTimeout(timer);
      resolve({ code: code ?? (signal ? `${signal}` : null), tail });
    });
  });
}

/**
 * Run the project's `prepare` when it is due (see the header). `settings` is the project's parsed settings; left out, they are read
 * from the project. `force` runs it whatever the files say. `say` gets one line when it runs.
 */
export async function prepareProject({ root, settings, say = () => {}, force = false, timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  const chosen = settings === undefined ? (readSettingsSafe(path.join(root, "design-canvas")).settings ?? {}) : (settings ?? {});
  const command = typeof chosen.prepare === "string" && chosen.prepare.trim() ? chosen.prepare.trim() : null;
  if (!command) return { rebuilt: false, why: null };
  const watched = Array.isArray(chosen.prepareWatch) ? chosen.prepareWatch.map((one) => path.resolve(root, one)) : [];
  const last = lastRun(root);

  let why = null;
  if (force) why = "asked to run it";
  else if (!last) why = "the first run (no earlier run on record)";
  else if (last.command !== command) why = `the command changed since the last run (it was ${last.command})`;
  else if (watched.length > 0) {
    const changed = newest(watched);
    if (changed && changed.time > last.since) why = `${relative(root, changed.file)} is newer than the last run`;
  } else if (process.env[PREPARED_MARK] !== command) why = "no prepareWatch names what it builds from, so it runs before every run";
  if (!why) return { rebuilt: false, why: watched.length > 0 ? "no watched file changed since the last run" : "already run for this run" };

  const startedAt = Date.now();
  const watchedAt = watched.length > 0 ? (newest(watched)?.time ?? -Infinity) : -Infinity;
  say(`preparing the app: ${command} (${why})`);
  const { code, tail } = await runCommand(command, root, timeoutMs);
  if (code !== 0) {
    const ended = code === null ? "could not be run" : /^\d+$/.test(String(code)) ? `exited with code ${code}` : `was stopped by ${code}`;
    return { rebuilt: false, why: null, error: `${command} ${ended}${tail.length ? `; its last lines:\n${tail.map((line) => `    ${line}`).join("\n")}` : ", and printed nothing"}` };
  }
  try {
    mkdirSync(path.dirname(recordFile(root)), { recursive: true });
    writeFileSync(recordFile(root), `${JSON.stringify({ command, at: Math.max(startedAt, watchedAt), startedAt, seconds: Number(((Date.now() - startedAt) / 1000).toFixed(1)) }, null, 2)}\n`);
  } catch {
    /* A record that cannot be written only means the next call runs it again. */
  }
  process.env[PREPARED_MARK] = command;
  return { rebuilt: true, why: `${command}, ${why}, took ${((Date.now() - startedAt) / 1000).toFixed(1)} s` };
}
