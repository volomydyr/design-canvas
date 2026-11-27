/**
 * The design test: the canvas the skill ships draws as the approved design.
 *
 * The sample canvas in the current schema (tool/tests/fixtures/design-sample-current/) is served by the canvas's own server
 * (tool/serve.mjs's app over tool/app/dist/) and rendered in the 15 states of the design reference (tool/design-ref/current.mjs).
 * Each state is held against the locked reference (tool/tests/design-reference/, the approved variant where its edits
 * reach a state) by tool/design-ref/compare.mjs:
 *   - every reference element is found again (by its data-canvas anchors, tag, role and words) with the same computed font,
 *     size, weight, line height, color, background, border, radius, padding, gap, shadow, opacity and box, except where a new
 *     part beside it or inside it explains a move or a growth;
 *   - every element of today's is a reference element or belongs to a new part (`data-canvas-new="<part>"`);
 *   - the whole picture is pixel-identical outside the new parts, the zoom readout and what new parts moved;
 *   - every new part uses only values the reference uses (values.json: its computed styles and its stylesheet);
 *   - and every new part locked in approved-parts/ draws exactly as locked there (its elements and its pixels).
 *
 * Browser test: runs with DESIGN_REF_PORT set (tool/tests/browser-port.mjs), alone or in the full suite inside a test slot:
 *   DESIGN_REF_PORT=<the slot's port> node --test tool/tests/design-ui.test.mjs
 *   DESIGN_REF_PORT=<the slot's port> node --test tool/tests/*.test.mjs
 * The other tests here need no browser: the comparison's own rules, on small hand-made records.
 */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { browserSkip, withPort } from "./browser-port.mjs";

const SKILL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const HARNESS = path.join(SKILL, "tool", "design-ref");
const compare = await import(pathToFileURL(path.join(HARNESS, "compare.mjs")).href);

test("the canvas draws as the approved design, and its new parts use only the reference's values", { skip: browserSkip, timeout: 900_000 }, async () => {
  const { renderCurrent } = await import(pathToFileURL(path.join(HARNESS, "current.mjs")).href);
  await withPort(async (port) => {
    const out = mkdtempSync(path.join(tmpdir(), "design-ui-"));
    let keep = false;
    try {
      const current = await renderCurrent({ port, out });
      const reference = compare.referenceStates();
      const values = compare.readValues();
      const failures = [];
      for (const [name, state] of Object.entries(reference)) {
        const drawn = current.states[name];
        if (!drawn) {
          failures.push(`${name}: not rendered`);
          continue;
        }
        const result = compare.compareState(state, drawn, path.join(out, `${name}.png`));
        for (const one of result.problems) failures.push(`${name}: ${one}`);
        if (result.pixels.differ > 0)
          failures.push(`${name}: ${result.pixels.differ} pixels differ outside the new parts, within ${JSON.stringify(result.pixels.box)}`);
        for (const one of compare.partProblems(result.parts, values))
          failures.push(`${name}: the new part "${one.part}" uses a ${one.kind} the reference never does (${one.value}) at ${one.key}`);
      }
      /* The new parts locked in approved-parts/ draw exactly as locked. */
      for (const part of Object.keys(compare.APPROVED_PARTS)) {
        const dir = path.join(compare.APPROVED_PARTS_DIR, part);
        const locked = compare.readStylesFile(dir);
        for (const [name, state] of Object.entries(locked.states)) {
          const drawn = current.states[name];
          if (!drawn) {
            failures.push(`${part}, ${name}: not rendered`);
            continue;
          }
          for (const one of compare.comparePart(part, state, drawn, path.join(dir, `${name}.png`), path.join(out, `${name}.png`)))
            failures.push(`the approved part "${part}", ${name}: ${one}`);
        }
      }
      keep = failures.length > 0;
      assert.deepEqual(failures, [], `the pictures of this run are in ${out}`);
    } finally {
      if (!keep) rmSync(out, { recursive: true, force: true });
    }
  });
});

describe("the comparison's rules", () => {
  const style = (over = {}) => ({
    fontFamily: "Inter",
    fontSize: "13px",
    fontWeight: "500",
    lineHeight: "19.5px",
    letterSpacing: "normal",
    color: "rgba(255, 255, 255, 0.7)",
    backgroundColor: "rgba(0, 0, 0, 0)",
    backgroundImage: "none",
    borderWidth: "0px",
    borderStyle: "none",
    borderColor: "rgb(229, 231, 235)",
    borderRadius: "9999px",
    padding: "0px",
    gap: "normal normal",
    boxShadow: "none",
    opacity: "1",
    transform: "none",
    fontSmoothing: "antialiased",
    textTransform: "none",
    whiteSpace: "nowrap",
    ...over,
  });
  const el = (tag, box, over = {}, extra = {}) => ({ tag, text: "", box, style: style(over), ...extra });

  test("an element is found again when a wrapper without an anchor is added around it", () => {
    const reference = { 'div > div[data-canvas-toolbar] > button:2 "Comment"': el("button", { x: 10, y: 0, w: 80, h: 32 }, {}, { text: "Comment" }) };
    const current = { 'div > div[data-canvas-toolbar] > div > button "Comment"': el("button", { x: 10, y: 0, w: 80, h: 32 }, {}, { text: "Comment" }) };
    const match = compare.matchState(reference, current);
    assert.equal(match.pairs.length, 1);
    assert.deepEqual(match.missing, []);
  });

  test("a new part inside a bar explains its growth, and the elements beside it may move by its width only", () => {
    const current = {
      "div > div[data-canvas-zoombar]": el("div", { x: 1410, y: 32, w: 166, h: 48 }),
      "div > div[data-canvas-zoombar] > div": el("div", { x: 1418, y: 32, w: 32, h: 32 }, {}, { part: "search", margin: "0px" }),
      "div > div[data-canvas-zoombar] > span": el("span", { x: 1454, y: 38, w: 1, h: 20 }, {}, { part: "search", margin: "0px 4px" }),
      "div > div[data-canvas-zoombar] > button:1": el("button", { x: 1459, y: 32, w: 32, h: 32 }),
    };
    const parts = Object.keys(current).filter((key) => current[key].part);
    const bar = compare.allowanceFor("div > div[data-canvas-zoombar]", current, parts);
    assert.ok(bar.dw >= 41 && bar.dw < 42, `the bar may grow by the search button and the divider with its margins, not ${bar.dw}`);
    const near = compare.elementDifferences(el("div", { x: 1451, y: 32, w: 125, h: 48 }), current["div > div[data-canvas-zoombar]"], { allowance: bar });
    assert.deepEqual(near, []);
    const far = compare.elementDifferences(el("div", { x: 1451, y: 32, w: 60, h: 48 }), current["div > div[data-canvas-zoombar]"], { allowance: bar });
    assert.deepEqual(far.map((one) => one.what), ["width"]);
  });

  test("a changed style is a problem even next to a new part", () => {
    const differences = compare.elementDifferences(el("button", { x: 0, y: 0, w: 32, h: 32 }), el("button", { x: 0, y: 0, w: 32, h: 32 }, { color: "rgb(255, 255, 255)" }), {
      allowance: { dx: 40, dy: 40, dw: 40, dh: 40 },
    });
    assert.deepEqual(differences.map((one) => one.what), ["color"]);
  });

  test("a scale the eye cannot see passes, a real one does not", () => {
    assert.equal(compare.sameTransform("matrix(1.00003, 0, 0, 1.00003, 0, 0)", "matrix(1, 0, 0, 1, 0, 0)"), "close");
    assert.equal(compare.sameTransform("matrix(1.05, 0, 0, 1.05, 0, 0)", "none"), "different");
  });

  test("the lint refuses a new part's value the reference never uses, and passes the reference's own", () => {
    const values = { color: ["255,255,255,0.7", "221,19,19,1"], font: ["Inter"], fontSize: ["13px"], fontWeight: ["500"], lineHeight: ["19.5px"], radius: ["9999px"], spacing: [], shadow: ["none"] };
    const ok = { part: "x", key: "div > button", style: style({ color: "hsl(0 84.2% 47%)" }) };
    const foreign = { part: "x", key: "div > button", style: style({ color: "rgb(150, 13, 13)", fontSize: "15px" }) };
    assert.deepEqual(compare.partProblems([{ ...ok, style: style() }], values), []);
    assert.deepEqual(
      compare.partProblems([foreign], values).map((one) => `${one.kind} ${one.value}`),
      ["color 150,13,13,1", "fontSize 15px"],
    );
  });

  test("an approved part is held to its locked copy: a changed style, a new element or a changed pixel fails", () => {
    const picture = (shade) => ({ w: 4, h: 4, rgba: Buffer.alloc(64, shade) });
    const state = (over = {}, extra = {}) => ({
      elements: {
        "div > div[data-canvas-zoombar] > div": el("div", { x: 0, y: 0, w: 2, h: 2 }, over, { part: "search" }),
        "div > div[data-canvas-zoombar] > button:1": el("button", { x: 2, y: 2, w: 2, h: 2 }, { color: "rgb(1, 2, 3)" }),
        ...extra,
      },
    });
    assert.deepEqual(compare.comparePart("search", state(), state({ color: "rgb(1, 2, 3)" }, {}), picture(10), picture(10)).length, 1);
    assert.deepEqual(compare.comparePart("search", state(), state(), picture(10), picture(10)), []);
    const outside = picture(10);
    outside.rgba.fill(99, 40);
    assert.deepEqual(compare.comparePart("search", state(), state(), picture(10), outside), [], "pixels outside the part are not its business");
    assert.match(compare.comparePart("search", state(), state(), picture(10), picture(11)).join(), /pixels differ inside the part/);
    const added = { "div > span": el("span", { x: 0, y: 3, w: 1, h: 1 }, {}, { part: "search" }) };
    assert.match(compare.comparePart("search", state(), state({}, added), picture(10), picture(10)).join(), /not in the approved part/);
  });

  test("the value set reads a stylesheet's colors, sizes and spacings", () => {
    const set = compare.stylesheetValues(".a{color:hsl(0 84.2% 88% / var(--tw-text-opacity, 1));font-size:0.8125rem;padding:0.375rem 0.625rem}.b{background-color:rgb(255 255 255 / 0.12)}");
    assert.ok(set.color.has("250,199,199,1"));
    assert.ok(set.color.has("255,255,255,0.12"));
    assert.ok(set.fontSize.has("13px"));
    assert.ok(set.spacing.has("6px") && set.spacing.has("10px"));
  });
});
