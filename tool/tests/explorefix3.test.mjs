/**
 * The thinking before and after a round: what a direction is (direction-kind.mjs), the plans' references and differences
 * (explore-map.mjs `planProblems`), and what the agent writes after looking at each screen's sheet (`seenProblems`), with the
 * sheet page itself (contact-sheet.mjs `screenSheetHtml`).
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { designSystemOf, directionKind, kindProblems } from "../direction-kind.mjs";
import * as explore from "../explore-map.mjs";
import { screenSheetHtml } from "../contact-sheet.mjs";
import { fullPlan } from "./plan-fixture.mjs";

const made = [];
after(() => made.forEach((root) => rmSync(root, { recursive: true, force: true })));
const scratch = (files) => {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "explorefix3-")));
  made.push(root);
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    writeFileSync(path.join(root, rel), text);
  }
  return root;
};

const TOKENS = `:root{${Array.from({ length: 10 }, (_, k) => `--c${k}: #${k}${k}${k};`).join("")}}\n`;

test("1. a product with shared parts and named tokens has a design system: its directions are restructures unless asked", () => {
  const root = scratch({
    "src/components/Button.jsx": "export default () => null;\n",
    "src/components/Card.jsx": "export default () => null;\n",
    "src/components/Sheet.jsx": "export default () => null;\n",
    "src/components/TabBar.jsx": "export default () => null;\n",
    "src/styles.css": TOKENS,
  });
  const system = designSystemOf(root);
  assert.equal(system.has, true);
  assert.equal(system.partCount, 4);
  const kind = directionKind({ map: {}, root });
  assert.deepEqual([kind.kind, kind.from], ["restructure", "product"]);
  assert.match(kind.line, /^Each direction is a new structure inside the product's own look: nothing in the ask says otherwise, and the product has a design system of its own \(4 shared parts and its named colors and type\)\./);
  const asked = directionKind({ map: { kind: "new design" }, root });
  assert.deepEqual([asked.kind, asked.from], ["new design", "asked"]);
  const prefixed = scratch({
    "src/components/AppButton.vue": "<template><button /></template>\n",
    "src/components/AppCard.vue": "<template><div /></template>\n",
    "src/components/BaseSheet.vue": "<template><div /></template>\n",
    "src/components/AppChip.vue": "<template><span /></template>\n",
    "src/styles.css": TOKENS,
  });
  assert.equal(designSystemOf(prefixed).partCount, 4, "a base component's prefix (App, Base) is not part of its name");
});

test("2. a plain page with hand-written classes and variables has no design system: its directions are new designs", () => {
  const root = scratch({ "index.html": `<style>${TOKENS}</style><main class="card"></main>\n`, "app.js": "render();\n" });
  const kind = directionKind({ map: {}, root });
  assert.equal(kind.system.has, false);
  assert.equal(kind.kind, "new design");
  assert.match(kind.line, /^Each direction is a completely new design, with its own structure and its own type, colors, icons and containers: nothing in the ask says otherwise, and the product has no design system of its own \(0 shared part files\)\./);
  assert.equal(directionKind({ map: {}, root: scratch({ "DESIGN.md": "# Look\n" }) }).kind, "restructure", "a design system document is a design system");
  assert.deepEqual(kindProblems({ kind: "redesign" }).length, 1);
  assert.deepEqual(kindProblems({ kind: "Restructure" }), []);
  assert.deepEqual(kindProblems({}), []);
});

const QUESTION = {
  id: "budget",
  surface: "Budget",
  title: "How Does Budget Read?",
  note: "Today",
  asked: "five directions",
  options: 3,
  today: { route: "/" },
  reuse: [{ what: "The page", file: "src/app.html" }],
  states: [{ id: "default", label: "Default", source: "src/app.html:1" }],
};
const plans = (root, edit) => [0, 1, 2].map((n) => edit(fullPlan(QUESTION, n, { answers: `Budget as direction ${n + 1}` }, root), n));
const said = (root, plan, map = {}) => explore.planProblems({ title: "Pocket", ...map, questions: [{ ...QUESTION, plan }] }, { root }).problems.join("\n");

test("3. a plan whose difference says what a sibling's says is refused, word for word or not", () => {
  const root = scratch({ "src/app.html": "<main></main>\n" });
  const near = said(root, plans(root, (plan, n) => (n === 2 ? { ...plan, differs: "The one option putting the main control up in the header, above everything else, so people find it before reading the list" } : plan)));
  assert.match(near, /budget, option 3: "differs" says what option 1's says: say what this option does that the others do not/);
  const same = said(root, plans(root, (plan, n) => (n === 1 ? { ...plan, differs: plans(root, (p) => p)[0].differs } : plan)));
  assert.match(same, /budget, option 2: "differs" is word for word option 1's/);
  assert.doesNotMatch(said(root, plans(root, (plan) => plan)), /"differs"/, "three different differences pass");
});

test("4. two plans that take the same thing from the same reference are refused; a plan naming no reference picture is refused, however it is worded", () => {
  const root = scratch({ "src/app.html": "<main></main>\n", "design-canvas/evidence/pocket/wallet.png": "png" });
  const ref = (takes) => [{ ref: "wallet.png", of: "the Apple Wallet pass list screen", takes }];
  const run = explore.planProblems({ title: "Pocket", questions: [{ ...QUESTION, plan: plans(root, (plan, n) => ({ ...plan, references: ref(n === 2 ? "the way the top card lifts off the stack when tapped and shows its detail underneath" : "the stacked cards with a colored header band and the amount large on the right") })) }] }, { root, canvasDir: path.join(root, "design-canvas"), slug: "pocket" }).problems.join("\n");
  assert.match(run, /budget, option 2: takes the same thing from wallet\.png as option 1 does: each direction leans on its reference for something of its own/);
  assert.doesNotMatch(run, /option 3: takes the same thing/, "the same reference for something else passes");
  const noneSays = (text) => said(root, plans(root, (plan, n) => (n === 0 ? { ...plan, references: { none: text } } : plan)));
  /* No text makes a plan without reference pictures pass, however it is worded. */
  for (const text of [
    "no reference was given and none were found: the reviewer was asked once and had none to share, so it follows a common list",
    "The reviewer was asked for reference pictures and has none. The month's total leads the screen, categories are grouped into cards below it, and the main action sits in the header beside the tabs",
  ])
    assert.match(noneSays(text), /budget, option 1: an exploration is built only from reference pictures, and this one names none: keep the reviewer's pictures, or screens found with Mobbin/);
  assert.match(said(root, plans(root, (plan, n) => (n === 0 ? { ...plan, references: [] } : plan))), /budget, option 1: an exploration is built only from reference pictures/);
});

test("5. when the map says what a direction is, every plan's look says the same case", () => {
  const root = scratch({ "src/app.html": "<main></main>\n" });
  const lines = said(root, plans(root, (plan) => plan), { kind: "new design" });
  assert.match(lines, /budget, option 1: "look" is a product look, but each direction of this exploration is a completely new design: give it a new look of its own, after its reference \("case": "new look"\)/);
  assert.doesNotMatch(said(root, plans(root, (plan) => plan), { kind: "restructure" }), /"look" is a/);
  assert.doesNotMatch(said(root, plans(root, (plan) => plan)), /"look" is a/, "with no kind said, either case passes the plan check");
});

const STATE = (sheetsAt) => ({
  sheetsAt,
  sheets: ["design-canvas/rounds/pocket/sheets/budget.png"],
  options: [
    { key: "budget/1-ledger", screen: "Budget", label: "1 (Ledger)", picture: "aaa" },
    { key: "budget/2-tiles", screen: "Budget", label: "2 (Tiles)", picture: "bbb" },
  ],
});
const writeSeen = (canvasDir, lines, at = Date.now()) => {
  const file = explore.seenFile(canvasDir, "pocket");
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(lines));
  utimesSync(file, new Date(at), new Date(at));
};
const LINES = {
  "budget/1-ledger": { first: "A tall ruled ledger with the month's total at its foot", differs: "Rows become one continuous ruled table with running totals instead of separate cards per category" },
  "budget/2-tiles": { first: "Six large colored tiles, one per category, two across", differs: "The list turns into a grid where each category is a square with its own progress ring" },
};

test("6. after the sheets, every option needs what a person sees first and how it differs, written after the sheets were made", () => {
  const canvasDir = path.join(scratch({}), "design-canvas");
  const at = Date.now() - 10_000;
  assert.match(explore.seenProblems({ canvasDir, slug: "pocket", state: STATE(at) }).problems.join("\n"), /^nothing is written in design-canvas\/project\/explore\/pocket\/seen\.json yet: look at each screen's sheet/);
  writeSeen(canvasDir, LINES, at - 60_000);
  assert.match(explore.seenProblems({ canvasDir, slug: "pocket", state: STATE(at) }).problems.join("\n"), /seen\.json was written before this round's sheets: look at the sheets \(design-canvas\/rounds\/pocket\/sheets\/budget\.png\), then write it again/);
  writeSeen(canvasDir, { ...LINES, "budget/2-tiles": { first: "Tiles", differs: "A grid" } });
  const short = explore.seenProblems({ canvasDir, slug: "pocket", state: STATE(at) }).problems.join("\n");
  assert.match(short, /Budget in option 2 \(Tiles\): "first" says 1 words: say what a person sees first on this option's screen, in at least 6 words/);
  assert.match(short, /Budget in option 2 \(Tiles\): "differs" says 2 words: say how this option's structure differs from today's screen, in at least 8 words/);
  writeSeen(canvasDir, { ...LINES, "budget/2-tiles": { ...LINES["budget/2-tiles"], differs: "Rows become one continuous ruled table with running totals instead of cards per category" } });
  assert.match(explore.seenProblems({ canvasDir, slug: "pocket", state: STATE(at) }).problems.join("\n"), /Budget in option 2 \(Tiles\): "differs" says what option 1 \(Ledger\)'s says/);
  writeSeen(canvasDir, LINES);
  assert.deepEqual(explore.seenProblems({ canvasDir, slug: "pocket", state: STATE(at) }).problems, []);
});

test("7. a line kept unchanged after its option's picture changed is stale", () => {
  const canvasDir = path.join(scratch({}), "design-canvas");
  const at = Date.now() - 10_000;
  writeSeen(canvasDir, LINES);
  explore.acceptSeen({ canvasDir, slug: "pocket", state: STATE(at) });
  const changed = STATE(at);
  changed.options[1].picture = "ccc";
  assert.deepEqual(explore.seenProblems({ canvasDir, slug: "pocket", state: changed }).problems, ["Budget in option 2 (Tiles): its picture changed since its line was written: look at the new sheet and write the line again"]);
  writeSeen(canvasDir, { ...LINES, "budget/2-tiles": { ...LINES["budget/2-tiles"], first: "Six large tiles in two columns with a ring on each one" } });
  assert.deepEqual(explore.seenProblems({ canvasDir, slug: "pocket", state: changed }).problems, [], "a line written again for the new picture passes");
});

test("8. a screen's sheet draws today first and every option at one width, each named", () => {
  const html = screenSheetHtml({ title: "Budget", note: "Today and its options at one scale", cells: [{ label: "Today", src: "today.png", w: 390, h: 844 }, { label: "1 Ledger", src: "1.png", w: 390, h: 3000 }, { label: "2 Tiles", src: null }] });
  assert.deepEqual([...html.matchAll(/<figcaption>([^<]+)<\/figcaption>/g)].map((hit) => hit[1]), ["Today", "1 Ledger", "2 Tiles"]);
  assert.deepEqual([...html.matchAll(/class="pic" style="width:(\d+)px;height:(\d+)px"/g)].map((hit) => [Number(hit[1]), Number(hit[2])]), [[300, 649], [300, 1400], [300, 1400]]);
  assert.match(html, /No picture/);
});

test("9. the map check runs on a React app on Vite, whose platform adapter loads the map module", async () => {
  const { spawnSync } = await import("node:child_process");
  const root = scratch({
    "package.json": JSON.stringify({ name: "pocket", private: true, dependencies: { react: "^18.3.1", "react-dom": "^18.3.1" }, devDependencies: { vite: "^7.0.0", "@vitejs/plugin-react": "^4.3.0" } }),
    "vite.config.js": "export default {};\n",
    "src/main.jsx": "export {};\n",
    "design-canvas/settings.json": "{}\n",
    "design-canvas/project/explore/main/map.json": JSON.stringify({ canvas: "main", title: "Pocket", note: "Directions", round: 1, questions: [] }),
  });
  const run = spawnSync(process.execPath, [path.join(import.meta.dirname, "..", "explore-map.mjs"), "--canvas", "main", "--check", "--project", root], { cwd: root, encoding: "utf8", timeout: 60_000, env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" } });
  const said = `${run.stdout}\n${run.stderr}`;
  assert.doesNotMatch(said, /unsettled top-level await/, said);
  assert.notEqual(run.status, 13, said);
  assert.match(said, /explore-map: /, said);
});

test("10. on a React app on Vite, the exploration's slot imports states.ts by its extension, since the bundler resolves states.js first", async () => {
  const react = (await import("../platforms/web-react.mjs")).default;
  const root = scratch({ "package.json": JSON.stringify({ dependencies: { react: "^18.3.1" }, devDependencies: { vite: "^7.0.0" } }), "src/main.jsx": "export {};\n" });
  const skill = path.join(import.meta.dirname, "..", "..");
  const slotOf = (stack) => react.installPlan({ root, skill, stack, needs: { explore: true } }).files.find((one) => one.path === "design-canvas/project/canvas-slot.tsx");
  const vite = slotOf({ kind: "react", bundler: "vite" });
  assert.match(vite.text, /^import \{ canvasPinsAllowed \} from "\.\/states\.ts";$/m);
  assert.deepEqual(slotOf({ kind: "react", bundler: "next" }), { path: "design-canvas/project/canvas-slot.tsx", from: "stubs/project-canvas-slot.tsx" }, "a Next app keeps the stub as it is");
});

test("11. --seen holds a captured round until what was seen is written, then makes it ready", async () => {
  const { spawnSync } = await import("node:child_process");
  const root = scratch({
    "index.html": "<main></main>\n",
    "design-canvas/settings.json": JSON.stringify({ stack: "plain" }),
    "design-canvas/project/explore/pocket/map.json": JSON.stringify({ canvas: "pocket", title: "Pocket", note: "Directions", round: 1, questions: [] }),
  });
  const canvasDir = path.join(root, "design-canvas");
  const state = { ...STATE(Date.now() - 10_000), passed: true, check: "PASS" };
  mkdirSync(path.dirname(explore.roundStateFile(canvasDir, "pocket")), { recursive: true });
  writeFileSync(explore.roundStateFile(canvasDir, "pocket"), JSON.stringify(state));
  const seen = () => spawnSync(process.execPath, [path.join(import.meta.dirname, "..", "explore-map.mjs"), "--canvas", "pocket", "--seen", "--project", root], { cwd: root, encoding: "utf8", timeout: 60_000, env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" } });
  const waiting = seen();
  assert.equal(waiting.status, 3, `${waiting.stdout}\n${waiting.stderr}`);
  assert.match(waiting.stdout.trim().split("\n").at(-1), /^ROUND CAPTURED: look at design-canvas\/rounds\/pocket\/sheets\/budget\.png, write design-canvas\/project\/explore\/pocket\/seen\.json, then run /);
  writeSeen(canvasDir, LINES);
  const ready = seen();
  assert.equal(ready.status, 0, `${ready.stdout}\n${ready.stderr}`);
  assert.match(ready.stdout.trim().split("\n").at(-1), /^ROUND READY FOR REVIEW \(2 option\(s\) looked at on their sheets; check: PASS\)$/);
});
