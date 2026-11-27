/**
 * The setup cleanup: what the Design System's first build shows a person to clean up, one item per problem, each with
 * pictures and one suggestion. The canvas draws it as the Cleanup tab on the Design System canvas, and an answer to an item
 * (like, dislike, a comment) reaches the agent through Hand Off.
 *
 *   node <skill>/tool/components.mjs audit                                  write design-canvas/generated/cleanup.json
 *   node <skill>/tool/components.mjs audit --keep <id>                      keep an item as it is, never offered again
 *
 * Four kinds, all measured or read from the code, never guessed from a name alone:
 *   - copies   hand-drawn controls that look alike (`copies` on each shot, drawn-parts.mjs), grouped by look
 *              (copy-crops.mjs) and cut out of the screens they are on: replace them with the shared part, with the
 *              variant that has their look, or with a new variant when none has it
 *              On a phone app whose driver cannot say what drew a control, the copies are read from the pictures instead
 *              (`pictureCopies` in device-look.mjs): their looks say `picture`, nothing names what drew them, and an item made
 *              of them only is marked `confidence: "lower"` and worded "drawn by something else", for a person to check first
 *   - alike    two parts of one job whose cards show exactly the same look at rest: merge them into one, with a variant
 *   - names    one name in several files: rename one of them
 *   - unused   a part nothing imports: remove it
 *
 * A plain web app's parts are style classes, all written in one page, cut from the screens that draw them (`specimen: "cuts"` in
 * the plan), with no owner records and no measured looks: its items are read from what its screens record instead, each class's
 * boxes, and the pictures (`plainItems`). Parts its plan could tell apart by nothing plain (`twin.by` null) are one item; two
 * parts of a job whose look is what they are (a control, a mark) whose pictures at rest look alike are one part twice; a control
 * drawn by hand that looks exactly like a part's picture is a copy. A base class's variants and a bar's segments are already one
 * part on the plan (`reshapePlain` in system-generate.mjs), so never an item. Names and nothing-imports do not apply: every part
 * is drawn, and the plan names each once.
 *
 * Kept is final. An item kept as it is (`--keep`) is written to design-canvas/project/cleanup-kept.json with
 * the day it was kept and never offered again. An item's id holds across runs: a hash of its kind and its members.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import { copyGroups, cropPictures, shownMembers, styleOf } from "./copy-crops.mjs";
import { blankPicture, cropImage, groundAround, decodePicture, decodePng, isPictureLook, lookString, notOneControl, pictureLook, sameControlSize, samePartLook, unlikePart } from "./device-look.mjs";
import { classStyles, sameLook } from "./lang/css-look.mjs";
import { productCss } from "./lang/css.mjs";
import { RAW_CONTROLS } from "./lang/raw-controls.mjs";
import { isStylePart } from "./plain-part.mjs";

/** Where the items are written, and where the kept ones are, both under design-canvas/. */
export const CLEANUP_FILE = path.join("generated", "cleanup.json");
export const KEPT_FILE = path.join("project", "cleanup-kept.json");
/** Where the cut-out pictures are, beside the Design System's: `_cleanup` cannot be a canvas slug either. */
export const CLEANUP_SHOTS = path.join("shots", "_cleanup");
/** Jobs whose look is what the part is: two parts of one of these with one look are the same part twice. */
const LOOK_JOBS = ["button", "text field", "select", "toggle", "pill or badge", "tabs", "card"];

const idFor = (...parts) => `${parts[0]}-${createHash("sha256").update(parts.join("\n")).digest("hex").slice(0, 10)}`;
const plural = (job, count) => (count === 1 ? job : job.endsWith("s") ? job : `${job}s`);
const squash = (text) => String(text).toLowerCase().replace(/[^a-z0-9]/g, "");
/** A cell's picture, as the Design System canvas serves it: its set, its cell and its hash, at its own size. */
const cellPicture = (set, key, cell) => ({ src: `_system/${set.id}/${key.replace(/\//g, "--")}.png`, set: set.id, cell: key, hash: cell.hash, w: cell.w, h: cell.h, caption: set.name });
/** A PNG's size, from its header. */
const pngSize = (bytes) => ({ w: bytes.readUInt32BE(16), h: bytes.readUInt32BE(20) });
/** A set's first picture: what stands for the part on an item. */
const firstCell = (set) => {
  for (const block of set.blocks ?? []) for (const [key, cell] of Object.entries(block.cells ?? {})) if (cell.hash) return { block, key, cell };
  return null;
};
/** A variant's name, as its card labels it: the row, and the column when it is not the default one. */
const variantName = (block, key) => {
  const [, row, column] = key.split("/");
  const rowLabel = block.rows?.find((one) => one.id === row)?.label ?? row;
  const columnLabel = block.columns?.find((one) => one.id === column)?.label;
  return column && column !== "default" && columnLabel ? `${rowLabel}, ${columnLabel}` : rowLabel;
};

/** The kept items, by id: `{ [id]: { at } }`. */
export function readKept(canvasDir) {
  try {
    return JSON.parse(fs.readFileSync(path.join(canvasDir, KEPT_FILE), "utf8"));
  } catch {
    return {};
  }
}

/** Keeps one item as it is, with the day it was kept. */
export function keepItem(canvasDir, id) {
  const kept = readKept(canvasDir);
  kept[id] = { at: new Date().toISOString().slice(0, 10) };
  fs.mkdirSync(path.join(canvasDir, "project"), { recursive: true });
  fs.writeFileSync(path.join(canvasDir, KEPT_FILE), `${JSON.stringify(kept, null, 2)}\n`);
}

/** Every canvas's shots that recorded what they draw: `[{ canvas, screenId, file, copies, scale? }]` (`scale` only when not 1). */
/**
 * Whether a canvas and a frame show today's app, which is all the Cleanup reads: never an exploration (a canvas with a question
 * map under project/explore/, a frame of an option page at /design-canvas/explore/ or one that names an option or direction), and
 * never a part written in an option file under design-canvas/. The Design System's own generator reads screens the same way.
 */
export function explorationCanvases(canvasDir) {
  try {
    return new Set(fs.readdirSync(path.join(canvasDir, "project", "explore"), { withFileTypes: true }).filter((one) => one.isDirectory()).map((one) => one.name));
  } catch {
    return new Set();
  }
}
export const OPTION_PAGE = /\/design-canvas\/explore\//;
export function todaysAppShot(shot, explored = new Set()) {
  if (!shot || explored.has(shot.canvas)) return false;
  if (OPTION_PAGE.test(String(shot.url ?? "")) || shot.option || shot.direction || shot.question) return false;
  return true;
}
/** A frame's records without the parts an option file wrote (`drew` and `copies` entries whose file is under design-canvas/). */
export function withoutOptionParts(shot) {
  const option = (one) => [one?.file, ...(one?.files ?? []), one?.by && null].some((file) => typeof file === "string" && file.startsWith("design-canvas/"));
  const drew = shot.drew ? Object.fromEntries(Object.entries(shot.drew).filter(([, one]) => !option(one))) : shot.drew;
  const copies = shot.copies ? Object.fromEntries(Object.entries(shot.copies).map(([job, list]) => [job, (Array.isArray(list) ? list : []).filter((one) => !option(one) && !String(one?.from ?? "").startsWith("design-canvas/"))]).filter(([, list]) => list.length > 0)) : shot.copies;
  return { ...shot, ...(drew ? { drew } : {}), ...(copies ? { copies } : {}) };
}

export function shotsWithCopies(canvasDir) {
  const dir = path.join(canvasDir, "shots");
  const out = [];
  const explored = explorationCanvases(canvasDir);
  for (const canvas of fs.existsSync(dir) ? fs.readdirSync(dir) : []) {
    if (canvas.startsWith("_") || explored.has(canvas)) continue;
    let manifest;
    try {
      manifest = JSON.parse(fs.readFileSync(path.join(dir, canvas, "manifest.json"), "utf8"));
    } catch {
      continue;
    }
    const shots = Array.isArray(manifest.shots) ? manifest.shots : Object.entries(manifest.shots ?? {}).map(([screenId, one]) => ({ screenId, ...one }));
    for (const raw of shots) {
      if (!todaysAppShot({ ...raw, canvas }, explored)) continue;
      const shot = withoutOptionParts(raw);
      if (shot.copies && Object.keys(shot.copies).length > 0)
        out.push({ canvas, screenId: shot.screenId, file: shot.file, w: shot.w, h: shot.h, copies: shot.copies, ...(shot.scale > 1 ? { scale: shot.scale } : {}) });
    }
  }
  return out;
}


/** The fewest real copies an item needs: one control drawn once is no pattern to clean up. */
export const MIN_COPIES = 2;

/**
 * Each Design System part's resting picture by job, cut to the control itself (the room its cell keeps round it taken off):
 * `{ [job]: [{ set, key, cell, image, scale }] }`, `scale` the picture's pixels per point. A cell whose picture is missing is left out.
 */
export function partPictures(canvasDir, system, jobOf) {
  const out = {};
  for (const set of system?.sets ?? []) {
    const job = jobOf(String(set.name ?? "").replace(/\s+/g, ""));
    if (!job) continue;
    for (const block of set.blocks ?? [])
      for (const [key, cell] of Object.entries(block.cells ?? {})) {
        if (!/\/default$/.test(key) || !cell?.look || !cell.w) continue;
        let png;
        try {
          png = decodePng(fs.readFileSync(path.join(canvasDir, "shots", "_system", set.id, `${key.replace(/\//g, "--")}.png`)));
        } catch {
          continue;
        }
        const scale = png.w / cell.w;
        const height = Number.parseFloat(String(cell.look).split("|")[5]) || 0;
        const room = Math.max(0, Math.round(((height > 0 ? cell.h - height : 0) / 2) * scale));
        const image = cropImage(png, { x: room, y: room, w: png.w - room * 2, h: png.h - room * 2 });
        if (image) (out[job] ??= []).push({ set, key, cell, image, scale });
      }
  }
  return out;
}

/**
 * The recorded copies that are really copies, per shot, from `shotsWithCopies`. A copy is one control: its box is never cut off by
 * its screen's edge, never a whole screen, never a box holding other controls (a row, a list, a tab bar), and its cut picture is
 * never blank. A copy read from a picture alone (a phone app whose driver cannot say what drew it) must also be drawn like one of
 * its job's parts: the same size within a quarter of the part's own, one fill, corners of one shape and its icon or words in the
 * same places (`unlikePart`); it is grouped by that part. Boxes come back in the shot's points (CSS pixels on the web) with `scale`
 * the picture's pixels per point, so a crop is cut from the right pixels and shown at its true size. A shot whose picture cannot be
 * read keeps no copies: what cannot be checked is not shown. Returns `{ shots, dropped }`, `dropped` each refused box and why.
 */
export async function realCopies({ canvasDir, system, jobOf, shots }) {
  let parts = null;
  const out = [];
  const dropped = [];
  for (const shot of shots) {
    let image = null;
    try {
      image = await decodePicture(fs.readFileSync(path.join(canvasDir, "shots", shot.canvas, shot.file)));
    } catch {
      image = null;
    }
    const entries = Object.entries(shot.copies ?? {}).flatMap(([job, list]) => (Array.isArray(list) ? list : []).map((one) => ({ job, one })));
    if (!image) {
      for (const { job, one } of entries) dropped.push({ canvas: shot.canvas, screenId: shot.screenId, job, box: one, why: "its screen's picture cannot be read" });
      continue;
    }
    /* A device's boxes are in its picture's pixels; a web page's in CSS pixels, its picture `scale` times larger. */
    const device = entries.some(({ one }) => isPictureLook(one.look));
    const perPoint = device ? image.w / (shot.w || image.w) : (shot.scale ?? 1);
    const toPixels = device ? 1 : perPoint;
    const boxes = entries.map(({ one: { x, y, w, h } }) => ({ x, y, w, h }));
    const bounds = { w: image.w / toPixels, h: image.h / toPixels };
    const seen = new Set();
    const copies = {};
    entries.forEach(({ job, one }, at) => {
      const box = boxes[at];
      const where = `${job}\n${box.x},${box.y},${box.w},${box.h}`;
      if (seen.has(where)) return;
      seen.add(where);
      const refuse = (why) => dropped.push({ canvas: shot.canvas, screenId: shot.screenId, job, box, why });
      const notOne = notOneControl(box, boxes, bounds);
      if (notOne) return refuse(notOne);
      const pixels = { x: Math.round(box.x * toPixels), y: Math.round(box.y * toPixels), w: Math.round(box.w * toPixels), h: Math.round(box.h * toPixels) };
      const cut = cropImage(image, pixels);
      if (!cut || blankPicture(cut, groundAround(image, pixels))) return refuse("its picture is blank");
      const points = device ? { x: box.x / perPoint, y: box.y / perPoint, w: box.w / perPoint, h: box.h / perPoint } : box;
      let matched = null;
      if (isPictureLook(one.look)) {
        parts ??= partPictures(canvasDir, system, jobOf);
        for (const part of parts[job] ?? []) if (unlikePart(cut, part.image, { copyScale: perPoint, partScale: part.scale }).length === 0) matched ??= part;
        if (!matched) return refuse(`it is drawn like none of the ${job} parts`);
      }
      (copies[job] ??= []).push({
        ...points,
        look: one.look,
        by: one.by ?? null,
        ...(matched ? { group: `part:${matched.set.id}/${matched.key}`, part: { set: matched.set.id, key: matched.key } } : {}),
      });
    });
    if (Object.keys(copies).length > 0) out.push({ ...shot, copies, ...(perPoint > 1 ? { scale: perPoint } : {}) });
  }
  return { shots: out, dropped };
}

/**
 * A group split by height: copies of one look at heights that are not one control's (a small button and a tall tile of the same
 * colors) are separate groups, each measured against its first and largest member. Their widths may differ: one control holds
 * labels of different lengths.
 */
function bySize(group) {
  const clusters = [];
  for (const one of [...group.members].sort((a, b) => b.box.w * b.box.h - a.box.w * a.box.h)) {
    const home = clusters.find((list) => sameControlSize({ w: list[0].box.w, h: one.box.h }, list[0].box));
    if (home) home.push(one);
    else clusters.push([one]);
  }
  return clusters.map((members, at) => {
    const screens = [];
    for (const one of members) if (!screens.some((seen) => seen.canvas === one.canvas && seen.screenId === one.screenId)) screens.push({ canvas: one.canvas, screenId: one.screenId });
    const id = at === 0 ? group.id : `${group.id.slice(0, 7)}${createHash("sha256").update(`${group.id}\n${Math.round(members[0].box.w)}x${Math.round(members[0].box.h)}`).digest("hex").slice(0, 10)}`;
    return { ...group, id, members, count: members.length, screens, by: [...new Set(members.map((one) => one.by).filter(Boolean))] };
  });
}

/* ------------------------------------------------------------------ design token items as the page shows them */

/** A file of a dependency (a package, a kit's own file), never the project's to clean up. */
export const DEPENDENCY_FILE = /(?:^|\/)(?:node_modules|Pods|Carthage|\.build|SourcePackages|vendor)\//;
/** Text that did not read cleanly: parentheses that do not pair, a doubled closing one, or a cut-off list. */
export function garbled(text) {
  const value = String(text ?? "");
  let depth = 0;
  for (const char of value) {
    if (char === "(") depth += 1;
    if (char === ")") depth -= 1;
    if (depth < 0) return true;
  }
  return depth !== 0 || /\)\)/.test(value) || /\.\.\.|…/.test(value);
}
/** A file name or path written in words a person reads. */
const PATH_WORD = /(?:[\w@.-]+\/)+[\w@.-]+|\b[\w-]+\.(?:css|scss|less|swift|tsx?|jsx?|mjs|json)\b/;

/**
 * The design token items (`kind: "tokens"`, web and Swift alike) as the Cleanup shows them. A finding about a dependency's own
 * files only is dropped: it is not the project's to clean up. A token whose name or value did not read cleanly is left out, and an
 * item left with nothing to show is dropped. A title or suggestion names no file: the places are said in words (the UI kit, the
 * app's styles), a value note in parentheses and a cut-off list of names are left out (the card draws each token), and an item
 * whose words still do not read cleanly is dropped.
 */
export function shownTokenItems(items) {
  const out = [];
  for (const item of items ?? []) {
    if (item?.kind !== "tokens") {
      out.push(item);
      continue;
    }
    const files = [...(item.files ?? []), ...(item.tokens ?? []).map((one) => one.file), ...(item.uses ?? []).map((one) => one.file)].filter(Boolean);
    if (files.length > 0 && files.every((file) => DEPENDENCY_FILE.test(file))) continue;
    const tokens = (item.tokens ?? []).filter((one) => !garbled(one.name) && !garbled(one.value));
    const uses = item.uses ?? [];
    if ((item.tokens ?? []).length > 0 && tokens.length === 0 && uses.length === 0) continue;
    const kit = files.some((file) => DEPENDENCY_FILE.test(file));
    let title = String(item.title ?? "")
      /* "defined 2 times, in <kit file> and <app file>": the places in words. */
      .replace(/,? in ((?:[\w@./-]+)(?: and [\w@./-]+)*)$/, (all, where) => (PATH_WORD.test(where) ? (kit ? ", in the UI kit and again in your app's styles" : " in your app's styles") : all))
      /* A list of names cut short: the card shows the tokens. */
      .replace(/:\s[^:]*(?:\.\.\.|…)$/, "")
      /* A value or note in parentheses at the end: the card draws the value. */
      .replace(/\s\((?:[^()]|\([^()]*(?:\([^()]*\)[^()]*)*\))*\)$/, "")
      .trim();
    let suggestion = String(item.suggestion ?? "")
      /* "make the others read it (var(--name))": the name, in words. */
      .replace(/\s\(var\((--[\w-]+)\)\)$/, ": $1")
      .replace(/\s\((?:[^()]*\/[^()]*|[^()]*\.(?:swift|css|scss|tsx?|jsx?))\)/g, "")
      .replace(/:\s(?:[^,]+\(\d+\)(?:,\s)?)+$/, "")
      .trim();
    if (!title || garbled(title) || garbled(suggestion) || PATH_WORD.test(title) || PATH_WORD.test(suggestion)) continue;
    out.push({ ...item, title, suggestion, tokens, uses: uses.filter((one) => !garbled(one.value)) });
  }
  return out;
}

/**
 * The items, without their cut-out pictures: `index` is the component index, `system` the Design System manifest,
 * `shared` each job's shared part (`{ [job]: set }`), `jobOf` a name's job, `shots` from `shotsWithCopies`. Each item:
 * { id, kind, title, suggestion, pictures: [{ src, w, h, caption }], screens, files, crop?, confidence? }. A copies item's screens
 * carry where its copies are on each (`boxes`, in picture pixels), for its "Where it's used". `confidence` is "lower" on an item
 * read from pictures alone (copies none of whose looks was computed, two parts whose looks were read from their pictures).
 */
export function auditItems({ index, system, shared, jobOf, shots, plan = null }) {
  const sets = system.sets ?? [];
  const items = [];
  /* The files that wrote a group, by component name: where the agent makes the change. */
  const fileOf = (name) => Object.entries(index.components).find(([, entry]) => entry.exports.includes(name))?.[0] ?? null;

  /* Only a pattern is an item: at least two real copies of one control at one size. */
  for (const group of copyGroups(shots).flatMap(bySize).filter((one) => one.count >= MIN_COPIES)) {
    /* A copy matched to a part's picture is about that part, and that part's variant; else the job's shared part. */
    const matched = group.part ? sets.find((one) => one.id === group.part.set) : null;
    const part = matched ?? shared[group.job];
    /* The variant with their style (fill, text color, border, corners): the card's first, at rest, never a disabled one. */
    let variant = null;
    if (matched)
      for (const block of matched.blocks ?? []) if (!variant && block.cells?.[group.part.key]) variant = { block, key: group.part.key, cell: block.cells[group.part.key] };
    for (const block of variant ? [] : part?.blocks ?? [])
      for (const [key, cell] of Object.entries(block.cells ?? {}))
        if (!variant && cell.look && styleOf(cell.look) === group.look && !/disabled/i.test(key)) variant = { block, key, cell };
    /* Read from pictures only: nothing says what drew them, so the item says so and asks for a check first. */
    const lower = group.members.every((member) => isPictureLook(member.look));
    const many = `${group.count} ${lower ? "" : "hand-drawn "}${plural(group.job, group.count)}`;
    const where = group.by.join(", ") || "screen code";
    const one = group.count === 1;
    const like = variant ? `${one ? "looks" : "look"} like ${part.name} · ${variantName(variant.block, variant.key)}` : null;
    const title = lower
      ? like
        ? `${many} ${like}, drawn by something else`
        : part
          ? `${many} drawn by something other than ${part.name}`
          : `${many}${one ? "" : " share one look,"} read from their pictures`
      : like
        ? `${many} ${like}`
        : `${many}${one ? "" : " share one look,"} in ${where}`;
    const them = one ? "it" : "them";
    const fix = !part
      ? `Draw ${them} with one shared ${group.job}`
      : variant
        ? `Replace ${them} with ${part.name}, variant ${variantName(variant.block, variant.key)}`
        : `Add ${one ? "its" : "their"} look to ${part.name} as a variant, then use ${part.name} for ${them}`;
    const suggestion = lower ? `Check what draws ${them}; ${fix[0].toLowerCase()}${fix.slice(1)}` : fix;
    items.push({
      id: group.id,
      kind: "copies",
      title,
      suggestion,
      pictures: variant ? [cellPicture(part, variant.key, variant.cell)] : [],
      crop: shownMembers(group),
      screens: group.screens.map((screen) => ({
        ...screen,
        /* In the screen's own points (CSS pixels on the web), the unit of its size, never its picture's pixels. */
        points: true,
        boxes: group.members.filter((one) => one.canvas === screen.canvas && one.screenId === screen.screenId).map(({ box: { x, y, w, h } }) => ({ x, y, w, h })),
      })),
      files: [...new Set(group.by.map(fileOf).filter(Boolean))],
      ...(lower ? { confidence: "lower" } : {}),
    });
  }

  /* Two parts of one job with one look at rest: the same part twice. The shared part keeps its name; the other becomes a
     variant named for what its name adds. */
  const seen = new Map();
  for (const set of sets) {
    const job = jobOf(set.name.replace(/\s+/g, ""));
    if (!LOOK_JOBS.includes(job ?? "")) continue;
    for (const block of set.blocks ?? [])
      for (const [key, cell] of Object.entries(block.cells ?? {})) {
        if (!cell.look) continue;
        const at = `${job}\n${cell.look}`;
        const list = seen.get(at) ?? [];
        if (!list.some((one) => one.set.id === set.id)) list.push({ set, key, cell });
        seen.set(at, list);
      }
  }
  const paired = new Set();
  for (const list of seen.values()) {
    if (list.length < 2) continue;
    const importers = (one) => index.components[one.set.source]?.importers ?? 0;
    const wordsOf = (one) => one.set.name.split(/\s+/).map(squash);
    /* The plain one is the shared part: a name another one only adds words to (Search Field, not Media Search Field), else
       the most used. */
    const within = (a, b) => wordsOf(a).every((word) => wordsOf(b).includes(word));
    const ranked = [...list].sort((a, b) => (within(a, b) ? -1 : within(b, a) ? 1 : 0) || importers(b) - importers(a) || a.set.name.length - b.set.name.length);
    const [keep, ...rest] = ranked;
    /* Two parts of the code built on the same component (two buttons that each draw the kit's Button, two selects on its Select)
       are two uses of that one part, not the same part twice: their look is the kit's, and their jobs differ. */
    const fromCode = (id) => (plan?.sets ?? []).some((one) => one.id === id && one.fromCode);
    const projectNames = new Set(Object.entries(index.components ?? {}).filter(([file]) => !file.split("/").includes("node_modules")).flatMap(([, entry]) => entry.exports ?? []));
    /* The kit's controls a part draws for its job: what it is built on. */
    const builtOn = (one) => new Set((index.components[one.set.source]?.draws ?? []).filter((name) => !projectNames.has(name) && jobOf(name) === jobOf(one.set.name.replace(/\s+/g, ""))));
    /* Both built on the kit's controls for their job (its Button, LoadingButton, Select, ComboBox): uses of the kit, whose look is
       the kit's, never one part written twice. */
    const sameBase = (a, b) => fromCode(a.set.id) && fromCode(b.set.id) && builtOn(a).size > 0 && builtOn(b).size > 0;
    for (const other of rest) {
      /* Two files with one name are the names item, not two parts. */
      if (squash(other.set.name) === squash(keep.set.name)) continue;
      if (sameBase(keep, other)) continue;
      const pair = [keep.set.id, other.set.id].sort().join("+");
      if (paired.has(pair)) continue;
      paired.add(pair);
      const keepWords = new Set(keep.set.name.split(/\s+/).map(squash));
      const extra = other.set.name.split(/\s+/).filter((word) => !keepWords.has(squash(word))).join(" ") || other.set.name;
      items.push({
        id: idFor("alike", pair),
        kind: "alike",
        title: `${keep.set.name} and ${other.set.name} look and work alike`,
        suggestion: `Merge into one ${keep.set.name}, with a ${extra} variant`,
        pictures: [cellPicture(keep.set, keep.key, keep.cell), cellPicture(other.set, other.key, other.cell)],
        screens: [],
        files: [keep.set.source, other.set.source],
        /* Two looks read from pictures can match while the type inside differs: a person checks before merging. */
        ...(isPictureLook(keep.cell.look) || isPictureLook(other.cell.look) ? { confidence: "lower" } : {}),
      });
    }
  }

  /* One name, several files: an agent picks the wrong one. */
  const byName = new Map();
  for (const set of sets) byName.set(squash(set.name), [...(byName.get(squash(set.name)) ?? []), set]);
  for (const list of byName.values()) {
    const files = [...new Set(list.map((set) => set.source))];
    if (files.length < 2) continue;
    items.push({
      id: idFor("names", ...files.sort()),
      kind: "names",
      title: `${files.length} parts are called ${list[0].name}`,
      suggestion: "Rename one of them",
      pictures: list.map((set) => ({ set, first: firstCell(set) })).filter((one) => one.first).map(({ set, first }) => ({ ...cellPicture(set, first.key, first.cell), caption: set.source })),
      screens: [],
      files,
    });
  }

  /* A part nothing imports. */
  for (const set of sets) {
    const entry = index.components[set.source];
    if (!entry || entry.importers !== 0) continue;
    const first = firstCell(set);
    items.push({
      id: idFor("unused", set.source),
      kind: "unused",
      title: `${set.name} is not used`,
      suggestion: "Remove it (nothing imports it)",
      pictures: first ? [cellPicture(set, first.key, first.cell)] : [],
      screens: [],
      files: [set.source],
    });
  }
  return items;
}

/* ------------------------------------------------------------------ a plain app's parts, from what its screens record */

/** Jobs whose look at rest is what a plain part is: the controls, and a mark (a bar's segment, a dot), whose look is all it shows. */
const PLAIN_LOOK_JOBS = [...LOOK_JOBS, "indicator"];
/** Screens an item about parts outlines them on. */
const PLAIN_SCREENS = 6;
/** Instances of one source (a class, or what a capture says drew a control) whose look is read: they speak for the rest. */
const COPIES_PER_CLASS = 12;
/** Names in a sentence: "A and B", "A, B and C", "A, B, C and 3 more". */
const listed = (names, max = 3) => {
  const shown = names.length > max + 1 ? [...names.slice(0, max), `${names.length - max} more`] : names;
  return shown.length < 2 ? shown.join("") : `${shown.slice(0, -1).join(", ")} and ${shown.at(-1)}`;
};
/** The job a recorded element's root does as a raw web element (`RAW_CONTROLS.web`): a button, a field or a select; else null. */
const rawJobOf = (root) => {
  const tag = String(root ?? "").split(/[[~]/)[0];
  const job = Object.hasOwn(RAW_CONTROLS.web, tag) ? RAW_CONTROLS.web[tag] : null;
  return ["button", "text field", "select"].includes(job) ? job : null;
};
/* ------------------------------------------------------------------ the parts of the code (code-system.mjs) */

/**
 * The Cleanup items the plan of a Design System built from the code carries (system-generate.mjs `codeFirstSets`), on every run:
 *   - alike   one item built twice: two parts draw the same row in one column with one look on two or more screens
 *             (`sameItem`): make them one part, named for what the item is
 *   - names   a name that misleads (`misnamed`): it says one job and the code does another, or it does not say the item it draws
 * Each item shows both parts' first pictures. An item whose parts left the plan is not offered.
 */
export function codeItems({ plan, system }) {
  const sets = (plan?.sets ?? []).filter((set) => set.fromCode);
  /* The design code's problems (`kind: "tokens"`, code-system.mjs `tokenFindings`): written whole by the generator, in the shape
     every platform feeds. */
  const tokenItems = shownTokenItems(Array.isArray(plan?.code?.tokenFindings) ? plan.code.tokenFindings.filter((one) => one?.kind === "tokens" && one.id) : []);
  if (sets.length === 0) return tokenItems;
  const shown = new Map((system?.sets ?? []).map((set) => [set.id, set]));
  const pictureOf = (id) => {
    const set = shown.get(id);
    const first = set ? firstCell(set) : null;
    return first ? cellPicture(set, first.key, first.cell) : null;
  };
  const items = [];
  const paired = new Set();
  for (const set of sets) {
    const twin = set.sameItem;
    if (!twin || !sets.some((one) => one.id === twin.with)) continue;
    const pair = [set.id, twin.with].sort().join("+");
    if (paired.has(pair)) continue;
    paired.add(pair);
    const other = sets.find((one) => one.id === twin.with);
    const what = twin.as ? twin.as.toLowerCase() : "item";
    items.push({
      id: idFor("alike", pair),
      kind: "alike",
      title: `${set.name} and ${other.name} draw the same ${what}`,
      suggestion: twin.as
        ? `Make one ${twin.as} part for ${twin.where} and draw both with it: on ${twin.screens} screens they line up in one column, one look, one under the other`
        : `Make one part and draw both with it: on ${twin.screens} screens they line up in ${twin.where}, one look, one under the other`,
      pictures: [pictureOf(set.id), pictureOf(other.id)].filter(Boolean),
      /* Where both sit, each instance as its own tight box, cut from its screen like a hand-drawn copy (`crop`). */
      screens: (twin.examples ?? []).map((one) => ({ canvas: one.canvas, screenId: one.screenId, boxes: one.boxes })),
      crop: (twin.examples ?? []).flatMap((one) => one.boxes.map((box) => ({ canvas: one.canvas, screenId: one.screenId, file: one.file, box, scale: 1 }))),
      files: [set.source, other.source],
    });
  }
  for (const set of sets) {
    if (!set.misnamed) continue;
    items.push({
      id: idFor("names", set.source, set.misnamed),
      kind: "names",
      title: set.misnamed,
      suggestion: set.sameItem?.as ? `Name it for what it is: a ${set.sameItem.as}${set.does ? ` that ${set.does}` : ""}` : `Name it for what it does${set.does ? `: it ${set.does}` : ""}`,
      pictures: [pictureOf(set.id)].filter(Boolean),
      screens: [],
      files: [set.source],
    });
  }
  return [...items, ...tokenItems];
}

/** Every canvas's shots that recorded what they draw (`drew`): `[{ canvas, screenId, file, scale, drew }]`. */
export function shotsWithDrew(canvasDir) {
  const dir = path.join(canvasDir, "shots");
  const out = [];
  const explored = explorationCanvases(canvasDir);
  for (const canvas of fs.existsSync(dir) ? fs.readdirSync(dir) : []) {
    if (canvas.startsWith("_") || explored.has(canvas)) continue;
    let manifest;
    try {
      manifest = JSON.parse(fs.readFileSync(path.join(dir, canvas, "manifest.json"), "utf8"));
    } catch {
      continue;
    }
    const shots = Array.isArray(manifest.shots) ? manifest.shots : Object.entries(manifest.shots ?? {}).map(([screenId, one]) => ({ screenId, ...one }));
    for (const raw of shots) {
      if (!todaysAppShot({ ...raw, canvas }, explored)) continue;
      const shot = withoutOptionParts(raw);
      if (shot.drew) out.push({ canvas, screenId: shot.screenId, file: shot.file, scale: shot.scale ?? 1, drew: shot.drew, ...(shot.copies ? { copies: shot.copies } : {}) });
    }
  }
  return out;
}
/** Within half again a part's own width, either way: what a copy of it or a second part like it is drawn at. */
const aboutAsWide = (set, box) => {
  const width = (set.variants ?? []).find((one) => one.size?.w)?.size.w;
  return !width || !box?.w || Math.max(width, box.w) <= 1.5 * Math.min(width, box.w);
};
/** A plain plan's parts, the style classes, or none for any other plan. */
const plainSets = (plan) => (plan?.specimen === "cuts" ? (plan.sets ?? []).filter((set) => isStylePart(set.part)) : []);
/** Where a plain item's parts are drawn: the screens that show the most of them, each part outlined by its class's boxes. */
function plainScreens(members, shots) {
  const found = [];
  for (const shot of shots) {
    const boxesOf = (set) => [set.part, ...(set.classes ?? [])].flatMap((cls) => shot.drew?.[cls]?.boxes ?? []);
    const shown = members.filter((set) => boxesOf(set).length > 0);
    if (shown.length === 0) continue;
    const boxes = shown.flatMap((set) => boxesOf(set).map(({ x, y, w, h }) => ({ x, y, w, h })));
    found.push({ shown: shown.length, screen: { canvas: shot.canvas, screenId: shot.screenId, boxes } });
  }
  return found
    .map((one, at) => ({ ...one, at }))
    .sort((a, b) => b.shown - a.shown || a.at - b.at)
    .slice(0, PLAIN_SCREENS)
    .map((one) => one.screen);
}
/** The key of one measured instance of a class drawn on a screen (`copyLooks`). */
export const copyKey = (shot, cls, at) => `${shot.canvas}/${shot.screenId}#${cls}#${at}`;
/** Two boxes of one element: the same place and size, to 2 pixels. */
const sameBox = (a, b) => Math.abs(a.x - b.x) <= 2 && Math.abs(a.y - b.y) <= 2 && Math.abs(a.w - b.w) <= 2 && Math.abs(a.h - b.h) <= 2;
/** The jobs whose raw control is how a part of that job is built: its own button, field or trigger is never a copy of anything. */
const OWN_CONTROL_JOBS = ["button", "text field", "select", "toggle", "pill or badge", "tabs", "menu", "tooltip"];
/**
 * What a hand-drawn copy is read from on a plain app, each instance with its `copyKey`, its job, its shot, its box and whether its
 * look is read (`measure`, the first few of each source, which speak for the rest): a class that
 * is no part drawn as a raw button, field or select (`drew`), and each raw control a capture recorded as drawn by hand (`copies`).
 * Read again with the plan's jobs, since a capture made while the Design System was being rebuilt read older ones: a control drawn
 * by a part of a control's job is that part's own, and a box a part of the plan draws is that part, never a copy.
 */
export function copyCandidates(plan, shots) {
  const sets = plainSets(plan);
  const parts = new Set(sets.flatMap((set) => [set.part, ...(set.classes ?? [])]));
  const ownControl = new Set(sets.filter((set) => OWN_CONTROL_JOBS.includes(set.job)).flatMap((set) => [set.part, ...(set.classes ?? [])]));
  const out = [];
  const counted = new Map();
  const add = (shot, source, job, box, at) => {
    const partBoxes = [...parts].flatMap((cls) => shot.drew?.[cls]?.boxes ?? []);
    if (partBoxes.some((one) => sameBox(one, box))) return;
    const n = counted.get(source) ?? 0;
    counted.set(source, n + 1);
    out.push({ key: copyKey(shot, source, at), cls: source, job, shot, box: { x: box.x, y: box.y, w: box.w, h: box.h }, measure: n < COPIES_PER_CLASS });
  };
  for (const shot of shots) {
    for (const [cls, record] of Object.entries(shot.drew ?? {})) {
      const job = !parts.has(cls) && isStylePart(cls) ? rawJobOf(record.root) : null;
      if (job) (record.boxes ?? []).forEach((box, at) => add(shot, cls, job, box, at));
    }
    for (const [job, boxes] of Object.entries(shot.copies ?? {})) {
      if (!["button", "text field", "select"].includes(job)) continue;
      boxes.forEach((box, at) => {
        if (!ownControl.has(box.by)) add(shot, `${box.by ?? "page"} ${job}`, job, box, at);
      });
    }
  }
  return out;
}

/**
 * The Cleanup items of a plain app (see the header): `plan` the Design System's plan, `system` its manifest (the pictures), `shots`
 * from `shotsWithDrew`, `looks` each part's look at rest read from its Default picture cut from its screen (`{ [set id]: look }`),
 * `copyLooks` each instance `copyCandidates` lists (`{ [copyKey]: look }`). Nothing without its evidence: a pair of looks is
 * compared only when both were read, and a part with no look is in no look item.
 */
export function plainItems({ plan, system, shots = [], looks = {}, copyLooks = {}, styles = null }) {
  const sets = plainSets(plan);
  if (sets.length === 0) return [];
  const cardOf = new Map((system?.sets ?? []).map((set) => [set.id, set]));
  const pictureOf = (set) => {
    const card = cardOf.get(set.id);
    const first = card ? firstCell(card) : null;
    return first ? cellPicture(card, first.key, first.cell) : null;
  };
  const picturesOf = (members) => members.map(pictureOf).filter(Boolean);
  const filesOf = (members) => [...new Set(members.map((set) => set.source))];
  const usedOn = (set) => (set.variants ?? []).reduce((n, one) => n + (one.screens?.length ?? 0), 0);
  const items = [];

  /* Drawn again by hand, read from the stylesheet: a class of a part's job whose look is one of that part's variants, within
     small differences of corners, padding and color (`sameLook`). The part is the one whose class the stylesheet varies
     (`.btn.primary`); the copy is a class of its own. */
  const copied = new Set();
  if (styles) {
    const clsOf = (set) => set.part.slice(1);
    const references = sets.filter((set) => (styles.variants[clsOf(set)] ?? []).length > 0);
    const candidates = sets.filter((set) => !references.includes(set) && !(set.classes ?? []).length && styles.looks[clsOf(set)]);
    for (const set of candidates) {
      const look = styles.looks[clsOf(set)];
      let found = null;
      for (const reference of references) {
        if (reference.job !== set.job) continue;
        const options = [{ modifiers: [], look: styles.looks[clsOf(reference)] }, ...[...styles.variants[clsOf(reference)]].sort((a, b) => a.modifiers.length - b.modifiers.length)];
        const variant = options.find((one) => sameLook(one.look, look));
        if (variant) {
          found = { reference, variant };
          break;
        }
      }
      if (!found) continue;
      copied.add(set.id);
      const words = found.variant.modifiers.map((one) => one.replace(/[-_]+/g, " ")).join(", ");
      const like = words ? `${found.reference.name}, ${words}` : found.reference.name;
      const card = cardOf.get(found.reference.id);
      const cell = card
        ? (card.blocks ?? []).flatMap((block) => Object.entries(block.cells ?? {}).filter(([key, one]) => one.hash && (block.rows ?? []).find((row) => row.id === key.split("/")[1])?.label?.toLowerCase() === words.split(", ")[0]).map(([key, one]) => [key, one]))[0]
        : null;
      const shown = cell ? cellPicture(card, cell[0], cell[1]) : pictureOf(found.reference);
      items.push({
        id: idFor("copies", "styles", set.id, found.reference.id),
        kind: "copies",
        title: `${set.name} looks like ${like}`,
        suggestion: `Replace it with ${like}`,
        pictures: [shown, pictureOf(set)].filter(Boolean),
        screens: plainScreens([set], shots),
        files: filesOf([set, found.reference]),
      });
    }
  }

  /* Drawn by hand: a source of raw controls (a class that is no part, or what a capture says drew them) whose measured instances
     mostly look exactly like one part at rest; then all its instances are copies of that part. */
  const bySource = new Map();
  for (const one of copyCandidates(plan, shots)) bySource.set(one.cls, [...(bySource.get(one.cls) ?? []), one]);
  const copies = new Map();
  for (const list of bySource.values()) {
    if (list.some((one) => copied.has(sets.find((set) => set.part === one.cls)?.id))) continue;
    const votes = new Map();
    let measured = 0;
    for (const one of list) {
      const look = copyLooks[one.key];
      if (!one.measure || !look) continue;
      measured += 1;
      /* Its look and about its size: a wide row with a key's fill and type is not a key. */
      const part = sets.find((set) => set.job === one.job && looks[set.id] && samePartLook(looks[set.id], look) && aboutAsWide(set, one.box));
      if (part) votes.set(part.id, (votes.get(part.id) ?? 0) + 1);
    }
    const [best, n] = [...votes].sort((a, b) => b[1] - a[1])[0] ?? [];
    if (!best || n * 2 <= measured) continue;
    const part = sets.find((set) => set.id === best);
    const group = copies.get(part.id) ?? copies.set(part.id, { part, job: list[0].job, members: [] }).get(part.id);
    for (const one of list) group.members.push({ canvas: one.shot.canvas, screenId: one.shot.screenId, file: one.shot.file, box: one.box, by: one.cls, look: copyLooks[one.key] ?? "", ...(one.shot.scale > 1 ? { scale: one.shot.scale } : {}) });
  }
  for (const { part, job, members } of copies.values()) {
    const count = members.length;
    const them = count === 1 ? "it" : "them";
    const variant = part.variants?.[0]?.label ?? "Default";
    const screens = [];
    for (const one of members) {
      const at = screens.find((screen) => screen.canvas === one.canvas && screen.screenId === one.screenId);
      if (at) at.boxes.push(one.box);
      else screens.push({ canvas: one.canvas, screenId: one.screenId, boxes: [one.box] });
    }
    items.push({
      id: idFor("copies", part.id, ...[...new Set(members.map((one) => one.by))].sort()),
      kind: "copies",
      title: `${count} hand-drawn ${plural(job, count)} ${count === 1 ? "looks" : "look"} like ${part.name} · ${variant}`,
      suggestion: `Replace ${them} with ${part.name}, variant ${variant}`,
      pictures: picturesOf([part]),
      crop: shownMembers({ members }),
      screens,
      files: filesOf([part]),
      confidence: "lower",
    });
  }

  /* Parts nothing plain tells apart: one job under one name, numbered. */
  const unnamed = new Map();
  for (const set of sets) if (set.twin && set.twin.by === null) unnamed.set(set.twin.of, [...(unnamed.get(set.twin.of) ?? []), set]);
  const together = new Set();
  for (const [of, members] of unnamed) {
    if (members.length < 2) continue;
    for (const set of members) together.add(set.id);
    items.push({
      id: idFor("alike", "unnamed", ...members.map((set) => set.id).sort()),
      kind: "alike",
      title: `Nothing tells ${listed(members.map((set) => set.name), members.length)} apart`,
      suggestion: `Merge them into one ${of}, with a variant for each`,
      pictures: picturesOf(members),
      screens: plainScreens(members, shots),
      files: filesOf(members),
    });
  }

  /* Two parts of one job whose pictures at rest look alike: the same part twice. The most used keeps its name. */
  const looked = sets.filter((set) => PLAIN_LOOK_JOBS.includes(set.job) && looks[set.id] && !together.has(set.id) && !copied.has(set.id));
  const root = new Map(looked.map((set) => [set.id, set.id]));
  const find = (id) => (root.get(id) === id ? id : find(root.get(id)));
  for (let a = 0; a < looked.length; a += 1)
    for (let b = a + 1; b < looked.length; b += 1)
      if (looked[a].job === looked[b].job && samePartLook(looks[looked[a].id], looks[looked[b].id]) && aboutAsWide(looked[a], looked[b].variants?.find((one) => one.size)?.size))
        root.set(find(looked[b].id), find(looked[a].id));
  const alike = new Map();
  for (const set of looked) alike.set(find(set.id), [...(alike.get(find(set.id)) ?? []), set]);
  for (const list of alike.values()) {
    if (list.length < 2) continue;
    const members = [...list].sort((a, b) => usedOn(b) - usedOn(a) || sets.indexOf(a) - sets.indexOf(b));
    const [keep, ...rest] = members;
    items.push({
      id: idFor("alike", "looks", ...members.map((set) => set.id).sort()),
      kind: "alike",
      title: `${listed(members.map((set) => set.name), members.length)} look and work alike`,
      suggestion: `Merge them into one ${keep.name}, with ${listed(rest.map((set) => set.name), rest.length)} as ${rest.length === 1 ? "a variant" : "variants"}`,
      pictures: picturesOf(members),
      screens: plainScreens(members, shots),
      files: filesOf(members),
      confidence: "lower",
    });
  }
  return items;
}

/**
 * Each plain part's look at rest, and each copy candidate's, read from the pictures: the part's Default variant cut exactly from
 * the screen it was recorded on (its plan's `from`), and each candidate from its screen, both read by `pictureLook` at the
 * picture's scale. Returns `{ looks, copyLooks }`; a picture that does not decode reads as no look.
 */
export async function plainLooks({ canvasDir, plan, shots, browser }) {
  const scaleOf = new Map(shots.map((shot) => [`${shot.canvas}/${shot.file}`, shot.scale ?? 1]));
  const bytesOf = new Map();
  const read = (canvas, file) => {
    const key = `${canvas}/${file}`;
    if (!bytesOf.has(key)) {
      try {
        bytesOf.set(key, fs.readFileSync(path.join(canvasDir, "shots", canvas, file)));
      } catch {
        bytesOf.set(key, null);
      }
    }
    return bytesOf.get(key);
  };
  const wanted = [];
  for (const set of plainSets(plan)) {
    const from = (set.variants ?? []).find((one) => one.from?.box)?.from;
    if (from) wanted.push({ kind: "look", id: set.id, canvas: from.canvas, file: from.file, box: from.box });
  }
  for (const one of copyCandidates(plan, shots)) if (one.measure) wanted.push({ kind: "copy", id: one.key, canvas: one.shot.canvas, file: one.shot.file, box: one.box });
  const items = wanted.map((one) => ({ ...one, bytes: read(one.canvas, one.file), scale: scaleOf.get(`${one.canvas}/${one.file}`) ?? 1 })).filter((one) => one.bytes);
  const looks = {};
  const copyLooks = {};
  if (items.length === 0) return { looks, copyLooks };
  const context = await browser.newContext();
  try {
    const crops = await cropPictures({ context, items, room: 0 });
    crops.forEach((bytes, at) => {
      if (!bytes) return;
      const one = items[at];
      try {
        const look = lookString(pictureLook(decodePng(bytes), { scale: one.scale }));
        (one.kind === "look" ? looks : copyLooks)[one.id] = look;
      } catch {
        /* A crop that does not decode is no look. */
      }
    });
  } finally {
    await context.close();
  }
  return { looks, copyLooks };
}

/** What a held item says instead of its suggestion: its fix is in, and its card waits for the reviewer. */
export const FIXED_SUGGESTION = "Fixed, waiting for the note on it to be approved";

/**
 * The items of the last audit that a note not yet approved sits on (`cleanup:<id>` in the Design System's review file, read as it
 * is, never written), marked fixed: what the next audit keeps when it no longer finds them.
 */
export function heldItems(canvasDir) {
  let notes = [];
  try {
    const file = JSON.parse(fs.readFileSync(path.join(canvasDir, "comments", "design-system.json"), "utf8"));
    notes = (file.comments ?? []).filter((one) => (!one.kind || one.kind === "note") && String(one.screenId ?? "").startsWith("cleanup:"));
  } catch {
    return [];
  }
  if (notes.length === 0) return [];
  let last = [];
  try {
    last = JSON.parse(fs.readFileSync(path.join(canvasDir, CLEANUP_FILE), "utf8")).items ?? [];
  } catch {
    last = [];
  }
  /* An item the last audit no longer had (it left before this rule) comes back from its note's own record, as the viewer draws
     it (`withHeldCleanup` in core/canvas-view.tsx): its kind from its id, its title the note's label, its file the note's route. */
  const out = [];
  for (const note of notes) {
    const id = note.screenId.slice("cleanup:".length);
    if (out.some((one) => one.id === id)) continue;
    const item = last.find((one) => one.id === id);
    out.push(
      item
        ? { ...item, fixed: true, suggestion: FIXED_SUGGESTION }
        : { id, kind: id.split("-")[0], title: note.label ?? id, suggestion: FIXED_SUGGESTION, pictures: [], screens: [], files: note.route ? [note.route] : [], fixed: true },
    );
  }
  return out;
}

/**
 * Runs the audit and writes design-canvas/generated/cleanup.json and the cut-out pictures. `browser` cuts the pictures (the
 * screens' pictures decode in a page, as visual-delta.mjs does). Returns { items, kept }.
 */
export async function writeAudit({ canvasDir, index, system, shared, jobOf, browser }) {
  const kept = readKept(canvasDir);
  /* A plain app's parts are read from what its screens record (`plainItems`); any other plan has none of them. */
  let plan = null;
  try {
    /* The plan system-generate.mjs writes (`planFile`), read here by its path: this module runs inside components.mjs. */
    plan = JSON.parse(fs.readFileSync(path.join(canvasDir, "generated", "system-plan.json"), "utf8"));
  } catch {
    plan = null;
  }
  let plain = [];
  if (plainSets(plan).length > 0) {
    const drawn = shotsWithDrew(canvasDir);
    const { looks, copyLooks } = await plainLooks({ canvasDir, plan, shots: drawn, browser });
    /* The product's stylesheets, from the project the canvas folder sits in. */
    let styles = null;
    try {
      styles = classStyles(productCss(path.dirname(canvasDir)));
    } catch {
      styles = null;
    }
    plain = plainItems({ plan, system, shots: drawn, looks, copyLooks, styles });
  }
  /* On a plain app a hand-drawn copy is offered only when it looks like a part (`plainItems`): the captures' copies are read there. */
  const copied = plain.length > 0 || plainSets(plan).length > 0 ? { shots: [], dropped: [] } : await realCopies({ canvasDir, system, jobOf, shots: shotsWithCopies(canvasDir) });
  const all = [...auditItems({ index, system, shared, jobOf, plan, shots: copied.shots }), ...plain, ...codeItems({ plan, system })];
  const items = all.filter((item) => !kept[item.id]);
  /* A note keeps its card until it is approved, as a note keeps a part's (system-capture.mjs `holdsFrom`): an item this audit no
     longer finds (its fix applied) stays, marked fixed, with its last pictures, while a note on it waits for Approve. */
  const held = heldItems(canvasDir).filter((item) => !items.some((one) => one.id === item.id));
  const heldFiles = new Map();
  for (const item of held)
    for (const one of item.pictures ?? [])
      if (String(one.src).startsWith("_cleanup/")) {
        try {
          heldFiles.set(one.src, fs.readFileSync(path.join(canvasDir, "shots", one.src)));
        } catch {
          /* A picture already gone is drawn as the card's empty place. */
        }
      }
  const shotsDir = path.join(canvasDir, CLEANUP_SHOTS);
  fs.rmSync(shotsDir, { recursive: true, force: true });
  fs.mkdirSync(shotsDir, { recursive: true });
  for (const [src, bytes] of heldFiles) fs.writeFileSync(path.join(canvasDir, "shots", src), bytes);
  const cutting = items.filter((item) => item.crop?.length);
  if (cutting.length > 0) {
    const context = await browser.newContext();
    try {
      for (const item of cutting) {
        const crops = await cropPictures({
          context,
          items: item.crop.map((one) => ({ bytes: fs.readFileSync(path.join(canvasDir, "shots", one.canvas, one.file)), box: one.box, scale: one.scale ?? 1 })),
        });
        crops.forEach((bytes, at) => {
          if (!bytes) return;
          const name = `${item.id}-${at}.png`;
          fs.writeFileSync(path.join(shotsDir, name), bytes);
          const one = item.crop[at];
          /* Laid out at its CSS size: a crop of a 2x picture keeps its pixels and takes the room a 1x crop takes. */
          const size = pngSize(bytes);
          const scale = one.scale ?? 1;
          item.pictures.push({ src: `_cleanup/${name}`, w: Math.round(size.w / scale), h: Math.round(size.h / scale), caption: one.screenId, canvas: one.canvas, screenId: one.screenId });
        });
      }
    } finally {
      await context.close();
    }
  }
  const written = [...items.map(({ crop: _crop, ...item }) => item), ...held];
  fs.mkdirSync(path.join(canvasDir, "generated"), { recursive: true });
  fs.writeFileSync(path.join(canvasDir, CLEANUP_FILE), `${JSON.stringify({ builtAt: new Date().toISOString(), items: written, kept: Object.keys(kept).length }, null, 2)}\n`);
  return { items: written, kept: Object.keys(kept).length, found: all.length, refused: copied.dropped.length };
}
