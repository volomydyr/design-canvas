/**
 * A real edit as faint as a divider 7 grey levels lighter (225 to 232) is a change from end to end, on a screen and on a Design
 * System part: the real capture and Design System capture, run twice around one CSS edit, replace the picture, keep the earlier
 * one, queue the frame and the part as changed, and the canvas offers Hold to See Before on both and shows the earlier picture
 * while it is held. Rendering noise must never hide such an edit (`onlyNoise` in tool/visual-delta.mjs).
 *
 *   CANVAS_TEST_PROJECT=<a project with playwright and esbuild> DESIGN_REF_PORT=<a free port> node --test tool/tests/faint-change-e2e.test.mjs
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { browserSkip, withPort } from "./browser-port.mjs";
import { stopCanvasServer, toolArgs } from "./skill-tools.mjs";

const SKILL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const PROJECT = process.env.CANVAS_TEST_PROJECT;
const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

const css = (gray) => `.divider{height:1px;background:rgb(${gray},${gray},${gray})}\n`;
const card = `<div style="width:320px;border:1px solid rgb(209,213,219);border-radius:8px;background:#fff;font:600 14px system-ui,sans-serif">
<div style="padding:14px 16px;color:rgb(16,16,16)">Visitors this week</div><div class="divider"></div>
<div style="padding:14px 16px;font-size:24px;color:rgb(16,16,16)">1,284</div></div>`;

function run(root, script, args) {
  return new Promise((resolve) => {
    let out = "";
    const child = spawn(process.execPath, toolArgs(script, root, args), { cwd: root, env: { ...process.env, CANVAS_ANSWERS_FILE: path.join(root, "answers.json") } });
    child.stdout.on("data", (chunk) => (out += chunk));
    child.stderr.on("data", (chunk) => (out += chunk));
    child.on("close", (code) => resolve({ code, out }));
  });
}

test(
  "a divider 7 levels lighter is a change on a screen and on a part: new picture, earlier one kept, queued as changed, held to see before",
  { skip: !PROJECT ? "set CANVAS_TEST_PROJECT to a project that has playwright and esbuild" : browserSkip, timeout: 600_000 },
  async () => {
    const root = mkdtempSync(path.join(tmpdir(), "canvas-faint-change-"));
    made.push(root);
    symlinkSync(path.join(PROJECT, "node_modules"), path.join(root, "node_modules"));
    const canvas = path.join(root, "design-canvas");
    mkdirSync(path.join(canvas, "project"), { recursive: true });
    mkdirSync(path.join(root, "app"), { recursive: true });
    writeFileSync(path.join(root, "app", "card.css"), css(225));
    /* The app: one page drawing the card, and a stand-in specimen page drawing the same card as the Design System's part. Both
       read the stylesheet from disk on every request, so the edit reaches the next capture. */
    const sets = [{ id: "card", name: "Card", group: "Cards", source: "app/card.css", blocks: [{ id: "b", title: "Card", rows: [{ id: "default", label: "Default" }], columns: [{ id: "default", label: "Default" }], cells: { "b/default/default": null } }] }];
    const page = (body) => `<!doctype html><html><head><title>Fixture App</title><style>${readFileSync(path.join(root, "app", "card.css"), "utf8")}</style></head><body style="margin:0;background:#fff">${body}</body></html>`;
    const server = http.createServer((request, response) => {
      response.setHeader("content-type", "text/html");
      if (request.url.startsWith("/design-canvas/system/"))
        response.end(
          page(`<script type="application/json" id="canvas-system">${JSON.stringify({ sets, problems: [] })}</script><main data-system-ready><div data-system-set="card"><div data-system-cell="b/default/default" style="display:inline-flex;padding:20px;background:#fff"><div data-system-target style="display:inline-flex">${card}</div></div></div></main>`),
        );
      else response.end(page(`<main style="padding:40px"><h1 style="font:600 20px system-ui">Fixture App</h1>${card}</main>`));
    });
    await new Promise((done) => server.listen(0, "127.0.0.1", done));
    const appUrl = `http://127.0.0.1:${server.address().port}`;
    writeFileSync(path.join(canvas, "settings.json"), JSON.stringify({ appUrl }));
    const screen = { id: "card", label: "Card", note: "The card", route: "/", kind: "Cards", expect: ["Fixture App"], oneViewport: true, sparse: true, source: ["app/card.css"] };
    writeFileSync(
      path.join(canvas, "project", "flows.ts"),
      `export const CANVASES = ${JSON.stringify({ faint: { title: "Faint", note: "One card.", viewport: { w: 1440, h: 900 }, frameScale: 0.8, flows: [{ id: "cards", title: "Cards", note: "The card.", screens: [screen], edges: [] }] } })};\n`,
    );
    const dumped = spawnSync(process.execPath, toolArgs("dump-screens.mjs", root, ["--canvas", "faint"]), { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
    assert.equal(dumped.status, 0, dumped.stderr);
    const screensFile = path.join(root, "faint.screens.json");
    writeFileSync(screensFile, dumped.stdout);
    const capture = () => run(root, "capture.mjs", ["--canvas", "faint", "--url", appUrl, "--no-login-check", "--screens-file", screensFile, "--no-warm", "--all", "--delta-out", path.join(root, "delta")]);
    const systemCapture = () => run(root, "system-capture.mjs", ["--lanes", "1"]);
    const shots = (...parts) => path.join(canvas, "shots", ...parts);
    const hashOf = (bytes) => createHash("sha256").update(bytes).digest("hex").slice(0, 16);
    try {
      /* First pictures, then the reviewer's first visit to both canvases. */
      for (const step of [await capture(), await systemCapture()]) assert.equal(step.code, 0, step.out);
      const screenBefore = readFileSync(shots("faint", "card.webp"));
      const cellBefore = readFileSync(shots("_system", "card", "b--default--default.png"));
      mkdirSync(path.join(canvas, "comments"), { recursive: true });
      for (const slug of ["faint", "design-system"])
        writeFileSync(path.join(canvas, "comments", `${slug}.json`), JSON.stringify({ comments: [], waiting: {}, viewedAt: "2026-01-01T00:00:00.000Z" }));

      /* The edit: the divider 7 grey levels lighter. */
      writeFileSync(path.join(root, "app", "card.css"), css(232));
      const screenRun = await capture();
      assert.equal(screenRun.code, 0, screenRun.out);
      assert.match(screenRun.out, /1 changed \(card\)/, screenRun.out);
      const systemRun = await systemCapture();
      assert.equal(systemRun.code, 0, systemRun.out);
      assert.doesNotMatch(systemRun.out, /only by rendering noise/);

      /* The screen: a new picture, the earlier one kept under it, and the frame waiting as changed. */
      const screenAfter = readFileSync(shots("faint", "card.webp"));
      assert.ok(!screenAfter.equals(screenBefore), "the screen's picture is the new one");
      const record = JSON.parse(readFileSync(shots("faint", "previous", "index.json"), "utf8")).frames.card;
      assert.equal(record.hash, hashOf(screenBefore));
      assert.equal(record.current, hashOf(screenAfter));
      assert.ok(readFileSync(shots("faint", "previous", "card.webp")).equals(screenBefore), "the earlier picture is the old one");
      assert.equal(JSON.parse(readFileSync(path.join(canvas, "comments", "faint.json"), "utf8")).waiting.card, "changed");

      /* The part: a new cell, the earlier cell kept, and the part waiting as changed. */
      const cellAfter = readFileSync(shots("_system", "card", "b--default--default.png"));
      assert.ok(!cellAfter.equals(cellBefore), "the part's cell is the new one");
      assert.ok(readFileSync(shots("_system-previous", "card", "b--default--default.png")).equals(cellBefore), "the earlier cell is the old one");
      assert.equal(JSON.parse(readFileSync(path.join(canvas, "comments", "design-system.json"), "utf8")).waiting["system:card"], "changed");

      /* The canvas: Hold to See Before is offered on the screen and on the part, and held it shows the earlier picture. */
      const { chromium } = await import(pathToFileURL(path.join(SKILL, "tool", "design-ref", "node_modules", "playwright", "index.mjs")).href);
      await withPort(async (port) => {
        const served = await run(root, "serve.mjs", ["--port", String(port)]);
        assert.equal(served.code, 0, served.out);
        const browser = await chromium.launch();
        try {
          const view = await browser.newPage({ viewport: { width: 1440, height: 900 } });
          const holdShows = async (url, frame, earlier) => {
            await view.goto(url);
            const hold = view.locator(`${frame} [data-canvas-hold]`).first();
            await hold.waitFor({ timeout: 20_000 });
            await hold.dispatchEvent("pointerdown", { button: 0, pointerId: 1, isPrimary: true });
            const src = await view.waitForFunction(
              ({ frame, earlier }) => [...document.querySelectorAll(`${frame} img`)].map((one) => one.getAttribute("src") ?? "").find((one) => one.includes(`previous=${earlier}`)) ?? null,
              { frame, earlier },
              { timeout: 10_000 },
            );
            const bytes = Buffer.from(await view.evaluate(async (address) => [...new Uint8Array(await (await fetch(address)).arrayBuffer())], await src.jsonValue()));
            return bytes;
          };
          const base = `http://localhost:${port}/design-canvas`;
          assert.ok((await holdShows(`${base}/faint`, '[data-canvas-screen="card"]', record.hash)).equals(screenBefore), "held, the screen shows its earlier picture");
          const earlierCells = JSON.parse(readFileSync(shots("_system-previous", "index.json"), "utf8")).sets.card;
          assert.ok((await holdShows(`${base}/design-system`, '[data-canvas-system-set="card"]', earlierCells.hash)).equals(cellBefore), "held, the part shows its earlier cell");
        } finally {
          await browser.close();
          stopCanvasServer(root);
        }
      });
    } finally {
      server.close();
    }
  },
);
