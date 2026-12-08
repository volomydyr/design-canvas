/**
 * design-canvas — reading a phone or tablet app's tree: the one meaning of "the control named Pay", "the words on the open
 * surface", "this state" and "where the press was" on every platform, so the device steps, the device capture and the device
 * explorer can never read a tree differently. Pure: a tree in, an answer out; no driver, no device.
 *
 * The tree is what a driver's `tree()` answers (drivers/index.mjs has the full shape):
 *
 *   { route, surfaces: [{ role, title }],                                   open surfaces, bottom to top; [] when none
 *     nodes: [{ id, tag, role, label, value, hint, box: { x, y, w, h },     box in points (iOS) or dp (Android)
 *               actions, enabled, selected, focused, surface,               surface: index into `surfaces`, null for the screen
 *               covered? }] }                                           covered: true when the node's window lies under an opaque one
 *
 * The rules follow the web tools' rules, so a declaration means the same thing on both:
 *
 * - The open surface is the open stack when anything is open (a sheet, an alert, a dialog, a menu), never the screen behind it,
 *   the same scope the web reads claims from (trap 24); with nothing open it is the screen.
 * - A node is showing when its box has a size and it sits on the open surface. A node under an open surface is hidden "under
 *   another surface", as words behind a dialog are on the web. A node the driver marks `covered` (a window of the app under a
 *   higher opaque window, such as the canvas's own window over the app) is drawn where nobody can see it, and never shows.
 * - A target is an exact accessible name (the node's label, or that name with emoji or symbols around it) or `tag=<id>`, the platform's test id; a control with neither is
 *   named by where it sits, `after=<name>` or `before=<name>` (`isNearTarget`). Several matches without
 *   `nth` is an error, in the web's words; `within` names what holds the control (a node by name or `tag=`, or an open surface
 *   by its title).
 * - A state is its open surfaces and its words, as the web explorer keys a state (`keyOf` in explore.mjs).
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { CLICK_ROLES as CONTROL_ROLES, FIELD_ROLES, TAG, decoratedName, isTagTarget, shownName } from "../steps.mjs";
import { markOfSelector } from "./contract.mjs";

/** The target prefix for a test id on a device, and the test for it (steps.mjs owns both, for `parseSteps`). */
export { TAG, isTagTarget };
const tagOf = (name) => name.slice(TAG.length).trim();

/**
 * A device target for a control with no name and no test id, by where it sits: `after=<name>` is a nameless control that follows
 * the node with that exact name in the tree (a picker under its "Lab" label, a photo after "Add media"), `before=<name>` one that
 * precedes it (a picture under the "More options" button drawn over it). The run of nameless controls ends at the next node with
 * a name, so the target stays inside the anchor's own part of the screen; `nth` counts within the run from the anchor out (0 is
 * the nearest), and `role` narrows it.
 */
export const AFTER = "after=";
export const BEFORE = "before=";
export const isNearTarget = (name) =>
  typeof name === "string" && (name.startsWith(AFTER) || name.startsWith(BEFORE)) && name.slice(name.indexOf("=") + 1).trim().length > 0;
/**
 * A text on one line: every run of whitespace (a line break inside a label included) one space, the ends trimmed. The one form a
 * frame's `expect` line is written in (explore-device.mjs) and the form a claim and the screen's words are compared in.
 */
export const oneLine = (text) => String(text ?? "").replace(/\s+/g, " ").trim();
/** The nameless controls a near target runs over, nearest first; empty when its anchor does not show. */
function nearMatches(tree, name, roles, scope) {
  const after = name.startsWith(AFTER);
  const anchor = oneLine(name.slice((after ? AFTER : BEFORE).length));
  const nodes = tree?.nodes ?? [];
  const at = nodes.findIndex((node) => scope(node) && isShowing(tree, node) && oneLine(node.label) === anchor);
  if (at === -1) return [];
  const run = [];
  for (let i = at + (after ? 1 : -1); i >= 0 && i < nodes.length; i += after ? 1 : -1) {
    const node = nodes[i];
    if (!scope(node) || !isShowing(tree, node)) continue;
    if (oneLine(node.label)) break;
    if (roles.includes(node.role)) run.push(node);
  }
  return run;
}

/**
 * A device target by part of a control's name (`text=<words>`): the control whose name holds these words, whole, in this order.
 * The steady part of a name that also carries live data or a status ("Device" of "Device Not Connected"), as the web's
 * `css=<tag>:has-text("<words>")` is. A plain name still matches the whole name only.
 */
export const TEXT = "text=";
export const isTextTarget = (name) => typeof name === "string" && name.startsWith(TEXT) && name.slice(TEXT.length).trim().length > 0;
const wordsOf = (text) => String(text ?? "").replace(/\s+/g, " ").trim().split(" ").filter(Boolean);
/** Whether a name holds these words, whole and in order. */
export function holdsWords(name, words) {
  const all = wordsOf(name);
  const want = wordsOf(words);
  if (want.length === 0) return false;
  for (let at = 0; at + want.length <= all.length; at += 1) if (want.every((word, n) => all[at + n] === word)) return true;
  return false;
}

/** What a node can be asked to do, as `driver.act` takes it. */
export const NODE_ACTIONS = ["tap", "setText", "key", "scroll", "focus"];

/* ------------------------------------------------------------------ shape */

const isBox = (box) => box && ["x", "y", "w", "h"].every((key) => typeof box[key] === "number" && Number.isFinite(box[key]));

/** What is wrong with a tree, one line each; empty when it has the shape `tree()` promises. */
export function checkTree(tree) {
  if (!tree || typeof tree !== "object" || Array.isArray(tree)) return ["the tree is not an object"];
  const problems = [];
  if (!Array.isArray(tree.surfaces)) problems.push("surfaces is not a list");
  if (!Array.isArray(tree.nodes)) return [...problems, "nodes is not a list"];
  const open = Array.isArray(tree.surfaces) ? tree.surfaces.length : 0;
  (tree.surfaces ?? []).forEach((surface, at) => {
    if (!surface || typeof surface.role !== "string") problems.push(`surface ${at} has no role`);
  });
  const ids = new Set();
  tree.nodes.forEach((node, at) => {
    const name = node?.id ?? `at ${at}`;
    if (!node || typeof node !== "object") return problems.push(`node ${at} is not an object`);
    if (typeof node.id !== "string" || !node.id) problems.push(`node at ${at} has no id`);
    else if (ids.has(node.id)) problems.push(`node id ${node.id} appears twice`);
    else ids.add(node.id);
    if (!isBox(node.box)) problems.push(`node ${name} has no box {x, y, w, h}`);
    if (typeof node.role !== "string") problems.push(`node ${name} has no role`);
    if (!Array.isArray(node.actions)) problems.push(`node ${name} has no actions list`);
    else for (const action of node.actions) if (!NODE_ACTIONS.includes(action)) problems.push(`node ${name} has an action "${action}"; actions are ${NODE_ACTIONS.join(", ")}`);
    if (node.covered !== undefined && typeof node.covered !== "boolean") problems.push(`node ${name} has a covered that is not true or false`);
    if (node.surface !== null && node.surface !== undefined && !(Number.isInteger(node.surface) && node.surface >= 0 && node.surface < open))
      problems.push(`node ${name} sits on surface ${node.surface}, and only ${open} surface${open === 1 ? " is" : "s are"} open`);
  });
  return problems;
}

/* ------------------------------------------------------------------ the open surface */

/** `{ open, top, surfaces }`: whether a surface is open, the one on top, and every open one. */
export function openSurface(tree) {
  const surfaces = tree?.surfaces ?? [];
  return { open: surfaces.length > 0, top: surfaces.length > 0 ? surfaces[surfaces.length - 1] : null, surfaces };
}

const hasSize = (node) => isBox(node.box) && node.box.w > 0 && node.box.h > 0;
/** Whether a node sits on the open surface: on any open surface when one is open, else on the screen. */
const onOpenSurface = (tree, node) => ((tree?.surfaces ?? []).length > 0 ? node.surface !== null && node.surface !== undefined : node.surface === null || node.surface === undefined);
/** Why a node in a covered window is not showing, as a failure line names it. */
export const COVERED_WHY = "in a window covered by a higher opaque window";
/** Why a node is not showing, or null when it is. */
export function hiddenWhy(tree, node) {
  if (node?.covered === true) return COVERED_WHY;
  if (!onOpenSurface(tree, node)) return "under another surface";
  if (!hasSize(node)) return `zero size ${Math.round(node.box?.w ?? 0)}x${Math.round(node.box?.h ?? 0)}`;
  return null;
}
export const isShowing = (tree, node) => hiddenWhy(tree, node) === null;

/** The words a node shows: its label, and its value when that is text of its own (a field's content, a switch's state). */
const wordsOfNode = (node) => {
  const words = [];
  const label = typeof node.label === "string" ? node.label.trim() : "";
  if (label) words.push(label);
  const value = typeof node.value === "string" || typeof node.value === "number" ? String(node.value).trim() : "";
  if (value && value !== label) words.push(value);
  /* The words a control draws when its accessible label says something else ("See all products" over a "See All" text): both
     show, so a claim on either is met. */
  const text = typeof node.text === "string" ? node.text.trim() : "";
  if (text && text !== label && text !== value) words.push(text);
  return words;
};

/** The words on the open surface, in tree order, one entry per label or value. A placeholder (`hint`) is not text a screen prints. */
export const surfaceWords = (tree) => (tree?.nodes ?? []).filter((node) => isShowing(tree, node)).flatMap(wordsOfNode);
/** The same words as one text, a line each: what a claim and a `waitText` are read from. */
export const surfaceText = (tree) => surfaceWords(tree).join("\n");

/** A surface in words, as a miss line names what covers something: `sheet "Filter"`. */
const surfaceName = (surface) => (surface?.title ? `${surface.role} "${surface.title}"` : surface?.role ?? "a surface");

/**
 * A state's identity: how many surfaces are open and the set of short lines it shows, the web explorer's `keyOf`. Two trees with
 * the same lines in another order are the same state; a surface more is another state.
 */
export function stateSignature(tree) {
  const lines = new Set(
    surfaceWords(tree)
      .map(oneLine)
      .filter((line) => line.length > 0 && line.length <= 120),
  );
  return `${(tree?.surfaces ?? []).length}|${[...lines].sort().join("\n")}`;
}

/* ------------------------------------------------------------------ targets */

/** A node in words, for a line that names it: `button "Save"`, or its test id when it has no label. */
export const describeNode = (node) => `${node?.role ?? "node"} ${node?.label ? JSON.stringify(node.label) : node?.tag ? `tag=${node.tag}` : node?.id ?? ""}`.trim();

const inside = (outer, inner) => {
  const cx = inner.box.x + inner.box.w / 2;
  const cy = inner.box.y + inner.box.h / 2;
  return cx >= outer.box.x && cx <= outer.box.x + outer.box.w && cy >= outer.box.y && cy <= outer.box.y + outer.box.h;
};

/** Which nodes a `within` leaves in play: an open surface by its title, else what lies inside the first showing node it names. */
function scopeOf(tree, within) {
  const nodes = tree?.nodes ?? [];
  if (within === undefined || within === null) return () => true;
  if (!isTagTarget(within)) {
    const at = (tree?.surfaces ?? []).findIndex((surface) => surface?.title === within);
    if (at !== -1) return (node) => node.surface === at;
  }
  const holder = nodes.find((node) => isShowing(tree, node) && (isTagTarget(within) ? node.tag === tagOf(within) : node.label === within));
  if (!holder) return () => false;
  return (node) => node !== holder && isBox(node.box) && inside(holder, node);
}

/** The lookups for a target, in the web's order: groups tried one after another, the first with anything showing answers. */
function lookupsFor(name, kind, roles) {
  if (isTagTarget(name)) return [(node) => node.tag === tagOf(name)];
  if (isTextTarget(name)) {
    const words = name.slice(TEXT.length);
    return [(node) => roles.includes(node.role) && holdsWords(node.label, words)];
  }
  if (kind === "field")
    return [
      (node) => roles.includes(node.role) && node.label === name,
      (node) => node.label === name && Array.isArray(node.actions) && node.actions.includes("setText"),
      (node) => roles.includes(node.role) && node.hint === name,
    ];
  /* The exact name first; then the name as one line, since a label the app wraps reaches the tree with its line breaks; then the
     name with emoji or symbols around it ("🛒 Groceries and household"), as on the web (steps.mjs `decoratedName`). */
  const line = oneLine(name);
  const decorated = decoratedName(line);
  return [
    (node) => roles.includes(node.role) && node.label === name,
    (node) => roles.includes(node.role) && typeof node.label === "string" && oneLine(node.label) === line,
    (node) => roles.includes(node.role) && typeof node.label === "string" && decorated.test(oneLine(node.label)),
  ];
}

/**
 * Whether words show as one node's whole line on the open surface (inside `within` when given): its label or value, line breaks
 * and runs of spaces read as one space. A device `waitFor` with no role is met by a headline this way, as well as by a control.
 */
export function showsLine(tree, words, within) {
  const line = oneLine(words);
  if (!line) return false;
  const scope = scopeOf(tree, within);
  return (tree?.nodes ?? []).some((node) => scope(node) && isShowing(tree, node) && wordsOfNode(node).some((one) => oneLine(one) === line));
}

/** What a failure calls the target: `control named "Save"`, or `element matching tag=save`. */
export const targetWords = (name, label) =>
  isNearTarget(name) ? `nameless ${label} ${name.startsWith(AFTER) ? "after" : "before"} "${oneLine(name.slice(name.indexOf("=") + 1))}"` :
  isTagTarget(name) ? `element matching ${name}` : isTextTarget(name) ? `${label} whose name holds "${oneLine(name.slice(TEXT.length))}"` : `${label} named "${oneLine(name)}"`;

/** The names of what IS showing among these roles, so a failed step says what it could have meant (the web's `namesShowing`). */
export function namesShowing(tree, roles) {
  const names = new Set();
  for (const role of roles)
    for (const node of tree?.nodes ?? []) {
      if (node.role !== role || !isShowing(tree, node)) continue;
      const name = shownName(node.label);
      if (name) names.add(name);
    }
  return [...names].slice(0, 8);
}

/** Every match in the tree, showing or not, and why the hidden ones are hidden: the failure line's last clause. */
export function matchesNote(tree, { name, kind = "control", roles, within } = {}) {
  const wanted = roles ?? (kind === "field" ? FIELD_ROLES : CONTROL_ROLES);
  const scope = scopeOf(tree, within);
  if (isNearTarget(name)) {
    const anchor = oneLine(name.slice(name.indexOf("=") + 1));
    const shown = (tree?.nodes ?? []).some((node) => scope(node) && isShowing(tree, node) && oneLine(node.label) === anchor);
    return shown ? `"${anchor}" shows, with no nameless ${wanted.join(" or ")} ${name.startsWith(AFTER) ? "after" : "before"} it` : `"${anchor}" does not show`;
  }
  const all = new Set();
  for (const lookup of lookupsFor(name, kind, wanted)) for (const node of tree?.nodes ?? []) if (scope(node) && lookup(node)) all.add(node);
  const hidden = [...all].map((node) => hiddenWhy(tree, node)).filter(Boolean);
  return `${all.size} in the tree${hidden.length > 0 ? `, ${hidden.length} hidden (${[...new Set(hidden)].join(", ")})` : ""}`;
}

/** The showing matches for a target, the first lookup group with any. */
export function showingMatches(tree, { name, kind = "control", roles, within } = {}) {
  const wanted = roles ?? (kind === "field" ? FIELD_ROLES : CONTROL_ROLES);
  const scope = scopeOf(tree, within);
  if (isNearTarget(name)) return nearMatches(tree, name, wanted, scope);
  for (const lookup of lookupsFor(name, kind, wanted)) {
    const found = (tree?.nodes ?? []).filter((node) => scope(node) && lookup(node) && isShowing(tree, node));
    if (found.length > 0) return found;
  }
  return [];
}

/**
 * One target on the tree, by the web's rules: `{ node }`, or `{ error: { kind, message } }` with `kind` "missing" or "ambiguous"
 * and the message in the web's words. `kind` "control" (click, scroll, waitFor) or "field" (fill, press.on); `roles` narrows it
 * (the step's `role`); `label` is what the line calls it (the role asked for, else "control" or "field").
 */
export function findTarget(tree, { name, kind = "control", roles, within, nth, label } = {}) {
  const wanted = roles ?? (kind === "field" ? FIELD_ROLES : CONTROL_ROLES);
  const called = label ?? (kind === "field" ? "field" : roles?.length === 1 ? roles[0] : "control");
  const found = showingMatches(tree, { name, kind, roles: wanted, within });
  const tag = isTagTarget(name);
  if (found.length === 0) {
    const showing = tag ? [] : namesShowing(tree, kind === "field" ? wanted : wanted.slice(0, 3));
    return {
      error: {
        kind: "missing",
        message:
          `no visible ${targetWords(name, called)}${within ? ` inside ${within}` : ""}` +
          (showing.length > 0 ? `. What is showing: ${showing.map((one) => `"${one}"`).join(", ")}` : "") +
          `. Matches: ${matchesNote(tree, { name, kind, roles: wanted, within })}`,
      },
    };
  }
  if (nth !== undefined && nth !== null) {
    const at = nth === -1 ? found.length - 1 : nth;
    if (!found[at])
      return { error: { kind: "missing", message: `nth ${nth} asked for, and only ${found.length} ${tag ? "element(s) matching" : `${called}(s) named`} ${tag ? name : `"${name}"`} are showing` } };
    return { node: found[at] };
  }
  if (found.length > 1)
    return {
      error: {
        kind: "ambiguous",
        message: `${found.length} visible ${tag ? `elements match ${name}` : `${called}s are named "${name}"`}: add nth (from 0) or within (the name or tag= of what holds it) to say which; nth -1 is the last`,
      },
    };
  return { node: found[0] };
}

/* ------------------------------------------------------------------ claims */

/**
 * A frame's claims read from a tree, in the shape `readClaims` (steps.mjs) returns on the web: `{ text, seen, covered, below,
 * covers, selector, selectorCover, selectorWhy, met }`. A claim is seen when the open surface's text holds it, and covered when
 * only a node under the open surface does (`covers` names the surface on top). `below` is always empty: a device picture is one
 * screen with nothing fixed below it to hide words. The selector is the web's `expectSelector`, read through the mark it names
 * (`markOfSelector`): true when a node carries it (with a box, when it asks `:not(:empty)`), false when none does or the
 * selector names no mark a device carries (`selectorWhy` says so), null when there is none. A mark behind an open surface keeps
 * the plain presence test, as an element behind a dialog does on the web.
 */
export function readTreeClaims(tree, { claims = [], selector = null } = {}) {
  const text = surfaceText(tree);
  /* Words and claims are compared on one line each, so a label the app breaks over two lines still meets the claim written from it. */
  const lines = (nodes) => nodes.flatMap(wordsOfNode).map(oneLine).join("\n");
  const showing = lines((tree?.nodes ?? []).filter((node) => isShowing(tree, node)));
  const seen = new Set();
  const covered = new Set();
  const covers = new Map();
  const { open, top } = openSurface(tree);
  const behind = open ? lines((tree?.nodes ?? []).filter((node) => !onOpenSurface(tree, node) && node.covered !== true && hasSize(node))) : "";
  /* Words the app draws only under its own opaque layer (a bar over scrolled rows) are covered, as on the web; under a soft layer
     (a blur, a fading tint) they still show. */
  const underOpaque = new Set(underLayers(tree, "opaque"));
  const shownText = lines((tree?.nodes ?? []).filter((node) => isShowing(tree, node) && !underOpaque.has(node)));
  for (const claim of claims) {
    const want = oneLine(claim);
    if (showing.includes(want) && !shownText.includes(want)) {
      covered.add(claim);
      const layer = (tree?.nodes ?? []).find((node) => node.role === "layer" && node.paint === "opaque");
      covers.set(claim, `the app's opaque layer at y ${Math.round(layer?.box?.y ?? 0)}-${Math.round((layer?.box?.y ?? 0) + (layer?.box?.h ?? 0))}`);
    } else if (showing.includes(want)) seen.add(claim);
    else if (open && behind.includes(want)) {
      covered.add(claim);
      covers.set(claim, surfaceName(top));
    }
  }
  let selectorState = null;
  let selectorWhy = null;
  if (selector) {
    const mark = markOfSelector(selector);
    if (!mark) {
      selectorState = false;
      selectorWhy = `${selector} names no mark a device tree carries (data-explore-state, data-canvas-pinned, data-system-ready, data-testid)`;
    } else {
      const carriers = (tree?.nodes ?? []).filter((node) => node.tag === mark.tag);
      selectorState = carriers.some((node) => !mark.box || hasSize(node));
    }
  }
  return {
    text,
    seen,
    covered,
    below: new Set(),
    covers,
    selector: selectorState,
    selectorCover: null,
    selectorWhy,
    met: claims.every((claim) => seen.has(claim)) && selectorState !== false,
  };
}

/**
 * The text nodes the app draws under one of its own layers of a kind (`paint`: "soft" for a blur or a fading tint, "opaque" for a
 * solid bar): a `layer` node later in the tree, on the same surface, whose box holds the text's middle. The canvas's part in the
 * app marks such layers (an absolutely placed blur, gradient or background); a tree without them answers none.
 */
export function underLayers(tree, paint) {
  const nodes = tree?.nodes ?? [];
  const out = [];
  nodes.forEach((node, at) => {
    if (node.role === "layer" || !isBox(node.box) || typeof node.label !== "string" || !node.label.trim()) return;
    const x = node.box.x + node.box.w / 2;
    const y = node.box.y + node.box.h / 2;
    /* A layer with the very box of a control that holds the text is that control's own fill (a tab's or a button's background):
       it is under the control's words, not over them. */
    const sameBox = (a, b) => Math.abs(a.x - b.x) <= 1 && Math.abs(a.y - b.y) <= 1 && Math.abs(a.w - b.w) <= 1 && Math.abs(a.h - b.h) <= 1;
    const holds = (box) => x >= box.x && x <= box.x + box.w && y >= box.y && y <= box.y + box.h;
    const ownFill = (layer) => nodes.some((other) => other.role !== "layer" && isBox(other.box) && sameBox(other.box, layer.box) && holds(other.box));
    const over = nodes.slice(at + 1).some(
      (layer) =>
        layer.role === "layer" &&
        !ownFill(layer) &&
        layer.paint === paint &&
        (layer.surface ?? null) === (node.surface ?? null) &&
        isBox(layer.box) &&
        x >= layer.box.x &&
        x <= layer.box.x + layer.box.w &&
        y >= layer.box.y &&
        y <= layer.box.y + layer.box.h,
    );
    if (over) out.push(node);
  });
  return out;
}

/**
 * The texts on the open surface nearest to a claim that was not found, for its failure line: the same words in another case, a
 * text holding it or held by it, then one sharing a word. At most three; none when nothing is like it.
 */
export function nearestTexts(tree, claim) {
  const want = String(claim).toLowerCase().trim();
  const words = new Set(want.split(/\s+/).filter((one) => one.length > 2));
  const score = (text) => {
    const low = text.toLowerCase();
    if (low === want) return 4;
    if (low.includes(want) || want.includes(low)) return 3;
    return low.split(/\s+/).some((one) => words.has(one)) ? 1 : 0;
  };
  return [...new Set(surfaceWords(tree))]
    .map((text) => ({ text, score: score(text) }))
    .filter((one) => one.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 3)
    .map((one) => one.text);
}

/* ------------------------------------------------------------------ press origins */

/** A few points of overhang is rounding at the picture's edge and is clamped in; more is a control the picture does not show. */
const ORIGIN_SLACK = 8;
/** The smallest box an origin may be, as the capture's `visible` rule (3 pixels). */
const ORIGIN_MIN = 3;

/**
 * Each declared origin (`{ to, origin }`, a `CanvasEdge.origin`) measured on the tree, as the capture records it
 * (`capture.mjs`, step 5b): `{ origins: [{ to, origin, x, y, w, h }], misses: [{ claim, met: false }] }`, in the frame's points.
 * Text names the innermost node whose label is the whole text (a pressed row, not the list around it); `tag=` a test id. Exactly
 * one match, inside the frame (`frame: { w, h }`), or the origin fails like a missed claim, in the capture's words.
 */
export function treeOrigins(tree, wanted = [], { frame, belowAllowed = false } = {}) {
  const origins = [];
  const misses = [];
  /* With `belowAllowed`, one place found below the bottom of the frame: a phone photographs its first screen only, so such a press
     has no place in the picture and its arrow starts at the frame itself, as the canvas draws an arrow without a measured origin. */
  const below = [];
  const big = (node) => node.covered !== true && isBox(node.box) && node.box.w >= ORIGIN_MIN && node.box.h >= ORIGIN_MIN;
  for (const one of wanted ?? []) {
    const spec = String(one.origin ?? "");
    let matches;
    if (isTagTarget(spec)) matches = (tree?.nodes ?? []).filter((node) => big(node) && node.tag === tagOf(spec));
    else {
      const text = spec.trim();
      const all = (tree?.nodes ?? []).filter((node) => big(node) && String(node.label ?? "").trim() === text);
      /* Innermost only: a pressed row matches along with the list around it when both carry its words. */
      matches = all.filter((node) => !all.some((other) => other !== node && contains(node.box, other.box)));
    }
    if (matches.length !== 1) {
      misses.push({ claim: `origin "${spec}" (edge to ${one.to}) resolves to exactly one visible place, and it resolved to ${matches.length}`, met: false });
      continue;
    }
    const box = { x: Math.round(matches[0].box.x), y: Math.round(matches[0].box.y), w: Math.round(matches[0].box.w), h: Math.round(matches[0].box.h) };
    const overX = Math.max(0, -box.x) + Math.max(0, box.x + box.w - frame.w);
    const overY = Math.max(0, -box.y) + Math.max(0, box.y + box.h - frame.h);
    if (belowAllowed && overX <= ORIGIN_SLACK && box.y >= 0 && box.y + box.h - frame.h > ORIGIN_SLACK) {
      below.push({ to: one.to, origin: one.origin, y: box.y, frame: { w: frame.w, h: frame.h } });
      continue;
    }
    if (overX > ORIGIN_SLACK || overY > ORIGIN_SLACK) {
      misses.push({
        claim: `origin "${spec}" (edge to ${one.to}) sits inside the captured picture, and it measured at ${box.x},${box.y} ${box.w}x${box.h} on a ${frame.w}x${frame.h} shot`,
        met: false,
      });
      continue;
    }
    origins.push({
      to: one.to,
      origin: one.origin,
      x: Math.min(Math.max(box.x, 0), frame.w - box.w),
      y: Math.min(Math.max(box.y, 0), frame.h - box.h),
      w: box.w,
      h: box.h,
    });
  }
  return { origins, misses, below };
}

/** Whether box `outer` holds box `inner` whole, and is larger. */
function contains(outer, inner) {
  return (
    inner.x >= outer.x &&
    inner.y >= outer.y &&
    inner.x + inner.w <= outer.x + outer.w &&
    inner.y + inner.h <= outer.y + outer.h &&
    outer.w * outer.h > inner.w * inner.h
  );
}
