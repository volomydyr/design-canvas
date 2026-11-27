/**
 * Tests for the check that the options of a panel are different patterns (`layoutOverlaps` in visual-delta.mjs).
 *
 *   node --test tool/tests/layout-patterns.test.mjs
 *
 * What these tests prove: the same centered card with its contents rearranged is one layout; a split page beside it is another; a
 * picture cropped to the option's own box is judged by that box alone, so the page around an option never counts.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { chromium } from "playwright";

import { layoutOverlap, layoutOverlaps, SAME_LAYOUT } from "../visual-delta.mjs";

test("the overlap of two layouts is their shared cells over all cells marked", () => {
  assert.equal(layoutOverlap([1, 2, 3, 4], [1, 2, 3, 4]), 1);
  assert.equal(layoutOverlap([1, 2], [3, 4]), 0);
  assert.equal(layoutOverlap([1, 2, 3], [2, 3, 4]), 0.5);
  assert.equal(layoutOverlap([], []), 0);
});

test("a card with its contents rearranged is one pattern; a split page is another", async () => {
  const page = (body) =>
    `<html><body style="margin:0;width:1200px;height:860px;background:#f7f8fa;font:14px sans-serif">${body}</body></html>`;
  const card = (inner) =>
    `<div style="position:absolute;left:400px;top:300px;width:400px;height:260px;background:#fff;box-shadow:0 1px 4px #0002;padding:24px;box-sizing:border-box">${inner}</div>`;
  const pages = {
    card: page(card(`<h2 style="text-align:center">Turn on Bluetooth</h2><p style="text-align:center">Your camera finds it</p><div style="height:36px;background:#1aa">x</div>`)),
    rearranged: page(card(`<h2>Bluetooth is needed</h2><ol><li>Turn it on</li><li>Come back</li></ol><div style="height:36px;width:120px;background:#1aa">x</div>`)),
    split: page(`<div style="position:absolute;left:0;top:0;width:560px;height:860px;background:#e8f6f6"></div><div style="position:absolute;left:640px;top:330px;width:480px"><h1>Connect it</h1><div style="height:36px;width:120px;background:#1aa">x</div></div>`),
  };
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ viewport: { width: 1200, height: 860 } });
    const shot = async (html) => {
      const tab = await context.newPage();
      await tab.setContent(html);
      const bytes = await tab.screenshot({ type: "png" });
      await tab.close();
      return bytes;
    };
    const pictures = [];
    for (const [id, html] of Object.entries(pages)) pictures.push({ id, bytes: await shot(html), box: null });
    const overlap = (a, b) => (pairs) => pairs.find((pair) => (pair.a === a && pair.b === b) || (pair.a === b && pair.b === a)).overlap;
    const pairs = await layoutOverlaps({ context, pictures });
    assert.ok(overlap("card", "rearranged")(pairs) >= SAME_LAYOUT, `the rearranged card is the same layout: ${overlap("card", "rearranged")(pairs)}`);
    assert.ok(overlap("card", "split")(pairs) < SAME_LAYOUT, `a split page is another layout: ${overlap("card", "split")(pairs)}`);
    /* Cropped to its own box, an option is judged by that box alone: the same card drawn on two different pages is one layout. */
    const onAnotherPage = await shot(page(`<div style="position:absolute;left:0;top:0;width:300px;height:860px;background:#222"></div>${card(`<h2 style="text-align:center">Turn on Bluetooth</h2><p style="text-align:center">Your camera finds it</p><div style="height:36px;background:#1aa">x</div>`)}`));
    const box = { x: 400, y: 300, w: 400, h: 260 };
    const cropped = await layoutOverlaps({ context, pictures: [{ id: "here", bytes: pictures[0].bytes, box }, { id: "there", bytes: onAnotherPage, box }] });
    assert.ok(cropped[0].overlap >= SAME_LAYOUT, `the page around the option does not count: ${cropped[0].overlap}`);
  } finally {
    await browser.close();
  }
});
