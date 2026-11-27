/**
 * A new comment's empty box gives way to an area drawn again, in a real browser on the navigation lab (nav-lab.mjs), every rule of
 * nav-harness.mjs checked after each step, and never more than one box and one draft outline: draw, draw again elsewhere (one
 * outline and one box, at the new place, the field focused), type a character, draw again (refused, as for any words), clear the
 * field back to empty, draw again (replaced).
 *
 * Browser test: runs with DESIGN_REF_PORT set (tool/tests/browser-port.mjs):
 *   DESIGN_REF_PORT=<a free slot's port> node --test tool/tests/note-redraw.test.mjs
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { browserSkip } from "./browser-port.mjs";
import { withNavLab, withPerson } from "./nav-harness.mjs";

/** The new comment's box and outline: how many, where the box stands, and whether its field has the focus. */
const draftState = (page) =>
  page.evaluate(() => {
    const boxes = [...document.querySelectorAll("[data-canvas-draft-box]")];
    /* A draft outline is one with no pin beside it. */
    const outlines = [...document.querySelectorAll("[data-canvas-outline-tone]")].filter((one) => !one.closest("[data-canvas-outline-clip]")?.nextElementSibling?.hasAttribute("data-canvas-pin"));
    const r = boxes[0]?.getBoundingClientRect();
    return {
      boxes: boxes.length,
      outlines: outlines.length,
      at: r ? { x: Math.round(r.left), y: Math.round(r.top) } : null,
      focused: Boolean(document.activeElement?.closest("[data-canvas-draft-box]")),
      words: boxes[0]?.querySelector("textarea")?.value ?? null,
    };
  });

test("an empty new comment is replaced by an area drawn again; one with words is not", { skip: browserSkip, timeout: 10 * 60_000 }, async () => {
  await withNavLab(async ({ browser, fresh }) => {
    const seen = [];
    const person = await withPerson({ browser, fresh }, async (p) => {
      const step = async (what) => {
        const state = await draftState(p.page);
        seen.push({ what, ...state });
        assert.ok(state.boxes <= 1 && state.outlines <= 1, `${what}: at most one box and one draft outline (${state.boxes}, ${state.outlines})`);
        return state;
      };
      const draw = async (fx, fy) => {
        for (const [x, y] of [[fx, fy], [fx + 0.1, fy], [fx, fy + 0.1]]) if (await p.act({ type: "draw", fx: x, fy: y })) return true;
        return false;
      };
      await p.act({ type: "commentMode" });
      assert.ok(await draw(0.2, 0.2), "a first area is drawn");
      const first = await step("drawn");
      assert.equal(first.boxes, 1);
      assert.ok(await draw(0.6, 0.55), "a second area is drawn");
      const second = await step("drawn again, empty");
      assert.equal(second.boxes, 1, "one box");
      assert.notDeepEqual(second.at, first.at, "the box moved to the new area");
      assert.equal(second.focused, true, "its field has the focus");
      assert.equal(p.last.commenting, true, "comment mode stays on");
      const field = p.page.locator("[data-canvas-draft-box] textarea").first();
      await field.fill("a");
      p.last = await p.snap();
      await draw(0.25, 0.3);
      const refused = await step("drawn with a character");
      assert.deepEqual(refused.at, second.at, "a box with words stays where it was");
      assert.equal(refused.words, "a", "and keeps them");
      await field.fill("  ");
      p.last = await p.snap();
      await draw(0.3, 0.25);
      const replaced = await step("drawn after clearing");
      assert.equal(replaced.boxes, 1);
      assert.notDeepEqual(replaced.at, second.at, "a cleared box gives way again");
    });
    assert.equal(person.violations.length, 0, `rules broken:\n${person.violations.map((one) => `  step ${one.step} (${one.action.type}): rule ${one.rule}, ${one.words}`).join("\n")}`);
  });
});
