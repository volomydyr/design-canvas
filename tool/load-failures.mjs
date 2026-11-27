/**
 * A page whose stylesheet, script or font never arrived draws without it: an unstyled page, or one whose script never ran. A plain
 * static server (`python3 -m http.server`, a listen queue of five) refuses or resets connections when several pages load at once,
 * so such a page is a contention failure, never a picture to keep. The capture (and the explorer) watch every page for those
 * failures from its first request, take a frame that had one again, and open fewer pages at once for the rest of the run.
 */

/** The resources a page cannot be drawn right without. */
const NEEDED = new Set(["stylesheet", "script", "font"]);

/**
 * The connection failures of a server under load. Not a request the run stopped on purpose (`ERR_ABORTED`, `ERR_BLOCKED_BY_CLIENT`,
 * `ERR_FAILED` from a network rule) and not a machine that is offline (`ERR_NAME_NOT_RESOLVED`, `ERR_INTERNET_DISCONNECTED`): a
 * retake cannot change those.
 */
export const CONNECTION_FAILURE =
  /ERR_CONNECTION_(REFUSED|RESET|CLOSED|ABORTED|FAILED|TIMED_OUT)|ERR_EMPTY_RESPONSE|ERR_SOCKET_NOT_CONNECTED|ERR_TIMED_OUT|ERR_INCOMPLETE_CHUNKED_ENCODING|ERR_CONTENT_LENGTH_MISMATCH/;

const watched = new WeakMap();

/** The origin of an address, or null when it has none. */
const originOf = (url) => {
  try {
    const { origin } = new URL(url);
    return origin === "null" ? null : origin;
  } catch {
    return null;
  }
};

/**
 * Starts recording a page's failed stylesheet, script and font loads; once per page, so a page kept for the next frame keeps its
 * list. A failure counts only when the file comes from the app's own server: `base` when given, else the page's own address at the
 * moment the file failed. A file from another host is recorded apart (`outsideLoads`): an outside font or CDN that fails is no sign
 * of this run's load and a retake cannot fix it.
 */
export function watchLoads(page, base = null) {
  if (watched.has(page)) return watched.get(page).failed;
  const failed = [];
  const outside = [];
  let dropped = () => undefined;
  const first = new Promise((resolve) => (dropped = resolve));
  watched.set(page, { failed, outside, first });
  page.on("requestfailed", (request) => {
    const why = request.failure()?.errorText ?? "";
    if (!NEEDED.has(request.resourceType()) || !CONNECTION_FAILURE.test(why)) return;
    const one = { type: request.resourceType(), url: request.url(), why: why.replace(/^net::/, "") };
    const home = originOf(base ?? page.url());
    if (home && originOf(one.url) !== home) return void outside.push(one);
    failed.push(one);
    dropped();
  });
  return failed;
}

/** The failed loads from the app's own server recorded on a page (`watchLoads`), empty when none or when it was never watched. */
export const brokenLoads = (page) => watched.get(page)?.failed ?? [];

/** The failed loads from other hosts recorded on a page: said, never a reason to retake. */
export const outsideLoads = (page) => watched.get(page)?.outside ?? [];

/** The one line for a frame whose page had files from other hosts fail, or null when none did. */
export function outsideLoadsLine(id, failed) {
  if (!failed?.length) return null;
  const unique = [...new Map(failed.map((one) => [one.url, one])).values()];
  const named = unique.slice(0, 3).map((one) => `${one.type} ${fileWords(one.url, "http://this-app.invalid")} (${one.why})`);
  return `note ${id}: ${unique.length === 1 ? "a file" : `${unique.length} files`} from another host did not load (${named.join(", ")}${unique.length > 3 ? ", ..." : ""}); the picture is kept as the page drew it`;
}

/** Settles at a watched page's first failed load; never for a page with none, so it is raced against a wait, never awaited alone. */
export const loadDropped = (page) => watched.get(page)?.first ?? new Promise(() => undefined);

/** Thrown where a page waits to load once a file of it was dropped, so the frame goes straight to its retake. */
export class DroppedLoadError extends Error {
  constructor() {
    super("a stylesheet, script or font of the page failed to load");
    this.name = "DroppedLoadError";
  }
}

/** A file as a person reads it: its path on its own server, the host added when it came from another one. */
function fileWords(url, base) {
  try {
    const at = new URL(url);
    const home = base ? new URL(base).host : null;
    return home && at.host !== home ? `${at.host}${at.pathname}` : at.pathname;
  } catch {
    return url;
  }
}

/**
 * What a page with failed loads did, to follow "it": "had its stylesheet /app.css fail to load (ERR_CONNECTION_RESET), so it drew
 * without it". Null when nothing failed.
 */
export function brokenLoadWhat(failed, base = null) {
  if (!failed?.length) return null;
  const unique = [...new Map(failed.map((one) => [one.url, one])).values()];
  const named = unique.slice(0, 3).map((one) => `${one.type} ${fileWords(one.url, base)} (${one.why})`);
  const more = unique.length > 3 ? ` and ${unique.length - 3} more` : "";
  return unique.length === 1
    ? `had its ${named[0]} fail to load, so it drew without it`
    : `had ${unique.length} of its files fail to load (${named.join(", ")}${more}), so it drew without them`;
}

/** The pages at once after a load failed under `now` of them: half, at least one. */
export const fewerLanes = (now) => Math.max(1, Math.floor(now / 2));

/** The one line a run says when it lowers how many pages it opens at once. */
export const fewerLanesLine = (from, to, failed, base = null) => {
  const first = failed?.[0];
  const which = first ? `: ${first.type} ${fileWords(first.url, base)} (${first.why})` : "";
  return `fewer pages at once: the app's server dropped a page's file while ${from} pages loaded at once${which}, so the rest of this run opens ${to} at a time and that frame is taken again alone`;
};
