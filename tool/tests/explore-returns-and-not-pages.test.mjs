/**
 * Two things the explorer never keeps as states (explore.mjs):
 *  - a press that closes a surface or saves and leaves a page already kept, but for a mark moved or a number changed (a story
 *    watched, a total updated): it leads to that page (`returned-fold`), no second copy of the page;
 *  - an address that answers with a file or with the server's error page: no page, no state, listed in the closing lines.
 * Proved on two small apps served here.
 *
 *   CANVAS_TEST_PROJECT=/path/to/project node --test tool/tests/explore-returns-and-not-pages.test.mjs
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

const serve = async (handler) => {
  const server = http.createServer(handler);
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  servers.push(server);
  return `http://127.0.0.1:${server.address().port}`;
};
const project = (prefix, settings) => {
  const root = mkdtempSync(path.join(tmpdir(), prefix));
  made.push(root);
  symlinkSync(path.join(PROJECT, "node_modules"), path.join(root, "node_modules"));
  write(root, "index.html", "<!doctype html><p>App</p>\n");
  write(root, "design-canvas/settings.json", JSON.stringify(settings));
  return root;
};

/* A phone app with tabs: Trends shows a story's circle, marked until the story is watched; the story's last card closes it. Spend
   opens a sheet whose Save adds to a total and closes it. */
const APP = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Pocket</title>
<style>body{margin:0;font:16px/1.4 sans-serif} main{padding:12px} button{display:block;margin:6px 0}
.new{outline:3px solid #c40} dialog{inset:0;width:auto;height:auto} nav{display:flex;gap:8px}</style></head><body>
<nav role="tablist"><button role="tab" id="t-trends">Trends</button><button role="tab" id="t-spend">Spend</button></nav>
<main id="main"></main><dialog id="sheet" aria-labelledby="sheet-title"></dialog>
<script>
  const S = JSON.parse(localStorage.getItem("pocket") || '{"tab":"Trends","watched":false,"total":40}');
  const save = () => localStorage.setItem("pocket", JSON.stringify(S));
  const el = (tag, text, props = {}) => Object.assign(document.createElement(tag), { textContent: text }, props);
  const sheet = document.getElementById("sheet");
  function story(card) {
    sheet.textContent = "";
    sheet.append(el("h2", "Story", { id: "sheet-title" }));
    const cards = ["You stayed on budget", "You saved for later", "That was your month"];
    sheet.append(el("p", cards[card]));
    sheet.append(el("button", card < cards.length - 1 ? "Next" : "Done", { type: "button", onclick: () => {
      if (card < cards.length - 1) return story(card + 1);
      S.watched = true; save(); sheet.close(); draw();
    } }));
    if (!sheet.open) sheet.showModal();
  }
  function spend() {
    sheet.textContent = "";
    sheet.append(el("h2", "New spending", { id: "sheet-title" }));
    sheet.append(el("p", "Add 5 to this month"));
    sheet.append(el("button", "Save", { type: "button", onclick: () => { S.total += 5; save(); sheet.close(); draw(); } }));
    sheet.showModal();
  }
  function draw() {
    const main = document.getElementById("main"); main.textContent = "";
    document.querySelectorAll("[role=tab]").forEach((tab) => tab.setAttribute("aria-selected", String(tab.textContent === S.tab)));
    main.append(el("h1", S.tab));
    if (S.tab === "Trends") {
      main.append(el("p", "Your months at a glance"));
      main.append(el("p", "Spent this month " + S.total));
      main.append(el("button", "Story", { type: "button", className: S.watched ? "" : "new", ariaLabel: S.watched ? "Story" : "Story, not watched yet", onclick: () => story(0) }));
    } else {
      main.append(el("p", "Spent this month " + S.total));
      main.append(el("button", "Add spending", { type: "button", onclick: spend }));
    }
  }
  document.getElementById("t-trends").onclick = () => { S.tab = "Trends"; save(); draw(); };
  document.getElementById("t-spend").onclick = () => { S.tab = "Spend"; save(); draw(); };
  draw();
</script></body></html>`;

const needsProject = (name, body) =>
  PROJECT && !NO_SKILL_DEPS ? test(name, { timeout: 600_000 }, body) : test(name, { skip: "set CANVAS_TEST_PROJECT to a project that has playwright and esbuild to run this test" }, body);

needsProject("a press that closes a surface or saves back onto a page already kept leads to that page: no copy of it is kept", async () => {
  const base = await serve((request, response) => {
    if (new URL(request.url, "http://x").pathname !== "/") return response.writeHead(404).end();
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(APP);
  });
  const root = project("explore-returns-", { appUrl: base, clock: "2026-11-13T18:40:00", devices: { phone: { touch: true, only: true } }, pictureScale: 1 });
  const explored = await run(process.execPath, toolArgs("explore.mjs", root, ["--canvas", "pocket"]), { cwd: root, env: { ...process.env, ...(process.env.KEEP_DECISIONS ? { CANVAS_EXPLORE_DECISIONS: process.env.KEEP_DECISIONS } : {}) } });
  assert.equal(explored.code, 0, explored.output);
  const out = JSON.parse(readFileSync(path.join(root, "design-canvas/generated/pocket.json"), "utf8"));
  const screens = out.flows.flatMap((flow) => flow.screens).filter((one) => one.device === "phone");
  const list = JSON.stringify(screens.map((one) => [one.id, one.label, one.steps.map((step) => Object.values(step)[0])]));
  const pressed = (name) => screens.filter((one) => one.steps.some((step) => Object.values(step)[0] === name));
  assert.ok(pressed("Story, not watched yet").length > 0 && pressed("Add spending").length > 0, `the story and the sheet are explored: ${list}`);
  /* The page left by the story's last press and by Save is the page already kept, not a state of its own. */
  const pageAfter = (name) => screens.filter((one) => one.steps.at(-1) && Object.values(one.steps.at(-1))[0] === name && !one.surface && one.stateKind !== "dialog");
  assert.deepEqual(pageAfter("Done").map((one) => one.id), [], `no Trends copy after the story: ${list}`);
  assert.deepEqual(pageAfter("Save").map((one) => one.id), [], `no Spend copy after Save: ${list}`);
});

needsProject("an address that answers with the server's error page or with a file is no page: left out and listed at the end", async () => {
  const PAGE = (title, body) => `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title></head><body><h1>${title}</h1>${body}</body></html>`;
  const base = await serve((request, response) => {
    const at = new URL(request.url, "http://x").pathname;
    if (at === "/") return response.writeHead(200, { "content-type": "text/html" }).end(PAGE("Home", '<a href="/about">About</a> <a href="/report.csv">Report</a> <a href="/gone">Old page</a>'));
    if (at === "/about") return response.writeHead(200, { "content-type": "text/html" }).end(PAGE("About", '<a href="/">Home</a>'));
    if (at === "/report.csv") return response.writeHead(200, { "content-type": "text/csv" }).end("month,spent\nJuly,40\n");
    /* What a plain file server answers for a file that is not there. */
    response.writeHead(404, { "content-type": "text/html" }).end(PAGE("Error response", "<p>Error code: 404</p><p>Message: File not found.</p>"));
  });
  const root = project("explore-not-pages-", { appUrl: base, pictureScale: 1 });
  const explored = await run(process.execPath, toolArgs("explore.mjs", root, ["--canvas", "site", "--no-tablet", "--no-phone"]), { cwd: root });
  assert.equal(explored.code, 0, explored.output);
  const out = JSON.parse(readFileSync(path.join(root, "design-canvas/generated/site.json"), "utf8"));
  const routes = [...new Set(out.flows.flatMap((flow) => flow.screens).map((one) => one.route))].sort();
  assert.deepEqual(routes, ["/", "/about"], explored.output);
  assert.ok(!JSON.stringify(out).includes("Error response"), "the server's error page is no state");
  const closing = explored.output.split("\n").find((line) => line.startsWith("not pages, left out:")) ?? "";
  assert.match(closing, /\/gone answers with the server's error 404/, explored.output);
  assert.match(closing, /\/report\.csv (?:answers with a file|is a file to download)/, explored.output);
});
