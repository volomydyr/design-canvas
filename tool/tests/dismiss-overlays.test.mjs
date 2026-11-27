/**
 * Tests for the first-visit overlays `design-canvas/dismiss.json` handles (browser-guards.mjs, steps.mjs), on the lab app in
 * dismiss-lab.mjs:
 *
 *   - A sessionStorage seed is read, and planted before the app's first script, so an overlay whose dismissal the app keeps for
 *     the tab's session never comes up.
 *   - A declared click keeps watching after load: an overlay that arrives seconds later (a full-page card, no dialog role) is
 *     closed before the press it covers, and the run's count of dismissals includes it.
 *   - Steps that press the overlay's own button by hand (waitFor "Later", click "Later"), and closeWelcome, still pass without
 *     waiting out a timeout.
 *   - A step whose target is only under aria-hidden says what hides it: the open dialog's title, or its first words.
 *   - A failed run's picture of the page is written where the capture writes one (`failurePicture`).
 *
 *   node --test tool/tests/dismiss-overlays.test.mjs
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";

import { chromium } from "playwright";

import * as guards from "../browser-guards.mjs";
import { runSteps } from "../steps.mjs";
import { LATER_KEY, serveLab } from "./dismiss-lab.mjs";

const GUARDS = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "browser-guards.mjs");
const made = [];
let lab;
let browser;
before(async () => {
  lab = await serveLab();
  browser = await chromium.launch();
});
after(async () => {
  await browser?.close();
  await lab?.close();
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
const scratch = () => {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), "canvas-dismiss-")));
  made.push(dir);
  return dir;
};
const withPage = async (run) => {
  const context = await browser.newContext({ viewport: { width: 900, height: 700 } });
  try {
    return await run(await context.newPage(), context);
  } finally {
    await context.close();
  }
};
/** loadDismissals in a process of its own, since a file it refuses ends the process. */
const loadIn = (dir, slug) =>
  spawnSync(process.execPath, ["--input-type=module", "-e", `import { loadDismissals } from ${JSON.stringify(GUARDS)}; console.log(JSON.stringify(loadDismissals(${JSON.stringify(dir)}, ${JSON.stringify(slug)}, "t")));`], { encoding: "utf8" });

const LATER = { clicks: [{ click: "Later", within: null }] };

test("a sessionStorage seed is read beside the localStorage ones", () => {
  const dir = scratch();
  writeFileSync(path.join(dir, "dismiss.json"), JSON.stringify({ "*": [{ localStorage: { promo: "1" } }], camera: [{ sessionStorage: { [LATER_KEY]: "true" } }, { click: "Later" }] }));
  const run = loadIn(dir, "camera");
  assert.equal(run.status, 0, run.stderr);
  const got = JSON.parse(run.stdout);
  assert.deepEqual(got.clicks, [{ click: "Later", within: null }]);
  const areas = guards.seedAreas(got.seeds);
  assert.deepEqual(areas, { localStorage: { promo: "1" }, sessionStorage: { [LATER_KEY]: "true" } });
  writeFileSync(path.join(dir, "dismiss.json"), JSON.stringify([{ sessionStorage: ["not", "pairs"] }]));
  const wrong = loadIn(dir, "camera");
  assert.equal(wrong.status, 2);
  assert.match(wrong.stderr, /sessionStorage/, "the refusal names the kind it takes");
});

test("a sessionStorage seed is in place before the app's first script, so the late card never comes up", async () => {
  const dir = scratch();
  writeFileSync(path.join(dir, "dismiss.json"), JSON.stringify([{ sessionStorage: { [LATER_KEY]: "true" } }]));
  const run = loadIn(dir, "camera");
  assert.equal(run.status, 0, run.stderr);
  await withPage(async (page, context) => {
    await guards.seedDismissals(context, JSON.parse(run.stdout).seeds);
    await page.goto(`${lab.base}/late?delay=200`);
    assert.equal(await page.evaluate(() => window.__seenAtStart), "true");
    await page.waitForTimeout(600);
    assert.equal(await page.locator("#card").count(), 0, "the card stayed away");
  });
});

test("a declared click closes an overlay that arrives after load, before the press it covers", async () => {
  await withPage(async (page) => {
    await page.goto(`${lab.base}/late?delay=1200`);
    /* The once-per-load try comes before the card exists. */
    assert.deepEqual(await guards.clickDismissals(page, LATER.clicks), []);
    /* Read in the page: a locator's own wait is one of the actions the watch runs before, and would close the card first. */
    await page.waitForFunction(() => Boolean(document.getElementById("card")));
    const started = Date.now();
    await runSteps(page, [{ click: "Shutter" }], { dismissals: LATER });
    assert.ok(await page.locator("#taken").isVisible(), "the shutter was pressed");
    assert.ok(Date.now() - started < 4000, `the press went through without waiting out a timeout (${Date.now() - started} ms)`);
    assert.deepEqual(await guards.clickDismissals(page, LATER.clicks), ["Later"], "the run's count includes the late dismissal");
  });
});

test("steps that press the overlay's own button, and closeWelcome, still pass without a timeout", async () => {
  for (const steps of [
    [{ waitFor: "Later", seconds: 10 }, { click: "Later" }, { click: "Shutter" }],
    [{ waitFor: "Later", seconds: 10 }, { closeWelcome: "Later" }, { click: "Shutter" }],
    [{ waitFor: "Later", seconds: 10 }, { closeWelcome: true }, { click: "Shutter" }],
  ])
    await withPage(async (page) => {
      await page.goto(`${lab.base}/late?delay=300`);
      await guards.clickDismissals(page, LATER.clicks);
      const started = Date.now();
      await runSteps(page, steps, { dismissals: LATER });
      assert.ok(await page.locator("#taken").isVisible(), `the shutter was pressed after ${JSON.stringify(steps[1])}`);
      assert.ok(Date.now() - started < 4000, `${JSON.stringify(steps[1])} went through without waiting out a timeout (${Date.now() - started} ms)`);
    });
});

test("a target hidden by an open dialog names the dialog: its title, else its first words", async () => {
  const cases = [
    ["", /open dialog "Black Friday credits"/],
    ["?title=0", /open dialog "Get twenty free credits/],
    ["?role=0", /aria-hidden, under "Black Friday credits"/],
    ["?role=0&title=0", /aria-hidden, under "Get twenty free credits/],
  ];
  for (const [query, named] of cases)
    await withPage(async (page) => {
      await page.goto(`${lab.base}/hidden${query}`);
      const error = await runSteps(page, [{ waitFor: "Later", seconds: 1 }]).then(() => null, (one) => one);
      assert.ok(error, "the step failed");
      assert.match(error.message, /1 hidden \(aria-hidden/);
      assert.match(error.message, named);
    });
});

test("failurePicture writes the page as it is, replacing an older picture", async () => {
  const dir = scratch();
  const file = path.join(dir, "rounds", "camera", "failed", "explore-hidden.webp");
  await withPage(async (page) => {
    await page.goto(`${lab.base}/hidden`);
    assert.equal(await guards.failurePicture(page, file), file);
    const first = readFileSync(file);
    assert.equal(first.subarray(0, 4).toString(), "RIFF");
    assert.equal(first.subarray(8, 12).toString(), "WEBP");
    writeFileSync(file, "older");
    assert.equal(await guards.failurePicture(page, file), file);
    assert.notEqual(readFileSync(file, "utf8").slice(0, 5), "older");
  });
});
