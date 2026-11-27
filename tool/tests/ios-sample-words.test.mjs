/**
 * A part's sample shows the words and pictures its callers hand it: each value taken from a real call site (down into the
 * types and cases it is made of), a caller's plain name followed to the literal its file gives it, and a sample made only of
 * made-up words listed, not drawn. A kept block the draft wrote with made-up words is written again; an edited one is kept.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { buildIndex } from "../components.mjs";
import { callerValueReader, swiftCatalog, swiftEnums, swiftTypes } from "../ios/catalog.mjs";
import { draftBlock, keepSamples, literalTable, readSamples } from "../ios/samples.mjs";
import { swiftIndex } from "../lang/swift.mjs";

const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
function project(files) {
  const root = mkdtempSync(path.join(tmpdir(), "ios-sample-words-"));
  made.push(root);
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    writeFileSync(path.join(root, rel), text);
  }
  mkdirSync(path.join(root, "design-canvas", "project"), { recursive: true });
  return root;
}

const CARD = `import SwiftUI
struct ResultCard: View {
  enum Kind {
    case lab(title: String, icon: String)
    case plain
  }
  struct Content {
    let title: String
    let detail: String
  }
  let kind: Kind
  let content: Content
  var body: some View { Text(content.title) }
}
`;
const PLAIN = `import SwiftUI
struct NoteRow: View {
  let title: String
  let subtitle: String
  var body: some View { Text(title) }
}
`;
const CALLERS = `import SwiftUI
struct LabsList: View {
  let heading = "Cholesterol panel"
  var body: some View {
    VStack {
      ResultCard(kind: .lab(title: "Blood Test Results", icon: "drop.fill"), content: ResultCard.Content(title: "Blood Test Results", detail: record.detail))
      ResultCard(kind: .plain, content: ResultCard.Content(title: heading, detail: "Taken on Nov 2"))
    }
  }
}
`;

function setUp(files = { "App/Components/ResultCard.swift": CARD, "App/Components/NoteRow.swift": PLAIN, "App/Labs/LabsList.swift": CALLERS }) {
  const root = project(files);
  const index = buildIndex({ root, source: swiftIndex(root) });
  const catalog = swiftCatalog(root, index, { compiled: null });
  const ctx = { enums: swiftEnums(root), types: swiftTypes(root), literals: literalTable(index), callerValue: callerValueReader(root) };
  return { root, catalog, ctx, part: (name) => catalog.parts.find((one) => one.name === name) };
}

test("a part whose caller passes real words is drawn with them, down into the case and the model it is handed", () => {
  const { ctx, part } = setUp();
  const block = draftBlock(part("ResultCard"), ctx);
  assert.deepEqual(block.variants.map((one) => one.variant), ["lab", "plain"]);
  assert.match(block.text, /ResultCard\(kind: \.lab\(title: "Blood Test Results", icon: "drop\.fill"\), content: ResultCard\.Content\(title: "Blood Test Results", detail: "Taken on Nov 2"\)\)/);
  /* A caller's own variable is never copied: a property its file gives a literal is followed, any other value is taken from
     another caller. */
  assert.match(block.text, /ResultCard\(kind: \.plain, content: ResultCard\.Content\(title: "Cholesterol panel", detail: "Taken on Nov 2"\)\)/);
  assert.doesNotMatch(block.text, /A short title|"Detail"|"Icon"/);
});

test("a part no caller hands real words, whose every word would be made up, is listed with why, not drawn", () => {
  const { ctx, part } = setUp();
  const block = draftBlock(part("NoteRow"), ctx);
  assert.equal(block.variants.length, 0);
  assert.match(block.text, /\/\/ left: note-row every word and picture its sample would show is made up/);
});

const OLD = (title) => `  // part: result-card ResultCard App/Components/ResultCard.swift
  // sample: result-card/lab "Lab"
  static func resultCardLab(_ s: DesignCanvasSampleState) -> AnyView {
    AnyView(ResultCard(kind: .lab(title: "A short title", icon: "Icon"), content: ResultCard.Content(title: ${JSON.stringify(title)}, detail: "Detail")))
  }
  // sample: result-card/plain "Plain"
  static func resultCardPlain(_ s: DesignCanvasSampleState) -> AnyView {
    AnyView(ResultCard(kind: .plain, content: ResultCard.Content(title: "A short title", detail: "Detail")))
  }
`;

function keptWith(block) {
  const { root, catalog, ctx } = setUp();
  const canvasDir = path.join(root, "design-canvas");
  const first = keepSamples({ canvasDir, catalog: { parts: [] }, ctx });
  const file = path.join(canvasDir, "project", "samples.swift");
  writeFileSync(file, first.text.replace(/\n\}\n#endif\n?$/, `\n${block}}\n#endif\n`));
  return keepSamples({ canvasDir, catalog: { parts: catalog.parts.filter((one) => one.name === "ResultCard") }, ctx, file });
}

test("a kept block the draft wrote with made-up words is written again with the callers' words", () => {
  const kept = keptWith(OLD("A short title"));
  assert.deepEqual(kept.added, []);
  assert.deepEqual(kept.redrafted, ["result-card"]);
  const block = readSamples(kept.text).get("result-card");
  assert.match(block.text, /title: "Blood Test Results"/);
  assert.doesNotMatch(block.text, /A short title/);
  assert.equal(kept.changed, true);
});

test("a kept block someone gave words of their own is kept as it is", () => {
  const kept = keptWith(OLD("Hemoglobin A1C"));
  assert.deepEqual(kept.redrafted, []);
  const block = readSamples(kept.text).get("result-card");
  assert.match(block.text, /Hemoglobin A1C/);
  assert.doesNotMatch(block.text, /Blood Test Results/);
});
