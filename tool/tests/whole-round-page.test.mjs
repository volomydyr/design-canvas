/**
 * Only a finished round reaches the canvas, on the reviewer's page: a reload in the middle of a round shows the canvas as the last
 * passed round left it, the agent's question included; a round whose session died changes nothing; a round that passes shows all
 * of it at once, through the end-of-round refresh. Over the design sample, its round written as the tools write one
 * (whole-round-fixture.mjs).
 *
 * Browser test: runs with DESIGN_REF_PORT set (tool/tests/browser-port.mjs):
 *   DESIGN_REF_PORT=<a free slot's port> node --test tool/tests/whole-round-page.test.mjs
 */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { browserSkip, withPort } from "./browser-port.mjs";
import { CHANGED_FRAME, NEW_FRAME, QUESTION, sampleRound, SLUG, WORKED_NOTE, ASKED_NOTE } from "./whole-round-fixture.mjs";

const SKILL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const { startCanvas } = await import(pathToFileURL(path.join(SKILL, "tool", "design-ref", "current.mjs")).href);
const { chromium } = createRequire(path.join(SKILL, "package.json"))("playwright");

const ready = async (page) => {
  await page.waitForSelector("[data-canvas-toolbar]");
  await page.waitForFunction(() => window.__devCanvas && document.querySelector("[data-canvas-screen] img[data-canvas-shot]"));
  await page.waitForTimeout(900);
};
/** What the page shows of the round: the new frame drawn, the changed frame's picture, the worked note, the queue it reads. */
const shown = (page) =>
  page.evaluate(
    async ([slug, added, changed, worked]) => {
      const review = await (await fetch(`/api/design-canvas/comments?canvas=${slug}`, { cache: "no-store" })).json();
      const picture = document.querySelector(`[data-canvas-screen="${changed}"] img[data-canvas-shot]`)?.getAttribute("src") ?? "";
      return {
        added: document.querySelectorAll(`[data-canvas-screen="${added}"]`).length > 0,
        picture: new URLSearchParams(picture.split("?")[1] ?? "").get("v"),
        worked: Boolean(review.comments.find((one) => one.id === worked)?.consumedAt),
        queued: Object.keys(review.waiting ?? {}).sort(),
      };
    },
    [SLUG, NEW_FRAME, CHANGED_FRAME, WORKED_NOTE],
  );

async function withRound(fn) {
  const round = await sampleRound();
  try {
    await withPort(async (port) => {
      const canvas = await startCanvas({ port, project: { root: round.root } });
      const browser = await chromium.launch();
      try {
        const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
        const page = await context.newPage();
        await page.goto(`${canvas.base}/design-canvas/${SLUG}`);
        await ready(page);
        await fn({ round, canvas, page });
      } finally {
        await browser.close();
        await canvas.close();
      }
    });
  } finally {
    round.remove();
  }
}

test("a reload in the middle of a round shows the last passed round, with the agent's question; a round whose session died changes nothing", { skip: browserSkip, timeout: 300_000 }, async () => {
  await withRound(async ({ round, canvas, page }) => {
    const before = await shown(page);
    assert.equal(before.added, false);
    assert.equal(before.picture, round.before.hash);
    await round.start();
    await canvas.app.declaration.reload();
    await page.reload();
    await ready(page);
    assert.deepEqual(await shown(page), before, "the earlier canvas, whole");
    /* The agent's question reaches the page during the round, in its note's box. */
    await page.evaluate((id) => window.__devCanvas.openPin(id), ASKED_NOTE);
    await page.getByText(QUESTION).first().waitFor({ timeout: 10_000 });
    /* The session dies: the dot stops, nothing is offered, and a reload shows the same earlier canvas. */
    round.kill();
    await page.waitForTimeout(4000);
    assert.equal(await page.locator("[data-canvas-finished]").count(), 0, "no refresh is offered");
    await page.reload();
    await ready(page);
    assert.deepEqual(await shown(page), before, "the earlier canvas, whole, after the stopped round");
  });
});

test("a round that passes shows everything at once, through the end-of-round refresh, and a fresh page shows it too", { skip: browserSkip, timeout: 300_000 }, async () => {
  await withRound(async ({ round, canvas, page }) => {
    const before = await shown(page);
    await round.start();
    await canvas.app.declaration.reload();
    await page.reload();
    await ready(page);
    await page.waitForTimeout(3000);
    assert.deepEqual(await shown(page), before, "nothing appears while the round is under way");
    await round.pass();
    /* The page offers its refresh and refreshes itself, then shows the whole round. */
    /* The new frame mounts only in the reloaded document, under a world that stays hidden until it is placed (canvas-surface.tsx):
       wait for the frame, then for the canvas to be drawn, then hold the frame to having a size of its own. */
    await page.waitForSelector(`[data-canvas-screen="${NEW_FRAME}"]`, { state: "attached", timeout: 30_000 });
    await ready(page);
    await page.waitForFunction(() => document.querySelector("[data-canvas-world]")?.style.visibility !== "hidden", null, { timeout: 30_000 });
    const box = await page.locator(`[data-canvas-screen="${NEW_FRAME}"]`).boundingBox();
    assert.ok(box && box.width > 0 && box.height > 0, `the new frame is drawn with a size: ${JSON.stringify(box)}`);
    const after = await shown(page);
    assert.deepEqual(after, { added: true, picture: round.after().hash, worked: true, queued: [...before.queued, CHANGED_FRAME, NEW_FRAME].sort() });
    const fresh = await page.context().newPage();
    await fresh.goto(page.url());
    await ready(fresh);
    assert.deepEqual(await shown(fresh), after);
  });
});
