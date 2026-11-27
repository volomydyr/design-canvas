import { describe, expect, it } from "vitest";

import { layoutExplorations } from "../graph-layout";
import { remarkRoom, remarkTiles, STICKY_TOP, stickyHeight, TILE_LABEL } from "../remarks-layout";
import type { CanvasDeclaration, CanvasEvidence, CanvasScreen } from "../types";

const shot = (id: string): CanvasScreen => ({ id, label: id, note: id, route: `/${id}`, redesigns: null });

function declaration(screens: CanvasScreen[]): CanvasDeclaration {
  return {
    title: "Test",
    note: "Test",
    viewport: { w: 1440, h: 900 },
    frameScale: 1,
    flows: [{ id: "today", title: "Today", screens: [{ id: "today-page", label: "Today", note: "Today", route: "/x" }], edges: [] }],
    explorations: [{ id: "panel", surface: "Panel", title: "Q", note: "N", original: "today-page", screens }],
  } as unknown as CanvasDeclaration;
}

/**
 * The remarks beside a frame: its sticky note on top, the real screenshots under it, named and highlighted on the part
 * that matters, all in room the layout keeps free around the frame it belongs to.
 */
describe("remarks beside a frame", () => {
  const wide = (file: string): CanvasEvidence => ({ file, name: "Acme", w: 1600, h: 900 });
  const phone = (file: string): CanvasEvidence => ({ file, name: "Our Phone App", w: 600, h: 1304 });
  const W = 1152;
  const H = 720;

  it("takes no room when a frame has no remarks", () => {
    expect(remarkRoom({}, W, H)).toBe(0);
  });

  it("puts the screenshots to the right of the frame, under the note", () => {
    const sticky = "Every trip that starts is one draft";
    const tiles = remarkTiles({ sticky, evidence: [wide("a.jpg")] }, W, H);
    expect(tiles[0].x).toBeGreaterThan(W);
    expect(tiles[0].y - TILE_LABEL).toBeGreaterThanOrEqual(STICKY_TOP + stickyHeight(sticky));
  });

  it("never hangs a screenshot below the frame, starting a new column instead", () => {
    const tiles = remarkTiles({ sticky: "A note", evidence: [wide("a.jpg"), wide("b.jpg"), phone("c.jpg")] }, W, H);
    for (const tile of tiles) expect(tile.y + tile.h).toBeLessThanOrEqual(H);
    expect(new Set(tiles.map((tile) => tile.x)).size).toBeGreaterThan(1);
  });

  it("reserves room for every column it draws, so the next frame never covers one", () => {
    const one = { sticky: "A note", evidence: [wide("a.jpg"), wide("b.jpg"), wide("c.jpg")] };
    const right = Math.max(...remarkTiles(one, W, H).map((tile) => tile.x + tile.w));
    expect(W + remarkRoom(one, W, H)).toBeGreaterThan(right);
  });

  it("widens the column of a frame that carries evidence", () => {
    const plain = layoutExplorations(declaration([shot("page"), { ...shot("next"), under: "page" }]));
    const proved = layoutExplorations(
      declaration([{ ...shot("page"), evidence: [wide("a.jpg")] }, { ...shot("next"), under: "page" }]),
    );
    const x = (layout: typeof plain, id: string) => layout.groups[0].nodes.find((node) => node.screen.id === id)!.x;
    expect(proved.problems).toEqual([]);
    expect(x(proved, "next") - x(proved, "page")).toBeGreaterThan(x(plain, "next") - x(plain, "page"));
  });
});

describe("option numbers", () => {
  const numbers = (screens: CanvasScreen[]) => layoutExplorations(declaration(screens)).groups[0].nodes.map((node) => node.option);

  it("number the options only when there is a choice between them", () => {
    expect(numbers([shot("a"), shot("b")])).toEqual([1, 2]);
    expect(numbers([shot("a"), { ...shot("a-empty"), under: "a" }, shot("b")])).toEqual([1, undefined, 2]);
    expect(numbers([shot("only")])).toEqual([undefined]);
    expect(numbers([shot("only"), { ...shot("only-empty"), under: "only" }])).toEqual([undefined, undefined]);
  });
});
