/**
 * The capture and the preflight's live pass agree on a frame, on real pages: the real `capture.mjs` and `preflight.mjs`, run as child
 * processes in a scratch project, against a few pages served by this file. It proves:
 *
 *   - a list that is open only while its field has the focus is photographed open: the live pass reads it open (it never blurs),
 *     and the capture, whose freeze blurs the focus before the shutter, takes the frame once more with the focus left in place
 *   - a field focused on load whose blur takes nothing the frame claims is still blurred before the picture (no focus in it)
 *   - on a dev server (one that answers Next's hot-reload socket), a new frame whose first press fails once (a control the server
 *     is still compiling on the first visit) gets the same one second pass alone that a frame with an unchanged declaration gets,
 *     and a changed declaration still fails at once; on any other server (a production build compiles nothing on a first visit)
 *     the same new frame's failed press is final at once
 *
 * They need Playwright and esbuild, which a project carries and the skill does not: point CANVAS_TEST_PROJECT at a project that has
 * both (only its node_modules is used, read only) and they run; without it they are skipped, by name, never silently.
 *
 *   CANVAS_TEST_PROJECT=/path/to/project node --test tool/tests/capture-parity.test.mjs
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";

import { toolArgs } from "./skill-tools.mjs";

const PROJECT = process.env.CANVAS_TEST_PROJECT;
const needsProject = (name, run) =>
  PROJECT ? test(name, { timeout: 300_000 }, run) : test(name, { skip: "set CANVAS_TEST_PROJECT to a project that has playwright and esbuild to run this test" }, run);

const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

/* ------------------------------------------------------------------ the pages */

/* A banner with a gradient, so the plainest page is a picture above the capture's blank-page floor. */
const shell = (title, body, script = "") =>
  `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title><style>body{margin:0;font:16px/1.4 sans-serif;padding:24px}.banner{height:140px;margin:0 0 16px;background:linear-gradient(100deg,#ff6b6b,#4dabf7 35%,#51cf66 65%,#ffa94d)}</style></head><body><div class="banner"></div><h1>Parity App</h1>${body}<script>${script}</script></body></html>`;

/* `dev`: the server answers Next's hot-reload socket, which is how a dev server is told from a build (`serverMode`). */
const state = { lateOnce: false, dev: false };
const PAGES = {
  /* A search field whose list shows while the field has the focus and closes when it loses it. */
  "/focus-list": () =>
    shell(
      "Focus List",
      `<label>Style <input data-testid="style" autocomplete="off"></label><ul id="list" hidden><li>ER-2207 Spiral dangle</li><li>ER-2210 Spiral hoop</li></ul>`,
      `const input = document.querySelector("[data-testid=style]");
      const list = document.getElementById("list");
      input.addEventListener("focus", () => { list.hidden = false; });
      input.addEventListener("blur", () => { list.hidden = true; });`,
    ),
  /* A field that takes the focus as the page loads and says whether it holds it; its blur takes nothing a frame claims. */
  "/focus-rest": () =>
    shell(
      "Focus Rest",
      `<label>Name <input data-testid="name" autofocus></label><p id="mark">Field at rest</p>`,
      `const input = document.querySelector("[data-testid=name]");
      const mark = document.getElementById("mark");
      input.addEventListener("focus", () => { mark.textContent = "Field focused"; });
      input.addEventListener("blur", () => { mark.textContent = "Field at rest"; });
      input.focus();`,
    ),
  /* The button is missing on the first load after the flag is set, as a control a dev server is still compiling is. */
  "/cold-press": () => {
    const missing = state.lateOnce;
    state.lateOnce = false;
    return shell(
      "Cold Press",
      `<p>Cold press</p>${missing ? "" : `<button onclick="document.getElementById('panel').textContent = 'Panel open'">Open Panel</button>`}<p id="panel"></p>`,
    );
  },
};

let server;
let base;
before(async () => {
  if (!PROJECT) return;
  server = http.createServer((req, res) => {
    const page = PAGES[new URL(req.url, "http://x").pathname];
    if (!page) {
      res.writeHead(404);
      res.end();
      return;
    }
    res.writeHead(200, { "content-type": "text/html" });
    res.end(page());
  });
  server.on("upgrade", (req, socket) => {
    if (state.dev && new URL(req.url, "http://x").pathname === "/_next/webpack-hmr")
      socket.end("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n");
    else socket.destroy();
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server?.close());

/* ------------------------------------------------------------------ a scratch project, and runs of the real tools */

function makeProject() {
  const dir = mkdtempSync(path.join(tmpdir(), "canvas-capture-parity-"));
  made.push(dir);
  symlinkSync(path.join(PROJECT, "node_modules"), path.join(dir, "node_modules"));
  mkdirSync(path.join(dir, "design-canvas", "project"), { recursive: true });
  return { dir, canvas: path.join(dir, "design-canvas") };
}

const screen = (id, route, extra = {}) => ({
  id,
  label: id
    .split("-")
    .map((word) => `${word[0].toUpperCase()}${word.slice(1)}`)
    .join(" "),
  note: "A frame of the parity app",
  route,
  kind: "Parity",
  expect: ["Parity App"],
  oneViewport: true,
  ...extra,
});

function writeFlows(project, screens) {
  const canvas = {
    title: "Parity",
    note: "The parity canvas.",
    viewport: { w: 1280, h: 800 },
    frameScale: 0.8,
    flows: [{ id: "parity", title: "Parity", note: "Frames of the parity app.", screens, edges: [] }],
  };
  writeFileSync(path.join(project.canvas, "project", "flows.ts"), `export const CANVASES = ${JSON.stringify({ parity: canvas }, null, 2)};\n`);
  const result = spawnSync(process.execPath, toolArgs("dump-screens.mjs", project.dir, ["--canvas", "parity"]), { cwd: project.dir, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  assert.equal(result.status, 0, `dump-screens failed: ${result.stderr}`);
  const file = path.join(project.dir, "parity.screens.json");
  writeFileSync(file, result.stdout);
  return file;
}

/* Asynchronous, because the pages are served from this process and it must stay free to answer. */
function runTool(project, script, args) {
  return new Promise((resolve) => {
    let out = "";
    const child = spawn(process.execPath, toolArgs(script, project.dir, args), { cwd: project.dir });
    child.stdout.on("data", (chunk) => (out += chunk));
    child.stderr.on("data", (chunk) => (out += chunk));
    child.on("close", (code) => resolve({ code, out }));
  });
}
const capture = (project, file) =>
  runTool(project, "capture.mjs", ["--canvas", "parity", "--url", base, "--no-login-check", "--screens-file", file, "--no-warm", "--all", "--delta-out", path.join(project.dir, "delta")]);
const livePass = (project, id) => runTool(project, "preflight.mjs", ["--canvas", "parity", "--url", base, "--live", "--only", id, "--no-claims"]);

const manifestOf = (project) => JSON.parse(readFileSync(path.join(project.canvas, "shots", "parity", "manifest.json"), "utf8"));
const shotOf = (project, id) => manifestOf(project).shots.find((one) => one.screenId === id);
const resultLines = (out, id) => out.split("\n").filter((line) => new RegExp(`^(ok  |FAIL|STEP|hold|KEPT) ${id}\\b`).test(line));

/* ------------------------------------------------------------------ the tests */

needsProject("a list open only while its field has the focus passes the live pass and is photographed open", async () => {
  const project = makeProject();
  const frame = screen("focus-list", "/focus-list", {
    steps: [{ click: "css=[data-testid=style]" }],
    expect: ["Parity App", "ER-2207 Spiral dangle", "ER-2210 Spiral hoop"],
  });
  const file = writeFlows(project, [frame]);

  const live = await livePass(project, "focus-list");
  assert.equal(live.code, 0, `the live pass reads the list open after the press\n${live.out}`);
  assert.match(live.out, /ok\s+focus-list/);

  const run = await capture(project, file);
  assert.equal(run.code, 0, `the capture agrees with the live pass\n${run.out}`);
  const shot = shotOf(project, "focus-list");
  assert.ok(shot, `a picture was written\n${run.out}`);
  assert.ok(
    shot.claims.every((one) => one.met),
    `the picture shows the open list: ${JSON.stringify(shot.claims)}\n${run.out}`,
  );
  /* The first try blurred the field and lost the list; the retry kept the focus where the press put it, and says so. */
  assert.match(run.out, /hold focus-list\s+.*"ER-2207 Spiral dangle".*the focus.*second pass queued/);
  assert.match(run.out, /needed a second pass alone: focus-list/);
});

needsProject("a field focused on load is still blurred before the picture when its blur takes nothing the frame claims", async () => {
  const project = makeProject();
  /* The page really holds the focus when the capture's freeze comes: the live pass, which never blurs, reads it focused. */
  writeFlows(project, [screen("focus-rest", "/focus-rest", { expect: ["Parity App", "Field focused"] })]);
  const live = await livePass(project, "focus-rest");
  assert.equal(live.code, 0, `the field holds the focus after the load\n${live.out}`);

  const frame = screen("focus-rest", "/focus-rest", { expect: ["Parity App", "Field at rest"], expectMissing: "Field focused" });
  const file = writeFlows(project, [frame]);
  const run = await capture(project, file);
  assert.equal(run.code, 0, run.out);
  assert.match(resultLines(run.out, "focus-rest")[0] ?? "", /^ok/, run.out);
  assert.doesNotMatch(run.out, /hold focus-rest/, "nothing claimed was lost to the blur, so there is no second try");
  assert.ok(shotOf(project, "focus-rest").claims.every((one) => one.met), "the picture is of the field at rest");
});

needsProject("on a dev server a new frame whose first press fails once gets one second pass alone; elsewhere, and for a changed declaration, it fails at once", async () => {
  const project = makeProject();
  const frame = screen("cold-press", "/cold-press", { expect: ["Panel open"], steps: [{ waitText: "Cold press" }, { click: "Open Panel" }] });
  const file = writeFlows(project, [frame]);
  try {
    /* Not a dev server: nothing compiles on a first visit, so the failed press is final and not waited out twice. */
    state.dev = false;
    state.lateOnce = true;
    const built = await capture(project, file);
    assert.equal(built.code, 1, built.out);
    assert.match(built.out, /STEP cold-press\s+step 2 \(click "Open Panel"\)/);
    assert.doesNotMatch(built.out, /hold cold-press/);

    /* A dev server, and still no picture: the first load misses the button, the second pass alone finds it. */
    state.dev = true;
    state.lateOnce = true;
    const first = await capture(project, file);
    assert.equal(first.code, 0, first.out);
    assert.match(first.out, /hold cold-press\s+step 2 \(click "Open Panel"\).*a new frame on a dev server.*second pass queued/);
    assert.match(first.out, /needed a second pass alone: cold-press/);
    assert.ok(shotOf(project, "cold-press").claims.every((one) => one.met), first.out);

    /* A declaration that changed since its picture is not retried, on a dev server too: a wrong step stays final at once. */
    const changed = writeFlows(project, [{ ...frame, steps: [{ waitText: "Cold press" }, { click: "Open the Panel" }] }]);
    const stale = await capture(project, changed);
    assert.equal(stale.code, 1, stale.out);
    assert.match(stale.out, /STEP cold-press/);
    assert.doesNotMatch(stale.out, /hold cold-press/);
  } finally {
    state.dev = false;
    state.lateOnce = false;
  }
});
