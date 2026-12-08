/**
 * A question map an earlier exploration left behind (no options written, or none drawn on the canvas) is a note with the retire
 * command on the same line, never a missing state (check-canvas.mjs `abandonedMaps`, `missingStateProblems` `skip`).
 *
 *   node --test tool/tests/check-r26-abandoned-map.test.mjs
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { abandonedMaps, missingStateProblems } from "../check-canvas.mjs";

const question = (id, extra = {}) => ({ id, surface: "Studio", title: "Studio Layout", states: [{ id: "full", label: "Full" }], today: null, ...extra });
const optionPage = (slug, q, o, s) => `/design-canvas/explore/${slug}/${q}/${o}?state=${s}`;
const command = (tool) => `node /skill/tool/${tool}`;

test("a map whose questions have no options written is a note naming the retire command, and fails nothing", () => {
  const maps = new Map([["studio", { questions: ["models", "edit-model", "add-model", "custom-model", "add-piece"].map((id) => question(id)) }]]);
  const optionsOf = () => [];
  const screens = [{ id: "home", route: "/media/studio" }];
  const shots = [{ screenId: "home" }];
  const abandoned = abandonedMaps({ screens, maps, optionsOf, canvas: "studio", command });
  assert.deepEqual([...abandoned.slugs], ["studio"]);
  assert.equal(abandoned.notes.length, 1);
  assert.match(abandoned.notes[0], /^question map studio is left from an earlier exploration: none of its 5 question\(s\) has an option written \(models, edit-model, add-model, custom-model, add-piece\)/);
  assert.match(abandoned.notes[0], /; retire it with node \/skill\/tool\/explore-map\.mjs --canvas studio --retire$/, "the command on the same line");
  assert.deepEqual(missingStateProblems({ screens, shots, maps, optionsOf, canvas: "studio", skip: abandoned.slugs }), []);
  assert.equal(missingStateProblems({ screens, shots, maps, optionsOf, canvas: "studio" }).length, 5, "without the skip, the rule is as before");
});

test("a map with options written and none drawn on the canvas is abandoned too", () => {
  const maps = new Map([["studio", { questions: [question("models")] }]]);
  const optionsOf = () => ["1-grid", "2-list"];
  const abandoned = abandonedMaps({ screens: [{ id: "home", route: "/media/studio" }], maps, optionsOf, canvas: "studio", command });
  assert.deepEqual([...abandoned.slugs], ["studio"]);
  assert.match(abandoned.notes[0], /options are written for models, and no frame of the canvas draws one of them/);
});

test("a live exploration is not abandoned: its missing options and states still fail", () => {
  const maps = new Map([["studio", { questions: [question("models"), question("later")] }]]);
  const optionsOf = (_, id) => ({ models: ["1-grid"], later: [] })[id];
  const screens = [{ id: "models-1-grid", route: optionPage("studio", "models", "1-grid", "full") }];
  const shots = [{ screenId: "models-1-grid" }];
  const abandoned = abandonedMaps({ screens, maps, optionsOf, canvas: "studio", command });
  assert.equal(abandoned.slugs.size, 0);
  assert.deepEqual(abandoned.notes, []);
  assert.deepEqual(missingStateProblems({ screens, shots, maps, optionsOf, canvas: "studio", skip: abandoned.slugs }), [
    "later: the map asks this question and it has no options yet, so nothing of it is on the canvas",
  ]);
});

test("a canvas with no map of its own, or another canvas's map, is never named abandoned", () => {
  const maps = new Map([["lab", { questions: [question("drawn")] }]]);
  const none = abandonedMaps({ screens: [], maps, optionsOf: () => [], canvas: "studio", command });
  assert.equal(none.slugs.size, 0);
  assert.deepEqual(none.notes, []);
});
