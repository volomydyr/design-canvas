/**
 * The memory check before a long run (tool/app-health.mjs): the server at `appUrl` is measured by its real footprint (compressed
 * memory included, the way macOS keeps idle pages), the machine by what it swaps in now and its critical pressure (never by the
 * swap in use, which stays high on a machine that works normally). Only a machine still short of memory after the run opened
 * fewer pages and waited stops the run, in one line that says what was short; a big server is said and the run goes on, with the
 * restart advice only for a server the run started itself. Anything that cannot be measured never stops a run, and the whole
 * check costs well under a second.
 *
 * Every measurement here is injected (a fake `lsof`, `ps`, `footprint`, `top`, `sysctl`, `vm_stat` and /proc), except the one
 * timing test,
 * which reads this machine for real and only asserts the time and the shape.
 */
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { after, test } from "node:test";

import { checkAppHealth, GB, limitsFrom, measureMachine, measureServer, parseFootprint, parseSwap, parseTop, parseVmStat, systemReader } from "../app-health.mjs";
import { checkDevServer } from "../dev-server.mjs";

const TOOL_DIR = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const made = [];
const servers = [];
after(() => {
  for (const server of servers) server.close();
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

/* ------------------------------------------------------------------ the fake system */

/** The process table of a `next dev` started with `npm run dev`, as `ps -A -o pid=,ppid=,rss=,args=` prints it. */
const PS = [
  "    1     0  12000 /sbin/launchd",
  "44771     1   2672 npm run dev --port 3040",
  "44842 44771   2672 node /Users/me/app/node_modules/.bin/next dev --port 3040",
  "96218 44842 1511824 next-server (v14.2.18)",
  "96300 96218  40000 /usr/local/bin/node /Users/me/app/node_modules/next/dist/compiled/jest-worker/processChild.js",
  " 5000     1 3000000 /Applications/Safari.app/Contents/MacOS/Safari",
  " 5100     1 2000000 /Applications/Cursor.app/Contents/MacOS/Cursor",
  "",
].join("\n");

/** `footprint -f bytes --noCategories -p <pid>...`, in the format it prints (one block per process, then a summary). */
function footprintOut(sizes) {
  const blocks = Object.entries(sizes).map(
    ([pid, bytes]) =>
      `======================================================================\nnode [${pid}]: 64-bit    Footprint: ${Math.round(bytes)} B (16384 bytes per page)\n======================================================================\n\nAuxiliary data:\n    phys_footprint: ${Math.round(bytes)} B\n`,
  );
  return `${blocks.join("\n")}\n======================================================================\nSummary Footprint: ${Math.round(Object.values(sizes).reduce((a, b) => a + b, 0))} B\n`;
}

/** The machine as `sysctl -n <name>` answers it: 24 GB of memory, a pressure level, and the swap in use in megabytes. */
function sysctlOf({ level = 1, swapMb = 2048, ram = 24 * GB } = {}) {
  return (args) =>
    ({
      "hw.memsize": `${ram}\n`,
      "vm.swapusage": `total = 15360.00M  used = ${swapMb.toFixed(2)}M  free = 1163.88M  (encrypted)\n`,
      "kern.memorystatus_vm_pressure_level": `${level}\n`,
    })[args.at(-1)] ?? null;
}

/**
 * A system to measure: `commands` answers each command by name (a string, or a function of its arguments); a command not named
 * is missing, as on a machine without it. Every call is recorded.
 */
function fakeReader({ platform = "darwin", commands = {}, files = {}, hostnames = [] } = {}) {
  const calls = [];
  return {
    calls,
    platform,
    run: async (command, args) => {
      calls.push([command, ...args].join(" "));
      const answer = commands[command];
      return typeof answer === "function" ? answer(args) : (answer ?? null);
    },
    read: async (file) => files[file] ?? null,
    hostnames: () => hostnames,
    /* No real wait: the window is taken as exactly as long as asked. */
    wait: async (ms) => ms,
  };
}

/**
 * `vm_stat` as it prints on Apple silicon (16 KB pages). Each half-second window swaps in at the next rate of `swapIn` (megabytes
 * a second; the last one repeats) and swaps out at `swapOut`: a window is two calls, its start and its end.
 */
function vmStatAt(swapIn, swapOut = 0) {
  const rates = [swapIn].flat();
  let calls = 0;
  let swapins = 322412805;
  let swapouts = 415001361;
  const pages = (mbs) => Math.round((mbs * 1024 ** 2 * 0.5) / 16384);
  return () => {
    if (calls % 2 === 1) {
      swapins += pages(rates[Math.min((calls - 1) / 2, rates.length - 1)]);
      swapouts += pages(swapOut);
    }
    calls += 1;
    return [
      "Mach Virtual Memory Statistics: (page size of 16384 bytes)",
      "Pages free:                                     3495.",
      "Pageins:                                  1354491441.",
      "Pageouts:                                   13623027.",
      `Swapins:                                   ${swapins}.`,
      `Swapouts:                                  ${swapouts}.`,
      "",
    ].join("\n");
  };
}

/** A Mac serving `next dev` on :3040 whose server holds `serverGb`, at the given pressure and swap. */
function mac({ serverGb = 1.2, level = 1, swapMb = 2048, swapIn = 2, swapOut = 0, footprint = true, top = false, elapsed = null } = {}) {
  return fakeReader({
    commands: {
      lsof: (args) => (args.some((one) => one === "-iTCP:3040") ? "96218\n" : null),
      ps: (args) => (args.includes("etime=") ? (elapsed === null ? null : `${elapsed}\n`) : PS),
      footprint: footprint
        ? (args) => {
            const asked = args.filter((_, at) => args[at - 1] === "-p").map(Number);
            const all = { 96218: serverGb * GB, 96300: 0.2 * GB, 5000: 2.9 * GB, 5100: 2.1 * GB };
            return footprintOut(Object.fromEntries(asked.filter((pid) => all[pid]).map((pid) => [pid, all[pid]])));
          }
        : null,
      /* Sorted by memory (`-o mem`), the biggest holders on the machine; otherwise the server's own pids, when asked to answer. */
      top: (args) =>
        args.includes("-o")
          ? `PID    MEM\n5000   2970M\n5100   2150M\n96218  ${Math.round(serverGb * 1024)}M\n`
          : top
            ? `PID    MEM   CMPRS\n96218  ${Math.round(serverGb * 1024)}M+ 4920M\n96300  200M  10M\n`
            : null,
      sysctl: sysctlOf({ level, swapMb }),
      vm_stat: vmStatAt(swapIn, swapOut),
    },
  });
}

/** The fix a round-like tool names: stop the server, start a fresh dev server. */
const devFix = ({ stop }) => `stop it (\`kill ${stop.pid}\`, its \`${stop.label}\`) and start a fresh dev server with \`npm run dev\``;

/** The check with no environment overrides and no wait before the second reading of the pressure, unless the test says. */
const check = (options) => checkAppHealth({ env: {}, fix: devFix, ...options });

const ONE_LINE = (line) => {
  assert.ok(line, "a line");
  assert.doesNotMatch(line, /\n/, "one line");
  assert.doesNotMatch(line, /[–—]/, "no dashes");
};

/* ------------------------------------------------------------------ reading the commands */

test("the footprint, top's MEM column and the swap are read in the units each prints", () => {
  assert.deepEqual(parseFootprint(footprintOut({ 96218: 6526989576, 44842: 44259328 })), new Map([[96218, 6526989576], [44842, 44259328]]));
  assert.equal(parseFootprint("node [96218]: 64-bit    Footprint: 5592 MB (16384 bytes per page)").get(96218), 5592 * 1024 ** 2);
  assert.deepEqual([...parseTop("PID    MEM   CMPRS\n96218  6279M+ 4920M\n44842  42M   37M  \n").entries()], [
    [96218, 6279 * 1024 ** 2],
    [44842, 42 * 1024 ** 2],
  ]);
  assert.equal(parseSwap("total = 15360.00M  used = 14196.12M  free = 1163.88M  (encrypted)"), 14196.12 * 1024 ** 2);
  assert.equal(parseSwap("total = 0.00M  used = 0.00M  free = 0.00M"), 0);
  assert.equal(parseSwap("nothing here"), null);
});

/* ------------------------------------------------------------------ what is measured */

test("the server is the listener on appUrl's port and everything under it; the launchers above it are where it is stopped", async () => {
  const server = await measureServer("http://localhost:3040/tasks", mac({ serverGb: 12.1 }));
  assert.deepEqual(server.pids.sort(), [96218, 96300], "the listener and its worker, not npm or next dev above it");
  assert.ok(Math.abs(server.bytes - 12.3 * GB) < 0.01 * GB, `${server.bytes / GB} GB`);
  assert.equal(server.how, "footprint");
  assert.equal(server.pid, 96218);
  assert.equal(server.label, "next-server (v14.2.18)");
  assert.equal(server.stop.pid, 44771, "the topmost launcher, `npm run dev`, so the whole server stops");
  assert.equal(server.stop.label, "npm run dev --port 3040");
});

test("without footprint, top's MEM is used; without both, the resident size, said as such", async () => {
  const viaTop = await measureServer("http://localhost:3040", mac({ serverGb: 12.1, footprint: false, top: true }));
  assert.equal(viaTop.how, "top");
  assert.ok(viaTop.bytes > 12 * GB);
  const viaRss = await measureServer("http://localhost:3040", mac({ serverGb: 12.1, footprint: false, top: false }));
  assert.equal(viaRss.how, "rss");
  assert.ok(Math.abs(viaRss.bytes - (1511824 + 40000) * 1024) < 1024);
});

test("an address on another host, nothing listening, another system or missing commands: the server is not measured", async () => {
  const remote = mac();
  assert.equal((await measureServer("https://staging.example.com", remote)).bytes, undefined);
  assert.equal(remote.calls.length, 0, "a remote address asks nothing of this machine");
  assert.match((await measureServer("https://staging.example.com", remote)).why, /another host/);
  assert.match((await measureServer("http://localhost:4999", mac())).why, /nothing listening/);
  assert.match((await measureServer("http://localhost:3040", fakeReader({ platform: "win32" }))).why, /not measured on win32/);
  assert.match((await measureServer("http://localhost:3040", fakeReader())).why, /nothing listening/);
  assert.equal((await measureServer("not an address", mac())).bytes, undefined);
});

test("the machine's own address and loopback forms count as this machine", async () => {
  const reader = mac({ serverGb: 2 });
  reader.hostnames = () => ["merlin.local", "192.168.1.20"];
  for (const address of ["http://127.0.0.1:3040", "http://[::1]:3040", "http://0.0.0.0:3040", "http://merlin.local:3040", "http://192.168.1.20:3040", "http://app.localhost:3040"])
    assert.equal((await measureServer(address, reader)).pid, 96218, address);
});

test("the machine: pressure level, swap in use and memory size from sysctl, swap rates from vm_stat over the window", async () => {
  assert.deepEqual(await measureMachine(mac({ level: 4, swapMb: 21000, swapIn: 40, swapOut: 120 })), {
    level: "critical",
    swap: 21000 * 1024 ** 2,
    ram: 24 * GB,
    swapIn: 40 * 1024 ** 2,
    swapOut: 120 * 1024 ** 2,
  });
  assert.equal((await measureMachine(mac({ level: 2 }))).level, "warning");
  assert.equal((await measureMachine(mac({ level: 1 }))).level, "normal");
  assert.deepEqual(await measureMachine(fakeReader()), { level: null, swap: null, ram: null, swapIn: null, swapOut: null });
  assert.deepEqual(parseVmStat(vmStatAt(2)()), { pageSize: 16384, swapins: 322412805, swapouts: 415001361 });
});

test("on Linux: resident plus swapped size from /proc, and the pressure stall figures", async () => {
  const reader = fakeReader({
    platform: "linux",
    commands: { lsof: "700\n", ps: "    1     0  1000 /sbin/init\n  690     1  2000 npm run dev\n  700   690 4000000 node /srv/app/node_modules/.bin/vite\n" },
    files: {
      "/proc/700/status": "Name:\tnode\nVmRSS:\t 9000000 kB\nVmSwap:\t 3000000 kB\n",
      "/proc/meminfo": "MemTotal:       32000000 kB\nMemAvailable:    8000000 kB\nSwapTotal:       8000000 kB\nSwapFree:        2000000 kB\n",
      "/proc/pressure/memory": "some avg10=31.00 avg60=20.00 avg300=5.00 total=1\nfull avg10=12.50 avg60=8.00 avg300=2.00 total=1\n",
      "/proc/vmstat": "nr_free_pages 1000\npswpin 5000\npswpout 9000\n",
    },
  });
  const server = await measureServer("http://localhost:5173", reader);
  assert.equal(server.bytes, 12000000 * 1024);
  assert.equal(server.how, "proc");
  assert.equal(server.stop.pid, 690);
  const machine = await measureMachine(reader);
  assert.equal(machine.level, "critical");
  assert.equal(machine.swap, 6000000 * 1024);
  assert.equal(machine.ram, 32000000 * 1024);
  assert.equal(machine.swapIn, 0, "the counters did not move over the window");
  reader.read = async (file) => ({ "/proc/meminfo": "MemTotal: 32000000 kB\nMemAvailable: 30000000 kB\nSwapTotal: 0 kB\nSwapFree: 0 kB\n" })[file] ?? null;
  assert.equal((await measureMachine(reader)).level, "normal", "no stall figures: the available memory decides");
});

/* ------------------------------------------------------------------ the limits */

test("the server limit is 6 GB, or a quarter of the memory on a bigger machine; the swap-in limit 300 MB a second", () => {
  const MBS = 1024 ** 2;
  assert.deepEqual(limitsFrom({}, 24 * GB), { server: 6 * GB, swapIn: 300 * MBS });
  assert.deepEqual(limitsFrom({}, 64 * GB), { server: 16 * GB, swapIn: 300 * MBS });
  assert.deepEqual(limitsFrom({}, 16 * GB), { server: 6 * GB, swapIn: 300 * MBS });
  assert.deepEqual(limitsFrom({}, null), { server: 6 * GB, swapIn: 300 * MBS });
  assert.deepEqual(limitsFrom({ CANVAS_SERVER_LIMIT_GB: "20", CANVAS_SWAP_RATE_MB: "500" }, 24 * GB), { server: 20 * GB, swapIn: 500 * MBS });
  assert.deepEqual(limitsFrom({ CANVAS_SERVER_LIMIT_GB: "lots" }, 24 * GB), { server: 6 * GB, swapIn: 300 * MBS }, "an unreadable value keeps the default");
});

/* ------------------------------------------------------------------ the verdict */

test("a big server on a Mac with no memory pressure goes on: its size in one line, never a failure, and no restart", async () => {
  const reader = mac({ serverGb: 6.5, elapsed: "2-01:00:00" });
  const { problem, line, serverNote, restart } = await check({ appUrl: "http://localhost:3040", reader, env: {}, fix: devFix });
  assert.equal(problem, null);
  assert.equal(restart, null, "the reviewer's own server is never told to restart");
  ONE_LINE(line);
  assert.match(line, /^memory: the server at :3040 holds 6\.7 GB, over 6 GB, as a dev server grows while it compiles pages; the run goes on, and stops for memory only if this Mac runs short; memory pressure normal/);
  assert.doesNotMatch(line, /kill|crawl|restart/);
  assert.equal(serverNote, line.slice("memory: ".length, line.indexOf("; memory pressure")), "the same words, for a caller that says it once mid-run");
  const huge = await check({ appUrl: "http://localhost:3040", reader: mac({ serverGb: 14, elapsed: "3-00:00:00" }), env: {}, fix: devFix });
  assert.equal(huge.problem, null, "a server's size alone never stops a run, however big");
});

test("the run's own server grown well past a fresh one is given the restart advice, and still does not stop the run", async () => {
  const { problem, restart } = await check({ appUrl: "http://localhost:3040", reader: mac({ serverGb: 12.1, elapsed: "1-02:00:00" }), env: {}, fix: devFix, ownServer: true });
  assert.equal(problem, null);
  ONE_LINE(restart);
  assert.match(restart, /^http:\/\/localhost:3040 is served by pid 96218 \(`next-server \(v14\.2\.18\)`\) and 1 process\(es\) under it, together 12\.3 GB of memory/);
  assert.match(restart, /over the 6 GB limit; a restart would give it back: stop it \(`kill 44771`, its `npm run dev --port 3040`\) and start a fresh dev server with `npm run dev`\.$/);
  const fresh = await check({ appUrl: "http://localhost:3040", reader: mac({ serverGb: 12.1, elapsed: "04:00" }), env: {}, fix: devFix, ownServer: true });
  assert.equal(fresh.restart, null, "one started minutes ago is as small as it gets");
});

test("the resident-size fallback says it leaves memory out", async () => {
  const reader = mac({ serverGb: 12.1, footprint: false, elapsed: "1-00:00:00" });
  const { problem, line, restart } = await check({ appUrl: "http://localhost:3040", reader, env: { CANVAS_SERVER_LIMIT_GB: "1" }, fix: devFix, ownServer: true });
  assert.equal(problem, null);
  assert.match(line, /holds \d+(\.\d)? (MB|GB) resident/);
  assert.match(restart, /resident size/);
});

test("critical pressure stops the run, naming the biggest holders of memory by footprint, a gigabyte or more", async () => {
  const { problem } = await check({ appUrl: "http://localhost:3040", reader: mac({ level: 4, swapMb: 21000 }), env: {}, fix: devFix });
  ONE_LINE(problem);
  assert.match(problem, /^this Mac is short of memory \(under critical memory pressure, swapping in 2\.0 MB\/s, 20\.5 GB of swap in use\), and a 15 second wait did not ease it, so every page/);
  assert.match(problem, /biggest first: Safari \(pid 5000, 2\.9 GB\), Cursor \(pid 5100, 2\.1 GB\), next-server \(pid 96218, 1\.2 GB\); then run again\.$/);
  const small = await check({ appUrl: null, reader: mac({ level: 4, serverGb: 0.8 }) });
  assert.doesNotMatch(small.problem, /next-server/, "a holder under a gigabyte is left out");
});

test("a second of hard swapping that is over by the second window does not stop the run", async () => {
  const { problem, line } = await check({ appUrl: "http://localhost:3040", reader: mac({ level: 2, swapIn: [700, 40] }) });
  assert.equal(problem, null);
  assert.match(line, /swapping in 40 MB\/s \(limit 300 MB\/s\)/);
});

test("pages written out to swap, however fast, do not stop a run: only pages read back stall it", async () => {
  const { problem } = await check({ appUrl: "http://localhost:3040", reader: mac({ level: 2, swapIn: 60, swapOut: 800 }) });
  assert.equal(problem, null);
});

test("a moment of pressure that has passed by the second reading does not stop the run", async () => {
  let readings = 0;
  const reader = mac();
  const steady = sysctlOf({ level: 1, swapMb: 21000 });
  const spike = sysctlOf({ level: 4, swapMb: 21000 });
  reader.run = async (command, args) => {
    if (command !== "sysctl") return null;
    if (args.at(-1) === "kern.memorystatus_vm_pressure_level") readings += 1;
    return (readings <= 1 ? spike : steady)(args);
  };
  const { problem } = await check({ appUrl: null, reader });
  assert.equal(problem, null);
  assert.equal(readings, 2, "read twice, only because the first reading was over the line");
});

test("warning pressure with 18 GB of swap in use and little swapping passes", async () => {
  const { problem, line } = await check({ appUrl: "http://localhost:3040", reader: mac({ level: 2, swapMb: 18636, swapIn: 2 }) });
  assert.equal(problem, null);
  ONE_LINE(line);
  assert.match(line, /^memory: the server at :3040 holds 1\.4 GB \(limit 6 GB\); memory pressure warning, swapping in 2\.0 MB\/s \(limit 300 MB\/s\), 18\.2 GB of swap in use \(\d+ ms\)$/);
});

test("a machine swapping hard stops the run, whatever its pressure level says", async () => {
  const { problem } = await check({ appUrl: "http://localhost:3040", reader: mac({ level: 1, swapMb: 4000, swapIn: 400 }) });
  ONE_LINE(problem);
  assert.match(problem, /^this Mac is short of memory \(swapping in 400 MB\/s, 3\.9 GB of swap in use, memory pressure normal\), and a 15 second wait did not ease it, so every page would load at a crawl: quit what is not needed, biggest first: Safari/);
});

test("swap left over from earlier pressure never stops a run while the pressure is normal", async () => {
  const { problem, line } = await check({ appUrl: "http://localhost:3040", reader: mac({ level: 1, swapMb: 23000 }), env: {}, fix: devFix });
  assert.equal(problem, null);
  ONE_LINE(line);
  assert.match(line, /^memory: the server at :3040 holds 1\.4 GB \(limit 6 GB\); memory pressure normal, swapping in 2\.0 MB\/s \(limit 300 MB\/s\), 22\.5 GB of swap in use \(\d+ ms\)$/);
});

test("pressure first lowers the pages open at once and waits; still short after that, the run stops in one plain line", async () => {
  const reader = mac({ serverGb: 12.1, level: 1, swapMb: 21000, swapIn: 450 });
  const waits = [];
  const wait = reader.wait;
  reader.wait = async (ms) => (waits.push(ms), wait(ms));
  const eases = [];
  const ease = (machine) => (eases.push(machine), "pages open at once lowered from 6 to 3");
  const { problem, line } = await check({ appUrl: "http://localhost:3040", reader, env: {}, fix: devFix, ease });
  assert.equal(line, null);
  assert.equal(eases.length, 1, "lowered once, before the wait");
  assert.ok(waits.includes(15_000), "the brief wait before the last reading");
  ONE_LINE(problem);
  assert.match(problem, /^this Mac is short of memory \(swapping in 450 MB\/s, 20\.5 GB of swap in use, memory pressure normal\), and pages open at once lowered from 6 to 3 and a 15 second wait did not ease it, so every page would load at a crawl: quit what is not needed, biggest first: next-server \(pid 96218, 12\.1 GB\), Safari/);
  assert.doesNotMatch(problem, /is served by pid|kill/, "the stop names what was short, never the server's size as the cause");
});

test("pressure that eases once fewer pages are open goes on, saying what eased it", async () => {
  const reader = mac({ level: 1, swapMb: 21000, swapIn: [450, 450, 20] });
  let lowered = 0;
  const { problem, line, relief } = await check({ appUrl: "http://localhost:3040", reader, env: {}, fix: devFix, ease: () => ((lowered += 1), "pages open at once lowered from 6 to 3") });
  assert.equal(problem, null);
  assert.equal(lowered, 1);
  ONE_LINE(line);
  assert.match(relief, /^this Mac was short of memory \(swapping in 450 MB\/s, 20\.5 GB of swap in use, memory pressure normal\); pages open at once lowered from 6 to 3, after a 15 second wait it eased, and the run goes on$/);
  assert.ok(line.endsWith(relief));
  const nothing = await check({ appUrl: null, reader: mac({ level: 1, swapIn: 450 }), env: {}, ease: () => null });
  assert.match(nothing.problem, /\), and a 15 second wait did not ease it/, "nothing left to lower: the wait alone, said as such");
});

test("the limits follow the environment", async () => {
  const roomy = await check({ appUrl: "http://localhost:3040", reader: mac({ serverGb: 12.1 }), env: { CANVAS_SERVER_LIMIT_GB: "16" }, fix: devFix });
  assert.equal(roomy.problem, null);
  const strict = await check({ appUrl: "http://localhost:3040", reader: mac({ level: 2, swapIn: 60 }), env: { CANVAS_SWAP_RATE_MB: "50" }, fix: devFix });
  assert.match(strict.problem, /^this Mac is short of memory \(swapping in 60 MB\/s/);
});

test("nothing measurable never stops a run, and says what was not measured", async () => {
  for (const reader of [fakeReader(), fakeReader({ platform: "win32" }), mac({ footprint: false })]) {
    const { problem, line } = await check({ appUrl: "http://localhost:4999", reader, env: {}, fix: devFix });
    assert.equal(problem, null);
    ONE_LINE(line);
  }
  const remote = await check({ appUrl: "https://staging.example.com", reader: mac(), env: {}, fix: devFix });
  assert.match(remote.line, /^memory: the server is not measured \(on another host\); memory pressure normal/);
  const machineOnly = await check({ appUrl: null, reader: mac(), env: {}, fix: devFix });
  assert.match(machineOnly.line, /^memory: memory pressure normal/);
  const broken = fakeReader();
  broken.run = async () => {
    throw new Error("spawn failed");
  };
  assert.equal((await check({ appUrl: "http://localhost:3040", reader: broken, env: {}, fix: devFix })).problem, null);
});

/* ------------------------------------------------------------------ the tools */

test("checkDevServer lets a round go on with a big dev server, and names the project's own dev command only for its own server", async () => {
  const root = mkdtempSync(path.join(tmpdir(), "app-health-"));
  made.push(root);
  writeFileSync(path.join(root, "package.json"), JSON.stringify({ scripts: { dev: "next dev --port 3040" }, dependencies: { next: "14.2.18" } }));
  writeFileSync(path.join(root, "pnpm-lock.yaml"), "");
  const probe = { upgradeTimeoutMs: 200, requestTimeoutMs: 300 };
  const reviewers = await checkDevServer({ appUrl: "http://localhost:3040", root, health: { reader: mac({ serverGb: 12.1, elapsed: "1-00:00:00" }), env: {} }, ...probe });
  assert.equal(reviewers.problem, null);
  assert.equal(reviewers.restart, undefined);
  const own = await checkDevServer({ appUrl: "http://localhost:3040", root, health: { reader: mac({ serverGb: 12.1, elapsed: "1-00:00:00" }), env: {}, ownServer: true }, ...probe });
  assert.equal(own.problem, null);
  ONE_LINE(own.restart);
  assert.match(own.restart, /together 12\.3 GB of memory/);
  assert.match(own.restart, /`kill 44771`/);
  assert.match(own.restart, /start a fresh dev server with `pnpm dev`/);
  const calm = await checkDevServer({ appUrl: "http://localhost:3040", root, build: true, health: { reader: mac({ serverGb: 12.1, level: 4, swapMb: 21000 }), env: {}, settleMs: 0 } });
  assert.equal(calm.mode, "production");
  assert.match(calm.problem, /critical memory pressure/, "an explicit production build still needs a machine that is not deep in pressure");
});

test("capture.mjs and capture-run.mjs ask the memory check at the start of a run", () => {
  for (const file of ["capture.mjs", "capture-run.mjs"]) assert.match(readFileSync(path.join(TOOL_DIR, file), "utf8"), /checkAppHealth\(/, file);
  assert.match(readFileSync(path.join(TOOL_DIR, "dev-server.mjs"), "utf8"), /checkAppHealth\(/);
});

test("explore hands the check its way to open fewer pages, and a tab over the lowered count starts and helps nothing", () => {
  const source = readFileSync(path.join(TOOL_DIR, "explore.mjs"), "utf8");
  assert.match(source, /checkAppHealth\(\{ appUrl: base, fix: healthFix, ease: easeLanes \}\)/);
  assert.match(source, /check: lookAtMemory,/);
  assert.match(source, /laneLimit = Math\.max\(1, Math\.floor\(laneLimit \/ 2\)\)/);
  assert.match(source, /if \(n >= laneLimit\) return;/, "a lowered tab starts no new page");
  assert.match(source, /if \(n >= laneLimit\) \{/, "a lowered tab rests instead of helping");
  assert.match(source, /Math\.min\(laneLimit - 1, missing\.length - 1\)/, "the revisit opens no more tabs than allowed now");
});

test("on this machine, the readings every run pays for cost about half a second", async () => {
  const server = http.createServer((req, res) => res.end("ok"));
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  servers.push(server);
  const reader = systemReader();
  const at = performance.now();
  const [found, machine] = await Promise.all([measureServer(`http://127.0.0.1:${server.address().port}`, reader), measureMachine(reader)]);
  const ms = performance.now() - at;
  console.log(`  the readings took ${ms.toFixed(0)} ms: the server ${found.bytes ?? found.why} bytes by ${found.how}, pressure ${machine.level}, swapping in ${((machine.swapIn ?? NaN) / 1024 ** 2).toFixed(1)} MB/s`);
  assert.ok(machine.swapIn !== null || process.platform !== "darwin", "the swap rate is read on macOS");
  /* The half-second window runs while the server is measured, so a reading costs a little over half a second; the commands slow
     while the machine pages hard, so the bound leaves room for that and still fails a reading of every process on the machine.
     A run that stops pays another window for the second reading, and the biggest holders are measured only then. */
  assert.ok(ms < 1_500, `${ms} ms`);
  if (process.platform === "darwin") assert.equal(found.pid, process.pid, "this test's own process is the listener it found");
});
