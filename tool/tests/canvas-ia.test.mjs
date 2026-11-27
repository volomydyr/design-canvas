/**
 * How an explored one-page app is organized: one canvas per place its navigation leads, sections that are one surface each,
 * frame names that say the state, and one template shown once (tool/page-canvases.mjs). Run on the phone budget app's
 * explored data (`fixtures/one-page/ledger-explored.json`) and on small made-up runs.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { collapseTemplates, pageCanvases } from "../page-canvases.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const RUN = JSON.parse(readFileSync(path.join(HERE, "fixtures", "one-page", "ledger-explored.json"), "utf8"));
const canvases = () => pageCanvases(structuredClone(RUN), { taken: ["design-system", "product"] });
const grouped = (canvas) => {
  const seen = new Set();
  return canvas.explored.flows.flatMap((flow) => flow.screens).filter((one) => !one.flowOnly && !one.explain && !seen.has(one.id) && seen.add(one.id));
};

test("an app with a navigation is one canvas per destination: first run, the tabs in order, then the doors", () => {
  const list = canvases();
  assert.deepEqual(
    list.map((one) => one.title),
    ["First run", "Budget", "History", "Trends", "Settings", "Spend"],
  );
  assert.equal(list.find((one) => one.title === "Budget").slug, "home", "the page at rest keeps the run's address");
  assert.equal(new Set(list.map((one) => one.slug)).size, list.length);
});

test("a journey that goes on in another canvas ends on a boundary card that opens it", () => {
  const list = canvases();
  const slugs = new Set(list.map((one) => one.slug));
  const cards = list.flatMap((one) => one.explored.flows.flatMap((flow) => flow.screens.filter((screen) => screen.explain).map((screen) => [one.slug, flow, screen])));
  assert.ok(cards.length > 0);
  for (const [slug, flow, card] of cards) {
    const target = card.explainKind.replace(/^canvas:/, "");
    assert.ok(slugs.has(target) && target !== slug, `${card.id} opens another canvas of the project`);
    assert.ok(!card.kind && !card.route, "a boundary card is no captured screen");
    assert.ok(flow.edges.some((edge) => edge.from === card.id || edge.to === card.id), "an arrow leads to or from it");
  }
  /* Erasing everything in Settings leads into the first run. */
  const settings = list.find((one) => one.title === "Settings");
  assert.ok(settings.explored.flows.some((flow) => flow.screens.some((screen) => screen.explainKind === "canvas:first-run")));
});

test("a section is one surface, never one screen, never cut by count", () => {
  for (const canvas of canvases()) {
    const screens = grouped(canvas);
    const size = new Map();
    for (const one of screens) size.set(`${one.device ?? "desktop"}|${one.kind}`, (size.get(`${one.device ?? "desktop"}|${one.kind}`) ?? 0) + 1);
    for (const [key, n] of size) {
      const [device, kind] = key.split("|");
      assert.ok(!/\d+ of \d+$/.test(kind), `no counted part: "${kind}"`);
      assert.ok(!/ (?:dialogs|menus)$/.test(kind), `no set of unlike surfaces: "${kind}"`);
      /* A device that shows the app's one page alone (a phone-only app's desktop) is the one exception. */
      if (device === "phone" && grouped(canvas).filter((one) => (one.device ?? "desktop") === "phone").length > 1) assert.ok(n >= 2, `"${kind}" in ${canvas.title} holds ${n} screen`);
    }
  }
});

test("frame names say the state, never the section's name again", () => {
  for (const canvas of canvases())
    for (const one of grouped(canvas)) {
      assert.ok(!one.label.startsWith(`${one.kind}, `), `"${one.label}" in "${one.kind}"`);
    }
  const budget = grouped(canvases().find((one) => one.title === "Budget")).filter((one) => one.kind === "Budget");
  assert.equal(budget.filter((one) => one.label === "Default").length, 1, "the page at rest is Default");
  const settings = grouped(canvases().find((one) => one.title === "Settings"));
  assert.ok(settings.some((one) => one.kind === "Create a password" && one.label === "Filled, 1 digit"));
  assert.ok(settings.some((one) => one.kind === "Hryvnia rate" && /^Error: could not get a rate/.test(one.label)));
});

test("a sheet shown once sits in the section of what it opened over, by its own title", () => {
  const settings = grouped(canvases().find((one) => one.title === "Settings"));
  const own = settings.filter((one) => one.kind === "Settings").map((one) => one.label);
  for (const title of ["Password", "Erase everything?", "Apple Pay"]) assert.ok(own.includes(title), `${title} in Settings: ${own.join(" | ")}`);
});

test("one feature with other data is shown once: the monthly stories are one section", () => {
  const trends = grouped(canvases().find((one) => one.title === "Trends"));
  const stories = [...new Set(trends.map((one) => one.kind))].filter((kind) => /wrapped/i.test(kind));
  /* One section named by the feature, no period in its name, each card once. */
  assert.deepEqual(stories, ["Wrapped"], stories.join(" | "));
  const cards = trends.filter((one) => one.kind === "Wrapped").map((one) => one.label);
  assert.equal(new Set(cards).size, cards.length, cards.join(" | "));
  assert.ok(cards.every((label) => !/^Card \d/.test(label)), cards.join(" | "));
});

test("collapseTemplates keeps an instance with a different layout and drops a same-layout one", () => {
  const page = { id: "p", steps: [], stateKind: "page", tab: "Home", expect: ["Home"] };
  const story = (id, month, lines) => ({ id, steps: [{ click: `${month} recap`, role: "button" }], stateKind: "dialog", surface: "Review", tab: "Home", expect: lines });
  const card = (of, id) => ({ id, steps: [...of.steps, { click: "Review", role: "dialog" }], stateKind: "dialog", surface: "Review", tab: "Home", expect: [`${id} words`, "$5"] });
  const july = story("july", "July", ["July stayed on budget", "$72"]);
  const august = story("august", "August", ["August went over the plan", "$18"]);
  const odd = story("odd", "Year", ["A whole year", "In short", "12 months", "$900"]);
  const screens = [page, july, card(july, "july-2"), august, card(august, "august-2"), odd];
  const edges = [{ from: "p", to: "july" }, { from: "p", to: "august" }, { from: "august", to: "august-2" }, { from: "p", to: "odd" }];
  const out = collapseTemplates(screens, edges);
  assert.deepEqual(out.screens.map((one) => one.id), ["p", "july", "july-2", "odd"]);
  assert.deepEqual(out.edges.map((edge) => edge.to), ["july", "odd"]);
});

test("collapseTemplates keeps a state only another instance shows", () => {
  const page = { id: "p", steps: [], stateKind: "page", tab: "Home", expect: ["Home"] };
  const sheet = (id, n) => ({ id, steps: [{ click: `css=#list > li:nth-of-type(${n})` }], stateKind: "dialog", surface: id, tab: "Home", expect: ["Edit", "$# left of $#".replace(/#/g, String(n))] });
  const a = sheet("Groceries", 1);
  const b = sheet("Rent", 2);
  const deleting = { id: "rent-delete", steps: [...b.steps, { click: "Delete", role: "button" }], stateKind: "dialog", surface: "Delete Rent?", tab: "Home", expect: ["This cannot be undone", "Delete"] };
  const out = collapseTemplates([page, a, b, deleting]);
  assert.deepEqual(out.screens.map((one) => one.id), ["p", "Groceries", "Rent", "rent-delete"], "the delete confirmation only Rent shows stays, with the way to it");
  const plain = collapseTemplates([page, a, b]);
  assert.deepEqual(plain.screens.map((one) => one.id), ["p", "Groceries"]);
});

test("one detail page per item is one template: the first one met stands for the others", () => {
  const screen = (id, route) => ({ id, route, label: "Website", steps: [] });
  const run = {
    flows: [
      { id: "a", screens: [screen("list", "/websites")], edges: [] },
      { id: "b", screens: [screen("one", "/websites/0b5c8a3e-1f2d-4c6b-9a7e-123456789abc")], edges: [] },
      { id: "c", screens: [screen("two", "/websites/7d9e1c2b-3a4f-4e5d-8b6c-abcdef012345")], edges: [] },
    ],
  };
  const list = pageCanvases(run, { taken: [] });
  assert.deepEqual(list.map((one) => one.route), ["/websites", "/websites/0b5c8a3e-1f2d-4c6b-9a7e-123456789abc"]);
});

test("an app that opens on a welcome still gives each door in its frame a canvas, reached from its first tab page", () => {
  const empty = JSON.parse(readFileSync(path.join(HERE, "fixtures", "one-page", "ledger-explored-empty-start.json"), "utf8"));
  const pages = pageCanvases(empty, { taken: ["design-system", "product"] });
  assert.deepEqual(
    pages.map((one) => one.title),
    ["First run", "Budget", "History", "Trends", "Settings", "Spend"],
    "a press on one tab's own page (an export on History) stays that tab's",
  );
});
