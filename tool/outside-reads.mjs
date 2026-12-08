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
 *            them would sit out its timeout. An answer that comes after the cutoff does not change the run (it stays as it was
 *            cut), but a lasting one is still kept for the project.
 *   kept     a page part that does not change (a font, an image, a stylesheet or script at a pinned version: `lastingPart`) is also
 *            kept for the project, in `_kept/` beside the runs, never rotated: every later run, process and builder serves it
 *            from that copy with no network at all. `saveParts` downloads a list of addresses into it ahead of time (the fonts
 *            and icon packs the directions name, explore-assets.mjs), so building, checking and photographing never wait on
 *            another host for them.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { createHash, randomBytes } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, openSync, closeSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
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
/** How long a part's fetch may go on after its cutoff, so a slow host's answer still reaches the project's kept copy. */
export const LATE_MS = 60_000;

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

/** The folder of page parts kept for the project, beside the runs and never rotated with them. */
export const KEPT_RUN = "_kept";

/** The runs kept in `root`, newest first (the project's kept parts are not a run). */
export function storedRuns(root = storeRoot()) {
  if (!root || !existsSync(root)) return [];
  return readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith("_"))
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
    /** The kept answer for `key` on disk, or null; never fetches. */
    peek(key) {
      if (memory.has(key)) return memory.get(key);
      return dir ? (readKept(fileOf(key)) ?? null) : null;
    },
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
export async function serveOutside(route, store = runStore(), { kept = storeRoot() } = {}) {
  const request = route.request();
  if (sentOn.has(request)) return route.fallback();
  /* An icon service's answer is part of a direction's look: kept for the project like a font (`lastingPart`). */
  const lasting = Boolean(kept) && request.method() === "GET" && lastingPart(request.url());
  const copy = lasting ? keptAnswer(request.url(), kept) : null;
  if (goodAnswer(copy)) return route.fulfill(fulfilmentOf(copy, request));
  /* A route sent on goes ahead only once its handler returns, so the first read's answer is read after this returns. */
  let sendOn;
  const sent = new Promise((resolve) => (sendOn = resolve));
  const answer = store
    .answer(keyOf(request.method(), request.url()), async () => {
      sentOn.add(request);
      await route.fallback();
      sendOn();
      try {
        const got = await Promise.race([answerOf(request), sleep(WAIT_MS).then(() => null)]);
        if (lasting) await keepLasting(request.url(), got, kept).catch(() => {});
        return got;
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

/** How every line about a file from another host starts, so a reader tells a tool fault from a design fault. */
export const OUTSIDE_FAULT = "a file from another host";
/** Is this line one of the outside-file lines (`cutLine`), however it is prefixed? */
export const isOutsideFaultLine = (line) => String(line ?? "").includes(`${OUTSIDE_FAULT} did not answer within`);

/** Icon services whose answers are icon data (Iconify's API and its mirrors): a direction's icon pack, kept like a font. */
const ICON_SERVICES = /^(?:api\.iconify\.design|api\.simplesvg\.com|api\.unisvg\.com)$/i;

/**
 * Is a file from another host one a direction loads for its look (a font, a picture, a stylesheet, an icon pack), so one copy
 * serves the project from now on? Fonts, pictures, stylesheets (a font family's, an icon font's) and the answers of an icon service
 * are; a script only at a pinned version (`@1.2.3` on an npm CDN, a numbered folder of cdnjs or of a `/v2/` path), since an
 * unpinned script (`@latest`, a bare package) is code that can change. Data a page reads (a rate, a feed) never is.
 */
export function lastingPart(url, type = "") {
  let address;
  try {
    address = new URL(url);
  } catch {
    return false;
  }
  if (!/^https?:$/.test(address.protocol)) return false;
  if (type === "font" || type === "image" || type === "stylesheet") return true;
  if (ICON_SERVICES.test(address.hostname)) return true;
  if (/\.(?:woff2?|ttf|otf|eot|svg|png|jpe?g|gif|webp|avif|css)$/i.test(address.pathname)) return true;
  if (address.hostname === "fonts.googleapis.com") return true;
  if (/@latest\b/i.test(address.pathname)) return false;
  return /@\d+(?:\.\d+)*[\w.-]*(?:\/|$)/.test(address.pathname) || /\/ajax\/libs\/[^/]+\/\d/.test(address.pathname) || /\/v\d+(?:\.\d+)*\//.test(address.pathname);
}

/** An answer worth keeping for the project: it came, with a success status and a body. */
const goodAnswer = (answer) => Boolean(answer && !answer.failed && answer.status >= 200 && answer.status < 300 && answer.body);

/** The project's store of lasting page parts (`KEPT_RUN`), made on first use per store root. */
const keptStores = new Map();
export function keptStore(root = storeRoot()) {
  const at = root ?? "";
  if (!keptStores.has(at)) keptStores.set(at, outsideStore({ root, run: KEPT_RUN }));
  return keptStores.get(at);
}
/** The kept copy of one address, or null: read from disk only, never fetched. */
export function keptAnswer(url, root = storeRoot()) {
  if (!root) return null;
  return outsideStore({ root, run: KEPT_RUN, readOnly: true }).peek(keyOf("GET", url));
}
/** Keep one answer for the project (a no-op for one not worth keeping or with no canvas folder). */
export async function keepLasting(url, answer, root = storeRoot()) {
  if (!root || !goodAnswer(answer)) return;
  await keptStore(root).answer(keyOf("GET", url), async () => answer);
}

/** The file of a run's folder that lists every page part cut in that run, one whole address a line. */
const CUT_FILE = "cut.txt";
/** The addresses cut in a run, each once. */
export function cutAddresses(root = storeRoot(), run = runId()) {
  if (!root) return [];
  try {
    return [...new Set(readFileSync(path.join(root, run, CUT_FILE), "utf8").split("\n").filter(Boolean))];
  } catch {
    return [];
  }
}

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
export async function servePart(route, store = runStore(), { cutoffMs = PART_CUTOFF_MS, say = () => {}, kept = storeRoot() } = {}) {
  const request = route.request();
  if (sentOn.has(request)) return route.fallback();
  const url = request.url();
  const lasting = Boolean(kept) && lastingPart(url, request.resourceType?.() ?? "");
  /* A lasting part kept for the project is served from its copy: no network, whatever the run. */
  const copy = lasting ? keptAnswer(url, kept) : null;
  if (goodAnswer(copy)) return route.fulfill(fulfilmentOf(copy, request));
  const keepLate = (answer) => (lasting ? keepLasting(url, answer, kept).catch(() => {}) : undefined);
  const started = Date.now();
  /* Set when the first fetch hands the request to the browser: this handler returns so the request can go ahead. */
  let sendOn;
  const sent = new Promise((resolve) => (sendOn = resolve));
  const timedOut = () => {
    say(cutLine(url, cutoffMs));
    /* The whole address, for a later step that downloads what was cut before it checks again (`cutAddresses`). */
    try {
      if (store.dir) appendFileSync(path.join(store.dir, CUT_FILE), `${url}\n`);
    } catch {
      /* Only the retry's download misses it; the line above still says it. */
    }
    return { failed: "timedout" };
  };
  const answer = store
    .answer(keyOf("GET", url), async () => {
      /* Asked fresh: an answer kept for the whole run is never a "not modified" against a cache that may be gone. */
      const headers = Object.fromEntries(Object.entries(request.headers()).filter(([name]) => !/^if-/i.test(name)));
      /* The fetch itself may run past the cutoff: its late answer is still kept for the project, so the next run has it. */
      const fetched = route
        .fetch({ headers, timeout: Math.max(cutoffMs + 1_000, LATE_MS) })
        .then(answerOfResponse)
        .then((answer) => {
          keepLate(answer);
          return answer;
        })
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
        if (browsers !== "cut") keepLate(browsers);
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

/** How a stylesheet names the files it loads: `url(...)` and `@import "..."`. */
const CSS_URLS = /url\(\s*(['"]?)([^'")]+)\1\s*\)|@import\s+(['"])([^'"]+)\3/g;
/** A browser's own name, so a font service answers with the files a browser gets (woff2), as it does for the page. */
const BROWSER_AGENT = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
/** How many downloads run at the same time, and how long one may take, in ms. */
const SAVE_AT_ONCE = 8;
const SAVE_TIMEOUT_MS = 10_000;
/** A download that failed is not tried again for this long: a host that is down must not hold every later look run. */
export const FAILED_KEPT_MS = 30 * 60_000;
const failedFile = (root) => path.join(root, KEPT_RUN, "failed.json");

/** The addresses a stylesheet loads, made absolute against its own address. */
export function stylesheetUrls(css, base) {
  const found = [];
  for (const hit of String(css ?? "").matchAll(CSS_URLS)) {
    const raw = (hit[2] ?? hit[4] ?? "").trim();
    if (!raw || /^data:/i.test(raw)) continue;
    try {
      found.push(new URL(raw, base).href);
    } catch {
      /* Not an address. */
    }
  }
  return [...new Set(found)];
}

/**
 * Download every lasting page part in `urls` into the project's kept copy, once: an address already kept is not asked again, and a
 * stylesheet's own files (a font family's woff2 files) are downloaded with it. `{ saved, already, failed: [{ url, why }] }`. Never
 * throws: a host that does not answer is a line in `failed`, and the page loads it live (and keeps it) as before.
 */
export async function saveParts(urls, { root = storeRoot(), fetcher = globalThis.fetch, atOnce = SAVE_AT_ONCE, timeoutMs = SAVE_TIMEOUT_MS } = {}) {
  const result = { saved: [], already: [], failed: [] };
  if (!root) return result;
  let failedAt = {};
  try {
    failedAt = JSON.parse(readFileSync(failedFile(root), "utf8"));
  } catch {
    /* None failed lately. */
  }
  const fail = (url, why) => {
    result.failed.push({ url, why });
    failedAt[url] = Date.now();
  };
  const queue = [...new Set(urls.map((one) => String(one)).filter((one) => lastingPart(one)))];
  const seen = new Set(queue);
  const one = async (url) => {
    let answer = keptAnswer(url, root);
    if (goodAnswer(answer)) result.already.push(url);
    else if (Date.now() - (failedAt[url] ?? 0) < FAILED_KEPT_MS) {
      result.failed.push({ url, why: "it failed a few minutes ago; not tried again yet" });
      return;
    } else {
      try {
        const response = await fetcher(url, { headers: { "user-agent": BROWSER_AGENT }, signal: AbortSignal.timeout(timeoutMs) });
        const headers = {};
        response.headers.forEach((value, name) => {
          if (KEPT_HEADERS.test(name)) headers[name.toLowerCase()] = value;
        });
        /* A cross-origin font or stylesheet needs this header to be used by the page, and a CDN sends it to a browser's request. */
        headers["access-control-allow-origin"] ??= "*";
        answer = { status: response.status, headers, body: Buffer.from(await response.arrayBuffer()).toString("base64") };
      } catch (error) {
        fail(url, String(error?.message ?? error).split("\n")[0]);
        return;
      }
      if (!goodAnswer(answer)) {
        fail(url, `answered ${answer.status}`);
        return;
      }
      await keepLasting(url, answer, root);
      result.saved.push(url);
    }
    if (/css/i.test(answer.headers?.["content-type"] ?? "") || /\.css$/i.test(new URL(url).pathname) || new URL(url).hostname === "fonts.googleapis.com")
      for (const inner of stylesheetUrls(Buffer.from(answer.body ?? "", "base64").toString("utf8"), url))
        if (!seen.has(inner) && lastingPart(inner)) {
          seen.add(inner);
          queue.push(inner);
        }
  };
  const lanes = Array.from({ length: Math.max(1, atOnce) }, async () => {
    while (queue.length) await one(queue.shift());
  });
  await Promise.all(lanes);
  if (result.failed.length) {
    try {
      mkdirSync(path.dirname(failedFile(root)), { recursive: true });
      writeFileSync(failedFile(root), JSON.stringify(failedAt));
    } catch {
      /* The next save tries them again. */
    }
  }
  return result;
}
