/**
 * The copies guard: product work never adds a hand-drawn copy of a part the Design System has (tool/copies-guard.mjs).
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { bespokeReason, copiesVerdict, rawJobs } from "../copies-guard.mjs";

const set = (name) => ({ id: name.toLowerCase(), name, source: `components/ui/${name.toLowerCase()}.tsx` });
const shared = {
  button: { set: set("Button"), file: "components/ui/button.tsx", under: ["components/ui/primitive-button.tsx"] },
  "text field": { set: set("Input"), file: "components/ui/input.tsx", under: [] },
  dialog: { set: set("Dialog"), file: "components/ui/dialog.tsx", under: [] },
};
const index = { components: { "components/ui/button.tsx": { example: { file: "app/tasks/page.tsx", line: 12, text: '<Button variant="ghost">\n  Save\n</Button>' } } } };
const page = (body) => `import { Button } from "@/components/ui/button";\n\nexport function TasksPage() {\n  return (\n    <main>\n${body}\n    </main>\n  );\n}\n`;
const judge = (before, after, rel = "app/tasks/page.tsx") => copiesVerdict({ rel, before, after, shared, index });

test("an edit that adds a hand-drawn button is refused, naming the shared part and a real place it is used", () => {
  const before = page('      <Button onClick={() => save()}>Save</Button>');
  const after = page('      <Button onClick={() => save()}>Save</Button>\n      <button className="rounded px-3" onClick={() => cancel()}>Cancel</button>');
  const verdict = judge(before, after);
  assert.deepEqual(verdict.refused.map((one) => [one.job, one.part, one.added]), [["button", "Button", 1]]);
  assert.match(verdict.message, /draws a button with Button \(components\/ui\/button\.tsx\)/);
  assert.match(verdict.message, /as app\/tasks\/page\.tsx:12 does: <Button variant="ghost">/);
  assert.match(verdict.message, /add that look to the part as a variant, never a copy/);
  assert.match(verdict.message, /design-canvas:bespoke <why>/);
});

test("old copies never block an edit: only the count going up does", () => {
  const before = page('      <button onClick={() => a()}>A</button>\n      <button onClick={() => b()}>B</button>');
  assert.equal(judge(before, before.replace(">A<", ">Apple<")).message, null, "an edit near old copies");
  assert.equal(judge(before, page('      <button onClick={() => a()}>A</button>')).message, null, "taking one out");
  assert.equal(judge(before, page('      <button>A</button>\n      <button>B</button>\n      <button>C</button>')).refused[0].added, 1);
});

test("the shared part's own file, the files it is built on, and the canvas's own files are never refused", () => {
  const raw = page("      <button>Go</button>");
  assert.equal(judge("", raw, "components/ui/button.tsx").message, null);
  assert.equal(judge("", raw, "components/ui/primitive-button.tsx").message, null);
  assert.equal(judge("", raw, "design-canvas/project/explore/tasks/start/1-header.tsx").message, null);
  assert.equal(judge("", raw, "app/tasks/page.test.tsx").message, null);
  assert.equal(judge("", raw, "lib/helpers.ts").message, null);
});

test("an element is a copy only of the job it does: a role of its own, a hidden or file input, a checkbox input", () => {
  assert.deepEqual(rawJobs('<button role="tab">A</button><input type="hidden" /><input type="file" /><input type="checkbox" /><input value={v} /><textarea />'), {
    toggle: 1,
    "text field": 2,
  });
  assert.equal(judge(page(""), page('      <button role="tab">Tasks</button>\n      <input type="file" hidden />')).message, null);
  assert.deepEqual(judge(page(""), page("      <textarea value={note} />")).refused.map((one) => one.part), ["Input"]);
  /* No shared part for the job: nothing to name, nothing refused. */
  assert.equal(judge(page(""), page("      <table><tbody /></table>")).message, null);
});

test("a new component whose root is a hand-drawn control is a new copy; one built on the shared part is not", () => {
  const before = page("");
  const fake = `${before}\nexport const FancyButton = ({ onPress }: { onPress: () => void }) => (\n  <div role="button" tabIndex={0} onClick={onPress} />\n);\n`;
  assert.deepEqual(judge(before, fake).refused.map((one) => [one.name, one.job]), [["FancyButton", "button"]]);
  const built = `${before}\nexport function SaveButton() {\n  const [busy] = useState<boolean>(false);\n  return <Button disabled={busy}>Save</Button>;\n}\n`;
  assert.equal(judge(before, built).message, null);
});

test("a file marked bespoke with a reason is allowed and says why, for the hand-over; a bare marker is not enough", () => {
  const after = page("      {/* design-canvas:bespoke the camera shutter is a round control drawn over live video */}\n      <button>Shoot</button>");
  const verdict = judge(page(""), after);
  assert.equal(verdict.message, null);
  assert.equal(verdict.bespoke, "the camera shutter is a round control drawn over live video");
  assert.equal(bespokeReason("// design-canvas:bespoke\n"), null);
  assert.notEqual(judge(page(""), `// design-canvas:bespoke\n${page("      <button>Shoot</button>")}`).message, null);
});
