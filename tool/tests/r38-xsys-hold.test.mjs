/**
 * The Design System's background job (system-rest.mjs) never runs beside a capture or an exploration round. The real capture.mjs
 * and explore-round.mjs are started against a throwaway project while a job whose photographing is a slow stub runs:
 *
 *   - each stops the job as it starts (its whole process group, the stub's picture never finished) and starts it again when it
 *     ends, so the stub photographs only after the capture or the round is over
 *   - a capture started by a holder or by the job itself (`HELD_ENV`) leaves the job alone
 *   - a state whose pid is dead is ignored: nothing is started
 *   - a job held by a run that died is started again by the next capture, when it ends
 *   - the steps: the rest of a core-first run, and the whole Design System after the link
 *
 *   node --test tool/tests/r38-xsys-hold.test.mjs
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { systemAfterLink, systemRestSteps } from "../snap.mjs";
import { HELD_ENV, REST_STATE } from "../system-rest.mjs";
import { scratchSkill } from "./skill-tools.mjs";

const made = [];
const pids = new Set();
after(() => {
  for (const pid of pids) {
    try {
      process.kill(-pid, "SIGKILL");
    } catch {
      /* Already ended. */
    }
  }
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

/** The Design System's capture as a stub: a line when it starts, `SLOW_MS` of work, a line when it ends. */
const SLOW = `import { appendFileSync } from "node:fs";
appendFileSync(process.env.REST_STUB_LOG, JSON.stringify({ at: "start", t: Date.now(), pid: process.pid }) + "\\n");
/* Stopped, it takes a moment to close, as a browser does. */
process.on("SIGTERM", () => setTimeout(() => {
  appendFileSync(process.env.REST_STUB_LOG, JSON.stringify({ at: "closed", t: Date.now(), pid: process.pid }) + "\\n");
  process.exit(143);
}, 700));
await new Promise((done) => setTimeout(done, Number(process.env.SLOW_MS ?? 1500)));
appendFileSync(process.env.REST_STUB_LOG, JSON.stringify({ at: "end", t: Date.now(), pid: process.pid }) + "\\n");
`;

function project(name) {
  const dir = mkdtempSync(path.join(tmpdir(), `r38-xsys-hold-${name}-`));
  made.push(dir);
  const tools = scratchSkill(dir, { installer: true });
  writeFileSync(path.join(tools, "system-capture.mjs"), SLOW);
  writeFileSync(path.join(dir, "skill", "scripts", "check-install.mjs"), "process.exit(0);\n");
  const root = path.join(dir, "app");
  mkdirSync(path.join(root, "design-canvas", "rounds"), { recursive: true });
  spawnSync("git", ["init", "-q"], { cwd: root });
  writeFileSync(path.join(root, "package.json"), JSON.stringify({ name: "hold-app" }));
  writeFileSync(path.join(root, "design-canvas", "settings.json"), JSON.stringify({ appUrl: "http://localhost:1" }));
  const log = path.join(dir, "stub.jsonl");
  writeFileSync(log, "");
  const lines = () => readFileSync(log, "utf8").trim().split("\n").filter(Boolean).map((one) => JSON.parse(one));
  const state = () => JSON.parse(readFileSync(path.join(root, "design-canvas", REST_STATE), "utf8"));
  return { tools, root, log, lines, state };
}

const env = (log, extra = {}) => {
  const out = { ...process.env, REST_STUB_LOG: log, SLOW_MS: "6000" };
  delete out[HELD_ENV];
  return { ...out, ...extra };
};
const STEPS = [{ name: "photographing the Design System", file: "system-capture.mjs", args: [] }];

/** Starts the job the way snap does, from the scratch skill's own system-rest.mjs, and waits for its stub to start. */
async function startJob({ tools, root, log, lines }) {
  const code = `const { startRest } = await import(${JSON.stringify(path.join(tools, "system-rest.mjs"))}); console.log(startRest({ root: ${JSON.stringify(root)}, canvasDir: ${JSON.stringify(path.join(root, "design-canvas"))}, steps: ${JSON.stringify(STEPS)} }));`;
  const started = spawnSync(process.execPath, ["--input-type=module", "-e", code], { cwd: root, env: env(log), encoding: "utf8" });
  const pid = Number(started.stdout.trim());
  assert.ok(pid > 0, started.stderr);
  pids.add(pid);
  for (const until = Date.now() + 10_000; !lines().some((one) => one.at === "start") && Date.now() < until; ) await new Promise((done) => setTimeout(done, 50));
  return pid;
}

const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const run = (file, args, root, environment) =>
  new Promise((resolve) => {
    let output = "";
    const child = spawn(process.execPath, [file, ...args, "--project", root], { cwd: root, env: environment, stdio: ["ignore", "pipe", "pipe"] });
    child.stdout.on("data", (chunk) => (output += chunk));
    child.stderr.on("data", (chunk) => (output += chunk));
    child.on("close", (status) => resolve({ status, output, ended: Date.now() }));
  });
async function settled(state, ms = 30_000) {
  for (const until = Date.now() + ms; Date.now() < until; ) {
    const now = state();
    if (now.status !== "running" || !alive(now.pid)) return now;
    await new Promise((done) => setTimeout(done, 100));
  }
  return state();
}

for (const [tool, args] of [
  ["capture.mjs", ["--canvas", "scan"]],
  ["explore-round.mjs", ["--canvas", "scan"]],
]) {
  test(`${tool} stops the running job as it starts and starts it again when it ends`, { timeout: 120_000 }, async () => {
    const one = project(tool.replace(/\W+/g, "-"));
    const first = await startJob(one);
    assert.ok(alive(first));
    const done = await run(path.join(one.tools, tool), args, one.root, env(one.log));
    assert.match(done.output, /the Design System's background job is stopped while this run uses the app server, and starts again when it ends/, done.output);
    assert.equal(alive(first), false, "the first job was stopped");
    const again = one.state();
    assert.equal(again.status, "running", "started again");
    assert.notEqual(again.pid, first);
    pids.add(again.pid);
    await settled(one.state);
    const lines = one.lines();
    const [stopped, restarted] = [lines.filter((line) => line.at === "start")[0], lines.filter((line) => line.at === "start")[1]];
    assert.ok(restarted, JSON.stringify(lines));
    assert.equal(lines.some((line) => line.at === "end" && line.pid === stopped.pid), false, "the stopped picture never finished: its whole process group was stopped");
    assert.ok(restarted.t >= done.ended - 50, "the job photographs again only after the run ended");
    assert.ok(lines.some((line) => line.at === "end" && line.pid === restarted.pid), "and finishes then");
    assert.equal(one.state().status, "done");
  });
}

test("a capture a holder or the job started leaves the job alone", { timeout: 60_000 }, async () => {
  const one = project("nested");
  const first = await startJob(one);
  const done = await run(path.join(one.tools, "capture.mjs"), ["--canvas", "scan"], one.root, env(one.log, { [HELD_ENV]: String(first) }));
  assert.doesNotMatch(done.output, /background job is stopped/);
  assert.equal(one.state().pid, first);
  assert.ok(alive(first), "still photographing");
});

test("a stale state (its pid dead) is ignored; a job held by a run that died is started again by the next one", { timeout: 60_000 }, async () => {
  const one = project("stale");
  const file = path.join(one.root, "design-canvas", REST_STATE);
  const dead = spawnSync(process.execPath, ["-e", "console.log(process.pid)"], { encoding: "utf8" }).stdout.trim();
  writeFileSync(file, JSON.stringify({ status: "running", pid: Number(dead), steps: STEPS }));
  const plain = await run(path.join(one.tools, "capture.mjs"), ["--canvas", "scan"], one.root, env(one.log));
  assert.doesNotMatch(plain.output, /background job is stopped/);
  assert.equal(one.state().pid, Number(dead), "nothing started");
  assert.equal(one.lines().length, 0);

  writeFileSync(file, JSON.stringify({ status: "held", pid: null, holders: [Number(dead)], steps: STEPS }));
  const after = await run(path.join(one.tools, "capture.mjs"), ["--canvas", "scan"], one.root, env(one.log));
  const now = one.state();
  assert.equal(now.status, "running", after.output);
  pids.add(now.pid);
  await settled(one.state);
  const start = one.lines().find((line) => line.at === "start");
  assert.ok(start && start.t >= after.ended - 50, "started once that capture ended");
});

/** A run that holds the job for `ms`, logging when its hold returned and when it ends. */
const holder = ({ tools, root, log }, ms) => {
  const code = `const { holdRest } = await import(${JSON.stringify(path.join(tools, "system-rest.mjs"))});
const { appendFileSync } = await import("node:fs");
holdRest({ root: ${JSON.stringify(root)}, canvasDir: ${JSON.stringify(path.join(root, "design-canvas"))} });
appendFileSync(process.env.REST_STUB_LOG, JSON.stringify({ at: "held", t: Date.now(), pid: process.pid }) + "\\n");
await new Promise((done) => setTimeout(done, ${ms}));
appendFileSync(process.env.REST_STUB_LOG, JSON.stringify({ at: "released", t: Date.now(), pid: process.pid }) + "\\n");`;
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ["--input-type=module", "-e", code], { cwd: root, env: env(log), stdio: "ignore" });
    child.on("close", (status) => resolve({ status, ended: Date.now() }));
  });
};

test("the hold returns only once every process of the stopped job ended (its browser closed)", { timeout: 60_000 }, async () => {
  const one = project("group");
  await startJob(one);
  await holder(one, 100);
  const lines = one.lines();
  const closed = lines.find((line) => line.at === "closed");
  const held = lines.find((line) => line.at === "held");
  assert.ok(closed && held && closed.t <= held.t, JSON.stringify(lines));
  pids.add(one.state().pid);
});

test("a job started while a run holds it waits for that run; with two holders, it starts when the last one ends", { timeout: 90_000 }, async () => {
  const one = project("waits");
  const first = holder(one, 3000);
  await new Promise((done) => setTimeout(done, 1000));
  const code = `const { startRest } = await import(${JSON.stringify(path.join(one.tools, "system-rest.mjs"))}); console.log(startRest({ root: ${JSON.stringify(one.root)}, canvasDir: ${JSON.stringify(path.join(one.root, "design-canvas"))}, steps: ${JSON.stringify(STEPS)} }));`;
  const started = spawnSync(process.execPath, ["--input-type=module", "-e", code], { cwd: one.root, env: env(one.log), encoding: "utf8" });
  assert.equal(started.stdout.trim(), "null", started.stderr);
  assert.equal(one.state().status, "held");
  const second = holder(one, 4000);
  const ended = await first;
  await new Promise((done) => setTimeout(done, 500));
  assert.equal(one.state().status, "held", "the second run still holds it");
  const last = await second;
  const now = one.state();
  assert.equal(now.status, "running");
  pids.add(now.pid);
  await settled(one.state);
  const start = one.lines().find((line) => line.at === "start");
  assert.ok(start && start.t >= last.ended - 50 && last.ended > ended.ended, JSON.stringify(one.lines()));
});

test("the steps: the rest of a core-first run, and the whole Design System after the link", () => {
  assert.deepEqual(
    systemRestSteps({ url: "http://localhost:3040", fromCode: true, rest: true }).map((one) => [one.file, one.args.join(" "), one.when ?? null]),
    [
      ["system-capture.mjs", "--url http://localhost:3040 --lanes 6 --skip-unchanged", null],
      ["components.mjs", "audit", "photographing the other Design System parts"],
      ["pass-system.mjs", "", null],
    ],
  );
  const later = systemRestSteps({ url: null, fromCode: true, whole: false });
  assert.deepEqual(later.map((one) => one.file ?? "sets"), ["sets", "system-capture.mjs", "system-generate.mjs", "check-canvas.mjs", "components.mjs", "pass-system.mjs"]);
  assert.deepEqual(later[1].args, ["--lanes", "2", "--skip-unchanged"], "only what changed; the settings' address");
  assert.equal(later.at(-1).when, "checking the Design System", "the pass only once the check passed");
  const first = systemRestSteps({ fromCode: false, whole: true, canvas: "scan", setsArgs: ["--scope", "canvas"] });
  assert.deepEqual(first[0].sets, { args: ["--scope", "canvas"], fromCode: false });
  assert.deepEqual(first[1].args, ["--lanes", "2", "--audit", "--canvas", "scan"], "a first one from the screens shoots that canvas's frames again");
  assert.equal(first.some((one) => one.file === "system-generate.mjs"), false);
});

test("which runs photograph the Design System after the link", () => {
  assert.equal(systemAfterLink({ asked: true, narrowed: true }), true);
  assert.equal(systemAfterLink({ asked: true, reuse: true }), true);
  assert.equal(systemAfterLink({ asked: true }), false, "a whole run on its own build keeps it before the link");
  assert.equal(systemAfterLink({ asked: false, narrowed: true, reuse: true }), false, "not asked for");
  assert.equal(systemAfterLink({ asked: true, reuse: true, only: true }), false, "a run that is only the Design System");
  assert.equal(systemAfterLink({ asked: true, reuse: true, capturesFirst: true }), false, "cut from this run's own screens");
  assert.equal(systemAfterLink({ asked: true, narrowed: true, device: true }), false, "a device keeps its own order");
});
