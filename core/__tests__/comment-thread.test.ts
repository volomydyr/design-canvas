/**
 * A long thread in one note's box: its question and answer in the order they happened, and one rule for what the box offers to
 * answer, which the box, its Send, the review row and the hand-off all read (`offerOf`).
 */
import * as React from "react";
import { describe, expect, it } from "vitest";

import type { CanvasComment } from "../types";

(globalThis as { React?: typeof React }).React = React;

const { exchangesOf, boxCap } = await import("../canvas-comments");
const { offerOf, asking, choosing, replyOf } = await import("../note-state.mjs");
const { offeredIn, replyPrompt } = await import("../handoff");

const at = (minute: number) => new Date(Date.UTC(2026, 10, 1, 8, minute)).toISOString();
const base = { id: "c1", kind: "note", screenId: "home", region: { xPct: 1, yPct: 1, wPct: 10, hPct: 10 }, note: "The heading feels crowded", createdAt: at(0), handedOffAt: at(5) } as unknown as CanvasComment;

/** An answer with options, the reviewer's own words on it, then a newer question with options, asked while the note is not worked. */
const thread = (overrides: Partial<CanvasComment> = {}) =>
  ({
    ...base,
    consumedAt: null,
    answer: { text: "Earlier answer", at: at(2), options: ["One", "Two", "Three"], reply: { option: null, text: "Move it lower", at: at(3) } },
    question: { text: "Newer question", at: at(4), options: ["A", "B", "C"] },
    ...overrides,
  }) as CanvasComment;

describe("the order of a note's exchanges", () => {
  it("oldest first: an earlier answer is drawn above a newer question, whatever the record holds first", () => {
    expect(exchangesOf(thread()).map((one) => one.kind)).toEqual(["answer", "question"]);
    expect(exchangesOf(thread({ answer: { text: "Later answer", at: at(9) } })).map((one) => one.kind)).toEqual(["question", "answer"]);
  });
  it("a box with one of them, or none, holds only that", () => {
    expect(exchangesOf({ question: null, answer: { text: "Only", at: at(1) } }).map((one) => one.kind)).toEqual(["answer"]);
    expect(exchangesOf({ question: null, answer: null })).toEqual([]);
  });
});

describe("one rule for what the box offers to answer", () => {
  it("a newer question after an answer the reviewer already answered: the question waits, and only its own answer counts", () => {
    const record = thread();
    expect(offerOf(record)).toMatchObject({ kind: "question", waiting: true });
    expect(asking(record)).toBe(true);
    expect(choosing(record)).toBe(false);
    /* The earlier answer's reply is never read as the question's: the Send path compared against it and refused. */
    expect(replyOf(record)).toBeNull();
    expect(offeredIn(record)).toBe(record.question);
  });
  it("answered: the question's own reply, and the hand-off reads the question, never the earlier answer", () => {
    const record = thread({ question: { text: "Newer question", at: at(4), options: ["A", "B", "C"], reply: { option: 2, text: null, at: at(6) } } });
    expect(offerOf(record)).toMatchObject({ kind: "question", waiting: false });
    expect(replyOf(record)?.option).toBe(2);
    expect(replyPrompt({ canvas: "sample", comment: record })).toContain("Newer question");
    expect(replyPrompt({ canvas: "sample", comment: record })).not.toContain("Earlier answer");
  });
  it("worked with the question left open: the box asks nothing, so it can be approved", () => {
    const record = thread({ consumedAt: at(7), answer: { text: "Earlier answer", at: at(2) } });
    expect(offerOf(record)).toBeNull();
    expect(asking(record)).toBe(false);
  });
  it("worked with options not yet picked: the answer's options wait", () => {
    const record = { ...base, consumedAt: at(7), answer: { text: "Pick one", at: at(6), options: ["One", "Two"] } } as CanvasComment;
    expect(offerOf(record)).toMatchObject({ kind: "answer", waiting: true });
    expect(choosing(record)).toBe(true);
  });
});

describe("the box's height", () => {
  it("is two thirds of the window, never more than the room on screen between its margins, never below a small floor", () => {
    expect(boxCap({ top: 60, bottom: 840 }, 900)).toBe(600);
    expect(boxCap({ top: 60, bottom: 840 }, 1400)).toBe(780 - 48);
    expect(boxCap({ top: 100, bottom: 200 }, 900)).toBe(160);
  });
});
