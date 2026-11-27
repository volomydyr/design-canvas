/**
 * design-canvas: the iPhone app's Design System read from its code, not from what the canvases happen to show.
 *
 *   compiledFilter(root, settings)      which Swift files the app target compiles (a file outside the target is never drawn)
 *   swiftCatalog(root, index, opts)     every reusable view, style and view modifier the app defines, `{ parts, left }`: a part
 *                                       is drawn alone when its file exports it, cut from a screen when it is private to its
 *                                       file (or UIKit), and `left` names each type that is not a part with why (a whole
 *                                       screen, a file outside the target)
 *   swiftTokens(root, opts)             the design code: colors, type, text styles, spacing, radius, sizes and motion, each a
 *                                       `static` member of a design file (`{ tokens, left }`, by group)
 *   codeSets(catalog, tokens, samples)  the Design System's sets in the shape system-generate.mjs's `setsFor` gives, built from
 *                                       the code and the project's samples (ios/samples.mjs), every token group its own sheet
 *   partsInPlace(canvasDir)             where each part sits on every captured screen (`shot.parts`, by set id), from the boxes
 *                                       the screens recorded for the wrapped parts: the Design System's Where It's Used
 *
 * A screen is a whole surface, never a part: a view named after its own file outside a components folder (`RecordsView` in
 * Views/Records/RecordsView.swift), one the canvas's routes.swift shows, or one SCREEN_NAME already names (lang/swift.mjs).
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import { codeOf } from "../lang/raw-controls.mjs";
import { flatBody, initsIn, matchClose, memberwiseOf, readSwift, splitTop, swiftFiles } from "../lang/swift.mjs";
import { partJob } from "./specimens.mjs";

/** A folder whose views are parts, whatever they are named. */
const PART_FOLDER = /(?:^|\/)(?:Components?|DesignSystem|Design|Shared|Common|UI|UIKit|Kit|Styles?|Widgets?|Elements?|Atoms|Molecules|Controls?)\//i;
/** A view named as a surface of the app when it is its file's own type. */
const SURFACE = /(?:View|Screen)$/;
/** The Design System's groups, by job: system-generate.mjs's `JOBS` words. */
const JOB_GROUPS = {
  button: "Buttons",
  "text field": "Fields",
  select: "Selects",
  toggle: "Toggles and tabs",
  tabs: "Toggles and tabs",
  "pill or badge": "Badges",
  card: "Cards",
  table: "Tables",
  dialog: "Dialogs and sheets",
  sheet: "Dialogs and sheets",
  menu: "Menus and tooltips",
  tooltip: "Menus and tooltips",
};
const OTHER = "Other";
/** The modifier kinds' own groups, after the parts that do a job. */
const MODIFIER_GROUPS = { motion: "Motion modifiers", layout: "Layout modifiers", look: "Style modifiers" };

const posix = (rel) => rel.split(path.sep).join("/");
const readText = (file) => {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return null;
  }
};
export const slugOf = (name) =>
  String(name)
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .replace(/([A-Z])([A-Z][a-z])/g, "$1-$2")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 56) || "part";
/** A Swift name in words: `OnboardingPrimaryButtonStyle` is "Onboarding Primary Button". */
export const labelOf = (name) =>
  (name.replace(/(?:View|Style|Modifier)$/, "") || name)
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z])([A-Z][a-z])/g, "$1 $2");

/* ------------------------------------------------------------------ the app target */

/** The project file the settings name, else the one project beside the root. */
function pbxprojOf(root, settings = {}) {
  const named = settings?.xcode?.project;
  const tries = [];
  if (named && /\.xcodeproj$/.test(named)) tries.push(path.join(root, named, "project.pbxproj"));
  for (const one of readdirSync(root)) if (one.endsWith(".xcodeproj")) tries.push(path.join(root, one, "project.pbxproj"));
  return tries.find((one) => existsSync(one)) ?? null;
}

/**
 * Which files the app target compiles, as a test on a project path: an older project lists each file in its Sources phase (by
 * name); a synchronized folder compiles all but its membership exceptions. Null when no project file is read (every file counts).
 */
export function compiledFilter(root, settings = {}) {
  const file = pbxprojOf(root, settings);
  const text = file ? readText(file) : null;
  if (!text) return null;
  const excepted = new Set();
  for (const m of text.matchAll(/membershipExceptions\s*=\s*\(([^)]*)\)/g)) for (const one of m[1].split(",")) if (one.trim()) excepted.add(path.basename(one.trim().replace(/^"|"$/g, "")));
  if (/PBXFileSystemSynchronizedRootGroup/.test(text)) return (rel) => !excepted.has(path.basename(rel));
  const sources = new Set([...text.matchAll(/\/\*\s*([^*]+?\.swift)\s+in\s+Sources\s*\*\//g)].map((m) => m[1].trim()));
  if (sources.size === 0) return null;
  return (rel) => sources.has(path.basename(rel)) && !excepted.has(path.basename(rel));
}

/* ------------------------------------------------------------------ the parts */

/** iOS's own screens a part can show, which the system draws in a process of its own. */
const SYSTEM_SCREENS = {
  QLPreviewController: "file preview (Quick Look)",
  SFSafariViewController: "web browser (Safari)",
  UIActivityViewController: "share sheet",
  PHPickerViewController: "photo picker",
  UIImagePickerController: "camera and photo picker",
  UIDocumentPickerViewController: "file picker",
  MFMailComposeViewController: "mail composer",
  MFMessageComposeViewController: "message composer",
};

/** The system screen a part shows, itself or through a representable of its own file it draws, or null. */
function systemScreenOf(body, read) {
  const named = (text) => Object.keys(SYSTEM_SCREENS).find((one) => new RegExp(`\\b${one}\\b`).test(text)) ?? null;
  const direct = named(body);
  if (direct) return SYSTEM_SCREENS[direct];
  for (const type of read.types) {
    if (!/Representable$/.test(type.inherits?.find((one) => /Representable$/.test(one)) ?? "")) continue;
    if (!new RegExp(`(?<![\\w.])${type.name}\\s*[({]`).test(body)) continue;
    const hit = named(read.code.slice(type.open, type.close + 1));
    if (hit) return SYSTEM_SCREENS[hit];
  }
  return null;
}

/** Why a view is a whole screen, or null: named after its own file outside a parts folder, or shown by the canvas's routes. */
export function screenWhy(name, file, { routes = "" } = {}) {
  if (routes && new RegExp(`(?<![\\w.])${name}\\s*[({]`).test(routes)) return "the canvas's routes.swift shows it as a screen";
  if (SURFACE.test(name) && path.basename(file, ".swift") === name && !PART_FOLDER.test(`${file}`)) return `it is its file's own view outside a components folder (${file}), a whole screen`;
  return null;
}

/** A modifier's kind by what its body does: motion, layout (padding, frames, stacks) or look. */
function modifierKind(name, body) {
  if (/Animation|Pulse|Slide|Fade|Transition|Appear|Bounce|Shake|Spin/.test(name)) return "motion";
  if (/\b(?:withAnimation|\.animation\s*\(|\.transition\s*\(|Animation\.|\.spring\s*\(|\.easeIn|\.easeOut|\.linear\s*\(|scaleEffect|\.opacity\s*\()/.test(body) && /\b(?:animation|withAnimation|Animation|spring|ease)/.test(body)) return "motion";
  if (!/\b(?:background|foregroundColor|foregroundStyle|font|shadow|cornerRadius|clipShape|overlay|border|tint|fill|stroke)\b/.test(body) && /\b(?:padding|frame|VStack|HStack|ZStack|Spacer|alignment)\b/.test(body)) return "layout";
  return "look";
}

/**
 * A part's group by its role, read from its name, then what its body draws, then its folder: navigation, headers, sheets,
 * carousels and paging, indicators, lists and rows, cards, media, empty and status states, forms, onboarding, layout. A part is
 * never filed under "Other": one nothing names is placed by what it draws (a button, text, a picture, a stack of other parts).
 */
export function roleGroup(name, body = "", job = null, file = "") {
  const roles = [
    [/TabBar|NavBar|NavigationBar|Toolbar|BackButton|Breadcrumb|Menu$/, "Navigation"],
    [/Sheet|Dialog|Alert|Modal|Popup|Popover|Drawer/, "Dialogs and sheets"],
    [/Hero|Header|Banner|Title|StatusBar/, "Headers"],
    [/Carousel|Pager|Paging|Pagination|Dots|Slideshow|Stories/, "Carousels and paging"],
    [/Empty|WorkInProgress|WIP|Placeholder|Error|Status|Disclaimer|Notice/, "Empty and status states"],
    [/Badge|Pill|Chip|Tag/, "Badges"],
    [/Progress|Indicator|Spinner|Loader|Loading/, "Indicators"],
    [/Row|Cell|List|Item$/, "Lists and rows"],
    [/Card|Tile/, "Cards"],
    [/Image|Photo|Logo|Avatar|Thumbnail|Video|Icon|Illustration/, "Media"],
    [/Field|Input|Search|Picker|Form|Toggle|Checkbox|Slider|Stepper/, "Forms"],
    [/Container|Layout|Stack|Grid|Flow|Section|Group|Wrapper/, "Layout"],
  ];
  if (JOB_GROUPS[job]) return JOB_GROUPS[job];
  for (const [pattern, group] of roles) if (pattern.test(name)) return group;
  if (/Onboarding/i.test(file) && /Step|Welcome|Intro/.test(name)) return "Onboarding";
  /* Named by nothing above: what it draws decides. */
  if (/(?<![\w.])(?:AsyncImage|Image)\s*\(/.test(body) && !/(?<![\w.])Text\s*\(/.test(body)) return "Media";
  if (/(?<![\w.])Button\s*[({]/.test(body)) return "Buttons";
  /* A part made of cards is a card. */
  if (/(?<![\w.])[A-Z]\w*Card\w*\s*\(/.test(body)) return "Cards";
  if (/(?<![\w.])(?:ScrollView|List|LazyVStack|ForEach)\s*[({]/.test(body)) return "Lists and rows";
  if (/(?<![\w.])Text\s*\(/.test(body) && !/(?<![\w.])(?:VStack|HStack|ZStack)\s*[({]/.test(body)) return "Text";
  if (/(?<![\w.])(?:Rectangle|Color|LinearGradient|RoundedRectangle)\b/.test(body) && !/(?<![\w.])Text\s*\(/.test(body)) return "Backgrounds";
  return "Layout";
}

/** Whether a part is pressed by a person: a style for a button, or a body with a button, a tap or a press. */
function pressable(kind, style, body) {
  if (kind === "style") return style === "buttonStyle";
  if (kind === "modifier") return false;
  return /(?<![\w.])Button\s*[({]|\.onTapGesture\b|\.onLongPressGesture\b|\bTapGesture\b|\.contextMenu\b|NavigationLink\s*[({]/.test(body);
}

/**
 * Every view, style and view modifier the app compiles, read from its Swift (see the header). `parts` carry `{ file, name, kind,
 * style, local, alone, job, group, label, pressable, uses, body, params, sites, previews }`; `alone` is false for a part the
 * specimen cannot reach by its name (private to its file, or UIKit), which is cut from a screen that draws it.
 */
export function swiftCatalog(root, index, { settings = {}, canvasDir = path.join(root, "design-canvas"), compiled = undefined } = {}) {
  const inTarget = compiled === undefined ? compiledFilter(root, settings) : compiled;
  const routes = readText(path.join(canvasDir, "project", "routes.swift")) ?? "";
  const { files } = swiftFiles(root);
  const parts = [];
  const left = [];
  const seen = new Map();
  for (const file of files) {
    const text = readText(path.join(root, file));
    if (text === null) continue;
    let read;
    try {
      read = readSwift(text);
    } catch {
      continue;
    }
    const compiledHere = !inTarget || inTarget(file);
    for (const part of read.parts) {
      if (!["view", "style", "modifier", "uikit"].includes(part.kind)) continue;
      const name = part.name;
      if (!compiledHere) {
        left.push({ file, part: name, why: `its file is not in the app target, so the app cannot draw it` });
        continue;
      }
      const screen = part.kind === "view" ? screenWhy(name, file, { routes }) : null;
      if (screen) {
        left.push({ file, part: name, why: screen, screen: true });
        continue;
      }
      const record = index?.components?.[file]?.swift?.parts?.[name] ?? null;
      const body = read.code.slice(part.open, part.close + 1);
      /* A part that shows one of iOS's own screens (a file preview, a share sheet, a picker) is drawn by the system outside the
         app, so no picture the app takes of it shows what a person sees: it is named with why, never drawn as its frame alone. */
      const system = systemScreenOf(body, read);
      if (system) {
        left.push({ file, part: name, why: `it shows iOS's own ${system}, which the system draws outside the app, so a picture the app takes of it holds only its frame` });
        continue;
      }
      if (seen.has(name) && !part.local) {
        left.push({ file, part: name, why: `a second ${name} (the first is in ${seen.get(name)}), which the app cannot compile beside it` });
        continue;
      }
      if (!part.local) seen.set(name, file);
      const job = partJob(name, record ?? part);
      const modifier = part.kind === "modifier" ? modifierKind(name, body) : null;
      parts.push({
        file,
        name,
        qualified: part.qualified,
        kind: part.kind,
        ...(part.style ? { style: part.style } : {}),
        local: part.local,
        alone: !part.local && part.kind !== "uikit",
        why: part.local ? `private to ${file}, so nothing outside the file can draw it alone` : part.kind === "uikit" ? "a UIKit view, drawn where its screen draws it" : null,
        job,
        group: modifier ? MODIFIER_GROUPS[modifier] : roleGroup(name, body, job, file),
        label: labelOf(name),
        pressable: pressable(part.kind, part.style, body),
        uses: record?.uses ?? 0,
        params: record?.params ?? part.params ?? [[]],
        props: record?.props ?? part.props ?? {},
        sites: record?.sites ?? [],
        previews: record?.previews ?? [],
        previewBodies: record?.previewBodies ?? [],
        conforms: part.conforms ?? [],
        /* A part that fills what holds it (a sheet, a list that scrolls) is drawn at the phone's size, its top first. */
        fills: JOB_GROUPS[job] === "Dialogs and sheets" || /(?<![\w.])(?:ScrollView|List|Form|NavigationStack|NavigationView)\s*[({]/.test(body),
        environment: [...new Set([...body.matchAll(/@EnvironmentObject\s+(?:(?:private|fileprivate)\s+)?var\s+\w+\s*:\s*([A-Z][\w.]*)/g)].map((m) => m[1]))],
        body,
      });
    }
  }
  parts.sort((a, b) => a.file.localeCompare(b.file) || a.name.localeCompare(b.name));
  /* The objects a part reads from its environment, its own and those of the parts it draws (four deep): its sample hands them. */
  const byName = new Map(parts.map((one) => [one.name, one]));
  for (const part of parts) {
    const seen = new Set([part.name]);
    let wave = [part];
    const needs = new Set(part.environment);
    for (let depth = 0; depth < 4 && wave.length > 0; depth += 1) {
      const next = [];
      for (const one of wave)
        for (const m of one.body.matchAll(/(?<![\w.])([A-Z]\w*)\s*[({]/g)) {
          const inner = byName.get(m[1]);
          if (!inner || seen.has(inner.name)) continue;
          seen.add(inner.name);
          for (const type of inner.environment) needs.add(type);
          next.push(inner);
        }
      wave = next;
    }
    part.environment = [...needs].sort();
  }
  /* What each part draws of the others, by name: a modifier or a style is drawn through the first part that applies it. */
  for (const part of parts) part.draws = [...new Set([...part.body.matchAll(/(?<![\w.])([A-Z]\w*)\s*[({]/g)].map((m) => m[1]).filter((one) => byName.has(one) && one !== part.name))];
  for (const part of parts) delete part.body;
  /* Each part's set id, unique: its name in words, numbered when two parts share one. */
  const ids = new Set();
  for (const part of parts) {
    let id = slugOf(part.name);
    for (let n = 2; ids.has(id); n += 1) id = `${slugOf(part.name)}-${n}`;
    ids.add(id);
    part.id = id;
  }
  return { parts, left };
}

/** The app's enums, with each case and its associated values: `{ [qualified]: [{ name, params: [{ label, type, default }] }] }`. */
export function swiftEnums(root) {
  const out = {};
  for (const file of swiftFiles(root).files) {
    const text = readText(path.join(root, file));
    if (text === null) continue;
    let read;
    try {
      read = readSwift(text);
    } catch {
      continue;
    }
    for (const type of read.types.filter((one) => one.keyword === "enum")) {
      const flat = flatBody(read.code, type.open, type.close);
      const cases = [];
      for (const m of flat.matchAll(/(?<![\w.])case\s+/g)) {
        const from = type.open + 1 + m.index + m[0].length;
        const end = read.code.indexOf("\n", from);
        let to = end === -1 ? type.close : Math.min(end, type.close);
        /* A case's associated values can run over several lines. */
        const paren = read.code.indexOf("(", from);
        if (paren !== -1 && paren < to) to = Math.max(to, (matchClose(read.code, paren) ?? to) + 1);
        for (const [s, e] of splitTop(read.code, from, to)) {
          const one = read.src.slice(s, e).trim();
          const hit = /^([A-Za-z_]\w*)\s*(\(([\s\S]*)\))?\s*(?:=\s*\S+)?$/.exec(one);
          if (!hit) continue;
          const params = hit[3]
            ? splitTop(hit[3], 0, hit[3].length).map(([a, b]) => {
                const text = hit[3].slice(a, b).trim();
                const eq = text.indexOf("=");
                const head = (eq === -1 ? text : text.slice(0, eq)).trim();
                const named = /^([A-Za-z_]\w*)\s*:\s*([\s\S]+)$/.exec(head);
                return { label: named ? named[1] : null, type: (named ? named[2] : head).trim(), default: eq === -1 ? null : text.slice(eq + 1).trim() };
              })
            : [];
          cases.push({ name: hit[1], params });
        }
      }
      if (cases.length > 0) out[type.qualified] = cases;
    }
  }
  return out;
}

/**
 * A call's whole text read from its file (`Name(...)` from the site's line to its closing bracket), since a site's own text can
 * stop short of a long call; null when it cannot be found.
 */
export function callTextAt(root, site) {
  const text = readText(path.join(root, site.file));
  if (text === null || !site.line) return null;
  const code = codeOf(text);
  const lineStart = text.split("\n").slice(0, site.line - 1).reduce((n, line) => n + line.length + 1, 0);
  const at = code.indexOf(`${site.name}(`, lineStart);
  if (at === -1 || at > lineStart + 400) return null;
  const open = at + site.name.length;
  const close = matchClose(code, open);
  return close === -1 ? null : text.slice(at, close + 1);
}

/**
 * What a caller's plain name stands for, when its file gives it one literal (`let title = "Lab results"`, a `static let` the
 * same): `(site, name) => literal | null`, for a sample written from that caller (ios/samples.mjs `fromCallers`). A name the
 * file assigns twice, or to anything but a literal, is not followed.
 */
export function callerValueReader(root) {
  const files = new Map();
  return (site, name) => {
    if (!site?.file || !/^[A-Za-z_]\w*$/.test(name)) return null;
    if (!files.has(site.file)) files.set(site.file, readText(path.join(root, site.file)));
    const text = files.get(site.file);
    if (text === null) return null;
    const found = new Set();
    for (const m of text.matchAll(new RegExp(`(?<![\\w.])(?:let|var)\\s+${name}\\s*(?::\\s*[\\w.<>?\\[\\] ]+?)?\\s*=\\s*([^\\n;]+)`, "g"))) found.add(m[1].trim());
    if (found.size !== 1) return null;
    const value = [...found][0];
    return /^"(?:[^"\\\n]|\\[^(])*"$/.test(value) || /^-?\d[\d_]*(?:\.\d[\d_]*)?$/.test(value) ? value : null;
  };
}

/**
 * The label the app hands a style's button at its first real use (`Button { <label> }.buttonStyle(...)`), as code a sample can
 * write anywhere: the whole label when it names nothing of its caller, else its first `Text` with the modifiers chained on it (the
 * text's literal, or "Continue"). Null when no use is found. The look of a button's text is set where the label is written,
 * not in the style, so a style drawn with a bare label shows text the app never shows.
 */
export function styleLabelOf(root, part, { selfContained }) {
  for (const site of (part.sites ?? []).filter((one) => one.preview === null || one.preview === undefined)) {
    const text = readText(path.join(root, site.file));
    if (text === null || !site.line) continue;
    const code = codeOf(text);
    const lineStart = text.split("\n").slice(0, site.line - 1).reduce((n, line) => n + line.length + 1, 0);
    const at = code.indexOf(".buttonStyle(", lineStart);
    if (at === -1 || at > lineStart + 400) continue;
    let close = at - 1;
    while (close >= 0 && /\s/.test(code[close])) close -= 1;
    if (code[close] !== "}") continue;
    let depth = 0;
    let open = close;
    for (; open >= 0; open -= 1) {
      if (code[open] === "}") depth += 1;
      else if (code[open] === "{") {
        depth -= 1;
        if (depth === 0) break;
      }
    }
    if (open < 0) continue;
    /* `Button("Title") { action }`: the closure is the action, and the label is the title. */
    const titled = /(?<![\w])Button\s*\(\s*("(?:[^"\\]|\\.)*")\s*\)\s*$/.exec(text.slice(Math.max(0, open - 200), open));
    if (titled) return `Text(${titled[1]})`;
    const label = text.slice(open + 1, close).trim();
    if (label && selfContained(label)) return label.replace(/\n\s*/g, " ");
    const bodyCode = code.slice(open + 1, close);
    const textAt = bodyCode.search(/(?<![\w.])Text\s*\(/);
    if (textAt === -1) continue;
    const argsOpen = bodyCode.indexOf("(", textAt);
    const argsClose = matchClose(bodyCode, argsOpen);
    if (argsClose === -1) continue;
    const arg = text.slice(open + 1 + argsOpen + 1, open + 1 + argsClose).trim();
    let end = argsClose + 1;
    for (;;) {
      const chain = /^\s*\.([A-Za-z_]\w*)\s*\(/.exec(bodyCode.slice(end));
      if (!chain) break;
      const callOpen = end + chain[0].length - 1;
      const callClose = matchClose(bodyCode, callOpen);
      if (callClose === -1) break;
      end = callClose + 1;
    }
    /* The modifiers as written, their comments taken out. */
    const chainText = text
      .slice(open + 1 + argsClose + 1, open + 1 + end)
      .split("\n")
      .map((line) => {
        const code = codeOf(line);
        let cut = -1;
        for (let at = 0; at < line.length - 1 && cut === -1; at += 1) if (line[at] === "/" && line[at + 1] === "/" && code[at] === " ") cut = at;
        return cut === -1 ? line : line.slice(0, cut);
      })
      .join(" ")
      .replace(/\s+/g, " ")
      .trim();
    if (chainText && !selfContained(chainText)) continue;
    const literal = /^"(?:[^"\\]|\\.)*"$/.test(arg) ? arg : '"Continue"';
    return `Text(${literal})${chainText}`;
  }
  return null;
}

/** A member that holds a ready-made value of its own type, the draft's first choice for it. */
const SAMPLE_MEMBER = /^(?:sample|preview|mock|example|demo|placeholder|empty)\w*$/i;

/**
 * The structs and classes the app declares that are not parts: `Map(name -> { params, sample })`, `params` the init a sample can
 * call (the memberwise one of a struct with no init of its own, else its first init), `sample` a static member holding one.
 */
export function swiftTypes(root, { compiled = null } = {}) {
  const out = new Map();
  for (const file of swiftFiles(root).files) {
    if (compiled && !compiled(file)) continue;
    const text = readText(path.join(root, file));
    if (text === null) continue;
    let read;
    try {
      read = readSwift(text);
    } catch {
      continue;
    }
    const partNames = new Set(read.parts.map((one) => one.name));
    for (const type of read.types) {
      if (!["struct", "class"].includes(type.keyword) || partNames.has(type.name) || type.access === "private") continue;
      const flat = flatBody(read.code, type.open, type.close);
      const inits = initsIn(flat, type.open + 1, read.code, read.src);
      const params = inits.length > 0 ? inits.sort((a, b) => a.length - b.length)[0] : type.keyword === "struct" ? memberwiseOf(flat, type.open + 1, read.src) : null;
      let sample = null;
      for (const m of flat.matchAll(/(?<![\w.])static\s+(?:let|var)\s+([A-Za-z_]\w*)\s*(?::\s*([A-Za-z_][\w.]*))?/g))
        if (SAMPLE_MEMBER.test(m[1]) && (!m[2] || m[2] === type.name || m[2] === "Self")) {
          sample = m[1];
          break;
        }
      const shared = /(?<![\w.])static\s+(?:let|var)\s+(shared|default|standard|current)\b/.exec(flat)?.[1] ?? null;
      const key = type.qualified;
      if (!out.has(key)) out.set(key, { params, sample, shared, file });
      if (!out.has(type.name)) out.set(type.name, { params, sample, shared, file });
    }
  }
  return out;
}

/** The enum a type names, nearest the part first (`PrimaryButton.ButtonType` for `ButtonType` inside `PrimaryButton`). */
export function enumFor(type, owner, enums) {
  const bare = String(type ?? "")
    .replace(/[?!]$/, "")
    .trim();
  if (!/^[A-Z][\w.]*$/.test(bare)) return null;
  for (let scope = owner; scope; scope = scope.includes(".") ? scope.slice(0, scope.lastIndexOf(".")) : null) if (enums[`${scope}.${bare}`]) return { qualified: `${scope}.${bare}`, cases: enums[`${scope}.${bare}`] };
  if (enums[bare]) return { qualified: bare, cases: enums[bare] };
  const tail = Object.keys(enums).filter((key) => key.endsWith(`.${bare}`));
  return tail.length === 1 ? { qualified: tail[0], cases: enums[tail[0]] } : null;
}

/* ------------------------------------------------------------------ the design code */

/** The token groups, in the order the sheets read. */
export const TOKEN_GROUPS = ["Colors", "Type", "Text styles", "Spacing", "Corner radius", "Sizes", "Motion"];
/** A token declared on a SwiftUI type is of that type (`extension Color { static let brand = ... }`). */
const OWNER_TYPES = { Color: "Color", UIColor: "UIColor", Font: "Font", UIFont: "UIFont", Animation: "Animation" };
/** A design file holds at least this many tokens: a stray constant elsewhere is not the design code. */
const MOST_STRAY = 3;

/** A token's group from its type, its name and its value; null for a constant that is none of them. */
export function tokenGroup(name, type, value) {
  const t = String(type ?? "").trim();
  const v = String(value ?? "").trim();
  if (/^(?:Color|UIColor|ShapeStyle|LinearGradient)$/.test(t) || (!t && /^(?:Color\b|UIColor\b|\.init\(red|Color\.)/.test(v))) return "Colors";
  if (/^(?:Font|UIFont)$/.test(t) || (!t && /^(?:Font\b|\.system\(|Font\.)/.test(v))) return "Type";
  if (/^Animation$/.test(t) || (!t && /^(?:Animation\b|\.spring\(|\.easeIn|\.easeOut|\.linear)/.test(v))) return "Motion";
  if (/^(?:CGFloat|Double|Float|Int|TimeInterval)$/.test(t) || (!t && /^-?\d/.test(v))) {
    if (/duration|delay|animation|speed|stiffness|damping|response|interval/i.test(name)) return "Motion";
    if (/radius|corner/i.test(name)) return "Corner radius";
    if (/spacing|padding|inset|gap|margin|leading|offset/i.test(name)) return "Spacing";
    if (/size|height|width|thickness|stroke|border|lineWidth/i.test(name)) return "Sizes";
    return null;
  }
  return null;
}

/**
 * The design code (see the header): `{ tokens: [{ id, group, name, ref, type, value, note, file, owner }], left }`. A token is a
 * `static let` or `static var` of a type that is not a part, read with its value as written and the comment beside it; a text
 * style is a View or Text extension method that takes nothing, in a file of tokens. `ref` is how Swift names it.
 */
export function swiftTokens(root, { settings = {}, compiled = undefined, partNames = new Set() } = {}) {
  const inTarget = compiled === undefined ? compiledFilter(root, settings) : compiled;
  const tokens = [];
  const left = [];
  for (const file of swiftFiles(root).files) {
    if (inTarget && !inTarget(file)) continue;
    const text = readText(path.join(root, file));
    if (text === null) continue;
    let read;
    try {
      read = readSwift(text);
    } catch {
      continue;
    }
    const found = [];
    const styles = [];
    const strays = [];
    for (const type of read.types) {
      if (!["struct", "enum", "extension"].includes(type.keyword) || type.access === "private" || partNames.has(type.name)) continue;
      const owner = type.keyword === "extension" ? type.name : type.qualified;
      const flat = flatBody(read.code, type.open, type.close);
      for (const m of flat.matchAll(/(?<![\w.])static\s+(?:let|var)\s+([A-Za-z_]\w*)\s*(?::\s*([A-Za-z_][\w.]*))?\s*(=|\{)/g)) {
        const at = type.open + 1 + m.index;
        if (/\b(?:private|fileprivate)\s+$/.test(read.code.slice(Math.max(0, at - 14), at))) continue;
        const after = at + m[0].length;
        const lineEnd = read.code.indexOf("\n", after);
        let end = lineEnd === -1 ? type.close : lineEnd;
        const open = read.code.slice(after, end).search(/[({[]/);
        if (m[3] === "{") end = matchClose(read.code, after - 1) + 1;
        else if (open !== -1) {
          const close = matchClose(read.code, after + open);
          if (close > end) end = close + 1;
        }
        const written = m[3] === "{" ? read.src.slice(after - 1, end) : read.src.slice(after, end);
        const srcLineEnd = read.src.indexOf("\n", end);
        const tail = `${written}${read.src.slice(end, srcLineEnd === -1 ? read.src.length : srcLineEnd)}`;
        /* The comment beside it says what it is for (`// #C22222 (primary)`); the value is the code without it. */
        const commentAt = codeComment(tail, read.code.slice(after - (m[3] === "{" ? 1 : 0), after - (m[3] === "{" ? 1 : 0) + tail.length));
        const note = commentAt === -1 ? null : tail.slice(commentAt).replace(/^\/\/\s*/, "").trim() || null;
        const value = (commentAt === -1 || commentAt >= written.length ? written : written.slice(0, commentAt)).replace(/\/\*[\s\S]*?\*\//g, "").replace(/\s+/g, " ").trim();
        const group = tokenGroup(m[1], m[2] ?? OWNER_TYPES[owner] ?? null, m[3] === "{" ? "" : value);
        const ref = `${owner}.${m[1]}`;
        if (!group) {
          if (!/Style$/.test(owner))
            strays.push({ alias: /^[A-Z][\w]*(?:\.[A-Za-z_]\w*)+$/.test(value) ? value : null, token_: { name: m[1], ref, type: m[2] ?? null, value, note, file, owner }, file, token: ref, why: `a constant whose type and name say no color, type, spacing, radius, size or motion (${m[2] ?? "untyped"})` });
          continue;
        }
        found.push({ group, name: m[1], ref, type: m[2] ?? null, value: m[3] === "{" ? "computed" : value, note, file, owner });
      }
      if (type.keyword === "extension" && (type.name === "Text" || type.name === "View")) {
        for (const m of flat.matchAll(/(?<![\w.])func\s+([a-z_]\w*)\s*\(\s*\)\s*->\s*some\s+View\s*\{/g)) {
          const open = type.open + 1 + m.index + m[0].length - 1;
          const close = matchClose(read.code, open);
          styles.push({ name: m[1], owner: type.name, file, body: close === -1 ? "" : read.code.slice(open, close) });
        }
      }
    }
    if (found.length + styles.length < MOST_STRAY) continue;
    tokens.push(...found);
    left.push(...strays);
    /* A text style is a type token: it sets a font or a color on text. */
    for (const one of styles) {
      if (!/\b(?:font|foregroundColor|foregroundStyle|tracking|kerning|textCase)\s*\(|\.\w+(?:Font|TextColor|Style)\s*\(\s*\)/.test(one.body)) continue;
      /* A modifier that only sets a color (`primaryTextColor()`) is a color in use, not a text style. */
      const colorOnly = /\b(?:foregroundColor|foregroundStyle)\s*\(|\.\w+TextColor\s*\(\s*\)/.test(one.body) && !/\bfont\s*\(|\.\w+(?:Font|Style)\s*\(\s*\)/.test(one.body);
      const target = /\(\s*\.?([A-Za-z_][\w.]*)\s*\)/.exec(one.body)?.[1] ?? null;
      tokens.push({ group: colorOnly ? "Colors" : "Text styles", textColor: colorOnly, name: one.name, ref: `.${one.name}()`, type: one.owner, value: colorOnly && target ? target : `${one.owner}.${one.name}()`, note: null, file: one.file, owner: one.owner });
    }
  }
  /* A constant whose value is another token is that token again (`static let spacing = DesignTokens.spacing16`). */
  const byRef = new Map(tokens.map((one) => [one.ref, one]));
  for (let at = left.length - 1; at >= 0; at -= 1) {
    const stray = left[at];
    if (!stray.alias) continue;
    const target = byRef.get(stray.alias) ?? [...byRef.values()].find((one) => stray.alias.endsWith(`.${one.name}`) && one.ref.endsWith(stray.alias));
    if (!target) continue;
    left.splice(at, 1);
    tokens.push({ ...stray.token_, group: target.group });
  }
  for (const one of left) {
    delete one.alias;
    delete one.token_;
  }
  /* What each token is: base (a value of its own), an alias (another token by name: `Color.brand = DesignTokens.red600`), or the
     same token declared again under its own name elsewhere (`extension Color { static let red600 = DesignTokens.red600 }`), which is
     one row, the second declaration noted on it (and offered to Cleanup). */
  const named = new Map();
  for (const one of tokens) named.set(one.ref, one);
  const nameIndex = new Map();
  for (const one of tokens) (nameIndex.get(one.name) ?? nameIndex.set(one.name, []).get(one.name)).push(one);
  const targetOf = (one) => {
    const value = String(one.value ?? "").replace(/^\./, "");
    if (!/^[A-Za-z_][\w.]*$/.test(value)) return null;
    const exact = named.get(value);
    if (exact && exact !== one) return exact;
    const last = value.split(".").pop();
    const candidates = (nameIndex.get(last) ?? []).filter((other) => other !== one && other.group === one.group);
    return candidates.find((other) => !targetOfShallow(other)) ?? candidates[0] ?? null;
  };
  const targetOfShallow = (one) => /^\.?[A-Za-z_][\w.]*$/.test(String(one.value ?? "")) && !/^(?:Color|Font|Animation)\.[a-z]\w*$/.test(String(one.value)) ? one.value : null;
  const duplicates = [];
  for (let at = tokens.length - 1; at >= 0; at -= 1) {
    const one = tokens[at];
    const target = targetOf(one);
    if (!target) continue;
    if (target.name === one.name && target.group === one.group && !one.textColor) {
      (target.also ??= []).push(one.ref);
      duplicates.push({ token: target.ref, again: one.ref, file: one.file, value: target.value });
      tokens.splice(at, 1);
      continue;
    }
    one.alias = target.ref;
  }
  const ids = new Set();
  for (const one of tokens) {
    let id = slugOf(`${one.owner}-${one.name}`);
    for (let n = 2; ids.has(id); n += 1) id = `${slugOf(`${one.owner}-${one.name}`)}-${n}`;
    ids.add(id);
    one.id = id;
  }
  return { tokens, left, duplicates };
}

/** Where a line's `//` comment starts in `text`, read in `code` (the same text with strings blanked), or -1. */
function codeComment(text, code) {
  const at = code.indexOf("//");
  return at === -1 ? text.indexOf("//") : at;
}

/**
 * Why the app is always light, or null: it keeps every window light (`overrideUserInterfaceStyle = .light` on the window or its
 * appearance), its Info.plist says `UIUserInterfaceStyle` Light, or its build setting does. The note a set then carries.
 */
export function alwaysLight(root, { compiled = null } = {}) {
  for (const file of swiftFiles(root).files) {
    if (compiled && !compiled(file)) continue;
    const code = codeOf(readText(path.join(root, file)) ?? "");
    if (/\bUIWindow\b[^\n]*\.overrideUserInterfaceStyle\s*=\s*\.light\b|\bwindow\??\.overrideUserInterfaceStyle\s*=\s*\.light\b/.test(code))
      return `Dark is left out: the app keeps itself light in dark mode (${file}), so every part looks as it does in light`;
  }
  const plists = [];
  const walk = (dir, depth) => {
    let entries = [];
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const one of entries) {
      if (one.isDirectory() && depth < 3 && !["node_modules", "design-canvas", "Pods", "build", ".git", ".build"].includes(one.name)) walk(path.join(dir, one.name), depth + 1);
      else if (one.isFile() && (one.name.endsWith(".plist") || one.name === "project.pbxproj")) plists.push(path.join(dir, one.name));
    }
  };
  walk(root, 0);
  for (const file of plists) {
    const text = readText(file) ?? "";
    if (/<key>UIUserInterfaceStyle<\/key>\s*<string>Light<\/string>|INFOPLIST_KEY_UIUserInterfaceStyle\s*=\s*Light/.test(text))
      return `Dark is left out: the app is always light (UIUserInterfaceStyle Light in ${path.relative(root, file)}), so every part looks as it does in light`;
  }
  return null;
}

/* ------------------------------------------------------------------ the sets */

/** The columns of a token group's sheet. */
const TOKEN_COLUMNS = { Colors: ["default", "dark"], Type: ["default", "large-text"], "Text styles": ["default", "dark", "large-text"] };

/** A token sheet's id: the group and the type that declares it. */
const tokenSetId = (group, owner) => `tokens-${slugOf(group)}-${slugOf(owner)}`;

/**
 * The Design System's sets, as system-generate.mjs's `setsFor` gives them (`{ id, name, group, source, part, exported, job,
 * screens, columns, busy, variants }`), from the code: one per part with its samples' variants (ios/samples.mjs), one per token
 * group and declaring type. A part with no sample is cut from a screen that draws it (`replay` false), when one does.
 * `kind: "tokens"` marks a sheet of design code, whose rows carry the token's `value` and `note`.
 */
export function codeSets(catalog, tokens, samples, { drawnOn = () => [], fromOf = () => null, light = null } = {}) {
  /* An app that keeps itself light shows its light look in dark mode: its parts and tokens have no Dark column. */
  const noDark = (columns) => (light ? columns.filter((one) => one !== "dark") : columns);
  const sets = [];
  const ids = new Set();
  const idFor = (base) => {
    let id = base;
    for (let n = 2; ids.has(id); n += 1) id = `${base}-${n}`;
    ids.add(id);
    return id;
  };
  for (const part of catalog.parts) {
    const id = idFor(slugOf(part.name));
    const own = samples.get(id) ?? null;
    const screens = drawnOn(part);
    const from = fromOf(part);
    const variants = own?.variants?.length
      ? own.variants.map((one) => ({ id: one.variant, label: one.label, screens, replay: true, size: null, from: one.variant === own.variants[0].variant ? from : null, props: {} }))
      : [{ id: "default", label: "Default", screens, replay: false, alone: part.why ?? own?.why ?? "it has no sample to draw it alone", size: null, from, props: {} }];
    const columns = noDark(own?.columns ?? ["default"]);
    sets.push({
      id,
      name: part.label,
      group: part.group,
      source: part.file,
      part: part.name,
      exported: part.alone ? "named" : null,
      importPath: null,
      job: part.job,
      screens: screens.length,
      columns,
      busy: columns.includes("busy") ? "busy" : null,
      variants,
      icons: {},
      kind: part.kind,
      ...(part.pressable ? { pressable: true } : {}),
      ...(part.fills ? { screen: true } : {}),
      ...(light ? { note: light } : {}),
    });
  }
  /* One sheet per kind of token and what it means: the base values first (a palette, a type scale), then the semantic tokens
     that name a use of them (an alias shows what it points at), then the colors text is set in. Never one sheet per file. */
  const meaningOf = (one) => (one.textColor ? "text" : one.alias ? "semantic" : "base");
  const MEANINGS = ["base", "semantic", "text"];
  const sheetName = (group, meaning) => (meaning === "base" ? group : meaning === "text" ? "Text colors" : `${group}: semantic`);
  const byGroup = new Map();
  for (const one of tokens) {
    const key = `${one.group}\n${meaningOf(one)}`;
    (byGroup.get(key) ?? byGroup.set(key, []).get(key)).push(one);
  }
  const ordered = [...byGroup.entries()].sort(([a], [b]) => TOKEN_GROUPS.indexOf(a.split("\n")[0]) - TOKEN_GROUPS.indexOf(b.split("\n")[0]) || MEANINGS.indexOf(a.split("\n")[1]) - MEANINGS.indexOf(b.split("\n")[1]));
  const nameOfRef = new Map(tokens.map((one) => [one.ref, one.name]));
  for (const [key, list] of ordered) {
    const [group, meaning] = key.split("\n");
    const files = [...new Set(list.map((one) => one.file))];
    sets.push({
      id: idFor(`tokens-${slugOf(sheetName(group, meaning))}`),
      name: sheetName(group, meaning),
      group,
      source: files[0],
      ...(files.length > 1 ? { sources: files } : {}),
      part: null,
      exported: "named",
      importPath: null,
      job: null,
      screens: 0,
      columns: noDark(TOKEN_COLUMNS[meaning === "text" ? "Text styles" : group] ?? ["default"]),
      busy: null,
      variants: list.map((one) => ({
        id: one.id,
        label: one.name,
        screens: [],
        replay: true,
        size: null,
        from: null,
        props: {},
        /* An alias says what it points at; a base token its value as the code writes it. */
        value: one.alias ? `= ${nameOfRef.get(one.alias) ?? one.alias}` : one.value,
        ...(one.note || one.also ? { note: [one.note, one.also ? `also declared as ${one.also.join(", ")}` : null].filter(Boolean).join("; ") } : {}),
        token: one,
      })),
      icons: {},
      kind: "tokens",
      ...(light ? { note: light } : {}),
    });
  }
  return sets;
}

/* ------------------------------------------------------------------ where each part is used */

/**
 * Where each part sits on every captured screen, written into its canvas's manifest as `shot.parts` (`{ [set id]: boxes }`, the
 * boxes in picture pixels as the screen recorded them), from the plan's sets and each screen's `drew`. Returns the frames written.
 */
export function partsInPlace(canvasDir) {
  let plan;
  try {
    plan = JSON.parse(readFileSync(path.join(canvasDir, "generated", "system-plan.json"), "utf8"));
  } catch {
    return 0;
  }
  const byPart = new Map((plan.sets ?? []).filter((set) => set.part && set.kind !== "tokens").map((set) => [`${set.source}#${set.part}`, set.id]));
  if (byPart.size === 0) return 0;
  /* A private part's record names no file (only exported names are known by file): it is found by its name when that is one. */
  const byName = new Map();
  for (const set of plan.sets ?? []) if (set.part && set.kind !== "tokens") byName.set(set.part, byName.has(set.part) ? null : set.id);
  const shotsDir = path.join(canvasDir, "shots");
  let written = 0;
  for (const slug of existsSync(shotsDir) ? readdirSync(shotsDir) : []) {
    if (slug.startsWith("_") || slug === "design-system") continue;
    const file = path.join(shotsDir, slug, "manifest.json");
    let manifest;
    try {
      manifest = JSON.parse(readFileSync(file, "utf8"));
    } catch {
      continue;
    }
    const shots = Array.isArray(manifest.shots) ? manifest.shots : Object.values(manifest.shots ?? {});
    let changed = false;
    for (const shot of shots) {
      if (!shot?.drew) continue;
      const parts = {};
      for (const [name, record] of Object.entries(shot.drew)) {
        const id = byPart.get(`${record.file}#${name}`) ?? (record.file ? null : byName.get(name));
        const boxes = record.boxes?.length ? record.boxes : (record.partial ?? []);
        if (id && boxes.length) parts[id] = boxes.map((box) => ({ x: box.x, y: box.y, w: box.w, h: box.h }));
      }
      if (JSON.stringify(parts) !== JSON.stringify(shot.parts ?? null)) {
        shot.parts = parts;
        changed = true;
        written += 1;
      }
    }
    if (changed) writeFileSync(file, `${JSON.stringify(manifest, null, 2)}\n`);
  }
  return written;
}

/** The screens that drew a part, from the captured canvases' `drew` records: `[<canvas>/<screen>]`, and its first box. */
export function drawnIndex(canvasDir) {
  const on = new Map();
  const first = new Map();
  const shotsDir = path.join(canvasDir, "shots");
  for (const slug of existsSync(shotsDir) ? readdirSync(shotsDir).sort() : []) {
    if (slug.startsWith("_") || slug === "design-system") continue;
    let manifest;
    try {
      manifest = JSON.parse(readFileSync(path.join(shotsDir, slug, "manifest.json"), "utf8"));
    } catch {
      continue;
    }
    const shots = Array.isArray(manifest.shots) ? manifest.shots : Object.values(manifest.shots ?? {});
    for (const shot of shots) {
      for (const [name, record] of Object.entries(shot?.drew ?? {})) {
        if (!record?.boxes?.length && !record?.partial?.length) continue;
        const key = record.file ? `${record.file}#${name}` : `#${name}`;
        (on.get(key) ?? on.set(key, []).get(key)).push(`${slug}/${shot.screenId}`);
        /* Only a whole box is a picture to cut. */
        if (!first.has(key) && shot.file && record.boxes?.length) first.set(key, { canvas: slug, file: shot.file, box: { ...record.boxes[0] } });
      }
    }
  }
  /* A private part's record names no file: it is found by its name. */
  const of = (map, part) => map.get(`${part.file}#${part.name}`) ?? map.get(`#${part.name}`);
  return { drawnOn: (part) => of(on, part) ?? [], fromOf: (part) => of(first, part) ?? null };
}

export { codeOf, posix };

/* ------------------------------------------------------------------ the whole run */

/** A short hash of texts. */
const hashTexts = (texts) => createHash("sha256").update(texts.join("\u0000")).digest("hex").slice(0, 16);

/**
 * What each set is made of, as a hash: a part's own file, the files of the parts it draws (four deep), the design files whose
 * tokens it names, its sample block and the canvas's runtime; a token sheet's file and its tokens. A set whose hash is the one
 * its pictures were taken at is not photographed again (system-capture-device.mjs).
 */
export function setStamps(root, { catalog, tokens, samples, index, runtime = "" }) {
  const read = new Map();
  /* A file as the team wrote it: the canvas's own local lines (a part's two wrapping lines) are no change to the part. */
  const textOf = (file) =>
    read.has(file)
      ? read.get(file)
      : read.set(file, (readText(path.join(root, file)) ?? "").split("\n").filter((line) => !line.includes("design-canvas:local")).join("\n")).get(file);
  const calls = new Map();
  for (const [file, entry] of Object.entries(index?.components ?? {}))
    for (const [name, part] of Object.entries(entry?.swift?.parts ?? {}))
      for (const site of part.sites ?? []) {
        const key = `${site.file}#${site.in ?? ""}`;
        (calls.get(key) ?? calls.set(key, new Set()).get(key)).add(file);
        void name;
      }
  const owners = new Map();
  for (const one of tokens) (owners.get(one.owner) ?? owners.set(one.owner, { files: new Set(), names: new Set() }).get(one.owner)).files.add(one.file), owners.get(one.owner).names.add(one.name);
  const stamps = new Map();
  for (const part of catalog.parts) {
    const files = new Set([part.file]);
    let wave = [part.file];
    for (let depth = 0; depth < 4 && wave.length > 0; depth += 1) {
      const next = [];
      for (const file of wave)
        for (const [key, targets] of calls) {
          if (!key.startsWith(`${file}#`)) continue;
          for (const target of targets) if (!files.has(target)) files.add(target), next.push(target);
        }
      wave = next;
    }
    const code = [...files].map(textOf).join("\n");
    for (const [owner, { files: tokenFiles, names }] of owners) {
      const named = /^(?:Color|UIColor|Font|UIFont|Animation|View|Text)$/.test(owner) ? [...names].some((name) => new RegExp(`\\.${name}\\b`).test(code)) : code.includes(`${owner}.`);
      if (named) for (const file of tokenFiles) files.add(file);
    }
    const sorted = [...files].sort();
    stamps.set(part.id, hashTexts([...sorted, ...sorted.map(textOf), samples.get(part.id)?.text ?? "", runtime]));
  }
  return stamps;
}

/**
 * The iPhone Design System from the code, for system-generate.mjs: the catalog and the tokens, the samples kept up to date in
 * project/samples.swift, every part wrapped by its two local lines so the screens record where it sits (Where It's Used), and
 * the sets with their stamps. Returns `{ sets, lines, counts }`; `lines` say what was found, written and left out.
 */
export async function iosSystem({ root, canvasDir, settings = {}, index, adapter = null, wrap = false }) {
  const { keepSamples, literalTable, SAMPLES_FILE } = await import("./samples.mjs");
  const compiled = compiledFilter(root, settings);
  const catalog = swiftCatalog(root, index, { settings, canvasDir, compiled });
  const { tokens, left: tokensLeft } = swiftTokens(root, { settings, compiled, partNames: new Set(catalog.parts.map((one) => one.name)) });
  const { selfContained } = await import("./samples.mjs");
  const ctx = {
    enums: swiftEnums(root),
    types: swiftTypes(root, { compiled }),
    literals: literalTable(index),
    callText: (site) => callTextAt(root, site),
    callerValue: callerValueReader(root),
    styleLabel: (part) => styleLabelOf(root, part, { selfContained }),
    catalog,
  };
  const kept = keepSamples({ canvasDir, catalog, ctx });
  const lines = [];
  if (kept.changed) {
    mkdirSync(path.dirname(path.join(canvasDir, SAMPLES_FILE)), { recursive: true });
    writeFileSync(path.join(canvasDir, SAMPLES_FILE), kept.text);
    lines.push(`samples: design-canvas/${SAMPLES_FILE}${kept.added.length > 0 ? `, written for ${kept.added.length} new part(s)` : ""}${kept.dropped.length > 0 ? `, dropped for ${kept.dropped.length} removed part(s) (${kept.dropped.join(", ")})` : ""}; every other block kept as it was`);
  }
  /* Every part is wrapped (two local lines), so each screen picture records where it sits: in the background run (`wrap`), since
     no part needs it to be drawn alone and wrapping costs the first run a build of every part file. */
  if (wrap && typeof adapter?.markParts === "function") {
    const done = adapter.markParts({ root, canvasDir, parts: catalog.parts.map((one) => ({ file: one.file, part: one.name, kind: one.kind })) });
    if (done.written.length > 0) lines.push(`wrapped the parts of ${done.written.length} file(s) in two local lines each, so the screens record where each part sits`);
    for (const one of done.refused) lines.push(`not placed on its screens: ${one.part} (${one.file}): ${one.why}`);
  }
  const { drawnOn, fromOf } = drawnIndex(canvasDir);
  const light = alwaysLight(root, { compiled });
  if (light) lines.push(light);
  const sets = codeSets(catalog, tokens, kept.samples, { drawnOn, fromOf, light });
  const runtime = readText(path.join(canvasDir, "ios", "DesignCanvas.swift")) ?? "";
  const stamps = setStamps(root, { catalog, tokens, samples: kept.samples, index, runtime });
  for (const set of sets) {
    if (set.kind === "tokens") set.stamp = hashTexts([...(set.sources ?? [set.source]).flatMap((file) => [file, readText(path.join(root, file)) ?? ""]), JSON.stringify(set.variants.map((one) => one.token)), runtime]);
    /* A part cut from a screen is made of that picture too: a screen photographed again moves it. */
    else set.stamp = hashTexts([stamps.get(set.id) ?? "", JSON.stringify(set.variants.filter((one) => !one.replay).map((one) => one.from ?? null))]);
    /* A sample's function, for the specimen registry; a token, for its cell. */
    const own = kept.samples.get(set.id);
    if (own) for (const variant of set.variants) variant.fn = own.variants.find((one) => one.variant === variant.id)?.fn ?? null;
  }
  const screens = catalog.left.filter((one) => one.screen).length;
  const alone = sets.filter((set) => set.kind !== "tokens" && set.variants.some((one) => one.replay)).length;
  const cut = sets.filter((set) => set.kind !== "tokens" && !set.variants.some((one) => one.replay) && set.variants.some((one) => one.from)).length;
  const counts = { found: catalog.parts.length, alone, cut, waiting: catalog.parts.length - alone - cut, tokens: tokens.length, tokenSheets: sets.filter((set) => set.kind === "tokens").length, screens, left: catalog.left.length - screens };
  lines.push(
    `from the code: ${counts.found} part(s) (${alone} drawn alone, ${cut} cut from a screen, ${counts.waiting} on no screen yet), ${tokens.length} token(s) on ${counts.tokenSheets} sheet(s); ${screens} whole screen(s) are not parts`,
  );
  for (const one of catalog.left.filter((each) => !each.screen)) lines.push(`left out: ${one.part} (${one.file}): ${one.why}`);
  for (const one of kept.left) if (!catalog.parts.find((part) => part.id === one.id)?.alone || !drawnOn(catalog.parts.find((part) => part.id === one.id)).length) lines.push(`not drawn alone: ${one.part} (${one.file}): ${one.why}`);
  if (tokensLeft.length > 0) lines.push(`${tokensLeft.length} constant(s) in the design files are not tokens (no color, type, spacing, radius, size or motion): ${tokensLeft.slice(0, 6).map((one) => one.token).join(", ")}${tokensLeft.length > 6 ? ", ..." : ""}`);
  return { sets, lines, counts, catalog, tokens };
}

/**
 * The estimate's lines for an iPhone app (system-generate.mjs --estimate): what the code holds, and the time it takes at this
 * project's measured speed per cell (`rounds/system-cells-timing.json`, written by system-capture-device.mjs), else unmeasured.
 */
export function iosEstimate({ root, canvasDir, settings = {}, index }) {
  const compiled = compiledFilter(root, settings);
  const catalog = swiftCatalog(root, index, { settings, canvasDir, compiled });
  const { tokens } = swiftTokens(root, { settings, compiled, partNames: new Set(catalog.parts.map((one) => one.name)) });
  let timing = null;
  try {
    timing = JSON.parse(readFileSync(path.join(canvasDir, "rounds", "system-cells-timing.json"), "utf8"));
  } catch {
    timing = null;
  }
  const screens = catalog.left.filter((one) => one.screen).length;
  const lines = [
    `the Design System from the code: ${catalog.parts.length} part(s) (${catalog.parts.filter((one) => one.alone).length} the app can draw alone) and ${tokens.length} token(s); ${screens} whole screen(s) are not parts. There is no scope to ask about: every part of the app is on it, the screens say where each is used`,
  ];
  if (timing?.cells > 0 && timing.ms > 0) lines.push(`  measured here: ${timing.cells} cells in ${Math.round(timing.ms / 1000)} s (${(timing.ms / timing.cells / 1000).toFixed(2)} s a cell)`);
  else lines.push("  nothing measured yet in this project: system-capture.mjs measures it");
  return lines;
}
