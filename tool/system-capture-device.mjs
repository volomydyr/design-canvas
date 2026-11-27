#!/usr/bin/env node
/**
 * design-canvas — photograph the Design System of a phone or tablet app, on its simulator or emulator.
 *
 *   node <skill>/tool/system-capture.mjs [--only button,badge] [--skip-unchanged] [--batch 12] [--audit] [--check]
 *
 * system-capture.mjs sends a project here (`dispatch`, its one line) when its platform adapter photographs on a device and has a
 * Design System (`onDevice`); every other project stays in the browser. The plan is the browser's (`generated/system-plan.json`,
 * system-generate.mjs), and so is what is written: the pictures in `design-canvas/shots/_system/<set>/<block>--<row>--<column>.png`
 * and the `manifest.json` the Design System tab draws from, sets, rows, columns and cells in the same shape, sizes in points.
 *
 * How the parts are drawn alone, in order:
 *   - a driver that draws one part alone (`driver.renderPart`, Flutter's `toImage`) is asked for each cell, twice, the picture kept
 *     when both agree; a cell it does not draw (null) is a combination that does not exist
 *   - otherwise the app shows the specimen at its own address, `/design-canvas/system/<set>,<set>` (drivers/contract.mjs), a batch
 *     of sets per open. Once the tree carries the `canvas-system-ready` mark, each cell is the node tagged
 *     `canvas-cell:<set>/<variant>/<state>`; the screen is shot twice, every cell fully on it is cut out with `ROOM` points around
 *     it, and the first cell still below is scrolled to the top: one pair of shots per scroll. A cell that cannot be brought fully
 *     onto the screen is named, never cut in half
 *   - a planned variant with no Default picture after that (a part whose content its caller hands it, a cell that did not draw) is
 *     cut exactly to its box from the screen picture it was recorded on, as the browser does
 * Then each sheet is told apart as in the browser: a state drawn exactly like its variant's Default is dropped, two variants drawn
 * the same are one row with both rows' screens, and a part with no picture at all is left out (`left`). A picture of one color
 * is never kept. A resting cell carries its look read from its pixels (device-look.mjs), which Cleanup reads as lower confidence.
 *
 * What the platform leaves out (iPhone: Pressed) is said once, from the plan's notes. Exit code: 0 when the manifest was written,
 * 1 when the run could not do its job (no plan, an unknown set, a batch that never opened), 2 for a review file changed outside the
 * canvas. New and changed parts wait for review as in the browser (new-frames.mjs).
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { SETUP_EXIT } from "./browser-guards.mjs";
import { blankImage, cropImage, decodePicture, decodePng, encodePng, lookString, pictureLook, sameImage, trimImage } from "./device-look.mjs";
import { deviceFor } from "./device/index.mjs";
import { launchInputs, MARKS, specimenOf } from "./drivers/contract.mjs";
import { openDriver } from "./drivers/index.mjs";
import { classifyFrames, nextWaiting, sayShared, systemFrames } from "./new-frames.mjs";
import { steadyCells } from "./previous-pictures.mjs";
import { coreFile, projectFrom } from "./project-root.mjs";
import { loadSettings } from "./project-settings.mjs";
import { planFile, recordSystemCheck, stateLabel, systemBuiltAt } from "./system-generate.mjs";
import { systemSetOf } from "../core/system-id.mjs";

/** Room around a part in its picture, in points, so a focus ring or a shadow drawn outside its box is kept. */
export const ROOM = 6;
/** Sets per open of the specimen. */
export const BATCH = 12;
/** Why a cell has no picture when the part drew nothing alone. */
const NOTHING = "the part draws nothing alone";
/** How long the specimen may take to say it is ready: this many looks at the tree, `READY_MS` apart. */
const READY_TRIES = 120;
const READY_MS = 250;
/** The gap between two shots of one screen, and the most shots taken of it before a moving cell is kept as its last. */
const SHOT_GAP_MS = 80;
const MOST_SHOTS = 4;
/** The beat after a scroll before the tree is read again. */
const SCROLL_MS = 250;
/** The Design System canvas's slug (`DESIGN_SYSTEM_SLUG` in core/types.ts, held equal by a test of system-capture.mjs). */
const DESIGN_SYSTEM_SLUG = "design-system";
const NO_TREE = "the app's driver reads no tree, so the specimen's cells cannot be found: the Design System needs a driver that reads the screen, or one that draws a part alone";

/**
 * The device a phone or tablet app's Design System is drawn on, and so the device its tab opens on (`device` in the manifest):
 * "tablet" when the settings name only a tablet, else "phone". A web app's manifest has no `device`: it stays on the desktop.
 */
export function systemDevice(settings = {}) {
  const devices = settings?.devices ?? {};
  if (devices.tablet && !devices.phone) return "tablet";
  if (devices.tablet?.only) return "tablet";
  return "phone";
}

/** Whether a project's Design System is photographed on its phone or tablet: a native platform with an adapter file that has one. */
export function onDevice(adapter) {
  return Boolean(adapter && adapter.platform !== "web" && adapter.file && adapter.capabilities?.capture === "device" && adapter.capabilities?.system);
}

/**
 * The line system-capture.mjs runs before it opens a browser: the project's adapter (or the one given), and, for a project
 * `onDevice`, the whole capture here, its exit code set on the process. Returns whether it ran here.
 */
export async function dispatch({ root, canvasDir, settings = {}, adapter, ...options }) {
  const found = adapter === undefined ? await (await import("./platforms/index.mjs")).adapterFor(root, { settings }) : adapter;
  if (!onDevice(found)) return false;
  const { code } = await captureSystemOnDevice({ root, canvasDir, settings, adapter: found, ...options });
  process.exitCode = code;
  return true;
}

const argOf = (argv, name) => {
  const at = argv.indexOf(`--${name}`);
  if (at > -1) return argv[at + 1];
  const eq = argv.find((one) => one.startsWith(`--${name}=`));
  return eq ? eq.slice(name.length + 3) : undefined;
};
const readJson = (file) => {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
};
/** A hash of the files given, by their paths under the root. */
const hashOf = (root, files) => {
  const hash = createHash("sha256");
  for (const file of files) {
    try {
      hash.update(file).update(fs.readFileSync(path.join(root, file)));
    } catch {
      hash.update(`${file}:missing`);
    }
  }
  return hash.digest("hex").slice(0, 16);
};
const pictureName = (key) => `${key.replace(/\//g, "--")}.png`;
const shortHash = (bytes) => createHash("sha1").update(bytes).digest("hex").slice(0, 12);
const firstLine = (error) => String(error?.message ?? error).split("\n")[0];

/** The Design System canvas's review file, and why nothing may act on it when it was changed outside the canvas. */
async function reviewFile(canvasDir, err) {
  const { commentPaths, integrityProblem, readCommentFile, writeCommentFile } = await import(pathToFileURL(coreFile("comment-file.mjs")).href);
  const paths = commentPaths(canvasDir, DESIGN_SYSTEM_SLUG);
  const file = await readCommentFile(paths).catch((error) => {
    err(`  the Design System's review file could not be read (${firstLine(error)}), so every set on the tab is kept this run`);
    return null;
  });
  return { file, changedOutside: integrityProblem(file, DESIGN_SYSTEM_SLUG), write: (next, why) => writeCommentFile(paths, next, why) };
}
/** A note keeps its card until it is approved (system-capture.mjs `holdsFrom`); with no review file to trust, every set is held. */
const holdsFrom = (file) => {
  if (!file) return () => true;
  const noted = new Set(file.comments.filter((one) => !one.kind || one.kind === "note").map((one) => systemSetOf(one.screenId)).filter(Boolean));
  return (id) => noted.has(id);
};

/**
 * The capture itself (see the header). `driver` and `device` are opened from the adapter and settings when not given (a test
 * passes fakes); `review: false` leaves the review file alone. Returns `{ code, manifest }`.
 */
export async function captureSystemOnDevice({ root, canvasDir, settings = {}, adapter, driver = null, device = null, argv = process.argv.slice(2), review = true, log = console.log, err = console.error, appQuietMs = APP_QUIET_MS }) {
  const out = path.join(canvasDir, "shots", "_system");
  const only = (argOf(argv, "only") ?? "").split(",").map((one) => one.trim()).filter(Boolean);
  const changedOnly = argv.includes("--skip-unchanged");
  const batchSize = Math.max(1, Number(argOf(argv, "batch")) || BATCH);
  /* One run at a time on the phone and its pictures: a run while the background rest of an earlier one (ios/later.mjs) is still
     going waits for it, since both write the same manifest. The background run's own steps are that run. */
  if (adapter?.platform === "ios" && !process.env.DESIGN_CANVAS_LATER) {
    const { laterRunning } = await import("./ios/later.mjs");
    if (laterRunning(canvasDir)) {
      log("design system: waiting for the background run of an earlier Design System to end (design-canvas/rounds/system-later.log)");
      for (const until = Date.now() + LATER_WAIT_MS; laterRunning(canvasDir) && Date.now() < until; ) await new Promise((resolve) => setTimeout(resolve, 2000));
      if (laterRunning(canvasDir)) {
        err("system-capture: the background run of an earlier Design System is still going: run this again once it ends (design-canvas/rounds/system-later.json)");
        return { code: 1 };
      }
    }
  }
  const plan = readJson(planFile(canvasDir));
  if (!plan) {
    err("system-capture: there is no Design System plan (design-canvas/generated/system-plan.json): run system-generate.mjs first");
    return { code: 1 };
  }
  const sets = plan.sets ?? [];
  const under = (file) => path.relative(root, file).split(path.sep).join("/");
  const systemFiles = [under(planFile(canvasDir)), ...(plan.registry ? [under(path.join(canvasDir, plan.registry))] : [])];
  /* What a set is made of (its part's file and the files that draw it alone), and the part's own code. */
  /* A set read from the code (iPhone) carries its own stamp: what its part, its sample and the files it draws are now, so a
     change to one part photographs that part again and no other. */
  const stampOf = (set) => set.stamp ?? hashOf(root, [set.source, ...systemFiles]);
  const codeOf = (source) => hashOf(root, [source]);
  const startedAt = Date.now();

  const start = review ? await reviewFile(canvasDir, err) : null;
  if (start?.changedOutside) {
    err(`system-capture: REFUSED. ${start.changedOutside}`);
    return { code: SETUP_EXIT };
  }
  let holds = start ? holdsFrom(start.file) : () => false;
  const previous = readJson(path.join(out, "manifest.json")) ?? { sets: [] };
  const earlier = (id) => (previous.sets ?? []).find((one) => one.id === id) ?? null;
  const unknown = only.filter((id) => !sets.some((set) => set.id === id));
  if (unknown.length > 0) {
    err(`No set called ${unknown.join(", ")}. Planned: ${sets.map((set) => set.id).join(", ")}`);
    return { code: 1 };
  }
  if (changedOnly && only.length === 0 && sets.length > 0) {
    const same = sets.every((set) => {
      const was = earlier(set.id) ?? previous.left?.[set.id];
      return was?.stamp && was.stamp === stampOf(set) && (!was.held || holds(set.id));
    });
    /* A part the plan no longer holds is taken off the tab: that is a change too. */
    const removed = (previous.sets ?? []).some((one) => !one.held && !sets.some((set) => set.id === one.id));
    if (same && !removed) {
      log("design system: no part changed since its pictures");
      return { code: 0 };
    }
  }

  /* What this run shoots, and what it carries over: a set not named, or unchanged since its pictures, keeps them. */
  const results = new Map();
  const left = {};
  const toShoot = [];
  for (const set of sets) {
    const was = earlier(set.id);
    const wasLeft = previous.left?.[set.id];
    const unchanged = changedOnly && !argv.includes("--pressed-only") && (was ?? wasLeft)?.stamp === stampOf(set) && (!was?.held || holds(set.id));
    if ((only.length > 0 && !only.includes(set.id)) || unchanged) {
      if (was) results.set(set.id, { ...was, name: set.name, group: set.group, source: set.source });
      else if (wasLeft) left[set.id] = wasLeft;
      continue;
    }
    toShoot.push(set);
  }
  /* `--pressed-only`: only the Pressed cells, added to the pictures each part already has (the rest of a Design System run
     first, Pressed after it, in the background). */
  const pressedOnly = argv.includes("--pressed-only");
  /* Only a set whose Pressed cells were not taken since its pictures (`pressed` on its manifest entry says they were). */
  if (pressedOnly)
    for (let at = toShoot.length - 1; at >= 0; at -= 1) {
      const set = toShoot[at];
      const was = earlier(set.id);
      if (set.columns.includes("pressed") && was && !was.pressed) continue;
      toShoot.splice(at, 1);
      if (was) results.set(set.id, was);
      else if (previous.left?.[set.id]) left[set.id] = previous.left[set.id];
    }
  if (changedOnly) log("design system: only the sets whose code changed since their pictures (--skip-unchanged)");
  for (const note of new Set(toShoot.map((set) => set.note).filter(Boolean))) log(`  ${note}`);

  /* Each set's pictures (file to bytes) and cells, held until the end and written once. */
  const staged = new Map(toShoot.map((set) => [set.id, new Map()]));
  const shot = new Map(toShoot.map((set) => [set.id, { cells: {}, failed: [] }]));
  if (pressedOnly)
    for (const set of toShoot) {
      const cells = earlier(set.id)?.blocks?.[0]?.cells ?? {};
      for (const [key, cell] of Object.entries(cells)) {
        if (key.endsWith("/pressed")) continue;
        const file = path.join(out, set.id, pictureName(key));
        if (!fs.existsSync(file)) continue;
        staged.get(set.id).set(pictureName(key), fs.readFileSync(file));
        shot.get(set.id).cells[key] = cell;
      }
    }
  let code = 0;
  const lost = (set, why) => {
    const was = earlier(set.id);
    if (was) results.set(set.id, was);
    staged.delete(set.id);
    shot.delete(set.id);
    err(`  ${set.id}: not photographed (${why})${was ? ", its earlier pictures kept" : ""}: run this again with --only ${set.id}`);
    code = 1;
  };
  const keepCell = (set, key, image, scale, { look = null, from = null, bytes: given = null } = {}) => {
    const state = shot.get(set.id);
    if (!state) return;
    if (blankImage(image)) {
      state.failed.push({ key, why: NOTHING });
      return;
    }
    /* A PNG the app wrote is kept as its bytes: encoding it again costs the run more than drawing it did. */
    const bytes = given ?? encodePng(image);
    staged.get(set.id).set(pictureName(key), bytes);
    state.cells[key] = { w: Math.round(image.w / scale), h: Math.round(image.h / scale), hash: shortHash(bytes), ...(look ? { look } : {}), ...(from ? { from } : {}) };
  };
  /* The cells the app draws: each replayed variant in each column of its set. */
  const drawnCells = (set) => set.variants.filter((one) => one.replay).flatMap((variant) => set.columns.map((column) => ({ set, variant, column, key: `variants/${variant.id}/${column}` })));
  const drawing = toShoot.filter((set) => drawnCells(set).length > 0);
  /* Pixels per point of the device's pictures, and the sets whose cells are all taken: a failure later costs only the others. */
  let scale = null;
  const finished = new Set();

  if (drawing.length > 0) {
    const ctx = { platform: adapter.platform, root, settings };
    device ??= deviceFor(settings, adapter.platform);
    /* An iPhone app draws its cells itself (`byAppDrawing`), launched straight through the simulator: the UI test runner is
       started only for what needs presses (Pressed) or the screens (`--screens`). */
    const appDraws = adapter.platform === "ios" && !argv.includes("--screens") && (driver === null || typeof driver.drawingApp === "function" || typeof driver.dataDir === "function");
    let driverReady = false;
    const readyDriver = async () => {
      if (driverReady) return driver;
      driver ??= typeof adapter.openDriver === "function" ? await adapter.openDriver({ ...ctx, device }) : await openDriver({ ...ctx, device });
      const preparing = Date.now();
      await driver.prepare();
      driverReady = true;
      log(`  the app's driver ready in ${Math.round((Date.now() - preparing) / 1000)} s`);
      return driver;
    };
    const work = fs.mkdtempSync(path.join(tmpdir(), "canvas-system-device-"));
    try {
      if (!appDraws) await readyDriver();
      const scaled = await device.scale?.();
      scale = scaled?.ok ? scaled.scale : null;
      if (!appDraws && typeof driver.renderPart === "function") await byRenderPart({ driver, sets: drawing, deviceScale: scale ?? 1, drawnCells, keepCell, shot, log, finished });
      else if (appDraws) {
        /* The app draws every cell to a picture itself (`byAppDrawing`); only Pressed cells are photographed on the screen, a press
           held on each. */
        const drawingAt = Date.now();
        if (!pressedOnly) {
          const app = appOnDevice({ device, driver, settings, scale: scale ?? 3 });
          await byAppDrawing({ app, sets: drawing, keepCell, shot, log, finished, lost, batchSize: Math.max(batchSize, APP_BATCH), quietMs: appQuietMs, staged });
          log(`  drawn by the app in ${Math.round((Date.now() - drawingAt) / 1000)} s`);
        }
        const heldAt = Date.now();
        const held = argv.includes("--no-pressed") ? [] : drawing.filter((set) => set.columns.includes("pressed") && shot.has(set.id));
        if (held.length > 0) {
          if (!scale) throw new Error(`the ${adapter.platform} device did not say its scale (${scaled?.why ?? "no answer"}), so no Pressed cell can be cut from its screen`);
          const pressedCells = (set) => drawnCells(set).filter((one) => one.column === "pressed");
          let turn = 0;
          const screenshot = async () => {
            const file = path.join(work, `held-${(turn += 1)}.png`);
            const taken = await device.screenshot(file);
            if (!taken?.ok) throw new Error(`the screenshot failed: ${taken?.why ?? "no answer"}`);
            return decodePng(fs.readFileSync(file));
          };
          await readyDriver();
          for (let at = 0; at < held.length; at += batchSize) {
            const batch = held.slice(at, at + batchSize);
            const why = await openSpecimen(driver, `/design-canvas/system/${batch.map((set) => set.id).join(",")}?column=pressed`);
            if (why) {
              for (const set of batch) for (const cell of pressedCells(set)) shot.get(set.id)?.failed.push({ key: cell.key, why });
              continue;
            }
            await shootPressed({ driver, batch, scale, screenshot, pressedCells, keepCell, shot });
          }
          log(`  ${held.reduce((n, set) => n + pressedCells(set).length, 0)} Pressed cell(s) held and photographed in ${Math.round((Date.now() - heldAt) / 1000)} s`);
        }
      } else {
        if (!scale) throw new Error(`the ${adapter.platform} device did not say its scale (${scaled?.why ?? "no answer"}), so no cell can be cut from its screen`);
        let turn = 0;
        const screenshot = async () => {
          const file = path.join(work, `shot-${(turn += 1)}.png`);
          const taken = await device.screenshot(file);
          if (!taken?.ok) throw new Error(`the screenshot failed: ${taken?.why ?? "no answer"}`);
          return decodePng(fs.readFileSync(file));
        };
        const runBatch = async (batch) => {
          const why = await openSpecimen(driver, `/design-canvas/system/${batch.map((set) => set.id).join(",")}`);
          if (why && batch.length > 1) {
            const half = Math.ceil(batch.length / 2);
            await runBatch(batch.slice(0, half));
            await runBatch(batch.slice(half));
            return;
          }
          if (why) return lost(batch[0], why);
          await shootSpecimen({ driver, batch, scale, screenshot, drawnCells, keepCell, shot, log });
          for (const set of batch) finished.add(set.id);
        };
        for (let at = 0; at < drawing.length; at += batchSize) await runBatch(drawing.slice(at, at + batchSize));
      }
    } catch (error) {
      for (const set of drawing) if (shot.has(set.id) && !finished.has(set.id)) lost(set, firstLine(error));
    } finally {
      fs.rmSync(work, { recursive: true, force: true });
      if (driverReady || !appDraws) await driver?.close?.();
    }
  }
  /* A screen picture whose canvas does not give its width is read at the device's scale. */
  await cutFromScreens({ canvasDir, sets: toShoot, shot, keepCell, fallbackScale: scale ?? 1 });

  for (const set of toShoot) {
    const state = shot.get(set.id);
    if (!state) continue;
    const result = finishSet(set, state, { stamp: stampOf(set), code: codeOf(set.source), dropFile: (key) => staged.get(set.id)?.delete(pictureName(key)) });
    /* Its Pressed cells were taken (a Pressed drawn like its Default is dropped, so the cells alone cannot say). */
    if (result && pressedOnly) result.pressed = true;
    if (!result) {
      left[set.id] = { source: set.source, stamp: stampOf(set), w: 0, h: 0 };
      staged.delete(set.id);
      const alone = [...new Set(set.variants.map((one) => one.alone).filter(Boolean))];
      if (plainFill(set, state)) {
        log(`  ${set.id}: left out: drawn alone it is one plain color, a background under other parts, so it has no picture of its own (${set.source})`);
        continue;
      }
      const drawn = alone.length > 0 ? `the app does not draw it alone (${alone.join("; ")})` : "it drew nothing alone";
      const cut = set.variants.some((one) => one.from) ? "its cut from its screen came out empty" : "no screen picture records where it sits";
      log(`  ${set.id}: left out: ${drawn}, and ${cut} (${set.source})`);
      continue;
    }
    for (const one of state.failed) err(`  ${set.id} ${one.key}: ${one.why}`);
    results.set(set.id, result);
    log(`  ${set.id}: ${Object.keys(result.blocks[0].cells).length} picture(s)`);
  }

  /* Read again at the end: a note added or approved during the run counts. */
  const end = review ? await reviewFile(canvasDir, err) : null;
  holds = end ? (end.changedOutside ? () => true : holdsFrom(end.file)) : () => false;
  const written = sets.map((set) => results.get(set.id)).filter(Boolean);
  for (const set of previous.sets ?? []) {
    if (written.some((one) => one.id === set.id) || !holds(set.id)) continue;
    written.push({ ...set, held: true });
    delete left[set.id];
    log(`  ${set.id}: kept on the tab with its last pictures while a note on it waits for approval`);
  }
  /* A cell that differs from its picture on disk only by rendering noise keeps that picture and its hash (`steadyCells`). */
  try {
    const steadied = steadyCells({ dir: out, sets: written, staged, fileOf: pictureName, hashOf: shortHash });
    if (steadied.length > 0) log(`design system: ${steadied.length} picture(s) differ from their last only by rendering noise, kept as they were`);
  } catch (error) {
    log(`design system: pictures could not be checked for rendering noise (${String(error?.message ?? error).split("\n")[0]})`);
  }
  for (const [id, files] of staged) {
    const dir = path.join(out, id);
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(dir, { recursive: true });
    for (const [file, bytes] of files) fs.writeFileSync(path.join(dir, file), bytes);
  }
  fs.mkdirSync(out, { recursive: true });
  for (const entry of fs.readdirSync(out, { withFileTypes: true }))
    if (entry.isDirectory() && !written.some((one) => one.id === entry.name)) fs.rmSync(path.join(out, entry.name), { recursive: true, force: true });
  /* The device the parts were drawn on, which the Design System tab opens on: a phone app's on the phone, never the desktop. */
  const manifest = { builtAt: new Date().toISOString(), device: systemDevice(settings), sets: written, ...(Object.keys(left).length > 0 ? { left } : {}) };
  fs.writeFileSync(path.join(out, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  /* This project's speed, per cell photographed, for the next estimate (ios/catalog.mjs `iosEstimate`). */
  const taken = [...shot.values()].reduce((n, one) => n + Object.keys(one.cells).length, 0);
  if (taken > 0) {
    fs.mkdirSync(path.join(canvasDir, "rounds"), { recursive: true });
    fs.writeFileSync(path.join(canvasDir, "rounds", "system-cells-timing.json"), `${JSON.stringify({ cells: taken, sets: toShoot.length, ms: Date.now() - startedAt, at: new Date().toISOString() }, null, 2)}\n`);
  }
  log(`design system: ${toShoot.length} set(s) photographed (${taken} cell(s)), ${sets.length - toShoot.length} kept as they were, in ${Math.round((Date.now() - startedAt) / 1000)} s`);
  log(`design system: ${written.length} set(s) in design-canvas/shots/_system/manifest.json${Object.keys(left).length > 0 ? `, ${Object.keys(left).length} left out as drawing nothing alone: ${Object.keys(left).join(", ")}` : ""}`);

  if (end?.changedOutside) {
    err(`system-capture: REFUSED to queue parts for review. ${end.changedOutside}`);
    code = SETUP_EXIT;
  } else if (end?.file) {
    const before = systemFrames(previous.sets ?? []);
    const after = systemFrames(written);
    const shared = [];
    const waiting = nextWaiting({
      waiting: end.file.waiting,
      frames: classifyFrames({ before, after }),
      before,
      after,
      declared: new Set(after.map((one) => one.screenId)),
      commented: new Set(end.file.comments.filter((one) => !one.kind || one.kind === "note").map((one) => one.screenId)),
      viewed: Boolean(end.file.viewedAt),
      shared,
    });
    for (const line of sayShared(shared, "parts")) log(line);
    if (waiting !== end.file.waiting) {
      await end.write({ ...end.file, waiting }, "capture queued parts for review");
      const count = (kind) => Object.values(waiting ?? {}).filter((one) => one === kind).length;
      log(`parts waiting for review: ${count("new")} new, ${count("changed")} changed`);
    }
  }
  const toolDir = path.dirname(fileURLToPath(import.meta.url));
  if (argv.includes("--audit")) spawnSync(process.execPath, [path.join(toolDir, "components.mjs"), "--project", root, "audit"], { stdio: "inherit" });
  if (argv.includes("--check")) {
    const run = spawnSync(process.execPath, [path.join(toolDir, "check-canvas.mjs"), "--canvas", DESIGN_SYSTEM_SLUG, "--project", root], { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
    log(run.stdout ?? "");
    err(run.stderr ?? "");
    const verdict = recordSystemCheck(canvasDir, { status: run.status ?? 1, output: `${run.stderr ?? ""}\n${run.stdout ?? ""}`, builtAt: systemBuiltAt(canvasDir) });
    log(`design system check: ${verdict.ok ? "passed" : `${verdict.failures.length} failure(s)`}, kept in design-canvas/rounds/system-check.json`);
  }
  return { code, manifest };
}

/** The specimen opened at its address and read until it says it is ready; null when it is, else why not. */
async function openSpecimen(driver, address) {
  const opened = await driver.open({ address, fresh: true });
  if (!opened?.ok) return `${address} did not open: ${opened?.why ?? "no answer"}`;
  for (let attempt = 0; attempt < READY_TRIES; attempt += 1) {
    const tree = await driver.tree();
    if (tree === null) throw new Error(NO_TREE);
    if ((tree.nodes ?? []).some((node) => node.tag === MARKS.systemReady)) return null;
    await driver.idle({ ms: READY_MS });
  }
  return `the specimen at ${address} never said it was ready (no ${MARKS.systemReady} mark)`;
}

/**
 * The cells of an open specimen: the screen shot twice, every cell fully on it cut out, then the first cell still off it scrolled
 * to the top, until every cell is cut or named. A cell planned but absent from the tree is a combination that does not exist.
 */
async function shootSpecimen({ driver, batch, scale, screenshot, drawnCells, keepCell, shot, log }) {
  const wanted = new Map(batch.flatMap((set) => drawnCells(set).map((cell) => [MARKS.cell(set.id, cell.variant.id, cell.column), cell])));
  const done = new Set();
  const failCell = (cell, why) => shot.get(cell.set.id)?.failed.push({ key: cell.key, why });
  const px = (box, room = 0) => ({ x: (box.x - room) * scale, y: (box.y - room) * scale, w: (box.w + room * 2) * scale, h: (box.h + room * 2) * scale });
  let tree = await driver.tree();
  if (tree === null) throw new Error(NO_TREE);
  for (let turn = 0; turn <= wanted.size + 1; turn += 1) {
    const pending = (tree.nodes ?? []).filter((node) => wanted.has(node.tag) && !done.has(node.tag));
    if (pending.length === 0) break;
    const shots = [await screenshot()];
    const screen = { w: shots[0].w / scale, h: shots[0].h / scale };
    const fits = (box) => box.w > 0 && box.h > 0 && box.x >= 0 && box.y >= 0 && box.x + box.w <= screen.w + 0.5 && box.y + box.h <= screen.h + 0.5;
    const showing = pending.filter((node) => fits(node.box));
    if (showing.length > 0) {
      await driver.idle({ ms: SHOT_GAP_MS });
      shots.push(await screenshot());
      const cut = (image, node) => cropImage(image, px(node.box, ROOM));
      let moving = showing.filter((node) => !sameImage(cut(shots[0], node), cut(shots[1], node)));
      while (moving.length > 0 && shots.length < MOST_SHOTS) {
        await driver.idle({ ms: SHOT_GAP_MS });
        shots.push(await screenshot());
        moving = moving.filter((node) => !sameImage(cut(shots.at(-2), node), cut(shots.at(-1), node)));
      }
      const last = shots.at(-1);
      for (const node of showing.filter((one) => wanted.get(one.tag).column !== "pressed")) {
        const cell = wanted.get(node.tag);
        done.add(node.tag);
        if (moving.includes(node)) log(`  ${cell.set.id} ${cell.key}: never the same picture twice, still moving; its last shot is kept`);
        const picture = cut(last, node);
        if (!picture) {
          failCell(cell, NOTHING);
          continue;
        }
        const look = cell.column === "default" ? lookString(pictureLook(cropImage(last, px(node.box)) ?? picture, { scale })) : null;
        keepCell(cell.set, cell.key, picture, scale, { look });
      }
      /* A Pressed cell is photographed while a press is held on it (`holdShot`), after the others on this screen. */
      for (const node of showing.filter((one) => wanted.get(one.tag).column === "pressed")) {
        const cell = wanted.get(node.tag);
        done.add(node.tag);
        const held = typeof driver.hold === "function" ? await holdShot({ driver, node, screenshot }) : null;
        const picture = held ? cut(held, node) : null;
        if (!picture) failCell(cell, typeof driver.hold === "function" ? "the press could not be held on it" : "the app's driver cannot hold a press");
        else keepCell(cell.set, cell.key, picture, scale);
      }
    }
    const below = (tree.nodes ?? []).filter((node) => wanted.has(node.tag) && !done.has(node.tag)).sort((a, b) => a.box.y - b.box.y || a.box.x - b.box.x);
    if (below.length === 0) break;
    const target = below[0];
    await driver.act({ node: target, action: "scroll" });
    await driver.idle({ ms: SCROLL_MS });
    tree = await driver.tree();
    if (tree === null) throw new Error(NO_TREE);
    const moved = (tree.nodes ?? []).find((node) => node.tag === target.tag);
    if (!moved || !fits(moved.box)) {
      done.add(target.tag);
      failCell(wanted.get(target.tag), moved && moved.box.h > screen.h ? "the part is taller than the screen" : "the cell could not be brought onto the screen");
    }
  }
}

/** Whether a set the app drew alone came out one plain color in every cell it drew: a background, not a look. */
function plainFill(set, state) {
  const drawn = set.variants.filter((one) => one.replay).flatMap((variant) => set.columns.map((column) => `variants/${variant.id}/${column}`));
  return drawn.length > 0 && drawn.every((key) => !state.cells[key] && state.failed.some((one) => one.key === key && one.why === NOTHING));
}

/** How long a run waits for an earlier run's background rest to end. */
export const LATER_WAIT_MS = 15 * 60_000;

/** Sets per launch when the app draws its cells itself: one launch is most of a small batch's time. */
export const APP_BATCH = 150;
/** How long the app may go without finishing a cell before its batch counts as stopped (a part that never settles, a crash). */
export const APP_QUIET_MS = 20_000;

/**
 * Every cell but Pressed drawn to a PNG by the app itself (`DesignCanvasCellRenderer` in the runtime): the app launched on the
 * specimen with `?render=<token>` (`app.launch`, straight through the simulator: no UI test runner is needed), the pictures read
 * from its data container. The app writes each finished cell as it goes and names the cell it is drawing; a part that stops the
 * app (or never settles for `quietMs`) is lost alone with why, the sets before it keep their pictures, and the app is launched
 * again for the sets after it.
 */
async function byAppDrawing({ app, sets, keepCell, shot, log, finished, lost, batchSize, quietMs = APP_QUIET_MS, staged = null }) {
  const data = await app.dataDir();
  if (!data) throw new Error("the app's data container on the simulator was not found, so the pictures it draws cannot be read");
  const root = path.join(data, "tmp", "design-canvas-cells");
  const take = (set, entry, dir, scale, room) => {
    const [, variant, column] = String(entry.id).split("/");
    const key = `variants/${variant}/${column}`;
    if (!entry.file) return shot.get(set.id)?.failed.push({ key, why: NOTHING });
    const bytes = fs.readFileSync(path.join(dir, entry.file));
    /* The small copy (one pixel a point) says whether it drew anything and its look; the picture itself is kept as written. */
    const small = entry.small && fs.existsSync(path.join(dir, entry.small)) ? decodePng(fs.readFileSync(path.join(dir, entry.small))) : null;
    const image = small ?? decodePng(bytes);
    const at = small ? 1 : scale;
    if (entry.stable === false) log(`  ${set.id} ${key}: never the same picture twice, still moving; its last drawing is kept`);
    const inner = Math.round(room * at);
    const part = cropImage(image, { x: inner, y: inner, w: image.w - inner * 2, h: image.h - inner * 2 }) ?? image;
    const look = column === "default" && set.kind !== "tokens" ? lookString(pictureLook(part, { scale: at })) : null;
    keepCell(set, key, image, at, { look, bytes });
  };
  const runBatch = async (batch) => {
    const token = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
    const dir = path.join(root, token);
    const startedAt = Date.now();
    const opened = await app.launch(`/design-canvas/system/${batch.map((set) => set.id).join(",")}?render=${token}`);
    const launchedIn = Date.now() - startedAt;
    let firstAt = null;
    let index = null;
    let why = opened?.ok ? null : `it did not open: ${opened?.why ?? "no answer"}`;
    let seen = -1;
    let quietSince = Date.now();
    while (!why) {
      index = readJsonFile(path.join(dir, "index.json"));
      if (index) break;
      if (opened.pid && !app.alive(opened.pid)) {
        why = "the app stopped while drawing it";
        break;
      }
      const done = Number(readTextFile(path.join(dir, "progress.txt")) ?? 0);
      if (firstAt === null && existsDir(dir)) firstAt = Date.now() - startedAt;
      if (done !== seen) {
        seen = done;
        quietSince = Date.now();
      } else if (Date.now() - quietSince > quietMs) why = "it never finished drawing";
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    const room = index?.room ?? ROOM;
    const scale = index?.scale > 0 ? index.scale : app.scale;
    const lines = index?.cells ?? (readTextFile(path.join(dir, "cells.jsonl")) ?? "").split("\n").filter(Boolean).map((line) => JSON.parse(line));
    /* A stop: the set it was drawing is lost, the sets before it are whole, the sets after it are drawn again. */
    const doing = why ? (readTextFile(path.join(dir, "doing.txt")) ?? "").split("/")[0] : null;
    const stoppedAt = why ? Math.max(0, batch.findIndex((set) => set.id === doing)) : batch.length;
    /* After a stop only the sets before the last one written are whole: the app writes a page of cells at a time, so the sets of
       the page it was putting together when it stopped have no cells yet, and are drawn again with the sets after it. */
    const lastWritten = why ? batch.findIndex((set) => set.id === String(lines.at(-1)?.id ?? "").split("/")[0]) : batch.length;
    const whole = batch.slice(0, why ? Math.max(0, Math.min(stoppedAt, lastWritten)) : stoppedAt);
    for (const entry of lines) {
      const set = whole.find((one) => one.id === String(entry.id).split("/")[0]);
      if (set && shot.has(set.id)) take(set, entry, dir, scale, room);
    }
    for (const set of whole) finished.add(set.id);
    if (index) log(`  ${batch.length} set(s), ${lines.length} cell(s) drawn by the app in ${Math.round((index.ms ?? 0) / 1000)} s, ${Math.round((Date.now() - startedAt) / 1000)} s from its launch (launched in ${Math.round(launchedIn / 1000)} s, drawing from ${Math.round((firstAt ?? 0) / 1000)} s)`);
    fs.rmSync(dir, { recursive: true, force: true });
    if (!why) return;
    /* Drawn alone, a part that stops the app is the one: it is lost with why. */
    if (batch.length === 1) return lost(batch[0], `the app does not draw it alone: ${why}${doing ? "" : " before its first cell"}`);
    /* Among others, the app may stop while it lays out a page, after it named the next cell: the cell it named and the page it
       was putting together are each drawn again on their own launch, so only the part that stops it alone is lost. */
    for (const one of batch.slice(whole.length, stoppedAt + 1)) await runBatch([one]);
    const after = batch.slice(stoppedAt + 1);
    if (after.length > 0) await runBatch(after);
  };
  for (let at = 0; at < sets.length; at += batchSize) await runBatch(sets.slice(at, at + batchSize));
  /* A part whose every cell came out empty among hundreds may only have been drawn before the app had laid it out: drawn once
     more on its own launch, and kept empty only when it is empty again. */
  const empty = sets.filter((set) => {
    const state = shot.get(set.id);
    return state && finished.has(set.id) && Object.keys(state.cells).length === 0 && state.failed.some((one) => one.why === NOTHING);
  });
  if (empty.length === 0) return;
  for (const set of empty) {
    shot.set(set.id, { cells: {}, failed: [] });
    staged?.get(set.id)?.clear();
  }
  log(`  ${empty.length} part(s) drew nothing among the others, drawn again on their own: ${empty.map((one) => one.id).join(", ")}`);
  await runBatch(empty);
}
/**
 * The app as the drawing needs it, straight through the simulator: launched fresh with the canvas's launch inputs (the address
 * only), its data container, and whether its process is still running. A driver that offers its own (a test's) is used instead.
 */
function appOnDevice({ device, driver, settings, scale }) {
  if (typeof driver?.drawingApp === "function") return driver.drawingApp();
  const bundle = settings?.simulator?.bundleId ?? settings?.simulator?.app ?? driver?.appId ?? null;
  return {
    scale,
    async launch(address) {
      const { args, env } = launchInputs("ios", { address });
      await device.terminate(bundle);
      const childEnv = Object.fromEntries(Object.entries(env).map(([key, value]) => [`SIMCTL_CHILD_${key}`, String(value)]));
      const done = await device.on(["launch"], [bundle, ...args], { env: { ...process.env, ...childEnv } });
      const pid = Number(/:\s*(\d+)\s*$/.exec(String(done?.stdout ?? "").trim())?.[1]) || null;
      return done?.ok ? { ok: true, pid } : { ok: false, why: done?.why ?? "simctl launch failed" };
    },
    async dataDir() {
      const found = await device.on(["get_app_container"], [bundle, "data"], { timeout: 30_000 });
      return found.ok && found.stdout.trim() ? found.stdout.trim() : null;
    },
    alive(pid) {
      try {
        process.kill(pid, 0);
        return true;
      } catch {
        return false;
      }
    },
  };
}

const existsDir = (dir) => fs.existsSync(dir);
const readJsonFile = (file) => {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
};
const readTextFile = (file) => {
  try {
    return fs.readFileSync(file, "utf8");
  } catch {
    return null;
  }
};

/**
 * The Pressed cells of an open sheet that shows only them (`?column=pressed`): the tree read once per screen, each cell fully on
 * it held and photographed (`holdShot`), then the next one scrolled up; no picture of the resting screen is taken.
 */
async function shootPressed({ driver, batch, scale, screenshot, pressedCells, keepCell, shot }) {
  const wanted = new Map(batch.flatMap((set) => pressedCells(set).map((cell) => [MARKS.cell(set.id, cell.variant.id, cell.column), cell])));
  const done = new Set();
  const fail = (cell, why) => shot.get(cell.set.id)?.failed.push({ key: cell.key, why });
  let tree = await driver.tree();
  if (tree === null) throw new Error(NO_TREE);
  let screen = null;
  for (let turn = 0; turn <= wanted.size + 1 && done.size < wanted.size; turn += 1) {
    const pending = (tree.nodes ?? []).filter((node) => wanted.has(node.tag) && !done.has(node.tag)).sort((a, b) => a.box.y - b.box.y);
    if (pending.length === 0) break;
    let held = 0;
    for (const node of pending) {
      const on = (box, size) => box.w > 0 && box.h > 0 && box.x >= 0 && box.y >= 0 && (!size || (box.x + box.w <= size.w + 0.5 && box.y + box.h <= size.h + 0.5));
      if (!on(node.box, screen)) continue;
      const cell = wanted.get(node.tag);
      const image = await holdShot({ driver, node, screenshot });
      screen ??= image ? { w: image.w / scale, h: image.h / scale } : null;
      if (screen && !on(node.box, screen)) continue;
      done.add(node.tag);
      held += 1;
      const picture = image ? cropImage(image, { x: (node.box.x - ROOM) * scale, y: (node.box.y - ROOM) * scale, w: (node.box.w + ROOM * 2) * scale, h: (node.box.h + ROOM * 2) * scale }) : null;
      if (picture) keepCell(cell.set, cell.key, picture, scale);
      else fail(cell, "the press could not be held on it");
    }
    const rest = pending.filter((node) => !done.has(node.tag));
    if (rest.length === 0) break;
    if (held === 0) {
      await driver.act({ node: rest[0], action: "scroll" });
      tree = await driver.tree();
      if (tree === null) throw new Error(NO_TREE);
      const moved = (tree.nodes ?? []).find((node) => node.tag === rest[0].tag);
      if (!moved || (screen && moved.box.y + moved.box.h > screen.h + 0.5)) {
        done.add(rest[0].tag);
        fail(wanted.get(rest[0].tag), "the cell could not be brought onto the screen");
      }
    }
  }
}

/** How long a Pressed cell's press is held, and how far into it the screen is photographed (a scroll view shows a press late). */
export const HOLD_MS = 650;
export const HOLD_SHOT_MS = 220;

/** The screen photographed while a press is held on the node: the press started, the picture taken during it, then let go. */
async function holdShot({ driver, node, screenshot }) {
  const holding = driver.hold({ node, ms: HOLD_MS });
  await new Promise((resolve) => setTimeout(resolve, HOLD_SHOT_MS));
  let image = null;
  try {
    image = await screenshot();
  } finally {
    const done = await holding.catch(() => ({ ok: false }));
    if (!done?.ok) image = null;
  }
  /* The press let go: the part settles before the next one is held. */
  await new Promise((resolve) => setTimeout(resolve, 150));
  return image;
}

/** Each cell drawn alone by the driver, twice, kept when both agree (the look read on the part, its room trimmed). */
async function byRenderPart({ driver, sets, deviceScale, drawnCells, keepCell, shot, log, finished }) {
  const draw = async (cell) => {
    /* Which widget the cell is and what it is handed (`specimenOf`), for a driver that draws it with no screen open. */
    const got = await driver.renderPart({ set: cell.set.id, cell: cell.key, state: cell.column, specimen: specimenOf([cell.set]) });
    if (!got) return null;
    const png = Buffer.isBuffer(got) || got instanceof Uint8Array ? got : got.png;
    return { image: decodePng(png), scale: (Buffer.isBuffer(got) || got instanceof Uint8Array ? null : got.scale) ?? deviceScale };
  };
  for (const set of sets) {
    for (const cell of drawnCells(set)) {
      let first;
      let second;
      try {
        first = await draw(cell);
        if (!first) continue;
        second = await draw(cell);
      } catch (error) {
        shot.get(set.id)?.failed.push({ key: cell.key, why: `the part does not render alone (${firstLine(error)})` });
        continue;
      }
      const kept = second ?? first;
      if (second && !sameImage(first.image, second.image)) log(`  ${set.id} ${cell.key}: never the same picture twice, still moving; its last shot is kept`);
      const look = cell.column === "default" && !blankImage(kept.image) ? lookString(pictureLook(trimImage(kept.image), { scale: kept.scale })) : null;
      keepCell(set, cell.key, kept.image, kept.scale, { look });
    }
    finished.add(set.id);
  }
}

/** Every planned variant with no Default picture yet, cut exactly to its box from the screen picture it was recorded on. */
async function cutFromScreens({ canvasDir, sets, shot, keepCell, fallbackScale }) {
  const pictures = new Map();
  const ratios = new Map();
  const pictureOf = async (from) => {
    const file = path.join(canvasDir, "shots", from.canvas, from.file);
    if (!pictures.has(file)) pictures.set(file, await decodePicture(fs.readFileSync(file)).catch(() => null));
    return pictures.get(file);
  };
  /* Pixels per point of a screen picture: its width over the width its canvas's manifest gives it. */
  const ratioOf = (from, image) => {
    if (!ratios.has(from.canvas)) ratios.set(from.canvas, readJson(path.join(canvasDir, "shots", from.canvas, "manifest.json")));
    const manifest = ratios.get(from.canvas);
    const shots = Array.isArray(manifest?.shots) ? manifest.shots : Object.values(manifest?.shots ?? {});
    const listed = shots.find((one) => one?.file === from.file);
    return listed?.w > 0 ? image.w / listed.w : fallbackScale;
  };
  for (const set of sets) {
    const state = shot.get(set.id);
    if (!state) continue;
    for (const variant of set.variants) {
      const key = `variants/${variant.id}/default`;
      if (state.cells[key] || !variant.from) continue;
      /* A part the app drew alone as one plain color (a background under other parts) has no look of its own: a cut of its box
         would show whatever sits on it. */
      if (variant.replay && plainFill(set, state)) continue;
      let image;
      try {
        image = await pictureOf(variant.from);
      } catch {
        image = null;
      }
      if (!image) continue;
      const picture = cropImage(image, variant.from.box);
      if (!picture) continue;
      const ratio = ratioOf(variant.from, image);
      keepCell(set, key, picture, ratio, { look: lookString(pictureLook(picture, { scale: ratio })), from: `${variant.from.canvas}/${variant.from.file}` });
      state.failed = state.failed.filter((one) => one.key !== key);
    }
  }
}

/**
 * One set's manifest entry, as the browser writes it: a state drawn exactly like its variant's Default dropped, two variants the
 * app draws the same made one row with both rows' screens, rows without a picture gone. Null when no picture is left.
 */
function finishSet(set, state, { stamp, code, dropFile }) {
  const { cells } = state;
  const drop = (key) => {
    delete cells[key];
    dropFile(key);
  };
  const defaultOf = (row) => cells[`variants/${row}/default`];
  for (const variant of set.variants)
    for (const column of set.columns) {
      const key = `variants/${variant.id}/${column}`;
      if (column !== "default" && cells[key] && cells[key].hash === defaultOf(variant.id)?.hash) drop(key);
    }
  const rows = [];
  const screensOf = new Map();
  for (const variant of set.variants) {
    if (!Object.keys(cells).some((key) => key.startsWith(`variants/${variant.id}/`))) continue;
    const own = defaultOf(variant.id);
    /* Tokens are rows of their own even when two hold one value (two spacings of 16): only a part's variants are twins. */
    const twin = set.kind === "tokens" ? null : rows.find((row) => own && !own.from && defaultOf(row.id) && !defaultOf(row.id).from && defaultOf(row.id).hash === own.hash);
    if (twin) {
      const both = new Set([...screensOf.get(twin.id), ...variant.screens]);
      screensOf.set(twin.id, both);
      twin.screens = both.size;
      for (const column of set.columns) if (cells[`variants/${variant.id}/${column}`]) drop(`variants/${variant.id}/${column}`);
      continue;
    }
    screensOf.set(variant.id, new Set(variant.screens));
    rows.push({ id: variant.id, label: variant.label, screens: variant.screens.length, ...(variant.value ? { value: variant.value } : {}), ...(variant.note ? { note: variant.note } : {}) });
  }
  if (Object.keys(cells).length === 0) return null;
  return {
    id: set.id,
    name: set.name,
    group: set.group,
    source: set.source,
    /* A set read from the code (iPhone): a sheet of tokens, or a part by its Swift name and kind. */
    ...(set.kind ? { kind: set.kind } : {}),
    ...(set.kind && set.part ? { part: set.part } : {}),
    stamp,
    code,
    ...(state.failed.length > 0 ? { failed: state.failed } : {}),
    blocks: [{ id: "variants", title: "Variants", rows, columns: set.columns.map((id) => ({ id, label: stateLabel(id) })), cells }],
  };
}

/* Run directly, the skill's link resolved: the path node was given may be the link (~/.claude/skills/design-canvas). */
const runDirectly = (() => {
  try {
    return Boolean(process.argv[1]) && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
})();
if (runDirectly) {
  const { root, canvasDir } = projectFrom();
  const settings = loadSettings(canvasDir, "system-capture");
  if (!(await dispatch({ root, canvasDir, settings }))) {
    console.error("system-capture-device: this project's Design System is photographed in the browser: run system-capture.mjs");
    process.exitCode = 1;
  }
}
