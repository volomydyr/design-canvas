"use client";

/**
 * The Cleanup tab of the Design System canvas, drawn in the same surface as every tab: same pan, same zoom.
 *
 * A kind of problem is a section panel, as a group of parts is on the Design System tab. Each item is a white card under its
 * title and its one suggestion: the parts or the cut-out copies it is about, side by side, each named under it. Two worded
 * answers sit beside the title, "Fix It" and "Keep As Is"; a comment is drawn on the card, as on a part's card. All of them go
 * to the agent through Hand Off, filed under `cleanup:<item id>`.
 */
import { useState } from "react";

import { CommentLayer, type CommentPicture } from "./canvas-comments";
import { EvidenceLarge, ROUND } from "./canvas-frame";
import { cn } from "./cn";
import { CLEANUP_METRICS as C, type CleanupInstance, type CleanupLaidItem, type CleanupLaidPicture, type CleanupLayout } from "./cleanup";
import { cleanupShotUrl } from "./comments-client";
import { SYSTEM_METRICS as M, type SystemPartUse } from "./system";
import { CLEANUP_SCREEN } from "./system-id.mjs";
import { useItems, WhereItsUsed, type SystemComments } from "./system-world";

const INK = "hsl(180 15% 5.5%)";
/** A part's caption under its picture: the ink at 55 percent over the white sheet, as a solid grey. */
const CAPTION = "rgb(110 113 113)";
/** The card's pictures are drawn at 2x for a comment's handoff, as a part's card is. */
const CARD_SCALE = 2;
/** The item's card on the section panel: a step lighter than the panel, so each item reads as one bounded thing. */
const CARD_FILL = "bg-[rgb(58_62_62)]";
/** A copy's screen picture, by its address (the shots route serves a screen's current picture). */
const screenUrl = (instance: CleanupInstance) =>
  `/api/design-canvas/shots?canvas=${encodeURIComponent(instance.canvas)}&id=${encodeURIComponent(instance.screenId)}&v=${instance.hash}`;
/**
 * A copy cut from its screen's picture: the picture placed so only the copy's box, with a little of the screen round it, shows. A
 * web page's box is in the CSS pixels of the screen's size; a device's in the picture's own pixels, read once the picture loads.
 */
function CropPicture({ one }: { one: CleanupLaidPicture }) {
  const { instance, scale } = one.crop!;
  const [natural, setNatural] = useState<number | null>(null);
  const width = instance.pixels ? (natural ?? 0) * scale : instance.w * scale;
  return (
    // eslint-disable-next-line @next/next/no-img-element -- a picture on the canvas surface, not page content
    <img
      alt=""
      draggable={false}
      decoding="async"
      src={screenUrl(instance)}
      onLoad={(event) => setNatural(event.currentTarget.naturalWidth)}
      className="pointer-events-none absolute max-w-none select-none"
      style={{
        left: -(instance.box.x - C.cropPad) * scale,
        top: -(instance.box.y - C.cropPad) * scale,
        width,
        visibility: width > 0 ? "visible" : "hidden",
      }}
    />
  );
}

/**
 * An item's answer, in words: "Fix It" (filed as a like: do what the suggestion says) and "Keep As Is" (filed as a dislike: leave
 * it). Pressing the answer already given clears it. Fix It is green and Keep As Is red: outlined in its color at rest, filled
 * once given.
 */
const ANSWERS = [
  {
    value: "like",
    label: "Fix It",
    on: "bg-[#2b8a3e] text-white hover:bg-[#2f9e44]",
    off: "text-[#69db7c] ring-1 ring-[#69db7c]/[0.5] hover:bg-[#69db7c]/[0.12]",
  },
  {
    value: "dislike",
    label: "Keep As Is",
    on: "bg-[#c92a2a] text-white hover:bg-[#e03131]",
    off: "text-[#ff8787] ring-1 ring-[#ff8787]/[0.5] hover:bg-[#ff8787]/[0.12]",
  },
] as const;
function CleanupAnswers({ verdict, onVerdict }: { verdict: "like" | "dislike" | null; onVerdict: (value: "like" | "dislike" | null) => void }) {
  return (
    <span className="flex shrink-0 items-center" style={{ gap: 8 }}>
      {ANSWERS.map(({ value, label, on, off }) => {
        const given = verdict === value;
        return (
          <button
            key={value}
            type="button"
            onClick={() => onVerdict(given ? null : value)}
            /* Without this the pan surface captures the pointer on pointerdown and the click never fires. */
            onPointerDown={(event) => event.stopPropagation()}
            aria-pressed={given}
            data-canvas-verdict={value}
            className={cn(ROUND, "whitespace-nowrap px-[16px] text-[14px]", given ? on : off)}
            style={{ height: 34, lineHeight: 1 }}
          >
            {label}
          </button>
        );
      })}
    </span>
  );
}

/** One hash for a card, from its pictures: it changes when a picture on it is cut or taken again. */
function cardHash(laid: CleanupLaidItem): string {
  let hash = 5381;
  for (const one of laid.pictures)
    for (const char of `${one.picture?.src ?? one.crop?.instance.hash ?? one.token?.value}:${one.picture?.hash ?? one.crop?.instance.box.x ?? ""};`) hash = ((hash << 5) + hash + char.charCodeAt(0)) | 0;
  return (hash >>> 0).toString(16);
}

/** The card as one picture for a comment's handoff: the white card, its pictures and their captions, where they sit. */
function cardPicture(laid: CleanupLaidItem, canvas: string): CommentPicture {
  const { x: ox, y: oy, w, h } = laid.card;
  return {
    w: w * CARD_SCALE,
    h: h * CARD_SCALE,
    hash: cardHash(laid),
    draw: async (ctx) => {
      const images = await Promise.all(
        laid.pictures.map(async ({ picture, crop }) => {
          if (!picture && !crop) return null;
          const image = new Image();
          image.src = crop ? screenUrl(crop.instance) : cleanupShotUrl(canvas, picture!);
          try {
            await image.decode();
            return image;
          } catch {
            return null;
          }
        }),
      );
      ctx.save();
      ctx.scale(CARD_SCALE, CARD_SCALE);
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = INK;
      ctx.textBaseline = "top";
      ctx.font = `500 ${C.caption}px Inter, system-ui, sans-serif`;
      laid.pictures.forEach((one, at) => {
        const image = images[at];
        ctx.strokeStyle = "rgb(222 224 224)";
        ctx.strokeRect(one.tile.x - ox, one.tile.y - oy, one.tile.w, one.tile.h);
        if (one.token) {
          /* A token drawn from its value: its swatch, or its value written out. */
          if (one.token.color) {
            ctx.fillStyle = one.token.color;
            ctx.fillRect(one.box.x - ox, one.box.y - oy, one.box.w, one.box.h);
          } else {
            ctx.fillStyle = INK;
            ctx.textAlign = "center";
            ctx.font = `400 13px ui-monospace, monospace`;
            ctx.fillText(one.token.value, one.box.x - ox + one.box.w / 2, one.box.y - oy + one.box.h / 2 - 7, one.box.w);
            ctx.font = `500 ${C.caption}px Inter, system-ui, sans-serif`;
            ctx.textAlign = "left";
          }
        } else if (image && one.crop) {
          /* The copy's box, cut from its screen's picture. */
          const ratio = one.crop.instance.pixels ? 1 : image.naturalWidth / one.crop.instance.w;
          const { box } = one.crop.instance;
          ctx.drawImage(image, (box.x - C.cropPad) * ratio, (box.y - C.cropPad) * ratio, (box.w + C.cropPad * 2) * ratio, (box.h + C.cropPad * 2) * ratio, one.box.x - ox, one.box.y - oy, one.box.w, one.box.h);
        } else if (image) ctx.drawImage(image, one.box.x - ox, one.box.y - oy, one.box.w, one.box.h);
        ctx.fillStyle = CAPTION;
        ctx.textAlign = "center";
        ctx.fillText(one.caption, one.captionBox.x - ox + one.captionBox.w / 2, one.captionBox.y - oy, one.captionBox.w);
        ctx.textAlign = "left";
      });
      ctx.restore();
      return true;
    },
  };
}

export function CleanupWorld({
  layout,
  canvas,
  comments,
  verdictOf,
  onVerdict,
  uses = {},
}: {
  /** A few screens each item is seen on (`CleanupFile.uses`), by item id, for its "Where it's used". */
  uses?: Record<string, SystemPartUse[]>;
  layout: CleanupLayout;
  canvas: string;
  /** What a card needs to take comments, as a part's card on the Design System tab gets them (by item id). */
  comments: SystemComments;
  /** Each item's answer, by item id: "like" is Fix It, "dislike" Keep As Is. */
  verdictOf: (id: string) => "like" | "dislike" | null;
  onVerdict: (id: string, value: "like" | "dislike" | null) => void;
}) {
  /** The item whose screens are open large, and which of them is showing: the Design System's viewer, as its parts have. */
  const [usesOf, setUsesOf] = useState<{ id: string; at: number } | null>(null);
  const shown = usesOf ? useItems(uses[usesOf.id] ?? []) : [];
  const title = usesOf ? (layout.sections.flatMap((section) => section.items).find((one) => one.item.id === usesOf.id)?.item.title ?? "") : "";
  return (
    /* `display: contents`: the world places every piece itself; the wrapper only names the tab as an added part. */
    <div className="contents" data-canvas-new="cleanup">
      {usesOf && shown.length > 0 ? (
        <EvidenceLarge
          canvas={canvas}
          items={shown}
          counted={title}
          at={Math.min(usesOf.at, shown.length - 1)}
          onAt={(at) => setUsesOf({ id: usesOf.id, at })}
          onClose={() => setUsesOf(null)}
        />
      ) : null}
      {layout.sections.map((section) => (
        <div
          key={`panel-${section.kind}`}
          className="absolute rounded-[36px] bg-[rgb(46_50_50)]"
          style={{ left: section.panel.x, top: section.panel.y, width: section.panel.w, height: section.panel.h }}
          data-canvas-cleanup-section={section.kind}
        />
      ))}
      {layout.sections.map((section) => (
        <div key={section.kind}>
          <h3
            className="absolute whitespace-nowrap font-semibold tracking-[-0.025em] text-white"
            style={{ left: section.titleBox.x, top: section.titleBox.y, fontSize: M.sectionTitle, lineHeight: 1.05 }}
          >
            {section.title}
          </h3>
          {section.items.map((laid) => (
            <div key={laid.item.id} data-canvas-cleanup-item={laid.item.id}>
              {/* The item's card: one bounded thing, its header at the top and its tiles under it. */}
              <div
                className={cn("absolute rounded-[24px]", CARD_FILL)}
                style={{ left: laid.card.x, top: laid.card.y, width: laid.card.w, height: laid.card.h }}
                data-canvas-cleanup-box={laid.item.id}
              />
              {laid.pictures.map((one, at) => (
                <div key={at}>
                  {/* Each instance its own white tile, square like every picture on the canvas. */}
                  <div
                    className="absolute overflow-hidden bg-[#fff]"
                    style={{ left: one.tile.x, top: one.tile.y, width: one.tile.w, height: one.tile.h }}
                    data-canvas-cleanup-tile=""
                  >
                    {one.token ? (
                      one.token.color ? (
                        <div
                          className="absolute"
                          style={{ left: one.box.x - one.tile.x, top: one.box.y - one.tile.y, width: one.box.w, height: one.box.h, background: one.token.color, boxShadow: "inset 0 0 0 1px rgb(0 0 0 / 0.12)" }}
                          data-canvas-cleanup-token=""
                        />
                      ) : (
                        <div
                          className="absolute flex items-center whitespace-nowrap px-[12px] font-mono"
                          style={{ left: one.box.x - one.tile.x, top: one.box.y - one.tile.y, width: one.box.w, height: one.box.h, fontSize: 13, color: INK }}
                          data-canvas-cleanup-token=""
                        >
                          <span className="min-w-0 truncate">{one.token.value}</span>
                        </div>
                      )
                    ) : one.crop ? (
                      <div
                        className="absolute overflow-hidden"
                        style={{ left: one.box.x - one.tile.x, top: one.box.y - one.tile.y, width: one.box.w, height: one.box.h }}
                      >
                        <CropPicture one={one} />
                      </div>
                    ) : one.picture ? (
                      // eslint-disable-next-line @next/next/no-img-element -- a picture on the canvas surface, not page content
                      <img
                        alt=""
                        draggable={false}
                        decoding="async"
                        src={cleanupShotUrl(canvas, one.picture)}
                        className="pointer-events-none absolute max-w-none select-none"
                        style={{ left: one.box.x - one.tile.x, top: one.box.y - one.tile.y, width: one.box.w, height: one.box.h }}
                      />
                    ) : null}
                  </div>
                  <div
                    className="absolute truncate whitespace-nowrap text-center font-medium text-[rgb(171_173_174)]"
                    style={{ left: one.captionBox.x, top: one.captionBox.y, width: one.captionBox.w, fontSize: C.caption, lineHeight: `${C.captionHeight}px` }}
                  >
                    {one.caption}
                  </div>
                </div>
              ))}
              {/* Last, so the outlines, pins and note box sit over the card's pictures. */}
              <div className="absolute" style={{ left: laid.card.x, top: laid.card.y, width: laid.card.w, height: laid.card.h }} data-canvas-cleanup-card={laid.item.id}>
                <CommentLayer
                  w={laid.card.w}
                  h={laid.card.h}
                  picture={cardPicture(laid, canvas)}
                  target={{ screenId: `${CLEANUP_SCREEN}${laid.item.id}`, groupId: "cleanup" }}
                  pins={comments.pinsFor(laid.item.id)}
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
              {/* After the card's comment layer, so its buttons take presses: the title and its one sentence, with "Where It's Used" (when some screen shows the item) and the answers at the end of the title row. Only the buttons take presses; a comment box drawn over the title's words reaches the layer under it. */}
              <div className="pointer-events-none absolute flex items-start" style={{ left: laid.titleBox.x, top: laid.titleBox.y, width: laid.titleBox.w, gap: 16 }}>
                <div className="min-w-0 flex-1">
                  <div className="truncate whitespace-nowrap font-semibold tracking-[-0.01em] text-white" style={{ fontSize: C.title, lineHeight: 1.2 }}>
                    {laid.item.title}
                  </div>
                  <div className="mt-1.5 truncate whitespace-nowrap text-[rgb(171_173_174)]" style={{ fontSize: C.suggestion, lineHeight: 1.3 }}>
                    {laid.item.suggestion}
                  </div>
                </div>
                {(uses[laid.item.id]?.length ?? 0) > 0 ? (
                  <span className="pointer-events-auto" data-canvas-chrome="" data-canvas-new="part-uses">
                    <WhereItsUsed id={laid.item.id} onOpen={() => setUsesOf({ id: laid.item.id, at: 0 })} />
                  </span>
                ) : null}
                <span className="pointer-events-auto" data-canvas-chrome="">
                  <CleanupAnswers verdict={verdictOf(laid.item.id)} onVerdict={(value) => onVerdict(laid.item.id, value)} />
                </span>
              </div>
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}
