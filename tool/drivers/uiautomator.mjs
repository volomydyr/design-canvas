/**
 * design-canvas — the uiautomator driver: any Android app (Views, Compose, React Native, a web view) read through the system's own
 * `uiautomator dump` and pressed through `adb shell input`, so it needs nothing inside the app. The compose driver is preferred
 * where its in-app part answers: it reads owners and props and sets text without a keyboard. Interface: drivers/index.mjs.
 *
 * Reading. `adb exec-out uiautomator dump /dev/tty` prints the active window as XML, then the line "UI hierchary dumped to:
 * /dev/tty". Bounds are visible pixels `[left,top][right,bottom]`, divided by the pixels per dp (`wm density` / 160) into the
 * tree's box; a node clipped out of sight can come back with its bottom above its top, which is read as zero size. Only the
 * active window is dumped: a dialog is its own, smaller window, so the screen behind it is not in that tree at all.
 *
 * - Role: from the class (Button, CheckBox, Switch, EditText, Spinner, RecyclerView, ...), else from what the node does
 *   (clickable is a button, checkable a checkbox, scrollable a list), else text, image or group.
 * - Name: the content description, else the text. A field's text is its value, never its name, and a field that is empty reports
 *   its hint as its text, so that text is read as empty. A clickable node with no words of its own (a settings row: a layout
 *   around a title and a summary) is named by the words inside it, joined by a space, as the web names a link from its content.
 *   When a description names a node and it prints other words ("9:45" described as "9 minutes 45 seconds remaining"), the
 *   printed words are its value, so the words on a screen read as printed.
 * - Test id: the resource id with its `<package>:id/` prefix taken off; a Compose testTag exposed as a resource id has no prefix
 *   and is kept whole.
 * - Surfaces: a window smaller than the screen (under 90 percent of its width or height) is a dialog, titled by its alert title or
 *   its first words; a Material bottom sheet (`design_bottom_sheet`) inside a full-screen window is a sheet. With the screen size
 *   unknown nothing is guessed.
 *
 * Acting, as `adb shell input` argument lists (`actCommands`, pure): tap is the box's centre in pixels; setText taps the field,
 * deletes its text from the end and types the new text (`input text` takes ASCII only, a space written `%s`); a key by the web's
 * name or a KEYCODE_ name; scroll "down"/"up" swipes inside the node; scroll with no direction drags the node to the top of the
 * list around it, slowly so the list does not fling; focus is a tap.
 *
 * The emulator's three animation scales are 0 for the whole run: `prepare()` reads them and sets them to 0, which ends
 * animator-driven motion (a transition caught halfway, a spinner), and `close()` gives them back as they were.
 * "ERROR: could not get idle state." is what the dump prints (on stdout, exit code 0, after about ten seconds) when the app never
 * stays still for one second: a spinner, a running timer, a looping video. A driver that was not prepared then turns the scales to
 * 0 once and dumps again. A screen that still never settles is a thrown error with `code: "not-idle"` and the reason, never an
 * empty tree.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { shellQuote } from "../device/android-emulator.mjs";
import { lastLine } from "../device/index.mjs";
import { launchInputs, openRules, parseCanvasAddress } from "./contract.mjs";
import { linkOf, linkRoute } from "./link.mjs";
import { describeNode } from "./tree.mjs";

const realClock = { now: () => Date.now(), sleep: (ms) => new Promise((resolve) => setTimeout(resolve, Math.max(0, ms))) };

/** The emulator's animation settings, turned to 0 for a run. */
export const ANIMATION_SCALES = ["window_animation_scale", "transition_animation_scale", "animator_duration_scale"];
/** The distance a list swallows before it starts to move with a finger (ViewConfiguration's touch slop). */
const TOUCH_SLOP_DP = 8;
/** A swipe's length as a share of the node it scrolls, and how long it takes. */
const SWIPE_FROM = 0.75;
const SWIPE_TO = 0.25;
const SWIPE_MS = 400;
/** A drag into view is slow, so the list stops where the finger lifts. */
const DRAG_MS = 1000;
const DRAG_FROM = 0.9;
/** A window under this share of the screen's width or height is a dialog. */
const SCREEN_SHARE = 0.9;
/** How long to wait before dumping again after a null root (the screen changing under the dump). */
const NO_ROOT_RETRY_MS = 500;

/* ------------------------------------------------------------------ reading a dump */

const NOT_IDLE_WHY =
  "uiautomator could not read the screen: the app never stayed still for one second within ten (an animation that never ends, " +
  "such as a spinner, a running timer or a looping video)";

/**
 * The XML out of the dump command's output, or why there is none: `{ ok, xml }` or `{ ok: false, code, why }` with `code`
 * "not-idle" (the app never settled), "no-root" (no window to read, often the screen changing under the dump) or "failed".
 */
export function readDump(stdout = "", stderr = "") {
  const out = String(stdout ?? "");
  const start = out.indexOf("<?xml") !== -1 ? out.indexOf("<?xml") : out.indexOf("<hierarchy");
  const end = out.lastIndexOf("</hierarchy>");
  if (start !== -1 && end > start) return { ok: true, xml: out.slice(start, end + "</hierarchy>".length) };
  const said = `${out}\n${String(stderr ?? "")}`;
  if (/could not get idle state/i.test(said)) return { ok: false, code: "not-idle", why: NOT_IDLE_WHY };
  if (/null root node/i.test(said)) return { ok: false, code: "no-root", why: "uiautomator found no window to read (null root node): the screen was changing or is off" };
  return { ok: false, code: "failed", why: `uiautomator dump failed: ${lastLine(said, "it printed nothing")}` };
}

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const decode = (text) =>
  text.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (whole, name) => {
    if (name[0] !== "#") return ENTITIES[name.toLowerCase()] ?? whole;
    const code = name[1] === "x" || name[1] === "X" ? Number.parseInt(name.slice(2), 16) : Number.parseInt(name.slice(1), 10);
    return Number.isFinite(code) ? String.fromCodePoint(code) : whole;
  });

const attributesOf = (text) => {
  const found = {};
  for (const [, key, value] of text.matchAll(/([\w:-]+)="([^"]*)"/g)) found[key] = decode(value);
  return found;
};

/** The dump's nodes as a tree of `{ attrs, children, path }`, one root per window. */
function nodesOf(xml) {
  const roots = [];
  const stack = [];
  for (const [, closing, body, selfClosing] of String(xml).matchAll(/<(\/?)node\b([^>]*?)(\/?)>/g)) {
    if (closing) {
      stack.pop();
      continue;
    }
    const parent = stack.at(-1) ?? null;
    const siblings = parent ? parent.children : roots;
    const node = { attrs: attributesOf(body), children: [], path: parent ? `${parent.path}.${siblings.length}` : String(siblings.length) };
    siblings.push(node);
    if (!selfClosing) stack.push(node);
  }
  return roots;
}

const bool = (value) => value === "true";
const shortClass = (name) => String(name ?? "").split(/[.$]/).pop();
const isField = (attrs) => /EditText$|AutoCompleteTextView$|SearchAutoComplete$/.test(shortClass(attrs.class)) || attrs.password === true;

/**
 * A node's role in the web's words, from its class and then from what it does. `attrs` is the node's attributes with the flags
 * as booleans: `{ class, clickable, checkable, scrollable, password, hint, resourceId }`.
 */
export function roleOf(attrs) {
  const name = shortClass(attrs.class);
  if (isField(attrs)) return /search/i.test(`${attrs.hint ?? ""} ${attrs.resourceId ?? ""} ${attrs.class}`) ? "searchbox" : "textbox";
  if (/RadioButton$/.test(name)) return "radio";
  if (/CheckBox$/.test(name)) return "checkbox";
  if (/Switch(Compat|Material)?$|^MaterialSwitch$|ToggleButton$/.test(name)) return "switch";
  if (/Spinner$/.test(name)) return "combobox";
  if (/NumberPicker$/.test(name)) return "spinbutton";
  if (/TabView$|^Tab$/.test(name)) return "tab";
  if (/Button$/.test(name)) return "button";
  if (attrs.checkable) return "checkbox";
  if (attrs.clickable) return "button";
  if (attrs.scrollable || /RecyclerView$|ListView$|GridView$|ScrollView$|ViewPager2?$/.test(name)) return "list";
  if (/TextView$/.test(name)) return "text";
  if (/ImageView$/.test(name)) return "image";
  return "group";
}

const CHECKED_ROLES = new Set(["checkbox", "radio", "switch"]);
const round = (value) => Math.round(value * 100) / 100;

/** `[l,t][r,b]` in pixels as a box in dp; a node whose bottom or right comes back before its top or left has zero size. */
function boxOf(bounds, scale) {
  const found = /\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]/.exec(bounds ?? "");
  if (!found) return { x: 0, y: 0, w: 0, h: 0 };
  const [l, t, r, b] = found.slice(1).map(Number);
  return { x: round(l / scale), y: round(t / scale), w: round(Math.max(0, r - l) / scale), h: round(Math.max(0, b - t) / scale) };
}

/** The test id: the resource id without its `<package>:id/` prefix. */
const tagOf = (resourceId) => (resourceId ? resourceId.replace(/^[\w.]+:id\//, "") : null);

/** The words inside a node, for a clickable node with none of its own: each descendant's name, stopping at nested controls. */
function wordsInside(raw) {
  const words = [];
  const walk = (node) => {
    for (const child of node.children) {
      if (bool(child.attrs.clickable)) continue;
      const own = (child.attrs["content-desc"] || child.attrs.text || "").trim();
      if (own) words.push(own);
      else walk(child);
    }
  };
  walk(raw);
  return words.join(" ").replace(/\s+/g, " ").trim();
}

/** What `act` may do to a node, in the interface's order. */
function actionsOf(role, attrs) {
  const field = role === "textbox" || role === "searchbox";
  const actions = [];
  if (attrs.clickable || attrs.checkable || field) actions.push("tap");
  if (field) actions.push("setText", "key");
  if (attrs.focusable || field) actions.push("focus");
  if (attrs.scrollable) actions.push("scroll");
  return actions;
}

/** One dump node as a tree node (without its surface). */
function treeNode(raw, scale) {
  const a = raw.attrs;
  const attrs = {
    class: a.class ?? "",
    clickable: bool(a.clickable),
    checkable: bool(a.checkable),
    scrollable: bool(a.scrollable),
    focusable: bool(a.focusable),
    password: bool(a.password),
    hint: a.hint ?? "",
    resourceId: a["resource-id"] ?? "",
  };
  const role = roleOf(attrs);
  const text = a.text ?? "";
  const description = (a["content-desc"] ?? "").trim();
  const hint = attrs.hint || null;
  let label;
  let value = null;
  if (role === "textbox" || role === "searchbox") {
    label = description;
    value = hint && text === hint ? "" : text;
  } else {
    label = description || text.trim();
    if (!label && (attrs.clickable || attrs.checkable)) label = wordsInside(raw);
    if (CHECKED_ROLES.has(role)) value = bool(a.checked) ? "1" : "0";
    else if (description && text.trim() && text.trim() !== description) value = text.trim();
  }
  return {
    id: `n${raw.path}`,
    tag: tagOf(attrs.resourceId),
    role,
    label,
    value,
    hint,
    box: boxOf(a.bounds, scale),
    actions: actionsOf(role, attrs),
    enabled: a.enabled !== "false",
    selected: bool(a.selected),
    focused: bool(a.focused),
    surface: null,
  };
}

const flatten = (raw, out = []) => {
  out.push(raw);
  for (const child of raw.children) flatten(child, out);
  return out;
};

/** A surface's title: its alert title, else its first words. */
function titleOf(raws, nodes) {
  const alert = raws.findIndex((raw) => /(:id\/)?(alertTitle|title)$/.test(raw.attrs["resource-id"] ?? "") && (raw.attrs.text ?? "").trim());
  if (alert !== -1) return raws[alert].attrs.text.trim();
  return nodes.find((node) => node.role === "text" && node.label)?.label ?? null;
}

/**
 * A dump's XML as the tree `driver.tree()` answers: `scale` is pixels per dp, `screen` the screen's size in pixels (`{ w, h }`),
 * used to tell a dialog's window from the screen. The route is unknown to uiautomator: null.
 */
export function parseDump(xml, { scale = 1, screen = null, app = null } = {}) {
  const surfaces = [];
  const nodes = [];
  /* A window of another app in the dump (a system dialog such as "System UI isn't responding", the share sheet, the photo
     picker, a permission dialog): its buttons are never the app's to press, and its picture is not the app's. */
  const others = new Set();
  for (const root of nodesOf(xml)) {
    const owner = String(root.attrs.package ?? "");
    if (app && owner && owner !== app) others.add(owner);
    const raws = flatten(root);
    const own = raws.map((raw) => treeNode(raw, scale));
    const rootBox = boxOf(root.attrs.bounds, 1);
    const small = screen && (rootBox.w < screen.w * SCREEN_SHARE || rootBox.h < screen.h * SCREEN_SHARE);
    if (small) {
      surfaces.push({ role: "dialog", title: titleOf(raws, own) });
      for (const node of own) node.surface = surfaces.length - 1;
    } else {
      const sheetAt = raws.findIndex((raw) => /:id\/design_bottom_sheet$|^design_bottom_sheet$/.test(raw.attrs["resource-id"] ?? ""));
      if (sheetAt !== -1) {
        const inSheet = new Set(flatten(raws[sheetAt]));
        const sheetRaws = raws.filter((raw) => inSheet.has(raw));
        const sheetNodes = own.filter((_, at) => inSheet.has(raws[at]));
        surfaces.push({ role: "sheet", title: titleOf(sheetRaws, sheetNodes) });
        for (const node of sheetNodes) node.surface = surfaces.length - 1;
      }
    }
    nodes.push(...own);
  }
  const outside = others.size > 0 ? `the screen shows ${[...others].join(" and ")}'s window, not ${app}'s: a system dialog, sheet or picker, or another app, is over it` : null;
  return { route: null, surfaces, nodes, ...(outside ? { outside } : {}) };
}

/* ------------------------------------------------------------------ acting */

/** Web key names (as steps write them) and the Android key each is. */
const KEYS = {
  Enter: "KEYCODE_ENTER",
  Tab: "KEYCODE_TAB",
  Escape: "KEYCODE_ESCAPE",
  Backspace: "KEYCODE_DEL",
  Delete: "KEYCODE_FORWARD_DEL",
  Space: "KEYCODE_SPACE",
  " ": "KEYCODE_SPACE",
  ArrowUp: "KEYCODE_DPAD_UP",
  ArrowDown: "KEYCODE_DPAD_DOWN",
  ArrowLeft: "KEYCODE_DPAD_LEFT",
  ArrowRight: "KEYCODE_DPAD_RIGHT",
  Home: "KEYCODE_MOVE_HOME",
  End: "KEYCODE_MOVE_END",
  PageUp: "KEYCODE_PAGE_UP",
  PageDown: "KEYCODE_PAGE_DOWN",
  Back: "KEYCODE_BACK",
};

/** The Android key for a key name: the web's name, one letter or digit, or a KEYCODE_ name as written; null when unknown. */
export function keyCodeOf(name) {
  const text = String(name ?? "");
  if (KEYS[text]) return KEYS[text];
  if (/^[a-z0-9]$/i.test(text)) return `KEYCODE_${text.toUpperCase()}`;
  if (/^KEYCODE_[A-Z0-9_]+$/.test(text)) return text;
  return null;
}

/**
 * Text as `input text` takes it, in chunks: a space is written `%s`, and a `%s` the text itself holds is split between two
 * chunks so it is never read as a space. ASCII only: anything else is refused, since `input text` cannot type it.
 */
export function inputTextChunks(text) {
  const value = String(text ?? "");
  const odd = [...value].find((char) => char < " " || char > "~");
  if (odd !== undefined) {
    const shown = odd === "\n" ? "a new line" : JSON.stringify(odd);
    return {
      ok: false,
      why: `adb input text types ASCII only: ${shown} cannot be typed by the uiautomator driver (a new line is the Enter key; for other text use the compose driver, which sets text in the app)`,
    };
  }
  if (value === "") return { ok: true, chunks: [] };
  const parts = value.split("%s");
  const chunks = parts.map((part, at) => `${at > 0 ? "s" : ""}${part}${at < parts.length - 1 ? "%" : ""}`.replace(/ /g, "%s")).filter(Boolean);
  return { ok: true, chunks };
}

const px = (dp, scale) => String(Math.round(dp * scale));
const centre = (node, scale) => [px(node.box.x + node.box.w / 2, scale), px(node.box.y + node.box.h / 2, scale)];
const tapOf = (node, scale) => ["input", "tap", ...centre(node, scale)];

/** The innermost node offering scroll whose box holds the node's centre. */
function scrollerOf(tree, node) {
  const cx = node.box.x + node.box.w / 2;
  const cy = node.box.y + node.box.h / 2;
  const holders = (tree?.nodes ?? []).filter(
    (one) => one !== node && one.id !== node.id && (one.actions ?? []).includes("scroll") && cx >= one.box.x && cx <= one.box.x + one.box.w && cy >= one.box.y && cy <= one.box.y + one.box.h,
  );
  return holders.reduce((best, one) => (!best || one.box.w * one.box.h <= best.box.w * best.box.h ? one : best), null);
}

/**
 * One act as `adb shell input` argument lists (without `adb -s <serial> shell`): `{ ok, commands }` or `{ ok: false, why }`.
 * `scale` is pixels per dp; `tree` is the tree the node was read from (scroll into view looks for the list around the node).
 */
export function actCommands({ node = null, action, text, scale, tree = null } = {}) {
  if (!(scale > 0)) return { ok: false, why: "the screen's pixels per dp are not known" };
  const anyNode = action === "key" || (action === "scroll" && (text === undefined || text === null));
  if (!["tap", "setText", "key", "scroll", "focus"].includes(action)) return { ok: false, why: `there is no action "${action}"` };
  if (!node && action !== "key") return { ok: false, why: `${action} needs a node` };
  if (node && !anyNode && !(node.actions ?? []).includes(action)) return { ok: false, why: `${describeNode(node)} offers no ${action}` };

  if (action === "tap" || action === "focus") return { ok: true, commands: [tapOf(node, scale)] };
  if (action === "setText") {
    const typed = inputTextChunks(text);
    if (!typed.ok) return typed;
    const commands = [tapOf(node, scale)];
    const now = String(node.value ?? "");
    if (now.length > 0) commands.push(["input", "keyevent", "KEYCODE_MOVE_END"], ["input", "keyevent", ...Array(now.length).fill("KEYCODE_DEL")]);
    for (const chunk of typed.chunks) commands.push(["input", "text", chunk]);
    return { ok: true, commands };
  }
  if (action === "key") {
    const code = keyCodeOf(text);
    if (!code) return { ok: false, why: `no key named ${JSON.stringify(text ?? "")}: name one of ${Object.keys(KEYS).filter((key) => key !== " ").join(", ")}, a letter or digit, or an Android KEYCODE_ name` };
    return { ok: true, commands: [...(node && !node.focused ? [tapOf(node, scale)] : []), ["input", "keyevent", code]] };
  }
  /* scroll */
  if (text === "down" || text === "up") {
    if (!(node.actions ?? []).includes("scroll")) return { ok: false, why: `${describeNode(node)} offers no scroll` };
    const x = px(node.box.x + node.box.w / 2, scale);
    const low = px(node.box.y + node.box.h * SWIPE_FROM, scale);
    const high = px(node.box.y + node.box.h * SWIPE_TO, scale);
    return { ok: true, commands: [["input", "swipe", x, text === "down" ? low : high, x, text === "down" ? high : low, String(SWIPE_MS)]] };
  }
  if (text !== undefined && text !== null) return { ok: false, why: `scroll takes "down", "up" or no direction, not ${JSON.stringify(text)}` };
  const list = scrollerOf(tree, node);
  const distance = list ? node.box.y - list.box.y : 0;
  if (!list || Math.abs(distance) <= 1) return { ok: true, commands: [] };
  const x = px(node.box.x + node.box.w / 2, scale);
  const from = list.box.y + list.box.h * DRAG_FROM;
  const to = Math.max(list.box.y + 1, from - distance - Math.sign(distance) * TOUCH_SLOP_DP);
  return { ok: true, commands: [["input", "swipe", x, px(from, scale), x, px(to, scale), String(DRAG_MS)]] };
}

/* ------------------------------------------------------------------ the driver */

/** The words for a project with neither an app id nor a link base. */
export const NO_APP =
  'the uiautomator driver needs the app to open: "emulator": { "app": "<application id>" } in design-canvas/settings.json ' +
  '(and "linkBase": "<scheme>://" to reach routes by deep link)';

/** The driver interface's `createDriver` (drivers/index.mjs). */
export const createDriver = (ctx) => createUiautomatorDriver(ctx);

/**
 * `ctx`: `device` (the device layer's Android emulator), `settings` (the project's; `emulator.app` and `emulator.linkBase` are
 * read), and to override them `appId` and `linkBase`; `clock` `{ now, sleep }` for tests.
 */
export function createUiautomatorDriver({ device, settings = {}, appId = undefined, linkBase = undefined, clock = realClock } = {}) {
  if (!device) throw new Error("the uiautomator driver needs the device layer (tool/device/) to reach the emulator through");
  if (device.platform !== "android") throw new Error("the uiautomator driver steers an Android emulator: an iPhone app is read by the xcuitest driver");
  const conf = settings?.emulator ?? {};
  const app = appId !== undefined ? appId : (conf.app ?? conf.appId ?? null);
  const base = linkBase !== undefined ? linkBase : (conf.linkBase ?? null);
  let screen = null;
  let animationsBefore = null;
  let last = null;

  /** Pixels per dp and the screen in pixels, read once. */
  async function measure() {
    if (screen) return screen;
    const read = await device.scale();
    if (!read?.ok || !(read.scale > 0)) throw Object.assign(new Error(`the emulator's pixels per dp could not be read${read?.why ? ` (${read.why})` : ""}`), { code: "scale" });
    screen = { scale: read.scale, pixels: read.pixels ?? null };
    return screen;
  }

  /** One dump, read; never a throw. */
  async function dump() {
    const phone = await device.target();
    if (!phone.ok) return { ok: false, code: "failed", why: phone.why };
    /* Not through device.on: its check for printed errors would take any screen showing the word "Exception" for a failure. */
    const done = await device.adb(["-s", phone.id, "exec-out", "uiautomator", "dump", "/dev/tty"], { timeout: 60_000 });
    return readDump(done.stdout, done.stderr);
  }

  /** The three animation scales set to 0, their values kept for close(); once per driver. */
  async function animationsOff() {
    if (animationsBefore) return;
    animationsBefore = {};
    for (const key of ANIMATION_SCALES) {
      const now = await device.on(["shell", "settings", "get", "global", key]);
      animationsBefore[key] = now.ok ? now.stdout.trim() : "null";
      await device.on(["shell", "settings", "put", "global", key, "0"]);
    }
  }

  async function animationsBack() {
    if (!animationsBefore) return;
    for (const key of ANIMATION_SCALES) {
      const before = animationsBefore[key];
      const back = /^\d+(\.\d+)?$/.test(before ?? "") ? ["settings", "put", "global", key, before] : ["settings", "delete", "global", key];
      await device.on(["shell", ...back]);
    }
    animationsBefore = null;
  }

  async function send(commands) {
    for (const argv of commands) {
      const done = await device.on(["shell", ...argv.map(shellQuote)]);
      if (!done.ok) return { ok: false, why: done.why };
    }
    return { ok: true };
  }

  return {
    name: "uiautomator",
    appId: app,
    linkBase: base,
    async prepare() {
      await measure();
      /* Motion stopped for every frame, not only once a dump fails: a picture taken mid-transition differs run to run. */
      await animationsOff();
      return { rebuilt: false, why: "uiautomator reads the app as it is installed: building it is the project's own step" };
    },
    /**
     * The app at the frame's address. With a link base the route is opened as a deep link (the pinned state left out, as the link
     * driver does); else the app's launcher activity starts with the address, press and network rules as extras, which the
     * canvas's in-app part reads where the app has one. A press, like `fresh`, stops the running app first.
     */
    async open({ address, network, press, fresh = false, person = false } = {}) {
      try {
        parseCanvasAddress(address);
      } catch (error) {
        return { ok: false, why: error.message };
      }
      if (!app && !base) return { ok: false, why: NO_APP };
      const restart = fresh || (press !== undefined && press !== null);
      if (base) {
        if (restart && app) await device.terminate(app);
        const url = linkOf(base, linkRoute(address));
        const sent = await device.openLink(url, app ?? undefined);
        return sent.ok ? { ok: true, link: url } : { ok: false, why: `the emulator refused the deep link ${url}${sent.why ? ` (${sent.why})` : ""}` };
      }
      const { extras } = launchInputs("android", { address, press, network: openRules(network, person) });
      const started = await device.launch(app, { extras, fresh: restart });
      return started.ok ? { ok: true } : { ok: false, why: `the emulator did not start ${app}${started.why ? ` (${started.why})` : ""}` };
    },
    async tree() {
      const { scale, pixels } = await measure();
      let read = await dump();
      if (!read.ok && read.code === "no-root") {
        await clock.sleep(NO_ROOT_RETRY_MS);
        read = await dump();
      }
      if (!read.ok && read.code === "not-idle" && !animationsBefore) {
        await animationsOff();
        read = await dump();
      }
      if (!read.ok) {
        const fix =
          read.code === "not-idle"
            ? `${animationsBefore ? ", even with the emulator's animations off" : ""}: pin a state that holds still, or use the compose driver, which reads the app from inside`
            : "";
        throw Object.assign(new Error(`${read.why}${fix}`), { code: read.code });
      }
      last = parseDump(read.xml, { scale, screen: pixels, app });
      return last;
    },
    async act({ node = null, action, text } = {}) {
      const { scale } = await measure();
      const planned = actCommands({ node, action, text, scale, tree: last });
      return planned.ok ? send(planned.commands) : planned;
    },
    /** Nothing in the app says when it is done from outside: a plain wait. The dump itself waits for the app to settle. */
    async idle({ ms = 0 } = {}) {
      await clock.sleep(ms);
      return { ok: true };
    },
    async close() {
      await animationsBack();
    },
  };
}
