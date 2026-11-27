/**
 * A refresh keeps the tab, the device and the zoom when the device has nothing on that tab: on every tab of the navigation lab
 * (nav-lab.mjs), each device that shows its empty message comes back after a reload on that same tab and device, its message
 * showing, at the same zoom. A first open with no kept place still opens on a device that has something.
 *
 * Browser test: runs with DESIGN_REF_PORT set (tool/tests/browser-port.mjs):
 *   DESIGN_REF_PORT=<a free slot's port> node --test tool/tests/refresh-keeps-empty-device.test.mjs
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { browserSkip } from "./browser-port.mjs";
import { withNavLab, withPerson } from "./nav-harness.mjs";

const TABS = { sample: ["Grouped Screens", "User Flows", "Exploration"], "design-system": ["Design System", "Cleanup"] };
const DEVICES = ["desktop", "tablet", "phone"];

const where = (page) =>
  page.evaluate(() => ({
    tab: document.querySelector('[data-canvas-toolbar] button[aria-pressed="true"]:not([data-canvas-device])')?.textContent?.replace(/\(.*$/, "").trim() ?? null,
    device: document.querySelector('[data-canvas-device][aria-pressed="true"]')?.getAttribute("data-canvas-device") ?? null,
    empty: document.querySelector("[data-canvas-empty]")?.getAttribute("data-canvas-empty") ?? null,
    zoom: document.querySelector("[data-canvas-zoombar]")?.textContent?.match(/\d+%/)?.[0] ?? null,
  }));

test("a refresh on a device with nothing on its tab stays on that device", { skip: browserSkip, timeout: 15 * 60_000 }, async () => {
  await withNavLab(async ({ browser, fresh }) => {
    const kept = [];
    for (const slug of Object.keys(TABS)) {
      await withPerson({ browser, fresh, slug }, async (p) => {
        /* A first open with no kept place: a device that has something. */
        await p.page.evaluate(() => window.sessionStorage.clear());
        await p.page.reload();
        await p.ready();
        assert.equal((await where(p.page)).empty, null, `${slug}: a first open is on a device with something`);
        for (const tab of TABS[slug])
          for (const device of DEVICES) {
            await p.clickTab(tab);
            await p.page.locator(`[data-canvas-device="${device}"]`).click();
            await p.settle();
            await p.page.waitForTimeout(900);
            const before = await where(p.page);
            if (!before.empty) continue;
            await p.page.reload();
            await p.ready();
            await p.settle();
            await p.page.waitForTimeout(900);
            const after = await where(p.page);
            kept.push({ slug, tab, device, before, after });
          }
      });
    }
    assert.ok(kept.length >= 2, `empty device views were found: ${kept.length}`);
    const moved = kept.filter((one) => JSON.stringify(one.before) !== JSON.stringify(one.after));
    assert.deepEqual(moved, [], "each empty device view comes back as it was, on its tab and device, at its zoom");
  });
});
