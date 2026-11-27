/**
 * Tests for the reshoot that confirms a change: a frame whose picture looks changed is photographed once more in the same capture,
 * and an area of its change that the second shot does not show again (rendering that differs from one shot to the next, with no
 * code change behind it) is not counted. A frame left with no area is no change: it gets no Changed mark.
 *
 *   node --test tool/tests/reshoot-confirm.test.mjs
 */
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";

import { chromium } from "playwright";

import * as newFrames from "../new-frames.mjs";
import * as delta from "../visual-delta.mjs";

const { classifyFrames, nextWaiting } = newFrames;

/* ------------------------------------------------------------------ which areas a second shot confirms */

const grid = (digit) => digit.repeat(64 * 3);
const area = (x, y, w, h, before = "f", after = "2") => ({ look: `${w}x${h}:${grid(before)}:${grid(after)}`, x, y, w, h, count: w * h });

/* Pictures as RGBA bytes: white, with boxes filled in. */
const W = 200;
const H = 100;
const WHITE = [255, 255, 255, 255];
const rgba = (boxes = []) => {
  const data = new Uint8ClampedArray(W * H * 4);
  for (let at = 0; at < W * H; at += 1) data.set(WHITE, at * 4);
  for (const { x, y, w, h, color } of boxes) for (let row = y; row < y + h; row += 1) for (let col = x; col < x + w; col += 1) data.set(color, (row * W + col) * 4);
  return data;
};
const INK = [20, 20, 20, 255];
const GREY = [150, 150, 150, 255];
const shares = (old, first, again, boxes) => newFrames.reproducedShares(old, first, again, W, H, 32, boxes);

test("a change the second shot draws again is confirmed, even with a little rendering noise beside it in the same box", () => {
  const old = rgba();
  const fix = { x: 20, y: 20, w: 60, h: 10, color: INK };
  const first = rgba([fix, { x: 82, y: 20, w: 3, h: 10, color: GREY }]);
  const again = rgba([fix]);
  const [share] = shares(old, first, again, [{ x: 20, y: 20, w: 65, h: 10 }]);
  assert.ok(share > 0.9, String(share));
});

test("rendering that flips back on the second shot, or draws a third way, is not confirmed", () => {
  const old = rgba([{ x: 20, y: 20, w: 60, h: 10, color: GREY }]);
  const first = rgba([{ x: 20, y: 20, w: 60, h: 10, color: INK }]);
  const box = [{ x: 20, y: 20, w: 60, h: 10 }];
  assert.equal(shares(old, first, old, box)[0], 0, "back to what it was");
  assert.equal(shares(old, first, rgba([{ x: 20, y: 20, w: 60, h: 10, color: [90, 90, 90, 255] }]), box)[0], 0, "a third rendering");
});

test("self-contained: rebuilt from its own source text (as the browser receives it) it gives the same shares", () => {
  const rebuilt = new Function(`return (${newFrames.reproducedShares.toString()})`)();
  const old = rgba();
  const first = rgba([{ x: 20, y: 20, w: 60, h: 10, color: INK }]);
  const box = [{ x: 0, y: 0, w: 100, h: 50 }];
  assert.deepEqual(rebuilt(old, first, first, W, H, 32, box), shares(old, first, first, box));
});

test("areas whose change the second shot drew again for at least half of its pixels are kept, the rest dropped", () => {
  const real = area(20, 300, 120, 20);
  const noise = area(70, 23, 64, 20, "3", "4");
  const { kept, dropped } = newFrames.confirmedAreas([real, noise], [0.97, 0.1]);
  assert.deepEqual(kept, [real]);
  assert.deepEqual(dropped, [noise]);
  assert.deepEqual(newFrames.confirmedAreas([real], [newFrames.CONFIRM_SHARE]).kept, [real], "exactly the share is enough");
});

/* ------------------------------------------------------------------ the queue: a frame left with no area */

const shot = (screenId, files, picture) => ({ screenId, hash: picture, stamp: { decl: "d", sources: files, product: files } });

test("a frame whose every area was not confirmed gets no Changed mark, even when a file of its own moved, and a mark it had stays", () => {
  const before = [shot("own", { "app/own.tsx": "1" }, "a"), shot("kept", { "app/kept.tsx": "1" }, "a"), shot("real", { "app/real.tsx": "1" }, "a")];
  const after = [shot("own", { "app/own.tsx": "2" }, "b"), shot("kept", { "app/kept.tsx": "2" }, "b"), shot("real", { "app/real.tsx": "2" }, "b")];
  const looks = new Map([
    ["own", []],
    ["kept", []],
    ["real", [area(20, 300, 120, 20).look]],
  ]);
  const next = nextWaiting({ waiting: { kept: "new" }, frames: classifyFrames({ before, after }), before, after, declared: new Set(["own", "kept", "real"]), viewed: true, looks });
  assert.deepEqual(next, { kept: "new", real: "changed" });
});

test("only frames that could wait as changed are worth a second shot: code moved under the same declaration, and no notes of their own", () => {
  const before = [
    shot("moved", { "app/a.tsx": "1" }, "a"),
    shot("still", { "app/b.tsx": "1" }, "a"),
    shot("noted", { "app/c.tsx": "1" }, "a"),
    { ...shot("redeclared", { "app/d.tsx": "1" }, "a"), stamp: { decl: "old", product: { "app/d.tsx": "1" } } },
  ];
  const after = [
    shot("moved", { "app/a.tsx": "2" }, "b"),
    shot("still", { "app/b.tsx": "1" }, "b"),
    shot("noted", { "app/c.tsx": "2" }, "b"),
    { ...shot("redeclared", { "app/d.tsx": "2" }, "b"), stamp: { decl: "new", product: { "app/d.tsx": "2" } } },
  ];
  const ids = newFrames.confirmable({ frames: classifyFrames({ before, after }), before, after, commented: new Set(["noted"]) });
  assert.deepEqual([...ids].sort(), ["moved"]);
});

/* ------------------------------------------------------------------ the change report with a second shot */

let browser;
before(async () => {
  browser = await chromium.launch();
});
after(async () => browser?.close());
const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

const boxes = (list) =>
  `<!doctype html><body style="margin:0;background:#fff;width:320px;height:240px">${list
    .map(([x, y, w, h, color]) => `<div style="position:absolute;left:${x}px;top:${y}px;width:${w}px;height:${h}px;background:${color}"></div>`)
    .join("")}</body>`;
async function picture(html) {
  const context = await browser.newContext({ viewport: { width: 320, height: 240 } });
  try {
    const page = await context.newPage();
    await page.setContent(html);
    return await page.screenshot({ type: "png" });
  } finally {
    await context.close();
  }
}

test("the report asks a second shot only of changed frames worth one, drops what it does not show again, and writes that down", async () => {
  const OLD = boxes([[20, 20, 60, 30, "#dc2626"], [200, 150, 60, 30, "#1d4ed8"]]);
  const old = await picture(OLD);
  /* noise: the box drew darker on the first shot and as before on the second. real: the box moved, on both shots. */
  const darker = await picture(boxes([[20, 20, 60, 30, "#7f1d1d"], [200, 150, 60, 30, "#1d4ed8"]]));
  const moved = await picture(boxes([[20, 20, 60, 30, "#dc2626"], [210, 160, 60, 30, "#1d4ed8"]]));
  const both = await picture(boxes([[20, 20, 60, 30, "#7f1d1d"], [210, 160, 60, 30, "#1d4ed8"]]));
  const size = { w: 320, h: 240 };
  const inputs = new Map([
    ["noise", { before: old, after: darker, size }],
    ["real", { before: old, after: moved, size }],
    ["mixed", { before: old, after: both, size }],
    ["unasked", { before: old, after: darker, size }],
    ["same", { before: old, after: old, size }],
  ]);
  const asked = [];
  const retake = async (ids) => {
    asked.push(...ids);
    return new Map([
      ["noise", { image: old }],
      ["real", { image: moved }],
      ["mixed", { image: moved }],
    ]);
  };
  const context = await browser.newContext();
  const outDir = mkdtempSync(path.join(tmpdir(), "canvas-reshoot-"));
  made.push(outDir);
  try {
    const frames = await delta.reportVisualChange({ context, inputs, comments: [], outDir, canvasSlug: "t", log: () => undefined, confirm: (id) => id !== "unasked", retake });
    const byId = Object.fromEntries(frames.map((frame) => [frame.id, frame]));
    assert.deepEqual(asked.sort(), ["mixed", "noise", "real"]);
    assert.deepEqual(byId.noise.areas, []);
    assert.equal(byId.noise.unconfirmed.length, 1);
    assert.equal(byId.real.areas.length, 1);
    assert.deepEqual(
      byId.mixed.areas.map((one) => [one.x, one.y]),
      byId.real.areas.map((one) => [one.x, one.y]),
      "the moved box is kept, the darker one dropped",
    );
    assert.ok(byId.unasked.areas.length > 0 && byId.unasked.unconfirmed === undefined, "a frame not worth a second shot keeps its areas");
    const written = JSON.parse(readFileSync(path.join(outDir, "delta.json"), "utf8")).frames;
    assert.deepEqual(written.find((frame) => frame.id === "noise").areas, []);
  } finally {
    await context.close();
  }
});
