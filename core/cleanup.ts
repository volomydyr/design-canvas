/**
 * The Cleanup tab's data and layout: the items `components.mjs audit` writes (design-canvas/generated/cleanup.json, see
 * tool/cleanup.mjs), laid out in the Design System tab's proportions. One section per kind of problem, each item a card under
 * its title and suggestion, its pictures side by side with a caption each. Pure, so the tests read it without a browser.
 */
import { SYSTEM_METRICS as M, type SystemPartUse } from "./system";

export type CleanupKind = "copies" | "alike" | "names" | "unused" | "tokens";

/** One picture of an item: a Design System cell (`set`, `cell`, `hash`) or a crop cut from a screen (`src` under `_cleanup/`). */
export type CleanupPicture = {
  src: string;
  w: number;
  h: number;
  caption: string;
  set?: string;
  cell?: string;
  hash?: string;
  canvas?: string;
  screenId?: string;
};

export type CleanupItem = {
  id: string;
  kind: CleanupKind;
  title: string;
  suggestion: string;
  pictures: CleanupPicture[];
  /** A copies item's screens say where its copies are on each, in the screen's points (`points`), or an older file's picture pixels. */
  screens: Array<{ canvas: string; screenId: string; points?: boolean; boxes?: Array<{ x: number; y: number; w: number; h: number }> }>;
  files: string[];
  /** Fixed: the audit no longer finds it, and it stays, with its last pictures, while a note on it waits for Approve. */
  fixed?: boolean;
  /** A design token item: the tokens it is about, each drawn from its value, and the values written by hand (`hard-coded`). */
  tokens?: Array<{ name: string; value: string; kind?: string }>;
  uses?: Array<{ value: string }>;
};

/** `uses`: a few screens each item is seen on, by item id, for its "Where it's used" (served with the file, never stored). */
export type CleanupFile = {
  builtAt?: string;
  items: CleanupItem[];
  kept?: number;
  uses?: Record<string, SystemPartUse[]>;
  /** Each item's copies on screens, by item id, for its tiles (served with the file, never stored). */
  instances?: Record<string, CleanupInstance[]>;
};

/** The sections, in the order a person cleans up: what screens draw by hand, then parts twice, then names, then the unused. */
export const CLEANUP_SECTIONS: Array<{ kind: CleanupKind; title: string }> = [
  { kind: "copies", title: "Hand-Drawn Copies" },
  { kind: "alike", title: "Parts That Look Alike" },
  { kind: "names", title: "One Name, Several Files" },
  { kind: "unused", title: "Parts Nothing Uses" },
  { kind: "tokens", title: "Design Tokens" },
];

/**
 * A token value's color as CSS, or null when the value is not one written out: hex (`#abc`, `#aabbcc`, `0xaabbcc`), `rgb()` and
 * `rgba()`, SwiftUI's `Color(red:green:blue:)` in fractions of 1 or of 255, `Color.white` and `Color.black`, each with an
 * `opacity`. A value that names another token reads as no color: the card writes it out instead.
 */
export function tokenColor(value: string): string | null {
  const text = String(value ?? "");
  const opacity = /(?:opacity[:(]\s*)([\d.]+)/.exec(text);
  const alpha = opacity ? Math.max(0, Math.min(1, Number(opacity[1]))) : 1;
  const hex = /(?:#|0x)([0-9a-fA-F]{6}|[0-9a-fA-F]{3})\b/.exec(text);
  if (hex) {
    const full = hex[1].length === 3 ? hex[1].replace(/./g, (one) => one + one) : hex[1];
    const [r, g, b] = [0, 2, 4].map((at) => parseInt(full.slice(at, at + 2), 16));
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }
  if (/^\s*rgba?\(/.test(text)) return text.trim();
  const channel = (name: string) => {
    const found = new RegExp(`${name}:\\s*([\\d.]+)(?:\\s*/\\s*([\\d.]+))?`).exec(text);
    if (!found) return null;
    const part = Number(found[1]) / (found[2] ? Number(found[2]) : 1);
    return Math.round(Math.max(0, Math.min(1, part)) * 255);
  };
  const [r, g, b] = [channel("red"), channel("green"), channel("blue")];
  if (r !== null && g !== null && b !== null) return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  if (/^\s*Color\.white\b/.test(text)) return `rgba(255, 255, 255, ${alpha})`;
  if (/^\s*Color\.black\b/.test(text)) return `rgba(0, 0, 0, ${alpha})`;
  return null;
}

/** One copy of an item on a screen (served beside the file, `cleanupInstances` in shots-route.ts): its screen's picture and its box. */
export type CleanupInstance = {
  canvas: string;
  screenId: string;
  label: string;
  hash: string;
  w: number;
  h: number;
  box: { x: number; y: number; w: number; h: number };
  /** The box is in the picture's own pixels (a device's), not in the CSS pixels of `w` and `h`. */
  pixels?: true;
};

export const CLEANUP_METRICS = {
  /** An item's title, its suggestion under it, and the room they take at the top of its card. */
  title: M.setTitle,
  suggestion: 15,
  header: 72,
  /** The item's card: its padding all round, holding its header and its tiles. */
  cardPad: M.cardPad,
  /** A tile: the white square a picture sits on, its padding, the gap between tiles, and its label under it. */
  tilePad: 12,
  pictureGap: 24,
  caption: M.label,
  captionGap: 8,
  captionHeight: 16,
  /** A tile no narrower than this. Every picture is drawn at one shared scale, its true size, never fitted to its tile. */
  scale: 1,
  minSlot: 140,
  /** A copy cut from its screen keeps this much of the screen round its box. */
  cropPad: 6,
  /** A card no narrower than its header needs, so a title and its verdict buttons fit over small tiles. */
  minCard: 520,
  verdictRoom: 260,
  usesRoom: 150,
  titleChar: 12.5,
  /** A design token: a color as a swatch, any other value written out, at most `tokensShown` of them. */
  swatch: 64,
  tokenText: { char: 8, pad: 24, max: 320, h: 40 },
  tokensShown: 12,
  /** A card with no picture (a part that does not render alone) still shows where its picture would be. */
  emptyPicture: { w: 240, h: 120 },
  /** Clear space between two items, and how wide a line of tiles or of items runs before it wraps. */
  itemGap: 120,
  tileRow: 1600,
  rowWidth: M.rowWidth,
} as const;

type Box = { x: number; y: number; w: number; h: number };
/** A tile's picture: a picture of the item, or a copy cut from its screen's picture (`crop`: the screen and the box shown). */
export type CleanupLaidPicture = {
  picture: CleanupPicture | null;
  /** A design token drawn from its value: a swatch of `color`, or `value` written out when it is no color. */
  token?: { value: string; color: string | null };
  crop?: { instance: CleanupInstance; scale: number };
  caption: string;
  /** The white tile, the picture inside it, and the label under the tile. */
  tile: Box;
  box: Box;
  captionBox: Box;
};
export type CleanupLaidItem = { item: CleanupItem; titleBox: Box; card: Box; pictures: CleanupLaidPicture[] };
export type CleanupLaidSection = { kind: CleanupKind; title: string; panel: Box; titleBox: Box; items: CleanupLaidItem[] };
export type CleanupLayout = { sections: CleanupLaidSection[]; box: Box };

/** A design token item's tiles: each token from its value with its name under it; with no token, the values written by hand. */
function tokenDrafts(item: CleanupItem) {
  const C = CLEANUP_METRICS;
  const named = (item.tokens ?? []).map((one) => ({ value: String(one.value ?? ""), caption: String(one.name ?? "") }));
  const loose = [...new Set((item.uses ?? []).map((one) => String(one.value ?? "")).filter(Boolean))].map((value) => ({ value, caption: value }));
  return (named.length > 0 ? named : loose).slice(0, C.tokensShown).map(({ value, caption }) => {
    const color = tokenColor(value);
    const w = color ? C.swatch : Math.min(C.tokenText.max, value.length * C.tokenText.char + C.tokenText.pad);
    const h = color ? C.swatch : C.tokenText.h;
    return { picture: null, token: { value, color }, caption, w, h };
  });
}

/**
 * Each item one card: its title and suggestion at the top, then its instances as separate tiles, each a white square holding one
 * picture with its label under it, wrapping after `tileRow`. A copy found on screens is shown once per copy, cut to its own box
 * from its screen's picture (`instances`); a part is its own picture. Items wrap into rows with clear space between them; each
 * kind of problem is a section panel, sections stacked.
 */
export function layoutCleanup(file: CleanupFile | null): CleanupLayout {
  const C = CLEANUP_METRICS;
  const sections: CleanupLaidSection[] = [];
  let top = 0;
  for (const { kind, title } of CLEANUP_SECTIONS) {
    const items = (file?.items ?? []).filter((item) => item.kind === kind);
    if (items.length === 0) continue;
    const titleBox = { x: M.panelPad, y: top + M.panelPad, w: C.rowWidth, h: M.sectionTitle * 1.05 };
    let x = M.panelPad;
    let y = titleBox.y + titleBox.h + M.sectionTitleGap;
    let rowHeight = 0;
    let widest = 0;
    const laid: CleanupLaidItem[] = [];
    for (const item of items) {
      /* The tiles, before they are placed: what each shows and at what size. */
      const instances = file?.instances?.[item.id] ?? [];
      const drafts: Array<{ picture: CleanupPicture | null; crop?: { instance: CleanupInstance; scale: number }; token?: { value: string; color: string | null }; caption: string; w: number; h: number }> =
        item.kind === "tokens"
          ? tokenDrafts(item)
          : instances.length > 0
          ? instances.map((instance) => {
              const w = instance.box.w + C.cropPad * 2;
              const h = instance.box.h + C.cropPad * 2;
              const scale = C.scale;
              return { picture: null, crop: { instance, scale }, caption: instance.label, w: w * scale, h: h * scale };
            })
          : (item.pictures.length > 0 ? item.pictures : [null]).map((picture) => {
              const size = picture ? { w: picture.w, h: picture.h } : C.emptyPicture;
              const scale = C.scale;
              return { picture, caption: picture?.caption ?? "Does not render alone", w: size.w * scale, h: size.h * scale };
            });
      /* The tiles in lines of up to `tileRow`, each line as tall as its tallest tile. */
      const slotW = (one: { w: number }) => Math.max(one.w + C.tilePad * 2, C.minSlot);
      const lines: number[][] = [];
      let lineW = 0;
      drafts.forEach((one, i) => {
        const w = slotW(one);
        if (lines.length > 0 && lineW + C.pictureGap + w <= C.tileRow) {
          lines[lines.length - 1].push(i);
          lineW += C.pictureGap + w;
        } else {
          lines.push([i]);
          lineW = w;
        }
      });
      const tilesW = Math.max(0, ...lines.map((line) => line.reduce((sum, i) => sum + slotW(drafts[i]), 0) + C.pictureGap * (line.length - 1)));
      const titleW = item.title.length * C.titleChar + C.verdictRoom + ((file?.uses?.[item.id]?.length ?? 0) > 0 ? C.usesRoom : 0);
      const cardW = Math.max(C.minCard, tilesW + C.cardPad * 2, titleW + C.cardPad * 2);
      const pictures: CleanupLaidPicture[] = [];
      let ty = C.cardPad + C.header;
      for (const line of lines) {
        const tallest = Math.max(...line.map((i) => drafts[i].h)) + C.tilePad * 2;
        let tx = C.cardPad;
        for (const i of line) {
          const one = drafts[i];
          const w = slotW(one);
          pictures.push({
            picture: one.picture,
            ...(one.crop ? { crop: one.crop } : {}),
            ...(one.token ? { token: one.token } : {}),
            caption: one.caption,
            tile: { x: tx, y: ty, w, h: tallest },
            box: { x: tx + (w - one.w) / 2, y: ty + (tallest - one.h) / 2, w: one.w, h: one.h },
            captionBox: { x: tx, y: ty + tallest + C.captionGap, w, h: C.captionHeight },
          });
          tx += w + C.pictureGap;
        }
        ty += tallest + C.captionGap + C.captionHeight + C.pictureGap;
      }
      const cardH = ty - C.pictureGap + C.cardPad;
      if (x > M.panelPad && x + cardW > M.panelPad + C.rowWidth) {
        x = M.panelPad;
        y += rowHeight + C.itemGap;
        rowHeight = 0;
      }
      /* Placed: the card at (x, y), its header inside its top. */
      const card = { x, y, w: cardW, h: cardH };
      const move = (box: Box) => ({ ...box, x: box.x + x, y: box.y + y });
      laid.push({
        item,
        titleBox: { x: x + C.cardPad, y: y + C.cardPad, w: cardW - C.cardPad * 2, h: C.header },
        card,
        pictures: pictures.map((one) => ({ ...one, tile: move(one.tile), box: move(one.box), captionBox: move(one.captionBox) })),
      });
      x += cardW + C.itemGap;
      rowHeight = Math.max(rowHeight, cardH);
      widest = Math.max(widest, x - C.itemGap);
    }
    const bottom = y + rowHeight + M.panelPad;
    /* At least as wide as its title reads, so a section of one small card still holds its heading. */
    const panel = { x: 0, y: top, w: Math.max(widest + M.panelPad, M.panelPad * 2 + title.length * M.sectionTitle * 0.55), h: bottom - top };
    sections.push({ kind, title, panel, titleBox, items: laid });
    top = bottom + M.sectionGap;
  }
  const w = Math.max(0, ...sections.map((section) => section.panel.x + section.panel.w));
  const h = Math.max(0, top - M.sectionGap);
  return { sections, box: { x: 0, y: 0, w, h } };
}
