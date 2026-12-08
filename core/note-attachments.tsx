"use client";

/**
 * design-canvas core: pictures in a comment box. A reviewer who wants to show the agent a reference pastes it into the box's field
 * (Cmd+V) or drops it onto the box, and it travels with the words it was added with: a new comment, an edit, another round after
 * Dismiss, or the answer in the box. Only PNG, JPEG, WebP and GIF, read from the picture's own bytes; any number of them, each at
 * most 50 MB, a ceiling only there to refuse a wrong file (a video, a raw photo) before it is read. Nothing is written while the
 * words are being written: the pictures are staged by the save (`stageAttachment`, the file's own bytes streamed by the browser),
 * and a picture taken out before saving never reaches the disk.
 *
 * The pictures show as one line of thumbnails that scrolls sideways, so the box never grows with their number; while words are
 * written they sit inside the text field, at its top, over the words. Pressing one opens it large in the canvas's lightbox (`EvidenceLarge`), where a picture being written with can also be removed.
 *
 * A drop anywhere else on the canvas does nothing: the browser never opens the file in place of the page.
 */

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

import { kindOf, MAX_ATTACHMENT_BYTES, nameProblem } from "./attachment-files.mjs";
import { EvidenceLarge } from "./canvas-frame";
import { CanvasTooltip } from "./canvas-tooltip";
import { cn } from "./cn";
import { type AttachmentRef, attachmentUrl, discardStaged, stageAttachment } from "./comments-client";
import { IconClose, IconTrash } from "./icons";
import type { CanvasAttachment } from "./types";

/** The lines the box shows when it refuses a picture, or when a save could not carry one. */
export const PICTURE_TOO_LARGE = "That picture is too large (50 MB at most)";
export const ONLY_PICTURES = "Only pictures can be attached";
export const NOT_SAVED = "Not saved. Press Save to try again";
export const WAIT_FOR_SAVE = "Saving. Add more pictures once it is saved";
export const notSaved = (name: string) => `${name} was not saved. Press Save to try again`;
/** Several files at once, some refused: each refused one by name, with why, and the others are added. */
export const notAdded = (refused: Array<{ name: string; why: "kind" | "large" }>) =>
  `Not added: ${refused.map((one) => `${one.name} (${one.why === "kind" ? "not a picture" : "over 50 MB"})`).join(", ")}`;

/**
 * The whole box while a file is dragged over it: its surface one step lighter and a solid light outline. Set by the open draft on
 * the box's surface (`data-canvas-taking`), so it reaches a new comment's box and an open pin's box alike.
 */
export const SURFACE_TAKING =
  "data-[canvas-taking]:bg-[rgb(28_33_33)] data-[canvas-taking]:outline data-[canvas-taking]:outline-2 data-[canvas-taking]:outline-[rgb(182_183_183)]";

/** A thumbnail's side, in the box's screen pixels. */
const THUMB = 56;
/** The box's padding: the line of thumbnails reaches past it to the box's edge, so the last one shown is cut by that edge. */
const BOX_PADDING = 14;
/** The text field's side padding (`px-4`): the line drawn inside the field keeps to it. */
const FIELD_PADDING = 16;
/** The box's quiet error line (the one under the answer field). */
const LINE = "mt-2 text-[0.75rem] font-medium leading-snug text-[hsl(0_84.2%_60.2%)]";
/** The same line when it only asks to wait: the box's quiet grey, 5.3:1 on its surface (its light twin 7:1 on white). */
const WAIT_LINE = "mt-2 text-[0.75rem] font-medium leading-snug text-[rgb(133_136_136)]";
/* Solid values for what white at 0.06, 0.14 and 0.22 drew over the box's surface, hsl(180 15% 5.5%). */
const TILE_FILL = "bg-[rgb(27_31_31)]";
const TILE_EDGE = "ring-1 ring-[rgb(46_50_50)]";
const BUTTON_EDGE = "ring-1 ring-[rgb(66_68_68)]";
/** A thumbnail's or a button's keyboard focus: a solid light ring. */
const FOCUS = "outline-none focus-visible:ring-2 focus-visible:ring-[rgb(182_183_183)]";
const EASE = "transition-colors duration-[220ms] ease-[cubic-bezier(0.22,1,0.36,1)]";

type Item = { key: string; url: string; name: string; kept?: CanvasAttachment; file?: File; token?: string };
/** The pictures of a draft kept while its screen is out of view (another tab or device), to come back with it. */
export type CarriedPictures = Item[];

/** Whether a drag carries files from outside the page. */
const carriesFiles = (event: DragEvent) => Array.from(event.dataTransfer?.types ?? []).includes("Files");

/**
 * Drops outside an open box do nothing, wherever they land on the page: one listener pair for the page however many layers mount.
 * The open box's own listeners (`usePictureDraft`) run first, in the capture phase.
 */
let guards = 0;
const refuseDrag = (event: DragEvent) => {
  if (!carriesFiles(event) || event.defaultPrevented) return;
  event.preventDefault();
  if (event.dataTransfer) event.dataTransfer.dropEffect = "none";
};
const refuseDrop = (event: DragEvent) => {
  if (carriesFiles(event)) event.preventDefault();
};
function useDropGuard() {
  useEffect(() => {
    if (guards === 0) {
      window.addEventListener("dragover", refuseDrag);
      window.addEventListener("drop", refuseDrop);
    }
    guards += 1;
    return () => {
      guards -= 1;
      if (guards === 0) {
        window.removeEventListener("dragover", refuseDrag);
        window.removeEventListener("drop", refuseDrop);
      }
    };
  }, []);
}

/** A name to keep with a picture: its own plain file name, or `picture.<kind>` when it has none worth keeping. */
function plainName(name: string, kind: string): string {
  const base = name.split(/[/\\]/).pop()?.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 200) ?? "";
  return nameProblem(base) ? `picture.${kind}` : base;
}

/** A file's name for a line, or a plain word when it has none. */
const shownName = (file: File) => file.name.split(/[/\\]/).pop()?.trim() || "a file";

export type PictureDraft = {
  /** The canvas the pictures are read from and staged on. */
  canvas: string;
  items: Item[];
  /** The refusal line, or null. */
  line: string | null;
  /** The field, so a drop on its box is known as this draft's. */
  fieldRef: (node: HTMLElement | null) => void;
  /** Puts the focus back in the field (after the last picture is removed from the keyboard). */
  focusField: () => void;
  onPaste: (event: React.ClipboardEvent) => void;
  remove: (key: string) => void;
  /** A save is under way: nothing is added or removed until it ends. */
  saving: boolean;
  /** Whether the pictures differ from those the words had when writing started. */
  changed: boolean;
  /**
   * Stages the new pictures for the save, one by one: what the save names, or null when one could not be staged (the line names it).
   * A picture staged once is not sent again when Save is pressed again.
   */
  prepare: () => Promise<{ refs: AttachmentRef[]; tokens: string[] } | null>;
  /** After a save that failed: lets its staged pictures go, and says so in the line unless `say` is false. */
  release: (tokens: string[], say?: boolean) => void;
  /** Gives the pictures away, still alive, to a draft kept out of view: they are not let go when this field goes. */
  handOver: () => CarriedPictures;
  /** Gives the pictures to a draft kept as its box closes (Escape): they live on while the field is closed and its draft waits. */
  keep: () => CarriedPictures;
  /** The pictures of a kept draft opened again in place: taken once the field opens. */
  bringBack: (pictures: CarriedPictures | null | undefined) => void;
};

/**
 * The pictures of one field while it is written. `active` while the field is open; `seed` the pictures its words already have (an
 * edit, a changed answer); `start` changes whenever a new writing starts, which puts the pictures back to `seed`; `saving` while its
 * save runs.
 */
export function usePictureDraft(
  canvas: string,
  active: boolean,
  seed: CanvasAttachment[] | undefined,
  start: unknown,
  saving = false,
  /** Pictures handed over by the same draft before its screen went out of view (`handOver`): the writing starts from them. */
  carried?: CarriedPictures | null,
): PictureDraft {
  useDropGuard();
  const seeded = useCallback(
    (): Item[] => (seed ?? []).map((one) => ({ key: one.file, url: attachmentUrl(canvas, one.file), name: one.name, kept: one })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [canvas, (seed ?? []).map((one) => one.file).join("|")],
  );
  const [items, setItems] = useState<Item[]>(() => carried ?? seeded());
  const carriedNow = useRef(carried ?? null);
  /* Pictures handed over to a kept draft live on: they are let go by the field that takes them back. */
  const handedOver = useRef(false);
  /* Pictures kept by a draft whose box was closed while this field stays: never let go here until taken back. */
  const kept = useRef(new Set<string>());
  const [line, setLine] = useState<string | null>(null);
  const [taking, setTaking] = useState(false);
  const itemsNow = useRef(items);
  itemsNow.current = items;
  const savingNow = useRef(saving);
  savingNow.current = saving;
  const field = useRef<HTMLElement | null>(null);
  const fieldRef = useCallback((node: HTMLElement | null) => {
    field.current = node;
  }, []);

  /* A new writing starts from the words' own pictures; the pictures of the last one, and anything staged for them, are let go. */
  useEffect(() => {
    const was = itemsNow.current;
    const back = carriedNow.current;
    if (back) {
      /* Kept until the field opens, then taken once. */
      if (!active) return;
      carriedNow.current = null;
      for (const one of back) kept.current.delete(one.key);
      setItems(back);
      return;
    }
    const letGo = was.filter((one) => !kept.current.has(one.key));
    for (const one of letGo) if (one.file) URL.revokeObjectURL(one.url);
    const staged = letGo.flatMap((one) => (one.token ? [one.token] : []));
    if (staged.length > 0) void discardStaged(canvas, staged);
    setItems(seeded());
    setLine(null);
    setTaking(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [start, active]);
  useEffect(
    () => () => {
      /* After the rest of the field's own leaving, which may hand the pictures over to a kept draft first. */
      queueMicrotask(() => {
        if (handedOver.current) return;
        for (const one of itemsNow.current) if (one.file && !kept.current.has(one.key)) URL.revokeObjectURL(one.url);
      });
    },
    [],
  );

  /** Adds pictures in the order given; a file that is not a picture or is over 50 MB is left out and named in the one line. */
  const add = useCallback(async (files: File[]) => {
    if (files.length === 0) return;
    if (savingNow.current) {
      setLine(WAIT_FOR_SAVE);
      return;
    }
    const refused: Array<{ name: string; why: "kind" | "large" }> = [];
    const added: Item[] = [];
    for (const file of files) {
      const kind = kindOf(new Uint8Array(await file.slice(0, 16).arrayBuffer()));
      if (!kind) {
        refused.push({ name: shownName(file), why: "kind" });
        continue;
      }
      if (file.size > MAX_ATTACHMENT_BYTES) {
        refused.push({ name: shownName(file), why: "large" });
        continue;
      }
      added.push({ key: `new-${Math.random().toString(36).slice(2)}`, url: URL.createObjectURL(file), name: plainName(file.name, kind), file });
    }
    if (added.length > 0) setItems((was) => [...was, ...added]);
    setLine(
      refused.length === 0
        ? null
        : files.length === 1
          ? refused[0].why === "kind"
            ? ONLY_PICTURES
            : PICTURE_TOO_LARGE
          : notAdded(refused),
    );
  }, []);

  /* A file dragged over the open box: its surface shows it will take it, and a drop adds it. Only this draft's own box counts. */
  useEffect(() => {
    if (!active) return;
    let timer = 0;
    const box = () => field.current?.closest("[data-canvas-draft-box], [data-canvas-pin-open]") ?? null;
    const inside = (event: DragEvent) => {
      const found = box();
      return Boolean(found && event.target instanceof Node && found.contains(event.target));
    };
    const over = (event: DragEvent) => {
      if (!carriesFiles(event) || !inside(event)) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
      setTaking(true);
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setTaking(false), 250);
    };
    const drop = (event: DragEvent) => {
      if (!carriesFiles(event) || !inside(event)) return;
      event.preventDefault();
      window.clearTimeout(timer);
      setTaking(false);
      void add(Array.from(event.dataTransfer?.files ?? []));
    };
    window.addEventListener("dragover", over, true);
    window.addEventListener("drop", drop, true);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("dragover", over, true);
      window.removeEventListener("drop", drop, true);
    };
  }, [active, add]);

  /* The box's surface carries the drag look (`SURFACE_TAKING`). */
  useEffect(() => {
    const surface = field.current?.closest("[data-canvas-note-surface]");
    if (!surface) return;
    surface.toggleAttribute("data-canvas-taking", taking);
    return () => surface.removeAttribute("data-canvas-taking");
  }, [taking]);

  const onPaste = (event: React.ClipboardEvent) => {
    const files = Array.from(event.clipboardData?.files ?? []);
    if (files.length === 0) return;
    event.preventDefault();
    void add(files);
  };

  const remove = (key: string) => {
    if (savingNow.current) return;
    setItems((was) => {
      const gone = was.find((one) => one.key === key);
      if (gone?.file) URL.revokeObjectURL(gone.url);
      if (gone?.token) void discardStaged(canvas, [gone.token]);
      return was.filter((one) => one.key !== key);
    });
    setLine(null);
  };

  const seedFiles = (seed ?? []).map((one) => one.file);
  const changed = items.length !== seedFiles.length || items.some((one, at) => one.kept?.file !== seedFiles[at]);

  const prepare = async () => {
    const refs: AttachmentRef[] = [];
    const tokens: string[] = [];
    setLine(null);
    for (const one of itemsNow.current) {
      if (one.kept) {
        refs.push({ file: one.kept.file });
        continue;
      }
      let token = one.token;
      if (!token) {
        const staged = await stageAttachment(canvas, one.file as File);
        if ("refused" in staged) {
          setLine(staged.refused === "large" ? `${one.name} is over 50 MB, so it was not saved` : staged.refused === "kind" ? `${one.name} is not a picture, so it was not saved` : notSaved(one.name));
          return null;
        }
        const key = one.key;
        const made = staged.token;
        token = made;
        setItems((was) => was.map((item) => (item.key === key ? { ...item, token: made } : item)));
        itemsNow.current = itemsNow.current.map((item) => (item.key === key ? { ...item, token: made } : item));
      }
      tokens.push(token);
      refs.push({ token, name: one.name });
    }
    return { refs, tokens };
  };

  const release = (tokens: string[], say = true) => {
    void discardStaged(canvas, tokens);
    setItems((was) => was.map((item) => (item.token && tokens.includes(item.token) ? { ...item, token: undefined } : item)));
    itemsNow.current = itemsNow.current.map((item) => (item.token && tokens.includes(item.token) ? { ...item, token: undefined } : item));
    if (say) setLine(NOT_SAVED);
  };

  return {
    canvas,
    items,
    line,
    fieldRef,
    focusField: () => field.current?.focus(),
    onPaste,
    remove,
    saving,
    changed,
    prepare,
    release,
    handOver: () => {
      handedOver.current = true;
      return itemsNow.current;
    },
    keep: () => {
      for (const one of itemsNow.current) kept.current.add(one.key);
      return itemsNow.current;
    },
    bringBack: (pictures) => {
      carriedNow.current = pictures && pictures.length > 0 ? pictures : null;
    },
  };
}

/** One picture in a line: where it is read from, its name, and its size when known (a saved one's, or once it has loaded). */
type Shown = { key: string; src: string; name: string; width?: number; height?: number };

/**
 * One line of thumbnails, never more: it scrolls sideways (a trackpad, shift and the wheel, or the focus moving along it), and reaches
 * the box's edge, so the last one it shows is cut there when more follow. Pressing one opens it large; with `onRemove`, the line is
 * being written with: each thumbnail has its remove button, Delete or Backspace on a focused one removes it, and the lightbox offers
 * Remove. Adding scrolls to the newest; removing keeps the place.
 */
function PictureLine({
  canvas,
  pictures,
  onRemove,
  onEmpty,
  disabled = false,
  className,
  mark,
  inField = false,
}: {
  canvas: string;
  pictures: Shown[];
  onRemove?: (key: string) => void;
  /** Where the focus goes when the last picture was removed from the keyboard. */
  onEmpty?: () => void;
  /** A save is under way: nothing is removed. */
  disabled?: boolean;
  className?: string;
  /** The line's own mark, for the tests: `data-canvas-picture-draft` or `data-canvas-pictures`. */
  mark: Record<string, string>;
  /** Drawn at the top of the text field being written in, inside the field's own padding, rather than reaching the box's edge. */
  inField?: boolean;
}) {
  const pad = inField ? FIELD_PADDING : BOX_PADDING;
  const line = useRef<HTMLDivElement | null>(null);
  const [open, setOpen] = useState<number | null>(null);
  const [sizes, setSizes] = useState<Record<string, { w: number; h: number }>>({});
  /** After a removal from the keyboard, which thumbnail takes the focus. */
  const focusAt = useRef<number | null>(null);
  const count = useRef(0);

  /* Adding scrolls a line being written with to the newest, the first pictures too; removing leaves it where it is. A saved line
     opens at its start. */
  useLayoutEffect(() => {
    const node = line.current;
    if (node && onRemove && pictures.length > count.current) node.scrollTo({ left: node.scrollWidth, behavior: count.current > 0 ? "smooth" : "auto" });
    count.current = pictures.length;
    if (focusAt.current !== null) {
      const at = focusAt.current;
      focusAt.current = null;
      const buttons = node?.querySelectorAll<HTMLButtonElement>("[data-canvas-picture-open]") ?? [];
      if (buttons.length === 0) onEmpty?.();
      else buttons[Math.min(at, buttons.length - 1)].focus();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pictures.length, onEmpty]);

  /* The canvas turns a wheel into a pan; over a line that can scroll, a sideways wheel (or shift and the wheel) scrolls it instead. */
  const hasLine = pictures.length > 0;
  useEffect(() => {
    const node = line.current;
    if (!node) return;
    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.metaKey || node.scrollWidth <= node.clientWidth) return;
      if (event.shiftKey && Math.abs(event.deltaX) < Math.abs(event.deltaY)) {
        event.preventDefault();
        event.stopPropagation();
        node.scrollLeft += event.deltaY;
        return;
      }
      if (Math.abs(event.deltaX) > Math.abs(event.deltaY)) event.stopPropagation();
    };
    node.addEventListener("wheel", onWheel, { passive: false });
    return () => node.removeEventListener("wheel", onWheel);
  }, [hasLine]);

  /**
   * Brings a thumbnail wholly into the line, so a cut one is never pressed by its cut part. Measured on screen and turned into the
   * line's own pixels, since the box is scaled to keep its size at any zoom.
   */
  const bringIn = (tile: HTMLElement) => {
    const node = line.current;
    if (!node) return;
    const area = node.getBoundingClientRect();
    const box = tile.getBoundingClientRect();
    const scale = area.width / Math.max(1, node.offsetWidth) || 1;
    const edge = pad * scale;
    const by = box.left < area.left + edge ? box.left - area.left - edge : box.right > area.right - edge ? box.right - area.right + edge : 0;
    if (Math.abs(by) < 1) return;
    /* A scroller without `scrollBy` (an older engine, a test's document) still moves, without the glide. */
    if (typeof node.scrollBy === "function") node.scrollBy({ left: by / scale, behavior: "smooth" });
    else node.scrollLeft += by / scale;
  };

  if (!hasLine) return null;
  const items = pictures.map((one) => {
    const size = one.width && one.height ? { w: one.width, h: one.height } : (sizes[one.key] ?? { w: 1600, h: 1000 });
    return { file: one.key, name: one.name, w: size.w, h: size.h, src: one.src };
  });
  const removeShown = () => {
    if (open === null || !onRemove || disabled) return;
    onRemove(pictures[open].key);
    if (pictures.length <= 1) setOpen(null);
    else setOpen(Math.min(open, pictures.length - 2));
  };

  return (
    <div className={cn(inField ? null : "mt-2.5", className)} style={inField ? undefined : { marginInline: -BOX_PADDING }} data-canvas-new="note-attachments" {...mark}>
      <div
        ref={line}
        /* Room above for the remove buttons, which sit over each thumbnail's corner, and for their focus ring. */
        className={cn("flex gap-2 overflow-x-auto overflow-y-hidden overscroll-x-contain pb-0.5", inField ? "pt-3" : "pt-2")}
        style={{ paddingInline: pad, scrollPaddingInline: pad }}
        data-canvas-picture-line=""
      >
        {pictures.map((one, at) => (
          <div
            key={one.key}
            className="relative shrink-0"
            style={{ width: THUMB, height: THUMB }}
            data-canvas-picture={at + 1}
            onFocus={(event) => bringIn(event.currentTarget)}
            onPointerEnter={(event) => bringIn(event.currentTarget)}
          >
            <button
              type="button"
              aria-label={`Picture ${at + 1} of ${pictures.length}`}
              className={cn("block h-full w-full overflow-hidden rounded-xl hover:ring-[rgb(121_124_124)]", TILE_FILL, TILE_EDGE, EASE, FOCUS)}
              data-canvas-picture-open={at + 1}
              onClick={() => setOpen(at)}
              onKeyDown={(event) => {
                if (!onRemove || disabled || open !== null || (event.key !== "Delete" && event.key !== "Backspace")) return;
                event.preventDefault();
                /* The last one takes the line with it, so the focus goes to the field now; else to the one that takes its place. */
                if (pictures.length === 1) onEmpty?.();
                else focusAt.current = at;
                onRemove(one.key);
              }}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={one.src}
                alt={one.name}
                draggable={false}
                className="h-full w-full object-cover"
                onLoad={(event) => {
                  const { naturalWidth: w, naturalHeight: h } = event.currentTarget;
                  if (w > 0 && h > 0) setSizes((was) => (was[one.key] ? was : { ...was, [one.key]: { w, h } }));
                }}
              />
            </button>
            {onRemove ? (
              <span className="absolute -right-1.5 -top-1.5 flex">
                <CanvasTooltip
                  mark={0}
                  compact
                  part="note-attachments"
                  label={
                    <button
                      type="button"
                      aria-label={`Remove picture ${at + 1}`}
                      className={cn("grid h-5 w-5 place-items-center rounded-full bg-[hsl(180_15%_5.5%)] text-white hover:bg-[rgb(121_124_124)]", BUTTON_EDGE, EASE, FOCUS)}
                      data-canvas-picture-remove={at + 1}
                      onClick={() => {
                        if (!disabled) onRemove(one.key);
                      }}
                    >
                      <IconClose size={11} />
                    </button>
                  }
                >
                  Remove
                </CanvasTooltip>
              </span>
            ) : null}
          </div>
        ))}
      </div>
      {open !== null && open < items.length ? (
        <EvidenceLarge
          canvas={canvas}
          items={items}
          counted="Attached pictures"
          at={open}
          onAt={setOpen}
          onClose={() => setOpen(null)}
          actions={
            onRemove ? (
              <button
                type="button"
                className={cn(
                  "inline-flex h-11 items-center justify-center gap-2 rounded-full px-5 text-[0.9375rem] font-medium",
                  /* The delete family at rest is Delete's hover (its wash and lighter words); hover and press go one step deeper each. */
                  "bg-[rgb(44_23_23)] text-[rgb(244_123_123)] hover:bg-[rgb(58_27_27)] active:bg-[rgb(72_31_31)]",
                  EASE,
                  FOCUS,
                )}
                data-canvas-lightbox-remove=""
                onClick={removeShown}
              >
                <IconTrash size={18} />
                Remove
              </button>
            ) : undefined
          }
        />
      ) : null}
    </div>
  );
}

/**
 * The pictures being written with, drawn inside the text field at its top, over the words (`PictureField` in canvas-comments.tsx).
 * Adding one brings the field into the box's view, clear of the box's pinned action row, so the pictures are never left under a
 * scroll.
 */
export function FieldPictures({ draft }: { draft: PictureDraft }) {
  const box = useRef<HTMLDivElement | null>(null);
  const count = useRef(0);
  const shown = draft.items.length;
  useLayoutEffect(() => {
    const grew = shown > count.current;
    count.current = shown;
    const node = box.current;
    if (!grew || !node) return;
    const scroller = node.closest<HTMLElement>("[data-canvas-note-scroll]");
    if (!scroller) return;
    const area = scroller.getBoundingClientRect();
    const scale = area.height / Math.max(1, scroller.offsetHeight) || 1;
    const pinned = scroller.querySelector<HTMLElement>("[data-canvas-pinned-row]");
    const bottom = pinned ? Math.min(area.bottom, pinned.getBoundingClientRect().top) : area.bottom;
    /* The whole field when it fits, so the words under the pictures show too; else its top, the pictures. */
    const own = (node.closest<HTMLElement>("[data-canvas-field]") ?? node).getBoundingClientRect();
    const by = own.top < area.top ? own.top - area.top : own.bottom > bottom ? Math.min(own.bottom - bottom, own.top - area.top) : 0;
    if (Math.abs(by) >= 1) scroller.scrollTop += by / scale;
  }, [shown]);
  if (shown === 0) return null;
  return (
    <div ref={box}>
      <PictureLine
        canvas={draft.canvas}
        pictures={draft.items.map((one) => ({ key: one.key, src: one.url, name: one.name, width: one.kept?.width, height: one.kept?.height }))}
        onRemove={draft.remove}
        onEmpty={draft.focusField}
        disabled={draft.saving}
        inField
        mark={{ "data-canvas-picture-draft": "" }}
      />
    </div>
  );
}

/** The line under the field when a picture is refused, or when it must wait for a save to end. */
export function PictureWords({ draft }: { draft: PictureDraft }) {
  if (!draft.line) return null;
  return (
    <div data-canvas-new="note-attachments">
      {draft.line === WAIT_FOR_SAVE ? (
        <p role="status" className={WAIT_LINE} data-canvas-picture-words="" data-canvas-picture-wait="">
          {draft.line}
        </p>
      ) : (
        <p role="alert" className={LINE} data-canvas-picture-words="">
          {draft.line}
        </p>
      )}
    </div>
  );
}

/** A saved round's pictures under its words, in their line; pressing one opens it large, stepping through the round's. */
export function SavedPictures({ canvas, list, className }: { canvas: string; list: CanvasAttachment[] | undefined; className?: string }) {
  if (!list?.length) return null;
  return (
    <PictureLine
      canvas={canvas}
      className={className}
      pictures={list.map((one) => ({ key: one.file, src: attachmentUrl(canvas, one.file), name: one.name, width: one.width, height: one.height }))}
      mark={{ "data-canvas-pictures": "" }}
    />
  );
}

/** Every picture of an earlier round: its words', then those sent with the answer in its box, then those the agent showed in it. */
export const roundPictures = (round: {
  attachments?: CanvasAttachment[];
  reply?: { attachments?: CanvasAttachment[] };
  question?: { reply?: { attachments?: CanvasAttachment[] }; pictures?: CanvasAttachment[]; optionPictures?: CanvasAttachment[][] };
  answerPictures?: CanvasAttachment[];
  optionPictures?: CanvasAttachment[][];
}): CanvasAttachment[] => [
  ...(round.attachments ?? []),
  ...(round.question?.reply?.attachments ?? []),
  ...(round.reply?.attachments ?? []),
  ...(round.question?.pictures ?? []),
  ...(round.question?.optionPictures ?? []).flat(),
  ...(round.answerPictures ?? []),
  ...(round.optionPictures ?? []).flat(),
];

/** An option's thumbnail: one step smaller than a line's, so a row of words grows only a little. */
const OPTION_THUMB = 40;
/** Thumbnails an option row shows before the rest are counted in a chip. */
const OPTION_SHOWN = 2;

/**
 * The pictures the agent showed on one option, at the end of its row: two thumbnails at most, then a chip counting the rest ("+3").
 * Pressing one opens the option's pictures large, stepping through them under the option's own words; the chip opens the third.
 * A press here never reaches the row, so it never picks the option.
 */
export function OptionPictures({ canvas, list, heading }: { canvas: string; list: CanvasAttachment[] | undefined; heading: string }) {
  const [open, setOpen] = useState<number | null>(null);
  if (!list?.length) return null;
  const more = list.length - OPTION_SHOWN;
  const items = list.map((one) => ({ file: one.file, name: one.name, w: one.width, h: one.height, src: attachmentUrl(canvas, one.file) }));
  /* Plainly pressable: a pointer and, on hover, the same light ring the keyboard's focus draws. */
  const tile = cn("relative z-[1] shrink-0 cursor-pointer overflow-hidden rounded-lg hover:ring-2 hover:ring-[rgb(182_183_183)]", TILE_EDGE, EASE, FOCUS);
  return (
    <span
      className="ml-auto flex shrink-0 items-center gap-1.5 pl-1"
      data-canvas-option-pictures=""
      onClick={(event) => event.stopPropagation()}
      onPointerDown={(event) => event.stopPropagation()}
    >
      {list.slice(0, OPTION_SHOWN).map((one, at) => (
        <button
          key={one.file}
          type="button"
          aria-label={`Picture ${at + 1} of ${list.length}`}
          className={cn(tile, TILE_FILL)}
          style={{ width: OPTION_THUMB, height: OPTION_THUMB }}
          data-canvas-option-picture-open={at + 1}
          onClick={() => setOpen(at)}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={attachmentUrl(canvas, one.file)} alt={one.name} draggable={false} className="h-full w-full object-cover" />
        </button>
      ))}
      {more > 0 ? (
        <button
          type="button"
          aria-label={`${more} more ${more === 1 ? "picture" : "pictures"}`}
          className={cn(tile, "grid place-items-center bg-[rgb(38_42_42)] px-2 text-[0.75rem] font-medium text-[rgb(219_219_219)] hover:bg-[rgb(46_50_50)] hover:text-white")}
          style={{ minWidth: OPTION_THUMB, height: OPTION_THUMB }}
          data-canvas-option-picture-more=""
          onClick={() => setOpen(OPTION_SHOWN)}
        >
          +{more}
        </button>
      ) : null}
      {open !== null && open < items.length ? <EvidenceLarge canvas={canvas} items={items} counted={heading} at={open} onAt={setOpen} onClose={() => setOpen(null)} /> : null}
    </span>
  );
}
