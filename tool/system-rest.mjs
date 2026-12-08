#!/usr/bin/env node
/**
 * design-canvas: the Design System's background job, the one heavy job at a time against the app server.
 *
 * A snap whose Design System is photographed after its link (a narrowed or dev-server run, or the rest of a core-first one)
 * starts this job, detached. Its state is design-canvas/rounds/system-rest.json (`{ status, pid, at, steps, holder? }`), its
 * lines go to design-canvas/rounds/system-rest.log.
 *
 * A capture, an exploration round or a snap never runs beside it: each holds it from its start (`holdRest`: its pid among the
 * state's `holders`, a running job's process group stopped, the state "held") until it exits (`releaseRest`), and the last
 * holder to exit starts it again, so the reviewer's round is never delayed by it. A job started while a run holds it waits,
 * "held", for that run to end. The job's pictures are written once, at its end, so a stopped job starts over; its steps skip
 * what an earlier finished job already photographed (`--skip-unchanged`). A process a holder or the job started carries
 * `HELD_ENV` (that pid) and holds nothing while that pid lives. A dead pid counts for nothing: a state whose job died is
 * ignored, and a holder that died is dropped by the next run, which starts the held job when it ends.
 *
 *   node <skill>/tool/system-rest.mjs --project <root>     the job: the steps its state names, in order
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { spawn, spawnSync } from "node:child_process";
import { closeSync, mkdirSync, openSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const TOOL = path.dirname(fileURLToPath(import.meta.url));
export const REST_STATE = path.join("rounds", "system-rest.json");
export const REST_LOG = path.join("rounds", "system-rest.log");
/** The pid of the holder or the job that started this process: while it lives, this process neither holds nor starts the job. */
export const HELD_ENV = "DESIGN_CANVAS_SYSTEM_HELD";
/** How long a stopped job is given to end before its process group is killed outright. */
export const STOP_WAIT_MS = 10_000;

const stateFile = (canvasDir) => path.join(canvasDir, REST_STATE);
export function readRest(canvasDir) {
  try {
    return JSON.parse(readFileSync(stateFile(canvasDir), "utf8"));
  } catch {
    return null;
  }
}
const writeRest = (canvasDir, state) => {
  mkdirSync(path.dirname(stateFile(canvasDir)), { recursive: true });
  const temp = `${stateFile(canvasDir)}.${process.pid}.tmp`;
  writeFileSync(temp, `${JSON.stringify(state, null, 2)}\n`);
  renameSync(temp, stateFile(canvasDir));
};
export const alive = (pid) => {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === "EPERM";
  }
};

/** Whether the job is photographing now: its state says running and its pid is alive. A dead pid is a stale state. */
export function restRunning(canvasDir) {
  const state = readRest(canvasDir);
  return Boolean(state && state.status === "running" && alive(state.pid));
}

/** The runs that hold the job now: live pids only, this process's own left out unless `self`. */
const liveHolders = (state, { self = false } = {}) => (Array.isArray(state?.holders) ? state.holders : []).filter((pid) => alive(pid) && (self || pid !== process.pid));

/**
 * Starts the job with `steps` (`[{ name, file, args }]`, `file` a tool's name, or `{ name, sets: { args, fromCode } }` for writing
 * the sets), detached in a process group of its own, its output in the log. A job already running is stopped first: the new one
 * replaces it. While another run holds it, the job is only recorded, "held", and the last holder starts it. Returns its pid, or
 * null when it waits. `spawnFn` stands in for the start in tests.
 */
export function startRest({ root, canvasDir, steps, spawnFn = spawn }) {
  const before = readRest(canvasDir);
  if (before?.status === "running" && alive(before.pid)) stopGroup(before.pid);
  const holders = liveHolders(before, { self: true });
  if (holders.some((pid) => pid !== process.pid)) {
    writeRest(canvasDir, { status: "held", pid: null, at: new Date().toISOString(), steps, holders });
    return null;
  }
  /* The steps are in the state before the job starts: it reads them from there. */
  const state = { status: "running", pid: null, at: new Date().toISOString(), steps, holders };
  writeRest(canvasDir, state);
  const log = openSync(path.join(canvasDir, REST_LOG), "w");
  const env = { ...process.env };
  delete env[HELD_ENV];
  const child = spawnFn(process.execPath, [fileURLToPath(import.meta.url), "--project", root], { cwd: root, detached: true, stdio: ["ignore", log, log], env });
  closeSync(log);
  child.unref?.();
  writeRest(canvasDir, { ...state, pid: child.pid ?? null });
  return child.pid ?? null;
}

const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
/** Whether any process of the job's group (the job, a step, a browser) is still there. */
const groupAlive = (pid) => {
  try {
    process.kill(-pid, 0);
    return true;
  } catch (error) {
    return error.code === "EPERM" || alive(pid);
  }
};
/**
 * Stops the job's whole process group (its steps and their browsers), waiting until every process of it ended, at most
 * `STOP_WAIT_MS`, before killing it outright.
 */
function stopGroup(pid) {
  const signal = (name) => {
    try {
      process.kill(-pid, name);
    } catch {
      try {
        process.kill(pid, name);
      } catch {
        /* Already ended. */
      }
    }
  };
  signal("SIGTERM");
  for (const until = Date.now() + STOP_WAIT_MS; groupAlive(pid) && Date.now() < until; ) pause(100);
  if (groupAlive(pid)) signal("SIGKILL");
}

/**
 * Called at the start of a capture, an exploration round or a snap: this process is recorded among the holders, a running job is
 * stopped, and when this process exits it is dropped and the held job started again unless another run still holds it. Returns
 * the line to say, or null when nothing was running. Nothing is done in a process whose holder or job still lives (`HELD_ENV`).
 */
export function holdRest({ root, canvasDir, onExit = (release) => process.on("exit", release) }) {
  const by = Number(process.env[HELD_ENV]);
  if (by && by !== process.pid && alive(by)) return null;
  process.env[HELD_ENV] = String(process.pid);
  const state = readRest(canvasDir) ?? { status: "idle", pid: null, steps: null };
  const holders = [...liveHolders(state), process.pid];
  onExit(() => releaseRest({ root, canvasDir }));
  if (state.status === "running" && alive(state.pid)) {
    stopGroup(state.pid);
    writeRest(canvasDir, { ...state, status: "held", pid: null, holders });
    return `the Design System's background job is stopped while this run uses the app server, and starts again when it ends (design-canvas/${REST_STATE.split(path.sep).join("/")})`;
  }
  /* A job that ended, or whose pid died, stays as it is; this run is only recorded, so no job starts beside it. */
  writeRest(canvasDir, { ...state, holders });
  return null;
}

/**
 * Drops this process from the holders and starts the held job again when no other run holds it. Synchronous, for an exit
 * handler. Returns the new pid, or null.
 */
export function releaseRest({ root, canvasDir, spawnFn = spawn }) {
  const state = readRest(canvasDir);
  if (!state) return null;
  const holders = liveHolders(state);
  if (state.status !== "held" || holders.length > 0 || !Array.isArray(state.steps)) {
    writeRest(canvasDir, { ...state, holders });
    return null;
  }
  return startRest({ root, canvasDir, steps: state.steps, spawnFn });
}

const runDirectly = (() => {
  try {
    return Boolean(process.argv[1]) && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
  } catch {
    return false;
  }
})();

if (runDirectly) {
  const at = process.argv.indexOf("--project");
  const root = path.resolve(at > -1 ? process.argv[at + 1] : process.cwd());
  const canvasDir = path.join(root, "design-canvas");
  process.env[HELD_ENV] = String(process.pid);
  const mine = () => readRest(canvasDir)?.pid === process.pid;
  const steps = readRest(canvasDir)?.steps ?? [];
  let failed = false;
  const results = new Map();
  for (const one of steps) {
    if (one.when && results.get(one.when) !== 0) continue;
    const started = Date.now();
    console.log(`\n== ${one.name}`);
    let status = 0;
    if (one.sets) {
      /* The sets, written as the snap writes them before a build: the generated file taken into the project's own, and the
         install run again when the sets now need a piece it adds (the specimen page). */
      const { declaresSets } = await import("../scripts/in-project.mjs");
      const before = declaresSets(root);
      const written = spawnSync(process.execPath, [path.join(TOOL, "system-generate.mjs"), ...one.sets.args, "--project", root], { cwd: root, encoding: "utf8" });
      process.stdout.write(`${written.stdout ?? ""}${written.stderr ?? ""}`);
      status = written.status ?? 1;
      if (one.sets.fromCode && /^no Design System: the code defines no component/m.test(written.stdout ?? "")) {
        console.log("nothing to photograph");
        break;
      }
      if (status === 0) {
        const { takeGenerated } = await import("./system-generate.mjs");
        if (takeGenerated(path.join(canvasDir, "project", "system.tsx"))) console.log("took the generated sets into design-canvas/project/system.tsx");
        if (!before && declaresSets(root)) await (await import("../scripts/catch-up.mjs")).catchUp({ who: "system-rest", root, full: true, installFirst: true, say: (line) => console.log(line) });
      }
    } else status = spawnSync(process.execPath, [path.join(TOOL, one.file), ...one.args, "--project", root], { cwd: root, stdio: "inherit" }).status ?? 1;
    results.set(one.name, status);
    console.log(`== ${one.name}: exit ${status} in ${Math.round((Date.now() - started) / 1000)}s`);
    if (status !== 0) failed = true;
    if (one.must && status !== 0) break;
  }
  /* A job stopped and replaced by a newer one leaves the newer one's state alone. */
  if (mine()) writeRest(canvasDir, { ...readRest(canvasDir), status: failed ? "failed" : "done", pid: process.pid, ended: new Date().toISOString() });
}
