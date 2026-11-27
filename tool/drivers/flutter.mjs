/**
 * design-canvas — the Flutter app driver: a Flutter app on the iPhone simulator or the Android emulator, steered and read from
 * inside the app through its Dart VM service. The same code serves both phones, because every press and every reading goes
 * through the app; only the picture (device.screenshot) and the launch differ, and those belong to the device layer.
 *
 * How the app is reached. The person (or an agent) runs the app once from the canvas's own entrypoint, which needs no edit to
 * the app's files:
 *
 *   flutter run -d <device> -t design-canvas/flutter/canvas_main.dart \
 *     --pid-file design-canvas/rounds/flutter.pid --vmservice-out-file design-canvas/rounds/vm-service.txt
 *
 * `flutter run` writes the VM service's address to the one file and its own process id to the other. The driver reads the
 * address, opens a WebSocket to it (Node's own WebSocket, no dependency) and speaks the VM service's JSON-RPC. The canvas never
 * starts a Flutter build itself: it takes minutes, and a missing app is said in one line with the command above.
 *
 * Hot reload and hot restart are signals to that `flutter run` process: SIGUSR1 reloads the changed Dart files into the running
 * app (seconds; how a round's option files arrive), SIGUSR2 restarts it, which also resets what lives outside the widget tree.
 * The pid is signalled only while ps says it is still that flutter run (`flutterRunMatches`); a pid file left behind by one that
 * ended is dropped, since its pid may belong to another program by now.
 *
 * The wire, between this file and stubs/flutter/design_canvas.dart (the in-app half; the two change together). Every extension
 * runs on the isolate that registered `ext.designCanvas.open`; every parameter is a string, as the VM service requires, lists and
 * objects as JSON. Each answers one JSON object.
 *
 *   ext.designCanvas.open   { address, press?, network?, allow?, fresh }  -> { ok, why?, known?, route? }
 *                           holds the pinned state, rebuilds the app's root (every State below starts again), applies the network
 *                           rules (`allow`: address parts a write may still reach, from the settings' allowWrites), navigates,
 *                           then marks the root `canvas-pinned` (or `canvas-pinned:unknown` when the states file lacks the state)
 *   ext.designCanvas.tree   -> { route, scale, nodes: [{ id, parent, identifier, label, value, hint, rect: [l, t, r, b], flags,
 *                                                       actions, role, scope?, route? }] }
 *                           semantics nodes in paint order, rects in logical pixels on the whole window; `flags` and `actions` are
 *                           Flutter's names; `role` the SemanticsRole name; on a node that scopes a route, `scope` (page, dialog,
 *                           sheet, menu) and `route` (one number per route) when the app could tell which route it is
 *   ext.designCanvas.act    { id?, action, text? }                        -> { ok, why? }
 *                           action: tap, setText, focus, showOnScreen, scrollUp, scrollDown, key (text Enter or Tab)
 *   ext.designCanvas.where  -> { route, idle, reassembled, session, blocked }
 *                           idle: no frame scheduled and none running; reassembled counts hot reloads; session changes on every
 *                           start, so a hot restart is told apart; blocked lists the writes the in-app rules aborted
 *   ext.designCanvas.drew   { root, names?, raw }                         -> { scale, items, raw }
 *                           items: each project widget instance on screen { name, at, defined, rect, props, root, in, by }; raw:
 *                           each framework control the project's code created { type, at, rect, by }
 *   ext.designCanvas.part   { set, variant, state, name?, props?, scale } -> { png (base64), scale } | { missing }
 *   ext.designCanvas.release { press? }                                   -> { ok }
 *                           the app's save guard released after an Open's presses: saves reach the backend again, the frame's
 *                           data rules stay, as on the web
 *                           one Design System part drawn alone with toImage, in one column (default, pressed, focused, hover,
 *                           disabled, dark, large text); `missing` when the part cannot show that column
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { readFileSync, rmSync } from "node:fs";
import path from "node:path";

import { drewRecord } from "../drawn-parts.mjs";
import { jobOf } from "../components.mjs";
import { runCommand } from "../device/index.mjs";
import { launchInputs, openRules, parseCanvasAddress, specimenOf } from "./contract.mjs";

/** The extensions the in-app file registers, by what the driver uses each for. */
export const EXTENSIONS = Object.freeze({
  open: "ext.designCanvas.open",
  tree: "ext.designCanvas.tree",
  act: "ext.designCanvas.act",
  where: "ext.designCanvas.where",
  drew: "ext.designCanvas.drew",
  part: "ext.designCanvas.part",
  release: "ext.designCanvas.release",
});

/** Where the canvas's entrypoint and `flutter run`'s two files sit when the settings name no others (project-settings.mjs). */
export const DEFAULT_TARGET = "design-canvas/flutter/canvas_main.dart";
export const DEFAULT_VM_SERVICE = "design-canvas/rounds/vm-service.txt";
export const DEFAULT_PID_FILE = "design-canvas/rounds/flutter.pid";

/**
 * Framework controls by the job they do, in the words `copies` uses (drawn-parts.mjs RAW_JOBS): one of these written by a
 * screen's own code, or by a part whose job is another, is a hand-drawn copy the Design System could replace.
 */
export const RAW_WIDGETS = Object.freeze({
  ElevatedButton: "button",
  FilledButton: "button",
  OutlinedButton: "button",
  TextButton: "button",
  MaterialButton: "button",
  RawMaterialButton: "button",
  CupertinoButton: "button",
  TextField: "text field",
  TextFormField: "text field",
  CupertinoTextField: "text field",
  DropdownButton: "select",
  DropdownButtonFormField: "select",
  DropdownMenu: "select",
  AlertDialog: "dialog",
  SimpleDialog: "dialog",
  Dialog: "dialog",
  CupertinoAlertDialog: "dialog",
  DataTable: "table",
  Table: "table",
});

/** Boxes kept per part and per job on one shot, and hand-overs per component: the web's numbers (drawn-parts.mjs). */
const BOXES_PER_SHOT = 24;
const HANDED_PER_SHOT = 8;

const realClock = { now: () => Date.now(), sleep: (ms) => new Promise((resolve) => setTimeout(resolve, Math.max(0, ms))) };
const seconds = (ms) => `${ms / 1000} s`;

/* ------------------------------------------------------------------ addresses and the run command */

/** This machine, by name: the only place a VM service the canvas talks to may be (flutter run forwards a device's to it). */
const isLoopback = (hostname) => hostname === "localhost" || hostname === "[::1]" || /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(hostname);

/**
 * The WebSocket address of the VM service from what `flutter run --vmservice-out-file` wrote (`http://127.0.0.1:<port>/<token>=/`):
 * the same host and token, `ws:` for `http:`, ending in `/ws`. A `ws://` address is taken as written. Only an address on this
 * machine is taken: a settings file that names another host would have the canvas take that host's answers as the app's.
 */
export function vmServiceUrl(text) {
  const given = String(text ?? "").trim();
  if (!given) throw new Error("there is no VM service address: the file flutter run writes is empty");
  if (!/^(?:wss?|https?):\/\//i.test(given)) throw new Error(`not a VM service address: ${JSON.stringify(given)}`);
  let url;
  try {
    url = new URL(given);
  } catch {
    throw new Error(`not a VM service address: ${JSON.stringify(given)}`);
  }
  if (!isLoopback(url.hostname.toLowerCase()))
    throw new Error(`the VM service address ${JSON.stringify(given)} is not on this machine: the canvas reaches the app only through 127.0.0.1, ::1 or localhost`);
  if (/^wss?:$/.test(url.protocol)) return given;
  const where = url.pathname.endsWith("/") ? url.pathname : `${url.pathname}/`;
  return `${url.protocol === "https:" ? "wss:" : "ws:"}//${url.host}${where}ws`;
}

/** A device id as `flutter devices` lists it: a UDID, a serial, a name. Nothing a shell reads as more than a word once quoted. */
const DEVICE_ID = /^[A-Za-z0-9][\w .:()-]{0,99}$/;
/** One word for a shell: as it is when it holds only plain characters, else in single quotes. */
const shellWord = (word) => (/^[\w.:/=@%+,-]+$/.test(word) ? word : `'${word.replace(/'/g, "'\\''")}'`);

/** The project's files for the driver: the entrypoint, the VM service address file and the pid file, absolute. */
function filesOf({ root, settings = {}, vmService, pidFile }) {
  const base = root ?? process.cwd();
  return {
    target: settings?.flutter?.target ?? path.join(base, DEFAULT_TARGET),
    vmService: vmService ?? settings?.flutter?.vmService ?? path.join(base, DEFAULT_VM_SERVICE),
    pidFile: pidFile ?? settings?.flutter?.pidFile ?? path.join(base, DEFAULT_PID_FILE),
  };
}

/**
 * The one command that runs the app for the canvas, with paths from the project root: the device the settings name for the phone
 * the driver works on (the iPhone simulator by default; the emulator's when the device layer is Android), else a placeholder.
 */
export function flutterRunCommand({ root, settings = {}, device = null, vmService, pidFile } = {}) {
  const base = root ?? process.cwd();
  const files = filesOf({ root: base, settings, vmService, pidFile });
  const conf = (device?.platform === "android" ? settings?.emulator : settings?.simulator) ?? {};
  const key = ["device", "serial", "avd"].find((one) => conf[one] != null) ?? null;
  const named = key ? conf[key] : null;
  if (named != null && (typeof named !== "string" || !DEVICE_ID.test(named)))
    throw new Error(
      `design-canvas/settings.json: the ${device?.platform === "android" ? "emulator" : "simulator"}'s ${key} ${JSON.stringify(named)} is not a device id: write the id \`flutter devices\` lists (letters, digits, spaces and . : ( ) - _ only)`,
    );
  const id = named && named !== "booted" ? shellWord(named) : "<device id from `flutter devices`>";
  const rel = (file) => shellWord(path.relative(base, file) || file);
  return `flutter run -d ${id} -t ${rel(files.target)} --pid-file ${rel(files.pidFile)} --vmservice-out-file ${rel(files.vmService)}`;
}

/* ------------------------------------------------------------------ the tree */

const has = (node, flag) => (node.flags ?? []).includes(flag);
const text = (value) => (typeof value === "string" && value.length > 0 ? value : null);
const round = (value) => Math.round(value * 100) / 100;

/** The web's role word for one semantics node. A tappable node with no role of its own presses like a button. */
function roleOf(node) {
  const role = node.role ?? "none";
  if (has(node, "isTextField")) return role === "comboBox" ? "combobox" : "textbox";
  if (role === "comboBox") return "combobox";
  if (role === "spinButton") return "spinbutton";
  if (has(node, "isLink")) return "link";
  if (role === "tab") return "tab";
  if (role === "menuItem" || role === "menuItemCheckbox" || role === "menuItemRadio") return "menuitem";
  if (has(node, "hasToggledState")) return "switch";
  if (has(node, "hasCheckedState")) return has(node, "isInMutuallyExclusiveGroup") ? "radio" : "checkbox";
  if (has(node, "isButton") || has(node, "isKeyboardKey")) return "button";
  if ((node.actions ?? []).includes("tap")) return "button";
  if (has(node, "isHeader")) return "heading";
  if (has(node, "isImage")) return "image";
  if (role === "list") return "list";
  if (role === "listItem" || role === "cell") return "cell";
  return text(node.label) || text(node.value) ? "text" : "group";
}

/** Flutter's semantics actions as the driver's: a scroll in any direction is `scroll`; a text field also takes keys. */
function actionsOf(node) {
  const out = [];
  const add = (action) => {
    if (!out.includes(action)) out.push(action);
  };
  for (const action of node.actions ?? []) {
    if (action === "tap") add("tap");
    else if (action === "setText") add("setText");
    else if (action === "focus") add("focus");
    else if (/^scroll(?:Up|Down|Left|Right|ToOffset)$/.test(action)) add("scroll");
  }
  if (has(node, "isTextField")) add("key");
  return out;
}

/** The surface word for a route scope the app could not name: its semantics role, a dialog when it says nothing. */
const SURFACE_ROLES = { alertDialog: "alert", dialog: "dialog", menu: "menu", menuBar: "menu" };

/**
 * The app's semantics nodes as the driver tree (drivers/index.mjs). Every route that is not a page is an open surface, bottom to
 * top in paint order, titled by the label that names it; a node sits on the surface of the nearest route scope around it. A
 * hidden node is left out, and so is one that says nothing and does nothing (no label, value, hint, test id or action).
 */
export function flutterTree(raw) {
  const nodes = raw?.nodes ?? [];
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const surfaces = [];
  const surfaceOfRoute = new Map();
  const surfaceOfNode = new Map();
  for (const node of nodes) {
    if (!has(node, "scopesRoute") || node.scope === "page") continue;
    const key = node.route ?? `node:${node.id}`;
    if (!surfaceOfRoute.has(key)) {
      surfaceOfRoute.set(key, surfaces.length);
      surfaces.push({ role: node.scope ?? SURFACE_ROLES[node.role] ?? "dialog", title: null });
    }
    const at = surfaceOfRoute.get(key);
    surfaceOfNode.set(node.id, at);
    if (surfaces[at].title === null && text(node.label)) surfaces[at].title = node.label;
  }
  const surfaceFor = (node) => {
    for (let at = node, guard = 0; at && guard < 10_000; at = byId.get(at.parent), guard += 1) if (surfaceOfNode.has(at.id)) return surfaceOfNode.get(at.id);
    return null;
  };
  const out = [];
  for (const node of nodes) {
    if (has(node, "isHidden")) continue;
    const actions = actionsOf(node);
    if (!text(node.label) && !text(node.value) && !text(node.hint) && !text(node.identifier) && actions.length === 0) continue;
    const [l, t, r, b] = node.rect ?? [0, 0, 0, 0];
    out.push({
      id: String(node.id),
      tag: text(node.identifier),
      role: roleOf(node),
      label: text(node.label),
      value: text(node.value),
      hint: text(node.hint),
      box: { x: round(l), y: round(t), w: round(r - l), h: round(b - t) },
      actions,
      enabled: has(node, "hasEnabledState") ? has(node, "isEnabled") : true,
      selected: has(node, "isSelected") || has(node, "isChecked") || has(node, "isToggled"),
      focused: has(node, "isFocused"),
      surface: surfaceFor(node),
    });
  }
  return { route: text(raw?.route), surfaces, nodes: out };
}

/* ------------------------------------------------------------------ acting */

/**
 * A driver action as the semantics action the app performs, or `{ why }`. Flutter names a scroll by where the content moves, so
 * one page further down a list is `scrollUp`. A key is Enter (the focused field's done action) or Tab (the next focus).
 */
export function semanticsActionOf({ action, text: given } = {}) {
  if (action === "tap" || action === "focus") return { action };
  if (action === "setText") return { action, text: String(given ?? "") };
  if (action === "scroll") {
    if (given === undefined || given === null) return { action: "showOnScreen" };
    if (given === "down") return { action: "scrollUp" };
    if (given === "up") return { action: "scrollDown" };
    return { why: `a Flutter app scrolls "down" or "up", not ${JSON.stringify(given)}` };
  }
  if (action === "key") {
    if (given === "Enter" || given === "Tab") return { action, text: given };
    return { why: `a Flutter app presses only Enter and Tab, not ${JSON.stringify(given ?? "")}` };
  }
  return { why: `the Flutter driver has no action ${JSON.stringify(action ?? "")}` };
}

/* ------------------------------------------------------------------ what the screen drew */

const inside = (a, b) => a.x >= b.x && a.y >= b.y && a.x + a.w <= b.x + b.w && a.y + a.h <= b.y + b.h;
const byPlace = (a, b) => a.y - b.y || a.x - b.x;

/** A path the app reported (a `file:` address, or absolute under the root) as the project-relative path a shot keeps. */
function projectPath(file, root) {
  if (!file) return null;
  let at = String(file).replace(/:\d+(?::\d+)?$/, "");
  if (at.startsWith("file://")) at = decodeURIComponent(new URL(at).pathname);
  if (root && path.isAbsolute(at)) {
    const rel = path.relative(root, at);
    return rel.startsWith("..") ? null : rel.split(path.sep).join("/");
  }
  return at;
}

/**
 * The app's drawn widgets as a shot keeps them (drawn-parts.mjs): `drew`, every project widget on screen with its boxes in
 * picture pixels, biggest first in `v` with what the screen handed it, and the component that wrote it in `by`; then, once a
 * Design System exists (`names.parts` has sets), `parts` by set and `copies` by job. A part's file comes from the source index
 * (`names.fileOf`) and, when that has none, from the app (the file its build writes widgets in).
 */
export function drewOf(raw, { names = null, root = null } = {}) {
  const scale = Number(raw?.scale) > 0 ? Number(raw.scale) : 1;
  const boxOf = ([l, t, r, b] = [0, 0, 0, 0]) => ({ x: Math.round(l * scale), y: Math.round(t * scale), w: Math.round((r - l) * scale), h: Math.round((b - t) * scale) });
  const items = (raw?.items ?? []).map((item) => ({ ...item, box: boxOf(item.rect) }));
  const area = (item) => item.box.w * item.box.h;

  const drew = {};
  const defined = {};
  for (const item of [...items].sort((a, b) => area(b) - area(a))) {
    const entry = (drew[item.name] ??= { boxes: [], root: item.root ?? null, by: [] });
    if (!entry.root && item.root) entry.root = item.root;
    if (item.by && entry.by.length < 6 && !entry.by.includes(item.by)) entry.by.push(item.by);
    const file = projectPath(item.defined, root);
    if (file && !defined[item.name]) defined[item.name] = [file];
    if (entry.boxes.length >= BOXES_PER_SHOT || entry.boxes.some((kept) => inside(item.box, kept))) continue;
    entry.boxes.push({ ...item.box, ...(item.in ? { in: item.in } : {}) });
    const handed = item.props && Object.keys(item.props).length > 0 ? item.props : null;
    if (!handed) continue;
    const list = (entry.v ??= []);
    const sig = JSON.stringify([handed, item.in ?? null]);
    const seen = list.find((one) => one.sig === sig);
    if (seen) seen.n += 1;
    else if (list.length < HANDED_PER_SHOT) list.push({ sig, p: handed, n: 1, b: { ...item.box }, ...(item.in ? { in: item.in } : {}) });
  }
  for (const entry of Object.values(drew)) {
    entry.boxes.sort(byPlace);
    if (!entry.root) delete entry.root;
    for (const one of entry.v ?? []) delete one.sig;
  }
  const fileOf = { ...defined, ...(names?.fileOf ?? {}) };
  const out = { drew: drewRecord(drew, fileOf) };

  const setsOf = names?.parts ?? {};
  if (Object.keys(setsOf).length === 0) return out;
  const parts = {};
  for (const item of items)
    for (const set of setsOf[item.name] ?? []) {
      const list = (parts[set] ??= []);
      if (list.length < BOXES_PER_SHOT && !list.some((kept) => inside(item.box, kept))) list.push(item.box);
    }
  for (const list of Object.values(parts)) list.sort(byPlace);
  /* The job of a project widget: its set's, else what its name says. A raw control drawn by a part of the same job is how that
     part is built, never a copy. */
  const jobOfWidget = (name) => (setsOf[name] ?? []).map((set) => names?.jobs?.[set]).find(Boolean) ?? jobOf(name);
  const copies = {};
  for (const one of raw?.raw ?? []) {
    const job = RAW_WIDGETS[one.type];
    if (!job || (one.by && jobOfWidget(one.by) === job)) continue;
    const list = (copies[job] ??= []);
    const box = boxOf(one.rect);
    if (list.length < BOXES_PER_SHOT && !list.some((kept) => inside(box, kept))) list.push({ ...box, ...(one.by ? { by: one.by } : {}) });
  }
  for (const list of Object.values(copies)) list.sort(byPlace);
  return { ...out, parts, copies };
}

/** The specimen `renderPart` draws from, made from the Design System's sets (drivers/contract.mjs). */
export { specimenOf };

/** The signal a running flutter run is sent: SIGUSR1 reloads, SIGUSR2 restarts; 0 only asks whether the pid is alive. */
const killProcess = (pid, name) => process.kill(pid, name);

/* ------------------------------------------------------------------ the flutter run process */

/**
 * Whether a process's command line is the flutter run the canvas started: a flutter tool's `run` with the canvas's entrypoint
 * as its target (`-t`, `--target`), named as given (relative to the project, or absolute). A pid file outlives its process, and
 * the pid can be taken by any program of the same user, whom SIGUSR1 would end.
 */
export function flutterRunMatches(command, { root, target }) {
  const text = String(command ?? "");
  if (!/flutter/i.test(text) || !/\srun(?:\s|$)/.test(text)) return false;
  const names = new Set([target, path.relative(root, target), `./${path.relative(root, target)}`]);
  const asked = [...text.matchAll(/(?:^|\s)(?:-t|--target)(?:=|\s+)(\S+)/g)].map((found) => found[1]);
  return asked.some((one) => names.has(one) || names.has(path.resolve(root, one)));
}

/** A process's command line, read with ps (one value per argument, no shell), or null when there is no such process. */
export async function processCommandOf(pid, { run = runCommand } = {}) {
  const read = await run("ps", ["-ww", "-p", String(pid), "-o", "command="], { timeout: 10_000 });
  const line = String(read?.stdout ?? "").trim();
  return read?.ok && line ? line : null;
}

/* ------------------------------------------------------------------ the driver */

/** The driver interface's `createDriver` (drivers/index.mjs). */
export const createDriver = (ctx) => createFlutterDriver(ctx);

/**
 * `ctx`: `root` and `settings` (read for the three files and the device id of the run command), `device` (the device layer, for
 * its platform only: the driver itself photographs nothing), `names` (drawnPartNames' shape, or an async function giving it) and
 * `specimen` (`{ [set]: { name, variants: { [variant]: props } } }`, which widget each Design System variant is). To override:
 * `vmService`, `pidFile`, `clock`, `signal(pid, name)` (process.kill), `processCommand(pid)` (the process's command line, by
 * default read with ps when the signal is process.kill; a test's own `signal` reaches no process and is not asked), `WebSocket`,
 * and the limits `callTimeoutMs`, `connectLimitMs` (the canvas's extensions to appear), `reloadLimitMs`, `restartLimitMs`.
 */
export function createFlutterDriver({
  root = process.cwd(),
  settings = {},
  device = null,
  names = null,
  specimen = null,
  vmService,
  pidFile,
  clock = realClock,
  signal = killProcess,
  processCommand = signal === killProcess ? processCommandOf : null,
  WebSocket: Socket = globalThis.WebSocket,
  callTimeoutMs = 20_000,
  connectLimitMs = 30_000,
  reloadLimitMs = 30_000,
  restartLimitMs = 60_000,
} = {}) {
  const files = filesOf({ root, settings, vmService, pidFile });
  const command = () => flutterRunCommand({ root, settings, device, vmService: files.vmService, pidFile: files.pidFile });
  const rel = (file) => path.relative(root, file) || file;

  let socket = null;
  let url = null;
  let isolate = null;
  let nextId = 1;
  const pending = new Map();

  const failAll = (why) => {
    for (const [, waiting] of pending) {
      clearTimeout(waiting.timer);
      waiting.reject(new Error(why));
    }
    pending.clear();
  };

  /** The address flutter run wrote, as a WebSocket address; a missing file is an app not running for the canvas. */
  function addressNow() {
    if (/^(?:wss?|https?):\/\//i.test(files.vmService)) return vmServiceUrl(files.vmService);
    let written;
    try {
      written = readFileSync(files.vmService, "utf8");
    } catch {
      throw new Error(`the Flutter app is not running for the canvas (no ${rel(files.vmService)}): start it with\n  ${command()}`);
    }
    return vmServiceUrl(written);
  }

  async function connect() {
    if (socket) return socket;
    url = addressNow();
    if (typeof Socket !== "function") throw new Error("this Node has no WebSocket: the Flutter driver needs Node 22 or later");
    socket = await new Promise((resolve, reject) => {
      let open;
      try {
        open = new Socket(url);
      } catch (error) {
        reject(error);
        return;
      }
      const timer = setTimeout(() => {
        open.close();
        reject(new Error(`no answer within ${seconds(callTimeoutMs)}`));
      }, callTimeoutMs);
      open.addEventListener("open", () => {
        clearTimeout(timer);
        resolve(open);
      });
      open.addEventListener("error", (event) => {
        clearTimeout(timer);
        reject(new Error(event?.error?.message ?? event?.message ?? "the connection was refused"));
      });
    }).catch((error) => {
      socket = null;
      throw new Error(
        `the Flutter app's VM service does not answer at ${url} (${error.message}): the app was stopped after it wrote ${rel(files.vmService)}. Start it again with\n  ${command()}`,
      );
    });
    socket.addEventListener("message", (event) => {
      let message;
      try {
        message = JSON.parse(typeof event.data === "string" ? event.data : Buffer.from(event.data).toString("utf8"));
      } catch {
        return;
      }
      const waiting = message?.id !== undefined ? pending.get(message.id) : null;
      if (!waiting) return;
      pending.delete(message.id);
      clearTimeout(waiting.timer);
      if (message.error) {
        const details = message.error.data?.details;
        const error = new Error(`${waiting.method} failed: ${message.error.message}${details ? ` (${details})` : ""}`);
        error.code = message.error.code;
        error.details = details ?? "";
        waiting.reject(error);
      } else waiting.resolve(message.result ?? {});
    });
    socket.addEventListener("close", () => {
      socket = null;
      isolate = null;
      failAll("the Flutter app's VM service closed the connection (the app stopped)");
    });
    return socket;
  }

  async function call(method, params = {}) {
    const open = await connect();
    const id = nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`${method}: no answer within ${seconds(callTimeoutMs)}`));
      }, callTimeoutMs);
      pending.set(id, { method, resolve, reject, timer });
      open.send(JSON.stringify({ jsonrpc: "2.0", id, method, params }));
    });
  }

  /** The isolate the canvas's extensions are registered on, read once; null when none has them yet. */
  async function isolateOnce() {
    const vm = await call("getVM");
    for (const one of vm.isolates ?? []) {
      const read = await call("getIsolate", { isolateId: one.id }).catch(() => null);
      if (read?.type === "Isolate" && (read.extensionRPCs ?? []).includes(EXTENSIONS.open)) return one.id;
    }
    return null;
  }

  /** The canvas's isolate, waited for while the app's main is still starting. */
  async function findIsolate() {
    const started = clock.now();
    for (;;) {
      const found = await isolateOnce();
      if (found) return (isolate = found);
      if (clock.now() - started >= connectLimitMs)
        throw new Error(
          `the Flutter app runs without the canvas's entrypoint (no ${EXTENSIONS.open} on any isolate after ${seconds(connectLimitMs)}): start it with\n  ${command()}`,
        );
      await clock.sleep(200);
    }
  }

  /** A call to the isolate that no longer exists (a restart from the terminal) or is reloading is tried once more. */
  const isolateGone = (error) => [105, 108].includes(error?.code) || (error?.code === -32602 && /isolate/i.test(`${error.details} ${error.message}`));

  /** One extension, every parameter a string, its answer without the service's own keys. */
  async function ext(name, params = {}) {
    const strings = {};
    for (const [key, value] of Object.entries(params)) if (value !== undefined && value !== null) strings[key] = typeof value === "string" ? value : JSON.stringify(value);
    const once = async () => {
      if (!isolate) await findIsolate();
      const { type, method, ...answer } = await call(name, { isolateId: isolate, ...strings });
      return answer;
    };
    try {
      return await once();
    } catch (error) {
      if (!isolateGone(error)) throw error;
      isolate = null;
      if (error.code === 108) await clock.sleep(500);
      return once();
    }
  }

  /** The flutter run process from its pid file, or why it cannot be signalled. A pid another program took is dropped. */
  async function runningPid() {
    let pid;
    try {
      pid = Number.parseInt(readFileSync(files.pidFile, "utf8").trim(), 10);
    } catch {
      return { ok: false, why: `no ${rel(files.pidFile)}: start the app with --pid-file, as in\n  ${command()}` };
    }
    if (!Number.isInteger(pid) || pid <= 0) return { ok: false, why: `${rel(files.pidFile)} holds no process id: start the app again with\n  ${command()}` };
    try {
      signal(pid, 0);
    } catch {
      return { ok: false, why: `the flutter run process ${pid} in ${rel(files.pidFile)} is not running: start it again with\n  ${command()}` };
    }
    if (processCommand && !flutterRunMatches(await processCommand(pid), { root, target: files.target })) {
      rmSync(files.pidFile, { force: true });
      return {
        ok: false,
        why: `the process ${pid} in ${rel(files.pidFile)} is not the flutter run the canvas started (it ended and its pid went to another program), so it was not signalled and the pid file was dropped: start it again with\n  ${command()}`,
      };
    }
    return { ok: true, pid };
  }

  /** Which widget a Design System variant is, from the specimen map (`given`, else the driver's); nothing when it has no entry for it. */
  function partOf(set, variant, given = null) {
    const entry = (given ?? specimen)?.[set];
    const props = entry?.variants?.[variant];
    return entry?.name ? { name: entry.name, ...(props !== undefined ? { props } : {}) } : {};
  }

  return {
    name: "flutter",
    /** The isolate the driver talks to now, for tests and messages. */
    isolateId: () => isolate,
    /** The command that starts the app for the canvas. */
    runCommand: command,

    async prepare() {
      await connect();
      await findIsolate();
      return { rebuilt: false, why: "the running app is reached through its VM service; changed Dart files reach it by hot reload" };
    },

    async open({ address, network, press, fresh = false, person = false } = {}) {
      try {
        parseCanvasAddress(address);
      } catch (error) {
        return { ok: false, why: error.message };
      }
      const { params } = launchInputs("flutter", { address, press, network: openRules(network, person) });
      const allow = settings?.allowWrites?.length ? settings.allowWrites : undefined;
      try {
        return await ext(EXTENSIONS.open, { ...params, allow, fresh: String(Boolean(fresh)) });
      } catch (error) {
        return { ok: false, why: error.message };
      }
    },

    async tree() {
      return flutterTree(await ext(EXTENSIONS.tree));
    },

    async act({ node, action, text: given } = {}) {
      const asked = semanticsActionOf({ action, text: given });
      if (asked.why) return { ok: false, why: asked.why };
      try {
        return await ext(EXTENSIONS.act, { ...(node?.id !== undefined ? { id: String(node.id) } : {}), ...asked });
      } catch (error) {
        return { ok: false, why: error.message };
      }
    },

    async where() {
      return ext(EXTENSIONS.where);
    },

    async idle({ ms = 0 } = {}) {
      const deadline = clock.now() + ms;
      for (;;) {
        const now = await ext(EXTENSIONS.where);
        if (now.idle) return { ok: true, idle: true };
        const left = deadline - clock.now();
        if (left <= 0) return { ok: true, idle: false };
        await clock.sleep(Math.min(50, left));
      }
    },

    async drew({ names: given } = {}) {
      const known = given ?? (typeof names === "function" ? await names() : names);
      const raw = await ext(EXTENSIONS.drew, { root, ...(known?.project ? { names: known.project } : {}), raw: RAW_WIDGETS });
      return drewOf(raw, { names: known, root });
    },

    async renderPart({ set, cell, state, name, props, specimen: given = null, scale = 2 } = {}) {
      const found = /^variants\/([^/]+)\/([^/]+)$/.exec(String(cell ?? ""));
      if (!found) throw new Error(`cell ${JSON.stringify(cell ?? "")} is not variants/<variant>/<column>`);
      const variant = found[1];
      const known = name ? { name, ...(props !== undefined ? { props } : {}) } : partOf(set, variant, given);
      const answer = await ext(EXTENSIONS.part, { set, variant, state: state ?? found[2], ...known, scale: String(scale) });
      if (answer.missing || !answer.png) return null;
      return { png: Buffer.from(answer.png, "base64"), scale: Number(answer.scale) || scale };
    },

    /** Hot reload: SIGUSR1 to flutter run, back once the app has reassembled. */
    async reload() {
      const run = await runningPid();
      if (!run.ok) return run;
      const before = (await ext(EXTENSIONS.where)).reassembled ?? 0;
      signal(run.pid, "SIGUSR1");
      const started = clock.now();
      while (clock.now() - started < reloadLimitMs) {
        await clock.sleep(100);
        const now = await ext(EXTENSIONS.where).catch(() => null);
        if ((now?.reassembled ?? 0) > before) return { ok: true };
      }
      return { ok: false, why: `the app did not reload within ${seconds(reloadLimitMs)}: the terminal running flutter run shows why (a compile error)` };
    },

    /** Hot restart: SIGUSR2 to flutter run, back once the app answers from its new start. */
    async restart() {
      const run = await runningPid();
      if (!run.ok) return run;
      const before = (await ext(EXTENSIONS.where)).session ?? null;
      signal(run.pid, "SIGUSR2");
      const started = clock.now();
      while (clock.now() - started < restartLimitMs) {
        await clock.sleep(200);
        const now = await ext(EXTENSIONS.where).catch(() => null);
        if (now && now.session !== before) return { ok: true };
      }
      return { ok: false, why: `the app did not restart within ${seconds(restartLimitMs)}: the terminal running flutter run shows why` };
    },

    /** The app given back to the person after an Open's presses: its save guard released, its data rules kept. */
    async release({ press } = {}) {
      try {
        const answer = await ext(EXTENSIONS.release, press === undefined || press === null ? {} : { press: String(press) });
        return answer?.ok === false ? { ok: false, why: answer.why ?? "the app did not release its saves" } : { ok: true };
      } catch (error) {
        return { ok: false, why: error.message };
      }
    },

    async close() {
      const open = socket;
      socket = null;
      isolate = null;
      failAll("the Flutter driver was closed");
      if (!open) return;
      await new Promise((resolve) => {
        const timer = setTimeout(resolve, 1_000);
        open.addEventListener("close", () => {
          clearTimeout(timer);
          resolve();
        });
        try {
          open.close();
        } catch {
          clearTimeout(timer);
          resolve();
        }
      });
    },
  };
}
