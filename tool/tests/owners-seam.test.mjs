/* The reader seam of tool/drawn-parts.mjs: the fiber walk lives in tool/owners/react.js, the reader is picked by the stack's
   ownerReader, and the shared measuring works over any reader that answers the same five calls. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, before, test } from "node:test";

import { chromium } from "playwright";

import { BOXES_PER_SHOT, drawnPartNames, drawnParts, measureDrawnParts, RAW_JOBS } from "../drawn-parts.mjs";
import * as owners from "../owners/index.mjs";
import react from "../owners/react.js";

const toolFile = (name) => new URL(`../${name}`, import.meta.url);

let browser;
let page;
before(async () => {
  browser = await chromium.launch();
  page = await browser.newPage({ viewport: { width: 800, height: 600 } });
});
after(async () => browser?.close());

const code = (file) => readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

test("the fiber walk lives in the react reader, none of it in drawn-parts.mjs", () => {
  const shared = code(toolFile("drawn-parts.mjs"));
  for (const word of ["__reactFiber$", "_debugOwner", "memoizedProps", "_debugSource", "alternate", "$$typeof"]) assert.ok(!shared.includes(word), word);
  const reader = code(toolFile("owners/react.js"));
  for (const word of ["__reactFiber$", "_debugOwner", "memoizedProps", "_debugSource", "creatorOf", "handedTo"]) assert.ok(reader.includes(word), word);
});

test("the registry: react by default and for the react stack, unknown names refused, every listed stack has its own reader", async () => {
  assert.deepEqual(owners.OWNER_READERS, ["react", "vue", "svelte", "angular", "dom"]);
  assert.equal(await owners.ownerReader(), react);
  assert.equal(await owners.ownerReader("react"), react);
  assert.equal(await owners.ownerReader(owners.readerNameOf({ ownerReader: "react" })), react);
  assert.equal(owners.readerNameOf(null), "react");
  assert.equal(owners.readerNameOf({ ownerReader: "vue" }), "vue");
  await assert.rejects(owners.ownerReader("jquery"), /jquery/);
  /* Each listed name has its file now, so none falls back to the React reader. */
  for (const name of owners.OWNER_READERS.filter((one) => one !== "react")) {
    const reader = await owners.ownerReader(name);
    assert.notEqual(reader, react, `${name} has its own reader`);
    assert.equal(reader, (await import(`../owners/${name}.js`)).default);
  }
});

/* A reader of hand-written records (data-owner="Name<Owner<...") proves the measuring is shared: no React records on the page. */
const fakeReader = function fakeOwners({ project, builtName }) {
  const ids = new Map();
  const nodes = new Map();
  const nodeOf = (path) => {
    if (!nodes.has(path)) nodes.set(path, { path });
    return nodes.get(path);
  };
  return {
    recordOf: (el) => (el.dataset.owner ? el.dataset.owner : null),
    owners: (record) => {
      const names = record.split("<");
      return names.map((name, at) => {
        const built = builtName(name);
        return { name: built, node: nodeOf(names.slice(at).join("<")), own: project.has(built) };
      });
    },
    idOf: (node) => {
      if (!ids.has(node)) ids.set(node, ids.size + 1);
      return ids.get(node);
    },
    sourceOf: () => null,
    handed: (node) => ({ p: { variant: node.path.length }, c: [] }),
  };
};

test("the shared measuring works over another reader", async () => {
  await page.setContent(`
    <button data-owner="Button<Screen" style="position:absolute; left:10px; top:10px; width:80px; height:30px">Save</button>
    <button data-owner="Screen" style="position:absolute; left:10px; top:60px; width:90px; height:32px">By hand</button>`);
  const names = drawnPartNames({ components: { "button.tsx": { exports: ["Button"] }, "screen.tsx": { exports: ["Screen"] } } }, { sets: [{ id: "button", name: "Button", source: "button.tsx" }] });
  const { fileOf: _fileOf, ...inPage } = names;
  const args = { names: inPage, origin: { x: 0, y: 0 }, picture: { w: 800, h: 600 }, cap: BOXES_PER_SHOT, jobs: RAW_JOBS, notText: [], ownControlJobs: ["button"], otherRoles: [], tallerThan: 1.25, handedPerShot: 8 };
  const measured = await page.evaluate(`(${measureDrawnParts})(${JSON.stringify(args)}, ${fakeReader})`);
  assert.ok(measured, "the fake reader's records are read");
  assert.deepEqual(measured.drew.Button.boxes, [{ x: 10, y: 10, w: 80, h: 30 }]);
  assert.deepEqual(measured.copies.button.map(({ x, y, by }) => ({ x, y, by })), [{ x: 10, y: 60, by: "Screen" }]);
  assert.deepEqual(measured.parts.button, [{ x: 10, y: 10, w: 80, h: 30 }]);
});

test("drawnParts reads the stack's reader; no stack and the next stack read React as today", async () => {
  await page.setContent('<button id="b" style="position:absolute; left:10px; top:10px; width:80px; height:30px">Save</button>');
  await page.evaluate(() => {
    const screen = { type: function Screen() {}, _debugOwner: null };
    document.getElementById("b")["__reactFiber$x"] = { type: "button", _debugOwner: { type: function Button() {}, _debugOwner: screen } };
  });
  const names = drawnPartNames({ components: { "button.tsx": { exports: ["Button"] }, "screen.tsx": { exports: ["Screen"] } } }, null);
  const at = { origin: { x: 0, y: 0 }, picture: { w: 800, h: 600 } };
  const plain = await drawnParts(page, names, at);
  assert.ok(plain?.drew?.Button);
  assert.deepEqual(await drawnParts(page, names, { ...at, stack: { kind: "next", ownerReader: "react" } }), plain);
});
