#!/usr/bin/env node
/**
 * design-canvas — the Design System tab: every shared part the captured screens draw, each as a sheet of its variants and states.
 *
 *   node <skill>/tool/system-generate.mjs            writes design-canvas/generated/system.tsx and system-plan.json, and says what it covered
 *   node <skill>/tool/system-generate.mjs --scope canvas --canvas <slug>    from that canvas's screens (the default scope)
 *   node <skill>/tool/system-generate.mjs --scope all                       from every canvas's screens
 *   node <skill>/tool/system-generate.mjs --estimate [--canvas <slug>]      both scopes' parts and times, nothing written
 *   node <skill>/tool/system-generate.mjs --later    puts the tab on hold; --now ends it
 *
 * A web app drawn on the specimen page (`specimenOf` "next-route") is built from its code instead (`codeFirstSets`, code-system.mjs):
 * every component the code defines, each drawn alone in its variants and states from samples kept in project/samples.json, inside
 * what the layout most pages share wraps them in; the screens give only where each part is used and real content
 * (`codePartsInPlace`). `--from-screens` keeps the choice below for such an app; `--first <n>` writes the first n parts only.
 *
 * Which parts (phone apps, plain apps, `--from-screens`): the ones the screens draw. Every captured shot records each component that drew what (`drew`, drawn-parts.mjs);
 * the union over the chosen canvases' shots (`drawnUses`), each component credited to the part it belongs to in its file
 * (`partOf`: DialogContent is Dialog's), keeps the shared ones (`sharedDrawn`): a components/ui part any screen draws, any other
 * part drawn on `SHARED_BY_SCREENS` screens or imported from that many files, never a page-sized one. A part no captured screen
 * draws is never chosen, so every part has usage examples, and a project whose screens record nothing yet gets no Design System
 * until they are captured. The scope (this canvas, or every canvas) is asked once and kept in design-canvas/project/system-scope.json.
 *
 * What each part shows: its variants, read from what the screens handed it (`v` on each shot, drawn-parts.mjs). Instances are
 * grouped by the props that set the part's look (`lookKeys`: its enum-like props such as tone, variant and size, its switches
 * such as iconOnly, and an icon with no words), each group named in plain words ("Secondary, small") and counted in screens, the
 * most used first (`partVariants`). A control (a button, a field, a select, a toggle, a badge) is drawn again by the app with the
 * most common real props and children of each group, in its states: Default, Hover and Focus (forced by the capture), Disabled
 * when it takes `disabled`, Busy when it takes `busy` or `loading` (`statesOf`). A part whose content is whatever its caller hands
 * it (a dialog, a sheet, a card, a menu) cannot be drawn again from props: each of its variants is the picture cut from a real
 * screen at the part's own box, Default only. So is a variant whose children are other components, whose icon has no import the
 * generator can find, or that does not render alone (the capture falls back to its picture).
 *
 * Two files: `generated/system.tsx`, the sets the specimen page draws (the controls, with their recorded props), which the project's
 * own `design-canvas/project/system.tsx` takes with one line and wins over by id; and `generated/system-plan.json`, every part with
 * its variants, their screens and the screen each picture is cut from, which `system-capture.mjs` reads.
 *
 *   import { GENERATED } from "../generated/system";
 *   SYSTEM.sets.push(...GENERATED.sets.filter((one) => !SYSTEM.sets.some((own) => own.id === one.id)));
 *
 * `takeGenerated` adds those two lines to a project's file once (`snap.mjs` does it).
 *
 * A project whose platform adapter draws its parts another way (`specimenOf`, `generateSystem`) gets other files: a phone app's
 * adapter writes its own specimen registry (`specimenSource`: Swift, Kotlin) beside the plan, with the phone's columns
 * (`deviceStatesOf`: iPhone adds Dark and Large text and leaves Pressed out, said in the plan's `note`), and its parts are
 * photographed on the device (system-capture-device.mjs); a project whose parts are cut from its screens (`specimen: "cuts"`, a
 * plain HTML app) gets the plan alone. A project with no adapter file, Next among them, writes exactly today's two files.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { leftOutByTsconfig, stackFacts } from "./closure.mjs";
import { definitionOf, jobOf, loadIndex, RAW_TAG_JOB, rootElement } from "./components.mjs";
import { routeTable, sourceOf, templateOf } from "./explore-pages.mjs";
import { isRouteFile } from "./reminders.mjs";
import { componentExports } from "./component-exports.mjs";
import { isStylePart, STYLE_PART } from "./plain-part.mjs";
import { loadSettings } from "./project-settings.mjs";
import { projectFrom } from "./project-root.mjs";
import * as codeSystem from "./code-system.mjs";
import { explorationCanvases, todaysAppShot } from "./cleanup.mjs";

/** Each job's group on the tab. Groups read in this order. */
const JOBS = {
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
/**
 * Words anywhere in a name that say its job when its last word does not (`RadioGroup`, `CommandList`, `SearchBar`). A `null`
 * keeps the part in Other.
 */
const NAME_JOBS = {
  radio: "toggle",
  command: "menu",
  label: "text field",
  form: "text field",
  slider: "text field",
  search: "text field",
  progress: null,
  skeleton: null,
  toast: null,
  avatar: null,
  carousel: null,
};
/** A library primitive's own name: `ToggleGroupPrimitive.Root` is a toggle group, `TooltipProvider` a tooltip. */
const ownName = (tag) => tag.split(".")[0].replace(/(?:Primitives?|Provider|Root)$/, "").replace(/Group$/, "");
/**
 * Where a part sits: the job its name says (`jobOf`), else the job of what it draws at its root (`rootElement`: a raw
 * `<button>`, a `Dialog`, a library primitive), else a job word in its name (`NAME_JOBS`), else Other. Returns the `JOBS` key,
 * or null for Other.
 */
export function placeOf(part, root) {
  const raw = root && /^[a-z]/.test(root);
  const job = jobOf(part) ?? (root ? (raw ? RAW_TAG_JOB[root] : jobOf(ownName(root))) : null);
  if (job) return job;
  const said = words(part).toLowerCase().split(/\s+/).reverse().find((word) => Object.hasOwn(NAME_JOBS, word));
  return said ? NAME_JOBS[said] : null;
}
/** Where a part with no job sits: last. */
export const OTHER = "Other";
/** The groups in reading order, the same list as `SYSTEM_GROUPS` in core/system.ts, which lays them out (a test holds them equal). */
export const GROUPS = [...new Set(Object.values(JOBS)), OTHER];
/** The project's component library (shadcn's components/ui): its parts are the system whatever their count. */
export const LIBRARY = /(?:^|\/)components\/ui\//;
/**
 * Folders that hold the product's shared parts by name, inside no feature's folder: `components/common/` and `src/shared/`
 * are, a feature's own `components/share-page/common/` is not. Only source roots and route groups may come before it.
 */
export const SHARED_FOLDER = /^(?:(?:src|app|lib|packages|components|\([^/]+\))\/)*(?:ui|common|shared|primitives)\//;
/** A name that says a whole surface rather than a part. */
export const SURFACE_NAME = /(?:Screen|View|Shell|Panel|Canvas|Section|Page|Client|Container|Gate|Entry)$/;

/** Files that are not parts of a design system even when shared: pictures (a folder or a file of them), providers, layouts, pages. */
const NOT_A_PART = /(?:^|\/)(?:svgs?|icons|hooks|providers?|contexts?|layouts?|pages)(?:\/|$)|(?:^|\/)(?:svgs?|icons?|logos?)\.[a-z]+$/i;
const NOT_A_PART_NAME = /(?:Provider|Context|Layout|Page|Icon|Root)$|^Svg[A-Z]/;

const slug = (text) => String(text).replace(/([a-z0-9])([A-Z])/g, "$1-$2").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "part";
const words = (name) => name.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[-_]+/g, " ").trim();

/**
 * A file the specimen page cannot import: one that runs only on the server (it reads `server-only`, `next/headers`, a server
 * action, or its part is an async server component), which would break the whole app's build, never just its cell.
 */
const SERVER_ONLY = /["']use server["']|["']server-only["']|["']next\/headers["']|\bexport\s+default\s+async\s+function\b|\bexport\s+async\s+function\s+[A-Z]/;

/**
 * How the part leaves its file: by name, or only as the default export. Null when the text does not export it at all. `file`, when
 * given, says the stack: a Vue or Svelte single-file component is its file's default export whatever its name, and an Angular part
 * is its `@Component` class, exported by name (its name read without a leading `_`, as the Angular reader names it).
 */
export function exportKind(text, part, file = null) {
  if (/\.(?:vue|svelte)$/.test(String(file ?? ""))) return "default";
  if (/\.ts$/.test(String(file ?? "")) && /@Component\s*\(/.test(String(text ?? "")) && /^[A-Za-z]\w*$/.test(part))
    return new RegExp(`\\bexport\\s+class\\s+_*${part}\\b`).test(text) ? "named" : null;
  const { named, defaultName } = componentExports(text);
  if (named.includes(part)) return "named";
  if (defaultName === part) return "default";
  return null;
}

/* ------------------------------------------------------------------ which parts: the ones the captured screens draw */

/** How many screens, or importing files, make a part shared rather than one screen's own piece. */
export const SHARED_BY_SCREENS = 2;

/**
 * The part a drawn component belongs to in its file: the shortest other export of that file its name starts with, a word
 * boundary after it (`DialogContent` is Dialog's, `SelectTrigger` Select's), else itself.
 */
export function partOf(name, exports = []) {
  const roots = exports.filter((one) => one !== name && name.startsWith(one) && /^[A-Z]/.test(name.slice(one.length))).sort((a, b) => a.length - b.length);
  return roots[0] ?? name;
}

/** The canvases with pictures, by slug: every `shots/<slug>/manifest.json` but the Design System's own and the tool's folders. */
export function canvasesWithShots(canvasDir) {
  const dir = path.join(canvasDir, "shots");
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((one) => one.isDirectory() && !one.name.startsWith("_") && one.name !== "design-system" && existsSync(path.join(dir, one.name, "manifest.json")))
    .map((one) => one.name)
    .sort();
}

/**
 * The shots of the chosen canvases: `scope` "canvas" reads the slugs in `canvases`, "all" every canvas with pictures (as does
 * "canvas" with none named). Returns `{ scope, slugs, shots: [{ canvas, screenId, file, url, drew, frame }] }`, `drew` null on a shot
 * taken before shots recorded what they draw, `frame` the first screen the picture shows (its width, and its height up to the
 * window's).
 */
export function shotsOf(canvasDir, { scope = "canvas", canvases = [] } = {}) {
  const every = canvasesWithShots(canvasDir);
  const named = canvases.filter((one) => every.includes(one));
  const slugs = scope === "all" || canvases.length === 0 ? every : named;
  const shots = [];
  for (const slug of slugs) {
    let manifest;
    try {
      manifest = JSON.parse(readFileSync(path.join(canvasDir, "shots", slug, "manifest.json"), "utf8"));
    } catch {
      continue;
    }
    const tall = manifest.viewport?.h ?? 900;
    for (const shot of Array.isArray(manifest.shots) ? manifest.shots : Object.values(manifest.shots ?? {})) {
      if (!shot || typeof shot !== "object") continue;
      const frame = shot.w > 0 && shot.h > 0 ? { w: shot.w, h: shot.wholePage ? Math.min(shot.h, tall) : shot.h } : null;
      shots.push({ canvas: slug, screenId: shot.screenId, file: shot.file ?? null, url: shot.url ?? null, drew: shot.drew ?? null, frame, words: Array.isArray(shot.words) ? shot.words : [] });
    }
  }
  return { scope: scope === "all" || canvases.length === 0 ? "all" : "canvas", slugs, shots };
}

/** Does `writer`'s text import `name` from a module that is `file` (its path's last segment, or its folder's for an index)? */
function importsNameFrom(writerText, name, file) {
  if (!writerText) return false;
  const base = path.basename(file).replace(/\.[a-z]+$/i, "");
  const tail = base === "index" ? path.basename(path.dirname(file)) : base;
  for (const m of writerText.matchAll(/import\s+(?:type\s+)?(?:\w+\s*,\s*)?\{([^}]*)\}\s*from\s*["']([^"']+)["']/g)) {
    const names = m[1].split(",").map((one) => one.trim().split(/\s+as\s+/)[0].replace(/^type\s+/, ""));
    if (names.includes(name) && m[2].replace(/\/index$/, "").replace(/\.[a-z]+$/i, "").split("/").pop() === tail) return true;
  }
  return false;
}

/**
 * Which of the files exporting a name a shot drew, by file, never by name: the ones `drawnFiles` import that very name from
 * (the file that wrote the instances, kept by a development build in `writers`; else the shot's files already known). None
 * when none does: a name match alone credits nothing.
 */
export function whichFiles(index, record, name, drawnFiles = [], readFile = () => null) {
  const candidates = (record.files ?? []).filter((file) => index.components?.[file]);
  if (candidates.length <= 1) return candidates;
  return candidates.filter((file) => drawnFiles.some((writer) => writer !== file && (index.components?.[writer]?.imports ?? []).includes(file) && importsNameFrom(readFile(writer), name, file)));
}

/**
 * The project file a component its files do not export is written in (a card or a tab bar a file keeps to itself): among the
 * files that draw it, the one that defines it and is drawn on the same shot. Null for a library's component (an icon, a link),
 * which no project file defines.
 */
function localFileOf(index, name, drawnFiles, readFile, cache) {
  if (!cache.has(name)) {
    const defining = Object.entries(index.components ?? {})
      .filter(([file, entry]) => (entry.draws ?? []).includes(name) && !(entry.exports ?? []).includes(name) && definitionOf(readFile(file), name))
      .map(([file]) => file);
    cache.set(name, defining);
  }
  const defining = cache.get(name);
  /* Only a file drawn on this shot draws its own: a library's Image is not the one file that names a helper Image. */
  const here = defining.filter((file) => drawnFiles.includes(file));
  return here.length === 1 ? here[0] : null;
}

/** The app router's folder: its files are pages and their pieces. */
const APP_FILE = /^(?:src\/)?app\//;

/**
 * Does `part`'s own code (its definition in `text`) write `inner` as an element: `<Inner`, or the name it is imported under
 * (`import { Button as BaseButton }`)? With no definition found, whether the file writes it anywhere.
 */
export function writesComponent(text, part, inner) {
  if (text === null || text === undefined) return true;
  const names = [inner];
  for (const m of String(text).matchAll(/import\s+(?:type\s+)?(?:\w+\s*,\s*)?\{([^}]*)\}/g))
    for (const one of m[1].split(",").map((piece) => piece.trim().split(/\s+as\s+/)))
      if (one[0] === inner && one[1]) names.push(one[1]);
  /* A definition the reader cannot find (a forwardRef, a memo) is read as the whole file: the box stays where it was. */
  const body = definitionOf(text, part) ?? String(text);
  return names.some((name) => new RegExp(`<${name.replace(/[.$]/g, "\\$&")}[\\s/>]`).test(body));
}

/** Two boxes the same, to 2 pixels: a wrapper drawing exactly what it wraps. */
const sameBox = (a, b) => Math.abs(a.x - b.x) <= 2 && Math.abs(a.y - b.y) <= 2 && Math.abs(a.w - b.w) <= 2 && Math.abs(a.h - b.h) <= 2;

/**
 * A component that can be a part at all, before any count: no picture, provider, layout, route file or whole surface. `routeExts`
 * are the project's extra source extensions (`stackFacts(root).sourceExts`), whose route files (a Vue view, a Svelte `+page`) are
 * pages too; with none, Next's route files only.
 */
function couldBePart(index, file, part, leftOut, routeExts = []) {
  /* A file under app/ is a page or a piece of one, never a part. A part that is a style class (a plain app's `.btn`, or a custom
     element's tag) names the stylesheet its rules are written in, and a page that holds the product's <style> is that stylesheet
     here, not a route: only a component's own file can be a page. */
  const route = !STYLE_PART.test(part) && isRouteFile(file, routeExts);
  if (!index.components?.[file] || NOT_A_PART.test(file) || NOT_A_PART_NAME.test(part) || leftOut(file) || route || APP_FILE.test(file)) return false;
  return LIBRARY.test(file) || SHARED_FOLDER.test(file) || !SURFACE_NAME.test(part);
}

/**
 * What the shots draw, by part: `{ file, part, local, screens: Set, sizes: [{ box, frame }], roots: Map }` keyed `file#part`.
 * Each drawn component is credited to the part it belongs to in its file (`partOf`: DialogContent is Dialog's), a name several
 * files export to the file it was written from (`whichFiles`), a component its file keeps to itself to that file (`local`).
 * One visible box is one part's: a box a wrapping part draws the same (a kit button around the library's button, recorded as
 * `in`, or on an older shot the same box drawn by a part whose file imports this one) is the wrapper's on that screen. A library
 * export no project file defines is counted apart (`libs`, by name).
 */
export function drawnUses(index, shots, { readFile = () => null, leftOut = () => false, kept = null, routeExts = [] } = {}) {
  /* A wrapper takes the box only when it is a part: once the parts are known (`kept`, `file#part`), only a kept one. */
  const isPart = (file, part) => (kept ? kept.has(`${file}#${part}`) : couldBePart(index, file, part, leftOut, routeExts));
  /* Each component's written parts, by its name: a host that writes two or more different parts is not plumbing. */
  const wrote = new Map();
  const uses = new Map();
  const libs = new Map();
  const locals = new Map();
  const text = new Map();
  const read = (file) => (text.has(file) ? text.get(file) : text.set(file, readFile(file)).get(file));
  /* `writesComponent`, remembered: a run asks it of the same pairs on every shot. */
  const written = new Map();
  const writes = (file, part, inner) => {
    const key = `${file}#${part}#${inner}`;
    if (!written.has(key)) written.set(key, writesComponent(read(file), part, inner));
    return written.get(key);
  };
  /* Does `outer` reach `inner` through its imports, a few files deep (a kit button, the tasks button, the library's)? */
  const reaches = (outer, inner, depth = 3) =>
    depth > 0 && (index.components[outer]?.imports ?? []).some((one) => one === inner || reaches(one, inner, depth - 1));
  /* Does `outerName` (in `outerFile`) wrap `innerName` (in `innerFile`): another file it reaches, or in the same file a component
     its own code writes (a dialog that only returns its general dialog, a line that returns the printed line)? */
  const wraps = (outerName, outerFile, innerName, innerFile) =>
    outerFile !== innerFile ? reaches(outerFile, innerFile) : outerName !== innerName && new RegExp(`<${innerName}[\\s/>]`).test(definitionOf(read(outerFile), outerName) ?? "");
  for (const shot of shots) {
    if (!shot.drew) continue;
    const screen = `${shot.canvas}/${shot.screenId}`;
    /* Each drawn name as groups of boxes with the files they are: one group for a name one file exports; one per writing file
       for a name several export (`writers`), plus its loose boxes, read against the shot's files in two passes. */
    const groups = new Map();
    for (const [name, record] of Object.entries(shot.drew)) if (record.file) groups.set(name, [{ files: [record.file], boxes: record.boxes ?? [], local: false }]);
    for (let pass = 0; pass < 2; pass += 1) {
      const drawnFiles = [...new Set([...groups.values()].flat().flatMap((one) => one.files))];
      for (const [name, record] of Object.entries(shot.drew)) {
        if (record.file || (groups.has(name) && groups.get(name).some((one) => one.files.length > 0))) continue;
        if (record.files) {
          /* A writer kept by name (`@Pagination`) is the file that name is on this shot. */
          const writerFiles = (from) => (String(from).startsWith("@") ? (groups.get(String(from).slice(1)) ?? []).flatMap((one) => one.files) : [from]);
          /* A writer that does not import the name (it clones a child it was handed) says nothing: read those like loose boxes. */
          const written = (record.writers ?? []).map(({ from, boxes }) => ({ files: whichFiles(index, record, name, writerFiles(from), read), boxes, local: false, from }));
          /* Boxes with no writer kept: the files the shot's writers of this name import it from (`by`), else the shot's files. */
          /* A writer whose instances are kept apart above (a kit button's) wrote none of the loose ones. */
          const keptApart = new Set((record.writers ?? []).flatMap(({ from }) => writerFiles(from)));
          const byFiles = [...new Set((record.by ?? []).filter((one) => one !== name).flatMap((one) => writerFiles(`@${one}`)).filter((one) => !keptApart.has(one)))];
          const others = drawnFiles.filter((one) => !keptApart.has(one));
          const looseBoxes = [...(record.boxes ?? []), ...written.filter((one) => one.files.length === 0).flatMap((one) => one.boxes)];
          const loose = looseBoxes.length > 0 ? [{ files: whichFiles(index, record, name, byFiles.length > 0 ? byFiles : others, read), boxes: looseBoxes, local: false }] : [];
          groups.set(name, [...written.filter((one) => one.files.length > 0), ...loose]);
        } else if (record.lib) {
          const file = localFileOf(index, name, drawnFiles, read, locals);
          groups.set(name, [{ files: file ? [file] : [], boxes: record.boxes ?? [], local: Boolean(file) }]);
        }
      }
    }
    const partOfName = (name, file) => partOf(name, index.components[file]?.exports ?? []);
    /* Is this box another part's on this screen: drawn the same by the part wrapping it? Recorded as `in`; on an older shot, the
       same box drawn by a part whose file reaches this one through its imports. */
    /* A pass-through: it paints nothing of its own, and its box is the box of a part it does not write in its own code (a reason
       tooltip around the control a caller hands it, a form control slotting its input, a form field around its item), whether
       it clones that child or only holds it. The box is the child's. A part whose code writes the part inside it (a kit button
       rendering the button) is that part's wrapper, and the box is its own. */
    const boxesOf = (record) => [...(record.boxes ?? []), ...(record.writers ?? []).flatMap((one) => one.boxes)];
    /* Every box of the shot by where it sits (to 4 pixels), so a box's twins are found without reading every record. */
    const near = new Map();
    const cell = (x, y) => `${Math.round(x / 4)},${Math.round(y / 4)}`;
    for (const [other, list] of groups) for (const group of list) for (const one of group.boxes) (near.get(cell(one.x, one.y)) ?? near.set(cell(one.x, one.y), []).get(cell(one.x, one.y))).push({ name: other, group, box: one });
    const twins = (box) => {
      const out = [];
      for (let dx = -1; dx <= 1; dx += 1) for (let dy = -1; dy <= 1; dy += 1) for (const one of near.get(`${Math.round(box.x / 4) + dx},${Math.round(box.y / 4) + dy}`) ?? []) if (sameBox(one.box, box)) out.push(one);
      return out;
    };
    /* Does `outer`'s own code write `inner` (so `outer` is around it)? */
    const wrapsName = (outer, inner) => {
      const file = fileOfDrawn(outer);
      return Boolean(file && writes(file, outer, inner));
    };
    const fileOfDrawn = (name) => (groups.get(name) ?? []).find((one) => one.files.length > 0)?.files[0] ?? null;
    const handedThrough = (name, box) => {
      if (shot.drew[name]?.paints !== false) return false;
      const file = fileOfDrawn(name);
      /* Never toward the part around it: one `name` is marked inside, one that wrote it, or one whose code writes it. */
      const writtenBy = shot.drew[name]?.by ?? [];
      /* Not a layer built inside it: a library's inner layer marked inside it is how it is built; a project component marked
         inside it that its code does not write is the child it was handed and cloned. A library part over another library part
         (a menu's trigger over the button it opens from, or the library's own layers, which share the library's names) is no
         pass-through. */
      const same = twins(box);
      /* Built inside it, through the layers drawing the same box (a line that returns its line-when-on, which returns the line). */
      const inOf = new Map(same.map((one) => [one.name, one.box.in]));
      const inside = (other) => {
        for (let at = inOf.get(other), depth = 0; at && depth < 6; at = inOf.get(at), depth += 1) if (at === name) return true;
        return false;
      };
      return same.some(
        ({ name: other, group, box: twin }) =>
          (twin.in !== name || (groups.get(other) ?? []).some((one) => one.files.length > 0)) &&
          (twin.in === name || !inside(other)) &&
          !(LIBRARY.test(file ?? "") && group.files.some((one) => LIBRARY.test(one))) &&
          other !== name && box.in !== other && !writtenBy.includes(other) && !wrapsName(other, name) && !(file && writes(file, name, other)),
      );
    };
    /* Two different files of the component library never wrap each other: the library's own layers share its export names
       (the dialog library's portal is named like the components/ui DialogPortal), so a name match there says nothing. */
    const libraryPair = (outer, inner) => outer !== inner && LIBRARY.test(outer) && LIBRARY.test(inner);
    const wrapped = (name, file, box, own) => {
      /* Inside an instance of its own name (the library Button inside the tasks Button): that instance's box, already counted
         where it was written, or wherever its own wrapper (a kit button) puts it. */
      if (box.in === name && (groups.get(name) ?? []).some((group) => group !== own && group.boxes.some((one) => one.in !== name && sameBox(one, box)))) return true;
      /* The page keeps one of two identical boxes: when that is the inner one, the instance around it is of the same name, in
         the file that imports this one (the tasks Button around the library's), and that instance may sit in a wrapper of
         its own (a kit button): the box is the wrapper's, else that file's. */
      if (box.in === name) {
        if (sameBoxWrapper(box, file, own, name)) return true;
        const around = (groups.get(name) ?? []).flatMap((group) => group.files).find((one) => one !== file && (index.components[one]?.imports ?? []).includes(file));
        if (around) return true;
        return false;
      }
      /* Inside a layer that is no part itself (a line-when-on, inside the line that is a part): the first part up the chain of
         layers drawing this same box takes it. */
      if (box.in && kept) {
        const inOf = new Map(twins(box).map((one) => [one.name, one.box.in]));
        for (let at = box.in, depth = 0; at && depth < 6; at = inOf.get(at), depth += 1) {
          const outer = groups.get(at)?.find((one) => one.files.length > 0)?.files[0];
          /* Never the part it belongs to (a dialog's portal and content are the dialog), and never a loop back to itself. */
          if (at === name) break;
          if (outer && (outer !== file || partOfName(at, outer) !== partOfName(name, file)) && !libraryPair(outer, file) && isPart(outer, partOfName(at, outer))) return true;
        }
      }
      if (box.in) {
        const outer = groups.get(box.in)?.find((one) => one.files.length > 0)?.files[0];
        /* Right inside another library file's part and written by no project component, it is that library's own inner layer
           named like this one (the dialog library's content inside the alert dialog): no box of its own. A button a screen
           hands a menu's trigger is the screen's, and stays. */
        const projectWritten = (shot.drew[name]?.by ?? []).some((writer) => !LIBRARY.test(fileOfDrawn(writer) ?? "components/ui/"));
        if (outer && libraryPair(outer, file) && !projectWritten) return true;
        /* Only a wrapper whose own code writes this part: one that merely clones the child it was handed (a reason tooltip) is
           a pass-through, and the box stays the child's. */
        const writesIt = !outer || read(outer) === null || box.in === name || writes(outer, box.in, name);
        return Boolean(outer && (outer !== file || box.in !== name) && writesIt && !libraryPair(outer, file) && isPart(outer, partOfName(box.in, outer)));
      }
      return sameBoxWrapper(box, file, own, name);
    };
    /* A part whose file reaches this one draws the same box: the box is that wrapper's. */
    function sameBoxWrapper(box, file, own, name) {
      return twins(box).some(({ name: other, group }) => group !== own && group.files.some((outer) => !libraryPair(outer, file) && wraps(other, outer, name, file) && isPart(outer, partOfName(other, outer))));
    }
    for (const [name, record] of Object.entries(shot.drew)) {
      const list = groups.get(name) ?? [];
      if (!list.some((one) => one.files.length > 0)) {
        if (record.lib) (libs.get(name) ?? libs.set(name, new Set()).get(name)).add(screen);
        continue;
      }
      for (const group of list) {
        const { files, boxes: all, local } = group;
        for (const file of files) {
          const boxes = all.filter((box) => !wrapped(name, file, box, group) && !handedThrough(name, box));
          if (boxes.length === 0) continue;
          const part = local ? name : partOfName(name, file);
          const key = `${file}#${part}`;
          const use =
            uses.get(key) ??
            uses.set(key, { file, part, local, screens: new Set(), sizes: [], roots: new Map(), on: new Map(), words: new Set(), roles: new Set(), by: new Set(), paints: null, labels: new Map(), nears: new Map(), routes: new Set(), wrote: new Set(), handed: [], pictures: new Map() }).get(key);
          /* What the screen handed each instance whose box stayed this part's (`v`), and the picture each screen's boxes sit on. */
          /* `l` is a place in the part's `looks` (drawn-parts.mjs), read here as the look itself. */
          for (const one of record.v ?? []) if (one.b && boxes.some((kept) => sameBox(kept, one.b))) use.handed.push({ ...one, l: record.looks?.[one.l], name, screen, canvas: shot.canvas, shot: shot.file, frame: shot.frame });
          if (shot.file && !use.pictures.has(screen)) use.pictures.set(screen, { canvas: shot.canvas, file: shot.file, frame: shot.frame });
          for (const role of record.roles ?? []) use.roles.add(role);
          for (const writer of record.by ?? []) (wrote.get(writer) ?? wrote.set(writer, new Set()).get(writer)).add(key);
          if (shot.url) use.routes.add(templateOf(String(shot.url).split("?")[0]));
          /* A wrapper drawing the same box as a part inside it paints through that part: it is the part there, not plumbing. */
          /* Only one whose own code writes that part: a slot passing its child through (asChild), or a field rendering what its
             caller hands it, is plumbing still. */
          for (const [other, list] of groups)
            if (other !== name && list.some((one) => one.files.length > 0) && writes(file, name, other) && list.some((one) => one.boxes.some((b) => b.in === name))) use.wraps = true;
          for (const writer of record.by ?? []) use.by.add(writer);
          if (record.paints !== undefined) use.paints = Boolean(use.paints) || record.paints;
          if (record.label) use.labels.set(record.label, (use.labels.get(record.label) ?? 0) + 1);
          if (record.near) use.nears.set(record.near, (use.nears.get(record.near) ?? 0) + 1);
          if (!use.screens.has(screen)) {
            use.screens.add(screen);
            use.sizes.push({ box: boxes.reduce((a, b) => (b.w * b.h > a.w * a.h ? b : a)), frame: shot.frame });
            for (const one of shot.words ?? []) use.words.add(one);
            /* A plain app's part: the parts around it on this screen, nearest first, each with its own words. Two parts that would
               share a name are told apart by where they are drawn (`nameTwins`). */
            if (isStylePart(name)) {
              const ups = [];
              for (let at = record, depth = 0; at?.by?.length > 0 && depth < 6; depth += 1) {
                const outer = shot.drew[at.by[0]];
                ups.push({ part: at.by[0], ...(outer?.label ? { label: outer.label } : {}) });
                at = outer;
              }
              const key = JSON.stringify(ups);
              use.ups = use.ups ?? new Map();
              use.ups.set(key, (use.ups.get(key) ?? 0) + 1);
            }
          }
          use.on.set(screen, [...(use.on.get(screen) ?? []), ...boxes]);
          if (record.root) use.roots.set(record.root, (use.roots.get(record.root) ?? 0) + 1);
          /* A plain app's part, screen by screen: each box with how it is built (`shapes`, owners/dom.js), and what the record
             says on that screen, so a class drawn two ways can be split, and the screens of each way told apart (`reshapePlain`). */
          if (isStylePart(name)) {
            const shapeOf = new Map();
            for (const shape of record.shapes ?? []) for (const at of shape.i ?? []) if (record.boxes?.[at]) shapeOf.set(record.boxes[at], shape);
            use.forms = use.forms ?? [];
            for (const box of boxes) use.forms.push({ screen, box, shape: shapeOf.get(box) ?? null });
            use.said = use.said ?? new Map();
            const inner = Object.values(shot.drew).filter((other) => other.label && (other.by ?? [])[0] === name).map((other) => other.label);
            use.said.set(screen, { label: record.label ?? null, near: record.near ?? null, by: record.by ?? [], roles: record.roles ?? [], root: record.root ?? null, inner });
          }
        }
      }
    }
  }
  for (const use of uses.values()) for (const one of wrote.get(use.part) ?? []) if (one !== `${use.file}#${use.part}`) use.wrote.add(one);
  return { uses, libs };
}

/* ------------------------------------------------------------------ a plain app's parts, by how they are built */

/** Roles that make an element another control than its tag: a button that is a switch is a switch. */
const CONTROL_ROLES = new Set(["switch", "checkbox", "radio", "tab", "slider", "combobox", "menuitem", "option"]);
/** The biggest of some boxes. */
const biggest = (boxes) => boxes.reduce((a, b) => (b.w * b.h > a.w * a.h ? b : a));
/** Several plain uses read as one, before `subUse` keeps the boxes of the whole: their screens, frames, words and pictures. */
const joined = (members) => ({
  ...members[0],
  said: new Map(members.flatMap((use) => [...use.said])),
  screens: new Set(members.flatMap((use) => [...use.screens])),
  frameOn: new Map(members.flatMap((use) => [...use.screens].map((screen, at) => [screen, use.sizes[at]?.frame]))),
  pictures: new Map(members.flatMap((use) => [...use.pictures])),
  words: new Set(members.flatMap((use) => [...use.words])),
});
/** The middle of some numbers. */
const median = (values) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;

/**
 * A plain use made of some of a use's boxes (`forms`), with what its own screens said: its screens, sizes, words, labels,
 * headings, writers, roles, roots and what was handed to the boxes it keeps. `extra` overrides any field.
 */
function subUse(use, forms, extra = {}) {
  const on = new Map();
  for (const one of forms) on.set(one.screen, [...(on.get(one.screen) ?? []), one.box]);
  const frameOf = use.frameOn ?? new Map([...use.screens].map((screen, at) => [screen, use.sizes[at]?.frame]));
  const counted = (pick) => {
    const out = new Map();
    for (const screen of on.keys()) {
      const said = use.said?.get(screen);
      for (const value of [pick(said)].flat().filter(Boolean)) out.set(value, (out.get(value) ?? 0) + 1);
    }
    return out;
  };
  const said = new Map([...on.keys()].map((screen) => [screen, use.said?.get(screen)]).filter(([, one]) => one));
  /* Its roots as its own boxes are built (tag and role, one per box), where they say; else as the records say. */
  const built = new Map();
  for (const one of forms) {
    if (!one.shape?.t) continue;
    /* A box recorded with its tag alone (before roles were recorded) takes the record's root when that root is its tag's. */
    const recorded = use.said?.get(one.screen)?.root;
    const root = !one.shape.t.includes("[") && recorded && recorded.split(/[[~]/)[0] === one.shape.t ? recorded.replace(/~trigger$/, "") : one.shape.t;
    built.set(root, (built.get(root) ?? 0) + 1);
  }
  const roots = built.size > 0 ? built : counted((one) => one?.root);
  const tag = forms.find((one) => one.shape?.t)?.shape.t;
  return {
    ...use,
    screens: new Set(on.keys()),
    sizes: [...on].map(([screen, boxes]) => ({ box: biggest(boxes), frame: frameOf.get(screen) })),
    on,
    forms,
    said,
    labels: counted((one) => one?.label),
    nears: counted((one) => one?.near),
    by: new Set([...said.values()].flatMap((one) => one.by)),
    roles: new Set([...said.values()].flatMap((one) => one.roles)),
    /* Its own tag's root where the record's root is another way of building it. */
    roots: tag && ![...roots.keys()].some((root) => root.split(/[[~]/)[0] === tag) ? new Map([[tag, on.size]]) : roots,
    handed: (use.handed ?? []).filter((one) => (on.get(one.screen) ?? []).some((box) => sameBox(box, one.b))),
    pictures: new Map([...(use.pictures ?? new Map())].filter(([screen]) => on.has(screen))),
    ...extra,
  };
}

/**
 * A plain app's parts as a designer counts them, from how each box is built (`shapes`, recorded by owners/dom.js):
 *   - one class built two ways (another tag, or another parent at another size) is two parts, each with its own boxes;
 *   - classes that are the variants of one base class written beside them (`story s-goal`, `story s-sum`: the base has no
 *     paint of its own, so the page reads each variant as the part) are one part, the base, with a variant for each;
 *   - marks that are the segments of one bar (side by side in one row filling the same parent, which is no part itself) are
 *     not parts: the bar is, and its boxes are the parent's.
 * Any other use, and every use of a project with no plain parts, is returned as it was.
 */
export function reshapePlain(uses) {
  const plain = [...uses.values()].filter((use) => isStylePart(use.part) && (use.forms ?? []).some((one) => one.shape));
  if (plain.length === 0) return uses;
  const out = new Map([...uses].filter(([, use]) => !plain.includes(use)));

  /* One class built two ways: by another element (a bar's <i> and a ring's <circle>). The same element in two places, or at two
     sizes, is one part: a control stretches to its row, and a row grows with what it holds. */
  let parts = [];
  for (const use of plain) {
    const ways = new Map();
    /* By the element's tag, and by a role that makes it another control (a row that is a switch): a role that only says it
       presses (a row that opens a picker) leaves it the same part. */
    const tagOf = (one) => {
      const [tag, role] = String(one.shape?.t ?? "").replace(/\]$/, "").split("[role=");
      return CONTROL_ROLES.has(role) ? `${tag}[role=${role}]` : tag;
    };
    for (const one of use.forms) ways.set(tagOf(one), [...(ways.get(tagOf(one)) ?? []), one]);
    const loose = ways.get("") ?? [];
    ways.delete("");
    const sorted = [...ways.values()].sort((a, b) => b.length - a.length);
    if (sorted.length === 0) {
      parts.push(use);
      continue;
    }
    sorted[0].push(...loose);
    if (sorted.length === 1) parts.push(subUse(use, sorted[0]));
    else sorted.forEach((forms, at) => parts.push(subUse(use, forms, { form: at === 0 ? null : tagOf(forms[0]) })));
  }

  /* The variants of one base class: a class written beside every box of two parts or more, built with one tag, that is no part. */
  const classes = new Set(parts.map((use) => use.part));
  const baseOf = (use) => {
    const counts = new Map();
    for (const one of use.forms) for (const word of String(one.shape?.w ?? "").split(" ").filter(Boolean)) counts.set(word, (counts.get(word) ?? 0) + 1);
    const tag = use.forms.find((one) => one.shape)?.shape.t ?? "";
    const [word, n] = [...counts].sort((a, b) => b[1] - a[1])[0] ?? [];
    return word && n >= 0.8 * use.forms.length && !classes.has(`.${word}`) ? `${tag}|${word}` : null;
  };
  const bases = new Map();
  for (const use of parts) {
    const key = baseOf(use);
    if (key) bases.set(key, [...(bases.get(key) ?? []), use]);
  }
  for (const [key, members] of bases) {
    if (members.length < 2 || new Set(members.map((use) => use.file)).size > 1) continue;
    const part = `.${key.split("|")[1]}`;
    const forms = members.flatMap((use) => use.forms);
    const merged = subUse(joined(members), forms, {
      part,
      form: null,
      /* Each member's instances, handed its class as a switch: one variant per member (`partVariants`), named by its words. */
      handed: members.flatMap((use) => use.handed.map((one) => ({ ...one, name: part, p: { ...(one.p ?? {}), [use.part.slice(1)]: true } }))),
      members: members.map((use) => ({ part: use.part, use })),
    });
    parts = [...parts.filter((use) => !members.includes(use)), merged];
  }

  /* The segments of one bar: marks side by side in one row that fill the same parent, which is no part itself. Judged per parent:
     only the boxes drawn in that parent are its segments; the same class drawn elsewhere (dots in a tip) stays a part. */
  const inParent = (use, up) => use.forms.filter((one) => one.shape?.u === up);
  for (let round = 0; round < 20; round += 1) {
    const byParent = new Map();
    for (const use of parts)
      for (const up of new Set(use.forms.map((one) => one.shape?.u).filter((one) => String(one ?? "").startsWith(".")))) {
        if (parts.some((other) => other.part === up)) continue;
        byParent.set(`${use.file}|${up}`, [...(byParent.get(`${use.file}|${up}`) ?? []), use]);
      }
    /* On every screen that draws two of them or more in that parent, one row: the same top and height, together its width. */
    const oneRow = (here) => {
      const parent = here.find((one) => one.shape?.ub)?.shape.ub;
      const width = here.reduce((sum, one) => sum + one.box.w, 0);
      return Boolean(parent) && here.every((one) => Math.abs(one.box.y - here[0].box.y) <= 2 && Math.abs(one.box.h - here[0].box.h) <= 2) && width >= 0.8 * parent.w && width <= parent.w + 2;
    };
    const found = [...byParent].find(([key, members]) => {
      if (members.length < 2) return false;
      const up = key.split("|")[1];
      /* Segments are marks: a thin strip each, never a control or a row that happens to fill a parent with another. */
      if (!members.every((use) => inParent(use, up).every((one) => one.box.h <= 16))) return false;
      const screens = [...new Set(members.flatMap((use) => inParent(use, up).map((one) => one.screen)))];
      const together = screens.map((screen) => members.flatMap((use) => inParent(use, up).filter((one) => one.screen === screen))).filter((here) => here.length >= 2);
      return together.length > 0 && together.every(oneRow);
    });
    if (!found) break;
    const [key, members] = found;
    const part = key.split("|")[1];
    /* The bar's own boxes: each screen's parent box, once. */
    const forms = [];
    for (const use of members)
      for (const one of inParent(use, part)) {
        const box = one.shape?.ub;
        if (box && !forms.some((had) => had.screen === one.screen && sameBox(had.box, box))) forms.push({ screen: one.screen, box, shape: { t: "div" } });
      }
    const merged = subUse(joined(members), forms, {
      part,
      form: null,
      roots: new Map([["div", forms.length]]),
      handed: [],
      members: members.map((use) => ({ part: use.part, use })),
      segments: true,
    });
    /* What each member draws outside the bar stays its own part. */
    const rest = members.map((use) => [use, use.forms.filter((one) => one.shape?.u !== part)]).filter(([, left]) => left.length > 0).map(([use, left]) => subUse(use, left));
    parts = [...parts.filter((use) => !members.includes(use)), merged, ...rest];
  }
  for (const use of parts) out.set(`${use.file}#${use.part}${use.form ? `#${use.form}` : ""}`, use);
  return out;
}

/**
 * Page-sized: on most of the screens that draw it, its biggest box covers more than half the first screen both ways (a view, a
 * layout). Never by width alone: a pager or a toolbar runs the width of the page and is a part.
 */
export function pageSizedDrawn(sizes) {
  const judged = sizes.filter((one) => one.frame);
  if (judged.length === 0) return false;
  const big = judged.filter(({ box, frame }) => box.w > frame.w / 2 && box.h > frame.h / 2).length;
  return big * 2 > judged.length;
}

/** Roles of a surface that opens over the page. */
const SURFACE_ROLE = /\[role=(?:alertdialog|dialog|menu|listbox|tooltip)\]/;
/**
 * The components that may take a box they wrap (`file#part`): a part by its file and name, not plumbing, and a dialog only when
 * two or more surfaces write it. Read from what was drawn, before any box is given to a wrapper, so it never depends on itself.
 */
export function eligibleWrappers(index, uses, { leftOut = () => false, readFile = () => null, routeExts = [] } = {}) {
  const fileOfName = new Map();
  for (const [file, entry] of Object.entries(index.components ?? {})) for (const name of entry.exports ?? []) fileOfName.set(name, fileOfName.has(name) ? null : file);
  const out = new Set();
  for (const use of uses.values()) {
    const { file, part } = use;
    if (!couldBePart(index, file, part, leftOut, routeExts)) continue;
    const surface = [...use.roles].some((one) => SURFACE_ROLE.test(one));
    const hosts = [...use.wrote].filter((one) => !LIBRARY.test(one.split("#")[0])).length >= 2 || (!LIBRARY.test(file) && use.wrote.size >= 2);
    if (use.paints === false && !use.wraps && !hosts && !surface) continue;
    const job = LIBRARY.test(file) ? (codeJob(index, file, part, readFile) ?? measuredJob(use)) : measuredJob(use, () => codeJob(index, file, part, readFile));
    if (!LIBRARY.test(file) && OVERLAY_JOBS.includes(job)) {
      const writers = new Set([...use.by].map((name) => fileOfName.get(name) ?? `@${name}`));
      if ((use.by.size > 0 ? writers.size : (index.components[file]?.importers ?? 0)) < SHARED_BY_SCREENS) continue;
    }
    out.add(`${file}#${part}`);
  }
  return out;
}

/** Jobs that open over the page at the size they need. */
const OVERLAY_JOBS = ["dialog", "sheet"];
/** How tall a part must be to be a block a section holds (a card), not a control. */
const BLOCK_HEIGHT = 80;
/** The biggest a button is: wider or taller, an element that presses is a row or a tile, not a button. */
const BUTTON_MAX = { w: 320, h: 48 };
/** Roles and tags that say a job, read from what a part draws at its root. */
const ROOT_JOBS = [
  [/\[role=(?:alertdialog|dialog)\]|^dialog\b/, "dialog"],
  [/\[role=(?:menu|listbox)\]/, "menu"],
  [/\[role=tooltip\]/, "tooltip"],
  [/\[role=(?:tab|tablist)\]/, "tabs"],
  [/\[role=(?:switch|checkbox|radio|radiogroup)\]/, "toggle"],
  [/\[role=(?:combobox)\]|^select\b/, "select"],
  [/\[role=textbox\]|^(?:input|textarea)\b/, "text field"],
  [/\[role=(?:table|grid)\]|^table\b/, "table"],
];

/**
 * The job of what a part's code returns, for a shot that recorded no root: a raw tag, a library primitive, or the component it
 * returns followed to its own file (a kit button returns the tasks button, which returns the library's). A components/ui part
 * is placed by its own name and root (`placeOf`), as the library names its parts by their job. Null for none found.
 */
export function codeJob(index, file, part, readFile, depth = 0) {
  if (depth > 3) return null;
  const text = readFile(file);
  const root = rootElement(text, part);
  if (LIBRARY.test(file)) return placeOf(part, root);
  if (!root) return null;
  if (/^[a-z]/.test(root)) return root === "a" ? "button" : (RAW_TAG_JOB[root] ?? (/^(?:section|article)$/.test(root) ? "card" : null));
  if (root.includes(".")) return jobOf(ownName(root));
  if (definitionOf(text, root)) return codeJob(index, file, root, readFile, depth + 1);
  for (const m of String(text ?? "").matchAll(/import\s+(?:type\s+)?(?:\w+\s*,\s*)?\{([^}]*)\}\s*from\s*["']([^"']+)["']/g)) {
    const named = m[1].split(",").map((one) => one.trim().split(/\s+as\s+/)).find((pair) => (pair[1] ?? pair[0]) === root);
    if (!named) continue;
    const tail = m[2].replace(/\/index$/, "").split("/").pop();
    const target = (index.components[file]?.imports ?? []).find((one) => path.basename(one).replace(/\.[a-z]+$/i, "") === tail || (path.basename(one).startsWith("index.") && path.basename(path.dirname(one)) === tail));
    return target ? codeJob(index, target, named[0], readFile, depth + 1) : jobOf(ownName(named[0]));
  }
  return jobOf(ownName(root));
}

/**
 * The job a part does: a dialog when anything it draws (a trigger aside) is one; else the job its name says (`jobOf`: a Unit
 * Select is a select whatever its trigger); else its root element as the screens recorded it, or what its code returns
 * (`codeJob`), and its box: a pressable root of a button's size is a button, a wider one a row (Other); a section or article
 * of card size is a card. Returns a `JOBS` key, or null for Other.
 */
export function measuredJob({ roots, sizes, part }, fromCode = () => null) {
  /* The job its name says; then its own root (a dialog when its root is one); then its code. A dialog something inside it opens
     (a price field's unit list, a card's menu) is not what it is. */
  const named = part ? jobOf(part) : null;
  if (named) return named;
  const recorded = [...(roots ?? new Map()).entries()].map(([one, n]) => [one.replace(/~trigger$/, ""), n]).sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  const boxes = (sizes ?? []).map((one) => one.box).sort((a, b) => a.w * a.h - b.w * b.h);
  const box = boxes[Math.floor(boxes.length / 2)] ?? null;
  const buttonSized = Boolean(box && box.w <= BUTTON_MAX.w && box.h <= BUTTON_MAX.h);
  const cardSized = Boolean(box && box.h >= 80 && box.w >= 160);
  if (recorded) {
    for (const [pattern, job] of ROOT_JOBS) if (pattern.test(recorded)) return job;
    if (/^(?:button|a)\b|\[role=button\]/.test(recorded)) return buttonSized ? "button" : null;
    return /^(?:section|article)\b/.test(recorded) && cardSized ? "card" : null;
  }
  const job = fromCode();
  if (job === "button") return buttonSized ? "button" : null;
  if (job === "card") return cardSized ? "card" : null;
  return job ?? null;
}

/* ------------------------------------------------------------------ a plain app's parts, named and grouped from the screens */

/*
 * A plain app's parts are style classes (`.key`, `.sp-x`, `.tm-row`): names written for its stylesheet, not for a designer. Each
 * is named and grouped here from what the screens show and how it behaves, as a component's name and job would say it: its role
 * (a dialog, a tab, a switch, a segmented control, a field, a button, a row, a card), its own label or the words it always shows,
 * and only then its class, spelled out where the class is short for a word and left out where it says nothing. A component's
 * parts (Next, React, Vue) keep their names (`partLabel`) and their jobs (`measuredJob`).
 */
/** Short words a class is written in, spelled out. Two or three letters missing here (and from `SHORT_WORDS`) say nothing. */
const SPELLED = {
  btn: "button",
  btns: "buttons",
  seg: "segmented",
  acts: "actions",
  act: "action",
  foot: "footer",
  hdr: "header",
  ftr: "footer",
  nav: "navigation",
  ed: "edit",
  v: "value",
  val: "value",
  pic: "picture",
  img: "image",
  sel: "selected",
  cur: "current",
  kp: "keypad",
  op: "operator",
  ops: "operators",
  x: "close",
  txt: "text",
  msg: "message",
  num: "number",
  qty: "quantity",
  amt: "amount",
  desc: "description",
  prev: "previous",
  nxt: "next",
  opt: "option",
  opts: "options",
  sm: "small",
  lg: "large",
  md: "medium",
  xl: "extra large",
  xs: "extra small",
  pri: "primary",
  sec: "secondary",
  err: "error",
  warn: "warning",
  dis: "disabled",
  sum: "total",
  cnt: "count",
  hl: "highlighted",
};
/** Short words that are words: kept as they are. */
const SHORT_WORDS = new Set(["add", "all", "top", "end", "new", "old", "big", "row", "tab", "key", "box", "map", "pin", "tag", "log", "tip", "bar", "dot", "set", "day", "one", "two", "off", "on", "out", "up", "low", "max", "min", "red", "fab", "go", "ok", "pay", "buy", "now", "faq", "kit", "bad", "hot", "odd", "dim", "due", "net", "tax", "fee", "mid", "own", "yes", "no", "art", "fun"]);
/** Words that already say what a part is: a name ending in one takes no noun after it. */
const PART_NOUNS = new Set(["row", "rows", "button", "key", "tab", "tabs", "switch", "sheet", "card", "field", "input", "chip", "pill", "badge", "list", "bar", "dot", "ring", "meter", "chart", "tick", "handle", "grabber", "entry", "footer", "header", "control", "picker", "link", "menu", "avatar", "icon", "toast", "label", "tag", "dialog", "panel", "tile", "toolbar", "banner", "alert", "spinner", "progress", "slider", "stepper", "keypad", "segment"]);
/** The groups of the jobs only a plain app's parts are given; they follow the shared groups on the tab, before Other. */
const PLAIN_GROUPS = { row: "Lists and rows", list: "Lists and rows", bar: "Bars", indicator: "Indicators" };
/** The group a part's job puts it in: the shared groups, then a plain app's own, else Other. */
const groupOf = (job) => JOBS[job] ?? PLAIN_GROUPS[job] ?? OTHER;
export { isStylePart };

/** A run of letters a person reads as words: no digits, no money, at most three words and 24 letters; else null. */
const plainText = (text) => {
  const clean = String(text ?? "").replace(/[^\p{L}\s'’-]/gu, " ").replace(/\s+/g, " ").trim();
  return clean && clean.length <= 24 && clean.split(" ").length <= 3 && !/[\d$€£₴]/.test(String(text)) ? clean : null;
};
/** The one key of `counts` (a Map of text to times) that holds 80 percent of them at least, or null. */
const steadyOf = (counts) => {
  const total = [...counts.values()].reduce((a, b) => a + b, 0);
  const [value, n] = [...counts.entries()].sort((a, b) => b[1] - a[1])[0] ?? [];
  return value && n >= 0.8 * total ? value : null;
};
/** Each plain text of a list, counted. */
const countedPlain = (list) => {
  const counts = new Map();
  for (const one of list) {
    const text = plainText(one);
    if (text) counts.set(text, (counts.get(text) ?? 0) + 1);
  }
  return counts;
};
/** Counts of headings with a word's two forms as one (Goal and Goals), under the form seen most. */
const oneWordForm = (counts) => {
  const out = new Map();
  const formOf = new Map();
  for (const [text, n] of [...counts].sort((a, b) => b[1] - a[1])) {
    const key = text.toLowerCase().replace(/s$/, "");
    if (!formOf.has(key)) formOf.set(key, text);
    out.set(formOf.get(key), (out.get(formOf.get(key)) ?? 0) + n);
  }
  return out;
};
/** A plain-text count of a Map's keys, each with its own count. */
const plainCounts = (map) => new Map([...(map ?? new Map())].map(([text, n]) => [plainText(text), n]).filter(([text]) => text));

/**
 * A class token in words: when it begins a word the part's screens show (`seen`, three letters or more: `cur` in "Currency"),
 * that word; else spelled out (`SPELLED`); else itself when it reads as a word; else nothing.
 */
function tokenWord(token, seen = []) {
  const low = token.toLowerCase();
  if (low.length >= 3) {
    const shown = seen.flatMap((text) => String(text).split(/[^\p{L}]+/u)).find((word) => word.length > low.length && word.toLowerCase().startsWith(low));
    if (shown) return shown.toLowerCase();
  }
  if (Object.hasOwn(SPELLED, low)) return SPELLED[low];
  if (low.length <= 3 && !SHORT_WORDS.has(low)) return null;
  return /[aeiouy]/.test(low) ? low : null;
}
/** A class (`.tm-row`, `x-card`, a modifier `k-good`) as words, its short tokens spelled out or left out (`tokenWord`). */
const classWords = (part, seen = []) =>
  String(part)
    .replace(/^\./, "")
    .split(/[-_\s]+/)
    .map((one) => tokenWord(one, seen))
    .filter(Boolean)
    .join(" ")
    .split(" ")
    .filter(Boolean);

/** Words a designer reads in a part's name though no screen shows them: shapes, places and the common words of an interface. */
const DESIGN_WORDS = new Set(
  (
    "round square wide tall small large compact inline floating sticky main primary secondary sort summary total option entry " +
    "navigation title subtitle hint empty error back next close edit value picture image search filter status lock type more " +
    "plus check group section panel page screen drawer modal popup overlay spinner loader divider line grid column item cell " +
    "state remove delete save cancel done confirm share copy undo amount price date time calendar note message count number " +
    "category legend progress track fill step stepper profile settings help info warning success danger logo"
  ).split(" "),
);
/** Words that say nothing alone: a run of them never names or tells apart a part. */
const STOP_WORDS = new Set("a an the of in on to for and or is it at by with from as be are was were this that these those its".split(" "));

/**
 * A class token in a part's name: as `tokenWord` reads it when it begins a longer word the part shows (`cur` in "Currency") or is
 * spelled out (`SPELLED`); else itself only when it is a word: a part noun, a short word, a design word, or a word of four letters
 * or more its screens show (`shown`). A class written in its own shorthand (`gcard`, `rpill`, `hud`, `tear`) is no name.
 */
function nameToken(token, seen, shown) {
  const low = token.toLowerCase();
  if (low.length >= 3) {
    const longer = seen.flatMap((text) => String(text).split(/[^\p{L}]+/u)).find((word) => word.length > low.length && word.toLowerCase().startsWith(low));
    if (longer) return longer.toLowerCase();
  }
  if (Object.hasOwn(SPELLED, low)) return SPELLED[low];
  if (PART_NOUNS.has(low) || SHORT_WORDS.has(low) || DESIGN_WORDS.has(low)) return low;
  return low.length >= 4 && !STOP_WORDS.has(low) && shown.has(low) ? low : null;
}
/** A plain part's class as the words of its name (`nameToken`). */
const nameWords = (use, seen) => {
  const shown = new Set([...(use.words ?? []), ...seen].flatMap((text) => String(text).toLowerCase().split(/[^\p{L}]+/u)).filter(Boolean));
  return String(use.part)
    .replace(/^\./, "")
    .split(/[-_\s]+/)
    .map((one) => nameToken(one, seen, shown))
    .filter(Boolean)
    .join(" ")
    .split(" ")
    .filter(Boolean);
};

/**
 * The runs of words a text shows, as a person reads them: broken where the words stop (digits, money, signs, pictures) and where
 * two strings of the page ran together ("in shortIncome").
 */
const wordRuns = (text) =>
  String(text ?? "")
    .replace(/(\p{Ll})(\p{Lu})/gu, "$1|$2")
    .split(/[^\p{L}\s'’-]+|\s+[-–—]\s+/u)
    .map((one) => one.replace(/\s+/g, " ").replace(/^[-'’]+|[-'’]+$/g, "").trim())
    .filter(Boolean);
/** Each run of one to five words a text shows, lowercased, with where it starts (`at`), its length and how the text writes it. */
function gramsOf(text) {
  const out = new Map();
  wordRuns(text).forEach((run, r) => {
    const words = run.split(" ");
    for (let i = 0; i < words.length; i += 1)
      for (let n = 1; n <= 5 && i + n <= words.length; n += 1) {
        const shown = words.slice(i, i + n).join(" ");
        const key = shown.toLowerCase();
        if (!out.has(key)) out.set(key, { at: r * 100 + i, n, shown });
      }
  });
  return out;
}
/** Words that can stand for a part: three letters at least, at most 32 characters, more than stop words, never ending on one. */
const readableGram = (key) => {
  const words = key.split(" ");
  return key.replace(/[^\p{L}]/gu, "").length >= 3 && key.length <= 32 && !STOP_WORDS.has(words.at(-1)) && words.some((word) => !STOP_WORDS.has(word));
};
/**
 * The runs of words a plain part always shows: those four in five of its instances show at least (each different hand-over of
 * the screens is one), in the order the first one shows them, the longest first where two start together.
 */
function steadyGrams(use) {
  const texts = (use.handed ?? []).map((one) => (one.c ?? []).filter((item) => typeof item === "string").join("\n")).filter((text) => text.trim());
  if (texts.length === 0) return [];
  const each = texts.map(gramsOf);
  return [...each[0].entries()]
    .filter(([key]) => readableGram(key) && each.filter((grams) => grams.has(key)).length >= 0.8 * each.length)
    .map(([key, gram]) => ({ key, ...gram }))
    .sort((a, b) => a.at - b.at || b.n - a.n);
}

/** The most drawn of a part's recorded roots, its trigger mark left off. */
const rootOfUse = (use) => [...(use.roots ?? new Map()).entries()].map(([one, n]) => [one.replace(/~trigger$/, ""), n]).sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
/** The middle of a part's boxes on its screens, by area. */
const middleBox = (use) => {
  const boxes = (use.sizes ?? []).map((one) => one.box).sort((a, b) => a.w * a.h - b.w * b.h);
  return boxes[Math.floor(boxes.length / 2)] ?? null;
};
/** A root a person presses. */
const PRESSABLE = /^(?:button|a)\b|\[role=(?:button|link)\]/;
/** The words a part's instances showed, each instance's own. */
const saidOf = (use) => (use.handed ?? []).flatMap((one) => (one.c ?? []).filter((item) => typeof item === "string" && item.trim()));

/**
 * The job of a plain app's part, from how the screens drew it: its role first (a dialog, a menu, tabs, a switch, a select, a
 * field; a group of buttons is a segmented control), then what its class names it, then its shape: something pressed at a
 * button's size is a button, wider a row; a list holds pressable rows, a bar a few controls; a section of a card's size is a
 * card; a mark too small for words, or a line, is an indicator; a little label is a badge; a short wide strip a row. Null for Other.
 */
export function plainJob(use) {
  const root = rootOfUse(use) ?? "";
  for (const [pattern, job] of ROOT_JOBS) if (pattern.test(root)) return job;
  const roles = [...(use.roles ?? [])].join(" ");
  if (/\[role=(?:group|toolbar|radiogroup)\]/.test(root) && /\bbutton\b/.test(roles)) return "toggle";
  const named = jobOf(String(use.part).replace(/^\./, ""));
  if (named) return named;
  const box = middleBox(use);
  if (!box) return null;
  const said = saidOf(use);
  const worded = said.length > 0;
  /* A key of a keypad shows one character, whatever its size. */
  const keyed = worded && said.filter((one) => [...one.trim()].length === 1).length >= 0.6 * said.length;
  if (PRESSABLE.test(root)) return keyed || (box.w <= BUTTON_MAX.w && box.h <= 80) ? "button" : "row";
  if (/\b(?:chart|graph)\b/.test(classWords(use.part).join(" "))) return "card";
  /* A part its class calls a ring, a meter or a progress shows how far something is: a mark, whatever its size. */
  if (/\b(?:ring|meter|progress|gauge)\b/.test(classWords(use.part).join(" "))) return "indicator";
  if (/^(?:section|article)\b/.test(root) && box.h >= 80 && box.w >= 160) return "card";
  /* A drawn mark (an icon, a shape of a chart) is an indicator. */
  if (/^(?:i|svg|circle|path|rect|line|polyline|ellipse)\b/.test(root)) return "indicator";
  if (/\bbutton\b|\[role=(?:button|group|switch)\]/.test(roles)) return box.h > 120 ? "list" : "bar";
  if ((box.w <= 48 && box.h <= 48 && !worded) || box.h <= 12) return "indicator";
  if (box.h <= 80 && box.w <= 160) return worded ? "pill or badge" : "indicator";
  if (box.h <= 64 && box.w >= 160) return "row";
  if (box.h >= 80 && box.w >= 160) return "card";
  return null;
}

/** What a part of a job is called when nothing else names it, and after the words that say what it does (Close button). */
const JOB_NOUNS = { button: "button", row: "row", list: "list", bar: "bar", card: "card", dialog: "dialog", sheet: "sheet", tabs: "tab", toggle: "switch", select: "select", "text field": "field", "pill or badge": "badge", indicator: "indicator", menu: "menu", tooltip: "tooltip", table: "table" };

/**
 * A plain app's part's name, for its job (`plainJob`): the role's own name where the role says it all (Tab bar, Segmented
 * control, Text field, List); an overlay's own title; for something pressed, the label or the words it always shows (Close
 * button, Spend button), and Keypad key for one that shows a single character; else its class in words (`nameWords`, a class
 * written in its own shorthand left out) with the job's noun after it unless the class ends in one (Round button, Actions bar,
 * Total row, Chart); else the heading it always sits under (All your money card); else the words it always shows (Left in
 * categories card); else the job's noun alone. Something pressed that is about as tall as it is wide, and taller than a row, is a
 * tile (Add spending tile).
 */
export function plainName(use, job) {
  const root = rootOfUse(use) ?? "";
  const roles = [...(use.roles ?? [])].join(" ");
  const said = saidOf(use);
  const seen = [...(use.labels?.keys() ?? []), ...said];
  const capital = (text) => `${text[0].toUpperCase()}${text.slice(1)}`;
  const words = nameWords(use, seen);
  const phrase = words.join(" ");
  const ends = words.length > 0 && PART_NOUNS.has(words.at(-1));
  /* The role's own name. */
  if (/\[role=tablist\]/.test(root)) return "Tab bar";
  if (/\[role=tab\]/.test(root)) return words.length > 0 && !["tab", "tabs"].includes(phrase) ? capital(`${phrase} tab`) : "Tab";
  if (/\[role=status\]/.test(root)) return "Status message";
  if (/\[role=alert\]/.test(root)) return "Alert";
  if (job === "toggle" && /\[role=(?:group|toolbar|radiogroup)\]/.test(root) && /\bbutton\b/.test(roles)) return "Segmented control";
  if (/^textarea\b/.test(root)) return words.length > 0 && !["input", "field", "textarea"].includes(phrase) ? capital(`${phrase} text area`) : "Text area";
  if (job === "text field" && (words.length === 0 || ["input", "field", "inputs"].includes(phrase))) return "Text field";
  if (job === "list" && (words.length === 0 || ["rows", "list"].includes(phrase))) return "List";
  /* An overlay is called by its own title, as a dialog is. */
  if (job === "dialog" || job === "sheet") {
    const title = steadyOf(plainCounts(use.labels));
    if (title) return title;
  }
  const box = middleBox(use);
  const tile = job === "row" && PRESSABLE.test(root) && Boolean(box) && box.h >= BLOCK_HEIGHT && box.w <= 1.5 * box.h;
  /* Something pressed is called by what it says. */
  if (PRESSABLE.test(root) || job === "button") {
    /* A key shows one character; a picture (an emoji) is no character. */
    if (said.length > 0 && said.filter((one) => [...one.trim()].length === 1 && !/\p{Extended_Pictographic}/u.test(one)).length >= 0.6 * said.length) return words.length > 1 && words.at(-1) === "key" ? capital(phrase) : "Keypad key";
    const own = steadyOf(plainCounts(use.labels)) ?? steadyOf(countedPlain(said));
    if (own) return capital(`${own} ${/^a\b/.test(root) ? "link" : tile ? "tile" : (JOB_NOUNS[job] ?? "button")}`);
  }
  /* A mark that shows only a picture is an icon; the segments of one bar are that bar (`reshapePlain`). */
  const pictureOnly = (use.handed ?? []).length > 0 && (use.handed ?? []).every((one) => (one.c ?? []).length > 0 && (one.c ?? []).every((item) => item?.i));
  /* A button drawn with its text color alone (`text` in the stylesheet's index) is a text button. */
  const noun = /^a\b/.test(root) && job === "button" ? "link" : tile ? "tile" : use.segments ? "bar" : job === "indicator" && pictureOnly ? "icon" : job === "button" && use.text ? "text button" : (JOB_NOUNS[job] ?? null);
  if (words.length > 0) return capital(ends || !noun ? phrase : `${phrase} ${noun}`);
  const heading = steadyOf(oneWordForm(plainCounts(use.nears)));
  if (heading && noun) return capital(`${heading} ${noun}`);
  /* The words it always shows, two at least: one alone (a month, a category) says too little. */
  const shows = steadyGrams(use).find((gram) => gram.n >= 2);
  if (shows && noun) return capital(`${shows.shown} ${noun}`);
  /* The label of a part it holds, on most of its screens (a bar holding the Period control is the Period bar). */
  const held = steadyOf(plainCounts(new Map([...(use.said ?? new Map()).values()].flatMap((one) => one.inner).reduce((counts, label) => counts.set(label, (counts.get(label) ?? 0) + 1), new Map()))));
  if (held && noun) return capital(`${held} ${noun}`);
  /* The part it is always drawn in, by that part's own class words (a ring's arc is the Ring indicator). */
  const writers = new Map();
  for (const one of (use.said ?? new Map()).values()) if (one.by[0]) writers.set(one.by[0], (writers.get(one.by[0]) ?? 0) + 1);
  const writer = steadyOf(writers);
  const inside = writer ? nameWords({ part: writer, words: use.words }, seen).join(" ") : "";
  if (inside && noun && !inside.split(" ").includes(noun)) return capital(`${inside} ${noun}`);
  return capital(noun ?? "part");
}

/**
 * Each of several parts' own words in plain words: the first run of two or more each always shows that none of the others does
 * (`steadyGrams`), never the shared name's own words; null for one with none. `list` is `[{ use }]`, `of` the shared name.
 */
function ownWordsApart(list, of) {
  const named = new Set(String(of).toLowerCase().split(/\s+/));
  /* Two words at least: one alone that all its instances show is a word of their data (a month, a currency), not a name. */
  const grams = new Map(list.map((one) => [one, steadyGrams(one.use).filter((gram) => gram.n >= 2 && !gram.key.split(" ").every((word) => named.has(word)))]));
  return new Map(
    list.map((one) => {
      const others = list.filter((other) => other !== one).map((other) => new Set(grams.get(other).map((gram) => gram.key)));
      return [one, grams.get(one).find((gram) => others.every((keys) => !keys.has(gram.key)))?.shown ?? null];
    }),
  );
}

/**
 * Plain parts named alike (`plainName`) told apart, each in plain words, never by its class: first by the words it always shows
 * that the others do not (Review “in short”, Review “You saved”), then by the part it is drawn in, or the heading over it, that the
 * others are not in (Close button in Add spending, Row in All your money card). One left with neither keeps the name; two or more
 * left are numbered (This month indicator 2), since nothing plain tells them apart, and the Cleanup tab offers to make them one.
 * Each part of such a group is marked `twin: { of, by }`: the name they shared, and what told it apart ("words", "place", or
 * null for nothing). `chosen` is `sharedDrawn`'s list, its labels changed in place.
 */
export function nameTwins(chosen) {
  const plain = chosen.filter((one) => isStylePart(one.part));
  const byPart = new Map(plain.map((one) => [one.part, one]));
  /* A variant of a base class's part (`reshapePlain`) is a place too: the part, under the words that name that variant. */
  const variantOf = new Map();
  for (const one of plain)
    if (one.use?.members && !one.use.segments) {
      const words = ownWordsApart(one.use.members, one.label);
      for (const member of one.use.members) variantOf.set(member.part, { part: one, words: words.get(member) });
    }
  const base = new Map(plain.map((one) => [one, one.label]));
  const groups = new Map();
  for (const one of plain) groups.set(one.label.toLowerCase(), [...(groups.get(one.label.toLowerCase()) ?? []), one]);
  const twins = [...groups.values()].filter((list) => list.length > 1);
  /* By its own words: the first run of two or more none of the others always shows too, never the shared name's own words. */
  for (const list of twins) {
    const of = base.get(list[0]);
    const own = ownWordsApart(list, of);
    for (const one of list) if (own.get(one)) Object.assign(one, { label: `${of} “${own.get(one)}”`, twin: { of, by: "words" } });
  }
  /* By where it is drawn: the nearest part around it on most of its screens that is named for more than its job, else the nearest
     one with words of its own, else the heading it always sits under; only when none of the others left is drawn there. */
  const nounsOnly = (label) => label.toLowerCase().split(/\s+/).every((word) => PART_NOUNS.has(word));
  const sameNoun = (a, b) => a.toLowerCase().split(/\s+/).at(-1).replace(/s$/, "") === b.toLowerCase().split(/\s+/).at(-1).replace(/s$/, "");
  const placeOf = (one) => {
    const counts = new Map();
    let total = 0;
    for (const [chain, n] of one.use.ups ?? []) {
      total += n;
      let found = null;
      for (const up of JSON.parse(chain)) {
        const variant = variantOf.get(up.part);
        if (variant && variant.part !== one) {
          found = { key: `part:${up.part}`, part: variant.part, words: variant.words };
          break;
        }
        const around = byPart.get(up.part);
        /* A part named by its job's noun alone is a place only when it is another job's (a mark in a Ring, not a Row in Rows). */
        if (around && around !== one && !(nounsOnly(base.get(around)) && sameNoun(base.get(around), base.get(one)))) found = { key: `part:${up.part}`, part: around };
        /* A place a person reads: words, no money or number (a field's "$" is no place). */
        else if (up.label && /\p{L}{3}/u.test(up.label) && !/[\d$€£₴]/.test(up.label)) found = { key: `label:${up.label.toLowerCase()}`, label: up.label };
        if (found) break;
      }
      const key = found?.key ?? "none";
      counts.set(key, { place: found, n: (counts.get(key)?.n ?? 0) + n });
    }
    const best = [...counts.values()].sort((a, b) => b.n - a.n)[0];
    if (best?.place && best.n >= 0.8 * total) return best.place;
    const heading = steadyOf(plainCounts(one.use.nears));
    return heading ? { key: `label:${heading.toLowerCase()}`, label: heading } : null;
  };
  const placed = new Map();
  for (const list of twins) {
    const left = list.filter((one) => !one.twin);
    /* One left once the others are told apart by their words keeps the name: nothing else shares it now. */
    if (left.length < 2) continue;
    const places = new Map(left.map((one) => [one, placeOf(one)]));
    for (const one of left) {
      const place = places.get(one);
      if (place && left.every((other) => other === one || places.get(other)?.key !== place.key)) placed.set(one, place);
    }
    const unplaced = left.filter((one) => !placed.has(one));
    if (unplaced.length > 1) {
      const of = base.get(list[0]);
      unplaced.sort((a, b) => b.screens - a.screens || a.part.localeCompare(b.part));
      unplaced.forEach((one, at) => Object.assign(one, { label: at === 0 ? of : `${of} ${at + 1}`, twin: { of, by: null } }));
    }
  }
  /* The place's name once every part around is named: a part in a part whose name it starts with drops those words (a Review row
     in a Review dialog is the Row in it). */
  for (const [one, place] of placed) {
    const of = base.get(one);
    const where = place.part ? (place.words ? `${place.part.label} “${place.words}”` : place.part.label) : place.label;
    const around = place.part ? base.get(place.part) : place.label;
    const rest = of.toLowerCase().startsWith(`${around.toLowerCase()} `) ? of.slice(around.length + 1) : null;
    Object.assign(one, { label: rest ? `${rest[0].toUpperCase()}${rest.slice(1)} in ${where}` : `${of} in ${where}`, twin: { of, by: "place" } });
  }
  /* Never one name twice: a name a twin's new name takes from another part is numbered too. */
  const taken = new Map();
  for (const one of plain) {
    const key = one.label.toLowerCase();
    const n = (taken.get(key) ?? 0) + 1;
    taken.set(key, n);
    if (n > 1) one.label = `${one.label} ${n}`;
  }
  return chosen;
}

/** A plain app's part's variant in words: each switch it was handed (`.row.over`, `.in.k-good`) spelled out (`classWords`). */
function plainVariantLabel(variant, seen) {
  const switches = Object.entries(variant.look ?? {});
  if (switches.length === 0 || switches.some(([, value]) => value !== true)) return variant.label;
  const said = switches.map(([key]) => classWords(key.replace(/([a-z])([A-Z])/g, "$1-$2"), seen).join(" ")).filter(Boolean);
  if (said.length === 0) return variant.label;
  const text = [...new Set(said)].join(", ");
  return `${text[0].toUpperCase()}${text.slice(1)}`;
}

/**
 * The parts the screens draw that are the shared system (`[{ file, part, local, screens, job }]`, most used first): a library
 * part (components/ui) a screen draws; any other part drawn on `SHARED_BY_SCREENS` screens or more, or imported from that many
 * files. Never a route file or a page-sized one (`pageSizedDrawn`, library parts excepted), never one named as a whole surface
 * outside the shared folders, pictures, providers or layouts. A part no captured screen draws is never chosen. `job` is what it
 * draws (`measuredJob`), which places it in its group.
 */
export function sharedDrawn(index, uses, { leftOut = () => false, readFile = () => null, routeExts = [] } = {}) {
  /* The project file each writing component is in, by its name: what tells two surfaces that open a dialog apart. */
  const fileOfName = new Map();
  for (const [file, entry] of Object.entries(index.components ?? {})) for (const name of entry.exports ?? []) fileOfName.set(name, fileOfName.has(name) ? null : file);
  const kept = [];
  for (const use of uses.values()) {
    const { file, part, local, screens, sizes } = use;
    const entry = index.components[file];
    const why = process.env.DESIGN_CANVAS_WHY === part ? (reason) => console.error(`${part} (${file}): ${reason}`) : () => {};
    if (!couldBePart(index, file, part, leftOut, routeExts)) {
      why("not a part by its file or name");
      continue;
    }
    /* Plumbing is not a part: a component none of whose own elements paints anything (a slot, a provider, a bare wrapper),
       unless it wraps a part it writes (a kit button) or hosts two or more different parts it writes (a chooser's options). */
    /* An overlay surface (a dialog, a menu, a tooltip) opens over the page and is never plumbing, whatever paints it. */
    const surface = [...use.roles].some((one) => SURFACE_ROLE.test(one));
    /* A library part hosting other library parts (a form field around its item) is plumbing still. */
    const hosts = [...use.wrote].filter((one) => !LIBRARY.test(one.split("#")[0])).length >= 2 || (!LIBRARY.test(file) && use.wrote.size >= 2);
    if (use.paints === false && !use.wraps && !hosts && !surface) {
      why("plumbing");
      continue;
    }
    /* A library part is the job its library names it for (a menu draws its trigger until it opens); any other by what it draws. */
    const job = LIBRARY.test(file) ? (codeJob(index, file, part, readFile) ?? measuredJob(use)) : measuredJob(use, () => codeJob(index, file, part, readFile));
    if (!LIBRARY.test(file)) {
      /* A dialog or a sheet opens over the page at the size it needs: never page-sized. One with a single job is a screen,
         not a part: it is a part when two or more different surfaces open it (its writers, else the files that import it). */
      if (OVERLAY_JOBS.includes(job)) {
        const writers = new Set([...use.by].map((name) => fileOfName.get(name) ?? `@${name}`));
        if ((use.by.size > 0 ? writers.size : (entry.importers ?? 0)) < SHARED_BY_SCREENS) continue;
      } else if (pageSizedDrawn(sizes)) continue;
      /* A component its file keeps to itself is shared only across screens: its file's importers are not its own. */
      if (screens.size < SHARED_BY_SCREENS && (local || (entry.importers ?? 0) < SHARED_BY_SCREENS)) continue;
    }
    kept.push({ use, job });
  }
  /* A section-like part, one that holds two or more kept parts on most of its screens (a tab, a form body, a chooser, a card of
     fields), is a part only when it is reused: two or more different components of the project write it (a card every panel
     uses, a chooser both the product window and the Stock page open). A window opened over several list pages is still one
     writer's. One panel's content on one surface is that panel, not a part. Without writers
     recorded, only one holding two or more blocks (a fifth of it and a card's height) is taken for a section. A library part
     and an overlay hold what they hold and stay. */
  /* Writers that are the project's components: exported by a file, or kept to one (a dialog's general body). */
  const localNames = new Set([...uses.values()].filter((one) => one.local).map((one) => one.part));
  const writersOf = (use) => new Set([...use.by].filter((name) => fileOfName.has(name) || localNames.has(name)));
  const section = ({ use, job }) => {
    if (LIBRARY.test(use.file) || [...OVERLAY_JOBS, "menu", "tooltip"].includes(job)) return false;
    let held = 0;
    let blocky = 0;
    for (const [screen, boxes] of use.on) {
      const outer = boxes.reduce((a, b) => (b.w * b.h > a.w * a.h ? b : a));
      const inside = kept
        .filter((other) => other.use !== use)
        .flatMap((other) => other.use.on.get(screen) ?? [])
        .filter((box) => !sameBox(box, outer) && box.x >= outer.x - 1 && box.y >= outer.y - 1 && box.x + box.w <= outer.x + outer.w + 1 && box.y + box.h <= outer.y + outer.h + 1);
      if (inside.length >= 2 && outer.h >= BLOCK_HEIGHT) held += 1;
      if (inside.filter((box) => box.w * box.h >= 0.2 * outer.w * outer.h && box.h >= BLOCK_HEIGHT).length >= 2) blocky += 1;
    }
    if (use.by.size > 0) return held * 2 > use.on.size && writersOf(use).size < SHARED_BY_SCREENS;
    return blocky * 2 > use.on.size;
  };
  const parts = kept.filter((one) => !section(one));
  /* One name in two files where one renders the other (a page note built on the kit's): the outer one only. */
  const renders = (outer, inner) => (index.components[outer.file]?.imports ?? []).includes(inner.file) && new RegExp(`<${inner.part}[\\s/>]`).test(definitionOf(readFile(outer.file), outer.part) ?? "");
  const inner = new Set(parts.filter((one) => parts.some((other) => other !== one && other.use.part === one.use.part && renders(other.use, one.use))));
  const chosen = parts
    .filter((one) => !inner.has(one))
    .map(({ use, job }) => {
      /* A plain app's part (a style class) is named and grouped from what its screens show (`plainJob`, `plainName`). */
      if (isStylePart(use.part)) {
        if (index.components[use.file]?.parts?.[use.part]?.text) use.text = true;
        const plain = plainJob(use);
        return { file: use.file, part: use.part, local: use.local, screens: use.screens.size, job: plain, label: plainName(use, plain), shown: shownLabel(use), poor: false, use };
      }
      return { file: use.file, part: use.part, local: use.local, screens: use.screens.size, job, label: partLabel(use, job), shown: shownLabel(use), poor: readsPoorly(use.part), use };
    })
    .sort((a, b) => b.screens - a.screens || a.part.localeCompare(b.part));
  /* Two plain parts named alike: told apart in plain words, or numbered and marked for the Cleanup tab (`nameTwins`). */
  return nameTwins(chosen);
}


/**
 * What a part is called: its code name as the screens spell it (`screenName`), unless a word of it is never shown on its screens
 * and is no kind word (a typo, a code word): then the label the screens show for it when it is the same on most of them (its own
 * heading or label, a dialog's title), else the heading it sits under when that is steady, else the code name still.
 */
export function partLabel(use, job = null) {
  const spelled = screenName(use.part, use.words ?? new Set());
  /* Only a code name the screens never show (a typo, a code word: Sub Pannel, Product AILimit, Enum Row Editor) gives way. */
  const shown = new Set([...(use.words ?? [])].flatMap((text) => String(text).toLowerCase().split(/[^a-z0-9]+/)).filter(Boolean));
  const tokens = words(use.part).toLowerCase().split(/\s+/).filter(Boolean);
  if (tokens.every((token) => shown.has(token) || COMMON_WORDS.has(token))) return spelled;
  const steady = (counts) => {
    const total = [...counts.values()].reduce((a, b) => a + b, 0);
    const [label, n] = [...counts.entries()].sort((a, b) => b[1] - a[1])[0] ?? [];
    /* A label holding data (a number, a value after a colon, a count) is the screen's content, not the part's name. */
    return label && label.length <= 40 && !/[\d:(]/.test(label) && n >= 0.8 * total && n >= Math.min(2, use.screens.size) ? label : null;
  };
  /* A heading inside a container is its contents' title, not its name: a label is taken only when it is a dialog's own title. */
  const fits = (label) => Boolean(label) && OVERLAY_JOBS.includes(job);
  const own = use.labels?.size > 0 ? steady(use.labels) : null;
  if (fits(own)) return own;
  return spelled;
}

/** The label the screens steadily show inside a part's own box, for the reviewer beside its name; null when it varies or holds data. */
export function shownLabel(use) {
  /* Only words inside the part's own box: the heading around it names its surroundings. */
  const counts = use.labels ?? new Map();
  const total = [...counts.values()].reduce((a, b) => a + b, 0);
  const [label, n] = [...counts.entries()].sort((a, b) => b[1] - a[1])[0] ?? [];
  return label && label.length <= 40 && !/[\d:(]/.test(label) && n >= 0.8 * total ? label : null;
}


/** Words that belong to code, not to a screen: how a thing is built, never what it is. */
const CODE_WORDS = new Set(["enum", "component", "impl", "internal", "base", "wrapper", "util", "utils", "helper", "shown", "renderer", "provider", "hoc", "props", "generic"]);

/** A kind word with one letter doubled, and not a word itself: a typo (Pannel for Panel). */
const typoOfKindWord = (token) => !COMMON_WORDS.has(token) && [...token].some((letter, at) => at > 0 && token[at - 1] === letter && COMMON_WORDS.has(token.slice(0, at) + token.slice(at + 1)));

/** Words that only say a shape, with no subject: a name made of them alone (Row Tile) says nothing. */
const SHAPE_WORDS = new Set(["row", "rows", "tile", "box", "block", "area", "value", "line", "slot", "frame", "container", "wrapper", "body", "item"]);

/**
 * A code name that says nothing to a designer, for the agent to name in project/system.tsx (same id, wins), never renamed by
 * the tool: one with a code word (Enum Row Editor, Shown Value, Media Checkbox Component), a typo of a kind word (Sub Pannel),
 * or made only of shape words (Row Tile).
 */
export function readsPoorly(part) {
  const tokens = words(part).toLowerCase().split(/\s+/).filter(Boolean);
  if (tokens.some((token) => CODE_WORDS.has(token) || typoOfKindWord(token))) return true;
  return tokens.length >= 2 && tokens.every((token) => SHAPE_WORDS.has(token));
}

/** Words of a component's name that say what kind of thing it is, not what the screen calls it. */
const COMMON_WORDS = new Set(["button", "card", "row", "rows", "field", "fields", "input", "select", "menu", "dialog", "sheet", "tab", "tabs", "bar", "list", "item", "items", "panel", "group", "chip", "pill", "badge", "label", "line", "note", "table", "header", "footer", "body", "view", "form", "picker", "popover", "tooltip", "trigger", "icon", "image", "box", "section", "slot", "host", "door", "block", "value", "tile", "toggle", "switch", "checkbox", "radio", "nav", "link", "page", "frame", "control", "area", "empty", "state", "layout", "wrapper", "container"]);

/**
 * A part's name as its screens spell it: its code name in words, each run of words that matches a word on its screens (case and
 * spaces aside) spelled as the screen spells it (AcmeAI, not Acme Ai), and leading code tokens no screen shows (F2) dropped.
 */
export function screenName(part, screenWords = new Set()) {
  const terms = new Map();
  /* A word set in capitals on a screen (a label styled upper case) says nothing of its spelling: only mixed case counts. */
  for (const text of screenWords)
    for (const term of String(text).split(/[^A-Za-z0-9]+/).filter(Boolean))
      if (term !== term.toUpperCase() || /\d/.test(term) || term.length === 1) if (!terms.has(term.toLowerCase())) terms.set(term.toLowerCase(), term);
  const tokens = words(part).split(/\s+/).filter(Boolean);
  while (tokens.length > 1 && /\d/.test(tokens[0]) && !terms.has(tokens[0].toLowerCase())) tokens.shift();
  const out = [];
  for (let at = 0; at < tokens.length; ) {
    let taken = 1;
    let spelled = tokens[at];
    for (let end = tokens.length; end > at; end -= 1) {
      const term = terms.get(tokens.slice(at, end).join("").toLowerCase());
      if (term) {
        taken = end - at;
        spelled = term.length > 1 && term === term.toLowerCase() ? tokens.slice(at, end).join("") : term;
        break;
      }
    }
    out.push(taken === 1 && spelled.toLowerCase() === tokens[at].toLowerCase() && spelled === spelled.toLowerCase() ? tokens[at] : spelled);
    at += taken;
  }
  return out.join(" ");
}

/* ------------------------------------------------------------------ what each part shows: its variants and states */

/** The jobs drawn again by the app from recorded props, in their states. Every other part is shown as cut from its screens. */
export const REPLAYED_JOBS = ["button", "text field", "select", "toggle", "pill or badge"];
/** The jobs whose hover and focus a person sees: the capture forces them on the part. */
const POINTED_JOBS = ["button", "text field", "select", "toggle"];
/** The states, in the order a sheet's columns read. */
export const STATES = [
  { id: "default", label: "Default" },
  { id: "hover", label: "Hover", force: "hover" },
  { id: "focus", label: "Focus", force: "focus" },
  { id: "disabled", label: "Disabled" },
  { id: "busy", label: "Busy" },
];
/** The states only a phone or tablet draws: held down, in dark mode, at a large text size. */
export const DEVICE_STATES = [
  { id: "pressed", label: "Pressed" },
  { id: "dark", label: "Dark" },
  { id: "large-text", label: "Large text" },
];
/** A column's label by its id. */
export const stateLabel = (id) => [...STATES, ...DEVICE_STATES].find((one) => one.id === id)?.label ?? id;

/**
 * What each phone platform can draw a part in. `pressed` and `focus`: whether the platform can hold a control pressed or give a
 * field the focus from outside it; `disabled`: what in a part's code says it can be turned off (iOS's `.disabled(true)` turns off
 * any view); `after`: the columns that follow the shared ones; `note`: what is left out, said where the columns are planned.
 */
const PHONE_STATES = {
  ios: {
    pressed: false,
    focus: false,
    disabled: null,
    after: ["dark", "large-text"],
    note: "Pressed is left out on iPhone: SwiftUI has no way to hold a control pressed from outside it, so no part has a Pressed column",
  },
  android: { pressed: true, focus: true, disabled: /\benabled\b/, after: [], note: null },
  /* Flutter draws Dark and Large text itself, as the iPhone does (the in-app part's theme and text scale). */
  flutter: { pressed: true, focus: true, disabled: /\b(?:enabled|onPressed)\b/, after: ["dark", "large-text"], note: null },
  "react-native": { pressed: true, focus: true, disabled: /\bdisabled\b/, after: [], note: null },
};
/** The jobs a person presses, and the ones that take the keyboard's focus. */
const PRESSED_JOBS = ["button", "toggle", "select"];
const FOCUSED_JOBS = ["text field"];

/**
 * The states a part of a phone app is drawn in, as columns, the counterpart of `statesOf`: Default always; for a part the app
 * draws again (`REPLAYED_JOBS`), Pressed for a control a person presses and Focus for a field where the platform can force them,
 * Disabled when the part can be turned off, Busy when it takes `busy`, `loading`, `isLoading` or the like, then the platform's
 * own (iPhone and Flutter: Dark and Large text). `{ columns, busy, note }`, `note` naming what the platform leaves out.
 */
export function deviceStatesOf(platform, job, texts, handedKeys = new Set()) {
  const rules = PHONE_STATES[platform] ?? PHONE_STATES.android;
  if (!REPLAYED_JOBS.includes(job)) return { columns: ["default"], busy: null, note: null };
  const code = texts.filter(Boolean).join("\n");
  const columns = ["default"];
  if (rules.pressed && PRESSED_JOBS.includes(job)) columns.push("pressed");
  if (rules.focus && FOCUSED_JOBS.includes(job)) columns.push("focus");
  if (!rules.disabled || handedKeys.has("disabled") || handedKeys.has("enabled") || rules.disabled.test(code)) columns.push("disabled");
  const busy = BUSY_PROPS.find((prop) => handedKeys.has(prop) || new RegExp(`\\b${prop}\\b`).test(code)) ?? null;
  if (busy) columns.push("busy");
  columns.push(...rules.after);
  return { columns, busy, note: rules.note };
}

/**
 * How a project's parts are drawn alone, from its platform adapter (`tool/platforms/index.mjs`):
 *   "next-route"  today's TypeScript specimen page (`generated/system.tsx`): Next, and any project whose platform has no adapter
 *                 file yet (React Native keeps it until its adapter lands)
 *   "page-slot"   a web stack's specimen inside the app's own page; the adapter's `specimenSource` writes it when it has one,
 *                 else today's file
 *   "native"      a phone app draws its parts itself: the adapter's `specimenSource` writes the registry it builds in (Swift,
 *                 Kotlin), or the app's driver draws each part (`renderPart`)
 *   "cuts"        nothing is drawn again: every variant is its picture cut from a screen, its states taken in place
 */
export function specimenOf(adapter) {
  /* No adapter file is today's code path, on every platform. */
  if (!adapter?.file) return "next-route";
  if (adapter.platform === "web") return adapter.stack?.specimen ?? "next-route";
  return adapter.capabilities?.specimen === false || adapter.capabilities?.specimen === "cuts" ? "cuts" : "native";
}

/** The columns of a part cut from its screens, taken in place: as `statesOf`, Disabled only when a screen drew it disabled. */
function cutStatesOf(job, handedKeys, touchOnly = false) {
  if (!REPLAYED_JOBS.includes(job)) return ["default"];
  return ["default", ...(POINTED_JOBS.includes(job) ? [...(touchOnly ? [] : ["hover"]), "focus"] : []), ...(handedKeys.has("disabled") ? ["disabled"] : [])];
}
/**
 * Whether every screen of the app is a touch screen (settings `devices.phone`: only the phone, by touch): a touch screen has no
 * hover, so its parts have no Hover column.
 */
export const touchOnlyOf = (settings) => settings?.devices?.phone?.only === true && settings.devices.phone.touch === true;
/** Props that say a state or the content, never the look: a column sets the state, and content is the variant's own. */
const STATE_PROPS = /^(?:disabled|busy|loading|isLoading|pending|isPending|open|defaultOpen|checked|defaultChecked|selected|active|pressed|required|readOnly|autoFocus|autoComplete|asChild|hidden|value|defaultValue|placeholder|type|invalid|inputMode|min|max|step|rows|cols|maxLength|minLength)$/;
/** Words-valued props that set a look by convention, beside the ones the index lists from a `cva(` block or a union type. */
const LOOK_WORDS = /^(?:variant|tone|size|intent|kind|appearance|color|colour|shape|emphasis|look|density|status|level|weight|align|side|orientation)$/i;
/** A prop that sizes rather than names: its default value goes unsaid ("Secondary, small", never "Secondary, medium"). */
const SIZE_KEYS = /^(?:size|density|weight)$/i;
const SIZE_WORDS = { xs: "extra small", sm: "small", md: "medium", lg: "large", xl: "extra large", "2xl": "extra extra large" };
/** Values that mean "the usual one": unsaid on a size, and on any other prop only when another word names the variant. */
const PLAIN_VALUES = new Set(["default", "md", "medium", "base", "normal", "regular"]);
/** More different values than this, and a prop holds data, not a look. */
const MOST_LOOKS = 8;
/** The props a part takes for its busy state, in the order they are tried. */
const BUSY_PROPS = ["busy", "loading", "isLoading", "pending", "isPending"];

/** The default each look prop takes when a screen leaves it out: from a destructuring in its file, else a `cva(` block's defaults. */
export function lookDefaults(text) {
  const out = {};
  /* Read in the file's own text (the definition reader blanks its strings), the first default a prop has in it. */
  const body = String(text ?? "");
  for (const m of body.matchAll(/\b([A-Za-z]\w*)\s*=\s*["']([\w-]+)["']/g)) out[m[1]] ??= m[2];
  const declared = String(text ?? "").match(/defaultVariants\s*:\s*\{([^}]*)\}/)?.[1] ?? "";
  for (const m of declared.matchAll(/["']?(\w+)["']?\s*:\s*["']([\w-]+)["']/g)) out[m[1]] ??= m[2];
  return out;
}

/**
 * A handed value as a look reads it: an enum constant a phone driver hands as `{ $enum: "com.example.ButtonVariant.Secondary" }`
 * (Compose; Dart's `ButtonVariant.secondary` the same) is its constant's name, every other value as it is.
 */
const lookValue = (value) => (typeof value?.$enum === "string" ? value.$enum.split(".").pop() : value);

/**
 * The props that set a part's look, from what its instances were handed: an enum-like words prop (one the index lists from the
 * code's `cva(` block or union type, or one named like tone, variant or size) with at most `MOST_LOOKS` values, and every switch
 * that is not a state. `{ words: [key], switches: [key] }`, the naming props before the sizing ones.
 */
export function lookKeys(instances, declared = {}) {
  const values = new Map();
  const switches = new Set();
  for (const one of instances)
    for (const [key, given] of Object.entries(one.p ?? {})) {
      if (STATE_PROPS.test(key)) continue;
      const value = lookValue(given);
      if (typeof value === "boolean") switches.add(key);
      else if (typeof value === "string" && (Object.hasOwn(declared, key) || LOOK_WORDS.test(key))) (values.get(key) ?? values.set(key, new Set()).get(key)).add(value);
    }
  for (const key of Object.keys(declared)) if (!values.has(key) && !STATE_PROPS.test(key)) values.set(key, new Set());
  const kept = [...values.entries()].filter(([, seen]) => seen.size <= MOST_LOOKS).map(([key]) => key);
  return { words: [...kept.filter((key) => !SIZE_KEYS.test(key)), ...kept.filter((key) => SIZE_KEYS.test(key))], switches: [...switches].sort() };
}

/** Words an instance shows, and whether it shows an icon: its children's words and icons, and an icon handed as a prop. */
const shownWords = (one) => (one.c ?? []).filter((item) => typeof item === "string").join("").trim();
const hasIcon = (one) => (one.c ?? []).some((item) => item?.i) || Object.values(one.p ?? {}).some((value) => value?.$c);

/** The jobs whose words are their content: one drawn with an icon and no words is a look of its own (icon only). */
const WORDED_JOBS = ["button", "pill or badge"];

/** The look an instance has: each look prop's value (its default when left out), and the switches it turns on. */
function lookOf(one, keys, defaults, worded) {
  const look = {};
  for (const key of keys.words) {
    const value = lookValue(one.p?.[key]) ?? defaults[key];
    if (value !== undefined) look[key] = String(value);
  }
  for (const key of keys.switches) if (one.p?.[key] === true) look[key] = true;
  /* An icon with no words is its own look, unless the part has a switch that says so itself. */
  const saysIcon = keys.switches.some((key) => /iconOnly/i.test(key)) || Object.values(look).some((value) => /icon/i.test(String(value)));
  if (worded && !saysIcon && hasIcon(one) && !shownWords(one)) look.iconOnly = true;
  return look;
}

/** A look in plain words: "Secondary, small", "Label, danger", "Secondary, icon only"; "Default" when nothing tells it apart. */
export function variantName(look, keys, defaults = {}) {
  const said = [];
  const naming = keys.words.filter((key) => !SIZE_KEYS.test(key));
  for (const key of keys.words) {
    const value = look[key];
    if (value === undefined) continue;
    const sizing = SIZE_KEYS.test(key);
    /* The naming prop always says its value; any other only when it is not the one the part takes by default. */
    const usual = PLAIN_VALUES.has(value) || value === defaults[key];
    if (usual && (sizing || key !== naming[0])) continue;
    said.push(...String(value).split(/[-_]+/).map((part) => SIZE_WORDS[part] ?? words(part).toLowerCase()).filter(Boolean));
  }
  for (const [key, value] of Object.entries(look)) if (value === true) said.push(words(key).toLowerCase());
  const text = [...new Set(said)].join(", ");
  return text ? `${text[0].toUpperCase()}${text.slice(1)}` : "Default";
}

/** A screen is a desktop one when its picture is this wide: a variant's content and size come from one where there is one. */
const DESKTOP = 1024;

/** The state props a part's resting look has off: a toggle's or a tab's on state is a state, never its Default. */
const AT_REST_OFF = /^(?:pressed|selected|active|checked)$/;

/**
 * A part's variants from its instances on the screens (`use.handed`, the root component's own only): grouped by look (`lookOf`),
 * named (`variantName`), each with its screens, and the hand-over most of its instances got (at rest, and on a desktop screen,
 * when one has it) as its props, children and size. A part no screen handed anything is one Default variant, its boxes on the screens.
 * `[{ id, label, look, screens: [screen], props, children, size: { w, h }, from: { canvas, file, box } }]`, most screens first.
 */
export function partVariants(use, { text = null, declared = {}, job = "button" } = {}) {
  const own = (use.handed ?? []).filter((one) => one.name === use.part);
  const defaults = lookDefaults(text);
  const found = lookKeys(own, declared);
  /* A prop every instance gives the same value tells no variant apart: it names none. */
  const looks = own.map((one) => lookOf(one, found, defaults, WORDED_JOBS.includes(job)));
  const varies = (key) => new Set(looks.map((look) => String(look[key]))).size > 1;
  const keys = { words: found.words.filter(varies), switches: found.switches.filter(varies) };
  const groups = new Map();
  for (const [at, one] of own.entries()) {
    const look = Object.fromEntries(Object.entries(looks[at]).filter(([key]) => keys.words.includes(key) || keys.switches.includes(key) || (key === "iconOnly" && varies(key))));
    const key = JSON.stringify(Object.entries(look).sort());
    const group = groups.get(key) ?? groups.set(key, { look, screens: new Set(), handed: new Map() }).get(key);
    group.screens.add(one.screen);
    const sig = JSON.stringify([one.p ?? {}, one.c ?? []]);
    const had = group.handed.get(sig) ?? group.handed.set(sig, { one, n: 0, desktop: 0 }).get(sig);
    had.n += one.n ?? 1;
    if ((one.frame?.w ?? 0) >= DESKTOP) had.desktop += one.n ?? 1;
  }
  const picture = (screen) => use.pictures?.get(screen) ?? null;
  /* A variant is drawn at rest: an instance handed a state that is on (pressed, selected) is replayed only when none at rest was. */
  const atRest = (one) => !Object.entries(one.p ?? {}).some(([key, value]) => AT_REST_OFF.test(key) && value === true);
  const variants = [...groups.values()].map((group) => {
    const best = [...group.handed.values()].sort((a, b) => Number(atRest(b.one)) - Number(atRest(a.one)) || b.desktop - a.desktop || b.n - a.n)[0].one;
    const shown = picture(best.screen);
    return {
      label: variantName(group.look, keys, defaults),
      look: group.look,
      screens: [...group.screens].sort(),
      props: best.p ?? {},
      children: best.c ?? [],
      size: { w: best.b.w, h: best.b.h },
      /* With the look its instance was measured with on the live page (`l`, drawn-parts.mjs), which a cut cell shows: a plain
         app's class parts keep their own look path (cleanup.mjs `plainLooks`). */
      from: shown ? { canvas: shown.canvas, file: shown.file, box: best.b, ...(best.l && !isStylePart(use.part) ? { look: best.l } : {}) } : null,
      recorded: true,
    };
  });
  if (variants.length === 0) {
    /* Nothing handed: one variant, the part's biggest box on a desktop screen where there is one. */
    const placed = [...(use.on ?? new Map()).entries()]
      .map(([screen, boxes]) => ({ screen, box: boxes.reduce((a, b) => (b.w * b.h > a.w * a.h ? b : a)), shown: picture(screen) }))
      .filter((one) => one.shown)
      .sort((a, b) => Number((b.shown.frame?.w ?? 0) >= DESKTOP) - Number((a.shown.frame?.w ?? 0) >= DESKTOP) || b.box.w * b.box.h - a.box.w * a.box.h);
    const first = placed[0];
    variants.push({ label: "Default", look: {}, screens: [...(use.screens ?? [])].sort(), props: {}, children: [], size: first ? { w: first.box.w, h: first.box.h } : null, from: first ? { canvas: first.shown.canvas, file: first.shown.file, box: first.box } : null });
  }
  variants.sort((a, b) => b.screens.length - a.screens.length || a.label.localeCompare(b.label));
  const ids = new Set();
  for (const one of variants) {
    let id = slug(one.label);
    for (let n = 2; ids.has(id); n += 1) id = `${slug(one.label)}-${n}`;
    ids.add(id);
    one.id = id;
  }
  return variants;
}

/**
 * The states a part has, as columns: Default always; for a control a person points at, Hover and Focus; Disabled when its code
 * or its screens take `disabled`; Busy when they take `busy`, `loading` or the like (that prop is `busy`). Read in the part's own
 * file and the files it imports, so a kit button passing every prop on to the library's button has the library's states.
 */
export function statesOf(job, texts, handedKeys = new Set()) {
  if (!REPLAYED_JOBS.includes(job)) return { columns: ["default"], busy: null };
  const code = texts.filter(Boolean).join("\n");
  const columns = ["default"];
  if (POINTED_JOBS.includes(job)) columns.push("hover", "focus");
  if (handedKeys.has("disabled") || /\bdisabled\b/.test(code)) columns.push("disabled");
  const busy = BUSY_PROPS.find((prop) => handedKeys.has(prop) || new RegExp(`\\b${prop}\\b`).test(code)) ?? null;
  if (busy) columns.push("busy");
  return { columns, busy };
}

/**
 * A variant drawn again needs what the screens handed it (`recorded`: a part no screen handed anything is never drawn with made-up
 * content) and every component it was handed found: children that are only words and icons, never `asChild`.
 */
const replayable = (variant) => variant.recorded && !variant.props.asChild && !variant.children.some((item) => item?.x);

/**
 * Where a component is imported from, by name (an icon): the specifier a project file that imports it uses, as the generated file
 * writes it (`fileFrom` for a project file, a package's name as is). Null when no project file imports it.
 */
export function importOfName(index, name, readFile, fileFrom) {
  for (const file of Object.keys(index.components ?? {})) {
    if (file.split("/").includes("node_modules")) continue;
    const text = readFile(file);
    if (!text || !text.includes(name)) continue;
    for (const m of text.matchAll(/import\s+(?:type\s+)?(?:\w+\s*,\s*)?\{([^}]*)\}\s*from\s*["']([^"']+)["']/g)) {
      if (!m[1].split(",").some((one) => one.trim().split(/\s+as\s+/)[0] === name)) continue;
      const specifier = m[2];
      if (!specifier.startsWith(".")) return specifier;
      const target = path.posix.normalize(path.posix.join(path.posix.dirname(file), specifier));
      const found = Object.keys(index.components).find((one) => one.replace(/\.[a-z]+$/i, "") === target || one.replace(/\/index\.[a-z]+$/i, "") === target);
      return found ? fileFrom(found) : null;
    }
  }
  return null;
}

/**
 * The sets of the chosen parts (`sharedDrawn`, each with its `use`): `{ id, name, group, source, part, exported, importPath, job,
 * screens, columns, busy, variants, icons }`, each variant marked `replay` when the app draws it again, else cut from its screen.
 * With no chosen parts (no screen records what it draws yet), none.
 *
 * `specimen` (`specimenOf`) changes two things. "native": a part is drawn again whatever its file's language, from what the
 * platform's own specimen finds for it (its preview, a call site), so no recorded hand-over is needed and no TypeScript export
 * is read; `importPath` is null (the adapter writes its own import from `source`), the columns are the phone's
 * (`deviceStatesOf` for `platform`) and `note` says what it leaves out. "cuts": nothing is drawn again; each variant is its
 * screen's picture, its columns those the capture takes in place.
 */
export function setsFor(index, { fileFrom, readFile = () => null, drawn = null, specimen = "next-route", platform = null, touchOnly = false }) {
  if (specimen === "native" || specimen === "cuts") return phoneOrCutSets(index, { readFile, drawn, specimen, platform, touchOnly });
  if (!drawn) return [];
  const ids = new Set();
  const sets = [];
  const icons = new Map();
  const iconFrom = (name) => (icons.has(name) ? icons.get(name) : icons.set(name, importOfName(index, name, readFile, fileFrom)).get(name));
  for (const chosen of drawn) {
    const { file, part, local, job, label, use } = chosen;
    const entry = index.components[file];
    if (!entry) continue;
    const text = readFile(file);
    let id = slug(part);
    for (let n = 2; ids.has(id); n += 1) id = `${slug(part)}-${n}`;
    ids.add(id);
    const variants = use ? partVariants(use, { text, declared: entry.props ?? {}, job }) : [];
    const exported = local ? null : text === null ? "named" : exportKind(text, part, file);
    const importable = Boolean(exported) && !(text !== null && SERVER_ONLY.test(text));
    const replays = importable && REPLAYED_JOBS.includes(job);
    const handedKeys = new Set((use?.handed ?? []).filter((one) => one.name === part).flatMap((one) => Object.keys(one.p ?? {})));
    const { columns: stated, busy } = replays ? statesOf(job, [text, ...(entry.imports ?? []).slice(0, 6).map(readFile)], handedKeys) : { columns: ["default"], busy: null };
    /* A touch-only app's screens have no hover. */
    const columns = touchOnly ? stated.filter((one) => one !== "hover") : stated;
    const named = new Set();
    for (const variant of variants) {
      const needs = [...Object.values(variant.props).filter((value) => value?.$c).map((value) => value.$c), ...variant.children.filter((item) => item?.i).map((item) => item.i)];
      variant.replay = replays && replayable(variant) && needs.every((name) => iconFrom(name));
      if (variant.replay) for (const name of needs) named.add(name);
    }
    sets.push({
      id,
      name: label ?? words(part),
      group: JOBS[job] ?? OTHER,
      source: file,
      part,
      exported,
      importPath: importable ? fileFrom(file) : null,
      job,
      screens: chosen.screens,
      columns,
      busy,
      variants,
      icons: Object.fromEntries([...named].map((name) => [name, iconFrom(name)])),
    });
  }
  return sets;
}

/** The sets of a phone app's parts, or of parts cut from their screens (`setsFor` with `specimen` "native" or "cuts"). */
function phoneOrCutSets(index, { readFile, drawn, specimen, platform, touchOnly = false }) {
  if (!drawn) return [];
  const native = specimen === "native";
  const ids = new Set();
  const sets = [];
  for (const chosen of drawn) {
    const { file, part, local, job, label, use } = chosen;
    const entry = index.components[file];
    if (!entry) continue;
    const text = readFile(file);
    let id = slug(part);
    for (let n = 2; ids.has(id); n += 1) id = `${slug(part)}-${n}`;
    ids.add(id);
    const variants = use ? partVariants(use, { text, declared: entry.props ?? {}, job }) : [];
    /* A plain app's variants are its modifier classes, spelled out in the words its screens show; the variants of a base class
       (`reshapePlain`) are named by the words each always shows that the others do not. */
    if (isStylePart(part)) {
      const seen = [...(use?.labels?.keys() ?? []), ...saidOf(use ?? {})];
      for (const variant of variants) variant.label = plainVariantLabel(variant, seen);
      if (use?.members && !use.segments) {
        const words = ownWordsApart(use.members, label ?? "");
        for (const variant of variants) {
          const member = use.members.find((one) => variant.props?.[one.part.slice(1)] === true);
          const own = member ? words.get(member) : null;
          if (own) variant.label = `${own[0].toUpperCase()}${own.slice(1)}`;
        }
        const ids = new Set();
        for (const variant of variants) {
          let id = slug(variant.label);
          for (let n = 2; ids.has(id); n += 1) id = `${slug(variant.label)}-${n}`;
          ids.add(id);
          variant.id = id;
        }
      }
    }
    const handedKeys = new Set((use?.handed ?? []).filter((one) => one.name === part).flatMap((one) => Object.keys(one.p ?? {})));
    /* A part its file keeps to itself has no name the specimen can reach. */
    const exported = native && !local ? "named" : null;
    const replays = Boolean(exported) && REPLAYED_JOBS.includes(job);
    const states = replays
      ? deviceStatesOf(platform, job, [text, ...(entry.imports ?? []).slice(0, 6).map(readFile)], handedKeys)
      : { columns: native ? ["default"] : cutStatesOf(job, handedKeys, touchOnly), busy: null, note: null };
    for (const variant of variants) variant.replay = replays;
    sets.push({
      id,
      name: label ?? words(part),
      group: groupOf(job),
      source: file,
      part,
      exported,
      importPath: null,
      job,
      screens: chosen.screens,
      columns: states.columns,
      busy: states.busy,
      variants,
      icons: {},
      ...(states.note ? { note: states.note } : {}),
      ...(chosen.twin ? { twin: chosen.twin } : {}),
      /* A plain part made of other classes (a base class's variants, a bar's segments): the classes its screens record. */
      ...(isStylePart(part) && use?.members ? { classes: use.members.map((one) => one.part) } : {}),
      /* One class built two ways: the tag of this way, when it is not the class's first. */
      ...(isStylePart(part) && use?.form ? { form: use.form } : {}),
    });
  }
  return sets;
}

/**
 * The plan `system-capture.mjs` reads: every set, its columns and its variants, each with its screens and the picture it is cut from.
 * For a project that does not draw its parts on today's specimen page, `specimen` says how they are drawn and `registry` where the
 * adapter's specimen file is (under design-canvas/), and a set carries the `note` its platform gives; today's plan has neither.
 */
export function systemPlan(sets, { specimen = null, registry = null } = {}) {
  /* A native app's driver draws each part alone from the plan (`specimenOf` in drivers/contract.mjs), so its plan names each set's
     part and what each variant is handed; a web plan is left as it always was. */
  const native = specimen === "native";
  return {
    sets: sets.map((set) => ({
      id: set.id,
      name: set.name,
      group: set.group,
      source: set.source,
      /* A native app's driver draws the part by its name; a plain app's chip under a screen is its class (`systemChipName`). */
      ...((native && set.part) || (specimen === "cuts" && isStylePart(set.part)) ? { part: set.part } : {}),
      /* A plain app's part's job and, when it shared its name with another, what told them apart: the Cleanup tab reads both. */
      ...(specimen === "cuts" && isStylePart(set.part) ? { job: set.job ?? null, ...(set.twin ? { twin: set.twin } : {}), ...(set.classes ? { classes: set.classes } : {}), ...(set.form ? { form: set.form } : {}) } : {}),
      ...(set.code ? codePlanFields(set) : {}),
      columns: set.columns,
      variants: set.variants.map((one) => ({
        id: one.id,
        label: one.label,
        screens: one.screens,
        replay: Boolean(one.replay),
        /* Why the app does not draw it alone, when it was meant to (the platform's specimen reader says): cut from its screen. */
        ...(one.alone ? { alone: one.alone } : {}),
        size: one.size,
        from: one.from,
        ...(native ? { props: one.props ?? {} } : {}),
        ...iosVariantFields(one),
      })),
      ...(set.note ? { note: set.note } : {}),
      ...iosSetFields(set),
    })),
    ...(specimen && specimen !== "next-route" ? { specimen } : {}),
    ...(registry ? { registry } : {}),
  };
}

/* ------------------------------------------------------------------ the iPhone path (ios/catalog.mjs) */

/**
 * What an iPhone set read from the code carries into the plan beside the shared fields: its kind ("tokens" for a sheet of design
 * code, else the Swift kind), whether a person presses it (its Pressed column is taken held), and its stamp (what it is made of,
 * so only a set whose code changed is photographed again). Nothing for any other set.
 */
export function iosSetFields(set) {
  if (!set.kind) return {};
  return { kind: set.kind, ...(set.part ? { part: set.part } : {}), ...(set.pressable ? { pressable: true } : {}), ...(set.stamp ? { stamp: set.stamp } : {}) };
}
/** A token row's value as the code writes it and the comment beside it. Nothing for any other variant. */
export function iosVariantFields(variant) {
  return { ...(variant.value ? { value: variant.value } : {}), ...(variant.note ? { note: variant.note } : {}) };
}
/** The iPhone Design System from the code: its sets and what it says (ios/catalog.mjs `iosSystem`). */
export async function iosCodeSets({ root, canvasDir, settings, index, adapter, wrap = false }) {
  const { iosSystem } = await import("./ios/catalog.mjs");
  return iosSystem({ root, canvasDir, settings, index, adapter, wrap });
}

/**
 * Where each part of a plain app's Design System is drawn, written into every captured frame (`parts`, as a capture with the
 * Design System in place records it: `{ [set id]: boxes }`), from what the frames already recorded: a plain part is its class,
 * so its boxes are its class's boxes (its member classes' for a base class's variants, its segments' parent for a bar), read from
 * `drew`. No frame is photographed again. Returns the frames written. A plan with no plain part writes nothing.
 */
export function plainPartsInPlace(canvasDir) {
  let plan;
  try {
    plan = JSON.parse(readFileSync(planFile(canvasDir), "utf8"));
  } catch {
    return 0;
  }
  const sets = plan.specimen === "cuts" ? (plan.sets ?? []).filter((set) => isStylePart(set.part)) : [];
  if (sets.length === 0) return 0;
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
    for (const shot of shots) {
      if (!shot?.drew) continue;
      const parts = {};
      for (const set of sets) {
        const boxes = [];
        const add = (box) => {
          if (box && !boxes.some((one) => sameBox(one, box))) boxes.push({ x: box.x, y: box.y, w: box.w, h: box.h });
        };
        /* One class built two ways is two parts (`form`, the other way's tag): each takes only the boxes built its way. */
        const others = sets.filter((other) => other !== set && other.part === set.part && other.form).map((other) => other.form);
        const mine = (shape) => {
          const [bare, role] = String(shape.t).replace(/\]$/, "").split("[role=");
          const tag = CONTROL_ROLES.has(role) ? `${bare}[role=${role}]` : bare;
          return set.form ? tag === set.form : !others.includes(tag);
        };
        for (const cls of [set.part, ...(set.classes ?? [])]) {
          const record = shot.drew[cls];
          if (!record) continue;
          const shapes = record.shapes ?? [];
          if (shapes.length === 0) {
            if (cls === set.part) for (const box of record.boxes ?? []) add(box);
            continue;
          }
          for (const shape of shapes) {
            /* A bar's segment stands for the bar: its parent's box. */
            if (shape.u === set.part) add(shape.ub);
            /* A variant of a base class is drawn with that class beside it; the same class drawn elsewhere is another part. */
            else if (cls === set.part ? mine(shape) : String(shape.w ?? "").split(" ").includes(set.part.slice(1))) for (const at of shape.i ?? []) add(record.boxes?.[at]);
          }
        }
        if (boxes.length > 0) parts[set.id] = boxes;
      }
      shot.parts = parts;
      written += 1;
    }
    writeFileSync(file, `${JSON.stringify(manifest, null, 2)}\n`);
  }
  return written;
}

/**
 * A set the Design System capture keeps as last photographed (its code and plan unchanged since), with what the plan says of it
 * now: its name, group and, for a plain app's part, its class and job, so a part renamed in the plan is renamed on the tab without
 * being photographed again. Its pictures and stamps stay. A set whose plan says the same is returned as it was.
 */
export function keptWithPlan(kept, plan) {
  if (!kept || !plan) return kept;
  const out = { ...kept, name: plan.name, group: plan.group };
  if (plan.part) out.part = plan.part;
  if (plan.job) out.job = plan.job;
  if (plan.classes) out.classes = plan.classes;
  return JSON.stringify(out) === JSON.stringify(kept) ? kept : out;
}

/**
 * The files the Design System's plan is written as, `{ specimen, files: [{ file, text }], notes }` with absolute paths, nothing
 * written: today's `generated/system.tsx` and the plan, unless the project's adapter (`specimenOf`) draws its parts another way.
 * Then its `specimenSource(sets, { root, canvasDir, settings, adapter, plan })` gives the specimen registry (`{ file, text }`, the
 * file under design-canvas/, or null for none), which the plan names; a project whose parts are cut from their screens, or a phone
 * app with no registry to write (its driver draws each part), gets the plan alone. `notes` are what the platform leaves out.
 */
export async function generateSystem({ root, canvasDir, settings = {}, adapter = null, sets, code = null }) {
  const specimen = specimenOf(adapter);
  /* From the code: the plan also says what the code defines and what was left out, each with its reason (`codeFirstSets`). */
  const codeFacts = code ? { code: { counts: code.counts, left: code.left, frame: code.frame?.file ?? null, samples: codeSystem.SAMPLES_FILE.split(path.sep).join("/"), tokenFindings: code.tokenFindings ?? [] } } : {};
  const plan = (registry) => ({ file: planFile(canvasDir), text: `${JSON.stringify({ ...systemPlan(sets, { specimen, registry }), ...codeFacts }, null, 2)}\n` });
  const notes = [...new Set(sets.map((one) => one.note).filter(Boolean))];
  const ownSource = specimen !== "next-route" && specimen !== "cuts" && typeof adapter?.specimenSource === "function";
  if (!ownSource) {
    if (specimen === "cuts" || specimen === "native") return { specimen, files: [plan(null)], notes };
    return { specimen, files: [{ file: path.join(canvasDir, "generated", "system.tsx"), text: systemFile(sets) }, plan(null)], notes };
  }
  const given = await adapter.specimenSource(sets, { root, canvasDir, settings, adapter, plan: systemPlan(sets, { specimen }) });
  if (!given) return { specimen, files: [plan(null)], notes };
  /* A variant the registry could not draw alone (no preview, no call it can write without made-up content) is cut from its
     screen instead, and the plan says why, so a capture never waits on a cell that is not there. */
  for (const one of given.left ?? []) {
    if (one.state) continue;
    const variant = sets.find((set) => set.id === one.set)?.variants.find((each) => each.id === one.variant);
    if (variant?.replay) {
      variant.replay = false;
      variant.alone = one.why;
    }
  }
  const file = typeof given.file === "string" && given.file ? path.resolve(canvasDir, given.file) : null;
  const inside = file ? path.relative(root, file) : "..";
  if (inside.startsWith("..") || path.isAbsolute(inside))
    throw new Error(`the ${adapter.platform} adapter's specimen file ${JSON.stringify(given.file)} is outside the project, so nothing was written`);
  const registry = path.relative(canvasDir, file).split(path.sep).join("/");
  return { specimen, files: [{ file, text: String(given.text ?? "") }, plan(registry)], notes };
}

/** A recorded value as code: words and numbers as they are, an icon handed as a prop by the name it is imported under. */
const valueCode = (value, icon) =>
  value && typeof value === "object" && !Array.isArray(value) && value.$c ? icon(value.$c) : value && typeof value === "object" && value.$fn ? "() => {}" : JSON.stringify(value);

/** The sets the app draws (the ones with a variant it draws again) as the TypeScript file the project's system.tsx imports. */
export function systemFile(sets) {
  const drawnSets = sets.filter((set) => set.variants.some((one) => one.replay));
  const lines = [];
  /* Not type-checked: recorded props are what the screens passed, and a part that refuses them must show up as a cell that does
     not render (its picture is cut from the screen instead), never as a build that fails. */
  lines.push("// @ts-nocheck");
  lines.push("/* Written by design-canvas's system-generate.mjs from what the screens handed each part. Not edited by hand: a set that needs");
  lines.push("   more goes in design-canvas/project/system.tsx under the same id, which wins. */");
  lines.push('import type { SystemDeclaration } from "../core/system";');
  drawnSets.forEach((set, at) => {
    /* The code's Icons sheet imports each picture component; the tokens sheet imports nothing. */
    /* A part drawn through a caller imports that caller. */
    if (set.vias) for (const [n, one] of set.vias.entries()) lines.push(one.exported === "default" ? `import Via${at}x${n} from ${JSON.stringify(one.importPath)};` : `import { ${one.part} as Via${at}x${n} } from ${JSON.stringify(one.importPath)};`);
    if (set.pictures) for (const [n, one] of set.pictures.entries()) lines.push(one.exported === "default" ? `import Pic${at}x${n} from ${JSON.stringify(one.importPath)};` : `import { ${one.part} as Pic${at}x${n} } from ${JSON.stringify(one.importPath)};`);
    if (!set.importPath) return;
    lines.push(set.exported === "default" ? `import Part${at} from ${JSON.stringify(set.importPath)};` : `import { ${set.part} as Part${at} } from ${JSON.stringify(set.importPath)};`);
  });
  const iconIds = new Map();
  for (const set of drawnSets)
    for (const [name, from] of Object.entries(set.icons ?? {}))
      if (!iconIds.has(name)) {
        iconIds.set(name, `Icon${iconIds.size}`);
        lines.push(`import { ${name} as ${iconIds.get(name)} } from ${JSON.stringify(from)};`);
      }
  const icon = (name) => iconIds.get(name);
  lines.push("");
  lines.push("export const GENERATED: SystemDeclaration = {");
  lines.push("  sets: [");
  drawnSets.forEach((set, at) => {
    if (set.code) return lines.push(...codeSetLines(set, at, icon));
    const columns = set.columns.map((id) => STATES.find((one) => one.id === id));
    const state = [
      set.columns.includes("disabled") ? `column === "disabled" ? { disabled: true }` : null,
      set.busy ? `column === "busy" ? { ${JSON.stringify(set.busy)}: true }` : null,
    ].filter(Boolean);
    lines.push("    {");
    lines.push(`      id: ${JSON.stringify(set.id)},`);
    lines.push(`      name: ${JSON.stringify(set.name)},`);
    lines.push(`      group: ${JSON.stringify(set.group)},`);
    lines.push(`      source: ${JSON.stringify(set.source)},`);
    lines.push("      blocks: [");
    lines.push("        {");
    lines.push('          id: "variants",');
    lines.push('          title: "Variants",');
    lines.push(`          rows: ${JSON.stringify(set.variants.map((one) => ({ id: one.id, label: one.label, screens: one.screens.length })))},`);
    lines.push(`          columns: ${JSON.stringify(columns)},`);
    lines.push("          render: (row, column) => {");
    lines.push(`            const state = ${state.length > 0 ? `${state.join(" : ")} : {}` : "{}"};`);
    lines.push("            switch (row) {");
    for (const one of set.variants.filter((variant) => variant.replay)) {
      const props = Object.entries(one.props)
        .filter(([key]) => key !== "disabled" && key !== "autoFocus" && !BUSY_PROPS.includes(key))
        .map(([key, value]) => `${JSON.stringify(key)}: ${valueCode(value, icon)}`);
      const children = one.children
        .map((item) => (typeof item === "string" ? `{${JSON.stringify(item)}}` : `<${icon(item.i)}${item.k ? ` className=${JSON.stringify(item.k)}` : ""} />`))
        .join("");
      const open = `<Part${at} {...({ ${props.join(", ")} } as Record<string, never>)} {...(state as Record<string, never>)}`;
      lines.push(`              case ${JSON.stringify(one.id)}:`);
      lines.push(`                return ${children ? `${open}>${children}</Part${at}>` : `${open} />`};`);
    }
    lines.push("              default:");
    lines.push("                return null;");
    lines.push("            }");
    lines.push("          },");
    lines.push("        },");
    lines.push("      ],");
    lines.push("    },");
  });
  lines.push("  ],");
  lines.push("};");
  return `${lines.join("\n")}\n`;
}

/* ------------------------------------------------------------------ the Design System from the code (code-system.mjs) */

/** Every column a set of the code can have, in reading order: its label and the state the capture forces. */
export const CODE_COLUMNS = [
  { id: "default", label: "Default" },
  ...codeSystem.POINTED_STATES,
  ...codeSystem.STATE_COLUMNS.map(({ id, label }) => ({ id, label })),
  { id: "empty", label: "Empty" },
];

/** One set of the code as the specimen file writes it: its rows, its columns, the props each column sets, and what each row draws. */
export function codeSetLines(set, at, icon) {
  const lines = [];
  const columns = set.columns.map((id) => CODE_COLUMNS.find((one) => one.id === id)).filter(Boolean);
  lines.push("    {");
  lines.push(`      id: ${JSON.stringify(set.id)},`);
  lines.push(`      name: ${JSON.stringify(set.name)},`);
  lines.push(`      group: ${JSON.stringify(set.group)},`);
  lines.push(`      source: ${JSON.stringify(set.source)},`);
  lines.push("      blocks: [");
  lines.push("        {");
  lines.push('          id: "variants",');
  lines.push('          title: "Variants",');
  /* A token's row carries its value and note: the page draws Foundations from them. */
  const rowsOf = set.tokenRows ?? set.variants.map((one) => ({ id: one.id, label: one.label, screens: one.screens.length }));
  lines.push(`          rows: ${JSON.stringify(rowsOf)},`);
  lines.push(`          columns: ${JSON.stringify(columns)},`);
  if (set.overlay) lines.push(`          overlay: ${JSON.stringify(set.overlay)},`);
  lines.push("          render: (row, column) => {");
  lines.push(`            const state = (${JSON.stringify(set.stateProps ?? {})} as Record<string, Record<string, unknown>>)[column] ?? {};`);
  lines.push("            switch (row) {");
  for (const [n, one] of set.variants.entries()) {
    lines.push(`              case ${JSON.stringify(one.id)}:`);
    if (set.pictures) {
      lines.push(`                return column === "default" ? <Pic${at}x${n} /> : null;`);
      continue;
    }
    if (set.tokenCell) {
      lines.push(`                return ${n === 0 ? `column === "default" ? ${codeSystem.tokenCellCode(set.tokenCell.kind, set.tokenCell.tokens)} : null` : "null"};`);
      continue;
    }
    if (set.tokens) {
      lines.push(`                return column === "default" ? ${codeSystem.tokenCellCode(set.tokenKinds?.[one.id] ?? one.id, set.tokens[one.id] ?? [])} : null;`);
      continue;
    }
    if (one.via) {
      const n = set.vias.findIndex((via) => via.file === one.via.file && via.part === one.via.part);
      lines.push(`                return column === "default" ? <Via${at}x${n} /> : null;`);
      continue;
    }
    const props = Object.entries(one.props ?? {}).map(([key, value]) => `${JSON.stringify(key)}: ${codeSystem.sampleCode(value, icon)}`);
    const children = (one.children ?? [])
      .map((item) => (typeof item === "string" ? `{${JSON.stringify(item)}}` : item?.i && icon(item.i) ? `<${icon(item.i)}${item.k ? ` className=${JSON.stringify(item.k)}` : ""} />` : ""))
      .join("");
    const open = `<Part${at} {...({ ${props.join(", ")} } as Record<string, never>)} {...(state as Record<string, never>)}`;
    const drawn = children ? `${open}>${children}</Part${at}>` : `${open} />`;
    /* Several siblings (a fragment) laid out as on a page: one under the other, filling the width it is drawn at. */
    lines.push(`                return ${set.column ? `<div style={{ display: "flex", flexDirection: "column", width: "100%" }}>${drawn}</div>` : drawn};`);
  }
  lines.push("              default:");
  lines.push("                return null;");
  lines.push("            }");
  lines.push("          },");
  lines.push("        },");
  lines.push("      ],");
  lines.push("    },");
  return lines;
}

/** What the plan carries of a set of the code, beside every set's fields: what the sheet and the Cleanup tab read. */
export function codePlanFields(set) {
  return {
    fromCode: true,
    component: set.part ?? null,
    job: set.job ?? null,
    drawn: set.drawn,
    ...(set.does ? { does: set.does } : {}),
    ...(set.root ? { root: set.root } : {}),
    ...(set.needs ? { needs: set.needs } : {}),
    ...(set.more ? { more: set.more } : {}),
    ...(set.codeNote ? { codeNote: set.codeNote } : {}),
    ...(set.stateProps && Object.keys(set.stateProps).length ? { stateProps: set.stateProps } : {}),
    /* The files a sheet of many parts is made of (the Icons sheet's pictures, the tokens' stylesheets): what its stamp reads. */
    ...(set.reaches ? { reaches: set.reaches } : {}),
    ...(set.sameItem ? { sameItem: set.sameItem } : {}),
    ...(set.misnamed ? { misnamed: set.misnamed } : {}),
    /* A set of design tokens is data the page draws (Foundations): its kind and its rows, each token's name, value and note. */
    ...(set.kind === "tokens" ? { kind: "tokens", tokenRows: set.tokenRows } : {}),
    variantsBy: set.kind === "tokens" ? null : set.variants.slice(1).length > 0 ? "props" : null,
  };
}

/**
 * The Design System from the code, for a web app whose parts are drawn on the specimen page: every part the code defines with its
 * kept samples (`codeSystem.codeSets`), the screens giving only where each is used and real content. Writes the kept samples
 * (project/samples.json) and the frame the specimen is drawn inside (generated/system-frame.tsx), and returns
 * `{ sets, left, counts, frame, samples: { written, kept, dropped }, ms }`. `limit` takes the first parts only (a timing).
 */
export function codeFirstSets({ root, canvasDir, index, readFile, fileFrom, leftOut = () => false, routeExts = [], limit = null }) {
  const started = Date.now();
  const read = shotsOf(canvasDir, { scope: "all" });
  /* Today's app only: never an exploration's canvas or an option page's frame (cleanup.mjs `todaysAppShot`). */
  const explored = explorationCanvases(canvasDir);
  read.shots = read.shots.filter((shot) => todaysAppShot(shot, explored));
  const drawn = read.shots.some((shot) => shot.drew) ? drawnUses(index, read.shots, { readFile, leftOut, routeExts }) : { uses: new Map() };
  const icons = new Map();
  const iconFrom = (name) => (icons.has(name) ? icons.get(name) : icons.set(name, importOfName(index, name, readFile, fileFrom)).get(name));
  const appDir = ["src/app", "app"].find((one) => existsSync(path.join(root, one))) ?? null;
  const stylesheets = codeSystem.rootStylesheets(root, appDir);
  const tokens = codeSystem.designTokens(stylesheets);
  const kept = codeSystem.readSamples(canvasDir);
  const built = codeSystem.codeSets(index, {
    readFile,
    uses: drawn.uses,
    isRoute: (file) => isRouteFile(file, routeExts),
    leftOut,
    kept,
    tokens,
    limit,
    urlPool: codeSystem.addressPool(read.shots),
    helpers: {
      exportKind,
      fileFrom,
      iconFrom,
      jobs: JOBS,
      jobOf: (file, part) => codeJob(index, file, part, readFile) ?? jobOf(part),
      rootOf: (file, part) => rootElement(readFile(file), part),
      definitionOf: (file, part) => definitionOf(readFile(file), part),
      variantsOf: (use, file, part, job) => partVariants(use, { text: readFile(file), declared: index.components[file]?.props ?? {}, job }),
      label: (use, part, job) => (use ? partLabel(use, job) : screenName(part)),
    },
  });
  /* One item built twice (the same row drawn by two parts in one column, with one look): both are named by what the item is,
     grouped with it, and the Cleanup tab offers to make them one part (cleanup.mjs `codeItems`). */
  const byId = new Map(built.sets.map((set) => [set.id, set]));
  const twins = codeSystem.sameItems(built.sets.filter((set) => set.part).map((set) => ({ id: set.id, component: set.part, source: set.source, name: set.name })), read.shots);
  for (const pair of twins)
    for (const id of pair.ids) {
      const set = byId.get(id);
      const other = byId.get(pair.ids.find((one) => one !== id));
      if (!set || !other || set.sameItem) continue;
      set.sameItem = { with: other.id, name: other.name, where: pair.where, screens: pair.screens, ...(pair.as ? { as: pair.as } : {}), ...(pair.examples?.length ? { examples: pair.examples } : {}) };
      if (pair.as) set.group = codeSystem.NAVIGATION_GROUP;
    }
  for (const set of built.sets) {
    const misnamed = codeSystem.misnamedOf(set, jobOf(set.part ?? ""));
    if (misnamed) set.misnamed = misnamed;
  }
  for (const set of built.sets) {
    if (set.pictures) set.reaches = set.pictures.map((one) => one.file);
    if (set.tokens) set.reaches = codeSystem.rootStylesheets(root, appDir).map((file) => path.relative(root, file).split(path.sep).join("/"));
  }
  const merged = codeSystem.mergeSamples(limit ? { parts: { ...kept.parts } } : kept, limit ? { ...kept.parts, ...built.fresh } : built.fresh);
  /* A project whose code defines nothing to draw gets no files at all. */
  if (built.sets.length === 0) return { sets: [], left: built.left, counts: built.counts, frame: null, samples: { written: 0, kept: 0, dropped: 0 }, ms: Date.now() - started };
  const samplesAt = path.join(canvasDir, codeSystem.SAMPLES_FILE);
  const samplesText = `${JSON.stringify(merged.samples, null, 2)}\n`;
  mkdirSync(path.dirname(samplesAt), { recursive: true });
  if (!existsSync(samplesAt) || readFileSync(samplesAt, "utf8") !== samplesText) writeFileSync(samplesAt, samplesText);
  const frame = codeSystem.specimenFrame(root, appDir);
  const frameAt = path.join(canvasDir, "generated", "system-frame.tsx");
  const frameFrom = (file) => {
    const rel = path.relative(path.dirname(frameAt), path.join(root, file)).replace(/\.(tsx|ts|jsx|js)$/, "").split(path.sep).join("/");
    return rel.startsWith(".") ? rel : `./${rel}`;
  };
  const frameText = codeSystem.frameFile(frame, frameFrom);
  mkdirSync(path.dirname(frameAt), { recursive: true });
  if (!existsSync(frameAt) || readFileSync(frameAt, "utf8") !== frameText) writeFileSync(frameAt, frameText);
  /* The design code's problems, for the Cleanup on every run (code-system.mjs `tokenFindings`). */
  const tokenFindings = codeSystem.tokenFindings(tokens, { root, sources: codeSystem.projectSources(root), stylesheets });
  return { sets: built.sets, left: built.left, counts: built.counts, frame, tokenFindings, samples: { written: merged.written.length, kept: merged.kept, dropped: merged.dropped.length }, ms: Date.now() - started };
}

/**
 * Where each part of the code is drawn, written into every captured frame (`parts`, `{ [set id]: boxes }`), from what the frames
 * already recorded (`drew`: every component that drew what, on every capture): no frame is photographed again. The chips under a
 * screen and each part's Where It's Used read these. Returns the frames written; a plan with no part of the code writes nothing.
 */
export function codePartsInPlace(canvasDir) {
  let plan;
  try {
    plan = JSON.parse(readFileSync(planFile(canvasDir), "utf8"));
  } catch {
    return 0;
  }
  const sets = (plan.sets ?? []).filter((set) => set.fromCode && set.component);
  if (sets.length === 0) return 0;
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
      for (const set of sets) {
        const record = shot.drew[set.component];
        if (!record) continue;
        const mine = record.file === set.source ? record.boxes ?? [] : (record.writers ?? []).filter((one) => one.from === set.source).flatMap((one) => one.boxes ?? []);
        const fromFiles = !record.file && (record.files ?? []).includes(set.source) && !(record.writers ?? []).length ? record.boxes ?? [] : [];
        const boxes = [];
        for (const box of [...mine, ...fromFiles]) if (box && box.w > 0 && box.h > 0 && !boxes.some((one) => sameBox(one, box))) boxes.push({ x: box.x, y: box.y, w: box.w, h: box.h });
        if (boxes.length > 0) parts[set.id] = boxes;
      }
      if (JSON.stringify(shot.parts ?? null) !== JSON.stringify(parts)) {
        shot.parts = parts;
        changed = true;
      }
      written += 1;
    }
    if (changed) writeFileSync(file, `${JSON.stringify(manifest, null, 2)}\n`);
  }
  return written;
}

/** Where the plan for the capture is written: every part, its columns and its variants (`systemPlan`). */
export const planFile = (canvasDir) => path.join(canvasDir, "generated", "system-plan.json");

/** The two lines that take the generated sets into a project's own system file, added once at its end. Returns whether it changed. */
export const TAKE_LINES = `
/* The sets written from the code (system-generate.mjs); a set declared above with the same id wins. */
import { GENERATED } from "../generated/system";
SYSTEM.sets.push(...GENERATED.sets.filter((one) => !SYSTEM.sets.some((own) => own.id === one.id)));
`;
export function takeGenerated(systemFile, { starter = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "stubs", "project-system.starter.tsx") } = {}) {
  /* A project with no system file of its own gets the starter, so the generated sets are never written for nothing: without it the
     specimen page has no declaration to import, is never installed, and nothing can be photographed. */
  if (!existsSync(systemFile)) {
    if (!existsSync(starter)) return false;
    mkdirSync(path.dirname(systemFile), { recursive: true });
    writeFileSync(systemFile, readFileSync(starter, "utf8"));
  }
  const text = readFileSync(systemFile, "utf8");
  if (text.includes("generated/system")) return false;
  writeFileSync(systemFile, `${text.trimEnd()}\n${TAKE_LINES}`);
  return true;
}

/* Run directly, the skill's link resolved: the path node was given may be the link (~/.claude/skills/design-canvas). */
const runDirectly = (() => {
  try {
    return Boolean(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
})();
/**
 * The tab on hold: `--later` writes `design-canvas/project/system-later.txt`, and while it is there no run writes, photographs
 * or checks it, not even `snap.mjs --system-scope`. `--now` takes the hold away. Without a hold the tab is still built only when
 * asked (`systemWork` in snap.mjs). Returns the file's text, or null when there is no hold.
 */
export const systemLaterFile = (canvasDir) => path.join(canvasDir, "project", "system-later.txt");
export function systemLater(canvasDir) {
  try {
    return readFileSync(systemLaterFile(canvasDir), "utf8").trim() || null;
  } catch {
    return null;
  }
}

/**
 * The Design System's check verdict: what `check-canvas.mjs --canvas design-system` said last, kept in
 * `design-canvas/rounds/system-check.json` with the `builtAt` of the pictures it judged, so a run that did not check (an
 * exploration round while the first build photographs in the background) reads it, and a passed check is not run again until the
 * pictures change. `{ checkedAt, builtAt, ok, verdict, failures }`.
 */
export const systemCheckFile = (canvasDir) => path.join(canvasDir, "rounds", "system-check.json");
export function readSystemCheck(canvasDir) {
  try {
    return JSON.parse(readFileSync(systemCheckFile(canvasDir), "utf8"));
  } catch {
    return null;
  }
}
/** When the Design System's pictures were written, from their manifest; null with none. */
export function systemBuiltAt(canvasDir) {
  try {
    return JSON.parse(readFileSync(path.join(canvasDir, "shots", "_system", "manifest.json"), "utf8")).builtAt ?? null;
  } catch {
    return null;
  }
}
/** A check's exit and output, kept as the verdict on the pictures written at `builtAt`. Returns the verdict. */
export function recordSystemCheck(canvasDir, { status, output, builtAt }) {
  const lines = String(output ?? "").split("\n");
  const from = lines.findIndex((line) => /^\d+ FAILURE\(S\):/.test(line.trim()));
  const listed = from === -1 ? [] : lines.slice(from + 1).filter((line) => /^\s+- /.test(line)).map((line) => line.trim().replace(/^- /, ""));
  const verdict = lines.map((line) => line.trim()).filter(Boolean).at(-1) ?? `exit ${status}`;
  const record = { checkedAt: new Date().toISOString(), builtAt, ok: status === 0, verdict, failures: status === 0 ? [] : listed.length > 0 ? listed : [verdict] };
  mkdirSync(path.dirname(systemCheckFile(canvasDir)), { recursive: true });
  writeFileSync(systemCheckFile(canvasDir), `${JSON.stringify(record, null, 2)}\n`);
  return record;
}
/** The last verdict when it still speaks for the pictures: it passed, on the pictures there are now. A failed one is checked again. */
export function passedSystemCheck(canvasDir) {
  const last = readSystemCheck(canvasDir);
  const builtAt = systemBuiltAt(canvasDir);
  return last?.ok && builtAt && last.builtAt === builtAt ? last : null;
}

/* ------------------------------------------------------------------ the scope, and what it costs */

/**
 * The scope the reviewer chose for the Design System, kept beside the project's declarations so every later run builds the same
 * one: `{ scope: "canvas" | "all", canvases: [slug] }`, or null before anyone chose.
 */
export const systemScopeFile = (canvasDir) => path.join(canvasDir, "project", "system-scope.json");
export function readSystemScope(canvasDir) {
  try {
    const saved = JSON.parse(readFileSync(systemScopeFile(canvasDir), "utf8"));
    return ["canvas", "all"].includes(saved?.scope) ? { scope: saved.scope, canvases: Array.isArray(saved.canvases) ? saved.canvases : [] } : null;
  } catch {
    return null;
  }
}
export function writeSystemScope(canvasDir, { scope, canvases }) {
  mkdirSync(path.dirname(systemScopeFile(canvasDir)), { recursive: true });
  writeFileSync(systemScopeFile(canvasDir), `${JSON.stringify({ scope, canvases: scope === "all" ? [] : canvases }, null, 2)}\n`);
}

/**
 * How long things took in this project, as snap.mjs measured them: `rounds/<kind>-timing.json`, `{ count, ms, at }`, for
 * "system" (photographing `count` Design System parts) and "capture" (capturing `count` frames).
 */
export const timingFile = (canvasDir, kind) => path.join(canvasDir, "rounds", `${kind}-timing.json`);
export function recordTiming(canvasDir, kind, { count, ms }) {
  if (!(count > 0) || !(ms > 0)) return;
  mkdirSync(path.dirname(timingFile(canvasDir, kind)), { recursive: true });
  writeFileSync(timingFile(canvasDir, kind), `${JSON.stringify({ count, ms, at: new Date().toISOString() }, null, 2)}\n`);
}
const readTiming = (canvasDir, kind) => {
  try {
    const one = JSON.parse(readFileSync(timingFile(canvasDir, kind), "utf8"));
    return one.count > 0 && one.ms > 0 ? one : null;
  } catch {
    return null;
  }
};

/**
 * The time `parts` parts take to build, from this project's own measurements: the last Design System build's time per part,
 * else the last screen capture's time per frame (a part's pictures are taken as a frame's are). `{ seconds, from }`, or null
 * before either was measured.
 */
export function buildSeconds(canvasDir, parts) {
  const system = readTiming(canvasDir, "system");
  if (system) return { seconds: Math.round((parts * system.ms) / system.count / 1000), from: `the last Design System build here: ${system.count} parts in ${Math.round(system.ms / 1000)}s` };
  const capture = readTiming(canvasDir, "capture");
  if (capture) return { seconds: Math.round((parts * capture.ms) / capture.count / 1000), from: `the last screen capture here: ${capture.count} frames in ${Math.round(capture.ms / 1000)}s, a part taking as long as a frame` };
  return null;
}

/** A time in the words the question uses. */
export function aboutTime(seconds) {
  if (seconds === null || seconds === undefined) return "time not measured yet";
  if (seconds < 50) return "under a minute";
  const minutes = Math.max(1, Math.round(seconds / 60));
  return `about ${minutes} minute${minutes === 1 ? "" : "s"}`;
}

/**
 * The parts a scope holds: `{ scope, slugs, screens, recorded, parts, from, libs }`. `parts` is what the screens recorded drawing
 * (`sharedDrawn`, `from: "drawn"`). An iPhone app passes `screenParts` (`swiftScreenParts` in ios/specimens.mjs), which chooses
 * them from its Swift index: placed by the boxes its screens recorded for the wrapped parts (`from: "drawn"`, `unseen` naming the
 * candidates no screen drew), else from the Swift files the screens are made of (`from: "screens"`) or the files that call parts
 * (`from: "files"`); else `parts` is null.
 * `libs` names the library components the screens draw that no project file holds.
 */
export function chooseParts(canvasDir, index, { scope = "canvas", canvases = [], leftOut = () => false, readFile = () => null, routeExts = [], screenParts = null } = {}) {
  const read = shotsOf(canvasDir, { scope, canvases });
  const recorded = read.shots.filter((shot) => shot.drew).length;
  /* An iPhone app's parts are its Swift index's, placed by the boxes its screens recorded (ios/specimens.mjs), never read as a
     web page's records. */
  if (typeof screenParts === "function") {
    const parts = screenParts(index, canvasDir, read.slugs);
    return {
      scope: read.scope,
      slugs: read.slugs,
      /* Placed, the screens are the ones that say where the parts sit; one taken before (no longer declared) counts for nothing. */
      screens: parts?.placed ? parts.placedScreens : read.shots.length,
      recorded: parts?.placedScreens ?? 0,
      parts,
      unseen: parts?.unseen ?? [],
      from: parts ? (parts.placed ? "drawn" : parts.some((one) => one.from === "files") ? "files" : "screens") : null,
      libs: [],
    };
  }
  /* A wrapper takes the box only when it can be a part on its own terms (no plumbing, no one-job dialog): read from a first pass
     over what was drawn, then the parts are chosen once with those wrappers. */
  const first = drawnUses(index, read.shots, { readFile, leftOut, routeExts });
  const wrappers = recorded > 0 ? eligibleWrappers(index, first.uses, { leftOut, readFile, routeExts }) : null;
  const drawn = wrappers ? drawnUses(index, read.shots, { readFile, leftOut, kept: wrappers, routeExts }) : first;
  const fromCode = recorded > 0 || typeof screenParts !== "function" ? null : screenParts(index, canvasDir, read.slugs);
  const parts = recorded > 0 ? sharedDrawn(index, reshapePlain(drawn.uses), { leftOut, readFile, routeExts }) : fromCode;
  const { libs } = drawn;
  return {
    scope: read.scope,
    slugs: read.slugs,
    screens: read.shots.length,
    recorded,
    parts,
    from: recorded > 0 ? "drawn" : fromCode ? (fromCode.some((one) => one.from === "files") ? "files" : "screens") : null,
    libs: [...libs].map(([name, screens]) => ({ name, screens: screens.size })).sort((a, b) => b.screens - a.screens),
  };
}

/**
 * Both answers to the scope question, measured: this canvas's parts and every canvas's, each with its time (`buildSeconds`),
 * and how many of the app's pages the canvases hold (`pages`: `{ app, held }`), since a page on no canvas is in neither.
 */
export function scopeEstimate(root, canvasDir, index, { canvases = [], leftOut = () => false, readFile = () => null, routeExts = stackFacts(root).sourceExts, screenParts = null, adapter = null } = {}) {
  const one = chooseParts(canvasDir, index, { scope: "canvas", canvases, leftOut, readFile, routeExts, screenParts });
  /* The same canvases either way (a project of one canvas): chosen once. */
  const every = canvasesWithShots(canvasDir);
  const all = one.slugs.length === every.length ? { ...one, scope: "all" } : chooseParts(canvasDir, index, { scope: "all", leftOut, readFile, routeExts, screenParts });
  /* The app's pages as its platform adapter lists them (a plain app's served .html files), else the Next routes. */
  const table = routeTable(root, { adapter });
  const held = new Set(shotsOf(canvasDir, { scope: "all" }).shots.map((shot) => (shot.url ? sourceOf(table, shot.url) : null)).filter(Boolean));
  /* Every chosen part becomes a set: a sheet of states the app draws, or its pictures cut from the screens. */
  const timed = (choice) => {
    const count = choice.parts ? choice.parts.length : null;
    return { ...choice, count, time: count === null ? null : buildSeconds(canvasDir, count) };
  };
  return { canvas: timed(one), all: timed(all), pages: { app: new Set(table.map((page) => page.file)).size, held: held.size } };
}

/** The estimate as lines, the question's numbers first. */
export function estimateLines(estimate) {
  const line = (label, choice) =>
    choice.parts
      ? `  ${label} (${choice.slugs.join(", ") || "none"}, ${choice.screens} screens): about ${choice.count} parts, ${aboutTime(choice.time?.seconds)}` +
        (choice.from === "drawn" && choice.recorded < choice.screens ? `; ${choice.screens - choice.recorded} screens record nothing yet (captured before they recorded what they draw: capture them with --all)` : "") +
        (choice.from === "screens" || choice.from === "files" ? `; ${chosenFrom(choice)}` : "")
      : `  ${label} (${choice.slugs.join(", ") || "none"}): no captured screen records what it draws yet, so nothing to count: capture the screens first (capture.mjs --all)`;
  const timedBy = estimate.canvas.time?.from ?? estimate.all.time?.from;
  /* One canvas, or canvases that all hold the same screens: the two scopes are one, so there is nothing to ask. */
  if (sameScopes(estimate)) {
    const all = estimate.all;
    return [
      `the Design System: both scopes hold the same screens (${all.slugs.join(", ") || "none"}, ${all.screens} screens), so there is no scope to ask about: ` +
        `build it with snap.mjs --system-scope all and say one line, "Building the Design System from all ${all.screens} screens of the app"`,
      all.parts ? `  about ${all.count} parts, ${aboutTime(all.time?.seconds)}` : "  no captured screen records what it draws yet: the snap captures them first",
      `  times from ${timedBy ?? "nothing measured yet in this project: snap.mjs measures them"}`,
      `  the app has ${estimate.pages.app} page${estimate.pages.app === 1 ? "" : "s"}; the canvases hold ${estimate.pages.held} of them${estimate.pages.held < estimate.pages.app ? ": to put more of the app in the Design System, put more of the app on a canvas" : ""}`,
    ];
  }
  return [
    "the Design System, by scope:",
    /* With no canvas named, the canvas scope reads every canvas (`shotsOf`), so it has no number of its own. */
    estimate.canvas.scope === "all" ? "  this canvas: none named, so there is no number for it (--canvas <slug>)" : line("this canvas", estimate.canvas),
    line("every canvas", estimate.all),
    `  times from ${timedBy ?? "nothing measured yet in this project: snap.mjs measures them"}`,
    `  the app has ${estimate.pages.app} page${estimate.pages.app === 1 ? "" : "s"}; the canvases hold ${estimate.pages.held} of them${estimate.pages.held < estimate.pages.app ? ": to put more of the app in the Design System, put more of the app on a canvas" : ""}`,
  ];
}

/**
 * Whether the two scopes are one: this canvas holds every canvas (or none is named and there is only one), or both choose the same
 * screens and the same parts.
 */
export function sameScopes(estimate) {
  const { canvas, all } = estimate;
  /* With none named, the canvas scope reads every canvas (`shotsOf`), so it matches every canvas by construction: one only when
     there is a single canvas. */
  if (canvas.scope === "all") return (all.slugs ?? []).length <= 1;
  if (JSON.stringify([...(canvas.slugs ?? [])].sort()) === JSON.stringify([...(all.slugs ?? [])].sort())) return true;
  const keys = (choice) => JSON.stringify((choice.parts ?? []).map((one) => `${one.file}#${one.part}`).sort());
  return canvas.screens === all.screens && keys(canvas) === keys(all);
}

/** Where a choice's parts came from, in words: what the screens drew, or the code they are made of. */
export function chosenFrom(choice) {
  const from = `${choice.scope === "all" ? "every canvas" : "this canvas"} (${choice.slugs.join(", ") || "none"})`;
  if (choice.from === "screens") return `chosen from the files the screens of ${from} are made of (no screen records yet where the parts sit): a shared part is used on ${SHARED_BY_SCREENS} or more screens or called from ${SHARED_BY_SCREENS} or more files`;
  if (choice.from === "files")
    return `chosen from the files that call parts, each standing in for a screen, since no screen of ${from} names its files: a shared part is called from ${SHARED_BY_SCREENS} or more of them`;
  return (
    `chosen from what the screens of ${from} draw: ${choice.recorded} of ${choice.screens} screens recorded it; a shared part is drawn on ${SHARED_BY_SCREENS} or more screens or imported from ${SHARED_BY_SCREENS} or more files, a components/ui part on any screen` +
    (choice.recorded < choice.screens ? `; ${choice.screens - choice.recorded} screens were captured before they recorded what they draw (capture them with --all to count them)` : "")
  );
}

/* A flag it does not know (`--help` included) writes nothing: it prints the usage and stops. */
if (runDirectly) {
  const known = new Set(["--now", "--later", "--project", "--scope", "--canvas", "--estimate", "--parts-in-place", "--first", "--verbose", "--from-screens", "--wrap-parts"]);
  const takesValue = new Set(["--project", "--scope", "--canvas", "--first"]);
  const args = process.argv.slice(2);
  const unknown = args.filter((one, at) => one.startsWith("-") && !known.has(one) && !takesValue.has(args[at - 1]));
  if (unknown.length > 0) {
    console.error(
      `system-generate: ${unknown.join(", ")} is not a flag it takes. Usage:\n` +
        "  node <skill>/tool/system-generate.mjs [--project <dir>]            writes design-canvas/generated/system.tsx\n" +
        "  node <skill>/tool/system-generate.mjs --scope canvas --canvas <slug>   from the screens of that canvas (the default), kept for later runs\n" +
        "  node <skill>/tool/system-generate.mjs --scope all                  from the screens of every canvas, kept for later runs\n" +
        "  node <skill>/tool/system-generate.mjs --estimate [--canvas <slug>] both scopes' parts and times, writing nothing\n" +
        "  node <skill>/tool/system-generate.mjs --parts-in-place             a plain app: where each part is drawn, into every frame\n" +
        "  node <skill>/tool/system-generate.mjs --later                      puts the Design System on hold; --now ends it",
    );
    process.exit(1);
  }
}
if (runDirectly) await (await import("../scripts/catch-up.mjs")).startOfRun({ who: "system-generate", root: projectFrom().root });
if (runDirectly && process.argv.includes("--parts-in-place")) {
  const { canvasDir } = projectFrom();
  /* An iPhone plan read from the code puts its parts in place from the boxes its screens recorded (ios/catalog.mjs); a web one,
     plain or from the code, from what its frames recorded. */
  const iosPlan = (() => {
    try {
      return (JSON.parse(readFileSync(planFile(canvasDir), "utf8")).sets ?? []).some((set) => set.kind && !set.fromCode);
    } catch {
      return false;
    }
  })();
  const written = iosPlan ? (await import("./ios/catalog.mjs")).partsInPlace(canvasDir) : plainPartsInPlace(canvasDir) || codePartsInPlace(canvasDir);
  console.log(written > 0 ? `recorded where each Design System part is drawn on ${written} frame(s), from what they recorded` : "nothing to record: the Design System has no plain part, or no frame records what it draws");
  process.exit(0);
}
if (runDirectly && process.argv.includes("--now")) {
  const { canvasDir } = projectFrom();
  rmSync(systemLaterFile(canvasDir), { force: true });
  console.log("the Design System tab is no longer on hold: snap.mjs --system-scope canvas|all writes and photographs it when the reviewer asks for it");
  process.exit(0);
}
if (runDirectly && process.argv.includes("--later")) {
  const { canvasDir } = projectFrom();
  mkdirSync(path.dirname(systemLaterFile(canvasDir)), { recursive: true });
  writeFileSync(systemLaterFile(canvasDir), "on hold\n");
  console.log(`the Design System tab is on hold (design-canvas/project/system-later.txt): run system-generate.mjs --now when the reviewer asks for it`);
  process.exit(0);
}
if (runDirectly) {
  const { root, canvasDir } = projectFrom();
  /* Only into a project the canvas is installed in: run from another folder, it would write a Design System into that repo. */
  if (!existsSync(canvasDir)) {
    console.error(`system-generate: ${root} has no canvas installed (no design-canvas/ folder), so nothing was written. Pass --project <the project's folder>`);
    process.exit(1);
  }
  const settings = loadSettings(canvasDir, "system-generate");
  const index = await loadIndex({ root, canvasDir, settings });
  const out = path.join(canvasDir, "generated", "system.tsx");
  const fileFrom = (file) => {
    const rel = path.relative(path.dirname(out), path.join(root, file)).replace(/\.(tsx|ts|jsx|js)$/, "").split(path.sep).join("/");
    return rel.startsWith(".") ? rel : `./${rel}`;
  };
  const readFile = (file) => {
    try {
      return readFileSync(path.join(root, file), "utf8");
    } catch {
      return null;
    }
  };
  const leftOut = leftOutByTsconfig(root);
  /* A stack's own route files (a Vue view, a Svelte page) are pages, never parts. */
  const routeExts = stackFacts(root).sourceExts;
  const args = process.argv.slice(2);
  const valueOf = (flag) => (args.includes(flag) ? (args[args.indexOf(flag) + 1] ?? null) : null);
  const named = (valueOf("--canvas") ?? "").split(",").map((one) => one.trim()).filter(Boolean);
  const asked = valueOf("--scope");
  if (asked !== null && !["canvas", "all"].includes(asked)) {
    console.error(`system-generate: --scope takes "canvas" (the screens of the canvases --canvas names) or "all" (every canvas), not "${asked}"`);
    process.exit(1);
  }
  if (asked === "canvas" && named.length === 0) {
    console.error('system-generate: --scope canvas reads the canvases --canvas names (--canvas <slug>[,<slug>]); every canvas is --scope all');
    process.exit(1);
  }
  /* The platform's adapter decides how the parts are drawn alone; a project with none (Next) writes today's two files. An iPhone
     app's parts are chosen from its Swift index, placed by what its screens recorded (ios/specimens.mjs). */
  const { adapterFor } = await import("./platforms/index.mjs");
  const adapter = await adapterFor(root, { settings });
  const screenParts = adapter?.platform === "ios" ? (await import("./ios/specimens.mjs")).swiftScreenParts : null;
  /* The estimate writes nothing: both scopes, counted from what the screens drew, timed from this project's measurements. */
  if (args.includes("--estimate") && adapter?.platform === "ios") {
    const { iosEstimate } = await import("./ios/catalog.mjs");
    for (const line of iosEstimate({ root, canvasDir, settings, index })) console.log(line);
    process.exit(0);
  }
  if (args.includes("--estimate")) {
    for (const line of estimateLines(scopeEstimate(root, canvasDir, index, { canvases: named, leftOut, readFile, routeExts, screenParts, adapter }))) console.log(line);
    process.exit(0);
  }
  /* The scope: the one asked for, kept for every later run; else the one chosen before; else this canvas (every canvas when
     none is named). */
  const saved = readSystemScope(canvasDir);
  const scope = asked ?? saved?.scope ?? "canvas";
  const canvases = named.length > 0 ? named : (saved?.canvases ?? []);
  if (asked) writeSystemScope(canvasDir, { scope, canvases });
  /* An iPhone app's Design System is read from its code (`iosCodeSets`); the screens only say where each part is used. */
  if (adapter?.platform === "ios") {
    const built = await iosCodeSets({ root, canvasDir, settings, index, adapter, wrap: args.includes("--wrap-parts") });
    for (const line of built.lines) console.log(line);
    const generated = await generateSystem({ root, canvasDir, settings, adapter, sets: built.sets });
    for (const one of generated.files) {
      mkdirSync(path.dirname(one.file), { recursive: true });
      if (!existsSync(one.file) || readFileSync(one.file, "utf8") !== one.text) writeFileSync(one.file, one.text);
    }
    const cells = built.sets.reduce((n, set) => n + set.variants.filter((one) => one.replay).length * set.columns.length, 0);
    console.log(`wrote ${generated.files.map((one) => path.relative(root, one.file)).join(" and ")}: ${built.sets.length} set(s), ${cells} cell(s) the app draws alone`);
    for (const note of generated.notes) console.log(`  ${note}`);
    console.log("next: photograph them with system-capture.mjs, which has the app draw them on the simulator; a part with no sample is cut from a screen that draws it");
    process.exit(0);
  }
  /* An iPhone app's candidate parts are wrapped first (two local lines each, ios/part-lines.mjs), so the screens photographed
     after this build record where each one sits. */
  const placing = [];
  if (screenParts && typeof adapter?.markParts === "function") {
    const slugs = shotsOf(canvasDir, { scope, canvases }).slugs;
    const candidates = screenParts(index, canvasDir, slugs, { placed: false }) ?? [];
    const kindOf = (one) => index.components?.[one.file]?.swift?.parts?.[one.part]?.kind ?? null;
    const done = adapter.markParts({ root, canvasDir, parts: candidates.map((one) => ({ file: one.file, part: one.part, kind: kindOf(one) })) });
    if (done.written.length > 0) placing.push(`wrapped ${done.written.length} part file(s) in two local lines each, so the screens record where the parts sit: ${done.written.join(", ")}`);
    for (const one of done.refused) placing.push(`not placed on its screens: ${one.part} (${one.file}): ${one.why}`);
  }
  /* A web app drawn on the specimen page: every part the code defines, its samples kept in the project (code-system.mjs). */
  if (specimenOf(adapter) === "next-route" && !screenParts && !args.includes("--from-screens")) {
    const first = Number(valueOf("--first")) || null;
    const built = codeFirstSets({ root, canvasDir, index, readFile, fileFrom, leftOut, routeExts, limit: first });
    if (built.sets.length === 0) {
      console.log(`no Design System: the code defines no component to draw (${built.counts.found} found, ${built.left.length} left out), so nothing was written`);
      process.exit(0);
    }
    const generated = await generateSystem({ root, canvasDir, settings, adapter, sets: built.sets, code: built });
    for (const one of generated.files) {
      mkdirSync(path.dirname(one.file), { recursive: true });
      if (!existsSync(one.file) || readFileSync(one.file, "utf8") !== one.text) writeFileSync(one.file, one.text);
    }
    const byGroup = {};
    for (const set of built.sets) byGroup[set.group] = (byGroup[set.group] ?? 0) + 1;
    const rows = built.sets.reduce((n, set) => n + set.variants.length, 0);
    const cells = built.sets.reduce((n, set) => n + set.variants.length * set.columns.length, 0);
    console.log(`wrote ${generated.files.map((one) => path.relative(root, one.file)).join(" and ")} from the code: ${built.sets.length} set(s), ${Object.entries(byGroup).map(([group, n]) => `${group} ${n}`).join(", ")}`);
    console.log(`  the code defines ${built.counts.found} component(s): ${built.counts.parts} part(s), ${built.counts.icons} picture(s) on the Icons sheet, ${built.left.length} left out, each with its reason in the plan; ${rows} variants, ${cells} cells`);
    console.log(`  samples (design-canvas/project/samples.json): ${built.samples.written} written, ${built.samples.kept} kept as they were, ${built.samples.dropped} dropped with their part; prepared in ${built.ms} ms`);
    console.log(built.frame?.file ? `  drawn inside ${built.frame.file}, the layout ${built.frame.pages} of the app's ${built.frame.of} pages share` : `  drawn inside the root layout${built.frame?.why ? `: ${built.frame.why}` : ""}`);
    for (const one of built.left) if (process.argv.includes("--verbose")) console.log(`  left out: ${one.part} (${one.file}): ${one.why}`);
    console.log("next: photograph them with system-capture.mjs; a variant that does not render alone is cut from a screen that draws it, or named with the reason it could not be drawn");
    process.exit(0);
  }
  const choice = chooseParts(canvasDir, index, { scope, canvases, leftOut, readFile, routeExts, screenParts });
  for (const line of placing) console.log(line);
  for (const one of choice.unseen ?? []) console.log(`left out: ${one.part} (${one.file}): ${one.why}`);
  const specimen = specimenOf(adapter);
  const sets = setsFor(index, { fileFrom, readFile, drawn: choice.parts, specimen, platform: adapter?.platform ?? null, touchOnly: touchOnlyOf(settings) });
  const generated = await generateSystem({ root, canvasDir, settings, adapter, sets });
  for (const one of generated.files) {
    mkdirSync(path.dirname(one.file), { recursive: true });
    /* Written only when it changed: an app build counts a generated file's time, so the same text must not make it stale. */
    if (!existsSync(one.file) || readFileSync(one.file, "utf8") !== one.text) writeFileSync(one.file, one.text);
  }
  const byGroup = {};
  for (const set of sets) byGroup[set.group] = (byGroup[set.group] ?? 0) + 1;
  const grids = sets.filter((set) => set.variants.some((one) => one.replay)).length;
  console.log(`wrote ${generated.files.map((one) => path.relative(root, one.file)).join(" and ")}: ${sets.length} part(s), ${Object.entries(byGroup).map(([group, n]) => `${group} ${n}`).join(", ")}`);
  for (const note of generated.notes) console.log(`  ${note}`);
  console.log(`  ${grids} drawn again by the app in their states, ${sets.length - grids} shown as cut from their screens; ${sets.reduce((n, set) => n + set.variants.length, 0)} variants`);
  /* Names that read poorly: the agent's to name, in project/system.tsx under the set's id (which wins), never the tool's. */
  for (const part of choice.parts ?? []) {
    if (!part.poor) continue;
    const set = sets.find((one) => one.source === part.file && one.part === part.part);
    console.log(
      set
        ? `a name that reads poorly: "${set.name}" (${part.file}): name it in design-canvas/project/system.tsx under the id "${set.id}"`
        : `a name that reads poorly: "${part.label}" (${part.file}, not exported, so it has no set yet): name it once its file exports it`,
    );
  }
  const from = `${choice.scope === "all" ? "every canvas" : "this canvas"} (${choice.slugs.join(", ") || "none"})`;
  if (choice.parts) console.log(chosenFrom(choice));
  else
    console.log(
      `no Design System yet: no captured screen of ${from} records what it draws, and a part is on it only when a screen draws it; capture the screens (capture.mjs --all), then run this again`,
    );
  if (specimen === "native") console.log(`next: photograph them with system-capture.mjs, which has the app draw them on the ${adapter.platform === "android" ? "emulator" : "simulator"}; a variant that does not render alone is shown as cut from its screen`);
  else if (specimen === "cuts") console.log("next: photograph them with system-capture.mjs; every variant is cut from the screen it was recorded on");
  else console.log(`next: take them into design-canvas/project/system.tsx (one line, see the header of this tool), then photograph them with system-capture.mjs; a variant that does not render alone is shown as cut from its screen`);
}
