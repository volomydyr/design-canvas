// @vitest-environment node
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";

import { shotsRoute } from "../shots-route";
import { layoutSystem, type SystemManifest } from "../system";
import type { CanvasDeclaration } from "../types";

/**
 * A held set with no picture left: the shots route serves, beside the manifest, the newest note on its card and that note's own
 * saved picture, and serves that picture only; the layout draws the card on it. A held set that still has pictures, or one with
 * no note picture, gets none.
 */
const roots: string[] = [];
afterAll(() => roots.forEach((root) => rmSync(root, { recursive: true, force: true })));

/** The first 24 bytes of a PNG: its signature and the IHDR chunk's width and height, which is all the route reads. */
const png = (w: number, h: number) => {
  const bytes = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(bytes, 0);
  bytes.writeUInt32BE(13, 8);
  bytes.write("IHDR", 12, "ascii");
  bytes.writeUInt32BE(w, 16);
  bytes.writeUInt32BE(h, 20);
  return bytes;
};

const blocks = (cells: Record<string, { w: number; h: number; hash: string }>) => [
  { id: "b", title: "States", rows: [{ id: "r", label: "Default" }], columns: [{ id: "c", label: "Default" }], cells },
];

function project() {
  const root = mkdtempSync(path.join(tmpdir(), "canvas-held-note-"));
  roots.push(root);
  const canvasDir = path.join(root, "design-canvas");
  const manifest: SystemManifest = {
    builtAt: "x",
    sets: [
      { id: "sheet", name: "Sheet", group: "Dialogs and sheets", source: "components/ui/sheet.tsx", held: true, blocks: blocks({}) },
      { id: "badge", name: "Badge", group: "Badges", source: "components/ui/badge.tsx", held: true, blocks: blocks({ "b/r/c": { w: 40, h: 20, hash: "h" } }) },
      { id: "empty", name: "Empty", group: "Other", source: "components/ui/empty.tsx", held: true, blocks: blocks({}) },
    ],
  };
  mkdirSync(path.join(canvasDir, "shots", "_system"), { recursive: true });
  writeFileSync(path.join(canvasDir, "shots", "_system", "manifest.json"), JSON.stringify(manifest));
  mkdirSync(path.join(canvasDir, "comments", "design-system"), { recursive: true });
  const note = (id: string, screenId: string, createdAt: string) => ({
    id,
    flowId: "system",
    screenId,
    label: screenId,
    route: "",
    state: null,
    region: { xPct: 0, yPct: 0, wPct: 10, hPct: 10 },
    image: `design-canvas/comments/design-system/${id}.png`,
    note: "Too wide",
    createdAt,
  });
  writeFileSync(
    path.join(canvasDir, "comments", "design-system.json"),
    JSON.stringify({
      comments: [
        note("c1", "system:sheet", "2026-01-01T00:00:00.000Z"),
        note("c2", "system:sheet", "2026-01-02T00:00:00.000Z"),
        note("c3", "system:badge", "2026-01-02T00:00:00.000Z"),
      ],
    }),
  );
  writeFileSync(path.join(canvasDir, "comments", "design-system", "c1.png"), png(300, 100));
  writeFileSync(path.join(canvasDir, "comments", "design-system", "c2.png"), png(640, 360));
  writeFileSync(path.join(canvasDir, "comments", "design-system", "c3.png"), png(80, 40));
  const declaration = { title: "Design System", system: true, flows: [] } as unknown as CanvasDeclaration;
  return shotsRoute({ "design-system": declaration }, { canvasDir: () => canvasDir, hidden: () => false });
}

const get = (route: ReturnType<typeof shotsRoute>, query: string) =>
  route.GET(new Request(`http://localhost/api/design-canvas/shots?canvas=design-system&${query}`));

describe("a held set with no picture left", () => {
  it("comes with its newest note's saved picture, and the layout draws its card on it at the card's size", async () => {
    const route = project();
    const manifest = (await (await get(route, "system=1")).json()) as SystemManifest;
    const byId = Object.fromEntries(manifest.sets.map((set) => [set.id, set]));
    expect(byId.sheet.note).toMatchObject({ id: "c2", w: 640, h: 360 });
    expect(byId.sheet.note?.hash).toMatch(/^[0-9a-f]{12}$/);
    /* Still pictured: drawn from its own cells. No note at all: nothing to draw it on. */
    expect(byId.badge.note).toBeUndefined();
    expect(byId.empty.note).toBeUndefined();
    const sets = layoutSystem(manifest).sections.flatMap((section) => section.sets);
    expect(sets.map((set) => set.id).sort()).toEqual(["badge", "sheet"]);
    const sheet = sets.find((set) => set.id === "sheet")!;
    expect({ w: sheet.card.w, h: sheet.card.h }).toEqual({ w: 320, h: 180 });
  });

  it("serves that one picture, and no other comment's", async () => {
    const route = project();
    const served = await get(route, "system=sheet&note=c2");
    expect(served.status).toBe(200);
    expect(served.headers.get("content-type")).toBe("image/png");
    expect(Buffer.from(await served.arrayBuffer()).readUInt32BE(16)).toBe(640);
    expect((await get(route, "system=sheet&note=c1")).status).toBe(404);
    expect((await get(route, "system=badge&note=c3")).status).toBe(404);
    expect((await get(route, "system=sheet&note=..%2Fdesign-system")).status).toBe(404);
  });
});
