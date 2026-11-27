/**
 * design-canvas — app drivers: how the tools steer and read an app on a phone or tablet. The device layer (`tool/device/`) is the
 * machine (boot, install, launch, screenshot); a driver is how the app on it is opened at a frame's address, read and pressed.
 * Every native platform answers the same interface, so the capture, the explorer, Open and the device steps have one code path.
 *
 *   const driver = await openDriver({ platform, root, settings, device })
 *
 *   driver.name                                   its name, one of DRIVER_NAMES
 *   driver.prepare()                              once per run: build if stale, install, status bar, permissions, data snapshot
 *   driver.open({ address, network, press, fresh }) -> { ok, why }
 *                                                 a fresh app at the frame's address (drivers/contract.mjs), with its network
 *                                                 rules; `press` makes a second Open start fresh rather than land on a changed screen
 *   driver.tree() -> tree | null                  what is on screen now (shape below); null from a driver that reads no tree
 *                                                 (`link`: deep links only), which can open and photograph but never press
 *   driver.act({ node, action, text }) -> { ok, why }
 *                                                 tap        press the node
 *                                                 setText    replace the field's text with `text`
 *                                                 key        press the key named `text` ("Enter", "Tab"), on `node` or, with no
 *                                                            node, on whatever has the focus
 *                                                 scroll     with no `text`: bring the node into view at the top of what scrolls
 *                                                            around it (any node); with `text` "down" or "up": one page of a node
 *                                                            that offers scroll
 *                                                 focus      give the node the focus
 *   driver.idle({ ms }) -> { ok }                 a beat for the app: back when it is idle (its framework's signal) or after ms
 *   driver.drew?() -> { drew, parts, copies }     the parts the screen drew, in drawn-parts.mjs's shape, where the framework
 *                                                 keeps owners (Compose, Flutter, React Native)
 *   driver.renderPart?({ set, cell, state }) -> png   one Design System part drawn alone (Flutter's toImage)
 *   driver.screen?() -> { w, h } | null           the screen in the tree's units, so a scroll step knows a target already in view
 *   driver.close()
 *
 * The tree, in points (iOS) or dp (Android), top-left origin of the app's window:
 *
 *   { route,                                      the app's current route when it knows one, else null
 *     surfaces: [{ role, title }],                open surfaces bottom to top (sheet, alert, dialog, menu); [] when none
 *     nodes: [{ id,                               stable for one tree, unique
 *               tag,                              the platform's test id (accessibility identifier, testID, testTag,
 *                                                 semantics identifier), where the canvas's marks live too; null when none
 *               role,                             the web's role words: button, link, tab, menuitem, option, checkbox, radio,
 *                                                 switch, textbox, searchbox, combobox, spinbutton, heading, text, image,
 *                                                 list, cell, group
 *               label, value, hint,               accessible name, current value, placeholder
 *               box: { x, y, w, h },
 *               actions,                          what act() may do to it: tap, setText, key, scroll, focus
 *               enabled, selected, focused,
 *               surface }] }                      index into surfaces, null for the screen itself
 *
 * `drivers/tree.mjs` reads a tree (targets, words, claims, origins, state identity); `device-steps.mjs` runs steps over it.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { NODE_ACTIONS } from "./tree.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));

/** Every driver, by file name in this folder. */
export const DRIVER_NAMES = ["link", "xcuitest", "rn-probe", "uiautomator", "compose", "flutter", "fake"];
/** What every driver answers. `drew` and `renderPart` are optional. */
export const DRIVER_METHODS = ["prepare", "open", "tree", "act", "idle", "close"];
export const OPTIONAL_METHODS = ["drew", "renderPart", "screen"];
/** What `act` takes. */
export const ACTIONS = NODE_ACTIONS;

/** The driver a platform uses when nothing names one: today's deep links for React Native until its probe is chosen. */
const PLATFORM_DRIVERS = { "react-native": "link", ios: "xcuitest", android: "uiautomator", flutter: "flutter" };

/**
 * Which driver to open: the one named in the call (`driver`), else the one the device's settings key names (`emulator.driver`
 * for an Android emulator, `simulator.driver` otherwise), else the platform's default.
 */
export function driverNameOf({ platform, settings = {}, device = null, driver = null } = {}) {
  if (driver) return driver;
  if (platform === "web") throw new Error("a web app has no app driver: the browser is its driver");
  const android = platform === "android" || device?.kind === "android-emulator" || device?.platform === "android";
  const named = (android ? settings?.emulator?.driver : settings?.simulator?.driver) ?? null;
  if (named) return named;
  const fallback = PLATFORM_DRIVERS[platform];
  if (!fallback) throw new Error(`no app driver for the platform ${JSON.stringify(platform)}; the platforms are ${Object.keys(PLATFORM_DRIVERS).join(", ")}`);
  return fallback;
}

/** A driver's module by name, refused by name when there is no such driver or its file is not there yet. */
export async function loadDriver(name, { dir = HERE } = {}) {
  if (!DRIVER_NAMES.includes(name)) throw new Error(`there is no driver named ${JSON.stringify(name)}. The drivers are: ${DRIVER_NAMES.join(", ")}`);
  const file = path.join(dir, `${name}.mjs`);
  if (!existsSync(file)) throw new Error(`the ${name} driver is not built yet (${path.relative(dir, file)})`);
  const module = await import(pathToFileURL(file).href);
  if (typeof module.createDriver !== "function") throw new Error(`the ${name} driver has no createDriver export`);
  return module;
}

/** The driver itself when it answers every method, else a refusal naming what it lacks. */
export function checkDriver(driver, name = driver?.name ?? "app") {
  const missing = DRIVER_METHODS.filter((method) => typeof driver?.[method] !== "function");
  if (missing.length > 0) throw new Error(`the ${name} driver has no ${missing.join(", ")}`);
  for (const method of OPTIONAL_METHODS)
    if (driver[method] !== undefined && typeof driver[method] !== "function") throw new Error(`the ${name} driver's ${method} is not a function`);
  return driver;
}

/**
 * Open the app driver for this project: `{ platform, root, settings, device, driver? }` plus whatever the driver itself takes
 * (passed through whole). The driver is checked against the interface before it is handed back.
 */
export async function openDriver(ctx = {}) {
  const name = driverNameOf(ctx);
  const module = await loadDriver(name, ctx.driversDir ? { dir: ctx.driversDir } : {});
  const driver = await module.createDriver(ctx);
  return checkDriver(driver, name);
}
