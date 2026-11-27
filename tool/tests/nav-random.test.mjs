/**
 * Seeded random walks through the comments of the navigation lab (nav-lab.mjs), every rule of nav-harness.mjs checked after every
 * action. Each walk starts from a fresh copy of the lab; its seed picks the canvas, the window and every action, so a walk that
 * breaks a rule replays exactly from its seed, and its action list is a replay test (nav-replay.test.mjs).
 *
 *   NAV_SEEDS   the seeds, as "1-8" or "3,9,12" (default "1-2")
 *   NAV_STEPS   actions per walk (default 25)
 *   NAV_OUT     a folder for each walk's record (walk-<seed>.json) and one summary line per walk (seeds.jsonl); none when unset
 *
 * Browser test: runs with DESIGN_REF_PORT set (tool/tests/browser-port.mjs):
 *   DESIGN_REF_PORT=<a free slot's port> NAV_SEEDS=1-8 node --test tool/tests/nav-random.test.mjs
 */
import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";

import { browserSkip } from "./browser-port.mjs";
import { randomWalk, withNavLab } from "./nav-harness.mjs";

const seeds = (process.env.NAV_SEEDS ?? "1-2").split(",").flatMap((part) => {
  const [from, to] = part.split("-").map(Number);
  return to === undefined ? [from] : Array.from({ length: to - from + 1 }, (_, i) => from + i);
});
const steps = Number(process.env.NAV_STEPS) || 25;
const out = process.env.NAV_OUT ? path.resolve(process.env.NAV_OUT) : null;

test(`random walks keep every rule (seeds ${seeds.join(", ")}, ${steps} actions each)`, { skip: browserSkip, timeout: 60 * 60_000 }, async () => {
  if (out) mkdirSync(out, { recursive: true });
  const broken = [];
  await withNavLab(async ({ browser, fresh }) => {
    for (const seed of seeds) {
      const started = Date.now();
      const record = await fresh(({ base, labOut }) => randomWalk({ browser, base, labOut, seed, steps }));
      record.ms = Date.now() - started;
      if (out) {
        writeFileSync(path.join(out, `walk-${seed}.json`), `${JSON.stringify(record, null, 1)}\n`);
        appendFileSync(
          path.join(out, "seeds.jsonl"),
          `${JSON.stringify({ seed, slug: record.slug, viewport: `${record.viewport.width}x${record.viewport.height}`, actions: record.actions.length, broken: record.violations.length, findings: record.findings.length, ms: record.ms, at: record.startedAt })}\n`,
        );
      }
      broken.push(...record.violations.map((one) => ({ seed, ...one })));
    }
  });
  assert.deepEqual(broken, [], `rules broken:\n${broken.map((one) => `  seed ${one.seed}, step ${one.step} (${one.action.type}): rule ${one.rule}, ${one.words}`).join("\n")}`);
});
