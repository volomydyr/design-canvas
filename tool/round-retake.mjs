/**
 * Which frames an exploration round takes again by name, before its changed-frames pass: the frames the last round refused, the
 * frames whose capture failed last time, and the frames named with --only. A refused frame is taken again even when none of its
 * files changed (a fix in a look's stylesheet, or a fault of the capture itself, leaves its stamp as it was), and nothing else is,
 * so a round after one fixed frame never takes every option frame again. `--all` still takes every one.
 *
 *   refusedFrames(lines, frames)            the ids of the frames the round's refusal lines name
 *   readRefused(canvasDir, slug)            the frames the last round refused ([] when it passed or never ran)
 *   writeRefused(canvasDir, slug, ids)      records them for the next round (an empty list clears the record)
 *   retakeLine({ refused, failed, named })  the one line that says which frames are taken again, and why
 *   isToolFault(line)                       a refusal that is not about the option's code (today's screen did not open)
 *   toolFaultFrames(output)                 the frames a capture's output failed for such a reason, with their words
 *   leftOutLine(leftOut)                    the one line naming the frames a round goes on without
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

export const refusedFile = (canvasDir, slug) => path.join(canvasDir, "rounds", `explore-${slug}.refused.json`);

const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * The frames a list of refusal lines is about. A line names a frame by its id (the capture's and the check's lines), by its label
 * at the line's start (the craft check's, `craft: <label>: ...`), or by one of its own source files (the option checks name the option
 * file). A line about a shared file every frame reads (the app's own source) names no frame by it: only a file that belongs to
 * fewer than every frame of the round counts.
 * `frames`: [{ id, label?, source?: string[] }].
 */
export function refusedFrames(lines, frames) {
  const ids = new Set();
  const owners = new Map();
  for (const frame of frames) for (const file of frame.source ?? []) owners.set(file, [...(owners.get(file) ?? []), frame.id]);
  const own = [...owners].filter(([, of]) => of.length < frames.length);
  for (const raw of lines) {
    const line = String(raw ?? "");
    for (const frame of frames) {
      if (new RegExp(`(^|[^\\w-])${escape(frame.id)}(?![\\w-])`).test(line)) ids.add(frame.id);
      else if (frame.label && line.replace(/^craft: /, "").startsWith(`${frame.label}: `)) ids.add(frame.id);
    }
    for (const [file, of] of own) if (line.includes(file)) for (const id of of) ids.add(id);
  }
  return frames.map((frame) => frame.id).filter((id) => ids.has(id));
}

export function readRefused(canvasDir, slug) {
  try {
    const record = JSON.parse(readFileSync(refusedFile(canvasDir, slug), "utf8"));
    return Array.isArray(record.frames) ? record.frames.filter((one) => typeof one === "string") : [];
  } catch {
    return [];
  }
}

export function writeRefused(canvasDir, slug, ids) {
  const file = refusedFile(canvasDir, slug);
  if (ids.length === 0) return rmSync(file, { force: true });
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify({ at: new Date().toISOString(), frames: ids }, null, 2)}\n`);
}

/** One line: the frames taken again by name, each group with its reason; null when there are none. */
export function retakeLine({ refused = [], failed = [], named = [] }) {
  const all = [...new Set([...named, ...failed, ...refused])];
  if (all.length === 0) return null;
  const why = [
    named.length ? `named with --only: ${named.join(", ")}` : null,
    failed.length ? `failed last time: ${failed.join(", ")}` : null,
    refused.length ? `refused last round: ${refused.filter((id) => !failed.includes(id) && !named.includes(id)).join(", ") || "the same"}` : null,
  ].filter(Boolean);
  return `retaking ${all.length} frame(s) by name (${why.join("; ")}); every other frame keeps its picture unless its files changed (--all takes every one)`;
}

/**
 * A refusal the option's code did not cause: the capture says so in its own words, and the option check's today's screen (the app
 * with no option at all) that could not be reached or opened is the same case. A round goes on without those frames.
 */
const TOOL_FAULT = /not because of the option's code|the check could not reach today's screen|the option check could not open today's screen/;
export const isToolFault = (line) => TOOL_FAULT.test(String(line ?? ""));

/** The frames a capture's `FAIL <id> <words>` lines failed for a reason that is not the option's code: Map id -> words. */
export function toolFaultFrames(output) {
  const found = new Map();
  for (const line of String(output ?? "").split("\n")) {
    const fail = /^FAIL\s+(\S+)\s+(.*)$/.exec(line.trim());
    if (fail && isToolFault(fail[2])) found.set(fail[1], fail[2].trim());
  }
  return found;
}

/** Whether every failure a capture's output names is a tool fault, so the round may go on with the other frames. */
export function onlyToolFaults(output, causePrefixes = []) {
  const lines = String(output ?? "").split("\n").map((line) => line.trim());
  if (lines.some((line) => causePrefixes.some((prefix) => prefix && line.startsWith(prefix)))) return false;
  const fails = lines.filter((line) => /^FAIL\s/.test(line));
  return fails.length > 0 && fails.every((line) => isToolFault(line));
}

/** One line: the frames this round goes on without, each with its refusal's own words; null when there are none. */
export function leftOutLine(leftOut) {
  if (!leftOut || leftOut.size === 0) return null;
  const said = [...leftOut].map(([id, words]) => `${id} (${String(words).slice(0, 220)})`).join("; ");
  return `left out of this round, a fault of the canvas's tools and not of the options' code: ${said}. Tell the reviewer in one plain sentence which frames and why; the next round takes them again by name`;
}
