/**
 * Rounds and snap on every platform: which tools `snap.mjs`, `round.mjs` and `explore-round.mjs` run for the project's platform.
 *
 *   node --test tool/tests/round-platforms.test.mjs
 *
 * A Next app (and a project with no platform found) runs today's tools and today's build. A web app on another stack never builds
 * with Next: its stack's own build and serve commands, or, when the stack has no server of its own, the reviewer's running app. A
 * React Native app with no adapter file keeps today's Expo path. A phone app with its adapter file is explored and photographed on
 * the device (`explore-device.mjs`, `capture-device.mjs`), with the adapter's `prepare` run before anything is photographed. A phone
 * app whose adapter the skill does not have yet is refused before anything is written. The Design System is built only where the
 * adapter offers it (`capabilities.system`), and its hold still wins.
 *
 * The runs are real runs of the three tools in a copy of the skill whose spawned tools are stubs (each writes a line to a log and
 * the least its step leaves behind) and whose adapter folder holds only the adapters a test writes. No build, no browser, no device.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { adapterFor } from "../platforms/index.mjs";
import * as snapModule from "../snap.mjs";

/* Called through the module, so a missing export fails its own test rather than the whole file. */
const runPlan = (...args) => snapModule.runPlan(...args);
const prepareApp = (...args) => snapModule.prepareApp(...args);

const TOOL = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const SKILL = path.dirname(TOOL);
const DETECT = path.join(TOOL, "tests", "fixtures", "detect");
const made = [];
const write = (root, rel, text) => {
  mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  writeFileSync(path.join(root, rel), text);
};
const temp = (name) => {
  const dir = mkdtempSync(path.join(tmpdir(), `round-platforms-${name}-`));
  made.push(dir);
  return dir;
};

/** An adapter folder holding the given adapter files (`{ "ios.mjs": source }`). */
function adapterDir(files) {
  const dir = temp("adapters");
  for (const [name, text] of Object.entries(files)) write(dir, name, text);
  return dir;
}

/** The source of an adapter file: its capabilities, and a prepare hook that logs its call (`RP_LOG`) and answers `why`. */
const adapterSource = ({ capabilities = {}, prepare = true } = {}) => `import { appendFileSync } from "node:fs";
import path from "node:path";
export const capabilities = ${JSON.stringify(capabilities)};
${
  prepare
    ? `export function prepare(ctx) {
  if (process.env.RP_LOG) appendFileSync(process.env.RP_LOG, JSON.stringify({ tool: "prepare", args: [ctx.platform, path.basename(ctx.root), ctx.slug ?? ""], at: Date.now() }) + "\\n");
  return { rebuilt: true, why: "the installed app was older than its sources" };
}`
    : ""
}
`;

/* ------------------------------------------------------------------ the plan, per platform */

test("a Next app, and a folder with no platform found, run today's tools and today's build", async () => {
  for (const plan of [runPlan(await adapterFor(path.join(DETECT, "next"), { settings: null }), {}), runPlan(null, {})]) {
    assert.equal(plan.kind, "web");
    assert.equal(plan.explorer, "explore.mjs");
    assert.equal(plan.capture, "capture.mjs");
    assert.deepEqual(plan.production, {}, "productionApp's own defaults, which are Next's");
    assert.equal(plan.system, true);
    assert.equal(plan.openLater, false);
    assert.equal(plan.prepare, null);
  }
  const named = runPlan(await adapterFor(path.join(DETECT, "next"), { settings: null }), { buildCommand: "npm run build:canvas", serveCommand: "npm run serve -- {port}" });
  assert.deepEqual(named.production, { buildCmd: "npm run build:canvas", serveCmd: "npm run serve -- {port}" }, "the settings' commands, as today");
  assert.deepEqual(runPlan(null, { buildCommand: "make" }).production, { buildCmd: "make" });
});

test("a web app on another stack never builds with next: its stack's commands, or none when the stack has no server", async () => {
  const of = async (name, settings = {}) => runPlan(await adapterFor(path.join(DETECT, name), { settings: null, dir: adapterDir({}) }), settings);
  for (const name of ["vite-react", "vue", "svelte", "electron"]) {
    const plan = await of(name);
    assert.equal(plan.kind, "web", name);
    assert.equal(plan.capture, "capture.mjs", name);
    assert.deepEqual(plan.production, { buildCmd: "npx vite build --outDir .canvas-build --mode development", serveCmd: "npx vite preview --outDir .canvas-build --port {port} --strictPort" }, name);
  }
  /* Angular's build is served as files, and a plain app has no build: no production server, the reviewer's app is used. */
  assert.equal((await of("angular")).production, null);
  assert.equal((await of("plain")).production, null);
  assert.deepEqual((await of("angular", { serveCommand: "npx http-server .canvas-build/browser -p {port}" })).production, {
    buildCmd: "npx ng build --configuration development --output-path .canvas-build",
    serveCmd: "npx http-server .canvas-build/browser -p {port}",
  });
  assert.deepEqual((await of("vite-react", { buildCommand: "npm run build" })).production.buildCmd, "npm run build", "the settings win, command by command");
  for (const name of ["vite-react", "vue", "svelte", "angular", "plain", "electron", "capacitor", "tauri"]) {
    const production = (await of(name)).production;
    assert.doesNotMatch(JSON.stringify(production ?? {}), /\bnext\b/, `${name} never builds with next`);
  }
});

test("a React Native app with no adapter file keeps today's Expo path, and never builds with next", async () => {
  const plan = runPlan(await adapterFor(path.join(DETECT, "expo"), { settings: null, dir: adapterDir({}) }), {});
  assert.equal(plan.kind, "rn-today");
  assert.equal(plan.capture, "capture-sim.mjs", "an exploration is photographed through capture-sim, as today");
  assert.equal(plan.system, false, "no Design System on a phone app, as today");
  assert.equal(plan.openLater, true, "Open proved later, by hand, as today");
  assert.equal(plan.production, null);
  assert.equal(plan.prepare, null);
  assert.equal(runPlan(await adapterFor(path.join(DETECT, "rn-bare"), { settings: null, dir: adapterDir({}) }), {}).kind, "rn-today");
});

test("a phone app with its adapter file is explored and photographed on the device, with the adapter's prepare and capabilities", async () => {
  const dir = adapterDir({
    "ios.mjs": adapterSource({ capabilities: { capture: "device", explorer: "device", system: true, openProof: "device" } }),
    "react-native.mjs": adapterSource({ capabilities: { capture: "device", explorer: "device", openProof: "device" } }),
    "android.mjs": adapterSource({ capabilities: { openProof: "later" }, prepare: false }),
  });
  const ios = runPlan(await adapterFor(path.join(DETECT, "ios-swiftui"), { settings: null, dir }), {});
  assert.equal(ios.kind, "device");
  assert.equal(ios.platform, "ios");
  assert.equal(ios.explorer, "explore-device.mjs");
  assert.equal(ios.capture, "capture-device.mjs");
  assert.equal(ios.production, null, "nothing built for a browser");
  assert.equal(ios.system, true, "offered by its adapter");
  assert.equal(ios.openLater, false, "Open proved on the device");
  assert.equal(typeof ios.prepare, "function");
  /* React Native with its adapter: no Expo Router requirement, the device tools. */
  const rn = runPlan(await adapterFor(path.join(DETECT, "rn-bare"), { settings: null, dir }), {});
  assert.equal(rn.kind, "device");
  assert.equal(rn.capture, "capture-device.mjs");
  assert.equal(rn.system, false, "not offered: the phone default stays");
  const android = runPlan(await adapterFor(path.join(DETECT, "android-compose"), { settings: null, dir }), {});
  assert.equal(android.kind, "device");
  assert.equal(android.openLater, false, "the driver decides: UI Automator reads the tree, whatever the adapter declares");
  const linked = runPlan(await adapterFor(path.join(DETECT, "android-compose"), { settings: null, dir }), { emulator: { driver: "link" } });
  assert.equal(linked.openLater, true, "a link-driver app reads no tree: Open is proved later");
  assert.equal(android.prepare, null, "no hook, nothing to run");
});

test("a phone app whose adapter is not in the skill yet is refused, naming the adapter file it needs", async () => {
  const empty = adapterDir({});
  for (const [name, words] of [
    ["ios-swiftui", /an iPhone app .*tool\/platforms\/ios\.mjs/],
    ["android-compose", /an Android app .*tool\/platforms\/android\.mjs/],
    ["flutter", /a Flutter app .*tool\/platforms\/flutter\.mjs/],
  ]) {
    const plan = runPlan(await adapterFor(path.join(DETECT, name), { settings: null, dir: empty }), {});
    assert.equal(plan.kind, "missing", name);
    assert.match(plan.problem, words);
  }
});

test("a web adapter can leave the Design System out", async () => {
  const dir = adapterDir({ "web-vue.mjs": adapterSource({ capabilities: { system: false }, prepare: false }) });
  const plan = runPlan(await adapterFor(path.join(DETECT, "vue"), { settings: null, dir }), {});
  assert.equal(plan.kind, "web");
  assert.equal(plan.system, false);
});

test("prepare runs the adapter's hook with the run's facts, and says what it did; a hook that fails stops the run with its reason", async () => {
  assert.deepEqual(await prepareApp({ prepare: null }, {}), { ok: true, line: null }, "no hook: nothing said");
  let seen = null;
  const said = await prepareApp(
    {
      prepare: (ctx) => {
        seen = ctx;
        return { rebuilt: true, why: "Shop.app was older than 3 Swift files" };
      },
    },
    { root: "/p", slug: "shop" },
  );
  assert.equal(said.ok, true);
  assert.match(said.line, /Shop\.app was older than 3 Swift files/);
  assert.deepEqual(seen, { root: "/p", slug: "shop" });
  const current = await prepareApp({ prepare: async () => ({ rebuilt: false, why: "nothing changed since the last build" }) }, {});
  assert.match(current.line, /nothing changed since the last build/);
  const threw = await prepareApp({ prepare: () => { throw new Error("xcodebuild exited 65\nmore"); } }, {});
  assert.equal(threw.ok, false);
  assert.match(threw.problem, /xcodebuild exited 65/);
  assert.doesNotMatch(threw.problem, /more/, "one line");
  const answered = await prepareApp({ prepare: () => ({ error: "Metro is not running on :8081" }) }, {});
  assert.equal(answered.ok, false);
  assert.match(answered.problem, /Metro is not running on :8081/);
});

/* ------------------------------------------------------------------ the stubbed skill */

/** What each stub does when run, beside its log line. `real` stubs also lend the real module's exports, which the tools import. */
const STUBS = {
  "scripts/check-install.mjs": { body: "" },
  "scripts/install-canvas.mjs": { body: "" },
  "tool/explore.mjs": { body: "" },
  "tool/explore-device.mjs": { body: "" },
  "tool/capture.mjs": { body: `if (argv.includes("--plan")) console.log("plan: home"); else put(\`shots/\${arg("--canvas")}/manifest.json\`, { shots: [{ screenId: "home" }] });` },
  "tool/capture-device.mjs": { body: `put(\`shots/\${arg("--canvas")}/manifest.json\`, { shots: [{ screenId: "home" }] });` },
  "tool/capture-sim.mjs": { body: "" },
  "tool/preflight.mjs": { body: "" },
  "tool/parity.mjs": { real: true, body: "" },
  "tool/check-canvas.mjs": { real: true, body: `console.log("PASS");` },
  "tool/serve.mjs": { body: `console.log("the canvas: http://localhost:4999/design-canvas");` },
  "tool/system-generate.mjs": { real: true, body: `console.log(argv.includes("--estimate") ? "estimate" : "wrote the sets");` },
  "tool/system-capture.mjs": { body: `put("shots/_system/manifest.json", { sets: [{ id: "button" }], builtAt: new Date().toISOString() });` },
  "tool/components.mjs": { body: "" },
};

function stubText(rel, { real = false, body }) {
  return `${real ? `export * from ${JSON.stringify(pathToFileURL(path.join(SKILL, rel)).href)};\n` : ""}import { appendFileSync, mkdirSync, realpathSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const isMain = (() => { try { return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } })();
if (isMain) {
  const argv = process.argv.slice(2);
  const arg = (name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : null);
  const root = arg("--project") ?? arg("--target");
  const put = (rel, data) => { const file = path.join(root, "design-canvas", rel); mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, JSON.stringify(data)); };
  appendFileSync(process.env.RP_LOG, JSON.stringify({ tool: ${JSON.stringify(rel)}, args: argv.filter((one, at) => one !== "--project" && argv[at - 1] !== "--project"), at: Date.now() }) + "\\n");
  ${body}
  process.exit(0);
}
`;
}

/**
 * A copy of the skill: every tool linked to the real one; the three tools under test, `project-root.mjs` (so the tools they spawn
 * are this copy's) and the adapter registry copied; the adapter folder holding only `adapters`; the spawned tools replaced by stubs.
 */
function stubbedSkill(adapters = {}, stubs = {}) {
  const dir = temp("skill");
  for (const sub of ["tool", "scripts"]) {
    mkdirSync(path.join(dir, sub));
    for (const name of readdirSync(path.join(SKILL, sub))) symlinkSync(path.join(SKILL, sub, name), path.join(dir, sub, name));
  }
  /* The copied tools import what the page shares with them (`core/`), so the copy links that folder whole. */
  symlinkSync(path.join(SKILL, "core"), path.join(dir, "core"));
  for (const rel of ["tool/snap.mjs", "tool/round.mjs", "tool/explore-round.mjs", "tool/project-root.mjs"]) {
    rmSync(path.join(dir, rel));
    copyFileSync(path.join(SKILL, rel), path.join(dir, rel));
  }
  unlinkSync(path.join(dir, "tool", "platforms"));
  mkdirSync(path.join(dir, "tool", "platforms"));
  copyFileSync(path.join(TOOL, "platforms", "index.mjs"), path.join(dir, "tool", "platforms", "index.mjs"));
  for (const [name, text] of Object.entries(adapters)) write(dir, path.join("tool", "platforms", name), text);
  for (const [rel, stub] of Object.entries({ ...STUBS, ...stubs })) {
    rmSync(path.join(dir, rel), { force: true });
    writeFileSync(path.join(dir, rel), stubText(rel, stub));
  }
  return dir;
}

/* ------------------------------------------------------------------ the projects, the reviewer's app and the canvas server */

let server;
let base;
before(async () => {
  /* The reviewer's app and the canvas server in one: the canvas route says which frames it serves. */
  server = http.createServer((req, res) => {
    if (req.url.startsWith("/api/design-canvas/shots")) {
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ screens: [{ id: "home" }] }));
      return;
    }
    res.end("ok");
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => {
  server?.close();
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

const SCREEN = { id: "home", label: "Home", route: "/home" };

/** A project of the given kind with the canvas installed and one canvas, `main`, declared with one frame; never captured. */
function project(kind, settings = {}) {
  const root = temp(`project-${kind}`);
  if (kind === "ios") write(root, "Shop.xcodeproj/project.pbxproj", "// !$*UTF8*$!\n");
  if (kind === "plain") write(root, "public/index.html", "<!doctype html><title>Shop</title>\n");
  write(root, "design-canvas/settings.json", JSON.stringify(settings));
  write(root, "design-canvas/generated/main.json", JSON.stringify({ generatedAt: null, appUrl: null, pages: [], kinds: [], flows: [] }));
  write(root, "design-canvas/project/canvases/main.ts", `export const MainCanvas = { title: "Main", flows: [{ id: "main-flow", title: "Home", screens: ${JSON.stringify([SCREEN])}, edges: [] }] };\n`);
  write(root, "design-canvas/project/flows.ts", 'import { MainCanvas } from "./canvases/main";\n\nexport const CANVASES = {\n  main: MainCanvas,\n};\n');
  return root;
}

/** A real run of one of the tools in a stubbed skill. Not spawnSync: the app and canvas server answer from this process. */
function run(skill, script, args, root) {
  const log = path.join(skill, "log.jsonl");
  writeFileSync(log, "");
  return new Promise((done) => {
    const child = spawn(process.execPath, [path.join(skill, "tool", script), ...args, "--project", root], {
      cwd: root,
      env: { ...process.env, RP_LOG: log, CANVAS_SWAP_RATE_MB: "1000000", CANVAS_SERVER_LIMIT_GB: "1000" },
    });
    let output = "";
    child.stdout.on("data", (chunk) => (output += chunk));
    child.stderr.on("data", (chunk) => (output += chunk));
    child.on("close", (status) => {
      const steps = readFileSync(log, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line));
      done({ status, output, steps, names: steps.map((one) => path.basename(one.tool)) });
    });
  });
}
const argsOf = (result, name) => result.steps.find((one) => path.basename(one.tool) === name)?.args ?? null;

const IOS_ADAPTER = (capabilities) => ({ "ios.mjs": adapterSource({ capabilities: { capture: "device", explorer: "device", openProof: "device", ...capabilities } }) });

/* ------------------------------------------------------------------ snap */

test("snap on a phone app says the controls its explorer did not follow, which the explorer's own output would hide", async () => {
  const root = project("ios");
  /* The explorer's stand-in writes what the real one writes for a press that opened a system surface, and lends the real
     module's closing lines. */
  const explorer = {
    real: true,
    body: `put("generated/main.json", { pages: ["/"], flows: [], outside: [{ label: "Upload media", route: "/", steps: [{ click: "Upload media" }] }] });`,
  };
  const result = await run(stubbedSkill(IOS_ADAPTER({}), { "tool/explore-device.mjs": explorer }), "snap.mjs", ["--together", "--canvas", "main"], root);
  assert.equal(result.status, 0, result.output);
  assert.match(result.output, /\[snap [^\]]+\] not followed: 1 control\(s\) open a surface outside the app/);
  assert.match(result.output, /\[snap [^\]]+\] {3}Upload media on \//);
});

test("snap on an iPhone app with its adapter: prepare, then explore-device and capture-device, no browser tool and no build", async () => {
  const root = project("ios");
  const result = await run(stubbedSkill(IOS_ADAPTER({})), "snap.mjs", ["--together", "--canvas", "main"], root);
  assert.equal(result.status, 0, result.output);
  const order = result.names.filter((one) => one !== "check-install.mjs");
  assert.deepEqual(order, ["prepare", "explore-device.mjs", "capture-device.mjs", "check-canvas.mjs", "serve.mjs"], result.output);
  assert.deepEqual(argsOf(result, "prepare"), ["ios", path.basename(root), "main"]);
  assert.deepEqual(argsOf(result, "explore-device.mjs"), ["--canvas", "main", "--one-pass"], result.output);
  assert.deepEqual(argsOf(result, "capture-device.mjs"), ["--canvas", "main", "--all", "--adopt"], "a first capture takes every frame");
  assert.ok(!argsOf(result, "check-canvas.mjs").includes("--live-later"), "Open is proved on the device");
  assert.doesNotMatch(result.output, /building into|next build/, "no production build");
  assert.match(result.output, /the installed app was older than its sources/);
  assert.match(result.output, /READY FOR REVIEW/);
});

test("snap on an iPhone app: the Design System only where the adapter offers it, its sets written before the app is prepared", async () => {
  const off = await run(stubbedSkill(IOS_ADAPTER({ system: false })), "snap.mjs", ["--together", "--canvas", "main", "--system-scope", "all"], project("ios"));
  assert.equal(off.status, 0, off.output);
  assert.deepEqual(off.names.filter((one) => /system-|components/.test(one)), [], off.output);
  assert.match(off.output, /the Design System is not built for iPhone apps/);
  const on = await run(stubbedSkill(IOS_ADAPTER({ system: true })), "snap.mjs", ["--together", "--canvas", "main", "--system-scope", "all"], project("ios"));
  assert.equal(on.status, 0, on.output);
  const at = (name) => on.names.indexOf(name);
  assert.ok(at("system-generate.mjs") !== -1 && at("system-generate.mjs") < at("prepare"), `the sets before the build that compiles them:\n${on.names.join("\n")}`);
  assert.ok(at("system-capture.mjs") !== -1, on.output);
  assert.ok(!argsOf(on, "system-capture.mjs").includes("--url"), "no browser address on a device");
  /* The hold still wins. */
  const held = project("ios");
  write(held, "design-canvas/project/system-later.txt", "on hold\n");
  const hold = await run(stubbedSkill(IOS_ADAPTER({ system: true })), "snap.mjs", ["--together", "--canvas", "main", "--system-scope", "all"], held);
  assert.deepEqual(hold.names.filter((one) => /system-|components/.test(one)), [], hold.output);
  assert.match(hold.output, /on hold/);
});

test("snap on a plain web app builds nothing with next: it explores and photographs the reviewer's running app", async () => {
  const root = project("plain", {});
  write(root, "design-canvas/settings.json", JSON.stringify({ appUrl: base }));
  const result = await run(stubbedSkill(), "snap.mjs", ["--together", "--canvas", "main"], root);
  assert.equal(result.status, 0, result.output);
  assert.doesNotMatch(result.output, /building into|next build/);
  assert.deepEqual(argsOf(result, "explore.mjs").slice(0, 4), ["--canvas", "main", "--url", base]);
  assert.deepEqual(argsOf(result, "capture.mjs").slice(0, 4), ["--canvas", "main", "--url", base]);
  assert.ok(!result.names.includes("prepare"));
  assert.match(result.output, /READY FOR REVIEW/);
});

test("snap on an iPhone app whose adapter is not in the skill is refused before anything is installed", async () => {
  const result = await run(stubbedSkill(), "snap.mjs", ["--together", "--canvas", "main"], project("ios"));
  assert.equal(result.status, 2, result.output);
  assert.match(result.output, /an iPhone app .*tool\/platforms\/ios\.mjs/);
  assert.deepEqual(result.names, [], "nothing ran");
});

/* ------------------------------------------------------------------ round */

test("a round on an iPhone app with its adapter: prepare, then capture-device for the frames due, no browser capture, no app address", async () => {
  const root = project("ios");
  const result = await run(stubbedSkill(IOS_ADAPTER({})), "round.mjs", ["--canvas", "main", "--canvas-url", base], root);
  assert.equal(result.status, 0, result.output);
  assert.deepEqual(result.names, ["prepare", "preflight.mjs", "capture-device.mjs", "check-canvas.mjs"], result.output);
  assert.ok(!argsOf(result, "preflight.mjs").includes("--url"), "no app address on a device");
  assert.deepEqual(argsOf(result, "capture-device.mjs"), ["--canvas", "main", "--only", "home"], "the frame with no picture yet");
  const check = argsOf(result, "check-canvas.mjs");
  assert.ok(!check.includes("--url") && !check.includes("--live-later"), check.join(" "));
  assert.match(result.output, /ROUND PASS/);
});

test("a round on an iPhone app: --system photographs the Design System only where the adapter offers it", async () => {
  const withSystem = (capabilities) => {
    const root = project("ios");
    write(root, "design-canvas/shots/_system/manifest.json", JSON.stringify({ sets: [{ id: "button" }] }));
    return run(stubbedSkill(IOS_ADAPTER(capabilities)), "round.mjs", ["--canvas", "main", "--canvas-url", base, "--system"], root);
  };
  const off = await withSystem({ system: false });
  assert.equal(off.status, 0, off.output);
  assert.ok(!off.names.includes("system-capture.mjs"), off.output);
  assert.match(off.output, /the Design System is not built for iPhone apps/);
  const on = await withSystem({ system: true });
  assert.equal(on.status, 0, on.output);
  assert.deepEqual(argsOf(on, "system-capture.mjs"), ["--skip-unchanged"], "no browser address on a device");
  assert.ok(on.steps.some((one) => path.basename(one.tool) === "check-canvas.mjs" && one.args.includes("design-system")), on.output);
});

test("a round on an iPhone app whose adapter is not in the skill is refused before anything runs", async () => {
  const result = await run(stubbedSkill(), "round.mjs", ["--canvas", "main", "--canvas-url", base], project("ios"));
  assert.equal(result.status, 2, result.output);
  assert.match(result.output, /an iPhone app .*tool\/platforms\/ios\.mjs/);
  assert.deepEqual(result.names, []);
});

/* ------------------------------------------------------------------ the exploration round */

test("an exploration round on an iPhone app whose adapter is not in the skill is refused before it builds anything", async () => {
  const result = await run(stubbedSkill(), "explore-round.mjs", ["--canvas", "main"], project("ios"));
  assert.equal(result.status, 1, result.output);
  assert.match(result.output, /an iPhone app .*tool\/platforms\/ios\.mjs/);
  assert.doesNotMatch(result.output, /checking the install/);
});

test("the exploration round dispatches by the plan: the device's capture, Expo Router only for React Native with no adapter, Open and the Design System by capability", () => {
  const source = readFileSync(path.join(TOOL, "explore-round.mjs"), "utf8");
  assert.match(source, /runPlan\(/);
  /* The Expo requirements are today's React Native path's alone. */
  assert.match(source, /plan\.kind === "rn-today" && !native\?\.expoRouter/);
  assert.match(source, /plan\.kind === "rn-today" && !settings\.simulator/);
  /* The native capture is the plan's tool: capture-sim today, capture-device with an adapter. */
  assert.match(source, /tool\(plan\.capture\)/);
  assert.doesNotMatch(source, /tool\("capture-sim\.mjs"\)/);
  /* Open proved later, and the Design System check, by the adapter's capabilities. */
  assert.doesNotMatch(source, /native \? \["--live-later"\]/);
  assert.match(source, /plan\.openLater \? \["--live-later"\]/);
  assert.match(source, /if \(plan\.system && !systemLater\(CANVAS_DIR\)/);
  /* The adapter's prepare before the first picture. */
  assert.ok(source.indexOf("prepareApp(") !== -1 && source.indexOf("prepareApp(") < source.indexOf("const capture = native"), "prepare before the capture");
});
