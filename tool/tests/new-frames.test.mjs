/**
 * Tests for `new-frames.mjs`: a frame is new only when the canvas never held a picture of it, a changed frame is never new, and
 * a rename carries a frame's place in the waiting queue instead of putting an old frame back in it.
 *
 *   node --test tool/tests/new-frames.test.mjs
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { classifyFrames, declaredRenames, nextWaiting, sayFrames, systemFrames } from "../new-frames.mjs";
import { judge } from "../visual-delta.mjs";

/* A shot whose code is what its picture says: another picture means the product's code under it moved (an edit). */
const shot = (screenId, hash) => ({ screenId, hash, stamp: { decl: "d", sources: { "app/page.tsx": hash }, product: { "app/page.tsx": hash } } });

test("an id with no picture before is new, and the only new one", () => {
  const frames = classifyFrames({ before: [shot("a", "1")], after: [shot("a", "1"), shot("b", "2")] });
  assert.deepEqual(frames.new, ["b"]);
  assert.deepEqual(frames.unchanged, ["a"]);
  assert.deepEqual(frames.changed, []);
});

test("a frame whose picture changed is changed, never new", () => {
  const frames = classifyFrames({ before: [shot("a", "1"), shot("b", "2")], after: [shot("a", "9"), shot("b", "2")] });
  assert.deepEqual(frames.changed, ["a"]);
  assert.deepEqual(frames.unchanged, ["b"]);
  assert.deepEqual(frames.new, []);
});

test("an identical picture is unchanged", () => {
  const frames = classifyFrames({ before: [shot("a", "1")], after: [shot("a", "1")] });
  assert.deepEqual(frames, { new: [], changed: [], unchanged: ["a"], renamed: [], deleted: [] });
});

test("an id that left is deleted", () => {
  const frames = classifyFrames({ before: [shot("a", "1"), shot("b", "2")], after: [shot("a", "1")] });
  assert.deepEqual(frames.deleted, ["b"]);
  assert.deepEqual(frames.new, []);
});

test("a rename named in successors is a rename even when the picture changed with it", () => {
  const frames = classifyFrames({
    before: [shot("old", "1")],
    after: [shot("fresh", "7")],
    successors: { old: "fresh" },
  });
  assert.deepEqual(frames.renamed, [{ from: "old", to: "fresh", by: "successors" }]);
  assert.deepEqual(frames.new, []);
  assert.deepEqual(frames.deleted, []);
});

test("a rename with no successors entry is told by an identical picture", () => {
  const frames = classifyFrames({ before: [shot("old", "1"), shot("keep", "2")], after: [shot("renamed", "1"), shot("keep", "2")] });
  assert.deepEqual(frames.renamed, [{ from: "old", to: "renamed", by: "picture" }]);
  assert.deepEqual(frames.new, []);
  assert.deepEqual(frames.deleted, []);
});

test("an identical picture proves nothing when more than one frame could be its source", () => {
  const frames = classifyFrames({ before: [shot("empty-a", "0"), shot("empty-b", "0")], after: [shot("empty-c", "0")] });
  assert.deepEqual(frames.renamed, []);
  assert.deepEqual(frames.new, ["empty-c"]);
  assert.deepEqual(frames.deleted.sort(), ["empty-a", "empty-b"]);
});

test("a rename that also changed its picture, named nowhere, cannot be told from a new frame", () => {
  const frames = classifyFrames({ before: [shot("old", "1")], after: [shot("other", "5")] });
  assert.deepEqual(frames.new, ["other"]);
  assert.deepEqual(frames.deleted, ["old"]);
});

test("a later entry for the same id wins, as it does in the manifest", () => {
  const frames = classifyFrames({ before: [shot("a", "1")], after: [shot("a", "1"), shot("a", "2")] });
  assert.deepEqual(frames.changed, ["a"]);
});

test("successors chains are followed, and releases and circles rename nothing", () => {
  assert.deepEqual(declaredRenames({ a: "b", b: "c", gone: null, x: "y", y: "x" }), [
    { from: "a", to: "c" },
    { from: "b", to: "c" },
  ]);
  assert.deepEqual(declaredRenames(undefined), []);
});

test("sayFrames names every kind that happened", () => {
  const line = sayFrames({ new: ["n"], changed: ["c"], unchanged: ["u"], renamed: [{ from: "o", to: "r", by: "picture" }], deleted: ["d"] });
  assert.equal(line, "frames: 1 new (n), 1 changed (c), 1 renamed (o -> r), 1 removed (d)");
  assert.equal(sayFrames({ new: [], changed: [], unchanged: ["u"], renamed: [], deleted: [] }), "frames: nothing new, changed, renamed or removed");
});

test("sayFrames uses the change report's definition of changed: new bytes with no pixel changed are not counted", () => {
  const frames = { new: [], changed: ["a", "b", "c"], unchanged: [], renamed: [], deleted: [] };
  assert.equal(sayFrames(frames, new Set(["a", "c"])), "frames: 1 changed (b)");
  assert.equal(sayFrames(frames, new Set(["a", "b", "c"])), "frames: nothing new, changed, renamed or removed");
  /* The queue reads the same set, so the line and the waiting map agree. */
  const before = ["a", "b", "c"].map((id) => shot(id, "1"));
  const after = ["a", "b", "c"].map((id) => shot(id, "2"));
  const waiting = nextWaiting({ waiting: {}, frames, before, after, declared: new Set(["a", "b", "c"]), identical: new Set(["a", "c"]), viewed: true });
  assert.deepEqual(Object.keys(waiting), ["b"]);
});

/**
 * The waiting map after one capture from `before` to `after`, every id in `after` declared unless `declared` says otherwise.
 * The reviewer has visited unless `viewed` says otherwise.
 */
const waitAfter = ({ waiting, before, after, successors = {}, declared, viewed = true }) =>
  nextWaiting({
    waiting,
    frames: classifyFrames({ before, after, successors }),
    before,
    after,
    declared: declared ?? new Set(after.map((one) => one.screenId)),
    successors,
    viewed,
  });

test("a new frame waits as new and a changed one as changed; an unchanged one does not wait", () => {
  const before = [shot("a", "1"), shot("b", "2")];
  const after = [shot("a", "9"), shot("b", "2"), shot("c", "3")];
  assert.deepEqual(waitAfter({ waiting: undefined, before, after }), { c: "new", a: "changed" });
});

test("before the reviewer's first visit nothing is queued, however many captures run", () => {
  assert.equal(waitAfter({ waiting: undefined, before: [], after: [shot("a", "1"), shot("b", "2")], viewed: false }), undefined);
  const before = [shot("a", "1"), shot("b", "2")];
  const after = [shot("a", "9"), shot("b", "2"), shot("c", "3")];
  assert.equal(waitAfter({ waiting: undefined, before, after, viewed: false }), undefined);
  const empty = {};
  assert.equal(waitAfter({ waiting: empty, before, after, viewed: false }), empty, "the same map comes back");
});

test("after the first visit a frame that arrives waits as new, even on a canvas with no earlier picture", () => {
  const before = [shot("a", "1")];
  const after = [shot("a", "1"), shot("b", "2")];
  assert.deepEqual(waitAfter({ waiting: {}, before, after }), { b: "new" });
  assert.deepEqual(waitAfter({ waiting: {}, before: [], after: [shot("a", "1")] }), { a: "new" });
});

test("a frame still waiting as new stays new when its picture changes again", () => {
  const before = [shot("a", "1")];
  const after = [shot("a", "2")];
  assert.deepEqual(waitAfter({ waiting: { a: "new" }, before, after }), { a: "new" });
});

test("earlier entries stay, undeclared ones go, and the same map comes back when nothing changed", () => {
  const before = [shot("a", "1"), shot("b", "2")];
  const after = [shot("a", "1"), shot("b", "2")];
  const map = { a: "changed" };
  assert.equal(waitAfter({ waiting: map, before, after }), map);
  assert.deepEqual(waitAfter({ waiting: { a: "changed", gone: "new" }, before, after }), { a: "changed" });
});

test("a rename carries the entry, and a reviewed frame renamed with a new picture waits as changed", () => {
  const before = [shot("old", "1"), shot("was", "5"), shot("same", "7")];
  const after = [shot("fresh", "2"), shot("now", "5"), shot("kept", "7")];
  const successors = { old: "fresh", was: "now" };
  assert.deepEqual(waitAfter({ waiting: {}, before, after, successors }), { fresh: "changed" });
  assert.deepEqual(waitAfter({ waiting: { was: "new" }, before, after, successors }), { fresh: "changed", now: "new" });
});

test("a declared rename whose new id arrives in a later capture takes the old id's entry, or none", () => {
  /* The old id left in an earlier capture; its entry was kept because `successors` still names it. */
  const before = [shot("other", "1")];
  const after = [shot("other", "1"), shot("renamed", "2")];
  const successors = { gone: "renamed" };
  assert.deepEqual(waitAfter({ waiting: { gone: "new" }, before, after, successors }), { renamed: "new" });
  assert.equal(waitAfter({ waiting: undefined, before, after, successors }), undefined);
});

test("a frame the change report measured identical does not wait as changed, so the queue and the report agree", () => {
  const before = [shot("a", "1"), shot("b", "2"), shot("old", "3")];
  const after = [shot("a", "9"), shot("b", "8"), shot("renamed", "4")];
  const successors = { old: "renamed" };
  const frames = classifyFrames({ before, after, successors });
  const declared = new Set(["a", "b", "renamed"]);
  assert.deepEqual(nextWaiting({ waiting: {}, frames, before, after, declared, successors, viewed: true }), { a: "changed", b: "changed", renamed: "changed" });
  assert.deepEqual(nextWaiting({ waiting: {}, frames, before, after, declared, successors, identical: new Set(["b", "renamed"]), viewed: true }), { a: "changed" });
  /* The report's verdict: a few pixels past the tolerance (a corner radius) are a change; none at all is identical. */
  assert.equal(judge({ changedPct: 0.00017, outsidePct: 0.00017, hasComments: false, sizeChanged: false }).status, "changed");
  assert.equal(judge({ changedPct: 0, outsidePct: 0, hasComments: false, sizeChanged: false }).status, "identical");
});

test("a picture that moved with its data or the date, under the same stamp, does not wait as changed; a new stamp does", () => {
  const stamp = (decl, source) => ({ decl, sources: { "app/page.tsx": source }, product: { "app/page.tsx": source } });
  const before = [{ ...shot("dash", "h1"), stamp: stamp("d", "s1") }, { ...shot("edited", "h2"), stamp: stamp("d", "s1") }];
  const after = [{ ...shot("dash", "h1b"), stamp: stamp("d", "s1") }, { ...shot("edited", "h2b"), stamp: stamp("d", "s2") }];
  const frames = classifyFrames({ before, after });
  assert.deepEqual(nextWaiting({ waiting: {}, frames, before, after, declared: new Set(["dash", "edited"]), viewed: true }), { edited: "changed" });
});

test("a screen with comments of its own never waits as changed: its comments carry the review", () => {
  const before = [shot("a", "1"), shot("b", "1")];
  const after = [shot("a", "2"), shot("b", "2")];
  const frames = classifyFrames({ before, after });
  assert.deepEqual(nextWaiting({ waiting: {}, frames, before, after, declared: new Set(["a", "b"]), commented: new Set(["a"]), viewed: true }), { b: "changed" });
});

test("an edit that changed few pixels still waits as changed (a copy edit is a change); a date that moved beside it is not the edit", () => {
  const words = (one, lines) => ({ ...one, words: lines });
  const before = [words(shot("copy", "1"), ["Create New Photos of Your Piece"]), words(shot("clock", "1"), ["Visits", "2 days ago"]), words(shot("dated", "1"), ["Oct 19, 2026"])];
  const after = [words(shot("copy", "2"), ["Generate Studio Quality Shots"]), words(shot("clock", "2"), ["Visits", "4 days ago"]), words(shot("dated", "2"), ["Oct 21, 2026"])];
  const frames = classifyFrames({ before, after });
  const slight = new Set(["copy", "clock", "dated"]);
  assert.deepEqual(nextWaiting({ waiting: {}, frames, before, after, declared: new Set(["copy", "clock", "dated"]), slight, viewed: true }), { copy: "changed" });
  /* The clock's words beside a change big enough to be the edit's own: the edit counts. */
  assert.deepEqual(nextWaiting({ waiting: {}, frames, before, after, declared: new Set(["copy", "clock", "dated"]), slight: new Set(["copy"]), viewed: true }), { copy: "changed", clock: "changed", dated: "changed" });
});

test("a shot with no stamp, from an older tool, never waits as changed: nothing can say an edit changed it", () => {
  const before = [{ screenId: "old", hash: "1" }];
  const after = [shot("old", "2")];
  const frames = classifyFrames({ before, after });
  assert.deepEqual(nextWaiting({ waiting: {}, frames, before, after, declared: new Set(["old"]), viewed: true }), {});
});

test("a canvas rebuilt with no product work fills nothing: a redeclared frame, a review-only line or an older shot never waits as changed", () => {
  const stamp = (decl, sources, product) => ({ decl, sources, ...(product ? { product } : {}) });
  const before = [
    { ...shot("redeclared", "1"), stamp: stamp("still", { "a.tsx": "s1" }, { "a.tsx": "p1" }) },
    { ...shot("review-line", "1"), stamp: stamp("d", { "a.tsx": "s1" }, { "a.tsx": "p1" }) },
    { ...shot("older", "1"), stamp: stamp("d", { "a.tsx": "s1" }) },
    { ...shot("product", "1"), stamp: stamp("d", { "a.tsx": "s1" }, { "a.tsx": "p1" }) },
  ];
  const after = [
    { ...shot("redeclared", "2"), stamp: stamp("live", { "a.tsx": "s2" }, { "a.tsx": "p2" }) },
    { ...shot("review-line", "2"), stamp: stamp("d", { "a.tsx": "s2" }, { "a.tsx": "p1" }) },
    { ...shot("older", "2"), stamp: stamp("d", { "a.tsx": "s2" }, { "a.tsx": "p2" }) },
    { ...shot("product", "2"), stamp: stamp("d", { "a.tsx": "s2" }, { "a.tsx": "p2" }) },
  ];
  const frames = classifyFrames({ before, after });
  assert.deepEqual(nextWaiting({ waiting: {}, frames, before, after, declared: new Set(["redeclared", "review-line", "older", "product"]), viewed: true }), { product: "changed" });
});

test("a stamp that lists other files, with no listed file moved (the pins file counted per pin), is not product work", () => {
  const stamp = (product) => ({ decl: "d", sources: product, product });
  const before = [
    { ...shot("restamped", "1"), stamp: stamp({ "a.tsx": "p1", "design-canvas/project/states.ts": "x1", "store/other.ts": "o1" }) },
    { ...shot("edited", "1"), stamp: stamp({ "a.tsx": "p1", "design-canvas/project/states.ts": "x1" }) },
  ];
  const after = [
    { ...shot("restamped", "2"), stamp: stamp({ "a.tsx": "p1", "design-canvas/project/states.ts#rest": "r1" }) },
    { ...shot("edited", "2"), stamp: stamp({ "a.tsx": "p2", "design-canvas/project/states.ts#rest": "r1" }) },
  ];
  const frames = classifyFrames({ before, after });
  assert.deepEqual(nextWaiting({ waiting: {}, frames, before, after, declared: new Set(["restamped", "edited"]), viewed: true }), { edited: "changed" });
});

/* The Design System's parts, through the same queue: a set is a frame under `system:<set id>`, its code is its product stamp. */
const part = (id, hash, code) => ({
  id,
  source: `components/ui/${id}.tsx`,
  ...(code ? { code } : {}),
  blocks: [{ id: "b", rows: [{ id: "a" }], columns: [{ id: "default" }], cells: { "b/a/default": { w: 80, h: 40, hash } } }],
});
const partsWaiting = (beforeSets, afterSets, waiting = {}) => {
  const before = systemFrames(beforeSets);
  const after = systemFrames(afterSets);
  return nextWaiting({ waiting, frames: classifyFrames({ before, after }), before, after, declared: new Set(after.map((one) => one.screenId)), viewed: true });
};

test("a part whose code and picture changed waits as changed, a new part as new, under the id its comments use", () => {
  const waiting = partsWaiting([part("button", "1", "c1")], [part("button", "2", "c2"), part("badge", "3", "c3")]);
  assert.deepEqual(waiting, { "system:button": "changed", "system:badge": "new" });
});

test("a part whose picture changed while its code did not, or with no code recorded, does not wait as changed", () => {
  assert.deepEqual(partsWaiting([part("button", "1", "c1")], [part("button", "2", "c1")]), {});
  assert.deepEqual(partsWaiting([part("button", "1")], [part("button", "2", "c2")]), {});
});

test("a part left off the tab leaves the queue", () => {
  assert.deepEqual(partsWaiting([part("button", "1", "c1"), part("panel", "2", "c2")], [part("button", "1", "c1")], { "system:panel": "new" }), {});
});

/* Parts are built in batches, the way screens are captured: the same queue, the same first visit, as `system-capture.mjs` calls it. */
const systemRun = ({ previous, written, file }) => {
  const before = systemFrames(previous);
  const after = systemFrames(written);
  const commented = new Set((file.comments ?? []).map((one) => one.screenId));
  return nextWaiting({ waiting: file.waiting, frames: classifyFrames({ before, after }), before, after, declared: new Set(after.map((one) => one.screenId)), commented, viewed: Boolean(file.viewedAt) });
};

test("a first build starts at zero marks, as screens do, and the next batch marks only the parts it added and the ones whose code moved", () => {
  const first = [part("button", "1", "c1"), part("badge", "2", "c2"), part("input", "3", "c3")];
  /* The first build, before the reviewer has opened the Design System canvas: nothing is queued. */
  assert.equal(systemRun({ previous: [], written: first, file: { comments: [] } }), undefined);
  /* The visit (`firstVisit`) records `viewedAt` and empties the queue. */
  const visited = { comments: [], viewedAt: "2026-11-09T10:00:00.000Z", waiting: {} };
  /* The second batch adds two parts and edits the button's code; the badge's picture moved without its code (a specimen
     rewrite, or cards cut another way), and the input is untouched. */
  const second = [part("button", "4", "c1b"), part("badge", "5", "c2"), part("input", "3", "c3"), part("select", "6", "c6"), part("dialog", "7", "c7")];
  const waiting = systemRun({ previous: first, written: second, file: visited });
  assert.deepEqual(waiting, { "system:button": "changed", "system:select": "new", "system:dialog": "new" });
  /* A third run with nothing new keeps the queue as it is until the reviewer approves. */
  assert.equal(systemRun({ previous: second, written: second, file: { ...visited, waiting } }), waiting);
});

test("a canvas the reviewer already reviewed is not marked all over again when every part's picture is retaken", () => {
  const sets = [part("button", "1", "c1"), part("badge", "2", "c2")];
  const retaken = [part("button", "8", "c1"), part("badge", "9", "c2")];
  assert.deepEqual(systemRun({ previous: sets, written: retaken, file: { comments: [], viewedAt: "2026-11-09T10:00:00.000Z", waiting: {} } }), {});
});
