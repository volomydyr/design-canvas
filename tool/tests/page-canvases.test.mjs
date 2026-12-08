/**
 * One canvas per page: the explorer's output taken apart by the page each state records (`page-canvases.mjs`, used by snap).
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { pageCanvases, pageName } from "../page-canvases.mjs";

const screen = (id, route, label, extra = {}) => ({ id, label, route, kind: "whatever", steps: [], expect: [], ...extra });

/* A run that met two pages, as the explorer writes it: one flow per page, single-state pages together under "Pages". */
const twoPages = {
  generatedAt: "2026-10-30T00:00:00.000Z",
  appUrl: "http://localhost:3057",
  pages: ["/media", "/home", "/settings"],
  kinds: [{ id: "Media Library" }, { id: "Welcome back" }, { id: "Pages" }],
  flows: [
    {
      id: "page-media",
      title: "Media Library",
      screens: [
        screen("media", "/media", "Media Library"),
        screen("media-menu", "/media", "Sort", { steps: [{ click: "Sort" }] }),
        screen("media-empty", "/media", "Media Library empty", { network: [{}] }),
      ],
      edges: [
        { from: "media", to: "media-menu", label: "Sort" },
        { from: "media", to: "media-empty", label: "When there is nothing" },
      ],
    },
    {
      id: "page-home",
      title: "Welcome back",
      screens: [screen("home", "/home", "Welcome back"), screen("home-empty", "/home", "Welcome back empty", { network: [{}] })],
      edges: [{ from: "home", to: "home-empty", label: "When there is nothing" }],
      groupedOnly: true,
    },
    { id: "pages", title: "Pages", screens: [screen("settings", "/settings", "Settings", { kind: "Pages", soloKind: true })], edges: [], groupedOnly: true },
  ],
};

test("a run over several pages becomes one canvas per page, in the order the explorer met them", () => {
  const canvases = pageCanvases(twoPages);
  assert.deepEqual(canvases.map((one) => [one.slug, one.title, one.route]), [
    ["media-library", "Media Library", "/media"],
    ["home", "Home", "/home"],
    ["settings", "Settings", "/settings"],
  ]);
  for (const one of canvases) {
    assert.deepEqual(one.explored.pages, [one.route], "each canvas holds its own page only");
    assert.equal(one.explored.flows.length, 1);
    assert.ok(one.explored.flows[0].screens.every((state) => state.route === one.route && state.kind === one.title), "every state is of its page, in its page's section");
    assert.deepEqual(one.explored.kinds.map((kind) => kind.id), [one.title]);
  }
});

test("presses stay with their page; a page whose states differ only by data is a set to compare; a one-state page stands alone", () => {
  const [media, home, settings] = pageCanvases(twoPages);
  assert.equal(media.explored.flows[0].edges.length, 2);
  assert.equal(media.explored.flows[0].groupedOnly, undefined);
  assert.deepEqual(home.explored.flows[0].edges, []);
  assert.equal(home.explored.flows[0].groupedOnly, true);
  assert.equal(settings.explored.flows[0].screens[0].soloKind, true);
  assert.equal(media.explored.flows[0].screens.some((one) => one.soloKind), false);
});

test("a page is named as the app names it, never by its data or a greeting", () => {
  assert.equal(pageName("/media", "Media Library"), "Media Library", "the heading says what the address says");
  assert.equal(pageName("/settings/api-keys", "API keys"), "API keys", "the heading's own casing");
  assert.equal(pageName("/", "Welcome back"), "Home", "a greeting is not the page's name");
  assert.equal(pageName("/home", "Welcome back"), "Home");
  assert.equal(pageName("/websites/33333333-0000-4000-8000-000000000001", "Docs Portal"), "Website", "an address ending in data names one item");
  assert.equal(pageName("/boards/7a1c2d3e-0000-4000-8000-0000000b0a4d", "Weekly overview"), "Board");
  assert.equal(pageName("/categories/12345", ""), "Category");
  assert.equal(pageName("/websites/33333333-0000-4000-8000-000000000001/events", "Docs Portal"), "Events");
});

test("pages with one name take the words before it in their address until they differ", () => {
  const run = {
    flows: [
      { id: "a", screens: [screen("a", "/admin/teams", "Teams")], edges: [] },
      { id: "b", screens: [screen("b", "/settings/teams", "Teams")], edges: [] },
      { id: "c", screens: [screen("c", "/websites/33333333-0000-4000-8000-000000000001/settings", "Docs Portal")], edges: [] },
      { id: "d", screens: [screen("d", "/teams/22222222-0000-4000-8000-000000000001/websites/33333333-0000-4000-8000-000000000002/settings", "Docs Portal")], edges: [] },
    ],
  };
  assert.deepEqual(pageCanvases(run).map((one) => one.title), ["Admin Teams", "Settings Teams", "Websites Settings", "Teams Websites Settings"]);
});

test("a taken name is never a page's; one page explored under a name the person gave keeps that name", () => {
  const run = { flows: [{ id: "x", screens: [screen("x", "/design-system", "Design System")], edges: [] }] };
  assert.equal(pageCanvases(run, { taken: ["design-system"] })[0].slug, "design-system-2");
  const media = { flows: [twoPages.flows[0]] };
  const [one] = pageCanvases(media, { taken: ["design-system", "camera"], single: "camera" });
  assert.equal(one.slug, "camera");
  assert.equal(one.title, "Media Library");
  /* A name given for several pages names none of them: each page is its own canvas. */
  assert.ok(pageCanvases(twoPages, { taken: ["camera"], single: "camera" }).every((page) => page.slug !== "camera"));
});

test("a section holds versions of one thing: the page, one surface shown twice or more, and sets of the surfaces shown once", () => {
  const run = {
    flows: [
      {
        id: "page-media",
        screens: [
          screen("media", "/media", "Media Library", { stateKind: "page" }),
          screen("media-empty", "/media", "Media Library empty", { stateKind: "page", network: [{}] }),
          screen("media-selected", "/media", "1 selected", { stateKind: "selection", steps: [{ click: "Select" }] }),
          screen("media-filters", "/media", "Filters", { stateKind: "menu", surface: "Filters", steps: [{ click: "Filters" }] }),
          screen("media-creator", "/media", "Creator", { stateKind: "menu", surface: "Filters", steps: [{ click: "Filters" }, { click: "Creator" }] }),
          screen("media-sort", "/media", "Sort", { stateKind: "menu", surface: "Sort", steps: [{ click: "Sort" }] }),
          screen("media-upload", "/media", "Upload Media", { stateKind: "dialog", surface: "Upload Media", steps: [{ click: "Upload" }] }),
          screen("media-delete", "/media", "Delete", { stateKind: "dialog", surface: "Delete This Photo?", steps: [{ click: "Delete" }] }),
        ],
        edges: [],
      },
    ],
  };
  const [media] = pageCanvases(run);
  const kindOf = Object.fromEntries(media.explored.flows[0].screens.map((one) => [one.id, one.kind]));
  assert.deepEqual(kindOf, {
    media: "Media Library",
    "media-empty": "Media Library",
    "media-selected": "Media Library",
    "media-filters": "Filters",
    "media-creator": "Filters",
    "media-sort": "Menus",
    "media-upload": "Dialogs",
    "media-delete": "Dialogs",
  });
  assert.deepEqual(media.explored.kinds.map((kind) => kind.id), ["Media Library", "Filters", "Menus", "Dialogs"], "the page first, surfaces in their versions, the sets last");
  const solo = media.explored.flows[0].screens.filter((one) => one.soloKind).map((one) => one.id);
  assert.deepEqual(solo, ["media-sort"], "a set of one stands alone on purpose");
  assert.ok(media.explored.flows[0].screens.every((one) => !("stateKind" in one) && !("surface" in one)), "the explorer's notes stay out of the canvas");
});


test("a rerun naming a canvas the run already makes reruns that canvas in place, never a second one under <slug>-2", () => {
  /* The run's own file takes the named slug (`taken`), as `snap.mjs --canvas home` passes it. */
  const rerun = pageCanvases(twoPages, { taken: ["design-system", "home"], single: "home" });
  assert.deepEqual(rerun.map((one) => [one.slug, one.title, one.route]), [["home", "Home", "/home"]], "only the named canvas, under its own slug");
  assert.equal(rerun[0].order, pageCanvases(twoPages).find((one) => one.slug === "home").order, "in the place the whole run gives it");
  assert.ok(rerun[0].explored.flows[0].screens.every((state) => state.route === "/home"), "with its own page's states");
  /* Another page is never moved onto the named slug. */
  const media = pageCanvases(twoPages, { taken: ["design-system", "media-library"], single: "media-library" });
  assert.deepEqual(media.map((one) => one.slug), ["media-library"]);
  assert.ok(!pageCanvases(twoPages, { taken: ["design-system", "home"], single: "home" }).some((one) => /-2$/.test(one.slug)));
});
