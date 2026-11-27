#!/usr/bin/env node
/**
 * design-canvas: the iPhone app built and installed on the canvas's phone as a run's prepare does it (platforms/ios.mjs
 * `prepare`: Xcode, the phone running, the Debug build when stale, every permission), as one step of ios/later.mjs.
 *
 *   node <skill>/tool/ios/prepare.mjs [--project <dir>]
 *
 * Exit 0 when the app is ready, 1 with the reason otherwise.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import path from "node:path";

const at = process.argv.indexOf("--project");
const root = path.resolve(at > -1 ? process.argv[at + 1] : process.cwd());
const canvasDir = path.join(root, "design-canvas");
const { loadSettings } = await import("../project-settings.mjs");
const { adapterFor } = await import("../platforms/index.mjs");
const settings = loadSettings(canvasDir, "prepare");
const adapter = await adapterFor(root, { settings });
const done = await adapter.prepare({ root, canvasDir, settings });
if (done.error) {
  console.error(`prepare: ${done.error}`);
  process.exit(1);
}
console.log(done.why ?? "the app is ready");
