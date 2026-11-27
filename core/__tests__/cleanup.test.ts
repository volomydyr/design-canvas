import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterAll, describe, expect, it } from "vitest";

import { CLEANUP_METRICS, layoutCleanup, tokenColor, type CleanupFile, type CleanupItem } from "../cleanup";
import { shotsRoute } from "../shots-route";
import type { CanvasDeclaration } from "../types";

/** Requests come from the canvas page, which a browser marks same-origin; a test that means another sender says so. */
const Request = class extends globalThis.Request {
  constructor(input: RequestInfo | URL, init: RequestInit = {}) {
    const headers = new Headers(init.headers);
    if (!headers.has("sec-fetch-site")) headers.set("sec-fetch-site", "same-origin");
    super(input, { ...init, headers });
  }
};


const item = (id: string, kind: CleanupItem["kind"], pictures: Array<{ w: number; h: number }>, title = `Item ${id}`): CleanupItem => ({
  id,
  kind,
  title,
  suggestion: "Do the one thing",
  pictures: pictures.map((one, at) => ({ src: `_cleanup/${id}-${at}.png`, caption: `screen-${at}`, ...one })),
  screens: [],
  files: [],
});
type Box = { x: number; y: number; w: number; h: number };
const overlap = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** One section per kind, in cleaning order, cards that never overlap, each picture's caption the width of its slot. */
describe("the Cleanup tab's layout", () => {
  const file = {
    items: [
      item("u1", "unused", [{ w: 300, h: 120 }]),
      item("c1", "copies", [{ w: 40, h: 32 }, { w: 40, h: 32 }, { w: 40, h: 32 }]),
      item("c2", "copies", [{ w: 600, h: 400 }]),
      item("n1", "names", [], "Two parts are called Panel"),
    ],
  };
  const laid = layoutCleanup(file);

  it("puts the hand-drawn copies first and drops a kind with no items", () => {
    expect(laid.sections.map((one) => one.kind)).toEqual(["copies", "names", "unused"]);
  });

  it("never lets two cards, or two sections, overlap", () => {
    const cards = laid.sections.flatMap((one) => one.items.map((laidItem) => laidItem.card));
    for (const [at, a] of cards.entries()) for (const b of cards.slice(at + 1)) expect(overlap(a, b)).toBe(false);
    for (const [at, a] of laid.sections.entries()) for (const b of laid.sections.slice(at + 1)) expect(overlap(a.panel, b.panel)).toBe(false);
  });

  it("gives a small crop a slot its caption reads in, and the next picture starts after it", () => {
    const [first, second] = laid.sections[0].items[0].pictures;
    expect(first.captionBox.w).toBe(CLEANUP_METRICS.minSlot);
    expect(second.box.x).toBeGreaterThanOrEqual(first.captionBox.x + first.captionBox.w);
  });

  it("keeps the place of a part that has no picture, so its card is never empty", () => {
    const names = laid.sections.find((one) => one.kind === "names")!.items[0];
    expect(names.pictures).toHaveLength(1);
    expect(names.pictures[0].picture).toBeNull();
  });

  it("draws nothing when the audit found nothing", () => {
    expect(layoutCleanup({ items: [] }).sections).toEqual([]);
    expect(layoutCleanup(null).box.w).toBe(0);
  });

  it("keeps room in the title row for Where it's used only on an item some screen shows", () => {
    const long = item("c3", "copies", [{ w: 40, h: 32 }], "A".repeat(60));
    const plain = layoutCleanup({ items: [long] }).sections[0].items[0].card.w;
    const use = { canvas: "media", canvasTitle: "Media", screenId: "picked", label: "Picked", hash: "h", w: 100, h: 100, boxes: [] };
    const withUses = layoutCleanup({ items: [long], uses: { c3: [use] } }).sections[0].items[0].card.w;
    expect(withUses - plain).toBe(CLEANUP_METRICS.usesRoom);
  });
});

/** Where an item is seen, served with the items: copies on the screens they were cut from, parts on their parts' screens. */
describe("the Cleanup tab's Where it's used", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "cleanup-uses-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const screen = (id: string, route: string) => ({ id, label: `Screen ${id}`, note: "One screen", route, kind: "Media" });
  const media: CanvasDeclaration = {
    title: "Media",
    note: "Media.",
    viewport: { w: 1440, h: 900 },
    frameScale: 0.8,
    flows: [{ id: "tour", title: "Tour", note: "A tour.", screens: [screen("picked", "/media/picked"), screen("tray", "/media/tray"), screen("tray-full", "/media/tray?full=1"), screen("search", "/search")], edges: [] }],
  };
  const box = (x: number) => ({ x, y: 10, w: 40, h: 32 });
  const shot = (screenId: string, url: string, parts: Record<string, ReturnType<typeof box>[]>) => ({ screenId, url, file: `${screenId}.png`, hash: `${screenId}-hash`, w: 1440, h: 900, parts });
  mkdirSync(path.join(dir, "shots", "media"), { recursive: true });
  writeFileSync(
    path.join(dir, "shots", "media", "manifest.json"),
    JSON.stringify({
      contract: "1",
      capturedAt: "",
      viewport: { w: 1440, h: 900 },
      shots: [
        shot("picked", "/media/picked", { panel: [box(10)] }),
        shot("tray", "/media/tray", { "panel-2": [box(20)] }),
        shot("tray-full", "/media/tray?full=1", { panel: [box(30)] }),
        shot("search", "/search", { "panel-2": [box(40)] }),
      ],
    }),
  );
  const items = [
    { ...item("copies-1", "copies", []), screens: [{ canvas: "media", screenId: "tray", boxes: [box(1), box(2)] }, { canvas: "media", screenId: "tray-full", boxes: [box(3)] }, { canvas: "media", screenId: "picked", boxes: [box(4)] }] },
    { ...item("names-1", "names", []), pictures: [{ src: "a.png", w: 1, h: 1, caption: "a", set: "panel" }, { src: "b.png", w: 1, h: 1, caption: "b", set: "panel-2" }] },
    item("unused-1", "unused", []),
  ];
  mkdirSync(path.join(dir, "generated"), { recursive: true });
  writeFileSync(path.join(dir, "generated", "cleanup.json"), JSON.stringify({ items }));
  const served = async () =>
    (await (await shotsRoute({ media }, { canvasDir: () => dir }).GET(new Request("http://localhost/api/design-canvas/shots?canvas=media&cleanup=1"))).json()) as CleanupFile;

  it("shows copies on the screens they were cut from, outlined, one picture per page", async () => {
    const uses = (await served()).uses ?? {};
    expect(uses["copies-1"].map((one) => [one.screenId, one.boxes.length, one.hash])).toEqual([
      ["tray", 2, "tray-hash"],
      ["picked", 1, "picked-hash"],
    ]);
  });

  it("shows an item about parts on each of its parts' screens in turn, and nothing for a part nothing uses", async () => {
    const uses = (await served()).uses ?? {};
    expect(uses["names-1"].map((one) => one.screenId)).toEqual(["picked", "tray", "tray-full"]);
    expect(uses["unused-1"]).toBeUndefined();
  });
});

/** Every tile at one shared scale, its true size: a small control stays small beside a large picture, never fitted to a tile. */
describe("the Cleanup tab's true sizes", () => {
  const instance = (w: number, h: number) => ({ canvas: "c", screenId: "s", label: "s", hash: "h", w: 402, h: 874, box: { x: 10, y: 10, w, h } });
  const file: CleanupFile = {
    items: [item("c1", "copies", []), item("u1", "unused", [{ w: 382, h: 736 }])],
    instances: { c1: [instance(44, 44), instance(46, 44)] },
  };
  const laid = layoutCleanup(file);
  it("draws each copy at its own size and a large part at its own size", () => {
    const copies = laid.sections.find((one) => one.kind === "copies")!.items[0].pictures;
    expect(copies.map((one) => [one.box.w, one.box.h])).toEqual([
      [44 + CLEANUP_METRICS.cropPad * 2, 44 + CLEANUP_METRICS.cropPad * 2],
      [46 + CLEANUP_METRICS.cropPad * 2, 44 + CLEANUP_METRICS.cropPad * 2],
    ]);
    const part = laid.sections.find((one) => one.kind === "unused")!.items[0].pictures[0];
    expect([part.box.w, part.box.h]).toEqual([382, 736]);
  });
});

/** Design token items are drawn: their own section, each token from its value with its name under it, never a file. */
describe("the Cleanup tab's design tokens", () => {
  const tokens = (id: string, list: Array<{ name: string; value: string }>, uses: Array<{ value: string }> = []): CleanupItem => ({ ...item(id, "tokens", []), tokens: list, uses });
  const file: CleanupFile = {
    items: [
      item("u1", "unused", [{ w: 100, h: 40 }]),
      tokens("t1", [{ name: "neutral50", value: "Color(red: 0.96, green: 0.93, blue: 0.92)" }, { name: "peach50", value: "#F5EDEA" }]),
      tokens("t2", [{ name: "--zen-gap", value: ".75rem" }]),
      tokens("t3", [], [{ value: "Color.black.opacity(0.1)" }, { value: "rgba(25, 88, 193, 0.1)" }]),
    ],
  };
  const laid = layoutCleanup(file);
  it("draws every item the file holds, the tokens in their own section", () => {
    expect(laid.sections.map((one) => one.title)).toEqual(["Parts Nothing Uses", "Design Tokens"]);
    expect(laid.sections.flatMap((one) => one.items).length).toBe(file.items.length);
  });
  it("draws a color as a swatch and any other value written out, each named under it", () => {
    const [colors, gap, loose] = laid.sections[1].items;
    expect(colors.pictures.map((one) => [one.token?.color, one.caption])).toEqual([
      ["rgba(245, 237, 235, 1)", "neutral50"],
      ["rgba(245, 237, 234, 1)", "peach50"],
    ]);
    expect(gap.pictures[0].token).toEqual({ value: ".75rem", color: null });
    expect(loose.pictures.map((one) => one.token?.color)).toEqual(["rgba(0, 0, 0, 0.1)", "rgba(25, 88, 193, 0.1)"]);
  });
  it("reads SwiftUI colors in fractions of 255 and leaves a token's name as no color", () => {
    expect(tokenColor("Color(red: 154/255, green: 76/255, blue: 42/255, opacity: 0.12)")).toBe("rgba(154, 76, 42, 0.12)");
    expect(tokenColor("DesignTokens.red600")).toBeNull();
  });
});
