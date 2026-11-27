import { describe, expect, it } from "vitest";

import { findInText, fold } from "../search";

/**
 * Find on the canvas, the matching. As in a browser's find: the query is found as one run of
 * text, wherever it starts; case and accents never matter; white space matches white space; every place it appears is a
 * match of its own, and the offsets point at the letters drawn, so the highlight sits behind exactly them.
 */

const words = (text: string, query: string) => findInText(text, query).map(([start, end]) => text.slice(start, end));

describe("findInText", () => {
  it("finds every place the query appears, as the letters drawn", () => {
    expect(words("Items: none yet", "item")).toEqual(["Item"]);
    expect(words("Edit item, then items", "item")).toEqual(["item", "item"]);
    expect(findInText("Edit item", "item")).toEqual([[5, 9]]);
  });

  it("finds part of a word", () => {
    expect(words("Sign in: wrong password", "pass")).toEqual(["pass"]);
  });

  it("finds the query as one run, never its words apart", () => {
    expect(words("Items page", "items page")).toEqual(["Items page"]);
    expect(words("Page of items", "items page")).toEqual([]);
  });

  it("ignores case and accents, both ways, and keeps the original letters", () => {
    expect(words("Café menu", "CAFE")).toEqual(["Café"]);
    expect(words("Cafe menu", "café")).toEqual(["Cafe"]);
    expect(words("Café menu", "cafe")).toEqual(["Café"]);
    expect(fold("Ça Été")).toBe("ca ete");
  });

  it("matches a run of white space with any run of white space", () => {
    expect(words("Compact   rows", "compact rows")).toEqual(["Compact   rows"]);
    expect(words("Compact rows", "compact    rows")).toEqual(["Compact rows"]);
  });

  it("does not run across a break between two pieces of text", () => {
    expect(words("Items\u0000page", "items page")).toEqual([]);
  });

  it("finds nothing for an empty or blank query", () => {
    expect(findInText("Items", "")).toEqual([]);
    expect(findInText("Items", "   ")).toEqual([]);
  });

  it("does not overlap matches", () => {
    expect(findInText("aaaa", "aa")).toEqual([[0, 2], [2, 4]]);
  });
});
