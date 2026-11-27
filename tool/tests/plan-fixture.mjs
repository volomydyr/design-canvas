/**
 * Requirement plans for test maps: every option of a question map carries a whole plan (explore-map.mjs, `planProblems`), so a test
 * whose subject is something else writes its map through `withPlans` and its round is not refused for a missing plan.
 *
 *   import { withPlans } from "./plan-fixture.mjs";
 *   write(root, "design-canvas/project/explore/tasks/map.json", JSON.stringify(withPlans(MAP)));
 *
 * Each plan is made from the question itself: its states, its reused file (or the slot's file), and a reference picture of its
 * own, which `withReferences` keeps on disk.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import path from "node:path";

import { recordGo, recordPrinted } from "../explore-go.mjs";

const SCREEN = [
  ["Heading", "the section title and the one line under it that says what the section holds today"],
  ["Main control", "the control this option is about, placed where the option puts it, opening the product's own form"],
  ["List", "every row of the product's data in its usual order, each row showing its name and its status"],
  ["Footer", "the secondary actions of the section, kept in the product's own buttons and wording"],
];

/**
 * A file of the product the plan can name as reused: the question's own reused files, its slot's file, its states' sources, in
 * that order; with `root`, the first of them that exists there, else the first file of the project's own.
 */
function reusedFile(question, root) {
  const candidates = [
    ...(question.reuse ?? []).map((one) => one?.file),
    typeof question.slot === "string" ? question.slot : null,
    ...(question.states ?? []).map((state) => state?.source),
  ]
    .filter((one) => typeof one === "string")
    .map((one) => one.replace(/:\d+$/, ""));
  if (!root) return candidates[0] ?? "package.json";
  /* With none of them on disk, the first file of the project's own, outside the canvas's folder. */
  const first = (dir, depth) => {
    let entries = [];
    try {
      entries = readdirSync(path.join(root, dir), { withFileTypes: true }).filter((entry) => !entry.name.startsWith(".") && !["design-canvas", "node_modules"].includes(entry.name));
    } catch {
      return undefined;
    }
    const file = entries.find((entry) => entry.isFile());
    if (file) return path.posix.join(dir, file.name);
    if (depth >= 4) return undefined;
    for (const entry of entries.filter((one) => one.isDirectory())) {
      const found = first(path.posix.join(dir, entry.name), depth + 1);
      if (found) return found;
    }
    return undefined;
  };
  return candidates.find((one) => existsSync(path.join(root, one))) ?? first("", 0) ?? "package.json";
}

/* What each option of a fixture differs by, and the structure it is built around: each its own, as the plan check requires. */
const DIFFERS = [
  "The only option that puts the main control in the header, above everything, so it is found before the list is read",
  "The only option that folds the controls into each row, so every row carries its own action beside its name",
  "The only option that gathers the rows into groups under bold labels, with the main control at the foot of each group",
  "The only option that lays the rows out as a grid of square tiles, two across, with the control as the first tile",
  "The only option that keeps a summary strip pinned at the top and the rows as a single dense table under it",
  "The only option that splits the section into two tabs, open and done, with the control floating at the bottom right",
];
const STRUCTURES = [
  "the list leads the screen, its rows in one column, with the main button in the header",
  "each row carries its own action at its end, and the header holds only the title",
  "rows are grouped into sections under bold labels, the main action at the foot of each group",
  "a grid of square cards leads the screen, the first card being the main action",
  "a summary bar stays at the top and a dense table of rows sits below it",
  "two tabs at the top split open and done, the main button floating at the bottom",
];

/** The kept reference picture of the n-th option of `question`, under design-canvas/evidence/<slug>/. */
export const referenceName = (question, n) => `references/${question.id}/reference-${n + 1}.png`;

/** One option's whole plan for `question`, the n-th (from 0), keeping the entry's own `answers` and `from`. */
export function fullPlan(question, n, entry = {}, root) {
  const states = Object.fromEntries((question.states ?? []).map((state) => [state.id, `option ${n + 1} shows the ${state.label ?? state.id} state with the same parts, filled from the product's own data`]));
  const file = reusedFile(question, root);
  return {
    ...entry,
    answers: entry.answers ?? `Option ${n + 1} answers the question with its own arrangement of the section`,
    differs: DIFFERS[n % DIFFERS.length],
    screen: SCREEN.map(([part, does]) => ({ part, does: `${does}, as drawn by option ${n + 1}` })),
    states,
    reuse: [{ what: "The product part the option builds from", file }],
    references: [{ ref: referenceName(question, n), of: `the ${question.surface ?? question.id} screen of reference product ${n + 1}`, takes: `the structure where ${STRUCTURES[n % STRUCTURES.length]}` }],
    look: { case: "product look", font: "Inter, the product's own", icons: "Lucide, the product's own set", illustrations: "none, this section shows only words and icons" },
  };
}

/** The map with every question's plan entries made whole plans. `root` (optional) picks a reused file that exists there. */
export function withPlans(map, root) {
  return {
    ...map,
    questions: (map?.questions ?? []).map((question) =>
      question && typeof question === "object" && Array.isArray(question.plan)
        ? { ...question, plan: question.plan.map((entry, n) => fullPlan(question, n, entry, root)) }
        : question,
    ),
  };
}

/**
 * The reference pictures every plan this fixture writes names, kept under design-canvas/evidence/<slug>/references/ for the map on
 * disk: an option is planned only from kept reference pictures.
 */
export function withReferences(root, slug) {
  const canvasDir = path.join(root, "design-canvas");
  const map = JSON.parse(readFileSync(path.join(canvasDir, "project", "explore", slug, "map.json"), "utf8"));
  for (const question of map.questions ?? [])
    for (const [n] of (Array.isArray(question.plan) ? question.plan : []).entries()) {
      const file = path.join(canvasDir, "evidence", slug, referenceName(question, n));
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, PNG);
    }
}

/* The smallest picture: one white pixel. */
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");

/**
 * The reviewer's go to the map on disk, as `explore-map.mjs --print` then `--go` record it, for a test whose subject is a first
 * round of something else: without it the round stops at the go (explore-go.mjs).
 */
export function withGo(root, slug) {
  const canvasDir = path.join(root, "design-canvas");
  const map = JSON.parse(readFileSync(path.join(canvasDir, "project", "explore", slug, "map.json"), "utf8"));
  recordPrinted({ canvasDir, slug, map });
  recordGo({ canvasDir, slug, map });
}

/**
 * Beside pictures for every option file of the exploration on disk, dated an hour ahead so later edits of the options in the test
 * stay older, for a test whose subject is a first round of something else: without them the round stops at the beside check
 * (beside.mjs).
 */
export function withBeside(root, slug) {
  const folder = path.join(root, "design-canvas", "project", "explore", slug);
  const ahead = new Date(Date.now() + 3_600_000);
  for (const question of readdirSync(folder, { withFileTypes: true }).filter((one) => one.isDirectory())) {
    for (const name of readdirSync(path.join(folder, question.name)).filter((one) => /^\d+[-_][a-z0-9_-]+\.[a-z]+$/.test(one))) {
      /* The id as every adapter names it: the file's name without its extension, a Dart file's underscores as dashes. */
      const id = name.replace(/\.[a-z]+$/, "").replace(/_/g, "-");
      const file = path.join(root, "design-canvas", "evidence", slug, "built", id, `beside-${question.name}.jpg`);
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, "jpg");
      utimesSync(file, ahead, ahead);
    }
  }
}
