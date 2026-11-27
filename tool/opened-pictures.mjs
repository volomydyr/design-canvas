/**
 * design-canvas: the pictures the agent opened, so a note is marked worked only after the picture that shows its fix was looked at.
 *
 * An assertion proves text is in the page; only a look at the picture catches an overlay, a blank band or the wrong surface. So a
 * note is marked worked (`drain.mjs --shown-on`, `--all`, `round.mjs --drain`) only when the current picture of each frame it
 * names was opened since it was taken.
 *
 *   recorded   The canvas's hook, after a Read (PostToolUse), calls `recordOpened` with the file read. A frame's picture
 *              (`shots/<slug>/<file>`) records the hash of the bytes read; its small copy (`shots/<slug>/small/<file>`) the hash
 *              of the picture it was made with (the manifest's); a round's contact sheet (`rounds/<slug>/<round>/contact-sheet.png`)
 *              the hash of every picture it draws (its `delta.json`: frames that changed or are new; identical ones are only
 *              listed). One line each in `rounds/<slug>/opened.jsonl`, appended, so two reads at once never lose one.
 *   checked    `unopenedProblems`: a frame's picture counts as opened when its hash (the manifest's `hash`, the same hash of the
 *              same bytes) was recorded. A recapture that changed the picture needs a new opening; one that came out byte for
 *              byte the same keeps it. A record that is missing or cannot be read is no opening.
 *   scope      `pictureGate`: the rule holds in a project whose `.claude/settings.local.json` runs the canvas's hook, the one place
 *              an opening can be recorded from. Without that file, or with no canvas hook in it, nothing could ever be recorded,
 *              so drain is not held. An install from before the Read entry is held, and told to install again.
 *
 * Only node's own modules at the top: the hook loads this file on every Read of a canvas file.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";

/** Where a canvas's openings are kept. */
export const openedFile = (canvasDir, slug) => path.join(canvasDir, "rounds", slug, "opened.jsonl");

const SLUG = /^[a-z0-9][a-z0-9-]*$/;
const ROUND = /^\d{8}-\d{6}$/;
/** A page of a round's contact sheet: `contact-sheet.png`, then `contact-sheet-2.png`, ... (`pageFile` in contact-sheet.mjs). */
const SHEET_PAGE = /^contact-sheet(?:-\d+)?\.png$/;
/** Past this size the record keeps only the newest opening of each picture. */
const COMPACT_AT = 256 * 1024;
const hashOf = (bytes) => createHash("sha256").update(bytes).digest("hex").slice(0, 16);

const readJson = (file) => {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
};
const shotsOf = (canvasDir, slug) => readJson(path.join(canvasDir, "shots", slug, "manifest.json"))?.shots ?? [];

/** The canvas folder a file sits in: the nearest `design-canvas/` above it that holds pictures, or null. */
function canvasDirOf(file) {
  for (let dir = path.dirname(file); ; dir = path.dirname(dir)) {
    if (path.basename(dir) === "design-canvas" && existsSync(path.join(dir, "shots"))) return dir;
    if (path.dirname(dir) === dir) return null;
  }
}

/**
 * The frames a contact sheet page draws, with the hash of each picture drawn: from the report beside it, narrowed to that page's
 * frames when the sheet came in pages (`contact-sheet.json`). A sheet from before pages draws every changed or new frame.
 */
function sheetFrames(sheet) {
  const pages = readJson(path.join(path.dirname(sheet), "contact-sheet.json"))?.pages;
  const page = Array.isArray(pages) ? pages.find((one) => one?.file === path.basename(sheet)) : null;
  if (Array.isArray(pages) && !page) return [];
  const onPage = page && Array.isArray(page.frames) ? new Set(page.frames) : null;
  return (readJson(path.join(path.dirname(sheet), "delta.json"))?.frames ?? [])
    .filter((frame) => (frame?.status === "changed" || frame?.status === "new") && typeof frame.id === "string" && typeof frame.afterHash === "string")
    .filter((frame) => !onPage || onPage.has(frame.id))
    .map((frame) => ({ frame: frame.id, hash: frame.afterHash }));
}

/** The canvas and the openings a file read stands for: a frame's picture or its small copy, or a round's contact sheet. */
function openingsOf(file) {
  const canvasDir = canvasDirOf(file);
  if (!canvasDir) return null;
  const [area, slug, ...rest] = path.relative(canvasDir, file).split(path.sep);
  if (!SLUG.test(slug ?? "")) return null;
  if (area === "shots" && rest.length > 0) {
    const small = rest[0] === "small";
    const name = (small ? rest.slice(1) : rest).join("/");
    const shot = shotsOf(canvasDir, slug).find((one) => one?.file === name);
    if (!shot?.screenId) return null;
    const hash = small ? shot.hash : hashOf(readFileSync(file));
    return typeof hash === "string" ? { canvasDir, slug, openings: [{ frame: shot.screenId, hash }] } : null;
  }
  if (area === "rounds" && rest.length === 2 && ROUND.test(rest[0]) && SHEET_PAGE.test(rest[1]))
    return { canvasDir, slug, openings: sheetFrames(file) };
  return null;
}

/** Keep the newest line of each picture, when the record has grown past its size. */
function compact(file) {
  try {
    if (statSync(file).size < COMPACT_AT) return;
    const newest = new Map();
    for (const line of readFileSync(file, "utf8").split("\n")) {
      try {
        const one = JSON.parse(line);
        newest.set(`${one.frame}\n${one.hash}`, line);
      } catch {
        /* A line that cannot be read is dropped. */
      }
    }
    writeFileSync(file, [...newest.values()].map((line) => `${line}\n`).join(""));
  } catch {
    /* Left as it is. */
  }
}

/** Record a file read with the Read tool. Returns how many pictures it opened (none for any other file). */
export function recordOpened(file, at = new Date().toISOString()) {
  let found = null;
  try {
    found = openingsOf(path.resolve(file));
  } catch {
    return 0;
  }
  if (!found || found.openings.length === 0) return 0;
  const record = openedFile(found.canvasDir, found.slug);
  mkdirSync(path.dirname(record), { recursive: true });
  appendFileSync(record, found.openings.map((one) => `${JSON.stringify({ ...one, at })}\n`).join(""));
  compact(record);
  return found.openings.length;
}

/** The hashes of a frame's pictures that were opened. Empty when the record is missing or cannot be read. */
export function openedHashes(canvasDir, slug, frame) {
  const hashes = new Set();
  let text = "";
  try {
    text = readFileSync(openedFile(canvasDir, slug), "utf8");
  } catch {
    return hashes;
  }
  for (const line of text.split("\n")) {
    try {
      const one = JSON.parse(line);
      if (one?.frame === frame && typeof one.hash === "string") hashes.add(one.hash);
    } catch {
      /* A line that cannot be read is no opening. */
    }
  }
  return hashes;
}

/**
 * Whether drain is held to the rule in this project (`on`), and whether its hooks record a Read (`records`). A settings file that
 * cannot be read holds it, with nothing known to record.
 */
export async function pictureGate(root) {
  const file = path.join(root, ".claude", "settings.local.json");
  if (!existsSync(file)) return { on: false, records: false };
  const { runsCanvasHook } = await import("../scripts/seams.mjs");
  let hooks;
  try {
    hooks = JSON.parse(readFileSync(file, "utf8").replace(/^﻿/, ""))?.hooks ?? {};
  } catch {
    return { on: true, records: false };
  }
  const entries = (event) => (Array.isArray(hooks?.[event]) ? hooks[event] : []).filter((entry) => (entry?.hooks ?? []).some((hook) => runsCanvasHook(hook?.command)));
  const covers = (matcher, tool) => {
    if (matcher === undefined || matcher === "" || matcher === "*") return true;
    try {
      return new RegExp(`^(?:${matcher})$`).test(tool);
    } catch {
      return false;
    }
  };
  const on = Object.keys(hooks ?? {}).some((event) => entries(event).length > 0);
  return { on, records: entries("PostToolUse").some((entry) => covers(entry.matcher, "Read")) };
}

/**
 * The newest round's contact sheet that draws every one of these pictures, relative to the project, or null: the one page that
 * draws them all, else the pages that do together.
 */
function sheetShowing(root, canvasDir, slug, pictures) {
  const dir = path.join(canvasDir, "rounds", slug);
  let rounds = [];
  try {
    rounds = readdirSync(dir).filter((name) => ROUND.test(name)).sort().reverse();
  } catch {
    return null;
  }
  const shows = (drawn, picture) => drawn.some((one) => one.frame === picture.frame && one.hash === picture.hash);
  for (const name of rounds) {
    let files = [];
    try {
      files = readdirSync(path.join(dir, name)).filter((file) => SHEET_PAGE.test(file));
    } catch {
      continue;
    }
    const pages = files
      .sort((a, b) => (Number(/-(\d+)\./.exec(a)?.[1] ?? 1) - Number(/-(\d+)\./.exec(b)?.[1] ?? 1)))
      .map((file) => ({ sheet: path.join(dir, name, file), drawn: sheetFrames(path.join(dir, name, file)) }));
    const whole = pages.find((one) => pictures.every((picture) => shows(one.drawn, picture)));
    if (whole) return path.relative(root, whole.sheet).split(path.sep).join("/");
    const needed = pages.filter((one) => pictures.some((picture) => shows(one.drawn, picture)));
    if (needed.length > 0 && pictures.every((picture) => needed.some((one) => shows(one.drawn, picture))))
      return needed.map((one) => path.relative(root, one.sheet).split(path.sep).join("/")).join(" and ");
  }
  return null;
}

/** The pictures of these frames that were not opened since they were taken: `{ frame, hash, file }` each. */
function unopenedOf({ frames, shots, canvasDir, slug }) {
  const byId = new Map((shots ?? []).map((shot) => [shot.screenId, shot]));
  const unopened = [];
  for (const frame of frames ?? []) {
    const shot = byId.get(frame);
    if (!shot) continue;
    if (typeof shot.hash !== "string" || !openedHashes(canvasDir, slug, frame).has(shot.hash)) unopened.push({ frame, hash: shot.hash, file: shot.file });
  }
  return unopened;
}

/** The picture files themselves, relative to the project. */
const filesOf = (root, canvasDir, slug, pictures) =>
  pictures.map((one) => path.relative(root, path.join(canvasDir, "shots", slug, String(one.file ?? `${one.frame}.webp`))).split(path.sep).join("/"));

/** What to open to see these pictures: the newest round's contact sheet that draws them all, else the pictures themselves. */
export function whatToOpen({ root, canvasDir, slug, pictures }) {
  return sheetShowing(root, canvasDir, slug, pictures) ?? filesOf(root, canvasDir, slug, pictures).join(" and ");
}

/** The line a refusal adds when this project's hooks record no Read. */
const REINSTALL =
  `. This project's canvas hooks do not record an opened picture yet: run node <skill>/scripts/install-canvas.mjs in this ` +
  `checkout and start a new session, since hooks are read when a session starts`;

/**
 * One sentence when a worked note's frames show pictures nobody opened since they were taken, else none. `frames` are the note's
 * `--shown-on` frames, `shots` the canvas's manifest list; a frame with no picture is `shownOnProblems`'s to name.
 */
export function unopenedProblems({ comment, frames, shots, root, canvasDir, slug, records }) {
  const unopened = unopenedOf({ frames, shots, canvasDir, slug });
  if (unopened.length === 0) return [];
  const sheet = sheetShowing(root, canvasDir, slug, unopened);
  return [
    `${comment.id}: the picture of ${unopened.map((one) => one.frame).join(" and ")} was not opened since it was taken, so nobody has ` +
      `looked at the fix: open ${filesOf(root, canvasDir, slug, unopened).join(" and ")} with the Read tool` +
      `${sheet ? `, or the round's contact sheet ${sheet}, which shows it` : ""}, check the fix is there, then mark the note worked again` +
      (records ? "" : REINSTALL),
  ];
}

/**
 * For a round that was asked to mark notes worked right after photographing them: which of them wait for a look at their new
 * pictures (`waiting`, drained later by the agent), which drain now (`now`), the `--shown-on` text for each part, and the pictures
 * to open. `shownOn` is the parsed `--shown-on` (`parseShownOn`). Nothing waits in a project the rule does not hold in.
 */
export async function splitForLook({ root, canvasDir, slug, ids, shownOn }) {
  const gate = await pictureGate(root);
  const shots = readJson(path.join(canvasDir, "shots", slug, "manifest.json"))?.shots ?? [];
  const waiting = [];
  const pictures = [];
  for (const id of ids) {
    const unopened = gate.on ? unopenedOf({ frames: shownOn?.[id], shots, canvasDir, slug }) : [];
    if (unopened.length === 0) continue;
    waiting.push(id);
    for (const one of unopened) if (!pictures.some((seen) => seen.frame === one.frame)) pictures.push(one);
  }
  const shownText = (list) =>
    list
      .filter((id) => shownOn?.[id]?.length)
      .map((id) => `${id}:${shownOn[id].join("+")}`)
      .join(",");
  return {
    waiting,
    now: ids.filter((id) => !waiting.includes(id)),
    shownNow: shownText(ids.filter((id) => !waiting.includes(id))),
    shownWaiting: shownText(waiting),
    pictures,
    reinstall: gate.on && !gate.records && waiting.length > 0 ? REINSTALL.slice(2) : null,
  };
}
