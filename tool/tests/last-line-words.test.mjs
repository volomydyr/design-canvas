/**
 * No word alone on the last line of any text the canvas wraps (core/text-wrap.ts): every text on the page that runs to more than
 * one line breaks prettily (`text-wrap-style: pretty`, or balanced when centered), and none of them ends on a line of one word.
 * A browser without the style joins the last two words instead (`joinLastWords`), held here too.
 *
 *   DESIGN_REF_PORT=<a free port> node --test tool/tests/last-line-words.test.mjs
 *
 * The sample canvas of the design test (tool/tests/fixtures/design-sample-current/), served by the canvas's own server over
 * tool/app/dist/, at desktop width and a narrow window, on its screens, its Design System and its Cleanup's empty tab.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { browserSkip, withPort } from "./browser-port.mjs";

const SKILL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

test("the fallback joins the last two words once, and leaves one word alone", async () => {
  const esbuild = (await import(pathToFileURL(path.join(SKILL, "node_modules", "esbuild", "lib", "main.js")).href)).default;
  const { code } = await esbuild.transform(readFileSync(path.join(SKILL, "core", "text-wrap.ts"), "utf8"), { loader: "ts", format: "esm" });
  const { joinLastWords } = await import(`data:text/javascript,${encodeURIComponent(code.replace(/^import .*react.*$/m, "const useEffect = () => undefined;"))}`);
  assert.equal(joinLastWords("lists them here"), "lists them here");
  assert.equal(joinLastWords(joinLastWords("lists them here")), "lists them here", "idempotent");
  assert.equal(joinLastWords("here"), "here");
  assert.equal(joinLastWords("lists them here "), "lists them here ");
});

/** Every text on the page drawn on more than one line: how it breaks, and the words on its last line. */
const MULTI_LINE = () => {
  const out = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node.data.trim();
    const parent = node.parentElement;
    if (!text || !parent || /^(SCRIPT|STYLE|TEXTAREA)$/.test(parent.tagName)) continue;
    const range = document.createRange();
    range.selectNodeContents(node);
    const lines = new Map();
    /* Each word's line by its top: words on one line share it. */
    const words = [...node.data.matchAll(/\S+/g)];
    for (const word of words) {
      range.setStart(node, word.index);
      range.setEnd(node, word.index + word[0].length);
      const box = range.getClientRects()[0];
      if (!box || box.width === 0) continue;
      const top = Math.round(box.top);
      lines.set(top, [...(lines.get(top) ?? []), word[0]]);
    }
    if (lines.size < 2) continue;
    const last = lines.get(Math.max(...lines.keys()));
    out.push({ text, wrap: getComputedStyle(parent).textWrapStyle, last });
  }
  return out;
};

test("no text the canvas wraps ends on a line of one word, and each breaks prettily", { skip: browserSkip, timeout: 240_000 }, async () => {
  const { sampleProject, startCanvas } = await import(pathToFileURL(path.join(SKILL, "tool", "design-ref", "current.mjs")).href);
  const { chromium } = await import(pathToFileURL(path.join(SKILL, "tool", "design-ref", "node_modules", "playwright", "index.mjs")).href);
  await withPort(async (port) => {
    const project = sampleProject();
    const server = await startCanvas({ port, project });
    const browser = await chromium.launch();
    try {
      const found = [];
      for (const width of [1440, 720]) {
        const page = await browser.newPage({ viewport: { width, height: 900 } });
        const look = async (where) => {
          await page.waitForTimeout(800);
          for (const one of await page.evaluate(MULTI_LINE)) found.push({ where: `${where} at ${width}`, ...one });
        };
        await page.goto(`${server.base}/design-canvas/sample`);
        await page.waitForSelector("[data-canvas-toolbar]", { state: "attached" });
        await look("the sample's screens");
        await page.goto(`${server.base}/design-canvas/design-system`);
        await page.waitForSelector("[data-canvas-toolbar]", { state: "attached" });
        await look("the Design System");
        await page.locator("[data-canvas-toolbar] button[aria-pressed]", { hasText: /^Cleanup$/ }).click();
        await page.waitForSelector("[data-canvas-empty]");
        await look("the Cleanup's empty tab");
        await page.close();
      }
      assert.ok(found.some((one) => /lists them/.test(one.text)), "the Cleanup's empty text wraps, so it is checked");
      const plain = found.filter((one) => !["pretty", "balance"].includes(one.wrap));
      assert.deepEqual(plain, [], "every multi-line text breaks prettily or balanced");
      const alone = found.filter((one) => one.last.length < 2);
      assert.deepEqual(alone, [], "no last line of one word");
    } finally {
      await browser.close();
      await server.close();
      project.remove();
    }
  });
});
