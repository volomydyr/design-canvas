/**
 * design-canvas — the canvas runtime as a page script, and what one frame gives it.
 *
 *   bundleRuntime({ states, options, hostBridge }) -> { code, inputs }
 *       tool/runtime/canvas-runtime.js bundled with the project's canvas files by the skill's own esbuild into one classic
 *       script: `states` the path of design-canvas/project/states.js, `options` the DOM options `[{ name, file, at }]`
 *       (`name` = "<slug>/<question>/<option>"), `hostBridge` the path of design-canvas/project/host-bridge.js; each may be left
 *       out. `inputs` are the real paths (links resolved) of every project file in it. No app build is involved, so it works in a project
 *       with no package.json at all.
 *   runtimeScript(code, config) -> text     the script one document runs: the frame's `config` ({ storage, clock }), then the code
 *   runtimeParts({ root, canvasDir, slug, adapter }) -> { states, options, hostBridge }   what this project gives the runtime
 *
 * One frame's inputs, read the same way by the capture and by Open:
 *
 *   frameStorage(screen, settings, root)   `{ local, session }` with every value as text, the screen's keys over the project's
 *                                          (`storage` in settings.json); null when neither names any
 *   storageFiles(screen, settings, root)   the project files those values are read from, project-relative
 *   frameClock(screen, settings)           the ISO time the page believes it is: the screen's `clock`, else the project's, else null
 *   touchOf(screen, settings)              "phone" or "tablet" when that device's frames are taken by touch (`devices.<d>.touch`)
 *   touchContext(device)                   the browser context options of such a frame: isMobile, hasTouch, a user agent
 *   drawnPartsOptions(adapter, root, route) `{ stack, pageFile }` for drawn-parts.mjs: the stack's owner reader, and the file
 *                                          that draws the route's page (`adapter.pageOwner`), so raw controls outside any part
 *                                          are owned by the page
 *   atFound(shots)                         the map's `at` counts of a manifest, by frame, as `atProblems` in explore-map.mjs reads them
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { domSlots, readMap } from "./explore-map.mjs";
import { STATES_FILE } from "./pin-stamp.mjs";

export { STATES_FILE };

const TOOL_DIR = path.dirname(fileURLToPath(import.meta.url));
/** The runtime's own source. */
export const RUNTIME_FILE = path.join(TOOL_DIR, "runtime", "canvas-runtime.js");
/** What a desktop shell's preload or Tauri's commands answer in the capture's browser, project-relative. */
export const HOST_BRIDGE_FILE = "design-canvas/project/host-bridge.js";
/** A DOM option's file name in its question's folder. */
const DOM_OPTION = /^\d+-[a-z0-9-]+\.js$/;

/** The skill's own esbuild (the declaration loader uses the same one). */
const esbuild = () => createRequire(path.join(TOOL_DIR, "resolve-esbuild.cjs"))("esbuild");

export async function bundleRuntime({ states = null, options = [], hostBridge = null } = {}) {
  const lines = [`import { start } from ${JSON.stringify(RUNTIME_FILE)};`];
  if (states) lines.push(`import * as statesModule from ${JSON.stringify(states)};`);
  options.forEach((one, at) => lines.push(`import * as option${at} from ${JSON.stringify(one.file)};`));
  if (hostBridge) lines.push(`import * as bridgeModule from ${JSON.stringify(hostBridge)};`);
  const pick = (name, key) => `(${name}.${key} ?? ${name}.default?.${key})`;
  const parts = [
    states ? `states: ${pick("statesModule", "STATES")} ?? null` : "states: null",
    `options: {${options.map((one, at) => `${JSON.stringify(one.name)}: { module: option${at}, at: ${JSON.stringify(one.at)} }`).join(", ")}}`,
    hostBridge ? `hostBridge: { expose: ${pick("bridgeModule", "expose")}, tauri: ${pick("bridgeModule", "tauri")} }` : "hostBridge: null",
  ];
  lines.push(`start(window.__designCanvasRuntimeConfig || {}, { ${parts.join(", ")} });`);
  const built = await esbuild().build({
    stdin: { contents: lines.join("\n"), resolveDir: path.dirname(RUNTIME_FILE), sourcefile: "design-canvas-runtime.js", loader: "js" },
    bundle: true,
    format: "iife",
    platform: "browser",
    target: "es2020",
    write: false,
    metafile: true,
    logLevel: "silent",
    absWorkingDir: path.parse(RUNTIME_FILE).root,
  });
  const inputs = Object.keys(built.metafile.inputs)
    .filter((one) => !one.startsWith("<"))
    .map((one) => path.resolve(path.parse(RUNTIME_FILE).root, one))
    .filter((one) => one !== RUNTIME_FILE && !one.startsWith(path.join(TOOL_DIR, "runtime") + path.sep));
  return { code: built.outputFiles[0].text, inputs };
}

/** The script one document runs: the frame's config first, so the runtime finds it when it starts. */
export const runtimeScript = (code, config = {}) => `window.__designCanvasRuntimeConfig = ${JSON.stringify(config)};\n${code}`;

/**
 * What a project gives the runtime: its states file when the stack pins through the runtime, the DOM options of `slug`'s map
 * when the stack's slot is the page (`slot: "dom"`), and its host bridge whenever the file exists.
 */
export function runtimeParts({ root, canvasDir, slug, adapter }) {
  const stack = adapter?.stack ?? null;
  const states = stack?.pin === "runtime" && existsSync(path.join(root, STATES_FILE)) ? path.join(root, STATES_FILE) : null;
  const options = [];
  if (stack?.slot === "dom") {
    const { map } = readMap(canvasDir, slug);
    for (const slot of map ? domSlots(slug, map) : []) {
      const folder = path.join(canvasDir, "project", "explore", slug, slot.question);
      if (!existsSync(folder)) continue;
      for (const file of readdirSync(folder).filter((one) => DOM_OPTION.test(one)).sort())
        options.push({ name: `${slot.name}/${path.basename(file, ".js")}`, file: path.join(folder, file), at: slot.at });
    }
  }
  const hostBridge = existsSync(path.join(root, HOST_BRIDGE_FILE)) ? path.join(root, HOST_BRIDGE_FILE) : null;
  return { states, options, hostBridge };
}

/* ------------------------------------------------------------------ one frame's inputs */

const AREAS = ["local", "session"];

/**
 * The storage a frame names, merged: the project's, then the screen's own keys over it. Values as given. A screen's `storage: null`
 * is the app's first run: nothing is planted, the project's storage included.
 */
function storageOf(screen, settings) {
  const merged = { local: {}, session: {} };
  if (screen?.storage === null) return merged;
  for (const area of AREAS) Object.assign(merged[area], settings?.storage?.[area], screen?.storage?.[area]);
  return merged;
}

/** A stored value's file, absolute, checked to be inside the project and to exist. */
function valueFile(screen, area, key, value, root) {
  const named = String(value.file);
  const file = path.resolve(root, named);
  const rel = path.relative(path.resolve(root), file);
  if (rel === "" || rel.startsWith("..") || path.isAbsolute(rel)) throw new Error(`${screen.id}: storage.${area} "${key}" names ${named}, which is not inside the project`);
  if (!existsSync(file)) throw new Error(`${screen.id}: storage.${area} "${key}" names ${named}, which does not exist`);
  return file;
}

export function frameStorage(screen, settings, root) {
  const merged = storageOf(screen, settings);
  if (AREAS.every((area) => Object.keys(merged[area]).length === 0)) return null;
  const out = { local: {}, session: {} };
  for (const area of AREAS)
    for (const [key, value] of Object.entries(merged[area]))
      out[area][key] = value && typeof value === "object" ? readFileSync(valueFile(screen, area, key, value, root), "utf8") : String(value);
  return out;
}

export function storageFiles(screen, settings, root) {
  const merged = storageOf(screen, settings);
  const files = [];
  for (const area of AREAS)
    for (const [key, value] of Object.entries(merged[area]))
      if (value && typeof value === "object") files.push(path.relative(root, valueFile(screen, area, key, value, root)).split(path.sep).join("/"));
  return [...new Set(files)];
}

export const frameClock = (screen, settings) => screen?.clock ?? settings?.clock ?? null;

const TOUCH_DEVICES = ["phone", "tablet"];
export const touchOf = (screen, settings) => (TOUCH_DEVICES.includes(screen?.device) && settings?.devices?.[screen.device]?.touch === true ? screen.device : null);

/**
 * A phone's and a tablet's own browser, as a page reads it: Safari on an iPhone and on an iPad (the review phone is an iPhone),
 * so an app that tells phones apart by the user agent draws what it draws there.
 */
const USER_AGENTS = {
  phone: "Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1",
  tablet: "Mozilla/5.0 (iPad; CPU OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1",
};
export const touchContext = (device) => ({ isMobile: true, hasTouch: true, userAgent: USER_AGENTS[device] ?? USER_AGENTS.phone });

export function drawnPartsOptions(adapter, root, route) {
  const pageFile = typeof adapter?.pageOwner === "function" ? (adapter.pageOwner(root, route) ?? null) : null;
  return { stack: adapter?.stack ?? null, pageFile };
}

export const atFound = (shots) => Object.fromEntries((shots ?? []).filter((shot) => shot?.atCounts).map((shot) => [shot.screenId, shot.atCounts]));
