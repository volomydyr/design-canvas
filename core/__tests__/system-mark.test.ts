import { describe, expect, it } from "vitest";

import { layoutSystem, type SystemManifestSet } from "../system";

/** Cards only: no set on the Design System carries a mark, and a row is as tall as its cards. */
describe("the Design System's cards", () => {
  const set = (id: string): SystemManifestSet => ({
    id,
    name: id,
    level: "atoms",
    group: "Actions",
    source: `components/${id}.tsx`,
    blocks: [{ id: "b", title: "Variants", rows: [{ id: "r", label: "Default" }], columns: [{ id: "c", label: "Rest" }], cells: { "b/r/c": { w: 44, h: 44, hash: "x" } } }],
  });

  it("lays out a set without any mark, even from an older manifest that still carries one", () => {
    const old = { ...set("button"), copies: { count: 12, fileCount: 5, files: [] }, alike: { kind: "button", of: "button", ofName: "Button" } };
    const [button] = layoutSystem({ builtAt: "x", sets: [old as SystemManifestSet, set("icon-button")] }).sections[0].sets;
    expect(Object.keys(button).sort()).toEqual(["blocks", "card", "id", "name", "settings", "source", "titleBox"]);
  });

  it("keeps no room under a card", () => {
    const section = layoutSystem({ builtAt: "x", sets: [set("button")] }).sections[0];
    const card = section.sets[0].card;
    expect(section.panel.y + section.panel.h).toBeGreaterThanOrEqual(card.y + card.h);
    const plain = layoutSystem({ builtAt: "x", sets: [set("button")] }).sections[0].panel.h;
    const old = layoutSystem({ builtAt: "x", sets: [{ ...set("button"), copies: { count: 3, fileCount: 1, files: [] } } as SystemManifestSet] }).sections[0].panel.h;
    expect(old).toBe(plain);
  });
});
