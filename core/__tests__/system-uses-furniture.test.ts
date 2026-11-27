// @vitest-environment node
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";

import { shotsRoute } from "../shots-route";
import type { SystemManifest } from "../system";
import type { CanvasDeclaration } from "../types";

/**
 * A part that sits in the same place on most of a canvas's pictures (a phone app's tab bar) is furniture and never the reason a
 * page is shown, but when it is never anything else it is still shown where it is drawn, so its card keeps "Where It's Used".
 * A part some picture draws in a place of its own keeps those uses only; a part no picture draws has none.
 */
const roots: string[] = [];
afterAll(() => roots.forEach((root) => rmSync(root, { recursive: true, force: true })));

function project() {
  const root = mkdtempSync(path.join(tmpdir(), "canvas-uses-furniture-"));
  roots.push(root);
  const canvasDir = path.join(root, "design-canvas");
  const manifest: SystemManifest = {
    builtAt: "x",
    device: "phone",
    sets: ["tab-bar", "card", "unused", "hidden-page"].map((id) => ({ id, name: id, group: "Other", source: `Views/${id}.swift`, blocks: [] })) as SystemManifest["sets"],
  };
  mkdirSync(path.join(canvasDir, "shots", "_system"), { recursive: true });
  writeFileSync(path.join(canvasDir, "shots", "_system", "manifest.json"), JSON.stringify(manifest));
  const bar = { x: 0, y: 2300, w: 1206, h: 300 };
  const shots = [0, 1, 2, 3].map((n) => ({
    screenId: `s${n}`,
    url: `/home?state=${n}`,
    file: `s${n}.webp`,
    w: 1206,
    h: 2622,
    hash: `h${n}`,
    parts: { "tab-bar": [bar], "hidden-page": [{ x: 0, y: 186, w: 1206, h: 2334 }], ...(n === 0 ? { card: [{ x: 60, y: 400 + n, w: 1086, h: 600 }] } : {}), ...(n === 1 ? { card: [{ x: 60, y: 900, w: 1086, h: 600 }] } : {}) },
  }));
  mkdirSync(path.join(canvasDir, "shots", "home"), { recursive: true });
  writeFileSync(path.join(canvasDir, "shots", "home", "manifest.json"), JSON.stringify({ shots }));
  const home = {
    title: "Home",
    flows: [{ id: "f", label: "Home", screens: shots.map((shot) => ({ id: shot.screenId, label: `Home ${shot.screenId}`, route: shot.url })) }],
  } as unknown as CanvasDeclaration;
  const system = { title: "Design System", system: true, flows: [] } as unknown as CanvasDeclaration;
  return shotsRoute({ home, "design-system": system }, { canvasDir: () => canvasDir, hidden: () => false });
}

describe("where a part is used, on a phone app's canvas", () => {
  it("shows a part that is only ever furniture on the screens that draw it", async () => {
    const route = project();
    const served = (await (await route.GET(new Request("http://localhost/api/design-canvas/shots?canvas=design-system&system=1"))).json()) as SystemManifest;
    const uses = served.uses ?? {};
    expect(uses["tab-bar"]?.length).toBeGreaterThan(0);
    expect(uses["tab-bar"]?.[0]).toMatchObject({ canvas: "home", boxes: [{ x: 0, y: 2300, w: 1206, h: 300 }] });
    expect(uses.card?.map((use) => use.screenId).sort()).toEqual(["s0"]);
    expect(uses.unused).toBeUndefined();
    /* Reported at the screen's size on every picture: content of a tab not shown looks the same, so it is no use. */
    expect(uses["hidden-page"]).toBeUndefined();
  });
});
