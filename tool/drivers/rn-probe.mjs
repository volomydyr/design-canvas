/**
 * design-canvas — the rn-probe driver: a React Native app steered and read from inside, by the canvas's part in the app
 * (`CanvasNative`, installed from stubs/rn/canvas-native.tsx) over the app channel (tool/server/app-channel.mjs). The app connects
 * to the project's canvas server and says hello; each driver call is one command the server relays to it, with one reply.
 *
 * The commands the app answers (each reply is JSON):
 *
 *   open    { address, press?, network? }  -> { ok, why?, route?, known? }   the frame's address (drivers/contract.mjs): the
 *                                                                   state pinned by project/states.ts's pinCanvasState, then the
 *                                                                   route from a fresh navigation stack; an option or specimen
 *                                                                   address draws that. A state the app does not know
 *                                                                   (`known: false`) is a refused open
 *   reload  {}                             -> { ok }                  answered, then the app reloads its bundle and says hello again
 *   tree    {}                             -> tree                    the open screen, in the shape of drivers/index.mjs
 *   act     { node?, action, text?, hold? } -> { ok, why? }           `node` is { id, tag, role, label } of a node of the last tree;
 *                                                                   a tap on one outside the window is sent after a scroll into view
 *   idle    { ms }                         -> { ok }                  back once no request is in flight and nothing drew for a beat
 *   drawn   { names?, scale? }             -> { drew, parts, copies } the parts the screen drew, in drawn-parts.mjs's shape, told
 *                                                                   apart by the component index's names (drawnPartNames)
 *   chrome  { quiet }                      -> { ok }                  the development overlays (LogBox, the keyboard) out of pictures
 *   release {}                             -> { ok }                  the app is the person's again: no rules, no write guard
 *
 * and its hello: `{ type: "hello", app, platform, window: { w, h }, scale, router, route, routes?, device? }`; a bare app's `routes`
 * (the screens its navigators declare, `[{ route, name, params }]`) are kept in design-canvas/generated/rn-routes.json, which the
 * React Native adapter reads as the app's routes. `device` is the simulator the app runs on, when the app can tell (the launch
 * argument `-designCanvasDevice <id>` this driver starts a built app with on the iOS Simulator, else the simulator's folder in a
 * path the app knows). Every running copy of the app connects to the one canvas server, which keeps one line per device; the
 * driver names the device layer's phone on every command and wait, so a copy on another simulator is ignored. A canvas server
 * that predates the per-device line hands over whichever copy said hello last, and the driver refuses, in one line, one that
 * runs on another phone than the device layer's.
 *
 * A bundler that does not watch files (Metro started with CI set) serves the code it read when it started. Before the first open,
 * the driver compares that start with the canvas files the app imports (`staleImportsWhy`): one written after it means the app
 * runs old code, so every open refuses at once with the restart in one line, instead of photographing old code or waiting out a
 * start that never connects. The skill never starts the bundler, so it never restarts one either.
 *
 * React Native's red error screen (LogBox's Render Error, Uncaught Error or Syntax Error) is read from the tree: a tree that shows
 * it carries `appError`, one line naming the error's first line, and the device steps and the capture fail on it.
 *
 * The network rules hold from an open until a release. A run the tools drive (capture, explorer, check) blocks the app's saves
 * unless a rule allows them, and gives the app back with `release` when the driver closes. Open by a person (`open({ person:
 * true })`) follows web Open: the frame's data rules apply and saves go through, and the rules stay once the driver closes, as an
 * opened web page keeps its replay.
 *
 * A fresh app (`open({ fresh: true })`) is a reloaded one: the driver asks the app to reload and waits for its next hello, so no
 * store keeps what an earlier frame typed or pressed. In Expo Go, whose reload from inside the app does not come back, it is the
 * app stopped and started again. With no app connected, the driver starts it the way the project runs it
 * (`runtimeOf` in platforms/react-native.mjs: Expo Go's link, a development build's link, or the built app by its id) and waits
 * for its hello. In Expo Go on the iPhone, Expo Go's intro and its link scheme's prompt are cleared first (`prepareExpoGo` in the
 * device layer). The canvas server must run for any of it: `prepare` starts it when none answers (serve.mjs, which writes the
 * port file the app reads); the canvas server's own code hands the driver its channel instead (`channel`).
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { execFile } from "node:child_process";
import { mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { filesReachedFrom } from "../closure.mjs";
import { runCommand } from "../device/index.mjs";
import { runtimeOf, ROUTES_RECORD } from "../platforms/react-native.mjs";
import { canvasServerUrl, channelClient } from "../server/app-channel.mjs";
import { launchInputs, openRules, parseCanvasAddress } from "./contract.mjs";
import { checkTree, NODE_ACTIONS } from "./tree.mjs";

const SERVE = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "serve.mjs");

/** The beat after scrolling a control into view, before it is pressed. */
const SCROLL_BEAT_MS = 200;
/** Whether a node of the last tree sits outside the window's height (`window` from the app's hello), beyond a point of rounding. */
export function offScreen(node, window) {
  if (!node?.box || !(window?.h > 0)) return false;
  return node.box.y + node.box.h > window.h + 1 || node.box.y < -1;
}

/** The commands the canvas's part in the app answers (see the header). */
export const PROBE_COMMANDS = Object.freeze(["open", "reload", "tree", "act", "idle", "drawn", "chrome", "release"]);

/** How long a started app may take to say hello (its bundle loads first), and a reloaded one. */
export const COLD_MS = 90_000;
export const RELOAD_MS = 30_000;
const OPEN_MS = 30_000;
const READ_MS = 15_000;

const CONNECT_FIX =
  "check that Metro serves the app, that the canvas's part is in its root layout (the two design-canvas:local lines install-canvas.mjs writes), " +
  "and that the canvas server runs (node <skill>/tool/serve.mjs)";
const NO_SERVER = "no canvas server runs for this project, so the app's canvas part has nowhere to connect: start it with node <skill>/tool/serve.mjs";

/** Starts the project's canvas server in the background (serve.mjs returns once it answers). */
export function startCanvasServer(root) {
  return new Promise((done) => execFile(process.execPath, [SERVE, "--project", root], { timeout: 60_000 }, () => done()));
}

/**
 * Why an app that started does not connect, when its bundle is older than the canvas server's port file: the file is written each
 * time the server starts, and a bundler that does not watch files (Metro with CI=1) keeps serving the old port and token. Metro is
 * asked for the port file as the app has it; the line names both ports, or the file's port and when it was written. Null when
 * there is no port file.
 */
export async function staleBundleWhy({ root, metro = null, fetch: fetching = globalThis.fetch, timeoutMs = 3000 } = {}) {
  if (!root) return null;
  const file = path.join(root, "design-canvas", "generated", "canvas-server.ts");
  let text;
  let written;
  try {
    text = readFileSync(file, "utf8");
    written = statSync(file).mtime;
  } catch {
    return null;
  }
  const portOf = (body) => Number(/CANVAS_SERVER_PORT\s*=\s*(\d+)/.exec(body ?? "")?.[1] ?? 0) || null;
  const tokenOf = (body) => /CANVAS_CHANNEL_TOKEN\s*=\s*"([^"]+)"/.exec(body ?? "")?.[1] ?? null;
  const port = portOf(text);
  if (!port) return null;
  const when = written.toTimeString().slice(0, 5);
  const fix = `reload the app; a bundler that does not watch files (Metro started with CI=1) keeps the old file until it is started again`;
  let bundled = null;
  if (metro?.port && metro.local !== false) {
    try {
      const at = `http://127.0.0.1:${metro.port}/design-canvas/generated/canvas-server.bundle?platform=ios&dev=true&minify=false&modulesOnly=true&runModule=false`;
      const answer = await fetching(at, { signal: AbortSignal.timeout(timeoutMs) });
      if (answer.ok) bundled = await answer.text();
    } catch {
      bundled = null;
    }
  }
  const oldPort = portOf(bundled);
  if (oldPort && oldPort !== port) return `the app's bundle dials the canvas server on port ${oldPort}, and the server runs on port ${port} (design-canvas/generated/canvas-server.ts, written ${when}): ${fix}`;
  if (oldPort && tokenOf(bundled) && tokenOf(bundled) !== tokenOf(text))
    return `the app's bundle carries the canvas server's token from an earlier start (port ${port}, written ${when}), so the server refuses its hello: ${fix}`;
  return `the canvas server runs on port ${port} (design-canvas/generated/canvas-server.ts, written ${when}); an app whose bundle is older still dials the port and token it had: ${fix}; or ${CONNECT_FIX}`;
}

/** The in-app part's own files: every canvas file the app imports is reached from them (`canvasImports`). */
const IN_APP_ENTRIES = ["design-canvas/project/canvas-native.tsx", "design-canvas/project/canvas-slot.tsx", "design-canvas/project/states.ts"];

/** The canvas files the app's bundle holds: the files under design-canvas/ reached from the in-app part, repo-relative. */
export function canvasImports(root) {
  if (!root) return [];
  return filesReachedFrom(IN_APP_ENTRIES, root).filter((rel) => rel.startsWith("design-canvas/") && !rel.includes("node_modules/"));
}

/** `ps`'s elapsed time (`[[dd-]hh:]mm:ss`) in seconds, or null. */
export function elapsedSeconds(text) {
  const found = /^\s*(?:(\d+)-)?(?:(\d+):)?(\d+):(\d+)\s*$/.exec(String(text ?? ""));
  if (!found) return null;
  const [, days = 0, hours = 0, minutes, seconds] = found;
  return ((Number(days) * 24 + Number(hours)) * 60 + Number(minutes)) * 60 + Number(seconds);
}

/**
 * The bundler listening on `port` on this Mac: `{ pid, cwd, startedAt, watches, expo }`, `startedAt` in ms, `watches` false when it was
 * started with CI set (Metro then reads the files once and never sees a change), null when its environment cannot be read. Null
 * when nothing listens there or `ps` cannot say. `run` is the device layer's `runCommand` (no shell).
 */
export async function bundlerProcess(port, { run = runCommand, now = Date.now() } = {}) {
  if (!Number.isInteger(port) || port <= 0) return null;
  const listening = await run("lsof", ["-nP", `-iTCP:${port}`, "-sTCP:LISTEN", "-t"], { timeout: 5000 });
  const pid = Number(String(listening.stdout ?? "").trim().split(/\s+/)[0]);
  if (!listening.ok || !Number.isInteger(pid) || pid <= 0) return null;
  const elapsed = elapsedSeconds((await run("ps", ["-o", "etime=", "-p", String(pid)], { timeout: 5000 })).stdout);
  if (elapsed === null) return null;
  /* `ps -E` adds the environment after the command line, for a process of the same user. */
  const described = await run("ps", ["-E", "-ww", "-o", "command=", "-p", String(pid)], { timeout: 5000 });
  const cwd = /^n(.+)$/m.exec(String((await run("lsof", ["-a", "-p", String(pid), "-d", "cwd", "-Fn"], { timeout: 5000 })).stdout ?? ""))?.[1] ?? null;
  const words = described.ok ? String(described.stdout ?? "").split(/\s+/) : [];
  const ci = words.find((word) => /^CI=/.test(word));
  const readable = words.some((word) => /^[A-Z_][A-Z0-9_]*=/.test(word));
  return {
    pid,
    cwd,
    startedAt: now - elapsed * 1000,
    watches: ci ? /^CI=(?:0|false|)$/i.test(ci) : readable ? true : null,
    expo: words.some((word) => /(?:^|\/)expo$|expo\/bin|@expo\/cli/.test(word)),
  };
}

/** Whether a bundler started in folder `cwd` serves the project at `root`: the same folder, one inside it, or one around it. */
export function servesProject(cwd, root) {
  if (!cwd || !root) return false;
  const real = (one) => {
    try {
      return realpathSync(one);
    } catch {
      return path.resolve(one);
    }
  };
  const [at, project] = [real(cwd), real(root)];
  return at === project || at.startsWith(project + path.sep) || project.startsWith(at + path.sep);
}

/**
 * Why the app's bundle is older than a canvas file it imports, in one line with the restart, or null: the bundler on this Mac
 * does not watch files (started with CI set) and a file the app imports changed after it started, so the app runs the code from
 * before (a new import is missing, the port and token are old). `files` and `bundler` replace what is read, for tests.
 */
export async function staleImportsWhy({ root, metro = null, run = runCommand, now = Date.now(), files = null, bundler = undefined } = {}) {
  if (!root || !metro?.port || metro.local === false) return null;
  const metroNow = bundler === undefined ? await bundlerProcess(metro.port, { run, now }) : bundler;
  if (!metroNow || metroNow.watches !== false || !servesProject(metroNow.cwd, root)) return null;
  let newest = null;
  for (const rel of files ?? canvasImports(root)) {
    let written;
    try {
      written = statSync(path.join(root, rel)).mtimeMs;
    } catch {
      continue;
    }
    if (written > metroNow.startedAt && (!newest || written > newest.written)) newest = { rel, written };
  }
  if (!newest) return null;
  const at = (ms) => new Date(ms).toTimeString().slice(0, 5);
  const start = `${metroNow.expo ? "npx expo start" : "npx react-native start"}${metro.port === 8081 ? "" : ` --port ${metro.port}`}`;
  return (
    `the app's bundle is older than ${newest.rel} (written ${at(newest.written)}): the bundler on port ${metro.port} started at ${at(metroNow.startedAt)} with CI set, ` +
    `so it does not watch files and still serves the code from before. Restart it: stop it and start it again in the app's folder (${start}; without CI set it picks up later changes itself), then run this again`
  );
}

/** The titles React Native's error screen (LogBox's inspector) gives a crash, and the words only that screen shows beside them. */
const RED_TITLES = ["Render Error", "Uncaught Error", "Syntax Error", "Failed to compile"];
const RED_MARKS = ["Dismiss", "Minimize", "Reload", "Call Stack", "Component Stack", "This error cannot be dismissed."];

/**
 * React Native's red error screen in a tree, or null: `{ title, message }`, the message's first line. A title alone is not enough
 * (an app may print the words), so one of the words only that screen shows must be there too.
 */
export function redScreenOf(tree) {
  const lines = (tree?.nodes ?? []).map((node) => (typeof node?.label === "string" ? node.label.trim() : "")).filter(Boolean);
  const at = lines.findIndex((line) => RED_TITLES.includes(line));
  if (at === -1 || !lines.some((line) => RED_MARKS.includes(line))) return null;
  const message = lines.slice(at + 1).find((line) => !RED_TITLES.includes(line) && !RED_MARKS.includes(line) && !/^See (?:More|Less)$/i.test(line) && !/^Log \d+ of \d+$/.test(line)) ?? "";
  return { title: lines[at], message: message.split("\n")[0].trim().slice(0, 200) };
}

/** The line a frame fails with when the app shows its red error screen. */
export function redScreenLine({ title, message }) {
  return (
    `the app crashed: React Native's red error screen shows "${title}${message ? `: ${message}` : ""}". ` +
    "A page that needs what its caller passes crashes when it is opened by its route alone: reach it by steps from that caller, or fix the error"
  );
}

/** The simulator a hello says the app runs on, or null when it names none. */
const deviceOfHello = (hello) => (typeof hello?.device === "string" && hello.device.trim() ? hello.device.trim() : null);

/** The routes a hello names, as the record keeps them: `[{ route, name, params }]`, only routes that start with `/`. */
function helloRoutes(hello) {
  if (!Array.isArray(hello?.routes)) return null;
  return hello.routes
    .map((one) => (typeof one === "string" ? { route: one } : one))
    .filter((one) => typeof one?.route === "string" && one.route.startsWith("/"))
    .map((one) => ({ route: one.route, ...(one.name ? { name: String(one.name) } : {}), ...(one.params ? { params: true } : {}) }));
}

/** Writes the routes record when what it says changed (no time in it, so an unchanged app leaves the file alone). */
function recordRoutes(root, routes) {
  const file = path.join(root, ROUTES_RECORD);
  const text = `${JSON.stringify({ routes }, null, 2)}\n`;
  let before = null;
  try {
    before = readFileSync(file, "utf8");
  } catch {
    /* Not written yet. */
  }
  if (before === text) return;
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
}

/** The driver interface's `createDriver` (drivers/index.mjs). */
export const createDriver = (ctx) => createProbeDriver(ctx);

/**
 * `ctx`: `device` (the device layer, to start the app), `settings`, `root` (the project), `channel` (the app channel itself, from
 * code inside the canvas server: `{ send, waitForHello }` as createAppChannel answers them), and, to override what is found,
 * `serverUrl` (the canvas server's address; else its record or the port file), `fetch`, `coldMs`, `reloadMs`, `startServer` and
 * `staleCheck` (`staleImportsWhy` by default: `() => line | null`).
 */
export function createProbeDriver({ device = null, settings = {}, root = null, channel = null, serverUrl = null, fetch = undefined, coldMs = COLD_MS, reloadMs = RELOAD_MS, startServer = startCanvasServer, staleCheck = null } = {}) {
  const platform = device?.platform === "android" ? "android" : "ios";
  const runtime = root ? runtimeOf({ root, settings, platform }) : null;
  const phone = device?.label ?? (platform === "android" ? "the emulator" : "the simulator");
  let client = channel;
  let serverChecked = Boolean(channel);
  /* Whether the last open was the tools' (its rules and write guard are released on close) or a person's (they stay). */
  let drivenByTools = false;
  /* The last hello the driver acted on: a new one gets the overlays quieted and its routes recorded. */
  let greeted = 0;
  /* Whether the app's bundle is older than a canvas file it imports, asked once per driver: a run that would only photograph old
     code, or wait out a start that never connects, stops at once with the restart in one line. */
  let staleAsked = null;
  const staleNow = () => (staleAsked ??= Promise.resolve()
    .then(() => (staleCheck ? staleCheck() : staleImportsWhy({ root, metro: runtime?.metro })))
    .catch(() => null));

  const urlNow = () => serverUrl ?? (root ? canvasServerUrl(root) : null);
  /* The phone this run drives, named on every command and wait: the canvas server keeps one line per device, so the app on
     another phone (another session's simulator running the same app) never answers them nor takes their line. */
  let here;
  const onPhone = (raw) =>
    here
      ? {
          url: raw.url,
          device: here,
          send: (command, params, options = {}) => raw.send(command, params, { ...options, device: here }),
          waitForHello: (options = {}) => raw.waitForHello({ ...options, device: here }),
        }
      : raw;
  const clientAt = (url) => {
    const base = String(url).replace(/\/+$/, "");
    if (!client || client === channel || client.url !== base) client = onPhone(channelClient({ url: base, ...(fetch ? { fetch } : {}) }));
    return client;
  };
  const answers = async (url) => (await clientAt(url).waitForHello({ timeoutMs: 0 })).ok !== false;

  /** The canvas server answering, started once when none does and the driver may start it. Throws the reason otherwise. */
  async function ensureServer() {
    if (here === undefined) here = (await photographedId().catch(() => null)) ?? null;
    if (channel) {
      if (client === channel) client = onPhone(channel);
      return client;
    }
    if (serverChecked && client) return client;
    let url = urlNow();
    if (!url || !(await answers(url))) {
      if (serverUrl || !root || !startServer) throw new Error(url ? `no canvas server answers at ${url}: start it with node <skill>/tool/serve.mjs` : NO_SERVER);
      await startServer(root);
      url = urlNow();
      if (!url || !(await answers(url))) throw new Error(`the canvas server did not start for ${root}: start it with node <skill>/tool/serve.mjs --project ${root}`);
    }
    serverChecked = true;
    return clientAt(url);
  }

  /**
   * A hello numbered after `after`, waited for at most `ms`: asked again while time is left, since the server's own channel answers
   * one wait of at most a minute.
   */
  async function helloAfter(after, ms) {
    const end = Date.now() + ms;
    for (;;) {
      const status = await client.waitForHello({ after, timeoutMs: Math.max(0, end - Date.now()) });
      if (status.ok === false || (status.hello && status.generation > after) || Date.now() >= end) return status;
      /* A channel that answered before its wait was over is not asked again at once. */
      await new Promise((done) => setTimeout(done, Math.min(250, Math.max(0, end - Date.now()))));
    }
  }

  /** A hello the driver has not acted on yet: the overlays quieted, a bare app's routes recorded. */
  async function greet(status) {
    if (!status?.hello || status.generation <= greeted) return;
    greeted = status.generation;
    const routes = helloRoutes(status.hello);
    if (routes && root) recordRoutes(root, routes);
    /* Best effort: an app that cannot quiet its overlays is still photographed. */
    await client.send("chrome", { quiet: true }, { timeoutMs: 5000 });
  }

  /** Start the app the way the project runs it, then wait for a hello numbered after `after`. */
  async function startApp(after) {
    if (!runtime?.start) return { ok: false, why: `the app cannot be started: ${runtime?.why ?? "the driver was given no project"}` };
    if (!device) return { ok: false, why: "the rn-probe driver needs the device layer to start the app" };
    /* Best effort: Expo Go's intro and the prompt its link scheme raises would otherwise cover the app's first screen. */
    if (runtime.kind === "expo-go" && typeof device.prepareExpoGo === "function") await device.prepareExpoGo();
    /* A development build's link opens the app only once its scheme is approved; otherwise iOS asks, and nothing can answer. */
    const scheme = /^([a-z][\w+.-]*):\/\//i.exec(runtime.start.link ?? "")?.[1];
    if (runtime.kind === "dev-client" && scheme && runtime.appId && typeof device.approveScheme === "function") await device.approveScheme(scheme, runtime.appId);
    /* On the iOS Simulator a launch argument reaches the app's UserDefaults, which tells the app which simulator it runs on. */
    const here = platform === "ios" ? await photographedId() : null;
    const sent = runtime.start.link
      ? await device.openLink(runtime.start.link, runtime.appId ?? undefined)
      : await device.launch(runtime.start.launch, ...(here ? [{ args: ["-designCanvasDevice", here] }] : []));
    if (!sent?.ok) return { ok: false, why: `${phone} did not start the app: ${sent?.why ?? "no answer"}` };
    const status = await helloAfter(after, coldMs);
    if (!(status.hello && status.generation > after))
      return {
        ok: false,
        why: `the app did not connect to the canvas server within ${Math.round(coldMs / 1000)} s of its start: ${(await staleNow()) ?? (await staleBundleWhy({ root, metro: runtime.metro, fetch })) ?? CONNECT_FIX}`,
      };
    await greet(status);
    return { ok: true };
  }

  /** The phone the device layer photographs, picked once when it has not been yet; null when it cannot say. */
  async function photographedId() {
    if (!device) return null;
    if (device.id) return device.id;
    if (typeof device.target !== "function") return null;
    const picked = await device.target().catch(() => null);
    return picked?.ok ? picked.id : null;
  }

  /**
   * Why the connected app is not the one to drive: it says it runs on another phone than the one photographed. Null when it is
   * the same phone, or when either side cannot say.
   */
  async function otherPhoneWhy(hello) {
    const on = deviceOfHello(hello);
    if (!on) return null;
    const here = await photographedId();
    if (!here || here.toLowerCase() === on.toLowerCase()) return null;
    const names = new Map();
    if (typeof device?.list === "function") {
      const listed = await device.list().catch(() => null);
      for (const one of listed?.devices ?? []) if (one?.id && one?.name) names.set(String(one.id).toLowerCase(), one.name);
    }
    const call = (id) => (names.has(id.toLowerCase()) ? `${names.get(id.toLowerCase())} (${id})` : id);
    const short = (id) => names.get(id.toLowerCase()) ?? id;
    const kind = platform === "android" ? "emulator" : "simulator";
    return (
      `the app connected to the canvas runs on ${call(on)}, not on ${call(here)}, the ${kind} being photographed: ` +
      `close the app on ${short(on)}, since each running copy takes the canvas's connection from the other, or photograph that one with --device ${on}`
    );
  }

  /** The app stopped on the phone, when the driver knows its id; best effort, since an app that is not running has nothing to stop. */
  async function stopApp() {
    if (runtime?.appId && device && typeof device.terminate === "function") await device.terminate(runtime.appId);
  }

  /** The app connected and, when `fresh`, reloaded: `{ ok }` or `{ ok: false, why }`. */
  async function ensureApp({ fresh }) {
    const status = await client.waitForHello({ timeoutMs: 0 });
    if (status.ok === false) return { ok: false, why: status.why };
    /* No app connected: a copy still running is one whose canvas part is not answering (an error screen, a bundle that failed
       to load), and starting it again by its link only brings that copy to the front, so it is stopped first. */
    if (!status.hello) {
      await stopApp();
      return startApp(status.generation);
    }
    if (!fresh) {
      await greet(status);
      return { ok: true };
    }
    /* In Expo Go a reload of the bundle from inside the app does not come back (the reloaded runtime misses Expo's own native
       modules and never says hello), so a fresh Expo Go app is a stopped and started one. */
    if (runtime?.kind === "expo-go" && runtime.appId && device) {
      await stopApp();
      return startApp(status.generation);
    }
    const reloaded = await client.send("reload", {}, { timeoutMs: 10_000 });
    if (reloaded.ok) {
      const next = await helloAfter(status.generation, reloadMs);
      if (next.hello && next.generation > status.generation) {
        await greet(next);
        return { ok: true };
      }
    }
    /* No reload came back: the app is stopped and started again, which is fresh too. */
    await stopApp();
    return startApp(status.generation);
  }

  /** One command whose failure is an error (a read the caller cannot do without). */
  async function ask(command, params, timeoutMs) {
    const one = await ensureServer();
    const sent = await one.send(command, params, { timeoutMs });
    if (!sent.ok) throw new Error(sent.why);
    return sent.reply;
  }

  return {
    name: "rn-probe",
    runtime,
    async prepare() {
      const one = await ensureServer();
      const status = await one.waitForHello({ timeoutMs: 0 });
      if (status.hello) await greet(status);
      return { rebuilt: false, why: status.hello ? "the app is connected to the canvas server" : "the app is started by the first frame" };
    },
    /** Why the canvas's connection is not this phone's: the app on another phone holds it (`otherPhoneWhy`). Null when it is. */
    async elsewhere() {
      const one = await ensureServer();
      const status = await one.waitForHello({ timeoutMs: 0 });
      return status.hello ? otherPhoneWhy(status.hello) : null;
    },
    async open({ address, network, press, fresh = false, person = false } = {}) {
      try {
        parseCanvasAddress(address);
        await ensureServer();
      } catch (error) {
        return { ok: false, why: String(error?.message ?? error) };
      }
      const stale = await staleNow();
      if (stale) return { ok: false, why: stale };
      const ready = await ensureApp({ fresh });
      if (!ready.ok) return ready;
      /* The app on another phone is never driven: its screen is not the one photographed. */
      const other = await otherPhoneWhy((await client.waitForHello({ timeoutMs: 0 })).hello);
      if (other) return { ok: false, why: other };
      /* A person's Open keeps the person's saves, as web Open does: the frame's data rules, never the write guard. */
      const rules = openRules(network, person);
      const { params } = launchInputs("react-native", { address, press, network: rules });
      const sent = await client.send("open", params, { timeoutMs: OPEN_MS });
      if (!sent.ok) return { ok: false, why: `the app did not open ${address}: ${sent.why}` };
      drivenByTools = !person;
      const reply = sent.reply ?? {};
      /* The other copy may have taken the line while the frame opened. */
      const taken = await otherPhoneWhy((await client.waitForHello({ timeoutMs: 0 })).hello);
      if (taken) return { ok: false, why: taken };
      if (reply.ok === false) return { ok: false, why: reply.why ?? `the app did not open ${address}` };
      if (reply.known === false)
        return { ok: false, why: reply.why ?? `the app does not know the state ${JSON.stringify(reply.state ?? "")}: its design-canvas/project/states.ts has no such entry, so it shows the default` };
      return { ok: true, route: reply.route ?? null };
    },
    /** The phone's screen in points, from the app's hello (`window`); null before the app has said hello. */
    async screen() {
      const one = await ensureServer();
      const window = (await one.waitForHello({ timeoutMs: 0 })).hello?.window;
      return window?.w > 0 && window?.h > 0 ? { w: window.w, h: window.h } : null;
    },
    async tree() {
      const tree = await ask("tree", {}, READ_MS);
      const problems = checkTree(tree);
      if (problems.length > 0) throw new Error(`the app's tree is not a tree: ${problems[0]}`);
      const red = redScreenOf(tree);
      return red ? { ...tree, appError: redScreenLine(red) } : tree;
    },
    async act({ node, action, text, keepScroll = false, hold = false } = {}) {
      if (!NODE_ACTIONS.includes(action)) return { ok: false, why: `the rn-probe driver cannot "${action}": its actions are ${NODE_ACTIONS.join(", ")}` };
      let one;
      try {
        one = await ensureServer();
      } catch (error) {
        return { ok: false, why: String(error?.message ?? error) };
      }
      /* `hold`: a hand-over the press makes (a share sheet, an alert, a link out) is said on the tree and answered as dismissed in
         the app, never shown, so the app stays in front (`handOverHeld`). */
      const params = { ...(node ? { node: { id: node.id, tag: node.tag ?? null, role: node.role ?? null, label: node.label ?? null } } : {}), action, ...(text !== undefined ? { text } : {}), ...(hold ? { hold: true } : {}) };
      /* A control below (or above) the phone's screen is scrolled into view before it is pressed, as a finger would, so the picture
         after the press shows what it changed rather than the unchanged first screen. */
      /* `keepScroll`: the explorer presses by the control's own handler and takes no picture after it, so the page stays where
         it is and the state's picture stays comparable. */
      if (action === "tap" && !keepScroll && offScreen(node, (await one.waitForHello({ timeoutMs: 0 })).hello?.window)) {
        await one.send("act", { node: params.node, action: "scroll" }, { timeoutMs: READ_MS });
        await one.send("idle", { ms: SCROLL_BEAT_MS }, { timeoutMs: SCROLL_BEAT_MS + READ_MS });
      }
      const sent = await one.send("act", params, { timeoutMs: READ_MS });
      if (!sent.ok) return { ok: false, why: sent.why };
      return sent.reply?.ok === false ? { ok: false, why: sent.reply.why ?? `the app did not ${action}` } : { ok: true };
    },
    async idle({ ms = 0 } = {}) {
      let one;
      try {
        one = await ensureServer();
      } catch (error) {
        return { ok: false, why: String(error?.message ?? error) };
      }
      const sent = await one.send("idle", { ms }, { timeoutMs: ms + READ_MS });
      if (!sent.ok) return { ok: false, why: sent.why };
      /* `idle`: whether the app had stopped committing and had nothing on its way when the wait ended (the probe's own word). */
      return sent.reply?.ok === false
        ? { ok: false, why: sent.reply.why ?? "the app did not settle" }
        : { ok: true, ...(typeof sent.reply?.idle === "boolean" ? { idle: sent.reply.idle } : {}), ...(sent.reply?.waitedOn ? { waitedOn: sent.reply.waitedOn } : {}) };
    },
    async drew({ names, scale } = {}) {
      return ask("drawn", { ...(names ? { names } : {}), ...(Number.isFinite(scale) && scale > 0 ? { scale } : {}) }, OPEN_MS);
    },
    /** The app given back to the person after an Open's presses: its rules and save guard released (the probe's `release`). */
    async release() {
      let one;
      try {
        one = await ensureServer();
      } catch (error) {
        return { ok: false, why: String(error?.message ?? error) };
      }
      const sent = await one.send("release", {}, { timeoutMs: 5000 });
      if (!sent.ok) return { ok: false, why: sent.why };
      drivenByTools = false;
      return { ok: true };
    },
    async close() {
      /* Each command is its own request, so nothing is held open. A run the tools drove gives the app back to the person; best
         effort, since an app that already left has nothing to release. */
      if (!drivenByTools || !client) return;
      drivenByTools = false;
      await client.send("release", {}, { timeoutMs: 5000 });
    },
  };
}
