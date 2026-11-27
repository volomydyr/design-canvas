/**
 * The follow-ups of wave 3's combine that no wiring task owned: the capture's stamp of what a frame is opened with (the settings
 * included, as the recapture reads it), a frame that plants no storage, the page file that owns a control drawn outside every part,
 * the stack's hot-reload sockets closed by the capture, an option's page switched in place in the query form too, Angular's
 * `_Class` import, a person's Open on every phone driver (the frame's data rules, saves let through) and the Flutter specimen handed
 * to `renderPart`.
 *
 *   node --test tool/tests/wave3-combine.test.mjs
 *
 * The capture runs need a project with Playwright and esbuild (as runtime.test.mjs):
 *
 *   CANVAS_TEST_PROJECT=/path/to/project node --test tool/tests/wave3-combine.test.mjs
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import http, { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { drawnPartNames, drawnParts } from "../drawn-parts.mjs";
import { frameStorage, storageFiles } from "../runtime-bundle.mjs";
import { adapterFor } from "../platforms/index.mjs";
import { createXcuitestDriver, openCommand } from "../drivers/xcuitest.mjs";
import { createUiautomatorDriver } from "../drivers/uiautomator.mjs";
import { createComposeDriver } from "../drivers/compose.mjs";
import { createFlutterDriver, EXTENSIONS } from "../drivers/flutter.mjs";
import { fakeClock } from "../drivers/fake.mjs";
import { NO_SKILL_DEPS, toolArgs } from "./skill-tools.mjs";
import { fileURLToPath } from "node:url";
import { declarationFor, loadDeclarations } from "../declarations.mjs";
import { project as servedShape } from "../dump-screens.mjs";
import { readSettingsSafe } from "../project-settings.mjs";
import { declStamp } from "../recapture.mjs";
import { deviceStamp } from "../capture-device.mjs";
import { deviceRetakes } from "../snap.mjs";
import { captureSystemOnDevice } from "../system-capture-device.mjs";

const TOOL = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

const PROJECT = process.env.CANVAS_TEST_PROJECT;
const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
function scratch(name) {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), `canvas-wave3-combine-${name}-`)));
  made.push(dir);
  return dir;
}
function project(name, files = {}) {
  const root = scratch(name);
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    writeFileSync(path.join(root, rel), typeof text === "string" ? text : JSON.stringify(text));
  }
  return root;
}

/* ------------------------------------------------------------------ a screen that plants nothing (item 3) */

test("a screen with storage null plants nothing, the project's storage included; a screen with none gets the project's", () => {
  const root = project("storage", { "design-canvas/project/seeds/budget.txt": "1168" });
  const settings = { storage: { local: { theme: "dark", "budget.v1": { file: "design-canvas/project/seeds/budget.txt" } }, session: { tab: "history" } } };
  assert.equal(frameStorage({ id: "first-run", storage: null }, settings, root), null, "the app's first run: nothing planted");
  assert.deepEqual(storageFiles({ id: "first-run", storage: null }, settings, root), [], "and no seed file is part of its picture");
  assert.deepEqual(frameStorage({ id: "seeded" }, settings, root), { local: { theme: "dark", "budget.v1": "1168" }, session: { tab: "history" } });
  assert.deepEqual(storageFiles({ id: "seeded" }, settings, root), ["design-canvas/project/seeds/budget.txt"]);
  assert.deepEqual(frameStorage({ id: "own", storage: { local: { theme: "light" } } }, settings, root).local, { theme: "light", "budget.v1": "1168" });
});

/* ------------------------------------------------------------------ the page file owns a control outside every part (item 4) */

test("the DOM reader owns a raw control drawn outside every part to the page file the capture passes", { skip: NO_SKILL_DEPS }, async () => {
  const { chromium } = await import("playwright");
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
    await page.setContent(
      '<style>.card { background: #eee; padding: 8px; } button { font: 14px sans-serif; }</style>' +
        '<div class="card" style="position:absolute; left:10px; top:10px; width:300px; height:80px"><button style="width:90px; height:32px">Inside</button></div>' +
        '<button style="position:absolute; left:10px; top:200px; width:90px; height:32px">Loose</button>',
    );
    const names = drawnPartNames({ components: { "public/card.css": { exports: [".card"] } } }, { sets: [{ id: "card", name: "Card", source: "public/card.css", blocks: [] }] });
    const at = { origin: { x: 0, y: 0 }, picture: { w: 800, h: 600 }, stack: { kind: "plain", ownerReader: "dom" } };
    const today = await drawnParts(page, names, at);
    assert.deepEqual((today.copies.button ?? []).map((one) => one.by), [".card"], "without a page file, a control outside every part has no owner, as today");
    const owned = await drawnParts(page, names, { ...at, pageFile: "public/index.html" });
    assert.deepEqual((owned.copies.button ?? []).map((one) => one.by), [".card", "public/index.html"], JSON.stringify(owned.copies));
    assert.ok(owned.copies.button[1].y >= 200, "the loose button is the one the page owns");
  } finally {
    await browser.close();
  }
});

/* ------------------------------------------------------------------ Angular's _Class (item 7) */

test("Angular's specimen imports a part written `_Button` by its class name", async () => {
  const root = project("angular", {
    "package.json": { dependencies: { "@angular/core": "19.0.0" } },
    "src/app/button.component.ts": '@Component({ selector: "app-button", template: "<button><ng-content /></button>" })\nexport class _Button {\n  @Input() tone = "solid";\n}\n',
    "src/app/badge.component.ts": '@Component({ selector: "app-badge", template: "<span></span>" })\nexport class Badge {}\n',
  });
  const adapter = await adapterFor(root, { settings: null });
  const set = (id, source, part) => ({
    id,
    name: part,
    group: "Parts",
    source,
    part,
    exported: "named",
    job: "button",
    columns: ["default"],
    variants: [{ id: "solid", label: "Solid", screens: ["a"], props: { tone: "solid" }, children: ["Save"], replay: true }],
  });
  const written = await adapter.specimenSource([set("button", "src/app/button.component.ts", "Button"), set("badge", "src/app/badge.component.ts", "Badge")], {
    root,
    canvasDir: path.join(root, "design-canvas"),
    settings: {},
    adapter,
    plan: { sets: [] },
  });
  assert.match(written.text, /^import \{ _Button as Part0 \} from "\.\.\/\.\.\/src\/app\/button\.component";$/m, written.text);
  assert.match(written.text, /^import \{ Badge as Part1 \} from "\.\.\/\.\.\/src\/app\/badge\.component";$/m, "a class with no underscore keeps its name");
});

/* ------------------------------------------------------------------ a person's Open on every phone driver (item 8) */

const FRAME_RULES = [{ match: "/api/orders", answer: { items: [] } }, { writes: "block" }];
const PERSON_RULES = [{ match: "/api/orders", answer: { items: [] } }, { writes: "allow" }];

test("xcuitest: a person's Open keeps the frame's data rules and lets saves through; a tool's Open keeps its rules", async () => {
  assert.deepEqual(JSON.parse(openCommand({ address: "/orders", network: FRAME_RULES, person: true }).env.DESIGN_CANVAS_NETWORK), PERSON_RULES);
  assert.deepEqual(JSON.parse(openCommand({ address: "/orders", person: true }).env.DESIGN_CANVAS_NETWORK), [{ writes: "allow" }]);
  assert.deepEqual(JSON.parse(openCommand({ address: "/orders", network: FRAME_RULES }).env.DESIGN_CANVAS_NETWORK), FRAME_RULES);
  const heard = [];
  const server = createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => (body += chunk));
    request.on("end", () => {
      heard.push(JSON.parse(body || "{}"));
      response.writeHead(200, { "content-type": "application/json", connection: "close" });
      response.end(JSON.stringify({ ok: true }));
    });
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  try {
    const device = { platform: "ios", target: async () => ({ ok: true, id: "SIM" }) };
    const driver = createXcuitestDriver({ device, settings: { simulator: { app: "com.acme.shop" } }, runnerPort: server.address().port });
    assert.deepEqual(await driver.open({ address: "/orders", network: FRAME_RULES, person: true }), { ok: true });
    assert.deepEqual(await driver.open({ address: "/orders", network: FRAME_RULES }), { ok: true });
    assert.deepEqual(
      heard.map((one) => JSON.parse(one.env.DESIGN_CANVAS_NETWORK)),
      [PERSON_RULES, FRAME_RULES],
    );
  } finally {
    await new Promise((done) => server.close(done));
  }
});

/** An Android device layer that records each launch's extras. */
function androidDevice({ where = null } = {}) {
  const launches = [];
  return {
    launches,
    platform: "android",
    target: async () => ({ ok: true, id: "emulator-5554" }),
    scale: async () => ({ ok: true, scale: 2.625, pixels: { w: 1080, h: 2400 } }),
    launch: async (app, options) => {
      launches.push(options.extras);
      return { ok: true };
    },
    terminate: async () => ({ ok: true }),
    openLink: async () => ({ ok: true }),
    on: async () => ({ ok: true, stdout: "" }),
    adb: async (args) => {
      if (args.includes("content") && args.includes("where")) {
        const answer = Buffer.from(JSON.stringify(where?.() ?? {}), "utf8").toString("base64url");
        return { ok: true, stdout: `Result: Bundle[{answer=${answer}}]\n`, stderr: "" };
      }
      return { ok: true, stdout: "", stderr: "" };
    },
  };
}

test("uiautomator: a person's Open keeps the frame's data rules and lets saves through; a tool's Open keeps its rules", async () => {
  const device = androidDevice();
  const driver = createUiautomatorDriver({ device, settings: { emulator: { app: "com.example.trips" } }, clock: fakeClock() });
  assert.deepEqual(await driver.open({ address: "/trips", network: FRAME_RULES, person: true }), { ok: true });
  assert.deepEqual(await driver.open({ address: "/trips", network: FRAME_RULES }), { ok: true });
  assert.deepEqual(
    device.launches.map((extras) => JSON.parse(extras["designcanvas.network"])),
    [PERSON_RULES, FRAME_RULES],
  );
});

test("compose: a person's Open keeps the frame's data rules and lets saves through; a tool's Open keeps its rules", async () => {
  const device = androidDevice({ where: () => ({ applied: true, address: "/trips" }) });
  const driver = await createComposeDriver({ device, settings: { emulator: { app: "com.example.trips" } } });
  assert.deepEqual(await driver.open({ address: "/trips", network: FRAME_RULES, person: true }), { ok: true });
  assert.deepEqual(await driver.open({ address: "/trips", network: FRAME_RULES }), { ok: true });
  assert.deepEqual(
    device.launches.map((extras) => JSON.parse(extras["designcanvas.network"])),
    [PERSON_RULES, FRAME_RULES],
  );
});

/** A VM service answering on a fake WebSocket: the canvas's isolate, and `answer(method, params)` for each extension. */
function fakeVmSocket(answer = () => ({ ok: true })) {
  const calls = [];
  class Socket {
    constructor() {
      this.listeners = {};
      setTimeout(() => this.emit("open", {}), 0);
    }
    addEventListener(type, listener) {
      (this.listeners[type] ??= []).push(listener);
    }
    emit(type, event) {
      for (const listener of this.listeners[type] ?? []) listener(event);
    }
    send(text) {
      const message = JSON.parse(text);
      calls.push(message);
      const result =
        message.method === "getVM"
          ? { isolates: [{ id: "isolates/1" }] }
          : message.method === "getIsolate"
            ? { type: "Isolate", extensionRPCs: Object.values(EXTENSIONS) }
            : { type: "_extensionType", method: message.method, ...answer(message.method, message.params) };
      setTimeout(() => this.emit("message", { data: JSON.stringify({ jsonrpc: "2.0", id: message.id, result }) }), 0);
    }
    close() {
      this.emit("close", {});
    }
  }
  return { Socket, calls: (method) => calls.filter((one) => one.method === method) };
}

test("flutter: a person's Open keeps the frame's data rules and lets saves through; a tool's Open keeps its rules", async () => {
  const vm = fakeVmSocket();
  const driver = createFlutterDriver({ root: scratch("flutter-open"), vmService: "ws://127.0.0.1:1/ws", WebSocket: vm.Socket, clock: fakeClock() });
  assert.equal((await driver.open({ address: "/trips", network: FRAME_RULES, person: true })).ok, true);
  assert.equal((await driver.open({ address: "/trips", network: FRAME_RULES })).ok, true);
  assert.deepEqual(
    vm.calls(EXTENSIONS.open).map((one) => JSON.parse(one.params.network)),
    [PERSON_RULES, FRAME_RULES],
  );
  await driver.close();
});

/* ------------------------------------------------------------------ the Flutter specimen handed to renderPart (item 9) */

test("flutter: renderPart is handed the specimen { set: { name, variants: { id: props } } }, made from the Design System's sets", async () => {
  const sets = [
    {
      id: "app-button",
      name: "App button",
      part: "AppButton",
      source: "lib/app_button.dart",
      variants: [
        { id: "primary", props: { variant: "primary", label: "Save" }, replay: true },
        { id: "cut", props: {}, replay: false },
      ],
    },
  ];
  const { specimenOf } = await import("../drivers/flutter.mjs");
  assert.equal(typeof specimenOf, "function", "the driver says how a Design System's sets become its specimen");
  const specimen = specimenOf(sets);
  assert.deepEqual(specimen, { "app-button": { name: "AppButton", variants: { primary: { variant: "primary", label: "Save" } } } });
  const png = Buffer.from("not really a png");
  const vm = fakeVmSocket((method) => (method === EXTENSIONS.part ? { png: png.toString("base64"), scale: 3 } : { ok: true }));
  const driver = createFlutterDriver({ root: scratch("flutter-part"), vmService: "ws://127.0.0.1:1/ws", WebSocket: vm.Socket, clock: fakeClock() });
  const got = await driver.renderPart({ set: "app-button", cell: "variants/primary/disabled", state: "disabled", specimen });
  assert.deepEqual(got, { png, scale: 3 });
  const [call] = vm.calls(EXTENSIONS.part);
  assert.equal(call.params.name, "AppButton");
  assert.deepEqual(JSON.parse(call.params.props), { variant: "primary", label: "Save" });
  await driver.close();
});

/* ------------------------------------------------------------------ the capture (items 2, 3, 5, 6) */

const needsProject = (name, run) =>
  PROJECT ? test(name, { timeout: 600_000 }, run) : test(name, { skip: "set CANVAS_TEST_PROJECT to a project that has playwright and esbuild to run this test" }, run);

/**
 * A plain app: the date, its storage, its hot-reload socket (`/canvas-hmr`, which no server answers: an error unless something
 * closes it first) and how often its address was switched in place.
 */
const PLAIN = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Plain</title>
<style>body{margin:0;font:16px sans-serif;background:#fff} .hero{padding:12px;background:#eef} #out div{padding:2px 12px}</style></head>
<body><main id="main"><section class="hero">Today's hero</section></main><div id="out"></div><div id="hmr"></div><div id="switches">switches: 0</div>
<script>
  const pad = (n) => String(n).padStart(2, "0");
  const d = new Date();
  const lines = ["Today is " + d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate())];
  const budget = localStorage.getItem("budget.v1");
  lines.push(budget ? "Budget: " + budget : "Getting started");
  document.getElementById("out").innerHTML = lines.map((line) => "<div>" + line + "</div>").join("");
  let switches = 0;
  const push = history.pushState;
  history.pushState = function (...args) {
    switches += 1;
    document.getElementById("switches").textContent = "switches: " + switches;
    return push.apply(this, args);
  };
  const hmr = document.getElementById("hmr");
  const socket = new WebSocket("ws://" + location.host + "/canvas-hmr");
  socket.onerror = () => (hmr.textContent += " hmr: error");
  socket.onclose = () => (hmr.textContent += " hmr: closed");
</script></body></html>`;

async function serve(html) {
  const server = http.createServer((request, response) => {
    const known = new URL(request.url, "http://x").pathname === "/";
    response.writeHead(known ? 200 : 404, { "content-type": "text/html; charset=utf-8" });
    response.end(known ? html : "not found");
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { base: `http://127.0.0.1:${server.address().port}`, close: () => server.close() };
}

/** A plain project with two canvases: `w2` (a desktop and a phone frame) and `w5` (the socket, the first run, an option's two states). */
function plainProject(base) {
  const dir = scratch("capture");
  symlinkSync(path.join(PROJECT, "node_modules"), path.join(dir, "node_modules"));
  const canvas = path.join(dir, "design-canvas");
  const own = path.join(canvas, "project");
  mkdirSync(path.join(own, "explore", "w5", "hero"), { recursive: true });
  writeFileSync(path.join(dir, "index.html"), PLAIN);
  writeFileSync(
    path.join(own, "explore", "w5", "hero", "1-paste-first.js"),
    'export const option = { label: "Paste first" };\nexport const states = { default: () => `<section class="hero">Paste first</section>`, busy: () => `<section class="hero">Pasting</section>` };\nexport const replace = "element";\n',
  );
  writeFileSync(path.join(own, "explore", "w5", "map.json"), JSON.stringify({ questions: [{ id: "hero", slot: "index.html:4", at: "css=.hero", today: { route: "/" }, states: [{ id: "default" }, { id: "busy" }], reuse: [] }] }));
  const screen = (id, extra = {}) => ({ id, label: id, note: `The ${id} frame.`, route: "/", ...extra });
  const canvasOf = (id, screens) => ({
    title: id,
    note: "Frames of the plain fixture.",
    viewport: { w: 800, h: 600 },
    devices: { phone: { w: 402, h: 874 } },
    flows: [{ id, title: id, note: "Frames of the plain fixture.", screens, edges: [] }],
  });
  const canvases = {
    w2: canvasOf("w2", [screen("home", { expect: ["Today is 2026-10-31", "Budget: 1168"] }), screen("phone", { device: "phone", expect: ["Today is 2026-10-31"] })]),
    w5: canvasOf("w5", [
      screen("socket", { expect: ["hmr: closed"], expectMissing: ["hmr: error"] }),
      screen("first-run", { storage: null, expect: ["Getting started"], expectMissing: ["Budget:"] }),
      screen("option-default", { route: "/?explore=w5/hero/1-paste-first&state=default", expect: ["Paste first", "switches: 0"] }),
      screen("option-busy", { route: "/?explore=w5/hero/1-paste-first&state=busy", expect: ["Pasting", "switches: 1"] }),
    ]),
  };
  writeFileSync(path.join(own, "flows.ts"), `export const CANVASES = ${JSON.stringify(canvases, null, 2)};\n`);
  writeFileSync(
    path.join(canvas, "settings.json"),
    JSON.stringify({
      appUrl: base,
      stack: { kind: "plain", hmrSockets: ["/canvas-hmr$"] },
      clock: "2026-10-31T09:41:00",
      storage: { local: { "budget.v1": "1168" } },
      devices: { phone: { touch: true } },
    }),
  );
  return { dir, canvas };
}

function runTool(name, dir, args) {
  return new Promise((resolve) => {
    let out = "";
    const child = spawn(process.execPath, toolArgs(name, dir, args), { cwd: dir });
    child.stdout.on("data", (chunk) => (out += chunk));
    child.stderr.on("data", (chunk) => (out += chunk));
    child.on("close", (code) => resolve({ code, out }));
  });
}
const CAPTURE_FLAGS = ["--no-login-check", "--no-delta", "--no-warm"];
const manifestOf = (canvas, slug) => JSON.parse(readFileSync(path.join(canvas, "shots", slug, "manifest.json"), "utf8"));
const unmet = (shot) => (shot?.claims ?? []).filter((one) => !one.met);

needsProject("two captures of an unchanged canvas whose settings hold a clock, storage and touch mark nothing changed, and the recapture agrees", async () => {
  const app = await serve(PLAIN);
  try {
    const { dir, canvas } = plainProject(app.base);
    const first = await runTool("capture.mjs", dir, ["--canvas", "w2", ...CAPTURE_FLAGS]);
    const shots = manifestOf(canvas, "w2").shots;
    assert.deepEqual(shots.map((one) => one.screenId).sort(), ["home", "phone"], first.out);
    for (const shot of shots) assert.deepEqual(unmet(shot), [], `${shot.screenId} proves its claims\n${first.out}`);
    const plan = spawnSync(process.execPath, toolArgs("recapture.mjs", dir, ["--plan"]), { cwd: dir, encoding: "utf8" });
    assert.match(`${plan.stdout}${plan.stderr}`, /^w2: up to date$/m, `the recapture reads the stamps the capture wrote\n${plan.stdout}${plan.stderr}`);
    const second = await runTool("capture.mjs", dir, ["--canvas", "w2", ...CAPTURE_FLAGS]);
    assert.equal(second.code, 0, second.out);
    assert.match(second.out, /Nothing has changed\. The canvas is up to date\./, second.out);
  } finally {
    app.close();
  }
});

needsProject("the capture closes the stack's hot-reload sockets, plants nothing on a first-run frame, and switches an option's query-form states in place", async () => {
  const app = await serve(PLAIN);
  try {
    const { dir, canvas } = plainProject(app.base);
    const run = await runTool("capture.mjs", dir, ["--canvas", "w5", ...CAPTURE_FLAGS]);
    const shotOf = (id) => manifestOf(canvas, "w5").shots.find((one) => one.screenId === id);
    for (const id of ["socket", "first-run", "option-default", "option-busy"]) assert.ok(shotOf(id), `${id} was photographed\n${run.out}`);
    assert.deepEqual(unmet(shotOf("socket")), [], `the stack's socket is closed by the capture, never left to fail\n${run.out}`);
    assert.deepEqual(unmet(shotOf("first-run")), [], `storage null: the project's storage is not planted\n${run.out}`);
    assert.deepEqual(unmet(shotOf("option-default")), [], run.out);
    assert.deepEqual(unmet(shotOf("option-busy")), [], `the second state is the first state's page, its address switched in place\n${run.out}`);
  } finally {
    app.close();
  }
});

/* ------------------------------------------------------------------ one person-Open rule (follow-up 1) */

test("one openRules in drivers/contract.mjs, imported by every phone driver, none keeping a copy", async () => {
  const contract = await import("../drivers/contract.mjs");
  assert.equal(typeof contract.openRules, "function", "the contract holds the rule");
  assert.deepEqual(contract.openRules(FRAME_RULES, true), PERSON_RULES);
  assert.deepEqual(contract.openRules(undefined, true), [{ writes: "allow" }]);
  assert.equal(contract.openRules(FRAME_RULES, false), FRAME_RULES, "a tool's Open keeps its rules as given");
  for (const name of ["xcuitest", "uiautomator", "compose", "flutter", "rn-probe"]) {
    const text = readFileSync(path.join(TOOL, "drivers", `${name}.mjs`), "utf8");
    assert.match(text, /import \{[^}]*\bopenRules\b[^}]*\} from "\.\/contract\.mjs"/, `${name} imports the contract's rule`);
    assert.doesNotMatch(text, /rule\?\.writes === undefined/, `${name} keeps no copy of the rule`);
  }
});

/* ------------------------------------------------------------------ the Flutter specimen from a real run (follow-up 2) */

test("the Design System on a device hands renderPart each set's specimen: its widget and the props of each variant it replays", async () => {
  const root = project("system-specimen", { "lib/app_button.dart": "class AppButton {}\n" });
  const canvasDir = path.join(root, "design-canvas");
  const plan = {
    specimen: "native",
    sets: [
      {
        id: "app-button",
        name: "App button",
        group: "Buttons",
        source: "lib/app_button.dart",
        part: "AppButton",
        columns: ["default"],
        variants: [
          { id: "primary", label: "Primary", screens: ["main/home"], replay: true, props: { variant: "primary", label: "Save" }, size: null, from: null },
          { id: "cut", label: "Cut", screens: ["main/home"], replay: false, props: {}, size: null, from: { canvas: "main", file: "home.png", box: { x: 0, y: 0, w: 1, h: 1 } } },
        ],
      },
    ],
  };
  mkdirSync(path.join(canvasDir, "generated"), { recursive: true });
  writeFileSync(path.join(canvasDir, "generated", "system-plan.json"), JSON.stringify(plan));
  const asked = [];
  const driver = {
    name: "flutter",
    prepare: async () => ({ rebuilt: false }),
    open: async () => ({ ok: true }),
    tree: async () => ({ nodes: [] }),
    act: async () => ({ ok: true }),
    idle: async () => ({ ok: true }),
    close: async () => {},
    renderPart: async (args) => {
      asked.push(args);
      return null;
    },
  };
  const lines = [];
  await captureSystemOnDevice({ root, canvasDir, settings: {}, adapter: { platform: "flutter", file: "flutter.mjs" }, driver, device: { scale: async () => ({ ok: true, scale: 3 }) }, argv: [], review: false, log: (line) => lines.push(line), err: (line) => lines.push(line) });
  assert.ok(asked.length > 0, lines.join("\n"));
  for (const args of asked)
    assert.deepEqual(args.specimen, { "app-button": { name: "AppButton", variants: { primary: { variant: "primary", label: "Save" } } } }, JSON.stringify(args));
});

/* ------------------------------------------------------------------ every stamp reader passes the settings (follow-up 3) */

test("with clock and storage in the settings, the capture's stamp, capture-device's, the hook's record, snap, round and the recapture agree an unchanged frame is not stale", async () => {
  const screen = (id) => ({ id, label: id, note: `The ${id} frame.`, route: `/${id}` });
  const canvases = { w3: { title: "w3", note: "Frames.", viewport: { w: 800, h: 600 }, flows: [{ id: "w3", title: "w3", note: "Frames.", screens: [screen("a"), screen("b")], edges: [] }] } };
  const root = project("stamps", {
    "package.json": "{}\n",
    "design-canvas/settings.json": { appUrl: "http://127.0.0.1:9", clock: "2026-10-31T09:41:00", storage: { local: { "budget.v1": "1168" } } },
    "design-canvas/project/flows.ts": `export const CANVASES = ${JSON.stringify(canvases, null, 2)};\n`,
  });
  const canvasDir = path.join(root, "design-canvas");
  const { settings } = readSettingsSafe(canvasDir);
  const loaded = await loadDeclarations(canvasDir);
  const served = servedShape(declarationFor(loaded, "w3").declaration);
  /* What capture.mjs writes on each shot (`stampOf`: declStamp with the settings, proved by the capture runs above). */
  const captured = Object.fromEntries(served.screens.map((frame) => [frame.id, declStamp(frame, served, settings)]));
  assert.notEqual(captured.a, declStamp(served.screens[0], served), "the settings reach the stamp");
  /* Every reader's verdict gathered, so one run names each that disagrees. */
  const disagree = [];
  for (const frame of served.screens)
    if (deviceStamp(frame, { root, declaration: served, settings }).decl !== captured[frame.id]) disagree.push(`capture-device stamps ${frame.id} otherwise`);
  mkdirSync(path.join(canvasDir, "shots", "w3"), { recursive: true });
  writeFileSync(
    path.join(canvasDir, "shots", "w3", "manifest.json"),
    JSON.stringify({ shots: served.screens.map((frame) => ({ screenId: frame.id, file: `${frame.id}.webp`, w: 800, h: 600, stamp: { decl: captured[frame.id], sources: {}, slotless: {} } })) }),
  );
  const record = JSON.parse(readFileSync(path.join(canvasDir, "rounds", "option-files.json"), "utf8"));
  for (const one of record.canvases.w3.frames) if (one.decl !== captured[one.id]) disagree.push(`the hook's record stamps ${one.id} otherwise`);
  const retakes = await deviceRetakes({ root, canvasDir, slug: "w3" });
  if (retakes.length > 0) disagree.push(`snap retakes ${retakes.join(", ")}`);
  const plan = spawnSync(process.execPath, toolArgs("recapture.mjs", root, ["--plan"]), { cwd: root, encoding: "utf8" });
  if (!/^w3: up to date$/m.test(`${plan.stdout}${plan.stderr}`)) disagree.push(`the recapture says: ${plan.stdout.trim()}`);
  const round = spawnSync(process.execPath, toolArgs("round.mjs", root, ["--canvas", "w3", "--only", "a"]), { cwd: root, encoding: "utf8", timeout: 120_000 });
  const said = `${round.stdout}${round.stderr}`;
  assert.match(said, /^round: .*127\.0\.0\.1:9/m, `the round read the declaration and stopped at the app's address\n${said}`);
  const hint = said.split("\n").find((line) => /changed since their picture/.test(line));
  if (hint) disagree.push(`round's hint: ${hint.trim()}`);
  assert.deepEqual(disagree, []);
});

/* ------------------------------------------------------------------ the plan a native Design System is shot from (follow-up 2) */

test("a native Design System plan names each set's part and each variant's props; every web plan, Next's included, is byte for byte as before", async () => {
  const { systemPlan } = await import("../system-generate.mjs");
  const { specimenOf } = await import("../drivers/contract.mjs");
  const sets = [
    {
      id: "app-button",
      name: "App button",
      group: "Buttons",
      source: "lib/app_button.dart",
      part: "AppButton",
      exported: "named",
      columns: ["default", "disabled"],
      note: "Hover is left out on a phone",
      variants: [
        { id: "primary", label: "Primary", screens: ["main/home"], replay: true, props: { variant: "primary", label: "Save" }, children: ["Save"], size: { w: 120, h: 44 }, from: null },
        { id: "cut", label: "Cut", screens: ["main/home"], replay: false, props: { tone: "quiet" }, children: [], size: null, from: { canvas: "main", file: "home.png", box: { x: 0, y: 0, w: 10, h: 10 } } },
      ],
    },
  ];
  const native = systemPlan(sets, { specimen: "native" });
  assert.equal(native.sets[0].part, "AppButton");
  assert.deepEqual(native.sets[0].variants.map((one) => one.props), [{ variant: "primary", label: "Save" }, { tone: "quiet" }]);
  assert.deepEqual(specimenOf(native.sets), { "app-button": { name: "AppButton", variants: { primary: { variant: "primary", label: "Save" } } } }, "a real run's plan gives the driver names and props");
  /* The plan as it was written before: what every web stack still gets. */
  const before = (specimen, registry) => ({
    sets: sets.map((set) => ({
      id: set.id,
      name: set.name,
      group: set.group,
      source: set.source,
      columns: set.columns,
      variants: set.variants.map((one) => ({ id: one.id, label: one.label, screens: one.screens, replay: Boolean(one.replay), size: one.size, from: one.from })),
      ...(set.note ? { note: set.note } : {}),
    })),
    ...(specimen && specimen !== "next-route" ? { specimen } : {}),
    ...(registry ? { registry } : {}),
  });
  for (const specimen of [null, "next-route", "page-slot", "cuts"])
    assert.equal(`${JSON.stringify(systemPlan(sets, { specimen, registry: specimen === "page-slot" ? "generated/system.ts" : null }), null, 2)}\n`, `${JSON.stringify(before(specimen, specimen === "page-slot" ? "generated/system.ts" : null), null, 2)}\n`, `${specimen}: the same bytes`);
});
