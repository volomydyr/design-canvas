import assert from "node:assert/strict";
import { test } from "node:test";

import { capSections, oversizedSections, SECTION_CAP } from "../section-cap.mjs";

test("a section within the cap keeps its name", () => {
  const names = Array.from({ length: SECTION_CAP }, () => "Dialogs");
  assert.deepEqual(capSections(names), names);
});

test("a section over the cap is split into consecutive parts of at most the cap", () => {
  const names = [...Array.from({ length: 30 }, () => "Product Details"), "Menus", "Menus"];
  const out = capSections(names);
  const parts = [...new Set(out.slice(0, 30))];
  assert.deepEqual(parts, ["Product Details, 1 of 3", "Product Details, 2 of 3", "Product Details, 3 of 3"]);
  for (const part of parts) assert.ok(out.filter((one) => one === part).length <= SECTION_CAP);
  assert.deepEqual(out.slice(30), ["Menus", "Menus"]);
});

test("one subject's versions stay in one part when they fit", () => {
  const names = Array.from({ length: 14 }, () => "Sheets");
  const subjects = [...Array(10).fill("Share"), ...Array(4).fill("Export")];
  const out = capSections(names, subjects);
  assert.equal(new Set(out.slice(10)).size, 1, "the four Export states share a part");
  assert.ok(out.slice(0, 10).every((one) => one === out[0]), "the ten Share states share a part");
  assert.notEqual(out[0], out[10]);
});

test("the canvas check names a section over the cap, per device, and skips frames Grouped Screens does not draw", () => {
  const screen = (id, extra = {}) => ({ id, kind: "Product Details", device: "desktop", view: "flow", ...extra });
  const screens = [
    ...Array.from({ length: 13 }, (_, at) => screen(`d${at}`)),
    ...Array.from({ length: 13 }, (_, at) => screen(`p${at}`, { device: "phone", flowOnly: at > 0 })),
    screen("ref", { view: "reference" }),
  ];
  const lines = oversizedSections(screens);
  assert.equal(lines.length, 1);
  assert.match(lines[0], /section "Product Details" \(desktop\) holds 13 screens; a section holds at most 12/);
});

test("each device's tab is counted on its own", () => {
  const names = Array.from({ length: 16 }, () => "Home");
  const devices = [...Array(8).fill("desktop"), ...Array(8).fill("phone")];
  assert.deepEqual(capSections(names, [], devices), names);
});
