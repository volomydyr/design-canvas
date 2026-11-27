import { describe, expect, it } from "vitest";

import { fitPicture, layoutSystem, systemCellKey, systemProblems, type SystemManifest } from "../system";

/**
 * The Design System tab's layout: component sets grouped by what they do, one list of groups in a fixed order, each set
 * a grid of variants by states, and a combination the part does not have left as an empty spot rather than closing up.
 */
const cell = (w = 100, h = 40) => ({ w, h, hash: "abc" });

const MANIFEST: SystemManifest = {
  builtAt: "2026-10-16T00:00:00.000Z",
  sets: [
    {
      id: "dialog",
      name: "Dialog",
      group: "Dialogs and sheets",
      source: "components/ui/dialog.tsx",
      blocks: [{ id: "states", title: "States", rows: [{ id: "a", label: "A" }], columns: [{ id: "x", label: "X" }], cells: { [systemCellKey("states", "a", "x")]: cell(400, 300) } }],
    },
    {
      id: "button",
      name: "Button",
      group: "Buttons",
      source: "components/ui/button.tsx",
      blocks: [
        {
          id: "variants",
          title: "Variants and states",
          rows: [
            { id: "primary", label: "Primary" },
            { id: "inverse", label: "Inverse", dark: true },
          ],
          columns: [
            { id: "default", label: "Default" },
            { id: "open", label: "Open" },
          ],
          cells: {
            [systemCellKey("variants", "primary", "default")]: cell(120),
            [systemCellKey("variants", "primary", "open")]: cell(120),
            [systemCellKey("variants", "inverse", "default")]: cell(80),
          },
        },
      ],
    },
  ],
};

describe("the design system tab's layout", () => {
  it("draws each group as its own section, one list in the groups' order, a project's own groups next and Other last", () => {
    const one = (id: string, group: string) => ({ ...MANIFEST.sets[1], id, name: id, group });
    const layout = layoutSystem({
      builtAt: "x",
      sets: [one("odd", "Other"), MANIFEST.sets[0], one("mine", "Media"), MANIFEST.sets[1], one("tag", "Badges")],
    });
    /* The dialog is declared before the button, but Buttons read first; Other is last whatever its place. */
    expect(layout.sections.map((section) => section.title)).toEqual(["Buttons", "Badges", "Dialogs and sheets", "Media", "Other"]);
    expect("levels" in layout).toBe(false);
    /* Columns of sections, each panel as wide as its own parts and name, none overlapping, every one inside the box. */
    const panels = layout.sections.map((section) => section.panel);
    for (const panel of panels) {
      expect(panel.x).toBeGreaterThanOrEqual(layout.box.x);
      expect(panel.y).toBeGreaterThanOrEqual(layout.box.y);
      expect(panel.x + panel.w).toBeLessThanOrEqual(layout.box.x + layout.box.w);
      expect(panel.y + panel.h).toBeLessThanOrEqual(layout.box.y + layout.box.h);
    }
    panels.forEach((one, i) =>
      panels.slice(i + 1).forEach((other) => {
        const apart = one.x + one.w <= other.x || other.x + other.w <= one.x || one.y + one.h <= other.y || other.y + other.h <= one.y;
        expect(apart).toBe(true);
      }),
    );
  });

  it("stacks every group as one full-width section, top to bottom in reading order", () => {
    const many = Array.from({ length: 12 }, (_, g) =>
      Array.from({ length: 10 }, (_, n) => ({ ...MANIFEST.sets[1], id: `g${g}-${n}`, name: `G${g}N${n}`, group: `Group ${g}` })),
    ).flat();
    const { sections } = layoutSystem({ builtAt: "x", sets: many });
    expect(new Set(sections.map((section) => section.panel.x)).size).toBe(1);
    expect(new Set(sections.map((section) => section.panel.w)).size).toBe(1);
    sections.slice(1).forEach((section, i) => expect(section.panel.y).toBeGreaterThan(sections[i].panel.y + sections[i].panel.h));
  });

  it("draws a picture at its own ratio, never stretched, from its cell's top left", () => {
    const ratio = (box: { w: number; h: number }) => box.w / box.h;
    for (const [cell, natural] of [
      [{ x: 10, y: 20, w: 812, h: 1073 }, { w: 1624, h: 1772 }],
      [{ x: 0, y: 0, w: 400, h: 100 }, { w: 400, h: 400 }],
      [{ x: 0, y: 0, w: 300, h: 200 }, { w: 600, h: 400 }],
    ] as const) {
      const drawn = fitPicture(cell, natural);
      expect(ratio(drawn)).toBeCloseTo(ratio(natural), 6);
      expect(drawn.w).toBeLessThanOrEqual(cell.w + 1e-9);
      expect(drawn.h).toBeLessThanOrEqual(cell.h + 1e-9);
      expect([drawn.x, drawn.y]).toEqual([cell.x, cell.y]);
    }
    /* When the cell and its picture agree, the picture fills it at true scale. */
    expect(fitPicture({ x: 0, y: 0, w: 300, h: 200 }, { w: 600, h: 400 })).toEqual({ x: 0, y: 0, w: 300, h: 200 });
  });

  it("gives a project with many parts more than six columns, so the whole page is about a page's shape, never a long strip", () => {
    const sets = (n: number) => Array.from({ length: n }, (_, i) => ({ ...MANIFEST.sets[1], id: `p${i}`, name: `P${i}`, group: `Group ${i % 12}` }));
    const big = layoutSystem({ builtAt: "x", sets: sets(240) }).box;
    expect(big.w / big.h).toBeGreaterThan(1);
    const small = layoutSystem({ builtAt: "x", sets: sets(8) });
    const smallBig = layoutSystem({ builtAt: "x", sets: sets(240) });
    /* A small project keeps six columns: its page is narrower than the big one's. */
    expect(small.box.w).toBeLessThan(smallBig.box.w);
  });

  it("lays a set out as a grid: states named once along the top, variants named once down the left, None where a state is missing", () => {
    const set = layoutSystem(MANIFEST).sections[0].sets[0];
    const block = set.blocks[0];
    expect(block.title).toBeNull();
    expect(block.columns.map((one) => one.text)).toEqual(["Default", "Open"]);
    expect(block.rows.map((one) => one.text)).toEqual(["Primary", "Inverse"]);
    expect(block.cells).toHaveLength(3);
    expect(block.nones).toEqual([]);
    expect(block.cells.find((one) => one.key === "variants/inverse/default")?.dark).toBe(true);
    /* A label column: each variant's name at the sheet's left, level with its cells, which start right of the column. */
    const name = block.rows[1].box;
    const narrow = block.cells.find((one) => one.key === "variants/inverse/default")!.box;
    const wide = block.cells.find((one) => one.key === "variants/primary/default")!.box;
    expect(narrow.x).toBe(wide.x);
    expect(name.x + name.w).toBeLessThan(narrow.x);
    expect(name.y).toBeLessThanOrEqual(narrow.y);
    expect(name.y + name.h).toBeGreaterThanOrEqual(narrow.y + narrow.h);
    /* Each state's name sits over its own column. */
    expect(block.columns[0].box.x).toBe(wide.x);
    /* A hairline between rows, never above the first. */
    expect(block.rows[0].rule).toBeNull();
    expect(block.rows[1].rule!.y).toBeGreaterThan(wide.y + wide.h);
    /* The state names sit above the first row. */
    expect(block.columns[0].box.y + block.columns[0].box.h).toBeLessThanOrEqual(block.rows[0].box.y);
    /* Everything inside the sheet, its name above it. */
    for (const one of block.cells) expect(one.box.x + one.box.w).toBeLessThanOrEqual(set.card.x + set.card.w);
    expect(set.titleBox.y + set.titleBox.h).toBeLessThanOrEqual(set.card.y);
  });

  it("names neither a lone Default variant nor a lone Default state, and names a lone other one", () => {
    const one = (row: { id: string; label: string }, column: { id: string; label: string }) =>
      layoutSystem({
        builtAt: "x",
        sets: [{ id: "a", name: "A", group: "Cards", source: "a.tsx", blocks: [{ id: "v", title: "V", rows: [row], columns: [column], cells: { [systemCellKey("v", row.id, column.id)]: cell(100, 60) } }] }],
      }).sections[0].sets[0];
    const plain = one({ id: "default", label: "Default" }, { id: "default", label: "Default" });
    expect(plain.blocks[0].columns).toEqual([]);
    expect(plain.blocks[0].rows.map((row) => row.text)).toEqual([null]);
    /* Nothing but the part: the cell starts at the sheet's padding, the sheet holds no words. */
    expect(plain.blocks[0].cells[0].box.x).toBe(plain.card.x + 28);
    expect(plain.blocks[0].cells[0].box.y).toBe(plain.card.y + 24);
    const hovered = one({ id: "inverse", label: "Inverse" }, { id: "hover", label: "Hover" });
    expect(hovered.blocks[0].columns.map((column) => column.text)).toEqual(["Hover"]);
    expect(hovered.blocks[0].rows.map((row) => row.text)).toEqual(["Inverse"]);
  });

  it("draws the design code's sheets first, each token's code and comment under its name", () => {
    const tokens = {
      id: "tokens-colors-theme",
      kind: "tokens" as const,
      name: "Colors: Theme",
      group: "Colors",
      source: "Theme.swift",
      blocks: [
        {
          id: "tokens",
          title: "Tokens",
          rows: [
            { id: "primary", label: "primary", value: "Color(hex: 0xC22222)", note: "#C22222 (primary)" },
            { id: "ink", label: "ink", value: "Color.black.opacity(0.9)" },
          ],
          columns: [
            { id: "default", label: "Default" },
            { id: "dark", label: "Dark" },
          ],
          cells: {
            [systemCellKey("tokens", "primary", "default")]: cell(40, 40),
            [systemCellKey("tokens", "primary", "dark")]: cell(40, 40),
            [systemCellKey("tokens", "ink", "default")]: cell(40, 40),
            [systemCellKey("tokens", "ink", "dark")]: cell(40, 40),
          },
        },
      ],
    };
    const motion = { ...tokens, id: "tokens-motion-theme", name: "Motion: Theme", group: "Motion" };
    const laid = layoutSystem({ builtAt: "x", sets: [...MANIFEST.sets, motion, tokens] });
    expect(laid.sections.map((one) => one.title).slice(0, 2)).toEqual(["Colors", "Motion"]);
    /* Drawn from the tokens' data, not their pictures: a swatch in the color the comment names, its name and value as text. */
    const colors = laid.sections[0].sets[0];
    expect(colors.blocks).toEqual([]);
    const marks = colors.foundation?.marks ?? [];
    expect(marks.some((mark) => mark.t === "box" && mark.fill === "#C22222")).toBe(true);
    expect(marks.filter((mark) => mark.t === "text").map((mark) => (mark.t === "text" ? mark.text : ""))).toEqual(
      expect.arrayContaining(["Base palette", "primary", "#C22222", "ink"]),
    );
    for (const mark of marks) {
      expect(mark.x).toBeGreaterThanOrEqual(colors.card.x);
      expect(mark.y).toBeGreaterThanOrEqual(colors.card.y);
      if (mark.t === "box") expect(mark.x + mark.w).toBeLessThanOrEqual(colors.card.x + colors.card.w);
    }
  });

  it("draws a measured scale with equal values merged into one step, and a type ramp largest first", () => {
    const sheet = (id: string, group: string, rows: { id: string; label: string; value: string }[]) => ({
      id,
      kind: "tokens" as const,
      name: group,
      group,
      source: "Tokens.swift",
      blocks: [{ id: "t", title: "Tokens", rows, columns: [{ id: "default", label: "Default" }], cells: Object.fromEntries(rows.map((row) => [systemCellKey("t", row.id, "default"), cell(40, 40)])) }],
    });
    const laid = layoutSystem({
      builtAt: "x",
      device: "phone",
      sets: [
        sheet("tokens-spacing", "Spacing", [
          { id: "s8", label: "spacing8", value: "8" },
          { id: "s16", label: "spacing16", value: "16" },
          { id: "pad", label: "cardPadding", value: "= spacing16" },
        ]),
        sheet("tokens-type", "Type", [
          { id: "body", label: "body", value: "Font.system(size: 16, weight: .regular)" },
          { id: "title", label: "title", value: "Font.system(size: 24, weight: .bold)" },
        ]),
      ],
    });
    const texts = (title: string) =>
      (laid.sections.find((one) => one.title === title)?.sets[0].foundation?.marks ?? []).flatMap((mark) => (mark.t === "text" ? [mark.text] : []));
    expect(texts("Spacing")).toEqual(["8 pt", "spacing8", "16 pt", "spacing16, cardPadding"]);
    const ramp = texts("Type");
    expect(ramp.indexOf("title")).toBeLessThan(ramp.indexOf("body"));
  });

  it("says what a part built from the code does, needs and leaves out, quietly under its grid, and orders the code's groups", () => {
    const fromCode = {
      ...MANIFEST.sets[1],
      id: "menu",
      name: "Account Button",
      group: "Navigation",
      fromCode: true,
      does: "opens a menu",
      needs: ["user", "onSignOut"],
      more: 4,
      note: "Drawn with a sample user",
    };
    const laid = layoutSystem({ builtAt: "x", sets: [{ ...MANIFEST.sets[1], id: "other", group: "Other" }, fromCode, MANIFEST.sets[1]] });
    expect(laid.sections.map((one) => one.title)).toEqual(["Buttons", "Navigation", "Other"]);
    const set = laid.sections[1].sets[0];
    expect(set.settings.map((one) => [one.label, one.value])).toEqual([
      ["Does", "opens a menu"],
      ["Needs", "user, onSignOut"],
      ["More", "4 more variants in the code"],
      ["Note", "Drawn with a sample user"],
    ]);
    expect(set.note).toBeUndefined();
    for (const one of set.settings) expect(one.box.x + one.box.w).toBeLessThanOrEqual(set.card.x + set.card.w);
    expect(set.settings.at(-1)!.box.y + set.settings.at(-1)!.box.h).toBeLessThanOrEqual(set.card.y + set.card.h);
  });

  it("draws icons as a compact sheet of tiles, each fitted into the same small square with its name under it", () => {
    const names = Array.from({ length: 20 }, (_, i) => `icon-${i}`);
    const icons = {
      id: "icons",
      name: "Icons and logos",
      group: "Icons",
      source: "src/icons",
      blocks: [
        {
          id: "variants",
          title: "Variants",
          rows: names.map((id) => ({ id, label: `Icon ${id}` })),
          columns: [{ id: "default", label: "Default" }],
          cells: Object.fromEntries(names.map((id, i) => [systemCellKey("variants", id, "default"), cell(i % 2 ? 524 : 332, 524)])),
        },
      ],
    };
    const set = layoutSystem({ builtAt: "x", sets: [icons] }).sections[0].sets[0];
    const block = set.blocks[0];
    expect(block.tiles).toBe(true);
    expect(block.columns).toEqual([]);
    /* Every icon inside a 40 pixel square, nine to a row, and the sheet as wide as nine tiles, never one long column. */
    for (const one of block.cells) expect(Math.max(one.box.w, one.box.h)).toBeLessThanOrEqual(40);
    expect(new Set(block.cells.map((one) => one.box.y)).size).toBeGreaterThan(1);
    expect(new Set(block.cells.slice(0, 9).map((one) => Math.round(one.box.y + one.box.h / 2))).size).toBe(1);
    expect(set.card.h).toBeLessThan(400);
    /* Each name under its icon. */
    block.rows.forEach((row, i) => {
      expect(row.text).toBe(`Icon icon-${i}`);
      expect(row.box.y).toBeGreaterThan(block.cells[i].box.y + block.cells[i].box.h - 1);
    });
  });

  it("reads like a document: Foundations first, then Components, every group one panel that hugs its sheets", () => {
    const sheet = (id: string, group: string, w = 300, kind?: "tokens") => ({ ...MANIFEST.sets[1], id, name: id, group, ...(kind ? { kind } : {}), blocks: [{ ...MANIFEST.sets[1].blocks[0], cells: { [systemCellKey("variants", "primary", "default")]: cell(w) } }] });
    const laid = layoutSystem({ builtAt: "x", sets: [sheet("b", "Buttons"), sheet("c", "Colors", 300, "tokens"), sheet("t", "Type", 300, "tokens"), sheet("x", "Badges", 60)] });
    expect(laid.bands?.map((one) => one.title)).toEqual(["Foundations", "Components"]);
    expect(laid.sections.map((one) => one.title)).toEqual(["Colors", "Type", "Buttons", "Badges"]);
    /* Every panel starts at one left edge and is as wide as its own sheets (or its name), never wider than the document. */
    expect(new Set(laid.sections.map((one) => one.panel.x)).size).toBe(1);
    for (const section of laid.sections) {
      const right = Math.max(...section.sets.map((set) => set.card.x + set.card.w), section.titleBox.x + section.titleBox.w);
      expect(section.panel.x + section.panel.w).toBeGreaterThanOrEqual(right);
      expect(section.panel.x + section.panel.w - right).toBeLessThanOrEqual(80);
    }
    const components = laid.bands!.find((one) => one.id === "components")!;
    for (const section of laid.sections.slice(0, 2)) expect(section.panel.y).toBeLessThan(components.titleBox.y);
    for (const section of laid.sections.slice(2)) expect(section.panel.y).toBeGreaterThan(components.titleBox.y);
  });

  it("wraps a group's sheets into balanced lines, never one sheet alone on a last line", () => {
    const sets = Array.from({ length: 5 }, (_, i) => ({ ...MANIFEST.sets[1], id: `s${i}`, name: `S${i}`, group: "Buttons", blocks: [{ ...MANIFEST.sets[1].blocks[0], cells: { [systemCellKey("variants", "primary", "default")]: cell(560) } }] }));
    const laid = layoutSystem({ builtAt: "x", sets });
    const lines = new Map<number, number>();
    for (const set of laid.sections[0].sets) lines.set(set.card.y, (lines.get(set.card.y) ?? 0) + 1);
    expect(Math.min(...lines.values())).toBeGreaterThan(1);
  });

  it("says plainly that parts are still coming while the core went first", () => {
    const laid = layoutSystem({ ...MANIFEST, pending: { parts: 12, since: "x" } });
    expect(laid.pending?.text).toBe("12 more parts are still being photographed and will appear here");
    expect(laid.pending!.box.y + laid.pending!.box.h).toBeLessThanOrEqual(Math.min(...laid.sections.map((one) => one.panel.y)));
    expect(laid.box.y).toBe(laid.pending!.box.y);
    expect(layoutSystem(MANIFEST).pending).toBeUndefined();
  });

  it("says a part's note from the code under its grid", () => {
    const set = layoutSystem({ builtAt: "x", sets: [{ ...MANIFEST.sets[0], codeNote: "and the stock palette its kit ships" }] }).sections[0].sets[0];
    expect(set.settings.map((one) => [one.label, one.value])).toEqual([["Note", "and the stock palette its kit ships"]]);
  });

  it("draws a part's design settings under its grid, inside its sheet", () => {
    const set = layoutSystem({ builtAt: "x", sets: [{ ...MANIFEST.sets[0], settings: [{ label: "Motion", value: "200ms ease-out" }] }] }).sections[0].sets[0];
    expect(set.settings.map((one) => [one.label, one.value])).toEqual([["Motion", "200ms ease-out"]]);
    const lowest = Math.max(...set.blocks[0].cells.map((one) => one.box.y + one.box.h));
    expect(set.settings[0].box.y).toBeGreaterThan(lowest);
    expect(set.settings[0].box.y + set.settings[0].box.h).toBeLessThanOrEqual(set.card.y + set.card.h);
    expect(layoutSystem(MANIFEST).sections[0].sets[0].settings).toEqual([]);
  });

  it("says no screen count on the sheet, and leaves a variant cut from its screen without None in its other states", () => {
    const set = layoutSystem({
      builtAt: "x",
      sets: [
        {
          id: "kit",
          name: "Kit Button",
          group: "Buttons",
          source: "k.tsx",
          blocks: [
            {
              id: "variants",
              title: "Variants",
              rows: [
                { id: "primary", label: "Primary", screens: 5 },
                { id: "split", label: "Split", screens: 1 },
              ],
              columns: [
                { id: "default", label: "Default" },
                { id: "hover", label: "Hover" },
              ],
              cells: {
                [systemCellKey("variants", "primary", "default")]: cell(120),
                [systemCellKey("variants", "primary", "hover")]: cell(120),
                [systemCellKey("variants", "split", "default")]: { ...cell(160), from: "pd/a.webp" },
              },
            },
          ],
        },
      ],
    }).sections[0].sets[0];
    const block = set.blocks[0];
    /* How many screens draw it is said on "Where It's Used", never on the sheet. */
    expect(block.rows.map((one) => Object.keys(one).sort())).toEqual([["box", "rule", "text"], ["box", "rule", "text"]]);
    expect(block.nones).toEqual([]);
    /* A state no variant has is no column at all. */
    const none = layoutSystem({ builtAt: "x", sets: [{ ...MANIFEST.sets[1], blocks: [{ ...MANIFEST.sets[1].blocks[0], columns: [...MANIFEST.sets[1].blocks[0].columns, { id: "busy", label: "Busy" }] }] }] });
    expect(none.sections[0].sets[0].blocks[0].columns.map((one) => one.text)).toEqual(["Default", "Open"]);
  });

  it("is empty with nothing photographed, so the tab is not offered", () => {
    expect(layoutSystem(null).box.w).toBe(0);
  });

  it("refuses ids that would name files badly and sets declared twice", () => {
    const render = () => null;
    expect(
      systemProblems({
        sets: [
          { id: "Button", name: "B", group: "Buttons", source: "x", blocks: [] },
          { id: "card", name: "C", level: "atoms", group: "Cards", source: "x", blocks: [{ id: "b", title: "", rows: [{ id: "a/b", label: "" }], columns: [], render }] },
          { id: "card", name: "C", group: "", source: "x", blocks: [] },
        ],
      }),
    ).toEqual([
      'set "Button": an id is lowercase letters, digits and dashes',
      'card/b: "a/b" is not a slug',
      'set "card" is declared twice',
      'set "card": name the section it belongs in (group)',
    ]);
  });
});
