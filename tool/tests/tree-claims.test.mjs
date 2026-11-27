/**
 * Tests for how a device tree's words meet a frame's claims: a label broken over lines meets the one-line `expect` the explorer
 * wrote from it, and the words of a window under a higher opaque window (the app's own window under the canvas's window) are
 * never seen, read as expectations or pressed. Pure: synthetic trees and a synthetic XCUITest snapshot, no device.
 *
 *   node --test tool/tests/tree-claims.test.mjs
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { COVERED_WINDOW, treeOf } from "../drivers/xcuitest.mjs";
import { COVERED_WHY, checkTree, findTarget, hiddenWhy, matchesNote, oneLine, readTreeClaims, stateSignature, surfaceWords, treeOrigins } from "../drivers/tree.mjs";

const node = (id, label, extra = {}) => ({
  id,
  tag: null,
  role: "text",
  label,
  value: null,
  hint: null,
  box: { x: 16, y: 100, w: 300, h: 40 },
  actions: [],
  enabled: true,
  selected: false,
  focused: false,
  surface: null,
  ...extra,
});

/* ------------------------------------------------------------------ whitespace */

test("oneLine turns every run of whitespace into one space and trims the ends", () => {
  assert.equal(oneLine("Managing health\nis hard..."), "Managing health is hard...");
  assert.equal(oneLine("  Two\t\tspaces \n\n here "), "Two spaces here");
  assert.equal(oneLine(null), "");
});

test("a label broken over lines meets the one-line claim written from it", () => {
  const tree = { route: null, surfaces: [], nodes: [node("n0", "Managing health\nis hard...")] };
  const claim = oneLine(surfaceWords(tree)[0]);
  const read = readTreeClaims(tree, { claims: [claim] });
  assert.ok(read.met);
  assert.deepEqual([...read.seen], ["Managing health is hard..."]);
});

test("a claim with extra spaces or a line break meets the same words", () => {
  const tree = { route: null, surfaces: [], nodes: [node("n0", "Lab results (6)")] };
  assert.ok(readTreeClaims(tree, { claims: ["Lab  results\n(6)"] }).met);
});

test("one claim never meets words split across two separate labels", () => {
  const tree = { route: null, surfaces: [], nodes: [node("n0", "Lab results"), node("n1", "(6)", { box: { x: 16, y: 150, w: 300, h: 40 } })] };
  assert.equal(readTreeClaims(tree, { claims: ["Lab results (6)"] }).met, false);
});

test("a broken label behind an open sheet is covered by the sheet, in one-line form", () => {
  const tree = {
    route: null,
    surfaces: [{ role: "sheet", title: "Filter" }],
    nodes: [node("n0", "Managing health\nis hard..."), node("n1", "Apply", { role: "button", actions: ["tap"], surface: 0 })],
  };
  const read = readTreeClaims(tree, { claims: ["Managing health is hard..."] });
  assert.deepEqual([...read.covered], ["Managing health is hard..."]);
  assert.equal(read.covers.get("Managing health is hard..."), 'sheet "Filter"');
});

/* ------------------------------------------------------------------ covered windows: the tree rule */

const coveredTree = () => ({
  route: null,
  surfaces: [],
  nodes: [
    node("n0", "Page 2 of 5", { covered: true }),
    node("n1", "Emma's story: Confusing lab results", { covered: true, role: "button", actions: ["tap"] }),
    node("n2", "Records", { box: { x: 16, y: 60, w: 200, h: 40 } }),
    node("n3", "View all Vaccines", { role: "button", actions: ["tap"], box: { x: 16, y: 300, w: 200, h: 40 } }),
  ],
});

test("a node in a covered window never shows, and says why", () => {
  const tree = coveredTree();
  assert.deepEqual(checkTree(tree), []);
  assert.equal(hiddenWhy(tree, tree.nodes[0]), COVERED_WHY);
  assert.equal(hiddenWhy(tree, tree.nodes[2]), null);
  assert.deepEqual(surfaceWords(tree), ["Records", "View all Vaccines"]);
});

test("claims on covered words are not met; claims on the visible window are", () => {
  const tree = coveredTree();
  const read = readTreeClaims(tree, { claims: ["Page 2 of 5", "Emma's story: Confusing lab results"] });
  assert.equal(read.met, false);
  assert.equal(read.seen.size, 0);
  assert.ok(readTreeClaims(tree, { claims: ["Records", "View all Vaccines"] }).met);
});

test("covered words are not read as covered by a sheet: they are in no picture at all", () => {
  const tree = coveredTree();
  tree.surfaces = [{ role: "sheet", title: "Share" }];
  tree.nodes.push(node("n4", "Copy", { role: "button", actions: ["tap"], surface: 0 }));
  const read = readTreeClaims(tree, { claims: ["Page 2 of 5"] });
  assert.equal(read.covered.size, 0);
  assert.equal(read.seen.size, 0);
});

test("the state signature leaves covered words out, so an auto-advancing carousel underneath is no new state", () => {
  const one = coveredTree();
  const two = coveredTree();
  two.nodes[0].label = "Page 3 of 5";
  assert.equal(stateSignature(one), stateSignature(two));
});

test("a covered control cannot be pressed or name an origin, and the miss line says why", () => {
  const tree = coveredTree();
  const found = findTarget(tree, { name: "Emma's story: Confusing lab results" });
  assert.equal(found.error?.kind, "missing");
  assert.match(matchesNote(tree, { name: "Emma's story: Confusing lab results" }), /covered by a higher opaque window/);
  const { origins, misses } = treeOrigins(tree, [{ to: "story", origin: "Emma's story: Confusing lab results" }], { frame: { w: 402, h: 874 } });
  assert.equal(origins.length, 0);
  assert.equal(misses.length, 1);
  assert.equal(findTarget(tree, { name: "View all Vaccines" }).node?.id, "n3");
});

test("checkTree refuses a covered that is not a boolean", () => {
  const tree = coveredTree();
  tree.nodes[0].covered = "yes";
  assert.deepEqual(checkTree(tree), ["node n0 has a covered that is not true or false"]);
});

/* ------------------------------------------------------------------ covered windows: the XCUITest snapshot */

const frame = (x, y, w, h) => ({ x, y, w, h });
const text = (label, y) => ({ type: "staticText", label, frame: frame(16, y, 300, 40), enabled: true, selected: false, focused: false });
/** The application as XCUITest reports it on a signed-out app opened at a pinned route: the app's window (an onboarding
    carousel), the canvas's window over it (the route), and the 1x1 marks window. */
const snapshot = ({ tagged = true } = {}) => ({
  type: "application",
  label: "App",
  frame: frame(0, 0, 402, 874),
  children: [
    {
      type: "window",
      ...(tagged ? { identifier: COVERED_WINDOW } : {}),
      frame: frame(0, 0, 402, 874),
      children: [
        {
          type: "other",
          frame: frame(0, 0, 402, 874),
          children: [
            text("Managing health\nis hard...", 120),
            { type: "other", label: "Page 2 of 5", frame: frame(150, 700, 100, 20) },
            { type: "button", label: "Emma's story: Confusing lab results", frame: frame(16, 300, 370, 300) },
            { type: "alert", label: "Allow notifications?", frame: frame(40, 300, 320, 200), children: [{ type: "button", label: "Allow", frame: frame(60, 450, 280, 40) }] },
          ],
        },
      ],
    },
    {
      type: "window",
      frame: frame(0, 0, 402, 874),
      children: [{ type: "other", frame: frame(0, 0, 402, 874), children: [text("Records", 60), { type: "button", label: "View all Vaccines", frame: frame(16, 300, 200, 40) }] }],
    },
    { type: "window", frame: frame(0, 0, 1, 1), children: [{ type: "other", identifier: "canvas-pinned", frame: frame(0, 0, 1, 1) }] },
  ],
});

test("treeOf marks every node of a window the app tagged as covered, and only those", () => {
  const tree = treeOf(snapshot());
  assert.deepEqual(checkTree(tree), []);
  const covered = tree.nodes.filter((one) => one.covered).map((one) => one.label);
  assert.deepEqual(covered, ["Managing health\nis hard...", "Page 2 of 5", "Emma's story: Confusing lab results", "Allow"]);
  assert.ok(tree.nodes.filter((one) => !one.covered).every((one) => !("covered" in one)));
});

test("an alert inside a covered window opens no surface over the visible window", () => {
  const tree = treeOf(snapshot());
  assert.deepEqual(tree.surfaces, []);
  assert.deepEqual(surfaceWords(tree), ["Records", "View all Vaccines"]);
  assert.ok(readTreeClaims(tree, { claims: ["Records"], selector: "[data-canvas-pinned]" }).met);
  assert.equal(readTreeClaims(tree, { claims: ["Managing health is hard..."] }).met, false);
});

test("without the app's tag every window reads as before", () => {
  const tree = treeOf(snapshot({ tagged: false }));
  assert.ok(tree.nodes.every((one) => !one.covered));
  assert.equal(tree.surfaces.length, 1);
});
