/**
 * No canvas server is ever left running with nothing that can stop it (tool/serve.mjs):
 *
 *   - a start that gives up waiting for the server it launched stops it, so one that comes up late is not left behind
 *   - a recorded server that is alive but slow to answer (a busy machine) is never doubled: a new start waits for it and finds it
 *     again; one that never answers is stopped before its record is replaced, so `--stop` always reaches the one server there is
 *   - the test helper's strict stop (`stopCanvasServer(root, { strict: true })`) stops a server `--stop` cannot see and fails loudly
 *
 *   node --test tool/tests/serve-leaks.test.mjs        (about a minute: one start waits out its whole start time)
 *
 * SERVE_LEAKS_SKILL names another copy of the skill whose serve.mjs is run (to see the leaks on a copy without the fixes).
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import net from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { pathToFileURL } from "node:url";

import { canvasServersOf, NO_SKILL_DEPS, SKILL, stopCanvasServer, TOOL } from "./skill-tools.mjs";

const SERVE = path.join(process.env.SERVE_LEAKS_SKILL ? path.resolve(process.env.SERVE_LEAKS_SKILL) : SKILL, "tool", "serve.mjs");
const FIXTURE = path.join(TOOL, "tests", "fixtures", "design-sample", "design-canvas");
const scratch = realpathSync(mkdtempSync(path.join(tmpdir(), "canvas-serve-leaks-")));
const roots = [];
/* Whatever a test leaves, stopped: a held process is let go first, so it can end. */
const sweep = (root) => {
  for (const one of canvasServersOf(root)) {
    for (const signal of ["SIGCONT", "SIGKILL"]) {
      try {
        process.kill(one.pid, signal);
      } catch {
        /* Gone already. */
      }
    }
  }
};
after(() => {
  for (const root of roots) {
    sweep(root);
    spawnSync(process.execPath, [SERVE, "--stop", "--project", root], { encoding: "utf8", timeout: 30_000 });
  }
  rmSync(scratch, { recursive: true, force: true });
});

function project(name) {
  const root = path.join(scratch, name);
  mkdirSync(root, { recursive: true });
  cpSync(FIXTURE, path.join(root, "design-canvas"), { recursive: true, filter: (from) => !from.includes(`${path.sep}rounds`) });
  const real = realpathSync(root);
  roots.push(real);
  return real;
}

const freePort = () =>
  new Promise((resolve) => {
    const server = net.createServer();
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });

const ENV = { ...process.env, CANVAS_PORTS_FILE: path.join(scratch, "canvas-ports.json") };
/** One start or stop of the server, run to its end without blocking this process (a held server is let go from here). */
const serve = (root, args, env = ENV) =>
  new Promise((resolve) => {
    const child = spawn(process.execPath, [SERVE, "--project", root, ...args], { env, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => (stdout += chunk));
    child.stderr.on("data", (chunk) => (stderr += chunk));
    child.on("close", (status) => resolve({ status, stdout, stderr }));
  });
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const record = (root) => JSON.parse(readFileSync(path.join(root, "design-canvas", "rounds", "server.json"), "utf8"));

test("a start that gives up waiting for its server stops it: one coming up late is not left running", { skip: NO_SKILL_DEPS, timeout: 120_000 }, async () => {
  const root = project("late-child");
  /* The server process itself (`--foreground`) is held at its start for longer than the start waits for it. */
  const late = path.join(scratch, "late-start.mjs");
  writeFileSync(late, 'if (process.argv.includes("--foreground")) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 45_000);\n');
  const env = { ...ENV, NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ""} --import ${pathToFileURL(late).href}`.trim() };
  const run = await serve(root, ["--port", String(await freePort())], env);
  assert.equal(run.status, 1, run.stdout);
  assert.match(run.stderr, /the canvas server did not start/);
  await wait(1_000);
  assert.deepEqual(canvasServersOf(root), [], "nothing of the start it gave up on is left running");
});

test("a recorded server slow to answer is found again, never doubled; one that never answers is stopped before it is replaced", { skip: NO_SKILL_DEPS, timeout: 180_000 }, async () => {
  const root = project("slow-server");
  const port = await freePort();
  const first = await serve(root, ["--port", String(port)]);
  assert.equal(first.status, 0, first.stderr);
  const { pid } = record(root);
  assert.deepEqual(canvasServersOf(root).map((one) => one.pid), [pid]);

  /* Busy for 6 s: alive, not answering, then answering again. */
  process.kill(pid, "SIGSTOP");
  setTimeout(() => process.kill(pid, "SIGCONT"), 6_000).unref();
  const again = await serve(root, []);
  assert.equal(again.status, 0, again.stderr);
  assert.equal(again.stdout.trim(), `http://localhost:${port}/design-canvas`, "the same server, found again");
  assert.deepEqual(canvasServersOf(root).map((one) => one.pid), [pid], "one server, the first");

  /* Held for good: the next start stops it and starts one in its place, so one server is left, and the record names it. */
  process.kill(pid, "SIGSTOP");
  const replaced = await serve(root, []);
  assert.equal(replaced.status, 0, replaced.stderr);
  const left = canvasServersOf(root);
  assert.equal(left.length, 1, `one server is left: ${JSON.stringify(left)}`);
  assert.notEqual(left[0].pid, pid, "the held one is gone");
  assert.equal(record(root).pid, left[0].pid, "the record names the server that is left, so --stop reaches it");
  const stopped = await serve(root, ["--stop"]);
  assert.equal(stopped.status, 0, stopped.stderr);
  assert.deepEqual(canvasServersOf(root), [], "--stop leaves none");
});

test("the strict stop stops a server --stop cannot see, and fails loudly naming it", { skip: NO_SKILL_DEPS, timeout: 120_000 }, async () => {
  const root = project("unrecorded");
  const port = await freePort();
  const first = await serve(root, ["--port", String(port)]);
  assert.equal(first.status, 0, first.stderr);
  const { pid } = record(root);
  /* Its records gone, as a server another start replaced: `--stop` finds nothing to stop. */
  rmSync(path.join(root, "design-canvas", "rounds", "server.json"), { force: true });
  rmSync(path.join(root, "design-canvas", "rounds", "servers"), { recursive: true, force: true });
  assert.throws(() => stopCanvasServer(root, { strict: true }), new RegExp(`outlived serve\\.mjs --stop .*pid ${pid} on port ${port}`));
  assert.deepEqual(canvasServersOf(root), [], "and it is stopped");
  assert.doesNotThrow(() => stopCanvasServer(root, { strict: true }), "nothing left, nothing said");
});
