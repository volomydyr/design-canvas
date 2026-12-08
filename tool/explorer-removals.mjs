/**
 * Frames the explorer made that a reviewer's note asked to remove. The explorer's output for a canvas
 * (design-canvas/generated/<slug>.json) is never edited by hand and its canvas file always spreads it (`explorerFlowsGuard` in
 * hook.mjs, `explorerProblems` in check-canvas.mjs), so a frame of it leaves by a record instead: generated/<slug>.removed.json
 * lists each one, and every writer of the explorer's output leaves the listed states out (`writeExplored`). The next snap
 * explores the same pages and writes the same output without them, so a removed frame never comes back.
 *
 * A state is matched by its id, or by what it is when a later run names it differently: the same address (without its query),
 * the same presses and the same device. A page at rest (no presses) and a state reached by pressing are different states, so
 * removing one never takes the other.
 *
 *   drain.mjs --ids cN --removed     on a note whose frame the explorer made: takes the frame out here, then marks the note
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";

import { toolCommand } from "./project-root.mjs";

export const explorerOutputFile = (canvasDir, slug) => path.join(canvasDir, "generated", `${slug}.json`);
export const explorerRemovalsFile = (canvasDir, slug) => path.join(canvasDir, "generated", `${slug}.removed.json`);

/** The states removed from a canvas's explorer output, `[{ id, route, steps, device, notes, at }]`; none when there is no record. */
export function explorerRemovals(canvasDir, slug) {
  try {
    const record = JSON.parse(readFileSync(explorerRemovalsFile(canvasDir, slug), "utf8"));
    return Array.isArray(record?.removed) ? record.removed.filter((one) => one && typeof one.id === "string") : [];
  } catch {
    return [];
  }
}

const pathOf = (route) => String(route ?? "").split(/[?#]/)[0];
const pressesOf = (screen) => JSON.stringify(Array.isArray(screen?.steps) ? screen.steps : []);
const deviceOf = (screen) => screen?.device ?? "desktop";

/** Whether an explored state is one of the removed ones. */
export function isRemoved(screen, removals) {
  return removals.some(
    (one) => one.id === screen?.id || (pathOf(one.route) === pathOf(screen?.route) && pressesOf(one) === pressesOf(screen) && deviceOf(one) === deviceOf(screen)),
  );
}

/**
 * The explorer's output without the removed states: their presses (edges) go with them, a flow left with no state goes, and so
 * does a section (kind) no state is left in. A section left with one state is marked `soloKind`, as the explorer marks one.
 */
export function withoutRemoved(explored, removals) {
  if (!explored || removals.length === 0) return explored;
  const gone = new Set();
  const flows = [];
  for (const flow of explored.flows ?? []) {
    const screens = (flow.screens ?? []).filter((screen) => {
      if (!isRemoved(screen, removals)) return true;
      gone.add(screen.id);
      return false;
    });
    if (screens.length === 0) continue;
    flows.push({ ...flow, screens, edges: (flow.edges ?? []).filter((edge) => !gone.has(edge.from) && !gone.has(edge.to)) });
  }
  if (gone.size === 0) return explored;
  const size = new Map();
  for (const screen of flows.flatMap((flow) => flow.screens)) size.set(screen.kind, (size.get(screen.kind) ?? 0) + 1);
  for (const flow of flows) flow.screens = flow.screens.map((screen) => (size.get(screen.kind) === 1 && !screen.soloKind ? { ...screen, soloKind: true } : screen));
  const kinds = (explored.kinds ?? []).filter((kind) => size.has(kind.id));
  /* A twin names a state on another device; one that is gone names nothing. */
  for (const flow of flows) flow.screens = flow.screens.map(({ twin, ...rest }) => (twin && !gone.has(twin) ? { ...rest, twin } : rest));
  return { ...explored, kinds, flows };
}

/** Writes the explorer's output for a canvas, leaving out the states removed from it. Every writer of generated/<slug>.json uses this. */
export function writeExplored(canvasDir, slug, explored) {
  const file = explorerOutputFile(canvasDir, slug);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(withoutRemoved(explored, explorerRemovals(canvasDir, slug)), null, 2)}\n`);
  return file;
}

/** The state with this id in a canvas's explorer output, or null (no output, or another frame). */
export function explorerFrame(canvasDir, slug, id) {
  try {
    const explored = JSON.parse(readFileSync(explorerOutputFile(canvasDir, slug), "utf8"));
    for (const flow of explored.flows ?? []) for (const screen of flow.screens ?? []) if (screen?.id === id) return screen;
  } catch {
    /* No explorer output: not an explorer frame. */
  }
  return null;
}

/**
 * Takes a frame the explorer made out of its canvas on the reviewer's word: records it (with the notes that asked) and writes the
 * explorer's output without it. Returns `{ frame, file }`, or `{ error }` when the frame is not one the explorer made.
 */
export function removeExplorerFrame({ canvasDir, slug, frame, notes = [], now = new Date() }) {
  const screen = explorerFrame(canvasDir, slug, frame);
  if (!screen) return { error: `${frame} is not a frame of design-canvas/generated/${slug}.json` };
  const removed = explorerRemovals(canvasDir, slug).filter((one) => one.id !== frame);
  removed.push({ id: frame, route: screen.route ?? null, steps: Array.isArray(screen.steps) ? screen.steps : [], device: screen.device ?? null, notes, at: now.toISOString() });
  const record = explorerRemovalsFile(canvasDir, slug);
  mkdirSync(path.dirname(record), { recursive: true });
  writeFileSync(record, `${JSON.stringify({ removed }, null, 2)}\n`);
  const explored = JSON.parse(readFileSync(explorerOutputFile(canvasDir, slug), "utf8"));
  return { frame: screen, file: writeExplored(canvasDir, slug, explored), record: existsSync(record) ? record : null };
}

/**
 * What a canvas with no screens left says, and what can be done with it: its every explorer frame was removed on the reviewer's
 * word and nothing written by hand is declared on it. `screens` is the canvas's declared frames. None for any other canvas, an
 * empty new one included.
 */
export function emptyCanvasLines({ canvasDir, slug, screens }) {
  if ((screens ?? []).length > 0 || explorerRemovals(canvasDir, slug).length === 0) return [];
  return [
    `the ${slug} canvas has no screens left: every screen the explorer found on it was removed on the reviewer's word (design-canvas/generated/${slug}.removed.json), and none is written by hand`,
    `to show screens on it again, explore other pages onto it: ${toolCommand("snap.mjs")} --canvas ${slug} --routes <other pages>`,
    `or, once the reviewer has approved its notes, remove the canvas: ${toolCommand("snap.mjs")} --canvas ${slug} --remove-canvas (its file, pictures, comments and explorer output are set aside under design-canvas/rounds/; nothing is deleted)`,
  ];
}

/**
 * Everything of a canvas outside its file, pictures and review (which `setCanvasAside` moves), as `[from, to]`: `to` is the
 * place under the set-aside folder. Its explorer output with its record of removals and its snap record, its run records, its last
 * passed round (what a person's page is served, so a canvas set aside is never served again) and its evidence.
 */
const canvasRecords = (canvasDir, slug) => [
  ...[`${slug}.json`, `${slug}.removed.json`, `${slug}.snap.json`].map((name) => [path.join(canvasDir, "generated", name), path.join("generated", name)]),
  [path.join(canvasDir, "rounds", slug), "rounds"],
  [path.join(canvasDir, "rounds", "_passed", slug), "passed"],
  [path.join(canvasDir, "evidence", slug), "evidence"],
];

/**
 * Sets a canvas aside on the person's word, with its screens or with none left (`emptyCanvasLines`): off the canvas list, and its
 * file, pictures and review as an exploration's canvas is set aside (`setCanvasAside` in explore-map.mjs), and every record of it
 * (`canvasRecords`), all moved into one folder under design-canvas/rounds/. Nothing is deleted. A canvas already off the list whose
 * files were left behind is set aside the same way. Refused while the canvas holds a note the reviewer has not approved, so none
 * leaves unseen. Returns `{ aside, moved }` (the paths moved, under design-canvas/) or `{ error }`.
 */
export async function removeCanvas({ canvasDir, slug, now = new Date() }) {
  const { notesWaiting, setCanvasAside } = await import("./explore-map.mjs");
  if (slug === "design-system" || slug.startsWith("_")) return { error: `${slug} is not a canvas --remove-canvas sets aside` };
  const owned = [
    path.join(canvasDir, "project", "canvases", `${slug}.ts`),
    path.join(canvasDir, "shots", slug),
    path.join(canvasDir, "comments", `${slug}.json`),
    path.join(canvasDir, "comments", slug),
    ...canvasRecords(canvasDir, slug).map(([from]) => from),
  ].filter((one) => existsSync(one));
  if (owned.length === 0) return { error: `there is no ${slug} canvas: nothing under design-canvas/ belongs to it` };
  const waiting = notesWaiting(canvasDir, slug);
  if (waiting.length > 0)
    return { error: `the ${slug} canvas still holds the reviewer's note(s) ${waiting.join(", ")}, not yet approved: the reviewer approves each on the canvas first, so none leaves unseen` };
  let aside = path.join(canvasDir, "rounds", `retired-${slug}-${now.toISOString().slice(0, 10)}`);
  for (let n = 2; existsSync(aside); n += 1) aside = path.join(canvasDir, "rounds", `retired-${slug}-${now.toISOString().slice(0, 10)}-${n}`);
  setCanvasAside({ canvasDir, slug, aside });
  for (const [from, to] of canvasRecords(canvasDir, slug))
    if (existsSync(from)) {
      mkdirSync(path.dirname(path.join(aside, to)), { recursive: true });
      renameSync(from, path.join(aside, to));
    }
  return { aside, moved: owned.map((one) => path.relative(canvasDir, one)) };
}
