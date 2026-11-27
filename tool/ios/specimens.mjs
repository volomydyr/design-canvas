/**
 * design-canvas — the iPhone Design System: which parts the screens use, and the Swift file that draws each one alone.
 *
 *   swiftScreenParts(index, canvasDir, slugs) -> parts | null    the shared parts the captured screens use, read from the Swift
 *                                                index, in the shape system-generate.mjs's `sharedDrawn` gives; null for a project
 *                                                with no Swift parts (every other project keeps today's answer) or no screens
 *   swiftParts(index), partJob(name, part)       the index's Swift parts, and the job each does
 *   specimenSwift(sets, index) -> { file, text, cells, left }   `generated/ios/CanvasSpecimens.swift` for the plan's sets
 *   specimenSource(sets, ctx)                    the adapter hook (`specimenSource`): the same, with the unsure call sites read
 *                                                again by the compiler first
 *
 * Which parts. Candidates first, from the code: a captured screen's stamp names the Swift
 * files it is made of (`stamp.sources`); a part is used by that screen when one of those files calls it, or calls a part that
 * calls it, a few parts deep. A part is the shared system when two screens use it, or one does and two files call it, as on the
 * web (`SHARED_BY_SCREENS`); never a part only a preview calls. What each screen handed the part is read from its call sites
 * (literal strings, numbers, switches and enum cases), so its variants come from the enum values the screens really use. When no
 * screen names its Swift files, the files that call parts stand in for the screens (`from: "files"`). The candidates' bodies
 * are wrapped by two local lines each (ios/part-lines.mjs), so a screen photographed after that records where each one sits
 * (`drew`, its `marked` hash today's). Once the scope's screens say so, a part is on a screen only where it was drawn there:
 * one no screen drew is left out (`unseen`, with why), the screens that drew it are its screens, and each of its instances has
 * its box there, so a variant the app cannot draw alone is cut from that screen.
 *
 * Each cell's call, in order: the part's own `#Preview` or PreviewProvider call (its real props), then the commonest call site
 * whose arguments can be written as literals, its look then set to the variant's (the enum case, the switch). A binding becomes
 * `.constant(...)` of the preview's or the caller's literal start value, a closure that names the caller's code becomes `{}`, an
 * argument the caller computes is left out when the parameter has a default. A variant with no such call is never drawn with
 * made-up content: it is listed in `left`, and the capture cuts it from its screen. The columns (decision 9): Default, Disabled
 * (`.disabled(true)`, a UIKit control's `isEnabled`), Busy (the part's own busy switch set), Dark (`colorScheme` dark on the
 * system background), Large text (`.dynamicTypeSize(.accessibility2)`); Pressed is left out (system-generate.mjs says so).
 * Every cell is one element marked `canvas-cell:<set>/<variant>/<state>` (drivers/contract.mjs), which the capture finds in the
 * tree. A style or a modifier is drawn from its preview as a whole, since the button it dresses is the preview's own.
 *
 * The generated file is local, symlinked into the app like the options registry, and never committed.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { jobOf, loadIndex } from "../components.mjs";
import { MARKS } from "../drivers/contract.mjs";
import { MARKED_FILE, markedHash } from "./part-lines.mjs";
import { rawTableFor } from "../lang/raw-controls.mjs";
import { isLiteral, refineSites, swiftString, valueOf } from "../lang/swift.mjs";

/** Where the specimen registry is written, under design-canvas/. */
export const SPECIMEN_FILE = "generated/ios/CanvasSpecimens.swift";
/** Screens (or calling files) that make a part shared: system-generate.mjs's own number. */
const SHARED_BY_SCREENS = 2;
/** How many parts deep a screen's use is followed (a row that draws a badge). */
const DEPTH = 4;

/** The job a conformance says. */
const CONFORMANCE_JOBS = {
  ButtonStyle: "button",
  PrimitiveButtonStyle: "button",
  ToggleStyle: "toggle",
  TextFieldStyle: "text field",
  MenuStyle: "menu",
  UIButton: "button",
  UISwitch: "toggle",
  UITextField: "text field",
  UITextView: "text field",
  UISearchBar: "text field",
  UISegmentedControl: "tabs",
  UIDatePicker: "select",
};
/** UIKit bases that can be turned off (`isEnabled`). */
const CONTROL_BASES = new Set(["UIControl", "UIButton", "UISwitch", "UITextField", "UISlider", "UIStepper", "UISegmentedControl", "UIDatePicker", "UILabel"]);
/** A name's last word that says what kind of Swift type it is, not what it does. */
const SUFFIX = /(?:View|Style|Modifier|Cell)$/;
const RAW_JOBS = rawTableFor("ios").swift;

/** Two recorded boxes the same, to 2 pixels: a wrapper drawing exactly what it holds. */
const SAME_BOX = (a, b) => ["x", "y", "w", "h"].every((key) => Math.abs(a[key] - b[key]) <= 2);

/** Every exported Swift part in the index: `[{ file, name, part }]`, by name. */
export function swiftParts(index) {
  const out = [];
  for (const [file, entry] of Object.entries(index?.components ?? {})) for (const [name, part] of Object.entries(entry?.swift?.parts ?? {})) if (!part.local) out.push({ file, name, part });
  return out.sort((a, b) => a.name.localeCompare(b.name) || a.file.localeCompare(b.file));
}

/** A part's job: its conformance's, else its name's without View or Style (`BadgeView` is a badge), else the one control its body draws. */
export function partJob(name, part) {
  for (const one of part.conforms ?? []) if (CONFORMANCE_JOBS[one]) return CONFORMANCE_JOBS[one];
  const named = jobOf(name.replace(SUFFIX, "") || name);
  if (named) return named;
  const drawn = new Set(Object.keys(part.bodyRaw ?? {}).map((one) => RAW_JOBS[one]).filter(Boolean));
  return drawn.size === 1 ? [...drawn][0] : null;
}

/** A part's name as the Design System says it: its words, without the Swift kind word (`BadgeView` is "Badge"). */
const labelOf = (name) => (name.replace(SUFFIX, "") || name).replace(/([a-z0-9])([A-Z])/g, "$1 $2");

/** The captured screens of the chosen canvases, each with the Swift files its stamp names. */
function screensOf(canvasDir, slugs) {
  const dir = path.join(canvasDir, "shots");
  let every;
  try {
    every = readdirSync(dir, { withFileTypes: true })
      .filter((one) => one.isDirectory() && !one.name.startsWith("_") && one.name !== "design-system")
      .map((one) => one.name)
      .sort();
  } catch {
    return [];
  }
  const chosen = slugs && slugs.length > 0 ? every.filter((one) => slugs.includes(one)) : every;
  const out = [];
  for (const slug of chosen) {
    let manifest;
    try {
      manifest = JSON.parse(readFileSync(path.join(dir, slug, "manifest.json"), "utf8"));
    } catch {
      continue;
    }
    for (const shot of Array.isArray(manifest.shots) ? manifest.shots : Object.values(manifest.shots ?? {})) {
      if (!shot || typeof shot !== "object" || !shot.screenId) continue;
      const sources = shot.stamp?.sources;
      const files = new Set((Array.isArray(sources) ? sources : Object.keys(sources ?? {})).filter((one) => typeof one === "string" && one.endsWith(".swift")));
      const drew = shot.drew && typeof shot.drew === "object" ? shot.drew : null;
      out.push({ id: `${slug}/${shot.screenId}`, files, frame: shot.w > 0 && shot.h > 0 ? { w: shot.w, h: shot.h } : null, canvas: slug, file: shot.file ?? null, drew, marked: shot.marked ?? null });
    }
  }
  return out;
}

/** What one call site handed its part, as drawn-parts.mjs records a web instance: labeled literals as `p`, a leading title as `c`. */
function handedOf(site) {
  const p = {};
  let c = null;
  for (const arg of site.args) {
    const value = arg.value;
    if (arg.label === null) {
      if (c === null && value.kind === "string") c = [value.value];
      continue;
    }
    if (["string", "number", "bool", "case"].includes(value.kind)) p[arg.label] = value.value;
  }
  return c ? { p, c } : { p };
}

/**
 * The shared parts the captured screens use, from the Swift index, as system-generate.mjs's `sharedDrawn` gives them (`[{ file,
 * part, local, screens, job, label, shown, poor, use, from }]`, most used first), so `setsFor` takes them as they are. Null when
 * the index has no Swift parts or the canvases have no captured screen.
 */
export function swiftScreenParts(index, canvasDir, slugs = [], { placed = true, marked = undefined } = {}) {
  const parts = swiftParts(index);
  if (parts.length === 0) return null;
  const shots = screensOf(canvasDir, slugs);
  if (shots.length === 0) return null;
  /* The screens that say where the wrapped parts sit: photographed with today's wrapped parts (ios/part-lines.mjs). */
  const current = marked === undefined ? markedHash(canvasDir) : marked;
  const placedShots = placed && current ? shots.filter((one) => one.drew && one.marked === current) : [];
  const recorded = placedShots.length > 0;
  const boxesOn = (screen, name) => (recorded ? (placedShots.find((one) => one.id === screen.id)?.drew?.[name]?.boxes ?? []) : []);
  const keyOf = (file, name) => `${file}#${name ?? ""}`;
  const fileOfKey = (key) => key.slice(0, key.lastIndexOf("#"));
  /* Who calls whom: a caller is the top-level type a site is written in. */
  const calls = new Map();
  const partFiles = new Set(parts.map((one) => one.file));
  for (const one of parts)
    for (const site of one.part.sites ?? []) {
      const caller = keyOf(site.file, site.in);
      (calls.get(caller) ?? calls.set(caller, new Set()).get(caller)).add(keyOf(one.file, one.name));
    }
  /* With no screen naming its Swift files, each file that calls parts and declares none stands in for a screen. */
  const named = shots.some((one) => one.files.size > 0);
  const screens = named
    ? shots
    : [...new Set([...calls.keys()].map(fileOfKey))]
        .filter((file) => !partFiles.has(file))
        .sort()
        .map((file) => ({ id: file, files: new Set([file]), frame: null }));
  /* The callers each screen reaches: its files' types, then the parts they call, `DEPTH` deep. */
  const reached = new Map();
  for (const screen of screens) {
    const seen = new Set([...calls.keys()].filter((key) => screen.files.has(fileOfKey(key))));
    let wave = [...seen];
    for (let depth = 0; depth < DEPTH && wave.length > 0; depth += 1) {
      const next = [];
      for (const caller of wave) for (const target of calls.get(caller) ?? []) if (!seen.has(target)) seen.add(target), next.push(target);
      wave = next;
    }
    reached.set(screen.id, seen);
  }
  const out = [];
  const unseen = [];
  const kept = [];
  for (const { file, name, part } of parts) {
    const on = new Set();
    const handed = [];
    const callers = new Set();
    for (const site of part.sites ?? []) {
      const caller = keyOf(site.file, site.in);
      if (site.file !== file) callers.add(site.file);
      for (const screen of screens) {
        if (!reached.get(screen.id).has(caller)) continue;
        on.add(screen.id);
        handed.push({ name, ...handedOf(site), b: { x: 0, y: 0, w: 0, h: 0 }, screen: screen.id, frame: screen.frame, n: 1 });
      }
    }
    if (on.size === 0) continue;
    if (on.size < SHARED_BY_SCREENS && callers.size < SHARED_BY_SCREENS) continue;
    /* A part written in a screen's own file is that screen's piece unless other files call it too. */
    if (screens.some((screen) => screen.files.has(file)) && callers.size < SHARED_BY_SCREENS) continue;
    const use = { file, part: name, local: false, screens: on, handed, on: new Map(), pictures: new Map(), words: new Set(), roles: new Set(), by: new Set(), wrote: new Set(), sizes: [] };
    const one = { file, name, part, on, callers, use, placed: false };
    if (recorded && (part.kind === "uikit" || markedNames(canvasDir).has(`${file}#${name}`))) {
      /* Where the screens drew it: only those screens use it, each instance's box the first one drawn there. A part whose body
         took no lines keeps what the code reads, with nothing to cut. */
      const drawn = shots.filter((screen) => boxesOn(screen, name).length > 0);
      if (drawn.length === 0) {
        unseen.push({ file, part: name, why: `no captured screen draws it (${on.size} screen(s) reach it in code)` });
        continue;
      }
      on.clear();
      for (const screen of drawn) {
        const boxes = boxesOn(screen, name);
        on.add(screen.id);
        use.on.set(screen.id, boxes);
        if (screen.file) use.pictures.set(screen.id, { canvas: screen.canvas, file: screen.file, frame: screen.frame });
        use.sizes.push({ box: boxes.reduce((a, b) => (b.w * b.h > a.w * a.h ? b : a)), frame: screen.frame });
      }
      use.handed = handed.filter((each) => on.has(each.screen)).map((each) => ({ ...each, b: { ...boxesOn({ id: each.screen }, name)[0] } }));
      one.placed = true;
    }
    kept.push(one);
  }
  /* A part that draws exactly what a part it calls draws, on every screen it is on (a wrapper adding a menu or a link), is that
     part: one card, under the inner part's name, with the wrapper's screens and callers counted for it. */
  const reaches = (from, to) => {
    const seen = new Set([from]);
    let wave = [from];
    for (let depth = 0; depth < DEPTH && wave.length > 0; depth += 1) {
      const next = [];
      for (const caller of wave) for (const target of calls.get(caller) ?? []) if (!seen.has(target)) seen.add(target), next.push(target);
      wave = next;
    }
    return seen.has(to);
  };
  const sameBoxes = (a, b) =>
    a.on.size === b.on.size &&
    [...a.on].every((screen) => {
      const mine = a.use.on.get(screen) ?? [];
      const theirs = b.use.on.get(screen) ?? [];
      return mine.length === theirs.length && mine.every((box) => theirs.some((other) => SAME_BOX(box, other)));
    });
  const folded = new Set();
  for (const outer of kept) {
    if (!outer.placed) continue;
    const inner = kept
      .filter((other) => other !== outer && other.placed && !folded.has(other) && reaches(keyOf(outer.file, outer.name), keyOf(other.file, other.name)) && sameBoxes(outer, other))
      .sort((a, b) => Number(reaches(keyOf(a.file, a.name), keyOf(b.file, b.name))) - Number(reaches(keyOf(b.file, b.name), keyOf(a.file, a.name))))[0];
    if (!inner) continue;
    folded.add(outer);
    for (const file of outer.callers) inner.callers.add(file);
    inner.callers.add(outer.file);
    inner.callers.delete(inner.file);
    unseen.push({ file: outer.file, part: outer.name, why: `it draws exactly what ${inner.name} draws on every screen it is on, so it is shown as ${inner.name}` });
  }
  for (const { file, name, part, on, callers, use, placed: wasPlaced } of kept.filter((one) => !folded.has(one))) {
    /* Shared by what the screens drew, as on the web. */
    if (wasPlaced && on.size < SHARED_BY_SCREENS && callers.size < SHARED_BY_SCREENS) {
      unseen.push({ file, part: name, why: `one captured screen draws it and fewer than ${SHARED_BY_SCREENS} files call it, so it is that screen's own piece` });
      continue;
    }
    const label = labelOf(name);
    out.push({ file, part: name, local: false, screens: on.size, job: partJob(name, part), label, shown: label, poor: false, use, from: named ? "screens" : "files" });
  }
  const sorted = out.sort((a, b) => b.screens - a.screens || a.part.localeCompare(b.part));
  /* Said by system-generate.mjs: the parts the code reaches that no screen drew, each with why. */
  Object.defineProperty(sorted, "unseen", { value: unseen, enumerable: false });
  Object.defineProperty(sorted, "placed", { value: recorded, enumerable: false });
  Object.defineProperty(sorted, "placedScreens", { value: placedShots.length, enumerable: false });
  return sorted;
}

/** The parts the canvas has wrapped (`file#part`), from ios/part-lines.mjs's record. */
function markedNames(canvasDir) {
  try {
    return new Set((JSON.parse(readFileSync(path.join(canvasDir, MARKED_FILE), "utf8")).parts ?? []).map((one) => `${one.file}#${one.part}`));
  } catch {
    return new Set();
  }
}

/* ------------------------------------------------------------------ the cells */

/** A parameter's plain value from its default text (`.primary` is "primary"), for matching a look. */
function plainOf(value) {
  if (!value) return undefined;
  return ["string", "number", "bool", "case"].includes(value.kind) ? value.value : undefined;
}

/** The parameter a label names, in any of the part's inits. */
const paramFor = (record, label) => record.params.flat().find((one) => (one.label ?? null) === label) ?? null;

/** A Binding parameter's empty start value, when the type says one. */
function emptyBinding(type) {
  const inner = /^Binding<(.+)>$/.exec(String(type ?? "").trim())?.[1]?.trim();
  if (!inner) return null;
  if (inner === "String") return '""';
  if (inner === "Bool") return "false";
  if (/^(?:Int|Double|Float|CGFloat|Decimal)$/.test(inner)) return "0";
  return null;
}

/** A closure as a cell writes it: as written when it names none of its caller's code, else an empty one taking its parameters. */
const closureText = (arg) => (arg.value.literal && arg.text ? arg.text : arg.value.params > 0 ? `{ ${Array(arg.value.params).fill("_").join(", ")} in }` : "{}");

/** A site's arguments as a cell writes them, or null when one cannot be written without the caller's code. */
function writable(site, record) {
  const args = [];
  for (const arg of site.args) {
    const value = arg.value;
    if (isLiteral(value) && arg.text) args.push({ label: arg.label, text: arg.text, value });
    else if (value.kind === "state") {
      const start = value.initial ?? emptyBinding(paramFor(record, arg.label)?.type);
      if (start === null) return null;
      args.push({ label: arg.label, text: `.constant(${start})`, value });
    } else if (value.kind === "closure") args.push({ label: arg.label, text: closureText(arg), value });
    else if (arg.label !== null && paramFor(record, arg.label)?.default) continue;
    else return null;
  }
  const trailing = site.trailing.map((arg) => ({ label: arg.label, text: arg.value.kind === "closure" ? closureText(arg) : arg.text }));
  return { args, trailing };
}

/** A call written from its parts. */
function callText(name, { args, trailing }) {
  const head = args.length > 0 || trailing.length === 0 ? `${name}(${args.map((one) => (one.label ? `${one.label}: ${one.text}` : one.text)).join(", ")})` : name;
  return [head, ...trailing.map((one, at) => (at === 0 ? one.text : `${one.label}: ${one.text}`))].join(" ");
}

/** The arguments with `label` set to `text`, in the place the part's init puts it; null when no init takes it. */
function withArg(args, record, label, text) {
  const list = record.params.find((params) => params.some((one) => one.label === label) && args.every((arg) => arg.label === null || params.some((one) => one.label === arg.label)));
  if (!list) return null;
  const unlabeled = list.map((one, at) => (one.label === null ? at : -1)).filter((at) => at !== -1);
  let positional = 0;
  const kept = args.filter((arg) => arg.label !== label);
  const orders = kept.map((arg) => (arg.label === null ? (unlabeled[positional++] ?? -1) : list.findIndex((one) => one.label === arg.label)));
  const order = list.findIndex((one) => one.label === label);
  const at = orders.findIndex((one) => one > order);
  const added = { label, text, value: valueOf(text) };
  return at === -1 ? [...kept, added] : [...kept.slice(0, at), added, ...kept.slice(at)];
}

/** How a look value is written for its parameter: an enum case, a switch, a string. */
function lookText(param, value) {
  if (value === true || value === false) return String(value);
  if (/^Bool\??$/.test(param.type)) return String(value === "true");
  if (/^String\??$/.test(param.type)) return swiftString(value);
  return `.${value}`;
}

/** Does a site already have the variant's look (each look prop's value, or the parameter's default when it leaves it out)? */
function hasLook(site, record, look) {
  return Object.entries(look).every(([key, want]) => {
    const param = paramFor(record, key);
    if (!param) return true;
    const arg = site.args.find((one) => one.label === key);
    const have = arg ? plainOf(arg.value) : plainOf(param.default ? valueOf(param.default) : null);
    return String(have) === String(want);
  });
}

/**
 * The call a variant's cells start from: `{ args, trailing, from }`, the part's previews first, then its call sites by how often
 * the same call is written; one with the variant's look already when there is one, else the first with its look set. Null when
 * no preview and no call site can be written as literals.
 */
function baseCall(name, record, variant) {
  const candidates = [];
  for (const site of record.previews ?? []) {
    const read = writable(site, record);
    if (read) candidates.push({ ...read, site, from: "preview" });
  }
  const groups = new Map();
  for (const site of record.sites ?? []) {
    const read = writable(site, record);
    if (!read) continue;
    const key = callText(name, read);
    const had = groups.get(key) ?? groups.set(key, { ...read, site, from: "call site", n: 0 }).get(key);
    had.n += 1;
  }
  candidates.push(...[...groups.values()].sort((a, b) => b.n - a.n));
  if (candidates.length === 0) return null;
  const look = Object.fromEntries(Object.entries(variant.look ?? {}).filter(([key]) => paramFor(record, key)));
  const same = candidates.find((one) => hasLook(one.site, record, look));
  if (same) return same;
  let { args } = candidates[0];
  for (const [key, value] of Object.entries(look)) {
    const next = withArg(args, record, key, lookText(paramFor(record, key), value));
    if (next) args = next;
  }
  return { ...candidates[0], args };
}

const quoted = (text) => swiftString(text);

/** One cell's view as Swift, for a SwiftUI part or a UIKit one; null for a column the part cannot be drawn in. */
function cellCode(record, call, state, id) {
  const mark = `.canvasSpecimenCell(${quoted(id)})`;
  if (record.kind === "uikit") {
    const control = record.conforms.some((one) => CONTROL_BASES.has(one)) || !record.conforms.some((one) => one.startsWith("UI"));
    let host;
    if (state === "disabled") {
      if (!control) return null;
      host = `CanvasSpecimenUIKit { let view = ${call}; view.isEnabled = false; return view }`;
    } else if (state === "busy") return null;
    else host = `CanvasSpecimenUIKit { ${call} }`;
    return dressed(host, state, mark);
  }
  return dressed(state === "disabled" ? `${call}.disabled(true)` : call, state, mark);
}

/** A column's own modifiers around a drawn part. */
function dressed(view, state, mark) {
  if (state === "dark") return `${view}${mark}.padding(6).background(Color(uiColor: .systemBackground)).environment(\\.colorScheme, .dark)`;
  if (state === "large-text") return `${view}.dynamicTypeSize(.accessibility2)${mark}`;
  if (["default", "disabled", "busy"].includes(state)) return `${view}${mark}`;
  return null;
}

/**
 * The specimen registry for the plan's sets: `{ file, text, cells: [{ id, set, variant, state, call, code, from }], left: [{ set,
 * variant, why }] }`. Each set's parts are found in the index by its source file and part name; a variant the app does not draw
 * again (`replay` false) is cut from its screen and has no cell.
 */
export function specimenSwift(sets, index) {
  const cells = [];
  const left = [];
  for (const set of sets) {
    const record = index?.components?.[set.source]?.swift?.parts?.[set.part];
    if (!record) continue;
    for (const variant of set.variants) {
      if (!variant.replay) continue;
      let base = null;
      if (record.kind === "style" || record.kind === "modifier") {
        const preview = (record.previewBodies ?? []).find((one) => !/@Previewable/.test(one.body));
        if (!preview) {
          left.push({ set: set.id, variant: variant.id, why: `a ${record.kind} is drawn from its preview, and it has none` });
          continue;
        }
        base = { call: `Group {\n${preview.body}\n}`, from: "preview" };
      } else {
        const found = baseCall(set.part, record, variant);
        if (!found) {
          left.push({ set: set.id, variant: variant.id, why: "no preview and no call site with literal arguments" });
          continue;
        }
        base = { ...found, call: callText(set.part, found) };
      }
      for (const state of set.columns) {
        let call = base.call;
        if (state === "busy") {
          const args = base.args && set.busy ? withArg(base.args, record, set.busy, "true") : null;
          if (!args) {
            left.push({ set: set.id, variant: variant.id, state, why: `${set.part} takes no ${set.busy ?? "busy"} parameter` });
            continue;
          }
          call = callText(set.part, { args, trailing: base.trailing });
        }
        const id = MARKS.cell(set.id, variant.id, state);
        const code = cellCode(record, call, state, id);
        if (code === null) {
          left.push({ set: set.id, variant: variant.id, state, why: `${set.part} cannot be drawn ${state} from outside` });
          continue;
        }
        cells.push({ id, set: set.id, variant: variant.id, state, call, code, from: base.from });
      }
    }
  }
  return { file: SPECIMEN_FILE, text: fileText(cells), cells, left };
}

/** The Swift file: the cells in plan order, the mark modifier, and the UIKit host. */
function fileText(cells) {
  const rows = cells.map((one) => `        Cell(id: ${quoted(one.id)}, set: ${quoted(one.set)}) { AnyView(${one.code.replace(/\n/g, "\n            ")}) },`);
  return [
    "// design-canvas: the Design System's parts drawn alone, one cell per variant and state, written by system-generate.mjs",
    "// from generated/system-plan.json. Local to this Mac and never committed; it is written again on every Design System run,",
    "// so change a part or its preview, never this file.",
    "",
    "import SwiftUI",
    "#if canImport(UIKit)",
    "import UIKit",
    "#endif",
    "",
    "@MainActor",
    "enum CanvasSpecimens {",
    "    struct Cell: Identifiable {",
    "        /// The cell's mark, canvas-cell:<set>/<variant>/<state>, which is also its accessibility identifier.",
    "        let id: String",
    "        let set: String",
    "        let view: @MainActor () -> AnyView",
    "    }",
    "",
    "    /// The cells of the named sets, in plan order; every cell when none is named.",
    "    static func cells(in sets: [String]) -> [Cell] {",
    "        sets.isEmpty ? all : all.filter { sets.contains($0.set) }",
    "    }",
    "",
    rows.length > 0 ? "    static let all: [Cell] = [" : "    static let all: [Cell] = []",
    ...(rows.length > 0 ? [...rows, "    ]"] : []),
    "}",
    "",
    "private extension View {",
    "    /// One cell as one element of the accessibility tree, its children kept, so the capture finds its frame by its mark.",
    "    func canvasSpecimenCell(_ id: String) -> some View {",
    "        accessibilityElement(children: .contain).accessibilityIdentifier(id)",
    "    }",
    "}",
    "",
    "#if canImport(UIKit)",
    "/// A UIKit part inside the SwiftUI specimen, at its own size.",
    "private struct CanvasSpecimenUIKit<V: UIView>: UIViewRepresentable {",
    "    let make: @MainActor () -> V",
    "    init(_ make: @escaping @MainActor () -> V) { self.make = make }",
    "    func makeUIView(context: Context) -> V { make() }",
    "    func updateUIView(_ uiView: V, context: Context) {}",
    "    func sizeThatFits(_ proposal: ProposedViewSize, uiView: V, context: Context) -> CGSize? { uiView.intrinsicContentSize }",
    "}",
    "#endif",
    "",
  ].join("\n");
}

/**
 * The iPhone adapter's `specimenSource(sets, ctx)` (system-generate.mjs `generateSystem`): the index of the project (its cache
 * when nothing changed), the unsure call sites of the plan's parts read again by the compiler, then the registry. A compiler
 * that does not run leaves the pattern reader's sites.
 */
export async function specimenSource(sets, { root, canvasDir, settings, adapter } = {}) {
  const index = await loadIndex({ root, canvasDir, settings, adapter });
  const wanted = new Set(sets.map((set) => `${set.source}#${set.part}`));
  await refineSites(index, root, { only: (file, name) => wanted.has(`${file}#${name}`) }).catch(() => 0);
  const out = specimenSwift(sets, index);
  return { file: out.file, text: out.text, left: out.left };
}
