/**
 * design-canvas — the phone's shutter: how a device frame's picture is taken once the app shows the frame, shared by the device
 * capture (capture-device.mjs, after it opened the frame and ran its steps) and the device explorer (explore-device.mjs, one pass,
 * the moment the app stands on a state reached by a fresh open and that state's own steps). The capture judges and writes every
 * picture itself (`writeShot` in capture-device.mjs), whether it took it or adopts one the explorer took, so both are held to the
 * same claims, cover check and stillness.
 *
 *   shootReached({ driver, device, ... })   the settle, the tree, the stable picture, the flat retake and the late watch
 *   writeDeviceHandOver / readDeviceHandOver / takeFromHandOver   the explorer's pictures, staged for the capture to adopt once
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";

import { isTagTarget, readTreeClaims, stateSignature, TAG } from "../drivers/tree.mjs";
import { isFlatPicture } from "./flat-picture.mjs";

/** Two pictures in a row the same, at most this many shots this far apart: the web capture's rule (browser-guards.mjs). */
export const STABLE_TRIES = 5;
export const STABLE_GAP_MS = 600;

/** The screen photographed until two pictures in a row are the same: `{ ok, bytes, size, stable, tries }`, the last picture in `file`. */
export async function stableShot(device, file, clock) {
  let previous = null;
  for (let tries = 1; ; tries += 1) {
    const shot = await device.screenshot(file);
    if (!shot.ok || !existsSync(file)) return { ok: false, why: shot.why ?? "the screenshot did not appear" };
    const bytes = readFileSync(file);
    const size = { w: shot.w, h: shot.h };
    /* A phone with two screens (a foldable) says which one the picture is of and how it is folded. */
    const where = { ...(shot.fold ? { fold: shot.fold } : {}), ...(shot.screen ? { screen: shot.screen } : {}) };
    if (previous && Buffer.compare(previous, bytes) === 0) return { ok: true, bytes, size, stable: true, tries, ...where };
    previous = bytes;
    if (tries >= STABLE_TRIES) return { ok: true, bytes, size, stable: false, tries, ...where };
    await clock.sleep(STABLE_GAP_MS);
  }
}

/** How long a frame whose steps left the app's tree as it was is watched for a system surface that comes up late, and how often. */
export const LATE_WATCH_MS = 6000;
const LATE_GAP_MS = 500;

/**
 * Whether the phone's picture moves away from `bytes` within LATE_WATCH_MS: a system surface coming up after the steps (on a busy
 * simulator the share sheet came up up to five seconds after the frame's settled picture). Each look overwrites `file`.
 */
export async function lateChange(device, file, bytes, clock) {
  const start = clock.now();
  const until = start + LATE_WATCH_MS;
  while (clock.now() < until) {
    await clock.sleep(LATE_GAP_MS);
    const shot = await device.screenshot(file);
    if (!shot?.ok || !existsSync(file)) return false;
    if (Buffer.compare(readFileSync(file), bytes) !== 0) return { after: clock.now() - start };
  }
  return false;
}

/**
 * How long a frame with press origins waits for the screen's positions to hold still, and how often they are read. A driver's
 * idle does not see an animation the native side runs (a sheet sliding in), so the positions themselves are compared.
 */
export const REST_CAP_MS = 3000;
export const REST_GAP_MS = 250;

/**
 * Where the nodes a frame's origins name sit, as one string (all nodes when none of them is on the screen yet): two equal readings
 * mean nothing the origins are measured on is moving.
 */
export function positionsOf(tree, specs = []) {
  const box = (node) => (node?.box ? [node.box.x, node.box.y, node.box.w, node.box.h].map((one) => Math.round(Number(one) || 0)).join(",") : "-");
  const nodes = tree?.nodes ?? [];
  const named = (node) =>
    specs.some((spec) => {
      const text = String(spec ?? "").trim();
      return isTagTarget(text) ? node.tag === text.slice(TAG.length).trim() : String(node.label ?? "").trim() === text;
    });
  const picked = specs.length > 0 ? nodes.filter(named) : [];
  return (picked.length > 0 ? picked : nodes).map(box).join(";");
}

/**
 * The tree once two readings of its positions agree, read again every `gapMs` for at most `capMs`: `{ tree, resting, waitedMs }`,
 * `resting` false when the positions were still moving at the cap (the last reading is returned). A reading that fails or shows
 * the app's error screen ends the wait with the last good tree.
 */
export async function restingTree(read, first, clock, { specs = [], capMs = REST_CAP_MS, gapMs = REST_GAP_MS } = {}) {
  const start = clock.now();
  let tree = first;
  while (clock.now() - start < capMs) {
    await clock.sleep(gapMs);
    const next = await Promise.resolve()
      .then(read)
      .catch(() => null);
    if (!next || next.appError) return { tree, resting: false, waitedMs: clock.now() - start };
    const same = positionsOf(next, specs) === positionsOf(tree, specs);
    tree = next;
    if (same) return { tree, resting: true, waitedMs: clock.now() - start };
  }
  return { tree, resting: false, waitedMs: clock.now() - start };
}

/** Whether a frame's steps press anything that could raise a system surface: a click, a key, a welcome closed by a click. */
export const stepsPress = (steps = []) => steps.some((step) => "click" in step || "press" in step || "closeWelcome" in step);

/**
 * Android's check that the app is the window in front when a frame is photographed (`windowOutside` in the device layer): another
 * app's window (a share sheet, the photo picker, a permission dialog, a browser) is never written as the frame. It reads the phone
 * as it is now (`live`), so a picture taken earlier carries the answer given when it was taken.
 */
export function windowCheck(device, appId) {
  const check = async () => {
    if (!appId) return null;
    const { windowOutside } = await import("./android-emulator.mjs");
    const why = windowOutside(await device.focused(), appId);
    return why ? { why, hidden: [], prompt: null } : null;
  };
  check.live = true;
  return check;
}

/**
 * The picture of the frame the app shows now, taken as the capture takes it after a frame's steps: the app's idle (at most
 * `settleMs`), the tree (a frame claims words: read once more after another settle when the first reading misses one), the tree
 * read until its positions hold still when `restSpecs` is given (the frame's press origins, or `[]` for every node), the screen
 * photographed until two pictures in a row agree, a picture of one flat color taken once more after a settle when it matters, and,
 * with `lateWatch`, the phone watched for a system surface that comes up after steps that left the tree as it opened
 * (`openedSignature`). The picture is left in `raw`.
 *
 * Returns `{ ok: false, why, notes }` for the frame's one failure line, or `{ ok: true, tree, taken, raised, stillMoving, rested, notes }`:
 * `notes` are the lines the capture says about the frame on its way (a driver that reads no tree). `earlier` is the frame's previous
 * picture file, if any (a flat picture matters when the frame claims words or its previous picture is not flat). `stage.now`
 * says what is being done, for a frame that takes too long.
 */
export async function shootReached({
  driver,
  device,
  id,
  steps = [],
  expect = [],
  restSpecs = null,
  openedSignature = null,
  lateWatch = false,
  settleMs,
  clock,
  raw,
  earlier = null,
  deepLinksOnly = false,
  isFlat = isFlatPicture,
  stage = { now: "" },
}) {
  const notes = [];
  await driver.idle({ ms: settleMs });
  /* A tree that cannot be read (a screen that never settles, an app that left) is this frame's failure, never the run's. */
  let tree = null;
  stage.now = "reading the app's tree";
  if (!deepLinksOnly) {
    try {
      tree = await driver.tree();
    } catch (error) {
      return { ok: false, why: `the app's tree could not be read (${String(error?.message ?? error).split("\n")[0]})`, notes };
    }
  }
  /* The app's own error screen (a page that crashed) is never written as the frame. */
  if (tree?.appError) return { ok: false, why: tree.appError, notes };
  if (!deepLinksOnly && !tree) notes.push(`${id}: the ${driver.name} driver read no tree, so its claims were not checked`);

  /* Words a claim names that the tree does not hold yet (a list still filling, a screen still settling): the tree is read once
     more after the settle, before the picture, so a frame is judged on the screen as it rests. */
  if (tree && expect.length > 0) {
    const first = readTreeClaims(tree, { claims: expect });
    if (!expect.every((claim) => first.seen.has(claim) || first.covered.has(claim))) {
      await driver.idle({ ms: settleMs });
      const again = await driver.tree().catch(() => null);
      if (again && !again.appError) tree = again;
    }
  }
  /* Press origins are judged on a screen at rest: the tree is read again until two readings of the positions agree. */
  let stillMoving = null;
  let rested = false;
  if (tree && Array.isArray(restSpecs)) {
    stage.now = "waiting for the screen to hold still";
    const rest = await restingTree(() => driver.tree(), tree, clock, { specs: restSpecs });
    tree = rest.tree;
    rested = rest.resting;
    if (!rest.resting) stillMoving = rest.waitedMs;
  }

  stage.now = "taking its picture";
  let taken = await stableShot(device, raw, clock);
  if (!taken.ok) return { ok: false, why: `screenshot failed${taken.why ? ` (${taken.why})` : ""}`, notes };
  /* A picture of one flat color (the app reloading, or not drawn yet) is never written as the frame while the frame claims
     words or its previous picture is not flat: taken once more after the app settles, then the frame fails by name. */
  if (await isFlat(taken.bytes ?? readFileSync(raw))) {
    const matters = (!deepLinksOnly && expect.length > 0) || (earlier && existsSync(earlier) && !(await isFlat(readFileSync(earlier))));
    if (matters) {
      await driver.idle({ ms: settleMs });
      const again = await stableShot(device, raw, clock);
      if (!again.ok || (await isFlat(again.bytes ?? readFileSync(raw))))
        return { ok: false, why: "the picture came out one flat color (the app was reloading or had not drawn yet), and again after it settled, so the previous picture was kept", notes };
      taken = again;
    }
  }
  /* Steps that changed nothing in the app's tree may have opened a system surface that comes up seconds later (a share sheet, a
     picker): the phone is watched for a while, and a picture that changes is taken again once still, so the check reads what
     came up instead of letting it cover the frames after this one. */
  let raised = null;
  if (lateWatch && openedSignature !== null && stepsPress(steps) && tree && stateSignature(tree) === openedSignature) {
    const watched = await lateChange(device, raw, taken.bytes, clock);
    raised = watched || null;
    if (watched) {
      const again = await stableShot(device, raw, clock);
      if (again.ok) taken = again;
      else writeFileSync(raw, taken.bytes);
    } else writeFileSync(raw, taken.bytes);
  }
  return { ok: true, tree, taken, raised, stillMoving, rested, notes };
}

/* ------------------------------------------------------------------ the explorer's pictures, handed to the capture */

/**
 * Where a device explorer run stages the pictures it took (`design-canvas/rounds/explored/<slug>/`, beside the web explorer's):
 * `device.json`, the index (`{ at, shots: { <frame id>: record } }`), and `device/<frame id>.png`, the picture as the phone gave
 * it. A record holds what the capture needs to judge and write the frame itself: the address and steps it was reached by, the
 * phone, the settle, the tree, the picture's facts (`taken` without its bytes), the late watch's and the rest's outcome, what the
 * app said it drew, a live cover check's answer, and the frame's files as they were when it was taken (`sources`).
 */
export const deviceHandOverDir = (canvasDir, slug) => path.join(canvasDir, "rounds", "explored", slug);
const INDEX = "device.json";
const PICTURES = "device";

/** A picture staged while exploring, before the run knows the frame's final id: `device/staged-<n>.png`. */
export function stagePicture(canvasDir, slug, n, raw) {
  const dir = path.join(deviceHandOverDir(canvasDir, slug), PICTURES);
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `staged-${n}.png`);
  writeFileSync(file, readFileSync(raw));
  return file;
}

/**
 * Every earlier device hand-over taken away, under any explorer slug (the capture reads them all): each index first, so nothing of
 * an earlier run is adopted as this run's.
 */
export function dropDeviceHandOver(canvasDir) {
  const root = path.join(canvasDir, "rounds", "explored");
  if (!existsSync(root)) return;
  for (const slug of readdirSync(root)) {
    const dir = deviceHandOverDir(canvasDir, slug);
    rmSync(path.join(dir, INDEX), { force: true });
    rmSync(path.join(dir, PICTURES), { recursive: true, force: true });
  }
}

/**
 * The hand-over written once the run is done: each kept frame's staged picture renamed to its id, the rest removed, then the index.
 * `shots` maps a frame id to `{ staged, record }`.
 */
export function writeDeviceHandOver(canvasDir, slug, shots) {
  const dir = deviceHandOverDir(canvasDir, slug);
  const pictures = path.join(dir, PICTURES);
  rmSync(path.join(dir, INDEX), { force: true });
  mkdirSync(pictures, { recursive: true });
  const index = {};
  for (const [id, { staged, record }] of Object.entries(shots)) {
    const file = path.join(pictures, `${id}.png`);
    renameSync(staged, file);
    index[id] = { ...record, picture: `${PICTURES}/${id}.png` };
  }
  for (const name of readdirSync(pictures)) if (name.startsWith("staged-")) rmSync(path.join(pictures, name), { force: true });
  writeFileSync(path.join(dir, INDEX), `${JSON.stringify({ at: new Date().toISOString(), shots: index })}\n`);
  return Object.keys(index).length;
}

/**
 * Every device explorer run's staged pictures under `rounds/explored/`, by frame id (a later run's over an earlier one's):
 * `{ slug, record, picture }` with `picture` the file's path.
 */
export function readDeviceHandOver(canvasDir) {
  const found = new Map();
  const root = path.join(canvasDir, "rounds", "explored");
  if (!existsSync(root)) return found;
  const runs = [];
  for (const slug of readdirSync(root)) {
    try {
      const file = path.join(root, slug, INDEX);
      runs.push({ slug, index: JSON.parse(readFileSync(file, "utf8")), at: statSync(file).mtimeMs });
    } catch {
      /* No index (a run still going, or stopped): nothing of it is handed over. */
    }
  }
  for (const { slug, index } of runs.sort((a, b) => a.at - b.at))
    for (const [id, record] of Object.entries(index.shots ?? {})) {
      const picture = path.join(root, slug, record.picture ?? "");
      if (record.picture && existsSync(picture)) found.set(id, { slug, record, picture });
    }
  return found;
}

/**
 * The frames whose staged pictures the capture adopted, taken out of their hand-over: a picture is adopted once, so a frame taken
 * again later (a retake, a comment round) is photographed for real.
 */
export function takeFromHandOver(canvasDir, taken) {
  const bySlug = new Map();
  for (const [id, one] of taken) bySlug.set(one.slug, [...(bySlug.get(one.slug) ?? []), id]);
  for (const [slug, ids] of bySlug) {
    const file = path.join(deviceHandOverDir(canvasDir, slug), INDEX);
    try {
      const index = JSON.parse(readFileSync(file, "utf8"));
      for (const id of ids) {
        const record = index.shots?.[id];
        if (record?.picture) rmSync(path.join(deviceHandOverDir(canvasDir, slug), record.picture), { force: true });
        delete index.shots?.[id];
      }
      writeFileSync(file, `${JSON.stringify(index)}\n`);
    } catch {
      /* An index gone meanwhile has nothing left to adopt. */
    }
  }
}
