#!/usr/bin/env node
/**
 * design-canvas: keep the canvas's pictures current without anyone remembering to recapture.
 *
 *   node <skill>/tool/recapture.mjs [--canvas <slug>]   recapture the out-of-date frames now (every canvas, or one)
 *   node <skill>/tool/recapture.mjs --plan              say which frames are out of date, per canvas, and why; capture nothing
 *
 * Which frames are out of date. A frame is out of date when a file its picture was made from changed since the picture was taken,
 * when its own declaration changed, or when it has no picture yet. "Made from" is the stamp `capture.mjs` writes on every shot:
 * the content hash of every file in the frame's import closure (`closure.mjs`), its pinned state's file and the global style
 * inputs. This file re-hashes the files a stamp lists and compares, so it reads exactly what the capture recorded.
 *
 * Nothing is captured unasked. Pictures change only in work somebody asked for: a round, or this command run
 * on purpose, and each says what it re-photographed. Opening a canvas refreshes nothing, and the end of a turn captures nothing.
 *
 * What a recapture runs. One `capture.mjs --canvas <slug>` per canvas that has an out-of-date frame or a picture of a frame that
 * left the declaration. The capture takes the canvas's lock, selects by the same stamps itself and leaves every other picture byte
 * for byte as it was. A set larger than `LARGE_SET` frames runs `FEW_LANES` at a time, so the machine stays usable. No dev server
 * answering at the project's `appUrl`, no settings or a declaration that cannot be read: one line says so and the frames stay out
 * of date, and the next recapture finds them again.
 *
 * The log is `design-canvas/rounds/recapture-log.txt` (scratch, gitignored with the rest of `rounds/`): what was found, and the
 * capture's own output.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { productText, sourceStamp } from "./pin-stamp.mjs";
import { nativeApp, projectFrom } from "./project-root.mjs";
import { slotlessText } from "./steps.mjs";

const SELF = fileURLToPath(import.meta.url);
const TOOLS = path.dirname(SELF);

/**
 * The hash a stamp records for one source: the same 16 hex characters `capture.mjs` writes, "missing" for a file that is gone,
 * and for a pinned state's key (`states.ts#<id>`) the hash of that one pin's slice (`pin-stamp.mjs`).
 */
export const fileStamp = sourceStamp;

/**
 * A file as a frame that asks for no option draws it, hashed (`stamp.slotless`): without its local lines (`productText` in
 * pin-stamp.mjs: every line marked `design-canvas:local` and every line of a marked `begin` ... `end` block), then without what
 * is left of a slot (`slotlessText` in steps.mjs), each line trimmed, and a `;` alone on its line joined to the line before it.
 * An exploration's slot lines are all local, and a slot renders the app's own element on every frame whose address names no
 * option, so placing a question's slot (its import, its two lines, the element one step deeper, its `;` moved to a line of its
 * own) or removing it changes no picture of such a frame. The props on a slot's opening line run on every render, so a prop that
 * throws breaks every frame of that screen; the exploration's own Today and option frames draw the same screen with the slot in
 * place, and those are retaken. A file with no local line and no `;` alone on a line hashes as it did before local lines were
 * left out, so a stamp written earlier still compares; any other file is judged once more on its next edit.
 */
export const pictureStamp = (text) =>
  createHash("sha256")
    .update(slotlessText(productText(String(text))).replace(/\n;(?=\n|$)/g, ";"))
    .digest("hex")
    .slice(0, 16);

/** A frame that draws an exploration option: its slot lines are what it is made of, so its stamp reads them. */
export const asksForOption = (screen) => /[?&]explore=/.test(screen?.url ?? "") || (screen?.url ?? "").startsWith("/design-canvas/explore/");

/** Storage as the stamp reads it: null for none, a value kept in a file as that file's mark (its contents are a source of the frame). */
function storageMark(storage, { files }) {
  const out = {};
  for (const area of ["local", "session"]) {
    const keys = Object.keys(storage?.[area] ?? {}).sort();
    if (keys.length === 0) continue;
    out[area] = Object.fromEntries(keys.map((key) => {
      const value = storage[area][key];
      return [key, value && typeof value === "object" ? { file: files === "named" ? String(value.file) : true } : String(value)];
    }));
  }
  return Object.keys(out).length > 0 ? out : null;
}

/**
 * The parts of a stamp that say what the page is opened with (`declStamp`), each appended only when present, so a frame opened
 * with none of them keeps the stamp it always had. A settings file's value read from a file is marked as a file, never by its
 * path: the settings reader makes that path absolute, which differs between checkouts.
 */
function openedWith(screen, settings) {
  const parts = [];
  if (screen.storage === null) parts.push("storage:none");
  else {
    const own = storageMark(screen.storage, { files: "named" });
    if (own) parts.push({ storage: own });
  }
  if (screen.clock) parts.push(`clock:${screen.clock}`);
  if (!settings) return parts;
  const shared = screen.storage === null ? null : storageMark(settings.storage, { files: "marked" });
  if (shared) parts.push({ settingsStorage: shared });
  if (!screen.clock && settings.clock) parts.push(`settingsClock:${settings.clock}`);
  if (["phone", "tablet"].includes(screen.device) && settings.devices?.[screen.device]?.touch === true) parts.push("touch");
  return parts;
}

/**
 * The hash a stamp records for a screen's declaration (`stamp.decl`): everything about the screen that decides what the picture
 * contains, with the canvas-wide network rules. `label`, `note` and `kind` are left out: renaming a tile does not change the page
 * under it. An empty or default value counts as absent, so a declaration in the served route's shape (which fills defaults)
 * stamps the same as one read from the file. `capture.mjs` writes it and this file compares it, so the two cannot disagree.
 *
 * What the page is opened with counts too: the screen's own `storage` (null, nothing planted, is its own picture) and `clock`, and,
 * when `settings` is given, the project's that reach this frame (`storage` unless the screen plants nothing, `clock` unless the
 * screen names its own, touch on a phone or tablet frame), so changing one of them puts exactly the frames it reaches out of date.
 * Every caller passes the same `settings` (the project's, as `loadSettings` reads them), or none.
 */
export function declStamp(screen, declaration, settings) {
  return createHash("sha256")
    .update(
      JSON.stringify([
        screen.url,
        screen.state ?? null,
        screen.expect ?? null,
        screen.expectMissing?.length ? screen.expectMissing : null,
        screen.expectSelector ?? null,
        screen.focus ?? null,
        screen.viewport ?? null,
        /* "desktop" is the core's default device. */
        screen.device && screen.device !== "desktop" ? screen.device : null,
        screen.deviceViewport ?? null,
        screen.origins?.length ? screen.origins : null,
        screen.oneViewport || null,
        /* Appended only when present, so a screen without them keeps the stamp it always had. `writes` is left out of the
           canvas-wide list: blocking saves changes no picture. */
        ...(screen.fullPage ? ["fullPage"] : []),
        /* The app it is taken from, when not the project's own: another app is another picture. */
        ...(screen.app ? [`app:${screen.app}`] : []),
        ...(screen.scopeWords?.length ? [screen.scopeWords] : []),
        ...(screen.steps?.length ? [screen.steps] : []),
        ...(screen.network?.length ? [screen.network] : []),
        ...((declaration?.network ?? []).some((rule) => !("writes" in rule)) ? [(declaration.network ?? []).filter((rule) => !("writes" in rule))] : []),
        ...openedWith(screen, settings),
      ]),
    )
    .digest("hex")
    .slice(0, 16);
}

/**
 * A frame photographed from another app (`app`, an app in settings `apps`): that app's own checkout draws it, so no file of this
 * project is part of its picture, its pinned state and global inputs included. Its stamp is its declaration alone (`stampOf` in
 * capture.mjs). Read from the frame, because a stamp written before this rule still lists the global inputs. A frame naming an
 * app the settings do not list is never photographed: every tool refuses it before a page opens (`unknownApps`).
 */
export const fromOtherApp = (screen) => Boolean(screen?.app);

/**
 * The edited files, mapped to the frames they are part of.
 *
 *   frames   the canvas's declared frames: { id, frozen?, explain? }
 *   shots    the manifest's shots: { screenId, stamp: { sources: { <repo-relative file>: <hash> } } }
 *   hashOf   (rel) => the file's hash now; `fileStamp` bound to the project root, a stub in tests
 *   declOf   (frame) => its `declStamp` now; left out, a declaration is not compared
 *   pictureOf (rel) => the file's `pictureStamp` now; left out, read from the file under `root`
 *   root     the project, for `pictureOf`
 *
 * Returns { stale: [{ id, files, why }], edited: [<file>] }. `why` is "edited" (with the files), "declaration" (its own
 * declaration changed, and no file) or "no picture". A frozen frame
 * is history and is never listed, an explanation frame has no picture to take, and a shot taken before stamps existed has nothing
 * to compare, so it is left to a full capture. A frame from another app (`fromOtherApp`) is judged by its declaration alone,
 * whatever files its stamp lists. Each file is hashed once however many frames list it.
 */
export function staleFrames({ frames, shots, hashOf, declOf, pictureOf, root }) {
  const shotOf = new Map((shots ?? []).map((shot) => [shot.screenId, shot]));
  const now = new Map();
  const hash = (rel) => {
    if (!now.has(rel)) now.set(rel, hashOf(rel));
    return now.get(rel);
  };
  const pictures = new Map();
  const picture = (rel) => {
    if (!pictures.has(rel)) {
      let value = null;
      try {
        value = pictureOf ? pictureOf(rel) : root ? pictureStamp(readFileSync(path.join(root, rel), "utf8")) : null;
      } catch {
        /* A file that is gone draws something else: the raw hash already says it changed. */
      }
      pictures.set(rel, value);
    }
    return pictures.get(rel);
  };
  /* Only local lines changed, on a frame that asks for no option: the same picture (`pictureStamp`), as capture.mjs judges it. */
  const sameDrawing = (frame, shot, rel) => {
    const was = shot.stamp?.slotless?.[rel];
    return Boolean(was) && !asksForOption(frame) && picture(rel) === was;
  };
  const edited = new Set();
  const stale = [];
  for (const frame of frames) {
    if (frame.explain || frame.frozen) continue;
    const shot = shotOf.get(frame.id);
    if (!shot) {
      stale.push({ id: frame.id, files: [], why: "no picture" });
      continue;
    }
    const sources = shot.stamp?.sources;
    if (!sources) continue;
    const files = Object.entries(fromOtherApp(frame) ? {} : sources)
      /* A `wireframe:` key names no file in this tree: skipped, as capture.mjs skips it. */
      .filter(([rel, was]) => !rel.startsWith("wireframe:") && hash(rel) !== was && !sameDrawing(frame, shot, rel))
      .map(([rel]) => rel)
      .sort();
    const declChanged = Boolean(declOf) && declOf(frame) !== shot.stamp.decl;
    if (files.length === 0 && !declChanged) continue;
    for (const rel of files) edited.add(rel);
    stale.push({ id: frame.id, files, why: files.length > 0 ? "edited" : "declaration" });
  }
  return { stale, edited: [...edited].sort() };
}

/**
 * The edited files of `staleFrames`, each with the frames it reaches, the widest first (ties by name): one shared file, such as
 * the global stylesheet every stamp lists, can put every frame of a canvas out of date, and this says which file did. `ids`
 * limits it to the frames a run takes; left out, every out-of-date frame counts.
 */
export function filesByReach(stale, ids = null) {
  const taken = ids ? new Set(ids) : null;
  const reach = new Map();
  for (const one of stale ?? []) {
    if (taken && !taken.has(one.id)) continue;
    for (const file of one.files ?? []) {
      if (!reach.has(file)) reach.set(file, []);
      reach.get(file).push(one.id);
    }
  }
  return [...reach]
    .map(([file, frames]) => ({ file, frames }))
    .sort((a, b) => b.frames.length - a.frames.length || (a.file < b.file ? -1 : a.file > b.file ? 1 : 0));
}

/** One canvas's plan from its frames, as `planCanvases` describes it. */
function planOf(canvasDir, slug, frames, declOf, hashOf) {
  let shots = [];
  try {
    shots = JSON.parse(readFileSync(path.join(canvasDir, "shots", slug, "manifest.json"), "utf8")).shots ?? [];
  } catch {
    /* Never captured: every frame has no picture, which the plan says. */
  }
  const { stale, edited } = staleFrames({ frames, shots, hashOf, declOf, root: path.dirname(canvasDir) });
  const declared = new Set(frames.map((one) => one.id));
  const removed = shots.map((shot) => shot.screenId).filter((id) => !declared.has(id));
  return { slug, stale, edited, removed };
}

/**
 * One canvas's plan: { slug, stale, edited, removed }. Each canvas is judged by its own frames: a declaration edit puts
 * out of date only the frames whose own declaration changed (`declStamp`, read from the served shape the capture reads), and
 * `removed` is the pictures of frames the declaration no longer has, which a capture prunes (and moves their comments to a
 * successor). `only` limits the plan to one canvas.
 */
async function planCanvases(canvasDir, only = null) {
  const root = path.dirname(canvasDir);
  const hashes = new Map();
  const hashOf = (rel) => {
    if (!hashes.has(rel)) hashes.set(rel, fileStamp(root, rel));
    return hashes.get(rel);
  };
  const { declarationFor, loadDeclarations, slugsOf } = await import("./declarations.mjs");
  const { project } = await import("./dump-screens.mjs");
  /* The settings every frame is opened with, read as the capture reads them, so the two stamps agree. */
  const { readSettingsSafe } = await import("./project-settings.mjs");
  const settings = readSettingsSafe(canvasDir).settings ?? undefined;
  const loaded = await loadDeclarations(canvasDir);
  return slugsOf(loaded)
    .filter((slug) => !only || slug === only)
    .map((slug) => {
      const picked = declarationFor(loaded, slug);
      if (picked.error) return { slug, error: picked.error, stale: [], edited: [], removed: [] };
      const declaration = project(picked.declaration);
      return planOf(canvasDir, slug, declaration.screens, (frame) => declStamp(frame, declaration, settings), hashOf);
    });
}

const why = (one) => (one.why === "edited" ? one.files.join(", ") : one.why === "declaration" ? "its declaration" : "no picture");
const describe = (plan) => {
  const parts = [];
  if (plan.stale.length > 0) parts.push(`${plan.stale.length} frame(s) out of date: ${plan.stale.map((one) => `${one.id} (${why(one)})`).join(", ")}`);
  if (plan.removed.length > 0) parts.push(`${plan.removed.length} picture(s) of frames the declaration no longer has: ${plan.removed.join(", ")}`);
  return `${plan.slug}: ${parts.length > 0 ? parts.join("; ") : "up to date"}`;
};
const due = (plan) => !plan.error && (plan.stale.length > 0 || plan.removed.length > 0);

/** Above this many frames a recapture runs `FEW_LANES` at a time, so the rest of the machine stays responsive. */
export const LARGE_SET = 10;
export const FEW_LANES = 2;
/** The lanes for a capture of `count` frames: undefined is the capture's own default. `CANVAS_LANES` always wins. */
export const lanesFor = (count, env = process.env) => (env.CANVAS_LANES ? undefined : count > LARGE_SET ? FEW_LANES : undefined);

/**
 * Does the app answer? Any HTTP response counts; a refused connection or a timeout does not. The wait is long because a dev
 * server compiles a route on its first request.
 */
async function answers(url) {
  try {
    await fetch(url, { signal: AbortSignal.timeout(30_000), redirect: "manual" });
    return true;
  } catch {
    return false;
  }
}

/** The settings' app address when a capture can run against it, or null with the reason said. */
async function reachableApp(canvasDir, say) {
  const { readSettingsSafe } = await import("./project-settings.mjs");
  const { settings, error } = readSettingsSafe(canvasDir);
  if (error || !settings?.appUrl) {
    say(error ? `settings.json: ${error}` : `no "appUrl" in design-canvas/settings.json, so nothing was captured`);
    return null;
  }
  if (!(await answers(settings.appUrl))) {
    say(`nothing answers at ${settings.appUrl}, so nothing was captured: start the app and run this again`);
    return null;
  }
  return settings.appUrl;
}

/** One canvas's capture. Returns the exit status. */
function captureCanvas(canvasDir, plan, say) {
  const lanes = lanesFor(plan.stale.length);
  say(`capturing ${plan.slug}: ${plan.stale.length} frame(s)${lanes ? `, ${lanes} at a time` : ""}`);
  const run = spawnSync(
    process.execPath,
    [path.join(TOOLS, "capture.mjs"), "--canvas", plan.slug, ...(lanes ? ["--lanes", String(lanes)] : []), "--project", path.dirname(canvasDir)],
    { cwd: path.dirname(canvasDir), encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
  );
  say(`${(run.stdout ?? "").trim()}\n${(run.stderr ?? "").trim()}`.trim());
  say(`capture of ${plan.slug} exited ${run.status}`);
  return run.status;
}

/**
 * Capture every canvas with work (or `only` that one). Returns { captured, failed }: the canvases a capture ran for, and whether
 * anything stopped the work.
 */
async function recaptureWhere(canvasDir, say, { only = null } = {}) {
  let plans;
  try {
    plans = await planCanvases(canvasDir, only);
  } catch (error) {
    say(`the declaration could not be read: ${String(error?.message ?? error).split("\n")[0]}`);
    return { captured: 0, failed: true };
  }
  if (only && plans.length === 0) {
    say(`"${only}" is no canvas of this project`);
    return { captured: 0, failed: true };
  }
  for (const plan of plans) say(plan.error ? `${plan.slug}: ${plan.error}` : describe(plan));
  const now = plans.filter(due);
  if (now.length === 0) return { captured: 0, failed: plans.some((plan) => plan.error) };
  if (!(await reachableApp(canvasDir, say))) return { captured: 0, failed: true };
  let failed = false;
  for (const plan of now) if (captureCanvas(canvasDir, plan, say) !== 0) failed = true;
  return { captured: now.length, failed };
}

/**
 * Refresh one canvas before it is shared (`review-build.mjs`): its out-of-date frames are captured now. Returns
 * { refreshed, left }: how many frames were out of date, and the ids still out of date afterwards (none when the refresh
 * worked), so the caller decides what may be shared.
 */
export async function refreshCanvas(canvasDir, slug, say = () => {}) {
  const ids = async () => {
    try {
      const [plan] = await planCanvases(canvasDir, slug);
      return plan && !plan.error ? plan.stale.map((one) => one.id) : [];
    } catch {
      return [];
    }
  };
  const was = await ids();
  if (was.length === 0) return { refreshed: 0, left: [] };
  await recaptureWhere(canvasDir, say, { only: slug });
  const left = await ids();
  return { refreshed: was.length - left.length, left };
}

/* ------------------------------------------------------------------ the files a recapture keeps */

const roundsDir = (canvasDir) => path.join(canvasDir, "rounds");
const lockFile = (canvasDir) => path.join(roundsDir(canvasDir), "recapture.lock");
export const logFile = (canvasDir) => path.join(roundsDir(canvasDir), "recapture-log.txt");
const logLine = (canvasDir) => (line) => {
  if (line) appendFileSync(logFile(canvasDir), `[${new Date().toISOString()}] ${line}\n`);
};

const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

/** When a process started, from `ps`, or null where that cannot be told. */
const startedAt = (pid) => {
  try {
    const at = Date.parse(execFileSync("ps", ["-o", "lstart=", "-p", String(pid)], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim());
    return Number.isFinite(at) ? at : null;
  } catch {
    return null;
  }
};

/**
 * Is a lock's holder still the process that wrote it? Its pid is alive, and that process started before the lock was written:
 * lock files outlive a crash and a reboot, after which the same pid soon belongs to some other process.
 */
export function holderRunning(holder) {
  if (!holder?.pid || !alive(holder.pid)) return false;
  const at = Date.parse(holder.at);
  const started = Number.isFinite(at) ? startedAt(holder.pid) : null;
  /* `ps` gives whole seconds. */
  return started === null || started <= at + 2000;
}

/**
 * Take a lock file. False when a live process holds it; a lock left by a process that died, or whose pid now belongs to
 * another process, is taken over. Shared with
 * `capture.mjs`, which holds one per canvas while it reads and writes that canvas's manifest.
 */
export function takeLock(file) {
  mkdirSync(path.dirname(file), { recursive: true });
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      writeFileSync(file, JSON.stringify({ pid: process.pid, at: new Date().toISOString() }), { flag: "wx" });
      return true;
    } catch {
      let holder = null;
      try {
        holder = JSON.parse(readFileSync(file, "utf8"));
      } catch {
        /* Unreadable: treated as abandoned. */
      }
      if (holderRunning(holder)) return false;
      rmSync(file, { force: true });
    }
  }
  return false;
}

/** The process holding a lock file, or null. */
export function lockHolder(file) {
  try {
    return JSON.parse(readFileSync(file, "utf8")).pid ?? null;
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ command line */

/* Run as a command only when this file is the one started (compared with symlinks resolved, so a linked checkout works). */
const started = (() => {
  try {
    return Boolean(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(SELF);
  } catch {
    return false;
  }
})();
/* No top-level await: `declarations.mjs` imports this file, and a module still in its top-level await would hold that import (and
   the command that made it) forever. */
if (started) {
  (async () => {
    const args = process.argv.slice(2);
    /* The project this run works on (`--project`, else the git top of the working directory) and its canvas folder. */
    const { root, canvasDir } = projectFrom();
    await (await import("../scripts/catch-up.mjs")).startOfRun({ who: "recapture", root });
    /* A React Native app is photographed in the iOS Simulator by hand (capture-sim.mjs): a background refresh would photograph
       its web build instead, a different picture of the product. */
    if (nativeApp(root)) process.exit(0);
    const argOf = (name) => {
      const at = args.indexOf(`--${name}`);
      return at === -1 ? undefined : args[at + 1];
    };
    if (args.includes("--plan")) {
      try {
        for (const plan of await planCanvases(canvasDir, argOf("canvas") ?? null)) console.log(plan.error ? `${plan.slug}: ${plan.error}` : describe(plan));
      } catch (error) {
        console.error(`recapture: ${String(error?.message ?? error).split("\n")[0]}`);
        process.exit(1);
      }
    } else {
      /* By hand: every out-of-date frame now. One recapture at a time. */
      if (!takeLock(lockFile(canvasDir))) {
        console.error("recapture: another recapture is capturing right now; its log is design-canvas/rounds/recapture-log.txt");
        process.exit(1);
      }
      try {
        const { captured, failed } = await recaptureWhere(canvasDir, (line) => console.log(line), { only: argOf("canvas") ?? null });
        if (captured === 0 && !failed) console.log("nothing to capture");
        if (failed) process.exitCode = 1;
      } finally {
        rmSync(lockFile(canvasDir), { force: true });
      }
    }
  })();
}
