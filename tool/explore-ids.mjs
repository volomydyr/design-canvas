/**
 * design-canvas — the explorer's state ids, kept from run to run (explore.mjs).
 *
 * A state's id is what comments, worked notes (`--shown-on`) and the review queue hold on to, so it stays with the state, never
 * with the order a run met its states in. Each run's states are matched to the ids the earlier runs gave (`ledger`, kept in
 * design-canvas/rounds/explore-ids/<slug>.json, a folder of its own so no canvas's explorer cache can share its name), strongest
 * fact first:
 *   1. what the state shows (`key`: its open surfaces and its words, read as the explorer reads a state) and the presses that
 *      reach it (`steps`, with its data rules), both the same
 *   2. what it shows, the same (another way in to one state)
 *   3. the presses that reach it, the same (its words changed: a copy edit)
 *   4. what it shows with every number taken out, the same (its data moved)
 * A state whose words and presses both changed is not matched by its label: alike labels ("Edit") name many states, and an id
 * given to the wrong one points every note on it at another screen, which is worse than a fresh id.
 * An earlier id is given to one state at most, and a state no earlier id fits gets a fresh one from its words, numbered after
 * every id the ledger ever held, so an id that once named another state never comes back for this one. Fresh ids are numbered
 * in the states' own order (fewest presses first, then the presses themselves), never in the order a run found them.
 *
 * With no ledger yet, the last output (generated/<slug>.json) seeds it: its states' ids, presses and labels, so a canvas made
 * before the ledger keeps its ids too.
 *
 * A state an earlier run kept is kept while it exists (`missingFrom`, `keptShape`): the ledger holds each state's frame as it was
 * written (`screen`) and the arrow into it (`arrow`), and the explorer presses the steps of every earlier state this run did not
 * reach again from a fresh load; one they still reach is kept under its id (`pin`), whatever this run's look-alike and order
 * decisions folded. One whose presses reach nothing new any more is marked `gone`: never pressed again, still matched should a
 * later run reach it.
 *
 * Pure apart from the two file helpers; no browser.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const hashOf = (text) => createHash("sha256").update(String(text)).digest("hex").slice(0, 16);

/** The ledger's file for a canvas. */
export const ledgerFile = (canvasDir, slug) => path.join(canvasDir, "rounds", "explore-ids", `${slug}.json`);

/** What reaches a state, as one string: its presses, and its data rules for a data state (a loading or empty page has no presses). */
export const stepsSig = (screen) => JSON.stringify({ steps: screen.steps ?? [], network: screen.network ?? [] });

/** A state's key (`keyOf` in explore.mjs) as the ledger keeps it, and the same with every number taken out. */
export const keySig = (key) => (key == null ? null : hashOf(key));
export const wordsSig = (key) => (key == null ? null : hashOf(String(key).replace(/\d+([.,:]\d+)*/g, "#")));

/**
 * The ledger: `{ entries: [{ id, route, device, key, words, steps, label }] }`. The file when there is one, else seeded
 * from the canvas's last output (`seedFrom`), else empty. A file that does not read starts empty.
 */
export function readLedger(canvasDir, slug, { readySteps = 0 } = {}) {
  const file = ledgerFile(canvasDir, slug);
  if (existsSync(file)) {
    try {
      const read = JSON.parse(readFileSync(file, "utf8"));
      if (Array.isArray(read?.entries)) return { entries: read.entries };
    } catch {
      return { entries: [] };
    }
  }
  try {
    return { entries: seedFrom(JSON.parse(readFileSync(path.join(canvasDir, "generated", `${slug}.json`), "utf8")), { readySteps }) };
  } catch {
    return { entries: [] };
  }
}

/**
 * Ledger entries from an explorer output: every state it holds, with its presses (the `--ready`/`--start` steps put in front of
 * each taken off again, `readySteps` of them) and its label. A screen shown again in a journey (`repeats`) is the other's copy, not
 * a state.
 */
export function seedFrom(output, { readySteps = 0 } = {}) {
  const entries = [];
  const ids = new Set();
  for (const flow of output?.flows ?? [])
    for (const screen of flow.screens ?? []) {
      if (!screen?.id || screen.repeats || ids.has(screen.id)) continue;
      ids.add(screen.id);
      const own = { steps: (screen.steps ?? []).slice(readySteps), network: screen.network ?? [] };
      entries.push({ id: screen.id, route: screen.route, device: screen.device ?? "desktop", key: null, words: null, steps: stepsSig(own), label: screen.label ?? "", screen: keptShape(screen) });
    }
  return entries;
}

/** Write the ledger. */
export function writeLedger(canvasDir, slug, ledger) {
  const file = ledgerFile(canvasDir, slug);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify({ entries: ledger.entries })}\n`);
}

/** The states' own order: fewest presses first, then the presses themselves, then the label. */
const ownOrder = (a, b) => (a.steps.length !== b.steps.length ? a.steps.length - b.steps.length : a.stepsSig < b.stepsSig ? -1 : a.stepsSig > b.stepsSig ? 1 : a.label < b.label ? -1 : a.label > b.label ? 1 : 0);

/** Each state matched to an earlier id (`pin` first, then the facts in the order above). Returns `{ now, final, used }`. */
function matchEarlier(states, { route, device, ledger }) {
  const own = ledger.entries.filter((one) => one.route === route && (one.device ?? "desktop") === device);
  const now = states.map((one) => ({ ...one, steps: one.steps ?? [], stepsSig: stepsSig(one), keySig: keySig(one.key), words: wordsSig(one.key), label: one.label ?? "" })).sort(ownOrder);
  const earlier = [...own].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const final = new Map();
  const used = new Set();
  /* A state kept because an earlier run had it (`pin`) is that id's, before anything else is matched. */
  for (const state of now)
    if (state.pin && !used.has(state.pin)) {
      used.add(state.pin);
      final.set(state.id, state.pin);
    }
  const passes = [
    (a, b) => a.keySig && a.keySig === b.key && a.stepsSig === b.steps,
    (a, b) => a.keySig && a.keySig === b.key,
    (a, b) => a.stepsSig === b.steps,
    (a, b) => a.words && a.words === b.words,
  ];
  for (const same of passes)
    for (const state of now) {
      if (final.has(state.id)) continue;
      const match = earlier.find((one) => !used.has(one.id) && same(state, one));
      if (!match) continue;
      used.add(match.id);
      final.set(state.id, match.id);
    }
  return { now, final, used, earlier };
}

/** The run ids of the states (as `stableIds` takes them) that an earlier id fits: the states the canvas held before. */
export function matchedFrom(states, { route, device = "desktop", ledger }) {
  return new Set(matchEarlier(states, { route, device, ledger }).final.keys());
}

/**
 * The earlier states of one page visit this run has not reached (`states` as `stableIds` takes them): every ledger entry of the
 * page and device no state of this run matches, apart from data states (their data rules are tried again anyway) and ones marked
 * `gone`, in the states' own order.
 */
export function missingFrom(states, { route, device = "desktop", ledger }) {
  const { used, earlier } = matchEarlier(states, { route, device, ledger });
  return earlier
    .filter((one) => !used.has(one.id) && !one.gone && !JSON.parse(one.steps).network?.length)
    .map((one) => ({ ...one, ...JSON.parse(one.steps) }))
    .sort((a, b) => (a.steps.length !== b.steps.length ? a.steps.length - b.steps.length : JSON.stringify(a.steps) < JSON.stringify(b.steps) ? -1 : 1));
}

/** What of a frame the ledger keeps, so a state kept again is written as it was: everything but its id, presses and picture marks. */
export function keptShape(screen) {
  const { id: _id, steps: _steps, source: _source, twin: _twin, repeats: _repeats, flowOnly: _flowOnly, ...rest } = screen ?? {};
  return rest;
}

/** Each final frame's shape and the arrow into it (`{ from, label, origin }`), kept in its ledger entry. */
export function recordShapes(ledger, { screens = [], edges = [] }) {
  const byId = new Map(ledger.entries.map((one) => [one.id, one]));
  for (const screen of screens) {
    const entry = byId.get(screen.id);
    if (!entry) continue;
    entry.screen = keptShape(screen);
    const arrow = edges.find((one) => one.to === screen.id);
    if (arrow) entry.arrow = { from: arrow.from, label: arrow.label, ...(arrow.origin ? { origin: arrow.origin } : {}) };
    delete entry.gone;
  }
}

/** Earlier states whose presses reach nothing new any more: never pressed again, still matched should a run reach them. */
export function markGone(ledger, ids) {
  const gone = new Set(ids);
  for (const entry of ledger.entries) if (gone.has(entry.id)) entry.gone = true;
}

/**
 * The final id of each state of one page visit. `states`: `[{ id, base, key, steps, network, label, pin }]`, `id` the one the run
 * used while exploring, `base` the words a fresh id is made of (the device's suffix added by `idOf`) and `pin`, for a state kept
 * again from an earlier run, the earlier id it takes back. `ledger`: as `readLedger`
 * returns it; this visit's entries are brought up to date in it. `reserved`: ids another visit already holds. Returns a Map from
 * each state's run id to its final id.
 */
export function stableIds(states, { route, device = "desktop", ledger, idOf = (base) => base, reserved = new Set() }) {
  const taken = new Set([...reserved, ...ledger.entries.map((one) => one.id)]);
  const { now, final } = matchEarlier(states, { route, device, ledger });
  /* Fresh ids: in the states' own order, after every id ever given. */
  const given = new Set(final.values());
  for (const state of now) {
    if (final.has(state.id)) continue;
    let id = idOf(state.base);
    for (let n = 2; taken.has(id) || given.has(id); n += 1) id = idOf(`${state.base}-${n}`);
    given.add(id);
    final.set(state.id, id);
  }
  /* The ledger: this visit's states as they are now, and every earlier id kept, so it is never given to another state. */
  const before = new Map(ledger.entries.map((one) => [one.id, one]));
  const fresh = new Map(now.map((one) => [final.get(one.id), { ...before.get(final.get(one.id)), id: final.get(one.id), route, device, key: one.keySig, words: one.words, steps: one.stepsSig, label: one.label }]));
  ledger.entries = [...ledger.entries.filter((one) => !fresh.has(one.id)), ...fresh.values()];
  return final;
}

/** A result's ids renamed (`renames`: run id to final id), its arrows with them. */
export function renameResult(result, renames) {
  const to = (id) => renames.get(id) ?? id;
  for (const screen of result.screens) screen.id = to(screen.id);
  for (const edge of result.edges) {
    edge.from = to(edge.from);
    edge.to = to(edge.to);
  }
  return result;
}
