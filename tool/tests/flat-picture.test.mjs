/**
 * Whether a phone picture is one flat color (tool/device/flat-picture.mjs), on pictures recorded from a SwiftUI app at a third of
 * their size: a "coming soon" placeholder (an icon and two short lines on white, with a tab bar) and a list with a light gray card
 * under a sheet. Both are drawn screens; the same pictures with everything under the status bar painted white are not.
 *
 *   node --test tool/tests/flat-picture.test.mjs
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { decodePng, encodePng } from "../device-look.mjs";
import { FLAT_SHARE, flatShare, isFlatPicture, TOP_BAND } from "../device/flat-picture.mjs";

const RECORDS = path.join(path.dirname(fileURLToPath(import.meta.url)), "fixtures", "device-records");
const picture = (name) => decodePng(readFileSync(path.join(RECORDS, name)));
/** The picture with its status bar kept and everything under it one white: an app that has not drawn yet. */
const blankUnderStatusBar = (image) => {
  const data = Buffer.from(image.data);
  data.fill(255, Math.floor(image.h * TOP_BAND) * image.w * 4);
  return { ...image, data };
};

test("a sparse placeholder screen is drawn, not flat", async () => {
  const image = picture("shot-ios-coming-soon.png");
  assert.ok(flatShare(image) < FLAT_SHARE, `share ${flatShare(image)}`);
  assert.equal(await isFlatPicture(readFileSync(path.join(RECORDS, "shot-ios-coming-soon.png"))), false);
});

test("a light gray card on white is the app's drawing, not the encoder's rounding", () => {
  const image = picture("shot-ios-gray-card.png");
  assert.ok(flatShare(image) < 0.9, `share ${flatShare(image)}`);
});

test("a blank app area under the status bar is flat, whatever the status bar draws", async () => {
  for (const name of ["shot-ios-coming-soon.png", "shot-ios-gray-card.png"]) {
    const blank = blankUnderStatusBar(picture(name));
    assert.ok(flatShare(blank) >= FLAT_SHARE, `${name}: share ${flatShare(blank)}`);
    assert.equal(await isFlatPicture(encodePng(blank)), true);
  }
});

test("a picture of unknown height is measured whole", () => {
  assert.ok(flatShare({ w: 0, h: 0, data: Buffer.alloc(40 * 4, 255) }) >= FLAT_SHARE);
});
