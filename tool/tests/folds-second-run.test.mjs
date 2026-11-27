/**
 * What the second run on two foldable phones asked for, each on the code that does it, with no device, browser or build.
 *
 *   node --test tool/tests/folds-second-run.test.mjs
 *
 * What these tests prove:
 *   - Names: on a question with a `fold`, every frame's name says its fold after the words it already has (unless they name it),
 *     so no two frames of a round share a name, for Find and the review row; a surface that names its fold is left as it is.
 *   - `--all` on one fold: its frames are taken now, and the other fold's frames are owed until the run on the phone folded that
 *     way really takes them (`retakeSince`); a plain run never owes a fresh picture.
 *   - A frame's files: what its capture recorded drawing (`drew`, a sheet a press opened, and the hooks it reads) makes it due when
 *     they change; a frame with no option file and no record is named as untraced.
 *   - A frame that never settles (`animated`, a context screen now too) is proved on the device by its claims and state, its
 *     picture left out of the comparison; any other frame's picture is still compared.
 *   - `waitText` takes `seconds`, on a device and on the web.
 *   - The device explorer names a control whose name changes (a status beside its title, a number in it) by its test id or its
 *     steady part (`text=<words>`), proven on the tree it was recorded on; the step still finds it once the status changes, and
 *     steps recorded before keep working.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { frameFiles, phoneDue } from "../capture-device.mjs";
import { runDeviceSteps } from "../device-steps.mjs";
import { createFakeDriver, fakeClock } from "../drivers/fake.mjs";
import { findTarget } from "../drivers/tree.mjs";
import { originFor, stepFor } from "../explore-device.mjs";
import { mapProblems, roundFrames } from "../explore-map.mjs";
import { deviceVisit } from "../live-pass.mjs";
import { parseSteps, runSteps } from "../steps.mjs";

const made = [];
const scratch = (prefix = "folds-second-") => {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  made.push(dir);
  return dir;
};
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
const write = (root, file, text, at = null) => {
  mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  writeFileSync(path.join(root, file), text);
  if (at) utimesSync(path.join(root, file), at, at);
};

/* ------------------------------------------------------------------ 1. names */

const GROUPS = [
  ["Capture", ["closed", "capture"]],
  ["Adjust", ["exposure", "contrast"]],
];
const STATES = GROUPS.flatMap(([group, ids]) => ids.map((id) => ({ id, label: id[0].toUpperCase() + id.slice(1), new: true, group })));
const PAGES = [
  ["camera-open", "Camera, Unfolded", "unfolded"],
  ["camera-closed", "Camera, Folded", "folded"],
];
const question = ([id, surface, fold], options, extra = {}) => ({
  id,
  surface,
  fold,
  title: "How Is the Camera Laid Out?",
  note: "The camera on both screens",
  asked: "the camera on the inner and the outer screen",
  options: options.length,
  allStates: true,
  plan: options.map(() => ({ answers: "A layout" })),
  today: { route: "/camera" },
  standalone: true,
  compare: true,
  reuse: [],
  states: STATES,
  cases: [],
  context: [{ id: "gallery", label: "Gallery", route: "/gallery", expect: ["Gallery"], animated: true }],
  ...extra,
});
const roundOf = (options, pages = PAGES) => {
  const map = { canvas: "camera", title: "Camera", note: "Both folds", questions: pages.map((one) => question(one, options)) };
  const built = pages.flatMap(([page]) => options.map((id) => ({ question: page, id, file: `x/${page}/${id}.tsx`, states: STATES.map((one) => one.id), fields: { label: id.slice(2), note: id } })));
  const round = roundFrames({ slug: "camera", map, built: map.questions, options: built, native: true });
  return { map, frames: [...round.explorations.flatMap((one) => one.screens), ...round.reference.screens] };
};
const FOLD = { unfolded: /\bUnfolded\b/, folded: /(?<!Un)\bFolded\b/ };

test("names: every frame of a fold question says its fold, so no two frames of the round share a name", () => {
  for (const options of [["1-tabs"], ["1-tabs", "2-drawer"]]) {
    const { frames } = roundOf(options);
    const labels = frames.map((frame) => frame.label);
    assert.equal(new Set(labels).size, labels.length, `unique with ${options.length} option(s): ${labels.join(" | ")}`);
    for (const frame of frames) assert.match(frame.label, FOLD[frame.fold], `${frame.id} (${frame.label}) names its fold`);
  }
  const one = Object.fromEntries(roundOf(["1-tabs"]).frames.map((frame) => [frame.id, frame.label]));
  assert.equal(one["camera-open-1-tabs"], "Camera, Unfolded: Capture", "a surface that names its fold is left as it is");
  assert.equal(one["camera-open-1-tabs-capture"], "Capture, Unfolded", "a state's name, then its fold");
  assert.equal(one["camera-closed-1-tabs-contrast"], "Contrast, Folded");
  assert.equal(one["camera-open-gallery"], "Gallery, Unfolded", "a context screen too");
  assert.equal(one["camera-closed-today"], "Camera, Folded", "and the original, whose surface names it");
  const two = Object.fromEntries(roundOf(["1-tabs", "2-drawer"]).frames.map((frame) => [frame.id, frame.label]));
  assert.equal(two["camera-open-2-drawer-capture"], "drawer: Capture, Unfolded", "a name two options share is named after its option");
  /* A surface that does not name its fold gets it, the first frame too. */
  const plain = Object.fromEntries(roundOf(["1-tabs"], [["camera-open", "Camera Inner", "unfolded"], ["camera-closed", "Camera Outer", "folded"]]).frames.map((frame) => [frame.id, frame.label]));
  assert.equal(plain["camera-open-1-tabs"], "Camera Inner: Capture, Unfolded");
  /* No fold: names exactly as before. */
  const flat = roundOf(["1-tabs"], [["camera", "Camera", undefined]]).frames;
  assert.ok(flat.every((frame) => !/folded/i.test(frame.label)));
});

test("a context screen may be animated, checked like a state's", () => {
  const { frames, map } = roundOf(["1-tabs"]);
  assert.equal(frames.find((frame) => frame.id === "camera-open-gallery").animated, true);
  const root = scratch();
  write(root, "package.json", JSON.stringify({ name: "camera", dependencies: { "react-native": "0.85.0", "expo-router": "56.0.0" } }));
  const wrong = { ...map, questions: map.questions.map((one) => ({ ...one, context: [{ ...one.context[0], animated: "yes" }] })) };
  assert.match(mapProblems(wrong, { root, slug: "camera" }).join("\n"), /context gallery: "animated" is true for a screen that never settles/);
});

/* ------------------------------------------------------------------ 2 and 3. what is due */

const OLD = new Date(Date.now() - 600_000);
const PICTURED = new Date(Date.now() - 300_000);
/** A phone project with two frames per fold, pictured five minutes ago; `drew` records what each frame drew. */
function project() {
  const root = scratch("folds-second-due-");
  write(root, "src/components/sheet.tsx", 'import { useRail } from "../hooks/use-rail";\nexport function Sheet() { useRail(); return null; }\n', OLD);
  write(root, "src/hooks/use-rail.ts", "export function useRail() { return 1; }\n", OLD);
  write(root, "x/opt.tsx", "export const option = {};\n", OLD);
  const shotsDir = path.join(root, "design-canvas", "shots", "camera");
  const frames = [
    { id: "open-option", fold: "unfolded", source: ["x/opt.tsx"] },
    { id: "open-sheet", fold: "unfolded", steps: [{ click: "Edit" }] },
    { id: "closed-option", fold: "folded", source: ["x/opt.tsx"] },
    { id: "closed-sheet", fold: "folded", steps: [{ click: "Edit" }] },
  ];
  const shots = frames.map((frame) => {
    write(root, `design-canvas/shots/camera/${frame.id}.webp`, "picture", PICTURED);
    return { screenId: frame.id, file: `${frame.id}.webp`, w: frame.fold === "folded" ? 402 : 699, ...(frame.steps ? { drew: { Sheet: { file: "src/components/sheet.tsx", boxes: [] } } } : {}) };
  });
  return { root, shotsDir, frames, shots };
}
const due = (app, extra) => phoneDue({ frames: app.frames, shots: app.shots, shotsDir: app.shotsDir, root: app.root, viewport: { w: 402, h: 874 }, ...extra });
const UNFOLDED = { w: 699, h: 1017, fold: "unfolded" };
const FOLDED_NOW = { w: 402, h: 874, fold: "folded" };

test("--all on one fold: the other fold's frames are owed until its run takes them; a plain run never owes a fresh picture", () => {
  const app = project();
  assert.deepEqual(due(app, { now: UNFOLDED }), { due: [], owed: [], untraced: [] }, "nothing changed: nothing due, nothing owed");
  /* --all on the unfolded phone, asked now. */
  const asked = Date.now();
  const all = due(app, { now: UNFOLDED, everything: true, retakeSince: asked });
  assert.deepEqual(all.due, ["open-option", "open-sheet"]);
  assert.deepEqual(all.owed.map((one) => one.id), ["closed-option", "closed-sheet"]);
  /* The plain run on the folded phone after it takes them: the debt is paid by a retake, never cleared without one. */
  assert.deepEqual(due(app, { now: FOLDED_NOW, retakeSince: asked }).due, ["closed-option", "closed-sheet"]);
  /* Once taken (pictures newer than the ask), nothing is owed or due on either phone. */
  const later = new Date(asked + 60_000);
  for (const frame of app.frames) utimesSync(path.join(app.shotsDir, `${frame.id}.webp`), later, later);
  assert.deepEqual(due(app, { now: FOLDED_NOW, retakeSince: asked }), { due: [], owed: [], untraced: [] });
  assert.deepEqual(due(app, { now: UNFOLDED, retakeSince: asked }), { due: [], owed: [], untraced: [] });
});

test("a frame's files include what it drew: a shared sheet or the hook it reads changing makes it due; a frame with no record is named", () => {
  const app = project();
  assert.deepEqual(frameFiles(app.frames[1], app.shots[1], app.root), ["src/components/sheet.tsx", "src/hooks/use-rail.ts"], "the sheet a press opened, and the hook it imports");
  const now = new Date();
  utimesSync(path.join(app.root, "src/hooks/use-rail.ts"), now, now);
  const changed = due(app, { now: UNFOLDED });
  assert.deepEqual(changed.due, ["open-sheet"], "the frame reached by a press whose sheet reads the hook");
  assert.deepEqual(changed.owed.map((one) => one.id), ["closed-sheet"], "and its folded twin is owed");
  /* A frame with no option file and no record of what it drew cannot be judged by its files. */
  const blind = { ...app, shots: app.shots.map(({ drew, ...rest }) => (void drew, rest)) };
  const untraced = due(blind, { now: UNFOLDED });
  assert.deepEqual(untraced.due, [], "an edit retakes none of them");
  assert.deepEqual(untraced.untraced, ["open-sheet", "closed-sheet"]);
});

/* ------------------------------------------------------------------ 4. a frame that never settles */

const node = (id, role, label, box, more = {}) => ({ id, tag: null, role, label, value: null, hint: null, box, actions: role === "button" || role === "cell" ? ["tap"] : [], enabled: true, selected: false, focused: false, surface: null, ...more });
const CAMERA = { route: "/camera", surfaces: [], nodes: [node("h", "heading", "Camera", { x: 16, y: 60, w: 200, h: 30 }), node("t", "text", "Photo 10:42", { x: 16, y: 120, w: 200, h: 20 })] };

test("an animated frame is proved on the device by its claims and state, its picture left out; another frame's picture is still compared", async () => {
  const visit = async (screen) => {
    const clock = fakeClock();
    const driver = createFakeDriver({ states: { camera: CAMERA }, routes: { "/camera": "camera" }, clock });
    let compared = 0;
    const problems = await deviceVisit(screen, {
      driver,
      where: "iOS Simulator",
      clock,
      press: 1,
      captured: Buffer.from("frame"),
      takePicture: async () => Buffer.from("live"),
      comparePicture: async () => ((compared += 1), { changedPct: 0.7, sizeChanged: false, why: null }),
    });
    return { problems, compared };
  };
  const moving = await visit({ id: "camera", route: "/camera", url: "/camera", expect: ["Camera"], animated: true });
  assert.deepEqual(moving, { problems: [], compared: 0 });
  const still = await visit({ id: "camera", route: "/camera", url: "/camera", expect: ["Camera"] });
  assert.equal(still.compared, 1);
  assert.match(still.problems.join("\n"), /looks different from its picture \(0\.7% of it changed\)/);
  const missing = await visit({ id: "camera", route: "/camera", url: "/camera", expect: ["Gallery"], animated: true });
  assert.match(missing.problems.join("\n"), /does not show "Gallery"/, "its claims still have to hold");
});

/* ------------------------------------------------------------------ 5. waitText's seconds */

test("waitText takes seconds on a device: words that come after 15 s are waited for, and the line names the wait", async () => {
  parseSteps([{ waitText: "Ready", seconds: 40 }], { backend: "device", where: "x" });
  assert.throws(() => parseSteps([{ waitText: "Ready", seconds: 400 }], { backend: "device", where: "x" }), /whole number from 1 to 300/);
  const READY = { route: "/camera", surfaces: [], nodes: [node("r", "text", "Ready", { x: 0, y: 0, w: 100, h: 20 })] };
  const BUSY = { route: "/camera", surfaces: [], nodes: [node("b", "text", "Starting", { x: 0, y: 0, w: 100, h: 20 })] };
  /* About 30 s of reads before the words come. */
  const make = () => {
    const clock = fakeClock();
    const driver = createFakeDriver({ states: { busy: BUSY, ready: READY }, start: "busy", later: { busy: { reads: 120, go: "ready" } }, clock });
    return { clock, driver };
  };
  const steps = [{ click: "tag=none-needed" }].slice(1);
  {
    const { clock, driver } = make();
    await runDeviceSteps(driver, [...steps, { waitText: "Ready", seconds: 40 }], { clock });
    assert.ok(clock.now() > 15_000 && clock.now() < 40_000, `waited ${clock.now()} ms`);
  }
  {
    const { clock, driver } = make();
    await assert.rejects(runDeviceSteps(driver, [{ waitText: "Ready", seconds: 2 }], { clock }), /never appeared on the open surface within 2s/);
  }
});

test("waitText takes seconds on the web: the wait is as long as it says", async () => {
  parseSteps([{ waitText: "Ready", seconds: 40 }], { where: "x" });
  const page = (after) => {
    const start = Date.now();
    return { frames: () => [{ evaluate: async () => (Date.now() - start >= after ? "Ready" : "Starting") }], waitForTimeout: (ms) => new Promise((done) => setTimeout(done, ms)) };
  };
  await runSteps(page(1200), [{ waitText: "Ready", seconds: 3 }]);
  const at = Date.now();
  await assert.rejects(runSteps(page(60_000), [{ waitText: "Ready", seconds: 1 }]), /never appeared on the open surface within 1s/);
  assert.ok(Date.now() - at < 5_000, "one second, not the first step's 25");
});

/* ------------------------------------------------------------------ 6. names on a device */

/** A settings list: rows whose names are a title and its status, as the app's tree reads them, each line also a text of its own. */
const row = (id, title, status, y, more = {}) => [
  node(id, "cell", `${title} ${status}`, { x: 0, y, w: 390, h: 56 }, more),
  node(`${id}-title`, "text", title, { x: 16, y: y + 8, w: 200, h: 20 }),
  node(`${id}-status`, "text", status, { x: 16, y: y + 30, w: 200, h: 18 }),
];
const settings = (deviceStatus, aiStatus) => ({
  route: "/settings",
  surfaces: [],
  nodes: [...row("device", "Device", deviceStatus, 100), ...row("ai", "GemAI 3", aiStatus, 160), ...row("account", "Account", "Signed in", 220, { tag: "account-row" }), node("save", "button", "Save", { x: 16, y: 300, w: 100, h: 40 })],
});

test("the device explorer names a row by its steady part, proven when recorded, and the step finds it once the status changes", () => {
  const before = settings("Not Connected", "On");
  const byId = (tree, id) => tree.nodes.find((one) => one.id === id);
  assert.deepEqual(stepFor(before, byId(before, "device")), { click: "text=Device", role: "cell" }, "the title, not the status");
  assert.deepEqual(stepFor(before, byId(before, "ai")), { click: "text=GemAI", role: "cell" }, "a title with a number: its words without it");
  assert.deepEqual(stepFor(before, byId(before, "account")), { click: "tag=account-row" }, "a steady test id first");
  assert.deepEqual(stepFor(before, byId(before, "save")), { click: "Save", role: "button" }, "a steady name stays as it was");
  assert.equal(originFor(before, byId(before, "device")), null, "a changing name is never an arrow's origin");
  const after = settings("Connected", "Off");
  for (const [id, step] of [["device", { click: "text=Device", role: "cell" }], ["ai", { click: "text=GemAI", role: "cell" }]]) {
    parseSteps([step], { backend: "device", where: id });
    assert.equal(findTarget(after, { name: step.click, roles: [step.role] }).node?.id, id, `${id} is still found once its status changed`);
  }
  /* Steps recorded before keep working on the tree they were recorded on. */
  assert.equal(findTarget(before, { name: "Device Not Connected", roles: ["cell"] }).node?.id, "device");
  /* Two rows with the same title: the step says which. */
  const twins = { ...before, nodes: [...before.nodes, ...row("device2", "Device", "Paired", 400)] };
  assert.deepEqual(stepFor(twins, byId(twins, "device2")), { click: "text=Device", role: "cell", nth: 1 });
  assert.equal(findTarget(twins, { name: "text=Device", roles: ["cell"], nth: 1 }).node?.id, "device2");
});

test("text= is a device target only: the web refuses it as before, and a device step finds the control by whole words", () => {
  assert.throws(() => parseSteps([{ click: "text=Device" }], { where: "x" }), /Playwright's text= engine/);
  const tree = settings("Not Connected", "On");
  assert.equal(findTarget(tree, { name: "text=Dev", roles: ["cell"] }).node, undefined, "part of a word is not a word");
  assert.match(findTarget(tree, { name: "text=Printer", roles: ["cell"] }).error.message, /no visible cell whose name holds "Printer"/);
});

/* ------------------------------------------------------------------ the untraced line, and the record that keeps frames traced */

test("the untraced line leaves out frames this run takes and frames the other fold's run owes; it names only those that stay untraced", () => {
  const app = project();
  const blind = { ...app, shots: app.shots.map(({ drew, ...rest }) => (void drew, rest)) };
  /* The map changed after every picture: this fold's frames are taken now, the other fold's owed, so none is left untraced. */
  const all = due(blind, { now: UNFOLDED, changedAt: Date.now() });
  assert.deepEqual(all.due, ["open-option", "open-sheet"]);
  assert.deepEqual(all.owed.map((one) => one.id), ["closed-option", "closed-sheet"]);
  assert.deepEqual(all.untraced, [], "every frame is about to get its record");
  /* Nothing changed: the two sheet frames stay without a record, and are named. */
  assert.deepEqual(due(blind, { now: UNFOLDED }).untraced, ["open-sheet", "closed-sheet"]);
});

test("a device capture records the files of the components it drew, and an older record naming components only is read through the index", async () => {
  const { captureDevice } = await import("../capture-device.mjs");
  const { encodePng } = await import("../device-look.mjs");
  const app = project();
  const canvasDir = path.join(app.root, "design-canvas");
  write(app.root, "design-canvas/settings.json", JSON.stringify({ simulator: { driver: "rn-probe", bundleId: "com.example.camera", settle: 0 } }));
  write(app.root, "design-canvas/project/flows.ts", 'export const MAIN = { title: "Camera", flows: [{ id: "pages", title: "Pages", screens: [{ id: "sheet", label: "Sheet", route: "/camera", steps: [{ click: "Edit" }], expect: ["Rail"] }] }] };\n');
  /* Two colors, top and bottom: a picture of one flat color is refused as an app not drawn yet. */
  const picture = encodePng({ w: 8, h: 8, data: new Uint8Array(8 * 8 * 4).map((_, at) => (at < 8 * 4 * 4 ? 200 : at % 4 === 3 ? 255 : 40)) });
  const device = {
    platform: "ios",
    label: "the iOS Simulator",
    ready: async () => ({ ok: true, device: { id: "PHONE-1", name: "Foldable", booted: true } }),
    scale: async () => ({ ok: true, scale: 2 }),
    screenshot: async (file) => (writeFileSync(file, picture), { ok: true, file, w: 8, h: 8 }),
  };
  const camera = { route: "/camera", surfaces: [], nodes: [node("edit", "button", "Edit", { x: 0, y: 0, w: 80, h: 40 })] };
  const sheet = { route: "/camera", surfaces: [{ role: "sheet", title: "Rail" }], nodes: [node("r", "text", "Rail", { x: 0, y: 400, w: 80, h: 20 }, { surface: 0 })] };
  /* What the app answers: the components it drew, by name, as the in-app probe does. */
  const driver = { ...createFakeDriver({ states: { camera, sheet }, routes: { "/camera": "camera" }, on: [{ in: "camera", node: "Edit", action: "tap", go: "sheet" }] }), drew: async () => ({ drew: { Sheet: { boxes: [], root: "View", roles: [] }, Rail: { boxes: [] } } }) };
  const result = await captureDevice({
    root: app.root,
    canvasDir,
    slug: "main",
    device,
    driver,
    clock: fakeClock(),
    log: () => {},
    platform: "react-native",
    partNames: { fileOf: { Sheet: ["src/components/sheet.tsx"] } },
    writePictures: async (from, to, small) => {
      writeFileSync(to, picture);
      writeFileSync(small, picture);
    },
  });
  assert.deepEqual(result.failures, []);
  const [shot] = JSON.parse(readFileSync(path.join(canvasDir, "shots", "main", "manifest.json"), "utf8")).shots;
  assert.equal(shot.drew.Sheet.file, "src/components/sheet.tsx", "the component's file is recorded with it");
  assert.equal(shot.drew.Rail.file, undefined, "a name the index does not know stays as it was");
  assert.deepEqual(frameFiles({ id: "sheet" }, shot, app.root), ["src/components/sheet.tsx", "src/hooks/use-rail.ts"]);
  /* A record taken before files were written: read through the index's names. */
  const older = { drew: { Sheet: { boxes: [] } } };
  assert.deepEqual(frameFiles({ id: "sheet" }, older, app.root), [], "names alone say nothing");
  assert.deepEqual(frameFiles({ id: "sheet" }, older, app.root, { fileOf: { Sheet: ["src/components/sheet.tsx"] } }), ["src/components/sheet.tsx", "src/hooks/use-rail.ts"]);
});
