/**
 * Several stories of one template (a recap per finished period: July, August, September and Q3 wrapped) are shown once
 * (`collapseTemplates` in page-canvases.mjs), but an arrow never joins two stories: a press drawn from one story's card leads to a
 * state reached through that same story, so the capture finds the control the arrow starts from on that card. The fixture is
 * the explorer's own output for a one-page budget app (`fixtures/one-page/stories-four-periods.json`): Q3's story holds a card
 * with Raise and Keep buttons that the monthly stories lack.
 *
 *   node --test tool/tests/story-templates-cross.test.mjs
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { collapseTemplates } from "../page-canvases.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const RUN = JSON.parse(readFileSync(path.join(HERE, "fixtures", "one-page", "stories-four-periods.json"), "utf8"));
const screens = RUN.flows.flatMap((flow) => flow.screens);
const edges = RUN.flows.flatMap((flow) => flow.edges);
const byId = new Map(screens.map((one) => [one.id, one]));
/** The press that opened a state's story, or null outside one. */
const storyOf = (one) => (one.steps ?? []).map((step) => String(Object.values(step)[0])).find((name) => / wrapped\b/.test(name)) ?? null;

test("the fixture's own arrows stay inside one story each", () => {
  for (const edge of edges) {
    const [from, to] = [byId.get(edge.from), byId.get(edge.to)];
    if (storyOf(from) && storyOf(to)) assert.equal(storyOf(from), storyOf(to), `${edge.from} -> ${edge.to}`);
  }
});

test("stories of one template are shown once, and no drawn arrow joins two stories", () => {
  const out = collapseTemplates(screens, edges);
  assert.ok(out.screens.length < screens.length, "the alike stories are shown once");
  const crossing = out.edges.filter((edge) => {
    const [from, to] = [byId.get(edge.from), byId.get(edge.to)];
    return storyOf(from) && storyOf(to) && storyOf(from) !== storyOf(to) && (edge.origin ?? "").includes("button");
  });
  assert.deepEqual(
    crossing.map((edge) => `${edge.from} -> ${edge.to}`),
    [],
    "a button's arrow starts on the card of the story that holds the button",
  );
  /* No state is drawn in another's place when their own controls lead to different states: every drawn state's button arrows
     are its own, as the explorer recorded them. */
  const drawn = new Set(out.screens.map((one) => one.id));
  const buttonArrows = (list, id) =>
    list
      .filter((edge) => edge.from === id && (edge.origin ?? "").includes("button") && drawn.has(edge.to))
      .map((edge) => edge.to)
      .sort();
  for (const id of drawn) assert.deepEqual(buttonArrows(out.edges, id), buttonArrows(edges, id), `${id} draws only the button arrows it holds`);
  /* Q3's card with Raise and Keep shows what no monthly story shows: it stays, and its buttons start from it. */
  const raise = out.edges.find((edge) => edge.to === "home-raise-to-45-a-month--phone");
  assert.ok(raise, "the Raise arrow is drawn");
  assert.equal(storyOf(byId.get(raise.from)), "Q3 wrapped, not watched yet", `Raise is drawn from ${raise.from}`);
});
