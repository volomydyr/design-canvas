/**
 * Questions during a round (tool/questions.mjs, tool/drain-questions.mjs, core/note-state.mjs, passed-state.mjs): every question
 * says its kind. One that waits says in one line what it blocks, and while it is unanswered the round, the capture, the drain and
 * the pass refuse to go on; only its answer releases them. One that goes out with the result never holds the round, is kept off
 * the reviewer's page until the round passes, and is neither counted as open nor left for later.
 *
 *   node --test tool/tests/r40-xask.test.mjs
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const TOOL = path.join(HERE, "..");
const questions = await import(pathToFileURL(path.join(TOOL, "questions.mjs")).href);
const agent = await import(pathToFileURL(path.join(TOOL, "agent-status.mjs")).href);
const passed = await import(pathToFileURL(path.join(TOOL, "passed-state.mjs")).href);
const noteState = await import(pathToFileURL(path.join(TOOL, "..", "core", "note-state.mjs")).href);
const { batchPromptLines, closeBatch, currentBatch, holdingIds, roundHoldLine, waitingLine, writeBatch } = questions;

const made = [];
const scratch = () => {
  const dir = mkdtempSync(path.join(tmpdir(), "canvas-xask-"));
  made.push(dir);
  return dir;
};
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

const SENT = "2026-11-20T10:00:00.000Z";
const ASKED = "2026-11-20T10:05:00.000Z";
const note = (id, extra = {}) => ({ id, screenId: "home", label: "Home", note: `words of ${id}`, createdAt: "2026-11-20T09:00:00.000Z", handedOffAt: SENT, ...extra });
const waits = (text, blocks = "Which card the header shows") => ({ question: { text, at: ASKED, kind: "waits", blocks }, askedFor: SENT });
const withResult = (text, at = ASKED) => ({ question: { text, at, kind: "with-result" }, askedFor: SENT });
const legacy = (text) => ({ question: { text, at: ASKED }, askedFor: SENT });
const answered = (asked) => ({ ...asked, question: { ...asked.question, reply: { option: null, text: "The left one, please", at: "2026-11-20T10:20:00.000Z" } } });

function project(comments, { startedAt = "2026-11-20T10:01:00.000Z" } = {}) {
  const root = scratch();
  const canvasDir = path.join(root, "design-canvas");
  mkdirSync(path.join(canvasDir, "comments"), { recursive: true });
  writeFileSync(path.join(canvasDir, "comments", "main.json"), JSON.stringify({ comments }));
  const shots = path.join(canvasDir, "shots", "main");
  mkdirSync(shots, { recursive: true });
  writeFileSync(path.join(shots, "manifest.json"), JSON.stringify({ shots: [{ screenId: "home", url: "/home", capturedAt: "2026-11-20T11:00:00.000Z", hash: "h" }] }));
  if (startedAt) agent.startWork(canvasDir, "main", { fresh: true, at: startedAt, session: null });
  return { root, canvasDir, startedAt: startedAt ? new Date(startedAt).toISOString() : null };
}
const setComments = (canvasDir, comments) => writeFileSync(path.join(canvasDir, "comments", "main.json"), JSON.stringify({ comments }));

async function standIn(comments) {
  const sent = [];
  const server = http.createServer((request, response) => {
    response.setHeader("content-type", "application/json");
    let body = "";
    request.on("data", (chunk) => (body += chunk));
    request.on("end", () => {
      if (request.method === "PATCH") sent.push(JSON.parse(body));
      response.end(JSON.stringify({ comments, screens: [{ id: "home" }] }));
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { sent, url: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((resolve) => server.close(resolve)) };
}
const cleanEnv = (root) => {
  const base = { ...process.env };
  for (const key of Object.keys(base)) if (key.startsWith("CANVAS_") || key.startsWith("DESIGN_CANVAS_")) delete base[key];
  return { ...base, CANVAS_ANSWERS_FILE: path.join(root, "machine", "answers.json") };
};
function run(tool, root, args) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [path.join(TOOL, tool), ...args, "--project", root], { cwd: root, env: cleanEnv(root) });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => (stdout += chunk));
    child.stderr.on("data", (chunk) => (stderr += chunk));
    child.on("close", (code) => resolve({ code, stdout, stderr }));
    setTimeout(() => child.kill("SIGKILL"), 60_000).unref();
  });
}
const drain = (root, url, args) => run("drain.mjs", root, ["--canvas", "main", "--canvas-url", url, ...args]);

test("the kind rule: one of two kinds, a waiting question says in one line what it blocks", () => {
  const { questionKindProblem } = noteState;
  assert.equal(questionKindProblem(undefined, undefined), null, "the route keeps records from before kinds");
  assert.equal(questionKindProblem("with-result", undefined), null);
  assert.equal(questionKindProblem("waits", "The list's order"), null);
  assert.match(questionKindProblem("soon", undefined), /is "waits" or "with-result"/);
  assert.match(questionKindProblem("waits", undefined), /says in one line what it blocks/);
  assert.match(questionKindProblem("waits", "   "), /says in one line what it blocks/);
  assert.match(questionKindProblem("waits", "one\ntwo"), /one line/);
  assert.match(questionKindProblem("waits", "x".repeat(noteState.BLOCKS_MAX + 1)), /one line of at most/);
  assert.match(questionKindProblem("with-result", "The list"), /only with a question that waits/);
  assert.equal(noteState.holdsRound(note("c1", waits("Which?"))), true);
  assert.equal(noteState.holdsRound(note("c1", answered(waits("Which?")))), false, "answered, it holds nothing");
  assert.equal(noteState.holdsRound(note("c1", withResult("Darker?"))), false);
  assert.equal(noteState.holdsRound(note("c1", legacy("Which?"))), false);
});

test("--ask-batch refuses a question with no kind, a waiting one with no block, and asks none of the batch", async () => {
  const comments = [note("c1"), note("c2"), note("c3")];
  const { root } = project(comments);
  const server = await standIn(comments);
  try {
    const bad = path.join(root, "bad.json");
    writeFileSync(bad, JSON.stringify([
      { id: "c1", question: "Which one?" },
      { id: "c2", question: "Bigger?", kind: "waits" },
      { id: "c3", question: "Keep it?", kind: "with-result", blocks: "The icon" },
    ]));
    const refused = await drain(root, server.url, ["--ask-batch", bad]);
    assert.equal(refused.code, 1, refused.stdout);
    assert.match(refused.stderr, /nothing was asked: 3 problem\(s\) in the batch/);
    assert.match(refused.stderr, /c1: no kind: say whether the answer changes this round's result/);
    assert.match(refused.stderr, /c2: a question that waits says in one line what it blocks/);
    assert.match(refused.stderr, /c3: "blocks" goes only with a question that waits/);
    assert.equal(server.sent.length, 0);

    const good = path.join(root, "good.json");
    writeFileSync(good, JSON.stringify([
      { id: "c1", question: "Which one?", kind: "waits", blocks: "Which card the header shows" },
      { id: "c2", question: "A touch darker?", kind: "with-result" },
    ]));
    const ok = await drain(root, server.url, ["--ask-batch", good]);
    assert.equal(ok.code, 0, ok.stderr);
    assert.match(ok.stdout, /c1 changes the result: the round is held\. In this same turn ask the same question in the chat with the AskUserQuestion tool/);
    assert.match(ok.stdout, /c2: goes out with this round's result, beside the fixed comments/);
    assert.deepEqual(server.sent, [
      { id: "c1", ask: "Which one?", kind: "waits", blocks: "Which card the header shows" },
      { id: "c2", ask: "A touch darker?", kind: "with-result" },
    ]);
  } finally {
    await server.close();
  }
});

test("--ask-file refuses a missing kind and a waiting question with no --blocks", async () => {
  const comments = [note("c1")];
  const { root } = project(comments);
  const server = await standIn(comments);
  try {
    writeFileSync(path.join(root, "ask.txt"), "Which one?\n");
    const none = await drain(root, server.url, ["--ids", "c1", "--ask-file", "ask.txt"]);
    assert.equal(none.code, 1);
    assert.match(none.stderr, /^--ask-file: no kind/);
    const noBlock = await drain(root, server.url, ["--ids", "c1", "--ask-file", "ask.txt", "--kind", "waits"]);
    assert.equal(noBlock.code, 1);
    assert.match(noBlock.stderr, /what it blocks \(--blocks\)/);
    assert.equal(server.sent.length, 0);
    const ok = await drain(root, server.url, ["--ids", "c1", "--ask-file", "ask.txt", "--kind", "waits", "--blocks", "Which card the header shows"]);
    assert.equal(ok.code, 0, ok.stderr);
    assert.deepEqual(server.sent, [{ id: "c1", ask: "Which one?", kind: "waits", blocks: "Which card the header shows" }]);
    assert.match(ok.stdout, /AskUserQuestion/);
  } finally {
    await server.close();
  }
});

test("a waiting question holds the drain, the round, the exploration round, the capture and the pass until its answer", async () => {
  const comments = [note("c1", waits("Which one?")), note("c2"), note("c3", withResult("Darker?"))];
  const { root, canvasDir, startedAt } = project(comments);
  writeBatch(canvasDir, "main", { startedAt, askedAt: startedAt, ids: ["c1", "c3"], remindedAt: null, reminded: [], closedAt: null, left: [] });
  const line = roundHoldLine(canvasDir, "main");
  assert.match(line, /^held: a question waits for the reviewer's answer and changes the result, c1 \(blocks: Which card the header shows\)\. Nothing is captured, marked worked or shown/);
  assert.deepEqual(holdingIds(canvasDir, "main"), ["c1"], "the question that goes out with the result holds nothing");
  const server = await standIn(comments);
  try {
    const other = await drain(root, server.url, ["--ids", "c2", "--shown-on", "c2:home"]);
    assert.equal(other.code, 1);
    assert.match(other.stderr, /^held: a question waits/);
    assert.equal(server.sent.length, 0, "nothing is marked");
    for (const [tool, args] of [
      ["round.mjs", ["--canvas", "main"]],
      ["explore-round.mjs", ["--canvas", "main"]],
      ["capture.mjs", ["--canvas", "main"]],
    ]) {
      const out = await run(tool, root, args);
      assert.notEqual(out.code, 0, `${tool} refused`);
      assert.match(out.stdout + out.stderr, /held: a question waits for the reviewer's answer/, tool);
    }
    const lines = await passed.passRound({ canvasDir, slugs: ["main"], load: async () => ({ registry: { main: { screens: [] } } }), covers: false });
    assert.ok(lines.some((one) => /keeps the last passed round of main: held: a question waits/.test(one)), JSON.stringify(lines));
    assert.equal(passed.readPassed(canvasDir, "main"), null, "the round is not recorded as passed");
  } finally {
    await server.close();
  }
});

test("only the answer releases the hold: not asking again, not a restarted waiter, not a new Send", async () => {
  const comments = [note("c1", waits("Which one?"))];
  const { root, canvasDir, startedAt } = project(comments);
  writeBatch(canvasDir, "main", { startedAt, askedAt: startedAt, ids: ["c1"], remindedAt: null, reminded: [], closedAt: null, left: [] });
  const server = await standIn(comments);
  try {
    const again = await drain(root, server.url, ["--ask-again"]);
    assert.equal(again.code, 1);
    assert.match(again.stderr, /^c1 changes the result: asking again does not let the round go on/);
    assert.ok(roundHoldLine(canvasDir, "main"));
    /* The round's batch closed (the work ended): the question is still on the canvas, unanswered, and still holds. */
    closeBatch(canvasDir, "main", startedAt);
    assert.ok(roundHoldLine(canvasDir, "main"));
    /* A new Send starts other work: the batch is another's, the question still holds. */
    agent.startWork(canvasDir, "main", { fresh: true, at: "2026-11-21T09:00:00.000Z", session: null });
    assert.equal(currentBatch(canvasDir, "main", "2026-11-21T09:00:00.000Z").current, false);
    assert.ok(roundHoldLine(canvasDir, "main"));
  } finally {
    await server.close();
  }
  /* Answered, in the box or recorded from the chat: the hold is gone. */
  setComments(canvasDir, [note("c1", answered(waits("Which one?")))]);
  assert.equal(roundHoldLine(canvasDir, "main"), null);
});

test("a question going out with the result: not open, never left for later, held off the page until the pass", () => {
  const comments = [note("c1", waits("Which one?")), note("c3", withResult("Darker?")), note("c4", legacy("Bigger?"))];
  const { canvasDir, startedAt } = project(comments);
  writeBatch(canvasDir, "main", { startedAt, askedAt: startedAt, ids: ["c1", "c3", "c4"], remindedAt: null, reminded: [], closedAt: null, left: [] });
  const state = currentBatch(canvasDir, "main", startedAt);
  assert.deepEqual(state.open, ["c1", "c4"]);
  assert.deepEqual(state.holding, ["c1"]);
  assert.deepEqual(state.withResult, ["c3"]);
  assert.match(batchPromptLines({ canvas: "main", send: false, state }), /^Still waiting on c1, which changes the result: nothing is captured, marked or shown until answered/);
  assert.match(waitingLine(state), /c3: the question goes out with this round's result, beside the fixed comments/);
  const status = agent.statusFor(canvasDir, "main");
  assert.deepEqual(status.questions.open, ["c1", "c4"], "Needs Your Answers counts only what the round waits on");
  closeBatch(canvasDir, "main", startedAt);
  assert.deepEqual(currentBatch(canvasDir, "main", startedAt).left, ["c1", "c4"], "never left for later: it arrived with the result");

  /* The page: a question going out with the result, asked since the last pass, is not shown; a waiting one is, at once. */
  const file = { comments };
  const before = { comments: [note("c1"), note("c3"), note("c4")] };
  const shown = passed.heldComments(file, before);
  assert.equal(shown.comments.find((one) => one.id === "c3").question, undefined);
  assert.equal(shown.comments.find((one) => one.id === "c3").askedFor, undefined);
  assert.equal(shown.comments.find((one) => one.id === "c1").question.kind, "waits");
  assert.equal(shown.comments.find((one) => one.id === "c4").question.text, "Bigger?");
  /* After the pass the record holds it: shown with the result, and its answer later shows too. */
  const passedNow = passed.heldComments(file, { comments });
  assert.equal(passedNow.comments.find((one) => one.id === "c3").question.text, "Darker?");
  const answeredLater = { comments: comments.map((one) => (one.id === "c3" ? note("c3", answered(withResult("Darker?"))) : one)) };
  assert.equal(passed.heldComments(answeredLater, { comments }).comments.find((one) => one.id === "c3").question.reply.text, "The left one, please");
});

test("the waiter's and Copy's prompt teach both kinds", async () => {
  const { questionsFirstLines } = await import(pathToFileURL(path.join(TOOL, "..", "core", "questions-first.mjs")).href);
  const rule = questionsFirstLines("main");
  assert.match(rule, /"kind", "blocks"/);
  assert.match(rule, /"waits" when the answer changes this round's result, with "blocks", one line on what it holds/);
  assert.match(rule, /AskUserQuestion in the same turn/);
  assert.match(rule, /"with-result" when it does not: it goes out with the round's result beside the fixed comments/);
  assert.equal(existsSync(path.join(TOOL, "questions.mjs")), true);
});
