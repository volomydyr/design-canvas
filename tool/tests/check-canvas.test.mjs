/**
 * Tests for the oracle (`check-canvas.mjs`): one test per result it protects, on the rules themselves, and the whole tool run once
 * against a fixture app and the skill's own canvas server, where a clean canvas passes and a failed frame fails it.
 *
 *   node --test tool/tests/check-canvas.test.mjs
 *
 * The browser parts need the skill's own node_modules (`npm install` at the skill root); without them they are skipped by name.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import {
  builtProblems,
  provenByProxy,
  CLAIM_BUDGET_MS,
  failedFrameProblems,
  holdAsked,
  openDeadline,
  unaskedRules,
  framesOnOpen,
  missingStateProblems,
  openingDevice,
  optionOf,
  optionPanels,
  optionStateRepeats,
  systemPartialParts,
  systemPartProblems,
  systemSetShown,
} from "../check-canvas.mjs";
import { runFile } from "../capture-gates.mjs";
import { optionLookAlikes } from "../visual-delta.mjs";
import { NO_SKILL_DEPS, SKILL, stopCanvasServer, toolArgs, TOOL } from "./skill-tools.mjs";

const made = [];
const scratch = () => {
  const dir = mkdtempSync(path.join(tmpdir(), "canvas-check-"));
  made.push(dir);
  return dir;
};
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

const question = (id, extra = {}) => ({ id, surface: "Goals", title: "Goal Layout", states: [{ id: "full", label: "Full List" }, { id: "empty", label: "No Goals" }], ...extra });
const slotted = (q, o, s) => `/goals?explore=lab/${q}/${o}&state=${s}`;
const optionPage = (q, o, s) => `/design-canvas/explore/lab/${q}/${o}?state=${s}`;

test("an Open visit waits for the replay's rules to be asked for, and for placeholders as the capture does", () => {
  const rules = [{ kind: "hold", op: "RecordDetails" }, { kind: "fail", op: "/api/price" }];
  /* A read the page sends only once its code has arrived: no hit yet is a rule still to wait for, not one that is met. */
  assert.deepEqual(unaskedRules({ hits: {} }, rules).map((one) => one.op), ["RecordDetails", "/api/price"]);
  assert.deepEqual(unaskedRules({ hits: { RecordDetails: 1 } }, rules).map((one) => one.op), ["/api/price"]);
  assert.deepEqual(unaskedRules(null, rules).length, 2, "no replay in the page asked for nothing");
  assert.equal(holdAsked({ hits: { RecordDetails: 2 } }, rules), true);
  assert.equal(holdAsked({ hits: { "/api/price": 1 } }, rules), false, "a failed request is no loading frame");
  /* One budget after the presses end; two while placeholders show, as a failed read the app retries keeps its skeleton. */
  assert.equal(openDeadline({ settledAt: 1000 }), 1000 + CLAIM_BUDGET_MS);
  assert.equal(openDeadline({ settledAt: 1000, placeholders: 3 }), 1000 + 2 * CLAIM_BUDGET_MS);
  assert.equal(CLAIM_BUDGET_MS, 25_000, "the capture's claim budget");
});

test("an option route names its question, option and state, slotted or on a page of its own", () => {
  assert.deepEqual(optionOf(slotted("layout", "1-cards", "full")), { slug: "lab", question: "layout", option: "1-cards", state: "full", slotted: true });
  assert.deepEqual(optionOf(`/tasks${optionPage("layout", "2-table", "empty")}`), { slug: "lab", question: "layout", option: "2-table", state: "empty", slotted: false });
  assert.equal(optionOf("/goals?tab=open"), null);
});

test("1, built in the app: a static file, another host, a canvas page, and an option of today's screen drawn off it all fail", () => {
  const maps = new Map([["lab", { questions: [question("layout", { today: { route: "/goals" }, slot: "app/goals/page.tsx:12" }), question("fresh", { today: null }), question("own", { today: { route: "/goals" }, standalone: true })] }]]);
  const frame = (id, route, extra = {}) => ({ id, route, url: route, ...extra });
  const problems = builtProblems({
    maps,
    screens: [
      frame("app", "/goals"),
      frame("in-slot", slotted("layout", "1-cards", "full")),
      frame("new-surface", optionPage("fresh", "1-cards", "full")),
      frame("asked-own-page", optionPage("own", "1-cards", "full")),
      frame("explained", null, { explain: "A note" }),
      frame("static", "/mockups/goals.html"),
      frame("elsewhere", "https://example.com/goals"),
      frame("canvas-page", "/design-canvas/lab"),
      frame("off-screen", optionPage("layout", "2-table", "full")),
      frame("unknown", optionPage("gone", "1-cards", "full")),
      frame("context-option", slotted("layout", "1-cards", "full"), { context: true }),
    ],
  });
  assert.deepEqual(
    problems.map((line) => line.split(":")[0]),
    ["static", "elsewhere", "canvas-page", "off-screen", "unknown", "context-option"],
  );
  assert.match(problems[3], /drawn inside that screen through the map's slot/);
  assert.deepEqual(builtProblems({ maps, native: true, screens: [frame("phone", optionPage("layout", "2-table", "full"))] }), [], "a phone app's options render on an option screen");
});

test("3, no failed frame: one the last capture failed, an unmet claim, a moving page, holes and a missing file each fail", () => {
  const screen = (id, extra = {}) => ({ id, route: `/${id}`, url: `/${id}`, ...extra });
  const shot = (id, extra = {}) => ({ screenId: id, url: `/${id}`, file: `${id}.webp`, hash: id, stable: true, claims: [{ claim: "Goals", met: true }], images: { shown: 1, empty: 0 }, ...extra });
  const problems = failedFrameProblems({
    screens: [screen("clean"), screen("failed"), screen("unmet"), screen("moving"), screen("animated", { animated: true }), screen("holes"), screen("gone"), screen("moved")],
    shots: [
      shot("clean"),
      shot("failed"),
      shot("unmet", { claims: [{ claim: "Goals", met: false }] }),
      shot("moving", { stable: false }),
      shot("animated", { stable: false }),
      shot("holes", { images: { shown: 2, empty: 1 } }),
      shot("gone"),
      shot("moved", { url: "/before" }),
    ],
    failed: ["failed"],
    why: { failed: "claim \"Goals\" not found" },
    slug: "tasks",
    exists: (file) => file !== "gone.webp",
  });
  assert.deepEqual(problems.slice(1).map((line) => line.split(":")[0]), ["unmet", "moving", "holes", "gone", "moved"]);
  assert.match(
    problems[0],
    /^1 frame\(s\) failed their last capture and still show the picture from before it, so the canvas is not ready: failed \(claim "Goals" not found\)\. Fix what failed, then retake exactly them: node \S*tool\/round\.mjs --canvas tasks --only failed$/,
  );
});

test("3, no failed frame: a picture whose page printed the canvas's own markup as text fails, naming the frame and the words", () => {
  const shot = (id, words) => ({ screenId: id, url: `/${id}`, file: `${id}.webp`, hash: id, stable: true, claims: [], images: { shown: 0, empty: 0 }, words });
  const problems = failedFrameProblems({
    screens: ["printed", "slot", "clean"].map((id) => ({ id, route: `/${id}`, url: `/${id}` })),
    shots: [shot("printed", ["A card", "/* design-canvas:local */"]), shot("slot", ["Canvas" + "Slot fix/q"]), shot("clean", ["A card", "design canvas"])],
    exists: () => true,
  });
  assert.equal(problems.length, 2, problems.join("\n"));
  assert.match(problems[0], /^printed: the picture shows the canvas's own markup as text \("design-canvas:local"\)/);
  assert.match(problems[1], /^slot: .*\("CanvasSlot"\)/);
  assert.match(problems[0], /a page that really shows these words names them in the frame's expect, then capture again$/);
  /* A page that really shows the word, and whose frame's expect names it, is not refused for it. */
  const declared = failedFrameProblems({
    screens: [{ id: "docs", route: "/docs", url: "/docs", expect: ["Lines end with design-canvas:local"] }],
    shots: [shot("docs", ["Lines end with design-canvas:local", "Canvas" + "Slot wraps it"])],
    exists: () => true,
  });
  assert.equal(declared.length, 1, declared.join("\n"));
  assert.match(declared[0], /^docs: .*\("CanvasSlot"\)/, "only the word its expect names is allowed");
});

test("6, every state on record: a frame never captured, a map state with no frame, a missing context screen and a question with no options each fail", () => {
  const maps = new Map([
    [
      "lab",
      {
        questions: [
          question("layout", { today: { route: "/goals" }, slot: "app/goals/page.tsx:12", context: [{ id: "start", label: "Start Page", route: "/" }] }),
          question("refined", { options: 1, today: null }),
          question("later", { today: null }),
        ],
      },
    ],
  ]);
  const optionsOf = (_, id) => ({ layout: ["1-cards", "2-table"], refined: ["1-cards"], later: [] })[id];
  const screens = [
    { id: "layout-1-cards", route: slotted("layout", "1-cards", "full") },
    { id: "layout-2-table", route: slotted("layout", "2-table", "full") },
    { id: "refined-1-cards", route: optionPage("refined", "1-cards", "full") },
    { id: "unpictured", route: "/goals" },
  ];
  const shots = screens.filter((one) => one.id !== "unpictured").map((one) => ({ screenId: one.id }));
  assert.deepEqual(missingStateProblems({ screens, shots, maps, optionsOf }), [
    "unpictured: declared and never captured, so the state it stands for has no picture",
    'layout: the real screen "Start Page" the map shows around its options has no frame',
    'refined: option 1-cards has no frame for the state "No Goals" the map names',
    "later: the map asks this question and it has no options yet, so nothing of it is on the canvas",
  ]);
});

test("6, missing state: a question the map asks with no option files fails by name, and one with options does not", () => {
  const maps = new Map([["lab", { questions: [question("asked", { today: null }), question("drawn", { today: null, states: [{ id: "full" }] })] }]]);
  const optionsOf = (_, id) => ({ asked: [], drawn: ["1-cards"] })[id];
  const screens = [{ id: "drawn-1-cards", route: optionPage("drawn", "1-cards", "full") }];
  const shots = [{ screenId: "drawn-1-cards" }];
  assert.deepEqual(missingStateProblems({ screens, shots, maps, optionsOf }), [
    "asked: the map asks this question and it has no options yet, so nothing of it is on the canvas",
  ]);
});

test("6, missing state: another canvas's map is held only to the questions this canvas draws; this canvas's own map to all of them", () => {
  const maps = new Map([
    ["lab", { questions: [question("drawn", { today: null, states: [{ id: "full" }] }), question("elsewhere", { today: null })] }],
    ["here", { questions: [question("own", { today: null })] }],
  ]);
  const optionsOf = (_, id) => ({ drawn: ["1-cards"], elsewhere: [], own: [] })[id];
  const screens = [{ id: "drawn-1-cards", route: optionPage("drawn", "1-cards", "full") }];
  const shots = [{ screenId: "drawn-1-cards" }];
  assert.deepEqual(missingStateProblems({ screens, shots, maps, optionsOf, canvas: "here" }), [
    "own: the map asks this question and it has no options yet, so nothing of it is on the canvas",
  ]);
  assert.equal(missingStateProblems({ screens, shots, maps, optionsOf }).length, 2, "with no canvas named, every map is held whole");
});

test("6, missing state: every state a named case points at needs a frame of every option, not only each option's first state", () => {
  const cases = [{ case: "failed upload", states: ["failed"] }, { case: "first visit", states: ["start"] }];
  const states = [{ id: "main", label: "Main" }, { id: "failed", label: "Failed" }, { id: "spare", label: "Spare" }];
  const maps = new Map([["lab", { questions: [question("upload", { today: null, states, cases, context: [{ id: "start", label: "Start Page" }] })] }]]);
  const optionsOf = () => ["a", "b"];
  const screens = [
    { id: "upload-a", route: optionPage("upload", "a", "main") },
    { id: "upload-b", route: optionPage("upload", "b", "main") },
    { id: "upload-start", route: "/" },
  ];
  const shots = screens.map((one) => ({ screenId: one.id }));
  /* The case on a context screen is met by that screen's frame; a state no case names stays out with several options. */
  assert.deepEqual(missingStateProblems({ screens, shots, maps, optionsOf }), [
    'upload: option a has no frame for the state "Failed" the case "failed upload" points at',
    'upload: option b has no frame for the state "Failed" the case "failed upload" points at',
  ]);
  const drawn = [...screens, { id: "upload-a-failed", route: optionPage("upload", "a", "failed") }, { id: "upload-b-failed", route: optionPage("upload", "b", "failed") }];
  assert.deepEqual(missingStateProblems({ screens: drawn, shots: drawn.map((one) => ({ screenId: one.id })), maps, optionsOf }), []);
});

test("the oracle refuses --live-later on a web app and a double dash in a slug, before it opens anything", { skip: NO_SKILL_DEPS }, async () => {
  const root = scratch();
  mkdirSync(path.join(root, "design-canvas"), { recursive: true });
  writeFileSync(path.join(root, "package.json"), JSON.stringify({ name: "web", dependencies: { next: "15.0.0" } }));
  writeFileSync(path.join(root, "design-canvas", "settings.json"), JSON.stringify({ appUrl: "http://127.0.0.1:9" }));
  const later = await run(root, "check-canvas.mjs", ["--canvas", "fx", "--live-later"]);
  assert.equal(later.code, 2, later.out);
  assert.match(later.out, /refusing --live-later: it is for a React Native app/);
  const doubled = await run(root, "check-canvas.mjs", ["--canvas", "camera--flows"]);
  assert.equal(doubled.code, 2, doubled.out);
  assert.match(doubled.out, /refusing --canvas "camera--flows"/);
});

test("5 and 6, one option's states: two states drawn as one picture fail, a state that draws nothing on purpose does not", () => {
  const panel = (frames, nothing = false) => ({
    id: "layout",
    states: [{ id: "full", label: "Full List" }, { id: "empty", label: "No Goals", ...(nothing ? { nothing: true } : {}) }, { id: "error", label: "Load Failed" }],
    frames: frames.map(([option, state, hash]) => ({ id: `layout-${option}-${state}`, option, state, hash })),
  });
  assert.deepEqual(optionStateRepeats([panel([["1-cards", "full", "a"], ["1-cards", "empty", "b"], ["2-table", "full", "b"]])]), [], "the same picture in two options is the look-alike rule's, not this one");
  const repeated = optionStateRepeats([panel([["1-cards", "full", "a"], ["1-cards", "empty", "a"], ["1-cards", "error", "c"]])]);
  assert.equal(repeated.length, 1);
  assert.match(repeated[0], /^layout: option 1-cards draws one picture in the states "Full List" and "No Goals" \(layout-1-cards-full, layout-1-cards-empty\)/);
  assert.deepEqual(optionStateRepeats([panel([["1-cards", "full", "a"], ["1-cards", "empty", "a"]], true)]), [], "a state that draws nothing shows today's screen");
  const maps = new Map([["lab", { questions: [question("layout", { states: [{ id: "full", label: "Full List" }, { id: "empty", label: "No Goals", nothing: true }] })] }]]);
  const built = optionPanels({ maps, screens: [{ id: "x", route: slotted("layout", "1-cards", "empty") }], shots: [{ screenId: "x", file: "x.webp", hash: "h" }] });
  assert.deepEqual(built[0].states[1], { id: "empty", label: "No Goals", nothing: true }, "the map's nothing reaches the panel");
  assert.equal("variationsOf" in built[0], false, "a first-round question carries no variationsOf");
  const more = new Map([["lab", { questions: [question("layout", { variationsOf: "wait/2-filling-bar", states: [{ id: "full", label: "Full List" }] })] }]]);
  const varied = optionPanels({ maps: more, screens: [{ id: "x", route: slotted("layout", "1-cards", "full") }], shots: [{ screenId: "x", file: "x.webp", hash: "h" }] });
  assert.equal(varied[0].variationsOf, "wait/2-filling-bar", "the map's variationsOf reaches the panel");
});

test("3, the canvas page: the frames counted are the ones the tab it opens on draws, on its device, less the ones it hides", () => {
  const screens = [
    { id: "list", view: "flow" },
    { id: "list-moving", view: "flow" },
    { id: "list-step", view: "flow", under: "list-moving" },
    { id: "list-phone", view: "flow", device: "phone" },
    { id: "only-flows", view: "flowOnly" },
    { id: "grouped", view: "kinds" },
    { id: "why", view: "explain", explain: "Text" },
    { id: "option", view: "exploration" },
    { id: "today", view: "reference" },
  ];
  const shots = [{ screenId: "list-moving", stable: false, claims: [] }];
  assert.deepEqual(framesOnOpen({ screens, shots, view: "kinds", device: "desktop" }), ["list", "grouped"]);
  assert.deepEqual(framesOnOpen({ screens, shots, view: "flows", device: "desktop" }), ["list", "only-flows"]);
  assert.deepEqual(framesOnOpen({ screens, shots, view: "explore", device: "desktop" }), ["option"]);
  assert.equal(openingDevice(screens), "desktop");
  assert.equal(openingDevice([{ id: "a", device: "phone" }]), "phone");
  /* The device with most screens, a desktop journey beside them included; a tie goes to the first in the switch's order. */
  const phones = Array.from({ length: 3 }, (_, at) => ({ id: `p${at}`, device: "phone", view: "kinds" }));
  assert.equal(openingDevice([{ id: "d0", view: "flow" }, { id: "d1", view: "flow" }, ...phones]), "phone");
  assert.equal(openingDevice([{ id: "d0", view: "kinds" }, ...phones.slice(0, 1)]), "desktop");
  assert.equal(openingDevice([{ id: "why", view: "explain" }, { id: "why2", view: "explain" }, ...phones.slice(0, 1)]), "phone", "explanations are no screens");
});

test("5, look-alike options: options that draw one picture in most states fail, options that differ pass", async () => {
  const panel = (hashes) => ({
    id: "layout",
    states: [{ id: "full", label: "Full List" }, { id: "empty", label: "No Goals" }],
    frames: Object.entries(hashes).flatMap(([option, [full, empty]]) => [
      { option, state: "full", hash: full },
      { option, state: "empty", hash: empty },
    ]),
  });
  const none = () => null;
  assert.match(
    (await optionLookAlikes({ context: null, panels: [panel({ "1-cards": ["a", "b"], "2-table": ["a", "b"] })], picture: none })).join("\n"),
    /layout: its 2 options draw the same picture in 2 of the 2 states they all draw \(Full List, No Goals\)/,
  );
  assert.deepEqual(await optionLookAlikes({ context: null, panels: [panel({ "1-cards": ["a", "b"], "2-table": ["c", "b"] })], picture: none }), []);
  const built = optionPanels({
    maps: new Map(),
    screens: [{ id: "x", route: slotted("layout", "1-cards", "full") }],
    shots: [{ screenId: "x", file: "x.webp", hash: "h", option: { x: 1, y: 2, w: 3, h: 4 } }],
  });
  assert.deepEqual(built, [{ id: "layout", states: [{ id: "full", label: "full" }], frames: [{ id: "x", option: "1-cards", state: "full", hash: "h", file: "x.webp", box: { x: 1, y: 2, w: 3, h: 4 } }] }]);
});

test("5, look-alike options in a browser: two options with one layout fail, a different pattern passes", { skip: NO_SKILL_DEPS }, async () => {
  const { chromium } = createRequire(path.join(SKILL, "package.json"))("playwright");
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ viewport: { width: 800, height: 500 } });
    const shoot = async (html) => {
      const page = await context.newPage();
      await page.setContent(`<body style="margin:0;background:#fff">${html}</body>`);
      const cdp = await context.newCDPSession(page);
      const { data } = await cdp.send("Page.captureScreenshot", { format: "webp", quality: 92 });
      await page.close();
      return Buffer.from(data, "base64");
    };
    const box = (x, y, w, h) => `<div style="position:absolute;left:${x}px;top:${y}px;width:${w}px;height:${h}px;background:#223"></div>`;
    const card = await shoot(box(200, 80, 400, 300));
    const cardAgain = await shoot(box(200, 80, 400, 300) + `<div style="position:absolute;left:220px;top:100px;width:80px;height:20px;background:#fff"></div>`);
    const split = await shoot(box(0, 0, 260, 500) + box(300, 40, 480, 60));
    const bytes = new Map([["card", card], ["card-again", cardAgain], ["split", split]]);
    const panel = (b) => ({ id: "layout", states: [{ id: "full", label: "Full List" }], frames: [{ option: "1-card", state: "full", hash: "1", file: "card" }, { option: "2-other", state: "full", hash: "2", file: b }] });
    const picture = (frame) => bytes.get(frame.file);
    assert.match((await optionLookAlikes({ context, panels: [panel("card-again")], picture })).join("\n"), /options 1-card and 2-other have the same layout/);
    assert.deepEqual(await optionLookAlikes({ context, panels: [panel("split")], picture }), []);
  } finally {
    await browser.close();
  }
});

/** A Design System set as the capture records it: one block, its cells by key, and the cells that failed. */
const systemSet = (id, cells, failed = [], row = "default") => ({
  id,
  name: id[0].toUpperCase() + id.slice(1),
  group: "Buttons",
  source: `components/${id}.tsx`,
  failed: failed.map((key) => ({ key, why: "the part does not render alone (no provider)" })),
  blocks: [{ id: "states", title: "States", rows: [{ id: row, label: row }], columns: [{ id: "rest", label: "Rest" }, { id: "hover", label: "Hover" }], cells: Object.fromEntries(cells.map((key) => [key, { w: 44, h: 44, hash: key.replace(/\W/g, "") }])) }],
});

test("3 on the Design System: a part with no picture is left off the canvas, and fails only if the page draws its card anyway", () => {
  const manifest = { sets: [systemSet("button", ["states/default/rest", "states/default/hover"]), systemSet("dialog", [], ["states/default/rest", "states/default/hover"])] };
  /* The canvas's own rule (`systemSetShown` in core/system.ts): no picture, no card; a note holding it keeps it on its note's picture. */
  assert.deepEqual(manifest.sets.map(systemSetShown), [true, false]);
  assert.equal(systemSetShown({ ...manifest.sets[1], held: true, note: { id: "c3", hash: "h", w: 100, h: 80 } }), true);
  /* A cell outside the block's rows and columns is no picture the card draws. */
  assert.equal(systemSetShown(systemSet("ghost", ["states/other/rest"])), false);
  /* The manifest alone fails nothing: the page leaves the card off. */
  assert.deepEqual(systemPartProblems({ manifest }), []);
  /* A Foundations token sheet is drawn from its values: shown, and no failure for having no picture. */
  const sheet = { id: "tokens-colors", name: "Colors", group: "Colors", kind: "tokens", blocks: [{ id: "variants", rows: [{ id: "a", value: "#fff" }], columns: [{ id: "default" }], cells: {} }] };
  assert.equal(systemSetShown(sheet), true);
  assert.deepEqual(systemPartProblems({ manifest: { sets: [sheet] }, drawn: new Map([["tokens-colors", { cells: 0, broken: 0 }]]) }), []);
  assert.equal(systemPartProblems({ manifest: { sets: [{ ...sheet, group: "Buttons" }] }, drawn: new Map([["tokens-colors", { cells: 0, broken: 0 }]]) }).length, 1);
  assert.deepEqual(systemPartProblems({ manifest, drawn: new Map([["button", { cells: 2, broken: 0 }]]) }), []);
  /* A page that draws it as an empty card fails, by name. */
  const drawn = new Map([["button", { cells: 2, broken: 0 }], ["dialog", { cells: 0, broken: 0 }]]);
  assert.deepEqual(systemPartProblems({ manifest, drawn }).map((line) => line.split(":")[0]), ["dialog"]);
});

test("3 on the Design System: a drawn card with no picture, or with one that does not load, fails whatever the manifest says", () => {
  const manifest = { sets: [systemSet("button", ["states/default/rest"]), systemSet("toast", ["states/default/rest"])] };
  const drawn = new Map([["button", { cells: 0, broken: 0 }], ["toast", { cells: 1, broken: 1 }]]);
  const problems = systemPartProblems({ manifest, drawn });
  assert.equal(problems.length, 2);
  assert.match(problems[0], /^button: the Design System draws the card of "Button" with no picture on it$/);
  assert.match(problems[1], /^toast: 1 of the 1 picture\(s\) on the card of "Toast" do not load on the canvas page$/);
  /* Some cells failed and others rendered: drawn without the failed cells, which is a note and no failure. */
  const partial = { sets: [systemSet("chip", ["states/default/rest"], ["states/default/hover"]), systemSet("dialog", [], ["states/default/rest"]), manifest.sets[0]] };
  assert.deepEqual(systemPartialParts(partial), ["chip"]);
  assert.deepEqual(systemPartProblems({ manifest: partial, drawn: new Map([["chip", { cells: 1, broken: 0 }]]) }), []);
});

/** One of the tools run for real against `root`: resolves to `{ code, out }`. */
function run(root, script, args) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, toolArgs(script, root, args), { cwd: root });
    let out = "";
    child.stdout.on("data", (chunk) => (out += chunk));
    child.stderr.on("data", (chunk) => (out += chunk));
    child.on("close", (code) => resolve({ code, out }));
  });
}

test("the whole oracle: a clean canvas passes in seconds, and a frame whose capture failed fails it, named on the last line", { skip: NO_SKILL_DEPS, timeout: 240_000 }, async () => {
  const app = spawn(process.execPath, [path.join(TOOL, "tests", "fixture-app.mjs"), "0"], { stdio: ["ignore", "pipe", "inherit"] });
  const port = await new Promise((resolve, reject) => {
    app.on("exit", () => reject(new Error("the fixture app ended before it was listening")));
    app.stdout.on("data", (chunk) => {
      const found = /fixture listening (\d+)/.exec(String(chunk));
      if (found) resolve(Number(found[1]));
    });
  });
  const url = `http://127.0.0.1:${port}`;
  const root = scratch();
  try {
    const canvas = path.join(root, "design-canvas");
    mkdirSync(path.join(canvas, "project"), { recursive: true });
    writeFileSync(path.join(canvas, "settings.json"), JSON.stringify({ appUrl: url }));
    const screen = (id, route, expect) => ({ id, label: id[0].toUpperCase() + id.slice(1), note: "A frame of the fixture app", route, kind: "Fixture", expect, oneViewport: true });
    const declaration = {
      title: "Fixture",
      note: "The fixture canvas.",
      viewport: { w: 1440, h: 900 },
      frameScale: 0.8,
      flows: [{ id: "fixture", title: "Fixture", note: "Frames of the fixture app.", screens: [screen("plain", "/plain", ["Nothing else is on this page"]), screen("goals", "/goals", ["Goal Report"])], edges: [] }],
    };
    writeFileSync(path.join(canvas, "project", "flows.ts"), `export const CANVASES = ${JSON.stringify({ fx: declaration }, null, 2)};\n`);
    const captured = await run(root, "capture.mjs", ["--canvas", "fx", "--url", url, "--no-login-check", "--all", "--no-warm"]);
    assert.equal(captured.code, 0, captured.out);

    const at = Date.now();
    const clean = await run(root, "check-canvas.mjs", ["--canvas", "fx", "--url", url, "--live-all"]);
    assert.equal(clean.code, 0, clean.out);
    assert.equal(clean.out.trim().split("\n").at(-1), "PASS");
    assert.match(clean.out, /2 of 2 live Open destination\(s\) visited/);
    assert.ok(Date.now() - at < 30_000, `the check took ${Date.now() - at} ms`);

    mkdirSync(path.dirname(runFile(canvas, "fx")), { recursive: true });
    writeFileSync(runFile(canvas, "fx"), JSON.stringify({ at: new Date().toISOString(), failed: ["goals"], why: { goals: 'claim "Goals" not found' } }));
    const failing = await run(root, "check-canvas.mjs", ["--canvas", "fx", "--url", url]);
    assert.equal(failing.code, 1, failing.out);
    assert.equal(failing.out.trim().split("\n").at(-1), "FAIL (1): failed frame 1");
    assert.match(
      failing.out,
      /1 frame\(s\) failed their last capture and still show the picture from before it, so the canvas is not ready: goals \(claim "Goals" not found\)\. Fix what failed, then retake exactly them: node \S*round\.mjs --canvas fx --only goals/,
    );
    writeFileSync(runFile(canvas, "fx"), JSON.stringify({ at: new Date().toISOString(), failed: [] }));

    /* A canvas server whose comments cannot be read and whose page never renders: both fail, by name. */
    const real = `http://localhost:${JSON.parse(readFileSync(path.join(canvas, "rounds", "server.json"), "utf8")).port}`;
    const broken = http.createServer(async (req, res) => {
      const where = new URL(req.url, real);
      if (where.pathname === "/api/design-canvas/comments") return res.writeHead(500).end("unreadable");
      if (where.pathname.startsWith("/design-canvas/")) return res.writeHead(200, { "content-type": "text/html" }).end("<p>Not the canvas</p>");
      const answer = await fetch(where);
      res.writeHead(answer.status, { "content-type": answer.headers.get("content-type") ?? "application/octet-stream" }).end(Buffer.from(await answer.arrayBuffer()));
    });
    await new Promise((resolve) => broken.listen(0, "127.0.0.1", resolve));
    try {
      const unread = await run(root, "check-canvas.mjs", ["--canvas", "fx", "--url", url, "--canvas-url", `http://127.0.0.1:${broken.address().port}`]);
      assert.equal(unread.code, 1, unread.out);
      assert.equal(unread.out.trim().split("\n").at(-1), "FAIL (2): comments 1, failed frame 1");
      assert.match(unread.out, /the comments could not be read: the canvas server answered 500/);
      assert.match(unread.out, /the canvas page http:\/\/127\.0\.0\.1:\d+\/design-canvas\/fx did not render/);
    } finally {
      broken.close();
    }

    /* An Open link written by hand fails the check, with no browser visit needed. */
    writeFileSync(
      path.join(canvas, "project", "flows.ts"),
      `export const CANVASES = ${JSON.stringify({ fx: { ...declaration, flows: [{ ...declaration.flows[0], screens: [{ ...declaration.flows[0].screens[0], opens: "/goals" }, declaration.flows[0].screens[1]] }] } }, null, 2)};\n`,
    );
    for (const until = Date.now() + 30_000; Date.now() < until; await new Promise((resolve) => setTimeout(resolve, 250))) {
      const served = await fetch(`${real}/api/design-canvas/shots?canvas=fx&screens=1`).then((answer) => answer.json());
      if (served.screens?.[0]?.opens) break;
    }
    const handWritten = await run(root, "check-canvas.mjs", ["--canvas", "fx", "--url", url]);
    assert.equal(handWritten.code, 1, handWritten.out);
    assert.equal(handWritten.out.trim().split("\n").at(-1), "FAIL (1): open 1");
    assert.match(handWritten.out, /plain: its Open link is written by hand \(opens: "\/goals"\)/);
  } finally {
    stopCanvasServer(root);
    app.kill("SIGTERM");
  }
});

test("the oracle on the Design System canvas: a card whose picture does not load fails, and a system whose every drawn part shows its pictures passes", { skip: NO_SKILL_DEPS, timeout: 240_000 }, async () => {
  const root = scratch();
  const canvas = path.join(root, "design-canvas");
  const system = path.join(canvas, "shots", "_system");
  try {
    mkdirSync(path.join(canvas, "project"), { recursive: true });
    /* No app is needed: the Design System's cards have no Open. The address answers nothing. */
    writeFileSync(path.join(canvas, "settings.json"), JSON.stringify({ appUrl: "http://127.0.0.1:9" }));
    const declaration = { title: "Fixture", note: "The fixture canvas.", viewport: { w: 1440, h: 900 }, frameScale: 0.8, flows: [{ id: "fixture", title: "Fixture", note: "Frames of the fixture app.", screens: [{ id: "plain", label: "Plain", note: "A frame", route: "/plain", kind: "Fixture" }], edges: [] }] };
    writeFileSync(path.join(canvas, "project", "flows.ts"), `export const CANVASES = ${JSON.stringify({ fx: declaration }, null, 2)};\n`);
    const pictures = path.join(SKILL, "tool", "tests", "fixtures", "design-sample-current", "design-canvas", "shots", "_system", "button");
    cpSync(pictures, path.join(system, "button"), { recursive: true });
    const button = systemSet("button", ["states/primary/rest", "states/primary/hover"], [], "primary");
    /* A cell on record whose picture is not on disk: the server answers 404, so the page's picture never loads. */
    const toast = systemSet("toast", ["states/default/rest"]);
    const dialog = systemSet("dialog", [], ["states/default/rest", "states/default/hover"]);
    const manifest = (sets, left = {}) => writeFileSync(path.join(system, "manifest.json"), JSON.stringify({ builtAt: new Date().toISOString(), sets, left }));

    manifest([button, toast, dialog]);
    const broken = await run(root, "check-canvas.mjs", ["--canvas", "design-system"]);
    assert.equal(broken.code, 1, broken.out);
    assert.match(broken.out, /toast: 1 of the 1 picture\(s\) on the card of "Toast" do not load on the canvas page/);
    assert.match(broken.out.trim().split("\n").at(-1), /^FAIL \(\d\): failed frame \d$/);
    assert.doesNotMatch(broken.out, /^\s+- button:/m, "a part whose pictures load is not named");

    /* The failed part left off the tab, the part with a missing picture photographed again: nothing reaches the reviewer broken. */
    mkdirSync(path.join(system, "toast"), { recursive: true });
    cpSync(path.join(system, "button", "states--primary--rest.png"), path.join(system, "toast", "states--default--rest.png"));
    manifest([button, toast], { dialog: { source: dialog.source, stamp: "0", w: 0, h: 0 } });
    const clean = await run(root, "check-canvas.mjs", ["--canvas", "design-system"]);
    assert.equal(clean.code, 0, clean.out);
    assert.equal(clean.out.trim().split("\n").at(-1), "PASS");
  } finally {
    stopCanvasServer(root);
  }
});

test("frames proved by another visit: recorded when every sample passed, and a check that visited nothing (no samples) does not crash", () => {
  assert.deepEqual(provenByProxy({ samples: undefined, clean: [], explored: [], captured: [] }), []);
  assert.deepEqual(provenByProxy({ samples: undefined, clean: [] }), []);
  assert.deepEqual(provenByProxy({ samples: ["a"], clean: ["a"], explored: ["b"], captured: [] }), [{ kind: "explored", ids: ["b"] }]);
  assert.deepEqual(provenByProxy({ samples: ["a"], clean: [], explored: ["b"], captured: ["c"] }), [], "a sample that failed leaves them owed");
  assert.deepEqual(provenByProxy({ samples: [], clean: [], explored: [], captured: ["c"] }), [{ kind: "captured", ids: ["c"] }]);
});
