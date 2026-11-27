// @vitest-environment node
import * as React from "react";
import { describe, expect, it, vi } from "vitest";

import { byCanvasOrder, restingScreen } from "../types";
import { listedGroups } from "../canvas-home";

/**
 * One canvas order on the home page and in the canvas switcher: the canvases with an `order` first by it, then the rest A to Z;
 * and the home card's stand-in picture before a cover exists: a page at rest, never a sheet or dialog opened by steps.
 */
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => undefined }) }));
(globalThis as { React?: typeof React }).React = React;
const { switcherOrder } = await import("../canvas-switcher");

const page = (slug: string, title: string, order?: number) => ({ slug, title, address: `/${slug}`, ...(order === undefined ? {} : { order }) });
const row = (slug: string, title: string, order?: number, section: string | null = null) => ({ slug, title, section, frames: 1, order: order ?? null });

describe("one canvas order", () => {
  it("puts canvases with an order first by it, then the rest A to Z", () => {
    const listed = [
      { title: "Trends" },
      { title: "Spend", order: 1 },
      { title: "Budget" },
      { title: "Settings", order: 9 },
      { title: "First run", order: 0 },
      { title: "History", order: 2 },
    ].sort(byCanvasOrder);
    expect(listed.map((one) => one.title)).toEqual(["First run", "Spend", "History", "Settings", "Budget", "Trends"]);
  });

  it("keeps the Design System first", () => {
    expect([{ title: "A", order: 0 }, { title: "Design System", system: true }].sort(byCanvasOrder).map((one) => one.title)).toEqual(["Design System", "A"]);
  });

  it("lists the same order on the home page and in the switcher", () => {
    const canvases = [
      ["trends", "Trends", 3],
      ["history", "History", 2],
      ["spend", "Spend", 1],
      ["first-run", "First run", 0],
      ["zebra", "Zebra exploration", undefined],
      ["apple", "Apple exploration", undefined],
    ] as const;
    const home = listedGroups(canvases.map(([slug, title, order]) => page(slug, title, order))).flatMap((group) => group.cards.map((card) => card.slug));
    const menu = switcherOrder(canvases.map(([slug, title, order]) => row(slug, title, order))).map((one) => one.slug);
    expect(home).toEqual(["first-run", "spend", "history", "trends", "apple", "zebra"]);
    expect(menu).toEqual(home);
  });

  it("leaves the home page's A to Z and areas as they were for canvases without an order", () => {
    const many = Array.from({ length: 10 }, (_, index) => page(`p${index}`, `Page ${String.fromCharCode(74 - index)}`));
    const plain = listedGroups(many);
    expect(plain.flatMap((group) => group.cards.map((card) => card.title))).toEqual([...many].map((one) => one.title).sort());
    const withOrder = listedGroups([page("first-run", "First run", 0), ...many]);
    expect(withOrder[0]).toEqual({ area: null, cards: [{ slug: "first-run", title: "First run", address: "/first-run", name: "First run" }] });
    expect(withOrder.slice(1)).toEqual(plain);
  });

  it("keeps the switcher's sections together, the canvases without one first", () => {
    const menu = switcherOrder([row("b", "B", 2, "Money"), row("a", "A", 1, "Trips"), row("c", "C", 3, "Money"), row("d", "D", undefined, null)]);
    expect(menu.map((one) => one.slug)).toEqual(["d", "a", "b", "c"]);
  });
});

describe("the home card before its first cover", () => {
  const screen = (id: string, extra: Record<string, unknown> = {}) => ({ id, ...extra });
  const all = () => true;

  it("is the first screen of the first section that is a page at rest", () => {
    const sheet = screen("spend-sheet", { steps: [{ click: "Add" }] });
    expect(restingScreen([[sheet, screen("spend")], [screen("other")]], all)?.id).toBe("spend");
  });

  it("looks in later sections when the first holds only sheets and dialogs, and takes a sheet only when nothing else exists", () => {
    expect(restingScreen([[screen("dialog", { steps: [{ click: "Open" }] })], [screen("page")]], all)?.id).toBe("page");
    expect(restingScreen([[screen("dialog", { steps: [{ click: "Open" }] })]], all)?.id).toBe("dialog");
  });

  it("skips screens with no picture and explanation panels", () => {
    expect(restingScreen([[screen("why", { explain: "x" }), screen("unpictured"), screen("page")]], (id) => id !== "unpictured")?.id).toBe("page");
    expect(restingScreen([[screen("unpictured")]], () => false)).toBeNull();
  });
});
