/**
 * Tests for the Open proved by exploring (`exploredMiss`, `exploredProofs`, `exploredKind` in live-pass.mjs): a frame the explorer
 * opened on the address Open lands on, with the steps the frame declares, whose picture the capture adopted, needs no second visit;
 * any frame missing one condition is still visited, and samples keep the canvas server's Open path proved.
 *
 *   node --test tool/tests/explored-open-proof.test.mjs
 */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { chooseLive, exploredKind, exploredMiss, exploredProofs, markProven, openStamp, readProvenHow, readProvenOn } from "../live-pass.mjs";

const APP = "http://localhost:8765";
const STEPS = [{ click: "History", role: "tab" }, { click: "All time", role: "button" }];
const entry = { capturedAt: "2026-11-27T18:10:10.088Z", hash: "d6fa84a64272f036", stamp: { decl: "371b98d4a1656c85" }, stable: true, claims: [{ claim: "29 entries", met: true }], url: "/" };

/** One frame whose every condition holds, and the context a check passes for it. */
const frame = (over = {}) => ({ id: "all-time", url: "/", route: "/", steps: STEPS, expect: ["29 entries"], ...over });
const contextFor = (screen, over = {}) => ({
  shot: { screenId: screen.id, ...entry },
  hand: { base: APP, entry },
  exploredFrame: { id: screen.id, route: "/", steps: STEPS },
  exploredAppUrl: APP,
  appUrl: APP,
  base: APP,
  openOf: openStamp(screen, { network: [] }),
  network: [],
  ...over,
});

test("a frame explored on the Open address with the same steps and an adopted picture is proved", () => {
  const screen = frame();
  assert.equal(exploredMiss(screen, contextFor(screen)), null);
});

test("a frame whose steps differ from the explorer's is still proved live", () => {
  const screen = frame({ steps: [...STEPS, { click: "Export", role: "button" }] });
  assert.match(exploredMiss(screen, contextFor(screen)), /steps or route other than the explorer's/);
  const split = exploredProofs([screen], { of: (one) => contextFor(one) });
  assert.deepEqual(split.proven, []);
  assert.deepEqual(split.visit.map((one) => one.id), ["all-time"]);
});

test("an explorer that ran on a server snap built, not the settings' appUrl, proves nothing", () => {
  const screen = frame();
  const built = "http://localhost:4321";
  assert.match(exploredMiss(screen, contextFor(screen, { hand: { base: built, entry }, exploredAppUrl: built })), /explored on another address/);
  assert.match(exploredMiss(screen, contextFor(screen, { appUrl: built })), /another address than the settings' appUrl/);
});

test("each other condition sends the frame to a live visit", () => {
  const screen = frame();
  const misses = [
    contextFor(screen, { shot: { ...entry, hash: "another" } }),
    contextFor(screen, { shot: undefined }),
    contextFor(screen, { hand: undefined }),
    contextFor(screen, { exploredFrame: undefined }),
    contextFor(screen, { hand: { base: APP, entry: { ...entry, stable: false } }, shot: { ...entry, stable: false } }),
    contextFor(screen, { hand: { base: APP, entry: { ...entry, claims: [{ claim: "29 entries", met: false }] } } }),
    contextFor(screen, { openOf: "an older stamp" }),
    contextFor(screen, { films: true }),
    contextFor(screen, { forbid: ["Lorem"] }),
  ];
  for (const context of misses) assert.notEqual(exploredMiss(screen, context), null);
  for (const over of [{ state: "pinned" }, { opens: "/x" }, { app: "other" }, { network: [{ kind: "hold", op: "Q" }] }, { expectMissing: ["Error"] }, { expectSelector: "#x" }]) {
    const other = frame(over);
    assert.notEqual(exploredMiss(other, contextFor(other)), null, JSON.stringify(over));
  }
});

test("the frame with the most steps, and the fleeting one with the most, are visited anyway", () => {
  const screens = [frame({ id: "a", steps: [STEPS[0]] }), frame({ id: "b" }), frame({ id: "c", steps: [STEPS[0]], fleeting: true }), frame({ id: "d", steps: [{ click: "Other" }] })];
  const split = exploredProofs(screens, {
    of: (one) => ({ ...contextFor(one), exploredFrame: { id: one.id, route: "/", steps: one.id === "d" ? STEPS : one.steps } }),
  });
  assert.deepEqual(split.samples, ["b", "c"]);
  assert.deepEqual(split.proven, ["a"]);
  assert.deepEqual(split.visit.map((one) => one.id), ["b", "c", "d"]);
});

const dir = mkdtempSync(path.join(tmpdir(), "explored-open-"));
after(() => rmSync(dir, { recursive: true, force: true }));

test("a proof by exploring is kept by the next check of the same kind, and redone by another kind", () => {
  const how = "v3 no camera clip";
  markProven(dir, "demo", ["all-time"], { address: APP, how: exploredKind(how) });
  const screens = [frame()];
  const args = { screens, unproven: new Set(), address: APP, provenOn: readProvenOn(dir, "demo"), provenHow: readProvenHow(dir, "demo") };
  assert.equal(readProvenHow(dir, "demo").get("all-time"), "v3 no camera clip, by exploring");
  assert.deepEqual(chooseLive({ ...args, how }).visit, []);
  assert.deepEqual(chooseLive({ ...args, how: "v3 camera clip 0123456789ab" }).visit.map((one) => one.id), ["all-time"]);
});

test("an adopted picture whose stamp changed only by the arrows of a screen shown again is still the explorer's", () => {
  const screen = frame();
  const files = { product: { "public/app.js": "aa" }, sources: { "public/app.js": "aa" }, slotless: {} };
  const explorerEntry = { ...entry, stamp: { ...files, decl: "explorer-decl" } };
  const adopted = { screenId: screen.id, ...explorerEntry, stamp: { ...files, decl: "with-repeats-arrows" } };
  const context = (over) => contextFor(screen, { hand: { base: APP, entry: explorerEntry }, shot: adopted, ...over });
  assert.equal(exploredMiss(screen, context({ ownArrowsDecl: "explorer-decl" })), null);
  /* Anything else in the declaration changed: the frame with the explorer's arrows no longer stamps as the explorer's. */
  assert.match(exploredMiss(screen, context({ ownArrowsDecl: "another-decl" })), /picture is not the explorer's/);
  assert.match(exploredMiss(screen, context({})), /picture is not the explorer's/);
  /* The app's files changed since the explorer's picture. */
  const newer = { ...adopted, stamp: { ...adopted.stamp, product: { "public/app.js": "bb" } } };
  assert.match(exploredMiss(screen, context({ shot: newer, ownArrowsDecl: "explorer-decl" })), /picture is not the explorer's/);
});
