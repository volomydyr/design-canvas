/**
 * A switch away from a comment being written marks the tab it leaves from the moment the switch begins: switching back to a tab
 * holding a waiting draft, every frame of the switch shows the mark on one of the two tabs, never on neither. In a real browser on
 * the navigation lab (nav-lab.mjs), the tabs read on every animation frame of the switch.
 *
 * Browser test: runs with DESIGN_REF_PORT set (tool/tests/browser-port.mjs):
 *   DESIGN_REF_PORT=<a free slot's port> node --test tool/tests/note-draft-mark-switch.test.mjs
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { browserSkip } from "./browser-port.mjs";
import { withNavLab, withPerson } from "./nav-harness.mjs";

test("the tab a switch leaves carries the mark from the switch's first frame", { skip: browserSkip, timeout: 10 * 60_000 }, async () => {
  await withNavLab(async ({ browser, fresh }) => {
    let frames = [];
    const person = await withPerson({ browser, fresh }, async (p) => {
      const spots = [[0.3, 0.3], [0.55, 0.45], [0.2, 0.6], [0.65, 0.2], [0.4, 0.7]];
      const draw = async () => {
        for (let zoom = 0; zoom < 4; zoom += 1) {
          for (const [x, y] of spots)
            if (await p.act({ type: "draw", fx: x, fy: y })) {
              spots.splice(spots.findIndex((one) => one[0] === x && one[1] === y), 1);
              return true;
            }
          await p.page.locator('[data-canvas-zoombar] button[aria-label="Zoom in"]').first().click();
          await p.settle();
          p.last = await p.snap();
        }
        return false;
      };
      await p.act({ type: "commentMode" });
      assert.ok(await draw(), "a draft on Grouped Screens");
      await p.page.locator("[data-canvas-draft-box] textarea").first().fill("The price should sit under the name");
      p.last = await p.snap();
      await p.act({ type: "tab", name: "User Flows" });
      if (!p.last.commenting) await p.act({ type: "commentMode" });
      assert.ok(await draw(), "a draft on User Flows");
      await p.page.locator("[data-canvas-draft-box] textarea").first().fill("This step needs a back button");
      p.last = await p.snap();
      /* Every frame from the press until the switch is over: which of the two tabs carry the mark. */
      await p.page.evaluate(() => {
        const tab = (name) => [...document.querySelectorAll("[data-canvas-toolbar] button[aria-pressed]")].find((one) => one.textContent?.trim().startsWith(name));
        const seen = [];
        window.__marks = seen;
        const until = performance.now() + 2500;
        const look = () => {
          seen.push({
            grouped: Boolean(tab("Grouped Screens")?.querySelector("[data-canvas-draft-dot]")),
            flows: Boolean(tab("User Flows")?.querySelector("[data-canvas-draft-dot]")),
          });
          if (performance.now() < until) requestAnimationFrame(look);
        };
        requestAnimationFrame(look);
      });
      await p.act({ type: "tab", name: "Grouped Screens" });
      await p.page.waitForTimeout(2700);
      frames = await p.page.evaluate(() => window.__marks);
    });
    assert.ok(frames.length > 20, `the switch was read on ${frames.length} frames`);
    const bare = frames.map((one, at) => ({ ...one, at })).filter((one) => !one.grouped && !one.flows);
    assert.deepEqual(bare, [], "no frame shows neither tab marked");
    assert.deepEqual(frames.at(-1), { grouped: false, flows: true }, "at the end, the tab left carries the mark");
    assert.equal(person.violations.length, 0, `rules broken:\n${person.violations.map((one) => `  step ${one.step} (${one.action.type}): rule ${one.rule}, ${one.words}`).join("\n")}`);
  });
});
