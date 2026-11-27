/**
 * The slot capability as `adapterFor` (tool/platforms/index.mjs) answers it for one project: an adapter may give `slot` as a
 * function of the project, asked once when the adapter is read, so every caller sees a plain true or false. It proves:
 *
 *   - an Android app built with Views only cannot slot (the in-app part is written in Compose), so a question inside its screen
 *     is refused in the platform's own words and its options get a screen of their own; a Compose app keeps the slot
 *   - a function slot in an adapter file is asked with { root, found, settings } and its answer is a boolean; a plain value is
 *     kept as given, and a project with no adapter file reads as before
 *
 *   node --test tool/tests/slot-capability.test.mjs
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { mapProblems, slottedIn } from "../explore-map.mjs";
import { adapterFor } from "../platforms/index.mjs";

const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
function scratch(prefix = "slot-capability-") {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), prefix)));
  made.push(dir);
  return dir;
}
function project(files) {
  const root = path.join(scratch(), "repo");
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    writeFileSync(path.join(root, rel), text);
  }
  mkdirSync(path.join(root, "design-canvas", "project"), { recursive: true });
  return root;
}

const SCREEN = "app/src/main/java/com/example/trips/TripsScreen.kt";
const SCREEN_TEXT = "package com.example.trips\n\nfun tripsHeader() {\n  header()\n}\n";
const viewsApp = () =>
  project({
    "settings.gradle": "include ':app'\n",
    "app/build.gradle": "plugins { id 'com.android.application' }\nandroid { namespace 'com.example.trips' }\n",
    [SCREEN]: SCREEN_TEXT,
  });
const composeApp = () =>
  project({
    "settings.gradle.kts": 'include(":app")\n',
    "app/build.gradle.kts":
      'plugins { id("com.android.application"); id("org.jetbrains.kotlin.plugin.compose") }\nandroid { namespace = "com.example.trips"\n  buildFeatures { compose = true } }\n',
    [SCREEN]: SCREEN_TEXT,
  });

const question = {
  id: "header",
  surface: "The Trips Header",
  title: "How Does the Header Read?",
  note: "Today the header is one line",
  asked: "make the header easier to scan",
  options: 2,
  plan: [{ answers: "Two lines" }, { answers: "A summary card" }],
  reuse: [],
  states: [{ id: "default", label: "Header Shown", new: true }],
  cases: [],
  today: { route: "/trips" },
  slot: `${SCREEN}:4`,
};
const mapOf = () => ({ canvas: "trips", title: "Trips", note: "The trips header", questions: [question] });

test("an Android app built with Views only cannot slot; a Compose app can", async () => {
  const views = await adapterFor(viewsApp(), { settings: null });
  assert.equal(views.platform, "android");
  assert.equal(views.capabilities.slot, false, "no Compose, no part inside the app");
  const compose = await adapterFor(composeApp(), { settings: null });
  assert.equal(compose.capabilities.slot, true);
  assert.equal(slottedIn(question, views), false, "a Views app's options get a screen of their own");
  assert.equal(slottedIn(question, compose), true);
});

test("a question inside a Views app's screen is refused in the platform's words; a Compose app's is checked as a slot", async () => {
  const viewsRoot = viewsApp();
  const views = await adapterFor(viewsRoot, { settings: null });
  assert.match(mapProblems(mapOf(), { root: viewsRoot, slug: "trips", adapter: views }).join("\n"), /an option is built inside an Android screen only by hand for now/);
  const composeRoot = composeApp();
  const compose = await adapterFor(composeRoot, { settings: null });
  const problems = mapProblems(mapOf(), { root: composeRoot, slug: "trips", adapter: compose }).join("\n");
  assert.doesNotMatch(problems, /only by hand/, problems);
});

test("a function slot in an adapter file is asked with the project once and read as a boolean; a plain value stays as given", async () => {
  const dir = scratch("slot-capability-adapters-");
  writeFileSync(
    path.join(dir, "android.mjs"),
    'export const capabilities = { slot: ({ root, found, settings }) => (found.platform === "android" && settings?.yes === 1 ? root : "") };\n',
  );
  const root = viewsApp();
  const yes = await adapterFor(root, { dir, settings: { yes: 1 } });
  assert.equal(yes.capabilities.slot, true, "a truthy answer is true");
  const no = await adapterFor(root, { dir, settings: {} });
  assert.equal(no.capabilities.slot, false, "a falsy answer is false");
  const plainDir = scratch("slot-capability-plain-");
  writeFileSync(path.join(plainDir, "android.mjs"), "export const capabilities = { slot: true };\n");
  assert.equal((await adapterFor(root, { dir: plainDir, settings: null })).capabilities.slot, true);
  const none = await adapterFor(root, { dir: scratch("slot-capability-none-"), settings: null });
  assert.equal(none.file, null);
  assert.equal(none.capabilities.slot, false, "no adapter file: a phone app's default, as before");
  const next = project({ "package.json": JSON.stringify({ name: "web", private: true, dependencies: { next: "16.0.0" } }), "app/page.tsx": "export default function Page() {\n  return <main />;\n}\n" });
  const web = await adapterFor(next, { settings: null });
  assert.equal(web.file, null, "Next never has an adapter file");
  assert.equal(web.capabilities.slot, true, "Next slots as today");
});
