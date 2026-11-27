/**
 * A question's today may come from another app: the original product a redesign replaces, served on its own address and named
 * in design-canvas/settings.json `apps`.
 *
 *   node --test tool/tests/today-app.test.mjs
 *
 * What these tests prove:
 *   - `today.app` reaches the Today frame, so the capture photographs it on that app (`frameBase` gives that app's address), and
 *     the option frames stay on the project's own app.
 *   - Two questions on the same route, one of them on another app, get two Today frames, never one shared picture.
 *   - The map check refuses an app the settings do not name, a name that is not one, a question that is not `standalone`, and a
 *     `slot` (the options cannot be drawn inside another app's screen); a whole question passes.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { project as served } from "../dump-screens.mjs";
import { mapProblems, mapText, roundFrames, todayFrame } from "../explore-map.mjs";
import { frameBase } from "../project-settings.mjs";

const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
const write = (root, file, text) => {
  mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  writeFileSync(path.join(root, file), text);
};

const ORIGINAL = "http://localhost:3101";

/** A web project whose settings name a second app, the original product. */
function projectWithApps(apps = { original: ORIGINAL }) {
  const root = mkdtempSync(path.join(tmpdir(), "today-app-"));
  made.push(root);
  write(root, "package.json", JSON.stringify({ name: "trips", private: true, dependencies: { next: "15.0.0" } }));
  write(root, "design-canvas/settings.json", JSON.stringify({ appUrl: "http://localhost:3100", apps }));
  return root;
}

const question = (extra = {}) => ({
  id: "trip-list",
  surface: "The Trips Page",
  title: "How Are Trips Listed?",
  note: "Today the trips sit in one long table",
  asked: "show the trips another way",
  options: 1,
  plan: [{ answers: "Trips grouped by month, each a card" }],
  compare: true,
  standalone: true,
  today: { app: "original", route: "/trips", expect: ["Trips"] },
  reuse: [],
  states: [{ id: "default", label: "Trips Listed", new: true }],
  cases: [],
  ...extra,
});
const map = (...questions) => ({ canvas: "trips", title: "Trips", note: "How trips are listed", questions });
const option = (questionId) => ({
  question: questionId,
  id: "1-cards",
  file: `design-canvas/project/explore/trips/${questionId}/1-cards.tsx`,
  states: ["default"],
  fields: { label: "Cards", note: "A card per trip" },
});

test("today's app reaches the Today frame, and the capture takes that frame on the app the settings name", () => {
  assert.deepEqual(todayFrame({ app: "original", route: "/trips", expect: ["Trips"] }), { route: "/trips", app: "original", expect: ["Trips"] });
  assert.equal(todayFrame({ route: "/trips" }).app, undefined, "no app: the project's own");
  const one = map(question());
  const { explorations, reference } = roundFrames({ slug: "trips", map: one, built: one.questions, options: [option("trip-list")] });
  const [today] = reference.screens;
  assert.equal(today.id, "trip-list-today");
  assert.equal(today.app, "original", "the Today frame is taken from the original app");
  assert.ok(explorations[0].screens.every((screen) => screen.app === undefined), "the options are drawn in the project's own app");
  /* The served shape the capture reads, and the address it photographs each frame at. */
  const declaration = { title: "Trips", viewport: { w: 1440, h: 900 }, flows: [reference], explorations };
  const settings = { apps: { original: ORIGINAL } };
  const screens = served(declaration).screens;
  assert.equal(frameBase(screens.find((screen) => screen.id === "trip-list-today"), { base: "http://localhost:3100", settings }), ORIGINAL);
  assert.equal(frameBase(screens.find((screen) => screen.id === "trip-list-1-cards"), { base: "http://localhost:3100", settings }), "http://localhost:3100");
});

test("the same route on another app is another Today frame", () => {
  const both = map(question(), question({ id: "trip-list-now", surface: "The Trips Page Now", today: { route: "/trips", expect: ["Trips"] } }));
  const { explorations, reference } = roundFrames({ slug: "trips", map: both, built: both.questions, options: [option("trip-list"), option("trip-list-now")] });
  assert.deepEqual(
    reference.screens.map((screen) => [screen.id, screen.app ?? null]),
    [
      ["trip-list-today", "original"],
      ["trip-list-now-today", null],
    ],
  );
  assert.deepEqual(explorations.map((one) => one.original), ["trip-list-today", "trip-list-now-today"]);
});

test("the map check refuses an app the settings do not name, a question that is not standalone, and a slot", () => {
  const root = projectWithApps();
  assert.deepEqual(mapProblems(map(question()), { root, slug: "trips" }), [], "a whole question passes");
  const unknown = mapProblems(map(question({ today: { app: "legacy", route: "/trips" } })), { root, slug: "trips" }).join("\n");
  assert.match(unknown, /today "app" is "legacy", which design-canvas\/settings\.json does not name: add "apps": \{ "legacy": "http:\/\/localhost:<its port>" \}/);
  assert.match(unknown, /it names: original/);
  const badName = mapProblems(map(question({ today: { app: "Original App", route: "/trips" } })), { root, slug: "trips" }).join("\n");
  assert.match(badName, /today "app" names an app of design-canvas\/settings\.json "apps"/);
  const inScreen = mapProblems(map(question({ standalone: undefined })), { root, slug: "trips" }).join("\n");
  assert.match(inScreen, /today "app" puts today's surface in another app, so its options sit on a page of their own: "standalone": true/);
  const slotted = mapProblems(map(question({ slot: "app/trips/page.tsx:3" })), { root, slug: "trips" }).join("\n");
  assert.match(slotted, /"slot" is an element of this project's screen, and today's surface is in the app "original": take the slot out/);
  /* A project whose settings name no other app. */
  const bare = projectWithApps({});
  assert.match(mapProblems(map(question()), { root: bare, slug: "trips" }).join("\n"), /which design-canvas\/settings\.json does not name/);
  /* The apps may be given to the check directly. */
  assert.deepEqual(mapProblems(map(question()), { root: bare, slug: "trips", apps: { original: ORIGINAL } }), []);
});

test("the plan in chat says which app today's surface is taken from", () => {
  assert.match(mapText(map(question())), /Original: \/trips on the app "original", the options on a page of their own/);
});
