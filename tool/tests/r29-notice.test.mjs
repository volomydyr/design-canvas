/**
 * Tests for app-wide notices (dismiss-notices.mjs, the explorer's probe, the check's `repeatedNoticeProblems`), on the lab app in
 * r29-notice-lab.mjs, whose every page shows an update notice over its title:
 *
 *   - Read in the page, the notice is found with its close control and a selector that finds it first; the fixed side menu and
 *     the settings page's own tips card are not app-wide notices.
 *   - The explorer finds it before exploring, presses its Dismiss, writes the click and the app's stored setting to dismiss.json,
 *     names it in one line at the end, and no state holds its words; a second run finds nothing more to add.
 *   - Dismissed the way the capture dismisses (dismiss.json's seed, then its click once the seed is out of date), no picture
 *     shows it, and the tips card's own Dismiss is left alone.
 *   - The check fails a canvas whose frames all carry it, and passes one that claims its words or shows it on one frame.
 *   - The pieces: the shared notices, the step, the stored keys a press set, the file written once.
 *
 *   node --test tool/tests/r29-notice.test.mjs
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";

import { chromium } from "playwright";

import * as guards from "../browser-guards.mjs";
import { repeatedNoticeProblems } from "../check-canvas.mjs";
import { claimedBy, closeStep, coveringNotices, NOTICES_IN_PAGE, pressedKeys, recordDismissal, sharedNotices } from "../dismiss-notices.mjs";
import { NO_SKILL_DEPS, SKILL, toolArgs } from "./skill-tools.mjs";
import { NOTICE_WORDS, serveNoticeLab, VERSION_KEY } from "./r29-notice-lab.mjs";

const made = [];
let lab;
let browser;
before(async () => {
  lab = await serveNoticeLab();
  browser = await chromium.launch();
});
after(async () => {
  await browser?.close();
  await lab?.close();
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
const scratch = (name) => {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), `canvas-${name}-`)));
  made.push(dir);
  return dir;
};
const withPage = async (run, prepare = async () => undefined) => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  try {
    await prepare(context);
    return await run(await context.newPage(), context);
  } finally {
    await context.close();
  }
};
const noticeShows = (page) => page.evaluate((words) => [...document.querySelectorAll("[role=alert]")].some((one) => one.innerText.includes(words)), NOTICE_WORDS);
const run = (args, options) =>
  new Promise((resolve) => {
    let output = "";
    const child = spawn(process.execPath, args, { ...options, stdio: ["ignore", "pipe", "pipe"] });
    child.stdout.on("data", (chunk) => (output += chunk));
    child.stderr.on("data", (chunk) => (output += chunk));
    child.on("close", (code) => resolve({ code, output }));
  });

test("read in the page, the update notice is found with its close control; the side menu and the tips card are not notices", async () => {
  await withPage(async (page) => {
    await page.goto(`${lab.base}/settings`);
    await page.waitForFunction((words) => document.body.innerText.includes(words), NOTICE_WORDS);
    const found = await page.evaluate(NOTICES_IN_PAGE);
    const notice = found.find((one) => one.text.includes(NOTICE_WORDS));
    assert.ok(notice, JSON.stringify(found));
    assert.equal(notice.close, "Dismiss");
    assert.equal(notice.positioned, true);
    assert.equal(notice.covers, true, "it lies over the page's title");
    assert.equal(notice.unique, false, "the tips card has a Dismiss too");
    assert.ok(notice.within, "a selector finds the notice first");
    assert.ok(await page.evaluate((within) => document.querySelector(within)?.innerText.includes("A new version"), notice.within));
    assert.ok(!found.some((one) => /Overview|Reports/.test(one.text)), "the side menu is the app's frame, never a notice");
    const tip = found.find((one) => one.text.includes("Tip:"));
    assert.ok(!tip || !tip.covers, "the tips card sits in the page's flow and covers nothing");
  });
});

const needsDeps = (name, body) => (NO_SKILL_DEPS ? test(name, { skip: NO_SKILL_DEPS }, body) : test(name, { timeout: 300_000 }, body));

needsDeps("the explorer dismisses the notice on every page, records it in dismiss.json and names it; no state holds it", async () => {
  lab.setLatest("3.5.0");
  const root = scratch("notice-explore");
  symlinkSync(path.join(SKILL, "node_modules"), path.join(root, "node_modules"));
  writeFileSync(path.join(root, "index.html"), "<!doctype html><p>Lab</p>\n");
  mkdirSync(path.join(root, "design-canvas"), { recursive: true });
  writeFileSync(path.join(root, "design-canvas", "settings.json"), JSON.stringify({ appUrl: lab.base, pictureScale: 1 }));
  const linesFile = path.join(root, "lines.json");
  const explore = () =>
    run(toolArgs("explore.mjs", root, ["--canvas", "lab", "--routes", "/,/reports,/settings", "--all", "--no-tablet", "--no-phone", "--depth", "1"]), {
      cwd: root,
      env: { ...process.env, CANVAS_EXPLORE_LINES: linesFile },
    });
  const first = await explore();
  assert.equal(first.code, 0, first.output);
  const named = first.output.split("\n").filter((line) => line.startsWith("notice: "));
  assert.equal(named.length, 1, first.output);
  assert.match(named[0], /"A new version is available: v3\.5\.0"/, "named by its message, its buttons left out");
  assert.match(named[0], /pressed its "Dismiss" on every load/);
  assert.match(named[0], new RegExp(`stored setting for it \\(${VERSION_KEY.replace(".", "\\.")}\\)`));
  assert.match(named[0], /no state or picture shows it/);
  const file = path.join(root, "design-canvas", "dismiss.json");
  const written = JSON.parse(readFileSync(file, "utf8"));
  const steps = written["*"];
  assert.ok(Array.isArray(steps), JSON.stringify(written));
  assert.equal(JSON.parse(steps.find((one) => one.localStorage)?.localStorage?.[VERSION_KEY] ?? "{}").version, "3.5.0", JSON.stringify(written));
  const click = steps.find((one) => one.click);
  assert.equal(click.click, "Dismiss");
  assert.ok(click.within, "narrowed to the notice, since the tips card has a Dismiss too");
  const lines = JSON.parse(readFileSync(linesFile, "utf8"));
  const withNotice = Object.entries(lines).filter(([, words]) => words.some((line) => line.includes(NOTICE_WORDS) || line.includes("View details")));
  assert.deepEqual(withNotice, [], "no state holds the notice's words or controls");
  for (const route of ["/", "/reports", "/settings"]) assert.match(first.output, new RegExp(`^ok   ${route.replace("/", "\\/")}\\s+[1-9]`, "m"), `${route} is explored`);
  const second = await explore();
  assert.equal(second.code, 0, second.output);
  assert.doesNotMatch(second.output, /an app-wide notice is on every page/, "the seed keeps it away: nothing is found again");
  assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), written, "nothing is added twice");
});

test("dismissed as the capture dismisses, no picture shows it, and the tips card's own Dismiss is left alone", async () => {
  const dir = scratch("notice-capture");
  /* The step and the seed the explorer writes for this app. */
  const step = await withPage(async (page) => {
    await page.goto(`${lab.base}/`);
    await page.waitForFunction((words) => document.body.innerText.includes(words), NOTICE_WORDS);
    return closeStep((await page.evaluate(NOTICES_IN_PAGE)).find((one) => one.text.includes(NOTICE_WORDS)));
  });
  assert.ok(step?.within, JSON.stringify(step));
  recordDismissal(dir, { seeds: { [VERSION_KEY]: JSON.stringify({ version: "3.5.0", time: 1 }) }, step });
  const dismissals = guards.loadDismissals(dir, "lab", "test");
  for (const latest of ["3.5.0", "3.6.0"]) {
    lab.setLatest(latest);
    for (const route of ["/", "/reports", "/settings"])
      await withPage(
        async (page) => {
          await page.goto(`${lab.base}${route}`);
          await page.waitForLoadState("networkidle");
          await page.waitForTimeout(300);
          await guards.clickDismissals(page, dismissals.clicks);
          assert.equal(await noticeShows(page), false, `${route} at ${latest}: the notice is gone before the picture`);
          const over = coveringNotices(await page.evaluate(NOTICES_IN_PAGE));
          assert.deepEqual(over, {}, `${route} at ${latest}: nothing is left over the content`);
          const picture = await page.screenshot();
          assert.ok(picture.length > 0);
          if (route === "/settings") assert.ok(await page.locator(".tips").isVisible(), "the page's own tips card stays");
        },
        (context) => guards.seedDismissals(context, dismissals.seeds),
      );
  }
  lab.setLatest("3.5.0");
});

test("the check fails a canvas whose frames all carry the notice, and passes one that claims it or shows it once", async () => {
  const frames = [];
  for (const [id, route] of [
    ["overview", "/"],
    ["reports", "/reports"],
    ["reports-more", "/reports"],
    ["settings", "/settings"],
  ])
    await withPage(async (page) => {
      await page.goto(`${lab.base}${route}`);
      await page.waitForFunction((words) => document.body.innerText.includes(words), NOTICE_WORDS);
      frames.push({ screenId: id, file: `${id}.webp`, ...coveringNotices(await page.evaluate(NOTICES_IN_PAGE)) });
    });
  const screens = frames.map((one) => ({ id: one.screenId, route: "/" }));
  const left = repeatedNoticeProblems({ screens, shots: frames });
  assert.equal(left.length, 1, JSON.stringify(frames));
  assert.match(left[0], /the same notice covers the content of 4 of 4 frames \("A new version is available: v3\.5\.0/);
  assert.match(left[0], /design-canvas\/dismiss\.json/);
  const claimed = screens.map((one, at) => (at === 0 ? { ...one, expect: ["A new version is available"] } : one));
  assert.deepEqual(repeatedNoticeProblems({ screens: claimed, shots: frames }), [], "a frame claims its words: shown on purpose");
  const once = frames.map((one, at) => (at === 0 ? one : { screenId: one.screenId, file: one.file }));
  assert.deepEqual(repeatedNoticeProblems({ screens, shots: once }), [], "on one frame of four it is that frame's content");
  const clean = frames.map((one) => ({ screenId: one.screenId, file: one.file }));
  assert.deepEqual(repeatedNoticeProblems({ screens, shots: clean }), []);
});

test("the pieces: shared notices, the step, the keys a press set, and the file written once", () => {
  const a = { key: "a new version", text: "A new version", close: "Dismiss", within: '[role="alert"]', unique: false, covers: true };
  const tip = { key: "tip", text: "Tip", close: "Dismiss", within: null, unique: false, covers: false };
  const pages = [
    { route: "/", notices: [a] },
    { route: "/r", notices: [a, tip] },
    { route: "/s", notices: [a] },
  ];
  assert.deepEqual(sharedNotices(pages, { all: true }).map((one) => [one.notice.key, one.pages, one.of]), [["a new version", 3, 3]]);
  assert.deepEqual(sharedNotices(pages.slice(0, 1), { all: true }), [], "one page tells nothing apart");
  assert.deepEqual(sharedNotices([...pages, { route: "/t", notices: [] }, { route: "/u", notices: [a] }]).map((one) => one.pages), [4], "four of five is nearly every page");
  assert.deepEqual(closeStep(a), { click: "Dismiss", within: '[role="alert"]' });
  assert.equal(closeStep(tip), null, "a name shared with other controls and no selector: never pressed blind");
  assert.deepEqual(closeStep({ ...tip, unique: true }), { click: "Dismiss" });
  assert.equal(closeStep({ ...a, close: null }), null);

  const earlier = { local: { clock: "1", keep: "x" }, session: {} };
  const before = { local: { clock: "2", keep: "x" }, session: {} };
  const after = { local: { clock: "3", keep: "x", "app.dismissed": "1" }, session: { later: "true" } };
  assert.deepEqual(pressedKeys(earlier, before, after), { "app.dismissed": "1", [`${guards.SESSION_SEED}later`]: "true" }, "a key that changes by itself is not the press's");

  assert.equal(claimedBy("A new version is available: v3.5.0", ["new version is available"]), true);
  assert.equal(claimedBy("A new version is available: v3.5.0", ["version"]), false, "a short claim names no notice");

  const dir = scratch("notice-record");
  const file = path.join(dir, "dismiss.json");
  writeFileSync(file, JSON.stringify([{ click: "Got it" }]));
  assert.equal(recordDismissal(dir, { seeds: { "app.dismissed": "1" }, step: { click: "Dismiss", within: '[role="alert"]' } }), true);
  const bare = JSON.parse(readFileSync(file, "utf8"));
  assert.ok(Array.isArray(bare), "a bare list stays a list");
  assert.deepEqual(bare, [{ click: "Got it" }, { localStorage: { "app.dismissed": "1" } }, { click: "Dismiss", within: '[role="alert"]' }]);
  assert.equal(recordDismissal(dir, { seeds: { "app.dismissed": "1" }, step: { click: "Dismiss", within: '[role="alert"]' } }), false, "written once");
  rmSync(file);
  assert.equal(recordDismissal(dir, { seeds: { [`${guards.SESSION_SEED}later`]: "true" }, step: { click: "Later" } }), true);
  assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), { "*": [{ sessionStorage: { later: "true" } }, { click: "Later" }] });
  assert.ok(existsSync(file));
  const parsed = guards.parseDismissals(JSON.parse(readFileSync(file, "utf8")), "lab");
  assert.equal(parsed.problem, null, "the file reads as a hand-written one does");
});
