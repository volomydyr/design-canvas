/**
 * A frame a journey shows again (`repeats`, `flowOnly`, the very steps of its screen) takes a copy of its screen's picture, judged
 * by the rule that chose what the run captures (`changedSince` in capture.mjs): once the app's files changed only in local lines
 * (`design-canvas:local`), the screen keeps its picture and the frame showing it again takes that picture too, never refused as
 * "another version of it". And a run asked for the frame alone (`--only`) after a real change photographs its screen too, so the
 * copy always has a current picture. Proved on a small app served from the project's own files.
 *
 *   CANVAS_TEST_PROJECT=/path/to/project node --test tool/tests/capture-repeat-local-lines.test.mjs
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { NO_SKILL_DEPS, toolArgs } from "./skill-tools.mjs";

const PROJECT = process.env.CANVAS_TEST_PROJECT;
const made = [];
const servers = [];
after(async () => {
  for (const server of servers) await new Promise((done) => server.close(done));
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
const write = (root, rel, text) => {
  mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  writeFileSync(path.join(root, rel), text);
};
const run = (command, args, options = {}) =>
  new Promise((resolve) => {
    let output = "";
    const child = spawn(command, args, { ...options, stdio: ["ignore", "pipe", "pipe"] });
    child.stdout.on("data", (chunk) => (output += chunk));
    child.stderr.on("data", (chunk) => (output += chunk));
    child.on("close", (code) => resolve({ code, output }));
  });

const INDEX = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Goals</title>
<style>body{margin:0;font:16px/1.4 sans-serif} main{padding:12px} dialog{border:0;padding:16px}</style></head><body>
<main><h1>Goals</h1><p>Two goals on the way</p><button type="button" id="open">Add a date</button>
<ol>${["Apartment", "Car", "Wedding", "Holiday", "Laptop", "Bike", "Garden", "Piano"].map((goal, at) => `<li><b>${goal}</b>: ${(at + 1) * 350} dollars saved of ${(at + 2) * 900}, about ${at + 3} months to go</li>`).join("")}</ol></main>
<dialog id="when" aria-label="By when?"><h2>By when?</h2><p>Pick the month</p></dialog>
<script src="app.js"></script></body></html>
`;
const APP = `document.getElementById("open").onclick = () => document.getElementById("when").showModal();
`;

const screen = (id, extra = {}) => ({ label: "By when?", route: "/", source: ["index.html"], ...extra, id });
const declaration = (withJourney) => ({
  title: "Goals",
  note: "Every state",
  viewport: { w: 1024, h: 700 },
  flows: [
    {
      id: "goals",
      title: "Goals",
      screens: [screen("home", { label: "Goals", expect: ["Two goals on the way"] }), screen("when", { steps: [{ click: "Add a date" }], expect: ["By when?", "Pick the month"] })],
      edges: [{ from: "home", to: "when", origin: "css=#open" }],
    },
    ...(withJourney
      ? [{ id: "car", title: "In the car goal", screens: [screen("when-in-car", { steps: [{ click: "Add a date" }], expect: ["By when?", "Pick the month"], repeats: "when", flowOnly: true })], edges: [] }]
      : []),
  ],
});
const declare = (root, withJourney) => write(root, "design-canvas/project/flows.ts", `export const CANVASES = ${JSON.stringify({ goals: declaration(withJourney) }, null, 2)};\n`);

const needsProject = (name, body) =>
  PROJECT && !NO_SKILL_DEPS ? test(name, { timeout: 600_000 }, body) : test(name, { skip: "set CANVAS_TEST_PROJECT to a project that has playwright and esbuild to run this test" }, body);

needsProject("a frame shown again copies its screen's picture across a change of local lines, and --only photographs its screen after a real change", async () => {
  const root = mkdtempSync(path.join(tmpdir(), "capture-repeat-local-"));
  made.push(root);
  const server = http.createServer((request, response) => {
    const file = { "/": "index.html", "/app.js": "app.js" }[new URL(request.url, "http://x").pathname];
    if (!file) return response.writeHead(404).end();
    response.writeHead(200, { "content-type": file.endsWith(".js") ? "text/javascript" : "text/html; charset=utf-8" }).end(readFileSync(path.join(root, file)));
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  servers.push(server);
  const base = `http://127.0.0.1:${server.address().port}`;
  symlinkSync(path.join(PROJECT, "node_modules"), path.join(root, "node_modules"));
  write(root, "index.html", INDEX);
  write(root, "app.js", APP);
  write(root, "design-canvas/settings.json", JSON.stringify({ appUrl: base, pictureScale: 1 }));
  const capture = (extra = []) => run(process.execPath, toolArgs("capture.mjs", root, ["--canvas", "goals", "--url", base, "--no-login-check", "--no-delta", "--no-warm", ...extra]), { cwd: root });
  const manifest = () => JSON.parse(readFileSync(path.join(root, "design-canvas/shots/goals/manifest.json"), "utf8"));
  const shotOf = (id) => manifest().shots.find((one) => one.screenId === id);

  /* First: the screens alone, both photographed. */
  declare(root, false);
  const first = await capture();
  assert.equal(first.code, 0, first.output);
  assert.ok(shotOf("when"), first.output);
  const whenAt = shotOf("when").capturedAt;

  /* The app gains a local line, and a journey that shows the dialog again. The screen's picture stays (only local lines changed),
     and the new frame takes a copy of it. */
  write(root, "app.js", `${APP}window.__canvasLocal = true; // design-canvas:local\n`);
  declare(root, true);
  const second = await capture();
  assert.equal(second.code, 0, second.output);
  assert.doesNotMatch(second.output, /another version of it/, second.output);
  assert.match(second.output, /1 frame\(s\) show another frame again on purpose/, second.output);
  assert.equal(shotOf("when").capturedAt, whenAt, `the screen was not photographed again:\n${second.output}`);
  assert.ok(shotOf("when-in-car"), `the frame shown again has its copy:\n${second.output}`);
  assert.equal(shotOf("when-in-car").hash, shotOf("when").hash, "the very picture of its screen");

  /* A real change to the app, and a run asked for the frame shown again alone: its screen is photographed too, and the copy holds. */
  write(root, "app.js", `${APP}document.querySelector("h1").textContent = "Goals";\n`);
  const third = await capture(["--only", "when-in-car"]);
  assert.equal(third.code, 0, third.output);
  assert.match(third.output, /also capturing when: when-in-car shows it again, and its picture is of another version of it/, third.output);
  assert.doesNotMatch(third.output, /another version of it \(capture both again\)/, third.output);
  assert.notEqual(shotOf("when").capturedAt, whenAt, "the screen was photographed again");
});
