/**
 * Hand Off's main part sends in one press, on the real page and the canvas's own server. With a wait listening on the canvas (a
 * fresh listening record naming a live process, `{ pid, startedAt }`, as tool/wait-handoff.mjs keeps one), one press writes the hand-off once: the marker the
 * wait takes is written, the records it carries are stamped, the button says Sent and the menu stays closed. With no wait
 * listening, the button offers Copy Prompt before any press: a press sends nothing and opens nothing by itself.
 *
 * Browser test: runs with DESIGN_REF_PORT set (tool/tests/browser-port.mjs):
 *   DESIGN_REF_PORT=<a free slot's port> node --test tool/tests/handoff-split.test.mjs
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { browserSkip, withPort } from "./browser-port.mjs";

const SKILL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const HARNESS = path.join(SKILL, "tool", "design-ref");
const { chromium } = createRequire(path.join(SKILL, "package.json"))("playwright");

test("Hand Off sends in one press; with no agent listening it offers Copy Prompt and sends nothing", { skip: browserSkip, timeout: 300_000 }, async (t) => {
  const { sampleProject, startCanvas } = await import(pathToFileURL(path.join(HARNESS, "current.mjs")).href);
  const { settle } = await import(pathToFileURL(path.join(HARNESS, "render.mjs")).href);
  const project = sampleProject();
  const rounds = path.join(project.canvasDir, "rounds", "sample");
  const marker = path.join(rounds, "handoff.json");
  const runs = {};
  await withPort(async (port) => {
    const canvas = await startCanvas({ port, project });
    const browser = await chromium.launch();
    try {
      for (const listening of [true, false]) {
        project.resetComments();
        /* A note just written, the reviewer's until a send carries it: the one the send stamps. */
        const file = path.join(project.canvasDir, "comments", "sample.json");
        const data = JSON.parse(readFileSync(file, "utf8"));
        data.comments.push({ ...data.comments.find((one) => one.id === "c4"), id: "c9", note: "A note just written", handedOffAt: null });
        data.maxId = 9;
        writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`);
        rmSync(rounds, { recursive: true, force: true });
        mkdirSync(rounds, { recursive: true });
        /* A waiting agent: its listening record, fresh, under this live process's pid. */
        if (listening) writeFileSync(path.join(rounds, `listening-${process.pid}.json`), `${JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() })}\n`);
        const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
        const posts = [];
        const answers = [];
        page.on("response", async (response) => {
          if (response.request().method() === "POST" && /"handoff":true/.test(response.request().postData() ?? "")) answers.push(await response.text().catch(() => ""));
        });
        page.on("request", (request) => {
          if (request.method() === "POST" && /\/api\/design-canvas\/comments/.test(request.url()) && /"handoff":true/.test(request.postData() ?? "")) posts.push(request.url());
        });
        await page.goto(`${canvas.base}/design-canvas/sample`);
        await page.waitForSelector("[data-canvas-handoff-send]");
        await settle(page);
        const before = (await page.locator("[data-canvas-handoff-send]").innerText()).replace(/\s+/g, " ").trim();
        /* A wait refreshes its record every second: fresh again right before the press. */
        if (listening) writeFileSync(path.join(rounds, `listening-${process.pid}.json`), `${JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() })}\n`);
        /* Two quick presses: one send. */
        await page.locator("[data-canvas-handoff-send]").evaluate((button) => {
          button.click();
          button.click();
        });
        if (listening) await page.waitForSelector('[data-canvas-handoff-send="sent"]', { timeout: 10_000 }).catch(() => undefined);
        await page.waitForTimeout(600);
        const comments = JSON.parse(readFileSync(path.join(project.canvasDir, "comments", "sample.json"), "utf8")).comments;
        runs[listening ? "picked up" : "not picked up"] = {
          before,
          posts: posts.length,
          state: await page.locator("[data-canvas-handoff-send]").getAttribute("data-canvas-handoff-send"),
          words: (await page.locator("[data-canvas-handoff-send]").innerText()).replace(/\s+/g, " ").trim(),
          menuOpen: (await page.locator('[data-canvas-toolbar] [aria-label="More send options"]').getAttribute("aria-expanded")) === "true",
          menuText: (await page.locator("[data-canvas-toolbar]").innerText()).replace(/\s+/g, " "),
          copy: await page.locator("[data-canvas-toolbar] button", { hasText: /^Copy$/ }).count(),
          marker: existsSync(marker),
          stamped: Boolean(comments.find((one) => one.id === "c9")?.handedOffAt),
          stored: await page.evaluate(() => Object.entries(localStorage).filter(([key]) => key.includes("handed-off"))),
          answers,
        };
        await page.close();
      }
    } finally {
      await browser.close();
      await canvas.close();
      project.remove();
    }
  });

  await t.test("with a wait listening: one press, one send, the marker written and the records stamped, Sent, menu closed", () => {
    const run = runs["picked up"];
    assert.match(run.before, /^Send to Claude \d+$/);
    assert.equal(run.posts, 1, "one send for two quick presses");
    assert.ok(run.marker, "the marker the wait takes is written");
    assert.ok(run.stamped, "the note just written is stamped as carried");
    assert.equal(run.state, "sent", JSON.stringify(run));
    assert.match(run.words, /^Sent to Claude ?\d+$/);
    assert.equal(run.menuOpen, false);
  });

  await t.test("with no wait listening: Copy Prompt before any press; the press sends nothing and opens no menu", () => {
    const run = runs["not picked up"];
    assert.match(run.before, /^Copy Prompt \d+$/);
    assert.equal(run.posts, 0);
    assert.equal(run.menuOpen, false);
    assert.equal(run.marker, false);
  });
});
