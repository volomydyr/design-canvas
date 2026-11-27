/**
 * The fixes of the security review of platform waves 1, 2 and 3a, one group per finding, each at unit level: pure functions and
 * fixtures, no simulator, no emulator, no browser.
 *
 *   M1  the canvas's build folder (`design-canvas/.build/`: the iPhone app's copied data, sign-in included) never reaches git
 *   M2  the iOS runner's port answers only the canvas: a per-run token in a header, no browser request, the loopback Host only
 *   L1  the device Open page answers only the canvas's own page or a typed address, and is never framed
 *   L2  the Android debug build takes canvas launch extras and the door link only from the shell (the canvas's adb)
 *   L3  hot reload signals only the flutter run the canvas started, never a process that took over a stale pid
 *   L4  settings.prepare's trust is written down beside buildCommand and serveCommand
 *   L5  the app channel takes as the app only a client whose hello carries the run's token; the React Native part dials only a
 *       loopback or private-network host
 *
 * The Swift group compiles the runner's server with the Mac's swiftc and asks it over the loopback; it is skipped where there is
 * no swiftc.
 *
 *   node --test tool/tests/security-wave3.test.mjs
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { EventEmitter } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import net from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const SKILL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const scratch = realpathSync(mkdtempSync(path.join(tmpdir(), "canvas-security-wave3-")));
after(() => rmSync(scratch, { recursive: true, force: true }));
const load = (relative) => import(pathToFileURL(path.join(SKILL, relative)).href);
const source = (relative) => readFileSync(path.join(SKILL, relative), "utf8");

let folders = 0;
const folder = (name) => {
  const dir = path.join(scratch, `${name}-${(folders += 1)}`);
  mkdirSync(dir, { recursive: true });
  return dir;
};
const git = (dir, ...args) => spawnSync("git", ["-C", dir, ...args], { encoding: "utf8", env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" } });
const gitRepo = (name) => {
  const dir = folder(name);
  git(dir, "init", "-q");
  return dir;
};
const ignored = (dir, probe) => git(dir, "check-ignore", "-q", "--no-index", "--", probe).status === 0;

/* ------------------------------------------------------------------ M1: design-canvas/.build/ */

test("M1: the canvas's build folder is in the repository's exclude list in a local canvas and in a shared one", async () => {
  const { excludeCanvas } = await load("scripts/ignore-rules.mjs");
  for (const shared of [false, true]) {
    const repo = gitRepo(shared ? "build-shared" : "build-local");
    if (shared) git(repo, "config", "--local", "design-canvas.shared", "true");
    const { file } = excludeCanvas(repo, shared);
    assert.match(readFileSync(file, "utf8"), /^\/design-canvas\/\.build\/$/m, `${shared ? "shared" : "local"}: the exclude list names the build folder`);
    assert.equal(ignored(repo, "design-canvas/.build/ios/sandbox/U/com.acme/Library/Cookies/Cookies.binarycookies"), true, "the copied app data is ignored");
    assert.equal(ignored(repo, "design-canvas/.build/ios/build.log"), true);
    if (shared) assert.equal(ignored(repo, "design-canvas/project/flows.ts"), false, "a shared canvas still commits its declaration");
  }
});

test("M1: an older shared install's exclude block gains the build line inside the block, and a second run changes nothing", async () => {
  const { excludeCanvas } = await load("scripts/ignore-rules.mjs");
  const repo = gitRepo("build-upgrade");
  const file = path.join(repo, ".git", "info", "exclude");
  writeFileSync(file, "# a project line\n/vendor/\n# design-canvas: the canvas stays on this machine (its installer keeps these lines)\n/.next-canvas/\n");
  assert.equal(excludeCanvas(repo, true).changed, true);
  const text = readFileSync(file, "utf8");
  assert.match(text, /\(its installer keeps these lines\)\n\/\.next-canvas\/\n\/design-canvas\/\.build\/\n/);
  assert.equal(excludeCanvas(repo, true).changed, false);
});

test("M1: git asked about the build folder, and the check's failures when git would take it", async () => {
  const { askGit, excludeCanvas, secretProblems, BUILD_RULE } = await load("scripts/ignore-rules.mjs");
  assert.equal(BUILD_RULE.line, "design-canvas/.build/");
  const repo = gitRepo("build-ask");
  git(repo, "config", "--local", "design-canvas.shared", "true");
  const before = askGit(repo);
  assert.equal(before.build.ignored, false);
  const failing = secretProblems(before);
  assert.ok(failing.some((line) => /design-canvas\/\.build\/x/.test(line) && /copied data/.test(line)), failing.join("\n"));
  excludeCanvas(repo, true);
  const now = askGit(repo);
  assert.equal(now.build.ignored, true);
  assert.equal(secretProblems(now).some((line) => /\.build/.test(line)), false, "covered by the exclude list: no failure");
  /* Tracked anyway: an ignore line does not stop a commit of a tracked file. */
  assert.ok(secretProblems(now, ["design-canvas/.build/ios/build.log"]).some((line) => /git tracks design-canvas\/\.build\/ios\/build\.log/.test(line)));
  assert.deepEqual(secretProblems({ git: false }), []);
});

test("M1: a shared install still writes its .gitignore lines although the exclude list now ignores the build folder", async () => {
  const { excludeCanvas, planIgnores, IGNORE_RULES } = await load("scripts/ignore-rules.mjs");
  const repo = gitRepo("build-plan");
  git(repo, "config", "--local", "design-canvas.shared", "true");
  excludeCanvas(repo, true);
  const plan = planIgnores(repo, "");
  assert.equal(plan.kind, "append", "the installer's own exclude line is not the project keeping canvas files local");
  assert.deepEqual(plan.lines, IGNORE_RULES.map((rule) => rule.line));
});

test("M1: check-install fails a shared canvas whose build folder git would take", async () => {
  const text = source("scripts/check-install.mjs");
  assert.match(text, /secretProblems\(asked, trackedCanvas\(target\)\)/, "the check reads the same answer the test above proves");
});

/* ------------------------------------------------------------------ M2: the iOS runner's port */

test("M2: the runner's environment carries the run's token beside its port and app", async () => {
  const { runnerEnv, RUNNER_TOKEN_ENV, RUNNER_TOKEN_HEADER } = await load("tool/drivers/xcuitest.mjs");
  assert.equal(RUNNER_TOKEN_ENV, "TEST_RUNNER_CANVAS_TOKEN");
  assert.equal(RUNNER_TOKEN_HEADER, "x-canvas-token");
  assert.deepEqual(runnerEnv({ port: 4801, app: "com.acme.shop", token: "t0k" }), {
    TEST_RUNNER_CANVAS_PORT: "4801",
    TEST_RUNNER_CANVAS_APP: "com.acme.shop",
    TEST_RUNNER_CANVAS_TOKEN: "t0k",
  });
});

/** A runner on a local port that keeps every request's headers and answers ok. */
async function headerRunner() {
  const heard = [];
  const server = http.createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => (body += chunk));
    request.on("end", () => {
      heard.push({ headers: request.headers, command: JSON.parse(body || "{}") });
      response.writeHead(200, { "content-type": "application/json", connection: "close" });
      response.end(JSON.stringify({ ok: true }));
    });
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  return { port: server.address().port, heard, close: () => new Promise((done) => server.close(done)) };
}

/** A runner build in a cache folder, as ensureRunner leaves it, so serve() starts it without xcodebuild. */
function builtRunner() {
  const sourceDir = folder("runner-source");
  mkdirSync(path.join(sourceDir, "Runner"), { recursive: true });
  writeFileSync(path.join(sourceDir, "Runner", "A.swift"), "// a\n");
  mkdirSync(path.join(sourceDir, "CanvasDriver.xcodeproj", "xcshareddata", "xcschemes"), { recursive: true });
  writeFileSync(path.join(sourceDir, "CanvasDriver.xcodeproj", "project.pbxproj"), "x\n");
  writeFileSync(path.join(sourceDir, "CanvasDriver.xcodeproj", "xcshareddata", "xcschemes", "CanvasDriver.xcscheme"), "x\n");
  const cacheRoot = folder("runner-cache");
  const run = async (file, args) => {
    if (args[0] === "-version") return { ok: true, stdout: "Xcode 27.0\nBuild version 27A100\n", stderr: "" };
    const derived = args[args.indexOf("-derivedDataPath") + 1];
    mkdirSync(path.join(derived, "Build", "Products"), { recursive: true });
    writeFileSync(path.join(derived, "Build", "Products", "CanvasDriver_iphonesimulator.xctestrun"), "x\n");
    return { ok: true, stdout: "", stderr: "" };
  };
  return { sourceDir, cacheRoot, run };
}

test("M2: a runner the driver starts gets a fresh token, and every request carries it", async () => {
  const { createXcuitestDriver, RUNNER_TOKEN_ENV, RUNNER_TOKEN_HEADER } = await load("tool/drivers/xcuitest.mjs");
  const runner = await headerRunner();
  const spawned = [];
  const fakeSpawn = (file, args, options) => {
    const child = new EventEmitter();
    child.exitCode = null;
    child.signalCode = null;
    child.kill = () => {
      child.exitCode = 0;
      child.emit("exit", 0, null);
    };
    spawned.push({ file, args, env: options.env });
    return child;
  };
  const tokens = [];
  try {
    for (let round = 0; round < 2; round += 1) {
      const built = builtRunner();
      const driver = createXcuitestDriver({
        device: { platform: "ios", target: async () => ({ ok: true, id: "U-1" }), terminate: async () => ({ ok: true }) },
        settings: { simulator: { app: "com.acme.shop" } },
        port: runner.port,
        ...built,
        spawn: fakeSpawn,
        clock: { now: () => 0, sleep: async () => {} },
      });
      await driver.prepare();
      await driver.tree().catch(() => null);
      const token = spawned.at(-1).env[RUNNER_TOKEN_ENV];
      assert.match(String(token), /^[A-Za-z0-9_-]{32,}$/, "a random token in the runner's environment");
      tokens.push(token);
      const sent = runner.heard.splice(0);
      assert.ok(sent.length >= 2, "alive, then the tree");
      for (const one of sent) assert.equal(one.headers[RUNNER_TOKEN_HEADER], token, `${one.command.cmd} carries the token`);
      for (const one of sent) assert.equal(one.headers.origin, undefined, "no Origin from the canvas's own requests");
      for (const one of sent) assert.equal(one.headers["sec-fetch-site"], undefined, "no Sec-Fetch-Site from the canvas's own requests");
    }
    assert.notEqual(tokens[0], tokens[1], "a new token each run");
  } finally {
    await runner.close();
  }
});

test("M2: a runner already listening is reached with the token it was started with", async () => {
  const { createXcuitestDriver, RUNNER_TOKEN_HEADER } = await load("tool/drivers/xcuitest.mjs");
  const runner = await headerRunner();
  try {
    const driver = createXcuitestDriver({ device: { platform: "ios", target: async () => ({ ok: true, id: "U-1" }) }, settings: { simulator: { app: "com.acme.shop" } }, runnerPort: runner.port, runnerToken: "given-token" });
    await driver.prepare();
    assert.equal(runner.heard[0].headers[RUNNER_TOKEN_HEADER], "given-token");
  } finally {
    await runner.close();
  }
});

const swiftc = spawnSync("xcrun", ["--find", "swiftc"], { encoding: "utf8" }).stdout?.trim();
const SWIFT_SKIP = swiftc && existsSync(swiftc) ? false : "no swiftc on this machine";

/** The runner's server compiled with a small main that answers every command with what it was asked, on `port` with `token`. */
function swiftServer() {
  const dir = folder("swift-server");
  writeFileSync(
    path.join(dir, "main.swift"),
    [
      "import Foundation",
      "let port = UInt16(CommandLine.arguments[1])!",
      "let token = CommandLine.arguments[2]",
      'let server = try CanvasServer(port: port, token: token) { command in ["ok": true, "heard": command["cmd"] ?? "none"] }',
      "server.start()",
      'print("listening"); fflush(stdout)',
      "dispatchMain()",
      "",
    ].join("\n"),
  );
  const binary = path.join(dir, "server");
  const built = spawnSync("xcrun", ["--sdk", "macosx", "swiftc", "-swift-version", "5", "-o", binary, path.join(SKILL, "tool", "ios", "CanvasDriver", "Runner", "CanvasServer.swift"), path.join(dir, "main.swift")], { encoding: "utf8", timeout: 300_000 });
  assert.equal(built.status, 0, `the runner's server compiles:\n${built.stderr}`);
  return binary;
}

const freePort = () =>
  new Promise((done) => {
    const probe = net.createServer().listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close(() => done(port));
    });
  });

/** One raw HTTP request to the loopback port: the status and the body. */
function rawPost(port, headers, body = '{"cmd":"tap","x":1,"y":2}') {
  return new Promise((done, fail) => {
    const socket = net.connect(port, "127.0.0.1");
    let reply = "";
    socket.on("data", (chunk) => (reply += chunk));
    socket.on("end", () => {
      const [head, ...rest] = reply.split("\r\n\r\n");
      done({ status: Number(/^HTTP\/1\.1 (\d+)/.exec(head)?.[1] ?? 0), body: rest.join("\r\n\r\n") });
    });
    socket.on("error", fail);
    const lines = [`POST / HTTP/1.1`, ...Object.entries(headers).map(([key, value]) => `${key}: ${value}`), `Content-Length: ${Buffer.byteLength(body)}`, "", body];
    socket.write(lines.join("\r\n"));
  });
}

test("M2: the runner's server answers the canvas only: its token, no browser headers, the loopback Host", { skip: SWIFT_SKIP, timeout: 360_000 }, async () => {
  const binary = swiftServer();
  const port = await freePort();
  const token = "sEcReT-token_0123456789abcdefABCDEF";
  const child = spawn(binary, [String(port), token], { stdio: ["ignore", "pipe", "pipe"] });
  try {
    await new Promise((done, fail) => {
      child.stdout.on("data", (chunk) => String(chunk).includes("listening") && done());
      child.once("exit", (code) => fail(new Error(`the server stopped (${code})`)));
    });
    /* The listener starts on its own queue: wait until the port takes a connection. */
    for (let tries = 0; ; tries += 1) {
      const open = await new Promise((done) => net.connect(port, "127.0.0.1").once("connect", function () { this.destroy(); done(true); }).once("error", () => done(false)));
      if (open) break;
      assert.ok(tries < 100, "the server's port opens");
      await settle(50);
    }
    const host = `127.0.0.1:${port}`;
    const ok = await rawPost(port, { Host: host, "X-Canvas-Token": token, "Content-Type": "application/json" });
    assert.equal(ok.status, 200);
    assert.deepEqual(JSON.parse(ok.body), { ok: true, heard: "tap" });
    assert.equal((await rawPost(port, { Host: `localhost:${port}`, "x-canvas-token": token })).status, 200, "localhost is the same machine");
    const refused = {
      "no token": { Host: host },
      "a wrong token": { Host: host, "X-Canvas-Token": `${token}x` },
      "a token one character short": { Host: host, "X-Canvas-Token": token.slice(0, -1) },
      "a web page's Origin": { Host: host, "X-Canvas-Token": token, Origin: "https://evil.example" },
      "a null Origin": { Host: host, "X-Canvas-Token": token, Origin: "null" },
      "a browser's Sec-Fetch-Site": { Host: host, "X-Canvas-Token": token, "Sec-Fetch-Site": "cross-site" },
      "a rebound host name": { Host: `evil.example:${port}`, "X-Canvas-Token": token },
      "another port": { Host: `127.0.0.1:${port + 1}`, "X-Canvas-Token": token },
      "no Host": { "X-Canvas-Token": token },
    };
    for (const [why, headers] of Object.entries(refused)) {
      const answer = await rawPost(port, headers);
      assert.equal(answer.status, 403, why);
      assert.doesNotMatch(answer.body, /heard/, `${why}: the command never ran`);
    }
  } finally {
    child.kill("SIGKILL");
  }
});

test("M2: the runner reads its token from the environment and refuses to start without one", () => {
  const tests = source("tool/ios/CanvasDriver/Runner/CanvasDriverTests.swift");
  assert.match(tests, /environment\["CANVAS_TOKEN"\]/);
  assert.match(tests, /CanvasServer\(port: port, token: token\)/);
});

/* ------------------------------------------------------------------ L1: the device Open page */

const OPEN_PARAM = "design-canvas-open";
const SHOP = { title: "Shop", note: "n", viewport: { w: 402, h: 874 }, flows: [{ id: "browse", title: "Browse", screens: [{ id: "home", label: "Home", route: "/" }], edges: [] }] };

async function deviceCanvas() {
  const root = folder("open-page");
  mkdirSync(path.join(root, "design-canvas", "project"), { recursive: true });
  writeFileSync(path.join(root, "design-canvas", "project", "flows.ts"), `export const CANVASES = ${JSON.stringify({ shop: SHOP })};\n`);
  writeFileSync(path.join(root, "design-canvas", "settings.json"), JSON.stringify({ platform: "ios", simulator: { driver: "xcuitest", app: "com.example.shop" } }));
  const { canvasApp } = await load("tool/server/app.mjs");
  const app = await canvasApp({ projectRoot: root, deviceTools: { simulatorIcon: async () => null } });
  const get = (address, headers = {}) => app.answer(new Request(`http://localhost:4100${address}`, { headers: { host: "localhost:4100", ...headers } }));
  return { app, get };
}

test("L1: the Open page answers the canvas's own page, a typed address and a tool, never another site, and is never framed", async () => {
  const { app, get } = await deviceCanvas();
  try {
    const address = `/?${OPEN_PARAM}=shop~home`;
    for (const site of [null, "same-origin", "none"]) {
      const page = await get(address, site ? { "sec-fetch-site": site, "sec-fetch-mode": "navigate" } : {});
      assert.equal(page.status, 200, `Sec-Fetch-Site ${site ?? "absent"}`);
      assert.match(await page.text(), /Opening in the iOS Simulator/);
      assert.match(page.headers.get("content-security-policy") ?? "", /frame-ancestors 'none'/);
      assert.equal(page.headers.get("x-frame-options"), "DENY");
    }
    for (const site of ["cross-site", "same-site"]) {
      const page = await get(address, { "sec-fetch-site": site, "sec-fetch-mode": "navigate", "sec-fetch-dest": "iframe" });
      assert.equal(page.status, 403, `Sec-Fetch-Site ${site}`);
      assert.doesNotMatch(await page.text(), /open-in-simulator/, "the refused page never asks for the opening");
    }
  } finally {
    app.stop();
  }
});

/* ------------------------------------------------------------------ L2: Android launch extras and the door link */

test("L2: the provider and the specimen activity act on canvas launch inputs only when the shell started the activity", () => {
  const gate = source("stubs/android/designcanvas/CanvasState.kt");
  /* One gate, read by both: the system's own record of who started the activity, with any referrer the sender wrote refused. */
  assert.match(gate, /fun fromCanvas\(activity: Activity\): Boolean/);
  assert.match(gate, /Intent\.EXTRA_REFERRER\b/);
  assert.match(gate, /Intent\.EXTRA_REFERRER_NAME\b/);
  assert.match(gate, /"com\.android\.shell"/);
  assert.match(gate, /activity\.referrer/);
  const provider = source("stubs/android/designcanvas/DesignCanvasProvider.kt");
  const preCreated = /override fun onActivityPreCreated[\s\S]*?\n {8}\}/.exec(provider)?.[0] ?? "";
  assert.match(preCreated, /if \(!CanvasState\.fromCanvas\(activity\)\) return/);
  assert.ok(preCreated.indexOf("fromCanvas") < preCreated.indexOf("CanvasState.apply"), "the gate comes before the extras are read");
  const specimen = source("stubs/android/designcanvas/SpecimenActivity.kt");
  const onCreate = /override fun onCreate[\s\S]*?CanvasState\.apply/.exec(specimen)?.[0] ?? "";
  assert.match(onCreate, /CanvasState\.fromCanvas\(this\)/, "the door link is read only when the shell opened it");
  const manifest = source("stubs/android/AndroidManifest.xml");
  assert.doesNotMatch(manifest, /android\.intent\.category\.BROWSABLE/, "no web page reaches the door");
});

/* ------------------------------------------------------------------ L3: the flutter run pid */

test("L3: only the flutter run the canvas started is the process hot reload signals", async () => {
  const { flutterRunMatches } = await load("tool/drivers/flutter.mjs");
  const root = "/work/app";
  const target = "/work/app/design-canvas/flutter/canvas_main.dart";
  const dart = "/opt/flutter/bin/cache/dart-sdk/bin/dart --packages=/opt/flutter/packages/flutter_tools/.dart_tool/package_config.json /opt/flutter/bin/cache/flutter_tools.snapshot";
  assert.equal(flutterRunMatches(`${dart} run -d UDID -t design-canvas/flutter/canvas_main.dart --pid-file design-canvas/rounds/flutter.pid`, { root, target }), true);
  assert.equal(flutterRunMatches(`${dart} run -d UDID -t ${target}`, { root, target }), true, "the target named by its absolute path");
  assert.equal(flutterRunMatches(`${dart} run -d UDID --target=design-canvas/flutter/canvas_main.dart`, { root, target }), true);
  assert.equal(flutterRunMatches("/Applications/Visual Studio Code.app/Contents/MacOS/Electron", { root, target }), false, "an editor that took the pid");
  assert.equal(flutterRunMatches(`${dart} run -d UDID -t lib/main.dart`, { root, target }), false, "another app's flutter run");
  assert.equal(flutterRunMatches("vim design-canvas/flutter/canvas_main.dart", { root, target }), false, "the target open in an editor is no flutter run");
  assert.equal(flutterRunMatches("", { root, target }), false);
  assert.equal(flutterRunMatches(null, { root, target }), false);
});

test("L3: a stale pid that another process took is dropped and never signalled", async () => {
  const { createFlutterDriver } = await load("tool/drivers/flutter.mjs");
  for (const method of ["reload", "restart"]) {
    const root = folder(`stale-pid-${method}`);
    mkdirSync(path.join(root, "design-canvas", "rounds"), { recursive: true });
    const pidFile = path.join(root, "design-canvas", "rounds", "flutter.pid");
    writeFileSync(pidFile, "4242\n");
    const signals = [];
    const asked = [];
    const driver = createFlutterDriver({
      root,
      signal: (pid, name) => signals.push([pid, name]),
      processCommand: async (pid) => (asked.push(pid), "/Applications/Xcode.app/Contents/MacOS/Xcode"),
    });
    const answer = await driver[method]();
    assert.equal(answer.ok, false);
    assert.match(answer.why, /process 4242 .* is not the flutter run the canvas started/s);
    assert.match(answer.why, /flutter run -d/, "with the command that starts it");
    assert.deepEqual(asked, [4242]);
    assert.deepEqual(signals.filter(([, name]) => name !== 0), [], `${method}: no signal reached it`);
    assert.equal(existsSync(pidFile), false, "the stale pid file is dropped");
  }
});

test("L3: the process command is read with ps, one argument each, no shell", async () => {
  const { processCommandOf } = await load("tool/drivers/flutter.mjs");
  const calls = [];
  const command = await processCommandOf(process.pid, { run: async (file, args) => (calls.push([file, args]), { ok: true, stdout: "node x\n", stderr: "" }) });
  assert.equal(command, "node x");
  assert.deepEqual(calls, [["ps", ["-ww", "-p", String(process.pid), "-o", "command="]]]);
  assert.equal(await processCommandOf(1, { run: async () => ({ ok: false, stdout: "", stderr: "" }) }), null);
  assert.match(String(await processCommandOf(process.pid)), /node/, "this test's own process, read for real");
});

/* ------------------------------------------------------------------ L4: settings.prepare */

test("L4: the traps say settings.prepare runs as you, with the trust of buildCommand and serveCommand", () => {
  const traps = source("references/traps.md");
  const section = /## 64\.[\s\S]*?(?=\n## |\n---)/.exec(traps)?.[0] ?? "";
  assert.ok(section, "a trap of its own");
  assert.match(traps, /^64\. /m, "listed in the contents");
  for (const word of ["prepare", "buildCommand", "serveCommand", "settings.json", "shell"]) assert.ok(section.includes(word), word);
});

/* ------------------------------------------------------------------ L5: the app channel */

/** An app channel on its own listening server, with the token it requires. */
async function channelOn(token) {
  const { createAppChannel } = await load("tool/server/app-channel.mjs");
  const channel = createAppChannel({ token });
  const server = http.createServer((request, response) => {
    response.writeHead(404);
    response.end();
  });
  server.on("upgrade", (req, socket, head) => channel.accept(req, socket, head));
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const sockets = [];
  return {
    channel,
    sockets,
    url: `ws://127.0.0.1:${server.address().port}/api/design-canvas/app-channel`,
    close: async () => {
      for (const one of sockets) one.close();
      channel.close();
      await new Promise((done) => server.close(done));
    },
  };
}

/** A client that says `hello` once open and answers every command with `who`. */
function client(at, hello, who) {
  const socket = new WebSocket(at.url);
  at.sockets.push(socket);
  const closed = new Promise((done) => socket.addEventListener("close", () => done(true)));
  socket.addEventListener("message", (event) => {
    const message = JSON.parse(String(event.data));
    socket.send(JSON.stringify({ id: message.id, reply: { who } }));
  });
  return new Promise((done) => socket.addEventListener("open", () => (socket.send(JSON.stringify({ type: "hello", ...hello })), done({ socket, closed }))));
}

const settle = (ms = 150) => new Promise((done) => setTimeout(done, ms));

test("L5: with a token, only a hello that carries it makes a client the app; a stranger never takes the app's place", async () => {
  const at = await channelOn("run-token-123");
  try {
    const stranger = await client(at, { app: "design-canvas" }, "stranger");
    await settle();
    assert.equal(at.channel.status().connected, false, "a hello with no token is no app");
    assert.equal((await at.channel.send("tree", {}, { timeoutMs: 300 })).code, "none", "and no command reaches it");
    assert.equal(await Promise.race([stranger.closed, settle(1000).then(() => false)]), true, "its line is closed");

    await client(at, { app: "design-canvas", token: "run-token-123" }, "app");
    await settle();
    assert.equal(at.channel.status().connected, true);
    assert.equal(at.channel.status().hello.token, undefined, "the token is not kept in the hello the tools read");

    await client(at, { app: "design-canvas", token: "wrong" }, "stranger");
    await client(at, { app: "design-canvas" }, "stranger");
    await settle();
    const answer = await at.channel.send("tree", {}, { timeoutMs: 2000 });
    assert.deepEqual(answer, { ok: true, reply: { who: "app" } }, "the real app keeps the line");
  } finally {
    await at.close();
  }
});

test("L5: a token read when the hello arrives, so a server that writes its port file after it starts still requires it", async () => {
  let token = null;
  const at = await channelOn(() => token);
  try {
    token = "later-token";
    await client(at, { app: "design-canvas" }, "stranger");
    await settle();
    assert.equal(at.channel.status().connected, false);
    await client(at, { app: "design-canvas", token: "later-token" }, "app");
    await settle();
    assert.equal(at.channel.status().connected, true);
  } finally {
    await at.close();
  }
});

test("L5: the port file carries the run's token for the app's bundle, and the server reads it back", async () => {
  const { serverPortText, writeServerPort, readChannelToken } = await load("tool/server/app-channel.mjs");
  const root = folder("port-token");
  const file = writeServerPort(root, 4123, { platform: "react-native" });
  const text = readFileSync(file, "utf8");
  const token = /export const CANVAS_CHANNEL_TOKEN = "([A-Za-z0-9_-]{32,})";/.exec(text)?.[1];
  assert.ok(token, text);
  assert.equal(readChannelToken(root), token);
  assert.equal(readChannelToken(folder("no-port-file")), null);
  assert.match(serverPortText(4100, "abc"), /CANVAS_CHANNEL_TOKEN = "abc"/);
});

test("L5: the canvas server requires the port file's token on its app channel", async () => {
  const { writeServerPort } = await load("tool/server/app-channel.mjs");
  const { canvasApp, listenAnyPort } = await load("tool/server/app.mjs");
  const root = folder("server-token");
  mkdirSync(path.join(root, "design-canvas", "project"), { recursive: true });
  writeFileSync(path.join(root, "design-canvas", "project", "flows.ts"), `export const CANVASES = ${JSON.stringify({ shop: SHOP })};\n`);
  writeFileSync(path.join(root, "design-canvas", "settings.json"), "{}");
  writeFileSync(path.join(root, "package.json"), JSON.stringify({ dependencies: { expo: "56.0.0", "react-native": "0.85.0" } }));
  const app = await canvasApp({ projectRoot: root });
  const { port, close } = await listenAnyPort(app.handle, app.upgrade);
  writeServerPort(root, port, { platform: "react-native" });
  const token = /CANVAS_CHANNEL_TOKEN = "([^"]+)"/.exec(readFileSync(path.join(root, "design-canvas", "generated", "canvas-server.ts"), "utf8"))[1];
  const at = { url: `ws://localhost:${port}/api/design-canvas/app-channel`, sockets: [] };
  try {
    await client(at, { app: "design-canvas" }, "stranger");
    await settle();
    assert.equal(app.channel.status().connected, false, "no token: no app");
    await client(at, { app: "design-canvas", token }, "app");
    await settle();
    assert.equal(app.channel.status().connected, true);
  } finally {
    for (const one of at.sockets) one.close();
    app.stop();
    await close();
  }
});

/** A function of canvas-native.tsx, taken out by its name and made JavaScript with esbuild, for the pure ones. */
function nativeFunction(name) {
  const text = source("stubs/rn/canvas-native.tsx");
  const start = text.indexOf(`export function ${name}(`);
  assert.ok(start >= 0, `canvas-native.tsx has ${name}`);
  let depth = 0;
  let end = text.indexOf("{", text.indexOf(")", start));
  for (let at = end; at < text.length; at += 1) {
    if (text[at] === "{") depth += 1;
    else if (text[at] === "}" && --depth === 0) {
      end = at + 1;
      break;
    }
  }
  const esbuild = createRequire(path.join(SKILL, "package.json"))("esbuild");
  const js = esbuild.transformSync(text.slice(start, end).replace(/^export /, ""), { loader: "ts" }).code;
  return new Function(`${js}\nreturn ${name};`)();
}

test("L5: the React Native part dials the bundler's host only when it is this machine or a private network", () => {
  const allowed = nativeFunction("channelHostAllowed");
  for (const host of ["localhost", "127.0.0.1", "127.8.9.1", "10.0.2.2", "10.1.2.3", "192.168.1.20", "172.16.0.5", "172.31.255.1", "169.254.10.1", "::1", "[::1]", "fd12:3456::1", "[fe80::1]"])
    assert.equal(allowed(host), true, host);
  for (const host of ["xxxx-anonymous-8081.exp.direct", "8.8.8.8", "172.32.0.1", "192.169.1.1", "11.0.0.1", "example.com", "10.0.0.1.evil.com", "[2001:db8::1]", "", "0.0.0.0", "1.2.3"])
    assert.equal(allowed(host), false, host || "(empty)");
  const native = source("stubs/rn/canvas-native.tsx");
  const url = /export function channelUrl\(\)[\s\S]*?\n\}/.exec(native)?.[0] ?? "";
  assert.match(url, /channelHostAllowed\(host\)/, "channelUrl asks before it names a host");
  assert.match(url, /return null/);
  const hello = /function hello\(\)[\s\S]*?\n\}/.exec(native)?.[0] ?? "";
  assert.match(hello, /token: CANVAS_CHANNEL_TOKEN/, "the hello carries the port file's token");
});
