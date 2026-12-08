/**
 * The run's own server stopping under the run (production-app.mjs, explore.mjs, capture.mjs).
 *
 *   node --test tool/tests/build-server-lost.test.mjs
 *   CANVAS_TEST_PROJECT=/path/to/project node --test tool/tests/build-server-lost.test.mjs     (the explorer runs too)
 *
 *   1. The cause line: how the server ended (its signal, also when a launcher reports it), this Mac's memory at that moment, its
 *      last lines; a signal while memory was short is said to be most likely this Mac ending it for memory.
 *   2. What counts as the server gone: a refused connection to the app's own address, or any failure while its port is closed.
 *   3. A server that exits under the run is said in one line and started again on the same port; a second exit is handed over
 *      with its line, to end the run. The project's build heap is the server's heap too.
 *   4. The capture: a server that stops and comes back mid-run costs no frame; one that never comes back leaves the frames not
 *      taken as stopped, with one line, never as failed.
 *   5. The explorer, on a small app whose server is killed mid-run and started again: every page is explored, none failed; with no
 *      restart, the run ends on one line and keeps what it explored.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import http from "node:http";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

import { portOpen, productionApp, serverBack, serverDrop, serverEndLine } from "../production-app.mjs";
import { NO_SKILL_DEPS, toolArgs } from "./skill-tools.mjs";

const TOOL = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const GB = 1024 ** 3;
const MB = 1024 ** 2;
const made = [];
const closers = [];
after(async () => {
  for (const close of closers) await close();
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

const scratch = (prefix) => {
  const root = mkdtempSync(path.join(tmpdir(), prefix));
  made.push(root);
  return root;
};
const write = (root, rel, text) => {
  mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  writeFileSync(path.join(root, rel), text);
};

/** A port nothing listens on right now. */
const freePort = () =>
  new Promise((resolve) => {
    const probe = createServer().listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });

const until = async (check, what, ms = 60_000) => {
  const end = Date.now() + ms;
  while (!(await check())) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
};

/* ------------------------------------------------------------------ 1. the cause line */

const pressed = { machine: { level: "warning", swap: 14.6 * GB, swapIn: 0.7 * MB }, limits: { swapIn: 300 * MB } };
const calm = { machine: { level: "normal", swap: 2 * GB, swapIn: 0 }, limits: { swapIn: 300 * MB } };

test("a server killed while memory was short is said to be most likely ended by this Mac for memory, with the memory then", () => {
  const line = serverEndLine({ command: "npx next start --port 3055", signal: "SIGKILL", tail: ["▲ Next.js", "✓ Ready in 300ms"], memory: pressed, then: "starting it again on :3055" });
  assert.equal(
    line,
    "the server (npx next start --port 3055) was killed (SIGKILL) while this Mac was short of memory: most likely this Mac ended it for memory; " +
      "this Mac's memory at that moment: memory pressure warning, swapping in 0.7 MB/s, 14.6 GB of swap in use; starting it again on :3055; its last lines:\n    ▲ Next.js\n    ✓ Ready in 300ms",
  );
});

test("a launcher's report of the signal, and a shell's exit code over 128, are read as the signal", () => {
  const npm = serverEndLine({ command: "npx next start", code: 1, tail: ["npm error command failed", "npm error signal SIGKILL", "npm error command sh -c next start"], memory: pressed });
  assert.match(npm, /^the server \(npx next start\) was killed \(SIGKILL\) while this Mac was short of memory: most likely this Mac ended it for memory;/);
  const shell = serverEndLine({ command: "sh -c serve", code: 137, memory: calm });
  assert.match(shell, /^the server \(sh -c serve\) was killed \(SIGKILL\) from outside the run, as this Mac does to free memory, though memory did not look short; this Mac's memory at that moment: memory pressure normal/);
  assert.match(shell, /; it printed nothing$/);
});

test("a heap that ran out, another signal, an exit code and an unknown end are each said plainly", () => {
  assert.match(serverEndLine({ command: "s", code: 134, tail: ["FATAL ERROR: Reached heap limit Allocation failed - JavaScript heap out of memory"] }), /ran out of its heap \("heap out of memory"\); "memory": \{ "buildHeapMb": <megabytes> \}/);
  assert.match(serverEndLine({ command: "s", signal: "SIGTERM", memory: calm }), /^the server \(s\) was ended by SIGTERM from outside the run;/);
  assert.match(serverEndLine({ command: "s", code: 3, tail: ["Error: boom"] }), /^the server \(s\) exited with code 3; its last lines:\n {4}Error: boom$/);
  assert.match(serverEndLine({ command: "s" }), /^the server \(s\) stopped without saying why; it printed nothing$/);
});

/* ------------------------------------------------------------------ 2. the server gone */

test("a refused connection to the app's own address is its server gone; another address's, or a live server's error, is not", async () => {
  const closed = `http://127.0.0.1:${await freePort()}`;
  assert.equal(await portOpen(closed), false);
  assert.equal(await serverDrop(new Error(`page.goto: net::ERR_CONNECTION_REFUSED at ${closed}/teams/1`), closed), true);
  assert.equal(await serverDrop(new Error(`page.goto: net::ERR_CONNECTION_REFUSED at http://127.0.0.1:9/auth/login`), closed), false, "a sign-in elsewhere is that address's");
  assert.equal(await serverDrop(new Error("page.goto: Timeout 60000ms exceeded."), closed), true, "any failure while the port is closed");
  const live = http.createServer((request, response) => response.end("ok"));
  await new Promise((done) => live.listen(0, "127.0.0.1", done));
  const open = `http://127.0.0.1:${live.address().port}`;
  try {
    assert.equal(await portOpen(open), true);
    assert.equal(await serverDrop(new Error("page.goto: Timeout 60000ms exceeded."), open), false);
    assert.equal(await serverDrop(new Error(`page.goto: net::ERR_EMPTY_RESPONSE at ${open}/cold`), open), false, "a live server dropping one request is not gone");
    assert.equal(await serverBack(open, { capMs: 0 }), true);
  } finally {
    live.close();
  }
  const at = Date.now();
  assert.equal(await serverBack(closed, { capMs: 1200, everyMs: 200 }), false);
  assert.ok(Date.now() - at >= 1100, "waited out its cap");
});

/* ------------------------------------------------------------------ 3. restarted once, then handed over */

/* Answers after a short start; /die kills it with SIGKILL as this Mac does for memory; /heap says the heap it was given. */
const DYING = `import http from "node:http";
setTimeout(() => {
  http
    .createServer((request, response) => {
      if (request.url === "/die") process.kill(process.pid, "SIGKILL");
      if (request.url === "/heap") return response.end(process.env.NODE_OPTIONS ?? "");
      response.writeHead(200, { "content-type": "text/html" }).end("<h1>Up</h1>");
    })
    .listen(Number(process.argv[2]));
  console.log("ready on " + process.argv[2]);
}, 400);
`;

function serverProject(script) {
  const root = scratch("build-server-lost-");
  write(root, "build.mjs", "process.exit(0);\n");
  write(root, "server.mjs", script);
  return root;
}

test("a server killed under the run is said in one line and started again on the same port; a second exit is handed over to end the run", async () => {
  const root = serverProject(DYING);
  const said = [];
  const gone = [];
  const port = await freePort();
  const app = await productionApp({ root, canvas: "app", port, pinned: true, buildCmd: "node build.mjs", serveCmd: "node server.mjs {port}", buildHeapMb: 2048, restarts: 1, onGone: (line) => gone.push(line), measure: async () => pressed, say: (line) => said.push(line) });
  closers.push(async () => app.stop?.());
  assert.equal(app.error, undefined, app.error);
  assert.equal(await (await fetch(`${app.base}/heap`)).text(), "--max-old-space-size=2048", "the project's build heap is the server's heap");

  await fetch(`${app.base}/die`).catch(() => undefined);
  await until(() => said.some((line) => /answers on :\d+ again/.test(line)), "the server started again");
  const cause = said.find((line) => line.startsWith("the server ("));
  assert.match(cause, new RegExp(`^the server \\(node server\\.mjs ${port}\\) was killed \\(SIGKILL\\) while this Mac was short of memory: most likely this Mac ended it for memory; this Mac's memory at that moment: memory pressure warning, swapping in 0\\.7 MB/s, 14\\.6 GB of swap in use; starting it again on :${port}, from the build already made; its last lines:\\n {4}ready on ${port}$`));
  assert.equal(app.base, `http://localhost:${port}`, "the same address");
  assert.equal(await (await fetch(`${app.base}/`)).text(), "<h1>Up</h1>");
  assert.equal(app.stopped(), null, "running again");
  assert.deepEqual(gone, []);

  await fetch(`${app.base}/die`).catch(() => undefined);
  await until(() => gone.length > 0, "the second exit handed over");
  assert.match(gone[0], /^the server \(node server\.mjs \d+\) was killed \(SIGKILL\) while this Mac was short of memory: most likely this Mac ended it for memory; .*; it had stopped once already in this run, so the run ends: run it again once this Mac has memory to spare; its last lines:/);
  assert.equal(said.filter((line) => /starting it again/.test(line)).length, 1, "started again once only");
});

test("a server the run stops itself is neither reported nor started again", async () => {
  const root = serverProject(DYING);
  const said = [];
  const gone = [];
  const app = await productionApp({ root, canvas: "app", port: await freePort(), pinned: true, buildCmd: "node build.mjs", serveCmd: "node server.mjs {port}", restarts: 1, onGone: (line) => gone.push(line), measure: async () => calm, say: (line) => said.push(line) });
  assert.equal(app.error, undefined, app.error);
  app.stop();
  await new Promise((done) => setTimeout(done, 1500));
  assert.deepEqual(gone, []);
  assert.equal(said.some((line) => /the server \(/.test(line)), false, said.join("\n"));
  assert.equal(await portOpen(app.base), false);
});

/* ------------------------------------------------------------------ 4. the capture */

const page = (body) => `<!doctype html><html><head><meta charset="utf-8"><title>Fixture</title></head><body style="font:16px sans-serif">${body}</body></html>`;
const frame = (id, route, expect) => ({ id, label: id, route, url: route, view: "flow", expect: [expect], network: [], sparse: true, oneViewport: true });

/** A server this test stops and starts again on the same port: `{ base, down(), up() }`. */
async function restartable() {
  const handler = (request, response) => {
    const at = new URL(request.url, "http://x").pathname;
    setTimeout(() => response.writeHead(200, { "content-type": "text/html" }).end(page(`<h1>Steady Page</h1><p>${at}</p>`)), 150);
  };
  let server = http.createServer(handler);
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const port = server.address().port;
  const own = {
    base: `http://127.0.0.1:${port}`,
    down: () =>
      new Promise((done) => {
        server.close(() => done());
        server.closeAllConnections();
      }),
    up: async () => {
      server = http.createServer(handler);
      await new Promise((done) => server.listen(port, "127.0.0.1", done));
    },
  };
  closers.push(() => new Promise((done) => (server.listening ? server.close(() => done()) : done())));
  return own;
}

function captureProject(screens) {
  const root = scratch("build-server-lost-capture-");
  write(root, "package.json", "{}\n");
  mkdirSync(path.join(root, "design-canvas", "shots", "lost"), { recursive: true });
  const screensFile = path.join(root, "screens.json");
  writeFileSync(screensFile, JSON.stringify({ viewport: { w: 800, h: 600 }, screens, network: [], explorations: [], successors: {} }));
  return { root, canvas: path.join(root, "design-canvas"), screensFile };
}

function capture({ root, screensFile }, base, env = {}) {
  let out = "";
  const child = spawn(
    process.execPath,
    [path.join(TOOL, "capture.mjs"), "--canvas", "lost", "--screens-file", screensFile, "--url", base, "--no-warm", "--no-login-check", "--no-delta", "--lanes", "1", "--project", root],
    { cwd: root, env: { ...process.env, CLAUDECODE: "", ...env } },
  );
  child.stdout.on("data", (chunk) => (out += chunk));
  child.stderr.on("data", (chunk) => (out += chunk));
  const done = new Promise((resolve) => child.on("close", (code) => resolve({ code, out })));
  return { done, soFar: () => out };
}
const lastRun = (canvas) => {
  const file = path.join(canvas, "rounds", "lost", "last-run.json");
  return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : null;
};
const shotIds = (canvas) => JSON.parse(readFileSync(path.join(canvas, "shots", "lost", "manifest.json"), "utf8")).shots.map((shot) => shot.screenId);

const browserSkip = NO_SKILL_DEPS ? { skip: NO_SKILL_DEPS } : { timeout: 240_000 };

test("a capture whose server stops and comes back mid-run waits for it and takes every frame, none failed", browserSkip, async () => {
  const app = await restartable();
  const frames = Array.from({ length: 6 }, (_, n) => frame(`steady-${n}`, `/page-${n}`, "Steady Page"));
  const one = captureProject(frames);
  const run = capture(one, app.base);
  await until(() => /^ok\s+steady-/m.test(run.soFar()), "a first frame taken", 120_000);
  await app.down();
  await new Promise((done) => setTimeout(done, 2500));
  await app.up();
  const { code, out } = await run.done;
  assert.equal(code, 0, out);
  assert.match(out, /capture: nothing answered at http:\/\/127\.0\.0\.1:\d+ for \d+ s \(its server stopped or was restarting\); it answers again, and each frame it was taking is taken again/, out);
  assert.doesNotMatch(out, /^FAIL /m, out);
  assert.deepEqual(lastRun(one.canvas)?.failed ?? [], [], out);
  assert.deepEqual(shotIds(one.canvas).sort(), frames.map((one) => one.id).sort(), out);
});

test("a capture whose server never comes back leaves the frames not taken as stopped, on one line, never failed", browserSkip, async () => {
  const app = await restartable();
  const frames = Array.from({ length: 6 }, (_, n) => frame(`gone-${n}`, `/page-${n}`, "Steady Page"));
  const one = captureProject(frames);
  const run = capture(one, app.base, { CANVAS_SERVER_BACK_MS: "3000" });
  await until(() => /^ok\s+gone-/m.test(run.soFar()), "a first frame taken", 120_000);
  await app.down();
  const { code, out } = await run.done;
  assert.equal(code, 1, out);
  assert.equal(out.match(/capture: nothing answers at http:\/\/127\.0\.0\.1:\d+ any more: its server stopped and did not come back within 3 s, so the frames not taken yet are left for the next run, and every picture taken is kept/g)?.length, 1, out);
  assert.doesNotMatch(out, /^FAIL /m, out);
  assert.match(out, /frame\(s\) not taken, because the run was stopped \(its app's server stopped\) before they were/, out);
  assert.deepEqual(lastRun(one.canvas)?.failed ?? [], [], out);
});

/* ------------------------------------------------------------------ 5. the explorer */

const PROJECT = process.env.CANVAS_TEST_PROJECT;
const needsProject = (name, body) =>
  PROJECT && !NO_SKILL_DEPS ? test(name, { timeout: 600_000 }, body) : test(name, { skip: "set CANVAS_TEST_PROJECT to a project that has playwright and esbuild to run this test" }, body);

const PAGES = ["/", "/alpha", "/beta", "/gamma", "/delta", "/epsilon", "/zeta"];
const titleOf = (route) => (route === "/" ? "Home" : route.slice(1, 2).toUpperCase() + route.slice(2));

/* The app as a server process: each page has three buttons that each show a panel; the first visit to DIE_AT kills it with
   SIGKILL (once: DIE_MARKER remembers it), and it takes a second to start, so the explorer meets refusals while it restarts. */
const APP = `import http from "node:http";
import { existsSync, writeFileSync } from "node:fs";
const PAGES = ${JSON.stringify(PAGES)};
const titleOf = (route) => (route === "/" ? "Home" : route.slice(1, 2).toUpperCase() + route.slice(2));
const html = (title) => \`<!doctype html><html><head><meta charset="utf-8"><title>\${title}</title><style>body{font:16px sans-serif;margin:0} main{padding:16px}</style></head><body>
<main><h1>\${title}</h1><p>The \${title} page</p>
<button onclick="show('One')">Show one</button> <button onclick="show('Two')">Show two</button> <button onclick="show('Three')">Show three</button>
<section id="panel"></section></main>
<script>function show(n){document.getElementById("panel").innerHTML="<h2>\${title} panel "+n+"</h2><p>Details for "+n+"</p>";}</script>
</body></html>\`;
setTimeout(() => {
  http
    .createServer((request, response) => {
      const at = new URL(request.url, "http://x").pathname;
      if (at === process.env.DIE_AT && !existsSync(process.env.DIE_MARKER)) {
        writeFileSync(process.env.DIE_MARKER, "died");
        process.kill(process.pid, "SIGKILL");
      }
      if (!PAGES.includes(at)) return response.writeHead(404).end();
      setTimeout(() => response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(html(titleOf(at))), 150);
    })
    .listen(Number(process.argv[2]));
}, 1000);
`;

async function exploredApp({ restarts }) {
  const root = scratch("build-server-lost-explore-");
  symlinkSync(path.join(PROJECT, "node_modules"), path.join(root, "node_modules"));
  for (const route of PAGES) write(root, `pages/${route === "/" ? "index" : route.slice(1)}.js`, "export default function Page() {\n  return null;\n}\n");
  write(root, "build.mjs", "process.exit(0);\n");
  write(root, "server.mjs", APP);
  const said = [];
  const gone = [];
  const app = await productionApp({
    root,
    canvas: "app",
    port: await freePort(),
    pinned: true,
    stack: { kind: "plain" },
    buildCmd: "node build.mjs",
    serveCmd: "node server.mjs {port}",
    buildEnv: { DIE_AT: "/delta", DIE_MARKER: path.join(root, "died.txt") },
    restarts,
    onGone: (line) => gone.push(line),
    measure: async () => calm,
    say: (line) => said.push(line),
  });
  assert.equal(app.error, undefined, app.error);
  closers.push(async () => app.stop());
  write(root, "design-canvas/settings.json", JSON.stringify({ appUrl: app.base }));
  return { root, app, said, gone };
}

function explore(root, env = {}) {
  let output = "";
  const child = spawn(process.execPath, toolArgs("explore.mjs", root, ["--canvas", "app", "--no-pictures", "--lanes", "2"]), { cwd: root, env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"] });
  child.stdout.on("data", (chunk) => (output += chunk));
  child.stderr.on("data", (chunk) => (output += chunk));
  return new Promise((resolve) => child.on("close", (code) => resolve({ code, output })));
}

const routesIn = (root) => {
  const out = JSON.parse(readFileSync(path.join(root, "design-canvas/generated/app.json"), "utf8"));
  return new Set(out.flows.flatMap((flow) => flow.screens.map((one) => one.route)));
};

needsProject("a server killed mid-explore is started again, and every page is explored, none failed", async () => {
  const { root, said, gone } = await exploredApp({ restarts: 1 });
  const { code, output } = await explore(root);
  assert.ok(existsSync(path.join(root, "died.txt")), "the server was killed during the run");
  assert.equal(code, 0, output.slice(-3000));
  assert.match(said.join("\n"), /was killed \(SIGKILL\) from outside the run[^\n]*; starting it again on :\d+, from the build already made/);
  assert.ok(said.some((line) => /answers on :\d+ again/.test(line)), said.join("\n"));
  assert.deepEqual(gone, []);
  assert.doesNotMatch(output, /^FAIL /m, output.slice(-3000));
  assert.match(output, /explore: nothing answered at http:\/\/localhost:\d+ for \d+s \(its server stopped or was restarting\); it answers again, and each page being explored then is explored again from its start/);
  const routes = routesIn(root);
  for (const route of PAGES) assert.ok(routes.has(route), `${route} is explored: ${[...routes].join(", ")}\n${output.slice(-2500)}`);
});

needsProject("a server that never comes back ends the explorer on one line, keeping the pages explored", async () => {
  const { root } = await exploredApp({ restarts: 0 });
  const { code, output } = await explore(root, { CANVAS_SERVER_BACK_MS: "3000" });
  assert.equal(code, 1, output.slice(-3000));
  const last = output.trim().split("\n").at(-1);
  assert.match(last, /^explore: nothing answers at http:\/\/localhost:\d+ any more: its server stopped and did not come back within 3s, so the run ends: (\d+) page visit\(s\) finished are kept in design-canvas\/rounds\/explore-app\.json, and the next run explores only the pages left$/, output.slice(-3000));
  assert.doesNotMatch(output, /^FAIL /m, output.slice(-3000));
  const kept = Number(/(\d+) page visit\(s\) finished are kept/.exec(last)[1]);
  assert.ok(kept >= 1, last);
});
