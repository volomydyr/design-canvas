/**
 * The row under every frame stays inside the frame's width in a real browser, on the canvas's own server over the design sample:
 * with hold to see before offered on two frames (a desktop one with a device shortcut, the phone one), on Grouped Screens and User
 * Flows, on desktop and phone, at the sample's own frame scale and at a much smaller one. Every item's right edge is measured.
 *
 * Browser test: runs with DESIGN_REF_PORT set (tool/tests/browser-port.mjs):
 *   DESIGN_REF_PORT=<a free slot's port> node --test tool/tests/foot-fit.test.mjs
 */
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { browserSkip, withPort } from "./browser-port.mjs";

const SKILL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const { sampleProject, startCanvas } = await import(pathToFileURL(path.join(SKILL, "tool", "design-ref", "current.mjs")).href);
const { chromium } = createRequire(path.join(SKILL, "package.json"))("playwright");

const OFFERED = ["item-list", "item-list-phone"];

/** The sample at `scale`, with an earlier picture kept for the offered frames. */
function project(scale) {
  const one = sampleProject();
  const flows = path.join(one.canvasDir, "project", "flows.ts");
  writeFileSync(flows, readFileSync(flows, "utf8").replace(/frameScale: [0-9.]+/g, `frameScale: ${scale}`));
  const shots = path.join(one.canvasDir, "shots", "sample");
  const manifest = JSON.parse(readFileSync(path.join(shots, "manifest.json"), "utf8"));
  const frames = {};
  mkdirSync(path.join(shots, "previous"), { recursive: true });
  for (const id of OFFERED) {
    const shot = manifest.shots.find((s) => s.screenId === id);
    frames[id] = { hash: "earlier000000000", current: shot.hash, w: shot.w, h: shot.h };
    writeFileSync(path.join(shots, "previous", `${id}.webp`), readFileSync(path.join(shots, `${id}.webp`)));
  }
  writeFileSync(path.join(shots, "previous", "index.json"), JSON.stringify({ frames }));
  return one;
}

test("no row under a frame passes the frame's right edge", { skip: browserSkip, timeout: 300_000 }, async () => {
  for (const scale of [0.8, 0.32]) {
    const one = project(scale);
    await withPort(async (port) => {
      const canvas = await startCanvas({ port, project: one });
      const browser = await chromium.launch();
      try {
        const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
        await page.route(/\/api\/design-canvas\/comments\?/, async (route) => {
          if (route.request().method() !== "GET") return route.continue();
          const response = await route.fetch();
          const body = await response.json();
          await route.fulfill({ response, json: { ...body, waiting: Object.fromEntries(OFFERED.map((id) => [id, "changed"])) } });
        });
        await page.goto(`${canvas.base}/design-canvas/sample`);
        await page.waitForSelector("[data-canvas-toolbar]");
        await page.waitForTimeout(1500);
        let checked = 0;
        let offered = 0;
        for (const view of ["kinds", "flows"])
          for (const device of ["desktop", "phone"]) {
            await page.evaluate(([v, d]) => {
              window.__devCanvas.setView(v);
              window.__devCanvas.setDevice(d);
            }, [view, device]);
            await page.waitForTimeout(900);
            const found = await page.evaluate(() =>
              [...document.querySelectorAll("figure[data-canvas-screen]")].map((figure) => {
                const right = figure.getBoundingClientRect().right;
                const foot = figure.querySelector("[data-canvas-foot]");
                const items = foot ? [...foot.children].map((one) => one.getBoundingClientRect().right) : [];
                return { id: figure.getAttribute("data-canvas-screen"), right, widest: Math.max(...items, -Infinity), hold: Boolean(figure.querySelector("[data-canvas-hold]")) };
              }),
            );
            for (const frame of found) {
              checked += 1;
              if (frame.hold) offered += 1;
              assert.ok(frame.widest <= frame.right + 0.5, `scale ${scale}, ${view}, ${device}: ${frame.id}'s row ends at ${frame.widest}, its frame at ${frame.right}`);
            }
          }
        assert.ok(checked > 10, "frames were measured");
        assert.ok(offered >= 2, "hold to see before was on offer and measured");
      } finally {
        await browser.close();
        await canvas.close();
        one.remove();
      }
    });
  }
});
