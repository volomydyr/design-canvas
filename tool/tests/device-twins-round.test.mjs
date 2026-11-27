/**
 * The device shortcuts of an exploration drawn at two device sizes: the round writes one question per device (`roundFrames`),
 * and the canvas finds the same option in the same state on the other device by itself (`twinPlan` in core/types.ts), from the
 * address the round gives each frame. This holds the round's addresses and the canvas's reading of them together.
 *
 *   node --test tool/tests/device-twins-round.test.mjs
 *
 * What these tests prove:
 *   - a desktop question and a phone question with the same option files link each option's state to the same state on the
 *     other device, both ways, and a state drawn on one device only has no shortcut;
 *   - the real screens around the options link when they are the same page in the same state, and today's frames (the
 *     originals behind the switch) never do;
 *   - a page's two folds on a foldable phone are one device: the desktop frame jumps to the unfolded one, and the folds never
 *     link to each other.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { allScreens, twinPlan } from "../../core/types.ts";
import { roundFrames } from "../explore-map.mjs";

const question = (id, extra = {}) => ({
  id,
  surface: id === "trips" ? "Trip List" : `Trip List ${id}`,
  title: "How Should the Trips Read?",
  note: "Every trip is one long row today",
  asked: "make the trips easy to scan",
  options: 2,
  plan: [{ answers: "Cards" }, { answers: "Rows" }],
  compare: true,
  standalone: true,
  today: { route: "/trips", expect: ["Trips"] },
  context: [{ id: "home", label: "Home", route: "/", expect: ["Home"], after: "start" }],
  reuse: [],
  allStates: true,
  states: [
    { id: "default", label: "Trips Listed", new: true },
    { id: "empty", label: "No Trips", new: true },
  ],
  cases: [],
  ...extra,
});
const optionsOf = (questionId, states = ["default", "empty"]) => [
  { question: questionId, id: "1-cards", file: `design-canvas/project/explore/trips/${questionId}/1-cards.tsx`, states, fields: { label: "Cards", note: "One card per trip" } },
  { question: questionId, id: "2-rows", file: `design-canvas/project/explore/trips/${questionId}/2-rows.tsx`, states, fields: { label: "Rows", note: "One row per trip" } },
];
const declarationOf = (round) => ({
  title: "Trips",
  note: "n",
  viewport: { w: 1440, h: 900 },
  frameScale: 0.8,
  flows: [...(round.reference?.screens?.length ? [round.reference] : [])],
  explorations: round.explorations,
});
const twinsOf = (declaration) => {
  const { twins } = twinPlan(allScreens(declaration));
  return (id) => (twins.get(id) ?? []).map((one) => one.id);
};

test("the same option in the same state on the desktop and the phone: each jumps to the other, and a state drawn on one device has none", () => {
  const map = { canvas: "trips", title: "Trips", note: "n", questions: [question("trips"), question("trips-phone", { device: "phone", states: [{ id: "default", label: "Trips Listed", new: true }] })] };
  const options = [...optionsOf("trips"), ...optionsOf("trips-phone", ["default"])];
  const round = roundFrames({ slug: "trips", map, built: map.questions, options });
  const frames = round.explorations.flatMap((one) => one.screens);
  const desktop = frames.filter((one) => !one.device && !one.context);
  const phone = frames.filter((one) => one.device === "phone" && !one.context);
  assert.ok(desktop.length >= 4 && phone.length >= 2, "both devices drew their options");
  const twins = twinsOf(declarationOf(round));
  const cardsDesktop = desktop.find((one) => one.route.includes("/1-cards?state=default"));
  const cardsPhone = phone.find((one) => one.route.includes("/1-cards?state=default"));
  const rowsDesktop = desktop.find((one) => one.route.includes("/2-rows?state=default"));
  const rowsPhone = phone.find((one) => one.route.includes("/2-rows?state=default"));
  assert.deepEqual(twins(cardsDesktop.id), [cardsPhone.id]);
  assert.deepEqual(twins(cardsPhone.id), [cardsDesktop.id]);
  assert.deepEqual(twins(rowsDesktop.id), [rowsPhone.id]);
  /* The empty state was drawn on the desktop only: no shortcut, never one to the listed state. */
  const emptyDesktop = desktop.find((one) => one.route.includes("/1-cards?state=empty"));
  assert.deepEqual(twins(emptyDesktop.id), []);
  /* The real screen around the options is the same page in the same state on both devices. */
  const homeDesktop = frames.find((one) => one.context && !one.device);
  const homePhone = frames.find((one) => one.context && one.device === "phone");
  assert.deepEqual(twins(homeDesktop.id), [homePhone.id]);
  /* Today's frames are the originals behind the switch: drawn on no tab of their own, never a shortcut. */
  for (const today of round.reference?.screens ?? []) assert.deepEqual(twins(today.id), []);
});

test("a foldable phone's two folds are one device: the desktop frame jumps to the unfolded fold, and the folds do not link", () => {
  const map = {
    canvas: "trips",
    title: "Trips",
    note: "n",
    questions: [
      question("trips", { context: [] }),
      question("trips-unfolded", { device: "phone", fold: "unfolded", surface: "Trip List, Unfolded", context: [] }),
      question("trips-folded", { device: "phone", fold: "folded", surface: "Trip List, Folded", context: [] }),
    ],
  };
  const options = [...optionsOf("trips"), ...optionsOf("trips-unfolded"), ...optionsOf("trips-folded")];
  const round = roundFrames({ slug: "trips", map, built: map.questions, options });
  const frames = round.explorations.flatMap((one) => one.screens);
  const at = (fold, option, state) => frames.find((one) => (one.fold ?? null) === fold && one.route.includes(`/${option}?state=${state}`));
  const plan = twinPlan(allScreens(declarationOf(round)));
  const twins = (id) => (plan.twins.get(id) ?? []).map((one) => one.id);
  assert.deepEqual(twins(at(null, "1-cards", "default").id), [at("unfolded", "1-cards", "default").id]);
  assert.deepEqual(twins(at("folded", "1-cards", "default").id), [at(null, "1-cards", "default").id]);
  assert.deepEqual(twins(at("unfolded", "1-cards", "default").id), [at(null, "1-cards", "default").id]);
  assert.deepEqual(plan.notes, [], "two folds of one state are not two candidates to choose between");
});
