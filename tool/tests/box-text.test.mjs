/**
 * What the agent writes in a note's box reads whole there (`boxTextProblems` in questions.mjs, through drain.mjs): a long question or
 * answer, or an option longer than its row, is handed back once, unwritten, and written only when sent again with --send-long; a
 * local address, a path, a file or code name are always refused; any number of options is written. And a question quoted from the reviewer's
 * own answer in the box counts as the note's words (`questionRound`).
 *
 *   node --test tool/tests/box-text.test.mjs
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

import { questionRound } from "../comment-integrity.mjs";
import { BOX_OPTION_MAX, BOX_TEXT_MAX, boxTextProblems, LONG_FLAG } from "../questions.mjs";

const TOOL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

test("a short, plain question passes; a long one is handed back with its length and the one instruction, and goes on the second send", () => {
  assert.deepEqual(boxTextProblems({ text: "Keep the shorter title? It reads cleaner on a phone.", options: ["Keep it", "Go back"] }), { refused: [], long: null });
  const long = "The heading and the picture compete for the same space. ".repeat(10);
  const back = boxTextProblems({ text: long, what: "answer" });
  assert.deepEqual(back.refused, []);
  assert.match(back.long, new RegExp(`the answer is ${long.trim().length} characters, more than the ${BOX_TEXT_MAX}`));
  assert.match(back.long, /so it was not written/);
  assert.match(back.long, /as briefly and naturally as to a person beside you; the reasoning and detail stay in your chat reply/);
  assert.match(back.long, new RegExp(`--${LONG_FLAG}`));
  assert.deepEqual(boxTextProblems({ text: long, sendLong: true }), { refused: [], long: null });
});

test("always refused, with the reason, a second send or not: local addresses and paths, file and code names; any number of options passes, a long one is handed back once", () => {
  const refused = (text, options = null) => boxTextProblems({ text, options, sendLong: true }).refused.join(" | ");
  for (const text of ["See http://localhost:3000/items", "It runs on 127.0.0.1", "The file is in ./app/items/page.tsx", "Look at /Users/me/project/notes"])
    assert.match(refused(text), /local address or a path/, text);
  for (const text of ["The fix is in image-editor-adjustment-filter.ts", "It calls applyFilter() twice"]) assert.match(refused(text), /file or code/, text);
  const ten = Array.from({ length: 10 }, (_, at) => `Name ${at + 1}`);
  assert.deepEqual(boxTextProblems({ text: "Which name fits the button?", options: ten }), { refused: [], long: null }, "ten options are written");
  const longOption = boxTextProblems({ text: "Which one?", options: ["A", "x".repeat(BOX_OPTION_MAX + 1)] });
  assert.deepEqual(longOption.refused, []);
  assert.match(longOption.long, new RegExp(`an option is ${BOX_OPTION_MAX + 1} characters, more than the ${BOX_OPTION_MAX} its row shows whole, so nothing was written`));
  assert.match(longOption.long, new RegExp(`--${LONG_FLAG}`));
  assert.deepEqual(boxTextProblems({ text: "Which one?", options: ["A", "x".repeat(BOX_OPTION_MAX + 1)], sendLong: true }), { refused: [], long: null }, "written on the second send");
});

test("a question quoted from the reviewer's own answer in the box counts as the note's words", () => {
  const comment = { id: "c4", note: "The heading feels crowded.", answer: { text: "Moved it.", at: "x", reply: { option: null, text: "Better. Could the picture sit lower too?", at: "y" } } };
  assert.equal(questionRound(comment, "Could the picture sit lower too?"), null);
  assert.equal(questionRound({ ...comment, answer: { text: "Moved it.", at: "x" } }, "Could the picture sit lower too?"), undefined);
});

/** A canvas server stand-in that serves one note and counts the writes drain sends. */
async function stub() {
  const writes = [];
  const comments = [{ id: "c1", kind: "note", screenId: "home", note: "Which title reads better?", createdAt: "2026-11-01T08:00:00.000Z", handedOffAt: "2026-11-01T08:01:00.000Z", consumedAt: null }];
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      if (req.method !== "GET") writes.push({ method: req.method, body });
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(req.method === "GET" ? { comments } : { comments }));
    });
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  return { base: `http://127.0.0.1:${server.address().port}`, writes, close: () => new Promise((done) => server.close(done)) };
}
const drain = (root, args) =>
  new Promise((resolve) => {
    let out = "";
    const child = spawn(process.execPath, [path.join(TOOL, "drain.mjs"), ...args, "--project", root], { cwd: root });
    child.stdout.on("data", (chunk) => (out += chunk));
    child.stderr.on("data", (chunk) => (out += chunk));
    child.on("close", (code) => resolve({ code, out }));
  });

test("drain hands a long question back unwritten, writes it on the second send with --send-long, and refuses a path either way", async () => {
  const server = await stub();
  const root = mkdtempSync(path.join(tmpdir(), "box-text-"));
  made.push(root);
  mkdirSync(path.join(root, "design-canvas"), { recursive: true });
  writeFileSync(path.join(root, "design-canvas", "settings.json"), "{}\n");
  const long = path.join(root, "long.txt");
  writeFileSync(long, "Two titles are on the table, and each has a reason behind it. ".repeat(8));
  const pathy = path.join(root, "path.txt");
  writeFileSync(pathy, "Should the title in app/home/page.tsx stay?");
  try {
    const args = (file, ...more) => ["--canvas", "sample", "--canvas-url", server.base, "--ids", "c1", "--ask-file", file, "--kind", "with-result", ...more];
    const first = await drain(root, args(long));
    assert.equal(first.code, 1, first.out);
    assert.match(first.out, /the question is \d+ characters, more than the 400 the box shows whole, so it was not written/);
    assert.equal(server.writes.length, 0, "nothing written on the first send");
    const refused = await drain(root, args(pathy, `--${LONG_FLAG}`));
    assert.equal(refused.code, 1, refused.out);
    assert.match(refused.out, /not written: .*file or code/);
    assert.equal(server.writes.length, 0, "a path is never written");
    const second = await drain(root, args(long, `--${LONG_FLAG}`));
    assert.equal(second.code, 0, second.out);
    assert.equal(server.writes.length, 1, "written on the deliberate second send");
  } finally {
    await server.close();
  }
});
