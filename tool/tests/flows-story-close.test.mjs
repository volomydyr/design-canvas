/**
 * A story turned by tapping its card (`fixtures/one-page/ledger-explored-3.json`, the demo budget app's October wrapped): the explorer
 * records each tap as a press on the open surface, named by the surface's own name ("Presses Review"). Card to card, the arrow keeps
 * that label; the tap that closes the story, after which the surface is gone, reads "Close". The same holds for a canvas of any app,
 * one page or not.
 *
 *   node --test tool/tests/flows-story-close.test.mjs
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { keptScreens, unionOf } from "./one-page-union.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const RUN = JSON.parse(readFileSync(path.join(HERE, "fixtures", "one-page", "ledger-explored-3.json"), "utf8"));
const LAST_CARD = "home-october-in-short--phone";
const AFTER = "home-trends-2--phone";

const drawn = (explored) =>
  explored.flows.flatMap((flow) => {
    const repeats = new Map(flow.screens.filter((one) => one.repeats).map((one) => [one.id, one.repeats]));
    return flow.edges.map((edge) => ({ ...edge, from: repeats.get(edge.from) ?? edge.from, to: repeats.get(edge.to) ?? edge.to }));
  });

test("a one-page app's story: the card-to-card taps keep their label, the tap that closes it reads Close", () => {
  const { explored } = unionOf(RUN);
  const edges = drawn(explored);
  /* The page the last tap closes back to differs from the page by a mark alone: it is that page, not a copy, and no arrow goes back. */
  assert.ok(!keptScreens(RUN).some((one) => one.id === AFTER), "no copy of the page after the story");
  assert.deepEqual(edges.filter((edge) => edge.to === AFTER), []);
  /*
   * Each story's cards: every tap that keeps the story open still says what the explorer recorded. A recap per month is one
   * template, shown once (`collapseTemplates`), so the taps counted are those between the cards the canvases keep, every one
   * of them drawn.
   */
  const story = new Set(RUN.flows[0].screens.filter((one) => one.surface === "Review").map((one) => one.id));
  const kept = new Set(keptScreens(RUN).map((one) => one.id));
  const turns = edges.filter((edge) => story.has(edge.from) && story.has(edge.to));
  const recorded = new Map(RUN.flows[0].edges.map((edge) => [`${edge.from}>${edge.to}`, edge.label]));
  const keptTurns = RUN.flows[0].edges.filter((edge) => story.has(edge.from) && story.has(edge.to) && kept.has(edge.from) && kept.has(edge.to));
  assert.ok(keptTurns.filter((edge) => edge.label === "Presses Review").length >= 3, "the kept story still turns card by card");
  for (const edge of keptTurns) assert.equal(turns.filter((one) => one.from === edge.from && one.to === edge.to && one.label === edge.label).length, 1, `${edge.from} → ${edge.to} (${edge.label})`);
  /* Another period's story is drawn through the kept story's cards it repeats: those arrows are taps too. */
  assert.ok(turns.length >= keptTurns.length, `${turns.length} card-to-card arrows`);
  for (const edge of turns) {
    const own = recorded.get(`${edge.from}>${edge.to}`);
    if (own) assert.equal(edge.label, own, `${edge.from} → ${edge.to}`);
    else assert.ok(RUN.flows[0].edges.some((one) => one.to === edge.to && one.label === edge.label), `${edge.from} → ${edge.to} keeps the label of the press it stands for`);
  }
  /* Nothing else is renamed: every Close is a tap leaving a story. */
  for (const edge of edges.filter((one) => one.label === "Close")) assert.ok(story.has(edge.from) && !story.has(edge.to), `${edge.from} → ${edge.to}`);
  /* A control inside a story keeps its own name (Q3 wrapped's Keep $110). */
  assert.ok(edges.some((edge) => edge.label === "Presses Keep $110"));
});

test("any app's story: a page canvas relabels the closing tap the same way", () => {
  const run = structuredClone(RUN);
  for (const one of run.flows[0].screens) delete one.appName;
  const { explored } = unionOf(run);
  const edges = explored.flows.flatMap((flow) => flow.edges);
  assert.deepEqual(edges.filter((edge) => edge.from === LAST_CARD && edge.to === AFTER).map((edge) => edge.label), ["Close"]);
  assert.ok(edges.filter((edge) => edge.label === "Presses Review").length >= 10);
  /* A button that shares the open surface's name and leaves it is no tap on the surface: it keeps its label. */
  const button = structuredClone(RUN);
  const page = button.flows[0];
  const target = page.screens.find((one) => one.id === AFTER);
  target.steps = [...target.steps.slice(0, -1), { click: "Review", role: "button" }];
  for (const one of page.screens) delete one.appName;
  const { explored: kept } = unionOf(button);
  assert.deepEqual(kept.flows.flatMap((flow) => flow.edges).filter((edge) => edge.from === LAST_CARD && edge.to === AFTER).map((edge) => edge.label), ["Presses Review"]);
});
