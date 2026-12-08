/**
 * design-canvas — which frames the oracle's live Open pass visits, and which the preflight's live pass need not open again
 * (its memory, further down).
 *
 * The oracle opens a frame's Open destination on the served dev server and re-proves its claims there. Opening every route on
 * every round makes a dev server compile the whole app and grow its memory, and it cannot be restarted under someone using it,
 * so only frames that changed are visited.
 *
 * Visited by default: the frames whose Open may land somewhere else than it did when it was last proved. `capture.mjs` writes
 * the frames it re-photographed whose Open changed (`markRetaken`: never proved, or a new route, steps or network rules,
 * `openStamp`) into `design-canvas/rounds/<slug>/live-unproven.json` (scratch, gitignored, like everything under `rounds/`); the
 * oracle reads it, visits exactly those frames, and takes a frame off the list only when its visit was clean. A frame retaken
 * only because its code or its claims changed keeps its proof: the capture has just read its claims on the page, and its Open
 * goes to the same address with the same presses. So the list is still right after a check that could not open a frame: a
 * frame stays on it until a visit proves it. Frames the capture did not touch are not opened at all, and the oracle says how
 * many it left alone and which flag opens them.
 *
 *   --only a,b      visit exactly these frames, whether or not they changed
 *   --live-all      visit every frame, to prove a whole canvas
 *   --live-later    visit none now: only for a phone app whose driver reads no tree of the app (today's React Native canvases,
 *                   opened by deep links: explore-round.mjs); its frames wait for a check that can open them. The oracle refuses
 *                   it on a web app, and on a phone app whose driver reads the tree, whose Open it proves on the device now
 *
 * How a project's Open is proved (`openProofOf`): in the browser on the web; on the device for a phone or tablet app whose driver
 * reads the app's tree (`deviceOpenPass`, further down: each frame opened fresh at its address through the driver, its steps
 * pressed, its claims read on the open surface, the tree's state compared with the one its capture recorded, and a picture taken
 * and compared with its own); later where the driver reads none.
 *
 * A missing or unreadable list means nothing was photographed since the last proof, which is an answer and not an error: the
 * oracle still runs every other check, and says what it skipped.
 *
 * A proof holds only for the address it ran on. Each clean visit records the app address it was made on (`provenOn` in the same
 * file). A frame proved on another address (a production build, an earlier address of the app, a different port) or with no
 * recorded address is opened again on the next check against the current one, so an Open is proved where it is pressed.
 *
 * A proof holds only for the way it was made. Each clean visit also records how it was proved (`provenHow`, `proofKind`): the
 * proof's version and whether the project films, with a fingerprint of its camera clip. A proof of another version, or made
 * before the clip was named, changed or lost, is not trusted: the next check opens that frame again.
 *
 * A frame owed a visit may already be proved by this run's exploration (`exploredProofs`): the explorer opened it on the very
 * address Open lands on, pressed the steps it declares, read its claims, and the capture adopted that picture. Such a frame is
 * recorded proved with the kind `exploredKind` and not opened again. A frame this run's capture photographed itself on that
 * address, as declared now, is proved the same way by that visit (`capturedMiss`, kind `capturedKind`): the capture opens it
 * fresh, presses its steps and reads its claims through the modules the check's own visit uses. A few samples per canvas are
 * still opened, because neither takes the canvas server's way in. Under `--only` or `--live-all` every frame is visited as before.
 *
 * On a phone or tablet the capture's visit proves a frame the same way (`deviceCapturedMiss`, `deviceCapturedProofs`): the device
 * capture opens each frame by the same launch at its address as the check's visit (the driver's `open`), presses its steps with
 * device-steps.mjs, reads its claims and records the state signature the check would compare, and `markRetaken` records the
 * device address and time it photographed each frame. Without it every captured frame was opened a second time, about half a
 * minute each on a simulator. The same samples are still opened, since the capture sends no Open press of its own.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

import { driverNameOf } from "./drivers/index.mjs";
import { compareRgba, FLAG_PCT, PIXEL_TOLERANCE } from "./visual-delta.mjs";

/** Where a canvas's unproven frames are kept: scratch, per canvas, under the rounds folder the installer gitignores. */
export const unprovenFile = (canvasDir, slug) => path.join(canvasDir, "rounds", slug, "live-unproven.json");

/**
 * One app address in the form proofs are compared in: origin and path, no trailing slash, no query or hash. A device address
 * (`deviceAddress`, `ios-simulator:<app id>`) has no origin, and is compared whole.
 */
export function addressOf(url) {
  try {
    const parsed = new URL(url);
    if (!/^https?:$/.test(parsed.protocol)) return String(url).split(/[?#]/)[0];
    return `${parsed.origin}${parsed.pathname.replace(/\/+$/, "")}`;
  } catch {
    return String(url ?? "");
  }
}

/**
 * How an Open is proved, as one string a proof carries. Version 2 is the check whose browser has no camera and no granted
 * permission (a real viewer's may have neither); a version-1 proof (a fake camera) carries no kind and is visited again.
 * `feed` is the camera clip's file when the project films (`cameraFeedFile`), else null.
 */
export const PROOF_VERSION = 3;
export function proofKind(feed) {
  if (!feed) return `v${PROOF_VERSION} no camera clip`;
  let print = "unreadable";
  try {
    print = createHash("sha1").update(readFileSync(feed)).digest("hex").slice(0, 12);
  } catch {
    /* A clip that cannot be read proves nothing: its kind matches no earlier proof. */
  }
  return `v${PROOF_VERSION} camera clip ${print}`;
}

/**
 * The whole record: the frames waiting for a visit, the address and way each proved frame was proved, and the Open stamp each
 * was last captured with (`openOf`, `openStamp`). Unreadable is empty.
 */
function readRecord(canvasDir, slug) {
  const file = unprovenFile(canvasDir, slug);
  const empty = { frames: new Set(), provenOn: new Map(), provenHow: new Map(), openOf: new Map(), capturedOn: new Map() };
  if (!existsSync(file)) return empty;
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8"));
    const frames = new Set((Array.isArray(parsed.frames) ? parsed.frames : []).filter((id) => typeof id === "string"));
    const strings = (value) => new Map(Object.entries(value && typeof value === "object" ? value : {}).filter(([, one]) => typeof one === "string"));
    const capturedOn = new Map(
      Object.entries(parsed.capturedOn && typeof parsed.capturedOn === "object" ? parsed.capturedOn : {}).filter(([, one]) => typeof one?.address === "string" && typeof one?.at === "string"),
    );
    return { frames, provenOn: strings(parsed.provenOn), provenHow: strings(parsed.provenHow), openOf: strings(parsed.openOf), capturedOn };
  } catch {
    return empty;
  }
}

/** The frames waiting for a live visit. An absent, empty or unreadable file is an empty set. */
export const readUnproven = (canvasDir, slug) => readRecord(canvasDir, slug).frames;

/** Frame id to the address its last clean live visit ran on. A frame with no entry has no recorded proof. */
export const readProvenOn = (canvasDir, slug) => readRecord(canvasDir, slug).provenOn;

/** Frame id to how its last clean live visit proved it (`proofKind`). A frame with no entry was proved by an older check. */
export const readProvenHow = (canvasDir, slug) => readRecord(canvasDir, slug).provenHow;

/** Frame id to the Open stamp it was last captured with (`openStamp`). */
export const readOpenOf = (canvasDir, slug) => readRecord(canvasDir, slug).openOf;

/** Frame id to where and when the capture last photographed it (`{ address, at }`, `markRetaken`). */
export const readCapturedOn = (canvasDir, slug) => readRecord(canvasDir, slug).capturedOn;

/** Written whole and renamed into place, so a capture killed mid-write cannot leave half a list for the oracle to read. */
function write(canvasDir, slug, { frames, provenOn, provenHow, openOf = new Map(), capturedOn = new Map() }) {
  const file = unprovenFile(canvasDir, slug);
  mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.tmp`;
  writeFileSync(
    temp,
    `${JSON.stringify(
      {
        contract:
          "Frames whose Open waits for a live visit, the app address each proved frame passed on and how it was proved, the Open stamp (route, steps, network rules) each frame was last captured with, and the app address and time of that capture. Written by capture.mjs and check-canvas.mjs. Scratch.",
        frames: [...frames].sort(),
        provenOn: Object.fromEntries([...provenOn].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))),
        provenHow: Object.fromEntries([...provenHow].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))),
        openOf: Object.fromEntries([...openOf].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))),
        ...(capturedOn.size > 0 ? { capturedOn: Object.fromEntries([...capturedOn].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) } : {}),
      },
      null,
      2,
    )}\n`,
    "utf8",
  );
  renameSync(temp, file);
}

/** The capture re-photographed these frames: their Open destinations are unproven until a live visit passes. */
export function markUnproven(canvasDir, slug, ids) {
  const record = readRecord(canvasDir, slug);
  for (const id of ids) {
    record.frames.add(id);
    record.provenOn.delete(id);
    record.provenHow.delete(id);
    record.openOf.delete(id);
    record.capturedOn.delete(id);
  }
  write(canvasDir, slug, record);
  return record.frames;
}

/**
 * What a frame's Open depends on, as one hash: where it goes (its address, pinned state, `opens`, the app it is on) and what is
 * done there (its steps, its own network rules and the canvas-wide ones, saves aside). Its claims, words and size are left out:
 * the capture reads the claims on the same page, so a frame retaken for those keeps the Open it proved.
 */
export function openStamp(screen, declaration) {
  return sha([
    screen.url ?? null,
    screen.route ?? null,
    screen.state ?? null,
    screen.opens ?? null,
    screen.app ?? null,
    screen.steps?.length ? screen.steps : null,
    screen.network?.length ? screen.network : null,
    (declaration?.network ?? []).filter((rule) => !("writes" in rule)),
  ]);
}

/** Does this frame, as declared now, owe a live visit: never proved, still waiting, or captured last with another Open? */
const owesVisit = (record, screen, declaration) =>
  record.frames.has(screen.id) || !record.provenOn.has(screen.id) || record.openOf.get(screen.id) !== openStamp(screen, declaration);

/**
 * The capture re-photographed these frames (`screens`, as it read them, with its `declaration`): each whose Open changed since
 * it was proved is unproven until a live visit passes, and every one keeps the Open stamp it was captured with. A proof with no
 * stamp on record (an older record) is visited once more. `address` and `at`, when the capture names them, record where and when
 * it photographed them (`capturedMiss`); without them a frame's earlier record is dropped. Returns the ids now waiting for a
 * visit among `screens`.
 */
export function markRetaken(canvasDir, slug, screens, declaration, { address = null, at = null } = {}) {
  const record = readRecord(canvasDir, slug);
  const marked = [];
  for (const screen of screens) {
    if (owesVisit(record, screen, declaration)) {
      record.frames.add(screen.id);
      record.provenOn.delete(screen.id);
      record.provenHow.delete(screen.id);
      marked.push(screen.id);
    }
    record.openOf.set(screen.id, openStamp(screen, declaration));
    if (address && at) record.capturedOn.set(screen.id, { address: addressOf(address), at });
    else record.capturedOn.delete(screen.id);
  }
  write(canvasDir, slug, record);
  return marked;
}

/**
 * Before a capture, the frames the check's Open pass will visit after it (for the round's estimate): the retaken ones (`retake`)
 * whose Open changed, the ones still waiting, and the ones last proved on another address than `address`. A frame proved another
 * way (`provenHow`) is not counted: that needs the check's own camera settings, and it changes only when they do.
 */
export function checkToOpen({ canvasDir, slug, screens, retake = [], declaration, address = null }) {
  const record = readRecord(canvasDir, slug);
  const here = address ? addressOf(address) : null;
  const retaken = new Set(retake);
  return screens
    .filter(hasOpenDestination)
    .filter(
      (screen) =>
        record.frames.has(screen.id) ||
        (retaken.has(screen.id) && owesVisit(record, screen, declaration)) ||
        (here !== null && record.provenOn.get(screen.id) !== here),
    )
    .map((screen) => screen.id);
}

/**
 * These frames passed a live visit on `address` (the app address the check opened them on), proved as `how` says (`proofKind`).
 * `declared` (every frame the declaration still names) also drops frames that left it, so the record cannot grow for ever with
 * ids nobody will visit again.
 */
export function markProven(canvasDir, slug, ids, { declared, address, how } = {}) {
  const record = readRecord(canvasDir, slug);
  for (const id of ids) {
    record.frames.delete(id);
    if (address) record.provenOn.set(id, addressOf(address));
    if (how) record.provenHow.set(id, how);
    else record.provenHow.delete(id);
  }
  if (declared)
    for (const id of new Set([...record.frames, ...record.provenOn.keys(), ...record.provenHow.keys(), ...record.openOf.keys(), ...record.capturedOn.keys()]))
      if (!declared.has(id)) {
        record.frames.delete(id);
        record.provenOn.delete(id);
        record.provenHow.delete(id);
        record.openOf.delete(id);
        record.capturedOn.delete(id);
      }
  write(canvasDir, slug, record);
  return record.frames;
}

/* ------------------------------------------------------------------ the preflight's memory of what it proved */

/**
 * The preflight's live pass (`preflight.mjs --live`) opens a frame on the served app and reads its claims. A round that stops
 * (a failed frame, a failed capture) runs it again, so without a memory every retry re-proves every planned frame, minutes
 * each time. A clean visit is remembered here with what it depended on, and the next pass leaves that frame alone while all of
 * it holds:
 *   inputs  its declaration entry (label, note and kind aside), the canvas-wide network rules and viewport, the app address,
 *           the settings, the dismissals, and the tools that ran the visit, as one hash (`liveInputs`)
 *   code    every file its capture stamp reaches (its sources' imports, the global inputs, its pinned state), each hashed as
 *           the capture hashes it (`sourceStamp`), as one hash over the list kept in `closures`
 * A frame whose visit failed is forgotten, and one never proven has no entry, so both are opened. `--live-all` opens every frame.
 */
export const preflightFile = (canvasDir, slug) => path.join(canvasDir, "rounds", slug, "live-preflight.json");

/**
 * The inputs no import graph reaches, hashed into every screen's capture stamp and every preflight proof: the design tokens and
 * global stylesheet (wired in by the build) and the pin adapter. A file here that does not exist is skipped. The stylesheet sits
 * in the project's App Router folder: `app/` at the root, else `src/app/` (Next serves a root `app/` when both exist).
 */
export function globalInputs(root) {
  const appDir = !existsSync(path.join(root, "app")) && existsSync(path.join(root, "src", "app")) ? "src/app" : "app";
  return ["tailwind.config.ts", "tailwind.config.js", `${appDir}/globals.css`, "design-canvas/project/canvas-state-pin.tsx", "design-canvas/project/canvas-slot.tsx"];
}

/** The tool files a live visit runs through: a change to any of them is a new way of proving, so earlier proofs are not reused. */
export const LIVE_TOOL_FILES = [
  "preflight.mjs",
  "live-pass.mjs",
  "steps.mjs",
  "network.mjs",
  "browser-guards.mjs",
  "browser-lifecycle.mjs",
  "closure.mjs",
  "stack.mjs",
  "pin-stamp.mjs",
  "declarations.mjs",
  "dump-screens.mjs",
  "recapture.mjs",
  "project-settings.mjs",
];

const sha = (value) => createHash("sha256").update(typeof value === "string" ? value : JSON.stringify(value)).digest("hex").slice(0, 16);

/** The inputs of one frame's visit, as one hash: its entry without the words that change no page, and the run's context. */
export function liveInputs(screen, context) {
  const { label: _label, note: _note, kind: _kind, ...entry } = screen;
  return sha([entry, context]);
}

/** The hash of a file list at its current contents: `hashOf(rel)` is the capture's file stamp, cached by the caller. */
export const codeHash = (files, hashOf) => sha(files.map((rel) => [rel, hashOf(rel)]));

/** The memory as it is on disk: frames and the file lists they share. Absent or unreadable is empty. */
export function readMemory(canvasDir, slug) {
  try {
    const parsed = JSON.parse(readFileSync(preflightFile(canvasDir, slug), "utf8"));
    const object = (value) => (value && typeof value === "object" && !Array.isArray(value) ? value : {});
    return { frames: object(parsed.frames), closures: object(parsed.closures), lastRemembered: Array.isArray(parsed.lastRemembered) ? parsed.lastRemembered : [] };
  } catch {
    return { frames: {}, closures: {}, lastRemembered: [] };
  }
}

/** Is this frame's last clean visit still good: same inputs, and every file it depended on unchanged? */
export function stillProven(memory, id, inputs, hashOf) {
  const proof = memory.frames[id];
  if (!proof || proof.inputs !== inputs) return false;
  const files = memory.closures[proof.closure];
  return Array.isArray(files) && codeHash(files, hashOf) === proof.code;
}

/**
 * A clean visit. `files` and `code` are taken before the visit opens the page, so an edit made while it ran is a change next
 * time. Frames with the same file list share one entry in `closures`. `claims` are the claims the visit read on the page: the
 * static check of a changed frame (`staleClaims` in preflight-rules.mjs) counts them as proved while the code is the same.
 */
export function rememberProof(memory, id, { inputs, files, code, claims }) {
  const closure = sha(files);
  memory.closures[closure] = files;
  memory.frames[id] = { inputs, code, closure, ...(claims?.length ? { claims: [...claims] } : {}) };
}

/**
 * Did a live visit read this claim on the frame's code as it is now? Only the code is compared, not the run's other inputs: the
 * question is whether the page this code draws says it, which an address or a dismissal does not change.
 */
export function provenNow(memory, id, claim, hashOf) {
  const proof = memory?.frames?.[id];
  if (!proof || !Array.isArray(proof.claims) || !proof.claims.includes(claim)) return false;
  const files = memory.closures?.[proof.closure];
  return Array.isArray(files) && codeHash(files, hashOf) === proof.code;
}

/**
 * The order the live pass opens its frames in, as batches: the frames with a claim the static check found in none of their
 * current strings (`suspects`), then the other frames whose sources changed since their picture (`changed`), then the rest. The
 * pass stops after the first batch with a problem, so a stale claim is found in the minute it takes to open a few frames, not
 * after every frame of the canvas. Empty batches are left out; with nothing changed this is one batch in the declared order.
 */
export function liveTiers(targets, { suspects = new Set(), changed = new Set() } = {}) {
  const first = targets.filter((screen) => suspects.has(screen.id));
  const second = targets.filter((screen) => !suspects.has(screen.id) && changed.has(screen.id));
  const rest = targets.filter((screen) => !suspects.has(screen.id) && !changed.has(screen.id));
  return [first, second, rest].filter((tier) => tier.length > 0);
}

/** A failed visit: the frame is opened again next time, whatever else holds. */
export function forgetProof(memory, id) {
  delete memory.frames[id];
}

/**
 * Written whole and renamed into place; frames that left the declaration and file lists no frame uses are dropped.
 * `lastRemembered` is the frames the last pass left alone, for `round.mjs` to warm their routes before the capture.
 */
export function saveMemory(canvasDir, slug, memory, declared) {
  for (const id of Object.keys(memory.frames)) if (declared && !declared.has(id)) delete memory.frames[id];
  const used = new Set(Object.values(memory.frames).map((proof) => proof.closure));
  for (const key of Object.keys(memory.closures)) if (!used.has(key)) delete memory.closures[key];
  const file = preflightFile(canvasDir, slug);
  mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.tmp`;
  const contract = "Frames the preflight's live pass proved, with a hash of what each depended on. Written by preflight.mjs. Scratch.";
  writeFileSync(temp, `${JSON.stringify({ contract, lastRemembered: memory.lastRemembered ?? [], frames: memory.frames, closures: memory.closures }, null, 2)}\n`, "utf8");
  renameSync(temp, file);
}

/** A frame the live pass can open at all: it has a route of the app, and is not an explanation or preserved history. */
export const hasOpenDestination = (screen) => Boolean(screen.url) && !screen.explain && !screen.frozen;

/**
 * Which frames to open. `screens` is the served declaration's list; `only` the ids named with `--only` (empty when none); `all`
 * is `--live-all`; `unproven` the set read from disk. With `address` (the app this check opens), a frame whose recorded proof
 * (`provenOn`) is on another address, or that has none, is visited too; with `how` (this check's `proofKind`), so is a frame
 * proved another way (`provenHow`: an older check, or another camera clip, or none). Returns the frames to visit in declared order, how many
 * were left alone, the ids `--only` named that are no screen (a failure), and the ones it named that have nothing to open (a note).
 */
export function chooseLive({ screens, only = [], all = false, later = false, unproven = new Set(), address = null, provenOn = new Map(), how = null, provenHow = new Map() }) {
  const eligible = screens.filter(hasOpenDestination);
  const ids = new Set(screens.map((screen) => screen.id));
  const unknown = only.filter((id) => !ids.has(id));
  const unopenable = only.filter((id) => ids.has(id) && !eligible.some((screen) => screen.id === id));
  let visit;
  let why;
  let mode;
  if (later) {
    /* `--live-later`: the whole pass is left to the next check, and every frame waiting for it keeps waiting. */
    mode = "later";
    visit = [];
    why = "none now (--live-later): the next check opens the frames still waiting";
  } else if (all) {
    mode = "all";
    visit = eligible;
    why = "every frame (--live-all)";
  } else if (only.length > 0) {
    mode = "only";
    visit = eligible.filter((screen) => only.includes(screen.id));
    why = "the frames --only names";
  } else {
    mode = "changed";
    const here = address ? addressOf(address) : null;
    const elsewhere = (id) => here !== null && provenOn.get(id) !== here;
    const otherWay = (id) => how !== null && ![how, exploredKind(how), capturedKind(how)].includes(provenHow.get(id));
    visit = eligible.filter((screen) => unproven.has(screen.id) || elsewhere(screen.id) || otherWay(screen.id));
    const moved = visit.filter((screen) => !unproven.has(screen.id)).length;
    const away = visit.filter((screen) => !unproven.has(screen.id) && elsewhere(screen.id)).length;
    const elsewhereWhy = [
      away > 0 ? `${away} frame(s) proved last on another address than ${here}, or never` : null,
      moved > away ? `${moved - away} frame(s) proved by an older check or with another camera clip (${how})` : null,
    ].filter(Boolean).join(", and ");
    why = moved === 0
      ? "the frames whose Open changed since their last live visit"
      : moved === visit.length
        ? elsewhereWhy
        : `the frames whose Open changed since their last live visit, and ${elsewhereWhy}`;
  }
  return { visit, left: eligible.length - visit.length, eligible: eligible.length, unknown, unopenable, why, mode };
}

/* ------------------------------------------------------------------ Open proved by the exploration */

/**
 * How a frame proved by exploring is recorded: the check's own kind with that said, so a later check of the same kind keeps it
 * (`chooseLive`) and a check of another kind visits it as it visits any other proof.
 */
export const exploredKind = (how) => `${how}, by exploring`;

/** How a frame proved by its capture is recorded (`capturedMiss`), kept and redone as `exploredKind` is. */
export const capturedKind = (how) => `${how}, by its capture`;

const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/**
 * Whether an adopted picture's stamp is the explorer's. The capture writes the frame's current stamp on a picture it adopts, and
 * a screen shown again gains its repeats' arrows (`origins`, `handedOrigins` in capture.mjs), which changes `decl` alone. Such a
 * stamp still counts when the app's files are the explorer's and `ownArrowsDecl` (the frame's `declStamp` as declared now, with
 * only the arrows the explorer recorded) is the explorer's `decl`: every other part of the declaration (address, claims, steps,
 * viewport, storage, clock) is then the one the explorer opened.
 */
function sameStamp(stamp, entry, ownArrowsDecl) {
  if (same(stamp, entry.stamp)) return true;
  if (!stamp || !entry.stamp || !ownArrowsDecl || ownArrowsDecl !== entry.stamp.decl) return false;
  return ["product", "sources", "slotless"].every((part) => same(stamp[part], entry.stamp[part]));
}

/** What no visit outside the check proves (`exploredMiss`, `capturedMiss`), or null. */
function directVisitMiss(screen, { appUrl, base, forbid, films }) {
  if (!base) return "no app address";
  if (!appUrl || addressOf(appUrl) !== addressOf(base)) return "Open lands on another address than the settings' appUrl";
  if (films) return "the project films";
  if (forbid.length > 0) return "the canvas forbids text";
  if (!hasOpenDestination(screen)) return "no Open destination";
  if (screen.state || screen.opens || screen.app) return "a pinned state, an own address or another app";
  if (screen.network?.length) return "network rules of its own";
  if (screen.expectMissing?.length || screen.expectSelector) return "words it must not show, or a selector";
  return null;
}

/**
 * Why the explorer's visit of this frame does not prove its Open, or null when it does. It does when every one holds:
 *   - the explorer explored the address Open lands on: the hand-over's `base`, the explored declaration's `appUrl` and the
 *     settings' `appUrl` are all `base` (a server snap built for the explorer is another address, so its frames are visited);
 *   - the explorer declared this frame on the same route with the same steps the frame declares now;
 *   - the capture adopted the explorer's picture as this frame's (the manifest entry is the hand-over's: taken at, hash, stamp,
 *     or a stamp that differs only by the arrows a screen shown again gains, `sameStamp`), settled and with every claim met;
 *   - the frame's Open is the one it was captured with (`openOf`, `openStamp`);
 *   - nothing the explorer does not prove applies: a pinned state, `opens`, another app, its own network rules, words it must
 *     not show or a selector, a canvas that forbids text, a project that films.
 * A frame shown again on purpose (`repeats`) is passed the hand-over of the frame it repeats, whose picture its own is a copy of.
 */
export function exploredMiss(screen, { shot, hand, exploredFrame, exploredAppUrl, appUrl, base, openOf, network = [], forbid = [], films = false, ownArrowsDecl = null }) {
  const unprovable = directVisitMiss(screen, { appUrl, base, forbid, films });
  if (unprovable) return unprovable;
  const here = addressOf(base);
  if (!exploredAppUrl || addressOf(exploredAppUrl) !== here) return "explored on another address";
  if (!hand || addressOf(hand.base) !== here) return "not explored on this address";
  if (!exploredFrame) return "not a frame the explorer declared";
  if ((exploredFrame.route ?? null) !== (screen.route ?? null) || !same(exploredFrame.steps ?? [], screen.steps ?? [])) return "steps or route other than the explorer's";
  const entry = hand.entry ?? {};
  if (!shot || !shot.capturedAt || shot.capturedAt !== entry.capturedAt || shot.hash !== entry.hash || !sameStamp(shot.stamp, entry, ownArrowsDecl)) return "its picture is not the explorer's";
  if (!entry.stable || !Array.isArray(entry.claims) || entry.claims.some((claim) => !claim.met)) return "the explorer's picture did not settle or missed a claim";
  if ((entry.url ?? null) !== (screen.url ?? null)) return "the explorer's picture is of another address";
  if (!openOf || openOf !== openStamp(screen, { network })) return "its Open changed since its capture";
  return null;
}

/**
 * Why the capture's visit of this frame does not prove its Open, or null when it does: the capture opens the frame's address
 * fresh, presses its steps and reads its claims through the same modules as the check's own visit (steps.mjs). It does when
 * every one holds:
 *   - the capture photographed it on the address Open lands on (`capturedOn`, written by `markRetaken`), and the frame's picture
 *     is the one it took then (taken no later than that record);
 *   - the picture settled, every claim met, and it is of the frame's address;
 *   - the frame's declaration is the one it was photographed with: the picture's `decl` is one of `decls`, the frame's
 *     `declStamp` now, or with the arrows its picture records when those hold every arrow it declares (a screen shown again
 *     gains its repeats' arrows, which change `decl` alone): the same address, claims, steps, viewport, storage and clock;
 *   - the frame's Open is the one it was captured with (`openOf`, `openStamp`);
 *   - it is no frame shown again (`repeats`), whose picture is a copy and whose own steps the capture never pressed;
 *   - nothing a direct visit does not prove applies (`directVisitMiss`).
 */
export function capturedMiss(screen, { shot, capturedOn, decls = [], appUrl, base, openOf, network = [], forbid = [], films = false }) {
  const unprovable = directVisitMiss(screen, { appUrl, base, forbid, films });
  if (unprovable) return unprovable;
  if (screen.repeats) return "a frame shown again, whose picture is a copy";
  if (!capturedOn || capturedOn.address !== addressOf(base)) return "not photographed on this address";
  if (!shot || !shot.capturedAt || !(Date.parse(shot.capturedAt) <= Date.parse(capturedOn.at))) return "its picture is not the capture's";
  if (shot.stable === false || !Array.isArray(shot.claims) || shot.claims.some((claim) => !claim.met)) return "its picture did not settle or missed a claim";
  if ((shot.url ?? null) !== (screen.url ?? null)) return "its picture is of another address";
  if (!shot.stamp?.decl || !decls.includes(shot.stamp.decl)) return "declared otherwise since its capture";
  if (!openOf || openOf !== openStamp(screen, { network })) return "its Open changed since its capture";
  return null;
}

/**
 * Why the device capture's visit of this frame does not prove its Open, or null when it does (`capturedMiss` on a phone or tablet).
 * It does when every one holds:
 *   - the frame has an Open destination, is the project's own app (no `app`), is no frame shown again (`repeats`) and no fold of
 *     its own (`fold`, proved by the check of the phone folded that way);
 *   - the capture photographed it on this device address (`capturedOn`, `deviceAddress`), and the picture is the one it took then;
 *   - its picture read the app's tree (`claimsVerified`), settled, met every claim, recorded the state (`signature`) and is of the
 *     frame's address;
 *   - the frame is declared as it was photographed (`decls`) and its Open is the one it was captured with (`openOf`, `openStamp`).
 */
export function deviceCapturedMiss(screen, { shot, capturedOn, decls = [], address, openOf, network = [] }) {
  if (!hasOpenDestination(screen)) return "no Open destination";
  if (screen.app) return "a frame of another app";
  if (screen.repeats) return "a frame shown again, whose picture is a copy";
  if (screen.fold) return "a fold of its own";
  if (!address || !capturedOn || capturedOn.address !== addressOf(address)) return "not photographed on this device";
  if (!shot || !shot.capturedAt || !(Date.parse(shot.capturedAt) <= Date.parse(capturedOn.at))) return "its picture is not the capture's";
  if (shot.claimsVerified !== true || !shot.signature) return "its picture read no tree of the app";
  if (shot.stable === false || !Array.isArray(shot.claims) || shot.claims.some((claim) => !claim.met)) return "its picture did not settle or missed a claim";
  if ((shot.url ?? null) !== (screen.url ?? null)) return "its picture is of another address";
  if (!shot.stamp?.decl || !decls.includes(shot.stamp.decl)) return "declared otherwise since its capture";
  if (!openOf || openOf !== openStamp(screen, { network })) return "its Open changed since its capture";
  return null;
}

/** The frames still opened when others are proved without a visit: the one with the most steps, and the fleeting one with the most. */
function samplesOf(proven) {
  const most = (list) => list.reduce((best, screen) => ((screen.steps?.length ?? 0) > (best?.steps?.length ?? -1) ? screen : best), null);
  return [...new Set([most(proven), most(proven.filter((screen) => screen.fleeting))].filter(Boolean))];
}

/**
 * On a phone or tablet: splits the frames a check would visit (`visit`) into those the device capture proves (`captured`,
 * `deviceCapturedMiss` with `context.of(screen)`) and those still visited, the samples (`samplesOf`) among the latter. The shape
 * is `exploredProofs`'s, with nothing proved by exploring.
 */
export function deviceCapturedProofs(visit, context) {
  const proven = visit.filter((screen) => deviceCapturedMiss(screen, context.of(screen)) === null);
  const samples = samplesOf(proven);
  const kept = proven.filter((screen) => !samples.includes(screen));
  return { proven: [], captured: kept.map((screen) => screen.id), visit: visit.filter((screen) => !kept.includes(screen)), samples: samples.map((screen) => screen.id) };
}

/**
 * Splits the frames a check would visit (`visit`) into those this run's exploration proves (`proven`, `exploredMiss`), those its
 * capture proves (`captured`, `capturedMiss`, asked only of frames the exploration does not prove) and those still visited.
 * Proven frames are visited anyway where neither the explorer nor the capture takes their Open path (through the canvas server,
 * its replay of the steps): the one with the most steps (the first when none has steps), and the fleeting one with the most
 * steps, whose moment the replay holds its own way, chosen among both kinds. `samples` names them; a sample that fails leaves the
 * rest owed (check-canvas.mjs).
 */
export function exploredProofs(visit, context) {
  const byCapture = new Set();
  const proven = visit.filter((screen) => {
    const of = context.of(screen);
    if (exploredMiss(screen, of) === null) return true;
    if (!of.capture || capturedMiss(screen, { ...of, ...of.capture }) !== null) return false;
    byCapture.add(screen.id);
    return true;
  });
  const samples = samplesOf(proven);
  const kept = proven.filter((screen) => !samples.includes(screen));
  return {
    proven: kept.filter((screen) => !byCapture.has(screen.id)).map((screen) => screen.id),
    captured: kept.filter((screen) => byCapture.has(screen.id)).map((screen) => screen.id),
    visit: visit.filter((screen) => !kept.includes(screen)),
    samples: samples.map((screen) => screen.id),
  };
}

/** The one line the oracle prints about it, so a skipped frame is said out loud and the flag that opens it is named. */
export function describeLive(choice, { waiting = 0 } = {}) {
  /* Frames whose device was off or without the app were not visited: they are counted apart, never as visited. */
  const visited = Math.max(0, choice.visit.length - waiting);
  const explored = choice.explored ?? 0;
  const captured = choice.captured ?? 0;
  const byExploring = [
    explored > 0 ? `, ${explored} proved by this run's exploration (the explorer opened them on this address with the same steps, and the capture adopted its pictures)` : "",
    captured > 0 ? `, ${captured} proved by this run's capture (it opened them on this address with the same steps and read their claims)` : "",
    explored + captured > 0 && choice.samples?.length ? `, ${choice.samples.join(" and ")} visited anyway to prove the Open path` : "",
  ].join("");
  const base = `${visited} of ${choice.eligible} live Open destination(s) visited${waiting > 0 ? `, ${waiting} wait for their device` : ""}${byExploring}: ${choice.why}`;
  if (choice.left === 0) return base;
  return choice.mode === "changed"
    ? `${base}; ${choice.left} left alone, because their Open goes to the same address with the same presses as at their last live visit, photographed again or not (--live-all opens every frame)`
    : `${base}; ${choice.left} left alone (--live-all opens every frame)`;
}

/**
 * Where a frame's Open goes through the canvas server, as the viewer's Open button links it (`replayedOpen` in core/types.ts):
 * every frame on its route, a pinned one with its pin. On the app's host name, so the session's cookies go with it. Null when the
 * frame opens the app itself (`opens`, which this check does not visit, or a canvas served on the app's own address, which
 * replays nothing).
 */
export function replayedAddress(screen, { slug, canvasBase, base }) {
  if (screen.opens || !screen.route) return null;
  const through = new URL(canvasBase);
  if (through.origin === new URL(base).origin) return null;
  through.hostname = new URL(base).hostname;
  const where = screen.state ? `${screen.route}${screen.route.includes("?") ? "&" : "?"}canvas=${encodeURIComponent(screen.state)}` : screen.route;
  /* Before a hash route's `#/...`, as the viewer's Open links it: the server reads only the query. */
  const at = where.indexOf("#");
  const [address, hash] = at === -1 ? [where, ""] : [where.slice(0, at), where.slice(at)];
  return `${through.origin}${address}${address.includes("?") ? "&" : "?"}design-canvas-open=${encodeURIComponent(`${slug}~${screen.id}`)}${hash}`;
}

/* ------------------------------------------------------------------ Open on a phone or tablet */

/** The drivers that read no tree of the app (deep links only): they open and photograph, and prove nothing about a press. */
export const TREELESS_DRIVERS = ["link"];

/**
 * How a project's Open is proved: "browser" on the web (and wherever no platform was found, today's path), "device" for a phone
 * or tablet app whose driver (`driverNameOf` in drivers/index.mjs) reads the app's tree, "later" where the driver reads none.
 */
export function openProofOf({ platform, driver }) {
  if (!platform || platform === "web") return "browser";
  return TREELESS_DRIVERS.includes(driver) ? "later" : "device";
}

/**
 * How a project's Open is proved, from its platform and settings: the driver its settings name for the device (or the platform's
 * default driver, `driverNameOf` in drivers/index.mjs) decides, so a tool that runs the check asks the same question the check
 * asks itself. A driver name the drivers do not know is the check's to refuse; here it reads as one with a tree.
 */
export function openProofFor({ platform, settings = {} }) {
  if (!platform || platform === "web") return "browser";
  let driver = null;
  try {
    driver = driverNameOf({ platform, settings: settings ?? {} });
  } catch {
    driver = null;
  }
  return openProofOf({ platform, driver });
}

/** Why the oracle refuses `--live-later` here, or null where it is allowed (`openProof` "later"). */
export function liveLaterRefusal({ openProof, driver = null, where = "device" }) {
  if (openProof === "later") return null;
  if (openProof === "device") return `refusing --live-later: the ${driver ?? "app"} driver reads the app's tree, so this check proves every Open on the ${where} now`;
  return "refusing --live-later: it is for a React Native app, whose screens open in the simulator; a web app's Open buttons are proved now";
}

/** The address a device proof is recorded against: the device kind and the app on it (`ios-simulator:com.example.shop`). */
export const deviceAddress = ({ backend, app }) => `${backend}:${app || "app"}`;

/** How a device Open is proved, as a proof carries it: never equal to a browser proof (`proofKind`). */
export const deviceProofKind = (driver) => `v${PROOF_VERSION} device ${driver}`;

const REAL_CLOCK = { now: () => Date.now(), sleep: (ms) => new Promise((done) => setTimeout(done, ms)) };
/** How often the tree is read again while a frame's claims are still on their way. */
const DEVICE_POLL_MS = 250;
const firstLine = (error) => String(error?.message ?? error ?? "").split("\n")[0];

/** Two state signatures (`stateSignature` in drivers/tree.mjs) compared in words: the surfaces, then the lines each has alone. */
function signatureDiff(was, now) {
  const split = (signature) => {
    const at = signature.indexOf("|");
    return { surfaces: Number(signature.slice(0, at)) || 0, lines: new Set(signature.slice(at + 1).split("\n").filter(Boolean)) };
  };
  const before = split(String(was));
  const after = split(String(now));
  const list = (lines) => `${lines.slice(0, 5).map((one) => `"${one}"`).join(", ")}${lines.length > 5 ? `, and ${lines.length - 5} more` : ""}`;
  const parts = [];
  if (before.surfaces !== after.surfaces)
    parts.push(after.surfaces === 0 ? `no surface open where its picture had ${before.surfaces}` : `${after.surfaces} surface(s) open where its picture had ${before.surfaces || "none"}`);
  const gone = [...before.lines].filter((line) => !after.lines.has(line));
  const added = [...after.lines].filter((line) => !before.lines.has(line));
  if (gone.length > 0) parts.push(`not showing ${list(gone)}`);
  if (added.length > 0) parts.push(`showing ${list(added)}, which its picture does not`);
  return parts.join("; ");
}

/**
 * One frame's Open, proved on the device: the app opened fresh at the frame's address (`screen.url`, its pinned state in it) with
 * its network rules and the canvas's (`canvasNetwork`), its steps pressed (`device-steps.mjs`), then its claims read on the open
 * surface, waited for on the capture's budget (`CLAIM_BUDGET_MS`). What it must not show (`expectMissing`, the canvas's
 * `forbid`) fails it too. With the signature its capture recorded (`signature`), the tree must be that state; with its picture
 * (`captured`), a picture of the device (`takePicture`) must match it (`comparePicture`, `pictureChange`), within the change
 * report's flag (`FLAG_PCT`). Returns the problems, one line each, empty when the Open lands on the frame.
 */
export async function deviceVisit(screen, { driver, where = "device", canvasNetwork = [], forbid = [], dismissals = null, clock = REAL_CLOCK, press, signature = null, captured = null, takePicture = null, comparePicture = null } = {}) {
  /* Loaded here, not at the top: this file is read by the capture and the preflight, which never steer a device. */
  const [{ runDeviceSteps }, { readTreeClaims, stateSignature, surfaceText }, { CLAIM_BUDGET_MS, parseSteps, unseenWhy }] = await Promise.all([
    import("./device-steps.mjs"),
    import("./drivers/tree.mjs"),
    import("./steps.mjs"),
  ]);
  const id = screen.id;
  let steps;
  try {
    steps = parseSteps(screen.steps, { backend: "device", where: id });
  } catch (error) {
    return [`${id}: its steps do not run on the ${where}: ${firstLine(error)}`];
  }
  const rules = [...(canvasNetwork ?? []), ...(screen.network ?? [])];
  const opened = await driver.open({ address: screen.url, ...(rules.length > 0 ? { network: rules } : {}), press, fresh: true });
  if (!opened?.ok) return [`${id}: its Open destination did not open on the ${where}: ${opened?.why ?? "the app gave no reason"}`];
  if (steps.length > 0) {
    try {
      await runDeviceSteps(driver, steps, { dismissals, clock });
    } catch (error) {
      return [`${id}: its steps do not run on the ${where}: ${firstLine(error)}`];
    }
  }

  const claims = (Array.isArray(screen.expect) ? screen.expect : screen.expect ? [screen.expect] : []).filter((one) => typeof one === "string" && one.trim());
  const selector = screen.expectSelector ?? null;
  let tree = await driver.tree();
  if (!tree) return [`${id}: the ${driver.name ?? "app"} driver read no tree of the app on the ${where}, so nothing proves where its Open lands`];
  /* The frame's state may take a moment (a list loading): claims and state are read again until both hold, or the budget ends. */
  const settled = (read) => read.met && (!signature || stateSignature(tree) === signature);
  let read = readTreeClaims(tree, { claims, selector });
  for (const limit = clock.now() + CLAIM_BUDGET_MS; !settled(read) && clock.now() < limit; ) {
    await driver.idle({ ms: DEVICE_POLL_MS });
    await clock.sleep(DEVICE_POLL_MS);
    tree = (await driver.tree()) ?? tree;
    read = readTreeClaims(tree, { claims, selector });
  }

  const problems = [];
  const shown = read.text.replace(/\s+/g, " ").trim();
  for (const claim of claims) {
    const why = unseenWhy(read, claim);
    if (why) problems.push(`${id}: its Open destination has "${claim}" ${why} on the ${where}, so it is not what the viewer sees`);
    else if (!read.seen.has(claim))
      problems.push(`${id}: its Open destination does not show "${claim}" on the ${where}, so the button does not land on the picture (it showed "${shown.length > 160 ? `${shown.slice(0, 160)}…` : shown}")`);
  }
  if (read.selector === false) problems.push(`${id}: its Open destination does not show "${selector}" on the ${where}${read.selectorWhy ? ` (${read.selectorWhy})` : ""}`);
  const text = surfaceText(tree);
  for (const nope of screen.expectMissing ?? []) if (text.includes(nope)) problems.push(`${id}: its Open destination shows "${nope}" on the ${where}`);
  /* Forbidden words count anywhere in the app, under a sheet too, as they count anywhere in a web page. */
  const whole = (tree.nodes ?? []).flatMap((node) => [node.label, node.value]).filter((one) => typeof one === "string" || typeof one === "number").join("\n");
  for (const nope of forbid ?? []) if (whole.includes(nope)) problems.push(`${id}: its Open destination shows "${nope}" on the ${where}`);
  if (signature && stateSignature(tree) !== signature)
    problems.push(`${id}: its Open destination on the ${where} is another state than its picture: ${signatureDiff(signature, stateSignature(tree))}`);

  /* A frame that never settles by design or by content (`animated`: a live camera, a clock on screen) is one instant of it, so no
     second picture can match it: its Open is proved by its claims and its state alone, and the check says so. */
  if (captured && takePicture && comparePicture && !screen.animated) {
    const live = await takePicture();
    if (!live) problems.push(`${id}: the ${where} gave no picture of its Open destination, so nothing shows it is the frame's picture`);
    else {
      const change = await comparePicture(captured, live);
      if (change?.sizeChanged) problems.push(`${id}: its Open destination on the ${where} is another size than its picture (${change.why})`);
      else if ((change?.changedPct ?? 0) > FLAG_PCT)
        problems.push(`${id}: its Open destination on the ${where} looks different from its picture (${Number(change.changedPct.toFixed(2))}% of it changed)`);
    }
  }
  return problems;
}

/**
 * The oracle's Open pass on a phone or tablet: every frame of `screens` (in order, one device, so one at a time) through
 * `deviceVisit`, a miss visited once more. `device` is the device layer (`deviceFor`), asked only whether it is ready, never
 * booted (a boot is Open's alone); `makeDriver()` opens the app driver, prepared once. `shotOf` gives each frame's capture
 * record (its picture in `shotsDir`, its `signature`); pictures of the device are taken into `scratch` and removed. Returns
 * `{ clean, byId, failed }`: the frames whose visit was clean, every visited frame's problems, and the one line when the pass
 * could not start (the device off, the driver missing), when nothing was visited and every frame keeps waiting.
 */
export async function deviceOpenPass({ screens, shotOf, shotsDir, scratch, device, makeDriver, where = "device", comparePicture, canvasNetwork = [], forbid = [], dismissals = null, clock = REAL_CLOCK, retry = true }) {
  const clean = [];
  const byId = new Map();
  if (screens.length === 0) return { clean, byId, failed: null };
  const waiting = "the frames waiting for it keep waiting";
  const ready = await device.ready();
  if (!ready?.ok) return { clean, byId, failed: `the Open pass needs the ${where}, and ${ready?.why ?? "it is not ready"}${ready?.fix ? `: ${ready.fix}` : ""}; ${waiting}` };
  let driver = null;
  try {
    driver = await makeDriver();
    const prepared = await driver.prepare();
    if (prepared?.ok === false) throw new Error(prepared.why ?? "the app could not be prepared");
  } catch (error) {
    await Promise.resolve(driver?.close?.()).catch(() => undefined);
    return { clean, byId, failed: `the Open pass could not reach the app on the ${where}: ${firstLine(error)}; ${waiting}` };
  }
  mkdirSync(scratch, { recursive: true });
  let press = 0;
  try {
    for (const screen of screens) {
      const shot = shotOf.get(screen.id);
      const file = shot?.file ? path.join(shotsDir, shot.file) : null;
      const captured = file && existsSync(file) ? readFileSync(file) : null;
      const picture = path.join(scratch, `${String(screen.id).replace(/[^\w.-]/g, "_")}.png`);
      const takePicture = async () => {
        const taken = await device.screenshot(picture);
        if (!taken?.ok || !existsSync(picture)) return null;
        const bytes = readFileSync(picture);
        rmSync(picture, { force: true });
        return bytes;
      };
      /* Every visit is a fresh Open with a press of its own, the retry too. */
      const visit = () => deviceVisit(screen, { driver, where, canvasNetwork, forbid, dismissals, clock, press: (press += 1), signature: shot?.signature ?? null, captured, takePicture, comparePicture });
      let problems = await visit();
      if (problems.length > 0 && retry) problems = await visit();
      byId.set(screen.id, problems);
      if (problems.length === 0) clean.push(screen.id);
    }
  } finally {
    await Promise.resolve(driver.close()).catch(() => undefined);
  }
  return { clean, byId, failed: null };
}

/** The image type of a picture's bytes, for the browser to decode it by: PNG, WebP or JPEG. */
const imageType = (bytes) =>
  bytes[0] === 0x89 && bytes[1] === 0x50 ? "image/png" : bytes[0] === 0xff && bytes[1] === 0xd8 ? "image/jpeg" : bytes.subarray(8, 12).toString("latin1") === "WEBP" ? "image/webp" : "image/png";

/**
 * How much a device's picture (`after`) differs from a frame's own (`before`), decoded in the browser of `context` as the change
 * report decodes (Node has no image decoder): `{ changedPct, sizeChanged, why }`. A picture of the same shape at another pixel
 * density (a sharper screenshot) is scaled to the frame's size first, with a little more tolerance for the scaling; a picture of
 * another shape is `sizeChanged`, with both sizes in `why`.
 */
export async function pictureChange({ context, before, after, tolerance = PIXEL_TOLERANCE }) {
  const page = await context.newPage();
  try {
    await page.goto("about:blank");
    await page.addScriptTag({ content: `window.__liveCompare = ${compareRgba.toString()};` });
    return await page.evaluate(
      async ({ one, two, limit }) => {
        const decode = async ({ b64, type }) => createImageBitmap(await (await fetch(`data:${type};base64,${b64}`)).blob());
        const [a, b] = await Promise.all([decode(one), decode(two)]);
        const pixels = (bitmap, w, h) => {
          const canvas = new OffscreenCanvas(w, h);
          const draw = canvas.getContext("2d", { willReadFrequently: true });
          draw.imageSmoothingQuality = "high";
          draw.drawImage(bitmap, 0, 0, w, h);
          return draw.getImageData(0, 0, w, h).data;
        };
        const w = a.width;
        const h = a.height;
        const same = b.width === w && b.height === h;
        if (!same && Math.abs(b.width / b.height - w / h) > 0.01 * (w / h)) return { changedPct: 100, sizeChanged: true, why: `${b.width}x${b.height} against ${w}x${h}` };
        const result = window.__liveCompare(pixels(a, w, h), pixels(b, w, h), w, h, [], same ? limit : limit + 16);
        return { changedPct: Math.round((result.changed / result.total) * 10_000) / 100, sizeChanged: false, why: null };
      },
      { one: { b64: before.toString("base64"), type: imageType(before) }, two: { b64: after.toString("base64"), type: imageType(after) }, limit: tolerance },
    );
  } finally {
    await page.close().catch(() => undefined);
  }
}
