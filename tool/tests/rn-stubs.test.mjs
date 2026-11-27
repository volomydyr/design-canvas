/**
 * The canvas's part inside a React Native app: `CanvasNative` (stubs/rn/canvas-native.tsx), the React Native slot
 * (stubs/rn/canvas-slot.tsx) and the React Native specimen (core/system-specimen.native.tsx).
 *
 * The stubs are laid out as an install puts them (design-canvas/project, generated, core), bundled with esbuild with
 * `react-native` replaced by a small stand-in, and run in Node: the fiber reader over hand-built fibers shaped as React keeps
 * them, the commands one by one, and the whole line over the real canvas server's app channel with Node's WebSocket playing
 * the phone's.
 *
 *   node --test tool/tests/rn-stubs.test.mjs
 *
 * Two more parts run only when asked:
 *   - the type check, against an installed React Native app's own types: the rn-expo fixture once it is installed
 *     (tool/tests/fixtures/rn-expo/node_modules), or any Expo app named by CANVAS_RN_TYPES_APP;
 *   - the proof in Expo Go on an iOS simulator: CANVAS_RN_E2E=1 with CANVAS_RN_E2E_APP (an Expo app folder with its
 *     node_modules, which the test lays the stubs into) and CANVAS_RN_E2E_DEVICE (a simulator's UDID, booted or not; it is shut
 *     down again only when the test booted it). Run it alone, through the lab's heavy.sh.
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { parseCanvasAddress as referenceAddress } from "../drivers/contract.mjs";
import { checkTree, surfaceWords } from "../drivers/tree.mjs";

const SKILL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const STUBS = path.join(SKILL, "stubs", "rn");
const NATIVE = path.join(STUBS, "canvas-native.tsx");
const SLOT = path.join(STUBS, "canvas-slot.tsx");
const SPECIMEN = path.join(SKILL, "core", "system-specimen.native.tsx");
const CHANNEL = "/api/design-canvas/app-channel";

const scratch = mkdtempSync(path.join(tmpdir(), "canvas-rn-stubs-"));
/* Node's own fetch, kept before the probe wraps the global one: the test's requests to the server are not the app's. */
const nodeFetch = globalThis.fetch;
after(() => rmSync(scratch, { recursive: true, force: true }));

/* ------------------------------------------------------------------ the install layout and the bundle */

/** What an install of a React Native app writes beside the stubs, as small files. */
const GENERATED_EXPLORE = `import type { ReactNode } from "react";
import { Text } from "react-native";
export const OPTIONS: Record<string, { page?: boolean | string; states?: Record<string, (props?: any) => ReactNode> }> = {
  "trips/header/1-compact": { states: { default: (props?: any) => <Text>Compact {String(props?.count ?? "")}</Text> } },
  "trips/page/2-list": { page: true, states: { empty: () => <Text>No trips yet</Text> } },
};
`;
const SYSTEM = `import { Text } from "react-native";
import type { SystemDeclaration } from "../core/system";
export const SYSTEM: SystemDeclaration = {
  sets: [
    {
      id: "button", name: "Button", group: "Buttons", source: "components/ui/button.tsx",
      blocks: [{
        id: "variants", title: "Variants and states",
        rows: [{ id: "primary", label: "Primary" }, { id: "inverse", label: "Inverse", dark: true }],
        columns: [{ id: "default", label: "Default" }, { id: "disabled", label: "Disabled" }],
        render: (row: string, column: string) => (row === "inverse" && column === "disabled" ? null : <Text>Save {row} {column}</Text>),
      }],
    },
    {
      id: "broken", name: "Broken", group: "Other", source: "components/broken.tsx",
      blocks: [{
        id: "variants", title: "Variants",
        rows: [{ id: "only", label: "Only" }],
        columns: [{ id: "default", label: "Default" }],
        render: () => { throw new Error("needs a provider"); },
      }],
    },
  ],
};
`;

/** The stand-in for react-native: the few things the stubs use, host elements as plain tags, every call recorded. */
const FAKE_RN = `import { createElement } from "react";
export const calls = [];
const host = (name) => { const one = (props) => createElement("rn-" + name, props); one.displayName = name; return one; };
export const View = host("view");
export const Text = host("text");
export const ScrollView = host("scroll");
export const Platform = { OS: "ios", Version: "26.5", select: (one) => one.ios ?? one.default };
export const Dimensions = { get: () => ({ width: 402, height: 874, scale: 3, fontScale: 1 }) };
export const PixelRatio = { get: () => 3, getFontScale: () => 1 };
export const NativeModules = { SourceCode: { getConstants: () => ({ scriptURL: globalThis.__fakeScriptUrl ?? "http://127.0.0.1:8081/index.bundle?platform=ios" }) } };
export const LogBox = { ignoreAllLogs: (on) => calls.push(["ignoreAllLogs", on]) };
export const Keyboard = { dismiss: () => calls.push(["dismiss"]) };
export const InteractionManager = { runAfterInteractions: (fn) => { setTimeout(() => fn && fn(), 0); return { cancel() {} }; } };
export const Linking = { getInitialURL: async () => globalThis.__fakeInitialUrl ?? null, addEventListener: () => ({ remove() {} }) };
export const Share = { share: async () => (calls.push(["share"]), { action: "sharedAction" }), sharedAction: "sharedAction", dismissedAction: "dismissedAction" };
export const TextInput = Object.assign(host("text-input"), { State: { currentlyFocusedInput: () => globalThis.__fakeFocused ?? null } });
const flat = (style) => Array.isArray(style) ? Object.assign({}, ...style.map(flat)) : style && typeof style === "object" ? style : {};
export const StyleSheet = { flatten: flat, create: (one) => one, absoluteFillObject: { position: "absolute", left: 0, right: 0, top: 0, bottom: 0 } };
const NAMED = { white: 0xffffffff, black: 0xff000000, transparent: 0x00000000 };
export const processColor = (color) => {
  if (color === undefined || color === null) return null;
  if (typeof color === "number") return color;
  if (NAMED[color] !== undefined) return NAMED[color];
  const hex = /^#([0-9a-f]{6})$/i.exec(String(color));
  return hex ? (0xff000000 | parseInt(hex[1], 16)) >>> 0 : null;
};
`;

let probe;
let fakeRn;
let React;
let server;

before(async () => {
  for (const file of [NATIVE, SLOT, SPECIMEN]) assert.ok(existsSync(file), `${path.relative(SKILL, file)} is missing`);
  const root = path.join(scratch, "app");
  const put = (relative, text) => {
    const file = path.join(root, relative);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, text);
  };
  put("design-canvas/project/canvas-native.tsx", readFileSync(NATIVE, "utf8"));
  put("design-canvas/project/canvas-slot.tsx", readFileSync(SLOT, "utf8"));
  put("design-canvas/project/system.tsx", SYSTEM);
  put("design-canvas/core/system-specimen.native.tsx", readFileSync(SPECIMEN, "utf8"));
  put("design-canvas/core/system.ts", readFileSync(path.join(SKILL, "core", "system.ts"), "utf8"));
  put("design-canvas/core/system-id.mjs", readFileSync(path.join(SKILL, "core", "system-id.mjs"), "utf8"));
  if (existsSync(path.join(SKILL, "core", "system-id.d.mts"))) put("design-canvas/core/system-id.d.mts", readFileSync(path.join(SKILL, "core", "system-id.d.mts"), "utf8"));
  put("design-canvas/generated/explore.tsx", GENERATED_EXPLORE);
  put("node_modules/react-native/index.js", FAKE_RN);
  put("node_modules/react-native/package.json", '{ "name": "react-native", "main": "index.js" }');
  /* One React for the bundle and the renderer the test draws with. */
  symlinkSync(path.join(SKILL, "node_modules", "react"), path.join(root, "node_modules", "react"));
  put(
    "entry.tsx",
    `export * from "./design-canvas/project/canvas-native";
export { CanvasSlot } from "./design-canvas/project/canvas-slot";
export { SystemSpecimenNative } from "./design-canvas/core/system-specimen.native";
export { SYSTEM } from "./design-canvas/project/system";
export { OPTIONS } from "./design-canvas/generated/explore";
export * as fakeRn from "react-native";
`,
  );
  /* The canvas server's port file, as serve.mjs writes it once it listens (the port is the real server's, below). */
  const { createAppChannel, writeServerPort } = await import(pathToFileURL(path.join(SKILL, "tool", "server", "app-channel.mjs")).href);
  server = await channelServer(createAppChannel);
  writeServerPort(root, server.port, { platform: "react-native" });
  const require = createRequire(path.join(SKILL, "package.json"));
  const esbuild = require("esbuild");
  const out = path.join(root, "bundle.mjs");
  await esbuild.build({
    entryPoints: [path.join(root, "entry.tsx")],
    bundle: true,
    format: "esm",
    platform: "node",
    jsx: "automatic",
    outfile: out,
    nodePaths: [path.join(root, "node_modules"), path.join(SKILL, "node_modules")],
    external: ["react", "react/*"],
    logLevel: "silent",
  });
  globalThis.__DEV__ = true;
  probe = await import(pathToFileURL(out).href);
  fakeRn = probe.fakeRn;
  React = require("react");
});
after(async () => {
  probe?.stopCanvasNative?.();
  await server?.close();
});

/** The canvas server's app channel on its own listening server (the full server's wiring is proved in app-channel.test.mjs). */
async function channelServer(createAppChannel) {
  const http = await import("node:http");
  const channel = createAppChannel();
  const listener = http.createServer(async (req, res) => {
    const body = await new Promise((done) => {
      const parts = [];
      req.on("data", (one) => parts.push(one));
      req.on("end", () => done(Buffer.concat(parts)));
    });
    const request = new Request(`http://127.0.0.1${req.url}`, { method: req.method, headers: req.headers, body: req.method === "POST" ? body : undefined });
    const answer = await channel.answer(request);
    res.writeHead(answer.status, Object.fromEntries(answer.headers));
    res.end(Buffer.from(await answer.arrayBuffer()));
  });
  const seen = [];
  listener.on("upgrade", (req, socket, head) => {
    seen.push({ host: req.headers.host, origin: req.headers.origin ?? null });
    if (new URL(req.url, "http://x").pathname === CHANNEL) channel.accept(req, socket, head);
    else socket.destroy();
  });
  await new Promise((done) => listener.listen(0, "127.0.0.1", done));
  const port = listener.address().port;
  return {
    port,
    seen,
    channel,
    post: async (command, params = {}, timeoutMs) =>
      (await nodeFetch(`http://127.0.0.1:${port}${CHANNEL}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ command, params, timeoutMs }) })).json(),
    close: () =>
      new Promise((done) => {
        channel.close();
        listener.closeAllConnections?.();
        listener.close(() => done());
      }),
  };
}

/* ------------------------------------------------------------------ hand-built fibers, shaped as React keeps them */

const TAGS = { function: 0, class: 1, root: 3, host: 5, text: 6, provider: 10, forwardRef: 11, offscreen: 22 };
let boxes = new Map();
let measured = [];

/** A component type with a name, as a development build keeps it. */
const named = (name, render = () => null) => Object.defineProperty(render, "name", { value: name });

/**
 * One fiber: `kind` a component (a function), a host name (a string) or text; children nest; `owner` is the component that
 * wrote it (`_debugOwner`). A host's `box` is what measuring it answers; `pi: false` leaves it without a public instance, so
 * only the Fabric UI manager can measure it.
 */
function f(type, props = {}, children = [], { owner = null, box = null, pi = true, tag = null, state = null } = {}) {
  const fiber = {
    tag: tag ?? (typeof type === "function" ? (type.prototype?.isReactComponent ? TAGS.class : TAGS.function) : typeof type === "string" ? TAGS.host : TAGS.text),
    type,
    key: null,
    memoizedProps: props,
    memoizedState: state,
    stateNode: null,
    return: null,
    child: null,
    sibling: null,
    alternate: null,
    _debugOwner: owner,
  };
  if (fiber.tag === TAGS.host) {
    const node = { fabricNode: `${type}#${boxes.size}` };
    boxes.set(node.fabricNode, box ?? { x: 0, y: 0, w: 0, h: 0 });
    const measure = (callback) => {
      measured.push("publicInstance");
      const b = boxes.get(node.fabricNode);
      callback(b.x, b.y, b.w, b.h);
    };
    fiber.stateNode = { node, canonical: { currentProps: props, publicInstance: pi ? { measureInWindow: measure, __internalInstanceHandle: fiber, focus: () => (globalThis.__fakeFocused = fiber.stateNode.canonical.publicInstance) } : null } };
  }
  let last = null;
  for (const child of children) {
    child.return = fiber;
    if (last) last.sibling = child;
    else fiber.child = child;
    last = child;
  }
  return fiber;
}
const text = (words, owner) => f(null, words, [], { owner, tag: TAGS.text });

/** A root holding `app`, installed where React DevTools' hook keeps roots, and the Fabric UI manager measuring by node. */
function mount(app) {
  const root = f(null, {}, [app], { tag: TAGS.root });
  const fiberRoot = { current: root };
  root.stateNode = fiberRoot;
  const commits = [];
  globalThis.__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
    renderers: new Map([[1, { rendererPackageName: "react-native-renderer" }]]),
    getFiberRoots: () => new Set([fiberRoot]),
    onCommitFiberRoot: (...args) => commits.push(args),
  };
  globalThis.nativeFabricUIManager = {
    measureInWindow: (node, callback) => {
      measured.push("fabric");
      const b = boxes.get(node.fabricNode);
      callback(b.x, b.y, b.w, b.h);
    },
    dispatchCommand: (node, name, args) => fakeRn.calls.push(["dispatchCommand", node.fabricNode, name, args]),
  };
  probe.resetCanvasNativeForTests?.();
  return { root, fiberRoot, commits };
}

/* React Native's own components, as the fibers name them. */
const Pressable = named("Pressable");
const TextComp = named("Text");
const ViewComp = named("View");
const TextInputComp = named("TextInput");
const Switch = named("Switch");
const Modal = named("Modal");
class ScrollViewClass {
  scrollTo(to) {
    fakeRn.calls.push(["scrollTo", to]);
  }
}
ScrollViewClass.prototype.isReactComponent = {};
Object.defineProperty(ScrollViewClass, "name", { value: "ScrollView" });
/* The project's own components. */
const TripsScreen = named("TripsScreen");
const Button = named("Button");
const TripCard = named("TripCard");

/**
 * The trips screen: a heading, a Button part (the project's) around a Pressable, a hand-drawn Pressable copy in TripCard, a
 * text field, a switch, a scroll view, the canvas's mark, and (when `dialog`) an open Modal with its own button.
 */
function tripsApp({ dialog = false, presses = [], typed = [], toggled = [], submitted = [] } = {}) {
  const screen = f(TripsScreen, {}, [], {});
  const heading = f(TextComp, { accessibilityRole: "header" }, [f("RCTText", { accessibilityRole: "header" }, [text("Trips")], { owner: null, box: { x: 16, y: 60, w: 200, h: 34 } })], { owner: screen });
  const buttonPart = f(Button, { title: "Add trip", variant: "primary" }, [], { owner: screen });
  const pressable = f(Pressable, { onPress: () => presses.push("Add trip"), accessibilityLabel: "Add trip", testID: "add-trip" }, [], { owner: buttonPart });
  pressable.child = null;
  const hostButton = f("RCTView", { accessible: true, onClick: () => {}, testID: "add-trip", accessibilityLabel: "Add trip", style: { backgroundColor: "#20A9B9", borderRadius: 8, height: 44, paddingTop: 10, paddingLeft: 16 } }, [f("RCTText", {}, [text("Add trip")], { owner: buttonPart, box: { x: 32, y: 120, w: 80, h: 20 } })], { owner: pressable, box: { x: 16, y: 110, w: 120, h: 44 } });
  pressable.child = hostButton;
  hostButton.return = pressable;
  buttonPart.child = pressable;
  pressable.return = buttonPart;
  const card = f(TripCard, { name: "Lisbon" }, [], { owner: screen });
  const rawPress = f(Pressable, { onPress: () => presses.push("Open Lisbon") }, [], { owner: card });
  const rawHost = f("RCTView", { accessible: true, onClick: () => {}, style: { backgroundColor: "#ffffff", borderWidth: 1, borderColor: "#dddddd", height: 44 } }, [f("RCTText", {}, [text("Open Lisbon")], { owner: card, box: { x: 30, y: 180, w: 90, h: 20 } })], { owner: rawPress, box: { x: 16, y: 170, w: 160, h: 44 }, pi: false });
  rawPress.child = rawHost;
  rawHost.return = rawPress;
  card.child = rawPress;
  rawPress.return = card;
  const input = f(TextInputComp, { placeholder: "Search trips", value: "", onChangeText: (value) => typed.push(value), onSubmitEditing: (event) => submitted.push(event.nativeEvent.text) }, [f("RCTSinglelineTextInputView", { placeholder: "Search trips" }, [], { owner: null, box: { x: 16, y: 230, w: 370, h: 40 } })], { owner: screen });
  const toggle = f(Switch, { value: true, onValueChange: (value) => toggled.push(value), accessibilityLabel: "Reminders" }, [f("RCTSwitch", { value: true, accessibilityLabel: "Reminders" }, [], { owner: null, box: { x: 330, y: 290, w: 51, h: 31 } })], { owner: screen });
  const scrollInstance = new ScrollViewClass();
  const content = f("RCTScrollContentView", {}, [f("RCTText", {}, [text("Porto, far below")], { owner: screen, box: { x: 16, y: 1400, w: 200, h: 20 } })], { owner: null, box: { x: 0, y: 340, w: 402, h: 1200 } });
  const scrollHost = f("RCTScrollView", {}, [content], { owner: null, box: { x: 0, y: 340, w: 402, h: 500 } });
  const scroll = f(ScrollViewClass, {}, [scrollHost], { owner: screen });
  scroll.stateNode = scrollInstance;
  const hidden = f(null, { mode: "hidden" }, [f("RCTText", {}, [text("A tab not showing")], { box: { x: 0, y: 0, w: 100, h: 20 } })], { tag: TAGS.offscreen, state: { hidden: true } });
  const kids = [heading, buttonPart, card, input, toggle, scroll, hidden];
  if (dialog) {
    const dialogButton = f(Pressable, { onPress: () => presses.push("Cancel") }, [f("RCTView", { accessible: true, onClick: () => {} }, [f("RCTText", {}, [text("Cancel")], { owner: screen, box: { x: 60, y: 520, w: 60, h: 20 } })], { box: { x: 50, y: 510, w: 120, h: 44 } })], { owner: screen });
    kids.push(f(Modal, { visible: true, transparent: true }, [f("RCTModalHostView", { visible: true }, [f("RCTText", { accessibilityRole: "header" }, [text("Delete trip?")], { owner: screen, box: { x: 50, y: 450, w: 200, h: 30 } }), dialogButton], { owner: null, box: { x: 0, y: 0, w: 402, h: 874 } })], { owner: screen }));
  }
  const body = f("RCTView", { style: { flex: 1 } }, kids, { owner: screen, box: { x: 0, y: 0, w: 402, h: 874 } });
  screen.child = body;
  body.return = screen;
  return screen;
}

/* ------------------------------------------------------------------ the tests */

test("the stubs are where the installer copies them from", () => {
  for (const file of [NATIVE, SLOT, SPECIMEN]) assert.ok(existsSync(file), path.relative(SKILL, file));
  const native = readFileSync(NATIVE, "utf8");
  assert.match(native, /DELETE WITH: the design-canvas\/ folder/);
  assert.match(native, /from "\.\.\/generated\/canvas-server"/, "the server's port comes from the file serve.mjs writes");
  assert.doesNotMatch(native, /from "expo-router"|from "@react-navigation/, "no import an app without that router would fail to bundle");
  assert.doesNotMatch(readFileSync(SLOT, "utf8"), /window\.|<div|"use client"/, "the slot has no DOM");
});

test("the probe reads every canvas address exactly as drivers/contract.mjs does", () => {
  const addresses = [
    "/",
    "/trips",
    "/trips?canvas=signed-out",
    "/trips?sort=new&canvas=empty#top",
    "/items/42?tab=notes",
    "/trips?explore=trips/header/1-compact&state=default",
    "/trips?explore=trips/header/1-compact&state=default&design-canvas-open=main~home&sort=new",
    "/design-canvas/explore/trips/page/2-list?state=empty",
    "/base/design-canvas/explore/trips/page/2-list/?state=empty&canvasOpen=3",
    "/design-canvas/system/button,badge?cell=variants/primary/default",
    "/design-canvas/system/button",
    "http://127.0.0.1:8081/trips?canvas=a%20b",
    "/search?q=a+b&canvas=x",
  ];
  for (const address of addresses) assert.deepEqual(probe.parseCanvasAddress(address), referenceAddress(address), address);
  for (const wrong of ["trips", "", "/trips?explore=only-two/parts", "/design-canvas/system/"]) {
    assert.throws(() => referenceAddress(wrong), undefined, `the reference refuses ${JSON.stringify(wrong)}`);
    assert.throws(() => probe.parseCanvasAddress(wrong), undefined, `the probe refuses ${JSON.stringify(wrong)}`);
  }
});

test("tree: the fiber walk answers the driver's tree, boxes from the public instance or the Fabric UI manager", async () => {
  boxes = new Map();
  mount(tripsApp());
  measured = [];
  const tree = await probe.canvasCommand("tree", {});
  assert.deepEqual(checkTree(tree), [], JSON.stringify(tree, null, 1).slice(0, 2000));
  assert.deepEqual(tree.surfaces, []);
  const byLabel = (label) => tree.nodes.find((node) => node.label === label);
  assert.equal(byLabel("Trips").role, "heading");
  assert.deepEqual(byLabel("Add trip").box, { x: 16, y: 110, w: 120, h: 44 });
  assert.equal(byLabel("Add trip").role, "button");
  assert.equal(byLabel("Add trip").tag, "add-trip");
  assert.ok(byLabel("Add trip").actions.includes("tap"));
  assert.equal(tree.nodes.filter((node) => node.label === "Add trip").length, 1, "a button's own words are its name, not another node");
  assert.deepEqual(byLabel("Open Lisbon").box, { x: 16, y: 170, w: 160, h: 44 }, "measured through nativeFabricUIManager when no public instance exists");
  const field = tree.nodes.find((node) => node.role === "textbox");
  assert.equal(field.hint, "Search trips");
  assert.deepEqual(field.actions.sort(), ["focus", "key", "setText", "tap"]);
  const toggle = byLabel("Reminders");
  assert.equal(toggle.role, "switch");
  assert.equal(toggle.selected, true);
  assert.ok(byLabel("Porto, far below").actions.includes("scroll"), "a node inside a scroll view can be scrolled into view");
  assert.equal(byLabel("A tab not showing"), undefined, "a hidden subtree is not on screen");
  assert.ok(measured.includes("publicInstance") && measured.includes("fabric"));
  assert.match(surfaceWords(tree).join("\n"), /Trips\nAdd trip\nOpen Lisbon/);
});

test("tree: an open Modal is the open surface, the screen under it", async () => {
  boxes = new Map();
  mount(tripsApp({ dialog: true }));
  const tree = await probe.canvasCommand("tree", {});
  assert.deepEqual(checkTree(tree), []);
  assert.equal(tree.surfaces.length, 1);
  assert.equal(tree.surfaces[0].role, "dialog");
  assert.equal(tree.surfaces[0].title, "Delete trip?");
  assert.equal(tree.nodes.find((node) => node.label === "Cancel").surface, 0);
  assert.equal(tree.nodes.find((node) => node.label === "Add trip").surface, null);
  assert.deepEqual(surfaceWords(tree), ["Delete trip?", "Cancel"]);
});

test("act: tap, setText, key, switch and scroll reach the app's own handlers", async () => {
  boxes = new Map();
  const seen = { presses: [], typed: [], toggled: [], submitted: [] };
  mount(tripsApp(seen));
  fakeRn.calls.length = 0;
  const tree = await probe.canvasCommand("tree", {});
  const node = (label) => tree.nodes.find((one) => one.label === label);
  assert.deepEqual(await probe.canvasCommand("act", { node: node("Add trip"), action: "tap" }), { ok: true });
  assert.deepEqual(await probe.canvasCommand("act", { node: node("Open Lisbon").id, action: "tap" }), { ok: true });
  assert.deepEqual(seen.presses, ["Add trip", "Open Lisbon"]);
  const field = tree.nodes.find((one) => one.role === "textbox");
  assert.deepEqual(await probe.canvasCommand("act", { node: field, action: "setText", text: "Porto" }), { ok: true });
  assert.deepEqual(seen.typed, ["Porto"]);
  assert.deepEqual(await probe.canvasCommand("act", { node: field, action: "key", text: "Enter" }), { ok: true });
  assert.equal(seen.submitted.length, 1);
  assert.deepEqual(await probe.canvasCommand("act", { node: node("Reminders"), action: "tap" }), { ok: true });
  assert.deepEqual(seen.toggled, [false]);
  assert.deepEqual(await probe.canvasCommand("act", { node: node("Porto, far below"), action: "scroll" }), { ok: true });
  assert.deepEqual(fakeRn.calls.find((one) => one[0] === "scrollTo"), ["scrollTo", { x: 0, y: 700, animated: false }], "the node brought to the top of its scroll view");
  const missing = await probe.canvasCommand("act", { node: "nope", action: "tap" });
  assert.equal(missing.ok, false);
  assert.match(missing.why, /no node/);
  const wrong = await probe.canvasCommand("act", { node: node("Trips"), action: "setText", text: "x" });
  assert.equal(wrong.ok, false);
});

test("claims and boxes are read from the open surface", async () => {
  boxes = new Map();
  mount(tripsApp({ dialog: true }));
  const claims = await probe.canvasCommand("claims", { expect: ["Delete trip?", "Add trip"], expectMissing: ["Saved"] });
  assert.deepEqual(claims.expect, [{ text: "Delete trip?", ok: true }, { text: "Add trip", ok: false, why: "under another surface" }]);
  assert.deepEqual(claims.expectMissing, [{ text: "Saved", ok: true }]);
  const found = await probe.canvasCommand("boxes", { targets: ["Cancel", "tag=add-trip", "Nothing"] });
  assert.deepEqual(found.boxes[0], { target: "Cancel", box: { x: 50, y: 510, w: 120, h: 44 } });
  assert.deepEqual(found.boxes[1].box, { x: 16, y: 110, w: 120, h: 44 });
  assert.equal(found.boxes[2].box, null);
});

test("drawn: what each component drew, in picture pixels, with hand-drawn copies", async () => {
  boxes = new Map();
  mount(tripsApp());
  const names = { files: ["TripsScreen", "Button", "TripCard"], project: ["TripsScreen", "Button", "TripCard"], parts: { Button: ["button"] }, looks: {}, jobs: { button: "button" } };
  const drawn = await probe.canvasCommand("drawn", { names });
  assert.ok(drawn.drew.Button, Object.keys(drawn.drew).join(", "));
  assert.deepEqual(drawn.drew.Button.boxes[0], { x: 48, y: 330, w: 360, h: 132 }, "points times the pixel ratio");
  assert.deepEqual(drawn.drew.Button.v?.[0]?.p, { title: "Add trip", variant: "primary" }, "what the screen handed the part");
  assert.ok(drawn.drew.TripCard);
  assert.equal(drawn.copies.button?.length, 1, JSON.stringify(drawn.copies));
  assert.equal(drawn.copies.button[0].by, "TripCard");
  assert.match(drawn.copies.button[0].look, /^rgba\(255, 255, 255, 1\)\|/);
  assert.deepEqual(drawn.parts.button?.[0], { x: 48, y: 330, w: 360, h: 132 });
});

test("network: holds, fails and answers by address or operation, aborts writes, and idle waits for what is in flight", async () => {
  const sent = [];
  globalThis.fetch = async (url, init = {}) => {
    sent.push(`${init.method ?? "GET"} ${url}`);
    return new Response(JSON.stringify({ live: true }), { status: 200, headers: { "content-type": "application/json" } });
  };
  probe.installNetworkWrapper?.();
  await probe.canvasCommand("release", {});
  assert.equal((await fetch("http://api.test/api/items/1", { method: "DELETE" })).status, 200, "nothing is refused while no tool drives the app");
  sent.length = 0;
  const reply = await probe.canvasCommand("network", {
    rules: [{ hold: "/api/slow" }, { fail: "/api/trips", message: "Offline" }, { answer: "TripList", data: { trips: [] } }, { answer: "/api/me", data: { name: "Ana" } }],
  });
  assert.equal(reply.ok, true);
  const failed = await fetch("http://api.test/api/trips");
  assert.equal(failed.status, 500);
  assert.deepEqual(await failed.json(), { error: "Offline" });
  assert.deepEqual(await (await fetch("http://api.test/api/me")).json(), { name: "Ana" });
  const graph = await fetch("http://api.test/graphql", { method: "POST", body: JSON.stringify({ query: "query TripList { trips { id } }" }) });
  assert.deepEqual(await graph.json(), { data: { trips: [] } });
  await assert.rejects(fetch("http://api.test/api/items/1", { method: "DELETE" }), /canvas/i, "a write is aborted");
  await assert.rejects(fetch("http://api.test/graphql", { method: "POST", body: JSON.stringify({ query: "mutation SaveTrip { save }" }) }), /canvas/i);
  assert.equal((await fetch("http://127.0.0.1:8081/symbolicate", { method: "POST", body: "{}" })).status, 200, "the bundler's own address is not the app's data");
  assert.deepEqual(sent, ["POST http://127.0.0.1:8081/symbolicate"], "nothing else reached the network");
  let held = false;
  fetch("http://api.test/api/slow").then(
    () => (held = true),
    () => {},
  );
  const idle = await probe.canvasCommand("idle", { ms: 600 });
  assert.equal(idle.ok, true);
  assert.equal(held, false, "a held request never answers");
  const report = await probe.canvasCommand("requests", {});
  assert.equal(report.held, 1);
  assert.deepEqual(report.hits.map((one) => one.count), [1, 1, 1, 1]);
  assert.equal(report.blocked.length, 2);
  const waiting = fetch("http://api.test/api/slow").then(
    () => "answered",
    (error) => String(error?.message ?? error),
  );
  await probe.canvasCommand("release", {});
  assert.match(await waiting, /canvas/i, "a held request is aborted once its rules no longer apply");
  assert.equal((await fetch("http://api.test/api/items/2", { method: "DELETE" })).status, 200, "released: the app is the person's again");
});

test("chrome: quiet turns LogBox off and puts the keyboard away", async () => {
  fakeRn.calls.length = 0;
  assert.deepEqual(await probe.canvasCommand("chrome", { quiet: true }), { ok: true });
  assert.deepEqual(fakeRn.calls, [["ignoreAllLogs", true], ["dismiss"]]);
});

test("open: a pinned state through the app's pin, a slotted option in the store, the specimen and an option page as overlays", async () => {
  boxes = new Map();
  mount(tripsApp());
  const pinned = [];
  probe.configureCanvasNative({ pin: (state) => (pinned.push(state), state === "signed-out"), navigate: (route) => pinned.push(`go ${route}`) });
  let reply = await probe.canvasCommand("open", { address: "/trips?canvas=signed-out", press: 1 });
  assert.equal(reply.ok, true, reply.why);
  assert.deepEqual(pinned, ["signed-out", "go /trips"]);
  assert.equal(probe.canvasAsked().pinned, "canvas-pinned");
  reply = await probe.canvasCommand("open", { address: "/trips?canvas=nobody" });
  assert.equal(reply.known, false);
  assert.equal(probe.canvasAsked().pinned, "canvas-pinned:unknown");
  reply = await probe.canvasCommand("open", { address: "/trips?explore=trips/header/1-compact&state=default" });
  assert.deepEqual(probe.canvasAsked().explore, { key: "trips/header/1-compact", state: "default" });
  reply = await probe.canvasCommand("open", { address: "/design-canvas/system/button?cell=variants/primary/default" });
  assert.deepEqual(probe.canvasAsked().overlay, { kind: "system", sets: ["button"], cell: "variants/primary/default" });
  reply = await probe.canvasCommand("open", { address: "/design-canvas/explore/trips/page/2-list?state=empty" });
  assert.deepEqual(probe.canvasAsked().overlay, { kind: "option", key: "trips/page/2-list", state: "empty" });
  const refused = await probe.canvasCommand("open", { address: "trips" });
  assert.equal(refused.ok, false);
  probe.configureCanvasNative({});
});

test("slot: the real element unless the probe asked one of its options, drawn with the screen's props", async () => {
  const { renderToStaticMarkup } = createRequire(path.join(SKILL, "package.json"))("react-dom/server");
  const h = React.createElement;
  const real = () => h(probe.CanvasSlot, { name: "trips/header", props: { count: 3 } }, h("rn-text", null, "Real header"));
  await probe.canvasCommand("open", { address: "/trips" });
  assert.equal(renderToStaticMarkup(real()), "<rn-text>Real header</rn-text>");
  await probe.canvasCommand("open", { address: "/trips?explore=trips/header/1-compact&state=default" });
  assert.equal(renderToStaticMarkup(real()), "<rn-text>Compact 3</rn-text>");
  await probe.canvasCommand("open", { address: "/trips?explore=trips/header/9-missing&state=default" });
  assert.equal(renderToStaticMarkup(real()), "<rn-text>Real header</rn-text>", "an option the registry lacks leaves the real element");
  await probe.canvasCommand("open", { address: "/trips?explore=other/header/1-compact&state=default" });
  assert.equal(renderToStaticMarkup(real()), "<rn-text>Real header</rn-text>", "another slot's option");
});

test("specimen: every cell drawn alone and tagged, a throwing cell is its own failure, the ready mark", async () => {
  const { renderToStaticMarkup } = createRequire(path.join(SKILL, "package.json"))("react-dom/server");
  const html = renderToStaticMarkup(React.createElement(probe.SystemSpecimenNative, { system: probe.SYSTEM, sets: ["button", "broken"], cell: null }));
  for (const tag of ["canvas-cell:button/primary/default", "canvas-cell:button/primary/disabled", "canvas-cell:button/inverse/default", "canvas-system-ready"])
    assert.match(html, new RegExp(`testID="${tag}"`), tag);
  assert.doesNotMatch(html, /canvas-cell:button\/inverse\/disabled/, "a combination that does not exist draws nothing");
  assert.match(html, /canvas-cell:broken\/only\/default/);
  assert.match(html, /needs a provider/, "the failing cell says why, the others still draw");
  assert.match(html, /Save primary default/);
  const one = renderToStaticMarkup(React.createElement(probe.SystemSpecimenNative, { system: probe.SYSTEM, sets: ["button"], cell: "variants/inverse/default" }));
  assert.doesNotMatch(one, /canvas-cell:button\/primary/);
  assert.match(one, /canvas-cell:button\/inverse\/default/);
  const described = await probe.canvasCommand("system", {});
  assert.deepEqual(described.sets.map((set) => set.id), ["button", "broken"]);
  assert.equal(typeof described.sets[0].blocks[0].render, "undefined");
});

test("over the canvas server's app channel: hello, then one reply per command", async () => {
  boxes = new Map();
  mount(tripsApp());
  globalThis.__fakeScriptUrl = "http://127.0.0.1:8081/index.bundle?platform=ios";
  probe.startCanvasNative();
  const until = async (check, ms = 5000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (await check()) return true;
      await new Promise((done) => setTimeout(done, 25));
    }
    return false;
  };
  assert.ok(await until(() => server.channel.status().connected), "the probe connected to the port in generated/canvas-server.ts");
  assert.ok(await until(() => server.channel.status().hello), "and said hello");
  const hello = server.channel.status().hello;
  assert.equal(hello.app, "design-canvas");
  assert.equal(hello.platform, "ios");
  assert.deepEqual(hello.window, { w: 402, h: 874 });
  assert.equal(hello.scale, 3);
  assert.equal(hello.hook, true);
  const tree = await server.post("tree", {});
  assert.equal(tree.ok, true, tree.why);
  assert.deepEqual(checkTree(tree.reply), []);
  const unknown = await server.post("fly", {});
  assert.equal(unknown.ok, false);
  assert.match(unknown.why, /fly/);
  assert.equal(server.seen.at(-1).host, `127.0.0.1:${server.port}`);
  probe.stopCanvasNative();
  assert.ok(await until(() => !server.channel.status().connected), "and left when stopped");
});

test("the canvas's part stays out of production builds and test runs", () => {
  assert.equal(probe.canvasNativeAllowed(), true);
  globalThis.__DEV__ = false;
  assert.equal(probe.canvasNativeAllowed(), false);
  globalThis.__DEV__ = true;
  process.env.JEST_WORKER_ID = "1";
  assert.equal(probe.canvasNativeAllowed(), false);
  delete process.env.JEST_WORKER_ID;
});

/* ------------------------------------------------------------------ the type check, against an installed app's types */

const typesApp = process.env.CANVAS_RN_TYPES_APP ?? path.join(SKILL, "tool", "tests", "fixtures", "rn-expo");
const tsc = path.join(typesApp, "node_modules", "typescript", "bin", "tsc");
test(
  "the stubs type-check against an installed React Native app's own types",
  { skip: existsSync(tsc) && existsSync(path.join(typesApp, "node_modules", "react-native")) ? false : "the rn-expo fixture is not installed (set CANVAS_RN_TYPES_APP to an Expo app with its node_modules)", timeout: 300_000 },
  () => {
    const dir = mkdtempSync(path.join(realpathSync(typesApp), ".canvas-types-"));
    try {
      const put = (relative, textOf) => {
        mkdirSync(path.dirname(path.join(dir, relative)), { recursive: true });
        writeFileSync(path.join(dir, relative), textOf);
      };
      put("design-canvas/project/canvas-native.tsx", readFileSync(NATIVE, "utf8"));
      put("design-canvas/project/canvas-slot.tsx", readFileSync(SLOT, "utf8"));
      put("design-canvas/project/system.tsx", SYSTEM);
      put("design-canvas/core/system-specimen.native.tsx", readFileSync(SPECIMEN, "utf8"));
      put("design-canvas/core/system.ts", readFileSync(path.join(SKILL, "core", "system.ts"), "utf8"));
      put("design-canvas/core/system-id.mjs", readFileSync(path.join(SKILL, "core", "system-id.mjs"), "utf8"));
      if (existsSync(path.join(SKILL, "core", "system-id.d.mts"))) put("design-canvas/core/system-id.d.mts", readFileSync(path.join(SKILL, "core", "system-id.d.mts"), "utf8"));
      put("design-canvas/generated/explore.tsx", GENERATED_EXPLORE);
      put("design-canvas/generated/canvas-server.ts", 'export const CANVAS_SERVER_PORT = 4100;\nexport const APP_CHANNEL_PATH = "/api/design-canvas/app-channel";\n');
      put(
        "tsconfig.json",
        JSON.stringify({
          extends: existsSync(path.join(typesApp, "node_modules", "expo", "tsconfig.base.json")) ? "expo/tsconfig.base" : undefined,
          compilerOptions: { strict: true, noEmit: true, jsx: "react-jsx", skipLibCheck: true, allowJs: true, typeRoots: [path.join(typesApp, "node_modules", "@types")] },
          include: ["design-canvas/**/*.ts", "design-canvas/**/*.tsx", "design-canvas/**/*.d.mts"],
        }),
      );
      const run = spawnSync(process.execPath, [tsc, "-p", path.join(dir, "tsconfig.json")], { cwd: dir, encoding: "utf8" });
      assert.equal(run.status, 0, `${run.stdout}\n${run.stderr}`.trim().split("\n").slice(0, 40).join("\n"));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
);

/* ------------------------------------------------------------------ the proof in Expo Go */

const E2E_APP = process.env.CANVAS_RN_E2E_APP;
const E2E_DEVICE = process.env.CANVAS_RN_E2E_DEVICE;
const e2eSkip =
  process.env.CANVAS_RN_E2E !== "1"
    ? "set CANVAS_RN_E2E=1, CANVAS_RN_E2E_APP and CANVAS_RN_E2E_DEVICE to prove the probe in Expo Go (run alone, through heavy.sh)"
    : !E2E_APP || !existsSync(path.join(E2E_APP, "node_modules", "expo"))
      ? "CANVAS_RN_E2E_APP is not an Expo app with its node_modules"
      : !E2E_DEVICE
        ? "CANVAS_RN_E2E_DEVICE names no simulator"
        : false;

test("in Expo Go: React DevTools' hook and _debugOwner are there, and a Fabric fiber is measured both ways", { skip: e2eSkip, timeout: 600_000 }, async (t) => {
  const run = (command, args, options = {}) => spawnSync(command, args, { encoding: "utf8", ...options });
  const simctl = (...args) => run("xcrun", ["simctl", ...args]);
  const app = realpathSync(E2E_APP);
  /* The app is a lab copy made for this proof: its screens are replaced, so a folder without the marker is refused. */
  assert.ok(existsSync(path.join(app, ".canvas-rn-e2e")), `${app} has no .canvas-rn-e2e marker: the proof writes its own screens there`);
  /* The stubs and the screens laid into the app, as an install and a person would. */
  const put = (relative, textOf) => {
    mkdirSync(path.dirname(path.join(app, relative)), { recursive: true });
    writeFileSync(path.join(app, relative), textOf);
  };
  put("design-canvas/project/canvas-native.tsx", readFileSync(NATIVE, "utf8"));
  put("design-canvas/project/canvas-slot.tsx", readFileSync(SLOT, "utf8"));
  put("design-canvas/project/system.tsx", SYSTEM);
  put("design-canvas/core/system-specimen.native.tsx", readFileSync(SPECIMEN, "utf8"));
  put("design-canvas/core/system.ts", readFileSync(path.join(SKILL, "core", "system.ts"), "utf8"));
  put("design-canvas/core/system-id.mjs", readFileSync(path.join(SKILL, "core", "system-id.mjs"), "utf8"));
  put("design-canvas/generated/explore.tsx", GENERATED_EXPLORE);
  for (const [relative, source] of Object.entries(E2E_SCREENS)) put(relative, source);
  const { createAppChannel, writeServerPort } = await import(pathToFileURL(path.join(SKILL, "tool", "server", "app-channel.mjs")).href);
  const live = await channelServer(createAppChannel);
  t.after(() => live.close());
  writeServerPort(app, live.port, { platform: "react-native" });

  /* Metro, on a port of its own, offline. */
  const metroPort = 8000 + Math.floor(Math.random() * 800);
  const metroLog = [];
  const metro = spawn(process.execPath, [path.join(app, "node_modules", "expo", "bin", "cli"), "start", "--port", String(metroPort), "--offline", "--clear"], {
    cwd: app,
    env: { ...process.env, CI: "1", EXPO_OFFLINE: "1", EXPO_NO_TELEMETRY: "1", BROWSER: "none" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  metro.stdout.on("data", (one) => metroLog.push(String(one)));
  metro.stderr.on("data", (one) => metroLog.push(String(one)));
  t.after(() => metro.kill("SIGTERM"));
  const until = async (check, ms) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (await check()) return true;
      await new Promise((done) => setTimeout(done, 250));
    }
    return false;
  };
  assert.ok(
    await until(async () => (await fetch(`http://127.0.0.1:${metroPort}/status`).then((one) => one.text()).catch(() => "")).includes("packager-status:running"), 120_000),
    `Metro did not start:\n${metroLog.join("").slice(-2000)}`,
  );

  /* The simulator: booted when it was not (and shut again after), Expo Go from Expo's own cache when missing. */
  const state = simctl("list", "devices", "-j");
  const device = Object.values(JSON.parse(state.stdout).devices).flat().find((one) => one.udid === E2E_DEVICE);
  assert.ok(device, `no simulator ${E2E_DEVICE}`);
  if (device.state !== "Booted") {
    assert.equal(simctl("boot", E2E_DEVICE).status, 0);
    t.after(() => simctl("shutdown", E2E_DEVICE));
  }
  simctl("bootstatus", E2E_DEVICE, "-b");
  if (simctl("get_app_container", E2E_DEVICE, "host.exp.Exponent").status !== 0) {
    const cache = path.join(process.env.HOME, ".expo", "ios-simulator-app-cache");
    const goApp = ["Expo-Go-56.0.4.tar.app", "Expo-Go-56.0.3.tar.app"].map((one) => path.join(cache, one)).find(existsSync);
    assert.ok(goApp, "Expo Go 56 is not in Expo's simulator cache");
    assert.equal(simctl("install", E2E_DEVICE, goApp).status, 0);
  }
  simctl("spawn", E2E_DEVICE, "defaults", "write", "host.exp.Exponent", "EXDevMenuIsOnboardingFinished", "-bool", "YES");
  /* A fresh phone asks "Open in Expo Go?" for the first exp:// link; Expo's own CLI approves the scheme in this file first. */
  const approvals = path.join(process.env.HOME, "Library/Developer/CoreSimulator/Devices", E2E_DEVICE, "data/Library/Preferences/com.apple.launchservices.schemeapproval.plist");
  const approved = existsSync(approvals) ? JSON.parse(run("plutil", ["-convert", "json", "-o", "-", approvals]).stdout || "{}") : {};
  approved["com.apple.CoreSimulator.CoreSimulatorBridge-->exp"] = "host.exp.Exponent";
  mkdirSync(path.dirname(approvals), { recursive: true });
  writeFileSync(approvals, JSON.stringify(approved));
  assert.equal(run("plutil", ["-convert", "binary1", approvals]).status, 0);
  simctl("terminate", E2E_DEVICE, "host.exp.Exponent");
  assert.equal(simctl("openurl", E2E_DEVICE, `exp://127.0.0.1:${metroPort}`).status, 0);
  t.after(() => simctl("terminate", E2E_DEVICE, "host.exp.Exponent"));

  if (!(await until(() => Boolean(live.channel.status().hello), 240_000))) {
    /* What the phone shows and what Expo Go logged, kept beside the app for whoever reads the failure. */
    const picture = path.join(app, "e2e-no-hello.png");
    simctl("io", E2E_DEVICE, "screenshot", picture);
    const log = simctl("spawn", E2E_DEVICE, "log", "show", "--last", "4m", "--style", "compact", "--predicate", 'process == "Expo Go"');
    writeFileSync(path.join(app, "e2e-no-hello.log"), `${log.stdout ?? ""}${log.stderr ?? ""}`);
    assert.fail(`the app never said hello on the app channel (screen: ${picture}):\n${metroLog.join("").slice(-3000)}`);
  }
  const hello = live.channel.status().hello;
  t.diagnostic(`hello: ${JSON.stringify(hello)}`);
  assert.equal(hello.hook, true, "React DevTools' global hook is installed in Expo Go");
  const inspect = await live.post("inspect", {});
  assert.equal(inspect.ok, true, inspect.why);
  t.diagnostic(`inspect: ${JSON.stringify(inspect.reply)}`);
  assert.equal(inspect.reply.roots > 0, true, "the hook keeps the app's root");
  assert.equal(inspect.reply.fabric, true, "the new architecture's UI manager");
  assert.equal(inspect.reply.debugOwner, true, "fibers keep _debugOwner in the development bundle");
  assert.match(inspect.reply.ownerChain.join(" < "), /ProbeHome/, "the owner chain names the screen's own component");

  const idle = await live.post("idle", { ms: 3000 });
  assert.equal(idle.ok, true);
  const tree = await live.post("tree", {});
  assert.equal(tree.ok, true, tree.why);
  assert.deepEqual(checkTree(tree.reply), []);
  const press = tree.reply.nodes.find((one) => one.label === "Press me");
  t.diagnostic(`node: ${JSON.stringify(press)}`);
  assert.ok(press && press.box.w > 0 && press.box.h > 0, "a measured box for the pressable");
  const viaFabric = await live.post("tree", { measure: "fabric" });
  const again = viaFabric.reply.nodes.find((one) => one.label === "Press me");
  t.diagnostic(`node through nativeFabricUIManager.measureInWindow: ${JSON.stringify(again)}`);
  assert.deepEqual(again.box, press.box, "the Fabric UI manager measures the same box");
  const how = await live.post("inspect", {});
  t.diagnostic(`measured by: ${JSON.stringify(how.reply.measured)}`);
  assert.ok(how.reply.measured.fabric > 0);

  const tapped = await live.post("act", { node: press, action: "tap" });
  assert.deepEqual(tapped.reply, { ok: true });
  await live.post("idle", { ms: 2000 });
  const after = await live.post("tree", {});
  assert.ok(after.reply.nodes.some((one) => one.label === "Pressed 1"), "the press reached the screen's own handler");
  const opened = await live.post("open", { address: "/about" });
  assert.equal(opened.reply?.ok, true, JSON.stringify(opened));
  await live.post("idle", { ms: 3000 });
  const aboutTree = await live.post("tree", {});
  t.diagnostic(`after open /about: route ${aboutTree.reply.route}, words ${surfaceWords(aboutTree.reply).slice(0, 6).join(" | ")}`);
  assert.ok(surfaceWords(aboutTree.reply).includes("About this probe"), "open navigated to the route from a fresh stack");
});

/** The two screens the Expo Go proof lays into its app (written by the person running it once, kept here so it is one file). */
export const E2E_SCREENS = {
  "app/_layout.tsx": `import { Stack } from "expo-router";
import { CanvasNative } from "../design-canvas/project/canvas-native";
export default function Layout() {
  return (
    <>
      <Stack />
      <CanvasNative />
    </>
  );
}
`,
  "app/index.tsx": `import { useState } from "react";
import { Pressable, Text, View } from "react-native";
export default function ProbeHome() {
  const [count, setCount] = useState(0);
  return (
    <View style={{ flex: 1, padding: 24, gap: 16 }}>
      <Text accessibilityRole="header">Probe home</Text>
      <Pressable onPress={() => setCount(count + 1)} style={{ backgroundColor: "#20A9B9", padding: 12, borderRadius: 8 }}>
        <Text>Press me</Text>
      </Pressable>
      <Text>Pressed {count}</Text>
    </View>
  );
}
`,
  "app/about.tsx": `import { Text, View } from "react-native";
export default function About() {
  return (
    <View style={{ flex: 1, padding: 24 }}>
      <Text>About this probe</Text>
    </View>
  );
}
`,
};

test("idle: a short timer the app sets after a press keeps the app busy until it has run; held hand-overs are said, never shown", async () => {
  boxes = new Map();
  const later = [];
  /* The app's own press handler: "Add trip" opens its sheet after a 300 ms timer, "Open Lisbon" shares. */
  const presses = {
    push(label) {
      if (label === "Add trip") setTimeout(() => later.push("sheet"), 300);
      if (label === "Open Lisbon") fakeRn.Share.share({ message: "Lisbon" }).then((answer) => later.push(answer.action));
    },
  };
  mount(tripsApp({ presses }));
  let tree = await probe.canvasCommand("tree", {});
  const node = (label) => tree.nodes.find((one) => one.label === label);
  assert.deepEqual(await probe.canvasCommand("act", { node: node("Add trip"), action: "tap" }), { ok: true });
  const busy = await probe.canvasCommand("idle", { ms: 2000 });
  assert.equal(busy.idle, true);
  assert.ok(busy.waited >= 280, `waited ${busy.waited} ms, for the timer`);
  assert.deepEqual(later, ["sheet"], "the timer had run when the wait ended");
  fakeRn.calls.length = 0;
  tree = await probe.canvasCommand("tree", {});
  assert.deepEqual(await probe.canvasCommand("act", { node: node("Open Lisbon"), action: "tap", hold: true }), { ok: true });
  await probe.canvasCommand("idle", { ms: 500 });
  const after = await probe.canvasCommand("tree", {});
  assert.equal(after.handedOver, "a share sheet");
  assert.equal(after.handOverHeld, true);
  assert.deepEqual(fakeRn.calls.filter((one) => one[0] === "share"), [], "the system's share sheet was never asked for");
  assert.deepEqual(later.at(-1), "dismissedAction", "the app was answered as by a person who dismissed it");
  /* Not held: the app's own call goes through. */
  tree = after;
  await probe.canvasCommand("act", { node: node("Open Lisbon"), action: "tap" });
  await probe.canvasCommand("idle", { ms: 500 });
  assert.deepEqual(fakeRn.calls.filter((one) => one[0] === "share"), [["share"]]);
});
