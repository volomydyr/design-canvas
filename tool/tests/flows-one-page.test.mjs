/**
 * A one-page app's User Flows split by journey (`page-canvases.mjs`): the explorer's one page of 233 states and 265 presses (the demo
 * budget app, `fixtures/one-page/ledger-explored.json`) becomes one flow per journey instead of one tall diagram:
 *   - each tab, each door beside the tabs and the first run is a journey, named in the app's words; one over 20 screens splits at
 *     its next branching press, sheets of one title opened side by side staying one journey;
 *   - every screen sits in one journey; a journey that starts from a screen of another one shows that screen again (`repeats`,
 *     drawn in the flows only), so every press the explorer recorded is an arrow of some flow, with its origin;
 *   - versions of a page no press leads to (loading, empty, failed) stay in Grouped Screens, out of the journeys;
 *   - nothing changes for a run that is no one-page app.
 *
 *   node --test tool/tests/flows-one-page.test.mjs
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { pageCanvases } from "../page-canvases.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const RUN = JSON.parse(readFileSync(path.join(HERE, "fixtures", "one-page", "ledger-explored.json"), "utf8"));
const MOST = 20;

const canvasOf = (run = RUN) => {
  const canvases = pageCanvases(structuredClone(run), { taken: ["design-system", "product"] });
  assert.equal(canvases.length, 1);
  return canvases[0];
};
const original = RUN.flows[0];
const ids = new Set(original.screens.map((one) => one.id));

test("a one-page app's flows are its journeys: several, each named in the app's words, none of them a tall column", () => {
  const { explored } = canvasOf();
  const flows = explored.flows.filter((flow) => !flow.groupedOnly);
  const titles = flows.map((flow) => flow.title);
  assert.ok(flows.length >= 8, `one flow per journey: ${titles.join(" | ")}`);
  assert.equal(flows[0].id, "page-home", "the first journey keeps the page's flow id");
  assert.equal(new Set(explored.flows.map((flow) => flow.id)).size, explored.flows.length, "flow ids are unique");
  assert.equal(new Set(titles).size, titles.length, `journey names are unique: ${titles.join(" | ")}`);
  for (const name of ["Budget", "History", "Trends", "Settings", "Spend", "First run"]) assert.ok(titles.includes(name), `a journey named "${name}": ${titles.join(" | ")}`);
  for (const title of titles) {
    assert.ok(!/(^|[^$\d.,])\d+$/.test(title), `no counter in a journey's name: "${title}"`);
    assert.ok(title.split(" ").length <= 6, `a short name: "${title}"`);
  }
  for (const flow of flows) {
    const own = flow.screens.filter((one) => !one.repeats);
    assert.ok(own.length <= MOST, `"${flow.title}" holds ${own.length} screens: over ${MOST} it splits at its next branching press`);
    assert.ok(flow.screens.length <= MOST + 8, `"${flow.title}" draws ${flow.screens.length} frames`);
  }
});

test("every screen sits in exactly one journey; a journey's way in shows the screen it starts from again, in the flows only", () => {
  const { explored } = canvasOf();
  const seen = new Map();
  for (const flow of explored.flows)
    for (const one of flow.screens) {
      if (one.repeats) continue;
      assert.ok(!seen.has(one.id), `${one.id} is in "${seen.get(one.id)}" and "${flow.title}"`);
      seen.set(one.id, flow.title);
    }
  assert.deepEqual([...ids].filter((id) => !seen.has(id)), [], "no screen is left out");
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
const pressesDrawn = (explored, run = RUN) => {
  const page = run.flows[0];
  const repeatOf = new Map(explored.flows.flatMap((flow) => flow.screens.filter((one) => one.repeats).map((one) => [one.id, one.repeats])));
  const drawn = explored.flows.flatMap((flow) => flow.edges.map((edge) => ({ ...edge, flow, from: repeatOf.get(edge.from) ?? edge.from, to: repeatOf.get(edge.to) ?? edge.to })));
  const between = new Set(explored.flows.filter((flow) => flow.groupedOnly).flatMap((flow) => flow.screens.map((one) => one.id)));
  return page.edges.map((edge) => {
    /* The tap that closes a story reads "Close" (flows-story-close). */
    const label = CLOSING_TAPS.has(`${edge.from}>${edge.to}`) ? "Close" : edge.label;
    const found = drawn.filter((one) => one.to === edge.to && one.from === edge.from && one.label === label);
    const typed = found.length === 0 && (between.has(edge.from) || between.has(edge.to)) ? drawn.filter((one) => /^Types \d+ digits$/.test(one.label)) : [];
    return { edge, found, typed };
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
  const { explored } = canvasOf();
  const all = pressesDrawn(explored);
  for (const { edge, found, typed } of all) {
    if (typed.length > 0) continue;
    if (LOOK_ALIKE.has(`${edge.from}>${edge.to}`)) {
      assert.equal(found.length, 0, `${edge.from} → ${edge.to} (${edge.label}) lands on a look-alike: drawn nowhere`);
      continue;
    }
    assert.equal(found.length, 1, `${edge.from} → ${edge.to} (${edge.label}) is drawn ${found.length} times`);
    assert.equal(found[0].origin, edge.origin, "with the control it starts at, so its press highlight shows");
  }
  const runs = all.filter((one) => one.typed.length > 0).length;
  const drawnCount = explored.flows.reduce((sum, flow) => sum + flow.edges.length, 0);
  assert.equal(drawnCount, original.edges.length - runs - LOOK_ALIKE.size + explored.flows.flatMap((flow) => flow.edges).filter((edge) => /^Types \d+ digits$/.test(edge.label)).length, "no arrow is drawn that the explorer did not record");
  for (const flow of explored.flows) {
    const here = new Set(flow.screens.map((one) => one.id));
    for (const edge of flow.edges) assert.ok(here.has(edge.from) && here.has(edge.to), `"${flow.title}": ${edge.from} → ${edge.to} leaves its journey`);
    if (!flow.groupedOnly && flow.screens.length > 1) {
      /* A journey is a chain: every frame in it is reached from where it starts. */
      const reached = new Set(flow.screens.filter((one) => !flow.edges.some((edge) => edge.to === one.id)).map((one) => one.id));
      for (let grew = true; grew; ) {
        grew = false;
        for (const edge of flow.edges) if (reached.has(edge.from) && !reached.has(edge.to)) grew = reached.add(edge.to) && true;
      }
      assert.equal(reached.size, flow.screens.length, `"${flow.title}" is one chain from its start`);
      /* Past where it begins (its own first screens, the screens its way in comes from), every frame is reached by a press in it. */
      const unentered = flow.screens.filter((one) => !one.repeats && !flow.edges.some((edge) => edge.to === one.id));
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
  const screens = explored.flows.flatMap((flow) => flow.screens);
  for (const one of screens) assert.ok(kinds.has(one.kind), `${one.id} is in a declared section`);
  assert.equal(screens.filter((one) => !one.flowOnly).length, original.screens.length);
});

test("a run that is no one-page app keeps its one flow per page", () => {
  const run = structuredClone(RUN);
  for (const one of run.flows[0].screens) delete one.appName;
  const { explored } = canvasOf(run);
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
  const { explored } = canvasOf();
  const journeys = explored.flows.filter((flow) => !flow.groupedOnly);
  assert.ok(journeys.every((flow) => flow.journey === true), "every journey says it is one");
  const layout = layoutFlows(phoneOnly(declarationOf(explored)));
  const { groups } = layout;
  assert.deepEqual(groups.map((group) => group.title), journeys.filter((flow) => flow.screens.some((one) => one.device === "phone")).map((flow) => flow.title), "in the journeys' own order");
  for (const [n, group] of groups.entries()) {
    assert.equal(group.box.x, groups[0].box.x, `"${group.title}" starts at the left edge like the others`);
    if (n > 0) assert.equal(Math.round(group.box.y), Math.round(groups[n - 1].box.y + groups[n - 1].box.h + FLOW_GAP), `"${group.title}" sits one flow gap under "${groups[n - 1].title}"`);
    for (const node of group.nodes) assert.ok(node.y >= group.box.y && node.y + node.h <= group.box.y + group.box.h + 1, `${node.screen.id} sits inside "${group.title}"`);
    const rows = new Set(group.nodes.map((node) => Math.round(node.y))).size;
    assert.ok(rows <= 7, `"${group.title}" stands ${rows} frames tall: a fan of presses that tall splits into journeys of its own`);
  }
  assert.deepEqual(layout.problems, [], "every arrow is routed");
});

test("flows that are no journeys are stacked down the board as before", async () => {
  const { layoutFlows } = await core("graph-layout.ts");
  const run = structuredClone(RUN);
  for (const one of run.flows[0].screens) delete one.appName;
  const single = declarationOf(canvasOf(run).explored);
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
  /* Its steps press the Eating out entry's category, though the explorer first met this look through Subscriptions. */
  assert.equal(labelIn(explored, "home-subscriptions-2--phone"), "Entry, Eating out pressed");
  /* Its steps open the Rent payment from Rent's History, though the explorer first met it through Change date. */
  assert.equal(labelIn(explored, "home-entry-5--phone"), "Entry, Rent");
  for (const flow of explored.flows)
    for (const edge of flow.edges) {
      const to = flow.screens.find((one) => one.id === edge.to);
      if (to.repeats || !/^Presses /.test(edge.label)) continue;
      const step = Object.values(to.steps.at(-1) ?? {})[0];
      /* An arrow from the screen the frame's own steps come through says the very press its steps make. */
      const parentSteps = JSON.stringify(to.steps.slice(0, -1));
      const from = flow.screens.find((one) => one.id === edge.from);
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
  assert.equal(labelIn(explored, result), "Budget, after Save");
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
  for (const { edge, found, typed: run } of pressesDrawn(explored, RUN2))
    assert.ok(found.length === (LOOK_ALIKE_2.has(`${edge.from}>${edge.to}`) ? 0 : 1) || run.length > 0, `${edge.from} → ${edge.to} (${edge.label}) is drawn ${found.length} times`);
});

test("a phone-only app opens on the phone: its desktop notice is compared in Grouped Screens, never a journey", async () => {
  const { explored } = canvas2();
  const desktop = explored.flows.filter((flow) => flow.screens.some((one) => !one.device));
  assert.ok(desktop.length > 0 && desktop.every((flow) => flow.groupedOnly), desktop.map((flow) => flow.title).join(" | "));
  const { openingDevice } = await core("types.ts");
  assert.equal(openingDevice(declarationOf(explored)), "phone");
  /* A canvas whose desktop has journeys opens on the desktop, as before. */
  const run = structuredClone(RUN);
  for (const one of run.flows[0].screens) delete one.appName;
  assert.equal(openingDevice(declarationOf(canvasOf(run).explored)), "desktop");
  /* The check reads the canvas on the device it opens on, by the same rule, over the screens the canvas serves. */
  const { openingDevice: checked } = await import("../check-canvas.mjs");
  const { allScreens } = await core("types.ts");
  const served = allScreens(declarationOf(explored)).map(({ screen, view }) => ({ ...screen, view }));
  assert.equal(checked(served), "phone");
});
