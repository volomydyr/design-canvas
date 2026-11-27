/**
 * A note whose record holds an answer the reviewer already answered and a newer question still waiting (the shape a real canvas
 * held), through the canvas's own server and the real drain, no browser:
 *   - a pick sent in the box goes to the newer question, never refused as "already taken" for the earlier answer's reply
 *   - an answer the reviewer gave in the chat is recorded on the question with `drain.mjs --from-chat`, marked as recorded from
 *     the chat, after which the note is drained as any answered one; never on a note whose box waits for no answer
 *
 *   node --test tool/tests/stuck-question.test.mjs
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { THREAD } from "./fixtures/comment-thread/thread.mjs";
import { buildLabCanvas } from "./lab-canvas.mjs";

const SKILL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const ID = "c1";

async function withStuck(fn) {
  const out = mkdtempSync(path.join(tmpdir(), "canvas-stuck-question-"));
  const before = process.env.CANVAS_ANSWERS_FILE;
  try {
    await buildLabCanvas({ out, reviewing: false });
    process.env.CANVAS_ANSWERS_FILE = path.join(out, "machine", "answers.json");
    const canvasDir = path.join(out, "design-canvas");
    const { commentPaths, readCommentFile, writeCommentFile } = await import(pathToFileURL(path.join(SKILL, "core", "comment-file.mjs")).href);
    const paths = commentPaths(canvasDir, "sample");
    const file = await readCommentFile(paths);
    const t = (minute, second = 0) => new Date(Date.UTC(2026, 10, 20, 13, minute, second)).toISOString();
    const stuck = {
      note: THREAD.note,
      consumedAt: null,
      stale: true,
      handedOffAt: t(42, 59),
      answer: { text: THREAD.answer.text, at: t(29, 41), options: THREAD.answer.options, reply: { option: null, text: THREAD.reply, at: t(42, 59) } },
      walkKeptAt: null,
      question: { text: THREAD.question.text, at: t(43, 58), options: THREAD.question.options },
      askedFor: t(42, 59),
    };
    await writeCommentFile(paths, { ...file, comments: file.comments.map((one) => (one.id === ID ? { ...one, ...stuck } : one)) });
    mkdirSync(path.join(canvasDir, "rounds", "sample"), { recursive: true });
    writeFileSync(path.join(canvasDir, "rounds", "sample", `taken-reply-${ID}.json`), JSON.stringify({ id: ID, at: t(42, 59) }));
    const { canvasApp, listenAnyPort } = await import(pathToFileURL(path.join(SKILL, "tool", "server", "app.mjs")).href);
    const app = await canvasApp({ projectRoot: out, recapture: () => null });
    const { port, close } = await listenAnyPort(app.handle, app.upgrade);
    try {
      await fn({ out, base: `http://127.0.0.1:${port}`, record: async (id = ID) => (await readCommentFile(paths)).comments.find((one) => one.id === id) });
    } finally {
      app.stop?.();
      await close();
    }
  } finally {
    if (before === undefined) delete process.env.CANVAS_ANSWERS_FILE;
    else process.env.CANVAS_ANSWERS_FILE = before;
    rmSync(out, { recursive: true, force: true });
  }
}
const drain = (out, base, args) =>
  new Promise((resolve) => {
    let text = "";
    const child = spawn(process.execPath, [path.join(SKILL, "tool", "drain.mjs"), "--canvas", "sample", "--canvas-url", base, ...args, "--project", out], { cwd: out });
    child.stdout.on("data", (chunk) => (text += chunk));
    child.stderr.on("data", (chunk) => (text += chunk));
    child.on("close", (code) => resolve({ code, out: text }));
  });

test("a pick in the box goes to the newer question, never refused for the earlier answer's reply", async () => {
  await withStuck(async ({ base, record }) => {
    const response = await fetch(`${base}/api/design-canvas/comments?canvas=sample`, {
      method: "PATCH",
      headers: { "content-type": "application/json", origin: base, "sec-fetch-site": "same-origin" },
      body: JSON.stringify({ id: ID, reply: { option: 1 } }),
    });
    const body = await response.text();
    assert.equal(response.status, 200, body);
    const after = await record();
    assert.equal(after.question.reply?.option, 1, "the pick is the question's");
    assert.equal(after.answer.reply.text, THREAD.reply, "the earlier answer keeps its own reply");
  });
});

test("an answer given in the chat is recorded on the waiting question with --from-chat, marked so, and the note drains as answered", async () => {
  await withStuck(async ({ out, base, record }) => {
    const short = await drain(out, base, ["--ids", ID, "--from-chat", "yes please"]);
    assert.equal(short.code, 1, short.out);
    assert.match(short.out, /four words at least/);
    const elsewhere = await drain(out, base, ["--ids", "c2", "--from-chat", "they want the first option"]);
    assert.equal(elsewhere.code, 1, elsewhere.out);
    assert.match(elsewhere.out, /holds no question waiting for an answer/);
    const blocked = await drain(out, base, ["--ids", ID, "--shown-on", `${ID}:welcome`]);
    assert.match(blocked.out, /waits for the reviewer's answer/, "before the chat answer is recorded, the note waits");
    const recorded = await drain(out, base, ["--ids", ID, "--from-chat", "They want the date beside the title", "--pick", "1"]);
    assert.equal(recorded.code, 0, recorded.out);
    const after = await record();
    assert.equal(after.question.reply.text, "They want the date beside the title");
    assert.equal(after.question.reply.option, 1);
    assert.equal(after.question.reply.fromChat, true, "marked as recorded from the chat");
    const again = await drain(out, base, ["--ids", ID, "--from-chat", "They changed their mind about it"]);
    assert.equal(again.code, 1, "a question already answered takes no second chat answer");
    const drained = await drain(out, base, ["--ids", ID, "--shown-on", `${ID}:welcome`]);
    assert.doesNotMatch(drained.out, /waits for the reviewer's answer/, drained.out);
  });
});
