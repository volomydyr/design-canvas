/**
 * The agent's state file (`design-canvas/rounds/<slug>/agent.json`, tool/agent-status.mjs): who writes what when, how it is read
 * (defensively: missing or unreadable is not working), and what the canvas server answers the page. Plain node, no browser.
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const SKILL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const status = await import(pathToFileURL(path.join(SKILL, "tool", "agent-status.mjs")).href);
const { agentFile, agentSession, endRun, finishWork, isWorking, readAgent, reportStep, sessionState, startWork, statusFor, STOPPED_STEP, CHECKING_STEP } = status;

const folder = () => {
  const dir = mkdtempSync(path.join(tmpdir(), "canvas-agent-"));
  return { canvasDir: path.join(dir, "design-canvas"), remove: () => rmSync(dir, { recursive: true, force: true }) };
};

test("no file, an unreadable one, a malformed one or a bad slug is not working", () => {
  const { canvasDir, remove } = folder();
  try {
    assert.equal(readAgent(canvasDir, "trips"), null);
    assert.equal(statusFor(canvasDir, "trips").working, false);
    mkdirSync(path.dirname(agentFile(canvasDir, "trips")), { recursive: true });
    writeFileSync(agentFile(canvasDir, "trips"), "{ half");
    assert.equal(readAgent(canvasDir, "trips"), null);
    assert.deepEqual(statusFor(canvasDir, "trips"), { working: false, listening: false, startedAt: null, finishedAt: null, step: null, queued: 0, late: null, sessionEndedAt: null, questions: null });
    writeFileSync(agentFile(canvasDir, "trips"), JSON.stringify({ startedAt: "yesterday", step: { text: 5 } }));
    assert.deepEqual(readAgent(canvasDir, "trips"), { startedAt: null, finishedAt: null, step: null });
    assert.equal(isWorking(readAgent(canvasDir, "trips")), false);
    assert.equal(readAgent(canvasDir, "../escape"), null);
    assert.equal(statusFor(canvasDir, "../escape").working, false);
    assert.equal(startWork(canvasDir, "../escape", { fresh: true }), false, "a bad slug writes nothing");
  } finally {
    remove();
  }
});

test("a waiter's take starts a new run; a round tool starts only when no work is recorded", () => {
  const { canvasDir, remove } = folder();
  try {
    assert.equal(startWork(canvasDir, "trips", { at: "2026-11-19T14:02:00Z" }), true);
    assert.equal(statusFor(canvasDir, "trips").working, true);
    assert.equal(statusFor(canvasDir, "trips").startedAt, "2026-11-19T14:02:00.000Z");
    /* A round tool inside the work keeps the time the work began. */
    assert.equal(startWork(canvasDir, "trips", { at: "2026-11-19T14:05:00Z" }), false);
    reportStep(canvasDir, "trips", { text: "Capturing screens", done: 12, total: 40, at: "2026-11-19T14:06:00Z" });
    assert.deepEqual(statusFor(canvasDir, "trips"), {
      working: true,
      listening: false,
      startedAt: "2026-11-19T14:02:00.000Z",
      finishedAt: null,
      step: { text: "Capturing screens", done: 12, total: 40, at: "2026-11-19T14:06:00.000Z" },
      queued: 0,
      late: null,
      sessionEndedAt: null,
      questions: null,
    });
    /* A fresh take (the waiter waking its session) begins again. */
    assert.equal(startWork(canvasDir, "trips", { at: "2026-11-19T14:09:00Z", fresh: true }), true);
    assert.equal(readAgent(canvasDir, "trips").startedAt, "2026-11-19T14:09:00.000Z");
    assert.equal(readAgent(canvasDir, "trips").step, null);
  } finally {
    remove();
  }
});

test("the end: a finish ends the work and keeps when it began; a finish with no work writes nothing", () => {
  const { canvasDir, remove } = folder();
  try {
    assert.equal(finishWork(canvasDir, "trips"), false);
    assert.equal(readAgent(canvasDir, "trips"), null, "nothing written");
    startWork(canvasDir, "trips", { at: "2026-11-19T14:02:00Z" });
    assert.equal(finishWork(canvasDir, "trips", { at: "2026-11-19T14:20:00Z" }), true);
    const after = statusFor(canvasDir, "trips");
    assert.equal(after.working, false);
    assert.equal(after.finishedAt, "2026-11-19T14:20:00.000Z");
    assert.equal(after.step, null, "a finished state shows no step");
    /* A step reported with no work and no start leaves it finished (the drain). */
    assert.equal(reportStep(canvasDir, "trips", { text: "Updating your comments", start: false }), false);
    assert.equal(statusFor(canvasDir, "trips").working, false);
    /* A waiter that ends the work and takes the next Send in the same millisecond still reads as working. */
    startWork(canvasDir, "trips", { at: "2026-11-19T15:00:00Z", fresh: true });
    finishWork(canvasDir, "trips", { at: "2026-11-19T15:10:00Z" });
    startWork(canvasDir, "trips", { at: "2026-11-19T15:10:00Z", fresh: true });
    assert.equal(statusFor(canvasDir, "trips").working, true);
    assert.ok(Date.parse(readAgent(canvasDir, "trips").startedAt) > Date.parse(readAgent(canvasDir, "trips").finishedAt));
  } finally {
    remove();
  }
});

test("a round's exit: 0 ends the work, 3 is checking, anything else is a stopped run that stays working", () => {
  const { canvasDir, remove } = folder();
  try {
    reportStep(canvasDir, "trips", { text: "Capturing screens" });
    endRun(canvasDir, ["trips"], 1);
    assert.equal(statusFor(canvasDir, "trips").working, true);
    assert.equal(statusFor(canvasDir, "trips").step.text, STOPPED_STEP);
    endRun(canvasDir, ["trips"], 3);
    assert.equal(statusFor(canvasDir, "trips").step.text, CHECKING_STEP);
    endRun(canvasDir, ["trips"], 0);
    assert.equal(statusFor(canvasDir, "trips").working, false);
    /* With no work recorded, a failed run does not start any. */
    endRun(canvasDir, ["trips"], 1);
    assert.equal(statusFor(canvasDir, "trips").working, false);
  } finally {
    remove();
  }
});

test("reportRun: one call at a tool's start, its exit code read at the end, in a real process", () => {
  const { canvasDir, remove } = folder();
  try {
    const script = (code) =>
      `const s = await import(${JSON.stringify(pathToFileURL(path.join(SKILL, "tool", "agent-status.mjs")).href)});` +
      `s.reportRun({ canvasDir: ${JSON.stringify(canvasDir)}, slugs: ["trips", "../bad"], step: "Exploring the app" });` +
      `const now = s.statusFor(${JSON.stringify(canvasDir)}, "trips"); if (!now.working || now.step.text !== "Exploring the app") process.exit(9);` +
      `process.exitCode = ${code};`;
    const run = (code) => spawnSync(process.execPath, ["--input-type=module", "-e", script(code)], { encoding: "utf8" });
    assert.equal(run(1).status, 1, "the tool's own exit is kept");
    assert.equal(statusFor(canvasDir, "trips").step.text, STOPPED_STEP);
    assert.equal(run(0).status, 0);
    assert.equal(statusFor(canvasDir, "trips").working, false);
  } finally {
    remove();
  }
});

test("queued: the comments a Send carried after the work began and no tool has worked yet", () => {
  const { canvasDir, remove } = folder();
  try {
    startWork(canvasDir, "trips", { at: "2026-11-19T14:02:00Z" });
    mkdirSync(path.join(canvasDir, "comments"), { recursive: true });
    const record = (id, handedOffAt, consumedAt = null) => ({ id, note: "x", handedOffAt, consumedAt });
    writeFileSync(
      path.join(canvasDir, "comments", "trips.json"),
      JSON.stringify({
        comments: [
          record("c1", "2026-11-19T14:01:00Z"),
          record("c2", "2026-11-19T14:03:00Z"),
          record("c3", "2026-11-19T14:04:00Z"),
          record("c4", "2026-11-19T14:04:00Z", "2026-11-19T14:05:00Z"),
          record("c5", null),
        ],
      }),
    );
    assert.equal(statusFor(canvasDir, "trips").queued, 2);
    finishWork(canvasDir, "trips");
    assert.equal(statusFor(canvasDir, "trips").queued, 0, "nothing is queued once the work is over");
  } finally {
    remove();
  }
});

test("a file that cannot be written is skipped: the call returns false and throws nothing", () => {
  const { canvasDir, remove } = folder();
  try {
    /* `rounds` is a file here, so the canvas's folder cannot be made. */
    mkdirSync(canvasDir, { recursive: true });
    writeFileSync(path.join(canvasDir, "rounds"), "not a folder");
    assert.equal(startWork(canvasDir, "trips", { fresh: true }), false);
    assert.equal(reportStep(canvasDir, "trips", { text: "Capturing screens" }), false);
    assert.doesNotThrow(() => endRun(canvasDir, ["trips"], 0));
    assert.equal(readFileSync(path.join(canvasDir, "rounds"), "utf8"), "not a folder");
  } finally {
    remove();
  }
});

/* ------------------------------------------------------------------ the agent's session */

test("the session is the nearest ancestor that is no shell, wrapper or tool of the skill, whatever the agent is called", () => {
  const toolDir = "/skill/tool";
  const table = new Map([
    [100, { ppid: 90, start: "s100", name: "node" }], // the tool itself
    [90, { ppid: 80, start: "s90", name: "zsh" }],
    [80, { ppid: 70, start: "s80", name: "npx" }],
    [70, { ppid: 60, start: "s70", name: "node" }], // snap, running explore-round
    [60, { ppid: 50, start: "s60", name: "bash" }],
    [50, { ppid: 40, start: "s50", name: "some-agent-cli" }],
    [40, { ppid: 1, start: "s40", name: "Terminal" }],
  ]);
  const commandOf = (pid) => (pid === 70 ? `node ${toolDir}/snap.mjs --explore x` : pid === 50 ? "some-agent-cli --resume" : "node script.mjs");
  assert.deepEqual(agentSession({ table, from: 100, toolDir, commandOf }), { pid: 50, start: "s50" });
  /* An agent that is itself a node program (its command runs none of the skill's tools) is the session. */
  table.set(50, { ppid: 40, start: "s50", name: "node" });
  assert.deepEqual(agentSession({ table, from: 100, toolDir, commandOf }), { pid: 50, start: "s50" });
  /* Nothing to tell: no table, or a gap in it. */
  assert.equal(agentSession({ table: null, from: 100, toolDir, commandOf }), null);
  table.delete(60);
  assert.equal(agentSession({ table, from: 100, toolDir, commandOf }), null);
  assert.equal(sessionState(null), "unknown");
});

/** A stand-in agent: a process that runs a tool through a shell and stays, until killed. */
function standIn(dir, canvasDir) {
  const tool = path.join(dir, "tool.mjs");
  writeFileSync(
    tool,
    `const s = await import(${JSON.stringify(pathToFileURL(path.join(SKILL, "tool", "agent-status.mjs")).href)});\n` +
      `s.startWork(${JSON.stringify(canvasDir)}, "trips", { fresh: true });\n`,
  );
  const agentScript = path.join(dir, "stand-in.mjs");
  writeFileSync(
    agentScript,
    `import { spawnSync } from "node:child_process";\n` +
      `spawnSync("/bin/sh", ["-c", ${JSON.stringify(`"${process.execPath}" "${tool}"`)}], { stdio: "inherit" });\n` +
      `console.log("ran");\nsetInterval(() => {}, 1000);\n`,
  );
  const child = spawn(process.execPath, [agentScript], { stdio: ["ignore", "pipe", "inherit"] });
  const ran = new Promise((done) => child.stdout.on("data", (chunk) => String(chunk).includes("ran") && done()));
  const exited = new Promise((done) => child.on("exit", done));
  return { child, ran, exited };
}

test("a tool run under a shell under the agent: working while the agent lives, its session gone once it exits", { skip: process.platform === "win32" }, async () => {
  const { canvasDir, remove } = folder();
  const dir = path.dirname(canvasDir);
  mkdirSync(canvasDir, { recursive: true });
  const agent = standIn(dir, canvasDir);
  try {
    await agent.ran;
    const recorded = readAgent(canvasDir, "trips");
    assert.equal(recorded.session?.pid, agent.child.pid, `the session is the stand-in agent, not the shell: ${JSON.stringify(recorded)}`);
    /* The shell and the tool have exited; the agent lives. */
    assert.equal(statusFor(canvasDir, "trips").working, true);
    agent.child.kill("SIGKILL");
    await agent.exited;
    const gone = statusFor(canvasDir, "trips");
    assert.equal(gone.working, false);
    assert.ok(gone.sessionEndedAt, "the server says when it found the session gone");
    assert.equal(statusFor(canvasDir, "trips").sessionEndedAt, gone.sessionEndedAt, "the time is kept, not moved on each read");
    assert.equal(readAgent(canvasDir, "trips").sessionEndedAt, gone.sessionEndedAt);
    /* The next session's tool is simply the next start. */
    reportStep(canvasDir, "trips", { text: "Capturing screens", session: { pid: process.pid, start: sessionStartOfSelf() } });
    const next = statusFor(canvasDir, "trips");
    assert.equal(next.working, true);
    assert.equal(next.sessionEndedAt, null);
    assert.ok(Date.parse(next.startedAt) > Date.parse(recorded.startedAt) || next.startedAt !== recorded.startedAt);
  } finally {
    agent.child.kill("SIGKILL");
    remove();
  }
});

/** This process's start as `ps` prints it, as the tools record it. */
function sessionStartOfSelf() {
  return spawnSync("ps", ["-o", "lstart=", "-p", String(process.pid)], { encoding: "utf8", env: { ...process.env, LC_ALL: "C", TZ: "UTC" } }).stdout.replace(/\s+/g, " ").trim();
}

test("a pid given to another process (another start time) is gone; nothing recorded is the work as built", { skip: process.platform === "win32" }, () => {
  const { canvasDir, remove } = folder();
  try {
    startWork(canvasDir, "trips", { fresh: true, session: { pid: process.pid, start: "Mon Jan 1 00:00:00 2001" } });
    assert.equal(sessionState({ pid: process.pid, start: "Mon Jan 1 00:00:00 2001" }), "gone");
    assert.equal(statusFor(canvasDir, "trips").working, false);
    assert.ok(statusFor(canvasDir, "trips").sessionEndedAt);
    startWork(canvasDir, "trips", { fresh: true, session: null });
    assert.equal(readAgent(canvasDir, "trips").session, undefined);
    const plain = statusFor(canvasDir, "trips");
    assert.equal(plain.working, true);
    assert.equal(plain.sessionEndedAt, null);
    /* The test's own process, with its true start, is alive. */
    startWork(canvasDir, "trips", { fresh: true, session: { pid: process.pid, start: sessionStartOfSelf() } });
    assert.equal(statusFor(canvasDir, "trips").working, true);
  } finally {
    remove();
  }
});

test("listening: a wait's fresh record with a live process says an agent can take a send now; a stale one does not", () => {
  const { canvasDir, remove } = folder();
  try {
    assert.equal(statusFor(canvasDir, "trips").listening, false);
    const dir = path.join(canvasDir, "rounds", "trips");
    mkdirSync(dir, { recursive: true });
    const record = path.join(dir, `listening-${process.pid}.json`);
    writeFileSync(record, JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() }));
    assert.equal(statusFor(canvasDir, "trips").listening, true);
    const old = new Date(Date.now() - 60_000);
    utimesSync(record, old, old);
    assert.equal(statusFor(canvasDir, "trips").listening, false, "a record not refreshed for five seconds belongs to a wait that stopped");
  } finally {
    remove();
  }
});


test("a session gone mid-round stays said on every read (the page's Agent Stopped) until a waiter's start finishes that work", { skip: process.platform === "win32" }, () => {
  const { canvasDir, remove } = folder();
  try {
    startWork(canvasDir, "trips", { fresh: true, session: { pid: process.pid, start: "Mon Jan 1 00:00:00 2001" } });
    const first = statusFor(canvasDir, "trips");
    assert.equal(first.working, false);
    assert.ok(first.sessionEndedAt);
    assert.ok(first.startedAt);
    assert.equal(first.finishedAt, null, "no round finished: a round in progress, stopped");
    assert.equal(statusFor(canvasDir, "trips").sessionEndedAt, first.sessionEndedAt, "said again on a later read, as after a reload");
    finishWork(canvasDir, "trips");
    assert.equal(statusFor(canvasDir, "trips").sessionEndedAt, null, "a waiter's start ends that work: nothing stopped any more");
  } finally {
    remove();
  }
});
