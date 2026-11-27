/**
 * Two explorations of an unchanged one-page app keep the same states, under the same ids, reached by the same steps
 * (`drainOrdered` in explore.mjs): what a run keeps never depends on which of its tabs was faster. It proves, on a small jar app
 * whose server and sheets answer after a random delay, so the tabs finish in another order every run:
 *
 *   - rows of one list whose sheets look alike (only one of them is kept, and always the same one)
 *   - twins: three goals' sheets of one look, whose Edit differs by a date row
 *   - a keypad, a picture picker whose choices lead back to the sheet they came from, a list reached through a second door
 *   - a confirmation of erasing everything, answered once, that leads to the app's first run
 *
 * Two fresh explorations (no earlier run on record) give the same output, and exploring the first one's project again keeps it.
 * The same holds for an app of four pages (`multiPageApp` in repeat-apps.mjs) that share a header with an account menu, each with
 * tabs inside the page, a filter dialog, a list whose rows open look-alike sheets and two data reads, all answering after random
 * delays.
 *
 *   CANVAS_TEST_PROJECT=/path/to/project node --test tool/tests/explore-repeat.test.mjs
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { multiPageApp, multiPageProject } from "./repeat-apps.mjs";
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

/* Every sheet fills after a random moment, as a busy app does, so each run's tabs come back in another order. */
const JAR = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Jar</title>
<style>
  body{margin:0;font:16px/1.4 sans-serif} main{padding:12px 12px 70px} button{display:block;margin:4px 0}
  #top{position:fixed;top:0;right:0}
  .sheet{position:fixed;left:0;right:0;bottom:0;background:#fff;border-top:1px solid #999;padding:12px;max-height:600px;overflow:auto}
  .row{display:flex;gap:6px} .err{color:#b00020}
</style></head><body>
<button id="top" type="button">Settings</button>
<main id="main"></main>
<section id="sheet" class="sheet" role="dialog" aria-modal="true" aria-labelledby="sheet-title" hidden><div id="sheet-left"></div><h2 id="sheet-title"></h2><div id="sheet-body"></div></section>
<script>
  const $ = (id) => document.getElementById(id);
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const button = (text, onclick, cls) => { const b = el("button", cls, text); b.type = "button"; b.onclick = onclick; return b; };
  const later = (run) => setTimeout(run, 20 + Math.floor(Math.random() * 220));
  addEventListener("keydown", (e) => { if (e.key === "Escape") close(); });
  function close() { $("sheet").hidden = true; }
  function sheet(title, build, back) {
    later(() => {
      $("sheet-title").textContent = title; $("sheet-left").textContent = "";
      if (back) $("sheet-left").append(button(back[0], back[1], "back"));
      const body = $("sheet-body"); body.textContent = ""; build(body); $("sheet").hidden = false;
    });
  }
  let first = false;
  const CATS = [["Food", 40], ["Rent", 900], ["Water", 30], ["Phone", 20], ["Gym", 35], ["Books", 15], ["Gifts", 25], ["Trips", 60], ["Pets", 45], ["Kids", 80]];
  const GOALS = [["Car", "June 2028"], ["Trip", "May 2027"], ["Fund", null]];
  const PICTURES = ["🍎", "🚗", "🏠", "🎁", "📚", "🐶", "🎮", "✈️", "💊", "☕", "🛒", "🎵"];
  function edit(name, back) {
    sheet("Edit", (e) => {
      e.append(el("label", "field", "Name"), el("p", "cat", name));
      e.append(button("Remove", () => sheet("Remove " + name + "?", (c) => { c.append(el("p", "q", "What was spent stays in the history")); c.append(button("Remove", close), button("Keep", close)); })));
    }, back);
  }
  function categories(back) {
    sheet("Categories", (b) => { for (const [name, n] of CATS) b.append(button(name + " $" + n + " a month", () => edit(name, ["Categories", () => categories(back)]), "cat")); }, back);
  }
  function keypad(goal) {
    let typed = "";
    const draw = () => sheet("Add money", (b) => {
      b.append(el("p", "shown", typed ? "$" + typed : "Type an amount"));
      const keys = el("div", "keys");
      for (const d of "123456789") keys.append(button(d, () => { typed += d; draw(); }, "key"));
      b.append(keys, button("Done", close));
      if (typed.length > 2) b.append(el("p", "err", "That is more than " + goal + " needs"));
    });
    draw();
  }
  function goal(name, by) {
    sheet(name, (b) => {
      b.append(el("p", "amount", "$1,200 saved"), button("Add money", () => keypad(name)));
      b.append(button("Edit goal", () => sheet("Edit", (e) => {
        e.append(el("label", "field", "Name"));
        if (by) { const row = el("div", "row date"); row.append(el("span", "l", "By "), el("span", "v", by)); e.append(row); }
        else e.append(el("p", "main", "Gets what is left"));
      })));
    });
  }
  function picker(chosen) {
    sheet("Change picture", (b) => { for (const one of PICTURES) b.append(button("Use " + one, () => fresh(one), "pic")); });
  }
  function fresh(chosen) {
    sheet("New category", (b) => {
      b.append(el("p", "pic", chosen), button("Change picture", () => picker(chosen)));
      b.append(button("Save", () => sheet("New category", (c) => { c.append(el("p", "pic", chosen), el("p", "err", "Give it a name")); })));
    });
  }
  function home() {
    const main = $("main"); main.textContent = "";
    if (first) {
      main.append(el("h1", null, "Welcome to Jar"), button("Start with example categories", () => { first = false; home(); }));
      return;
    }
    main.append(el("h1", null, "Jar"), el("p", "sum", "Spent $120 of $400"));
    const cats = el("section", "cats"); cats.append(el("h2", null, "Everyday"));
    const rows = el("div", "rows");
    for (const [name, n] of CATS) rows.append(button(name + " $" + n + " a month", () => edit(name, null), "cat"));
    cats.append(rows); main.append(cats);
    const goals = el("section", "goals"); goals.append(el("h2", null, "Goals"));
    for (const [name, by] of GOALS) goals.append(button(name, () => goal(name, by), "tile"));
    main.append(goals, button("New category", () => fresh("🍎")));
  }
  $("top").onclick = () => sheet("Settings", (b) => {
    b.append(button("Categories", () => categories(["Settings", $("top").onclick])));
    b.append(button("Erase everything on this device", () => sheet("Erase everything?", (c) => {
      c.append(el("p", "q", "Every category and goal goes"), button("Erase everything", () => { first = true; close(); home(); }), button("Cancel", close));
    })));
  });
  home();
</script></body></html>`;

const needsProject = (name, body) =>
  PROJECT && !NO_SKILL_DEPS ? test(name, { timeout: 1_500_000 }, body) : test(name, { skip: "set CANVAS_TEST_PROJECT to a project that has playwright and esbuild to run this test" }, body);

/** What an exploration wrote, as the canvas will read it: every frame and every arrow, in order, the run's time left out. */
const shapeOf = (root, slug = "jar") => {
  const out = JSON.parse(readFileSync(path.join(root, `design-canvas/generated/${slug}.json`), "utf8"));
  return JSON.stringify({ flows: out.flows, kinds: out.kinds }, null, 1);
};
/** The lines where two outputs part, at most `most` of them. */
const partsWhere = (a, b, most = 12) => {
  const one = a.split("\n");
  const two = b.split("\n");
  const out = [];
  for (let at = 0; at < Math.max(one.length, two.length) && out.length < most; at += 1) if (one[at] !== two[at]) out.push(`line ${at + 1}: ${one[at] ?? "(none)"} | ${two[at] ?? "(none)"}`);
  return out;
};

needsProject("two explorations of an unchanged app keep the same states, ids and steps, whichever tab is faster", async () => {
  /* The page itself answers after a random moment too. */
  const server = http.createServer((request, response) => {
    if (new URL(request.url, "http://x").pathname !== "/") return response.writeHead(404).end();
    setTimeout(() => response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(JAR), Math.floor(Math.random() * 250));
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  servers.push(server);
  const base = `http://127.0.0.1:${server.address().port}`;
  const project = () => {
    const root = mkdtempSync(path.join(tmpdir(), "explore-repeat-"));
    made.push(root);
    symlinkSync(path.join(PROJECT, "node_modules"), path.join(root, "node_modules"));
    write(root, "index.html", "<!doctype html><p>Jar</p>\n");
    write(root, "design-canvas/settings.json", JSON.stringify({ appUrl: base, clock: "2026-11-13T18:40:00", devices: { phone: { touch: true, only: true } }, pictureScale: 1 }));
    return root;
  };
  const explore = async (root) => {
    const done = await run(process.execPath, toolArgs("explore.mjs", root, ["--canvas", "jar", "--all", "--no-pictures"]), { cwd: root, env: process.env });
    assert.equal(done.code, 0, done.output);
    return shapeOf(root);
  };
  const one = project();
  const two = project();
  const first = await explore(one);
  const screens = JSON.parse(first).flows.flatMap((flow) => flow.screens);
  /* The run reached what the app holds: the rows' sheet, a goal's Edit with its date, the keypad, the picker and the first run. */
  for (const words of ["Edit", "Add money", "Change picture", "Erase everything?"]) assert.ok(screens.some((screen) => screen.label === words || screen.surface === words), `${words} kept: ${screens.map((screen) => screen.label).join(", ")}`);
  assert.ok(screens.some((screen) => screen.firstRun), `the first run kept: ${screens.map((screen) => screen.id).join(", ")}`);
  assert.ok(screens.length >= 20, `${screens.length} states`);
  const second = await explore(two);
  assert.deepEqual(partsWhere(first, second), [], "a second fresh exploration keeps the same states, ids and steps");
  const again = await explore(one);
  assert.deepEqual(partsWhere(first, again), [], "exploring the same project again keeps the same states, ids and steps");
});

needsProject("two explorations of an unchanged app of four pages keep the same states, ids and steps", async () => {
  const { server, base } = await multiPageApp();
  servers.push(server);
  const project = () => {
    const root = multiPageProject(base, path.join(PROJECT, "node_modules"));
    made.push(root);
    return root;
  };
  const explore = async (root) => {
    const done = await run(process.execPath, toolArgs("explore.mjs", root, ["--canvas", "atlas", "--all"]), { cwd: root, env: process.env });
    assert.equal(done.code, 0, done.output);
    return shapeOf(root, "atlas");
  };
  const one = project();
  const first = await explore(one);
  const screens = JSON.parse(first).flows.flatMap((flow) => flow.screens);
  /* Every page, its tabs, its dialog, a row's sheet and the shared menu were reached. */
  for (const route of ["/", "/trips", "/people", "/settings"]) assert.ok(screens.some((screen) => screen.route === route), `${route} explored: ${screens.map((screen) => screen.id).join(", ")}`);
  for (const words of ["Item details", "Profile", "Recent"]) assert.ok(screens.some((screen) => screen.label.includes(words) || screen.surface === words), `${words} kept: ${screens.map((screen) => screen.label).join(", ")}`);
  const second = await explore(project());
  assert.deepEqual(partsWhere(first, second), [], "a second fresh exploration keeps the same states, ids and steps");
  const again = await explore(one);
  assert.deepEqual(partsWhere(first, again), [], "exploring the same project again keeps the same states, ids and steps");
});
