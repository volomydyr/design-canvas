/**
 * Questions during a round keep the canvas's look, in a real browser on the navigation lab: a question of Claude's that waits for
 * the reviewer keeps its pin and outline in the review green and the review row in its kind's color, before and after the
 * answer, in the dark and the light theme.
 *
 * With R40_SHOTS=<folder>, it keeps pictures at 2x of the waiting question (pin, outline and box), the review row while it waits
 * and after the answer, each from the same fresh load in both themes.
 *
 * Browser test: DESIGN_REF_PORT=<a free slot's port> node --test tool/tests/r40-xask-look.test.mjs
 */
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { browserSkip } from "./browser-port.mjs";
import { withNavLab } from "./nav-harness.mjs";

const SKILL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const { commentPaths, readCommentFile, writeCommentFile } = await import(pathToFileURL(path.join(SKILL, "core", "comment-file.mjs")).href);
const { asking } = await import(pathToFileURL(path.join(SKILL, "core", "note-state.mjs")).href);
const SHOTS = process.env.R40_SHOTS ? path.resolve(process.env.R40_SHOTS) : null;
const SLUG = "sample";
const VIEW = { width: 1440, height: 900 };
const GREEN = "rgb(43, 117, 85)";
const KIND_COLOR = { comments: "rgb(43, 117, 85)", changed: "rgb(184, 92, 0)", new: "rgb(39, 99, 145)" };
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

async function until(what, check, { timeout = 20_000, every = 200 } = {}) {
  const deadline = Date.now() + timeout;
  let last;
  for (;;) {
    last = await check();
    if (last) return last;
    if (Date.now() > deadline) assert.fail(`${what}: ${JSON.stringify(last)}`);
    await sleep(every);
  }
}

/** A crop around the elements, at the page's own scale. */
async function shot(page, name, selectors, pad = 24) {
  if (!SHOTS) return;
  const boxes = (await Promise.all(selectors.map((one) => page.locator(one).first().boundingBox().catch(() => null)))).filter(Boolean);
  if (boxes.length === 0) return;
  const x = Math.max(0, Math.min(...boxes.map((b) => b.x)) - pad);
  const y = Math.max(0, Math.min(...boxes.map((b) => b.y)) - pad);
  const right = Math.min(VIEW.width, Math.max(...boxes.map((b) => b.x + b.width)) + pad);
  const bottom = Math.min(VIEW.height, Math.max(...boxes.map((b) => b.y + b.height)) + pad);
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`), clip: { x, y, width: right - x, height: bottom - y } });
}

/** What the test reads: the pin's disc, its outline, the review row. */
const read = (page, id) =>
  page.evaluate((id) => {
    const pin = document.querySelector(`[data-canvas-pin="${id}"]`);
    const disc = pin?.querySelector("[data-canvas-pin-disc]");
    const outline = pin?.previousElementSibling?.querySelector("[data-canvas-outline-tone]");
    const bar = document.querySelector("[data-canvas-review]");
    return {
      tone: pin?.getAttribute("data-canvas-pin-tone") ?? null,
      disc: disc ? getComputedStyle(disc).backgroundColor : null,
      outline: outline ? getComputedStyle(outline).boxShadow : null,
      bar: bar ? getComputedStyle(bar).backgroundColor : null,
      kind: bar?.getAttribute("data-canvas-review") ?? null,
      tinted: bar?.getAttribute("data-canvas-review-tint") ?? null,
      approved: bar ? bar.hasAttribute("data-canvas-review-approved") : null,
    };
  }, id);

const open = (page, id) => page.evaluate((id) => window.dispatchEvent(new CustomEvent("design-canvas:open-comment", { detail: { id } })), id);

async function settle(page) {
  await page.mouse.move(VIEW.width / 2, 120);
  await sleep(700);
}

async function load(page, base, theme) {
  await page.goto(`${base}/design-canvas/${SLUG}`);
  await page.evaluate((theme) => localStorage.setItem("design-canvas:theme", theme), theme);
  await page.reload();
  await page.waitForSelector("[data-canvas-toolbar]");
  await page.waitForFunction(() => window.__devCanvas && document.querySelector("[data-canvas-screen] img[data-canvas-shot]"));
  await sleep(900);
}

test("a waiting question keeps the look: its pin and outline green, the review row in its kind's color, before and after the answer", { skip: browserSkip, timeout: 400_000 }, async () => {
  await withNavLab(async ({ browser, fresh }) => {
    await fresh(async ({ base, labOut }) => {
      const canvasDir = path.join(labOut, "design-canvas");
      const paths = commentPaths(canvasDir, SLUG);
      const file = await readCommentFile(paths);
      /* A note Claude is working on (sent, not worked, no question yet) gets a question that waits for the reviewer. */
      const target = file.comments.find((one) => (!one.kind || one.kind === "note") && !one.consumedAt && !one.question && !one.removedAt && one.handedOffAt !== null);
      assert.ok(target, "a sent note in the lab");
      const id = target.id;
      const at = new Date().toISOString();
      await writeCommentFile(
        paths,
        {
          ...file,
          /* The lab's other questions are answered, so this one alone waits and the row's color is its doing. */
          comments: file.comments.map((one) =>
            one.id === id
              ? { ...one, question: { text: "Should the title stay on one line?", at, kind: "waits", blocks: "How the title wraps" }, askedFor: one.handedOffAt ?? "before hand-offs were recorded" }
              : asking(one)
                ? { ...one, question: { ...one.question, reply: { option: one.question.options?.length ? 1 : null, text: one.question.options?.length ? null : "Yes, that works", at } } }
                : one,
          ),
        },
        "a waiting question",
      );

      const context = await browser.newContext({ viewport: VIEW, deviceScaleFactor: SHOTS ? 2 : 1 });
      const page = await context.newPage();
      const errors = [];
      page.on("pageerror", (error) => errors.push(String(error?.message ?? error)));
      try {
        /* Waiting: the same fresh load in each theme, the question's box open. */
        for (const theme of ["dark", "light"]) {
          await load(page, base, theme);
          assert.equal(await page.evaluate(() => document.documentElement.getAttribute("data-canvas-theme")), theme === "light" ? "light" : null);
          await open(page, id);
          await page.waitForSelector(`[data-canvas-question="${id}"]`, { timeout: 15_000 });
          await settle(page);
          const before = await until("the row at rest", async () => {
            const now = await read(page, id);
            return now.bar && now.tinted === null ? now : false;
          });
          assert.equal(before.tone, "green", "a question's pin keeps the review green");
          assert.equal(before.disc, GREEN);
          assert.match(before.outline, /rgb\(43, 117, 85\)/, "its outline keeps the review green");
          assert.equal(before.bar, KIND_COLOR[before.kind], `the row keeps its kind's color while the question waits (${before.kind})`);
          await shot(page, `${theme}-1-waiting-question`, [`[data-canvas-pin="${id}"]`, `[data-canvas-outline-clip]:has(+ [data-canvas-pin="${id}"]) [data-canvas-outline-tone]`, `[data-canvas-question="${id}"]`], 40);
          await shot(page, `${theme}-2-row-while-waiting`, ["[data-canvas-review-row]"], 16);
        }

        /* Answered in its box. */
        await page.locator(`[data-canvas-reply-field="${id}"]`).fill("Yes, keep it on one line");
        await page.evaluate(() => document.querySelector("[data-canvas-reply-send]").click());
        await settle(page);

        /* After: the same fresh load in each theme, the same comment opened. */
        for (const theme of ["dark", "light"]) {
          await load(page, base, theme);
          await open(page, id);
          await settle(page);
          const after = await until("the row at rest", async () => {
            const now = await read(page, id);
            return now.bar && now.tinted === null ? now : false;
          });
          assert.equal(after.bar, after.approved ? "rgb(92, 95, 95)" : KIND_COLOR[after.kind], `the row in its kind's color after the answer (${after.kind})`);
          await shot(page, `${theme}-3-row-after-answer`, ["[data-canvas-review-row]"], 16);
        }
        assert.deepEqual(errors, []);
      } finally {
        await context.close();
      }
    });
  });
});
