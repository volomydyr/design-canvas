/**
 * What a shot draws, part by part: measured on the settled page from the framework's own record of which component created each
 * element, read by the stack's owner reader (tool/owners/; React's is the development build's `_debugOwner` on every element).
 * The measuring below is shared by every reader. Three answers per shot, in picture pixels:
 *
 *   - `drew`: { [component]: { file | files (+ writers) | lib, root, boxes } }, every component that drew what, whether or not a
 *     Design System exists: each project component and each library export the project's code writes, anywhere in an element's
 *     owner chain (a screen draws its window, the window its dialog, the dialog its buttons), each instance boxed around every
 *     element it created, marked `in` the component around it when that one draws the same box (a pass-through), with what its
 *     biggest instance draws (`root`: the first element with a role or a pressable, text, list or dialog tag that fills most of it,
 *     else its outermost element). What the Design System's parts are chosen from (system-generate.mjs). Beside the boxes, `v`:
 *     what the screen handed its instances (`p` plain props, a component handed as a prop as `{ $c }`, `c` its children as words
 *     and icons), one entry per different hand-over with its count `n`, its first box `b` and that instance's look `l` (its place
 *     in the part's `looks`, each look written once), which the Design System replays (or, for a variant cut from its screen,
 *     shows with that look).
 *   - `parts` (only once a Design System exists): { [set id]: boxes }, every Design System part on screen: a control where an element looks exactly like one of
 *     its card's variants and the control drew it (each box with that `look`); any other part where it drew the element
 *     itself. What a screen's chips name, and where a part is shown in use.
 *   - `copies`: { [job]: boxes }, every raw button, text field, select, table or dialog drawn by hand: by screen code, or by a
 *     part whose job is something else (a toolbar drawing its own buttons), each with the component that wrote it (`by`) and
 *     its look (`look`, from its computed styles). What the setup cleanup offers to replace. The raw element a part of that
 *     job draws (a button part's <button>) is neither: it is how the part is built.
 *
 * Only the main document is read (a frame has its own coordinates). In a React production build, which keeps no owners, the
 * components an element sits inside stand in for them, read by the names the canvas's own build keeps (production-app.mjs).
 * A page with no records the stack's reader can read measures nothing, and the shot keeps neither field.
 */

import { createHash } from "node:crypto";

import { jobOf } from "./components.mjs";
import { fallbackReaderOf, ownerReader, readerNameOf } from "./owners/index.mjs";
import { isStylePart } from "./plain-part.mjs";

/** The jobs of a control, whose card's look is what it is (`KINDS` in components.mjs). */
const CONTROL_JOBS = ["button", "text field", "select", "toggle", "pill or badge", "tabs"];

/** Raw elements by the job they do, as `KINDS` in components.mjs names jobs. A text field is a text-like input or a textarea. */
export const RAW_JOBS = { button: "button", input: "text field", textarea: "text field", select: "select", table: "table", dialog: "dialog" };
/** Input types that are not text fields: a checkbox or a file picker is another control. */
const NOT_TEXT = ["checkbox", "radio", "hidden", "file", "range", "color", "submit", "button", "reset", "image"];
/** Parts whose raw controls are how they are built, never copies: the controls themselves, and those built on a trigger. */
const OWN_CONTROL_JOBS = [...CONTROL_JOBS, "menu", "tooltip"];
/** Roles that make a <button> another control. */
const OTHER_ROLES = ["tab", "switch", "menuitem", "menuitemcheckbox", "menuitemradio", "option", "checkbox", "radio", "combobox"];
/** How much taller than the tallest control of its job a raw one may be and still be a copy of it, not a pressable container. */
const TALLER_THAN_A_CONTROL = 1.25;
/** The job of a plain app's part by the Design System group it is in, for a set photographed before its plan carried its job. */
const GROUP_JOBS = { Buttons: "button", Fields: "text field", Selects: "select", "Toggles and tabs": "toggle", Badges: "pill or badge", Cards: "card", Tables: "table", "Dialogs and sheets": "dialog", "Menus and tooltips": "menu" };
/** Boxes kept per part and per job on one shot: enough to show and crop, never the whole page. */
export const BOXES_PER_SHOT = 24;
/** Different hand-overs kept per component on one shot (`v`): a part's variants on a screen, never every row of a list. */
export const HANDED_PER_SHOT = 8;

/**
 * How an element looks, in the styles that tell two variants of a control apart, never its words or its width: its fill, its
 * text color, its border, its corners, its type, its height, its padding and the size its words are drawn at. A part's card records it for each variant at rest
 * (system-capture.mjs), and a screen's element with the same look, drawn by that part, is that part. Runs in the page.
 */
export function elementLook(el) {
  const style = window.getComputedStyle(el);
  const rect = el.getBoundingClientRect();
  /* The words it shows, at the size they are drawn: a heading wrapped in a quiet button is not that button. */
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  let words = null;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) if (node.data.trim()) {
    words = window.getComputedStyle(node.parentElement);
    break;
  }
  return [
    style.backgroundColor,
    style.color,
    `${style.borderTopWidth} ${style.borderTopStyle} ${style.borderTopColor}`,
    style.borderTopLeftRadius,
    `${style.fontSize} ${style.fontWeight}`,
    `${Math.round(rect.height / 2) * 2}px`,
    `${style.paddingTop} ${style.paddingLeft}`,
    words ? `${words.fontSize} ${words.fontWeight}` : "",
  ].join("|");
}

/**
 * The page side. `names`: `files`, the components the project's own files export; `project`, those and every part's names;
 * `parts`, each component name's set ids; `looks`, each set's looks at rest. `origin`: the picture's top left on the page;
 * `picture`: its size. `ownersOf`: the owner reader's factory (tool/owners/), sent into the page beside this function.
 */
export function measureDrawnParts({ names, origin, picture, pageFile = null, cap, jobs, notText, ownControlJobs: OWN_CONTROL_JOBS, otherRoles: OTHER_ROLES, tallerThan: TALLER_THAN_A_CONTROL, handedPerShot: HANDED_PER_SHOT = 8 }, ownersOf) {
  const project = new Set(names.project);
  /* The components written in the project's own files (a library's parts are on the Design System, not in these). */
  const files = new Set(names.files ?? names.project);
  const setsOf = (name) => (name ? (names.parts[name] ?? []) : []);
  /* Each look a card shows, and the sets that show it. */
  const byLook = new Map();
  for (const [set, looks] of Object.entries(names.looks ?? {})) for (const look of looks) byLook.set(look, [...(byLook.get(look) ?? []), set]);
  const looked = new Set(Object.keys(names.looks ?? {}));
  /* A bundler renames two functions of one name in one file (`Button2`): the plain name is the component's when it is one. */
  const builtName = (name) => (name && !project.has(name) && /\d+$/.test(name) && project.has(name.replace(/\d+$/, "")) ? name.replace(/\d+$/, "") : name);
  /* Who created each element, from the stack's owner reader (tool/owners/): everything below is measured over its answers. */
  const reader = ownersOf({ project, builtName });
  const toPicture = (rect) => {
    const x = rect.x + window.scrollX - origin.x;
    const y = rect.y + window.scrollY - origin.y;
    const left = Math.max(0, x);
    const top = Math.max(0, y);
    const right = Math.min(picture.w, x + rect.width);
    const bottom = Math.min(picture.h, y + rect.height);
    if (right - left < 2 || bottom - top < 2) return null;
    return { x: Math.round(left), y: Math.round(top), w: Math.round(right - left), h: Math.round(bottom - top) };
  };
  /* Seen, not only laid out: a parent at opacity 0 (a tile's actions until it is hovered) hides everything in it, and opacity is
     not inherited, so every parent is asked. Remembered per element: the walk is shared by every child. */
  const clear = new Map();
  const transparent = (el) => {
    if (!el || el === document.body) return false;
    if (clear.has(el)) return clear.get(el);
    const answer = Number(window.getComputedStyle(el).opacity) === 0 || transparent(el.parentElement);
    clear.set(el, answer);
    return answer;
  };
  const visible = (el, rect) => {
    if (rect.width < 2 || rect.height < 2) return false;
    const style = window.getComputedStyle(el);
    return style.visibility !== "hidden" && style.display !== "none" && !transparent(el);
  };
  /* The tallest a control of each job is on the Design System's cards: a raw button far taller (a whole tile or card that is
     pressable) is a pressable container, not a copy of the button part. A job with no measured card has no ceiling. */
  const tallest = {};
  for (const [set, looks] of Object.entries(names.looks ?? {})) {
    const job = names.jobs?.[set];
    if (!job) continue;
    for (const look of looks) {
      const height = parseFloat(look.split("|")[5]);
      if (height > 0) tallest[job] = Math.max(tallest[job] ?? 0, height);
    }
  }
  /* Not under something else: the page behind an open dialog is drawn, dimmed and covered, and what is there is not what the
     picture shows. Judged at the element's middle, where it is in the window. */
  const uncovered = (el, rect) => {
    const x = rect.left + rect.width / 2;
    const y = rect.top + rect.height / 2;
    if (x < 0 || y < 0 || x >= window.innerWidth || y >= window.innerHeight) return true;
    const hit = document.elementFromPoint(x, y);
    return Boolean(hit && (hit === el || el.contains(hit) || hit.contains(el)));
  };
  /* The same as `elementLook`, which cannot be passed into the page beside this function. */
  const lookOf = (el, rect) => {
    const style = window.getComputedStyle(el);
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    let words = null;
    for (let node = walker.nextNode(); node; node = walker.nextNode()) if (node.data.trim()) {
      words = window.getComputedStyle(node.parentElement);
      break;
    }
    return [
      style.backgroundColor,
      style.color,
      `${style.borderTopWidth} ${style.borderTopStyle} ${style.borderTopColor}`,
      style.borderTopLeftRadius,
      `${style.fontSize} ${style.fontWeight}`,
      `${Math.round(rect.height / 2) * 2}px`,
      `${style.paddingTop} ${style.paddingLeft}`,
      words ? `${words.fontSize} ${words.fontWeight}` : "",
    ].join("|");
  };
  let read = false;
  /** Instances: key -> { set, box, look }. */
  const instances = new Map();
  const grow = (key, set, box, look) => {
    const had = instances.get(key);
    if (!had) return void instances.set(key, { set, box: { ...box }, look });
    const x = Math.min(had.box.x, box.x);
    const y = Math.min(had.box.y, box.y);
    had.box = { x, y, w: Math.max(had.box.x + had.box.w, box.x + box.w) - x, h: Math.max(had.box.y + had.box.h, box.y + box.h) - y };
  };
  const copies = {};
  /* Every component that drew what, independent of any card: the project's own components and the library exports its code
     writes (`libs`), each instance with the box of every element it created, the elements of the components it wrote included.
     The owner chain is walked whole: a screen that draws a product window draws the window, its dialog and their buttons. */
  const libs = new Set(names.libs ?? []);
  /* A name several files export: the file that wrote each instance (when the build keeps it, the reader's `sourceOf`) tells which
     of them it is, by what that file imports (`drawnUses` in system-generate.mjs). */
  const ambiguous = new Set(names.ambiguous ?? []);
  const drewAt = new Map();
  /* Each instance's nearest recorded component above it in the owner chain: a wrapper drawing the same box (a kit button
     around the library's button) is the part there, the inner one how it is built. */
  const parentOf = new Map();
  /* What an instance draws at its root: its first element in document order, which encloses the rest. */
  const rootOf = (el) => {
    const role = el.getAttribute("role");
    /* A trigger (it opens a menu, a list, a tooltip or a dialog) is marked: a part is not the trigger that fills it. */
    const trigger = el.hasAttribute("aria-haspopup") || el.hasAttribute("aria-expanded") || (el.hasAttribute("data-state") && /^(?:button|a)$/.test(el.localName)) ? "~trigger" : "";
    return `${role ? `${el.localName}[role=${role}]` : el.localName}${trigger}`;
  };
  /* An element that says what it is: a role, or a tag that presses, takes text, lists or opens over the page. */
  const SAYS = /^(?:button|input|select|textarea|table|dialog)$/;
  const says = (el) => el.hasAttribute("role") || SAYS.test(el.localName) || (el.localName === "a" && el.hasAttribute("href"));
  /* Whether an element paints something of its own (a fill, a border, a shadow, words, a picture or a control), not only holds
     its children: a component none of whose own elements does is plumbing (a slot, a provider, a bare wrapper). */
  const PICTURE = /^(?:img|svg|canvas|video|input|textarea|select|hr)$/;
  const paints = (el) => {
    if (PICTURE.test(el.localName)) return true;
    for (const node of el.childNodes) if (node.nodeType === 3 && node.data.trim()) return true;
    const style = window.getComputedStyle(el);
    const fill = style.backgroundColor !== "rgba(0, 0, 0, 0)" && style.backgroundColor !== "transparent";
    return fill || style.backgroundImage !== "none" || parseFloat(style.borderTopWidth) > 0 || parseFloat(style.borderBottomWidth) > 0 || parseFloat(style.borderLeftWidth) > 0 || style.boxShadow !== "none";
  };
  /* A part's own words: its heading or label inside it, its accessible name, else the heading of the section or dialog it sits in. */
  const HEADING = "h1,h2,h3,h4,h5,h6,[role=heading],legend,label";
  const short = (text) => {
    const one = String(text ?? "").replace(/\s+/g, " ").trim();
    return one && one.length <= 60 ? one : null;
  };
  const labelOf = (el) => {
    const inside = el.matches?.(HEADING) ? el : el.querySelector?.(HEADING);
    const own = short(inside?.textContent) ?? short(el.getAttribute?.("aria-label"));
    if (own) return { label: own };
    const around = el.parentElement?.closest?.("section,fieldset,dialog,[role=dialog],[role=alertdialog],[role=region]");
    const near = short(around?.querySelector?.(HEADING)?.textContent) ?? short(around?.getAttribute?.("aria-label"));
    return near ? { near } : null;
  };
  const drawnBy = (owner, box, el, writer, direct) => {
    const name = builtName(owner.name);
    if (!name || !(files.has(name) || libs.has(name))) return null;
    const key = reader.idOf(owner.node);
    const had = drewAt.get(key);
    if (!had) {
      /* Its source file when the build keeps it, else the component that rendered it (its owner), named. */
      const source = reader.sourceOf(owner.node);
      const from = ambiguous.has(name) ? (source ?? (writer ? `@${builtName(writer)}` : null)) : null;
      /* How it is built where it is drawn, when the reader says (`shapeOf`, a plain page's): its tag, its parent and its box. */
      const shaped = reader.shapeOf ? reader.shapeOf(owner.node) : null;
      const shape = shaped ? { t: shaped.t, ...(shaped.u ? { u: shaped.u } : {}), ...(shaped.w.length > 0 ? { w: shaped.w.join(" ") } : {}), ...(shaped.up && toPicture(shaped.up.getBoundingClientRect()) ? { ub: toPicture(shaped.up.getBoundingClientRect()) } : {}) } : null;
      drewAt.set(key, { name, box: { ...box }, root: rootOf(el), rootEl: el, from, by: writer ? builtName(writer) : null, own: direct && paints(el), says: says(el) ? [{ what: rootOf(el), box: { ...box } }] : [], handed: reader.handed(owner.node, el), shape });
      return key;
    }
    if (had.says.length < 4 && says(el)) had.says.push({ what: rootOf(el), box: { ...box } });
    if (direct && !had.own && paints(el)) had.own = true;
    const x = Math.min(had.box.x, box.x);
    const y = Math.min(had.box.y, box.y);
    had.box = { x, y, w: Math.max(had.box.x + had.box.w, box.x + box.w) - x, h: Math.max(had.box.y + had.box.h, box.y + box.h) - y };
    return key;
  };
  for (const el of document.body?.querySelectorAll("*") ?? []) {
    const record = reader.recordOf(el);
    if (!record) continue;
    read = true;
    const rect = el.getBoundingClientRect();
    if (!visible(el, rect)) continue;
    const box = toPicture(rect);
    if (!box || !uncovered(el, rect)) continue;
    const chain = reader.owners(record);
    let inner = null;
    for (const [at, owner] of chain.entries()) {
      /* Its own element: the nearest recorded component that wrote it (a library's inner layers between them aside). */
      const key = drawnBy(owner, box, el, chain[at + 1]?.name ?? null, inner === null);
      if (key === null) continue;
      if (inner !== null && !parentOf.has(inner)) parentOf.set(inner, key);
      inner = key;
    }
    const look = lookOf(el, rect);
    /* A part with a card is found by its look: an element that looks exactly like one of the card's variants at rest, drawn by
       that part (it is among the element's creators), is that part, however deep it sits; one sharing its name but not its
       look (a heading or a dropdown built on it) is not. */
    /* A button that opens a menu or a list is that menu's trigger, read as a dropdown, not as the button it is built on. */
    const opensList = ["menu", "listbox", "true"].includes(el.getAttribute("aria-haspopup") ?? "");
    for (const set of byLook.get(look) ?? []) {
      if (opensList && names.jobs?.[set] === "button") continue;
      if (chain.some((owner) => setsOf(owner.name).includes(set))) grow(`look:${set}:${box.x},${box.y},${box.w},${box.h}`, set, box, look);
    }
    /* Any other part (a panel, a page header) is the part that drew the element itself: the nearest one among its creators,
       passing a library's components (a dialog trigger) and the controls found by their look; screen code drew it when it
       comes first. */
    for (const owner of chain) {
      const sets = setsOf(owner.name).filter((one) => !looked.has(one));
      if (sets.length > 0) {
        grow(`own:${reader.idOf(owner.node)}`, sets[0], box, null);
        break;
      }
      if (owner.name && files.has(owner.name) && setsOf(owner.name).length === 0) break;
    }
    const tag = el.localName;
    const job = jobs[tag];
    if (!job || (tag === "input" && notText.includes((el.getAttribute("type") ?? "text").toLowerCase()))) continue;
    /* A <button> that says it is another control (a tab, a switch, a menu item, an option) is that control, not a button. */
    if (tag === "button" && OTHER_ROLES.includes(el.getAttribute("role") ?? "")) continue;
    /* Drawn by hand: the component that created it is the project's own, and not a control part. A button part drawing its
       <button>, or a select, menu, tabs, toggle or tooltip part drawing its trigger, is how that part is built; a toolbar part
       or a screen drawing a <button> of its own is a copy of the button part. One a library's component created (its select's
       trigger) is that library's part at work, not a copy. */
    /* One inside no part is the page's own, drawn by the file the frame's address is drawn by (`pageFile`), when the stack names
       one (a plain page: `pageOwner` in platforms/web-plain.mjs); else it has no owner and is no copy. */
    const loose = chain.length === 0;
    if (loose ? !pageFile : !chain[0].own || setsOf(chain[0].name).some((set) => OWN_CONTROL_JOBS.includes(names.jobs?.[set] ?? ""))) continue;
    if (tallest[job] && rect.height > tallest[job] * TALLER_THAN_A_CONTROL) continue;
    const list = (copies[job] ??= []);
    if (list.length < cap) list.push({ ...box, by: loose ? pageFile : chain[0].name, look });
  }
  /* One on screen once: per part, the biggest boxes first, and a box inside one already kept (an inner layer sharing its look,
     or the same element twice) is that one. */
  const parts = {};
  const inside = (a, b) => a.x >= b.x && a.y >= b.y && a.x + a.w <= b.x + b.w && a.y + a.h <= b.y + b.h;
  for (const one of [...instances.values()].sort((a, b) => b.box.w * b.box.h - a.box.w * a.box.h)) {
    const list = (parts[one.set] ??= []);
    if (list.length < cap && !list.some((kept) => inside(one.box, kept))) list.push({ ...one.box, ...(one.look ? { look: one.look } : {}) });
  }
  for (const list of Object.values(parts)) list.sort((a, b) => a.y - b.y || a.x - b.x);
  /* Per component, its instances' boxes, the biggest first, each marked `in` the component around it when that one draws the
     same box (within 2 pixels), and the root the biggest instance draws. */
  const same = (a, b) => Math.abs(a.x - b.x) <= 2 && Math.abs(a.y - b.y) <= 2 && Math.abs(a.w - b.w) <= 2 && Math.abs(a.h - b.h) <= 2;
  const drew = {};
  const shapeOfBox = new Map();
  /* A name several files export keeps its instances apart by the file that wrote each (`writers`), so each box is credited to
     the file that file imports; one written from nowhere known stays in `boxes`. */
  for (const [key, one] of [...drewAt.entries()].sort((a, b) => b[1].box.w * b[1].box.h - a[1].box.w * a[1].box.h)) {
    /* What it is: the first element that says so and fills most of it (a select's trigger in its wrapper), else its root. */
    const main = one.says.find((said) => !said.what.endsWith("~trigger") && said.box.w * said.box.h >= 0.8 * one.box.w * one.box.h);
    const entry = (drew[one.name] ??= { boxes: [], root: main?.what ?? one.root, roles: [], by: [], own: false, ...(labelOf(one.rootEl) ?? {}) });
    for (const said of one.says) if (entry.roles.length < 4 && !entry.roles.includes(said.what)) entry.roles.push(said.what);
    if (one.by && entry.by.length < 6 && !entry.by.includes(one.by)) entry.by.push(one.by);
    entry.own ||= one.own;
    const list = one.from ? ((entry.writers ??= {})[one.from] ??= []) : entry.boxes;
    if (list.length >= cap || list.some((kept) => inside(one.box, kept))) continue;
    const parent = drewAt.get(parentOf.get(key));
    const around = parent && same(parent.box, one.box) ? parent.name : null;
    const kept = { ...one.box, ...(around ? { in: around } : {}) };
    list.push(kept);
    if (one.shape) shapeOfBox.set(kept, one.shape);
    /* What the screen handed it, one entry per different hand-over with how many instances got it and where the first sits:
       what the Design System replays each variant of a part from (system-generate.mjs). */
    if (one.handed && (Object.keys(one.handed.p).length > 0 || one.handed.c.length > 0)) {
      const handed = (entry.v ??= []);
      const sig = JSON.stringify([one.handed.p, one.handed.c, around]);
      const seen = handed.find((kept) => kept.sig === sig);
      if (seen) seen.n += 1;
      else if (handed.length < HANDED_PER_SHOT) {
        /* `l`: how its first instance looks, measured on the live element (as `elementLook`), for a variant shown as cut from a
           screen, which has no specimen to measure: its place in the part's `looks`, where each look is written once. */
        const look = lookOf(one.rootEl, one.rootEl.getBoundingClientRect());
        const looks = (entry.looks ??= []);
        const l = looks.includes(look) ? looks.indexOf(look) : looks.push(look) - 1;
        handed.push({ sig, ...(Object.keys(one.handed.p).length > 0 ? { p: one.handed.p } : {}), ...(one.handed.c.length > 0 ? { c: one.handed.c } : {}), n: 1, b: { ...one.box }, l, ...(around ? { in: around } : {}) });
      }
    }
  }
  for (const entry of Object.values(drew)) {
    for (const list of [entry.boxes, ...Object.values(entry.writers ?? {})]) list.sort((a, b) => a.y - b.y || a.x - b.x);
    for (const one of entry.v ?? []) delete one.sig;
    /* Each way its boxes are built (`shapeOf`), with the boxes built that way by their place in `boxes`. */
    const shapes = [];
    entry.boxes.forEach((kept, at) => {
      const shape = shapeOfBox.get(kept);
      if (!shape) return;
      const sig = JSON.stringify([shape.t, shape.u ?? null, shape.w ?? null]);
      const had = shapes.find((one) => one.sig === sig);
      if (had) had.i.push(at);
      else shapes.push({ sig, ...shape, i: [at] });
    });
    if (shapes.length > 0) entry.shapes = shapes.map(({ sig: _sig, ...one }) => one);
  }
  return read ? { parts, copies, drew } : null;
}

/**
 * The names the page side needs, from the component index and the Design System manifest: every component the project's own
 * files export (`files`), those plus each set's component names (`project`), and each set's names by its id (`parts`: its
 * file's exports, or its own name when the index has no entry for its file, as for a library's part).
 */
export function drawnPartNames(index, manifest) {
  const project = new Set();
  /* Each project component's files, and the library exports the project's code writes as elements (`draws`, never its own). */
  const fileOf = {};
  const written = new Set();
  for (const [file, entry] of Object.entries(index?.components ?? {})) {
    if (file.split("/").includes("node_modules")) continue;
    for (const name of entry.exports ?? []) {
      project.add(name);
      (fileOf[name] ??= []).push(file);
    }
    for (const name of entry.draws ?? []) written.add(name);
  }
  const files = [...project];
  const libs = [...written].filter((name) => !project.has(name)).sort();
  const ambiguous = Object.keys(fileOf).filter((name) => fileOf[name].length > 1).sort();
  const parts = {};
  const looks = {};
  const jobs = {};
  for (const set of manifest?.sets ?? []) {
    /* A plain app's part is its own class or tag (`part`): the page it is written in exports every class, and none of the others
       is it. */
    const exported = isStylePart(set.part) ? [set.part, ...(set.classes ?? [])] : (index?.components?.[set.source]?.exports ?? []);
    for (const name of exported.length > 0 ? exported : [set.name, set.name.replace(/\s+/g, "")]) {
      parts[name] = [...new Set([...(parts[name] ?? []), set.id])];
      /* A plain part made of other classes (a base class with no paint of its own, a bar's parent) is no class the page reads as
         a part: knowing it would make the reader take the element for it, and its variants would go unrecorded. */
      if (!isStylePart(set.part) || files.includes(name)) project.add(name);
    }
    /* The looks its card shows at rest, from every cell the capture measured: for a control only (a button, a field, a select,
       a toggle, a badge, tabs), whose look is what it is. A container's look is its contents, so it is found as the part that
       drew the element instead. */
    const seen = [...new Set((set.blocks ?? []).flatMap((block) => Object.values(block.cells ?? {}).map((cell) => cell.look).filter(Boolean)))];
    /* A plain app's part carries the job its plan found (its name is words, not a component name to read a job from); one
       photographed before the plan carried jobs is read by its group. */
    const job = set.job ?? (isStylePart(set.part) ? GROUP_JOBS[set.group] : null) ?? jobOf(set.name.replace(/\s+/g, ""));
    if (job) jobs[set.id] = job;
    if (seen.length > 0 && CONTROL_JOBS.includes(job ?? "")) looks[set.id] = seen;
  }
  return { project: [...project], files, libs, ambiguous, fileOf, parts, looks, jobs };
}

/** Which classes a plain page's reader knows as parts, as a short fingerprint of the stylesheet index's parts (`names.files`). */
export const knownOf = (names) => createHash("sha256").update(JSON.stringify([...(names?.files ?? [])].sort())).digest("hex").slice(0, 12);

/**
 * The page's `drew` as a shot keeps it: { [component]: { file, root, boxes } } for a project component written in one file;
 * `files` when several files export that name, with `writers` ([{ from, boxes }]: the project file that wrote those instances,
 * when the build kept it); `lib: true` for a library export. The page reads absolute paths; each is the project file it ends with.
 */
export function drewRecord(drew, fileOf = {}) {
  const known = [...new Set(Object.values(fileOf).flat())];
  /* A source path is the project file it ends with; an owner (`@Name`) is the one file that exports that name. */
  const projectFile = (at) =>
    String(at).startsWith("@")
      ? (fileOf[String(at).slice(1)]?.length === 1 ? fileOf[String(at).slice(1)][0] : null)
      : (known.find((file) => String(at).replace(/\\/g, "/").endsWith(`/${file}`)) ?? null);
  const out = {};
  for (const [name, drawn] of Object.entries(drew ?? {})) {
    const { boxes, root, writers, roles, by, own, label, near, v, looks, shapes } = Array.isArray(drawn) ? { boxes: drawn } : drawn;
    const files = fileOf[name] ?? [];
    /* What it draws, who renders it, whether it paints anything itself, and its words (its `label`, or the `near` heading). */
    const rooted = {
      ...(root ? { root } : {}),
      ...(roles?.length ? { roles } : {}),
      ...(by?.length ? { by } : {}),
      ...(own !== undefined ? { paints: own } : {}),
      ...(label ? { label } : near ? { near } : {}),
      ...(v?.length ? { v, ...(looks?.length ? { looks } : {}) } : {}),
      /* A plain page's: how each of its boxes is built (`shapeOf` in owners/dom.js), by their place in `boxes`. */
      ...(shapes?.length ? { shapes } : {}),
    };
    if (files.length === 1) out[name] = { file: files[0], ...rooted, boxes: [...boxes, ...Object.values(writers ?? {}).flat()] };
    else if (files.length > 1) {
      /* Instances whose writer is no project file the index knows go back with the rest. */
      const kept = [];
      const loose = [...boxes];
      /* A writer named by a name several files export (`@Pagination`) is kept by name, read against the shot's own files. */
      for (const [at, list] of Object.entries(writers ?? {})) {
        const from = projectFile(at) ?? (String(at).startsWith("@") && (fileOf[String(at).slice(1)]?.length ?? 0) > 1 ? String(at) : null);
        if (from) kept.push({ from, boxes: list });
        else loose.push(...list);
      }
      out[name] = { files: files.slice(0, 4), ...rooted, ...(kept.length > 0 ? { writers: kept } : {}), boxes: loose };
    } else out[name] = { lib: true, ...rooted, boxes: [...boxes, ...Object.values(writers ?? {}).flat()] };
  }
  return out;
}

/**
 * Measures one settled page; null when it has no owner records the stack's reader can read, or nothing to look for. `parts`
 * and `copies` only when the Design System has sets to look for (a shot without them is one the Cleanup audit knows to capture
 * again); `drew`, every component that drew what, always. `stack`: the project's web stack record (tool/stack.mjs), whose
 * `ownerReader` names the reader; none reads React records, as every page was read before the readers were split. A framework's
 * reader that finds no records (a production build keeps none) hands the page to the DOM reader (`fallbackReaderOf`).
 */
export async function drawnParts(page, names, { origin, picture, stack = null, pageFile = null }) {
  if (!names || (Object.keys(names.parts).length === 0 && (names.files ?? []).length === 0)) return null;
  const { fileOf, ...inPage } = names;
  const args = { names: inPage, origin, picture, pageFile, cap: BOXES_PER_SHOT, jobs: RAW_JOBS, notText: NOT_TEXT, ownControlJobs: OWN_CONTROL_JOBS, otherRoles: OTHER_ROLES, tallerThan: TALLER_THAN_A_CONTROL, handedPerShot: HANDED_PER_SHOT };
  /* One expression carries the measuring and the reader into the page: a function handed to the page brings no other code with it. */
  const measure = async (name) => page.evaluate(`(${measureDrawnParts})(${JSON.stringify(args)}, ${await ownerReader(name)})`).catch(() => null);
  const name = readerNameOf(stack);
  const fallback = fallbackReaderOf(name);
  const measured = (await measure(name)) ?? (fallback ? await measure(fallback) : null);
  if (!measured) return null;
  const withSystem = Object.keys(names.parts).length > 0;
  /* A plain page keeps its raw controls before any Design System exists: the Cleanup audit judges them against the plan it is
     built from (cleanup.mjs `copyCandidates`), so a first Design System needs no second capture to find them. */
  const plainPage = name === "dom";
  return {
    ...(withSystem ? { parts: measured.parts, copies: measured.copies } : plainPage ? { copies: measured.copies } : {}),
    drew: drewRecord(measured.drew, fileOf),
    /* A plain page's record says which classes its reader knew as parts (`knownOf`): one read with another stylesheet index
       misses parts the index has now, and a Design System asked for later reads it again first (snap.mjs). */
    ...(plainPage ? { known: knownOf(names) } : {}),
  };
}
