/**
 * design-canvas — the address of the project's app when it is already running, for a new canvas's settings.
 *
 * The installer writes `appUrl` from the dev script's port when it names one. When it names none, an address is still found when
 * the app answers at it, in this order, and never guessed:
 *
 *   1. The framework's own record of its running dev server: Next writes `{ pid, port, appUrl }` into its dev lock
 *      (`.next/dev/lock`, `.next/lock` before Next 16) while `next dev` runs.
 *   2. A server listening on this machine whose process works in this project's folder (its working folder is the project or a
 *      folder inside it). Left out before anything is asked: the canvas's own servers; a tool run from a global or cache folder
 *      (the npx cache, global node_modules, ~/.cache, the Claude Code install, the skill's folder); an MCP server and anything it
 *      started (a process named for MCP, or one a Claude Code process started other than through a shell). Of the rest, a known
 *      dev server (next, vite, nuxt, astro, remix, expo, `manage.py runserver`, rails, ...) comes first, then a program inside the
 *      project's folder, then any other; one that answers comes before one still starting (connected, no reply yet, as a dev
 *      server compiling its first page; taken only when it is a dev server or the project's own program). A port whose reply
 *      declares a type other than a web page (JSON, plain text) is never taken. Of several equal, the one on the framework's
 *      default port, else none.
 *   3. The framework's default port (Next 3000, Vite 5173, Angular 4200, ...), when a server answers there with a web page or an
 *      undeclared type and nothing shows it works in another folder or is left out above.
 *
 * Each port is asked once, all at the same time: one GET of `/` with a two-second limit. A redirect counts as a web page. The
 * processes are read with `lsof` (macOS, and Linux where it is installed) or `ss` and /proc (Linux), and one `ps` listing; where
 * no listing can be read, only the lock and the default port are tried. Returns `{ url, why }`, `why` a plain clause saying which
 * it took and why, or `{ url: null, why }`.
 *
 * Only `node:` modules are imported.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { execFileSync } from "node:child_process";
import { readFileSync, readlinkSync, realpathSync } from "node:fs";
import path from "node:path";

const ANSWER_MS = 2000;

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

/* The commands a dev server runs as, for telling the app from another server started in the same folder. */
const DEV_SERVER = new RegExp(
  [
    String.raw`\b(?:next(?:-server)?|vite|ng|nuxt|nuxi|react-scripts|vue-cli-service|astro|remix|react-router|webpack(?:-dev-server)?|rsbuild|rspack|parcel|gatsby|expo|metro|react-native|svelte-kit|vinxi|ember|eleventy|wrangler)\b`,
    String.raw`\bmanage\.py\s+runserver\b`,
    String.raw`\b(?:uvicorn|gunicorn|hypercorn|daphne|flask|streamlit|puma|unicorn|hugo|jekyll)\b`,
    String.raw`\brails\s+s(?:erver)?\b`,
    String.raw`\bartisan\s+serve\b`,
    String.raw`\bphx\.server\b`,
  ].join("|"),
);

/* Folders that hold tools installed for the machine or cached for one run, never a project's own app. */
const TOOL_FOLDERS = [
  "/.npm/",
  "/.npm-global/",
  "/lib/node_modules/",
  "/.nvm/versions/",
  "/.volta/",
  "/.bun/install/",
  "/Library/pnpm/",
  "/.local/share/pnpm/",
  "/.yarn/berry/",
  "/.cache/",
  "/Library/Caches/",
  "/.local/share/uv/",
  "/.local/pipx/",
  "/.local/share/claude/",
  "/.claude/",
  "/@anthropic-ai/claude-code/",
];

const INTERPRETER = /^(?:node|nodejs|bun|deno|python[\d.]*|ruby|php|perl)$/;
/* Interpreter flags after which no script file follows (inline code, a module name). */
const INLINE = new Set(["-e", "--eval", "-p", "--print", "-c", "-m"]);
/* Interpreter flags that take the next word as their value. */
const WITH_VALUE = new Set(["-r", "--require", "--import", "--loader", "--experimental-loader", "-W", "-X"]);
const SHELL = /^-?(?:sh|bash|zsh|fish|dash|ksh|tcsh|csh)$/;
const MCP = /\bmcp\b/i;

const words = (command) => String(command ?? "").trim().split(/\s+/).filter(Boolean);

/** The file a command runs: the script after an interpreter, else the executable; null for inline code or a bare name. */
export function programOf(command, cwd) {
  const all = words(command);
  if (all.length === 0) return null;
  let at = 0;
  if (INTERPRETER.test(path.basename(all[0]))) {
    at = 1;
    while (at < all.length && all[at].startsWith("-")) {
      if (INLINE.has(all[at])) return null;
      at += WITH_VALUE.has(all[at]) ? 2 : 1;
    }
    if (at >= all.length) return null;
  }
  const file = all[at];
  if (at === 0 && !file.includes("/")) return null;
  if (path.isAbsolute(file)) return file;
  return cwd ? path.resolve(cwd, file) : null;
}

/** Is this command a Claude Code process? */
const isClaude = (command) => {
  const [first = "", second = ""] = words(command);
  if (path.basename(first) === "claude" || first.includes("/.local/share/claude/versions/")) return true;
  return INTERPRETER.test(path.basename(first)) && second.includes("/@anthropic-ai/claude-code/");
};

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
 * The TCP servers listening on this machine with the process behind each: `[{ pid, port, cwd, command, chain }]`, `chain` the
 * commands of its parent, grandparent and so on (`cwd` and `command` null where they cannot be read), or null when no listing can
 * be read at all. `run` is for the tests.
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
  const processes = new Map();
  const table = pids.length > 0 ? quiet("ps", ["-A", "-ww", "-o", "pid=,ppid=,command="], run) : "";
  for (const line of String(table ?? "").split("\n")) {
    const match = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line);
    if (match) processes.set(Number(match[1]), { ppid: Number(match[2]), command: match[3] });
  }
  const chainOf = (pid) => {
    const chain = [];
    const seen = new Set([pid]);
    for (let at = processes.get(pid)?.ppid; at > 1 && !seen.has(at) && chain.length < 64; at = processes.get(at)?.ppid) {
      seen.add(at);
      const one = processes.get(at);
      if (!one) break;
      chain.push(one.command);
    }
    return chain;
  };
  const seen = new Set();
  const out = [];
  for (const { pid, port } of sockets) {
    if (seen.has(`${pid}:${port}`)) continue;
    seen.add(`${pid}:${port}`);
    out.push({ pid, port, cwd: cwds.get(pid) ?? null, command: processes.get(pid)?.command ?? null, chain: chainOf(pid) });
  }
  return out;
}

/**
 * What `url` answers within `ms`: `{ answered: true, html }`, `html` true for a web page or a redirect, false for a declared
 * other type, null when no type is declared; or `{ answered: false, slow }`, `slow` true when the connection was taken but no
 * reply came in time.
 */
export async function reply(url, ms = ANSWER_MS) {
  try {
    const response = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(ms) });
    await response.body?.cancel().catch(() => undefined);
    const type = response.headers.get("content-type");
    const moved = response.status >= 300 && response.status < 400 && response.headers.has("location");
    return { answered: true, html: moved || /\b(?:text\/html|application\/xhtml\+xml)\b/i.test(type ?? "") ? true : type ? false : null };
  } catch (error) {
    return { answered: false, slow: error?.name === "TimeoutError" };
  }
}

/** Does an HTTP server answer at `url` within `ms`, with any status? */
export async function answers(url, ms = ANSWER_MS) {
  return (await reply(url, ms)).answered;
}

/* A probe given as a plain yes or no (an older form) read as an answer of undeclared type, or none. */
const asReply = (one) => (one === true ? { answered: true, html: null } : one === false || !one ? { answered: false, slow: false } : one);
const webPage = (one) => one.answered && one.html !== false;

/**
 * The address of the project's running app (see the header): `{ url, why }`, or `{ url: null, why }`. `table` is `listeners()`,
 * `probe` is `reply` (a yes-or-no probe is also read), `defaults` the framework's default port (`defaultPort`), and `skill` is the
 * skill's folder, whose own servers (the canvas server) are never the app.
 */
export async function runningApp({ target, record, deps = {}, skill, table = listeners(), probe = reply, defaults = defaultPort({ record, deps }) }) {
  const root = resolved(target);
  const given = path.resolve(target);
  const inside = (at) => {
    if (!at) return false;
    const real = resolved(at);
    return real === root || real.startsWith(`${root}${path.sep}`);
  };
  /* The project's own folder names say nothing about a process, so they are taken out before its command is read. */
  const bare = (command) => String(command ?? "").split(root).join("").split(given).join("");
  const canvasOwn = (command) => Boolean(command) && ((skill && command.includes(path.join(skill, "tool"))) || /\btool\/serve\.mjs\b/.test(command));
  const toolProgram = (program) =>
    Boolean(program) && !inside(program) && (TOOL_FOLDERS.some((folder) => program.includes(folder)) || (skill && resolved(program).startsWith(`${resolved(skill)}${path.sep}`)));
  const mcpServer = (row) => {
    const chain = row.chain ?? [];
    /* The process and its parents up to the first shell or Claude Code process: one named for MCP is an MCP server. */
    for (const command of [row.command, ...chain]) {
      if (SHELL.test(path.basename(words(command)[0] ?? "")) || isClaude(command)) break;
      if (MCP.test(bare(command))) return true;
    }
    /* Claude Code runs its MCP servers directly and the commands it is asked to run through a shell. */
    const at = chain.findIndex(isClaude);
    if (at < 0) return false;
    const child = at === 0 ? row.command : chain[at - 1];
    return !SHELL.test(path.basename(words(child)[0] ?? ""));
  };
  const kindOf = (row) => {
    if (canvasOwn(row.command)) return "canvas";
    const program = programOf(row.command, row.cwd);
    if (toolProgram(program) || mcpServer(row)) return "tool";
    if (DEV_SERVER.test(bare(row.command))) return "dev";
    if (program && inside(program)) return "own";
    return "other";
  };
  const RANK = { dev: 0, own: 1, other: 2 };

  const rows = (table ?? []).map((row) => ({ ...row, kind: kindOf(row) }));
  const ownersOf = (port) => rows.filter((one) => one.port === port);
  /* A port held by a server from another folder, as a lock left behind may name. */
  const elsewhere = (port) => {
    const owners = ownersOf(port);
    return owners.length > 0 && owners.every((one) => one.cwd && !inside(one.cwd));
  };
  const leftOut = (port) => ownersOf(port).some((one) => one.kind === "canvas" || one.kind === "tool");
  const rankOf = (port) => Math.min(...ownersOf(port).map((one) => RANK[one.kind] ?? RANK.other));

  const lock = lockedDevServer(root);
  const lockPort = lock ? Number(new URL(lock.url).port) : null;
  const mine = rows.filter((one) => inside(one.cwd) && one.kind !== "canvas" && one.kind !== "tool");
  const ports = [...new Set(mine.map((one) => one.port))].sort((a, b) => a - b);
  const asked = new Set(ports);
  if (lock && !elsewhere(lockPort) && !leftOut(lockPort)) asked.add(lockPort);
  if (defaults && !elsewhere(defaults.port) && !leftOut(defaults.port)) asked.add(defaults.port);
  const replies = new Map(await Promise.all([...asked].map(async (port) => [port, asReply(await probe(`http://localhost:${port}`))])));
  const starting = ` (it is still starting: no reply within ${ANSWER_MS / 1000} seconds yet)`;

  if (replies.has(lockPort)) {
    const one = replies.get(lockPort);
    if (webPage(one) || one.slow)
      return { url: lock.url, why: `the dev server running from this folder names it in ${lock.file.split(path.sep).join("/")}${one.slow ? starting : ""}` };
  }

  const usable = [];
  for (const port of ports) {
    const one = replies.get(port);
    const rank = rankOf(port);
    if (webPage(one)) usable.push({ port, tier: rank * 2 });
    else if (one.slow && rank < RANK.other) usable.push({ port, tier: rank * 2 + 1, slow: true });
  }
  if (usable.length > 0) {
    const best = Math.min(...usable.map((one) => one.tier));
    const top = usable.filter((one) => one.tier === best);
    const picked = top.length === 1 ? top[0] : (top.find((one) => one.port === defaults?.port) ?? null);
    if (picked) return { url: `http://localhost:${picked.port}`, why: `a server started from this folder is listening on port ${picked.port}${picked.slow ? starting : ""}` };
    return { url: null, why: `several servers started from this folder answer (ports ${top.map((one) => one.port).join(", ")}) and nothing tells which is the app` };
  }

  if (defaults) {
    if (elsewhere(defaults.port)) return { url: null, why: `${defaults.framework}'s default port, ${defaults.port}, is taken by a server from another folder` };
    const one = replies.get(defaults.port);
    if (one && webPage(one))
      return { url: `http://localhost:${defaults.port}`, why: `the dev script names no port, and a server answers on ${defaults.framework}'s default port, ${defaults.port}` };
  }

  /* Say what was passed over, so a reader knows why a server they see was not taken. */
  const passed = [];
  for (const port of [...new Set(rows.filter((one) => inside(one.cwd) && one.kind === "tool").map((one) => one.port))].sort((a, b) => a - b))
    passed.push(`port ${port} runs a tool from outside this project`);
  for (const port of ports) if (replies.get(port).answered && replies.get(port).html === false) passed.push(`port ${port} answers without a web page`);
  if (passed.length === 0) return { url: null, why: "no server started from this folder answers" };
  return { url: null, why: `no server started from this folder answers as the app (${passed.join("; ")})` };
}
