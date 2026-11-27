/**
 * design-canvas — what a capture must have done before the next one, kept per canvas in `rounds/<slug>/last-run.json`:
 *
 *   Failed frames first. A frame that failed stays on record until it passes. While any does, every capture takes those frames
 *   too, first, before the rest of what it was asked for (`--only`, the changed frames or `--all`), so a frame that failed is
 *   never skipped or hidden by a run that photographs others; if it fails again, the run reports it and it stays on record.
 *
 * It holds only in an agent's session (`CLAUDECODE`) in a project whose hooks the install wrote: a capture a person runs from a
 * terminal takes exactly what it names.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";

import { toolCommand } from "./project-root.mjs";

/** The record of a canvas's last capture. */
export const runFile = (canvasDir, slug) => path.join(canvasDir, "rounds", slug, "last-run.json");

/**
 * The record: `failed` (frame ids, in the order they failed) and `why` (frame id to one plain line saying why its capture failed,
 * `{}` when none was recorded), both kept until the frame passes.
 */
export function readRun(canvasDir, slug) {
  try {
    const run = JSON.parse(readFileSync(runFile(canvasDir, slug), "utf8"));
    return { failed: [], ...run, why: run.why && typeof run.why === "object" ? run.why : {} };
  } catch {
    return { failed: [], why: {} };
  }
}

function writeRun(canvasDir, slug, run) {
  const file = runFile(canvasDir, slug);
  mkdirSync(path.dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(run, null, 2)}\n`);
  renameSync(temporary, file);
}

/** Whether the install wrote the canvas's hook into this checkout. */
function hasCanvasHook(root) {
  try {
    return readFileSync(path.join(root, ".claude", "settings.local.json"), "utf8").includes("tool/hook.mjs");
  } catch {
    return false;
  }
}

/** Whether the rule holds for this run. */
export function gatesFor(root, env = process.env) {
  return { failed: env.CLAUDECODE === "1" && hasCanvasHook(root) };
}

/**
 * The frames this capture takes first, in the order they failed: the last capture's failed frames that the declaration still
 * holds (`declared`, a set of ids; a frame taken out of it is no longer owed). None when the rule does not hold.
 */
export function owedFirst({ run, gates, declared }) {
  return gates.failed ? run.failed.filter((id) => declared.has(id)) : [];
}

/** `screens` (the run's selection, a list it changes) with the owed frames added from `declared` where missing, and moved to its front. */
export function takeOwedFirst(screens, owed, declared) {
  for (const id of owed) {
    if (screens.some((one) => one.id === id)) continue;
    const frame = declared.find((one) => one.id === id);
    if (frame) screens.push(frame);
  }
  const rank = (one) => (owed.includes(one.id) ? owed.indexOf(one.id) : owed.length);
  screens.sort((a, b) => rank(a) - rank(b));
  return screens;
}

/**
 * Record a finished capture: the frames it photographed and those that failed (they join the ones still owed; a frame that
 * passed leaves the list), with `why` (optional: frame id to one plain line) for the frames that failed. A reason is kept while
 * its frame stays owed, replaced when it fails again with a new one, and dropped when it passes.
 */
export function recordRun(canvasDir, slug, { captured, failed, why = {}, at = new Date().toISOString() }) {
  const before = readRun(canvasDir, slug);
  const owed = new Set(before.failed.filter((id) => !captured.includes(id)));
  for (const id of failed) owed.add(id);
  const reasons = {};
  for (const id of owed) {
    const line = typeof why?.[id] === "string" && why[id].trim() ? why[id].trim() : before.why[id];
    if (line) reasons[id] = line;
  }
  writeRun(canvasDir, slug, { at, failed: [...owed], why: reasons });
}

/**
 * The frames of `declared` (ids) on the record of failed captures, each still showing the picture from before it (or none): no
 * entry may call the canvas ready while one is. One plain line naming them and the command that retakes exactly them, or null.
 */
export function oldPictureLine({ run, declared, slug }) {
  const ids = (run?.failed ?? []).filter((id) => declared.has(id));
  if (ids.length === 0) return null;
  const shown = ids.slice(0, 10).map((id) => (run.why?.[id] ? `${id} (${run.why[id]})` : id));
  return (
    `${ids.length} frame(s) failed their last capture and still show the picture from before it, so the canvas is not ready: ` +
    `${shown.join(", ")}${ids.length > 10 ? `, and ${ids.length - 10} more` : ""}. Fix what failed, then retake exactly them: ` +
    `${toolCommand("round.mjs")} --canvas ${slug} --only ${ids.join(",")}`
  );
}

/** The measured time left, as one line: frames done of the total, seconds a frame so far, the rest at that pace. */
export function paceLine(done, total, elapsedMs) {
  const each = elapsedMs / 1000 / Math.max(1, done);
  const left = Math.round(each * (total - done));
  const words = left >= 60 ? `${Math.floor(left / 60)} min ${left % 60} s` : `${left} s`;
  return `progress: ${done} of ${total} frame(s) in ${Math.round(elapsedMs / 1000)} s, ${each.toFixed(1)} s a frame, about ${words} left at this pace`;
}
