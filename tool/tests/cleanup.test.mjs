/**
 * The setup cleanup (tool/cleanup.mjs): one item per problem, each with its pictures and one suggestion, measured or read from
 * the code; an item kept as it is never offered again. The crops run in a real browser over a picture made here.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, existsSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";

import { chromium } from "playwright";

import { auditItems, keepItem, readKept, writeAudit } from "../cleanup.mjs";
import { jobOf } from "../components.mjs";

const quiet = "rgba(0, 0, 0, 0)|rgb(100, 100, 100)|0px solid rgb(0, 0, 0)|6px|14px 400|32px|0px 0px|";
const ghost = "rgba(0, 0, 0, 0)|rgb(20, 20, 20)|0px solid rgb(0, 0, 0)|6px|14px 600|36px|8px 12px|14px 600";
const searchLook = "rgb(255, 255, 255)|rgb(0, 0, 0)|1px solid rgb(200, 200, 200)|6px|14px 400|36px|8px 12px|";

/* A project: Button (ghost and solid), Search Field and Media Search Field with one look, two files called Panel, and a part
   nothing imports. */
const index = {
  components: {
    "components/ui/button.tsx": { exports: ["Button"], importers: 40, imports: [] },
    "components/search-field.tsx": { exports: ["SearchField"], importers: 9, imports: [] },
    "components/media/media-search-field.tsx": { exports: ["MediaSearchField"], importers: 2, imports: [] },
    "components/a/panel.tsx": { exports: ["Panel"], importers: 3, imports: [] },
    "components/b/panel.tsx": { exports: ["Panel"], importers: 1, imports: [] },
    "components/old-banner.tsx": { exports: ["OldBanner"], importers: 0, imports: [] },
    "components/media/media-tile.tsx": { exports: ["MediaTile"], importers: 4, imports: [] },
    "app/media/page.tsx": { exports: ["MediaPage"], importers: 0, imports: [] },
  },
};
const cell = (look, extra = {}) => ({ w: 80, h: 36, hash: "abc", ...(look ? { look } : {}), ...extra });
const set = (id, name, source, cells) => ({ id, name, level: "atoms", group: "Ui", source, blocks: [{ id: "variant", title: "Variant", rows: Object.keys(cells).map((row) => ({ id: row, label: row[0].toUpperCase() + row.slice(1) })), columns: [{ id: "default", label: "Default" }], cells: Object.fromEntries(Object.entries(cells).map(([row, one]) => [`variant/${row}/default`, one])) }] });
const system = {
  sets: [
    set("button", "Button", "components/ui/button.tsx", { ghost: cell(ghost), solid: cell("rgb(0, 100, 200)|rgb(255, 255, 255)|0px solid rgb(0, 0, 0)|6px|14px 600|40px|8px 16px|14px 600") }),
    set("search-field", "Search Field", "components/search-field.tsx", { default: cell(searchLook) }),
    set("media-search-field", "Media Search Field", "components/media/media-search-field.tsx", { default: cell(searchLook) }),
    set("panel", "Panel", "components/a/panel.tsx", { default: cell(null) }),
    set("panel-2", "Panel", "components/b/panel.tsx", { default: cell(null) }),
    set("old-banner", "Old Banner", "components/old-banner.tsx", { default: cell(null) }),
  ],
};
const shared = { button: system.sets[0] };
const box = (x, look, by) => ({ x, y: 10, w: 40, h: 32, by, look });
const shots = [
  { canvas: "media", screenId: "picked", file: "picked.png", copies: { button: [box(10, ghost, "MediaTile"), box(60, ghost, "MediaTile"), box(110, quiet, "MediaPage")] } },
  { canvas: "media", screenId: "tray", file: "tray.png", copies: { button: [box(10, ghost, "MediaTile")] } },
];

test("one item per problem: copies by look against the shared part's variants, one look twice, one name twice, a part nothing imports", () => {
  const items = auditItems({ index, system, shared, jobOf, shots });
  const titles = items.map((one) => `${one.kind}: ${one.title} | ${one.suggestion}`);
  assert.deepEqual(titles, [
    "copies: 3 hand-drawn buttons look like Button · Ghost | Replace them with Button, variant Ghost",
    "alike: Search Field and Media Search Field look and work alike | Merge into one Search Field, with a Media variant",
    "names: 2 parts are called Panel | Rename one of them",
    "unused: Old Banner is not used | Remove it (nothing imports it)",
  ]);
  const [copies] = items;
  assert.deepEqual(copies.files, ["components/media/media-tile.tsx"], "the file that wrote them, where the change is made");
  assert.deepEqual(copies.screens.map((one) => one.screenId), ["picked", "tray"]);
  assert.deepEqual(
    copies.screens.map((one) => one.boxes.map((at) => at.x)),
    [[10, 60], [10]],
    "each screen keeps where its copies are, for Where it's used; the copy of another look is not outlined",
  );
  assert.equal(copies.pictures[0].src, "_system/button/variant--ghost--default.png", "the variant they look like is shown beside their crops");
  assert.deepEqual(items[1].pictures.map((one) => one.src), ["_system/search-field/variant--default--default.png", "_system/media-search-field/variant--default--default.png"]);
  assert.deepEqual(items[2].pictures.map((one) => one.caption), ["components/a/panel.tsx", "components/b/panel.tsx"], "the files tell the two apart");
  assert.equal(new Set(items.map((one) => one.id)).size, items.length);
  assert.deepEqual(auditItems({ index, system, shared, jobOf, shots }).map((one) => one.id), items.map((one) => one.id), "ids hold across runs");
});

let browser;
before(async () => {
  browser = await chromium.launch();
});
after(async () => browser?.close());

test("the audit writes its items and the cut-out copies, and an item kept as it is is never offered again", async () => {
  const canvasDir = mkdtempSync(path.join(tmpdir(), "cleanup-test-"));
  mkdirSync(path.join(canvasDir, "shots", "media"), { recursive: true });
  /* A picture of the screen: a light page with dark marks where the copies are. */
  const page = await browser.newPage({ viewport: { width: 200, height: 60 } });
  /* Each copy holds its label (a light line): a box of one flat color holds nothing, so it is never a copy. */
  await page.setContent(`<body style="margin:0;background:#fff">${[10, 60, 110].map((x) => `<div style="position:absolute;left:${x}px;top:10px;width:40px;height:32px;background:#222"><div style="margin:12px 8px;height:8px;background:#eee"></div></div>`).join("")}</body>`);
  for (const file of ["picked.png", "tray.png"]) writeFileSync(path.join(canvasDir, "shots", "media", file), await page.screenshot());
  await page.close();
  writeFileSync(path.join(canvasDir, "shots", "media", "manifest.json"), JSON.stringify({ shots: shots.map(({ canvas: _canvas, ...one }) => one) }));

  const first = await writeAudit({ canvasDir, index, system, shared, jobOf, browser });
  /* MediaPage's one copy is no item: a copies item needs two. */
  assert.equal(first.items.length, 4);
  const written = JSON.parse(readFileSync(path.join(canvasDir, "generated", "cleanup.json"), "utf8"));
  assert.equal(written.items.length, 4);
  const crops = written.items[0].pictures.filter((one) => one.src.startsWith("_cleanup/"));
  assert.equal(crops.length, 3, "one crop per copy shown, one screen first");
  for (const one of crops) assert.ok(existsSync(path.join(canvasDir, "shots", one.src)), `${one.src} was written`);
  assert.equal(crops[0].caption, "picked", "a crop is named by its screen");

  keepItem(canvasDir, written.items[3].id);
  assert.deepEqual(Object.keys(readKept(canvasDir)[written.items[3].id]), ["at"], "a kept item records the day only");
  const second = await writeAudit({ canvasDir, index, system, shared, jobOf, browser });
  assert.equal(second.items.length, 3);
  assert.equal(second.kept, 1);
  assert.ok(!second.items.some((one) => one.id === written.items[3].id), "the kept item is gone for good");
});
