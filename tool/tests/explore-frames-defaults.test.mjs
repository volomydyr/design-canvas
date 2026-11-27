/**
 * An exploration's frame defaults and the option names (explore-map.mjs).
 *
 *   node --test tool/tests/explore-frames-defaults.test.mjs
 *
 * What these tests prove:
 *   - A question with a `today` always gets its Today frame: every option frame names it as its original and the panel says it,
 *     with no `compare` written; `compare: false` there is refused; a new screen (`today: null`) has none; an original in
 *     another app (`today.app`) is photographed only with `compare: true`.
 *   - On the web every frame (options, Today, context) is a whole page; `screenful: true` makes every frame one screen.
 *   - A picture shorter than the page the capture measured fails in one line per frame, unless the question is `screenful`.
 *   - An option's label is two to six plain words of its own plan: a one-word label and a coined one are refused with the hint.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { cutPageLines, labelProblem, LABEL_HINT, mapText, roundFrames, showsToday } from "../explore-map.mjs";

const question = (extra = {}) => ({
  id: "sites",
  surface: "Websites",
  title: "Websites header",
  note: "The heading block",
  options: 2,
  today: { route: "/websites" },
  slot: "src/WebsitesPage.tsx:28",
  reuse: [],
  states: [{ id: "default", label: "Three Websites", source: "src/WebsitesPage.tsx:22" }],
  context: [{ id: "detail", label: "Website Detail", route: "/websites/1", expect: ["Overview"] }],
  ...extra,
});
const options = ["1-table", "2-cards"].map((id) => ({ question: "sites", id, file: `${id}.tsx`, fields: { label: id, note: id }, states: ["default"] }));
const round = (one) => roundFrames({ slug: "x", map: { questions: [one] }, built: [one], options, capabilities: { slot: true } });

test("a screen that exists always comes with its original, and every option's switch flips to it", () => {
  const { explorations, reference } = round(question());
  assert.equal(showsToday(question()), true);
  assert.deepEqual(reference.screens.map((one) => one.id), ["sites-today"]);
  assert.equal(explorations[0].original, "sites-today");
  for (const screen of explorations[0].screens.filter((one) => !one.context)) assert.equal(screen.redesigns, "sites-today", screen.id);
  assert.match(mapText({ title: "T", questions: [{ ...question(), asked: "a", cases: [] }] }), /photographed as it is today: each option's switch flips to it/);
  assert.equal(round(question({ today: null, slot: undefined })).reference.screens.length, 0, "a new screen has no original");
  assert.equal(showsToday(question({ today: { route: "/", app: "original" } })), false, "another app's original only when asked");
  assert.equal(showsToday(question({ today: { route: "/", app: "original" }, compare: true })), true);
});

test("on the web every frame is a whole page unless the question asks for the first screen", () => {
  const all = (one) => {
    const { explorations, reference } = round(one);
    return [...explorations.flatMap((group) => group.screens), ...reference.screens];
  };
  const whole = all(question());
  assert.equal(whole.length, 4, "two options, a context screen and the Today frame");
  assert.ok(whole.every((frame) => frame.fullPage === true), JSON.stringify(whole.map((frame) => [frame.id, frame.fullPage])));
  assert.ok(all(question({ screenful: true })).every((frame) => !frame.fullPage), "screenful: every frame one screen");
  const phone = all(question({ device: "phone" }));
  assert.ok(phone.every((frame) => frame.device === "phone" || frame.context), JSON.stringify(phone.map((frame) => [frame.id, frame.device])));
  assert.ok(phone.every((frame) => frame.fullPage === true), "a web page at phone size is a whole page too");
});

test("a picture shorter than its page fails, one line per frame, unless the question is screenful", () => {
  const one = question();
  const { explorations, reference } = round(one);
  const shots = [
    { screenId: "sites-1-table", h: 400, pageH: 609 },
    { screenId: "sites-2-cards", h: 608, pageH: 608 },
    { screenId: "sites-today", h: 581, pageH: 582 },
    { screenId: "elsewhere", h: 100, pageH: 900 },
  ];
  assert.deepEqual(cutPageLines({ explorations, reference, built: [one], shots }), [
    'the frame sites-1-table cuts the page: it shows 400 px of 609 px; an exploration shows the whole page unless the reviewer asked for the first screen ("screenful": true on the question)',
  ]);
  const screenful = question({ screenful: true });
  const asked = round(screenful);
  assert.deepEqual(cutPageLines({ ...asked, built: [screenful], shots }), [], "the reviewer asked for the first screen");
});

test("an option's label says what it does in two to six plain words of its own plan", () => {
  const plan = ["The title with one muted line under it that says what the list holds", "A globe icon leads the title"];
  assert.equal(labelProblem("Described", plan), `the label "Described" is one word: ${LABEL_HINT}`);
  assert.equal(labelProblem("Live Map", plan), `the label "Live Map" uses none of the words of its own plan: ${LABEL_HINT}`);
  assert.match(labelProblem("A very long label made of far too many words", plan), /more than the six a label holds/);
  assert.equal(labelProblem("Title with a description line", ["adds a muted description line"]), null);
  assert.equal(labelProblem("Globe icon before the title", plan), null);
  assert.equal(labelProblem("Map first, after Shopify", ["the map comes first, the list under it"]), null, "a reference may follow the plain words");
  assert.match(LABEL_HINT, /name what it does, for example "Map first" or "Activity as a table"; a coined name tells the reviewer nothing/);
});
