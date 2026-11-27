/**
 * A plain app's exploration option is photographed on the real screen it is drawn into, as the explorer photographed that screen:
 * with the page's slow timers held. A story that moves to its next card every 6.5 s stays on its first card, because the explorer
 * holds every timer of two seconds or more on a one-page app (`HOLD_SLOW_TIMERS`), and the capture gives an option frame the
 * same hold. Without it the capture's waits (the motion, the claims) outlast the card and the option is photographed on the last.
 *
 *   node --test tool/tests/option-frames-hold.test.mjs        (opens a browser for a few seconds)
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { test } from "node:test";

import * as steps from "../shoot.mjs";
import { NO_SKILL_DEPS, SKILL, TOOL } from "./skill-tools.mjs";

const STORY = `<!doctype html><html><body><div id="story"><div class="stage">Card 1</div></div><p id="quick">waiting</p><script>
var cards = ["Card 1", "Card 2", "Card 3"], i = 0;
function next() { i += 1; document.querySelector(".stage").textContent = cards[i]; if (i < cards.length - 1) setTimeout(next, 1500); }
setTimeout(next, 1500);
setTimeout(function () { document.getElementById("quick").textContent = "done"; }, 100);
</script></body></html>`;

test("the explorer's hold on slow timers is one shared function, and it keeps a story on its first card while short timers run", { skip: NO_SKILL_DEPS, timeout: 60_000 }, async () => {
  assert.equal(typeof steps.HOLD_SLOW_TIMERS, "function", "shoot.mjs holds the page's slow timers for the explorer and the capture alike");
  assert.ok(steps.SLOW_TIMER_MS > 1000 && steps.SLOW_TIMER_MS <= 2000);
  const { chromium } = createRequire(path.join(SKILL, "package.json"))("playwright");
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.addInitScript(steps.HOLD_SLOW_TIMERS, 1000);
    await page.route("http://story.test/", (route) => route.fulfill({ contentType: "text/html", body: STORY }));
    await page.goto("http://story.test/");
    await page.waitForTimeout(3500);
    assert.equal(await page.textContent(".stage"), "Card 1", "the story's next card never comes");
    assert.equal(await page.textContent("#quick"), "done", "a short timer still fires");
  } finally {
    await browser.close();
  }
});

test("the capture holds a DOM option frame's slow timers as the explorer held its screen's; the explorer uses the shared hold", () => {
  const capture = readFileSync(path.join(TOOL, "capture.mjs"), "utf8");
  assert.match(capture, /else if \(domOptionOf\(screen\.url\)\) \{[^}]*await page\.addInitScript\(HOLD_SLOW_TIMERS, SLOW_TIMER_MS\);/);
  const explore = readFileSync(path.join(TOOL, "explore.mjs"), "utf8");
  assert.doesNotMatch(explore, /const HOLD_SLOW_TIMERS = /, "one copy of the hold");
  assert.match(explore, /context\.addInitScript\(HOLD_SLOW_TIMERS, SLOW_TIMER_MS\)/);
});
