/**
 * Memory rules that fit a large app (tool/app-health.mjs): a server over its limit is refused only when a restart would make it
 * smaller. A server that started minutes ago, or one no bigger than this app's server is when fresh, goes on with a line naming the
 * setting; the limit can be written once in settings.json (`memory.serverLimitGb`), and the environment still wins for one run.
 *
 * Every measurement is injected, as in app-health.test.mjs.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { checkAppHealth, FRESH_MS, GB, limitsFrom, parseElapsed, serverVerdict } from "../app-health.mjs";
import { checkDevServer } from "../dev-server.mjs";
import { loadSettings } from "../project-settings.mjs";

const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
const folder = () => {
  const dir = mkdtempSync(path.join(tmpdir(), "memory-fit-"));
  made.push(dir);
  return dir;
};

const PS = ["    1     0  12000 /sbin/launchd", "44771     1   2672 npm run dev", "96218 44771 1511824 next-server (v14.2.18)", ""].join("\n");

/**
 * A Mac serving a dev server on :3040 that holds `serverGb` and was started `elapsed` ago (as `ps -o etime=` prints it, or null
 * when the age cannot be read). Every call is recorded.
 */
function mac({ serverGb, elapsed = null } = {}) {
  const calls = [];
  let vm = 0;
  const commands = {
    lsof: (args) => (args.includes("-iTCP:3040") ? "96218\n" : null),
    ps: (args) => (args.includes("etime=") ? (elapsed === null ? null : `${elapsed}\n`) : PS),
    footprint: () => `node [96218]: 64-bit    Footprint: ${Math.round(serverGb * GB)} B (16384 bytes per page)\n`,
    sysctl: (args) => ({ "hw.memsize": `${24 * GB}\n`, "vm.swapusage": "total = 1.00M  used = 0.00M  free = 1.00M\n", "kern.memorystatus_vm_pressure_level": "1\n" })[args.at(-1)] ?? null,
    vm_stat: () => {
      vm += 1;
      return `Mach Virtual Memory Statistics: (page size of 16384 bytes)\nSwapins:  ${100 + vm}.\nSwapouts:  ${100 + vm}.\n`;
    },
  };
  return {
    calls,
    platform: "darwin",
    run: async (command, args) => {
      calls.push([command, ...args].join(" "));
      const answer = commands[command];
      return typeof answer === "function" ? answer(args) : (answer ?? null);
    },
    read: async () => null,
    hostnames: () => [],
    wait: async (ms) => ms,
  };
}

const restart = ({ stop }) => `stop it (\`kill ${stop.pid}\`) and start a fresh dev server with \`npm run dev\``;
const check = (options) => checkAppHealth({ appUrl: "http://localhost:3040", env: {}, fix: restart, serverLimitGb: null, baselineFile: null, ...options });

const ONE_LINE = (line) => {
  assert.ok(line, "a line");
  assert.doesNotMatch(line, /\n/, "one line");
  assert.doesNotMatch(line, /[–—]/, "no dashes");
};

test("ps's elapsed time is read in every form it prints", () => {
  assert.equal(parseElapsed("   03:12\n"), (3 * 60 + 12) * 1000);
  assert.equal(parseElapsed("01:02:03"), (3600 + 2 * 60 + 3) * 1000);
  assert.equal(parseElapsed("2-01:02:03"), (2 * 86400 + 3600 + 2 * 60 + 3) * 1000);
  for (const text of [null, "", "  PID TTY", PS]) assert.equal(parseElapsed(text), null);
});

test("the verdict: a restart helps only an old server that has grown well past what a fresh one of this app holds", () => {
  const limit = 6 * GB;
  assert.equal(serverVerdict({ bytes: 2 * GB, limit, ageMs: null, freshBytes: null }).verdict, "under");
  assert.deepEqual(serverVerdict({ bytes: 7.5 * GB, limit, ageMs: 3 * 60_000, freshBytes: null }), { verdict: "fresh", restartHelps: false });
  assert.deepEqual(serverVerdict({ bytes: 9 * GB, limit, ageMs: 3 * 3600_000, freshBytes: 7.5 * GB }), { verdict: "usual", restartHelps: false });
  assert.deepEqual(serverVerdict({ bytes: 14 * GB, limit, ageMs: 3 * 3600_000, freshBytes: 7.5 * GB }), { verdict: "grown", restartHelps: true });
  assert.deepEqual(serverVerdict({ bytes: 9 * GB, limit, ageMs: null, freshBytes: null }), { verdict: "grown", restartHelps: true }, "nothing known: today's rule");
  assert.equal(serverVerdict({ bytes: 9 * GB, limit, ageMs: FRESH_MS + 1, freshBytes: null }).verdict, "grown");
});

test("a server over the limit that started minutes ago is not told to restart: the run goes on, naming the setting", async () => {
  const { problem, line } = await check({ reader: mac({ serverGb: 7.5, elapsed: "03:12" }) });
  assert.equal(problem, null);
  ONE_LINE(line);
  assert.match(
    line,
    /^memory: the server at :3040 holds 7\.5 GB, over the 6 GB limit, but it started 3 minutes ago, so a restart would not make it smaller \("memory": \{ "serverLimitGb": 12 \} in design-canvas\/settings\.json makes a server this size the limit\); memory pressure normal/,
  );
  assert.doesNotMatch(line, /kill|start a fresh/);
});

test("a server under the limit is not asked its age, so a run pays nothing more", async () => {
  const reader = mac({ serverGb: 1.4, elapsed: "03:12" });
  const { problem } = await check({ reader });
  assert.equal(problem, null);
  assert.equal(reader.calls.some((one) => one.includes("etime=")), false);
});

test("an old server whose age is known and nothing else is refused as before, with the restart", async () => {
  const { problem } = await check({ reader: mac({ serverGb: 12.1, elapsed: "1-02:00:00" }) });
  ONE_LINE(problem);
  assert.match(problem, /together|which holds/);
  assert.match(problem, /over the 6 GB limit, so every page would load at a crawl: stop it \(`kill 44771`\) and start a fresh dev server/);
});

test("this app's fresh size is remembered per port, and a later server near it goes on while one grown well past it is refused", async () => {
  const dir = folder();
  const baselineFile = path.join(dir, "rounds", "server-memory.json");
  /* Fresh: under the limit or over it, the size is kept, the largest seen. */
  await check({ reader: mac({ serverGb: 5, elapsed: "01:00" }), baselineFile });
  await check({ reader: mac({ serverGb: 7.5, elapsed: "09:00" }), baselineFile });
  await check({ reader: mac({ serverGb: 6.5, elapsed: "02:00" }), baselineFile });
  const kept = JSON.parse(readFileSync(baselineFile, "utf8"));
  assert.equal(Math.round(kept["3040"].freshBytes / GB * 10) / 10, 7.5);
  /* Hours later, a little bigger: a restart would give back about the same. */
  const usual = await check({ reader: mac({ serverGb: 9, elapsed: "05:00:00" }), baselineFile });
  assert.equal(usual.problem, null);
  ONE_LINE(usual.line);
  assert.match(usual.line, /the server at :3040 holds 9\.0 GB, over the 6 GB limit, but a fresh server of this app held 7\.5 GB, so a restart would not make it much smaller \("memory": \{ "serverLimitGb": 14 \}/);
  /* Grown well past it: the restart is the fix, and the line says what a fresh one holds. */
  const grown = await check({ reader: mac({ serverGb: 14, elapsed: "05:00:00" }), baselineFile });
  ONE_LINE(grown.problem);
  assert.match(grown.problem, /14\.0 GB of memory, over the 6 GB limit and well past the 7\.5 GB a fresh server of this app holds, so every page would load at a crawl: stop it/);
  /* Another port knows nothing of it. */
  assert.deepEqual(Object.keys(JSON.parse(readFileSync(baselineFile, "utf8"))), ["3040"]);
});

test("a file that cannot be read or written never stops a run", async () => {
  const dir = folder();
  const baselineFile = path.join(dir, "server-memory.json");
  writeFileSync(baselineFile, "{ not json");
  assert.equal((await check({ reader: mac({ serverGb: 7.5, elapsed: "01:00" }), baselineFile })).problem, null);
  const blocked = path.join(dir, "a-file");
  writeFileSync(blocked, "");
  assert.equal((await check({ reader: mac({ serverGb: 7.5, elapsed: "01:00" }), baselineFile: path.join(blocked, "x.json") })).problem, null);
});

test("the limit: the environment for one run, else memory.serverLimitGb from the settings, else the default", async () => {
  assert.equal(limitsFrom({}, 24 * GB, 12).server, 12 * GB);
  assert.equal(limitsFrom({ CANVAS_SERVER_LIMIT_GB: "20" }, 24 * GB, 12).server, 20 * GB);
  assert.equal(limitsFrom({}, 24 * GB, null).server, 6 * GB);
  const roomy = await check({ reader: mac({ serverGb: 9, elapsed: "05:00:00" }), serverLimitGb: 12 });
  assert.equal(roomy.problem, null);
  assert.match(roomy.line, /the server at :3040 holds 9\.0 GB \(limit 12 GB\)/);
});

test("loadSettings hands the memory check the project's limit and where its fresh size is kept", async () => {
  const root = folder();
  mkdirSync(path.join(root, "design-canvas"));
  writeFileSync(path.join(root, "design-canvas", "settings.json"), JSON.stringify({ appUrl: "http://localhost:3040", memory: { serverLimitGb: 12 } }));
  loadSettings(path.join(root, "design-canvas"), "memory-fit");
  const { problem, line } = await checkAppHealth({ appUrl: "http://localhost:3040", env: {}, fix: restart, reader: mac({ serverGb: 9, elapsed: "04:00" }) });
  assert.equal(problem, null);
  assert.match(line, /holds 9\.0 GB \(limit 12 GB\)/);
  assert.ok(existsSync(path.join(root, "design-canvas", "rounds", "server-memory.json")), "the fresh size is kept in the git-ignored rounds folder");
  /* A project without the key has the default limit again. */
  writeFileSync(path.join(root, "design-canvas", "settings.json"), JSON.stringify({ appUrl: "http://localhost:3040" }));
  loadSettings(path.join(root, "design-canvas"), "memory-fit");
  const strict = await checkAppHealth({ appUrl: "http://localhost:3040", env: {}, fix: restart, reader: mac({ serverGb: 9, elapsed: "05:00:00" }), baselineFile: null });
  assert.match(strict.problem ?? "", /over the 6 GB limit/);
});

test("checkDevServer lets a freshly started big dev server through, and still stops an old one grown past the limit", async () => {
  const root = folder();
  writeFileSync(path.join(root, "package.json"), JSON.stringify({ scripts: { dev: "next dev --port 3040" }, dependencies: { next: "14.2.18" } }));
  const health = { env: {}, serverLimitGb: null, baselineFile: null };
  const probe = { upgradeTimeoutMs: 200, requestTimeoutMs: 300 };
  const fresh = await checkDevServer({ appUrl: "http://localhost:3040", root, health: { ...health, reader: mac({ serverGb: 7.5, elapsed: "02:30" }) }, ...probe });
  assert.equal(fresh.problem, null);
  const old = await checkDevServer({ appUrl: "http://localhost:3040", root, health: { ...health, reader: mac({ serverGb: 12, elapsed: "06:00:00" }) }, ...probe });
  assert.match(old.problem ?? "", /start a fresh dev server with `npm run dev`/);
});
