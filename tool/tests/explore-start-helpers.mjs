/**
 * Shared by the tests of the exploration's start, its go, its builders' look and the option check by direction: a scratch folder
 * under the lab's durable work folder (never the system's temp folder), removed when the test file ends.
 *
 *   import { scratch, write, TOOL, TRY05 } from "./explore-start-helpers.mjs";
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { after } from "node:test";
import { fileURLToPath } from "node:url";

export const TOOL = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
/** The durable folder these tests write in. */
export const WORK = process.env.DESIGN_CANVAS_TEST_WORK ?? path.join(homedir(), "design-canvas-lab", "out", "explore-loop", "v6-work", "tool-tests");
/** A finished real run, read only, used as the reference for what a session writes by hand. */
/* A finished exploration project to compare against, named by CANVAS_EXPLORE_SAMPLE; the tests that need it skip without it. */
export const TRY05 = process.env.CANVAS_EXPLORE_SAMPLE ? path.resolve(process.env.CANVAS_EXPLORE_SAMPLE) : path.join(homedir(), ".design-canvas-explore-sample");

const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

export function scratch(name) {
  mkdirSync(WORK, { recursive: true });
  const dir = mkdtempSync(path.join(WORK, `${name}-`));
  made.push(dir);
  return dir;
}

export function write(root, file, text) {
  mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  writeFileSync(path.join(root, file), text);
}
