#!/usr/bin/env node
/**
 * design-canvas: the rest of an iPhone Design System run, in the background, after the snap gave its link (the route its
 * measurement chose: the parts and tokens drawn by the app first, in a few minutes; the slow steps after). In order:
 *
 *   1. the scope's frames photographed before every part was wrapped as it is now, photographed again, so each records where
 *      the parts sit; then Where It's Used written into every frame (`system-generate.mjs --parts-in-place`)
 *   2. the sets written again from what those frames recorded (a part the app cannot draw alone is cut from its screen), and
 *      only the sets that changed photographed (`system-capture.mjs --skip-unchanged --no-pressed`)
 *   3. the Pressed cells, a press held on each (`system-capture.mjs --pressed-only`)
 *   4. Cleanup again (`components.mjs audit`), now that the screens say where each part is used, then the design code's own
 *      items (ios/token-cleanup.mjs: a token declared twice, one value under two names, unused tokens, values written by hand)
 *
 *   node <skill>/tool/ios/later.mjs [--project <dir>]
 *
 * Each step's lines go to design-canvas/rounds/system-later.log; design-canvas/rounds/system-later.json says where it stands
 * (`{ status: "running" | "done" | "failed", pid, at, steps: [{ name, status, seconds }] }`), so a later run or the agent can tell
 * the reviewer. One at a time: a second start while one runs says so and stops.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { spawn, spawnSync } from "node:child_process";
import { closeSync, mkdirSync, openSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const TOOL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const LATER_STATE = path.join("rounds", "system-later.json");
export const LATER_LOG = path.join("rounds", "system-later.log");

const readJson = (file) => {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
};
const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

/** Whether a background run is going now. */
export function laterRunning(canvasDir) {
  const state = readJson(path.join(canvasDir, LATER_STATE));
  return Boolean(state && state.status === "running" && state.pid && alive(state.pid));
}

/**
 * Starts the background run, detached, its output in the log; returns the line the snap says, or null when one already runs.
 * `spawnFn` stands in for the start in tests.
 */
export function startLater({ root, canvasDir, spawnFn = spawn }) {
  if (laterRunning(canvasDir)) return null;
  mkdirSync(path.join(canvasDir, "rounds"), { recursive: true });
  const log = openSync(path.join(canvasDir, LATER_LOG), "w");
  const child = spawnFn(process.execPath, [fileURLToPath(import.meta.url), "--project", root], { cwd: root, detached: true, stdio: ["ignore", log, log] });
  closeSync(log);
  child.unref?.();
  writeFileSync(path.join(canvasDir, LATER_STATE), `${JSON.stringify({ status: "running", pid: child.pid ?? null, at: new Date().toISOString(), steps: [] }, null, 2)}\n`);
  return `the rest of the Design System is added in the background (Where It's Used, parts cut from their screens, Pressed, Cleanup again): design-canvas/${LATER_LOG.split(path.sep).join("/")}, its state in design-canvas/${LATER_STATE.split(path.sep).join("/")}`;
}

/** The steps in order (see the header), as `[name, file, args]`; the frames to photograph again are read when it runs. */
export function laterSteps(stale) {
  return [
    ["wrapping every part in its two local lines, so the screens record where each sits", "system-generate.mjs", ["--wrap-parts"]],
    ["building the app with the parts wrapped", "ios/prepare.mjs", []],
    ...stale.map(({ slug, frames }) => [`photographing ${frames.length} frame(s) of ${slug} again, so they record where each part sits`, "capture-device.mjs", ["--canvas", slug, "--only", frames.join(",")]]),
    ["recording where each Design System part is used", "system-generate.mjs", ["--parts-in-place"]],
    ["writing the Design System sets again from what the screens recorded", "system-generate.mjs", []],
    ["photographing the Design System sets that changed", "system-capture.mjs", ["--skip-unchanged", "--no-pressed"]],
    ["photographing the Pressed cells, a press held on each", "system-capture.mjs", ["--pressed-only"]],
    ["finding what to clean up in the Design System", "components.mjs", ["audit"]],
    ["finding what to clean up in the design code", "ios/token-cleanup.mjs", []],
  ];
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
  const stateFile = path.join(canvasDir, LATER_STATE);
  const state = { status: "running", pid: process.pid, at: new Date().toISOString(), steps: [] };
  const save = () => writeFileSync(stateFile, `${JSON.stringify(state, null, 2)}\n`);
  save();
  const { readSystemScope, shotsOf } = await import("../system-generate.mjs");
  const { markedHash } = await import("./part-lines.mjs");
  const { unplacedFrames } = await import("../snap.mjs");
  const kept = readSystemScope(canvasDir);
  const slugs = shotsOf(canvasDir, { scope: kept?.scope ?? "all", canvases: kept?.canvases ?? [] }).slugs;
  /* Only frames a canvas still declares are photographed again (a leftover picture is never asked for), as the snap does. */
  const { screensFor } = await import("../dump-screens.mjs");
  const declared = new Map();
  for (const one of slugs) {
    try {
      declared.set(one, new Set(((await screensFor(canvasDir, one)).screens ?? []).map((screen) => screen.id)));
    } catch {
      /* No declaration read: every frame of it counts. */
    }
  }
  let failed = false;
  const runStep = ([name, file, args]) => {
    const started = Date.now();
    console.log(`\n== ${name}`);
    const done = spawnSync(process.execPath, [path.join(TOOL, file), ...args], { cwd: root, stdio: "inherit", env: { ...process.env, DESIGN_CANVAS_LATER: "1" } });
    const seconds = Math.round((Date.now() - started) / 1000);
    state.steps.push({ name, status: done.status ?? 1, seconds });
    save();
    console.log(`== ${name}: ${done.status === 0 ? "done" : `exit ${done.status}`} in ${seconds} s`);
    if (done.status !== 0 && /capture|prepare/.test(file)) failed = true;
  };
  /* The parts wrapped and the app built first: only then is it known which frames record where the parts sit. */
  for (const one of laterSteps([]).slice(0, 2)) runStep(one);
  for (const one of laterSteps(unplacedFrames(canvasDir, slugs, markedHash(canvasDir), { declared })).slice(2)) runStep(one);
  state.status = failed ? "failed" : "done";
  state.endedAt = new Date().toISOString();
  save();
  /* What this run finished reaches the person's page only once the Design System's pass is recorded (passed-state.mjs). */
  try {
    const { passSystem } = await import("../pass-system.mjs");
    for (const line of await passSystem(canvasDir)) console.log(line);
  } catch (error) {
    console.log(`the Design System's pass could not be recorded: ${String(error?.message ?? error).split("\n")[0]}`);
  }
  console.log(`\nthe rest of the Design System: ${state.status}, ${state.steps.reduce((n, one) => n + one.seconds, 0)} s`);
}
