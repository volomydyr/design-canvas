/**
 * Of the servers working in the project's folder, the finder takes the project's own app: never a tool run from a global or
 * cache folder, never an MCP server, never a port that answers without a web page.
 *
 *   node --test tool/tests/running-app-pick.test.mjs
 *
 *   - An MCP server from the npx cache and the project's `next dev`, both working in the project's folder: the dev server, also
 *     while it is still compiling its first page (connected, no reply yet).
 *   - Only MCP servers or global tools: no address, and the line says why.
 *   - A single dev server: taken as before.
 *   - A server answering JSON is never the app; a server Claude Code started through its shell is, one it started directly is not.
 *   - Each port is asked once, all at the same time, and a left-out port is never asked.
 *   - The process listing gives each server the commands of its parents.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

const { runningApp, listeners, programOf } = await import("../../scripts/running-app.mjs");

const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
const project = () => {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), "canvas-pick-app-")));
  made.push(dir);
  const root = path.join(dir, "app");
  mkdirSync(root);
  return { dir, root, skill: path.join(dir, "skill") };
};

const HOME = "/Users/someone";
const CLAUDE = "claude -p put the whole app on a canvas";
const mcpRow = (root, port = 9223) => ({
  pid: 78666,
  port,
  cwd: root,
  command: `node ${HOME}/.npm/_npx/b547afed9fcf6dcb/node_modules/.bin/figma-console-mcp`,
  chain: ["npm exec figma-console-mcp@latest", CLAUDE, "/bin/zsh -l"],
});
const nextRow = (root, port = 3056) => ({
  pid: 80987,
  port,
  cwd: root,
  command: `node ${root}/node_modules/.pnpm/next@16.0.0/node_modules/next/dist/server/lib/start-server.js`,
  chain: [`node ./node_modules/.bin/../next/dist/bin/next dev --turbo -p ${port}`, `node ./node_modules/.bin/../dotenv-cli/cli.js -- next dev --turbo -p ${port}`],
});

/** A probe answering from a port-to-reply map; every port asked is recorded. */
const probeOf = (byPort) => {
  const asked = [];
  const probe = async (url) => {
    const port = Number(new URL(url).port);
    asked.push(port);
    return byPort[port] ?? { answered: false, slow: false };
  };
  return { probe, asked };
};
const HTML = { answered: true, html: true };
const JSON_REPLY = { answered: true, html: false };
const SLOW = { answered: false, slow: true };

test("an MCP server from the npx cache and the project's next dev in the same folder: the dev server", async () => {
  const { root, skill } = project();
  const table = [mcpRow(root), nextRow(root)];

  /* Both answer: the MCP server is left out before anything is asked. */
  const both = probeOf({ 9223: { answered: true, html: null }, 3056: HTML });
  assert.deepEqual(await runningApp({ target: root, table, skill, probe: both.probe, defaults: { port: 3000, framework: "Next" } }), {
    url: "http://localhost:3056",
    why: "a server started from this folder is listening on port 3056",
  });
  assert.ok(!both.asked.includes(9223), "the MCP server's port is never asked");

  /* The dev server is still compiling its first page: connected, no reply yet. It is still the app. */
  const cold = probeOf({ 9223: JSON_REPLY, 3056: SLOW });
  assert.deepEqual(await runningApp({ target: root, table, skill, probe: cold.probe, defaults: null }), {
    url: "http://localhost:3056",
    why: "a server started from this folder is listening on port 3056 (it is still starting: no reply within 2 seconds yet)",
  });

  /* Next's lock names the dev server while it compiles: the lock's address. */
  mkdirSync(path.join(root, ".next", "dev"), { recursive: true });
  writeFileSync(path.join(root, ".next", "dev", "lock"), JSON.stringify({ pid: 80987, port: 3056, appUrl: "http://localhost:3056" }));
  const locked = await runningApp({ target: root, table, skill, probe: probeOf({ 3056: SLOW }).probe, defaults: null });
  assert.equal(locked.url, "http://localhost:3056");
  assert.match(locked.why, /^the dev server running from this folder names it in \.next\/dev\/lock \(it is still starting/);
  rmSync(path.join(root, ".next"), { recursive: true, force: true });
});

test("only MCP servers and global tools in the project's folder: no address, and why", async () => {
  const { root, skill } = project();
  const tools = [
    mcpRow(root),
    { pid: 9778, port: 7001, cwd: root, command: `node ${HOME}/.nvm/versions/node/v24.6.0/lib/node_modules/@hubspot/cli/mcp-server/server.js`, chain: [] },
    { pid: 501, port: 7002, cwd: root, command: `node ${HOME}/.cache/some-tool/bin/serve`, chain: [] },
    { pid: 502, port: 7003, cwd: root, command: `${HOME}/.local/share/claude/versions/2.1.0 --print`, chain: [] },
    { pid: 503, port: 7004, cwd: root, command: `node ${path.join(skill, "scripts", "helper.mjs")}`, chain: [] },
    { pid: 504, port: 7005, cwd: root, command: `node ${HOME}/Library/Caches/pnpm/dlx/abc/node_modules/.bin/serve`, chain: [] },
  ];
  const everything = Object.fromEntries(tools.map((row) => [row.port, HTML]));
  const { probe, asked } = probeOf(everything);
  const found = await runningApp({ target: root, table: tools, skill, probe, defaults: null });
  assert.equal(found.url, null);
  assert.equal(
    found.why,
    "no server started from this folder answers as the app (port 7001 runs a tool from outside this project; port 7002 runs a tool from outside this project; " +
      "port 7003 runs a tool from outside this project; port 7004 runs a tool from outside this project; port 7005 runs a tool from outside this project; " +
      "port 9223 runs a tool from outside this project)",
  );
  assert.deepEqual(asked, [], "no left-out port is asked");

  /* The MCP server alone, on the framework's default port: never taken through the default either. */
  const onDefault = await runningApp({ target: root, table: [mcpRow(root, 3000)], skill, probe: probeOf({ 3000: HTML }).probe, defaults: { port: 3000, framework: "Next" } });
  assert.equal(onDefault.url, null);
});

test("a single dev server is taken as before, with a yes-or-no probe too", async () => {
  const { root, skill } = project();
  const row = { pid: 4242, port: 3201, cwd: root, command: "next-server (v16.0.0)", chain: ["/bin/zsh -c npm run dev"] };
  const expected = { url: "http://localhost:3201", why: "a server started from this folder is listening on port 3201" };
  assert.deepEqual(await runningApp({ target: root, table: [row], skill, probe: probeOf({ 3201: HTML }).probe, defaults: null }), expected);
  assert.deepEqual(await runningApp({ target: root, table: [row], skill, probe: async () => true, defaults: null }), expected);
  /* A server that declares no type (a bare node server) still counts as answering. */
  const plain = { pid: 4243, port: 3202, cwd: root, command: `node -e require("http")`, chain: [] };
  assert.equal((await runningApp({ target: root, table: [plain], skill, probe: probeOf({ 3202: { answered: true, html: null } }).probe, defaults: null })).url, "http://localhost:3202");
  /* An unknown process still starting is never taken: only a dev server or the project's own program is waited for. */
  assert.equal((await runningApp({ target: root, table: [plain], skill, probe: probeOf({ 3202: SLOW }).probe, defaults: null })).url, null);
});

test("a server answering without a web page is never the app; the web page next to it is", async () => {
  const { root, skill } = project();
  const api = { pid: 10, port: 4000, cwd: root, command: "node server/api.js", chain: [] };
  const vite = { pid: 11, port: 5173, cwd: root, command: `node ${root}/node_modules/.bin/vite`, chain: [] };
  const alone = await runningApp({ target: root, table: [api], skill, probe: probeOf({ 4000: JSON_REPLY }).probe, defaults: null });
  assert.deepEqual(alone, { url: null, why: "no server started from this folder answers as the app (port 4000 answers without a web page)" });
  const both = await runningApp({ target: root, table: [api, vite], skill, probe: probeOf({ 4000: JSON_REPLY, 5173: HTML }).probe, defaults: null });
  assert.equal(both.url, "http://localhost:5173");
  /* A redirect to the sign-in page counts as a web page (the probe reports it as html). */
  const own = { pid: 12, port: 8000, cwd: root, command: "python manage.py runserver 8000", chain: [] };
  assert.equal((await runningApp({ target: root, table: [api, own], skill, probe: probeOf({ 4000: JSON_REPLY, 8000: HTML }).probe, defaults: null })).url, "http://localhost:8000");
});

test("a server Claude Code started through its shell can be the app; one it started directly is an MCP server", async () => {
  const { root, skill } = project();
  const command = `node ${root}/tools/bridge.js`;
  const direct = { pid: 20, port: 4100, cwd: root, command, chain: ["claude --resume abc"] };
  const viaShell = { pid: 21, port: 4100, cwd: root, command, chain: ["/bin/zsh -c source ~/.claude/shell-snapshots/s.sh && node tools/bridge.js", "claude --resume abc"] };
  const probe = probeOf({ 4100: HTML }).probe;
  assert.equal((await runningApp({ target: root, table: [direct], skill, probe, defaults: null })).url, null);
  assert.equal((await runningApp({ target: root, table: [viaShell], skill, probe, defaults: null })).url, "http://localhost:4100");
  /* A project whose own folder is named for MCP is not an MCP server for it. */
  const { dir } = project();
  const named = path.join(dir, "mcp-dashboard");
  mkdirSync(named);
  const dev = { pid: 22, port: 3000, cwd: named, command: `node ${named}/node_modules/.bin/next dev`, chain: ["/bin/zsh -c npm run dev"] };
  assert.equal((await runningApp({ target: named, table: [dev], skill, probe: probeOf({ 3000: HTML }).probe, defaults: null })).url, "http://localhost:3000");
});

test("each port is asked once, all at the same time", async () => {
  const { root, skill } = project();
  const table = [nextRow(root, 3056), { pid: 30, port: 6006, cwd: root, command: `node ${root}/node_modules/.bin/storybook dev -p 6006`, chain: [] }, mcpRow(root)];
  const started = [];
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const probe = async (url) => {
    started.push(Number(new URL(url).port));
    await gate;
    return HTML;
  };
  const pending = runningApp({ target: root, table, skill, probe, defaults: { port: 3000, framework: "Next" } });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual([...started].sort((a, b) => a - b), [3000, 3056, 6006], "every remaining port asked before any reply");
  release();
  const found = await pending;
  assert.equal(found.url, "http://localhost:3056", "the dev server before the project's other program");
  assert.equal(started.length, 3);
});

test("the process listing gives each server its working folder, command and parents", () => {
  const outputs = {
    "lsof -nP -iTCP -sTCP:LISTEN -Fpn": "p78666\nf20\nn127.0.0.1:9223\np80987\nf21\nn*:3056\n",
    "lsof -a -d cwd -p 78666,80987 -Fpn": "p78666\nfcwd\nn/work/app\np80987\nfcwd\nn/work/app\n",
    "ps -A -ww -o pid=,ppid=,command=":
      "    1     0 /sbin/launchd\n78437     1 /bin/zsh -l\n78439 78437 claude -p go\n78472 78439 npm exec figma-console-mcp@latest\n" +
      `78666 78472 node ${HOME}/.npm/_npx/b5/node_modules/.bin/figma-console-mcp\n80987     1 next-server (v16.0.0)\n`,
  };
  const run = (command, args) => {
    const key = [command, ...args].join(" ");
    if (key in outputs) return outputs[key];
    throw new Error(`not expected: ${key}`);
  };
  assert.deepEqual(listeners({ run }), [
    { pid: 78666, port: 9223, cwd: "/work/app", command: `node ${HOME}/.npm/_npx/b5/node_modules/.bin/figma-console-mcp`, chain: ["npm exec figma-console-mcp@latest", "claude -p go", "/bin/zsh -l"] },
    { pid: 80987, port: 3056, cwd: "/work/app", command: "next-server (v16.0.0)", chain: [] },
  ]);
});

test("the program a command runs: the script after an interpreter, else the executable", () => {
  assert.equal(programOf("node /a/node_modules/.bin/next dev", "/w"), "/a/node_modules/.bin/next");
  assert.equal(programOf("python3 manage.py runserver", "/w"), "/w/manage.py");
  assert.equal(programOf("node --max-old-space-size=8192 -r dotenv/config server.js", "/w"), "/w/server.js");
  assert.equal(programOf(`node -e require("http")`, "/w"), null);
  assert.equal(programOf("npm exec next start", "/w"), null);
  assert.equal(programOf("/w/.venv/bin/uvicorn app:app", "/w"), "/w/.venv/bin/uvicorn");
});
