/**
 * What keeps an explorer run visible and bounded (`explore-watch.mjs`), and what a run's start does with browsers earlier runs
 * left (`leftoverBrowsers` in `browser-lifecycle.mjs`). No browser and no app: the clock is short and the process table is given.
 *
 *   node --test tool/tests/explore-watch.test.mjs
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { keyOfProject, leftoverBrowsers, readMark, runMark, RUN_MARK } from "../browser-lifecycle.mjs";
import { capOf, DEFAULT_CAP_SECONDS, keptInProgress, keptStates, pageDone, spoken, watchRun } from "../explore-watch.mjs";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/* ------------------------------------------------------------------ the time cap */

test("a bounded run has a ten-minute cap; --max-seconds sets it for any run; an open run has none", () => {
  assert.equal(capOf(["--canvas", "x"]), null);
  for (const bound of ["--depth", "--presses", "--per-page"]) assert.deepEqual(capOf(["--canvas", "x", bound, "3"]), { ms: DEFAULT_CAP_SECONDS * 1000, given: false });
  assert.deepEqual(capOf(["--canvas", "x", "--max-seconds", "90"]), { ms: 90_000, given: true });
  assert.deepEqual(capOf(["--depth", "1", "--max-seconds", "nonsense"]), { ms: DEFAULT_CAP_SECONDS * 1000, given: false }, "an unreadable value keeps the default");
  assert.equal(spoken(45_000), "45s");
  assert.equal(spoken(125_000), "2m 05s");
});

test("the watch stops the run once at its cap, and never after it was stopped", async () => {
  const stops = [];
  watchRun({ capMs: 60, everyMs: 10_000, check: async () => ({ problem: null }), onStop: (reason) => stops.push(reason) });
  await sleep(150);
  assert.deepEqual(stops, [{ kind: "cap" }]);
  const quiet = [];
  const watch = watchRun({ capMs: 60, everyMs: 10_000, check: async () => ({ problem: null }), onStop: (reason) => quiet.push(reason) });
  watch.stop();
  await sleep(150);
  assert.deepEqual(quiet, [], "a run that finished is not stopped");
});

/* ------------------------------------------------------------------ memory and the quiet line */

test("a memory problem found while the run works stops it with the check's own line", async () => {
  const stops = [];
  let looks = 0;
  watchRun({ everyMs: 30, check: async () => (++looks >= 2 ? { problem: "http://localhost:3100 is served by pid 1 (`next-server`), which holds 9 GB of memory" } : { problem: null }), onStop: (reason) => stops.push(reason), say: () => undefined });
  await sleep(200);
  assert.equal(stops.length, 1);
  assert.equal(stops[0].kind, "memory");
  assert.match(stops[0].problem, /holds 9 GB/);
});

test("a look with no state kept since the last one says the run is still working; a look after a kept state says nothing", async () => {
  const said = [];
  const watch = watchRun({ everyMs: 10_000, check: async () => ({ problem: null, server: { bytes: 2.4 * 1024 ** 3 } }), quietLine: (health, since) => `still working, ${health.server.bytes > 0 ? "server known" : ""}, ${since >= 0}`, onStop: () => undefined, say: (line) => said.push(line) });
  await watch.look();
  assert.deepEqual(said, ["still working, server known, true"]);
  const list = keptStates({ shown: "/camera", perPage: 12, startedAt: Date.now(), say: () => undefined });
  list.push({ id: "camera", label: "Camera" });
  await watch.look();
  assert.equal(said.length, 1, "a state was kept since the last look");
  await watch.look();
  assert.equal(said.length, 2, "and none since this one");
  watch.stop();
  pageDone("/camera");
});

/* ------------------------------------------------------------------ the kept-state lines */

test("each kept state is one line, in order; copies are plain arrays that say nothing; a finished page is no longer in progress", () => {
  const said = [];
  const list = keptStates({ shown: "/camera (phone)", perPage: 12, startedAt: Date.now() - 65_000, say: (line) => said.push(line) });
  list.push({ id: "a", label: "Camera" });
  list.push({ id: "b", label: "After pressing Record" }, { id: "c" });
  assert.deepEqual(
    said.map((line) => line.replace(/\(\d+m \d+s in\)$/, "(t in)")),
    ["  kept /camera (phone) state 1 of at most 12: Camera (t in)", "  kept /camera (phone) state 2 of at most 12: After pressing Record (t in)", "  kept /camera (phone) state 3 of at most 12: c (t in)"],
  );
  const copy = list.filter(() => true);
  assert.equal(Object.getPrototypeOf(copy), Array.prototype);
  copy.push({ id: "d" });
  list.splice(1, 1);
  assert.equal(said.length, 3, "only the page's own list speaks, and only on push");
  assert.ok(Array.isArray(list) && JSON.stringify(list) === JSON.stringify([{ id: "a", label: "Camera" }, { id: "c" }]));
  assert.deepEqual(keptInProgress().find((one) => one.shown === "/camera (phone)"), { shown: "/camera (phone)", count: 2 });
  pageDone("/camera (phone)");
  assert.equal(keptInProgress().find((one) => one.shown === "/camera (phone)"), undefined);
});

/* ------------------------------------------------------------------ browsers earlier runs left */

const KEY = keyOfProject("/projects/shop");
const row = (pid, { ppid = 1, pgid = pid, mark = null, pipe = true, name = "chrome-headless-shell" } = {}) => ({ pid, ppid, pgid, command: `/x/${name} ${pipe ? "--remote-debugging-pipe" : ""} ${mark ?? ""} --user-data-dir=/nowhere`.trim() });
const helper = (pid, pgid) => ({ pid, ppid: pgid, pgid, command: "/x/chrome-headless-shell --type=renderer" });

test("the mark names the tool and the project, and reads back", () => {
  assert.match(runMark(4242), new RegExp(`^${RUN_MARK}4242`));
  assert.deepEqual(readMark(`chrome --remote-debugging-pipe ${RUN_MARK}17:${KEY} --x`), { tool: 17, project: KEY });
  assert.deepEqual(readMark(`chrome ${RUN_MARK}17`), { tool: 17, project: null });
  assert.equal(readMark("chrome --remote-debugging-pipe"), null);
  assert.equal(keyOfProject("/projects/shop"), KEY);
  assert.notEqual(keyOfProject("/projects/other"), KEY);
});

test("a run's start ends this project's browsers whose tool is gone, names the rest, and never ends what it cannot place", () => {
  const table = [
    row(100, { mark: `${RUN_MARK}11:${KEY}` }), // ours, tool 11 gone: ended
    helper(101, 100),
    helper(102, 100),
    row(200, { mark: `${RUN_MARK}12:${KEY}`, ppid: 12 }), // ours, tool 12 at work: named as running
    row(300, { mark: `${RUN_MARK}13:000000000000` }), // another project's, tool gone: orphaned, named only
    row(400), // no mark, orphaned: named only
    helper(401, 400),
    row(500, { ppid: 77 }), // no mark, its driver alive (a test runner, a person's tool): not ours to name
    row(600, { pipe: false, mark: `${RUN_MARK}11:${KEY}` }), // not a Playwright browser: never touched
    row(700, { pgid: 100, mark: `${RUN_MARK}11:${KEY}` }), // not a group leader: the group kill covers it
    { pid: 800, ppid: 1, pgid: 800, command: "/bin/sh -c g=\"$1\" ... grep -q -e '--remote-debugging-pipe' canvas-watchdog 400 /tmp/x" }, // a watchdog: never a browser
  ];
  const alive = (pid) => pid === 12;
  const killed = [];
  const found = leftoverBrowsers({ reap: true, project: KEY, table, alive, kill: (pid) => killed.push(pid), commandNow: (pid) => table.find((one) => one.pid === pid)?.command ?? "", self: 999 });
  assert.deepEqual(killed, [100]);
  assert.deepEqual(found.ended, [{ pid: 100, tool: 11, processes: 4 }]);
  assert.deepEqual(found.running, [{ pid: 200, tool: 12 }]);
  assert.deepEqual(found.unknown.map((one) => one.pid), [300, 400]);
  assert.match(found.lines[0], /^ended 1 browser\(s\) an earlier canvas run of this project left behind \(pid 100, 4 process\(es\) in all\)/);
  assert.match(found.lines[1], /another canvas run of this project is at work \(tool pid 12\)/);
  assert.match(found.lines[2], /^note: 2 headless browser\(s\) \(3 process\(es\)\) are running with nothing left to drive them.*left alone: pid 300, 400/);
});

test("a browser whose pid was recycled between the look and the kill is not killed; without a project nothing is ever ended", () => {
  const table = [row(100, { mark: `${RUN_MARK}11:${KEY}` })];
  const killed = [];
  const found = leftoverBrowsers({ reap: true, project: KEY, table, alive: () => false, kill: (pid) => killed.push(pid), commandNow: () => "/usr/bin/some-other-program" });
  assert.deepEqual(killed, []);
  assert.deepEqual(found.ended, []);
  const unnamed = leftoverBrowsers({ reap: true, project: null, table, alive: () => false, kill: (pid) => killed.push(pid), commandNow: () => table[0].command });
  assert.deepEqual(killed, []);
  assert.deepEqual(unnamed.unknown.map((one) => one.pid), [100], "named, not ended");
  assert.deepEqual(leftoverBrowsers({ table: null }).lines, [], "no process table (Windows): nothing found");
});
