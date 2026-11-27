/**
 * Tests for an exploration's round and its end: a round marks the comments it worked after its capture (`--drain`, `--shown-on`),
 * a "more options" comment is worked on frames of the new section, a one-option frame's name never repeats another frame's,
 * `--remove` names the slot lines it leaves, `--done` gives one order that works, and `--retire` hands the canvas to the one
 * command that declares canvases, as a first delivery. The map check refuses a question id or context screen that clashes with the
 * canvas before any build; other ways to do one option (`variationsOf`) are refused only for identical pictures; the slot lines
 * are given in the one form that is local and draws nothing.
 *
 *   node --test tool/tests/explore-done.test.mjs
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { filesReachedFrom } from "../closure.mjs";
import { applyMoves, declaredFrames, planPins, shownOnProblems } from "../comment-integrity.mjs";
import { canvasProblems, doneSteps, firstDelivery, handedOverNotes, joinExploration, leavesHostCanvas, mapProblems, OPTION_REGISTRY, outermostAt, removeQuestion, retireExploration, recordVariations, roundFrames, slotForm, slotLineProblems, slotProblems, variationsProblems } from "../explore-map.mjs";
import { lineKind } from "../overlay.mjs";
import { PINS_FILE } from "../pin-stamp.mjs";
import { cleanupPartial, declareCanvas } from "../snap.mjs";
import { optionLookAlikes } from "../visual-delta.mjs";
import { withReferences, withPlans } from "./plan-fixture.mjs";

const TOOL = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
const write = (root, file, text) => {
  mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  writeFileSync(path.join(root, file), text);
};
const project = () => {
  const root = mkdtempSync(path.join(tmpdir(), "explore-done-"));
  made.push(root);
  write(root, "package.json", JSON.stringify({ name: "camera", private: true }));
  mkdirSync(path.join(root, "design-canvas", "project"), { recursive: true });
  return root;
};

const QUESTION = (id, surface, states) => ({
  id,
  surface,
  title: `${surface}?`,
  note: "n",
  options: 1,
  today: { route: "/camera" },
  slot: "app/camera/gate.tsx:83",
  states,
});
const MAP = {
  canvas: "camera",
  title: "Camera",
  note: "n",
  questions: [
    QUESTION("startup-card", "The Startup Card", [
      { id: "searching", label: "Searching" },
      { id: "nothing", label: "No Device Found" },
    ]),
    QUESTION("nothing-found", "No Device Found Screen", [{ id: "default", label: "No Device Found" }]),
  ],
};
const OPTION = (question, id, label) => ({ question, id, file: `design-canvas/project/explore/camera/${question}/${id}.tsx`, states: ["searching", "nothing", "default"], fields: { label, note: "n" } });

test("a comment asking for more options is worked on the new section's frames, which drain accepts like any frame of the canvas", () => {
  /* c2 sat on the old section's frame; its answer is a new section on the same canvas, photographed after the note. */
  const note = { id: "c2", screenId: "nothing-found-1-checklist", createdAt: "2026-11-05T09:35:00Z", shotHash: "old" };
  const shots = [
    { screenId: "nothing-found-1-checklist", capturedAt: "2026-11-05T09:30:00Z", hash: "old" },
    { screenId: "still-searching-1-keeps-looking", capturedAt: "2026-11-05T09:42:00Z", hash: "a" },
    { screenId: "still-searching-2-ask-for-help", capturedAt: "2026-11-05T09:42:00Z", hash: "b" },
  ];
  assert.deepEqual(shownOnProblems(note, ["still-searching-1-keeps-looking", "still-searching-2-ask-for-help"], shots), []);
  assert.match(shownOnProblems(note, undefined, shots)[0], /--shown-on c2:<frame>/);
});

test("an exploration round refuses --drain without the frames that show a note's fix before it builds anything, and --shown-on alone", () => {
  const root = project();
  const run = (...args) => spawnSync(process.execPath, [path.join(TOOL, "explore-round.mjs"), "--canvas", "camera", ...args, "--project", root], { encoding: "utf8" });
  write(root, "design-canvas/comments/camera.json", JSON.stringify({ comments: [{ id: "c4", screenId: "x", note: "Main button" }, { id: "c5", screenId: "y", kind: "like" }] }));
  const bare = run("--drain", "c4,c5");
  assert.equal(bare.status, 1);
  assert.match(bare.stderr, /c4: name the frames that show its fix with --shown-on c4:<frame>; for a comment asking for more options, the new section's frames/);
  assert.doesNotMatch(bare.stderr, /c5:/, "a like names no frame");
  assert.doesNotMatch(bare.stdout, /checking the install/, "refused before anything is built");
  assert.match(run("--shown-on", "c4:x").stderr, /--shown-on names where the fixes of the comments in --drain show: pass --drain <ids> with it/);
});

test("an exploration round closes a review round left open, so the next review round writes into a folder of its own", () => {
  const root = project();
  write(root, "design-canvas/rounds/camera/20261105-093127/open", "2026-11-05T09:31:27Z\n");
  write(root, "design-canvas/rounds/camera/20261105-090000/open", "older\n");
  const run = spawnSync(process.execPath, [path.join(TOOL, "explore-round.mjs"), "--canvas", "camera", "--project", root], { encoding: "utf8" });
  assert.match(run.stdout, /closed review round 20261105-093127, which did not pass/);
  assert.ok(!existsSync(path.join(root, "design-canvas/rounds/camera/20261105-093127/open")));
  assert.ok(existsSync(path.join(root, "design-canvas/rounds/camera/20261105-090000/open")), "only the newest round is the one a retry would continue");
});

test("a one-option frame named by its state takes its option's name too when another frame on the canvas has that name", () => {
  const options = [OPTION("startup-card", "1-device-in-the-card", "Device in the Card"), OPTION("nothing-found", "2-keeps-looking", "Keeps Looking")];
  const { explorations } = roundFrames({ slug: "camera", map: MAP, built: MAP.questions, options });
  const labels = explorations.flatMap((one) => one.screens.map((screen) => screen.label));
  assert.deepEqual(labels, ["Searching", "Device in the Card: No Device Found", "Keeps Looking: No Device Found"]);
  assert.equal(new Set(labels).size, labels.length, "every name once");
  /* Nothing to tell apart: the state's name alone. */
  const alone = roundFrames({ slug: "camera", map: { ...MAP, questions: [MAP.questions[1]] }, built: [MAP.questions[1]], options: [options[1]] });
  assert.equal(alone.explorations[0].screens[0].label, "No Device Found");
});

/* A canvas written by hand, as the exploration joins it: a flow of real screens. */
const handCanvas = (root) => {
  write(
    root,
    "design-canvas/project/canvases/camera.ts",
    `export const CameraCanvas = { title: "Camera", viewport: { w: 1280, h: 860 }, flows: [{ id: "camera-flow", title: "Camera", edges: [], screens: [
  { id: "connected", label: "Connected", route: "/camera?nearby=one" },
  { id: "device-connecting", label: "Connecting", route: "/camera?nearby=one&bluetooth=stuck", steps: [{ click: "Find My Device" }] },
] }] };\n`,
  );
  write(root, "design-canvas/project/flows.ts", 'import { CameraCanvas } from "./canvases/camera";\n\nexport const CANVASES = {\n  camera: CameraCanvas,\n};\n');
};

test("the map check refuses a question id that is a frame of the canvas, and a context screen that repeats a frame without saying so", async () => {
  const root = project();
  const canvasDir = path.join(root, "design-canvas");
  handCanvas(root);
  const map = {
    ...MAP,
    questions: [
      {
        ...MAP.questions[1],
        id: "connected",
        context: [{ id: "before-connect", label: "Before", route: "/camera?nearby=one&bluetooth=stuck", steps: [{ click: "Find My Device" }], expect: ["Connecting"] }],
      },
    ],
  };
  const problems = await canvasProblems({ canvasDir, slug: "camera", map });
  assert.match(problems.join("\n"), /question connected: its section id "connected" is also a frame id of the camera canvas.*give the question another id/);
  assert.match(problems.join("\n"), /context before-connect: it is the frame "device-connecting" of the camera canvas \(the same address and steps\): write "repeats": "device-connecting"/);
  /* Renamed, and the context screen said to repeat that frame: nothing is refused, and the frame carries `repeats`. */
  const fixed = { ...map, questions: [{ ...map.questions[0], id: "connected-moment", context: [{ ...map.questions[0].context[0], repeats: "device-connecting" }] }] };
  assert.deepEqual(await canvasProblems({ canvasDir, slug: "camera", map: fixed }), []);
  const { explorations } = roundFrames({ slug: "camera", map: fixed, built: fixed.questions, options: [OPTION("connected-moment", "1-bar", "Bar")] });
  assert.equal(explorations[0].screens.find((one) => one.context).repeats, "device-connecting");
  const wrong = { ...fixed, questions: [{ ...fixed.questions[0], context: [{ ...fixed.questions[0].context[0], repeats: "nowhere" }] }] };
  assert.match((await canvasProblems({ canvasDir, slug: "camera", map: wrong })).join("\n"), /repeats "nowhere", which is not a frame of the camera canvas/);
  /* No canvas of this name yet: nothing to clash with. */
  assert.deepEqual(await canvasProblems({ canvasDir, slug: "other", map }), []);
  /* The command a builder runs first says it, before any build. */
  write(root, "design-canvas/project/explore/camera/map.json", JSON.stringify(map));
  const check = spawnSync(process.execPath, [path.join(TOOL, "explore-map.mjs"), "--canvas", "camera", "--check", "--project", root], { encoding: "utf8" });
  assert.equal(check.status, 1);
  assert.match(check.stderr, /its section id "connected" is also a frame id/);
});

test("other ways to do one option may keep its frame: only identical pictures are refused there", async () => {
  const frames = (hashes) => hashes.map((hash, at) => ({ id: `wait-${at + 1}`, option: `${at + 1}-way`, state: "default", hash, file: "x.webp", box: null }));
  const panel = (hashes, extra = {}) => ({ id: "connected-wait", states: [{ id: "default", label: "Waiting" }], frames: frames(hashes), ...extra });
  const none = () => null;
  assert.deepEqual(await optionLookAlikes({ context: null, panels: [panel(["a", "b", "c"], { variationsOf: "connected/2-strip" })], picture: none }), []);
  assert.match(
    (await optionLookAlikes({ context: null, panels: [panel(["a", "b", "a"], { variationsOf: "connected/2-strip" })], picture: none })).join("\n"),
    /connected-wait: options 1-way and 3-way draw the same picture in Waiting, so they are one design/,
  );
  /* The map names it, and only in its one form. */
  const question = { ...MAP.questions[1], asked: "a", plan: [{ answers: "a" }], reuse: [], states: [{ id: "default", label: "Waiting", new: true }], cases: [{ case: "c", states: ["default"] }], today: null };
  delete question.slot;
  const base = { ...MAP, questions: [question] };
  assert.deepEqual(mapProblems({ ...base, questions: [{ ...question, variationsOf: "connected/2-strip" }] }, { root: project(), slug: "camera" }), []);
  assert.match(mapProblems({ ...base, questions: [{ ...question, variationsOf: "the strip" }] }, { root: project(), slug: "camera" }).join("\n"), /"variationsOf" names the one option/);
});

test("a like with --asked-for-more makes the panel's next options other ways to do the liked one", async () => {
  const root = project();
  const canvasDir = path.join(root, "design-canvas");
  const question = { ...MAP.questions[1], options: 2, asked: "ways to wait", plan: [{ answers: "a strip" }, { answers: "dots" }, { answers: "a ring" }], reuse: [], states: [{ id: "default", label: "Waiting", new: true }], cases: [{ case: "c", states: ["default"] }], today: null };
  delete question.slot;
  write(root, "design-canvas/project/explore/camera/map.json", JSON.stringify({ ...MAP, questions: [question] }));
  write(root, "design-canvas/project/explore/camera/nothing-found/1-strip.tsx", "export const states = {};\n");
  write(root, "design-canvas/project/explore/camera/nothing-found/2-dots.tsx", "export const states = {};\n");
  write(root, "design-canvas/comments/camera.json", JSON.stringify({ comments: [{ id: "c1", screenId: "nothing-found-1-strip", kind: "like", note: "Liked." }] }));
  const run = spawnSync(process.execPath, [path.join(TOOL, "explore-map.mjs"), "--canvas", "camera", "--next-round", "nothing-found", "--keep", "1", "--options", "3", "--asked-for-more", "--project", root], { encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  const map = JSON.parse(readFileSync(path.join(canvasDir, "project/explore/camera/map.json"), "utf8"));
  assert.equal(map.questions[0].variationsOf, "nothing-found/1-strip");
  /* Recorded with the like that asked, so the check holds it once the like is spent; the panel was photographed before. */
  write(root, "design-canvas/generated/explore-camera.json", JSON.stringify({ explorations: [{ id: "nothing-found", screens: [{ id: "nothing-found-1-strip" }, { id: "nothing-found-2-dots" }] }] }));
  assert.deepEqual((await variationsProblems({ canvasDir, slug: "camera", map })).problems, []);
  /* The next --next-round of the panel clears it: a later round of the same panel is judged as different patterns again. */
  write(root, "design-canvas/project/explore/camera/nothing-found/3-ring.tsx", "export const states = {};\n");
  write(root, "design-canvas/project/explore/camera/map.json", JSON.stringify({ ...map, questions: [{ ...map.questions[0], options: 2, plan: [{ answers: "a strip" }, { answers: "a ring" }] }] }));
  const again = spawnSync(process.execPath, [path.join(TOOL, "explore-map.mjs"), "--canvas", "camera", "--next-round", "nothing-found", "--keep", "1,3", "--options", "2", "--project", root], { encoding: "utf8" });
  assert.equal(again.status, 0, again.stderr);
  assert.equal(JSON.parse(readFileSync(path.join(canvasDir, "project/explore/camera/map.json"), "utf8")).questions[0].variationsOf, undefined);
  assert.deepEqual(JSON.parse(readFileSync(path.join(canvasDir, "rounds/variations-camera.json"), "utf8")), {});
});

test("variationsOf holds only on the reviewer's ask: never in a first round, never for an option not shown, never without an open note or a like", async () => {
  const root = project();
  const canvasDir = path.join(root, "design-canvas");
  const check = async (one = map) => (await variationsProblems({ canvasDir, slug: "camera", map: one })).problems.join("\n");
  const map = { ...MAP, questions: [{ ...MAP.questions[0], id: "wait-ways", variationsOf: "nothing-found/2-keeps-looking" }] };
  /* A first round: nothing was photographed yet. */
  assert.match(await check(), /names an option no earlier round of this exploration photographed/);
  write(root, "design-canvas/generated/explore-camera.json", JSON.stringify({ explorations: [{ id: "nothing-found", screens: [{ id: "nothing-found-2-keeps-looking" }, { id: "nothing-found-2-keeps-looking-searching" }] }] }));
  /* The review file as the canvas writes it, with its signed history. */
  const { commentPaths, readCommentFile, writeCommentFile } = await import(pathToFileURL(path.join(TOOL, "..", "core", "comment-file.mjs")).href);
  const paths = commentPaths(canvasDir, "camera");
  /* Shown, but nobody asked: self-declared, refused. A note on another option does not count, nor one already worked. */
  await writeCommentFile(paths, { comments: [{ id: "c3", screenId: "nothing-found-1-checklist", note: "More like this", createdAt: "2026-11-06T01:00:00Z" }] });
  assert.match(await check(), /no open note of the reviewer's on that option, not yet worked, asks for it/);
  await writeCommentFile(paths, { comments: [{ id: "c2", screenId: "nothing-found-2-keeps-looking", note: "Bigger", createdAt: "2026-11-06T01:00:00Z", consumedAt: "2026-11-06T01:10:00Z" }] }, "the reviewer replaced the notes", { removes: { reviewer: true } });
  assert.match(await check(), /not yet worked, asks for it/, "a drained note was answered already");
  /* The reviewer's open note on that option asks: accepted; once recorded, it holds after the note is approved (deleted). */
  await writeCommentFile(paths, { comments: [{ id: "c4", screenId: "nothing-found-2-keeps-looking-searching", note: "Show me other ways to do this one", createdAt: "2026-11-06T01:20:00Z" }] }, "the reviewer replaced the notes", { removes: { reviewer: true } });
  const asked = await variationsProblems({ canvasDir, slug: "camera", map });
  assert.deepEqual(asked.problems, []);
  assert.deepEqual(asked.accepted, [{ question: "wait-ways", option: "nothing-found/2-keeps-looking", by: "c4" }]);
  recordVariations(canvasDir, "camera", "wait-ways", asked.accepted[0]);
  await writeCommentFile(paths, { ...(await readCommentFile(paths)), comments: [] }, "approved c4", { removes: { reviewer: true } });
  assert.equal(await check(), "", "the signed history shows the note that asked");
  /* A record written by hand names a comment the history never held on that option: refused. */
  recordVariations(canvasDir, "camera", "wait-ways", { option: "nothing-found/2-keeps-looking", by: "c9" });
  assert.match(await check(), /not yet worked, asks for it/);
  /* The record names one option: pointing the field elsewhere needs its own ask. */
  recordVariations(canvasDir, "camera", "wait-ways", asked.accepted[0]);
  assert.match(await check({ ...map, questions: [{ ...map.questions[0], variationsOf: "nothing-found/3-ring" }] }), /no earlier round/);
});

test("an exploration round refuses a variationsOf nobody asked for before it builds anything", () => {
  const root = project();
  const question = { ...MAP.questions[1], id: "wait-ways", asked: "a", plan: [{ answers: "a" }], reuse: [], states: [{ id: "default", label: "Waiting", new: true }], cases: [{ case: "c", states: ["default"] }], today: null, variationsOf: "nothing-found/2-keeps-looking" };
  delete question.slot;
  write(root, "design-canvas/project/explore/camera/map.json", JSON.stringify(withPlans({ ...MAP, questions: [question] }, root)));
  withReferences(root, "camera");
  const run = spawnSync(process.execPath, [path.join(TOOL, "explore-round.mjs"), "--canvas", "camera", "--project", root], { encoding: "utf8" });
  assert.equal(run.status, 1);
  assert.match(run.stderr, /question wait-ways: "variationsOf": "nothing-found\/2-keeps-looking" names an option no earlier round of this exploration photographed/);
  assert.doesNotMatch(run.stdout, /checking the install/, "refused before anything is built");
});

test("--done: a like in a section of variations answers the section it came from, so one pick goes in and nothing is asked", async () => {
  const root = project();
  const canvasDir = path.join(root, "design-canvas");
  const parent = { ...MAP.questions[0], id: "device-card", surface: "The Device Card" };
  const child = { ...MAP.questions[0], id: "card-ways", surface: "Other Ways to Do the Switch", variationsOf: "device-card/2-one-switch" };
  const map = { ...MAP, questions: [parent, child] };
  for (const one of ["1-list", "2-one-switch", "3-steps"]) write(root, `design-canvas/project/explore/camera/device-card/${one}.tsx`, "export const states = {};\n");
  for (const one of ["1-big-switch", "2-toggle-row", "3-slider"]) write(root, `design-canvas/project/explore/camera/card-ways/${one}.tsx`, "export const states = {};\n");
  write(root, "design-canvas/comments/camera.json", JSON.stringify({ comments: [{ id: "c30", screenId: "card-ways-1-big-switch", kind: "like", note: "Liked." }] }));
  const { text } = await doneSteps({ canvasDir, slug: "camera", map });
  assert.match(text, /- Other Ways to Do the Switch: design-canvas\/project\/explore\/camera\/card-ways\/1-big-switch\.tsx, in place of the element/);
  assert.match(text, /- The Device Card: answered by the like in Other Ways to Do the Switch \(design-canvas\/project\/explore\/camera\/card-ways\/1-big-switch\.tsx\), which redesigns the same element: one pick goes in, nothing to ask/);
  assert.doesNotMatch(text, /ask the reviewer which one goes in/);
  /* Once --next-round cleared the field, the record still links the two. */
  recordVariations(canvasDir, "camera", "card-ways", { option: "device-card/2-one-switch", by: "c24" });
  const cleared = { ...map, questions: [parent, { ...child, variationsOf: undefined }] };
  assert.doesNotMatch((await doneSteps({ canvasDir, slug: "camera", map: cleared })).text, /ask the reviewer which one goes in/);
  /* Two sections that only share a slot are not linked: the other keeps its own question. */
  rmSync(path.join(canvasDir, "rounds"), { recursive: true, force: true });
  assert.match((await doneSteps({ canvasDir, slug: "camera", map: cleared })).text, /The Device Card: 3 options remain \(1-list, 2-one-switch, 3-steps\): ask the reviewer which one goes in/);

  /* After a refining round the like is spent and the variations are down to the liked one: that one is still the pick, for both. */
  recordVariations(canvasDir, "camera", "card-ways", { option: "device-card/2-one-switch", by: "c24" });
  rmSync(path.join(canvasDir, "project/explore/camera/card-ways/2-toggle-row.tsx"));
  rmSync(path.join(canvasDir, "project/explore/camera/card-ways/3-slider.tsx"));
  write(root, "design-canvas/comments/camera.json", JSON.stringify({ comments: [{ id: "c30", screenId: "card-ways-1-big-switch", kind: "like", note: "Liked.", consumedAt: "2026-11-06T02:00:00Z" }] }));
  const refined = (await doneSteps({ canvasDir, slug: "camera", map: cleared })).text;
  assert.match(refined, /- Other Ways to Do the Switch: design-canvas\/project\/explore\/camera\/card-ways\/1-big-switch\.tsx, in place of the element/);
  assert.match(refined, /- The Device Card: answered by the one option left in Other Ways to Do the Switch \(design-canvas\/project\/explore\/camera\/card-ways\/1-big-switch\.tsx\)/);
  assert.doesNotMatch(refined, /ask the reviewer/);

  /* A like in each of the two linked sections is two picks for one element: one line names both, and the reviewer is asked. */
  write(root, "design-canvas/comments/camera.json", JSON.stringify({ comments: [{ id: "c31", screenId: "card-ways-1-big-switch", kind: "like" }, { id: "c32", screenId: "device-card-3-steps", kind: "like" }] }));
  const both = (await doneSteps({ canvasDir, slug: "camera", map: cleared })).text;
  const warnings = both.split("\n").filter((line) => /each has a like/.test(line));
  assert.equal(warnings.length, 1, both);
  assert.match(warnings[0], /The Device Card and Other Ways to Do the Switch redesign the same element and each has a like \(.*device-card\/3-steps\.tsx, .*card-ways\/1-big-switch\.tsx\): only one goes in, so ask the reviewer which/);
  assert.doesNotMatch(both, /- (The Device Card|Other Ways to Do the Switch): design-canvas/, "neither is printed as a pick");
});

test("the slot lines are written in the one form that is local and draws nothing, chosen by where the element sits", () => {
  const form = slotForm("camera/connected", { outermost: false });
  assert.equal(form.open, '<CanvasSlot name="camera/connected" props={{ <the values the options need> }}>{/* design-canvas:local */}');
  assert.equal(form.close, "</CanvasSlot>{/* design-canvas:local */}");
  assert.equal(slotForm("camera/connected", { outermost: true }).close, "</CanvasSlot> // design-canvas:local");
  for (const line of [form.open, form.close, form.other]) assert.equal(lineKind(line), "local", line);
  /* Where the element sits, read from the code line before it. */
  const file = "export function Gate() {\n  return (\n    <Card>\n      <Moment />\n    </Card>\n  );\n}\n";
  assert.equal(outermostAt(file, 3), true, "after return (");
  assert.equal(outermostAt(file, 4), false, "inside <Card>");
  /* JavaScript expects an expression after `=`, a prop's `={` and a JSX `{`: there the closing line is a line comment. */
  assert.equal(outermostAt("function A() {\n  const el =\n    <p>Card</p>\n  return el;\n}", 3), true, "after =");
  assert.equal(outermostAt("function A() {\n  return <L header={\n    <p>Card</p>\n  } />;\n}", 3), true, "a prop's ={");
  assert.equal(outermostAt("function A() {\n  return (\n    <div>{\n      <p>Card</p>\n    }</div>\n  );\n}", 4), true, "a JSX {");
  /* A slot in place with a space before its marker is named: the space is drawn. */
  assert.match(slotLineProblems('      <CanvasSlot name="camera/connected" props={{}}> {/* design-canvas:local */}\n', "camera/connected").join(), /line 1: a space before \{\/\* design-canvas:local \*\/\} is drawn/);
  assert.deepEqual(slotLineProblems('      <CanvasSlot name="camera/connected" props={{}}>{/* design-canvas:local */}\n      </CanvasSlot> // design-canvas:local\n', "camera/connected"), []);
  /* A missing slot gets the exact lines for its place. */
  const root = project();
  write(root, "app/gate.tsx", file);
  const [missing] = slotProblems({ root, slug: "camera", questions: [{ id: "connected", slot: "app/gate.tsx:4", today: { route: "/camera" } }] });
  assert.match(missing, /<CanvasSlot name="camera\/connected" props=\{\{ <the values the options need> \}\}>\{\/\* design-canvas:local \*\/\}\n.*\n {6}<\/CanvasSlot>\{\/\* design-canvas:local \*\/\}\n/);
  assert.match(missing, /for one the outermost element of its expression .*, it is: <\/CanvasSlot> \/\/ design-canvas:local/);
});

test("an element whose statement ends with ';' gets the ';' on a line of its own before it is wrapped, and a placed slot with it inside is named", async () => {
  const esbuild = (await import("esbuild")).default ?? (await import("esbuild"));
  const root = project();
  for (const [file, text, line] of [
    ["app/one.tsx", "export function A() {\n  const el =\n    <p>Card</p>;\n  return el;\n}\n", 3],
    ["app/many.tsx", "export function A() {\n  const el =\n    <div>\n      <p>Card</p>\n    </div>;\n  return el;\n}\n", 3],
  ]) {
    write(root, file, text);
    const [problem] = slotProblems({ root, slug: "camera", questions: [{ id: "connected", slot: `${file}:${line}`, today: { route: "/camera" } }] });
    assert.match(problem, /ends its statement with ";" on line \d, which inside the slot would be drawn as text/);
    /* Placed as printed: the ";" on its own line after the slot. It compiles, every slot line is local, and the file without them still compiles. */
    const printed = problem.split("\n").map((one) => one.trim());
    const [open, close] = [printed.find((one) => one.startsWith("<CanvasSlot")).replace("<the values the options need>", ""), printed.find((one) => one.startsWith("</CanvasSlot>"))];
    const lines = text.split("\n");
    const end = Number(/on line (\d)/.exec(problem)[1]);
    const placed = [...lines.slice(0, line - 1), open, ...lines.slice(line - 1, end - 1), lines[end - 1].replace(/;\s*$/, ""), close, ";", ...lines.slice(end)].join("\n");
    await esbuild.transform(`const CanvasSlot = (p) => p.children;\n${placed}`, { loader: "tsx" });
    assert.ok([open, close].every((one) => lineKind(one) === "local"));
    await esbuild.transform(placed.split("\n").filter((one) => lineKind(one) !== "local").join("\n"), { loader: "tsx" });
    assert.deepEqual(slotLineProblems(placed, "camera/connected"), []);
  }
  /* A slot already placed with the ";" inside it is named by its line. */
  const inside = 'export function A() {\n  const el =\n    <CanvasSlot name="camera/connected" props={{}}>{/* design-canvas:local */}\n    <p>Card</p>;\n    </CanvasSlot> // design-canvas:local\n  return el;\n}\n';
  assert.match(slotLineProblems(inside, "camera/connected").join(), /line 4: the element's statement ends with ";" inside the slot, where it is drawn as text on every frame/);
  /* A comment after the ";" is caught before placing, and moves with it. */
  write(root, "app/note.tsx", "export function A() {\n  const el =\n    <p>Card</p>; // the card\n  return el;\n}\n");
  const [noted] = slotProblems({ root, slug: "camera", questions: [{ id: "connected", slot: "app/note.tsx:3", today: { route: "/camera" } }] });
  assert.match(noted, /ends its statement with ";" and a comment on line 3/);
  assert.match(noted, /\n {6}; \/\/ the card\n/);
});

test("--done names the ';' a slot moved, to put back where the team's file has it", async () => {
  const root = project();
  const canvasDir = path.join(root, "design-canvas");
  write(
    root,
    "app/gate.tsx",
    'export function A() {\n  const el =\n    <CanvasSlot name="camera/connected" props={{}}>{/* design-canvas:local */}\n    <p>Card</p>\n    </CanvasSlot> // design-canvas:local\n    ;\n  return el;\n}\n',
  );
  const question = { ...MAP.questions[1], id: "connected", slot: "app/gate.tsx:4", today: { route: "/camera" } };
  write(root, "design-canvas/project/explore/camera/connected/1-card.tsx", "export const states = {};\n");
  const { text } = await doneSteps({ canvasDir, slug: "camera", map: { ...MAP, questions: [question] } });
  assert.match(text, /and put the ";" of app\/gate\.tsx:6 back at the end of the element's last line \(line 4, right above the slot's closing line\), where the team's file has it/);
  /* A slot that moved nothing gets no such line. */
  write(root, "app/gate.tsx", 'export function A() {\n  return (\n    <CanvasSlot name="camera/connected" props={{}}>{/* design-canvas:local */}\n    <p>Card</p>\n    </CanvasSlot> // design-canvas:local\n  );\n}\n');
  assert.doesNotMatch((await doneSteps({ canvasDir, slug: "camera", map: { ...MAP, questions: [question] } })).text, /put the ";"/);
});

test("--remove names the CanvasSlot lines its section leaves in the app's file", async () => {
  const root = project();
  const canvasDir = path.join(root, "design-canvas");
  write(root, "design-canvas/project/explore/camera/map.json", JSON.stringify(MAP));
  write(root, "design-canvas/project/explore/camera/nothing-found/1-checklist.tsx", "export const states = {};\n");
  const removed = await removeQuestion({ canvasDir, slug: "camera", questionId: "nothing-found" });
  assert.equal(removed.slot, '<CanvasSlot name="camera/nothing-found"> in app/camera/gate.tsx (around line 83)');
});

test("--done gives one order: build, take out the named slots, retire, then snap.mjs declares and captures the real screens", async () => {
  const root = project();
  const canvasDir = path.join(root, "design-canvas");
  write(root, "design-canvas/project/explore/camera/startup-card/1-device-in-the-card.tsx", "export const states = {};\n");
  write(root, "design-canvas/project/explore/camera/nothing-found/2-keeps-looking.tsx", "export const states = {};\n");
  const { text } = await doneSteps({ canvasDir, slug: "camera", map: MAP });
  const steps = text.split("\n").filter((line) => /^\d\. /.test(line));
  assert.match(steps[0], /^1\. Build each pick into the app's own files \(a section down to one option is its pick, with or without a like\)/);
  assert.match(steps[1], /^2\. Take out the CanvasSlot lines/);
  assert.match(text, /- <CanvasSlot name="camera\/startup-card"> in app\/camera\/gate\.tsx \(around line 83\)/);
  assert.match(text, /- <CanvasSlot name="camera\/nothing-found"> in app\/camera\/gate\.tsx/);
  assert.match(steps[2], /^3\. Retire the exploration: .*--canvas camera --retire/);
  assert.match(steps[3], /^4\. Declare and capture the canvas of the real screens in one command: .*snap\.mjs --canvas camera --routes \/camera\. Never write that canvas by hand/);
  assert.match(steps[4], /^5\. Show the reviewer the result/);
  assert.doesNotMatch(text, /rewrite/);
});

test("--retire sets the exploration's canvas file aside and out of flows.ts, keeps pictures and comments, and makes it a first delivery", async () => {
  const root = project();
  const canvasDir = path.join(root, "design-canvas");
  write(root, "design-canvas/project/explore/camera/map.json", JSON.stringify(MAP));
  write(root, "design-canvas/generated/explore-camera.json", "{}");
  write(root, "design-canvas/project/canvases/camera.ts", '/** An exploration canvas, written from its approved question map by snap.mjs --explore. */\nimport generated from "../../generated/explore-camera.json";\nexport const CameraCanvas = {};\n');
  write(root, "design-canvas/project/flows.ts", 'import { CameraCanvas } from "./canvases/camera";\nimport { OtherCanvas } from "./canvases/other";\n\nexport const CANVASES = {\n  camera: CameraCanvas,\n  other: OtherCanvas,\n};\n');
  write(root, "design-canvas/shots/camera/manifest.json", JSON.stringify({ shots: [] }));
  const { commentPaths, readCommentFile, writeCommentFile } = await import(pathToFileURL(path.join(TOOL, "..", "core", "comment-file.mjs")).href);
  const paths = commentPaths(canvasDir, "camera");
  await writeCommentFile(paths, { comments: [{ id: "c6", screenId: "nothing-found-2-keeps-looking", note: "Shorter title", createdAt: "2026-11-05T09:46:00Z" }], waiting: { "nothing-found-2-keeps-looking": "new" }, viewedAt: "2026-11-05T09:20:00Z" });

  const retired = retireExploration({ canvasDir, slug: "camera" });
  assert.ok(retired.redeclare && !retired.removed && !retired.unjoined);
  assert.ok(!existsSync(path.join(canvasDir, "project/canvases/camera.ts")) && existsSync(path.join(retired.aside, "canvas/camera.ts.retired")));
  const flows = readFileSync(path.join(canvasDir, "project/flows.ts"), "utf8");
  assert.doesNotMatch(flows, /CameraCanvas/, "snap.mjs declares the canvas anew only when flows.ts no longer names it");
  assert.match(flows, /other: OtherCanvas/);
  assert.ok(existsSync(path.join(canvasDir, "shots/camera/manifest.json")), "the pictures stay");

  assert.equal(await firstDelivery({ canvasDir, slug: "camera" }), true);
  const file = await readCommentFile(paths);
  assert.equal(file.viewedAt, undefined);
  assert.equal(file.waiting, undefined);
  assert.deepEqual(file.comments.map((one) => one.id), ["c6"], "every comment stays");
  assert.equal(await firstDelivery({ canvasDir, slug: "camera" }), false, "nothing to write a second time");
});

test("a note on an exploration frame is approved before --retire, which refuses until then; after it the snap step declares the canvas and its comment check passes", async () => {
  const root = project();
  const canvasDir = path.join(root, "design-canvas");
  write(root, "design-canvas/project/explore/camera/map.json", JSON.stringify(MAP));
  write(root, "design-canvas/project/explore/camera/nothing-found/2-keeps-looking.tsx", "export const states = {};\n");
  write(root, "design-canvas/project/explore/camera/startup-card/1-device-in-the-card.tsx", "export const states = {};\n");
  write(
    root,
    "design-canvas/generated/explore-camera.json",
    JSON.stringify({ flows: [], explorations: [{ id: "nothing-found", screens: [{ id: "nothing-found-2-keeps-looking", label: "Keeps Looking", route: "/camera?explore=camera/nothing-found/2-keeps-looking&state=default" }] }] }),
  );
  write(root, "design-canvas/project/canvases/camera.ts", 'import generated from "../../generated/explore-camera.json";\nexport const CameraCanvas = { title: "Camera", flows: [] };\n');
  write(root, "design-canvas/project/flows.ts", 'import { CameraCanvas } from "./canvases/camera";\n\nexport const CANVASES = {\n  camera: CameraCanvas,\n};\n');
  const { commentPaths, readCommentFile, writeCommentFile } = await import(pathToFileURL(path.join(TOOL, "..", "core", "comment-file.mjs")).href);
  const paths = commentPaths(canvasDir, "camera");
  const c6 = { id: "c6", screenId: "nothing-found-2-keeps-looking", note: "Shorter title", createdAt: "2026-11-05T09:46:00Z", consumedAt: "2026-11-05T09:49:00Z" };
  const c7 = { id: "c7", screenId: "nothing-found-2-keeps-looking", note: "Bigger picture", createdAt: "2026-11-05T09:50:00Z" };
  const like = { id: "c8", screenId: "nothing-found-2-keeps-looking", kind: "like", note: "Liked." };
  await writeCommentFile(paths, { comments: [c6, c7, like] });

  /* --done names every note still waiting, first; --retire refuses and moves nothing. */
  const { text } = await doneSteps({ canvasDir, slug: "camera", map: MAP });
  assert.match(text, /1\. Have the reviewer approve every note on the exploration's frames, on the canvas, before anything else \(--retire refuses while one waits\):/);
  assert.match(text, /- c6 on nothing-found-2-keeps-looking: worked, waiting for the reviewer to approve it on the canvas/);
  assert.match(text, /- c7 on nothing-found-2-keeps-looking: not worked yet: work it in a round \(--drain c7 --shown-on c7:<frame>\), then the reviewer approves it/);
  assert.doesNotMatch(text, /c8/, "a like is no note");
  assert.match(text, /2\. Build each pick/);
  assert.match(text, /5\. Declare and capture the canvas of the real screens/);
  const refused = retireExploration({ canvasDir, slug: "camera" });
  assert.match(refused.error, /not approved yet:\n {2}- c6 on nothing-found-2-keeps-looking: worked.*\n {2}- c7 .*\n {2}Retire once none is left/);
  assert.ok(existsSync(path.join(canvasDir, "project/explore/camera/map.json")) && existsSync(path.join(canvasDir, "project/canvases/camera.ts")), "nothing moved");

  /* The reviewer approves both (approving deletes a note): the retire goes through, and the snap step that follows it declares
     the canvas of the real screens and runs the same comment check its capture runs, which passes. */
  await writeCommentFile(paths, { ...(await readCommentFile(paths)), comments: [like] }, "approved", { removes: { reviewer: true } });
  assert.ok(retireExploration({ canvasDir, slug: "camera" }).redeclare);
  write(root, "design-canvas/generated/camera.json", JSON.stringify({ kinds: [], flows: [{ id: "camera", title: "Camera", edges: [], screens: [{ id: "camera-no-device", label: "No Device Found", route: "/camera" }] }] }));
  assert.equal(declareCanvas({ root, canvasDir, slug: "camera", title: "Camera" }), true);
  assert.match(readFileSync(path.join(canvasDir, "project/flows.ts"), "utf8"), /camera: CameraCanvas/);
  const preflight = spawnSync(process.execPath, [path.join(TOOL, "preflight.mjs"), "--canvas", "camera", "--project", root], { encoding: "utf8" });
  assert.doesNotMatch(preflight.stdout + preflight.stderr, /no longer declared/, preflight.stdout + preflight.stderr);
  assert.match(preflight.stdout, /PREFLIGHT PASS/, preflight.stdout + preflight.stderr);

  /* What the refusal prevents: had a note stayed, the same step would refuse it with no frame left to approve it on. */
  await writeCommentFile(paths, { ...(await readCommentFile(paths)), comments: [like, c6] });
  const stuck = spawnSync(process.execPath, [path.join(TOOL, "preflight.mjs"), "--canvas", "camera", "--project", root], { encoding: "utf8" });
  assert.match(stuck.stdout + stuck.stderr, /nothing-found-2-keeps-looking" is no longer declared/);
});

test("--retire hands over a worked note shown on the canvas's own screen, which the capture moves there; a note with no such frame still holds it", async () => {
  const root = project();
  const canvasDir = path.join(root, "design-canvas");
  write(root, "design-canvas/project/explore/camera/map.json", JSON.stringify(MAP));
  write(root, "design-canvas/project/explore/camera/nothing-found/2-keeps-looking.tsx", "export const states = {};\n");
  write(root, "design-canvas/project/explore/camera/startup-card/1-device-in-the-card.tsx", "export const states = {};\n");
  write(
    root,
    "design-canvas/generated/explore-camera.json",
    JSON.stringify({
      flows: [],
      explorations: [
        {
          id: "nothing-found",
          title: "No Device Found",
          note: "n",
          screens: [
            { id: "nothing-found-1-checklist", label: "Checklist", route: "/camera?explore=camera/nothing-found/1-checklist&state=default" },
            { id: "nothing-found-2-keeps-looking", label: "Keeps Looking", route: "/camera?explore=camera/nothing-found/2-keeps-looking&state=default" },
          ],
        },
      ],
    }),
  );
  /* A canvas written by hand that the exploration joined: its own screen stays declared after the retire. */
  const own = "export const CameraCanvas = { title: 'Camera', flows: [{ id: 'camera', title: 'Camera', screens: [{ id: 'camera-no-device', label: 'No Device Found', route: '/camera' }], edges: [] }] };\n";
  write(root, "design-canvas/project/canvases/camera.ts", own);
  write(root, "design-canvas/project/flows.ts", 'import { CameraCanvas } from "./canvases/camera";\n\nexport const CANVASES = {\n  camera: CameraCanvas,\n};\n');
  assert.ok(joinExploration({ canvasDir, slug: "camera" }).joined);
  write(
    root,
    "design-canvas/shots/camera/manifest.json",
    JSON.stringify({
      shots: [
        { screenId: "camera-no-device", capturedAt: "2026-11-05T10:10:00Z", hash: "real-after" },
        { screenId: "nothing-found-1-checklist", capturedAt: "2026-11-05T09:30:00Z", hash: "frozen-1" },
        { screenId: "nothing-found-2-keeps-looking", capturedAt: "2026-11-05T09:30:00Z", hash: "frozen-2" },
      ],
    }),
  );
  const { commentPaths, readCommentFile, writeCommentFile } = await import(pathToFileURL(path.join(TOOL, "..", "core", "comment-file.mjs")).href);
  const paths = commentPaths(canvasDir, "camera");
  const worked = { screenId: "nothing-found-2-keeps-looking", flowId: "nothing-found", label: "Keeps Looking", createdAt: "2026-11-05T09:46:00Z", consumedAt: "2026-11-05T10:12:00Z", shotHash: "frozen-2" };
  /* c6 was worked in the app's own files and shown on the canvas's own screen; c9 only on another option; c7 not worked yet. */
  const c6 = { ...worked, id: "c6", note: "Shorter title", shownOn: ["nothing-found-1-checklist", "camera-no-device"] };
  const c9 = { ...worked, id: "c9", note: "Smaller icon", shownOn: ["nothing-found-1-checklist"] };
  const c7 = { id: "c7", screenId: "nothing-found-2-keeps-looking", note: "Bigger picture", createdAt: "2026-11-05T09:50:00Z" };
  await writeCommentFile(paths, { comments: [c6, c9, c7] });

  /* --done holds only the notes nothing outside the exploration shows, and says in one line that c6 moves at the retire. */
  const { text } = await doneSteps({ canvasDir, slug: "camera", map: MAP });
  assert.match(text, /1\. Have the reviewer approve every note on the exploration's frames/);
  assert.match(text, /- c9 on nothing-found-2-keeps-looking: worked, waiting for the reviewer to approve it on the canvas/);
  assert.match(text, /- c7 on nothing-found-2-keeps-looking: not worked yet/);
  assert.doesNotMatch(text, /- c6 on /);
  assert.match(
    text,
    /\n {3}- a note on the exploration's frames worked with --shown-on one of the canvas's own screens needs no approval first: the retire hands it over and the capture after it moves it to that frame, where the reviewer approves it \(c6 to camera-no-device\)\n/,
  );

  /* --retire still refuses for c9 and c7, and names only them. */
  const refused = retireExploration({ canvasDir, slug: "camera" });
  assert.match(refused.error, /not approved yet:\n {2}- c9 on nothing-found-2-keeps-looking: worked.*\n {2}- c7 .*\n {2}Retire once none is left/);
  assert.doesNotMatch(refused.error, /c6/);
  assert.ok(existsSync(path.join(canvasDir, "project/explore/camera/map.json")), "nothing moved");

  /* The reviewer approves c9 and c7 on the live frames: the retire goes through and hands c6 over. */
  await writeCommentFile(paths, { ...(await readCommentFile(paths)), comments: [c6] }, "approved c9, c7", { removes: { reviewer: ["c9", "c7"] } });
  const retired = retireExploration({ canvasDir, slug: "camera" });
  assert.ok(retired.unjoined, retired.error);
  assert.deepEqual(retired.handedOver, [{ id: "c6", frame: "nothing-found-2-keeps-looking", to: "camera-no-device" }]);
  assert.equal(readFileSync(path.join(canvasDir, "project/canvases/camera.ts"), "utf8"), own);

  /* The planner every capture, preflight and check runs moves it to the frame that shows its fix; without the hand-over it
     would refuse, as for any note whose frame left. */
  const declared = declaredFrames([{ id: "camera-no-device", flowId: "camera", label: "No Device Found", url: "/camera" }]);
  const handedOver = handedOverNotes(canvasDir, "camera");
  const plan = planPins({ comments: [c6], declared, successors: {}, handedOver });
  assert.deepEqual(plan.moves, [{ id: "c6", from: "nothing-found-2-keeps-looking", to: "camera-no-device", state: "answered" }]);
  assert.deepEqual(plan.refused, []);
  const [moved] = applyMoves([c6], plan.moves, declared, () => "real-after");
  assert.equal(moved.screenId, "camera-no-device");
  assert.equal(moved.flowId, "camera");
  assert.equal(moved.movedFrom, "nothing-found-2-keeps-looking");
  assert.equal(moved.shotHash, "real-after");
  assert.equal(moved.consumedAt, c6.consumedAt, "still waiting for the reviewer's approval, on the new frame");
  assert.equal(planPins({ comments: [c6], declared, successors: {} }).refused[0]?.frame, "nothing-found-2-keeps-looking");
  /* Only the note the retire listed, only while worked, and only to a frame that is declared. */
  assert.equal(planPins({ comments: [{ ...c6, id: "c10" }], declared, successors: {}, handedOver }).moves.length, 0);
  assert.equal(planPins({ comments: [{ ...c6, consumedAt: null }], declared, successors: {}, handedOver }).moves.length, 0);
  assert.equal(planPins({ comments: [c6], declared: declaredFrames([]), successors: {}, handedOver }).refused.length, 1);

  /* The preflight of the round that follows passes the comment check and says the capture will move it. */
  const preflight = spawnSync(process.execPath, [path.join(TOOL, "preflight.mjs"), "--canvas", "camera", "--project", root], { encoding: "utf8" });
  assert.doesNotMatch(preflight.stdout + preflight.stderr, /no longer declared/, preflight.stdout + preflight.stderr);
  assert.match(preflight.stdout, /the capture will move comments: .*c6/, preflight.stdout + preflight.stderr);
});

test("--retire hands nothing over when the frame showing the fix leaves with the exploration, or the canvas goes with it", async () => {
  const root = project();
  const canvasDir = path.join(root, "design-canvas");
  write(root, "design-canvas/project/explore/camera/map.json", JSON.stringify(MAP));
  write(
    root,
    "design-canvas/generated/explore-camera.json",
    JSON.stringify({
      flows: [{ id: "camera-today", reference: true, screens: [{ id: "camera-today", label: "Today", route: "/camera" }] }],
      explorations: [{ id: "nothing-found", screens: [{ id: "nothing-found-2-keeps-looking", label: "Keeps Looking", route: "/camera?x" }] }],
    }),
  );
  write(root, "design-canvas/project/canvases/camera.ts", 'import generated from "../../generated/explore-camera.json";\nexport const CameraCanvas = { title: "Camera", flows: [] };\n');
  write(root, "design-canvas/project/flows.ts", 'import { CameraCanvas } from "./canvases/camera";\n\nexport const CANVASES = {\n  camera: CameraCanvas,\n};\n');
  write(
    root,
    "design-canvas/shots/camera/manifest.json",
    JSON.stringify({ shots: [{ screenId: "camera-today", capturedAt: "2026-11-05T10:10:00Z", hash: "a" }, { screenId: "elsewhere", capturedAt: "2026-11-05T10:10:00Z", hash: "b" }] }),
  );
  const { commentPaths, writeCommentFile } = await import(pathToFileURL(path.join(TOOL, "..", "core", "comment-file.mjs")).href);
  const worked = { screenId: "nothing-found-2-keeps-looking", note: "n", createdAt: "2026-11-05T09:46:00Z", consumedAt: "2026-11-05T10:12:00Z" };
  /* Today's frame leaves with the exploration's panels, so a fix shown only there has no frame left after the retire. */
  await writeCommentFile(commentPaths(canvasDir, "camera"), { comments: [{ ...worked, id: "c6", shownOn: ["camera-today"] }] });
  assert.match(retireExploration({ canvasDir, slug: "camera" }).error, /- c6 on nothing-found-2-keeps-looking: worked, waiting for the reviewer/);
  /* With --remove-canvas the canvas's own screens go aside too, so not even one of them can take the note. */
  await writeCommentFile(commentPaths(canvasDir, "camera"), { comments: [{ ...worked, id: "c6", shownOn: ["elsewhere"] }] });
  assert.match(retireExploration({ canvasDir, slug: "camera", removeCanvas: true }).error, /c6/);
  assert.ok(existsSync(path.join(canvasDir, "project/explore/camera/map.json")), "nothing moved");
});

test("the --retire command says the next command, snap.mjs, and never to write the canvas by hand", () => {
  const root = project();
  write(root, "design-canvas/project/explore/camera/map.json", JSON.stringify(MAP));
  write(root, "design-canvas/generated/explore-camera.json", "{}");
  write(root, "design-canvas/project/canvases/camera.ts", 'import generated from "../../generated/explore-camera.json";\n');
  write(root, "design-canvas/project/flows.ts", 'import { CameraCanvas } from "./canvases/camera";\n\nexport const CANVASES = {\n  camera: CameraCanvas,\n};\n');
  const run = spawnSync(process.execPath, [path.join(TOOL, "explore-map.mjs"), "--canvas", "camera", "--retire", "--project", root], { encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /snap\.mjs --canvas camera --routes \/camera\. Never write that canvas by hand\. Its screens arrive as a first delivery, none of them marked New/);
  assert.doesNotMatch(run.stdout, /rewrite/);
  assert.ok(readdirSync(path.join(root, "design-canvas/rounds")).some((name) => name.startsWith("retired-explore-camera-")));
});

/* Options built here and photographed on a canvas of another project (`verdictsFrom`) leave that canvas at the retire. */
const hosted = async () => {
  const root = project();
  const host = project();
  write(host, "design-canvas/project/flows.ts", "export const CANVASES = {};\n");
  const { commentPaths, writeCommentFile } = await import(pathToFileURL(path.join(TOOL, "..", "core", "comment-file.mjs")).href);
  await writeCommentFile(commentPaths(path.join(host, "design-canvas"), "editor"), { comments: [] }, "test fixture");
  const map = { ...MAP, verdictsFrom: { project: host, canvas: "editor" } };
  write(root, "design-canvas/project/explore/camera/map.json", JSON.stringify(map));
  write(root, "design-canvas/project/explore/camera/startup-card/1-device-in-the-card.tsx", "export const states = {};\n");
  write(root, "design-canvas/project/explore/camera/nothing-found/2-keeps-looking.tsx", "export const states = {};\n");
  write(root, "design-canvas/generated/explore-camera.json", "{}");
  return { root, host, map };
};

test("--done on options photographed on another project's canvas asks the reviewer, before the retire, in the result: the designs leave that canvas", async () => {
  const { root, host, map } = await hosted();
  const { text } = await doneSteps({ canvasDir: path.join(root, "design-canvas"), slug: "camera", map });
  const steps = text.split("\n").filter((line) => /^\d\. /.test(line));
  const ask = steps.findIndex((line) => line.includes("ask the reviewer in the result they will see"));
  const retire = steps.findIndex((line) => /Retire the exploration: .*--retire/.test(line));
  assert.ok(ask >= 0 && ask === retire - 1, `the ask comes right before the retire:\n${steps.join("\n")}`);
  assert.ok(steps[ask].includes(`The camera designs leave the editor canvas of ${host} at the retire, and none comes back.`), steps[ask]);
  assert.match(steps[ask], /a screen of this app sits there only behind a frame's switch, never as one of its grouped screens\. The picks show on this project's canvas of the real screens instead\. Retire only once they agree/);
  assert.doesNotMatch(text, /[\u2013\u2014]/);

  /* An exploration of this project's own canvas says nothing of the kind. */
  const { text: own } = await doneSteps({ canvasDir: path.join(root, "design-canvas"), slug: "camera", map: MAP });
  assert.doesNotMatch(own, /designs leave|ask the reviewer in the result/);
});

test("--retire of options photographed on another project's canvas says their designs are off that canvas now, and where the picks show", async () => {
  const { root, host } = await hosted();
  const run = spawnSync(process.execPath, [path.join(TOOL, "explore-map.mjs"), "--canvas", "camera", "--retire", "--project", root], { encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  assert.ok(run.stdout.includes(leavesHostCanvas("camera", { root: host, canvas: "editor" }, { retired: true })), run.stdout);
  assert.ok(run.stdout.includes(`The camera designs are off the editor canvas of ${host} now: its frames of the retired option pages can no longer be retaken.`), run.stdout);

  /* A retire with no other project's canvas prints no such line. */
  const plain = project();
  write(plain, "design-canvas/project/explore/camera/map.json", JSON.stringify(MAP));
  write(plain, "design-canvas/generated/explore-camera.json", "{}");
  const alone = spawnSync(process.execPath, [path.join(TOOL, "explore-map.mjs"), "--canvas", "camera", "--retire", "--project", plain], { encoding: "utf8" });
  assert.equal(alone.status, 0, alone.stderr);
  assert.doesNotMatch(alone.stdout, /designs are off/);
});

test("a frame's stamp stops at the option registry: an edit to one option re-photographs that option's frames, no other", () => {
  const root = project();
  write(root, "design-canvas/project/canvas-slot.tsx", 'import { OPTIONS } from "../generated/explore";\nexport const CanvasSlot = () => OPTIONS;\n');
  write(root, OPTION_REGISTRY, 'import * as o1 from "../project/explore/camera/help/1-list";\nimport * as o2 from "../project/explore/camera/help/2-line";\nexport const OPTIONS = { o1, o2 };\n');
  write(root, "design-canvas/project/explore/camera/help/1-list.tsx", 'import { Button } from "../../../../../components/button";\nexport const states = { Button };\n');
  write(root, "design-canvas/project/explore/camera/help/2-line.tsx", "export const states = {};\n");
  write(root, "components/button.tsx", "export const Button = () => null;\n");
  write(root, "app/camera/gate.tsx", 'import { CanvasSlot } from "../../design-canvas/project/canvas-slot";\nexport const Gate = CanvasSlot;\n');
  const stops = [PINS_FILE, OPTION_REGISTRY];
  /* Without the registry as a stop, the slot adapter, hashed into every frame, reaches every option. */
  assert.ok(filesReachedFrom(["design-canvas/project/canvas-slot.tsx"], root, { stopAt: [PINS_FILE] }).includes("design-canvas/project/explore/camera/help/2-line.tsx"));
  /* With it, a context frame of the slot's file reaches no option, and an option frame reaches its own file and what it imports. */
  const context = filesReachedFrom(["app/camera/gate.tsx", "design-canvas/project/canvas-slot.tsx"], root, { stopAt: stops });
  assert.ok(!context.some((file) => file.includes("/explore/") || file === OPTION_REGISTRY), context.join(", "));
  const first = filesReachedFrom(["design-canvas/project/explore/camera/help/1-list.tsx", "app/camera/gate.tsx", "design-canvas/project/canvas-slot.tsx"], root, { stopAt: stops });
  assert.ok(first.includes("design-canvas/project/explore/camera/help/1-list.tsx") && first.includes("components/button.tsx"));
  assert.ok(!first.includes("design-canvas/project/explore/camera/help/2-line.tsx"), "the other option is not in this frame's stamp");
  /* The capture stamps with exactly these stops (the stamp walk lives in shoot.mjs, which the capture and the explorer share). */
  assert.match(readFileSync(path.join(TOOL, "shoot.mjs"), "utf8"), /filesReachedFrom\(entries, root, \{ stopAt: \[PINS_FILE, OPTION_REGISTRY\] \}\)/);
});

test("a first Cleanup audit's line covers frames photographed while the parts index could not be read", () => {
  const [line] = cleanupPartial([{ slug: "camera", frames: 2 }]);
  assert.match(line, /were photographed before the Design System existed, or while its parts index could not be read, so their frames record no parts/);
});
