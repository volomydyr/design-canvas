/**
 * A picture that came out nearly one flat color while it should show more is named, and a screen that really is near-blank is
 * not (`nearlyEmpty`, `pageOf` in shoot.mjs; `emptyPictures`, `emptyFrames`, `optionPanels`, `loadingFrames` in check-canvas.mjs).
 * Opens no page.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { emptyFrames, emptyPictures, loadingFrames, optionPanels } from "../check-canvas.mjs";
import { FULL_INK, heldInShot, INK_MAX, inkOf, loadingState, nearlyEmpty, otherStates, pageOf, WORDY_CHARS } from "../shoot.mjs";

/* Shares of one flat color (`FLAT_SHARE`) on a 1024 by 700 picture: a spinner with one short line, a finished sparse screen (a
   heading, a sentence and a button), a full editor. */
const W = 1024;
const H = 700;
const share = (ink) => 1 - ink / (W * H);
const SPINNER = share(1_300);
const FINISHED_SPARSE = share(10_000);
const FULL = share(300_000);

test("pageOf: an option page is its question, any other frame its route's path", () => {
  assert.equal(pageOf("/design-canvas/explore/video/editor/1-card?state=default"), "explore:video/editor");
  assert.equal(pageOf("/design-canvas/explore/video/editor/2-strip?state=error"), "explore:video/editor");
  assert.equal(pageOf("/editor?explore=video/editor/1-card&state=default"), "/editor");
  assert.equal(pageOf("/editor#top"), "/editor");
  assert.notEqual(pageOf("/editor"), pageOf("/library"));
});

test("nearlyEmpty: flat while the words or a sibling say more is named; anything else is not", () => {
  assert.ok(INK_MAX < FULL_INK);
  assert.equal(inkOf({ flat: SPINNER, w: W, h: H }), 1_300);
  assert.equal(inkOf({ flat: SPINNER }), null, "no size, no measure");
  const at = (flat) => ({ flat, w: W, h: H });
  /* Flat, and another frame of the page is full. */
  assert.equal(nearlyEmpty({ ...at(SPINNER), words: ["Loading video…"], siblings: [{ id: "editor-full", ...at(FULL) }] }), "editor-full, another frame of the same page, is not");
  /* The same ink on a phone-sized picture is as empty: the rule is in CSS pixels, not a share. */
  assert.ok(nearlyEmpty({ flat: 1 - 1_300 / (390 * 844), w: 390, h: 844, words: [], siblings: [{ id: "editor-full", ...at(FULL) }] }));
  /* Flat, and its own words describe a full screen. */
  const long = Array.from({ length: 12 }, (_, k) => `Clip ${k + 1} on the timeline, trimmed`);
  assert.ok(long.join("").length >= WORDY_CHARS);
  assert.match(nearlyEmpty({ ...at(SPINNER), words: long, siblings: [] }), /^its words hold \d+ characters of text$/);
  /* A finished sparse screen (a heading, a sentence and a button) is not flat enough, beside a full sibling. */
  assert.equal(nearlyEmpty({ ...at(FINISHED_SPARSE), words: ["No clips yet", "Add a clip to start", "Add clip"], siblings: [{ id: "editor-full", ...at(FULL) }] }), null);
  /* A near-blank page whose every frame is as sparse: nothing to compare with, so it passes. */
  assert.equal(nearlyEmpty({ ...at(SPINNER), words: ["Done"], siblings: [{ id: "other", ...at(share(1_800)) }] }), null);
  assert.equal(nearlyEmpty({ ...at(SPINNER), words: ["Done"], siblings: [] }), null);
  /* No measure (a picture recorded before the measure existed, or one that could not be read): never judged. */
  assert.equal(nearlyEmpty({ flat: undefined, w: W, h: H, words: long, siblings: [{ id: "x", ...at(FULL) }] }), null);
  assert.equal(nearlyEmpty({ flat: null, w: W, h: H, words: long }), null);
  /* A sibling without a measure says nothing. */
  assert.equal(nearlyEmpty({ ...at(SPINNER), words: ["Loading"], siblings: [{ id: "old", w: W, h: H }] }), null);
});

const screens = [
  { id: "editor-1-card-default", route: "/design-canvas/explore/video/editor/1-card?state=default" },
  { id: "editor-2-strip-default", route: "/design-canvas/explore/video/editor/2-strip?state=default" },
  { id: "editor-3-dock-default", route: "/design-canvas/explore/video/editor/3-dock?state=default" },
  { id: "library", route: "/library" },
  { id: "library-empty", route: "/library?state=empty" },
];
const maps = new Map([["video", { questions: [{ id: "editor", states: [{ id: "default", label: "Default" }] }] }]]);
const shot = (screenId, flat, words, extra = {}) => ({ screenId, file: `${screenId}.webp`, hash: screenId, w: W, h: H, flat, words, ...extra });

test("check: an option frame that came out as a spinner beside full options is named with a plain line and compared as nothing", () => {
  const shots = [
    shot("editor-1-card-default", FULL, ["Editor", "Timeline", "Export"]),
    shot("editor-2-strip-default", SPINNER, ["Loading video…"]),
    shot("editor-3-dock-default", FULL, ["Editor", "Timeline", "Export"]),
    shot("library", FULL, ["Library", "Clips"]),
    shot("library-empty", FINISHED_SPARSE, ["No clips yet", "Add clip"]),
  ];
  assert.deepEqual([...emptyPictures({ screens, shots }).keys()], ["editor-2-strip-default"]);
  const lines = emptyFrames({ screens, shots, canvas: "video", command: (name) => `node skill/tool/${name}` });
  assert.deepEqual(lines, [
    "editor-2-strip-default: its picture came out nearly empty (almost one flat color) while editor-1-card-default, another frame of the same page, is not, so it says nothing about the design yet: retake it (node skill/tool/capture.mjs --canvas video --only editor-2-strip-default) once the page shows what it loads, or declare the frame sparse: true if the screen really is this empty",
  ]);
  const settled = loadingFrames(optionPanels({ screens, shots, maps }), { canvas: "video" });
  assert.deepEqual(settled.lines, [], "the loading line is not repeated for it");
  assert.deepEqual(
    settled.panels[0].frames.map((one) => one.id),
    ["editor-1-card-default", "editor-3-dock-default"],
    "and it is left out of the design comparisons",
  );
});

test("check: no new flags on finished screens, declared states, loading-marked frames or old pictures", () => {
  /* A finished sparse screen beside a full one passes. */
  const sparseOnly = [shot("library", FULL, ["Library"]), shot("library-empty", FINISHED_SPARSE, ["No clips yet", "Add clip"])];
  assert.deepEqual(emptyFrames({ screens, shots: sparseOnly, canvas: "video" }), []);
  /* A flat picture of a screen declared sparse or loading is that on purpose. */
  const flatEmpty = [shot("library", FULL, ["Library"]), shot("library-empty", SPINNER, ["No clips yet"])];
  assert.equal(emptyFrames({ screens, shots: flatEmpty, canvas: "video" }).length, 1, "undeclared, it is named");
  for (const declared of [{ sparse: true }, { loading: true }]) {
    const marked = screens.map((one) => (one.id === "library-empty" ? { ...one, ...declared } : one));
    assert.deepEqual(emptyFrames({ screens: marked, shots: flatEmpty, canvas: "video" }), [], JSON.stringify(declared));
  }
  /* A frame already marked loading is named by the loading line alone. */
  const marked = [shot("library", FULL, ["Library"]), shot("library-empty", SPINNER, ["Loading video…"], { loading: "Loading video…" })];
  assert.deepEqual(emptyFrames({ screens, shots: marked, canvas: "video" }), []);
  /* A state the map says draws nothing is blank on purpose. */
  const options = [shot("editor-1-card-default", FULL, ["Editor"]), shot("editor-2-strip-default", SPINNER, [])];
  assert.equal(emptyFrames({ screens, shots: options, canvas: "video" }).length, 1);
  const nothingMap = new Map([["video", { questions: [{ id: "editor", states: [{ id: "default", label: "Default", nothing: true }] }] }]]);
  assert.deepEqual(emptyFrames({ screens, shots: options, maps: nothingMap, canvas: "video" }), []);
  /* Pictures recorded before the measure existed carry no `flat`: nothing is judged. */
  const old = [shot("library", undefined, ["Library"]), shot("library-empty", undefined, ["Loading"])].map(({ flat, ...one }) => one);
  assert.deepEqual(emptyFrames({ screens, shots: old, canvas: "video" }), []);
});

test("a frame whose hold rule was hit is a loading state on purpose, exactly like loading: true", () => {
  assert.equal(loadingState({ loading: true }), true);
  assert.equal(loadingState({}, { holding: () => true }), true);
  assert.equal(loadingState({}, { holding: () => false }), false);
  assert.equal(loadingState({}), false);
  assert.equal(heldInShot({ network: [{ rule: "hold TaskList", scope: "screen", hits: 1 }] }), true);
  assert.equal(heldInShot({ network: [{ rule: "hold TaskList", scope: "canvas", hits: 0 }] }), false, "a hold never asked for holds nothing");
  assert.equal(heldInShot({ network: [{ rule: "answer TaskList", hits: 2 }] }), false);
  assert.equal(heldInShot({}), false);
  /* The check neither flags its loading reading nor judges its flatness. */
  const held = { network: [{ rule: "hold TaskList", scope: "screen", hits: 1 }] };
  const flat = [shot("library", FULL, ["Library"]), shot("library-empty", SPINNER, ["Loading tasks…"], { ...held, loading: "Loading tasks…" })];
  assert.deepEqual(emptyFrames({ screens, shots: flat, canvas: "video" }), []);
  const panelShots = [shot("editor-1-card-default", FULL, ["Editor"]), shot("editor-2-strip-default", SPINNER, ["Loading video…"], { ...held, loading: "Loading video…" })];
  assert.deepEqual(loadingFrames(optionPanels({ screens, shots: panelShots, maps }), { canvas: "video" }).lines, []);
});

test("otherStates: the frames whose pictures must differ, as the check's same-picture rules hold them", () => {
  const page = (id, route, state) => ({ id, route, ...(state ? { state } : {}) });
  const option = (name, state) => page(`${name}-${state}`, `/design-canvas/explore/video/editor/${name}?state=${state}`);
  /* One option in two states, slotted or on its own page: must differ. */
  assert.equal(otherStates(option("1-card", "default"), option("1-card", "error")), true);
  assert.equal(otherStates(page("a", "/editor?explore=video/editor/1-card&state=default"), page("b", "/editor?explore=video/editor/1-card&state=error")), true);
  /* Two pages, or two pinned states of one page: must differ. */
  assert.equal(otherStates(page("a", "/editor"), page("b", "/library")), true);
  assert.equal(otherStates(page("a", "/editor", "empty"), page("b", "/editor", "full")), true);
  /* The check's own same-look rules, never refused here. */
  assert.equal(otherStates(option("1-card", "default"), option("2-strip", "default")), false, "two options alike in one state");
  assert.equal(otherStates(page("a", "/editor?explore=video/editor/1-card&state=default"), page("b", "/editor")), false, "an option and today's screen");
  assert.equal(otherStates(page("a", "/editor", "empty"), page("b", "/editor")), false, "a pin and its unpinned page");
  assert.equal(otherStates(page("a", "/plain"), page("b", "/plain?drop=1")), false, "one path under a query it ignores");
});
