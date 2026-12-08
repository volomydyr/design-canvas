/**
 * The explorer on a small app with a reading measured anew on every load and a page that never shows a word (explore.mjs).
 *
 *   CANVAS_TEST_PROJECT=/path/to/project node --test tool/tests/r28-explore-moment-and-blank.test.mjs
 *
 * What these tests prove:
 *   - A control named by a reading ("CLS 0.123 Needs improvement") names its state by the words around the reading: neither the
 *     state's id nor its label holds the number, and no claim of any state is a reading, though every load shows another one.
 *   - A page that showed no words for its whole wait in two runs in a row, its code unchanged, is not opened by the next run: one
 *     line says so and how to open it again; naming it with --routes opens it again.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { momentText } from "../moment-words.mjs";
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
const run = (args, cwd) =>
  new Promise((resolve) => {
    let output = "";
    const child = spawn(process.execPath, args, { cwd, stdio: ["ignore", "pipe", "pipe"] });
    child.stdout.on("data", (chunk) => (output += chunk));
    child.stderr.on("data", (chunk) => (output += chunk));
    child.on("close", (code) => resolve({ code, output }));
  });

/** A page of readings: each load measures a new value, as a page of live metrics does. */
const vitals = () => {
  const cls = (0.1 + Math.random() * 0.05).toFixed(3);
  const ttfb = 500 + Math.floor(Math.random() * 300);
  return `<!doctype html><html><head><meta charset="utf-8"><title>Vitals</title></head><body style="font:16px sans-serif">
<main><h1>Vitals</h1><p>Measured from real visits</p>
<button type="button" id="cls">CLS ${cls} Needs improvement</button>
<button type="button" id="ttfb">TTFB ${ttfb} ms Good</button>
<section id="panel" hidden><h2>Cumulative Layout Shift</h2><p>How much the page moves while it loads</p><p>${cls}</p></section>
<section id="panel2" hidden><h2>Time to First Byte</h2><p>How long the server takes to answer</p><p>${ttfb} ms</p></section>
<a href="/blank">Sign on</a></main>
<script>
  document.getElementById("cls").onclick = () => { document.getElementById("panel").hidden = false; document.getElementById("panel2").hidden = true; };
  document.getElementById("ttfb").onclick = () => { document.getElementById("panel2").hidden = false; document.getElementById("panel").hidden = true; };
</script></body></html>`;
};

const needsProject = (name, body) =>
  PROJECT && !NO_SKILL_DEPS ? test(name, { timeout: 600_000 }, body) : test(name, { skip: "set CANVAS_TEST_PROJECT to a project that has playwright and esbuild to run this test" }, body);

needsProject("a reading never names or proves a state, and a page blank in two runs in a row is skipped by the next", async () => {
  const server = http.createServer((request, response) => {
    const at = new URL(request.url, "http://x").pathname;
    if (at === "/") return response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(vitals());
    /* A hand-off to an outside sign-on that never comes: the page stays without a word. */
    if (at === "/blank") return response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end("<!doctype html><html><head><title>Sign on</title></head><body></body></html>");
    response.writeHead(404).end();
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  servers.push(server);
  const base = `http://127.0.0.1:${server.address().port}`;
  const root = mkdtempSync(path.join(tmpdir(), "r28-explore-"));
  made.push(root);
  symlinkSync(path.join(PROJECT, "node_modules"), path.join(root, "node_modules"));
  write(root, "index.html", "<!doctype html><p>Vitals</p>\n");
  write(root, "design-canvas/settings.json", JSON.stringify({ appUrl: base, clock: "2026-11-16T09:41:00", pictureScale: 1 }));
  const explore = (extra = []) => run(toolArgs("explore.mjs", root, ["--canvas", "lab", "--no-pictures", "--no-tablet", "--no-phone", "--load-seconds", "3", ...extra]), root);

  const first = await explore();
  assert.match(first.output, /^FAIL \/blank\b.*it never finished loading in 3s \(it shows no words\)/m, first.output);
  const generated = JSON.parse(readFileSync(path.join(root, "design-canvas", "generated", "lab.json"), "utf8"));
  const screens = generated.flows.flatMap((flow) => flow.screens);
  const cls = screens.find((one) => /^CLS\b/.test(one.label ?? ""));
  assert.ok(cls, `a state reached by the CLS control: ${JSON.stringify(screens.map((one) => [one.id, one.label]))}`);
  assert.equal(cls.label, "CLS Needs improvement");
  assert.doesNotMatch(cls.id, /\d/, cls.id);
  const ttfb = screens.find((one) => /^TTFB\b/.test(one.label ?? ""));
  assert.ok(ttfb);
  assert.equal(ttfb.label, "TTFB Good");
  for (const one of screens) for (const claim of one.expect ?? []) assert.ok(!momentText(claim), `${one.id} claims the reading "${claim}"`);
  assert.ok(cls.expect.includes("Cumulative Layout Shift"), JSON.stringify(cls.expect));

  const second = await explore();
  assert.match(second.output, /^FAIL \/blank\b/m, "a second blank run still opens it");
  const third = await explore();
  assert.doesNotMatch(third.output, /^FAIL \/blank\b/m, third.output);
  const skipped = third.output.split("\n").filter((line) => line.startsWith("skip /blank"));
  assert.equal(skipped.length, 1, third.output);
  assert.match(skipped[0], /showed no words for its whole wait in the last 2 runs and its code has not changed since/);
  assert.match(skipped[0], /--routes \/blank/);
  assert.match(skipped[0], /--all/);
  /* Still skipped on the run after: the record is kept while the page is not opened. */
  const fourth = await explore();
  assert.match(fourth.output, /^skip \/blank/m, fourth.output);
  /* Named, it is opened again. */
  const named = await explore(["--routes", "/,/blank"]);
  assert.match(named.output, /^FAIL \/blank\b/m, named.output);
});
