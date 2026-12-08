/**
 * The steps an option's frames press are by name, never by position.
 *
 *   node --test tool/tests/explore-map-steps.test.mjs
 *
 * What these tests prove:
 *   - The map check refuses a step of today's that picks its control by position (`nth`, a selector by place such as
 *     `:nth-child`, a sibling combinator, a phone's `after=`/`before=`) on a question whose options are drawn inside the real
 *     screen, with one line naming the step and the reason.
 *   - The same steps by name (the control's words, a test id) pass, and so does a step that only waits.
 *   - The option frames press exactly the map's steps, so a direction that moves the control still opens the screen.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { mapProblems, positionalStep, roundFrames } from "../explore-map.mjs";

const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
const write = (root, file, text) => {
  mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  writeFileSync(path.join(root, file), text);
};
/** A Next app whose budget page holds the slot the options are drawn at. */
const project = () => {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "explore-map-steps-")));
  made.push(root);
  write(root, "package.json", JSON.stringify({ name: "web", private: true, dependencies: { next: "16.0.0" } }));
  write(root, "app/budget/page.tsx", "export default function Keypad() {\n  return <main className=\"keypad\">0</main>;\n}\n");
  mkdirSync(path.join(root, "design-canvas", "project"), { recursive: true });
  return root;
};
const question = (steps, extra = {}) => ({
  id: "keypad",
  surface: "The Category Keypad",
  title: "How Is an Amount Entered?",
  note: "Today a plain number pad",
  asked: "an amount entry that reads quickly",
  options: 2,
  plan: [{ answers: "One big amount" }, { answers: "Amount with quick picks" }],
  reuse: [],
  today: { route: "/budget", steps },
  slot: "app/budget/page.tsx#Keypad",
  states: [{ id: "default", label: "Amount Entered", new: true }],
  cases: [],
  ...extra,
});
const mapOf = (one) => ({ canvas: "piggy", title: "Piggy", note: "Budget and keypad", questions: [one] });
const problems = (steps, extra) => mapProblems(mapOf(question(steps, extra)), { root: project(), slug: "piggy" }).join("\n");

test("a step into an option's screen that presses by position is refused, one line with its reason", () => {
  const byPlace = problems([{ click: "css=.category-row:nth-child(2)" }]);
  assert.match(
    byPlace,
    /^question keypad: today step 1 \(click "css=\.category-row:nth-child\(2\)"\) presses by position: "css=\.category-row:nth-child\(2\)" picks by place \(:nth-child\), and every option's frame presses it on a page a direction may rearrange, where it misses\. Press by name: the control's words \(\{ "click": "<its words>" \}\) or a test id every direction keeps \("css=\[data-testid=<id>\]", "tag=<id>" on a phone\)$/m,
  );
  assert.equal(byPlace.split("\n").length, 1, byPlace);
  assert.match(problems([{ click: "css=.category-row", nth: 1 }]), /today step 1 \(click "css=\.category-row"\) presses by position: "nth": 1 picks one control of several by its place/);
  assert.match(problems([{ click: "css=.row + .row" }]), /picks by place \(the sibling combinator "\+"\)/);
  assert.match(problems([{ click: "Edit", within: "ul > li:last-child" }]), /"ul > li:last-child" picks by place \(:last-child\)/);
  assert.match(problems([{ waitFor: "css=main" }, { click: "css=li:first-of-type" }]), /today step 2 \(click "css=li:first-of-type"\)/, "the step is named by its number");
});

test("the same steps by name pass: the control's words, a test id, a text match and a wait", () => {
  assert.equal(problems([{ click: "Groceries" }]), "");
  assert.equal(problems([{ click: "css=[data-testid=category-groceries]" }]), "");
  assert.equal(problems([{ click: "css=button:has-text(\"Food + Drinks\")" }, { waitText: "Groceries" }]), "", "words inside quotes are not selector syntax");
  assert.equal(problems([{ click: "css=[class~=row]" }]), "", "an attribute's operator is not a combinator");
});

test("a question drawn on a page of its own presses no step of today's in its options, so its steps are not held to it", () => {
  assert.doesNotMatch(problems([{ click: "css=.category-row:nth-child(2)" }], { standalone: true, slot: undefined }), /presses by position/);
});

test("a phone's step by what sits next to a control is positional; a tag and a name are not", () => {
  assert.match(positionalStep({ click: "after=Groceries" }, { native: true }) ?? "", /"after=Groceries" picks the control by what sits next to it/);
  assert.match(positionalStep({ click: "before=Total" }, { native: true }) ?? "", /picks the control by what sits next to it/);
  assert.equal(positionalStep({ click: "tag=category-groceries" }, { native: true }), null);
  assert.equal(positionalStep({ click: "Save", within: "Groceries + Dining" }, { native: true }), null, "a phone's within is a name, never a selector");
});

test("the option frames press the map's steps as written: by name, a moved row still opens the keypad", () => {
  const one = question([{ click: "Groceries" }, { waitText: "Amount" }]);
  const options = ["1-big-amount", "2-quick-picks"].map((id) => ({ question: "keypad", id, file: `design-canvas/project/explore/piggy/keypad/${id}.tsx`, states: ["default"], fields: { label: id, note: id } }));
  const { explorations } = roundFrames({ slug: "piggy", map: mapOf(one), built: [one], options });
  const frames = explorations.flatMap((section) => section.screens).filter((frame) => !frame.context);
  assert.equal(frames.length, 2);
  for (const frame of frames) assert.deepEqual(frame.steps, [{ click: "Groceries" }], frame.id);
});
