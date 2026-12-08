/**
 * A fresh load forgets what the page it left still had on its way (`forgetLeftBehind` in explore.mjs). The browser does not
 * always say that a request ended: a document request whose connection the app's server reset (a small static server under a
 * burst of tabs) can stay "in flight" for good, and before this every later load and press in that tab sat out the full data
 * wait for it (three seconds each), so a run took up to four or five times as long.
 *
 * Proved on a small one-page app explored three times: as it is, with the browser losing the end of one tab's second document
 * request, and with it losing the end of the first data read on that page. The lost end is simulated
 * (`r37-xhost-lost-event.mjs`, loaded before the explorer), since a real reset leaks only now and then. Neither run waits on what
 * was lost past the page that made it, and both keep the same states as the first run.
 *
 *   CANVAS_TEST_PROJECT=/path/to/project node --test tool/tests/r37-xhost.test.mjs
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { after, test } from "node:test";

import { NO_SKILL_DEPS, SKILL, toolArgs } from "./skill-tools.mjs";

const PROJECT = process.env.CANVAS_TEST_PROJECT;
const SCRATCH = path.join(SKILL, ".work");
const LOST_EVENT = path.join(path.dirname(fileURLToPath(import.meta.url)), "r37-xhost-lost-event.mjs");
const made = [];
const servers = [];
after(async () => {
  for (const server of servers) {
    server.closeAllConnections?.();
    await new Promise((done) => server.close(done));
  }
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

const APP = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Jars</title>
<style>body{margin:0;font:16px/1.4 sans-serif} main{padding:12px} button{display:block;margin:6px 0}
.sheet{position:fixed;left:0;right:0;bottom:0;background:#fff;border-top:1px solid #999;padding:12px}</style></head><body>
<main><h1>Jars</h1><p id="total">Loading</p>
<div id="jars"></div></main>
<section id="sheet" class="sheet" role="dialog" aria-modal="true" aria-labelledby="sheet-title" hidden><h2 id="sheet-title"></h2><div id="sheet-body"></div></section>
<script>
  const $ = (id) => document.getElementById(id);
  const button = (text, onclick) => { const b = document.createElement("button"); b.type = "button"; b.textContent = text; b.onclick = onclick; return b; };
  const para = (text) => { const p = document.createElement("p"); p.textContent = text; return p; };
  function sheet(title, build) { $("sheet-title").textContent = title; const body = $("sheet-body"); body.textContent = ""; build(body); $("sheet").hidden = false; }
  addEventListener("keydown", (e) => { if (e.key === "Escape") $("sheet").hidden = true; });
  fetch("/total").then((r) => r.json()).then((d) => { $("total").textContent = "In all jars " + d.total; });
  for (const name of ["Food", "Trips", "Gifts", "Books", "Garden", "Music"]) {
    const low = name.toLowerCase();
    $("jars").append(button(name + " jar", () => sheet(name + " jar", (b) => b.append(para("Saved for " + low),
      button("Top up", () => sheet("Top up " + low, (c) => c.append(button("Ten", () => sheet(name + " up by ten", (d) => d.append(para("Ten more in " + low)))), button("Twenty", () => sheet(name + " up by twenty", (d) => d.append(para("Twenty more in " + low))))))),
      button("Rename", () => sheet("Rename " + low, (c) => c.append(para("Pick a new name")))),
      button("History", () => sheet(name + " history", (c) => c.append(para("Three top ups this month"))))))));
  }
</script></body></html>`;

const needsProject = (name, body) =>
  PROJECT && !NO_SKILL_DEPS ? test(name, { timeout: 900_000 }, body) : test(name, { skip: "set CANVAS_TEST_PROJECT to a project that has playwright and esbuild to run this test" }, body);

const serve = async () => {
  const server = http.createServer((request, response) => {
    const at = new URL(request.url, "http://x").pathname;
    if (at === "/") return response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(APP);
    if (at === "/total") return response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ total: "$420" }));
    return response.writeHead(404).end();
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  servers.push(server);
  return `http://127.0.0.1:${server.address().port}`;
};
const project = (base) => {
  mkdirSync(SCRATCH, { recursive: true });
  const root = mkdtempSync(path.join(SCRATCH, "r37-xhost-"));
  made.push(root);
  symlinkSync(path.join(PROJECT, "node_modules"), path.join(root, "node_modules"));
  write(root, "index.html", "<!doctype html><p>Jars</p>\n");
  write(root, "design-canvas/settings.json", JSON.stringify({ appUrl: base, clock: "2026-12-08T09:41:00", devices: { phone: { touch: true, only: true } }, pictureScale: 1 }));
  return root;
};
const explore = async ({ lose = null } = {}) => {
  const root = project(await serve());
  const decisions = path.join(root, "decisions.tsv");
  const explored = await run(process.execPath, [...(lose ? ["--import", LOST_EVENT] : []), ...toolArgs("explore.mjs", root, ["--canvas", "jars", "--no-pictures"])], {
    cwd: root,
    env: { ...process.env, CANVAS_EXPLORE_DECISIONS: decisions, ...(lose ? { R37_LOSE: lose } : {}) },
  });
  assert.equal(explored.code, 0, explored.output);
  const out = JSON.parse(readFileSync(path.join(root, "design-canvas/generated/jars.json"), "utf8"));
  const states = out.flows
    .flatMap((flow) => flow.screens)
    .map((one) => `${one.id} ${JSON.stringify(one.steps)}`)
    .sort();
  const phases = explored.output.split("\n").filter((line) => line.startsWith("time by phase") || line.startsWith("explored ")).join("; ");
  const data = /\bdata (\d+)s \((\d+)\)/.exec(phases);
  return { output: explored.output, states, phases, dataSeconds: data ? Number(data[1]) : 0, lines: readFileSync(decisions, "utf8").split("\n") };
};

needsProject("a load forgets what the browser never said had ended: no data waits on it, the same states", async (t) => {
  const plain = await explore();
  t.diagnostic(`as it is: ${plain.phases}`);
  /* On an ordinary run only a load's own document, already in, is ever dropped: nothing of a page left behind. */
  const count = (lines, tag) => lines.filter((line) => line.split("\t")[1] === tag).length;
  t.diagnostic(`as it is: ${count(plain.lines, "forgot-own")} load(s) dropped their own document once in, ${count(plain.lines, "forgot")} request(s) left behind forgotten`);
  assert.equal(count(plain.lines, "forgot"), 0, plain.lines.filter((line) => line.includes("\tforgot\t")).join("\n"));
  for (const lose of ["document", "data"]) {
    const lost = await explore({ lose });
    t.diagnostic(`${lose} end lost: ${lost.phases}`);
    const told = /lost-event helper: the end of (\S+) is never told/.exec(lost.output);
    assert.ok(told, `the helper lost one ${lose} request's end:\n${lost.output.slice(-2000)}`);
    assert.match(told[1], lose === "document" ? /^http:\/\/127\.0\.0\.1:\d+\/$/ : /\/total$/);
    /* Only the load that made it may wait on it: once a later load has its document, nothing waits on it any more. */
    const waited = lost.lines.filter((line) => line.includes("\tin-flight\t"));
    assert.ok(waited.length <= (lose === "data" ? 1 : 0), `data waits that ended with it still counted:\n${waited.join("\n")}`);
    if (lose === "data") assert.ok(lost.lines.some((line) => line.endsWith(`\tforgot\tfetch ${told[1]}`)), `the next load forgets it:\n${lost.lines.filter((line) => /forgot|in-flight/.test(line)).join("\n")}`);
    /* The load that made a lost data read, and a press on that same page, wait on it as on any read still on its way: no more. */
    assert.ok(lost.dataSeconds <= plain.dataSeconds + (lose === "data" ? 7 : 3), `no more data waits than the run as it is:\n${plain.phases}\n${lost.phases}`);
    /* Every state the run as it is found, this run finds too, by the same presses. */
    assert.deepEqual(lost.states, plain.states);
  }
});
