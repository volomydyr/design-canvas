/**
 * Where an iPhone app's Design System parts sit on its screens: the two local lines around each candidate part's body
 * (ios/part-lines.mjs), the app's report of their boxes read as drawn-parts.mjs's record (drivers/xcuitest.mjs `placedDrew`), the
 * Swift chooser reading those records (ios/specimens.mjs `swiftScreenParts`), a variant the app cannot draw alone cut from its
 * screen instead (system-generate.mjs `generateSystem`), and the frames a Design System run photographs again (snap.mjs
 * `unplacedFrames`).
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { buildIndex } from "../components.mjs";
import { placedDrew } from "../drivers/xcuitest.mjs";
import { MARKED_FILE, markedHash, markedParts, markParts, partLines, withoutPartLines } from "../ios/part-lines.mjs";
import { swiftScreenParts } from "../ios/specimens.mjs";
import { swiftIndex } from "../lang/swift.mjs";
import { unplacedFrames } from "../snap.mjs";
import { generateSystem, setsFor } from "../system-generate.mjs";

const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
function project(files) {
  const root = mkdtempSync(path.join(tmpdir(), "ios-parts-"));
  made.push(root);
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    writeFileSync(path.join(root, rel), text);
  }
  mkdirSync(path.join(root, "design-canvas", "generated"), { recursive: true });
  return root;
}

const CARD = `import SwiftUI

struct CardView: View {
    let title: String

    var body: some View {
        VStack {
            Text(title)
        }
        .padding()
    }
}
`;
const BADGE = `import SwiftUI

struct BadgeView: View {
    let text: String
    var body: some View { Text(text) }
}

struct QuietStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .opacity(1)
    }
}

struct Lifted: ViewModifier {
    func body(content: Content) -> some View {
        content.shadow(radius: 2)
    }
}
`;

/* ------------------------------------------------------------------ the lines */

test("a view's body, a style's makeBody and a modifier's body(content:) are wrapped by two local lines, and only those lines go again", () => {
  const card = partLines(CARD, "CardView");
  assert.equal(
    card.text,
    CARD.replace("    var body: some View {\n", '    var body: some View {\n        DesignCanvasPart("CardView") { // design-canvas:local\n').replace(
      "        .padding()\n    }\n",
      "        .padding()\n        } // design-canvas:local\n    }\n",
    ),
  );
  assert.deepEqual(markedParts(card.text), ["CardView"]);
  assert.equal(partLines(card.text, "CardView").text, card.text, "lines already there are kept as they are");
  assert.equal(withoutPartLines(card.text, new Set()), CARD, "taking them out gives the team's file back exactly");
  assert.equal(withoutPartLines(card.text, new Set(["CardView"])), card.text);

  const style = partLines(BADGE, "QuietStyle");
  assert.match(style.text, /func makeBody\(configuration: Configuration\) -> some View \{\n {8}DesignCanvasPart\("QuietStyle"\) \{ \/\/ design-canvas:local\n {8}configuration\.label/);
  const both = partLines(style.text, "Lifted");
  assert.deepEqual(markedParts(both.text).sort(), ["Lifted", "QuietStyle"]);
  assert.equal(withoutPartLines(both.text, new Set(["Lifted"])), partLines(BADGE, "Lifted").text, "one part's lines go, the other's stay");

  const oneLine = partLines(BADGE, "BadgeView");
  assert.equal(oneLine.text, null);
  assert.match(oneLine.why, /written on one line/);
  assert.match(partLines(CARD, "Missing").why, /no body of Missing was found/);
});

test("markParts writes exactly the named parts, records them with a hash, and takes out the lines of a part no longer named", () => {
  const root = project({ "App/CardView.swift": CARD, "App/Badges.swift": BADGE });
  const canvasDir = path.join(root, "design-canvas");
  const first = markParts({
    root,
    parts: [
      { file: "App/CardView.swift", part: "CardView", kind: "view" },
      { file: "App/Badges.swift", part: "QuietStyle", kind: "style" },
      { file: "App/Badges.swift", part: "BadgeView", kind: "view" },
      { file: "App/Pill.swift", part: "PillButton", kind: "uikit" },
    ],
    overlay: false,
  });
  assert.deepEqual(first.written.sort(), ["App/Badges.swift", "App/CardView.swift"]);
  assert.deepEqual(first.refused.map((one) => one.part), ["BadgeView"]);
  assert.deepEqual(JSON.parse(readFileSync(path.join(canvasDir, MARKED_FILE), "utf8")).parts, [
    { file: "App/Badges.swift", part: "QuietStyle" },
    { file: "App/CardView.swift", part: "CardView" },
  ]);
  const hash = markedHash(canvasDir);
  assert.match(hash, /^[0-9a-f]{12}$/);

  const again = markParts({ root, parts: [{ file: "App/CardView.swift", part: "CardView", kind: "view" }], overlay: false });
  assert.deepEqual(again.removed, ["App/Badges.swift"]);
  assert.equal(readFileSync(path.join(root, "App/Badges.swift"), "utf8"), BADGE, "the file of a part no longer named is the team's again");
  assert.notEqual(markedHash(canvasDir), hash);
});

/* ------------------------------------------------------------------ the app's report */

test("the app's report becomes drawn-parts.mjs's record in picture pixels: only boxes wholly on screen and under no press", () => {
  const report = {
    w: 400,
    h: 800,
    parts: {
      CardView: [
        [16, 100, 368, 120],
        [16, 700, 368, 150],
        [16, 600, 368, 120],
        [16, 240, 368, 120],
      ],
      BadgeView: [[30, 110, 40, 20]],
      Gone: [[0, 0, 0, 0]],
    },
  };
  const tree = { nodes: [{ box: { x: 0, y: 690, w: 400, h: 110 }, actions: ["tap"] }, { box: { x: 16, y: 240, w: 368, h: 120 }, actions: ["tap"] }] };
  const read = placedDrew(report, { tree, scale: 3, names: { parts: { CardView: ["card-view"] } } });
  assert.deepEqual(read.drew.CardView.boxes, [
    { x: 48, y: 300, w: 1104, h: 360 },
    { x: 48, y: 720, w: 1104, h: 360 },
  ], "one past the screen's edge and one under the tab bar are dropped; a press that holds the whole card does not cover it");
  assert.deepEqual(read.drew.BadgeView.boxes, [{ x: 90, y: 330, w: 120, h: 60 }]);
  assert.equal(read.drew.Gone, undefined);
  const tall = placedDrew({ w: 400, h: 800, parts: { Section: [[0, 500, 400, 900]] } }, { scale: 3 });
  assert.deepEqual(tall.drew.Section, { boxes: [], partial: [{ x: 0, y: 1500, w: 1200, h: 900 }] }, "a part taller than the screen: its visible part, for Where It's Used, and no box to cut");
  assert.deepEqual(read.parts["card-view"], read.drew.CardView.boxes);
  assert.equal(placedDrew(null), null);
  assert.deepEqual(Object.keys(placedDrew(report)), ["drew"], "no Design System yet: the record alone");
});

/* ------------------------------------------------------------------ the chooser and the plan */

const SHOP = {
  "Shop/Parts/CardView.swift": CARD,
  "Shop/Parts/BadgeView.swift": `import SwiftUI

struct BadgeView: View {
    let text: String
    var body: some View {
        Text(text)
    }
}
`,
  "Shop/Screens/OrdersScreen.swift": `import SwiftUI
struct OrdersScreen: View {
    let name: String
    var body: some View {
        VStack {
            CardView(title: "Orders")
            BadgeView(text: name)
        }
    }
}
`,
  "Shop/Screens/SettingsScreen.swift": `import SwiftUI
struct SettingsScreen: View {
    let name: String
    var body: some View {
        VStack {
            CardView(title: "Settings")
            BadgeView(text: name)
        }
    }
}
`,
};
const iosAdapter = { platform: "ios", file: "ios.mjs", stack: null, sourceIndex: swiftIndex };

function shopWithShots({ drew }) {
  const root = project(SHOP);
  const canvasDir = path.join(root, "design-canvas");
  markParts({
    root,
    parts: [
      { file: "Shop/Parts/CardView.swift", part: "CardView", kind: "view" },
      { file: "Shop/Parts/BadgeView.swift", part: "BadgeView", kind: "view" },
    ],
    overlay: false,
  });
  const marked = markedHash(canvasDir);
  const shot = (id, screen) => ({ screenId: id, file: `${id}.png`, w: 400, h: 800, stamp: { sources: { [screen]: "a" } }, ...(drew ? { drew: drew[id], marked } : {}) });
  mkdirSync(path.join(canvasDir, "shots", "main"), { recursive: true });
  writeFileSync(
    path.join(canvasDir, "shots", "main", "manifest.json"),
    JSON.stringify({ shots: [shot("orders", "Shop/Screens/OrdersScreen.swift"), shot("settings", "Shop/Screens/SettingsScreen.swift")] }),
  );
  return { root, canvasDir, index: buildIndex({ root, registry: null, adapter: iosAdapter }) };
}

test("once the screens record where the wrapped parts sit, a part is on the screens that drew it, cut from there; one no screen drew is left out with why", () => {
  const card = { x: 48, y: 300, w: 1104, h: 360 };
  const { canvasDir, index } = shopWithShots({ drew: { orders: { CardView: { boxes: [card] } }, settings: { CardView: { boxes: [{ ...card, y: 330 }] } } } });

  const before = swiftScreenParts(index, canvasDir, ["main"], { placed: false });
  assert.deepEqual(before.map((one) => one.part).sort(), ["BadgeView", "CardView"], "the candidates come from the code alone");

  const parts = swiftScreenParts(index, canvasDir, ["main"]);
  assert.equal(parts.placed, true);
  assert.equal(parts.placedScreens, 2);
  assert.deepEqual(parts.map((one) => [one.part, one.screens]), [["CardView", 2]]);
  assert.deepEqual(parts.unseen.map((one) => one.part), ["BadgeView"]);
  assert.match(parts.unseen[0].why, /no captured screen draws it/);

  const sets = setsFor(index, { fileFrom: () => null, readFile: (file) => SHOP[file] ?? null, drawn: parts, specimen: "native", platform: "ios" });
  const set = sets.find((one) => one.part === "CardView");
  assert.ok(set.variants.every((one) => one.from && one.from.canvas === "main" && one.from.box.w === 1104), JSON.stringify(set.variants));
});

test("frames photographed before today's parts were wrapped are named for a second picture, nothing else", () => {
  const { canvasDir } = shopWithShots({ drew: null });
  const hash = markedHash(canvasDir);
  assert.deepEqual(unplacedFrames(canvasDir, ["main", "nothing"], hash), [{ slug: "main", frames: ["orders", "settings"] }]);
  const manifest = JSON.parse(readFileSync(path.join(canvasDir, "shots", "main", "manifest.json"), "utf8"));
  manifest.shots[0].marked = hash;
  writeFileSync(path.join(canvasDir, "shots", "main", "manifest.json"), JSON.stringify(manifest));
  assert.deepEqual(unplacedFrames(canvasDir, ["main"], hash), [{ slug: "main", frames: ["settings"] }]);
  assert.deepEqual(unplacedFrames(canvasDir, ["main"], null), []);
  assert.deepEqual(unplacedFrames(canvasDir, ["main"], "other", { declared: new Map([["main", new Set(["orders"])]]) }), [{ slug: "main", frames: ["orders"] }], "a frame no longer declared is never asked for");
});

test("a variant the registry cannot draw alone is cut from its screen in the plan, with why, never left waiting for a cell", async () => {
  const root = project({});
  const canvasDir = path.join(root, "design-canvas");
  const sets = [
    {
      id: "badge-chip",
      name: "Badge Chip",
      group: "Badges",
      source: "Shop/Badge.swift",
      part: "BadgeChip",
      columns: ["default", "dark"],
      variants: [
        { id: "default", label: "Default", screens: ["main/orders"], replay: true, size: null, from: null, props: {} },
        { id: "quiet", label: "Quiet", screens: ["main/orders"], replay: true, size: null, from: null, props: {} },
      ],
    },
  ];
  const adapter = {
    platform: "ios",
    file: "ios.mjs",
    capabilities: { capture: "device", system: true, specimen: true },
    specimenSource: async () => ({ file: "generated/ios/CanvasSpecimens.swift", text: "// cells\n", left: [{ set: "badge-chip", variant: "default", why: "no preview and no call site with literal arguments" }, { set: "badge-chip", variant: "quiet", state: "busy", why: "no busy" }] }),
  };
  const out = await generateSystem({ root, canvasDir, settings: {}, adapter, sets });
  const plan = JSON.parse(out.files.find((one) => one.file.endsWith("system-plan.json")).text);
  const [chip] = plan.sets;
  assert.deepEqual(
    chip.variants.map((one) => [one.id, one.replay, one.alone ?? null]),
    [
      ["default", false, "no preview and no call site with literal arguments"],
      ["quiet", true, null],
    ],
  );
});

test("a wrapper that draws exactly what the part it calls draws is that part: one card under the inner name, its callers counted", () => {
  const root = project({
    ...SHOP,
    "Shop/Parts/MenuCard.swift": `import SwiftUI
struct MenuCard: View {
    let title: String
    var body: some View {
        CardView(title: title)
            .contextMenu { Text("Delete") }
    }
}
`,
    "Shop/Screens/OrdersScreen.swift": `import SwiftUI
struct OrdersScreen: View {
    var body: some View {
        MenuCard(title: "Orders")
    }
}
`,
    "Shop/Screens/SettingsScreen.swift": `import SwiftUI
struct SettingsScreen: View {
    var body: some View {
        MenuCard(title: "Settings")
    }
}
`,
  });
  const canvasDir = path.join(root, "design-canvas");
  markParts({
    root,
    parts: [
      { file: "Shop/Parts/CardView.swift", part: "CardView", kind: "view" },
      { file: "Shop/Parts/MenuCard.swift", part: "MenuCard", kind: "view" },
    ],
    overlay: false,
  });
  const marked = markedHash(canvasDir);
  const box = { x: 48, y: 300, w: 1104, h: 360 };
  const shot = (id, screen) => ({ screenId: id, file: `${id}.png`, w: 400, h: 800, stamp: { sources: { [screen]: "a" } }, drew: { CardView: { boxes: [box] }, MenuCard: { boxes: [box] } }, marked });
  mkdirSync(path.join(canvasDir, "shots", "main"), { recursive: true });
  writeFileSync(path.join(canvasDir, "shots", "main", "manifest.json"), JSON.stringify({ shots: [shot("orders", "Shop/Screens/OrdersScreen.swift"), shot("settings", "Shop/Screens/SettingsScreen.swift")] }));
  const index = buildIndex({ root, registry: null, adapter: iosAdapter });
  const parts = swiftScreenParts(index, canvasDir, ["main"]);
  assert.deepEqual(parts.map((one) => [one.part, one.screens]), [["CardView", 2]]);
  assert.deepEqual(parts.unseen.map((one) => [one.part, one.why]), [["MenuCard", "it draws exactly what CardView draws on every screen it is on, so it is shown as CardView"]]);
});
