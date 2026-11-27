/**
 * A comment shows only where it was written, in a real browser on the navigation lab (nav-lab.mjs), every rule of nav-harness.mjs
 * checked after each step (rule 19: one place per comment):
 *   1. a new comment records its tab and group (`writtenOn`);
 *   2. written on Grouped Screens it leaves no trace on User Flows, and written on User Flows none on Grouped Screens;
 *   3. the review row keeps one total and steps across both, landing each comment on its own tab;
 *   4. Send to Agent counts both;
 *   5. a screen that sits in two flows carries a comment on the one flow it was written in only; an older comment (no `writtenOn`)
 *      is drawn on exactly one tab.
 *
 * Browser test: runs with DESIGN_REF_PORT set (tool/tests/browser-port.mjs):
 *   DESIGN_REF_PORT=<a free slot's port> node --test tool/tests/comment-tab.test.mjs
 */
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";

import { browserSkip } from "./browser-port.mjs";
import { pathToFileURL } from "node:url";
import { withNavLab, withPerson } from "./nav-harness.mjs";

const SKILL = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..", "..");
const { commentPaths, readCommentFile, writeCommentFile } = await import(pathToFileURL(path.join(SKILL, "core", "comment-file.mjs")).href);
const { passRound } = await import(pathToFileURL(path.join(SKILL, "tool", "passed-state.mjs")).href);
/* A round's work reaches the reviewer's page once the round passes, as the round tools record it (passed-state.mjs). */
const pass = async (labOut) => assert.deepEqual(await passRound({ canvasDir: path.join(labOut, "design-canvas"), slugs: ["sample"], covers: false }), [], "the round is recorded as passed");

const GROUPED = "Grouped Screens";
const FLOWS = "User Flows";
const pinsOf = (page, id) =>
  page.evaluate((id) => [...document.querySelectorAll(`[data-canvas-pin="${id}"]`)].filter((one) => one.getAttribute("aria-hidden") !== "true").map((one) => one.closest("[data-canvas-frame-group]")?.getAttribute("data-canvas-frame-group") ?? null), id);
const sendCount = (page) => page.evaluate(() => Number(document.querySelector("[data-canvas-handoff]")?.textContent?.match(/\d+/)?.[0] ?? NaN));

async function drawAndSave(p, words) {
  if (!p.last.commenting) await p.act({ type: "commentMode" });
  const spots = [[0.3, 0.3], [0.55, 0.45], [0.2, 0.6], [0.65, 0.2], [0.4, 0.7], [0.7, 0.6]];
  for (let zoom = 0; zoom < 4; zoom += 1) {
    for (const [x, y] of spots)
      if (await p.act({ type: "draw", fx: x, fy: y })) {
        const before = new Set(p.file().map((one) => one.id));
        await p.act({ type: "saveDraft", words });
        await p.act({ type: "commentMode" });
        return p.file().find((one) => !before.has(one.id));
      }
    await p.page.locator('[data-canvas-zoombar] button[aria-label="Zoom in"]').first().click();
    await p.settle();
    p.last = await p.snap();
  }
  throw new Error(`no area to draw on for "${words}"`);
}

test("a comment shows only on the tab and frame it was written on, and the review row lands each there", { skip: browserSkip, timeout: 15 * 60_000 }, async () => {
  await withNavLab(async ({ browser, fresh }) => {
    const seen = {};
    const person = await withPerson({ browser, fresh }, async (p) => {
      /* An older comment from the lab (no writtenOn): drawn on one tab only. */
      const older = p.file().find((one) => !one.writtenOn && one.screenId === "sign-in-error");
      await p.act({ type: "tab", name: GROUPED });
      seen.olderOnGrouped = older ? (await pinsOf(p.page, older.id)).length : null;
      await p.act({ type: "tab", name: FLOWS });
      seen.olderOnFlows = older ? (await pinsOf(p.page, older.id)).length : null;

      await p.act({ type: "tab", name: GROUPED });
      const sendBefore = await sendCount(p.page);
      const onGrouped = await drawAndSave(p, "Written on Grouped Screens");
      seen.groupedRecord = onGrouped.writtenOn;
      seen.groupedHere = await pinsOf(p.page, onGrouped.id);
      await p.act({ type: "tab", name: FLOWS });
      seen.groupedOnFlows = await pinsOf(p.page, onGrouped.id);
      const onFlows = await drawAndSave(p, "Written on User Flows");
      seen.flowsRecord = onFlows.writtenOn;
      seen.flowsHere = await pinsOf(p.page, onFlows.id);
      await p.act({ type: "tab", name: GROUPED });
      seen.flowsOnGrouped = await pinsOf(p.page, onFlows.id);
      seen.sendAfter = (await sendCount(p.page)) - sendBefore;
      seen.ids = [onGrouped.id, onFlows.id];
      /* Both answered by the agent, as a worked round leaves them: the review row walks them with the rest. */
      /* Through the comment file's own writer: a write it did not sign is read as a file changed outside the canvas. */
      const paths = commentPaths(path.join(p.labOut, "design-canvas"), "sample");
      const data = await readCommentFile(paths);
      const at = new Date().toISOString();
      for (const one of data.comments) if (seen.ids.includes(one.id)) Object.assign(one, { handedOffAt: at, consumedAt: at, answer: { text: `Done for ${one.id}`, at } });
      await writeCommentFile(paths, data);
      await pass(p.labOut);
      await p.act({ type: "refresh" });
      seen.total = Number(p.last.row?.words?.match(/of (\d+)/)?.[1] ?? NaN);
      seen.landed = {};
      await p.act({ type: "label" });
      for (let i = 0; i < 60 && Object.keys(seen.landed).length < 2; i += 1) {
        if (seen.ids.includes(p.last.open)) seen.landed[p.last.open] = { tab: p.last.tab?.replace(/\(.*$/, "").trim(), groups: await pinsOf(p.page, p.last.open) };
        await p.act({ type: "next" });
      }
    });
    assert.deepEqual(seen.landed[seen.ids[0]]?.tab, GROUPED, "the review row opens the Grouped Screens comment on Grouped Screens");
    assert.deepEqual(seen.landed[seen.ids[1]]?.tab, FLOWS, "and the User Flows comment on User Flows");
    assert.equal(seen.landed[seen.ids[0]]?.groups.length, 1);
    assert.equal(seen.landed[seen.ids[1]]?.groups.length, 1);
    assert.equal(seen.olderOnGrouped + seen.olderOnFlows, 1, "an older comment is drawn on exactly one of the two tabs");
    assert.deepEqual(seen.groupedRecord?.view, "kinds", "a comment records the tab it was written on");
    assert.equal(seen.groupedHere.length, 1, "it is drawn where it was written");
    assert.deepEqual(seen.groupedOnFlows, [], "written on Grouped Screens, nothing of it on User Flows");
    assert.deepEqual(seen.flowsRecord?.view, "flows");
    assert.equal(seen.flowsHere.length, 1);
    assert.deepEqual(seen.flowsOnGrouped, [], "written on User Flows, nothing of it on Grouped Screens");
    assert.equal(seen.sendAfter, 2, "Send to Agent counts both");
    assert.equal(person.violations.length, 0, `rules broken:\n${person.violations.map((one) => `  step ${one.step} (${one.action.type}): rule ${one.rule}, ${one.words}`).join("\n")}`);
  });
});

test("a screen in two flows carries the comment on the flow it was written in only", { skip: browserSkip, timeout: 15 * 60_000 }, async () => {
  await withNavLab(async ({ browser, fresh }) => {
    const seen = {};
    const person = await withPerson({ browser, fresh }, async (p) => {
      /* A second flow holding the items flow's detail screen again: the same screen drawn twice on User Flows. */
      const flowsFile = path.join(p.labOut, "design-canvas", "project", "flows.ts");
      const flows = readFileSync(flowsFile, "utf8");
      const anchor = `      id: "items",`;
      assert.ok(flows.includes(anchor), "the lab declares the items flow");
      /* The items flow's detail and edit screens, copied whole, as a flow of their own after it: the declaration is polled, so the
         page has the new list once a second has passed and it reloads. */
      const piece = (id) => {
        const from = flows.indexOf(`          id: "${id}",`);
        return flows.slice(flows.lastIndexOf("        {", from), flows.indexOf("        },", from) + "        },".length);
      };
      const second = `    {\n      id: "items-again",\n      title: "Items again",\n      note: "The same item, opened from elsewhere",\n      screens: [\n${piece("item-detail")}\n${piece("item-edit")}\n      ],\n      edges: [{ from: "item-detail", to: "item-edit", label: "Presses Edit" }],\n    },\n`;
      const end = flows.indexOf("  ],\n  explorations: [");
      assert.ok(end > 0, "the sample's flows end before its explorations");
      writeFileSync(flowsFile, `${flows.slice(0, end)}${second}${flows.slice(end)}`);
      await pass(p.labOut);
      await p.page.waitForTimeout(2500);
      await p.act({ type: "refresh" });
      await p.act({ type: "tab", name: FLOWS });
      seen.instances = await p.page.evaluate(() => [...document.querySelectorAll('[data-canvas-frame-group] [data-canvas-screen="item-detail"]')].map((one) => one.closest("[data-canvas-frame-group]").getAttribute("data-canvas-frame-group")));
      /* Land on the second flow's copy and write there. */
      await p.page.evaluate(() => window.__devCanvas?.goTo?.("item-detail"));
      await p.settle();
      p.last = await p.snap();
      if (!p.last.commenting) await p.act({ type: "commentMode" });
      const frame = p.page.locator('[data-canvas-frame-group="items-again"] [data-canvas-screen="item-detail"]').first();
      /* The jump lands on the first copy; the second flow's copy is brought into the window by a pan, then drawn on where seen. */
      const far = await frame.boundingBox();
      /* A wheel moves the view toward its delta, so the delta is how far the frame's middle is from the window's. */
      await p.act({ type: "pan", dx: Math.round(far.x + far.width / 2 - 720), dy: Math.round(far.y + far.height / 2 - 450) });
      await p.settle();
      const seenBox = await frame.boundingBox();
      const left = Math.max(seenBox.x, 40);
      const top = Math.max(seenBox.y, 120);
      const right = Math.min(seenBox.x + seenBox.width, 1400);
      const bottom = Math.min(seenBox.y + seenBox.height, 760);
      assert.ok(right - left > 120 && bottom - top > 80, "the second flow's copy is in the window");
      const box = { x: left, y: top, width: right - left, height: bottom - top };
      const before = new Set(p.file().map((one) => one.id));
      await p.page.mouse.move(box.x + box.width * 0.3, box.y + box.height * 0.3);
      await p.page.mouse.down();
      await p.page.mouse.move(box.x + box.width * 0.6, box.y + box.height * 0.4, { steps: 8 });
      await p.page.mouse.up();
      await p.settle();
      p.last = await p.snap();
      await p.act({ type: "saveDraft", words: "Only on the second flow" });
      const made = p.file().find((one) => !before.has(one.id));
      seen.record = made?.writtenOn;
      seen.drawnOn = made ? await pinsOf(p.page, made.id) : null;
    });
    assert.deepEqual([...new Set(seen.instances)].sort(), ["items", "items-again"], "the screen is drawn in both flows");
    assert.deepEqual(seen.record, { view: "flows", group: "items-again" }, "the record names the flow it was written in");
    assert.deepEqual(seen.drawnOn, ["items-again"], "drawn on that flow's copy only");
    assert.equal(person.violations.length, 0, `rules broken:\n${person.violations.map((one) => `  step ${one.step} (${one.action.type}): rule ${one.rule}, ${one.words}`).join("\n")}`);
  });
});
