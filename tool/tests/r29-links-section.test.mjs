/**
 * Every page a section's menu leads to is explored (explore.mjs): an app whose record pages share a side menu of links to the
 * record's sub-pages (each `<a href role="button">`, more than eight of them, outside the page's main area, after many controls of
 * the page's own). Proved on a small app served here:
 *
 *   - every sub-page the menu links to is explored, whatever the link's role, and however many controls the page has
 *   - a button with no address that sends the visitor to another page queues that page
 *   - records of one template are still explored once (`/sites/<id>` for every site)
 *
 *   CANVAS_TEST_PROJECT=/path/to/project node --test tool/tests/r29-links-section.test.mjs
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFileSync, symlinkSync } from "node:fs";
import http from "node:http";
import path from "node:path";
import { after, test } from "node:test";

import { scratch, write } from "./explore-start-helpers.mjs";
import { NO_SKILL_DEPS, toolArgs } from "./skill-tools.mjs";

const PROJECT = process.env.CANVAS_TEST_PROJECT;
const servers = [];
after(async () => {
  for (const server of servers) await new Promise((done) => server.close(done));
});
const run = (command, args, options = {}) =>
  new Promise((resolve) => {
    let output = "";
    const child = spawn(command, args, { ...options, stdio: ["ignore", "pipe", "pipe"] });
    child.stdout.on("data", (chunk) => (output += chunk));
    child.stderr.on("data", (chunk) => (output += chunk));
    child.on("close", (code) => resolve({ code, output }));
  });

const SITES = ["33333333-0000-4000-8000-000000000001", "33333333-0000-4000-8000-000000000002", "33333333-0000-4000-8000-000000000003"];
const SECTIONS = [
  ["Traffic", ["", "events", "sessions", "realtime", "performance", "compare", "breakdown"]],
  ["Behavior", ["goals", "funnels", "journeys", "retention"]],
  ["Growth", ["replays", "segments", "cohorts"]],
];
const SUBPAGES = SECTIONS.flatMap(([, items]) => items).filter(Boolean);
const titleOf = (sub) => (sub ? sub[0].toUpperCase() + sub.slice(1) : "Overview");

const PAGE = (title, aside, main) => `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title>
<style>body{margin:0;display:flex;font:15px/1.4 sans-serif} aside{width:220px;padding:8px} main{flex:1;padding:12px}
aside a{display:block;padding:4px 8px} button{margin:4px}</style></head><body><aside>${aside}</aside><main>${main}</main></body></html>`;

const sectionMenu = (site) =>
  `<a href="/sites" role="button">Back</a>` +
  SECTIONS.map(
    ([label, items]) =>
      `<div class="section"><div class="label"><b>${label}</b></div>${items
        .map((sub) => `<a href="/sites/${site}${sub ? `/${sub}` : ""}" role="button"><div class="row"><span>${titleOf(sub)}</span></div></a>`)
        .join("")}</div>`,
  ).join("");

/* Many controls of the page's own: what a busy dashboard offers before its frame's. */
const busyMain = (title) =>
  `<header><h1>${title}</h1><button type="button" id="to-report" onclick="location.href=location.pathname + '/report'">Make a report</button></header>` +
  `<p>The ${title.toLowerCase()} of this site</p><div class="panels">` +
  Array.from({ length: 36 }, (_, n) => `<button type="button" onclick="this.nextElementSibling.hidden=!this.nextElementSibling.hidden">Panel ${n + 1}</button><span hidden>Opened panel ${n + 1}</span>`).join("") +
  `</div>`;

const appServer = () =>
  serve((request, response) => {
    const at = new URL(request.url, "http://x").pathname;
    const html = (text) => response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(text);
    if (at === "/") return response.writeHead(302, { location: "/sites" }).end();
    if (at === "/sites") return html(PAGE("Sites", `<a href="/sites">Sites</a>`, `<h1>Sites</h1>${SITES.map((id, n) => `<p><a href="/sites/${id}">Site ${n + 1}</a></p>`).join("")}`));
    const match = /^\/sites\/([0-9a-f-]{36})(?:\/([a-z]+))?$/.exec(at);
    if (match && SITES.includes(match[1])) {
      const sub = match[2] ?? "";
      if (sub === "report") return html(PAGE("Report", sectionMenu(match[1]), `<h1>Report</h1><p>A report made for this site</p>`));
      if (sub && !SUBPAGES.includes(sub)) return response.writeHead(404, { "content-type": "text/plain" }).end("not found");
      return html(PAGE(titleOf(sub), sectionMenu(match[1]), sub === "" ? busyMain("Overview") : `<h1>${titleOf(sub)}</h1><p>The ${sub} of this site</p>`));
    }
    response.writeHead(404, { "content-type": "text/plain" }).end("not found");
  });

const serve = async (handler) => {
  const server = http.createServer(handler);
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  servers.push(server);
  return `http://127.0.0.1:${server.address().port}`;
};

const needsProject = (name, body) =>
  PROJECT && !NO_SKILL_DEPS ? test(name, { timeout: 600_000 }, body) : test(name, { skip: "set CANVAS_TEST_PROJECT to a project that has playwright and esbuild to run this test" }, body);

const sectionRun = (caps) => async () => {
  const base = await appServer();
  const root = scratch("r29-links");
  symlinkSync(path.join(PROJECT, "node_modules"), path.join(root, "node_modules"));
  write(root, "index.html", "<!doctype html><p>App</p>\n");
  write(root, "design-canvas/settings.json", JSON.stringify({ appUrl: base, pictureScale: 1 }));
  const explored = await run(process.execPath, toolArgs("explore.mjs", root, ["--canvas", "sites", "--no-tablet", "--no-phone", ...caps]), { cwd: root, env: { ...process.env, ...(process.env.KEEP_DECISIONS ? { CANVAS_EXPLORE_DECISIONS: process.env.KEEP_DECISIONS } : {}) } });
  assert.equal(explored.code, 0, explored.output);
  const out = JSON.parse(readFileSync(path.join(root, "design-canvas/generated/sites.json"), "utf8"));
  const routes = new Set(out.flows.flatMap((flow) => flow.screens).map((one) => one.route));
  const subOf = (route) => {
    const match = /^\/sites\/[0-9a-f-]{36}(?:\/([a-z]+))?$/.exec(route);
    return match ? (match[1] ?? "") : null;
  };
  const found = new Set([...routes].map(subOf).filter((one) => one !== null));
  const missing = SUBPAGES.filter((sub) => !found.has(sub));
  assert.deepEqual(missing, [], `every sub-page the section menu links to is explored; explored: ${[...routes].sort().join(", ")}\n${explored.output}`);
  assert.ok(found.has("report"), `the page a button sends the visitor to is explored: ${[...routes].sort().join(", ")}`);
  /* One page per template: one site's overview stands for every site's, one site's sessions for every site's. */
  for (const sub of ["", ...SUBPAGES, "report"]) {
    const records = [...routes].filter((route) => subOf(route) === sub);
    assert.ok(records.length <= 1, `records of one template are explored once: ${records.join(", ")}`);
  }
};

/* A page's caps given (as a multi-page app explores), and a plain app's own (one page taken as the whole app). */
needsProject("a section menu of role=button links, page caps: every sub-page is explored, a press that navigates queues its page, records count once", sectionRun(["--presses", "30"]));
needsProject("a section menu of role=button links, the app's caps: every sub-page is explored, a press that navigates queues its page, records count once", sectionRun([]));

needsProject("a long list of record links takes one place under the cap on pages found: a page linked after it is still explored", async () => {
  const ITEMS = Array.from({ length: 20 }, (_, n) => `44444444-0000-4000-8000-${String(n + 1).padStart(12, "0")}`);
  const PLAIN = (title, main) => `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title></head><body><main><h1>${title}</h1>${main}</main></body></html>`;
  const base = await serve((request, response) => {
    const at = new URL(request.url, "http://x").pathname;
    const html = (text) => response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(text);
    if (at === "/") return html(PLAIN("Items", `<ul>${ITEMS.map((id, n) => `<li><a href="/items/${id}">Item ${n + 1}</a></li>`).join("")}</ul><p><a href="/about">About</a></p>`));
    if (at === "/about") return html(PLAIN("About", `<p>What this app is for</p><a href="/">Items</a>`));
    const item = /^\/items\/([0-9a-f-]{36})$/.exec(at);
    if (item && ITEMS.includes(item[1])) return html(PLAIN(`Item ${ITEMS.indexOf(item[1]) + 1}`, `<p>One item</p><a href="/">Items</a>`));
    response.writeHead(404, { "content-type": "text/plain" }).end("not found");
  });
  const root = scratch("r29-links-cap");
  symlinkSync(path.join(PROJECT, "node_modules"), path.join(root, "node_modules"));
  write(root, "index.html", "<!doctype html><p>App</p>\n");
  write(root, "design-canvas/settings.json", JSON.stringify({ appUrl: base, pictureScale: 1 }));
  const explored = await run(process.execPath, toolArgs("explore.mjs", root, ["--canvas", "items", "--no-tablet", "--no-phone", "--presses", "30", "--pages", "4"]), { cwd: root });
  assert.equal(explored.code, 0, explored.output);
  const out = JSON.parse(readFileSync(path.join(root, "design-canvas/generated/items.json"), "utf8"));
  const routes = [...new Set(out.flows.flatMap((flow) => flow.screens).map((one) => one.route))].sort();
  assert.ok(routes.includes("/about"), `the page linked after the list is explored: ${routes.join(", ")}\n${explored.output}`);
  assert.equal(routes.filter((route) => route.startsWith("/items/")).length, 1, `one item stands for every item: ${routes.join(", ")}`);
});
