/**
 * The real Design System capture keeps a changed card's cells as they were (tool/previous-pictures.mjs `keepSystemPrevious`), for
 * the canvas's hold to see before: against a stand-in specimen page, a part photographed, restyled and photographed again leaves
 * its first cells in `shots/_system-previous/<set>/`, named by the cells they came before; an unchanged part keeps nothing, and
 * neither does one photographed again with only invisible rendering noise (its picture and hash stay), while a line one pixel wide
 * is still a change.
 *
 *   node --test tool/tests/previous-pictures-system.test.mjs
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

import { cellsSignature } from "../previous-pictures.mjs";
import { NO_SKILL_DEPS } from "./skill-tools.mjs";

const TOOL = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

const set = (id, rows) => ({ id, name: id, group: "Other", source: `components/${id}.tsx`, blocks: [{ id: "b", title: id, rows: rows.map((row) => ({ id: row, label: row })), columns: [{ id: "default", label: "Default" }], cells: Object.fromEntries(rows.map((row) => [`b/${row}/default`, null])) }] });
const SETS = [set("box", ["one", "two"]), set("tag", ["one"])];
const cell = (key, inner) => `<div data-system-cell="${key}" style="display:inline-flex;padding:20px;background:#fff"><div data-system-target style="display:inline-flex">${inner}</div></div>`;
const swatch = (color, w = 100) => `<div style="width:${w}px;height:40px;background:${color}"></div>`;
/* What the box draws: changed between the two runs; the tag never changes. `line`: a line one pixel wide down its middle. */
let boxColor = "#2f9e44";
let line = null;
const box = () =>
  line ? `<div style="position:relative">${swatch(boxColor)}<div style="position:absolute;left:50px;top:0;width:1px;height:40px;background:${line}"></div></div>` : swatch(boxColor);
const page = () => `<!doctype html><html><body style="margin:0;background:#fff"><script type="application/json" id="canvas-system">${JSON.stringify({ sets: SETS, problems: [] })}</script>
  <main data-system-ready>
    <div data-system-set="box">${cell("b/one/default", box())}${cell("b/two/default", swatch("#1c7ed6", 60))}</div>
    <div data-system-set="tag">${cell("b/one/default", swatch("#f08c00", 40))}</div>
  </main></body></html>`;

function capture(root) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [path.join(TOOL, "system-capture.mjs"), "--lanes", "1", "--project", root], { env: { ...process.env, CANVAS_ANSWERS_FILE: path.join(root, "answers.json") } });
    let text = "";
    child.stdout.on("data", (chunk) => (text += chunk));
    child.stderr.on("data", (chunk) => (text += chunk));
    child.on("close", (code) => resolve({ code, text }));
    setTimeout(() => child.kill("SIGKILL"), 120_000).unref();
  });
}

test("a restyled Design System part keeps its cells as they were; an unchanged one, or one changed only by noise, keeps nothing", { skip: NO_SKILL_DEPS, timeout: 300_000 }, async () => {
  const server = http.createServer((request, response) => {
    response.setHeader("content-type", "text/html");
    response.end(page());
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const root = mkdtempSync(path.join(tmpdir(), "canvas-system-previous-"));
  made.push(root);
  const canvasDir = path.join(root, "design-canvas");
  mkdirSync(canvasDir, { recursive: true });
  writeFileSync(path.join(canvasDir, "settings.json"), JSON.stringify({ appUrl: `http://127.0.0.1:${server.address().port}` }));
  const out = path.join(canvasDir, "shots", "_system");
  const kept = path.join(canvasDir, "shots", "_system-previous");
  try {
    const first = await capture(root);
    assert.equal(first.code, 0, first.text);
    const boxFirst = readFileSync(path.join(out, "box", "b--one--default.png"));
    const manifestFirst = JSON.parse(readFileSync(path.join(out, "manifest.json"), "utf8"));
    assert.equal(existsSync(kept), false, "nothing earlier on a first build");

    boxColor = "#7048e8";
    const second = await capture(root);
    assert.equal(second.code, 0, second.text);
    const manifest = JSON.parse(readFileSync(path.join(out, "manifest.json"), "utf8"));
    const index = JSON.parse(readFileSync(path.join(kept, "index.json"), "utf8")).sets;
    assert.deepEqual(Object.keys(index), ["box"], "the unchanged tag keeps nothing");
    assert.equal(index.box.hash, cellsSignature(manifestFirst.sets.find((one) => one.id === "box")));
    assert.equal(index.box.current, cellsSignature(manifest.sets.find((one) => one.id === "box")));
    assert.deepEqual(index.box.cells.sort(), ["b/one/default", "b/two/default"]);
    assert.ok(readFileSync(path.join(kept, "box", "b--one--default.png")).equals(boxFirst), "the cell as it was");
    assert.ok(!readFileSync(path.join(out, "box", "b--one--default.png")).equals(boxFirst), "and the cell now is the new one");

    /* Rendering noise: the box one color level off in two channels, which nobody can see. The cell keeps its picture and hash, so
       nothing earlier is kept for it and the card is no change anywhere. */
    const boxSecond = readFileSync(path.join(out, "box", "b--one--default.png"));
    boxColor = "#7149e8";
    const noisy = await capture(root);
    assert.equal(noisy.code, 0, noisy.text);
    assert.match(noisy.text, /1 picture\(s\) differ from their last only by rendering noise/);
    const afterNoise = JSON.parse(readFileSync(path.join(out, "manifest.json"), "utf8"));
    const hashes = (sets) => sets.map((one) => cellsSignature(one));
    assert.deepEqual(hashes(afterNoise.sets), hashes(manifest.sets), "every cell's hash as it was");
    assert.ok(readFileSync(path.join(out, "box", "b--one--default.png")).equals(boxSecond), "the picture as it was");
    assert.deepEqual(JSON.parse(readFileSync(path.join(kept, "index.json"), "utf8")).sets, index, "nothing earlier kept for noise");

    /* A real change one pixel wide is still a change. */
    line = "#ffffff";
    const lined = await capture(root);
    assert.equal(lined.code, 0, lined.text);
    const afterLine = JSON.parse(readFileSync(path.join(out, "manifest.json"), "utf8"));
    assert.notEqual(cellsSignature(afterLine.sets.find((one) => one.id === "box")), cellsSignature(manifest.sets.find((one) => one.id === "box")));
    const indexLine = JSON.parse(readFileSync(path.join(kept, "index.json"), "utf8")).sets;
    assert.equal(indexLine.box.current, cellsSignature(afterLine.sets.find((one) => one.id === "box")), "the card's earlier cells kept for the line");
    assert.ok(readFileSync(path.join(kept, "box", "b--one--default.png")).equals(boxSecond), "the cell as it was before the line");
  } finally {
    server.close();
  }
});
