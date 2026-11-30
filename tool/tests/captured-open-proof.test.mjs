/**
 * Tests for the Open proved by the capture's own visit (`capturedMiss`, `capturedKind`, and the `captured` split of
 * `exploredProofs` in live-pass.mjs): a frame this run's capture photographed on the address Open lands on, as declared now,
 * needs no second visit; a frame shown again, or one missing any condition, is still visited; samples are chosen among both
 * kinds of proof.
 *
 *   node --test tool/tests/captured-open-proof.test.mjs
 */
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { capturedKind, capturedMiss, chooseLive, describeLive, exploredProofs, markProven, markRetaken, openStamp, readCapturedOn, readProvenHow, readProvenOn, unprovenFile } from "../live-pass.mjs";

const APP = "http://localhost:8765";
const AT = "2026-11-27T21:31:48.878Z";
const STEPS = [{ click: "Settings", role: "button" }, { click: "Password", role: "button" }];
const frame = (over = {}) => ({ id: "password", url: "/", route: "/", steps: STEPS, expect: ["Password"], ...over });
const shotOf = (screen, over = {}) => ({ screenId: screen.id, url: "/", capturedAt: "2026-11-27T21:31:40.000Z", stable: true, claims: [{ claim: "Password", met: true }], stamp: { decl: "decl-now" }, ...over });
const contextFor = (screen, over = {}) => ({
  shot: shotOf(screen),
  capturedOn: { address: APP, at: AT },
  decls: ["decl-now"],
  appUrl: APP,
  base: APP,
  openOf: openStamp(screen, { network: [] }),
  network: [],
  ...over,
});

test("a frame the capture photographed on the Open address, as declared now, is proved", () => {
  const screen = frame();
  assert.equal(capturedMiss(screen, contextFor(screen)), null);
});

test("each missing condition sends the frame to a live visit", () => {
  const screen = frame();
  const misses = [
    [{ capturedOn: undefined }, /not photographed on this address/],
    [{ capturedOn: { address: "http://localhost:4321", at: AT } }, /not photographed on this address/],
    [{ shot: shotOf(screen, { capturedAt: "2026-11-27T22:00:00.000Z" }) }, /not the capture's/],
    [{ shot: undefined }, /not the capture's/],
    [{ shot: shotOf(screen, { stable: false }) }, /did not settle or missed a claim/],
    [{ shot: shotOf(screen, { claims: [{ claim: "Password", met: false }] }) }, /did not settle or missed a claim/],
    [{ shot: shotOf(screen, { url: "/other" }) }, /another address/],
    [{ decls: ["decl-changed"] }, /declared otherwise/],
    [{ openOf: "an older stamp" }, /Open changed/],
    [{ appUrl: "http://localhost:4321" }, /another address than the settings' appUrl/],
    [{ films: true }, /films/],
    [{ forbid: ["Lorem"] }, /forbids text/],
  ];
  for (const [over, why] of misses) assert.match(capturedMiss(screen, contextFor(screen, over)) ?? "", why, JSON.stringify(over));
  for (const over of [{ repeats: "settings" }, { state: "pinned" }, { opens: "/x" }, { app: "other" }, { network: [{ kind: "hold", op: "Q" }] }, { expectMissing: ["Error"] }, { expectSelector: "#x" }]) {
    const other = frame(over);
    assert.notEqual(capturedMiss(other, contextFor(other)), null, JSON.stringify(over));
  }
});

test("the split counts captured frames apart and picks samples among both kinds", () => {
  const explored = frame({ id: "explored", steps: [STEPS[0]] });
  const captured = frame({ id: "captured" });
  const longest = frame({ id: "longest", steps: [...STEPS, { click: "Save", role: "button" }] });
  const repeat = frame({ id: "repeat", repeats: "captured" });
  const split = exploredProofs([explored, captured, longest, repeat], {
    of: (one) => ({
      /* Only "explored" meets the explorer's conditions here: no hand-over for the others. */
      ...(one.id === "explored" ? { shot: { capturedAt: "x", hash: "h", stamp: {} }, hand: { base: APP, entry: { capturedAt: "x", hash: "h", stamp: {}, stable: true, claims: [], url: "/" } }, exploredFrame: { route: "/", steps: one.steps }, exploredAppUrl: APP } : {}),
      appUrl: APP,
      base: APP,
      openOf: openStamp(one, { network: [] }),
      network: [],
      capture: { shot: shotOf(one), capturedOn: { address: APP, at: AT }, decls: ["decl-now"] },
    }),
  });
  assert.deepEqual(split.samples, ["longest"]);
  assert.deepEqual(split.proven, ["explored"]);
  assert.deepEqual(split.captured, ["captured"]);
  assert.deepEqual(split.visit.map((one) => one.id), ["longest", "repeat"]);
  const line = describeLive({ visit: split.visit, eligible: 4, left: 0, explored: 1, captured: 1, samples: split.samples, why: "the frames whose Open changed since their last live visit" });
  assert.match(line, /^2 of 4 live Open destination\(s\) visited, 1 proved by this run's exploration .*, 1 proved by this run's capture .*, longest visited anyway/);
});

const dir = mkdtempSync(path.join(tmpdir(), "captured-open-"));
after(() => rmSync(dir, { recursive: true, force: true }));

test("the capture records where and when it photographed each frame, and a capture that names nothing drops the record", () => {
  const screens = [frame(), frame({ id: "other" })];
  markRetaken(dir, "demo", screens, { network: [] }, { address: `${APP}/`, at: AT });
  assert.deepEqual(readCapturedOn(dir, "demo").get("password"), { address: APP, at: AT });
  markRetaken(dir, "demo", [screens[1]], { network: [] });
  assert.equal(readCapturedOn(dir, "demo").has("other"), false);
  assert.equal(readCapturedOn(dir, "demo").has("password"), true);
  /* A frame that left the declaration leaves the record. */
  markProven(dir, "demo", [], { declared: new Set(["other"]) });
  assert.equal(readCapturedOn(dir, "demo").has("password"), false);
  assert.match(readFileSync(unprovenFile(dir, "demo"), "utf8"), /"frames"/);
});

test("a proof by the capture is kept by the next check of the same kind, and redone by another kind", () => {
  const how = "v3 no camera clip";
  markProven(dir, "kinds", ["password"], { address: APP, how: capturedKind(how) });
  const args = { screens: [frame()], unproven: new Set(), address: APP, provenOn: readProvenOn(dir, "kinds"), provenHow: readProvenHow(dir, "kinds") };
  assert.equal(readProvenHow(dir, "kinds").get("password"), "v3 no camera clip, by its capture");
  assert.deepEqual(chooseLive({ ...args, how }).visit, []);
  assert.deepEqual(chooseLive({ ...args, how: "v3 camera clip 0123456789ab" }).visit.map((one) => one.id), ["password"]);
});
