/**
 * A reviewer's note never leaves the review file unless the reviewer took it out on the canvas, or a rule took it out before
 * any Hand Off sent it. Every rewrite keeps the version before it in the history, writers in different processes cannot write
 * back a stale list, and what a rule or a stray write took out can be listed (`drain.mjs --lost`) and put back
 * (`drain.mjs --restore`) through the route's own writer. The legitimate removals still work.
 *
 * Run: node --test tool/tests/keep-comments.test.mjs
 */
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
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
const machine = realpathSync(mkdtempSync(path.join(tmpdir(), "keep-comments-machine-")));
made.push(machine);
process.env.CANVAS_ANSWERS_FILE = path.join(machine, "answers.json");
const core = await import(pathToFileURL(path.join(SKILL, "core", "comment-file.mjs")).href);
const { planPins, planSummary } = await import(pathToFileURL(path.join(TOOL, "comment-integrity.mjs")).href);

function project() {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "keep-comments-")));
  made.push(root);
  mkdirSync(path.join(root, "design-canvas", "project"), { recursive: true });
  writeFileSync(path.join(root, "package.json"), JSON.stringify({ name: "p", private: true }));
  return { root, paths: core.commentPaths(path.join(root, "design-canvas"), "main") };
}
const SENT = "2026-11-01T11:00:00.000Z";
const note = (id, words, { sent = true, screen = "home" } = {}) => ({
  id,
  screenId: screen,
  note: words,
  createdAt: "2026-11-01T10:00:00.000Z",
  handedOffAt: sent ? SENT : null,
});
const ids = (file) => file.comments.map((one) => one.id);

test("a write built from a read the file has moved past is refused, and a fresh one goes through", async () => {
  const { paths } = project();
  await core.writeCommentFile(paths, { comments: [note("c1", "first")] }, "first");
  const early = await core.readCommentFile(paths);
  const late = await core.readCommentFile(paths);
  await core.writeCommentFile(paths, { ...late, comments: [...late.comments, note("c2", "second")] }, "page added c2");
  await assert.rejects(
    core.writeCommentFile(paths, { ...early, comments: early.comments.map((one) => ({ ...one, consumedAt: SENT })) }, "tool marked c1"),
    (error) => error instanceof core.StaleWrite && /was saved by another writer after this one read it, so this write was not made and nothing was lost: run the step again/.test(error.message),
  );
  assert.deepEqual(ids(await core.readCommentFile(paths)), ["c1", "c2"], "the newer list stays");
  const written = await core.updateCommentFile(paths, (file) => ({ ...file, comments: file.comments.map((one) => ({ ...one, consumedAt: SENT })) }), "tool marked c1");
  assert.deepEqual(ids(written), ["c1", "c2"]);
  assert.ok(written.comments.every((one) => one.consumedAt === SENT));
});

test("a write that would drop a handed-off note is refused and names it; the reviewer's removal and a rule on a draft go through", async () => {
  const { paths } = project();
  await core.writeCommentFile(paths, { comments: [note("c1", "sent one"), note("c2", "a draft", { sent: false }), note("c3", "sent too")] }, "seed");
  const file = await core.readCommentFile(paths);
  await assert.rejects(
    core.writeCommentFile(paths, { ...file, comments: [file.comments[1]] }, "a stray writer"),
    (error) =>
      error instanceof core.KeptComments &&
      error.kept.join() === "c1,c3" &&
      error.message ===
        "this write would take c1, c3 out of design-canvas/comments/main.json, but a Hand Off sent them to Claude and the reviewer has not approved, dismissed or deleted them on the canvas, so nothing was written and they stay",
  );
  assert.deepEqual(ids(await core.readCommentFile(paths)), ["c1", "c2", "c3"]);
  /* A rule may not take a sent note either. */
  const again = await core.readCommentFile(paths);
  await assert.rejects(core.writeCommentFile(paths, { ...again, comments: [again.comments[1], again.comments[2]] }, "capture swept c1", { removes: { rule: ["c1"] } }), core.KeptComments);
  /* A rule takes a draft; the reviewer takes a sent note. */
  const third = await core.writeCommentFile(paths, { ...again, comments: [again.comments[0], again.comments[2]] }, "capture swept c2", { removes: { rule: ["c2"] } });
  assert.deepEqual(ids(third), ["c1", "c3"]);
  const fourth = await core.writeCommentFile(paths, { ...third, comments: [third.comments[1]] }, "approved c1", { removes: { reviewer: ["c1"] } });
  assert.deepEqual(ids(fourth), ["c3"]);
  /* Clear All's rule takes any unsent note, never a sent one. */
  await assert.rejects(core.writeCommentFile(paths, { ...fourth, comments: [] }, "cleared all unsent", { removes: { rule: true } }), core.KeptComments);
});

test("a write that drops a note first keeps the file as found in the history, even when the history missed earlier writes", async () => {
  const { paths } = project();
  await core.writeCommentFile(paths, { comments: [note("c1", "kept words", { sent: false })] }, "seed");
  /* The history lost everything (a copied project, a failed commit): the next dropping write still keeps the version before it. */
  rmSync(paths.history, { recursive: true, force: true });
  const read = await core.readCommentFile(paths);
  await core.writeCommentFile(paths, { ...read, comments: [] }, "capture swept c1", { removes: { rule: ["c1"] } });
  const lost = await core.lostComments(paths);
  assert.deepEqual(lost.map((one) => [one.id, one.record.note, one.cause.kind]), [["c1", "kept words", "rule"]]);
  const log = execFileSync("git", ["-C", paths.history, "log", "--format=%s"], { encoding: "utf8" });
  assert.match(log, /main: as found, before: capture swept c1/);
});

test("the history says why each note left: the reviewer's approval, Clear All, a capture's rule, another write", async () => {
  const { paths } = project();
  let file = await core.writeCommentFile(paths, { comments: [note("c1", "a"), note("c2", "b"), note("c3", "c", { sent: false }), note("c4", "d")] }, "seed");
  file = await core.writeCommentFile(paths, { ...file, comments: file.comments.filter((one) => one.id !== "c1") }, "approved c1", { removes: { reviewer: ["c1"] } });
  file = await core.writeCommentFile(paths, { ...file, comments: file.comments.filter((one) => one.id !== "c3") }, "capture swept c3", { removes: { rule: ["c3"] } });
  file = await core.writeCommentFile(paths, { ...file, comments: [] }, "cleared all", { removes: { reviewer: true } });
  const lost = await core.lostComments(paths);
  assert.deepEqual(
    lost.map((one) => [one.id, one.cause.kind]),
    [
      ["c1", "reviewer"],
      ["c2", "clear-all"],
      ["c3", "rule"],
      ["c4", "clear-all"],
    ],
  );
  assert.equal(lost[0].cause.text, "the reviewer approved or deleted it on the canvas");
  assert.equal(lost[1].cause.text, "Clear All on the canvas took it out, from before Clear All kept sent comments");
  assert.equal(lost[2].cause.text, "a capture took it out with the screen it pointed at");
  assert.match(lost[1].left.why, /^main: cleared all$/);
});

test("history versions are never pruned: every write stays a version", async () => {
  const { paths } = project();
  let file = await core.readCommentFile(paths);
  for (let n = 1; n <= 40; n += 1) file = await core.writeCommentFile(paths, { ...file, comments: [...file.comments, note(`c${n}`, `words ${n}`)] }, `write ${n}`);
  const versions = await core.historyVersions(paths);
  assert.ok(versions.length >= 40, `${versions.length} versions`);
  /* No code removes the history folder or rewrites its repository. */
  const sources = [path.join(SKILL, "core"), TOOL, path.join(SKILL, "scripts")].flatMap((dir) =>
    readdirSync(dir).filter((name) => /\.(?:mjs|ts|tsx|js)$/.test(name)).map((name) => path.join(dir, name)),
  );
  for (const file of sources) {
    const text = readFileSync(file, "utf8");
    if (!/\.history|paths\.history/.test(text)) continue;
    assert.doesNotMatch(text, /"(?:gc|prune|reflog|rebase|filter-branch)"/, `${file} runs a git step that drops versions`);
    assert.doesNotMatch(text, /rm(?:Sync)?\([^)]*\.history/, `${file} removes the history`);
  }
});

test("writers in separate processes never write back a stale list: every note survives", async () => {
  const { paths } = project();
  await core.writeCommentFile(paths, { comments: [] }, "seed");
  const script = `
    const core = await import(${JSON.stringify(pathToFileURL(path.join(SKILL, "core", "comment-file.mjs")).href)});
    const paths = core.commentPaths(${JSON.stringify(path.dirname(path.dirname(paths.json)))}, "main");
    const me = Number(process.argv[1]);
    for (let n = 0; n < 5; n += 1) {
      const id = "c" + (me * 10 + n + 1);
      await core.updateCommentFile(paths, (file) => ({ ...file, comments: [...file.comments, { id, screenId: "home", note: id, createdAt: "2026-11-01T10:00:00.000Z", handedOffAt: null }] }), "added " + id);
    }`;
  const runs = Array.from({ length: 6 }, (_, me) =>
    new Promise((resolve) => {
      const child = spawn(process.execPath, ["--input-type=module", "-e", script, String(me)], { env: process.env, stdio: ["ignore", "ignore", "pipe"] });
      let stderr = "";
      child.stderr.on("data", (chunk) => (stderr += chunk));
      child.on("close", (code) => resolve({ code, stderr }));
    }),
  );
  for (const one of await Promise.all(runs)) assert.equal(one.code, 0, one.stderr);
  const file = await core.readCommentFile(paths);
  assert.equal(file.comments.length, 30, ids(file).join(","));
  assert.equal(existsSync(path.join(path.dirname(paths.json), ".main.lock")), false, "the lock is let go");
});

test("a removed question takes only notes no Hand Off sent; a sent note is kept and the summary says how to close it", () => {
  const removed = () => true;
  const plan = planPins({ comments: [note("c1", "sent", { screen: "gone" }), note("c2", "draft", { sent: false, screen: "gone" })], declared: new Set(["home"]), removed });
  assert.deepEqual(plan.released.map((one) => one.id), ["c2"]);
  assert.deepEqual(plan.held.map((one) => one.id), ["c1"]);
  assert.deepEqual(plan.refused, []);
  assert.match(
    planSummary(plan),
    /kept c1 on gone: a Hand Off sent it to the agent and the reviewer has not approved, dismissed or deleted it, so it stays in the file though its screen was removed\. When the reviewer asked for that screen to go, close it with drain\.mjs --ids c1 --removed/,
  );
  /* Worked by removing its screen, on the reviewer's word: closed with its frame, nothing refused. */
  const closed = planPins({ comments: [{ ...note("c3", "remove this screen", { screen: "gone" }), consumedAt: SENT, removedAt: SENT }], declared: new Set(["home"]), removed });
  assert.deepEqual([closed.released.length, closed.held.length, closed.refused.length], [0, 0, 0]);
});

function drain(args, root, url = null) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [path.join(TOOL, "drain.mjs"), "--canvas", "main", ...args, ...(url ? ["--canvas-url", url] : []), "--project", root], { cwd: root, env: process.env });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => (stdout += chunk));
    child.stderr.on("data", (chunk) => (stderr += chunk));
    child.on("close", (code) => resolve({ code, stdout, stderr }));
    setTimeout(() => child.kill("SIGKILL"), 90_000).unref();
  });
}

test("Clear All takes only unsent comments and says how many it kept; drain --lost lists, --restore puts back with pictures, refuses the reviewer's, and a gone id says where it went", async () => {
  const { root, paths } = project();
  const like = { id: "c5", screenId: "opt", kind: "like", createdAt: SENT, handedOffAt: null };
  let file = await core.writeCommentFile(paths, { comments: [note("c1", "approved one"), note("c2", "sent and worked"), note("c3", "the label wraps", { sent: false }), note("c4", "a draft", { sent: false }), like] }, "seed");
  mkdirSync(paths.images, { recursive: true });
  for (const name of ["c2.png", "c3.png", "c3-a1.png"]) writeFileSync(path.join(paths.images, name), `picture ${name}`);
  file = await core.writeCommentFile(paths, { ...file, comments: file.comments.filter((one) => one.id !== "c1") }, "approved c1", { removes: { reviewer: ["c1"] } });
  const { canvasApp, listenAnyPort } = await import(pathToFileURL(path.join(TOOL, "server", "app.mjs")).href);
  const app = await canvasApp({ projectRoot: root });
  const server = await listenAnyPort(app.handle, app.upgrade);
  const url = `http://127.0.0.1:${server.port}`;
  try {
    const cleared = await fetch(`${url}/api/design-canvas/comments?canvas=main&all=1`, { method: "DELETE", headers: { "sec-fetch-site": "same-origin" } });
    assert.equal(cleared.status, 200);
    const answer = await cleared.json();
    assert.deepEqual([answer.cleared, answer.kept], [3, 1]);
    assert.deepEqual(ids(answer), ["c2"], "the page reads the list as before");
    assert.equal(readFileSync(path.join(paths.images, "c2.png"), "utf8"), "picture c2.png", "a sent comment keeps its picture");
    assert.equal(existsSync(path.join(paths.images, "c3.png")), false);
    /* The next comment's id continues past every id ever issued. */
    assert.equal(core.nextCommentId((await core.readCommentFile(paths)).comments, (await core.readCommentFile(paths)).maxId), "c6");

    const listed = await drain(["--lost"], root);
    assert.equal(listed.code, 0, listed.stderr);
    assert.match(listed.stdout, /^2 note\(s\) the history of main holds that the file does not:$/m);
    assert.match(listed.stdout, /^ {2}c3 on home, "the label wraps": Clear All on the canvas took it out before it was sent \([0-9a-f]{8}, /m);
    assert.match(listed.stdout, /^put them back as they were with: node <skill>\/tool\/drain\.mjs --canvas main --restore c3,c4$/m);
    assert.match(listed.stdout, /^1 more left when the reviewer approved or deleted them on the canvas, and are not put back: c1$/m);

    const gone = await drain(["--ids", "c9"], root, url);
    assert.match(gone.stderr, /not in the file: c9/);
    const goneDraft = await drain(["--ids", "c3", "--shown-on", "c3:home"], root, url);
    assert.match(goneDraft.stderr, /c3 left the file because Clear All on the canvas took it out before it was sent \([0-9a-f]{8}, .*\): put it back with drain\.mjs --canvas main --restore c3/);

    const refused = await drain(["--restore", "c1"], root, url);
    assert.equal(refused.code, 1);
    assert.match(refused.stderr, /^nothing was put back: c1 was approved or deleted by the reviewer on the canvas, so it is not put back$/m);

    const back = await drain(["--restore", "c3"], root, url);
    assert.equal(back.code, 0, back.stderr);
    assert.match(back.stdout, /^put back 1 note\(s\) as they were: c3$/m);
    const now = await core.readCommentFile(paths);
    assert.deepEqual(ids(now), ["c2", "c3"]);
    assert.deepEqual(now.comments[1], note("c3", "the label wraps", { sent: false }), "as it was");
    assert.equal(readFileSync(path.join(paths.images, "c3-a1.png"), "utf8"), "picture c3-a1.png");

    const twice = await drain(["--restore", "c3"], root, url);
    assert.match(twice.stderr, /c3 is in the file already/);
    const forged = await fetch(`${url}/api/design-canvas/comments?canvas=main`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ restore: ["c9"] }) });
    assert.equal(forged.status, 409);
    assert.match((await forged.json()).error, /c9 is not in this canvas's comments history/);

    /* A sent comment leaves one by one: the page's approval still deletes it. */
    const approved = await fetch(`${url}/api/design-canvas/comments?canvas=main&ids=c2`, { method: "DELETE", headers: { "sec-fetch-site": "same-origin" } });
    assert.equal(approved.status, 200);
    assert.deepEqual(ids(await core.readCommentFile(paths)), ["c3"]);
  } finally {
    await server.close();
    app.stop();
  }
});

test("tools that lost a race to another process read again and apply their change: no write fails, none is lost", async () => {
  const { paths } = project();
  await core.writeCommentFile(paths, { comments: [note("c1", "first"), { id: "v1", screenId: "opt-a", kind: "like", createdAt: SENT, handedOffAt: SENT }] }, "seed");
  /* One process holds the file while it changes it slowly; the other marks the like spent the way a next round does. */
  const script = (body) => `
    const core = await import(${JSON.stringify(pathToFileURL(path.join(SKILL, "core", "comment-file.mjs")).href)});
    const paths = core.commentPaths(${JSON.stringify(path.dirname(path.dirname(paths.json)))}, "main");
    ${body}`;
  const slow = script(`await core.updateCommentFile(paths, async (file) => { await new Promise((r) => setTimeout(r, 400)); return { ...file, comments: [...file.comments, { id: "c2", screenId: "home", note: "added on the page", createdAt: "x", handedOffAt: null }] }; }, "page added c2");`);
  const round = script(`await new Promise((r) => setTimeout(r, 100)); await core.updateCommentFile(paths, (file) => { const spent = file.comments.filter((one) => one.kind === "like" && !one.consumedAt); return spent.length ? { ...file, comments: file.comments.map((one) => (spent.includes(one) ? { ...one, consumedAt: "done" } : one)) } : null; }, (file) => "round acted on " + file.comments.filter((one) => one.kind === "like").map((one) => one.id).join(", "));`);
  const runs = [slow, round].map((code) => new Promise((resolve) => {
    const child = spawn(process.execPath, ["--input-type=module", "-e", code], { env: process.env, stdio: ["ignore", "ignore", "pipe"] });
    let stderr = "";
    child.stderr.on("data", (chunk) => (stderr += chunk));
    child.on("close", (status) => resolve({ status, stderr }));
  }));
  for (const one of await Promise.all(runs)) assert.equal(one.status, 0, one.stderr);
  const file = await core.readCommentFile(paths);
  assert.deepEqual(ids(file), ["c1", "v1", "c2"]);
  assert.equal(file.comments.find((one) => one.id === "v1").consumedAt, "done");
  /* A change with nothing to do writes nothing. */
  const before = readFileSync(paths.json, "utf8");
  await core.updateCommentFile(paths, () => null, "nothing");
  assert.equal(readFileSync(paths.json, "utf8"), before);
  /* The converted writers go through the helper, never a bare write. */
  for (const file of ["tool/verdicts.mjs", "scripts/install-canvas.mjs"]) assert.doesNotMatch(readFileSync(path.join(SKILL, file), "utf8"), /writeCommentFile\(/, file);
  const map = readFileSync(path.join(TOOL, "explore-map.mjs"), "utf8");
  assert.doesNotMatch(map, /await writeCommentFile\(/, "explore-map.mjs");
});

test("the round's closing lines repeat the kept notes and the released ones, and the round says the count once", async () => {
  const { closingNoteLines, keptLine, recordKept } = await import(pathToFileURL(path.join(TOOL, "comment-integrity.mjs")).href);
  const plan = planPins({ comments: [note("c7", "sent", { screen: "gone" }), note("c8", "draft", { sent: false, screen: "gone" })], declared: new Set(["home"]), removed: () => true });
  const output = `capture: 3 frames\n${planSummary(plan)}\nmore lines`;
  const lines = closingNoteLines([output, output]);
  assert.equal(lines.kept.length, 1);
  assert.match(lines.kept[0], /^kept c7 on gone: a Hand Off sent it to the agent/);
  assert.equal(lines.released.length, 1);
  const { root } = project();
  const canvasDir = path.join(root, "design-canvas");
  assert.equal(keptLine(canvasDir, "main"), null);
  recordKept(canvasDir, "main", plan);
  assert.equal(
    keptLine(canvasDir, "main"),
    "1 sent comment(s) stayed in the file though their screens were removed (c7): the reviewer approves, dismisses or deletes them on the canvas; one the reviewer asked to remove is closed with drain.mjs --canvas main --ids <id> --removed",
  );
  recordKept(canvasDir, "main", { held: [] });
  assert.equal(keptLine(canvasDir, "main"), null, "a capture with nothing kept clears the record");
});
