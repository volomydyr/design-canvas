/**
 * design-canvas — the browser-side guards that capture.mjs and check-canvas.mjs share, so the two can never
 * disagree about them (trap 24).
 *
 * Six jobs (the sixth is the lifecycle in `browser-lifecycle.mjs`, reached through
 * `launchBrowser`: a browser the tool opened is closed however the run ends):
 *
 *   1. A crash never prints the session. A Playwright launch or context failure can carry the saved storage state
 *      (live login tokens) inside the error text, so `launchBrowser`, `openContext`
 *      and `guardCrashes` print one line: the first line of the error, with every cookie and localStorage value
 *      from the storage state scrubbed out of it and anything that still looks like session data withheld. Never
 *      the call log, never the options, never the file's contents. `CANVAS_DEBUG=1` does not change that.
 *
 *   2. A login redirect stops the run in seconds. A capture whose first page lands on the sign-in route photographs
 *      every frame as a sign-in page and fails every claim, and the oracle waits out its whole 240 seconds for a
 *      canvas that never arrives. `checkLoginRedirect` looks at where the first page landed and exits with one line
 *      that names the fix: the storage-state refresh command SKILL.md documents. An expired session that does not
 *      redirect (the app asks for a new token, the write guard blocks that, and every page waits for an answer that
 *      never comes) stops the run too, at the first blocked session refresh, in `guardWrites` (job 4).
 *
 *   3. Overlays the project has declared are dismissed, and the framework's own dev overlay is hidden (`hideDevOverlay`).
 *      An app's first-run and promo dialogs come back in the capture browser, because their dismissals live in web storage and web storage is per origin. The
 *      project lists what to do in `design-canvas/dismiss.json`: a localStorage or sessionStorage seed planted before the app's own
 *      scripts run, or a click on a named button, watched for before every press. `forbid` stays the tripwire for everything the list misses.
 *
 *   4. Nothing the app sends can write. Every context a tool opens goes through `openContext`, which puts `guardWrites` on the
 *      whole context (every page, popups the app opens included) and blocks service workers, whose requests no route sees. It
 *      aborts a GraphQL save (a mutation, or an operation whose type cannot be read), a GraphQL request it cannot read, and
 *      every other request that is not GET, HEAD or OPTIONS, except the canvas's own API on the page's origin and the parts of an
 *      address the project lists in `allowWrites` (settings.json). The capture's
 *      `answer` rules still reply to a save first, on the page, so a frame can show a refusal and nothing reaches the server
 *      either way. Each block is one line, once per operation, and the run ends with the count. A capture run
 *      against a shared account must never create records there. A canvas lets
 *      writes through only by declaring `{ writes: "allow" }`.
 *      While writes are refused, a socket to the app's own host that speaks a protocol whose saves can be read (`socketWatched`:
 *      GraphQL over a socket, Phoenix and LiveView, Socket.IO, Blazor, Meteor, Action Cable) is sent on to the app, and each
 *      message that reads as a save (`socketWriteVerdict`) is held there and counted with the other writes; the page gets the
 *      protocol's error reply where it has one. A socket in any other protocol is not read.
 *      The same route lets reads from other hosts through (GET, HEAD, OPTIONS: a chart's data, an exchange rate) and refuses
 *      everything else sent to them (`readVerdict` in network.mjs), sockets and beacons included, whatever the canvas says about
 *      writes: the page sees a request that failed as offline, a page's own rule answers it first, and `allowReads`
 *      (settings.json) names the hosts a backend lives on. Each refused host is one line, once, and the run ends with the count.
 *      A read that passes to another host is sent once per run and later identical reads get that first answer (outside-reads.mjs).
 *      A page's own file from another host (a font stylesheet, a font, a CDN script, an image) is fetched once per run the same
 *      way, and one that does not answer within `PART_CUTOFF_MS` is failed for the rest of the run, said once, so no page of any
 *      tool waits on it. The app's own files are never cut.
 *
 *   5. A `forbid` hit names its remedy. The failure line says which text was forbidden; `forbidRemedy` says what to
 *      do about it, under the failures it explains.
 *
 * Exit code 2 means "the run could not start" (no browser, no session, a bad dismiss file); 1 stays "it ran and
 * something is wrong", so a caller can tell the two apart.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

import { closedUnder, launchTracked } from "./browser-lifecycle.mjs";
import { toolCommand } from "./project-root.mjs";
import { isOutsidePart, isOutsideRead, isSessionRefresh, QUIET_CAP_MS, readsByName, readVerdict, socketWatched, socketWriteVerdict, trackRequests, writesPolicy, writeVerdict } from "./network.mjs";
import { runStore, serveOutside, servePart } from "./outside-reads.mjs";

/* Every tool that launches a browser goes through `launchBrowser` below, so every one of them gets the lifecycle (a close in a
   finally, a kill of the process group on exit, on a signal and on the tool's own SIGKILL) and none has to remember to ask. */
export { closeBrowser, withBrowser } from "./browser-lifecycle.mjs";

/** The exit code for a run that could not begin, as opposed to one that found problems. */
export const SETUP_EXIT = 2;

/* ------------------------------------------------------------------ 1. errors that never carry the session */

/** Every value in a Playwright storage-state file that could be a credential, read so it can be scrubbed. */
function secretsIn(storageState) {
  if (!storageState) return [];
  try {
    const state = JSON.parse(readFileSync(storageState, "utf8"));
    const values = new Set();
    for (const cookie of state.cookies ?? []) if (String(cookie?.value ?? "").length >= 6) values.add(String(cookie.value));
    for (const origin of state.origins ?? [])
      for (const item of origin?.localStorage ?? []) if (String(item?.value ?? "").length >= 6) values.add(String(item.value));
    return [...values].sort((a, b) => b.length - a.length);
  } catch {
    return [];
  }
}

/** What a serialised storage state or a JWT looks like, for text that slipped past the exact-value scrub. */
const SESSION_DATA = /"(?:cookies|origins|localStorage|sessionStorage|value)"\s*:|eyJ[\w-]{10,}\.[\w-]{10,}/;

/**
 * The first line of an error and nothing else. Playwright puts the useful sentence on line one and the call log,
 * the launch arguments and, for a context crash, the options it was given on the lines after it. The storage
 * state is one of those options.
 */
export function safeLine(error, storageState) {
  let line = String(error?.message ?? error ?? "unknown error").split("\n")[0].trim();
  for (const secret of secretsIn(storageState)) line = line.split(secret).join("[redacted]");
  if (SESSION_DATA.test(line)) line = "(the message is withheld: it carried session data)";
  return line.length > 240 ? `${line.slice(0, 237)}...` : line;
}

/** Set by `guardCrashes`: what a tool prints as its own last line (the oracle's FAIL) when it has to stop. */
let closing = null;

/**
 * Register the tool's closing line before `guardCrashes` can (a tool reads its settings first, and a settings file that is wrong
 * stops the run before the crash guard exists), so even that stop ends on the tool's verdict line.
 */
export function setClosing(tail) {
  closing = tail ?? null;
}

/** One line, and out. The tool's closing line (if it registered one) follows it, so a tail never ends on a bare error. */
export function die(who, message, code = SETUP_EXIT, reason = "the run could not start") {
  console.error(`${who}: ${message}`);
  closing?.(reason, console.error);
  process.exit(code);
}

/** A value as a shell word: as it is when it needs no quoting, else in double quotes. */
const shellWord = (text) => (/[\s"'$`\\&|;<>()*?!#~]/.test(String(text)) ? JSON.stringify(String(text)) : String(text));

/**
 * The command that signs in: the skill's own `tool/sign-in.mjs`, which opens a browser window the person signs in through and
 * saves the session as the window closes, with the skill's own Playwright and the browser the capture uses. The agent runs it;
 * the person only signs in. `keep`: start from the session the file holds and keep it, for a second app whose login is saved
 * beside the project's, or for a popup dismissed once in the capture's own origin.
 */
export function signInCommand({ file, url, keep = false }) {
  return [toolCommand("sign-in.mjs"), ...(url ? ["--url", shellWord(url)] : []), ...(file ? ["--file", shellWord(file)] : []), ...(keep ? ["--keep"] : [])].join(" ");
}

/**
 * A saved session that is missing or not a session file stops the run with the fix, before any browser starts. It
 * never says anything about what the file holds.
 */
export function requireStorageState(who, storageState, appUrl) {
  if (!storageState) return;
  const refresh = signInCommand({ file: storageState, url: appUrl });
  if (!existsSync(storageState))
    die(who, `--storage-state names ${storageState}, which does not exist: sign in once with "${refresh}" and run this again`);
  try {
    const state = JSON.parse(readFileSync(storageState, "utf8"));
    if (!state || typeof state !== "object" || !Array.isArray(state.cookies))
      throw new Error("not a storage state");
  } catch {
    die(who, `${storageState} is not a Playwright storage state: sign in again with "${refresh}"`);
  }
}

/**
 * A camera for every capture browser: Chromium's own fake device answers `getUserMedia` and the permission is granted without a
 * prompt, so a page that films is photographed live, reached by its pins and steps like any other. `cameraFeed` in settings.json
 * names a still or a clip (`.y4m` or `.mjpeg`, relative to the project) the device plays instead of Chromium's test pattern.
 *
 * A browser that proves Open has no camera (`camera: false`): no fake device and no granted permission, as a real browser
 * may have neither. Open gets its camera from the canvas server's replay (tool/server/open-replay.js), so a proof with the
 * fake camera would pass where a real Open fails.
 */
/* The machine's GPU, still headless: the software renderer draws a WebGL or camera view at about one frame a second, and every
   press on it times out. On macOS through Metal. */
export const gpuArgs = () => ["--enable-gpu", "--ignore-gpu-blocklist", ...(process.platform === "darwin" ? ["--use-angle=metal"] : []), ...STEADY_RASTER];

/**
 * Pixels the same every run: text and tiles rasterized on the processor, glyphs on whole pixels with no hinting or LCD smoothing,
 * one color profile. Two runs with no code change then draw the same text pixel for pixel, so a changed picture is a changed screen
 * (measured on a one-file app: without these, a few screens differed in their text's antialiasing from one capture to the next).
 * Every browser that takes or compares pictures launches with them (`gpuArgs`, `cameraArgs`), so the explorer's pictures and the
 * capture's stay byte for byte the same; the GPU stays on for WebGL and camera views.
 */
export const STEADY_RASTER = ["--disable-gpu-rasterization", "--disable-font-subpixel-positioning", "--font-render-hinting=none", "--disable-lcd-text", "--force-color-profile=srgb"];

export const cameraArgs = (cameraFeed) => [
  ...gpuArgs(),
  "--use-fake-device-for-media-stream",
  "--use-fake-ui-for-media-stream",
  ...(cameraFeed ? [`--use-file-for-fake-video-capture=${cameraFeed}`] : []),
];

/* `extraArgs`: launch arguments a tool needs beyond these (the craft check's DevTools port). */
export async function launchBrowser(chromium, { who, channel, storageState, cameraFeed, camera = true, extraArgs = [] }) {
  /* Safari's engine (a Tauri app's pages, tool/page-engine.mjs) takes none of Chromium's switches and has no channel. */
  if (chromium?.name?.() === "webkit") {
    try {
      return await launchTracked(chromium, {}, { who });
    } catch (error) {
      return die(who, `Safari's engine could not start: ${safeLine(error, storageState)}`);
    }
  }
  try {
    return await launchTracked(chromium, { ...(channel ? { channel } : {}), args: [...(camera ? cameraArgs(cameraFeed) : gpuArgs()), ...extraArgs] }, { who });
  } catch (error) {
    return die(who, `the browser could not start${channel ? ` on channel "${channel}"` : ""}: ${safeLine(error, storageState)}`);
  }
}

/**
 * A saved session follows the pages to their address. localStorage is kept per origin, so a session saved against the dev server is
 * missing on a capture served on a port of its own. When the file holds nothing for `origin`, the entries it holds for the same
 * host on another port are given to `origin` too. Returns the path unchanged when there is nothing to move.
 */
export function sessionFor(storageState, origin) {
  /* Several addresses (the project's app and another app a frame is taken from): each gets its host's entries in turn. */
  if (Array.isArray(origin)) return origin.reduce((state, one) => sessionFor(state, one), storageState);
  if (!storageState || !origin) return storageState;
  let state;
  let target;
  try {
    state = typeof storageState === "string" ? JSON.parse(readFileSync(storageState, "utf8")) : storageState;
    target = new URL(origin);
  } catch {
    return storageState;
  }
  const origins = Array.isArray(state?.origins) ? state.origins : [];
  if (origins.some((one) => one?.origin === target.origin)) return storageState;
  const hostOf = (one) => {
    try {
      return new URL(one.origin).hostname;
    } catch {
      return null;
    }
  };
  const sameHost = origins.filter((one) => hostOf(one) === target.hostname);
  if (sameHost.length === 0) return storageState;
  return { ...state, origins: [...origins, { origin: target.origin, localStorage: sameHost.flatMap((one) => one.localStorage ?? []) }] };
}

/**
 * A frame's own localStorage (`plant`: `{ origin, local: { key: value } }`) put into the context's starting state, over whatever the
 * saved session holds for the same keys: the browser plants it once, before any script of the first page runs, so the app's own
 * writes on a later page stay. `state` is a session as `sessionFor` returns it (a path or an object), or null. Returns `state`
 * unchanged when there is nothing to plant.
 */
export function plantedState(state, plant) {
  const entries = Object.entries(plant?.local ?? {});
  if (entries.length === 0 || !plant?.origin) return state;
  let base = { cookies: [], origins: [] };
  if (state) base = typeof state === "string" ? JSON.parse(readFileSync(state, "utf8")) : state;
  const origin = new URL(plant.origin).origin;
  const origins = Array.isArray(base.origins) ? base.origins : [];
  const own = origins.find((one) => one?.origin === origin);
  const keys = new Set(entries.map(([key]) => key));
  const localStorage = [...(own?.localStorage ?? []).filter((one) => !keys.has(one.name)), ...entries.map(([name, value]) => ({ name, value: String(value) }))];
  return { ...base, cookies: base.cookies ?? [], origins: [...origins.filter((one) => one !== own), { ...(own ?? {}), origin, localStorage }] };
}

/** Writing only: a page's Paste must never read this machine's clipboard into a picture. */
export const CLIPBOARD_PERMISSIONS = ["clipboard-write"];

/**
 * `origin` is the address the pages are photographed at, for `sessionFor`. `camera: false` grants no camera (`launchBrowser`).
 *
 * Writing to the clipboard is granted too, as a person's browser grants a page they are using: a Copy button writes to it before
 * it says so, and without the permission the write fails and the confirmation never shows. `clipboard: false` leaves it out, for
 * the check's visit of an Open the canvas server replays: that replay has to land without it, as a viewer's browser may refuse.
 *
 * One context per frame: a context's storage (localStorage, sessionStorage, cookies the app sets) is every page's in it, so a
 * frame's steps would change the next frame, or a frame loading beside it. Each frame gets a context of its own from here, holding
 * the saved session and nothing else.
 *
 * `reopens: true` is for a tool that opens its browser again when it closes under the run (explore.mjs, capture.mjs): a context that
 * cannot open because the browser is gone throws, for the tool to handle, instead of ending the run.
 */
export async function openContext(browser, options, { who, storageState, origin, camera = true, clipboard = true, plant = null, reopens = false }) {
  /* The session this run's pages are signed in with, for a guard installed on this context later without being told (explore). */
  openedSession = {
    storageState,
    origins: [origin ?? []].flat().map((one) => {
      try {
        return new URL(one).origin;
      } catch {
        return one;
      }
    }),
  };
  const guarded = writesPolicy() !== "allow";
  /* The fake camera's permission, granted up front as a person who allowed it once would have (`cameraArgs`). */
  /* Safari's engine grants none of these by name (a Tauri app's pages): only what the caller asks for is passed on. */
  const webkit = browser?.browserType?.()?.name?.() === "webkit";
  const permissions = [...(options?.permissions ?? []), ...(!webkit && camera ? ["camera", "microphone"] : []), ...(!webkit && clipboard ? CLIPBOARD_PERMISSIONS : [])];
  let context;
  try {
    context = await browser.newContext({
      ...options,
      ...(permissions.length > 0 ? { permissions: [...new Set(permissions)] } : {}),
      /* A service worker's requests never reach a route: the app gets none, so no read from another host escapes the guard. */
      serviceWorkers: "block",
      ...(storageState || plant ? { storageState: plantedState(storageState ? sessionFor(storageState, origin) : null, plant) } : {}),
    });
  } catch (error) {
    if (reopens && (!browser.isConnected?.() || closedUnder(error))) throw error;
    return die(who, `the browser context could not open: ${safeLine(error, storageState)}`);
  }
  /* Data from other hosts is refused whatever the canvas says about writes; writes are refused unless it declares them allowed. */
  await guardWrites(context, { who, ...openedSession, writes: guarded });
  return context;
}

/* ------------------------------------------------------------------ 4. nothing the app sends can write */

/** Every write blocked in this process, label to count, across every context a tool opened. */
const blockedWrites = new Map();
/** For each blocked label, the word in its name or its first body that says it checks the session (`readsByName`), or null. */
const blockedReadWords = new Map();
/** The writes blocked so far in this process, most often first: `{ label, count, word }` (`word` as `readsByName` gives it). */
export const heldWrites = () =>
  [...blockedWrites].map(([label, count]) => ({ label, count, word: blockedReadWords.get(label) ?? null })).sort((a, b) => b.count - a.count);
let summaryHooked = false;
/** Set when the run stops on a blocked session refresh: its own line names the request, so the count is not printed after it. */
let stoppedOnRefresh = false;
/** The saved session and the addresses of the last context `openContext` opened (the project's app first). */
let openedSession = { storageState: undefined, origins: [] };

/** Every request to another host refused in this process (anything but a read), host to count (`readVerdict`). */
const refusedReads = new Map();

/** "2 request(s) to other hosts refused: api.monobank.ua x1, cdn.jsdelivr.net x1", or null when none was. */
export function readGuardSummary() {
  if (refusedReads.size === 0) return null;
  const total = [...refusedReads.values()].reduce((sum, n) => sum + n, 0);
  return `${total} request(s) to other hosts refused (only reads reach them): ${[...refusedReads].map(([host, n]) => `${host} x${n}`).join(", ")}`;
}

/** The line a refused host is named with, once per run: what happened, and the setting for a backend that lives there. */
export function readRefusedLine(who, verdict) {
  const hostname = verdict.host.replace(/:\d+$/, "").replace(/^\[|\]$/g, "");
  return (
    `${who}: refused a request to another host (${verdict.label}): only reads reach other hosts, so the page shows this one as offline. ` +
    `A frame's network rule can answer it; if the app's own backend lives there, list it in design-canvas/settings.json as "allowReads": ["${hostname}"]`
  );
}

/** "3 writes blocked: mutation SaveJob x2, POST api.test/upload x1", or null when nothing was blocked. */
export function writeGuardSummary() {
  if (blockedWrites.size === 0) return null;
  const total = [...blockedWrites.values()].reduce((sum, n) => sum + n, 0);
  return `${total} write(s) blocked: ${[...blockedWrites].map(([label, n]) => `${label} x${n}`).join(", ")}`;
}

/** The origin of the page that sent a request, when the browser still knows it. */
function originOf(request) {
  try {
    const href = request.frame()?.url();
    return href && /^https?:/.test(href) ? new URL(href).origin : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The line a run stops with when the write guard blocked the app's session refresh (`isSessionRefresh` in network.mjs): the
 * refresh command, as `requireStorageState` and `loginFixMessage` give it. A refresh sent to an address may also be one the app
 * sends on every load with a fresh session, so that line names `allowWrites` as the other way; an operation name is not part of
 * an address, so `allowWrites` cannot let a GraphQL refresh through and the line does not offer it. `otherApp`: the refresh came
 * from another app a frame is taken from (`apps` in settings.json), whose login is saved into the same file beside the project's.
 */
export function sessionRefreshMessage(label, { storageState, appUrl, otherApp = false }) {
  const file = storageState ?? "design-canvas/auth-state.json";
  const refresh = signInCommand({ file, url: appUrl, keep: otherApp });
  const address = /^[A-Z]+ [^/\s]+(\/\S*)$/.exec(label)?.[1];
  return (
    `the write guard blocked the app's session refresh (${label}), which can never succeed under the guard: the saved session in ${file} has expired, ` +
    `so no frame can load signed in. Refresh it with "${refresh}" and run this again` +
    (address ? `. If the session is fresh and the app refreshes it on every load, list it in design-canvas/settings.json as "allowWrites": ["${address}"] instead` : "")
  );
}

/**
 * The context-level write guard (job 4 above). Routes every request of the context; a write (`writeVerdict` in `network.mjs`) is
 * aborted and logged once per label, anything else falls back to whatever routes the context or the page have below it (none,
 * normally: the page's own rules run first, because Playwright runs a page's routes before its context's, and they fall back to
 * this one). `log` is for tests. The run's count prints as the process exits.
 *
 * A blocked session refresh (`isSessionRefresh`) on a run signed in with a saved session (`storageState`) stops the whole process
 * at once, with `sessionRefreshMessage` and the tool's closing line: the app waits for a token that never comes, so every frame
 * after it would hang to its timeout. A page's own `answer` or `fail` rule for the refresh replies before this guard and stops
 * nothing, and an address listed in `allowWrites` is not a write. With no saved session there is nothing to refresh, and a
 * missing session is the login redirect's to report. `storageState` and `origins` default to the last context `openContext` opened.
 * `writes: false` (a canvas that declares `{ writes: "allow" }`) lets writes and the app's own sockets through and keeps refusing
 * data from other hosts. * A read that passes to another host (`isOutsideRead`) is answered from `outsideReads`, the run's store (outside-reads.mjs): sent
 * once per run, the same answer after. A page's own file from another host (`isOutsidePart`) is kept in the same store and cut when
 * its first fetch does not answer in time (`servePart`), named once through `log`. `outsideReads: null` sends every one.
 */
export async function guardWrites(
  context,
  {
    who = "canvas",
    log = (line) => console.log(line),
    storageState = openedSession.storageState,
    origins = openedSession.origins,
    writes = true,
    outsideReads = runStore(),
  } = {},
) {
  if (!summaryHooked) {
    summaryHooked = true;
    process.once("exit", () => {
      const summary = writeGuardSummary();
      if (summary && !stoppedOnRefresh) console.log(`${who}: write guard: ${summary}`);
      const reads = readGuardSummary();
      if (reads && !stoppedOnRefresh) console.log(`${who}: ${reads}`);
    });
  }
  /** Refuse a data read from another host: counted, named once per host, and failed as offline. True when it was refused. */
  const refuseRead = (verdict) => {
    if (!verdict.refuse) return false;
    const seen = refusedReads.get(verdict.host) ?? 0;
    refusedReads.set(verdict.host, seen + 1);
    if (seen === 0) log(readRefusedLine(who, verdict));
    return true;
  };
  /** Count a blocked write and name it once. */
  const blocked = (label) => {
    const seen = blockedWrites.get(label) ?? 0;
    blockedWrites.set(label, seen + 1);
    if (seen === 0) log(`${who}: write guard blocked ${label}`);
  };
  /* A socket never meets a route: one to another host is answered here, and closed before it opens. While writes are refused,
     one in a protocol whose saves can be read is sent on with its saves held (`holdSaves`), whatever its address; one to
     another address than the app's own (another local port, a host the project may read from) in any other protocol is
     closed, since a save could travel over it unseen. The app's own reload socket is never routed. */
  const ownAddress = (url) =>
    origins.some((one) => {
      try {
        return new URL(one).host === url.host;
      } catch {
        return false;
      }
    });
  await context.routeWebSocket?.(
    (url) => {
      try {
        if (readVerdict({ url: () => url.href, resourceType: () => "websocket" }, { origins }).refuse) return true;
        if (writes && !ownAddress(url)) return true;
        return writes && socketWatched(url);
      } catch {
        return false;
      }
    },
    async (socket) => {
      try {
        const read = readVerdict({ url: () => socket.url(), resourceType: () => "websocket" }, { origins });
        if (refuseRead(read)) {
          await socket.close();
          return;
        }
        const address = new URL(socket.url());
        if (writes && !ownAddress(address) && !socketWatched(address)) {
          blocked(`socket ${address.host}`);
          await socket.close();
          return;
        }
        holdSaves(socket, blocked);
      } catch {
        /* The page went away with its socket: nothing is left to refuse. */
      }
    },
  );
  await context.route("**/*", async (route) => {
    const request = route.request();
    let verdict;
    try {
      verdict = writeVerdict(request, { origin: originOf(request) });
    } catch {
      verdict = { write: true, label: `${request.method()} (unreadable request)` };
    }
    if (!verdict.write || !writes) {
      let read;
      try {
        read = readVerdict(request, { origins });
      } catch {
        read = { refuse: false };
      }
      if (refuseRead(read)) {
        await route.abort("internetdisconnected").catch(() => {});
        return;
      }
      let outside = false;
      try {
        outside = Boolean(outsideReads) && isOutsideRead(request, { origins });
      } catch {
        outside = false;
      }
      if (outside) {
        await serveOutside(route, outsideReads).catch(() => route.fallback().catch(() => {}));
        return;
      }
      let part = false;
      try {
        part = Boolean(outsideReads) && isOutsidePart(request, { origins });
      } catch {
        part = false;
      }
      if (part) {
        await servePart(route, outsideReads, { say: (line) => log(`${who}: ${line}`) }).catch(() => route.fallback().catch(() => {}));
        return;
      }
      await route.fallback().catch(() => {});
      return;
    }
    if (!blockedReadWords.has(verdict.label)) {
      let body = null;
      try {
        body = request.postData();
      } catch {
        body = null;
      }
      blockedReadWords.set(verdict.label, readsByName(verdict.label, body));
    }
    blocked(verdict.label);
    await route.abort("blockedbyclient").catch(() => {});
    if (storageState && !stoppedOnRefresh && isSessionRefresh(verdict.label)) {
      stoppedOnRefresh = true;
      /* The app whose session it is: the page that asked, or the address it asked when the page is unknown. */
      let appUrl = originOf(request);
      try {
        appUrl ??= new URL(request.url()).origin;
      } catch {
        appUrl ??= origins[0];
      }
      die(who, sessionRefreshMessage(verdict.label, { storageState, appUrl, otherApp: origins.length > 1 && appUrl !== origins[0] && origins.includes(appUrl) }), SETUP_EXIT, "the saved session has expired");
    }
  });
}

/**
 * One socket to the app's own host, sent on to it with its saves held: each message the page sends is read (`socketWriteVerdict`);
 * a save is counted through `blocked`, never reaches the app, and the page gets the protocol's error reply where it has one. The
 * binary parts that follow a held Socket.IO event are held with it. The app's messages reach the page as they come.
 */
function holdSaves(socket, blocked) {
  const url = new URL(socket.url());
  const server = socket.connectToServer();
  let attachments = 0;
  socket.onMessage((message) => {
    if (attachments > 0 && typeof message !== "string") {
      attachments -= 1;
      return;
    }
    attachments = 0;
    let verdict;
    try {
      verdict = socketWriteVerdict(url, message);
    } catch {
      verdict = { write: false };
    }
    if (!verdict.write) {
      server.send(message);
      return;
    }
    blocked(verdict.label);
    attachments = verdict.attachments ?? 0;
    if (verdict.reply) socket.send(verdict.reply);
  });
}

/**
 * The last net: anything that still throws past the catches above ends as one line plus up to three frames of this
 * tool's own stack (file and line, no arguments, no options), so a bug in the tool stays findable and a Playwright
 * error stays a sentence. `tail` runs first, so the oracle can close on its FAIL line.
 */
export function guardCrashes({ who, storageState, tail }) {
  closing = tail ?? null;
  const stop = (error) => {
    console.error(`${who}: stopped by an unexpected error: ${safeLine(error, storageState)}`);
    const frames = String(error?.stack ?? "")
      .split("\n")
      .filter((line) => /^\s+at /.test(line) && !line.includes("node_modules") && !line.includes("node:internal"))
      .slice(0, 3);
    for (const frame of frames) console.error(frame);
    tail?.("the run crashed");
    process.exit(1);
  };
  process.on("uncaughtException", stop);
  process.on("unhandledRejection", stop);
}

/* ------------------------------------------------------------------ 2. the login redirect */

/**
 * A sign-in route, by its name. `auth` alone is not here on purpose: an app's own `/auth/...` pages are often real
 * screens, and a false alarm that stops a run is worse than the slow failure it replaces. An app that names its
 * sign-in route something else says so once: `--login-route /welcome` (or `CANVAS_LOGIN_ROUTE=/welcome`), a path
 * prefix, read by the capture and the oracle alike.
 */
const LOGIN_PATH = /(?:^|\/)(?:log-?in|sign-?in|sign_in|sso|session\/new|users\/sign_in)(?:\/|$)/i;
/** The same pattern, for a page's own script (an Open's replay tells a sign-in page by it). */
export const SIGN_IN_PATH = LOGIN_PATH;

const pathOf = (url) => {
  try {
    return new URL(url).pathname;
  } catch {
    return "";
  }
};

/** Is this address on a sign-in route, by its name or the project's `loginRoute`? */
export function onSignInRoute(url, loginRoute) {
  const route = pathOf(url);
  return Boolean(route) && (LOGIN_PATH.test(route) || Boolean(loginRoute && (route === loginRoute || route.startsWith(`${loginRoute.replace(/\/$/, "")}/`))));
}

/** Did asking for `requested` end on a sign-in route? Null when not; the two paths when so. */
export function loginRedirect(requested, landed, loginRoute) {
  const from = pathOf(requested);
  const to = pathOf(landed);
  const isLogin = (route) =>
    LOGIN_PATH.test(route) || Boolean(loginRoute && (route === loginRoute || route.startsWith(`${loginRoute.replace(/\/$/, "")}/`)));
  if (!from || !to || from === to || isLogin(from)) return null;
  return isLogin(to) ? { from, to } : null;
}

/**
 * The one line that names the fix, the same for a missing session and for an expired one. With a session and a blocked write
 * before the redirect, the blocked request comes first: an app that checks its session with a POST is logged out by the guard.
 */
export function loginFixMessage({ from, to }, { storageState, appUrl, app = null, blocked = [...blockedWrites.keys()] }) {
  const file = storageState ?? "design-canvas/auth-state.json";
  /* The sign-in page itself, on the port the app is served on: the app's root may send the person somewhere else. */
  let signIn = appUrl;
  try {
    signIn = new URL(to, appUrl).href;
  } catch {
    signIn = appUrl;
  }
  /* Another app a frame is taken from (`apps` in settings.json, such as today's app on a port of its own): one login on that
     port, saved into the same file, which keeps the session it already holds for the project's app. */
  if (app && storageState)
    return (
      `the ${app} app at ${appUrl} sent ${from} to its sign-in (${to}): sign in once on that port with ` +
      `"${signInCommand({ file, url: signIn, keep: true })}" (the project's own login stays in the file), then run this again`
    );
  if (app)
    return `the ${app} app at ${appUrl} sent ${from} to its sign-in (${to}) and no saved session is named: sign in once with "${signInCommand({ file, url: signIn })}", then name it as "storageState" in design-canvas/settings.json`;
  const refresh = signInCommand({ file, url: signIn });
  if (!storageState)
    return `${from} redirected to the login route (${to}): the session is missing. Sign in once with "${refresh}", then pass --storage-state ${file} (or set CANVAS_STORAGE_STATE)`;
  if (blocked.length > 0) {
    const suspect = sessionSuspect(blocked.map((one) => (typeof one === "string" ? { label: one, count: blockedWrites.get(one) ?? 1, word: blockedReadWords.get(one) ?? readsByName(one) } : one)));
    return `${from} redirected to the login route (${to}) after the write guard blocked ${blocked.slice(0, 3).map((one) => (typeof one === "string" ? one : one.label)).join(", ")}. ${heldAdvice(suspect, { file: storageState, refresh, to })}`;
  }
  return `${from} redirected to the login route (${to}): the saved session in ${storageState} has expired. Refresh it with "${refresh}" and run this again`;
}

/** A held request as a person reads it: its method and path ("POST /api/auth/verify"), or its operation, and the path alone. */
export function heldRequestOf(label) {
  const address = /^([A-Z]+) [^/\s]+(\/\S*)$/.exec(String(label ?? ""));
  return address ? { shown: `${address[1]} ${address[2]}`, path: address[2] } : { shown: String(label ?? ""), path: null };
}

/**
 * Of the writes the guard held (`heldWrites`), the one most likely to be the app's session check: one whose name or body says so
 * first, then the one held most often. A sign-in, sign-up or sign-out is never it. Null when none is left.
 */
export function sessionSuspect(held) {
  /* A dev server's own requests (`/__nextjs_original-stack-frames`, `/_next/...`) are the framework's, never the app's session. */
  const candidates = (held ?? []).filter((one) => {
    const address = heldRequestOf(one?.label).path ?? "";
    return one && !/(?:^|\/)(?:log-?in|sign-?in|log-?out|sign-?out|sign-?up|register)(?:\/|$)/i.test(address) && !/^\/(?:__|_next\/)/.test(address);
  });
  return candidates.find((one) => one.word) ?? [...candidates].sort((a, b) => b.count - a.count)[0] ?? null;
}

/**
 * What to do about a held request that may be the app's session check, said the same way by every tool. It reads only when its
 * name or body says so (`readsByName`); otherwise the agent is sent to the app's code first. The run never lets it through on its
 * own: only "allowWrites" in design-canvas/settings.json does. A GraphQL operation has no address part to list.
 */
export function heldAdvice(suspect, { file, refresh, to }) {
  const expired = `the saved session in ${file} may have expired: refresh it with "${refresh}"`;
  if (!suspect) return `If ${to} still opens, ${expired}`;
  const { shown, path: address } = heldRequestOf(suspect.label);
  if (!address)
    return (
      `${shown} is a GraphQL operation, and "allowWrites" names parts of an address, so it cannot let that one through alone: read the app's code for how it checks the session. ` +
      `If nothing there writes, ${expired}`
    );
  const setting = `"allowWrites": ["${address}"]`;
  return suspect.word
    ? `Its name says it checks the session (${suspect.word}), so it only reads: let it through with ${setting} in design-canvas/settings.json and run this again. If ${to} still opens after that, ${expired}`
    : `Nothing in its name or body says it only reads: read the app's code for what ${shown} does, and only if it changes nothing, add ${setting} to design-canvas/settings.json and run this again. If it does write, ${expired}`;
}

/** Most of a list, by how often each appears. */
const mostOf = (list) => [...list.reduce((counts, one) => counts.set(one, (counts.get(one) ?? 0) + 1), new Map())].sort((a, b) => b[1] - a[1])[0]?.[0];

/**
 * The explorer's closing line for a run signed out against its will: a saved session is set (`storageState`), and every page it
 * visited went to the sign-in page, or the app's start page did, while any page that stayed was a sign-in page itself. Each of
 * `visits` is a desktop visit, `{ route, redirect, states }` (`redirect` the address it landed on, `states` how many it kept).
 * With a held write (`held`, `heldWrites` in this process), the line names it by method and path and the setting that lets it
 * through (`heldAdvice`); with none, the session expired. Null when the run was not signed out, or no session is set (a signed-out
 * app's sign-in page is then what there is to photograph). It starts "signed out: ", the words snap's closing list reads it by.
 */
export function signedOutLine({ visits, storageState, appUrl, loginRoute = null, held = heldWrites(), root = null }) {
  if (!storageState) return null;
  const isSignIn = (route) => {
    try {
      return onSignInRoute(new URL(route, appUrl).href, loginRoute);
    } catch {
      return false;
    }
  };
  const sent = (visits ?? []).filter((one) => one?.redirect && isSignIn(one.redirect) && !isSignIn(one.route));
  if (sent.length === 0) return null;
  const stayed = (visits ?? []).filter((one) => one && !one.redirect && !isSignIn(one.route) && (one.states ?? 0) > 0);
  const startSent = sent.some((one) => one.route === "/");
  if (stayed.length > 0 && !startSent) return null;
  const to = mostOf(sent.map((one) => one.redirect));
  const file = root && path.isAbsolute(storageState) ? path.relative(root, storageState) || storageState : storageState;
  let signIn = appUrl;
  try {
    signIn = new URL(to, appUrl).href;
  } catch {
    signIn = appUrl;
  }
  const refresh = signInCommand({ file, url: signIn });
  const where =
    stayed.length === 0
      ? `every page went to the sign-in page (${to}${sent.length > 1 ? `, ${sent.length} pages` : ""})`
      : `the app's start page (/) went to the sign-in page (${to})`;
  const suspect = sessionSuspect(held);
  if (!suspect) return `signed out: ${where} although a saved session is set (${file}), and the write guard held nothing: the saved session has expired. Refresh it with "${refresh}" and run this again`;
  return `signed out: ${where} although a saved session is set (${file}), and the write guard held ${heldRequestOf(suspect.label).shown} (x${suspect.count}) while they loaded: an app that confirms its session with it treats the visitor as signed out. ${heldAdvice(suspect, { file, refresh, to })}`;
}

/**
 * How long the first page must ask for nothing new before its check is over. An app whose saved token has expired asks for a new
 * one with its first read, after hydration; on a dev server that can come well after the load event and the grace.
 */
export const FIRST_PAGE_QUIET_MS = 1000;

/**
 * Look at where the first page landed, and stop the run if it is a sign-in route. Waits for the load event and then
 * a short grace, because a guard that redirects from client code does it after hydration, not in the response.
 * Returns quietly when everything is fine, and exits with the fix when it is not. Judged by the route's name: a
 * password field is not evidence, because a real screen (account security) has one too.
 *
 * Then the page's own data, until nothing new has been asked for `FIRST_PAGE_QUIET_MS` (capped as a frame's quiet wait is): the
 * first page is the proof of the saved session, and an expired one may show only as a session refresh the write guard blocks,
 * which stops the run there (`guardWrites`) before any other frame opens. The route is looked at once more after it.
 */
export async function checkLoginRedirect(page, requestedUrl, { who, storageState, appUrl, app = null, loginRoute, graceMs = 1500 }) {
  await page.waitForLoadState("load", { timeout: 6000 }).catch(() => undefined);
  const check = () => {
    const hit = loginRedirect(requestedUrl, page.url(), loginRoute);
    if (hit) die(who, loginFixMessage(hit, { storageState, appUrl, app }));
  };
  const until = Date.now() + graceMs;
  for (;;) {
    check();
    if (Date.now() >= until) break;
    await page.waitForTimeout(250);
  }
  await trackRequests(page)
    .quiet({ quietMs: FIRST_PAGE_QUIET_MS, capMs: QUIET_CAP_MS })
    .catch(() => undefined);
  check();
}

/**
 * A first page that never loaded because the app sent it elsewhere: a sign-in (or any redirect) to an address where nothing
 * answers, usually an auth setting that names another port. The line that says so, or null when the failure is anything else.
 */
export function deadRedirectLine(error, appUrl) {
  const match = /net::(ERR_CONNECTION_REFUSED|ERR_NAME_NOT_RESOLVED|ERR_CONNECTION_RESET|ERR_ADDRESS_UNREACHABLE) at (\S+)/.exec(String(error?.message ?? error));
  if (!match) return null;
  let target;
  let served;
  try {
    target = new URL(match[2]);
    served = new URL(appUrl);
  } catch {
    return null;
  }
  if (target.origin === served.origin) return null;
  const login = LOGIN_PATH.test(target.pathname);
  return (
    `the app sent the first page to ${target.origin}${target.pathname}, where nothing answers (${match[1]}). ` +
    (login
      ? `That is its sign-in: the app's auth address names ${target.host}, not ${served.host}, where it is served. Point the auth address at ${served.origin} (often an env value like NEXTAUTH_URL or an auth callback URL), then run this again`
      : `It was served at ${served.origin}: point the address the app sends it to at ${served.origin}, then run this again`)
  );
}

/** The same test for a response fetched from Node (the declaration endpoint), which follows redirects silently. */
export function checkFetchedLogin(who, requestedUrl, response, { storageState, appUrl, loginRoute }) {
  if (!response?.redirected) return;
  const hit = loginRedirect(requestedUrl, response.url, loginRoute);
  if (hit) die(who, loginFixMessage(hit, { storageState, appUrl }));
}

/**
 * A dev server reloads the declaration a moment after it is saved, so a run started right after an edit can meet the old one.
 * `served()` returns the frame ids the server declares now; this asks again every `intervalMs` until every id in `declared`
 * is among them or `timeoutMs` has passed, and returns the ids still unknown (empty when the server caught up).
 */
export async function waitForServedFrames(served, declared, { timeoutMs = 30_000, intervalMs = 1_000 } = {}) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const known = await served();
    const unknown = declared.filter((id) => !known.has(id));
    if (unknown.length === 0 || Date.now() >= deadline) return unknown;
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
}

/* ------------------------------------------------------------------ 3. overlays the project has declared */

/**
 * `design-canvas/dismiss.json`: what to do about the first-run and promo overlays this project's app resurrects in
 * a fresh browser. Committed, written by whoever first sees the overlay, and read by both the capture and the
 * oracle, so a frame and its Open destination are proved against the same page.
 *
 *   { "*":        [ { "localStorage": { "promo-dismissed": "1" } } ],       // every canvas in the project
 *     "camera":   [ { "sessionStorage": { "updateLater": "true" } } ],      // this canvas only
 *     "trips":    [ { "click": "Got it" },
 *                   { "click": "Maybe later", "within": "[role=dialog]" } ] }
 *
 * A bare array is the same as `{ "*": [...] }`. Three kinds of step and nothing else:
 *
 *   localStorage    key/value pairs planted at the start of every document, before the app's own scripts run, so
 *                   the app reads "already dismissed" the way it would for a returning visitor.
 *   sessionStorage  the same, for an app that keeps a dismissal for the tab's session only.
 *   click           the exact accessible name of a button or link (`within`: a CSS selector to look inside). Clicked
 *                   whenever it shows: after every load, before every picture, and before every press a tool makes on
 *                   the page (`watchDismissals`), so an overlay that arrives seconds after load is closed before the press
 *                   it covers. Skipped without a word when it is not showing: an overlay is a condition.
 *
 * `seeds` is one flat record: a localStorage key as it is, a sessionStorage key behind `SESSION_SEED` (`seedAreas` splits them).
 */
export const SESSION_SEED = "sessionStorage:";
const SEED_AREAS = ["localStorage", "sessionStorage"];
const isRecord = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);

/**
 * The steps of a dismiss file's contents for one canvas, without stopping anything: `{ seeds, clicks, problem }`, where `problem`
 * is the first thing wrong with it (null when nothing is). The tools that must not stop on a broken file read it through this.
 */
export function parseDismissals(raw, slug) {
  const lists = Array.isArray(raw) ? [raw] : [raw?.["*"], slug ? raw?.[slug] : undefined];
  const seeds = {};
  const clicks = [];
  let problem = null;
  for (const list of lists) {
    if (list === undefined) continue;
    if (!Array.isArray(list)) {
      problem ??= `the steps for "${slug}" or "*" must be a list`;
      continue;
    }
    list.forEach((step, at) => {
      const areas = SEED_AREAS.filter((area) => isRecord(step?.[area]));
      for (const area of areas)
        for (const [key, value] of Object.entries(step[area])) {
          if (area === "localStorage" && key.startsWith(SESSION_SEED)) {
            problem ??= `step ${at + 1}: a localStorage key may not start with "${SESSION_SEED}"; put it under "sessionStorage" without that start`;
            continue;
          }
          seeds[area === "sessionStorage" ? `${SESSION_SEED}${key}` : key] = typeof value === "string" ? value : JSON.stringify(value);
        }
      if (areas.length > 0) return;
      if (isRecord(step) && typeof step.click === "string" && step.click.trim()) clicks.push({ click: step.click, within: typeof step.within === "string" ? step.within : null });
      else problem ??= `step ${at + 1} is neither a storage seed ({ "localStorage": {...} } or { "sessionStorage": {...} }) nor { "click": "Button name" }`;
    });
  }
  return { seeds, clicks, problem };
}

export function loadDismissals(canvasDir, slug, who) {
  const file = path.join(canvasDir, "dismiss.json");
  const none = { seeds: {}, clicks: [], file: null };
  if (!existsSync(file)) return none;
  let raw;
  try {
    raw = JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    return die(who, `design-canvas/dismiss.json is not valid JSON (${String(error.message).split("\n")[0]})`);
  }
  const { seeds, clicks, problem } = parseDismissals(raw, slug);
  if (problem) return die(who, `design-canvas/dismiss.json: ${problem}`);
  return { seeds, clicks, file };
}

/** The seeds by the storage they go in: `{ localStorage: {...}, sessionStorage: {...} }`. */
export function seedAreas(seeds = {}) {
  const out = { localStorage: {}, sessionStorage: {} };
  for (const [key, value] of Object.entries(seeds ?? {}))
    if (key.startsWith(SESSION_SEED)) out.sessionStorage[key.slice(SESSION_SEED.length)] = value;
    else out.localStorage[key] = value;
  return out;
}

/** Plant the seeds at the start of every document in the context, every frame included, each in its own storage. */
export async function seedDismissals(context, seeds) {
  if (!seeds || Object.keys(seeds).length === 0) return;
  await context.addInitScript((areas) => {
    for (const [area, entries] of Object.entries(areas))
      try {
        for (const [key, value] of Object.entries(entries)) window[area].setItem(key, value);
      } catch {
        /* A sandboxed or cross-origin document has no storage to seed, and needs none. */
      }
  }, seedAreas(seeds));
}

/** A declared click's button or link, the first one showing. */
const dismissTarget = (page, step) => {
  const scope = step.within ? page.locator(step.within).first() : page;
  return scope
    .getByRole("button", { name: step.click, exact: true })
    .or(scope.getByRole("link", { name: step.click, exact: true }))
    .filter({ visible: true })
    .first();
};

/**
 * Keep watching a page for its declared overlays after load: Playwright's locator handlers look for each one before every
 * action on the page (a press, a fill, a hover) and click it first, so an overlay that arrives later than the load (a card
 * shown once a camera connects) never takes a press meant for the page. Nothing runs between actions, so a page with no
 * overlay pays one visibility query per declared click per action. Once per page; returns the page's watch record:
 * `fired`, the names clicked since `clickDismissals` last reported them, and `paused`, held while a tool presses a declared
 * button itself (the handler would close it under that press).
 */
const WATCHES = new WeakMap();
export async function watchDismissals(page, clicks) {
  if (WATCHES.has(page)) return WATCHES.get(page);
  if (!clicks?.length || typeof page?.addLocatorHandler !== "function") return null;
  const watch = { fired: [], paused: 0 };
  WATCHES.set(page, watch);
  for (const step of clicks) {
    const target = dismissTarget(page, step);
    await page
      .addLocatorHandler(
        target,
        async () => {
          if (watch.paused > 0) return;
          if (!(await target.click({ timeout: 2000 }).then(() => true, () => false))) return;
          watch.fired.push(step.click);
          await target.waitFor({ state: "hidden", timeout: 2000 }).catch(() => undefined);
        },
        /* The handler itself waits for the overlay to go; a paused one leaves it, and the press goes on. */
        { noWaitAfter: true },
      )
      .catch(() => undefined);
  }
  return watch;
}

/** Run `work` with the page's watch held, so the press it makes on a declared button is its own. */
export async function withDismissalsPaused(page, work) {
  const watch = WATCHES.get(page);
  if (watch) watch.paused += 1;
  try {
    return await work();
  } finally {
    if (watch) watch.paused -= 1;
  }
}

/**
 * Click whatever declared dismissals are showing on this page right now, and start watching it for the ones that come later.
 * Names come back so the run can say what fired, the watch's own clicks since the last call included: a dismissal that never
 * matches anything is a fact worth seeing, not a silence.
 */
export async function clickDismissals(page, clicks) {
  const watch = await watchDismissals(page, clicks);
  const fired = watch ? watch.fired.splice(0) : [];
  await withDismissalsPaused(page, async () => {
    for (const step of clicks) {
      const target = dismissTarget(page, step);
      if (!(await target.isVisible().catch(() => false))) continue;
      if (await target.click({ timeout: 2000 }).then(() => true, () => false)) {
        fired.push(step.click);
        await page.waitForTimeout(250);
      }
    }
  });
  return fired;
}

/**
 * The page as a failed run left it, written to `file` as a picture (the capture writes these to `rounds/<slug>/failed/`, scratch
 * the canvas never shows), for whoever fixes what failed. An older file there is removed first, so a picture from an earlier run
 * is never taken for this one. Null when the page cannot be photographed within `limitMs`.
 */
export async function failurePicture(page, file, { scale = 1, quality = 92, mobile = false, limitMs = 10_000 } = {}) {
  rmSync(file, { force: true });
  let timer = null;
  try {
    const shot = (async () => {
      /* Safari's engine (a Tauri app's pages) has no DevTools shutter: a PNG screenshot encoded to WebP. */
      const { isWebKitPage, webkitShot } = await import("./webkit-shot.mjs");
      if (isWebKitPage(page)) return webkitShot(page, { quality });
      const cdp = await page.context().newCDPSession(page);
      try {
        const laidOut = page.viewportSize();
        if (laidOut) await cdp.send("Emulation.setDeviceMetricsOverride", { width: laidOut.width, height: laidOut.height, deviceScaleFactor: scale, mobile });
        const { data } = await cdp.send("Page.captureScreenshot", { format: "webp", quality });
        return Buffer.from(data, "base64");
      } finally {
        await cdp.detach().catch(() => undefined);
      }
    })();
    /* Past the limit the page may be closed under it; that late rejection is expected. */
    shot.catch(() => undefined);
    const image = await Promise.race([shot, new Promise((_, reject) => (timer = setTimeout(() => reject(new Error("timed out")), limitMs)))]);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, image);
    return file;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The framework's dev overlay is in no picture. Next draws its dev indicator (and its error toast) on dev-server pages only, so a
 * frame captured on the dev server and the same frame from a build would differ by it. Added once the page has loaded: a node in
 * the head before hydration is one the framework did not render.
 */
export const DEV_OVERLAY_CSS = "nextjs-portal, #__next-build-watcher { display: none !important; }";
/**
 * The overlays of a project's own stack (`devOverlays` in tool/stack.mjs: Vite's error overlay, webpack's client overlay), as the
 * rule above; no stack is today's Next rule, and a stack with none adds nothing to the page.
 */
export const devOverlayCss = (stack) => (Array.isArray(stack?.devOverlays) ? (stack.devOverlays.length > 0 ? `${stack.devOverlays.join(", ")} { display: none !important; }` : null) : DEV_OVERLAY_CSS);
export const hideDevOverlay = (page, stack = null) => {
  const content = devOverlayCss(stack);
  return content ? page.addStyleTag({ content }).catch(() => undefined) : Promise.resolve(undefined);
};
/**
 * The stack's hot-reload sockets as one pattern for `page.routeWebSocket` (`hmrSockets` in tool/stack.mjs), for a tool that closes
 * them while it holds a page still; no stack is Next's. Null for a stack that has none.
 */
export function hmrSocketPattern(stack) {
  const list = Array.isArray(stack?.hmrSockets) ? stack.hmrSockets : [/_next\/webpack-hmr|turbopack-hmr|__nextjs_hmr/];
  if (list.length === 0) return null;
  return new RegExp(list.map((one) => (one instanceof RegExp ? one.source : String(one))).join("|"));
}

/**
 * A picture is taken when two shots in a row come out byte for byte identical, `STABLE_GAP_MS` apart, at most `STABLE_TRIES` shots:
 * a page still loading or moving (a number counting up, a spring) cannot. `shoot` returns the bytes; `before` runs ahead of every
 * shot after the first. Returns the last shot, whether it was stable, and how many were taken. The capture and the design system
 * capture both use it, so their pictures are proved the same way.
 */
export const STABLE_TRIES = 5;
export const STABLE_GAP_MS = 600;
export async function stableShot(page, shoot, { before, gap = STABLE_GAP_MS } = {}) {
  let previous = null;
  /* Every shot of an unstable run, oldest first: where they differ is what moves on its own (`animated`). */
  const takes = [];
  for (let tries = 1; ; tries += 1) {
    if (tries > 1 && before) await before();
    const image = await shoot();
    if (previous && Buffer.compare(previous, image) === 0) return { image, stable: true, tries };
    previous = image;
    takes.push(image);
    await page.waitForTimeout(gap);
    if (tries >= STABLE_TRIES) return { image, stable: false, tries, takes };
  }
}

/* ------------------------------------------------------------------ 4. a forbid hit names its remedy */

/** What to do when text the canvas forbids is on a frame. Printed once, under the failures it explains. */
export function forbidRemedy({ appUrl, storageState, hits }) {
  const file = storageState ?? "design-canvas/auth-state.json";
  return [
    `${hits} frame(s) show text this canvas forbids: an overlay from the app is covering the picture. The remedy, in order:`,
    `  1. Dismiss it one time in the sign-in window, which saves the session again as it closes: ${signInCommand({ file, url: appUrl, keep: true })}`,
    `  2. Or declare the dismissal in design-canvas/dismiss.json, which the capture and the oracle both read:`,
    `       { "*": [ { "localStorage": { "<the app's dismissal key>": "1" } }, { "click": "<the button's exact name>" } ] }`,
    `  3. Keep the overlay's text in this canvas's \`forbid\` list either way: it is what catches the next campaign the app ships.`,
  ].join("\n");
}
