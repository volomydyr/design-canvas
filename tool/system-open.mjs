/**
 * design-canvas: a screen opened for the Design System's states taken in place (`takeInPlace` in system-capture.mjs).
 *
 * A screen's page is waited for until it has loaded, as the capture's are. A page whose load is held only by files from other
 * servers (a font stylesheet, a CDN script that does not answer) is given up after `OUTSIDE_WAIT_MS`, naming those files, and
 * once a file has held one screen, every later screen still waiting on it is given up after `STALLED_WAIT_MS`: the same file
 * from the same server will not answer the next screen either, and each screen it holds would otherwise cost the whole page
 * timeout. A page still loading from the app's own server keeps its full wait (`OWN_LOAD_MS`): a dev server compiling is slow,
 * not gone.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { otherServer } from "./capture-breaker.mjs";

/** How long a page may wait on files from other servers alone before the screen is given up. */
export const OUTSIDE_WAIT_MS = 8000;
/** The same wait once a file it waits on has already held another screen of the run past `OUTSIDE_WAIT_MS`. */
export const STALLED_WAIT_MS = 2000;
/** How long a page may take to load from the app's own server. */
export const OWN_LOAD_MS = 60000;
/** How often a loading page is looked at. */
const POLL_MS = 100;

/** "fonts.googleapis.com/css2": a file named by its server and path, without its query. */
export const fileName = (url) => {
  try {
    const { host, pathname } = new URL(url);
    return `${host}${pathname}`;
  } catch {
    return String(url);
  }
};

/**
 * Opens `url` on `page` and resolves once it has loaded; throws when it cannot. `own` is the app's addresses (a file from any of
 * their servers is the app's own), `stalled` the set of file addresses that already held a screen, shared by every lane of the
 * run and added to here. `waits` overrides the three waits, for tests.
 */
export async function openScreen(page, url, { own, stalled = new Set(), waits = {} } = {}) {
  const { outsideMs = OUTSIDE_WAIT_MS, stalledMs = STALLED_WAIT_MS, ownMs = OWN_LOAD_MS } = waits;
  /* Each file the page is still waiting on, with when it was asked for. */
  const pending = new Map();
  const done = (request) => pending.delete(request);
  let loaded = false;
  page.on("load", () => (loaded = true));
  page.on("request", (request) => pending.set(request, Date.now()));
  page.on("requestfinished", done);
  page.on("requestfailed", done);
  const started = Date.now();
  /* The app's own server has answered for the address itself; the files the page asks for next are judged below. */
  await page.goto(url, { waitUntil: "commit", timeout: ownMs });
  const outside = (request) => own.every((one) => otherServer(request.url(), one));
  for (;;) {
    if (loaded || (await page.evaluate(() => document.readyState === "complete").catch(() => false))) return;
    const now = Date.now();
    if (now - started >= ownMs) throw new Error(`its page did not finish loading within ${ownMs / 1000} s`);
    const holding = [...pending];
    /* Given up only while every file it waits on is another server's: the one asked longest ago has had its wait, or one that
       already held an earlier screen has had the shorter one. */
    if (holding.length > 0 && holding.every(([request]) => outside(request))) {
      const due = holding.some(([request, at]) => now - at >= (stalled.has(request.url()) ? stalledMs : outsideMs));
      if (due) {
        for (const [request] of holding) stalled.add(request.url());
        const names = [...new Set(holding.map(([request]) => fileName(request.url())))];
        const listed = `${names.slice(0, 3).join(", ")}${names.length > 3 ? ", ..." : ""}`;
        throw new Error(`its page waits on ${names.length === 1 ? "a file" : `${names.length} files`} from another server that did not answer: ${listed}`);
      }
    }
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
  }
}
