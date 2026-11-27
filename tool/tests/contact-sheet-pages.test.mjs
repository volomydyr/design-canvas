/**
 * The contact sheet of a round that retakes a whole canvas. One page of 227 phone frames is about 200,000 px tall, and Chromium
 * paints a full-page screenshot only to about half of that: the rest of the PNG comes out blank, and no image viewer opens a picture
 * that tall anyway. So a long sheet is split into pages a viewer opens, each painted to its end, every frame drawn on exactly one
 * of them, and opening a page counts as looking at the frames that page draws, and no others.
 *
 *   node --test tool/tests/contact-sheet-pages.test.mjs        (opens a browser for some seconds)
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import * as sheets from "../contact-sheet.mjs";
import { recordOpened } from "../opened-pictures.mjs";
import { NO_SKILL_DEPS, SKILL } from "./skill-tools.mjs";

const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

const FRAMES = 227;

/** A canvas folder with a round of `count` changed phone frames, each picture 402x874 (as the proof canvas's are). */
async function roundOf(chromium, count) {
  const root = mkdtempSync(path.join(tmpdir(), "canvas-sheet-pages-"));
  made.push(root);
  const canvasDir = path.join(root, "design-canvas");
  const shotsDir = path.join(canvasDir, "shots", "home");
  const roundDir = path.join(canvasDir, "rounds", "home", "20261114-122724");
  mkdirSync(path.join(roundDir, "before"), { recursive: true });
  mkdirSync(shotsDir, { recursive: true });
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 402, height: 874 } });
  await page.setContent('<body style="margin:0;background:#2b6cb0"><div style="height:874px"></div></body>');
  const picture = await page.screenshot({ type: "png" });
  await browser.close();
  const frames = [];
  for (let at = 0; at < count; at += 1) {
    const id = `home-frame-${at}--phone`;
    writeFileSync(path.join(shotsDir, `${id}.webp`), picture);
    writeFileSync(path.join(roundDir, "before", `${id}.webp`), picture);
    frames.push({ id, status: "changed", changedPct: 1.5, before: { w: 402, h: 874 }, after: { w: 402, h: 874 }, bbox: { x: 10, y: 10, w: 100, h: 40 }, afterHash: `hash-${at}` });
  }
  const delta = { frames: [...frames, { id: "home-same--phone", status: "identical" }] };
  writeFileSync(path.join(roundDir, "delta.json"), JSON.stringify(delta));
  writeFileSync(path.join(shotsDir, "manifest.json"), JSON.stringify({ shots: frames.map((one) => ({ screenId: one.id, file: `${one.id}.webp`, hash: one.afterHash })) }));
  return { root, canvasDir, shotsDir, roundDir, delta };
}

/** How far down a PNG is painted: the last row, in steps of 10 px, with a pixel that is not the page's background (#f3f3f1). */
async function paintedTo(chromium, file) {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const data = `data:image/png;base64,${readFileSync(file).toString("base64")}`;
    return await page.evaluate(async (src) => {
      const image = new Image();
      image.src = src;
      await image.decode();
      const canvas = document.createElement("canvas");
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      const context = canvas.getContext("2d");
      context.drawImage(image, 0, 0);
      let last = -1;
      for (let y = 0; y < canvas.height; y += 10) {
        const row = context.getImageData(0, y, canvas.width, 1).data;
        for (let x = 0; x < row.length; x += 4 * 20) if (Math.abs(row[x] - 243) > 6 || Math.abs(row[x + 2] - 241) > 6) last = y;
      }
      return { height: canvas.height, last };
    }, data);
  } finally {
    await browser.close();
  }
}

test("a whole canvas's sheet comes in pages a viewer opens, each painted to its end, every frame on one page", { skip: NO_SKILL_DEPS, timeout: 300_000 }, async () => {
  const { chromium } = createRequire(path.join(SKILL, "package.json"))("playwright");
  const { root, canvasDir, shotsDir, roundDir, delta } = await roundOf(chromium, FRAMES);
  const sheet = await sheets.buildContactSheet({ chromium, deltaDir: roundDir, delta, shotsDir, canvas: "home", title: "Round 20261114-122724" });
  assert.ok(Array.isArray(sheet.pngFiles) && sheet.pngFiles.length > 1, `a sheet of ${FRAMES} frames is split into pages: ${JSON.stringify(sheet.pngFiles)}`);
  assert.equal(sheet.pngFile, path.join(roundDir, "contact-sheet.png"), "the first page keeps the sheet's name");
  assert.equal(sheet.drawn, FRAMES);

  const index = JSON.parse(readFileSync(path.join(roundDir, "contact-sheet.json"), "utf8"));
  const listed = index.pages.flatMap((one) => one.frames);
  assert.equal(listed.length, FRAMES, "every changed frame is drawn once");
  assert.equal(new Set(listed).size, FRAMES);
  assert.deepEqual(index.pages.map((one) => path.join(roundDir, one.file)), sheet.pngFiles);

  for (const file of sheet.pngFiles) {
    const { height, last } = await paintedTo(chromium, file);
    assert.ok(height <= sheets.PAGE_MAX_PX, `${path.basename(file)} is ${height} px tall`);
    assert.ok(last >= height - 120, `${path.basename(file)} is painted to ${last} of ${height} px`);
  }
  /* The identical frames are named once, on the last page. */
  const htmls = index.pages.map((one) => readFileSync(path.join(roundDir, one.file.replace(/\.png$/, ".html")), "utf8"));
  assert.equal(htmls.filter((html) => html.includes("home-same--phone")).length, 1);
  assert.match(htmls.at(-1), /home-same--phone/);

  /* Opening the second page is a look at its frames, and not at the first page's. */
  const second = index.pages[1];
  recordOpened(path.join(roundDir, second.file));
  const opened = readFileSync(path.join(canvasDir, "rounds", "home", "opened.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line).frame);
  assert.deepEqual([...new Set(opened)].sort(), [...second.frames].sort());
  assert.ok(!opened.includes(index.pages[0].frames[0]));
  assert.ok(root);
});

test("a sheet that fits one page is one page, as before", { skip: NO_SKILL_DEPS, timeout: 120_000 }, async () => {
  const { chromium } = createRequire(path.join(SKILL, "package.json"))("playwright");
  const { shotsDir, roundDir, delta } = await roundOf(chromium, 6);
  const sheet = await sheets.buildContactSheet({ chromium, deltaDir: roundDir, delta, shotsDir, canvas: "home", title: "Round" });
  assert.deepEqual(sheet.pngFiles, [path.join(roundDir, "contact-sheet.png")]);
  const { height, last } = await paintedTo(chromium, sheet.pngFile);
  assert.ok(last >= height - 120 && height < sheets.PAGE_MAX_PX);
});
