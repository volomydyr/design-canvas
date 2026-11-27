/**
 * The small apps explore-repeat.test.mjs explores twice, each answering after random delays so an exploration's tabs come back in
 * another order every run: `multiPageApp`, four pages that share a header with an account menu, each with tabs inside the page,
 * a filter dialog, a list whose rows open look-alike sheets and two data reads; and `multiPageProject`, a throwaway project whose
 * route files name those four pages.
 */
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";

const FOUR = { "/": "Home", "/trips": "Trips", "/people": "People", "/settings": "Settings" };
/** The pages of an app of `count` pages: the four above, then areas named by number, each a page of its own. */
const pagesOf = (count) => ({ ...FOUR, ...Object.fromEntries(Array.from({ length: Math.max(0, count - 4) }, (_, at) => [`/area-${at + 1}`, `Area ${at + 1}`])) });
let PAGES = FOUR;
const ROWS = ["North", "South", "East", "West", "Harbor", "Hill", "River", "Lake", "Field", "Forest"];
const wait = () => 10 + Math.floor(Math.random() * 240);

const page = (route) => `<!doctype html><html><head><meta charset="utf-8"><title>${PAGES[route]} | Atlas</title>
<style>
  body{margin:0;font:16px/1.4 sans-serif} header{display:flex;gap:12px;padding:8px;background:#eee} main{padding:12px}
  button{display:block;margin:4px 0} nav a{margin-right:8px} [role=menu]{position:absolute;top:40px;right:8px;background:#fff;border:1px solid #999}
  .dialog{position:fixed;left:40px;right:40px;top:60px;background:#fff;border:1px solid #999;padding:12px}
</style></head><body>
<header><nav>${Object.entries(PAGES).map(([href, name]) => `<a href="${href}">${name}</a>`).join("")}</nav>
<button id="acct" type="button" aria-haspopup="menu">Account</button>
<div id="acct-menu" role="menu" hidden><button type="button" role="menuitem" id="m-profile">Profile</button><button type="button" role="menuitem" id="m-help">Help</button></div></header>
<main><h1>${PAGES[route]}</h1>
<div role="tablist"><button type="button" role="tab" aria-selected="true" id="t1">Overview</button><button type="button" role="tab" aria-selected="false" id="t2">Recent</button><button type="button" role="tab" aria-selected="false" id="t3">Archive</button></div>
<section id="panel"><p>Overview of ${PAGES[route]}</p></section>
<button type="button" id="filter">Filter</button>
<div class="rows">${ROWS.map((name) => `<button type="button" class="row">${name} ${PAGES[route]}</button>`).join("")}</div>
<p id="stats">Counting</p><ul id="items"></ul></main>
<div id="dialog" class="dialog" role="dialog" aria-modal="true" aria-labelledby="d-title" hidden><h2 id="d-title"></h2><div id="d-body"></div></div>
<script>
  const $ = (id) => document.getElementById(id);
  const later = (run) => setTimeout(run, 20 + Math.floor(Math.random() * 220));
  const close = () => { $("dialog").hidden = true; $("acct-menu").hidden = true; };
  addEventListener("keydown", (e) => { if (e.key === "Escape") close(); });
  const button = (text, onclick) => { const b = document.createElement("button"); b.type = "button"; b.textContent = text; b.onclick = onclick; return b; };
  function dialog(title, build) {
    later(() => { $("d-title").textContent = title; const body = $("d-body"); body.textContent = ""; build(body); $("dialog").hidden = false; $("acct-menu").hidden = true; });
  }
  $("acct").onclick = () => later(() => { $("acct-menu").hidden = false; });
  $("m-profile").onclick = () => dialog("Profile", (b) => { b.append("Signed in as Sam Lee", button("Close", close)); });
  $("m-help").onclick = () => dialog("Help", (b) => { b.append("Ask a question", button("Close", close)); });
  const PANELS = { t1: "Overview of ${PAGES[route]}", t2: "Recent changes in ${PAGES[route]}", t3: "Archived ${PAGES[route]}" };
  for (const id of ["t1", "t2", "t3"]) $(id).onclick = () => later(() => {
    for (const other of ["t1", "t2", "t3"]) $(other).setAttribute("aria-selected", String(other === id));
    $("panel").innerHTML = "<p>" + PANELS[id] + "</p>";
  });
  $("filter").onclick = () => dialog("Filter ${PAGES[route]}", (b) => {
    const box = document.createElement("label"); const input = document.createElement("input"); input.type = "checkbox"; box.append(input, " Only mine");
    b.append(box, button("Apply", close), button("Close", close));
  });
  for (const row of document.querySelectorAll(".row")) row.onclick = () => dialog("Item details", (b) => {
    b.append(row.textContent, button("Edit item", () => dialog("Edit item", (c) => { c.append("Name: " + row.textContent, button("Close", close)); })), button("Close", close));
  });
  fetch("/api/stats").then((r) => r.json()).then((d) => { $("stats").textContent = d.rows.length ? d.rows.length + " places counted" : "Nothing counted yet"; });
  fetch("/api/items").then((r) => r.json()).then((d) => { $("items").innerHTML = d.items.length ? d.items.map((one) => "<li>" + one + "</li>").join("") : "<li>No items yet</li>"; });
</script></body></html>`;

/** Serve the pages (four, or `pages` of them) and their two data reads, each answer after a random moment. Returns `{ server, base }`. */
export async function multiPageApp({ pages = 4 } = {}) {
  PAGES = pagesOf(pages);
  const server = http.createServer((request, response) => {
    const at = new URL(request.url, "http://x").pathname;
    const json = (body) => setTimeout(() => response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(body)), wait());
    if (at === "/api/stats") return json({ rows: ["a", "b", "c"] });
    if (at === "/api/items") return json({ items: ["Map", "Compass", "Lamp"] });
    if (!PAGES[at]) return response.writeHead(404).end();
    setTimeout(() => response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(page(at)), wait());
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  return { server, base: `http://127.0.0.1:${server.address().port}` };
}

/** A throwaway project for `base`: route files for the pages (four, or `pages`), the settings, node_modules linked from `modules`. Returns its root. */
export function multiPageProject(base, modules, parent = tmpdir(), { pages = 4 } = {}) {
  const root = mkdtempSync(path.join(parent, "explore-repeat-pages-"));
  const write = (rel, text) => {
    mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    writeFileSync(path.join(root, rel), text);
  };
  symlinkSync(modules, path.join(root, "node_modules"));
  for (const route of Object.keys(pagesOf(pages))) write(`pages/${route === "/" ? "index" : route.slice(1)}.js`, "export default function Page() {\n  return null;\n}\n");
  write("design-canvas/settings.json", JSON.stringify({ appUrl: base }));
  return root;
}
