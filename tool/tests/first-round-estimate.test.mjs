/**
 * The first round's retake estimate on a canvas snap built. Snap's own capture measures almost nothing (the capture adopts the
 * pictures the explorer took: 232 of 233 here, 15 s), so its frames-a-second is no capture time. What snap does measure, frame by
 * frame, is the explorer reaching and photographing every state (the capture's shutter included) and the check's Open visit of
 * every frame, each summed over its lanes. The round reads those, scaled to its own lanes, before it falls back to the 5 s guess, and the 5-minute
 * stop applies to that number.
 *
 *   node --test tool/tests/first-round-estimate.test.mjs
 *
 * The fixture is the snap run that built the proof canvas (its snap.log, its lines as printed) and the two
 * rounds then run on it with this skill (round-2.log and round-live.log).
 */
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import * as prints from "../round-prints.mjs";
import * as system from "../system-generate.mjs";
import { TOOL } from "./skill-tools.mjs";

const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
const canvasDir = () => {
  const dir = path.join(mkdtempSync(path.join(tmpdir(), "canvas-first-estimate-")), "design-canvas");
  made.push(path.dirname(dir));
  return dir;
};

/* What snap printed while it built the canvas: the explorer's summary, its capture, and its check (run with 16 lanes on a plain app). */
const EXPLORE_OUTPUT = [
  "explored 1 page(s): 233 state(s) (232 at the phone's 402 by 874), 265 press(es) in 126s",
  "time by phase, summed over the tabs: load 136s (502), path 410s (795), replay 81s (46), press 38s (868), settle 151s (868), read 52s (3489), wait 64s (365), photo 249s (233); 327 way(s) back pressed in place",
].join("\n");
const CAPTURE_OUTPUT = [
  "adopted 232 picture(s) the explorer took of these very frames (same address, scale and stamp); 1 to photograph",
  "capturing 1 screen(s), 1 at a time",
  "233 of 233 screens captured into design-canvas/shots/",
].join("\n");
const CHECK_OUTPUT = ["233 frame(s) checked on home in 36.5s", "", "notes:", "  - open: 233 of 233 live Open destination(s) visited: the frames captured since their last live visit", "", "PASS"].join("\n");

/* The rounds that followed, as each printed its phases: no live pass, then one with it. */
const ROUND = { capture: 233, check: 233, seconds: 282.1 + 251.6 };
const LIVE_ROUND = { live: 233, capture: 233, check: 0, seconds: 103.4 + 239.6 + 2.4 };

const within = (estimate, real, share = 0.3) => Math.abs(estimate - real) / real <= share;

test("snap's measured run gives a first round an estimate within 30% of the real round, and the 5-minute stop reads that number", () => {
  assert.equal(typeof prints.snapMeasures, "function", "the round reads what snap measured");
  const dir = canvasDir();
  const measured = prints.snapMeasures({ exploreOutput: EXPLORE_OUTPUT, checkOutput: CHECK_OUTPUT, checkLanes: 16 });
  assert.deepEqual(measured, { explore: { frames: 233, laneSeconds: 1181 }, open: { frames: 233, seconds: 36.5, lanes: 16 } });
  prints.recordSnapTimes(dir, "home", measured);

  const first = prints.retakeEstimate({ live: 0, capture: ROUND.capture, check: ROUND.check, ...prints.readRoundTimes(dir, "home") });
  assert.ok(within(first.seconds, ROUND.seconds), `estimated ${first.seconds.toFixed(0)} s, the round took ${ROUND.seconds.toFixed(0)} s`);
  const withLive = prints.retakeEstimate({ live: LIVE_ROUND.live, capture: LIVE_ROUND.capture, check: LIVE_ROUND.check, ...prints.readRoundTimes(dir, "home") });
  assert.ok(within(withLive.seconds, LIVE_ROUND.seconds), `estimated ${withLive.seconds.toFixed(0)} s, the live round took ${LIVE_ROUND.seconds.toFixed(0)} s`);

  /* The line says where the seconds come from, and the guess is gone. */
  const line = prints.retakeLine({ count: 233, total: 233, estimate: first, reasons: null, liveAsked: false });
  assert.match(line, /measured by snap/, line);
  assert.doesNotMatch(line, /a first estimate/, line);

  /* The long line reads the honest number: the whole canvas is said to the reviewer as long, a change of 40 frames is not. */
  assert.notEqual(prints.longRetakeLine({ count: 233, estimate: first }), null);
  const small = prints.retakeEstimate({ live: 0, capture: 40, check: 40, ...prints.readRoundTimes(dir, "home") });
  assert.equal(prints.longRetakeLine({ count: 40, estimate: small }), null, `40 frames estimated at ${small.seconds.toFixed(0)} s`);
  /* With nothing measured, the guess stands, and the 40 frames are said as long. */
  const guessed = prints.retakeEstimate({ live: 0, capture: 40, check: 40, records: [], from: null });
  assert.notEqual(prints.longRetakeLine({ count: 40, estimate: guessed }), null);

  /* A round's own measurement wins over snap's from then on. */
  prints.recordRoundTimes(dir, "home", { capture: { frames: 233, seconds: 282.1 }, check: { frames: 233, seconds: 251.6 } });
  const after = prints.retakeEstimate({ live: 0, capture: 233, check: 233, ...prints.readRoundTimes(dir, "home") });
  assert.ok(Math.abs(after.seconds - ROUND.seconds) < 1, `${after.seconds}`);
});

test("snap keeps no frames-a-second for pictures it adopted: its capture time counts only the frames it photographed", () => {
  assert.equal(typeof prints.photographedFrames, "function");
  assert.equal(prints.photographedFrames(CAPTURE_OUTPUT, 233), 1);
  assert.equal(prints.photographedFrames("capturing 12 screen(s), 6 at a time", 12), 12);
  /* Snap passes the photographed count, so a capture that adopted nearly every picture records nothing (`recordTiming` needs a count). */
  const source = readFileSync(path.join(TOOL, "snap.mjs"), "utf8");
  assert.match(source, /photographedFrames\(capture\.output, framesOf\(CANVAS_DIR, canvas\.slug\)\)/);
  assert.match(source, /recordSnapTimes\(CANVAS_DIR, canvas\.slug/);
  assert.equal(typeof system.recordTiming, "function");
});

test("the lanes the estimate scales to are the ones each part runs with", () => {
  const read = (name) => readFileSync(path.join(TOOL, name), "utf8");
  assert.match(read("capture.mjs"), new RegExp(`if \\(asked === undefined \\|\\| asked === ""\\) return ${prints.ROUND_LANES.capture};`));
  assert.match(read("check-canvas.mjs"), new RegExp(`Number\\(argOf\\("lanes"\\)\\) \\|\\| ${prints.ROUND_LANES.check}\\)`));
  assert.match(read("preflight.mjs"), new RegExp(`Math\\.min\\(${prints.ROUND_LANES.live}, queue\\.length\\)`));
});
