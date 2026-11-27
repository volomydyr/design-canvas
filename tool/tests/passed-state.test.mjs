/**
 * Only a finished round reaches the canvas (tool/passed-state.mjs): the record a pass writes, the review file as a person's page
 * is served it, what counts as unfinished, a pass killed at any moment, and the canvas server's two views (a person's page and a
 * tool). No browser.
 *
 * Run: node --test tool/tests/passed-state.test.mjs
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { heldComments, LIVE_HEADER, ownerOf, passedReader, readPassed, recordPassed, unfinishedRound, wantsPassed } from "../passed-state.mjs";
import { ANSWER, ASKED_NOTE, CHANGED_FRAME, NEW_FRAME, QUESTION, sampleRound, SLUG, WORKED_NOTE } from "./whole-round-fixture.mjs";

const TOOL = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
const folder = () => {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), "passed-state-")));
  made.push(dir);
  return path.join(dir, "design-canvas");
};
const put = (canvasDir, rel, text) => {
  const file = path.join(canvasDir, ...rel.split("/"));
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
};

test("a pass records the canvas's files by their bytes; the record then answers for them, whatever the files become", () => {
  const canvasDir = folder();
  put(canvasDir, "shots/tasks/manifest.json", '{"shots":[{"screenId":"home","hash":"a"}]}');
  put(canvasDir, "shots/tasks/home.webp", "first picture");
  put(canvasDir, "shots/tasks/small/home.webp", "first small");
  put(canvasDir, "shots/tasks/home.webp.123.tmp", "half a picture");
  put(canvasDir, "shots/_system/manifest.json", '{"sets":[]}');
  /* A canvas that never passed, finished and photographed: served as it is (unpassed-canvas.test.mjs holds the other cases). */
  put(canvasDir, "shots/other/manifest.json", '{"shots":[{"screenId":"start","hash":"b"}]}');
  put(canvasDir, "comments/tasks.json", JSON.stringify({ comments: [{ id: "c1", screenId: "home" }], waiting: { home: "changed" } }));
  assert.equal(recordPassed(canvasDir, "tasks", { declaration: { title: "Tasks", flows: [] } }), 3, "the temporary file is no part of it");
  const reader = passedReader(canvasDir);
  put(canvasDir, "shots/tasks/home.webp", "second picture");
  put(canvasDir, "shots/tasks/detail.webp", "a new frame");
  const at = (rel) => reader.resolve(path.join(canvasDir, ...rel.split("/")));
  assert.equal(readFileSync(at("shots/tasks/home.webp"), "utf8"), "first picture");
  assert.equal(readFileSync(at("shots/tasks/small/home.webp"), "utf8"), "first small");
  assert.equal(existsSync(at("shots/tasks/detail.webp")), false, "a file the round had not is not there");
  assert.equal(at("shots/_system/manifest.json"), path.join(canvasDir, "shots", "_system", "manifest.json"), "the Design System never passed: as it is");
  assert.equal(at("comments/tasks.json"), path.join(canvasDir, "comments", "tasks.json"), "the review file is always read as it is");
  assert.deepEqual(reader.canvases({ tasks: { title: "Tasks, edited", flows: [] }, other: { title: "Other", flows: [] } }), {
    tasks: { title: "Tasks", flows: [] },
    other: { title: "Other", flows: [] },
  });
  assert.deepEqual([...reader.pictured("tasks")], ["home"]);
  /* The next pass: the record follows, and blobs no record names are gone. */
  recordPassed(canvasDir, "tasks", { declaration: { title: "Tasks, edited", flows: [] } });
  assert.equal(readFileSync(at("shots/tasks/home.webp"), "utf8"), "second picture");
  assert.equal(readFileSync(at("shots/tasks/detail.webp"), "utf8"), "a new frame");
  assert.equal(readdirSync(path.join(canvasDir, "rounds", "_passed", "tasks", "blobs")).length, 4);
});

test("which record owns a path", () => {
  assert.equal(ownerOf("shots/tasks/home.webp"), "tasks");
  assert.equal(ownerOf("shots/tasks/previous/index.json"), "tasks");
  assert.equal(ownerOf("evidence/tasks/today.png"), "tasks");
  assert.equal(ownerOf("shots/_system/button/default.png"), "design-system");
  assert.equal(ownerOf("shots/_system-previous/index.json"), "design-system");
  assert.equal(ownerOf("shots/_cleanup/c1.png"), "design-system");
  assert.equal(ownerOf("generated/cleanup.json"), "design-system");
  assert.equal(ownerOf("comments/tasks.json"), null);
  assert.equal(ownerOf("shots/legacy.webp"), null);
});

test("the review file as a person's page is served it: the round's work held back, the reviewer's own and the agent's questions as they are", () => {
  const passed = {
    comments: [
      { id: "c1", screenId: "home", note: "a", consumedAt: null },
      { id: "c2", screenId: "home", note: "b", consumedAt: "2026-11-01T10:00:00.000Z", answer: { text: "old" } },
      { id: "c3", screenId: "gone", note: "c", label: "Gone", route: "/gone" },
      { id: "c4", screenId: "list", note: "d", shotHash: "h1" },
      { id: "c5", screenId: "list", note: "e" },
    ],
    waiting: { home: "changed", list: "new" },
  };
  const live = {
    comments: [
      /* Worked this round. */
      { id: "c1", screenId: "home", note: "a", consumedAt: "2026-11-23T10:00:00.000Z", answer: { text: "done" }, shownOn: ["home"], walkKeptAt: null },
      /* Reopened by the reviewer after the pass (new words, back to them), then worked again this round. */
      { id: "c2", screenId: "home", note: "b, again", consumedAt: "2026-11-23T10:00:00.000Z", answer: { text: "new" }, history: [{ note: "b" }] },
      /* Moved by the capture to a successor frame. */
      { id: "c3", screenId: "next", note: "c", label: "Next", route: "/next", movedFrom: "gone" },
      /* Marked stale by the capture. */
      { id: "c4", screenId: "list", note: "d", shotHash: "h1", stale: true },
      /* Edited by the reviewer, and the agent's question in its box. */
      { id: "c5", screenId: "list", note: "e, edited", editedAt: "2026-11-23T09:00:00.000Z", question: { text: "Which one?", at: "x" } },
      /* Written by the reviewer during the round. */
      { id: "c6", screenId: "home", note: "f" },
    ],
    /* `list` approved by the reviewer; `detail` queued by the round. */
    waiting: { home: "changed", detail: "new" },
  };
  const shown = heldComments(live, passed);
  const by = Object.fromEntries(shown.comments.map((one) => [one.id, one]));
  assert.equal(by.c1.consumedAt, null);
  assert.equal(by.c1.answer, undefined);
  assert.equal(by.c1.shownOn, undefined);
  assert.equal(by.c2.consumedAt, null, "a reopened note shows reopened, not the round's work");
  assert.equal(by.c2.answer, undefined);
  assert.equal(by.c2.note, "b, again");
  assert.deepEqual([by.c3.screenId, by.c3.label, by.c3.route, by.c3.movedFrom], ["gone", "Gone", "/gone", undefined]);
  assert.equal(by.c4.stale, undefined);
  assert.equal(by.c5.note, "e, edited");
  assert.deepEqual(by.c5.question, { text: "Which one?", at: "x" });
  assert.equal(by.c6.note, "f");
  assert.deepEqual(shown.waiting, { home: "changed" });
  assert.deepEqual(heldComments(live, { comments: live.comments, waiting: live.waiting }), { ...live }, "after the pass, the file as it is");
});

test("unfinished: an open round, a snap that did not end ready, a declared frame whose capture failed", () => {
  const canvasDir = folder();
  assert.equal(unfinishedRound(canvasDir, "tasks"), null);
  put(canvasDir, "rounds/tasks/20261123-100000/open", "x");
  assert.match(unfinishedRound(canvasDir, "tasks"), /did not pass/);
  put(canvasDir, "rounds/tasks/20261123-110000/delta.json", "{}");
  assert.equal(unfinishedRound(canvasDir, "tasks"), null, "only the newest round counts");
  put(canvasDir, "generated/tasks.snap.json", JSON.stringify({ ready: null, pid: 1 }));
  assert.match(unfinishedRound(canvasDir, "tasks"), /snap/);
  put(canvasDir, "generated/tasks.snap.json", JSON.stringify({ ready: true }));
  put(canvasDir, "rounds/tasks/last-run.json", JSON.stringify({ failed: ["home"], why: {} }));
  assert.match(unfinishedRound(canvasDir, "tasks"), /failed/);
  assert.equal(unfinishedRound(canvasDir, "tasks", { declared: new Set(["list"]) }), null, "a frame the canvas no longer has is owed nothing");
});

test("a person's page, and nothing else, is served the passed round", () => {
  const browser = new Request("http://localhost/x", { headers: { "sec-fetch-site": "same-origin" } });
  const tool = new Request("http://localhost/x", { headers: { "sec-fetch-mode": "cors" } });
  const check = new Request("http://localhost/x", { headers: { "sec-fetch-site": "same-origin", [LIVE_HEADER]: "live" } });
  assert.deepEqual([wantsPassed(browser), wantsPassed(tool), wantsPassed(check)], [true, false, false]);
});

test("a pass killed at any moment leaves a whole record: the last passed round's or the new one's, every file it names there", async () => {
  const canvasDir = folder();
  const frames = 300;
  const write = (word) => {
    put(canvasDir, "shots/tasks/manifest.json", JSON.stringify({ word, shots: Array.from({ length: frames }, (_, at) => ({ screenId: `f${at}` })) }));
    for (let at = 0; at < frames; at += 1) put(canvasDir, `shots/tasks/f${at}.webp`, `${word} ${at} ${"x".repeat(4000)}`);
  };
  write("w0");
  recordPassed(canvasDir, "tasks", { declaration: { title: "w0", flows: [] } });
  const script = `import { recordPassed } from ${JSON.stringify(pathToFileURL(path.join(TOOL, "passed-state.mjs")).href)};
recordPassed(${JSON.stringify(canvasDir)}, "tasks", { declaration: { title: process.argv[1], flows: [] } });`;
  let last = "w0";
  const seen = new Set();
  /* From before the pass begins to well after it ends: node's start alone takes some tens of milliseconds. */
  const delays = [20, 45, 70, 90, 110, 130, 150, 180, 220, 280, 400, 700, 1200];
  for (let attempt = 1; attempt <= delays.length; attempt += 1) {
    /* Every attempt's files are new bytes, so the pass killed has a whole round of blobs to write. */
    const word = `w${attempt}`;
    write(word);
    const child = spawn(process.execPath, ["--input-type=module", "-e", script, word], { stdio: "ignore" });
    const exited = new Promise((done) => child.once("exit", done));
    await new Promise((done) => setTimeout(done, delays[attempt - 1]));
    child.kill("SIGKILL");
    await exited;
    const index = readPassed(canvasDir, "tasks");
    assert.ok(index, `attempt ${attempt}: the record reads`);
    const reader = passedReader(canvasDir);
    const words = new Set();
    for (const rel of Object.keys(index.files)) {
      const text = readFileSync(reader.resolve(path.join(canvasDir, ...rel.split("/"))), "utf8");
      words.add(rel.endsWith("manifest.json") ? JSON.parse(text).word : text.split(" ")[0]);
    }
    assert.equal(words.size, 1, `attempt ${attempt}: one round's files, never a mix (${[...words].join(", ")})`);
    const [now] = words;
    assert.ok(now === last || now === word, `attempt ${attempt}: the last passed round (${last}) or this one (${word}), not ${now}`);
    assert.equal(index.declaration.title, now, "the screen list of the same round");
    seen.add(now === word ? "new" : "kept");
    last = now;
    assert.equal(Object.keys(index.files).length, frames + 1);
  }
  /* Killed both before and after its index landed, at least once each, or the test proved less than it says. */
  assert.deepEqual([...seen].sort(), ["kept", "new"]);
});

test("the canvas server: mid-round a person's page is served the last passed round, a tool the files as they are; the pass shows it all", async () => {
  const round = await sampleRound();
  made.push(round.root);
  const { canvasApp } = await import(pathToFileURL(path.join(TOOL, "server", "app.mjs")).href);
  const app = await canvasApp({ projectRoot: round.root });
  try {
    const ask = async (address, page = true) => {
      const response = await app.answer(new Request(`http://localhost:4100${address}`, { headers: page ? { "sec-fetch-site": "same-origin" } : {} }));
      return response;
    };
    const json = async (address, page = true) => (await ask(address, page)).json();
    const look = async (page = true) => {
      const declaration = await json("/api/design-canvas/declaration", page);
      const manifest = await json(`/api/design-canvas/shots?canvas=${SLUG}`, page);
      const review = await json(`/api/design-canvas/comments?canvas=${SLUG}`, page);
      const screens = declaration.canvases[SLUG].flows.flatMap((flow) => flow.screens.map((one) => one.id));
      const note = (id) => review.comments.find((one) => one.id === id);
      const shot = manifest.shots.find((one) => one.screenId === CHANGED_FRAME);
      const picture = Buffer.from(await (await ask(`/api/design-canvas/shots?canvas=${SLUG}&id=${CHANGED_FRAME}&v=${shot.hash}`, page)).arrayBuffer());
      return {
        stamp: declaration.stamp,
        declared: screens.includes(NEW_FRAME),
        pictured: manifest.shots.some((one) => one.screenId === NEW_FRAME),
        hash: shot.hash,
        before: shot.previous?.hash ?? null,
        picture: picture.length,
        waiting: review.waiting ?? {},
        worked: Boolean(note(WORKED_NOTE).consumedAt),
        answer: note(WORKED_NOTE).answer?.text ?? null,
        question: note(ASKED_NOTE).question?.text ?? null,
      };
    };
    const first = await look();
    await round.start();
    await app.declaration.reload();
    const during = await look();
    assert.deepEqual({ ...during, stamp: null }, { ...first, stamp: null, question: QUESTION }, "the page sees the last passed round, and the question");
    assert.equal(during.stamp, first.stamp, "an open page is told of no change");
    const tool = await look(false);
    assert.equal(tool.declared && tool.pictured && tool.worked, true, "a tool reads the round's work");
    assert.equal(tool.hash, round.after().hash);
    /* The session dies: nothing changes on the page. */
    round.kill();
    const status = await json(`/api/design-canvas/agent?canvas=${SLUG}`);
    assert.equal(status.working, false);
    assert.ok(status.sessionEndedAt);
    assert.deepEqual(await look(), during);
    /* A note written on a frame the page shows, during the round, is kept and shown, and nothing of it is undone by the pass. */
    await round.pass();
    const passed = await look();
    assert.equal(passed.declared, true);
    assert.equal(passed.pictured, true);
    assert.equal(passed.hash, round.after().hash);
    assert.equal(passed.before, round.before.hash, "Hold to See Before: the picture from before the round");
    assert.equal(passed.worked, true);
    assert.equal(passed.answer, ANSWER);
    assert.deepEqual(Object.keys(passed.waiting).sort(), [...Object.keys(first.waiting), CHANGED_FRAME, NEW_FRAME].sort());
    assert.notEqual(passed.stamp, first.stamp, "an open page is told the screen list changed");
  } finally {
    app.stop();
  }
});

test("a reviewer's own writes during a round land, are served at once, and survive the pass", async () => {
  const round = await sampleRound();
  made.push(round.root);
  const { canvasApp } = await import(pathToFileURL(path.join(TOOL, "server", "app.mjs")).href);
  const app = await canvasApp({ projectRoot: round.root });
  try {
    await round.start();
    const send = (method, body) =>
      app.answer(
        new Request(`http://localhost:4100/api/design-canvas/comments?canvas=${SLUG}`, {
          method,
          headers: { "content-type": "application/json", "sec-fetch-site": "same-origin", origin: "http://localhost:4100" },
          body: JSON.stringify(body),
        }),
      );
    /* An edit of a note's words, and the approval of a note worked before the round. */
    const edited = await send("PATCH", { id: "c6", note: "Edited during the round" });
    assert.equal(edited.status, 200, await edited.clone().text());
    const approved = await send("PATCH", { id: "c1", approved: true });
    assert.equal(approved.status, 200, await approved.clone().text());
    const answer = await approved.json();
    assert.equal(answer.comments.find((one) => one.id === WORKED_NOTE).consumedAt, null, "a write's answer holds the round's work back too");
    await round.pass();
    const after = await (await app.answer(new Request(`http://localhost:4100/api/design-canvas/comments?canvas=${SLUG}`, { headers: { "sec-fetch-site": "same-origin" } }))).json();
    const by = Object.fromEntries(after.comments.map((one) => [one.id, one]));
    assert.equal(by.c6.note, "Edited during the round");
    assert.ok(by.c1.approvedAt);
    assert.ok(by[WORKED_NOTE].consumedAt);
  } finally {
    app.stop();
  }
});
