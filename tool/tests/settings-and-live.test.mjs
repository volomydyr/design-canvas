/**
 * Tests for two promises that keep a mechanic off the reviewer's mind:
 *
 *   1. Every tool reads `design-canvas/settings.json`, so none defaults to `localhost:3000` when run on its own (that port is
 *      often another project's dev server), and a tool that edits the review finds it from any directory.
 *   2. The oracle's live Open pass visits only what changed (`live-pass.mjs`), because every visit asks the reviewer's dev server
 *      to compile a route, and its memory grows with every one.
 *
 *   node --test tool/tests/settings-and-live.test.mjs
 *
 * The tools run from the skill against a throwaway project (`--project`), whose `design-canvas/` folder holds only its data, with a
 * small http server standing in for the app (or the canvas server) so the test can see which address a tool really asked. `--url`
 * is the app's address in every tool; drain talks only to the canvas server, named for one run by `--canvas-url`.
 * The tests for `check-canvas.mjs` and `capture.mjs`, which import Playwright at load, need a project that has it:
 *
 *   CANVAS_TEST_PROJECT=/path/to/project node --test tool/tests/settings-and-live.test.mjs
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

import { addressOf, chooseLive, describeLive, markProven, markUnproven, proofKind, readProvenHow, readProvenOn, readUnproven, unprovenFile } from "../live-pass.mjs";
import { NO_SKILL_DEPS } from "./skill-tools.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const TOOL = path.join(HERE, "..");
const PROJECT = process.env.CANVAS_TEST_PROJECT;
const made = [];
const scratch = () => {
  const dir = mkdtempSync(path.join(tmpdir(), "canvas-settings-test-"));
  made.push(dir);
  return dir;
};
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
const needsProject = (name, run) => (PROJECT ? test(name, run) : test(name, { skip: "set CANVAS_TEST_PROJECT to a project that has playwright to run this test" }, run));

/** A project folder whose `design-canvas/` holds only its data, and (given a project that has it) its node_modules. */
function project(settings) {
  const root = scratch();
  const canvas = path.join(root, "design-canvas");
  mkdirSync(canvas, { recursive: true });
  if (PROJECT) symlinkSync(path.join(PROJECT, "node_modules"), path.join(root, "node_modules"));
  if (settings !== undefined) writeFileSync(path.join(canvas, "settings.json"), JSON.stringify(settings));
  return { root, canvas };
}

/** One of the skill's tools, as an argument list for `run`: the file, and the arguments with the project named. */
const skillTool = (name, root, args = []) => [path.join(TOOL, name), [...args, "--project", root]];

/** Stop the canvas server a run started for this project, if one is running. */
const stopCanvas = (root) => run(path.join(TOOL, "serve.mjs"), ["--stop", "--project", root], { cwd: root });

/** Run a tool and collect what it said. Async on purpose: the stand-in app below lives in this process. */
function run(file, args, { cwd, env = {} } = {}) {
  return new Promise((resolve) => {
    /* The machine's own CANVAS_* variables are removed first: an ambient one, even an empty one, would beat the file under test. */
    const base = { ...process.env };
    for (const key of Object.keys(base)) if (key.startsWith("CANVAS_")) delete base[key];
    const child = spawn(process.execPath, [file, ...args], { cwd, env: { ...base, ...env } });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => (stdout += chunk));
    child.stderr.on("data", (chunk) => (stderr += chunk));
    child.on("close", (code) => resolve({ code, stdout, stderr }));
    setTimeout(() => child.kill("SIGKILL"), 60_000).unref();
  });
}

/** A stand-in for the app's dev server: records every request path, answers comments with an empty list and the rest with 404. */
async function standIn() {
  const seen = [];
  const server = http.createServer((request, response) => {
    seen.push(request.url);
    if (request.url.startsWith("/api/design-canvas/comments")) {
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify({ comments: [] }));
    } else {
      response.statusCode = 404;
      response.end("not found");
    }
  });
  let connections = 0;
  server.on("connection", () => (connections += 1));
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { seen, port: server.address().port, connections: () => connections, close: () => new Promise((resolve) => server.close(resolve)) };
}

/* ------------------------------------------------------------------ 1. no tool guesses a port */

test("drain run from the skill needs no app address: it reads the comments through the project's own canvas server", { skip: NO_SKILL_DEPS }, async () => {
  const { root, canvas } = project();
  mkdirSync(path.join(canvas, "comments"), { recursive: true });
  writeFileSync(path.join(canvas, "comments", "main.json"), JSON.stringify({ comments: [{ id: "c1", screenId: "home", note: "Read through the canvas server", image: "design-canvas/comments/main/c1.png", consumedAt: null }] }));
  try {
    const out = await run(...skillTool("drain.mjs", root, ["--canvas", "main", "--list"]), { cwd: scratch() });
    assert.equal(out.code, 0, out.stderr);
    assert.match(out.stdout, /1 comment\(s\) on main, 1 not yet worked/);
    assert.ok(out.stdout.includes("Read through the canvas server"));
    assert.ok(out.stdout.includes("picture: design-canvas/comments/main/c1.png"), "the boxed screen to open beside the words");
    const record = JSON.parse(readFileSync(path.join(canvas, "rounds", "server.json"), "utf8"));
    assert.equal(record.project, realpathSync(root), "the server it asked is this project's");
  } finally {
    await stopCanvas(root);
  }
});

test("drain takes the canvas server's address for one run as --canvas-url, and --url, the app's address, never stands in for it", async () => {
  const canvasServer = await standIn();
  const app = await standIn();
  try {
    const { root } = project({ appUrl: `http://127.0.0.1:${app.port}` });
    const out = await run(...skillTool("drain.mjs", root, ["--canvas", "main", "--list", "--canvas-url", `http://127.0.0.1:${canvasServer.port}`, "--url", `http://127.0.0.1:${app.port}`]), { cwd: root });
    assert.equal(out.code, 0, out.stderr);
    assert.ok(canvasServer.seen.some((one) => one.startsWith("/api/design-canvas/comments?canvas=main")), canvasServer.seen.join(" "));
    assert.deepEqual(app.seen, [], "nothing of the canvas is asked of the app");
  } finally {
    await canvasServer.close();
    await app.close();
  }
});

test("drain says which canvas address it could not reach, and how the canvas server starts", async () => {
  const { root } = project();
  const out = await run(...skillTool("drain.mjs", root, ["--canvas", "main", "--list", "--canvas-url", "http://127.0.0.1:1"]), { cwd: root });
  assert.equal(out.code, 1);
  assert.match(out.stderr, /the comments route could not be reached at http:\/\/127\.0\.0\.1:1/);
  assert.match(out.stderr, /Start it with node <skill>\/tool\/serve\.mjs/);
});

test("drain --list prints every open comment whole: its kind, all of its note, and the earlier rounds of a reopened one", async () => {
  const long = `${"The cards need more room between them, and ".repeat(4)}the last line says what to do.\nA second line of the same note`;
  const comments = [
    { id: "c1", screenId: "home", note: long, consumedAt: null },
    {
      id: "c2",
      screenId: "settings",
      note: "Still says Alerts, rename it",
      consumedAt: null,
      history: [
        { note: "Rename Alerts to Notifications", at: "2026-01-02T10:00:00.000Z" },
        { note: "Is this the final name?", at: "2026-01-03T11:30:00.000Z", answer: "Yes, it matches the menu" },
      ],
    },
    { id: "c3", kind: "like", screenId: "option-a", note: "Liked. Keep this direction.", consumedAt: null },
    { id: "c4", kind: "dislike", screenId: "option-b", note: "Disliked. Drop this option.", consumedAt: null },
    { id: "c5", screenId: "home", note: "Done already", consumedAt: "2026-01-04T00:00:00.000Z" },
  ];
  const server = http.createServer((request, response) => {
    response.setHeader("content-type", "application/json");
    if (request.url.startsWith("/api/design-canvas/comments")) response.end(JSON.stringify({ comments }));
    else response.end(JSON.stringify({ screens: ["home", "settings", "option-a", "option-b"].map((id) => ({ id })) }));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const { root } = project();
    const out = await run(...skillTool("drain.mjs", root, ["--canvas", "main", "--list", "--canvas-url", `http://127.0.0.1:${server.address().port}`]), { cwd: root });
    assert.equal(out.code, 0, out.stderr);
    assert.match(out.stdout, /5 comment\(s\) on main, 4 not yet worked/);
    assert.ok(out.stdout.includes("the last line says what to do."), "the whole note, not its first 72 characters");
    assert.ok(out.stdout.includes("      A second line of the same note"), "the note keeps its own lines");
    assert.match(out.stdout, /^listed in the order the reviewer wrote them, oldest first$/m);
    assert.match(out.stdout, /c1 {2}home {2}\[note\] {2}written 1st of 4, time unknown/);
    assert.match(out.stdout, /c2 {2}settings {2}\[note, reopened 2 times\] {2}written 4th of 4, 2026-01-03 11:30 UTC\n {6}Still says Alerts, rename it\n {6}earlier rounds, oldest first:\n {8}1\. sent back 2026-01-02 10:00\n {11}Rename Alerts to Notifications\n {8}2\. sent back 2026-01-03 11:30\n {11}Is this the final name\?\n {11}answered:\n {13}Yes, it matches the menu/);
    assert.match(out.stdout, /c3 {2}option-a {2}\[like\] {2}written 2nd of 4, time unknown\n {6}Liked\. Keep this direction\./);
    assert.match(out.stdout, /c4 {2}option-b {2}\[dislike\] {2}written 3rd of 4, time unknown\n {6}Disliked\. Drop this option\./);
    assert.ok(!out.stdout.includes("Done already"), "a worked comment is not listed");
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test("verdicts finds the review from any directory, because --project names the project", async () => {
  const { root, canvas } = project();
  mkdirSync(path.join(canvas, "comments"));
  writeFileSync(path.join(canvas, "comments", "demo.json"), JSON.stringify({ comments: [], waiting: { a: "new", b: "changed" } }));
  const elsewhere = scratch();
  const verdicts = await run(...skillTool("verdicts.mjs", root, ["list", "--canvas", "demo"]), { cwd: elsewhere });
  assert.equal(verdicts.code, 0, verdicts.stderr);
});

test("system-capture with no settings stops, names the settings file, and does not guess port 3000", async () => {
  const { root } = project();
  const out = await run(...skillTool("system-capture.mjs", root), { cwd: root });
  assert.equal(out.code, 2);
  assert.match(out.stderr, /design-canvas\/settings\.json/);
  assert.doesNotMatch(out.stderr + out.stdout, /localhost:3000\b(?!\))/, "it never says it tried 3000");
});

test("system-capture stops with the fix when the session file settings.json names is missing", async () => {
  const { root } = project({ appUrl: "http://127.0.0.1:1", storageState: "design-canvas/no-such-state.json" });
  const out = await run(...skillTool("system-capture.mjs", root), { cwd: root });
  assert.equal(out.code, 2);
  assert.match(out.stderr, /no-such-state\.json.*does not exist/);
});

test("system-capture --skip-unchanged ends before a browser starts when no part changed, and goes on when one did", async () => {
  const { root, canvas } = project({ appUrl: "http://127.0.0.1:1" });
  mkdirSync(path.join(root, "components"), { recursive: true });
  writeFileSync(path.join(root, "components", "button.ts"), "export const Button = () => null;\n");
  /* The stamp as the capture writes it: every file the part's source reaches, and the three system files, with their contents. */
  const { filesReachedFrom } = await import(path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "closure.mjs"));
  const { createHash } = await import("node:crypto");
  const stampOf = (source) => {
    const hash = createHash("sha256");
    const files = [...new Set([...filesReachedFrom([source], root), "design-canvas/project/system.tsx", "design-canvas/generated/system.tsx", "design-canvas/generated/system-plan.json"])].sort();
    for (const file of files) {
      try {
        hash.update(file).update(readFileSync(path.join(root, file)));
      } catch {
        hash.update(`${file}:missing`);
      }
    }
    return hash.digest("hex").slice(0, 16);
  };
  mkdirSync(path.join(canvas, "shots", "_system"), { recursive: true });
  const source = "components/button.ts";
  writeFileSync(path.join(canvas, "shots", "_system", "manifest.json"), JSON.stringify({ sets: [{ id: "button", source, stamp: stampOf(source), blocks: [] }] }));
  const quiet = await run(...skillTool("system-capture.mjs", root, ["--skip-unchanged"]), { cwd: root });
  assert.equal(quiet.code, 0, quiet.stderr);
  assert.match(quiet.stdout, /no part changed since its pictures/);
  writeFileSync(path.join(root, "components", "button.ts"), "export const Button = () => 'changed';\n");
  const moved = await run(...skillTool("system-capture.mjs", root, ["--skip-unchanged"]), { cwd: root });
  assert.doesNotMatch(moved.stdout, /no part changed/, "an edited part is photographed again");
});

needsProject("system-capture photographs a part that counts up once it has stopped, not mid-flight", async () => {
  /* A specimen page in the shape the core's system route serves: the declaration as JSON, a ready mark, and one set's cell whose bar
     grows from nothing to 200px over 1.2 seconds, driven by script (no CSS animation for anything to wait on). */
  const sets = [{ id: "motion", name: "Motion", level: "atoms", group: "Display", source: "components/bar.tsx", blocks: [{ id: "b", title: "Bar", rows: [{ id: "bar", label: "Bar" }], columns: [{ id: "default", label: "Default" }], cells: { "bar/default": null } }] }];
  const page = (body) => `<!doctype html><html><body style="margin:0"><script type="application/json" id="canvas-system">${JSON.stringify({ sets, problems: [] })}</script>${body}<div data-system-ready></div></body></html>`;
  const cell = `<div data-system-set="motion"><div data-system-cell="bar/default" style="width:220px;height:40px;margin:20px"><div data-system-target><div id="bar" style="width:0;height:40px;background:#2f9e44"></div></div></div></div>
    <script>const start = performance.now(); const grow = () => { const t = Math.min(1, (performance.now() - start) / 1200); document.getElementById("bar").style.width = Math.round(200 * (1 - (1 - t) ** 3)) + "px"; if (t < 1) requestAnimationFrame(grow); }; requestAnimationFrame(grow);</script>`;
  const server = http.createServer((request, response) => {
    response.setHeader("content-type", "text/html");
    response.end(request.url.startsWith("/design-canvas/system/motion") ? page(cell) : page(""));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const { root, canvas } = project({ appUrl: `http://127.0.0.1:${server.address().port}` });
    const out = await run(...skillTool("system-capture.mjs", root), { cwd: root });
    assert.equal(out.code, 0, out.stdout + out.stderr);
    const file = path.join(canvas, "shots", "_system", "motion", "bar--default.png");
    const { chromium } = createRequire(path.join(PROJECT, "package.json"))("playwright");
    const browser = await chromium.launch();
    try {
      const reader = await browser.newPage();
      /* At 2x: the bar's right end (x 190 of 220) is green only once it has grown all the way. */
      const at = await reader.evaluate(async (src) => {
        const image = new Image();
        image.src = src;
        await image.decode();
        const canvas = document.createElement("canvas");
        canvas.width = image.naturalWidth;
        canvas.height = image.naturalHeight;
        const g = canvas.getContext("2d");
        g.drawImage(image, 0, 0);
        return Array.from(g.getImageData(380, 40, 1, 1).data.slice(0, 3));
      }, `data:image/png;base64,${readFileSync(file).toString("base64")}`);
      assert.deepEqual(at, [0x2f, 0x9e, 0x44], "the bar was photographed at its full width");
    } finally {
      await browser.close();
    }
  } finally {
    server.close();
  }
});

needsProject("system-capture opens a batch page's overlay in place, and another set's cover never reaches a cell", async () => {
  /* Two sets on one batch page: "plain" draws a green box, "pop" an overlay that the page opens only when the capture asks for
     its cell with the canvas-system-cell event. A fixed sheet from elsewhere on the page covers the whole window. */
  const sets = [
    { id: "plain", name: "Plain", level: "atoms", group: "Display", source: "components/plain.tsx", blocks: [{ id: "b", title: "Box", rows: [{ id: "box", label: "Box" }], columns: [{ id: "default", label: "Default" }], cells: { "b/box/default": null } }] },
    { id: "pop", name: "Pop", level: "atoms", group: "Overlays", source: "components/pop.tsx", blocks: [{ id: "o", title: "Open", overlay: { shoot: "[role=dialog]" }, rows: [{ id: "open", label: "Open" }], columns: [{ id: "default", label: "Default" }], cells: { "o/open/default": null } }] },
  ];
  const page = `<!doctype html><html><body style="margin:0;background:#fff"><script type="application/json" id="canvas-system">${JSON.stringify({ sets, problems: [] })}</script>
    <main data-system-ready>
      <div data-system-set="plain"><div data-system-cell="b/box/default" style="display:inline-flex;padding:20px"><div data-system-target><div style="width:100px;height:40px;background:#2f9e44"></div></div></div></div>
      <div data-system-set="pop"><div id="pop-holder"></div></div>
    </main>
    <div style="position:fixed;inset:0;background:#dddddd"></div>
    <script>
      window.addEventListener("canvas-system-cell", (event) => {
        const main = document.querySelector("main");
        document.getElementById("pop-dialog")?.remove();
        document.getElementById("pop-cell")?.remove();
        if (!event.detail) return main.removeAttribute("data-system-showing");
        const cell = document.createElement("div");
        cell.id = "pop-cell";
        cell.setAttribute("data-system-cell", event.detail.cell);
        cell.innerHTML = "<div data-system-target></div>";
        document.getElementById("pop-holder").append(cell);
        const dialog = document.createElement("div");
        dialog.id = "pop-dialog";
        dialog.setAttribute("role", "dialog");
        dialog.style.cssText = "position:fixed;left:400px;top:300px;width:200px;height:100px;background:#e03131";
        document.body.append(dialog);
        main.setAttribute("data-system-showing", event.detail.set + ":" + event.detail.cell);
      });
    </script></body></html>`;
  const asked = [];
  const server = http.createServer((request, response) => {
    asked.push(request.url);
    response.setHeader("content-type", "text/html");
    response.end(page);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const { root, canvas } = project({ appUrl: `http://127.0.0.1:${server.address().port}` });
    const out = await run(...skillTool("system-capture.mjs", root, ["--lanes", "1"]), { cwd: root });
    assert.equal(out.code, 0, out.stdout + out.stderr);
    assert.ok(!asked.some((url) => url.includes("?cell=")), `no overlay needed a page of its own: ${asked.join(" ")}`);
    assert.ok(asked.some((url) => decodeURIComponent(url).endsWith("/design-canvas/system/plain,pop")), `both sets came from one page: ${asked.join(" ")}`);
    const { chromium } = createRequire(path.join(PROJECT, "package.json"))("playwright");
    const browser = await chromium.launch();
    try {
      const reader = await browser.newPage();
      const centre = (file) =>
        reader.evaluate(async (src) => {
          const image = new Image();
          image.src = src;
          await image.decode();
          const canvas = document.createElement("canvas");
          canvas.width = image.naturalWidth;
          canvas.height = image.naturalHeight;
          const g = canvas.getContext("2d");
          g.drawImage(image, 0, 0);
          return Array.from(g.getImageData(image.naturalWidth >> 1, image.naturalHeight >> 1, 1, 1).data.slice(0, 3));
        }, `data:image/png;base64,${readFileSync(file).toString("base64")}`);
      const shots = path.join(canvas, "shots", "_system");
      assert.deepEqual(await centre(path.join(shots, "plain", "b--box--default.png")), [0x2f, 0x9e, 0x44], "the box was shot without the sheet over it");
      assert.deepEqual(await centre(path.join(shots, "pop", "o--open--default.png")), [0xe0, 0x31, 0x31], "the overlay was shot in place");
    } finally {
      await browser.close();
    }
  } finally {
    server.close();
  }
});

needsProject("check-canvas with no settings stops before it asks anybody anything, and ends on the verdict line", async () => {
  const { root, canvas } = project();
  const out = await run(...skillTool("check-canvas.mjs", root, ["--canvas", "main"]), { cwd: root });
  assert.ok(!existsSync(path.join(canvas, "rounds", "server.json")), "no canvas server was started either");
  assert.equal(out.code, 2);
  assert.match(out.stderr, /design-canvas\/settings\.json/);
  assert.equal(out.stderr.trim().split("\n").pop(), "FAIL: the run could not start", "the stop still ends on the oracle's verdict line");
});

needsProject("check-canvas and capture ask the address settings.json names, with no flag at all", async () => {
  const app = await standIn();
  const canvasStandIn = await standIn();
  try {
    const { root, canvas } = project({ appUrl: `http://localhost:${app.port}` });
    /* The canvas is on its own server: named here for one run, so the test can see what was asked of it. */
    await run(...skillTool("check-canvas.mjs", root, ["--canvas", "main", "--canvas-url", `http://127.0.0.1:${canvasStandIn.port}`]), { cwd: root });
    assert.ok(canvasStandIn.seen.some((one) => one.startsWith("/api/design-canvas/shots?canvas=main&screens=1")), `check-canvas asked: ${canvasStandIn.seen.join(" ")}`);
    assert.ok(app.connections() > 0, "the app's address check went to the address settings.json names");
    app.seen.length = 0;
    /* The capture reads its declaration from source; the pages it opens are on the address the settings name. */
    const declaration = path.join(canvas, "screens.json");
    writeFileSync(declaration, JSON.stringify({ viewport: { w: 1440, h: 900 }, screens: [{ id: "home", url: "/home", route: "/home", label: "Home", expect: [] }] }));
    await run(...skillTool("capture.mjs", root, ["--canvas", "main", "--all", "--no-warm", "--screens-file", declaration]), { cwd: root });
    assert.ok(app.seen.includes("/home"), `capture opened: ${app.seen.join(" ")}`);
  } finally {
    await app.close();
    await canvasStandIn.close();
  }
});

needsProject("check-canvas run from the skill with no flag starts the project's own canvas server and asks it", async () => {
  const app = await standIn();
  const { root, canvas } = project({ appUrl: `http://localhost:${app.port}` });
  try {
    await run(...skillTool("check-canvas.mjs", root, ["--canvas", "main"]), { cwd: root });
    const record = JSON.parse(readFileSync(path.join(canvas, "rounds", "server.json"), "utf8"));
    assert.equal(record.project, realpathSync(root));
    assert.ok(!app.seen.some((one) => one.startsWith("/api/design-canvas/")), `nothing of the canvas was asked of the app: ${app.seen.join(" ")}`);
  } finally {
    await stopCanvas(root);
    await app.close();
  }
});

needsProject("check-canvas and capture take the saved session from settings.json when no flag or variable names one", async () => {
  const { root, canvas } = project({ appUrl: "http://127.0.0.1:1", storageState: "design-canvas/no-such-state.json" });
  /* The capture reads its declaration from a file here, so it gets as far as the session without asking an app anything. */
  const declaration = path.join(canvas, "screens.json");
  writeFileSync(declaration, JSON.stringify({ viewport: { w: 1440, h: 900 }, screens: [{ id: "home", url: "/", route: "/", label: "Home", expect: [] }] }));
  for (const [tool, args] of [["check-canvas.mjs", ["--canvas", "main"]], ["capture.mjs", ["--canvas", "main", "--all", "--screens-file", declaration]]]) {
    const out = await run(...skillTool(tool, root, args), { cwd: root });
    assert.equal(out.code, 2, `${tool}: ${out.stderr}`);
    assert.match(out.stderr, /no-such-state\.json.*does not exist/, tool);
  }
});

test("settings refuse a camera clip outside the project, judged by its real path, and keep one inside it", async () => {
  const { readSettingsSafe } = await import("../project-settings.mjs");
  const outside = scratch();
  writeFileSync(path.join(outside, "far.mjpeg"), "x");
  const read = (cameraFeed, prepare = () => {}) => {
    const { root, canvas } = project({ appUrl: "http://localhost:3000", cameraFeed });
    prepare(canvas);
    return { root, ...readSettingsSafe(canvas) };
  };
  const inside = read("design-canvas/feed.mjpeg", (canvas) => writeFileSync(path.join(canvas, "feed.mjpeg"), "x"));
  assert.equal(inside.error, null);
  assert.equal(inside.settings.cameraFeed, path.join(inside.root, "design-canvas", "feed.mjpeg"));
  assert.equal(read("design-canvas/not-made-yet.mjpeg").error, null, "a clip not made yet is the check's to name, with its remedy");
  for (const [feed, prepare] of [
    ["../far.mjpeg", () => {}],
    [path.join(outside, "far.mjpeg"), () => {}],
    ["design-canvas/link.mjpeg", (canvas) => symlinkSync(path.join(outside, "far.mjpeg"), path.join(canvas, "link.mjpeg"))],
  ])
    assert.match(read(feed, prepare).error ?? "", /"cameraFeed" names .* which is not inside the project/, feed);
  assert.match(read("design-canvas/feed.mp4").error ?? "", /must name a \.y4m or \.mjpeg file/);
});

/* ------------------------------------------------------------------ 2. the live pass visits what changed */

const screen = (id, extra = {}) => ({ id, url: `/${id}`, ...extra });
const screens = [screen("home"), screen("list"), screen("explain", { url: null, explain: "text" }), screen("old", { frozen: true }), screen("edit")];

test("by default only the frames captured since their last live visit are opened", () => {
  const choice = chooseLive({ screens, unproven: new Set(["list", "edit", "gone"]) });
  assert.deepEqual(choice.visit.map((one) => one.id), ["list", "edit"]);
  assert.equal(choice.eligible, 3, "an explanation and preserved history have no Open destination");
  assert.equal(choice.left, 1);
  assert.match(describeLive(choice), /2 of 3 live Open destination\(s\) visited: the frames whose Open changed since their last live visit; 1 left alone, because their Open goes to the same address with the same presses as at their last live visit, photographed again or not/);
  assert.match(describeLive(choice), /--live-all opens every frame/);
});

test("nothing captured means nothing opened, and it says so", () => {
  const choice = chooseLive({ screens, unproven: new Set() });
  assert.equal(choice.visit.length, 0);
  assert.match(describeLive(choice), /0 of 3 .* 3 left alone/);
});

test("--only opens exactly the frames named, changed or not, and reports a name that is no screen and one with nothing to open", () => {
  const choice = chooseLive({ screens, only: ["home", "nope", "explain"], unproven: new Set(["list"]) });
  assert.deepEqual(choice.visit.map((one) => one.id), ["home"]);
  assert.deepEqual(choice.unknown, ["nope"]);
  assert.deepEqual(choice.unopenable, ["explain"]);
  assert.match(describeLive(choice), /the frames --only names; 2 left alone \(--live-all opens every frame\)/);
});

test("--live-all opens every frame that has an Open destination, in declared order", () => {
  const choice = chooseLive({ screens, all: true, unproven: new Set() });
  assert.deepEqual(choice.visit.map((one) => one.id), ["home", "list", "edit"]);
  assert.equal(describeLive(choice), "3 of 3 live Open destination(s) visited: every frame (--live-all)");
});

test("the capture's list survives between runs, a clean visit takes a frame off it, and a frame that left the declaration goes too", () => {
  const dir = scratch();
  assert.deepEqual([...readUnproven(dir, "demo")], [], "no file is an empty list, not an error");
  markUnproven(dir, "demo", ["a", "b"]);
  markUnproven(dir, "demo", ["b", "c"]);
  assert.deepEqual([...readUnproven(dir, "demo")].sort(), ["a", "b", "c"]);
  markProven(dir, "demo", ["a"], { declared: new Set(["b", "c"]) });
  assert.deepEqual([...readUnproven(dir, "demo")].sort(), ["b", "c"]);
  markProven(dir, "demo", [], { declared: new Set(["c"]) });
  assert.deepEqual([...readUnproven(dir, "demo")], ["c"], "b is no longer declared, so nobody will ever visit it");
  assert.ok(unprovenFile(dir, "demo").includes(path.join("rounds", "demo")), "kept under the scratch folder the installer gitignores");
});

test("a proof holds only for the address it ran on: a frame proved elsewhere, or with no recorded address, is opened again", () => {
  const dir = scratch();
  const app = "http://localhost:3000/";
  markUnproven(dir, "demo", ["home", "list", "edit"]);
  markProven(dir, "demo", ["home", "list"], { declared: new Set(["home", "list", "edit"]), address: "http://localhost:3000" });
  markProven(dir, "demo", ["edit"], { declared: new Set(["home", "list", "edit"]), address: "http://127.0.0.1:4500/" });
  assert.deepEqual([...readUnproven(dir, "demo")], []);
  assert.deepEqual(Object.fromEntries(readProvenOn(dir, "demo")), { edit: "http://127.0.0.1:4500", home: addressOf(app), list: addressOf(app) });

  const choice = chooseLive({ screens, unproven: readUnproven(dir, "demo"), address: app, provenOn: readProvenOn(dir, "demo") });
  assert.deepEqual(choice.visit.map((one) => one.id), ["edit"], "edit was proved on another build, home and list on this app");
  assert.match(describeLive(choice), /visited: 1 frame\(s\) proved last on another address than http:\/\/localhost:3000, or never;/);
  const both = chooseLive({ screens, unproven: new Set(["home"]), address: app, provenOn: readProvenOn(dir, "demo") });
  assert.match(describeLive(both), /visited: the frames whose Open changed since their last live visit, and 1 frame\(s\) proved last on another address/);

  const unrecorded = chooseLive({ screens, unproven: new Set(), address: app, provenOn: new Map([["home", addressOf(app)]]) });
  assert.deepEqual(unrecorded.visit.map((one) => one.id), ["list", "edit"], "a proof with no recorded address is not trusted");

  markUnproven(dir, "demo", ["home"]);
  assert.equal(readProvenOn(dir, "demo").has("home"), false, "a new capture drops the frame's earlier proof");
  markProven(dir, "demo", [], { declared: new Set(["home"]) });
  assert.deepEqual([...readProvenOn(dir, "demo").keys()], [], "a frame that left the declaration leaves the record");
  assert.deepEqual(chooseLive({ screens, unproven: new Set() }).visit, [], "with no address given, only the captured frames count");
});

test("a proof holds only for the way it was made: an older check's proof, or one with another camera clip or none, is opened again", () => {
  const dir = scratch();
  const app = "http://localhost:3000";
  const clip = path.join(dir, "feed.mjpeg");
  writeFileSync(clip, "one clip");
  const filming = proofKind(clip);
  assert.match(filming, /^v3 camera clip [0-9a-f]{12}$/);
  assert.equal(proofKind(null), "v3 no camera clip");
  const declared = new Set(["home", "list", "edit"]);
  /* home: a record with an address only, as an older check writes it; list and edit: proved while filming. */
  markProven(dir, "demo", ["home"], { declared, address: app });
  markProven(dir, "demo", ["list", "edit"], { declared, address: app, how: filming });
  assert.deepEqual(Object.fromEntries(readProvenHow(dir, "demo")), { edit: filming, list: filming });
  const now = (how) => chooseLive({ screens, unproven: new Set(), address: app, provenOn: readProvenOn(dir, "demo"), how, provenHow: readProvenHow(dir, "demo") });
  assert.deepEqual(now(filming).visit.map((one) => one.id), ["home"], "the older check's proof is not trusted");
  assert.match(describeLive(now(filming)), /1 frame\(s\) proved by an older check or with another camera clip \(v3 camera clip /);
  assert.deepEqual(now(proofKind(null)).visit.map((one) => one.id), ["home", "list", "edit"], "the clip went: every proof made with it is visited again");
  writeFileSync(clip, "another clip");
  assert.deepEqual(now(proofKind(clip)).visit.map((one) => one.id), ["home", "list", "edit"], "the clip changed: the same");
  markUnproven(dir, "demo", ["list"]);
  assert.equal(readProvenHow(dir, "demo").has("list"), false, "a new capture drops how the frame was proved too");
});

test("a corrupt list is an empty one, and a write leaves no half-written file behind", () => {
  const dir = scratch();
  mkdirSync(path.join(dir, "rounds", "demo"), { recursive: true });
  writeFileSync(unprovenFile(dir, "demo"), "{ not json");
  assert.deepEqual([...readUnproven(dir, "demo")], []);
  markUnproven(dir, "demo", ["a"]);
  assert.deepEqual([...readUnproven(dir, "demo")], ["a"]);
  assert.deepEqual(readdirSync(path.join(dir, "rounds", "demo")), ["live-unproven.json"], "the temporary file was renamed into place");
  assert.ok(existsSync(unprovenFile(dir, "demo")) && JSON.parse(readFileSync(unprovenFile(dir, "demo"), "utf8")).frames.length === 1);
});

test("the git-ignored rounds folder is where the list lives, so it never reaches a commit", () => {
  /* The installer's ignore lines live in ignore-rules.mjs, which it and check-install.mjs share (git is asked about each one). */
  const rules = readFileSync(path.join(HERE, "..", "..", "scripts", "ignore-rules.mjs"), "utf8");
  assert.match(rules, /"design-canvas\/rounds\/"/);
});

test("drain --answer-file sends the answer read from a file, quotes, $( ) and newlines untouched by any shell", async () => {
  const answer = 'It is the same "aggregate" $(not run) `nor this`\nand a second line';
  const sent = [];
  const server = http.createServer((request, response) => {
    response.setHeader("content-type", "application/json");
    let body = "";
    request.on("data", (chunk) => (body += chunk));
    request.on("end", () => {
      if (request.method === "PATCH") sent.push(JSON.parse(body));
      response.end(JSON.stringify({ comments: [{ id: "c7", screenId: "home", note: "Why this number?", consumedAt: sent.length ? "2026-01-01T00:00:00.000Z" : null }], screens: [{ id: "home" }] }));
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const { root } = project();
    writeFileSync(path.join(root, "answer.txt"), answer);
    writeFileSync(path.join(root, "question.txt"), "Why this number?");
    const out = await run(...skillTool("drain.mjs", root, ["--canvas", "main", "--ids", "c7", "--question-file", "question.txt", "--answer-file", "answer.txt", "--canvas-url", `http://127.0.0.1:${server.address().port}`]), { cwd: root });
    assert.equal(out.code, 0, out.stderr);
    assert.deepEqual(sent, [{ id: "c7", consumed: true, answer }]);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test("verdicts record writes a verdict given in conversation from the command alone, marked as not clicked", async () => {
  const { root, canvas } = project();
  mkdirSync(path.join(canvas, "comments"));
  writeFileSync(path.join(canvas, "comments", "demo.json"), JSON.stringify({ comments: [] }));
  const recorded = await run(...skillTool("verdicts.mjs", root, ["record", "--canvas", "demo", "--screen", "option-a", "--value", "like"]), { cwd: canvas });
  assert.equal(recorded.code, 0, recorded.stderr);
  const [verdict] = JSON.parse(readFileSync(path.join(canvas, "comments", "demo.json"), "utf8")).comments;
  assert.equal(verdict.kind, "like");
  assert.match(verdict.note, /^Liked in conversation, not clicked on the canvas\.$/);
  const bad = await run(...skillTool("verdicts.mjs", root, ["record", "--canvas", "demo", "--screen", "option-b", "--value", "maybe"]), { cwd: canvas });
  assert.equal(bad.code, 1);
  assert.match(bad.stderr, /record needs --screen <id> and --value like\|dislike/);
  const stray = await run(...skillTool("verdicts.mjs", root, ["record", "--canvas", "demo", "--screen", "option-b", "--value", "like", "--said-file", "said.txt"]), { cwd: canvas });
  assert.equal(stray.code, 2);
  assert.match(stray.stderr, /"--said-file", "said\.txt": not an argument this tool reads/);
  assert.equal(JSON.parse(readFileSync(path.join(canvas, "comments", "demo.json"), "utf8")).comments.length, 1, "nothing recorded");
});
