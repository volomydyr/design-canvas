import assert from "node:assert/strict";
import { test } from "node:test";

import { draftBlock, placeholderOnly } from "../ios/samples.mjs";

/* A container whose sample would show only stand-in content boxes is listed, not drawn; one handed words or a view of its own is drawn. */
test("a call handed only stand-in content is placeholder-only", () => {
  assert.equal(placeholderOnly(["content: { DesignCanvasSampleContent() }"]), true);
  assert.equal(placeholderOnly(["showsBackground: false", "spacing: 16", "{ DesignCanvasSampleContent() }"]), true);
  assert.equal(placeholderOnly(['title: "A short title"', "{ DesignCanvasSampleContent() }"]), false);
  assert.equal(placeholderOnly(['icon: Image(systemName: "photo")', "{ DesignCanvasSampleContent() }"]), false);
  assert.equal(placeholderOnly(['title: "Continue"']), false);
});

test("a container part with only a content closure gets no sample", () => {
  const part = { id: "button-container", name: "ButtonContainer", file: "Views/ButtonContainer.swift", kind: "view", alone: true, params: [[{ label: "content", name: "content", type: "@ViewBuilder () -> Content" }]] };
  const block = draftBlock(part, { enums: {}, literals: new Map(), types: new Map() });
  assert.equal(block.variants.length, 0);
  assert.match(block.why, /stand-in boxes/);
});

test("a part handed words keeps its sample", () => {
  /* Its words come from a caller: a part whose only words are made up is listed, not drawn (ios-sample-words.test.mjs). */
  const sites = [{ file: "Views/Home.swift", line: 4, in: "Home", preview: null, args: [{ label: "title", text: '"Upcoming visits"', value: { kind: "string", value: "Upcoming visits" } }], trailing: [] }];
  const part = { id: "info-card", name: "InfoCard", file: "Views/InfoCard.swift", kind: "view", alone: true, sites, params: [[{ label: "title", name: "title", type: "String" }, { label: "content", name: "content", type: "@ViewBuilder () -> Content" }]] };
  const block = draftBlock(part, { enums: {}, literals: new Map(), types: new Map() });
  assert.equal(block.variants.length, 1);
});

test("a kept block drawn on stand-in content is written again, one with real content is kept", async () => {
  const { keepSamples } = await import("../ios/samples.mjs");
  const { mkdtempSync, writeFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const path = await import("node:path");
  const dir = mkdtempSync(path.join(tmpdir(), "dc-samples-"));
  const container = { id: "button-container", name: "ButtonContainer", file: "Views/ButtonContainer.swift", kind: "view", alone: true, params: [[{ label: "content", name: "content", type: "@ViewBuilder () -> Content" }]] };
  const block = (body) => `  // part: button-container ButtonContainer Views/ButtonContainer.swift\n  // sample: button-container/default "Default"\n  static func buttonContainerDefault(_ s: DesignCanvasSampleState) -> AnyView {\n    AnyView(${body})\n  }\n`;
  const ctx = { enums: {}, literals: new Map(), types: new Map() };
  const run = (body) => {
    const first = keepSamples({ canvasDir: dir, catalog: { parts: [] }, ctx });
    const file = path.join(dir, "samples-test.swift");
    writeFileSync(file, first.text.replace(/\n*$/, "\n") + block(body));
    return keepSamples({ canvasDir: dir, catalog: { parts: [container] }, ctx, file });
  };
  const standIn = run("ButtonContainer(content: { DesignCanvasSampleContent() })");
  assert.equal(standIn.samples.has("button-container"), false);
  assert.match(standIn.left.find((one) => one.id === "button-container")?.why ?? "", /stand-in boxes/);
  const real = run('ButtonContainer(content: { Text("Continue") })');
  assert.equal(real.samples.has("button-container"), true);
});
