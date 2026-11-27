/**
 * A screen photographed again that differs only by rendering noise is the same picture to the change report, as a Design System
 * cell is to its capture (`onlyNoise` and `NOISE` in tool/visual-delta.mjs, `steadyCells` in tool/previous-pictures.mjs), and
 * every real design tweak is a change, however faint: a part drawn by Chromium before and after one small CSS change (a divider
 * 225 to 232, a border 16 levels lighter, text 16 to 24, a label 1 pixel over, corners 8 to 10), at 1x and 2x, is changed to the
 * report, keeps its earlier picture and, as a cell, keeps its new picture; the same part drawn twice, or with the noise shapes
 * measured on real reruns painted on, is identical, keeps nothing and keeps its old picture.
 *
 *   node --test tool/tests/picture-noise.test.mjs
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { decodePng, encodePng } from "../device-look.mjs";
import { keepPrevious, readPrevious, steadyCells } from "../previous-pictures.mjs";
import { NO_SKILL_DEPS } from "./skill-tools.mjs";

const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
const scratch = () => {
  const dir = mkdtempSync(path.join(tmpdir(), "canvas-picture-noise-"));
  made.push(dir);
  return dir;
};

const BASE = { divider: "rgb(225,225,225)", border: "rgb(209,213,219)", text: "rgb(16,16,16)", shift: 0, radius: 8 };
const TWEAKS = {
  divider: { divider: "rgb(232,232,232)" },
  border: { border: "rgb(225,229,235)" },
  text: { text: "rgb(24,24,24)" },
  shift: { shift: 1 },
  radius: { radius: 10 },
};
const part = (s) => `<!doctype html><body style="margin:0;background:#fff;font-family:system-ui,sans-serif">
<div id="part" style="display:inline-block;padding:20px;background:#fff"><div style="width:260px;border:1px solid ${s.border};border-radius:${s.radius}px;background:#fff">
<div style="padding:14px 16px;font-size:13px;font-weight:600;color:${s.text};position:relative;left:${s.shift}px">Visitors this week</div>
<div style="height:1px;background:${s.divider}"></div>
<div style="padding:14px 16px;font-size:24px;font-weight:700;color:${s.text}">1,284</div></div></div></body>`;

/** The noise shapes measured on real reruns, painted over a picture: a 3 row strip 2 levels off, specks to 21 summed, one lone pixel 36 off. */
function withNoise(png) {
  const image = decodePng(png);
  const at = (x, y) => (y * image.w + x) * 4;
  const shade = (x, y, by) => {
    for (let k = 0; k < 3; k += 1) image.data[at(x, y) + k] = Math.max(0, image.data[at(x, y) + k] - by);
  };
  for (let y = image.h - 3; y < image.h; y += 1) for (let x = 0; x < image.w; x += 1) shade(x, y, 2);
  for (let n = 0; n < 20; n += 1) for (let dy = 0; dy < 3; dy += 1) for (let dx = 0; dx < 3; dx += 1) shade(5 + ((n * 37) % (image.w - 10)) + dx, 5 + ((n * 23) % (image.h - 12)) + dy, 7);
  shade(Math.floor(image.w / 2), image.h - 8, 12);
  return encodePng(image);
}

test("real tweaks are changes and real noise is not, to the change report, the earlier pictures and a Design System cell", { skip: NO_SKILL_DEPS, timeout: 120_000 }, async () => {
  const { chromium } = await import("playwright");
  const { reportVisualChange } = await import("../visual-delta.mjs");
  const browser = await chromium.launch();
  try {
    for (const scale of [1, 2]) {
      const page = await browser.newPage({ deviceScaleFactor: scale });
      const shot = async (s) => {
        await page.setContent(part(s));
        return page.locator("#part").screenshot();
      };
      const before = await shot(BASE);
      const size = { w: 302, h: 143 };
      const inputs = new Map([
        ["rerun", { before, after: await shot(BASE), size }],
        ["noise", { before, after: withNoise(before), size }],
      ]);
      for (const [name, tweak] of Object.entries(TWEAKS)) inputs.set(name, { before, after: await shot({ ...BASE, ...tweak }), size });
      await page.close();

      /* The change report: the screens' verdict. */
      const context = await browser.newContext();
      const report = await reportVisualChange({ context, inputs, comments: [], outDir: scratch(), canvasSlug: "noise", log: () => undefined });
      await context.close();
      const by = Object.fromEntries(report.map((frame) => [frame.id, frame]));
      for (const id of ["rerun", "noise"]) assert.equal(by[id].status, "identical", `${scale}x ${id}: ${JSON.stringify(by[id])}`);
      for (const id of Object.keys(TWEAKS)) {
        assert.equal(by[id].status, "changed", `${scale}x ${id}: ${JSON.stringify(by[id])}`);
        assert.ok(by[id].changedPct > 0 && by[id].areas?.length > 0, `${scale}x ${id} has a measured change and an area`);
      }

      /* The earlier pictures: kept for every tweak, for no noise. */
      const canvasDir = scratch();
      const kept = keepPrevious({ canvasDir, slug: "noise", inputs, measured: report, viewedAt: "2026-01-01T00:00:00.000Z" });
      assert.deepEqual(kept.set.sort(), Object.keys(TWEAKS).sort(), `${scale}x`);
      assert.deepEqual(Object.keys(readPrevious(canvasDir, "noise").frames).sort(), Object.keys(TWEAKS).sort());

      /* A Design System cell: the noisy one keeps its picture and hash, every tweak brings its new picture. */
      const dir = scratch();
      const hash = (bytes) => createHash("sha1").update(bytes).digest("hex").slice(0, 12);
      const sets = [...inputs.keys()].map((id) => {
        mkdirSync(path.join(dir, id), { recursive: true });
        writeFileSync(path.join(dir, id, "b--r--c.png"), before);
        return { id, blocks: [{ id: "b", cells: { "b/r/c": { w: 302, h: 143, hash: hash(inputs.get(id).after) } } }] };
      });
      const staged = new Map([...inputs].map(([id, input]) => [id, new Map([["b--r--c.png", input.after]])]));
      const steadied = steadyCells({ dir, sets, staged, fileOf: (key) => `${key.replace(/\//g, "--")}.png`, hashOf: hash });
      assert.deepEqual(steadied, ["noise/b/r/c"], `${scale}x: the rerun came out byte for byte, the noise is steadied, no tweak is`);
      assert.ok(staged.get("noise").get("b--r--c.png").equals(readFileSync(path.join(dir, "noise", "b--r--c.png"))));
      for (const id of Object.keys(TWEAKS)) assert.notEqual(sets.find((one) => one.id === id).blocks[0].cells["b/r/c"].hash, hash(before), `${scale}x ${id}`);
    }
  } finally {
    await browser.close();
  }
});
