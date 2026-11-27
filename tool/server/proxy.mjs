/**
 * design-canvas: the app, passed through the canvas server, so a frame's Open lands in its state with nothing added to the app.
 *
 * Every address that is not the canvas's own (`/design-canvas...`, `/_canvas/...`, `/api/design-canvas/...`) is sent on to the
 * project's `appUrl` and its answer sent back, so the app runs on the canvas server's own address. When the address carries
 * `design-canvas-open=<canvas>~<frame>` (what every frame's Open button links to, `openHref` in core/types.ts), the page that
 * comes back gets one script at the top of its head: the frame's steps, its data rules and the storage the capture's browser
 * starts with, replayed by `open-replay.js`. The person lands where the picture was taken.
 *
 * What it plants is what the capture plants: the saved session (settings `storageState`) for the app's host, its cookies sent on
 * with the opened page's request and set in the browser, its localStorage planted by the replay, and the dismissal seeds
 * (`dismiss.json`). It answers on this machine's own names only, as every canvas address does.
 *
 * What it holds is what the capture holds: while a frame's presses replay, no save leaves the page (the capture's own verdicts,
 * `PAGE_VERDICTS` in network.mjs, run in the replay), and a save the page cannot see itself (a worker's, a frame's, a form the
 * browser posts) is answered here instead of reaching the app, by the mark a fresh Open sets for its replay (`markReplay`,
 * `heldSave`). The replay clears the mark when it hands the page over; from then on the page is the app, and its saves are real.
 * The page runs on the canvas server's address, not the app's, so the storage the app keeps on its own address is never the
 * replay's to read or change.
 *
 * A page that films gets the capture's camera. When settings name `cameraFeed`, every page passed through (an opened frame's, and
 * any page reached from it) gets the replay with that clip as its camera, so Open lands on the picture's screen in a browser
 * with no camera or a denied prompt, as the capture's fake camera gave it one.
 *
 * And what the frame itself says about the browser, read as the capture reads it (runtime-bundle.mjs): its localStorage and
 * sessionStorage, its clock, and for a phone or tablet frame taken by touch, that device's answers to the pointer and hover
 * questions and its user agent. The canvas runtime (tool/runtime/canvas-runtime.js) goes in right after the replay when the
 * page needs what only it does: the frame's clock, a named state of `states.js`, a DOM option, the host bridge.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { randomBytes } from "node:crypto";
import { readFileSync, realpathSync, statSync } from "node:fs";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { isGraphqlUrl, PAGE_VERDICTS, writeVerdict } from "../network.mjs";
import { adapterFor } from "../platforms/index.mjs";
import { bundleRuntime, frameClock, frameStorage, runtimeParts, runtimeScript, touchContext, touchOf } from "../runtime-bundle.mjs";
import { addressParams, optionOf, STATE_PARAM } from "../runtime/canvas-runtime.js";
import { parseDismissals, seedAreas } from "../browser-guards.mjs";
import { CLICK_ROLES, FIELD_ROLES, SURFACE_TEXT } from "../steps.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPLAY = readFileSync(path.join(HERE, "open-replay.js"), "utf8");
/* The claim reader every tool shares (`SURFACE_TEXT` in steps.mjs), given to the replay so its fleeting hold reads claims the
   same way: words and a selector seen on top. */
const SURFACE = `window.__designCanvasSurface=(${String(SURFACE_TEXT)});`.replace(/<\//g, "<\\/") +
  /* And the roles the capture's steps look for when a step names none, so the replay looks for the same ones. */
  `window.__designCanvasRoles=${JSON.stringify({ click: CLICK_ROLES, field: FIELD_ROLES })};` +
  /* And the capture's save verdicts, so the replay holds what the capture's guard aborts. */
  `window.__designCanvasVerdicts=${PAGE_VERDICTS};`.replace(/<\//g, "<\\/");

/** The query parameter a frame's Open adds: `<canvas>~<frame id>`. */
export const OPEN_PARAM = "design-canvas-open";

/** The frame a page load continues: named by the address, else by the half-minute cookie its Open set. `{ value, fresh }`. */
export function openedBy(request) {
  const url = new URL(request.url);
  if (url.searchParams.has(OPEN_PARAM)) return { value: url.searchParams.get(OPEN_PARAM), fresh: true };
  const navigation = request.headers.get("sec-fetch-mode") === "navigate" || /text\/html/.test(request.headers.get("accept") ?? "");
  const cookie = (request.headers.get("cookie") ?? "").split(/;\s*/).find((one) => one.startsWith(`${OPEN_PARAM}=`));
  return navigation && cookie ? { value: decodeURIComponent(cookie.slice(OPEN_PARAM.length + 1)), fresh: false } : null;
}

/**
 * The canvas's own addresses, which never go to the app. An exploration's option page (`/design-canvas/explore/<slug>/<question>/
 * <option>`) is the app's, served by its dev server, so it goes on to the app like any page. A canvas named "explore" keeps its
 * own addresses: its page, and its share page (`/design-canvas/explore/share/...`) when `canvases` holds it.
 */
export const canvasOwn = (pathname, { canvases } = {}) => {
  const option = /^\/design-canvas\/explore\/([^/]+)\/[^/]+\/[^/]+/.exec(pathname);
  if (option && !(canvases?.explore && option[1] === "share")) return false;
  return pathname === "/design-canvas" || pathname.startsWith("/design-canvas/") || pathname.startsWith("/_canvas/") || pathname.startsWith("/api/design-canvas/");
};

/** Headers that describe one hop, not the message: never passed on. */
const HOP = new Set(["connection", "keep-alive", "transfer-encoding", "upgrade", "proxy-connection", "te", "trailer", "host", "content-length", "accept-encoding"]);

const readJson = (file) => {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
};

/** The saved session the capture's browser loads (settings `storageState`, relative to the project), or null. */
const savedSession = (canvasDir, settings) =>
  typeof settings.storageState === "string" ? readJson(path.resolve(path.dirname(canvasDir), settings.storageState)) : null;

/**
 * Whether a request is a page load the reviewer started from the canvas: a GET navigation whose browser says it came from no
 * page, the same origin or the same site (another local port). Only such a load may carry the saved session, so a page on
 * another site cannot make the browser send requests through this server that the app reads as signed in.
 */
export function startedHere(request) {
  if (request.method !== "GET") return false;
  if (request.headers.get("sec-fetch-mode") !== "navigate") return false;
  return ["none", "same-origin", "same-site"].includes(request.headers.get("sec-fetch-site") ?? "");
}

/**
 * The saved session's cookies the capture's browser sends to the app at `pathname`: those whose domain is the app's host (or a
 * parent of it), whose path holds `pathname`, and which have not expired. A fresh Open sends them on to the app and sets them in
 * the browser, so a server that reads a session cookie lets the page in, as it let the capture in.
 */
export function sessionCookies({ canvasDir, settings, appUrl, pathname = "/" }) {
  const host = new URL(appUrl).hostname;
  const now = Date.now() / 1000;
  const cookies = savedSession(canvasDir, settings)?.cookies;
  return (Array.isArray(cookies) ? cookies : []).filter((one) => {
    if (typeof one?.name !== "string" || typeof one.value !== "string" || typeof one.domain !== "string") return false;
    const domain = one.domain.replace(/^\./, "");
    const at = typeof one.path === "string" && one.path ? one.path : "/";
    const within = pathname === at || pathname.startsWith(at.endsWith("/") ? at : `${at}/`);
    return (host === domain || host.endsWith(`.${domain}`)) && within && !(one.expires > 0 && one.expires < now);
  });
}

/** One saved cookie as the browser is told to keep it: on the canvas server's own host, which is the app's host name. */
const setCookie = (one) =>
  [
    `${one.name}=${one.value}`,
    `Path=${one.path || "/"}`,
    one.expires > 0 ? `Expires=${new Date(one.expires * 1000).toUTCString()}` : null,
    one.httpOnly ? "HttpOnly" : null,
    one.secure ? "Secure" : null,
    one.sameSite ? `SameSite=${one.sameSite}` : null,
  ]
    .filter(Boolean)
    .join("; ");

/**
 * The localStorage the capture's browser starts with on the app's host: the saved session's, the frame's own over it (`local`,
 * `frameStorage`), then the dismissal seeds, which the capture plants at the start of every document. Their sessionStorage seeds
 * go over the frame's own `session` the same way (`openData`).
 */
function storageFor(canvasDir, settings, appUrl, slug, local = {}) {
  const out = {};
  const host = new URL(appUrl).hostname;
  const state = savedSession(canvasDir, settings);
  for (const one of Array.isArray(state?.origins) ? state.origins : []) {
    let sameHost = false;
    try {
      sameHost = new URL(one.origin).hostname === host;
    } catch {
      sameHost = false;
    }
    if (sameHost) for (const item of one.localStorage ?? []) if (typeof item?.name === "string") out[item.name] = String(item.value ?? "");
  }
  Object.assign(out, local);
  Object.assign(out, dismissSeeds(canvasDir, slug).localStorage);
  return out;
}

/** The dismissal seeds of `dismiss.json` for a canvas, by storage (`parseDismissals`); a file that cannot be read plants none. */
function dismissSeeds(canvasDir, slug) {
  const dismiss = readJson(path.join(canvasDir, "dismiss.json"));
  return seedAreas(dismiss ? parseDismissals(dismiss, slug).seeds : {});
}

/**
 * A declaration's rule as the replay reads it: `{ kind, op, data, errors, message }`. The canvas-wide `writes` is not one: Open's
 * replay holds saves on every canvas, a sandbox that lets its capture save included.
 */
const KINDS = ["hold", "fail", "answer"];
const ruleOf = (rule) => {
  const kind = KINDS.find((one) => typeof rule?.[one] === "string");
  return kind ? { kind, op: rule[kind], data: rule.data, errors: rule.errors, message: rule.message } : null;
};

/* ------------------------------------------------------------------ the replay's mark */

/** The cookie a fresh Open marks the browser with while its frame's presses replay; the replay clears it when it hands over. */
export const REPLAY_MARK = "design-canvas-replay";
/** Every mark this server gave, to the time it lapses: a replay that never hands over (its tab closed) holds nothing after it. */
const MARKS = new Map();

/** The `Set-Cookie` that marks one replay of `steps` presses: long enough for them, ten minutes at most. */
export function markReplay(steps) {
  const now = Date.now();
  for (const [token, until] of MARKS) if (until <= now) MARKS.delete(token);
  const seconds = Math.min(600, 60 + 20 * Math.max(1, steps));
  const token = randomBytes(16).toString("hex");
  MARKS.set(token, now + seconds * 1000);
  return `${REPLAY_MARK}=${token}; Path=/; Max-Age=${seconds}; SameSite=Lax`;
}

/** Whether a request carries a mark this server gave and that has not lapsed. */
const marked = (request) => {
  const now = Date.now();
  return (request.headers.get("cookie") ?? "")
    .split(/;\s*/)
    .filter((one) => one.startsWith(`${REPLAY_MARK}=`))
    .some((one) => (MARKS.get(one.slice(REPLAY_MARK.length + 1)) ?? 0) > now);
};

/**
 * A save sent while a frame's presses replay, answered here so it never reaches the app: a request that carries the replay's mark
 * and that the capture's guard would abort (`writeVerdict`, with the settings' `allowWrites` as `allowed`). It covers what the
 * page's own hold cannot see, a worker's request, a frame's, a form the browser posts. A 503 whose body says so, or null.
 */
export async function heldSave(request, { appUrl, allowed = [] }) {
  if (!marked(request)) return null;
  const url = new URL(request.url);
  const target = new URL(appUrl);
  target.pathname = url.pathname;
  target.search = url.search;
  const method = request.method.toUpperCase();
  let body = null;
  if (!["GET", "HEAD"].includes(method) && isGraphqlUrl(target)) body = await request.clone().text().catch(() => null);
  let verdict;
  try {
    verdict = writeVerdict({ method: () => method, url: () => target.href, postData: () => body }, { allowed });
  } catch {
    verdict = { write: true, label: `${method} (unreadable request)` };
  }
  if (!verdict.write) return null;
  console.log(`held a save while a frame replayed: ${verdict.label}`);
  return Response.json({ error: `The canvas held this save while the frame replayed (${verdict.label})` }, { status: 503, headers: { "cache-control": "no-store" } });
}

/** The frame a `<canvas>~<frame>` value names, with the canvas it is in, or null. */
export function frameFor(canvases, value) {
  const at = String(value ?? "").indexOf("~");
  if (at <= 0) return null;
  const slug = value.slice(0, at);
  const id = value.slice(at + 1);
  const declaration = canvases?.[slug];
  if (!declaration) return null;
  /* Each screen with the app it is taken from (its own `app`, else its flow's; none for the project's own app). */
  const screens = [
    ...(declaration.flows ?? []).flatMap((flow) => (flow.screens ?? []).map((screen) => ({ screen, app: screen.app ?? flow.app ?? null }))),
    ...(declaration.explorations ?? []).flatMap((one) => (one.screens ?? []).map((screen) => ({ screen, app: screen.app ?? null }))),
  ];
  const found = screens.find((one) => one.screen.id === id);
  return found ? { slug, declaration, screen: found.screen, app: found.app } : null;
}

/** Where the canvas server serves the project's camera clip, for the replay's camera stand-in. */
export const CAMERA_FEED_PATH = "/api/design-canvas/camera-feed";

/**
 * The project's camera clip (settings `cameraFeed`, relative to the project): the file, when its real path (links followed) is a
 * `.mjpeg` or `.y4m` inside the project, else null. A project that names one has pages that film, and every page the canvas
 * server passes through gets it.
 */
export function cameraFeedFile(canvasDir, settings) {
  return cameraFeedProblem(canvasDir, settings) === null ? realFeed(canvasDir, settings.cameraFeed) : null;
}

const realFeed = (canvasDir, feed) => {
  try {
    return realpathSync(path.resolve(path.dirname(canvasDir), feed));
  } catch {
    return null;
  }
};

/** How to make the clip, said wherever a filming page has none. */
export const CAMERA_FEED_REMEDY =
  'make a clip from one of the product\'s own photos inside the project and name it in design-canvas/settings.json as "cameraFeed": ' +
  'ffmpeg -loop 1 -i <photo> -t 2 -r 10 -vf "scale=-2:720,pad=1280:720:(ow-iw)/2:0:color=white,format=yuvj420p" design-canvas/camera-feed.mjpeg';

/** Why the named clip cannot be played, or null when it can (or none is named: `cameraFeed` absent is no problem). */
export function cameraFeedProblem(canvasDir, settings) {
  const feed = settings?.cameraFeed;
  if (feed === undefined || feed === null) return null;
  if (typeof feed !== "string" || !/\.(mjpeg|y4m)$/i.test(feed)) return `"cameraFeed" must name a .mjpeg or .y4m file`;
  let root;
  try {
    root = realpathSync(path.dirname(canvasDir));
  } catch {
    return "the project folder cannot be read";
  }
  const file = realFeed(canvasDir, feed);
  if (!file) return `"cameraFeed" names ${feed}, which does not exist`;
  if (!file.startsWith(`${root}${path.sep}`)) return `"cameraFeed" names ${feed}, which is not inside the project`;
  if (!/\.(mjpeg|y4m)$/i.test(file)) return `"cameraFeed" names ${feed}, which leads to a file that is not a .mjpeg or .y4m`;
  try {
    if (!statSync(file).isFile()) return `"cameraFeed" names ${feed}, which is not a file`;
  } catch {
    return `"cameraFeed" names ${feed}, which cannot be read`;
  }
  return null;
}

/** The replay's camera, `{ url }`, when the project names a clip; else nothing. */
export const cameraOf = (canvasDir, settings) => (cameraFeedFile(canvasDir, settings) ? { camera: { url: CAMERA_FEED_PATH } } : {});

/**
 * The hosts an opened page may read data from, for the replay's refusal of the rest (as the capture's browser refuses it,
 * `readVerdict` in network.mjs): `own`, the hosts of the app and of the other apps in `apps`, and `allowed`, the settings'
 * `allowReads`. The page's own host and this machine always pass.
 */
export function readsOf(settings, appUrl) {
  const hostOf = (address) => {
    try {
      return new URL(address).hostname.toLowerCase();
    } catch {
      return null;
    }
  };
  const own = [appUrl, settings?.appUrl, ...Object.values(settings?.apps ?? {})].filter((one) => typeof one === "string").map(hostOf).filter(Boolean);
  const allowed = (Array.isArray(settings?.allowReads) ? settings.allowReads : []).map((one) => String(one).toLowerCase());
  return { own: [...new Set(own)], allowed };
}

/**
 * What the replay is given for one frame: its steps, the canvas's and its own data rules (its own win), the storage, the camera,
 * the hosts its pages may read data from (`readsOf`), and what its hold on saves lets through: the settings' `allowWrites`, and
 * nothing else on any canvas.
 */
export function openData({ canvasDir, settings, appUrl, frame }) {
  const rules = new Map();
  for (const rule of [...(frame.declaration.network ?? []), ...(frame.screen.network ?? [])].map(ruleOf).filter(Boolean)) rules.set(rule.op, rule);
  /* An `opens` link lands in its state: its Open never presses steps. A pinned frame is taken as the capture takes it, its pin
     first (the address carries it) and then its presses, so its Open replays them on the pinned page. A fleeting frame's moment
     is held once its claims and its selector show, so the replay is given them. */
  const steps = frame.screen.opens ? [] : frame.screen.steps ?? [];
  const selector = typeof frame.screen.expectSelector === "string" && frame.screen.expectSelector ? { expectSelector: frame.screen.expectSelector } : {};
  const fleeting =
    frame.screen.fleeting === true && steps.length > 0
      ? { fleeting: true, expect: [].concat(frame.screen.expect ?? []).map(String), ...selector, ...(frame.screen.fullPage === true ? { fullPage: true } : {}) }
      : {};
  const own = browserOf({ canvasDir, settings, screen: frame.screen });
  const session = { ...(own.page.session ?? {}), ...dismissSeeds(canvasDir, frame.slug).sessionStorage };
  if (Object.keys(session).length > 0) own.page.session = session;
  return {
    steps,
    network: [...rules.values()],
    storage: storageFor(canvasDir, settings, appUrl, frame.slug, own.local),
    ...own.page,
    ...cameraOf(canvasDir, settings),
    ...fleeting,
    reads: readsOf(settings, appUrl),
    allowWrites: (Array.isArray(settings?.allowWrites) ? settings.allowWrites : []).map(String),
    [RUNTIME_OF]: { root: path.dirname(canvasDir), canvasDir, settings, slug: frame.slug },
  };
}

/**
 * Where the canvas runtime is looked up for an opened page (`runtimeFor`): a symbol, so it goes along when the data is copied with
 * a spread and is never written into the page.
 */
export const RUNTIME_OF = Symbol("design-canvas runtime");

/**
 * What one frame says about the browser, as the capture reads it (runtime-bundle.mjs): `local`, its own localStorage, merged into
 * the replay's `storage`; and for the page, `session` (its sessionStorage), `clock` (the ISO time its Date starts at), and
 * `touch` (`{ device, userAgent }`) when its device is taken by touch. A storage file that cannot be read plants nothing and says
 * why in the page's console (`storageProblem`); the capture refuses such a frame before it opens a browser.
 */
function browserOf({ canvasDir, settings, screen }) {
  const page = {};
  let storage = null;
  try {
    storage = frameStorage(screen, settings, path.dirname(canvasDir));
  } catch (error) {
    page.storageProblem = String(error?.message ?? error);
  }
  if (storage && Object.keys(storage.session).length > 0) page.session = storage.session;
  const clock = frameClock(screen, settings);
  if (clock !== null) page.clock = String(clock);
  const device = touchOf(screen, settings);
  if (device) page.touch = { device, userAgent: touchContext(device).userAgent };
  return { local: storage?.local ?? {}, page };
}

/* One bundle per project and canvas, rebuilt when a file in it changes, so each opened page does not wait for esbuild. */
const BUNDLES = new Map();
const changedSince = (files) => files.some(({ file, at }) => {
  try {
    return statSync(file).mtimeMs !== at;
  } catch {
    return true;
  }
});

/**
 * The canvas runtime for an opened page at `href`, as the script that runs it (`{ script }`), `{ problem }` when it could not be
 * bundled, or null when the page needs none: the runtime goes in only for what it alone does on Open, which is the frame's clock,
 * the address's named state (on a stack that pins through the runtime), the address's DOM option, and the host bridge. A Next
 * project with no clock gets none, so its pages are passed through as before.
 */
export async function runtimeFor(replay, href) {
  const where = replay?.[RUNTIME_OF];
  if (!where) return null;
  let adapter = null;
  try {
    adapter = await adapterFor(where.root, { settings: where.settings });
  } catch {
    adapter = null;
  }
  /* A map that cannot be read gives the page no option, never a broken page: the clock and the named states still apply. */
  let parts;
  try {
    parts = runtimeParts({ root: where.root, canvasDir: where.canvasDir, slug: where.slug, adapter });
  } catch {
    parts = runtimeParts({ root: where.root, canvasDir: where.canvasDir, slug: where.slug, adapter: adapter && { ...adapter, stack: { ...adapter.stack, slot: null } } });
  }
  const asked = optionOf(href);
  const needed =
    Boolean(replay.clock) ||
    Boolean(parts.hostBridge) ||
    Boolean(parts.states && addressParams(href).get(STATE_PARAM)) ||
    Boolean(asked && parts.options.some((one) => one.name === asked.name));
  if (!needed) return null;
  const key = JSON.stringify([where.canvasDir, where.slug, parts]);
  let bundle = BUNDLES.get(key);
  if (!bundle || changedSince(bundle.files)) {
    try {
      const built = await bundleRuntime(parts);
      const files = [...new Set([...built.inputs, ...[parts.states, parts.hostBridge, ...parts.options.map((one) => one.file)].filter(Boolean)])];
      bundle = { code: built.code, files: files.map((file) => ({ file, at: statSync(file).mtimeMs })) };
      BUNDLES.set(key, bundle);
    } catch (error) {
      return { problem: String(error?.message ?? error).split("\n")[0] };
    }
  }
  /* The replay plants the frame's storage, the fresh Open's clean start included, so the runtime is given only the clock. */
  return { script: runtimeScript(bundle.code, replay.clock ? { clock: replay.clock } : {}) };
}

/** A script's text that no `</script` inside it can end early: a string, a template or a pattern reads `<\/` as `</`. */
const inScript = (code) => code.replace(/<\/(script)/gi, "<\\/$1");

/**
 * The replay, as the first thing in the page's head, and the canvas runtime right after it when the page needs it (`runtime`, the
 * script `runtimeFor` made). `</` never appears inside the replay's data, and no `</script` inside the runtime, so neither can be
 * closed early.
 */
export function withReplay(html, data, runtime = null) {
  const tag =
    `<script>window.__designCanvasOpen=${JSON.stringify(data).replace(/</g, "\\u003c")};${SURFACE}</script><script>${REPLAY}</script>` +
    (runtime ? `<script>${inScript(runtime)}</script>` : "");
  const head = /<head[^>]*>/i.exec(html);
  return head ? `${html.slice(0, head.index + head[0].length)}${tag}${html.slice(head.index + head[0].length)}` : `${tag}${html}`;
}

/** Marks the answer `passThrough` gives when the app itself did not answer, so an Open in progress can say so in plain words. */
export const APP_DOWN = Symbol("design-canvas app down");

/**
 * Send one request on to the app and its answer back. `request` is a WHATWG Request on the canvas server's address; `replay` is
 * the replay's data when this is the page a frame's Open asked for, else null. A redirect to the app's own address comes back as
 * one to the same path here, so the app stays on this address. `cookies` are the saved session's (`sessionCookies`) on a fresh
 * Open: they replace the browser's own of those names on the request, and the answer sets them in the browser before any the
 * app sets itself. `mark` is the replay's mark (`markReplay`), set with the opened page. `onPhase("prepare")` is called once the
 * app has answered, for an Open's progress page.
 */
export async function passThrough(request, { appUrl, replay, opened = null, cookies = [], mark = null, onPhase = null }) {
  const url = new URL(request.url);
  /* The canvas runtime a page load may need is bundled while the app answers, not after: the two never wait on each other. */
  const navigation = request.method === "GET" && (request.headers.get("sec-fetch-dest") === "document" || /text\/html/.test(request.headers.get("accept") ?? ""));
  const runtimeEarly = replay?.[RUNTIME_OF] && navigation ? runtimeFor(replay, url.href) : null;
  runtimeEarly?.catch(() => {});
  /* Path and query set on the app's own address: a path that starts with two slashes is a path here, never another host. */
  const target = new URL(appUrl);
  target.pathname = url.pathname;
  target.search = url.search;
  target.searchParams.delete(OPEN_PARAM);
  const headers = new Headers();
  for (const [key, value] of request.headers) if (!HOP.has(key.toLowerCase())) headers.set(key, value);
  if (cookies.length > 0) {
    const saved = new Set(cookies.map((one) => one.name));
    const own = (headers.get("cookie") ?? "").split(/;\s*/).filter((one) => one && !saved.has(one.split("=")[0]));
    headers.set("cookie", [...own, ...cookies.map((one) => `${one.name}=${one.value}`)].join("; "));
  }
  const hasBody = !["GET", "HEAD"].includes(request.method);
  let answer;
  try {
    answer = await fetch(target, { method: request.method, headers, body: hasBody ? request.body : undefined, duplex: hasBody ? "half" : undefined, redirect: "manual" });
  } catch (error) {
    const down = new Response(`The app at ${appUrl} did not answer (${String(error?.cause?.code ?? error?.message ?? error)}): start it, then open the frame again`, {
      status: 502,
      headers: { "content-type": "text/plain; charset=utf-8" },
    });
    down[APP_DOWN] = true;
    return down;
  }
  onPhase?.("prepare");
  const out = new Headers();
  for (const one of cookies) out.append("set-cookie", setCookie(one));
  /* The body arrives decoded, so its encoding and length no longer describe it. */
  for (const [key, value] of answer.headers) if (!HOP.has(key.toLowerCase()) && key.toLowerCase() !== "content-encoding") out.append(key, value);
  const location = answer.headers.get("location");
  if (location) {
    try {
      const moved = new URL(location, target);
      if (moved.origin === new URL(appUrl).origin) out.set("location", `${moved.pathname}${moved.search}${moved.hash}`);
    } catch {
      /* A location that does not parse goes back as it came. */
    }
  }
  if (replay && /text\/html/i.test(answer.headers.get("content-type") ?? "")) {
    out.set("cache-control", "no-store");
    /* The frame stays opened for half a minute: a page its data sends elsewhere (a failed read that redirects) keeps the
       frame's data rules there too, as the capture's browser kept them, without pressing its steps again. */
    if (opened) out.append("set-cookie", `${OPEN_PARAM}=${encodeURIComponent(opened)}; Path=/; Max-Age=30; SameSite=Lax`);
    if (mark) out.append("set-cookie", mark);
    const runtime = await (runtimeEarly ?? runtimeFor(replay, url.href));
    const data = runtime?.problem ? { ...replay, runtimeProblem: runtime.problem } : replay;
    return new Response(withReplay(await answer.text(), data, runtime?.script ?? null), { status: answer.status, headers: out });
  }
  return new Response(answer.body, { status: answer.status, headers: out });
}

/**
 * A websocket, passed through: a dev server's live reload (and an app's own sockets) open one on the page's address, which is
 * this server's now. The upgrade request is written to the app as it came, and the two connections are joined.
 */
export function passUpgrade(req, socket, head, appUrl) {
  const app = new URL(appUrl);
  const upstream = net.connect(Number(app.port || (app.protocol === "https:" ? 443 : 80)), app.hostname, () => {
    const lines = [`${req.method} ${req.url} HTTP/${req.httpVersion}`];
    for (let at = 0; at < req.rawHeaders.length; at += 2) {
      const name = req.rawHeaders[at];
      lines.push(`${name}: ${name.toLowerCase() === "host" ? app.host : name.toLowerCase() === "origin" ? app.origin : req.rawHeaders[at + 1]}`);
    }
    upstream.write(`${lines.join("\r\n")}\r\n\r\n`);
    if (head?.length) upstream.write(head);
    upstream.pipe(socket);
    socket.pipe(upstream);
  });
  const end = () => {
    upstream.destroy();
    socket.destroy();
  };
  upstream.on("error", end);
  socket.on("error", end);
}
