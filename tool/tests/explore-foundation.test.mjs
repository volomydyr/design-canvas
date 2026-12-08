/**
 * Each direction's optional foundation sheet, the sources of its assets, the plan floor, the base notes the tool writes and the
 * research brief (directions.mjs `foundationProblems`, `foundationOf`, `foundationCss`, `sourceProblems`; explore-map.mjs
 * --from-directions, --base, --print, --assets-brief; explore-brief.mjs `baseText`, `assetsBriefText`).
 *
 *   node --test tool/tests/explore-foundation.test.mjs
 *
 * What these tests prove, with no browser and no network:
 *   - A sound foundation passes on desktop and on a phone; each broken value is refused in one line naming the direction, the
 *     value, the value needed and the rule's source; a failing text color comes with the nearest color of its hue that passes;
 *     two directions with one foundation are refused.
 *   - `foundationOf` returns { sizes, spacing, radius, colors, margin } with lowercase hex; `foundationCss` is the ready block.
 *   - A direction without a foundation passes and is briefed without one; one that gives a foundation is checked as before.
 *   - A page plan written from directions.json is held to 150 words, the same as one written by hand.
 *   - A look without sources, with a found that is no web address, with no entry for its font, or with an overused typeface the
 *     person did not name, is refused.
 *   - --base writes base.md with a FILL line, --print refuses until it is gone, --base keeps a filled base.md unless --force.
 *   - --assets-brief prints a self-contained prompt naming the product, the reference products, the device and the check, and asks
 *     per reference product for one typeface, one icon set and one picture set, each closest to what that product uses.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";

import { contrastRatio } from "../craft-check.mjs";
import { colorOf, foundationCss, foundationOf, foundationProblems, mapWithPlans, plansFromDirections, sourceProblems, touchExploration } from "../directions.mjs";
import { assetsBriefText, baseText, cardExample, FILL_LINE, PLAIN_QUESTION } from "../explore-brief.mjs";
import { planProblems } from "../explore-map.mjs";
import { DIRECTIONS, FOUNDATIONS, MAP, project, run, write } from "./directions-fixture.mjs";

const clone = (value) => JSON.parse(JSON.stringify(value));
/* The card's example gives no foundation, so the sound phone sheets are set here. */
const SHEETS = {
  "1-ledger": {
    type: { display: 40, title: 28, heading: 22, body: 17, secondary: 15, caption: 13 },
    weights: { display: 700, title: 700, heading: 600, body: 400, secondary: 400, caption: 500 },
    margin: 16,
    spacing: [4, 8, 12, 16, 24, 32],
    radius: [8, 16],
    colors: { ground: "#f5f7fb", surface: "#ffffff", text: "#111827", textSecondary: "#4b5563", accent: "#1d4ed8", onAccent: "#ffffff", positive: "#15803d", negative: "#b91c1c", surfaces: { header: "#1d4ed8" }, textOn: { header: "#ffffff" } },
  },
  "2-cards": {
    type: { display: 48, title: 28, heading: 20, body: 16, secondary: 14, caption: 12 },
    margin: 20,
    spacing: [4, 8, 12, 20, 28],
    radius: [12, 24],
    colors: { ground: "#f3f1ee", surface: "#ffffff", text: "#1c1917", textSecondary: "#57534e", accent: "#c2410c", onAccent: "#ffffff", negative: "#b91c1c" },
  },
};
const withSheets = () => cardExample().directions.map((one) => ({ ...one, foundation: clone(SHEETS[one.id]) }));
const PHONE = withSheets()[0];
const with_ = (change) => {
  const one = clone(PHONE);
  change(one.foundation);
  return foundationProblems(one, { touch: true }).join("\n");
};

test("sound foundations pass, on desktop and on a phone", () => {
  assert.deepEqual(foundationProblems({ id: "1-a", foundation: FOUNDATIONS.first }), []);
  for (const one of withSheets()) assert.deepEqual(foundationProblems(one, { touch: true }), [], one.id);
  assert.match(foundationProblems({ id: "1-a", foundation: FOUNDATIONS.first }, { touch: true }).join("\n"), /type\.body is 15 px; a phone or tablet screen needs at least 16 px/, "the desktop sheet is too small for a phone");
});

test("each broken value is one line with the value needed and its source", () => {
  assert.match(
    with_((f) => (f.type.body = 15)),
    /^direction 1-ledger: foundation type\.body is 15 px; a phone or tablet screen needs at least 16 px \(the phone's own text styles: iOS Body 17, Subhead 15, Footnote 13, Caption 12; Material 16, 14, 12; Impeccable: body under 12 px fails, 14 px at least for body content\)$/m,
  );
  assert.match(with_((f) => (f.type.caption = 11)), /type\.caption is 11 px; a phone or tablet screen needs at least 12 px/);
  assert.match(with_((f) => (f.type.heading = 30)), /type\.title is 28 px, smaller than type\.heading at 30 px; it needs at least 30 px/);
  assert.match(with_((f) => (f.margin = 28)), /margin is 28 px; a phone or tablet screen needs 16 to 24 px \(Impeccable layout: one spacing scale, 4-unit base\)/);
  assert.match(with_((f) => (f.margin = 18)), /margin is 18 px; it needs a multiple of 4, 20 px/);
  assert.match(with_((f) => (f.spacing = [4, 6, 8])), /spacing has 3 step\(s\); it needs 4 to 8[^]*spacing holds 6 px; every step needs a multiple of 4, 8 px/);
  assert.match(with_((f) => (f.spacing = [4, 8, 8, 16])), /each step larger than the one before/);
  assert.match(with_((f) => (f.radius = [2, 4, 8, 16])), /radius holds 4 values; it needs at most 3/);
  assert.match(with_((f) => (f.colors.accent = "blue")), /colors\.accent is "blue": give it as a hex color/);
  assert.match(with_((f) => (f.colors.textOn = { sheet: "#ffffff" })), /colors\.textOn\.sheet names no surface/);
  assert.match(with_((f) => (f.colors.surfaces.chip = "#eeeeee")), /colors\.surfaces\.chip has no text color/);
  assert.match(foundationProblems({ id: "1-a" }).join("\n"), /^direction 1-a: "foundation" is missing/);
});

test("a text color too faint is refused with the nearest color of its hue that passes on both grounds", () => {
  const said = with_((f) => (f.colors.textSecondary = "#9ca3af"));
  const hit = /colors\.textSecondary #9ca3af is [\d.]+ to 1 on ground, [\d.]+ to 1 on surface; it needs 4\.5 to 1, the nearest of its hue that passes is (#[0-9a-f]{6}) \(WCAG 2\.2, 1\.4\.3: 4\.5 to 1 for text\)/.exec(said);
  assert.ok(hit, said);
  for (const ground of ["#f5f7fb", "#ffffff"]) assert.ok(contrastRatio(colorOf(hit[1]), colorOf(ground)) >= 4.5);
  assert.match(with_((f) => (f.colors.text = "#6b7280")), /colors\.text #6b7280 is [\d.]+ to 1 on ground[^;]*; it needs 7 to 1, the nearest of its hue that passes is #[0-9a-f]{6} \(WCAG 2\.2, 1\.4\.6: 7 to 1 for body text\)/);
  assert.match(with_((f) => (f.colors.onAccent = "#93c5fd")), /colors\.onAccent #93c5fd is [\d.]+ to 1 on accent/);
  assert.match(with_((f) => (f.colors.textOn.header = "#60a5fa")), /colors\.textOn\.header #60a5fa is [\d.]+ to 1 on surfaces\.header/);
});

test("two directions with one foundation are refused, and the device decides the floors", () => {
  const same = clone(DIRECTIONS);
  same.directions[1].foundation = clone(same.directions[0].foundation);
  assert.match(plansFromDirections(same.directions, MAP, { slug: "tasks" }).problems.join("\n"), /direction 2-inline-row: foundation has the same type sizes, margin and colors as direction 1-header-sheet/);
  assert.equal(touchExploration(MAP), false);
  assert.equal(touchExploration({ questions: [PLAIN_QUESTION({ id: "home", state: "default" })] }), true);
  assert.equal(touchExploration({ questions: [{ id: "a", viewport: { w: 1024, h: 768 } }] }), true);
  const phone = clone(MAP);
  for (const one of phone.questions) one.device = "phone";
  assert.match(plansFromDirections(DIRECTIONS.directions, phone, { slug: "tasks" }).problems.join("\n"), /direction 1-header-sheet: foundation type\.body is 15 px; a phone or tablet screen needs at least 16 px/);
});

test("foundationOf gives the values in the shape the end check reads, and foundationCss the ready block", () => {
  assert.deepEqual(foundationOf(PHONE), {
    sizes: [13, 15, 17, 22, 28, 40],
    spacing: [4, 8, 12, 16, 24, 32],
    radius: [8, 16],
    colors: ["#f5f7fb", "#ffffff", "#111827", "#4b5563", "#1d4ed8", "#15803d", "#b91c1c"],
    margin: 16,
  });
  assert.equal(foundationOf({ id: "1-a" }), null);
  const upper = { id: "2-x", foundation: { ...FOUNDATIONS.second, colors: { ...FOUNDATIONS.second.colors, accent: "#0F766E", ground: "#FFF" } } };
  assert.equal(foundationOf(upper).colors[0], "#ffffff", "#FFF read as lowercase six-digit hex");
  assert.ok(foundationOf(upper).colors.includes("#0f766e"));
  const css = foundationCss(PHONE);
  assert.equal(css.split("\n")[0], 'html[data-look="ledger"] {');
  for (const line of ["--fs-display: 40px;", "--fs-caption: 13px;", "--fw-heading: 600;", "--margin: 16px;", "--s1: 4px;", "--s6: 32px;", "--r2: 16px;", "--c-text-2: #4b5563;", "--c-on-accent: #ffffff;", "--c-negative: #b91c1c;", "--c-surface-header: #1d4ed8;", "--c-on-header: #ffffff;"])
    assert.ok(css.includes(`  ${line}\n`), line);
  assert.equal(foundationCss(PHONE, { selector: '[data-look="ledger"]' }).split("\n")[0], '[data-look="ledger"] {');
});

test("a direction without a foundation passes the directions check and the command; one that gives a broken one is refused", () => {
  const without = clone(DIRECTIONS);
  delete without.directions[0].foundation;
  assert.deepEqual(plansFromDirections(without.directions, MAP, { slug: "tasks" }).problems, []);
  const none = clone(DIRECTIONS);
  for (const one of none.directions) delete one.foundation;
  assert.deepEqual(plansFromDirections(none.directions, MAP, { slug: "tasks" }).problems, [], "no direction needs one");
  const root = project({ directions: without });
  const made = run(root, "--from-directions");
  assert.equal(made.status, 0, made.stderr);
  const broken = clone(DIRECTIONS);
  broken.directions[0].foundation.margin = 18;
  assert.match(plansFromDirections(broken.directions, MAP, { slug: "tasks" }).problems.join("\n"), /direction 1-header-sheet: foundation margin is 18 px; it needs a multiple of 4/);
});

test("a page plan from directions.json is held to 150 words, the same as one written by hand", () => {
  const short = clone(DIRECTIONS);
  for (const one of short.directions) {
    one.reuse = [{ what: "The card", file: "components/ui/card.tsx" }];
    one.edges = [];
    for (const page of Object.values(one.pages)) page.screen = page.screen.map((part) => ({ part: part.part, does: part.does.split(" ").slice(0, 8).join(" ") }));
    one.references = one.references.filter((ref, k, all) => all.findIndex((other) => other.page === ref.page) === k).map((ref) => ({ ...ref, takes: ref.takes.split(" ").slice(0, 9).join(" ") }));
  }
  const next = mapWithPlans(MAP, plansFromDirections(short.directions, MAP, { slug: "tasks" }).plans);
  const words = (said) => said.problems.filter((one) => /too thin to build from/.test(one));
  assert.ok(words(planProblems(next, {})).length > 0, "by hand: at least 150 words");
  assert.match(words(planProblems(next, {})).join("\n"), /a plan of at least 150 words/);
  assert.match(words(planProblems(next, { directionIds: ["1-header-sheet", "2-inline-row"] })).join("\n"), /a plan of at least 150 words/, "from directions: the same floor");
  /* The command reads the directions file and holds it to the same floor. */
  const root = project({ directions: short });
  const made = run(root, "--from-directions");
  assert.equal(made.status, 1);
  assert.match(made.stderr, /too thin to build from: a plan of at least 150 words/);
  assert.equal(run(project(), "--from-directions").status, 0, "the fixture's full plans pass");
});

test("a look names where each asset was found, and an overused typeface only when the person named it", () => {
  const look = (change) => {
    const one = clone(PHONE);
    change(one.look);
    return sourceProblems(one).join("\n");
  };
  assert.equal(look(() => undefined), "");
  assert.match(look((l) => delete l.sources), /^direction 1-ledger: "look" has no "sources": one \{ "what": "<the name>", "found": "<the address of the page where it was found>" \} for each of its font, icons/);
  assert.match(look((l) => (l.sources[0].found = "fonts.google.com")), /look\.sources "Figtree" has "found" "fonts\.google\.com": give the http\(s\) address/);
  assert.match(look((l) => l.sources.shift()), /look\.sources names nothing for its font \("Figtree, from Google Fonts"\)/);
  assert.match(look((l) => (l.illustrations = "Open Peeps, one drawn person per empty state")), /names nothing for its illustrations/);
  const inter = (asked) =>
    look((l) => {
      l.font = "Inter, from Google Fonts";
      l.sources[0] = { what: "Inter", found: "https://fonts.google.com/specimen/Inter", ...(asked ? { asked: true } : {}) };
    });
  assert.match(inter(false), /look\.font is Inter, which Impeccable lists as an overused font \(Inter, Roboto, Fraunces, Geist, Plus Jakarta Sans, Space Grotesk\)/);
  assert.equal(inter(true), "");
  assert.match(look((l) => (l.font = "Space Grotesk")), /look\.font is Space Grotesk, which Impeccable lists as an overused font/);
  const none = clone(DIRECTIONS);
  delete none.directions[0].look.sources;
  assert.match(plansFromDirections(none.directions, MAP, { slug: "tasks" }).problems.join("\n"), /direction 1-header-sheet: "look" has no "sources"/);
});

test("--base writes base.md with its FILL line; --print waits for it to be filled; a filled base.md is kept unless --force", () => {
  const root = project();
  assert.equal(run(root, "--from-directions").status, 0);
  const base = path.join(root, "design-canvas/evidence/tasks/base.md");
  const wrote = run(root, "--base");
  assert.equal(wrote.status, 0, wrote.stderr);
  const text = readFileSync(base, "utf8");
  assert.ok(text.includes(`\n${FILL_LINE}\n`));
  assert.match(text, /## How a direction is drawn and switched on\n- Each direction owns two files beside the app's source/);
  assert.match(text, /\| 1-header-sheet Header Sheet \| `header-sheet` \| Inter, the product's own \| Lucide, the product's own set \|/);
  assert.match(run(root, "--print").stderr, /base\.md still holds a FILL line: write that section/);
  assert.equal(run(root, "--base").status, 0, "a base.md still holding its FILL line is written again");
  write(root, "design-canvas/evidence/tasks/base.md", text.replace(FILL_LINE, "- tasks(): the open tasks, each { id, name, due, owner }"));
  const kept = run(root, "--base");
  assert.equal(kept.status, 1);
  assert.match(kept.stderr, /base\.md is already written and filled in: it is kept\. Run --base --force/);
  assert.equal(run(root, "--print").status, 0);
  assert.equal(run(root, "--base", "--force").status, 0);
  assert.match(readFileSync(base, "utf8"), /^FILL:/m);
});

test("on a plain app base.md holds the look file's skeleton, the build command and the data-look scope", () => {
  const text = baseText({
    slug: "main",
    stack: { platform: "web", stack: { kind: "plain" } },
    pages: ["budget", "history"],
    directions: cardExample().directions,
    build: "python3 build.py",
    optionText: "export const option = {};",
  });
  assert.match(text, /^# The shared base of the main exploration\n/);
  assert.match(text, /\(window\.Looks = window\.Looks \|\| \{\}\)\["<name>"\] = \{\n {2}budget: function \(main, api\) \{[^\n]*\},\n {2}history: function/);
  assert.match(text, /every rule after it starts with `html\[data-look="<name>"\]`/);
  assert.match(text, /## Build\n`python3 build\.py`, run in the project root/);
  assert.match(text, /\| 2-cards Big tiles two across \| `cards` \| Manrope, from Google Fonts \|/);
  assert.ok(text.trimEnd().endsWith(FILL_LINE));
  assert.doesNotMatch(text, /—|–/);
});

test("--assets-brief prints the research prompt: the product, the reference products, the device, the check", () => {
  const root = project();
  for (const name of ["mobbin-copilot-budget.jpg", "mobbin-monarch-budget.jpg", "mobbin-copilot-history.jpg"]) write(root, `design-canvas/evidence/tasks/references/start/${name}`, "jpg");
  const out = run(root, "--assets-brief", "A task list for small teams who plan a week at a time");
  assert.equal(out.status, 0, out.stderr);
  const text = out.stdout;
  assert.match(text, /^You research the type, icons and pictures for a design exploration\. Work fast: about three minutes/);
  assert.match(text, /The product: A task list for small teams who plan a week at a time/);
  assert.match(text, /The reference products the directions follow: copilot, monarch/);
  assert.match(text, /The device: a desktop browser/);
  assert.match(text, /ONE typeface, ONE icon set, and ONE picture or illustration set only where that product's own screens use pictures/);
  assert.match(text, /closest in feel to what that reference product itself uses: its typeface's proportions and weight, its icon style/);
  assert.match(text, /professional in quality and not a default every generated app uses\. No set that looks home-made or unfinished, no typeface from the overused list \(Inter, Roboto, Fraunces, Geist, Plus Jakarta Sans, Space Grotesk\)/);
  assert.doesNotMatch(text, /emoji family/);
  assert.match(text, /Never emoji characters, Unicode glyphs or symbols standing in for icons or pictures\. Real illustration and 3D packs are welcome, emoji-like ones included/);
  assert.match(text, /Thiings \(https:\/\/www\.thiings\.co, 3D objects\): each picture is a free download, and commercial use of the collection needs their license, so say so\. Check the pictures you pick with node .*assets-check\.mjs --thiings <slug>,<slug>/);
  assert.match(text, /assets-check\.mjs --iconify <prefix>:<name>,<name> and loads as https:\/\/api\.iconify\.design\/<prefix>\/<name>\.svg, saved into the project once, never requested per icon on every page load/);
  assert.match(text, /A picture pack with fewer pictures than the product needs .* is said so/);
  assert.match(text, /found: the page where you found it, a real URL you opened/);
  assert.match(text, /Answer with one compact table/);
  assert.doesNotMatch(text, /distinctive|r\/web_design|a spare/);
  assert.match(text, /node .*assets-check\.mjs (--project \S+ )?--font "<Google Fonts family>:<weights, e\.g\. 400;600>" --icons <package>@<exact version>:<icon>,<icon>/);
  assert.match(text, /Write nothing into the project/);
  assert.equal(run(root, "--assets-brief").status, 2);
  assert.match(assetsBriefText({ product: "x", device: "a phone, 402 by 874" }), /No reference products are kept yet/);
});
