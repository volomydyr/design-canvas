/**
 * The Design System tab: what a project declares, what a capture writes, and where everything sits on the surface.
 *
 * A designer sees the design system as a visual canvas of components and their states, types and groups, the way a
 * Figma design system file shows them, to drag, scroll and zoom: visual, not text. The shared parts the screens draw, grouped
 * by what each part does, each one a white sheet laid out as a grid: its variants as rows, named once down the left, its states
 * as columns, named once along the top, hairlines between the rows, every cell the part as the app draws it with the props the
 * screens pass it, and its design settings (motion and the like) under the grid. A lone Default variant or state is not named,
 * and how many screens draw the part is said on its "Where It's Used", not on the sheet. A state a variant does not have reads
 * "None".
 *
 * So a project declares component sets, the way a Figma file holds component sets: a component, its group, and one or more
 * blocks, each a grid of rows (variants) by columns (states). `design-canvas/project/system.tsx` holds them and renders each
 * cell (the generated sets, from what the screens recorded, come in through it); `system-capture.mjs` photographs every cell
 * alone, and cuts from the screens what the app cannot draw alone; this file lays the pictures out.
 *
 * What is not here: anything the agent reads. When to use a part, the decisions behind it and the reuse check are text for
 * the agent behind `components.mjs`. This tab is the part a person looks at, and it carries pictures and their labels.
 *
 * Pure: no React, no DOM, so the layout is tested without a browser.
 */
import type { ReactNode } from "react";

/**
 * The groups by what a part does, in reading order: the generator's `GROUPS` in tool/system-generate.mjs, held equal by
 * tool/tests/system-generate.test.mjs. The design code's groups (`SYSTEM_TOKEN_GROUPS`) come before them, a group a project names
 * itself follows them in the order it is declared, and "Other" is always last. A group with no set is not drawn.
 */
export const SYSTEM_GROUPS = [
  "Buttons",
  "Fields",
  "Selects",
  "Toggles and tabs",
  "Badges",
  "Cards",
  "Tables",
  "Dialogs and sheets",
  "Menus and tooltips",
] as const;
export const SYSTEM_OTHER = "Other";
/** Groups a Design System built from the code adds, after `SYSTEM_GROUPS` and before "Other", in this order. */
export const SYSTEM_MORE_GROUPS = ["Navigation", "Charts", "Forms", "Filters", "Content and status", "Icons", "Layout modifiers", "Motion modifiers", "Style modifiers"] as const;
/**
 * The design code's groups (`kind: "tokens"` sets: one sheet per token group and declaring type), drawn before every part, in this
 * order: what everything else is made of comes first.
 */
export const SYSTEM_TOKEN_GROUPS = ["Design tokens", "Colors", "Type", "Text styles", "Spacing", "Corner radius", "Sizes", "Shadows", "Motion"] as const;

/**
 * A state the capture forces on the part rather than one the props can express. Hover, keyboard focus and press are CSS
 * pseudo-classes, so the capture sets them through the browser's own devtools protocol on the part's first element: no
 * pointer is moved, every cell is independent, and the result is the CSS the product really ships. The state lands on the
 * element marked `data-system-state`, else the first focusable element inside the part (so a search field's input, not
 * its wrapper), else the part's first element.
 */
export type SystemForced = "hover" | "focus" | "active";

export type SystemRow = {
  id: string;
  label: string;
  /** How many screens draw this variant. Not drawn on the sheet: the part's count is said on its "Where It's Used". */
  screens?: number;
  /** Drawn on a dark ground, for a part that is only ever used on one (an inverse button). */
  dark?: boolean;
  /** A token's row (a set of `kind: "tokens"`): the token's code as written, and its code comment, said under its name. */
  value?: string;
  note?: string;
};
export type SystemColumn = { id: string; label: string; force?: SystemForced };

export type SystemBlock = {
  id: string;
  /** What this grid varies, e.g. "Variants and states", "Sizes". */
  title: string;
  rows: SystemRow[];
  columns: SystemColumn[];
  /** The part in one cell. `null` means the combination does not exist, and the grid leaves the cell empty. */
  render: (row: string, column: string) => ReactNode | null;
  /**
   * A part that draws outside its cell (a dialog, a sheet, a menu, a popover: Radix portals them to the body). Each cell
   * then renders alone on its own page, and the capture photographs the element `shoot` matches (the last visible one),
   * on a white ground with the page mask hidden: the overlay itself, the way a design file shows it.
   */
  overlay?: { shoot: string };
};

export type SystemSet = {
  id: string;
  name: string;
  /** Read from older declarations and never drawn: the tab groups parts by what they do, not by level. */
  level?: string;
  /**
   * The section the set is drawn in, named by what the parts do: "Buttons", "Fields", "Selects". Each group is its own
   * section, the same panel a group of screens is on the other tabs, in the order of `SYSTEM_GROUPS`.
   */
  group: string;
  /** The file the part lives in, shown under its name so an agent and a developer land on the same file. */
  source: string;
  blocks: SystemBlock[];
};

export type SystemDeclaration = { sets: SystemSet[] };

/** An id is a slug: it names files on disk and keys in the manifest. */
export const SYSTEM_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;

export function systemCellKey(block: string, row: string, column: string): string {
  return `${block}/${row}/${column}`;
}

/**
 * Where the specimen page is asked for, by either of its two addresses (`specimenAddress` in tool/platforms/index.mjs): its own
 * route, `/design-canvas/system/<ids>` (Next), or any page with `?design-canvas-system=<ids>` (an app that draws the specimen in
 * its page slot; a hash router keeps the query after `#/`). `specimenIdsOf` gives the ids as written, or null when the address
 * asks for none.
 */
export const SYSTEM_SPECIMEN_PARAM = "design-canvas-system";
const SYSTEM_SPECIMEN_PATH = /\/design-canvas\/system\/([^/?#]+)\/?$/;
type Address = { pathname: string; search: string; hash: string };
/** The query of an address: its own, or the one a hash router keeps after `#/`. */
const queryOf = (at: Address): URLSearchParams => {
  const hash = at.hash.startsWith("#/") ? at.hash.slice(1) : "";
  return new URLSearchParams(at.search || (hash.includes("?") ? hash.slice(hash.indexOf("?")) : ""));
};
export function specimenIdsOf(at: Address): string | null {
  const asked = queryOf(at).get(SYSTEM_SPECIMEN_PARAM);
  if (asked !== null) return asked;
  const hash = at.hash.startsWith("#/") ? at.hash.slice(1).split("?")[0] : "";
  return (SYSTEM_SPECIMEN_PATH.exec(at.pathname) ?? SYSTEM_SPECIMEN_PATH.exec(hash))?.[1] ?? null;
}
/**
 * A part's chip under a screen: a plain app's part is its class (`.key`: every part of such an app lives in one page or
 * stylesheet); a component is its file's name (`Panel.tsx`), or folder and file for an `index` file, which many folders share;
 * a library's part, which has no file in the project, is its package and its name (`react-zen/Button`).
 */
export function systemChipName(set: { name: string; source: string; part?: string; chip?: string }): string {
  /* A part of the code carries its readable name for its chip (`chip` in the manifest), never its file's. */
  if (set.chip) return set.chip;
  if (set.part) return set.part;
  const parts = set.source.split("/");
  const inModules = parts.lastIndexOf("node_modules");
  if (inModules >= 0) {
    const pkg = parts[inModules + 1]?.startsWith("@") ? parts[inModules + 2] : parts[inModules + 1];
    return `${pkg ?? "library"}/${set.name.replace(/\s+/g, "")}`;
  }
  const file = parts[parts.length - 1];
  return /^index\./.test(file) && parts.length > 1 ? parts.slice(-2).join("/") : file;
}

/** The one cell an address asks for alone (`?cell=<block>/<row>/<column>`), or null. */
export const specimenCellOf = (at: Address): string | null => queryOf(at).get("cell");

/** Every problem with a declaration, in words. The specimen page and the capture both refuse to work past one. */
export function systemProblems(declaration: SystemDeclaration): string[] {
  const problems: string[] = [];
  const seen = new Set<string>();
  for (const set of declaration.sets) {
    if (!SYSTEM_ID.test(set.id)) problems.push(`set "${set.id}": an id is lowercase letters, digits and dashes`);
    if (seen.has(set.id)) problems.push(`set "${set.id}" is declared twice`);
    seen.add(set.id);
    if (!set.group?.trim()) problems.push(`set "${set.id}": name the section it belongs in (group)`);
    const blocks = new Set<string>();
    for (const block of set.blocks) {
      if (!SYSTEM_ID.test(block.id)) problems.push(`${set.id}/${block.id}: a block id is a slug`);
      if (blocks.has(block.id)) problems.push(`${set.id}/${block.id} is declared twice`);
      blocks.add(block.id);
      for (const axis of [block.rows, block.columns]) {
        const ids = new Set<string>();
        for (const one of axis) {
          if (!SYSTEM_ID.test(one.id)) problems.push(`${set.id}/${block.id}: "${one.id}" is not a slug`);
          if (ids.has(one.id)) problems.push(`${set.id}/${block.id}: "${one.id}" is declared twice`);
          ids.add(one.id);
        }
      }
    }
  }
  return problems;
}

/**
 * What the capture writes beside the pictures: the declaration without its render functions, plus each picture's size. `from`
 * names the screen picture (`<canvas>/<file>`) a cell was cut from, when the app did not draw it alone. `inPlace` marks a cell
 * shot on that screen itself, the part found on the open page and its state forced there (an app whose parts are cut from its
 * screens): its row has every state, so a state drawn the same as its Default reads "None" as on a drawn row.
 */
export type SystemShot = { w: number; h: number; hash: string; from?: string; inPlace?: boolean };
export type SystemManifestBlock = {
  id: string;
  title: string;
  overlay?: { shoot: string };
  rows: SystemRow[];
  columns: { id: string; label: string }[];
  cells: Record<string, SystemShot>;
};
export type SystemManifestSet = {
  id: string;
  /** What the set is: a sheet of design code (`tokens`), or the kind of part it is in its platform's code. */
  kind?: "tokens" | "view" | "style" | "modifier" | "uikit";
  /** A plain app's part's class (`.key`), its chip under a screen; a component's part has none and its chip is its file. */
  part?: string;
  /** A hash of the code the set is made of when it was shot, so `system-capture.mjs --changed` reshoots only what moved. */
  stamp?: string;
  /** A hash of the part's own code without the system files: what moved when the set waits as changed (`systemFrames`). */
  code?: string;
  /** The cells that did not render alone when it was shot, and why. */
  failed?: { key: string; why: string }[];
  /**
   * On the tab only because a note sits on its card (`holdsFrom` in tool/system-capture.mjs): no longer shared,
   * bigger than a panel or drawing nothing, it keeps its last pictures until the note is approved.
   */
  held?: boolean;
  /**
   * Served beside the manifest, never stored: for a held set that has no picture left, the newest note on its card and that
   * note's own saved picture (the card as it was, at `SYSTEM_CARD_SCALE`, with the note's outline), which stands in for the card.
   * A set built from the code may carry a note of its own instead, in words (`notePicture` tells the two apart).
   */
  note?: SystemNotePicture | string;
  /** A set built from the code: what it really does where its name says otherwise ("opens a menu"). */
  does?: string;
  /** A set built from the code: the props no sample could give it. */
  needs?: string | string[];
  /** A set built from the code: how many more variants it has than the rows drawn. */
  more?: number;
  /** A set built from the code: what its sheet leaves out, in words ("and the stock palette its kit ships"). */
  codeNote?: string;
  fromCode?: boolean;
  component?: string;
  job?: string;
  name: string;
  /** Written by older captures, never drawn. */
  level?: string;
  group: string;
  source: string;
  blocks: SystemManifestBlock[];
  /**
   * The part's design settings worth knowing beside its pictures (its motion, say), each a name and its value as the code has it,
   * drawn under the grid. Optional: a set without them draws none.
   */
  settings?: SystemSetting[];
};
/** One design setting of a part: its name and its value, as words (`{ label: "Motion", value: "200ms ease-out" }`). */
export type SystemSetting = { label: string; value: string };
/** A held set's note picture, never a note in words. */
export const notePicture = (note: SystemManifestSet["note"]): SystemNotePicture | undefined =>
  note && typeof note === "object" && typeof note.hash === "string" ? note : undefined;
/**
 * What a designer needs to know about a part beyond its pictures, said quietly under its grid: its design settings, then, for a
 * part built from the code, what it really does, what it needs that no sample could give, how many variants are not drawn, and
 * its note.
 */
export function systemFacts(set: SystemManifestSet): SystemSetting[] {
  const needs = Array.isArray(set.needs) ? set.needs.join(", ") : set.needs;
  const more = typeof set.more === "number" && set.more > 0 ? set.more : 0;
  return [
    ...(set.settings ?? []),
    ...(set.does ? [{ label: "Does", value: set.does }] : []),
    ...(needs ? [{ label: "Needs", value: needs }] : []),
    ...(more > 0 ? [{ label: "More", value: `${more} more ${more === 1 ? "variant" : "variants"} in the code` }] : []),
    ...(typeof set.note === "string" && set.note.trim() ? [{ label: "Note", value: set.note.trim() }] : []),
    ...(set.codeNote?.trim() ? [{ label: "Note", value: set.codeNote.trim() }] : []),
  ];
}
/**
 * One screen a part is drawn on, picked for "See where it's used": which canvas and screen, its picture's size and hash (its
 * address), and the part's boxes on it in picture pixels. Served beside the manifest by the canvas's server, never stored.
 */
export type SystemPartUse = {
  canvas: string;
  canvasTitle: string;
  screenId: string;
  label: string;
  hash: string;
  w: number;
  h: number;
  boxes: Array<{ x: number; y: number; w: number; h: number }>;
};
/** A note's saved picture: its comment id, its size in picture pixels and a hash of its bytes (its address). */
export type SystemNotePicture = { id: string; w: number; h: number; hash: string };
/** A card's pictures, and so a note's saved picture of one, are drawn at twice the card's size. */
export const SYSTEM_CARD_SCALE = 2;
/** A few screens per part, at most `PART_USES`, from as many canvases as draw it. */
export const PART_USES = 3;
/** A set the capture left out for being bigger than a panel (`panelSized` in tool/system-generate.mjs), or at 0 by 0 for drawing nothing alone, with the stamp it was measured at. */
export type SystemLeftOut = { source: string; stamp: string; w: number; h: number };
export type SystemManifest = {
  builtAt: string;
  sets: SystemManifestSet[];
  uses?: Record<string, SystemPartUse[]>;
  /** By set id: on how many captured screens the part is drawn, said on its "Where It's Used". Served beside it, never stored. */
  useCounts?: Record<string, number>;
  /** By set id: measured once, not shot again until its code changes. */
  left?: Record<string, SystemLeftOut>;
  /** The device the parts are drawn for (a phone or tablet app's); absent, the desktop. The canvas opens on it. */
  device?: "phone" | "tablet";
  /** The core went first: this many more parts are being photographed in the background, since that time. */
  pending?: { parts: number; since?: string };
};

/* ---------------------------------------------------------------------------------------------------------------------
 * The layout. World units are CSS pixels of the part itself, so at 100% a button is its real size and the 2x pictures
 * stay sharp to 200%. Fit never magnifies, so a small system opens at true size.
 * ------------------------------------------------------------------------------------------------------------------- */

export type Box = { x: number; y: number; w: number; h: number };

export type SystemLaidCell = { key: string; box: Box; shot: SystemShot; dark: boolean };
export type SystemLaidLabel = { text: string; box: Box };
/**
 * A variant's row: its name in the label column at the sheet's left (null when the sheet names no variant: it has only one, its
 * Default), the band its cells sit in, and the hairline above it (none on the first).
 */
export type SystemLaidRow = { text: string | null; box: Box; rule: Box | null; value?: string; note?: string };
export type SystemLaidBlock = {
  id: string;
  /** Only on a set with more than one block: a sheet of one block has no title of its own. */
  title: string | null;
  titleBox: Box | null;
  /** The state names along the top, once each; none when the only state is the Default. */
  columns: SystemLaidLabel[];
  rows: SystemLaidRow[];
  cells: SystemLaidCell[];
  /**
   * "None": a state this variant does not have, where the app drew the variant. A cell that did not render, or a variant cut from
   * its screen (shown in its Default only), leaves its other states empty instead.
   */
  nones: Box[];
  /** Laid out as tiles (icons): each variant a small picture with its name under it, in rows, never a long column. */
  tiles?: boolean;
};
/** A setting under the grid: its name and value on one line. */
export type SystemLaidSetting = SystemSetting & { box: Box };
export type SystemLaidSet = {
  id: string;
  name: string;
  source: string;
  /** The white sheet the set's variants sit on. Its name sits above it. */
  card: Box;
  titleBox: Box;
  blocks: SystemLaidBlock[];
  /** The part's design settings and facts under its grid (`systemFacts`), when it has any. */
  settings: SystemLaidSetting[];
  /** A held set with no picture left: its note's saved picture fills the card instead of blocks. */
  note?: SystemNotePicture;
  /** A Foundations group drawn from its tokens' data (`foundationSheet`): its marks in world pixels, and every set it draws. */
  foundation?: { marks: FoundationMark[]; sets: string[] };
};
/** One section on the surface: a group of sets, under its name. */
export type SystemLaidSection = {
  id: string;
  title: string;
  titleBox: Box;
  panel: Box;
  sets: SystemLaidSet[];
  /** The part of the document it reads in: Foundations (the design code) or Components. */
  band?: "foundations" | "components";
};
/** The parts still being photographed, said above the sections while they come. */
export type SystemLaidPending = { text: string; box: Box };
/** A part of the document: Foundations (the design code) or Components, its name over its groups. */
export type SystemLaidBand = { id: "foundations" | "components"; title: string; titleBox: Box };
export type SystemLayout = { sections: SystemLaidSection[]; box: Box; pending?: SystemLaidPending; bands?: SystemLaidBand[] };

export const SYSTEM_METRICS = {
  /**
   * Names read at fit, the way a group's name does on the other tabs (132px over 1440px frames).
   */
  sectionTitle: 120,
  sectionTitleGap: 56,
  /** The line above the sections while parts are still being photographed. */
  pendingText: 56,
  pendingGap: 48,
  /** "Foundations" and "Components" over their groups, and the room under each name and between the two. */
  bandTitle: 200,
  bandTitleGap: 96,
  bandGap: 280,
  /** An icon tile: the icon fitted in a square, its name under it on up to two lines, and the gap between tiles. */
  tileIcon: 40,
  tileW: 112,
  tileLabel: 11,
  tileLabelLines: 2,
  tileGap: 16,
  tilesPerRow: 9,
  /** The panel around a section, the same panel a group is on the other tabs. */
  panelPad: 72,
  sectionGap: 120,
  /** A set's name above its card (the Cleanup tab's item titles share it). */
  setTitle: 22,
  setHeader: 44,
  setGap: 96,
  /**
   * Under every line of cards, room for a card's row (hold to see before, canvas-frame.tsx's `FOOT_ROW`: 20 of gap and a 52
   * button), the same for every card so nothing moves when a card starts or stops offering it. With the line gap after it, a
   * card's bottom is 142 from the next line's names (the row 70 from them), and the last line's row is 46 from the panel's edge.
   */
  cardFoot: 46,
  /** Wrap sets onto a new line past this width. */
  rowWidth: 2600,
  /** The Cleanup tab's card padding and captions. */
  cardPad: 40,
  label: 12,
  /** A sheet: its padding, the state names along its top, and the room a column and a cell take. */
  sheetPadX: 28,
  sheetPadY: 24,
  stateLabel: 12,
  stateHeader: 16,
  /** Under the state names, before the first row. */
  headerGap: 14,
  columnGap: 24,
  minColumn: 140,
  minCell: 48,
  /** A variant's name in the label column, the column's widest and narrowest, and the gap from it to the cells. */
  variantLabel: 13,
  labelMin: 64,
  labelMax: 200,
  /** A token's code and comment under its name: their type, their line, and the wider column they may take. */
  codeText: 12,
  codeLine: 17,
  codeLabelMax: 280,
  labelGap: 24,
  /** The room above and below a hairline between two rows. */
  ruleGap: 16,
  noneText: 13,
  blockTitle: 15,
  blockGap: 40,
  /** A setting's line under the grid, and the room above the first. */
  settingLine: 20,
  settingText: 13,
  /** The narrowest a fact wraps to, and the room between two facts. */
  factWidth: 320,
  factGap: 6,
} as const;

/** A block with only the rows and columns that hold a picture, or null when none does. */
function pictured(block: SystemManifestBlock): SystemManifestBlock | null {
  const has = (row: string, column: string) => Boolean(block.cells[systemCellKey(block.id, row, column)]);
  const rows = block.rows.filter((row) => block.columns.some((column) => has(row.id, column.id)));
  const columns = block.columns.filter((column) => block.rows.some((row) => has(row.id, column.id)));
  return rows.length > 0 && columns.length > 0 ? { ...block, rows, columns } : null;
}

/**
 * Whether an axis is named on the sheet: when it holds more than one entry, or its one entry is not the Default (a part drawn
 * only hovered says so). One Default variant or one Default state says nothing the picture does not.
 */
const named = (axis: { id: string; label: string }[]) => axis.length > 1 || (axis.length === 1 && !/^default$/i.test(axis[0].id) && !/^default$/i.test(axis[0].label.trim()));
/**
 * A token's value as a person reads it: one that is another token (an alias, `DesignTokens.neutral900`, `.neutral900`,
 * `var(--zen-gray-900)`) reads "= neutral900"; any other value, a color or a font, as the code has it.
 */
export function tokenValue(value: string): string {
  const text = value.trim();
  const member = /^(?:[A-Z][A-Za-z0-9_]*)?\.([A-Za-z_][A-Za-z0-9_]*)$/.exec(text);
  if (member) return `= ${member[1]}`;
  const variable = /^var\(\s*(--[\w-]+)\s*\)$/.exec(text);
  if (variable) return `= ${variable[1]}`;
  return text;
}

/** A label's width in world pixels, read from its letters: the layout runs without a DOM. */
const textWidth = (text: string, size: number) => Math.ceil(text.length * size * 0.58);

function layoutBlock(
  block: SystemManifestBlock,
  x: number,
  y: number,
  titled: boolean,
  failed: Set<string>,
  tiles = false,
): { laid: SystemLaidBlock; w: number; h: number } {
  const M = SYSTEM_METRICS;
  if (tiles) return layoutTiles(block, x, y, titled);
  const colW = block.columns.map((column) =>
    Math.max(M.minColumn, ...block.rows.map((row) => block.cells[systemCellKey(block.id, row.id, column.id)]?.w ?? 0)),
  );
  /* A grid read like a Figma component set: the variants down the left, named once each; the states along the top, named once. */
  const rowsNamed = named(block.rows);
  const columnsNamed = named(block.columns);
  const coded = block.rows.some((row) => row.value || row.note);
  const labelW = rowsNamed
    ? Math.min(
        coded ? M.codeLabelMax : M.labelMax,
        Math.max(M.labelMin, ...block.rows.map((row) => Math.max(textWidth(row.label, M.variantLabel), textWidth(row.value ?? "", M.codeText), textWidth(row.note ?? "", M.codeText)))),
      )
    : 0;
  const cellsX = x + (rowsNamed ? labelW + M.labelGap : 0);
  const gridW = colW.reduce((a, b) => a + b, 0) + M.columnGap * Math.max(0, colW.length - 1);
  const width = cellsX - x + gridW;
  let cy = y;
  const titleBox = titled ? { x, y: cy, w: width, h: M.blockTitle * 1.4 } : null;
  if (titleBox) cy += titleBox.h + M.headerGap;
  const columns: SystemLaidLabel[] = [];
  if (columnsNamed) {
    let cx = cellsX;
    block.columns.forEach((column, i) => {
      columns.push({ text: column.label, box: { x: cx, y: cy, w: colW[i], h: M.stateHeader } });
      cx += colW[i] + M.columnGap;
    });
    cy += M.stateHeader + M.headerGap;
  }
  const rows: SystemLaidRow[] = [];
  const cells: SystemLaidCell[] = [];
  const nones: Box[] = [];
  block.rows.forEach((row, r) => {
    let rule: Box | null = null;
    if (r > 0) {
      cy += M.ruleGap;
      rule = { x, y: cy, w: width, h: 1 };
      cy += 1 + M.ruleGap;
    }
    /* A token's name, then its code and its comment, each a line of its own. */
    const words = rowsNamed ? M.variantLabel * 1.2 + ((row.value ? 1 : 0) + (row.note ? 1 : 0)) * M.codeLine : 0;
    const rowH = Math.max(M.minCell, words, ...block.columns.map((column) => block.cells[systemCellKey(block.id, row.id, column.id)]?.h ?? 0));
    rows.push({
      text: rowsNamed ? row.label : null,
      box: { x, y: cy, w: labelW, h: rowH },
      rule,
      ...(rowsNamed && row.value ? { value: tokenValue(row.value) } : {}),
      ...(rowsNamed && row.note ? { note: row.note } : {}),
    });
    /* A variant cut from its screen is shown as it is there, in its Default only: its other states are not "None", only unseen.
       One shot in place on its screen had each state forced there, so a missing state is "None" as on a drawn row. */
    const resting = block.cells[systemCellKey(block.id, row.id, "default")];
    const cut = Boolean(resting?.from) && !resting?.inPlace;
    let px = cellsX;
    block.columns.forEach((column, c) => {
      const key = systemCellKey(block.id, row.id, column.id);
      const shot = block.cells[key];
      /* Left-aligned in its column and centred on the row, as the parts line up down a sheet. */
      if (shot) cells.push({ key, shot, dark: Boolean(row.dark), box: { x: px, y: cy + (rowH - shot.h) / 2, w: shot.w, h: shot.h } });
      /* A state this variant does not have is simply empty: no label in its place. */
      px += colW[c] + M.columnGap;
    });
    cy += rowH;
  });
  return { laid: { id: block.id, title: titled ? block.title : null, titleBox, columns, rows, cells, nones }, w: width, h: cy - y };
}

/**
 * Icons as a sheet of tiles, the way a design file shows an icon set: each icon fitted into the same small square (never drawn
 * larger than it is), its name under it, in rows of `tilesPerRow`. Each icon is its first pictured state.
 */
function layoutTiles(block: SystemManifestBlock, x: number, y: number, titled: boolean): { laid: SystemLaidBlock; w: number; h: number } {
  const M = SYSTEM_METRICS;
  const icons = block.rows.flatMap((row) => {
    const column = block.columns.find((one) => block.cells[systemCellKey(block.id, row.id, one.id)]);
    return column ? [{ row, key: systemCellKey(block.id, row.id, column.id), shot: block.cells[systemCellKey(block.id, row.id, column.id)] }] : [];
  });
  const perRow = Math.max(1, Math.min(M.tilesPerRow, icons.length));
  const width = perRow * M.tileW + (perRow - 1) * M.tileGap;
  const labelH = M.tileLabel * 1.3 * M.tileLabelLines;
  const tileH = M.tileIcon + 8 + labelH;
  let cy = y;
  const titleBox = titled ? { x, y: cy, w: width, h: M.blockTitle * 1.4 } : null;
  if (titleBox) cy += titleBox.h + M.headerGap;
  const rows: SystemLaidRow[] = [];
  const cells: SystemLaidCell[] = [];
  icons.forEach(({ row, key, shot }, i) => {
    const tx = x + (i % perRow) * (M.tileW + M.tileGap);
    const ty = cy + Math.floor(i / perRow) * (tileH + M.tileGap);
    const scale = Math.min(1, M.tileIcon / Math.max(1, shot.w), M.tileIcon / Math.max(1, shot.h));
    const w = shot.w * scale;
    const h = shot.h * scale;
    cells.push({ key, shot, dark: Boolean(row.dark), box: { x: tx + (M.tileW - w) / 2, y: ty + (M.tileIcon - h) / 2, w, h } });
    rows.push({ text: row.label, box: { x: tx, y: ty + M.tileIcon + 8, w: M.tileW, h: labelH }, rule: null });
  });
  const lines = Math.ceil(icons.length / perRow);
  const h = cy - y + lines * tileH + Math.max(0, lines - 1) * M.tileGap;
  return { laid: { id: block.id, title: titled ? block.title : null, titleBox, columns: [], rows, cells, nones: [], tiles: true }, w: width, h };
}

function layoutSet(set: SystemManifestSet, x: number, y: number): { laid: SystemLaidSet; w: number; h: number } {
  const M = SYSTEM_METRICS;
  const cardY = y + M.setHeader;
  let by = cardY + M.sheetPadY;
  let inner = 0;
  const blocks: SystemLaidBlock[] = [];
  const failed = new Set((set.failed ?? []).map((one) => one.key));
  const drawn = set.blocks.map(pictured).filter((block): block is SystemManifestBlock => block !== null);
  /* A held set with no picture left: the card is its note's saved picture, at the card's own size. */
  const note = drawn.length === 0 ? notePicture(set.note) : undefined;
  drawn.forEach((block, i) => {
    if (i > 0) by += M.blockGap;
    const tiles = set.group === "Icons";
    let { laid, w, h } = layoutBlock(block, x + M.sheetPadX, by, drawn.length > 1, failed, tiles);
    /*
     * A sheet whose variants make it tall and narrow (a chart per row) lays its rows out side by side instead, in as many runs as
     * make it about as wide as it is tall, each run the same grid with its own state names along the top.
     */
    const runs = Math.min(block.rows.length, Math.round(Math.sqrt(h / Math.max(1, w))));
    if (!tiles && drawn.length === 1 && block.rows.length >= 4 && h > 1.6 * w && runs >= 2) {
      const per = Math.ceil(block.rows.length / runs);
      const parts: SystemLaidBlock[] = [];
      let rx = x + M.sheetPadX;
      let tall = 0;
      for (let r = 0; r < block.rows.length; r += per) {
        const run = layoutBlock({ ...block, rows: block.rows.slice(r, r + per) }, rx, by, false, failed, false);
        parts.push(run.laid);
        rx += run.w + M.columnGap * 2;
        tall = Math.max(tall, run.h);
      }
      laid = {
        ...parts[0],
        columns: parts.flatMap((one) => one.columns),
        rows: parts.flatMap((one) => one.rows),
        cells: parts.flatMap((one) => one.cells),
        nones: parts.flatMap((one) => one.nones),
      };
      w = rx - M.columnGap * 2 - (x + M.sheetPadX);
      h = tall;
    }
    blocks.push(laid);
    inner = Math.max(inner, w);
    by += h;
  });
  /* The part's settings and facts under its grid: a short one on one line, a long one wrapped to the grid's width (at least
     `factWidth`), its lines counted from its letters. */
  const settings: SystemLaidSetting[] = [];
  const facts = note ? [] : systemFacts(set);
  if (facts.length > 0) {
    by += drawn.length > 0 ? M.blockGap : 0;
    const width = Math.max(inner, M.factWidth);
    for (const one of facts) {
      const full = textWidth(`${one.label}   ${one.value}`, M.settingText);
      const lines = Math.max(1, Math.ceil(full / width));
      const w = lines > 1 ? width : full;
      settings.push({ label: one.label, value: one.value, box: { x: x + M.sheetPadX, y: by, w, h: lines * M.settingLine } });
      inner = Math.max(inner, w);
      by += lines * M.settingLine + M.factGap;
    }
    by -= M.factGap;
  }
  const card = note
    ? { x, y: cardY, w: note.w / SYSTEM_CARD_SCALE, h: note.h / SYSTEM_CARD_SCALE }
    : { x, y: cardY, w: inner + M.sheetPadX * 2, h: by + M.sheetPadY - cardY };
  return {
    laid: {
      id: set.id,
      name: set.name,
      source: set.source,
      card,
      titleBox: { x, y, w: Math.max(card.w, 360), h: M.setHeader },
      blocks,
      settings,
      ...(note ? { note } : {}),
    },
    w: card.w,
    h: card.y + card.h - y,
  };
}

/** A Foundations group's one sheet, drawn from its tokens' data, named by its kind (Colors, Type), never by a file. */
function layoutFoundation(kind: string, sets: SystemManifestSet[], sheet: { w: number; h: number; marks: FoundationMark[] }, x: number, y: number): SystemLaidSet {
  const cardY = y + SYSTEM_METRICS.setHeader;
  return {
    id: sets[0].id,
    name: kind,
    source: sets[0].source,
    card: { x, y: cardY, w: sheet.w, h: sheet.h },
    titleBox: { x, y, w: Math.max(sheet.w, 360), h: SYSTEM_METRICS.setHeader },
    blocks: [],
    settings: [],
    foundation: { marks: sheet.marks.map((mark) => ({ ...mark, x: mark.x + x, y: mark.y + cardY })), sets: sets.map((set) => set.id) },
  };
}

/** Where a group reads: the known groups in their order, then a project's own in declared order, then "Other". */
function groupRank(group: string, first: number, tokens: boolean): number {
  const token = (SYSTEM_TOKEN_GROUPS as readonly string[]).indexOf(group);
  if (token >= 0) return token - 1000;
  /* A group of design code the list does not name still comes before the parts, in declared order. */
  if (tokens) return first - 500;
  const known = ([...SYSTEM_GROUPS, ...SYSTEM_MORE_GROUPS] as readonly string[]).indexOf(group);
  if (known >= 0) return known;
  if (group === SYSTEM_OTHER) return Number.MAX_SAFE_INTEGER;
  return SYSTEM_GROUPS.length + SYSTEM_MORE_GROUPS.length + first;
}

/**
 * A set with something to show: a picture in at least one cell, or token values to draw. One none of whose cells rendered alone is not drawn, never as an
 * empty card; a note that holds it on the tab (`held`) keeps it there on the note's own saved picture (`note`), so the reviewer
 * can still read and approve the note.
 */
export const systemSetShown = (set: SystemManifestSet): boolean =>
  set.blocks.some((block) => pictured({ ...block, cells: block.cells ?? {} }) !== null) ||
  Boolean(set.held && notePicture(set.note)) ||
  /* A token sheet of a Foundations group is drawn from its values, so it needs no picture. */
  (set.kind === "tokens" && set.group in FOUNDATION_KINDS && set.blocks.some((block) => block.rows.some((row) => row.value || row.note)));

export function layoutSystem(manifest: SystemManifest | null): SystemLayout {
  const M = SYSTEM_METRICS;
  const groups = new Map<string, { first: number; sets: SystemManifestSet[]; tokens?: boolean }>();
  (manifest?.sets ?? []).filter(systemSetShown).forEach((set, i) => {
    const known = groups.get(set.group);
    if (known) known.sets.push(set);
    else groups.set(set.group, { first: i, sets: [set] });
  });
  for (const one of groups.values()) one.tokens = one.sets.every((set) => set.kind === "tokens");
  const ordered = [...groups.entries()].sort((a, b) => groupRank(a[0], a[1].first, Boolean(a[1].tokens)) - groupRank(b[0], b[1].first, Boolean(b[1].tokens)));
  /*
   * A design system document, read in order: Foundations (the design code's groups) first, then Components, each under its name.
   * Every group is one bounded panel, all panels of one width, placed in a regular grid read row by row: left to right, then the
   * next row under the tallest panel of the row above. Inside a panel the sheets wrap into lines of the panel's width, balanced
   * so no line ends with one sheet far below the rest.
   */
  /*
   * A Foundations group with token data is one sheet drawn from that data (swatches, a type ramp, a measured scale, a list), never
   * the token rows' pictures; any other group, and a token group with nothing to read, keeps its pictures.
   */
  const index = tokenIndex(manifest?.sets ?? []);
  const measure = manifest?.device ? "pt" : "px";
  /* A pictured sheet's size does not depend on the page's width: measured once. */
  const measured = new Map<string, { set: SystemManifestSet; w: number; h: number; lay: (x: number, y: number) => SystemLaidSet }>();
  const sized = (set: SystemManifestSet) => {
    const known = measured.get(set.id);
    if (known) return known;
    const { w: card, h } = layoutSet(set, 0, 0);
    /* The name row above a card is never narrower than 280 (`SystemSetCard`), so a narrow card still takes that room. */
    const w = Math.max(card, 280);
    const one = { set, w, h, lay: (x: number, y: number) => layoutSet(set, x, y).laid };
    measured.set(set.id, one);
    return one;
  };
  const trialsFor = (room: number) =>
    ordered.map(([title, { sets, tokens }]) => {
    const sheet = foundationSheet(title, sets, index, measure, room);
    return {
      title,
      foundation: Boolean(tokens) || (SYSTEM_TOKEN_GROUPS as readonly string[]).includes(title),
      sets: sheet
        ? [{ set: sets[0], w: sheet.w, h: M.setHeader + sheet.h, lay: (x: number, y: number) => layoutFoundation(title, sets, sheet, x, y) }]
        : sets.map((set) => sized(set)),
    };
  });
  if (ordered.length === 0) return { sections: [], box: { x: 0, y: 0, w: 0, h: 0 } };
  /*
   * One document width for every section, the full width of one wide page: at least `rowWidth`, never narrower than a sheet or a
   * group's name, and otherwise the width whose whole page is closest to a screen's shape (16 by 10), so it is never a thin strip.
   * Each group's grid and each Foundations sheet flows across that width.
   */
  const arrange = (inner: number, COLUMNS: number) => {
    const trials = trialsFor(inner);
    /* Lines in order, the fewest that fit `inner`, each no wider than the narrowest limit that still gives that few. */
    const wrap = (sizes: { w: number }[]) => {
      const lines = (limit: number) => {
        const out: number[][] = [];
        let width = 0;
        sizes.forEach((one, i) => {
          if (out.length > 0 && width + M.setGap + one.w <= limit) {
            out[out.length - 1].push(i);
            width += M.setGap + one.w;
          } else {
            out.push([i]);
            width = one.w;
          }
        });
        return out;
      };
      const fewest = lines(inner).length;
      let low = Math.max(...sizes.map((one) => one.w));
      let high = inner;
      while (high - low > 1) {
        const mid = (low + high) / 2;
        if (lines(mid).length <= fewest) high = mid;
        else low = mid;
      }
      return lines(high);
    };
    /*
     * Components on a six-column grid: each sheet spans 1, 2, 3, 4 or 6 columns, the fewest that hold its true width (every picture at
     * one shared scale, its true size), the widest placed first, each into the first row with room for it, rows top-aligned. A card
     * hugs its content, so it never floats in an empty cell.
     */
    const unit = (inner - M.setGap * (COLUMNS - 1)) / COLUMNS;
    const spanW = (span: number) => span * unit + (span - 1) * M.setGap;
    /*
     * Dense packing: the widest sheets first, each row filled with the next sheets that fit beside them; then, inside each cell,
     * shorter sheets that fit its width stack under its card, side by side when there is room, down to the row's tallest card,
     * so no cell is left mostly empty.
     */
    const below = M.cardFoot + M.setGap;
    const gridOf = (sets: (typeof trials)[number]["sets"]) => {
      const left = sets
        .map((one, i) => ({ ...one, i, span: Math.min(COLUMNS, Math.max(1, Math.ceil((one.w + M.setGap) / (unit + M.setGap)))) }))
        .sort((a, b) => b.span - a.span || b.h - a.h || a.i - b.i);
      const rows: { h: number; items: { one: (typeof left)[number]; dx: number; dy: number }[] }[] = [];
      while (left.length > 0) {
        const cells: { one: (typeof left)[number]; column: number }[] = [];
        let used = 0;
        for (let k = 0; k < left.length && used < COLUMNS; ) {
          if (used + left[k].span <= COLUMNS) {
            cells.push({ one: left[k], column: used });
            used += left[k].span;
            left.splice(k, 1);
          } else k += 1;
        }
        const rowH = Math.max(...cells.map((cell) => cell.one.h));
        const items = cells.map((cell) => ({ one: cell.one, dx: cell.column * (unit + M.setGap), dy: 0 }));
        for (const cell of cells) {
          let top = cell.one.h + below;
          while (left.length > 0) {
            /* One line of stacked sheets inside the cell: as many as fit its columns, each short enough for the room left. */
            const room = rowH - top;
            let span = 0;
            let lineH = 0;
            const line: typeof left = [];
            for (let k = 0; k < left.length; ) {
              const one = left[k];
              if (one.h <= room && span + one.span <= cell.one.span) {
                line.push(one);
                left.splice(k, 1);
                span += one.span;
                lineH = Math.max(lineH, one.h);
              } else k += 1;
            }
            if (line.length === 0) break;
            let column = cell.column;
            for (const one of line) {
              items.push({ one, dx: column * (unit + M.setGap), dy: top });
              column += one.span;
            }
            top += lineH + below;
          }
        }
        rows.push({ h: rowH, items });
      }
      return rows;
    };
    const drafts = trials.map((trial) => {
      const placed: { lay: (x: number, y: number) => SystemLaidSet; dx: number; dy: number }[] = [];
      if (!trial.foundation) {
        let dy = 0;
        for (const row of gridOf(trial.sets)) {
          /* A card fills the columns it spans, its sheet's content at its left, so every row keeps aligned edges. */
          for (const item of row.items)
            placed.push({
              lay: (x: number, y: number) => {
                const laid = item.one.lay(x, y);
                /* A held card is its note's saved picture, drawn at the card's own size: it keeps that size. */
                if (laid.note) return laid;
                const w = Math.max(laid.card.w, spanW(item.one.span));
                return { ...laid, card: { ...laid.card, w }, titleBox: { ...laid.titleBox, w: Math.max(laid.titleBox.w, w) } };
              },
              dx: item.dx,
              dy: dy + item.dy,
            });
          dy += row.h + M.cardFoot + M.setGap;
        }
        return { title: trial.title, foundation: trial.foundation, placed, h: dy - M.setGap };
      }
      let dy = 0;
      for (const line of wrap(trial.sets)) {
        let dx = 0;
        let lineH = 0;
        for (const i of line) {
          placed.push({ lay: trial.sets[i].lay, dx, dy });
          dx += trial.sets[i].w + M.setGap;
          lineH = Math.max(lineH, trial.sets[i].h);
        }
        dy += lineH + M.cardFoot + M.setGap;
      }
      return { title: trial.title, foundation: trial.foundation, placed, h: dy - M.setGap };
    });
    return { trials, drafts };
  };
  /*
   * The column width comes from the sheets themselves: about the median part sheet at the shared scale. The document is six such
   * columns, never narrower than the widest sheet or a group's name; a project with many parts takes more columns, the fewest that
   * make the whole page about a page's shape (4 by 3 or wider) rather than a long strip. Foundations flow across that same width.
   */
  const groupsOfParts = trialsFor(M.rowWidth).filter((one) => !one.foundation);
  const parts = groupsOfParts.flatMap((one) => one.sets.map((set) => set.w)).sort((a, b) => a - b);
  const median = parts.length > 0 ? parts[Math.floor(parts.length / 2)] : M.rowWidth / 6;
  /* Never wider than the largest group needs with all its sheets on one line: a few sheets do not make six empty columns. */
  const oneLine = Math.max(M.rowWidth, ...groupsOfParts.map((one) => one.sets.reduce((sum, set) => sum + set.w, 0) + M.setGap * (one.sets.length - 1)));
  const least = Math.max(...parts, ...ordered.map(([title]) => textWidth(title, M.sectionTitle) * 0.95));
  const documentFor = (columns: number) => Math.max(Math.min(columns * median + (columns - 1) * M.setGap, oneLine), least);
  const pageH = (drafts: { foundation: boolean; h: number }[]) =>
    drafts.reduce((sum, one) => sum + M.sectionTitle * 1.1 + M.sectionTitleGap + one.h + M.panelPad * 2 + M.sectionGap, 0) +
    (M.bandTitle * 1.1 + M.bandTitleGap + M.bandGap) * new Set(drafts.map((one) => one.foundation)).size;
  let gridColumns = 6;
  let inner = documentFor(gridColumns);
  let { drafts } = arrange(inner, gridColumns);
  for (let n = 7; n <= 40 && (inner + M.panelPad * 2) / pageH(drafts) < 4 / 3; n += 1) {
    /* Past the largest group on one line, more columns would only add empty ones. */
    if ((n - 1) * median + (n - 2) * M.setGap >= oneLine) break;
    gridColumns = n;
    inner = documentFor(n);
    ({ drafts } = arrange(inner, gridColumns));
  }
  const sections: SystemLaidSection[] = [];
  const panelW = inner + M.panelPad * 2;
  const panelH = (draft: (typeof drafts)[number]) => M.sectionTitle * 1.1 + M.sectionTitleGap + draft.h + M.panelPad * 2;
  const bandsOf = [drafts.filter((one) => one.foundation), drafts.filter((one) => !one.foundation)].filter((one) => one.length > 0);
  /* A document read top to bottom: every group one full-width section under the one before, never panels side by side. */
  const columns = 1;
  const widthFor = (n: number) => n * panelW + (n - 1) * M.sectionGap;
  const bands: SystemLaidBand[] = [];
  let top = 0;
  bandsOf.forEach((band) => {
    const foundation = band[0].foundation;
    bands.push({
      id: foundation ? "foundations" : "components",
      title: foundation ? "Foundations" : "Components",
      titleBox: { x: 0, y: top, w: widthFor(Math.min(columns, band.length)), h: M.bandTitle * 1.1 },
    });
    top += M.bandTitle * 1.1 + M.bandTitleGap + M.panelPad;
    for (let i = 0; i < band.length; i += columns) {
      const row = band.slice(i, i + columns);
      row.forEach((draft, c) => {
        const x = c * (panelW + M.sectionGap) + M.panelPad;
        const setsTop = top + M.sectionTitle * 1.1 + M.sectionTitleGap;
        const sets = draft.placed.map(({ lay, dx, dy }) => lay(x + dx, setsTop + dy));
        /* The panel hugs what it holds: a group of a few sheets is as wide as those sheets (or its name), never the whole page. */
        const used = Math.max(textWidth(draft.title, M.sectionTitle), ...sets.flatMap((set) => [set.card.x + set.card.w, set.titleBox.x + set.titleBox.w].map((edge) => edge - x)));
        const own = Math.min(inner, Math.ceil(used));
        const titleBox = { x, y: top, w: own, h: M.sectionTitle * 1.1 };
        sections.push({
          id: draft.title,
          title: draft.title,
          band: draft.foundation ? "foundations" : "components",
          titleBox,
          panel: { x: x - M.panelPad, y: top - M.panelPad, w: own + M.panelPad * 2, h: panelH(draft) },
          sets,
        });
      });
      top += Math.max(...row.map(panelH)) + M.sectionGap;
    }
    top += M.bandGap - M.sectionGap - M.panelPad;
  });
  const left = Math.min(...sections.map((one) => one.panel.x), ...bands.map((one) => one.titleBox.x));
  const topEdge = Math.min(...sections.map((one) => one.panel.y), ...bands.map((one) => one.titleBox.y));
  const right = Math.max(...sections.map((one) => one.panel.x + one.panel.w));
  const bottom = Math.max(...sections.map((one) => one.panel.y + one.panel.h));
  /* Parts still being photographed after the core: said once, above the sections, until the run that brings them is done. */
  const coming = manifest?.pending?.parts ?? 0;
  if (coming > 0) {
    const h = M.pendingText * 1.3;
    const pending = {
      text: `${coming} more ${coming === 1 ? "part is" : "parts are"} still being photographed and will appear here`,
      box: { x: left, y: topEdge - M.pendingGap - h, w: right - left, h },
    };
    return { sections, bands, pending, box: { x: left, y: pending.box.y, w: right - left, h: bottom - pending.box.y } };
  }
  return { sections, bands, box: { x: left, y: topEdge, w: right - left, h: bottom - topEdge } };
}

/**
 * Where a picture is drawn inside its cell: at its own width-to-height ratio, never stretched or squashed in either axis, at the
 * cell's size when the two agree, else as large as fits, from the cell's top left corner.
 */
export function fitPicture(cell: Box, natural: { w: number; h: number }): Box {
  if (natural.w <= 0 || natural.h <= 0) return cell;
  const scale = Math.min(cell.w / natural.w, cell.h / natural.h);
  return { x: cell.x, y: cell.y, w: natural.w * scale, h: natural.h * scale };
}

/** Room kept around a part fitted beside the side list: the surface's own fit margin (`FIT_PADDING` in canvas-surface.tsx). */
export const BESIDE_PAD = 120;
/**
 * The surface's fixed smallest zoom (`MIN_ZOOM` in canvas-surface.tsx). Beside the list it holds against width only: a layout
 * too wide at it opens with the list hidden (`layoutFitsBeside`), and a layout too tall for it is fitted lower, as the surface's
 * own floor lets a whole board fit (`zoomFloor`).
 */
const BESIDE_MIN_ZOOM = 0.04;

/**
 * A part fitted into the area right of the side list, never under it: the zoom that fits `card` in the window less the list
 * (`left`, its right edge in window pixels), never magnified, and the box whose centre, centred in the whole window at that zoom
 * (the surface's `centre`), puts the card in the middle of the free area. Null when the list leaves less than half the window,
 * as at phone width: the part is then fitted to the whole window.
 */
export function fitBeside(card: Box, view: { w: number; h: number }, left: number): { box: Box; zoom: number } | null {
  const free = view.w - left;
  if (!fitsBeside(view.w, left)) return null;
  const tall = (view.h - BESIDE_PAD * 2) / Math.max(1, card.h);
  const zoom = Math.max(
    Math.min(BESIDE_MIN_ZOOM, tall),
    Math.min((free - BESIDE_PAD * 2) / Math.max(1, card.w), tall, 1),
  );
  return { box: { ...card, x: card.x - left / (2 * zoom) }, zoom };
}

/** Whether anything is fitted beside the side list: only while the list (its right edge at `left`) leaves half the window. */
export const fitsBeside = (viewW: number, left: number): boolean => left > 0 && viewW - left >= viewW / 2;

/**
 * Whether the whole layout (`box`) fits right of the side list: `fitBeside` fits it there, and at the zoom it lands on (the
 * surface's smallest zoom can hold it above the zoom that would fit) it is no wider than the area right of the list. When it is
 * wider, its left edge lands under the list and its right edge past the window, so the canvas opens with the list hidden.
 */
export function layoutFitsBeside(box: Box, view: { w: number; h: number }, left: number): boolean {
  const beside = fitBeside(box, view, left);
  return beside !== null && box.w * beside.zoom <= view.w - left;
}

/**
 * The box whose plain fit (the surface's `frame`: its own margin, never magnified, centred in the window) lands `box` exactly
 * where `fitBeside` puts it, so the opening fit and Fit Everything keep the whole layout right of the list; `box` itself when
 * nothing fits beside the list. Where the layout is too wide for that area even at the smallest zoom (`layoutFitsBeside`), the
 * canvas opens with the list hidden.
 */
export function besideFrame(box: Box, view: { w: number; h: number }, left: number): Box {
  const beside = fitBeside(box, view, left);
  if (!beside) return box;
  /* `frame` takes the smaller of the width and height zooms: this width makes the width's zoom exactly `fitBeside`'s. */
  const w = Math.max(box.w, (view.w - BESIDE_PAD * 2) / beside.zoom);
  return { x: beside.box.x + box.w / 2 - w / 2, y: box.y, w, h: box.h };
}

/* ---------------------------------------------------------------------------------------------------------------------
 * Foundations drawn from the design code's data, never from pictures: a group of token sheets (`kind: "tokens"`, each row a token's
 * name, its code as written and its comment) becomes one sheet laid out the way design systems show it. Colors as a swatch grid
 * (the base palette first, then the colors named for a use, each saying the base color it stands for), type as one ramp (each style
 * once, largest first, sample text at its size), spacing, corner radius and sizes each as one measured scale (equal values one step
 * listing every name), motion as a compact list.
 *
 * The sheet is a list of plain marks (filled boxes and single lines of text) placed in world pixels, so the page draws it as
 * elements and a comment's picture draws the very same marks on a canvas.
 * ------------------------------------------------------------------------------------------------------------------- */

export type FoundationKind = "colors" | "type" | "scale" | "radius" | "list";

/** One mark on a Foundations sheet: a filled box (a swatch, a bar, a corner) or one line of text. */
export type FoundationMark =
  | { t: "box"; x: number; y: number; w: number; h: number; fill: string; radius?: number; stroke?: string; strokeW?: number }
  | { t: "text"; x: number; y: number; h: number; text: string; size: number; weight: number; color: string; family?: string };

export type FoundationSheet = { w: number; h: number; marks: FoundationMark[] };

/** The Foundations groups drawn from data, and how each draws; any other group keeps its pictures. */
export const FOUNDATION_KINDS: Record<string, FoundationKind> = {
  Colors: "colors",
  Type: "type",
  "Text styles": "type",
  Spacing: "scale",
  "Corner radius": "radius",
  Sizes: "scale",
  Motion: "list",
};

const TOKEN_INK = "hsl(180 15% 5.5%)";
const GLYPH = "#5f707a";
const RULE = "#eef2f4";
const EDGE = "#dfe5e8";
const BAR = "#20a9b9";
const FONT = "Inter, system-ui, sans-serif";

const F = {
  padX: 28,
  padY: 24,
  title: 15,
  titleGap: 14,
  name: 13,
  code: 12,
  line: 17,
  tileW: 152,
  swatchH: 64,
  tileGap: 16,
  sectionGap: 32,
  rampLabel: 300,
  rampGap: 32,
  rowPad: 12,
  stepValue: 64,
  barMax: 200,
  namesW: 280,
  columnGap: 48,
  /* The fewest steps a scale's column holds before another column starts. */
  stepsPerColumn: 4,
  listName: 260,
  listValue: 420,
} as const;

/** A line's width in world pixels, read from its letters (the layout runs without a DOM). */
const widthOf = (text: string, size: number, factor = 0.58) => Math.ceil(text.length * size * factor);

/** Words wrapped into lines no wider than `width`. */
export function wrapWords(text: string, size: number, width: number): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(" ")) {
    const next = line ? `${line} ${word}` : word;
    if (line && widthOf(next, size) > width) {
      lines.push(line);
      line = word;
    } else line = next;
  }
  if (line) lines.push(line);
  return lines.length > 0 ? lines : [""];
}

/** Every token row of the design code by its name, so an alias in one group reads its value from another. */
export type TokenIndex = Map<string, SystemRow>;
export function tokenIndex(sets: SystemManifestSet[]): TokenIndex {
  const index: TokenIndex = new Map();
  for (const set of sets) if (set.kind === "tokens") for (const block of set.blocks) for (const row of block.rows) if (!index.has(row.label)) index.set(row.label, row);
  return index;
}

/** The token a row stands for ("= neutral500" names neutral500), or null for a row with a value of its own. */
export function aliasOf(row: SystemRow, index: TokenIndex): string | null {
  const m = /^=\s*([A-Za-z0-9_-]+)$/.exec(tokenValue(row.value ?? ""));
  /* `Color.white` reads "= white" but is a value of its own unless another token has that name. */
  return m && m[1] !== row.label && index.has(m[1]) ? m[1] : null;
}

/** The row an alias ends at, following aliases through the index; the row itself when it is no alias or the chain breaks. */
function baseOf(row: SystemRow, index: TokenIndex): SystemRow {
  let at = row;
  for (let i = 0; i < 8; i += 1) {
    const name = aliasOf(at, index);
    const next = name ? index.get(name) : undefined;
    if (!next || next === at) break;
    at = next;
  }
  return at;
}

/** A color's hex from its comment or code: `#F5EDEA`, `Color(red: 0.96, green: 0.93, blue: 0.92)`, `Color.white`. */
export function colorOf(row: SystemRow, index: TokenIndex): string | null {
  const base = baseOf(row, index);
  const text = `${base.note ?? ""} ${base.value ?? ""}`;
  const hex = /#([0-9A-Fa-f]{6}|[0-9A-Fa-f]{3})\b/.exec(text);
  if (hex) return `#${hex[1].toUpperCase()}`;
  const v = base.value ?? "";
  const rgb = /red:\s*([\d.]+)(\/255)?,\s*green:\s*([\d.]+)(?:\/255)?,\s*blue:\s*([\d.]+)(?:\/255)?/.exec(v);
  if (rgb) {
    const scale = rgb[2] ? 1 / 255 : 1;
    const hex2 = (n: string) => Math.max(0, Math.min(255, Math.round(Number(n) * scale * 255))).toString(16).padStart(2, "0");
    return `#${hex2(rgb[1])}${hex2(rgb[3])}${hex2(rgb[4])}`.toUpperCase();
  }
  if (/\bwhite\b/.test(v)) return "#FFFFFF";
  if (/\bblack\b/.test(v)) return "#141414";
  /* A web color the browser reads as it is. */
  if (/^(?:oklch|oklab|rgb|rgba|hsl|hsla|lab|lch)\(/.test(v.trim())) return v.trim();
  return null;
}

/** A length's number: the value itself (`16`, `16px`, `1rem`) or the one an alias stands for. */
export function numberOf(row: SystemRow, index: TokenIndex): number | null {
  const base = baseOf(row, index);
  const v = (base.value ?? "").trim();
  const plain = /^(-?\d*\.?\d+)\s*(px|pt|rem|em)?$/.exec(v);
  return plain ? Math.round(Number(plain[1]) * (plain[2] === "rem" || plain[2] === "em" ? 16 : 1) * 100) / 100 : null;
}

/** A type style read from its code: its size, weight and family, or null without a size. */
export function typeOf(row: SystemRow, index: TokenIndex): { size: number; weight: number; rounded: boolean; words: string } | null {
  const base = baseOf(row, index);
  const v = base.value ?? "";
  const size = /size:\s*(\d+(?:\.\d+)?)/.exec(v) ?? /^(\d+(?:\.\d+)?)\s*(?:px|pt)?$/.exec(v.trim()) ?? /(\d+(?:\.\d+)?)\s*px/.exec(row.note ?? "");
  if (!size) return null;
  const names: Record<string, number> = { ultraLight: 200, thin: 100, light: 300, regular: 400, medium: 500, semibold: 600, bold: 700, heavy: 800, black: 900 };
  const named = /weight:\s*\.(\w+)/.exec(v)?.[1] ?? /\b(ultraLight|thin|light|regular|medium|semibold|bold|heavy|black)\b/i.exec(row.note ?? "")?.[1];
  const weight = named ? (names[named] ?? names[named.toLowerCase()] ?? 400) : 400;
  const rounded = /design:\s*\.rounded/.test(v) || /\brounded\b/.test(row.note ?? "");
  /* A line height the comment gives as code (`line calc(1.25/.875)`, `line 1.5`) reads as pixels against the size. */
  const said = /line\s+(calc\(\s*\d*\.?\d+\s*\/\s*\d*\.?\d+\s*\)|\d*\.?\d+(?:px)?)/.exec(row.note ?? "")?.[1];
  const ratio = said ? (/^calc/.test(said) ? said.replace(/[^\d./]/g, "").split("/").map(Number).reduce((a, b) => a / b) : /px$/.test(said) ? null : Number(said)) : null;
  const line = said ? (ratio === null ? Number(said.replace("px", "")) : Math.round(Number(size[1]) * ratio * 100) / 100) : null;
  const words = [
    `${Number(size[1])}`,
    line !== null && Number.isFinite(line) ? `line ${line}` : null,
    named ? named[0].toLowerCase() + named.slice(1) : null,
    rounded ? "rounded" : null,
  ]
    .filter(Boolean)
    .join(" · ");
  return { size: Number(size[1]), weight, rounded, words };
}

type Sheet = { marks: FoundationMark[]; w: number; h: number };
const text = (x: number, y: number, value: string, size: number, weight: number, color: string, family?: string): FoundationMark => ({
  t: "text",
  x,
  y,
  h: Math.round(size * 1.3),
  text: value,
  size,
  weight,
  color,
  ...(family ? { family } : {}),
});

/** A row's code as a person reads it: an alias as "= name", a call without its type's prefix. */
function readable(row: SystemRow): string {
  return tokenValue(row.value ?? "")
    .replace(/\b(?:Animation|DesignTokens|Color|Font|View)\./g, "")
    .trim();
}

/** Every row of the group's sheets, each name once, in declared order. */
function rowsOf(sets: SystemManifestSet[]): SystemRow[] {
  const seen = new Set<string>();
  const out: SystemRow[] = [];
  for (const set of sets)
    for (const block of set.blocks)
      for (const row of block.rows) {
        if (seen.has(row.label)) continue;
        seen.add(row.label);
        out.push(row);
      }
  return out;
}

function colorsSheet(rows: SystemRow[], index: TokenIndex, room: number): Sheet {
  const base = rows.filter((row) => aliasOf(row, index) === null);
  const semantic = rows.filter((row) => aliasOf(row, index) !== null);
  const marks: FoundationMark[] = [];
  let y = F.padY;
  let w = 0;
  const grid = (title: string, list: SystemRow[]) => {
    if (list.length === 0) return;
    if (y > F.padY) y += F.sectionGap;
    marks.push(text(F.padX, y, title, F.title, 600, TOKEN_INK));
    y += Math.round(F.title * 1.4) + F.titleGap;
    /* As many swatches to a line as the document's width holds. */
    const per = Math.max(1, Math.min(list.length, Math.floor((room - F.padX * 2 + F.tileGap) / (F.tileW + F.tileGap))));
    let rowH = 0;
    list.forEach((row, i) => {
      const c = i % per;
      if (c === 0 && i > 0) {
        y += rowH + F.tileGap;
        rowH = 0;
      }
      const x = F.padX + c * (F.tileW + F.tileGap);
      const fill = colorOf(row, index);
      marks.push({ t: "box", x, y, w: F.tileW, h: F.swatchH, fill: fill ?? "#f4f6f7", radius: 10, stroke: EDGE, strokeW: 1 });
      let ty = y + F.swatchH + 8;
      for (const line of breakLong(row.label, F.name, F.tileW)) {
        marks.push(text(x, ty, line, F.name, 600, TOKEN_INK));
        ty += Math.round(F.name * 1.3);
      }
      const alias = aliasOf(row, index);
      marks.push(text(x, ty, alias ? `= ${alias}` : (fill ?? readable(row)), F.code, 400, GLYPH));
      ty += F.line;
      rowH = Math.max(rowH, ty - y);
      w = Math.max(w, x + F.tileW);
    });
    y += rowH;
  };
  grid("Base palette", base);
  grid("Semantic", semantic);
  return { marks, w: w + F.padX, h: y + F.padY };
}

/** A long name broken where its letters run past `width`, at a capital when it can, on up to two lines. */
function breakLong(name: string, size: number, width: number): string[] {
  if (widthOf(name, size) <= width) return [name];
  const fit = Math.max(1, Math.floor(width / (size * 0.58)));
  let cut = fit;
  for (let i = fit; i > fit / 2; i -= 1)
    if (/[A-Z_-]/.test(name[i] ?? "")) {
      cut = i;
      break;
    }
  const rest = name.slice(cut);
  return [name.slice(0, cut), widthOf(rest, size) <= width ? rest : `${rest.slice(0, Math.max(1, fit - 1))}…`];
}

function typeSheet(rows: SystemRow[], index: TokenIndex, room: number): Sheet {
  /* A style named after another group's style (`titleFont` for `title`) draws as that style. */
  const linked = (row: SystemRow) => {
    const own = typeOf(row, index);
    if (own) return { style: own, uses: aliasOf(row, index) };
    const stem = row.label.replace(/Font$/, "");
    const other = stem !== row.label ? index.get(stem) : undefined;
    const style = other ? typeOf(other, index) : null;
    return style ? { style, uses: stem } : null;
  };
  type Step = { row: SystemRow; style: NonNullable<ReturnType<typeof typeOf>>; names: string[] };
  const steps = new Map<string, Step>();
  const loose: SystemRow[] = [];
  for (const row of rows) {
    const found = linked(row);
    if (!found) {
      loose.push(row);
      continue;
    }
    /* An alias joins the style it stands for, so each style is drawn once with every name that uses it. */
    const target = aliasOf(row, index) ? baseOf(row, index) : row;
    const key = steps.has(target.label) || target !== row ? target.label : row.label;
    const step = steps.get(key);
    if (step) {
      if (row !== step.row) step.names.push(row.label);
    } else steps.set(key, { row: target === row ? row : target, style: found.style, names: target === row ? [] : [row.label] });
  }
  const ordered = [...steps.values()].sort((a, b) => b.style.size - a.style.size || b.style.weight - a.style.weight);
  const marks: FoundationMark[] = [];
  let y: number = F.padY;
  let w = 0;
  const sample = "The quick brown fox jumps";
  /* The ramp reads largest first down each column, then on into the next, as many columns as the width holds. */
  const columnW = F.rampLabel + F.rampGap + Math.max(0, ...ordered.map((step) => widthOf(sample, step.style.size, 0.62)));
  const columns = Math.max(1, Math.min(Math.floor((room - F.padX * 2 + F.columnGap) / (columnW + F.columnGap)), Math.ceil(ordered.length / 5)));
  const perColumn = Math.ceil(ordered.length / columns);
  let bottom: number = y;
  ordered.forEach((step, i) => {
    const x0 = F.padX + Math.floor(i / perColumn) * (columnW + F.columnGap);
    if (i % perColumn === 0) y = F.padY;
    else {
      marks.push({ t: "box", x: x0, y, w: columnW, h: 1, fill: RULE });
      y += 1;
    }
    y += F.rowPad;
    const left: FoundationMark[] = [];
    let ly = y;
    left.push(text(x0, ly, step.row.label, F.name, 600, TOKEN_INK));
    ly += Math.round(F.name * 1.3);
    left.push(text(x0, ly, step.style.words, F.code, 400, GLYPH));
    ly += F.line;
    if (step.names.length > 0)
      for (const line of wrapWords(`Also ${step.names.join(", ")}`, F.code, F.rampLabel)) {
        left.push(text(x0, ly, line, F.code, 400, GLYPH));
        ly += F.line;
      }
    const sampleH = Math.round(step.style.size * 1.3);
    const rowH = Math.max(ly - y, sampleH);
    const sx = x0 + F.rampLabel + F.rampGap;
    marks.push(...left);
    marks.push({
      t: "text",
      x: sx,
      y: y + (rowH - sampleH) / 2,
      h: sampleH,
      text: sample,
      size: step.style.size,
      weight: step.style.weight,
      color: TOKEN_INK,
      family: step.style.rounded ? `ui-rounded, "SF Pro Rounded", ${FONT}` : FONT,
    });
    w = Math.max(w, x0 + columnW);
    y += rowH + F.rowPad;
    bottom = Math.max(bottom, y);
  });
  y = bottom;
  if (loose.length > 0) {
    const list = listSheet(loose, room, y + (ordered.length > 0 ? F.sectionGap : 0) - F.padY, ordered.length > 0 ? "Not measured" : null);
    marks.push(...list.marks);
    w = Math.max(w, list.w - F.padX);
    y = list.h - F.padY;
  }
  return { marks, w: w + F.padX, h: y + F.padY };
}

function scaleSheet(rows: SystemRow[], index: TokenIndex, radius: boolean, unit: string, room: number): Sheet {
  const byValue = new Map<number, string[]>();
  const loose: SystemRow[] = [];
  for (const row of rows) {
    const n = numberOf(row, index);
    if (n === null) loose.push(row);
    else byValue.set(n, [...(byValue.get(n) ?? []), row.label]);
  }
  const steps = [...byValue.entries()].sort((a, b) => a[0] - b[0]);
  const largest = Math.max(1, ...steps.map(([n]) => n));
  const shapeW = radius ? 56 : Math.min(F.barMax, Math.max(24, largest));
  /* As many columns as the document's width holds, a few steps each at least, so the scale reads across rather than down. */
  const columnW = F.stepValue + 12 + shapeW + 16 + F.namesW;
  const fits = Math.floor((room - F.padX * 2 + F.columnGap) / (columnW + F.columnGap));
  const columns = Math.max(1, Math.min(fits, Math.ceil(steps.length / F.stepsPerColumn)));
  const perColumn = Math.ceil(steps.length / columns);
  const marks: FoundationMark[] = [];
  let bottom: number = F.padY;
  for (let c = 0; c < columns; c += 1) {
    const x = F.padX + c * (columnW + F.columnGap);
    let y: number = F.padY;
    for (const [n, names] of steps.slice(c * perColumn, (c + 1) * perColumn)) {
      const lines = wrapWords(names.join(", "), F.code, F.namesW);
      const shapeH = radius ? 56 : 12;
      const rowH = Math.max(lines.length * F.line, shapeH, F.name * 1.3) + F.rowPad;
      const mid = y + rowH / 2;
      marks.push(text(x, mid - (F.name * 1.3) / 2, `${n} ${unit}`, F.name, 600, TOKEN_INK));
      const sx = x + F.stepValue + 12;
      if (radius) marks.push({ t: "box", x: sx, y: mid - shapeH / 2, w: shapeW, h: shapeH, fill: "#e8f6f8", radius: Math.min(n, shapeW / 2), stroke: BAR, strokeW: 2 });
      else marks.push({ t: "box", x: sx, y: mid - shapeH / 2, w: Math.max(2, largest > F.barMax ? (n / largest) * F.barMax : n), h: shapeH, fill: BAR, radius: 2 });
      let ty = mid - (lines.length * F.line) / 2;
      for (const line of lines) {
        marks.push(text(sx + shapeW + 16, ty + (F.line - F.code * 1.3) / 2, line, F.code, 400, GLYPH));
        ty += F.line;
      }
      y += rowH;
    }
    bottom = Math.max(bottom, y);
  }
  let w = F.padX + columns * columnW + (columns - 1) * F.columnGap;
  if (steps.length === 0) w = F.padX;
  if (loose.length > 0) {
    const list = listSheet(loose, room, bottom + (steps.length > 0 ? F.sectionGap : 0) - F.padY, steps.length > 0 ? "Other values" : null);
    marks.push(...list.marks);
    w = Math.max(w, list.w - F.padX);
    bottom = list.h - F.padY;
  }
  return { marks, w: w + F.padX, h: bottom + F.padY };
}

/**
 * A compact list: each token's name and its code, in columns of about a dozen, a long value wrapped. `top` places it under
 * another drawing on the same sheet; `title` heads it there.
 */
function listSheet(rows: SystemRow[], room: number, top = 0, title: string | null = null): Sheet {
  const marks: FoundationMark[] = [];
  let y0 = F.padY + top;
  if (title) {
    marks.push(text(F.padX, y0, title, F.title, 600, TOKEN_INK));
    y0 += Math.round(F.title * 1.4) + F.titleGap;
  }
  const values = rows.map((row) => readable(row));
  const valueW = Math.min(F.listValue, Math.max(40, ...values.map((one) => widthOf(one, F.code))));
  const nameW = Math.min(F.listName, Math.max(80, ...rows.map((row) => widthOf(row.label, F.name))));
  const columnW = nameW + 16 + valueW;
  const fits = Math.floor((room - F.padX * 2 + F.columnGap) / (columnW + F.columnGap));
  const columns = Math.max(1, Math.min(fits, Math.ceil(rows.length / 6)));
  const per = Math.ceil(rows.length / columns);
  let bottom = y0;
  for (let c = 0; c < columns; c += 1) {
    const x = F.padX + c * (columnW + F.columnGap);
    let y = y0;
    rows.slice(c * per, (c + 1) * per).forEach((row, i) => {
      const at = c * per + i;
      const lines = values[at] ? wrapWords(values[at], F.code, valueW) : [""];
      const rowH = Math.max(F.name * 1.3, lines.length * F.line) + 10;
      marks.push(text(x, y + 5, row.label, F.name, 600, TOKEN_INK));
      let ty = y + 5 + (F.name * 1.3 - F.code * 1.3) / 2;
      for (const line of lines) {
        marks.push(text(x + nameW + 16, ty, line, F.code, 400, GLYPH));
        ty += F.line;
      }
      y += rowH;
    });
    bottom = Math.max(bottom, y);
  }
  return { marks, w: F.padX * 2 + columns * columnW + (columns - 1) * F.columnGap, h: bottom + F.padY };
}

/**
 * One group's Foundations sheet, or null when the group is not drawn from data: not a Foundations group this file knows, not all
 * token sheets, or no row with a value to read.
 */
export function foundationSheet(group: string, sets: SystemManifestSet[], index: TokenIndex, unit = "px", room = 2600): FoundationSheet | null {
  const kind = FOUNDATION_KINDS[group];
  if (!kind || sets.length === 0 || !sets.every((set) => set.kind === "tokens")) return null;
  const rows = rowsOf(sets);
  if (!rows.some((row) => row.value || row.note)) return null;
  const sheet =
    kind === "colors"
      ? colorsSheet(rows, index, room)
      : kind === "type"
        ? typeSheet(rows, index, room)
        : kind === "list"
          ? listSheet(rows, room)
          : scaleSheet(rows, index, kind === "radius", unit, room);
  return { w: Math.ceil(sheet.w), h: Math.ceil(sheet.h), marks: sheet.marks };
}
