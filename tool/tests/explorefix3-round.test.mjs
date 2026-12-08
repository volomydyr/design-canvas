/**
 * A whole round on a plain HTML app (no design system of its own, so each direction is a completely new design):
 *   1. an option in the product's own look is refused for keeping today's visual world, and words drawn in the color behind them
 *      and a word broken mid-word are refused too, each line naming the option's file;
 *   2. an option with a new structure and a visual world of its own is captured into a canvas that has a screen of its own with a
 *      stale claim: the round's preflight reads that screen as a note (`--only`), the round writes the screen's sheet and stops at
 *      ROUND CAPTURED until what was seen is written;
 *   3. once the lines are written after the sheet, `explore-map.mjs --seen` makes the round ready.
 *
 * Runs whole rounds (option check, capture, check): run it alone. Needs the skill's own packages (`NO_SKILL_DEPS`).
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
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

/* Two looks built into the product: the budget as one ledger table in the product's own look (with two faults), and the same
   ledger in a night look of its own (its own typeface, page color and accent). */
const LOOKS_JS = `${readFileSync(path.join(FIXTURE, "app.js"), "utf8")}
var lookName = "";
function ledgerHtml(faults) {
  var head = '<section class="ledger-sum"><span class="l">Left this month</span> <b class="num">' + month.left + '</b> <span class="s">' + month.spent + '</span> <button type="button" class="pill">' + month.over + "</button></section>";
  var marks = faults ? '<p class="ghost">Updated this morning</p><b class="narrow">Subscriptions</b>' : "";
  var rows = month.groups.map(function (group) {
    return '<table class="ledger"><caption>' + group.title + " " + group.tail + "</caption>" + group.rows.map(function (row) {
      return '<tr><th scope="row"><button type="button" class="ledger-row">' + row[0] + "</button></th><td>" + row[1] + "</td><td>" + row[2] + "</td></tr>";
    }).join("") + "</table>";
  }).join("");
  var saved = '<table class="ledger"><caption>Set aside $1,750</caption>' + month.saved.map(function (one) { return '<tr><th scope="row"><button type="button" class="ledger-row">' + one[0] + "</button></th><td>" + one[1] + "</td></tr>"; }).join("") + "</table>";
  return head + marks + rows + saved + '<button type="button" class="link center">Edit the plan</button>';
}
function drawBudget() {
  document.getElementById("main").innerHTML = lookName ? ledgerHtml(lookName === "ledger") : budgetHtml();
}
window.__canvasApp.look = function (name) {
  lookName = name;
  document.documentElement.setAttribute("data-look", name);
  drawBudget();
};
`;
const LOOKS_CSS = `${readFileSync(path.join(FIXTURE, "app.css"), "utf8")}
.ledger-sum { display: flex; flex-wrap: wrap; gap: 8px; align-items: baseline; }
.ledger { width: 100%; border-collapse: collapse; }
.ledger caption { text-align: left; font-weight: 700; padding: 8px 0; }
.ledger td, .ledger th { border-top: 1px solid var(--line); padding: 8px 4px; text-align: left; }
.ledger-row { border: 0; background: none; font: inherit; color: inherit; padding: 0; }
.ghost { color: #ffffff; margin: 0; }
.narrow { display: block; width: 44px; word-break: break-all; }
html[data-look="night"] body { background: #15131c; color: #ece9f5; font-family: Georgia, "Times New Roman", serif; }
html[data-look="night"] .num { font-size: 56px; color: #c4b5fd; }
html[data-look="night"] .ledger td, html[data-look="night"] .ledger th { border-top-color: #34304a; }
html[data-look="night"] .pill { background: #2d2640; color: #ddd3ff; border-radius: 0; }
html[data-look="night"] .link, html[data-look="night"] .tab.on { color: #a78bfa; }
html[data-look="night"] .tabs { background: #1d1a26; box-shadow: none; }
html[data-look="night"] .tab { color: #b9b3c9; }
html[data-look="night"] .bar-month { color: #a89aa2; }
`;
const optionFile = (label, look) => `export const option = { label: "${label}", note: "Every category in one table" };
export const look = "${look}";
export const replace = "inside";
export const states = {
  default: ({ el, app }) => {
    app.look("${look}");
    const drawn = document.createDocumentFragment();
    drawn.append(...el.childNodes);
    return drawn;
  },
};
`;
const MAP = {
  canvas: "home",
  title: "Ledger",
  note: "One direction for the budget screen",
  round: 1,
  questions: [
    {
      id: "budget",
      surface: "Budget",
      title: "How Does the Plan Read?",
      note: "The month's plan by category",
      asked: "a direction for the budget screen, with every number and action kept",
      cases: [],
      options: 1,
      device: "phone",
      viewport: { w: 390, h: 844 },
      today: { route: "/", fullPage: true },
      slot: "index.html:14",
      at: "css=#main.budget",
      reuse: [],
      states: [{ id: "default", label: "This Month", source: "app.js:43", fullPage: true }],
      plan: [{ answers: "The budget as one direction" }],
    },
  ],
};

const env = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
const round = () => spawnSync(process.execPath, [path.join(TOOL, "explore-round.mjs"), "--canvas", "home", "--project", root], { cwd: root, encoding: "utf8", timeout: 540_000, env });
const seen = () => spawnSync(process.execPath, [path.join(TOOL, "explore-map.mjs"), "--canvas", "home", "--seen", "--project", root], { cwd: root, encoding: "utf8", timeout: 60_000, env });
const OPTION = "design-canvas/project/explore/home/budget/1-look.js";

test("a new design in the product's look is refused; one with its own world is captured, its sheet written, and ready once seen", { skip: NO_SKILL_DEPS }, async (t) => {
  const tell = (said) => said.split("\n").filter((line) => /directions:|visual world|nobody can read|breaks a word|outside --only|drawn alike|shares |the sheets|ROUND /.test(line)).forEach((line) => t.diagnostic(line.trim()));
  root = realpathSync(mkdtempSync(path.join(tmpdir(), "explorefix3-round-")));
  made.push(root);
  cpSync(FIXTURE, root, { recursive: true });
  writeFileSync(path.join(root, "app.js"), LOOKS_JS);
  writeFileSync(path.join(root, "app.css"), LOOKS_CSS);
  const port = await freePort();
  await serve(root, port);
  const canvasDir = path.join(root, "design-canvas");
  mkdirSync(path.join(canvasDir, "project", "explore", "home", "budget"), { recursive: true });
  mkdirSync(path.join(canvasDir, "project", "canvases"), { recursive: true });
  writeFileSync(path.join(canvasDir, "settings.json"), JSON.stringify({ stack: "plain", appUrl: `http://localhost:${port}`, clock: "2026-03-14T10:00:00" }));
  writeFileSync(path.join(canvasDir, "project", "explore", "home", "map.json"), JSON.stringify(withPlans(MAP, root), null, 2));
  withGo(root, "home");
  withReferences(root, "home");
  /* The canvas's own screen, outside the exploration, photographed from an older app.js and claiming words that app.js no longer has. */
  writeFileSync(
    path.join(canvasDir, "project", "canvases", "home.ts"),
    `export const HomeCanvas = { title: "Home", viewport: { w: 390, h: 844 }, flows: [{ id: "home", title: "Home", edges: [], screens: [{ id: "history", label: "History", route: "/", expect: ["Spent in February"] }] }] };\n`,
  );
  writeFileSync(path.join(canvasDir, "project", "flows.ts"), 'import { HomeCanvas } from "./canvases/home";\n\nexport const CANVASES = {\n  home: HomeCanvas,\n};\n');
  mkdirSync(path.join(canvasDir, "shots", "home"), { recursive: true });
  cpSync(path.join(HERE, "fixtures", "device-records", "shot.png"), path.join(canvasDir, "shots", "home", "history.png"));
  writeFileSync(path.join(canvasDir, "shots", "home", "manifest.json"), JSON.stringify({ shots: [{ screenId: "history", file: "history.png", w: 390, h: 844, stamp: { sources: { "app.js": "0000000000000000" } } }] }));
  const option = path.join(root, OPTION);

  /* 1. The product's own look, with two faults. */
  writeFileSync(option, optionFile("Categories in one table", "ledger"));
  withBeside(root, "home");
  const first = round();
  const firstSaid = `${first.stdout}\n${first.stderr}`;
  tell(firstSaid);
  assert.equal(first.status, 1, firstSaid);
  assert.match(firstSaid, /directions: Each direction is a completely new design, with its own structure and its own type, colors, icons and containers: nothing in the ask says otherwise, and the product has no design system of its own/, firstSaid);
  const quoted = OPTION.replace(/[./]/g, (c) => `\\${c}`);
  assert.match(firstSaid, new RegExp(`${quoted}: Budget in option 1 \\(Categories in one table\\) keeps today's visual world: the heading typeface \\(-apple-system\\), the text typeface \\(-apple-system\\).*\\. A new design brings its own type, colors, icons and containers, after its reference\\.`), firstSaid);
  assert.match(firstSaid, new RegExp(`${quoted}: Budget in option 1 \\(Categories in one table\\) draws words in the color of what is behind them, so nobody can read them: "Updated this morning"\\.`), firstSaid);
  assert.match(firstSaid, new RegExp(`${quoted}: Budget in option 1 \\(Categories in one table\\) breaks a word across two lines: "Subscriptions"\\.`), firstSaid);
  assert.match(first.stdout.trim().split("\n").at(-1), /^ROUND FAIL/, firstSaid);

  /* 2. The night look: a new structure in a world of its own. */
  writeFileSync(option, optionFile("Budget in a night look", "night"));
  const second = round();
  const secondSaid = `${second.stdout}\n${second.stderr}`;
  tell(secondSaid);
  assert.doesNotMatch(secondSaid, /keeps today's visual world|nobody can read them|breaks a word/, secondSaid);
  assert.match(secondSaid, /1 frame\(s\) outside --only hold words whose sources changed since their pictures/, secondSaid);
  assert.doesNotMatch(secondSaid, /outside --only: history/, "a frame the round did not touch is not named in its notes");
  assert.match(secondSaid, /the sheets, one per screen, today beside every option: design-canvas\/rounds\/home\/sheets\/budget\.png/, secondSaid);
  assert.ok(existsSync(path.join(canvasDir, "rounds", "home", "sheets", "budget.png")), "the sheet is written");
  assert.match(secondSaid, /Budget in option 1 \(Budget in a night look\): no line in design-canvas\/project\/explore\/home\/seen\.json|nothing is written in design-canvas\/project\/explore\/home\/seen\.json yet/, secondSaid);
  assert.equal(second.status, 3, secondSaid);
  assert.match(second.stdout.trim().split("\n").at(-1), /^ROUND CAPTURED: look at design-canvas\/rounds\/home\/sheets\/budget\.png/, secondSaid);

  /* 3. What a person sees first, and how the structure differs, written after the sheet. */
  writeFileSync(
    path.join(canvasDir, "project", "explore", "home", "seen.json"),
    JSON.stringify({ "budget/1-look": { first: "A huge violet amount left this month on a near black page", differs: "Every category sits in one ruled table per group instead of rounded cards, with the saved amounts as rows too" } }),
  );
  const ready = seen();
  const readySaid = `${ready.stdout}\n${ready.stderr}`;
  tell(readySaid);
  assert.equal(ready.status, 0, readySaid);
  assert.match(ready.stdout.trim().split("\n").at(-1), /^ROUND READY FOR REVIEW \(1 option\(s\) looked at on their sheets; check: /, readySaid);
  /* Finished by the seen step, the round is published: the reviewer's canvas now holds the exploration. */
  const published = JSON.parse(readFileSync(path.join(canvasDir, "rounds", "_passed", "home", "index.json"), "utf8"));
  assert.ok((published.declaration?.explorations ?? []).length > 0, "the published canvas holds the exploration once the round is seen");
});
