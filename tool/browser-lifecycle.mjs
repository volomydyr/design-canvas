/**
 * design-canvas — a browser this tool opens is a browser this tool closes, however the run ends.
 *
 * Leftover browsers from killed runs pile up and keep the dev server's memory high. A run killed with SIGKILL leaves the
 * bundled Chromium to exit on its own (its pipe to the tool closes), but leaves real Chrome (`browserChannel: "chrome"`, which
 * an app with video needs) running, orphaned, with its renderers. Playwright's own signal handlers do not help: a tool blocked
 * in `spawnSync` never runs them, and SIGKILL runs nothing at all. So the tools clean up in four layers, each one catching what
 * the layer above it cannot:
 *
 *   1. A `finally` (the tools' own) closes the browser the ordinary way, with a cap, and then kills whatever is left of its
 *      process group. `closeBrowser` and `withBrowser` are that step.
 *   2. An `exit` hook kills every tracked browser's whole process group, synchronously. It runs on a normal end, on
 *      `process.exit` inside a guard, and on an uncaught error.
 *   3. SIGINT, SIGTERM and SIGHUP handlers (Playwright's are switched off so there is exactly one owner) do the same, forward the
 *      signal to the child tools a round started, wait for them, and exit with the conventional 128 + n.
 *   4. A watchdog, a detached `sh` that outlives the tool, for the one thing no handler can see: the tool being SIGKILLed. It
 *      polls once a second and kills the browser's process group the moment the tool (or the round that started the tool) is gone.
 *      It checks the group leader still looks like the browser before it kills anything, so a recycled pid is never hit.
 *
 * A browser is found by what Playwright does, not by a guess about Chrome: it launches the browser as a direct child in its own
 * process group, with `--remote-debugging-pipe`. The children of this process before and after the launch are compared, and the
 * new group leader with that flag is the browser. Windows has no `ps`, so there the tools keep Playwright's own behavior and layer 1.
 *
 * A fifth layer for what all four can miss (a watchdog that was itself killed, a run of a version without them): every browser
 * carries a mark on its command line, `--design-canvas-run=<pid of the tool>:<project key>`, which Chromium ignores. A run's start
 * (`leftoverBrowsers`) ends the browsers marked with its own project whose tool is gone, since nothing can drive them any more, and
 * only names the rest: a browser with no parent left and no mark of this project cannot be shown to be a canvas run's.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { readdirSync, realpathSync, rmSync, rmdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";

/** What Playwright passes every Chromium it launches over a pipe. A process with it, leading its own group, is the browser. */
export const BROWSER_MARK = "--remote-debugging-pipe";
/** The profile folder Playwright makes for a browser it launched: removed after a hard kill, and never anything else. */
const PROFILE = /[/\\]playwright_chromiumdev_profile-[A-Za-z0-9]+$/;

/**
 * The watchdog, as the `sh` that runs it. Arguments: the browser's process group, its profile folder (or ""), then every pid
 * whose death means the browser must go (the tool itself, and the round that started it). A zombie counts as dead: `kill -0`
 * succeeds on one, which is exactly the state a SIGKILLed tool is in until somebody reaps it. The third argument is the colon-joined
 * list of Playwright's artifacts folders for this browser, removed when empty (`rmdir` never removes anything that holds a file).
 */
export const WATCHDOG = `g="$1"; d="$2"; arts="$3"; shift 3
while :; do
  for p in "$@"; do
    s="$(ps -o state= -p "$p" 2>/dev/null)"
    case "$s" in ""|Z*) break 2 ;; esac
  done
  ps -o command= -p "$g" 2>/dev/null | grep -q -e '${BROWSER_MARK}' || exit 0
  sleep 1
done
kill -9 -- "-$g" 2>/dev/null
case "$d" in */playwright_chromiumdev_profile-*) sleep 1; rm -rf -- "$d" ;; esac
IFS=:
for a in $arts; do case "$a" in */playwright-artifacts-*) rmdir -- "$a" 2>/dev/null ;; esac; done
exit 0
`;

/** Every browser (or browser-like process) this process is responsible for, by the pid of its group leader. */
const tracked = new Map();
/** Child tools started through `spawnTracked`, so a signal can be passed on and waited for. */
const children = new Set();
/** Browser object to the entry that tracks it. */
const byBrowser = new WeakMap();
let hooked = false;
let shuttingDown = false;
/** The code a signal asked this process to end with, for the moment the last child tool has gone. */
let exitCode = null;

/* ------------------------------------------------------------------ finding the browser */

/** `ps -axo pid=,ppid=,pgid=,command=` as records. Exported so the parsing is tested without a process table. */
export function parsePs(text) {
  const out = [];
  for (const line of String(text).split("\n")) {
    const match = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/.exec(line);
    if (match) out.push({ pid: Number(match[1]), ppid: Number(match[2]), pgid: Number(match[3]), command: match[4] });
  }
  return out;
}

/** The process table, or null where there is none to read (Windows, a sandbox without `ps`). */
function snapshot() {
  if (process.platform === "win32") return null;
  try {
    return parsePs(execFileSync("ps", ["-axo", "pid=,ppid=,pgid=,command="], { encoding: "utf8", maxBuffer: 256 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"] }));
  } catch {
    return null;
  }
}

/**
 * The browsers a launch added: direct children of `parent` that lead their own process group, carry the pipe flag, and were not
 * children before. Playwright launches the browser exactly like that, and a child the tool started for another reason does not.
 */
export function pickBrowsers(processes, { parent, before = new Set() }) {
  return processes.filter((one) => one.ppid === parent && one.pgid === one.pid && !before.has(one.pid) && one.command.includes(BROWSER_MARK));
}

/** Does this pid still look like the browser it was when it was tracked? Checked before anything is killed. */
function stillOurs(pid) {
  try {
    const command = execFileSync("ps", ["-o", "command=", "-p", String(pid)], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    return command.includes(BROWSER_MARK);
  } catch {
    return false;
  }
}

/* ------------------------------------------------------------------ the owners a watchdog waits on */

/** This process, and the tool that started it when that tool said so (`CANVAS_OWNER_PID`, set by round.mjs and capture-run.mjs). */
export function ownersOf(env = process.env, self = process.pid) {
  const owners = [self];
  const named = Number(env.CANVAS_OWNER_PID);
  if (Number.isInteger(named) && named > 1 && named !== self) owners.push(named);
  return owners;
}

/** The environment a child tool runs in: it knows who started it, so a killed round takes its capture's browser with it. */
export function childEnv(env = process.env) {
  return { ...env, CANVAS_OWNER_PID: String(process.pid) };
}

/* ------------------------------------------------------------------ tracking and killing */

function startWatchdog(entry) {
  if (process.platform === "win32") return null;
  try {
    const child = spawn("/bin/sh", ["-c", WATCHDOG, "canvas-watchdog", String(entry.pid), entry.dir ?? "", entry.artifacts.join(":"), ...ownersOf().map(String)], { detached: true, stdio: "ignore" });
    child.on("error", () => undefined);
    child.unref();
    return child;
  } catch {
    return null;
  }
}

/** The profile folder out of the browser's command line, when it is Playwright's own under the temp folder. */
function profileOf(command) {
  const found = /--user-data-dir=(\S+)/.exec(command ?? "");
  return found && PROFILE.test(found[1]) && path.resolve(found[1]).startsWith(path.resolve(os.tmpdir())) ? found[1] : null;
}

/**
 * Track a process that leads its own group and kill the whole group if this tool goes. A browser is tracked through
 * `launchTracked`; this is the lower level, exported so the mechanism is tested with a stand-in browser and no Playwright.
 */
export function trackPid(pid, { who = "design-canvas", command = "", artifacts = [] } = {}) {
  hook();
  const entry = { pid, who, dir: profileOf(command), artifacts, watchdog: null, done: false };
  entry.watchdog = startWatchdog(entry);
  tracked.set(pid, entry);
  return entry;
}

function release(entry) {
  if (entry.done) return;
  entry.done = true;
  try {
    entry.watchdog?.kill("SIGKILL");
  } catch {
    /* The watchdog may already have finished. */
  }
  tracked.delete(entry.pid);
}

/** Kill the entry's whole group, only if its leader still looks like the browser, then forget it. Synchronous: it runs at exit. */
function killEntry(entry) {
  if (entry.done) return;
  if (stillOurs(entry.pid)) {
    try {
      process.kill(-entry.pid, "SIGKILL");
    } catch {
      /* Gone between the check and the kill. */
    }
    if (entry.dir) {
      try {
        rmSync(entry.dir, { recursive: true, force: true });
      } catch {
        /* A profile folder that will not go is the temp folder's to clear. */
      }
    }
    /* The empty artifacts folder Playwright made for this browser, which it removes itself on an ordinary close. `rmdir` only
       removes an empty one, so nothing it holds can be lost. */
    for (const dir of entry.artifacts) {
      try {
        rmdirSync(dir);
      } catch {
        /* Not empty, or already gone. */
      }
    }
  }
  release(entry);
}

/** Kill every tracked browser's process group. Synchronous, idempotent, and safe to call from an exit handler. */
export function killTracked() {
  for (const entry of [...tracked.values()]) killEntry(entry);
}

/** How many browsers are tracked now. For the tests, and for a tool that wants to say it left none behind. */
export const trackedCount = () => tracked.size;

function hook() {
  if (hooked) return;
  hooked = true;
  process.on("exit", () => killTracked());
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, () => onSignal(signal));
}

/**
 * A signal ends the run, and ends it clean: the browsers go first, the child tools are told the same thing and waited for (they
 * close their own), and the exit code is the conventional 128 + the signal, which is what a shell reports for a killed job.
 */
function onSignal(signal) {
  const code = 128 + (os.constants.signals[signal] ?? 15);
  killTracked();
  if (shuttingDown) return;
  shuttingDown = true;
  if (children.size === 0) process.exit(code);
  for (const child of children) {
    try {
      child.kill(signal);
    } catch {
      /* Already gone. */
    }
  }
  /* A child that ignores the signal is killed after five seconds: the run was asked to stop. */
  setTimeout(() => {
    for (const child of children) {
      try {
        child.kill("SIGKILL");
      } catch {
        /* Already gone. */
      }
    }
    process.exit(code);
  }, 5000);
  exitCode = code;
}

/** The folders Playwright keeps a browser's downloads and traces in, under the temp folder. */
function artifactFolders() {
  try {
    return readdirSync(os.tmpdir())
      .filter((name) => name.startsWith("playwright-artifacts-"))
      .map((name) => path.join(os.tmpdir(), name));
  } catch {
    return [];
  }
}

/* ------------------------------------------------------------------ the mark, and the browsers earlier runs left */

/** The switch every tracked browser is launched with: the tool's pid, and the project's key once `markProject` named it. */
export const RUN_MARK = "--design-canvas-run=";
let projectKey = null;

/** A project's key: a short hash of its real path, the same for every tool run against it. */
export function keyOfProject(root) {
  let real = root;
  try {
    real = realpathSync(root);
  } catch {
    /* A path that cannot be resolved is keyed as given. */
  }
  return createHash("sha256").update(String(real)).digest("hex").slice(0, 12);
}

/** Name the project this tool runs against, so its browsers carry the project's key in their mark. */
export function markProject(root) {
  projectKey = root ? keyOfProject(root) : null;
}

/** The mark for a browser this process launches now. */
export const runMark = (self = process.pid) => `${RUN_MARK}${self}${projectKey ? `:${projectKey}` : ""}`;

/** `{ tool, project }` out of a command line that carries the mark, else null. */
export function readMark(command) {
  const found = /--design-canvas-run=(\d+)(?::([0-9a-f]+))?(?:\s|$)/.exec(command ?? "");
  return found ? { tool: Number(found[1]), project: found[2] ?? null } : null;
}

/** A process's command line now, or "" when it is gone. */
function commandOf(pid) {
  try {
    return execFileSync("ps", ["-o", "command=", "-p", String(pid)], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  } catch {
    return "";
  }
}

/** Is the pid a live process? A zombie is dead: it is waiting to be reaped and drives nothing. */
function pidAlive(pid) {
  try {
    const state = execFileSync("ps", ["-o", "state=", "-p", String(pid)], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    return state !== "" && !state.startsWith("Z");
  } catch {
    return false;
  }
}

/**
 * What a run's start finds of the browsers other runs left: `{ ended, unknown, running, lines }`.
 *
 *   - `ended`: browsers marked with this project whose tool is gone. With `reap`, each one's whole process group is killed, after
 *     its leader is read again and still carries the same mark, so a recycled pid is never hit.
 *   - `unknown`: browsers whose parent is gone (adopted by pid 1) and that carry no mark of this project, so nothing shows they are
 *     a canvas run's: named with their pids, never ended.
 *   - `running`: browsers of this project's other runs that are still at work (a capture alongside this run): named, since two
 *     runs at once share the app's server.
 *
 * `table`, `alive`, `kill` and `commandNow` are for tests; `project` defaults to the key `markProject` set.
 */
export function leftoverBrowsers({ reap = false, project = projectKey, table = snapshot(), alive = pidAlive, kill = (pid) => process.kill(-pid, "SIGKILL"), commandNow = commandOf, self = process.pid } = {}) {
  const found = { ended: [], unknown: [], running: [], lines: [] };
  if (!table) return found;
  const membersOf = (leader) => table.filter((one) => one.pgid === leader.pid).length;
  /* A watchdog leads its own group and its script names the pipe flag: it is never a browser. */
  for (const leader of table.filter((one) => one.pid === one.pgid && one.command.includes(BROWSER_MARK) && !one.command.includes("canvas-watchdog"))) {
    const mark = readMark(leader.command);
    const ours = Boolean(mark && project && mark.project === project);
    if (ours && mark.tool !== self && alive(mark.tool)) {
      found.running.push({ pid: leader.pid, tool: mark.tool });
      continue;
    }
    if (ours && !alive(mark.tool)) {
      const one = { pid: leader.pid, tool: mark.tool, processes: membersOf(leader) };
      if (reap) {
        const again = readMark(commandNow(leader.pid));
        if (again?.tool !== mark.tool || again?.project !== mark.project) continue;
        try {
          kill(leader.pid);
        } catch {
          continue;
        }
        const dir = profileOf(leader.command);
        if (dir) {
          try {
            rmSync(dir, { recursive: true, force: true });
          } catch {
            /* The temp folder's to clear. */
          }
        }
      }
      found.ended.push(one);
      continue;
    }
    if (leader.ppid === 1) found.unknown.push({ pid: leader.pid, processes: membersOf(leader) });
  }
  const pids = (list) => list.map((one) => one.pid).join(", ");
  const processes = (list) => list.reduce((sum, one) => sum + one.processes, 0);
  if (found.ended.length > 0)
    found.lines.push(
      `${reap ? "ended" : "found"} ${found.ended.length} browser(s) an earlier canvas run of this project left behind (pid ${pids(found.ended)}, ${processes(found.ended)} process(es) in all): the run that opened each is gone`,
    );
  if (found.running.length > 0)
    found.lines.push(`note: another canvas run of this project is at work (tool pid ${[...new Set(found.running.map((one) => one.tool))].join(", ")}): two runs at once share the app's server and slow each other`);
  if (found.unknown.length > 0)
    found.lines.push(
      `note: ${found.unknown.length} headless browser(s) (${processes(found.unknown)} process(es)) are running with nothing left to drive them, and nothing marks them as this project's canvas run, so they are left alone: pid ${pids(found.unknown)}. \`ps -o pid,command -p <pid>\` shows what one is; \`kill -9 -<pid>\` ends one with all its processes`,
    );
  return found;
}

/* ------------------------------------------------------------------ launching and closing */

/**
 * Launch a browser the tool can always account for. `options` are Playwright's launch options; the signal handlers are taken
 * over (Playwright's would leave a tool alive after SIGTERM with its browser already closed under it).
 */
export async function launchTracked(chromium, options = {}, { who = "design-canvas" } = {}) {
  hook();
  const before = new Set((snapshot() ?? []).filter((one) => one.ppid === process.pid).map((one) => one.pid));
  const artifactsBefore = artifactFolders();
  /* Chromium carries the run's mark among its switches; Safari's engine takes no switches, so it is followed by its process alone. */
  const marked = process.platform === "win32" || chromium?.name?.() === "webkit" ? options : { ...options, args: [...(options.args ?? []), runMark()] };
  const handlesBefore = new Set(process._getActiveHandles?.() ?? []);
  const browser = await chromium.launch({ ...marked, handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false });
  /* The browser's own child process, taken from this process's handles: a close that leaves it running keeps the tool alive. */
  const child = (process._getActiveHandles?.() ?? []).find((one) => !handlesBefore.has(one) && one?.constructor?.name === "ChildProcess" && typeof one.pid === "number");
  if (child) childOf.set(browser, child);
  const now = snapshot();
  if (now) {
    const found = pickBrowsers(now, { parent: process.pid, before })[0];
    if (found) {
      const artifacts = artifactFolders().filter((dir) => !artifactsBefore.includes(dir));
      byBrowser.set(browser, trackPid(found.pid, { who, command: found.command, artifacts }));
    }
  }
  return browser;
}

/**
 * Close a browser the ordinary way, with a cap on how long that may take, and then kill whatever is left of its process group.
 * Safe to call twice and on a browser that never tracked. A failed close is not an error: the group kill is the answer to it.
 */
export async function closeBrowser(browser, { capMs = 8000 } = {}) {
  if (!browser) return;
  /* Safari's engine's pictures are encoded by a Chromium page of their own (webkit-shot.mjs): it ends with the browser it served. */
  if (browser.browserType?.()?.name?.() === "webkit") await (await import("./webkit-shot.mjs")).closeEncoder().catch(() => undefined);
  const entry = byBrowser.get(browser);
  let timer;
  try {
    await Promise.race([browser.close(), new Promise((resolve) => (timer = setTimeout(resolve, capMs)))]);
  } catch {
    /* Already closed, or crashed: the kill below finishes the job. */
  } finally {
    clearTimeout(timer);
  }
  if (entry) killEntry(entry);
  await endChild(childOf.get(browser));
}

/** The child process of each launched browser. */
const childOf = new WeakMap();

/**
 * Make sure a closed browser's process is gone. A browser sometimes stays up after an ordinary close, and its handle then keeps
 * the tool from ever returning: it gets a moment to leave by itself, then its process group is killed.
 */
async function endChild(child, graceMs = 1000) {
  const running = () => child && child.exitCode === null && child.signalCode === null;
  if (!running()) return;
  await new Promise((resolve) => {
    const timer = setTimeout(resolve, graceMs);
    child.once("exit", () => {
      clearTimeout(timer);
      resolve();
    });
  });
  if (!running()) return;
  try {
    process.kill(-child.pid, "SIGKILL");
  } catch {
    try {
      child.kill("SIGKILL");
    } catch {
      /* Gone between the check and the kill. */
    }
  }
}

/**
 * How a browser this process launched ended, once it closed under the run: `{ signal, code, stopping }`. Its process gets up to
 * `waitMs` to report its end (the pipe to it closes a moment before). `stopping` is true when this run is being stopped (a signal
 * reached it, or the tool that started it is gone, whose watchdog closes the browser on purpose): such a browser is not opened again.
 */
export async function browserEnd(browser, { waitMs = 1500, env = process.env, alive = pidAlive } = {}) {
  const child = childOf.get(browser);
  if (child && child.exitCode === null && child.signalCode === null)
    await new Promise((resolve) => {
      const timer = setTimeout(resolve, waitMs);
      child.once("exit", () => {
        clearTimeout(timer);
        resolve();
      });
    });
  const owners = ownersOf(env).filter((pid) => pid !== process.pid);
  return { signal: child?.signalCode ?? null, code: child?.exitCode ?? null, stopping: shuttingDown || owners.some((pid) => !alive(pid)) };
}

/**
 * Why a browser closed under a run, as a clause of one line: how its process ended (`browserEnd`), and, when it was killed and memory
 * was short, that this Mac most likely ended it for memory. `memory` is what `checkAppHealth` (app-health.mjs) measured right after,
 * or null: a machine under memory pressure, swapping past its limit, or a server over its limit counts as short.
 */
export function lostBrowserCause(end, memory = null) {
  const gb = (bytes) => `${(bytes / 1024 ** 3).toFixed(1)} GB`;
  const facts = [];
  const machine = memory?.machine;
  if (machine?.level === "warning" || machine?.level === "critical") facts.push(`this Mac was under ${machine.level} memory pressure`);
  if (machine?.swapIn != null && memory?.limits?.swapIn != null && machine.swapIn >= memory.limits.swapIn) facts.push(`swapping in ${Math.round(machine.swapIn / 1024 ** 2)} MB/s`);
  if (memory?.server?.bytes !== undefined && memory?.server?.kept) facts.push(`the server at :${memory.server.port} held ${gb(memory.server.bytes)}`);
  const killed = end?.signal === "SIGKILL";
  if (killed && facts.length > 0) return `its process was killed (SIGKILL) while ${facts.join(", ")}: most likely this Mac ended it for memory`;
  if (killed) return "its process was killed (SIGKILL) from outside the run, as this Mac does to free memory, though memory looked normal right after";
  if (end?.signal) return `its process crashed (${end.signal})${facts.length > 0 ? ` while ${facts.join(", ")}` : ""}`;
  if (end?.code !== null && end?.code !== undefined) return `its process exited with code ${end.code}${facts.length > 0 ? ` while ${facts.join(", ")}` : ""}`;
  return `it closed without its process saying why${facts.length > 0 ? `, while ${facts.join(", ")}` : ""}`;
}

/** Did this error come from a browser, context or page that closed under the call (Playwright's own words)? */
export const closedUnder = (error) => /Target page, context or browser has been closed|Browser has been closed|browser has disconnected|Target closed|Connection closed/i.test(String(error?.message ?? error));

/**
 * A browser for the length of one function, and never longer: closed in a `finally`, whatever the function does. `timeoutMs` is a
 * ceiling for a short job nobody watches (a contact sheet): past it the function is abandoned, the browser is closed and killed,
 * and the caller gets an error naming the ceiling.
 */
export async function withBrowser(chromium, options, run, { who, timeoutMs, capMs } = {}) {
  const browser = await launchTracked(chromium, options, { who });
  let timer;
  try {
    const work = run(browser);
    if (!timeoutMs) return await work;
    work.catch(() => undefined);
    return await Promise.race([
      work,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${who ?? "design-canvas"}: the browser did not finish within ${Number((timeoutMs / 1000).toFixed(1))} seconds`)), timeoutMs);
      }),
    ]);
  } finally {
    clearTimeout(timer);
    await closeBrowser(browser, capMs ? { capMs } : undefined);
  }
}

/* ------------------------------------------------------------------ child tools */

/**
 * Start a child tool without blocking this process, unlike `spawnSync`: the signal handlers above only run between turns of the
 * event loop. The child is told who started it (so a SIGKILL of this
 * process still takes the child's browser with it), a signal is passed on, and what comes back is the exit code a shell would show.
 */
function start(command, args, { tee = true, ...options }, collect) {
  hook();
  return new Promise((resolve) => {
    const child = spawn(command, args, { stdio: collect ? ["inherit", "pipe", "pipe"] : "inherit", ...options, env: childEnv(options.env ?? process.env) });
    children.add(child);
    let output = "";
    if (collect) {
      /* Teed as it arrives, so a long run shows its progress, and kept so the caller can read what it said. `tee: false` only
         keeps it, for a caller that runs several children at once and says each one's output whole. */
      child.stdout.on("data", (chunk) => {
        output += chunk;
        if (tee) process.stdout.write(chunk);
      });
      child.stderr.on("data", (chunk) => {
        output += chunk;
        if (tee) process.stderr.write(chunk);
      });
    }
    let done = false;
    let grace;
    const finish = (status) => {
      if (done) return;
      done = true;
      clearTimeout(grace);
      children.delete(child);
      if (shuttingDown && children.size === 0) process.exit(exitCode ?? status);
      resolve(collect ? { status, output } : status);
    };
    const codeOf = (status, signal) => status ?? (signal ? 128 + (os.constants.signals[signal] ?? 15) : 1);
    child.on("error", () => finish(1));
    child.on("close", (status, signal) => finish(codeOf(status, signal)));
    /* "close" waits until every process holding the child's output pipes lets go, and a process the child started (a bundler
       service, a browser helper) can hold them long after the child itself is gone. Once the child has exited, what it wrote
       gets a moment to arrive, then the step is over and the pipes are let go. */
    child.on("exit", (status, signal) => {
      grace = setTimeout(() => {
        if (collect) {
          child.stdout?.destroy();
          child.stderr?.destroy();
        }
        finish(codeOf(status, signal));
      }, EXIT_GRACE_MS);
    });
  });
}

/** How long a child that has exited gets for the rest of its output to arrive before its step is over (milliseconds). */
export const EXIT_GRACE_MS = 2000;

/** A child tool with its output on this one's, resolving to its exit code. */
export const spawnTracked = (command, args, options = {}) => start(command, args, options, false);

/** A child tool whose output is teed to this one's (unless `tee: false`) and also returned: `{ status, output }`. */
export const spawnCollected = (command, args, options = {}) => start(command, args, options, true);
