/**
 * design-canvas — the xcuitest driver: an iPhone or iPad app on the iOS Simulator, opened, read and pressed through the canvas
 * driver, a UI test runner in its own small Xcode project (tool/ios/CanvasDriver/). The runner never needs the project's code: it
 * drives the installed app by its bundle id and answers commands on a local port, so the start of a test run (10 to 30 seconds)
 * is paid once per run, not once per frame.
 *
 * - Built once per Xcode build: `xcodebuild build-for-testing` into ~/Library/Caches/design-canvas/ios-driver/<build>/, again
 *   only when the runner's own files change (a stamp of their contents sits beside the build).
 * - Served per run: `xcodebuild test-without-building` on the device's simulator, with TEST_RUNNER_CANVAS_PORT,
 *   TEST_RUNNER_CANVAS_APP and TEST_RUNNER_CANVAS_TOKEN, which xcodebuild hands the runner as CANVAS_PORT, CANVAS_APP and
 *   CANVAS_TOKEN. `prepare()` starts it and waits until its port answers; `close()` tells it to quit. Given `runnerPort` (and
 *   the `runnerToken` it was started with), the driver uses a runner already listening there and leaves it running; one that
 *   does not answer is replaced by a runner of the driver's own, said in one line.
 * - One runner per snap run (`startSharedRunner`): snap starts it before its first step on the phone and hands it to every tool
 *   it runs through `DESIGN_CANVAS_RUNNER` in their environment (its port, token, app and simulator), which a driver for the same
 *   app on the same simulator takes as its `runnerPort` and `runnerToken`, so the 20 to 30 seconds a start costs are paid once.
 * - The port answers the canvas only: a token made fresh for each run goes to the runner in its environment and with every
 *   request in the X-Canvas-Token header, and the runner refuses a request without it, one a browser sent (an Origin or
 *   Sec-Fetch-Site header) and one for another host (CanvasServer.swift), so no web page drives the simulator.
 * - Open is one fresh launch with the frame's launch inputs (contract.mjs: `-designCanvasAddress`, `-designCanvasPress`,
 *   DESIGN_CANVAS_NETWORK); the app's own canvas file reads them.
 * - The tree is the app's accessibility snapshot, read by `treeOf` into the driver tree (index.mjs): the web's role words, the
 *   accessibility identifier as the node's tag, an alert, action sheet, menu or popover as an open surface; the status bar,
 *   the keyboard and scroll indicators (by their type and place, in any language) are left out, and the text inside a button
 *   that only repeats the button's name is no word of its own.
 * - Presses are at the node's center in points, as the tree's boxes are.
 *
 * Commands, as the runner takes them (CanvasDriverTests.swift has the replies): alive, launch, openurl, tap, hold, type, key,
 * swipe, tree, quit. `hold` keeps a press down at a node's center for a while, so the Design System's Pressed state is
 * photographed while it is held (system-capture-device.mjs).
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { runCommand } from "../device/index.mjs";
import { launchInputs, openRules, releaseNotice } from "./contract.mjs";
import { NODE_ACTIONS, describeNode } from "./tree.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
/** The runner's Xcode project, in the skill. */
export const DRIVER_SOURCE = path.join(HERE, "..", "ios", "CanvasDriver");
const SCHEME = "CanvasDriver";
const TEST_ID = "CanvasDriverUITests/CanvasDriverTests/testServe";

/** What the runner answers to. */
export const RUNNER_COMMANDS = ["alive", "launch", "openurl", "tap", "hold", "type", "key", "swipe", "tree", "quit"];
/** The two values xcodebuild hands the runner, without their TEST_RUNNER_ prefix. */
export const RUNNER_ENV = Object.freeze({ port: "TEST_RUNNER_CANVAS_PORT", app: "TEST_RUNNER_CANVAS_APP" });
/** The run's token, handed to the runner beside them (as CANVAS_TOKEN), and the header every request carries it in. */
export const RUNNER_TOKEN_ENV = "TEST_RUNNER_CANVAS_TOKEN";
export const RUNNER_TOKEN_HEADER = "x-canvas-token";

/** How long the runner may take to answer its first `alive`: installing and starting the runner on a booted phone. */
export const START_LIMIT_MS = 240_000;
/** How long the first build of the runner may take. */
const BUILD_LIMIT_MS = 15 * 60_000;
/** How long one command may take: a launch waits for the app to come up and settle. */
const COMMAND_LIMIT_MS = { launch: 120_000, tree: 60_000 };
/** The gap between two reads of a settling screen. */
const SETTLE_GAP_MS = 150;
/** How many swipes may bring a node into view. */
const SCROLL_TRIES = 8;

/** How many times one run starts the runner when it stops before it answers: once more after the first. */
export const STARTS = 2;

/** The environment value a run's shared runner is handed in: `{ port, token, app, udid }` as JSON (`startSharedRunner`). */
export const SHARED_RUNNER_ENV = "DESIGN_CANVAS_RUNNER";

/**
 * The shared runner handed in `env`, when it serves `app`: `{ port, token, udid }`, or null (none handed, unreadable, or for
 * another app). The simulator is checked when the driver prepares.
 */
export function sharedRunnerOf(env, app) {
  try {
    const handed = JSON.parse(env?.[SHARED_RUNNER_ENV] ?? "null");
    if (!handed || handed.app !== app || !Number.isInteger(handed.port) || handed.port <= 0 || typeof handed.token !== "string" || !handed.token) return null;
    return { port: handed.port, token: handed.token, udid: typeof handed.udid === "string" ? handed.udid : null };
  } catch {
    return null;
  }
}

const realClock = { now: () => Date.now(), sleep: (ms) => new Promise((done) => setTimeout(done, Math.max(0, ms))) };

/** The runner's xcodebuild ended before its port ever answered. */
class RunnerStopped extends Error {
  constructor(how, logText) {
    super(`the canvas driver stopped before it answered (xcodebuild exit ${how}):\n${logText}`);
    this.how = how;
  }
}

/* ------------------------------------------------------------------ commands */

const finite = (value) => typeof value === "number" && Number.isFinite(value);
const text = (value) => typeof value === "string" && value.length > 0;

/** What each command needs, checked before anything is sent: a reason, or null. */
const NEEDS = {
  alive: () => null,
  tree: () => null,
  quit: () => null,
  launch: ({ app, args, env }) => {
    if (app !== undefined && typeof app !== "string") return "launch app is a bundle id";
    if (args !== undefined && !(Array.isArray(args) && args.every((one) => typeof one === "string"))) return "launch args are strings";
    if (env !== undefined && !(env && typeof env === "object" && !Array.isArray(env) && Object.values(env).every((one) => typeof one === "string")))
      return "launch env values are strings";
    return null;
  },
  openurl: ({ url }) => (text(url) ? null : "openurl needs a url"),
  tap: ({ x, y }) => (finite(x) && finite(y) ? null : "tap needs x and y"),
  hold: ({ x, y, ms }) => (finite(x) && finite(y) && (ms === undefined || (finite(ms) && ms > 0)) ? null : "hold needs x and y, and ms above 0 when given"),
  type: ({ x, y, text: typed, clear }) => {
    if (typeof typed !== "string") return "type needs text";
    if ((x === undefined) !== (y === undefined) || (x !== undefined && !(finite(x) && finite(y)))) return "type takes x and y together";
    if (clear !== undefined && !(Number.isInteger(clear) && clear >= 0)) return "type clear is a count of characters";
    return null;
  },
  key: ({ name }) => (text(name) ? null : "key needs a name"),
  swipe: ({ x, y, toX, toY }) => ([x, y, toX, toY].every(finite) ? null : "swipe needs x, y, toX and toY"),
};

/** One command as the runner reads it: a JSON body, `cmd` first. Refused in words when the runner would refuse it. */
export function encodeCommand(cmd, params = {}) {
  if (!RUNNER_COMMANDS.includes(cmd)) throw new Error(`the canvas driver has no runner command "${cmd}"; the commands are ${RUNNER_COMMANDS.join(", ")}`);
  const why = NEEDS[cmd](params);
  if (why) throw new Error(why);
  return JSON.stringify({ cmd, ...params });
}

/** An Open: one fresh launch carrying the frame's address, press count and network rules as the app's launch inputs. */
export function openCommand({ address, network, press, person = false } = {}) {
  const { args, env } = launchInputs("ios", { address, press, network: openRules(network, person) });
  return { cmd: "launch", args, env };
}

const center = (node) => ({ x: node.box.x + node.box.w / 2, y: node.box.y + node.box.h / 2 });

/**
 * What one `act` sends, in order. `scroll` with no direction (bring a node into view) reads the screen between swipes, so the
 * driver does it itself; everything else is a fixed list.
 */
export function actCommands({ node = null, action, text: typed } = {}) {
  if (!NODE_ACTIONS.includes(action)) throw new Error(`no action "${action}": the actions are ${NODE_ACTIONS.join(", ")}`);
  if (action === "key") {
    if (!text(typed)) throw new Error("key needs the key's name as its text");
    return node ? [{ cmd: "tap", ...center(node) }, { cmd: "key", name: typed }] : [{ cmd: "key", name: typed }];
  }
  if (!node) throw new Error(`${action} needs a node`);
  if (action === "scroll" && typed === undefined) throw new Error("scroll into view reads the screen between swipes: the driver's act does it");
  if (!(node.actions ?? []).includes(action)) throw new Error(`${describeNode(node)} offers no ${action}`);
  const at = center(node);
  if (action === "tap" || action === "focus") return [{ cmd: "tap", ...at }];
  if (action === "setText") return [{ cmd: "type", ...at, text: String(typed ?? ""), clear: String(node.value ?? "").length }];
  if (typed !== "down" && typed !== "up") throw new Error(`scroll takes "down" or "up", or nothing to bring the node into view`);
  const low = node.box.y + node.box.h * 0.8;
  const high = node.box.y + node.box.h * 0.2;
  return [typed === "down" ? { cmd: "swipe", x: at.x, y: low, toX: at.x, toY: high } : { cmd: "swipe", x: at.x, y: high, toX: at.x, toY: low }];
}

/* ------------------------------------------------------------------ build and run */

/** The Xcode build from `xcodebuild -version` ("Build version 27B52"), or null. */
export function xcodeBuildOf(versionText) {
  return /Build version\s+(\S+)/.exec(String(versionText ?? ""))?.[1] ?? null;
}

/** Where the runner for one Xcode build lives. */
export function runnerDir(build, { cacheRoot = path.join(homedir(), "Library", "Caches", "design-canvas") } = {}) {
  return path.join(cacheRoot, "ios-driver", build);
}

/** The runner's build, for any simulator. */
export function buildArgs({ project, derivedData }) {
  return ["build-for-testing", "-project", project, "-scheme", SCHEME, "-destination", "generic/platform=iOS Simulator", "-derivedDataPath", derivedData];
}

/** The runner served on one simulator: its one test, which ends only when told to quit. */
export function serveArgs({ xctestrun, udid }) {
  return ["test-without-building", "-xctestrun", xctestrun, "-destination", `id=${udid}`, `-only-testing:${TEST_ID}`];
}

/** The runner's port, app and the run's token, as the environment of the xcodebuild that serves it. */
export function runnerEnv({ port, app, token }) {
  return { [RUNNER_ENV.port]: String(port), [RUNNER_ENV.app]: String(app), ...(token ? { [RUNNER_TOKEN_ENV]: String(token) } : {}) };
}

/** A token for one run of the runner: random, and safe in a header and an environment value. */
export const runnerToken = () => randomBytes(32).toString("base64url");

/** A stamp of the runner's own files: a change to any of them builds it again. */
function sourceStamp(sourceDir) {
  const hash = createHash("sha256");
  const files = [
    ...readdirSync(path.join(sourceDir, "Runner"))
      .filter((name) => name.endsWith(".swift"))
      .sort()
      .map((name) => path.join("Runner", name)),
    path.join("CanvasDriver.xcodeproj", "project.pbxproj"),
    path.join("CanvasDriver.xcodeproj", "xcshareddata", "xcschemes", `${SCHEME}.xcscheme`),
  ];
  for (const file of files) hash.update(`${file}\n`).update(readFileSync(path.join(sourceDir, file)));
  return hash.digest("hex");
}

const tail = (textOut, lines = 12) => String(textOut ?? "").trim().split("\n").slice(-lines).join("\n");

/**
 * The runner built for this Mac's Xcode, built now when it is not there or its files changed: `{ dir, xctestrun, rebuilt }`.
 * `run` is the device layer's command runner (one value per argument, no shell).
 */
export async function ensureRunner({ run = runCommand, env = process.env, cacheRoot, sourceDir = DRIVER_SOURCE, log = () => {} } = {}) {
  const version = await run("xcodebuild", ["-version"], { env, timeout: 60_000 });
  const build = version.ok ? xcodeBuildOf(version.stdout) : null;
  if (!build) throw new Error(`Xcode did not say its build (xcodebuild -version): ${tail(version.stderr || version.stdout, 2) || "no answer"}`);
  const dir = runnerDir(build, cacheRoot ? { cacheRoot } : {});
  const stamp = sourceStamp(sourceDir);
  const stampFile = path.join(dir, "stamp.json");
  const products = path.join(dir, "Build", "Products");
  const xctestrunIn = () => (existsSync(products) ? readdirSync(products).find((name) => name.startsWith(`${SCHEME}_`) && name.endsWith(".xctestrun")) : undefined);
  let stamped = null;
  try {
    stamped = JSON.parse(readFileSync(stampFile, "utf8")).source;
  } catch {
    stamped = null;
  }
  if (stamped === stamp && xctestrunIn()) return { dir, xctestrun: path.join(products, xctestrunIn()), rebuilt: false };
  log(`building the canvas driver for Xcode ${build} (once per Xcode build)`);
  mkdirSync(dir, { recursive: true });
  const built = await run("xcodebuild", [...buildArgs({ project: path.join(sourceDir, "CanvasDriver.xcodeproj"), derivedData: dir }), "-quiet"], { env, timeout: BUILD_LIMIT_MS });
  const found = xctestrunIn();
  if (!built.ok || !found) throw new Error(`the canvas driver did not build:\n${tail(`${built.stdout}\n${built.stderr}`)}`);
  writeFileSync(stampFile, `${JSON.stringify({ build, source: stamp }, null, 2)}\n`);
  return { dir, xctestrun: path.join(products, found), rebuilt: true };
}

/** A port on this Mac's loopback that nothing listens on now. */
export function freePort() {
  return new Promise((done, fail) => {
    const server = createServer();
    server.once("error", fail);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => done(port));
    });
  });
}

/* ------------------------------------------------------------------ the tree */

/** XCUITest element types that are not the app's screen: none of their words are read. */
const LEFT_OUT = new Set(["statusBar", "keyboard", "key", "scrollBar"]);
/** Element types that are an open surface over the screen, and the surface's role. */
const SURFACES = { alert: "alert", sheet: "sheet", dialog: "dialog", popover: "dialog", menu: "menu", drawer: "sheet" };
/** Element types that hold the screen and are never nodes themselves. */
const HOLDERS = new Set(["application", "window"]);
/**
 * The identifier the canvas's part in the app gives a window while an opaque window above it holds its whole frame
 * (stubs/ios/DesignCanvas.swift, `DesignCanvasOverlay.coveredWindow`): its nodes are drawn but nobody can see them, so they are
 * read as `covered` (drivers/tree.mjs).
 */
export const COVERED_WINDOW = "design-canvas-covered";
/** Bars whose own name is the system's ("Toolbar") or repeats their title: their tag is kept, their name and value are not words. */
const BARS = new Set(["toolbar", "navigationBar", "tabBar"]);
const SCROLLERS = new Set(["table", "collectionView", "outline", "scrollView", "webView"]);
/** How close to a scroll view's trailing or bottom edge its indicator lies, in points, and how much of that side it spans. */
const EDGE_POINTS = 2;
const SPAN_SHARE = 0.5;

/**
 * A scroll view's indicator, known by its type and its place rather than its name, which is in the simulator's language: an
 * element of type "other" right inside a scroll view, with a name, a value (its position) and no identifier, lying along the scroll
 * view's trailing edge (a vertical one) or its bottom edge (a horizontal one) for at least half of that side.
 */
function scrollIndicator(element, scroller) {
  if (!scroller || element.type !== "other" || given(element.identifier) || !given(element.label) || typeof element.value !== "string") return false;
  const box = element.frame ?? {};
  const outer = scroller.frame ?? {};
  const [x, y, w, h] = [box.x, box.y, box.w, box.h].map(Number);
  const [ox, oy, ow, oh] = [outer.x, outer.y, outer.w, outer.h].map(Number);
  if (![x, y, w, h, ox, oy, ow, oh].every(Number.isFinite) || !(ow > 0 && oh > 0)) return false;
  const vertical = Math.abs(x + w - (ox + ow)) <= EDGE_POINTS && w < ow / 2 && h >= oh * SPAN_SHARE;
  const horizontal = Math.abs(y + h - (oy + oh)) <= EDGE_POINTS && h < oh / 2 && w >= ow * SPAN_SHARE;
  return vertical || horizontal;
}
const ROLES = {
  button: "button",
  toolbarButton: "button",
  popUpButton: "button",
  menuButton: "button",
  disclosureTriangle: "button",
  link: "link",
  tab: "tab",
  menuItem: "menuitem",
  menuBarItem: "menuitem",
  checkBox: "checkbox",
  radioButton: "radio",
  switch: "switch",
  toggle: "switch",
  textField: "textbox",
  secureTextField: "textbox",
  textView: "textbox",
  searchField: "searchbox",
  comboBox: "combobox",
  slider: "spinbutton",
  stepper: "spinbutton",
  pickerWheel: "spinbutton",
  staticText: "text",
  image: "image",
  icon: "image",
  table: "list",
  collectionView: "list",
  outline: "list",
  cell: "cell",
  tableRow: "cell",
  outlineRow: "cell",
};
const TAPS = new Set(["button", "link", "tab", "menuitem", "checkbox", "radio", "switch", "combobox", "spinbutton", "cell"]);
const FIELDS = new Set(["textbox", "searchbox"]);

const given = (value) => (typeof value === "string" && value.length > 0 ? value : null);

/**
 * The driver tree from the runner's snapshot (CanvasSnapshot.swift). A node is an element with a name, a test id, a value or
 * something to do; the application, its windows and empty containers only hold them. A field's value is "" when it shows its
 * placeholder, which XCUITest reports as the value.
 */
/**
 * Why the runner's tree is not a picture of the app, from its reply: the app not in front (`state`, XCUIApplication's, any but
 * runningForeground: Safari, Settings or another app took over). Null when the app is in front, or when the runner does not say.
 */
export function awayOf(reply) {
  const state = typeof reply?.state === "string" ? reply.state : null;
  if (state && state !== "runningForeground") return `the app is not in front (it is ${state}): another app or the system took over the screen`;
  return null;
}

export function treeOf(snapshot) {
  const surfaces = [];
  const nodes = [];
  const walk = (element, { surface = null, inTabBar = false, inNavBar = false, scroller = null, ownLabel = null, covered = false } = {}) => {
    if (!element || typeof element !== "object") return;
    const type = String(element.type ?? "other");
    if (LEFT_OUT.has(type) || scrollIndicator(element, scroller)) return;
    const children = Array.isArray(element.children) ? element.children : [];
    const under = covered || (type === "window" && element.identifier === COVERED_WINDOW);
    if (SURFACES[type]) {
      /* A surface inside a covered window is not open on the screen anyone sees: its nodes stay on the screen, covered. */
      if (under) {
        for (const child of children) walk(child, { surface, inTabBar, inNavBar, covered: under });
        return;
      }
      surfaces.push({ role: SURFACES[type], title: given(element.label) ?? given(element.title) });
      const at = surfaces.length - 1;
      for (const child of children) walk(child, { surface: at, inTabBar, inNavBar });
      return;
    }
    /* A button's own label repeated by the text inside it is one word on the screen, the button's. */
    const repeated = type === "staticText" && ownLabel !== null && given(element.label) === ownLabel && !given(element.identifier);
    if (!HOLDERS.has(type)) {
      let role = ROLES[type] ?? "group";
      if (role === "button" && inTabBar) role = "tab";
      if (role === "text" && inNavBar) role = "heading";
      const actions = FIELDS.has(role) ? ["tap", "setText", "key", "focus"] : TAPS.has(role) ? ["tap"] : SCROLLERS.has(type) ? ["scroll"] : [];
      const bar = BARS.has(type);
      const label = bar ? null : (given(element.label) ?? given(element.title));
      const tag = given(element.identifier);
      const hint = given(element.placeholder);
      let value = !bar && typeof element.value === "string" ? element.value : null;
      if (FIELDS.has(role)) value = value === null || value === hint ? "" : value;
      if (!repeated && (label !== null || tag !== null || value !== null || actions.length > 0)) {
        const box = element.frame ?? {};
        nodes.push({
          id: `n${nodes.length}`,
          tag,
          role,
          label,
          value,
          hint,
          box: { x: Number(box.x) || 0, y: Number(box.y) || 0, w: Number(box.w) || 0, h: Number(box.h) || 0 },
          actions,
          enabled: element.enabled !== false,
          selected: element.selected === true,
          focused: element.focused === true,
          surface,
          ...(under ? { covered: true } : {}),
        });
      }
    }
    const ownName = ROLES[type] === "button" ? (given(element.label) ?? given(element.title)) : null;
    const inside = {
      surface,
      inTabBar: inTabBar || type === "tabBar",
      inNavBar: inNavBar || type === "navigationBar",
      scroller: SCROLLERS.has(type) ? element : null,
      ownLabel: ownName ?? ownLabel,
      covered: under,
    };
    for (const child of children) walk(child, inside);
  };
  walk(snapshot);
  return { route: null, surfaces, nodes };
}

/** What a still screen keeps: its surfaces and every node's words and place. Two equal reads in a row mean it has settled. */
const stillnessOf = (tree) =>
  JSON.stringify([tree.surfaces, tree.nodes.map((node) => [node.role, node.label, node.value, Math.round(node.box.x), Math.round(node.box.y), Math.round(node.box.w), Math.round(node.box.h)])]);

/** The same node in a later tree: by its tag, else by its role and name. */
const sameNode = (tree, node) => tree.nodes.find((one) => (node.tag ? one.tag === node.tag : one.role === node.role && one.label === node.label && node.label !== null));

/* ------------------------------------------------------------------ where the parts sit */

/** The Darwin notification the canvas's Swift part answers with the parts' boxes, and the file it writes them to in `tmp/`. */
export const PARTS_NOTICE = "design-canvas.parts";
export const PARTS_FILE = "design-canvas-parts.json";
/** How long the app may take to write the boxes, and the gap between two looks for the file. */
const PARTS_WAIT_MS = 3_000;
const PARTS_GAP_MS = 50;
/** Boxes kept per part on one shot (drawn-parts.mjs's cap). */
const BOXES_PER_SHOT = 24;
/** How far, in points, a box may pass the screen's edge and still count as fully on it, and how much a press must overlap to cover. */
const EDGE = 0.5;
const OVERLAP = 2;

const round2 = (value) => Math.round(Number(value) * 100) / 100;
/** The part of a box inside another, or null when they do not meet. */
const clip = (a, b) => {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const w = Math.min(a.x + a.w, b.x + b.w) - x;
  const h = Math.min(a.y + a.h, b.y + b.h) - y;
  return w > 0 && h > 0 ? { x: round2(x), y: round2(y), w: round2(w), h: round2(h) } : null;
};
const inside = (a, b, slack = 0.5) => a.x >= b.x - slack && a.y >= b.y - slack && a.x + a.w <= b.x + b.w + slack && a.y + a.h <= b.y + b.h + slack;
const overlap = (a, b) => Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) >= OVERLAP && Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) >= OVERLAP;

/**
 * One instance in the app's report as a box in points, or null when it is not drawn or not readable. A plain `[x, y, w, h]` is a
 * box the app saw drawn (a UIKit part, or a runtime from before instances carried their state); `{ box, appeared, visible }` is
 * a SwiftUI part's instance, drawn only when it has appeared and is not hidden (stubs/ios/DesignCanvas.swift
 * `DesignCanvasPartBoxes`): a tab kept mounted at opacity 0, a NavigationStack layer under the top one, a view that has gone.
 */
export function shownBox(one) {
  const numbers = Array.isArray(one) ? one : one && typeof one === "object" && Array.isArray(one.box) ? one.box : null;
  if (!numbers || numbers.length !== 4 || !numbers.every((n) => Number.isFinite(Number(n)))) return null;
  if (!Array.isArray(one) && (one.appeared === false || one.visible === false)) return null;
  const [x, y, w, h] = numbers.map(Number);
  return { x, y, w, h };
}

/**
 * The app's report of where its parts sit (`{ w, h, parts: { [name]: [instance] } }`, points; an instance as `shownBox` reads
 * it) in drawn-parts.mjs's shape and unit, picture pixels (`scale` pixels per point): `{ drew: { [name]: { boxes } } }`, with
 * `parts: { [set id]: boxes }` once a Design System exists (`names.parts`). An instance not drawn is left out first. A box is kept
 * only when the whole part is on the screen and no press of the screen's tree lies over part of it (a bar drawn over a row): a box
 * a picture can be cut to. Null for no report.
 */
export function placedDrew(report, { names = {}, tree = null, scale = 1 } = {}) {
  const px = Number(scale) > 0 ? Number(scale) : 1;
  const inPixels = (box) => ({ x: round2(box.x * px), y: round2(box.y * px), w: round2(box.w * px), h: round2(box.h * px) });
  if (!report || typeof report !== "object" || !report.parts || typeof report.parts !== "object") return null;
  const screen = { x: 0, y: 0, w: Number(report.w) || 0, h: Number(report.h) || 0 };
  const presses = (tree?.nodes ?? []).filter((node) => (node.actions ?? []).includes("tap") && node.box && node.box.w > 0 && node.box.h > 0);
  const covered = (box) => presses.some((node) => overlap(node.box, box) && !inside(node.box, box) && !inside(box, node.box));
  const drew = {};
  const parts = {};
  const designSystem = Object.keys(names.parts ?? {}).length > 0;
  for (const [name, list] of Object.entries(report.parts).sort(([a], [b]) => a.localeCompare(b))) {
    if (!Array.isArray(list)) continue;
    const shown = list.map(shownBox).filter(Boolean);
    const boxes = [];
    const all = shown
      .map(({ x, y, w, h }) => ({ x: round2(x), y: round2(y), w: round2(w), h: round2(h) }))
      .filter((box) => box.w > 0 && box.h > 0 && (screen.w <= 0 || inside(box, screen, EDGE)) && !covered(box))
      .sort((a, b) => a.y - b.y || a.x - b.x);
    for (const box of all) if (boxes.length < BOXES_PER_SHOT && !boxes.some((one) => inside(box, one, 0))) boxes.push(box);
    if (boxes.length === 0) {
      /* A part only partly on screen (a section taller than it, a bar past its edge) is no picture to cut, but it is drawn on this
         screen: its visible part, for Where It's Used. */
      const partial = shown
        .map((box) => clip(box, screen))
        .filter((box) => box && box.w > 0 && box.h > 0 && screen.w > 0)
        .slice(0, BOXES_PER_SHOT);
      if (partial.length > 0) drew[name] = { boxes: [], partial: partial.map(inPixels) };
      continue;
    }
    drew[name] = { boxes: boxes.map(inPixels) };
    if (designSystem) for (const set of names.parts?.[name] ?? []) (parts[set] ??= []).push(...boxes.map(inPixels));
  }
  return designSystem ? { drew, parts } : { drew };
}

/* ------------------------------------------------------------------ the driver */

/** The driver interface's `createDriver` (drivers/index.mjs). */
export const createDriver = (ctx) => createXcuitestDriver(ctx);

/**
 * `ctx`: `device` (the device layer, for the simulator's UDID), `settings` (the project's: `simulator.app` or `bundleId` names
 * the app), and, to override or test: `appId`, `runnerPort` and `runnerToken` (a runner already listening, left running, and
 * the token it was started with), `port` (the port to serve on, else a free one), `cacheRoot`, `sourceDir`, `env`, `run`
 * (commands), `spawn`, `clock`, `log(line)`, `startLimitMs`.
 */
export function createXcuitestDriver({
  device,
  root = null,
  settings = {},
  appId = undefined,
  runnerPort = null,
  runnerToken: givenToken = null,
  port = null,
  cacheRoot = undefined,
  sourceDir = DRIVER_SOURCE,
  env = process.env,
  run = runCommand,
  spawn: spawnImpl = spawn,
  clock = realClock,
  log = () => {},
  startLimitMs = START_LIMIT_MS,
} = {}) {
  const conf = settings?.simulator ?? {};
  const app = appId ?? conf.app ?? conf.bundleId ?? null;
  if (!app) throw new Error('the xcuitest driver needs the app\'s bundle id: "simulator": { "app": "<bundle id>" } in design-canvas/settings.json');
  /* A runner already listening: the one given, else the run's shared one for this app (`SHARED_RUNNER_ENV`). */
  let handed = runnerPort ? { port: runnerPort, token: givenToken, udid: null } : sharedRunnerOf(env, app);
  let at = handed?.port ?? null;
  let token = handed?.token ?? null;
  let child = null;
  let exited = null;
  let logFile = null;
  /* The last tree read, which `drew` reads presses from; and the app's data folder, where it writes its parts' boxes. */
  let lastTree = null;
  let dataDir = null;

  async function send(cmd, params = {}, { limitMs = COMMAND_LIMIT_MS[cmd] ?? 60_000 } = {}) {
    const body = encodeCommand(cmd, params);
    if (!at) return { ok: false, why: "the canvas driver is not running: prepare() starts it" };
    try {
      const headers = { "content-type": "application/json", ...(token ? { [RUNNER_TOKEN_HEADER]: token } : {}) };
      const reply = await fetch(`http://127.0.0.1:${at}/`, { method: "POST", headers, body, signal: AbortSignal.timeout(limitMs) });
      const answer = await reply.json();
      return answer && typeof answer === "object" ? answer : { ok: false, why: "the canvas driver answered something other than an object" };
    } catch (error) {
      return { ok: false, why: `the canvas driver did not answer on port ${at} (${error?.cause?.code ?? error?.name ?? error})` };
    }
  }

  const logTail = () => (logFile && existsSync(logFile) ? tail(readFileSync(logFile, "utf8")) : "");

  /**
   * The runner started on the device's simulator, back once its port answers. A runner that stops before it ever answers is
   * started once more by itself (`STARTS`): the simulator sometimes kills a test runner as it starts ("Test crashed with signal
   * kill before establishing connection"), most often on a phone that has just booted or a Mac short of memory, and the second
   * start goes through. A second stop is reported with the runner's log.
   */
  async function serve() {
    const built = await ensureRunner({ run, env, cacheRoot, sourceDir, log });
    const phone = await device.target();
    if (!phone.ok) throw new Error(phone.why);
    for (let start = 1; ; start += 1) {
      try {
        return await serveOnce(built, phone);
      } catch (error) {
        if (!(error instanceof RunnerStopped) || start >= STARTS) throw error;
        log(`the canvas driver's test runner stopped while starting (xcodebuild exit ${error.how}): the simulator ended it, so it is started once more`);
        child = null;
        at = null;
        token = null;
      }
    }
  }

  async function serveOnce(built, phone) {
    at = port ?? (await freePort());
    token = runnerToken();
    logFile = path.join(built.dir, `serve-${phone.id}.log`);
    const out = openSync(logFile, "w");
    child = spawnImpl("xcodebuild", serveArgs({ xctestrun: built.xctestrun, udid: phone.id }), { env: { ...env, ...runnerEnv({ port: at, app, token }) }, stdio: ["ignore", out, out] });
    closeSync(out);
    exited = new Promise((done) => child.once("exit", (code, signal) => done({ code, signal })));
    let gone = null;
    void exited.then((how) => (gone = how));
    const started = clock.now();
    while (clock.now() - started < startLimitMs) {
      if (gone) throw new RunnerStopped(gone.code ?? gone.signal, logTail());
      const alive = await send("alive", {}, { limitMs: 2_000 });
      if (alive.ok) {
        log(`canvas driver answering on port ${at} after ${Math.round((clock.now() - started) / 1000)}s`);
        return built;
      }
      await clock.sleep(1_000);
    }
    await stop();
    throw new Error(`the canvas driver did not answer on port ${at} within ${startLimitMs / 1000}s:\n${logTail()}`);
  }

  async function stop() {
    if (!child) return;
    const ending = exited;
    if (child.exitCode === null && child.signalCode === null) {
      await send("quit", {}, { limitMs: 5_000 });
      const ended = await Promise.race([ending, clock.sleep(15_000).then(() => null)]);
      if (!ended) child.kill("SIGTERM");
    }
    child = null;
    at = null;
    token = null;
  }

  async function readReply() {
    const reply = await send("tree");
    if (!reply.ok) throw new Error(reply.why ?? "the app's tree could not be read");
    return reply;
  }
  async function readTree() {
    return (await readReply()).tree;
  }

  /** Swipes the screen until the node is inside it, reading the screen between swipes. */
  async function scrollIntoView(node) {
    for (let tries = 0; tries <= SCROLL_TRIES; tries += 1) {
      const raw = await readTree();
      const tree = treeOf(raw);
      const now = sameNode(tree, node);
      if (!now) return { ok: false, why: `${describeNode(node)} is not on the screen any more` };
      const height = Number(raw?.frame?.h) || 0;
      const width = Number(raw?.frame?.w) || 0;
      if (now.box.y >= 0 && now.box.y + now.box.h <= height) return { ok: true };
      if (tries === SCROLL_TRIES) break;
      const x = width / 2;
      const below = now.box.y + now.box.h > height;
      const swiped = await send("swipe", below ? { x, y: height * 0.7, toX: x, toY: height * 0.3 } : { x, y: height * 0.3, toX: x, toY: height * 0.7 });
      if (!swiped.ok) return { ok: false, why: swiped.why };
    }
    return { ok: false, why: `${describeNode(node)} did not come into view after ${SCROLL_TRIES} swipes` };
  }

  return {
    name: "xcuitest",
    appId: app,
    /* Says where parts sit, not which controls were drawn by hand: those are read from the pictures (capture-device.mjs). */
    readsCopies: false,
    /** The runner's port, once it answers. */
    get port() {
      return at;
    },
    /** The runner this driver started and serves (`{ port, token }`), or null for one handed to it or none yet. */
    get runner() {
      return child && at ? { port: at, token } : null;
    },
    /** The runner this driver started, stopped at once without a word to it: for a process that is exiting. */
    stopNow() {
      if (child && child.exitCode === null && child.signalCode === null) child.kill("SIGTERM");
    },
    async prepare() {
      if (handed && !child) {
        /* The run's runner serves one simulator: on another, this driver starts its own. */
        const phone = handed.udid ? await device.target().catch(() => null) : null;
        const here = !handed.udid || (phone?.ok && phone.id === handed.udid);
        const alive = here ? await send("alive", {}, { limitMs: 5_000 }) : { ok: false, why: `it serves the simulator ${handed.udid}` };
        if (alive.ok) return { rebuilt: false, why: `the canvas driver already answers on port ${at}` };
        log(`the canvas driver handed to this step does not answer on port ${handed.port} (${alive.why}), so this step starts its own`);
        handed = null;
        at = null;
        token = null;
      }
      if (child) return { rebuilt: false, why: `the canvas driver already answers on port ${at}` };
      const built = await serve();
      return { rebuilt: built.rebuilt, why: built.rebuilt ? "the canvas driver was built for this Xcode" : "the canvas driver was already built for this Xcode" };
    },
    async open({ address, network, press, person = false } = {}) {
      const { cmd, ...inputs } = openCommand({ address, network, press, person });
      const reply = await send(cmd, { app, ...inputs });
      return reply.ok ? { ok: true } : { ok: false, why: reply.why ?? `the app did not open ${address}` };
    },
    async tree() {
      const reply = await readReply();
      const tree = treeOf(reply.tree);
      lastTree = tree;
      /* The app not in front, or a system alert over it, is said on the tree: its picture would not be the app's. */
      const away = awayOf(reply);
      /* A system alert the runner met (and answered) before this read: a press that raised one left the app. */
      const alert = typeof reply.alert === "string" && reply.alert ? reply.alert : null;
      return { ...tree, ...(away ? { outside: away } : {}), ...(alert ? { systemAlert: alert } : {}) };
    },
    /** The runner's snapshot as it sent it, for recording. */
    async snapshot() {
      return readTree();
    },
    async act({ node, action, text: typed } = {}) {
      if (action === "scroll" && typed === undefined && node) return scrollIntoView(node);
      let commands;
      try {
        commands = actCommands({ node, action, text: typed });
      } catch (error) {
        return { ok: false, why: error.message };
      }
      for (const { cmd, ...params } of commands) {
        const reply = await send(cmd, params);
        if (!reply.ok) return { ok: false, why: reply.why ?? `${cmd} failed` };
      }
      return { ok: true };
    },
    /**
     * The app given back to the person after an Open's presses: its save guard released, by the Open's own release notice posted
     * inside the simulator, where the canvas's Swift part listens for it. The frame's data rules stay, as on the web.
     */
    async release({ press } = {}) {
      if (press === undefined || press === null || press === "") return { ok: false, why: "an Open's release names its press" };
      const sent = await device.on(["spawn"], ["notifyutil", "-p", releaseNotice(press)]);
      return sent.ok ? { ok: true } : { ok: false, why: `the simulator did not pass the release on (${sent.why})` };
    },
    /** The app's data container on the simulator (where it writes what the canvas asks of it), or null when none is found. */
    async dataDir() {
      const found = await device.on(["get_app_container"], [app, "data"], { timeout: 30_000 });
      return found.ok && found.stdout.trim() ? found.stdout.trim() : null;
    },
    /** A press held down at the node's center for `ms` milliseconds, then let go; the reply comes when it is let go. */
    async hold({ node, ms = 700 } = {}) {
      if (!node?.box) return { ok: false, why: "a hold names a node with a box" };
      const reply = await send("hold", { ...center(node), ms });
      return reply.ok ? { ok: true } : { ok: false, why: reply.why ?? "hold failed" };
    },
    /** A link opened in the app, as the app's own URL scheme takes it. */
    async openUrl(url) {
      const reply = await send("openurl", { url });
      return reply.ok ? { ok: true } : { ok: false, why: reply.why };
    },
    /** Back when two reads of the screen 150 ms apart agree, or when `ms` has passed. */
    async idle({ ms = 0 } = {}) {
      const until = clock.now() + ms;
      let last = null;
      for (;;) {
        const now = stillnessOf(treeOf(await readTree()));
        if (now === last || clock.now() >= until) return { ok: true };
        last = now;
        await clock.sleep(SETTLE_GAP_MS);
      }
    },
    /**
     * Where the Design System's parts sit on the screen now, as drawn-parts.mjs records it (`placedDrew`): the app is asked by a
     * Darwin notification and answers in its data folder. `marked` is the hash of the parts the canvas wrapped (ios/part-lines.mjs),
     * so a run knows which pictures were taken before a part was wrapped. Null when the app wrote nothing (a build from before the
     * parts were wrapped, or no part on screen).
     */
    async drew({ names = null, scale = 1 } = {}) {
      dataDir ??= await (async () => {
        const found = await device.on(["get_app_container"], [app, "data"], { timeout: 30_000 });
        return found.ok && found.stdout.trim() ? found.stdout.trim() : null;
      })();
      if (!dataDir) return null;
      const file = path.join(dataDir, "tmp", PARTS_FILE);
      rmSync(file, { force: true });
      const sent = await device.on(["spawn"], ["notifyutil", "-p", PARTS_NOTICE]);
      if (!sent.ok) throw new Error(`the simulator did not pass the parts request on (${sent.why})`);
      let report = null;
      for (const until = clock.now() + PARTS_WAIT_MS; clock.now() < until; await clock.sleep(PARTS_GAP_MS)) {
        try {
          report = JSON.parse(readFileSync(file, "utf8"));
          break;
        } catch {
          /* Not written yet. */
        }
      }
      if (!report) {
        /* The container moves when the app is installed again: asked again next time. */
        dataDir = null;
        return null;
      }
      const placed = placedDrew(report, { names: names ?? {}, tree: lastTree, scale });
      if (!placed) return null;
      const marked = root ? (await import("../ios/part-lines.mjs")).markedHash(path.join(root, "design-canvas")) : null;
      return { ...placed, ...(marked ? { marked } : {}) };
    },
    async close() {
      await stop();
    },
  };
}

/**
 * The one runner of a run (snap.mjs): started on the simulator the settings name, for the app they name, and handed to every
 * tool the run starts through `SHARED_RUNNER_ENV`. Returns `{ value, port, stop, stopNow }` (`value` is what the environment
 * carries), or throws when it cannot start; the tools then start their own as before.
 */
export async function startSharedRunner({ device, settings, root = null, env = process.env, log = () => {}, ...rest } = {}) {
  const { [SHARED_RUNNER_ENV]: _handed, ...own } = env;
  const driver = createXcuitestDriver({ device, settings, root, env: own, log, ...rest });
  await driver.prepare();
  const phone = await device.target();
  const runner = driver.runner;
  if (!runner || !phone?.ok) {
    await driver.close();
    throw new Error(phone?.ok === false ? phone.why : "the canvas driver did not start");
  }
  return {
    value: JSON.stringify({ port: runner.port, token: runner.token, app: driver.appId, udid: phone.id }),
    port: runner.port,
    stop: () => driver.close(),
    stopNow: () => driver.stopNow(),
  };
}
