"use client";

/**
 * design-canvas core: the reference pictures above an exploration option, each under the product and screen it shows.
 *
 * Placed by the layout (`referenceBlock` in graph-layout.ts), relative to the frame's top-left corner. Pictures only: no
 * comments, no Open, no verdicts, square corners, at their true size, never tinted by the theme.
 */
import type { PlacedReference } from "./graph-layout";
import { REFERENCE_LABEL, REFERENCE_NAME_LINE, REFERENCE_NAME_SIZE } from "./graph-layout";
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
          style={{ left: tile.x, top: tile.y - REFERENCE_LABEL, width: tile.w }}
        >
          <div
            className="line-clamp-2 break-words font-semibold text-white"
            style={{ fontSize: REFERENCE_NAME_SIZE, lineHeight: `${REFERENCE_NAME_LINE}px`, maxHeight: REFERENCE_NAME_LINE * 2 }}
            title={tile.reference.of}
          >
            <Findable id={`reference:${groupId}/${frameId}/${index}`} text={tile.reference.of} />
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
