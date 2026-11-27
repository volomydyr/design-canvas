/**
 * A question's Today frame is photographed at the question's own viewport, like its options.
 *
 *   node --test tool/tests/today-viewport.test.mjs
 *
 * What these tests prove:
 *   - A question with a viewport gives its Today frame that viewport; a question without one leaves the Today frame unsized.
 *   - Two questions on the same today's surface that differ only by viewport get two Today frames, never one shared picture.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { roundFrames } from "../explore-map.mjs";

const PHONE = { w: 402, h: 874 };
const question = (id, extra = {}) => ({
  id,
  surface: `The Details Page (${id})`,
  title: "Where Does the Price Sit?",
  options: 1,
  compare: true,
  today: { route: "/products/1" },
  slot: "app/products/page.tsx:3",
  states: [{ id: "default", label: "Price Shown", source: "app/products/page.tsx:3" }],
  ...extra,
});
const option = (questionId) => ({
  question: questionId,
  id: "1-inline",
  file: `design-canvas/project/explore/details/${questionId}/1-inline.tsx`,
  states: ["default"],
  fields: { label: "Inline", note: "Beside the name" },
});

test("a phone question's Today frame carries the phone viewport and is not shared with the desktop question's", () => {
  const map = { canvas: "details", title: "Details", questions: [question("price"), question("price-phone", { viewport: PHONE })] };
  const { explorations, reference } = roundFrames({ slug: "details", map, built: map.questions, options: [option("price"), option("price-phone")] });
  const phonePanel = explorations.find((one) => one.id === "price-phone");
  const desktopPanel = explorations.find((one) => one.id === "price");
  assert.notEqual(phonePanel.original, desktopPanel.original, "each question switches to its own Today");
  assert.deepEqual(reference.screens.map((one) => one.id), ["price-today", "price-phone-today"]);
  const phoneToday = reference.screens.find((one) => one.id === phonePanel.original);
  assert.deepEqual(phoneToday.viewport, PHONE, "the phone Today is photographed at the phone size");
  assert.deepEqual(phonePanel.screens[0].viewport, PHONE, "its option at the same size");
  const desktopToday = reference.screens.find((one) => one.id === desktopPanel.original);
  assert.equal(desktopToday.viewport, undefined, "the desktop Today takes the canvas's size");
});
