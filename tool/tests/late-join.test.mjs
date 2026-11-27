/**
 * Comments sent while the agent works (tool/late-join.mjs): they join the round in progress at the tools' checkpoints while its
 * capture has not begun, are handed over by the round's own last lines (or the drain that closes it) once it has, and reach the
 * next waiter at once when sent after the round ended. The field the page reads (`statusFor`, `late`) says which.
 *
 *   node --test tool/tests/late-join.test.mjs
 *
 * Throwaway projects in a temp folder, the signed review file written as the canvas writes it, a stand-in canvas server for the
 * drain's own list, and for the round the fixture app with the capture, the preflight and the check stubbed in a scratch copy of
 * the skill. The agent's work is recorded with no session (unknown counts as running) or with a session that is gone. No browser.
 * Needs the hand-off bundle (`node tool/app/build.mjs`).
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { scratchSkill } from "./skill-tools.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const TOOL = path.join(HERE, "..");
const CORE = path.join(HERE, "..", "..", "core");
const BUNDLE = path.join(TOOL, "app", "dist", "handoff.mjs");
const needsBundle = existsSync(BUNDLE) ? {} : { skip: `${BUNDLE} is not built (node tool/app/build.mjs)` };
const agent = await import(pathToFileURL(path.join(TOOL, "agent-status.mjs")).href);
const { unworkedNotes } = await import(pathToFileURL(path.join(TOOL, "round-prints.mjs")).href);

const made = [];
const children = new Set();
after(() => {
  for (const child of children) child.kill("SIGKILL");
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

const DECLARATION = `export const CANVASES = {
  trips: {
    title: "Trips",
    flows: [{ id: "browse", title: "Browse trips", screens: [{ id: "trip-list", label: "Trip list", route: "/trips" }] }],
  },
};
`;
const iso = (ms) => new Date(ms).toISOString();
const BASE = Date.now() - 10 * 60_000;
/** The work began at S; the Send that began it was pressed at SENT; c1 is what it carried. */
const SENT = iso(BASE);
const S = iso(BASE + 2000);
const later = (seconds) => iso(BASE + 2000 + seconds * 1000);

const comment = (id, extra = {}) => ({
  id,
  flowId: "browse",
  screenId: "trip-list",
  label: "Trip list",
  route: "/trips",
  state: null,
  region: { xPct: 0, yPct: 0, wPct: 10, hPct: 10 },
  image: `design-canvas/comments/trips/${id}.png`,
  note: `Words of ${id}`,
  createdAt: SENT,
  ...extra,
});

/** A project with the trips canvas declared and photographed, and its own key for the signed review file. */
function project() {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "canvas-late-join-")));
  made.push(root);
  const canvasDir = path.join(root, "design-canvas");
  mkdirSync(path.join(canvasDir, "project"), { recursive: true });
  writeFileSync(path.join(canvasDir, "project", "flows.ts"), DECLARATION);
  mkdirSync(path.join(canvasDir, "shots", "trips"), { recursive: true });
  writeFileSync(path.join(canvasDir, "shots", "trips", "manifest.json"), JSON.stringify({ shots: [] }));
  const env = { ...process.env, CANVAS_ANSWERS_FILE: path.join(root, "machine", "answers.json") };
  delete env.DESIGN_CANVAS_IN_ROUND;
  const dir = path.join(canvasDir, "rounds", "trips");
  mkdirSync(dir, { recursive: true });
  return { root, canvasDir, env, dir };
}

const review = async ({ canvasDir, env }, comments) => {
  const before = process.env.CANVAS_ANSWERS_FILE;
  process.env.CANVAS_ANSWERS_FILE = env.CANVAS_ANSWERS_FILE;
  try {
    const { commentPaths, writeCommentFile } = await import(pathToFileURL(path.join(CORE, "comment-file.mjs")).href);
    await writeCommentFile(commentPaths(canvasDir, "trips"), { comments });
  } finally {
    if (before === undefined) delete process.env.CANVAS_ANSWERS_FILE;
    else process.env.CANVAS_ANSWERS_FILE = before;
  }
};
const json = (file) => (existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : null);
const marker = (dir, at) => writeFileSync(path.join(dir, "handoff.json"), JSON.stringify({ at }));

/**
 * The state a waiter leaves after taking the first Send: c1 carried and given to the work, the work begun at S, the session it
 * woke named (a stand-in number; the checkpoints keep it as it is).
 */
async function working(world, { comments = [], session = null } = {}) {
  agent.startWork(world.canvasDir, "trips", { at: S, fresh: true, session });
  writeFileSync(path.join(world.dir, "handoff-taken.json"), JSON.stringify({ at: SENT, session: 4242, sessionStart: "Mon Jan  1 00:00:00 2026", work: S, delivered: { c1: SENT } }));
  await review(world, [comment("c1", { handedOffAt: SENT }), ...comments]);
}

/** A stand-in canvas server for the drain's own reads: answers every GET with `comments`. */
async function standIn(comments) {
  const server = http.createServer((request, response) => {
    response.setHeader("content-type", "application/json");
    request.resume();
    request.on("end", () => response.end(JSON.stringify({ comments, screens: [{ id: "trip-list" }] })));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { url: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((resolve) => server.close(resolve)) };
}

const run = (world, tool, args, { ms = 30_000 } = {}) =>
  new Promise((resolve) => {
    const child = spawn(process.execPath, [path.join(TOOL, tool), "--project", world.root, ...args], { cwd: world.root, env: world.env, stdio: ["ignore", "pipe", "pipe"] });
    children.add(child);
    let out = "";
    let err = "";
    child.stdout.on("data", (chunk) => (out += chunk));
    child.stderr.on("data", (chunk) => (err += chunk));
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      resolve({ code: "running", out, err });
    }, ms);
    child.on("exit", (code) => {
      children.delete(child);
      clearTimeout(timer);
      resolve({ code, out, err });
    });
  });

async function drainList(world, comments) {
  const server = await standIn(comments);
  try {
    return await run(world, "drain.mjs", ["--canvas", "trips", "--list", "--canvas-url", server.url]);
  } finally {
    await server.close();
  }
}

const JOINED = /1 more comment\(s\) were sent since you started: work them in this round\./;
const AFTER = /1 comment\(s\) arrived during this round: work them now\./;
const status = (world) => agent.statusFor(world.canvasDir, "trips");

test("a send during the round is printed by the drain, counted in the round, and not delivered again by the next waiter", needsBundle, async () => {
  const world = project();
  const c2 = comment("c2", { createdAt: later(5), handedOffAt: later(10) });
  await working(world, { comments: [c2] });
  marker(world.dir, later(11));
  assert.deepEqual(status(world).late, { joined: 1, after: 0 }, "before any checkpoint: it will join, the capture has not begun");

  const out = await drainList(world, [comment("c1", { handedOffAt: SENT }), c2]);
  assert.equal(out.code, 0, out.err);
  assert.match(out.out, JOINED);
  const block = out.out.split(JOINED)[1];
  assert.match(block, /Act on all 1 design comment\(s\) in design-canvas\/comments\/trips\.json.*c2 \(written 1st of 1/);
  assert.doesNotMatch(block.split("\n")[2] ?? "", /\bc1\b/, "only what came late");
  assert.equal(existsSync(path.join(world.dir, "handoff.json")), false, "the marker is taken");
  const taken = json(path.join(world.dir, "handoff-taken.json"));
  assert.deepEqual(taken.joined, ["c2"]);
  assert.equal(taken.session, 4242, "the session that works the round stays named");
  assert.equal(taken.work, S);
  assert.deepEqual(status(world).late, { joined: 1, after: 0 });
  assert.ok(unworkedNotes({ comments: [comment("c1", { handedOffAt: SENT }), c2], takenAt: taken.at }).includes("c2"), "the round's own notes now count it");

  /* A second drain prints nothing more. */
  const again = await drainList(world, [comment("c1", { handedOffAt: SENT }), c2]);
  assert.doesNotMatch(again.out, /were sent since you started|arrived during this round/);

  /* The next waiter: nothing is waiting for it, so it keeps waiting and prints nothing. */
  const waiter = await run(world, "wait-handoff.mjs", ["--canvas", "trips"], { ms: 6000 });
  assert.equal(waiter.code, "running", waiter.err);
  assert.equal(waiter.out, "");
});

test("a send after the capture began is handed over by the drain that closes the round, and two late sends are told apart", needsBundle, async () => {
  const world = project();
  const c2 = comment("c2", { createdAt: later(5), handedOffAt: later(10) });
  await working(world, { comments: [c2] });
  marker(world.dir, later(11));
  const first = await drainList(world, []);
  assert.match(first.out, JOINED);

  agent.captureBegan(world.canvasDir, "trips", { at: later(20) });
  const c3 = comment("c3", { createdAt: later(25), handedOffAt: later(30) });
  await review(world, [comment("c1", { handedOffAt: SENT }), c2, c3]);
  marker(world.dir, later(31));
  assert.deepEqual(status(world).late, { joined: 1, after: 1 }, "c3 came after the capture began");

  const second = await drainList(world, []);
  assert.match(second.out, AFTER);
  assert.match(second.out.split(AFTER)[1], /c3 \(written 1st of 1/);
  assert.doesNotMatch(second.out.split(AFTER)[1].split("\n")[2] ?? "", /\bc2\b/);
  const taken = json(path.join(world.dir, "handoff-taken.json"));
  assert.deepEqual([taken.joined, taken.after], [["c2"], ["c3"]]);
  assert.deepEqual(status(world).late, { joined: 1, after: 1 });
  assert.equal(status(world).working, true, "the work goes on with them");
});

test("a late send whose comment was deleted before the checkpoint: nothing is printed or counted, and the marker waits", needsBundle, async () => {
  const world = project();
  await working(world);
  marker(world.dir, later(11));
  const out = await drainList(world, []);
  assert.equal(out.code, 0, out.err);
  assert.doesNotMatch(out.out, /were sent since you started|arrived during this round/);
  assert.equal(existsSync(path.join(world.dir, "handoff.json")), true);
  assert.equal(status(world).late, null);
});

test("a session that ended is no work: nothing joins, and the field is empty", needsBundle, async () => {
  const world = project();
  const c2 = comment("c2", { createdAt: later(5), handedOffAt: later(10) });
  await working(world, { comments: [c2], session: { pid: 2147483000, start: "Mon Jan  1 00:00:00 2026" } });
  marker(world.dir, later(11));
  const out = await drainList(world, []);
  assert.doesNotMatch(out.out, /were sent since you started|arrived during this round/);
  assert.equal(existsSync(path.join(world.dir, "handoff.json")), true);
  assert.equal(status(world).working, false);
  assert.equal(status(world).late, null);
});

test("a send after the round ended reaches the next waiter at once, and no tool takes it before", needsBundle, async () => {
  const world = project();
  await working(world);
  agent.finishWork(world.canvasDir, "trips", { at: later(40) });
  const c4 = comment("c4", { createdAt: later(45), handedOffAt: later(50) });
  await review(world, [comment("c1", { handedOffAt: SENT, consumedAt: later(30) }), c4]);
  marker(world.dir, later(51));
  const drained = await drainList(world, []);
  assert.doesNotMatch(drained.out, /were sent since you started|arrived during this round/);
  assert.equal(status(world).late, null);
  const waiter = await run(world, "wait-handoff.mjs", ["--canvas", "trips"], { ms: 20_000 });
  assert.equal(waiter.code, 0, waiter.err);
  assert.match(waiter.out, /Act on all 1 design comment\(s\).*c4/);
});

/* ------------------------------------------------------------------ the round tool */

async function startFixture() {
  const child = spawn(process.execPath, [path.join(HERE, "fixture-app.mjs"), "0"], { stdio: ["ignore", "pipe", "inherit"] });
  children.add(child);
  const port = await new Promise((resolve, reject) => {
    child.on("exit", () => reject(new Error("the fixture process ended before it was listening")));
    child.stdout.on("data", (chunk) => {
      const found = /fixture listening (\d+)/.exec(String(chunk));
      if (found) resolve(Number(found[1]));
    });
  });
  const url = `http://127.0.0.1:${port}`;
  return { url, serve: (slug, body) => fetch(`${url}/__served?canvas=${slug}`, { method: "PUT", body }) };
}

/** A capture that, with STUB_LATE, has the reviewer send one more comment while it photographs. */
const STUB_CAPTURE = `import { writeFileSync } from "node:fs";
import path from "node:path";
import { recordRun } from "./capture-gates.mjs";
import { projectFrom } from "./project-root.mjs";
const { canvasDir } = projectFrom();
const arg = (name) => { const at = process.argv.indexOf(name); return at < 0 ? undefined : process.argv[at + 1]; };
const slug = arg("--canvas");
if (process.env.STUB_LATE) {
  const { commentPaths, readCommentFile, writeCommentFile } = await import(process.env.STUB_CORE);
  const paths = commentPaths(canvasDir, slug);
  const file = await readCommentFile(paths);
  const at = new Date().toISOString();
  await writeCommentFile(paths, { comments: [...file.comments, { ...JSON.parse(process.env.STUB_LATE), handedOffAt: at, createdAt: at }] });
  writeFileSync(path.join(canvasDir, "rounds", slug, "handoff.json"), JSON.stringify({ at: new Date(Date.now() + 5).toISOString() }));
}
recordRun(canvasDir, slug, { captured: (arg("--only") ?? "").split(",").filter(Boolean), failed: [] });
console.log("every capture proved its claims and came out identical twice");
`;

async function roundWorld() {
  const world = project();
  const tool = scratchSkill(world.root);
  writeFileSync(path.join(tool, "capture.mjs"), STUB_CAPTURE);
  writeFileSync(path.join(tool, "preflight.mjs"), "process.exit(0);\n");
  mkdirSync(path.join(tool, "app", "dist"), { recursive: true });
  writeFileSync(path.join(tool, "app", "dist", "handoff.mjs"), readFileSync(BUNDLE));
  /* The check passes when run as a command; snap.mjs still imports the real one's exports. */
  const check = path.join(tool, "check-canvas.mjs");
  writeFileSync(check, readFileSync(check, "utf8").replace(/^(#![^\n]*\n)?/, (shebang) => `${shebang}if (process.argv[1]?.endsWith("check-canvas.mjs")) { console.log("PASS"); process.exit(0); }\n`));
  const fixture = await startFixture();
  const root = path.join(world.root, "project");
  const canvasDir = path.join(root, "design-canvas");
  mkdirSync(path.join(canvasDir, "project"), { recursive: true });
  writeFileSync(path.join(root, "package.json"), "{}\n");
  writeFileSync(path.join(canvasDir, "settings.json"), `${JSON.stringify({ appUrl: fixture.url })}\n`);
  const screen = { id: "trip-list", label: "Trip list", note: "A frame of the fixture app", route: "/plain", kind: "Fixture", expect: ["Fixture App"], oneViewport: true };
  const declaration = { title: "Trips", note: "The fixture canvas.", viewport: { w: 1440, h: 900 }, frameScale: 0.8, flows: [{ id: "browse", title: "Browse", note: "Frames.", screens: [screen], edges: [] }] };
  writeFileSync(path.join(canvasDir, "project", "flows.ts"), `export const CANVASES = ${JSON.stringify({ trips: declaration }, null, 2)};\n`);
  const env = { ...world.env, CANVAS_ANSWERS_FILE: path.join(root, "machine", "answers.json"), GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
  delete env.CLAUDECODE;
  delete env.CANVAS_STORAGE_STATE;
  const dumped = spawnSync(process.execPath, [path.join(tool, "dump-screens.mjs"), "--canvas", "trips", "--project", root], { cwd: root, env, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  assert.equal(dumped.status, 0, dumped.stderr);
  await fixture.serve("trips", dumped.stdout);
  mkdirSync(path.join(canvasDir, "shots", "trips"), { recursive: true });
  writeFileSync(path.join(canvasDir, "shots", "trips", "manifest.json"), JSON.stringify({ shots: [] }));
  const inner = { root, canvasDir, env, dir: path.join(canvasDir, "rounds", "trips") };
  mkdirSync(inner.dir, { recursive: true });
  const round = (extra = {}) => {
    const done = spawnSync(process.execPath, [path.join(tool, "round.mjs"), "--canvas", "trips", "--only", "trip-list", "--canvas-url", fixture.url, "--project", root], {
      cwd: root,
      env: { ...env, STUB_CORE: pathToFileURL(path.join(CORE, "comment-file.mjs")).href, ...extra },
      encoding: "utf8",
      timeout: 120_000,
    });
    const out = `${done.stdout}${done.stderr}`;
    return { status: done.status, out, last: out.trim().split("\n").at(-1) };
  };
  return { ...inner, round };
}

test("the round: a send waiting as it starts joins it before anything is photographed; one sent during its capture is handed over by its last lines", needsBundle, async () => {
  const world = await roundWorld();
  await working(world, { comments: [comment("c2", { createdAt: later(5), handedOffAt: later(10) })] });
  marker(world.dir, later(11));
  const joined = world.round();
  assert.equal(joined.status, agent.JOIN_EXIT, joined.out);
  assert.match(joined.out, JOINED);
  assert.match(joined.last, /^ROUND JOINED: nothing was photographed\. Work c2, then run the round again/);
  assert.deepEqual(status(world).late, { joined: 1, after: 0 });
  assert.equal(status(world).working, true, "stopping to join ends nothing");

  /* The agent worked c2 (as the drain marks it); the run again photographs, and the reviewer sends c3 meanwhile. */
  await review(world, [comment("c1", { handedOffAt: SENT, consumedAt: later(30) }), comment("c2", { createdAt: later(5), handedOffAt: later(10), consumedAt: later(31) })]);
  const passed = world.round({ STUB_LATE: JSON.stringify(comment("c3")) });
  assert.equal(passed.status, 0, passed.out);
  assert.match(passed.out, AFTER);
  assert.match(passed.out.split(AFTER)[1], /Act on all 1 design comment\(s\).*c3/);
  assert.match(passed.last, /^ROUND PASS/);
  assert.doesNotMatch(passed.out, /next: .*wait-handoff\.mjs/, "the handed-over prompt ends with the waiter itself");
  assert.equal(existsSync(path.join(world.dir, "handoff.json")), false);
  const now = status(world);
  assert.equal(now.working, true, "the next work began with c3");
  assert.ok(Date.parse(now.startedAt) > Date.parse(now.finishedAt));
  assert.equal(now.late, null, "c3 is that work's own, not late");
  assert.equal(json(path.join(world.dir, "handoff-taken.json")).work, now.startedAt);
});
