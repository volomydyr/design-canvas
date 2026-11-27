/**
 * A one-page app's User Flows, read on a third run of the demo budget app (`fixtures/one-page/ledger-explored-3.json`, 248 states
 * and 285 presses): what the journeys must never show.
 *   - an arrow says what its press was, and the frame it lands on says the same: a press never lands on a frame another press
 *     named ("Presses Groceries" into "Entry, Gifts pressed"), nor on a page version another press made (an entry's Save into a
 *     History selection), which is the explorer meeting a look-alike of that frame, not what the press shows;
 *   - a few screens split off a journey are no journey: they belong to the journey they continue;
 *   - a journey groups one task, under a name no other journey has;
 *   - a code typed key by key reads as one typed run up to the screen it opens, never key by key beside a run.
 * The app has a main navigation, so it is one canvas per place it leads (`one-page-union.mjs` reads them as one): a journey that
 * crosses canvases is drawn in each, ending on or starting from a boundary card, and its part in another canvas is named by that
 * canvas and the journey it continues ("History, from Utilities"). One template with other data is shown once
 * (`collapseTemplates`): the checks read the screens the canvases keep.
 *
 *   node --test tool/tests/flows-leftovers.test.mjs
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { arrowsOf, canvasOfIds, cardSlug, drawnAs, keptScreens, unionOf } from "./one-page-union.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const RUN = JSON.parse(readFileSync(path.join(HERE, "fixtures", "one-page", "ledger-explored-3.json"), "utf8"));
const FEW = 3;

const KEPT = new Set(keptScreens(RUN).map((one) => one.id));
const union = () => {
  const made = unionOf(RUN);
  assert.ok(made.canvases.length > 1, "one canvas per place the navigation leads");
  return made;
};
const explored = () => union().explored;
const journeysOf = (canvas) => canvas.flows.filter((flow) => flow.journey);
const own = (flow) => flow.screens.filter((one) => !one.repeats && !one.explain);
const flowOf = (canvas, id) => canvas.flows.find((flow) => flow.screens.some((one) => one.id === id && !one.repeats && !one.explain));
const labelOf = (canvas, id) => canvas.flows.flatMap((flow) => flow.screens).find((one) => one.id === id && !one.repeats)?.label;

test("an arrow lands on a frame that names the press it makes, never on one another press named", () => {
  const { canvases, explored: canvas } = union();
  const drawn = arrowsOf(canvases);
  /* Frames are named state first ("Car pressed"): every press into a frame that says what was pressed is that press. */
  let checked = 0;
  for (const edge of drawn) {
    const pressed = edge.to && labelOf(canvas, edge.to)?.match(/(?:^|, )([^,]+) pressed\b/)?.[1];
    if (!pressed || !/^Presses /.test(edge.label)) continue;
    checked += 1;
    assert.ok(edge.label.includes(pressed), `"${labelOf(canvas, edge.from)}" --${edge.label}--> "${labelOf(canvas, edge.to)}" in "${edge.flow}"`);
  }
  assert.ok(checked >= 4, `${checked} presses into a frame named by what was pressed`);
  /* The Gifts entry's category, pressed, is one entry's category list among several, shown once (one template). The look-alike
     landings onto it are gone with it, never drawn onto the instance kept. */
  assert.ok(!KEPT.has("home-gifts-2--phone"));
  for (const id of ["home-entry-5--phone", "home-entry-8--phone"]) assert.deepEqual(drawn.filter((edge) => edge.from === id && edge.label === "Presses 🎁 Gifts").map((edge) => edge.to), []);
});

test("a sheet's press never lands on a page version another press made", () => {
  const { canvases, explored: canvas } = union();
  const drawn = arrowsOf(canvases);
  const where = canvasOfIds(canvases);
  for (const id of ["home-health-12-60--phone", "home-1-selected-5--phone"])
    assert.deepEqual(drawn.filter((edge) => edge.to === id && edge.label === "Presses Save").map((edge) => edge.from), [], `${labelOf(canvas, id)} is a selection, which no Save shows`);
  /* Categories' Add category opens a new category, never one with its type already pressed. */
  assert.deepEqual(drawn.filter((edge) => edge.to === "home-goal-apartment-car-wedding--phone" && edge.label === "Presses Add category").map((edge) => edge.flow), []);
  /*
   * Every other recorded press between screens the canvases keep is still drawn: once between two frames of one canvas, and
   * where it crosses canvases at least once, from its screen to the card of the canvas it lands in or from the card of the
   * canvas it comes from. Only those look-alike landings are left out.
   */
  const lookAlike = new Set(["home-entry-5--phone>home-gifts-2--phone", "home-entry-8--phone>home-gifts-2--phone", "home-entry-7--phone>home-health-12-60--phone", "home-entry-10--phone>home-1-selected-5--phone", "home-categories-2--phone>home-goal-apartment-car-wedding--phone"]);
  const typedAway = new Set(canvas.flows.filter((flow) => flow.groupedOnly).flatMap((flow) => flow.screens.map((one) => one.id)));
  for (const edge of RUN.flows[0].edges) {
    /* The tap that closes a story reads "Close" (flows-story-close). */
    const label = edge.from === "home-october-in-short--phone" && edge.to === "home-trends-2--phone" ? "Close" : edge.label;
    if (!KEPT.has(edge.from) || !KEPT.has(edge.to)) continue;
    const found = drawnAs(drawn, where, edge, label).length;
    const crosses = where.get(edge.from) !== where.get(edge.to);
    if (lookAlike.has(`${edge.from}>${edge.to}`)) assert.equal(found, 0, `${edge.from} → ${edge.to} is a look-alike landing`);
    else if (!typedAway.has(edge.from) && !typedAway.has(edge.to) && !/^Presses \d$/.test(edge.label)) assert.ok(crosses ? found >= 1 : found === 1, `${edge.from} → ${edge.to} (${edge.label}) is drawn ${found} times`);
  }
});

test("a few screens split off a journey belong to the journey they continue", () => {
  const canvas = explored();
  const titles = journeysOf(canvas).map((flow) => flow.title);
  for (const gone of ["Budget, after Spent in Eating out", "Eating out, type an amount first"]) assert.ok(!titles.includes(gone), `"${gone}" is no journey: ${titles.join(" | ")}`);
  assert.equal(flowOf(canvas, "home-spent-2--phone").title, flowOf(canvas, "home-eating-out--phone").title, "Eating out's Spent stays in Eating out");
  assert.equal(flowOf(canvas, "home-got-back--phone").title, flowOf(canvas, "home-eating-out--phone").title, "Eating out's Got back stays in Eating out");
  /* Utilities' History is in the History canvas, in the part of Utilities' journey that goes on there; Utilities ends on its card. */
  const utilities = flowOf(canvas, "home-utilities--phone");
  assert.equal(flowOf(canvas, "home-history-4--phone").title, `History, from ${utilities.title}`, "Utilities' History stays in Utilities' journey");
  assert.ok(utilities.screens.some((one) => cardSlug(one) === "history"), "Utilities ends on the History canvas's card");
  /* No journey is left with nothing of its own: every one holds a frame that is no repeat and no card. */
  assert.deepEqual(journeysOf(canvas).filter((flow) => own(flow).length === 0).map((flow) => flow.title), []);
  /* A tab or the first run whose presses all went to journeys of their own starts the first of them. */
  for (const id of ["home-clear-search--phone", "home-erase-everything--phone"]) assert.ok(own(flowOf(canvas, id)).length > FEW, `"${flowOf(canvas, id).title}" holds ${own(flowOf(canvas, id)).length} screens`);
  /* What is left that small is a whole door of the app's frame, a task of its own, or a journey's step into another canvas,
     which ends on or starts from that canvas's card. */
  const small = journeysOf(canvas).filter((flow) => own(flow).length <= FEW && !flow.screens.some(cardSlug)).map((flow) => flow.title);
  assert.deepEqual(small, [], small.join(" | "));
  assert.ok(journeysOf(canvas).some((flow) => flow.title === "Spend" && own(flow).length <= FEW));
});

test("a journey groups one task, under a name no other journey has", () => {
  const canvas = explored();
  const titles = journeysOf(canvas).map((flow) => flow.title);
  assert.equal(new Set(titles).size, titles.length, titles.join(" | "));
  assert.deepEqual(titles.filter((title) => /, (second|third|another)$/.test(title)), [], "no journey is told apart by a counter");
  /* Frames say their state, never the section's name again; a state shown once by another instance of one template is gone. */
  assert.equal(labelOf(canvas, "home-select-entries--phone"), "Select entries");
  assert.ok(!KEPT.has("home-select-entries-2--phone"));
  assert.equal(flowOf(canvas, "home-select-entries--phone").title, "History");
  /* Sheets of different kinds never share a journey of their own: a goal is not grouped with spending categories, nor erasing
     with a setting. A sheet of a kind met once stays in the journey it is opened from. */
  assert.notEqual(flowOf(canvas, "home-savings--phone").title, flowOf(canvas, "home-shopping--phone").title);
  assert.notEqual(flowOf(canvas, "home-new-laptop--phone").title, flowOf(canvas, "home-shopping--phone").title);
  for (const id of ["home-overspending--phone", "home-item-6--phone"]) assert.equal(flowOf(canvas, id).title, "Settings", `${labelOf(canvas, id)} is opened in Settings`);
  /* Two kinds named as one journey ("Shopping and Health"); a journey's part in another canvas is named after it, not this. */
  for (const flow of journeysOf(canvas).filter((one) => / and /.test(one.title) && !/, from /.test(one.title))) {
    const starts = flow.screens.filter((one) => !one.repeats && flow.edges.some((edge) => edge.to === one.id && flow.screens.find((from) => from.id === edge.from)?.repeats));
    assert.equal(new Set(starts.map((one) => one.kind)).size, 1, `"${flow.title}" starts in one section: ${starts.map((one) => `${one.label} (${one.kind})`).join(" | ")}`);
  }
  /* Settings draws no arrow into New category: its Add category is drawn where Categories opens a new one. */
  const settings = canvas.flows.find((flow) => flow.title === "Settings");
  assert.deepEqual(settings.screens.filter((one) => /^New category/.test(one.label)).map((one) => one.label), []);
});

test("a code typed key by key reads as one typed run, up to the screen the last key opens", () => {
  const canvas = explored();
  const flow = flowOf(canvas, "home-create-a-password--phone");
  const labels = flow.edges.map((edge) => edge.label);
  assert.deepEqual(labels.filter((label) => /^Presses \d$/.test(label)), [], labels.join(" | "));
  const repeats = new Map(flow.screens.filter((one) => one.repeats).map((one) => [one.id, one.repeats]));
  const typed = flow.edges.filter((edge) => /^Types \d+ digits$/.test(edge.label)).map((edge) => `${repeats.get(edge.from) ?? edge.from} ${edge.label} ${repeats.get(edge.to) ?? edge.to}`);
  assert.deepEqual(typed.sort(), ["home-confirm-password--phone Types 4 digits home-password-is-on--phone", "home-create-a-password--phone Types 4 digits home-confirm-password--phone"]);
  const between = canvas.flows.filter((one) => one.groupedOnly).flatMap((one) => one.screens.map((screen) => screen.id));
  for (const id of ["home-1-8--phone", "home-1-11--phone"]) assert.ok(between.includes(id), `${id} is compared in Grouped Screens`);
});
