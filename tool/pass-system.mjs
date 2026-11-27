#!/usr/bin/env node
/**
 * design-canvas — records the Design System's pass after a background run that finished it (the parts photographed after the
 * canvas link, Pressed, Cleanup). The person's page shows only what a passed round recorded (`passed-state.mjs`), so without this
 * the work a background run finished never reaches the page.
 *
 *   node tool/pass-system.mjs --project <root>
 */
import path from "node:path";

import { passRound, SYSTEM_SLUG } from "./passed-state.mjs";

export async function passSystem(canvasDir) {
  return passRound({ canvasDir, slugs: [SYSTEM_SLUG], covers: false });
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname);
if (isMain) {
  const at = process.argv.indexOf("--project");
  const root = path.resolve(at === -1 ? process.cwd() : process.argv[at + 1]);
  for (const line of await passSystem(path.join(root, "design-canvas"))) console.log(line);
  console.log("the Design System's pass is recorded");
}
