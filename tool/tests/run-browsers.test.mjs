/**
 * No browser outlives the explorer or the capture that opened it, however the run ends: a FAIL line and an ordinary end, a thrown
 * error, SIGTERM, SIGINT (Ctrl-C), `pkill` (SIGTERM by a pattern) and SIGKILL. Each test runs the real tool against a small server
 * in this process, records every browser process the run started (the whole tree under the tool, and every member of the browser's
 * process group, sampled while it runs), ends the run that way, and then looks for any of those processes still alive.
 *
 *   node --test tool/tests/run-browsers.test.mjs
 *
 * Only processes this test's own runs started are counted and ended: each run has a private temporary folder (its browser's
 * profile lives there), and a survivor is ended here by its recorded pid after the assertion, so a failing test leaves nothing.
 */
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";

import { NO_SKILL_DEPS } from "./skill-tools.mjs";

const TOOL = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const skip = NO_SKILL_DEPS ? { skip: NO_SKILL_DEPS } : { timeout: 150_000 };
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const made = [];
const survivors = new Set();
after(() => {
  for (const pid of survivors) {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      /* Already gone. */
    }
  }
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

/* ------------------------------------------------------------------ the server */

const html = (body) => `<!doctype html><html><head><meta charset="utf-8"><title>Fixture</title></head><body style="font:16px sans-serif">${body}</body></html>`;
const hung = [];
let server;
let base;
before(async () => {
  if (NO_SKILL_DEPS) return;
  server = http.createServer((req, res) => {
    const at = new URL(req.url, "http://x").pathname;
    if (at === "/hang") {
      hung.push(res);
      return;
    }
    res.writeHead(200, { "content-type": "text/html" });
    /* A page that films, as the reported camera page does: the fake camera's stream drawn through WebGL every frame. */
    if (at === "/camera")
      return res.end(
        html(
          `<main><h1>Camera Page</h1><video id="v" autoplay muted playsinline width="320" height="240"></video><canvas id="c" width="320" height="240"></canvas></main><script>navigator.mediaDevices.getUserMedia({ video: true }).then((stream) => { const v = document.getElementById("v"); v.srcObject = stream; const gl = document.getElementById("c").getContext("webgl"); const tex = gl.createTexture(); const draw = () => { gl.bindTexture(gl.TEXTURE_2D, tex); try { gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, v); } catch {} gl.clearColor(Math.random(), 0.5, 0.5, 1); gl.clear(gl.COLOR_BUFFER_BIT); requestAnimationFrame(draw); }; draw(); });</script>`,
        ),
      );
    res.end(html(`<main><h1>Plain Page</h1><p>Nothing else is here</p><button>Open Panel</button></main>`));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => {
  for (const res of hung) res.destroy();
  server?.close();
});

/* ------------------------------------------------------------------ the process table */

function table() {
  return execFileSync("ps", ["-axo", "pid=,ppid=,pgid=,command="], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })
    .split("\n")
    .map((line) => /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/.exec(line))
    .filter(Boolean)
    .map((m) => ({ pid: Number(m[1]), ppid: Number(m[2]), pgid: Number(m[3]), command: m[4] }));
}

/**
 * Watch the browsers under `rootPid`: every process below it, and every member of a group a browser under it leads, whose command
 * is a browser's (the bundled headless shell, Chromium or Chrome). Recorded by pid and command, so a recycled pid is never taken for one.
 */
function watchBrowsers(rootPid) {
  const seen = new Map();
  const sample = () => {
    let rows;
    try {
      rows = table();
    } catch {
      return;
    }
    const below = new Set([rootPid]);
    for (let grew = true; grew; ) {
      grew = false;
      for (const one of rows)
        if (below.has(one.ppid) && !below.has(one.pid)) {
          below.add(one.pid);
          grew = true;
        }
    }
    const groups = new Set(rows.filter((one) => below.has(one.pid) && one.pid === one.pgid && one.command.includes("--remote-debugging-pipe")).map((one) => one.pgid));
    for (const one of rows)
      if ((below.has(one.pid) || groups.has(one.pgid)) && /headless_shell|Chromium|Google Chrome/.test(one.command) && !one.command.includes("canvas-watchdog"))
        seen.set(one.pid, one.command);
  };
  const timer = setInterval(sample, 150);
  return {
    sample,
    stop: () => clearInterval(timer),
    count: () => seen.size,
    /** The recorded processes still alive with the same command (a zombie is dead). */
    alive: () => {
      const now = new Map(table().map((one) => [one.pid, one.command]));
      return [...seen].filter(([pid, command]) => now.get(pid) === command && !zombie(pid)).map(([pid, command]) => `${pid} ${command.slice(0, 100)}`);
    },
    pids: () => [...seen.keys()],
  };
}
function zombie(pid) {
  try {
    return execFileSync("ps", ["-o", "state=", "-p", String(pid)], { encoding: "utf8" }).trim().startsWith("Z");
  } catch {
    return true;
  }
}

/** After the run has ended, the processes it started that are still alive after `graceMs`; each is ended here once counted. */
async function leftAfter(watch, graceMs = 8000) {
  const end = Date.now() + graceMs;
  let left = watch.alive();
  while (left.length > 0 && Date.now() < end) {
    await sleep(250);
    left = watch.alive();
  }
  for (const line of left) survivors.add(Number(line.split(" ")[0]));
  for (const pid of survivors) {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      /* Gone. */
    }
  }
  return left;
}

/* ------------------------------------------------------------------ a scratch project, the tools */

function project(name) {
  const root = mkdtempSync(path.join(tmpdir(), `canvas-run-browsers-${name}-`));
  made.push(root);
  writeFileSync(path.join(root, "package.json"), "{}\n");
  mkdirSync(path.join(root, "design-canvas"), { recursive: true });
  writeFileSync(path.join(root, "design-canvas", "settings.json"), JSON.stringify({ appUrl: base }));
  const tmp = path.join(root, "tmp");
  mkdirSync(tmp);
  return { root, tmp };
}

/** A tool run for real, its browsers watched: `{ child, watch, done, soFar }`. */
function run(tool, args, { root, tmp }, env = {}) {
  let out = "";
  const child = spawn(process.execPath, [path.join(TOOL, tool), ...args, "--project", root], { cwd: root, env: { ...process.env, TMPDIR: `${tmp}/`, CLAUDECODE: "", ...env }, stdio: ["ignore", "pipe", "pipe"] });
  child.stdout.on("data", (chunk) => (out += chunk));
  child.stderr.on("data", (chunk) => (out += chunk));
  const watch = watchBrowsers(child.pid);
  const done = new Promise((resolve) =>
    child.on("close", (code, signal) => {
      watch.sample();
      watch.stop();
      resolve({ code, signal, out });
    }),
  );
  return { child, watch, done, soFar: () => out };
}

/** Until the run's browser is up (a few processes of it seen), then a moment more so it is mid-work. */
async function browserUp(one, ms = 60_000) {
  const end = Date.now() + ms;
  while (one.watch.count() < 2) {
    if (Date.now() > end) throw new Error(`no browser came up: ${one.soFar()}`);
    await sleep(100);
  }
  await sleep(1500);
}

/** An explorer run that sits in a long wait on its one page (its start step waits for words that never come). */
const exploreWaiting = (where, seconds = 90) =>
  run("explore.mjs", ["--canvas", "probe", "--routes", "/plain", "--depth", "1", "--lanes", "1", "--no-phone", "--no-tablet", "--start", JSON.stringify([{ waitText: "Never on this page", seconds }])], where);

/* ------------------------------------------------------------------ the explorer */

test("explore: a run that ends on a FAIL line leaves no browser", skip, async () => {
  const one = exploreWaiting(project("fail"), 2);
  const ended = await one.done;
  assert.match(ended.out, /FAIL \/plain/);
  assert.ok(one.watch.count() >= 1, "the run had a browser");
  assert.deepEqual(await leftAfter(one.watch), []);
});

test("explore: a run stopped by a thrown error leaves no browser", skip, async () => {
  const where = project("thrown");
  /* The run's record folder is a file: the first write after the page's visit throws. */
  writeFileSync(path.join(where.root, "design-canvas", "rounds"), "not a folder");
  const one = exploreWaiting(where, 2);
  const ended = await one.done;
  assert.notEqual(ended.code, 0, ended.out);
  assert.ok(one.watch.count() >= 1, "the run had a browser");
  assert.deepEqual(await leftAfter(one.watch), []);
});

for (const signal of ["SIGTERM", "SIGINT", "SIGKILL"])
  test(`explore: a run sent ${signal} mid-page leaves no browser`, skip, async () => {
    const one = exploreWaiting(project(signal.toLowerCase()));
    await browserUp(one);
    process.kill(one.child.pid, signal);
    await one.done;
    assert.deepEqual(await leftAfter(one.watch), []);
  });

test("explore: its browser is tracked: a watchdog waits on the tool, so even a SIGKILL of both cannot strand it", skip, async () => {
  const one = exploreWaiting(project("tracked"));
  await browserUp(one);
  const rows = table();
  /* The watchdog is a direct child leading its own group too, and its script names the pipe flag: told apart by its name. */
  const leaders = rows.filter((row) => row.ppid === one.child.pid && row.pid === row.pgid && row.command.includes("--remote-debugging-pipe") && !row.command.includes("canvas-watchdog"));
  assert.equal(leaders.length, 1, "one browser, a direct child leading its own group");
  assert.ok(rows.some((row) => row.command.includes(`canvas-watchdog ${leaders[0].pid} `)), "a watchdog watches it");
  process.kill(one.child.pid, "SIGTERM");
  await one.done;
  assert.deepEqual(await leftAfter(one.watch), []);
});

test("explore: a run ended with pkill by its command line leaves no browser", skip, async () => {
  const where = project("pkill");
  const one = exploreWaiting(where);
  await browserUp(one);
  /* Only this run matches: its project folder is unique. */
  execFileSync("pkill", ["-f", `explore.mjs .*--project ${where.root}`]);
  await one.done;
  assert.deepEqual(await leftAfter(one.watch), []);
});

for (const ending of ["FAIL", "SIGTERM"])
  test(`explore: a camera page (the fake camera through WebGL) leaves no browser after a ${ending}`, skip, async () => {
    const one = run(
      "explore.mjs",
      ["--canvas", "probe", "--routes", "/camera", "--depth", "1", "--lanes", "1", "--no-phone", "--no-tablet", "--start", JSON.stringify([{ waitText: "Never on this page", seconds: ending === "FAIL" ? 2 : 90 }])],
      project(`camera-${ending.toLowerCase()}`),
    );
    if (ending === "SIGTERM") {
      await browserUp(one);
      await sleep(2000);
      process.kill(one.child.pid, "SIGTERM");
    }
    await one.done;
    assert.ok(one.watch.count() >= 2, "the run had a browser");
    assert.deepEqual(await leftAfter(one.watch), []);
  });

/* ------------------------------------------------------------------ the capture */

function captureHanging(name) {
  const where = project(name);
  const screensFile = path.join(where.root, "screens.json");
  const frame = (id, route) => ({ id, label: id, route, url: route, view: "flow", expect: ["Plain Page"], network: [], sparse: true, oneViewport: true });
  writeFileSync(screensFile, JSON.stringify({ viewport: { w: 800, h: 600 }, screens: [frame("hang", "/hang")], network: [], explorations: [], successors: {} }));
  mkdirSync(path.join(where.root, "design-canvas", "shots", "probe"), { recursive: true });
  return run("capture.mjs", ["--canvas", "probe", "--screens-file", screensFile, "--url", base, "--no-warm", "--no-login-check", "--no-delta", "--lanes", "1"], where);
}

for (const signal of ["SIGTERM", "SIGINT"])
  test(`capture: a run sent ${signal} while a page opens leaves no browser`, skip, async () => {
    const one = captureHanging(`capture-${signal.toLowerCase()}`);
    await browserUp(one);
    process.kill(one.child.pid, signal);
    await one.done;
    assert.deepEqual(await leftAfter(one.watch), []);
  });

/* ------------------------------------------------------------------ a run's start: browsers an earlier run left */

/**
 * A stand-in browser as a killed run leaves it when even its watchdog is gone: a process leading its own group, with Playwright's
 * pipe flag and a canvas run's mark naming `tool` and `project`. Resolves to its pid.
 */
function strayBrowser(mark) {
  const stray = spawn(process.execPath, ["-e", "setInterval(()=>{},1000)", "--", "--remote-debugging-pipe", ...(mark ? [mark] : [])], { detached: true, stdio: "ignore" });
  stray.unref();
  survivors.add(stray.pid);
  return stray.pid;
}
/** A pid that was a process a moment ago and is gone now: the tool of a run that was killed. */
async function deadPid() {
  const gone = spawn(process.execPath, ["-e", "0"], { stdio: "ignore" });
  await new Promise((resolve) => gone.on("close", resolve));
  return gone.pid;
}
const isAlive = (pid) => {
  try {
    const state = execFileSync("ps", ["-o", "state=", "-p", String(pid)], { encoding: "utf8" }).trim();
    return state !== "" && !state.startsWith("Z");
  } catch {
    return false;
  }
};

test("explore: its start ends a browser an earlier run of this project left, and leaves one it cannot place", skip, async () => {
  const where = project("leftover");
  const { keyOfProject } = await import("../browser-lifecycle.mjs");
  const tool = await deadPid();
  const ours = strayBrowser(`--design-canvas-run=${tool}:${keyOfProject(where.root)}`);
  const otherProject = strayBrowser(`--design-canvas-run=${tool}:000000000000`);
  const one = exploreWaiting(where, 2);
  const ended = await one.done;
  assert.match(ended.out, new RegExp(`ended 1 browser\\(s\\) an earlier canvas run of this project left behind \\(pid ${ours},`));
  assert.ok(await (async () => {
    for (let i = 0; i < 40 && isAlive(ours); i += 1) await sleep(100);
    return !isAlive(ours);
  })(), "the browser marked with this project and a gone tool is ended");
  assert.ok(isAlive(otherProject), "a browser of another project is never ended");
  assert.deepEqual(await leftAfter(one.watch), []);
});

/* ------------------------------------------------------------------ load: memory, progress, the time cap */

test("explore: a server over its memory limit that only just started is named and the run goes on", skip, async () => {
  /* The stop itself needs a server older than FRESH_MS, which no test server is: memory-fit.test.mjs proves it with a
     given age. Here the whole tool is run against a server seconds old, which a restart could not make smaller. */
  const one = run("explore.mjs", ["--canvas", "probe", "--routes", "/plain", "--depth", "1", "--lanes", "1", "--no-phone", "--no-tablet"], project("memory"), {
    CANVAS_SERVER_LIMIT_GB: "0.001",
  });
  const ended = await one.done;
  assert.equal(ended.code, 0, ended.out);
  assert.match(ended.out, /^memory: the server at :\d+ holds .*, over the .* limit, but it started \d+ (seconds|minutes) ago, so a restart would not make it smaller/m);
  assert.doesNotMatch(ended.out, /is served by pid \d+/, "a server this young is never told to restart");
  assert.match(ended.out, /^ok {3}\/plain/m, "the page was explored after the line");
});

test("explore: every kept state is a line as it is kept", skip, async () => {
  const one = run("explore.mjs", ["--canvas", "probe", "--routes", "/plain", "--depth", "1", "--lanes", "1", "--no-phone", "--no-tablet"], project("progress"));
  const ended = await one.done;
  assert.equal(ended.code, 0, ended.out);
  assert.match(ended.out, /^ {2}kept \/plain state 1 of at most 40: .* in\)$/m);
  assert.ok(ended.out.indexOf("  kept /plain state 1") < ended.out.indexOf("ok   /plain"), "said before the page's own line");
  assert.match(ended.out, /^memory: /m, "the memory check ran at the start");
});

test("explore: a bounded run that passes its time cap stops, closes its browser, and says so last", skip, async () => {
  const one = run(
    "explore.mjs",
    ["--canvas", "probe", "--routes", "/plain", "--depth", "1", "--lanes", "1", "--no-phone", "--no-tablet", "--max-seconds", "6", "--start", JSON.stringify([{ waitText: "Never on this page", seconds: 90 }])],
    project("cap"),
  );
  const at = Date.now();
  const ended = await one.done;
  assert.ok(Date.now() - at < 40_000, `stopped near its cap, not at the step's 90 s wait (${Date.now() - at} ms)`);
  assert.equal(ended.code, 1, ended.out);
  const last = ended.out.trim().split("\n").at(-1);
  assert.match(last, /^explore: stopped at its time cap of 6s \(--max-seconds\): no page visit finished, so nothing was written$/);
  assert.doesNotMatch(ended.out, /FAIL \/plain|explored 0 page/, "the tabs stop with the run: no FAIL line or summary from a browser closed under them");
  assert.deepEqual(await leftAfter(one.watch), []);
});
