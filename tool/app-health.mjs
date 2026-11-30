/**
 * design-canvas: does this machine have the memory a long run needs? Asked before a round, a snap, an exploration round, the
 * preflight's live pass or a capture opens anything (with the dev-server check in `dev-server.mjs`, and at the start of
 * `capture.mjs` and `capture-run.mjs`), so a run that would crawl is one line in a second and not hours of slow frames.
 *
 * What makes every frame of a run crawl is a machine short of memory: one swapping hard right now, so every page the browser
 * opens waits on pages read back from swap, or one at macOS's critical pressure level. That, and only that, stops a run, and
 * only after it was given room: the caller lowers how many pages it opens at once (`ease`), the check waits `SETTLE_MS`, and
 * reads the machine again. The stop line says plainly what was short and what was tried.
 *
 * The server at `appUrl` is measured and said, never a reason to stop. A dev server grows while it compiles pages (a `next dev`
 * of a big app passes 6 GB in its first minutes), so a server over its limit is one line, its size and that the run goes on.
 * The restart advice is kept only for a server the run itself started (`ownServer`), which it can restart safely: it comes back
 * as `restart`, for the caller to act on, and still never stops the run on its own.
 *
 * How memory is measured. On macOS the resident size (RSS) hides most of it: idle pages are compressed and stop being resident,
 * so a server can show 6 GB resident and hold 10 GB. The figure used is the physical footprint (`footprint`, the same number as
 * the MEM column of `top`), compressed memory included; `top` is the fallback and RSS the last one, said as such. On Linux it is
 * the resident plus the swapped size, from /proc.
 *
 * What is measured: the process listening on the port of `appUrl`, and every process under it. A `next dev` is a chain of
 * launchers (`npm run dev`, then `next dev`, tens of megabytes each) above the `next-server` that listens and holds the compiled
 * routes, so the listener and its workers are the server, and the topmost launcher is what stops it as a whole.
 *
 * The machine is judged by what it is doing now: the pages it reads back from swap per second, over two half-second windows
 * one after the other (`vm_stat` on macOS, /proc/vmstat on Linux), and macOS's critical pressure level (or on Linux the stall
 * figures in /proc/pressure/memory), read twice as well. A page read back from swap stalls the process that needs it, so a high
 * swap-in rate held across both windows is a machine where pages load at a crawl. Pages written out to swap are not counted:
 * the system writes them in bursts in the background while the machine keeps working. The swap in use and the warning level
 * are not counted either: on macOS both stay high long after the pressure that raised them, on a machine that works normally.
 *
 * Anything that cannot be measured (another system, a command missing, nothing listening on the port, an address on another
 * host) never stops a run.
 *
 * Limits: the server 6 GB, or a quarter of the memory on a bigger machine (the size past which it is said, not refused);
 * swapping in 300 MB a second. `memory.serverLimitGb` in design-canvas/settings.json sets the server's for a project whose app
 * is simply big (handed over by `loadSettings`), and `CANVAS_SERVER_LIMIT_GB` and `CANVAS_SWAP_RATE_MB` override both for one run.
 *
 * Whether a restart would make the run's own server smaller (`serverVerdict`): one that started under `FRESH_MS` ago is as small
 * as this app's server gets. The largest size a fresh server reached is kept per port (`design-canvas/rounds/server-memory.json`,
 * git-ignored, this machine's own), and a server no more than `GROWTH` times that size is big because the app is big. Only a
 * server grown well past it, or an old one with nothing known about this app's fresh size, is one a restart helps. The age is
 * asked (`ps -o etime=`) only of a server over its limit, or when there is a fresh size to keep.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { execFile } from "node:child_process";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

export const GB = 1024 ** 3;
const MB = 1024 ** 2;
const UNITS = { "": 1, B: 1, K: 1024, M: MB, G: GB, T: 1024 * GB };

/** The live system, as the check reads it. A test passes its own object with the same members. */
export function systemReader() {
  return {
    platform: process.platform,
    /** A command's output, or null when it is missing, fails, or takes over two seconds. */
    run: (command, args) =>
      new Promise((resolve) => {
        execFile(command, args, { timeout: 2_000, maxBuffer: 16 * MB }, (error, stdout) => resolve(error ? null : stdout));
      }),
    read: (file) => readFile(file, "utf8").catch(() => null),
    /** The names and addresses this machine answers to, besides loopback. */
    hostnames: () => [os.hostname(), ...Object.values(os.networkInterfaces()).flat().map((one) => one?.address)].filter(Boolean),
    /** Wait about `ms`, and say how long it really was: a busy machine wakes late, and a rate needs the real length. */
    wait: async (ms) => {
      const at = performance.now();
      await new Promise((resolve) => setTimeout(resolve, ms));
      return performance.now() - at;
    },
  };
}

/* ------------------------------------------------------------------ reading what the commands print */

/** `footprint` (either format): pid to bytes. */
export function parseFootprint(text) {
  const sizes = new Map();
  for (const match of (text ?? "").matchAll(/\[(\d+)\]:[^\n]*?Footprint:\s*([\d.]+)\s*([KMGT]?)B\b/g))
    sizes.set(Number(match[1]), Number(match[2]) * UNITS[match[3]]);
  return sizes;
}

/** `top -l 1 -stats pid,mem`: pid to bytes, from the MEM column (which may carry a trailing + or -). */
export function parseTop(text) {
  const sizes = new Map();
  for (const line of (text ?? "").split("\n")) {
    const match = line.match(/^\s*(\d+)\s+([\d.]+)([BKMGT])[+-]?(?:\s|$)/);
    if (match) sizes.set(Number(match[1]), Number(match[2]) * UNITS[match[3]]);
  }
  return sizes;
}

/** `sysctl -n vm.swapusage`: the swap in use, in bytes, or null. */
export function parseSwap(text) {
  const match = (text ?? "").match(/used\s*=\s*([\d.]+)([KMGT])/);
  return match ? Number(match[1]) * UNITS[match[2]] : null;
}

/** `vm_stat` (macOS): `{ pageSize, swapins, swapouts }` in pages, or null. */
export function parseVmStat(text) {
  const count = (name) => Number((text ?? "").match(new RegExp(`^${name}:\\s+(\\d+)`, "m"))?.[1] ?? NaN);
  const pageSize = Number((text ?? "").match(/page size of (\d+) bytes/)?.[1] ?? NaN);
  const [swapins, swapouts] = [count("Swapins"), count("Swapouts")];
  return [pageSize, swapins, swapouts].every(Number.isFinite) ? { pageSize, swapins, swapouts } : null;
}

/** `ps -o pid=,ppid=,rss=,args=`: pid to `{ pid, ppid, rss, command }`, rss in bytes. */
function parseProcesses(text) {
  const table = new Map();
  for (const line of (text ?? "").split("\n")) {
    const match = line.match(/^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/);
    if (match) table.set(Number(match[1]), { pid: Number(match[1]), ppid: Number(match[2]), rss: Number(match[3]) * 1024, command: match[4].trim() });
  }
  return table;
}

/** A `/proc` file's `Name: <n> kB` field, in bytes, or null. */
function kbField(text, name) {
  const match = (text ?? "").match(new RegExp(`^${name}:\\s*(\\d+)\\s*kB`, "m"));
  return match ? Number(match[1]) * 1024 : null;
}

/** A process's command, short enough for one line: absolute paths cut to their file name, and node named by its script. */
function shortCommand(command = "") {
  const words = command.split(/\s+/).filter(Boolean);
  if (/(?:^|\/)node$/.test(words[0] ?? "") && words.length > 1) words.shift();
  const short = words.map((word) => (word.startsWith("/") ? path.basename(word) : word)).join(" ");
  return short.length > 60 ? `${short.slice(0, 57)}...` : short;
}

/* ------------------------------------------------------------------ the server */

const LOOPBACK = /^(?:localhost|.+\.localhost|127(?:\.\d{1,3}){3}|::1|::|0\.0\.0\.0|0:0:0:0:0:0:0:1)$/i;
/** A parent that only launches the server: a package manager or a framework's own command. Stopping it stops the server. */
const LAUNCHER = /(?:^|[\s/])(?:npm|npx|pnpm|yarn|bun|next|vite|nuxt|astro|remix|turbo)(?:\s|$)/;

/** The processes listening on `port`: `lsof`, else `ss` on Linux. */
async function listenersOn(port, reader) {
  const pids = (text) => [...new Set((text ?? "").split(/\s+/).filter((word) => /^\d+$/.test(word)).map(Number))];
  const found = pids(await reader.run("lsof", ["-nP", `-iTCP:${port}`, "-sTCP:LISTEN", "-t"]));
  if (found.length > 0 || reader.platform !== "linux") return found;
  return [...new Set([...((await reader.run("ss", ["-Hltnp", `sport = :${port}`])) ?? "").matchAll(/pid=(\d+)/g)].map((match) => Number(match[1])))];
}

/** Each pid's memory in bytes, and how it was read: "footprint", "top", "proc" or "rss". */
async function sizesOf(pids, table, reader) {
  if (reader.platform === "linux") {
    const sizes = new Map();
    for (const pid of pids) {
      const status = await reader.read(`/proc/${pid}/status`);
      const resident = kbField(status, "VmRSS");
      if (resident !== null) sizes.set(pid, resident + (kbField(status, "VmSwap") ?? 0));
    }
    if (sizes.size > 0) return { sizes, how: "proc" };
  } else {
    const footprint = parseFootprint(await reader.run("footprint", ["-f", "bytes", "--noCategories", ...pids.flatMap((pid) => ["-p", String(pid)])]));
    if (footprint.size > 0) return { sizes: footprint, how: "footprint" };
    const top = parseTop(await reader.run("top", ["-l", "1", "-stats", "pid,mem", ...pids.flatMap((pid) => ["-pid", String(pid)])]));
    if (top.size > 0) return { sizes: top, how: "top" };
  }
  const resident = new Map(pids.filter((pid) => table.has(pid)).map((pid) => [pid, table.get(pid).rss]));
  return { sizes: resident, how: "rss" };
}

/**
 * The server at `appUrl`: `{ port, pid, label, pids, bytes, how, stop: { pid, label } }`, or `{ why }` when it is not measured
 * (an address on another host asks nothing of this machine).
 */
export async function measureServer(appUrl, reader) {
  let url;
  try {
    url = new URL(appUrl);
  } catch {
    return { why: "not an address" };
  }
  if (!/^https?:$/.test(url.protocol)) return { why: "not a web address" };
  const host = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (!LOOPBACK.test(host) && !reader.hostnames().some((name) => String(name).toLowerCase() === host)) return { why: "on another host" };
  if (reader.platform !== "darwin" && reader.platform !== "linux") return { why: `not measured on ${reader.platform}` };
  const port = Number(url.port || (url.protocol === "https:" ? 443 : 80));
  const [listeners, table] = await Promise.all([listenersOn(port, reader), reader.run("ps", ["-A", "-o", "pid=,ppid=,rss=,args="]).then(parseProcesses)]);
  if (listeners.length === 0) return { why: `nothing listening on :${port} was found` };

  /* The listeners and every process under them: a dev server's compile workers hold memory of their own. */
  const children = new Map();
  for (const one of table.values()) children.set(one.ppid, [...(children.get(one.ppid) ?? []), one.pid]);
  const pids = [];
  for (const queue = [...listeners]; queue.length > 0; ) {
    const pid = queue.shift();
    if (pids.includes(pid)) continue;
    pids.push(pid);
    queue.push(...(children.get(pid) ?? []));
  }
  const { sizes, how } = await sizesOf(pids, table, reader);
  if (sizes.size === 0) return { why: "its memory could not be read" };

  const pid = listeners[0];
  let stop = pid;
  for (let parent = table.get(table.get(stop)?.ppid); parent && parent.pid > 1 && LAUNCHER.test(parent.command); parent = table.get(parent.ppid)) stop = parent.pid;
  const labelOf = (one) => shortCommand(table.get(one)?.command) || `pid ${one}`;
  return {
    port,
    pid,
    label: labelOf(pid),
    pids,
    bytes: pids.reduce((sum, one) => sum + (sizes.get(one) ?? 0), 0),
    how,
    stop: { pid: stop, label: labelOf(stop) },
  };
}

/* ------------------------------------------------------------------ the machine */

const MAC_LEVELS = { 1: "normal", 2: "warning", 4: "critical" };
/* /proc/vmstat counts pages, and Linux pages are 4 KB on the machines this runs on. */
const LINUX_PAGE = 4096;

/** The swap counters now: `{ swapins, swapouts }` in bytes, or null. */
async function swapCounters(reader) {
  if (reader.platform === "linux") {
    const text = await reader.read("/proc/vmstat");
    const count = (name) => Number((text ?? "").match(new RegExp(`^${name} (\\d+)`, "m"))?.[1] ?? NaN);
    const [swapins, swapouts] = [count("pswpin"), count("pswpout")];
    return Number.isFinite(swapins) && Number.isFinite(swapouts) ? { swapins: swapins * LINUX_PAGE, swapouts: swapouts * LINUX_PAGE } : null;
  }
  const counters = parseVmStat(await reader.run("vm_stat", []));
  return counters && { swapins: counters.swapins * counters.pageSize, swapouts: counters.swapouts * counters.pageSize };
}

/** The pressure level, the swap in use and the memory size, read once. */
async function levels(reader) {
  if (reader.platform === "linux") {
    const [meminfo, pressure] = await Promise.all([reader.read("/proc/meminfo"), reader.read("/proc/pressure/memory")]);
    const ram = kbField(meminfo, "MemTotal");
    const available = kbField(meminfo, "MemAvailable");
    const swapTotal = kbField(meminfo, "SwapTotal");
    const swap = swapTotal === null ? null : swapTotal - (kbField(meminfo, "SwapFree") ?? 0);
    const stall = (kind) => Number((pressure ?? "").match(new RegExp(`^${kind} avg10=([\\d.]+)`, "m"))?.[1] ?? NaN);
    let level = null;
    /* A tenth of the last ten seconds with every task stalled on memory is as deep as macOS's critical level. */
    if (pressure) level = stall("full") >= 10 ? "critical" : stall("some") >= 10 ? "warning" : "normal";
    else if (ram && available !== null) level = available < ram * 0.05 ? "critical" : available < ram * 0.1 ? "warning" : "normal";
    return { level, swap, ram };
  }
  if (reader.platform !== "darwin") return { level: null, swap: null, ram: null };
  const [ram, swap, level] = await Promise.all(
    ["hw.memsize", "vm.swapusage", "kern.memorystatus_vm_pressure_level"].map((name) => reader.run("sysctl", ["-n", name])),
  );
  return { level: MAC_LEVELS[Number(level)] ?? null, swap: parseSwap(swap), ram: Number(ram) > 0 ? Number(ram) : null };
}

/**
 * The machine over one window of `windowMs`: `{ level, swap, ram, swapIn, swapOut }`. level "normal", "warning", "critical" or
 * null; swap in use and memory size in bytes; swapIn and swapOut in bytes per second over the window, or null.
 */
export async function measureMachine(reader, { windowMs = 500 } = {}) {
  if (reader.platform !== "darwin" && reader.platform !== "linux") return { level: null, swap: null, ram: null, swapIn: null, swapOut: null };
  const before = await swapCounters(reader);
  const [now, waited] = await Promise.all([levels(reader), before ? reader.wait(windowMs) : 0]);
  const after = before && (await swapCounters(reader));
  const seconds = Math.max(waited, 1) / 1000;
  return {
    ...now,
    swapIn: after ? Math.max(0, after.swapins - before.swapins) / seconds : null,
    swapOut: after ? Math.max(0, after.swapouts - before.swapouts) / seconds : null,
  };
}

/**
 * The processes holding the most memory now, biggest first, for the line that asks to free some: `top`'s MEM column is the
 * footprint, compressed memory included, for every process in one sample (about a second, three under pressure), which is paid
 * only by a run that stops. A process under 1 GB is not worth quitting for this, so it is left out.
 */
async function biggestHolders(reader, count = 3) {
  if (reader.platform !== "darwin") return [];
  const [top, ps] = await Promise.all([
    reader.run("top", ["-l", "1", "-o", "mem", "-n", String(count), "-stats", "pid,mem"]),
    reader.run("ps", ["-A", "-o", "pid=,ppid=,rss=,args="]),
  ]);
  const table = parseProcesses(ps);
  /* A name and, when it reads as one, its second word: "next build", "Cursor Helper", but "next-server" and "claude" alone. */
  const name = (pid) => {
    const [first, second] = shortCommand(table.get(pid)?.command).split(" ");
    return (second && !/^[-(]|\//.test(second) ? `${first} ${second}` : first) || `pid ${pid}`;
  };
  return [...parseTop(top).entries()]
    .filter(([, bytes]) => bytes >= GB)
    .sort((a, b) => b[1] - a[1])
    .slice(0, count)
    .map(([pid, bytes]) => `${name(pid)} (pid ${pid}, ${gb(bytes)})`);
}

/* ------------------------------------------------------------------ the verdict */

const rate = (bytes) => `${bytes < 10 * MB ? (bytes / MB).toFixed(1) : Math.round(bytes / MB)} MB/s`;
const gb = (bytes) => (bytes < GB ? `${Math.round(bytes / MB)} MB` : `${(bytes / GB).toFixed(1)} GB`);
const limitGb = (bytes) => `${Number.isInteger(bytes / GB) ? bytes / GB : (bytes / GB).toFixed(1)} GB`;

/**
 * The limits: the environment's, else the server's from the settings (`settingsGb`, `memory.serverLimitGb`), else the server 6 GB
 * or a quarter of the memory (bytes), and swapping in 300 MB a second.
 */
export function limitsFrom(env, ram, settingsGb = null) {
  const given = (value, unit) => (Number(value) > 0 ? Number(value) * unit : null);
  return {
    server: given(env.CANVAS_SERVER_LIMIT_GB, GB) ?? given(settingsGb, GB) ?? Math.max(6 * GB, ram ? ram / 4 : 0),
    swapIn: given(env.CANVAS_SWAP_RATE_MB, MB) ?? 300 * MB,
  };
}

/* ------------------------------------------------------------------ the project's own memory facts */

/** A server that started this recently is as small as this app's server gets: a restart cannot make it smaller. */
export const FRESH_MS = 15 * 60_000;
/** A server up to this many times the size a fresh one reached is big because the app is big, not because it grew. */
export const GROWTH = 1.5;

/**
 * The project's memory facts, handed over by `loadSettings` (project-settings.mjs) so every tool that measures a server uses
 * them without passing them: the server limit from `memory.serverLimitGb` (null for none) and the file a fresh server's size is
 * kept in (null keeps nothing).
 */
const project = { serverLimitGb: null, baselineFile: null };
export function useProjectMemory({ serverLimitGb = null, baselineFile = null } = {}) {
  project.serverLimitGb = serverLimitGb;
  project.baselineFile = baselineFile;
}

/** Where a project keeps its servers' fresh sizes: the git-ignored rounds folder, since the sizes are this machine's. */
export const baselineFileOf = (canvasDir) => path.join(canvasDir, "rounds", "server-memory.json");

/** `ps -o etime=` (`[[dd-]hh:]mm:ss`) in milliseconds, or null for anything else. */
export function parseElapsed(text) {
  const match = String(text ?? "").trim().match(/^(?:(\d+)-)?(?:(\d{1,2}):)?(\d{1,2}):(\d{2})$/);
  if (!match) return null;
  const [days, hours, minutes, seconds] = match.slice(1).map((one) => Number(one ?? 0));
  return (((days * 24 + hours) * 60 + minutes) * 60 + seconds) * 1000;
}

/** How long ago the process `pid` started, in milliseconds, or null when it cannot be read. */
export async function serverAge(pid, reader) {
  return parseElapsed(await reader.run("ps", ["-o", "etime=", "-p", String(pid)]));
}

/** The largest size a fresh server on `port` reached, in bytes, from `file`, or null. */
export function freshSizeOf(file, port) {
  if (!file) return null;
  try {
    const bytes = JSON.parse(readFileSync(file, "utf8"))?.[String(port)]?.freshBytes;
    return Number(bytes) > 0 ? Number(bytes) : null;
  } catch {
    return null;
  }
}

/** Keep `bytes` as the fresh size on `port` when it is larger than the one kept. A file that cannot be written keeps nothing. */
function keepFreshSize(file, port, bytes) {
  if (!file || !(bytes > (freshSizeOf(file, port) ?? 0))) return;
  try {
    let kept = {};
    try {
      kept = JSON.parse(readFileSync(file, "utf8")) ?? {};
    } catch {
      kept = {};
    }
    if (!kept || typeof kept !== "object" || Array.isArray(kept)) kept = {};
    kept[String(port)] = { freshBytes: Math.round(bytes), at: new Date().toISOString() };
    mkdirSync(path.dirname(file), { recursive: true });
    const temporary = `${file}.${process.pid}.tmp`;
    writeFileSync(temporary, `${JSON.stringify(kept, null, 2)}\n`);
    renameSync(temporary, file);
  } catch {
    /* Nothing kept: the next fresh server is measured again. */
  }
}

/**
 * The one verdict on a server's size, shared by every tool that measures one: `{ verdict, restartHelps }`. "under" is within the
 * limit; "fresh" started under `FRESH_MS` ago; "usual" is no more than `GROWTH` times what a fresh server of this app reached
 * (`freshBytes`); "grown" is the rest, the only one a restart helps. `ageMs` and `freshBytes` are null when unknown.
 */
export function serverVerdict({ bytes, limit, ageMs = null, freshBytes = null }) {
  if (!(bytes > limit)) return { verdict: "under", restartHelps: false };
  if (ageMs !== null && ageMs <= FRESH_MS) return { verdict: "fresh", restartHelps: false };
  if (freshBytes && bytes <= freshBytes * GROWTH) return { verdict: "usual", restartHelps: false };
  return { verdict: "grown", restartHelps: true };
}

/** How long a machine short of memory is given, after the caller lowered what it opens at once, before the run stops. */
export const SETTLE_MS = 15_000;

/** A machine that cannot serve a run now: in critical pressure, or reading pages back from swap past the limit. */
const thrashing = (machine, limits) => machine.level === "critical" || (machine.swapIn !== null && machine.swapIn >= limits.swapIn);

/** How a server is stopped as a whole: its topmost launcher, named so the pid can be checked before it is used. */
export const stopClause = ({ stop, server }) => `stop it (\`kill ${stop.pid}\`${stop.pid === server.pid ? "" : `, its \`${stop.label}\``})`;

/** The fix when the caller has nothing more specific: stop the server and start it again. */
const restartFix = (found) => `${stopClause(found)} and start it again`;

/** The advice for the run's own server grown well past a fresh one: a restart gives the memory back. Never a stop on its own. */
function restartLine(appUrl, server, limits, fix) {
  const holds = server.pids.length > 1 ? ` and ${server.pids.length - 1} process(es) under it, together` : ", which holds";
  const how = server.how === "rss" ? " (resident size, which leaves out compressed memory)" : "";
  const past = server.freshBytes ? ` and well past the ${gb(server.freshBytes)} a fresh server of this app holds` : "";
  return (
    `${appUrl} is served by pid ${server.pid} (\`${server.label}\`)${holds} ${gb(server.bytes)} of memory${how}, over the ` +
    `${limitGb(limits.server)} limit${past}; a restart would give it back: ${fix({ stop: server.stop, server })}.`
  );
}

/** A server over its limit: its size, said once, and that the run goes on. A dev server grows while it compiles pages. */
function bigServerLine(server, limits) {
  return (
    `the server at :${server.port} holds ${gb(server.bytes)}${server.how === "rss" ? " resident" : ""}, over ${limitGb(limits.server)}, ` +
    `as a dev server grows while it compiles pages; the run goes on, and stops for memory only if this Mac runs short`
  );
}

/** What the machine is short of, in a few words: "under critical memory pressure, swapping in 450 MB/s, 20.5 GB of swap in use". */
function shortOf(machine) {
  const swap = machine.swap !== null ? `${gb(machine.swap)} of swap in use` : null;
  const swapping = machine.swapIn !== null ? `swapping in ${rate(machine.swapIn)}` : null;
  return machine.swapIn !== null && machine.level !== "critical"
    ? [swapping, swap, machine.level && `memory pressure ${machine.level}`].filter(Boolean).join(", ")
    : ["under critical memory pressure", swapping, swap].filter(Boolean).join(", ");
}

/** The stop: what was short, what was tried, and who holds the memory. */
function machineLine(machine, holders, { eased, settleMs }) {
  const tried = `${eased ? `${eased} and ` : ""}a ${Math.round(settleMs / 1000)} second wait did not ease it`;
  const biggest = holders.length > 0 ? `, biggest first: ${holders.join(", ")};` : ",";
  return `this Mac is short of memory (${shortOf(machine)}), and ${tried}, so every page would load at a crawl: quit what is not needed${biggest} then run again.`;
}

function passLine(server, machine, limits, ms) {
  const parts = [];
  if (server?.kept) parts.push(bigServerLine(server, limits));
  else if (server?.bytes !== undefined)
    parts.push(`the server at :${server.port} holds ${gb(server.bytes)}${server.how === "rss" ? " resident" : ""} (limit ${limitGb(limits.server)})`);
  else if (server) parts.push(`the server is not measured (${server.why})`);
  const machineParts = [
    machine.level ? `memory pressure ${machine.level}` : "memory pressure not measured",
    machine.swapIn !== null ? `swapping in ${rate(machine.swapIn)} (limit ${rate(limits.swapIn)})` : "swap rate not measured",
    machine.swap !== null ? `${gb(machine.swap)} of swap in use` : null,
  ];
  parts.push(machineParts.filter(Boolean).join(", "));
  return `memory: ${parts.join("; ")} (${Math.round(ms)} ms)`;
}

/**
 * The check: `{ problem, line, server, machine, limits, serverNote, restart, relief }`. `problem` is the one line that stops the
 * run, else null: only a machine short of memory stops one. `line` is what was measured, printed by a run that goes on.
 * `serverNote` is the line for a server over its limit (also inside `line`), for a caller that says it once mid-run. `restart` is
 * the restart advice, given only for the run's own server (`ownServer`) grown past what a fresh one holds, else null. `relief`
 * says what eased a machine that was short, else null.
 *
 * `appUrl` null measures the machine only (a run that serves its own build, or photographs a native app). `fix({ stop, server })`
 * names how this tool's server is restarted. The machine is read over a window of `windowMs` while the server is measured; a
 * reading over the line is taken again over a second window; when that one is over too, `ease(machine)` is called (the caller
 * opens fewer pages at once and says so, or returns null when it has nothing left to lower), the check waits `settleMs`, and only
 * a machine still short after that stops the run. `serverLimitGb` and `baselineFile` are the project's (`useProjectMemory`)
 * unless given. The server's record carries `ageMs` and `freshBytes` when read.
 */
export async function checkAppHealth({
  appUrl = null,
  fix = restartFix,
  reader = systemReader(),
  env = process.env,
  windowMs = 500,
  settleMs = SETTLE_MS,
  ownServer = false,
  ease = null,
  serverLimitGb = project.serverLimitGb,
  baselineFile = project.baselineFile,
} = {}) {
  const started = performance.now();
  try {
    const [server, first] = await Promise.all([appUrl ? measureServer(appUrl, reader) : null, measureMachine(reader, { windowMs })]);
    let machine = first;
    const limits = limitsFrom(env, machine.ram, serverLimitGb);
    let restart = null;
    if (server?.bytes !== undefined && (server.bytes > limits.server || baselineFile)) {
      server.ageMs = await serverAge(server.pid, reader).catch(() => null);
      if (server.ageMs !== null && server.ageMs <= FRESH_MS) keepFreshSize(baselineFile, server.port, server.bytes);
      server.freshBytes = freshSizeOf(baselineFile, server.port);
      const { verdict, restartHelps } = serverVerdict({ bytes: server.bytes, limit: limits.server, ageMs: server.ageMs, freshBytes: server.freshBytes });
      if (verdict !== "under") server.kept = verdict;
      if (restartHelps && ownServer) restart = restartLine(appUrl, server, limits, fix);
    }
    const serverNote = server?.kept ? bigServerLine(server, limits) : null;
    const twice = async () => {
      const one = await measureMachine(reader, { windowMs });
      /* Swapping comes in bursts of a second or two while the machine works normally: only a second window over the line right
         after the first counts. */
      return thrashing(one, limits) ? measureMachine(reader, { windowMs }) : one;
    };
    let relief = null;
    if (thrashing(machine, limits)) {
      machine = await measureMachine(reader, { windowMs });
      if (thrashing(machine, limits)) {
        const before = machine;
        const eased = ease ? await Promise.resolve(ease(machine)).catch(() => null) : null;
        await reader.wait(settleMs);
        machine = await twice();
        if (thrashing(machine, limits))
          return { problem: machineLine(machine, await biggestHolders(reader), { eased, settleMs }), line: null, server, machine, limits, serverNote, restart, relief };
        relief = `this Mac was short of memory (${shortOf(before)}); ${eased ? `${eased}, ` : ""}after a ${Math.round(settleMs / 1000)} second wait it eased, and the run goes on`;
      }
    }
    const line = passLine(server, machine, limits, performance.now() - started);
    return { problem: null, line: relief ? `${line}; ${relief}` : line, server, machine, limits, serverNote, restart, relief };
  } catch (error) {
    /* A check that cannot read the system never stops a run. */
    return { problem: null, line: `memory: not measured (${String(error?.message ?? error).split("\n")[0]})`, serverNote: null, restart: null, relief: null };
  }
}
