/**
 * The builder's brief (explore-brief.mjs; explore-map.mjs --brief).
 *
 *   node --test tool/tests/explore-brief.test.mjs
 *
 * What these tests prove:
 *   - Once the go is recorded and the groundwork notes exist, --brief prints the whole prompt for one direction: the product,
 *     the inventory, the groundwork notes, the direction's shared parts once and every page's own plan at its size, the paths of
 *     its reference pictures and their notes, its limits, the craft check's command line and where Impeccable is and how to load
 *     it; a three-page direction stays under 250 lines.
 *   - Impeccable is found in the project's skills, then the person's, then any plugin folder; with none installed the brief's
 *     first line says so.
 *   - A map written by hand (no directions file) gives the same brief from its plan entries; an unknown direction, missing
 *     groundwork notes and a missing go are each refused in one line; a long file is quoted up to a cut that names it.
 */
import assert from "node:assert/strict";
import { readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";

import { briefText, impeccableFolder, QUOTE_LINES } from "../explore-brief.mjs";
import { mapWithPlans, plansFromDirections } from "../directions.mjs";
import { DIRECTIONS, MAP, project, run, runHome, temp, write } from "./directions-fixture.mjs";

const clone = (value) => JSON.parse(JSON.stringify(value));

/** The fixture with a third page, so one direction spans three. */
function threePages() {
  const map = clone(MAP);
  map.questions.push({ ...clone(MAP.questions[1]), id: "archive", surface: "The Archive", today: { route: "/archive" }, references: [], slot: "app/done/page.tsx:3" });
  const directions = clone(DIRECTIONS);
  for (const one of directions.directions) {
    one.pages.archive = clone(one.pages.finish);
    const own = one.references.filter((ref) => ref.page === "finish");
    for (const ref of own) one.references.push({ ...ref, of: `${ref.of}, scrolled to its oldest items`, takes: `${ref.takes}, the oldest items in gray at the end`, page: "archive" });
    one.pages.archive.pattern.from = own.map((ref) => ref.ref);
  }
  return { map, directions };
}

/** A project ready for briefs: its plans written, shown, answered, and its groundwork noted. */
function ready({ map, directions, home, before = () => {} } = {}) {
  const root = project({ map: map ?? MAP, directions: directions ?? DIRECTIONS });
  before(root);
  assert.equal(run(root, "--from-directions").status, 0);
  write(root, "design-canvas/evidence/tasks/base.md", "Each direction owns src/looks/<name>.tsx and src/looks/<name>.css.\nIt is switched on by the look switch.\n");
  assert.equal(run(root, "--print").status, 0);
  assert.equal(run(root, "--go").status, 0);
  write(root, "PRODUCT.md", "# Planner\n\nA task list for small teams who plan a week at a time.\n");
  write(root, "design-canvas/evidence/tasks/inventory.md", "## The Tasks Page\n- the count of open tasks (lib/tasks.ts)\n- each task's name, due date and owner\n");
  write(root, "design-canvas/evidence/tasks/base.md", "Each direction owns src/looks/<name>.tsx and src/looks/<name>.css.\nIt is switched on by the look switch.\n");
  write(root, "design-canvas/evidence/tasks/references/start/notes.md", "Listly leads with the add button.\n");
  if (home) write(home, ".claude/plugins/cache/impeccable-co/impeccable/1.2.0/skills/impeccable/SKILL.md", "# Impeccable\n");
  return root;
}
/** The fixture's map as --from-directions wrote it. */
const mapOf = (root) => JSON.parse(readFileSync(path.join(root, "design-canvas/project/explore/tasks/map.json"), "utf8"));

test("the brief carries the product, the inventory, the groundwork, the whole direction on every page, its pictures, its limits and the craft check", () => {
  const home = temp("home");
  const { map, directions } = threePages();
  const root = ready({ map, directions, home });
  /* The first round draws the main page only; the next round adds the other two, so the brief covers all three. */
  assert.equal(run(root, "--next-pages").status, 0);
  const out = runHome(home, root, "--brief", "1-header-sheet");
  assert.equal(out.status, 0, out.stderr);
  const text = out.stdout;
  const lines = text.trimEnd().split("\n");
  assert.ok(lines.length < 250, `a three-page direction's brief is ${lines.length} lines`);
  assert.match(lines[0], /^You build one direction of a design exploration of Tasks, in the product's real code: Header Sheet \(1-header-sheet\)\. Work in /);
  assert.ok(text.includes(`It is installed at ${path.join(home, ".claude/plugins/cache/impeccable-co/impeccable/1.2.0/skills/impeccable")}. Load it with the Skill tool (impeccable).`));
  assert.match(text, /== 1\. The design skill Impeccable[^]*\n\n== 2\. The foundation: use these values, invent none\nStart your direction's stylesheet with exactly this block:\nhtml\[data-look="header-sheet"\] \{\n  --fs-display: 32px;\n  --fs-title: 24px;[^]*  --margin: 24px;\n  --s1: 4px;[^]*  --r1: 6px;\n  --r2: 12px;\n  --c-ground: #f8fafc;\n  --c-surface: #ffffff;\n  --c-text: #0f172a;\n  --c-text-2: #475569;\n  --c-accent: #2563eb;\n  --c-on-accent: #ffffff;\n\}\n- Every font size, every margin, padding and gap, every corner and every color in the stylesheet is one of these variables\. A hairline, an icon's size and a chart's own colors are the only exceptions\.\n- Every block of a screen starts and ends at var\(--margin\)[^\n]*\n- The one big figure of a screen may be larger than --fs-display only where the plan says so\.\n\n== 3\. The reference pictures are what you build from\nBefore you write a page, open every reference picture of that page with the Read tool\. Build the page the way that reference product would show this product's data: its structure, proportions, density, type feel and color world, adapted, never its brand name, logo or texts\.\nThe plan below says what each part becomes\. When the plan and the picture disagree on how something looks, the picture wins\.\nThe Tasks Page \(start\): design-canvas\/evidence\/tasks\/listly-inbox\.png, design-canvas\/evidence\/tasks\/listly-today\.png, design-canvas\/evidence\/tasks\/listly-project\.png, design-canvas\/evidence\/tasks\/references\/start\/notes\.md\nThe Done Page \(finish\): design-canvas\/evidence\/tasks\/listly-done\.png, design-canvas\/evidence\/tasks\/listly-logbook\.png, design-canvas\/evidence\/tasks\/listly-trash\.png\n/);
  assert.ok(text.indexOf("== 3. The reference pictures") < text.indexOf("== 7. Your direction"), "the pictures come before the plan");
  assert.match(text, /== 4\. The product\n# Planner\n\nA task list for small teams/);
  assert.match(text, /== 5\. Today's screens, item by item \(design-canvas\/evidence\/tasks\/inventory\.md\)\n.*\n## The Tasks Page\n- the count of open tasks/);
  assert.match(text, /== 6\. How a direction plugs in \(design-canvas\/evidence\/tasks\/base\.md, the groundwork\)\nEach direction owns src\/looks/);
  assert.match(text, /How it differs from the other directions: The only direction that keeps the list untouched/);
  assert.equal(text.split("How it differs").length - 1, 1, "the shared parts are said once");
  for (const page of ["The Tasks Page (start)", "The Done Page (finish)", "The Archive (archive)"]) assert.ok(text.includes(`-- ${page}, at 1440 by 900`), page);
  assert.match(text, /- Side sheet: slides in from the right over a dimmed list/);
  assert.match(text, /- Tasks Listed: a list of finished tasks under the header/);
  assert.match(text, /Edge cases on every page:\n- a very long task name wraps/);
  assert.match(text, /- Listly, the done list \(design-canvas\/evidence\/tasks\/listly-done\.png\): the header keeps its add button/);
  assert.match(text, /\(<page>\.png the first screenful, <page>-full\.png the whole page\)/);
  assert.match(text, /- Write only your direction's own two files/);
  assert.match(text, /- Never write a photograph script, and never start a browser or a server of your own/);
  assert.match(text, /== 9\. Your loop: build, look, fix, look again\n1\. Open the full-size reference pictures of each page first \(listed above\), then write your direction's two files from them[^]*\n2\. Run node .*explore-look\.mjs --canvas tasks --direction 1-header-sheet --project [^\n]+\n/);
  assert.match(text, /into design-canvas\/evidence\/tasks\/built\/1-header-sheet\/ \(<page>\.png the first screenful, <page>-full\.png the whole page\) and puts each beside its reference, in seconds\./);
  assert.match(text, /3\. Open EVERY picture it names with the Read tool and fix what you see: drift from the reference in structure, proportions, density, feel and picture use \(illustrations, 3D objects or textures where the reference has them\); anything misaligned or hard to read; nothing of the old look left; every amount and action of today's screen there\./);
  assert.match(text, /4\. Run it again and look again\. It says LOOK AGAIN until a second look has changed the screens; then it also checks the option files and says LOOK PASS, or LOOK FAIL with numbered lines to fix\./);
  assert.match(text, /5\. The lines to fix are broken things only: cut text, a missing amount or action, an emoji, an empty picture, a picture or icon drawn in code\. Its list "to judge by eye" refuses nothing/);
  assert.match(text, /never a picture or icon drawn in code: pictures and icons come only from the direction's named packs \(the look above\)\. Shapes computed from data \(a chart, a ring, a bar\) are fine\./);
  assert.match(text, /If you are a fork of the session that planned this, you already know the product, the references and the plan/);
  assert.match(text, /== 10\. What you send back\n- The last line explore-look printed, and the picture paths it listed\./);
  assert.doesNotMatch(text, /craft-check\.mjs|--beside/, "the builder runs one command only");
  assert.doesNotMatch(text, /Inline Row|empty first row/, "nothing of another direction");
});

test("Impeccable is found in the project, then the person's skills, then a plugin; with none the first line says so", () => {
  const home = temp("home");
  const root = ready({ home });
  const plugin = path.join(home, ".claude/plugins/cache/impeccable-co/impeccable/1.2.0/skills/impeccable");
  assert.equal(impeccableFolder(root, home), plugin);
  write(home, ".claude/skills/impeccable/SKILL.md", "# Impeccable\n");
  assert.equal(impeccableFolder(root, home), path.join(home, ".claude/skills/impeccable"));
  write(root, ".claude/skills/impeccable/SKILL.md", "# Impeccable\n");
  assert.equal(impeccableFolder(root, home), path.join(root, ".claude/skills/impeccable"));
  const map = mapOf(root);
  const said = briefText({ root, canvasDir: path.join(root, "design-canvas"), slug: "tasks", id: "2-inline-row", map, home }).text;
  assert.match(said, new RegExp(`It is installed at ${path.join(root, ".claude/skills/impeccable").replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\. Load it with the Skill tool \\(impeccable\\)\\. Without that tool, read .*SKILL\\.md and then .*reference/craft-floor\\.md before you write anything\\.`));
  const bare = temp("bare-home");
  const none = briefText({ root: temp("no-skills"), canvasDir: path.join(root, "design-canvas"), slug: "tasks", id: "2-inline-row", map, home: bare }).text;
  assert.match(none.split("\n")[0], /^Impeccable is not installed on this machine/);
});

test("a hand-written map gives the brief from its plan entries; an unknown direction and missing notes are refused", () => {
  const root = ready({});
  const plans = plansFromDirections(DIRECTIONS.directions, MAP, { slug: "tasks" }).plans;
  const map = mapWithPlans(MAP, plans);
  const said = briefText({ root, canvasDir: path.join(root, "design-canvas"), slug: "tasks", id: "2-inline-row", map, home: temp("home") });
  assert.match(said.text, /Inline Row \(2-inline-row\)/, "the label from the option's name");
  assert.match(said.text, /-- The Done Page \(finish\)/);
  assert.match(briefText({ root, canvasDir: path.join(root, "design-canvas"), slug: "tasks", id: "9-nothing", map }).problem, /^no direction "9-nothing" in the tasks map: name one by its option file's name \(1-header-sheet, 2-inline-row\)/);
  const fresh = project();
  const missing = briefText({ root: fresh, canvasDir: path.join(fresh, "design-canvas"), slug: "tasks", id: "2-inline-row", map });
  assert.match(missing.problem, /^there are no groundwork notes yet \(design-canvas\/evidence\/tasks\/base\.md\): after the groundwork, write there how a direction plugs in/);
});

test("a long file is quoted up to a cut that names it", () => {
  const root = ready({});
  write(root, "PRODUCT.md", Array.from({ length: QUOTE_LINES + 12 }, (_, n) => `line ${n + 1}`).join("\n"));
  const text = run(root, "--brief", "1-header-sheet").stdout;
  assert.match(text, new RegExp(`line ${QUOTE_LINES}\\n\\[12 more lines: read PRODUCT\\.md whole before you start\\]`));
  assert.doesNotMatch(text, new RegExp(`line ${QUOTE_LINES + 1}\\n`));
});

test("a direction without a foundation is briefed without that section, and the sections are numbered without a gap", () => {
  const home = temp("home");
  const { map, directions } = threePages();
  delete directions.directions[0].foundation;
  const root = ready({ map, directions, home });
  const out = runHome(home, root, "--brief", "1-header-sheet");
  assert.equal(out.status, 0, out.stderr);
  const text = out.stdout;
  assert.doesNotMatch(text, /The foundation: use these values|--fs-display|This direction has no foundation/);
  assert.match(text, /== 1\. The design skill Impeccable[^]*\n\n== 2\. The reference pictures are what you build from\n/);
  assert.deepEqual([...text.matchAll(/^== (\d+)\./gm)].map((one) => Number(one[1])), [1, 2, 3, 4, 5, 6, 7, 8, 9]);
  assert.match(text, /== 9\. What you send back/);
});

test("every builder calls the design skill itself, Impeccable or frontend-design; the brief never retells it and has no path without reference pictures", async () => {
  const root = ready();
  const home = temp("home");
  const bare = runHome(home, root, "--brief", "2-inline-row");
  assert.equal(bare.status, 0, bare.stderr);
  assert.match(bare.stdout, /The reference pictures are what you build from/);
  assert.match(bare.stdout, /Impeccable is not installed on this machine: there is no design skill to load/, "without a design skill, the brief says so");
  assert.doesNotMatch(bare.stdout, /No reference picture|build from the product itself|build it from the product itself/);
  const withSkill = temp("home-impeccable");
  write(withSkill, ".claude/skills/impeccable/SKILL.md", "# Impeccable\n");
  const led = runHome(withSkill, root, "--brief", "2-inline-row");
  assert.equal(led.status, 0, led.stderr);
  assert.match(led.stdout, /Call it yourself, even when the session you were forked from already did: the canvas's hook refuses your first file until you have\./);
  for (const retold of [/concept-seed/, /new-work\.md/, /candidate worlds/, /committing the world/, /code-led/]) assert.doesNotMatch(led.stdout, retold);
  assert.doesNotMatch(led.stdout, /detector/, "the detector is no gate here: its findings stay notes");
  assert.doesNotMatch(led.stdout, /impeccable\.style/);
  const fallbackHome = temp("home-frontend");
  write(fallbackHome, ".claude/skills/frontend-design/SKILL.md", "# frontend-design\n");
  const fallback = runHome(fallbackHome, root, "--brief", "2-inline-row");
  assert.match(fallback.stdout, /Impeccable is not installed\. Call the frontend-design skill with the Skill tool \(frontend-design\) and follow it before you write anything\./);
  assert.match(fallback.stdout, /puts each beside its reference/);
});

