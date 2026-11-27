/**
 * The Design System capture (tool/system-capture.mjs): its guard on its review file (a file changed outside the canvas is refused
 * before a browser starts, so the run never signs it again), and, against a stand-in specimen page, that a blank picture is
 * never kept, a part left out is no failure of the run, and an old set's folder goes.
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

import { NO_SKILL_DEPS } from "./skill-tools.mjs";

const TOOL = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

test("a Design System review file changed outside the canvas refuses the run, and nothing is written to it", () => {
  const root = mkdtempSync(path.join(tmpdir(), "canvas-system-capture-"));
  made.push(root);
  const canvasDir = path.join(root, "design-canvas");
  mkdirSync(path.join(canvasDir, "comments"), { recursive: true });
  writeFileSync(path.join(canvasDir, "settings.json"), JSON.stringify({ appUrl: "http://localhost:1" }));
  const review = path.join(canvasDir, "comments", "design-system.json");
  const tampered = `${JSON.stringify({ comments: [{ id: "c1", screenId: "system:button", note: "Why two?" }], sig: "not-the-canvas" })}\n`;
  writeFileSync(review, tampered);
  const run = spawnSync(process.execPath, [path.join(TOOL, "system-capture.mjs"), "--project", root], {
    encoding: "utf8",
    env: { ...process.env, CANVAS_ANSWERS_FILE: path.join(root, "answers.json") },
  });
  assert.equal(run.status, 2, run.stderr);
  assert.match(run.stderr, /system-capture: REFUSED\. design-canvas\/comments\/design-system\.json was changed outside the canvas/);
  assert.match(run.stderr, /--canvas design-system --restore-signed/);
  assert.equal(readFileSync(review, "utf8"), tampered, "left exactly as found, never signed again");
});

test("a blank picture is never kept, a part left out exits 0 and is named, and an old set's folder is removed", { skip: NO_SKILL_DEPS }, async () => {
  /* Four sets on one stand-in specimen page: "box" draws a green box; "padded" lays out a box that paints nothing (an empty
     state with no words); "white" is a white thumb in a track whose fill is a variable the page does not set; "mixed" draws
     in one cell and nothing in the other. */
  const set = (id, rows) => ({ id, name: id, group: "Other", source: `components/${id}.tsx`, blocks: [{ id: "b", title: id, rows: rows.map((row) => ({ id: row, label: row })), columns: [{ id: "default", label: "Default" }], cells: Object.fromEntries(rows.map((row) => [`b/${row}/default`, null])) }] });
  const sets = [set("box", ["one"]), set("padded", ["one"]), set("white", ["one"]), set("mixed", ["one", "two"])];
  const cell = (key, inner) => `<div data-system-cell="${key}" style="display:inline-flex;padding:20px;background:#fff"><div data-system-target style="display:inline-flex">${inner}</div></div>`;
  const green = '<div style="width:100px;height:40px;background:#2f9e44"></div>';
  const empty = '<div style="padding:24px"></div>';
  const page = `<!doctype html><html><body style="margin:0;background:#fff"><script type="application/json" id="canvas-system">${JSON.stringify({ sets, problems: [] })}</script>
    <main data-system-ready>
      <div data-system-set="box">${cell("b/one/default", green)}</div>
      <div data-system-set="padded">${cell("b/one/default", empty)}</div>
      <div data-system-set="white">${cell("b/one/default", '<button style="width:44px;height:24px;border:0;padding:2px;background:var(--share-track)"><span style="display:block;width:20px;height:20px;background:#fff"></span></button>')}</div>
      <div data-system-set="mixed">${cell("b/one/default", green)}${cell("b/two/default", empty)}</div>
    </main></body></html>`;
  const server = http.createServer((request, response) => {
    response.setHeader("content-type", "text/html");
    response.end(page);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const root = mkdtempSync(path.join(tmpdir(), "canvas-system-blank-"));
  made.push(root);
  const canvasDir = path.join(root, "design-canvas");
  const out = path.join(canvasDir, "shots", "_system");
  mkdirSync(path.join(out, "old-set"), { recursive: true });
  writeFileSync(path.join(out, "old-set", "b--one--default.png"), "");
  writeFileSync(path.join(canvasDir, "settings.json"), JSON.stringify({ appUrl: `http://127.0.0.1:${server.address().port}` }));
  try {
    const run = await new Promise((resolve) => {
      const child = spawn(process.execPath, [path.join(TOOL, "system-capture.mjs"), "--lanes", "1", "--project", root], { env: { ...process.env, CANVAS_ANSWERS_FILE: path.join(root, "answers.json") } });
      let text = "";
      child.stdout.on("data", (chunk) => (text += chunk));
      child.stderr.on("data", (chunk) => (text += chunk));
      child.on("close", (code) => resolve({ code, text }));
      setTimeout(() => child.kill("SIGKILL"), 90_000).unref();
    });
    assert.equal(run.code, 0, run.text);
    const manifest = JSON.parse(readFileSync(path.join(out, "manifest.json"), "utf8"));
    assert.deepEqual(manifest.sets.map((one) => one.id), ["box", "mixed"]);
    assert.deepEqual(Object.keys(manifest.left).sort(), ["padded", "white"], "a part whose every picture is blank is left out");
    const mixed = manifest.sets.find((one) => one.id === "mixed");
    assert.deepEqual(Object.keys(mixed.blocks[0].cells), ["b/one/default"], "a blank cell has no picture");
    assert.deepEqual(mixed.failed.map((one) => one.key), ["b/two/default"]);
    assert.match(run.text, /mixed b\/two\/default: the part draws nothing alone/);
    assert.match(run.text, /left out as drawing nothing alone: .*padded/);
    assert.ok(!existsSync(path.join(out, "old-set")) && !existsSync(path.join(out, "padded")), "only the sets on the tab keep a folder");
    assert.ok(existsSync(path.join(out, "box", "b--one--default.png")));
  } finally {
    server.close();
  }
});

test("a planned sheet: cells tight to the part at its recorded width, a state drawn like Default dropped, twin variants one, and a part cut from its screen", { skip: NO_SKILL_DEPS }, async () => {
  /* "chip" is drawn by the stand-in app in two variants that look the same, each with a hover that changes nothing; "field" fills
     its row, recorded 240 wide; "panel" is planned only, cut from a screen's picture at its box. */
  const columns = [{ id: "default", label: "Default" }, { id: "hover", label: "Hover", force: "hover" }];
  const declared = (id, rows) => ({ id, name: id, group: "Buttons", source: `components/${id}.tsx`, blocks: [{ id: "variants", title: "Variants", rows: rows.map((row) => ({ id: row, label: row, screens: 1 })), columns, cells: Object.fromEntries(rows.flatMap((row) => columns.map((column) => [`variants/${row}/${column.id}`, column.force ?? null]))) }] });
  const sets = [declared("chip", ["one", "two"]), declared("field", ["wide"])];
  const cell = (key, inner) => `<div data-system-cell="${key}" style="display:inline-flex;padding:20px;background:#fff"><div data-system-target style="display:inline-flex">${inner}</div></div>`;
  const chip = '<span style="display:inline-block;width:60px;height:24px;background:#1a819a"></span>';
  const field = '<input style="width:100%;height:30px;border:1px solid #333;box-sizing:border-box">';
  const page = `<!doctype html><html><body style="margin:0;background:#fff"><script type="application/json" id="canvas-system">${JSON.stringify({ sets, problems: [] })}</script>
    <main data-system-ready>
      <div data-system-set="chip">${["one", "two"].flatMap((row) => columns.map((column) => cell(`variants/${row}/${column.id}`, chip))).join("")}</div>
      <div data-system-set="field">${columns.map((column) => cell(`variants/wide/${column.id}`, field)).join("")}</div>
    </main></body></html>`;
  const server = http.createServer((request, response) => {
    response.setHeader("content-type", "text/html");
    response.end(page);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const root = mkdtempSync(path.join(tmpdir(), "canvas-system-plan-"));
  made.push(root);
  const canvasDir = path.join(root, "design-canvas");
  mkdirSync(path.join(canvasDir, "shots", "pd"), { recursive: true });
  mkdirSync(path.join(canvasDir, "generated"), { recursive: true });
  /* A screen's picture: a red panel at 100,50, 200 by 120. */
  const { chromium } = await import("playwright");
  const browser = await chromium.launch();
  try {
    const shot = await browser.newPage({ viewport: { width: 400, height: 300 } });
    await shot.setContent('<body style="margin:0;background:#fff"><div style="position:absolute;left:100px;top:50px;width:200px;height:120px;background:#c00"></div></body>');
    writeFileSync(path.join(canvasDir, "shots", "pd", "a.png"), await shot.screenshot());
  } finally {
    await browser.close();
  }
  const variant = (id, screens, extra = {}) => ({ id, label: id, screens, replay: true, size: null, from: null, ...extra });
  writeFileSync(
    path.join(canvasDir, "generated", "system-plan.json"),
    JSON.stringify({
      sets: [
        { id: "chip", name: "chip", group: "Buttons", source: "components/chip.tsx", columns: ["default", "hover"], variants: [variant("one", ["pd/a"]), variant("two", ["pd/b"])] },
        { id: "field", name: "field", group: "Fields", source: "components/field.tsx", columns: ["default", "hover"], variants: [variant("wide", ["pd/a"], { size: { w: 240, h: 30 } })] },
        { id: "panel", name: "panel", group: "Cards", source: "components/panel.tsx", columns: ["default"], variants: [variant("default", ["pd/a", "pd/b"], { replay: false, from: { canvas: "pd", file: "a.png", box: { x: 100, y: 50, w: 200, h: 120 } } })] },
      ],
    }),
  );
  writeFileSync(path.join(canvasDir, "settings.json"), JSON.stringify({ appUrl: `http://127.0.0.1:${server.address().port}` }));
  try {
    const run = await new Promise((resolve) => {
      const child = spawn(process.execPath, [path.join(TOOL, "system-capture.mjs"), "--lanes", "1", "--project", root], { env: { ...process.env, CANVAS_ANSWERS_FILE: path.join(root, "answers.json") } });
      let text = "";
      child.stdout.on("data", (chunk) => (text += chunk));
      child.stderr.on("data", (chunk) => (text += chunk));
      child.on("close", (code) => resolve({ code, text }));
      setTimeout(() => child.kill("SIGKILL"), 90_000).unref();
    });
    assert.equal(run.code, 0, run.text);
    const manifest = JSON.parse(readFileSync(path.join(canvasDir, "shots", "_system", "manifest.json"), "utf8"));
    assert.deepEqual(manifest.sets.map((one) => one.id), ["chip", "field", "panel"], "the plan's order");
    const chipSet = manifest.sets.find((one) => one.id === "chip").blocks[0];
    assert.deepEqual(chipSet.rows, [{ id: "one", label: "one", screens: 2 }], "two variants drawn the same are one, their screens counted together");
    assert.deepEqual(Object.keys(chipSet.cells), ["variants/one/default"], "a hover that changes nothing is dropped: the tab says None");
    assert.deepEqual([chipSet.cells["variants/one/default"].w, chipSet.cells["variants/one/default"].h], [72, 36], "tight to the part, with its room, never the cell's padding");
    const fieldCell = manifest.sets.find((one) => one.id === "field").blocks[0].cells["variants/wide/default"];
    assert.deepEqual([fieldCell.w, fieldCell.h], [252, 42], "drawn as wide as the screens drew it");
    const panel = manifest.sets.find((one) => one.id === "panel").blocks[0];
    assert.deepEqual(panel.cells["variants/default/default"].w, 200);
    assert.equal(panel.cells["variants/default/default"].from, "pd/a.png");
    assert.ok(existsSync(path.join(canvasDir, "shots", "_system", "panel", "variants--default--default.png")));
  } finally {
    server.close();
  }
});
