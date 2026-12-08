/**
 * design-canvas core: the browser half of persistence.
 *
 * Comments go to a JSON file in the repo through a dev-only route, so the agent that has to act on them
 * reads the repo and nothing is copied out of a browser. The annotated picture travels with the note, so the
 * agent opens one file and sees the region the note is about.
 *
 * Every call names its canvas. One project can hold several canvases, addressed as `/design-canvas/<slug>`,
 * and the slug keeps their shots and their reviews apart. It is the first argument of every function here
 * rather than a module-level variable, which would be set by whichever canvas mounted last, while two canvases
 * open in two tabs is normal.
 */

import type {
  CanvasComment,
  CanvasCommentFile,
  CanvasShot,
  CanvasVerdict,
} from "./types";
import type { SystemManifest } from "./system";
import type { CleanupFile, CleanupPicture } from "./cleanup";
import type { CanvasRequest } from "./handoff";
import { asking } from "./note-state.mjs";

export const CANVAS_COMMENTS_ENDPOINT = "/api/design-canvas/comments";
export const CANVAS_SHOTS_ENDPOINT = "/api/design-canvas/shots";

/** `?canvas=<slug>` on an endpoint, which is how both routes resolve which canvas is being asked about. */
function at(endpoint: string, canvas: string, extra?: string): string {
  const query = `canvas=${encodeURIComponent(canvas)}${extra ? `&${extra}` : ""}`;
  return `${endpoint}?${query}`;
}

/**
 * Is this page driven by a tool rather than read by a person? An automated browser says so (`navigator.webdriver`); an agent
 * driving a real browser through an extension does not, so its tools open the canvas with `?agent=1`, which this page load and
 * every in-page navigation after it remember. Such a page never counts as the first visit.
 * Pure given its inputs, and exported for the tests.
 */
export function drivenByTool(
  nav: { webdriver?: boolean } | undefined = typeof navigator === "undefined" ? undefined : navigator,
  search: string = typeof location === "undefined" ? "" : location.search,
  store: { getItem(key: string): string | null; setItem(key: string, value: string): void } | undefined = (() => {
    try {
      return typeof sessionStorage === "undefined" ? undefined : sessionStorage;
    } catch {
      return undefined;
    }
  })(),
): boolean {
  if (nav?.webdriver) return true;
  try {
    if (new URLSearchParams(search).has("agent")) {
      store?.setItem("design-canvas-agent", "1");
      return true;
    }
    return store?.getItem("design-canvas-agent") === "1";
  } catch {
    return false;
  }
}

/** The screens waiting for the reviewer, by frame id (`CanvasCommentFile.waiting`). */
export type Waiting = Record<string, "new" | "changed">;

/**
 * Told when this page changed a canvas's waiting screens (a visit, Mark Seen, its Undo), with the canvas's slug, so every view in
 * the page that shows that canvas's marks (the switcher's rows) reads them again at once rather than at its next look. A view of
 * another canvas may hear a write the view that made it no longer draws, such as a Mark All Seen whose undo window closed after
 * the reviewer moved on.
 */
const waitingListeners = new Set<(canvas: string) => void>();
export function onWaitingChanged(listener: (canvas: string) => void): () => void {
  waitingListeners.add(listener);
  return () => waitingListeners.delete(listener);
}
function waitingChanged(canvas: string) {
  for (const listener of [...waitingListeners]) {
    try {
      listener(canvas);
    } catch {
      /* A listener's failure is its own. */
    }
  }
}

/**
 * A canvas's comments and its waiting screens. A failed read is an empty review. `unvisited` is true only when the file was
 * read and records no visit (`viewedAt`), so a failed read never counts as a first visit.
 */
export async function loadComments(canvas: string): Promise<{
  comments: CanvasComment[];
  waiting: Waiting;
  unvisited: boolean;
}> {
  const response = await fetch(at(CANVAS_COMMENTS_ENDPOINT, canvas), {
    cache: "no-store",
  });
  if (!response.ok) return { comments: [], waiting: {}, unvisited: false };
  const body = (await response.json()) as CanvasCommentFile;
  return { comments: body.comments ?? [], waiting: body.waiting ?? {}, unvisited: !body.viewedAt };
}

/** The canvases this page load has already reported a visit to. */
const reportedVisits = new Set<string>();

/** The input only a person at the page makes: a press, a key, a scroll or a touch. */
export const PERSON_INPUT = ["pointerdown", "keydown", "wheel", "touchstart"] as const;

type InputTarget = Pick<Document, "visibilityState" | "addEventListener" | "removeEventListener">;

/**
 * Resolves once a person is at the page: the page is visible and the browser reports real input on it (`isTrusted`), never input
 * a script made. A page loaded with nobody looking (a tab the browser reloaded on its own, a background tab, a browser a tool
 * drives with its automation marks hidden) never resolves it. Exported, with its document, for the tests.
 */
export function personPresent(doc: InputTarget | undefined = typeof document === "undefined" ? undefined : document): Promise<void> {
  return new Promise((resolve) => {
    if (!doc) return;
    const heard = (event: Event) => {
      if (!event.isTrusted || doc.visibilityState !== "visible") return;
      for (const name of PERSON_INPUT) doc.removeEventListener(name, heard, true);
      resolve();
    };
    for (const name of PERSON_INPUT) doc.addEventListener(name, heard, { capture: true, passive: true });
  });
}

/**
 * Record the first visit: the route sets `viewedAt` once and empties the waiting queue. Returns the queue as the
 * file now holds it, or null when the write was refused or failed, which changes nothing on screen.
 * Sent at most once per canvas per page load, and only once a person is at the page (`personPresent`): a page loading is not a
 * visit. A review file removed while the page stays open (the oracle clears its probe key at the end of a run) is not written
 * again by a later look.
 */
export async function markViewed(canvas: string, present: () => Promise<void> = personPresent): Promise<Waiting | null> {
  /* An automated browser or an agent's tools (an agent checking its work, the oracle) never count as the visit. */
  if (drivenByTool()) return null;
  if (reportedVisits.has(canvas)) return null;
  reportedVisits.add(canvas);
  await present();
  if (drivenByTool()) return null;
  try {
    const response = await fetch(at(CANVAS_COMMENTS_ENDPOINT, canvas), {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ viewed: true }),
    });
    if (!response.ok) return null;
    const waiting = ((await response.json()) as CanvasCommentFile).waiting ?? {};
    waitingChanged(canvas);
    return waiting;
  } catch {
    return null;
  }
}

/** Approve screens, new or changed: they leave the waiting queue. Returns the queue as the file now holds it. */
/** Undo Mark Seen: the screens back in the review queue with the mark each had (`waiting`). */
export async function unmarkReviewed(canvas: string, marks: Waiting): Promise<Waiting> {
  const response = await fetch(at(CANVAS_COMMENTS_ENDPOINT, canvas), {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ unreviewed: marks }),
  });
  if (!response.ok) throw new Error(`Could not save (${response.status})`);
  const waiting = ((await response.json()) as CanvasCommentFile).waiting ?? {};
  waitingChanged(canvas);
  return waiting;
}

export async function markReviewed(canvas: string, ids: string[]): Promise<Waiting> {
  const response = await fetch(at(CANVAS_COMMENTS_ENDPOINT, canvas), {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ reviewed: ids }),
  });
  if (!response.ok) throw new Error(`Could not save (${response.status})`);
  const waiting = ((await response.json()) as CanvasCommentFile).waiting ?? {};
  waitingChanged(canvas);
  return waiting;
}

/**
 * Tell the waiting agent that Send was pressed: the route writes a marker (`rounds/<slug>/handoff.json`) and
 * `tool/wait-handoff.mjs` builds the prompt itself from the review file. No text travels. `ok` is false when the write was
 * refused or failed; `listening` is whether a wait was there to take it (when none was, the marker waits for the next one).
 */
export async function saveHandoff(canvas: string): Promise<{ ok: boolean; status: number | null; listening: boolean }> {
  try {
    const response = await fetch(at(CANVAS_COMMENTS_ENDPOINT, canvas), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ handoff: true }),
    });
    const answer = response.ok ? ((await response.json().catch(() => null)) as { listening?: unknown } | null) : null;
    return { ok: response.ok, status: response.status, listening: answer?.listening === true };
  } catch {
    /* No answer at all: the server is down or unreachable. */
    return { ok: false, status: null, listening: false };
  }
}

/**
 * Copy in the Hand Off menu hands the same records over through the chat, so it records what it carried as a Send does
 * (`handedOffAt`), without waking anyone. Best effort: a refused record leaves the clipboard as it is.
 */
export async function markCopied(canvas: string): Promise<boolean> {
  try {
    const response = await fetch(at(CANVAS_COMMENTS_ENDPOINT, canvas), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ handoff: "copy" }),
    });
    return response.ok;
  } catch {
    return false;
  }
}

/**
 * The reviewer's answer in a note's box: which option (its number, 1 for the first) and their own words. The route checks it
 * against the signed record, keeps the words in the note's record and leaves a marker for the waiting agent; `listening` says
 * whether one will pick it up now. `error` is the route's reason when it refused.
 */
export async function sendReply(
  canvas: string,
  id: string,
  reply: { option: number | null; text: string; attachments?: AttachmentRef[] },
): Promise<{ ok: boolean; status: number | null; listening: boolean; comments: CanvasComment[] | null; error: string | null }> {
  try {
    const response = await fetch(at(CANVAS_COMMENTS_ENDPOINT, canvas), {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        id,
        reply: {
          ...(reply.option ? { option: reply.option } : {}),
          ...(reply.text.trim() ? { text: reply.text } : {}),
          ...(reply.attachments ? { attachments: reply.attachments } : {}),
        },
      }),
    });
    const answer = (await response.json().catch(() => null)) as (CanvasCommentFile & { listening?: unknown; error?: unknown }) | null;
    return {
      ok: response.ok,
      status: response.status,
      listening: answer?.listening === true,
      comments: response.ok ? (answer?.comments ?? null) : null,
      error: !response.ok && typeof answer?.error === "string" ? answer.error : null,
    };
  } catch {
    return { ok: false, status: null, listening: false, comments: null, error: null };
  }
}

/** Approve a worked note, or take the approval back: it keeps its place until the review ends. Returns the records. */
export async function setApproved(canvas: string, id: string, approved: boolean): Promise<CanvasComment[]> {
  const response = await fetch(at(CANVAS_COMMENTS_ENDPOINT, canvas), {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ id, approved }),
  });
  if (!response.ok) throw new Error(`Could not save the approval (${response.status})`);
  return ((await response.json()) as CanvasCommentFile).comments ?? [];
}

/** The review of the comments ended: the notes sent back during it leave the review row's walk. Returns the records. */
export async function clearWalk(canvas: string, ids: string[]): Promise<CanvasComment[]> {
  const response = await fetch(at(CANVAS_COMMENTS_ENDPOINT, canvas), {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ ids, walk: false }),
  });
  if (!response.ok) throw new Error(`Could not end the review (${response.status})`);
  return ((await response.json()) as CanvasCommentFile).comments ?? [];
}

/** What became of the answers sent in notes' boxes (`taken`, `sent` or `kept`), or null when the server cannot say. */
export async function loadReplies(canvas: string): Promise<Array<{ id: string; state: "taken" | "sent" | "kept" }> | null> {
  try {
    const response = await fetch(at(CANVAS_COMMENTS_ENDPOINT, canvas, "replies=1"), { cache: "no-store" });
    if (!response.ok) return null;
    const answer = (await response.json().catch(() => null)) as { replies?: unknown } | null;
    return Array.isArray(answer?.replies) ? (answer.replies as Array<{ id: string; state: "taken" | "sent" | "kept" }>) : null;
  } catch {
    return null;
  }
}

/**
 * Whether a note was marked worked by removing its own frame (`drain.mjs --removed`): closed with its frame. The screen's absence
 * is the result the note asked for, so it is never reviewed, counted or drawn; its record stays, as a worked note's does.
 */
export const removedNote = (comment: CanvasComment) => Boolean(comment.removedAt) && Boolean(comment.consumedAt) && (!comment.kind || comment.kind === "note");

/**
 * A press of an empty view's button, or Add Original: only the request's id, the device in view and, for an original, its frame.
 * The route checks it against its fixed list and the declaration and writes a marker the waiting agent takes; `listening` says
 * whether one will pick it up now, as for Send.
 */
export async function saveRequest(
  canvas: string,
  request: CanvasRequest,
): Promise<{ ok: boolean; status: number | null; listening: boolean }> {
  try {
    const response = await fetch(at(CANVAS_COMMENTS_ENDPOINT, canvas), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ request: { id: request.id, device: request.device, ...(request.frame ? { frame: request.frame } : {}) } }),
    });
    const answer = response.ok ? ((await response.json().catch(() => null)) as { listening?: unknown } | null) : null;
    return { ok: response.ok, status: response.status, listening: answer?.listening === true };
  } catch {
    return { ok: false, status: null, listening: false };
  }
}

/** What became of the requests pressed on a canvas (`sent` or `kept`), or null when the server cannot say. */
export async function loadRequests(canvas: string): Promise<Array<CanvasRequest & { state: "sent" | "kept" }> | null> {
  try {
    const response = await fetch(at(CANVAS_COMMENTS_ENDPOINT, canvas, "requests=1"), { cache: "no-store" });
    if (!response.ok) return null;
    const answer = (await response.json().catch(() => null)) as { requests?: unknown } | null;
    return Array.isArray(answer?.requests) ? (answer.requests as Array<CanvasRequest & { state: "sent" | "kept" }>) : null;
  } catch {
    return null;
  }
}

/** Read the verdicts back out of the comments. Derived, never a second list: see `CanvasCommentKind`. */
export function verdictsIn(comments: CanvasComment[]): CanvasVerdict[] {
  return comments
    .filter((one) => one.kind === "like" || one.kind === "dislike")
    .map((one) => ({
      screenId: one.screenId,
      value: one.kind as "like" | "dislike",
    }));
}

/**
 * Keep an option, drop it, or clear the verdict with `null`.
 *
 * What the server needs from the canvas, and why the caller passes it. A verdict is written as a comment, and a
 * comment in this file reads on its own without the declaration beside it: the label, the route and the pinned
 * state are denormalised into it. Only the canvas knows those, so they travel with the press. `image` is the
 * screen's already-captured shot rather than a freshly drawn one: the region is the whole frame, so there is no
 * outline to draw, and re-encoding a PNG on every press would make the button slow.
 *
 * Returns the whole file, so one answer settles both the comments and the verdicts read out of them.
 */
export async function setVerdict(
  canvas: string,
  verdict: {
    screenId: string;
    value: "like" | "dislike" | null;
    flowId?: string;
    label?: string;
    route?: string;
    state?: string | null;
    image?: string;
  },
): Promise<CanvasCommentFile> {
  const response = await fetch(at(CANVAS_COMMENTS_ENDPOINT, canvas), {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ verdict }),
  });
  if (!response.ok)
    throw new Error(`Could not save the verdict (${response.status})`);
  return (await response.json()) as CanvasCommentFile;
}

/** What was captured, and what was proved about each capture. The canvas cannot draw a frame without it. */
export async function loadShots(canvas: string): Promise<CanvasShot[]> {
  const response = await fetch(at(CANVAS_SHOTS_ENDPOINT, canvas), {
    cache: "no-store",
  });
  if (!response.ok) return [];
  const manifest = (await response.json()) as { shots?: CanvasShot[] };
  return manifest.shots ?? [];
}

export type HomeCanvasFacts = {
  shots: Array<Pick<CanvasShot, "screenId" | "w" | "h" | "hash"> & { small?: boolean }>;
  /** Each theme's cover version (file time), absent before the first cover was taken. */
  cover?: { dark?: number; light?: number };
  comments: CanvasComment[];
  waiting: Waiting;
};

/** Every canvas's screens (size and version only) and comments, in one request, for the canvases' home page. */
export async function loadHome(): Promise<Record<string, HomeCanvasFacts>> {
  const response = await fetch(`${CANVAS_SHOTS_ENDPOINT}?home=1`, { cache: "no-store" });
  if (!response.ok) return {};
  const body = (await response.json()) as { canvases?: Record<string, HomeCanvasFacts> };
  return body.canvases ?? {};
}

/**
 * The design system tab's manifest, null when nothing has been photographed, undefined when the request failed (so an
 * unanswered request is never read as an empty Design System).
 */
export async function loadSystem(canvas: string): Promise<SystemManifest | null | undefined> {
  try {
    const response = await fetch(at(CANVAS_SHOTS_ENDPOINT, canvas, "system=1"), { cache: "no-store" });
    if (!response.ok) return undefined;
    const read = (await response.json()) as SystemManifest | { missing: true };
    return "sets" in read && read.sets.length > 0 ? read : null;
  } catch {
    return undefined;
  }
}

/** The Cleanup tab's items (`components.mjs audit`), none when there are none, undefined when the request failed. */
export async function loadCleanup(canvas: string): Promise<CleanupFile | undefined> {
  try {
    const response = await fetch(at(CANVAS_SHOTS_ENDPOINT, canvas, "cleanup=1"), { cache: "no-store" });
    if (!response.ok) return undefined;
    const read = (await response.json()) as CleanupFile;
    return Array.isArray(read.items) ? read : { items: [] };
  } catch {
    return undefined;
  }
}

/** Calls `load` until it answers (anything but undefined), a few seconds apart, and hands the answer on; `stop` ends it. */
export function untilAnswered<T>(load: () => Promise<T | undefined>, done: (found: T) => void): () => void {
  let stopped = false;
  let timer = 0;
  const attempt = () =>
    void load().then((found) => {
      if (stopped) return;
      if (found === undefined) timer = window.setTimeout(attempt, 3000);
      else done(found);
    });
  attempt();
  return () => {
    stopped = true;
    window.clearTimeout(timer);
  };
}

/** One picture of a cleanup item: a Design System cell by its set, cell and hash, or a copy cut out of a screen. */
export function cleanupShotUrl(canvas: string, picture: CleanupPicture): string {
  if (picture.set && picture.cell) return systemShotUrl(canvas, picture.set, picture.cell, picture.hash ?? "");
  return at(CANVAS_SHOTS_ENDPOINT, canvas, `cleanup=${encodeURIComponent(picture.src.replace(/^_cleanup\//, ""))}`);
}

/** One picture of the design system tab. The hash makes a reshot cell a new URL rather than new bytes at an old one. */
export function systemShotUrl(canvas: string, set: string, cell: string, hash: string): string {
  return at(CANVAS_SHOTS_ENDPOINT, canvas, `system=${encodeURIComponent(set)}&cell=${encodeURIComponent(cell)}&v=${hash}`);
}

/** The id, the timestamps and the annotated file are the server's business. */
export type NewComment = {
  screenId: string;
  region: CanvasComment["region"];
  note: string;
  /** The captured shot with this comment's outline drawn on it, as a PNG data URL. */
  image: string;
  shotHash: string;
  /** Filled in by the canvas from the declaration, so the file reads without it. */
  flowId?: string;
  /** The tab and the group of the frame it was drawn on (`CanvasComment.writtenOn`). */
  writtenOn?: { view: string; group: string };
  label?: string;
  route?: string;
  state?: string | null;
  /** The pictures pasted or dropped into the box, staged first (`stageAttachment`). */
  attachments?: AttachmentRef[];
};

/**
 * A picture as a save names it: one staged from the box by its token and original name, or, in an edit or a changed answer, one
 * the words already have, by its file.
 */
export type AttachmentRef = { token: string; name: string } | { file: string };

/**
 * Stages one picture for a comment box: its bytes as they are (`application/octet-stream`), streamed from the file by the browser, so
 * nothing is encoded or copied on the page however large it is. The route reads what it is from its bytes, keeps it until the save
 * that names its token, and answers its size. `refused` says why it was not taken: `large` (over 50 MB), `kind` (not a PNG, JPEG,
 * WebP or GIF), or `failed` (no answer, or another refusal).
 */
export async function stageAttachment(
  canvas: string,
  picture: Blob,
): Promise<{ token: string; width: number; height: number; bytes: number } | { refused: "large" | "kind" | "failed" }> {
  try {
    const response = await fetch(at(CANVAS_COMMENTS_ENDPOINT, canvas, "attachment=1"), {
      method: "POST",
      headers: { "content-type": "application/octet-stream" },
      body: picture,
    });
    if (response.status === 413) return { refused: "large" };
    if (response.status === 415) return { refused: "kind" };
    if (!response.ok) return { refused: "failed" };
    const answer = (await response.json()) as { token?: unknown; width?: unknown; height?: unknown; bytes?: unknown };
    return typeof answer.token === "string"
      ? { token: answer.token, width: Number(answer.width), height: Number(answer.height), bytes: Number(answer.bytes) }
      : { refused: "failed" };
  } catch {
    return { refused: "failed" };
  }
}

/** Lets go of staged pictures no save will name (a save that failed). Best effort: the route removes them later anyway. */
export async function discardStaged(canvas: string, tokens: string[]): Promise<void> {
  if (tokens.length === 0) return;
  try {
    await fetch(at(CANVAS_COMMENTS_ENDPOINT, canvas, `pending=${tokens.map(encodeURIComponent).join(",")}`), { method: "DELETE" });
  } catch {
    /* The route sweeps staged pictures no save named. */
  }
}

/** Where the box reads an attached picture: by its plain file name, which the route serves only when a record names it. */
export function attachmentUrl(canvas: string, file: string): string {
  return at(CANVAS_COMMENTS_ENDPOINT, canvas, `attachment=${encodeURIComponent(file.split("/").pop() ?? "")}`);
}

/**
 * Which frame a saved comment is drawn on, when the same screen is drawn once per group. The frame of the group
 * it was drawn in when that group is on the canvas; else the first frame that carries the screen, so a comment
 * never goes homeless: one made on the grouped view (its `flowId` is a flow, not an exploration) still shows
 * on the exploration tab, on its first copy there, and one made before groups were recorded (no
 * `flowId`) behaves the same. Drawn on every copy, a comment is duplicated once per group; drawn on none, the
 * review bar counts a comment that leads nowhere.
 */
export function homeFrameOf<T extends { screenId: string; groupId: string }>(
  comment: { screenId: string; flowId?: string; writtenOn?: { view: string; group: string } },
  frames: T[],
): T | undefined {
  const same = frames.filter((frame) => frame.screenId === comment.screenId);
  /* The group it was written in comes first: on Grouped Screens that is a section, which `flowId` never names. */
  return (
    same.find((frame) => Boolean(comment.writtenOn) && frame.groupId === comment.writtenOn?.group) ??
    same.find((frame) => Boolean(comment.flowId) && frame.groupId === comment.flowId) ??
    same[0]
  );
}

/** Whether a saved comment belongs on this frame: the frame is its home among `frames`. */
export function belongsOnFrame<T extends { screenId: string; groupId: string }>(
  comment: { screenId: string; flowId?: string; writtenOn?: { view: string; group: string } },
  frame: T,
  frames: T[],
): boolean {
  const home = homeFrameOf(comment, frames);
  return home != null && home.screenId === frame.screenId && home.groupId === frame.groupId;
}

export async function saveComment(
  canvas: string,
  comment: NewComment,
): Promise<CanvasComment[]> {
  const response = await fetch(at(CANVAS_COMMENTS_ENDPOINT, canvas), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(comment),
  });
  if (!response.ok)
    throw new Error(`Could not save the comment (${response.status})`);
  const file = (await response.json()) as CanvasCommentFile;
  return file.comments ?? [];
}

/** Everything, records and pictures. What the handoff panel offers once the work has been handed over. */
export async function clearComments(canvas: string, keep: string[] = []): Promise<CanvasComment[]> {
  /* `keep`: the staged pictures of drafts still being written or kept, which stay. */
  const response = await fetch(at(CANVAS_COMMENTS_ENDPOINT, canvas, keep.length > 0 ? `all=1&keep=${keep.join(",")}` : "all=1"), {
    method: "DELETE",
  });
  if (!response.ok)
    throw new Error(`Could not clear the comments (${response.status})`);
  const file = (await response.json()) as CanvasCommentFile;
  return file.comments ?? [];
}

/**
 * Rewrite a comment's words in place. The region, the annotated picture and the shot it was drawn on stay
 * untouched: the sentence was wrong, not the place.
 */
export async function editComment(
  canvas: string,
  id: string,
  note: string,
  /** The words' pictures after the edit, when they changed: the ones kept by file, the new ones by token. */
  attachments?: AttachmentRef[],
): Promise<CanvasComment[]> {
  const response = await fetch(at(CANVAS_COMMENTS_ENDPOINT, canvas), {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ id, note, ...(attachments ? { attachments } : {}) }),
  });
  if (!response.ok)
    throw new Error(`Could not save the edit (${response.status})`);
  const file = (await response.json()) as CanvasCommentFile;
  return file.comments ?? [];
}

/**
 * Dismiss with another round of feedback. The comment stays one comment on one rectangle: the new words
 * replace the old, the old join `history`, and it goes back to being unconsumed, which puts it back in the
 * agent's queue. The picture is redrawn from the current screenshot, because that is the one the new words
 * are about.
 */
export async function addFeedback(
  canvas: string,
  id: string,
  note: string,
  image: string,
  shotHash: string,
  /** The new round's own pictures; the earlier round keeps its. */
  attachments?: AttachmentRef[],
): Promise<CanvasComment[]> {
  const response = await fetch(at(CANVAS_COMMENTS_ENDPOINT, canvas), {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ id, note, image, shotHash, reopen: true, ...(attachments ? { attachments } : {}) }),
  });
  if (!response.ok)
    throw new Error(`Could not send the feedback (${response.status})`);
  const file = (await response.json()) as CanvasCommentFile;
  return file.comments ?? [];
}

export async function deleteComment(
  canvas: string,
  id: string,
): Promise<CanvasComment[]> {
  return deleteComments(canvas, [id]);
}

/**
 * One request for the whole batch, which is what Approve All needs: each request rewrites the whole records
 * file, so parallel deletes would race and only the last would stick. Sending the ids together makes it a
 * single read-modify-write.
 */
export async function deleteComments(
  canvas: string,
  ids: string[],
): Promise<CanvasComment[]> {
  if (ids.length === 0) return (await loadComments(canvas)).comments;
  const response = await fetch(
    at(CANVAS_COMMENTS_ENDPOINT, canvas, `ids=${ids.map(encodeURIComponent).join(",")}`),
    { method: "DELETE" },
  );
  if (!response.ok)
    throw new Error(
      `Could not delete ${ids.length === 1 ? "the comment" : "the comments"} (${response.status})`,
    );
  const file = (await response.json()) as CanvasCommentFile;
  return file.comments ?? [];
}

/**
 * The comments waiting for review among `frames`: worked notes whose home frame is one of them. A note on a frame not
 * among them is not counted, because nothing there leads to it.
 */
export function reviewQueueOn<T extends { screenId: string; groupId: string }>(
  comments: CanvasComment[],
  frames: T[],
): CanvasComment[] {
  return comments.filter((comment) => inReview(comment) && homeFrameOf(comment, frames) !== undefined);
}

/**
 * A note is the reviewer's to close once the agent has marked it worked (`consumedAt`), whether or not the recapture changed
 * the picture and whether or not it was answered: the agent has handed it back. Its pin offers Approve and Dismiss, and the
 * comments queue counts it; one predicate for both, so the count and the pin always agree. Until then it is the agent's
 * instruction: Edit and Delete. A verdict is never a note to close.
 */
export const reviewable = (comment: CanvasComment) => Boolean(comment.consumedAt) && !comment.removedAt && (!comment.kind || comment.kind === "note");

/**
 * What the Comments to Review queue holds: worked notes (`reviewable`), and notes whose box holds the agent's unanswered question
 * (`asking`), which wait on the reviewer too. An asked note offers no Approve or Dismiss, since nothing was fixed.
 */
export const inReview = (comment: CanvasComment) => reviewable(comment) || asking(comment);

/**
 * What waits for review on one canvas, by kind. `frames` is every frame the canvas draws (`screenId`, `groupId`),
 * `shots` its manifest by id, `waiting` the review file's queue, `comments` its records. A waiting frame counts only when
 * it is declared and has a picture. Frames keep the declaration's order.
 *   fresh     the new-screens queue
 *   changed   the changed-screens queue: seen screens whose code changed, without comments of their own
 *   comments  worked notes whose home frame the canvas draws (the comments queue)
 */
export function waitingOn<T extends { screenId: string; groupId: string }>({
  frames,
  shots,
  waiting,
  comments,
}: {
  frames: T[];
  shots: Record<string, unknown> | null;
  waiting: Waiting;
  comments: CanvasComment[];
}): { fresh: string[]; changed: string[]; comments: number } {
  const pictured = [...new Set(frames.map((one) => one.screenId))].filter((id) => Boolean(shots?.[id]));
  /* A screen with comments of its own is reviewed through them, never through the changed-screens queue as well. */
  const commented = new Set(comments.filter((one) => !one.kind || one.kind === "note").map((one) => one.screenId));
  return {
    fresh: pictured.filter((id) => waiting[id] === "new"),
    changed: pictured.filter((id) => waiting[id] === "changed" && !commented.has(id)),
    comments: reviewQueueOn(comments, frames).length,
  };
}
