/**
 * The hand-drawn copies, grouped by job and look and cut out of their pictures (tool/copy-crops.mjs). The crops run in a real
 * browser page over a picture made here.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import { chromium } from "playwright";

import { copyGroups, cropPictures, shownMembers } from "../copy-crops.mjs";

const quiet = "rgb(255, 255, 255)|rgb(0, 0, 0)|1px solid rgb(200, 200, 200)|6px|14px 500|32px|6px 12px";
const loud = "rgb(220, 38, 38)|rgb(255, 255, 255)|0px none rgb(0, 0, 0)|6px|14px 600|36px|8px 16px";
const shot = (screenId, copies) => ({ canvas: "items", screenId, file: `${screenId}.webp`, copies });
const box = (x, look, by = "ItemsPage") => ({ x, y: 10, w: 80, h: 32, by, look });

test("copies of one job with one look are one group, the biggest first, with a stable id", () => {
  const groups = copyGroups([
    shot("list", { button: [box(0, quiet), box(100, quiet), box(200, loud)] }),
    shot("detail", { button: [box(0, quiet, "DetailPanel")], "text field": [box(0, quiet)] }),
  ]);
  assert.deepEqual([groups[0].job, groups[0].count, groups[0].screens.length], ["button", 3, 2]);
  assert.deepEqual(groups.slice(1).map((one) => `${one.job} ${one.count}`).sort(), ["button 1", "text field 1"]);
  assert.deepEqual(groups[0].by, ["ItemsPage", "DetailPanel"]);
  assert.equal(copyGroups([shot("other", { button: [box(5, quiet)] })])[0].id, groups[0].id, "the same job and look keep their id");
  const field = groups.find((one) => one.job === "text field");
  assert.notEqual(field.id, groups[0].id, "another job with the same look is another group");
});

test("copies of one style in two sizes are one group, the sizes listed", () => {
  const small = quiet.replace("|32px|", "|28px|");
  const [group, ...rest] = copyGroups([shot("list", { button: [box(0, quiet), box(100, small)] })]);
  assert.equal(rest.length, 0);
  assert.equal(group.count, 2);
  assert.equal(group.look, quiet.split("|").slice(0, 4).join("|"), "the group's look is the style the copies share");
  assert.equal(group.sizes.length, 2);
});

test("a group shows one copy per screen first", () => {
  const [group] = copyGroups([shot("a", { button: [box(0, quiet), box(100, quiet), box(200, quiet)] }), shot("b", { button: [box(0, quiet)] })]);
  assert.deepEqual(
    shownMembers(group, 2).map((one) => one.screenId),
    ["a", "b"],
  );
});

let browser;
before(async () => {
  browser = await chromium.launch();
});
after(async () => browser?.close());

test("a copy is cut out of its picture with a little room around it", async () => {
  const context = await browser.newContext({ viewport: { width: 400, height: 200 }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  await page.setContent('<body style="margin:0;background:#fff"><div style="position:absolute;left:100px;top:50px;width:80px;height:32px;background:#dc2626"></div></body>');
  const picture = await page.screenshot({ type: "png" });
  const [crop, outside] = await cropPictures({
    context,
    items: [
      { bytes: picture, box: { x: 100, y: 50, w: 80, h: 32 } },
      { bytes: picture, box: { x: 900, y: 900, w: 10, h: 10 } },
    ],
  });
  assert.equal(outside, null, "a box off the picture cuts nothing");
  /* PNG: the width and height are the first two numbers of its header. */
  assert.deepEqual([crop.readUInt32BE(16), crop.readUInt32BE(20)], [96, 48]);
  const middle = await page.evaluate(async (b64) => {
    const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const draw = canvas.getContext("2d");
    draw.drawImage(bitmap, 0, 0);
    return [...draw.getImageData(48, 24, 1, 1).data.slice(0, 3), ...draw.getImageData(2, 2, 1, 1).data.slice(0, 3)];
  }, crop.toString("base64"));
  assert.deepEqual(middle, [220, 38, 38, 255, 255, 255], "the control in the middle, the page around it");
  await context.close();
});
