/**
 * design-canvas — one pinned state's stamp (`pin-stamp.mjs`): a frame depends on its own pin and the shared code it calls, never
 * on another canvas's pins or the stores only they import. Needs a project with `typescript` (CANVAS_TEST_PROJECT).
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

import { filesReachedFrom } from "../closure.mjs";
import { pinImports, pinKey, pinnedState, pinSlice, sourceStamp } from "../pin-stamp.mjs";

const PROJECT = process.env.CANVAS_TEST_PROJECT;
let ts = null;
try {
  ts = PROJECT ? createRequire(path.join(PROJECT, "package.json"))("typescript") : null;
} catch {
  /* No typescript: the slice tests are skipped. */
}
const withTs = ts ? test : test.skip;

const PINS = `"use client";
import { useShare } from "@/store/share";
import { useBatch, type BatchSeed } from "@/store/batch";
import { reset } from "@/store/reset";

function isolate(): void {
  useShare.setState({ open: false });
}
function seedBatch(seed: BatchSeed): void {
  useBatch.setState(seed);
}
const SHARE: Record<string, () => void> = {
  "share-rest": () => {
    isolate();
  },
  "share-open": () => {
    isolate();
    useShare.setState({ open: true });
  },
};
const STATES: Record<string, () => void> = {
  ...SHARE,
  "batch-select": () => {
    seedBatch({ rows: 3 });
  },
  empty: () => {},
};
let applied: string | null = null;
export function applyCanvasState(id: string): void {
  reset();
  STATES[id]?.();
  applied = id;
}
if (typeof window !== "undefined") applyCanvasState(new URLSearchParams(location.search).get("canvas") ?? "");
`;

withTs("a pin's slice holds its own function and the shared code it reaches, never another pin or what only that pin imports", () => {
  const rest = pinSlice(ts, PINS, "share-rest");
  assert.match(rest.text, /"share-rest"/);
  assert.match(rest.text, /function isolate/);
  assert.match(rest.text, /function applyCanvasState/, "the code that applies every pin counts");
  assert.deepEqual(rest.specifiers, ["@/store/reset", "@/store/share"], "the batch store is imported only by another pin");
  const others = PINS.replace("useShare.setState({ open: true });", "useShare.setState({ open: true, step: 2 });").replace("rows: 3", "rows: 4");
  assert.equal(pinSlice(ts, others, "share-rest").text, rest.text, "editing other pins leaves this one's slice as it was");
  assert.notEqual(pinSlice(ts, PINS.replace("open: false", "open: null"), "share-rest").text, rest.text, "editing the shared code it calls changes it");
  assert.deepEqual(pinSlice(ts, PINS, "batch-select").specifiers, ["@/store/batch", "@/store/reset"]);
  assert.ok(pinSlice(ts, PINS, "empty"), "a pin under an unquoted key is found");
  assert.equal(pinSlice(ts, PINS, "nowhere"), null, "a state the file does not hold falls back to the whole file");
  assert.equal(pinSlice(null, PINS, "share-rest"), null, "no typescript falls back to the whole file");
});

withTs("in a project, the stamp key reads the pin's slice, and the walk counts the pins file only through it", () => {
  const root = mkdtempSync(path.join(tmpdir(), "pin-stamp-"));
  const write = (rel, text) => {
    mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    writeFileSync(path.join(root, rel), text);
  };
  write("package.json", JSON.stringify({ name: "p", private: true }));
  mkdirSync(path.join(root, "node_modules"), { recursive: true });
  symlinkSync(path.join(PROJECT, "node_modules", "typescript"), path.join(root, "node_modules", "typescript"));
  write("tsconfig.json", JSON.stringify({ compilerOptions: { baseUrl: ".", paths: { "@/*": ["./*"] } } }));
  write("design-canvas/project/states.ts", PINS);
  const adapter = "design-canvas/project/canvas-state-pin.tsx";
  write(adapter, 'import { applyCanvasState } from "./states";\nexport const Pin = () => null;\n');
  for (const store of ["share", "batch", "reset"]) write(`store/${store}.ts`, `export const x = "${store}";\n`);
  assert.equal(pinnedState("/products?canvas=share-rest&x=1"), "share-rest");
  assert.equal(pinnedState("/products"), null);
  const before = sourceStamp(root, pinKey("share-rest"));
  write("design-canvas/project/states.ts", PINS.replace("rows: 3", "rows: 4"));
  assert.equal(sourceStamp(root, pinKey("share-rest")), before, "another canvas's pin changed, this frame's stamp did not");
  assert.notEqual(sourceStamp(root, pinKey("batch-select")), sourceStamp(root, pinKey("share-rest")));
  assert.deepEqual(pinImports(root, "share-rest"), ["@/store/reset", "@/store/share"]);
  assert.deepEqual(filesReachedFrom([adapter], root, { stopAt: ["design-canvas/project/states.ts"] }), [adapter], "the pins file is not walked from the adapter");
  assert.ok(filesReachedFrom([adapter], root).includes("store/batch.ts"), "without the stop, everything is");
});
