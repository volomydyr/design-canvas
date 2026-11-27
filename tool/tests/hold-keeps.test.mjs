/**
 * Hold to see before stays through the review of the round that changed a frame: the reviewer approves, dismisses with words or
 * approves everything (its undo window included), and the action is still under each frame that round changed, with its earlier
 * picture still on disk. It leaves once the agent takes work again (a Send it took), and on a frame whose picture the next
 * round's capture replaced.
 *
 * On the sample canvas, with earlier pictures recorded as the capture keeps them (`changedAt` after the last work began) on the
 * three frames with worked notes and on one changed frame without notes or a place in the changed queue.
 *
 * Browser test: runs with DESIGN_REF_PORT set (tool/tests/browser-port.mjs):
 *   DESIGN_REF_PORT=<a free slot's port> node --test tool/tests/hold-keeps.test.mjs
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { browserSkip, withPort } from "./browser-port.mjs";

const SKILL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const HARNESS = path.join(SKILL, "tool", "design-ref");
const { chromium } = createRequire(path.join(SKILL, "package.json"))("playwright");

/* The frames the round changed, each with another frame's picture as its earlier one. */
const CHANGED = { "sign-in": "sign-in-error", "item-list": "item-list-empty", "item-detail": "item-edit", home: "welcome" };
const PIN_BOX = "[data-canvas-pin-open]";
const ago = (ms) => new Date(Date.now() - ms).toISOString();

function prepare(project) {
  const shots = path.join(project.canvasDir, "shots", "sample");
  const manifest = JSON.parse(readFileSync(path.join(shots, "manifest.json"), "utf8"));
  const dir = path.join(shots, "previous");
  mkdirSync(dir, { recursive: true });
  const frames = {};
  for (const [id, from] of Object.entries(CHANGED)) {
    const now = manifest.shots.find((one) => one.screenId === id);
    const was = manifest.shots.find((one) => one.screenId === from);
    copyFileSync(path.join(project.root, was.file), path.join(dir, `${id}.webp`));
    frames[id] = { hash: was.hash, current: now.hash, w: was.w, h: was.h, at: ago(45 * 60_000), changedAt: ago(45 * 60_000) };
  }
  writeFileSync(path.join(dir, "index.json"), JSON.stringify({ frames }, null, 2));
  agent(project, { startedAt: ago(60 * 60_000), finishedAt: ago(30 * 60_000) });
  return { dir, manifest, shots };
}
function agent(project, state) {
  const dir = path.join(project.canvasDir, "rounds", "sample");
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, "agent.json"), JSON.stringify({ step: null, ...state, updatedAt: new Date().toISOString() }));
}

const holds = (page) =>
  page.evaluate((ids) => Object.fromEntries(ids.map((id) => [id, document.querySelectorAll(`figure[data-canvas-screen="${id}"] [data-canvas-hold]`).length > 0])), Object.keys(CHANGED));
const files = (dir) => Object.fromEntries(Object.keys(CHANGED).map((id) => [id, existsSync(path.join(dir, `${id}.webp`))]));
const inBox = (page, words) => page.locator(`${PIN_BOX} button`, { hasText: new RegExp(`^${words}$`) });
/** Waits until `ok` holds on the actions drawn, up to `ms`; returns the last read. */
async function until(page, ok, ms = 20_000) {
  const end = Date.now() + ms;
  let read = await holds(page);
  while (!ok(read) && Date.now() < end) {
    await page.waitForTimeout(250);
    read = await holds(page);
  }
  return read;
}
const all = (read) => Object.values(read).every(Boolean);

test("the hold stays through the review of its round and leaves with the next send or the next picture", { skip: browserSkip, timeout: 300_000 }, async (t) => {
  const { sampleProject, startCanvas } = await import(pathToFileURL(path.join(HARNESS, "current.mjs")).href);
  const { settle } = await import(pathToFileURL(path.join(HARNESS, "render.mjs")).href);
  const project = sampleProject();
  const { dir, manifest, shots } = prepare(project);
  const seen = {};
  await withPort(async (port) => {
    const canvas = await startCanvas({ port, project });
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
      const open = async () => {
        await page.goto(`${canvas.base}/design-canvas/sample`);
        await page.waitForSelector("[data-canvas-toolbar]");
        await settle(page);
        await page.locator("[data-canvas-toolbar] button", { hasText: /^Grouped Screens$/ }).click();
        await settle(page);
      };
      const pin = async (id, screen) => {
        await page.evaluate((one) => window.__devCanvas.goTo(one), screen);
        await settle(page);
        await page.locator(`[data-canvas-pin="${id}"]`).first().click();
        await inBox(page, "Dismiss").waitFor();
      };
      await open();
      seen.start = await until(page, all, 8000);

      /* One by one: Approve on sign-in, Dismiss with words on the list, Approve on the detail, which ends the review. */
      await pin("c1", "sign-in");
      await inBox(page, "Approve").click();
      await page.waitForTimeout(600);
      seen.approved = { holds: await holds(page), files: files(dir) };
      await pin("c2", "item-list");
      await inBox(page, "Dismiss").click();
      await page.waitForTimeout(150);
      await page.locator(`${PIN_BOX} textarea`).first().fill("Still cramped on the left");
      await inBox(page, "Send").click();
      await page.waitForTimeout(800);
      seen.dismissed = { holds: await holds(page), files: files(dir) };
      await pin("c3", "item-detail");
      await inBox(page, "Approve").click();
      await page.waitForTimeout(800);
      seen.undoWindow = { holds: await holds(page), files: files(dir) };
      /* The undo window over: the approved notes are deleted. */
      await page.waitForTimeout(4500);
      await settle(page);
      seen.reviewEnded = { holds: await holds(page), files: files(dir), comments: JSON.parse(readFileSync(path.join(project.canvasDir, "comments", "sample.json"), "utf8")).comments.map((one) => one.id) };

      /* Approve All, from fresh comments: during its undo window, and after. */
      project.resetComments();
      await open();
      const approveAll = page.locator("[data-canvas-review] button", { hasText: /^Approve All/ }).first();
      if ((await approveAll.count()) === 0) {
        await page.locator('[data-canvas-review-kind="comments"]').click();
      }
      await approveAll.waitFor({ timeout: 10_000 });
      await approveAll.click();
      await page.waitForTimeout(600);
      seen.allUndo = { holds: await holds(page), files: files(dir) };
      await page.waitForTimeout(4500);
      await settle(page);
      seen.allDone = { holds: await holds(page), files: files(dir) };

      /* The agent takes a Send: work begins now, after every earlier picture was kept. */
      agent(project, { startedAt: new Date().toISOString(), finishedAt: ago(30 * 60_000) });
      seen.sent = { holds: await until(page, (read) => !Object.values(read).some(Boolean), 20_000), files: files(dir) };

      /* A Send taken while the review is still open: one note approved and kept in the row, another still waiting for its verdict. */
      project.resetComments();
      agent(project, { startedAt: ago(60 * 60_000), finishedAt: ago(30 * 60_000) });
      await open();
      await pin("c1", "sign-in");
      await inBox(page, "Approve").click();
      await page.waitForTimeout(800);
      seen.midReview = await holds(page);
      agent(project, { startedAt: new Date().toISOString(), finishedAt: ago(30 * 60_000) });
      seen.sentMidReview = await until(page, (read) => !Object.values(read).some(Boolean), 20_000);

      /* The next round's capture, with no send: its run begins work, sign-in changes again, home is retaken in the same look. */
      const began = new Date().toISOString();
      agent(project, { startedAt: began, finishedAt: null });
      const { keepPrevious } = await import(pathToFileURL(path.join(SKILL, "tool", "previous-pictures.mjs")).href);
      /* A manifest names each picture by its path from the project root. */
      const bytes = (file) => readFileSync(path.join(project.root, file));
      const shotOf = (id) => manifest.shots.find((one) => one.screenId === id);
      const after = { "sign-in": bytes(shotOf("list-cards").file), home: Buffer.concat([bytes(shotOf("home").file), Buffer.from([0])]) };
      keepPrevious({
        canvasDir: project.canvasDir,
        slug: "sample",
        inputs: new Map(Object.entries(after).map(([id, next]) => [id, { before: bytes(shotOf(id).file), after: next, size: { w: 1440, h: 900 } }])),
        measured: [{ id: "sign-in", status: "changed" }, { id: "home", status: "identical" }],
        was: new Map(manifest.shots.map((one) => [one.screenId, one])),
      });
      const hashOf = (buffer) => createHash("sha256").update(buffer).digest("hex").slice(0, 16);
      for (const [id, next] of Object.entries(after)) writeFileSync(path.join(project.root, shotOf(id).file), next);
      const nextManifest = { ...manifest, shots: manifest.shots.map((one) => (after[one.screenId] ? { ...one, hash: hashOf(after[one.screenId]) } : one)) };
      writeFileSync(path.join(shots, "manifest.json"), JSON.stringify(nextManifest, null, 2));
      /* The round ends as the waiter ends it (wait-handoff.mjs): recorded as passed, so the page is served it (passed-state.mjs). */
      const { passRound } = await import(pathToFileURL(path.join(SKILL, "tool", "passed-state.mjs")).href);
      assert.deepEqual(await passRound({ canvasDir: project.canvasDir, slugs: ["sample"], covers: false }), []);
      agent(project, { startedAt: began, finishedAt: new Date().toISOString() });
      await open();
      seen.nextRound = { holds: await until(page, (read) => read["sign-in"] && !read.home, 8000), files: files(dir) };
    } finally {
      await browser.close();
      await canvas.close();
      project.remove();
    }
  });

  const every = (value) => Object.fromEntries(Object.keys(CHANGED).map((id) => [id, value]));
  await t.test("offered at the start on every frame the round changed, the one with no notes and no queue place too", () => assert.deepEqual(seen.start, every(true)));
  await t.test("still there after Approve", () => assert.deepEqual(seen.approved, { holds: every(true), files: every(true) }));
  await t.test("still there after Dismiss with words", () => assert.deepEqual(seen.dismissed, { holds: every(true), files: every(true) }));
  await t.test("still there in the undo window of the review's end, and after it, with the approved notes deleted", () => {
    assert.deepEqual(seen.undoWindow, { holds: every(true), files: every(true) });
    assert.ok(!seen.reviewEnded.comments.includes("c1") && !seen.reviewEnded.comments.includes("c3"), `approved notes deleted: ${seen.reviewEnded.comments}`);
    assert.deepEqual({ holds: seen.reviewEnded.holds, files: seen.reviewEnded.files }, { holds: every(true), files: every(true) });
  });
  await t.test("still there through Approve All and its undo window", () => {
    assert.deepEqual(seen.allUndo, { holds: every(true), files: every(true) });
    assert.deepEqual(seen.allDone, { holds: every(true), files: every(true) });
  });
  await t.test("gone once the agent takes a Send", () => assert.deepEqual(seen.sent.holds, every(false)));
  await t.test("gone from every frame of the round after a Send taken mid-review, an approved note and notes still waiting included", () => {
    assert.deepEqual(seen.midReview, every(true));
    for (const [id, drawn] of Object.entries(seen.sentMidReview)) assert.equal(drawn, false, `${id} still shows the action after the Send`);
  });
  await t.test("the next round's capture: gone where it replaced the picture in the same look and on the frames it left alone, offered where it changed the frame", () => {
    assert.deepEqual(seen.nextRound.holds, { ...every(false), "sign-in": true });
    /* The earlier pictures stay on disk while their records stand; only a later capture or a frame leaving the canvas removes one. */
    assert.deepEqual(seen.nextRound.files, every(true));
  });
});

/** A Design System card changed this round: its earlier cells kept as the capture keeps them, with the time of the change. */
async function keepCard(project) {
  const { cellsSignature } = await import(pathToFileURL(path.join(SKILL, "tool", "previous-pictures.mjs")).href);
  const system = path.join(project.canvasDir, "shots", "_system");
  const manifest = JSON.parse(readFileSync(path.join(system, "manifest.json"), "utf8"));
  const set = manifest.sets.find((one) => one.id === "button");
  const kept = path.join(project.canvasDir, "shots", "_system-previous");
  mkdirSync(path.join(kept, "button"), { recursive: true });
  for (const name of readdirSync(path.join(system, "button"))) copyFileSync(path.join(system, "button", name), path.join(kept, "button", name));
  const cells = set.blocks.flatMap((block) => Object.keys(block.cells));
  writeFileSync(path.join(kept, "index.json"), JSON.stringify({ sets: { button: { hash: "0000000000000001", current: cellsSignature(set), cells, at: ago(45 * 60_000), changedAt: ago(45 * 60_000) } } }));
  const rounds = path.join(project.canvasDir, "rounds", "design-system");
  mkdirSync(rounds, { recursive: true });
  const status = (state) => writeFileSync(path.join(rounds, "agent.json"), JSON.stringify({ step: null, ...state, updatedAt: new Date().toISOString() }));
  status({ startedAt: ago(60 * 60_000), finishedAt: ago(30 * 60_000) });
  return { kept, status };
}

test("a Design System card changed this round keeps its hold with nothing left to review, and loses it once the agent takes a Send", { skip: browserSkip, timeout: 300_000 }, async (t) => {
  const { sampleProject, startCanvas } = await import(pathToFileURL(path.join(HARNESS, "current.mjs")).href);
  const { settle } = await import(pathToFileURL(path.join(HARNESS, "render.mjs")).href);
  const project = sampleProject();
  const { kept, status } = await keepCard(project);
  const seen = {};
  await withPort(async (port) => {
    const canvas = await startCanvas({ port, project });
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
      await page.goto(`${canvas.base}/design-canvas/design-system`);
      await page.waitForSelector("[data-canvas-toolbar]");
      await settle(page);
      const drawn = () => page.locator('[data-canvas-system-set="button"] [data-canvas-hold]').count();
      seen.start = await drawn();
      status({ startedAt: new Date().toISOString(), finishedAt: ago(30 * 60_000) });
      const end = Date.now() + 20_000;
      while ((await drawn()) > 0 && Date.now() < end) await page.waitForTimeout(250);
      seen.sent = await drawn();
      seen.files = readdirSync(path.join(kept, "button")).length;
    } finally {
      await browser.close();
      await canvas.close();
      project.remove();
    }
  });
  await t.test("offered on the card the round changed, unmarked and without notes", () => assert.equal(seen.start, 1));
  await t.test("gone once the agent takes a Send, its earlier cells still on disk", () => {
    assert.equal(seen.sent, 0);
    assert.ok(seen.files > 0);
  });
});
