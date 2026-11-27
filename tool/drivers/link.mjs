/**
 * design-canvas — the link driver: a frame reached by its deep link, as the iOS Simulator capture always did it for a React Native
 * app (Expo Go, or a built app with a URL scheme). It reads nothing back from the app: `tree()` is null, so a frame it opens can be
 * photographed but never pressed, and its claims stay unverified (`claimsVerified: false` on the frame).
 *
 * What it does, unchanged from the capture before the device layer:
 *
 * - The link is the frame's route appended to the link base (`simulator.linkBase`, or `emulator.linkBase` on Android): with one
 *   slash between them, or straight after a base that ends in `://`. The canvas's pinned state (`?canvas=`) is left out of it, as
 *   it always was; the route's own query and everything else are kept as written.
 * - A fresh app (`open({ fresh: true })`): the app is stopped first, so the run starts from no screen anyone left open. That needs
 *   the app's id (`bundleId`/`app` in the settings, Expo Go's by default for an `exp://` base); without one nothing is stopped.
 * - A running app is brought to the front before its link (a link opened while it sits behind the home screen photographs the
 *   home screen). An app that was just started shows its loading screen for as long as its bundle takes, so the first link after a
 *   start is watched: the screen is photographed every two seconds until it has changed and then looked the same twice, for at
 *   most 90 seconds, and the link is then opened once more, into the running app.
 * - `idle({ ms })` is the settle: a plain wait, since nothing in the app says when it is done.
 *
 * Open on the iOS Simulator for an app reached by deep links (`openInSimulator`, which the canvas server's Open and
 * server/simulator.mjs use): the link goes to every booted phone a window shows, else to the named phone, started and shown when
 * it is off; each phone is sent the link again every two seconds while its app is still starting, for at most a minute.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { deviceFor } from "../device/index.mjs";

/** How long a started app may take to show its first screen, and how often the screen is looked at meanwhile. */
export const COLD_LIMIT_MS = 90_000;
const ARRIVAL_POLL_MS = 2_000;
const EXPO_GO = { ios: "host.exp.Exponent", android: "host.exp.exponent" };

const realClock = { now: () => Date.now(), sleep: (ms) => new Promise((resolve) => setTimeout(resolve, Math.max(0, ms))) };

/** The words for a missing link base, the same the capture always printed. */
export const NO_LINK_BASE =
  'capture-sim needs the link each route is appended to: "simulator": { "linkBase": "exp://127.0.0.1:<metro port>/--" } in ' +
  "design-canvas/settings.json (Expo Go), or \"<scheme>://\" for a built app, or --scheme <the app's url scheme>.";

/**
 * A frame's address as its deep link takes it: the canvas's pinned state (`canvas=`) taken out of the query, everything else
 * (the app's own parameters, an option page's `state=`, the hash) left exactly as written. An address with no pinned state is
 * returned untouched.
 */
export function linkRoute(address) {
  const text = String(address ?? "");
  const hashAt = text.indexOf("#");
  const hash = hashAt === -1 ? "" : text.slice(hashAt);
  const before = hashAt === -1 ? text : text.slice(0, hashAt);
  const queryAt = before.indexOf("?");
  if (queryAt === -1) return text;
  const pairs = before.slice(queryAt + 1).split("&");
  const keyOf = (pair) => {
    const raw = pair.split("=")[0];
    try {
      return decodeURIComponent(raw.replace(/\+/g, " "));
    } catch {
      return raw;
    }
  };
  const kept = pairs.filter((pair) => keyOf(pair) !== "canvas");
  if (kept.length === pairs.length) return text;
  const query = kept.filter((pair) => pair.length > 0).join("&");
  return `${before.slice(0, queryAt)}${query ? `?${query}` : ""}${hash}`;
}

/** The deep link of an app route: the base, then the route with one slash between them. */
export function linkOf(linkBase, route) {
  const tail = String(route).replace(/^\/+/, "");
  return linkBase.endsWith("://") ? `${linkBase}${tail}` : `${linkBase}/${tail}`;
}

/* ------------------------------------------------------------------ Open on the iOS Simulator */

/** How long Open keeps sending its link while the app is still starting, and how often. */
export const OPEN_TRIES_MS = 60_000;
const OPEN_RETRY_MS = 2_000;

/** Is the app's dev server up (Expo's Metro answers /status)? Null when the link is not one Metro serves. */
async function metroUp(linkBase) {
  const where = /^exps?:\/\/([^/]+)/.exec(linkBase ?? "");
  if (!where) return null;
  try {
    const answer = await fetch(`http://${where[1]}/status`, { signal: AbortSignal.timeout(3_000) });
    return (await answer.text()).includes("running");
  } catch {
    return false;
  }
}

/**
 * Open `link` on the simulator `sim.device`, starting it when it is off. Returns `{ ok: true, started, device, devices }` or
 * `{ ok: false, why }`, `why` in words for the reviewer. `devices` (the device layer's maker) and `clock` are for tests.
 */
export async function openInSimulator({ sim, link, devices = deviceFor, clock = realClock }) {
  const device = devices({ simulator: sim }, "ios");
  /* The device named in settings, else the first booted one, else the only iPhone on the Mac. */
  const found = await device.pick(sim.device, { firstBooted: true });
  if (!found.ok) return { ok: false, why: found.code === "tools" ? `${found.why}, so nothing could be opened` : found.why };
  /* Booted phones with a window of their own are the ones being looked at: the link goes to each of them. The named phone, started
     and shown when needed, only when no window shows a phone. */
  const shown = (await device.shown()).map((udid) => found.devices.find((one) => one.id === udid && one.booted)).filter(Boolean);
  if (shown.length > 0) return sendLinkToPhones({ device, phones: shown, link, linkBase: sim.linkBase, started: false, clock });
  let phone = found.device;
  let started = false;
  if (!phone.booted) {
    started = true;
    const booted = await device.boot(phone.id, { known: phone });
    if (!booted.ok) return { ok: false, why: booted.why };
    phone = booted.device;
  }
  /* Its window, so the screen is in view: DeviceHub opened on this phone, or Simulator.app. */
  await device.window(phone.id);
  return sendLinkToPhones({ device, phones: [phone], link, linkBase: sim.linkBase, started, clock });
}

/**
 * The link to each phone, sent again while its app is still starting (right after a boot Expo Go answers "timed out" for a while),
 * at most `OPEN_TRIES_MS`; the windows to the front once one took it. `{ ok: true, started, device, devices }` or `{ ok: false, why }`.
 */
export async function sendLinkToPhones({ device, phones, link, linkBase, started = false, clock = realClock }) {
  if ((await metroUp(linkBase)) === false)
    return { ok: false, why: `the app's dev server does not answer at ${String(linkBase).replace(/\/--$/, "")}: start it (npx expo start) and press Open again` };
  const tries = await Promise.all(
    phones.map(async (phone) => {
      const until = clock.now() + OPEN_TRIES_MS;
      for (;;) {
        const sent = await device.at(phone.id).openLink(link);
        if (sent.ok) return { phone, ok: true };
        if (clock.now() > until) return { phone, ok: false, why: sent.why };
        await clock.sleep(OPEN_RETRY_MS);
      }
    }),
  );
  const took = tries.filter((one) => one.ok).map((one) => one.phone.name);
  if (took.length === 0) return { ok: false, why: tries.map((one) => `${one.phone.name} did not take the link: ${one.why}`).join("; ") };
  /* The windows to the front, over the browser the Open button was pressed in, so the screen is what the reviewer sees next. */
  await device.front();
  return { ok: true, started, device: took[0], devices: took };
}

/* ------------------------------------------------------------------ the driver */

/** The driver interface's `createDriver` (drivers/index.mjs). */
export const createDriver = (ctx) => createLinkDriver(ctx);

/**
 * `ctx`: `device` (the device layer), `settings` (the project's, read for the link base and the app id of the device's key),
 * and, to override them, `linkBase` and `appId` (null for none); `clock` `{ now, sleep }` for tests.
 */
export function createLinkDriver({ device, settings = {}, linkBase = undefined, appId = undefined, clock = realClock } = {}) {
  if (!device) throw new Error("the link driver needs the device layer (tool/device/) to open links on");
  const android = device.platform === "android";
  const conf = (android ? settings?.emulator : settings?.simulator) ?? {};
  const base = linkBase ?? conf.linkBase ?? null;
  if (!base) throw new Error(NO_LINK_BASE);
  const app =
    appId !== undefined ? appId : (conf.bundleId ?? conf.app ?? (String(base).startsWith("exp://") ? EXPO_GO[android ? "android" : "ios"] : null));
  const phone = android ? "the emulator" : "the simulator";
  let work = null;
  /* True after the app was stopped: its next link starts it, and the first screen is watched until it arrived. */
  let cold = false;

  const scratch = () => (work ??= mkdtempSync(path.join(tmpdir(), "canvas-link-")));

  /** The screen after a start, looked at every two seconds: arrived once it changed and then looked the same twice. */
  async function arrived() {
    const file = path.join(scratch(), "arriving.png");
    const started = clock.now();
    let first = null;
    let last = null;
    let changed = false;
    while (clock.now() - started < COLD_LIMIT_MS) {
      await clock.sleep(ARRIVAL_POLL_MS);
      const shot = await device.screenshot(file);
      if (!shot.ok) return { ok: false, why: `screenshot failed (${shot.why})` };
      const now = createHash("sha256").update(readFileSync(file)).digest("hex");
      if (first === null) first = now;
      else if (now !== first) changed = true;
      if (changed && now === last) return { ok: true };
      last = now;
    }
    return { ok: false, why: `the app did not finish loading within ${COLD_LIMIT_MS / 1000}s of its start` };
  }

  return {
    name: "link",
    linkBase: base,
    appId: app,
    async prepare() {
      return { rebuilt: false, why: "a deep link opens the app as it already runs: nothing to build" };
    },
    /** Network rules and `press` are not read: nothing in the app hears them. */
    async open({ address, fresh = false } = {}) {
      if (fresh && app) {
        /* Not running is fine: the point is that it is not running now. */
        await device.terminate(app);
        cold = true;
      }
      if (app && !cold) await device.launch(app);
      const url = linkOf(base, linkRoute(address));
      const sent = await device.openLink(url, app ?? undefined);
      if (!sent.ok) return { ok: false, why: `${phone} refused the deep link ${url}` };
      if (!cold) return { ok: true, link: url };
      const came = await arrived();
      cold = false;
      if (!came.ok) return { ok: false, why: came.why };
      /* A link that starts the app may land on whatever the app brings back first: once it has loaded, the link is opened again,
         as every other frame's is, into the running app. */
      const again = await device.openLink(url, app ?? undefined);
      return again.ok ? { ok: true, link: url } : { ok: false, why: `${phone} refused the deep link ${url}` };
    },
    async tree() {
      return null;
    },
    async act({ action } = {}) {
      return { ok: false, why: `the link driver opens deep links only, so it cannot ${action ?? "act"}: reach this state by its address` };
    },
    async idle({ ms = 0 } = {}) {
      await clock.sleep(ms);
      return { ok: true };
    },
    async close() {
      if (work) rmSync(work, { recursive: true, force: true });
      work = null;
    },
  };
}
