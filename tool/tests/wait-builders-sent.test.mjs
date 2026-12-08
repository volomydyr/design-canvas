/**
 * The designer's wait for its builders (explore-map.mjs --wait-builders) against each builder's last start (written by --brief)
 * and its done record (written by --builder-done):
 *   - a builder that said done before the wait is reported at once, pass or fail, without --since and with a --since that is
 *     past its grace;
 *   - a builder sent back (a new start after its old done record) is waited for until it says done again;
 *   - --since now never waits long for a builder that is not running: a done record from before the wait counts after the grace;
 *   - a wait begun right after another continues it, so two waits in a row answer as one wait over both;
 *   - --brief records the builder's start.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

import { builderDoneFile, builderStartFile, builderWaitState, WAIT_GRACE_MS, WAIT_SILENT_MS } from "../explore-map.mjs";

const TOOL = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "explore-map.mjs");
const GO = "2026-12-01T00:00:00.000Z";
const made = [];
after(() => made.forEach((dir) => rmSync(dir, { recursive: true, force: true })));
const iso = (ms) => new Date(ms).toISOString();

function project() {
  const root = mkdtempSync(path.join(tmpdir(), "wait-sent-"));
  made.push(root);
  const canvas = path.join(root, "design-canvas");
  mkdirSync(path.join(canvas, "project", "explore", "home"), { recursive: true });
  mkdirSync(path.join(canvas, "rounds", "home"), { recursive: true });
  writeFileSync(path.join(canvas, "project", "explore", "home", "directions.json"), JSON.stringify({ directions: [{ id: "1-a" }, { id: "2-b" }] }));
  writeFileSync(path.join(canvas, "rounds", "explore-home.go.json"), JSON.stringify({ go: { at: GO } }));
  const done = (id, at, verdict) => writeFileSync(builderDoneFile(canvas, "home", id), JSON.stringify({ at: iso(at), verdict }));
  const start = (id, at) => writeFileSync(builderStartFile(canvas, "home", id), JSON.stringify({ at: iso(at) }));
  return { root, canvas, done, start };
}

function wait(root, ...args) {
  const began = Date.now();
  const out = spawnSync(process.execPath, [TOOL, "--canvas", "home", "--wait-builders", "--most", "1", ...args, "--project", root], { cwd: root, encoding: "utf8" });
  return { ...out, seconds: (Date.now() - began) / 1000 };
}

test("the state of one direction: a done record after the builder's start counts, an older one does not", () => {
  const now = Date.parse("2026-12-01T12:00:00.000Z");
  const goTime = Date.parse(GO);
  const start = now - 300_000;
  assert.equal(builderWaitState({ start, goTime, done: { at: iso(now - 120_000), verdict: "pass" }, now }), "pass");
  assert.equal(builderWaitState({ start, goTime, done: { at: iso(now - 1_000), verdict: "fail" }, now }), "fail", "a done fail is final at once");
  assert.equal(builderWaitState({ start: now - 5_000, goTime, done: { at: iso(now - 120_000), verdict: "fail" }, now }), "building", "sent back: its old done record is not its result");
  assert.equal(builderWaitState({ start, goTime, done: { at: iso(now - 60_000), verdict: "again" }, now }), "building");
  assert.equal(builderWaitState({ start, goTime, done: { at: iso(now - 120_000), verdict: "fail" }, anchor: now, now }), "building", "--since now gives a sent-back builder its grace");
  assert.equal(builderWaitState({ start, goTime, done: { at: iso(now - 120_000), verdict: "fail" }, anchor: now - WAIT_GRACE_MS - 1, now }), "fail", "after the grace the done record counts");
  assert.equal(builderWaitState({ goTime, done: { at: iso(goTime - 1), verdict: "pass" }, now }), "building", "a done record from before the go");
  assert.equal(builderWaitState({ start, goTime, activity: now - WAIT_SILENT_MS - 1, waited: now - WAIT_SILENT_MS - 1, now }), "building", "the start is newer than the cap");
  assert.equal(builderWaitState({ start: now - WAIT_SILENT_MS - 2, goTime, activity: now - WAIT_SILENT_MS - 1, waited: now - WAIT_SILENT_MS - 1, now }), "silent");
});

test("builders that said done before the wait are reported at once, pass and fail, without --since", () => {
  const { root, done, start } = project();
  const now = Date.now();
  for (const id of ["1-a", "2-b"]) start(id, now - 300_000);
  done("1-a", now - 120_000, "pass");
  done("2-b", now - 100_000, "pass");
  const passed = wait(root);
  assert.equal(passed.status, 0, passed.stdout + passed.stderr);
  assert.ok(passed.seconds < 4, `reported after ${passed.seconds} s`);
  done("2-b", now - 100_000, "fail");
  const failed = wait(root);
  assert.equal(failed.status, 1, failed.stdout + failed.stderr);
  assert.match(failed.stdout, /2-b said done on LOOK FAIL/);
  assert.match(failed.stdout, /in one call \(--direction <id>,<id> --since now\), never two waits in a row/);
  assert.ok(failed.seconds < 4, `reported after ${failed.seconds} s`);
});

test("with --since: at once once its grace has passed or when the wait continues the one before it; a fresh --since now gives the grace", () => {
  const { root, canvas, done, start } = project();
  const now = Date.now();
  for (const id of ["1-a", "2-b"]) start(id, now - 300_000);
  done("1-a", now - 120_000, "pass");
  done("2-b", now - 100_000, "fail");
  const old = wait(root, "--direction", "2-b", "--since", iso(now - WAIT_GRACE_MS - 10_000));
  assert.equal(old.status, 1, old.stdout + old.stderr);
  assert.ok(old.seconds < 4, `reported after ${old.seconds} s`);
  rmSync(path.join(canvas, "rounds", "home", "wait-builders.json"), { force: true });
  const fresh = wait(root, "--direction", "1-a", "--since", "now");
  assert.equal(fresh.status, 3, "a done record from before a fresh --since now waits for a possible new start");
  const chained = wait(root, "--direction", "1-a", "--since", "now");
  assert.equal(chained.status, 3, "the chain keeps the first wait's anchor, still inside its grace");
});

test("a builder sent back is waited for until it says done again, with and without --since now", () => {
  const { root, done, start } = project();
  const now = Date.now();
  start("1-a", now - 300_000);
  done("1-a", now - 120_000, "fail");
  start("1-a", now - 5_000);
  const plain = wait(root, "--direction", "1-a");
  assert.equal(plain.status, 3, plain.stdout + plain.stderr);
  assert.match(plain.stdout, /still building/);
  const since = wait(root, "--direction", "1-a", "--since", "now");
  assert.equal(since.status, 3, since.stdout + since.stderr);
  done("1-a", Date.now(), "pass");
  const back = wait(root, "--direction", "1-a", "--since", "now");
  assert.equal(back.status, 0, back.stdout + back.stderr);
});

test("two waits in a row answer as one wait begun when the first began", () => {
  const { root, canvas, done, start } = project();
  const now = Date.now();
  for (const id of ["1-a", "2-b"]) start(id, now - 300_000);
  /* 1-a is still building (sent back); 2-b says done while the first wait runs. */
  start("1-a", now - 2_000);
  done("1-a", now - 120_000, "fail");
  done("2-b", now - 120_000, "fail");
  const first = wait(root, "--direction", "1-a", "--since", "now");
  assert.equal(first.status, 3, first.stdout + first.stderr);
  const record = JSON.parse(readFileSync(path.join(canvas, "rounds", "home", "wait-builders.json"), "utf8"));
  assert.ok(record.ended, "the wait records when it ended");
  const firstBegan = Date.parse(record.began);
  done("2-b", firstBegan + 500, "pass");
  const second = wait(root, "--direction", "2-b", "--since", "now");
  assert.equal(second.status, 0, `the done came after the first wait began: ${second.stdout}${second.stderr}`);
  assert.ok(second.seconds < 4, `reported after ${second.seconds} s`);
  const one = wait(root, "--direction", "2-b", "--since", iso(firstBegan));
  assert.equal(one.status, second.status, "one wait from the same moment gives the same answer");
  rmSync(path.join(canvas, "rounds", "home", "wait-builders.json"), { force: true });
  const unchained = wait(root, "--direction", "2-b", "--since", "now");
  assert.equal(unchained.status, 3, "without the chain the same done record is older than a fresh --since now");
});

test("--brief records the builder's start", async () => {
  const { DIRECTIONS, MAP, project: fixture, run, write } = await import("./directions-fixture.mjs");
  const root = fixture({ map: MAP, directions: DIRECTIONS });
  assert.equal(run(root, "--from-directions").status, 0);
  write(root, "design-canvas/evidence/tasks/base.md", "Each direction owns src/looks/<name>.tsx and src/looks/<name>.css.\nIt is switched on by the look switch.\n");
  assert.equal(run(root, "--print").status, 0);
  assert.equal(run(root, "--go").status, 0);
  write(root, "design-canvas/evidence/tasks/inventory.md", "## The Tasks Page\n- the count of open tasks (lib/tasks.ts)\n");
  write(root, "design-canvas/evidence/tasks/references/start/notes.md", "Listly leads with the add button.\n");
  const file = builderStartFile(path.join(root, "design-canvas"), "tasks", "1-header-sheet");
  assert.equal(existsSync(file), false);
  const before = Date.now();
  const out = run(root, "--brief", "1-header-sheet");
  assert.equal(out.status, 0, out.stderr);
  const at = Date.parse(JSON.parse(readFileSync(file, "utf8")).at);
  assert.ok(at >= before - 1000 && at <= Date.now() + 1000);
  assert.match(out.stdout, /--builder-done 1-header-sheet --verdict pass/, "the brief ends with the builder's done step");
  assert.equal(run(root, "--brief", "no-such-direction").status, 1);
  assert.equal(existsSync(builderStartFile(path.join(root, "design-canvas"), "tasks", "no-such-direction")), false, "a refused brief records no start");
});
