/**
 * What a shot draws, part by part (tool/drawn-parts.mjs), measured in a real page whose elements carry the records a React
 * development build keeps (`__reactFiber$…` with `_debugOwner`), written by hand here so no app has to run.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import { chromium } from "playwright";

import { drawnPartNames, drawnParts, elementLook } from "../drawn-parts.mjs";

/** A record's place and boxes, without what it says about its roles, writers and words (asserted on their own). */
const placed = ({ file, files, lib, root, boxes }) => ({ ...(file ? { file } : {}), ...(files ? { files } : {}), ...(lib ? { lib } : {}), ...(root ? { root } : {}), boxes });

let browser;
let page;
before(async () => {
  browser = await chromium.launch();
  page = await browser.newPage({ viewport: { width: 800, height: 600 } });
});
after(async () => browser?.close());

/**
 * The page: `owner` names the component that created each element, `parent` the component that created that one.
 *   ItemsPage draws a Button, an IconButton (which draws a Button), a raw button, a raw text input, a checkbox and a Select,
 *   whose own trigger is a raw button, and a library's select (not the project's) whose trigger is one too; one raw button
 *   sits below the picture.
 */
const PAGE = `
<div id="page" style="font: 14px sans-serif">
  <button id="shared" style="position:absolute; left:10px; top:10px; width:80px; height:30px">Save</button>
  <button id="icon" style="position:absolute; left:100px; top:10px; width:30px; height:30px">+</button>
  <button id="raw" style="position:absolute; left:10px; top:60px; width:90px; height:32px">Hand drawn</button>
  <input id="field" style="position:absolute; left:10px; top:110px; width:200px; height:28px">
  <input id="check" type="checkbox" style="position:absolute; left:220px; top:110px; width:16px; height:16px">
  <div id="select" style="position:absolute; left:10px; top:160px; width:160px; height:36px">
    <button id="trigger" style="width:150px; height:30px">Pick one</button>
  </div>
  <button id="lib" style="position:absolute; left:300px; top:160px; width:120px; height:30px">Library pick</button>
  <button id="inner" style="position:absolute; left:440px; top:160px; width:120px; height:30px">Library inner</button>
  <button id="triggered" style="position:absolute; left:440px; top:210px; width:120px; height:30px">Behind a trigger</button>
  <button id="below" style="position:absolute; left:10px; top:900px; width:80px; height:30px">Far down</button>
</div>`;

const wire = () =>
  page.evaluate(() => {
    const component = (name, owner) => ({ type: { [name]: function () {} }[name], _debugOwner: owner ?? null });
    const items = component("ItemsPage");
    const iconButton = component("IconButton", items);
    const shared = component("Button", items);
    const inner = component("Button", iconButton);
    const select = component("Select", items);
    const library = component("ZenSelect", items);
    /* A library's own inner "Button", drawn by its select: the same name as the shared part, and not it. */
    const libraryButton = component("Button", library);
    /* A Button the screen placed inside a library's dialog trigger, which React records as its owner. */
    const trigger = component("DialogTrigger", items);
    const triggered = component("Button", trigger);
    const owned = { shared, icon: inner, raw: items, field: items, check: items, select, trigger: select, lib: library, inner: libraryButton, triggered, below: items, page: items };
    for (const [id, owner] of Object.entries(owned)) document.getElementById(id)["__reactFiber$test"] = { type: "x", _debugOwner: owner };
  });

const names = drawnPartNames(
  {
    components: {
      "components/button.tsx": { exports: ["Button", "buttonVariants"] },
      "components/icon-button.tsx": { exports: ["IconButton"] },
      "components/select.tsx": { exports: ["Select"] },
      "node_modules/zen/index.d.ts": { exports: ["ZenSelect"] },
      "app/items/page.tsx": { exports: ["ItemsPage"] },
    },
  },
  {
    sets: [
      { id: "button", name: "Button", source: "components/button.tsx" },
      { id: "icon-button", name: "IconButton", source: "components/icon-button.tsx" },
      { id: "select", name: "Select", source: "components/select.tsx" },
      { id: "zen-select", name: "ZenSelect", source: "node_modules/zen/index.d.ts" },
    ],
  },
);

test("the names: every exported component, each set's components by its id, and each set's looks from its cells", () => {
  assert.deepEqual(names.parts.Button, ["button"]);
  assert.deepEqual(names.parts.buttonVariants, ["button"]);
  assert.deepEqual(names.parts.IconButton, ["icon-button"]);
  assert.ok(names.project.includes("ItemsPage"));
  assert.ok(!names.files.includes("ZenSelect"), "a library's part is not the project's own file");
  const looked = drawnPartNames(
    { components: {} },
    {
      sets: [
        { id: "button", name: "Button", level: "atoms", source: "x.tsx", blocks: [{ cells: { a: { look: "L1" }, b: { look: "L1" }, c: {} } }] },
        { id: "page-header", name: "PageHeader", level: "organisms", source: "y.tsx", blocks: [{ cells: { a: { look: "L2" } } }] },
      ],
    },
  );
  assert.deepEqual(looked.looks, { button: ["L1"] }, "an atom is found by its look; a bigger part is not");
});

/*
 * Found by its look: a Button card whose variants look like `.solid` and `.quiet`. On the page: a solid Button the screen
 * placed, one inside a DialogButton (the same look, deeper), a quiet one a TeamsButton placed around a dropdown's words (a
 * different look: padding and type of its own), and a heading a LinkButton wraps in a Button (a different look again).
 */
const LOOK_PAGE = `
<style>
  .solid { background: rgb(37, 99, 235); color: rgb(255, 255, 255); border: 0; border-radius: 6px; font: 500 14px sans-serif; height: 32px; padding: 0 12px; }
  .quiet { background: transparent; color: rgb(10, 10, 10); border: 0; border-radius: 6px; font: 500 14px sans-serif; height: 32px; padding: 0 12px; }
  .switch { background: transparent; color: rgb(10, 10, 10); border: 0; border-radius: 6px; font: 400 13px sans-serif; height: 36px; padding: 0 4px; }
  .title { background: transparent; color: rgb(10, 10, 10); border: 0; font: 700 28px sans-serif; height: 40px; padding: 0; }
</style>
<button id="placed" class="solid" style="position:absolute; left:10px; top:10px; width:80px">Save</button>
<button id="deep" class="solid" style="position:absolute; left:110px; top:10px; width:80px">Filter</button>
<button id="switch" class="switch" style="position:absolute; left:210px; top:10px; width:120px">admin</button>
<button id="title" class="title" style="position:absolute; left:10px; top:60px; width:200px">Demo</button>
<button id="menu" class="solid" aria-haspopup="menu" style="position:absolute; left:250px; top:60px; width:80px">More</button>
<button id="behind" class="solid" style="position:absolute; left:10px; top:200px; width:80px">Behind</button>
<div style="position:absolute; left:0; top:180px; width:300px; height:80px; background:rgba(0,0,0,0.5)"></div>`;

test("a part with a card is found by its look, however deep, and never under its name alone", async () => {
  await page.setContent(LOOK_PAGE);
  const looks = await page.evaluate(() => {
    const look = (el) => {
      const style = getComputedStyle(el);
      const rect = el.getBoundingClientRect();
      const words = getComputedStyle(el);
      return [style.backgroundColor, style.color, `${style.borderTopWidth} ${style.borderTopStyle} ${style.borderTopColor}`, style.borderTopLeftRadius, `${style.fontSize} ${style.fontWeight}`, `${Math.round(rect.height / 2) * 2}px`, `${style.paddingTop} ${style.paddingLeft}`, `${words.fontSize} ${words.fontWeight}`].join("|");
    };
    return [look(document.getElementById("placed"))];
  });
  assert.equal(looks[0], await page.locator("#placed").evaluate(elementLook), "the capture's look and the page's are one function");
  await page.evaluate(() => {
    const component = (name, owner) => ({ type: { [name]: function () {} }[name], _debugOwner: owner ?? null });
    const screen = component("GoalsPage");
    const dialogButton = component("DialogButton", screen);
    const teams = component("TeamsButton", screen);
    const linkButton = component("LinkButton", screen);
    const owned = {
      placed: component("Button", screen),
      deep: component("Button", component("DialogTrigger", dialogButton)),
      switch: component("Button", teams),
      title: component("Button", linkButton),
      menu: component("Button", screen),
      behind: component("Button", screen),
    };
    for (const [id, owner] of Object.entries(owned)) document.getElementById(id)["__reactFiber$test"] = { type: "button", _debugOwner: owner };
  });
  const lookNames = {
    project: ["GoalsPage", "DialogButton", "TeamsButton", "LinkButton", "Button"],
    files: ["GoalsPage", "DialogButton", "TeamsButton", "LinkButton"],
    parts: { Button: ["button"] },
    looks: { button: looks },
    jobs: { button: "button" },
  };
  const drawn = await drawnParts(page, lookNames, { origin: { x: 0, y: 0 }, picture: { w: 800, h: 600 } });
  assert.deepEqual(
    drawn.parts.button.map(({ look: _look, ...box }) => box),
    [
      { x: 10, y: 10, w: 80, h: 32 },
      { x: 110, y: 10, w: 80, h: 32 },
    ],
    "the Button the screen placed and the one inside DialogButton; not the switcher, the title, a Button that opens a menu, or one under a dialog's backdrop",
  );
  assert.equal(drawn.parts.button[0].look, looks[0]);
});

test("without looks on its card, a part is where it drew the element itself, passing a library's components between", async () => {
  await page.setContent(PAGE);
  await wire();
  const drawn = await drawnParts(page, names, { origin: { x: 0, y: 0 }, picture: { w: 800, h: 600 } });
  /* Every element a Button drew, the one inside IconButton and the one behind a dialog trigger included: with no looks to go by,
     the nearest part that drew it. */
  assert.deepEqual(drawn.parts.button, [
    { x: 10, y: 10, w: 80, h: 30 },
    { x: 100, y: 10, w: 30, h: 30 },
    { x: 440, y: 160, w: 120, h: 30 },
    { x: 440, y: 210, w: 120, h: 30 },
  ]);
  assert.equal(drawn.parts["icon-button"], undefined, "IconButton draws nothing itself here: its Button does");
  assert.deepEqual(drawn.parts.select, [{ x: 10, y: 160, w: 160, h: 36 }]);
  assert.deepEqual(drawn.parts["zen-select"], [{ x: 300, y: 160, w: 120, h: 30 }]);
});

test("a shot's copies: raw controls screen code drew, never what a part or a library draws inside itself, a checkbox, or what is off the picture", async () => {
  await page.setContent(PAGE);
  await wire();
  const drawn = await drawnParts(page, names, { origin: { x: 0, y: 0 }, picture: { w: 800, h: 600 } });
  const plain = Object.fromEntries(Object.entries(drawn.copies).map(([job, list]) => [job, list.map(({ look: _look, ...box }) => box)]));
  assert.deepEqual(plain, {
    button: [{ x: 10, y: 60, w: 90, h: 32, by: "ItemsPage" }],
    "text field": [{ x: 10, y: 110, w: 200, h: 28, by: "ItemsPage" }],
  });
  /* Its look is its styles, not its words or its width. */
  assert.match(drawn.copies.button[0].look, /^rgb.*\|32px\|/);
});

test("a part that is not a control drawing a raw button is a copy; a control part's own button, or a button that is a tab, is not", async () => {
  await page.setContent(`
    <button id="bar-raw" style="position:absolute; left:10px; top:10px; width:90px; height:32px">Share</button>
    <button id="tab-own" style="position:absolute; left:10px; top:60px; width:90px; height:32px">First</button>
    <button id="tab-role" role="tab" style="position:absolute; left:10px; top:110px; width:90px; height:32px">Second</button>
    <button id="card" style="position:absolute; left:200px; top:10px; width:200px; height:120px">A whole pressable card</button>
    <div style="opacity:0"><button id="hover-only" style="position:absolute; left:200px; top:200px; width:28px; height:28px">+</button></div>`);
  await page.evaluate(() => {
    const component = (name, owner) => ({ type: { [name]: function () {} }[name], _debugOwner: owner ?? null });
    const screen = component("MediaPage");
    const owned = { "bar-raw": component("MediaBulkBar", screen), "tab-own": component("SegmentedTabs", screen), "tab-role": screen, card: screen, "hover-only": screen };
    for (const [id, owner] of Object.entries(owned)) document.getElementById(id)["__reactFiber$test"] = { type: "button", _debugOwner: owner };
  });
  const partNames = drawnPartNames(
    { components: { "components/media-bulk-bar.tsx": { exports: ["MediaBulkBar"] }, "components/segmented-tabs.tsx": { exports: ["SegmentedTabs"] }, "app/media/page.tsx": { exports: ["MediaPage"] } } },
    {
      sets: [
        { id: "media-bulk-bar", name: "Media Bulk Bar", source: "components/media-bulk-bar.tsx" },
        { id: "segmented-tabs", name: "Segmented Tabs", source: "components/segmented-tabs.tsx" },
        /* The button part's card: its tallest variant is 40px, so a 120px pressable card is no copy of it. */
        { id: "button", name: "Button", source: "components/button.tsx", blocks: [{ cells: { a: { look: "x|x|x|x|x|40px|x|x" } } }] },
      ],
    },
  );
  const drawn = await drawnParts(page, partNames, { origin: { x: 0, y: 0 }, picture: { w: 800, h: 600 } });
  assert.deepEqual(
    drawn.copies.button.map(({ look: _look, ...box }) => box),
    [{ x: 10, y: 10, w: 90, h: 32, by: "MediaBulkBar" }],
    "the bulk bar's own button only; the tabs part's button is its tab, a role=tab button is a tab, a card three times a button's height is a pressable card, and a button inside a transparent parent is not seen",
  );
});

test("boxes are in the picture's pixels: a cropped shot moves them by its corner", async () => {
  await page.setContent(PAGE);
  await wire();
  const drawn = await drawnParts(page, names, { origin: { x: 5, y: 50 }, picture: { w: 300, h: 200 } });
  assert.deepEqual(drawn.copies.button.map(({ look: _look, ...box }) => box), [{ x: 5, y: 10, w: 90, h: 32, by: "ItemsPage" }]);
  assert.deepEqual(drawn.parts.select, [{ x: 5, y: 110, w: 160, h: 36 }]);
  /* Both Buttons sit above the crop line: only what is inside the picture counts. */
  assert.equal(drawn.parts.button, undefined);
});

test("a production build keeps no owners: the components an element sits inside stand in for them", async () => {
  await page.setContent(PAGE);
  /* What a production build leaves on an element: its fiber and the fibers above it (`return`), with no `_debugOwner` at all.
     Host fibers (a div) sit between components, as they do in a real tree. */
  await page.evaluate(() => {
    const fiber = (type, parent) => ({ type, return: parent ?? null });
    const named = (name) => ({ [name]: function () {} })[name];
    const root = fiber(named("ItemsPage"), null);
    const host = fiber("div", root);
    const button = fiber(named("Button"), host);
    const select = fiber(named("Select"), host);
    const at = { shared: fiber("button", button), raw: fiber("button", host), field: fiber("input", host), trigger: fiber("button", select), page: host };
    for (const [id, one] of Object.entries(at)) document.getElementById(id)["__reactFiber$prod"] = one;
  });
  const drawn = await drawnParts(page, names, { origin: { x: 0, y: 0 }, picture: { w: 800, h: 600 } });
  assert.deepEqual(drawn.parts.button, [{ x: 10, y: 10, w: 80, h: 30 }], "the Button found as the component its element sits in");
  assert.deepEqual(drawn.parts.select, [{ x: 10, y: 160, w: 150, h: 30 }]);
  assert.deepEqual(
    drawn.copies.button.map(({ look: _look, ...box }) => box),
    [{ x: 10, y: 60, w: 90, h: 32, by: "ItemsPage" }],
    "the raw button the page holds is a copy; the Select's own trigger is not",
  );
});

test("in a production build, a part handed a subtree only places it: the screen that wrote it is its creator, by its plain name", async () => {
  await page.setContent(`
    <div id="panel" style="position:absolute; left:0; top:0; width:400px; height:200px">
      <button id="handed" style="position:absolute; left:10px; top:10px; width:90px; height:32px">Handed in</button>
    </div>`);
  await page.evaluate(() => {
    const named = (name) => ({ [name]: function () {} })[name];
    /* The bundler renamed the screen `ItemsPage2`; the panel was handed the button as its children. */
    const screen = { type: named("ItemsPage2"), return: null, memoizedProps: {} };
    const buttonProps = { id: "handed", children: "Handed in" };
    const panel = { type: named("Panel"), return: screen, memoizedProps: { children: { $$typeof: Symbol.for("react.transitional.element"), type: "button", props: buttonProps } } };
    const box = { type: "div", return: panel, memoizedProps: { id: "panel" } };
    document.getElementById("panel")["__reactFiber$prod"] = box;
    document.getElementById("handed")["__reactFiber$prod"] = { type: "button", return: box, memoizedProps: buttonProps };
  });
  const partNames = drawnPartNames(
    { components: { "components/panel.tsx": { exports: ["Panel"] }, "app/items/page.tsx": { exports: ["ItemsPage"] } } },
    { sets: [{ id: "panel", name: "Panel", source: "components/panel.tsx" }] },
  );
  const drawn = await drawnParts(page, partNames, { origin: { x: 0, y: 0 }, picture: { w: 800, h: 600 } });
  assert.deepEqual(drawn.copies.button.map(({ look: _look, ...box }) => box), [{ x: 10, y: 10, w: 90, h: 32, by: "ItemsPage" }], "the screen wrote the button, the panel only places it");
  assert.deepEqual(drawn.parts.panel, [{ x: 0, y: 0, w: 400, h: 200 }], "the panel is where it drew its own box");
});

test("the canvas's own production build keeps component names, and a command that is not Next.js's build is left alone", async () => {
  const { keepNames } = await import("../production-app.mjs");
  assert.equal(keepNames("npx next build"), "npx next build --no-mangling");
  assert.equal(keepNames("npx dotenv -- next build"), "npx dotenv -- next build --no-mangling");
  assert.equal(keepNames("npx next build --no-mangling"), "npx next build --no-mangling");
  assert.equal(keepNames("npm run build"), "npm run build");
});

test("a page without React's records measures nothing, and nothing is measured with no components to look for", async () => {
  await page.setContent(PAGE);
  assert.equal(await drawnParts(page, names, { origin: { x: 0, y: 0 }, picture: { w: 800, h: 600 } }), null);
  assert.equal(await drawnParts(page, null, { origin: { x: 0, y: 0 }, picture: { w: 800, h: 600 } }), null);
  assert.equal(await drawnParts(page, drawnPartNames({ components: {} }, null), { origin: { x: 0, y: 0 }, picture: { w: 800, h: 600 } }), null);
});

/*
 * Every component that drew what, with no Design System at all: ProductsPage draws a ProductWindow (a project part with no card),
 * which draws the library's dialog content (components/ui) and a Button; the screen also writes a Link (a library export its
 * code draws), and the dialog holds an inner layer of its library the project's code never writes.
 */
const WINDOW_PAGE = `
<div id="shell" style="position:absolute; left:0; top:0; width:800px; height:600px">
  <div id="dialog" style="position:absolute; left:100px; top:100px; width:400px; height:300px">
    <div id="inner" style="position:absolute; left:10px; top:10px; width:200px; height:40px"></div>
    <h2 id="title" style="position:absolute; left:10px; top:60px; width:200px; height:24px; margin:0">Product</h2>
    <button id="save" style="position:absolute; left:10px; top:240px; width:80px; height:32px">Save</button>
  </div>
  <a id="link" href="#" style="position:absolute; left:600px; top:20px; width:80px; height:20px; display:block">Back</a>
</div>`;

test("every component that drew what is recorded, the whole owner chain, with no Design System and no stop at a part without a card", async () => {
  await page.setContent(WINDOW_PAGE);
  await page.evaluate(() => {
    const component = (name, owner) => ({ type: { [name]: function () {} }[name], _debugOwner: owner ?? null });
    const screen = component("ProductsPage");
    const productWindow = component("ProductWindow", screen);
    const dialog = component("DialogContent", productWindow);
    const layer = component("DismissableLayer", dialog);
    const button = component("Button", productWindow);
    const link = component("Link", screen);
    const owned = { shell: screen, dialog, inner: layer, title: productWindow, save: button, link };
    for (const [id, owner] of Object.entries(owned)) document.getElementById(id)["__reactFiber$test"] = { type: "div", _debugOwner: owner };
  });
  const index = {
    components: {
      "app/products/page.tsx": { exports: ["ProductsPage"], draws: ["ProductWindow", "Link"] },
      "components/product-window.tsx": { exports: ["ProductWindow"], draws: ["Dialog", "DialogContent", "Button"] },
      "components/ui/dialog.tsx": { exports: ["Dialog", "DialogContent"], draws: ["Content", "Root"] },
      "components/ui/button.tsx": { exports: ["Button"], draws: ["Slot"] },
    },
  };
  const bare = drawnPartNames(index, null);
  assert.deepEqual(bare.libs, ["Content", "Link", "Root", "Slot"], "library exports: what the project's code writes and does not define");
  const drawn = await drawnParts(page, bare, { origin: { x: 0, y: 0 }, picture: { w: 800, h: 600 } });
  assert.equal(drawn.parts, undefined, "no Design System: no parts or copies, so the Cleanup audit still knows to capture again");
  assert.equal(drawn.copies, undefined);
  assert.deepEqual(placed(drawn.drew.ProductsPage), { file: "app/products/page.tsx", root: "div", boxes: [{ x: 0, y: 0, w: 800, h: 600 }] });
  /* The window spans everything it and the parts it wrote drew: its title, its dialog, the dialog's inner layer, its Button. */
  assert.deepEqual(placed(drawn.drew.ProductWindow), { file: "components/product-window.tsx", root: "div", boxes: [{ x: 100, y: 100, w: 400, h: 300 }] });
  /* The dialog draws exactly the window's box: the window is the part there, the dialog how it is built. */
  assert.deepEqual(placed(drawn.drew.DialogContent), { file: "components/ui/dialog.tsx", root: "div", boxes: [{ x: 100, y: 100, w: 400, h: 300, in: "ProductWindow" }] });
  assert.deepEqual(placed(drawn.drew.Button), { file: "components/ui/button.tsx", root: "button", boxes: [{ x: 110, y: 340, w: 80, h: 32 }] });
  assert.deepEqual(placed(drawn.drew.Link), { lib: true, root: "a", boxes: [{ x: 600, y: 20, w: 80, h: 20 }] });
  assert.equal(drawn.drew.DismissableLayer, undefined, "a library's inner part the project never writes is not recorded");
  /* Who renders it, whether it paints anything itself, and its words. */
  assert.deepEqual(drawn.drew.DialogContent.by, ["ProductWindow"]);
  assert.deepEqual(drawn.drew.Button.by, ["ProductWindow"]);
  assert.equal(drawn.drew.ProductWindow.paints, true, "it writes its title's words itself");
  assert.equal(drawn.drew.DialogContent.paints, false, "a bare wrapper paints nothing of its own");
  assert.equal(drawn.drew.ProductWindow.label, "Product", "its heading");
  assert.deepEqual(drawn.drew.ProductsPage.roles, ["button", "a"]);
});

test("a name two files export keeps each instance with the file that wrote it, so each box goes to its own file", async () => {
  await page.setContent(`
    <button id="kit" style="position:absolute; left:10px; top:10px; width:90px; height:32px">Kit</button>
    <button id="plain" style="position:absolute; left:200px; top:10px; width:90px; height:32px">Plain</button>`);
  await page.evaluate(() => {
    const component = (name, owner, fileName) => ({ type: { [name]: function () {} }[name], _debugOwner: owner ?? null, ...(fileName ? { _debugSource: { fileName, lineNumber: 1 } } : {}) });
    const screen = component("ProductsPage");
    const kit = component("KitButton", screen, "/repo/app/products/page.tsx");
    const tasksButton = component("Button", kit, "/repo/components/kit/kit-button.tsx");
    const uiInTasks = component("Button", tasksButton, "/repo/components/tasks/ui-button.tsx");
    const uiPlain = component("Button", screen, "/repo/app/products/page.tsx");
    document.getElementById("kit")["__reactFiber$test"] = { type: "button", _debugOwner: uiInTasks };
    document.getElementById("plain")["__reactFiber$test"] = { type: "button", _debugOwner: uiPlain };
  });
  const index = {
    components: {
      "app/products/page.tsx": { exports: ["ProductsPage"], draws: ["KitButton", "Button"] },
      "components/kit/kit-button.tsx": { exports: ["KitButton"], draws: ["Button"] },
      "components/tasks/ui-button.tsx": { exports: ["Button"], draws: ["BaseButton"] },
      "components/ui/button.tsx": { exports: ["Button"], draws: ["Comp"] },
    },
  };
  const named = drawnPartNames(index, null);
  assert.deepEqual(named.ambiguous, ["Button"]);
  const drawn = await drawnParts(page, named, { origin: { x: 0, y: 0 }, picture: { w: 800, h: 600 } });
  const byWriter = Object.fromEntries(drawn.drew.Button.writers.map(({ from, boxes }) => [from, boxes]));
  assert.deepEqual(byWriter["app/products/page.tsx"], [{ x: 200, y: 10, w: 90, h: 32 }], "the screen's own Button");
  assert.deepEqual(byWriter["components/kit/kit-button.tsx"], [{ x: 10, y: 10, w: 90, h: 32, in: "KitButton" }], "the kit's Button, the same box as the kit");
  assert.deepEqual(byWriter["components/tasks/ui-button.tsx"], [{ x: 10, y: 10, w: 90, h: 32, in: "Button" }], "the library's Button inside the tasks one");
  assert.deepEqual(placed(drawn.drew.KitButton), { file: "components/kit/kit-button.tsx", root: "button", boxes: [{ x: 10, y: 10, w: 90, h: 32 }] });
});

test("with a Design System, a shot keeps its parts and copies as before and records what drew what beside them", async () => {
  await page.setContent(PAGE);
  await wire();
  const drawn = await drawnParts(page, names, { origin: { x: 0, y: 0 }, picture: { w: 800, h: 600 } });
  assert.ok(drawn.parts.button && drawn.copies.button, "parts and copies unchanged");
  assert.deepEqual(placed(drawn.drew.IconButton), { file: "components/icon-button.tsx", root: "button", boxes: [{ x: 100, y: 10, w: 30, h: 30 }] });
  assert.ok(drawn.drew.Button.boxes.some((box) => box.x === 100 && box.in === "IconButton"), "the Button inside IconButton is IconButton's box");
  assert.ok(drawn.drew.ItemsPage.boxes.length >= 1);
});

test("a name several files export keeps every file and its writers by project file; a name no project file exports is a library's", async () => {
  const { drewRecord } = await import("../drawn-parts.mjs");
  const box = { x: 0, y: 0, w: 10, h: 10 };
  const fileOf = { Header: ["a/header.tsx", "b/header.tsx"], Card: ["ui/card.tsx"], Page: ["a/page.tsx"] };
  assert.deepEqual(
    drewRecord(
      {
        Header: { boxes: [box], root: "header", writers: { "/repo/a/page.tsx": [box], "/elsewhere/gone.tsx": [box] } },
        Card: { boxes: [box], root: "section" },
        Link: { boxes: [box], root: "a" },
      },
      fileOf,
    ),
    {
      Header: { files: ["a/header.tsx", "b/header.tsx"], root: "header", writers: [{ from: "a/page.tsx", boxes: [box] }], boxes: [box, box] },
      Card: { file: "ui/card.tsx", root: "section", boxes: [box] },
      Link: { lib: true, root: "a", boxes: [box] },
    },
  );
});

test("with no source file kept, a shared name's writer is the component that rendered it, named by its one file", async () => {
  await page.setContent(`<button id="kit" style="position:absolute; left:10px; top:10px; width:90px; height:32px">Kit</button>
    <button id="plain" style="position:absolute; left:200px; top:10px; width:90px; height:32px">Plain</button>`);
  await page.evaluate(() => {
    const component = (name, owner) => ({ type: { [name]: function () {} }[name], _debugOwner: owner ?? null });
    const screen = component("ProductsPage");
    const kit = component("KitButton", screen);
    const tasksButton = component("Button", kit);
    document.getElementById("kit")["__reactFiber$test"] = { type: "button", _debugOwner: tasksButton };
    document.getElementById("plain")["__reactFiber$test"] = { type: "button", _debugOwner: component("Button", screen) };
  });
  const index = {
    components: {
      "app/products/page.tsx": { exports: ["ProductsPage"], draws: ["KitButton", "Button"] },
      "components/kit/kit-button.tsx": { exports: ["KitButton"], draws: ["Button"] },
      "components/tasks/ui-button.tsx": { exports: ["Button"], draws: [] },
      "components/ui/button.tsx": { exports: ["Button"], draws: [] },
    },
  };
  const drawn = await drawnParts(page, drawnPartNames(index, null), { origin: { x: 0, y: 0 }, picture: { w: 800, h: 600 } });
  const byWriter = Object.fromEntries(drawn.drew.Button.writers.map(({ from, boxes }) => [from, boxes.map((one) => one.x)]));
  assert.deepEqual(byWriter, { "components/kit/kit-button.tsx": [10], "app/products/page.tsx": [200] });
});

test("what a screen handed each instance is kept small: plain props, an icon by name, children as words and icons, one entry per hand-over", async () => {
  await page.setContent(`
    <button id="save" style="position:absolute; left:10px; top:10px; width:90px; height:36px">Save</button>
    <button id="print" style="position:absolute; left:110px; top:10px; width:90px; height:36px">Print</button>
    <button id="again" style="position:absolute; left:210px; top:10px; width:90px; height:36px">Print</button>
    <button id="more" style="position:absolute; left:310px; top:10px; width:36px; height:36px"></button>`);
  await page.evaluate(() => {
    const screen = { type: { ProductPage: function () {} }.ProductPage, _debugOwner: null, memoizedProps: {} };
    const Printer = { $$typeof: Symbol.for("react.forward_ref"), render() {}, displayName: "Printer" };
    const element = (type, props) => ({ $$typeof: Symbol.for("react.element"), type, props });
    const KitButton = function KitButton() {};
    const button = (props) => ({ type: KitButton, _debugOwner: screen, memoizedProps: props });
    const owned = {
      save: button({ tone: "primary", onClick() {}, className: "ml-auto", "aria-label": "Save", children: "Save Changes" }),
      print: button({ icon: Printer, size: "sm", children: [element("span", { children: "Print " }), "Label"] }),
      again: button({ icon: Printer, size: "sm", children: [element("span", { children: "Print " }), "Label"] }),
      more: button({ children: element(Printer, { className: "size-4" }), list: ["a", "b"], data: { nested: true } }),
    };
    for (const [id, owner] of Object.entries(owned)) document.getElementById(id)["__reactFiber$test"] = { type: "button", _debugOwner: owner };
  });
  const index = { components: { "app/product/page.tsx": { exports: ["ProductPage"] }, "components/kit-button.tsx": { exports: ["KitButton"] } } };
  const drawn = await drawnParts(page, drawnPartNames(index, null), { origin: { x: 0, y: 0 }, picture: { w: 800, h: 600 } });
  const handed = drawn.drew.KitButton.v.map(({ b, l, ...one }) => one);
  const sorted = (list) => list.map((one) => JSON.stringify(one)).sort();
  assert.deepEqual(
    sorted(handed),
    sorted([
      { p: { icon: { $c: "Printer" }, size: "sm" }, c: ["Print Label"], n: 2 },
      { p: { tone: "primary" }, c: ["Save Changes"], n: 1 },
      { p: { list: ["a", "b"] }, c: [{ i: "Printer", k: "size-4" }], n: 1 },
    ]),
    "never its classes, handlers, accessibility words or objects of data",
  );
  assert.ok(drawn.drew.KitButton.v.every((one) => one.b.w > 0), "each with where its first instance sits");
  /* Each instance's look points into the part's looks, where one look is written once however many instances share it: the
     two buttons with words look alike, the one with only an icon does not. */
  const { looks, v } = drawn.drew.KitButton;
  assert.ok(v.every((one) => Number.isInteger(one.l) && typeof looks[one.l] === "string" && looks[one.l].includes("|")), JSON.stringify(v));
  assert.equal(new Set(looks).size, looks.length, "no look twice");
  assert.equal(looks.length, 2, `the same look across instances is recorded once: ${JSON.stringify(looks)}`);
});
