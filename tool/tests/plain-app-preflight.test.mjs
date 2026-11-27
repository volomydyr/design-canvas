/**
 * The preflight on a plain web app (no package.json, the pages served from public/, built from src/ by a small script), the way
 * snap leaves its canvas: what the round's preflight must accept on a canvas the explorer wrote and the check passed, and what it
 * must still refuse.
 *
 *   node --test tool/tests/plain-app-preflight.test.mjs
 *
 *   1. The explorer's own arrows. A press the explorer recorded with no origin (its control is outside the picture of the frame it
 *      leaves, below a sheet's fold) is accepted, as the check accepts it; a press written by hand still names its control.
 *   2. Untouched claims after a style edit. The page (public/index.html) loads its script by `<script src>`, and the script
 *      builds the screens: words joined with `+`, a label and its marker as a builder's children, a heading uppercased by the
 *      stylesheet, a year from the clock. A color changed in that script leaves every claim where it was, so none is stale; a
 *      label reworded in the same file still is.
 *
 * No browser and no server: the fixture's stamps are built the way `capture.mjs` builds them.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { filesReachedFrom } from "../closure.mjs";
import { OPTION_REGISTRY } from "../explore-map.mjs";
import { globalInputs } from "../live-pass.mjs";
import { PINS_FILE } from "../pin-stamp.mjs";
import { loadProjectTexts, staleClaims } from "../preflight-rules.mjs";
import { declStamp, fileStamp } from "../recapture.mjs";
import { TOOL } from "./skill-tools.mjs";

const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
const write = (root, rel, text) => {
  mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  writeFileSync(path.join(root, rel), text);
};

const PAGE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Pocket</title>
<link rel="stylesheet" href="/app.css?v=3">
</head>
<body>
<header><h1>Pocket</h1><p>Your money this month</p></header>
<main id="main"></main>
<script src="/app.js?v=3"></script>
</body>
</html>
`;
const SCRIPT = `var COLORS = { everyday: '#8FBDBE', fixed: '#C9A86A' };
var main = document.getElementById('main');
function h(tag, attrs, kids) {
  var el = document.createElement(tag);
  if (attrs && attrs.text) el.textContent = attrs.text;
  if (attrs && attrs.class) el.className = attrs.class;
  (kids || []).forEach(function (kid) { if (kid) el.appendChild(typeof kid === 'string' ? document.createTextNode(kid) : kid); });
  return el;
}
function usd(n) { return '$' + Math.round(n); }
function req() { return h('span', { class: 'req', text: '*' }); }
function draw(cat, st, n) {
  main.appendChild(h('h2', { text: 'Backup' }));
  main.appendChild(h('button', { text: 'Copy backup' }));
  main.appendChild(h('span', { class: 'eyebrow', text: 'Saved so far' }));
  main.appendChild(h('label', { class: 'label' }, ['Name', req()]));
  main.appendChild(h('p', { text: usd(cat.balance) + ' left' + (cat.group === 'everyday' ? ' this month' : '') + (cat.monthly > 0 ? ' of ' + usd(cat.monthly) : '') }));
  main.appendChild(h('h3', { text: 'Remove ' + cat.name + '?' }));
  main.appendChild(h('p', { text: n + ' selected' }));
  main.appendChild(h('button', { text: st.mode === 'extra' ? 'Add to ' + cat.name : 'Distribute' }));
  main.appendChild(h('p', { class: 'dot', style: 'background:' + COLORS.everyday }));
  main.appendChild(h('small', { text: String(new Date().getFullYear()) }));
}
draw({ name: 'Vacation', balance: 18, monthly: 45, group: 'everyday' }, { mode: 'extra' }, 1);
`;
const STYLE = ".eyebrow { text-transform: uppercase; }\n.dot { width: 8px; height: 8px; }\n";
/* The demo data the build seeds a copy with: dates and names, in a file no page loads. */
const DEMO = "export const SEED = { saved: '2026-11-13', categories: ['Vacation', 'Savings'] };\n";

const CLAIMS = [
  "Pocket",
  "Your money this month",
  "Backup",
  "Copy backup",
  "SAVED SO FAR",
  "Name*",
  "$18 left this month of $45",
  "Remove Vacation?",
  "1 selected",
  "Add to Vacation",
  "2026",
];

/** A screen as snap writes it for a plain app: the served page is its source. */
const screen = (id, extra = {}) => ({ id, label: id, route: "/", kind: "Pocket", source: ["public/index.html"], ...extra });

/** A canvas that spreads the explorer's output (`generated/main.json`), as snap's own declaration does, and adds `handFlows`. */
const canvasFile = (handFlows = []) =>
  `import explored from "../../generated/main.json";\n` +
  `export const MainCanvas = { title: "Pocket", flows: [...explored.flows, ...${JSON.stringify(handFlows)}] };\n`;

/** The declaration in the served shape, as the preflight reads it. */
const dump = (root) => {
  const run = spawnSync(process.execPath, [path.join(TOOL, "dump-screens.mjs"), "--canvas", "main", "--project", root], { encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  return JSON.parse(run.stdout);
};

/** A shot as `capture.mjs` writes it: every file the frame's sources reach, hashed, its declaration stamp, every claim met. */
const shotOf = (root, one, declaration) => ({
  screenId: one.id,
  capturedAt: "2026-11-13T18:40:00Z",
  hash: `h-${one.id}`,
  claims: (one.expect ?? []).map((claim) => ({ claim, met: true })),
  stamp: {
    decl: declStamp(one, declaration),
    sources: Object.fromEntries(
      filesReachedFrom([...(one.source ?? []), ...globalInputs(root)], root, { stopAt: [PINS_FILE, OPTION_REGISTRY] })
        .filter((rel) => !rel.startsWith("design-canvas/core/"))
        .map((rel) => [rel, fileStamp(root, rel)]),
    ),
  },
});

/** The plain app, explored and captured: `flows` is what the explorer wrote, `handFlows` what was added by hand. */
function captured({ flows, handFlows = [] }) {
  const root = mkdtempSync(path.join(tmpdir(), "canvas-plain-preflight-"));
  made.push(root);
  write(root, "build.py", "print('built')\n");
  write(root, "src/pocket.html", `${PAGE}\n<!-- the source the build splits -->\n`);
  write(root, "public/index.html", PAGE);
  write(root, "public/app.js", SCRIPT);
  write(root, "public/app.css", STYLE);
  write(root, "demo/seed.mjs", DEMO);
  write(root, "design-canvas/settings.json", JSON.stringify({ prepare: "python3 build.py", prepareWatch: ["src"], clock: "2026-11-13T18:40:00" }));
  write(root, "design-canvas/project/system-later.txt", "later\n");
  write(root, "design-canvas/generated/main.json", JSON.stringify({ generatedAt: "2026-11-13T18:40:00Z", pages: ["/"], kinds: [], flows }, null, 2));
  write(root, "design-canvas/project/canvases/main.ts", canvasFile(handFlows));
  write(root, "design-canvas/project/flows.ts", 'import { MainCanvas } from "./canvases/main";\n\nexport const CANVASES = {\n  main: MainCanvas,\n};\n');
  const declaration = dump(root);
  write(root, "design-canvas/shots/main/manifest.json", JSON.stringify({ shots: declaration.screens.map((one) => shotOf(root, one, declaration)) }, null, 2));
  return root;
}

const preflight = (root, args = []) =>
  spawnSync(process.execPath, [path.join(TOOL, "preflight.mjs"), "--canvas", "main", ...args, "--project", root], { encoding: "utf8", timeout: 60_000 });

/** The stale-claims judge as the preflight calls it, on the fixture as it is on disk now. */
const judge = (root) => {
  const declaration = dump(root);
  const shots = JSON.parse(readFileSync(path.join(root, "design-canvas/shots/main/manifest.json"), "utf8")).shots;
  const texts = loadProjectTexts(root, []);
  return staleClaims({ root, screens: declaration.screens, declaration, shots, texts, hashOf: (rel) => fileStamp(root, rel) });
};

const lines = (out, pattern) => out.split("\n").filter((line) => pattern.test(line));

test("the explorer's press with no origin passes the preflight, as the check passes it; a press written by hand still names its control", () => {
  const flows = [
    {
      id: "page-home",
      title: "Pocket",
      screens: [
        screen("home", { expect: ["Pocket"] }),
        screen("home-categories", { steps: [{ click: "Edit categories", role: "button" }], expect: ["Pocket"] }),
        screen("home-main-goal", { steps: [{ click: "Edit categories", role: "button" }, { scroll: "Change main", role: "button" }, { click: "Change main", role: "button" }], expect: ["Pocket"] }),
      ],
      edges: [
        { from: "home", to: "home-categories", label: "Presses Edit categories", origin: "Edit categories" },
        /* Below the sheet's fold in the frame it leaves: the explorer could not place it in that picture. */
        { from: "home-categories", to: "home-main-goal", label: "Presses Change main" },
      ],
    },
  ];
  const handFlows = [
    {
      id: "by-hand",
      title: "By hand",
      screens: [screen("hand-a", { route: "/#/a", expect: ["Pocket"] }), screen("hand-b", { steps: [{ click: "Backup" }], expect: ["Backup"] })],
      edges: [{ from: "hand-a", to: "hand-b", label: "Presses Backup" }],
    },
  ];
  const root = captured({ flows, handFlows });
  const run = preflight(root);
  const out = run.stdout + run.stderr;
  const noOrigin = lines(out, /is a press with no origin/);
  assert.deepEqual(
    noOrigin.map((line) => line.trim().replace(/ \(.*$/, "")),
    ["- by-hand: edge hand-a → hand-b"],
    `only the hand-written press is refused:\n${out}`,
  );
  assert.match(out, /declaration \.+ 1 problem\(s\)/, out);

  /* The same press written by hand into the explorer's flow is no longer the explorer's: refused. */
  const edited = captured({ flows: [{ ...flows[0], edges: [flows[0].edges[0], { ...flows[0].edges[1], label: "Presses Change the main goal" }] }] });
  write(edited, "design-canvas/generated/main.json", JSON.stringify({ generatedAt: "2026-11-13T18:40:00Z", pages: ["/"], kinds: [], flows }, null, 2));
  write(
    edited,
    "design-canvas/project/canvases/main.ts",
    `import explored from "../../generated/main.json";\nconst [home] = explored.flows;\n` +
      `export const MainCanvas = { title: "Pocket", flows: [{ ...home, edges: [home.edges[0], { ...home.edges[1], label: "Presses Change the main goal" }] }] };\n`,
  );
  const again = preflight(edited);
  assert.match(again.stdout + again.stderr, /page-home: edge home-categories → home-main-goal \("Presses Change the main goal"\) is a press with no origin/, again.stdout + again.stderr);
});

test("a color changed in a plain app's script leaves its untouched claims current; a label reworded in the same script is stale", () => {
  const flows = [{ id: "page-home", title: "Pocket", screens: [screen("home", { expect: CLAIMS })], edges: [] }];
  const root = captured({ flows });
  /* The style edit: one color in the script, rebuilt into public/. */
  write(root, "public/app.js", SCRIPT.replace("everyday: '#8FBDBE'", "everyday: '#E07A5F'"));
  const found = judge(root);
  assert.deepEqual([...found.changed.keys()], ["home"], "the script changed, so the frame is judged on its current strings");
  assert.deepEqual(
    found.stale.filter((one) => !one.caseOnly && !(one.closest === null && one.elsewhere === null)).map((one) => one.claim),
    [],
    `no claim of the untouched copy is stale:\n${found.stale.map((one) => JSON.stringify(one)).join("\n")}`,
  );
  const run = preflight(root);
  const out = run.stdout + run.stderr;
  assert.equal(run.status, 0, out);
  assert.match(out, /PREFLIGHT PASS/, out);
  assert.doesNotMatch(out, /which its code no longer reaches/, out);

  /* A real rewording in the same file: the old label is in none of the frame's current strings. */
  write(root, "public/app.js", SCRIPT.replace("everyday: '#8FBDBE'", "everyday: '#E07A5F'").replace("'Copy backup'", "'Copy the backup'"));
  const reworded = preflight(root);
  const said = reworded.stdout + reworded.stderr;
  assert.equal(reworded.status, 1, said);
  assert.match(said, /home: "Copy backup" is in none of its current strings, and its sources changed since its picture \(closest current string: "Copy the backup"\)/, said);
  assert.match(said, /claims \.+ 1 problem\(s\)/, said);
});
