/**
 * A one-page app's User Flows split by journey (`page-canvases.mjs`): the explorer's one page of 233 states and 265 presses (the demo
 * budget app, `fixtures/one-page/ledger-explored.json`) becomes one flow per journey instead of one tall diagram:
 *   - each tab, each door beside the tabs and the first run is a journey, named in the app's words; one over 20 screens splits at
 *     its next branching press, sheets of one title opened side by side staying one journey;
 *   - every screen sits in one journey; a journey that starts from a screen of another one shows that screen again (`repeats`,
 *     drawn in the flows only), so every press the explorer recorded is an arrow of some flow, with its origin;
 *   - versions of a page no press leads to (loading, empty, failed) stay in Grouped Screens, out of the journeys;
 *   - nothing changes for a run that is no one-page app.
 * The app has a main navigation, so it is one canvas per place it leads, read here as one (`one-page-union.mjs`): a press between
 * two canvases is drawn on each side as an arrow to or from that canvas's boundary card, and a frame one template's other
 * instance stood for (`collapseTemplates`) is on no canvas.
 *
 *   node --test tool/tests/flows-one-page.test.mjs
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { branchOrder, onePage, pageCanvases } from "../page-canvases.mjs";
import { arrowsOf, canvasOfIds, cardSlug, drawnAs, keptScreens, unionOf } from "./one-page-union.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const RUN = JSON.parse(readFileSync(path.join(HERE, "fixtures", "one-page", "ledger-explored.json"), "utf8"));
const MOST = 20;

/* A one-page app with a main navigation: one canvas per place it leads, read as one (`one-page-union.mjs`). */
const canvasOf = (run = RUN) => {
  const { canvases, explored } = unionOf(run);
  assert.ok(canvases.length > 1, "one canvas per place the navigation leads");
  return { explored, canvases };
};
/* A run that is no one-page app: one canvas a page, as before. */
const pageCanvasOf = (run) => {
  const canvases = pageCanvases(structuredClone(run), { taken: ["design-system", "product"] });
  assert.equal(canvases.length, 1);
  return canvases[0];
};
const original = RUN.flows[0];
/* One template with other data is shown once (`collapseTemplates`): the screens the canvases keep. */
const ids = new Set(keptScreens(RUN).map((one) => one.id));

test("a one-page app's flows are its journeys: several, each named in the app's words, none of them a tall column", () => {
  const { explored, canvases } = canvasOf();
  const flows = explored.flows.filter((flow) => !flow.groupedOnly);
  const titles = flows.map((flow) => flow.title);
  assert.ok(flows.length >= 8, `one flow per journey: ${titles.join(" | ")}`);
  /* The page at rest's canvas keeps the page's address and flow id; each other canvas's first journey takes its own. */
  for (const canvas of canvases)
    assert.equal(canvas.explored.flows.find((flow) => !flow.groupedOnly)?.id, `page-${canvas.slug}`, `the first journey of ${canvas.slug} carries its canvas's flow id`);
  assert.equal(canvases.find((canvas) => canvas.slug === "home")?.explored.flows.find((flow) => !flow.groupedOnly)?.id, "page-home", "the first journey keeps the page's flow id");
  assert.equal(new Set(explored.flows.map((flow) => flow.id)).size, explored.flows.length, "flow ids are unique");
  assert.equal(new Set(titles).size, titles.length, `journey names are unique: ${titles.join(" | ")}`);
  for (const name of ["Budget", "History", "Trends", "Settings", "Spend", "First run"]) assert.ok(titles.includes(name), `a journey named "${name}": ${titles.join(" | ")}`);
  for (const title of titles) {
    assert.ok(!/(^|[^$\d.,])\d+$/.test(title), `no counter in a journey's name: "${title}"`);
    assert.ok(title.split(" ").length <= 6, `a short name: "${title}"`);
  }
  for (const flow of flows) {
    const own = flow.screens.filter((one) => !one.repeats && !one.explain);
    assert.ok(own.length <= MOST, `"${flow.title}" holds ${own.length} screens: over ${MOST} it splits at its next branching press`);
    assert.ok(flow.screens.length <= MOST + 8, `"${flow.title}" draws ${flow.screens.length} frames`);
  }
});

test("every screen sits in exactly one journey; a journey's way in shows the screen it starts from again, in the flows only", () => {
  const { explored } = canvasOf();
  const seen = new Map();
  for (const flow of explored.flows)
    for (const one of flow.screens) {
      if (one.repeats || one.explain) continue;
      assert.ok(!seen.has(one.id), `${one.id} is in "${seen.get(one.id)}" and "${flow.title}"`);
      seen.set(one.id, flow.title);
    }
  assert.deepEqual([...ids].filter((id) => !seen.has(id)), [], "no screen is left out");
  assert.deepEqual([...seen.keys()].filter((id) => !ids.has(id)), [], "and none is made up");
  const repeats = explored.flows.flatMap((flow) => flow.screens.filter((one) => one.repeats));
  assert.ok(repeats.length > 0);
  for (const one of repeats) {
    assert.ok(ids.has(one.repeats), `${one.id} repeats a screen of the page`);
    assert.equal(one.flowOnly, true, `${one.id} is drawn in the flows only, never twice in Grouped Screens`);
    const of = original.screens.find((screen) => screen.id === one.repeats);
    assert.deepEqual([one.steps, one.device, one.route], [of.steps, of.device, of.route], `${one.id} shows the very same screen`);
    assert.ok(!ids.has(one.id), `${one.id} has an id of its own`);
    if (of.device) assert.ok(one.id.endsWith(`--${of.device}`), `${one.id} ends as its device's ids do`);
  }
  const allIds = explored.flows.flatMap((flow) => flow.screens.map((one) => one.id));
  assert.ok(!explored.flows.some((flow) => !flow.groupedOnly && flow.screens.some((one) => !one.device)), "the phone-only notice of the desktop is no journey");
  assert.equal(new Set(allIds).size, allIds.length, "every frame id is unique on the canvas");
});

/**
 * Where each recorded press is drawn: as itself, or, inside a run of one key pressed again and again (a code typed digit by digit),
 * as the run's one arrow from its first screen to its last, whose screens between are compared in Grouped Screens only.
 */
const CLOSING_TAPS = new Set(["home-october-in-short--phone>home-trends-2--phone"]);
/*
 * Across canvases, a press that crosses two is drawn from its screen to the card of the canvas it lands in and from the card of
 * the canvas it comes from to its screen (`drawnAs`); `crosses` says so. Presses with an end that one template's other instance
 * stood for are gone with it.
 */
const pressesDrawn = (canvases, run = RUN) => {
  const page = run.flows[0];
  const kept = new Set(keptScreens(run).map((one) => one.id));
  const drawn = arrowsOf(canvases);
  const where = canvasOfIds(canvases);
  const between = new Set(canvases.flatMap((canvas) => canvas.explored.flows.filter((flow) => flow.groupedOnly).flatMap((flow) => flow.screens.map((one) => one.id))));
  return page.edges
    .filter((edge) => kept.has(edge.from) && kept.has(edge.to))
    .map((edge) => {
      /* The tap that closes a story reads "Close" (flows-story-close). */
      const label = CLOSING_TAPS.has(`${edge.from}>${edge.to}`) ? "Close" : edge.label;
      const found = drawnAs(drawn, where, edge, label);
      const typed = found.length === 0 && (between.has(edge.from) || between.has(edge.to)) ? drawn.filter((one) => /^Types \d+ digits$/.test(one.label)) : [];
      return { edge, found, typed, crosses: where.get(edge.from) !== where.get(edge.to) };
    });
};

/*
 * The presses recorded onto a look-alike of the frame they land on (another entry's category list, a History selection after a
 * Save, a new category with its type already pressed): drawn nowhere, since the frame is not what they show (flows-leftovers).
 */
const LOOK_ALIKE = new Set([
  "home-entry-5--phone>home-gifts-2--phone",
  "home-entry-7--phone>home-gifts-2--phone",
  "home-entry-6--phone>home-health-12-60--phone",
  "home-entry-10--phone>home-1-selected-5--phone",
  "home-categories-2--phone>home-goal-apartment-car-wedding--phone",
]);
const LOOK_ALIKE_2 = new Set(["home-entry--phone>home-1-selected--phone", "home-categories-2--phone>home-goal-apartment-car-wedding--phone"]);

test("every press the explorer recorded is an arrow of some journey, with its origin; a journey's arrows stay inside it", () => {
  const { explored, canvases } = canvasOf();
  const all = pressesDrawn(canvases);
  for (const { edge, found, typed, crosses } of all) {
    if (typed.length > 0) continue;
    if (LOOK_ALIKE.has(`${edge.from}>${edge.to}`)) {
      assert.equal(found.length, 0, `${edge.from} → ${edge.to} (${edge.label}) lands on a look-alike: drawn nowhere`);
      continue;
    }
    /* Within one canvas once; across two, on each side of the boundary that canvas draws. */
    assert.ok(crosses ? found.length >= 1 : found.length === 1, `${edge.from} → ${edge.to} (${edge.label}) is drawn ${found.length} times`);
    for (const one of found.filter((arrow) => arrow.from === edge.from)) assert.equal(one.origin, edge.origin, "with the control it starts at, so its press highlight shows");
  }
  /* No arrow is drawn that the explorer did not record: each one draws a recorded press, a typed run or a story's Close. */
  const where = canvasOfIds(canvases);
  const recorded = original.edges.map((edge) => ({ ...edge, label: CLOSING_TAPS.has(`${edge.from}>${edge.to}`) ? "Close" : edge.label }));
  for (const arrow of arrowsOf(canvases)) {
    if (/^Types \d+ digits$/.test(arrow.label)) continue;
    assert.ok(recorded.some((edge) => !LOOK_ALIKE.has(`${edge.from}>${edge.to}`) && drawnAs([arrow], where, edge, edge.label).length === 1), `"${arrow.flow}" draws ${arrow.ends.map((end) => end.id ?? `card ${end.card}`).join(" → ")} (${arrow.label}), which no press recorded`);
  }
  for (const flow of explored.flows) {
    const here = new Set(flow.screens.map((one) => one.id));
    for (const edge of flow.edges) assert.ok(here.has(edge.from) && here.has(edge.to), `"${flow.title}": ${edge.from} → ${edge.to} leaves its journey`);
    if (!flow.groupedOnly && flow.screens.length > 1) {
      /* A journey is a chain: every frame in it is reached from where it starts. */
      /* It starts where nothing leads in, or at a boundary card: the way in from another canvas, which may be its way out too. */
      const reached = new Set(flow.screens.filter((one) => cardSlug(one) || !flow.edges.some((edge) => edge.to === one.id)).map((one) => one.id));
      for (let grew = true; grew; ) {
        grew = false;
        for (const edge of flow.edges) if (reached.has(edge.from) && !reached.has(edge.to)) grew = reached.add(edge.to) && true;
      }
      assert.equal(reached.size, flow.screens.length, `"${flow.title}" is one chain from its start`);
      /* Past where it begins (its own first screens, the screens its way in comes from), every frame is reached by a press in it. */
      const unentered = flow.screens.filter((one) => !one.repeats && !one.explain && !flow.edges.some((edge) => edge.to === one.id));
      assert.ok(unentered.length <= 1, `"${flow.title}": ${unentered.map((one) => one.label).join(" | ")} sit without the press that leads to them`);
    }
  }
});

test("versions of a page no press leads to stay in Grouped Screens, not in a journey", () => {
  const run = structuredClone(RUN);
  const page = run.flows[0];
  const rest = page.screens.find((one) => one.id === "home--phone");
  page.screens.push({ ...rest, id: "home-empty--phone", label: "Ledger empty", note: "When the budget is empty", network: [{ route: "/api/budget", body: [] }], appName: undefined });
  page.edges.push({ from: "home--phone", to: "home-empty--phone", label: "When the budget is empty" });
  const { explored } = canvasOf(run);
  const holding = explored.flows.filter((flow) => flow.screens.some((one) => one.id === "home-empty--phone"));
  assert.equal(holding.length, 1);
  assert.equal(holding[0].groupedOnly, true, `the empty version is a set to compare, not a journey step: "${holding[0].title}"`);
  assert.ok(!explored.flows.some((flow) => !flow.groupedOnly && flow.edges.some((edge) => edge.to === "home-empty--phone")));
});

test("Grouped Screens keeps every screen in its section; the repeats are not drawn there", () => {
  const { explored } = canvasOf();
  const kinds = new Set(explored.kinds.map((one) => one.id));
  /* A boundary card is drawn at the end of the section that leads to it (core/graph-layout.ts), never a section's own frame. */
  const screens = explored.flows.flatMap((flow) => flow.screens).filter((one) => !one.explain);
  for (const one of screens) assert.ok(kinds.has(one.kind), `${one.id} is in a declared section`);
  assert.equal(screens.filter((one) => !one.flowOnly).length, ids.size);
});

test("a run that is no one-page app keeps its one flow per page", () => {
  const run = structuredClone(RUN);
  for (const one of run.flows[0].screens) delete one.appName;
  const { explored } = pageCanvasOf(run);
  assert.equal(explored.flows.length, 1);
  assert.equal(explored.flows[0].screens.length, original.screens.length);
  assert.equal(explored.flows[0].edges.length, original.edges.length);
});

/* ------------------------------------------------------------------ the User Flows board (core/graph-layout.ts) */

/** A core file, bundled with the skill's own esbuild and imported, so the test needs no TypeScript runner. */
const core = async (file) => {
  const { mkdtempSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { pathToFileURL } = await import("node:url");
  const { build } = await import("esbuild");
  const out = path.join(mkdtempSync(path.join(tmpdir(), "flows-one-page-")), file.replace(/\.tsx?$/, ".mjs"));
  await build({ entryPoints: [path.join(HERE, "..", "..", "core", file)], bundle: true, format: "esm", platform: "node", outfile: out, logLevel: "silent", jsx: "automatic" });
  return import(pathToFileURL(out).href);
};
const declarationOf = (explored) => ({ title: "Ledger", note: "", viewport: { w: 1440, h: 900 }, devices: explored.devices, frameScale: 0.8, kinds: explored.kinds, flows: explored.flows });
const phoneOnly = (declaration) => ({ ...declaration, flows: declaration.flows.map((flow) => ({ ...flow, screens: flow.screens.filter((one) => one.device === "phone") })).filter((flow) => flow.screens.length > 0) });
const overlap = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

test("the journeys are stacked down the board in their order, each a band of its own starting at the left, as every flow is", async () => {
  const { layoutFlows, FLOW_GAP } = await core("graph-layout.ts");
  /* Each canvas is a board of its own. */
  for (const { explored } of canvasOf().canvases) {
    const journeys = explored.flows.filter((flow) => !flow.groupedOnly);
    assert.ok(journeys.every((flow) => flow.journey === true), "every journey says it is one");
    const layout = layoutFlows(phoneOnly(declarationOf(explored)));
    const { groups } = layout;
    assert.deepEqual(groups.map((group) => group.title), journeys.filter((flow) => flow.screens.some((one) => one.device === "phone")).map((flow) => flow.title), "in the journeys' own order");
    for (const [n, group] of groups.entries()) {
      assert.equal(group.box.x, groups[0].box.x, `"${group.title}" starts at the left edge like the others`);
      if (n > 0) assert.equal(Math.round(group.box.y), Math.round(groups[n - 1].box.y + groups[n - 1].box.h + FLOW_GAP), `"${group.title}" sits one flow gap under "${groups[n - 1].title}"`);
      for (const node of group.nodes) assert.ok(node.y >= group.box.y && node.y + node.h <= group.box.y + group.box.h + 1, `${node.screen.id} sits inside "${group.title}"`);
      /* How many frames tall: bands of frames stacked one under another. A boundary card is shorter than a frame and centered on
         its row, so a row is told by overlap, never by an equal top. */
      let rows = 0;
      let bottom = -Infinity;
      for (const node of [...group.nodes].sort((a, b) => a.y - b.y)) {
        if (node.y >= bottom) rows += 1;
        bottom = node.y >= bottom ? node.y + node.h : Math.max(bottom, node.y + node.h);
      }
      assert.ok(rows <= 7, `"${group.title}" stands ${rows} frames tall: a fan of presses that tall splits into journeys of its own`);
    }
    assert.deepEqual(layout.problems, [], "every arrow is routed");
  }
});

test("a journey lists a frame that leads on to more frames first, so the diagram gives it the middle rows", async () => {
  /* A fan: the root opens four sheets; the third opens two more, the fourth one more. */
  const frame = (id) => ({ id, label: id, note: "n", kind: "K", device: "phone" });
  const screens = ["root", "a", "b", "c", "d", "c1", "c2", "d1"].map(frame);
  const edges = [
    { from: "root", to: "a", label: "Presses A" },
    { from: "root", to: "b", label: "Presses B" },
    { from: "root", to: "c", label: "Presses C" },
    { from: "root", to: "d", label: "Presses D" },
    { from: "c", to: "c1", label: "Presses One" },
    { from: "c", to: "c2", label: "Presses Two" },
    { from: "d", to: "d1", label: "Presses Three" },
  ];
  assert.deepEqual(branchOrder(screens, edges).map((one) => one.id), ["root", "c", "d", "a", "b", "c1", "c2", "d1"], "more screens past it first, ties in their order");
  /* A loop back to the start counts each frame once. */
  assert.deepEqual(branchOrder(screens.slice(0, 2), [{ from: "root", to: "a" }, { from: "a", to: "root" }]).map((one) => one.id), ["root", "a"]);
  /* Drawn, the branch that goes on sits beside its press and the fan stands no taller than its screens need. */
  const { layoutFlows } = await core("graph-layout.ts");
  const height = (list) => {
    const layout = layoutFlows({ title: "T", note: "", viewport: { w: 1440, h: 900 }, devices: { phone: { w: 402, h: 874 } }, frameScale: 0.8, flows: [{ id: "f", title: "F", note: "n", journey: true, screens: list, edges }] });
    return new Set(layout.groups[0].nodes.map((node) => Math.round(node.y))).size;
  };
  const worst = ["root", "a", "b", "d", "c", "d1", "c1", "c2"].map(frame);
  assert.equal(height(worst), 5, "listed with the forking branch last, the fan stands a row taller");
  assert.equal(height(branchOrder(worst, edges)), 4);
  /* And every flow of the demo app's canvases comes out in this order. */
  for (const flow of canvasOf().explored.flows.filter((one) => !one.groupedOnly)) assert.deepEqual(flow.screens.map((one) => one.id), branchOrder(flow.screens, flow.edges).map((one) => one.id), flow.title);
});

test("flows that are no journeys are stacked down the board as before", async () => {
  const { layoutFlows } = await core("graph-layout.ts");
  const run = structuredClone(RUN);
  for (const one of run.flows[0].screens) delete one.appName;
  const single = declarationOf(pageCanvasOf(run).explored);
  const again = single.flows[0].screens.slice(0, 3).map((one) => ({ ...one, id: `${one.id}-again` }));
  /* One press between two of its phone frames: a flow with no edges is a set to compare, drawn in no flow (`isJourney`). */
  const [from, to] = again.filter((one) => one.device === "phone");
  const twice = { ...single, flows: [single.flows[0], { ...single.flows[0], id: "again", screens: again, edges: [{ from: from.id, to: to.id, label: "Presses Next" }] }] };
  const layout = layoutFlows(phoneOnly(twice));
  assert.equal(layout.groups.length, 2);
  assert.equal(layout.groups[0].box.x, layout.groups[1].box.x, "one above the other");
  assert.ok(layout.groups[1].box.y > layout.groups[0].box.y + layout.groups[0].box.h);
});

/* ------------------------------------------------------------------ one picture for a screen and its repeats (dump-screens.mjs) */

test("a screen and the frames that show it again measure the same arrows, so one picture serves them all", async () => {
  const { project } = await import("../dump-screens.mjs");
  const { explored } = canvasOf();
  const served = project(declarationOf(explored)).screens;
  const byId = new Map(served.map((one) => [one.id, one]));
  const key = (list) => JSON.stringify([...list].map((one) => `${one.to}|${one.origin}`).sort());
  const repeats = served.filter((one) => one.repeats);
  assert.ok(repeats.length > 0);
  for (const one of repeats) {
    const of = byId.get(one.repeats);
    assert.equal(key(one.origins), key(of.origins), `${one.id} measures what ${of.id} measures`);
    const drawn = explored.flows.flatMap((flow) => flow.edges).filter((edge) => (edge.from === of.id || byId.get(edge.from)?.repeats === of.id) && edge.origin);
    assert.equal(key(one.origins), key(drawn), `${of.id}: every arrow drawn from it or from a frame showing it again`);
  }
  /* A screen nobody shows again keeps its own flow's arrows, in their order, as before. */
  const plain = served.find((one) => !one.repeats && !repeats.some((other) => other.repeats === one.id) && one.origins.length > 1);
  const flow = explored.flows.find((one) => one.screens.some((screen) => screen.id === plain.id));
  assert.deepEqual(plain.origins, flow.edges.filter((edge) => edge.from === plain.id && edge.origin).map((edge) => ({ to: edge.to, origin: edge.origin })));
});

/* ------------------------------------------------------------------ round two: the slide 13 run (a fresh explore of the demo app) */

const RUN2 = JSON.parse(readFileSync(path.join(HERE, "fixtures", "one-page", "ledger-explored-2.json"), "utf8"));
const canvas2 = () => canvasOf(RUN2);
const flowOf = (explored, id) => explored.flows.find((flow) => flow.screens.some((one) => one.id === id && !one.repeats));
const labelIn = (explored, id) => explored.flows.flatMap((flow) => flow.screens).find((one) => one.id === id && !one.repeats)?.label;

test("a frame is named by the press that leads to it now, never by the press that first found it", () => {
  const { explored } = canvas2();
  /*
   * Both frames are one entry's sheet among several, shown once on the canvas (one template), so their names are read where the
   * organizer makes them (`onePage`): the journeys' long name, and the frame's own, state first.
   */
  const page = RUN2.flows[0];
  const laid = onePage(page.screens, page.screens.find((one) => one.appName)?.appName, page.edges);
  const names = (id) => {
    const at = page.screens.findIndex((one) => one.id === id);
    return [laid.journeyLabels[at], laid.labels[at]];
  };
  /* Its steps press the Eating out entry's category, though the explorer first met this look through Subscriptions. */
  assert.deepEqual(names("home-subscriptions-2--phone"), ["Entry, Eating out pressed", "Eating out pressed"]);
  /* Its steps open the Rent payment from Rent's History, though the explorer first met it through Change date. */
  assert.deepEqual(names("home-entry-5--phone"), ["Entry, Rent", "Rent"]);
  for (const flow of explored.flows)
    for (const edge of flow.edges) {
      const to = flow.screens.find((one) => one.id === edge.to);
      const from = flow.screens.find((one) => one.id === edge.from);
      if (to.repeats || to.explain || from.explain || !/^Presses /.test(edge.label)) continue;
      const step = Object.values(to.steps.at(-1) ?? {})[0];
      /* An arrow from the screen the frame's own steps come through says the very press its steps make. */
      const parentSteps = JSON.stringify(to.steps.slice(0, -1));
      if (typeof step === "string" && !step.startsWith("css=") && JSON.stringify(from.steps) === parentSteps) assert.ok(edge.label.replace(/^Presses /, "").startsWith(step) || step.startsWith(edge.label.replace(/^Presses /, "")), `${edge.from} → ${edge.to}: "${edge.label}" for the step "${step}"`);
    }
});

test("a press is drawn in the journey where it is made; the screen before is shown again only as a journey's way in", () => {
  const { explored } = canvas2();
  for (const flow of explored.flows)
    for (const edge of flow.edges) {
      const from = flow.screens.find((one) => one.id === edge.from);
      const to = flow.screens.find((one) => one.id === edge.to);
      if (from.repeats) assert.ok(!to.repeats && !flow.edges.some((other) => other.to === edge.to && other !== edge && !flow.screens.find((one) => one.id === other.from).repeats), `"${flow.title}": ${edge.from} leads in to ${edge.to}, which is no place the journey begins`);
    }
  /* Each category's edit saves in its own journey: the shared result is shown again there, its name naming no one category. */
  const result = "home-save--phone";
  const into = RUN2.flows[0].edges.filter((edge) => edge.to === result);
  assert.ok(into.length >= 3);
  for (const edge of into) {
    const flow = flowOf(explored, edge.from);
    assert.ok(flow.edges.some((one) => one.from === edge.from && flow.screens.find((s) => s.id === one.to)?.repeats === result || (one.from === edge.from && one.to === result)), `${edge.from}'s Save is drawn in "${flow.title}"`);
  }
  /* Named state first in its section (Budget): what was done, never the section's name again. */
  assert.equal(labelIn(explored, result), "Success, save");
  /* A message a save shows is the Budget's, in its messages part when the section is split by state family. */
  assert.match(flowOf(explored, result)?.screens.find((one) => one.id === result)?.kind ?? "", /^Budget(?:: messages)?$/);
  /* The first run starts at its own first screen; erasing leads into it from Settings. */
  const firstRun = explored.flows.find((flow) => flow.title === "First run");
  assert.ok(!firstRun.screens.some((one) => one.repeats && /Erase/.test(one.label)), firstRun.screens.map((one) => one.label).join(" | "));
});

test("a code typed key by key is one step: its first and last screens, one arrow saying what was typed", () => {
  const { explored } = canvas2();
  const flow = flowOf(explored, "home-create-a-password--phone");
  const typed = flow.edges.filter((edge) => /^Types \d+ digits$/.test(edge.label));
  assert.ok(typed.length >= 2, flow.edges.map((edge) => edge.label).join(" | "));
  for (let at = 1; at < flow.edges.length; at += 1) {
    const chained = flow.edges.filter((edge) => edge.label === "Presses 1" && flow.edges.some((next) => next.from === edge.to && next.label === "Presses 1"));
    assert.deepEqual(chained.map((edge) => `${edge.from} → ${edge.to}`), [], "no row of one key, frame after frame");
  }
  const between = explored.flows.filter((one) => one.groupedOnly).flatMap((one) => one.screens.map((screen) => screen.id));
  assert.ok(between.includes("home-1-6--phone"), "the screens between stay in Grouped Screens");
  for (const { edge, found, typed: run, crosses } of pressesDrawn(canvas2().canvases, RUN2)) {
    const drawnOk = LOOK_ALIKE_2.has(`${edge.from}>${edge.to}`) ? found.length === 0 : crosses ? found.length >= 1 : found.length === 1;
    assert.ok(drawnOk || run.length > 0, `${edge.from} → ${edge.to} (${edge.label}) is drawn ${found.length} times`);
  }
});

test("a phone-only app opens on the phone: its desktop notice is compared in Grouped Screens, never a journey", async () => {
  const { explored } = canvas2();
  const desktop = explored.flows.filter((flow) => flow.screens.some((one) => !one.device));
  assert.ok(desktop.length > 0 && desktop.every((flow) => flow.groupedOnly), desktop.map((flow) => flow.title).join(" | "));
  const { openingDevice } = await core("types.ts");
  assert.equal(openingDevice(declarationOf(explored)), "phone");
  /* Even with a journey on the desktop, the phone holds most of the screens, so it opens there. */
  const run = structuredClone(RUN);
  for (const one of run.flows[0].screens) delete one.appName;
  assert.equal(openingDevice(declarationOf(pageCanvasOf(run).explored)), "phone");
  /* A canvas whose screens are mostly on the desktop opens on the desktop. */
  const desktopMost = declarationOf(explored);
  desktopMost.flows = [...desktopMost.flows, { id: "desk", title: "Desk", note: "n", edges: [], screens: Array.from({ length: 400 }, (_, at) => ({ id: `desk-${at}`, label: `Desk ${at}`, note: "n", route: "/", kind: "Pages" })) }];
  assert.equal(openingDevice(desktopMost), "desktop");
  /* The check reads the canvas on the device it opens on, by the same rule, over the screens the canvas serves. */
  const { openingDevice: checked } = await import("../check-canvas.mjs");
  const { allScreens } = await core("types.ts");
  const served = allScreens(declarationOf(explored)).map(({ screen, view }) => ({ ...screen, view }));
  assert.equal(checked(served), "phone");
});
