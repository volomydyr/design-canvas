#!/usr/bin/env node
/**
 * design-canvas — capture on a phone or tablet: the iOS Simulator or the Android emulator, for a project whose real target is a
 * phone app (React Native, Swift, Kotlin, Flutter). The web's capture is `capture.mjs`; this is its counterpart for an app that
 * runs on a device, and the one native capture every platform shares.
 *
 *   node <skill>/tool/capture-device.mjs --canvas <slug> [--only id,id | --all] [--settle 2500] [--device <udid|serial|avd>]
 *     [--platform ios|android] [--scheme <url scheme>] [--open] [--adopt]
 *
 * With no `--only`, every declared frame is photographed; `--all` says so explicitly, as snap.mjs passes it.
 *
 * `capture-sim.mjs` is this same tool under its older name, with the same flags. The device comes from the settings
 * (`simulator` for the iOS Simulator, `emulator` for the Android emulator; `--platform` picks one when both are set) and is
 * driven through the device layer (`tool/device/`); the app is reached through an app driver (`tool/drivers/`), the one the
 * settings or the platform name. Nothing here builds the app, and no phone of the person's is started: start the device and the
 * app first. The run uses the simulator the settings name, else the booted one. Only when the settings ask for one
 * (`"simulator": { "own": true }`) does the first run make the project's own iOS Simulator from the running iPhone that has the
 * app, install the app on it, start it without a window and record it in the settings (`ensureOwnSimulator` in
 * device/own-simulator.mjs). A simulator shut down under the run by something outside it is said in one line and started again,
 * and the frame it was on is taken again (`phoneWatch`); one that does not start again within 90 s ends the run in one line.
 *
 * Every frame, in order:
 *
 *   1. Opened     the driver (the platform adapter's `openDriver` when it has one) opens the frame's address
 *                 (`route?canvas=<state>`, an option page, ...) with its network rules (the canvas's and the frame's, merged), a
 *                 fresh app for the first frame, and after a `relaunchAfter` frame a fresh one started again (`relaunch`). An app
 *                 whose network client does not carry the canvas's hook (`hello().okhttp` false) gets a note on each frame with rules.
 *   2. Reached    its `steps`, run over the driver's tree (`device-steps.mjs`); refused before anything opens when a step cannot
 *                 run on a device (`css=`, `hover`, `scroll.to`).
 *   3. Settled    the driver's idle, at most the settle (`--settle`, else the settings', else 2500 ms); a tree that cannot be
 *                 read then (a screen that never settles) fails that frame alone. A frame with press origins then reads the tree
 *                 until two readings of their positions agree (`restingTree`, at most REST_CAP_MS), since the idle does not see an
 *                 animation the native side runs, such as a sheet sliding in.
 *   4. Stable     the screen photographed until two pictures in a row are byte for byte the same (at most 5, 600 ms apart),
 *                 with the status bar fixed at 9:41 and full battery for the whole run and given back after.
 *   5. True       the declared claims read from the tree (`expect`, `expectMissing`, the canvas's `forbid`, `expectSelector` as
 *                 the mark it names), the press origins measured on it; a frame that misses one keeps its previous picture.
 *   6. Written    WebP and its quarter-size copy (`sips` where it writes WebP, the canvas's headless browser where it does not),
 *                 in a manifest entry with `backend`, `device`, `claimsVerified`, `stable`, the frame's size in points (dp on
 *                 Android) read from the device, never from a declared guess, the parts it drew where the driver reads them
 *                 (handed the component index's names and the device's scale, as capture.mjs hands the page its names),
 *                 its stamp (`deviceStamp`: what it is made of, as capture.mjs stamps a web frame, so a round retakes it only
 *                 once a file it reaches or its declaration changes), and, with a tree, its state signature (`stateSignature` in drivers/tree.mjs), which the live pass compares an
 *                 Open with. A driver that cannot say what drew what leaves the hand-drawn copies to the picture: each control
 *                 that does a Design System part's job and looks like none of its resting looks (`pictureCopies` in
 *                 device-look.mjs), once the Design System has been photographed.
 *
 * One pass: a frame the device explorer photographed while it stood on it (explore-device.mjs `--one-pass`), reached by a fresh open
 * and the frame's own steps, is not opened again. Its staged picture, tree and facts (device/shutter.mjs) go through steps 5 and 6
 * here as a picture this run took (`writeShot`), once every fact matches how this run would take it (`adoptable`) and its files
 * are as they were when it was taken; anything refused is photographed as usual. A picture is adopted once, and only when the run
 * says `--adopt` (snap does, right after the explorer that took it); without it every frame is photographed.
 *
 * The link driver (deep links, the capture this tool grew from) reads no tree: its frames are opened at their route and
 * photographed, and say so (`backend: "simulator"` on the iOS Simulator, `claimsVerified: false`, the claims as
 * `claimsDeclared`). Steps, network rules and press origins cannot reach the app through a link, so they are left out with a
 * note, as they always were.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { loadDismissals } from "./browser-guards.mjs";
import { roundHoldLine } from "./questions.mjs";
import { deviceFor, deviceKindOf, readyForRun, runCommand } from "./device/index.mjs";
import { isPhoneDown, ownOrShared, PHONE_RECOVERIES, phoneWatch } from "./device/own-simulator.mjs";
import { runDeviceSteps } from "./device-steps.mjs";
import { openDriver } from "./drivers/index.mjs";
import { adapterFor } from "./platforms/index.mjs";
import { NO_LINK_BASE } from "./drivers/link.mjs";
import { isTagTarget, readTreeClaims, stateSignature, treeOrigins } from "./drivers/tree.mjs";
import { filesReachedFrom, resolveSpecifier } from "./closure.mjs";
import { jobOf } from "./components.mjs";
import { decodePicture, pictureCopies } from "./device-look.mjs";
import { screensFor } from "./dump-screens.mjs";
import { OPTION_REGISTRY } from "./explore-map.mjs";
import { deviceAddress, globalInputs, markRetaken } from "./live-pass.mjs";
import { NETWORK_KINDS } from "./network.mjs";
import { PINS_FILE, pinImports, pinKey, pinnedState, productStamp, sourceStamp } from "./pin-stamp.mjs";
import { declStamp, fromOtherApp, pictureStamp } from "./recapture.mjs";
import { coreFile, projectFrom } from "./project-root.mjs";
import { keepPrevious } from "./previous-pictures.mjs";
import { readPassed } from "./passed-state.mjs";
import { drawnFromOtherApp, loadSettings, phoneAppContext, unknownApps } from "./project-settings.mjs";
import { platformOf } from "./stack.mjs";
import { savesKind } from "./explore-device.mjs";
import { parseSteps } from "./steps.mjs";
import { reportStep } from "./agent-status.mjs";
import { readRun, recordRun } from "./capture-gates.mjs";
import { isFlatPicture } from "./device/flat-picture.mjs";
import { readDeviceHandOver, shootReached, stepsPress, takeFromHandOver, windowCheck } from "./device/shutter.mjs";
import { nearestTexts } from "./drivers/tree.mjs";
import { perFrame, readRoundTimes } from "./round-prints.mjs";
import { toolCommand } from "./project-root.mjs";

/* The shutter the explorer shares (device/shutter.mjs), under the names this file always gave it. */
export { LATE_WATCH_MS, lateChange, positionsOf, REST_CAP_MS, REST_GAP_MS, restingTree, STABLE_GAP_MS, STABLE_TRIES, stableShot, stepsPress, windowCheck } from "./device/shutter.mjs";

/** The quarter-size copy in `small/`, drawn while the frame is small on screen. */
export const SMALL_SCALE = 0.25;
const NATIVE = new Set(["react-native", "ios", "android", "flutter"]);

const realClock = { now: () => Date.now(), sleep: (ms) => new Promise((resolve) => setTimeout(resolve, Math.max(0, ms))) };

/* ------------------------------------------------------------------ pictures */

/** WebP through `sips` (part of macOS), where this macOS writes WebP; false where it does not. */
async function sipsWebp(pngPath, outPath, width, env) {
  const done = await runCommand("sips", ["-s", "format", "webp", ...(width ? ["--resampleWidth", String(width)] : []), pngPath, "--out", outPath], { env, timeout: 60_000 });
  return done.ok && existsSync(outPath);
}

/**
 * The picture writer: WebP and its quarter-size copy from a PNG, `sips` first and the canvas's headless browser (started once for
 * the run, closed by `close()`) where `sips` cannot write WebP.
 */
/** A PNG as WebP drawn by a browser page, at `scales` (1 is the full picture): the capture's way where `sips` writes no WebP. */
async function pageWebp(page, pngPath, size, scales) {
  await page.setViewportSize({ width: size.w, height: size.h });
  await page.setContent(`<style>html,body{margin:0}img{display:block}</style><img src="data:image/png;base64,${readFileSync(pngPath).toString("base64")}">`);
  await page.waitForFunction(() => document.images[0]?.complete);
  const cdp = await page.context().newCDPSession(page);
  const shots = [];
  for (const scale of scales)
    shots.push(Buffer.from((await cdp.send("Page.captureScreenshot", { format: "webp", quality: 92, clip: { x: 0, y: 0, width: size.w, height: size.h, scale } })).data, "base64"));
  await cdp.detach();
  return shots;
}

/**
 * A live picture encoded the way the capture wrote the frame's (`sips` where it writes WebP, else the browser page), so a proof
 * compares like with like: the frame's WebP is lossy, and a PNG of the same screen differs from it by more than a change counts.
 * `page` is a browser page to draw with when `sips` cannot. Returns the bytes, or null when neither can.
 */
export async function webpLikeCapture(pngPath, size, { env = process.env, page = null } = {}) {
  const out = `${pngPath}.like.webp`;
  try {
    if (await sipsWebp(pngPath, out, null, env)) return readFileSync(out);
    if (!page) return null;
    return (await pageWebp(page, pngPath, size, [1]))[0];
  } finally {
    rmSync(out, { force: true });
  }
}

function pictureWriter(env) {
  let encoder = null;
  async function browserWebp(pngPath, size) {
    if (!encoder) {
      const { chromium } = await import("playwright");
      const browser = await chromium.launch();
      encoder = { browser, page: await browser.newPage() };
    }
    const [full, small] = await pageWebp(encoder.page, pngPath, size, [1, SMALL_SCALE]);
    return { full, small };
  }
  const write = async (pngPath, outPath, smallPath, size) => {
    if ((await sipsWebp(pngPath, outPath, null, env)) && (await sipsWebp(pngPath, smallPath, Math.round(size.w * SMALL_SCALE), env))) return;
    const { full, small } = await browserWebp(pngPath, size);
    writeFileSync(outPath, full);
    writeFileSync(smallPath, small);
  };
  write.close = async () => {
    await encoder?.browser.close();
    encoder = null;
  };
  return write;
}

/**
 * The apps a project's own simulator needs installed: the project's app (its settings' id, else the one a React Native project
 * runs as) and every other phone app the canvas photographs beside it.
 */
export async function ownAppIds({ root, settings, platform }) {
  const ids = [settings?.simulator?.bundleId ?? settings?.simulator?.app ?? null];
  if (!ids[0] && platform === "react-native") {
    const { runtimeOf } = await import("./platforms/react-native.mjs");
    ids[0] = (() => {
      try {
        return runtimeOf({ root, settings, platform: "ios" })?.appId ?? null;
      } catch {
        return null;
      }
    })();
  }
  for (const app of Object.values(settings?.phoneApps ?? {})) ids.push(app?.simulator?.bundleId ?? null);
  return ids.filter(Boolean);
}

/**
 * The device's screen in points (dp on Android), as the capture measures a frame: `{ w, h }`, or null when the device is not
 * running or does not say. Android gives it with its scale; an iOS Simulator's is one screenshot over its scale, and on a foldable
 * that screenshot also says how the phone is folded (`fold`, as `foldPlan` reads it). `device` is the device layer's
 * (`deviceFor`), made from the settings and platform when not given.
 */
export async function deviceSize({ settings = {}, platform = null, device = null, env = process.env } = {}) {
  let work = null;
  try {
    const phone = device ?? deviceFor(settings, platform, { env });
    const ready = await phone.ready();
    if (!ready?.ok) return null;
    const scale = typeof phone.scale === "function" ? await phone.scale() : { ok: false };
    if (!scale?.ok || !(scale.scale > 0)) return null;
    if (scale.points?.w > 0 && scale.points?.h > 0) return { w: scale.points.w, h: scale.points.h };
    work = mkdtempSync(path.join(tmpdir(), "canvas-device-size-"));
    const shot = await phone.screenshot(path.join(work, "size.png"));
    if (!shot?.ok || !(shot.w > 0)) return null;
    return { w: Math.round(shot.w / scale.scale), h: Math.round(shot.h / scale.scale), ...(shot.fold ? { fold: shot.fold } : {}) };
  } catch {
    return null;
  } finally {
    if (work) rmSync(work, { recursive: true, force: true });
  }
}

/**
 * What a device frame is made of, hashed, as capture.mjs stamps a web frame (its `stampOf`), so `staleFrames` in recapture.mjs
 * judges both alike: every project file the screen's `source` entries reach (closure.mjs, which follows the stack's own source
 * files), the global inputs, the pin a pinned screen uses with what it imports, and the screen's declaration. A frame from another
 * app is its declaration alone.
 */
export function deviceStamp(screen, { root, declaration, settings }) {
  if (fromOtherApp(screen)) return { product: {}, decl: declStamp(screen, declaration, settings), sources: {}, slotless: {} };
  const sources = {};
  const slotless = {};
  const product = {};
  const entries = [...(screen.source ?? []), ...globalInputs(root)];
  const pin = pinnedState(screen.url);
  if (pin) {
    sources[pinKey(pin)] = product[pinKey(pin)] = sourceStamp(root, pinKey(pin));
    for (const spec of pinImports(root, pin)) {
      const file = resolveSpecifier(spec, path.join(root, PINS_FILE), root);
      if (file) entries.push(path.relative(root, file));
    }
  }
  for (const file of filesReachedFrom(entries, root, { stopAt: [PINS_FILE, OPTION_REGISTRY] })) {
    /* The viewer is in no picture. */
    if (file.startsWith("design-canvas/core/")) continue;
    const at = path.join(root, file);
    const text = existsSync(at) ? readFileSync(at, "utf8") : null;
    sources[file] = text === null ? "missing" : sourceStamp(root, file);
    if (text !== null && /\.(tsx?|jsx?)$/.test(file)) slotless[file] = pictureStamp(text);
    product[file] = text === null ? "missing" : productStamp(text);
  }
  return { product, decl: declStamp(screen, declaration, settings), sources, slotless };
}

/**
 * The Design System's parts at rest, by job, as the Cleanup tab reads them: `{ [job]: [look] }` from the Default cells of
 * design-canvas/shots/_system/manifest.json, each set's job read from its name. Empty when there is no Design System yet.
 */
export function restingLooks(canvasDir) {
  let manifest;
  try {
    manifest = JSON.parse(readFileSync(path.join(canvasDir, "shots", "_system", "manifest.json"), "utf8"));
  } catch {
    return {};
  }
  const looks = {};
  for (const set of Array.isArray(manifest?.sets) ? manifest.sets : []) {
    const job = jobOf(String(set?.name ?? "").replace(/\s+/g, ""));
    if (!job) continue;
    for (const block of set.blocks ?? [])
      for (const [key, cell] of Object.entries(block.cells ?? {})) if (/\/default$/.test(key) && typeof cell?.look === "string") (looks[job] ??= []).push(cell.look);
  }
  return looks;
}

/**
 * The names a driver that reads who drew what needs to tell the project's parts from the libraries' (`drawnPartNames` in
 * drawn-parts.mjs, from the component index and the Design System's manifest), as capture.mjs reads them for the web; null when
 * the index cannot be read, and the driver then answers from what it knows itself.
 */
export async function partNamesOf({ root, canvasDir, settings }) {
  try {
    const [{ loadIndex }, { drawnPartNames }] = await Promise.all([import("./components.mjs"), import("./drawn-parts.mjs")]);
    const manifestFile = path.join(canvasDir, "shots", "_system", "manifest.json");
    return drawnPartNames(await loadIndex({ root, canvasDir, settings }), existsSync(manifestFile) ? JSON.parse(readFileSync(manifestFile, "utf8")) : null);
  } catch {
    return null;
  }
}

/** Every word the app shows, on any surface, for the canvas's `forbid` list (the web reads the whole document for it). */
const allWords = (tree) =>
  (tree?.nodes ?? [])
    .filter((node) => node.box && node.box.w > 0 && node.box.h > 0)
    .flatMap((node) => [node.label, node.value].filter((one) => typeof one === "string" || typeof one === "number").map(String))
    .join("\n");

/**
 * The rules one frame runs under, as the declaration writes them (every in-app runtime reads that JSON): the canvas-wide list,
 * then the screen's own, a screen's rule replacing the canvas's for the same operation, as `mergeNetwork` in network.mjs merges
 * them for the browser.
 */
export function networkOf(canvasList, screenList) {
  const byKey = new Map();
  for (const entry of [...(canvasList ?? []), ...(screenList ?? [])]) {
    const kind = NETWORK_KINDS.find((one) => Object.prototype.hasOwnProperty.call(entry ?? {}, one));
    if (!kind) continue;
    byKey.set(kind === "writes" ? "\u0000writes" : String(entry[kind]), entry);
  }
  return [...byKey.values()];
}

/**
 * Whether a frame's steps press a control that saves data (`savesKind` in explore-device.mjs, read from the step's name or test id):
 * the explorer pressed it only where the app's data could be put back, or because it was named in --press.
 */
export const stepsSave = (steps = []) =>
  steps.some((step) => {
    const name = typeof step?.click === "string" ? step.click : null;
    if (!name) return false;
    return Boolean(savesKind(isTagTarget(name) ? { role: "button", label: "", tag: name.replace(/^tag=/, "") } : { role: "button", label: name, tag: null }));
  });

/* ------------------------------------------------------------------ the picture against the tree */

/**
 * The capture's check that nothing outside the app covers a frame (`coveredBy` in device/screen-words.mjs): the picture's words,
 * read by macOS's text recognition, against the tree and the claims it holds. A reader that cannot be built or run is said once
 * in the notes, and frames go on unchecked.
 */
export function pictureCheck(notes) {
  let off = false;
  return async (png, tree, claims, screen = null) => {
    if (off) return null;
    const { coveredBy, screenWords } = await import("./device/screen-words.mjs");
    const read = await screenWords([png]);
    const picture = read.ok ? read.pictures.get(png) : null;
    if (!picture || picture.error) {
      off = true;
      notes.push(`the phone's pictures could not be read (${read.why ?? picture?.error ?? "no answer"}), so no frame was checked for a surface outside the app over it`);
      return null;
    }
    return coveredBy({ words: picture.words, tree, claims, screen });
  };
}

/* ------------------------------------------------------------------ folds */

export const FOLDS = Object.freeze(["folded", "unfolded"]);

/**
 * Which frames this run photographs on a foldable: `{ ok, fold, now, later }`. Frames with no `fold` are taken whatever the fold;
 * a frame with one is taken only while the phone is folded that way (read from the phone, `foldState` in the device layer), and
 * the rest wait for the next run. Refused in words when a frame names another fold or the phone has one screen.
 */
export async function foldPlan(device, screens) {
  const folds = new Set(screens.map((one) => one.fold).filter((one) => one !== undefined));
  if (folds.size === 0) return { ok: true, fold: null, now: screens, later: [] };
  const wrong = [...folds].find((one) => !FOLDS.includes(one));
  if (wrong !== undefined) return { ok: false, why: `fold ${JSON.stringify(wrong)} is not a fold: a frame is "folded" or "unfolded"` };
  if (typeof device.foldState !== "function") return { ok: false, why: `frames with a fold need a foldable iPhone on the iOS Simulator, and ${device.label ?? "this device"} cannot say how it is folded` };
  const state = await device.foldState();
  if (!state?.ok) return { ok: false, why: `how the phone is folded could not be read (${state?.why ?? "no answer"})` };
  if (!state.fold) return { ok: false, why: "frames with a fold need a foldable phone such as the iPhone Duo, and this phone has one screen" };
  return {
    ok: true,
    fold: state.fold,
    now: screens.filter((one) => one.fold === undefined || one.fold === state.fold),
    later: screens.filter((one) => one.fold !== undefined && one.fold !== state.fold),
  };
}

/** The one line that says what to do for the frames of the other fold. */
export function foldNext({ fold, later }) {
  const want = fold === "folded" ? "Unfold" : "Fold";
  return `${want} the phone, then run again: ${later.length} frame(s) wait for the ${fold === "folded" ? "unfolded" : "folded"} phone (${later.map((one) => one.id).join(", ")})`;
}

/** How `foldNext`'s line starts, so a run that reads another tool's output tells frames owed to the other fold from failures. */
export const FOLD_NEXT = /^(?:Unfold|Fold) the phone, then run again: /;

/** The other way to fold the phone. */
export const otherFold = (fold) => (fold === "folded" ? "unfolded" : "folded");

/**
 * A device capture's `drew` with each component's files, as a web shot's has them (`file`, or `files` when its name is exported by
 * several): the app names the components it drew, and the component index (`fileOf`, from `partNamesOf`) says where each is.
 */
export function withDrawnFiles(drew, fileOf) {
  if (!drew || !fileOf) return drew;
  for (const [name, entry] of Object.entries(drew)) {
    const files = (fileOf[name] ?? []).filter((one) => typeof one === "string");
    if (!entry || entry.file || entry.files || files.length === 0) continue;
    if (files.length === 1) entry.file = files[0];
    else entry.files = files;
  }
  return drew;
}

/**
 * The files a device frame's picture is drawn from, as far as they are known: everything its `source` reaches (the option file, a
 * slot's screen file), and everything the components its capture recorded drawing reach (`drew` in the manifest: what a press opened
 * included, a sheet and the hooks it reads), a component recorded by name only found through `fileOf` (`partNamesOf`).
 * Repo-relative; empty when neither is known.
 */
export function frameFiles(frame, shot, root, { fileOf = null, reach = (entries) => filesReachedFrom(entries, root, { stopAt: [PINS_FILE, OPTION_REGISTRY] }) } = {}) {
  const drawn = Object.entries(shot?.drew ?? {})
    .flatMap(([name, one]) => [one?.file, ...(Array.isArray(one?.files) ? one.files : []), ...(!one?.file && !one?.files ? (fileOf?.[name] ?? []) : [])])
    .filter((one) => typeof one === "string" && !one.split("/").includes("node_modules"));
  const entries = [...new Set([...(frame.source ?? []), ...drawn])].filter((one) => existsSync(path.join(root, one)));
  return entries.length > 0 ? reach(entries) : [];
}

/**
 * The frames an exploration round photographs on a phone now, and those it owes the other fold: `{ due, owed, untraced }` (`due`
 * as ids, `owed` as frames, for `foldNext`; `untraced` the ids of pictured frames whose files are not known, so no edit retakes
 * them). A frame is due with no picture, with a picture older than the map (`changedAt`), than a run that asked for every frame
 * (`retakeSince`, `--all`, kept until each frame is taken again), or than any of its files (`frameFiles`, and the question's
 * inside.tsx beside its option), or with a picture recorded at another width than the device draws now (`now`, from `deviceSize`;
 * the frame's declared width, else `viewport`, when the device's is unknown). On a foldable whose fold was read (`now.fold`), a
 * frame of the other fold is never due: its picture is kept, its width is not compared (the other fold is drawn at another size),
 * and it is owed on the same terms. `everything` takes every frame of this fold and owes every frame of the other. `untraced`
 * leaves out the frames this run takes and those the other fold's run owes: their capture records what they draw.
 */
export function phoneDue({ frames, shots = [], shotsDir, root, changedAt = 0, retakeSince = 0, now = null, everything = false, viewport = null, fileOf = null, filesOf = (frame, shot) => frameFiles(frame, shot, root, { fileOf }) }) {
  const pictured = new Map(shots.map((one) => [one.screenId, one]));
  const due = [];
  const owed = [];
  const untraced = [];
  for (const frame of frames) {
    const shot = pictured.get(frame.id);
    const picture = shot?.file ? path.join(shotsDir, shot.file) : null;
    const missing = everything || !picture || !existsSync(picture) || statSync(picture).mtimeMs < retakeSince;
    const older = () => {
      const tracked = filesOf(frame, shot);
      if (tracked.length === 0) untraced.push(frame.id);
      const files = tracked.map((one) => path.join(root, one));
      if (frame.source?.[0]) files.push(path.join(root, path.dirname(frame.source[0]), "inside.tsx"));
      const at = statSync(picture).mtimeMs;
      return [changedAt, ...files.filter((one) => existsSync(one)).map((one) => statSync(one).mtimeMs)].some((one) => one > at);
    };
    if (frame.fold && now?.fold && frame.fold !== now.fold) {
      if (missing || older()) owed.push(frame);
      continue;
    }
    if (missing || shot.w !== (now?.w ?? frame.viewport?.w ?? viewport?.w) || older()) due.push(frame.id);
  }
  const taken = new Set([...due, ...owed.map((one) => one.id)]);
  return { due, owed, untraced: untraced.filter((id) => !taken.has(id)) };
}

/* ------------------------------------------------------------------ the explorer's pictures */

/**
 * Why a picture the device explorer staged (`record`, device/shutter.mjs) is not this frame's as this run would take it, or null
 * when the capture may judge it as its own: the frame of the project's own app, opened at the same address with no network rules
 * and reached by the same steps, on the same phone with the same settle, its tree read, its press origins measured on a screen at
 * rest, and, where the capture would watch the phone after steps that left the tree as it opened (`stepsPress`), watched too.
 */
export function adoptable(screen, record, { phone, settleMs, rules = [], watching = false, platform = null } = {}) {
  if (!record || typeof record !== "object") return "no picture";
  if (screen.app) return "a frame of another app";
  if (record.platform && platform && record.platform !== platform) return "another platform";
  if (rules.length > 0) return "a frame with network rules";
  if (record.address !== (screen.url ?? screen.route)) return "another address";
  const steps = screen.steps ?? [];
  if (JSON.stringify(record.steps ?? null) !== JSON.stringify(steps)) return "other steps";
  if (record.device !== phone?.name || (record.deviceId && phone?.id && record.deviceId !== phone.id)) return "another phone";
  if (record.settleMs !== settleMs) return "another settle";
  if (!record.tree || !record.taken?.size) return "no tree or picture size";
  if (screen.origins?.length && record.rested !== true) return "its origins were not measured on a screen at rest";
  if (steps.length > 0 && typeof record.openedSignature !== "string") return "the screen it opened on was not read";
  const watched = watching && stepsPress(steps) && record.openedSignature === stateSignature(record.tree);
  if (watched && record.lateWatch !== true) return "the phone was not watched after its steps";
  return null;
}

/* ------------------------------------------------------------------ the run */

/**
 * Capture a canvas's frames on a device. Returns `{ written, failures, notes, entries, stopped }`: `stopped` when the run could not
 * start (no device, no declaration, no driver), with the reason as its one failure; otherwise each failed frame is one line in
 * `failures` and the run went on.
 *
 * Options: `root`, `canvasDir`, `slug`, `only` (screen ids), `settings` (read from the project when absent), `platform` (the app's,
 * from its files when absent), `deviceKind` ("ios" | "android": which device when the settings name both), `settleMs`, and for
 * tests and callers that hold them already: `device`, `driver`, `adapter` (the platform adapter whose `openDriver` opens the
 * driver; null for none), `clock` `{ now, sleep }`, `env`, `deviceOptions`, `screenCheck(png, tree, claims)` (the check that
 * nothing outside the app covers a frame: `pictureCheck` on the iOS Simulator; a caller that hands its own `device` names it),
 * `writePictures(png, webp, smallWebp, size)`, `log`, `who`.
 */
export async function captureDevice(options = {}) {
  const { root, canvasDir, slug = "main", only = [], who = "capture-device", log = console.log, clock = realClock, env = process.env, deviceOptions = {} } = options;
  const failures = [];
  const notes = [];
  const written = [];
  const entries = [];
  /** Screen id to `{ before, after, size }` for every picture this run wrote: the earlier pictures read them (`keepPrevious`). */
  const replaced = new Map();
  /* Frame id to the plain line its capture failed with, its previous picture kept (the run record's `why`), and the failed
     frames after which the app was brought back to a known state. */
  const whyOf = new Map();
  const recovered = [];
  const done = (extra = {}) => ({ written, failures, notes, entries, stopped: false, ...extra });
  const stop = (line) => ({ written, failures: [line], notes, entries, stopped: true });
  /* A question that changes the result stops the round before anything is captured, until it is answered (questions.mjs). */
  const hold = roundHoldLine(canvasDir, slug);
  if (hold) return stop(hold);

  let settings = options.settings ?? loadSettings(canvasDir, who);
  const platform = options.platform ?? platformOf(root)?.platform ?? null;
  let device = options.device ?? deviceFor(settings, options.deviceKind ?? platform, { env, ...deviceOptions });
  /* A run whose settings ask for a simulator of the project's own (`simulator.own`) photographs that one, made the first time
     (`ensureOwnSimulator`); any other run uses the simulator the settings name, else the booted one. */
  if (!options.device && !options.driver) {
    const own = await ownOrShared({ root, canvasDir, settings, device, appIds: await ownAppIds({ root, settings, platform }) });
    if (own.line) log(`[${who}] ${own.line}`);
    if (own.settings) {
      settings = own.settings;
      device = deviceFor(settings, options.deviceKind ?? platform, { env, ...deviceOptions });
    }
  }
  const android = device.platform === "android";
  const conf = (android ? settings.emulator : settings.simulator) ?? null;

  /* The driver first: a canvas whose driver cannot open (no link base, a driver not built) says so before the phone is asked. */
  let driver = options.driver ?? null;
  if (!driver) {
    if (!conf && !(NATIVE.has(platform) && platform !== "react-native")) return stop(NO_LINK_BASE);
    const ctx = {
      platform: NATIVE.has(platform) ? platform : android ? "android" : "ios",
      root,
      settings,
      device,
      clock,
      /* An app the files do not call native (a web project captured by its scheme) keeps the deep links it always had. */
      ...(NATIVE.has(platform) ? {} : { driver: conf?.driver ?? "link" }),
    };
    try {
      /* A native app's adapter opens its own driver (the app's package and the index's names on Android, the relaunch on Flutter,
         the permissions on iPhone); without one, the driver the settings name. */
      const adapter = NATIVE.has(platform) ? (options.adapter !== undefined ? options.adapter : await adapterFor(root, { settings }).catch(() => null)) : null;
      driver = adapter?.platform === platform && typeof adapter.openDriver === "function" ? await adapter.openDriver(ctx) : await openDriver(ctx);
    } catch (error) {
      return stop(String(error?.message ?? error));
    }
  }
  const deepLinksOnly = driver.name === "link";

  /* Each other phone app's driver, opened at its first frame and prepared once: `{ ok, driver }` or `{ ok: false, why }`. */
  const appDrivers = new Map();
  async function appDriverOf(name) {
    if (appDrivers.has(name)) return appDrivers.get(name);
    let made;
    try {
      const opened = options.appDriver ? await options.appDriver(name) : await openAppDriver(name);
      if (!opened) throw new Error(`design-canvas/settings.json names no way to reach it ("apps": { "${name}": { "simulator": { ... } } })`);
      await opened.prepare();
      made = { ok: true, driver: opened };
    } catch (error) {
      made = { ok: false, why: String(error?.message ?? error).split("\n")[0] };
    }
    appDrivers.set(name, made);
    return made;
  }
  /** The driver of another phone app: its settings and folder (`phoneAppContext`), opened the way the project's own is. */
  async function openAppDriver(name) {
    const context = phoneAppContext(settings, name, root);
    if (!context) return null;
    const ctx = { platform: NATIVE.has(platform) ? platform : android ? "android" : "ios", root: context.root, settings: context.settings, device, clock };
    const adapter = NATIVE.has(platform) ? await adapterFor(context.root, { settings: context.settings }).catch(() => null) : null;
    return adapter?.platform === platform && typeof adapter.openDriver === "function" ? adapter.openDriver(ctx) : openDriver(ctx);
  }

  const ready = await device.ready();
  if (!ready.ok) {
    await driver.close();
    return stop(
      `${ready.why}${ready.fix ? `\n\nStart it and the app first; this tool photographs what is already running:\n  ${ready.fix}\n  then start the app the way this project starts on a device` : ""}`,
    );
  }
  const phone = ready.device;
  log(`[${who}] using: ${phone.name} (${phone.id}) in ${device.label ?? "the device"}`);
  /* The phone watched for a shutdown from outside the run (`phoneWatch`): on the iOS Simulator only, where simctl tells it. */
  const watch =
    options.phoneWatch !== undefined
      ? options.phoneWatch
      : device.platform === "ios" && typeof device.list === "function" && typeof device.simctl === "function"
        ? phoneWatch({ device, phone, log: (line) => log(`[${who}] ${line}`) })
        : null;
  if (watch) driver = watch.guard(driver);

  let declared;
  try {
    declared = await screensFor(canvasDir, slug);
  } catch (error) {
    await driver.close();
    return stop(`${who}: ${error.message}`);
  }
  /* The notes on frames that left the declaration go to the successors it names, as the web capture moves them; a frame that left
     with notes and nowhere to send them refuses the run, before anything is opened (`planReview`). */
  let reviewPlan;
  try {
    reviewPlan = await planReview({ canvasDir, slug, declared });
  } catch (error) {
    await driver.close();
    return stop(`${who}: ${String(error?.message ?? error).split("\n")[0]}`);
  }
  if (reviewPlan.refused) {
    await driver.close();
    return stop(reviewPlan.refused);
  }
  if (reviewPlan.said) log(reviewPlan.said);
  /* Explanation frames are text panels with no route, never captured. */
  const capturable = declared.screens.filter((one) => one.route && !one.explain && !one.frozen);
  const chosen = capturable.filter((one) => only.length === 0 || only.includes(one.id));
  const shotsDir = path.join(canvasDir, "shots", slug);
  const manifestPath = path.join(shotsDir, "manifest.json");
  /* `--only` adds frames and never leaves out one whose code changed since its picture on this device: a changed frame is taken
     in the same run, so the canvas never shows it as current while it is not. */
  if (only.length > 0) {
    const pictures = new Map((existsSync(manifestPath) ? JSON.parse(readFileSync(manifestPath, "utf8")).shots ?? [] : []).map((one) => [one.screenId, one]));
    const changed = capturable.filter((one) => {
      const shot = pictures.get(one.id);
      /* A frame of another app (an original behind a redesign's switch) is that app's picture: this project's code moving says
         nothing about it, so only --only brings it in. */
      if (one.app || fromOtherApp(one)) return false;
      if (only.includes(one.id) || !shot?.stamp || (shot.device ?? phone.name) !== phone.name) return false;
      return JSON.stringify(shot.stamp) !== JSON.stringify(deviceStamp(one, { root, declaration: declared, settings }));
    });
    if (changed.length > 0) {
      chosen.push(...changed);
      log(retakeLine(changed, measuredSeconds(canvasDir, slug)));
    }
  }
  /* The switch under a frame needs its original's picture: a frame being captured whose original (`redesigns`) has no picture on
     record brings it along, as capture.mjs does. */
  {
    const had = new Set((existsSync(manifestPath) ? JSON.parse(readFileSync(manifestPath, "utf8")).shots ?? [] : []).map((one) => one.screenId));
    for (const one of [...chosen]) {
      if (one.view === "exploration" || one.view === "reference" || typeof one.redesigns !== "string" || chosen.some((other) => other.id === one.redesigns)) continue;
      const original = capturable.find((other) => other.id === one.redesigns);
      if (!original || had.has(original.id)) continue;
      chosen.push(original);
      log(`also capturing ${original.id}: ${one.id} redesigns it, and it has no picture yet`);
    }
  }
  /* A frame of an app the settings do not name, or one drawn beside the redesign instead of behind its switch, stops the run
     before anything opens, as on the web. */
  const unnamed = [...unknownApps(chosen, settings), ...drawnFromOtherApp(chosen)];
  if (unnamed.length > 0) {
    await driver.close();
    return stop(`${who}: ${unnamed.join("\n")}`);
  }
  /* The project's own frames first, then each other app's together, so each app is brought to the front once. */
  const appsInOrder = [...new Set(chosen.map((one) => one.app).filter(Boolean))];
  const declaredScreens = [...chosen.filter((one) => !one.app), ...appsInOrder.flatMap((name) => chosen.filter((one) => one.app === name))];
  /* A foldable's frames (`fold` on a screen) are photographed one fold at a time: the frames for the way the phone is folded now;
     the others keep the pictures they have, and the run ends saying what to do for them. */
  const folding = await foldPlan(device, declaredScreens);
  if (!folding.ok) {
    await driver.close();
    return stop(`${who}: ${folding.why}`);
  }
  const screens = folding.now;
  if (screens.length === 0 && folding.later.length > 0) {
    await driver.close();
    return stop(`${who}: ${foldNext(folding)}`);
  }
  if (screens.length === 0) {
    await driver.close();
    return stop("nothing to capture: no declared screen has a route, or --only matched none of them.");
  }
  const settleMs = Number(options.settleMs ?? conf?.settle ?? 2500);

  mkdirSync(path.join(shotsDir, "small"), { recursive: true });
  const writePictures = options.writePictures ?? pictureWriter(env);
  const work = mkdtempSync(path.join(tmpdir(), "canvas-device-"));

  /* No first-use tip and no permission prompt over a frame: the tips marked seen and the app's declared permissions granted. */
  if (!options.device) {
    const appId = driver.runtime?.appId ?? driver.appId ?? conf?.bundleId ?? conf?.app ?? conf?.appId ?? null;
    const said = await readyForRun(device, appId);
    if (said) log(said);
  }
  /* The status bar's clock and battery would make two runs of an unchanged screen differ. */
  const quieted = typeof device.quietStatusBar === "function" ? await device.quietStatusBar() : { ok: false, why: "this device cannot fix its status bar" };
  if (!quieted.ok) notes.push(`the status bar could not be fixed at 9:41 (${quieted.why}): a clock that moves can make two pictures of a still screen differ`);

  /* Frames whose steps press a control that saves data: the app's data is copied aside first and put back after each of them and
     at the end, so what one saved never shows on the frames after it nor in the Open check. Only the project's own app. */
  const savingFrames = new Set(screens.filter((one) => !one.app && stepsSave(one.steps ?? [])).map((one) => one.id));
  const ownAppId = driver.runtime?.appId ?? driver.appId ?? conf?.bundleId ?? conf?.app ?? conf?.appId ?? null;
  const dataKept =
    savingFrames.size === 0
      ? { ok: false, needed: false }
      : ownAppId && typeof device.dataSnapshot === "function"
        ? await Promise.resolve(device.dataSnapshot(ownAppId)).catch((error) => ({ ok: false, why: String(error?.message ?? error) }))
        : { ok: false, why: ownAppId ? "this device cannot copy an app's data" : "the app's id is not known" };
  if (savingFrames.size > 0 && !dataKept.ok)
    notes.push(`${savingFrames.size} frame(s) press a control that saves data and the app's data could not be copied aside (${dataKept.why ?? "no answer"}), so the frames after them may show what it saved`);
  const putBack = async (id) => {
    const done = await Promise.resolve(device.dataRestore()).catch((error) => ({ ok: false, why: String(error?.message ?? error) }));
    if (!done?.ok) notes.push(`${id ? `${id}: ` : ""}the app's data could not be put back (${done?.why ?? "no answer"})${dataKept.copy ? `; a copy is kept at ${dataKept.copy}` : ""}`);
    return Boolean(done?.ok);
  };

  try {
    try {
      await driver.prepare();
    } catch (error) {
      return stop(`${who}: the app could not be prepared: ${String(error?.message ?? error).split("\n")[0]}`);
    }
    /* The canvas's connection held by the app on another phone: every frame would read that phone's app, so the run stops here. */
    const heldBefore = typeof driver.elsewhere === "function" ? await driver.elsewhere().catch(() => null) : null;
    if (heldBefore) return stop(`${who}: ${heldBefore}`);
    const scale = typeof device.scale === "function" ? await device.scale() : { ok: false };
    if (!scale.ok) notes.push(`the device's pixels per ${android ? "dp" : "point"} could not be read${scale.why ? ` (${scale.why})` : ""}: frames take the declared width`);
    /** The frame's size in points (dp): the picture over the device's scale; the declared width when the scale is unknown. */
    const sizeOf = (png, screen) => {
      if (scale.ok && scale.scale > 0) return { w: Math.round(png.w / scale.scale), h: Math.round(png.h / scale.scale) };
      const w = screen.deviceViewport?.w ?? png.w;
      return { w, h: Math.round((png.h * w) / png.w) };
    };
    /** The backend a frame's entry names, by the driver that opened it. */
    const backendOf = (links) => (links && !android ? "simulator" : android ? "android-emulator" : "ios-simulator");
    /* The Design System's resting looks, read once: what a copy read from a picture is told apart from. */
    const looks = typeof driver.drew === "function" && driver.readsCopies !== false ? {} : restingLooks(canvasDir);
    let dismissals;
    let freshNext = true;
    let relaunchNext = false;
    /* The component index's names, read once and only for a driver that says who drew what. */
    let names;
    /* The app the frames before were taken on: null for the project's own. */
    let inFront = null;
    const own = { driver, deepLinksOnly };
    /* Each frame is checked against the phone's own picture: a surface iOS drew over the app is in no tree the app reads. */
    const screenCheck =
      options.screenCheck !== undefined
        ? options.screenCheck
        : !options.device && device.platform === "ios"
          ? pictureCheck(notes)
          : device.platform === "android" && typeof device.focused === "function"
            ? windowCheck(device, driver.runtime?.appId ?? driver.appId ?? conf?.app ?? conf?.appId ?? null)
            : null;
    /* A frame retried once, from an app started again, after a surface outside the app covered it. */
    const retried = new Set();
    /* The system prompt the last refused frame showed, to tell a prompt that outlives the app (`over.prompt`). */
    let lastPrompt = null;
    const queue = [...screens];
    /* The frame before, to bring the app back to a known state after it failed (`recovered`). */
    let last = null;

    /* What the frame being taken is doing, for the line of a frame that takes too long. */
    const stage = { now: "starting" };
    /* Each other app's answer to whether it is installed on this phone, asked once. */
    const installedApps = new Map();
    const isFlat = options.isFlat ?? isFlatPicture;
    const takeFrame = async (at, token) => {
      const screen = queue[at];
      /* After a failed frame that opened the app: the connection is checked first (the app on another phone took it, which fails
         every frame after the same way, so the run stops), then the app is brought back to a known state, what covers it dismissed
         or the app started again, so a dialog the failed frame left open cannot fail the frames after it. */
      if (last && last.opened && !written.includes(last.id) && failures.length > last.failuresBefore) {
        const held = typeof own.driver.elsewhere === "function" ? await own.driver.elsewhere().catch(() => null) : null;
        if (held) {
          whyOf.set(last.id, held);
          const left = queue.slice(at).map((one) => one.id).filter((one, n, all) => all.indexOf(one) === n && !written.includes(one));
          for (const one of left) whyOf.set(one, `not taken: ${held}`);
          failures.push(`stopped: ${held}; the ${left.length} frame(s) left (${left.join(", ")}) were not taken`);
          return "stop";
        }
        if (!freshNext) {
          const dismissed = typeof own.driver.dismiss === "function" ? await own.driver.dismiss().catch(() => null) : null;
          if (!dismissed?.ok) {
            const appId = own.driver.runtime?.appId ?? own.driver.appId ?? conf?.bundleId ?? conf?.app ?? null;
            if (appId && typeof device.terminate === "function") await device.terminate(appId);
            freshNext = true;
          }
          recovered.push(last.id);
        }
      }
      last = { id: screen.id, failuresBefore: failures.length, opened: false };
      /* Where the work is, for the page's line while the agent works (agent-status.mjs). */
      reportStep(canvasDir, slug, { text: "Capturing screens", done: at, total: queue.length });
      const id = screen.id;
      const steps = screen.steps ?? [];
      const rules = networkOf(declared.network, screen.network);
      /* A frame of another phone app (`app`, the original behind a redesign's switch) is opened on that app, with its own driver,
         the app brought to the front first. */
      let use = own;
      if (screen.app) {
        /* The other app missing from this phone is said at once: opening it would wait for an app that never answers. */
        const otherId = phoneAppContext(settings, screen.app, root)?.settings.simulator?.bundleId;
        if (otherId && typeof device.installed === "function") {
          if (!installedApps.has(otherId)) installedApps.set(otherId, await device.installed(otherId).catch(() => null));
          const has = installedApps.get(otherId);
          if (has?.ok && !has.installed) {
            failures.push(`${id}: it shows the app "${screen.app}" (${otherId}), which is not installed on ${phone.name}, so the previous picture was kept: install it there, or take this frame on a phone that has it`);
            return;
          }
        }
        stage.now = `opening the app "${screen.app}"`;
        const other = await appDriverOf(screen.app);
        if (!other.ok) {
          failures.push(`${id}: the app "${screen.app}" could not be reached: ${other.why}`);
          return;
        }
        use = { driver: other.driver, deepLinksOnly: other.driver.name === "link" };
      }
      if ((screen.app ?? null) !== inFront) {
        inFront = screen.app ?? null;
        freshNext = true;
        relaunchNext = false;
        const appId = screen.app ? phoneAppContext(settings, screen.app, root)?.settings.simulator.bundleId : conf?.bundleId;
        /* The rn-probe driver reloads an app it is connected to and never starts one that is: the app is put in front here. */
        if (use.driver.name === "rn-probe" && appId && typeof device.launch === "function") {
          const front = await device.launch(appId);
          if (!front?.ok) notes.push(`${id}: ${appId} could not be brought to the front (${front?.why ?? "no answer"})`);
        }
      }
      const { driver, deepLinksOnly } = use;
      if (deepLinksOnly) {
        if (steps.length > 0) notes.push(`${id}: its ${steps.length} step(s) were not run: the link driver reads nothing from the app, so the picture is the route as it opens`);
        if (rules.length > 0) notes.push(`${id}: its network rules were not applied: nothing in the app hears them through a deep link`);
        if (screen.origins?.length) notes.push(`${id}: its press origins were not measured: the link driver reads no boxes`);
      } else if (steps.length > 0) {
        try {
          parseSteps(steps, { backend: "device", where: id });
        } catch (error) {
          failures.push(String(error.message).split("\n")[0]);
          return;
        }
      }

      /* What the picture is of, read before the app opens: an edit that lands while it draws leaves the frame out of date. */
      const stamp = deviceStamp(screen, { root, declaration: declared, settings });
      const fresh = freshNext;
      const relaunch = relaunchNext;
      freshNext = false;
      relaunchNext = false;
      stage.now = "opening it";
      const opened = await driver.open({ address: screen.url ?? screen.route, network: rules, fresh, ...(relaunch ? { relaunch: true } : {}) });
      last.opened = true;
      if (!opened?.ok) {
        failures.push(`${id}: ${opened?.why ?? "the app did not open the frame"}`);
        return;
      }
      /* An app says whether its network client carries the canvas's hook (Android: the OkHttp interceptor line); one that does
         not took none of the frame's rules, and the picture shows the app's real answers. */
      if (!deepLinksOnly && rules.length > 0 && typeof driver.hello === "function") {
        const said = await driver.hello().catch(() => null);
        if (said?.okhttp === false)
          notes.push(`${id}: its network rules were not applied: the app's network client does not carry the canvas's interceptor (designcanvas.CanvasOkHttp.interceptor), so the picture shows the app's real answers`);
      }
      /* The page as it opened, before its steps: steps that leave the app's tree as it was may have opened a system surface. */
      let openedSignature = null;
      if (!deepLinksOnly && steps.length > 0) {
        stage.now = "running its steps";
        openedSignature = await driver.tree().then((one) => (one ? stateSignature(one) : null)).catch(() => null);
        try {
          if (steps.some((step) => step.closeWelcome === true)) dismissals ??= loadDismissals(canvasDir, slug, who);
          /* With no claim to prove the state, the steps must at least have changed the screen. */
          const claimed = (screen.expect?.length ?? 0) > 0 || (screen.expectMissing?.length ?? 0) > 0 || Boolean(screen.expectSelector);
          await runDeviceSteps(driver, steps, { dismissals, clock, requireChange: !claimed });
        } catch (error) {
          failures.push(`${id}: ${String(error?.message ?? error).split("\n")[0]}`);
          /* A press that changed nothing in the app may have opened a system surface (a share sheet) that no reload takes away: the
             app is stopped, so the next frame starts from a fresh one. */
          const appId = screen.app ? phoneAppContext(settings, screen.app, root)?.settings.simulator.bundleId : (driver.runtime?.appId ?? driver.appId ?? conf?.bundleId ?? conf?.app ?? null);
          if (appId && typeof device.terminate === "function") await device.terminate(appId);
          freshNext = true;
          relaunchNext = false;
          return;
        }
      }
      const raw = path.join(work, `${id}.png`);
      const shot = await shootReached({
        driver,
        device,
        id,
        steps,
        expect: screen.expect ?? [],
        restSpecs: screen.origins?.length ? screen.origins.map((one) => one.origin) : null,
        openedSignature,
        lateWatch: Boolean(screenCheck),
        settleMs,
        clock,
        raw,
        earlier: path.join(shotsDir, `${id}.webp`),
        deepLinksOnly,
        isFlat,
        stage,
      });
      notes.push(...shot.notes);
      if (!shot.ok) {
        failures.push(`${id}: ${shot.why}`);
        return;
      }
      return writeShot(at, token, screen, use, shot, { raw, stamp });
    };

    /**
     * A frame's picture judged and written (`shot`, from `shootReached`, its picture in `raw`): its claims read from the tree, the
     * check that nothing outside the app covers it, its fold and stillness, what it drew, then the WebP pictures and the manifest
     * entry. `adopting` judges a picture the explorer took (`adoptable`): any refusal leaves the frame to be photographed here, with
     * no failure, note or restart, and nothing is written unless every check passes. Returns "stop" when the run must stop,
     * "reshoot" for an adopted picture refused, else nothing.
     */
    const writeShot = async (at, token, screen, use, shot, { raw, stamp, adopting = false }) => {
      const { driver, deepLinksOnly } = use;
      const id = screen.id;
      const { tree, raised, stillMoving } = shot;
      const taken = shot.taken;
      /* An adopted picture's lines are said only once it is written. */
      const said = [];
      const say = adopting ? (line) => said.push(line) : (line) => notes.push(line);
      const { w, h } = sizeOf(taken.size, screen);

      /* What the frame claims, read from the tree: words on the open surface, words that must be absent, the canvas's forbidden
         words anywhere, the exploration's mark, and every press origin exactly once inside the picture. */
      let claims = null;
      let origins = null;
      if (tree) {
        const wanted = screen.expect ?? [];
        const seen = readTreeClaims(tree, { claims: wanted, selector: screen.expectSelector ?? null });
        claims = wanted.map((claim) => ({ claim: seen.covered.has(claim) ? `${claim} (on the screen, but under ${seen.covers.get(claim)})` : claim, met: seen.seen.has(claim) }));
        for (const absent of screen.expectMissing ?? []) claims.push({ claim: `nothing saying "${absent}"`, met: !seen.text.includes(absent) });
        const everything = allWords(tree);
        for (const banned of declared.forbid ?? []) claims.push({ claim: `nothing saying "${banned}" , text this canvas forbids on every frame`, met: !everything.includes(banned) });
        if (screen.expectSelector) claims.push({ claim: seen.selectorWhy ? `${screen.expectSelector} (${seen.selectorWhy})` : screen.expectSelector, met: seen.selector === true });
        if (screen.origins?.length) {
          const measured = treeOrigins(tree, screen.origins, { frame: { w, h }, belowAllowed: true });
          origins = measured.origins;
          const moving = stillMoving === null ? "" : ` (its positions were still changing after ${(stillMoving / 1000).toFixed(1)} s)`;
          claims.push(...measured.misses.map((one) => ({ ...one, claim: `${one.claim}${moving}` })));
          /* A phone photographs its first screen: a press found below it keeps its arrow, drawn from the frame. */
          for (const one of measured.below)
            say(`${id}: origin "${one.origin}" (edge to ${one.to}) sits below the phone's first screen (at y ${one.y} on a ${one.frame.w}x${one.frame.h} screen), so its arrow starts at the frame`);
        }
      }
      const missed = (claims ?? []).filter((one) => !one.met);
      if (missed.length > 0) {
        if (adopting) return "reshoot";
        const expected = new Set(screen.expect ?? []);
        const said = missed.map((one) => {
          if (!expected.has(one.claim)) return `not met: ${one.claim}`;
          const near = nearestTexts(tree, one.claim);
          return `the app does not show "${one.claim}"${near.length > 0 ? ` (the nearest texts it shows: ${near.map((text) => `"${text}"`).join(", ")})` : ""}`;
        });
        failures.push(`${id}: ${said.join("; ")}, so the previous picture was kept`);
        return;
      }
      /* What the picture shows against what the tree says: a frame covered by a surface outside the app (a system picker, a
         share sheet, an alert) is never written as good. The app is stopped and the frame taken once more from a fresh start, so
         the frames after it start from a clean app too; covered again, it fails by name and keeps its previous picture. */
      if ((screenCheck || tree?.outside) && tree) {
        const held = (claims ?? []).filter((one) => one.met && (screen.expect ?? []).includes(one.claim)).map((one) => one.claim);
        /* A driver that knows the app is not in front, or that another app's window is over it, says so on the tree. */
        /* A check that reads the phone as it is now (Android's window in front) gives the answer it gave when the explorer took the
           picture; a picture's own check reads the picture. */
        const over =
          typeof tree.outside === "string" && tree.outside
            ? { why: tree.outside, hidden: [], prompt: null }
            : adopting && screenCheck?.live
              ? (shot.cover ?? null)
              : await screenCheck(raw, tree, held, { w, h });
        if (over && adopting) return "reshoot";
        if (over) {
          const appId = screen.app ? phoneAppContext(settings, screen.app, root)?.settings.simulator.bundleId : (driver.runtime?.appId ?? driver.appId ?? conf?.bundleId ?? conf?.app ?? null);
          if (appId && typeof device.terminate === "function") await device.terminate(appId);
          freshNext = true;
          relaunchNext = false;
          /* A surface that came up after this frame's own press comes back on a retry: refused once, by name. A cover a restart
             can clear (left by an earlier frame, a dialog of another app) is taken once more. */
          if (raised) {
            failures.push(`${id}: ${over.why}; it came up ${(raised.after / 1000).toFixed(1)} s after this frame's steps, so its own press raises it and the previous picture was kept`);
            return;
          }
          if (!retried.has(id)) {
            retried.add(id);
            notes.push(`${id}: ${over.why}; the app was started again and the frame taken once more`);
            queue.splice(at + 1, 0, screen);
          } else {
            failures.push(`${id}: ${over.why}, so the previous picture was kept`);
            /* The same system prompt over two frames in a row, each from an app started again: it outlives the app (iOS keeps a
               permission prompt up after the app stops), so every frame after would be refused the same way. The run stops. */
            if (over.prompt && over.prompt === lastPrompt) {
              const left = queue.slice(at + 1).map((one) => one.id).filter((one, n, all) => all.indexOf(one) === n);
              failures.push(
                `stopped: iOS's "${over.prompt}" stays over the phone after the app is stopped, so ${left.length > 0 ? `the ${left.length} frame(s) left (${left.join(", ")}) were not taken` : "no frame after it could be taken"}: answer it on the phone yourself, then run again`,
              );
              return "stop";
            }
            lastPrompt = over.prompt ?? null;
          }
          return;
        }
      }
      if (screen.fold && taken.fold && taken.fold !== screen.fold) {
        if (adopting) return "reshoot";
        failures.push(`${id}: the phone was ${taken.fold} when it was photographed, and this frame is for the ${screen.fold} phone: leave the phone as it is until the run ends`);
        return;
      }
      if (!taken.stable && !screen.animated && adopting) return "reshoot";
      if (!taken.stable && !screen.animated) failures.push(`${id}: never captured the same picture twice, so it is still moving`);

      /* What the app said it drew, asked while it showed the frame: an adopted picture carries the answer the explorer was given. */
      let drawn = adopting ? (shot.drawn ?? null) : null;
      if (adopting && shot.drewError) say(`${id}: the parts it drew could not be read (${shot.drewError})`);
      else if (tree && typeof driver.drew === "function") {
        try {
          if (names === undefined) names = options.partNames !== undefined ? options.partNames : await partNamesOf({ root, canvasDir, settings });
          drawn = await driver.drew({ ...(names ? { names } : {}), ...(scale.ok && scale.scale > 0 ? { scale: scale.scale } : {}) });
          /* The app names what it drew; its files are recorded with it, so a later round knows which edits retake the frame. */
          if (drawn?.drew) withDrawnFiles(drawn.drew, names?.fileOf);
        } catch (error) {
          say(`${id}: the parts it drew could not be read (${String(error?.message ?? error).split("\n")[0]})`);
        }
      }

      /* With no record of what drew what, the copies are read from the picture, before it becomes WebP. */
      let pictured = null;
      if (tree && !drawn?.copies && Object.keys(looks).length > 0) {
        try {
          const image = await decodePicture(readFileSync(raw));
          const pixelsPerPoint = scale.ok && scale.scale > 0 ? scale.scale : taken.size.w / w;
          pictured = pictureCopies({ tree, image, scale: pixelsPerPoint, parts: looks });
        } catch (error) {
          say(`${id}: its hand-drawn copies could not be read from the picture (${String(error?.message ?? error).split("\n")[0]})`);
        }
      }

      const file = `${id}.webp`;
      /* The picture this one replaces, read before it is overwritten: the frame's earlier picture (`keepPrevious` below). */
      /* A frame stopped for taking too long writes nothing when it wakes. */
      if (token.dropped) return;
      const replacedPicture = existsSync(path.join(shotsDir, file)) ? readFileSync(path.join(shotsDir, file)) : null;
      try {
        await writePictures(raw, path.join(shotsDir, file), path.join(shotsDir, "small", file), taken.size);
      } catch (error) {
        if (adopting) return "reshoot";
        failures.push(`${id}: the picture could not be written as WebP (${String(error?.message ?? error).split("\n")[0]})`);
        return;
      }
      if (!adopting) rmSync(raw, { force: true });
      rmSync(path.join(shotsDir, `${id}.png`), { force: true });
      const bytes = readFileSync(path.join(shotsDir, file));
      /* A frame that leaves a screen open that later links would land inside: the app starts again before the next one. An adopted
         picture opened nothing here. */
      if (screen.relaunchAfter && !adopting) {
        if (deepLinksOnly && !driver.appId) failures.push(`${id}: relaunchAfter needs "bundleId" in the simulator settings (the app to start again)`);
        else {
          freshNext = true;
          relaunchNext = true;
        }
      }

      const entry = {
        screenId: id,
        url: screen.url,
        file,
        w,
        h,
        wholePage: false,
        bytes: bytes.byteLength,
        small: { w: Math.round(w * SMALL_SCALE), h: Math.round(h * SMALL_SCALE) },
        capturedAt: new Date().toISOString(),
        hash: createHash("sha256").update(bytes).digest("hex").slice(0, 16),
        backend: backendOf(deepLinksOnly),
        device: phone.name,
        /* On a foldable: how it was folded and which of its screens the picture is, with that screen's pixel size. */
        ...(taken.fold ? { fold: taken.fold } : {}),
        ...(taken.screen ? { screen: taken.screen } : {}),
        /* What this frame proved: the claims read from the app's tree, or, with no tree, the declared ones left to the eye. */
        claimsVerified: Boolean(tree),
        ...(tree ? { claims } : { claimsDeclared: screen.expect ?? [] }),
        stable: taken.stable,
        tries: taken.tries,
        settleMs,
        ...(origins && screen.origins?.length ? { origins } : {}),
        ...(drawn?.parts ? { parts: drawn.parts, copies: drawn.copies ?? pictured ?? {} } : {}),
        ...(drawn?.drew ? { drew: drawn.drew } : {}),
        /* Which parts were wrapped to say where they sit when this picture was taken (iPhone, ios/part-lines.mjs). */
        ...(drawn?.marked ? { marked: drawn.marked } : {}),
        ...(!drawn?.parts && pictured && Object.keys(pictured).length > 0 ? { copies: pictured } : {}),
        /* The state the tree showed, which the live pass compares an Open with. */
        ...(tree ? { signature: stateSignature(tree) } : {}),
        stamp,
      };
      notes.push(...said);
      entries.push(entry);
      written.push(id);
      replaced.set(id, { before: replacedPicture, after: bytes, size: { w, h } });
      log(`  ${id} -> ${file}`);
    };

    /* One pass: a picture the explorer took of this very frame (explore-device.mjs `--one-pass`, staged under rounds/explored/) is
       judged and written here as a picture this run took (`writeShot`), instead of opening the frame again; a picture the judge
       refuses, or one taken otherwise than this run would take it (`adoptable`), leaves the frame to be photographed below. */
    if (options.adopt === true && !deepLinksOnly) {
      const handed = options.handOver ?? readDeviceHandOver(canvasDir);
      const taken = new Map();
      for (const screen of [...queue]) {
        const one = handed.get(screen.id);
        if (!one) continue;
        const rules = networkOf(declared.network, screen.network);
        if (adoptable(screen, one.record, { phone, settleMs, rules, watching: Boolean(screenCheck), platform: device.platform }) !== null) continue;
        /* The frame's files as they are now against the files as they were when the explorer took it. */
        const stamp = deviceStamp(screen, { root, declaration: declared, settings });
        if (JSON.stringify(one.record.sources ?? null) !== JSON.stringify(stamp.sources)) continue;
        const bytes = readFileSync(one.picture);
        if (await isFlat(bytes)) continue;
        const raw = path.join(work, `${screen.id}.png`);
        writeFileSync(raw, bytes);
        const { record } = one;
        const shot = { ok: true, tree: record.tree, taken: record.taken, raised: record.raised ?? null, stillMoving: record.stillMoving ?? null, drawn: record.drawn ?? null, drewError: record.drewError ?? null, cover: record.cover ?? null, notes: [] };
        const outcome = await writeShot(queue.indexOf(screen), { dropped: false }, screen, own, shot, { raw, stamp, adopting: true });
        rmSync(raw, { force: true });
        if (outcome === "reshoot") continue;
        taken.set(screen.id, one);
        queue.splice(queue.indexOf(screen), 1);
      }
      if (taken.size > 0) {
        takeFromHandOver(canvasDir, taken);
        log(`adopted ${taken.size} picture(s) the explorer took of these very frames (same address, steps, phone and stamp); ${queue.length} to photograph`);
      }
    }

    /* How many times the phone was started again after a shutdown from outside the run. */
    let phoneBacks = 0;
    for (let at = 0; at < queue.length; at += 1) {
      const screen = queue[at];
      const token = { dropped: false };
      stage.now = "starting";
      const allowed = (options.frameLimitMs ?? FRAME_LIMIT_MS) + (screen.steps ?? []).reduce((sum, step) => sum + ("waitFor" in step ? (step.seconds ?? 10) * 1000 : 0), 0);
      let timer = null;
      const failedBefore = failures.length;
      const outcome = await Promise.race([
        takeFrame(at, token).catch((error) => {
          if (isPhoneDown(error)) return PHONE_DOWN;
          throw error;
        }),
        new Promise((resolve) => {
          timer = setTimeout(() => resolve(TIMED_OUT), allowed);
          timer.unref?.();
        }),
      ]);
      clearTimeout(timer);
      if (outcome === "stop") break;
      /* The phone shut down under the frame by something outside the run: what the frame failed with is not its own, so it is
         dropped, the phone started again and the same frame taken again on a fresh app. */
      if (watch && (outcome === PHONE_DOWN || watch.down || ((outcome === TIMED_OUT || failures.length > failedBefore) && (await watch.isDown())))) {
        token.dropped = true;
        failures.splice(failedBefore);
        const where = `the frame ${screen.id}`;
        const back =
          phoneBacks < PHONE_RECOVERIES
            ? await watch.recover(where)
            : { ok: false, line: `the phone ${watch.name} (${watch.id}) was shut down by something outside this run ${phoneBacks + 1} times, so the run stopped at ${where}` };
        let prepared = back.ok;
        if (back.ok) {
          phoneBacks += 1;
          await Promise.resolve(own.driver.close?.()).catch(() => {});
          prepared = await Promise.resolve()
            .then(() => own.driver.prepare())
            .then(
              () => true,
              () => false,
            );
          if (quieted.ok) await Promise.resolve(device.quietStatusBar()).catch(() => null);
        }
        if (prepared) {
          freshNext = true;
          relaunchNext = false;
          inFront = undefined;
          last = null;
          at -= 1;
          continue;
        }
        const line = back.ok ? `the phone ${watch.name} started again after a shutdown from outside this run, but the app could not be prepared on it, so the run stopped at ${where}` : back.line;
        const left = queue.slice(at).map((one) => one.id).filter((one, n, all) => all.indexOf(one) === n && !written.includes(one));
        for (const one of left) whyOf.set(one, `not taken: ${line}`);
        failures.push(`stopped: ${line}; the ${left.length} frame(s) left (${left.join(", ")}) were not taken`);
        break;
      }
      if (outcome === TIMED_OUT) {
        token.dropped = true;
        failures.push(`${screen.id}: it took longer than ${Math.round(allowed / 1000)} s (${stage.now}), so it was stopped and the previous picture was kept; the run went on`);
        /* The app may still be stuck on it: the next frame starts from a fresh one. */
        const appId = own.driver.runtime?.appId ?? own.driver.appId ?? conf?.bundleId ?? conf?.app ?? null;
        if (appId && typeof device.terminate === "function") await device.terminate(appId).catch(() => undefined);
        freshNext = true;
      }
      /* What the frame's press saved is put back before the next frame (the device layer stops the app for it). */
      if (dataKept.ok && savingFrames.has(screen.id)) {
        await putBack(screen.id);
        freshNext = true;
      }
    }
  } finally {
    await driver.close();
    if (dataKept.ok) {
      if ((await putBack(null)) && dataKept.copy) rmSync(dataKept.copy, { recursive: true, force: true });
    }
    for (const one of appDrivers.values()) if (one.ok) await Promise.resolve(one.driver.close?.()).catch(() => {});
    await writePictures.close?.();
    rmSync(work, { recursive: true, force: true });
    if (quieted.ok) await device.restoreStatusBar();
  }

  /* The manifest the run started from, for each replaced picture's size and code stamp. */
  let before = [];
  let afterShots = [];
  {
    const now = existsSync(manifestPath) ? JSON.parse(readFileSync(manifestPath, "utf8")) : { shots: [] };
    before = now.shots ?? [];
    const ours = new Set(entries.map((one) => one.screenId));
    now.shots = [...(now.shots ?? []).filter((one) => !ours.has(one.screenId)), ...entries];
    afterShots = now.shots;
    /* Written whole and then moved into place, so a reader never sees half a manifest. */
    const temporary = `${manifestPath}.${process.pid}`;
    writeFileSync(temporary, `${JSON.stringify(now, null, 2)}\n`, "utf8");
    renameSync(temporary, manifestPath);
  }

  /* Where and when each frame read from the app's tree was photographed, and the Open it was taken with (`markRetaken`): the
     check's Open pass takes this visit as the frame's proof (`deviceCapturedProofs` in live-pass.mjs) instead of opening it once
     more. A list that cannot be written costs the next check a visit per frame, never this capture. */
  try {
    const proved = new Set(entries.filter((one) => one.claimsVerified === true && one.signature).map((one) => one.screenId));
    const own = declared.screens.filter((one) => proved.has(one.id) && !one.app);
    if (own.length > 0) {
      const address = deviceAddress({ backend: android ? "android-emulator" : "ios-simulator", app: conf?.app ?? conf?.bundleId ?? conf?.appId ?? null });
      markRetaken(canvasDir, slug, own, declared, { address, at: new Date().toISOString() });
    }
  } catch (error) {
    notes.push(`the frames' Open record could not be written (${String(error?.message ?? error).split("\n")[0]}): the check opens them on the phone instead`);
  }

  /* The earlier pictures, for the canvas's hold to see before. A device's screenshots differ from one shot to the next (the
     clock, the status bar), so a picture counts as changed when its code stamp moved; a failure costs only that action. */
  let review = { waiting: {}, comments: [] };
  try {
    const { commentPaths, readCommentFile } = await import(pathToFileURL(coreFile("comment-file.mjs")).href);
    review = await readCommentFile(commentPaths(canvasDir, slug));
  } catch {
    /* No review file to read: nothing waits and nothing is commented. */
  }

  /* The review file, in one write as the web capture keeps it: the notes moved to their successors, spent verdicts swept, notes on a
     re-photographed frame marked stale, and the queue (`nextWaiting` in new-frames.mjs): new frames and frames an edit changed wait
     for the reviewer. A device's picture can move with the clock or its data, so changed is judged by the code stamp, as on the web. */
  try {
    /* What the canvas holds now: the pictures of the frames still declared (a frame that left is no longer one of its frames). */
    const declaredNow = new Set(declared.screens.map((one) => one.id));
    const lines = await saveReview({ canvasDir, slug, plan: reviewPlan.plan, before, after: afterShots.filter((one) => declaredNow.has(one.screenId)), written: entries.map((one) => one.screenId), declared, settings });
    for (const line of lines) log(line);
  } catch (error) {
    notes.push(`the review file could not be updated (${String(error?.message ?? error).split("\n")[0]})`);
  }

  try {
    const was = new Map(before.map((one) => [one.screenId, one]));
    keepPrevious({
      canvasDir,
      slug,
      inputs: replaced,
      measured: entries.map((one) => ({ id: one.screenId, status: JSON.stringify(was.get(one.screenId)?.stamp ?? null) === JSON.stringify(one.stamp ?? null) ? "identical" : "changed" })),
      was,
      waiting: review.waiting ?? {},
      comments: review.comments ?? [],
      declared: new Set(declared.screens.map((one) => one.id)),
      viewedAt: review.viewedAt ?? null,
      passed: readPassed(canvasDir, slug),
    });
  } catch (error) {
    notes.push(`the earlier pictures for hold to see before could not be kept (${String(error?.message ?? error).split("\n")[0]})`);
  }

  /* Every frame of the run that kept its previous picture goes on the run record of failed frames, with its line. */
  for (const one of screens) {
    if (written.includes(one.id) || whyOf.has(one.id)) continue;
    const line = failures.find((failure) => failure.startsWith(`${one.id}: `));
    if (line) whyOf.set(one.id, line.slice(one.id.length + 2));
  }
  let onRecord = [];
  try {
    recordRun(canvasDir, slug, { captured: written, failed: [...whyOf.keys()], why: Object.fromEntries(whyOf) });
    /* This phone's frames on the record: failed now, or kept with a picture taken on it, or with no picture and owed to it. */
    const deviceOf = new Map(afterShots.map((one) => [one.screenId, one.device ?? null]));
    onRecord = readRun(canvasDir, slug).failed.filter((one) => whyOf.has(one) || (deviceOf.has(one) ? deviceOf.get(one) === phone.name : screens.some((frame) => frame.id === one)));
  } catch (error) {
    notes.push(`the run record of failed frames could not be written (${String(error?.message ?? error).split("\n")[0]})`);
  }
  if (recovered.length > 0)
    notes.push(`after ${recovered.length} failed frame(s) (${recovered.join(", ")}) the app was brought back to a known state before the next frame, so what a failed frame left open could not fail the frames after it`);
  const retake = onRecord.length > 0 ? retakeCommand({ who, slug, device: phone.id, ids: onRecord }) : null;

  log(`\n[${who}] ${written.length} frame(s) written to ${path.relative(process.cwd(), shotsDir)}`);
  if (deepLinksOnly)
    log(
      "Claims were not verified: a deep link reads nothing back from the app. Each frame records its declared claims\n" +
        "as claimsDeclared with claimsVerified false; check them by eye against the picture.",
    );
  if (notes.length > 0) {
    log(`\n${notes.length} NOTE(S):`);
    for (const note of notes) log(`  - ${note}`);
  }
  if (failures.length > 0) {
    log(`\n${failures.length} PROBLEM(S):`);
    for (const failure of failures) log(`  - ${failure}`);
  }
  if (folding.later.length > 0) log(`\nnext: ${foldNext(folding)}`);
  if (whyOf.size > 0) log(`\nretake the ${whyOf.size} failed frame(s) on ${phone.name}: ${retakeCommand({ who, slug, device: phone.id, ids: [...whyOf.keys()] })}`);
  return done({ device: phone, deviceLayer: device, fold: folding.fold, waiting: folding.later.map((one) => one.id), failedRecord: onRecord, retake, why: Object.fromEntries(whyOf) });
}

/**
 * Before a device capture: what happens to the notes of frames that left the declaration (`planPins` in comment-integrity.mjs, the
 * web capture's own plan). `{ plan, said, refused }`: `refused` is the run's one failure, worded as the web capture words it, when
 * a frame left with notes and no successor; `said` is the plan's one line. A review file changed outside the canvas refuses too.
 */
export async function planReview({ canvasDir, slug, declared }) {
  const { commentPaths, integrityProblem, readCommentFile } = await import(pathToFileURL(coreFile("comment-file.mjs")).href);
  const { declaredFrames, planPins, planSummary, recordKept, refusalLines } = await import("./comment-integrity.mjs");
  const { handedOverNotes, mapFile, removedQuestions } = await import("./explore-map.mjs");
  const review = await readCommentFile(commentPaths(canvasDir, slug));
  const outside = integrityProblem(review, slug);
  if (outside) return { plan: null, said: null, refused: `capture-device: REFUSED. ${outside}` };
  const frames = declaredFrames(declared.screens);
  const plan = planPins({ comments: review.comments, declared: frames, successors: declared.successors ?? {}, removed: removedQuestions(canvasDir, slug), handedOver: handedOverNotes(canvasDir, slug) });
  recordKept(canvasDir, slug, plan);
  if (plan.refused.length > 0 || plan.problems.length > 0)
    return {
      plan,
      said: null,
      refused: `capture-device: REFUSED. The declaration drops frames that still carry comments: ${refusalLines(plan, { mapped: existsSync(mapFile(canvasDir, slug)) }).join("; ")}`,
    };
  return { plan: { ...plan, frames }, said: planSummary(plan), refused: null };
}

/**
 * After a device capture, the review file in one write, as the web capture's `saveComments` keeps it: the planned moves applied
 * (`applyMoves`), verdicts that are spent or whose frame is gone swept, notes on a re-photographed frame whose picture changed
 * marked stale (`markStale`), and the queue (`nextWaiting`): nothing before the reviewer's first visit, a frame with notes of its
 * own never waits as changed, a change that reaches more than SHARED_FRAMES frames waits once. The file as found is committed to the
 * history first when records move or go. Returns the lines to print.
 */
export async function saveReview({ canvasDir, slug, plan, before, after, written = [], declared, settings = {} }) {
  const { classifyFrames, nextWaiting, sayFrames, sayShared } = await import("./new-frames.mjs");
  const { applyMoves, markStale } = await import("./comment-integrity.mjs");
  const { commentPaths, commitHistory, keepPictures, readCommentFile, writeCommentFile } = await import(pathToFileURL(coreFile("comment-file.mjs")).href);
  const paths = commentPaths(canvasDir, slug);
  const file = await readCommentFile(paths);
  const moves = plan?.moves ?? [];
  const hashNow = new Map(after.map((one) => [one.screenId, one.hash]));
  const moved = applyMoves(file.comments, moves, plan?.frames ?? new Map(), (frame) => hashNow.get(frame));
  const successors = declared.successors ?? {};
  const declaredIds = new Set(declared.screens.map((one) => one.id));
  /* A verdict is spent with the option it judged: swept once consumed, or once its frame is gone. A note is never swept here. */
  const released = new Set((plan?.released ?? []).map((one) => one.id));
  const swept = [];
  const kept = moved.filter((one) => {
    const verdict = Boolean(one.kind) && one.kind !== "note";
    if (released.has(one.id) || (verdict && (one.consumedAt || !declaredIds.has(one.screenId)))) {
      swept.push(one.id);
      return false;
    }
    return true;
  });
  const byScreen = new Map(after.map((one) => [one.screenId, one]));
  const { comments, flagged } = markStale(kept, { byScreen, rephotographed: new Set(written), moved: new Set(moves.map((one) => one.id)) });
  const lineage = classifyFrames({ before, after, successors });
  const commented = new Set(comments.filter((one) => !one.kind || one.kind === "note").map((one) => one.screenId));
  const foreign = new Set(declared.screens.filter((one) => one.app && (settings.apps?.[one.app] || fromOtherApp(one))).map((one) => one.id));
  const sections = new Map(declared.screens.map((one) => [one.id, one.flowId]));
  const shared = [];
  const waiting = nextWaiting({ waiting: file.waiting, frames: lineage, before, after, declared: declaredIds, successors, commented, viewed: Boolean(file.viewedAt), shared, foreign, sections });
  const lines = [sayFrames(lineage), ...sayShared(shared)];
  const why = [
    moves.length > 0 ? `capture re-pinned ${moves.map((one) => one.id).join(", ")} to their successor frames` : null,
    swept.length > 0 ? `capture swept ${swept.join(", ")}` : null,
    flagged > 0 ? `capture marked ${flagged} stale` : null,
    waiting !== file.waiting ? "capture queued screens for review" : null,
  ].filter(Boolean);
  if (why.length === 0) return lines;
  if (moves.length > 0 || swept.length > 0) await commitHistory(paths, `as found, before the capture ${moves.length > 0 ? "re-pinned" : "swept"} it`);
  /* Only notes no Hand Off carried leave by this rule (`planPins`); the writer refuses any other. Their pictures are kept. */
  await writeCommentFile(paths, { ...file, comments, waiting }, why.join("; "), { removes: { rule: [...released] } });
  await keepPictures(paths, swept.filter((one) => released.has(one)));
  /* A swept verdict's pictures go with it: its region's picture and the pictures attached to it. */
  for (const id of swept.filter((one) => /^c\d+$/.test(one) && !released.has(one))) {
    rmSync(path.join(paths.images, `${id}.png`), { force: true });
    if (existsSync(paths.images)) for (const name of readdirSync(paths.images)) if (new RegExp(`^${id}-a\\d+\\.(?:png|jpg|webp|gif)$`).test(name)) rmSync(path.join(paths.images, name), { force: true });
  }
  if (moves.length > 0) lines.push(`${moves.length} comment(s) moved to their successor frames: ${moves.map((one) => `${one.id} (${one.from} → ${one.to})`).join(", ")}`);
  if (flagged > 0) lines.push(`${flagged} comment(s) marked stale: the screen under them was captured again`);
  if (swept.length > 0) lines.push(`${swept.length} comment(s) removed with the screen they pointed at: ${swept.join(", ")}`);
  if (waiting !== file.waiting) {
    const count = (kind) => Object.values(waiting ?? {}).filter((one) => one === kind).length;
    lines.push(`screens waiting for review: ${count("new")} new, ${count("changed")} changed`);
  }
  return lines;
}

/**
 * Seconds a device frame takes while this canvas has measured none: a plain page, and one whose steps wait or take a camera
 * picture (measured on three simulators: 10 to 12 s and 25 to 40 s).
 */
export const DEVICE_FRAME_SECONDS = { plain: 12, waiting: 30 };
const waits = (screen) => (screen.steps ?? []).some((step) => "waitFor" in step || Object.keys(step).some((key) => /capture|camera|photo/i.test(key)));

/** This canvas's measured seconds a captured frame, from its recorded rounds; null when none measured enough frames. */
export function measuredSeconds(canvasDir, slug) {
  try {
    return perFrame(readRoundTimes(canvasDir, slug), "capture")?.seconds ?? null;
  } catch {
    return null;
  }
}

/** The line that says, before the first frame, which frames --only did not name are retaken and about how long they take. */
export function retakeLine(frames, measured = null) {
  const seconds = Math.round(frames.reduce((sum, one) => sum + (measured ?? (waits(one) ? DEVICE_FRAME_SECONDS.waiting : DEVICE_FRAME_SECONDS.plain)), 0));
  const how = measured ? `${measured.toFixed(1)} s a frame, as this canvas measured` : `${DEVICE_FRAME_SECONDS.plain} s a plain frame and ${DEVICE_FRAME_SECONDS.waiting} s one that waits or takes a picture, until this canvas has measured its own`;
  return `also retaking ${frames.length} frame(s) --only did not name, because their code changed since their picture (${frames.map((one) => one.id).join(", ")}): about ${inWords(seconds)} more, at ${how}`;
}

/** The longest a frame may take before it fails by name and the run goes on: this, plus the seconds its own waitFor steps allow. */
export const FRAME_LIMIT_MS = 90_000;
const TIMED_OUT = Symbol("timed out");
const PHONE_DOWN = Symbol("phone down");

/** A count of seconds in words: "40 s", "3 min 20 s". */
const inWords = (seconds) => (seconds >= 60 ? `${Math.floor(seconds / 60)} min${seconds % 60 ? ` ${seconds % 60} s` : ""}` : `${seconds} s`);

/** The command that retakes these frames on this device, in the capture's own name. */
export const retakeCommand = ({ who, slug, device, ids }) => `${toolCommand(`${who}.mjs`)} --canvas ${slug} --device ${device} --only ${ids.join(",")}`;

/** The closing line that refuses ready while frames of this phone are on the failed record, or null. */
export const readyRefusal = (result) =>
  result.failedRecord?.length > 0
    ? `NOT READY: ${result.failedRecord.length} frame(s) on ${result.device.name} keep an old picture after a failed capture (${result.failedRecord.join(", ")}): retake them with ${result.retake}`
    : null;

/* ------------------------------------------------------------------ the command */

/** The command line, for this file and for `capture-sim.mjs`, which runs it under its own name. */
export async function main(argv = process.argv.slice(2), { who = "capture-device" } = {}) {
  const { root, canvasDir } = projectFrom({ argv: ["node", who, ...argv] });
  const argOf = (name) => {
    const at = argv.indexOf(`--${name}`);
    return at === -1 ? undefined : argv[at + 1];
  };
  const has = (name) => argv.includes(`--${name}`);

  const slug = argOf("canvas") ?? "main";
  if (!/^[a-z0-9][a-z0-9-]*$/.test(slug)) {
    console.error(`refusing --canvas "${slug}": a canvas slug is lowercase letters, digits and dashes only`);
    return 1;
  }
  const deviceKind = argOf("platform");
  if (deviceKind !== undefined && deviceKind !== "ios" && deviceKind !== "android") {
    console.error(`refusing --platform "${deviceKind}": it names the device, ios (the iOS Simulator) or android (the Android emulator)`);
    return 1;
  }
  const only = (argOf("only") ?? "").split(",").map((one) => one.trim()).filter(Boolean);
  const loaded = loadSettings(canvasDir, who);
  const platform = platformOf(root)?.platform ?? null;
  /* `--scheme` and `--device` replace the device key's link base and device for this run, as they always did for the simulator. */
  const key = deviceKindOf(loaded, deviceKind ?? platform) === "android" ? "emulator" : "simulator";
  const scheme = argOf("scheme");
  const named = argOf("device");
  const settings =
    scheme || named
      ? { ...loaded, [key]: { device: "booted", settle: 2500, ...(loaded[key] ?? {}), ...(scheme ? { linkBase: `${scheme}://` } : {}), ...(named ? { device: named } : {}) } }
      : loaded;
  const settle = argOf("settle");

  const result = await captureDevice({ root, canvasDir, slug, only, settings, platform, deviceKind, settleMs: settle === undefined ? undefined : Number(settle), who, adopt: has("adopt") });
  if (result.stopped) {
    console.error(result.failures.join("\n"));
    return 1;
  }
  /* Never ready while a frame of this phone keeps an old picture after a failed capture, from this run or an earlier one. */
  const refusal = readyRefusal(result);
  if (refusal) {
    console.log(`\n${refusal}`);
    return 1;
  }
  if (result.failures.length > 0) return 1;
  if (has("open")) {
    const shown = await result.deviceLayer.window(result.device.id);
    if (shown.ok) await result.deviceLayer.front();
    else console.log(`the phone's window could not be shown: ${shown.why}`);
  }
  return 0;
}

/* Run as a command (not imported). Compared through realpath: a temp folder can be reached through a symlink. */
const isMain = (() => {
  try {
    return Boolean(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
})();
if (isMain) process.exitCode = await main();
