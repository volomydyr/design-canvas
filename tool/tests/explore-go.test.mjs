/**
 * No build before the go (explore-go.mjs; explore-map.mjs --print, --go, --brief; the hook's goGuard).
 *
 *   node --test tool/tests/explore-go.test.mjs
 *
 * What these tests prove:
 *   - --print records the plan it showed; --go records the go only for that plan, and says to show it first when it was not shown
 *     or has changed since; the brief refuses without the go, in one line that says to show the plan, wait, and run --go.
 *   - A go holds through small wording edits, and is cleared by a new direction, a new page, a rewritten difference or a screen
 *     that gained a part; an exploration already photographed in an earlier round needs no new go.
 *   - The transcript reading counts only a message the person typed after the call that ran --print for that canvas: a tool's
 *     result, a skill's load, a picture's caption, the harness's own text, a subagent's lines and a --print for another canvas do
 *     not count; a message sent while the agent worked does; stream-json lines with a clock in front are read too.
 *   - The hook refuses --go before the plan was shown and before the person answered, each in one line, lets it run once they
 *     answered, and lets it through when the transcript cannot be read.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";

import { goLine } from "../explore-map.mjs";
import { answeredAfterPrint, answeredInFile, goFile, goProblem, isPersonMessage, noReferencesRecorded, planChanges, planSnapshot, printsPlan, readGo, recordAsked, recordGo, recordNoReferences, recordPrinted, REFERENCES_QUESTION, sameness } from "../explore-go.mjs";
import { plansFromDirections, mapWithPlans } from "../directions.mjs";
import { DIRECTIONS, MAP, TOOL, call, noReferenceFixture, project, result, run, temp, typed, write } from "./directions-fixture.mjs";

const clone = (value) => JSON.parse(JSON.stringify(value));
const PLANNED = mapWithPlans(MAP, plansFromDirections(DIRECTIONS.directions, MAP, { slug: "tasks" }).plans);

test("a go holds through a wording fix, and a new direction, a new page, a rewritten difference or a new screen part clears it", () => {
  const before = planSnapshot(PLANNED);
  assert.deepEqual(planChanges(before, planSnapshot(PLANNED)), []);
  const reworded = clone(PLANNED);
  reworded.questions[0].plan[0].differs = reworded.questions[0].plan[0].differs.replace("primary button", "main button");
  reworded.questions[0].plan[0].screen[0].does += ", in bold";
  reworded.questions[1].plan[1].answers = "A different line about the done list entirely";
  reworded.questions[0].plan[1].look = { ...reworded.questions[0].plan[1].look, font: "Geist" };
  assert.deepEqual(planChanges(before, planSnapshot(reworded)), [], "small edits keep the go");
  const grown = clone(PLANNED);
  grown.questions[0].plan.push({ ...grown.questions[0].plan[1], option: "3-board" });
  assert.deepEqual(planChanges(before, planSnapshot(grown)), ['direction 3-board was added on "start"']);
  const rewritten = clone(PLANNED);
  rewritten.questions[1].plan[0].differs = "Tasks are started from a floating round button at the bottom right corner of every page";
  assert.deepEqual(planChanges(before, planSnapshot(rewritten)), ['what makes 1-header-sheet different on "finish" was rewritten']);
  const part = clone(PLANNED);
  part.questions[0].plan[1].screen.push({ part: "Footer", does: "a footer with the count of tasks and a link to the archive" });
  assert.deepEqual(planChanges(before, planSnapshot(part)), ['the screen of 2-inline-row on "start" gained or lost a part']);
  const page = clone(PLANNED);
  page.questions.push({ ...page.questions[0], id: "archive" });
  assert.deepEqual(planChanges(before, planSnapshot(page)), ['the page "archive" was added']);
  assert.ok(sameness("one two three four five six seven eight nine ten", "one two three four five six seven eight nine eleven") >= 0.7);
});

test("--go is held to the plan --print showed, and the brief refuses without it", () => {
  const root = project();
  assert.equal(run(root, "--from-directions").status, 0);
  const early = run(root, "--go");
  assert.equal(early.status, 1);
  assert.match(early.stderr, /the plan of tasks was never shown, so there is nothing to say go to: show the directions with .*explore-map\.mjs --canvas tasks --print, end your turn and wait for the reviewer's answer/);
  const brief = run(root, "--brief", "1-header-sheet");
  assert.equal(brief.status, 1);
  assert.match(brief.stderr, /^explore-map: nothing is built before the reviewer's go: show the directions with .* --print, end your turn and wait for the reviewer's answer, then record it with .* --go \(it works once they have answered after the plan was shown, also when their first message already said to go ahead\)\n$/);
  write(root, "design-canvas/evidence/tasks/base.md", "Each direction owns src/looks/<name>.tsx and src/looks/<name>.css.\n");
  const printed = run(root, "--print");
  assert.equal(printed.status, 0, printed.stderr);
  assert.match(printed.stdout, /Show these directions in chat, then end your turn and wait for the reviewer's answer: nothing is built before it\. Once they have answered, record it with .* --go\.\n$/);
  const canvasDir = path.join(root, "design-canvas");
  assert.ok(readGo(canvasDir, "tasks").printed);
  /* A direction added between the show and the go: the reviewer never saw it. */
  const grown = JSON.parse(readFileSync(path.join(canvasDir, "project/explore/tasks/map.json"), "utf8"));
  const kept = JSON.stringify(grown);
  grown.questions[0].plan[1].screen.push({ part: "Footer", does: "a footer with the count of tasks and a link to the archive" });
  writeFileSync(path.join(canvasDir, "project/explore/tasks/map.json"), JSON.stringify(grown));
  assert.match(run(root, "--go").stderr, /the plan changed since it was shown \(the screen of 2-inline-row on "start" gained or lost a part\), so the reviewer has not seen it/);
  writeFileSync(path.join(canvasDir, "project/explore/tasks/map.json"), kept);
  const go = run(root, "--go");
  assert.equal(go.status, 0, go.stderr);
  assert.match(go.stdout, /the reviewer's go is recorded for the tasks plan as it was shown\.\n[^]*Next, before anything else: start one builder per direction now, ALL IN ONE MESSAGE/, go.stdout);
  /* One ready line per direction, the whole prompt of its builder. */
  const prompts = go.stdout.split("\n").filter((line) => /^  You build direction /.test(line));
  assert.ok(prompts.length >= 2, go.stdout);
  for (const line of prompts) assert.match(line, /^  You build direction (\S+): run .*explore-map\.mjs --canvas tasks --brief \1 and follow it\.$/);
  assert.match(go.stdout, /If no groundwork fork ran before the print, write the groundwork's code yourself while they write/);
  /* The brief still refuses notes that went missing after the plan was shown. */
  rmSync(path.join(canvasDir, "evidence/tasks/base.md"));
  assert.match(run(root, "--brief", "1-header-sheet").stderr, /there are no groundwork notes yet \(design-canvas\/evidence\/tasks\/base\.md\)/);
});

test("the go is cleared when the map outgrows it, and an exploration photographed before needs none", () => {
  const root = project();
  const canvasDir = path.join(root, "design-canvas");
  recordPrinted({ canvasDir, slug: "tasks", map: PLANNED });
  assert.deepEqual(recordGo({ canvasDir, slug: "tasks", map: PLANNED }), { ok: true });
  assert.equal(goProblem({ canvasDir, slug: "tasks", map: PLANNED }), null);
  const grown = clone(PLANNED);
  grown.questions[1].plan.push({ ...grown.questions[1].plan[0], option: "3-board" });
  assert.match(goProblem({ canvasDir, slug: "tasks", map: grown }), /^the plan changed after the reviewer's go \(direction 3-board was added on "finish"\), so the go no longer covers it: show the directions with/);
  assert.equal(readGo(canvasDir, "tasks").go, undefined, "cleared, so the next try asks again");
  assert.match(goProblem({ canvasDir, slug: "tasks", map: PLANNED }), /^nothing is built before the reviewer's go/);
  /* Printing the plan again keeps a go that still covers it, and drops one that does not. */
  recordGo({ canvasDir, slug: "tasks", map: PLANNED });
  recordPrinted({ canvasDir, slug: "tasks", map: PLANNED });
  assert.ok(readGo(canvasDir, "tasks").go);
  recordPrinted({ canvasDir, slug: "tasks", map: grown });
  assert.equal(readGo(canvasDir, "tasks").go, undefined);
  /* Photographed in an earlier round: its options' frames are on record, and the next rounds follow the canvas's verdicts. */
  for (const question of ["start", "finish"]) for (const option of ["1-header-sheet", "2-inline-row"]) write(root, `design-canvas/project/explore/tasks/${question}/${option}.tsx`, "export const option = {};\n");
  write(root, "design-canvas/shots/tasks/manifest.json", JSON.stringify({ shots: [{ screenId: "start-1-header-sheet" }] }));
  assert.equal(goLine({ canvasDir, slug: "tasks", map: grown }), null);
  assert.ok(existsSync(goFile(canvasDir, "tasks")));
});

const PRINT = "node /x/design-canvas/tool/explore-map.mjs --canvas tasks --print";

test("only a message the person typed after the --print counts as their answer", () => {
  assert.deepEqual(answeredAfterPrint([typed("make five directions"), call(PRINT), result()], "tasks"), { printed: true, answered: false });
  assert.deepEqual(answeredAfterPrint([call(PRINT), result(), typed("go")], "tasks"), { printed: true, answered: true });
  assert.deepEqual(answeredAfterPrint([typed("go"), call("ls"), result()], "tasks"), { printed: false, answered: false }, "no plan shown");
  assert.deepEqual(answeredAfterPrint([call(PRINT, "a"), result("a"), typed("go"), call(PRINT, "b"), result("b")], "tasks"), { printed: true, answered: false }, "the last --print counts");
  const harness = [
    JSON.stringify({ type: "user", isMeta: true, message: { role: "user", content: [{ type: "text", text: "Base directory for this skill: /x" }] } }),
    JSON.stringify({ type: "user", isSynthetic: true, message: { role: "user", content: [{ type: "text", text: "[Image: original 1179x2676]" }] } }),
    JSON.stringify({ type: "user", message: { role: "user", content: [{ type: "text", text: "Base directory for this skill: /y" }] } }),
    JSON.stringify({ type: "user", message: { role: "user", content: [{ type: "text", text: "<system-reminder>later</system-reminder>" }] } }),
    JSON.stringify({ type: "user", isSidechain: true, message: { role: "user", content: "build the ledger" } }),
    JSON.stringify({ type: "user", parent_tool_use_id: "toolu_1", message: { role: "user", content: [{ type: "text", text: "go" }] } }),
    JSON.stringify({ type: "user", isCompactSummary: true, message: { role: "user", content: "summary" } }),
    JSON.stringify({ type: "attachment", attachment: { type: "queued_command", prompt: "a task finished", origin: { kind: "task-notification" } } }),
  ];
  assert.deepEqual(answeredAfterPrint([call(PRINT), result(), ...harness], "tasks"), { printed: true, answered: false });
  const queued = JSON.stringify({ type: "attachment", attachment: { type: "queued_command", prompt: "looks good, go", origin: { kind: "human" } } });
  assert.deepEqual(answeredAfterPrint([call(PRINT), queued, result()], "tasks"), { printed: true, answered: true }, "a message sent while the agent worked");
  /* Another canvas's plan, or a subagent's --print, is not this plan shown. */
  assert.deepEqual(answeredAfterPrint([call(PRINT.replace("tasks", "other")), result(), typed("go")], "tasks"), { printed: false, answered: false });
  const sidechain = JSON.stringify({ type: "assistant", isSidechain: true, message: { content: [{ type: "tool_use", id: "s", name: "Bash", input: { command: PRINT } }] } });
  assert.deepEqual(answeredAfterPrint([sidechain, typed("go")], "tasks"), { printed: false, answered: false });
  /* A stream-json log: a clock and a tab before each event. */
  assert.deepEqual(answeredAfterPrint([`12:00:01\t${call(PRINT)}`, `12:00:02\t${result()}`, `12:05:00\t${typed("go")}`], "tasks"), { printed: true, answered: true });
  assert.equal(isPersonMessage(typed("   ")), false);
  assert.equal(printsPlan("cd x && node design-canvas/tool/explore-map.mjs --canvas=tasks --check --print | head", "tasks"), true);
  assert.equal(printsPlan("node design-canvas/tool/explore-map.mjs --canvas tasks --plan start/1", "tasks"), false);
});

test("a transcript longer than one read is read backward until the --print, and an answer after it is found", () => {
  const dir = temp("long-transcript");
  const filler = Array.from({ length: 9000 }, (_, n) => result(`f${n}`, "x".repeat(1100)));
  const file = path.join(dir, "long.jsonl");
  writeFileSync(file, `${[call(PRINT), result(), ...filler, typed("go ahead")].join("\n")}\n`);
  assert.deepEqual(answeredInFile(file, "tasks"), { printed: true, answered: true });
  writeFileSync(file, `${[call(PRINT), result(), typed("go ahead"), ...filler].join("\n")}\n`);
  assert.deepEqual(answeredInFile(file, "tasks"), { printed: true, answered: true });
  writeFileSync(file, `${[typed("go ahead"), call(PRINT), result(), ...filler].join("\n")}\n`);
  assert.deepEqual(answeredInFile(file, "tasks"), { printed: true, answered: false });
  assert.equal(answeredInFile(path.join(dir, "none.jsonl"), "tasks"), null);
});

test("the hook lets --go run only once the person answered the plan shown, and says what to do otherwise", () => {
  const root = realpathSync(project());
  const dir = temp("transcripts");
  const transcript = (lines) => {
    const file = path.join(dir, `t-${Math.random().toString(36).slice(2)}.jsonl`);
    writeFileSync(file, `${lines.join("\n")}\n`);
    return file;
  };
  const go = `node ${path.join(TOOL, "explore-map.mjs")} --canvas tasks --go`;
  const hook = (file, command = go) =>
    spawnSync(process.execPath, [path.join(TOOL, "hook.mjs"), "--project", root], {
      cwd: root,
      encoding: "utf8",
      input: JSON.stringify({ hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command }, cwd: root, transcript_path: file }),
    });
  const loaded = JSON.stringify({ type: "user", message: { role: "user", content: [{ type: "text", text: `Base directory for this skill: ${path.dirname(TOOL)}\n\n# Design canvas` }] } });
  const reason = (out) => (out.stdout ? JSON.parse(out.stdout).hookSpecificOutput?.permissionDecisionReason ?? null : null);
  const never = reason(hook(transcript([loaded, typed("five directions please, build them without asking")])));
  assert.match(never, /^design-canvas: refused, --go records the reviewer's answer to the plan, and this session has not shown the tasks plan yet: run .*explore-map\.mjs --canvas tasks --print, show the directions in chat, end your turn and wait for the answer\. --go works once they have answered$/);
  const waiting = reason(hook(transcript([loaded, typed("five directions, build them without asking"), call(PRINT), result()])));
  assert.match(waiting, /^design-canvas: refused, the reviewer has not answered since the plan was shown \(--print\): end your turn with the directions in chat and wait for their answer\. --go works once they have answered, also when their first message already said to go ahead$/);
  assert.equal(reason(hook(transcript([loaded, call(PRINT), result(), typed("go")]))), null);
  assert.equal(reason(hook(path.join(dir, "missing.jsonl"))), null, "a transcript that cannot be read lets it through");
  assert.equal(reason(hook(transcript([loaded]), `node ${path.join(TOOL, "explore-map.mjs")} --canvas tasks --check`)), null, "other commands are not judged");
});

test("the round: a first round without the go ends ROUND FAIL with the go line; a later round of a photographed exploration needs none", () => {
  const root = project();
  assert.equal(run(root, "--from-directions").status, 0);
  const round = () => spawnSync(process.execPath, [path.join(TOOL, "explore-round.mjs"), "--canvas", "tasks", "--project", root], { cwd: root, encoding: "utf8", timeout: 120_000, env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" } });
  const first = round();
  assert.equal(first.status, 1);
  assert.match(first.stderr, /explore-round: tasks cannot be built:\n {2}- nothing is built before the reviewer's go: show the directions with .*explore-map\.mjs --canvas tasks --print, end your turn and wait for the reviewer's answer, then record it with .* --go/);
  assert.match(first.stdout, /ROUND FAIL \(1 line\(s\) above to fix before anything is captured\)/);
  assert.doesNotMatch(first.stdout, /checking every option/, "stopped before the options are checked");
  /* Photographed in an earlier round: the next round runs on the canvas's verdicts, with no new go. */
  for (const question of ["start", "finish"]) for (const option of ["1-header-sheet", "2-inline-row"]) write(root, `design-canvas/project/explore/tasks/${question}/${option}.tsx`, "export const option = {};\n");
  write(root, "design-canvas/shots/tasks/manifest.json", JSON.stringify({ shots: [{ screenId: "start-1-header-sheet" }, { screenId: "finish-1-header-sheet" }] }));
  const later = round();
  assert.doesNotMatch(`${later.stdout}${later.stderr}`, /reviewer's go/);
  assert.match(later.stdout, /checking every option against the product's parts/, "past the gate");
});

test("an exploration starts only from reference pictures: the question asks for them, and --no-references is always refused", () => {
  const { map, directions } = noReferenceFixture();
  const root = realpathSync(project({ map, directions }));
  const canvasDir = path.join(root, "design-canvas");
  /* The question, word for word: it asks for pictures or Mobbin and says nothing starts without them. */
  const asked = run(root, "--ask-references");
  assert.equal(asked.status, 0);
  assert.ok(asked.stdout.includes(REFERENCES_QUESTION));
  assert.match(REFERENCES_QUESTION, /starts only from real reference screens/);
  assert.match(REFERENCES_QUESTION, /connect Mobbin/);
  assert.match(asked.stdout, /End your turn now and wait for the answer/);
  assert.match(asked.stdout, /Without reference pictures the exploration does not start/);
  /* Asked, answered "none": still refused, before and after any reply, with or without pictures on disk. */
  for (const one of [run(root, "--no-references"), (write(root, "design-canvas/evidence/tasks/references/start/listly-inbox.png", "png"), run(root, "--no-references"))]) {
    assert.equal(one.status, 1);
    assert.match(one.stderr, /refused: an exploration does not start without reference pictures\. Keep the reviewer's pictures, or screens found with Mobbin for the products they name, in design-canvas\/evidence\/tasks\/references\/<screen>\//);
  }
  assert.match(recordNoReferences({ canvasDir, slug: "tasks" }).problem, /^refused: an exploration does not start without reference pictures/);
  assert.equal(noReferencesRecorded(canvasDir, "tasks"), false, "no answer ever counts as having none");
  recordAsked({ canvasDir, slug: "tasks" });
  assert.equal(noReferencesRecorded(canvasDir, "tasks"), false);
});

