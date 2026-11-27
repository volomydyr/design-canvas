/**
 * A review file changed outside the canvas is put back by the next read: every reader goes through `readCommentFile`, which
 * restores the last version the canvas wrote from the comments history (`restoreSigned` in core/comment-file.mjs, the same step
 * `drain.mjs --restore-signed` runs) and says so in one line. Only a file with no signed version to put back is still refused.
 *
 * Run: node --test tool/tests/comments-restore.test.mjs
 */
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const TOOL = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const SKILL = path.dirname(TOOL);
const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
const machine = realpathSync(mkdtempSync(path.join(tmpdir(), "comments-restore-machine-")));
made.push(machine);
/* The signing key lives beside the answers file: one key for this process, its server and the tools it starts. */
process.env.CANVAS_ANSWERS_FILE = path.join(machine, "answers.json");
const core = await import(pathToFileURL(path.join(SKILL, "core", "comment-file.mjs")).href);

function project() {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "comments-restore-")));
  made.push(root);
  mkdirSync(path.join(root, "design-canvas", "project"), { recursive: true });
  writeFileSync(path.join(root, "package.json"), JSON.stringify({ name: "p", private: true }));
  return root;
}
const note = (id, words) => ({ id, screenId: "home", note: words, createdAt: "2026-11-01T10:00:00.000Z" });
/** A write from the shell, the way an agent's command would make it. */
const shell = (script) => execFileSync("sh", ["-c", script]);

async function signedReview(root) {
  const paths = core.commentPaths(path.join(root, "design-canvas"), "main");
  await core.writeCommentFile(paths, { comments: [note("c1", "the first note")] }, "first");
  const first = readFileSync(paths.json, "utf8");
  await core.writeCommentFile(paths, { comments: [note("c1", "the first note"), note("c2", "the second note")] }, "second");
  return { paths, first, last: readFileSync(paths.json, "utf8") };
}

test("a shell write to the review file, then a canvas read, ends with the signed version and a line saying so", async () => {
  const { paths, last } = await signedReview(project());
  shell(`printf '%s' '{"comments":[{"id":"c1","note":"changed by a shell"}],"sig":"x"}' > "${paths.json}"`);
  const read = await core.readCommentFile(paths);
  assert.equal(readFileSync(paths.json, "utf8"), last, "the file is the version the canvas last wrote");
  assert.equal(read.integrity, "ok");
  assert.deepEqual(read.comments.map((one) => one.note), ["the first note", "the second note"]);
  assert.match(read.restored, /^design-canvas\/comments\/main\.json was changed outside the canvas \(it no longer matches its signature\), so the last version the canvas wrote was put back/);
  assert.equal(read.restored.split("\n").length, 1, "one line");
  assert.equal(core.integrityProblem(read, "main"), null, "no reader refuses it");
  const again = await core.readCommentFile(paths);
  assert.equal(again.restored, undefined, "a file as the canvas wrote it is read as it is");
});

test("a deleted file, a stripped signature and an earlier version copied back are each put back by the read", async () => {
  const { paths, first, last } = await signedReview(project());
  for (const [change, reason] of [
    [() => rmSync(paths.json), /it was deleted/],
    [() => writeFileSync(paths.json, JSON.stringify({ ...JSON.parse(last), sig: undefined })), /its signature is gone/],
    [() => writeFileSync(paths.json, first), /an earlier version/],
  ]) {
    change();
    const read = await core.readCommentFile(paths);
    assert.match(read.restored ?? "", reason);
    assert.equal(readFileSync(paths.json, "utf8"), last);
    assert.equal(read.comments.length, 2);
  }
});

test("a file with no signed version to put back is still refused, with the reason", async () => {
  const root = project();
  const paths = core.commentPaths(path.join(root, "design-canvas"), "main");
  await core.writeCommentFile(paths, { comments: [note("c1", "the first note")] }, "first");
  /* The history's copy and every commit changed too: nothing the canvas wrote is left to put back. */
  rmSync(paths.history, { recursive: true, force: true });
  shell(`printf '%s' '{"comments":[],"sig":"x"}' > "${paths.json}"`);
  const read = await core.readCommentFile(paths);
  assert.equal(read.integrity, "changed");
  assert.equal(read.restored, undefined);
  assert.match(core.integrityProblem(read, "main"), /changed outside the canvas/);
});

function run(args, root) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [path.join(TOOL, "drain.mjs"), "--canvas", "main", ...args, "--project", root], { cwd: root, env: process.env });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => (stdout += chunk));
    child.stderr.on("data", (chunk) => (stderr += chunk));
    child.on("close", (code) => resolve({ code, stdout, stderr }));
    setTimeout(() => child.kill("SIGKILL"), 60_000).unref();
  });
}

test("drain reads through the canvas server: a file changed by the shell is put back, drain says so and lists the notes", async () => {
  const root = project();
  const { paths, last } = await signedReview(root);
  const { canvasApp, listenAnyPort } = await import(pathToFileURL(path.join(TOOL, "server", "app.mjs")).href);
  const app = await canvasApp({ projectRoot: root });
  const server = await listenAnyPort(app.handle, app.upgrade);
  try {
    shell(`printf '%s' '{"comments":[],"sig":"x"}' > "${paths.json}"`);
    const out = await run(["--list", "--canvas-url", `http://127.0.0.1:${server.port}`], root);
    assert.equal(out.code, 0, out.stderr);
    assert.match(out.stdout + out.stderr, /design-canvas\/comments\/main\.json was changed outside the canvas .*put back/);
    assert.match(out.stdout, /c2/);
    assert.equal(readFileSync(paths.json, "utf8"), last);
  } finally {
    await server.close();
    app.stop();
  }
});

test("drain --restore-signed runs the same step", async () => {
  const root = project();
  const { paths, last } = await signedReview(root);
  shell(`printf '%s' '{"comments":[],"sig":"x"}' > "${paths.json}"`);
  const out = await run(["--restore-signed"], root);
  assert.equal(out.code, 0, out.stderr);
  assert.match(out.stdout, /put back design-canvas\/comments\/main\.json as the canvas last wrote it/);
  assert.equal(readFileSync(paths.json, "utf8"), last);
});
