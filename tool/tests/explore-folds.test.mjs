/**
 * An exploration on a foldable phone: each option folded and unfolded in one section, one verdict per option.
 *
 *   node --test tool/tests/explore-folds.test.mjs
 *
 * What these tests prove:
 *   - `fold` on a question of the map is "folded" or "unfolded", read only where the app is photographed on its device (a phone
 *     app), never on a tablet question; two folds of one page name the fold in their surfaces, and the map check says so.
 *   - The round copies the fold into every frame of the question (its options, its context screens, its Today frame), and the
 *     two folds of one page have a Today frame each.
 *   - Two questions of one page, one unfolded and one folded, with the same option file names draw one section per option holding
 *     both folds, in question order, with one verdict per option; `--print` says which fold each panel is taken on.
 *   - The loop treats the two folds as several key screens of one look: `--next-round` on either fold takes both, every option
 *     disliked hands over a `--remove` for each fold, `--done` names the pick on both folds, and `--retire` sets both aside.
 *   - On the device, a run photographs only the frames of the way the phone is folded now (`phoneDue` with the fold `deviceSize`
 *     reads), never compares the other fold's widths, and owes the other fold's frames with the capture's own line; a second run on
 *     the phone folded the other way takes them and keeps the first run's pictures; a frame of the other fold whose option changed is
 *     owed again, never retaken on the wrong fold. The check owes a fold's frames with no picture in that same line (never "never
 *     captured"), and passes once both folds are taken.
 * Against the device tests' stand-in `xcrun` and a recorded `simctl io enumerate` of a two-screen phone; no simulator is started.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";

import { captureDevice, deviceSize, FOLD_NEXT, foldNext, phoneDue } from "../capture-device.mjs";
import { missingStateProblems } from "../check-canvas.mjs";
import { importCore } from "../declarations.mjs";
import { deviceFor } from "../device/index.mjs";
import { encodePng } from "../device-look.mjs";
import { createFakeDriver, fakeClock } from "../drivers/fake.mjs";
import { doneSteps, mapProblems, mapText, retireExploration, roundFrames } from "../explore-map.mjs";
import { handoffPrompt } from "../app/dist/handoff.mjs";
import { fakeWorld, record } from "./fixtures/device-records/fake-world.mjs";

const TOOL = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const made = [];
const scratch = (prefix = "explore-folds-") => {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  made.push(dir);
  return dir;
};
const write = (root, file, text) => {
  mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  writeFileSync(path.join(root, file), text);
};

const OPTIONS = [
  ["1-shelf", "Shelf"],
  ["2-grid", "Grid"],
  ["3-list", "List"],
  ["4-cards", "Cards"],
  ["5-stack", "Stack"],
];
/* One page, one question per fold: the unfolded phone first, so each option's section reads inner screen, then outer. */
const FOLDED = [
  ["library-open", "Library, Unfolded", "unfolded"],
  ["library-closed", "Library, Folded", "folded"],
];
const question = ([id, surface, fold], extra = {}) => ({
  id,
  surface,
  fold,
  title: "How Is the Library Laid Out?",
  note: "Today the library is one long list on both screens",
  asked: "five layouts for the library, each on the inner and the outer screen",
  options: OPTIONS.length,
  plan: OPTIONS.map(([, label]) => ({ answers: `A ${label.toLowerCase()} of books` })),
  today: { route: "/library" },
  standalone: true,
  reuse: [],
  states: [{ id: "default", label: "Books Listed", new: true }],
  cases: [],
  ...extra,
});
const mapOf = (questions = FOLDED.map((one) => question(one))) => ({ canvas: "shelf", title: "Library", note: "How the library is laid out on a foldable", questions });
const optionsOf = (pages = FOLDED) =>
  pages.flatMap(([page]) =>
    OPTIONS.map(([id, label]) => ({ question: page, id, file: `design-canvas/project/explore/shelf/${page}/${id}.tsx`, states: ["default"], fields: { label, note: `The ${label.toLowerCase()} layout` } })),
  );
const framesOf = ({ explorations, reference }) => [...explorations.flatMap((one) => one.screens), ...reference.screens];

/** A React Native app with the canvas's folder: its frames come from the phone. */
function phoneProject() {
  const root = scratch("explore-folds-rn-");
  write(root, "package.json", JSON.stringify({ name: "shelf", private: true, dependencies: { "react-native": "0.85.0", "expo-router": "56.0.0" } }));
  write(root, "app/library.tsx", "export default function Library() {\n  return <Books />;\n}\n");
  mkdirSync(path.join(root, "node_modules"), { recursive: true });
  mkdirSync(path.join(root, "design-canvas", "project"), { recursive: true });
  return root;
}
function webProject() {
  const root = scratch("explore-folds-web-");
  write(root, "package.json", JSON.stringify({ name: "shelf", private: true, dependencies: { next: "16.0.0" } }));
  mkdirSync(path.join(root, "design-canvas", "project"), { recursive: true });
  return root;
}

/* ------------------------------------------------------------------ the map */

test("fold on a question: folded or unfolded, only where the app is photographed on its device, never on a tablet question", () => {
  const root = phoneProject();
  assert.equal(mapProblems(mapOf(), { root, slug: "shelf" }).join("\n"), "", "two folds of one page make a whole map");
  const wrong = mapProblems(mapOf([question(FOLDED[0], { fold: "half" })]), { root, slug: "shelf" }).join("\n");
  assert.match(wrong, /"fold" is "folded" \(the outer screen\) or "unfolded" \(the inner one\)/);
  const tablet = mapProblems(mapOf([question(FOLDED[0], { device: "tablet" })]), { root, slug: "shelf", settings: { simulator: { devices: { tablet: "AAAA" } } } }).join("\n");
  assert.match(tablet, /"fold" is a foldable phone's, and this question is a tablet question/);
  const web = mapProblems(mapOf([question(FOLDED[0], { device: "phone" })]), { root: webProject(), slug: "shelf" }).join("\n");
  assert.match(web, /"fold" is read only where the app is photographed on a foldable phone, and this app's frames are taken in a browser/);
  /* One surface for both folds would head two frames of one option's section with the same words. */
  const same = mapProblems(mapOf(FOLDED.map((one) => question(one, { surface: "Library" }))), { root, slug: "shelf" }).join("\n");
  assert.match(same, /its other fold, so their frames would read as one page twice: name the fold in each surface/);
  assert.doesNotMatch(same, /Camera Shutter/, "the fold's own fix, not the generic one");
  assert.equal(mapProblems(mapOf([question(FOLDED[0], { fold: undefined })]), { root, slug: "shelf" }).join("\n"), "", "a question with no fold is as before");
});

test("every frame of a fold question carries its fold, and each fold of the page has a Today frame of its own", () => {
  const map = mapOf(FOLDED.map((one) => question(one, { compare: true, context: [{ id: "opened", label: "Book Opened", route: "/book/1", expect: ["Chapter 1"] }] })));
  const round = roundFrames({ slug: "shelf", map, built: map.questions, options: optionsOf(), native: true });
  const frames = framesOf(round);
  for (const frame of frames) assert.equal(frame.fold, frame.id.startsWith("library-open") ? "unfolded" : "folded", `${frame.id} carries its question's fold`);
  assert.deepEqual(round.reference.screens.map((one) => `${one.id}:${one.fold}`), ["library-open-today:unfolded", "library-closed-today:folded"], "two Today frames, one per fold");
  assert.deepEqual(round.explorations.map((one) => one.original), ["library-open-today", "library-closed-today"]);
  assert.ok(frames.every((frame) => frame.device === "phone"));
  /* A question with no fold makes frames with none, as before. */
  const plain = mapOf([question(FOLDED[0], { fold: undefined })]);
  assert.ok(framesOf(roundFrames({ slug: "shelf", map: plain, built: plain.questions, options: optionsOf(FOLDED.slice(0, 1)), native: true })).every((frame) => !("fold" in frame)));
  const text = mapText(map, { native: true });
  assert.match(text, /On the unfolded phone: every frame of this panel is taken on its inner screen, while the phone is unfolded/);
  assert.match(text, /On the folded phone: every frame of this panel is taken on its outer screen, while the phone is folded/);
});

test("two folds of one page sharing five options draw five sections, each option folded and unfolded side by side, one verdict each", async () => {
  const map = mapOf();
  const { explorations, reference } = roundFrames({ slug: "shelf", map, built: map.questions, options: optionsOf(), native: true });
  const layout = await importCore("graph-layout.ts", scratch());
  const laid = layout.layoutExplorations({ title: "Library", note: "Library", viewport: { w: 402, h: 874 }, frameScale: 1, flows: [reference], explorations });
  assert.equal(explorations.length, 2, "one panel per fold question: verdicts and rounds stay per question");
  assert.deepEqual(laid.groups.map((group) => group.title), ["1. Shelf", "2. Grid", "3. List", "4. Cards", "5. Stack"]);
  laid.groups.forEach((group, index) => {
    const [option, label] = OPTIONS[index];
    assert.deepEqual(group.nodes.map((node) => node.screen.id), [`library-open-${option}`, `library-closed-${option}`], "unfolded, then folded");
    assert.deepEqual(group.nodes.map((node) => node.screen.fold), ["unfolded", "folded"]);
    assert.ok(group.nodes[1].x > group.nodes[0].x && group.nodes[1].y === group.nodes[0].y, "side by side");
    assert.deepEqual(group.nodes.map((node) => node.option), [index + 1, undefined], "one number per option");
    assert.deepEqual(group.nodes.map((node) => Boolean(node.supporting)), [false, true], "one verdict per option");
    assert.deepEqual(group.nodes.map((node) => node.screen.label), [`${label}: Library, Unfolded`, `${label}: Library, Folded`]);
  });
  assert.deepEqual(laid.problems, []);
});

/* ------------------------------------------------------------------ the loop */

test("the loop takes both folds as one look: --next-round on either, --remove for each when all are disliked, --done and --retire", async () => {
  const root = phoneProject();
  const canvasDir = path.join(root, "design-canvas");
  write(root, "design-canvas/project/explore/shelf/map.json", JSON.stringify(mapOf()));
  for (const [page] of FOLDED) for (const [id] of OPTIONS) write(root, `design-canvas/project/explore/shelf/${page}/${id}.tsx`, "export const option = {};\n");
  /* The like sits on the folded frame: it judges the option on the unfolded page too. */
  write(root, "design-canvas/comments/shelf.json", JSON.stringify({ comments: [{ id: "c1", screenId: "library-closed-2-grid", kind: "like", note: "Liked." }] }));
  const run = (...args) => spawnSync(process.execPath, [path.join(TOOL, "explore-map.mjs"), "--canvas", "shelf", ...args, "--project", root], { encoding: "utf8" });

  const done = await doneSteps({ canvasDir, slug: "shelf", map: mapOf() });
  assert.match(done.text, /Library, Unfolded: design-canvas\/project\/explore\/shelf\/library-open\/2-grid\.tsx, on \/library/, "the like on one fold is the pick on the other");
  assert.match(done.text, /Library, Folded: design-canvas\/project\/explore\/shelf\/library-closed\/2-grid\.tsx, on \/library/);

  const refused = run("--next-round", "library-open", "--keep", "1,2", "--options", "2");
  assert.notEqual(refused.status, 0);
  assert.match(refused.stderr, /library-open: the reviewer liked 2-grid on this panel/);
  const next = run("--next-round", "library-open", "--keep", "2", "--options", "1");
  assert.equal(next.status, 0, next.stderr);
  for (const [page] of FOLDED) assert.deepEqual(readdirSync(path.join(canvasDir, "project/explore/shelf", page)), ["2-grid.tsx"], `${page} keeps the liked option only`);
  const after = JSON.parse(readFileSync(path.join(canvasDir, "project/explore/shelf/map.json"), "utf8"));
  assert.deepEqual(after.questions.map((one) => `${one.id}:${one.fold}:${one.options}`), ["library-open:unfolded:1", "library-closed:folded:1"], "each question keeps its fold");
  assert.match(next.stdout, /library-open, library-closed share their options/);

  /* The Hand Off: every option's section disliked, so both folds go. */
  const { explorations } = roundFrames({ slug: "shelf", map: mapOf(), built: mapOf().questions, options: optionsOf(), native: true });
  const screens = explorations.flatMap((one) => one.screens.map((screen) => ({ screen, groupId: one.id, groupTitle: one.title, view: "exploration", question: one.id })));
  const dislikes = OPTIONS.map(([id], at) => ({ id: `c${at + 1}`, kind: "dislike", screenId: `library-closed-${id}`, note: "Disliked." }));
  const { text, summary } = handoffPrompt({ canvas: "shelf", file: "design-canvas/comments/shelf.json", explore: true, mapped: true, comments: dislikes, removing: null, screens });
  for (const [page] of FOLDED) assert.match(text, new RegExp(`--remove ${page}\\b`));
  assert.equal(summary, "5 disliked", "one verdict per option");

  const removed = run("--remove", "library-closed");
  assert.equal(removed.status, 0, removed.stderr);
  assert.deepEqual(JSON.parse(readFileSync(path.join(canvasDir, "project/explore/shelf/map.json"), "utf8")).questions.map((one) => one.id), ["library-open"]);

  const retired = retireExploration({ canvasDir, slug: "shelf" });
  assert.equal(retired.error, undefined);
  assert.equal(existsSync(path.join(canvasDir, "project/explore/shelf")), false, "both folds' folders leave with the exploration");
  assert.ok(existsSync(path.join(retired.aside, "explore", "library-open", "2-grid.tsx.retired")), "set aside, out of the build");
});

/* ------------------------------------------------------------------ the device: one fold per run */

const DUO = "E4DB9B4E-B4DA-4F03-884B-1FF12D2A3A23";
const REFUSAL = "Cannot choose between 2 displays. Specify one with --display:\n    --display=3  LCD-1 (primary-1) 2007x2853\n    --display=1  LCD (primary) 1398x2034\nInvalid argument\n";
const DUO_LIST = JSON.stringify({
  devices: { "com.apple.CoreSimulator.SimRuntime.iOS-27-1": [{ udid: DUO, name: "iPhone Duo", state: "Booted", isAvailable: true, deviceTypeIdentifier: "com.apple.CoreSimulator.SimDeviceType.iPhone-Duo" }] },
});
let world;
let pictures;
let black;
let lit;
before(() => {
  world = fakeWorld();
  pictures = scratch("explore-folds-pictures-");
  black = path.join(pictures, "black.png");
  lit = path.join(pictures, "lit.png");
  const dark = new Uint8Array(8 * 8 * 4).map((_, at) => (at % 4 === 3 ? 255 : 0));
  writeFileSync(black, encodePng({ w: 8, h: 8, data: dark }));
  writeFileSync(lit, encodePng({ w: 8, h: 8, data: dark.map(() => 255) }));
});
after(() => {
  world?.done();
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
const listed = { bin: "xcrun", args: ["simctl", "list", "devices", "available", "--json"], stdout: DUO_LIST };
const refused = { bin: "xcrun", args: ["simctl", "io", DUO, "screenshot", "*"], code: 22, stderr: REFUSAL };
const enumerated = { bin: "xcrun", args: ["simctl", "io", DUO, "enumerate"], stdoutFile: record("simctl-io-enumerate-duo.txt") };
const shot = (screen, picture) => ({ bin: "xcrun", args: ["simctl", "io", DUO, "screenshot", `--display=${screen}`, "*"], copy: { from: picture, toArg: -1 } });
/* Folded: the inner screen black, the cover screen lit; unfolded, the other way round. */
const folded = () => [listed, refused, enumerated, shot("1", lit), shot("3", black)];
const unfolded = () => [listed, refused, enumerated, shot("1", black), shot("3", lit)];
const duo = () => deviceFor({ simulator: { device: DUO } }, "ios", { env: world.env, deviceHub: path.join(pictures, "none.app"), simulatorApp: path.join(pictures, "none.app") });

/** A phone project whose canvas `shelf` is the round's generated exploration, as explore-round writes it. */
function exploredProject() {
  const root = phoneProject();
  /* The device runs here are about the options' frames per fold: a new screen (no `today`) has no Today frame to photograph. */
  const map = mapOf(FOLDED.map((one) => question(one, { today: null, standalone: false })));
  write(root, "design-canvas/project/explore/shelf/map.json", JSON.stringify(map));
  for (const [page] of FOLDED) for (const [id] of OPTIONS) write(root, `design-canvas/project/explore/shelf/${page}/${id}.tsx`, "export const option = {};\n");
  const round = roundFrames({ slug: "shelf", map, built: map.questions, options: optionsOf(), native: true });
  write(root, "design-canvas/settings.json", JSON.stringify({ simulator: { driver: "xcuitest", app: "com.example.shelf", device: DUO, settle: 0 } }));
  write(root, "design-canvas/project/flows.ts", `export const SHELF = { title: "Library", flows: [${JSON.stringify(round.reference)}], explorations: ${JSON.stringify(round.explorations)} };\n`);
  /* Old enough that a run's pictures are newer than the files they were drawn from. */
  const old = new Date(Date.now() - 60_000);
  for (const [page] of FOLDED) for (const [id] of OPTIONS) utimesSync(path.join(root, `design-canvas/project/explore/shelf/${page}/${id}.tsx`), old, old);
  utimesSync(path.join(root, "design-canvas/project/explore/shelf/map.json"), old, old);
  return { root, canvasDir: path.join(root, "design-canvas"), map, frames: framesOf(round) };
}
const shotsOf = (canvasDir) => {
  const file = path.join(canvasDir, "shots", "shelf", "manifest.json");
  return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")).shots : [];
};
const dueOf = (app, now, extra = {}) =>
  phoneDue({ frames: app.frames, shots: shotsOf(app.canvasDir), shotsDir: path.join(app.canvasDir, "shots", "shelf"), root: app.root, changedAt: 0, now, viewport: { w: 402, h: 874 }, ...extra });
/** One device run, as explore-round starts it: `--only` the frames due. */
async function capture(app, only) {
  const lines = [];
  /* Each option page draws its option, marked as the option page marks the state it rendered. */
  const mark = (frame) => ({
    id: "o0", tag: `explore-state:${/data-explore-state="([^"]+)"/.exec(frame.expectSelector)[1]}`, role: "group", label: "", value: null, hint: null,
    box: { x: 0, y: 0, w: 402, h: 874 }, actions: [], enabled: true, selected: false, focused: false, surface: null,
  });
  const states = Object.fromEntries(app.frames.map((frame) => [frame.id, { route: "/", surfaces: [], nodes: [mark(frame)] }]));
  const routes = Object.fromEntries(app.frames.map((frame) => [frame.route, frame.id]));
  const result = await captureDevice({
    root: app.root,
    canvasDir: app.canvasDir,
    slug: "shelf",
    only,
    device: duo(),
    driver: createFakeDriver({ states, routes }),
    clock: fakeClock(),
    log: (line = "") => lines.push(String(line)),
    platform: "ios",
    writePictures: async (from, to, small) => {
      writeFileSync(to, readFileSync(from));
      writeFileSync(small, readFileSync(from));
    },
  });
  return { result, lines };
}
const check = (app) =>
  missingStateProblems({ screens: app.frames, shots: shotsOf(app.canvasDir), maps: new Map([["shelf", app.map]]), optionsOf: (slug, id) => OPTIONS.map(([option]) => option).filter(() => app.map.questions.some((one) => one.id === id)) });
const ids = (fold) => OPTIONS.map(([id]) => `library-${fold === "folded" ? "closed" : "open"}-${id}`);

test("the device's size read for a round also says how a foldable is folded", async () => {
  const phone = (fold) => ({ ready: async () => ({ ok: true }), scale: async () => ({ ok: true, scale: 3 }), screenshot: async () => ({ ok: true, w: 1206, h: 2622, ...(fold ? { fold } : {}) }) });
  assert.deepEqual(await deviceSize({ device: phone("folded") }), { w: 402, h: 874, fold: "folded" });
  assert.deepEqual(await deviceSize({ device: phone(null) }), { w: 402, h: 874 }, "a phone with one screen says no fold");
  /* The real device layer, on a two-screen phone held folded: the lit cover screen. */
  world.script([...folded(), { bin: "xcrun", args: ["simctl", "list", "devicetypes", "--json"], stdout: JSON.stringify({ devicetypes: [{ identifier: "com.apple.CoreSimulator.SimDeviceType.iPhone-Duo", bundlePath: "/duo.simdevicetype" }] }) }, { bin: "plutil", args: [], prefix: true, stdout: "3\n" }]);
  assert.equal((await deviceSize({ device: duo() }))?.fold, "folded");
});

test("run one photographs the folded phone's frames only and owes the unfolded ones; run two takes them and keeps run one's pictures", async () => {
  const app = exploredProject();
  /* Run one, on the phone held folded: nothing photographed yet, so every frame of this fold is due and the other fold's are owed. */
  const first = dueOf(app, { w: 8, h: 8, fold: "folded" }, { everything: true });
  assert.deepEqual(first.due, ids("folded"), "only the folded frames are photographed");
  assert.deepEqual(first.owed.map((one) => one.id), ids("unfolded"));
  assert.equal(foldNext({ fold: "folded", later: first.owed }), `Unfold the phone, then run again: 5 frame(s) wait for the unfolded phone (${ids("unfolded").join(", ")})`);
  assert.match(foldNext({ fold: "folded", later: first.owed }), FOLD_NEXT);
  world.script(folded());
  const one = await capture(app, first.due);
  assert.deepEqual(one.result.failures, [], one.lines.join("\n"));
  assert.deepEqual(one.result.written, ids("folded"));
  assert.deepEqual(one.result.waiting, [], "the capture was asked for this fold's frames only");
  assert.ok(shotsOf(app.canvasDir).every((shot) => shot.fold === "folded"));
  /* The check owes the other fold, in the capture's own line, and is not passed. */
  const owed = check(app);
  assert.deepEqual(owed, [`Unfold the phone, then run again: 5 frame(s) wait for the unfolded phone (${ids("unfolded").join(", ")})`]);
  assert.ok(owed.every((line) => FOLD_NEXT.test(line)) && !owed.some((line) => /never captured/.test(line)));

  /* A run again on the same folded phone takes nothing and still owes the unfolded frames, never their widths. */
  const again = dueOf(app, { w: shotsOf(app.canvasDir)[0].w, h: 874, fold: "folded" });
  assert.deepEqual(again.due, []);
  assert.deepEqual(again.owed.map((one) => one.id), ids("unfolded"));

  /* Run two, on the other simulator, held unfolded: a different width, which never makes the folded frames due. */
  const second = dueOf(app, { w: 699, h: 1017, fold: "unfolded" });
  assert.deepEqual(second.due, ids("unfolded"));
  assert.deepEqual(second.owed, [], "the folded frames keep their pictures and are owed nothing");
  const before = Object.fromEntries(shotsOf(app.canvasDir).map((shot) => [shot.screenId, shot.capturedAt]));
  world.script(unfolded());
  const two = await capture(app, second.due);
  assert.deepEqual(two.result.failures, [], two.lines.join("\n"));
  assert.deepEqual(two.result.written, ids("unfolded"));
  const shots = shotsOf(app.canvasDir);
  assert.equal(shots.length, 10, "both folds are on record");
  for (const id of ids("folded")) assert.equal(shots.find((shot) => shot.screenId === id).capturedAt, before[id], `${id} keeps run one's picture`);
  for (const id of ids("unfolded")) assert.equal(shots.find((shot) => shot.screenId === id).fold, "unfolded");
  assert.deepEqual(check(app), [], "the check passes once both folds are taken");

  /* An option changed after both runs: on the unfolded phone, its folded frame is owed again, never retaken on the wrong fold. */
  const later = new Date(Date.now() + 60_000);
  utimesSync(path.join(app.root, "design-canvas/project/explore/shelf/library-closed/3-list.tsx"), later, later);
  const unfoldedWidth = shots.find((shot) => shot.screenId === "library-open-1-shelf").w;
  const third = dueOf(app, { w: unfoldedWidth, h: 1017, fold: "unfolded" });
  assert.deepEqual(third.due, []);
  assert.deepEqual(third.owed.map((one) => one.id), ["library-closed-3-list"]);
  assert.equal(foldNext({ fold: "unfolded", later: third.owed }), "Fold the phone, then run again: 1 frame(s) wait for the folded phone (library-closed-3-list)");
});

test("a phone whose fold cannot be read leaves every due frame to the capture, as before, and a frame with no fold is unchanged", () => {
  const app = exploredProject();
  const unread = dueOf(app, null, { everything: true });
  assert.equal(unread.due.length, 10, "the capture's own fold plan sorts them");
  assert.deepEqual(unread.owed, []);
  const plain = { ...app, frames: app.frames.map(({ fold, ...rest }) => (void fold, rest)) };
  assert.deepEqual(dueOf(plain, { w: 402, h: 874, fold: "folded" }, { everything: true }).owed, [], "frames with no fold are never owed");
  /* The check keeps its own words for a frame with no fold. */
  assert.match(check(plain).join("\n"), /library-open-1-shelf: declared and never captured/);
});

/* ------------------------------------------------------------------ an option's states: a row per group, each state's folds side by side */

const GROUPS = [
  ["Closed and Capture", ["closed", "capture"]],
  ["Adjust", ["exposure", "contrast", "warmth", "shadows"]],
  ["Lighting", ["soft", "hard", "rim", "backlit"]],
  ["Spin and More", ["spin", "zoom", "share", "full"]],
];
const STATES = GROUPS.flatMap(([group, ids]) => ids.map((id) => ({ id, label: id[0].toUpperCase() + id.slice(1), new: true, group })));
const foldQuestions = (extra) => FOLDED.map((one) => question(one, { states: STATES, ...extra }));
const optionsWithStates = (ids) =>
  FOLDED.flatMap(([page]) => ids.map((id) => ({ question: page, id, file: `x/${page}/${id}.tsx`, states: STATES.map((one) => one.id), fields: { label: id.slice(2), note: id } })));
async function laidOut(map, options, native = true) {
  const { explorations, reference } = roundFrames({ slug: "shelf", map, built: map.questions, options, native });
  const layout = await importCore("graph-layout.ts", scratch());
  return layout.layoutExplorations({ title: "Library", note: "Library", viewport: { w: 402, h: 874 }, frameScale: 1, flows: [reference], explorations });
}
/** A section's nodes as lines, top to bottom, each left to right. */
const linesOf = (group) => [...new Set(group.nodes.map((node) => node.y))].sort((a, b) => a - b).map((y) => group.nodes.filter((node) => node.y === y).sort((a, b) => a.x - b.x));
const frameId = (page, option, state) => `${page}-${option}${state === STATES[0].id ? "" : `-${state}`}`;

test("one option with fourteen states in four groups, on both folds: a row per group, in the map's order, each state unfolded then folded", async () => {
  const laid = await laidOut(mapOf(foldQuestions({ options: 1, plan: [{ answers: "One inspector" }] })), optionsWithStates(["1-inspector"]));
  assert.equal(laid.groups.length, 1, "one section: the option");
  const lines = linesOf(laid.groups[0]);
  assert.equal(lines.length, GROUPS.length, "a row per state group");
  lines.forEach((line, at) => {
    const states = GROUPS[at][1];
    assert.deepEqual(
      line.map((node) => node.screen.id),
      states.flatMap((state) => [frameId("library-open", "1-inspector", state), frameId("library-closed", "1-inspector", state)]),
      `${GROUPS[at][0]}: each state's unfolded frame, then its folded twin`,
    );
    assert.deepEqual(line.map((node) => node.screen.fold), states.flatMap(() => ["unfolded", "folded"]));
  });
  const nodes = laid.groups[0].nodes;
  assert.equal(nodes.filter((node) => !node.supporting).length, 1, "one verdict for the option");
  assert.equal(nodes.filter((node) => node.option !== undefined).length, 0, "a section of one option is not numbered");
  assert.deepEqual(laid.problems, []);
});

test("two options on both folds: a section each, the same rows and pairs inside, one number and one verdict per option", async () => {
  const laid = await laidOut(mapOf(foldQuestions({ options: 2, allStates: true, plan: [{ answers: "Tabs" }, { answers: "Drawer" }] })), optionsWithStates(["1-tabs", "2-drawer"]));
  assert.deepEqual(laid.groups.map((group) => group.title), ["1. tabs", "2. drawer"]);
  laid.groups.forEach((group, index) => {
    const option = ["1-tabs", "2-drawer"][index];
    const lines = linesOf(group);
    assert.equal(lines.length, GROUPS.length);
    assert.deepEqual(lines[1].map((node) => node.screen.id), GROUPS[1][1].flatMap((state) => [frameId("library-open", option, state), frameId("library-closed", option, state)]));
    assert.deepEqual(group.nodes.filter((node) => node.option !== undefined).map((node) => [node.option, node.screen.id]), [[index + 1, frameId("library-open", option, "closed")]]);
    assert.equal(group.nodes.filter((node) => !node.supporting).length, 1, "one verdict per option");
    if (index > 0) assert.ok(group.box.y >= laid.groups[0].box.y + laid.groups[0].box.h, "sections stacked");
  });
});

test("pages without folds: a row per state group, each row in question order as before; without groups, one row exactly as before", async () => {
  const pages = [
    ["budget", "Budget", undefined],
    ["history", "History", undefined],
  ];
  const map = { ...mapOf(pages.map((one) => question(one, { fold: undefined, states: STATES, options: 1, plan: [{ answers: "One look" }] }))) };
  const options = pages.flatMap(([page]) => [{ question: page, id: "1-look", file: `x/${page}/1-look.tsx`, states: STATES.map((one) => one.id), fields: { label: "Look", note: "One look" } }]);
  const lines = linesOf((await laidOut(map, options, false)).groups[0]);
  assert.equal(lines.length, GROUPS.length);
  assert.deepEqual(lines[0].map((node) => node.screen.id), ["budget-1-look", "budget-1-look-capture", "history-1-look", "history-1-look-capture"], "question order: no pairing without folds");
  const flat = { ...mapOf(pages.map((one) => question(one, { fold: undefined, options: 1, plan: [{ answers: "One look" }], states: [{ id: "a", label: "A", new: true }, { id: "b", label: "B", new: true }] }))) };
  const flatOptions = pages.map(([page]) => ({ question: page, id: "1-look", file: `x/${page}/1-look.tsx`, states: ["a", "b"], fields: { label: "Look", note: "One look" } }));
  const one = linesOf((await laidOut(flat, flatOptions, false)).groups[0]);
  assert.deepEqual(one.map((line) => line.map((node) => node.screen.id)), [["budget-1-look", "budget-1-look-b", "history-1-look", "history-1-look-b"]], "one row, as declared");
});
