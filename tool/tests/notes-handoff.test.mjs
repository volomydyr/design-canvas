/**
 * Notes are the reviewer's until Hand Off, and the drain's ways to work a note without guessing or moving it.
 *
 *   node --test tool/tests/notes-handoff.test.mjs
 *
 * What these tests prove:
 *   - `drain.mjs --list` prints only what a Hand Off carried (`handedOffAt`); for the rest one line with a count, never their words
 *     or ids. A record from before Hand Off was recorded (no `handedOffAt`) counts as carried. `--ids` refuses a record no Hand Off
 *     carried; `--before-handoff` lifts that and says so. `--all` and the "still waiting" line name only carried records.
 *   - `verdicts.mjs list` shows only the likes a Hand Off carried, and counts the rest.
 *   - `--removed` marks a note worked with no frame, only once its frame is out of the declaration.
 *   - `--shown-on` refuses another screen for a note whose own frame is gone (a successors entry used for a removal), and takes a
 *     frame of the same page (a rename).
 *   - `--ask-file` asks in one note's box, once per Hand Off of a note, only on a note a Hand Off carried, with as many options as it needs; a note whose
 *     question waits for the reviewer is not drained.
 *
 * `drain.mjs` runs from the skill against a throwaway project, with a small http server standing in for the canvas's own server.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const TOOL = path.join(HERE, "..");
const made = [];
const scratch = () => {
  const dir = mkdtempSync(path.join(tmpdir(), "canvas-notes-handoff-"));
  made.push(dir);
  return dir;
};
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

const SENT = "2026-11-02T10:00:00.000Z";
const note = (id, extra = {}) => ({ id, screenId: "home", note: `words of ${id}`, createdAt: "2026-11-01T10:00:00.000Z", ...extra });

/** A stand-in canvas server: answers every GET with `comments` and the declared screens, and records each PATCH body. */
async function standIn(comments, screens = ["home", "list"]) {
  const sent = [];
  const server = http.createServer((request, response) => {
    response.setHeader("content-type", "application/json");
    let body = "";
    request.on("data", (chunk) => (body += chunk));
    request.on("end", () => {
      if (request.method === "PATCH") sent.push(JSON.parse(body));
      response.end(JSON.stringify({ comments, screens: screens.map((id) => ({ id })) }));
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { sent, url: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((resolve) => server.close(resolve)) };
}

/** A throwaway project whose frames were photographed after the notes, at the given addresses. */
function project(urls = { home: "/home", list: "/list" }) {
  const root = scratch();
  const shots = path.join(root, "design-canvas", "shots", "main");
  mkdirSync(shots, { recursive: true });
  writeFileSync(
    path.join(shots, "manifest.json"),
    JSON.stringify({ shots: Object.entries(urls).map(([screenId, url]) => ({ screenId, url, capturedAt: "2026-11-05T10:00:00.000Z", hash: `new-${screenId}` })) }),
  );
  return root;
}

const cleanEnv = (root) => {
  const base = { ...process.env };
  for (const key of Object.keys(base)) if (key.startsWith("CANVAS_")) delete base[key];
  return { ...base, CANVAS_ANSWERS_FILE: path.join(root, "machine", "answers.json")};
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
const drain = (root, args) => run("drain.mjs", root, ["--canvas", "main", ...args]);

/* ------------------------------------------------------------------ notes are the reviewer's until Hand Off */

test("--list prints only what a Hand Off carried, and counts the rest without words or ids", async () => {
  const server = await standIn([
    note("c1", { handedOffAt: SENT }),
    note("c2", { handedOffAt: null, note: "the reviewer is still writing this one" }),
    note("c3"),
    note("c4", { handedOffAt: null, note: "and this one" }),
  ]);
  try {
    const out = await drain(project(), ["--list", "--canvas-url", server.url]);
    assert.equal(out.code, 0, out.stderr);
    assert.match(out.stdout, /c1 {2}home/);
    assert.match(out.stdout, /c3 {2}home/, "a note from before Hand Off was recorded counts as handed off");
    assert.doesNotMatch(out.stdout, /c2|c4|still writing|and this one/);
    assert.match(out.stdout, /2 more notes the reviewer has not handed off yet/);
  } finally {
    await server.close();
  }
});

test("--ids refuses a note no Hand Off carried; --before-handoff lifts it and says so", async () => {
  const server = await standIn([note("c1", { handedOffAt: SENT }), note("c2", { handedOffAt: null, note: "not yet sent" })]);
  try {
    const root = project();
    const refused = await drain(root, ["--ids", "c2", "--shown-on", "c2:home", "--canvas-url", server.url]);
    assert.equal(refused.code, 1);
    assert.deepEqual(server.sent, []);
    assert.match(refused.stderr, /still the reviewer's: no Hand Off carried it/);
    assert.match(refused.stderr, /--before-handoff/);
    assert.doesNotMatch(refused.stderr + refused.stdout, /not yet sent/);

    const early = await drain(root, ["--list", "--before-handoff", "--canvas-url", server.url]);
    assert.equal(early.code, 0, early.stderr);
    assert.match(early.stdout, /--before-handoff: 1 note\(s\) the reviewer has not handed off yet are included/);
    assert.match(early.stdout, /not yet sent/);

    const worked = await drain(root, ["--ids", "c2", "--shown-on", "c2:home", "--before-handoff", "--canvas-url", server.url]);
    assert.equal(worked.code, 0, worked.stderr);
    assert.deepEqual(server.sent, [{ ids: ["c2"], consumed: true, shownOn: { c2: ["home"] } }]);
  } finally {
    await server.close();
  }
});

test("--all and the still-waiting line take only carried records, with a count for the rest", async () => {
  const like = (id, extra) => ({ ...note(id), kind: "like", note: "Liked.", ...extra });
  const server = await standIn([like("c1", { handedOffAt: SENT }), like("c2", { handedOffAt: null, screenId: "list" }), like("c3")]);
  try {
    const out = await drain(project(), ["--all", "--canvas-url", server.url]);
    assert.equal(out.code, 0, out.stderr);
    assert.deepEqual(server.sent, [{ ids: ["c1", "c3"], consumed: true, shownOn: {} }]);
    assert.match(out.stdout, /still waiting: c1, c3/, "the stand-in answers with the same records, so they read as still waiting");
    assert.doesNotMatch(out.stdout, /c2/);
    assert.match(out.stdout, /1 more note the reviewer has not handed off yet/);
  } finally {
    await server.close();
  }
});

test("verdicts.mjs list shows only the likes a Hand Off carried and counts the rest", async () => {
  const root = scratch();
  process.env.CANVAS_ANSWERS_FILE = path.join(root, "machine", "answers.json");
  const { commentPaths, writeCommentFile } = await import(pathToFileURL(path.join(TOOL, "..", "core", "comment-file.mjs")).href);
  await writeCommentFile(commentPaths(path.join(root, "design-canvas"), "main"), {
    comments: [
      { ...note("c1", { screenId: "opt-1" }), kind: "like", note: "Liked.", handedOffAt: SENT },
      { ...note("c2", { screenId: "opt-2" }), kind: "dislike", note: "Disliked.", handedOffAt: null },
    ],
  });
  const out = await run("verdicts.mjs", root, ["list", "--canvas", "main"]);
  assert.equal(out.code, 0, out.stderr);
  assert.match(out.stdout, /like +opt-1/);
  assert.doesNotMatch(out.stdout, /opt-2|c2/);
  assert.match(out.stdout, /1 more like or dislike the reviewer has not handed off yet/);
  const early = await run("verdicts.mjs", root, ["list", "--canvas", "main", "--before-handoff"]);
  assert.match(early.stdout, /dislike +opt-2/);
  assert.match(early.stdout, /--before-handoff: 1 like\(s\) or dislike\(s\)/);
});

test("--list lists the carried notes in the order the reviewer wrote them, with each one's place and time", async () => {
  const server = await standIn([
    note("c2", { handedOffAt: SENT, screenId: "list", createdAt: "2026-11-01T10:05:00.000Z" }),
    note("c9", { handedOffAt: SENT, screenId: "home", createdAt: "2026-11-01T10:01:00.000Z" }),
    note("c5", { handedOffAt: SENT, screenId: "list", createdAt: "2026-11-01T10:03:00.000Z" }),
  ]);
  try {
    const out = await drain(project(), ["--list", "--canvas-url", server.url]);
    assert.equal(out.code, 0, out.stderr);
    assert.match(out.stdout, /listed in the order the reviewer wrote them, oldest first/);
    const heads = out.stdout.split("\n").filter((line) => /^  c\d+ /.test(line));
    assert.deepEqual(heads.map((line) => line.trim().split(/\s+/)[0]), ["c9", "c5", "c2"]);
    assert.match(heads[0], /written 1st of 3, 2026-11-01 10:01 UTC$/);
    assert.match(heads[2], /written 3rd of 3, 2026-11-01 10:05 UTC$/);
  } finally {
    await server.close();
  }
});

/* ------------------------------------------------------------------ a note that asked to remove its own frame */

test("--removed marks a note worked with no frame, once its frame is out of the declaration; --remove-frame is named only with a question map", async () => {
  const server = await standIn([note("c5", { handedOffAt: SENT, screenId: "gone-option", note: "Remove this option" }), note("c6", { handedOffAt: SENT })]);
  try {
    const root = project();
    const still = await drain(root, ["--ids", "c6", "--removed", "--canvas-url", server.url]);
    assert.equal(still.code, 1);
    assert.match(still.stderr, /its frame home is still declared\. Take it out of the declaration first/);
    assert.doesNotMatch(still.stderr, /explore-map\.mjs/, "a canvas without a question map has no --remove-frame step");
    mkdirSync(path.join(root, "design-canvas", "project", "explore", "main"), { recursive: true });
    writeFileSync(path.join(root, "design-canvas", "project", "explore", "main", "map.json"), "{}");
    const mapped = await drain(root, ["--ids", "c6", "--removed", "--canvas-url", server.url]);
    assert.equal(mapped.code, 1);
    assert.match(mapped.stderr, /--remove-frame home/);
    const out = await drain(root, ["--ids", "c5", "--removed", "--canvas-url", server.url]);
    assert.equal(out.code, 0, out.stderr);
    assert.deepEqual(server.sent, [{ ids: ["c5"], consumed: true, removed: true }]);
    assert.match(out.stdout, /^closed c5 \(.*gone-option\): its screen was taken out as asked, so nothing waits for the reviewer\. Say in the chat which screen you removed\./m);
  } finally {
    await server.close();
  }
});

test("--shown-on refuses another screen for a note whose own frame is gone, and takes a frame of the same page", async () => {
  const moved = note("c7", { handedOffAt: SENT, screenId: "list", movedFrom: "old-option", movedFromRoute: "/options/three-tiles", note: "Remove this option" });
  const server = await standIn([moved]);
  try {
    const elsewhere = await drain(project({ home: "/home", list: "/options/tile-3" }), ["--ids", "c7", "--shown-on", "c7:list", "--canvas-url", server.url]);
    assert.equal(elsewhere.code, 1);
    assert.deepEqual(server.sent, []);
    assert.match(elsewhere.stderr, /c7 was written on old-option, which is gone, and list is another screen/);
    assert.match(elsewhere.stderr, /--removed/);
    const renamed = await drain(project({ home: "/home", list: "/options/three-tiles?state=open" }), ["--ids", "c7", "--shown-on", "c7:list", "--canvas-url", server.url]);
    assert.equal(renamed.code, 0, renamed.stderr);
    assert.deepEqual(server.sent, [{ ids: ["c7"], consumed: true, shownOn: { c7: ["list"] } }]);
  } finally {
    await server.close();
  }
});

/* ------------------------------------------------------------------ a question in one note's box */

test("--ask-file asks in one note's box with its options, once per Hand Off of a note, and only on a carried note", async () => {
  const server = await standIn([
    note("c8", { handedOffAt: SENT }),
    note("c9", { handedOffAt: null }),
    note("c10", { handedOffAt: SENT, question: { text: "Which one?", at: SENT } }),
  ]);
  try {
    const root = project();
    writeFileSync(path.join(root, "ask.txt"), "Should the badge move with the title, or stay in the corner?");
    writeFileSync(path.join(root, "options.txt"), "Move with the title\n\nStay in the corner\n");
    const asked = await drain(root, ["--ids", "c8", "--ask-file", "ask.txt", "--kind", "with-result", "--options-file", "options.txt", "--canvas-url", server.url]);
    assert.equal(asked.code, 0, asked.stderr);
    assert.deepEqual(server.sent, [{ id: "c8", ask: "Should the badge move with the title, or stay in the corner?", kind: "with-result", options: ["Move with the title", "Stay in the corner"] }]);
    assert.match(asked.stdout, /Leave c8 out of --drain/);

    const unsent = await drain(root, ["--ids", "c9", "--ask-file", "ask.txt", "--kind", "with-result", "--canvas-url", server.url]);
    assert.equal(unsent.code, 1);
    const twice = await drain(root, ["--ids", "c10", "--ask-file", "ask.txt", "--kind", "with-result", "--canvas-url", server.url]);
    assert.equal(twice.code, 1);
    assert.match(twice.stderr, /one question per Hand Off of a note/);
    /* Any number of options is written; an empty list is no list. */
    writeFileSync(path.join(root, "none.txt"), "\n");
    const none = await drain(root, ["--ids", "c8", "--ask-file", "ask.txt", "--kind", "with-result", "--options-file", "none.txt", "--canvas-url", server.url]);
    assert.equal(none.code, 1);
    assert.match(none.stderr, /one option per line, one or more of them/);
    assert.equal(server.sent.length, 1, "nothing else was sent");
  } finally {
    await server.close();
  }
});

test("a note reopened and handed off again can be asked about once more; within one Hand Off, never twice", async () => {
  const AGAIN = "2026-11-04T10:00:00.000Z";
  const server = await standIn([
    /* Asked in its first Hand Off, answered, worked, reopened, and handed off again. */
    note("c15", { handedOffAt: AGAIN, askedFor: SENT, question: null, history: [{ note: "Earlier words", at: "2026-11-03T10:00:00.000Z", question: { text: "Which?", at: SENT, reply: { option: 1, text: null, at: SENT } } }] }),
    /* Asked in this Hand Off and answered: still this Hand Off. */
    note("c16", { handedOffAt: SENT, askedFor: SENT, question: { text: "Which?", at: SENT, reply: { option: null, text: "Left", at: SENT } } }),
    /* Asked in this Hand Off, then the reviewer edited the words instead of answering: still this Hand Off. */
    note("c17", { handedOffAt: SENT, askedFor: SENT, question: null, editedAt: AGAIN }),
  ]);
  try {
    const root = project();
    writeFileSync(path.join(root, "ask.txt"), "Left or right?");
    const again = await drain(root, ["--ids", "c15", "--ask-file", "ask.txt", "--kind", "with-result", "--canvas-url", server.url]);
    assert.equal(again.code, 0, again.stderr);
    assert.deepEqual(server.sent, [{ id: "c15", ask: "Left or right?", kind: "with-result" }]);
    for (const id of ["c16", "c17"]) {
      const twice = await drain(root, ["--ids", id, "--ask-file", "ask.txt", "--kind", "with-result", "--canvas-url", server.url]);
      assert.equal(twice.code, 1, id);
      assert.match(twice.stderr, /once already in this Hand Off: one question per Hand Off of a note/);
    }
    assert.equal(server.sent.length, 1);
  } finally {
    await server.close();
  }
});

test("a note whose question waits for the reviewer is not drained, and the others still are listed", async () => {
  const server = await standIn([note("c11", { handedOffAt: SENT, question: { text: "Which one?", at: SENT, options: ["A", "B"] } })]);
  try {
    const root = project();
    const out = await drain(root, ["--ids", "c11", "--shown-on", "c11:home", "--canvas-url", server.url]);
    assert.equal(out.code, 1);
    assert.match(out.stderr, /waits for the reviewer's answer/);
    assert.deepEqual(server.sent, []);
    const list = await drain(root, ["--list", "--canvas-url", server.url]);
    assert.match(list.stdout, /you asked \(waiting for the reviewer's answer\):\n +Which one\?\n +1\. A\n +2\. B/);
  } finally {
    await server.close();
  }
});

test("an answer may carry options, read one per line", async () => {
  const server = await standIn([note("c12", { handedOffAt: SENT, note: "Which wording reads better here?" })]);
  try {
    const root = project();
    writeFileSync(path.join(root, "q.txt"), "Which wording reads better here?");
    writeFileSync(path.join(root, "a.txt"), "Three that fit the space:");
    writeFileSync(path.join(root, "o.txt"), "Save changes\nSave\nKeep edits\n");
    const out = await drain(root, ["--ids", "c12", "--question-file", "q.txt", "--answer-file", "a.txt", "--options-file", "o.txt", "--canvas-url", server.url]);
    assert.equal(out.code, 0, out.stderr);
    assert.deepEqual(server.sent, [{ id: "c12", consumed: true, answer: "Three that fit the space:", options: ["Save changes", "Save", "Keep edits"] }]);
  } finally {
    await server.close();
  }
});
