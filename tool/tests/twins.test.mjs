/**
 * Look-alikes in a one-page phone app (`explore.mjs`): two states are one look when what a person sees differs by data alone
 * (names, amounts, dates), and two looks when an element shows in one and not the other. It proves, on a small ledger app:
 *
 *   - two sheets of one structure whose words differ are not twins: what their same buttons open is reached from each, whichever
 *     a tab met first
 *   - twins: three goal sheets of one look; the goals with a date open an Edit with a date row the main goal's lacks, so that Edit
 *     is reached, once (the second goal's is the same look with other data)
 *   - rows of one list: plain entries are one look, an entry with its note filled in and an entry of money got back are looks of
 *     their own
 *   - a press the tab met with what an earlier press left in the app (a unit switched, then closed) is tried again from a fresh
 *     load, so the sheet kept is the one its steps reach
 *   - a page after a press that saved, differing from one kept by its data alone, is folded; the first notice of its kind stays
 *   - a list reached through another door of the app (the categories from Settings) keeps one of its rows' sheets from there
 *   - a frame the explorer explored with long timers held is listed for the capture to take the same way
 *
 *   CANVAS_TEST_PROJECT=/path/to/project node --test tool/tests/twins.test.mjs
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
async function serve(html) {
  const server = http.createServer((request, response) => {
    if (new URL(request.url, "http://x").pathname !== "/") return response.writeHead(404).end();
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(html);
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  servers.push(server);
  return `http://127.0.0.1:${server.address().port}`;
}

const LEDGER = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Ledger</title>
<style>
  body{margin:0;font:16px/1.4 sans-serif} main{padding:12px 12px 70px} button{display:block;margin:4px 0}
  #bar{position:fixed;left:0;right:0;bottom:0;height:52px;background:#eee;display:flex;gap:8px}
  #top{position:fixed;top:0;right:0}
  .sheet{position:fixed;left:0;right:0;bottom:0;background:#fff;border-top:1px solid #999;padding:12px;max-height:600px;overflow:auto}
  .entry{padding:6px 0;border-bottom:1px solid #ddd} .note{color:#666;margin-left:6px} .plus{color:green}
  .err{color:#b00020} .toast{position:fixed;top:40px;left:20px;background:#333;color:#fff;padding:6px}
</style></head><body>
<button id="top" type="button">Settings</button>
<main id="main"></main>
<nav id="bar"><button type="button" id="t-home">Home</button><button type="button" id="t-hist">History</button></nav>
<section id="sheet" class="sheet" role="dialog" aria-modal="true" aria-labelledby="sheet-title" hidden><div id="sheet-left"></div><h2 id="sheet-title"></h2><div id="sheet-body"></div></section>
<div id="toast" class="toast" role="status" hidden></div>
<script>
  const KEY = "ledger.v1";
  const S = JSON.parse(localStorage.getItem(KEY) || '{"rent":0,"water":0}');
  let unit = "mi";
  const $ = (id) => document.getElementById(id);
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const button = (text, onclick, cls) => { const b = el("button", cls, text); b.type = "button"; b.onclick = onclick; return b; };
  addEventListener("keydown", (e) => { if (e.key === "Escape") close(); });
  function close() { $("sheet").hidden = true; }
  function sheet(title, build, back) {
    $("sheet-title").textContent = title; $("sheet-left").textContent = "";
    if (back) $("sheet-left").append(button(back[0], back[1], "back"));
    const body = $("sheet-body"); body.textContent = ""; build(body); $("sheet").hidden = false;
  }
  function toast(text) { $("toast").textContent = text; $("toast").hidden = false; setTimeout(() => { $("toast").hidden = true; }, 2600); }
  const GOALS = [["Home fund", null], ["Car", "June 2028"], ["Laptop", "May 2027"]];
  function pick(title, after) {
    sheet(title, (b) => { for (const [name] of GOALS.slice(0, 2)) b.append(button(name, () => sheet(title, (c) => c.append(el("p", "q", after(name)))), "pick")); });
  }
  function goal(name, by) {
    sheet(name, (b) => {
      b.append(el("p", "amount", "$1,200 saved"), button("Add money", () => {}), button("Hand over", () => pick("Hand over", (one) => one + " gets what is left")));
      b.append(button("Edit goal", () => sheet("Edit", (e) => {
        e.append(el("label", "field", "Name"));
        if (by) { const row = el("div", "row date"); row.append(el("span", "l", "By "), el("span", "v", by)); e.append(row); e.append(el("p", "hint", "To get there in time: $50 a month")); }
        else e.append(el("p", "main", "Gets what is left"));
      })));
    });
  }
  const CATS = ["Food", "Rent", "Water", "Phone", "Gym", "Books", "Gifts", "Trips", "Pets", "Kids"];
  function categories(back) {
    sheet("Categories", (b) => {
      for (const name of CATS) b.append(button(name + " $10 a month", () => sheet("Edit", (e) => { e.append(el("label", "field", "Name"), el("p", "cat", name)); }, ["Categories", () => categories(back)]), "cat"));
    }, back);
  }
  function home() {
    const main = $("main"); main.textContent = "";
    main.append(el("h1", null, "Ledger"), el("p", "sum", "Rent paid " + S.rent + " times, water " + S.water));
    main.append(button("Units", () => sheet("Units", (b) => { b.append(el("p", "u", "Distance in " + unit), button("Metric", () => { unit = "km"; sheet("Units", (c) => c.append(el("p", "u", "Distance in " + unit), el("p", "set", "Metric is on"))); })); })));
    main.append(button("Trip", () => sheet("Trip", (b) => b.append(el("p", "u", "Distance in " + unit)))));
    for (const [name, by] of GOALS) main.append(button(name, () => goal(name, by), "tile"));
    for (const [name, key] of [["Rent", "rent"], ["Water", "water"]]) main.append(button(name, () => sheet(name, (b) => b.append(button("Pay " + name.toLowerCase(), () => { S[key] += 1; localStorage.setItem(KEY, JSON.stringify(S)); close(); home(); toast(name + " paid"); }))), "bill"));
    main.append(button("Edit categories", () => categories(null)));
    main.append(button("Choose main", () => pick("Main goal", (one) => "Make " + one + " the main goal?")));
  }
  function history() {
    const main = $("main"); main.textContent = ""; main.append(el("h1", null, "History"));
    const list = el("div", "rows");
    const row = (text, note, plus, sub) => {
      const r = el("div", "entry"); r.append(el("span", "t", text));
      if (note) r.append(el("span", "note", note));
      r.append(el("span", plus ? "num plus" : "num", plus ? "+$5.00" : "−$3.00"));
      r.onclick = () => sheet("Entry", (b) => { b.append(el("span", "sub", sub)); const input = el("input", "input"); input.value = note && note !== "Got back" ? note : ""; input.placeholder = "Note"; b.append(input, button("Save", close)); });
      list.append(r);
    };
    for (let n = 1; n <= 12; n += 1) row("Coffee " + n, null, false, "Coffee");
    row("Lunch", "Lunch with Sam", false, "Lunch");
    row("Coffee refund", "Got back", true, "Coffee, got back");
    main.append(list);
  }
  $("top").onclick = () => sheet("Settings", (b) => b.append(button("Categories", () => categories(["Settings", $("top").onclick]))));
  $("t-home").onclick = home; $("t-hist").onclick = history;
  home();
</script></body></html>`;

const needsProject = (name, body) =>
  PROJECT && !NO_SKILL_DEPS ? test(name, { timeout: 600_000 }, body) : test(name, { skip: "set CANVAS_TEST_PROJECT to a project that has playwright and esbuild to run this test" }, body);

needsProject("look-alikes: one look per structure, every real look reached, whichever order the tabs went", async () => {
  const base = await serve(LEDGER);
  const root = mkdtempSync(path.join(tmpdir(), "twins-"));
  made.push(root);
  symlinkSync(path.join(PROJECT, "node_modules"), path.join(root, "node_modules"));
  write(root, "index.html", "<!doctype html><p>Ledger</p>\n");
  write(root, "design-canvas/settings.json", JSON.stringify({ appUrl: base, clock: "2026-11-13T18:40:00", devices: { phone: { touch: true, only: true } }, pictureScale: 1 }));
  const linesFile = path.join(root, "lines.json");
  const explored = await run(process.execPath, toolArgs("explore.mjs", root, ["--canvas", "ledger", "--lanes", "1"]), { cwd: root, env: { ...process.env, CANVAS_EXPLORE_LINES: linesFile, CANVAS_EXPLORE_DECISIONS: path.join(root, "decisions.tsv") } });
  assert.equal(explored.code, 0, explored.output);
  const out = JSON.parse(readFileSync(path.join(root, "design-canvas/generated/ledger.json"), "utf8"));
  const lines = JSON.parse(readFileSync(linesFile, "utf8"));
  const screens = out.flows.flatMap((flow) => flow.screens).filter((one) => one.device === "phone");
  const shows = (one, words) => (lines[one.id] ?? []).some((line) => line.includes(words));
  const steps = (one) => one.steps.map((step) => String(Object.values(step)[0]));
  const list = JSON.stringify(screens.map((one) => [one.id, steps(one), (lines[one.id] ?? []).filter((line) => !line.startsWith("◉ look"))]), null, 1);

  /* Every rule is checked and every miss said at once. */
  const problems = [];
  const check = (ok, why, got) => {
    if (!ok) problems.push(`${why.split("\n")[0]}${got === undefined ? "" : ` (got ${got})`}`);
  };
  /* Twins: the Edit with a date row is reached, once; the main goal's Edit too. */
  const dated = screens.filter((one) => shows(one, "To get there in time"));
  check(dated.length === 1, `one Edit with a date row:\n${list}`, dated.length);
  check(screens.some((one) => shows(one, "Gets what is left")), `the main goal's Edit:\n${list}`);

  /* Rows of one list: a plain entry once, the entry with a note, the entry of money got back. */
  const entries = screens.filter((one) => shows(one, "Entry") && one.steps.length > 0 && steps(one).some((step) => step === "History"));
  const gotBack = entries.filter((one) => shows(one, "got back"));
  check(gotBack.length === 1, `the got-back entry:\n${list}`, gotBack.length);
  const withNote = entries.filter((one) => shows(one, "Lunch"));
  check(withNote.length === 1, `the entry with its note filled in:\n${list}`, withNote.length);
  const plain = entries.filter((one) => shows(one, "Coffee") && !shows(one, "got back"));
  check(plain.length === 1, `plain entries are one look:\n${list}`, plain.length);

  /* The trip sheet as its steps reach it from a fresh load. */
  const trips = screens.filter((one) => steps(one).at(-1) === "Trip");
  check(trips.length === 1, `the trip sheet:\n${list}`, trips.length);
  check(trips.length > 0 && shows(trips[0], "Distance in mi"), `as a fresh load shows it:\n${list}`);

  /* A save that only moved data: one page after paying, the notice of its kind once. */
  const paid = screens.filter((one) => shows(one, " paid") && one.steps.some((step) => /^Pay /.test(String(Object.values(step)[0]))));
  check(paid.length === 1, `one page after a save:\n${list}`, paid.length);

  /* Two sheets of one structure whose words differ are two looks: what their same buttons open is reached from each. */
  check(screens.some((one) => shows(one, "gets what is left")), `the hand-over sheet's goals are pressed:\n${list}`);
  check(screens.some((one) => shows(one, "the main goal?")), `the main goal sheet's goals are pressed:\n${list}`);

  /* The categories from Settings keep one row's Edit. */
  const fromSettings = screens.filter((one) => steps(one)[0] === "Settings" && shows(one, "Edit") && one.steps.length >= 3);
  check(fromSettings.length === 1, `an Edit reached through Settings:\n${list}`, fromSettings.length);

  /* Every state is listed for the capture to take with long timers held. */
  const index = JSON.parse(readFileSync(path.join(root, "design-canvas/rounds/explored/ledger/index.json"), "utf8"));
  for (const one of screens) check((index.held ?? []).includes(one.id), `${one.id} is held for the capture`);
  const decisions = readFileSync(path.join(root, "decisions.tsv"), "utf8");
  assert.deepEqual(problems, [], `${problems.join("\n")}\n${list}\n${decisions}`);
});
