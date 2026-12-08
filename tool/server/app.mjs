/**
 * The canvas's own server, as a function: the prebuilt viewer (tool/app/dist/), the page that carries the declaration, and the
 * comments and shots API, all rooted at one project's `design-canvas/` folder. No framework: node's http and the core's route
 * handlers (dist/api.mjs, bundled from the same core files a Next app's route stubs re-export).
 *
 *   GET /                                  → /design-canvas
 *   GET /design-canvas, /design-canvas/<slug>   the viewer's page (the list of canvases, or one canvas)
 *   GET /design-canvas/system/<set>        the specimen page stays in the app: sent on to `appUrl`
 *   GET /design-canvas/<slug>/share/       the canvas's share page as review-build.mjs wrote it, with its comments file and pictures
 *   GET /_canvas/<file>                    a file of dist/
 *   /api/design-canvas/comments            GET POST PATCH DELETE, as in the app
 *   /api/design-canvas/shots               GET, as in the app
 *   GET /api/design-canvas/declaration     `{ stamp, canvases, appUrl, apps, error }`; `?have=<stamp>` answers 204 when unchanged
 *   GET /api/design-canvas/server          which project this server serves, and its version, for a second start to reuse it
 *   GET /api/design-canvas/agent?canvas=<slug>   what the agent is doing on that canvas (`statusFor` in tool/agent-status.mjs)
 *   /api/design-canvas/app-channel         the line to the canvas's part inside a phone app (app-channel.mjs): its WebSocket, a
 *                                          tool's one command and the app's one reply
 *
 * A device canvas (a React Native, iPhone, Android or Flutter project, decided by its platform) opens its frames on the phone:
 * every Open button links to `<route>?design-canvas-open=<canvas>~<frame>`, as on the web, and this server answers it with a page
 * that asks for the opening, and the opening itself (`openOnDevice`): the phone picked or started, the app driver opening the
 * frame's address with its data rules, the frame's steps pressed, the phone's window brought forward. The driver is handed this
 * server's own app channel. A frame with presses is opened as the tools open it, so the app's own save guard holds every save
 * while they replay, as in the capture, and where the app's saves cannot be stopped on the device (`writesGate`) nothing is
 * pressed at all. Once the presses are done the driver releases the guard (`release`, named for the Open's press), so the app
 * on the phone is the person's, its saves real, as a web Open's page is after its hand-over. A frame with no presses opens as
 * the person's at once. A React Native app that is reached by deep
 * links only keeps today's simulator Open (the link driver's `openInSimulator`).
 *
 * Every address is answered only on this machine's own names (or the project's `appUrl` host): the page carries the screen list,
 * which is the review's too.
 *
 * A person's page is served the canvas as its last passed round left it (`tool/passed-state.mjs`): the screen list, the pictures and
 * their records, the Design System and Cleanup tabs, and the review file with what an unfinished round wrote into it held back. A
 * tool's request, and the check's own browser, read the files as they are now. A canvas that never passed is left out, unless it
 * is already finished and photographed, in which case it is recorded as passed once and served from that record.
 *
 * A door per other app (`apps` in settings.json, such as today's app on a port of its own): a port of its own on this machine that
 * passes that app through, as this address passes the project's app, and replays a frame of that app's steps and data rules there,
 * so the Open of a frame taken from it lands in its state. Started with the server and whenever settings name a new one, and
 * listed in the page's data (`apps`: `{ <name>: { url, door } }`).
 */
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { deviceFor, deviceKindOf } from "../device/index.mjs";
import { runDeviceSteps } from "../device-steps.mjs";
import { writesGate } from "../explore-device.mjs";
import { driverNameOf, openDriver } from "../drivers/index.mjs";
import { openInSimulator } from "../drivers/link.mjs";
import { adapterFor } from "../platforms/index.mjs";
import { phoneAppContext, readSettingsSafe } from "../project-settings.mjs";
import { platformOf } from "../stack.mjs";
import { parseSteps } from "../steps.mjs";
import { APP_CHANNEL_PATH, createAppChannel, readChannelToken } from "./app-channel.mjs";
import { watchDeclaration } from "./declaration.mjs";
import { declaredTooLarge, send, toRequest } from "./node-http.mjs";
import { page } from "./page.mjs";
import { linkFor, openPage, simulatorIcon } from "./simulator.mjs";
import { createOpenProgress, OPEN_PROGRESS_PATH, overlayData, progressAsked, withoutPressMark, WORDS as OPEN_WORDS } from "./open-progress.mjs";
import { loginRedirect, SIGN_IN_PATH } from "../browser-guards.mjs";
import { statusFor } from "../agent-status.mjs";
import { passedReader, wantsPassed } from "../passed-state.mjs";
import { APP_DOWN, CAMERA_FEED_PATH, cameraFeedFile, cameraOf, canvasOwn, frameFor, heldSave, markReplay, OPEN_PARAM, openData, openedBy, passThrough, passUpgrade, sessionCookies, startedHere } from "./proxy.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const DIST = path.resolve(HERE, "..", "app", "dist");
/** The project's Design System canvas (`DESIGN_SYSTEM_SLUG` in core/types.ts). */
const DESIGN_SYSTEM_SLUG = "design-system";
const TYPES = { ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".woff2": "font/woff2", ".webp": "image/webp" };

/**
 * This checkout's version: a hash of the server's own code and the bundle. A running server of another version is replaced by
 * the next start, so an updated skill never keeps serving an older canvas.
 */
export function toolVersion() {
  const hash = createHash("sha1");
  for (const dir of [HERE, DIST]) {
    for (const name of readdirSync(dir).sort()) {
      if (name === "inter.woff2") continue;
      hash.update(name).update(readFileSync(path.join(dir, name)));
    }
  }
  hash.update(readFileSync(path.join(HERE, "..", "serve.mjs")));
  return hash.digest("hex").slice(0, 12);
}

/** The project's simulator settings (`simulator` in settings.json), or null for a web app. */
function simulatorOf(canvasDir) {
  const sim = settingsOf(canvasDir).simulator;
  return sim && typeof sim.linkBase === "string" && /^[a-z][a-z\d+.-]*:\/\//i.test(sim.linkBase) ? { linkBase: sim.linkBase.replace(/\/+$/, ""), device: /^[\w-]+$/.test(sim.device ?? "") ? sim.device : "booted" } : null;
}

/** The project's settings, read per request so a changed `appUrl` needs no restart. */
function settingsOf(canvasDir) {
  try {
    return JSON.parse(readFileSync(path.join(canvasDir, "settings.json"), "utf8")) ?? {};
  } catch {
    return {};
  }
}

const appUrlOf = (canvasDir) => {
  const value = settingsOf(canvasDir).appUrl;
  return typeof value === "string" && /^https?:\/\//.test(value) ? value.replace(/\/+$/, "") : null;
};

/** The other apps the settings name (`apps`), by name, each its address. */
const appsOf = (canvasDir) => {
  const value = settingsOf(canvasDir).apps;
  const out = {};
  if (!value || typeof value !== "object" || Array.isArray(value)) return out;
  for (const [name, url] of Object.entries(value))
    if (/^[a-z][a-z0-9-]*$/.test(name) && typeof url === "string" && /^https?:\/\/[^\s/]+/.test(url)) out[name] = url.trim().replace(/\/+$/, "");
  return out;
};

const text = (status, body, headers = {}) => new Response(body, { status, headers: { "content-type": "text/plain; charset=utf-8", ...headers } });

/**
 * Why an Open's answer is no page to show, in a person's words with what to do (`{ why, action }`), or null: the app did not
 * answer (`APP_DOWN`), or it sent the page to its sign-in (`loginRedirect`, as the capture reads a redirect), which the person can
 * still choose to see.
 */
export function openFailure(response, { request, appUrl, settings = {} }) {
  if (response?.[APP_DOWN]) return { why: OPEN_WORDS.appDown, action: "retry" };
  const location = response?.headers?.get("location");
  if (!location || response.status < 300 || response.status >= 400) return null;
  let landed;
  try {
    landed = new URL(location, new URL(new URL(request.url).pathname, appUrl)).href;
  } catch {
    return null;
  }
  if (!loginRedirect(new URL(new URL(request.url).pathname, appUrl).href, landed, settings.loginRoute)) return null;
  return { why: typeof settings.storageState === "string" ? OPEN_WORDS.signedOut : OPEN_WORDS.noSignIn, action: "signin" };
}

/** The platforms whose frames open on a phone or tablet rather than in a browser tab. */
/**
 * Who may get a device frame's Open page, which asks for the opening as it loads: the canvas's own page (`same-origin`), an address
 * typed or opened from a bookmark (`none`), or a tool, which sends no Sec-Fetch-Site. Another site's link, popup or frame says
 * `cross-site` or `same-site` (another port of this machine is the same site) and is refused.
 */
export const openPageAsked = (request) => ["same-origin", "none", ""].includes(request.headers.get("sec-fetch-site") ?? "");
/** The Open page is never drawn inside another page. */
export const OPEN_PAGE_HEADERS = Object.freeze({ "content-security-policy": "frame-ancestors 'none'", "x-frame-options": "DENY" });

const DEVICE_PLATFORMS = new Set(["react-native", "ios", "android", "flutter"]);
/** The query parameter that pins a frame's state (`CANVAS_STATE_PARAM` in core/types.ts). */
const STATE_PARAM = "canvas";

/** The address a frame is reached at: its `opens`, else its route with its pinned state (`openAddress` in core/types.ts). */
export function frameAddress(screen) {
  if (typeof screen?.opens === "string" && screen.opens) return screen.opens;
  if (typeof screen?.route !== "string" || !screen.route) return null;
  if (!screen.state) return screen.route;
  return `${screen.route}${screen.route.includes("?") ? "&" : "?"}${STATE_PARAM}=${encodeURIComponent(screen.state)}`;
}

/** The click steps of design-canvas/dismiss.json for a canvas (`closeWelcome: true`), read without stopping the server. */
function dismissClicks(canvasDir, slug) {
  try {
    const raw = JSON.parse(readFileSync(path.join(canvasDir, "dismiss.json"), "utf8"));
    const lists = Array.isArray(raw) ? [raw] : [raw?.["*"], raw?.[slug]];
    const clicks = lists
      .flatMap((list) => (Array.isArray(list) ? list : []))
      .filter((step) => step && typeof step.click === "string" && step.click.trim())
      .map((step) => ({ click: step.click, within: typeof step.within === "string" ? step.within : null }));
    return { seeds: {}, clicks, file: null };
  } catch {
    return { seeds: {}, clicks: [], file: null };
  }
}


const SHARE_TYPES = { ".html": "text/html; charset=utf-8", ".json": "application/json; charset=utf-8", ".webp": "image/webp" };

/**
 * One file of a built share page (`design-canvas/review/<slug>/`), so the page can be opened in a browser beside its canvas before
 * it is published: the page, its comments file and its pictures, each by a plain name, and nothing else in that folder (its
 * snapshots and the publish call stay on disk). The page loads its files by relative address, so its own address ends in a slash.
 */
function sharedFile(canvasDir, slug, rest) {
  if (!rest) return new Response(null, { status: 302, headers: { location: `/design-canvas/${slug}/share/` } });
  const name = rest === "/" ? "index.html" : rest.slice(1);
  if (!(name === "index.html" || name === "review.json" || /^shots\/[A-Za-z0-9][A-Za-z0-9_.-]*\.webp$/.test(name))) return text(404, "Not found");
  const file = path.join(canvasDir, "review", slug, ...name.split("/"));
  if (!existsSync(file)) return text(404, `No share page is built for "${slug}": build it with review-build.mjs`);
  return new Response(readFileSync(file), { headers: { "content-type": SHARE_TYPES[path.extname(name)], "cache-control": "no-store" } });
}

/**
 * Builds the request handler for one project. `projectRoot` holds `design-canvas/`. Resolves once the declaration's first load
 * has finished.
 */
export async function canvasApp({ projectRoot, onDeclaration = () => {}, deviceTools = {} }) {
  const canvasDir = path.join(projectRoot, "design-canvas");
  /* The device layer, the app drivers, today's simulator Open and the steps' clock; a test passes stand-ins. */
  const tools = { deviceFor, openDriver, openInSimulator, simulatorIcon, ...deviceTools };
  /* A React Native app's hello carries the run's token from the port file serve.mjs writes; a project with none requires none. */
  const channel = createAppChannel({ log: (line) => console.log(line), token: () => readChannelToken(projectRoot) });

  /* The project's platform, read again only when its settings change or a little time has passed (the page asks every two
     seconds, and detection reads the project's files). */
  let platformMemo = { key: null, at: 0, platform: null };
  const platformNow = (settings) => {
    const key = JSON.stringify(settings);
    if (platformMemo.key !== key || Date.now() - platformMemo.at > 10_000) {
      let platform = null;
      try {
        platform = platformOf(projectRoot, { settings })?.platform ?? null;
      } catch {
        platform = null;
      }
      platformMemo = { key, at: Date.now(), platform };
    }
    return platformMemo.platform;
  };
  /**
   * The device canvas this project is, `{ platform, settings }`, or null for a web canvas. Decided by the platform: a native one
   * opens on the device whether or not an `appUrl` is also set. A project no platform is detected for (or a web one) whose settings
   * give the simulator a deep link base and no app address keeps today's React Native Open.
   */
  const deviceCanvasOf = () => {
    const settings = settingsOf(canvasDir);
    const platform = platformNow(settings);
    if (DEVICE_PLATFORMS.has(platform)) return { platform, settings };
    if (!appUrlOf(canvasDir) && simulatorOf(canvasDir)) return { platform: "react-native", settings };
    return null;
  };
  const api = await import(pathToFileURL(path.join(DIST, "api.mjs")).href);
  const declaration = await watchDeclaration(canvasDir, { onChange: onDeclaration });
  const routeOptions = { canvasDir: () => canvasDir, hidden: () => false };
  const passed = passedReader(canvasDir);
  /* A canvas already finished on disk with no passed round yet is adopted as the server starts, before any page asks. */
  passed.adopt(declaration.current().canvases);
  /* A request from an empty view is checked against the canvases as the page draws them, the Design System's included. */
  const comments = api.commentsRoute({ ...routeOptions, canvases: () => withSystem(true, true).canvases, shown: passed.pictured });
  /* The project's Design System is a canvas of its own, one per project, listed first from the start: before it is photographed
     it opens on what it is and how to ask for it. Never a declaration's to write, and a project's own canvas of that name keeps it.
     The pictures' route counts it only once it is photographed, so a project with one canvas still has one canvas to answer for;
     a request that names it is answered even before then ("none yet"), so its page shows what it is instead of waiting. */
  const systemManifest = path.join(canvasDir, "shots", "_system", "manifest.json");
  /* The screen list a person's page is served: each canvas that passed as it passed, under a stamp of its own. A canvas with no
     passed round is adopted first when its files are finished work (`adopt` in passed-state.mjs), and is otherwise left out. */
  let passedMemo = { key: null, state: null };
  const passedList = (state) => {
    passed.adopt(state.canvases);
    const key = `${state.stamp}|${Object.keys(state.canvases ?? {}).map((slug) => passed.state(slug)?.at ?? "").join(",")}`;
    if (passedMemo.key !== key) {
      const canvases = passed.canvases(state.canvases);
      const same = JSON.stringify(canvases) === JSON.stringify(state.canvases ?? {});
      const stamp = same ? state.stamp : `${createHash("sha1").update(JSON.stringify(canvases)).digest("hex").slice(0, 16)}${state.error ? `!${state.stamp.split("!")[1] ?? ""}` : ""}`;
      passedMemo = { key, state: { ...state, stamp, canvases } };
    }
    return passedMemo.state;
  };
  const withSystem = (always, asPassed = false) => {
    const state = asPassed ? passedList(declaration.current()) : declaration.current();
    const pictured = asPassed && passed.state(DESIGN_SYSTEM_SLUG) ? existsSync(passed.resolve(systemManifest)) : existsSync(systemManifest);
    if (state.canvases?.[DESIGN_SYSTEM_SLUG] || (!always && !pictured)) return state;
    const system = { title: "Design System", note: "The shared parts of the product, grouped by what they do", viewport: { w: 1440, h: 900 }, flows: [], system: true };
    return { ...state, stamp: `${state.stamp}:system`, canvases: { [DESIGN_SYSTEM_SLUG]: system, ...state.canvases } };
  };
  const current = (asPassed = false) => withSystem(true, asPassed);
  const shots = api.shotsRoute(() => withSystem(false).canvases, routeOptions);
  const systemShots = api.shotsRoute(() => withSystem(true).canvases, routeOptions);
  const passedShots = api.shotsRoute(() => withSystem(false, true).canvases, { ...routeOptions, at: passed.resolve, review: passed.comments });
  const passedSystemShots = api.shotsRoute(() => withSystem(true, true).canvases, { ...routeOptions, at: passed.resolve });
  /** A comments answer that carries the review file, as a person's page is served it (`heldComments` in passed-state.mjs). */
  const heldAnswer = async (request, response) => {
    const slug = new URL(request.url).searchParams.get("canvas") ?? "";
    if (!wantsPassed(request) || !passed.state(slug) || !(response.headers.get("content-type") ?? "").includes("application/json")) return response;
    const body = await response.clone().json().catch(() => null);
    if (!body || !Array.isArray(body.comments)) return response;
    const headers = new Headers(response.headers);
    headers.delete("content-length");
    return new Response(JSON.stringify(passed.comments(slug, body)), { status: response.status, headers });
  };
  const version = toolVersion();

  /**
   * The loopback guard on every request, the way the API answers a read: this server only listens on the machine's own
   * addresses, so a request naming another host can only come through a rebound name from a web page.
   */
  const hostOfApp = () => {
    try {
      return new URL(appUrlOf(canvasDir) ?? "").hostname;
    } catch {
      return null;
    }
  };
  const refusedRead = (request) => {
    const why = api.refusal(request, { write: false, configured: hostOfApp() });
    return why ? Response.json({ error: why }, { status: 403 }) : null;
  };

  /* The doors to the other apps, by name: `{ url, port, close }` once listening. Only a server that listens opens them
     (`openDoors`), so a test's handler never takes a port. */
  const doors = new Map();
  /* The web Opens in progress: each press answered at once with the progress page (open-progress.mjs). */
  const progress = createOpenProgress();
  let doorsOn = false;
  /** Every app the settings name has a door, and none outlives its app's entry (or a changed address). */
  const syncDoors = () => {
    if (!doorsOn) return;
    const apps = appsOf(canvasDir);
    for (const [name, door] of doors)
      if (door.url !== apps[name]) {
        doors.delete(name);
        door.closing?.then((close) => close?.());
      }
    for (const [name, url] of Object.entries(apps)) {
      if (doors.has(name)) continue;
      const door = { url, port: null, closing: null };
      doors.set(name, door);
      door.closing = listenAnyPort((req, res) => handleWith(req, res, (request) => doorAnswer(request, name)), (req, socket, head) => doorUpgrade(req, socket, head, name))
        .then(({ port, close }) => {
          door.port = port;
          console.log(`door to the ${name} app (${url}) on port ${port}`);
          return close;
        })
        .catch((error) => {
          console.error(`the door to the ${name} app could not open: ${String(error?.message ?? error)}`);
          doors.delete(name);
          return null;
        });
    }
  };
  /** The page's view of the other apps: each one's address and its door on this machine, on the app's own host name. */
  const appsNow = () => {
    syncDoors();
    const out = {};
    for (const [name, url] of Object.entries(appsOf(canvasDir))) {
      const door = doors.get(name);
      let host = "localhost";
      try {
        host = new URL(url).hostname;
      } catch {
        /* The address was checked when it was read. */
      }
      out[name] = { url, door: door?.port && door.url === url ? `http://${host.includes(":") ? `[${host}]` : host}:${door.port}` : null };
    }
    return out;
  };

  const boot = (asPassed = false) => {
    const state = current(asPassed);
    const apps = appsNow();
    /* A door that opened since is new data for the page, though the declaration did not change. */
    const doorsKey = Object.entries(apps).map(([name, one]) => `${name}=${one.door ?? "-"}`).join(",");
    const device = deviceCanvasOf() !== null;
    /* A device canvas tells its page so, and its Open buttons then link to the frame by its id (setOpenThrough in main.tsx). */
    const stamp = `${doorsKey ? `${state.stamp}|${doorsKey}` : state.stamp}${device ? "|device" : ""}`;
    return { ...state, stamp, appUrl: appUrlOf(canvasDir), apps, ...(device ? { device: true } : {}), ...(asPassed ? { waiting: passed.waiting(declaration.current().canvases) } : {}) };
  };

  /**
   * The frame an Open address names on a device canvas, `{ slug, screen, address, steps, network }`, or null. By its id
   * (`design-canvas-open=<canvas>~<id>`, what every Open button sends): the frame's own address, steps and data rules. Else by the
   * address alone, as older pages send it (the route, or the route with its pinned state): that address, opened as it always was,
   * with no presses.
   */
  const deviceFrame = (asked) => {
    const canvases = declaration.current().canvases ?? {};
    let named = null;
    try {
      named = new URL(asked, "http://canvas.localhost").searchParams.get(OPEN_PARAM);
    } catch {
      return null;
    }
    if (named !== null) {
      const found = frameFor(canvases, named) ?? frameFor(passed.canvases(canvases), named);
      const address = found ? frameAddress(found.screen) : null;
      return address ? { slug: found.slug, screen: found.screen, app: found.app, address, steps: found.screen.steps ?? [], network: found.screen.network ?? [] } : null;
    }
    const all = Object.entries(canvases).flatMap(([slug, one]) => [...(one.flows ?? []), ...(one.explorations ?? [])].flatMap((group) => (group.screens ?? []).map((screen) => ({ slug, screen }))));
    const found = all.find(({ screen }) => frameAddress(screen) === asked) ?? all.find(({ screen }) => screen.route === asked);
    return found ? { ...found, address: asked, steps: [], network: [] } : null;
  };

  /**
   * One Open press on a device canvas: the frame opened on the phone or tablet. `{ ok, started, device, devices }` or
   * `{ ok: false, why }`, `why` in words for the reviewer.
   */
  async function openOnDevice({ slug, screen, address, steps: given, network, app = null }, { platform, settings: projectSettings }) {
    const press = Date.now();
    /* A frame of another phone app (the original behind a redesign's switch) opens on that app, with its settings and folder. */
    let settings = projectSettings;
    let root = projectRoot;
    if (app) {
      const context = phoneAppContext(readSettingsSafe(canvasDir).settings, app, projectRoot);
      if (!context) return { ok: false, why: `this frame is taken from the app "${app}", and design-canvas/settings.json does not say how to reach it on the phone` };
      settings = context.settings;
      root = context.root;
    }
    /* Why the frame's presses were left out, said once the phone is in front. */
    let unpressed = null;
    /* What the person should know about the opened app: that it still holds its saves, when the release did not take. */
    let note = null;
    const kind = deviceKindOf(settings, platform);
    let driverName;
    try {
      driverName = driverNameOf({ platform, settings, device: { platform: kind } });
    } catch (error) {
      return { ok: false, why: String(error?.message ?? error) };
    }
    /* An app reached by deep links only (React Native with no probe): on the iOS Simulator, today's Open, which sends the link to
       every phone a window shows. It can open an address, never press a step. */
    if (driverName === "link" && kind === "ios") {
      const sim = app ? (settings.simulator?.linkBase ? { linkBase: settings.simulator.linkBase, device: settings.simulator.device ?? "booted" } : null) : simulatorOf(canvasDir);
      if (!sim) return { ok: false, why: 'design-canvas/settings.json gives "simulator" no "linkBase", so the app cannot be reached by a link' };
      return tools.openInSimulator({ sim, link: linkFor(sim.linkBase, address, press) });
    }
    const device = tools.deviceFor(settings, platform);
    const picked = await device.pick(undefined, { firstBooted: true });
    if (!picked.ok) return { ok: false, why: picked.code === "tools" ? `${picked.why}, so nothing could be opened` : picked.why };
    /* The phone a window shows is the one being looked at; else the one the settings name, started when it is off. */
    const shown = (await device.shown()).map((id) => picked.devices.find((one) => one.id === id && one.booted)).find(Boolean);
    let phone = shown ?? picked.device;
    let started = false;
    if (!phone.booted) {
      const booted = await device.boot(phone.id, { known: phone });
      if (!booted.ok) return { ok: false, why: booted.why };
      phone = booted.device;
      started = Boolean(booted.started);
    }
    const on = device.at(phone.id);
    if (driverName === "link") {
      const base = settings.emulator?.linkBase;
      if (typeof base !== "string" || !/^[a-z][a-z\d+.-]*:\/\//i.test(base)) return { ok: false, why: 'design-canvas/settings.json gives "emulator" no "linkBase", so the app cannot be reached by a link' };
      const sent = await on.openLink(linkFor(base.replace(/\/+$/, ""), address, press), settings.emulator?.app ?? settings.emulator?.appId);
      if (!sent.ok) return { ok: false, why: `${phone.name} did not take the link: ${sent.why}` };
    } else {
      let steps;
      try {
        steps = parseSteps(given, { backend: "device", where: `frame ${screen.id}` });
      } catch (error) {
        return { ok: false, why: String(error?.message ?? error) };
      }
      /* Presses replay only where the app's saves can be held, as the explorer presses only there. */
      let unsafe = null;
      if (steps.length > 0) {
        try {
          const adapter = await adapterFor(root, { settings });
          writesGate({ capabilities: adapter?.capabilities ?? {}, settings, root, adapter });
        } catch (error) {
          unsafe = String(error?.message ?? error);
        }
      }
      let driver;
      try {
        driver = await tools.openDriver({ platform, root, settings, device: on, ...(app ? {} : { channel }) });
        /* The rn-probe driver reloads an app it is connected to and never starts one that is: the app is put in front first. */
        if (driver.name === "rn-probe" && settings.simulator?.bundleId && typeof on.launch === "function") await on.launch(settings.simulator.bundleId);
      } catch (error) {
        return { ok: false, why: String(error?.message ?? error) };
      }
      try {
        /* With presses to replay the app opens as the tools open it, its save guard on; the person's own Open has nothing to press. */
        const pressing = steps.length > 0 && !unsafe;
        const opened = await driver.open({ address, network, press: String(press), fresh: true, person: !pressing });
        if (!opened?.ok) return { ok: false, why: opened?.why ?? `the app did not open ${address}` };
        if (unsafe)
          unpressed = `the app shows this screen's page without its presses: they could save for real, since this app's saves cannot be stopped on the device. Once the app points at a test or local backend, write "backendSafe": true in design-canvas/settings.json`;
        if (pressing) {
          await runDeviceSteps(driver, steps, { dismissals: dismissClicks(canvasDir, slug), ...(tools.clock ? { clock: tools.clock } : {}) });
          const released =
            typeof driver.release === "function"
              ? await Promise.resolve(driver.release({ press: String(press) })).catch((error) => ({ ok: false, why: String(error?.message ?? error) }))
              : { ok: false, why: "its driver cannot release it" };
          if (!released?.ok)
            note = `the app still holds its saves after the replayed presses (${released?.why ?? "no answer"}): start it again before saving anything there`;
        }
      } catch (error) {
        return { ok: false, why: String(error?.message ?? error) };
      } finally {
        await Promise.resolve(driver.close?.()).catch(() => {});
      }
    }
    await on.window(phone.id);
    await on.front();
    if (unpressed) return { ok: false, why: unpressed };
    return { ok: true, started, device: phone.name, devices: [phone.name], ...(note ? { note } : {}) };
  }

  /**
   * One request to an app, passed through with the opened frame's replay (proxy.mjs). `app` is the address; `name` the app's
   * name in `apps`, or null for the project's own app: a frame is replayed only on the app it is taken from. While a replay's
   * presses run, a save that carries its mark is answered here and never reaches the app (`heldSave`); a fresh Open whose frame
   * presses sets that mark (`markReplay`), and its replay clears it when it hands the page over.
   */
  const throughTo = async (pressed, app, name) => {
    /* Whether this load is a person's press on Open is read before the press's mark is taken off: the app never sees it. */
    const asked = progressAsked(pressed);
    const request = withoutPressMark(pressed);
    /* The page a progress page fetched, to that tab's next load of the same address. */
    const handed = progress.handOff(request);
    if (handed) return handed;
    const settings = settingsOf(canvasDir);
    const held = await heldSave(request, { appUrl: app, allowed: Array.isArray(settings.allowWrites) ? settings.allowWrites.map(String) : [] });
    if (held) return held;
    const opened = openedBy(request);
    const found = opened ? (frameFor(declaration.current().canvases, opened.value) ?? frameFor(passed.canvases(declaration.current().canvases), opened.value)) : null;
    const frame = found && (found.app ?? null) === name ? found : null;
    const data = frame ? openData({ canvasDir, settings, appUrl: app, frame }) : null;
    /* A page the opened frame's data led to keeps the data, never the presses. Any other page of a project whose pages film
       still gets the camera. */
    const camera = cameraOf(canvasDir, settings);
    const replay = data ? (opened.fresh ? { ...data, fresh: true } : { ...data, steps: [] }) : camera.camera ? { steps: [], network: [], storage: {}, ...camera } : null;
    /* A fresh Open signs the browser in with the capture's saved session, as it plants the capture's storage, but only on a
       page load the reviewer started (startedHere). */
    const fresh = opened?.fresh && data;
    const signIn = fresh && startedHere(request);
    const cookies = signIn ? sessionCookies({ canvasDir, settings, appUrl: app, pathname: new URL(request.url).pathname }) : [];
    /* A person's press on Open: the progress page at once, the same request on to the app behind it, and the frame's card drawn
       over the app's page while its presses replay. Every other load is passed through as it comes. */
    if (fresh && asked) {
      const label = frame.screen.label ?? frame.screen.id;
      /* The card goes over the page only while presses run: a frame with none is the app's page as soon as it arrives. */
      const withCard =
        data.steps.length > 0 ? { ...replay, progress: overlayData({ label, steps: data.steps, loginRoute: settings.loginRoute ?? null, signInPattern: SIGN_IN_PATH.source }) } : replay;
      return progress.begin(request, {
        label,
        work: (onPhase) =>
          passThrough(request, { appUrl: app, replay: withCard, opened: opened.value, cookies, mark: data.steps.length > 0 ? markReplay(data.steps.length) : null, onPhase }),
        judge: (response) => openFailure(response, { request, appUrl: app, settings }),
      });
    }
    const mark = fresh && data.steps.length > 0 ? markReplay(data.steps.length) : null;
    return passThrough(request, { appUrl: app, replay, opened: fresh ? opened.value : null, cookies, mark });
  };

  /** The camera clip the replay plays for a page that films (`cameraFeed`), the same file the capture's fake camera played. */
  const cameraFeed = () => {
    const file = cameraFeedFile(canvasDir, settingsOf(canvasDir));
    return file
      ? new Response(readFileSync(file), { headers: { "content-type": "application/octet-stream", "cache-control": "no-cache" } })
      : text(404, "This project names no camera clip (cameraFeed in design-canvas/settings.json)");
  };

  /** A request on the door to the app `name`: on this machine's names (or that app's host) only, and all of it goes to that app. */
  async function doorAnswer(request, name) {
    const url = appsOf(canvasDir)[name];
    if (!url) return text(404, `design-canvas/settings.json names no app "${name}" any more`);
    const configured = (() => {
      try {
        return new URL(url).hostname;
      } catch {
        return null;
      }
    })();
    const why = api.refusal(request, { write: false, configured });
    if (why) return Response.json({ error: why }, { status: 403 });
    if (new URL(request.url).pathname === CAMERA_FEED_PATH && request.method === "GET") return cameraFeed();
    if (new URL(request.url).pathname === OPEN_PROGRESS_PATH) return progress.answer(request);
    return throughTo(request, url, name);
  }

  function doorUpgrade(req, socket, head, name) {
    const url = appsOf(canvasDir)[name];
    const host = String(req.headers.host ?? "").replace(/:\d+$/, "").replace(/^\[|\]$/g, "");
    if (!url || !["localhost", "127.0.0.1", "::1", new URL(url).hostname].includes(host)) {
      socket.destroy();
      return;
    }
    passUpgrade(req, socket, head, url);
  }

  async function answer(request) {
    const url = new URL(request.url);
    const { pathname } = url;
    const method = request.method;
    const refused = refusedRead(request);
    if (refused) return refused;

    /* The line to an app on a phone: a tool's command is a write, so it comes from a tool or this canvas's own page only. */
    if (pathname === APP_CHANNEL_PATH) {
      if (method === "POST") {
        const why = api.refusal(request, { write: true, configured: hostOfApp() });
        if (why) return Response.json({ ok: false, why }, { status: 403 });
      }
      return channel.answer(request);
    }

    /* A device canvas's frame opens on the phone or tablet, before anything goes on to `appUrl`: an app that also runs on the web
       keeps its frames on the device. The Open button lands on a page that asks for the opening (the device started when it is
       off); only an address that names one of the declared frames is opened. */
    const device = deviceCanvasOf();
    if (device) {
      const kind = deviceKindOf(device.settings, device.platform);
      if (pathname === "/api/design-canvas/open-in-simulator") {
        if (method !== "POST") return text(405, "Method not allowed", { allow: "POST" });
        /* Asked by the canvas's own Open page only: another page's request carries its own origin, and is refused without a log
           line, so no other page can write into the log. */
        if (request.headers.get("origin") !== url.origin) return Response.json({ ok: false, why: "asked from another page" }, { status: 403 });
        const asked = url.searchParams.get("to") ?? "";
        /* Every press leaves one line in the server's log (rounds/server-log.txt), so a press that seems to do nothing says where it
           stopped: refused here, or sent to which phones. The address is quoted and cut short, so it stays one line. */
        const said = (result) => {
          console.log(`open ${JSON.stringify(asked.slice(0, 200))}: ${result.ok ? `sent to ${(result.devices ?? [result.device]).filter(Boolean).join(", ")}` : `not opened, ${result.why}`}`);
          return result;
        };
        const frame = deviceFrame(asked);
        if (!frame) return Response.json(said({ ok: false, why: "that address is not a frame of this canvas" }), { status: 404 });
        return Response.json(said(await openOnDevice(frame, device)), { headers: { "cache-control": "no-store" } });
      }
      const own = canvasOwn(pathname, { canvases: declaration.current().canvases });
      if ((!own || pathname.startsWith("/design-canvas/explore/")) && (pathname !== "/" || url.search !== "")) {
        const asked = `${pathname}${url.search}`;
        const frame = deviceFrame(asked);
        if (frame) {
          /* The page asks for the opening as it loads, so only the canvas's own Open button (same-origin), a typed address
             (none) or a tool (no header) gets it, and no page may frame it. */
          if (!openPageAsked(request)) return text(403, "Open a frame from the canvas", OPEN_PAGE_HEADERS);
          const icon = kind === "ios" ? await tools.simulatorIcon() : null;
          return new Response(openPage({ asked, label: frame.screen.label, icon, device: kind === "android" ? "android" : "ios" }), { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", ...OPEN_PAGE_HEADERS } });
        }
        /* An address that is no frame goes on to the app when there is one, as before; with none, it is answered here. */
        if (!appUrlOf(canvasDir) && (pathname !== "/" || url.searchParams.has(OPEN_PARAM))) return text(404, "Not a frame of this canvas");
      }
    }

    /* The app itself, on this address: everything that is not the canvas's own goes on to `appUrl`, so a frame's Open lands in
       its state here without a pin in the app (proxy.mjs). */
    const app = appUrlOf(canvasDir);
    const opened = app ? openedBy(request) : null;
    /* `/` is the canvas's own front door, except while a frame is open (its address, or its half-minute cookie on any request,
       the app's own client-side fetches included): then the frame's data may send the app there. */
    const frameOpen = opened || /(?:^|;\s*)design-canvas-open=/.test(request.headers.get("cookie") ?? "");
    const own = canvasOwn(pathname, { canvases: declaration.current().canvases });
    if (app && !own && (pathname !== "/" || frameOpen)) return throughTo(request, app, null);
    if (pathname === OPEN_PROGRESS_PATH) return progress.answer(request);
    if (app && pathname === CAMERA_FEED_PATH && method === "GET") return cameraFeed();

    if (pathname === "/api/design-canvas/comments") {
      const handler = { GET: comments.GET, POST: comments.POST, PATCH: comments.PATCH, DELETE: comments.DELETE }[method];
      return handler ? heldAnswer(request, await handler(request)) : text(405, "Method not allowed", { allow: "GET, POST, PATCH, DELETE" });
    }
    if (pathname === "/api/design-canvas/shots") {
      if (method !== "GET") return text(405, "Method not allowed", { allow: "GET" });
      const system = url.searchParams.get("canvas") === DESIGN_SYSTEM_SLUG;
      if (wantsPassed(request)) return system ? passedSystemShots.GET(request) : passedShots.GET(request);
      return system ? systemShots.GET(request) : shots.GET(request);
    }

    if (method !== "GET") return text(405, "Method not allowed", { allow: "GET" });

    if (pathname === "/api/design-canvas/declaration") {
      const now = boot(wantsPassed(request));
      if (url.searchParams.get("have") === now.stamp) return new Response(null, { status: 204, headers: { "cache-control": "no-store" } });
      return Response.json(now, { headers: { "cache-control": "no-store" } });
    }
    if (pathname === "/api/design-canvas/agent") {
      return Response.json(statusFor(canvasDir, url.searchParams.get("canvas") ?? ""), { headers: { "cache-control": "no-store" } });
    }
    if (pathname === "/api/design-canvas/server") {
      return Response.json({ project: projectRoot, version, pid: process.pid }, { headers: { "cache-control": "no-store" } });
    }
    if (pathname.startsWith("/_canvas/")) {
      const name = pathname.slice("/_canvas/".length);
      /* Only a file dist/ holds, by its exact name: nothing in the address becomes a path. */
      if (!readdirSync(DIST).includes(name)) return text(404, "Not found");
      return new Response(readFileSync(path.join(DIST, name)), {
        headers: { "content-type": TYPES[path.extname(name)] ?? "application/octet-stream", "cache-control": "no-cache" },
      });
    }
    if (pathname === "/" || pathname === "") return new Response(null, { status: 302, headers: { location: "/design-canvas" } });
    if (pathname === "/design-canvas/system" || pathname.startsWith("/design-canvas/system/")) {
      const app = appUrlOf(canvasDir);
      return app
        ? new Response(null, { status: 302, headers: { location: `${app}${pathname}${url.search}` } })
        : text(404, "The specimen page runs in the app: set appUrl in design-canvas/settings.json");
    }
    const shared = /^\/design-canvas\/([a-z0-9][a-z0-9-]*)\/share(\/.*)?$/.exec(pathname);
    if (shared) return sharedFile(canvasDir, shared[1], shared[2]);
    if (pathname === "/design-canvas" || pathname === "/design-canvas/" || /^\/design-canvas\/[^/]+\/?$/.test(pathname)) {
      return new Response(page({ boot: boot(wantsPassed(request)) }), {
        headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
      });
    }
    return text(404, "Not found");
  }

  async function handleWith(req, res, respond) {
    /* A body that is not read is not waited for either: the connection closes after the refusal. */
    if (declaredTooLarge(req)) res.setHeader("connection", "close");
    try {
      await send(res, await respond(await toRequest(req)));
    } catch (error) {
      if (!res.headersSent) res.writeHead(500, { "content-type": "text/plain; charset=utf-8" });
      res.end(`The canvas server failed on this request: ${String(error?.message ?? error)}`);
    }
  }
  const handle = (req, res) => handleWith(req, res, answer);

  /** Opens the doors to the other apps, now and whenever the settings name a new one; resolves to a `close()` for all of them. */
  const openDoors = () => {
    doorsOn = true;
    syncDoors();
    return async () => {
      doorsOn = false;
      const closing = [...doors.values()].map((door) => door.closing);
      doors.clear();
      await Promise.all(closing.map((one) => one?.then((close) => close?.())));
    };
  };

  /* The app's sockets (a dev server's live reload), on the same terms as its pages: on this machine's names. The app channel's
     socket is the canvas's own, on the terms of a write: this machine's names, and no page of another site. */
  function upgrade(req, socket, head) {
    if (new URL(req.url ?? "/", "http://x").pathname === APP_CHANNEL_PATH) {
      toRequest(req)
        .then((request) => {
          if (api.refusal(request, { write: true, configured: hostOfApp() })) socket.destroy();
          else channel.accept(req, socket, head);
        })
        .catch(() => socket.destroy());
      return;
    }
    const app = appUrlOf(canvasDir);
    const host = String(req.headers.host ?? "").replace(/:\d+$/, "").replace(/^\[|\]$/g, "");
    if (!app || canvasOwn(new URL(req.url ?? "/", "http://x").pathname, { canvases: declaration.current().canvases }) || !["localhost", "127.0.0.1", "::1", new URL(app).hostname].includes(host)) {
      socket.destroy();
      return;
    }
    passUpgrade(req, socket, head, app);
  }

  const stop = () => {
    channel.close();
    declaration.stop();
  };
  return { handle, upgrade, answer, doorAnswer, openDoors, appsNow, canvasDir, version, declaration, channel, stop };
}

/**
 * Listens on a port the system picks on 127.0.0.1, and on the same port on ::1 where the machine has it and it is free there.
 * Resolves to `{ port, close }`.
 */
export async function listenAnyPort(handle, upgrade) {
  const servers = [];
  const one = (host, port) =>
    new Promise((done, fail) => {
      const server = http.createServer(handle);
      if (upgrade) server.on("upgrade", upgrade);
      server.once("error", fail);
      server.listen(port, host, () => {
        servers.push(server);
        done(server.address().port);
      });
    });
  const port = await one("127.0.0.1", 0);
  await one("::1", port).catch(() => {});
  return { port, close: () => Promise.all(servers.map((server) => new Promise((done) => server.close(() => done())))) };
}

/** Whether a port is free on the loopback address. */
export function portFree(port) {
  return new Promise((done) => {
    const probe = http.createServer();
    probe.once("error", () => done(false));
    probe.listen(port, "127.0.0.1", () => probe.close(() => done(true)));
  });
}

/**
 * Listens on `port` on 127.0.0.1, and on ::1 too where the machine has it, so `localhost` reaches the server whichever address
 * the browser tries first. Resolves to a `close()`.
 */
export async function listen(handle, port, upgrade) {
  const servers = [];
  const one = (host) =>
    new Promise((done, fail) => {
      const server = http.createServer(handle);
      if (upgrade) server.on("upgrade", upgrade);
      server.once("error", fail);
      server.listen(port, host, () => {
        servers.push(server);
        done();
      });
    });
  await one("127.0.0.1");
  await one("::1").catch(() => {});
  return () => Promise.all(servers.map((server) => new Promise((done) => server.close(() => done()))));
}

export const canvasFolderExists = (projectRoot) => existsSync(path.join(projectRoot, "design-canvas"));
