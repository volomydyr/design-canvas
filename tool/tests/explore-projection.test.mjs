/**
 * The explorer's projection of the rest of a run (explore.mjs, `projectRest`): a measured figure, said once the first
 * measurements exist and never before, close to what the run then takes, and past ten minutes naming the part that costs most.
 * No browser and no app: a run is played out on a stubbed clock with fixed costs per load and per press, and the projection is
 * read at the moment explore.mjs first says it.
 *
 *   node --test tool/tests/explore-projection.test.mjs
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { spoken } from "../explore-watch.mjs";

const TOOL = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

/** `projectRest` taken out of explore.mjs by its name (the script runs a whole exploration when imported). */
function projectRestFn() {
  const text = readFileSync(path.join(TOOL, "explore.mjs"), "utf8");
  const start = text.indexOf("function projectRest(");
  assert.ok(start >= 0, "explore.mjs has projectRest");
  let depth = 0;
  let end = -1;
  for (let at = text.indexOf("{", text.indexOf(")", start)); at < text.length; at += 1) {
    if (text[at] === "{") depth += 1;
    else if (text[at] === "}" && --depth === 0) {
      end = at + 1;
      break;
    }
  }
  return new Function("spoken", `${text.slice(start, end)}\nreturn projectRest;`)(spoken);
}
const projectRest = projectRestFn();

/**
 * A run on a stubbed clock, as explore.mjs schedules it: each page opens with one load and its listing, then its presses are
 * taken in order by `tabs` tabs side by side, each a fresh load and a press, and decided one at a time in the page's order (a tab
 * whose press came back early waits its turn). Returns every decision with the measurements explore.mjs holds at that moment,
 * and the run's total.
 */
function stubbedRun({ pages, presses, tabs, loadMs, pressMs, listMs }) {
  const events = [];
  let clock = 0;
  for (let page = 0; page < pages; page += 1) {
    const pageStart = clock;
    events.push({ at: clock + loadMs, kind: "load", ms: loadMs });
    const firstTry = clock + loadMs + listMs;
    events.push({ at: firstTry, kind: "start", ms: firstTry - pageStart, page });
    const free = Array.from({ length: tabs }, () => firstTry);
    let lastDecided = firstTry;
    for (let n = 0; n < presses; n += 1) {
      const tab = free.indexOf(Math.min(...free));
      const begin = free[tab];
      events.push({ at: begin + loadMs, kind: "load", ms: loadMs });
      const back = begin + loadMs + pressMs;
      events.push({ at: back, kind: "press", ms: pressMs });
      const decided = Math.max(back, lastDecided);
      if (decided > back) events.push({ at: decided, kind: "turn", ms: decided - back });
      events.push({ at: decided, kind: "decided", page, n });
      lastDecided = decided;
      free[tab] = decided;
    }
    clock = lastDecided;
  }
  events.sort((a, b) => a.at - b.at || (a.kind === "decided") - (b.kind === "decided"));
  const phases = {};
  const counts = {};
  const starts = [];
  const finished = [];
  const tried = new Map();
  let tries = 0;
  let firstAt = 0;
  const seen = [];
  for (const one of events) {
    if (one.kind === "start") starts.push(one.ms);
    else if (one.kind !== "decided") {
      phases[one.kind] = (phases[one.kind] ?? 0) + one.ms;
      counts[one.kind] = (counts[one.kind] ?? 0) + 1;
    } else {
      tries += 1;
      if (tries === 1) firstAt = one.at;
      tried.set(one.page, (tried.get(one.page) ?? 0) + 1);
      const open = tried.get(one.page) < presses ? [{ shown: `/page-${one.page}`, tried: tried.get(one.page), left: presses - tried.get(one.page) }] : [];
      if (open.length === 0) finished.push(presses);
      seen.push({
        at: one.at,
        tries,
        m: { sinceMs: one.at, windowMs: one.at - firstAt, windowTries: tries - 1, phases: { ...phases }, counts: { ...counts }, open, finished: [...finished], starts: [...starts], toGo: pages - 1 - one.page },
      });
    }
  }
  return { seen, totalMs: clock };
}

/** The first decision at which explore.mjs says the projection (`triedOne`): 30 seconds in, three tries decided. */
const firstSaid = (seen) => seen.find((one) => one.at >= 30_000 && one.tries >= 3 && projectRest(one.m));

test("nothing is projected before a load and a press were measured, or in the first 30 seconds", () => {
  const base = { sinceMs: 45_000, windowMs: 20_000, windowTries: 6, phases: { load: 77_000, press: 14_000 }, counts: { load: 7, press: 7 }, open: [{ shown: "/a", tried: 7, left: 13 }], finished: [], starts: [12_000], toGo: 3 };
  assert.ok(projectRest(base), "with measurements there is a projection");
  assert.equal(projectRest({ ...base, sinceMs: 29_000 }), null, "not in the first 30 seconds");
  assert.equal(projectRest({ ...base, counts: { press: 7 }, phases: { press: 14_000 } }), null, "not before a load was timed");
  assert.equal(projectRest({ ...base, counts: { load: 7 }, phases: { load: 77_000 } }), null, "not before a press was timed");
  assert.equal(projectRest({ ...base, windowTries: 1 }), null, "not before two tries were decided after the first");
});

test("a stubbed run with fixed costs: the line appears once the first measurements exist and projects within 20% of the total", () => {
  for (const run of [
    { pages: 4, presses: 20, tabs: 6, loadMs: 11_000, pressMs: 2_000, listMs: 1_000 },
    { pages: 1, presses: 30, tabs: 6, loadMs: 11_000, pressMs: 2_000, listMs: 1_000 },
    { pages: 6, presses: 12, tabs: 4, loadMs: 3_000, pressMs: 1_500, listMs: 500 },
  ]) {
    const { seen, totalMs } = stubbedRun(run);
    assert.equal(seen.filter((one) => one.at < 30_000 && projectRest(one.m)).length, 0, "nothing said in the first 30 seconds");
    const first = firstSaid(seen);
    assert.ok(first, `a projection is said for ${JSON.stringify(run)}`);
    assert.ok(first.at <= 60_000, `it comes within the first minute (${first.at} ms)`);
    const out = projectRest(first.m);
    const projected = first.at + out.restMs;
    const off = Math.abs(projected - totalMs) / totalMs;
    assert.ok(off <= 0.2, `projected ${Math.round(projected / 1000)}s against ${Math.round(totalMs / 1000)}s, ${Math.round(off * 100)}% off, for ${JSON.stringify(run)}`);
    assert.match(out.line, /^explore: measured over the first \d+s: a page load takes 11\.0s|^explore: measured over the first \d+s: a page load takes 3\.0s/);
    assert.match(out.line, /a press [\d.]+s on top of its load/);
    assert.match(out.short, /^about \d+(m \d\d)?s left by what was measured \(\d+ press\(es\) left on \/page-\d/);
    if (first.m.toGo > 0) assert.match(out.short, new RegExp(`then ${first.m.toGo} page\\(s\\) found and still to go at about `));
  }
});

test("past ten minutes the line names the part that costs most, in plain words", () => {
  const slowLoads = { sinceMs: 45_000, windowMs: 26_000, windowTries: 6, phases: { load: 150_000, press: 8_000, turn: 20_000 }, counts: { load: 12, press: 8, turn: 4 }, open: [{ shown: "/inquiries", tried: 7, left: 33 }], finished: [], starts: [14_000], toGo: 8 };
  const loads = projectRest(slowLoads);
  assert.ok(loads.restMs > 10 * 60_000);
  assert.match(loads.short, /; most of it is slow page loads: each takes 12\.5s, and every press starts from a fresh load, about 40 a page$/);
  const waits = projectRest({ ...slowLoads, phases: { load: 150_000, press: 8_000, turn: 400_000 }, counts: { load: 12, press: 8, turn: 16 } });
  assert.match(waits.short, /; most of it is tabs waiting their turn: presses are decided in a fixed order, so a tab whose press came back waits for the presses before it, 25\.0s a wait on average$/);
  const presses = projectRest({ ...slowLoads, phases: { load: 20_000, press: 30_000, settle: 60_000, data: 90_000, turn: 10_000 } });
  assert.match(presses.short, /; most of it is the many presses a page: about 40 a page, each 22\.5s on top of its load$/);
  const quick = projectRest({ ...slowLoads, toGo: 0, open: [{ shown: "/inquiries", tried: 7, left: 3 }] });
  assert.ok(quick.restMs < 10 * 60_000);
  assert.equal(quick.most, null, "a short rest names nothing");
});

test("explore.mjs says the first projection once and refreshes it in the still-working line", () => {
  const text = readFileSync(path.join(TOOL, "explore.mjs"), "utf8");
  assert.match(text, /if \(COST\.said \|\| !COST\.armed \|\| Date\.now\(\) - COST\.armed < 30_000\) return;/);
  assert.match(text, /COST\.said = true;\n  console\.log\(out\.line\);/);
  assert.match(text, /no state kept for \$\{spoken\(sinceKept\)\}\$\{rest\}/);
  assert.match(text, /order\.tried \+= 1;\n\s+order\.finished \+= 1;\n\s+triedOne\(\);/);
});
