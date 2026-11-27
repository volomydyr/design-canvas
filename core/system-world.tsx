"use client";

/**
 * The design system tab, drawn inside the same surface as every other tab: same pan, same zoom, same drag.
 *
 * A group (Buttons, Fields...) is a section panel, the same panel a group of screens is on the other tabs. Each component set is a
 * white sheet under its name, with "Where It's Used" and how many screens draw the part right after the name (the Cleanup tab's
 * outlined button): a grid of the part's variants as rows, named once down the left, by its states as columns, named once along the
 * top, hairlines between rows, every cell the part as the app draws it, "None" where a variant does not have a state, and its design
 * settings under the grid. The words are text drawn here, not baked into the pictures, so they stay sharp at any zoom.
 *
 * Nothing in this file is for the agent: it is the small visual part of the design system that a person looks at. Each card
 * takes comments the way a screen does (`CommentLayer`), filed under `system:<set id>`, and a new or changed part wears the
 * same edge a new or changed screen does.
 */
import { useState } from "react";

import { CommentLayer, type CommentPicture, type FramePin, type NewRegionComment } from "./canvas-comments";
import { CHANGED_EDGE, EvidenceLarge, FOOT_ROW, HoldBeforeButton, NEW_EDGE, OUTLINED, ROUND, statusLine } from "./canvas-frame";
import { Findable } from "./canvas-search";
import { useHoldBefore } from "./canvas-hold";
import { reviewable } from "./comments-client";
import type { CanvasShot } from "./types";
import { cn } from "./cn";
import { SYSTEM_SCREEN } from "./system-id.mjs";
import { CANVAS_SHOTS_ENDPOINT, systemShotUrl } from "./comments-client";
import {
  SYSTEM_CARD_SCALE as CARD_SCALE,
  SYSTEM_METRICS as M,
  fitPicture,
  type SystemLaidSet,
  type SystemLayout,
  type SystemNotePicture,
  type SystemPartUse,
} from "./system";
import type { FoundationMark } from "./system";

/** A held set's note picture, served by the shots route only for a held set with no picture left and a note on its card. */
const notePictureUrl = (canvas: string, set: string, note: SystemNotePicture) =>
  `${CANVAS_SHOTS_ENDPOINT}?canvas=${encodeURIComponent(canvas)}&system=${encodeURIComponent(set)}&note=${encodeURIComponent(note.id)}&v=${note.hash}`;

/** The Cleanup tab's "Where it's used" button height. */
const USES_SIZE = 32;

/**
 * "Where It's Used" as the frames' outlined round button, worded: the Cleanup tab's, beside an item's name. `count`, when known, is
 * how many captured screens draw the part, said after the words in the button's quiet grey.
 */
export function WhereItsUsed({ id, onOpen, count }: { id: string; onOpen: () => void; count?: number }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      onPointerDown={(event) => event.stopPropagation()}
      className={cn(ROUND, OUTLINED, "gap-2 whitespace-nowrap px-[14px] text-[13px]")}
      style={{ height: USES_SIZE, lineHeight: 1 }}
      aria-label={count ? `Where It's Used, ${screensText(count)}` : undefined}
      data-canvas-part-uses={id}
    >
      Where It's Used
      {count ? (
        <span className="tabular-nums text-[rgb(156_163_175)]" data-canvas-part-uses-count="">
          {count}
        </span>
      ) : null}
    </button>
  );
}

/** A part's screens as the large viewer's pictures: the screen's own picture, the part outlined where it is drawn. */
export const useItems = (uses: SystemPartUse[]) =>
  uses.map((one) => ({
    file: `${one.canvas}/${one.screenId}`,
    src: `/api/design-canvas/shots?canvas=${encodeURIComponent(one.canvas)}&id=${encodeURIComponent(one.screenId)}&v=${one.hash}`,
    w: one.w,
    h: one.h,
    name: one.label,
    source: one.canvasTitle,
    marks: one.boxes.map((box) => ({ x: box.x / one.w, y: box.y / one.h, w: box.w / one.w, h: box.h / one.h })),
  }));

const INK = "hsl(180 15% 5.5%)";
/** A sheet's quiet words (state names, settings' names), its hairlines, and its "None". */
const GLYPH = "#5f707a";
const RULE = "#eef2f4";
const NONE = "#b8c3c9";
/** How many screens draw a part, in words. */
const screensText = (n: number) => `${n} ${n === 1 ? "screen" : "screens"}`;
/** One hash for the whole card, from its cells' hashes (or a Foundations sheet's marks): it changes when anything on the card does. */
function cardHash(set: SystemLaidSet): string {
  if (set.note) return set.note.hash;
  let hash = 5381;
  if (set.foundation)
    for (const char of JSON.stringify(set.foundation.marks.map((mark) => (mark.t === "text" ? mark.text : mark.fill)))) hash = ((hash << 5) + hash + char.charCodeAt(0)) | 0;
  for (const block of set.blocks)
    for (const cell of block.cells)
      for (const char of `${cell.key}:${cell.shot.hash};`) hash = ((hash << 5) + hash + char.charCodeAt(0)) | 0;
  return (hash >>> 0).toString(16);
}

/** The card as one picture for a comment's handoff: the white card, its titles and labels, and every cell where it sits. */
function cardPicture(set: SystemLaidSet, canvas: string): CommentPicture {
  const { x: ox, y: oy, w, h } = set.card;
  return {
    w: w * CARD_SCALE,
    h: h * CARD_SCALE,
    hash: cardHash(set),
    draw: async (ctx) => {
      /* A held set with no picture left: the card is its note's saved picture, already at the card's scale. */
      if (set.note) {
        const image = new Image();
        image.src = notePictureUrl(canvas, set.id, set.note);
        try {
          await image.decode();
        } catch {
          return false;
        }
        ctx.drawImage(image, 0, 0, w * CARD_SCALE, h * CARD_SCALE);
        return true;
      }
      if (set.foundation) {
        ctx.save();
        ctx.scale(CARD_SCALE, CARD_SCALE);
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, w, h);
        drawMarks(ctx, set.foundation.marks, ox, oy);
        ctx.restore();
        return true;
      }
      const cells = set.blocks.flatMap((block) => block.cells);
      const images = await Promise.all(
        cells.map(async (cell) => {
          const image = new Image();
          image.src = systemShotUrl(canvas, set.id, cell.key, cell.shot.hash);
          try {
            await image.decode();
            return image;
          } catch {
            return null;
          }
        }),
      );
      if (images.some((image) => image === null)) return false;
      /* Scaled for the card only: the outline is drawn after, in the picture's own pixels. */
      ctx.save();
      ctx.scale(CARD_SCALE, CARD_SCALE);
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, w, h);
      ctx.textBaseline = "top";
      ctx.textAlign = "left";
      for (const block of set.blocks) {
        if (block.title && block.titleBox) {
          ctx.fillStyle = INK;
          ctx.font = `600 ${M.blockTitle}px Inter, system-ui, sans-serif`;
          ctx.fillText(block.title, block.titleBox.x - ox, block.titleBox.y - oy);
        }
        ctx.fillStyle = GLYPH;
        ctx.font = `600 ${M.stateLabel}px Inter, system-ui, sans-serif`;
        for (const label of block.columns) ctx.fillText(label.text, label.box.x - ox, label.box.y - oy);
        for (const row of block.rows) {
          if (row.rule) {
            ctx.fillStyle = RULE;
            ctx.fillRect(row.rule.x - ox, row.rule.y - oy, row.rule.w, row.rule.h);
          }
          if (row.text === null) continue;
          const lines = [row.value, row.note].filter((one): one is string => Boolean(one));
          let ty = row.box.y - oy + (row.box.h - M.variantLabel * 1.2 - lines.length * M.codeLine) / 2;
          ctx.fillStyle = INK;
          ctx.font = `600 ${M.variantLabel}px Inter, system-ui, sans-serif`;
          ctx.fillText(row.text, row.box.x - ox, ty, row.box.w);
          ty += M.variantLabel * 1.2 + (M.codeLine - M.codeText) / 2;
          ctx.fillStyle = GLYPH;
          ctx.font = `400 ${M.codeText}px Inter, system-ui, sans-serif`;
          for (const line of lines) {
            ctx.fillText(line, row.box.x - ox, ty, row.box.w);
            ty += M.codeLine;
          }
        }
        ctx.fillStyle = NONE;
        ctx.font = `400 ${M.noneText}px Inter, system-ui, sans-serif`;
        for (const none of block.nones) ctx.fillText("None", none.x - ox, none.y - oy + (none.h - M.noneText) / 2);
      }
      for (const one of set.settings) {
        const top = one.box.y - oy + (M.settingLine - M.settingText) / 2;
        ctx.fillStyle = GLYPH;
        ctx.font = `600 ${M.settingText}px Inter, system-ui, sans-serif`;
        ctx.fillText(one.label, one.box.x - ox, top);
        const at = ctx.measureText(one.label).width + 10;
        ctx.fillStyle = INK;
        ctx.font = `400 ${M.settingText}px Inter, system-ui, sans-serif`;
        /* Wrapped by words to the fact's width, as the page wraps it. */
        let line = "";
        let x = at;
        let y = top;
        for (const word of one.value.split(" ")) {
          const next = line ? `${line} ${word}` : word;
          if (line && x + ctx.measureText(next).width > one.box.w) {
            ctx.fillText(line, one.box.x - ox + x, y);
            line = word;
            x = 0;
            y += M.settingLine;
          } else line = next;
        }
        if (line) ctx.fillText(line, one.box.x - ox + x, y);
      }
      cells.forEach((cell, i) => {
        const at = fitPicture(cell.box, { w: images[i]!.naturalWidth, h: images[i]!.naturalHeight });
        ctx.drawImage(images[i]!, at.x - ox, at.y - oy, at.w, at.h);
      });
      ctx.restore();
      return true;
    },
  };
}

/** A Foundations sheet's marks on a comment's picture, the same boxes and lines of text the page draws. */
function drawMarks(ctx: CanvasRenderingContext2D, marks: FoundationMark[], ox: number, oy: number) {
  ctx.textBaseline = "middle";
  ctx.textAlign = "left";
  for (const mark of marks) {
    if (mark.t === "text") {
      ctx.fillStyle = mark.color;
      ctx.font = `${mark.weight} ${mark.size}px ${mark.family ?? "Inter, system-ui, sans-serif"}`;
      ctx.fillText(mark.text, mark.x - ox, mark.y - oy + mark.h / 2);
      continue;
    }
    ctx.beginPath();
    ctx.roundRect(mark.x - ox, mark.y - oy, mark.w, mark.h, mark.radius ?? 0);
    ctx.fillStyle = mark.fill;
    ctx.fill();
    if (mark.stroke) {
      ctx.strokeStyle = mark.stroke;
      ctx.lineWidth = mark.strokeW ?? 1;
      ctx.stroke();
    }
  }
}

/** A Foundations sheet's marks as page elements: text drawn here stays sharp at any zoom. */
function FoundationMarks({ marks }: { marks: FoundationMark[] }) {
  return (
    <>
      {marks.map((mark, i) =>
        mark.t === "text" ? (
          <div
            key={i}
            className="pointer-events-none absolute whitespace-nowrap"
            style={{
              left: mark.x,
              top: mark.y,
              height: mark.h,
              fontSize: mark.size,
              lineHeight: `${mark.h}px`,
              fontWeight: mark.weight,
              color: mark.color,
              ...(mark.family ? { fontFamily: mark.family } : {}),
            }}
            data-canvas-system-token=""
          >
            {mark.text}
          </div>
        ) : (
          <div
            key={i}
            aria-hidden
            className="pointer-events-none absolute"
            style={{
              left: mark.x,
              top: mark.y,
              width: mark.w,
              height: mark.h,
              background: mark.fill,
              borderRadius: mark.radius ?? 0,
              ...(mark.stroke ? { boxShadow: `inset 0 0 0 ${mark.strokeW ?? 1}px ${mark.stroke}` } : {}),
            }}
          />
        ),
      )}
    </>
  );
}

/** What the cards need to take comments, handed down by the canvas the same way a frame gets them. */
export type SystemComments = {
  pinsFor: (set: string) => FramePin[];
  nextNumber: number;
  commenting: boolean;
  onSave: (comment: NewRegionComment) => Promise<void>;
  onDeletePin: (id: string, stay?: boolean) => void;
  onEditPin: (id: string, note: string) => Promise<void>;
  onFeedback: (id: string, note: string, image: string, shotHash: string) => Promise<void>;
  openPin: string | null;
  onOpenPin: (id: string | null) => void;
};

/** The outline on a card a screen's chip or the side list opened: the status line in the search's orange, held, then faded. */
const FLASH_EDGE = statusLine("hsl(28 95% 55%)");
const FLASH_KEYFRAMES = "@keyframes canvas-part-flash{0%,55%{opacity:1}100%{opacity:0}}";

export function SystemWorld({
  layout,
  canvas,
  comments,
  flash = null,
  flashRun = 0,
  onFlashEnd,
  uses = {},
  useCounts = {},
  marks = {},
  previous = {},
}: {
  /** On how many captured screens each part is drawn (`SystemManifest.useCounts`), by set id. */
  useCounts?: Record<string, number>;
  /** Each card's cells before its last change, by set id (`previous` on the Design System manifest). */
  previous?: Record<string, SystemEarlier>;
  /** Counts the presses that flashed a card, so pressing the same part again starts its outline over. */
  flashRun?: number;
  /** The parts waiting for the reviewer, by set id: new wins over changed, as on a frame. */
  marks?: Record<string, "new" | "changed">;
  /** A few screens each part is drawn on (`SystemManifest.uses`), by set id. */
  uses?: Record<string, SystemPartUse[]>;
  layout: SystemLayout;
  canvas: string;
  comments: SystemComments;
  /** The set whose card a screen's chip just opened. */
  flash?: string | null;
  /** Called once its outline has faded. */
  onFlashEnd?: () => void;
}) {
  /** The part whose screens are open large, and which of them is showing. */
  const [usesOf, setUsesOf] = useState<{ set: string; at: number } | null>(null);
  const shown = usesOf ? useItems(uses[usesOf.set] ?? []) : [];
  return (
    /* `display: contents`: the world places every piece itself; the wrapper only names the tab as an added part. */
    <div className="contents" data-canvas-new="design-system">
      <style>{FLASH_KEYFRAMES}</style>
      {usesOf && shown.length > 0 ? (
        <EvidenceLarge
          canvas={canvas}
          items={shown}
          counted={(() => {
            const name = layout.sections.flatMap((section) => section.sets).find((one) => one.id === usesOf.set)?.name ?? "";
            const count = useCounts[usesOf.set];
            return count ? `${name} · Used on ${screensText(count)}` : name;
          })()}
          at={Math.min(usesOf.at, shown.length - 1)}
          onAt={(at) => setUsesOf({ set: usesOf.set, at })}
          onClose={() => setUsesOf(null)}
        />
      ) : null}
      {layout.pending ? (
        <p
          className="absolute m-0 whitespace-nowrap font-medium text-[rgb(152_154_154)]"
          style={{ left: layout.pending.box.x, top: layout.pending.box.y, fontSize: M.pendingText, lineHeight: 1.3 }}
          role="status"
          data-canvas-system-pending=""
        >
          {layout.pending.text}
        </p>
      ) : null}
      {(layout.bands ?? []).map((band) => (
        <h2
          key={band.id}
          className="absolute m-0 whitespace-nowrap font-semibold tracking-[-0.03em] text-white"
          style={{ left: band.titleBox.x, top: band.titleBox.y, fontSize: M.bandTitle, lineHeight: 1.05 }}
          data-canvas-system-band={band.id}
        >
          {band.title}
        </h2>
      ))}
      {layout.sections.map((section) => (
        <div
          key={`panel-${section.id}`}
          className="absolute rounded-[36px] bg-[rgb(46_50_50)]"
          style={{ left: section.panel.x, top: section.panel.y, width: section.panel.w, height: section.panel.h }}
          data-canvas-system-section={section.id}
        />
      ))}
      {layout.sections.map((section) => (
        <div key={section.id}>
          <h3
            className="absolute whitespace-nowrap font-semibold tracking-[-0.025em] text-white"
            style={{ left: section.titleBox.x, top: section.titleBox.y, fontSize: M.sectionTitle, lineHeight: 1.05 }}
          >
            {section.title}
          </h3>
          {section.sets.map((set) => (
            <SystemSetCard
              key={set.id}
              set={set}
              canvas={canvas}
              comments={comments}
              flash={flash}
              flashRun={flashRun}
              onFlashEnd={onFlashEnd}
              hasUses={(uses[set.id]?.length ?? 0) > 0}
              useCount={useCounts[set.id]}
              onUses={() => setUsesOf({ set: set.id, at: 0 })}
              mark={marks[set.id]}
              earlier={previous[set.id] ?? null}
            />
          ))}
        </div>
      ))}
    </div>
  );
}

/** A card's earlier cells, as the shots route names them (`previous` on the Design System manifest). */
export type SystemEarlier = { hash: string; cells: string[]; at?: string };
const systemPreviousUrl = (canvas: string, set: string, cell: string, hash: string) =>
  `${CANVAS_SHOTS_ENDPOINT}?canvas=${encodeURIComponent(canvas)}&system=${encodeURIComponent(set)}&cell=${encodeURIComponent(cell)}&previous=${encodeURIComponent(hash)}`;
/**
 * One component set's card: its name row, its sheet and cells, and its comments. A card waiting as changed, or carrying a
 * comment to review, offers hold to see before (`canvas-hold.tsx`) in a row under it, exactly as a frame's row sits under its
 * picture (`FOOT_ROW`, `HoldBeforeButton`): held, each cell shows its picture from before the card's last change, and a cell the
 * card did not have then shows the sheet. The row fits in the gap the layout already keeps under every card (`setGap`, and the
 * section panel's padding under the last line), so no card moves.
 */
function SystemSetCard({
  set,
  canvas,
  comments,
  flash,
  flashRun,
  onFlashEnd,
  hasUses,
  useCount,
  onUses,
  mark,
  earlier,
}: {
  useCount?: number;
  set: SystemLaidSet;
  canvas: string;
  comments: SystemComments;
  flash: string | null;
  flashRun: number;
  onFlashEnd?: () => void;
  hasUses: boolean;
  onUses: () => void;
  mark: "new" | "changed" | undefined;
  earlier: SystemEarlier | null;
}) {
  /* A Foundations sheet carries the notes of every token sheet it draws. */
  const pins = set.foundation ? set.foundation.sets.flatMap((id) => comments.pinsFor(id)) : comments.pinsFor(set.id);
  const hold = useHoldBefore({
    canvas,
    screenId: `${SYSTEM_SCREEN}${set.id}`,
    label: set.name,
    shot: earlier && !set.note && !set.foundation ? ({ w: set.card.w, previous: { hash: earlier.hash, w: set.card.w, h: set.card.h, ...(earlier.at ? { at: earlier.at } : {}) } } as unknown as CanvasShot) : null,
    frameW: set.card.w,
    eligible: mark === "changed" || pins.some((pin) => reviewable(pin.comment)),
    pictured: false,
  });
  return (
    <div data-canvas-system-set={set.id} {...hold.frame}>
      {/* The part's name, and "Where It's Used" right after it when some screen draws it: placed against the name, never the
          card's width, so it sits the same beside every part's name whatever the card's size. */}
      <div
        className="absolute flex items-center justify-between"
        /* As wide as the sheet, so "Where It's Used" sits at the sheet's top right corner on every part. */
        style={{ left: set.titleBox.x, top: set.titleBox.y, width: Math.max(set.card.w, 280), height: set.titleBox.h, gap: 16 }}
        data-canvas-system-title={set.id}
      >
        <div
          className="min-w-0 truncate whitespace-nowrap font-semibold tracking-[-0.01em] text-white"
          style={{ fontSize: M.setTitle, lineHeight: 1.2 }}
        >
          <Findable id={`part:${set.id}`} text={set.name} />
        </div>
        {hasUses ? (
          <span className="shrink-0" data-canvas-new="part-uses" data-canvas-chrome="">
            <WhereItsUsed id={set.id} onOpen={onUses} />
          </span>
        ) : null}
      </div>
      {/* The sheet; the status edge reads the zoom, as a frame's does. */}
      <div
        className="absolute bg-[#fff]"
        style={{
          left: set.card.x,
          top: set.card.y,
          width: set.card.w,
          height: set.card.h,
          /* Square: a captured picture is never rounded, and the status edge hugs it. */
          boxShadow: mark === "new" ? NEW_EDGE : mark === "changed" ? CHANGED_EDGE : undefined,
        }}
        data-canvas-zoom-vars={mark ? "" : undefined}
        data-canvas-system-mark={mark}
        data-canvas-system-sheet=""
      />
      {set.id === flash ? (
        <div
          key={`flash-${flash}-${flashRun}`}
          aria-hidden
          className="pointer-events-none absolute"
          style={{
            left: set.card.x,
            top: set.card.y,
            width: set.card.w,
            height: set.card.h,
            boxShadow: FLASH_EDGE,
            animation: "canvas-part-flash 1600ms cubic-bezier(0.22, 1, 0.36, 1) forwards",
          }}
          onAnimationEnd={onFlashEnd}
          data-canvas-zoom-vars=""
          data-canvas-new="part-flash"
        />
      ) : null}
      {set.note ? (
        // eslint-disable-next-line @next/next/no-img-element -- a picture on the canvas surface, not page content
        <img
          alt=""
          draggable={false}
          decoding="async"
          src={notePictureUrl(canvas, set.id, set.note)}
          className="pointer-events-none absolute max-w-none select-none"
          style={{ left: set.card.x, top: set.card.y, width: set.card.w, height: set.card.h }}
          data-canvas-system-note={`${set.id}/${set.note.id}`}
        />
      ) : null}
      {set.foundation ? <FoundationMarks marks={set.foundation.marks} /> : null}
      {set.blocks.map((block) => (
        <div key={block.id}>
          {block.title && block.titleBox ? (
            <div
              className="absolute whitespace-nowrap font-semibold"
              style={{ left: block.titleBox.x, top: block.titleBox.y, fontSize: M.blockTitle, lineHeight: 1.4, color: INK }}
            >
              {block.title}
            </div>
          ) : null}
          {block.columns.map((label, i) => (
            <div
              key={`c-${i}`}
              className="absolute whitespace-nowrap font-semibold"
              style={{ left: label.box.x, top: label.box.y, width: label.box.w, height: label.box.h, fontSize: M.stateLabel, lineHeight: 1.2, color: GLYPH }}
            >
              {label.text}
            </div>
          ))}
          {block.rows.map((row, i) => (
            <div key={`r-${i}`}>
              {row.rule ? (
                <div className="absolute" style={{ left: row.rule.x, top: row.rule.y, width: row.rule.w, height: row.rule.h, background: RULE }} />
              ) : null}
              {row.text !== null && block.tiles ? (
                /* An icon's name under it: centred, on up to two lines. */
                <div
                  className="absolute line-clamp-2 text-center font-medium"
                  style={{ left: row.box.x, top: row.box.y, width: row.box.w, fontSize: M.tileLabel, lineHeight: 1.3, color: GLYPH }}
                  title={row.text}
                  data-canvas-system-tile=""
                >
                  {row.text}
                </div>
              ) : row.text !== null ? (
                <div
                  className="absolute flex items-center font-semibold"
                  style={{ left: row.box.x, top: row.box.y, width: row.box.w, height: row.box.h, fontSize: M.variantLabel, lineHeight: 1.2, color: INK }}
                  title={[row.text, row.value, row.note].filter(Boolean).join("\n")}
                  data-canvas-system-variant=""
                >
                  <span className="flex min-w-0 flex-col">
                    <span className="truncate whitespace-nowrap">{row.text}</span>
                    {row.value ? (
                      <span className="truncate whitespace-nowrap font-normal" style={{ fontSize: M.codeText, lineHeight: `${M.codeLine}px`, color: GLYPH }} data-canvas-system-value="">
                        {row.value}
                      </span>
                    ) : null}
                    {row.note ? (
                      <span className="truncate whitespace-nowrap font-normal" style={{ fontSize: M.codeText, lineHeight: `${M.codeLine}px`, color: GLYPH }} data-canvas-system-code-note="">
                        {row.note}
                      </span>
                    ) : null}
                  </span>
                </div>
              ) : null}
            </div>
          ))}
          {block.nones.map((none) => (
            <div
              key={`n-${none.x}-${none.y}`}
              className="absolute flex items-center whitespace-nowrap"
              style={{ left: none.x, top: none.y, width: none.w, height: none.h, fontSize: M.noneText, color: NONE }}
            >
              None
            </div>
          ))}
          {block.cells.map((cell) => (
            // eslint-disable-next-line @next/next/no-img-element -- a picture on the canvas surface, not page content
            <img
              key={cell.key}
              alt=""
              draggable={false}
              decoding="async"
              src={
                hold.held && earlier?.cells.includes(cell.key)
                  ? systemPreviousUrl(canvas, set.id, cell.key, earlier.hash)
                  : systemShotUrl(canvas, set.id, cell.key, cell.shot.hash)
              }
              className="pointer-events-none absolute max-w-none select-none"
              style={{
                left: cell.box.x,
                top: cell.box.y,
                width: cell.box.w,
                height: cell.box.h,
                /* At its own ratio whatever size the manifest gives it (`fitPicture`), from the cell's top left: never stretched. */
                objectFit: "contain",
                objectPosition: "left top",
                /* Held: a cell the card did not have before shows the sheet under it. */
                ...(hold.held && earlier && !earlier.cells.includes(cell.key) ? { visibility: "hidden" as const } : {}),
              }}
              data-canvas-system-cell={`${set.id}/${cell.key}`}
            />
          ))}
        </div>
      ))}
      {set.settings.map((one) => (
        <div
          key={one.label}
          className="absolute"
          style={{ left: one.box.x, top: one.box.y, width: one.box.w + 8, minHeight: one.box.h, fontSize: M.settingText, lineHeight: `${M.settingLine}px`, color: INK }}
          data-canvas-system-setting={one.label}
        >
          <span className="font-semibold" style={{ color: GLYPH, marginRight: 10 }}>{one.label}</span>
          {one.value}
        </div>
      ))}
      {/* Last, so the outlines, pins and note box sit over the card's pictures. */}
      <div
        className="absolute"
        style={{ left: set.card.x, top: set.card.y, width: set.card.w, height: set.card.h }}
        data-canvas-system-card={set.id}
      >
        <CommentLayer
          w={set.card.w}
          h={set.card.h}
          picture={cardPicture(set, canvas)}
          target={{ screenId: `${SYSTEM_SCREEN}${set.id}`, groupId: "system" }}
          pins={pins}
          nextNumber={comments.nextNumber}
          commenting={comments.commenting}
          onSave={comments.onSave}
          onDeletePin={comments.onDeletePin}
          onEditPin={comments.onEditPin}
          onFeedback={comments.onFeedback}
          openPin={comments.openPin}
          onOpenPin={comments.onOpenPin}
        />
      </div>
      {/* Hold to see before in a row under the card, placed as a frame's row is under its picture. */}
      {hold.offered ? (
        <div
          className="absolute flex items-center"
          style={{ left: set.card.x, top: set.card.y + set.card.h + FOOT_ROW.gap, width: set.card.w, gap: 12 }}
          data-canvas-chrome=""
          data-canvas-system-foot={set.id}
        >
          <HoldBeforeButton hold={hold} />
        </div>
      ) : null}
    </div>
  );
}
