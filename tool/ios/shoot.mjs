#!/usr/bin/env node
/**
 * design-canvas: one picture of an iPhone app's screen as it is today, for an exploration's groundwork (the web's
 * `craft-check.mjs --url ... --shots` on a phone app). The app is built and installed when its build is stale (ios/build.mjs),
 * opened at the address through the canvas's launch argument, given a moment to settle, and photographed into the folder.
 *
 *   node <skill>/tool/ios/shoot.mjs --route /records --shots design-canvas/evidence/<slug>/today --label records [--settle 3000] [--project <root>]
 *
 * Prints the picture's path, or one line saying what stopped it.
 */
import { mkdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { deviceFor } from "../device/index.mjs";
import { projectFrom } from "../project-root.mjs";
import { prepareApp } from "./build.mjs";

const argOf = (argv, name) => {
  const at = argv.indexOf(`--${name}`);
  return at === -1 ? undefined : argv[at + 1];
};

export async function main(argv = process.argv.slice(2)) {
  const { root, canvasDir } = projectFrom({ argv: ["node", "shoot", ...argv] });
  const route = argOf(argv, "route");
  const shots = argOf(argv, "shots");
  const label = argOf(argv, "label") ?? "page";
  const settle = Number(argOf(argv, "settle") ?? 3000);
  if (!route?.startsWith("/") || !shots) {
    console.log("shoot: --route /<address> and --shots <folder> are needed");
    return 1;
  }
  let settings = {};
  try {
    settings = JSON.parse(readFileSync(path.join(canvasDir, "settings.json"), "utf8"));
  } catch {
    console.log("shoot: design-canvas/settings.json could not be read: run the installer first");
    return 1;
  }
  const device = deviceFor(settings, "ios");
  const prepared = await prepareApp({ root, settings, device });
  if (!prepared.ok) {
    console.log(`shoot: the app is not ready: ${prepared.why}`);
    return 1;
  }
  const appId = prepared.bundleId ?? settings.simulator?.bundleId;
  if (typeof device.terminate === "function") await device.terminate(appId).catch(() => undefined);
  const launched = await device.launch(appId, { args: ["-designCanvasAddress", route] });
  if (launched && launched.ok === false) {
    console.log(`shoot: the app did not open: ${launched.why}`);
    return 1;
  }
  await new Promise((done) => setTimeout(done, settle));
  const dir = path.resolve(root, shots);
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${label}.png`);
  const shot = await device.screenshot(file);
  if (!shot.ok) {
    console.log(`shoot: no picture: ${shot.why}`);
    return 1;
  }
  console.log(`${path.relative(root, file)} (${prepared.rebuilt ? "built first" : "the build was current"})`);
  return 0;
}

if (import.meta.url === `file://${process.argv[1]}`) process.exit(await main());
