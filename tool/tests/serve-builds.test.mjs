/**
 * The canvas server of one project, started by two builds of the skill (copies in different folders), and `--port`.
 *
 *   node --test tool/tests/serve-builds.test.mjs
 *
 *   1. `--port` wins: a start that names a port prints a server on that port, never the one the record names elsewhere.
 *   2. A start never stops another build's server. A recorder's build serving the project keeps serving it, on its port, with
 *      its record; this build's server starts beside it on a port of its own, is found again by the next start, and its
 *      `--stop` stops only it.
 *
 * Needs the skill's own esbuild (the declaration loader). Starts real servers on free ports of this machine.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import net from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { NO_SKILL_DEPS, SKILL, scratchSkill, TOOL } from "./skill-tools.mjs";

const FIXTURE = path.join(TOOL, "tests", "fixtures", "design-sample", "design-canvas");
const scratch = realpathSync(mkdtempSync(path.join(tmpdir(), "canvas-serve-builds-")));
const started = [];
after(() => {
  for (const [serve, root] of started) spawnSync(process.execPath, [serve, "--stop", "--project", root], { encoding: "utf8", timeout: 30_000 });
  rmSync(scratch, { recursive: true, force: true });
});

/** A project holding a fresh copy of the sample canvas. */
function project(name) {
  const root = path.join(scratch, name);
  mkdirSync(root, { recursive: true });
  cpSync(FIXTURE, path.join(root, "design-canvas"), { recursive: true, filter: (from) => !from.includes(`${path.sep}rounds`) });
  return realpathSync(root);
}

/** Another build of the skill: a copy in a folder of its own, with the viewer it serves. */
function otherBuild() {
  const tool = scratchSkill(path.join(scratch, "other-build"));
  cpSync(path.join(TOOL, "app", "dist"), path.join(tool, "app", "dist"), { recursive: true });
  if (!existsSync(path.join(tool, "..", "package.json"))) cpSync(path.join(SKILL, "package.json"), path.join(tool, "..", "package.json"));
  return path.join(tool, "serve.mjs");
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
const serveWith = (serve, root, ...args) => {
  started.push([serve, root]);
  return spawnSync(process.execPath, [serve, "--project", root, ...args], { encoding: "utf8", timeout: 60_000, env: ENV });
};
const ours = (root, ...args) => serveWith(path.join(TOOL, "serve.mjs"), root, ...args);
const linkOn = (port) => `http://localhost:${port}/design-canvas`;
const who = async (port) => {
  try {
    return await (await fetch(`http://127.0.0.1:${port}/api/design-canvas/server`, { signal: AbortSignal.timeout(3000) })).json();
  } catch {
    return null;
  }
};
const record = (root) => JSON.parse(readFileSync(path.join(root, "design-canvas", "rounds", "server.json"), "utf8"));

test("--port wins over the server the record names on another port", { skip: NO_SKILL_DEPS, timeout: 120_000 }, async () => {
  const root = project("port-wins");
  const [first, second] = [await freePort(), await freePort()];
  const one = ours(root, "--port", String(first));
  assert.equal(one.status, 0, one.stderr);
  assert.equal(one.stdout.trim(), linkOn(first));
  const two = ours(root, "--port", String(second));
  assert.equal(two.status, 0, two.stderr);
  assert.equal(two.stdout.trim(), linkOn(second), "the port asked for, not the one on record");
  assert.equal((await who(second))?.project, root);
  assert.equal(record(root).port, second);
  const again = ours(root);
  assert.equal(again.stdout.trim(), linkOn(second), "with no --port, the running server is found again");
});

test("another build's server of the project is never stopped: this build's starts beside it, and its --stop stops only its own", { skip: NO_SKILL_DEPS, timeout: 180_000 }, async () => {
  const root = project("two-builds");
  const otherServe = otherBuild();
  const theirPort = await freePort();
  /* The recorder's build, on its port. */
  const theirs = serveWith(otherServe, root, "--port", String(theirPort));
  assert.equal(theirs.status, 0, theirs.stderr);
  const theirPid = (await who(theirPort))?.pid;
  assert.ok(theirPid, "the other build's server answers");

  /* A round of this build: no port asked. */
  const mine = ours(root);
  assert.equal(mine.status, 0, mine.stderr);
  const myPort = Number(new URL(mine.stdout.trim()).port);
  assert.notEqual(myPort, theirPort, `this build serves on a port of its own: ${mine.stdout}${mine.stderr}`);
  assert.equal((await who(theirPort))?.pid, theirPid, "the other build's server is still the one serving its port");
  assert.equal(record(root).pid, theirPid, "the shared record still names the other build's server");
  assert.equal((await who(myPort))?.project, root);

  /* Found again, not started twice; and the other build's start finds its own. */
  assert.equal(ours(root).stdout.trim(), linkOn(myPort));
  assert.equal(serveWith(otherServe, root).stdout.trim(), linkOn(theirPort));

  /* --port naming the other build's port is refused, never taken from it. */
  const taken = ours(root, "--port", String(theirPort));
  assert.equal(taken.status, 1);
  assert.match(taken.stderr, new RegExp(`port ${theirPort} is taken`));
  assert.equal((await who(theirPort))?.pid, theirPid);

  const stopped = ours(root, "--stop");
  assert.equal(stopped.status, 0, stopped.stderr);
  assert.match(stopped.stdout, new RegExp(`stopped the canvas server on port ${myPort}; the canvas server of another build of the skill .* on port ${theirPort} was left running`));
  assert.equal(await who(myPort), null, "this build's server stopped");
  assert.equal((await who(theirPort))?.pid, theirPid, "the other build's server still serves");
});
