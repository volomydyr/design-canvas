/**
 * Options that each span several key screens are drawn by option on the Exploration tab.
 *
 *   node --test tool/tests/by-option.test.mjs
 *
 * What these tests prove:
 *   - A map of three questions (three pages) that share five options (the same option file names in each page's folder) gets five
 *     sections, one per option, named after it ("1. Wallet"), stacked vertically, each holding that option's three screens in
 *     question order, left to right. Only a section's first frame is numbered, and every frame counts in one panel, so there is
 *     one verdict per option and the Hand Off counts one per option.
 *   - A new take of a liked option (`from` in its option file) is a second row in that option's section, its own name, number and
 *     verdict on its row; a section of one row keeps one verdict. A take whose option has left gets its own section.
 *   - A one-question map keeps today's layout: one section, its options side by side, numbered, and no frame names its option.
 *   - The loop still works by option: a like on an option's section makes --next-round on one question keep that option on every
 *     page and set the others aside on every page, and a section of every option disliked hands over a --remove for each page.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

import { importCore } from "../declarations.mjs";
import { roundFrames } from "../explore-map.mjs";
import { handoffPrompt } from "../app/dist/handoff.mjs";

const TOOL = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
const scratch = () => {
  const dir = mkdtempSync(path.join(tmpdir(), "by-option-"));
  made.push(dir);
  return dir;
};
const write = (root, file, text) => {
  mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  writeFileSync(path.join(root, file), text);
};

const OPTIONS = [
  ["1-wallet", "Wallet"],
  ["2-ledger", "Ledger"],
  ["3-cards", "Cards"],
  ["4-timeline", "Timeline"],
  ["5-tiles", "Tiles"],
];
const PAGES = [
  ["budget", "Budget"],
  ["history", "History"],
  ["trends", "Trends"],
];
const question = ([id, surface]) => ({
  id,
  surface,
  title: `How should ${surface} look?`,
  note: "One look across the app",
  asked: "five looks for the key pages",
  options: OPTIONS.length,
  plan: OPTIONS.map(([, label]) => ({ answers: `${label} look` })),
  today: { route: `/${id}` },
  slot: "app/page.tsx:3",
  reuse: [],
  states: [{ id: "default", label: "As it opens", source: "app/page.tsx:3" }],
  cases: [{ case: "the page as it opens", states: ["default"] }],
});
const mapOf = (pages) => ({ canvas: "ledger", title: "Ledger", note: "One look across the key pages", questions: pages.map(question) });
const optionsOf = (pages) =>
  pages.flatMap(([page]) =>
    OPTIONS.map(([id, label]) => ({ question: page, id, file: `design-canvas/project/explore/ledger/${page}/${id}.tsx`, states: ["default"], fields: { label, note: `The ${label} look` } })),
  );

async function layoutOf(map, options) {
  const { explorations, reference } = roundFrames({ slug: "ledger", map, built: map.questions, options });
  const layout = await importCore("graph-layout.ts", scratch());
  /* Each page exists today, so the round declares its originals' flow beside the options, as a real round does. */
  const flows = reference?.screens?.length ? [reference] : [];
  const declaration = { title: "Ledger", note: "Ledger", viewport: { w: 1440, h: 900 }, frameScale: 1, flows, explorations };
  return { explorations, laid: layout.layoutExplorations(declaration) };
}

test("three pages sharing five options get five sections, one per option, each holding its three pages in question order", async () => {
  const { explorations, laid } = await layoutOf(mapOf(PAGES), optionsOf(PAGES));
  assert.equal(explorations.length, 3, "the declaration keeps one panel per question: verdicts, notes and rounds stay per question");
  assert.equal(laid.groups.length, OPTIONS.length);
  assert.deepEqual(laid.groups.map((group) => group.title), ["1. Wallet", "2. Ledger", "3. Cards", "4. Timeline", "5. Tiles"]);
  laid.groups.forEach((group, index) => {
    const [option] = OPTIONS[index];
    assert.deepEqual(group.nodes.map((node) => node.screen.id), PAGES.map(([page]) => `${page}-${option}`), "the option's pages, in question order");
    assert.ok(group.nodes.every((node) => node.y === group.nodes[0].y), "one row");
    assert.ok(group.nodes.every((node, at) => at === 0 || node.x > group.nodes[at - 1].x), "left to right");
    assert.equal(group.box.x, 0);
    if (index > 0) assert.ok(group.box.y >= laid.groups[index - 1].box.y + laid.groups[index - 1].box.h, "stacked vertically, never a grid");
    assert.deepEqual(group.nodes.map((node) => node.option), [index + 1, undefined, undefined], "one number per option");
    assert.deepEqual(group.nodes.map((node) => Boolean(node.supporting)), [false, true, true], "one verdict per option");
    assert.ok(group.nodes.every((node) => node.group.id === "budget"), "every frame counts in one panel, so the verdict buttons show");
  });
  assert.deepEqual(laid.groups[0].nodes.map((node) => node.screen.label), ["Wallet: Budget", "Wallet: History", "Wallet: Trends"], "each frame names its page");
  assert.deepEqual(laid.problems, []);
});

test("a new take of a liked option is a second row in that option's section, with its own name, number and verdict", async () => {
  const kept = OPTIONS.slice(0, 3);
  const takes = [
    ["4-wallet-bold", "Wallet, bolder", "1-wallet"],
    ["5-ledger-dense", "Ledger, denser", "2-ledger"],
    ["6-cards-soft", "Cards, softer", "3-cards"],
  ];
  const options = PAGES.flatMap(([page]) => [
    ...kept.map(([id, label]) => ({ question: page, id, file: `x/${page}/${id}.tsx`, states: ["default"], fields: { label, note: label } })),
    ...takes.map(([id, label, from]) => ({ question: page, id, file: `x/${page}/${id}.tsx`, states: ["default"], fields: { label, note: label, from } })),
  ]);
  const { laid } = await layoutOf(mapOf(PAGES), options);
  assert.deepEqual(laid.groups.map((group) => group.title), ["Wallet", "Ledger", "Cards"], "three sections, never one per take; a number names a row");
  laid.groups.forEach((group, index) => {
    const rows = [kept[index][0], takes[index][0]].map((id) => group.nodes.filter((node) => node.screen.byOption.id === id));
    assert.deepEqual(rows.map((row) => row.map((node) => node.screen.id)), rows.map((row, at) => PAGES.map(([page]) => `${page}-${[kept[index][0], takes[index][0]][at]}`)));
    assert.ok(rows[1][0].y > rows[0][0].y, "the take sits under the original");
    assert.ok(rows.every((row) => row.every((node) => node.y === row[0].y)), "each row is one row");
    assert.deepEqual(rows.map((row) => row.map((node) => node.option)), [[index * 2 + 1, undefined, undefined], [index * 2 + 2, undefined, undefined]], "each row has its own verdict");
    assert.equal(rows[1][0].screen.label, `${takes[index][1]}: Budget`, "the take is named by its own name");
    if (index > 0) assert.ok(group.box.y >= laid.groups[index - 1].box.y + laid.groups[index - 1].box.h);
  });
  /* A take whose option has left (only the take was kept) is a section of its own. */
  const alone = options.filter((one) => one.id !== "1-wallet");
  assert.deepEqual((await layoutOf(mapOf(PAGES), alone)).laid.groups.map((group) => group.title), ["Ledger", "Cards", "Wallet, bolder"]);
});

test("a one-question map keeps one section with its options side by side", async () => {
  const pages = PAGES.slice(0, 1);
  const { explorations, laid } = await layoutOf(mapOf(pages), optionsOf(pages));
  assert.ok(explorations[0].screens.every((screen) => !("byOption" in screen)), "no frame names its option");
  assert.equal(laid.groups.length, 1);
  const [group] = laid.groups;
  assert.equal(group.id, "explore-budget");
  assert.equal(group.title, "Budget");
  assert.deepEqual(group.nodes.map((node) => node.screen.id), OPTIONS.map(([id]) => `budget-${id}`));
  assert.deepEqual(group.nodes.map((node) => node.screen.label), OPTIONS.map(([, label]) => label));
  assert.ok(group.nodes.every((node) => node.y === group.nodes[0].y), "side by side");
  assert.deepEqual(group.nodes.map((node) => node.option), [1, 2, 3, 4, 5]);
  /* Options that differ per page never link: each page keeps its own section. */
  const apart = optionsOf(PAGES.slice(0, 2)).map((one) => (one.question === "history" ? { ...one, id: `${one.id}-h` } : one));
  const separate = await layoutOf(mapOf(PAGES.slice(0, 2)), apart);
  assert.deepEqual(separate.laid.groups.map((one) => one.id), ["explore-budget", "explore-history"]);
});

test("a like on an option's section keeps that option on every page in one --next-round, and every option disliked removes every page", () => {
  const root = scratch();
  write(root, "package.json", JSON.stringify({ name: "ledger", private: true }));
  write(root, "app/page.tsx", "export default function Page() {\n  return (\n    <main>Budget</main>\n  );\n}\n");
  mkdirSync(path.join(root, "node_modules"), { recursive: true });
  write(root, "design-canvas/project/explore/ledger/map.json", JSON.stringify(mapOf(PAGES)));
  for (const [page] of PAGES) for (const [id] of OPTIONS) write(root, `design-canvas/project/explore/ledger/${page}/${id}.tsx`, "export const option = {};\n");
  write(root, "design-canvas/comments/ledger.json", JSON.stringify({ comments: [{ id: "c1", screenId: "budget-2-ledger", kind: "like", note: "Liked." }] }));
  const run = (...args) => spawnSync(process.execPath, [path.join(TOOL, "explore-map.mjs"), "--canvas", "ledger", ...args, "--project", root], { encoding: "utf8" });
  const refused = run("--next-round", "history", "--keep", "1,2", "--options", "2");
  assert.notEqual(refused.status, 0, "the like on the Budget frame judges the option on History too");
  assert.match(refused.stderr, /budget: the reviewer liked 2-ledger on this panel/);
  const next = run("--next-round", "history", "--keep", "2", "--options", "1");
  assert.equal(next.status, 0, next.stderr);
  for (const [page] of PAGES) assert.deepEqual(readdirSync(path.join(root, "design-canvas/project/explore/ledger", page)), ["2-ledger.tsx"], `${page} keeps the liked option only`);
  const map = JSON.parse(readFileSync(path.join(root, "design-canvas/project/explore/ledger/map.json"), "utf8"));
  assert.deepEqual(map.questions.map((one) => one.options), [1, 1, 1]);
  assert.match(next.stdout, /budget, history, trends share their options/);
  const review = JSON.parse(readFileSync(path.join(root, "design-canvas/comments/ledger.json"), "utf8"));
  assert.ok(review.comments.find((one) => one.id === "c1").consumedAt, "the like is acted on once");

  /* The Hand Off: every option's section disliked, so every page goes. */
  const { explorations } = roundFrames({ slug: "ledger", map: mapOf(PAGES), built: mapOf(PAGES).questions, options: optionsOf(PAGES) });
  const screens = explorations.flatMap((one) => one.screens.map((screen) => ({ screen, groupId: one.id, groupTitle: one.title, view: "exploration", question: one.id })));
  const dislikes = OPTIONS.map(([id], at) => ({ id: `c${at + 1}`, kind: "dislike", screenId: `budget-${id}`, note: "Disliked." }));
  const { text, summary } = handoffPrompt({ canvas: "ledger", file: "design-canvas/comments/ledger.json", explore: true, mapped: true, comments: dislikes, removing: null, screens });
  for (const [page] of PAGES) assert.match(text, new RegExp(`--remove ${page}\\b`));
  assert.equal(summary, "5 disliked", "one verdict per option");
});
