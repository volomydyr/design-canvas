/**
 * A hash-routed page (`/#/settings`, a plain or Svelte app with no router package) is named and slugged after its own route or
 * heading, as a path-routed page is (tool/page-canvases.mjs `pageCanvases`), so two canvases of one app never share the app's
 * name. The explored output below is the one the explorer wrote for the plain web fixture (tool/tests/fixtures/web-plain/), trimmed
 * to what naming reads.
 *
 *   node --test tool/tests/hash-page-names.test.mjs
 *
 * HASH_NAMES_SKILL names another copy of the skill to read the same file from (to see the defect on a copy without the fix).
 */
import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";

import { SKILL } from "./skill-tools.mjs";

const UNDER_TEST = process.env.HASH_NAMES_SKILL ? path.resolve(process.env.HASH_NAMES_SKILL) : SKILL;
const load = () => import(pathToFileURL(path.join(UNDER_TEST, "tool", "page-canvases.mjs")).href);

const screen = (id, route, label, extra = {}) => ({ id, route, label, kind: label, steps: [], stateKind: "page", ...extra });
/** An app explored as one page holds it (the explorer names each page at rest after the app, `appName`). */
const explored = (routes) => ({
  flows: [
    {
      id: "page-home",
      title: "Pocket",
      screens: [
        screen("home", "/", "Pocket is made for phones", { appName: "Pocket" }),
        screen("home-bills--phone", "/", "Bills", { device: "phone", steps: [{ click: "Bills" }] }),
      ],
      edges: [{ from: "home", to: "home-bills--phone", label: "Bills" }],
    },
    { id: "pages", title: "Pages", screens: routes.map(([id, route, label]) => screen(id, route, label, { appName: "Pocket" })), edges: [] },
  ],
});

test("a hash-routed page is named and slugged after its own route, never the app's name", async () => {
  const { pageCanvases } = await load();
  const named = (input) => pageCanvases(input, { taken: ["design-system", "product"] }).map((one) => [one.slug, one.title]);
  assert.deepEqual(named(explored([["settings", "/#/settings", "Pocket is made for phones"]])), [["home", "Pocket"], ["settings", "Settings"]], "the plain app's two canvases");
  assert.deepEqual(named(explored([["help", "/#!/help-center", "Help center"]])), [["home", "Pocket"], ["help-center", "Help center"]], "a hashbang route, named by its heading when it says what the route says");
  assert.deepEqual(named(explored([["a", "/#/team/members", "November"], ["b", "/#/admin/members", "November"]])), [["home", "Pocket"], ["team-members", "Team Members"], ["admin-members", "Admin Members"]], "two of one name take the words before it");
});

test("a path-routed app's pages are named as before", async () => {
  const { pageCanvases } = await load();
  const input = {
    flows: [
      { id: "page-home", title: "Home", screens: [screen("home", "/", "November")], edges: [] },
      { id: "page-settings", title: "Settings", screens: [screen("settings", "/settings", "November")], edges: [] },
    ],
  };
  assert.deepEqual(pageCanvases(input, { taken: ["design-system", "product"] }).map((one) => [one.slug, one.title]), [["home", "Home"], ["settings", "Settings"]]);
});
