/**
 * design-canvas — the contract between the tools and the canvas's part inside a phone or tablet app: the marks the app writes, the
 * names its launch inputs arrive under, and the one address a frame is reached by.
 *
 * The address is the web frame's own (`route?canvas=<state>`, `route?explore=<canvas>/<question>/<option>&state=<state>`,
 * `/design-canvas/explore/<canvas>/<question>/<option>?state=<state>`, `/design-canvas/system/<sets>?cell=<key>`), so the
 * declaration, the exploration's frames and Open already produce it and no platform needs its own form. Every in-app runtime
 * (Swift, Kotlin, Dart, the React Native probe) carries its own parser of it; `parseCanvasAddress` here is the reference they are
 * tested against, field by field.
 *
 * The marks are the web's data attributes as plain words, set as each platform's test identifier (an accessibility identifier on
 * iOS, a `testID` in React Native, a `testTag` in Compose, a semantics identifier in Flutter), so a driver's tree carries them in
 * a node's `tag` and an `expectSelector` written for the web is read on a phone through `markOfSelector`.
 *
 * DELETE WITH: the design-canvas/ folder.
 */

/** The mark words. A pinned state that the states file does not have marks the root `canvas-pinned:unknown`. */
export const MARKS = Object.freeze({
  pinned: "canvas-pinned",
  pinnedUnknown: "canvas-pinned:unknown",
  systemReady: "canvas-system-ready",
  exploreState: (key, state) => `explore-state:${key}:${state}`,
  cell: (set, variant, state) => `canvas-cell:${set}/${variant}/${state}`,
});

/**
 * Where the address (`address`), the press count that makes a second Open start fresh (`press`) and the frame's network rules as
 * JSON (`network`) arrive in the app, per platform: iOS launch arguments and one environment variable, Android `am start`
 * extras, Flutter one VM service extension, React Native one command on the app channel.
 */
export const LAUNCH = Object.freeze({
  ios: Object.freeze({ address: "-designCanvasAddress", press: "-designCanvasPress", network: "DESIGN_CANVAS_NETWORK" }),
  android: Object.freeze({ address: "designcanvas.address", press: "designcanvas.press", network: "designcanvas.network" }),
  flutter: Object.freeze({ method: "ext.designCanvas.open" }),
  "react-native": Object.freeze({ command: "open" }),
});

/**
 * The name the release of one Open goes by (`release` on a driver): an Open replays its frame's presses with the app's save guard
 * on, then gives the app back to the person by this name, which carries the Open's own press so an older Open's release is never
 * taken for it. On iPhone it is a Darwin notification the canvas's Swift part listens for (stubs/ios/DesignCanvas.swift).
 */
export const releaseNotice = (press) => `design-canvas.release.${press}`;

/**
 * The network rules one Open sends: a person's Open (`person`, the canvas's Open button) keeps the frame's data rules and lets
 * saves through, as web Open does, since the write guard is the tools' alone; a run the tools drive keeps the rules as given.
 */
export const openRules = (network, person = false) =>
  person ? [...(Array.isArray(network) ? network : []).filter((rule) => rule?.writes === undefined), { writes: "allow" }] : network;

/**
 * Which widget each Design System variant is, for a driver that draws a part alone (`renderPart`): from the Design System's sets
 * (system-generate.mjs), each set's part and the props the screens handed each variant it replays,
 * `{ [set]: { name, variants: { [variant]: props } } }`. A set with no part named is left out.
 */
export function specimenOf(sets = []) {
  const out = {};
  for (const set of sets) {
    if (!set?.id || !set.part) continue;
    const variants = {};
    for (const variant of set.variants ?? []) if (variant?.replay) variants[variant.id] = variant.props ?? {};
    out[set.id] = { name: set.part, variants };
  }
  return out;
}

/**
 * The launch inputs for one Open or one frame, in the form the platform's device call takes them: `{ args, env }` for iOS,
 * `{ extras }` for Android, `{ method, params }` for Flutter, `{ command, params }` for React Native. Absent values are left out.
 */
export function launchInputs(platform, { address, press, network } = {}) {
  const given = (value) => value !== undefined && value !== null && value !== "";
  const rules = given(network) ? (typeof network === "string" ? network : JSON.stringify(network)) : null;
  if (platform === "ios") {
    const names = LAUNCH.ios;
    const args = [];
    if (given(address)) args.push(names.address, String(address));
    if (given(press)) args.push(names.press, String(press));
    return { args, env: rules ? { [names.network]: rules } : {} };
  }
  if (platform === "android") {
    const names = LAUNCH.android;
    const extras = {};
    if (given(address)) extras[names.address] = String(address);
    if (given(press)) extras[names.press] = String(press);
    if (rules) extras[names.network] = rules;
    return { extras };
  }
  if (platform === "flutter" || platform === "react-native") {
    const params = {};
    if (given(address)) params.address = String(address);
    if (given(press)) params.press = String(press);
    if (given(network)) params.network = network;
    return platform === "flutter" ? { method: LAUNCH.flutter.method, params } : { command: LAUNCH["react-native"].command, params };
  }
  throw new Error(`there are no launch inputs for ${platform}: an address reaches a web page in its URL`);
}

/** The canvas's own query parameters: the pinned state, a slotted option, and the Open button's frame. */
const STATE_PARAM = "canvas";
const EXPLORE_PARAM = "explore";
const OPEN_PARAM = "design-canvas-open";
const OPTION_PAGE = /^(.*?)\/design-canvas\/explore\/([^/?#]+)\/([^/?#]+)\/([^/?#]+?)\/?$/;
const SYSTEM_PAGE = /^(.*?)\/design-canvas\/system(?:\/([^/?#]*))?\/?$/;

const decode = (text) => {
  try {
    return decodeURIComponent(text.replace(/\+/g, " "));
  } catch {
    return text;
  }
};

/** An option's three parts from `<canvas>/<question>/<option>`, or a thrown reason. */
function optionParts(value, address) {
  const parts = value.split("/");
  if (parts.length !== 3 || parts.some((part) => part.length === 0))
    throw new Error(`address ${address}: explore=${value} is not <canvas>/<question>/<option>`);
  return { slug: parts[0], question: parts[1], option: parts[2] };
}

/**
 * One frame's address, read: `{ kind, route, path, query, hash, state, explore, system }`.
 *
 *   kind     "screen" (a route of the app), "option" (an exploration's option page) or "system" (the Design System specimen)
 *   route    the app's own address with the canvas's parameters taken out, its own parameters kept as written ("/" for the
 *            option and specimen pages, or the base path they sit under)
 *   path     the route without its query; `query` the app's own parameters, decoded; `hash` the part after `#`, with the `#`
 *   state    the pinned state (`?canvas=`), or null
 *   explore  `{ slug, question, option, state }` for a slotted option (`explore=`) or an option page, else null
 *   system   `{ sets, cell }` for the specimen, else null
 *
 * `state` is the app's own parameter except beside `explore=` or on an option page, where it names the option's state. A full
 * `http(s)://` address is read from its path on. Anything else the canvas never writes is refused with the reason.
 */
export function parseCanvasAddress(address) {
  let text = typeof address === "string" ? address.trim() : "";
  if (/^https?:\/\//i.test(text)) {
    const url = new URL(text);
    text = `${url.pathname}${url.search}${url.hash}`;
  }
  if (!text.startsWith("/")) throw new Error(`address ${JSON.stringify(address ?? "")}: an address is a route starting with /, as the declaration writes it`);
  const hashAt = text.indexOf("#");
  const hash = hashAt === -1 ? "" : text.slice(hashAt);
  const beforeHash = hashAt === -1 ? text : text.slice(0, hashAt);
  const queryAt = beforeHash.indexOf("?");
  const pathPart = queryAt === -1 ? beforeHash : beforeHash.slice(0, queryAt);
  const pairs = (queryAt === -1 ? "" : beforeHash.slice(queryAt + 1))
    .split("&")
    .filter((pair) => pair.length > 0)
    .map((raw) => {
      const at = raw.indexOf("=");
      return { raw, key: decode(at === -1 ? raw : raw.slice(0, at)), value: decode(at === -1 ? "" : raw.slice(at + 1)) };
    });
  const valueOf = (key) => pairs.find((pair) => pair.key === key)?.value ?? null;

  const optionPage = OPTION_PAGE.exec(pathPart);
  const systemPage = optionPage ? null : SYSTEM_PAGE.exec(pathPart);
  const slotted = valueOf(EXPLORE_PARAM);
  const ownState = !optionPage && slotted === null;
  const canvasKeys = new Set([STATE_PARAM, EXPLORE_PARAM, OPEN_PARAM, ...(ownState ? [] : ["state"]), ...(systemPage ? ["cell"] : [])]);
  const kept = pairs.filter((pair) => !canvasKeys.has(pair.key));

  let kind = "screen";
  let path = pathPart;
  let explore = null;
  let system = null;
  if (optionPage) {
    kind = "option";
    path = optionPage[1] || "/";
    explore = { slug: decode(optionPage[2]), question: decode(optionPage[3]), option: decode(optionPage[4]), state: valueOf("state") };
  } else if (systemPage) {
    const sets = decode(systemPage[2] ?? "")
      .split(",")
      .map((one) => one.trim())
      .filter(Boolean);
    if (sets.length === 0) throw new Error(`address ${address}: /design-canvas/system/ names no set`);
    kind = "system";
    path = systemPage[1] || "/";
    system = { sets, cell: valueOf("cell") };
  } else if (slotted !== null) {
    explore = { ...optionParts(slotted, address), state: valueOf("state") };
  }
  const search = kept.map((pair) => pair.raw).join("&");
  return {
    kind,
    route: `${path}${search ? `?${search}` : ""}${hash}`,
    path,
    query: Object.fromEntries(kept.map((pair) => [pair.key, pair.value])),
    hash,
    state: valueOf(STATE_PARAM),
    explore,
    system,
  };
}

/** The web's mark attributes and the mark word each stands for on a device. */
const ATTRIBUTE_MARKS = {
  "data-explore-state": (value) => `explore-state:${value}`,
  "data-canvas-pinned": (value) => (value ? `${MARKS.pinned}:${value}` : MARKS.pinned),
  "data-system-ready": () => MARKS.systemReady,
  "data-testid": (value) => value,
};

/**
 * The mark a web `expectSelector` stands for on a device, `{ tag, box }`, or null when it names no mark a device tree carries.
 * `box` is true when the selector asks for something drawn (`:not(:empty)`), which a device reads as a node with a non-empty box.
 * Read: `[data-explore-state="<key>:<state>"]`, `[data-canvas-pinned]` (and `="unknown"`), `[data-system-ready]`,
 * `[data-testid=<id>]`, each with or without quotes and with an optional `:not(:empty)`.
 */
export function markOfSelector(selector) {
  const found = /^\s*\[\s*([\w-]+)\s*(?:=\s*(?:"([^"]*)"|'([^']*)'|([^\]\s]*)))?\s*\](:not\(:empty\))?\s*$/.exec(String(selector ?? ""));
  if (!found) return null;
  const toMark = ATTRIBUTE_MARKS[found[1]];
  if (!toMark) return null;
  const value = found[2] ?? found[3] ?? found[4] ?? "";
  if (found[1] !== "data-canvas-pinned" && found[1] !== "data-system-ready" && !value) return null;
  return { tag: toMark(value), box: Boolean(found[5]) };
}
