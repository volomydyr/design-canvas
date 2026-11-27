/**
 * A frame's steps are replayed onto the screen they lead to (`runSteps` in steps.mjs), never onto one about to change: after each
 * press the replay waits for what the press set going on the page's own short timers. On a code entry that moves on to its next
 * screen a moment after the fourth digit, as a password's "Create" then "Confirm" screens do, six digits typed must show the confirm
 * screen with two dots filled, whether it moves on after 120 ms, 400 ms, 900 ms or through two timers in a row. A clock ticking on the
 * page is never waited for. A screen that is still changing past the replay's patience, and then replaces the control a step
 * pressed, fails the steps with a plain cause instead of showing another screen.
 *
 *   node --test tool/tests/steps-replay.test.mjs
 */
import assert from "node:assert/strict";
import http from "node:http";
import { createRequire } from "node:module";
import path from "node:path";
import { after, before, test } from "node:test";

import { runSteps, STEP_SETTLE_MS } from "../steps.mjs";
import { NO_SKILL_DEPS, SKILL } from "./skill-tools.mjs";

/* `moveOn` is how the screen moves on after the fourth digit: a delay, or "chain" (two timers in a row), or "slow" (four timers of
   700 ms in a row, past the replay's patience). `tick` adds a clock that sets itself again every 300 ms. */
const page = ({ ms = 120, moveOn = "delay", tick = false }) => `<!doctype html><html><head><meta charset="utf-8"><title>Code</title></head><body>
<p id="clock"></p>
<div id="lock" role="dialog" aria-modal="true" aria-label="Create a code"></div>
<script>
  ${tick ? `let n = 0; function tick() { document.getElementById("clock").textContent = "Tick " + (n += 1); setTimeout(tick, 300); } tick();` : ""}
  function later(run) {
    if (${JSON.stringify(moveOn)} === "chain") setTimeout(() => setTimeout(run, 250), 250);
    else if (${JSON.stringify(moveOn)} === "slow") setTimeout(function first() { setTimeout(function second() { setTimeout(function third() { setTimeout(run, 700); }, 700); }, 700); }, 700);
    else setTimeout(run, ${ms});
  }
  function screen(title, done) {
    let pin = "";
    const lock = document.getElementById("lock");
    lock.setAttribute("aria-label", title);
    lock.innerHTML = "";
    const h = document.createElement("h1"); h.textContent = title; lock.append(h);
    const dots = document.createElement("p"); dots.id = "dots"; lock.append(dots);
    const draw = () => { dots.textContent = "●".repeat(pin.length) + "○".repeat(4 - pin.length); };
    for (const d of "123") {
      const b = document.createElement("button"); b.type = "button"; b.textContent = d;
      b.onclick = () => { if (pin.length >= 4) return; pin += d; draw(); if (pin.length === 4) later(() => done(pin)); };
      lock.append(b);
    }
    draw();
  }
  screen("Create a code", () => screen("Confirm the code", () => { document.getElementById("lock").innerHTML = "<h1>Code is on</h1>"; }));
</script></body></html>`;

let server = null;
let base = "";
let browser = null;
before(async () => {
  if (NO_SKILL_DEPS) return;
  server = http.createServer((request, response) => {
    const ask = new URL(request.url, "http://x").searchParams;
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(page({ ms: Number(ask.get("ms") ?? 120), moveOn: ask.get("moveOn") ?? "delay", tick: ask.has("tick") }));
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  base = `http://127.0.0.1:${server.address().port}`;
  const { chromium } = createRequire(path.join(SKILL, "package.json"))("playwright");
  browser = await chromium.launch();
});
after(async () => {
  await browser?.close();
  if (server) await new Promise((done) => server.close(done));
});

const sixDigits = Array.from({ length: 6 }, () => ({ click: "1", role: "button" }));
const replay = async (query) => {
  const tab = await browser.newPage();
  try {
    await tab.goto(`${base}/?${query}`);
    const started = Date.now();
    let error = null;
    await runSteps(tab, sixDigits).catch((caught) => (error = caught));
    const ms = Date.now() - started;
    const shown = await tab.evaluate(() => document.getElementById("lock").innerText.replace(/\s+/g, " ").trim());
    return { error, shown, ms };
  } finally {
    await tab.close();
  }
};

for (const [what, query] of [
  ["after 120 ms", "ms=120"],
  ["after 400 ms", "ms=400"],
  ["after 900 ms", "ms=900"],
  ["through two timers in a row", "moveOn=chain"],
])
  test(`a code typed past its fourth digit replays onto the next screen when it moves on ${what}`, { skip: NO_SKILL_DEPS, timeout: 60_000 }, async () => {
    const { error, shown } = await replay(query);
    assert.equal(error, null, `the steps failed: ${error?.message}`);
    assert.match(shown, /^Confirm the code ●●○○/, `the page shows: ${shown}`);
  });

test("a clock ticking on the page is never waited for", { skip: NO_SKILL_DEPS, timeout: 60_000 }, async () => {
  const { error, shown, ms } = await replay("ms=120&tick");
  assert.equal(error, null, `the steps failed: ${error?.message}`);
  assert.match(shown, /^Confirm the code ●●○○/, `the page shows: ${shown}`);
  /* Six presses of a 200 ms beat each, the 120 ms move on, and room for a busy machine: nowhere near a wait per tick. */
  assert.ok(ms < 6 * 200 + STEP_SETTLE_MS, `${ms} ms`);
});

test("a screen still changing past the replay's patience, that then replaces what a step pressed, fails the steps with its cause", { skip: NO_SKILL_DEPS, timeout: 60_000 }, async () => {
  const { error, shown } = await replay("moveOn=slow");
  assert.ok(error, `the steps went through and the page shows: ${shown}`);
  assert.equal(error.name, "StepError");
  assert.match(error.message, /step 5 \(.*\): pressed while the page was still changing on its own/);
  assert.match(error.message, /Add a waitText or waitFor step/);
});
