/**
 * A number a script counts up frame by frame (a story card's total) is kept at the value it comes to rest at, as the capture
 * photographs it: the explorer's two reads alike count only when nothing in the page changed between them, so it never stops the
 * page's time halfway through the count and records a passing value as the state's words (explore.mjs, `settle`). Proved on a
 * small one-page app whose dialog counts from $0 to $3 in a second, each value showing for a quarter of a second, so two reads
 * of the same passing value are certain.
 *
 *   CANVAS_TEST_PROJECT=/path/to/project node --test tool/tests/explore-count-up.test.mjs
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

/* The count writes the number on every frame, as a count-up does, whether or not the shown value changed. */
const APP = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Wrap</title>
<style>body{margin:0;font:16px/1.4 sans-serif} main{padding:12px} dialog{border:0;padding:16px} .big{font-size:48px}</style></head><body>
<main><h1>Wrap</h1><p>October is ready</p><button type="button" id="open">Open October</button></main>
<dialog id="story" aria-label="October"><p>October went over the plan</p><div class="big" id="fig">$0</div><p>over, in 2 categories</p>
<button type="button" id="close">Close</button></dialog>
<script>
  document.getElementById("open").onclick = () => {
    document.getElementById("story").showModal();
    const fig = document.getElementById("fig"), to = 3, dur = 1000;
    let t0 = null;
    requestAnimationFrame(function step(t) {
      if (t0 === null) t0 = t;
      const p = Math.min(1, (t - t0) / dur);
      fig.textContent = "$" + Math.min(to, Math.floor(to * p * 1.0001));
      if (p < 1) requestAnimationFrame(step);
    });
  };
  document.getElementById("close").onclick = () => document.getElementById("story").close();
</script></body></html>`;

const needsProject = (name, body) =>
  PROJECT && !NO_SKILL_DEPS ? test(name, { timeout: 600_000 }, body) : test(name, { skip: "set CANVAS_TEST_PROJECT to a project that has playwright and esbuild to run this test" }, body);

needsProject("a number that counts up is recorded at the value it rests at, never a value on its way", async () => {
  const server = http.createServer((request, response) => {
    if (new URL(request.url, "http://x").pathname !== "/") return response.writeHead(404).end();
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(APP);
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  servers.push(server);
  const base = `http://127.0.0.1:${server.address().port}`;
  const root = mkdtempSync(path.join(tmpdir(), "explore-count-up-"));
  made.push(root);
  symlinkSync(path.join(PROJECT, "node_modules"), path.join(root, "node_modules"));
  write(root, "index.html", "<!doctype html><p>Wrap</p>\n");
  write(root, "design-canvas/settings.json", JSON.stringify({ appUrl: base, clock: "2026-11-13T18:40:00", devices: { phone: { touch: true, only: true } }, pictureScale: 1 }));
  const explored = await run(process.execPath, toolArgs("explore.mjs", root, ["--canvas", "wrap"]), { cwd: root });
  assert.equal(explored.code, 0, explored.output);
  const out = JSON.parse(readFileSync(path.join(root, "design-canvas/generated/wrap.json"), "utf8"));
  const screens = out.flows.flatMap((flow) => flow.screens).filter((one) => one.device === "phone");
  const list = JSON.stringify(screens.map((one) => [one.id, one.steps, one.expect]));
  const story = screens.find((one) => one.steps.some((step) => Object.values(step)[0] === "Open October"));
  assert.ok(story, `the state after opening the story: ${list}`);
  const words = JSON.stringify(story.expect ?? []);
  assert.doesNotMatch(words, /"\$[012]"/, `no value on the way is a claim: ${list}`);
  assert.ok((story.expect ?? []).includes("$3"), `the number at rest is what the state claims: ${list}`);
  /* The state is kept once: the story at rest, not one state per value the count passed through. */
  const stories = screens.filter((one) => one.steps.some((step) => Object.values(step)[0] === "Open October") && one.steps.length === story.steps.length);
  assert.equal(stories.length, 1, list);
});
