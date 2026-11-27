#!/usr/bin/env node
/**
 * design-canvas — the canvas, run beside the project on its own port.
 *
 *   node <skill>/tool/serve.mjs [--project <root>] [--port <port>]   start, or reuse the running one; prints the link
 *   node <skill>/tool/serve.mjs --stop [--project <root>]             stop the running one
 *   node <skill>/tool/serve.mjs --foreground ...                      run in this process instead of the background
 *
 * One prebuilt viewer for every project (tool/app/dist/), reading only `<project>/design-canvas/`: the screen list, the pictures
 * and the comments. Nothing of the canvas runs inside the app. `--project` defaults to the git top of the working directory.
 *
 * The port: `--port`, else `canvasPort` in design-canvas/settings.json, else this project's own port on this machine when it is
 * free (`rememberPort`, so a link given out survives a restart), else the first free one from 4100 that no other project keeps. The running server is
 * recorded in `design-canvas/rounds/server.json` (`port`, `pid`, `project`, `url`, `tool`); a second start finds it there, proves it is
 * this project's and this version's server by asking it, and prints the same link. A server of an older version of this same
 * skill folder is replaced on the same port; `--port` naming another port moves this build's server there.
 *
 * Several builds of the skill (copies in other folders) may serve one project at once, each from its own tool folder. A start
 * never stops another build's server: it finds its own build's server by its own record (`design-canvas/rounds/servers/<build>.json`),
 * starts one beside the other on a port of its own when it has none, and leaves `server.json` to the build that holds it.
 *
 * Prints one line: the link. Its log is `design-canvas/rounds/server-log.txt`.
 */
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { projectFrom } from "./project-root.mjs";
import { readServerPort, writeServerPort } from "./server/app-channel.mjs";
import { canvasApp, canvasFolderExists, listen, portFree, toolVersion } from "./server/app.mjs";
import { keptPorts } from "./server/port-list.mjs";
import { platformOf } from "./stack.mjs";

const SELF = fileURLToPath(import.meta.url);
const FIRST_PORT = 4100;
const PORT_SPAN = 100;
const START_WAIT_MS = 30_000;

const flag = (name) => process.argv.includes(name);
const arg = (name) => {
  const at = process.argv.indexOf(name);
  return at > 0 ? process.argv[at + 1] : undefined;
};
const stop = (message) => {
  console.error(`serve: ${message}`);
  process.exit(1);
};


const recordFile = (root) => path.join(root, "design-canvas", "rounds", "server.json");
/** This build: the skill's tool folder this file runs from, links resolved, and a short name for it. */
const TOOL_ROOT = (() => {
  try {
    return realpathSync(path.dirname(SELF));
  } catch {
    return path.dirname(SELF);
  }
})();
const BUILD = createHash("sha1").update(TOOL_ROOT).digest("hex").slice(0, 12);
/** This build's own record of its server for a project, kept whether or not `server.json` names it. */
const buildRecordFile = (root) => path.join(root, "design-canvas", "rounds", "servers", `${BUILD}.json`);
const readJson = (file) => {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
};
const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const linkFor = (port) => `http://localhost:${port}/design-canvas`;
const wait = (ms) => new Promise((done) => setTimeout(done, ms));

/** What the server on `port` says it is, or null when nothing of ours answers there. */
async function identity(port) {
  try {
    const response = await fetch(`http://127.0.0.1:${port}/api/design-canvas/server`, { signal: AbortSignal.timeout(2000) });
    return response.ok ? await response.json() : null;
  } catch {
    return null;
  }
}

/**
 * The tool folder a recorded server runs from: the record's own `tool`, else (a record written before it named one) the
 * serve.mjs path on the process's command line. Null when neither says, which is read as another build's: a server whose build
 * is unknown is never stopped.
 */
function toolOf(record) {
  if (typeof record.tool === "string" && record.tool) return record.tool;
  try {
    const command = execFileSync("ps", ["-o", "command=", "-p", String(record.pid)], { encoding: "utf8", timeout: 5000 });
    const script = /(\S+)[\\/]serve\.mjs(?:\s|$)/.exec(command)?.[1];
    return script ? realpathSync(script) : null;
  } catch {
    return null;
  }
}

/** Whether process `pid` is a canvas server of this file's kind started for the project at `root` (`--project <root>`). */
function servesProject(pid, root) {
  try {
    const command = execFileSync("ps", ["-o", "command=", "-p", String(pid)], { encoding: "utf8", timeout: 5000 });
    return /[\\/]serve\.mjs\s/.test(command) && new RegExp(`--project ${root.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?:\\s|$)`).test(command);
  } catch {
    return false;
  }
}

/** How long a recorded server that is alive and is this project's may take to answer before it is taken as not answering. */
const RECOGNIZE_WAIT_MS = 15_000;

/**
 * The server a record file names, when it is still that server: alive, answering, and serving this project. A busy machine can
 * keep a living server from answering in time, and one taken as gone would be left running beside a new one whose record replaces
 * its own, where `--stop` never reaches it. So a recorded process that is this project's canvas server is waited for, up to
 * `RECOGNIZE_WAIT_MS`, and taken as running even when it never answers (`unanswered`, with no version): a start then stops it
 * before replacing it, as it stops any server of an older version.
 */
async function liveRecord(file, root) {
  const record = readJson(file);
  if (!record || typeof record.port !== "number" || typeof record.pid !== "number" || !alive(record.pid)) return null;
  let seen = await identity(record.port);
  if (!seen && servesProject(record.pid, root)) {
    const until = Date.now() + RECOGNIZE_WAIT_MS;
    while (!seen && alive(record.pid) && Date.now() < until) {
      await wait(250);
      seen = await identity(record.port);
    }
    if (!seen) return alive(record.pid) ? { ...record, version: null, tool: toolOf(record), file, unanswered: true } : null;
  }
  if (!seen || seen.project !== root || seen.pid !== record.pid) return null;
  return { ...record, version: seen.version, tool: toolOf(record), file };
}

/**
 * The project's running servers: `own`, this build's (its own record, else `server.json` when that one is this build's), and
 * `other`, the server `server.json` names when it is another build's.
 */
async function running(root) {
  const shared = await liveRecord(recordFile(root), root);
  const sharedIsOwn = Boolean(shared && shared.tool === TOOL_ROOT);
  const mine = await liveRecord(buildRecordFile(root), root);
  return { own: mine ?? (sharedIsOwn ? shared : null), other: shared && !sharedIsOwn ? shared : null };
}

async function stopServer(record) {
  try {
    process.kill(record.pid, "SIGTERM");
  } catch {
    return;
  }
  for (let at = 0; at < 50 && alive(record.pid); at += 1) await wait(100);
  /* One that does not end on its own (held, or too busy to) is ended, so its port is free and nothing of it is left. */
  if (alive(record.pid)) {
    try {
      process.kill(record.pid, "SIGKILL");
    } catch {
      return;
    }
    for (let at = 0; at < 20 && alive(record.pid); at += 1) await wait(100);
  }
}

function settingsPort(root) {
  const value = readJson(path.join(root, "design-canvas", "settings.json"))?.canvasPort;
  return Number.isInteger(value) && value > 0 && value < 65536 ? value : null;
}

/**
 * Each project keeps its port on this machine (`~/.config/design-canvas/canvas-ports.json`, beside the install answers; a test
 * names another file with CANVAS_PORTS_FILE): a link given out survives a restart, and no other project's server takes it
 * while this one is stopped, as long as a port outside the list is free. A project whose canvas folder is gone leaves the
 * list at the next write (`keptPorts` in server/port-list.mjs). `{ "<project root>": <port> }`.
 */
const portsFile = () => (process.env.CANVAS_PORTS_FILE ? path.resolve(process.env.CANVAS_PORTS_FILE) : path.join(os.homedir(), ".config", "design-canvas", "canvas-ports.json"));
const ports = () => {
  const value = readJson(portsFile());
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
};
function rememberPort(root, port) {
  /* A throwaway project (the tests' own, in the system's temp folder) never takes a port from a real one. */
  try {
    if (realpathSync(root).startsWith(realpathSync(os.tmpdir()) + path.sep)) return;
  } catch {
    return;
  }
  try {
    const all = ports();
    const kept = keptPorts(all, root, port);
    if (JSON.stringify(kept) === JSON.stringify(all)) return;
    mkdirSync(path.dirname(portsFile()), { recursive: true });
    writeFileSync(portsFile(), `${JSON.stringify(kept, null, 2)}\n`);
  } catch {
    /* Not remembered; the next start picks again. */
  }
}

/**
 * The port to start on: `--port`, else the port this build's server had (`reuse`), else `canvasPort`, else the project's
 * remembered port, else the first free one. `other` is another build's server of this project, whose port is never taken: a
 * `canvasPort` or remembered port it holds gives way to the next choice.
 */
async function pickPort(root, { reuse = null, other = null } = {}) {
  const asked = Number(arg("--port")) || null;
  const heldByOther = (port) => (other && other.port === port ? `the canvas server of another build of the skill (${other.tool ?? `pid ${other.pid}`}) serves this project there` : null);
  const fixed = asked ?? reuse;
  if (fixed) {
    if (!(await portFree(fixed))) stop(`port ${fixed} is taken by another process${heldByOther(fixed) ? ` (${heldByOther(fixed)})` : ""}: free it, or pass another with --port`);
    return fixed;
  }
  const configured = settingsPort(root);
  if (configured) {
    if (!heldByOther(configured)) {
      if (!(await portFree(configured))) stop(`port ${configured} is taken by another process: free it, or pass another with --port`);
      return configured;
    }
    console.error(`serve: canvasPort ${configured} is in use: ${heldByOther(configured)}, left running; this build's server takes another port`);
  }
  /* The port a React Native app's bundle already dials (its port file): kept while free, so an app whose bundler does not watch
     files (Metro with CI=1) still finds the server after a restart. */
  const bundled = readServerPort(root);
  if (bundled && !heldByOther(bundled) && (await portFree(bundled))) return bundled;
  const all = ports();
  const own = Number.isInteger(all[root]) ? all[root] : null;
  if (own && !heldByOther(own) && (await portFree(own))) return own;
  const others = new Set(Object.entries(all).filter(([project]) => project !== root).map(([, port]) => port));
  for (let port = FIRST_PORT; port < FIRST_PORT + PORT_SPAN; port += 1) if (!others.has(port) && port !== own && (await portFree(port))) return port;
  /* Every port is spoken for. A project that is stopped picks again at its next start, which costs it its old link; refusing
     to start this one would cost more (`keptPorts` then takes the port off the other project's name). */
  for (let port = FIRST_PORT; port < FIRST_PORT + PORT_SPAN; port += 1) if (port !== own && !heldByOther(port) && (await portFree(port))) return port;
  return stop(`no free port between ${FIRST_PORT} and ${FIRST_PORT + PORT_SPAN - 1}: pass one with --port`);
}

/** Runs the server in this process, records it, and removes the record when it stops. */
async function foreground(root, port) {
  const app = await canvasApp({
    projectRoot: root,
    onDeclaration: (state) => {
      if (state.error) console.error(`serve: the screen list could not be read: ${state.error.split("\n")[0]}`);
    },
  });
  /* Whether another build's server holds the project's shared record: then it keeps it, and this one is found by its own. */
  const { other } = await running(root);
  const close = await listen(app.handle, port, app.upgrade);
  /* The doors to the other apps the settings name (today's app on a port of its own), each on a port of its own. */
  const closeDoors = app.openDoors();
  const file = recordFile(root);
  const ownFile = buildRecordFile(root);
  mkdirSync(path.dirname(ownFile), { recursive: true });
  const url = linkFor(port);
  const record = `${JSON.stringify({ port, pid: process.pid, project: root, url, tool: TOOL_ROOT, at: new Date().toISOString() }, null, 2)}\n`;
  writeFileSync(ownFile, record);
  if (!other) {
    writeFileSync(file, record);
    rememberPort(root, port);
  }
  /* A React Native app's canvas part finds this server through a generated file (design-canvas/generated/canvas-server.ts). */
  try {
    writeServerPort(root, port, { platform: platformOf(root)?.platform ?? null });
  } catch (error) {
    console.error(`serve: the app's port file could not be written: ${String(error?.message ?? error)}`);
  }
  const quit = async () => {
    for (const one of [file, ownFile]) if (readJson(one)?.pid === process.pid) rmSync(one, { force: true });
    app.stop();
    await closeDoors();
    await close();
    process.exit(0);
  };
  process.on("SIGTERM", quit);
  process.on("SIGINT", quit);
  console.log(url);
}

async function main() {
  const { root } = projectFrom();
  await (await import("../scripts/catch-up.mjs")).startOfRun({ who: "serve", root });
  if (!canvasFolderExists(root)) stop(`${root} has no design-canvas folder: install the canvas in this project first`);
  const { own: current, other } = await running(root);

  if (flag("--stop")) {
    /* This build's server only: another build's is left to the build that started it. */
    if (current) await stopServer(current);
    rmSync(buildRecordFile(root), { force: true });
    if (!other) rmSync(recordFile(root), { force: true });
    const left = other ? `; the canvas server of another build of the skill (${other.tool ?? `pid ${other.pid}`}) on port ${other.port} was left running` : "";
    console.log(`${current ? `stopped the canvas server on port ${current.port}` : "no canvas server was running for this project"}${left}`);
    return;
  }

  const asked = Number(arg("--port")) || null;
  if (current && current.version === toolVersion() && (!asked || asked === current.port)) {
    console.log(linkFor(current.port));
    return;
  }
  /* A port asked for that something else holds is refused before anything is stopped. */
  if (asked && asked !== current?.port && !(await portFree(asked))) await pickPort(root, { other });
  /* This build's server at an older version, or on another port than --port asks for: replaced. Never another build's. */
  if (current) await stopServer(current);
  const port = await pickPort(root, { reuse: current && !asked ? current.port : null, other });

  if (flag("--foreground")) return foreground(root, port);

  /* In the background: a child on the chosen port, its output in the log, and this process waits until it answers. */
  const rounds = path.join(root, "design-canvas", "rounds");
  mkdirSync(rounds, { recursive: true });
  const logFile = path.join(rounds, "server-log.txt");
  const log = openSync(logFile, "a");
  const child = spawn(process.execPath, [SELF, "--foreground", "--project", root, "--port", String(port)], {
    cwd: root,
    detached: true,
    stdio: ["ignore", log, log],
  });
  child.unref();
  closeSync(log);
  const deadline = Date.now() + START_WAIT_MS;
  while (Date.now() < deadline) {
    if (!alive(child.pid)) break;
    const seen = await identity(port);
    if (seen && seen.pid === child.pid) {
      console.log(linkFor(port));
      return;
    }
    await wait(150);
  }
  /* Given up on: what this start launched is stopped, its whole process group, so a server coming up late is never left running
     with nothing that will stop it. */
  const end = (signal) => {
    for (const target of [-child.pid, child.pid]) {
      try {
        process.kill(target, signal);
      } catch {
        /* Gone already. */
      }
    }
  };
  end("SIGTERM");
  for (let at = 0; at < 20 && alive(child.pid); at += 1) await wait(100);
  if (alive(child.pid)) end("SIGKILL");
  const tail = existsSync(logFile) ? readFileSync(logFile, "utf8").trim().split("\n").slice(-5).join("\n") : "";
  stop(`the canvas server did not start${tail ? `; its log ends:\n${tail}` : ""}`);
}

await main();
