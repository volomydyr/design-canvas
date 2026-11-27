/**
 * The Design System chosen from what the captured screens draw (tool/system-generate.mjs): which parts the shots' `drew` records
 * select, the scope (this canvas or every canvas) and its estimate, and snap building it only when asked. No app,
 * no browser.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { pageCanvases } from "../page-canvases.mjs";
import { framesOf, partsOf, runCanvases, systemWork } from "../snap.mjs";
import {
  aboutTime,
  buildSeconds,
  chooseParts,
  drawnUses,
  estimateLines,
  measuredJob,
  pageSizedDrawn,
  screenName,
  partLabel,
  readsPoorly,
  writesComponent,
  partOf,
  readSystemScope,
  recordTiming,
  scopeEstimate,
  setsFor,
  sharedDrawn,
  shotsOf,
  writeSystemScope,
} from "../system-generate.mjs";

const TOOL = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "system-generate.mjs");
const part = (exports, extra = {}) => ({ exports, imports: [], props: {}, draws: [], importers: 1, decisions: [], ...extra });
const box = (w, h) => ({ x: 0, y: 0, w, h });
const at = (file, w = 40, h = 20) => ({ file, boxes: [box(w, h)] });

const index = {
  components: {
    "components/ui/dialog.tsx": part(["Dialog", "DialogContent", "DialogTitle"], { importers: 1 }),
    "components/ui/button.tsx": part(["Button", "buttonVariants"], { importers: 9 }),
    "components/ui/unused.tsx": part(["Unused"], { importers: 4 }),
    "components/kit/kit-button.tsx": part(["KitPrimary", "KitSecondary"], { importers: 1 }),
    "components/piece/price-tag.tsx": part(["PriceTag"], { importers: 1 }),
    "components/piece/two-files.tsx": part(["TwoFiles"], { importers: 2 }),
    "components/piece/big-board.tsx": part(["BigBoard"], { importers: 3 }),
    "components/piece/details-card.tsx": part(["DetailsCard"], { importers: 3 }),
    "components/providers/theme.tsx": part(["ThemeProvider"], { importers: 3 }),
    "app/product/page.tsx": part(["ProductPage"], { importers: 0 }),
    "app/product/product-view.tsx": part(["ProductView"], { importers: 1, importedBy: ["app/product/page.tsx"] }),
  },
  raw: {},
};

/* Three screens of one canvas, one of another, each a laptop's first screen. */
const FRAME = { w: 1440, h: 900 };
const shots = [
  {
    canvas: "product",
    screenId: "a",
    frame: FRAME,
    drew: {
      ProductPage: at("app/product/page.tsx", 1440, 900),
      ProductView: at("app/product/product-view.tsx", 1440, 900),
      DialogContent: at("components/ui/dialog.tsx", 500, 400),
      DialogTitle: at("components/ui/dialog.tsx"),
      KitPrimary: at("components/kit/kit-button.tsx"),
      KitSecondary: at("components/kit/kit-button.tsx"),
      PriceTag: at("components/piece/price-tag.tsx"),
      TwoFiles: at("components/piece/two-files.tsx"),
      BigBoard: at("components/piece/big-board.tsx", 1200, 800),
      DetailsCard: at("components/piece/details-card.tsx", 300, 200),
      ThemeProvider: at("components/providers/theme.tsx", 1440, 900),
      Link: { lib: true, boxes: [box(40, 20)] },
    },
  },
  { canvas: "product", screenId: "b", frame: FRAME, drew: { KitPrimary: at("components/kit/kit-button.tsx"), BigBoard: at("components/piece/big-board.tsx", 1200, 800), DetailsCard: at("components/piece/details-card.tsx", 300, 200), Link: { lib: true, boxes: [box(40, 20)] } } },
  { canvas: "product", screenId: "c", drew: null },
  { canvas: "stock", screenId: "a", frame: FRAME, drew: { Button: at("components/ui/button.tsx"), PriceTag: at("components/piece/price-tag.tsx") } },
];

test("a drawn component belongs to its file's shortest export it starts with: a dialog's content and title are the dialog", () => {
  assert.equal(partOf("DialogContent", ["Dialog", "DialogContent", "DialogTitle"]), "Dialog");
  assert.equal(partOf("Dialog", ["Dialog", "DialogContent"]), "Dialog");
  assert.equal(partOf("KitSecondary", ["KitPrimary", "KitSecondary"]), "KitSecondary", "two parts of one file stay two");
  assert.equal(partOf("Buttonish", ["Button"]), "Buttonish", "only at a word boundary");
});

test("the screens choose the parts: shared ones only, library parts any screen draws, never page-sized, never undrawn", () => {
  const { uses, libs } = drawnUses(index, shots.filter((one) => one.canvas === "product"));
  const chosen = sharedDrawn(index, uses);
  assert.deepEqual(
    chosen.map((one) => `${one.part} ${one.screens}`),
    ["DetailsCard 2", "KitPrimary 2", "Dialog 1", "TwoFiles 1"],
    [
      "KitPrimary and DetailsCard: two screens; Dialog: a components/ui part, one screen is enough; TwoFiles: one screen, two importing files.",
      "Out: KitSecondary and PriceTag (one screen, one file), BigBoard and the view (more than half the screen both ways), the page (a route file),",
      "the provider, Button and Unused (no screen of this canvas draws them, whatever imports them).",
    ].join(" "),
  );
  assert.deepEqual([...libs.keys()], ["Link"], "a library export with no project file is counted apart");
  assert.equal(libs.get("Link").size, 2);
});

test("a part named as a whole surface stays out outside the shared folders, as the code's rule had it", () => {
  const surfaced = { components: { "components/piece/side-panel.tsx": part(["SidePanel"]), "components/common/empty-view.tsx": part(["EmptyView"]) } };
  const drew = { SidePanel: at("components/piece/side-panel.tsx"), EmptyView: at("components/common/empty-view.tsx") };
  const { uses } = drawnUses(surfaced, [
    { canvas: "x", screenId: "1", drew },
    { canvas: "x", screenId: "2", drew },
  ]);
  assert.deepEqual(sharedDrawn(surfaced, uses).map((one) => one.part), ["EmptyView"]);
});

test("a name several files export is credited by file, never by name: the file its writer imports that name from", () => {
  const twins = {
    components: {
      "a/header.tsx": part(["Header"], { importers: 1 }),
      "b/header.tsx": part(["Header"], { importers: 5 }),
      "a/page-view.tsx": part(["PageView"], { imports: ["a/header.tsx"] }),
      "c/both.tsx": part(["Both"], { imports: ["a/header.tsx", "b/header.tsx"] }),
    },
  };
  const texts = {
    "a/page-view.tsx": 'import { Header } from "./header";\n',
    "c/both.tsx": 'import { Header } from "../a/header";\nimport { Header as Top } from "../b/header";\n',
  };
  const readFile = (file) => texts[file] ?? null;
  const header = (extra = {}) => ({ files: ["a/header.tsx", "b/header.tsx", "gone/header.tsx"], boxes: [box(40, 20)], ...extra });
  const keys = (drew) => [...drawnUses(twins, [{ canvas: "x", screenId: "1", frame: FRAME, drew }], { readFile }).uses.keys()].filter((key) => key.includes("Header")).sort();
  /* Each writer's instances (a development build's `writers`) go to the file that writer imports the name from. */
  assert.deepEqual(keys({ Header: header({ boxes: [], writers: [{ from: "a/page-view.tsx", boxes: [box(40, 20)] }] }) }), ["a/header.tsx#Header"]);
  assert.deepEqual(keys({ Header: header({ boxes: [], writers: [{ from: "c/both.tsx", boxes: [box(40, 20)] }] }) }), ["a/header.tsx#Header", "b/header.tsx#Header"], "a writer importing the name from both files (one under an alias) may draw either");
  /* No writers kept: the file a file drawn on the shot imports that very name from. */
  assert.deepEqual(keys({ Header: header(), PageView: at("a/page-view.tsx") }), ["a/header.tsx#Header"]);
  /* Nothing to go by: nothing is credited, never the most imported file. */
  assert.deepEqual(keys({ Header: header() }), []);
});

test("one visible box, one part: a wrapper drawing the same box is the part there, recorded or, on an older shot, by its imports", () => {
  const kits = {
    components: {
      "components/kit/kit-button.tsx": part(["KitButton"], { imports: ["components/tasks/ui-button.tsx"] }),
      "components/tasks/ui-button.tsx": part(["TasksButton"], { imports: ["components/ui/button.tsx"] }),
      "components/ui/button.tsx": part(["Button"]),
    },
  };
  const kitBox = { x: 10, y: 10, w: 90, h: 32 };
  const plainBox = { x: 200, y: 10, w: 90, h: 32 };
  const credited = (drew) => {
    const { uses } = drawnUses(kits, [{ canvas: "x", screenId: "1", frame: FRAME, drew }]);
    return Object.fromEntries([...uses.values()].map((use) => [use.part, use.sizes.map((one) => one.box.x)]));
  };
  /* Recorded: the inner ones are marked `in` the one around them. */
  assert.deepEqual(
    credited({
      KitButton: { file: "components/kit/kit-button.tsx", boxes: [kitBox] },
      TasksButton: { file: "components/tasks/ui-button.tsx", boxes: [{ ...kitBox, in: "KitButton" }] },
      Button: { file: "components/ui/button.tsx", boxes: [{ ...kitBox, in: "TasksButton" }, plainBox] },
    }),
    { KitButton: [10], Button: [200] },
    "the kit's box is the kit's; the library Button keeps only the one a screen placed itself",
  );
  /* An older shot: the same box drawn by a part whose file reaches this one through its imports. */
  assert.deepEqual(
    credited({
      KitButton: { file: "components/kit/kit-button.tsx", boxes: [kitBox] },
      TasksButton: { file: "components/tasks/ui-button.tsx", boxes: [kitBox] },
      Button: { file: "components/ui/button.tsx", boxes: [kitBox, plainBox] },
    }),
    { KitButton: [10], Button: [200] },
  );
});

test("page-sized by both sides of the first screen, never by width alone: a pager runs the page's width and is a part", () => {
  const frame = { w: 1440, h: 900 };
  assert.equal(pageSizedDrawn([{ box: box(1112, 48), frame }]), false, "a pager");
  assert.equal(pageSizedDrawn([{ box: box(1327, 800), frame }, { box: box(1327, 72), frame }, { box: box(1327, 820), frame }]), true, "a view, on most of its screens");
  assert.equal(pageSizedDrawn([{ box: box(402, 874), frame: { w: 402, h: 874 } }]), true, "a phone layout");
  assert.equal(pageSizedDrawn([{ box: box(600, 500), frame }]), false, "a dialog");
});

test("a component its file keeps to itself is a part of that file when its file is drawn on the screen, and an icon never is", () => {
  const local = {
    components: {
      "components/piece/view.tsx": part(["PieceView"], { draws: ["WindowTabBar", "X"] }),
      "components/other/helper.tsx": part(["Helper"], { draws: ["WindowTabBar"] }),
    },
  };
  const texts = { "components/piece/view.tsx": "function WindowTabBar() { return <div />; }\nexport function PieceView() { return <WindowTabBar />; }\n", "components/other/helper.tsx": "function WindowTabBar() { return <nav />; }\n" };
  const shot = (screenId) => ({ canvas: "x", screenId, frame: FRAME, drew: { PieceView: at("components/piece/view.tsx", 600, 400), WindowTabBar: { lib: true, boxes: [box(600, 40)] }, X: { lib: true, boxes: [box(16, 16)] } } });
  const { uses, libs } = drawnUses(local, [shot("1"), shot("2")], { readFile: (file) => texts[file] ?? null });
  const chosen = sharedDrawn(local, uses).filter((one) => one.local);
  assert.deepEqual(chosen.map((one) => [one.part, one.file, one.screens]), [["WindowTabBar", "components/piece/view.tsx", 2]]);
  assert.deepEqual([...libs.keys()], ["X"], "an icon no project file defines stays a library's");
});

test("a part is grouped by what it draws: its recorded root and box, never words in its name", () => {
  const sized = (w, h) => [{ box: box(w, h), frame: FRAME }];
  const job = (root, w, h) => measuredJob({ roots: new Map(root ? [[root, 1]] : []), sizes: sized(w, h) });
  assert.equal(job("button", 120, 32), "button");
  assert.equal(job("button", 400, 40), null, "a pressable row is a row, not a button");
  assert.equal(job("div[role=dialog]", 600, 500), "dialog");
  assert.equal(job("button[role=combobox]", 200, 36), "select");
  assert.equal(job("input", 240, 36), "text field");
  assert.equal(job("section", 320, 200), "card");
  assert.equal(job("span", 120, 24), null);
  /* No root recorded: what the code returns, followed through a kit to the library. */
  assert.equal(measuredJob({ roots: new Map(), sizes: sized(90, 32) }, () => "button"), "button");
  assert.equal(measuredJob({ roots: new Map(), sizes: sized(500, 40) }, () => "button"), null);
});

test("the sets are the chosen parts, each with how many screens draw it; without the shots, none", () => {
  const { uses } = drawnUses(index, shots);
  const drawn = sharedDrawn(index, uses);
  const sets = setsFor(index, { fileFrom: (file) => file, drawn });
  assert.deepEqual(sets.map((one) => [one.id, one.screens]).sort(), [["button", 1], ["details-card", 2], ["dialog", 1], ["kit-primary", 2], ["price-tag", 2], ["two-files", 1]]);
  assert.ok(!sets.some((one) => one.id === "unused"), "a part no screen draws is never on it");
  assert.deepEqual(setsFor(index, { fileFrom: (file) => file }), [], "no screen recorded what it draws: nothing made up from the code");
});

/** A project with two canvases' shots on disk, and the component files the index reads. */
function project() {
  const root = mkdtempSync(path.join(tmpdir(), "system-scope-"));
  const write = (rel, text) => {
    mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    writeFileSync(path.join(root, rel), text);
  };
  write("components/ui/button.tsx", 'export function Button(props) { return <button {...props} />; }\n');
  write("components/ui/dialog.tsx", "export function Dialog({ children }) { return <div>{children}</div>; }\nexport function DialogContent({ children }) { return <section>{children}</section>; }\n");
  write("components/piece/price-tag.tsx", "export function PriceTag() { return <span>$1</span>; }\n");
  write("app/product/page.tsx", 'import { PriceTag } from "../../components/piece/price-tag";\nexport default function Page() { return <main><PriceTag /></main>; }\n');
  write("app/stock/page.tsx", 'import { Button } from "../../components/ui/button";\nexport default function Page() { return <main><Button /></main>; }\n');
  const manifest = (list) => `${JSON.stringify({ shots: list }, null, 2)}\n`;
  write(
    "design-canvas/shots/product/manifest.json",
    manifest([
      { screenId: "a", url: "/product", drew: { PriceTag: at("components/piece/price-tag.tsx"), DialogContent: at("components/ui/dialog.tsx", 400, 300) } },
      { screenId: "b", url: "/product", drew: { PriceTag: at("components/piece/price-tag.tsx") } },
    ]),
  );
  write("design-canvas/shots/stock/manifest.json", manifest([{ screenId: "a", url: "/stock", drew: { Button: at("components/ui/button.tsx") } }, { screenId: "old", url: "/stock" }]));
  write("design-canvas/shots/_system/.keep", "");
  return root;
}
/* The parts chosen from what the screens draw (`--from-screens`): a web app drawn on the specimen page is built from its code. */
const run = (root, ...args) => spawnSync(process.execPath, [TOOL, ...args, "--from-screens", "--project", root], { encoding: "utf8" });

test("the scope: this canvas's shots or every canvas's, the Design System's own folders never", () => {
  const root = project();
  try {
    const canvasDir = path.join(root, "design-canvas");
    assert.deepEqual(shotsOf(canvasDir, { scope: "canvas", canvases: ["product"] }).slugs, ["product"]);
    assert.deepEqual(shotsOf(canvasDir, { scope: "all" }).slugs, ["product", "stock"]);
    assert.equal(shotsOf(canvasDir, { scope: "canvas" }).scope, "all", "no canvas named: every canvas");
    assert.equal(shotsOf(canvasDir, { scope: "all" }).shots.length, 4);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("the estimate: both scopes' parts and times from this project's measurements, and nothing written", () => {
  const root = project();
  try {
    const canvasDir = path.join(root, "design-canvas");
    const before = run(root, "--estimate", "--canvas", "product");
    assert.equal(before.status, 0, before.stderr);
    assert.match(before.stdout, /this canvas \(product, 2 screens\): about 2 parts, time not measured yet/);
    assert.match(before.stdout, /every canvas \(product, stock, 4 screens\): about 3 parts, time not measured yet; 1 screens record nothing yet/);
    assert.match(before.stdout, /the app has 2 pages; the canvases hold 2 of them/);
    assert.equal(existsSync(path.join(canvasDir, "generated", "system.tsx")), false, "the estimate writes no sets");
    /* A screen capture measured: a part taken as long as a frame. Then a Design System build measured: its own rate wins. */
    recordTiming(canvasDir, "capture", { count: 100, ms: 60_000 });
    assert.deepEqual(buildSeconds(canvasDir, 10), { seconds: 6, from: "the last screen capture here: 100 frames in 60s, a part taking as long as a frame" });
    recordTiming(canvasDir, "system", { count: 70, ms: 70_000 });
    assert.equal(buildSeconds(canvasDir, 120).seconds, 120);
    const after = run(root, "--estimate", "--canvas", "product");
    assert.match(after.stdout, /this canvas \(product, 2 screens\): about 2 parts, under a minute/);
    assert.match(after.stdout, /times from the last Design System build here: 70 parts in 70s/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a time in the question's words", () => {
  assert.equal(aboutTime(null), "time not measured yet");
  assert.equal(aboutTime(20), "under a minute");
  assert.equal(aboutTime(70), "about 1 minute");
  assert.equal(aboutTime(150), "about 3 minutes");
});

test("--scope builds from the chosen screens and is kept for the next run; with no recorded screen, it says to capture them", () => {
  const root = project();
  try {
    const canvasDir = path.join(root, "design-canvas");
    const generated = () => readFileSync(path.join(canvasDir, "generated", "system-plan.json"), "utf8");
    const one = run(root, "--scope", "canvas", "--canvas", "product");
    assert.equal(one.status, 0, one.stderr);
    assert.match(one.stdout, /chosen from what the screens of this canvas \(product\) draw: 2 of 2 screens/);
    assert.match(generated(), /"price-tag"/);
    assert.match(generated(), /"dialog"/);
    assert.doesNotMatch(generated(), /"button"/, "the stock canvas's Button is not this canvas's");
    assert.deepEqual(readSystemScope(canvasDir), { scope: "canvas", canvases: ["product"] });
    /* A later run with no flag builds the same scope. */
    assert.match(run(root).stdout, /this canvas \(product\)/);
    const all = run(root, "--scope", "all");
    assert.match(all.stdout, /every canvas \(product, stock\) draw: 3 of 4 screens recorded it;.*; 1 screens were captured before/);
    assert.match(generated(), /"button"/);
    assert.deepEqual(readSystemScope(canvasDir), { scope: "all", canvases: [] });
    assert.notEqual(run(root, "--scope", "everything").status, 0, "a scope it does not know");
    /* No shot records what it draws: no Design System, and the way to get one, said in its output. */
    for (const slug of ["product", "stock"]) writeFileSync(path.join(canvasDir, "shots", slug, "manifest.json"), JSON.stringify({ shots: [{ screenId: "a", url: "/" }] }));
    const bare = run(root);
    assert.match(bare.stdout, /no Design System yet: no captured screen of every canvas \(product, stock\) records what it draws/);
    assert.equal(JSON.parse(generated()).sets.length, 0);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("estimate lines name the pages no canvas holds, and the way to put them in", () => {
  const root = project();
  try {
    const canvasDir = path.join(root, "design-canvas");
    writeFileSync(path.join(root, "app", "tasks.tsx"), "");
    mkdirSync(path.join(root, "app", "tasks"), { recursive: true });
    writeFileSync(path.join(root, "app", "tasks", "page.tsx"), "export default function Page() { return <main />; }\n");
    const estimate = scopeEstimate(root, canvasDir, { components: {} }, { canvases: ["product"] });
    assert.deepEqual(estimate.pages, { app: 3, held: 2 });
    assert.match(estimateLines(estimate).at(-1), /the app has 3 pages; the canvases hold 2 of them: to put more of the app in the Design System, put more of the app on a canvas/);
    assert.equal(chooseParts(canvasDir, { components: {} }, { scope: "canvas", canvases: ["product"] }).recorded, 2);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("snap builds the Design System only when asked: not for a scope chosen before, nor for one already built", () => {
  const root = project();
  try {
    const canvasDir = path.join(root, "design-canvas");
    assert.equal(systemWork({ canvasDir }), "off", "no Design System, no scope chosen, none asked");
    assert.equal(systemWork({ canvasDir, asked: "all" }), "asked");
    writeSystemScope(canvasDir, { scope: "canvas", canvases: ["product"] });
    assert.equal(systemWork({ canvasDir }), "off", "chosen before");
    rmSync(path.join(canvasDir, "project", "system-scope.json"));
    writeFileSync(path.join(canvasDir, "shots", "_system", "manifest.json"), JSON.stringify({ sets: [{ id: "a" }, { id: "b" }], left: { c: {} } }));
    assert.equal(systemWork({ canvasDir }), "off", "a Design System already built is kept as it is");
    assert.equal(partsOf(canvasDir), 3, "its sets and the ones it left out");
    assert.equal(framesOf(canvasDir, "stock"), 2);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("the canvas scope is always named canvases: snap passes the ones its run writes, and none named is refused", () => {
  const root = project();
  try {
    const canvasDir = path.join(root, "design-canvas");
    /* No explore yet, or one canvas for the run: the run's own slug. */
    assert.deepEqual(runCanvases({ canvasDir, slug: "product" }), ["product"]);
    assert.deepEqual(runCanvases({ canvasDir, slug: "whole", together: true }), ["whole"]);
    /* A whole-product run: the page canvases its explorer output splits into, the slugs the run declares. */
    const explored = {
      flows: [
        {
          id: "run",
          screens: [
            { id: "tasks", label: "Tasks", route: "/tasks" },
            { id: "stock", label: "Stock", route: "/stock" },
          ],
          edges: [],
        },
      ],
    };
    mkdirSync(path.join(canvasDir, "generated"), { recursive: true });
    writeFileSync(path.join(canvasDir, "generated", "product.json"), JSON.stringify(explored));
    const pages = pageCanvases(explored, { taken: ["design-system", "product"] }).map((page) => page.slug);
    assert.equal(pages.length, 2);
    assert.deepEqual(runCanvases({ canvasDir, slug: "product" }), pages);
    /* "This canvas" with none named has no number of its own, and a canvas scope with none named is refused. */
    const bare = run(root, "--estimate");
    assert.equal(bare.status, 0, bare.stderr);
    assert.match(bare.stdout, /this canvas: none named/);
    const refused = run(root, "--scope", "canvas");
    assert.notEqual(refused.status, 0);
    assert.match(refused.stderr, /--scope canvas reads the canvases --canvas names/);
    /* Named, the two scopes count differently. */
    const named = run(root, "--estimate", "--canvas", "product");
    assert.match(named.stdout, /this canvas \(product, 2 screens\): about 2 parts/);
    assert.match(named.stdout, /every canvas \(product, stock, 4 screens\): about 3 parts/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a pass-through in its own file is no part of its own: a dialog that only returns its general dialog is the dialog", () => {
  const same = { components: { "components/stock/stock-dialog.tsx": part(["StockDialog"], { importers: 2 }) } };
  const text = "function GeneralStockDialog() { return <div />; }\nexport function StockDialog(props) { return <GeneralStockDialog {...props} />; }\n";
  const shot = (screenId) => ({
    canvas: "x",
    screenId,
    frame: FRAME,
    drew: { StockDialog: at("components/stock/stock-dialog.tsx", 500, 400), GeneralStockDialog: { lib: true, boxes: [box(500, 400)] } },
  });
  const readFile = () => text;
  const { uses } = drawnUses(same, [shot("1"), shot("2")], { readFile });
  assert.deepEqual(sharedDrawn(same, uses, { readFile }).map((one) => one.part), ["StockDialog"]);
});

test("a section is not a part: one that holds two or more kept parts, each a fifth of it or more, on most of its screens", () => {
  const files = {
    components: {
      "components/hero/snapshot.tsx": part(["Snapshot", "GeneralCard"]),
      "components/hero/field.tsx": part(["Field"]),
    },
  };
  const at2 = (file, x, y, w, h) => ({ file, boxes: [{ x, y, w, h }] });
  const shot = (screenId) => ({
    canvas: "x",
    screenId,
    frame: FRAME,
    drew: {
      Snapshot: at2("components/hero/snapshot.tsx", 0, 0, 960, 200),
      GeneralCard: { file: "components/hero/snapshot.tsx", boxes: [{ x: 0, y: 0, w: 470, h: 200 }, { x: 490, y: 0, w: 470, h: 200 }] },
      Field: { file: "components/hero/field.tsx", boxes: [{ x: 10, y: 40, w: 450, h: 30 }, { x: 10, y: 80, w: 450, h: 30 }] },
    },
  });
  const { uses } = drawnUses(files, [shot("1"), shot("2")]);
  assert.deepEqual(sharedDrawn(files, uses).map((one) => one.part).sort(), ["Field", "GeneralCard"], "the snapshot holds two cards; a card holding two small fields stays a card");
});

test("a part's name as its screens spell it, code tokens no screen shows dropped", () => {
  assert.equal(screenName("AcmeAiPill", new Set(["Describe with AcmeAI"])), "AcmeAI Pill");
  assert.equal(screenName("F2CountedStockDetails", new Set(["Counted stock", "Details"])), "Counted Stock Details");
  assert.equal(screenName("F2CountedStockDetails", new Set(["F2 report"])), "F2 Counted Stock Details", "a token the screen shows stays");
  assert.equal(screenName("ProductTypeInputSelector", new Set()), "Product Type Input Selector");
  assert.equal(screenName("LibraryRow", new Set(["LIBRARY"])), "Library Row", "a label in capitals is styling, not spelling");
});

test("pages, plumbing and one-job dialogs are not parts; a dialog two surfaces open is", () => {
  const files = {
    components: {
      "app/inquiries/archive.tsx": part(["Archive"], { importers: 3 }),
      "components/ui/form.tsx": part(["FormItem"]),
      "components/stock/arrival-dialog.tsx": part(["ArrivalDialog"], { importers: 5 }),
      "components/kit/action-dialog.tsx": part(["ActionDialog"], { importers: 1 }),
      "components/stock/a.tsx": part(["StockA"]),
      "components/stock/b.tsx": part(["StockB"]),
    },
  };
  const rec = (file, extra = {}) => ({ file, boxes: [box(300, 200)], ...extra });
  const shot = (screenId) => ({
    canvas: "x",
    screenId,
    frame: FRAME,
    drew: {
      Archive: rec("app/inquiries/archive.tsx", { paints: true }),
      FormItem: rec("components/ui/form.tsx", { paints: false }),
      ArrivalDialog: rec("components/stock/arrival-dialog.tsx", { paints: true, roles: ["div[role=dialog]"], by: ["StockA"] }),
      ActionDialog: rec("components/kit/action-dialog.tsx", { paints: true, roles: ["div[role=dialog]"], by: screenId === "1" ? ["StockA"] : ["StockB"] }),
    },
  });
  const { uses } = drawnUses(files, [shot("1"), shot("2")]);
  assert.deepEqual(sharedDrawn(files, uses).map((one) => [one.part, one.job]), [["ActionDialog", "dialog"]]);
});

test("one name in two files where one renders the other: the outer one only", () => {
  const files = {
    components: {
      "components/kit/page-note.tsx": part(["PageNote"]),
      "components/tasks/primitives.tsx": part(["PageNote"], { imports: ["components/kit/page-note.tsx"] }),
    },
  };
  const texts = { "components/tasks/primitives.tsx": 'import { PageNote as KitNote } from "../kit/page-note";\nexport function PageNote(props) { return <section><PageNote {...props} /></section>; }\n' };
  const at2 = (file, y) => ({ file, boxes: [{ x: 0, y, w: 300, h: 40 }], paints: true });
  const shot = (screenId) => ({ canvas: "x", screenId, frame: FRAME, drew: { PageNote: { files: ["components/kit/page-note.tsx", "components/tasks/primitives.tsx"], writers: [{ from: "components/tasks/primitives.tsx", boxes: [{ x: 0, y: 0, w: 300, h: 40 }] }], boxes: [{ x: 0, y: 100, w: 300, h: 40 }] } } });
  const { uses } = drawnUses(files, [shot("1"), shot("2")], { readFile: (file) => texts[file] ?? null });
  void at2;
  assert.ok(sharedDrawn(files, uses, { readFile: (file) => texts[file] ?? null }).length <= 1, "never both");
});

test("a part's name: its steady label on the screens, else its steady heading, else its code name as the screens spell it", () => {
  const use = (labels, nears = {}, part = "ProductAILimit") => ({ part, screens: new Set(["1", "2", "3"]), words: new Set(), labels: new Map(Object.entries(labels)), nears: new Map(Object.entries(nears)) });
  assert.equal(partLabel(use({ "Acme's monthly limit": 3 }), "dialog"), "Acme's monthly limit", "a dialog's own title, AILimit never on the screen");
  assert.equal(partLabel(use({ General: 3 }, {}, "ProductIdentity")), "Product Identity", "a heading inside a container is not its name");
  assert.equal(partLabel(use({ Save: 3 }, {}, "Button")), "Button", "a kind word keeps the code name");
  assert.equal(partLabel({ ...use({ "Product Details": 3 }, {}, "GeneralCard"), words: new Set(["General"]) }), "General Card", "a name the screen shows stays");
  assert.equal(partLabel(use({}, { "AI Output Language": 3 }, "AiOutputLanguageSelect")), "Ai Output Language Select", "only a dialog takes its title");
});

test("a part's job: its own dialog, else what its name says, before the trigger that fills it", () => {
  const sized = [{ box: box(200, 36), frame: FRAME }];
  assert.equal(measuredJob({ part: "UnitSelect", roles: new Set(["button~trigger"]), roots: new Map([["button~trigger", 3]]), sizes: sized }), "select");
  assert.equal(measuredJob({ part: "GeneralCard", roles: new Set(), roots: new Map([["section", 3]]), sizes: sized }), "card");
  assert.equal(measuredJob({ part: "ProductStock", roles: new Set(["div[role=dialog]", "button"]), roots: new Map([["div[role=dialog]", 3]]), sizes: sized }), "dialog", "its root is the dialog");
  assert.equal(measuredJob({ part: "ProductPrice", roles: new Set(["div[role=dialog]", "input"]), roots: new Map([["div", 3]]), sizes: sized }), null, "a list it opens is not what it is");
});

test("a pass-through handed its child gives the box to the child; a wrapper whose code writes the part inside it keeps it", () => {
  const files = {
    components: {
      "components/access/start-gate.tsx": part(["StartGateReason"], { importers: 9 }),
      "components/kit/kit-button.tsx": part(["KitButton"], { importers: 9, imports: ["components/ui/button.tsx"] }),
      "components/ui/button.tsx": part(["Button"], { importers: 9 }),
    },
  };
  const texts = {
    "components/access/start-gate.tsx": "export function StartGateReason({ children }) { return <span>{cloneElement(children)}</span>; }\n",
    "components/kit/kit-button.tsx": 'import { Button as Base } from "../ui/button";\nexport function KitButton(props) { return <Base {...props} />; }\n',
  };
  const b = { x: 10, y: 10, w: 90, h: 32 };
  const shot = (screenId) => ({
    canvas: "x",
    screenId,
    frame: FRAME,
    drew: {
      StartGateReason: { file: "components/access/start-gate.tsx", boxes: [b], paints: false, by: ["Screen"] },
      KitButton: { file: "components/kit/kit-button.tsx", boxes: [{ ...b, in: "StartGateReason" }], paints: false, by: ["StartGateReason"] },
      Button: { file: "components/ui/button.tsx", boxes: [{ ...b, in: "KitButton" }], paints: true, by: ["KitButton"] },
    },
  });
  const readFile = (file) => texts[file] ?? null;
  const { uses } = drawnUses(files, [shot("1"), shot("2")], { readFile });
  assert.deepEqual(sharedDrawn(files, uses, { readFile }).map((one) => one.part), ["KitButton"]);
  assert.equal(writesComponent(texts["components/kit/kit-button.tsx"], "KitButton", "Button"), true, "under the name it is imported as");
  assert.equal(writesComponent(texts["components/access/start-gate.tsx"], "StartGateReason", "KitButton"), false);
});

test("a section-like part is a part only when reused: written by two components", () => {
  const files = {
    components: {
      "components/stock/chooser.tsx": part(["Chooser"], { importers: 2 }),
      "components/stock/stock-dialog.tsx": part(["StockDialog"]),
      "app/stock/page-view.tsx": part(["StockPage"]),
      "components/pd/record-view.tsx": part(["RecordView"]),
      "components/pd/documents.tsx": part(["Documents"], { importers: 1 }),
      "components/ui/input.tsx": part(["Input"], { importers: 9 }),
      "components/ui/label.tsx": part(["Label"], { importers: 9 }),
    },
  };
  const held = (x) => ({ Input: { file: "components/ui/input.tsx", boxes: [{ x: x + 10, y: 10, w: 100, h: 30 }], paints: true, by: ["Q"] }, Label: { file: "components/ui/label.tsx", boxes: [{ x: x + 10, y: 50, w: 100, h: 20 }], paints: true, by: ["Q"] } });
  const shot = (screenId, url, chooserBy) => ({
    canvas: "x",
    screenId,
    url,
    frame: FRAME,
    drew: {
      Chooser: { file: "components/stock/chooser.tsx", boxes: [{ x: 0, y: 0, w: 300, h: 200 }], paints: true, by: [chooserBy] },
      Documents: { file: "components/pd/documents.tsx", boxes: [{ x: 400, y: 0, w: 300, h: 200 }], paints: true, by: ["RecordView"] },
      ...held(0),
      Input2: undefined,
    },
  });
  const shots = [shot("1", "/product/1", "StockDialog"), shot("2", "/stock", "StockPage")].map((one) => ({ ...one, drew: Object.fromEntries(Object.entries(one.drew).filter(([, v]) => v)) }));
  delete shots[1].drew.Documents;
  shots.push({ ...shot("3", "/product/2", "StockDialog"), drew: { Documents: shots[0].drew.Documents, InputB: { file: "components/ui/input.tsx", boxes: [{ x: 410, y: 10, w: 100, h: 30 }], paints: true, by: ["Q"] }, LabelB: { file: "components/ui/label.tsx", boxes: [{ x: 410, y: 50, w: 100, h: 20 }], paints: true, by: ["Q"] } } });
  for (const one of shots) Object.assign(one.drew, { InputB: { file: "components/ui/input.tsx", boxes: [{ x: 410, y: 10, w: 100, h: 30 }], paints: true, by: ["Q"] }, LabelB: { file: "components/ui/label.tsx", boxes: [{ x: 410, y: 50, w: 100, h: 20 }], paints: true, by: ["Q"] } });
  const { uses } = drawnUses(files, shots);
  const chosen = sharedDrawn(files, uses).map((one) => one.part);
  assert.ok(chosen.includes("Chooser"), "two writers");
  assert.ok(!chosen.includes("Documents"), "one panel's content, one writer, one page");
});

test("names that read poorly are flagged, never renamed: a code word, a typo of a kind word, only shape words", () => {
  assert.equal(readsPoorly("EnumRowEditor"), true);
  assert.equal(readsPoorly("SubPannel"), true);
  assert.equal(readsPoorly("RowTile"), true);
  assert.equal(readsPoorly("MediaCheckboxComponent"), true);
  assert.equal(readsPoorly("PageNote"), false);
  assert.equal(readsPoorly("NotesTab"), false);
  assert.equal(readsPoorly("KitButton"), false);
});
