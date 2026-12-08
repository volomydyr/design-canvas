/**
 * A map whose only page is a step inside a flow (a choice inside a sheet, `today: null`, on a phone, a restructure) is planned
 * from directions.json without the home rule: its references are screens of its own role, they count toward the floor, and a
 * product look's own icon set listed in "sources" names its icon source. The home rule still holds for the app's opening page.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { directionPatternProblems, homePageOf, mainPageOf, planProblems } from "../explore-map.mjs";
import { run, temp, write } from "./directions-fixture.mjs";

const clone = (value) => JSON.parse(JSON.stringify(value));
const SLUG = "tasks";
const JOB = "pick the person a picture is made with, with that person's own outfit and background, or set up a custom person";

const MAP = {
  canvas: SLUG,
  title: "Studio",
  note: "The person step of a picture, adapted to the phone",
  kind: "restructure",
  round: 1,
  rounds: "all",
  questions: [
    {
      id: "people",
      surface: "Choose a Person",
      title: "Choose a Person",
      note: "Today's phone flow has a style list; the person grid is new here",
      pageKind: "input",
      job: JOB,
      content: "people to pose in a picture, with their outfits",
      asked: "two different patterns for the person step of a picture on the phone, inside the product's own look and its sheet patterns",
      cases: [{ case: "the custom card is first and picked when the step opens", states: ["default"] }],
      options: 2,
      device: "phone",
      today: null,
      reuse: [{ what: "The bottom sheet and its header", file: "src/components/Sheet.tsx" }],
      states: [{ id: "default", label: "Custom Person Picked", new: true }],
    },
  ],
};

const LOOK = {
  case: "product look",
  font: "Inter, the product's own typeface",
  icons: "the product's own icon set",
  illustrations: "the product's own images: its catalog photos of people, outfits and backgrounds",
  sources: [
    { what: "Inter", found: "https://rsms.me/inter/" },
    { what: "the app's own icon set", found: "https://example.com/app/src/components/icons" },
    { what: "the product's catalog photos", found: "https://example.com/app/public/catalog" },
  ],
};

const ref = (file, app, screen, takes) => ({ ref: `references/people/${file}`, of: `${app}, ${screen}`, kind: "input", job: `${JOB}; this screen: ${screen}`, page: "people", takes, content: "people and their outfits", lends: { what: "layout", part: app === "Framely" ? "Person grid" : "Card tray" } });

const DIRECTIONS = {
  directions: [
    {
      id: "1-chips-grid",
      app: "Framely",
      label: "Choices as chips over a grid",
      note: "A row of chips names the current picks, and a grid of tall person cards starts with Custom",
      differs: "The only direction that leads with a row of chips naming each current choice and puts tall full-body cards three across under them",
      references: [
        ref("framely-1-grid.png", "Framely", "the person picker grid", "a chips row naming each pick, a three column grid of tall people with names under, Custom first"),
        ref("framely-2-composer.png", "Framely", "the composer row of chips", "each chip opens the picker of its own piece from one composer row at the top"),
        ref("framely-3-studio.png", "Framely", "the studio backdrop grid", "the same person repeated across a grid so only the backdrop changes between cards"),
      ],
      look: LOOK,
      reuse: [{ what: "The bottom sheet and its header", file: "src/components/Sheet.tsx" }],
      edges: ["a long person name is cut on one line under its card and never pushes the grid wider"],
      pages: {
        people: {
          answers: "The step reads as a chips row naming the current choices above one grid of tall person cards with Custom first",
          screen: [
            { part: "Sheet header", does: "Back on the left, Choose a Person centered, New Person as a text action on the right" },
            { part: "Chips row", does: "Female or Male chip, then one chip each for the picked person, outfit and background, scrolling sideways" },
            { part: "Person grid", does: "three tall cards across, Custom first with a plus, each card's name under its picture, the pick outlined with a check" },
            { part: "Pinned footer", does: "Continue full width in the sheet's white footer band, always in view over the grid" },
          ],
          states: { default: "Custom outlined first in the grid, its chips reading Female, Custom Person, Auto outfit and Auto background" },
          pattern: {
            navigation: "the sheet's own levels: Back in the header, a chip pushes its piece's picker as the next level",
            leads: "the chips row naming every current choice at the top of the sheet",
            grouping: "one continuous grid of tall full-body cards, three across, Custom as its first card",
            actions: "New Person in the header's right, Continue pinned in the footer, Edit and Delete in a long press menu",
            from: ["references/people/framely-1-grid.png", "references/people/framely-2-composer.png"],
          },
        },
      },
    },
    {
      id: "2-preview-tabs",
      app: "Clipwise",
      label: "Large picked person over tabs",
      note: "The picked person stays large on top, and Person, Outfit and Background are tabs of one tray under it",
      differs: "The only direction where the picked person leads as one large picture and the three pieces become tabs of a tray beneath it",
      references: [
        ref("clipwise-1-select.png", "Clipwise", "the select person screen", "the picked person large on top and a tray under it holding a four column grid of small square cards"),
        ref("clipwise-2-poses.png", "Clipwise", "the poses tab of the tray", "tabs across the top of the tray switch which piece the grid under them picks"),
        ref("clipwise-3-products.png", "Clipwise", "the products tab of the tray", "the large preview updates in place as each card in the tray is pressed"),
      ],
      look: LOOK,
      reuse: [{ what: "The bottom sheet and its header", file: "src/components/Sheet.tsx" }],
      edges: ["a person photo that fails to load keeps its square with a gray ground and the name over it"],
      pages: {
        people: {
          answers: "The step reads as one large picture of the picked person with a tabbed tray of small cards under it",
          screen: [
            { part: "Large preview", does: "the picked person as one tall picture filling the top half of the sheet, updated on each press" },
            { part: "Tab strip", does: "Person, Outfit and Background as three tabs across the top of the tray, the current one underlined" },
            { part: "Card tray", does: "a four column grid of small square cards for the chosen tab, Custom as the first card of Person" },
            { part: "Footer button", does: "Continue full width at the foot of the tray, always in view while the grid scrolls" },
          ],
          states: { default: "the custom person large on top, the Person tab chosen and Custom outlined first in the tray's grid" },
          pattern: {
            navigation: "top tabs inside the tray switch between person, outfit and background without leaving the step",
            leads: "the large preview of the picked person leads, the tabbed tray of cards follows under it",
            grouping: "small square cards four across in a tray, one grid per tab, read left to right",
            actions: "Continue sits in the tray's footer, a press on a card picks it and updates the preview at once",
            from: ["references/people/clipwise-1-select.png", "references/people/clipwise-2-poses.png"],
          },
        },
      },
    },
  ],
};

/** The product: its sheet, the kept reference pictures, the map and the directions file. */
function project({ map = MAP, directions = DIRECTIONS } = {}) {
  const root = temp("step-page");
  write(root, "package.json", JSON.stringify({ name: "studio", private: true }));
  write(root, "src/components/Sheet.tsx", "export const Sheet = (p: any) => p.children;\n");
  for (const one of directions.directions) for (const each of one.references) write(root, `design-canvas/evidence/${SLUG}/${each.ref}`, "png");
  write(root, `design-canvas/evidence/${SLUG}/references/people/notes.md`, directions.directions.flatMap((one) => one.references.map((each) => `- ${each.ref.split("/").pop()}: ${each.of}, people to pick for a picture`)).join("\n"));
  write(root, `design-canvas/project/explore/${SLUG}/map.json`, JSON.stringify(map, null, 2));
  write(root, `design-canvas/project/explore/${SLUG}/directions.json`, JSON.stringify(directions, null, 2));
  return root;
}

/** The same map with its one page made the app's opening page. */
const asOpening = () => {
  const map = clone(MAP);
  map.questions[0].today = { route: "/" };
  return map;
};

test("a step inside a flow is the main page but not the home: no home rule, and its own references count", () => {
  assert.equal(mainPageOf(MAP.questions, { empty: new Set() }).id, "people");
  assert.equal(homePageOf(MAP.questions, { empty: new Set() }), null, "a new screen inside a sheet is not the app's opening page");
  assert.equal(homePageOf(MAP.questions, { empty: new Set(["/"]) }), null, "nor does it stand in for an empty opening page");
  const pressed = [{ ...MAP.questions[0], today: { route: "/", steps: [{ click: "Create" }] } }];
  assert.equal(homePageOf(pressed, { empty: new Set() }), null, "a step reached by a press from the opening address is not the opening page");
  assert.deepEqual(directionPatternProblems(clone(MAP), clone(DIRECTIONS).directions), []);
});

test("--from-directions plans the step page: no home refusal, no zero count, the product's own icon set passes", () => {
  const out = run(project(), "--from-directions");
  assert.doesNotMatch(out.stderr, /is not \w+'s home/);
  assert.doesNotMatch(out.stderr, /0 reference screen\(s\)/);
  assert.doesNotMatch(out.stderr, /names no icon source/);
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stdout, /wrote 2 plan\(s\) into design-canvas\/project\/explore\/tasks\/map\.json: 2 direction\(s\) over 1 page\(s\) \(people\)/);
});

test("the product's own icon set with no source listed is still refused", () => {
  const ICONS = /direction 1-chips-grid: look\.sources names nothing for its icons|1-chips-grid \(people\): "look" names no icon source/;
  const directions = clone(DIRECTIONS);
  for (const one of directions.directions) one.look.sources = one.look.sources.filter((entry) => !/icon/.test(entry.what));
  const out = run(project({ directions }), "--from-directions");
  assert.equal(out.status, 1);
  assert.match(out.stderr, ICONS);
  /* The plan check alone: an icon entry names the product's set only with the page it was found on. */
  const iconsSaid = (sources) =>
    planProblems({ title: "Studio", questions: [{ ...clone(MAP.questions[0]), plan: [{ look: { ...LOOK, sources } }] }] }).problems.join("\n");
  assert.doesNotMatch(iconsSaid(LOOK.sources), /names no icon source/);
  assert.match(iconsSaid([{ what: "the app's own icon set" }]), /people, option 1: "look" names no icon source/);
  assert.match(iconsSaid([{ what: "Inter", found: "https://rsms.me/inter/" }]), /"look" names no icon source/, "a source of another kind does not name the icons");
});

test("the home rule still holds when the page is the app's opening page", () => {
  const map = asOpening();
  assert.equal(homePageOf(map.questions, { empty: new Set() }).id, "people");
  const said = directionPatternProblems(map, clone(DIRECTIONS).directions).join("\n");
  assert.match(said, /direction 1-chips-grid, page people: reference "references\/people\/framely-1-grid\.png" is not Framely's home/);
  assert.match(said, /direction 1-chips-grid, page people: 0 reference screen\(s\) of an input/);
  const out = run(project({ map }), "--from-directions");
  assert.equal(out.status, 1);
  assert.match(out.stderr, /is not Framely's home \([^)]*\), and people is the product's main page/);
  /* A home said on its references, or the library's lack of one said in "noHome", passes. */
  const homes = clone(DIRECTIONS).directions;
  for (const one of homes) for (const each of one.references) each.job = `${one.app}'s home: ${each.job}`;
  assert.deepEqual(directionPatternProblems(map, homes), []);
  const none = clone(DIRECTIONS).directions;
  for (const one of none) one.pages.people.noHome = `searched the library for ${one.app}'s home and first screen after sign-in, found only its pickers`;
  assert.deepEqual(directionPatternProblems(map, none), []);
});

test("a page at rest that stands in for an empty opening page keeps the home rule", () => {
  const map = clone(MAP);
  map.questions[0].today = { route: "/library" };
  assert.equal(homePageOf(map.questions, { empty: new Set() }), null, "a page that is not the opening page takes its own role");
  assert.equal(homePageOf(map.questions, { empty: new Set(["/"]) }).id, "people", "the main page in place of an opening page marked empty");
});
