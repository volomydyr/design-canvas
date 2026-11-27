/**
 * design-canvas adapter: the canvas's part inside a React Native app (Expo or bare), `CanvasNative`.
 *
 * It is the React Native app's DOM for the canvas's tools: it reads React's fiber tree (what is on screen, its words, its
 * controls, their boxes, which component drew what), presses controls the way the app's own handlers expect, says when the app
 * is idle, holds the frame's network rules, pins a state, and draws an exploration option or the Design System's specimen over
 * the app, inside the app's own providers. The tools reach it through the canvas server's app channel
 * (tool/server/app-channel.mjs): the app connects to `ws://<the bundler's host>:<CANVAS_SERVER_PORT><APP_CHANNEL_PATH>` (the
 * port file serve.mjs writes, design-canvas/generated/canvas-server.ts), says hello with the run's token from the same file, and
 * answers each command with one reply. It connects only when the bundler's host is this machine or a private network (a
 * simulator, an emulator, a phone on the same Wi-Fi), never a tunnel or other host on the internet.
 *
 * Mounted once, in the root layout, inside the app's providers and beside its navigator, as local lines:
 *
 *   import { CanvasNative } from "../design-canvas/project/canvas-native";{/* design-canvas:local *\/}
 *   <CanvasNative />{/* design-canvas:local *\/}
 *
 * Props, all optional: `pin(state)` applies a named state before the screen mounts and says whether it knows it (true, false,
 * or `{ known }`); `navigate(route)` goes to a route from a fresh stack when the app's navigator cannot be found in its tree;
 * `navigation` and `linking`, a bare React Native app's navigation ref and linking config, for the same.
 *
 * The protocol (every reply is JSON; a command that fails answers `{ id, error }`, which the server returns as a refusal):
 *
 *   hello                                  sent on connect (and answered when asked): `{ type: "hello", app: "design-canvas",
 *                                          protocol, platform, osVersion, window: { w, h }, scale, fontScale, router, route,
 *                                          routes?, hook, fabric, dev, device? }`; `routes` for an app on React Navigation
 *                                          without Expo Router: the screens its navigators declare, `[{ route, name, params? }]`,
 *                                          each route the screen names from the root as `open` reads them; `device` the
 *                                          simulator the app runs on when it can tell (`simulatorId`)
 *   reload                                 answered `{ ok: true }`, then the bundle reloads, and the app says hello again
 *   open { address, press?, network? }     the frame's address (drivers/contract.mjs): network rules replaced, the state pinned,
 *                                          a slotted option set, then the route from a fresh stack; the specimen
 *                                          (`/design-canvas/system/...`) and an option page (`/design-canvas/explore/...`) are
 *                                          drawn over the app -> `{ ok, why?, kind, route, state, known }`
 *   tree { measure? }                      the driver's tree (tool/drivers/index.mjs): `{ route, surfaces, nodes }`, boxes in
 *                                          points from the top left of the window; `measure: "fabric"` measures through
 *                                          `nativeFabricUIManager.measureInWindow` only
 *   act { node, action, text?, hold? }     tap, setText, key, scroll, focus on a node of the last tree (its id, or the node);
 *                                          `hold`: a hand-over the press makes is said, never shown -> `{ ok, why? }`
 *   idle { ms? }                           back when no request is in flight, interactions ran, no short timer set since the
 *                                          last press is pending and nothing committed for 120 ms since it, or after `ms`
 *                                          -> `{ ok, idle, waited }`
 *   claims { expect, expectMissing }       each text shown on the open surface or not -> `{ expect: [{ text, ok, why? }],
 *                                          expectMissing: [...] }`
 *   boxes { targets }                      a box per target (an accessible name, or `tag=<testID>`) -> `{ boxes: [{ target, box }] }`
 *   drawn { names, scale? }                what each component drew, in tool/drawn-parts.mjs's shape (`drew`, `parts`,
 *                                          `copies`), boxes in picture pixels
 *   network { rules, allowWrites? }        the frame's rules (tool/network.mjs's words); writes are aborted unless a rule
 *                                          says `{ writes: "allow" }` -> `{ ok }`. Rules and the write guard hold from the
 *                                          first `open` or `network` until `release`: a person using the app is never refused
 *                                          a save, and a held request is aborted when the rules change
 *   requests                               what the rules did: `{ inFlight, held, hits: [{ rule, count }], blocked }`
 *   chrome { quiet }                       LogBox off (on again with quiet false), the keyboard put away -> `{ ok }`
 *   specimen { sets, cell? }               the Design System's cells over the app -> `{ ok }`
 *   option { key, state }                  an exploration option over the app (a page of its own) -> `{ ok, why? }`
 *   close                                  nothing drawn over the app any more -> `{ ok }`
 *   release                                the app is the person's again: no rules, no write guard, nothing drawn over it, no
 *                                          pin mark (also when the line to the canvas server drops) -> `{ ok }`
 *   system                                 the Design System declaration without its render functions -> `{ problems, sets }`
 *   inspect                                how the tree is read here: hook, roots, Fabric, `_debugOwner`, how boxes were measured
 *
 * The marks are the web's data attributes as test ids (drivers/contract.mjs): `canvas-pinned` (or `canvas-pinned:unknown`),
 * `explore-state:<key>:<state>`, `canvas-cell:<set>/<variant>/<state>`, `canvas-system-ready`, each a node of the tree.
 *
 * Development only: a production build (`__DEV__` false, unless EXPO_PUBLIC_CANVAS_PINS is "1") and a test run render nothing
 * and connect to nothing. A press here calls the control's own handler (`onPress`, `onChangeText`, `onValueChange`): a gesture
 * that only a finger drives (a swipe, a sheet's drag) is not reached, and states behind one need a pin.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { Component, Fragment, useEffect, useRef, useSyncExternalStore, type ReactNode } from "react";
import { Dimensions, InteractionManager, Keyboard, Linking, LogBox, NativeModules, PixelRatio, Platform, StyleSheet, Text, TextInput, View, processColor } from "react-native";
import * as ReactNative from "react-native";

import { SystemSpecimenNative } from "../core/system-specimen.native";
import { APP_CHANNEL_PATH, CANVAS_SERVER_PORT } from "../generated/canvas-server";
import * as canvasServerFile from "../generated/canvas-server";
import { OPTIONS } from "../generated/explore";
import { SYSTEM } from "./system";

declare const __DEV__: boolean | undefined;
/* React Native's types declare no `process`: the bundler defines it, and a test runner sets its own. */
declare const process: { env?: Record<string, string | undefined> } | undefined;
/* The bundler's own require, for the one export read only when it is used. */
declare const require: (name: string) => any;

/** The protocol's version, sent in hello: a tool refuses an app whose canvas part speaks another one. */
export const CANVAS_NATIVE_PROTOCOL = 1;

/* ------------------------------------------------------------------ when it runs */

/**
 * May the canvas's part run in this build? A development bundle always; a production one only when it opted in; a test run never,
 * so a test can never exercise a path the canvas opened instead of the real one.
 */
export function canvasNativeAllowed(): boolean {
  if (typeof process !== "undefined" && process.env && (process.env.NODE_ENV === "test" || process.env.JEST_WORKER_ID || process.env.VITEST)) return false;
  /* Written out in full: the bundler replaces `process.env.EXPO_PUBLIC_*` with its value at build time, and only in this form. */
  return (typeof __DEV__ !== "undefined" && __DEV__ === true) || (typeof process !== "undefined" && process.env?.EXPO_PUBLIC_CANVAS_PINS === "1");
}

/* ------------------------------------------------------------------ the address, read as the tools write it */

export type CanvasAddress = {
  kind: "screen" | "option" | "system";
  route: string;
  path: string;
  query: Record<string, string>;
  hash: string;
  state: string | null;
  explore: { slug: string; question: string; option: string; state: string | null } | null;
  system: { sets: string[]; cell: string | null } | null;
};

const OPTION_PAGE = /^(.*?)\/design-canvas\/explore\/([^/?#]+)\/([^/?#]+)\/([^/?#]+?)\/?$/;
const SYSTEM_PAGE = /^(.*?)\/design-canvas\/system(?:\/([^/?#]*))?\/?$/;

const decodePart = (text: string): string => {
  try {
    return decodeURIComponent(text.replace(/\+/g, " "));
  } catch {
    return text;
  }
};

/**
 * One frame's address read field by field as `parseCanvasAddress` in tool/drivers/contract.mjs reads it (the reference this copy
 * is tested against): the app's own route with the canvas's parameters taken out, the pinned state, a slotted option or an
 * option page, the specimen's sets. Anything the canvas never writes throws with the reason.
 */
export function parseCanvasAddress(address: unknown): CanvasAddress {
  let text = typeof address === "string" ? address.trim() : "";
  const full = /^https?:\/\/[^/?#]*(.*)$/i.exec(text);
  if (full) text = full[1].startsWith("/") ? full[1] : `/${full[1]}`;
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
      return { raw, key: decodePart(at === -1 ? raw : raw.slice(0, at)), value: decodePart(at === -1 ? "" : raw.slice(at + 1)) };
    });
  const valueOf = (key: string): string | null => pairs.find((pair) => pair.key === key)?.value ?? null;
  const optionPage = OPTION_PAGE.exec(pathPart);
  const systemPage = optionPage ? null : SYSTEM_PAGE.exec(pathPart);
  const slotted = valueOf("explore");
  const ownState = !optionPage && slotted === null;
  const canvasKeys = new Set(["canvas", "explore", "design-canvas-open", ...(ownState ? [] : ["state"]), ...(systemPage ? ["cell"] : [])]);
  const kept = pairs.filter((pair) => !canvasKeys.has(pair.key));
  let kind: CanvasAddress["kind"] = "screen";
  let path = pathPart;
  let explore: CanvasAddress["explore"] = null;
  let system: CanvasAddress["system"] = null;
  if (optionPage) {
    kind = "option";
    path = optionPage[1] || "/";
    explore = { slug: decodePart(optionPage[2]), question: decodePart(optionPage[3]), option: decodePart(optionPage[4]), state: valueOf("state") };
  } else if (systemPage) {
    const sets = decodePart(systemPage[2] ?? "")
      .split(",")
      .map((one) => one.trim())
      .filter(Boolean);
    if (sets.length === 0) throw new Error(`address ${address}: /design-canvas/system/ names no set`);
    kind = "system";
    path = systemPage[1] || "/";
    system = { sets, cell: valueOf("cell") };
  } else if (slotted !== null) {
    const parts = slotted.split("/");
    if (parts.length !== 3 || parts.some((part) => part.length === 0)) throw new Error(`address ${address}: explore=${slotted} is not <canvas>/<question>/<option>`);
    explore = { slug: parts[0], question: parts[1], option: parts[2], state: valueOf("state") };
  }
  const search = kept.map((pair) => pair.raw).join("&");
  return {
    kind,
    route: `${path}${search ? `?${search}` : ""}${hash}`,
    path,
    query: Object.fromEntries(kept.map((pair) => [pair.key, pair.value])),
    hash,
    state: valueOf("canvas"),
    explore,
    system,
  };
}

/* ------------------------------------------------------------------ what the canvas asked the app to show */

type Overlay = { kind: "system"; sets: string[]; cell: string | null } | { kind: "option"; key: string; state: string };
type Asked = {
  /** The pin's mark: `canvas-pinned`, `canvas-pinned:unknown` for a state the app does not know, null before any open. */
  pinned: string | null;
  /** The option a slot draws in place of its element, from `?explore=`. */
  explore: { key: string; state: string } | null;
  /** What is drawn over the app, if anything. */
  overlay: Overlay | null;
  /** The Open press count: a second Open of the same frame draws anew. */
  press: string;
  /** The slots drawing an option now, each one's mark word. */
  slots: string[];
};

let asked: Asked = { pinned: null, explore: null, overlay: null, press: "", slots: [] };
const listeners = new Set<() => void>();
const setAsked = (change: Partial<Asked>) => {
  asked = { ...asked, ...change };
  for (const listener of listeners) listener();
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

/** What the canvas asked for now (read by the slot, and by tests). */
export const canvasAsked = (): Asked => asked;

/** The asked state, as a React hook: re-renders the caller when an open changes it. */
export function useCanvasAsked(): Asked {
  return useSyncExternalStore(subscribe, canvasAsked, canvasAsked);
}

/** A slot says which option it draws, so the option's mark is on the tree while it shows; the returned function takes it away. */
export function markSlot(word: string): () => void {
  setAsked({ slots: [...asked.slots, word] });
  return () => {
    const at = asked.slots.indexOf(word);
    if (at !== -1) setAsked({ slots: [...asked.slots.slice(0, at), ...asked.slots.slice(at + 1)] });
  };
}

/* ------------------------------------------------------------------ the fiber tree */

type Fiber = {
  tag: number;
  type: any;
  key?: string | null;
  memoizedProps: any;
  memoizedState: any;
  stateNode: any;
  return: Fiber | null;
  child: Fiber | null;
  sibling: Fiber | null;
  alternate: Fiber | null;
  _debugOwner?: Fiber | null;
};

/* React's fiber kinds this reader tells apart (react-reconciler's WorkTags). */
const FIBER = { classComponent: 1, hostRoot: 3, hostComponent: 5, hostText: 6, contextProvider: 10, offscreen: 22 } as const;

const nameOf = (type: any): string | null => {
  if (!type) return null;
  if (typeof type === "function") return type.displayName || type.name || null;
  if (typeof type === "object") return type.displayName || nameOf(type.render) || nameOf(type.type) || null;
  return null;
};
const isHost = (fiber: Fiber) => fiber.tag === FIBER.hostComponent;
const isComponent = (fiber: Fiber) =>
  typeof fiber.type === "function" || (typeof fiber.type === "object" && fiber.type !== null && (typeof fiber.type.render === "function" || typeof fiber.type.type === "function" || typeof fiber.type.type === "object"));
const propsOf = (fiber: Fiber): Record<string, any> => (fiber.memoizedProps && typeof fiber.memoizedProps === "object" ? fiber.memoizedProps : {});
const fn = (value: unknown): value is (...args: any[]) => any => typeof value === "function";

/* Host view names (the native components' names) by what they are. */
const TEXT_HOST = /^(?:RCTText|RCTVirtualText|AndroidTextView)$/;
const INPUT_HOST = /TextInput/;
const SWITCH_HOST = /Switch$/;
const SCROLL_HOST = /^(?:RCTScrollView|RCTHorizontalScrollView|AndroidHorizontalScrollView)$/;
const MODAL_HOST = /ModalHostView$/;
const IMAGE_HOST = /Image/;
const SCREEN_STACK_HOST = "RNSScreenStack";
const SCREEN_HOST = /^RNS(?:Modal)?Screen$/;
const HEADER_CONFIG_HOST = "RNSScreenStackHeaderConfig";

/** The fiber roots to read: the one this component sits in when known, else every root React DevTools' hook keeps. */
let anchorFiber: Fiber | null = null;
function fiberRoots(): Fiber[] {
  if (anchorFiber) {
    let top: Fiber = anchorFiber;
    for (let guard = 0; top.return && guard < 10_000; guard += 1) top = top.return;
    if (top.tag === FIBER.hostRoot && top.stateNode?.current) return [top.stateNode.current];
  }
  const hook = (globalThis as any).__REACT_DEVTOOLS_GLOBAL_HOOK__;
  const found: Fiber[] = [];
  if (hook && fn(hook.getFiberRoots) && hook.renderers) {
    for (const id of hook.renderers.keys()) for (const root of hook.getFiberRoots(id) ?? []) if (root?.current?.child) found.push(root.current);
  }
  return found;
}

/**
 * The copy of a fiber React shows now (React keeps two, `alternate`), else null when it is no longer mounted. Found by walking the
 * roots' current trees: a fiber's `return` may point at its parent's other copy, so climbing cannot tell.
 */
function currentOf(fiber: Fiber): Fiber | null {
  const wanted = new Set<Fiber>([fiber, ...(fiber.alternate ? [fiber.alternate] : [])]);
  const stack: Fiber[] = [];
  for (const root of fiberRoots()) stack.push(root);
  for (let guard = 0; stack.length > 0 && guard < 200_000; guard += 1) {
    const at = stack.pop()!;
    if (wanted.has(at)) return at;
    if (at.sibling) stack.push(at.sibling);
    if (at.child) stack.push(at.child);
  }
  return null;
}

/** A hidden subtree: an inactive Offscreen (a frozen or hidden screen), a screen marked inactive, a view not displayed. */
function hiddenFiber(fiber: Fiber): boolean {
  if (fiber.tag === FIBER.offscreen && fiber.memoizedState !== null && fiber.memoizedState !== undefined) return true;
  if (!isHost(fiber)) return false;
  const props = propsOf(fiber);
  if (SCREEN_HOST.test(String(fiber.type)) && props.activityState === 0) return true;
  return StyleSheet.flatten(props.style)?.display === "none";
}

/** Every host fiber nearest below `fiber` (not inside another host). */
function hostChildren(fiber: Fiber): Fiber[] {
  const out: Fiber[] = [];
  const visit = (one: Fiber | null) => {
    for (let at = one; at; at = at.sibling) {
      if (hiddenFiber(at)) continue;
      if (isHost(at)) out.push(at);
      else visit(at.child);
    }
  };
  visit(fiber.child);
  return out;
}

/** The text a subtree prints, its pieces in order: a text fiber's string, nested text joined as written. */
function textOf(fiber: Fiber, out: string[] = [], depth = 0): string[] {
  if (depth > 60) return out;
  for (let at = fiber.child; at; at = at.sibling) {
    if (hiddenFiber(at)) continue;
    if (at.tag === FIBER.hostText) out.push(String(at.memoizedProps ?? ""));
    else textOf(at, out, depth + 1);
  }
  return out;
}
const squash = (words: string) => words.replace(/\s+/g, " ").trim();
/** The words of a subtree: each text view's words, the views' words joined by a space. */
function wordsOf(fiber: Fiber): string {
  const parts: string[] = [];
  const visit = (one: Fiber) => {
    for (let at = one.child; at; at = at.sibling) {
      if (hiddenFiber(at)) continue;
      if (isHost(at) && TEXT_HOST.test(String(at.type))) {
        const words = squash(textOf(at).join(""));
        if (words) parts.push(words);
      } else if (at.tag === FIBER.hostText) {
        const words = squash(String(at.memoizedProps ?? ""));
        if (words) parts.push(words);
      } else visit(at);
    }
  };
  if (isHost(fiber) && TEXT_HOST.test(String(fiber.type))) return squash(textOf(fiber).join(""));
  visit(fiber);
  return parts.join(" ");
}

/** The component that handles presses for a host view: the nearest component above it, before another host, with `onPress`. */
function pressHandlerOf(host: Fiber): Fiber | null {
  for (let at = host.return; at; at = at.return) {
    if (isHost(at)) return null;
    const props = propsOf(at);
    if (fn(props.onPress) || fn(props.onLongPress)) return at;
  }
  return null;
}
/** The nearest component above a host view, before another host, with one of the named props. */
function componentWith(host: Fiber, keys: string[]): Fiber | null {
  for (let at = host.return; at; at = at.return) {
    if (isHost(at)) return null;
    const props = propsOf(at);
    if (keys.some((key) => key in props)) return at;
  }
  return null;
}

/* ------------------------------------------------------------------ boxes */

type Box = { x: number; y: number; w: number; h: number };
const NO_BOX: Box = { x: 0, y: 0, w: 0, h: 0 };
const measuredBy = { publicInstance: 0, fabric: 0, paper: 0, none: 0 };

/**
 * A host view's box in window points. The public instance's `measureInWindow` when React has made one (any view a ref reached),
 * else the Fabric UI manager on the view's node (`nativeFabricUIManager.measureInWindow`), else the old architecture's
 * instance. `only: "fabric"` asks the Fabric UI manager alone.
 */
function measureHost(host: Fiber, only: string | null = null): Promise<Box> {
  const instance = host.stateNode;
  const fabric = (globalThis as any).nativeFabricUIManager;
  const asBox = (resolve: (box: Box) => void) => (x: number, y: number, w: number, h: number) =>
    resolve([x, y, w, h].every((one) => typeof one === "number" && Number.isFinite(one)) ? { x: round(x), y: round(y), w: round(w), h: round(h) } : NO_BOX);
  return new Promise<Box>((resolve) => {
    const done = asBox(resolve);
    const timer = realSetTimeout(() => resolve(NO_BOX), 1000);
    const finish = (x: number, y: number, w: number, h: number) => {
      realClearTimeout(timer);
      done(x, y, w, h);
    };
    try {
      const pub = instance?.canonical?.publicInstance;
      if (only !== "fabric" && pub && fn(pub.measureInWindow)) {
        measuredBy.publicInstance += 1;
        return pub.measureInWindow(finish);
      }
      if (instance?.node && fabric && fn(fabric.measureInWindow)) {
        measuredBy.fabric += 1;
        return fabric.measureInWindow(instance.node, finish);
      }
      if (only !== "fabric" && instance && fn(instance.measureInWindow)) {
        measuredBy.paper += 1;
        return instance.measureInWindow(finish);
      }
    } catch {
      /* A view gone between the walk and the measuring has no box. */
    }
    measuredBy.none += 1;
    realClearTimeout(timer);
    resolve(NO_BOX);
  });
}
const round = (value: number) => Math.round(value * 100) / 100;

/* ------------------------------------------------------------------ the walk: the open surfaces and every host view on them */

type Surface = { role: string; title: string | null };
type Placed = { fiber: Fiber; surface: number | null };

/** The header title a screen's stack header shows, or the first heading in a surface, as the surface's title. */
function titleOf(fiber: Fiber): string | null {
  let found: string | null = null;
  const visit = (one: Fiber, depth: number) => {
    for (let at = one.child; at && found === null && depth < 40; at = at.sibling) {
      if (isHost(at) && at.type === HEADER_CONFIG_HOST && typeof propsOf(at).title === "string" && propsOf(at).title) found = propsOf(at).title;
      else if (isHost(at) && TEXT_HOST.test(String(at.type)) && /^(?:header|heading)$/.test(String(propsOf(at).accessibilityRole ?? propsOf(at).role ?? ""))) found = wordsOf(at) || null;
      else visit(at, depth + 1);
    }
  };
  visit(fiber, 0);
  return found;
}

/**
 * The host views on screen, each with the open surface it sits on (null for the screen), and the open surfaces bottom to top.
 * In a native stack only the top pushed screen is the screen; each modal screen above it is a surface, as an open RN `Modal` is.
 * While the canvas draws over the app, only its overlay is read.
 */
function walk(): { placed: Placed[]; surfaces: Surface[] } {
  const placed: Placed[] = [];
  const surfaces: Surface[] = [];
  const roots = fiberRoots();
  /* While the canvas draws over the app, its overlay is the screen, and its marks stay on the tree. */
  const own: { overlay: Fiber | null; marks: Fiber | null } = { overlay: null, marks: null };
  const findOwn = (one: Fiber | null, depth: number) => {
    for (let at = one; at && !(own.overlay && own.marks) && depth < 2000; at = at.sibling) {
      const tag = isHost(at) ? propsOf(at).testID : undefined;
      if (tag === OVERLAY_TAG) own.overlay = at;
      else if (tag === ANCHOR_TAG) own.marks = at;
      else findOwn(at.child, depth + 1);
    }
  };
  if (asked.overlay) for (const root of roots) findOwn(root.child, 0);
  const visit = (fiber: Fiber, surface: number | null, depth: number) => {
    if (depth > 2000 || hiddenFiber(fiber)) return;
    let here = surface;
    if (isHost(fiber)) {
      const type = String(fiber.type);
      if (MODAL_HOST.test(type) && propsOf(fiber).visible !== false) {
        const style = String(propsOf(fiber).presentationStyle ?? "");
        surfaces.push({ role: /sheet/i.test(style) ? "sheet" : "dialog", title: titleOf(fiber) });
        here = surfaces.length - 1;
      }
      placed.push({ fiber, surface: here });
      if (type === SCREEN_STACK_HOST) return stackChildren(fiber, here, depth);
    }
    for (let at = fiber.child; at; at = at.sibling) visit(at, here, depth + 1);
  };
  /* A native stack: the screens under the top pushed one are covered; each modal screen above it opens a surface. */
  const stackChildren = (stack: Fiber, surface: number | null, depth: number) => {
    const screens = hostChildren(stack);
    let top = -1;
    screens.forEach((screen, at) => {
      if (String(screen.type) === "RNSScreen" && !isModal(propsOf(screen).stackPresentation)) top = at;
    });
    screens.forEach((screen, at) => {
      if (at < top) return;
      let here = surface;
      if (at > top || isModal(propsOf(screen).stackPresentation)) {
        if (at === 0 && top === -1 && surface === null && screens.length === 1) here = surface;
        else {
          const presentation = String(propsOf(screen).stackPresentation ?? "modal");
          surfaces.push({ role: /sheet/i.test(presentation) ? "sheet" : "dialog", title: titleOf(screen) });
          here = surfaces.length - 1;
        }
      }
      visit(screen, here, depth + 1);
    });
  };
  if (own.overlay) {
    visit(own.overlay, null, 0);
    if (own.marks) visit(own.marks, null, 0);
  } else for (const root of roots) for (let at = root.child; at; at = at.sibling) visit(at, null, 0);
  return { placed, surfaces };
}
const isModal = (presentation: unknown) => typeof presentation === "string" && presentation !== "push" && !/^contained/.test(presentation);

/* ------------------------------------------------------------------ the tree */

type TreeNode = {
  paint?: "soft" | "opaque" | null;
  id: string;
  tag: string | null;
  role: string;
  label: string;
  value: string | null;
  hint: string | null;
  box: Box;
  actions: string[];
  enabled: boolean;
  selected: boolean;
  focused: boolean;
  surface: number | null;
  /** The words a control draws, when its accessible label says something else. */
  text?: string;
};
type Tree = { route: string | null; surfaces: Surface[]; nodes: TreeNode[]; handedOver?: string; handOverHeld?: boolean; pictures?: Box[]; keyboard?: boolean; stack?: number };

/** The role words the tree uses, from React Native's accessibility roles. */
const ROLES: Record<string, string> = {
  button: "button",
  link: "link",
  tab: "tab",
  header: "heading",
  heading: "heading",
  checkbox: "checkbox",
  radio: "radio",
  switch: "switch",
  togglebutton: "switch",
  search: "searchbox",
  searchbox: "searchbox",
  menuitem: "menuitem",
  image: "image",
  img: "image",
  imagebutton: "button",
  text: "text",
  combobox: "combobox",
  adjustable: "spinbutton",
  spinbutton: "spinbutton",
  list: "list",
  option: "option",
  cell: "cell",
};

/** The fibers behind each node of the last tree, by id, so `act` reaches what the tool saw. */
let lastNodes = new Map<string, { host: Fiber; kind: string; owner: Fiber | null; label: string; scroll: Fiber | null }>();

/** The scroll view a host sits in: its nearest scroll host above it. */
function scrollAround(host: Fiber): Fiber | null {
  for (let at = host.return; at; at = at.return) if (isHost(at) && SCROLL_HOST.test(String(at.type))) return at;
  return null;
}

/** The focused text field's host, when React Native says one has the focus. */
function focusedHost(): Fiber | null {
  try {
    const focused: any = (TextInput as any).State?.currentlyFocusedInput?.();
    return focused?.__internalInstanceHandle ?? focused?._internalInstanceHandle ?? null;
  } catch {
    return null;
  }
}

/** Reads the screen into the driver's tree. */
async function readTree({ measure = null }: { measure?: string | null } = {}): Promise<Tree> {
  const { placed, surfaces } = walk();
  const nodes: (Omit<TreeNode, "box"> & { host: Fiber })[] = [];
  const kept = new Map<string, { host: Fiber; kind: string; owner: Fiber | null; label: string; scroll: Fiber | null }>();
  /* Text inside a control is that control's name, not a node of its own (a screen reader reads the button, not its label). */
  const inside = new Set<Fiber>();
  const focused = focusedHost();
  for (const { fiber: host, surface } of placed) {
    if (inside.has(host)) continue;
    const type = String(host.type);
    const props = propsOf(host);
    let kind: string | null = null;
    let owner: Fiber | null = null;
    if (INPUT_HOST.test(type)) {
      kind = "input";
      owner = componentWith(host, ["onChangeText", "value", "placeholder", "defaultValue"]);
    } else if (SWITCH_HOST.test(type)) {
      kind = "switch";
      owner = componentWith(host, ["onValueChange"]);
    } else if ((owner = pressHandlerOf(host))) kind = "press";
    else if (TEXT_HOST.test(type)) kind = "text";
    else if (SCROLL_HOST.test(type)) kind = "scroll";
    else if (IMAGE_HOST.test(type) && (props.accessibilityLabel || props["aria-label"] || props.alt)) kind = "image";
    else if (typeof props.testID === "string" && props.testID) kind = "group";
    else if (props.accessibilityRole && ROLES[String(props.accessibilityRole)]) kind = "group";
    else if (layerPaint(type, props)) kind = "layer";
    if (!kind) continue;
    const own = owner ? propsOf(owner) : {};
    const said = (key: string) => props[key] ?? own[key];
    const roleWord = String(said("accessibilityRole") ?? said("role") ?? "");
    const role =
      kind === "input"
        ? roleWord === "search" || roleWord === "searchbox"
          ? "searchbox"
          : "textbox"
        : kind === "switch"
          ? "switch"
          : kind === "text"
            ? (ROLES[roleWord] === "heading" ? "heading" : ROLES[roleWord] ?? "text")
            : kind === "press"
              ? (ROLES[roleWord] ?? "button")
              : kind === "image"
                ? "image"
                : kind === "layer"
                  ? "layer"
                  : (ROLES[roleWord] ?? "group");
    const named = said("accessibilityLabel") ?? said("aria-label") ?? (kind === "image" ? said("alt") : undefined);
    const label = typeof named === "string" && named.trim() ? squash(named) : kind === "input" || kind === "scroll" || kind === "group" || kind === "layer" ? "" : wordsOf(host);
    if (kind === "press" || kind === "input" || kind === "switch") {
      const mark = (one: Fiber) => {
        for (let at = one.child; at; at = at.sibling) {
          if (isHost(at) && TEXT_HOST.test(String(at.type))) inside.add(at);
          if (isHost(at) && (INPUT_HOST.test(String(at.type)) || SWITCH_HOST.test(String(at.type)) || pressHandlerOf(at))) continue;
          mark(at);
        }
      };
      mark(host);
    }
    if (kind === "text") {
      for (let at = host.child; at; at = at.sibling) inside.add(at);
      if (!label) continue;
    }
    const state = (said("accessibilityState") ?? {}) as Record<string, unknown>;
    const disabled = said("disabled") === true || state.disabled === true || said("aria-disabled") === true || (kind === "input" && said("editable") === false);
    const value = kind === "input" ? String(own.value ?? props.value ?? own.defaultValue ?? props.text ?? "") : null;
    const hint = kind === "input" ? (said("placeholder") ?? null) : (said("accessibilityHint") ?? null);
    const scroll = scrollAround(host);
    const actions: string[] = [];
    if (kind === "press" || kind === "switch") actions.push("tap");
    if (kind === "input") actions.push("tap", "setText", "key", "focus");
    if (kind === "scroll" || scroll) actions.push("scroll");
    const id = `n${nodes.length + 1}`;
    nodes.push({
      id,
      tag: typeof said("testID") === "string" && said("testID") ? String(said("testID")) : null,
      role,
      label,
      value,
      hint: typeof hint === "string" ? hint : null,
      actions,
      enabled: !disabled,
      selected: kind === "switch" ? Boolean(own.value ?? props.value) : state.selected === true || state.checked === true || said("aria-selected") === true || said("aria-checked") === true,
      focused: Boolean(focused && (focused === host || focused === host.alternate)),
      /* A control whose accessible label differs from the words it draws also reports those words, read as shown text. */
      ...(typeof named === "string" && named.trim() && kind !== "input" && kind !== "group" && kind !== "scroll" && wordsOf(host) && squash(named) !== wordsOf(host) ? { text: wordsOf(host) } : {}),
      surface,
      ...(kind === "layer" ? { paint: layerPaint(type, props) } : {}),
      host,
    });
    kept.set(id, { host, kind, owner, label, scroll });
  }
  const boxes = await Promise.all(nodes.map((node) => measureHost(node.host, measure)));
  lastNodes = kept;
  watchHandovers();
  /* A hand-over since the last press is said on every read until the next press. */
  const over = handedOver;
  return {
    route: currentRoute(),
    surfaces,
    nodes: nodes.map(({ host: _host, ...node }, at) => ({ ...node, box: boxes[at] })),
    ...(over ? { handedOver: over.what, ...(over.held ? { handOverHeld: true } : {}) } : {}),
    /* Where the open surface draws pictures: words read inside one are the picture's own, not a surface over the app. */
    ...((boxes) => (boxes.length > 0 ? { pictures: boxes } : {}))(await pictureBoxes(placed, surfaces.length)),
    ...((depth) => (depth === null ? {} : { stack: depth }))(stackDepth()),
    /* The system keyboard is up: drawn by the system for the app's own field, so a picture with its keys is no surface outside. */
    ...(fn((Keyboard as any).isVisible) && (Keyboard as any).isVisible() ? { keyboard: true } : {}),
  };
}

/** The most pictures measured per read: a grid of hundreds of thumbnails is not worth the reads. */
const PICTURES_MEASURED = 40;
/** The boxes of the pictures (image hosts, named or not) the open surface draws, in window points. */
async function pictureBoxes(placed: { fiber: Fiber; surface: number | null }[], surfaceCount: number): Promise<Box[]> {
  const images = placed.filter(({ fiber, surface }) => IMAGE_HOST.test(String(fiber.type)) && (surfaceCount > 0 ? surface !== null : surface === null)).slice(0, PICTURES_MEASURED);
  const boxes = await Promise.all(images.map(({ fiber }) => measureHost(fiber)));
  return boxes.filter((box) => box.w >= 24 && box.h >= 24);
}

/** A host the app draws over what lies under it, absolutely placed: a blur or a gradient is a soft layer (the words under it still
    show, softened); a background of half strength or more an opaque one. Null for anything else. */
const SOFT_LAYER_HOST = /Blur|Gradient|VisualEffect/i;
function layerPaint(type: string, props: Record<string, any>): "soft" | "opaque" | null {
  const style = (StyleSheet.flatten(props.style) ?? {}) as Record<string, any>;
  if (style.position !== "absolute") return null;
  if (SOFT_LAYER_HOST.test(type)) return "soft";
  const colour = processColor(style.backgroundColor);
  if (typeof colour !== "number") return null;
  const alpha = ((colour >>> 24) & 255) / 255;
  return alpha >= 0.5 ? "opaque" : alpha > 0 ? "soft" : null;
}

/** Whether a node of a tree shows: a size, and on the open surface (any open one when one is open, else the screen). */
const showing = (tree: Tree, node: TreeNode) => node.box.w > 0 && node.box.h > 0 && (tree.surfaces.length > 0 ? node.surface !== null : node.surface === null);
const hiddenWhy = (tree: Tree, node: TreeNode) => (!(tree.surfaces.length > 0 ? node.surface !== null : node.surface === null) ? "under another surface" : `zero size ${Math.round(node.box.w)}x${Math.round(node.box.h)}`);

/* ------------------------------------------------------------------ acting on a node */

/** An event as React Native's handlers receive one, enough for the handlers apps write. */
function pressEvent(host: Fiber, box: Box | null, extra: Record<string, unknown> = {}) {
  const x = box ? box.x + box.w / 2 : 0;
  const y = box ? box.y + box.h / 2 : 0;
  const nativeEvent = { locationX: box ? box.w / 2 : 0, locationY: box ? box.h / 2 : 0, pageX: x, pageY: y, timestamp: Date.now(), target: host.stateNode?.canonical?.nativeTag ?? null, touches: [], changedTouches: [], identifier: 0, ...extra };
  return { nativeEvent, currentTarget: host.stateNode?.canonical?.publicInstance ?? null, target: host.stateNode?.canonical?.publicInstance ?? null, type: "press", persist() {}, preventDefault() {}, stopPropagation() {}, isDefaultPrevented: () => false, isPropagationStopped: () => false };
}

async function act({ node, action, text, hold }: { node?: unknown; action?: string; text?: string; hold?: unknown }): Promise<{ ok: boolean; why?: string }> {
  handedOver = null;
  holdHandovers = hold === true;
  /* What the app does from here on is the press's answer: `idle` waits on it. */
  lastActAt = Date.now();
  watchTimers();
  const id = typeof node === "string" ? node : node && typeof node === "object" ? String((node as { id?: unknown }).id ?? "") : "";
  let entry = id ? lastNodes.get(id) : undefined;
  if (!entry && action === "key" && !id) {
    const host = focusedHost();
    if (host) entry = { host, kind: "input", owner: componentWith(host, ["onChangeText", "onSubmitEditing", "onKeyPress"]), label: "", scroll: null };
    else if (text === "Escape" || text === "Back") return closeTop();
    else return { ok: false, why: `no field has the focus to press ${text ?? "a key"} on` };
  }
  if (!entry) return { ok: false, why: `no node ${id || "(none)"} in the last tree: read the tree again` };
  const host = currentOf(entry.host);
  if (!host) return { ok: false, why: `node ${id} is no longer on screen` };
  const owner = entry.owner ? (currentOf(entry.owner) ?? entry.owner) : null;
  const props = owner ? propsOf(owner) : {};
  try {
    if (action === "tap") {
      if (entry.kind === "switch") {
        const next = !(props.value ?? propsOf(host).value);
        if (!fn(props.onValueChange)) return { ok: false, why: "the switch has no onValueChange" };
        props.onValueChange(next);
        return { ok: true };
      }
      if (entry.kind === "input") return focusNode(host, props);
      if (!fn(props.onPress)) return { ok: false, why: `node ${id} is not pressable` };
      const box = await measureHost(host);
      props.onPress(pressEvent(host, box));
      return { ok: true };
    }
    if (action === "setText") {
      if (entry.kind !== "input") return { ok: false, why: `node ${id} is not a text field` };
      const value = String(text ?? "");
      /* The handlers may sit on a wrapper above the one that holds the value or placeholder (a field component of the app's own):
         the nearest one above the field that takes typing. */
      let typer: Record<string, any> = props;
      for (let at: Fiber | null = host.return, steps = 0; at && steps < 30 && !fn(typer.onChange) && !fn(typer.onChangeText); at = at.return, steps += 1) {
        const up = propsOf(currentOf(at) ?? at);
        if (fn(up.onChangeText) || fn(up.onChange)) typer = up;
      }
      if (fn(typer.onChange)) typer.onChange({ ...pressEvent(host, null, { text: value, eventCount: 1 }), type: "change" });
      if (fn(typer.onChangeText)) typer.onChangeText(value);
      if (!fn(typer.onChange) && !fn(typer.onChangeText)) return { ok: false, why: `the text field ${id} takes no typing (no onChangeText)` };
      return { ok: true };
    }
    if (action === "key") {
      if (entry.kind !== "input") return { ok: false, why: `node ${id} is not a text field` };
      const key = String(text ?? "Enter");
      const current = String(props.value ?? "");
      if (fn(props.onKeyPress)) props.onKeyPress({ ...pressEvent(host, null, { key }), type: "keypress" });
      if (key === "Enter" && fn(props.onSubmitEditing)) props.onSubmitEditing({ ...pressEvent(host, null, { text: current }), type: "submit" });
      return { ok: true };
    }
    if (action === "focus") return entry.kind === "input" ? focusNode(host, props) : { ok: false, why: `node ${id} takes no focus` };
    if (action === "scroll") return await scrollNode(host, entry, text);
    return { ok: false, why: `unknown action ${String(action)}: tap, setText, key, scroll, focus` };
  } catch (error) {
    return { ok: false, why: `the app's handler threw: ${String((error as Error)?.message ?? error).split("\n")[0]}` };
  }
}

function focusNode(host: Fiber, props: Record<string, any>): { ok: boolean; why?: string } {
  const pub = host.stateNode?.canonical?.publicInstance ?? host.stateNode;
  if (pub && fn(pub.focus)) {
    pub.focus();
    return { ok: true };
  }
  if (fn(props.onFocus)) {
    props.onFocus(pressEvent(host, null));
    return { ok: true };
  }
  return { ok: false, why: "the field cannot be given the focus" };
}

/** Closes the top open surface the way its back gesture does: a Modal's onRequestClose, else the navigator's goBack. */
function closeTop(): { ok: boolean; why?: string } {
  const { placed } = walk();
  for (const { fiber } of [...placed].reverse()) {
    if (!MODAL_HOST.test(String(fiber.type))) continue;
    const modal = componentWith(fiber, ["onRequestClose"]);
    if (modal && fn(propsOf(modal).onRequestClose)) {
      propsOf(modal).onRequestClose();
      return { ok: true };
    }
  }
  const navigation = findNavigation().ref;
  if (navigation && fn(navigation.canGoBack) && navigation.canGoBack()) {
    navigation.goBack();
    return { ok: true };
  }
  return { ok: false, why: "nothing is open to close" };
}

/**
 * Scrolls: with no `text`, the node brought to the top of the scroll view around it; with "down" or "up", one page of the scroll
 * view (the node itself, or the one around it). The scroll view's own `scrollTo`, else the Fabric command.
 */
async function scrollNode(host: Fiber, entry: { kind: string; scroll: Fiber | null }, text?: string): Promise<{ ok: boolean; why?: string }> {
  const scrollHost = entry.kind === "scroll" ? host : entry.scroll ? (currentOf(entry.scroll) ?? entry.scroll) : null;
  if (!scrollHost) return text ? { ok: false, why: "the node is not in a scroll view" } : { ok: true };
  const content = hostChildren(scrollHost)[0] ?? null;
  const [frame, inner, target] = await Promise.all([measureHost(scrollHost), content ? measureHost(content) : Promise.resolve(NO_BOX), measureHost(host)]);
  const horizontal = /Horizontal/.test(String(scrollHost.type)) || propsOf(componentWith(scrollHost, ["horizontal"]) ?? scrollHost).horizontal === true;
  const offset = horizontal ? frame.x - inner.x : frame.y - inner.y;
  const page = (horizontal ? frame.w : frame.h) * 0.8;
  let to = text === "down" ? offset + page : text === "up" ? offset - page : offset + (horizontal ? target.x - frame.x : target.y - frame.y);
  const most = Math.max(0, horizontal ? inner.w - frame.w : inner.h - frame.h);
  to = Math.round(Math.max(0, Math.min(to, most)));
  const at = horizontal ? { x: to, y: 0, animated: false } : { x: 0, y: to, animated: false };
  for (let up: Fiber | null = scrollHost.return; up; up = up.return) {
    if (up.tag === FIBER.classComponent && fn(up.stateNode?.scrollTo)) {
      up.stateNode.scrollTo(at);
      return { ok: true };
    }
    if (isHost(up)) break;
  }
  const fabric = (globalThis as any).nativeFabricUIManager;
  if (fabric && fn(fabric.dispatchCommand) && scrollHost.stateNode?.node) {
    fabric.dispatchCommand(scrollHost.stateNode.node, "scrollTo", [at.x, at.y, false]);
    return { ok: true };
  }
  return { ok: false, why: "the scroll view cannot be scrolled from here" };
}

/* ------------------------------------------------------------------ the network: rules, the write guard, what is in flight */

type Rule = { kind: "hold" | "fail" | "answer"; op: string; url: boolean; message?: string; data?: unknown; errors?: unknown; count: number };
let rules: Rule[] = [];
/* ------------------------------------------------------------------ hand-overs to the system */

/**
 * The last time the app asked the system to draw something over it or to leave it (a share sheet, an alert, an action sheet, a
 * link opened elsewhere), named by the call: the tree carries it (`handedOver`) so a tool can tell a press that hands over from
 * one that changed nothing, with no picture taken. The app's own call goes through unchanged.
 */
let handedOver: { what: string; at: number; held: boolean } | null = null;
/**
 * Set by a press that asks for it (`act`'s `hold`): a hand-over the press makes is said, and answered as a person who dismissed
 * it would answer, without asking the system, so nothing is drawn over the app and nothing leaves it. A tool that only needs to
 * know that a control hands over (the explorer) keeps the app in front and need not start it again. A link into the app itself
 * (its own scheme) is followed as usual.
 */
let holdHandovers = false;
const OUTSIDE_LINK = /^(https?|mailto|tel|telprompt|sms|facetime|facetime-audio|maps|itms-apps|itms-services|app-settings|prefs|app-prefs):/i;
let handoversWatched = false;
function watchHandovers() {
  if (handoversWatched) return;
  handoversWatched = true;
  const wrap = (owner: any, name: string, what: string, answer: (args: unknown[]) => unknown, holds: (args: unknown[]) => boolean = () => true) => {
    const original = owner?.[name];
    if (!fn(original)) return;
    try {
      owner[name] = function (this: unknown, ...args: unknown[]) {
        const held = holdHandovers && holds(args);
        handedOver = { what, at: Date.now(), held };
        return held ? answer(args) : original.apply(this, args);
      };
    } catch {
      /* A frozen module keeps its own call; the picture check still catches what it draws. */
    }
  };
  /* Read off the module at run time: a platform or a version without one of them simply has nothing to watch there. */
  const rn: any = ReactNative;
  const nothing = () => undefined;
  wrap(rn.Share, "share", "a share sheet", () => Promise.resolve({ action: rn.Share?.dismissedAction ?? "dismissedAction" }));
  wrap(rn.Alert, "alert", "an alert", nothing);
  wrap(rn.Alert, "prompt", "an alert", nothing);
  wrap(rn.ActionSheetIOS, "showActionSheetWithOptions", "an action sheet", nothing);
  wrap(rn.ActionSheetIOS, "showShareActionSheetWithOptions", "a share sheet", nothing);
  wrap(Linking, "openURL", "another app (a link)", () => Promise.resolve(true), (args) => OUTSIDE_LINK.test(String(args[0] ?? "")));
  wrap(Linking, "openSettings", "the system settings", () => Promise.resolve());
  /* Whatever the call, the system taking the front from the app (a permission prompt makes it inactive, another app sends it to
     the background) is a hand-over too. */
  try {
    rn.AppState?.addEventListener?.("change", (next: string) => {
      if (next !== "active" && lastActAt > 0 && !handedOver) handedOver = { what: next === "background" ? "another app" : "the system (a prompt over the app)", at: Date.now(), held: false };
    });
  } catch {
    /* No app state on this platform: the picture check still catches it. */
  }
}

/* Rules and the write guard apply only while a tool drives the app (from an `open` or `network` until `release` or the line
   drops): a person using the development build is never refused a save. */
let driven = false;
/* Each held request's way out: a held request is aborted when the rules change, never left waiting forever. */
let holding: (() => void)[] = [];
let writesAllowed = false;
let allowedParts: string[] = [];
let inFlight = 0;
let held = 0;
let blocked: string[] = [];
let lastRequestAt = 0;

/** The frame's rules, in tool/network.mjs's words; anything else is refused with the reason. */
function setRules(list: unknown, allow: unknown): { ok: boolean; why?: string } {
  if (list !== undefined && list !== null && !Array.isArray(list)) return { ok: false, why: "network rules are a list" };
  const next: Rule[] = [];
  let writes = false;
  for (const rule of (list as any[]) ?? []) {
    if (!rule || typeof rule !== "object") return { ok: false, why: `a network rule is not an object: ${JSON.stringify(rule)}` };
    if (rule.writes !== undefined) {
      writes = rule.writes === "allow";
      continue;
    }
    const kind = (["hold", "fail", "answer"] as const).find((one) => typeof rule[one] === "string");
    if (!kind) return { ok: false, why: `a network rule names no hold, fail, answer or writes: ${JSON.stringify(rule)}` };
    const op = String(rule[kind]);
    next.push({ kind, op, url: op.includes("/"), message: rule.message, data: rule.data, errors: rule.errors, count: 0 });
  }
  releaseHeld();
  rules = next;
  driven = true;
  writesAllowed = writes;
  allowedParts = Array.isArray(allow) ? allow.map(String) : [];
  blocked = [];
  held = 0;
  return { ok: true };
}

/** Aborts every held request: its rules no longer apply. */
function releaseHeld() {
  const waiting = holding;
  holding = [];
  for (const abort of waiting) abort();
}

/** The app is the person's again: no rules, no write guard, nothing held. */
function release() {
  releaseHeld();
  rules = [];
  driven = false;
  writesAllowed = false;
  allowedParts = [];
}

/** The operations of a GraphQL payload, as tool/network.mjs reads them: `[{ type, name }]`. */
function operationsOf(body: unknown, url: string): { type: string; name: string | null }[] {
  const read = (payload: any): { type: string; name: string | null } | null => {
    if (!payload || typeof payload !== "object") return null;
    const textOfQuery = typeof payload.query === "string" ? payload.query : "";
    const wanted = typeof payload.operationName === "string" && payload.operationName ? payload.operationName : null;
    const found = [...textOfQuery.matchAll(/\b(query|mutation|subscription)\s+([_A-Za-z][_0-9A-Za-z]*)?/g)].map((one) => ({ type: one[1], name: one[2] ?? null }));
    const chosen = wanted ? found.find((one) => one.name === wanted) : found[0];
    if (chosen) return { type: chosen.type, name: chosen.name ?? wanted };
    if (/^\s*\{/.test(textOfQuery)) return { type: "query", name: wanted };
    return wanted ? { type: "unknown", name: wanted } : null;
  };
  let payloads: any[] = [];
  if (typeof body === "string" && body) {
    try {
      const parsed = JSON.parse(body);
      payloads = Array.isArray(parsed) ? parsed : [parsed];
    } catch {
      payloads = [{ query: body }];
    }
  } else {
    const query = /[?&]query=([^&#]*)/.exec(url);
    const name = /[?&]operationName=([^&#]*)/.exec(url);
    if (query || name) payloads = [{ query: query ? decodePart(query[1]) : "", operationName: name ? decodePart(name[1]) : undefined }];
  }
  return payloads.map(read).filter((one): one is { type: string; name: string | null } => one !== null);
}

/** The bundler's own address (Metro): its requests (a symbolicated error, a log) are the tooling's, never the app's data. */
function bundlerOrigin(): string | null {
  const script = scriptUrl();
  const found = script ? /^(https?:\/\/[^/?#]+)/i.exec(script) : null;
  return found ? found[1] : null;
}

/** What to do with one request: a rule's action, "abort" for a write, or "continue". */
function decide(method: string, url: string, body: unknown): { action: "hold" | "fail" | "answer" | "abort" | "continue"; rule?: Rule; label?: string } {
  if (!driven) return { action: "continue" };
  const origin = bundlerOrigin();
  if (origin && url.startsWith(origin)) return { action: "continue" };
  const byUrl = rules.find((rule) => rule.url && url.includes(rule.op));
  if (byUrl) return { action: byUrl.kind, rule: byUrl };
  const graphql = /graphql/i.test(url.replace(/[?#].*$/, ""));
  const operations = graphql ? operationsOf(body, url) : [];
  if (operations.length === 1 && operations[0].name) {
    const byName = rules.find((rule) => !rule.url && rule.op === operations[0].name);
    if (byName) return { action: byName.kind, rule: byName };
  }
  if (writesAllowed || allowedParts.some((part) => url.includes(part))) return { action: "continue" };
  const read = ["GET", "HEAD", "OPTIONS"].includes(method);
  const where = url.replace(/^https?:\/\//i, "").replace(/[?#].*$/, "");
  if (graphql) {
    const saves = operations.filter((one) => one.type === "mutation" || one.type === "unknown");
    if (saves.length > 0) return { action: "abort", label: saves.map((one) => `${one.type} ${one.name ?? "unnamed"}`).join(", ") };
    if (operations.length === 0 && !read) return { action: "abort", label: `${method} ${where} (no readable operation)` };
    return { action: "continue" };
  }
  return read ? { action: "continue" } : { action: "abort", label: `${method} ${where}` };
}

/** What a rule answers: a GraphQL payload, or for a rule on an address the body itself (tool/network.mjs `bodyOf`). */
function answerOf(rule: Rule): { status: number; body: string } {
  const failText = rule.message ?? "The capture made this request fail";
  if (rule.url) return { status: rule.kind === "fail" ? 500 : 200, body: JSON.stringify(rule.kind === "fail" ? { error: failText } : (rule.data ?? null)) };
  if (rule.kind === "fail") return { status: 200, body: JSON.stringify({ data: null, errors: [{ message: failText }] }) };
  return { status: 200, body: JSON.stringify(rule.errors ? { data: rule.data ?? null, errors: rule.errors } : { data: rule.data ?? null }) };
}

const ABORTED = (label: string) => `the design canvas aborted a write while it photographs: ${label}`;
let passing = 0;
let wrapped: { fetch?: any; open?: any; send?: any } = {};

/**
 * Wraps `fetch` and `XMLHttpRequest` once (React Native's `fetch` is built on XHR: a request the fetch wrapper passed on is not
 * decided twice). Idempotent: a `fetch` replaced after the first wrap is wrapped again.
 */
export function installNetworkWrapper(): void {
  const scope = globalThis as any;
  if (fn(scope.fetch) && !scope.fetch.__canvasWrapped) {
    const original = scope.fetch;
    const wrappedFetch = (input: any, init: any = {}) => {
      const url = String(typeof input === "string" ? input : (input?.url ?? input));
      const method = String(init?.method ?? input?.method ?? "GET").toUpperCase();
      const verdict = decide(method, url, init?.body);
      lastRequestAt = Date.now();
      if (verdict.rule) verdict.rule.count += 1;
      if (verdict.action === "hold") {
        held += 1;
        return new Promise((_, reject) => holding.push(() => reject(new TypeError(ABORTED(`a held request to ${url}, its rules changed`)))));
      }
      if (verdict.action === "abort") {
        blocked.push(verdict.label ?? `${method} ${url}`);
        return Promise.reject(new TypeError(ABORTED(verdict.label ?? `${method} ${url}`)));
      }
      if (verdict.action === "fail" || verdict.action === "answer") {
        const { status, body } = answerOf(verdict.rule!);
        return Promise.resolve(new Response(body, { status, headers: { "content-type": "application/json" } }));
      }
      inFlight += 1;
      passing += 1;
      let sent: Promise<any>;
      try {
        sent = Promise.resolve(original(input, init));
      } finally {
        passing -= 1;
      }
      const settle = () => {
        inFlight -= 1;
        lastRequestAt = Date.now();
      };
      return sent.then(
        (response) => (settle(), response),
        (error) => {
          settle();
          throw error;
        },
      );
    };
    wrappedFetch.__canvasWrapped = true;
    wrapped.fetch = original;
    scope.fetch = wrappedFetch;
  }
  const XHR = scope.XMLHttpRequest;
  if (XHR && XHR.prototype && !XHR.prototype.send.__canvasWrapped) {
    const open = XHR.prototype.open;
    const send = XHR.prototype.send;
    XHR.prototype.open = function (this: any, method: string, url: string, ...rest: unknown[]) {
      this.__canvas = { method: String(method ?? "GET").toUpperCase(), url: String(url), passed: passing > 0 };
      return open.call(this, method, url, ...rest);
    };
    const wrappedSend = function (this: any, body?: unknown) {
      const seen = this.__canvas ?? { method: "GET", url: "", passed: false };
      if (seen.passed) return send.call(this, body);
      const verdict = decide(seen.method, seen.url, body);
      lastRequestAt = Date.now();
      if (verdict.rule) verdict.rule.count += 1;
      const xhr = this;
      const fire = (name: string) => {
        try {
          xhr[`on${name}`]?.({ type: name, target: xhr });
          xhr.dispatchEvent?.({ type: name, target: xhr });
        } catch {
          /* A listener's own error is the app's. */
        }
      };
      if (verdict.action === "hold") {
        held += 1;
        holding.push(() => {
          fire("abort");
          fire("loadend");
        });
        return undefined;
      }
      if (verdict.action === "abort") {
        blocked.push(verdict.label ?? `${seen.method} ${seen.url}`);
        setTimeout(() => {
          fire("error");
          fire("loadend");
        }, 0);
        return undefined;
      }
      if (verdict.action === "fail" || verdict.action === "answer") {
        const { status, body: text } = answerOf(verdict.rule!);
        setTimeout(() => {
          for (const [key, value] of Object.entries({ readyState: 4, status, responseText: text, response: text, responseURL: seen.url })) Object.defineProperty(xhr, key, { value, configurable: true });
          fire("readystatechange");
          fire("load");
          fire("loadend");
        }, 0);
        return undefined;
      }
      inFlight += 1;
      let settled = false;
      const settle = () => {
        if (settled) return;
        settled = true;
        inFlight -= 1;
        lastRequestAt = Date.now();
      };
      xhr.addEventListener?.("loadend", settle);
      return send.call(this, body);
    };
    wrappedSend.__canvasWrapped = true;
    wrapped = { ...wrapped, open, send };
    XHR.prototype.send = wrappedSend;
  }
}

/* ------------------------------------------------------------------ idle */

let lastCommitAt = Date.now();
let commitWatched = false;
/** Hears every commit React makes, through React DevTools' hook, to tell a settled screen from a moving one. */
function watchCommits(): boolean {
  const hook = (globalThis as any).__REACT_DEVTOOLS_GLOBAL_HOOK__;
  if (commitWatched) return true;
  if (!hook || !fn(hook.onCommitFiberRoot)) return false;
  const original = hook.onCommitFiberRoot;
  hook.onCommitFiberRoot = function (...args: unknown[]) {
    lastCommitAt = Date.now();
    return original.apply(this, args);
  };
  commitWatched = true;
  return true;
}

/**
 * How long nothing must commit for the app to be quiet. Short, since what the app has on its way is known besides the commits: a
 * request in flight, an interaction (a JS-driven motion) running, a short timer it set after the last press.
 */
const QUIET_MS = 120;
const sleep = (ms: number) => new Promise((done) => realSetTimeout(done, ms));

/* ------------------------------------------------------------------ timers set after a press */

/**
 * The short timers (`TIMER_MS` or less) the app set in the `AFTER_ACT_MS` after a press or an open, not yet run: a sheet opened
 * after its motion, a list that loads after a delay, a navigation deferred a beat. The app is on its way while one is pending.
 * Only timers set soon after a press count, so a clock or a poll the app runs on its own keeps no wait going for longer than that.
 * The canvas part's own timers go through the originals and are never counted.
 */
const TIMER_MS = 1000;
const AFTER_ACT_MS = 1500;
const realSetTimeout: typeof setTimeout = globalThis.setTimeout;
const realClearTimeout: typeof clearTimeout = globalThis.clearTimeout;
const pendingTimers = new Set<unknown>();
let lastActAt = 0;
let timersWatched = false;
function watchTimers() {
  if (timersWatched) return;
  timersWatched = true;
  try {
    const g = globalThis as any;
    g.setTimeout = function (callback: unknown, ms?: unknown, ...rest: unknown[]) {
      const delay = Number(ms) || 0;
      const counted = lastActAt > 0 && Date.now() - lastActAt <= AFTER_ACT_MS && delay <= TIMER_MS && fn(callback);
      const id: any = (realSetTimeout as any)(
        function (this: unknown, ...args: unknown[]) {
          pendingTimers.delete(id);
          return fn(callback) ? (callback as (...a: unknown[]) => unknown).apply(this, args) : undefined;
        },
        ms,
        ...rest,
      );
      if (counted) pendingTimers.add(id);
      return id;
    };
    g.clearTimeout = function (id: unknown) {
      pendingTimers.delete(id);
      return (realClearTimeout as any)(id);
    };
  } catch {
    /* Timers that cannot be watched: the quiet signal still hears commits and requests. */
  }
}
watchTimers();

async function idle({ ms }: { ms?: number }): Promise<{ ok: true; idle: boolean; waited: number; waitedOn: Record<string, number> }> {
  const most = Number.isFinite(ms) && (ms as number) > 0 ? Math.min(ms as number, 60_000) : 5000;
  const start = Date.now();
  const watched = watchCommits();
  let signature = watched ? "" : await treeSignature();
  let since = Date.now();
  await new Promise<void>((done) => {
    let finished = false;
    const end = () => {
      if (!finished) {
        finished = true;
        done();
      }
    };
    InteractionManager.runAfterInteractions(end);
    realSetTimeout(end, most);
  });
  const interactions = Date.now() - start;
  /* When each kind of work was last seen going on, for a tool measuring where its waits go. */
  const seen = { timers: 0, requests: 0 };
  while (Date.now() - start < most) {
    if (pendingTimers.size > 0) seen.timers = Date.now() - start;
    if (inFlight > 0) seen.requests = Date.now() - start;
    if (!watched) {
      const now = await treeSignature();
      if (now !== signature) {
        signature = now;
        since = Date.now();
      }
      lastCommitAt = since;
    }
    const quiet = Date.now() - Math.max(lastCommitAt, lastRequestAt, lastActAt) >= QUIET_MS;
    if (inFlight === 0 && pendingTimers.size === 0 && quiet) return { ok: true, idle: true, waited: Date.now() - start, waitedOn: { interactions, ...seen } };
    await sleep(50);
  }
  /* What the app still had on its way when the wait ended, for a tool measuring where its waits go. */
  return { ok: true, idle: false, waited: Date.now() - start, waitedOn: { interactions, requests: inFlight, timers: pendingTimers.size, sinceCommit: Date.now() - lastCommitAt } };
}
async function treeSignature(): Promise<string> {
  const { placed, surfaces } = walk();
  return `${surfaces.length}|${placed.length}|${placed
    .filter(({ fiber }) => TEXT_HOST.test(String(fiber.type)))
    .map(({ fiber }) => wordsOf(fiber))
    .join("|")}`;
}

/* ------------------------------------------------------------------ claims and boxes */

async function claims({ expect = [], expectMissing = [] }: { expect?: unknown[]; expectMissing?: unknown[] }) {
  const tree = await readTree();
  const lines = (nodes: TreeNode[]) => nodes.flatMap((node) => [node.label, node.value ?? ""]).filter(Boolean);
  const shown = lines(tree.nodes.filter((node) => showing(tree, node))).join("\n");
  const anywhere = (text: string) => tree.nodes.find((node) => node.label.includes(text) || (node.value ?? "").includes(text));
  return {
    expect: expect.map(String).map((text) => {
      if (shown.includes(text)) return { text, ok: true };
      const found = anywhere(text);
      return { text, ok: false, why: found ? hiddenWhy(tree, found) : "not on screen" };
    }),
    expectMissing: expectMissing.map(String).map((text) => ({ text, ok: !shown.includes(text) })),
  };
}

async function boxesOf({ targets = [] }: { targets?: unknown[] }) {
  const tree = await readTree();
  return {
    boxes: targets.map(String).map((target) => {
      const tag = /^tag=(.+)$/.exec(target)?.[1]?.trim();
      const matches = tree.nodes.filter((node) => (tag ? node.tag === tag : node.label === target));
      const best = matches.find((node) => showing(tree, node)) ?? matches[0];
      return { target, box: best ? best.box : null };
    }),
  };
}

/* ------------------------------------------------------------------ drawn: which component drew what */

/** React Native's own controls by the job tool/components.mjs gives them: a screen drawing one itself draws a copy. */
const RAW_JOBS: Record<string, string> = {
  Pressable: "button",
  TouchableOpacity: "button",
  TouchableHighlight: "button",
  TouchableWithoutFeedback: "button",
  TextInput: "text field",
  Switch: "toggle",
  Modal: "dialog",
};
const CONTROL_JOBS = ["button", "text field", "select", "toggle", "pill or badge", "tabs"];
const OWN_CONTROL_JOBS = [...CONTROL_JOBS, "menu", "tooltip"];
const PRIMITIVES = /^(?:View|Text|Pressable|TouchableOpacity|TouchableHighlight|TouchableWithoutFeedback|TextInput|Image|ScrollView|FlatList|SectionList|Switch|Modal|SafeAreaView|KeyboardAvoidingView|ActivityIndicator)$/;
const SAYS = /^(?:Pressable|Touchable\w*|TextInput|Switch|Modal|ScrollView|FlatList|SectionList)$/;
const SKIPPED_PROP = /^(?:children|style|contentContainerStyle|key|ref|testID|nativeID|id|className|source|hitSlop)$|^(?:on[A-Z]|accessib|aria-|importantFor|android_|ios_)/;
const BOXES_PER_SHOT = 24;
const HANDED_PER_SHOT = 8;

/** A color as `rgba(r, g, b, a)`, the same words for `#fff`, `white` and a processed number. */
function colorWords(color: unknown): string {
  if (color === undefined || color === null || color === "") return "rgba(0, 0, 0, 0)";
  let value: number | null = null;
  try {
    const processed = processColor(color as any);
    value = typeof processed === "number" ? processed : null;
  } catch {
    value = null;
  }
  if (value === null) return String(color);
  const n = value >>> 0;
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${Math.round((((n >>> 24) & 255) / 255) * 100) / 100})`;
}
const styleOf = (fiber: Fiber): Record<string, any> => (StyleSheet.flatten(propsOf(fiber).style) as Record<string, any>) ?? {};
const px = (value: unknown) => (typeof value === "number" ? `${value}px` : value === undefined || value === null ? "0px" : String(value));

/** The first text view below a host, for the look's text color and type. */
function firstText(host: Fiber): Fiber | null {
  if (TEXT_HOST.test(String(host.type))) return host;
  for (let at = host.child; at; at = at.sibling) {
    const found = isHost(at) && TEXT_HOST.test(String(at.type)) ? at : firstText(at);
    if (found) return found;
  }
  return null;
}

/** How a view looks, in the eight fields drawn-parts.mjs's `elementLook` writes, from its flattened styles. */
function lookOf(host: Fiber, box: Box): string {
  const style = styleOf(host);
  const words = firstText(host);
  const wordsStyle = words ? styleOf(words) : {};
  const own = TEXT_HOST.test(String(host.type)) ? style : {};
  return [
    colorWords(style.backgroundColor),
    colorWords(wordsStyle.color ?? own.color ?? (words ? "black" : undefined)),
    `${px(style.borderTopWidth ?? style.borderWidth ?? 0)} ${style.borderStyle ?? (style.borderWidth || style.borderTopWidth ? "solid" : "none")} ${colorWords(style.borderTopColor ?? style.borderColor ?? "black")}`,
    px(style.borderTopLeftRadius ?? style.borderRadius ?? 0),
    own.fontSize ? `${px(own.fontSize)} ${own.fontWeight ?? "400"}` : "",
    `${Math.round(box.h / 2) * 2}px`,
    `${px(style.paddingTop ?? style.paddingVertical ?? style.padding ?? 0)} ${px(style.paddingLeft ?? style.paddingHorizontal ?? style.padding ?? 0)}`,
    words ? `${px(wordsStyle.fontSize ?? 14)} ${wordsStyle.fontWeight ?? "400"}` : "",
  ].join("|");
}

/** The React Native primitive a host view is drawn by (View, Text, Pressable...), and its role. */
function rootOf(host: Fiber): string {
  let primitive = String(host.type);
  for (let at = host.return; at && !isHost(at); at = at.return) {
    const name = nameOf(at.type);
    if (name && PRIMITIVES.test(name)) primitive = name;
    if (name && SAYS.test(name)) break;
  }
  const role = propsOf(host).accessibilityRole ?? propsOf(host).role;
  return role ? `${primitive}[role=${role}]` : primitive;
}
const says = (host: Fiber) => Boolean(propsOf(host).accessibilityRole ?? propsOf(host).role) || SAYS.test(rootOf(host).replace(/\[.*$/, ""));
function paints(host: Fiber): boolean {
  const type = String(host.type);
  if (IMAGE_HOST.test(type) || INPUT_HOST.test(type) || SWITCH_HOST.test(type)) return true;
  if (TEXT_HOST.test(type) && wordsOf(host)) return true;
  const style = styleOf(host);
  const fill = style.backgroundColor !== undefined && colorWords(style.backgroundColor) !== "rgba(0, 0, 0, 0)";
  return fill || (style.borderWidth ?? 0) > 0 || (style.borderTopWidth ?? 0) > 0 || (style.borderBottomWidth ?? 0) > 0 || (style.shadowOpacity ?? 0) > 0 || (style.elevation ?? 0) > 0;
}

/** The components that wrote a fiber, nearest first, from `_debugOwner` (a development bundle keeps it). */
function ownerChain(fiber: Fiber): { name: string | null; node: Fiber }[] {
  const out: { name: string | null; node: Fiber }[] = [];
  for (let at = fiber._debugOwner ?? null, guard = 0; at && guard < 200; at = at._debugOwner ?? null, guard += 1) {
    const name = nameOf(at.type) ?? (typeof (at as any).name === "string" ? (at as any).name : null);
    out.push({ name, node: at });
  }
  return out;
}

/** What a screen handed an instance, as the web's React reader keeps it (`p` plain props and components, `c` children). */
function handedOf(fiber: Fiber): { p: Record<string, unknown>; c: unknown[] } | null {
  const props = propsOf(fiber);
  const p: Record<string, unknown> = {};
  const componentName = (value: any) => {
    if (typeof value === "function") return /^[A-Z]/.test(value.displayName || value.name || "") ? value.displayName || value.name : null;
    if (value && typeof value === "object" && value.$$typeof && !value.props) return nameOf(value);
    return null;
  };
  const plain = (value: unknown): unknown => {
    if (typeof value === "string") return value.length <= 60 ? value : null;
    if (typeof value === "number") return Number.isFinite(value) ? value : null;
    if (typeof value === "boolean") return value;
    if (Array.isArray(value) && value.length <= 4 && value.every((one) => ["string", "number", "boolean"].includes(typeof one) && String(one).length <= 30)) return value;
    return null;
  };
  for (const [key, value] of Object.entries(props)) {
    if (SKIPPED_PROP.test(key)) continue;
    const named = componentName(value);
    if (named) {
      p[key] = { $c: named };
      continue;
    }
    if (value && typeof value === "object" && (value as any).$$typeof && (value as any).props) {
      const inner = nameOf((value as any).type);
      if (inner && typeof (value as any).type !== "string" && ((value as any).props.children === undefined || (value as any).props.children === null)) p[key] = { $c: inner };
      continue;
    }
    const kept = plain(value);
    if (kept !== null) p[key] = kept;
  }
  const c: unknown[] = [];
  const childrenOf = (node: any, depth: number) => {
    if (c.length >= 6 || depth > 5 || node === null || node === undefined || typeof node === "boolean") return;
    if (typeof node === "string" || typeof node === "number") {
      const words = String(node).replace(/\s+/g, " ");
      if (!words.trim()) return;
      if (typeof c[c.length - 1] === "string") c[c.length - 1] = `${c[c.length - 1]}${words}`.slice(0, 80);
      else c.push(words.slice(0, 80));
      return;
    }
    if (Array.isArray(node)) return node.forEach((one) => childrenOf(one, depth + 1));
    if (!node.$$typeof || !node.props) return;
    const name = nameOf(node.type);
    if (!name || PRIMITIVES.test(name)) return childrenOf(node.props.children, depth + 1);
    c.push(node.props.children === undefined || node.props.children === null ? { i: name } : { x: name });
  };
  childrenOf(props.children, 0);
  return { p, c };
}

type DrawnNames = { files?: string[]; project?: string[]; parts?: Record<string, string[]>; looks?: Record<string, string[]>; jobs?: Record<string, string>; libs?: string[]; ambiguous?: string[] };

/**
 * What the screen draws, part by part, in tool/drawn-parts.mjs's shape: `drew` (every project component and library export
 * the project writes, boxed around every view it created), `parts` (Design System parts on screen) and `copies` (React Native's
 * own controls drawn by hand), boxes in picture pixels (points times `scale`). Null when no fiber keeps an owner (a production
 * bundle), as the web answers for a page with no records.
 */
async function drawn({ names = {}, scale, cap = BOXES_PER_SHOT }: { names?: DrawnNames; scale?: number; cap?: number }) {
  const ratio = Number.isFinite(scale) && (scale as number) > 0 ? (scale as number) : PixelRatio.get();
  const window = Dimensions.get("window");
  const picture = { w: window.width * ratio, h: window.height * ratio };
  const project = new Set(names.project ?? []);
  const files = new Set(names.files ?? names.project ?? []);
  const libs = new Set(names.libs ?? []);
  const setsOf = (name: string | null) => (name ? (names.parts?.[name] ?? []) : []);
  const byLook = new Map<string, string[]>();
  for (const [set, looks] of Object.entries(names.looks ?? {})) for (const look of looks) byLook.set(look, [...(byLook.get(look) ?? []), set]);
  const looked = new Set(Object.keys(names.looks ?? {}));
  const builtName = (name: string | null) => (name && !project.has(name) && /\d+$/.test(name) && project.has(name.replace(/\d+$/, "")) ? name.replace(/\d+$/, "") : name);
  const toPicture = (box: Box): Box | null => {
    const left = Math.max(0, box.x * ratio);
    const top = Math.max(0, box.y * ratio);
    const right = Math.min(picture.w, (box.x + box.w) * ratio);
    const bottom = Math.min(picture.h, (box.y + box.h) * ratio);
    if (right - left < 2 || bottom - top < 2) return null;
    return { x: Math.round(left), y: Math.round(top), w: Math.round(right - left), h: Math.round(bottom - top) };
  };
  const { placed, surfaces } = walk();
  const open = surfaces.length > 0 ? surfaces.length - 1 : null;
  const onTop = placed.filter(({ surface }) => (open === null ? surface === null : surface === open));
  if (!onTop.some(({ fiber }) => fiber._debugOwner !== undefined)) return null;
  const measured = await Promise.all(onTop.map(({ fiber }) => measureHost(fiber)));
  /* Opacity is not inherited: a view under a parent at opacity 0 is not seen. */
  const clear = new Map<Fiber, boolean>();
  const transparent = (fiber: Fiber | null): boolean => {
    if (!fiber) return false;
    if (clear.has(fiber)) return clear.get(fiber)!;
    const answer = (isHost(fiber) && styleOf(fiber).opacity === 0) || transparent(fiber.return);
    clear.set(fiber, answer);
    return answer;
  };
  const ids = new WeakMap<Fiber, number>();
  let next = 0;
  const idOf = (fiber: Fiber) => {
    const known = ids.get(fiber) ?? (fiber.alternate ? ids.get(fiber.alternate) : undefined);
    if (known !== undefined) return known;
    next += 1;
    ids.set(fiber, next);
    return next;
  };
  type Instance = { name: string; box: Box; root: string; rootHost: Fiber; by: string | null; own: boolean; says: { what: string; box: Box }[]; handed: ReturnType<typeof handedOf> };
  const drewAt = new Map<number, Instance>();
  const parentOf = new Map<number, number>();
  const instances = new Map<string, { set: string; box: Box; look: string | null }>();
  const grow = (key: string, set: string, box: Box, look: string | null) => {
    const had = instances.get(key);
    if (!had) return void instances.set(key, { set, box: { ...box }, look });
    const x = Math.min(had.box.x, box.x);
    const y = Math.min(had.box.y, box.y);
    had.box = { x, y, w: Math.max(had.box.x + had.box.w, box.x + box.w) - x, h: Math.max(had.box.y + had.box.h, box.y + box.h) - y };
  };
  const copies: Record<string, (Box & { by: string | null; look: string })[]> = {};
  const drawnBy = (owner: { name: string | null; node: Fiber }, box: Box, host: Fiber, writer: string | null, direct: boolean): number | null => {
    const name = builtName(owner.name);
    if (!name || !(files.has(name) || libs.has(name))) return null;
    const key = idOf(owner.node);
    const had = drewAt.get(key);
    if (!had) {
      drewAt.set(key, { name, box: { ...box }, root: rootOf(host), rootHost: host, by: writer ? builtName(writer) : null, own: direct && paints(host), says: says(host) ? [{ what: rootOf(host), box: { ...box } }] : [], handed: handedOf(owner.node) });
      return key;
    }
    if (had.says.length < 4 && says(host)) had.says.push({ what: rootOf(host), box: { ...box } });
    if (direct && !had.own && paints(host)) had.own = true;
    const x = Math.min(had.box.x, box.x);
    const y = Math.min(had.box.y, box.y);
    had.box = { x, y, w: Math.max(had.box.x + had.box.w, box.x + box.w) - x, h: Math.max(had.box.y + had.box.h, box.y + box.h) - y };
    return key;
  };
  const rawSeen = new Set<Fiber>();
  onTop.forEach(({ fiber: host }, at) => {
    const points = measured[at];
    if (points.w < 1 || points.h < 1 || transparent(host)) return;
    const box = toPicture(points);
    if (!box) return;
    const chain = ownerChain(host);
    let inner: number | null = null;
    chain.forEach((owner, index) => {
      const key = drawnBy(owner, box, host, chain[index + 1]?.name ?? null, inner === null);
      if (key === null) return;
      if (inner !== null && !parentOf.has(inner)) parentOf.set(inner, key);
      inner = key;
    });
    const look = lookOf(host, points);
    for (const set of byLook.get(look) ?? []) if (chain.some((owner) => setsOf(owner.name).includes(set))) grow(`look:${set}:${box.x},${box.y},${box.w},${box.h}`, set, box, look);
    for (const owner of chain) {
      const sets = setsOf(owner.name).filter((one) => !looked.has(one));
      if (sets.length > 0) {
        grow(`own:${idOf(owner.node)}`, sets[0], box, null);
        break;
      }
      if (owner.name && files.has(owner.name) && setsOf(owner.name).length === 0) break;
    }
    /* A React Native control the project's own code wrote (a Pressable in a card) is a copy of that control's part; one a
       control part wrote is how that part is built. Read once per control, at its outermost view. */
    for (let up = host.return; up && !isHost(up); up = up.return) {
      const raw = nameOf(up.type);
      const job = raw ? RAW_JOBS[raw] : undefined;
      if (!job) continue;
      if (rawSeen.has(up) || (up.alternate && rawSeen.has(up.alternate))) break;
      rawSeen.add(up);
      const writers = ownerChain(up);
      const writer = writers[0];
      if (!writer || !writer.name || !files.has(writer.name)) break;
      if (setsOf(writer.name).some((set) => OWN_CONTROL_JOBS.includes(names.jobs?.[set] ?? ""))) break;
      const list = (copies[job] ??= []);
      if (list.length < cap) list.push({ ...box, by: writer.name, look });
      break;
    }
  });
  const inside = (a: Box, b: Box) => a.x >= b.x && a.y >= b.y && a.x + a.w <= b.x + b.w && a.y + a.h <= b.y + b.h;
  const parts: Record<string, (Box & { look?: string })[]> = {};
  for (const one of [...instances.values()].sort((a, b) => b.box.w * b.box.h - a.box.w * a.box.h)) {
    const list = (parts[one.set] ??= []);
    if (list.length < cap && !list.some((kept) => inside(one.box, kept))) list.push({ ...one.box, ...(one.look ? { look: one.look } : {}) });
  }
  for (const list of Object.values(parts)) list.sort((a, b) => a.y - b.y || a.x - b.x);
  const same = (a: Box, b: Box) => Math.abs(a.x - b.x) <= 2 && Math.abs(a.y - b.y) <= 2 && Math.abs(a.w - b.w) <= 2 && Math.abs(a.h - b.h) <= 2;
  const drew: Record<string, any> = {};
  for (const [key, one] of [...drewAt.entries()].sort((a, b) => b[1].box.w * b[1].box.h - a[1].box.w * a[1].box.h)) {
    const main = one.says.find((said) => said.box.w * said.box.h >= 0.8 * one.box.w * one.box.h);
    const heading = firstText(one.rootHost);
    const label = squash(String(propsOf(one.rootHost).accessibilityLabel ?? (heading && /^(?:header|heading)$/.test(String(propsOf(heading).accessibilityRole ?? "")) ? wordsOf(heading) : "")));
    const entry = (drew[one.name] ??= { boxes: [], root: main?.what ?? one.root, roles: [], by: [], own: false, ...(label && label.length <= 60 ? { label } : {}) });
    for (const said of one.says) if (entry.roles.length < 4 && !entry.roles.includes(said.what)) entry.roles.push(said.what);
    if (one.by && entry.by.length < 6 && !entry.by.includes(one.by)) entry.by.push(one.by);
    entry.own ||= one.own;
    if (entry.boxes.length >= cap || entry.boxes.some((kept: Box) => inside(one.box, kept))) continue;
    const parent = drewAt.get(parentOf.get(key) ?? -1);
    const around = parent && same(parent.box, one.box) ? parent.name : null;
    entry.boxes.push({ ...one.box, ...(around ? { in: around } : {}) });
    if (one.handed && (Object.keys(one.handed.p).length > 0 || one.handed.c.length > 0)) {
      const handed = (entry.v ??= []);
      const sig = JSON.stringify([one.handed.p, one.handed.c, around]);
      const seen = handed.find((kept: any) => kept.sig === sig);
      if (seen) seen.n += 1;
      else if (handed.length < HANDED_PER_SHOT) handed.push({ sig, ...(Object.keys(one.handed.p).length > 0 ? { p: one.handed.p } : {}), ...(one.handed.c.length > 0 ? { c: one.handed.c } : {}), n: 1, b: { ...one.box }, ...(around ? { in: around } : {}) });
    }
  }
  for (const entry of Object.values(drew)) {
    entry.boxes.sort((a: Box, b: Box) => a.y - b.y || a.x - b.x);
    for (const one of entry.v ?? []) delete one.sig;
  }
  return { parts, copies, drew };
}

/* ------------------------------------------------------------------ navigation */

type Navigation = { ref: any; linking: any; expoRouter: boolean };
let configured: { pin?: (state: string) => boolean | { known: boolean } | void; navigate?: (route: string) => unknown; navigation?: any; linking?: any } = {};

/** The app's navigation container and linking options, found as context values in its tree (React Navigation and Expo Router). */
function findNavigation(): Navigation {
  if (configured.navigation) return { ref: configured.navigation.current ?? configured.navigation, linking: configured.linking ?? null, expoRouter: false };
  let ref: any = null;
  let linking: any = null;
  let expoRouter = false;
  const visit = (one: Fiber | null, depth: number) => {
    for (let at = one; at && depth < 800 && !(ref && linking); at = at.sibling) {
      /* Expo Router's root component, by the name a development bundle keeps. */
      if (!expoRouter && /^(?:ExpoRoot|ContextNavigator)$/.test(nameOf(at.type) ?? "")) expoRouter = true;
      if (at.tag === FIBER.contextProvider) {
        const value = propsOf(at).value;
        const context = at.type?._context ?? at.type;
        if (!ref && value && fn(value.resetRoot) && fn(value.getRootState)) ref = value;
        if (!linking && context?.displayName === "LinkingContext" && value && typeof value === "object" && "options" in value) linking = value.options ?? null;
      }
      visit(at.child, depth + 1);
    }
  };
  for (const root of fiberRoots()) visit(root.child, 0);
  return { ref, linking: linking ?? configured.linking ?? null, expoRouter };
}

/** The route shown now, as a path, when the navigator can say it. */
/**
 * How many screens deep the shown screen is: each navigator on the focused path counts the screens up to its focused one. A push
 * makes it deeper, a replace does not, so a tool can tell a page pushed over this one (Back returns) from one that replaced it.
 * Null when the app has no navigation the probe can read.
 */
function stackDepth(): number | null {
  try {
    const { ref } = findNavigation();
    if (!ref || !fn(ref.getRootState)) return null;
    let depth = 0;
    for (let at: any = ref.getRootState(); at?.routes; at = at.routes[at.index ?? at.routes.length - 1]?.state) depth += (at.index ?? at.routes.length - 1) + 1;
    return depth;
  } catch {
    return null;
  }
}

function currentRoute(): string | null {
  try {
    const { ref, linking } = findNavigation();
    if (!ref || !fn(ref.getRootState)) return null;
    const state = ref.getRootState();
    if (linking && fn(linking.getPathFromState)) return linking.getPathFromState(state, linking.config);
    const names: string[] = [];
    for (let at: any = state; at?.routes; at = at.routes[at.index ?? at.routes.length - 1]?.state) names.push(at.routes[at.index ?? at.routes.length - 1]?.name);
    return `/${names.filter(Boolean).join("/")}`;
  } catch {
    return null;
  }
}

/** A navigation state from a path with no linking config: each part of the path names a screen, as React Navigation reads it. */
function stateFromSegments(route: string): any {
  const [pathPart, query = ""] = route.split("?");
  const parts = pathPart.split("/").filter(Boolean);
  const params = Object.fromEntries(query.split("&").filter(Boolean).map((pair) => pair.split("=").map(decodePart)));
  if (parts.length === 0) return undefined;
  let state: any = undefined;
  for (let at = parts.length - 1; at >= 0; at -= 1) {
    const routeOf: any = { name: parts[at] };
    if (at === parts.length - 1 && Object.keys(params).length > 0) routeOf.params = params;
    if (state) routeOf.state = state;
    state = { routes: [routeOf] };
  }
  return state;
}

/** Goes to a route from a fresh stack: the app's own navigate, else a reset of the navigator to the route's state. */
async function navigateTo(route: string): Promise<{ ok: boolean; why?: string }> {
  if (configured.navigate) {
    await configured.navigate(route);
    return { ok: true };
  }
  const { ref, linking } = findNavigation();
  if (!ref) return route === "/" ? { ok: true } : { ok: false, why: `no navigator was found in the app's tree to open ${route}: pass navigate or navigation to CanvasNative` };
  const state = linking && fn(linking.getStateFromPath) ? linking.getStateFromPath(route, linking.config) : stateFromSegments(route);
  if (!state) return { ok: false, why: `the app's linking has no screen at ${route}` };
  /* Screens presented natively over others (a sheet over a sheet) are gone back from one at a time first: a reset with two of them
     up leaves the lower one drawn on the phone though the app's tree no longer has it, so every picture after shows it. */
  for (let backs = 0; backs < 10 && fn(ref.canGoBack) && ref.canGoBack(); backs += 1) {
    ref.goBack();
    await nextCommit(500);
  }
  ref.resetRoot(state);
  return { ok: true };
}

/* ------------------------------------------------------------------ open */

/** Waits for React to commit once after a change (a navigation, a pin), at most `ms`. */
async function nextCommit(ms: number) {
  const before = lastCommitAt;
  const end = Date.now() + ms;
  watchCommits();
  while (Date.now() < end && lastCommitAt === before) await sleep(20);
}

async function open({ address, press, network, allowWrites }: { address?: unknown; press?: unknown; network?: unknown; allowWrites?: unknown }) {
  let parsed: CanvasAddress;
  try {
    parsed = parseCanvasAddress(address);
  } catch (error) {
    return { ok: false, why: String((error as Error).message ?? error) };
  }
  const rulesSet = setRules(network ?? [], allowWrites);
  if (!rulesSet.ok) return rulesSet;
  try {
    Keyboard.dismiss();
  } catch {
    /* No keyboard. */
  }
  const pressWord = press === undefined || press === null ? "" : String(press);
  if (parsed.kind === "system") {
    setAsked({ overlay: { kind: "system", sets: parsed.system!.sets, cell: parsed.system!.cell }, explore: null, press: pressWord, pinned: null });
    await nextCommit(1500);
    return { ok: true, kind: parsed.kind, route: null, state: null, known: true };
  }
  if (parsed.kind === "option") {
    const key = `${parsed.explore!.slug}/${parsed.explore!.question}/${parsed.explore!.option}`;
    const state = parsed.explore!.state ?? "";
    setAsked({ overlay: { kind: "option", key, state }, explore: null, press: pressWord, pinned: null });
    await nextCommit(1500);
    const known = Boolean(OPTIONS[key]?.states?.[state]);
    return { ok: true, kind: parsed.kind, route: null, state, known, ...(known ? {} : { why: `no option ${key} in state ${state || "(none)"} in generated/explore.tsx` }) };
  }
  let known = true;
  if (parsed.state) {
    const answer = configured.pin ? configured.pin(parsed.state) : false;
    known = typeof answer === "object" && answer !== null ? answer.known !== false : answer !== false;
  }
  const explore = parsed.explore ? { key: `${parsed.explore.slug}/${parsed.explore.question}/${parsed.explore.option}`, state: parsed.explore.state ?? "" } : null;
  setAsked({ overlay: null, explore, press: pressWord, pinned: known ? "canvas-pinned" : "canvas-pinned:unknown" });
  /* What the page does as it opens (a list loaded after a delay) is waited on like a press's answer. */
  lastActAt = Date.now();
  handedOver = null;
  const went = await navigateTo(parsed.route);
  if (!went.ok) return { ...went, kind: parsed.kind };
  await nextCommit(1500);
  return { ok: true, kind: parsed.kind, route: currentRoute() ?? parsed.route, state: parsed.state, known };
}

/* ------------------------------------------------------------------ the commands */

function describeSystem() {
  const sets = (SYSTEM?.sets ?? []).map((set) => ({
    id: set.id,
    name: set.name,
    group: set.group,
    source: set.source,
    blocks: set.blocks.map((block) => ({ id: block.id, title: block.title, overlay: block.overlay, rows: block.rows, columns: block.columns })),
  }));
  return { sets };
}

function inspect() {
  const hook = (globalThis as any).__REACT_DEVTOOLS_GLOBAL_HOOK__;
  const roots = fiberRoots();
  let debugOwner = false;
  let ownerChainWords: string[] = [];
  const visit = (one: Fiber | null, depth: number) => {
    for (let at = one; at && depth < 2000 && ownerChainWords.length === 0; at = at.sibling) {
      if (isHost(at) && TEXT_HOST.test(String(at.type)) && at._debugOwner) {
        debugOwner = true;
        ownerChainWords = ownerChain(at).map((owner) => owner.name ?? "?");
      }
      visit(at.child, depth + 1);
    }
  };
  for (const root of roots) visit(root.child, 0);
  return {
    hook: Boolean(hook && fn(hook.getFiberRoots)),
    renderers: hook?.renderers?.size ?? 0,
    roots: roots.length,
    rootsFrom: anchorFiber ? "anchor" : "hook",
    fabric: Boolean((globalThis as any).nativeFabricUIManager),
    debugOwner,
    ownerChain: ownerChainWords,
    measured: { ...measuredBy },
    commitsHeard: commitWatched,
  };
}

/**
 * The screens a React Navigation app's navigators declare, each as the route `open` goes to (`/<screen>/<screen>`, or the
 * linking config's path for it): every navigator mounted now, with a screen marked `params` when it is shown with some. Null for
 * Expo Router, whose routes are its files, and for an app whose navigator cannot be found.
 */
function declaredRoutes(ref: any, linking: any, expoRouter: boolean): { route: string; name: string; params?: true }[] | null {
  if (expoRouter || !ref || !fn(ref.getRootState)) return null;
  let root: any;
  try {
    root = ref.getRootState();
  } catch {
    return null;
  }
  const out: { route: string; name: string; params?: true }[] = [];
  const byRoute = new Map<string, { route: string; name: string; params?: true }>();
  const pathOf = (segments: string[]) => {
    const plain = `/${segments.join("/")}`;
    if (!linking || !fn(linking.getPathFromState)) return plain;
    try {
      const found = linking.getPathFromState(stateFromSegments(plain), linking.config);
      return typeof found === "string" && found.startsWith("/") ? found : plain;
    } catch {
      return plain;
    }
  };
  const queue: { state: any; segments: string[] }[] = [{ state: root, segments: [] }];
  for (let at = 0; at < queue.length && at < 200; at += 1) {
    const { state, segments } = queue[at];
    for (const name of Array.isArray(state?.routeNames) ? state.routeNames : []) {
      const route = pathOf([...segments, String(name)]);
      if (byRoute.has(route)) continue;
      const one = { route, name: String(name) };
      byRoute.set(route, one);
      out.push(one);
    }
    for (const shown of Array.isArray(state?.routes) ? state.routes : []) {
      const here = [...segments, String(shown?.name ?? "")];
      const entry = byRoute.get(pathOf(here));
      if (entry && shown?.params && typeof shown.params === "object" && Object.keys(shown.params).length > 0) entry.params = true;
      if (shown?.state) queue.push({ state: shown.state, segments: here });
    }
  }
  return out;
}

/** A simulator's id in a path inside its folder (`.../CoreSimulator/Devices/<UDID>/...`). */
const SIMULATOR_FOLDER = /\/Devices\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\//i;

/**
 * The simulator this app runs on, so the tools drive the copy they photograph when the app is open on two: the launch argument
 * the tools start the app with on iOS (`-designCanvasDevice <id>`, read through Settings), else the simulator's folder in a path
 * the app knows (a built bundle's address, Expo's document folder). Null on a phone or an emulator, which name none.
 */
export function simulatorId(): string | null {
  if (Platform.OS === "ios") {
    try {
      const given = require("react-native").Settings?.get?.("designCanvasDevice");
      if (typeof given === "string" && given.trim()) return given.trim();
    } catch {
      /* No Settings in this build. */
    }
  }
  const places: unknown[] = [scriptUrl()];
  try {
    const modules = (globalThis as any).expo?.modules ?? {};
    places.push(modules.ExponentFileSystem?.documentDirectory, modules.FileSystem?.documentDirectory);
  } catch {
    /* No Expo file system in this app. */
  }
  for (const place of places) {
    const found = typeof place === "string" ? SIMULATOR_FOLDER.exec(place) : null;
    if (found) return found[1].toUpperCase();
  }
  return null;
}

/** The hello the app says on every connect. */
function hello() {
  const window = Dimensions.get("window");
  const hook = (globalThis as any).__REACT_DEVTOOLS_GLOBAL_HOOK__;
  const { ref, linking, expoRouter } = findNavigation();
  const routes = declaredRoutes(ref, linking, expoRouter);
  return {
    type: "hello",
    app: "design-canvas",
    token: CANVAS_CHANNEL_TOKEN,
    protocol: CANVAS_NATIVE_PROTOCOL,
    platform: Platform.OS,
    osVersion: String(Platform.Version ?? ""),
    window: { w: window.width, h: window.height },
    scale: PixelRatio.get(),
    fontScale: window.fontScale ?? 1,
    router: expoRouter ? "expo-router" : ref ? "react-navigation" : "none",
    route: currentRoute(),
    ...(routes ? { routes } : {}),
    hook: Boolean(hook && fn(hook.getFiberRoots)),
    fabric: Boolean((globalThis as any).nativeFabricUIManager),
    dev: typeof __DEV__ !== "undefined" && __DEV__ === true,
    device: simulatorId(),
  };
}

/** One command from the canvas, answered: the reply, or a thrown reason the channel returns as a refusal. */
export async function canvasCommand(command: string, params: Record<string, any> = {}): Promise<unknown> {
  switch (command) {
    case "hello":
      return hello();
    case "reload": {
      /* Read when asked, so an app (or a stand-in) without DevSettings still loads this file. */
      let settings: any = null;
      try {
        settings = require("react-native").DevSettings;
      } catch {
        settings = null;
      }
      if (!settings || !fn(settings.reload)) return { ok: false, why: "this build cannot reload its bundle (no DevSettings.reload)" };
      /* After the answer has gone: the reload ends this bundle, and the line with it. */
      setTimeout(() => settings.reload("design-canvas"), 50);
      return { ok: true };
    }
    case "open":
      return open(params);
    case "tree":
      return readTree({ measure: params.measure ?? null });
    case "act":
      return act(params);
    case "idle":
      return idle(params);
    case "claims":
      return claims(params);
    case "boxes":
      return boxesOf(params);
    case "drawn":
      return drawn(params);
    case "network":
      installNetworkWrapper();
      return setRules(params.rules ?? [], params.allowWrites);
    case "requests":
      return { inFlight, held, hits: rules.map((rule) => ({ rule: `${rule.kind} ${rule.op}`, count: rule.count })), blocked: [...blocked] };
    case "chrome": {
      const quiet = params.quiet !== false;
      LogBox.ignoreAllLogs(quiet);
      Keyboard.dismiss();
      return { ok: true };
    }
    case "specimen": {
      const sets = Array.isArray(params.sets) ? params.sets.map(String).filter(Boolean) : [];
      if (sets.length === 0) return { ok: false, why: "name the sets to draw" };
      setAsked({ overlay: { kind: "system", sets, cell: typeof params.cell === "string" ? params.cell : null }, press: String(params.press ?? asked.press) });
      await nextCommit(1500);
      return { ok: true };
    }
    case "option": {
      const key = String(params.key ?? "");
      const state = String(params.state ?? "");
      if (!OPTIONS[key]?.states?.[state]) return { ok: false, why: `no option ${key || "(none)"} in state ${state || "(none)"} in generated/explore.tsx` };
      setAsked({ overlay: { kind: "option", key, state }, press: String(params.press ?? asked.press) });
      await nextCommit(1500);
      return { ok: true };
    }
    case "close":
      setAsked({ overlay: null, explore: null });
      await nextCommit(1500);
      return { ok: true };
    case "release":
      release();
      setAsked({ overlay: null, explore: null, pinned: null });
      await nextCommit(1500);
      return { ok: true };
    case "system":
      return describeSystem();
    case "inspect":
      return inspect();
    default:
      throw new Error(`the canvas's part in the app has no command "${command}"`);
  }
}

/* ------------------------------------------------------------------ the line to the canvas server */

function scriptUrl(): string | null {
  try {
    const source: any = NativeModules.SourceCode;
    const url = source?.getConstants?.().scriptURL ?? source?.scriptURL;
    return typeof url === "string" ? url : null;
  } catch {
    return null;
  }
}

/* The run's token the hello carries, from the port file; a port file written before tokens names none. */
const CANVAS_CHANNEL_TOKEN = (canvasServerFile as unknown as { CANVAS_CHANNEL_TOKEN?: string }).CANVAS_CHANNEL_TOKEN ?? null;

/**
 * Whether the app may dial the bundler's host: this machine (localhost, 127.0.0.0/8, ::1) or a private network (10/8, 172.16/12,
 * 192.168/16, 169.254/16, fc00::/7, fe80::/10), written as an address. A name other than localhost (an Expo tunnel, a remote
 * bundler) is a host on the internet, which would receive the screen's words and send presses.
 */
export function channelHostAllowed(host: string): boolean {
  const bare = String(host ?? "").replace(/^\[|\]$/g, "").toLowerCase();
  if (bare === "localhost") return true;
  const four = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(bare);
  if (four) {
    const [a, b] = [Number(four[1]), Number(four[2])];
    if (four.slice(1).some((part) => Number(part) > 255)) return false;
    return a === 127 || a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254);
  }
  if (!/^[0-9a-f:]+$/.test(bare) || !bare.includes(":")) return false;
  return bare === "::1" || /^f[cd][0-9a-f]{0,2}:/.test(bare) || /^fe[89ab][0-9a-f]?:/.test(bare);
}

/**
 * The canvas server's address: the host the bundler serves the app from (the Mac, as the phone reaches it), the server's port.
 * Null when that host is neither this machine nor a private network (`channelHostAllowed`): the app then never connects.
 */
export function channelUrl(): string | null {
  const script = scriptUrl();
  const host = (script && /^[a-z]+:\/\/([^/:?#]+|\[[^\]]+\])/i.exec(script)?.[1]) || "localhost";
  if (!channelHostAllowed(host)) return null;
  return `ws://${host}:${CANVAS_SERVER_PORT}${APP_CHANNEL_PATH}`;
}

let socket: WebSocket | null = null;
let retry: ReturnType<typeof setTimeout> | null = null;
let running = false;
const RETRY_MS = 2000;

/** Connects to the canvas server and keeps connecting while the app runs; every command is answered in order of arrival. */
export function startCanvasNative(): void {
  if (running || !canvasNativeAllowed()) return;
  running = true;
  installNetworkWrapper();
  watchCommits();
  const connect = () => {
    if (!running) return;
    const url = channelUrl();
    /* A bundle served from a host on the internet stays off the line for its whole life: its host does not change. */
    if (!url) return;
    let line: WebSocket;
    try {
      line = new WebSocket(url);
    } catch {
      retry = realSetTimeout(connect, RETRY_MS);
      return;
    }
    socket = line;
    line.onopen = () => line.send(JSON.stringify(hello()));
    line.onmessage = (event: { data?: unknown }) => {
      let message: { id?: unknown; command?: unknown; params?: unknown };
      try {
        message = JSON.parse(String(event.data));
      } catch {
        return;
      }
      if (!message || typeof message.command !== "string") return;
      const id = message.id;
      /* Answered on the line open when the answer is ready: a command may outlast a remount of the component. */
      const answer = (payload: Record<string, unknown>) => {
        const now = socket ?? line;
        if (now.readyState === 1) now.send(JSON.stringify(payload));
      };
      canvasCommand(message.command, (message.params as Record<string, unknown>) ?? {}).then(
        (reply) => answer({ id, reply: reply ?? null }),
        (error) => answer({ id, error: String((error as Error)?.message ?? error) }),
      );
    };
    line.onclose = () => {
      if (socket === line) socket = null;
      /* Nobody drives the app any more: its rules and write guard go with the line. */
      release();
      if (running) retry = realSetTimeout(connect, RETRY_MS);
    };
    line.onerror = () => {
      /* The close that follows retries. */
    };
  };
  connect();
}

/** Stops connecting and closes the line (the component unmounted, or a test is done). */
export function stopCanvasNative(): void {
  running = false;
  if (retry) realClearTimeout(retry);
  retry = null;
  const line = socket;
  socket = null;
  try {
    line?.close();
  } catch {
    /* Already closed. */
  }
}

/* How many CanvasNative elements are mounted, and the stop waiting for none to come back: an open that resets the navigator
   remounts the root layout, and the line to the canvas server must outlive that, or the open's own answer is lost. */
let mountedCount = 0;
let stopping: ReturnType<typeof setTimeout> | null = null;
const REMOUNT_MS = 3000;

/** Sets the props' callbacks without mounting the component (the component does this on every render). */
export function configureCanvasNative(options: typeof configured): void {
  configured = options ?? {};
}

/** Forgets what the last tree and open left behind (tests build a new app each time). */
export function resetCanvasNativeForTests(): void {
  lastNodes = new Map();
  anchorFiber = null;
  commitWatched = false;
  asked = { pinned: null, explore: null, overlay: null, press: "", slots: [] };
}

/* ------------------------------------------------------------------ the component */

const OVERLAY_TAG = "canvas-overlay";
const ANCHOR_TAG = "canvas-native";

/** A part that throws while it draws over the app is that part's failure, named on screen, never the app's. */
class OverlayBoundary extends Component<{ children: ReactNode }, { failed: string | null }> {
  state = { failed: null as string | null };
  static getDerivedStateFromError(error: unknown) {
    return { failed: String((error as Error)?.message ?? error).split("\n")[0].slice(0, 200) };
  }
  render() {
    return this.state.failed !== null ? <Text testID={`canvas-failed:${this.state.failed}`}>{this.state.failed}</Text> : this.props.children;
  }
}

/** The address a deep link carried (Open before the app channel was connected): its state, slotted option or overlay. */
function fromLink(url: string | null) {
  if (!url) return;
  const at = url.search(/\/--\/|:\/\/[^/]*\//);
  const route = at === -1 ? null : url.slice(url.indexOf("/", url.indexOf("//") + 2)).replace(/^\/--/, "");
  if (!route) return;
  try {
    const parsed = parseCanvasAddress(route);
    if (parsed.kind === "system") setAsked({ overlay: { kind: "system", sets: parsed.system!.sets, cell: parsed.system!.cell } });
    else if (parsed.explore) {
      const key = `${parsed.explore.slug}/${parsed.explore.question}/${parsed.explore.option}`;
      if (parsed.kind === "option") setAsked({ overlay: { kind: "option", key, state: parsed.explore.state ?? "" } });
      else setAsked({ explore: { key, state: parsed.explore.state ?? "" } });
    }
    if (parsed.state) {
      const answer = configured.pin ? configured.pin(parsed.state) : false;
      const known = typeof answer === "object" && answer !== null ? answer.known !== false : answer !== false;
      setAsked({ pinned: known ? "canvas-pinned" : "canvas-pinned:unknown" });
    }
  } catch {
    /* A link the canvas did not write. */
  }
}

/**
 * The canvas's part in the app: connects to the canvas server while mounted, keeps the canvas's marks on the tree, and draws
 * what the canvas asks over the app (the specimen, an option page). Renders nothing in a production build or a test run.
 */
export function CanvasNative(props: { pin?: (state: string) => boolean | { known: boolean } | void; navigate?: (route: string) => unknown; navigation?: any; linking?: any }) {
  const allowed = canvasNativeAllowed();
  configured = props;
  const anchor = useRef<any>(null);
  const now = useCanvasAsked();
  useEffect(() => {
    if (!allowed) return;
    anchorFiber = anchor.current?.__internalInstanceHandle ?? anchor.current?._internalInstanceHandle ?? null;
    mountedCount += 1;
    if (stopping) realClearTimeout(stopping);
    stopping = null;
    startCanvasNative();
    Linking.getInitialURL()
      .then(fromLink)
      .catch(() => {});
    const listening = Linking.addEventListener("url", ({ url }) => fromLink(url));
    return () => {
      listening.remove();
      mountedCount -= 1;
      if (mountedCount > 0) return;
      anchorFiber = null;
      stopping = realSetTimeout(() => {
        stopping = null;
        if (mountedCount === 0) stopCanvasNative();
      }, REMOUNT_MS);
    };
  }, [allowed]);
  if (!allowed) return null;
  const marks = [now.pinned, ...now.slots, ...(now.overlay?.kind === "option" && OPTIONS[now.overlay.key]?.states?.[now.overlay.state] ? [`explore-state:${now.overlay.key}:${now.overlay.state}`] : [])].filter((one): one is string => Boolean(one));
  const overlay = now.overlay;
  let drawnOver: ReactNode = null;
  if (overlay?.kind === "system") drawnOver = <SystemSpecimenNative key={`${overlay.sets.join(",")}:${overlay.cell ?? ""}:${now.press}`} system={SYSTEM} sets={overlay.sets} cell={overlay.cell} />;
  else if (overlay?.kind === "option") {
    const option = OPTIONS[overlay.key];
    const render = option?.states?.[overlay.state];
    /* An option that draws a part of a screen gets room around it; one that composes a whole screen (`page`) fills it. */
    drawnOver = render ? (
      <View key={`${overlay.key}:${overlay.state}:${now.press}`} style={{ flex: 1, padding: option.page ? 0 : 16 }}>
        {render()}
      </View>
    ) : (
      <Text testID={`explore-missing:${overlay.key}:${overlay.state}`}>No option {overlay.key} in state {overlay.state || "(none)"}</Text>
    );
  }
  return (
    <Fragment>
      <View ref={anchor} testID={ANCHOR_TAG} collapsable={false} pointerEvents="none" style={{ position: "absolute", top: 0, left: 0, width: 1, height: 1, opacity: 0 }}>
        {marks.map((mark) => (
          <View key={mark} testID={mark} collapsable={false} style={{ width: 1, height: 1 }} />
        ))}
      </View>
      {drawnOver ? (
        <View testID={OVERLAY_TAG} style={{ position: "absolute", top: 0, right: 0, bottom: 0, left: 0, backgroundColor: "#ffffff" }}>
          <OverlayBoundary key={`${overlay?.kind}:${now.press}`}>{drawnOver}</OverlayBoundary>
        </View>
      ) : null}
    </Fragment>
  );
}

/* The network wrapper is in place before the app's first request, in a development bundle only. */
if (canvasNativeAllowed()) installNetworkWrapper();
