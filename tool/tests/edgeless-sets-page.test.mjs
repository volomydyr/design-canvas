/**
 * The canvas page on lists of screens with no edges and no `groupedOnly` (tool/tests/fixtures/edgeless-sets): it opens where the
 * same lists marked `groupedOnly` open (Grouped Screens, on the phone, every screen in its kind's section), and its User Flows
 * tab shows the empty state a canvas with no flows shows, with its request button, and no section.
 *
 * Browser test: runs with DESIGN_REF_PORT set (tool/tests/browser-port.mjs):
 *   DESIGN_REF_PORT=<a free slot's port> node --test tool/tests/edgeless-sets-page.test.mjs
 */
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { browserSkip, withPort } from "./browser-port.mjs";

const SKILL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const FIXTURE = path.join(SKILL, "tool", "tests", "fixtures", "edgeless-sets", "design-canvas");
const { sampleProject, startCanvas } = await import(pathToFileURL(path.join(SKILL, "tool", "design-ref", "current.mjs")).href);
const { chromium } = createRequire(path.join(SKILL, "package.json"))("playwright");
const { passRound } = await import(pathToFileURL(path.join(SKILL, "tool", "passed-state.mjs")).href);

/** The fixture with every list marked as the set to compare it is. */
function markLists(project) {
  const file = path.join(project.canvasDir, "project", "flows.ts");
  const source = readFileSync(file, "utf8");
  const marked = source.replaceAll("edges: [] }", "edges: [], groupedOnly: true }");
  assert.notEqual(marked, source);
  writeFileSync(file, marked);
}

/** Where the page opens and what it draws there, then what its User Flows tab shows. */
async function read(browser, base) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  try {
    await page.goto(`${base}/design-canvas/pages`);
    await page.waitForSelector("[data-canvas-toolbar]");
    await page.waitForSelector("[data-canvas-group]");
    const opened = {
      view: await page.evaluate(() => window.__devCanvas.view()),
      device: await page.locator("[data-canvas-device][aria-pressed='true']").getAttribute("data-canvas-device"),
      groups: await page.evaluate(() => window.__devCanvas.groups()),
    };
    await page.evaluate(() => window.__devCanvas.setView("flows"));
    await page.waitForSelector("[data-canvas-empty]");
    const card = page.locator("[data-canvas-empty]");
    const flows = {
      view: await page.evaluate(() => window.__devCanvas.view()),
      empty: await card.getAttribute("data-canvas-empty"),
      words: (await card.locator("p").allTextContents()).map((one) => one.trim()),
      buttons: (await card.locator("button").allTextContents()).map((one) => one.trim()),
      groups: await page.evaluate(() => window.__devCanvas.groups()),
      sections: await page.locator("[data-canvas-group]").count(),
    };
    return { opened, flows };
  } finally {
    await page.close();
  }
}

test("lists without edges open as marked lists do, and User Flows shows its empty state", { skip: browserSkip, timeout: 300_000 }, async () => {
  await withPort(async (port) => {
    const results = {};
    for (const [name, prepare] of [["unmarked", () => undefined], ["marked", markLists]]) {
      const project = sampleProject({ fixture: FIXTURE, extras: true });
      prepare(project);
      /* The fixture has no pictures, so no round of it is adopted: it is recorded as passed, as a round's tool records it, or the
         page leaves the canvas out (passed-state.mjs). */
      assert.deepEqual(await passRound({ canvasDir: project.canvasDir, slugs: ["pages"], covers: false }), []);
      const canvas = await startCanvas({ port, project });
      const browser = await chromium.launch();
      try {
        results[name] = await read(browser, canvas.base);
      } finally {
        await browser.close().catch(() => undefined);
        await canvas.close().catch(() => undefined);
        project.remove();
      }
    }
    const { unmarked, marked } = results;
    assert.deepEqual(unmarked, marked, "the page reads the unmarked lists as the marked ones");
    assert.equal(unmarked.opened.view, "kinds");
    assert.equal(unmarked.opened.device, "phone");
    assert.deepEqual(unmarked.opened.groups.map((group) => group.id), ["kind-Home", "kind-Lists", "kind-Details", "kind-Forms", "kind-Settings"]);
    assert.equal(unmarked.opened.groups.flatMap((group) => group.screens).length, 26, "every screen under Grouped Screens");
    assert.deepEqual(unmarked.flows, {
      view: "flows",
      empty: "flows",
      words: ["No User Flows yet", "Claude draws how these screens lead to each other here"],
      /* The request's button keeps its place beside Copy Prompt, marked unavailable when no agent can take it (canvas-handoff.tsx). */
      buttons: ["Ask Claude", "Copy Prompt"],
      groups: [],
      sections: 0,
    });
  });
});
