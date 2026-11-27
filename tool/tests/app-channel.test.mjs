/**
 * The app channel (tool/server/app-channel.mjs): one app on a phone connects to the canvas server over a WebSocket, a tool posts
 * one command to the server and gets the app's one reply. Proved on a real listening canvas server, with Node's own WebSocket
 * client playing the app. Also the port file serve.mjs writes for a React Native app, so the app knows where to connect.
 *
 *   node --test tool/tests/app-channel.test.mjs
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const TOOL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SERVER = path.join(TOOL, "server");
const scratch = mkdtempSync(path.join(tmpdir(), "canvas-app-channel-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

const CHANNEL = "/api/design-canvas/app-channel";

/** A project with one small canvas; `pkg` is its package.json (none when null). */
function project(name, { pkg = null, settings = {} } = {}) {
  const root = path.join(scratch, name);
  mkdirSync(path.join(root, "design-canvas", "project"), { recursive: true });
  writeFileSync(
    path.join(root, "design-canvas", "project", "flows.ts"),
    'export const CANVASES = { main: { title: "T", note: "n", viewport: { w: 402, h: 874 }, flows: [{ id: "a", title: "A", screens: [{ id: "home", label: "Home", route: "/" }], edges: [] }] } };\n',
  );
  writeFileSync(path.join(root, "design-canvas", "settings.json"), JSON.stringify(settings));
  if (pkg) writeFileSync(path.join(root, "package.json"), JSON.stringify(pkg));
  return realpathSync(root);
}

/** A canvas server listening on a free port, with the channel's socket upgrade. */
async function serving(root) {
  const { canvasApp, listenAnyPort } = await import(pathToFileURL(path.join(SERVER, "app.mjs")).href);
  const app = await canvasApp({ projectRoot: root });
  const { port, close } = await listenAnyPort(app.handle, app.upgrade);
  return {
    port,
    app,
    post: (body, headers = {}) =>
      fetch(`http://localhost:${port}${CHANNEL}`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) }),
    status: async () => (await fetch(`http://localhost:${port}${CHANNEL}`)).json(),
    stop: async () => {
      app.stop();
      await close();
    },
  };
}

/** The app: a WebSocket client that says hello and answers each command with `reply(command)`. Resolves once open. */
function appClient(port, { reply = (message) => ({ id: message.id, reply: { got: message.command, params: message.params } }), hello = { app: "fixture" } } = {}) {
  const socket = new WebSocket(`ws://localhost:${port}${CHANNEL}`);
  const seen = [];
  socket.addEventListener("message", (event) => {
    const message = JSON.parse(String(event.data));
    seen.push(message);
    const answer = reply(message, socket);
    if (answer !== undefined) socket.send(JSON.stringify(answer));
  });
  return new Promise((done, fail) => {
    socket.addEventListener("open", () => {
      if (hello) socket.send(JSON.stringify({ type: "hello", ...hello }));
      done({ socket, seen });
    });
    socket.addEventListener("error", () => fail(new Error("the app could not connect")));
  });
}

const until = async (check, ms = 3000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await check()) return true;
    await new Promise((done) => setTimeout(done, 20));
  }
  return false;
};

/** A raw upgrade request, for the refusals a WebSocket client cannot be made to send. Resolves to the status, or "closed". */
function rawUpgrade(port, headers) {
  return new Promise((done) => {
    const request = http.request({ port, host: "127.0.0.1", path: CHANNEL, headers: { connection: "Upgrade", upgrade: "websocket", "sec-websocket-version": "13", "sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==", ...headers } });
    request.on("upgrade", (response, socket) => {
      socket.destroy();
      done(response.statusCode);
    });
    request.on("response", (response) => done(response.statusCode));
    request.on("error", () => done("closed"));
    request.end();
  });
}

test("a tool's command reaches the app and the app's reply comes back as the answer", async () => {
  const server = await serving(project("round-trip"));
  try {
    assert.deepEqual(await server.status(), { connected: false, hello: null });
    const { socket, seen } = await appClient(server.port);
    assert.ok(await until(async () => (await server.status()).connected), "the app shows as connected");
    assert.deepEqual((await server.status()).hello, { type: "hello", app: "fixture" }, "its hello is kept for the tools");
    const answer = await server.post({ command: "open", params: { address: "/?canvas=empty", press: "7" } });
    assert.equal(answer.status, 200);
    assert.deepEqual(await answer.json(), { ok: true, reply: { got: "open", params: { address: "/?canvas=empty", press: "7" } } });
    assert.equal(seen.length, 1);
    assert.equal(typeof seen[0].id, "number", "each command carries an id the reply names");
    /* Messages longer than one short frame (126 to 65535 bytes) and than a 16-bit length (over 65535) travel whole. */
    for (const size of [200, 70_000]) {
      const big = "x".repeat(size);
      const reply = await (await server.post({ command: "echo", params: { big } })).json();
      assert.equal(reply.ok, true);
      assert.equal(reply.reply.params.big.length, size);
    }
    socket.close();
    assert.ok(await until(async () => !(await server.status()).connected), "a closed app shows as gone");
  } finally {
    await server.stop();
  }
});

test("with no app connected, or an app that does not answer, the tool is told why", async () => {
  const server = await serving(project("no-app"));
  try {
    const none = await server.post({ command: "hello" });
    assert.equal(none.status, 503);
    const said = await none.json();
    assert.equal(said.ok, false);
    assert.match(said.why, /no app is connected/);

    const silent = await appClient(server.port, { reply: () => undefined });
    await until(async () => (await server.status()).connected);
    const late = await server.post({ command: "tree", timeoutMs: 150 });
    assert.equal(late.status, 504);
    assert.match((await late.json()).why, /did not answer "tree" within 150 ms/);

    /* An app that answers with an error: the tool reads it as a refusal in the app's own words. */
    silent.socket.close();
    await until(async () => !(await server.status()).connected);
    await appClient(server.port, { reply: (message) => ({ id: message.id, error: "no screen at /nowhere" }) });
    await until(async () => (await server.status()).connected);
    const refused = await server.post({ command: "open", params: { address: "/nowhere" } });
    assert.equal(refused.status, 502);
    assert.deepEqual(await refused.json(), { ok: false, why: "no screen at /nowhere" });

    /* A body that names no command is refused before anything is sent. */
    const bad = await server.post({ params: {} });
    assert.equal(bad.status, 400);
  } finally {
    await server.stop();
  }
});

test("an app that leaves while a command waits fails that command at once", async () => {
  const server = await serving(project("app-leaves"));
  try {
    await appClient(server.port, {
      reply: (message, socket) => {
        setTimeout(() => socket.close(), 20);
        return undefined;
      },
    });
    await until(async () => (await server.status()).connected);
    const started = Date.now();
    const answer = await server.post({ command: "open", timeoutMs: 10_000 });
    assert.ok(Date.now() - started < 5_000, "not left to time out");
    assert.equal(answer.status, 502);
    assert.match((await answer.json()).why, /the app left before it answered "open"/);
  } finally {
    await server.stop();
  }
});

test("a reloaded app takes the place of the one before it: one app at a time", async () => {
  const server = await serving(project("reconnect"));
  try {
    const first = await appClient(server.port, { hello: { app: "first" } });
    await until(async () => (await server.status()).hello?.app === "first");
    let firstClosed = false;
    first.socket.addEventListener("close", () => {
      firstClosed = true;
    });
    const second = await appClient(server.port, { hello: { app: "second" } });
    assert.ok(await until(async () => (await server.status()).hello?.app === "second"));
    assert.ok(await until(() => firstClosed), "the earlier connection is closed");
    const answer = await (await server.post({ command: "ping" })).json();
    assert.equal(answer.ok, true);
    assert.equal(first.seen.length, 0, "the command went to the app now connected");
    assert.equal(second.seen.length, 1);
  } finally {
    await server.stop();
  }
});

test("only this machine's apps connect, and only a tool or the canvas's own page posts", async () => {
  const server = await serving(project("guards"));
  try {
    assert.equal(await rawUpgrade(server.port, { host: "evil.example" }), "closed", "a rebound host name is refused");
    assert.equal(await rawUpgrade(server.port, { host: `localhost:${server.port}`, origin: "http://evil.example" }), "closed", "another site's page is refused");
    assert.equal(await rawUpgrade(server.port, { host: `localhost:${server.port}`, origin: `http://localhost:${server.port}` }), 101, "the app's own origin (React Native sends the server's) connects");
    assert.ok(await until(async () => (await server.status()).connected === false), "a socket that left at once is gone again");
    const crossSite = await server.post({ command: "open" }, { origin: "http://evil.example" });
    assert.equal(crossSite.status, 403, "a page on another site cannot send the app commands");
    /* Any other socket on the canvas's own addresses is still refused: the channel is one address. */
    const other = await new Promise((done) => {
      const socket = new WebSocket(`ws://localhost:${server.port}/api/design-canvas/comments`);
      socket.addEventListener("open", () => done("open"));
      socket.addEventListener("error", () => done("refused"));
    });
    assert.equal(other, "refused");
  } finally {
    await server.stop();
  }
});

/** A raw WebSocket line to the channel, for frames a WebSocket client never sends: `{ send(bytes), frames(), closed() }`. */
async function rawSocket(port) {
  const socket = (await import("node:net")).connect(port, "127.0.0.1");
  let bytes = Buffer.alloc(0);
  let closed = false;
  socket.on("data", (chunk) => (bytes = Buffer.concat([bytes, chunk])));
  socket.on("close", () => (closed = true));
  await new Promise((done) => socket.once("connect", done));
  socket.write(`GET ${CHANNEL} HTTP/1.1\r\nHost: localhost:${port}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n`);
  await until(() => bytes.includes("\r\n\r\n"));
  bytes = bytes.subarray(bytes.indexOf("\r\n\r\n") + 4);
  /** One frame from the app: masked unless `masked` is false. */
  const frameOf = (opcode, text, { fin = true, masked = true } = {}) => {
    const payload = Buffer.from(text);
    const mask = Buffer.from([1, 2, 3, 4]);
    const head = Buffer.from([(fin ? 0x80 : 0) | opcode, (masked ? 0x80 : 0) | payload.length]);
    return masked ? Buffer.concat([head, mask, payload.map((byte, at) => byte ^ mask[at & 3])]) : Buffer.concat([head, payload]);
  };
  return { send: (opcode, text, options) => socket.write(frameOf(opcode, text, options)), bytes: () => bytes, closed: () => closed, end: () => socket.destroy() };
}

test("a message in fragments is read whole, a ping is answered, and a frame the app did not mask closes the line", async () => {
  const server = await serving(project("frames"));
  try {
    const raw = await rawSocket(server.port);
    raw.send(0x1, '{"type":"hel', { fin: false });
    raw.send(0x0, 'lo","app":"in parts"}');
    assert.ok(await until(async () => (await server.status()).hello?.app === "in parts"), "the hello arrived in two fragments");
    raw.send(0x9, "beat");
    assert.ok(await until(() => raw.bytes().includes(Buffer.from([0x8a, 4, ...Buffer.from("beat")]))), "the ping is answered with a pong carrying its words");
    raw.send(0x1, '{"type":"hello"}', { masked: false });
    assert.ok(await until(() => raw.closed()), "an unmasked frame ends the connection");
    assert.equal((await server.status()).connected, false);
    raw.end();
  } finally {
    await server.stop();
  }
});

test("the port file is written for a React Native app only, and rewritten only when the port changes", async () => {
  const { writeServerPort } = await import(pathToFileURL(path.join(SERVER, "app-channel.mjs")).href);
  const rn = project("port-rn", { pkg: { dependencies: { expo: "56.0.0", "react-native": "0.85.0" } } });
  const file = path.join(rn, "design-canvas", "generated", "canvas-server.ts");
  assert.equal(writeServerPort(rn, 4123, { platform: "react-native" }), file);
  const text = readFileSync(file, "utf8");
  assert.match(text, /export const CANVAS_SERVER_PORT = 4123;/);
  assert.match(text, /export const APP_CHANNEL_PATH = "\/api\/design-canvas\/app-channel";/);
  const stamp = statSync(file).mtimeMs;
  await new Promise((done) => setTimeout(done, 20));
  writeServerPort(rn, 4123, { platform: "react-native" });
  assert.equal(statSync(file).mtimeMs, stamp, "the same port leaves the file alone, so the bundler does not reload");
  writeServerPort(rn, 4124, { platform: "react-native" });
  assert.match(readFileSync(file, "utf8"), /= 4124;/);

  const web = project("port-web", { pkg: { dependencies: { next: "15.0.0", react: "19.0.0" } } });
  for (const platform of ["web", "ios", "android", "flutter", null])
    assert.equal(writeServerPort(web, 4125, { platform }), null, `nothing for ${platform}`);
  assert.equal(existsSync(path.join(web, "design-canvas", "generated")), false, "no new file appears in a web project");
});

test("serve.mjs writes the port file when a React Native project's server starts, and nothing for a web project", { timeout: 60_000 }, async () => {
  const start = async (root) => {
    const port = await new Promise((done) => {
      const probe = http.createServer().listen(0, "127.0.0.1", () => {
        const { port: free } = probe.address();
        probe.close(() => done(free));
      });
    });
    const child = spawn(process.execPath, [path.join(TOOL, "serve.mjs"), "--foreground", "--project", root, "--port", String(port)], {
      cwd: root,
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, CANVAS_PORTS_FILE: path.join(scratch, "ports.json") },
    });
    let out = "";
    child.stdout.on("data", (chunk) => (out += chunk));
    child.stderr.on("data", (chunk) => (out += chunk));
    const up = await until(() => out.includes(`http://localhost:${port}/design-canvas`), 30_000);
    const stop = () =>
      new Promise((done) => {
        if (child.exitCode !== null) return done();
        child.on("exit", done);
        child.kill("SIGTERM");
      });
    return { port, up, out: () => out, stop };
  };
  const rn = project("serve-rn", { pkg: { dependencies: { expo: "56.0.0", "react-native": "0.85.0", "expo-router": "6.0.0" } } });
  const one = await start(rn);
  try {
    assert.ok(one.up, `the server started: ${one.out()}`);
    const file = path.join(rn, "design-canvas", "generated", "canvas-server.ts");
    assert.ok(existsSync(file));
    assert.match(readFileSync(file, "utf8"), new RegExp(`CANVAS_SERVER_PORT = ${one.port};`));
  } finally {
    await one.stop();
  }
  const web = project("serve-web", { pkg: { dependencies: { next: "15.0.0", react: "19.0.0" } }, settings: { appUrl: "http://localhost:3999" } });
  const two = await start(web);
  try {
    assert.ok(two.up, `the server started: ${two.out()}`);
    assert.equal(existsSync(path.join(web, "design-canvas", "generated")), false);
  } finally {
    await two.stop();
  }
});
