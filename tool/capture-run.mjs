#!/usr/bin/env node
/**
 * design-canvas — capture the whole canvas against a production build, in one command.
 *
 *   node <skill>/tool/capture-run.mjs --canvas trips                 # changed frames only, the default
 *   node <skill>/tool/capture-run.mjs --canvas trips --all           # every frame
 *   node <skill>/tool/capture-run.mjs --canvas trips --reuse         # a build already running on --port
 *
 * A project whose pages work only in development (code gated on NODE_ENV, which a build always sets to "production") writes
 * "captureFrom": "dev" in design-canvas/settings.json: the run then builds nothing and captures the dev server running at
 * "appUrl", as `--reuse --port <its port>` would, warming its routes first and opening 4 pages at a time, as on any dev server.
 * "buildEnv" and "memory.buildHeapMb" there reach the build (production-app.mjs).
 *
 * A production build is the reliable thing to capture against: `next dev` compiles each route inside the capture's load
 * budget, so a different set of frames comes back blank every run. The build goes into its own folder (`--build-dir`,
 * `.next-canvas` by default, through `CANVAS_BUILD_DIR`) and is served on its own port, so the project's own dev server
 * keeps `.next` and its port.
 *
 * A web app on another stack builds and serves with its stack's own commands (`stack.build` in stack.mjs: Vite's build and preview,
 * for example), and a plain app is its `prepare` command (prepare.mjs) and its served folder, served by the skill's own server.
 * Every app's `prepare` runs first, when it is due.
 *
 * Its own flags are `--canvas`, `--port`, `--build-dir`, `--build-cmd`, `--serve-cmd` and `--reuse`; every other argument
 * (`--only`, `--all`, `--lanes`, `--storage-state`, `--browser-channel`, `--login-route`, `--no-login-check`...) goes to
 * `capture.mjs` as it is. The exit code is the capture's. `capture.mjs` already re-shoots a held frame alone once.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import path from "node:path";

import { checkAppHealth, stopClause } from "./app-health.mjs";
import { ONE_CAUSE_EXIT } from "./capture-breaker.mjs";
import { keyOfProject, leftoverBrowsers, spawnCollected } from "./browser-lifecycle.mjs";
import { prepareProject } from "./prepare.mjs";
import { buildDefaults, productionApp, webStackOf } from "./production-app.mjs";
import { buildOptions, captureServer, loadSettings } from "./project-settings.mjs";
import { projectFrom, TOOL_DIR, withoutProject, withProject } from "./project-root.mjs";

/* The project this run works on (`--project`, else the git top of the working directory) and its canvas folder. */
const { root: ROOT } = projectFrom();
await (await import("../scripts/catch-up.mjs")).startOfRun({ who: "capture-run", root: ROOT });

const OWN_VALUES = ["canvas", "port", "build-dir", "build-cmd", "serve-cmd"];
const argv = process.argv.slice(2);
const argOf = (name) => {
  const at = argv.indexOf(`--${name}`);
  return at === -1 ? null : argv[at + 1];
};
const has = (name) => argv.includes(`--${name}`);
/** Everything that is not one of this file's own flags, for capture.mjs. */
const passOn = withProject(withoutProject(argv).filter((one, at, kept) => one !== "--reuse" && !OWN_VALUES.some((name) => one === `--${name}` || kept[at - 1] === `--${name}`)), ROOT);

const canvas = argOf("canvas") ?? "main";
const buildDir = argOf("build-dir") ?? ".next-canvas";
/**
 * How this project builds and serves itself: Next by default, else its web stack's own commands (`buildDefaults`), overridable
 * because the capture only drives a URL.
 *   --build-cmd "npm run build"  --serve-cmd "npm run start -- --port {port}"
 * `{port}` is substituted. A Next build runs with `CANVAS_BUILD_DIR` and `NEXT_PUBLIC_CANVAS_PINS=1` in the environment; no other
 * stack gets them.
 */
const projectSettings = loadSettings(path.join(ROOT, "design-canvas"), "capture-run");
/**
 * Which server is captured (`captureServer`): `--reuse` on `--port`, the dev server at `appUrl` when the settings say
 * "captureFrom": "dev", else a build on its own port, so the dev server on the usual one is untouched (moved if occupied).
 */
const source = captureServer(projectSettings, { reuse: has("reuse"), port: argOf("port") });
const reuse = source.reuse;
/** The dev server the settings name: warmed and opened at a dev server's pace by the capture. */
const devServer = source.from === "settings";
let port = source.port ?? 3055;
/** What the reuse line names as the reason, when the settings asked for the dev server. */
const DEV_REASON = `"captureFrom": "dev" in design-canvas/settings.json says so: the dev server at "appUrl" is captured and nothing is built`;
const stack = webStackOf(ROOT);
const fromStack = buildDefaults(stack);
const ownBuild = argOf("build-cmd") ?? projectSettings.buildCommand;
const ownServe = argOf("serve-cmd") ?? projectSettings.serveCommand;
let buildCmd = fromStack ? (ownBuild ?? fromStack.buildCmd) : (ownBuild ?? "npx next build");
const serveCmd = fromStack ? (ownServe ?? fromStack.serveCmd) : (ownServe ?? "npx next start --port {port}");
const staticDir = fromStack && !ownServe ? fromStack.staticDir : null;

let base = `http://localhost:${port}`;

const started = Date.now();
const since = () => `${((Date.now() - started) / 1000).toFixed(1)}s`;
const say = (line) => console.log(`[capture-run ${since()}] ${line}`);

/** Every phase's wall time, printed at the end. */
const timings = [];
async function phase(name, run) {
  const at = Date.now();
  const value = await run();
  timings.push([name, Date.now() - at]);
  return value;
}

/* ------------------------------------------------------------------ 0. the memory a build and a capture need (app-health.mjs) */

/* A build and a capture on a machine deep in memory pressure crawl, so it is asked before either starts. A fresh build's server is
   measured by capture.mjs once it serves; a reused one is measured here, since reusing it is what this run would do. The fix is
   asked for only when a restart would make the server smaller (`serverVerdict` in app-health.mjs). */
{
  const memory = await checkAppHealth({
    appUrl: reuse ? base : null,
    fix: (found) =>
      devServer
        ? `${stopClause(found)} and start the dev server again`
        : `${stopClause(found)} and leave out --reuse, so a fresh build is served`,
  });
  if (memory.problem) {
    console.error(`capture-run: ${memory.problem}`);
    process.exit(2);
  }
  if (memory.line) say(memory.line);
}
/* Browsers an earlier canvas run of this project left behind are ended, and any other browser with nothing left to drive it is
   named, before a build and a capture add their own (`leftoverBrowsers`). */
for (const line of leftoverBrowsers({ reap: true, project: keyOfProject(ROOT) }).lines) say(line);

/* ------------------------------------------------------------------ 1. the project's prepare, when it is due (prepare.mjs) */

/* A build-step app's served files are what its prepare command writes: run first, so the build and every picture use them. A
   plain app's build is that very command (`stack.build.cmd`), so it is not run twice. */
if (!reuse && projectSettings.prepare) {
  const prepared = await phase("prepare", () => prepareProject({ root: ROOT, settings: projectSettings, say }));
  if (prepared.error) {
    console.error(`capture-run: the app could not be prepared: ${prepared.error}`);
    process.exit(1);
  }
  say(prepared.rebuilt ? `prepared the app: ${prepared.why}` : `the app is prepared: ${prepared.why}`);
  if (buildCmd === projectSettings.prepare) buildCmd = null;
}

/* ------------------------------------------------------------------ 2. the build, in its own folder (production-app.mjs) */

const app = await phase(reuse ? "reuse" : "build", () =>
  productionApp({ root: ROOT, canvas, port, pinned: has("port"), reuse, buildDir, buildCmd, serveCmd, staticDir, stack, ...buildOptions(projectSettings), ...(devServer ? { reuseReason: DEV_REASON } : {}), say }),
);
if (app.error) {
  console.error(`capture-run: ${app.error}`);
  process.exit(app.code ?? 1);
}
base = app.base;

/* ------------------------------------------------------------------ 3. the capture */

const { status, output } = await phase("capture", async () => {
  say("capturing");
  /* `--no-warm`: a build has already compiled every route; a dev server compiles each on its first visit, so it is warmed. */
  /* Eight lanes against a build, unless the caller said: a production server carries them; four on the dev server, so the person
     using it meanwhile can still work. */
  const lanes = has("lanes") || process.env.CANVAS_LANES ? [] : ["--lanes", devServer ? "4" : "8"];
  return spawnCollected("node", [path.join(TOOL_DIR, "capture.mjs"), "--canvas", canvas, "--url", base, ...(devServer ? [] : ["--no-warm"]), ...lanes, ...passOn], {
    cwd: ROOT,
    env: process.env,
  });
});

/* ------------------------------------------------------------------ 4. what it cost */

say("done");
for (const [name, ms] of timings) console.log(`  ${name.padEnd(10)} ${(ms / 1000).toFixed(1)}s`);
console.log(`  ${"total".padEnd(10)} ${((Date.now() - started) / 1000).toFixed(1)}s`);
/* Exit code 2 is capture.mjs saying it could not start (no browser, no session, a login redirect on the first page). */
if (status === 2) say("the capture could not start, so no screen was tried: the line above names the fix");
else if (status === ONE_CAUSE_EXIT) say("the capture stopped on one cause, named in its last lines above: fix that cause, then run this again");
else if (status !== 0) say("some screens do not prove their claims: see the problems above");
/* The capture's next steps, repeated last: the timings above would otherwise push them out of the tail a reader looks at. */
const next = status === 0 ? output.split("\n").filter((line) => line.startsWith("next: ")) : [];
if (next.length > 0) console.log(`\n${next.join("\n")}`);
process.exit(status);
