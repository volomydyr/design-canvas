/* The reference pictures a round writes onto its frames: read from the map's plan, sized from the picture's bytes, one set per
   option and page, and a picture that is not kept left out with its reason. */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

import { attachReferences, pictureSize, screenName } from "../../core/reference-pictures.mjs";

const png = (w, h) => {
  const bytes = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(bytes, 0);
  bytes.writeUInt32BE(13, 8);
  bytes.write("IHDR", 12, "ascii");
  bytes.writeUInt32BE(w, 16);
  bytes.writeUInt32BE(h, 20);
  return bytes;
};
const webpX = (w, h) => {
  const bytes = Buffer.alloc(40);
  bytes.write("RIFF", 0, "ascii");
  bytes.write("WEBP", 8, "ascii");
  bytes.write("VP8X", 12, "ascii");
  bytes.writeUIntLE(w - 1, 24, 3);
  bytes.writeUIntLE(h - 1, 27, 3);
  return bytes;
};
const jpeg = (w, h) =>
  Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, 0xff, 0xc0, 0x00, 0x11, 0x08, h >> 8, h & 255, w >> 8, w & 255, 3, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);

test("a picture's size is read from PNG, WebP and JPEG bytes", () => {
  assert.deepEqual(pictureSize(png(299, 678)), { w: 299, h: 678 });
  assert.deepEqual(pictureSize(webpX(299, 678)), { w: 299, h: 678 });
  assert.deepEqual(pictureSize(jpeg(320, 700)), { w: 320, h: 700 });
  assert.equal(pictureSize(Buffer.from("not a picture at all, just words here")), null);
});

test("each option's first frame on a page gets that page's references from the plan", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "dc-refs-"));
  mkdirSync(path.join(dir, "references", "budget"), { recursive: true });
  writeFileSync(path.join(dir, "references", "budget", "one.webp"), webpX(299, 678));
  writeFileSync(path.join(dir, "references", "budget", "two.png"), png(298, 675));
  const map = {
    questions: [
      {
        id: "budget",
        plan: [
          { option: "1-big", references: [{ ref: "references/budget/one.webp", of: "Cash App, Money tab", takes: "..." }] },
          {
            option: "2-dark",
            references: [
              { ref: "references/budget/two.png", of: "Phantom, wallet home", takes: "..." },
              { ref: "references/budget/missing.webp", of: "Phantom, missing", takes: "..." },
              { ref: "../outside.webp", of: "Outside", takes: "..." },
            ],
          },
        ],
      },
    ],
  };
  const explorations = [
    { id: "budget", screens: [{ id: "budget-1-big" }, { id: "budget-1-big-empty" }, { id: "budget-2-dark" }, { id: "around", context: true }] },
  ];
  const frameOf = new Map([
    ["budget-1-big", { question: "budget", option: "1-big", state: "default" }],
    ["budget-1-big-empty", { question: "budget", option: "1-big", state: "empty" }],
    ["budget-2-dark", { question: "budget", option: "2-dark", state: "default" }],
  ]);
  const { skipped } = attachReferences({ map, explorations, frameOf, evidenceDir: dir });
  const [first, second, third, around] = explorations[0].screens;
  assert.deepEqual(first.references, [{ file: "references/budget/one.webp", w: 299, h: 678, of: "Cash App, Money tab" }]);
  assert.equal(second.references, undefined, "a later state of the same option carries none");
  assert.deepEqual(third.references, [{ file: "references/budget/two.png", w: 298, h: 675, of: "Phantom, wallet home" }]);
  assert.equal(around.references, undefined);
  assert.equal(skipped.length, 2);
  assert.match(skipped[0], /missing\.webp is not kept/);
  assert.match(skipped[1], /outside\.webp is not inside/);
});

test("the round writes the references onto its frames", () => {
  const source = readFileSync(path.join(import.meta.dirname, "..", "explore-round.mjs"), "utf8");
  assert.match(source, /attachReferences\(\{ map, explorations, frameOf, evidenceDir: path\.join\(CANVAS_DIR, "evidence", slug\), directions \}\)/);
  assert.ok(source.indexOf("attachReferences({") < source.indexOf("`explore-${slug}.json`),\n"), "before the generated file is written");
});

test("a direction's page pattern decides which references sit above that page's frame", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "dc-refs-"));
  mkdirSync(path.join(dir, "references"), { recursive: true });
  for (const name of ["list.webp", "detail.webp", "input.webp"]) writeFileSync(path.join(dir, "references", name), webpX(300, 650));
  const references = [
    { ref: "references/list.webp", of: "App, list", kind: "list", page: "budget" },
    { ref: "references/detail.webp", of: "App, detail", kind: "detail", page: "budget" },
    { ref: "references/input.webp", of: "App, keypad", kind: "input", page: "spend" },
  ];
  const directions = [{ id: "1-one", app: "App", references, pages: { budget: { pattern: { from: ["references/detail.webp"] } } } }];
  /* The plan entry carries each page's own references, marked with their page. */
  const map = {
    questions: [
      { id: "budget", plan: [{ option: "1-one", references: references.filter((one) => one.page === "budget") }] },
      { id: "spend", plan: [{ option: "1-one", references: [references[2], { ref: "references/list.webp", of: "App, list", page: "budget" }] }] },
    ],
  };
  const explorations = [
    { id: "budget", screens: [{ id: "budget-1-one" }] },
    { id: "spend", screens: [{ id: "spend-1-one" }] },
  ];
  const frameOf = new Map([
    ["budget-1-one", { question: "budget", option: "1-one", state: "default" }],
    ["spend-1-one", { question: "spend", option: "1-one", state: "default" }],
  ]);
  const { skipped } = attachReferences({ map, explorations, frameOf, evidenceDir: dir, directions });
  assert.deepEqual(explorations[0].screens[0].references.map((one) => one.of), ["Detail"], "the pattern's own sources");
  assert.deepEqual(explorations[1].screens[0].references.map((one) => one.of), ["Keypad"], "no pattern: the references marked for the page");
  assert.deepEqual(skipped, []);
});

test("a reference's name says only which screen it is when the option already names the product", () => {
  const context = ["Phantom", "Dark sections and top tabs, after Phantom"];
  assert.equal(screenName("Phantom, its home", context), "Home");
  assert.equal(screenName("Phantom, Add Cash", context), "Add Cash");
  assert.equal(screenName("Phantom, home with sheet", ["Stacked cards, after Phantom"]), "Home with sheet", "named by the frame alone");
  assert.equal(screenName("Cash App, money tab", ["Cash App"]), "Money tab", "a product of two words");
  assert.equal(screenName("its home", []), "Home");
  assert.equal(screenName("Sumeria, its home", context), "Sumeria, its home", "a product nothing on the canvas names stays");
  assert.equal(screenName("Phantom", context), "Phantom", "nothing left: kept as written");
  assert.equal(screenName("Phantoms, home", context), "Phantoms, home", "a whole word only");
});

test("the round writes screen names when the direction names the product", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "dc-refs-"));
  mkdirSync(path.join(dir, "references"), { recursive: true });
  writeFileSync(path.join(dir, "references", "home.webp"), webpX(1179, 2676));
  const references = [{ ref: "references/home.webp", of: "Aave, its home", page: "budget" }];
  const map = { questions: [{ id: "budget", plan: [{ option: "3-aave", references }] }] };
  const explorations = [{ id: "budget", screens: [{ id: "budget-3-aave", label: "One centered number, after Aave" }] }];
  const frameOf = new Map([["budget-3-aave", { question: "budget", option: "3-aave", state: "default" }]]);
  attachReferences({ map, explorations, frameOf, evidenceDir: dir, directions: [{ id: "3-aave", app: "Aave", references }] });
  assert.deepEqual(explorations[0].screens[0].references, [{ file: "references/home.webp", w: 1179, h: 2676, of: "Home" }]);
});
