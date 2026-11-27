/**
 * design-canvas: the canvas runtime, the part of the canvas that runs inside the app's own page for a project whose stack has no
 * in-tree pin (every web stack but Next: `pin: "runtime"` in tool/stack.mjs). The skill bundles it with the project's own canvas
 * files (`bundleRuntime` in tool/runtime-bundle.mjs) and only the canvas's browsers ever run it: the capture puts it in every
 * document of a frame's context, the canvas server's Open beside its replay. Nothing of it is in the team's files or builds.
 *
 * At the start of every document, before any of the app's scripts, in this order:
 *
 *   storage   `{ local, session }` from the frame (`config.storage`): each key the page does not hold yet is planted, so a value
 *             the app writes on one page is still there on the next; the capture plants localStorage itself on a fresh context
 *   clock     `config.clock`, an ISO time: the page's Date starts at that moment and moves on from it. Only where no test driver
 *             sets the time (Open); the capture installs Playwright's clock instead and passes none
 *   bridge    the host bridge (`design-canvas/project/host-bridge.js`): `expose` puts each of its keys on window, as a desktop
 *             shell's preload does, and `tauri(command, args)` answers Tauri's `invoke`
 *   state     the address's `canvas=<id>` runs that entry of `STATES` (`design-canvas/project/states.js`): a function runs now, an
 *             object's `before()` now and its `ready()` once the page has loaded. Then `<html data-canvas-pinned="1">`, which is
 *             the capture's sign that the state is in; a name the file does not have is `data-canvas-pinned="unknown"` and one
 *             console error
 *   option    the address's `explore=<slug>/<question>/<option>&state=<state>` puts that option's markup (`states[state]`) where
 *             the map's `at` selector points, once the document is parsed (the app's own scripts have run), marked
 *             `data-explore-state="<slug>/<question>/<option>:<state>"`, and keeps it there while the app redraws: the element
 *             itself is hidden (`replace: "element"`, the default; `data-canvas-replaced="restyled"` when the option set its style
 *             as it drew), emptied (`"inside"`), or kept (`"before"`, `"after"`). A
 *             change of the address (a state switched in place) draws the next state
 *
 * `window.__designCanvasRuntime` says what was done, for the capture's reads and for anyone debugging a frame.
 *
 * Self-contained (no imports): it is bundled into a classic script. DELETE WITH: the design-canvas/ folder.
 */

/** The address parameter that names a pinned state (`CANVAS_STATE_PARAM` in core/types.ts). */
export const STATE_PARAM = "canvas";

/**
 * An ISO time as milliseconds. A date with no time is that day's start where the page runs (the language reads a bare date as
 * midnight in UTC, which is the day before anywhere west of it); a date and time without a zone is local, with one is that zone.
 */
export function parseClock(text) {
  const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(text ?? ""));
  if (day) return new Date(Number(day[1]), Number(day[2]) - 1, Number(day[3])).getTime();
  return Date.parse(String(text ?? ""));
}

/** The query of the page's address, the part inside a hash route included (`#/settings?canvas=x`). */
export function addressParams(href) {
  const url = new URL(href);
  const params = new URLSearchParams(url.search);
  const inHash = url.hash.indexOf("?");
  if (inHash >= 0) for (const [key, value] of new URLSearchParams(url.hash.slice(inHash + 1))) if (!params.has(key)) params.set(key, value);
  return params;
}

/** The option and state an address asks for, or null. */
export function optionOf(href) {
  const params = addressParams(href);
  const name = params.get("explore");
  return name ? { name, state: params.get("state") ?? "default" } : null;
}

const say = (line) => console.error(`design-canvas: ${line}`);

/** Each key of `values` the storage area does not hold yet. A page without storage keeps none. */
function plant(area, values) {
  const planted = [];
  try {
    const store = window[area];
    for (const [key, value] of Object.entries(values ?? {})) {
      if (store.getItem(key) !== null) continue;
      store.setItem(key, String(value));
      planted.push(key);
    }
  } catch {
    /* A sandboxed document has no storage to plant. */
  }
  return planted;
}

/** The page's Date, starting at `time` and moving on with the real clock; `Date()` called bare still answers a string. */
function installClock(time) {
  const RealDate = window.Date;
  const start = RealDate.now();
  const now = () => time + (RealDate.now() - start);
  function CanvasDate(...args) {
    if (!new.target) return new RealDate(now()).toString();
    return args.length > 0 ? new RealDate(...args) : new RealDate(now());
  }
  CanvasDate.prototype = RealDate.prototype;
  CanvasDate.now = now;
  CanvasDate.parse = RealDate.parse;
  CanvasDate.UTC = RealDate.UTC;
  Object.defineProperty(CanvasDate, "name", { value: "Date" });
  window.Date = CanvasDate;
}

/** What a desktop shell would expose to its web content, from the host bridge module. */
function installBridge(bridge) {
  if (!bridge) return [];
  const put = [];
  for (const [key, value] of Object.entries(bridge.expose ?? {})) {
    Object.defineProperty(window, key, { value, configurable: true, writable: true });
    put.push(key);
  }
  if (typeof bridge.tauri === "function") {
    let next = 1;
    window.__TAURI_INTERNALS__ = {
      invoke: (command, args, options) => Promise.resolve().then(() => bridge.tauri(command, args ?? {}, options)),
      transformCallback(callback, once) {
        const id = next++;
        window[`_${id}`] = (value) => {
          if (once) delete window[`_${id}`];
          return callback?.(value);
        };
        return id;
      },
      convertFileSrc: (file) => file,
      metadata: { currentWindow: { label: "main" }, currentWebview: { windowLabel: "main", label: "main" } },
    };
    window.isTauri = true;
    put.push("__TAURI_INTERNALS__");
  }
  return put;
}

/** Runs `fn` once `<html>` exists: an init script starts before the document has its first element. */
function withRoot(fn) {
  if (document.documentElement) return fn();
  const watch = new MutationObserver(() => {
    if (!document.documentElement) return;
    watch.disconnect();
    fn();
  });
  watch.observe(document, { childList: true });
}

const loaded = () =>
  new Promise((resolve) => {
    if (document.readyState === "complete") resolve();
    else window.addEventListener("load", () => resolve(), { once: true });
  });

/** The named state of the address, applied and marked (see the header). */
function applyState(states, report) {
  const id = addressParams(location.href).get(STATE_PARAM);
  if (!id || !states) return;
  report.state = id;
  const mark = (value) => withRoot(() => document.documentElement.setAttribute("data-canvas-pinned", value));
  const entry = Object.prototype.hasOwnProperty.call(states, id) ? states[id] : undefined;
  if (typeof entry !== "function" && !(entry && typeof entry === "object")) {
    say(`Unknown pinned state "${id}": design-canvas/project/states.js has ${Object.keys(states).map((one) => `"${one}"`).join(", ") || "no state"}`);
    report.pinned = "unknown";
    mark("unknown");
    return;
  }
  const failed = (error) => {
    report.pinned = "failed";
    say(`the pinned state "${id}" failed: ${error?.message ?? error}`);
  };
  try {
    const before = typeof entry === "function" ? entry() : entry.before?.();
    Promise.resolve(before)
      .then(async () => {
        if (typeof entry === "object" && typeof entry.ready === "function") {
          await loaded();
          await entry.ready();
        }
        report.pinned = "1";
        mark("1");
      })
      .catch(failed);
  } catch (error) {
    failed(error);
  }
}

/**
 * The markup of one state as one element marked with it: the markup's own root, or a wrapper that lays nothing out. The mark is
 * `<slug>/<question>/<option>:<state>`, as the other stacks' slots write it and the option frame's claim reads it (explore-map.mjs).
 */
function optionNode(markup, mark) {
  let root;
  if (markup instanceof Node) root = markup;
  else {
    const template = document.createElement("template");
    template.innerHTML = String(markup ?? "");
    const elements = [...template.content.children];
    const loose = [...template.content.childNodes].some((node) => node.nodeType === Node.TEXT_NODE && node.textContent.trim() !== "");
    if (elements.length === 1 && !loose) root = elements[0];
    else {
      root = document.createElement("div");
      root.style.display = "contents";
      root.append(template.content);
    }
  }
  if (root.nodeType !== Node.ELEMENT_NODE) {
    const wrapper = document.createElement("div");
    wrapper.style.display = "contents";
    wrapper.append(root);
    root = wrapper;
  }
  root.setAttribute("data-explore-state", mark);
  return root;
}

/** The DOM slot (see the header): the asked option kept at its element while the page lives. */
function placeOptions(options, report) {
  if (!options || Object.keys(options).length === 0) return;
  let wanted = null;
  let entry = null;
  let placed = null;
  let anchor = null;
  let hidden = null;

  const undo = () => {
    placed?.remove();
    if (anchor && hidden !== null) {
      if (hidden === "") anchor.style.removeProperty("display");
      else anchor.style.setProperty("display", hidden);
      anchor.removeAttribute("data-canvas-replaced");
    }
    placed = anchor = hidden = null;
  };
  const inPlace = () => {
    if (!placed?.isConnected || !anchor?.isConnected) return false;
    return entry.replace === "inside" ? placed.parentNode === anchor : true;
  };
  const place = () => {
    /* Not while the page is still being parsed: the app's own scripts (its drawing, `window.__canvasApp`) run at the end of the
       document, and an option drawn before them would find no app and see its work redrawn by the app's first paint. */
    if (document.readyState === "loading") return;
    if (!wanted || !entry || inPlace()) return;
    undo();
    const selector = entry.at.replace(/^css=/, "");
    let element = null;
    try {
      element = [...document.querySelectorAll(selector)].find((one) => !one.closest("[data-explore-state]")) ?? null;
    } catch {
      say(`the option ${wanted.name} names "at" ${entry.at}, which is not a selector`);
      wanted = null;
      return;
    }
    if (!element) return;
    let markup;
    /* The element's own style before the option draws: an option that restyles the element it replaces is marked, so the option
       check can say so even though the element is hidden below. */
    const styleBefore = element.getAttribute("style");
    try {
      markup = entry.render({ el: element, state: wanted.state, app: window.__canvasApp });
    } catch (error) {
      say(`the option ${wanted.name} could not draw "${wanted.state}": ${error?.name ?? "Error"}: ${error?.message ?? error}`);
      wanted = null;
      return;
    }
    const node = optionNode(markup, `${wanted.name}:${wanted.state}`);
    anchor = element;
    if (entry.replace === "inside") element.replaceChildren(node);
    else if (entry.replace === "before") element.before(node);
    else if (entry.replace === "after") element.after(node);
    else {
      element.before(node);
      hidden = element.style.getPropertyValue("display");
      const restyled = element.getAttribute("style") !== styleBefore;
      element.style.setProperty("display", "none", "important");
      element.setAttribute("data-canvas-replaced", restyled ? "restyled" : "");
    }
    placed = node;
    report.placed += 1;
  };
  const read = () => {
    const asked = optionOf(location.href);
    if (asked?.name === wanted?.name && asked?.state === wanted?.state) return;
    undo();
    wanted = asked;
    entry = null;
    if (!asked) return;
    const option = options[asked.name];
    const render = option?.module?.states?.[asked.state];
    if (!option) say(`no option ${asked.name} in this canvas's explorations`);
    else if (typeof render !== "function") say(`the option ${asked.name} has no state "${asked.state}"`);
    else entry = { at: option.at, replace: option.module.replace ?? "element", render };
    report.option = asked.name;
    place();
  };

  /* The address changes without a new document when the capture switches a state in place, or the app routes. */
  for (const name of ["pushState", "replaceState"]) {
    const real = history[name];
    history[name] = function (...args) {
      const done = real.apply(this, args);
      read();
      return done;
    };
  }
  window.addEventListener("popstate", read);
  window.addEventListener("hashchange", read);
  new MutationObserver(place).observe(document, { childList: true, subtree: true });
  document.addEventListener("DOMContentLoaded", place, { once: true });
  read();
}

/**
 * Starts the runtime in this document. `config` is the frame's (`{ storage, clock }`); `parts` the project's canvas files as the
 * bundle imported them: `states` (the STATES record), `options` (`{ "<slug>/<question>/<option>": { module, at } }`), `hostBridge`
 * (the bridge module).
 */
export function start(config = {}, parts = {}) {
  if (window.__designCanvasRuntime) return window.__designCanvasRuntime;
  const report = (window.__designCanvasRuntime = { planted: { local: [], session: [] }, clock: null, bridge: [], state: null, pinned: null, option: null, placed: 0 });
  report.planted.local = plant("localStorage", config.storage?.local);
  report.planted.session = plant("sessionStorage", config.storage?.session);
  if (config.clock) {
    const time = parseClock(config.clock);
    if (Number.isNaN(time)) say(`the clock "${config.clock}" is not an ISO date or time`);
    else {
      installClock(time);
      report.clock = config.clock;
    }
  }
  report.bridge = installBridge(parts.hostBridge);
  applyState(parts.states, report);
  placeOptions(parts.options, report);
  return report;
}
