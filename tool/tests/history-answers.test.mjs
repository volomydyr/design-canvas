/**
 * A question asked in an earlier round of a reopened note is answered where it was asked, and a note whose earlier round asked
 * something with no answer recorded is never marked worked until it is answered.
 *
 *   node --test tool/tests/history-answers.test.mjs
 *
 * The rules are tested on `comment-integrity.mjs`; `drain.mjs` runs from the skill against a throwaway project, with a small http
 * server standing in for the canvas's own server, so the test sees exactly what drain sends.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

import * as integrity from "../comment-integrity.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const TOOL = path.join(HERE, "..");
const made = [];
const scratch = () => {
  const dir = mkdtempSync(path.join(tmpdir(), "canvas-history-answers-"));
  made.push(dir);
  return dir;
};
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

const ASKED = "Do you mean the first option is always preselected when someone lands here, or what? The rest reads fine";
const reopened = (round = {}) => ({
  id: "c17",
  screenId: "home",
  note: "I see no answer yet",
  createdAt: "2026-11-01T10:00:00.000Z",
  history: [
    { note: "Make the header teal", at: "2026-11-02T10:00:00.000Z" },
    { note: ASKED, at: "2026-11-03T10:00:00.000Z", ...round },
  ],
});

/* ------------------------------------------------------------------ the question detector */

test("an imperative ask to explain counts as a question, alone or at the end", () => {
  const note = { id: "c1", note: "Not sure what this is or where it comes from. explain" };
  assert.deepEqual(integrity.answerProblems(note, "Not sure what this is or where it comes from. explain"), []);
  assert.deepEqual(integrity.answerProblems(note, "explain"), []);
});

test("a quote holding a sentence that ends in a question mark counts, even with words after it", () => {
  const note = { id: "c2", note: "But how is the scene different from the background? Check the shipped code again before answering" };
  assert.deepEqual(integrity.answerProblems(note, note.note), []);
});

test("change requests stay change requests", () => {
  const note = { id: "c3", note: "Add an explanation of the fee under the total. Make the badge smaller. See /trips?tab=open" };
  assert.match(integrity.answerProblems(note, "Add an explanation of the fee under the total")[0], /not a question/);
  assert.match(integrity.answerProblems(note, "Make the badge smaller")[0], /not a question/);
  assert.match(integrity.answerProblems(note, "See /trips?tab=open")[0], /not a question/);
});

/* ------------------------------------------------------------------ a quote from an earlier round */

test("a question quoted from an earlier round is accepted, and names that round", () => {
  assert.deepEqual(integrity.answerProblems(reopened(), "Do you mean the first option is always preselected when someone lands here, or what?"), []);
  assert.equal(integrity.questionRound(reopened(), "Do you mean the first option is always preselected when someone lands here, or what?"), 2);
  assert.equal(integrity.questionRound({ id: "c9", note: "Why is this here?" }, "Why is this here?"), null, "the current words have no round number");
  assert.match(integrity.answerProblems(reopened(), "Is it broken?")[0], /not in the note/);
});

test("a round that already has an answer is not answered again from an older quote", () => {
  const answered = reopened({ answer: "Yes, the first option is preselected." });
  assert.match(integrity.answerProblems(answered, "Do you mean the first option is always preselected when someone lands here, or what?")[0], /round 2 already has an answer/);
});

/* ------------------------------------------------------------------ unanswered questions in earlier rounds */

test("an earlier round that asked something with no answer is listed, with the question to quote", () => {
  const waiting = integrity.unansweredQuestions(reopened());
  assert.deepEqual(waiting, [{ round: 2, question: "Do you mean the first option is always preselected when someone lands here, or what?" }]);
  assert.deepEqual(integrity.unansweredQuestions(reopened({ answer: "Yes." })), [], "answered");
  assert.deepEqual(integrity.unansweredQuestions({ id: "c4", note: "Still too dark", history: [{ note: "Make the header teal", at: "x" }] }), [], "a plain change request");
  assert.deepEqual(integrity.unansweredQuestions({ id: "c5", note: "Why is this here?" }), [{ round: 1, question: "Why is this here?" }], "a question in the current words waits too");
  assert.deepEqual(
    integrity.unansweredQuestions({ id: "c6", note: "ok", history: [{ note: "Not sure where this comes from. explain", at: "x" }] }),
    [{ round: 1, question: "Not sure where this comes from. explain" }],
  );
});

/* ------------------------------------------------------------------ drain, end to end against a stand-in canvas server */

/** A stand-in canvas server: answers every GET with `comments` and the declared screens, and records each PATCH body. */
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

/** A throwaway project whose `home` frame was photographed after the note, with a new picture, so a --shown-on would hold. */
function project() {
  const root = scratch();
  const shots = path.join(root, "design-canvas", "shots", "main");
  mkdirSync(shots, { recursive: true });
  writeFileSync(path.join(shots, "manifest.json"), JSON.stringify({ shots: [{ screenId: "home", capturedAt: "2026-11-05T10:00:00.000Z", hash: "new" }] }));
  return root;
}

function drain(root, args) {
  return new Promise((resolve) => {
    const base = { ...process.env };
    for (const key of Object.keys(base)) if (key.startsWith("CANVAS_")) delete base[key];
    const child = spawn(process.execPath, [path.join(TOOL, "drain.mjs"), "--canvas", "main", ...args, "--project", root], { cwd: root, env: base });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => (stdout += chunk));
    child.stderr.on("data", (chunk) => (stderr += chunk));
    child.on("close", (code) => resolve({ code, stdout, stderr }));
    setTimeout(() => child.kill("SIGKILL"), 60_000).unref();
  });
}

test("drain answers a question quoted from an earlier round, under that round", async () => {
  const server = await standIn([reopened()]);
  try {
    const root = project();
    writeFileSync(path.join(root, "question.txt"), ASKED);
    writeFileSync(path.join(root, "answer.txt"), "Yes: the first option is preselected on arrival.");
    const out = await drain(root, ["--ids", "c17", "--question-file", "question.txt", "--answer-file", "answer.txt", "--canvas-url", server.url]);
    assert.equal(out.code, 0, out.stderr);
    assert.deepEqual(server.sent, [{ id: "c17", consumed: true, answer: "Yes: the first option is preselected on arrival.", round: 2 }]);
  } finally {
    await server.close();
  }
});

test("drain --shown-on refuses a note whose earlier round asked something with no answer, naming the command that answers it", async () => {
  const server = await standIn([reopened()]);
  try {
    const out = await drain(project(), ["--ids", "c17", "--shown-on", "c17:home", "--canvas-url", server.url]);
    assert.equal(out.code, 1);
    assert.deepEqual(server.sent, [], "nothing was marked worked");
    assert.match(out.stderr, /c17/);
    assert.ok(out.stderr.includes(`"Do you mean the first option is always preselected when someone lands here, or what?"`), out.stderr);
    assert.match(out.stderr, /round 2/);
    assert.match(out.stderr, /drain\.mjs --canvas main --ids c17 --question-file \S+ --answer-file \S+/);
  } finally {
    await server.close();
  }
});

test("drain --shown-on still marks worked a note whose earlier question was answered, or whose earlier round was a change request", async () => {
  const plain = { id: "c18", screenId: "home", note: "Still too dark", createdAt: "2026-11-01T10:00:00.000Z", history: [{ note: "Make the header teal", at: "2026-11-02T10:00:00.000Z" }] };
  const server = await standIn([reopened({ answer: "Yes, the first option is preselected." }), plain]);
  try {
    const out = await drain(project(), ["--ids", "c17,c18", "--shown-on", "c17:home,c18:home", "--canvas-url", server.url]);
    assert.equal(out.code, 0, out.stderr);
    assert.deepEqual(server.sent, [{ ids: ["c17", "c18"], consumed: true, shownOn: { c17: ["home"], c18: ["home"] } }]);
  } finally {
    await server.close();
  }
});

test("drain says so, and fails, when an answer leaves another round's question unanswered", async () => {
  const two = { ...reopened(), note: "And where does the count come from?" };
  const server = await standIn([two]);
  try {
    const root = project();
    writeFileSync(path.join(root, "question.txt"), "And where does the count come from?");
    writeFileSync(path.join(root, "answer.txt"), "From the saved trips.");
    const out = await drain(root, ["--ids", "c17", "--question-file", "question.txt", "--answer-file", "answer.txt", "--canvas-url", server.url]);
    assert.deepEqual(server.sent, [{ id: "c17", consumed: true, answer: "From the saved trips." }], "the answer itself is written");
    assert.equal(out.code, 1);
    assert.match(out.stderr, /round 2/);
    assert.match(out.stderr, /drain\.mjs --canvas main --ids c17 --question-file \S+ --answer-file \S+/);
  } finally {
    await server.close();
  }
});
