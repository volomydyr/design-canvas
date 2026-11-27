/**
 * Escape closes only what is on top: with a comment being written, Escape in Send to Agent's menu or in the canvas switcher's
 * list closes that menu and nothing else; comment mode stays on and the comment keeps its words. In a real browser on the
 * navigation lab (nav-lab.mjs), every rule of nav-harness.mjs checked after each step.
 *
 * Browser test: runs with DESIGN_REF_PORT set (tool/tests/browser-port.mjs):
 *   DESIGN_REF_PORT=<a free slot's port> node --test tool/tests/note-escape-topmost.test.mjs
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { browserSkip } from "./browser-port.mjs";
import { withNavLab, withPerson } from "./nav-harness.mjs";

const WORDS = "The label should be shorter";

const state = (page) =>
  page.evaluate(() => ({
    words: document.querySelector("[data-canvas-draft-box] textarea")?.value ?? null,
    commenting: document.querySelector("button[data-canvas-comment]")?.getAttribute("aria-pressed") === "true",
    menus: document.querySelectorAll("[aria-expanded='true']").length,
  }));

test("Escape closes the menu on top and leaves the comment being written", { skip: browserSkip, timeout: 10 * 60_000 }, async () => {
  await withNavLab(async ({ browser, fresh }) => {
    const seen = {};
    const person = await withPerson({ browser, fresh }, async (p) => {
      const spots = [[0.3, 0.3], [0.55, 0.45], [0.2, 0.6], [0.65, 0.2], [0.4, 0.7]];
      const draw = async () => {
        for (const [x, y] of spots)
          if (await p.act({ type: "draw", fx: x, fy: y })) {
            spots.splice(spots.findIndex((one) => one[0] === x && one[1] === y), 1);
            return true;
          }
        return false;
      };
      await p.act({ type: "commentMode" });
      /* One comment saved first, so Send to Agent shows. */
      assert.ok(await draw(), "a first comment is drawn");
      await p.act({ type: "saveDraft", words: "Make the title larger" });
      assert.ok(await draw(), "a comment being written");
      await p.page.locator("[data-canvas-draft-box] textarea").first().fill(WORDS);
      p.last = await p.snap();

      await p.page.locator("[data-canvas-handoff-more]").click();
      await p.page.waitForTimeout(300);
      seen.sendOpen = await state(p.page);
      await p.page.keyboard.press("Escape");
      await p.page.waitForTimeout(400);
      seen.afterSend = await state(p.page);

      await p.page.locator("[data-canvas-switcher] button[aria-expanded]").first().click();
      await p.page.waitForTimeout(300);
      seen.switcherOpen = await state(p.page);
      await p.page.keyboard.press("Escape");
      await p.page.waitForTimeout(400);
      seen.afterSwitcher = await state(p.page);
      p.last = await p.snap();
    });
    assert.equal(seen.sendOpen.menus, 1, "Send to Agent's menu is open");
    assert.deepEqual(seen.afterSend, { words: WORDS, commenting: true, menus: 0 }, "Escape closed Send's menu only");
    assert.equal(seen.switcherOpen.menus, 1, "the switcher's list is open");
    assert.deepEqual(seen.afterSwitcher, { words: WORDS, commenting: true, menus: 0 }, "Escape closed the switcher's list only");
    assert.equal(person.violations.length, 0, `rules broken:\n${person.violations.map((one) => `  step ${one.step} (${one.action.type}): rule ${one.rule}, ${one.words}`).join("\n")}`);
  });
});

test("Escape closes a box with words and keeps them: a new comment and an answer come back as they were", { skip: browserSkip, timeout: 10 * 60_000 }, async () => {
  await withNavLab(async ({ browser, fresh }) => {
    const seen = {};
    const person = await withPerson({ browser, fresh }, async (p) => {
      /* An answer typed with the focus outside its box: Escape closes the box, and opening it again shows the answer. */
      await p.act({ type: "label" });
      const asked = p.last.open;
      const field = p.page.locator("[data-canvas-reply-field]").first();
      seen.hasField = (await field.count()) > 0;
      if (seen.hasField) {
        await field.fill("The first one, a little smaller");
        await p.page.evaluate(() => document.activeElement?.blur());
        await p.page.keyboard.press("Escape");
        await p.settle();
        p.last = await p.snap();
        seen.answerClosed = p.last.open === null;
        await p.act({ type: "pin", id: asked });
        seen.answerBack = await p.page.locator("[data-canvas-reply-field]").first().inputValue().catch(() => null);
        await p.act({ type: "closeX" });
      }
      /* A new comment with the focus in its words: Escape closes it, comment mode stays, Send's menu counts it, its line reopens it. */
      await p.act({ type: "commentMode" });
      const spots = [[0.3, 0.3], [0.55, 0.45], [0.2, 0.6], [0.65, 0.2], [0.4, 0.7]];
      /* The answer left the camera close on its frame, larger than the window: a drawing needs a whole frame in view, so the view
         steps out until one is. */
      let drawn = false;
      for (let out = 0; out < 5 && !drawn; out += 1) {
        for (const [x, y] of spots) if ((drawn = await p.act({ type: "draw", fx: x, fy: y }))) break;
        if (!drawn) await p.act({ type: "zoomOut" });
      }
      assert.ok(drawn, "a new comment is drawn");
      await p.page.locator("[data-canvas-draft-box] textarea").first().fill(WORDS);
      await p.page.locator("[data-canvas-draft-box] textarea").first().focus();
      await p.page.keyboard.press("Escape");
      await p.settle();
      p.last = await p.snap();
      seen.afterEscape = await state(p.page);
      await p.page.locator("[data-canvas-handoff-more]").click();
      await p.page.waitForTimeout(300);
      seen.line = await p.page.locator("[data-canvas-handoff-unsaved]").textContent().catch(() => null);
      await p.page.locator("[data-canvas-handoff-unsaved]").click();
      await p.settle();
      await p.page.waitForTimeout(600);
      p.last = await p.snap();
      seen.reopened = await state(p.page);
    });
    if (seen.hasField) {
      assert.equal(seen.answerClosed, true, "Escape closed the answer's box");
      assert.equal(seen.answerBack, "The first one, a little smaller", "opening it again brings the answer back");
    }
    assert.deepEqual(seen.afterEscape, { words: null, commenting: true, menus: 0 }, "Escape closed the new comment's box, comment mode stays");
    assert.equal(seen.line, "1 unsaved comment is not included", "Send's menu counts it");
    assert.equal(seen.reopened.words, WORDS, "its line opens it again with its words");
    assert.equal(person.violations.length, 0, `rules broken:\n${person.violations.map((one) => `  step ${one.step} (${one.action.type}): rule ${one.rule}, ${one.words}`).join("\n")}`);
  });
});
