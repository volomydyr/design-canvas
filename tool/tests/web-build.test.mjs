/**
 * The web explorer and builds for apps that are not Next apps:
 *   - prepare.mjs: a build-step app's `prepare` command runs before pages are opened, again only when a file named in
 *     `prepareWatch` is newer than the last run (every call when there is no list, once per run), and a failure stops the run;
 *   - production-app.mjs: the Next variables reach a Next build only; a stack whose build is a folder (a plain app) is served from
 *     that folder by the skill's own server, never anything outside it; a stack with no known build is refused with what to pass;
 *   - capture-run.mjs: a plain app is prepared and served from its folder, and nothing of Next is ever run for it;
 *   - dev-server.mjs: a Vite dev server is told by its client module, the dev command follows the stack, and the check before a
 *     round prepares a build-step app first;
 *   - explore.mjs: a hash-routed app's `#/` addresses are pages of their own, each try loaded fresh; a Vite app's error overlay is
 *     never pressed and its dev files are never data reads; a phone-only app (its adapter says so) is explored at the phone alone.
 *
 *   node --test tool/tests/web-build.test.mjs
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import http from "node:http";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { NO_SKILL_DEPS, scratchSkill, toolArgs } from "./skill-tools.mjs";

/* Each module is loaded inside its test, so one that does not exist yet fails its own tests and no other. */
const load = (name) => import(`../${name}`);

const made = [];
const servers = [];
after(async () => {
  for (const server of servers) await new Promise((done) => server.close(done));
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

const scratch = (prefix) => {
  const dir = mkdtempSync(path.join(tmpdir(), `web-build-${prefix}-`));
  made.push(dir);
  return dir;
};
const write = (root, file, text) => {
  mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  writeFileSync(path.join(root, file), text);
};
const read = (root, file) => readFileSync(path.join(root, file), "utf8");
/** How many times the project's build script ran: it adds one line to runs.txt each time. */
const runs = (root) => (existsSync(path.join(root, "runs.txt")) ? read(root, "runs.txt").split("\n").filter(Boolean).length : 0);

/** A build-step app: src/app.html is built into public/index.html by build.mjs, which counts its runs (and fails when told to). */
function buildStepApp({ settings = {}, packageJson = null } = {}) {
  const root = scratch("app");
  if (packageJson) write(root, "package.json", JSON.stringify(packageJson));
  write(root, "src/app.html", "<!doctype html><title>Money</title><h1>Money</h1>\n");
  write(root, "public/index.html", "<!doctype html><title>Money</title><h1>Old build</h1>\n");
  write(
    root,
    "build.mjs",
    `import { appendFileSync, copyFileSync, existsSync } from "node:fs";
appendFileSync("runs.txt", "run\\n");
if (existsSync("fail.txt")) { console.log("building public/index.html"); console.error("Error: src/app.html has an unclosed tag"); process.exit(3); }
copyFileSync("src/app.html", "public/index.html");
`,
  );
  write(root, "design-canvas/settings.json", JSON.stringify({ appUrl: "http://127.0.0.1:9", prepare: "node build.mjs", prepareWatch: ["src/app.html"], ...settings }));
  return root;
}
/** Set a file's change time `seconds` from now, so "newer than the last run" never depends on the file system's clock grain. */
const touch = (root, file, seconds) => {
  const at = new Date(Date.now() + seconds * 1000);
  utimesSync(path.join(root, file), at, at);
};
const settingsOf = async (root) => (await load("project-settings.mjs")).readSettingsSafe(path.join(root, "design-canvas")).settings;
const withoutPrepared = (run) => async () => {
  const before = process.env.DESIGN_CANVAS_PREPARED;
  delete process.env.DESIGN_CANVAS_PREPARED;
  try {
    await run();
  } finally {
    if (before === undefined) delete process.env.DESIGN_CANVAS_PREPARED;
    else process.env.DESIGN_CANVAS_PREPARED = before;
  }
};

/** A port nothing listens on right now. */
const freePort = () =>
  new Promise((resolve) => {
    const probe = createServer().listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });

/** An HTTP server on a free port answering with `handler`; returns its base address. */
async function serve(handler) {
  const server = http.createServer(handler);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  servers.push(server);
  return `http://127.0.0.1:${server.address().port}`;
}

/** Run a command; resolves with its exit code and everything it printed. */
const run = (command, args, { cwd, env = process.env } = {}) =>
  new Promise((resolve) => {
    const child = spawn(command, args, { cwd, env });
    let output = "";
    child.stdout.on("data", (chunk) => (output += chunk));
    child.stderr.on("data", (chunk) => (output += chunk));
    child.on("close", (code) => resolve({ code, output }));
  });
/** The environment of a child tool: no CANVAS_* variable of this shell, no mark that a run already prepared the app. */
const childEnv = (extra = {}) => ({
  ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("CANVAS_") && name !== "DESIGN_CANVAS_PREPARED")),
  ...extra,
});

/* ------------------------------------------------------------------ prepare.mjs */

test(
  "prepare runs the project's command before pages open, and again only when a watched file is newer than the last run",
  withoutPrepared(async () => {
    const { prepareProject } = await load("prepare.mjs");
    const root = buildStepApp();
    const settings = await settingsOf(root);
    const first = await prepareProject({ root, settings });
    assert.equal(first.rebuilt, true, JSON.stringify(first));
    assert.equal(first.error, undefined);
    assert.match(first.why, /first run|no earlier run/);
    assert.equal(runs(root), 1);
    assert.match(read(root, "public/index.html"), /<h1>Money<\/h1>/, "the build ran in the project's folder");
    assert.ok(existsSync(path.join(root, "design-canvas", "rounds", "prepare.json")), "the last run is kept with the canvas's other run records");

    const again = await prepareProject({ root, settings });
    assert.equal(again.rebuilt, false, JSON.stringify(again));
    assert.equal(runs(root), 1, "nothing watched changed: not run again");

    touch(root, "src/app.html", 5);
    const edited = await prepareProject({ root, settings });
    assert.equal(edited.rebuilt, true);
    assert.match(edited.why, /src\/app\.html/, "names the file that is newer");
    assert.equal(runs(root), 2);

    /* Another command is another build, whatever the files say. */
    const other = buildStepApp({ settings: { prepare: "node build.mjs --again" } });
    await prepareProject({ root: other, settings: await settingsOf(other) });
    write(other, "design-canvas/settings.json", JSON.stringify({ appUrl: "http://127.0.0.1:9", prepare: "node build.mjs", prepareWatch: ["src/app.html"] }));
    assert.equal((await prepareProject({ root: other, settings: await settingsOf(other) })).rebuilt, true, "a changed command runs");
  }),
);

test(
  "with no watch list prepare runs on every call, except inside a run that already prepared the app",
  withoutPrepared(async () => {
    const { prepareProject } = await load("prepare.mjs");
    const root = buildStepApp();
    write(root, "design-canvas/settings.json", JSON.stringify({ appUrl: "http://127.0.0.1:9", prepare: "node build.mjs" }));
    const settings = await settingsOf(root);
    assert.equal((await prepareProject({ root, settings })).rebuilt, true);
    /* The tool that prepared marks its own run: the tools it starts (the explorer, the capture) inherit the mark and skip. */
    assert.equal(process.env.DESIGN_CANVAS_PREPARED, "node build.mjs");
    assert.equal((await prepareProject({ root, settings })).rebuilt, false);
    assert.equal(runs(root), 1);
    delete process.env.DESIGN_CANVAS_PREPARED;
    assert.equal((await prepareProject({ root, settings })).rebuilt, true, "a new run prepares again");
    assert.equal(runs(root), 2);
  }),
);

test(
  "a prepare that fails says so with its last lines, and runs again next time; no prepare runs nothing",
  withoutPrepared(async () => {
    const { prepareProject } = await load("prepare.mjs");
    const root = buildStepApp();
    write(root, "fail.txt", "");
    const settings = await settingsOf(root);
    const failed = await prepareProject({ root, settings });
    assert.equal(failed.rebuilt, false);
    assert.match(failed.error ?? "", /^node build\.mjs exited with code 3; its last lines:\n {4}building public\/index\.html\n {4}Error: src\/app\.html has an unclosed tag/);
    assert.equal(process.env.DESIGN_CANVAS_PREPARED, undefined, "a failed prepare marks nothing");
    rmSync(path.join(root, "fail.txt"));
    assert.equal((await prepareProject({ root, settings })).rebuilt, true, "a failed run is no last run");

    const none = buildStepApp();
    write(none, "design-canvas/settings.json", JSON.stringify({ appUrl: "http://127.0.0.1:9" }));
    assert.deepEqual(await prepareProject({ root: none, settings: await settingsOf(none) }), { rebuilt: false, why: null });
    assert.equal(runs(none), 0);
    /* Read from the project when the caller has no settings at hand. */
    const own = buildStepApp();
    assert.equal((await prepareProject({ root: own })).rebuilt, true);
  }),
);

/* ------------------------------------------------------------------ production-app.mjs */

test("a build gets Next's variables only when the app is a Next app", async () => {
  const { productionApp } = await load("production-app.mjs");
  const envOf = async (dependencies) => {
    const root = scratch("env");
    write(root, "package.json", JSON.stringify({ dependencies }));
    write(root, "build.mjs", `import { writeFileSync } from "node:fs"; writeFileSync("env.json", JSON.stringify(process.env));\n`);
    write(root, "server.mjs", `import http from "node:http"; http.createServer((q, s) => s.writeHead(404).end()).listen(Number(process.argv[2]));\n`);
    const app = await productionApp({ root, canvas: "x", port: await freePort(), pinned: true, buildCmd: "node build.mjs", serveCmd: "node server.mjs {port}", startTimeoutMs: 20_000 });
    app.stop?.();
    assert.equal(app.error, undefined, app.error);
    return JSON.parse(read(root, "env.json"));
  };
  const next = await envOf({ next: "15.0.0", react: "19.0.0" });
  assert.equal(next.NEXT_PUBLIC_CANVAS_PINS, "1");
  assert.equal(next.CANVAS_BUILD_DIR, ".next-canvas");
  const vite = await envOf({ vite: "7.3.1", react: "19.0.0" });
  assert.equal(vite.NEXT_PUBLIC_CANVAS_PINS, undefined, "a Vite build reads no Next variable");
  assert.equal(vite.CANVAS_BUILD_DIR, undefined);
});

test("a plain app is served from its folder by the skill's own server, and nothing outside that folder is", async () => {
  const { productionApp } = await load("production-app.mjs");
  const root = buildStepApp();
  write(root, "public/app.js", "console.log('app');\n");
  write(root, "public/notes/index.html", "<p>Notes</p>\n");
  write(root, "secret.txt", "not served\n");
  const said = [];
  const port = await freePort();
  /* No commands: the plain stack's own, which serves public/ (its prepare is the caller's to run). */
  const app = await productionApp({ root, canvas: "money", port, pinned: true, buildCmd: null, say: (line) => said.push(line) });
  try {
    assert.equal(app.error, undefined, app.error);
    assert.match(said.join("\n"), new RegExp(`serving public/ on :${port}`));
    const page = await fetch(`${app.base}/`);
    assert.equal(page.status, 200);
    assert.match(page.headers.get("content-type") ?? "", /^text\/html/);
    assert.match(await page.text(), /Old build/);
    const script = await fetch(`${app.base}/app.js`);
    assert.match(script.headers.get("content-type") ?? "", /javascript/);
    assert.match(await (await fetch(`${app.base}/notes/`)).text(), /Notes/, "a folder serves its index.html");
    for (const outside of ["/../secret.txt", "/%2e%2e/secret.txt", "/..%2fsecret.txt"]) {
      const answer = await fetch(`${app.base}${outside}`);
      assert.equal(answer.status, 404, outside);
      assert.doesNotMatch(await answer.text(), /not served/, outside);
    }
    assert.equal((await fetch(`${app.base}/missing.js`)).status, 404);
    assert.equal(app.stopped(), null);
  } finally {
    app.stop?.();
  }
  await new Promise((done) => setTimeout(done, 100));
  assert.ok(app.stopped(), "stopped once stopped");
});

test("a stack with no production build the canvas knows is refused, naming what to pass", async () => {
  const { productionApp } = await load("production-app.mjs");
  const root = scratch("webpack");
  write(root, "package.json", JSON.stringify({ dependencies: { react: "19.0.0", webpack: "5.0.0" } }));
  const app = await productionApp({ root, canvas: "x", port: await freePort(), pinned: true });
  assert.match(app.error ?? "", /no production build .*--build-cmd.*--serve-cmd/s);
});

/* ------------------------------------------------------------------ capture-run.mjs */

test("capture-run on a plain app runs its prepare and serves its folder, and never runs anything of Next", { timeout: 120_000 }, async () => {
  const root = buildStepApp();
  touch(root, "src/app.html", -60);
  const bin = scratch("bin");
  const log = path.join(bin, "npx.log");
  /* Any npx the run starts is written down and fails: a Next build here would reach for a package the project does not have. */
  write(bin, "npx", `#!/bin/sh\necho "$@" >> "${log}"\nexit 1\n`);
  chmodSync(path.join(bin, "npx"), 0o755);
  const port = await freePort();
  const { output } = await run(process.execPath, toolArgs("capture-run.mjs", root, ["--canvas", "money", "--port", String(port)]), {
    cwd: root,
    env: childEnv({ PATH: `${bin}:${process.env.PATH}` }),
  });
  assert.equal(existsSync(log) ? read(bin, "npx.log") : "", "", `no npx was run:\n${output}`);
  assert.doesNotMatch(output, /next build|next start|\.next-canvas/, output);
  assert.match(output, /prepared the app/, output);
  assert.equal(runs(root), 1, "the prepare ran once: it is this app's build");
  assert.match(output, new RegExp(`serving public/ on :${port}`), output);
});

/* ------------------------------------------------------------------ dev-server.mjs */

test("a Vite dev server is told by its client module; another server is still one it cannot tell", async () => {
  const { serverMode, checkDevServer } = await load("dev-server.mjs");
  const quick = { upgradeTimeoutMs: 300, requestTimeoutMs: 2_000 };
  const vite = await serve((req, res) => {
    if (req.url === "/@vite/client") return res.writeHead(200, { "content-type": "text/javascript" }).end("export const hot = true;");
    res.writeHead(200, { "content-type": "text/html" }).end("<p>app</p>");
  });
  const other = await serve((req, res) => res.writeHead(200, { "content-type": "text/html" }).end("<p>app</p>"));
  assert.equal(await serverMode(vite, { ...quick, devProbe: { clientPath: "/@vite/client" } }), "dev");
  assert.equal(await serverMode(vite, quick), "unknown", "with no probe of its own, today's answer");
  assert.equal(await serverMode(other, { ...quick, devProbe: { clientPath: "/@vite/client" } }), "unknown");
  const root = scratch("vite");
  write(root, "package.json", JSON.stringify({ scripts: { dev: "vite --port 5173" }, dependencies: { vite: "7.3.1", react: "19.0.0" } }));
  write(root, "design-canvas/settings.json", JSON.stringify({ appUrl: vite }));
  assert.deepEqual(await checkDevServer({ appUrl: vite, root, ...quick }), { mode: "dev", problem: null });
});

test("the dev command follows the stack when the project has no dev script", async () => {
  const { devCommand } = await load("dev-server.mjs");
  const vite = scratch("vite-cmd");
  write(vite, "package.json", JSON.stringify({ dependencies: { vite: "7.3.1", vue: "3.5.0" } }));
  assert.equal(devCommand(vite).command, "npx vite");
  const next = scratch("next-cmd");
  write(next, "package.json", JSON.stringify({ dependencies: { next: "15.0.0" } }));
  assert.equal(devCommand(next).command, "npx next dev");
  const plain = scratch("plain-cmd");
  write(plain, "index.html", "<!doctype html><p>app</p>\n");
  assert.equal(devCommand(plain).command, null, "a plain app has no dev command to name");
});

test(
  "the check before a round prepares a build-step app first, and a failed prepare stops the round",
  withoutPrepared(async () => {
    const { checkDevServer } = await load("dev-server.mjs");
    const quick = { upgradeTimeoutMs: 300, requestTimeoutMs: 2_000 };
    const app = await serve((req, res) => res.writeHead(200, { "content-type": "text/html" }).end("<p>app</p>"));
    const root = buildStepApp({ settings: { appUrl: app } });
    assert.deepEqual(await checkDevServer({ appUrl: app, root, ...quick }), { mode: "unknown", problem: null });
    assert.equal(runs(root), 1, "prepared before the round opens anything");
    assert.match(read(root, "public/index.html"), /<h1>Money<\/h1>/);
    delete process.env.DESIGN_CANVAS_PREPARED;
    touch(root, "src/app.html", 5);
    write(root, "fail.txt", "");
    const failed = await checkDevServer({ appUrl: app, root, ...quick });
    assert.match(failed.problem ?? "", /^the app could not be prepared: node build\.mjs exited with code 3/);
  }),
);

/* ------------------------------------------------------------------ explore.mjs */

/** Explore `root` with the skill's explorer (or `tool`, a scratch copy's); resolves with the exit code and what it printed. */
const explore = (root, slug, args = [], tool = null) =>
  run(process.execPath, [...(tool ? [path.join(tool, "explore.mjs"), "--canvas", slug, ...args, "--project", root] : toolArgs("explore.mjs", root, ["--canvas", slug, ...args]))], {
    cwd: root,
    env: childEnv(),
  });
const generated = (root, slug) => JSON.parse(read(root, `design-canvas/generated/${slug}.json`));
const screensOf = (out) => out.flows.flatMap((flow) => flow.screens);
const edgesOf = (out) => out.flows.flatMap((flow) => flow.edges);

test("a hash-routed app: each #/ address is a page of its own, and every try on it starts from a fresh load", { skip: NO_SKILL_DEPS, timeout: 240_000 }, async () => {
  const base = await serve((req, res) => {
    if (new URL(req.url, "http://x").pathname !== "/") return res.writeHead(404).end();
    res.writeHead(200, { "content-type": "text/html" }).end(`<!doctype html><html><head><meta charset="utf-8"><title>Hash app</title></head><body>
<nav><a href="#/">Home</a> <a href="#/settings">Settings</a></nav><main id="view"></main>
<script>
  const render = () => {
    const route = location.hash.replace(/^#/, "") || "/";
    const view = document.getElementById("view");
    if (route === "/settings") {
      view.innerHTML = '<h1>Settings</h1><p>Your preferences</p><button id="help">Show Help</button> <button id="tips">Show Tips</button><div id="out"></div>';
      document.getElementById("help").onclick = () => document.getElementById("out").insertAdjacentHTML("beforeend", "<p>Help text</p>");
      document.getElementById("tips").onclick = () => document.getElementById("out").insertAdjacentHTML("beforeend", "<p>Tips text</p>");
    } else view.innerHTML = "<h1>Home</h1><p>Welcome home</p>";
  };
  addEventListener("hashchange", render);
  render();
</script></body></html>`);
  });
  const root = scratch("hash");
  write(root, "design-canvas/settings.json", JSON.stringify({ appUrl: base, stack: { router: "hash" } }));
  const { code, output } = await explore(root, "hash", ["--lanes", "1", "--depth", "2"]);
  assert.equal(code, 0, output);
  const out = generated(root, "hash");
  assert.ok(out.pages.includes("/#/settings"), `the settings page is a page of its own: ${JSON.stringify(out.pages)}\n${output}`);
  assert.ok(!out.pages.includes("/#/"), "#/ is the start page");
  const settings = screensOf(out).filter((one) => one.route === "/#/settings");
  const tips = settings.find((one) => (one.steps ?? []).some((step) => step.click === "Show Tips"));
  const help = settings.find((one) => (one.steps ?? []).some((step) => step.click === "Show Help"));
  assert.ok(tips && help, JSON.stringify(settings, null, 2));
  assert.deepEqual(tips.expect, ["Tips text"], "pressed on a fresh load: no help text left over from the try before");
  assert.deepEqual(help.expect, ["Help text"]);
});

test("a Vite app's error overlay is never pressed, and its dev files are never read as the page's data", { skip: NO_SKILL_DEPS, timeout: 240_000 }, async () => {
  const base = await serve((req, res) => {
    const pathname = new URL(req.url, "http://x").pathname;
    if (pathname === "/node_modules/.vite/deps/_metadata.json") return res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ optimized: ["react", "react-dom"] }));
    if (pathname !== "/") return res.writeHead(404).end();
    res.writeHead(200, { "content-type": "text/html" }).end(`<!doctype html><html><head><meta charset="utf-8"><title>Dashboard</title></head><body>
<main><h1>Dashboard</h1><p>Numbers today</p><button id="panel">Open Panel</button><div id="out"></div><ul id="deps"></ul></main>
<vite-error-overlay><div><p>Overlay message</p><button id="close-overlay">Close Overlay</button></div></vite-error-overlay>
<script>
  document.getElementById("panel").onclick = () => (document.getElementById("out").innerHTML = "<p>Panel open</p>");
  document.getElementById("close-overlay").onclick = () => (document.getElementById("out").innerHTML = "<p>Overlay closed</p>");
  fetch("/node_modules/.vite/deps/_metadata.json").then((r) => r.json()).then((data) => {
    document.getElementById("deps").innerHTML = data.optimized.map((name) => "<li>" + name + "</li>").join("") || "<li>No modules</li>";
  });
</script></body></html>`);
  });
  const root = scratch("vite-explore");
  write(root, "package.json", JSON.stringify({ dependencies: { react: "19.0.0", vite: "7.3.1" } }));
  write(root, "design-canvas/settings.json", JSON.stringify({ appUrl: base }));
  const { code, output } = await explore(root, "dash", ["--lanes", "1", "--depth", "1", "--routes", "/"]);
  assert.equal(code, 0, output);
  const out = generated(root, "dash");
  const labels = edgesOf(out).map((one) => one.label);
  assert.ok(labels.includes("Presses Open Panel"), `the app's own control is pressed: ${JSON.stringify(labels)}`);
  assert.ok(!labels.some((one) => /Close Overlay/.test(one)), `the dev overlay's button is not: ${JSON.stringify(labels)}`);
  const devReads = screensOf(out).filter((one) => JSON.stringify(one.network ?? []).includes("node_modules/.vite"));
  assert.deepEqual(devReads.map((one) => one.id), [], "no loading, empty or failed frame for a dev file");
});

/**
 * A phone-only app as a real one is built: a screen with a mouse, or a big one, gets a page that says the app is made for phones,
 * and the app does not start there. Like many, it lets an automated browser through (`navigator.webdriver`), so only an explorer
 * that reads as a person's browser sees what a person sees.
 */
const MONEY = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Money</title></head><body>
<main id="main"></main>
<script>
  const big = matchMedia("(hover: hover) and (pointer: fine), (min-width: 700px) and (min-height: 600px)").matches && !navigator.webdriver;
  const main = document.getElementById("main");
  if (big) main.innerHTML = "<h1>Money is made for phones</h1><p>Open this page on your phone to start</p>";
  else {
    main.innerHTML = '<h1>Budget</h1><p>Spent this month</p><button id="add">Add Spending</button><div id="out"></div>';
    document.getElementById("add").onclick = () => (document.getElementById("out").innerHTML = "<p>Keypad open</p>");
  }
</script></body></html>`;
const serveMoney = () =>
  serve((req, res) => {
    if (new URL(req.url, "http://x").pathname !== "/") return res.writeHead(404).end();
    res.writeHead(200, { "content-type": "text/html" }).end(MONEY);
  });

test("the explorer's pages read as a person's browser: an app that lets automated browsers past its phone gate shows its desktop visitors the gate", { skip: NO_SKILL_DEPS, timeout: 240_000 }, async () => {
  const base = await serveMoney();
  const root = scratch("webdriver");
  write(root, "index.html", "<!doctype html><p>Money</p>\n");
  write(root, "design-canvas/settings.json", JSON.stringify({ appUrl: base }));
  const { code, output } = await explore(root, "money", ["--lanes", "1", "--depth", "1", "--no-phone", "--no-tablet"]);
  assert.equal(code, 0, output);
  const screens = screensOf(generated(root, "money"));
  assert.deepEqual(screens.map((one) => one.expect), [["Money is made for phones", "Open this page on your phone to start"]], JSON.stringify(screens, null, 2));
});

test("a phone-only app, as its adapter says: the phone gets the app, explored by touch; the desktop only what a desktop visitor sees", { skip: NO_SKILL_DEPS, timeout: 240_000 }, async () => {
  const base = await serveMoney();
  const dir = scratch("phone-skill");
  const tool = scratchSkill(dir);
  /* The plain stack's adapter, saying of this project that it is made only for phones. */
  write(tool, "platforms/web-plain.mjs", `export default { capabilities: { phoneOnly: ({ root }) => typeof root === "string" } };\nexport const PARTS_RULE = 2;\n`);
  const root = scratch("phone");
  write(root, "index.html", "<!doctype html><p>Money</p>\n");
  write(root, "design-canvas/settings.json", JSON.stringify({ appUrl: base }));
  const { code, output } = await explore(root, "money", ["--lanes", "1", "--depth", "1", "--phone", "402x874"], tool);
  assert.equal(code, 0, output);
  assert.match(output, /made only for phones/, output);
  const out = generated(root, "money");
  const screens = screensOf(out);
  const desktop = screens.filter((one) => one.device === undefined);
  const phone = screens.filter((one) => one.device === "phone");
  assert.deepEqual(desktop.map((one) => one.expect), [["Money is made for phones", "Open this page on your phone to start"]], `the desktop holds the page at rest, as a desktop visitor sees it:\n${JSON.stringify(screens, null, 2)}`);
  assert.equal(screens.length, desktop.length + phone.length, "no tablet");
  assert.ok(phone.length >= 2, JSON.stringify(screens, null, 2));
  assert.ok(phone.some((one) => (one.expect ?? []).includes("Keypad open")), "the phone has the app, pressed into by touch");
  assert.ok(phone.every((one) => one.id.endsWith("--phone")), "the phone's own ids, the same a desktop and phone run gives");
  assert.ok(!phone.some((one) => JSON.stringify(one.expect).includes("made for phones")), "the phone is never shown the gate");
  assert.deepEqual(out.devices, { phone: { w: 402, h: 874 } });

  const refused = await explore(root, "money", ["--no-phone"], tool);
  assert.equal(refused.code, 2, refused.output);
  assert.match(refused.output, /made only for phones.*--no-phone/s);
});

/* ------------------------------------------------------------------ explore.mjs: a one-page app, explored whole */

/**
 * A one-page app, everything on one address: a list whose rows are of two kinds (plain, and with a note), each kind well past
 * eight rows, and a month list whose buttons each carry a label of their own (selectors that differ, one list all the same); a sheet four levels deep (Settings, Profile, Edit photo, Use camera); a story of three cards that turns on a timer
 * and on a tap of the story itself; a confirmation that removes something (never to be confirmed) and one that erases everything
 * (confirmed once: it leads to the first run, which has a step of its own).
 */
const WALLET = `<!doctype html><html><head><meta charset="utf-8"><title>Wallet</title>
<style>body{margin:0;font:16px/1.4 sans-serif} main{padding:16px} .row{display:block;width:100%;text-align:left;margin:2px 0}
#sheet,#story{position:fixed;inset:40px 16px auto;background:#fff;border:1px solid #333;padding:16px}</style></head><body>
<main id="main"></main>
<section id="sheet" role="dialog" aria-modal="true" aria-labelledby="sheet-title" hidden><h2 id="sheet-title"></h2><div id="sheet-body"></div></section>
<div id="story" role="dialog" aria-modal="true" aria-label="Story" hidden></div>
<script>
  const PLAIN = ["Bread", "Milk", "Apples", "Cheese", "Coffee", "Rice", "Butter", "Eggs", "Honey", "Juice"];
  const NOTED = ["Gift", "Repair", "Ticket", "Hotel", "Dinner", "Taxi", "Flowers", "Book", "Concert", "Parking"];
  let erased = false;
  const $ = (id) => document.getElementById(id);
  const button = (text, onclick) => { const b = document.createElement("button"); b.type = "button"; b.textContent = text; b.onclick = onclick; return b; };
  function sheet(title, lines, buttons) {
    $("sheet-title").textContent = title;
    const body = $("sheet-body"); body.textContent = "";
    for (const line of lines) { const p = document.createElement("p"); p.textContent = line; body.append(p); }
    for (const [text, go] of buttons) body.append(button(text, go));
    $("sheet").hidden = false;
  }
  const close = () => { $("sheet").hidden = true; };
  addEventListener("keydown", (e) => { if (e.key === "Escape") { close(); $("story").hidden = true; } });
  function profile() {
    sheet("Profile", ["Your name and photo"], [
      ["Edit photo", () => sheet("Photo", ["Pick where the photo comes from"], [["Use camera", () => sheet("Camera", ["Camera ready"], [])]])],
      ["Remove profile", () => sheet("", ["Remove profile?", "The photo and name go"], [["Remove profile", () => { close(); $("main").innerHTML = "<p>Profile removed</p>"; }], ["Cancel", profile]])],
    ]);
  }
  function settings() {
    sheet("Settings", ["Everything about the wallet"], [
      ["Profile", profile],
      ["Erase everything", () => sheet("", ["Erase everything?", "Every entry goes"], [["Erase everything", () => { erased = true; close(); render(); }], ["Cancel", settings]])],
    ]);
    /* a switch: turning it on changes no words, only what it shows */
    const dark = button("Dark mode", () => dark.setAttribute("aria-checked", String(dark.getAttribute("aria-checked") !== "true")));
    dark.setAttribute("role", "switch"); dark.setAttribute("aria-checked", "false");
    $("sheet-body").append(dark);
  }
  function story() {
    const cards = ["Card one: you spent less", "Card two: your top category", "Card three: the week in short"];
    let i = 0, timer = null;
    const box = $("story");
    const show = () => {
      box.textContent = "";
      /* the card is announced as it changes, as stories are */
      const stage = document.createElement("div"); stage.setAttribute("aria-live", "polite");
      const p = document.createElement("p"); p.textContent = cards[i]; stage.append(p); box.append(stage);
      box.append(button("Close", () => { clearTimeout(timer); box.hidden = true; }));
      clearTimeout(timer);
      timer = setTimeout(() => { if (i < cards.length - 1) { i += 1; show(); } }, 3500);
    };
    box.onpointerup = (e) => { if (e.target.closest("button")) return; if (i < cards.length - 1) { i += 1; show(); } };
    box.hidden = false; show();
  }
  function render() {
    const main = $("main"); main.textContent = "";
    if (erased) {
      main.innerHTML = "<h1>Welcome, start here</h1>";
      main.append(button("Start fresh", () => { main.innerHTML = "<h1>Fresh start ready</h1>"; }));
      return;
    }
    main.innerHTML = "<h1>Wallet</h1><p>Your money today</p>";
    const list = document.createElement("div");
    PLAIN.forEach((name, k) => {
      list.append(button(name, () => sheet(name, ["A plain entry"], [])));
      const b = document.createElement("button"); b.type = "button"; b.className = "row noted";
      b.innerHTML = "<span class=name></span><span class=note>with a note</span>"; b.firstChild.textContent = NOTED[k];
      b.onclick = () => sheet(NOTED[k], ["An entry with a note: " + NOTED[k].toLowerCase()], []);
      list.append(b);
    });
    for (const b of list.querySelectorAll("button:not(.noted)")) b.className = "row";
    const months = document.createElement("div"); months.className = "months";
    for (const month of ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]) {
      const b = button(month, () => sheet("Month", ["Spending in " + month], []));
      b.setAttribute("aria-label", month + " 2027"); b.className = "month"; months.append(b);
    }
    main.append(list, months, button("Settings", settings), button("Weekly story", story));
  }
  render();
</script></body></html>`;

test("a one-page app is explored whole: deep sheets, every kind of row, each story card held, no destructive confirmation but the first run's", { skip: NO_SKILL_DEPS, timeout: 600_000 }, async () => {
  const base = await serve((req, res) => {
    if (new URL(req.url, "http://x").pathname !== "/") return res.writeHead(404).end();
    res.writeHead(200, { "content-type": "text/html" }).end(WALLET);
  });
  const root = scratch("wallet");
  write(root, "index.html", "<!doctype html><p>Wallet</p>\n");
  write(root, "design-canvas/settings.json", JSON.stringify({ appUrl: base }));
  /* No --depth and no --per-page: a one-page app's caps are sized to the app. */
  const { code, output } = await explore(root, "wallet", ["--lanes", "2", "--no-phone", "--no-tablet"]);
  assert.equal(code, 0, output);
  assert.match(output, /one page holds the whole app/, output);
  const screens = screensOf(generated(root, "wallet"));
  const said = (words) => screens.filter((one) => (one.expect ?? []).some((line) => line.includes(words)));
  const list = JSON.stringify(screens.map((one) => [one.id, one.expect, one.steps]), null, 1);
  assert.equal(said("Camera ready").length, 1, `four presses deep:\n${list}`);
  assert.ok(said("An entry with a note").length >= 1, `the second kind of row is opened too:\n${list}`);
  assert.ok(said("A plain entry").length >= 1, list);
  assert.ok(said("A plain entry").length <= 2 && said("An entry with a note").length <= 2, `two of each kind:\n${list}`);
  for (const card of ["Card one", "Card two", "Card three"]) {
    const found = said(card);
    assert.equal(found.length, 1, `${card} is a state of its own:\n${list}`);
    assert.equal(found[0].fleeting, true, `${card} is held as it shows, since the story turns on its own`);
  }
  assert.equal(said("Spending in").length, 2, `two of a list whose items each have a selector of their own:\n${list}`);
  assert.equal(screens.filter((one) => JSON.stringify(one.steps?.at(-1)) === JSON.stringify({ click: "Dark mode", role: "switch" })).length, 1, `a switch turned on is a state, though no words change:\n${list}`);
  assert.ok(!screens.some((one) => (one.expect ?? []).some((line) => line.startsWith("◉"))), "and what is picked is never claimed");
  assert.equal(said("Remove profile?").length, 1, "the confirmation is entered");
  assert.equal(said("Profile removed").length, 0, `and never confirmed:\n${list}`);
  assert.equal(said("Erase everything?").length, 1);
  assert.equal(said("Welcome, start here").length, 1, `erasing everything is confirmed once, for the first run:\n${list}`);
  assert.equal(said("Fresh start ready").length, 1, "and the first run is explored too");
});

/* ------------------------------------------------------------------ explore.mjs: every look of a one-page app */

/**
 * Looks a one-page app shows that words alone miss: a control below the fold of a sheet that scrolls inside itself; a choice
 * that changes only how a control looks (a class, no words, no aria); a status that settles a moment after the press; a toast
 * that is all a press shows; two stories whose cards say the same words with other numbers.
 */
const NOTES = `<!doctype html><html><head><meta charset="utf-8"><title>Notes</title>
<style>body{margin:0;font:16px/1.4 sans-serif} main{padding:16px} .on{background:#333;color:#fff}
#sheet,#story{position:fixed;top:40px;left:16px;right:16px;background:#fff;border:1px solid #333;padding:16px}
#sheet{max-height:260px;overflow:auto} .spacer{height:700px} .toast{position:fixed;bottom:16px;left:16px}</style></head><body>
<main id="main"><h1>Notes</h1><p>All your notes</p></main>
<section id="sheet" role="dialog" aria-modal="true" aria-labelledby="sheet-title" hidden><h2 id="sheet-title"></h2><div id="sheet-body"></div></section>
<div id="story" role="dialog" aria-modal="true" aria-label="Story" hidden></div>
<div id="toast" class="toast" role="status" hidden></div>
<script>
  const $ = (id) => document.getElementById(id);
  const button = (text, onclick) => { const b = document.createElement("button"); b.type = "button"; b.textContent = text; b.onclick = onclick; return b; };
  addEventListener("keydown", (e) => { if (e.key === "Escape") { $("sheet").hidden = true; $("story").hidden = true; } });
  function options() {
    $("sheet-title").textContent = "Options";
    const body = $("sheet-body"); body.textContent = "";
    const status = document.createElement("p"); status.textContent = "Last refreshed this morning";
    const compact = button("Compact view", () => compact.classList.toggle("on"));
    const spacer = document.createElement("div"); spacer.className = "spacer";
    /* the answer comes from the server, a while after the press */
    body.append(status, button("Refresh", () => { status.textContent = "Refreshing…"; fetch("/refresh").then((r) => r.text()).then((text) => { status.textContent = text; }); }), compact, spacer,
      button("Export data", () => { $("sheet-title").textContent = "Export"; body.innerHTML = "<p>Export ready</p>"; }));
    $("sheet").hidden = false; $("sheet").scrollTop = 0;
  }
  function story(cards) {
    let i = 0, timer = null;
    const box = $("story");
    const show = () => {
      box.textContent = "";
      const stage = document.createElement("div"); stage.setAttribute("aria-live", "polite");
      const p = document.createElement("p"); p.textContent = cards[i]; stage.append(p); box.append(stage);
      box.append(button("Close", () => { clearTimeout(timer); box.hidden = true; }));
      clearTimeout(timer);
      timer = setTimeout(() => { if (i < cards.length - 1) { i += 1; show(); } }, 4000);
    };
    box.onpointerup = (e) => { if (e.target.closest("button")) return; if (i < cards.length - 1) { i += 1; show(); } };
    box.hidden = false; show();
  }
  $("main").append(
    button("Copy link", () => { $("toast").textContent = "Link copied"; $("toast").hidden = false; setTimeout(() => { $("toast").hidden = true; }, 2500); }),
    button("Options", options),
    button("This week story", () => story(["This week: you spent less", "You saved $40", "This week in short"])),
    button("Last week story", () => story(["Last week: you spent more", "You saved $25", "Last week in short"])),
  );
</script></body></html>`;

test("every look of a one-page app: below a sheet's fold, a look-only choice, a settling status, a toast, and story cards with other numbers", { skip: NO_SKILL_DEPS, timeout: 600_000 }, async () => {
  const base = await serve((req, res) => {
    const pathname = new URL(req.url, "http://x").pathname;
    if (pathname === "/refresh") return void setTimeout(() => res.writeHead(200, { "content-type": "text/plain" }).end("Refreshed just now"), 1500);
    if (pathname !== "/") return res.writeHead(404).end();
    res.writeHead(200, { "content-type": "text/html" }).end(NOTES);
  });
  const root = scratch("notes");
  write(root, "index.html", "<!doctype html><p>Notes</p>\n");
  write(root, "design-canvas/settings.json", JSON.stringify({ appUrl: base }));
  const { code, output } = await explore(root, "notes", ["--lanes", "2", "--no-phone", "--no-tablet"]);
  assert.equal(code, 0, output);
  const screens = screensOf(generated(root, "notes"));
  const said = (words) => screens.filter((one) => (one.expect ?? []).some((line) => line.includes(words)));
  const list = JSON.stringify(screens.map((one) => [one.id, one.expect, one.steps, one.fleeting ?? null]), null, 1);
  const exported = said("Export ready");
  assert.equal(exported.length, 1, `a control below the sheet's fold is pressed:\n${list}`);
  const steps = exported[0].steps;
  assert.ok(steps.at(-2)?.scroll !== undefined && Object.values(steps.at(-1))[0] === "Export data", `brought into view first, so the capture can show it:\n${JSON.stringify(steps)}`);
  assert.equal(screens.filter((one) => Object.values(one.steps?.at(-1) ?? {})[0] === "Compact view").length, 1, `a choice that changes only a look is a state:\n${list}`);
  assert.equal(said("Refreshed just now").length, 1, `the status as it settles:\n${list}`);
  const toast = said("Link copied");
  assert.equal(toast.length, 1, `a toast that is all a press shows:\n${list}`);
  assert.equal(toast[0].fleeting, true, "held as it shows");
  assert.ok(!screens.some((one) => one.steps?.length > 1 && Object.values(one.steps[0])[0] === "Copy link"), "and the page under it is not explored again");
  assert.equal(said("You saved $40").length, 1, list);
  assert.equal(said("You saved $25").length, 1, `a story's cards are kept story by story, numbers and all:\n${list}`);
});

test("the explorer sees what the capture sees: the project's storage, clock and touch phone, as the capture plants them", { skip: NO_SKILL_DEPS, timeout: 240_000 }, async () => {
  const base = await serve((req, res) => {
    if (new URL(req.url, "http://x").pathname !== "/") return res.writeHead(404).end();
    res.writeHead(200, { "content-type": "text/html" }).end(`<!doctype html><html><head><meta charset="utf-8"><title>Seeded</title></head><body><main><h1 id="line"></h1></main>
<script>const d = new Date(); document.getElementById("line").textContent = [localStorage.getItem("greeting"), sessionStorage.getItem("tab"), d.getFullYear() === 2026 && d.getMonth() === 9 && d.getDate() === 31 ? "on the clock" : "off the clock",
  /iPhone/.test(navigator.userAgent) ? "iPhone" : "desktop", matchMedia("(pointer: coarse)").matches ? "touch" : "mouse"].join(" | ");</script></body></html>`);
  });
  const root = scratch("seeded");
  write(root, "index.html", "<!doctype html><p>Seeded</p>\n");
  write(root, "design-canvas/seeds/greeting.txt", "Seeded");
  write(root, "design-canvas/settings.json", JSON.stringify({
    appUrl: base,
    storage: { local: { greeting: { file: "design-canvas/seeds/greeting.txt" } }, session: { tab: "two" } },
    clock: "2026-10-31T09:41:00",
    devices: { phone: { touch: true } },
  }));
  const { code, output } = await explore(root, "seeded", ["--lanes", "1", "--depth", "1", "--phone", "390x844", "--no-tablet"]);
  assert.equal(code, 0, output);
  const screens = screensOf(generated(root, "seeded"));
  const line = (device) => screens.find((one) => one.device === device)?.expect?.[0];
  assert.equal(line(undefined), "Seeded | two | on the clock | desktop | mouse", JSON.stringify(screens, null, 2));
  assert.equal(line("phone"), "Seeded | two | on the clock | iPhone | touch", JSON.stringify(screens, null, 2));
});

test("the explorer takes its pages from the platform adapter's route files", { skip: NO_SKILL_DEPS, timeout: 240_000 }, async () => {
  const base = await serve((req, res) => {
    const pathname = new URL(req.url, "http://x").pathname;
    const pages = { "/": "<h1>Home</h1><p>The start page</p>", "/about.html": "<h1>About</h1><p>Who made it</p>" };
    if (!pages[pathname]) return res.writeHead(404).end();
    res.writeHead(200, { "content-type": "text/html" }).end(`<!doctype html><html><head><meta charset="utf-8"><title>Site</title></head><body><main>${pages[pathname]}</main></body></html>`);
  });
  const dir = scratch("routes-skill");
  const tool = scratchSkill(dir);
  write(tool, "platforms/web-plain.mjs", `export default { routeFiles: () => [{ route: "/", file: "index.html" }, { route: "/about.html", file: "about.html" }] };\nexport const PARTS_RULE = 2;\n`);
  const root = scratch("routes");
  write(root, "index.html", "<!doctype html><p>Home</p>\n");
  write(root, "about.html", "<!doctype html><p>About</p>\n");
  write(root, "design-canvas/settings.json", JSON.stringify({ appUrl: base }));
  const { code, output } = await explore(root, "site", ["--lanes", "1", "--depth", "1", "--no-phone", "--no-tablet"], tool);
  assert.equal(code, 0, output);
  assert.deepEqual(generated(root, "site").pages.sort(), ["/", "/about.html"], output);
});
