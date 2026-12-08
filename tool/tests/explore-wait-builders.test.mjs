/**
 * The designer's wait for its builders (explore-map.mjs --wait-builders): it returns once every waited builder said done
 * (--builder-done) under the current go, pass or fail; a look record alone never ends it.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

const TOOL = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "explore-map.mjs");
const made = [];
after(() => made.forEach((dir) => rmSync(dir, { recursive: true, force: true })));
const project = () => {
  const root = mkdtempSync(path.join(tmpdir(), "wait-builders-"));
  made.push(root);
  const canvas = path.join(root, "design-canvas");
  mkdirSync(path.join(canvas, "project", "explore", "home"), { recursive: true });
  mkdirSync(path.join(canvas, "rounds", "home"), { recursive: true });
  writeFileSync(path.join(canvas, "project", "explore", "home", "directions.json"), JSON.stringify({ directions: [{ id: "1-a" }, { id: "2-b" }] }));
  writeFileSync(path.join(canvas, "rounds", "explore-home.go.json"), JSON.stringify({ go: { at: "2026-12-01T00:00:00.000Z" } }));
  const done = (id, verdict, at = new Date(Date.now() - 60_000).toISOString(), why = null) =>
    writeFileSync(path.join(canvas, "rounds", "home", `builder-${id}.done.json`), JSON.stringify({ at, verdict, why }));
  const look = (id, verdict, at = new Date(Date.now() - 60_000).toISOString()) => writeFileSync(path.join(canvas, "rounds", "home", `look-${id}.last.json`), JSON.stringify({ at, verdict }));
  return { root, canvas, done, look };
};
const wait = (root, ...args) => spawnSync(process.execPath, [TOOL, "--canvas", "home", "--wait-builders", "--most", "1", ...args, "--project", root], { cwd: root, encoding: "utf8" });

test("every builder done with a pass returns at once; a done fail is named with its reason once all are done; otherwise still building", () => {
  const { root, canvas, done, look } = project();
  done("1-a", "pass");
  done("2-b", "pass");
  const all = wait(root);
  assert.equal(all.status, 0, all.stderr);
  assert.match(all.stdout, /every builder said done with LOOK PASS: 1-a, 2-b/);

  done("2-b", "fail", undefined, "the chart has no data");
  const failed = wait(root);
  assert.equal(failed.status, 1);
  assert.match(failed.stdout, /passed: 1-a\./);
  assert.match(failed.stdout, /2-b said done on LOOK FAIL: the chart has no data/);

  rmSync(path.join(canvas, "rounds", "home", "builder-2-b.done.json"));
  look("2-b", "fail");
  const still = wait(root);
  assert.equal(still.status, 3, "a look fail without a done record is a builder still fixing");
  assert.match(still.stdout, /still building/);
});

test("--since now waits for a done record after the builder was sent back, not the earlier one", () => {
  const { root, done } = project();
  done("1-a", "pass");
  done("2-b", "pass");
  const sent = wait(root, "--since", "now");
  assert.equal(sent.status, 3, "an earlier done does not end a wait begun after sending a builder back");
  const later = new Date(Date.now() + 60_000).toISOString();
  done("1-a", "pass", later);
  done("2-b", "pass", later);
  const back = wait(root, "--since", "now");
  assert.equal(back.status, 0, back.stdout + back.stderr);
});

test("--direction waits for the builders sent back only; the others keep their done record", () => {
  const { root, done } = project();
  done("1-a", "pass", new Date(Date.now() + 60_000).toISOString());
  const one = wait(root, "--direction", "1-a", "--since", "now");
  assert.equal(one.status, 0, one.stdout + one.stderr);
  const bad = spawnSync(process.execPath, [TOOL, "--canvas", "home", "--wait-builders", "--direction", "9-z", "--project", root], { cwd: root, encoding: "utf8" });
  assert.equal(bad.status, 2);
});
