/**
 * A new canvas's settings name the app that is already running, when the dev script names no port, and never an address that
 * does not answer.
 *
 *   node --test tool/tests/install-finds-app.test.mjs
 *
 *   - A server started from the project's folder on a port nothing names (the new-user run's app was on 3201): its address is
 *     written, and one line says which it took and why.
 *   - Next's dev lock names the running dev server: that address, said as read from the lock.
 *   - The framework's default port answers and nothing shows it works in another folder: that address; a server there from
 *     another folder is never taken.
 *   - Nothing running: no address, and the line says so and what to add.
 *   - The canvas's own server, started from the project's folder, is never taken for the app.
 */
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SKILL = path.join(HERE, "..", "..");
const INSTALLER = path.join(SKILL, "scripts", "install-canvas.mjs");

const made = [];
const servers = [];
after(() => {
  for (const child of servers) child.kill("SIGKILL");
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
const scratch = () => {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), "canvas-finds-app-")));
  made.push(dir);
  return dir;
};
const envFor = (dir) => ({
  ...process.env,
  CANVAS_ANSWERS_FILE: path.join(dir, "answers.json"),
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
  XDG_CONFIG_HOME: path.join(dir, "xdg"),
});

/** A Next project whose dev script names no port, a git checkout. */
function nextProject(dir, name = "app", pkg = { scripts: { dev: "next dev" }, dependencies: { next: "16.0.0", react: "19.0.0" } }) {
  const root = path.join(dir, name);
  mkdirSync(root, { recursive: true });
  writeFileSync(path.join(root, "package.json"), `${JSON.stringify(pkg, null, 2)}\n`);
  execFileSync("git", ["init", "-q"], { cwd: root, env: envFor(dir) });
  return root;
}

/** A server answering every request, run as its own process from `cwd`; resolves to its port. */
function serveFrom(cwd, { port = 0, title = "app" } = {}) {
  const code = `require("http").createServer((q, r) => r.end("${title}")).listen(${port}, "127.0.0.1", function () { console.log(this.address().port); });`;
  const child = spawn(process.execPath, ["-e", code], { cwd, stdio: ["ignore", "pipe", "ignore"] });
  servers.push(child);
  return new Promise((resolve, reject) => {
    child.stdout.once("data", (chunk) => resolve(Number(String(chunk).trim())));
    child.once("exit", () => reject(new Error("the fixture server did not start")));
  });
}

const install = (dir, root) => spawnSync(process.execPath, [INSTALLER, "--target", root], { cwd: root, env: envFor(dir), encoding: "utf8" });
const settingsOf = (root) => JSON.parse(readFileSync(path.join(root, "design-canvas", "settings.json"), "utf8"));
const settingsLine = (out) => out.split("\n").find((line) => line.startsWith("Settings: the ") && !line.includes('"clock"')) ?? "";

test("a server started from the project's folder on a port nothing names is the app's address, said with why", () =>
  (async () => {
    const dir = scratch();
    const root = nextProject(dir);
    const port = await serveFrom(root);
    const result = install(dir, root);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.equal(settingsOf(root).appUrl, `http://localhost:${port}`);
    assert.equal(
      settingsLine(result.stdout),
      `Settings: the app's address is http://localhost:${port}: a server started from this folder is listening on port ${port}. Change "appUrl" in design-canvas/settings.json if the app runs elsewhere.`,
    );
  })());

test("Next's dev lock names the running dev server", () =>
  (async () => {
    const dir = scratch();
    const root = nextProject(dir);
    const port = await serveFrom(root);
    mkdirSync(path.join(root, ".next", "dev"), { recursive: true });
    writeFileSync(path.join(root, ".next", "dev", "lock"), JSON.stringify({ pid: 1, port, hostname: "localhost", appUrl: `http://localhost:${port}`, startedAt: Date.now() }));
    const result = install(dir, root);
    assert.equal(settingsOf(root).appUrl, `http://localhost:${port}`);
    assert.match(settingsLine(result.stdout), new RegExp(`^Settings: the app's address is http://localhost:${port}: the dev server running from this folder names it in \\.next/dev/lock\\.`));
  })());

test("nothing running: no address is written, and the line says so and what to add", () => {
  const dir = scratch();
  /* A plain package with no framework, so no default port is tried either. */
  const root = nextProject(dir, "plain", { scripts: { dev: "node server.js" } });
  writeFileSync(path.join(root, "index.html"), "<!doctype html><title>x</title>\n");
  const result = install(dir, root);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.equal(settingsOf(root).appUrl, undefined);
  assert.equal(
    settingsLine(result.stdout),
    `Settings: the dev script names no port and no server started from this folder answers, so design-canvas/settings.json has no app address yet. Start the app the way it is normally run, then add "appUrl": "http://localhost:<the dev server's port>".`,
  );
});

/* ------------------------------------------------------------------ the finder, with the machine's listing given */

test("the framework's default port is taken when a server answers there and nothing shows it is another folder's", async () => {
  const { runningApp } = await import("../../scripts/running-app.mjs");
  const dir = scratch();
  const root = nextProject(dir);
  const elsewhere = path.join(dir, "other-project");
  mkdirSync(elsewhere);
  const port = await serveFrom(elsewhere);
  const defaults = { port, framework: "Next" };
  /* No process listing on this machine: the default port is tried. */
  const found = await runningApp({ target: root, table: null, defaults });
  assert.deepEqual(found, { url: `http://localhost:${port}`, why: `the dev script names no port, and a server answers on Next's default port, ${port}` });
  /* The listing shows the server there works in another folder: never taken. */
  const theirs = await runningApp({ target: root, table: [{ pid: 7, port, cwd: elsewhere, command: "node server.js" }], defaults });
  assert.deepEqual(theirs, { url: null, why: `Next's default port, ${port}, is taken by a server from another folder` });
  /* Nothing answers there: no address. */
  const silent = await runningApp({ target: root, table: null, defaults: { port: 9, framework: "Next" } });
  assert.equal(silent.url, null);
});

test("the canvas's own server and a server that does not answer are never the app; of several, the framework's own", async () => {
  const { runningApp } = await import("../../scripts/running-app.mjs");
  const dir = scratch();
  const root = nextProject(dir);
  const skill = path.join(dir, "skill");
  const canvas = await serveFrom(root, { title: "canvas" });
  const app = await serveFrom(root);
  const stories = await serveFrom(root, { title: "stories" });
  const row = (port, command) => ({ pid: port, port, cwd: root, command });
  const canvasRow = row(canvas, `node ${path.join(skill, "tool", "serve.mjs")} --foreground --project ${root}`);
  assert.deepEqual(await runningApp({ target: root, table: [canvasRow, row(app, "next-server (v16.0.0)")], skill, defaults: null }), {
    url: `http://localhost:${app}`,
    why: `a server started from this folder is listening on port ${app}`,
  });
  assert.equal((await runningApp({ target: root, table: [canvasRow, row(9, "node x.js")], skill, defaults: null })).url, null, "a port that does not answer");
  const several = [row(app, "node /app/node_modules/.bin/next dev"), row(stories, "node /app/node_modules/.bin/storybook dev -p 6006")];
  assert.equal((await runningApp({ target: root, table: several, skill, defaults: null })).url, `http://localhost:${app}`, "the one the framework's tool runs");
  const unknown = [row(app, "node a.js"), row(stories, "node b.js")];
  const neither = await runningApp({ target: root, table: unknown, skill, defaults: null });
  assert.equal(neither.url, null);
  assert.match(neither.why, /^several servers started from this folder answer \(ports \d+, \d+\) and nothing tells which is the app$/);
});

test("the machine's listing is read from lsof's output, and from ss's on Linux", async () => {
  const { parseLsof, parseSs } = await import("../../scripts/running-app.mjs");
  assert.deepEqual(parseLsof("p3201\nf20\nn*:3201\nf21\nn[::1]:3201\np88\nf5\nn127.0.0.1:5173\n"), [
    { pid: 3201, port: 3201, name: "*:3201" },
    { pid: 3201, port: 3201, name: "[::1]:3201" },
    { pid: 88, port: 5173, name: "127.0.0.1:5173" },
  ]);
  assert.deepEqual(parseLsof("p3201\nfcwd\nn/Users/a/app\n"), [{ pid: 3201, name: "/Users/a/app" }]);
  assert.deepEqual(parseSs('LISTEN 0 511 *:3201 *:* users:(("next-server",pid=4242,fd=20))\nLISTEN 0 128 127.0.0.1:5432 0.0.0.0:*\n'), [{ pid: 4242, port: 3201 }]);
});
