/**
 * React Native's red error screen is never a good frame. A page opened by its route alone that needs what its caller passes
 * crashes, and React Native's LogBox shows its inspector ("Render Error" over the error's message, Dismiss and Minimize below)
 * where the page should be. The rn-probe driver reads it from the tree and marks the tree with one line naming the error's first
 * line; the device steps stop on it, and the device capture fails the frame with that line instead of writing the picture.
 *
 * The tree here is the inspector as the canvas's part reads it (each text a node, the footer's two buttons). No simulator: the
 * driver over a stand-in channel, a stand-in phone.
 *
 *   node --test tool/tests/red-screen.test.mjs
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { runDeviceSteps } from "../device-steps.mjs";
import { createDriver, redScreenOf } from "../drivers/rn-probe.mjs";
import { fakeClock } from "../drivers/fake.mjs";
import { StepError } from "../steps.mjs";

const scratch = mkdtempSync(path.join(tmpdir(), "canvas-red-screen-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

let n = 0;
const node = (role, label, y, extra = {}) => ({ id: `n${(n += 1)}`, tag: null, role, label, value: null, hint: null, box: { x: 16, y, w: 360, h: 30 }, actions: role === "button" ? ["tap"] : [], enabled: true, selected: false, focused: false, surface: null, ...extra });

/** LogBox's inspector after a render crash, as the canvas's part reads it. */
const RED = {
  route: null,
  surfaces: [],
  nodes: [
    node("text", "Log 1 of 1", 60),
    node("text", "Render Error", 110),
    node("text", "Cannot read property 'title' of undefined\nThis error is located at: ItemPage", 150),
    node("text", "Source", 260),
    node("text", "Call Stack", 420),
    node("button", "Dismiss", 800),
    node("button", "Minimize", 800, { box: { x: 210, y: 800, w: 170, h: 40 } }),
  ],
};
const PAGE = { route: "/items/[id]", surfaces: [], nodes: [node("heading", "Item", 60), node("button", "Edit", 120)] };
const LINE = `the app crashed: React Native's red error screen shows "Render Error: Cannot read property 'title' of undefined". A page that needs what its caller passes crashes when it is opened by its route alone: reach it by steps from that caller, or fix the error`;

/** A stand-in channel: the app's tree is `screen()` at each read; a reload says hello again. */
function channel(screen) {
  let generation = 1;
  return {
    sent: [],
    async send(command, params) {
      this.sent.push({ command, params });
      if (command === "tree") return { ok: true, reply: screen() };
      if (command === "reload") generation += 1;
      return { ok: true, reply: command === "open" ? { ok: true, route: "/items/[id]", known: true } : { ok: true } };
    },
    async waitForHello() {
      return { connected: true, hello: { type: "hello", app: "design-canvas", protocol: 1, platform: "ios" }, generation };
    },
  };
}

test("the red error screen is read from the tree with its title and the message's first line; an app's own words are not it", () => {
  assert.deepEqual(redScreenOf(RED), { title: "Render Error", message: "Cannot read property 'title' of undefined" });
  assert.equal(redScreenOf(PAGE), null);
  /* A page that prints the words, with none of the inspector's own controls, is the app's page. */
  assert.equal(redScreenOf({ route: "/help", surfaces: [], nodes: [node("heading", "Render Error", 60), node("text", "What it means when a page fails", 100)] }), null);
  assert.deepEqual(redScreenOf({ route: null, surfaces: [], nodes: [node("text", "Failed to compile", 60), node("text", "SyntaxError: Unexpected token (12:4)", 100), node("text", "This error cannot be dismissed.", 700)] }), {
    title: "Failed to compile",
    message: "SyntaxError: Unexpected token (12:4)",
  });
});

test("rn-probe marks a tree that shows it with one plain line; a page's tree is left as it is", async () => {
  let showing = RED;
  const driver = await createDriver({ channel: channel(() => showing), settings: {}, startServer: null });
  assert.equal((await driver.tree()).appError, LINE);
  showing = PAGE;
  assert.equal((await driver.tree()).appError, undefined);
});

test("a step on the red screen fails with that line, never with a missing control", async () => {
  const driver = await createDriver({ channel: channel(() => RED), settings: {}, startServer: null });
  try {
    await runDeviceSteps(driver, [{ click: "Edit" }], { clock: fakeClock() });
    assert.fail("the step ran on the red screen");
  } catch (error) {
    assert.ok(error instanceof StepError);
    assert.equal(error.kind, "app-error");
    assert.equal(error.message, `step 1 (click "Edit"): ${LINE}`);
  }
});

const png = (w, h, tag) => {
  const head = Buffer.alloc(24);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(head, 0);
  head.writeUInt32BE(13, 8);
  head.write("IHDR", 12, "ascii");
  head.writeUInt32BE(w, 16);
  head.writeUInt32BE(h, 20);
  return Buffer.concat([head, Buffer.from(tag)]);
};

test("capture-device: a frame that opens on the red screen fails with the line and keeps no picture; the next frame is written", async () => {
  const { captureDevice } = await import("../capture-device.mjs");
  const root = path.join(scratch, "app");
  const write = (rel, text) => {
    mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    writeFileSync(path.join(root, rel), typeof text === "string" ? text : JSON.stringify(text));
  };
  write("package.json", { name: "shop", private: true });
  write("design-canvas/settings.json", {});
  write(
    "design-canvas/project/flows.ts",
    `export const MAIN = { title: "Shop", viewport: { w: 402, h: 874 }, flows: [{ id: "f", title: "F", screens: [
  { id: "item-original", label: "Item", route: "/items/[id]" },
  { id: "item-page", label: "Item", route: "/items/7" },
], edges: [] }] };\n`,
  );
  let at = null;
  const line = channel(() => (at === "/items/[id]" ? RED : PAGE));
  const plain = line.send.bind(line);
  line.send = async (command, params) => {
    if (command === "open") at = params.address;
    return plain(command, params);
  };
  const driver = await createDriver({ channel: line, settings: {}, startServer: null });
  const phone = {
    platform: "ios",
    label: "the iOS Simulator",
    ready: async () => ({ ok: true, device: { id: "PHONE-1", name: "iPhone 17 Pro", booted: true } }),
    quietStatusBar: async () => ({ ok: true }),
    restoreStatusBar: async () => ({ ok: true }),
    scale: async () => ({ ok: true, scale: 3 }),
    async screenshot(file) {
      writeFileSync(file, png(1206, 2622, "a"));
      return { ok: true, file, w: 1206, h: 2622 };
    },
  };
  const copy = async (from, to, small) => {
    writeFileSync(to, readFileSync(from));
    writeFileSync(small, readFileSync(from));
  };
  const result = await captureDevice({ root, canvasDir: path.join(root, "design-canvas"), slug: "main", device: phone, driver, clock: fakeClock(), log: () => {}, writePictures: copy, platform: "ios", screenCheck: null });
  assert.deepEqual(result.written, ["item-page"]);
  assert.deepEqual(result.failures, [`item-original: ${LINE}`]);
});
