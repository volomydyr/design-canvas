/**
 * A builder closes with explore-map.mjs --builder-done, and the designer's wait (--wait-builders) ends only on that record:
 *   - a LOOK FAIL along the way does not end the wait while the builder goes on to pass;
 *   - the wait returns on a done pass and on a done fail;
 *   - a pass the last look did not give is refused;
 *   - a builder silent past the cap is reported as stopped without saying done.
 * Stub records only: no browser, no app.
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

import { builderDoneFile, builderDoneProblem, builderStartFile, builderWaitFile, WAIT_SILENT_MS } from "../explore-map.mjs";

const TOOL = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "explore-map.mjs");
const GO = "2026-12-01T00:00:00.000Z";
const made = [];
after(() => made.forEach((dir) => rmSync(dir, { recursive: true, force: true })));
const iso = (ms) => new Date(ms).toISOString();

function project() {
  const root = mkdtempSync(path.join(tmpdir(), "r32-done-"));
  made.push(root);
  const canvas = path.join(root, "design-canvas");
  mkdirSync(path.join(canvas, "project", "explore", "home"), { recursive: true });
  mkdirSync(path.join(canvas, "rounds", "home"), { recursive: true });
  writeFileSync(path.join(canvas, "project", "explore", "home", "directions.json"), JSON.stringify({ directions: [{ id: "1-a" }, { id: "2-b" }] }));
  writeFileSync(path.join(canvas, "rounds", "explore-home.go.json"), JSON.stringify({ go: { at: GO } }));
  const look = (id, at, verdict) => writeFileSync(path.join(canvas, "rounds", "home", `look-${id}.last.json`), JSON.stringify({ at: iso(at), verdict }));
  const start = (id, at) => writeFileSync(builderStartFile(canvas, "home", id), JSON.stringify({ at: iso(at) }));
  const tool = (...args) => spawnSync(process.execPath, [TOOL, "--canvas", "home", ...args, "--project", root], { cwd: root, encoding: "utf8" });
  return { root, canvas, look, start, tool };
}

test("a pass is refused unless the last look passed after the builder's start", () => {
  const now = Date.parse("2026-12-01T12:00:00.000Z");
  const goTime = Date.parse(GO);
  const start = now - 300_000;
  assert.equal(builderDoneProblem({ verdict: "pass", look: { at: iso(now - 1_000), verdict: "pass" }, start, goTime }), null);
  assert.match(builderDoneProblem({ verdict: "pass", look: { at: iso(now - 1_000), verdict: "fail" }, start, goTime }), /LOOK FAIL, not LOOK PASS/);
  assert.match(builderDoneProblem({ verdict: "pass", look: { at: iso(start - 1_000), verdict: "pass" }, start, goTime }), /older than this builder's start/);
  assert.match(builderDoneProblem({ verdict: "pass", look: null, start, goTime }), /no look run is recorded/);
  assert.equal(builderDoneProblem({ verdict: "fail", look: null, start, goTime }), null, "a fail is always accepted");
  assert.match(builderDoneProblem({ verdict: "maybe", start, goTime }), /pass or fail/);
});

test("--builder-done refuses a false pass and records a true one or a fail", () => {
  const { canvas, look, start, tool } = project();
  const now = Date.now();
  start("1-a", now - 60_000);
  look("1-a", now - 1_000, "fail");
  const refused = tool("--builder-done", "1-a", "--verdict", "pass");
  assert.equal(refused.status, 1, refused.stdout + refused.stderr);
  assert.match(refused.stderr, /refused: the last look ended on LOOK FAIL/);
  assert.equal(existsSync(builderDoneFile(canvas, "home", "1-a")), false, "a refused pass writes no done record");

  look("1-a", now - 120_000, "pass");
  assert.equal(tool("--builder-done", "1-a", "--verdict", "pass").status, 1, "a pass from before the builder's start is refused");

  const failed = tool("--builder-done", "1-a", "--verdict", "fail", "--why", "the chart page cannot open");
  assert.equal(failed.status, 0, failed.stderr);
  assert.match(failed.stdout, /BUILDER DONE \(1-a: LOOK FAIL, the chart page cannot open\)/);
  assert.equal(JSON.parse(readFileSync(builderDoneFile(canvas, "home", "1-a"), "utf8")).why, "the chart page cannot open");

  look("1-a", Date.now(), "pass");
  const passed = tool("--builder-done", "1-a", "--verdict", "pass");
  assert.equal(passed.status, 0, passed.stderr);
  assert.equal(JSON.parse(readFileSync(builderDoneFile(canvas, "home", "1-a"), "utf8")).verdict, "pass");

  assert.equal(tool("--builder-done", "9-z", "--verdict", "fail").status, 2, "an unknown direction is refused");
});

test("the wait does not return on a LOOK FAIL while the builder fixes, and returns on its done pass", async () => {
  const { root, look, start, tool } = project();
  const now = Date.now();
  start("1-a", now - 60_000);
  look("1-a", now - 30_000, "fail");
  const child = spawn(process.execPath, [TOOL, "--canvas", "home", "--wait-builders", "--direction", "1-a", "--most", "30", "--project", root], { cwd: root });
  let out = "";
  child.stdout.on("data", (chunk) => (out += chunk));
  const ended = new Promise((done) => child.on("exit", (code) => done({ code, at: Date.now() })));
  await new Promise((done) => setTimeout(done, 6_500));
  assert.equal(child.exitCode, null, `the wait ended on the intermediate fail: ${out}`);
  look("1-a", Date.now(), "pass");
  const doneAt = Date.now();
  assert.equal(tool("--builder-done", "1-a", "--verdict", "pass").status, 0);
  const result = await ended;
  assert.equal(result.code, 0, out);
  assert.ok(result.at >= doneAt);
  assert.match(out, /every builder said done with LOOK PASS: 1-a/);
});

test("the wait returns on done pass and done fail together, naming each", () => {
  const { root, look, start, tool } = project();
  const now = Date.now();
  for (const id of ["1-a", "2-b"]) start(id, now - 60_000);
  look("1-a", now - 1_000, "pass");
  look("2-b", now - 1_000, "fail");
  assert.equal(tool("--builder-done", "1-a", "--verdict", "pass").status, 0);
  assert.equal(tool("--builder-done", "2-b", "--verdict", "fail", "--why", "a total is cut off").status, 0);
  const waited = tool("--wait-builders", "--most", "1");
  assert.equal(waited.status, 1, waited.stdout + waited.stderr);
  assert.match(waited.stdout, /passed: 1-a\./);
  assert.match(waited.stdout, /2-b said done on LOOK FAIL: a total is cut off\./);
});

test("a builder silent past the cap is reported as stopped without saying done", () => {
  const { root, canvas, look, start, tool } = project();
  const now = Date.now();
  const old = now - WAIT_SILENT_MS - 60_000;
  start("1-a", old);
  look("1-a", old, "fail");
  /* The fail record's file is written now; its age as activity comes from the file, so set it back. */
  utimesSync(path.join(canvas, "rounds", "home", "look-1-a.last.json"), old / 1000, old / 1000);
  /* A wait that continues one begun before the cap, so the cap is counted from that first wait. */
  writeFileSync(builderWaitFile(canvas, "home"), JSON.stringify({ began: iso(old), anchor: null, ended: iso(Date.now() - 1_000) }));
  const waited = tool("--wait-builders", "--direction", "1-a", "--most", "1");
  assert.equal(waited.status, 1, waited.stdout + waited.stderr);
  assert.match(waited.stdout, /1-a stopped without saying done: no done record, no look and no change to its files for 10 min \(its last look: LOOK FAIL\)/);
});
