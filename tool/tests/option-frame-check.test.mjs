/**
 * The capture-time option check (`checkOptionFrame` in platforms/web-plain.mjs) judges whether an option is built in the real
 * code, on the capture's own page, and nothing else:
 *
 *   - an option's words beside it (`label`, `note`) and its other states are the round's option check's to judge, never a reason
 *     to refuse a photograph of a drawing made of the product's own parts;
 *   - a state switched in place on the capture's page (the earlier state's picture taken, the address pushed, as the capture does
 *     for an option's next state) is compared with today's screen frozen and switched the same way, so what the shutter left on
 *     the page and what the app does on an address change are never the option's.
 *
 * Needs the skill's own packages (`NO_SKILL_DEPS`).
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import * as plain from "../platforms/web-plain.mjs";
import { NO_SKILL_DEPS } from "./skill-tools.mjs";

const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

/* A page that counts the addresses pushed onto it, as the plain fixture of wave3-combine.test.mjs does. */
const PAGE = `<!doctype html><html><head><meta charset="utf-8"><title>Plain</title>
<style>body{margin:0;font:16px sans-serif} .hero{padding:12px;background:#eef}</style></head>
<body><main id="main"><section class="hero">Today's hero</section></main><div id="switches">switches: 0</div>
<script>
  let switches = 0;
  const push = history.pushState;
  history.pushState = function (...args) {
    switches += 1;
    document.getElementById("switches").textContent = "switches: " + switches;
    return push.apply(this, args);
  };
</script></body></html>`;
const QUESTION = { id: "hero", slot: "index.html:3", at: "css=.hero", today: { route: "/" }, states: [{ id: "default" }, { id: "busy" }] };
/* Its option carries a label and no note: the round's option check asks for the note, the photograph does not. */
const OPTION = 'export const option = { label: "Paste first" };\nexport const states = { default: () => `<section class="hero">Paste first</section>`, busy: () => `<section class="hero">Pasting</section>` };\nexport const replace = "element";\n';

test("the capture's check refuses no drawing of the product's own parts, whatever its label and note, in a state switched in place", { skip: NO_SKILL_DEPS }, async () => {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "option-frame-check-")));
  made.push(root);
  writeFileSync(path.join(root, "index.html"), PAGE);
  const dir = path.join(root, "design-canvas", "project", "explore", "w5", "hero");
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, "1-paste-first.js");
  writeFileSync(file, OPTION);
  writeFileSync(path.join(root, "design-canvas", "settings.json"), JSON.stringify({ stack: "plain" }));
  const { bundleRuntime, runtimeScript } = await import("../runtime-bundle.mjs");
  const { chromium } = await import("playwright");
  const browser = await chromium.launch();
  try {
    const open = async (options, address) => {
      const context = await browser.newContext({ viewport: { width: 800, height: 600 } });
      const runtime = await bundleRuntime({ options });
      await context.addInitScript({ content: runtimeScript(runtime.code, {}) });
      const page = await context.newPage();
      await page.route("**/*", (route) => (new URL(route.request().url()).pathname === "/" ? route.fulfill({ status: 200, contentType: "text/html", body: readFileSync(path.join(root, "index.html")) }) : route.fulfill({ status: 404, body: "" })));
      await page.goto(`http://localhost:8780${address}`, { waitUntil: "load" });
      await page.waitForTimeout(300);
      return page;
    };
    const option = { name: "w5/hero/1-paste-first", file, at: QUESTION.at };
    /* The first state on a fresh page. */
    const first = await open([option], "/?explore=w5/hero/1-paste-first&state=default");
    const today = await open([], "/");
    assert.deepEqual(await plain.checkOptionFrame({ root, slug: "w5", question: QUESTION, file, state: "default", page: first, today }), [], "no note is the round's to say, not the photograph's");
    /* The first state's picture is taken (the shutter's freeze stays on the page), then the next state is switched in place on
       the same page, as the capture switches it; today's screen is switched and frozen as often. */
    const { FREEZE } = await import("../shoot.mjs");
    await first.evaluate(FREEZE, { blur: true });
    await first.evaluate(() => window.history.pushState(null, "", "/?explore=w5/hero/1-paste-first&state=busy"));
    await first.waitForTimeout(300);
    const again = await open([], "/");
    assert.deepEqual(await plain.checkOptionFrame({ root, slug: "w5", question: QUESTION, file, state: "busy", page: first, today: again, switches: 1 }), []);
    /* A drawing in classes the product lacks is still refused on such a frame. */
    writeFileSync(path.join(dir, "2-drawn.js"), OPTION.replace(/class="hero"/g, 'class="s-fake"'));
    const drawn = await open([{ ...option, name: "w5/hero/2-drawn", file: path.join(dir, "2-drawn.js") }], "/?explore=w5/hero/2-drawn&state=default");
    assert.match((await plain.checkOptionFrame({ root, slug: "w5", question: QUESTION, file: path.join(dir, "2-drawn.js"), state: "default", page: drawn, today: await open([], "/") })).join("\n"), /uses the class "s-fake"/);
  } finally {
    await browser.close();
  }
});
