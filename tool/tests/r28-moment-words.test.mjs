/**
 * Readings of the moment (moment-words.mjs): numbers a page measures anew on every visit never name a state or prove a frame.
 *
 *   node --test tool/tests/r28-moment-words.test.mjs
 *
 * What these tests prove:
 *   - A reading is told from copy: numbers with a unit, decimals, counts against a total, counts of things, times of day, dates
 *     and "x ago" are readings; a period someone picks ("Last 24 hours"), a version, a model number, a step of a wizard and an
 *     amount of money (the app's data) are not.
 *   - A name keeps the words around its readings ("CLS 0.108 Needs improvement" is "CLS Needs improvement"), and a name of
 *     readings alone is empty, so the next name is taken.
 *   - Claims leave out readings and the lines two loads of one state disagreed on; two loads far apart disagree on nothing.
 *   - The claims a frame the explorer made is held to leave out the readings its explorer copy holds, never a hand-written claim.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { momentText, movedLines, steadyClaims, steadyExpect, steadyName } from "../moment-words.mjs";

test("a reading is told from copy", () => {
  const readings = ["0.129", "CLS 0.108 Needs improvement", "TTFB 621 ms Good", "FCP 1.68 s Good", "347 ms", "45%", "Bounce rate 45%", "56 / 669", "669", "1,204", "669 visitors", "12 results", "3 min ago", "Updated just now", "09:41", "Oct 21, 2026", "2026-10-21", "Avg. visit time 2m 14s", "Size 1.2 MB"];
  const copy = ["Cumulative Layout Shift", "Needs improvement", "Last 24 hours", "Last 7 days", "Top 10 pages", "p75 — 75th Percentile", "Step 2 of 3", "iPhone 15", "Version 1.2.3", "v2.1 release", "Plan B2", "GPT-4", "Today", "Add note", "$3", "$12.50", ""];
  for (const line of readings) assert.equal(momentText(line), true, `"${line}" is a reading`);
  for (const line of copy) assert.equal(momentText(line), false, `"${line}" is copy`);
});

test("a name keeps the words around its readings, and one of readings alone gives way", () => {
  assert.equal(steadyName("CLS 0.108 Needs improvement"), "CLS Needs improvement");
  assert.equal(steadyName("CLS 0.129 Needs improvement"), "CLS Needs improvement", "the next visit's reading names the same state");
  assert.equal(steadyName("TTFB 621 ms Good"), "TTFB Good");
  assert.equal(steadyName("INP 360 ms Needs improvement"), "INP Needs improvement");
  assert.equal(steadyName("Bounce rate 45%"), "Bounce rate");
  for (const line of ["347 ms", "0.129", "56 / 669", "669", "669 visitors", "3 min ago"]) assert.equal(steadyName(line), "", `"${line}" names nothing`);
  assert.equal(steadyName("Last 24 hours"), "Last 24 hours", "copy is left as it is");
  assert.equal(steadyName("  Add   note "), "Add note");
});

test("claims leave out readings and the lines two loads disagreed on", () => {
  const lines = ["Cumulative Layout Shift", "0.129", "How much the page moves", "Needs improvement"];
  assert.deepEqual(steadyClaims(lines), ["Cumulative Layout Shift", "How much the page moves", "Needs improvement"]);
  /* A second load measured another value and rated it otherwise: the rating word moved with it. */
  const first = ["Vitals", "Cumulative Layout Shift", "How much the page moves", "0.129", "Needs improvement", "Filter"];
  const second = ["Vitals", "Cumulative Layout Shift", "How much the page moves", "0.094", "Good", "Filter"];
  const moved = new Set(movedLines(first, second));
  assert.deepEqual([...moved].sort(), ["0.094", "0.129", "Good", "Needs improvement"]);
  assert.deepEqual(steadyClaims(first, moved), ["Vitals", "Cumulative Layout Shift", "How much the page moves", "Filter"]);
  /* Two loads of different pages are no second load of one state: nothing is taken from either. */
  assert.deepEqual(movedLines(["Home", "Welcome"], ["Settings", "Profile", "Password"]), []);
  assert.deepEqual(movedLines(first, first), []);
});

test("a frame the explorer made is held to its steady claims, a hand-written claim to all of them", () => {
  const explored = { id: "websites-28db49-performance-cls", expect: ["Cumulative Layout Shift", "0.129"] };
  /* The declaration spreads the explorer's frames: the same claims. */
  assert.deepEqual(steadyExpect({ ...explored }, explored), { expect: ["Cumulative Layout Shift"], dropped: ["0.129"] });
  /* A frame written by hand (no explorer copy) keeps its numbers: its author chose them. */
  assert.deepEqual(steadyExpect({ id: "pricing", expect: ["Plan 2.5 GB", "Pro"] }, undefined), { expect: ["Plan 2.5 GB", "Pro"], dropped: [] });
  /* A claim added by hand to an explored frame is the author's too. */
  assert.deepEqual(steadyExpect({ ...explored, expect: ["Cumulative Layout Shift", "0.129", "Score 98%"] }, explored), { expect: ["Cumulative Layout Shift", "Score 98%"], dropped: ["0.129"] });
  assert.deepEqual(steadyExpect({ id: "plain" }, { id: "plain" }), { expect: [], dropped: [] });
});
