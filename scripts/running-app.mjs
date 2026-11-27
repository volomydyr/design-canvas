/**
 * design-canvas — the address of the project's app when it is already running, for a new canvas's settings.
 *
 * The installer writes `appUrl` from the dev script's port when it names one. When it names none, an address is still found when
 * the app answers at it, in this order, and never guessed:
 *
 *   1. The framework's own record of its running dev server: Next writes `{ pid, port, appUrl }` into its dev lock
 *      (`.next/dev/lock`, `.next/lock` before Next 16) while `next dev` runs.
 *   2. A server listening on this machine whose process works in this project's folder (its working folder is the project or a
 *      folder inside it), the canvas's own servers left out. One that answers is taken; of several, the one on the framework's
 *      default port or the one run by the framework's own tool, else none.
 *   3. The framework's default port (Next 3000, Vite 5173, Angular 4200, ...), when a server answers there and nothing shows it
 *      works in another folder.
 *
 * "Answers" means an HTTP response of any status at the address within two seconds. The processes are read with `lsof` (macOS,
 * and Linux where it is installed) or `ss` and /proc (Linux); where neither can be read, only the lock and the default port are
 * tried. Returns `{ url, why }`, `why` a plain clause saying which it took and why, or `{ url: null, why }`.
 *
 * Only `node:` modules are imported.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { execFileSync } from "node:child_process";
import { readFileSync, readlinkSync, realpathSync } from "node:fs";
import path from "node:path";

const resolved = (at) => {
  try {
    return realpathSync(at);
  } catch {
    return path.resolve(at);
  }
};

/** The framework's default dev port for this project, or null when it has none the installer knows. */
export function defaultPort({ record, deps = {} }) {
  const kind = record?.stack?.kind;
  if (kind === "next" || deps.next) return { port: 3000, framework: "Next" };
  if (deps.nuxt) return { port: 3000, framework: "Nuxt" };
  if (kind === "angular" || deps["@angular/core"]) return { port: 4200, framework: "Angular" };
  if (deps["react-scripts"]) return { port: 3000, framework: "Create React App" };
  if (deps["@vue/cli-service"]) return { port: 8080, framework: "Vue CLI" };
  if (deps.astro) return { port: 4321, framework: "Astro" };
  if (record?.stack?.bundler === "vite" || deps.vite || deps["@sveltejs/kit"]) return { port: 5173, framework: "Vite" };
  if (deps["webpack-dev-server"]) return { port: 8080, framework: "webpack" };
  return null;
}

/* The commands a framework's dev server runs as, for telling it from another server started in the same folder. */
const DEV_TOOL = /\b(?:next(?:-server)?|vite|ng|nuxt|nuxi|react-scripts|vue-cli-service|astro|webpack(?:-dev-server)?)\b/;

/** The running dev server Next recorded in its lock: `{ url, file }`, or null. */
export function lockedDevServer(target) {
  for (const rel of [path.join(".next", "dev", "lock"), path.join(".next", "lock")]) {
    try {
      const info = JSON.parse(readFileSync(path.join(target, rel), "utf8"));
      const port = Number(info?.port);
      if (Number.isInteger(port) && port > 0) return { url: `http://localhost:${port}`, file: rel };
    } catch {
      /* No lock, or not one this reads. */
    }
  }
  return null;
}

/** `lsof -F` output as records `{ pid, port }` (listening sockets) or `{ pid, cwd }`. Exported for the tests. */
export function parseLsof(text) {
  const out = [];
  let pid = null;
  for (const line of String(text).split("\n")) {
    if (line.startsWith("p")) pid = Number(line.slice(1));
    else if (line.startsWith("n") && pid !== null) {
      const name = line.slice(1);
      const port = /:(\d+)$/.exec(name)?.[1];
      out.push(port && !name.startsWith("/") ? { pid, port: Number(port), name } : { pid, name });
    }
  }
  return out;
}

/** `ss -ltnpH` output as `{ pid, port }` records. Exported for the tests. */
export function parseSs(text) {
  const out = [];
  for (const line of String(text).split("\n")) {
    const port = /\s\S*:(\d+)\s+\S+:\S+/.exec(line)?.[1];
    if (!port) continue;
    for (const match of line.matchAll(/pid=(\d+)/g)) out.push({ pid: Number(match[1]), port: Number(port) });
  }
  return out;
}

const quiet = (command, args, run) => {
  try {
    return run(command, args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 5000, maxBuffer: 32 * 1024 * 1024 });
  } catch (error) {
    /* lsof exits 1 when some process could not be read, with the rest on stdout. */
    return typeof error?.stdout === "string" && error.stdout !== "" ? error.stdout : null;
  }
};

/**
 * The TCP servers listening on this machine with the process behind each: `[{ pid, port, cwd, command }]` (`cwd` and `command`
 * null where they cannot be read), or null when no listing can be read at all. `run` is for the tests.
 */
export function listeners({ run = execFileSync } = {}) {
  let sockets = null;
  const lsof = quiet("lsof", ["-nP", "-iTCP", "-sTCP:LISTEN", "-Fpn"], run);
  if (lsof !== null) sockets = parseLsof(lsof).filter((one) => one.port);
  else {
    const ss = quiet("ss", ["-ltnpH"], run);
    if (ss !== null) sockets = parseSs(ss);
  }
  if (sockets === null) return null;
  const pids = [...new Set(sockets.map((one) => one.pid))];
  const cwds = new Map();
  if (pids.length > 0) {
    const listed = lsof !== null ? quiet("lsof", ["-a", "-d", "cwd", "-p", pids.join(","), "-Fpn"], run) : null;
    if (listed !== null) for (const one of parseLsof(listed)) if (!one.port) cwds.set(one.pid, one.name);
    for (const pid of pids)
      if (!cwds.has(pid))
        try {
          cwds.set(pid, readlinkSync(`/proc/${pid}/cwd`));
        } catch {
          /* Not Linux, or another user's process. */
        }
  }
  const commands = new Map();
  const table = pids.length > 0 ? quiet("ps", ["-o", "pid=,command=", "-p", pids.join(",")], run) : "";
  for (const line of String(table ?? "").split("\n")) {
    const match = /^\s*(\d+)\s+(.*)$/.exec(line);
    if (match) commands.set(Number(match[1]), match[2]);
  }
  const seen = new Set();
  const out = [];
  for (const { pid, port } of sockets) {
    if (seen.has(`${pid}:${port}`)) continue;
    seen.add(`${pid}:${port}`);
    out.push({ pid, port, cwd: cwds.get(pid) ?? null, command: commands.get(pid) ?? null });
  }
  return out;
}

/** Does an HTTP server answer at `url` within `ms`, with any status? */
export async function answers(url, ms = 2000) {
  try {
    const response = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(ms) });
    await response.body?.cancel().catch(() => undefined);
    return true;
  } catch {
    return false;
  }
}

/**
 * The address of the project's running app (see the header): `{ url, why }`, or `{ url: null, why }`. `table` is `listeners()`,
 * `probe` is `answers`, `defaults` the framework's default port (`defaultPort`), and `skill` is the skill's folder, whose own
 * servers (the canvas server) are never the app.
 */
export async function runningApp({ target, record, deps = {}, skill, table = listeners(), probe = answers, defaults = defaultPort({ record, deps }) }) {
  const root = resolved(target);
  const inside = (cwd) => {
    if (!cwd) return false;
    const at = resolved(cwd);
    return at === root || at.startsWith(`${root}${path.sep}`);
  };
  const canvasOwn = (command) => Boolean(command) && ((skill && command.includes(path.join(skill, "tool"))) || /\btool\/serve\.mjs\b/.test(command));
  const fallback = defaults;

  const lock = lockedDevServer(root);
  /* A lock left behind names a port another folder's server may have taken since. */
  const lockElsewhere = (port) => {
    const owners = (table ?? []).filter((one) => one.port === port);
    return owners.length > 0 && owners.every((one) => one.cwd && !inside(one.cwd));
  };
  if (lock && !lockElsewhere(Number(new URL(lock.url).port)) && (await probe(lock.url))) return { url: lock.url, why: `the dev server running from this folder names it in ${lock.file.split(path.sep).join("/")}` };

  const mine = (table ?? []).filter((one) => inside(one.cwd) && !canvasOwn(one.command));
  const ports = [...new Set(mine.map((one) => one.port))].sort((a, b) => a - b);
  const answering = [];
  for (const port of ports) if (await probe(`http://localhost:${port}`)) answering.push(port);
  if (answering.length > 0) {
    const toolOf = (port) => mine.filter((one) => one.port === port).some((one) => DEV_TOOL.test(one.command ?? ""));
    const picked =
      answering.length === 1
        ? answering[0]
        : answering.includes(fallback?.port)
          ? fallback.port
          : answering.filter(toolOf).length === 1
            ? answering.find(toolOf)
            : null;
    if (picked !== null) return { url: `http://localhost:${picked}`, why: `a server started from this folder is listening on port ${picked}` };
    return { url: null, why: `several servers started from this folder answer (ports ${answering.join(", ")}) and nothing tells which is the app` };
  }

  if (fallback) {
    const elsewhere = lockElsewhere(fallback.port);
    if (!elsewhere && (await probe(`http://localhost:${fallback.port}`)))
      return { url: `http://localhost:${fallback.port}`, why: `the dev script names no port, and a server answers on ${fallback.framework}'s default port, ${fallback.port}` };
    if (elsewhere) return { url: null, why: `${fallback.framework}'s default port, ${fallback.port}, is taken by a server from another folder` };
  }
  return { url: null, why: "no server started from this folder answers" };
}
