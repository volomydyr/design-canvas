/**
 * design-canvas: the app channel, a line between the canvas server and the canvas's part inside an app on a phone or tablet.
 *
 *   ws  /api/design-canvas/app-channel     the app connects here (a WebSocket) and says hello
 *   POST /api/design-canvas/app-channel    a tool sends one command: `{ command, params?, timeoutMs?, device? }`
 *                                          -> 200 `{ ok: true, reply }`, or `{ ok: false, why }` with 400 (no command), 502 (the
 *                                             app refused it or left), 503 (no app connected), 504 (no answer in time)
 *   GET  /api/design-canvas/app-channel    `{ connected, hello }`: whether an app is connected, and the hello it sent
 *   GET  ...?wait=<ms>&after=<n>           the same, with `generation`, once an app that connected after hello number `n` says
 *                                          hello, or once `ms` (at most 60 s) have passed: how a tool that started or reloaded
 *                                          the app waits for it
 *   ...&device=<id>                        on any of them: the app on that device (the `device` its hello names)
 *
 * Generic on purpose: the server relays, the app and the tool agree on what the commands mean. One app per device: an app that
 * connects again from the same device (a reload) takes the place of the one before it, and the commands still waiting on the
 * old one fail at once. An app on another device (the same app open on a second simulator) never closes this device's line, so
 * the two never take the line from each other in turn. A tool that names a device talks to the app on it; one that names none
 * talks to the app that said hello last, as before. An app whose hello names no device counts as one device of its own kind,
 * and is the one a tool naming a device reaches when no app names that device.
 *
 * Given a `token` (a React Native project's: the run's token in the port file the app's bundle imports, `readChannelToken`), a
 * client is the app only once its hello carries that token: until then it receives no command and takes no one's place, and a
 * hello without it closes the line. So another process on this machine, or a host on the internet that a tunnelled app dialled,
 * never becomes the app the tools drive. Without a token (no port file), every client is the app, as before.
 *
 * Messages are JSON text. The server sends the app `{ id, command, params }`; the app answers `{ id, reply }` or `{ id, error }`,
 * and may send `{ type: "hello", ... }` whenever it starts. Only the WebSocket framing a browser or a phone's WebSocket uses is
 * spoken (RFC 6455: masked frames from the app, text and binary, fragments, ping, close); no extensions.
 *
 * `writeServerPort` writes `design-canvas/generated/canvas-server.ts` for a React Native app, so its in-app part knows the
 * canvas server's port; serve.mjs calls it once the server listens. Tools outside the server reach the channel over HTTP:
 * `canvasServerUrl(root)` finds the project's running server (its record, else the port file) and `channelClient({ url })` sends
 * commands and waits for a hello through it.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

export const APP_CHANNEL_PATH = "/api/design-canvas/app-channel";

/** How long a command waits for the app's reply unless the tool says otherwise, and the longest it may ask for. */
const REPLY_MS = 30_000;
const MAX_REPLY_MS = 10 * 60_000;
/** The longest one wait for a hello may take in one request; a tool that waits longer asks again. */
const MAX_WAIT_MS = 60_000;
/** The largest message the app may send (a tree or a drawn-parts answer is far smaller). */
const MAX_MESSAGE = 32 * 1024 * 1024;
const ACCEPT_KEY = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

const OP = { continuation: 0x0, text: 0x1, binary: 0x2, close: 0x8, ping: 0x9, pong: 0xa };

/** One unmasked frame from the server: FIN set, the opcode, the length in the shortest form, the payload. */
function frame(opcode, payload = Buffer.alloc(0)) {
  const body = Buffer.isBuffer(payload) ? payload : Buffer.from(payload);
  const length = body.length;
  const head = length < 126 ? Buffer.alloc(2) : length < 65_536 ? Buffer.alloc(4) : Buffer.alloc(10);
  head[0] = 0x80 | opcode;
  if (length < 126) head[1] = length;
  else if (length < 65_536) {
    head[1] = 126;
    head.writeUInt16BE(length, 2);
  } else {
    head[1] = 127;
    head.writeBigUInt64BE(BigInt(length), 2);
  }
  return Buffer.concat([head, body]);
}

/**
 * Reads frames from the bytes as they arrive and calls `onMessage(text)` for each whole message, `onControl(opcode, payload)` for
 * ping and close. A frame the app did not mask, or a message over the limit, ends the connection (`onBad(why)`).
 */
function frameReader({ onMessage, onControl, onBad }) {
  let buffered = Buffer.alloc(0);
  let parts = [];
  let partsSize = 0;
  return (chunk) => {
    buffered = buffered.length === 0 ? chunk : Buffer.concat([buffered, chunk]);
    for (;;) {
      if (buffered.length < 2) return;
      const fin = (buffered[0] & 0x80) !== 0;
      const opcode = buffered[0] & 0x0f;
      const masked = (buffered[1] & 0x80) !== 0;
      let length = buffered[1] & 0x7f;
      let at = 2;
      if (length === 126) {
        if (buffered.length < 4) return;
        length = buffered.readUInt16BE(2);
        at = 4;
      } else if (length === 127) {
        if (buffered.length < 10) return;
        const big = buffered.readBigUInt64BE(2);
        if (big > BigInt(MAX_MESSAGE)) return onBad("a message over the size limit");
        length = Number(big);
        at = 10;
      }
      if (!masked) return onBad("an unmasked frame");
      if (length > MAX_MESSAGE) return onBad("a message over the size limit");
      if (buffered.length < at + 4 + length) return;
      const mask = buffered.subarray(at, at + 4);
      const payload = Buffer.from(buffered.subarray(at + 4, at + 4 + length));
      for (let index = 0; index < payload.length; index += 1) payload[index] ^= mask[index & 3];
      buffered = buffered.subarray(at + 4 + length);
      if (opcode >= 0x8) {
        onControl(opcode, payload);
        continue;
      }
      parts.push(payload);
      partsSize += payload.length;
      if (partsSize > MAX_MESSAGE) return onBad("a message over the size limit");
      if (!fin) continue;
      const whole = Buffer.concat(parts);
      parts = [];
      partsSize = 0;
      onMessage(whole.toString("utf8"));
    }
  };
}

const json = (status, body) => Response.json(body, { status, headers: { "cache-control": "no-store" } });

/**
 * The channel: `accept(req, socket, head)` takes an app's WebSocket upgrade (the caller has checked who asks), `answer(request)`
 * serves the HTTP side, `send(command, params, { timeoutMs })` is the same relay for code inside the server, `status()` and
 * `close()`. `log(line)` hears one line per app that connects or leaves. `token` is the token an app's hello must carry: a
 * string, or a function asked at each hello (the port file is written after the server starts), null for none.
 */
export function createAppChannel({ log = () => {}, token = null } = {}) {
  const required = () => {
    const now = typeof token === "function" ? token() : token;
    return typeof now === "string" && now.length > 0 ? now : null;
  };
  const carries = (given, wanted) => {
    if (typeof given !== "string") return false;
    const one = Buffer.from(given);
    const other = Buffer.from(wanted);
    return one.length === other.length && timingSafeEqual(one, other);
  };
  /* Every app connected now, the latest last: `{ socket, hello, generation, pending, device }`, `device` the upper-case id its
     hello names, or null. `app` is the latest, the one a tool that names no device talks to. */
  let apps = [];
  let app = null;
  const deviceOf = (hello) => (typeof hello?.device === "string" && hello.device.trim() ? hello.device.trim().toUpperCase() : null);
  /** The app a tool reaches: the one on `device`, else (no app names it) the latest that names no device; with no device, `app`. */
  const appFor = (device) => {
    const wanted = typeof device === "string" && device.trim() ? device.trim().toUpperCase() : null;
    if (!wanted) return app;
    return apps.findLast((one) => one.device === wanted) ?? apps.findLast((one) => one.device === null && one.hello) ?? null;
  };
  let nextId = 1;
  /* Every hello heard, counted: a tool that started or reloaded the app waits for one numbered after the last it saw. */
  let hellos = 0;
  const helloWaiters = new Set();
  /* Each waiter is woken with `force` true when the channel closes, so no wait outlives the server. */
  const heard = (force = false) => {
    for (const wake of [...helloWaiters]) wake(force);
  };

  /* The commands still waiting on a connection fail with `why`, and it is no longer the app's line. Its socket is the caller's. */
  const drop = (one, why) => {
    if (!one) return;
    for (const [, waiting] of one.pending) waiting.fail(why);
    one.pending.clear();
    apps = apps.filter((other) => other !== one);
    if (app === one) app = apps.at(-1) ?? null;
  };

  function accept(req, socket, head) {
    const key = String(req.headers["sec-websocket-key"] ?? "");
    const upgrade = String(req.headers.upgrade ?? "").toLowerCase();
    if (upgrade !== "websocket" || !/^[A-Za-z0-9+/]{22}==$/.test(key) || String(req.headers["sec-websocket-version"] ?? "") !== "13") {
      socket.end("HTTP/1.1 400 Bad Request\r\nconnection: close\r\n\r\n");
      return;
    }
    const accepted = createHash("sha1").update(key + ACCEPT_KEY).digest("base64");
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accepted}\r\n\r\n`);
    socket.setNoDelay(true);
    const one = { socket, hello: null, generation: 0, pending: new Map(), closing: false, device: null };
    /* One app per device: a reload connects again from the same device, and that device's earlier line is closed. With a
       token, only once the new one proved it. An app on another device keeps its line. */
    const become = () => {
      for (const before of apps.filter((other) => other !== one && other.device === one.device)) {
        before.closing = true;
        before.socket.end(frame(OP.close, Buffer.from([0x03, 0xe8])));
        drop(before, "the app connected again before it answered");
      }
      const known = apps.includes(one);
      apps = [...apps.filter((other) => other !== one), one];
      app = one;
      if (!known) log("an app connected on the app channel");
    };
    if (!required()) become();
    const read = frameReader({
      onMessage: (text) => {
        let message;
        try {
          message = JSON.parse(text);
        } catch {
          return;
        }
        if (!message || typeof message !== "object") return;
        if (message.type === "hello") {
          const wanted = required();
          if (wanted && !carries(message.token, wanted)) {
            one.closing = true;
            log("the app channel closed a connection: a hello without the run's token");
            socket.end(frame(OP.close, Buffer.from([0x03, 0xf0])));
            drop(one, "the connection was not the app's");
            return;
          }
          const { token: _token, ...said } = message;
          one.device = deviceOf(said);
          become();
          one.hello = said;
          hellos += 1;
          one.generation = hellos;
          heard();
          return;
        }
        if (!apps.includes(one)) return;
        const waiting = one.pending.get(message.id);
        if (!waiting) return;
        one.pending.delete(message.id);
        if (message.error !== undefined && message.error !== null) waiting.refuse(String(message.error));
        else waiting.done(message.reply ?? null);
      },
      onControl: (opcode, payload) => {
        if (opcode === OP.ping) socket.write(frame(OP.pong, payload));
        else if (opcode === OP.close) {
          one.closing = true;
          socket.end(frame(OP.close, payload.subarray(0, 2)));
          drop(one, "the app left before it answered");
        }
      },
      onBad: (why) => {
        one.closing = true;
        log(`the app channel closed a connection: ${why}`);
        socket.end(frame(OP.close, Buffer.from([0x03, 0xea])));
        drop(one, `the app sent ${why}`);
      },
    });
    /* Nothing more is read from a connection once it is closing. */
    socket.on("data", (chunk) => {
      if (!one.closing) read(chunk);
    });
    /* The app's side closed without a close frame: the server's side closes too (the HTTP server leaves sockets half open). */
    socket.on("end", () => {
      if (apps.includes(one)) log("the app left the app channel");
      drop(one, "the app left before it answered");
      socket.end();
    });
    socket.on("close", () => {
      if (apps.includes(one)) log("the app left the app channel");
      drop(one, "the app left before it answered");
    });
    socket.on("error", () => {
      drop(one, "the app's connection failed before it answered");
      socket.destroy();
    });
    if (head && head.length > 0) read(Buffer.from(head));
  }

  /**
   * One command to the app and its one reply: `{ ok: true, reply }` or `{ ok: false, why, code }`, `code` one of "none", "timeout",
   * "refused", "left".
   */
  function send(command, params = {}, { timeoutMs = REPLY_MS, device = null } = {}) {
    const one = appFor(device);
    if (!one)
      return Promise.resolve({
        ok: false,
        code: "none",
        why: device ? `no app on ${device} is connected to the canvas server: start the app there with the canvas's part in it` : "no app is connected to the canvas server: start the app with the canvas's part in it",
      });
    const id = nextId++;
    const ms = Math.min(Math.max(1, Math.round(timeoutMs)), MAX_REPLY_MS);
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        one.pending.delete(id);
        resolve({ ok: false, code: "timeout", why: `the app did not answer "${command}" within ${ms} ms` });
      }, ms);
      const settle = (answer) => {
        clearTimeout(timer);
        resolve(answer);
      };
      one.pending.set(id, {
        done: (reply) => settle({ ok: true, reply }),
        refuse: (why) => settle({ ok: false, code: "refused", why }),
        fail: (why) => settle({ ok: false, code: "left", why: `${why} "${command}"` }),
      });
      one.socket.write(frame(OP.text, JSON.stringify({ id, command, params })));
    });
  }

  /** `{ connected, hello }` of the app a tool naming `device` reaches (`appFor`). */
  const status = (device = null) => {
    const one = appFor(device);
    return { connected: one !== null, hello: one?.hello ?? null };
  };

  /** The status with the number of the app's hello: the app's own once it said hello, else the last one heard. */
  const numbered = (device = null) => {
    const one = appFor(device);
    return { ...status(device), generation: one?.hello ? one.generation : hellos };
  };

  /**
   * `{ connected, hello, generation }` as soon as the hello of the app `device` reaches (`appFor`) is numbered after `after`, else
   * once `timeoutMs` have passed (at most MAX_WAIT_MS), with whatever is there then. `timeoutMs` 0 answers at once.
   */
  function waitForHello({ after = 0, timeoutMs = 0, device = null } = {}) {
    const ready = () => {
      const one = appFor(device);
      return Boolean(one?.hello) && one.generation > after;
    };
    const ms = Math.min(Math.max(0, Math.round(Number(timeoutMs) || 0)), MAX_WAIT_MS);
    if (ready() || ms === 0) return Promise.resolve(numbered(device));
    return new Promise((resolve) => {
      const finish = () => {
        clearTimeout(timer);
        helloWaiters.delete(wake);
        resolve(numbered(device));
      };
      const wake = (force) => {
        if (force || ready()) finish();
      };
      const timer = setTimeout(finish, ms);
      helloWaiters.add(wake);
    });
  }

  /** The HTTP side. The caller has already refused other hosts and, for a POST, other sites. */
  async function answer(request) {
    if (request.method === "GET") {
      const query = new URL(request.url).searchParams;
      const device = query.get("device") || null;
      if (!query.has("wait")) return json(200, status(device));
      const after = Number(query.get("after") ?? 0);
      return json(200, await waitForHello({ after: Number.isFinite(after) ? after : 0, timeoutMs: Number(query.get("wait")), device }));
    }
    if (request.method !== "POST") return new Response("Method not allowed", { status: 405, headers: { allow: "GET, POST" } });
    let body;
    try {
      body = await request.json();
    } catch {
      return json(400, { ok: false, why: "the body is not JSON: send { command, params?, timeoutMs? }" });
    }
    if (!body || typeof body.command !== "string" || !/^[A-Za-z][\w.-]{0,63}$/.test(body.command))
      return json(400, { ok: false, why: "name the command: { command, params?, timeoutMs? }" });
    const timeoutMs = Number.isFinite(body.timeoutMs) && body.timeoutMs > 0 ? body.timeoutMs : REPLY_MS;
    const device = typeof body.device === "string" && /^[\w-]{1,64}$/.test(body.device) ? body.device : null;
    const result = await send(body.command, body.params ?? {}, { timeoutMs, device });
    if (result.ok) return json(200, { ok: true, reply: result.reply });
    return json({ none: 503, timeout: 504 }[result.code] ?? 502, { ok: false, why: result.why });
  }

  const close = () => {
    heard(true);
    for (const one of [...apps]) {
      drop(one, "the canvas server stopped before the app answered");
      one.socket.end(frame(OP.close, Buffer.from([0x03, 0xe9])));
    }
  };

  return { accept, answer, send, status, waitForHello, close };
}

/** Where the port file is, in a project. */
const portFile = (root) => path.join(root, "design-canvas", "generated", "canvas-server.ts");

/**
 * The token of this run of the canvas server: made when the server's process starts. A project whose port file already names a
 * token keeps it (`projectToken`), so an app whose bundler does not watch files (Metro with CI=1) still connects after the server
 * starts again; the file is git-ignored and local to the machine.
 */
const RUN_TOKEN = randomBytes(32).toString("base64url");

/** The token the project's port file already names, else this run's. */
export const projectToken = (root) => readChannelToken(root) ?? RUN_TOKEN;

/**
 * The port file's text for a port and the run's token. An install writes it with port 0 before any server ran, so the app's bundle
 * has the file to import; 0 reads as no server. The token is what the app's hello carries on the app channel.
 */
export function serverPortText(port, token = RUN_TOKEN) {
  return [
    "/* Written by the canvas server (tool/serve.mjs) each time it starts: where the canvas's part inside the app connects. */",
    `export const CANVAS_SERVER_PORT = ${Number(port)};`,
    `export const APP_CHANNEL_PATH = ${JSON.stringify(APP_CHANNEL_PATH)};`,
    `export const CANVAS_CHANNEL_TOKEN = ${JSON.stringify(String(token))};`,
    "",
  ].join("\n");
}

/**
 * The port file a React Native app's canvas part imports to find the canvas server: written for a React Native project only, and
 * only when its text changes, since the app's bundler reloads on every write. Returns the file, or null when nothing is written.
 */
export function writeServerPort(root, port, { platform, token = projectToken(root) } = {}) {
  if (platform !== "react-native") return null;
  const file = portFile(root);
  const text = serverPortText(port, token);
  let before = null;
  try {
    before = readFileSync(file, "utf8");
  } catch {
    /* Not written yet. */
  }
  if (before !== text) {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, text);
  }
  return file;
}

/** The port the project's port file names, or null when there is no file or it names no server (0). */
export function readServerPort(root) {
  let text;
  try {
    text = readFileSync(portFile(root), "utf8");
  } catch {
    return null;
  }
  const port = Number(/CANVAS_SERVER_PORT\s*=\s*(\d+)/.exec(text)?.[1] ?? 0);
  return Number.isInteger(port) && port > 0 && port < 65_536 ? port : null;
}

/** The token the project's port file names, or null when there is no file or it names none: what the app channel requires. */
export function readChannelToken(root) {
  try {
    return /CANVAS_CHANNEL_TOKEN\s*=\s*"([A-Za-z0-9_-]+)"/.exec(readFileSync(portFile(root), "utf8"))?.[1] ?? null;
  } catch {
    return null;
  }
}

/**
 * The address of the project's canvas server, `http://127.0.0.1:<port>`, or null: the running server's record
 * (`design-canvas/rounds/server.json`, written by serve.mjs) first, else the port file. Nothing is asked of the server here.
 */
export function canvasServerUrl(root) {
  let port = null;
  try {
    const record = JSON.parse(readFileSync(path.join(root, "design-canvas", "rounds", "server.json"), "utf8"));
    if (Number.isInteger(record?.port) && record.port > 0 && record.port < 65_536) port = record.port;
  } catch {
    /* No server recorded. */
  }
  port ??= readServerPort(root);
  return port ? `http://127.0.0.1:${port}` : null;
}

/**
 * The channel as a tool outside the server reaches it, over HTTP at `url` (the canvas server's address):
 *
 *   send(command, params, { timeoutMs, device }) -> { ok: true, reply } | { ok: false, code, why }
 *                                          code "none" (no app), "timeout", "refused" (the app said no, or left), "server"
 *                                          (no canvas server answered, or it refused the request)
 *   waitForHello({ after, timeoutMs, device }) -> { connected, hello, generation }, or that with `ok: false` and `why` when no server
 *                                          answered; a wait longer than one request may take is asked again until it is over
 *
 * `device` (on a call, else the client's own) names the device whose app is meant (`appFor` in the server).
 * `fetch` is the one to use (a test passes its own).
 */
export function channelClient({ url, fetch: fetching = globalThis.fetch, device: ownDevice = null } = {}) {
  if (!url) throw new Error("the app channel's client needs the canvas server's address");
  const base = String(url).replace(/\/+$/, "");
  const at = `${base}${APP_CHANNEL_PATH}`;
  const unreachable = (error) => `no canvas server answers at ${base} (${String(error?.cause?.code ?? error?.message ?? error).split("\n")[0]})`;

  async function send(command, params = {}, { timeoutMs = REPLY_MS, device = ownDevice } = {}) {
    let response;
    try {
      response = await fetching(at, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ command, params, timeoutMs, ...(device ? { device } : {}) }),
        signal: AbortSignal.timeout(timeoutMs + 10_000),
      });
    } catch (error) {
      return { ok: false, code: "server", why: unreachable(error) };
    }
    const body = await response.json().catch(() => null);
    if (response.ok && body?.ok) return { ok: true, reply: body.reply ?? null };
    const code = { 503: "none", 504: "timeout", 502: "refused" }[response.status] ?? "server";
    return { ok: false, code, why: body?.why ?? `the canvas server answered ${response.status} to "${command}"` };
  }

  async function waitForHello({ after = 0, timeoutMs = 0, now = () => Date.now(), device = ownDevice } = {}) {
    const end = now() + Math.max(0, timeoutMs);
    for (;;) {
      const left = Math.max(0, end - now());
      const wait = Math.min(left, MAX_WAIT_MS);
      let response;
      try {
        response = await fetching(`${at}?wait=${Math.round(wait)}&after=${after}${device ? `&device=${encodeURIComponent(device)}` : ""}`, { signal: AbortSignal.timeout(wait + 10_000) });
      } catch (error) {
        return { ok: false, connected: false, hello: null, generation: 0, why: unreachable(error) };
      }
      const body = await response.json().catch(() => null);
      if (!response.ok || !body) return { ok: false, connected: false, hello: null, generation: 0, why: `the canvas server answered ${response.status}` };
      const ready = Boolean(body.hello) && body.generation > after;
      if (ready || now() >= end) return { ok: true, ...body };
    }
  }

  return { url: base, device: ownDevice, send, waitForHello };
}
