/**
 * Comments being written wait where they were left, in a real browser on the navigation lab (nav-lab.mjs), every rule of
 * nav-harness.mjs checked after each step: a draft on Grouped Screens, another on User Flows, a third on the phone; each tab and
 * device holding one shows the dot and its hint counts; nothing is refused for a draft waiting elsewhere; Send to Agent's menu says
 * how many are not included, and its line goes to each in turn; each reopens as it was on return; a refresh brings every one back;
 * Cancel on a reopened one removes it and its dot; and an empty new box simply closes on a switch.
 *
 * Browser test: runs with DESIGN_REF_PORT set (tool/tests/browser-port.mjs):
 *   DESIGN_REF_PORT=<a free slot's port> node --test tool/tests/note-draft-keep.test.mjs
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { browserSkip } from "./browser-port.mjs";
import { withNavLab, withPerson } from "./nav-harness.mjs";

const GROUPED = "The price should sit under the name";
const FLOWS = "This step needs a back button";
const PHONE = "The list is cut on the right";

const state = (page) =>
  page.evaluate(() => {
    const box = document.querySelector("[data-canvas-draft-box]");
    const tab = (name) => [...document.querySelectorAll("[data-canvas-toolbar] button[aria-pressed]")].find((one) => one.textContent?.trim().startsWith(name));
    const device = (name) => document.querySelector(`[data-canvas-device="${name}"]`);
    return {
      words: box?.querySelector("textarea")?.value ?? null,
      dots: {
        grouped: Boolean(tab("Grouped Screens")?.querySelector("[data-canvas-draft-dot]")),
        flows: Boolean(tab("User Flows")?.querySelector("[data-canvas-draft-dot]")),
        desktop: Boolean(device("desktop")?.querySelector("[data-canvas-draft-dot]")),
        phone: Boolean(device("phone")?.querySelector("[data-canvas-draft-dot]")),
      },
      desktopHint: device("desktop")?.getAttribute("title") ?? null,
      sendLine: document.querySelector("[data-canvas-handoff-unsaved]")?.textContent ?? null,
    };
  });

test("drafts wait where they were left, several at once, and come back as they were", { skip: browserSkip, timeout: 15 * 60_000 }, async () => {
  await withNavLab(async ({ browser, fresh }) => {
    const seen = {};
    const person = await withPerson({ browser, fresh }, async (p) => {
      /* Each area somewhere new: a drag that starts on an earlier comment's pin presses the pin instead. */
      const spots = [[0.3, 0.3], [0.55, 0.45], [0.2, 0.6], [0.65, 0.2], [0.4, 0.7], [0.25, 0.25], [0.7, 0.6], [0.35, 0.5]];
      const draw = async () => {
        for (let zoom = 0; zoom < 4; zoom += 1) {
          for (const [x, y] of spots) {
            if (await p.act({ type: "draw", fx: x, fy: y })) {
              spots.splice(spots.findIndex((one) => one[0] === x && one[1] === y), 1);
              return p.last.drafts === 1;
            }
          }
          /* Frames too small to draw on at the fitted zoom (a phone's): closer. */
          await p.page.locator('[data-canvas-zoombar] button[aria-label="Zoom in"]').first().click();
          await p.settle();
          p.last = await p.snap();
        }
        return false;
      };
      const write = async (words) => {
        await p.page.locator("[data-canvas-draft-box] textarea").first().fill(words);
        p.last = await p.snap();
      };
      await p.act({ type: "commentMode" });
      /* One comment saved first, so Send to Agent has something to send and shows. */
      assert.ok(await draw(), "a first comment is drawn");
      await p.act({ type: "saveDraft", words: "Make the title larger" });
      assert.ok(await draw(), "a draft on Grouped Screens");
      await write(GROUPED);
      await p.act({ type: "tab", name: "User Flows" });
      seen.flows = await state(p.page);
      assert.equal(seen.flows.words, null, "the Grouped Screens draft waits out of view");
      assert.equal(seen.flows.dots.grouped, true, "Grouped Screens shows the dot");
      if (!p.last.commenting) await p.act({ type: "commentMode" });
      assert.ok(await draw(), "a new comment on User Flows is not refused");
      await write(FLOWS);
      await p.act({ type: "device", name: "phone" });
      if (!p.last.commenting) await p.act({ type: "commentMode" });
      assert.ok(await draw(), "a new comment on the phone is not refused");
      await write(PHONE);
      await p.act({ type: "device", name: "desktop" });
      seen.desktop = await state(p.page);
      assert.equal(seen.desktop.words, FLOWS, "back on User Flows, its draft reopens");
      assert.deepEqual(seen.desktop.dots, { grouped: true, flows: false, desktop: false, phone: true }, "the dots are on what holds a waiting draft");
      await p.act({ type: "device", name: "phone" });
      seen.phone = await state(p.page);
      assert.equal(seen.phone.words, PHONE);
      assert.match(seen.phone.desktopHint ?? "", /2 unsaved comments/, "the desktop's hint counts its two");
      /* Send to Agent's menu: how many, and its line going to each in turn. */
      await p.page.locator("[data-canvas-handoff-more]").click();
      await p.page.waitForTimeout(300);
      seen.menu = await state(p.page);
      assert.equal(seen.menu.sendLine, "3 unsaved comments are not included");
      const visited = [];
      for (let i = 0; i < 2; i += 1) {
        if ((await p.page.locator("[data-canvas-handoff-unsaved]").count()) === 0) await p.page.locator("[data-canvas-handoff-more]").click();
        await p.page.waitForTimeout(200);
        await p.page.locator("[data-canvas-handoff-unsaved]").click();
        await p.settle();
        await p.page.waitForTimeout(1200);
        p.last = await p.snap();
        visited.push((await state(p.page)).words);
      }
      seen.visited = visited;
      assert.deepEqual(visited, [GROUPED, FLOWS], "the line goes to each waiting draft in turn, in the order they were written");
      /* A refresh brings every one back. */
      await p.act({ type: "refresh" });
      await p.act({ type: "tab", name: "Grouped Screens" });
      await p.act({ type: "device", name: "desktop" });
      seen.refreshedGrouped = (await state(p.page)).words;
      await p.act({ type: "tab", name: "User Flows" });
      seen.refreshedFlows = (await state(p.page)).words;
      assert.deepEqual([seen.refreshedGrouped, seen.refreshedFlows], [GROUPED, FLOWS], "a refresh brings them back");
      /* Cancel on a reopened one removes it and its dot. */
      await p.page.locator("[data-canvas-draft-box]").getByRole("button", { name: "Cancel", exact: true }).click();
      await p.settle();
      p.last = await p.snap();
      await p.act({ type: "tab", name: "Grouped Screens" });
      await p.page.locator("[data-canvas-handoff-more]").click();
      await p.page.waitForTimeout(300);
      seen.afterCancel = await state(p.page);
      /* The phone's draft is on User Flows too, so that tab keeps its dot; the count says the cancelled one is gone. */
      assert.equal(seen.afterCancel.sendLine, "2 unsaved comments are not included", "the cancelled draft is gone");
      /* The menu closed by its own arrow: Escape would also leave comment mode, which closes an open box (as it always has). */
      await p.page.locator("[data-canvas-handoff-more]").click();
      await p.page.waitForTimeout(300);
      seen.menuClosed = await state(p.page);
      assert.deepEqual([seen.afterCancel.words, seen.menuClosed.words], [GROUPED, GROUPED], "Grouped Screens' draft is open, and closing the menu leaves it");
      /* An empty new box closes on a switch. */
      await p.page.locator("[data-canvas-draft-box]").getByRole("button", { name: "Cancel", exact: true }).click();
      await p.settle();
      p.last = await p.snap();
      if (!p.last.commenting) await p.act({ type: "commentMode" });
      assert.ok(await draw(), "an empty box is drawn");
      await p.act({ type: "tab", name: "User Flows" });
      await p.act({ type: "tab", name: "Grouped Screens" });
      seen.empty = await state(p.page);
      assert.deepEqual([seen.empty.words, seen.empty.dots.grouped], [null, false], "an empty box is gone, and nothing is marked");
    });
    assert.equal(person.violations.length, 0, `rules broken:\n${person.violations.map((one) => `  step ${one.step} (${one.action.type}): rule ${one.rule}, ${one.words}`).join("\n")}`);
  });
});
