/**
 * design-canvas — the app as a production build, on its own port, for everything that drives it in a browser.
 *
 * A production build is the reliable thing to explore and capture against: `next dev` compiles each route inside a tool's load
 * budget, so a different set of pages comes back blank every run. The build goes into its own folder (`CANVAS_BUILD_DIR`,
 * `.next-canvas` by default) and is served on its own port, so the dev server a reviewer uses keeps `.next` and its port.
 * `capture-run.mjs` and `snap.mjs` both start the app through here.
 *
 * A web app on another stack (`platformOf` in stack.mjs) builds and serves with its stack's commands (`stack.build`) unless the
 * caller gives its own, and gets none of Next's variables. A stack whose build is a folder to serve (`build.static`: a plain app's
 * served folder, an Angular build's output) is served by the skill's own small server, on the same port rule.
 *
 * The project's settings reach the build through two options (`buildOptions` in project-settings.mjs): `buildEnv`, variables the
 * build and the server it starts get on top of this process's environment, and `buildHeapMb`, the heap the build starts with
 * (`--max-old-space-size` in NODE_OPTIONS; node's default, or the one NODE_OPTIONS already names, when not given). A build that
 * runs out of memory is built once more with a larger heap (`retryHeapMb`: half the machine's memory, or twice the heap that
 * failed), in one line naming the setting that makes it the start; a second failure stops in one line. The build's output is
 * shown as it comes and kept, so the out-of-memory message can be read. A project that names `buildHeapMb` starts its server with
 * the same heap, so a server that grows is not stopped by node's default heap first.
 *
 * A server that exits during the run, not stopped by it (`restarts`, `onGone`): one line says why at once (`serverEndLine`: how
 * it ended, this Mac's memory at that moment, its last lines), and it is started again on the same port from the build already
 * made, `restarts` times. One more exit after that is handed to `onGone` with its line, for the caller to end the run. The tools
 * that drive the app in a browser treat a connection the app's address refused as a server restarting (`serverDrop`,
 * `serverBack`): they wait for it to answer again and open that page once more.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { spawn } from "node:child_process";
import { createReadStream, realpathSync, statSync } from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";

import { limitsFrom, measureMachine, systemReader } from "./app-health.mjs";
import { spawnCollected } from "./browser-lifecycle.mjs";
import { platformOf } from "./stack.mjs";

/** Split a command line into what `spawn` wants. Quoted arguments are kept whole. */
export function parts(line) {
  return (line.match(/"[^"]*"|'[^']*'|\S+/g) ?? []).map((one) => one.replace(/^["']|["']$/g, ""));
}

/**
 * Names kept in the canvas's build: a production build renames every function, and the capture reads which component drew each
 * element by its name (drawn-parts.mjs: a screen's parts, where a part is used, the controls drawn by hand). Next.js keeps them
 * with `--no-mangling`, added to its own build command; this is the canvas's own build folder, never the app's real build.
 */
export function keepNames(buildCmd) {
  /* Vite keeps them with its minifier off. */
  if (/\bvite\s+build\b/.test(buildCmd)) return /--minify\b/.test(buildCmd) ? buildCmd : buildCmd.replace(/\bvite\s+build\b/, "vite build --minify false");
  if (!/\bnext\s+build\b/.test(buildCmd) || /--no-mangling\b/.test(buildCmd)) return buildCmd;
  return buildCmd.replace(/\bnext\s+build\b/, "next build --no-mangling");
}

/**
 * What the canvas's own build adds to its environment so the framework records which component drew each element. `vite build`
 * sets NODE_ENV to "production" whatever its `--mode`, and a production React, Vue or Svelte bundle keeps no such record
 * (`_debugOwner`, `__vueParentComponent`, `__svelte_meta`), so a Vite build is made in development. A Next build is unchanged.
 */
export const ownerRecordsEnv = (buildCmd) => (/\bvite\s+build\b/.test(buildCmd ?? "") ? { NODE_ENV: "development" } : {});

/** Whether something answers on `base`: the canvas's shots address in the app, or any answer at all. */
export async function answers(base, canvas) {
  try {
    const response = await fetch(canvas ? `${base}/api/design-canvas/shots?canvas=${canvas}` : base, { signal: AbortSignal.timeout(2000) });
    return canvas ? response.ok || response.status === 404 : response.status < 500;
  } catch {
    return false;
  }
}

/**
 * Ask the app for one page once, so a dev server compiles it before the pictures. Null when the server answered, else the reason.
 * A redirect is the server's answer and is not followed: a page behind sign-in sends a request with no session to the sign-in
 * page, often at another address (the app's deployed URL) that nothing in this run serves; the capture opens the page with the
 * saved session. A 404 is asked again once a second, up to `retries` times: a dev server does not know a route just written until
 * its file watcher has seen it. A request that fails names its cause (a refused connection and the address it went to).
 */
export async function openOnce(base, route, { retries = 30, timeoutMs = 180_000 } = {}) {
  const ask = () => fetch(`${base}${route}`, { redirect: "manual", signal: AbortSignal.timeout(timeoutMs) });
  try {
    let response = await ask();
    for (let wait = 0; response.status === 404 && wait < retries; wait += 1) {
      await new Promise((done) => setTimeout(done, 1_000));
      response = await ask();
    }
    return response.ok || (response.status >= 300 && response.status < 400) ? null : `${route} answered ${response.status}`;
  } catch (error) {
    const cause = [error.cause?.code, error.cause?.address && `${error.cause.address}:${error.cause.port}`].filter(Boolean).join(" ") || error.cause?.message;
    return `${route}: ${error.message}${cause ? ` (${cause})` : ""}`;
  }
}

const MB = 1024 ** 2;
/** Whole gigabytes, in megabytes, at or below `mb`. */
const wholeGb = (mb) => Math.floor(mb / 1024) * 1024;

/** The heap a build is given on this machine: half its memory, from 4 GB to 16 GB (8 GB when the memory is unknown), in MB. */
export function machineHeapMb(ram) {
  if (!(ram > 0)) return 8192;
  return Math.min(16384, Math.max(4096, wholeGb(ram / MB / 2)));
}

/**
 * The heap a build that ran out of memory with `tried` MB (null: node's default) is built again with: the machine's (`machineHeapMb`)
 * or twice `tried`, whichever is larger, never past three quarters of the memory; null when that is no larger than `tried`.
 */
export function retryHeapMb({ ram, tried = null }) {
  const ceiling = ram > 0 ? wholeGb((ram / MB) * 0.75) : 16384;
  const larger = Math.min(ceiling, Math.max(machineHeapMb(ram), tried ? tried * 2 : 0));
  return tried && larger <= tried ? null : larger;
}

/** What node prints when a heap is full, in its own process or in a build worker. */
const OUT_OF_MEMORY = /heap out of memory|Reached heap limit/i;

/** The heap NODE_OPTIONS names, in MB, or null. */
const heapIn = (options) => Number(String(options ?? "").match(/--max-old-space-size=(\d+)/)?.[1]) || null;

/** `env` with NODE_OPTIONS naming `mb` as the heap, its other options kept. */
function withHeap(env, mb) {
  const others = String(env.NODE_OPTIONS ?? "").replace(/--max-old-space-size=\S*/g, "").trim();
  return { ...env, NODE_OPTIONS: `${others ? `${others} ` : ""}--max-old-space-size=${mb}` };
}

/**
 * Run the build once, and once more with a larger heap when it ran out of memory: `{}` when it built, else `{ error, code }`.
 * `heapMb` is the heap to start with (null keeps the environment's).
 */
async function buildWithHeap({ command, args, root, env, heapMb, ram, say }) {
  const run = (mb) => spawnCollected(command, args, { cwd: root, env: mb ? withHeap(env, mb) : env });
  const tried = heapMb ?? heapIn(env.NODE_OPTIONS);
  const first = await run(heapMb);
  if (first.status === 0) return {};
  if (!OUT_OF_MEMORY.test(first.output)) return { error: "the build failed, so there is nothing honest to show", code: first.status };
  const heap = tried ? `a ${tried} MB heap` : "node's default heap";
  const larger = retryHeapMb({ ram, tried });
  if (!larger)
    return { error: `the build ran out of memory with ${heap}, the most this machine's memory allows: quit what is not needed and run again`, code: first.status };
  say(`the build ran out of memory with ${heap}, so it is built once more with a ${larger} MB heap; "memory": { "buildHeapMb": ${larger} } in design-canvas/settings.json starts every build with it`);
  const second = await run(larger);
  if (second.status === 0) return {};
  if (!OUT_OF_MEMORY.test(second.output)) return { error: "the build failed, so there is nothing honest to show", code: second.status };
  return {
    error: `the build ran out of memory again with a ${larger} MB heap: quit what is not needed and run again, or write a larger "memory": { "buildHeapMb": <megabytes> } in design-canvas/settings.json`,
    code: second.status,
  };
}

/** How many of the server's last lines are kept to explain a server that stopped. */
const TAIL_LINES = 20;

/* ------------------------------------------------------------------ a server that stops during the run */

/** How long a tool waits for the app's server to answer again after a refused connection; a restart takes seconds. */
export const SERVER_BACK_MS = Number(process.env.CANVAS_SERVER_BACK_MS) > 0 ? Number(process.env.CANVAS_SERVER_BACK_MS) : 60_000;

/** Whether something accepts a connection on `base`'s port now: false only when the connection is refused. */
export function portOpen(base, { timeoutMs = 2000 } = {}) {
  let url;
  try {
    url = new URL(base);
  } catch {
    return Promise.resolve(true);
  }
  const port = Number(url.port || (url.protocol === "https:" ? 443 : 80));
  return new Promise((resolve) => {
    const socket = net.connect({ host: url.hostname.replace(/^\[|\]$/g, ""), port });
    const done = (open) => {
      socket.destroy();
      resolve(open);
    };
    socket.setTimeout(timeoutMs, () => done(true));
    socket.once("connect", () => done(true));
    /* `localhost` is tried at each of its addresses: refused means refused at every one. */
    socket.once("error", (error) => done(!(error.code === "ECONNREFUSED" || (error.errors?.length > 0 && error.errors.every((one) => one.code === "ECONNREFUSED")))));
  });
}

/**
 * Whether an error met while opening a page of the app is its server gone (stopped, or restarting): a connection to the app's own
 * address refused, or any failure while nothing accepts a connection on its port. An error naming another address is that
 * address's. `open` stands in for `portOpen`.
 */
export async function serverDrop(error, base, { open = portOpen } = {}) {
  const message = String(error?.message ?? error ?? "");
  const at = /\bat (https?:\/\/\S+)/.exec(message)?.[1];
  if (at) {
    try {
      if (new URL(at).origin !== new URL(base).origin) return false;
    } catch {
      return false;
    }
  }
  if (/ERR_CONNECTION_REFUSED|ECONNREFUSED/.test(message)) return true;
  return !(await open(base));
}

/** Wait for the server at `base` to answer again, up to `capMs`: true once any answer comes, false when none came in time. */
export async function serverBack(base, { capMs = SERVER_BACK_MS, everyMs = 500 } = {}) {
  const until = Date.now() + capMs;
  for (;;) {
    const answered = await fetch(base, { redirect: "manual", signal: AbortSignal.timeout(Math.max(500, Math.min(5000, until - Date.now()))) }).then(
      (response) => {
        response.body?.cancel().catch(() => undefined);
        return true;
      },
      () => false,
    );
    if (answered) return true;
    if (Date.now() >= until) return false;
    await new Promise((done) => setTimeout(done, everyMs));
  }
}

const sizeOf = (bytes) => (bytes < 1024 ** 3 ? `${Math.round(bytes / MB)} MB` : `${(bytes / 1024 ** 3).toFixed(1)} GB`);

/** This Mac's memory in a few words: "memory pressure warning, swapping in 0.7 MB/s, 14.6 GB of swap in use". */
function memoryWords(machine) {
  const words = [
    machine.level ? `memory pressure ${machine.level}` : "memory pressure not measured",
    machine.swapIn != null ? `swapping in ${(machine.swapIn / MB).toFixed(1)} MB/s` : null,
    machine.swap != null ? `${sizeOf(machine.swap)} of swap in use` : null,
  ];
  return words.filter(Boolean).join(", ");
}

/** This Mac's memory now, as `serverEndLine` reads it. */
async function memoryNow() {
  const machine = await measureMachine(systemReader());
  return { machine, limits: limitsFrom(process.env, machine.ram) };
}

/**
 * Why the server ended, in one line: how (a signal, which a launcher such as npx or a shell reports in its last line or as an exit
 * code over 128; else its exit code), this Mac's memory at that moment, `then` (what the run does next), and the server's last
 * lines. A server killed by a signal while memory was short (a warning or critical pressure level, or swapping in past the
 * limit) was most likely ended by this Mac for memory. `memory` is `{ machine, limits }` (`measureMachine`), or null.
 */
export function serverEndLine({ command, signal = null, code = null, tail = [], memory = null, then = null }) {
  const told = tail.map((line) => /\bsignal (SIG[A-Z0-9]+)\b/.exec(line)?.[1]).filter(Boolean).at(-1) ?? null;
  const byCode = code > 128 ? (Object.entries(os.constants.signals).find(([, number]) => number === code - 128)?.[0] ?? null) : null;
  const how = signal ?? told ?? byCode;
  const machine = memory?.machine ?? null;
  const short = Boolean(machine) && (machine.level === "warning" || machine.level === "critical" || (machine.swapIn != null && memory?.limits?.swapIn != null && machine.swapIn >= memory.limits.swapIn));
  let why;
  if (OUT_OF_MEMORY.test(tail.join("\n")))
    why = `ran out of its heap ("heap out of memory"); "memory": { "buildHeapMb": <megabytes> } in design-canvas/settings.json gives the build and its server a larger one`;
  else if (how && short) why = `was killed (${how}) while this Mac was short of memory: most likely this Mac ended it for memory`;
  else if (how === "SIGKILL") why = "was killed (SIGKILL) from outside the run, as this Mac does to free memory, though memory did not look short";
  else if (how) why = `was ended by ${how} from outside the run`;
  else why = code === null || code === undefined ? "stopped without saying why" : `exited with code ${code}`;
  const parts = [`the server (${command}) ${why}`, machine ? `this Mac's memory at that moment: ${memoryWords(machine)}` : null, then].filter(Boolean);
  const last = tail.slice(-5);
  return `${parts.join("; ")}${last.length ? `; its last lines:\n${last.map((line) => `    ${line}`).join("\n")}` : "; it printed nothing"}`;
}

/** Start the server once: the process, its last lines, and how it ended (null while it runs). */
function launch(command, args, { root, env }) {
  const child = spawn(command, args, { cwd: root, stdio: ["ignore", "pipe", "pipe"], env });
  /* The server's last lines, both streams, so a server that stops can say why; its errors still reach the terminal as they come. */
  const tail = [];
  const keep = (chunk) => {
    for (const line of String(chunk).split(/\r?\n/)) if (line.trim()) tail.push(line);
    tail.splice(0, Math.max(0, tail.length - TAIL_LINES));
  };
  child.stdout.on("data", keep);
  child.stderr.on("data", (chunk) => {
    process.stderr.write(chunk);
    keep(chunk);
  });
  let ended = null;
  const exited = new Promise((resolve) => {
    child.on("error", (error) => {
      ended ??= { text: `could not be started (${error.message})`, signal: null, code: null };
      resolve();
    });
    child.on("exit", (code, signal) => {
      ended ??= { text: signal ? `was stopped by ${signal}` : `exited with code ${code}`, signal, code };
      resolve();
    });
  });
  const stop = () => {
    if (!child.killed && ended === null) child.kill("SIGTERM");
  };
  return { tail, ended: () => ended, exited, stop };
}

/** The web stack record of the project at `root` (`platformOf`), or null for a phone app or a folder with no project found. */
export function webStackOf(root) {
  const found = root ? platformOf(root) : null;
  return found?.platform === "web" ? found.stack : null;
}

/** A build is Next's when the stack says so, or when there is no web stack to say otherwise (today's default). */
export const isNextStack = (stack) => !stack || stack.kind === "next";

/**
 * A stack's own commands and served folder, `{ buildCmd, serveCmd, staticDir }`, each null when the stack has none; null for Next,
 * whose defaults are `productionApp`'s own.
 */
export function buildDefaults(stack) {
  if (isNextStack(stack)) return null;
  return { buildCmd: stack.build?.cmd ?? null, serveCmd: stack.build?.serve ?? null, staticDir: stack.build?.static ?? null };
}

/** What a file is served as, by its extension; anything else is served as bytes. */
const CONTENT_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".htm": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".wasm": "application/wasm",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".mp3": "audio/mpeg",
};

/**
 * The file a request names inside `folder` (already a real path), or null: a folder answers with its index.html, and nothing
 * outside the folder is ever answered, through `..` or a link.
 */
function fileFor(folder, url) {
  let pathname;
  try {
    pathname = decodeURIComponent(new URL(url, "http://localhost").pathname);
  } catch {
    return null;
  }
  if (pathname.includes("\0")) return null;
  let file = path.join(folder, pathname);
  const inside = (one) => one === folder || one.startsWith(`${folder}${path.sep}`);
  if (!inside(file)) return null;
  try {
    if (statSync(file).isDirectory()) file = path.join(file, "index.html");
    const real = realpathSync(file);
    return inside(real) && statSync(real).isFile() ? real : null;
  } catch {
    return null;
  }
}

/**
 * Serve `folder` on `port`, on this machine only (127.0.0.1, and ::1 where there is one). Resolves to `{ stop, stopped }` once
 * it listens, or `{ error }`. A page is never cached, so a rebuilt file is what the next load gets.
 */
export async function serveFolder(folder, port) {
  let root;
  try {
    root = realpathSync(folder);
    if (!statSync(root).isDirectory()) return { error: `${folder} is not a folder` };
  } catch {
    return { error: `${folder} does not exist` };
  }
  const handler = (request, response) => {
    if (request.method !== "GET" && request.method !== "HEAD") return response.writeHead(405, { allow: "GET, HEAD" }).end();
    const file = fileFor(root, request.url);
    if (!file) return response.writeHead(404, { "content-type": "text/plain; charset=utf-8" }).end("Not found");
    response.writeHead(200, { "content-type": CONTENT_TYPES[path.extname(file).toLowerCase()] ?? "application/octet-stream", "cache-control": "no-store" });
    if (request.method === "HEAD") return response.end();
    createReadStream(file).on("error", () => response.destroy()).pipe(response);
  };
  let ended = null;
  const listen = (host) =>
    new Promise((resolve) => {
      const server = http.createServer(handler);
      server.once("error", (error) => resolve({ error }));
      server.listen(port, host, () => {
        server.on("error", (error) => {
          ended ??= `stopped (${error.message})`;
        });
        resolve({ server });
      });
    });
  const v4 = await listen("127.0.0.1");
  if (v4.error) return { error: `could not serve ${folder} on :${port} (${v4.error.message})` };
  /* `localhost` may name either address: the IPv6 one answers too where the machine has it. */
  const v6 = await listen("::1");
  const running = [v4.server, v6.server].filter(Boolean);
  const stop = () => {
    ended ??= "was stopped";
    for (const server of running) server.close();
  };
  return { stop, stopped: () => ended };
}

/**
 * Build and serve, or reuse. Returns `{ base, port, stop, stopped }`, or `{ error }` with the line to print. A server this run did
 * not start is not trusted (usually a leftover serving a stale bundle): reuse is explicit (`reuse`). A busy default port moves to a
 * free one above it; a port the caller pinned (`pinned`) stops the run instead. The run waits for the server to answer, up to
 * `startTimeoutMs`; a server that exits first is reported at once, with its last lines. `stopped()` says the same for a server
 * that exits later (null while it runs). `buildEnv` and `buildHeapMb` come from the settings (header); `totalMemBytes` stands in for
 * this machine's memory; `reuseReason` is what the reuse line says asked for it ("--reuse says so" when not given). A server that
 * exits under the run is started again `restarts` times (0 by default), each exit said in one line; the exit after the last is
 * handed to `onGone(line)`. `measure` stands in for reading this Mac's memory at that moment.
 */
export async function productionApp(options) {
  /* Another stack's own commands and folder stand in for whatever the caller left out; a Next app keeps the defaults below. */
  const stack = options.stack !== undefined ? options.stack : webStackOf(options.root);
  const own = buildDefaults(stack);
  const given = own ? { ...own, ...Object.fromEntries(Object.entries(options).filter(([, value]) => value !== undefined)) } : options;
  const { root, canvas, pinned = false, reuse = false, buildDir = ".next-canvas", buildCmd = "npx next build", serveCmd = "npx next start --port {port}", staticDir = null, startTimeoutMs = 60_000, say = () => {} } = given;
  let { port = 3055 } = given;
  /* Without NEXT_PUBLIC_CANVAS_PINS a Next build pins nothing, so every frame would show the default state. No other stack reads
     either variable. */
  const { buildEnv = {}, buildHeapMb = null, totalMemBytes = os.totalmem() } = given;
  const env = isNextStack(stack) ? { ...process.env, ...buildEnv, CANVAS_BUILD_DIR: buildDir, NEXT_PUBLIC_CANVAS_PINS: "1" } : { ...process.env, ...buildEnv };
  let base = `http://localhost:${port}`;
  if (reuse) {
    say(`reusing whatever is already serving ${base}, because ${given.reuseReason ?? "--reuse says so"}`);
    return { base, port, stop: () => {}, stopped: () => null };
  }
  if (!serveCmd && !staticDir)
    return {
      error:
        `this app's stack (${stack?.kind ?? "unknown"}${stack?.bundler && stack.bundler !== "none" ? ` on ${stack.bundler}` : ""}) has no production build the canvas knows how to make and serve: ` +
        `give its commands as --build-cmd and --serve-cmd (with {port} where the port goes), or as "buildCommand" and "serveCommand" in design-canvas/settings.json, or pass --reuse with a build already running`,
      code: 2,
    };
  if (await answers(base, canvas)) {
    if (pinned)
      return {
        error:
          `something is already answering on :${port}, and this run did not start it.\n` +
          "That is usually a leftover server from an earlier run, which would serve a stale bundle.\n" +
          "Stop it, choose another --port, or pass --reuse if you know that server is the one you want.",
      };
    const taken = port;
    let moved = false;
    for (let candidate = taken + 1; candidate <= taken + 20; candidate += 1) {
      port = candidate;
      base = `http://localhost:${port}`;
      if (!(await answers(base, canvas))) {
        moved = true;
        break;
      }
    }
    if (!moved) return { error: `:${taken} and the twenty ports above it are all busy.` };
    say(`:${taken} is busy with a server this run did not start, so using :${port} instead`);
  }
  if (buildCmd) {
    say(isNextStack(stack) ? `building into ${buildDir}, and the dev server's build folder is not touched` : `building with ${buildCmd}`);
    const [command, ...rest] = parts(keepNames(buildCmd));
    const built = await buildWithHeap({ command, args: rest, root, env: { ...env, ...ownerRecordsEnv(buildCmd) }, heapMb: buildHeapMb, ram: totalMemBytes, say });
    if (built.error) return built;
  }
  if (!serveCmd) {
    const folder = path.resolve(root, staticDir);
    const served = await serveFolder(folder, port);
    if (served.error) return { error: served.error };
    const shown = path.relative(root, folder).split(path.sep).join("/");
    say(`serving ${shown ? `${shown}/` : "the project's folder"} on :${port}, with the skill's own server`);
    process.on("exit", served.stop);
    return { base, port, stop: served.stop, stopped: () => (served.stopped() ? `the skill's server for ${shown || "."} ${served.stopped()}` : null) };
  }
  say(`starting it on :${port}`);
  const command = serveCmd.replaceAll("{port}", String(port));
  const [serve, ...serveArgs] = parts(command);
  const serveEnv = buildHeapMb ? withHeap(env, buildHeapMb) : env;
  const { restarts = 0, onGone = null, measure = memoryNow } = given;
  let server = launch(serve, serveArgs, { root, env: serveEnv });
  /* Set once the run stops the server itself: an exit after that is not one to report or recover from. */
  let stopping = false;
  const stop = () => {
    stopping = true;
    server.stop();
  };
  process.on("exit", stop);
  /** Why the server is gone, with its last lines, or null while it runs. */
  const stopped = () => {
    const end = server.ended();
    return end === null ? null : `the server (${command}) ${end.text}${server.tail.length ? `; its last lines:\n${server.tail.map((line) => `    ${line}`).join("\n")}` : ", and printed nothing"}`;
  };
  /** True once `one` answers, false when it exits first, null when nothing answered within the start timeout. */
  const answering = async (one) => {
    const deadline = Date.now() + startTimeoutMs;
    while (Date.now() < deadline) {
      if (one.ended()) return false;
      if (await answers(base, canvas)) return true;
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    return null;
  };
  const timedOut = (one) => `nothing answered on ${base} within ${Math.round(startTimeoutMs / 1000)} s${one.tail.length ? `; the server's last lines:\n${one.tail.map((line) => `    ${line}`).join("\n")}` : ""}`;
  /* A server that exits under the run: said at once, then started again from the build already made while `left` allows, else
     handed to `onGone`. */
  const watch = (one, left) => {
    one.exited.then(async () => {
      if (stopping) return;
      const end = one.ended();
      const memory = await measure().catch(() => null);
      if (stopping) return;
      const line = (then) => serverEndLine({ command, signal: end?.signal ?? null, code: end?.code ?? null, tail: one.tail, memory, then });
      if (left <= 0) return onGone?.(line("it had stopped once already in this run, so the run ends: run it again once this Mac has memory to spare"));
      /* A launcher that ended while the server it started still serves (npx, a shell): the app is there, so it is kept as it is. */
      if (await answers(base, canvas)) return say(line(`something still answers on :${port}, so the run goes on with it`));
      say(line(`starting it again on :${port}, from the build already made`));
      const at = Date.now();
      server = launch(serve, serveArgs, { root, env: serveEnv });
      const up = await answering(server);
      if (stopping) return server.stop();
      if (up) {
        say(`the server answers on :${port} again, ${((Date.now() - at) / 1000).toFixed(0)} s after it was started again`);
        return watch(server, left - 1);
      }
      if (up === null) server.stop();
      onGone?.(up === null ? `the server was started again on :${port} after it stopped, and ${timedOut(server)}, so the run ends` : `${stopped()}; it was started again after it stopped and ended again at once, so the run ends`);
    });
  };
  const up = await answering(server);
  if (up) {
    if (restarts > 0 || onGone) watch(server, restarts);
    return { base, port, stop, stopped };
  }
  if (up === false) return { error: stopped() };
  stop();
  return { error: timedOut(server) };
}
