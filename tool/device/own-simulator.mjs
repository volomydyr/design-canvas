/**
 * design-canvas: the iOS Simulator a run uses. Two parts.
 *
 * The project's own simulator, made only when design-canvas/settings.json asks for it (`"simulator": { "own": true }`). By
 * default a run uses the simulator the settings name, else the booted one, so the person sees the captures on the phone they
 * have open. A copy of its own helps when another session drives the same phone (shuts it down, restarts it, hands it another
 * app); it costs one more simulator in the person's list and its disk space. Asked for, the run makes it once:
 *
 *   1. the phone to copy from: a running iPhone with the app installed (the one the run would have used);
 *   2. a new simulator of that phone's device type and iOS version, named after the project ("Design Canvas <device type>
 *      <project folder>");
 *      an existing simulator of that name is taken instead of making a second;
 *   3. started without a window, and the app (and any other phone app the canvas photographs) installed from the phone it
 *      copies, so nothing is built;
 *   4. its UDID written into design-canvas/settings.json as `simulator.device`, the key every tool already reads, so the
 *      explorer, the capture, the check and Open all use it from then on.
 *
 * Skipped unless `simulator.own` is true, and then still skipped when the settings name a device (`simulator.device` as a UDID,
 * or `simulator.devices`), when the run names one (`--device`), and on Android.
 *
 *   ensureOwnSimulator({ root, canvasDir, settings, device, appIds, log })
 *     -> { ok: true, skipped: true } | { ok: true, made, id, name, settings, line } | { ok: false, why }
 *
 * A run that cannot make it (no running iPhone has the app to copy) says why in one line and goes on with the phone it would
 * have used otherwise (`ownOrShared`).
 *
 * The phone shut down under a run (`phoneWatch`): another session, or the person, can shut the simulator down while the explorer
 * or the capture drives it. The watch tells such a phone from an app that is merely slow, says so in one line, starts the phone
 * again (at most `PHONE_BACK_MS`), and lets the run go on from the page or frame it was on.
 *
 * `device` is the device layer's iOS Simulator (`deviceFor`); every command runs through its `simctl`.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

/** How long a new simulator may take to finish its first start. */
const BOOT_MS = 240_000;

/** The name of a project's own simulator: the device type's name and the project's folder. */
export const ownName = (typeName, root) => `Design Canvas ${typeName} ${path.basename(path.resolve(root))}`;

/** The settings file as written (the parsed settings fill in defaults, so they cannot tell an absent device from "booted"). */
function rawSettings(canvasDir) {
  try {
    return JSON.parse(readFileSync(path.join(canvasDir, "settings.json"), "utf8"));
  } catch {
    return null;
  }
}

/**
 * Whether this run should use (and, the first time, make) the project's own simulator: only when the settings file asks for one
 * (`simulator.own` true) and names no particular phone.
 */
export function wantsOwn({ canvasDir, settings, device }) {
  if (device?.platform !== "ios") return false;
  const raw = rawSettings(canvasDir);
  const block = raw?.simulator;
  if (!block || typeof block !== "object" || block.own !== true) return false;
  const named = settings?.simulator?.device;
  if (named && named !== "booted") return false;
  if (settings?.simulator?.devices) return false;
  return (block.device === undefined || block.device === "booted") && block.devices === undefined;
}

/** `simctl list devices available --json` read into `[{ id, name, state, booted, runtime, type }]`, or null. */
async function simulators(device) {
  const listed = await device.simctl(["list", "devices", "available", "--json"], { timeout: 30_000 });
  if (!listed.ok) return null;
  try {
    const runtimes = JSON.parse(listed.stdout).devices ?? {};
    return Object.entries(runtimes).flatMap(([runtime, phones]) =>
      phones.map((one) => ({ id: one.udid, name: one.name, state: one.state, booted: one.state === "Booted", runtime, type: one.deviceTypeIdentifier })),
    );
  } catch {
    return null;
  }
}

/** The device type's own name ("iPhone 17 Pro"), or null. */
async function typeName(device, type) {
  const types = await device.simctl(["list", "devicetypes", "--json"], { timeout: 30_000 });
  try {
    return JSON.parse(types.stdout).devicetypes?.find((one) => one.identifier === type)?.name ?? null;
  } catch {
    return null;
  }
}

/** Where an app's bundle sits on a running simulator, or null when it is not installed there. */
async function appBundle(device, id, appId) {
  const found = await device.simctl(["get_app_container", id, appId, "app"], { timeout: 15_000 });
  const place = found.ok ? String(found.stdout ?? "").trim() : "";
  return place || null;
}

/** The settings file with `simulator.device` set, every other key as it was. */
function record(canvasDir, id) {
  const file = path.join(canvasDir, "settings.json");
  const raw = rawSettings(canvasDir) ?? {};
  raw.simulator = { ...(raw.simulator ?? {}), device: id };
  writeFileSync(file, `${JSON.stringify(raw, null, 2)}\n`);
}

export async function ensureOwnSimulator({ root, canvasDir, settings, device, appIds = [], log = () => {} } = {}) {
  if (!wantsOwn({ canvasDir, settings, device })) return { ok: true, skipped: true };
  const apps = [...new Set(appIds.filter((one) => typeof one === "string" && one))];
  const all = await simulators(device);
  if (!all) return { ok: false, why: "Xcode's simulator tools did not list the simulators (xcrun simctl list devices)" };
  const done = (made, phone, line) => {
    record(canvasDir, phone.id);
    log(line);
    return { ok: true, made, id: phone.id, name: phone.name, settings: { ...settings, simulator: { ...(settings?.simulator ?? {}), device: phone.id } }, line };
  };

  /* The phone to copy from: a running iPhone that has the app, the one a run on "booted" would have photographed. */
  const running = all.filter((one) => one.booted && /iPhone/.test(`${one.type} ${one.name}`) && /iOS/.test(one.runtime));
  let source = null;
  const missing = [];
  for (const phone of running) {
    const bundles = new Map();
    for (const appId of apps) bundles.set(appId, await appBundle(device, phone.id, appId));
    const lacking = apps.filter((appId) => !bundles.get(appId));
    if (lacking.length === 0) {
      source = { phone, bundles };
      break;
    }
    missing.push(`${phone.name} lacks ${lacking.join(", ")}`);
  }

  /* A simulator of the project's name made earlier (its record lost) is taken again, never made twice. */
  const typeOf = source?.phone.type ?? running[0]?.type ?? null;
  const wantedName = typeOf ? ownName((await typeName(device, typeOf)) ?? source?.phone.name ?? "iPhone", root) : null;
  const earlier =
    all.find((one) => one.name === wantedName) ?? all.find((one) => one.name.startsWith("Design Canvas ") && one.name.endsWith(` ${path.basename(path.resolve(root))}`) && /iPhone/.test(one.type ?? ""));
  if (earlier && !earlier.booted) {
    const started = await boot(device, earlier.id);
    if (!started.ok) return started;
  }
  if (earlier) return done(false, earlier, `using this project's own simulator, ${earlier.name} (${earlier.id}), recorded in design-canvas/settings.json "simulator.device"`);

  if (apps.length === 0) return { ok: false, why: `this project's own simulator cannot be made: the settings name no app id to install on it (design-canvas/settings.json "simulator": { "bundleId": "<app id>" })` };
  if (!source) {
    const why = running.length === 0 ? "no iPhone simulator is running" : missing.join("; ");
    return {
      ok: false,
      why: `this project's own simulator cannot be made: it is copied from a running iPhone simulator with ${apps.join(", ")} installed, and ${why}. Start the app once on a simulator, or name one in design-canvas/settings.json ("simulator": { "device": "<udid>" })`,
    };
  }

  const name = wantedName;
  const made = await device.simctl(["create", name, source.phone.type, source.phone.runtime], { timeout: 60_000 });
  const id = String(made.stdout ?? "").trim();
  if (!made.ok || !/^[\w-]+$/.test(id)) return { ok: false, why: `the simulator ${name} could not be made: ${String(made.stderr ?? "").trim().split("\n").pop() || "simctl create failed"}` };
  const started = await boot(device, id);
  if (!started.ok) return started;
  for (const [appId, bundle] of source.bundles) {
    const installed = await device.simctl(["install", id, bundle], { timeout: 180_000 });
    if (!installed.ok) return { ok: false, why: `${appId} could not be installed on ${name} (${id}): ${String(installed.stderr ?? "").trim().split("\n").pop() || "simctl install failed"}` };
  }
  return done(
    true,
    { id, name },
    `made this project's own simulator, ${name} (${id}), copied from ${source.phone.name} with ${apps.join(", ")}, started without a window and recorded in design-canvas/settings.json "simulator.device", so no other session's simulator is driven`,
  );
}

/** A simulator started and waited for until it has finished starting. */
async function boot(device, id) {
  await device.simctl(["boot", id], { timeout: 60_000 });
  const ready = await device.simctl(["bootstatus", id, "-b"], { timeout: BOOT_MS });
  return ready.ok ? { ok: true } : { ok: false, why: `the simulator ${id} did not finish starting` };
}

/**
 * `ensureOwnSimulator` for a run: the settings to go on with (the own simulator's when there is one) and the line to say, if
 * any. A simulator that cannot be made leaves the settings as they were, with the reason said.
 */
export async function ownOrShared(options) {
  const own = await ensureOwnSimulator({ ...options, log: () => {} }).catch((error) => ({ ok: false, why: String(error?.message ?? error) }));
  if (own.ok && own.settings) return { settings: own.settings, line: own.line };
  if (own.ok) return { settings: null, line: null };
  return { settings: null, line: `${own.why}; this run uses the simulator the settings would have picked before` };
}

/* ------------------------------------------------------------------ the phone shut down under a run */

/** How long a run waits for a phone shut down under it to start again. */
export const PHONE_BACK_MS = 90_000;
/** How many times one run starts its phone again before it stops. */
export const PHONE_RECOVERIES = 3;
/** How long a driver call runs before the watch asks whether the phone is still up, and how often it asks after that. */
const ASK_AFTER_MS = 5_000;
const ASK_EVERY_MS = 5_000;
/** A reading of the phone's state is reused this long, so a run of failed calls asks simctl once. */
const STATE_FRESH_MS = 2_000;
const realTime = { now: () => Date.now(), sleep: (ms) => new Promise((done) => setTimeout(done, ms)) };
const DOWN = Symbol("phone down");

/** Whether an error is the watch's: the phone the run drives was found shut down. */
export const isPhoneDown = (error) => Boolean(error?.phoneDown);

/**
 * A watch over the phone a run drives (`phone`, the device record `ready()` gave: `{ id, name, booted }`):
 *
 *   guard(driver)   the driver with every call but `prepare` and `close` watched: a call that fails, or one still running after
 *                   a few seconds, asks whether the phone is shut down, and if so ends with an error `isPhoneDown` knows
 *                   (marked `fatal`, so no step of a walk takes it as an ordinary failure). Each later call ends the same way
 *                   until the phone is back.
 *   call(run)       one function watched the same way.
 *   down            whether the phone has been found shut down and not started again.
 *   isDown()        asks simctl (a reading is reused for a moment).
 *   recover(where)  says in one line that something outside the run shut the phone down, starts it again when the run found it
 *                   running (else waits for it), at most `backMs`, then runs `onBack`: `{ ok: true, seconds }` or
 *                   `{ ok: false, line }`, the line to end the run with.
 */
export function phoneWatch({ device, phone, log = () => {}, onBack = null, clock = realTime, backMs = PHONE_BACK_MS, askAfterMs = ASK_AFTER_MS, askEveryMs = ASK_EVERY_MS, pollMs = 2_000 } = {}) {
  const id = phone?.id ?? null;
  const name = phone?.name ?? "the simulator";
  const startedBooted = phone?.booted !== false;
  let down = false;
  let reading = null;

  const stateNow = async () => {
    const listed = await Promise.resolve()
      .then(() => device.list())
      .catch(() => null);
    if (!listed?.ok) return null;
    return listed.devices?.find((one) => one.id === id)?.state ?? null;
  };
  const isDown = async ({ fresh = false } = {}) => {
    if (down) return true;
    if (!id) return false;
    if (!fresh && reading && Date.now() - reading.at < STATE_FRESH_MS) return reading.down;
    const state = await stateNow();
    reading = { at: Date.now(), down: state === "Shutdown" || state === "Shutting Down" };
    if (reading.down) down = true;
    return reading.down;
  };
  const downError = () => Object.assign(new Error(`${name} (${id}) was shut down by something outside this run`), { fatal: true, phoneDown: true });

  const call = async (run) => {
    if (down) throw downError();
    const running = Promise.resolve()
      .then(run)
      .then(
        (value) => ({ value }),
        (error) => ({ error }),
      );
    let timer = null;
    let settled = false;
    const asking = new Promise((resolve) => {
      const ask = async () => {
        if (settled) return;
        if (await isDown({ fresh: true })) return resolve(DOWN);
        if (!settled) timer = setTimeout(ask, askEveryMs);
      };
      timer = setTimeout(ask, askAfterMs);
    });
    try {
      const outcome = await Promise.race([running, asking]);
      if (outcome === DOWN) throw downError();
      const failed = "error" in outcome || outcome.value?.ok === false;
      if (failed && id && (await isDown())) throw downError();
      if ("error" in outcome) throw outcome.error;
      return outcome.value;
    } finally {
      settled = true;
      clearTimeout(timer);
    }
  };

  const guard = (driver) => {
    if (!driver || !id) return driver;
    return new Proxy(driver, {
      get(target, key) {
        const value = Reflect.get(target, key, target);
        if (typeof value !== "function" || key === "prepare" || key === "close") return value;
        return (...args) => call(() => value.apply(target, args));
      },
    });
  };

  const recover = async (where) => {
    down = true;
    const seconds = Math.round(backMs / 1000);
    log(`the phone ${name} (${id}) was shut down by something outside this run; ${startedBooted ? "it is started again" : "waiting for it to start again"} (at most ${seconds} s), so the run can go on from ${where}`);
    const start = clock.now();
    const left = () => backMs - (clock.now() - start);
    while (left() > 0) {
      let state = await stateNow();
      if (state === "Shutdown" && startedBooted) {
        await Promise.resolve(device.simctl(["boot", id], { timeout: Math.max(1_000, Math.min(60_000, left())) })).catch(() => null);
        state = await stateNow();
      }
      if (state === "Booted") {
        /* Booted is said before the phone has finished starting; bootstatus waits for the rest. */
        const ready = await Promise.resolve(device.simctl(["bootstatus", id], { timeout: Math.max(1_000, left()) })).catch(() => ({ ok: false }));
        if (ready?.ok !== false) {
          down = false;
          reading = null;
          if (onBack) await Promise.resolve(onBack()).catch(() => null);
          return { ok: true, seconds: Math.round((clock.now() - start) / 1000) };
        }
      }
      await clock.sleep(pollMs);
    }
    return { ok: false, line: `the phone ${name} (${id}) was shut down by something outside this run and did not start again within ${seconds} s, so the run stopped at ${where}: start it (xcrun simctl boot ${id}) and run again` };
  };

  return {
    id,
    name,
    get down() {
      return down;
    },
    isDown,
    error: downError,
    call,
    guard,
    recover,
  };
}
