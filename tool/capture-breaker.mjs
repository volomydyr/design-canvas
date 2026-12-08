/**
 * design-canvas — the capture's early stop: a page whose frames all fail the same way stops after a few of them, instead of every
 * frame of it waiting out the same timeout (a camera page with no camera, a control the build leaves out).
 *
 * The rule: when SAME_CAUSE_FRAMES frames of one page (the address without its query) failed at the same step (the same steps up to
 * and including it) with the same kind of failure, and no frame of that page got past that step, the cause is the page, not the
 * frames. The frames of that page that would reach that same step are not taken, the capture says the cause once, and it ends
 * with ONE_CAUSE_EXIT, so whatever runs it (snap, a round) skips the check that would list the same failure for every frame.
 *
 * A failure that is not final yet (a frame queued for the second pass alone, where a dev server still compiling is the usual cause)
 * cannot trip the rule on its own: enough of them only hold the page's other frames back for the second pass ("suspended"), and the
 * first of those failing again alone, which is final, trips it. A frame of the page that gets past the step clears the cause for
 * good, and the frames held back are taken as usual.
 *
 * Pure: the capture feeds it and acts on what it returns, so it is tested without a browser.
 *
 * DELETE WITH: the design-canvas/ folder.
 */

/** The exit code of a capture that stopped on one cause. Snap and a round read it to skip the check. */
export const ONE_CAUSE_EXIT = 5;

/** How many frames of one page must fail the same way before the rest of that page is not taken. */
export const SAME_CAUSE_FRAMES = 3;

/**
 * The failure kind of a frame whose steps changed nothing the person can see (`StepError.kind`), shared with the device side
 * (`device-steps.mjs`), so both name it the same way.
 */
export const STEPS_NO_CHANGE = "steps-no-change";

/** How the cause line starts, so a tool that runs the capture finds it in the output (`oneCauseOf`). */
export const CAUSE_PREFIX = "stopped on one cause: ";
/** How the diagnosis line starts when the page works on the person's running app and not on the build. */
export const DEV_ONLY_PREFIX = "works only in development: ";

/**
 * A wait that may end early: while SAME_CAUSE_FRAMES frames of one page wait on (or have already failed at) the same step and no
 * frame of that page got past it, a waiting page that has been completely still this long (no request started or pending, no open
 * socket, no change to the document, no processor time used by the page or its workers, no timer due to fire before the wait
 * ends) will not show its target, so the wait ends as a
 * failure and the breaker trips as it does on a timeout. A frame waiting alone, or a page one frame of which got past the step,
 * keeps its whole declared wait.
 */
export const STILL_MS = 30_000;
/** The flag that keeps every declared wait whole, for a page that really stays silent longer than `STILL_MS` before it shows. */
export const FULL_WAITS_FLAG = "--full-waits";
/** The same, for a run started by another tool (snap, a round): it reaches the capture through the environment. */
export const FULL_WAITS_ENV = "CANVAS_FULL_WAITS";

/** Why a wait ended early, in the failure's own line: what was seen, and the one way to keep the whole wait. */
export const stillReason = (ms = STILL_MS) =>
  `the page was completely still for ${Math.round(ms / 1000)}s (no request, no change on the page, no work on the page, no timer due) while other frames of this page waited on the same step, ` +
  `and nothing matches, so the wait ended early; a page that really stays silent that long before it shows this gets its whole wait with ${FULL_WAITS_FLAG}`;

const keyOf = (steps, upTo) => JSON.stringify((steps ?? []).slice(0, upTo));

/**
 * Whether a frame with these steps would meet this cause: its steps up to the cause's step are the cause's. A frame whose steps
 * changed nothing is matched on all of its steps, since a longer list may change the screen with its later steps.
 */
export function meetsCause(cause, steps) {
  const list = steps ?? [];
  if (list.length < cause.step || cause.step < 1) return false;
  if (cause.kind === STEPS_NO_CHANGE && list.length !== cause.step) return false;
  return keyOf(list, cause.step) === cause.prefix;
}

/**
 * The breaker for one run. `pass(page, steps, upTo)` records that a frame of `page` got through its first `upTo` steps (all of them
 * by default). `fail(page, steps, failure)` records a failure, `failure` being `{ id, step, kind, message, picture, final }`, and
 * returns `{ tripped, suspended }`: the cause when this failure tripped it or held its page back, else null. `blocking(page,
 * steps, { secondPass })` is the cause a frame about to be taken would meet: a tripped cause always, a suspended one only in the
 * first pass (the second pass is where a suspended cause is settled). `tripped()` lists the causes that stopped their page.
 */
export function createBreaker({ frames = SAME_CAUSE_FRAMES } = {}) {
  /** page -> { passed: Set of step-prefix keys some frame got through, causes: Map of cause key -> cause } */
  const pages = new Map();
  const pageOf = (page) => {
    if (!pages.has(page)) pages.set(page, { passed: new Set(), causes: new Map(), waiting: new Map() });
    return pages.get(page);
  };
  return {
    /**
     * A frame of `page` starts waiting at `step`: returns the function that says it stopped. `futile(page, steps, step)` is whether a
     * wait there may end early: `frames` frames of the page wait there now or failed there in this run, and none got past it.
     */
    waiting(page, steps, step, id) {
      const one = pageOf(page);
      const prefix = keyOf(steps, step);
      if (!one.waiting.has(prefix)) one.waiting.set(prefix, new Set());
      one.waiting.get(prefix).add(id);
      return () => one.waiting.get(prefix)?.delete(id);
    },
    futile(page, steps, step) {
      const one = pages.get(page);
      if (!one || !Number.isInteger(step) || step < 1) return false;
      const prefix = keyOf(steps, step);
      if (one.passed.has(prefix)) return false;
      const ids = new Set(one.waiting.get(prefix) ?? []);
      for (const cause of one.causes.values()) if (cause.prefix === prefix && cause.state !== "cleared") for (const id of cause.failed.keys()) ids.add(id);
      return ids.size >= frames;
    },
    pass(page, steps, upTo = (steps ?? []).length) {
      const one = pageOf(page);
      for (let at = 1; at <= upTo; at += 1) one.passed.add(keyOf(steps, at));
      for (const cause of one.causes.values()) if (one.passed.has(cause.prefix) && cause.state !== "tripped") cause.state = "cleared";
    },
    fail(page, steps, { id, step, kind = "failed", label = null, message = "", picture = null, final = true }) {
      const none = { tripped: null, suspended: null };
      if (!Number.isInteger(step) || step < 1) return none;
      const one = pageOf(page);
      const prefix = keyOf(steps, step);
      const key = `${prefix}|${kind}`;
      if (!one.causes.has(key)) one.causes.set(key, { page, step, kind, label: label ?? `step ${step}`, prefix, state: "counting", failed: new Map(), skipped: [] });
      const cause = one.causes.get(key);
      if (one.passed.has(prefix)) cause.state = "cleared";
      const before = cause.failed.get(id);
      /* A frame failing again alone keeps its place and becomes final; its picture is the one of its last try. */
      cause.failed.set(id, { id, message, picture: picture ?? before?.picture ?? null, final: Boolean(final || before?.final) });
      if (cause.state === "cleared" || cause.state === "tripped" || cause.failed.size < frames) return none;
      if ([...cause.failed.values()].some((entry) => entry.final)) {
        cause.state = "tripped";
        return { tripped: cause, suspended: null };
      }
      if (cause.state === "suspended") return none;
      cause.state = "suspended";
      return { tripped: null, suspended: cause };
    },
    blocking(page, steps, { secondPass = false } = {}) {
      const one = pages.get(page);
      if (!one) return null;
      for (const cause of one.causes.values()) {
        if (cause.state === "tripped" && meetsCause(cause, steps)) return cause;
        if (!secondPass && cause.state === "suspended" && meetsCause(cause, steps)) return cause;
      }
      return null;
    },
    tripped() {
      return [...pages.values()].flatMap((one) => [...one.causes.values()].filter((cause) => cause.state === "tripped"));
    },
  };
}

/** Up to `max` ids, then how many more. */
const someIds = (ids, max = 8) => (ids.length > max ? `${ids.slice(0, max).join(", ")} and ${ids.length - max} more` : ids.join(", "));

/**
 * The one line a tripped cause is said with: the page, the step, the cause in the failure's own words, the failed picture, and
 * what was skipped. `route` is the page as the person writes it (no host); `relative` turns a picture's path into the project's.
 */
export function causeLine(cause, { route, relative = (file) => file } = {}) {
  const failed = [...cause.failed.values()];
  const first = failed.find((entry) => entry.picture) ?? failed[0];
  /* The failure's own words after its step label, which the line says once itself. */
  const message = String(first?.message ?? "");
  const words = (message.startsWith(`${cause.label}: `) ? message.slice(cause.label.length + 2) : message).replace(/[.\s]+$/, "");
  const picture = first?.picture ? ` What the page showed is in ${relative(first.picture)}.` : " The page could not be photographed, so no failed picture was written.";
  const skipped = cause.skipped.length > 0 ? ` ${cause.skipped.length} more frame(s) of that page were not taken and are not recorded as failed (${someIds(cause.skipped)}).` : "";
  return (
    `${CAUSE_PREFIX}${failed.length} frame(s) of ${route ?? cause.page} failed at ${cause.label} the same way and no frame of that page got past it: ${words}.${picture}${skipped} ` +
    `Fix that one cause, then run the capture again`
  );
}

/** The diagnosis line: the page gets past the step on the person's running app (`appUrl`) and not on the build this run photographs. */
export function devOnlyLine({ route, label, appUrl, base }) {
  return (
    `${DEV_ONLY_PREFIX}${route} gets past ${label} on your running app at ${appUrl} but not on the production build this run photographs (${base}), ` +
    `so the page depends on something only development has (a dev-only flag or code path). ` +
    `Run snap with --capture-from dev (it writes "captureFrom": "dev" in design-canvas/settings.json) to photograph your running app instead`
  );
}

/**
 * The cause and the diagnosis a capture printed, read from its output: `{ cause, devOnly }`, each the line without its prefix kept,
 * or null when the capture printed none. A tool that runs the capture (snap) and gets ONE_CAUSE_EXIT says these instead of checking.
 */
export function oneCauseOf(output) {
  const lines = String(output ?? "").split("\n").map((line) => line.trim());
  return {
    cause: lines.findLast((line) => line.startsWith(CAUSE_PREFIX)) ?? null,
    devOnly: lines.findLast((line) => line.startsWith(DEV_ONLY_PREFIX)) ?? null,
  };
}

/**
 * Whether two addresses are different servers: another port, or another host that is not this machine under another name. A
 * capture against the person's own running app has nothing to compare.
 */
export function otherServer(a, b) {
  let one;
  let two;
  try {
    one = new URL(a);
    two = new URL(b);
  } catch {
    return false;
  }
  const port = (url) => url.port || (url.protocol === "https:" ? "443" : "80");
  const local = (host) => host === "localhost" || host === "[::1]" || host === "0.0.0.0" || /^127\./.test(host);
  if (port(one) !== port(two)) return true;
  if (local(one.hostname) && local(two.hostname)) return false;
  return one.hostname !== two.hostname;
}
