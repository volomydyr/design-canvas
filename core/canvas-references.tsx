"use client";

/**
 * design-canvas core: the reference pictures above an exploration option, each under the name of the screen it shows.
 *
 * Placed by the layout (`referenceBlock` in graph-layout.ts), relative to the frame's top-left corner. Pictures only: no
 * comments, no Open, no verdicts, square corners, at the frames' scale and never scaled up, never tinted by the theme.
 */
import type { PlacedReference } from "./graph-layout";
import { cn } from "./cn";
import { REFERENCE_NAME_GAP, referenceLabel, referenceNameLine, referenceNameLines } from "./graph-layout";
import { Findable } from "./canvas-search";

/** Where a reference picture is served: the shots route, which only serves paths a declaration names. */
export function referenceSrc(canvas: string, file: string): string {
  return `/api/design-canvas/shots?canvas=${encodeURIComponent(canvas)}&reference=${encodeURIComponent(file)}`;
}

export function ReferencePictures({
  canvas,
  frameId,
  groupId,
  tiles,
}: {
  canvas: string;
  frameId: string;
  groupId: string;
  tiles: PlacedReference[];
}) {
  return (
    <div className="absolute left-0 top-0" style={{ width: 0, height: 0 }} data-canvas-references={frameId}>
      {tiles.map((tile, index) => (
        <div
          key={`${tile.reference.file}-${index}`}
          className="absolute"
          style={{ left: tile.x, top: tile.y - referenceLabel(tile.nameSize), width: tile.w }}
        >
          {/* The name in the frame titles' type, sitting on its picture as a frame title sits on its frame. */}
          <div
            className="flex items-end"
            style={{ height: referenceLabel(tile.nameSize) - REFERENCE_NAME_GAP, marginBottom: REFERENCE_NAME_GAP }}
          >
            <div
              /* As the frame titles beside it: cut on one line at the desktop size, up to two lines at the phone size. */
              className={cn(
                referenceNameLines(tile.nameSize) > 1 ? "line-clamp-2 break-words" : "truncate",
                "min-w-0 font-semibold tracking-[-0.015em] text-white",
              )}
              style={{ fontSize: tile.nameSize, lineHeight: `${referenceNameLine(tile.nameSize)}px` }}
              title={tile.reference.of}
            >
              <Findable id={`reference:${groupId}/${frameId}/${index}`} text={tile.reference.of} />
            </div>
          </div>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={referenceSrc(canvas, tile.reference.file)}
            alt={tile.reference.of}
            width={tile.w}
            height={tile.h}
            loading="lazy"
            decoding="async"
            draggable={false}
            data-canvas-reference={tile.reference.file}
            className="block select-none"
            style={{ width: tile.w, height: tile.h }}
          />
        </div>
      ))}
    </div>
  );
}
