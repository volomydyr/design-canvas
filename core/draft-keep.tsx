"use client";
/**
 * design-canvas core: a comment being written is never lost by switching the tab or the device. When its screen goes out of view
 * the canvas keeps it (`KeptDraft`): its words, its area, the comment it belongs to and, in this page, its pictures. When its tab
 * and device are in view again the box opens as it was. It is kept in the browser tab's sessionStorage too, words and area only,
 * so a refresh brings it back; pictures not saved yet do not survive a refresh, and the box says so.
 *
 * While it is out of view, its tab and device carry a dot and Send to Agent's menu names it. Drafts wait on their own screens, one
 * per screen; only one box is ever open.
 */
import type { CarriedPictures } from "./note-attachments";
import type { CanvasDevice, CanvasRegion } from "./types";

/** What is being written: a new comment, an edit of one, another round after Dismiss, or an answer in a comment's box. */
export type DraftKind = "new" | "edit" | "feedback" | "answer";

/** A comment being written, as its layer reports it (`reportDraft`), and as the canvas keeps it once its screen is out of view. */
export type DraftRecord = {
  screenId: string;
  groupId: string;
  kind: DraftKind;
  /** The comment it belongs to: an edit, another round, an answer. */
  id?: string;
  /** A new comment's area. */
  region?: CanvasRegion;
  words: string;
  /** An answer's picked option. */
  picked?: number | null;
  /** In this page only: the pictures, alive (`handOver`). */
  pictures?: CarriedPictures;
};

/** A draft the canvas keeps, where it was written: the tab and the device to come back to. */
export type KeptDraft = DraftRecord & {
  view: string;
  device: CanvasDevice;
  /** Brought back by a refresh, which could not keep the pictures it had. */
  picturesLost?: boolean;
  /** When it was first written: the order the menu's line walks the waiting drafts in. */
  since?: number;
};

export const UNSAVED_COMMENT = "Unsaved comment";
export const PICTURES_NOT_KEPT = "Pictures you had added were not kept";
/** The line in Send to Agent's menu: what a send does not carry, a press that goes to it. */
export const unsavedLine = (count: number) => (count === 1 ? "1 unsaved comment is not included" : `${count} unsaved comments are not included`);

/** At most one draft waits per tab and device, where it was left: a newer one left there takes the older one's place. */
export const sameDraftPlace = (a: Pick<KeptDraft, "view" | "device">, b: Pick<KeptDraft, "view" | "device">) => a.view === b.view && a.device === b.device;
/**
 * The same draft: its place, its screen, what is written and, for a new comment, its area. Several drafts may wait at one tab and
 * device (a box closed by Escape keeps its words), so a draft left again replaces only its own earlier copy.
 */
export const sameDraft = (a: KeptDraft, b: KeptDraft) =>
  sameDraftPlace(a, b) &&
  a.screenId === b.screenId &&
  a.groupId === b.groupId &&
  a.kind === b.kind &&
  a.id === b.id &&
  JSON.stringify(a.region ?? null) === JSON.stringify(b.region ?? null);
/** The hint on a tab or device holding waiting drafts. */
export const unsavedHint = (count: number) => (count === 1 ? UNSAVED_COMMENT : `${count} unsaved comments`);

const keyOf = (slug: string) => `design-canvas:drafts:${slug}`;

/** The drafts this browser tab kept for a canvas across a refresh. Their pictures did not survive; each says whether it had any. */
export function readKeptDrafts(slug: string): KeptDraft[] {
  try {
    const kept = JSON.parse(window.sessionStorage.getItem(keyOf(slug)) ?? "[]");
    if (!Array.isArray(kept)) return [];
    return kept
      .filter((one) => one && typeof one.screenId === "string" && typeof one.view === "string" && typeof one.words === "string")
      .map(({ pictureCount, ...rest }: KeptDraft & { pictureCount?: number }) => ({ ...rest, pictures: undefined, picturesLost: Boolean(pictureCount) }));
  } catch {
    return [];
  }
}

/** Keeps the drafts in this browser tab, words and area only. A browser that refuses storage keeps nothing. */
export function writeKeptDrafts(slug: string, drafts: KeptDraft[]): void {
  try {
    if (drafts.length === 0) {
      window.sessionStorage.removeItem(keyOf(slug));
      return;
    }
    window.sessionStorage.setItem(
      keyOf(slug),
      JSON.stringify(drafts.map(({ pictures, ...rest }) => ({ ...rest, pictureCount: pictures?.length ?? 0 }))),
    );
  } catch {
    /* No storage: a refresh loses the drafts, as it did before. */
  }
}

/** The small dot on a tab or a device that holds a draft out of view: placed by the item's own layout, in the comments' red. */
export function DraftDot() {
  return (
    <>
      <span aria-hidden className="h-1.5 w-1.5 shrink-0 rounded-full bg-[rgb(239_68_68)]" data-canvas-draft-dot="" />
      <span className="sr-only">{UNSAVED_COMMENT}</span>
    </>
  );
}
