/**
 * design-canvas: what keeps an explorer run visible and bounded while it works.
 *
 *   - A line per kept state (`keptStates`), so a run that sits on one page for minutes shows where it is, and a run that prints
 *     nothing for a long time is visibly stuck rather than silently busy.
 *   - A look every minute (`watchRun`): the memory check (`app-health.mjs`, the one a capture asks at its start) again, which
 *     stops the run when the app's server has grown past its limit or the machine is swapping hard; and, when no state was kept
 *     since the last look, one "still working" line with what the run did meanwhile (loads, presses) and the server's size.
 *   - A time cap for a bounded run (`capOf`): a run given --depth, --presses or --per-page is a small, targeted run, and one that
 *     goes on past ten minutes is waiting on something (a starved dev server, a press that reloads the page every time). It
 *     stops with one last line that says so; `--max-seconds` sets the cap for any run.
 *
 * DELETE WITH: the design-canvas/ folder.
 */

/** The cap of a bounded run when none is given, in seconds. */
export const DEFAULT_CAP_SECONDS = 600;
/** How often a running explore looks at memory and, when quiet, says it is still working. */
export const WATCH_EVERY_MS = 60_000;

/** `{ ms, given }` for a run that has a time cap, else null: `--max-seconds` for any run, ten minutes for a bounded one. */
export function capOf(argv) {
  const at = argv.indexOf("--max-seconds");
  const given = at === -1 ? Number.NaN : Number(argv[at + 1]);
  if (Number.isFinite(given) && given > 0) return { ms: given * 1000, given: true };
  return ["depth", "presses", "per-page"].some((name) => argv.includes(`--${name}`)) ? { ms: DEFAULT_CAP_SECONDS * 1000, given: false } : null;
}

/** "2m 05s", "45s": a length of time as a person reads it. */
export function spoken(ms) {
  const seconds = Math.max(0, Math.round(ms / 1000));
  return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${String(seconds % 60).padStart(2, "0")}s`;
}

/** The pages being explored now, by their shown name, with the states each has kept so far. */
const inProgress = new Map();
let lastKeptAt = Date.now();

/** States kept on the pages still being explored, for the line a stopped run ends on. */
export const keptInProgress = () => [...inProgress].map(([shown, list]) => ({ shown, count: list.length }));
/** A page's visit has ended: its states are the run's result now, no longer in progress. */
export const pageDone = (shown) => inProgress.delete(shown);

/**
 * The states of one page, as an array that says each state as it is kept. `shown` names the page in the line (its route, and
 * its device when not the desktop), `startedAt` is the run's start. `pageDone(shown)` is called when the page's visit ends.
 */
export function keptStates({ shown, perPage, startedAt, say = (line) => console.log(line) }) {
  class Kept extends Array {
    /* Copies made from it (filter, map, slice) are plain arrays: only the page's own list speaks. */
    static get [Symbol.species]() {
      return Array;
    }
    push(...items) {
      const count = super.push(...items);
      lastKeptAt = Date.now();
      items.forEach((one, at) =>
        say(`  kept ${shown} state ${count - items.length + at + 1} of at most ${perPage}: ${String(one?.label ?? one?.id ?? "").slice(0, 60)} (${spoken(Date.now() - startedAt)} in)`),
      );
      return count;
    }
  }
  const list = new Kept();
  inProgress.set(shown, list);
  return list;
}

/**
 * Watch a running explore: every `everyMs` the memory check runs (`check`, resolving to app-health's `{ problem, server }`); a
 * problem stops the run (`onStop({ kind: "memory", problem })`), and a minute with no state kept prints one line from
 * `quietLine(health, sinceKeptMs)`. Past `capMs` the run stops (`onStop({ kind: "cap" })`). `onStop` is called once. Returns
 * `{ stop }`, which ends the watch (the run finished on its own). Timers never keep the process alive.
 */
export function watchRun({ capMs = null, everyMs = WATCH_EVERY_MS, check, quietLine, onStop, say = (line) => console.log(line), now = Date.now }) {
  let over = false;
  let checking = false;
  let keptBefore = lastKeptAt;
  const end = (reason) => {
    if (over) return;
    over = true;
    clearInterval(interval);
    clearTimeout(cap);
    onStop(reason);
  };
  const look = async () => {
    if (over || checking) return;
    checking = true;
    try {
      const health = await check().catch(() => null);
      if (over) return;
      if (health?.problem) return end({ kind: "memory", problem: health.problem });
      const quiet = lastKeptAt === keptBefore;
      keptBefore = lastKeptAt;
      if (quiet && quietLine) {
        const line = quietLine(health, now() - lastKeptAt);
        if (line) say(line);
      }
    } finally {
      checking = false;
    }
  };
  const interval = setInterval(look, everyMs);
  interval.unref?.();
  const cap = capMs ? setTimeout(() => end({ kind: "cap" }), capMs) : null;
  cap?.unref?.();
  return {
    look,
    stop: () => {
      over = true;
      clearInterval(interval);
      clearTimeout(cap);
    },
  };
}

/** The server's size in a check's result, as "server 2.4 GB", or "". */
export function serverPart(health) {
  const bytes = health?.server?.bytes;
  return Number.isFinite(bytes) ? `server ${(bytes / 1024 ** 3).toFixed(1)} GB` : "";
}
