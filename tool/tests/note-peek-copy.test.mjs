/**
 * Copying from another comment while one is written, in a real browser on the navigation lab (nav-lab.mjs), every rule of
 * nav-harness.mjs checked after each step: half a new comment written, another comment's pin pressed (it opens read-only beside
 * the draft, the view and the bar stay), Copy (it says Copied and the clipboard holds that comment's words), the X, a click back
 * into the draft's field and a paste (the words join what was written), and Save (the new comment holds both).
 *
 * Browser test: runs with DESIGN_REF_PORT set (tool/tests/browser-port.mjs):
 *   DESIGN_REF_PORT=<a free slot's port> node --test tool/tests/note-peek-copy.test.mjs
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { browserSkip } from "./browser-port.mjs";
import { pressablePins, withNavLab, withPerson } from "./nav-harness.mjs";

const HALF = "Same as the other one: ";

test("half a comment, another opened read-only, Copy, close, paste into the draft, Save", { skip: browserSkip, timeout: 10 * 60_000 }, async () => {
  await withNavLab(async ({ browser, fresh }) => {
    const seen = {};
    const person = await withPerson({ browser, fresh }, async (p) => {
      await p.act({ type: "commentMode" });
      for (const fx of [0.3, 0.5, 0.2, 0.6, 0.4]) if (await p.act({ type: "draw", fx, fy: 0.35 })) break;
      assert.equal(p.last.drafts, 1, "a new comment's box is open");
      const field = p.page.locator("[data-canvas-draft-box] textarea").first();
      await field.fill(HALF);
      p.last = await p.snap();
      const before = { camera: p.last.camera, row: p.last.row?.words };
      const other = pressablePins(p)[0];
      assert.ok(other, "another comment's pin is in view");
      await p.act({ type: "pin", id: other.id });
      assert.equal(p.last.peek, other.id, "it opens read-only");
      assert.deepEqual({ camera: p.last.camera, row: p.last.row?.words }, before, "the view and the bar stay");
      await p.act({ type: "copy" });
      assert.equal(p.last.peekCopy, "Copied");
      const words = p.file().find((one) => one.id === other.id).note;
      seen.copied = await p.page.evaluate(() => navigator.clipboard.readText());
      assert.equal(seen.copied, words, "the clipboard holds its words");
      await p.act({ type: "peekClose" });
      assert.equal(p.last.peek, null, "the X closes the read-only box");
      assert.equal(p.last.draftWords, HALF, "the draft kept its words");
      await field.click();
      await p.page.keyboard.press("End");
      await p.page.keyboard.press("ControlOrMeta+V");
      seen.field = await field.inputValue();
      assert.equal(seen.field, HALF + words, "the paste joins the words written");
      await p.page.locator("[data-canvas-draft-box]").getByRole("button", { name: "Save", exact: true }).click();
      await p.settle();
      seen.saved = p.file().slice(-1)[0]?.note;
      assert.equal(seen.saved, HALF + words, "the new comment holds both");
    });
    assert.equal(person.violations.length, 0, `rules broken:\n${person.violations.map((one) => `  step ${one.step} (${one.action.type}): rule ${one.rule}, ${one.words}`).join("\n")}`);
  });
});
