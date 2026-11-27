/**
 * A note is marked worked only after the picture that shows its fix was opened (tool/opened-pictures.mjs): the hook records a
 * frame's picture, its small copy or a round's contact sheet read with the Read tool, and drain.mjs refuses a worked note whose
 * `--shown-on` frames' current pictures were not opened since they were taken.
 *
 *   node --test tool/tests/pictures-opened.test.mjs
 *
 * drain.mjs runs from the skill against a throwaway project, with a small http server standing in for the canvas's own server, so
 * the test sees exactly what drain sends. The hook runs as Claude Code runs it: the event as JSON on stdin.
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

import { openedHashes, splitForLook, whatToOpen } from "../opened-pictures.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const TOOL = path.join(HERE, "..");
const SKILL = path.join(TOOL, "..");
const { hookCommand } = await import(path.join(SKILL, "scripts", "seams.mjs"));
const HOOK = hookCommand(path.join(TOOL, "hook.mjs"));

const made = [];
const scratch = () => {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), "canvas-pictures-opened-")));
  made.push(dir);
  return dir;
};
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

const hashOf = (bytes) => createHash("sha256").update(bytes).digest("hex").slice(0, 16);
const NOTE = { id: "c1", screenId: "list", note: "Make the header smaller", createdAt: "2026-11-01T10:00:00.000Z", shotHash: "drawn-on" };

/**
 * A project whose `list` frame was photographed after the note, with a new picture. `hooks` is what its
 * `.claude/settings.local.json` holds: "read" the entries this install writes, "older" an install from before the Read entry,
 * "none" no canvas hook at all.
 */
function project({ hooks = "read" } = {}) {
  const root = scratch();
  const canvas = path.join(root, "design-canvas");
  mkdirSync(path.join(canvas, "project"), { recursive: true });
  mkdirSync(path.join(canvas, "shots", "tasks", "small"), { recursive: true });
  const matcher = hooks === "read" ? "Bash|Write|Edit|MultiEdit|Read" : "Bash|Write|Edit|MultiEdit";
  if (hooks !== "none") {
    mkdirSync(path.join(root, ".claude"), { recursive: true });
    writeFileSync(path.join(root, ".claude", "settings.local.json"), JSON.stringify({ hooks: { PostToolUse: [{ matcher, hooks: [{ type: "command", command: HOOK, timeout: 60 }] }] } }));
  }
  const p = { root, canvas, shots: path.join(canvas, "shots", "tasks") };
  photograph(p, "list", "picture one", "2026-11-02T10:00:00.000Z");
  return p;
}

/** Write a frame's picture and its small copy, and its manifest entry, as a capture does. */
function photograph(p, id, words, capturedAt) {
  const bytes = Buffer.from(words);
  writeFileSync(path.join(p.shots, `${id}.webp`), bytes);
  writeFileSync(path.join(p.shots, "small", `${id}.webp`), Buffer.from(`${words}, small`));
  let manifest = { shots: [] };
  try {
    manifest = JSON.parse(readFileSync(path.join(p.shots, "manifest.json"), "utf8"));
  } catch {
    /* The first picture of the canvas. */
  }
  const shots = manifest.shots.filter((shot) => shot.screenId !== id);
  shots.push({ screenId: id, file: `${id}.webp`, capturedAt, hash: hashOf(bytes) });
  writeFileSync(path.join(p.shots, "manifest.json"), JSON.stringify({ shots }));
  return hashOf(bytes);
}

/** The Read tool's PostToolUse event for a file, through the skill's hook as the install wires it. */
function read(p, file) {
  return spawnSync(process.execPath, [path.join(TOOL, "hook.mjs"), "--project", p.root], {
    input: JSON.stringify({ hook_event_name: "PostToolUse", tool_name: "Read", tool_input: { file_path: file }, cwd: p.root, session_id: "s1" }),
    encoding: "utf8",
  });
}

/** A stand-in canvas server: answers every GET with `comments` and the declared screens, and records each PATCH body. */
async function standIn(comments) {
  const sent = [];
  const server = http.createServer((request, response) => {
    response.setHeader("content-type", "application/json");
    let body = "";
    request.on("data", (chunk) => (body += chunk));
    request.on("end", () => {
      if (request.method === "PATCH") sent.push(JSON.parse(body));
      response.end(JSON.stringify({ comments, screens: [{ id: "list" }, { id: "detail" }] }));
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { sent, url: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((resolve) => server.close(resolve)) };
}

function drain(p, server, args) {
  return new Promise((resolve) => {
    const base = { ...process.env };
    for (const key of Object.keys(base)) if (key.startsWith("CANVAS_")) delete base[key];
    const child = spawn(process.execPath, [path.join(TOOL, "drain.mjs"), "--canvas", "tasks", ...args, "--canvas-url", server.url, "--project", p.root], { cwd: p.root, env: base });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => (stdout += chunk));
    child.stderr.on("data", (chunk) => (stderr += chunk));
    child.on("close", (code) => resolve({ code, stdout, stderr }));
    setTimeout(() => child.kill("SIGKILL"), 60_000).unref();
  });
}

/* ------------------------------------------------------------------ the record */

test("the Read hook records a frame's picture and its small copy, says nothing, and ignores every other file", () => {
  const p = project();
  const opened = read(p, path.join(p.shots, "list.webp"));
  assert.equal(opened.status, 0);
  assert.equal(opened.stdout, "");
  assert.deepEqual([...openedHashes(p.canvas, "tasks", "list")], [hashOf(Buffer.from("picture one"))]);

  const detail = photograph(p, "detail", "detail one", "2026-11-02T10:00:00.000Z");
  read(p, path.join(p.shots, "small", "detail.webp"));
  assert.deepEqual([...openedHashes(p.canvas, "tasks", "detail")], [detail], "the small copy counts for the frame's picture");

  for (const other of [path.join(p.root, "src", "app.tsx"), path.join(p.shots, "manifest.json"), path.join(p.shots, "gone.webp")]) assert.equal(read(p, other).stdout, "");
  assert.equal(spawnSync(process.execPath, [path.join(TOOL, "hook.mjs"), "--project", p.root], { input: "not json", encoding: "utf8" }).status, 0);
  assert.deepEqual([...openedHashes(p.canvas, "tasks", "list")], [hashOf(Buffer.from("picture one"))], "nothing else was recorded");
});

test("a round's contact sheet counts as opening every picture it draws, and not the identical ones it only lists", () => {
  const p = project();
  const detail = photograph(p, "detail", "detail one", "2026-11-02T10:00:00.000Z");
  const round = path.join(p.canvas, "rounds", "tasks", "20261102-100000");
  mkdirSync(round, { recursive: true });
  writeFileSync(
    path.join(round, "delta.json"),
    JSON.stringify({ frames: [{ id: "list", status: "changed", afterHash: hashOf(Buffer.from("picture one")) }, { id: "detail", status: "identical", afterHash: detail }] }),
  );
  writeFileSync(path.join(round, "contact-sheet.png"), "png");
  read(p, path.join(round, "contact-sheet.png"));
  assert.deepEqual([...openedHashes(p.canvas, "tasks", "list")], [hashOf(Buffer.from("picture one"))]);
  assert.deepEqual([...openedHashes(p.canvas, "tasks", "detail")], [], "listed as identical, never drawn");
});

/* ------------------------------------------------------------------ drain */

test("drain refuses a worked note until its frame's new picture is opened, naming the picture and the round's sheet", async () => {
  const p = project();
  const round = path.join(p.canvas, "rounds", "tasks", "20261102-100000");
  mkdirSync(round, { recursive: true });
  writeFileSync(path.join(round, "delta.json"), JSON.stringify({ frames: [{ id: "list", status: "changed", afterHash: hashOf(Buffer.from("picture one")) }] }));
  writeFileSync(path.join(round, "contact-sheet.png"), "png");
  const server = await standIn([NOTE]);
  try {
    const refused = await drain(p, server, ["--ids", "c1", "--shown-on", "c1:list"]);
    assert.equal(refused.code, 3, refused.stderr);
    assert.deepEqual(server.sent, [], "nothing was marked worked");
    assert.match(refused.stderr, /c1: the picture of list was not opened since it was taken/);
    assert.ok(refused.stderr.includes("design-canvas/shots/tasks/list.webp"), refused.stderr);
    assert.ok(refused.stderr.includes("design-canvas/rounds/tasks/20261102-100000/contact-sheet.png"), refused.stderr);

    const all = await drain(p, server, ["--all", "--shown-on", "c1:list"]);
    assert.equal(all.code, 3, "--all is held the same way");
    assert.deepEqual(server.sent, []);

    read(p, path.join(p.shots, "list.webp"));
    const allowed = await drain(p, server, ["--ids", "c1", "--shown-on", "c1:list"]);
    assert.equal(allowed.code, 0, allowed.stderr);
    assert.deepEqual(server.sent, [{ ids: ["c1"], consumed: true, shownOn: { c1: ["list"] } }]);
  } finally {
    await server.close();
  }
});

test("a recaptured picture is opened again before its note is marked worked", async () => {
  const p = project();
  read(p, path.join(p.shots, "list.webp"));
  photograph(p, "list", "picture two", "2026-11-03T10:00:00.000Z");
  const server = await standIn([NOTE]);
  try {
    const refused = await drain(p, server, ["--ids", "c1", "--shown-on", "c1:list"]);
    assert.equal(refused.code, 3, refused.stderr);
    assert.deepEqual(server.sent, []);
    read(p, path.join(p.shots, "list.webp"));
    assert.equal((await drain(p, server, ["--ids", "c1", "--shown-on", "c1:list"])).code, 0);
    assert.equal(server.sent.length, 1);
  } finally {
    await server.close();
  }
});

test("the round's contact sheet opens the pictures it draws, for drain", async () => {
  const p = project();
  const round = path.join(p.canvas, "rounds", "tasks", "20261102-100000");
  mkdirSync(round, { recursive: true });
  writeFileSync(path.join(round, "delta.json"), JSON.stringify({ frames: [{ id: "list", status: "new", afterHash: hashOf(Buffer.from("picture one")) }] }));
  writeFileSync(path.join(round, "contact-sheet.png"), "png");
  const server = await standIn([NOTE]);
  try {
    assert.equal((await drain(p, server, ["--ids", "c1", "--shown-on", "c1:list"])).code, 3, "held before the sheet is opened");
    read(p, path.join(round, "contact-sheet.png"));
    const out = await drain(p, server, ["--ids", "c1", "--shown-on", "c1:list"]);
    assert.equal(out.code, 0, out.stderr);
    assert.equal(server.sent.length, 1);
  } finally {
    await server.close();
  }
});

test("a record that cannot be read is no opening, --list still works, and an answer needs no picture", async () => {
  const p = project();
  mkdirSync(path.join(p.canvas, "rounds", "tasks"), { recursive: true });
  writeFileSync(path.join(p.canvas, "rounds", "tasks", "opened.jsonl"), "not json\n{\n");
  const question = { id: "c2", screenId: "list", note: "Why is the total above the fees?", createdAt: "2026-11-01T10:00:00.000Z" };
  const server = await standIn([NOTE, question]);
  try {
    assert.equal((await drain(p, server, ["--ids", "c1", "--shown-on", "c1:list"])).code, 3, "fail closed");
    const listed = await drain(p, server, ["--list"]);
    assert.equal(listed.code, 0, listed.stderr);
    assert.match(listed.stdout, /2 comment\(s\) on tasks, 2 not yet worked/);
    writeFileSync(path.join(p.root, "question.txt"), "Why is the total above the fees?");
    writeFileSync(path.join(p.root, "answer.txt"), "The total includes the fees.");
    const answered = await drain(p, server, ["--ids", "c2", "--question-file", "question.txt", "--answer-file", "answer.txt"]);
    assert.equal(answered.code, 0, answered.stderr);
    assert.deepEqual(server.sent, [{ id: "c2", consumed: true, answer: "The total includes the fees." }]);
  } finally {
    await server.close();
  }
});

test("an install from before the Read entry is refused with the reinstall; a project the install wrote no hooks for is not held", async () => {
  const server = await standIn([NOTE]);
  try {
    const older = await drain(project({ hooks: "older" }), server, ["--ids", "c1", "--shown-on", "c1:list"]);
    assert.equal(older.code, 3);
    assert.match(older.stderr, /install-canvas\.mjs/);
    assert.deepEqual(server.sent, []);
    const none = await drain(project({ hooks: "none" }), server, ["--ids", "c1", "--shown-on", "c1:list"]);
    assert.equal(none.code, 0, none.stderr);
    assert.equal(server.sent.length, 1);
  } finally {
    await server.close();
  }
});

/* ------------------------------------------------------------------ a round that drains right after it photographs */

test("a round marks now only the notes whose pictures were opened; the others wait, with the sheet or pictures to open", async () => {
  const p = project();
  const detail = photograph(p, "detail", "detail one", "2026-11-02T10:00:00.000Z");
  read(p, path.join(p.shots, "detail.webp"));
  const shownOn = { c1: ["list"], c3: ["detail"] };
  const split = await splitForLook({ root: p.root, canvasDir: p.canvas, slug: "tasks", ids: ["c1", "c3", "c9"], shownOn });
  assert.deepEqual(split.waiting, ["c1"]);
  assert.deepEqual(split.now, ["c3", "c9"], "an opened picture, and an id with no frame (a verdict) drain now");
  assert.equal(split.shownNow, "c3:detail");
  assert.equal(split.shownWaiting, "c1:list");
  assert.equal(split.reinstall, null);
  assert.equal(whatToOpen({ root: p.root, canvasDir: p.canvas, slug: "tasks", pictures: split.pictures }), "design-canvas/shots/tasks/list.webp");

  const round = path.join(p.canvas, "rounds", "tasks", "20261102-100000");
  mkdirSync(round, { recursive: true });
  writeFileSync(
    path.join(round, "delta.json"),
    JSON.stringify({ frames: [{ id: "list", status: "changed", afterHash: hashOf(Buffer.from("picture one")) }, { id: "detail", status: "changed", afterHash: detail }] }),
  );
  writeFileSync(path.join(round, "contact-sheet.png"), "png");
  assert.equal(whatToOpen({ root: p.root, canvasDir: p.canvas, slug: "tasks", pictures: split.pictures }), "design-canvas/rounds/tasks/20261102-100000/contact-sheet.png");

  const none = project({ hooks: "none" });
  assert.deepEqual((await splitForLook({ root: none.root, canvasDir: none.canvas, slug: "tasks", ids: ["c1"], shownOn })).waiting, [], "not held where nothing records");
  const older = project({ hooks: "older" });
  assert.match((await splitForLook({ root: older.root, canvasDir: older.canvas, slug: "tasks", ids: ["c1"], shownOn })).reinstall, /install-canvas\.mjs/);
});

/* ------------------------------------------------------------------ the install */

test("the installer writes a PostToolUse entry that covers the Read tool and runs the skill's hook", () => {
  const dir = scratch();
  const repo = path.join(dir, "repo");
  mkdirSync(repo, { recursive: true });
  writeFileSync(path.join(repo, "package.json"), "{}\n");
  const env = { ...process.env, CANVAS_ANSWERS_FILE: path.join(dir, "answers.json"), GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", XDG_CONFIG_HOME: path.join(dir, "xdg") };
  spawnSync("git", ["init", "-q"], { cwd: repo, env });
  const out = spawnSync(process.execPath, [path.join(SKILL, "scripts", "install-canvas.mjs"), "--target", repo], { cwd: repo, env, encoding: "utf8" });
  assert.equal(out.status, 0, out.stdout + out.stderr);
  const entries = JSON.parse(readFileSync(path.join(repo, ".claude", "settings.local.json"), "utf8")).hooks.PostToolUse;
  const covers = (matcher, tool) => new RegExp(`^(?:${matcher})$`).test(tool);
  const reading = entries.filter((entry) => covers(entry.matcher, "Read"));
  assert.equal(reading.length, 1, JSON.stringify(entries));
  assert.equal(reading[0].hooks[0].command, HOOK);
  for (const tool of ["Bash", "Write", "Edit", "MultiEdit"]) assert.ok(entries.some((entry) => covers(entry.matcher, tool)), tool);
});
