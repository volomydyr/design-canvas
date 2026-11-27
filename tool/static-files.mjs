/**
 * design-canvas: the app's own script, style and font files, fetched once per process and served from memory to every later
 * load of the explorer, the capture and the check's live pass (`routeStaticFiles`).
 *
 * The write guard routes every request (browser-guards.mjs), and a routed browser context keeps no HTTP cache, so without this
 * each fresh load asks the server for every file again. On a Next dev server that is tens of megabytes a load (Umami: 65 files,
 * 25 MB), each file compressed anew by the dev server's one process while the tabs wait on it in turn: measured there, eight
 * tabs side by side spent 13 s a load, most of a cold explorer run.
 *
 * A dev server serves an edited file at the same address (Turbopack and webpack alike), so a kept file is asked again with its
 * validator (`If-None-Match`) once it has gone `FRESH_MS` without being checked, beside the load that found it due (`fileAt`):
 * an unchanged file costs an empty 304, and an edit reaches the loads after that check. Thirty seconds, not five: a busy dev
 * server answers even a 304 slowly, and checks every five seconds (2,700 in an eight-page run) slowed the pages' own requests. Only Next's files (`/_next/static/`, its fonts):
 * another stack's dev modules are left to the server.
 *
 * The files are asked by this process, not through the tab: one file is shared by every context, and a request made through a
 * context is left hanging when that context closes. They are asked without compression, since the server is on this machine.
 *
 * DELETE WITH: the design-canvas/ folder.
 */

/** Next's own files: its build's static folder and its font files. */
export const NEXT_STATIC_FILES = /\/_next\/static\/|\/__nextjs_font\//;
/** How long a kept file is served without asking the server whether it changed. */
export const FRESH_MS = 30_000;

const kept = new Map();

/** The file at `url`: `{ headers, body, etag }`, "unchanged" when `etag` still holds, or null when the server gives none. */
async function fetchFile(url, accept, etag, timeoutMs) {
  const answer = await fetch(url, {
    headers: { accept, "accept-encoding": "identity", ...(etag ? { "if-none-match": etag } : {}) },
    redirect: "manual",
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (answer.status !== 200) {
    await answer.body?.cancel();
    return answer.status === 304 ? "unchanged" : null;
  }
  const headers = Object.fromEntries(answer.headers);
  for (const name of ["content-encoding", "content-length", "transfer-encoding", "connection", "keep-alive"]) delete headers[name];
  return { headers, body: Buffer.from(await answer.arrayBuffer()), etag: headers.etag ?? null };
}

/**
 * The kept file at `url`. The first ask fetches it, and tabs asking at once share that one request. After that the kept copy is
 * served at once, and when it is due a check (`freshMs`) one check is started beside it, never waited for: a dev server answers
 * even a 304 slowly while it is busy, and every tab would wait on it. An edit therefore reaches the load after the check.
 */
async function fileAt(url, accept, timeoutMs, freshMs) {
  const entry = kept.get(url);
  if (entry?.file) {
    if (!entry.checking && Date.now() - entry.checked >= freshMs) {
      entry.checking = fetchFile(url, accept, entry.file.etag, timeoutMs)
        .then((answer) => {
          if (answer && answer !== "unchanged") entry.file = answer;
        })
        .catch(() => undefined)
        .finally(() => {
          entry.checked = Date.now();
          entry.checking = null;
        });
    }
    return entry.file;
  }
  if (entry?.first) return entry.first;
  const fresh = { file: null, checked: Date.now(), checking: null, first: null };
  fresh.first = fetchFile(url, accept, null, timeoutMs)
    .then((answer) => (answer && answer !== "unchanged" ? answer : null))
    .catch(() => null)
    .then((file) => {
      if (file) Object.assign(fresh, { file, checked: Date.now(), first: null });
      else kept.delete(url);
      return file;
    });
  kept.set(url, fresh);
  return fresh.first;
}

/**
 * Serve the app's own static files on `context` from memory (`base` the app's address). Added after the write guard, so these
 * files meet this route first (the route added last runs first); every other request, and these on another host, meet the
 * guard as before. Nothing for a stack other than Next (`stack.kind`), or when `base` is not an address. `freshMs` is for tests.
 */
export async function routeStaticFiles(context, { base, stack = null, timeoutMs = 60_000, freshMs = FRESH_MS }) {
  if (stack && stack.kind !== "next") return;
  let origin;
  try {
    origin = new URL(base).origin;
  } catch {
    return;
  }
  await context.route(NEXT_STATIC_FILES, async (route) => {
    const request = route.request();
    let url = null;
    try {
      if (request.method() === "GET" && new URL(request.url()).origin === origin) url = request.url();
    } catch {
      url = null;
    }
    if (!url) return route.fallback().catch(() => {});
    try {
      const file = await fileAt(url, request.headers().accept ?? "*/*", timeoutMs, freshMs);
      if (!file) return route.fallback().catch(() => {});
      await route.fulfill({ status: 200, headers: file.headers, body: file.body });
    } catch {
      /* The page closed under the request, or the server dropped it: the request goes on as it would have. */
      await route.fallback().catch(() => {});
    }
  });
}
