/**
 * The device capture (capture-device.mjs, which capture-sim.mjs runs too) keeps each frame's earlier picture for the canvas's hold to
 * see before, as the web capture does: a frame retaken after its code changed keeps the picture it replaced; one retaken with
 * nothing changed keeps none, since a phone's screenshots differ from one shot to the next by themselves. On a fake phone and a
 * fake driver; nothing is started.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { captureDevice } from "../capture-device.mjs";
import { createFakeDriver, fakeClock } from "../drivers/fake.mjs";

const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
const hashOf = (bytes) => createHash("sha256").update(bytes).digest("hex").slice(0, 16);

const write = (root, file, text) => {
  mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  writeFileSync(path.join(root, file), text);
};
const flows = (expect) => `export const MAIN = { title: "Shop", viewport: { w: 390, h: 844 }, flows: [{ id: "pages", title: "Pages", screens: [
  { id: "home", label: "Home", route: "/home", expect: ${JSON.stringify(expect)} },
] }] };\n`;
const text = (id, label, y) => ({ id, tag: null, role: "text", label, value: null, hint: null, box: { x: 10, y, w: 200, h: 20 }, actions: [], enabled: true, selected: false, focused: false, surface: null });
const HOME = { route: "/home", surfaces: [], nodes: [text("t1", "Home", 40), text("t2", "Welcome back", 80)] };

const png = (tag) => {
  const head = Buffer.alloc(24);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(head, 0);
  head.writeUInt32BE(13, 8);
  head.write("IHDR", 12, "ascii");
  head.writeUInt32BE(1206, 16);
  head.writeUInt32BE(2622, 20);
  return Buffer.concat([head, Buffer.from(tag)]);
};
/** A phone whose every shot of a run is `tag`: two equal shots settle a frame. */
const phone = (tag) => ({
  platform: "ios",
  label: "the iOS Simulator",
  calls: [],
  ready: async () => ({ ok: true, device: { id: "PHONE-1", name: "iPhone 17 Pro", booted: true } }),
  quietStatusBar: async () => ({ ok: true }),
  restoreStatusBar: async () => ({ ok: true }),
  scale: async () => ({ ok: true, scale: 3 }),
  screenshot: async (file) => {
    writeFileSync(file, png(tag));
    return { ok: true, file, w: 1206, h: 2622 };
  },
  window: async () => ({ ok: true }),
  front: async () => ({ ok: true }),
});
const copyPictures = async (from, to, small) => {
  writeFileSync(to, readFileSync(from));
  writeFileSync(small, readFileSync(from));
};
const run = (root, canvasDir, tag) =>
  captureDevice({
    root,
    canvasDir,
    slug: "main",
    device: phone(tag),
    driver: createFakeDriver({ states: { home: HOME }, routes: { "/home": "home" } }),
    clock: fakeClock(),
    log: () => undefined,
    writePictures: copyPictures,
    platform: "ios",
  });
const index = (canvasDir) => {
  try {
    return JSON.parse(readFileSync(path.join(canvasDir, "shots", "main", "previous", "index.json"), "utf8")).frames;
  } catch {
    return {};
  }
};

/**
 * The reviewer opens the canvas for the first time, as the canvas's comments route records it (`viewedAt`), on the round that
 * passed: what the reviewer's page is served (`recordPassed`), so its pictures are ones they were shown.
 */
async function firstVisit(canvasDir, slug = "main") {
  const { commentPaths, readCommentFile, writeCommentFile } = await import("../../core/comment-file.mjs");
  const { recordPassed } = await import("../passed-state.mjs");
  recordPassed(canvasDir, slug);
  const paths = commentPaths(canvasDir, slug);
  const file = await readCommentFile(paths);
  await writeCommentFile(paths, { ...file, viewedAt: new Date().toISOString(), waiting: {} }, "first visit");
}

test("a phone frame retaken after its code changed keeps the picture it replaced; one retaken unchanged keeps none", async () => {
  const root = mkdtempSync(path.join(tmpdir(), "previous-device-"));
  made.push(root);
  write(root, "package.json", JSON.stringify({ name: "shop", private: true }));
  write(root, "design-canvas/settings.json", JSON.stringify({ simulator: { driver: "xcuitest", app: "com.example.shop", device: "PHONE-1", settle: 0 } }));
  write(root, "design-canvas/project/flows.ts", flows(["Home"]));
  const canvasDir = path.join(root, "design-canvas");

  const first = await run(root, canvasDir, "a");
  assert.deepEqual(first.written, ["home"], first.failures.join("\n"));
  const firstPicture = readFileSync(path.join(canvasDir, "shots", "main", "home.webp"));
  await firstVisit(canvasDir);

  /* The same code, a new screenshot (the clock moved): no earlier picture. */
  await run(root, canvasDir, "b");
  assert.deepEqual(index(canvasDir), {});
  const second = readFileSync(path.join(canvasDir, "shots", "main", "home.webp"));
  assert.ok(!second.equals(firstPicture));
  /* That round passes: its picture is the one the reviewer is shown. */
  (await import("../passed-state.mjs")).recordPassed(canvasDir, "main");

  /* The frame's code changed: the picture it replaced is kept, under the picture it came before. */
  write(root, "design-canvas/project/flows.ts", flows(["Home", "Welcome back"]));
  await run(root, canvasDir, "c");
  const kept = index(canvasDir);
  assert.deepEqual(Object.keys(kept), ["home"]);
  assert.equal(kept.home.hash, hashOf(second));
  const manifest = JSON.parse(readFileSync(path.join(canvasDir, "shots", "main", "manifest.json"), "utf8"));
  assert.equal(kept.home.current, manifest.shots.find((one) => one.screenId === "home").hash);
  assert.ok(existsSync(path.join(canvasDir, "shots", "main", "previous", "home.webp")));
  assert.deepEqual([kept.home.w, kept.home.h], [manifest.shots[0].w, manifest.shots[0].h]);
});
