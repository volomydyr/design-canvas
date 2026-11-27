#!/usr/bin/env node
/**
 * design-canvas: a builder's look on a device app (iPhone, Android, React Native, Flutter): each page of one direction opened on
 * the canvas's phone with the option drawn, at the address the round gives it, and photographed into the direction's folder,
 * so `explore-look.mjs` gives the same LOOK PASS / LOOK FAIL / LOOK AGAIN flow as on the web. The app is built and installed
 * only when its build is stale (the platform adapter's `prepare`).
 *
 *   node <skill>/tool/look-device.mjs --canvas <slug> --direction <id> --shots <folder> [--project <root>]
 *
 * Output, read by explore-look.mjs as it reads the craft check's: stdout holds only lines to fix and the closing
 * `CRAFT PASS` / `CRAFT FAIL` line; what was photographed goes to stderr. Exit 0 when every page was photographed, 1 otherwise,
 * 2 when nothing could start (no settings, no map).
 */
import { mkdirSync, readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** The wait after a page opens and its steps ran, before its picture (ms). */
export const SETTLE_MS = 1500;

const realClock = { now: () => Date.now(), sleep: (ms) => new Promise((done) => setTimeout(done, Math.max(0, ms))) };

/** The line a device run prints for the web-only measurements it does not take. */
export const DEVICE_NOTE = "the measured notes (sizes, contrast, Impeccable's detector) are taken in a web browser only: skipped on a device, so judge the pictures by eye";

/**
 * Photograph one direction's pages on the device. Everything outside is passed in, so it can be tested with stand-ins:
 * `frames` (`directionFrames` of craft-check.mjs), `adapter` (the platform adapter: its `prepare` builds when stale, its
 * `openDriver` opens the app's driver), `device` (the device layer: `screenshot`), `driver` (an open driver, else the adapter's),
 * `shoot(device, file, clock)` (the stable shot of capture-device.mjs), `steps(driver, steps, opts)` (runDeviceSteps).
 * Returns `{ pictures, fixes, notes }`.
 */
export async function lookOnDevice({ root, canvasDir, settings = {}, frames, shots, adapter = null, device, driver = null, shoot, steps, clock = realClock, settleMs = SETTLE_MS, log = () => {} }) {
  const fixes = [];
  const notes = [DEVICE_NOTE];
  const pictures = [];
  if (typeof adapter?.prepare === "function") {
    const prepared = await adapter.prepare({ root, canvasDir, settings, device });
    if (prepared?.error) return { pictures, fixes: [`the app could not be made ready on the phone: ${prepared.error}`], notes };
    if (prepared?.why) log(`prepared: ${prepared.why}`);
  }
  let open = driver;
  if (!open) {
    if (typeof adapter?.openDriver !== "function") return { pictures, fixes: ["this platform opens no driver for the phone, so its pages cannot be photographed here"], notes };
    try {
      open = await adapter.openDriver({ platform: adapter.platform, root, settings, device, clock });
      await open.prepare();
    } catch (error) {
      return { pictures, fixes: [`the app's driver did not open: ${String(error?.message ?? error).split("\n")[0]}`], notes };
    }
  }
  mkdirSync(shots, { recursive: true });
  try {
    for (const frame of frames) {
      const name = frame.page ?? frame.id;
      const opened = await open.open({ address: frame.route, fresh: true });
      if (!opened?.ok) {
        fixes.push(`${frame.label}: the app did not open ${frame.route}${opened?.why ? ` (${opened.why})` : ""}`);
        continue;
      }
      if (frame.steps?.length) {
        try {
          await steps(open, frame.steps, { clock });
        } catch (error) {
          fixes.push(`${frame.label}: ${String(error?.message ?? error).split("\n")[0]}`);
          continue;
        }
      }
      await open.idle({ ms: settleMs });
      const tree = await open.tree().catch(() => null);
      if (tree?.appError) {
        fixes.push(`${frame.label}: the app showed its own error screen: ${tree.appError}`);
        continue;
      }
      const file = path.join(shots, `${name}.png`);
      const taken = await shoot(device, file, clock);
      if (!taken?.ok) {
        fixes.push(`${frame.label}: no picture${taken?.why ? ` (${taken.why})` : ""}`);
        continue;
      }
      pictures.push(file);
      log(`photographed ${frame.label}: ${path.relative(root, file)}`);
    }
  } finally {
    await open.close?.().catch?.(() => undefined);
  }
  return { pictures, fixes, notes };
}

export async function main(argv = process.argv.slice(2), { out = console.log, err = console.error } = {}) {
  const argOf = (name) => {
    const at = argv.indexOf(`--${name}`);
    return at === -1 ? null : argv[at + 1];
  };
  const slug = argOf("canvas");
  const id = argOf("direction");
  const shotsArg = argOf("shots");
  if (!slug || !id || !shotsArg) {
    err("look-device: --canvas <slug> --direction <id> --shots <folder> [--project <root>]");
    return 2;
  }
  const { projectFrom } = await import("./project-root.mjs");
  const { root, canvasDir } = projectFrom({ argv: ["node", "look-device", ...argv] });
  let settings;
  try {
    settings = JSON.parse(readFileSync(path.join(canvasDir, "settings.json"), "utf8"));
  } catch {
    err("look-device: design-canvas/settings.json could not be read: run the installer first");
    return 2;
  }
  const { directionFrames } = await import("./craft-check.mjs");
  const found = await directionFrames({ root, canvasDir, slug, id });
  if (found.problem) {
    out(found.problem);
    out("CRAFT FAIL (1 line)");
    return 1;
  }
  const { adapterFor } = await import("./platforms/index.mjs");
  const { platformOf } = await import("./stack.mjs");
  const { deviceFor } = await import("./device/index.mjs");
  const { stableShot } = await import("./capture-device.mjs");
  const { runDeviceSteps } = await import("./device-steps.mjs");
  const adapter = await adapterFor(root, { settings }).catch(() => null);
  const platform = adapter?.platform ?? platformOf(root)?.platform ?? "ios";
  const device = deviceFor(settings, platform);
  const shots = path.resolve(root, shotsArg);
  const result = await lookOnDevice({
    root,
    canvasDir,
    settings,
    frames: found.frames,
    shots,
    adapter,
    device,
    shoot: stableShot,
    steps: (driver, steps, opts) => runDeviceSteps(driver, steps, opts),
    log: (line) => err(line),
  });
  for (const one of result.notes) err(`note: ${one}`);
  for (const one of result.fixes) out(one);
  out(result.fixes.length ? `CRAFT FAIL (${result.fixes.length} line(s))` : `CRAFT PASS (${result.pictures.length} page(s) photographed on the phone)`);
  return result.fixes.length ? 1 : 0;
}

const isMain = (() => {
  try {
    return Boolean(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
})();
if (isMain) process.exit(await main());
