/**
 * The option check opens today's screen beside an option's frame on a page of its own. A plain static server under load resets
 * connections (`python3 -m http.server` keeps a listen queue of five), and a today page whose script was dropped is the app's bare
 * HTML: its tab bar still hidden, its main area empty, so the frame's first step ("click Trends") found one hidden control and the
 * frame was left out as a fault of the canvas's tools. Today's page is watched for dropped files as the frame's own page is, and
 * is opened again from a fresh context:
 *
 *   1. a today page whose script is dropped once is opened again, the option check passes and the frame is photographed;
 *   2. a today page whose script is dropped on every open says that, naming the file, never a step that found no control.
 *
 * Runs the real `capture.mjs` on one DOM option frame of a small plain app. Needs the skill's own packages (`NO_SKILL_DEPS`).
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";

import { NO_SKILL_DEPS } from "./skill-tools.mjs";

const TOOL = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const skip = NO_SKILL_DEPS ? { skip: NO_SKILL_DEPS } : { timeout: 240_000 };

const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

/* ------------------------------------------------------------------ the app: a tab bar its script shows, and a look */

const INDEX = `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>Months</title>
<style>body{margin:0;font:16px/1.4 sans-serif} [hidden]{display:none!important} main{padding:16px} .cards p{background:#eef;padding:12px;border-radius:12px}
nav{position:fixed;left:0;right:0;bottom:0;display:flex} nav button{flex:1;padding:14px;font:inherit}</style></head>
<body><main id="main"></main>
<nav id="dock" hidden><button type="button" id="tab-budget">Budget</button><button type="button" id="tab-trends">Trends</button></nav>
<script src="/app.js"></script></body></html>`;

const APP = `var tab = "budget", lookName = "";
function render() {
  var main = document.getElementById("main");
  main.className = tab;
  main.innerHTML = tab === "trends"
    ? (lookName === "cards" ? '<section class="cards"><p>October $1,212</p><p>September $1,040</p></section>' : "<h1>Trends</h1><p>October $1,212</p><p>September $1,040</p>")
    : "<h1>Budget</h1><p>Left this month $1,212</p>";
  document.getElementById("dock").hidden = false;
}
document.getElementById("tab-budget").onclick = function () { tab = "budget"; render(); };
document.getElementById("tab-trends").onclick = function () { tab = "trends"; render(); };
window.__canvasApp = { look: function (name) { lookName = name; document.documentElement.dataset.look = name; render(); } };
render();
`;

const OPTION = `export const option = { label: "Months as cards", note: "Each month on a card of its own" };
export const look = "cards";
export const replace = "inside";
export const states = {
  default: ({ el, app }) => {
    app.look("cards");
    const drawn = document.createDocumentFragment();
    drawn.append(...el.childNodes);
    return drawn;
  },
};
`;

const MAP = {
  canvas: "home",
  kind: "restructure",
  title: "Months",
  note: "How the months read",
  round: 1,
  questions: [
    {
      id: "trends",
      surface: "Trends",
      title: "How Do the Months Read?",
      note: "Every month's total",
      asked: "a different direction for the screen",
      cases: [],
      options: 1,
      device: "phone",
      viewport: { w: 390, h: 844 },
      today: { route: "/", steps: [{ click: "Trends" }] },
      slot: "index.html:6",
      at: "css=#main.trends",
      reuse: [],
      states: [{ id: "default", label: "This Year", source: "app.js:5" }],
    },
  ],
};

const FRAME = {
  id: "trends-1-cards",
  label: "Months as cards: Trends",
  note: "Each month on a card of its own",
  route: "/?explore=home/trends/1-cards&state=default",
  url: "/?explore=home/trends/1-cards&state=default",
  byOption: { id: "1-cards", label: "Months as cards" },
  device: "phone",
  steps: [{ click: "Trends" }],
  source: ["design-canvas/project/explore/home/trends/1-cards.js", "app.js"],
  expectSelector: '[data-explore-state="home/trends/1-cards:default"]:not(:empty)',
  sparse: true,
  viewport: { w: 390, h: 844 },
  view: "flow",
  network: [],
};

/* ------------------------------------------------------------------ the server: drops today's script as a full queue would */

/** How many more times the script of a page opened without an option (today's screen) is dropped. */
const state = { dropToday: 0, dropped: 0, todayServed: 0 };
let server;
let base;
before(async () => {
  if (NO_SKILL_DEPS) return;
  server = http.createServer((req, res) => {
    const at = new URL(req.url, "http://x").pathname;
    res.setHeader("connection", "close");
    if (at === "/app.js") {
      const today = !/explore=/.test(req.headers.referer ?? "");
      if (today && state.dropToday > 0) {
        state.dropToday -= 1;
        state.dropped += 1;
        req.socket.destroy();
        return;
      }
      if (today) state.todayServed += 1;
      res.writeHead(200, { "content-type": "text/javascript" });
      return res.end(APP);
    }
    if (at === "/") {
      res.writeHead(200, { "content-type": "text/html" });
      return res.end(INDEX);
    }
    res.writeHead(404).end();
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://localhost:${server.address().port}`;
});
after(() => server?.close());

function project() {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "option-today-dropped-")));
  made.push(root);
  writeFileSync(path.join(root, "package.json"), "{}\n");
  writeFileSync(path.join(root, "index.html"), INDEX);
  writeFileSync(path.join(root, "app.js"), APP);
  const explore = path.join(root, "design-canvas", "project", "explore", "home", "trends");
  mkdirSync(explore, { recursive: true });
  mkdirSync(path.join(root, "design-canvas", "shots", "home"), { recursive: true });
  writeFileSync(path.join(root, "design-canvas", "settings.json"), JSON.stringify({ stack: "plain", appUrl: base }));
  writeFileSync(path.join(root, "design-canvas", "project", "explore", "home", "map.json"), JSON.stringify(MAP, null, 2));
  writeFileSync(path.join(explore, "1-cards.js"), OPTION);
  const screensFile = path.join(root, "screens.json");
  writeFileSync(screensFile, JSON.stringify({ viewport: { w: 390, h: 844 }, screens: [FRAME], network: [], explorations: [], successors: {} }));
  return { root, screensFile };
}

function capture({ root, screensFile }) {
  let out = "";
  const child = spawn(
    process.execPath,
    [path.join(TOOL, "capture.mjs"), "--canvas", "home", "--screens-file", screensFile, "--url", base, "--no-warm", "--no-login-check", "--no-delta", "--all", "--lanes", "1", "--project", root],
    { cwd: root, env: { ...process.env, CLAUDECODE: "", CANVAS_LANES: "" } },
  );
  child.stdout.on("data", (chunk) => (out += chunk));
  child.stderr.on("data", (chunk) => (out += chunk));
  return new Promise((resolve) => child.on("close", (code) => resolve({ code, out })));
}

const manifest = (root) => JSON.parse(readFileSync(path.join(root, "design-canvas", "shots", "home", "manifest.json"), "utf8"));

test("today's page whose script the server dropped once is opened again, and the option's frame is photographed", skip, async () => {
  Object.assign(state, { dropToday: 1, dropped: 0, todayServed: 0 });
  const one = project();
  const { code, out } = await capture(one);
  /* The server really dropped today's script: otherwise this test proves nothing. */
  assert.equal(state.dropped, 1, `today's script was never dropped, so nothing was proved:\n${out}`);
  assert.ok(state.todayServed >= 1, out);
  assert.doesNotMatch(out, /could not open today's screen/, out);
  assert.match(out, /^ok\s+trends-1-cards/m, out);
  assert.equal(code, 0, out);
  assert.ok(manifest(one.root).shots.some((shot) => shot.screenId === "trends-1-cards"), out);
});

test("today's page whose script is dropped on every open says so by the file, never as a step that found no control", skip, async () => {
  Object.assign(state, { dropToday: 99, dropped: 0, todayServed: 0 });
  const one = project();
  const { code, out } = await capture(one);
  assert.equal(state.dropped, 3, `today's page is opened three times:\n${out}`);
  assert.notEqual(code, 0, out);
  assert.match(out, /FAIL trends-1-cards\s+not photographed, and not because of the option's code: the option check could not open today's screen beside this frame: on each of 3 opens, today's page had its script \/app\.js \(ERR_[A-Z_]+\) fail to load/, out);
  assert.doesNotMatch(out, /no visible control named "Trends"/, out);
});
