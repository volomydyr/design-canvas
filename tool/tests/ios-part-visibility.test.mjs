/**
 * Which instances of an iPhone app's Design System parts count as drawn on a screen (drivers/xcuitest.mjs `shownBox` and
 * `placedDrew`): the app's runtime (stubs/ios/DesignCanvas.swift `DesignCanvasPartBoxes`) writes every SwiftUI instance with
 * whether it has appeared and whether it is visible, and the driver leaves out the ones that are not, so a tab kept mounted at
 * opacity 0 or a view that has gone never lands in Where It's Used. A report from an older runtime (plain boxes) reads as before.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { placedDrew, shownBox } from "../drivers/xcuitest.mjs";

const SWIFT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "stubs", "ios", "DesignCanvas.swift");

test("an instance reads as drawn only when it has appeared and is visible", () => {
  assert.deepEqual(shownBox([16, 100, 368, 120]), { x: 16, y: 100, w: 368, h: 120 }, "a plain box: drawn, as older runtimes wrote it");
  assert.deepEqual(shownBox({ box: [16, 100, 368, 120], appeared: true, visible: true }), { x: 16, y: 100, w: 368, h: 120 });
  assert.equal(shownBox({ box: [0, 62, 402, 778], appeared: true, visible: false, why: "transparent" }), null, "opacity 0");
  assert.equal(shownBox({ box: [0, 62, 402, 778], appeared: false, visible: true }), null, "after onDisappear");
  assert.equal(shownBox({ box: [0, 62, 402, 778], appeared: false, visible: false, why: "off-window" }), null);
  assert.deepEqual(shownBox({ box: [1, 2, 3, 4] }), { x: 1, y: 2, w: 3, h: 4 }, "an instance without its state is kept");
  assert.deepEqual(shownBox({ box: [1, 2, 3, 4], appeared: true, visible: true, why: "no-probe" }), { x: 1, y: 2, w: 3, h: 4 });
  assert.equal(shownBox({ box: [1, 2, 3] }), null);
  assert.equal(shownBox({ box: [1, 2, "x", 4], appeared: true, visible: true }), null);
  assert.equal(shownBox(null), null);
  assert.equal(shownBox("box"), null);
});

test("hidden tabs and gone views are left out of a screen's record, a whole box and a partial one alike", () => {
  /* A Records screen: the Records tab drawn, two other tabs mounted in a ZStack at opacity 0, onboarding views that went away
     with a transition but sent their last frame, onboarding still drawn in the app's window under the canvas's opaque window,
     and a section taller than the screen. */
  const report = {
    w: 402,
    h: 874,
    parts: {
      RecordCard: [
        { box: [16, 200, 370, 120], appeared: true, visible: true },
        { box: [16, 340, 370, 120], appeared: true, visible: true },
      ],
      WorkInProgressView: [
        { box: [0, 62, 402, 778], appeared: true, visible: false, why: "transparent" },
        { box: [0, 62, 402, 778], appeared: true, visible: false, why: "transparent" },
      ],
      OnboardingLayoutContainer: [{ box: [0, 62, 402, 778], appeared: false, visible: false, why: "off-window" }],
      OnboardingCard: [{ box: [20, 238.67, 362, 497.33], appeared: false, visible: true }],
      PeopleStoriesCarousel: [{ box: [0, 62, 402, 778], appeared: true, visible: false, why: "covered" }],
      HiddenSection: [{ box: [0, 500, 402, 900], appeared: true, visible: false, why: "hidden" }],
      ShownSection: [{ box: [0, 500, 402, 900], appeared: true, visible: true }],
      LegacyBadge: [[30, 210, 40, 20]],
    },
  };
  const read = placedDrew(report, { scale: 3, names: { parts: { RecordCard: ["record-card"], WorkInProgressView: ["work-in-progress-view"], OnboardingCard: ["onboarding-card"] } } });
  assert.deepEqual(Object.keys(read.drew).sort(), ["LegacyBadge", "RecordCard", "ShownSection"]);
  assert.deepEqual(read.drew.RecordCard.boxes, [
    { x: 48, y: 600, w: 1110, h: 360 },
    { x: 48, y: 1020, w: 1110, h: 360 },
  ]);
  assert.deepEqual(read.drew.ShownSection, { boxes: [], partial: [{ x: 0, y: 1500, w: 1206, h: 1122 }] });
  assert.deepEqual(read.drew.LegacyBadge.boxes, [{ x: 90, y: 630, w: 120, h: 60 }]);
  assert.deepEqual(Object.keys(read.parts), ["record-card"], "a hidden instance gives its Design System set no box either");
});

test("a mix of drawn and hidden instances of one part keeps only the drawn ones", () => {
  const report = {
    w: 400,
    h: 800,
    parts: {
      CardView: [
        { box: [16, 100, 368, 120], appeared: true, visible: false },
        { box: [16, 300, 368, 120], appeared: true, visible: true },
        { box: [16, 500, 368, 120], appeared: false, visible: true },
      ],
    },
  };
  assert.deepEqual(placedDrew(report).drew.CardView.boxes, [{ x: 16, y: 300, w: 368, h: 120 }]);
  const none = placedDrew({ w: 400, h: 800, parts: { CardView: [{ box: [16, 100, 368, 120], appeared: true, visible: false }] } });
  assert.deepEqual(none.drew, {}, "every instance hidden: the part is not on this screen at all");
});

test("an older report of plain boxes reads exactly as before", () => {
  const report = { w: 400, h: 800, parts: { CardView: [[16, 100, 368, 120], [16, 700, 368, 150]], Section: [[0, 500, 400, 900]], Gone: [[0, 0, 0, 0]] } };
  const read = placedDrew(report, { scale: 2 });
  assert.deepEqual(read.drew.CardView.boxes, [{ x: 32, y: 200, w: 736, h: 240 }], "the box past the screen's edge is dropped");
  assert.deepEqual(read.drew.Section, { boxes: [], partial: [{ x: 0, y: 1000, w: 800, h: 600 }] });
  assert.equal(read.drew.Gone, undefined);
});

test("the runtime writes each SwiftUI instance with its appearance and visibility, from both signals", () => {
  const swift = readFileSync(SWIFT, "utf8");
  const part = swift.slice(swift.indexOf("struct DesignCanvasPart<Content: View>: View {"), swift.indexOf("#else", swift.indexOf("struct DesignCanvasPart<Content: View>: View {")));
  assert.match(part, /\.onAppear \{ DesignCanvasPartBoxes\.appear\(id, name: name\) \}/);
  assert.match(part, /\.onDisappear \{ DesignCanvasPartBoxes\.disappear\(id\) \}/);
  assert.match(part, /DesignCanvasPartProbe\(id: id\)\s*\n\s*\.frame\(width: 0, height: 0\)/, "the probe takes no room");
  assert.match(part, /struct DesignCanvasPartProbe: UIViewRepresentable/);
  assert.match(part, /guard let window = probe\.window else \{ return \(false, "off-window"\) \}/);
  assert.match(part, /opacity \*= one\.opacity/);
  assert.match(part, /other\.windowLevel > window\.windowLevel/, "an opaque window above the part's own covers it");
  assert.match(part, /return \(false, "covered"\)/);
  assert.match(part, /"box": numbers\(box\), "appeared": one\.appeared, "visible": shown\.visible/);
  assert.doesNotMatch(part, /DesignCanvasPartBoxes\.remove\(/, "a frame after onDisappear no longer re-adds a shown entry");
});
