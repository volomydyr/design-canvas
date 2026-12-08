/**
 * References of the same content, and what each lends.
 *
 *   node --test tool/tests/r38-xrefkind.test.mjs
 *
 * What these tests prove:
 *   - A plan for a page of a product's photos whose references are settings screens (their job lines echoing the page's job, their
 *     notes describing settings) is refused before any option is built, naming the content and a search by content and job; the
 *     same plan with photo-gallery screens passes. A page whose content says only "settings" is refused.
 *   - A reference kept for a control's shape is allowed only as "secondary" and never counts toward a page's three screens; a
 *     product the reviewer typed in their own words is kept that way with a note, while one only accepted as an offered option is not.
 *   - A reference that names nothing it lends, or a part the page's plan does not hold, is refused; an option whose file never
 *     draws a control its reference lends is refused by the option check, and the round's seen.json needs a line per cited
 *     reference.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

import { lentControlProblems, ownTextsOfLine, referenceKindProblems, referenceSeenProblems } from "../explore-brief.mjs";
import { directionPatternProblems, seenProblems } from "../explore-map.mjs";
import { DIRECTIONS as TASKS, project as tasksProject, run as tasksRun, write } from "./directions-fixture.mjs";

const TOOL = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const TS_FROM = process.env.CANVAS_TEST_PROJECT && path.join(process.env.CANVAS_TEST_PROJECT, "node_modules", "typescript");

const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

const PAGE_JOB = "the media editor: choose which photos and videos customers see and how the assistant picks them";
const MAP = {
  canvas: "media",
  title: "Media",
  questions: [{ id: "media", surface: "Studio, Media", pageKind: "detail", job: PAGE_JOB, content: "the photos and videos of one product" }],
};
const SCREEN = [
  { part: "Choice row", does: "a two way choice between showing everything and letting the assistant pick" },
  { part: "Media grid", does: "every photo and video as a tile with its verdict shown or left out" },
  { part: "Left out", does: "the items the assistant left out in their own group with a show anyway action" },
];
const PATTERN = (from) => ({
  navigation: "the studio panel's own sections stacked down the side of the page",
  leads: "the choice row leads the panel and the media grid follows under it",
  grouping: "every photo and video as a tile in a grid read left to right",
  actions: "the choice sits on its own row at the top with the grid's actions on each tile",
  from,
});

/** A direction after one product, its three references for the media page. */
const direction = (id, app, refs) => ({ id, app, references: refs, look: { illustrations: "the product's own photos and videos" }, pages: { media: { screen: SCREEN, pattern: PATTERN(refs.map((ref) => ref.ref)) } } });
const ref = (name, app, extra) => ({ ref: `references/media/${name}.png`, of: `${app}, ${name}`, kind: "detail", page: "media", ...extra });

/* The run this fixes: a settings product's screens, each job line echoing the page's own words. */
const SETTINGS = direction("1-settings", "Formly", [
  ref("formly-ai-row", "Formly", { job: "the media editor where the assistant's choice is set", content: "query settings of a workspace", takes: "a title, a one line hint and a two way segmented control at its right", lends: { what: "control", part: "Choice row", control: "segmented" } }),
  ref("formly-threshold", "Formly", { job: "the media editor where a rule's number is set", content: "answer format settings", takes: "a threshold number field shown beside the switch it governs", lends: { what: "control", part: "Choice row", control: "number field" } }),
  ref("formly-prefs", "Formly", { job: "the media editor where preferences are toggled", content: "task preferences of a team", takes: "a small italic line of explanation set beside each control", lends: { what: "layout", part: "Choice row" } }),
]);
const SETTINGS_NOTES = [
  "- formly-ai-row.png: settings dialog, sections with a bold title; each row a title, a hint and a segmented control",
  "- formly-threshold.png: the same dialog lower down, a number field beside a switch",
  "- formly-prefs.png: module settings, small switches with an italic line beside each",
];
/* The fix: a photo manager's screens, which show and curate photos. */
const GALLERY = direction("2-gallery", "Snapbook", [
  ref("snapbook-album", "Snapbook", { job: "the album editor where photos are chosen to show", content: "an album's photos and videos", takes: "a grid of photo tiles with a shown or hidden mark on each tile", lends: { what: "layout", part: "Media grid" } }),
  ref("snapbook-hidden", "Snapbook", { job: "the album editor where hidden photos are kept apart", content: "the hidden photos of an album", takes: "hidden photos gathered in their own group under the album with an unhide action", lends: { what: "pattern", part: "Left out" } }),
  ref("snapbook-auto", "Snapbook", { job: "the album editor where the best photos are picked for you", content: "photos the app picked as the best", takes: "a two way switch between all photos and featured photos above the grid", lends: { what: "control", part: "Choice row", control: "switch" } }),
]);
const GALLERY_NOTES = [
  "- snapbook-album.png: an album of a trip, photos and videos as tiles, each with a small eye mark",
  "- snapbook-hidden.png: the hidden group of an album, its photos dimmed with Unhide on each",
  "- snapbook-auto.png: the album's All photos and Featured switch over the grid of photos",
];

function canvas(notes) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "dc-r38-xrefkind-"));
  made.push(dir);
  const canvasDir = path.join(dir, "design-canvas");
  mkdirSync(path.join(canvasDir, "evidence", "media", "references", "media"), { recursive: true });
  writeFileSync(path.join(canvasDir, "evidence", "media", "references", "media", "notes.md"), `${notes.join("\n")}\n`);
  return { canvasDir, slug: "media" };
}

const clone = (value) => JSON.parse(JSON.stringify(value));

test("settings screens for a photo page are refused before any option is built; photo-manager screens pass", () => {
  const at = canvas([...SETTINGS_NOTES, ...GALLERY_NOTES]);
  const kind = referenceKindProblems(MAP, [SETTINGS], { ...at, texts: [] });
  assert.equal(kind.problems.length, 3);
  for (const line of kind.problems) {
    assert.match(line, /^direction 1-settings: reference "references\/media\/formly-[a-z-]+\.png" shows .+, and media shows the photos and videos of one product: a reference is a screen of a product that shows the same content/);
    assert.match(line, /a Mobbin search by the content and the job: "the photos and videos of one product the media editor/);
  }
  /* The page's three screens: none of the settings screens count, so the floor refuses too. */
  const plan = directionPatternProblems(MAP, [SETTINGS], at);
  assert.ok(plan.some((line) => /0 reference screen\(s\) of a detail or an editor that do its job; keep at least 3 of Formly's/.test(line)), plan.join("\n"));

  assert.deepEqual(referenceKindProblems(MAP, [GALLERY], { ...at, texts: [] }).problems, []);
  assert.deepEqual(directionPatternProblems(MAP, [GALLERY], at), []);
});

test("a job line that echoes the page is not enough: the notes must show the content too", () => {
  const at = canvas(SETTINGS_NOTES);
  const echoed = clone(SETTINGS);
  /* The plan claims photos, the notes describe a settings dialog. */
  for (const one of echoed.references) one.content = "photos and videos of a product";
  const { problems } = referenceKindProblems(MAP, [echoed], { ...at, texts: [] });
  assert.equal(problems.length, 3);
  assert.match(problems[0], /its line in notes\.md names nothing of the photos and videos of one product \("- formly-ai-row\.png: settings dialog/);
});

test("a page's content of only generic words is refused, and a reference without content is refused", () => {
  const map = clone(MAP);
  map.questions[0].content = "all of its settings";
  assert.ok(referenceKindProblems(map, [GALLERY], { texts: [] }).problems.some((line) => /^page media: "content" says what the page shows/.test(line)));
  map.questions[0].content = "settings and options";
  assert.ok(referenceKindProblems(map, [GALLERY], { texts: [] }).problems.some((line) => /^page media: "content"/.test(line)));
  const bare = clone(GALLERY);
  delete bare.references[0].content;
  assert.ok(referenceKindProblems(MAP, [bare], { texts: [] }).problems.some((line) => /snapbook-album\.png" says no "content"/.test(line)));
});

test("a reference kept for a control's shape is secondary: allowed beside same-content screens, never counted", () => {
  const at = canvas([...SETTINGS_NOTES, ...GALLERY_NOTES]);
  const mixed = clone(GALLERY);
  mixed.references.push({ ...clone(SETTINGS.references[0]), of: "Formly, ai row", secondary: true });
  const kind = referenceKindProblems(MAP, [mixed], { ...at, texts: [] });
  assert.deepEqual(kind.problems, []);
  assert.equal(kind.secondary(mixed.references[3]), true);
  assert.equal(kind.counts(mixed.references[3]), false);
  /* It does not name the direction's product, and that is allowed for a secondary one only. */
  assert.deepEqual(directionPatternProblems(MAP, [mixed], at), []);
  /* Secondary screens alone never fill the floor. */
  const only = clone(SETTINGS);
  for (const one of only.references) one.secondary = true;
  assert.ok(directionPatternProblems(MAP, [only], at).some((line) => /0 reference screen\(s\)/.test(line)));
});

const answerLine = (answer, annotations = {}) =>
  JSON.stringify({
    type: "user",
    message: { role: "user", content: [{ type: "tool_result", tool_use_id: "q1", content: "answered" }] },
    toolUseResult: {
      questions: [{ question: "Which references?", options: [{ label: "Those three (Recommended)" }, { label: "Search for others" }] }],
      answers: { "Which references?": answer },
      annotations,
    },
  });

test("the reviewer's own words: a typed message or their own answer counts, an offered option they picked does not", () => {
  assert.deepEqual(ownTextsOfLine(answerLine("Those three (Recommended)")), []);
  assert.deepEqual(ownTextsOfLine(answerLine("use Formly and Snapbook")), ["use Formly and Snapbook"]);
  assert.deepEqual(ownTextsOfLine(answerLine("Search for others", { "Which references?": { notes: "Formly please" } })), ["Formly please"]);
  assert.deepEqual(ownTextsOfLine(JSON.stringify({ type: "user", message: { role: "user", content: "I like Formly" } })), ["I like Formly"]);
  assert.deepEqual(ownTextsOfLine(JSON.stringify({ type: "user", isSidechain: true, message: { role: "user", content: "Formly" } })), []);
});

test("a product the reviewer typed is kept as secondary with one note; an accepted recommendation is still refused", () => {
  const at = canvas([...SETTINGS_NOTES, ...GALLERY_NOTES]);
  const named = referenceKindProblems(MAP, [SETTINGS, GALLERY], { ...at, texts: ["I like Formly for this"] });
  assert.deepEqual(named.problems, []);
  assert.equal(named.notes.length, 1);
  assert.match(named.notes[0], /^Formly, which the reviewer named, shows .+: its screens are kept as secondary references and never count toward a page's three/);
  assert.equal(named.counts(SETTINGS.references[0]), false);
  /* Picked from an offered list: the agent's pick, refused. */
  const offered = referenceKindProblems(MAP, [SETTINGS], { ...at, texts: ownTextsOfLine(answerLine("Those three (Recommended)")) });
  assert.equal(offered.problems.length, 3);
  /* Read from a transcript folder: the same answer. */
  const folder = mkdtempSync(path.join(os.tmpdir(), "dc-r38-transcripts-"));
  made.push(folder);
  writeFileSync(path.join(folder, "s.jsonl"), `${answerLine("Those three (Recommended)")}\n`);
  process.env.CANVAS_TRANSCRIPTS = folder;
  try {
    assert.equal(referenceKindProblems(MAP, [SETTINGS], at).problems.length, 3);
    writeFileSync(path.join(folder, "s.jsonl"), `${answerLine("Those three (Recommended)")}\n${JSON.stringify({ type: "user", message: { role: "user", content: "keep Formly" } })}\n`);
    assert.deepEqual(referenceKindProblems(MAP, [SETTINGS], at).problems, []);
  } finally {
    delete process.env.CANVAS_TRANSCRIPTS;
  }
});

test("a reference that names nothing it lends, or a part the plan does not hold, is refused", () => {
  const plain = clone(GALLERY);
  delete plain.references[0].lends;
  plain.references[1].lends = { what: "pattern", part: "Footer" };
  plain.references[2].lends = { what: "control", part: "Choice row", control: "knob" };
  const { problems } = referenceKindProblems(MAP, [plain], { texts: [] });
  assert.equal(problems.length, 3);
  assert.match(problems[0], /snapbook-album\.png" names nothing it lends: "lends": \{ "what": "control" \| "layout" \| "pattern" \| "picture"/);
  assert.match(problems[1], /snapbook-hidden\.png" lends to "Footer", which is no part of its page's "screen" \(choice row, media grid, left out\)/);
  assert.match(problems[2], /snapbook-auto\.png" lends a control and names none of switch, radio/);
});

test("an option that never draws a control its reference lends is refused; one that draws it passes", () => {
  const plan = direction("5-per-item", "Snapbook", [
    ref("snapbook-radios", "Snapbook", { content: "an album's photos", lends: { what: "control", part: "Choice row", control: "radio" } }),
    ref("snapbook-checks", "Snapbook", { content: "an album's photos", lends: { what: "control", part: "Media grid", control: "checkbox" } }),
    ref("snapbook-grid", "Snapbook", { content: "an album's photos", lends: { what: "layout", part: "Media grid" } }),
  ]);
  const drawsNeither = `import { SegmentedControl } from "@/components/ui/segmented";\nimport { Switch } from "@/components/ui/switch";\nexport default function Option() { return <div><SegmentedControl /><Switch /></div>; }\n`;
  const lines = lentControlProblems({ direction: plan, page: "media", text: drawsNeither, file: "media/5-per-item.tsx" });
  assert.equal(lines.length, 2);
  assert.match(lines[0], /^media\/5-per-item\.tsx: reference "references\/media\/snapbook-radios\.png" lends a radio to "Choice row", and the option draws no radio/);
  assert.match(lines[1], /snapbook-checks\.png" lends a checkbox to "Media grid", and the option draws no checkbox/);
  const drawsBoth = `import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";\nimport { Checkbox } from "@/components/ui/checkbox";\nexport default function Option() { return <RadioGroup><RadioGroupItem value="a" /><Checkbox /></RadioGroup>; }\n`;
  assert.deepEqual(lentControlProblems({ direction: plan, page: "media", text: drawsBoth }), []);
  /* A reference for another page is not this page's to draw. */
  assert.deepEqual(lentControlProblems({ direction: plan, page: "other", text: drawsNeither }), []);
});

test("the round's seen.json needs, per option, a line for every reference it cites", () => {
  const state = { options: [{ key: "media/2-gallery", screen: "Studio, Media", label: "2 (Gallery)", picture: "x" }] };
  const missing = referenceSeenProblems({ state, lines: { "media/2-gallery": { first: "a", differs: "b" } }, directions: [GALLERY] });
  assert.equal(missing.length, 3);
  assert.match(missing[0], /^Studio, Media in option 2 \(Gallery\): "refs" says 0 words for "references\/media\/snapbook-album\.png": say where on this option's picture what it lends shows \(layout, "Media grid"\)/);
  const refs = Object.fromEntries(GALLERY.references.map((one) => [one.ref, "the grid of tiles under the choice row, each with its mark"]));
  refs[GALLERY.references[2].ref] = "the switch";
  const short = referenceSeenProblems({ state, lines: { "media/2-gallery": { refs } }, directions: [GALLERY] });
  assert.equal(short.length, 1);
  assert.match(short[0], /"refs" says 2 words for "references\/media\/snapbook-auto\.png"/);
  refs[GALLERY.references[2].ref] = "the All and Featured switch on the top row";
  assert.deepEqual(referenceSeenProblems({ state, lines: { "media/2-gallery": { refs } }, directions: [GALLERY] }), []);
});

test("one shared generic word is not the same content: a product's notification settings are not a product's photos", () => {
  const at = canvas(["- formly-ai-row.png: a product's notification settings, one switch per row"]);
  const one = direction("1-settings", "Formly", [{ ...SETTINGS.references[0], content: "a product's notification settings" }]);
  assert.match(referenceKindProblems(MAP, [one], { ...at, texts: [] }).problems[0], /shows a product's notification settings, and media shows the photos and videos of one product/);
});

test("the number field a reference lends is refused on an option that draws only a switch", () => {
  const text = `import { Switch } from "@/components/ui/switch";\nexport default function Option() { return <Switch />; }\n`;
  const lines = lentControlProblems({ direction: SETTINGS, page: "media", text });
  assert.equal(lines.length, 2);
  assert.match(lines[1], /formly-threshold\.png" lends a number field to "Choice row", and the option draws no number field/);
});

test("a direction after a product the reviewer named that shows other content still needs three same-content screens, and the note says how", () => {
  const at = canvas(SETTINGS_NOTES);
  const kind = referenceKindProblems(MAP, [SETTINGS], { ...at, texts: ["Formly please"] });
  assert.deepEqual(kind.problems, []);
  assert.match(kind.notes[0], /so the direction follows a product that shows the photos and videos of one product as its "app"/);
  assert.ok(directionPatternProblems(MAP, [SETTINGS], at).some((line) => /0 reference screen\(s\)/.test(line)));
});

test("the round's seen check refuses an option whose seen.json line has no refs for its cited references", () => {
  const at = canvas(GALLERY_NOTES);
  const dir = path.join(at.canvasDir, "project", "explore", "media");
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, "directions.json"), JSON.stringify({ directions: [GALLERY] }));
  const state = { options: [{ key: "media/2-gallery", screen: "Studio, Media", label: "2 (Gallery)", picture: "x" }] };
  const line = { first: "the choice row over a grid of photo tiles", differs: "a grid of tiles replaces today's single list of media rows" };
  writeFileSync(path.join(dir, "seen.json"), JSON.stringify({ "media/2-gallery": line }));
  const { problems } = seenProblems({ ...at, state });
  assert.equal(problems.filter((one) => /"refs" says 0 words/.test(one)).length, 3);
  const refs = Object.fromEntries(GALLERY.references.map((one) => [one.ref, "on the grid of tiles under the choice row, each with its mark"]));
  writeFileSync(path.join(dir, "seen.json"), JSON.stringify({ "media/2-gallery": { ...line, refs } }));
  assert.deepEqual(seenProblems({ ...at, state }).problems, []);
});

test("the plan check prints the note for a product the reviewer typed, kept as a secondary reference", () => {
  const plan = JSON.parse(JSON.stringify(TASKS));
  plan.directions[0].references.push({
    ref: "notifly-prefs.png", of: "Notifly, preferences", takes: "a quiet row of toggles under one bold heading for each group", page: "start", kind: "list",
    job: "the home it opens on: the open list of tasks, read and added to", content: "email notification preferences", lends: { what: "layout", part: "Page header" },
  });
  const root = tasksProject({ directions: plan });
  made.push(root);
  write(root, "design-canvas/evidence/tasks/notifly-prefs.png", "png");
  const folder = mkdtempSync(path.join(os.tmpdir(), "dc-r38-said-"));
  made.push(folder);
  const said = (text) => writeFileSync(path.join(folder, "s.jsonl"), `${JSON.stringify({ type: "user", message: { role: "user", content: text } })}\n`);
  const env = (fn) => {
    process.env.CANVAS_TRANSCRIPTS = folder;
    try {
      return fn();
    } finally {
      delete process.env.CANVAS_TRANSCRIPTS;
    }
  };
  said("I like Notifly");
  assert.equal(env(() => tasksRun(root, "--from-directions")).status, 0);
  const checked = env(() => tasksRun(root, "--check"));
  assert.equal(checked.status, 0, checked.stderr);
  assert.match(checked.stdout, /^note: Notifly, which the reviewer named, shows email notification preferences, not the open tasks of a team: its screens are kept as secondary references/m);
  /* Not typed by the reviewer: refused, naming the content and the search. */
  said("go on");
  const refused = env(() => tasksRun(root, "--check"));
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /reference "notifly-prefs\.png" shows email notification preferences, and start shows the open tasks of a team/);
});

const withTs = TS_FROM && existsSync(TS_FROM) ? test : (name, run) => test(name, { skip: "set CANVAS_TEST_PROJECT to a project with typescript" }, run);

withTs("option-lint --direction refuses an option that never draws the control its reference lends", () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "dc-r38-lint-"));
  made.push(root);
  write(root, "package.json", JSON.stringify({ name: "studio", private: true }));
  write(root, "tsconfig.json", JSON.stringify({ compilerOptions: { paths: { "@/*": ["./*"] } } }));
  write(root, "components/ui/switch.tsx", "export const Switch = (p: any) => <button role=\"switch\" {...p} />;\n");
  write(root, "components/ui/radio.tsx", "export const RadioGroup = (p: any) => <div role=\"radiogroup\" {...p} />;\n");
  mkdirSync(path.join(root, "node_modules"), { recursive: true });
  symlinkSync(TS_FROM, path.join(root, "node_modules", "typescript"));
  write(root, "design-canvas/project/explore/media/map.json", JSON.stringify({ canvas: "media", title: "Media", questions: [{ id: "media", surface: "Studio, Media", title: "Media", options: 1, states: [{ id: "main", label: "Main" }] }] }));
  const plan = direction("1-gallery", "Snapbook", [ref("snapbook-radios", "Snapbook", { content: "an album's photos", lends: { what: "control", part: "Choice row", control: "radio" } })]);
  write(root, "design-canvas/project/explore/media/directions.json", JSON.stringify({ directions: [plan] }));
  spawnSync("git", ["init", "-q"], { cwd: root });
  const option = (body) =>
    write(root, "design-canvas/project/explore/media/media/1-gallery.tsx", `${body}\nexport default function Option() { return <div>${body.includes("RadioGroup") ? "<RadioGroup />" : "<Switch />"}</div>; }\n`);
  const lint = () => spawnSync(process.execPath, [path.join(TOOL, "option-lint.mjs"), "--canvas", "media", "--direction", "1-gallery", "--project", root], { encoding: "utf8" });
  option('import { Switch } from "@/components/ui/switch";');
  const refused = lint();
  assert.match(refused.stderr, /reference "references\/media\/snapbook-radios\.png" lends a radio to "Choice row", and the option draws no radio/, refused.stdout + refused.stderr);
  option('import { RadioGroup } from "@/components/ui/radio";');
  assert.doesNotMatch(lint().stderr, /lends a radio/);
});
