/**
 * snap's side of a rerun that only waits longer (snap.mjs): `--load-seconds` sets the explorer's patience, never what it explores,
 * so it neither replaces nor drops the narrowing flags a canvas or the last run of the same pages kept, and `--whole-page` takes it.
 * The explorer's own side (the pages kept) is explore-rerun-keeps.test.mjs.
 *
 *   node --test tool/tests/explore-rerun-keeps-snap.test.mjs
 */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import * as snap from "../snap.mjs";

const { EXPLORER_FLAGS = [], recordSnapRun, rememberedExplorer, scopeFor, splitPatience } = snap;
const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
const scratch = () => {
  const dir = mkdtempSync(path.join(tmpdir(), "rerun-keeps-snap-"));
  made.push(dir);
  return dir;
};

test("--load-seconds is the one patience flag; the split keeps each flag with its value", () => {
  assert.deepEqual(EXPLORER_FLAGS.filter((one) => one.patience).map((one) => one.name), ["load-seconds"]);
  assert.deepEqual(splitPatience(["--skip", "Delete", "--depth", "1", "--load-seconds", "150"]), { narrowing: ["--skip", "Delete", "--depth", "1"], patience: ["--load-seconds", "150"] });
  assert.deepEqual(splitPatience([]), { narrowing: [], patience: [] });
});

test("a saved scope stays when the run gives only a longer load time, which is used and kept", () => {
  const saved = { routes: "/scan", flags: ["--skip", "Settings", "--depth", "1"] };
  const out = scopeFor({ slug: "scan-flows", saved, flags: ["--load-seconds", "150"] });
  assert.equal(out.routes, "/scan");
  assert.deepEqual(out.flags, ["--skip", "Settings", "--depth", "1", "--load-seconds", "150"]);
  assert.match(out.line, /^scan-flows is explored within its saved scope: --routes \/scan --skip Settings --depth 1 \(/);
  assert.doesNotMatch(out.line, /replace that/);
});

test("a saved load time is carried when the run names none, and replaced, not narrowing, when it names another", () => {
  const saved = { routes: "/scan", flags: ["--depth", "1", "--load-seconds", "90"] };
  assert.deepEqual(scopeFor({ slug: "x", saved }).flags, ["--depth", "1", "--load-seconds", "90"]);
  const longer = scopeFor({ slug: "x", saved, flags: ["--load-seconds", "150"] });
  assert.deepEqual(longer.flags, ["--depth", "1", "--load-seconds", "150"]);
  assert.match(longer.line, /^x is explored within its saved scope: --routes \/scan --depth 1 \(/);
  /* A narrowing flag given still replaces the saved ones; the saved load time stays unless one is given. */
  const deeper = scopeFor({ slug: "x", saved, flags: ["--depth", "2"] });
  assert.deepEqual(deeper.flags, ["--depth", "2", "--load-seconds", "90"]);
  assert.match(deeper.line, /this run's explorer flags replace that/);
  /* A scope of only a load time narrows nothing: no line, the run's own flags. */
  assert.deepEqual(scopeFor({ slug: "x", saved: { routes: null, flags: ["--load-seconds", "90"] } }), { routes: null, flags: ["--load-seconds", "90"], line: null });
});

test("other pages and --whole-page drop the narrowing flags and keep the load time", () => {
  const saved = { routes: "/scan", flags: ["--skip", "Settings", "--load-seconds", "90"] };
  const other = scopeFor({ slug: "x", saved, routes: "/settings", flags: ["--load-seconds", "150"] });
  assert.deepEqual([other.routes, other.flags], ["/settings", ["--load-seconds", "150"]]);
  const whole = scopeFor({ slug: "x", saved, wholePage: true });
  assert.deepEqual([whole.routes, whole.flags], ["/scan", ["--load-seconds", "90"]]);
  assert.match(whole.line, /without its narrowing flags/);
});

test("without a canvas, the last run's narrowing flags for the same pages still hold beside a load time given now", () => {
  const canvasDir = scratch();
  recordSnapRun(canvasDir, "product", { ready: true, route: null, explorer: { flags: ["--depth", "1", "--load-seconds", "60"], routes: null } });
  const out = rememberedExplorer({ canvasDir, slugs: ["product"], routes: null, patience: ["--load-seconds", "150"] });
  assert.deepEqual(out.flags, ["--depth", "1", "--load-seconds", "150"]);
  assert.match(out.line, /used again: --depth 1 --load-seconds 150 /);
  /* A last run given only a load time: the new one is used, with nothing to say. */
  recordSnapRun(canvasDir, "plain", { ready: true, route: null, explorer: { flags: ["--load-seconds", "60"], routes: null } });
  assert.deepEqual(rememberedExplorer({ canvasDir, slugs: ["plain"], routes: null, patience: ["--load-seconds", "150"] }), { flags: ["--load-seconds", "150"], line: null });
  /* No record: the load time given now. */
  assert.deepEqual(rememberedExplorer({ canvasDir, slugs: ["never"], routes: null, patience: ["--load-seconds", "150"] }), { flags: ["--load-seconds", "150"], line: null });
  /* Without one given, as before. */
  assert.deepEqual(rememberedExplorer({ canvasDir, slugs: ["product"], routes: null }).flags, ["--depth", "1", "--load-seconds", "60"]);
});
