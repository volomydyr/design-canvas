import assert from "node:assert/strict";
import { test } from "node:test";

import { capSections, familyOf, oversizedSections, SECTION_CAP } from "../section-cap.mjs";

test("a section within the cap keeps its name", () => {
  const names = Array.from({ length: SECTION_CAP }, () => "Budget");
  assert.deepEqual(capSections(names, names.map(() => "errors")), names);
});

test("a section over the cap splits by state family, never by count", () => {
  const names = Array.from({ length: 16 }, () => "Budget");
  const families = [...Array(10).fill("states"), ...Array(3).fill("messages"), ...Array(3).fill("errors")];
  const out = capSections(names, families);
  assert.deepEqual(out, [...Array(10).fill("Budget"), ...Array(3).fill("Budget: messages"), ...Array(3).fill("Budget: errors")]);
  assert.ok(out.every((name) => !/\d+ of \d+/.test(name)));
});

test("a family of one screen stays with its surface: no part is ever one screen", () => {
  const names = Array.from({ length: 14 }, () => "Budget");
  const families = [...Array(12).fill("states"), "errors", "messages"];
  assert.deepEqual(capSections(names, families), names);
});

test("a section of one family over the cap stays whole: nothing splits it by meaning", () => {
  const names = Array.from({ length: 20 }, () => "History");
  assert.deepEqual(capSections(names), names);
});

test("each device's tab is counted on its own", () => {
  const names = Array.from({ length: 16 }, () => "Home");
  const devices = [...Array(8).fill("desktop"), ...Array(8).fill("phone")];
  const families = names.map((_, at) => (at % 4 === 0 ? "errors" : "states"));
  assert.deepEqual(capSections(names, families, devices), names);
});

test("a frame's family is read from its name", () => {
  assert.equal(familyOf("Default"), "states");
  assert.equal(familyOf("Filled, $12"), "states");
  assert.equal(familyOf("Error: type an amount first"), "errors");
  assert.equal(familyOf("Passwords didn't match"), "errors");
  assert.equal(familyOf("Could not get a rate right now"), "errors");
  assert.equal(familyOf("Copied"), "messages");
  assert.equal(familyOf("Success: backup copied"), "messages");
});

test("the canvas check names a section over the cap only when a split by family would shrink it", () => {
  const screen = (id, extra = {}) => ({ id, kind: "Budget", device: "desktop", view: "flow", label: `State ${id}`, ...extra });
  const mixed = [
    ...Array.from({ length: 10 }, (_, at) => screen(`d${at}`)),
    ...Array.from({ length: 3 }, (_, at) => screen(`e${at}`, { label: `Error: wrong ${at}` })),
    ...Array.from({ length: 13 }, (_, at) => screen(`p${at}`, { device: "phone", flowOnly: at > 0 })),
    screen("ref", { view: "reference" }),
  ];
  const lines = oversizedSections(mixed);
  assert.equal(lines.length, 1);
  assert.match(lines[0], /section "Budget" \(desktop\) holds 13 screens/);
  assert.match(lines[0], /"Budget: errors"/);
  const oneFamily = Array.from({ length: 20 }, (_, at) => screen(`s${at}`));
  assert.deepEqual(oversizedSections(oneFamily), []);
});
