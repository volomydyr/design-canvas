/**
 * The preflight's live pass on a plain web app made for phones, opened the way the capture opens each frame: the canvas's clock
 * (settings `clock`), the phone taken by touch (settings `devices.phone.touch`: a touch screen, a phone's viewport rules, a phone's
 * user agent), and a browser that reads as a person's (`navigator.webdriver` false, so the big-screen notice shows on the
 * desktop as it does for a visitor).
 *
 *   node --test tool/tests/plain-live-pass.test.mjs        (opens a browser for a few seconds)
 *
 * The fixture app is served by this test on 127.0.0.1. Its frames are what snap writes for such an app: the desktop notice, the
 * phone's first screen with today's date from the clock, and a settings row only a phone's browser has, reached by its steps.
 * Every claim holds on the page the capture photographs, so the live pass passes, in seconds.
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { NO_SKILL_DEPS, TOOL } from "./skill-tools.mjs";

const made = [];
const servers = [];
after(() => {
  for (const server of servers) server.close();
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
const write = (root, rel, text) => {
  mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  writeFileSync(path.join(root, rel), text);
};

const PAGE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Pocket</title>
</head>
<body>
<p id="gate" hidden>Pocket is made for phones</p>
<main id="app" hidden>
<h1>Pocket</h1>
<p id="today"></p>
<button id="open-settings" type="button">Settings</button>
<section id="settings" hidden></section>
</main>
<script src="/app.js?v=1"></script>
</body>
</html>
`;
const SCRIPT = `var DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
var MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
/* A screen with a mouse gets a notice instead of the app; test browsers are let through. */
var big = window.matchMedia('(hover: hover) and (pointer: fine)').matches && !navigator.webdriver;
if (big) document.getElementById('gate').hidden = false;
else {
  document.getElementById('app').hidden = false;
  var now = new Date();
  document.getElementById('today').textContent = DAYS[now.getDay()] + ', ' + now.getDate() + ' ' + MONTHS[now.getMonth()];
  document.getElementById('open-settings').addEventListener('click', function () {
    var box = document.getElementById('settings');
    box.hidden = false;
    box.innerHTML = '';
    /* The home-screen shortcut exists only on an iPhone. */
    var rows = (/iPhone/.test(navigator.userAgent) ? ['Add shortcut'] : []).concat(['Backup', 'Currency']);
    rows.forEach(function (name) {
      var row = document.createElement('button');
      row.type = 'button';
      row.textContent = name;
      row.addEventListener('click', function () { box.innerHTML = '<h2>' + name + '</h2><p>' + (name === 'Add shortcut' ? 'Starts with step 1 of the video' : 'Saved on this phone') + '</p>'; });
      box.appendChild(row);
    });
  });
}
`;

const SCREENS = [
  { id: "home", label: "Pocket is made for phones", route: "/", kind: "Pocket", source: ["public/index.html"], expect: ["Pocket is made for phones"], fullPage: true },
  { id: "home--phone", label: "Pocket", route: "/", kind: "Pocket", device: "phone", twin: "home", source: ["public/index.html"], expect: ["Pocket", "Friday, 13 November"], fullPage: true },
  {
    id: "home-apple-pay--phone",
    label: "Pocket, after Add shortcut in Settings",
    route: "/",
    kind: "Pocket",
    device: "phone",
    source: ["public/index.html"],
    steps: [{ click: "Settings", role: "button" }, { click: "css=#settings > button:nth-of-type(1)" }],
    expect: ["Add shortcut", "Starts with step 1 of the video"],
    fullPage: true,
  },
];

/** Serves `dir` on 127.0.0.1 at a free port; resolves to its address. */
const serve = (dir) =>
  new Promise((resolve) => {
    const server = http.createServer((request, response) => {
      const name = new URL(request.url, "http://x").pathname;
      const file = path.join(dir, name === "/" ? "index.html" : name);
      try {
        const body = readFileSync(file);
        response.writeHead(200, { "content-type": file.endsWith(".js") ? "text/javascript" : "text/html" });
        response.end(body);
      } catch {
        response.writeHead(404);
        response.end();
      }
    });
    servers.push(server);
    server.listen(0, "127.0.0.1", () => resolve(`http://127.0.0.1:${server.address().port}`));
  });

/** The plain app with the canvas snap writes for it: settings with the clock and the touch phone, the explorer's frames. */
async function project() {
  const root = mkdtempSync(path.join(tmpdir(), "canvas-plain-live-"));
  made.push(root);
  write(root, "public/index.html", PAGE);
  write(root, "public/app.js", SCRIPT);
  const appUrl = await serve(path.join(root, "public"));
  write(root, "design-canvas/settings.json", JSON.stringify({ clock: "2026-11-13T18:40:00", devices: { phone: { touch: true, only: true } }, appUrl }, null, 2));
  write(root, "design-canvas/project/system-later.txt", "later\n");
  write(
    root,
    "design-canvas/generated/main.json",
    JSON.stringify({ generatedAt: "2026-11-13T18:40:00Z", pages: ["/"], devices: { phone: { w: 402, h: 874 } }, kinds: [{ id: "Pocket", whatBelongs: "Pocket" }], flows: [{ id: "page-home", title: "Pocket", screens: SCREENS, edges: [] }] }, null, 2),
  );
  write(
    root,
    "design-canvas/project/canvases/main.ts",
    `import explored from "../../generated/main.json";\nexport const MainCanvas = { title: "Pocket", viewport: { w: 1440, h: 900 }, devices: explored.devices, kinds: explored.kinds, flows: explored.flows };\n`,
  );
  write(root, "design-canvas/project/flows.ts", 'import { MainCanvas } from "./canvases/main";\n\nexport const CANVASES = {\n  main: MainCanvas,\n};\n');
  return root;
}

/** A tool run in a child process, so this process's server keeps answering it. */
const run = (root, args) =>
  new Promise((resolve) => {
    const started = Date.now();
    let out = "";
    const child = spawn(process.execPath, [path.join(TOOL, "preflight.mjs"), "--canvas", "main", ...args, "--project", root], { cwd: root, env: process.env });
    child.stdout.on("data", (chunk) => (out += chunk));
    child.stderr.on("data", (chunk) => (out += chunk));
    child.on("close", (code) => resolve({ code, out, seconds: (Date.now() - started) / 1000 }));
  });

test("the live pass opens a plain phone app's frames as the capture does: its clock, the phone by touch, a visitor's browser", { skip: NO_SKILL_DEPS, timeout: 240_000 }, async () => {
  const root = await project();
  assert.equal(spawnSync(process.execPath, [path.join(TOOL, "dump-screens.mjs"), "--canvas", "main", "--project", root], { encoding: "utf8" }).status, 0);
  const live = await run(root, ["--live", "--live-all"]);
  assert.match(live.out, /live \.+ ok/, live.out);
  assert.equal(live.code, 0, live.out);
  assert.match(live.out, /PREFLIGHT PASS/, live.out);
  /* Three frames on a static server: seconds, not a claim budget per frame. */
  assert.ok(live.seconds < 30, `the live pass took ${live.seconds.toFixed(1)} s:\n${live.out}`);
});
