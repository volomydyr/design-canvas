/**
 * design-canvas: the device Open pass's picture and visits taken the capture's way (check-canvas.mjs hands them to
 * `deviceOpenPass` in live-pass.mjs), so a right frame is never failed for how its proof picture was taken.
 *
 *   settledDevice(device, { settleMs, keep, clock })   the device layer, its `screenshot` waiting the frame's settle and then taking
 *                                                      two equal pictures in a row (`stableShot`, as the capture does); each live
 *                                                      picture is kept in `keep` (replaced every pass) to look at a mismatch;
 *                                                      `encode(file, size)` gives it the frame's own encoding first; with
 *                                                      `outside(file)` and `stop()` (`outsideCheck`), a picture with a system
 *                                                      surface over the app stops the app and is said through `onOutside(id, why)`
 *   quickVisits(driver)                                the driver, its opens taken as the capture takes its frames: the pass's first
 *                                                      open reloads the app, the next ones take a fresh navigation stack, and a frame
 *                                                      visited again at once (the pass's retry after a miss) reloads it
 *
 * What the proof proves, then: each frame's Open lands on its screen from the app as the capture leaves it (a fresh navigation
 * stack with the frame's state, data rules and presses), and a frame that misses that way is proved once more from a freshly
 * reloaded app. The status bar is fixed at 9:41 for the pass by its caller, as for the capture.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { copyFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

import { stableShot } from "./capture-device.mjs";

const REAL_CLOCK = { now: () => Date.now(), sleep: (ms) => new Promise((done) => setTimeout(done, Math.max(0, ms))) };

export function settledDevice(device, { settleMs = 2500, keep = null, clock = REAL_CLOCK, encode = null, outside = null, stop = null, onOutside = null } = {}) {
  if (keep) mkdirSync(keep, { recursive: true });
  return new Proxy(device, {
    get(target, key) {
      if (key !== "screenshot") {
        const value = Reflect.get(target, key);
        return typeof value === "function" ? value.bind(target) : value;
      }
      return async (file) => {
        await clock.sleep(settleMs);
        const taken = await stableShot(target, file, clock);
        if (!taken.ok) return taken;
        if (keep && existsSync(file)) copyFileSync(file, path.join(keep, path.basename(file)));
        /* A system surface over the app (a share sheet a frame's steps opened) would stay over every frame after it: the app is
           stopped, so the next visit starts from a fresh one, and the frame is named. */
        if (outside) {
          const why = await outside(file).catch(() => null);
          if (why) {
            await Promise.resolve(stop?.()).catch(() => undefined);
            onOutside?.(path.basename(file, path.extname(file)), why);
          }
        }
        /* The frame's picture is the capture's WebP, which is lossy: the live one is encoded the same way before they are compared. */
        if (encode) {
          const like = await encode(file, taken.size).catch(() => null);
          if (like) writeFileSync(file, like);
        }
        return { ok: true, file, w: taken.size.w, h: taken.size.h, stable: taken.stable };
      };
    },
  });
}

/**
 * The Open pass's check for a surface outside the app over a live picture, and the way to clear it: `{ outside(file) -> why | null,
 * stop() }`, for `settledDevice`. The picture's words alone decide (no tree is read there): iOS's own prompts and its share sheet
 * (`coveredBy` in device/screen-words.mjs). `stop` stops the app, which a fresh open starts again. iOS only; null elsewhere.
 */
export async function outsideCheck({ device, settings = {}, root = null, platform = null, reader = null }) {
  if (device?.platform !== "ios") return null;
  const { coveredBy, screenWords } = await import("./device/screen-words.mjs");
  const conf = settings.simulator ?? {};
  let appId = conf.bundleId ?? conf.app ?? null;
  if (platform === "react-native" && root) {
    const { runtimeOf } = await import("./platforms/react-native.mjs");
    appId = runtimeOf({ root, settings, platform: "ios" })?.appId ?? appId;
  }
  return {
    outside: async (file) => {
      const read = await (reader ?? screenWords)([file]);
      const picture = read.ok ? read.pictures.get(file) : null;
      if (!picture || picture.error) return null;
      return coveredBy({ words: picture.words, tree: null })?.why ?? null;
    },
    stop: async () => {
      if (appId && typeof device.terminate === "function") await device.terminate(appId);
    },
  };
}

export function quickVisits(driver) {
  let last = null;
  return new Proxy(driver, {
    get(target, key) {
      if (key !== "open") {
        const value = Reflect.get(target, key);
        return typeof value === "function" ? value.bind(target) : value;
      }
      return (args = {}) => {
        const fresh = last === null || last === args.address;
        last = args.address ?? "";
        return target.open({ ...args, fresh });
      };
    },
  });
}
