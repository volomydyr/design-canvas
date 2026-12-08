/**
 * Questions first (tool/questions.mjs, tool/drain-questions.mjs): the agent asks every question of a Send in one batch, marks
 * nothing worked and runs no round while the answers are awaited, asks once more, and goes on; the chat path; the batch in the
 * canvas's status; the round's end leaves the open ones for later.
 *
 *   node --test tool/tests/questions.test.mjs
 *
 * The drain runs from the skill against a throwaway project, with a small http server standing in for the canvas's own server.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const TOOL = path.join(HERE, "..");
const questions = await import(pathToFileURL(path.join(TOOL, "questions.mjs")).href);
const agent = await import(pathToFileURL(path.join(TOOL, "agent-status.mjs")).href);
const { roundHoldLine, batchPromptLines, batchState, closeBatch, currentBatch, readBatch, waitingLine, writeBatch } = questions;

const made = [];
const scratch = () => {
  const dir = mkdtempSync(path.join(tmpdir(), "canvas-questions-"));
  made.push(dir);
  return dir;
};
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

const SENT = "2026-11-20T10:00:00.000Z";
const note = (id, extra = {}) => ({ id, screenId: "home", label: "Home", note: `words of ${id}`, createdAt: "2026-11-20T09:00:00.000Z", handedOffAt: SENT, ...extra });
const asked = (text, options) => ({ question: { text, at: "2026-11-20T10:05:00.000Z", ...(options ? { options } : {}) }, askedFor: SENT });

/** A throwaway project, its review file on disk, and the agent at work since `startedAt`. */
function project(comments, { startedAt = "2026-11-20T10:01:00.000Z" } = {}) {
  const root = scratch();
  const canvasDir = path.join(root, "design-canvas");
  mkdirSync(path.join(canvasDir, "comments"), { recursive: true });
  writeFileSync(path.join(canvasDir, "comments", "main.json"), JSON.stringify({ comments }));
  const shots = path.join(canvasDir, "shots", "main");
  mkdirSync(shots, { recursive: true });
  writeFileSync(path.join(shots, "manifest.json"), JSON.stringify({ shots: [{ screenId: "home", url: "/home", capturedAt: "2026-11-20T11:00:00.000Z", hash: "h" }] }));
  if (startedAt) agent.startWork(canvasDir, "main", { fresh: true, at: startedAt, session: null });
  return { root, canvasDir, startedAt };
}

/** A stand-in canvas server: answers every GET with `comments`, and records each PATCH body. */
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

test("the batch's state: awaiting, then asked once more, then closed with the open ones left for later", () => {
  const { canvasDir, startedAt } = project([note("c1", asked("Which one?")), note("c2", asked("Bigger?")), note("c3")]);
  writeBatch(canvasDir, "main", { startedAt, askedAt: startedAt, ids: ["c1", "c2"], remindedAt: null, reminded: [], closedAt: null, left: [] });
  const now = currentBatch(canvasDir, "main", startedAt);
  assert.equal(now.awaiting, true);
  assert.deepEqual(now.open, ["c1", "c2"]);
  /* A question with no kind (recorded before kinds) holds only its own note: nothing holds a round or a drain, and one line names
     the notes still waiting. */
  assert.equal(roundHoldLine(canvasDir, "main"), null);
  assert.equal(waitingLine(now), "still waiting for the reviewer's answer: c1 and c2, left unmarked and worked in a later round once the answer comes");
  /* Another work's batch never counts. */
  assert.equal(currentBatch(canvasDir, "main", "2026-11-21T00:00:00.000Z").current, false);
  /* Asked once more: nothing holds any more; the rest is finished and the round ends. */
  writeBatch(canvasDir, "main", { ...readBatch(canvasDir, "main"), remindedAt: "2026-11-20T10:30:00.000Z", reminded: ["c1", "c2"] });
  const reminded = currentBatch(canvasDir, "main", startedAt);
  assert.equal(reminded.awaiting, false);
  assert.equal(roundHoldLine(canvasDir, "main"), null);
  assert.match(batchPromptLines({ canvas: "main", send: false, state: reminded }), /^Still open after asking once more: c1 and c2\. Finish every other comment and end the round/);
  /* The round ends: the batch closes, both left for later. */
  assert.equal(closeBatch(canvasDir, "main", startedAt), true);
  const closed = currentBatch(canvasDir, "main", startedAt);
  assert.deepEqual(closed.left, ["c1", "c2"]);
  assert.deepEqual(closed.open, []);
});

test("the waiter's lines: the rule after a Send, where the batch stands after an answer", async () => {
  const rule = batchPromptLines({ canvas: "main", send: true, state: null });
  const { questionsFirstLines } = await import(pathToFileURL(path.join(TOOL, "..", "core", "questions-first.mjs")).href);
  assert.equal(rule, questionsFirstLines("main"), "one source for the waiter and for Copy");
  assert.match(rule, /^Questions first: read every comment above before you change anything\./);
  assert.match(rule, /--ask-batch <file>/);
  assert.match(rule, /"waits" when the answer changes this round's result, with "blocks"/);
  assert.match(rule, /AskUserQuestion in the same turn/);
  assert.match(rule, /"with-result" when it does not: it goes out with the round's result/);
  assert.equal(batchPromptLines({ canvas: "main", send: false, state: null }), null);
  const partial = batchState({
    batch: { startedAt: "s", ids: ["c1", "c2"], remindedAt: null, reminded: [], closedAt: null, left: [] },
    startedAt: "s",
    comments: [note("c1", asked("Which?")), note("c2", { question: { text: "Bigger?", at: "x", reply: { option: 1, text: null, at: "y" } } })],
  });
  assert.match(batchPromptLines({ canvas: "main", send: false, state: partial }), /^Still open in this batch: c1\. Start this waiter again in the background and keep working/);
  const done = batchState({ batch: { startedAt: "s", ids: ["c2"], remindedAt: null, reminded: [], closedAt: null, left: [] }, startedAt: "s", comments: partial && [note("c2", { question: { text: "Bigger?", at: "x", reply: { option: 1, text: null, at: "y" } } })] });
  assert.equal(batchPromptLines({ canvas: "main", send: false, state: done }), "Every question of this batch is answered: work the whole batch, then end the round.");
});

test("--ask-batch asks every question in one call, or none when any of them is wrong", async () => {
  const comments = [note("c1"), note("c2"), note("c3"), note("c4", { consumedAt: "2026-11-20T10:02:00.000Z" }), note("c5", { handedOffAt: null })];
  const { root, canvasDir, startedAt } = project(comments);
  const server = await standIn(comments);
  try {
    const bad = path.join(root, "bad.json");
    writeFileSync(bad, JSON.stringify([
      { id: "c1", question: "Which one?", kind: "with-result" },
      { id: "c4", question: "Again?", kind: "with-result" },
      { id: "c5", question: "Yours?", kind: "with-result" },
      { id: "c2", question: "Pick", options: ["The left one", "The one in settings.tsx"], kind: "with-result" },
    ]));
    const refused = await drain(root, server.url, ["--ask-batch", bad]);
    assert.equal(refused.code, 1, refused.stdout);
    assert.match(refused.stderr, /nothing was asked: 3 problem\(s\) in the batch/);
    assert.equal(server.sent.length, 0);
    const good = path.join(root, "good.json");
    writeFileSync(good, JSON.stringify([
      { id: "c1", question: "Which one?", kind: "waits", blocks: "Which card the header shows" },
      { id: "c2", question: "Bigger or smaller?", options: ["Bigger", "Smaller"], kind: "with-result" },
      { id: "c3", question: "Keep the icon?", kind: "with-result" },
    ]));
    const ok = await drain(root, server.url, ["--ask-batch", good]);
    assert.equal(ok.code, 0, ok.stderr);
    assert.match(ok.stdout, /^asked 3 questions in one batch \(c1, c2, c3\)/);
    assert.deepEqual(server.sent, [
      { id: "c1", ask: "Which one?", kind: "waits", blocks: "Which card the header shows" },
      { id: "c2", ask: "Bigger or smaller?", kind: "with-result", options: ["Bigger", "Smaller"] },
      { id: "c3", ask: "Keep the icon?", kind: "with-result" },
    ]);
    const batch = readBatch(canvasDir, "main");
    assert.deepEqual(batch.ids, ["c1", "c2", "c3"]);
    assert.equal(batch.startedAt, agent.readAgent(canvasDir, "main").startedAt);
    assert.equal(batch.startedAt, new Date(startedAt).toISOString());
  } finally {
    await server.close();
  }
});

test("an open question holds only its own note: the others are worked while it waits, it is left unmarked; a second ask again is refused", async () => {
  const comments = [note("c1", asked("Which one?", ["Left", "Right"])), note("c2", asked("Bigger?")), note("c3")];
  const { root, canvasDir, startedAt } = project(comments);
  writeBatch(canvasDir, "main", { startedAt: new Date(startedAt).toISOString(), askedAt: startedAt, ids: ["c1", "c2"], remindedAt: null, reminded: [], closedAt: null, left: [] });
  const server = await standIn(comments);
  try {
    /* Another note goes on to the drain's own checks (here, the picture never opened): no hold. */
    const other = await drain(root, server.url, ["--ids", "c3", "--shown-on", "c3:home"]);
    assert.doesNotMatch(other.stderr, /wait for the reviewer's answer|no round runs/);
    /* Named with a note that waits, that note alone is left unmarked, said in one line, and the other goes on. */
    const mixed = await drain(root, server.url, ["--ids", "c1,c3", "--shown-on", "c3:home"]);
    assert.match(mixed.stderr, /^c1: your question in its box waits for the reviewer's answer, which reaches you through the waiter, so it is left unmarked; work it in a later round, once the answer comes/);
    assert.ok(!server.sent.some((one) => (one.ids ?? [one.id]).includes("c1")), "the waiting note is never marked worked");
    const sentBefore = server.sent.length;
    const alone = await drain(root, server.url, ["--ids", "c1"]);
    assert.equal(alone.code, 1, "a drain of the waiting note alone does nothing");
    assert.equal(server.sent.length, sentBefore);

    const status = await drain(root, server.url, ["--questions"]);
    assert.match(status.stdout, /^batch of 2: answered none; open c1, c2/);
    const chat = await drain(root, server.url, ["--questions", "--chat"]);
    assert.match(chat.stdout, /^2 questions about your comments\. Answer here or in the boxes on the canvas:/);
    assert.match(chat.stdout, /1\. About your comment on Home \("words of c1"\): Which one\?\n {3}1\. Left\n {3}2\. Right/);
    assert.match(chat.stdout, /2\. About your comment on Home \("words of c2"\): Bigger\?/);

    const again = await drain(root, server.url, ["--ask-again"]);
    assert.equal(again.code, 0, again.stderr);
    assert.match(again.stdout, /^asked once more about c1, c2/);
    assert.deepEqual(readBatch(canvasDir, "main").reminded, ["c1", "c2"]);
    const twice = await drain(root, server.url, ["--ask-again"]);
    assert.equal(twice.code, 1);
    assert.match(twice.stderr, /^asked once more already/);
    /* The hold is lifted: the drain goes on to its own checks (here, the picture never opened). */
    const after = await drain(root, server.url, ["--ids", "c3", "--shown-on", "c3:home"]);
    assert.doesNotMatch(after.stderr, /still wait for the reviewer's answer/);
  } finally {
    await server.close();
  }
});

test("an answer given in the chat is recorded in the box as the reviewer's, and wakes no waiter", async () => {
  const comments = [note("c1", asked("Which one?", ["Left", "Right"]))];
  const { root, canvasDir } = project(comments);
  mkdirSync(path.join(canvasDir, "rounds", "main"), { recursive: true });
  const marker = path.join(canvasDir, "rounds", "main", "reply-c1.json");
  writeFileSync(marker, "{}");
  const server = await standIn(comments);
  try {
    const words = path.join(root, "answer.txt");
    writeFileSync(words, "The right one, it reads better\n");
    const tooFar = await drain(root, server.url, ["--ids", "c1", "--chat-answer-file", words, "--pick", "3"]);
    assert.equal(tooFar.code, 1);
    assert.match(tooFar.stderr, /--pick names one of the question's 2 options/);
    const ok = await drain(root, server.url, ["--ids", "c1", "--chat-answer-file", words, "--pick", "2"]);
    assert.equal(ok.code, 0, ok.stderr);
    assert.deepEqual(server.sent, [{ id: "c1", reply: { option: 2, text: "The right one, it reads better", fromChat: true } }]);
    assert.equal(existsSync(marker), false, "the marker that would wake the next waiter is taken away");
  } finally {
    await server.close();
  }
});

test("the canvas's status: the open questions while working, never counted as queued; left for later once the round ended", () => {
  const comments = [note("c1", asked("Which?")), note("c2", { ...asked("Bigger?"), question: { text: "Bigger?", at: "x", reply: { option: null, text: "Yes", at: "2026-11-20T10:20:00.000Z" } }, handedOffAt: "2026-11-20T10:20:00.000Z" })];
  const { canvasDir, startedAt } = project(comments);
  const began = new Date(startedAt).toISOString();
  writeBatch(canvasDir, "main", { startedAt: began, askedAt: began, ids: ["c1", "c2"], remindedAt: null, reminded: [], closedAt: null, left: [] });
  const working = agent.statusFor(canvasDir, "main");
  assert.equal(working.working, true);
  assert.deepEqual(working.questions, { ids: ["c1", "c2"], open: ["c1"], reminded: [], left: [] });
  assert.equal(working.queued, 0, "an answer in the box is the batch's, not a queued comment");
  agent.finishWork(canvasDir, "main");
  const after = agent.statusFor(canvasDir, "main");
  assert.equal(after.working, false);
  assert.deepEqual(after.questions, { ids: ["c1", "c2"], open: [], reminded: [], left: ["c1"] });
});

test("a round is not refused while the batch awaits answers: an open question holds only its own note", async () => {
  const comments = [note("c1", asked("Which?"))];
  const { root, canvasDir, startedAt } = project(comments);
  const began = new Date(startedAt).toISOString();
  writeBatch(canvasDir, "main", { startedAt: began, askedAt: began, ids: ["c1"], remindedAt: null, reminded: [], closedAt: null, left: [] });
  const round = await run("round.mjs", root, ["--canvas", "main"]);
  assert.doesNotMatch(round.stdout + round.stderr, /no round runs yet|still waits? for the reviewer's answer, so nothing/);
  assert.equal(existsSync(path.join(canvasDir, "rounds", "main", "agent.json")), true);
});

test("a waiter started while the batch awaits answers keeps the work going; with no batch it ends it", async () => {
  const waitFor = async (root, ms) => {
    const child = spawn(process.execPath, [path.join(TOOL, "wait-handoff.mjs"), "--canvas", "main", "--project", root], { cwd: root, env: cleanEnv(root) });
    await new Promise((resolve) => setTimeout(resolve, ms));
    child.kill("SIGTERM");
    await new Promise((resolve) => child.on("close", resolve));
  };
  const awaiting = project([note("c1", asked("Which?"))]);
  const began = new Date(awaiting.startedAt).toISOString();
  writeBatch(awaiting.canvasDir, "main", { startedAt: began, askedAt: began, ids: ["c1"], remindedAt: null, reminded: [], closedAt: null, left: [] });
  await waitFor(awaiting.root, 2500);
  assert.equal(agent.statusFor(awaiting.canvasDir, "main").working, true, "the round is not over while answers are awaited");
  const plain = project([note("c1")]);
  await waitFor(plain.root, 2500);
  assert.equal(agent.statusFor(plain.canvasDir, "main").working, false, "a waiter with no batch ends the work, as before");
});
