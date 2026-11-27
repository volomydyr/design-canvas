/**
 * The canvases' home page reads each canvas's review queue and comments as the canvas page does (`review` in core/shots-route.ts,
 * the server's hold in tool/passed-state.mjs): what a round under way queued or marked worked reaches the home card's waiting dot
 * only once that round passes. No browser.
 *
 * Run: node --test tool/tests/home-held-queue.test.mjs
 */
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { sampleRound, SLUG, WORKED_NOTE } from "./whole-round-fixture.mjs";

const TOOL = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

test("the home answer holds a round's queue and worked notes until the round passes, like the canvas page", async () => {
  const round = await sampleRound();
  made.push(round.root);
  const { canvasApp } = await import(pathToFileURL(path.join(TOOL, "server", "app.mjs")).href);
  const app = await canvasApp({ projectRoot: round.root });
  try {
    const json = async (address, page = true) =>
      (await app.answer(new Request(`http://localhost:4100${address}`, { headers: page ? { "sec-fetch-site": "same-origin" } : {} }))).json();
    const look = async (page = true) => {
      const home = (await json("/api/design-canvas/shots?home=1", page)).canvases[SLUG];
      const review = await json(`/api/design-canvas/comments?canvas=${SLUG}`, page);
      const worked = (comments) => Boolean(comments.find((one) => one.id === WORKED_NOTE)?.consumedAt);
      return {
        home: { waiting: home.waiting ?? {}, worked: worked(home.comments) },
        canvas: { waiting: review.waiting ?? {}, worked: worked(review.comments) },
      };
    };
    const first = await look();
    assert.deepEqual(first.home, first.canvas, "before the round, the home page and the canvas page agree");
    await round.start();
    await app.declaration.reload();
    const during = await look();
    assert.deepEqual(during.home, first.home, "mid-round, the home page shows the queue and notes of the last passed round");
    assert.deepEqual(during.home, during.canvas, "and the same as the canvas page");
    const tool = await look(false);
    assert.ok(Object.keys(tool.home.waiting).length > Object.keys(first.home.waiting).length || tool.home.worked !== first.home.worked, "a tool reads the round's work as it is");
    await round.pass();
    const passed = await look();
    assert.deepEqual(passed.home, passed.canvas, "after the pass, the round's queue reaches both pages");
    assert.ok(Object.keys(passed.home.waiting).length > Object.keys(first.home.waiting).length, "the passed round's new and changed screens are queued");
  } finally {
    app.stop();
  }
});
