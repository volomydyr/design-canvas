/**
 * A frame that pins a state and then presses: the capture opens the pinned address and presses on it (`url` in dump-screens.mjs
 * carries the pin), so Open does the same and the check judges what Open lands on.
 *
 *   node --test tool/tests/pinned-presses.test.mjs
 *
 *   1. The canvas server's replay of such a frame presses its steps on the pinned page (`openData` in tool/server/proxy.mjs);
 *      an `opens` link still presses nothing.
 *   2. Where nothing replays (the canvas served on the app's own address), its Open is the pin alone, short of the picture:
 *      refused like a pressed frame with no pin (`bareOpens`).
 *   3. On a plain web app whose states live in design-canvas/project/states.js: the first run pinned, then "Let’s start" pressed.
 *      Captured, and its Open lands on the page after the press, as the check proves on the served app.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { bareOpens } from "../preflight-rules.mjs";
import { frameFor, openData } from "../server/proxy.mjs";
import { NO_SKILL_DEPS, stopCanvasServer, toolArgs } from "./skill-tools.mjs";

const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
const scratch = (name) => {
  const dir = mkdtempSync(path.join(tmpdir(), name));
  made.push(dir);
  return dir;
};

const PRESS = [{ click: "Let’s start", role: "button" }];

test("Open of a pinned frame with presses replays its presses on the pinned page; an opens link presses nothing", () => {
  const canvases = {
    home: {
      flows: [
        {
          id: "first-run",
          screens: [
            { id: "basics", route: "/", state: "setup-hi", steps: PRESS },
            { id: "hi", route: "/", state: "setup-hi" },
            { id: "linked", route: "/", opens: "/start", steps: PRESS },
          ],
        },
      ],
    },
  };
  const open = (id) => openData({ canvasDir: scratch("pinned-open-"), settings: {}, appUrl: "http://localhost:3000", frame: frameFor(canvases, `home~${id}`) });
  assert.deepEqual(open("basics").steps, PRESS, "the pin, then the press, as the capture took it");
  assert.deepEqual(open("hi").steps, [], "a pin with no presses lands on the pin");
  assert.deepEqual(open("linked").steps, [], "an opens link lands in its state");
});

test("where nothing replays, a pinned frame with presses is refused: its Open would land on the pin, before the presses", () => {
  const screens = [
    { id: "basics", route: "/", state: "setup-hi", steps: PRESS },
    { id: "hi", route: "/", state: "setup-hi" },
    { id: "held", route: "/", state: "setup-hi", network: [{ hold: "Budget" }] },
  ];
  const found = bareOpens(screens, { replays: false });
  assert.equal(found.length, 1, found.join("\n"));
  assert.match(found[0], /^basics: its Open lands on the pinned state "setup-hi" of \/ without its presses/);
  assert.deepEqual(bareOpens(screens, { replays: true }), [], "through the canvas server, Open replays them");
});

/* A plain web app's page: a first run greets with Let's start, which opens the money basics; a returning person sees the budget. */
const PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Pocket</title>
<style>body{margin:0;font:16px/1.4 sans-serif;padding:24px}.band{height:120px;background:linear-gradient(100deg,#ff6b6b,#4dabf7 40%,#51cf66 70%,#ffa94d)}</style></head>
<body><div class="band"></div><main id="main"></main><script src="/app.js"></script></body></html>
`;
const SCRIPT = `var main = document.getElementById("main");
function show(html) { main.innerHTML = html; }
if (localStorage.getItem("pocket.setup") === "hi") {
  show('<h1>Hi, I am Pocket</h1><p>Two minutes to a first budget</p><button type="button" id="go">Let’s start</button>');
  document.getElementById("go").addEventListener("click", function () {
    show('<h1>Money basics</h1><p>Step 1 of 5: everyday spending</p>');
  });
} else {
  show('<h1>Your budget</h1><p>November, 12 days left</p>');
}
`;
/* The states file the capture runs on a plain app, its state written as a method. */
const STATES = `export const STATES = {
  "setup-hi"() {
    localStorage.setItem("pocket.setup", "hi");
  },
};
`;

async function startApp() {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, "http://app");
    if (url.pathname === "/app.js") return res.writeHead(200, { "content-type": "text/javascript" }).end(SCRIPT);
    if (url.pathname === "/" || url.pathname === "/index.html") return res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(PAGE);
    return res.writeHead(404).end("not found");
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { url: `http://127.0.0.1:${server.address().port}`, close: () => server.close() };
}

function run(root, script, args) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, toolArgs(script, root, args), { cwd: root });
    let out = "";
    child.stdout.on("data", (chunk) => (out += chunk));
    child.stderr.on("data", (chunk) => (out += chunk));
    child.on("close", (code) => resolve({ code, out }));
  });
}

const frame = (id, extra) => ({ id, label: id, note: "A frame of Pocket", route: "/", kind: "Pocket", source: ["public/index.html"], oneViewport: true, ...extra });

test("a plain app's first run, pinned and then pressed: captured on the pin, and its Open lands after the press on the served app", { skip: NO_SKILL_DEPS, timeout: 400_000 }, async () => {
  const app = await startApp();
  const root = scratch("pinned-presses-");
  try {
    /* A plain web app as the canvas finds one: no package.json, its pages in public/, built by a small script. */
    writeFileSync(path.join(root, "build.py"), "print('built')\n");
    mkdirSync(path.join(root, "public"), { recursive: true });
    writeFileSync(path.join(root, "public", "index.html"), PAGE);
    writeFileSync(path.join(root, "public", "app.js"), SCRIPT);
    const canvas = path.join(root, "design-canvas");
    mkdirSync(path.join(canvas, "project"), { recursive: true });
    writeFileSync(path.join(canvas, "settings.json"), JSON.stringify({ appUrl: app.url }));
    writeFileSync(path.join(canvas, "project", "states.js"), STATES);
    const frames = [
      frame("budget", { expect: ["Your budget"] }),
      frame("hi", { state: "setup-hi", expect: ["Hi, I am Pocket", "Let’s start"] }),
      frame("basics", { state: "setup-hi", steps: PRESS, expect: ["Money basics", "Step 1 of 5: everyday spending"] }),
    ];
    const declaration = { title: "Pocket", note: "The first run.", viewport: { w: 1280, h: 800 }, frameScale: 0.8, flows: [{ id: "first-run", title: "First run", note: "A new phone.", screens: frames, edges: [] }] };
    writeFileSync(path.join(canvas, "project", "flows.ts"), `export const CANVASES = ${JSON.stringify({ home: declaration }, null, 2)};\n`);

    const captured = await run(root, "capture.mjs", ["--canvas", "home", "--url", app.url, "--no-login-check", "--all", "--no-warm"]);
    const checked = await run(root, "check-canvas.mjs", ["--canvas", "home", "--url", app.url, "--live-all"]);
    const both = `capture:\n${captured.out}\ncheck:\n${checked.out}`;
    assert.equal(captured.code, 0, both);
    const manifest = JSON.parse(readFileSync(path.join(canvas, "shots", "home", "manifest.json"), "utf8"));
    const shot = manifest.shots.find((one) => one.screenId === "basics");
    assert.ok(shot && shot.claims.every((one) => one.met), `basics is photographed after the press, on the pin: ${JSON.stringify(shot?.claims)}`);
    assert.doesNotMatch(checked.out, /basics: its Open destination/, both);
    assert.match(checked.out, /3 of 3 live Open destination\(s\) visited/, both);
    assert.equal(checked.out.trim().split("\n").at(-1), "PASS", both);
  } finally {
    stopCanvasServer(root);
    app.close();
  }
});
