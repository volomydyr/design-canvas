/**
 * design-canvas: reads from other hosts, frozen for a run. A page's GET, HEAD or OPTIONS to another host (an exchange rate, a
 * chart's data: `isOutsideRead` in network.mjs) reaches the network once per run; its answer is kept and every later identical
 * read in that run is answered from the copy, with no network wait. So a page that fetches a live rate on every load costs one
 * fetch per run instead of one per press, and the pictures and the check's proof of them show the same numbers.
 *
 *   key      the method and the whole address, query included. A read whose address changes on every load is never the same key.
 *   answer   `{ status, headers, body }` (body base64; only the headers a page reads: type, CORS, language), or `{ failed }` when the
 *            network gave no answer. An error status is kept as it came, so a service that refuses is asked once, not on every load.
 *   run      one id, `CANVAS_OUTSIDE_RUN`, set by the first tool of a run that loads this module and inherited by every tool it
 *            starts (snap, its explorer, its capture lanes, its check). A tool started on its own makes its own id: a new run reads
 *            fresh, once.
 *   store    `design-canvas/rounds/_outside/<run>/`, one file per key, shared by the run's processes. The first process to need a
 *            key takes `<key>.lock`, fetches and writes the answer through a temporary name and a rename; the others wait for
 *            the file. In one process, concurrent identical reads wait for the one fetch. With no canvas folder (a test, a tool
 *            run outside a project) the copy lives in memory for the process only. `CANVAS_OUTSIDE_DIR` names the folder outright.
 *            The newest runs' folders are kept (`KEEP_RUNS`), older ones are removed when a new run starts its folder.
 *   parts    a page's own files from another host (a font stylesheet, a font, a CDN script or stylesheet, an image:
 *            `isOutsidePart` in network.mjs) share the same store (`servePart`). The first fetch of the run is made by the tool
 *            (`route.fetch`), so it can be cut: one that has not answered after `PART_CUTOFF_MS` is failed for the page, kept as
 *            failed for the rest of the run (later loads fail it at once) and named in one line. A page whose <head> waits on a
 *            stylesheet that never answers would otherwise never fire DOMContentLoaded or load, and every navigation waiting for
 *            them would sit out its timeout. An answer that comes after the cutoff is dropped: the run stays as it was cut.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, openSync, closeSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import { projectFrom } from "./project-root.mjs";

export const RUN_ENV = "CANVAS_OUTSIDE_RUN";
export const DIR_ENV = "CANVAS_OUTSIDE_DIR";

/* Set at load, so every tool this process starts inherits the same run. */
process.env[RUN_ENV] ||= `${Date.now().toString(36)}-${randomBytes(3).toString("hex")}`;

/** The run folders kept beside the current one: the run whose pictures a reviewer sees may be a few runs back. */
export const KEEP_RUNS = 5;
/** An answer larger than this is passed through on every read instead of kept. */
const MAX_BODY = 8 * 1024 * 1024;
/** How long a process waits for another one's fetch of the same key before fetching itself. */
const WAIT_MS = 20_000;
/** A lock older than this belongs to a process that died mid-fetch. */
const STALE_LOCK_MS = 30_000;
/** The headers of an answer a page reads; the rest (length, encoding, cookies) describe the transfer, not the data. */
const KEPT_HEADERS = /^(?:content-type|content-language|access-control-.*|cross-origin-resource-policy|timing-allow-origin|vary|etag|last-modified)$/i;
/**
 * How long the first fetch of a page part from another host may take before it is failed for the run. A healthy one answers in
 * well under a second (a font stylesheet about 0.25 s, a 600 KB CDN script under 0.8 s, measured on this machine), so six
 * seconds cuts only a host that is down or hanging.
 */
export const PART_CUTOFF_MS = 6_000;

export const runId = () => process.env[RUN_ENV];
export const keyOf = (method, url) => `${String(method).toUpperCase()} ${url}`;
const fileOf = (key) => `${createHash("sha256").update(key).digest("hex").slice(0, 32)}`;

/** The canvas folder's store for runs, or null when there is no canvas folder to keep it in. */
function storeRoot() {
  if (process.env[DIR_ENV]) return process.env[DIR_ENV];
  try {
    const { canvasDir } = projectFrom();
    return existsSync(canvasDir) ? path.join(canvasDir, "rounds", "_outside") : null;
  } catch {
    return null;
  }
}

/** The runs kept in `root`, newest first. */
export function storedRuns(root = storeRoot()) {
  if (!root || !existsSync(root)) return [];
  return readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => ({ run: entry.name, at: statSync(path.join(root, entry.name)).mtimeMs }))
    .sort((a, b) => b.at - a.at)
    .map((one) => one.run);
}

/**
 * The store of one run: `answer(key, fetchOnce)` gives the kept answer for `key`, fetching it with `fetchOnce` (which resolves to
 * an answer, never throws) the first time in the run. `readOnly` serves kept answers and never fetches or writes (null for a miss).
 */
export function outsideStore({ root = storeRoot(), run = runId(), readOnly = false } = {}) {
  const dir = root ? path.join(root, run) : null;
  const memory = new Map();
  const pending = new Map();
  let made = false;
  const ensureDir = () => {
    if (made || !dir) return;
    made = true;
    const fresh = !existsSync(dir);
    mkdirSync(dir, { recursive: true });
    if (!fresh) return;
    for (const old of storedRuns(root).filter((one) => one !== run).slice(KEEP_RUNS)) rmSync(path.join(root, old), { recursive: true, force: true });
  };
  const readKept = (name) => {
    try {
      return JSON.parse(readFileSync(path.join(dir, `${name}.json`), "utf8")).answer;
    } catch {
      return undefined;
    }
  };
  const keep = (name, key, answer) => {
    if (answer.body && answer.body.length > (MAX_BODY * 4) / 3) return;
    const temporary = path.join(dir, `${name}.${process.pid}.tmp`);
    writeFileSync(temporary, JSON.stringify({ key, at: new Date().toISOString(), answer }));
    renameSync(temporary, path.join(dir, `${name}.json`));
  };
  /** Take the key's lock, or wait for the process that holds it; the kept answer, or null when this process should fetch. */
  const lockOrWait = async (name) => {
    const lock = path.join(dir, `${name}.lock`);
    const deadline = Date.now() + WAIT_MS;
    for (;;) {
      const kept = readKept(name);
      if (kept) return { kept };
      try {
        closeSync(openSync(lock, "wx"));
        return { lock };
      } catch {
        /* Another process is fetching it. */
      }
      try {
        if (Date.now() - statSync(lock).mtimeMs > STALE_LOCK_MS) rmSync(lock, { force: true });
      } catch {
        /* Gone already. */
      }
      if (Date.now() > deadline) return {};
      await sleep(50);
    }
  };
  const fetchKept = async (key, fetchOnce) => {
    if (readOnly) return dir ? (readKept(fileOf(key)) ?? null) : null;
    if (!dir) return fetchOnce();
    try {
      ensureDir();
    } catch {
      return fetchOnce();
    }
    const name = fileOf(key);
    const { kept, lock } = await lockOrWait(name);
    if (kept) return kept;
    const answer = await fetchOnce();
    try {
      if (lock) keep(name, key, answer);
    } catch {
      /* A full disk or a removed folder: this process keeps it in memory all the same. */
    } finally {
      if (lock) rmSync(lock, { force: true });
    }
    return answer;
  };
  return {
    dir,
    run,
    async answer(key, fetchOnce) {
      if (memory.has(key)) return memory.get(key);
      if (!pending.has(key))
        pending.set(
          key,
          fetchKept(key, fetchOnce).then((answer) => {
            if (answer) memory.set(key, answer);
            pending.delete(key);
            return answer;
          }),
        );
      return pending.get(key);
    },
  };
}

/** An answer as it is kept, from the browser's `Response` to the first read (redirects followed), or null when it is unreadable. */
export async function answerOf(request) {
  let last = request;
  while (last.redirectedTo?.()) last = last.redirectedTo();
  const response = await last.response();
  if (!response) {
    /* A read the page itself dropped (its page closed, the app aborted it) says nothing about the service: not kept. */
    if (/ABORTED|aborted/.test(last.failure?.()?.errorText ?? "")) return null;
    return { failed: "internetdisconnected" };
  }
  return answerOfResponse(response);
}

/** An answer as it is kept, from a browser `Response` or a fetched `APIResponse`. */
async function answerOfResponse(response) {
  const headers = {};
  for (const { name, value } of await response.headersArray()) if (KEPT_HEADERS.test(name)) headers[name.toLowerCase()] = value;
  let body = Buffer.alloc(0);
  try {
    body = await response.body();
  } catch {
    /* A HEAD, a preflight or an empty answer has no body to read. */
  }
  return { status: response.status(), headers, body: body.toString("base64") };
}

/**
 * What `route.fulfill` takes for a kept answer, for the request in front of it. The CORS origin is the asking page's, because the
 * same answer is read from the app's address and from the canvas server's (the check's proof of Open).
 */
export function fulfilmentOf(answer, request) {
  const headers = { ...answer.headers };
  const origin = request.headers?.().origin;
  if (headers["access-control-allow-origin"] && headers["access-control-allow-origin"] !== "*" && origin) headers["access-control-allow-origin"] = origin;
  return { status: answer.status, headers, body: Buffer.from(answer.body ?? "", "base64") };
}

/** The process's store for the current run, made on first use. */
let current = null;
export const runStore = () => {
  if (!current || current.run !== runId()) current = outsideStore();
  return current;
};

/** The requests this process sent on as a run's first read: a later guard on the same context lets them through untouched. */
const sentOn = new WeakSet();

/**
 * Answer a routed outside read from the run's store. The first identical read of the run is sent on by the browser itself (so it
 * resolves and proxies as the page would) and its answer kept; every later one is fulfilled from the copy. A network failure is
 * kept as one and fails the same way each time. An answer that could not be read is not kept: the next read is sent on again.
 */
export async function serveOutside(route, store = runStore()) {
  const request = route.request();
  if (sentOn.has(request)) return route.fallback();
  /* A route sent on goes ahead only once its handler returns, so the first read's answer is read after this returns. */
  let sendOn;
  const sent = new Promise((resolve) => (sendOn = resolve));
  const answer = store
    .answer(keyOf(request.method(), request.url()), async () => {
      sentOn.add(request);
      await route.fallback();
      sendOn();
      try {
        return await Promise.race([answerOf(request), sleep(WAIT_MS).then(() => null)]);
      } catch {
        return null;
      }
    })
    .catch(() => null);
  const first = await Promise.race([answer.then((kept) => ({ kept })), sent.then(() => null)]);
  if (first === null) return undefined;
  if (!first.kept) return route.fallback();
  if (first.kept.failed) return route.abort(first.kept.failed);
  return route.fulfill(fulfilmentOf(first.kept, request));
}


/** "fonts.googleapis.com/css2": a file named by its host and path, without its query. */
export const partName = (url) => {
  try {
    const { host, pathname } = new URL(url);
    return `${host}${pathname}`;
  } catch {
    return String(url);
  }
};

/** The line said once, by the process that cut it, when a page part's first fetch of the run did not answer in time. */
export const cutLine = (url, cutoffMs = PART_CUTOFF_MS) =>
  `a file from another host did not answer within ${Math.round(cutoffMs / 1000)} s; pages load without it for the rest of this run: ${partName(url)}`;

/** A fetch that failed because its page, context or browser closed: nothing is learned about the host. */
const closedError = (error) => /closed|disposed/i.test(String(error?.message ?? error));

/**
 * Answer a routed page part from another host (`isOutsidePart` in network.mjs) from the run's store. The first fetch of the run is
 * made here, with `route.fetch`, and raced against `cutoffMs`: an answer in time is kept and fulfilled to this and every later
 * load; one still unanswered at the cutoff is kept as timed out, said once through `say`, and every later load of the run is
 * failed at once. Its late answer changes nothing. When this process cannot fetch it at all (a name only the browser resolves, a
 * proxy only the browser knows), the browser sends it on itself, as `serveOutside` does, and its answer is kept the same way; one
 * that has not come by the cutoff is kept as timed out for the later loads.
 */
export async function servePart(route, store = runStore(), { cutoffMs = PART_CUTOFF_MS, say = () => {} } = {}) {
  const request = route.request();
  if (sentOn.has(request)) return route.fallback();
  const url = request.url();
  const started = Date.now();
  /* Set when the first fetch hands the request to the browser: this handler returns so the request can go ahead. */
  let sendOn;
  const sent = new Promise((resolve) => (sendOn = resolve));
  const timedOut = () => {
    say(cutLine(url, cutoffMs));
    return { failed: "timedout" };
  };
  const answer = store
    .answer(keyOf("GET", url), async () => {
      /* Asked fresh: an answer kept for the whole run is never a "not modified" against a cache that may be gone. */
      const headers = Object.fromEntries(Object.entries(request.headers()).filter(([name]) => !/^if-/i.test(name)));
      const fetched = route
        .fetch({ headers, timeout: cutoffMs + 1_000 })
        .then(answerOfResponse)
        .catch((error) => (closedError(error) ? null : "unreachable"));
      let timer;
      const cut = new Promise((resolve) => (timer = setTimeout(() => resolve("cut"), cutoffMs)));
      const first = await Promise.race([fetched, cut]);
      clearTimeout(timer);
      if (first === "cut") return timedOut();
      if (first !== "unreachable") return first;
      sentOn.add(request);
      await route.fallback();
      sendOn();
      const left = Math.max(0, cutoffMs - (Date.now() - started));
      try {
        const browsers = await Promise.race([answerOf(request), sleep(left).then(() => "cut")]);
        return browsers === "cut" ? timedOut() : browsers;
      } catch {
        return null;
      }
    })
    .catch(() => null);
  const first = await Promise.race([answer.then((kept) => ({ kept })), sent.then(() => null)]);
  if (first === null) return undefined;
  if (!first.kept) return route.fallback();
  if (first.kept.failed) return route.abort(first.kept.failed);
  return route.fulfill(fulfilmentOf(first.kept, request));
}
