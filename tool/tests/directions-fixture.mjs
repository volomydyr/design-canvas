/**
 * A small product with a question map of two pages and a directions file of two directions, for the tests of one plan per
 * direction, the reviewer's go and the builder's brief (explore-directions, explore-go, explore-brief).
 *
 *   import { project, run, MAP, DIRECTIONS } from "./directions-fixture.mjs";
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after } from "node:test";
import { fileURLToPath } from "node:url";

import { recordAsked, recordNoReferences } from "../explore-go.mjs";

export const TOOL = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
export const write = (root, file, text) => {
  mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  writeFileSync(path.join(root, file), text);
};
export const temp = (name) => {
  const dir = mkdtempSync(path.join(tmpdir(), `${name}-`));
  made.push(dir);
  return dir;
};

/** The product: two pages, their parts, and kept reference pictures for each page. */
export function project({ map = MAP, directions = DIRECTIONS } = {}) {
  const root = temp("directions");
  write(root, "package.json", JSON.stringify({ name: "planner", private: true }));
  write(root, "components/ui/button.tsx", "export const Button = (p: any) => <button {...p} />;\n");
  write(root, "components/ui/card.tsx", "export const Card = (p: any) => <div {...p} />;\n");
  write(root, "lib/tasks.ts", "export function tasks() {\n  return [];\n}\n");
  write(root, "app/page.tsx", 'import { Card } from "@/components/ui/card";\nexport default function Page() {\n  return <Card>Tasks</Card>;\n}\n');
  write(root, "app/done/page.tsx", 'import { Card } from "@/components/ui/card";\nexport default function Done() {\n  return <Card>Done</Card>;\n}\n');
  for (const name of ["listly-inbox.png", "listly-done.png", "boardy-columns.png", "boardy-archive.png"]) write(root, `design-canvas/evidence/tasks/${name}`, "png");
  mkdirSync(path.join(root, "design-canvas", "project"), { recursive: true });
  if (map) write(root, "design-canvas/project/explore/tasks/map.json", JSON.stringify(map, null, 2));
  if (directions) write(root, "design-canvas/project/explore/tasks/directions.json", JSON.stringify(directions, null, 2));
  return root;
}

/** explore-map.mjs on the fixture's map, as a session runs it. */
export const run = (root, ...args) => spawnSync(process.execPath, [path.join(TOOL, "explore-map.mjs"), "--canvas", "tasks", ...args, "--project", root], { encoding: "utf8" });
/** The same, with a home folder of the test's own (where the person's skills and plugins are looked for). */
export const runHome = (home, root, ...args) =>
  spawnSync(process.execPath, [path.join(TOOL, "explore-map.mjs"), "--canvas", "tasks", ...args, "--project", root], { encoding: "utf8", env: { ...process.env, HOME: home } });

const page = (id, surface, file, references) => ({
  id,
  surface,
  title: `How Does ${surface} Start a Task?`,
  note: `Today ${surface} has no way to start a task`,
  asked: "two ways to start a task, on the open list and on the done list",
  options: 2,
  references,
  today: { route: id === "start" ? "/" : "/done" },
  slot: `${file}:3`,
  reuse: [{ what: "The card", file: "components/ui/card.tsx" }],
  states: [{ id: "default", label: "Tasks Listed", source: `${file}:3` }],
  cases: [],
});

/** The map as a session writes it before any plan: two pages, the references the reviewer gave for each. */
export const MAP = {
  canvas: "tasks",
  title: "Tasks",
  note: "Where a new task is started from.",
  questions: [
    page("start", "The Tasks Page", "app/page.tsx", ["design-canvas/evidence/tasks/listly-inbox.png", "design-canvas/evidence/tasks/boardy-columns.png"]),
    page("finish", "The Done Page", "app/done/page.tsx", ["design-canvas/evidence/tasks/listly-done.png", "design-canvas/evidence/tasks/boardy-archive.png"]),
  ],
};

const LOOK = {
  case: "product look",
  font: "Inter, the product's own",
  icons: "Lucide, the product's own set",
  illustrations: "none: the list keeps the product's own card with words only",
  sources: [
    { what: "Inter", found: "https://fonts.google.com/specimen/Inter", asked: true },
    { what: "Lucide", found: "https://lucide.dev/" },
  ],
};

/** A desktop foundation of the product's own grays and blue, and a second one of its own for the other direction. */
export const FOUNDATIONS = {
  first: {
    type: { display: 32, title: 24, heading: 18, body: 15, secondary: 13, caption: 12 },
    margin: 24,
    spacing: [4, 8, 12, 16, 24, 32],
    radius: [6, 12],
    colors: { ground: "#f8fafc", surface: "#ffffff", text: "#0f172a", textSecondary: "#475569", accent: "#2563eb", onAccent: "#ffffff" },
  },
  second: {
    type: { display: 36, title: 26, heading: 20, body: 16, secondary: 14, caption: 12 },
    margin: 32,
    spacing: [4, 8, 16, 24, 40],
    radius: [4],
    colors: { ground: "#fafaf9", surface: "#ffffff", text: "#1c1917", textSecondary: "#57534e", accent: "#0f766e", onAccent: "#ffffff" },
  },
};

/** Two directions, each said once, with each page's own parts. */
export const DIRECTIONS = {
  directions: [
    {
      id: "1-header-sheet",
      label: "Header Sheet",
      note: "A New Task button in the header opens a side sheet",
      differs:
        "The only direction that keeps the list untouched and moves starting a task into the page header, where a primary button opens a side sheet over the dimmed list",
      references: [
        { ref: "listly-inbox.png", of: "Listly, the inbox", takes: "a single primary add button at the header's right end, and a sheet that slides over the list", page: "start" },
        { ref: "listly-done.png", of: "Listly, the done list", takes: "the header keeps its add button even on a list of finished items, quiet in gray", page: "finish" },
      ],
      look: LOOK,
      reuse: [
        { what: "The primary button", file: "components/ui/button.tsx" },
        { what: "The card the list sits in", file: "components/ui/card.tsx" },
      ],
      edges: ["a very long task name wraps to two lines in the row and is cut with an ellipsis in the sheet title"],
      foundation: FOUNDATIONS.first,
      pages: {
        start: {
          answers: "A New Task button in the page header opens the form in a side sheet while the list stays in view",
          screen: [
            { part: "Page header", does: "the title Tasks on the left, the count of open tasks under it, and a primary New Task button on the right that opens the side sheet" },
            { part: "Task list", does: "each task as one row with its checkbox, name, due date and owner avatar; a press on a row opens the task" },
            { part: "Side sheet", does: "slides in from the right over a dimmed list, holds the task form with name, due date and owner, and Save and Cancel at its foot" },
          ],
          states: { default: "the header button sits above a full list of tasks, the sheet closed, the list scrolls under a fixed header" },
        },
        finish: {
          answers: "The same header button on the done list starts a task without leaving the finished ones",
          screen: [
            { part: "Page header", does: "the title Done on the left, the count of finished tasks under it, and a gray New Task button on the right" },
            { part: "Done list", does: "each finished task as one row with its check, name and the day it was finished, newest first" },
            { part: "Side sheet", does: "the same sheet as on the open list, sliding over the dimmed done list, with Save and Cancel at its foot" },
          ],
          states: { default: "a list of finished tasks under the header, the gray button on the right, the sheet closed" },
        },
      },
    },
    {
      id: "2-inline-row",
      label: "Inline Row",
      note: "An inline empty first row takes the new task's name in place",
      differs:
        "The only direction where a task starts inside the list itself: an empty first row takes the new name in place and saves on Enter, with no form and no button in the header",
      references: [
        { ref: "boardy-columns.png", of: "Boardy, the column view", takes: "an always-present add row at the top of a column that turns into a text field on a press", page: "start" },
        { ref: "boardy-archive.png", of: "Boardy, the archive", takes: "the archive keeps an add row at its top, so a finished item can be followed by a new one", page: "finish" },
      ],
      look: LOOK,
      reuse: [{ what: "The card the list sits in", file: "components/ui/card.tsx" }],
      edges: ["pressing Escape in the empty row clears what was typed and keeps the row in place"],
      foundation: FOUNDATIONS.second,
      pages: {
        start: {
          answers: "An empty row at the top of the list takes the new task's name in place, with no form at all",
          screen: [
            { part: "Page header", does: "the title Tasks and the count of open tasks, with no button of its own in this direction" },
            { part: "New task row", does: "an empty first row with a plus icon and the placeholder New task; typing a name and pressing Enter saves it" },
            { part: "Task list", does: "the rows under the new task row, each with its checkbox, name, due date and owner avatar, unchanged" },
          ],
          states: { default: "the empty row sits first above the full list, its placeholder in gray, the cursor not yet in it" },
        },
        finish: {
          answers: "The done list starts with the same empty row, so a new task follows the finished ones in place",
          screen: [
            { part: "Page header", does: "the title Done and the count of finished tasks, with no button in the header at all" },
            { part: "New task row", does: "the same empty first row with a plus icon; a name typed there becomes an open task and moves to the open list" },
            { part: "Done list", does: "the finished tasks under the row, each with its check, name and the day it was finished" },
          ],
          states: { default: "the empty row first, the finished tasks under it newest first, nothing typed yet" },
        },
      },
    },
  ],
};

/** A transcript line: an assistant call, a tool's result, or a message the person typed. */
export const call = (command, id = "t1") => JSON.stringify({ type: "assistant", message: { role: "assistant", content: [{ type: "tool_use", id, name: "Bash", input: { command } }] } });
export const result = (id = "t1", text = "ok") => JSON.stringify({ type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: text }] } });
export const typed = (text) => JSON.stringify({ type: "user", message: { role: "user", content: text } });

/* ------------------------------------------------------------------ an exploration without reference pictures */

const STRUCTURE_TEXT = (structure) =>
  `The reviewer was asked once for reference pictures or products they like and said they have none; nothing is kept under the evidence, so this direction is built from the product itself: ${structure}`;

/**
 * The fixture with no reference the reviewer gave, as a session might write it: the map's pages name none, direction 1 keeps a
 * picture for the open list only and describes the rest (`referencesNote`), direction 2 has no picture at all (`{ none }`). Every
 * part of it is refused: a direction is built only from reference pictures.
 */
export function noReferenceFixture() {
  const map = JSON.parse(JSON.stringify(MAP));
  for (const question of map.questions) delete question.references;
  const directions = JSON.parse(JSON.stringify(DIRECTIONS));
  const [first, second] = directions.directions;
  first.references = first.references.filter((ref) => ref.page === "start");
  first.referencesNote = STRUCTURE_TEXT("a quiet add button in the header that opens a sheet over the list");
  second.references = { none: STRUCTURE_TEXT("an always-present add row at the top of the list that saves on Enter") };
  return { map, directions };
}

/** Asks for references and then answers that there are none, the way --ask-references and --no-references do: always refused. */
export function recordNone(root, slug = "tasks") {
  const canvasDir = path.join(root, "design-canvas");
  recordAsked({ canvasDir, slug, now: new Date(Date.now() - 60_000) });
  return recordNoReferences({ canvasDir, slug });
}
