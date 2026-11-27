/**
 * design-canvas — the compose driver: an Android app built with Jetpack Compose, steered and read from inside the app by the
 * canvas's debug-only files (stubs/android/, copied into the app's `src/debug/` source set by the install). The emulator is the
 * device layer's (tool/device/android-emulator.mjs); this file only talks to the app.
 *
 * The channel. Every request is one `content call` to the provider the app's debug build carries, on the app's own authority:
 *
 *   adb -s <serial> shell content call --uri content://<package>.designcanvas --method <method> [--arg <base64url JSON>]
 *
 * The argument is base64url, so it is one word with nothing in it the phone's shell reads, whatever text a field is given. The
 * provider prints its answer as base64url JSON in one Bundle key (`Result: Bundle[{answer=...}]`); an answer too large for one
 * line is written to the app's cache instead (`Result: Bundle[{file=tree.b64}]`) and read back with
 *
 *   adb -s <serial> exec-out run-as <package> cat cache/designcanvas/<file>
 *
 * which works because a debug build is debuggable. The provider answers only the shell (and root), never another app.
 *
 *   hello   who the app is: `{ protocol, app, inspection, inspectionWhy, okhttp }`
 *   where   what the app holds now: `{ address, press, applied, route }`, or `{ ok: false, why }` when the address names
 *           something the app does not have (an option missing from the registry)
 *   tree    Compose's merged semantics, per window, in screen pixels (composeTree turns it into the driver's tree)
 *   act     `{ id, action, text }` on one node: performed through its semantics actions, so a field takes real text
 *   idle    `{ ms }`: back when Compose has no pending recomposition, layout or frame, or after ms
 *   drew    Compose's inspection groups (composeDrew turns them into drawn-parts.mjs's shape)
 *
 * Opening a frame. A route of the app starts the app fresh at its launcher activity with the address, press and network rules
 * as extras (`am start -W -S`, contract.mjs's names); the provider reads them before the activity is created, so the pinned state
 * is in place before the first frame. An option page or the Design System opens through the canvas's own door instead: the app
 * is stopped, then the link `designcanvas://<package>/open?address=...` starts the specimen activity. Either way the driver then
 * asks `where`, so an app that started without taking the address fails the open instead of photographing the wrong screen.
 *
 * What drew which part (the riskiest piece: Compose's inspection tables are internal API). When `hello` says the tables do not
 * answer, `prepare` removes `drew` from the driver, and the capture reads hand-drawn copies from the pictures against the Design
 * System's resting looks (device-look.mjs) instead, while the Design System finds its parts from the source index; a single
 * screen whose tables do not answer gets `null` from `drew()` and the same fallback.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";

import { RAW_CONTROLS } from "../lang/raw-controls.mjs";
import { launchInputs, openRules, parseCanvasAddress } from "./contract.mjs";
import { NODE_ACTIONS, describeNode } from "./tree.mjs";

/** The provider's methods that only read, which may be asked again; and how its answer says the main thread was busy. */
const READS = new Set(["hello", "where", "tree", "drew"]);
const BUSY = /main thread did not answer/;
const BUSY_TRIES = 4;

/** The version of the request channel; the Kotlin provider carries the same number and both change together. */
export const PROTOCOL = 1;
/** The methods the provider answers. */
export const METHODS = ["hello", "where", "tree", "act", "idle", "drew"];
/** The scheme of the canvas's own door into the app (the specimen activity's link). */
export const DOOR_SCHEME = "designcanvas";
/** Where a large answer waits, under the app's data folder (`cacheDir/designcanvas`). */
export const ANSWER_DIR = "cache/designcanvas";

/**
 * The canvas's files inside an Android app: each stub (under stubs/android/) and where it goes in the app module. `when: "okhttp"`
 * is copied only into an app that uses OkHttp (its one local line adds the interceptor to the app's client).
 */
export const ANDROID_STUBS = Object.freeze([
  { from: "AndroidManifest.xml", to: "src/debug/AndroidManifest.xml" },
  { from: "designcanvas/DesignCanvasProvider.kt", to: "src/debug/java/designcanvas/DesignCanvasProvider.kt" },
  { from: "designcanvas/CanvasAddress.kt", to: "src/debug/java/designcanvas/CanvasAddress.kt" },
  { from: "designcanvas/CanvasState.kt", to: "src/debug/java/designcanvas/CanvasState.kt" },
  { from: "designcanvas/CanvasSlot.kt", to: "src/debug/java/designcanvas/CanvasSlot.kt" },
  { from: "designcanvas/CanvasSemantics.kt", to: "src/debug/java/designcanvas/CanvasSemantics.kt" },
  { from: "designcanvas/CanvasInspection.kt", to: "src/debug/java/designcanvas/CanvasInspection.kt" },
  { from: "designcanvas/SpecimenActivity.kt", to: "src/debug/java/designcanvas/SpecimenActivity.kt" },
  { from: "okhttp/CanvasOkHttp.kt", to: "src/debug/java/designcanvas/CanvasOkHttp.kt", when: "okhttp" },
]);

const PACKAGE = /^[A-Za-z]\w*(\.[A-Za-z]\w*)+$/;
const ANSWER_FILE = /^[\w-]+\.b64$/;
const NO_APP = 'the compose driver needs the app\'s package: "emulator": { "app": "com.example.app" } in design-canvas/settings.json';

const encode = (value) => Buffer.from(JSON.stringify(value), "utf8").toString("base64url");
const decode = (text) => JSON.parse(Buffer.from(String(text).trim(), "base64url").toString("utf8"));

/** The `adb -s <serial>` arguments of one request to the app's provider. */
export function callArgs(app, method, arg) {
  if (!PACKAGE.test(String(app ?? ""))) throw new Error(`${JSON.stringify(app)} is not a package name like com.example.app`);
  if (!METHODS.includes(method)) throw new Error(`the canvas's provider has no method "${method}"; it answers ${METHODS.join(", ")}`);
  return ["shell", "content", "call", "--uri", `content://${app}.designcanvas`, "--method", method, ...(arg === undefined ? [] : ["--arg", encode(arg)])];
}

/** The `adb -s <serial>` arguments that read a large answer the provider left in the app's cache. */
export function readArgs(app, file) {
  if (!ANSWER_FILE.test(String(file ?? ""))) throw new Error(`${JSON.stringify(file)} is not an answer file the canvas's provider writes`);
  return ["exec-out", "run-as", app, "cat", `${ANSWER_DIR}/${file}`];
}

/**
 * What `content call` printed, read: `{ ok, answer }` (the decoded JSON), `{ ok, file }` (read it with readArgs), or `{ ok: false,
 * why }`. A missing provider prints its exception on stderr, often with a zero exit, so the printed words decide, not the exit.
 */
export function readCallOutput({ ok = true, stdout = "", stderr = "" } = {}) {
  const out = String(stdout);
  const found = /Result: Bundle\[\{(answer|file)=([^}\]\s]*)\}\]/.exec(out);
  if (found?.[1] === "file") return { ok: true, file: found[2] };
  if (found) {
    try {
      return { ok: true, answer: decode(found[2]) };
    } catch {
      return { ok: false, why: "the canvas's provider answered something that is not its JSON" };
    }
  }
  const said = `${String(stderr)}\n${out}`;
  const thrown = /^\s*(?:[\w.$]+(?:Exception|Error)):\s*(.+)$/m.exec(said)?.[1] ?? /^Error[^\n]*$/m.exec(said)?.[0] ?? null;
  if (thrown) return { ok: false, why: `the canvas's part inside the app does not answer (${thrown.trim()}): build and install the app's debug build with the canvas's files` };
  if (/Result: null/.test(out)) return { ok: false, why: "the canvas's provider answered nothing: its files in the app are older than these tools, install them again" };
  return { ok: false, why: ok ? "the canvas's provider printed no answer" : `content call failed${said.trim() ? ` (${said.trim().split("\n").pop()})` : ""}` };
}

/** The door link of an option page or the Design System: the address, press and network rules as its query. */
export function doorLink(app, { address, press, network } = {}) {
  const query = [`address=${encodeURIComponent(String(address))}`];
  if (press !== undefined && press !== null && press !== "") query.push(`press=${encodeURIComponent(String(press))}`);
  if (network !== undefined && network !== null) query.push(`network=${encode(typeof network === "string" ? JSON.parse(network) : network)}`);
  return `${DOOR_SCHEME}://${app}/open?${query.join("&")}`;
}

/* ------------------------------------------------------------------ the tree */

/** Compose's roles as the web's role words. */
const ROLE_WORDS = { Button: "button", Checkbox: "checkbox", Switch: "switch", RadioButton: "radio", Tab: "tab", Image: "image", DropdownList: "combobox", ValuePicker: "spinbutton", Carousel: "group" };
/** Compose's semantics actions as the actions `act` takes. */
const ACTION_WORDS = { OnClick: "tap", SetText: "setText", RequestFocus: "focus", OnImeAction: "key", ScrollBy: "scroll" };
/** Compose's window kinds as the surfaces a tree names. */
const SURFACE_ROLES = { dialog: "dialog", sheet: "sheet", popup: "menu" };
/** A toggle's state as the value a web checkbox or switch reads. */
const TOGGLE_VALUES = { On: "1", Off: "0", Indeterminate: "mixed" };

const tenth = (value) => Math.round(value * 10) / 10;
const boxOf = ([left, top, right, bottom], density) => ({ x: tenth(left / density), y: tenth(top / density), w: tenth((right - left) / density), h: tenth((bottom - top) / density) });
const words = (list) => (Array.isArray(list) ? list : []).map((one) => String(one).trim()).filter(Boolean).join(" ");

/** What a node is, in the web's words: its own role, else what it holds and does. */
function roleOf(raw, actions) {
  if (raw.role && ROLE_WORDS[raw.role]) return ROLE_WORDS[raw.role];
  if (raw.editable !== undefined && raw.editable !== null) return "textbox";
  if (raw.heading) return "heading";
  if (actions.includes("tap")) return "button";
  if (actions.includes("scroll")) return "list";
  if (words(raw.text)) return "text";
  if (words(raw.contentDescription)) return "image";
  return "group";
}

/**
 * The provider's `tree` answer as the driver's tree (drivers/index.mjs): boxes in dp to a tenth, the screen's window first and every
 * window above it a surface (bottom to top), node ids `<window>:<semantics id>`, and the pinned state as a mark node the size of
 * the screen (`canvas-pinned`, or `canvas-pinned:unknown` when the states file has no such state), since a pin is the app's state
 * and draws nothing of its own.
 */
export function composeTree(raw) {
  if (!raw || raw.ok === false) throw new Error(raw?.why ?? "the app sent no tree");
  const density = Number(raw.density);
  if (!(density > 0)) throw new Error("the app's tree has no screen density");
  const windows = raw.windows ?? [];
  const surfaceAt = new Map(windows.slice(1).map((one, at) => [one.key, at]));
  const nodes = (raw.nodes ?? []).map((one) => {
    const actions = [...new Set((one.actions ?? []).map((name) => ACTION_WORDS[name]).filter(Boolean))];
    const label = words(one.contentDescription) || words(one.text);
    const value = one.editable !== undefined && one.editable !== null ? String(one.editable) : one.toggle ? (TOGGLE_VALUES[one.toggle] ?? null) : (one.stateDescription ?? null);
    return {
      id: `${one.window}:${one.id}`,
      tag: one.tag ?? null,
      role: roleOf(one, actions),
      label,
      value,
      hint: one.placeholder ?? null,
      box: boxOf(one.bounds ?? [0, 0, 0, 0], density),
      actions,
      enabled: one.enabled !== false,
      selected: one.selected === true,
      focused: one.focused === true,
      surface: surfaceAt.has(one.window) ? surfaceAt.get(one.window) : null,
    };
  });
  const screen = windows[0]?.bounds;
  if (raw.pinned && screen)
    nodes.push({ id: "mark:pinned", tag: raw.pinned.known ? "canvas-pinned" : "canvas-pinned:unknown", role: "group", label: "", value: null, hint: null, box: boxOf(screen, density), actions: [], enabled: true, selected: false, focused: false, surface: null });
  const route = raw.route ? (String(raw.route).startsWith("/") ? String(raw.route) : `/${raw.route}`) : null;
  return { route, surfaces: windows.slice(1).map((one) => ({ role: SURFACE_ROLES[one.kind] ?? "dialog", title: one.title ?? null })), nodes };
}

/* ------------------------------------------------------------------ what drew which part */

/**
 * Composables that only lay out, paint a plain surface or text, or run effects: the counterpart of the web's plain elements, never
 * a part. Anything else a project file calls is a library part the project's code writes.
 */
const PLUMBING = new Set([
  "Box", "Column", "Row", "Spacer", "Layout", "SubcomposeLayout", "BoxWithConstraints", "Surface", "Text", "BasicText", "Image", "Icon",
  "Canvas", "LazyColumn", "LazyRow", "LazyVerticalGrid", "LazyHorizontalGrid", "LazyVerticalStaggeredGrid", "FlowRow", "FlowColumn",
  "CompositionLocalProvider", "LaunchedEffect", "DisposableEffect", "SideEffect", "AnimatedVisibility", "AnimatedContent", "Crossfade",
  "ProvideTextStyle", "MaterialTheme", "Providers", "ReusableContent", "Key",
]);
/** Boxes kept per component and per job on one shot, and different hand-overs per component (drawn-parts.mjs's caps). */
const BOXES_PER_SHOT = 24;
const HANDED_PER_SHOT = 8;
/** Two boxes within this many dp are the same box: a wrapper drawing exactly what it holds. */
const SAME_BOX = 2;

const whole = ([left, top, right, bottom], density) => ({ x: Math.round(left / density), y: Math.round(top / density), w: Math.round((right - left) / density), h: Math.round((bottom - top) / density) });
const sameBox = (a, b) => ["x", "y", "w", "h"].every((key) => Math.abs(a[key] - b[key]) <= SAME_BOX);
const inside = (a, b) => a.x >= b.x && a.y >= b.y && a.x + a.w <= b.x + b.w && a.y + a.h <= b.y + b.h;
const RAW_JOBS = RAW_CONTROLS.compose;

/** What a screen handed an instance, as drawn-parts.mjs keeps it: plain values, and an enum constant by its full name. */
function handedOf(params) {
  const p = {};
  for (const one of params ?? []) {
    if (one.default || !one.name) continue;
    if (one.kind === "string" || one.kind === "number" || one.kind === "boolean") p[one.name] = one.value;
    else if (one.kind === "enum" && one.type && one.value) p[one.name] = { $enum: `${one.type}.${one.value}` };
  }
  return p;
}

/**
 * The project composable a group's call sits in, by its file and line: the last one `declared` (kotlinDeclarations) in that file
 * at or above the line, as `{ name, kind: "project" }`; null when the file is not one project file or declares none above it.
 */
function callerOf(group, declared) {
  if (!declared || !group.file || !Number.isInteger(group.line)) return null;
  const files = Object.keys(declared).filter((file) => path.basename(file) === group.file);
  if (files.length !== 1) return null;
  const above = declared[files[0]].filter((one) => one.line <= group.line).sort((a, b) => b.line - a.line)[0];
  return above ? { name: above.name, kind: "project" } : null;
}

/**
 * The provider's `drew` answer in drawn-parts.mjs's shape. `names` is drawnPartNames's record (`fileOf`: each project
 * composable's files; with a Design System, `parts`: each composable's set ids, `jobs`: each set's job). A group is kept when it is
 * a project composable (with its file) or a library composable a project file calls (`lib`); `by` names the project composables
 * that rendered it; a box the kept composable around it draws the same is marked `in` it. `v` is what each instance was handed (an
 * enum as `{ $enum }`) with the words its caller wrote inside it (`c`). With a Design System, `parts` boxes each part on screen and `copies`
 * each raw Material control a composable drew by hand where a part does that job, the part's own inner control left out.
 */
export function composeDrew(raw, { names = {} } = {}) {
  if (!raw || raw.ok === false || raw.inspection === false) return null;
  const density = Number(raw.density);
  if (!(density > 0)) return null;
  const fileOf = names.fileOf ?? {};
  const projectBases = new Set(Object.values(fileOf).flat().map((file) => path.basename(file)));
  const groups = raw.groups ?? [];
  const byId = new Map(groups.map((one) => [one.id, one]));
  const kept = new Map();
  const verdict = (group) => {
    if (kept.has(group.id)) return kept.get(group.id);
    const name = group.name;
    const box = Array.isArray(group.box) ? whole(group.box, density) : null;
    let kind = null;
    if (name && /^[A-Z]\w*$/.test(name) && !PLUMBING.has(name) && box && box.w > 0 && box.h > 0) {
      if (fileOf[name]) kind = "project";
      else if (projectBases.has(path.basename(String(group.file ?? "")))) kind = "lib";
    }
    const record = kind ? { group, name, box, kind } : null;
    kept.set(group.id, record);
    return record;
  };
  const ancestors = function* (group) {
    for (let at = byId.get(group.parent); at; at = byId.get(at.parent)) yield at;
  };
  /* The words a caller handed each instance: the text of every Text written in the same file as the instance's own call, read
     up to the nearest kept composable (a part inside it holds its own words), as the web reads a component's children. */
  const wordsIn = new Map();
  for (const group of groups) {
    if (!/^(Basic)?Text$/.test(group.name ?? "")) continue;
    const text = (group.params ?? []).find((one) => one.name === "text" && one.kind === "string")?.value;
    if (typeof text !== "string" || !text.trim()) continue;
    for (const above of ancestors(group)) {
      if (!verdict(above)) continue;
      if (above.file !== group.file) break;
      const list = wordsIn.get(above.id) ?? wordsIn.set(above.id, []).get(above.id);
      if (list.length < 6 && !list.includes(text.trim())) list.push(text.trim().slice(0, 80));
      break;
    }
  }

  const drew = {};
  const parts = {};
  const copies = {};
  const setsOf = (name) => names.parts?.[name] ?? [];
  const designSystem = Object.keys(names.parts ?? {}).length > 0;
  const push = (list, box) => {
    if (list.length < BOXES_PER_SHOT && !list.some((one) => inside(box, one))) list.push(box);
  };
  for (const group of groups) {
    const one = verdict(group);
    if (!one) continue;
    let outer = null;
    let owner = null;
    for (const above of ancestors(group)) {
      const record = verdict(above);
      if (!record) continue;
      outer ??= record;
      if (record.kind === "project") {
        owner = record;
        break;
      }
    }
    /* A screen's content often runs in a subcomposition (Scaffold, LazyColumn) whose groups do not reach the screen's own
       group, so with no owner above it the caller is the project composable declared in the group's file around its line. */
    owner ??= callerOf(group, names.declared);
    const around = outer && sameBox(outer.box, one.box) ? outer.name : null;
    const files = fileOf[one.name] ?? [];
    const entry = (drew[one.name] ??= one.kind === "project" ? (files.length === 1 ? { file: files[0], boxes: [] } : { files: files.slice(0, 4), boxes: [] }) : { lib: true, boxes: [] });
    if (owner) {
      entry.by ??= [];
      if (entry.by.length < 6 && !entry.by.includes(owner.name)) entry.by.push(owner.name);
    }
    if (entry.boxes.length >= BOXES_PER_SHOT || entry.boxes.some((box) => inside(one.box, box))) continue;
    entry.boxes.push({ ...one.box, ...(around ? { in: around } : {}) });
    const p = handedOf(group.params);
    const c = wordsIn.get(group.id) ?? [];
    if (Object.keys(p).length > 0 || c.length > 0) {
      const handed = (entry.v ??= []);
      const sig = JSON.stringify([p, c, around]);
      const seen = handed.find((kept) => kept.sig === sig);
      if (seen) seen.n += 1;
      else if (handed.length < HANDED_PER_SHOT) handed.push({ sig, ...(Object.keys(p).length > 0 ? { p } : {}), ...(c.length > 0 ? { c: [...c] } : {}), n: 1, b: { ...one.box }, ...(around ? { in: around } : {}) });
    }
    if (!designSystem) continue;
    for (const set of setsOf(one.name)) push((parts[set] ??= []), { ...one.box });
    const job = one.kind === "lib" ? RAW_JOBS[one.name] : null;
    const partForJob = job && Object.values(names.jobs ?? {}).includes(job);
    const builtBy = owner && setsOf(owner.name).some((set) => names.jobs?.[set] === job);
    if (partForJob && !builtBy) push((copies[job] ??= []), { ...one.box, by: owner?.name ?? path.basename(String(group.file ?? "")) });
  }
  for (const entry of Object.values(drew)) {
    entry.boxes.sort((a, b) => a.y - b.y || a.x - b.x);
    for (const one of entry.v ?? []) delete one.sig;
  }
  return designSystem ? { drew, parts, copies } : { drew };
}

/* ------------------------------------------------------------------ the project's composables */

const SKIPPED_DIRS = new Set(["build", ".gradle", ".git", ".idea", "node_modules", "design-canvas", ".cxx", ".kotlin"]);
const COMPOSABLE = /@Composable\s+(?:(?:public|internal|inline|override|actual|suspend)\s+)*fun\s+(?:[\w.]+\.)?([A-Z]\w*)\s*\(/g;

/**
 * Each public or internal composable the project's own Kotlin files declare, with the files (relative to the root) that declare
 * it: who drew what when no source index is handed in. Build output, the canvas's own folder and private composables are left out.
 */
export function kotlinComposables(root) {
  const found = {};
  const walk = (dir) => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (entry.isDirectory()) {
        if (!SKIPPED_DIRS.has(entry.name) && !entry.name.startsWith(".")) walk(path.join(dir, entry.name));
      } else if (entry.name.endsWith(".kt")) {
        const file = path.join(dir, entry.name);
        const text = readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
        for (const match of text.matchAll(COMPOSABLE)) {
          const rel = path.relative(root, file).split(path.sep).join("/");
          const list = (found[match[1]] ??= []);
          if (!list.includes(rel)) list.push(rel);
        }
      }
    }
  };
  if (root) walk(root);
  return found;
}

/**
 * Each public or internal composable the project's Kotlin files declare, by file (relative to the root), with the line its
 * declaration starts on: `{ "<file>": [{ name, line }] }`. Comments are blanked line for line, so the lines are the file's.
 */
export function kotlinDeclarations(root) {
  const found = {};
  const files = new Set(Object.values(kotlinComposables(root)).flat());
  for (const rel of files) {
    const text = readFileSync(path.join(root, rel), "utf8")
      .replace(/\/\*[\s\S]*?\*\//g, (block) => block.replace(/[^\n]/g, " "))
      .replace(/\/\/[^\n]*/g, "");
    for (const match of text.matchAll(COMPOSABLE)) (found[rel] ??= []).push({ name: match[1], line: text.slice(0, match.index).split("\n").length });
  }
  return found;
}

/* ------------------------------------------------------------------ the driver */

/** The driver interface's `createDriver` (drivers/index.mjs). */
export const createDriver = (ctx) => createComposeDriver(ctx);

/**
 * `ctx`: `device` (the Android emulator's device layer), `settings` (read for `emulator.app`), `root` (the project, for its
 * composables), and to override them `appId`, `names` (drawnPartNames's record) or `namesOf()` (a function giving it).
 */
export async function createComposeDriver({ device, settings = {}, root = null, appId = undefined, names = null, namesOf = null } = {}) {
  if (!device || device.platform !== "android" || typeof device.adb !== "function")
    throw new Error("the compose driver steers an app on the Android emulator: the device layer here is not the Android emulator's");
  const app = appId ?? settings?.emulator?.app ?? settings?.emulator?.appId ?? null;
  if (!app) throw new Error(NO_APP);
  if (!PACKAGE.test(app)) throw new Error(`${JSON.stringify(app)} is not a package name: ${NO_APP}`);
  let opens = 0;
  let projectNames = names;
  /** The project's own composables by file, read once (`kotlinComposables`). */
  let composables = null;
  /** Where each of them is declared (`kotlinDeclarations`), read once. */
  let declared = null;

  /** One adb command on the picked emulator, with both of its streams. */
  const adb = async (args, more = {}) => {
    const phone = await device.target();
    if (!phone.ok) throw new Error(phone.why);
    return device.adb(["-s", phone.id, ...args], { timeout: 90_000, ...more });
  };
  /**
   * A reading request again while the provider says the app's main thread was busy (a cold start on a slow emulator): that
   * answer is a passing state, not the app's. A press is never sent twice, since the first one still runs on the main thread.
   */
  const call = async (method, arg) => {
    for (let tries = 1; ; tries += 1) {
      const answer = await callOnce(method, arg);
      if (!(READS.has(method) && tries < BUSY_TRIES && answer?.ok === false && BUSY.test(String(answer.why ?? "")))) return answer;
    }
  };
  /** One request to the provider, its answer decoded; a refusal or a missing provider throws its reason. */
  const callOnce = async (method, arg) => {
    const printed = readCallOutput(await adb(callArgs(app, method, arg)));
    if (!printed.ok) throw new Error(printed.why);
    if (printed.answer !== undefined) return printed.answer;
    const read = await adb(readArgs(app, printed.file));
    if (!read.ok) throw new Error(`the app's answer ${printed.file} could not be read (${String(read.stderr || read.stdout).trim().split("\n").pop() || "run-as failed"})`);
    try {
      return decode(read.stdout);
    } catch {
      throw new Error(`the app's answer ${printed.file} is not its JSON`);
    }
  };

  const driver = {
    name: "compose",
    appId: app,
    async prepare() {
      const hello = await call("hello");
      if (hello.protocol !== PROTOCOL)
        throw new Error(`the canvas's files in the app speak protocol ${hello.protocol} and these tools ${PROTOCOL}: install the canvas's Android files again and rebuild the debug build`);
      if (hello.inspection === false) {
        delete driver.drew;
        return { rebuilt: false, why: `the parts each screen drew are read from its pictures: Compose's inspection tables do not answer (${hello.inspectionWhy ?? "no reason given"})` };
      }
      return { rebuilt: false, why: "the debug build answers; building it is the adapter's prepare" };
    },
    async open({ address, network, press, fresh = true, person = false } = {}) {
      let parsed;
      try {
        parsed = parseCanvasAddress(address);
      } catch (error) {
        return { ok: false, why: error.message };
      }
      void fresh;
      opens += 1;
      const pressed = press ?? opens;
      const rules = openRules(network ?? undefined, person);
      if (parsed.kind === "screen") {
        /* Every open is a fresh process, as a web frame is a fresh page: what the last frame changed is gone. */
        const started = await device.launch(app, { extras: launchInputs("android", { address, press: pressed, network: rules }).extras, fresh: true });
        if (!started.ok) return { ok: false, why: `the app did not start: ${started.why}` };
      } else {
        await device.terminate(app);
        const link = doorLink(app, { address, press: pressed, network: rules });
        const sent = await device.openLink(link, app);
        if (!sent.ok) return { ok: false, why: `the canvas's door did not open (${sent.why}): the app's debug build has no SpecimenActivity` };
      }
      let where;
      try {
        where = await call("where");
      } catch (error) {
        return { ok: false, why: error.message };
      }
      if (where.ok === false) return { ok: false, why: where.why };
      if (!where.applied || where.address !== address)
        return { ok: false, why: `the app did not take the address ${address}: it started without the canvas's extras, or its debug build has no canvas files` };
      return { ok: true };
    },
    async tree() {
      return composeTree(await call("tree"));
    },
    async act({ node = null, action, text } = {}) {
      if (!NODE_ACTIONS.includes(action)) return { ok: false, why: `${node ? describeNode(node) : "the app"} cannot ${action}: the actions are ${NODE_ACTIONS.join(", ")}` };
      const arg = { ...(node ? { id: node.id } : {}), action, ...(text === undefined ? {} : { text: String(text) }) };
      try {
        const done = await call("act", arg);
        return done.ok === false ? { ok: false, why: done.why } : { ok: true };
      } catch (error) {
        return { ok: false, why: error.message };
      }
    },
    async idle({ ms = 0 } = {}) {
      try {
        await call("idle", { ms: Math.max(0, Math.round(ms)) });
      } catch {
        /* An app that cannot say when it is idle gets the plain wait. */
        await new Promise((done) => setTimeout(done, Math.max(0, ms)));
      }
      return { ok: true };
    },
    /** Who the app is now (`hello`): the capture asks it after an open, when the app's network client has had its start. */
    async hello() {
      return call("hello");
    },
    /**
     * What the screen drew. `names` (drawnPartNames's record, as the capture reads it from the component index) is preferred over
     * the driver's own. Every composable the project's Kotlin declares joins its `fileOf`, so a screen (which the index leaves
     * out: it is no part) owns the raw controls it draws by hand.
     */
    async drew({ names: given = null } = {}) {
      const raw = await call("drew");
      if (!raw || raw.ok === false || raw.inspection === false) return null;
      const names = given ?? (projectNames ??= (typeof namesOf === "function" ? await namesOf() : null) ?? {});
      composables ??= kotlinComposables(root);
      declared ??= kotlinDeclarations(root);
      return composeDrew(raw, { names: { declared, ...names, fileOf: { ...composables, ...(names.fileOf ?? {}) } } });
    },
    async close() {},
  };
  return driver;
}
