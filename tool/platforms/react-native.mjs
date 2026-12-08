/**
 * design-canvas — the React Native adapter (Expo and bare React Native), loaded by `adapterFor` (platforms/index.mjs) for every
 * project `platformOf` calls "react-native". With this file in the skill a React Native app runs the device path: the device
 * explorer and capture through the app driver its settings name (`simulator.driver`, `emulator.driver`; `link` when none), and
 * the component index reads React Native's raw controls.
 *
 *   capabilities    what the platform can do: device capture and explorer; the slot, the network rules, aborted saves and the
 *                   Design System only once the skill ships the canvas's part inside the app (`IN_APP`), so a skill without it
 *                   offers exactly what today's Expo path offered
 *   routeFiles      Expo Router's route files (`app/` or `src/app/`): `(group)` folders and `index` leave the address, `_layout`,
 *                   `_sitemap`, `+not-found`, `+html`, `+api` and the canvas's own `design-canvas/` routes are no pages, `[id]`
 *                   and `[...rest]` are dynamic, a platform file (`about.ios.tsx`) is its route once. Bare React Native (no
 *                   Expo Router) has no route files: its routes are the screens its navigators declare, as the app last said
 *                   them in its hello (`design-canvas/generated/rn-routes.json`, written by the rn-probe driver)
 *   rawControls     the web tags and React Native's own controls (`Pressable`, `TextInput`, `Switch`, `Modal`, ...), from
 *                   lang/raw-controls.mjs, by job
 *   option          today's: `<n>-<name>.tsx` options and the React registry `generated/explore.tsx`, which an Expo Router
 *                   option route and the canvas's part inside the app both read
 *   installPlan     what the canvas puts into the app (below)
 *   prepare         before a run: Metro's status, then, for an app driven by the rn-probe driver, its hello on the app channel
 *
 * The install plan, per piece the app needs:
 *
 *   an exploration     the Expo Router option route (`<app>/design-canvas/explore/[slug]/[question]/[option].tsx`), the same text
 *                      today's install wrote, and the registry's starter; a bare app's options are drawn by the canvas's part
 *   the canvas's part  `CanvasNative` (`stubs/rn/canvas-native.tsx`, kept up to date), when the skill ships it with the native
 *                      specimen it imports and the app needs it: a screen declares a state (the part is the state pin), a set
 *                      is declared (it shows the specimen), or the settings drive the app with rn-probe. Marked lines put it in
 *                      the app: its import, the states file's pin function's import, and the element
 *                      (`<CanvasNative pin={pinCanvasState} />`) beside the root navigator inside the providers (Expo Router's
 *                      root `_layout`), or inside the `NavigationContainer` with the app's navigation ref (bare). Beside it,
 *                      every file it imports: the port file's placeholder (the server writes the real port), the registry's
 *                      starter, the native specimen in the kit (`system-specimen.native.tsx`; `project/system.tsx` is the
 *                      installer's own starter), the RN slot for an exploration, and the React Native states file
 *                      (`stubs/rn/states.starter.ts`, exporting `pinCanvasState`) in place of a states file nobody has written
 *                      in yet. A states file the team wrote is kept: without its pin function the part is mounted unpinned,
 *                      with a to-do
 *   to-dos             a declared state that cannot be pinned is never silent: no part in the skill, or a canvas that reaches
 *                      frames by deep links (which leave the state out), each prints what to do
 *   new settings       an app that runs in Expo Go gets Expo Go's link and the link driver (deep links), until the rn-probe
 *                      driver is proved in Expo Go; an existing canvas keeps its settings
 *
 * Expo Go or a development build (`runtimeOf`): the settings first (an app id that is not Expo Go's names a development build or
 * a built app; an `exp://` link base names Expo Go), then the app's packages (`expo-dev-client` means a development build, no
 * `expo` a built app, else Expo Go). The rn-probe driver starts the app that way.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { deviceFor, deviceKindOf } from "../device/index.mjs";
import { RAW_CONTROLS } from "../lang/raw-controls.mjs";
import { canvasServerUrl, channelClient, serverPortText } from "../server/app-channel.mjs";
import { platformOf } from "../stack.mjs";

const SKILL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

/** The files of the canvas's part inside a React Native app, by skill path. */
export const IN_APP = Object.freeze({
  probe: "stubs/rn/canvas-native.tsx",
  slot: "stubs/rn/canvas-slot.tsx",
  specimen: "core/system-specimen.native.tsx",
  states: "stubs/rn/states.starter.ts",
});
const ships = (skill, rel) => existsSync(path.join(skill, rel));
/* The part imports the native specimen, so it can be installed only where the skill ships both. */
const PROBE = ships(SKILL, IN_APP.probe) && ships(SKILL, IN_APP.specimen);
const SPECIMEN = PROBE;

/** Expo Go's app id on each phone. */
export const EXPO_GO = Object.freeze({ ios: "host.exp.Exponent", android: "host.exp.exponent" });
const METRO_PORT = 8081;
const CANVAS_PART = "design-canvas/project/canvas-native";
const STATES_FILE = "design-canvas/project/states";
const LOCAL = "design-canvas:local";
/** The function a React Native states file exports for the part to pin a state with. */
const PIN = "pinCanvasState";

/* ------------------------------------------------------------------ the project's facts */

const readJson = (file) => {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
};
const posix = (rel) => rel.split(path.sep).join("/");
const posixRelative = (from, to) => {
  const rel = posix(path.relative(from, to));
  return rel.startsWith(".") ? rel : `./${rel}`;
};

/** The app's own folder: the project, or its workspace one folder down (`appDir` of `platformOf`), and that folder's name. */
function appOf(root) {
  let found = null;
  try {
    found = platformOf(root);
  } catch {
    found = null;
  }
  const appDir = found?.appDir && found.appDir !== "." ? found.appDir : "";
  return { appRoot: path.join(root, appDir), appDir, expoRouter: Boolean(found?.expoRouter) };
}

/** The app's packages (dependencies and devDependencies) and its scripts. */
function packageOf(appRoot) {
  const pkg = readJson(path.join(appRoot, "package.json")) ?? {};
  return { deps: { ...(pkg.devDependencies ?? {}), ...(pkg.dependencies ?? {}) }, scripts: pkg.scripts ?? {} };
}

/**
 * Where Metro serves the bundle: the link base's host and port when it names them, else a `--port` in the scripts, else 8081.
 * The settings' `metroPort` comes before all of them (`runtimeOf`).
 */
function metroOf(link, scripts) {
  const named = /^[a-z][\w+.-]*:\/\/([^/:]+):(\d{2,5})/i.exec(link ?? "");
  if (named && /^exp:/i.test(link)) {
    const host = named[1];
    /* Metro listens on every address of the Mac, so a loopback or a LAN address is checked on the loopback; a tunnel is not. */
    const local = /^(?:localhost|127(?:\.\d{1,3}){3}|\[?::1\]?|10\.0\.2\.2|\d{1,3}(?:\.\d{1,3}){3})$/.test(host);
    return { host, port: Number(named[2]), local };
  }
  const text = ["start", "ios", "android", "dev"].map((key) => String(scripts[key] ?? "")).join(" ");
  const port = Number(/(?:^|\s)--port(?:\s+|=)(\d{2,5})\b/.exec(text)?.[1] ?? /\bRCT_METRO_PORT=(\d{2,5})\b/.exec(text)?.[1] ?? METRO_PORT);
  return { host: "127.0.0.1", port, local: true };
}

/**
 * How the app runs on the phone, and how a driver starts it:
 *
 *   { kind: "expo-go" | "dev-client" | "built", appId, start: { link } | { launch } | null, metro: { host, port, local }, why }
 *
 * `start.link` is opened (Expo Go's link to the project's bundle; a development build's link that loads it from Metro);
 * `start.launch` names the app to start (a built app loads its bundle from Metro itself). `start` is null when the app's id is
 * needed and nothing names it: `why` then says where to write it. `platform` is the device: "ios" (default) or "android".
 */
export function runtimeOf({ root, settings = {}, platform = "ios" } = {}) {
  const android = platform === "android";
  const key = android ? "emulator" : "simulator";
  const conf = settings?.[key] ?? {};
  const { appRoot } = appOf(root);
  const { deps, scripts } = packageOf(appRoot);
  const expo = Boolean(deps.expo);
  const devClient = Boolean(deps["expo-dev-client"]);
  const config = readJson(path.join(appRoot, "app.json"))?.expo ?? {};
  /* A trailing slash is dropped from a link base, never the two of a bare scheme (`shop://`). */
  const link = typeof conf.linkBase === "string" ? conf.linkBase.replace(/([^:/])\/+$/, "$1") : null;
  const expoLink = Boolean(link && /^exp:\/\//i.test(link));
  const given = conf.bundleId ?? conf.app ?? conf.appId ?? null;
  const givenOwn = given && given !== EXPO_GO.ios && given !== EXPO_GO.android ? given : null;
  /* A port the settings give (`metroPort`) wins: Metro started by hand on another port says so nowhere in the scripts. */
  const metro = Number.isInteger(conf.metroPort) ? { host: "127.0.0.1", port: conf.metroPort, local: true } : metroOf(link, scripts);

  let kind;
  let reason;
  if (givenOwn) {
    /* A development build is one with expo-dev-client: any other Expo app with its own id is a built app, started by its id,
       never by a link (a link the phone has not approved raises iOS's "Open in" prompt, which nothing can press). */
    kind = expo && devClient ? "dev-client" : "built";
    reason = "the settings name its app id";
  } else if (expoLink) {
    kind = "expo-go";
    reason = "the settings' link base is Expo Go's";
  } else if (link) {
    kind = expo && devClient ? "dev-client" : "built";
    reason = "the settings' link base is the app's own scheme";
  } else if (!expo) {
    kind = "built";
    reason = "no expo among its packages";
  } else if (devClient) {
    kind = "dev-client";
    reason = "expo-dev-client is among its packages";
  } else {
    kind = "expo-go";
    reason = "no expo-dev-client among its packages";
  }

  const ownId = givenOwn ?? (android ? config.android?.package : config.ios?.bundleIdentifier) ?? null;
  const appId = kind === "expo-go" ? EXPO_GO[android ? "android" : "ios"] : ownId;
  const schemeOf = (value) => /^([a-z][\w+.-]*):\/\//i.exec(value ?? "")?.[1] ?? null;
  const scheme = (!expoLink && schemeOf(link)) || (Array.isArray(config.scheme) ? config.scheme[0] : config.scheme) || null;
  const bundle = `http://127.0.0.1:${metro.port}`;
  let start = null;
  if (kind === "expo-go") start = { link: expoLink ? link.replace(/\/--$/, "") : `exp://127.0.0.1:${metro.port}` };
  else if (kind === "dev-client") start = scheme ? { link: `${scheme}://expo-development-client/?url=${encodeURIComponent(bundle)}` } : appId ? { launch: appId } : null;
  else start = appId ? { launch: appId } : scheme ? { link: `${scheme}://` } : null;

  const what = { "expo-go": "the app runs in Expo Go", "dev-client": "the app runs in a development build", built: "the app is a built React Native app" }[kind];
  const missing = start ? "" : `; name the app's id: "app" under "${key}" in design-canvas/settings.json`;
  return { kind, appId, start, metro, why: `${what} (${reason})${missing}` };
}

/** Does a settings file drive the app with the rn-probe driver (on either device)? */
const drivenByProbe = (settings) => [settings?.simulator, settings?.emulator].some((conf) => conf?.driver === "rn-probe");

/* ------------------------------------------------------------------ routes */

const ROUTE_EXT = /\.(tsx|ts|jsx|js)$/;
/** A route file's platform: none is everywhere; `.web` is no phone's. The order a phone prefers them in, iOS first. */
const PLATFORM_RANK = { "": 0, ios: 1, native: 2, android: 3 };

/** Expo Router's folder in an app: `src/app` when it is there and `app` is not (as today's option route finds it), else `app`. */
const expoAppFolder = (appRoot) => (existsSync(path.join(appRoot, "src", "app")) && !existsSync(path.join(appRoot, "app")) ? path.join("src", "app") : "app");

/** Expo Router's routes of one app folder: `[{ route, file, dynamic }]`, files relative to `appRoot`, sorted by route. */
function expoRouteFiles(appRoot) {
  const folder = expoAppFolder(appRoot);
  const byRoute = new Map();
  const walk = (dir, segments) => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (entry.name.startsWith(".") || entry.name === "node_modules") continue;
      if (entry.isDirectory()) {
        /* The canvas's own option route is no page of the app. */
        if (segments.length === 0 && entry.name === "design-canvas") continue;
        walk(path.join(dir, entry.name), /^\(.*\)$/.test(entry.name) ? segments : [...segments, entry.name]);
        continue;
      }
      if (!ROUTE_EXT.test(entry.name)) continue;
      let stem = entry.name.replace(ROUTE_EXT, "");
      const suffix = /\.(ios|android|native|web)$/.exec(stem)?.[1] ?? "";
      if (suffix === "web") continue;
      stem = stem.slice(0, stem.length - (suffix ? suffix.length + 1 : 0));
      if (stem === "_layout" || stem === "_sitemap" || stem.startsWith("+") || stem.endsWith("+api")) continue;
      const parts = stem === "index" ? segments : [...segments, stem];
      const route = `/${parts.join("/")}`;
      const file = posix(path.relative(appRoot, path.join(dir, entry.name)));
      const rank = PLATFORM_RANK[suffix];
      const before = byRoute.get(route);
      if (before && before.rank <= rank) continue;
      byRoute.set(route, { route, file, dynamic: parts.some((part) => /^\[.+\]$/.test(part)), rank });
    }
  };
  walk(path.join(appRoot, folder), []);
  return [...byRoute.values()].sort((a, b) => (a.route < b.route ? -1 : a.route > b.route ? 1 : 0)).map(({ route, file, dynamic }) => ({ route, file, dynamic }));
}

/** Where the routes a bare app's navigators declared are kept (written by the rn-probe driver from the app's hello). */
export const ROUTES_RECORD = path.join("design-canvas", "generated", "rn-routes.json");

/** The canvas folder at or above `from` (an app one folder down in a monorepo keeps it at the project's top), or null. */
function canvasRootOf(from) {
  let at = path.resolve(from);
  for (let up = 0; up < 4; up += 1) {
    if (existsSync(path.join(at, "design-canvas"))) return at;
    const parent = path.dirname(at);
    if (parent === at) break;
    at = parent;
  }
  return null;
}

/** A bare app's routes as its navigation state named them, `[{ route, file: null, dynamic }]`: a screen that takes params is dynamic. */
function navigationRoutes(root) {
  const top = canvasRootOf(root);
  const record = top ? readJson(path.join(top, ROUTES_RECORD)) : null;
  return (Array.isArray(record?.routes) ? record.routes : [])
    .filter((one) => typeof one?.route === "string" && one.route.startsWith("/"))
    .map((one) => ({ route: one.route, file: null, dynamic: Boolean(one.params) }));
}

/** The app's routes (see the header), files named from `root`. */
function routeFiles(root) {
  const { appRoot, appDir, expoRouter } = appOf(root);
  if (!expoRouter) return navigationRoutes(root);
  const prefix = appDir ? `${posix(appDir)}/` : "";
  return expoRouteFiles(appRoot).map((one) => ({ ...one, file: `${prefix}${one.file}` }));
}

/* ------------------------------------------------------------------ the raw table */

/** React Native's raw controls with the web tags (a web tag in a React Native file still counts), by job: `{ job: [names] }`. */
function rawByJob() {
  const out = {};
  for (const [name, job] of Object.entries({ ...RAW_CONTROLS.web, ...RAW_CONTROLS["react-native"] })) (out[job] ??= []).push(name);
  return out;
}

/* ------------------------------------------------------------------ the canvas's lines in the root layout */

const IMPORT_LINE = /^(?:import\s.*|\}\s*from\s.*)["'];?\s*$/;
const indentOf = (line, fallback) => /^\s*/.exec(line ?? "")?.[0] || fallback;
/** The element line, with its mark right after it: a space there would be a text child, which React Native refuses outside a Text. */
const elementLine = (indent, props = "") => `${indent}<CanvasNative${props ? ` ${props}` : ""} />{/* ${LOCAL} */}`;
const importLine = (importPath) => `import { CanvasNative } from "${importPath}"; // ${LOCAL}`;
const pinImportLine = (statesPath) => `import { ${PIN} } from "${statesPath}"; // ${LOCAL}`;
/** The element's props: the states file's pin first, then what a bare app's container names. */
const propsOf = (pin, more = []) => [pin ? `pin={${PIN}}` : null, ...more].filter(Boolean).join(" ");

/**
 * The text with the imports added after its last import (a multi-line one included), or at the top when it has none: the part,
 * then the states file's pin function when `statesPath` names it.
 */
function withImport(lines, importPath, statesPath = null) {
  let at = -1;
  lines.forEach((line, index) => {
    if (IMPORT_LINE.test(line)) at = index;
  });
  if (at < 0) while (/^\s*["']use \w+["'];?\s*$/.test(lines[at + 1] ?? "")) at += 1;
  lines.splice(at + 1, 0, importLine(importPath), ...(statesPath ? [pinImportLine(statesPath)] : []));
  return lines.join("\n");
}

/** The root navigator of an Expo Router layout, on a line of its own; `<Stack.Screen` is a screen of it, not it. */
const NAVIGATOR = /^\s*<(?:Stack|Slot|Tabs|Drawer|NativeTabs|JsStack)(?=[\s/>]|$)/;

/**
 * An Expo Router root layout with the canvas's part added beside the root navigator, inside the element that holds it (the app's
 * providers), or null when the navigator holds no line of its own inside another element (`return <Stack />;`). With
 * `statesPath` the part is handed the states file's pin function.
 */
export function withExpoLine(text, importPath, statesPath = null) {
  const lines = text.split("\n");
  const at = lines.findIndex((line) => NAVIGATOR.test(line));
  if (at < 0) return null;
  let before = at - 1;
  while (before >= 0 && lines[before].trim() === "") before -= 1;
  /* The line before ends an opening tag (`<ThemeProvider value={theme}>`) or a sibling (`<StatusBar />`, `</Header>`): the
     navigator sits inside an element, so a line beside it is one more child of it. `return (` or an arrow is no element. */
  const previous = before >= 0 ? lines[before].trim() : "";
  if (!previous.endsWith(">") || previous.endsWith("=>")) return null;
  lines.splice(at, 0, elementLine(indentOf(lines[at], ""), propsOf(Boolean(statesPath))));
  return withImport(lines, importPath, statesPath);
}

/**
 * A bare app's file with the canvas's part added as the first child of its `NavigationContainer`, handed the container's `ref`
 * (as `navigation`) and `linking` when the container names them, or null when there is no container with children. With
 * `statesPath` the part is handed the states file's pin function too.
 */
export function withBareLine(text, importPath, statesPath = null) {
  const lines = text.split("\n");
  const at = lines.findIndex((line) => /^\s*<NavigationContainer(?=[\s>]|$)/.test(line));
  if (at < 0) return null;
  let end = -1;
  for (let index = at; index < Math.min(lines.length, at + 30); index += 1) {
    const line = lines[index].trim();
    if (line.endsWith("/>")) return null;
    if (line.endsWith(">") && !line.endsWith("=>")) {
      end = index;
      break;
    }
  }
  if (end < 0) return null;
  const tag = lines.slice(at, end + 1).join(" ");
  const ref = /\bref=\{([^{}]+)\}/.exec(tag)?.[1]?.trim();
  const linking = /\blinking=\{([^{}]+)\}/.exec(tag)?.[1]?.trim();
  const props = propsOf(Boolean(statesPath), [ref ? `navigation={${ref}}` : null, linking ? `linking={${linking}}` : null]);
  lines.splice(end + 1, 0, elementLine(indentOf(lines[end + 1], `${indentOf(lines[at], "")}  `), props));
  return withImport(lines, importPath, statesPath);
}

const SOURCE_EXTS = ["tsx", "jsx", "js", "ts"];
/** The file that holds the app's root: Expo Router's root `_layout`, or a bare app's `App` with its `NavigationContainer`. */
function rootFileOf(appRoot, expoRouter) {
  if (expoRouter) {
    const folder = expoAppFolder(appRoot);
    const found = SOURCE_EXTS.map((ext) => path.join(folder, `_layout.${ext}`)).find((rel) => existsSync(path.join(appRoot, rel)));
    return found ?? path.join(folder, "_layout.tsx");
  }
  const candidates = ["", "src"].flatMap((dir) => SOURCE_EXTS.map((ext) => path.join(dir, `App.${ext}`))).filter((rel) => existsSync(path.join(appRoot, rel)));
  const holds = candidates.find((rel) => /<NavigationContainer\b/.test(readFileSync(path.join(appRoot, rel), "utf8")));
  return holds ?? candidates[0] ?? "App.tsx";
}

/* ------------------------------------------------------------------ the install plan */

/** The text of today's Expo Router option route at `target` (option-lint.mjs `nativeOptionRoute`, which writes it). */
function optionRouteText(skill, target, canvasDir) {
  const spec = posix(path.relative(path.dirname(target), path.join(canvasDir, "generated", "explore")));
  return readFileSync(path.join(skill, "stubs", "expo-design-canvas-explore-option.tsx"), "utf8").replace(/from "(?:\.\.\/)+design-canvas\/generated\/explore"/, `from ${JSON.stringify(spec)}`);
}

/**
 * The settings a new canvas starts with: Expo Go's link, with no driver named, so it is reached by deep links (the link driver)
 * until the rn-probe driver is proved in Expo Go; else none.
 */
function newSettings(root) {
  const runtime = runtimeOf({ root, settings: {} });
  if (runtime.kind !== "expo-go") return {};
  return { simulator: { linkBase: `exp://127.0.0.1:${runtime.metro.port}/--` } };
}

/** Does a states file's text export the pin function the part is handed? */
const exportsPin = (text) => new RegExp(`\\bexport\\s+(?:async\\s+)?(?:function\\s+|const\\s+|let\\s+)${PIN}\\b|\\bexport\\s*\\{[^}]*\\b${PIN}\\b`).test(text ?? "");

/**
 * The project's states file as the part needs it: `{ file, pin }`. `file` is the plan's entry that writes the React Native
 * starter, when the file is not there yet or is still a starter nobody wrote in (the installer's own, or this one); null when the
 * team's file is kept. `pin` is whether the part can be handed `pinCanvasState`.
 */
function statesFor(root, skill) {
  const at = path.join(root, `${STATES_FILE}.ts`);
  let text = null;
  try {
    text = readFileSync(at, "utf8");
  } catch {
    text = null;
  }
  const starters = [path.join(skill, "stubs", "project-states.starter.ts"), path.join(skill, IN_APP.states)].map((file) => {
    try {
      return readFileSync(file, "utf8");
    } catch {
      return null;
    }
  });
  if (!ships(skill, IN_APP.states)) return { file: null, pin: exportsPin(text) };
  if (text === null || starters.includes(text)) return { file: { path: `${STATES_FILE}.ts`, from: IN_APP.states, overwrite: true }, pin: true };
  return { file: null, pin: exportsPin(text) };
}

function installPlan(ctx) {
  const { root, skill, needs = {}, settings = null, fresh = false } = ctx;
  const { appRoot, appDir, expoRouter } = appOf(root);
  const canvasDir = ctx.canvasDir ?? path.join(root, "design-canvas");
  const prefix = appDir ? `${posix(appDir)}/` : "";
  /* The part imports the native specimen: a skill without it cannot install the part. */
  const probe = ships(skill, IN_APP.probe) && ships(skill, IN_APP.specimen);
  const specimen = probe;
  const settingsNow = fresh ? newSettings(root) : (settings ?? {});
  const byProbe = drivenByProbe(settingsNow);
  const files = [];
  const localLines = [];
  const todo = [];
  const starter = { path: "design-canvas/generated/explore.tsx", from: path.join("stubs", "generated-explore.starter.tsx"), overwrite: false };

  if (needs.explore && expoRouter) {
    const folder = expoAppFolder(appRoot);
    if (existsSync(path.join(appRoot, folder))) {
      const target = path.join(appRoot, folder, "design-canvas", "explore", "[slug]", "[question]", "[option].tsx");
      files.push({ path: posix(path.relative(root, target)), text: optionRouteText(skill, target, canvasDir) });
    }
  }
  if (needs.explore && !expoRouter && !probe)
    todo.push("a question map exists, and this React Native app has no Expo Router, so its options are drawn by the canvas's part inside the app, which this skill does not have yet");

  const part = probe && (needs.pin || needs.specimen || byProbe);
  if (part) {
    files.push({ path: `${CANVAS_PART}.tsx`, from: IN_APP.probe });
    files.push({ path: "design-canvas/generated/canvas-server.ts", text: serverPortText(0), overwrite: false });
    if (needs.explore && ships(skill, IN_APP.slot)) files.push({ path: "design-canvas/project/canvas-slot.tsx", from: IN_APP.slot });
    const states = statesFor(root, skill);
    if (states.file) files.push(states.file);
    const rel = rootFileOf(appRoot, expoRouter);
    const from = path.dirname(path.join(appRoot, rel));
    const importPath = posixRelative(from, path.join(root, CANVAS_PART));
    const statesPath = states.pin ? posixRelative(from, path.join(root, STATES_FILE)) : null;
    localLines.push({
      file: `${prefix}${posix(rel)}`,
      has: /\bCanvasNative\b/,
      add: (text) => (expoRouter ? withExpoLine(text, importPath, statesPath) : withBareLine(text, importPath, statesPath)),
      todo:
        `add the canvas's part by hand, ${expoRouter ? "beside the root navigator and inside the providers" : "inside the NavigationContainer"}, each line marked: ` +
        `${importLine(importPath)}${statesPath ? `, ${pinImportLine(statesPath)}` : ""} and ${elementLine("", propsOf(Boolean(statesPath)))}`,
    });
    if (!states.pin && needs.pin)
      todo.push(
        `${STATES_FILE}.ts exports no ${PIN}, so the canvas's part in the app cannot pin a state: export ${PIN}(id) returning { known } from it ` +
          `(${IN_APP.states} in the skill shows the shape), then hand it to the part on its marked line, <CanvasNative pin={${PIN}} />, with its import marked too`,
      );
  }
  if (needs.explore || part) files.push(starter);

  if (needs.pin && !probe) todo.push("a screen declares a state, and this skill has no React Native part for the app yet, so a frame that names a state shows the screen as it opens");
  if (needs.pin && probe && !byProbe)
    todo.push(
      'a screen declares a state, and design-canvas/settings.json reaches frames by deep links, which leave the state out: set "driver": "rn-probe" under "simulator" (and under "emulator" when the app runs there too), so the canvas\'s part in the app pins it',
    );
  if (needs.specimen && !specimen)
    todo.push("project/system.tsx declares a set, and this skill has no React Native specimen for the app yet, so system-capture.mjs has nothing to photograph");
  if (fresh && !settingsNow.simulator) {
    const runtime = runtimeOf({ root, settings: {} });
    if (!runtime.start) todo.push(`design-canvas/settings.json: ${runtime.why}`);
  }

  return {
    files,
    localLines,
    todo,
    settings: fresh ? settingsNow : {},
    kit: ["types.ts", "system.ts", ...(part && specimen ? [path.basename(IN_APP.specimen)] : [])],
  };
}

/* ------------------------------------------------------------------ prepare */

/**
 * Before a run (snap, round, explore-round): Metro must be serving the bundle, or every picture would be Expo's error screen; for an
 * app the rn-probe driver steers, the line says whether the app has said hello on the app channel. Never builds: Metro serves.
 * `ctx.fetch` replaces the network for tests.
 */
async function prepare(ctx = {}) {
  const fetching = ctx.fetch ?? globalThis.fetch;
  const settings = ctx.settings ?? {};
  const platform = deviceKindOf(settings, ctx.platform ?? "react-native");
  const runtime = runtimeOf({ root: ctx.root, settings, platform });
  const { appRoot } = appOf(ctx.root);
  const expo = Boolean(packageOf(appRoot).deps.expo);
  const { port, host, local } = runtime.metro;
  const parts = [];
  if (local) {
    let running = false;
    try {
      const answer = await fetching(`http://127.0.0.1:${port}/status`, { signal: AbortSignal.timeout(3000) });
      running = answer.ok && (await answer.text()).includes("packager-status:running");
    } catch {
      running = false;
    }
    const start = `${expo ? "npx expo start" : "npx react-native start"}${port === METRO_PORT ? "" : ` --port ${port}`}`;
    if (!running) return { rebuilt: false, error: `Metro is not running on port ${port}: start it in the app's folder with ${start}, then run this again` };
    parts.push(`Metro is running on port ${port}`);
  } else parts.push(`Metro is reached at ${host}, which is not checked from here`);
  parts.push(runtime.why.replace(/ \(.*$/, ""));
  /* The project's own iOS Simulator, when the settings ask for one (`simulator.own`), made on the first run before the explorer
     and the capture open anything; without the setting nothing is made. */
  if (platform === "ios" && ctx.canvasDir) {
    const { ownOrShared } = await import("../device/own-simulator.mjs");
    const appIds = [runtime.appId, ...Object.values(settings.phoneApps ?? {}).map((app) => app?.simulator?.bundleId)].filter(Boolean);
    const own = await ownOrShared({ root: ctx.root, canvasDir: ctx.canvasDir, settings, device: ctx.device ?? deviceFor(settings, "ios"), appIds });
    if (own.line) parts.push(own.line);
  }
  if (drivenByProbe(settings)) {
    const url = canvasServerUrl(ctx.root);
    const status = url ? await channelClient({ url, fetch: fetching }).waitForHello({ timeoutMs: 0 }) : null;
    const where = { "expo-go": "in Expo Go", "dev-client": "in its development build", built: "as a built app" }[runtime.kind];
    if (!status || status.ok === false) parts.push("the canvas server is not running yet: the rn-probe driver starts it");
    else if (status.hello) {
      const hello = status.hello;
      const size = hello.window ? `, ${hello.window.w}x${hello.window.h} points` : "";
      parts.push(`the app is connected to the canvas server (${hello.app ?? "an app"} on ${hello.platform ?? platform}${size})`);
    } else parts.push(`no app is connected to the canvas server yet: the first frame starts it ${where}`);
  }
  return { rebuilt: false, why: parts.join("; ") };
}

/* ------------------------------------------------------------------ the adapter */

export default {
  capabilities: {
    capture: "device",
    explorer: "device",
    slot: ships(SKILL, IN_APP.slot),
    page: true,
    specimen: SPECIMEN,
    system: SPECIMEN,
    openProof: "device",
    network: PROBE ? "runtime" : "none",
    abortsWrites: PROBE,
  },
  /* Today's option files and React registry (`writeOptionRegistry` in explore-map.mjs writes it when `registry` is null). */
  option: { ext: ".tsx", registry: null },
  routeFiles,
  rawControls: rawByJob(),
  installPlan,
  prepare,
};
