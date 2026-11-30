/**
 * An exploration round goes on without the frames refused for a reason that is not the option's code (the check could not reach
 * today's screen), names them in one line and records them for the next round, and still captures the rest; an option refused
 * for its own code still fails the round.
 *
 * Runs whole rounds (install, option check, capture, check): run it alone. Needs the skill's own packages (`NO_SKILL_DEPS`).
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import net from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

import { withBeside, withGo, withReferences, withPlans } from "./plan-fixture.mjs";
import { NO_SKILL_DEPS } from "./skill-tools.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const TOOL = path.join(HERE, "..");
const FIXTURE = path.join(HERE, "fixtures", "option-bypass", "app");
const made = [];
const servers = [];
let root = null;
after(() => {
  if (root) spawnSync(process.execPath, [path.join(TOOL, "serve.mjs"), "--stop", "--project", root], { encoding: "utf8" });
  for (const one of servers) one.kill();
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

const freePort = () =>
  new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });

/** A static server of the app's folder, as `python3 -m http.server` would serve it. */
async function serve(dir, port) {
  const code = `require("node:http").createServer((q, s) => { const u = decodeURIComponent(q.url.split("?")[0]); const f = require("node:path").join(process.cwd(), u === "/" ? "index.html" : u); const t = { ".js": "text/javascript", ".css": "text/css", ".html": "text/html" }[require("node:path").extname(f)] || "application/octet-stream"; require("node:fs").readFile(f, (e, b) => { s.writeHead(e ? 404 : 200, { "content-type": t }); s.end(b); }); }).listen(${port}, "127.0.0.1");`;
  const child = spawn(process.execPath, ["-e", code], { cwd: dir, stdio: "ignore" });
  servers.push(child);
  for (let tries = 0; tries < 50; tries += 1) {
    const up = await new Promise((resolve) => {
      const socket = net.connect(port, "127.0.0.1", () => {
        socket.destroy();
        resolve(true);
      });
      socket.on("error", () => resolve(false));
    });
    if (up) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("the test's server did not start");
}

/* The product's own ledger look: the budget screen as tables, switched by the app's `window.__canvasApp.look`. */
const LOOKS_JS = `${readFileSync(path.join(FIXTURE, "app.js"), "utf8")}
var lookName = "";
function ledgerHtml() {
  var head = '<section class="ledger-sum"><span class="l">Left this month</span> <b class="num">' + month.left + '</b> <span class="s">' + month.spent + '</span> <button type="button" class="pill">' + month.over + "</button></section>";
  var rows = month.groups.map(function (group) {
    return '<table class="ledger"><caption>' + group.title + " " + group.tail + "</caption>" + group.rows.map(function (row) {
      return '<tr><th scope="row"><button type="button" class="ledger-row">' + row[0] + "</button></th><td>" + row[1] + "</td><td>" + row[2] + "</td></tr>";
    }).join("") + "</table>";
  }).join("");
  var saved = '<table class="ledger"><caption>Set aside $1,750</caption>' + month.saved.map(function (one) { return '<tr><th scope="row"><button type="button" class="ledger-row">' + one[0] + "</button></th><td>" + one[1] + "</td></tr>"; }).join("") + "</table>";
  return head + rows + saved + '<button type="button" class="link center">Edit the plan</button>';
}
function drawBudget() {
  document.getElementById("main").innerHTML = lookName === "ledger" ? ledgerHtml() : budgetHtml();
}
window.__canvasApp.look = function (name) {
  lookName = name;
  document.documentElement.setAttribute("data-look", name);
  drawBudget();
};
`;
const LOOKS_CSS = `${readFileSync(path.join(FIXTURE, "app.css"), "utf8")}
/* The near look: today's screen in other colors. */
.look-near { background: #fffbe6; }
/* The ledger look, built into the product. */
.ledger-sum { display: flex; flex-wrap: wrap; gap: 8px; align-items: baseline; }
.ledger { width: 100%; border-collapse: collapse; }
.ledger caption { text-align: left; font-weight: 700; padding: 8px 0; }
.ledger td, .ledger th { border-top: 1px solid var(--line); padding: 8px 4px; text-align: left; }
.ledger-row { border: 0; background: none; font: inherit; padding: 0; }
`;
const NEAR = `export const option = { label: "Today's screen, other colors", note: "Today's screen in other colors" };
export const replace = "inside";
export const states = {
  default: ({ el }) => {
    const look = document.createElement("div");
    look.className = "look-near";
    look.append(...el.childNodes);
    return look;
  },
};
`;
const LEDGER = `export const option = { label: "Categories in one table", note: "Every category in one table" };
export const look = "ledger";
export const replace = "inside";
export const states = {
  default: ({ el, app }) => {
    app.look("ledger");
    const drawn = document.createDocumentFragment();
    drawn.append(...el.childNodes);
    return drawn;
  },
};
`;
const question = (id, extra) => ({
  id,
  surface: id === "budget" ? "Budget" : "Wrapped",
  title: "How Does the Plan Read?",
  note: "The month's plan by category",
  asked: "a really different direction for the screen, with every number and action kept",
  cases: [],
  options: 1,
  device: "phone",
  viewport: { w: 390, h: 844 },
  today: { route: "/", fullPage: true },
  slot: "index.html:14",
  at: "css=#main.budget",
  reuse: [],
  states: [{ id: "default", label: id === "budget" ? "This Month" : "This Year", source: "app.js:43", fullPage: true }],
  plan: [{ answers: "The screen as one direction" }],
  ...extra,
});
const MAP = {
  canvas: "home",
  kind: "restructure",
  title: "Ledger",
  note: "One direction for two screens",
  round: 1,
  /* The second screen's steps press a tab today's screen does not have, so the option check cannot reach it: no fault of the option. */
  questions: [question("budget"), question("wrapped", { today: { route: "/", fullPage: true, steps: [{ click: "Nowhere at all", role: "tab" }] } })],
};

const round = () => spawnSync(process.execPath, [path.join(TOOL, "explore-round.mjs"), "--canvas", "home", "--project", root], { cwd: root, encoding: "utf8", timeout: 540_000, env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" } });

test("a round goes on without the frames the check could not judge for a reason outside the option's code, and says which", { skip: NO_SKILL_DEPS }, async () => {
  root = realpathSync(mkdtempSync(path.join(tmpdir(), "explore-leftout-")));
  made.push(root);
  cpSync(FIXTURE, root, { recursive: true });
  writeFileSync(path.join(root, "app.js"), LOOKS_JS);
  writeFileSync(path.join(root, "app.css"), LOOKS_CSS);
  const port = await freePort();
  await serve(root, port);
  for (const id of ["budget", "wrapped"]) mkdirSync(path.join(root, "design-canvas", "project", "explore", "home", id), { recursive: true });
  writeFileSync(path.join(root, "design-canvas", "settings.json"), JSON.stringify({ stack: "plain", appUrl: `http://localhost:${port}`, clock: "2026-03-14T10:00:00" }));
  writeFileSync(path.join(root, "design-canvas", "project", "explore", "home", "map.json"), JSON.stringify(withPlans(MAP, root), null, 2));
  withGo(root, "home");
  withReferences(root, "home");
  for (const id of ["budget", "wrapped"]) writeFileSync(path.join(root, "design-canvas", "project", "explore", "home", id, "1-look.js"), LEDGER);
  withBeside(root, "home");
  const ran = round();
  const said = `${ran.stdout}\n${ran.stderr}`;
  assert.doesNotMatch(said, /cannot be built/, said);
  assert.match(said, /left out of this round, a fault of the canvas's tools and not of the options' code: wrapped-1-look[^\n]*could not reach today's screen/, said);
  assert.doesNotMatch(said.match(/left out of this round[^\n]*/)[0], /budget-1-look/, "the other screen's option is photographed");
  assert.notEqual(ran.status, 1, said);
  const refused = JSON.parse(readFileSync(path.join(root, "design-canvas", "rounds", "explore-home.refused.json"), "utf8"));
  assert.ok(refused.frames.some((id) => id.startsWith("wrapped-1-look")), JSON.stringify(refused));
});
