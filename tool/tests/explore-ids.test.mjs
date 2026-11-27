/**
 * The explorer's ids stay with their states from run to run (`explore-ids.mjs`, explore.mjs): a state that existed before keeps
 * its id, whatever order a run meets the states in and whatever was added or reworded since, and a new state never takes an id
 * that once named another one. It proves:
 *
 *   - pure: the matching order (what it shows and its presses, then what it shows, then its presses, then its words numbers
 *     aside; never the label alone), one earlier id per state, fresh ids numbered in the states' own order
 *     after every id the ledger held, and a ledger seeded from the last output
 *   - on a small one-page app explored twice: a sheet added in front of three alike-named sheets, and one sheet's words edited,
 *     leave the three with the ids they had; the added sheet gets an id none of them ever had
 *
 *   CANVAS_TEST_PROJECT=/path/to/project node --test tool/tests/explore-ids.test.mjs
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { markGone, missingFrom, readLedger, recordShapes, seedFrom, stableIds } from "../explore-ids.mjs";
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

/* ------------------------------------------------------------------ pure */

const click = (name) => ({ click: name, role: "button" });
const state = (id, base, key, steps, label = base) => ({ id, base, key, steps, label });

test("an earlier id goes to the same state, matched by what it shows before how it was reached", () => {
  const ledger = { entries: [] };
  const first = stableIds([state("p", "p", "root", []), state("p-edit", "p-edit", "rent sheet", [click("Rent")]), state("p-edit-2", "p-edit", "water sheet", [click("Water")])], { route: "/", ledger });
  assert.deepEqual([...first.values()], ["p", "p-edit", "p-edit-2"]);
  /* Found the other way round, the water sheet reached through another way in: each keeps its id. */
  const second = stableIds([state("p", "p", "root", []), state("p-edit", "p-edit", "water sheet", [click("Other"), click("Water")]), state("p-edit-2", "p-edit", "rent sheet", [click("Rent")])], { route: "/", ledger });
  assert.equal(second.get("p-edit"), "p-edit-2", "the water sheet keeps its id though another way reached it");
  assert.equal(second.get("p-edit-2"), "p-edit", "the rent sheet keeps its id");
});

test("a reworded state keeps its id by its presses, a moved number by its words; a label alone matches nothing", () => {
  const ledger = { entries: [] };
  stableIds([state("a", "a", "s|Note", [click("Water")], "Water"), state("b", "b", "s|Spent 12", [click("Spent")], "Spent"), state("c", "c", "s|Save", [click("Keep")], "Saved")], { route: "/", ledger });
  const again = stableIds([state("x", "a", "s|Memo", [click("Water")], "Water"), state("y", "b", "s|Spent 14", [click("Spend")], "Spent"), state("z", "c", "s|Stored", [click("Store")], "Saved")], { route: "/", ledger });
  assert.equal(again.get("x"), "a", "same presses");
  assert.equal(again.get("y"), "b", "same words with the numbers out");
  assert.equal(again.get("z"), "c-2", "another state of the same label is a new one");
});

test("a new state never takes an id that once named another, and fresh ids follow the states' own order", () => {
  const ledger = { entries: [] };
  stableIds([state("e", "p-edit", "one", [click("A")]), state("e2", "p-edit", "two", [click("B")])], { route: "/", ledger });
  /* The first one is gone this run; a new state of the same words is not given its id. */
  const later = stableIds([state("t2", "p-edit", "zzz new", [click("C")]), state("t1", "p-edit", "two", [click("B")])], { route: "/", ledger });
  assert.equal(later.get("t1"), "p-edit-2");
  assert.equal(later.get("t2"), "p-edit-3", "after every id the ledger held");
  /* Two runs that meet two new states in other orders number them alike. */
  const one = stableIds([state("q1", "n", "k1", [click("B")]), state("q2", "n", "k2", [click("A")])], { route: "/", ledger: { entries: [] } });
  const two = stableIds([state("q2", "n", "k2", [click("A")]), state("q1", "n", "k1", [click("B")])], { route: "/", ledger: { entries: [] } });
  assert.deepEqual(one, two);
  assert.equal(one.get("q2"), "n", "fewest and first presses first");
});

test("each device and page keeps its own ids, and a data state is told from the page by its data rule", () => {
  const ledger = { entries: [] };
  stableIds([state("h", "h", "root", [])], { route: "/", ledger });
  const phone = stableIds([state("h--phone", "h", "root", [])], { route: "/", device: "phone", ledger, idOf: (base) => `${base}--phone` });
  assert.equal(phone.get("h--phone"), "h--phone");
  const data = stableIds([{ ...state("h", "h", "root", []) }, { ...state("h-empty", "h-empty-api", "empty page", []), network: [{ answer: "/api", data: [] }] }], { route: "/", ledger });
  assert.equal(data.get("h"), "h");
  assert.equal(data.get("h-empty"), "h-empty-api");
});

test("an earlier state this run did not reach is listed to press again; a pinned state keeps its id; gone ones are not listed", () => {
  const ledger = { entries: [] };
  stableIds([state("p", "p", "root", []), state("r", "p-history", "rent history", [click("Rent"), click("History")]), state("w", "p-notes", "notes", [click("Notes")])], { route: "/", ledger });
  recordShapes(ledger, { screens: [{ id: "p-history", label: "History", expect: ["Rent payments"] }], edges: [{ from: "p", to: "p-history", label: "Presses History" }] });
  const now = [state("p", "p", "root", []), state("g", "p-history", "gym history", [click("Gym"), click("History")])];
  const missing = missingFrom(now, { route: "/", ledger });
  assert.deepEqual(missing.map((one) => one.id), ["p-notes", "p-history"]);
  assert.deepEqual(missing[1].steps, [click("Rent"), click("History")]);
  assert.equal(missing[1].screen.label, "History");
  assert.equal(missing[1].arrow.from, "p");
  markGone(ledger, ["p-notes"]);
  assert.deepEqual(missingFrom(now, { route: "/", ledger }).map((one) => one.id), ["p-history"]);
  /* Kept again under its id: the new look-alike takes a fresh one, never the pinned id. */
  const ids = stableIds([...now, { ...state("earlier:p-history", "p-history", "rent history", [click("Rent"), click("History")]), pin: "p-history" }], { route: "/", ledger });
  assert.equal(ids.get("earlier:p-history"), "p-history");
  assert.equal(ids.get("g"), "p-history-2");
});

test("with no ledger the last output seeds it, journeys' repeats and the start steps left out", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "explore-ids-"));
  made.push(dir);
  const output = {
    flows: [
      {
        screens: [
          { id: "home", route: "/", steps: [{ waitFor: "css=.ready" }], label: "Home" },
          { id: "home-edit-3", route: "/", steps: [{ waitFor: "css=.ready" }, click("Rent")], label: "Edit" },
          { id: "home-edit-in-x", route: "/", steps: [], repeats: "home-edit-3", label: "Edit" },
        ],
      },
    ],
  };
  assert.equal(seedFrom(output, { readySteps: 1 }).length, 2);
  write(dir, "design-canvas/generated/c.json", JSON.stringify(output));
  const ledger = readLedger(path.join(dir, "design-canvas"), "c", { readySteps: 1 });
  const ids = stableIds([state("t", "home-edit", "rent words", [click("Rent")])], { route: "/", ledger });
  assert.equal(ids.get("t"), "home-edit-3");
});

/* ------------------------------------------------------------------ on a running app */

const run = (command, args, options = {}) =>
  new Promise((resolve) => {
    let output = "";
    const child = spawn(command, args, { ...options, stdio: ["ignore", "pipe", "pipe"] });
    child.stdout.on("data", (chunk) => (output += chunk));
    child.stderr.on("data", (chunk) => (output += chunk));
    child.on("close", (code) => resolve({ code, output }));
  });

/** Three sheets titled alike, each of its own look; `added` puts one more in front, `memo` rewords the water sheet's note. */
const app = ({ added = false, memo = false } = {}) => `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Bills</title>
<style>body{margin:0;font:16px/1.4 sans-serif} main{padding:12px} button{display:block;margin:6px 0}
.sheet{position:fixed;left:0;right:0;bottom:0;background:#fff;border-top:1px solid #999;padding:12px}</style></head><body>
<main id="main"><h1>Bills</h1>
${added ? '<button type="button" onclick="open_(\'gym\')">Gym</button>' : ""}
<button type="button" onclick="open_('rent')">Rent</button>
<button type="button" onclick="open_('water')">Water</button>
<button type="button" onclick="open_('food')">Food</button></main>
<section id="sheet" class="sheet" role="dialog" aria-modal="true" aria-labelledby="t" hidden><h2 id="t">Edit</h2><div id="b"></div></section>
<script>
  const BODY = {
    gym: '<p>Gym membership</p><label><input type="checkbox"> Auto renew</label>',
    rent: '<p>Rent for the flat</p><div class="row"><span>By </span><span>June 2028</span></div>',
    water: '<p>Water bill</p><p class="note">${memo ? "Memo" : "Note"}: paid in cash</p>',
    food: '<p>Food and groceries</p>',
  };
  function open_(name) { document.getElementById("b").innerHTML = BODY[name]; document.getElementById("sheet").hidden = false; }
  addEventListener("keydown", (e) => { if (e.key === "Escape") document.getElementById("sheet").hidden = true; });
</script></body></html>`;

const needsProject = (name, body) =>
  PROJECT && !NO_SKILL_DEPS ? test(name, { timeout: 600_000 }, body) : test(name, { skip: "set CANVAS_TEST_PROJECT to a project that has playwright and esbuild to run this test" }, body);

needsProject("a sheet added in front and a sheet reworded leave every earlier state its id", async () => {
  let html = app();
  const server = http.createServer((request, response) => {
    if (new URL(request.url, "http://x").pathname !== "/") return response.writeHead(404).end();
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(html);
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  servers.push(server);
  const base = `http://127.0.0.1:${server.address().port}`;
  const root = mkdtempSync(path.join(tmpdir(), "explore-ids-"));
  made.push(root);
  symlinkSync(path.join(PROJECT, "node_modules"), path.join(root, "node_modules"));
  write(root, "index.html", "<!doctype html><p>Bills</p>\n");
  write(root, "design-canvas/settings.json", JSON.stringify({ appUrl: base, clock: "2026-11-13T18:40:00", devices: { phone: { touch: true, only: true } }, pictureScale: 1 }));
  const explore = async () => {
    const linesFile = path.join(root, "lines.json");
    const done = await run(process.execPath, toolArgs("explore.mjs", root, ["--canvas", "bills", "--all", "--no-pictures"]), { cwd: root, env: { ...process.env, CANVAS_EXPLORE_LINES: linesFile } });
    assert.equal(done.code, 0, done.output);
    const out = JSON.parse(readFileSync(path.join(root, "design-canvas/generated/bills.json"), "utf8"));
    const lines = JSON.parse(readFileSync(linesFile, "utf8"));
    const screens = out.flows.flatMap((flow) => flow.screens).filter((one) => one.device === "phone");
    /* Each sheet by its own first words. */
    const idOf = (words) => screens.find((one) => (lines[one.id] ?? []).some((line) => line.includes(words)))?.id ?? null;
    return { ids: Object.fromEntries(["Rent for the flat", "Water bill", "Food and groceries", "Gym membership"].map((words) => [words, idOf(words)])), all: screens.map((one) => one.id) };
  };
  const first = await explore();
  for (const words of ["Rent for the flat", "Water bill", "Food and groceries"]) assert.ok(first.ids[words], `${words} kept on the first run: ${first.all}`);
  html = app({ added: true, memo: true });
  const second = await explore();
  const problems = [];
  for (const words of ["Rent for the flat", "Water bill", "Food and groceries"])
    if (second.ids[words] !== first.ids[words]) problems.push(`${words}: ${first.ids[words]} became ${second.ids[words]}`);
  if (!second.ids["Gym membership"]) problems.push("the added sheet was not kept");
  else if (first.all.includes(second.ids["Gym membership"])) problems.push(`the added sheet took ${second.ids["Gym membership"]}, an id another state had`);
  assert.deepEqual(problems, [], `first ${JSON.stringify(first.ids)} second ${JSON.stringify(second.ids)}`);
});
