/**
 * design-canvas core: comment persistence, as files in the repo.
 *
 * Dev only: every method 404s in production. It exists so design feedback lands where an agent can read it directly.
 *
 * A comment is two files. The record in `comments/<slug>.json` says which screen, which route, which pinned state and which
 * rectangle; beside it, `comments/<slug>/<id>.png` is the captured screen with that rectangle drawn on it, so the agent
 * opens the picture and sees the outline. The canvas draws that picture in the browser, so nothing here needs an image
 * library. Reading, writing and the history live in `comment-file.mjs`, shared with the tools that write the same file.
 *
 * Generic: no knowledge of what the canvas is showing. The whole file goes with the folder.
 *
 * The canvas's own server (`tool/serve.mjs`) calls `commentsRoute` with the project's folder. The `GET`, `POST`, `PATCH` and
 * `DELETE` exported at the end read `<cwd>/design-canvas/` (the core's unit tests, and the server's parity test, call them).
 * A handler takes a web `Request` and answers a web `Response`.
 */

import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { promises as fs, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import path from "node:path";

import {
  ATTACHMENT_FILE,
  ATTACHMENT_TYPES,
  attachmentFilesOf,
  MAX_ATTACHMENT_BYTES,
  nameProblem,
  PENDING_FOLDER,
  pictureOf,
} from "./attachment-files.mjs";

import {
  commentPaths,
  type CommentPaths,
  nextCommentId,
  insertById,
  integrityProblem,
  KeptComments,
  keepPictures,
  lostComments,
  putPicturesBack,
  readCommentFile,
  type Removes,
  StaleWrite,
  withCommentLock,
  writeCommentFile,
} from "./comment-file.mjs";
import { type CanvasRequest, replyProblem, requestProblem, SYSTEM_REQUESTS } from "./handoff";
import { askedThisHandOff, asking, handedOff, handOffKey, isNote, MAX_OPTIONS, offerOf, questionKindProblem, replyOf } from "./note-state.mjs";
import { cleanupItemOf, systemSetOf } from "./system-id.mjs";
import {
  CANVAS_SLUG,
  type AgentPictures,
  type CanvasAttachment,
  type CanvasComment,
  type CanvasCommentFile,
  type CanvasDeclaration,
  type CanvasReply,
  canvasHidden,
  DESIGN_SYSTEM_SLUG,
} from "./types";

/**
 * The canvas named on the request, or `main` when none is. Validated with a whitelist because it reaches a filesystem
 * path; null means malformed.
 */
function slugOf(request: Request): string | null {
  const raw = new URL(request.url).searchParams.get("canvas");
  if (!raw) return "main";
  return CANVAS_SLUG.test(raw) ? raw : null;
}

/**
 * Where a route reads and writes. `canvasDir` is the project's `design-canvas/` folder, read per request: in a Next app
 * `<cwd>/design-canvas`; the canvas's own server passes the project it serves. `hidden` 404s every method.
 */
export type CommentsRouteOptions = {
  canvasDir?: () => string;
  hidden?: () => boolean;
  /**
   * The project's canvases as the page draws them (the Design System's included), which a request from an empty view is checked
   * against. Without it, requests are refused: only the canvas's own server knows the declaration.
   */
  canvases?: () => Record<string, CanvasDeclaration> | undefined;
  /**
   * The frames a reviewer's page may show pictures of beyond the canvas's manifest: those of its last passed round, which the canvas
   * server serves while a round is under way (`tool/passed-state.mjs`), so a note can be written on any frame on screen.
   */
  shown?: (slug: string) => Set<string> | null;
};

type Context = Required<Omit<CommentsRouteOptions, "canvases" | "shown">> & Pick<CommentsRouteOptions, "canvases" | "shown">;

const inCwd = (): string => path.join(process.cwd(), "design-canvas");

function contextOf(options: CommentsRouteOptions = {}): Context {
  return {
    canvasDir: options.canvasDir ?? inCwd,
    hidden: options.hidden ?? canvasHidden,
    canvases: options.canvases,
    shown: options.shown,
  };
}

/** A canvas's review paths, beside the tool: the whole folder is one thing to gitignore or delete. */
const pathsFor = (context: Context, slug: string): CommentPaths => commentPaths(context.canvasDir(), slug);

/**
 * The predefined words a verdict carries, so the file reads as instructions rather than as a bare enum. The round a verdict
 * drives: a like is the pick, refined with the comments; the options not liked in its panel go; variations only when the
 * reviewer asks for them in words.
 */
const VERDICT_NOTE = {
  like: "Liked. This is the pick: refine it with the comments, and drop the options not liked in this panel.",
  dislike: "Disliked. Drop this option.",
} as const;
/** On an item of the Design System's Cleanup tab: apply its suggestion, or keep it as it is for good. */
const CLEANUP_VERDICT_NOTE = {
  like: "Liked. Apply this item's suggestion, then run components.mjs audit so it leaves the Cleanup tab.",
  dislike: "Disliked. Keep it as it is: record that with components.mjs audit --keep <the item id>, so it is never offered again.",
} as const;

/**
 * Apply a verdict to a comment list. Pure, and exported for the tests. A screen holds at most one verdict: a new one
 * replaces it, `null` removes it, and a note on the same screen is never touched.
 */
export function withVerdict(
  comments: CanvasComment[],
  verdict: {
    screenId: string;
    value: "like" | "dislike" | null;
    id: string;
    flowId?: string;
    label?: string;
    route?: string;
    state?: string | null;
    image?: string;
    at: string;
  },
): CanvasComment[] {
  const kept = comments.filter(
    (one) =>
      !(
        one.screenId === verdict.screenId &&
        (one.kind === "like" || one.kind === "dislike")
      ),
  );
  if (verdict.value === null) return kept;
  return [
    ...kept,
    {
      id: verdict.id,
      kind: verdict.value,
      flowId: verdict.flowId ?? "",
      screenId: verdict.screenId,
      label: verdict.label ?? verdict.screenId,
      route: verdict.route ?? "",
      state: verdict.state ?? null,
      /* The whole frame: a verdict is about the option, not about a rectangle inside it. */
      region: { xPct: 0, yPct: 0, wPct: 100, hPct: 100 },
      /* The screen's own shot. Nothing is drawn on it, because there is no region to outline. */
      image: verdict.image ?? "",
      note: (cleanupItemOf(verdict.screenId) === null ? VERDICT_NOTE : CLEANUP_VERDICT_NOTE)[verdict.value],
      createdAt: verdict.at,
      /* The reviewer's until Hand Off carries it, like a note. */
      handedOffAt: null,
    },
  ];
}

/**
 * The first visit. Pure, and exported for the tests. The marks a canvas collects while it is being built are noise
 * to someone who has seen none of it, so the first visit records `viewedAt` and empties `waiting` in one write; from then on
 * the capture queues what arrives or changes. Null when the file already records a visit, so a second one writes nothing.
 */
export function firstVisit(file: CanvasCommentFile, at: string): CanvasCommentFile | null {
  return file.viewedAt ? null : { ...file, viewedAt: at, waiting: {} };
}

/** The header every browser the canvas's own tools drive sends (covers, the check's live proof); `x-design-canvas-view` too. */
export const MACHINE_HEADER = "x-design-canvas-machine";
const VIEW_HEADER = "x-design-canvas-view";

/**
 * Whether a first-visit write came from the canvas's own machinery rather than a person's browser, and so records nothing. Pure,
 * and exported for the tests. Told by what such a browser sends with every request: the tools' headers, a page opened as a cover
 * or for an agent (`?cover=`, `?agent` in the page address the request names), or a headless browser's own name.
 */
export function machineVisit(request: Request): string | null {
  const headers = request.headers;
  if (headers.get(MACHINE_HEADER)) return `the ${MACHINE_HEADER} header (${headers.get(MACHINE_HEADER)})`;
  if (headers.get(VIEW_HEADER)) return `the ${VIEW_HEADER} header`;
  if (/\bHeadless/i.test(headers.get("user-agent") ?? "")) return "a headless browser";
  const page = headers.get("referer");
  if (page) {
    try {
      const query = new URL(page).searchParams;
      if (query.has("cover")) return "the cover page";
      if (query.has("agent")) return "a page opened for an agent";
    } catch {
      /* An address that does not parse names no page. */
    }
  }
  return null;
}

/**
 * Every mutation goes through one queue. Each handler reads the whole file, changes it and writes it back, so two of them
 * overlapping would lose an update. A promise chain rather than a lock: this route is one dev-mode process, and a
 * rejected job does not break the chain.
 */
let queue: Promise<unknown> = Promise.resolve();

function serialized<T>(job: () => Promise<T>): Promise<T> {
  const next = queue.then(job, job);
  queue = next.catch(() => undefined);
  return next;
}

/**
 * The one way a mutation refuses: ids that are not in this canvas's file. Thrown from inside the change callback, so it
 * lands before the write and a wrong request leaves no file behind.
 */
class UnknownIds extends Error {
  constructor(readonly missing: string[]) {
    super(`unknown comment ids: ${missing.join(", ")}`);
  }
}

/** An answer named an earlier round the comment does not have: refused before the write, like an unknown id. */
class NoSuchRound extends Error {
  constructor(
    readonly id: string,
    readonly round: number,
  ) {
    super(`${id} has no round ${round}`);
  }
}

/**
 * A review file changed outside the canvas is put back by the read (`readCommentFile`); one with no signed version left to put
 * back (`integrityProblem`) has no write built on it, so it is never signed again as it is.
 */
class ChangedFile extends Error {}

/** A write the record's state does not allow (an answer already taken, a second question): refused with its reason, 409. */
class Refused extends Error {}

/** One or more options (`MAX_OPTIONS` sets no upper limit), each a line of text: the trimmed list, or null when they are not that. */
const optionsOf = (value: unknown): string[] | null => {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_OPTIONS) return null;
  const out = value.map((one) => (typeof one === "string" ? one.trim() : ""));
  return out.every((one) => one.length > 0 && one.length <= 10_000) ? out : null;
};

/** The file as read, refused when it was changed outside the canvas. */
async function readTrusted(paths: CommentPaths): Promise<CanvasCommentFile> {
  const file = await readCommentFile(paths);
  const problem = integrityProblem(file, paths.slug);
  if (problem) throw new ChangedFile(problem);
  return file;
}

/**
 * Read, change, write, as one step nothing else can interleave with. `why` is the history's commit message. An attached picture
 * the written records no longer name (its comment deleted, or the picture taken out in an edit or a changed answer) is removed
 * once the write has landed.
 */
function mutate(
  paths: CommentPaths,
  change: (file: CanvasCommentFile) => Promise<CanvasCommentFile> | CanvasCommentFile,
  why: string,
  removes: Removes | null = null,
): Promise<CanvasCommentFile> {
  /* Under the file's lock as well, so a tool or a capture in another process never writes between this read and this write. */
  return serialized(() => withCommentLock(paths, async () => {
    const before = await readTrusted(paths);
    const next = await change(before);
    let written: CanvasCommentFile;
    try {
      written = await writeCommentFile(paths, next, why, { removes });
    } catch (error) {
      /* Pictures moved in for a write that never landed are not left behind. */
      await dropUnattached(paths, next.comments, before.comments);
      throw error;
    }
    await dropUnattached(paths, before.comments, written.comments);
    return written;
  }));
}

/**
 * Presses come from the canvas page. A browser marks a fetch from the page it was served on `same-origin`; a tool's
 * request carries no such mark. A tool marks comments done or answers a question; writing a comment, approving, reopening, editing
 * or judging one is the reviewer's, on the page.
 */
const fromCanvasPage = (request: Request) => request.headers.get("sec-fetch-site") === "same-origin";
const pageOnly = () =>
  Response.json(
    { error: "only the reviewer makes this change, on the canvas page: a tool marks comments done (drain.mjs --ids) or answers a question (--answer-file)" },
    { status: 403 },
  );

/**
 * The only shape a comment id may have, and the gate every filesystem path in this file goes through. A whitelist matching
 * exactly what `nextCommentId` mints (`c` plus digits), never a sanitizer: no separators, dots or encodings get through.
 */
const ID = /^c\d+$/;

/** A comment's picture, resolved and proven to be inside the images folder. */
function imagePath(paths: CommentPaths, id: string): string | null {
  if (!ID.test(id)) return null;
  const root = path.resolve(paths.images);
  const file = path.resolve(root, `${id}.png`);
  return file.startsWith(`${root}${path.sep}`) ? file : null;
}

/**
 * A consumed verdict is spent, so it is deleted: a like is not a question, and no press on the canvas could answer one.
 * Every consumed verdict in the file goes, not only the ones a request named. The history keeps the words.
 */
async function dropSpentVerdicts(
  paths: CommentPaths,
  comments: CanvasComment[],
): Promise<CanvasComment[]> {
  const spent = comments.filter(
    (one) => Boolean(one.kind) && one.kind !== "note" && Boolean(one.consumedAt),
  );
  if (spent.length === 0) return comments;
  await Promise.all(
    spent
      .map((one) => imagePath(paths, one.id))
      .filter((file): file is string => Boolean(file))
      .map((file) => fs.rm(file, { force: true })),
  );
  const gone = new Set(spent.map((one) => one.id));
  return comments.filter((one) => !gone.has(one.id));
}

/**
 * The annotated picture, written from the data URL the canvas drew. Repo-relative path back. Prefix and slice, never a
 * regex over the whole payload: a greedy capture over a multi-megabyte string overflows the stack.
 */
const PNG_URL = "data:image/png;base64,";

/** The largest picture a comment or verdict may carry, decoded. An annotated screen is well under 1 MB. */
export const MAX_IMAGE = 8 * 1024 * 1024;

/** Whether a picture's decoded size passes `MAX_IMAGE`, counted from the base64 length without decoding it. */
function tooLarge(image: unknown): boolean {
  if (typeof image !== "string") return false;
  const base64 = image.startsWith(PNG_URL) ? image.slice(PNG_URL.length) : image;
  const padding = base64.endsWith("==") ? 2 : base64.endsWith("=") ? 1 : 0;
  return Math.floor((base64.length * 3) / 4) - padding > MAX_IMAGE;
}

const imageTooLarge = () => Response.json({ error: "the picture is too large" }, { status: 413 });

async function writeImage(
  paths: CommentPaths,
  id: string,
  dataUrl: string,
): Promise<string | null> {
  if (!dataUrl.startsWith(PNG_URL)) return null;
  const base64 = dataUrl.slice(PNG_URL.length);
  if (!base64) return null;
  const file = imagePath(paths, id);
  if (!file) return null;
  const bytes = Buffer.from(base64, "base64");
  if (bytes.length > MAX_IMAGE) return null;
  await fs.mkdir(paths.images, { recursive: true });
  await fs.writeFile(file, bytes);
  return `${paths.imagesRel}/${id}.png`;
}

/**
 * Attached pictures. A picture pasted or dropped into a comment box is staged first, one request each (`POST ?attachment=1`, its
 * bytes as `application/octet-stream`, page only), into `comments/<slug>/.pending/<token>.<ext>`, so no request carries more than one
 * picture and nothing is encoded on the way: a 50 MB picture is 50 MB on the wire. A round of words takes any number of pictures.
 * The save that names its token (a new comment, an edit, another round, an answer in the box) moves it beside the comment's own
 * picture as `<id>-a<n>.<ext>`, in the same queued write as the record. What a picture is is read from its bytes alone
 * (`pictureOf`); the bytes are written exactly as given. A save that is refused takes its staged pictures with it, a staged picture
 * no save named is removed after `PENDING_MS`, and a picture the records stop naming is removed with the write that dropped it.
 */
const PENDING = PENDING_FOLDER;
const TOKEN = /^[0-9a-f]{32}$/;
const PENDING_FILE = /^([0-9a-f]{32})\.(png|jpg|webp|gif)$/;
const PENDING_MS = 60 * 60 * 1000;
const pendingDir = (paths: CommentPaths) => path.join(paths.images, PENDING);

/** One picture as a save names it: a staged one by its token and original name, or, in an edit, one the comment already has. */
type Incoming = { token: string; name: string } | { file: string };

/** Why a save's `attachments` cannot be taken, or null. `keep` allows naming pictures the comment already has. */
function attachmentsProblem(list: unknown, keep: boolean): string | null {
  if (!Array.isArray(list)) return "attachments is a list of pictures";
  for (const one of list) {
    if (!one || typeof one !== "object" || Array.isArray(one)) return "a picture is { token, name }";
    const keys = Object.keys(one);
    const record = one as Record<string, unknown>;
    if (keys.length === 1 && keys[0] === "file") {
      if (!keep || typeof record.file !== "string") return "only an edit keeps a picture the comment already has";
      continue;
    }
    if (keys.length !== 2 || typeof record.token !== "string" || !TOKEN.test(record.token)) return "a picture is { token, name }";
    const name = nameProblem(record.name);
    if (name) return name;
  }
  return null;
}

/** The staged tokens a body names, wherever a save carries them. */
function stagedTokens(list: unknown): string[] {
  return Array.isArray(list)
    ? list.flatMap((one) => (one && typeof one === "object" && typeof (one as { token?: unknown }).token === "string" && TOKEN.test((one as { token: string }).token) ? [(one as { token: string }).token] : []))
    : [];
}

/** A staged picture's file by its token, or null. Found by listing the folder, never by building a path from the request. */
function pendingFile(paths: CommentPaths, token: string): { file: string; ext: string } | null {
  let names: string[];
  try {
    names = readdirSync(pendingDir(paths));
  } catch {
    return null;
  }
  for (const name of names) {
    const found = PENDING_FILE.exec(name);
    if (found && found[1] === token) return { file: path.join(pendingDir(paths), name), ext: found[2] };
  }
  return null;
}

/** Removes staged pictures by token: those a refused save named, and those the page discarded. */
async function discardPending(paths: CommentPaths, tokens: string[]): Promise<void> {
  for (const token of tokens) {
    const found = pendingFile(paths, token);
    if (found) await fs.rm(found.file, { force: true });
  }
}

/** Every staged picture but those of a draft still being written or kept (`keep`, their tokens). */
async function discardPendingExcept(paths: CommentPaths, keep: Set<string>): Promise<void> {
  let names: string[];
  try {
    names = readdirSync(pendingDir(paths));
  } catch {
    return;
  }
  for (const name of names) {
    const found = PENDING_FILE.exec(name);
    if (found && !keep.has(found[1])) await fs.rm(path.join(pendingDir(paths), name), { force: true });
  }
}

/** Staged pictures no save named within `PENDING_MS`. */
async function sweepPending(paths: CommentPaths): Promise<void> {
  let names: string[];
  try {
    names = readdirSync(pendingDir(paths));
  } catch {
    return;
  }
  for (const name of names) {
    const file = path.join(pendingDir(paths), name);
    try {
      if (Date.now() - statSync(file).mtimeMs > PENDING_MS) await fs.rm(file, { force: true });
    } catch {
      /* Gone meanwhile. */
    }
  }
}

const tooLargeAttachment = () => Response.json({ error: "the picture is too large (50 MB at most)" }, { status: 413 });
const notAPicture = () =>
  Response.json({ error: "only pictures can be attached: a PNG, JPEG, WebP or GIF, read from the file's own bytes" }, { status: 415 });

/**
 * Stages one picture from the raw bytes of the request. Only `application/octet-stream`, which no cross-site form can send and a
 * cross-site script cannot send without a preflight, and never past `MAX_ATTACHMENT_BYTES`: a declared length over it is refused
 * before anything is read. Its name and type are never read: the bytes say what it is.
 */
async function stagePicture(paths: CommentPaths, request: Request): Promise<Response> {
  if (!/^application\/octet-stream\b/i.test(request.headers.get("content-type") ?? ""))
    return Response.json({ error: "a picture is staged as its own bytes, application/octet-stream" }, { status: 415 });
  if (Number(request.headers.get("content-length") ?? 0) > MAX_ATTACHMENT_BYTES) return tooLargeAttachment();
  const bytes = Buffer.from(await request.arrayBuffer());
  if (bytes.length > MAX_ATTACHMENT_BYTES) return tooLargeAttachment();
  const picture = pictureOf(new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.length));
  if (!picture) return notAPicture();
  await sweepPending(paths);
  await fs.mkdir(pendingDir(paths), { recursive: true });
  const token = randomBytes(16).toString("hex");
  await fs.writeFile(path.join(pendingDir(paths), `${token}.${picture.ext}`), bytes);
  return Response.json({ token, width: picture.width, height: picture.height, bytes: bytes.length, kind: picture.ext });
}

/** The highest picture number a comment has used, in any round, so a new picture never takes an old one's file name. */
const usedNumber = (comment: CanvasComment | undefined) =>
  Math.max(0, ...attachmentFilesOf(comment).map((file) => Number(ATTACHMENT_FILE.exec(path.basename(file))?.[2] ?? 0)));

/**
 * Moves a save's staged pictures beside the comment's own picture and returns the round's list, in the order given. `kept` are the
 * pictures the round already has, which an edit may name to keep. Files moved before a refusal are removed again.
 */
async function placeAttachments(
  paths: CommentPaths,
  id: string,
  list: Incoming[],
  kept: CanvasAttachment[],
  used: number,
): Promise<CanvasAttachment[]> {
  const moved: string[] = [];
  const out: CanvasAttachment[] = [];
  let number = used;
  try {
    for (const one of list) {
      if ("file" in one) {
        const found = kept.find((have) => have.file === one.file);
        if (!found) throw new Refused("a picture to keep is not one this comment has");
        out.push(found);
        continue;
      }
      const staged = pendingFile(paths, one.token);
      if (!staged) throw new Refused("a picture to attach is no longer there: add it again");
      const bytes = await fs.readFile(staged.file);
      const picture = pictureOf(new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.length));
      if (!picture) throw new Refused("only pictures can be attached");
      number += 1;
      const name = `${id}-a${number}.${picture.ext}`;
      const target = path.join(paths.images, name);
      await fs.rename(staged.file, target);
      moved.push(target);
      out.push({ file: `${paths.imagesRel}/${name}`, name: one.name.trim(), width: picture.width, height: picture.height, bytes: bytes.length });
    }
  } catch (error) {
    await Promise.all(moved.map((file) => fs.rm(file, { force: true })));
    throw error;
  }
  return out;
}

/**
 * Why a question's or an answer's pictures cannot be taken, or null. The agent's tool stages them itself, into the same waiting
 * folder (`drain.mjs --ask-picture`, `--option-picture`), and names them here by token: on the words, and one list per option.
 */
function agentPicturesProblem(pictures: unknown, optionPictures: unknown, options: string[] | undefined): string | null {
  if (pictures !== undefined) {
    const problem = attachmentsProblem(pictures, false);
    if (problem) return problem;
  }
  if (optionPictures === undefined) return null;
  if (!options) return "an option's pictures go with its options";
  if (!Array.isArray(optionPictures) || optionPictures.length !== options.length) return "optionPictures holds one list of pictures per option, in their order";
  for (const list of optionPictures) {
    const problem = attachmentsProblem(list, false);
    if (problem) return problem;
  }
  return null;
}

/** Moves a question's or an answer's staged pictures beside the comment, after the numbers it has used; all or none. */
async function placeAgentPictures(paths: CommentPaths, comment: CanvasComment, pictures: unknown, optionPictures: unknown): Promise<AgentPictures> {
  let used = usedNumber(comment);
  const placed: CanvasAttachment[] = [];
  const place = async (list: unknown) => {
    if (!Array.isArray(list) || list.length === 0) return [];
    const out = await placeAttachments(paths, comment.id, list as Incoming[], [], used);
    used += out.length;
    placed.push(...out);
    return out;
  };
  try {
    const words = await place(pictures);
    const each: CanvasAttachment[][] = [];
    for (const list of Array.isArray(optionPictures) ? optionPictures : []) each.push(await place(list));
    return { ...(words.length > 0 ? { pictures: words } : {}), ...(each.some((list) => list.length > 0) ? { optionPictures: each } : {}) };
  } catch (error) {
    await Promise.all(placed.map((one) => fs.rm(path.join(paths.images, path.basename(one.file)), { force: true })));
    throw error;
  }
}

/** An attached picture's file on disk from its record, only inside this canvas's folder and only under its own comment's id. */
function attachedPath(paths: CommentPaths, id: string, file: string): string | null {
  const name = path.basename(file);
  const found = ATTACHMENT_FILE.exec(name);
  if (!found || found[1] !== id || file !== `${paths.imagesRel}/${name}`) return null;
  return path.join(paths.images, name);
}

/** Removes the attached pictures the records named before a write and no longer name after it. */
async function dropUnattached(paths: CommentPaths, before: CanvasComment[], after: CanvasComment[]): Promise<void> {
  const still = new Map(after.map((one) => [one.id, new Set(attachmentFilesOf(one))]));
  for (const one of before) {
    for (const file of attachmentFilesOf(one)) {
      if (still.get(one.id)?.has(file)) continue;
      const found = attachedPath(paths, one.id, file);
      if (found) await fs.rm(found, { force: true });
    }
  }
}

/** Every attached picture of these comments on disk, named or not: a deleted comment leaves none behind. */
async function dropAttachedFiles(paths: CommentPaths, ids: string[]): Promise<void> {
  let names: string[];
  try {
    names = readdirSync(paths.images);
  } catch {
    return;
  }
  const gone = new Set(ids);
  for (const name of names) {
    const found = ATTACHMENT_FILE.exec(name);
    if (found && gone.has(found[1])) await fs.rm(path.join(paths.images, name), { force: true });
  }
}

/** The staged pictures a request carried, so a refused save takes them with it (`refuseChanged`). */
const stagedBy = new WeakMap<Request, { paths: CommentPaths; tokens: string[] }>();

const readJson = <T,>(file: string): T | null => {
  try {
    return JSON.parse(readFileSync(file, "utf8")) as T;
  } catch {
    return null;
  }
};

/**
 * The review answers only this machine, and a write comes only from the canvas page or a tool.
 *
 * Any page visited while the dev server runs can send requests here: a form or a `no-cors` fetch needs no preflight,
 * and a hostile domain that resolves to 127.0.0.1 (DNS rebinding) makes its requests look same-origin, with its own name in both
 * `Host` and `Origin`. So a request is answered only when its `Host` is a loopback name or address (`localhost`, `*.localhost`,
 * `127.x.x.x`, `[::1]`) or the host of the project's `appUrl` (design-canvas/settings.json), and a write also needs its `Origin`,
 * when a browser sends one, to be that same host, and `Sec-Fetch-Site`, when sent, to say same-origin. A tool (the capture, the
 * drain, the round, the oracle) sends neither and talks to the app's own address. Null when the request may go on, else why
 * not. Pure, and exported for the tests: `configured` is the `appUrl` host.
 */
export function refusal(request: Request, { write, configured = null }: { write: boolean; configured?: string | null }): string | null {
  const hostOf = (value: string | null | undefined): string | null => {
    if (!value) return null;
    try {
      return new URL(value.includes("://") ? value : `http://${value}`).host.toLowerCase();
    } catch {
      return null;
    }
  };
  const nameOf = (host: string) => new URL(`http://${host}`).hostname;
  const host = hostOf(request.headers.get("host") ?? new URL(request.url).host);
  const allowed = (one: string) => {
    const name = nameOf(one);
    return name === "localhost" || name.endsWith(".localhost") || /^127(?:\.\d{1,3}){3}$/.test(name) || name === "[::1]" || (configured !== null && name === configured.toLowerCase());
  };
  if (!host || !allowed(host)) return "this canvas answers only on this machine's own address or the project's appUrl";
  if (!write) return null;
  const site = request.headers.get("sec-fetch-site");
  if (site && site !== "same-origin" && site !== "none") return "a write from another site is refused: comments come from the canvas page or a tool";
  const origin = request.headers.get("origin");
  if (origin !== null && hostOf(origin) !== host) return "a write from another site is refused: comments come from the canvas page or a tool";
  return null;
}

/** The project's `appUrl` host, read per request so a changed setting needs no restart. */
function configuredHost(canvasDir: string): string | null {
  const settings = readJson<{ appUrl?: unknown }>(path.join(canvasDir, "settings.json"));
  if (typeof settings?.appUrl !== "string") return null;
  try {
    return new URL(settings.appUrl).hostname;
  } catch {
    return null;
  }
}

/**
 * The 403 for a request `refusal` turns away, or null. `canvasDir` defaults to `<cwd>/design-canvas`.
 */
export function guard(
  request: Request,
  write: boolean,
  { canvasDir = inCwd() }: { canvasDir?: string } = {},
): Response | null {
  const why = refusal(request, { write, configured: configuredHost(canvasDir) });
  return why ? Response.json({ error: why }, { status: 403 }) : null;
}

/** A comment's picture travels in the body; nothing a reviewer draws comes near this. */
const MAX_BODY = 25 * 1024 * 1024;
const MAX_NOTE = 10_000;

/**
 * The JSON body of a write, or the response refusing it: JSON only (a cross-site form or `text/plain` post is not), and bounded.
 */
async function jsonBody<T>(request: Request): Promise<T | Response> {
  if (!/^application\/json\b/i.test(request.headers.get("content-type") ?? ""))
    return Response.json({ error: "the body must be application/json" }, { status: 415 });
  const length = Number(request.headers.get("content-length") ?? 0);
  if (length > MAX_BODY) return Response.json({ error: "the body is too large" }, { status: 413 });
  const text = await request.text();
  if (text.length > MAX_BODY) return Response.json({ error: "the body is too large" }, { status: 413 });
  try {
    return JSON.parse(text) as T;
  } catch {
    return Response.json({ error: "the body is not JSON" }, { status: 400 });
  }
}

/** A region is four finite percentages. */
const isRegion = (region: unknown): boolean =>
  Boolean(region) &&
  typeof region === "object" &&
  ["xPct", "yPct", "wPct", "hPct"].every((key) => Number.isFinite((region as Record<string, unknown>)[key]));

/** Whether the design system's pictures hold this set (`shots/_system/manifest.json`, written by `system-capture.mjs`). */
function capturedSet(canvasDir: string, set: string): boolean {
  const manifest = readJson<{ sets?: Array<{ id?: unknown }> }>(path.join(canvasDir, "shots", "_system", "manifest.json"));
  return Array.isArray(manifest?.sets) && manifest.sets.some((one) => one?.id === set);
}

/** Whether the setup cleanup (`generated/cleanup.json`, written by `components.mjs audit`) holds this item. */
function cleanupItem(canvasDir: string, id: string): boolean {
  const file = readJson<{ items?: Array<{ id?: unknown }> }>(path.join(canvasDir, "generated", "cleanup.json"));
  return Array.isArray(file?.items) && file.items.some((one) => one?.id === id);
}

/** The frames a canvas has pictures of, or null when it has no manifest to tell. */
function capturedFrames(canvasDir: string, slug: string): Set<string> | null {
  const manifest = readJson<{ shots?: Array<{ screenId?: unknown }> }>(path.join(canvasDir, "shots", slug, "manifest.json"));
  if (!manifest || !Array.isArray(manifest.shots)) return null;
  return new Set(manifest.shots.map((shot) => shot?.screenId).filter((id): id is string => typeof id === "string"));
}

/**
 * Whether a canvas has pictures to hand off: its manifest, or for the Design System canvas, the parts' pictures
 * (`shots/_system/manifest.json`), which is what makes the canvas server add that canvas at all.
 */
function canHandOff(canvasDir: string, slug: string): boolean {
  if (capturedFrames(canvasDir, slug) !== null) return true;
  return slug === DESIGN_SYSTEM_SLUG && Array.isArray(readJson<{ sets?: unknown }>(path.join(canvasDir, "shots", "_system", "manifest.json"))?.sets);
}

/**
 * Records that a Hand Off carried every open record not carried before (`handedOffAt`), as one write. Returns the time.
 */
async function stampHandedOff(paths: CommentPaths): Promise<string> {
  const at = new Date().toISOString();
  let carried: string[] = [];
  await mutate(
    paths,
    (file) => {
      carried = file.comments.filter((one) => !one.consumedAt && !handedOff(one)).map((one) => one.id);
      return carried.length === 0
        ? file
        : { ...file, comments: file.comments.map((one) => (carried.includes(one.id) ? { ...one, handedOffAt: at } : one)) };
    },
    "handed off",
  );
  return at;
}

/** A hand-off marker names its canvas in a path and a command line, so its slug is kept short. */
const MAX_HANDOFF_SLUG = 64;

/**
 * The hand-off marker, written where the waiting agent looks: `rounds/<slug>/handoff.json`, `{ at }`. A page cannot type into a
 * terminal, so the agent waits on this file (`tool/wait-handoff.mjs`), which exits and wakes its session when one lands. The
 * marker carries no text: the waiter builds the prompt itself from the signed review file and the declaration, so nothing a
 * request carries reaches an agent. Written to a temporary name and renamed, so the waiter never reads half a file, and through
 * the route's one queue, so two presses never interleave.
 */
function writeHandoff(canvasDir: string, slug: string): Promise<string> {
  return serialized(async () => {
    const dir = path.join(canvasDir, "rounds", slug);
    await fs.mkdir(dir, { recursive: true });
    const at = new Date().toISOString();
    const file = path.join(dir, "handoff.json");
    const temporary = `${file}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`;
    await fs.writeFile(temporary, `${JSON.stringify({ at }, null, 2)}\n`);
    await fs.rename(temporary, file);
    return at;
  });
}

/** A wait's listening record, as `tool/wait-handoff.mjs` names it while it waits on a canvas. */
const LISTENING = /^listening-(\d+)\.json$/;
/** A wait refreshes its record every second; one older than this belongs to a wait that no longer runs. */
const LISTENING_FRESH_MS = 5000;
/**
 * How long an old record of a live process is given to be refreshed before it is judged dead. After the machine wakes from
 * sleep every record is old, and a running wait refreshes its own within a second.
 */
const REFRESH_GRACE_MS = 1500;
/**
 * A Send being worked: the wait that took the last Send wrote the pid of the session it wakes into `handoff-taken.json`
 * (`session`, written by `tool/wait-handoff.mjs`), so while that session runs a second press is kept for the agent's next wait,
 * which it starts once the round is done; once the session ends it counts no more. A take by `--now`, or one whose prompt could
 * not be built, names no session. A process this user may not signal (EPERM) is not that session.
 *
 * A pid is reused: once the session ends, a later process may be given its number. So the wait also writes the session's start
 * time (`sessionStart`, as `ps -o lstart=` prints it, the same call as `startOf` in the wait), and only a live process that
 * started then is that session. A record with no start time, or a machine where `ps` cannot say, never counts.
 */
function beingWorked(dir: string): boolean {
  return sessionRuns(readJson(path.join(dir, "handoff-taken.json"))) || takenRequests(dir).some((one) => one.runs) || takenReplies(dir).some((one) => one.runs);
}

/**
 * The reviewer's answer in a note's box travels like a request: `reply-<id>.json` (`{ at, id }`, nothing typed), which a wait
 * renames to a claim and records as `taken-reply-<id>.json` naming the session it wakes. The words stay in the signed record.
 */
const REPLY_MARKER = /^reply-(c\d+)\.json(\.\d+\.[0-9a-f]+\.claim)?$/;
const TAKEN_REPLY = /^taken-reply-(c\d+)\.json$/;

/** The answers a wait took in this folder, with the time of the answer each carried and whether its session still runs. */
function takenReplies(dir: string): Array<{ id: string; at: string | null; runs: boolean }> {
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return [];
  }
  return names.flatMap((name) => {
    const found = TAKEN_REPLY.exec(name);
    if (!found) return [];
    const record = readJson<Record<string, unknown>>(path.join(dir, name));
    return [{ id: found[1], at: typeof record?.at === "string" ? record.at : null, runs: sessionRuns(record) }];
  });
}

/** The answers waiting in this folder: markers no wait has taken, and markers a wait is taking now (`claim`). */
function waitingReplies(dir: string): Array<{ id: string; claimed: boolean }> {
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return [];
  }
  return names.flatMap((name) => {
    const found = REPLY_MARKER.exec(name);
    return found ? [{ id: found[1], claimed: Boolean(found[2]) }] : [];
  });
}

/** Writes `rounds/<slug>/reply-<id>.json` as `{ at, id }`, through the route's queue and a temporary name. A new answer replaces it. */
function writeReplyMarker(canvasDir: string, slug: string, id: string, at: string): Promise<void> {
  return serialized(async () => {
    const dir = path.join(canvasDir, "rounds", slug);
    await fs.mkdir(dir, { recursive: true });
    const file = path.join(dir, `reply-${id}.json`);
    const temporary = `${file}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`;
    await fs.writeFile(temporary, `${JSON.stringify({ at, id }, null, 2)}\n`);
    await fs.rename(temporary, file);
  });
}

/** Whether a taken record names a session that still runs: a live pid that started when the record says (see `beingWorked`). */
function sessionRuns(record: { session?: unknown; sessionStart?: unknown } | null): boolean {
  const session = record?.session;
  if (typeof session !== "number" || !Number.isSafeInteger(session) || session <= 1) return false;
  if (typeof record?.sessionStart !== "string" || !record.sessionStart) return false;
  try {
    process.kill(session, 0);
  } catch {
    return false;
  }
  return startOf(session) === record.sessionStart;
}

/**
 * A request's marker, `request-<key>.json`, and the record a wait leaves once it took one to print, `taken-<key>.json`. The key
 * is the request's id and device, and for an original a short hash of its frame, so pressing the same thing again replaces its
 * marker rather than queueing it twice. A wait takes a marker by renaming it to `<marker>.<pid>.<random>.claim` first.
 */
const REQUEST_MARKER = /^request-([a-z-]+\.(?:desktop|tablet|phone)(?:\.[0-9a-f]{12})?)\.json(\.\d+\.[0-9a-f]+\.claim)?$/;
const TAKEN_REQUEST = /^taken-([a-z-]+\.(?:desktop|tablet|phone)(?:\.[0-9a-f]{12})?)\.json$/;
const requestKey = (request: CanvasRequest) =>
  `${request.id}.${request.device}${request.frame ? `.${createHash("sha1").update(request.frame).digest("hex").slice(0, 12)}` : ""}`;

/** A request as a marker or a taken record holds it, or null when the record is not one. */
function requestIn(record: unknown): CanvasRequest | null {
  if (!record || typeof record !== "object") return null;
  const { id, device, frame } = record as Record<string, unknown>;
  if (typeof id !== "string" || typeof device !== "string" || (frame !== undefined && typeof frame !== "string")) return null;
  return { id, device, ...(frame === undefined ? {} : { frame }) } as CanvasRequest;
}

/** The requests a wait took in this folder (`taken-<key>.json`), and whether the session each woke still runs. */
function takenRequests(dir: string): Array<{ request: CanvasRequest; runs: boolean }> {
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return [];
  }
  return names.flatMap((name) => {
    if (!TAKEN_REQUEST.test(name)) return [];
    const record = readJson<Record<string, unknown>>(path.join(dir, name));
    const request = requestIn(record);
    return request ? [{ request, runs: sessionRuns(record) }] : [];
  });
}

/** The requests waiting in this folder: markers no wait has taken, and markers a wait is taking now (`claim`). */
function waitingRequests(dir: string): Array<{ request: CanvasRequest; claimed: boolean }> {
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return [];
  }
  return names.flatMap((name) => {
    const found = REQUEST_MARKER.exec(name);
    if (!found) return [];
    const request = requestIn(readJson(path.join(dir, name)));
    return request ? [{ request, claimed: Boolean(found[2]) }] : [];
  });
}

/**
 * The request marker, written where the waiting agent looks: `rounds/<slug>/request-<key>.json`, `{ at, id, device, frame? }`,
 * through the route's one queue and a temporary name, as the hand-off marker is. It carries only the checked request, never text.
 */
function writeRequest(canvasDir: string, slug: string, request: CanvasRequest): Promise<string> {
  return serialized(async () => {
    const dir = path.join(canvasDir, "rounds", slug);
    await fs.mkdir(dir, { recursive: true });
    const at = new Date().toISOString();
    const file = path.join(dir, `request-${requestKey(request)}.json`);
    const temporary = `${file}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`;
    await fs.writeFile(temporary, `${JSON.stringify({ at, ...request }, null, 2)}\n`);
    await fs.rename(temporary, file);
    return at;
  });
}

/**
 * Whether a request pressed on this canvas will be picked up: as for a Send (`listening`). The Design System's requests are the
 * project's, and any wait of the project takes them, so for those a wait on any canvas counts.
 */
async function requestHeard(canvasDir: string, slug: string, request: CanvasRequest): Promise<boolean> {
  if (!SYSTEM_REQUESTS.includes(request.id)) return listening(canvasDir, slug);
  let slugs: string[];
  try {
    slugs = readdirSync(path.join(canvasDir, "rounds")).filter((one) => CANVAS_SLUG.test(one));
  } catch {
    return false;
  }
  for (const one of slugs) if (await listening(canvasDir, one)) return true;
  return false;
}

/**
 * When a process started, as `ps -o lstart=` prints it, or null when it is gone or `ps` cannot say. Read in one language and one
 * time zone (`LC_ALL=C`, `TZ=UTC`), as the wait reads it, so a server and a wait started with different settings still match.
 */
function startOf(pid: number): string | null {
  try {
    const started = execFileSync("ps", ["-o", "lstart=", "-p", String(pid)], {
      encoding: "utf8",
      timeout: 3000,
      stdio: ["ignore", "pipe", "ignore"],
      env: { ...process.env, LC_ALL: "C", TZ: "UTC" },
    }).trim();
    return started || null;
  } catch {
    return null;
  }
}

const freshWithin = (file: string, ms: number) => {
  try {
    return Date.now() - statSync(file).mtimeMs < ms;
  } catch {
    return false;
  }
};

/**
 * Whether a Send now will be picked up on this canvas: a wait is listening (a record refreshed within `LISTENING_FRESH_MS`
 * whose pid is a live process of this user), or the session the last Send woke still runs (`beingWorked`). A wait killed
 * outright stops refreshing its record, so a pid reused by another process never counts once its grace is over, and a process
 * this user may not signal (EPERM) is not a wait. Records of waits that no longer run are removed here.
 */
async function listening(canvasDir: string, slug: string): Promise<boolean> {
  const dir = path.join(canvasDir, "rounds", slug);
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return false;
  }
  let heard = false;
  const unrefreshed: string[] = [];
  for (const name of names) {
    const named = LISTENING.exec(name);
    if (!named) continue;
    const file = path.join(dir, name);
    const pid = Number(named[1]);
    let fresh: boolean;
    try {
      fresh = Date.now() - statSync(file).mtimeMs < LISTENING_FRESH_MS;
    } catch {
      continue;
    }
    let gone = false;
    let alive = false;
    if (Number.isSafeInteger(pid) && pid > 0) {
      try {
        process.kill(pid, 0);
        alive = true;
      } catch (error) {
        gone = (error as NodeJS.ErrnoException).code === "ESRCH";
      }
    }
    const owned = alive && readJson<{ pid?: unknown }>(file)?.pid === pid;
    if (owned && fresh) heard = true;
    else if (owned) unrefreshed.push(file);
    else if (!fresh || gone) rmSync(file, { force: true });
  }
  /* Read after the records: a wait names its session there before it removes its record, so a Send between the two counts. */
  if (heard || beingWorked(dir)) return true;
  for (let waited = 0; unrefreshed.length > 0 && waited < REFRESH_GRACE_MS; waited += 100) {
    await new Promise((resolve) => setTimeout(resolve, 100));
    if (unrefreshed.some((file) => freshWithin(file, LISTENING_FRESH_MS))) return true;
  }
  for (const file of unrefreshed) rmSync(file, { force: true });
  return false;
}

/** A function, not a shared constant: a response body can only be read once. */
const badSlug = () =>
  Response.json(
    { error: "canvas must be lowercase letters, digits and dashes" },
    { status: 400 },
  );

/**
 * The four handlers, reading and writing the folder `options` names (`CommentsRouteOptions`). Every guard is the same in both
 * places this runs: the loopback Host, same-origin writes, and the slug and id whitelists.
 */
export function commentsRoute(options: CommentsRouteOptions = {}) {
  const context = contextOf(options);

  async function GET(request: Request) {
    if (context.hidden()) return new Response("Not found", { status: 404 });
    const refused = guard(request, false, { canvasDir: context.canvasDir() });
    if (refused) return refused;
    const slug = slugOf(request);
    if (!slug) return badSlug();
    const params = new URL(request.url).searchParams;
    if (params.get("requests") === "1") return Response.json({ requests: await requestStates(slug) });
    if (params.get("replies") === "1") return Response.json({ replies: await replyStates(slug) });
    const attachment = params.get("attachment");
    if (attachment !== null) return attachedPicture(pathsFor(context, slug), attachment);
    return Response.json(await readCommentFile(pathsFor(context, slug)));
  }

  /**
   * An attached picture, for the comment box: served only when a record of this canvas names it, by its plain file name, so no path
   * is built from the query.
   */
  async function attachedPicture(paths: CommentPaths, name: string): Promise<Response> {
    const found = ATTACHMENT_FILE.exec(name);
    if (!found) return new Response("Not found", { status: 404 });
    const file = await readCommentFile(paths);
    const owner = file.comments.find((one) => one.id === found[1]);
    if (!owner || !attachmentFilesOf(owner).includes(`${paths.imagesRel}/${name}`)) return new Response("Not found", { status: 404 });
    try {
      const bytes = await fs.readFile(path.join(paths.images, name));
      return new Response(new Uint8Array(bytes), {
        headers: { "content-type": ATTACHMENT_TYPES[found[3] as keyof typeof ATTACHMENT_TYPES], "cache-control": "no-cache", "x-content-type-options": "nosniff" },
      });
    } catch {
      return new Response("Not found", { status: 404 });
    }
  }

  /**
   * What became of the answers the reviewer sent in notes' boxes, for those boxes: `taken` once a wait took the answer as it is
   * now (it can no longer be changed), `sent` while a wait is taking it or will pick it up, `kept` while none will.
   */
  async function replyStates(slug: string): Promise<Array<{ id: string; state: "taken" | "sent" | "kept" }>> {
    const file = await readCommentFile(pathsFor(context, slug));
    const dir = path.join(context.canvasDir(), "rounds", slug);
    const taken = new Map(takenReplies(dir).map((one) => [one.id, one.at]));
    const waiting = new Map(waitingReplies(dir).map((one) => [one.id, one.claimed]));
    let heard: boolean | null = null;
    const out: Array<{ id: string; state: "taken" | "sent" | "kept" }> = [];
    for (const one of file.comments) {
      const reply = replyOf(one);
      if (!reply || one.consumedAt || !isNote(one)) continue;
      if (taken.get(one.id) === reply.at) out.push({ id: one.id, state: "taken" });
      else if (waiting.get(one.id) === true) out.push({ id: one.id, state: "sent" });
      else if (waiting.has(one.id)) {
        heard ??= await listening(context.canvasDir(), slug);
        out.push({ id: one.id, state: heard ? "sent" : "kept" });
      } else out.push({ id: one.id, state: "taken" });
    }
    return out;
  }

  /**
   * What became of the requests pressed on this canvas, for the cards that sent them: `sent` while a wait is taking one, while
   * one waits and an agent will pick it up, or while the session a wait woke with it still runs; `kept` while one waits and no
   * agent will. A request whose session ended is not listed, so its card offers its button again.
   */
  async function requestStates(slug: string): Promise<Array<CanvasRequest & { state: "sent" | "kept" }>> {
    const dir = path.join(context.canvasDir(), "rounds", slug);
    const states = new Map<string, CanvasRequest & { state: "sent" | "kept" }>();
    const put = (request: CanvasRequest, state: "sent" | "kept") => {
      const key = requestKey(request);
      if (states.get(key)?.state !== "sent") states.set(key, { ...request, state });
    };
    for (const one of takenRequests(dir)) if (one.runs) put(one.request, "sent");
    const waiting = waitingRequests(dir);
    const heard = new Map<string, boolean>();
    for (const one of waiting) {
      if (one.claimed) {
        put(one.request, "sent");
        continue;
      }
      const system = SYSTEM_REQUESTS.includes(one.request.id) ? "system" : "canvas";
      if (!heard.has(system)) heard.set(system, await requestHeard(context.canvasDir(), slug, one.request));
      put(one.request, heard.get(system) ? "sent" : "kept");
    }
    return [...states.values()];
  }

  /** Where a new comment was written, when the page says so in the expected shape: two short names, nothing else kept. */
  function writtenOnOf(value: unknown): CanvasComment["writtenOn"] | undefined {
    if (!value || typeof value !== "object") return undefined;
    const { view, group } = value as { view?: unknown; group?: unknown };
    const name = (one: unknown) => typeof one === "string" && one.length > 0 && one.length <= 200;
    return name(view) && name(group) ? { view: view as string, group: group as string } : undefined;
  }

  async function POST(request: Request) {
    if (context.hidden()) return new Response("Not found", { status: 404 });
    const refused = guard(request, true, { canvasDir: context.canvasDir() });
    if (refused) return refused;
    const slug = slugOf(request);
    if (!slug) return badSlug();
    const paths = pathsFor(context, slug);
    if (!fromCanvasPage(request)) return pageOnly();
    /* One picture for a comment box, staged until the save that names it. */
    if (new URL(request.url).searchParams.get("attachment") === "1") return stagePicture(paths, request);
    const parsed = await jsonBody<Omit<Partial<CanvasComment>, "attachments"> & { image?: string; handoff?: unknown; request?: unknown; attachments?: unknown }>(request);
    if (parsed instanceof Response) return parsed;
    const body = parsed;
    stagedBy.set(request, { paths, tokens: stagedTokens(body.attachments) });
    /* A request from an empty view or a frame with no original: one id from the fixed list (`CANVAS_REQUESTS`), checked against
       the declaration, and nothing else in the body. Like a hand-off it is only a mark: the waiting tool writes the prompt. */
    if (body.request !== undefined) {
      if (Object.keys(body).some((key) => key !== "request"))
        return Response.json({ error: "a request is `{ request: { id, device, frame? } }`, with nothing beside it" }, { status: 400 });
      if (slug.length > MAX_HANDOFF_SLUG)
        return Response.json({ error: `a canvas name is at most ${MAX_HANDOFF_SLUG} characters` }, { status: 400 });
      const declaration = context.canvases?.()?.[slug];
      const problem = requestProblem(body.request, declaration);
      if (problem) return Response.json({ error: problem }, { status: 400 });
      const asked = body.request as CanvasRequest;
      const checked: CanvasRequest = { id: asked.id, device: asked.device, ...(asked.frame === undefined ? {} : { frame: asked.frame }) };
      /* Asked before the marker lands, since a wait takes it at once; written either way, so one nobody waits for is kept. */
      const heard = await requestHeard(context.canvasDir(), slug, checked);
      return Response.json({ at: await writeRequest(context.canvasDir(), slug, checked), listening: heard });
    }
    /* A hand-off is the reviewer's press too, so it passes the same page-only check as a comment. It is only a mark that Send
       was pressed: any other value, a prompt's text included, is refused, and nothing else in the body is read. */
    if (body.handoff !== undefined) {
      if (body.handoff !== true && body.handoff !== "copy")
        return Response.json({ error: "a hand-off is `{ handoff: true }`, or `{ handoff: \"copy\" }` for Copy, with no text" }, { status: 400 });
      if (slug.length > MAX_HANDOFF_SLUG)
        return Response.json({ error: `a canvas name is at most ${MAX_HANDOFF_SLUG} characters` }, { status: 400 });
      /* Only for a canvas that exists: one with pictures, as every comment's frame needs, the Design System's parts included. */
      if (!canHandOff(context.canvasDir(), slug))
        return Response.json({ error: `there is no canvas "${slug}" with pictures to hand off` }, { status: 404 });
      /* What this Hand Off carries is recorded on the records first (`handedOffAt`), so the waiter, which builds its prompt from
         the file, and every tool see the same set. Copy hands the same records over through the chat, so it records them too,
         and writes no marker. */
      const stamped = await stampHandedOff(paths);
      if (body.handoff === "copy") return Response.json({ at: stamped, listening: false });
      /* Asked before the marker lands, since a wait takes it at once and its record goes with it. The marker is written
         either way: one nobody is waiting for is kept for the next wait. */
      const heard = await listening(context.canvasDir(), slug);
      return Response.json({ at: await writeHandoff(context.canvasDir(), slug), listening: heard });
    }
    /* Held in constants so the check below still narrows them inside the queued callback. */
    const { note, screenId, region } = body;
    if (typeof note !== "string" || !note.trim() || typeof screenId !== "string" || !screenId || !region) {
      return Response.json(
        { error: "note, screenId and region are required" },
        { status: 400 },
      );
    }
    if (note.length > MAX_NOTE || screenId.length > 200 || !isRegion(region))
      return Response.json({ error: "a note is text, a screenId a frame id, and a region four percentages" }, { status: 400 });
    const attaching = body.attachments === undefined ? null : attachmentsProblem(body.attachments, false);
    if (attaching) return Response.json({ error: attaching }, { status: 400 });
    if (tooLarge(body.image)) return imageTooLarge();
    /* A comment is drawn on a picture, so its frame is one the canvas has a picture of. */
    const set = systemSetOf(screenId);
    const item = cleanupItemOf(screenId);
    if (set !== null) {
      if (!capturedSet(context.canvasDir(), set))
        return Response.json({ error: `the design system has no picture of "${set}"` }, { status: 400 });
    } else if (item !== null) {
      if (!cleanupItem(context.canvasDir(), item))
        return Response.json({ error: `the cleanup has no item "${item}"` }, { status: 400 });
    } else {
      const frames = capturedFrames(context.canvasDir(), slug);
      if (frames && !frames.has(screenId) && !context.shown?.(slug)?.has(screenId))
        return Response.json({ error: `canvas "${slug}" has no picture of "${screenId}"` }, { status: 400 });
    }
    /* Minted inside the queue, so two saves landing together cannot take the same number. */
    let failure: string | null = null;
    /* A save that fails after its pictures were moved takes them, and its own picture, with it. */
    let minted: string | null = null;
    let placed: CanvasAttachment[] = [];
    let written: CanvasCommentFile;
    try {
      written = await mutate(paths, async (file) => {
        const id = nextCommentId(file.comments, file.maxId);
        minted = id;
        const image = body.image ? await writeImage(paths, id, body.image) : null;
        if (!image) {
          /* A comment with no picture of its own region would be a comment the agent cannot see. */
          failure = "a PNG data URL is required";
          return file;
        }
        const attachments = body.attachments === undefined ? [] : await placeAttachments(paths, id, body.attachments as Incoming[], [], 0);
        placed = attachments;
        const comment: CanvasComment = {
          id,
          flowId: body.flowId ?? "",
          ...(writtenOnOf(body.writtenOn) ? { writtenOn: writtenOnOf(body.writtenOn) } : {}),
          screenId,
          label: body.label ?? screenId,
          route: body.route ?? "",
          state: body.state ?? null,
          region,
          image,
          note,
          ...(attachments.length > 0 ? { attachments } : {}),
          createdAt: new Date().toISOString(),
          consumedAt: null,
          shotHash: body.shotHash,
          stale: false,
          /* The reviewer's until a Hand Off carries it. */
          handedOffAt: null,
        };
        return { ...file, comments: [...file.comments, comment] };
      }, "comment left");
    } catch (error) {
      const id = minted as string | null;
      if (id) {
        await Promise.all(placed.map((one) => attachedPath(paths, id, one.file)).filter((file): file is string => Boolean(file)).map((file) => fs.rm(file, { force: true })));
        const own = imagePath(paths, id);
        if (own && !(await readCommentFile(paths)).comments.some((one) => one.id === id)) await fs.rm(own, { force: true });
      }
      if (error instanceof Refused) return Response.json({ error: error.message }, { status: 400 });
      throw error;
    }
    if (failure) return Response.json({ error: failure }, { status: 400 });
    return Response.json(written);
  }

  /**
   * The agent marks comments consumed or answers one; the reviewer edits words, reopens a worked note, sets a verdict or
   * approves screens. An edit touches only the words: the region, the picture and `shotHash` stay, and `consumedAt` is not
   * cleared (the reviewer's move for a worked note is a reopen).
   */
  async function PATCH(request: Request) {
    if (context.hidden()) return new Response("Not found", { status: 404 });
    const refused = guard(request, true, { canvasDir: context.canvasDir() });
    if (refused) return refused;
    const slug = slugOf(request);
    if (!slug) return badSlug();
    const paths = pathsFor(context, slug);
    const parsed = await jsonBody<{
      id?: string;
      ids?: string[];
      consumed?: boolean;
      /** Frame ids the reviewer approved: they leave the waiting queue. */
      reviewed?: string[];
      /** Marked seen by mistake: each frame id back in the waiting queue with the mark it had (Undo Mark Seen). */
      unreviewed?: Record<string, unknown>;
      /** The canvas was opened: the first time, `viewedAt` is set and the waiting queue empties (`firstVisit`). */
      viewed?: boolean;
      note?: string;
      /** Another round on a comment already answered. */
      reopen?: boolean;
      /** The agent's answer to a comment that asked something. One id at a time; it marks the comment consumed. */
      answer?: string;
      /** With `answer`: the earlier round whose words asked the question (1 is the oldest), so the answer is written under it. */
      round?: number;
      /** With `consumed`: per id, the frames whose pictures show the fix (`drain.mjs --shown-on`). */
      shownOn?: Record<string, string[]>;
      /** With `consumed`: worked by removing the note's own frame (`drain.mjs --removed`): closed with its frame (`removedNote`). */
      removed?: boolean;
      /** With `answer` or `ask`: up to five options the reviewer chooses from in the note's box. */
      options?: string[];
      /** With `answer` or `ask`: the pictures shown with its words, and with each option (`agentPicturesProblem`). */
      pictures?: unknown;
      optionPictures?: unknown;
      /** The agent's question in one note's box, before it fixes anything (`drain.mjs --ask-file`). */
      ask?: string;
      /** With `ask`: whether the round waits for it (`waits`, with the one line `blocks`) or it goes out with the result. */
      kind?: unknown;
      blocks?: unknown;
      /** The reviewer's answer in a note's box: `{ option?, text? }`, checked against the signed record (`replyProblem`). */
      reply?: unknown;
      /** The reviewer approved a worked note (true) or took the approval back (false); it leaves when the review ends. */
      approved?: unknown;
      /** With `ids`, `false`: the review of the comments ended, so the notes sent back during it leave the review row's walk. */
      walk?: unknown;
      /** A fresh annotated PNG, cut from the screenshot the new words are about. */
      image?: string;
      /** On a reopen, the hash of that screenshot: the next capture compares against it, not the first drawing's. */
      shotHash?: string;
      /**
       * With `note`: the pictures of the words, in order. An edit names the pictures it keeps (`{ file }`) and the new ones
       * (`{ token, name }`); another round names only new ones, since the earlier round's stay with it.
       */
      attachments?: unknown;
      /** Notes a rule or a stray write took out, put back from the history as they were (`drain.mjs --restore`). */
      restore?: unknown;
      /** An exploration verdict on `screenId` (a screen, not a comment id). `value: null` clears it. */
      verdict?: {
        screenId?: string;
        value?: "like" | "dislike" | null;
        flowId?: string;
        label?: string;
        route?: string;
        state?: string | null;
        image?: string;
      };
    }>(request);
    if (parsed instanceof Response) return parsed;
    const body = parsed;
    stagedBy.set(request, {
      paths,
      tokens: [
        ...stagedTokens(body.attachments),
        ...stagedTokens((body.reply as { attachments?: unknown } | null | undefined)?.attachments),
        ...stagedTokens(body.pictures),
        ...(Array.isArray(body.optionPictures) ? body.optionPictures.flatMap((list) => stagedTokens(list)) : []),
      ],
    });
    /* A tool's write is marking comments done, answering one or recording an answer given in the chat; anything else is a press. */
    const keys = Object.keys(body).filter((key) => (body as Record<string, unknown>)[key] !== undefined);
    const toolWork =
      (keys.length > 0 && keys.every((key) => ["ids", "id", "consumed", "shownOn", "removed"].includes(key)) && body.consumed === true) ||
      (keys.length > 0 && keys.every((key) => ["id", "consumed", "answer", "round", "options", "pictures", "optionPictures"].includes(key)) && typeof body.answer === "string" && (body.consumed === undefined || body.consumed === true)) ||
      (keys.length > 0 && keys.every((key) => ["id", "ask", "kind", "blocks", "options", "pictures", "optionPictures"].includes(key)) && typeof body.ask === "string") ||
      (keys.length === 1 && keys[0] === "restore") ||
      /* An answer the reviewer gave in the chat, recorded by the agent (`drain.mjs --from-chat`), marked as such. */
      (keys.length > 0 && keys.every((key) => ["id", "reply"].includes(key)) && (body.reply as { fromChat?: unknown } | null | undefined)?.fromChat === true);
    if (!toolWork && !fromCanvasPage(request)) return pageOnly();

    /*
     * Put back notes the history holds and the file does not, as they were, with their kept pictures. Only records the history
     * holds under the canvas's signature come back, so a request names ids, never records. A note the reviewer approved or
     * deleted on the canvas is refused.
     */
    if (body.restore !== undefined) {
      const ids = Array.isArray(body.restore) ? [...new Set(body.restore)] : null;
      if (!ids || ids.length === 0 || ids.length > 1000 || ids.some((one) => typeof one !== "string" || !ID.test(one)))
        return Response.json({ error: 'restore names comment ids: { "restore": ["c1"] }' }, { status: 400 });
      try {
        return Response.json(
          await mutate(
            paths,
            async (file) => {
              const lost = new Map((await lostComments(paths, file.comments)).map((one) => [one.id, one]));
              const problems = ids.flatMap((id) => {
                if (file.comments.some((one) => one.id === id)) return [`${id} is in the file already`];
                const one = lost.get(id);
                if (!one) return [`${id} is not in this canvas's comments history`];
                if (one.cause.kind === "reviewer") return [`${id} was approved or deleted by the reviewer on the canvas, so it is not put back`];
                return [];
              });
              if (problems.length > 0) throw new Refused(problems.join("; "));
              await putPicturesBack(paths, ids);
              return { ...file, comments: insertById(file.comments, ids.map((id) => lost.get(id)!.record as CanvasComment)) };
            },
            `restored ${ids.join(", ")} from the history`,
          ),
        );
      } catch (error) {
        if (error instanceof Refused) return Response.json({ error: error.message }, { status: 409 });
        throw error;
      }
    }
    if (body.note !== undefined && (typeof body.note !== "string" || body.note.length > MAX_NOTE))
      return Response.json({ error: "a note is text" }, { status: 400 });
    if (body.answer !== undefined && (typeof body.answer !== "string" || body.answer.length > MAX_NOTE))
      return Response.json({ error: "an answer is text" }, { status: 400 });
    if (body.attachments !== undefined) {
      if (body.note === undefined) return Response.json({ error: "pictures go with the words of an edit or another round" }, { status: 400 });
      const problem = attachmentsProblem(body.attachments, body.reopen !== true);
      if (problem) return Response.json({ error: problem }, { status: 400 });
    }
    if (body.round !== undefined && (body.answer === undefined || !Number.isInteger(body.round) || body.round < 1))
      return Response.json({ error: "round names an earlier round of the comment (1 is the oldest) and goes with an answer" }, { status: 400 });
    if (
      body.shownOn !== undefined &&
      (!body.shownOn || typeof body.shownOn !== "object" ||
        Object.values(body.shownOn).some((frames) => !Array.isArray(frames) || frames.some((one) => typeof one !== "string")))
    )
      return Response.json({ error: "shownOn maps a comment id to frame ids" }, { status: 400 });
    if (tooLarge(body.image) || tooLarge(body.verdict?.image)) return imageTooLarge();
    if (body.removed !== undefined && (body.removed !== true || body.consumed !== true))
      return Response.json({ error: "removed goes with consumed: true" }, { status: 400 });
    const options = body.options === undefined ? undefined : optionsOf(body.options);
    if (options === null || (options !== undefined && body.round !== undefined))
      return Response.json({ error: "options are one or more lines of text, for an answer to the current words or a question" }, { status: 400 });
    if (body.pictures !== undefined || body.optionPictures !== undefined) {
      const problem =
        body.ask === undefined && (body.answer === undefined || body.round !== undefined)
          ? "pictures go with a question or an answer to the current words"
          : agentPicturesProblem(body.pictures, body.optionPictures, options);
      if (problem) return Response.json({ error: problem }, { status: 400 });
    }

    /* The agent's question in one note's box: asked before anything is fixed, once per Hand Off of a note, on a note a Hand Off carried. */
    if (body.ask !== undefined) {
      if (typeof body.ask !== "string" || !body.ask.trim() || body.ask.length > MAX_NOTE || typeof body.id !== "string" || !ID.test(body.id))
        return Response.json({ error: "a question is { id, ask, options? }: one note, the question as text" }, { status: 400 });
      const kindProblem = questionKindProblem(body.kind, body.blocks);
      if (kindProblem) return Response.json({ error: kindProblem }, { status: 400 });
      const kindFields = body.kind === undefined ? {} : body.kind === "waits" ? { kind: "waits" as const, blocks: String(body.blocks).trim() } : { kind: "with-result" as const };
      const id = body.id;
      const question = body.ask.trim();
      try {
        return Response.json(
          await mutate(
            paths,
            async (file) => {
              const comment = file.comments.find((one) => one.id === id);
              if (!comment) throw new UnknownIds([id]);
              if (!isNote(comment)) throw new Refused(`${id} is a like or a dislike, not a note`);
              if (!handedOff(comment)) throw new Refused(`${id} is still the reviewer's: no Hand Off carried it`);
              if (comment.consumedAt) throw new Refused(`${id} is already marked worked`);
              if (askedThisHandOff(comment) || asking(comment)) throw new Refused(`${id} was asked about once already in this Hand Off: one question per Hand Off of a note`);
              const at = new Date().toISOString();
              const shown = await placeAgentPictures(paths, comment, body.pictures, body.optionPictures);
              return {
                ...file,
                comments: file.comments.map((one) => (one.id === id ? { ...one, question: { text: question, at, ...kindFields, ...(options ? { options } : {}), ...shown }, askedFor: handOffKey(one) } : one)),
              };
            },
            `asked in ${id}`,
          ),
        );
      } catch (error) {
        if (error instanceof UnknownIds) return Response.json({ error: `no such comment on canvas "${slug}": ${id}` }, { status: 404 });
        if (error instanceof Refused) return Response.json({ error: error.message }, { status: 409 });
        throw error;
      }
    }

    /* The review of the comments ended: the notes sent back during it leave the walk. */
    if (body.walk !== undefined) {
      if (body.walk !== false || keys.some((key) => key !== "ids" && key !== "walk") || !Array.isArray(body.ids) || body.ids.some((one) => typeof one !== "string" || !ID.test(one)))
        return Response.json({ error: "the end of a review is { ids, walk: false }" }, { status: 400 });
      const done = new Set(body.ids);
      return Response.json(
        await mutate(
          paths,
          (file) => ({ ...file, comments: file.comments.map((one) => (done.has(one.id) && one.walkKeptAt ? { ...one, walkKeptAt: null } : one)) }),
          "review of the comments ended",
        ),
      );
    }

    /* Approve, and Undo Approve: the note stays, marked, until the review of the comments ends and the page deletes it. */
    if (body.approved !== undefined) {
      if (keys.some((key) => key !== "id" && key !== "approved") || typeof body.id !== "string" || !ID.test(body.id) || typeof body.approved !== "boolean")
        return Response.json({ error: "an approval is { id, approved: true | false }" }, { status: 400 });
      const id = body.id;
      const approved = body.approved;
      try {
        return Response.json(
          await mutate(
            paths,
            (file) => {
              const comment = file.comments.find((one) => one.id === id);
              if (!comment) throw new UnknownIds([id]);
              if (!isNote(comment) || !comment.consumedAt) throw new Refused(`${id} is not a worked note waiting for approval`);
              return { ...file, comments: file.comments.map((one) => (one.id === id ? { ...one, approvedAt: approved ? new Date().toISOString() : null } : one)) };
            },
            approved ? `approved ${id}, kept until the review ends` : `took back the approval of ${id}`,
          ),
        );
      } catch (error) {
        if (error instanceof UnknownIds) return Response.json({ error: `no such comment on canvas "${slug}": ${id}` }, { status: 404 });
        if (error instanceof Refused) return Response.json({ error: error.message }, { status: 409 });
        throw error;
      }
    }

    /* The reviewer's answer in a note's box, to the agent's question or to the options of its answer. Only which note and which
       option travel to the waiting agent (`reply-<id>.json`); the words the reviewer typed are kept in the signed record as theirs,
       like a reopened note's. It can be changed until a wait has taken it. */
    if (body.reply !== undefined) {
      if (keys.some((key) => key !== "id" && key !== "reply") || typeof body.id !== "string" || !ID.test(body.id))
        return Response.json({ error: "an answer is { id, reply: { option?, text? } }, with nothing beside it" }, { status: 400 });
      const id = body.id;
      const at = new Date().toISOString();
      const dir = path.join(context.canvasDir(), "rounds", slug);
      try {
        const written = await mutate(
          paths,
          async (file) => {
            const comment = file.comments.find((one) => one.id === id);
            const problem = replyProblem(comment, body.reply);
            if (problem) throw new Refused(problem);
            const found = comment as CanvasComment;
            /* The answer this box held before, by the one rule (`offerOf`): an earlier answer to another box never counts. */
            const before = replyOf(found) as CanvasReply | null;
            if (before && takenReplies(dir).some((one) => one.id === id && one.at === before.at))
              throw new Refused("Claude has taken this answer already");
            const { option, text, attachments: pictures, fromChat } = body.reply as { option?: number | null; text?: string | null; attachments?: unknown; fromChat?: boolean };
            /* A changed answer may keep the pictures its last version had. */
            const attachments = pictures === undefined ? [] : await placeAttachments(paths, id, pictures as Incoming[], before?.attachments ?? [], usedNumber(found));
            const reply = {
              option: typeof option === "number" ? option : null,
              text: typeof text === "string" && text.trim() ? text.trim() : null,
              at,
              ...(attachments.length > 0 ? { attachments } : {}),
              ...(fromChat === true ? { fromChat: true as const } : {}),
            };
            const asked = offerOf(found)?.kind === "question";
            /* Sent back to the agent: it keeps its place in the review row until the review of the comments ends. */
            const changed: CanvasComment = asked
              ? { ...found, question: { ...(found.question as NonNullable<CanvasComment["question"]>), reply }, handedOffAt: at, walkKeptAt: at }
              : { ...found, answer: { ...(found.answer as NonNullable<CanvasComment["answer"]>), reply }, consumedAt: null, handedOffAt: at, walkKeptAt: at };
            return { ...file, comments: file.comments.map((one) => (one.id === id ? changed : one)) };
          },
          `answered in the box of ${id}`,
        );
        const heard = await listening(context.canvasDir(), slug);
        await writeReplyMarker(context.canvasDir(), slug, id, at);
        return Response.json({ ...written, listening: heard });
      } catch (error) {
        if (error instanceof Refused) return Response.json({ error: error.message }, { status: error.message === "Claude has taken this answer already" ? 409 : 400 });
        throw error;
      }
    }

    if (body.verdict) {
      const { verdict } = body;
      const screenId = verdict.screenId;
      if (!screenId)
        return Response.json(
          { error: "a verdict needs a screenId" },
          { status: 400 },
        );
      const value = verdict.value ?? null;
      if (value !== null && value !== "like" && value !== "dislike")
        return Response.json(
          { error: "a verdict is like, dislike or null" },
          { status: 400 },
        );
      return Response.json(
        await mutate(
          paths,
          (file) => ({
            ...file,
            comments: withVerdict(file.comments, {
              screenId,
              value,
              id: nextCommentId(file.comments, file.maxId),
              flowId: verdict.flowId,
              label: verdict.label,
              route: verdict.route,
              state: verdict.state ?? null,
              image: verdict.image,
              at: new Date().toISOString(),
            }),
          }),
          value === null ? `verdict cleared on ${screenId}` : `${value}d ${screenId}`,
        ),
      );
    }

    /* The canvas's own browsers never visit and never mark a screen seen: the file is answered as it is. */
    if ((body.viewed === true || Array.isArray(body.reviewed)) && machineVisit(request)) return Response.json(await readTrusted(paths));

    /* The first visit: read and written inside the queue, so two tabs opening at once record one visit. */
    if (body.viewed === true) {
      return Response.json(
        await serialized(async () => {
          const file = await readTrusted(paths);
          const visited = firstVisit(file, new Date().toISOString());
          return visited ? writeCommentFile(paths, visited, "first visit") : file;
        }),
      );
    }

    /* Approved screens: new or changed, they leave the queue the capture put them in. */
    if (Array.isArray(body.reviewed)) {
      const done = new Set(body.reviewed.filter((one) => typeof one === "string"));
      return Response.json(
        await mutate(
          paths,
          (file) => ({
            ...file,
            waiting: Object.fromEntries(
              Object.entries(file.waiting ?? {}).filter(([id]) => !done.has(id)),
            ),
          }),
          "screens reviewed",
        ),
      );
    }

    /* Undo Mark Seen: the screens go back into the queue as they were, new or changed. */
    if (body.unreviewed && typeof body.unreviewed === "object" && !Array.isArray(body.unreviewed)) {
      const back = Object.entries(body.unreviewed).filter((one): one is [string, "new" | "changed"] => one[1] === "new" || one[1] === "changed");
      if (back.length === 0) return Response.json({ error: "unreviewed needs a new or changed mark" }, { status: 400 });
      return Response.json(
        await mutate(paths, (file) => ({ ...file, waiting: { ...(file.waiting ?? {}), ...Object.fromEntries(back) } }), "screens back in review"),
      );
    }

    const ids = new Set([...(body.ids ?? []), ...(body.id ? [body.id] : [])]);
    if (ids.size === 0)
      return Response.json({ error: "id or ids required" }, { status: 400 });
    /* An empty note would delete the message and leave the outline, which is worse than refusing. */
    if (body.note !== undefined && body.note.trim().length === 0)
      return Response.json(
        { error: "a note cannot be emptied" },
        { status: 400 },
      );
    if (body.note !== undefined && ids.size > 1)
      return Response.json(
        { error: "one id at a time when editing a note" },
        { status: 400 },
      );
    if (body.answer !== undefined && body.answer.trim().length === 0)
      return Response.json(
        { error: "an answer cannot be empty" },
        { status: 400 },
      );
    if (body.answer !== undefined && ids.size > 1)
      return Response.json(
        { error: "one id at a time when answering" },
        { status: 400 },
      );

    const now = new Date().toISOString();
    /**
     * A reopen stays one comment on one rectangle: the new words become the note, the answered words (and the answer) move
     * into `history`, and `consumedAt` and `stale` clear, which puts it back in the agent's queue. Its picture is redrawn
     * from the shot the reviewer was looking at, and `shotHash` becomes that shot's hash.
     */
    const reopening = body.reopen === true && body.note !== undefined;
    const answering = body.answer !== undefined;
    const only = [...ids][0];
    const change = (comment: CanvasComment): CanvasComment => {
      /* An answer to a question an earlier round asked is written under that round, with when it came. */
      if (answering && body.round !== undefined) {
        const history = comment.history ?? [];
        if (body.round > history.length) throw new NoSuchRound(comment.id, body.round);
        return {
          ...comment,
          history: history.map((round, at) =>
            at + 1 === body.round ? { ...round, answer: (body.answer ?? "").trim(), answeredAt: now } : round,
          ),
          consumedAt: comment.consumedAt ?? now,
        };
      }
      if (reopening) {
        return {
          ...comment,
          note: (body.note ?? "").trim(),
          history: [
            ...(comment.history ?? []),
            {
              note: comment.note,
              at: now,
              /* The pictures stay with the words they were added with. */
              ...(comment.attachments?.length ? { attachments: comment.attachments } : {}),
              ...(comment.answer ? { answer: comment.answer.text } : {}),
              ...(comment.answer?.options ? { options: comment.answer.options } : {}),
              ...(comment.answer?.pictures ? { answerPictures: comment.answer.pictures } : {}),
              ...(comment.answer?.optionPictures ? { optionPictures: comment.answer.optionPictures } : {}),
              ...(comment.answer?.reply ? { reply: comment.answer.reply } : {}),
              ...(comment.question?.text ? { question: comment.question } : {}),
            },
          ],
          answer: null,
          question: null,
          attachments: undefined,
          approvedAt: null,
          /* A worked note sent back keeps its place in the review row until the review of the comments ends. */
          walkKeptAt: comment.consumedAt ? now : (comment.walkKeptAt ?? null),
          consumedAt: null,
          stale: false,
          /* New words: the reviewer's again until their next Hand Off. */
          handedOffAt: null,
          ...(typeof body.shotHash === "string" ? { shotHash: body.shotHash } : {}),
        };
      }
      if (answering && comment.answer?.reply && !comment.consumedAt)
        throw new Refused(`the reviewer answered the options of ${comment.id}'s last answer: work the note with it, then mark it worked`);
      return {
        ...comment,
        note: body.note === undefined ? comment.note : body.note.trim(),
        editedAt: body.note === undefined ? comment.editedAt : now,
        /* Editing the words instead of answering the agent's question drops the question. */
        ...(body.note !== undefined && asking(comment) ? { question: null } : {}),
        answer: answering ? { text: (body.answer ?? "").trim(), at: now, ...(options ? { options } : {}) } : comment.answer,
        ...(body.consumed && body.shownOn?.[comment.id] ? { shownOn: body.shownOn[comment.id] } : {}),
        ...(body.consumed && body.removed ? { removedAt: now } : {}),
        /* Worked again: it waits for the reviewer in its own right. */
        ...(body.consumed || answering ? { walkKeptAt: null } : {}),
        /* An answer consumes: the question has been read and replied to, so it is the reviewer's to close. */
        consumedAt:
          body.consumed === undefined
            ? answering
              ? (comment.consumedAt ?? now)
              : comment.consumedAt
            : body.consumed
              ? (comment.consumedAt ?? now)
              : null,
      };
    };
    /**
     * An id this file does not hold is a mistake, not a no-op, and the whole batch is refused with the missing ids named.
     * A wrong `?canvas=` would otherwise report success for notes that were never touched.
     */
    try {
      return Response.json(
        await mutate(
          paths,
          async (file) => {
            const missing = [...ids].filter(
              (id) => !file.comments.some((comment) => comment.id === id),
            );
            if (missing.length > 0) throw new UnknownIds(missing);
            let changed = file.comments.map((comment) =>
              ids.has(comment.id) ? change(comment) : comment,
            );
            if (reopening && body.image) await writeImage(paths, only, body.image);
            /* The words' pictures: an edit keeps or drops the ones it had and adds new ones; another round starts its own. */
            if (body.attachments !== undefined && body.note !== undefined) {
              const was = file.comments.find((one) => one.id === only);
              const attachments = await placeAttachments(paths, only, body.attachments as Incoming[], reopening ? [] : (was?.attachments ?? []), usedNumber(was));
              changed = changed.map((one) => (one.id === only ? { ...one, attachments: attachments.length > 0 ? attachments : undefined } : one));
            }
            /* The answer's pictures, on its words and its options. */
            if (answering && body.round === undefined && (body.pictures !== undefined || body.optionPictures !== undefined)) {
              const was = file.comments.find((one) => one.id === only);
              if (was) {
                const shown = await placeAgentPictures(paths, was, body.pictures, body.optionPictures);
                changed = changed.map((one) => (one.id === only && one.answer ? { ...one, answer: { ...one.answer, ...shown } } : one));
              }
            }
            return { ...file, comments: await dropSpentVerdicts(paths, changed) };
          },
          reopening
            ? `reopened ${only}`
            : answering
              ? `answered ${only}`
              : body.note !== undefined
                ? `edited ${only}`
                : `consumed ${[...ids].join(", ")}`,
        ),
      );
    } catch (error) {
      if (error instanceof NoSuchRound)
        return Response.json({ error: `${error.id} has no round ${error.round} before its current words` }, { status: 400 });
      if (error instanceof Refused) return Response.json({ error: error.message }, { status: 409 });
      if (error instanceof UnknownIds)
        return Response.json(
          {
            error: `no such comment on canvas "${slug}": ${error.missing.join(", ")}`,
          },
          { status: 404 },
        );
      throw error;
    }
  }

  /**
   * Approving comments deletes them with their pictures: `?ids=c1,c2` (one request for Approve All, so there is nothing to
   * race) or `?id=c1`. `?all=1` is Clear All: every record and picture of this canvas, keeping `maxId`. Ids are not trimmed:
   * whitespace is exactly what `ID` refuses, and a trimmed `c1 ` would delete `c1` for real.
   */
  async function DELETE(request: Request) {
    if (context.hidden()) return new Response("Not found", { status: 404 });
    const refused = guard(request, true, { canvasDir: context.canvasDir() });
    if (refused) return refused;
    const slug = slugOf(request);
    if (!slug) return badSlug();
    if (!fromCanvasPage(request)) return pageOnly();
    const paths = pathsFor(context, slug);
    const params = new URL(request.url).searchParams;
    /* Staged pictures the page let go of (taken out before saving, or a save that failed): only well-formed tokens are looked up. */
    const pending = params.get("pending");
    if (pending !== null) {
      const tokens = pending.split(",").filter((one) => one.length > 0);
      if (tokens.length === 0 || tokens.length > 1000 || tokens.some((one) => !TOKEN.test(one)))
        return Response.json({ error: "malformed token" }, { status: 400 });
      await serialized(() => discardPending(paths, tokens));
      return Response.json({ discarded: tokens.length });
    }
    if (params.get("all") === "1") {
      /* The staged pictures of drafts the page still holds, open or kept: they stay; every other staged picture goes. */
      const keep = (params.get("keep") ?? "").split(",").filter((one) => one.length > 0);
      if (keep.length > 1000 || keep.some((one) => !TOKEN.test(one))) return Response.json({ error: "malformed token" }, { status: 400 });
      let clearAll = { cleared: 0, kept: 0 };
      return Response.json(
        await mutate(
          paths,
          async (file) => {
            /* Only what no Hand Off carried: a sent comment, whatever its state, leaves one by one from its own box. */
            const unsent = file.comments.filter((one) => !handedOff(one)).map((one) => one.id);
            clearAll = { cleared: unsent.length, kept: file.comments.length - unsent.length };
            /* Their pictures are kept beside the history, so a comment cleared by mistake comes back whole (drain.mjs --restore). */
            await keepPictures(paths, unsent);
            await discardPendingExcept(paths, new Set(keep));
            return { ...file, comments: file.comments.filter((one) => handedOff(one)) };
          },
          "cleared all unsent",
          /* A rule that may take only what no Hand Off carried: the writer refuses it any sent note. */
          { rule: true },
        ).then((written) => ({ ...written, ...clearAll })),
      );
    }
    const ids = [
      ...new Set(
        [...(params.get("ids") ?? "").split(","), params.get("id") ?? ""].filter(
          (one) => one.length > 0,
        ),
      ),
    ];
    if (ids.length === 0)
      return Response.json({ error: "id required" }, { status: 400 });
    /* Every id is checked before anything is read or written: one bad name refuses the whole request. */
    const images = ids.map((one) => imagePath(paths, one));
    if (images.some((image) => image === null))
      return Response.json({ error: "malformed id" }, { status: 400 });
    const gone = new Set(ids);
    return Response.json(
      await mutate(
        paths,
        async (file) => {
          await Promise.all(
            images.map((image) => fs.rm(image as string, { force: true })),
          );
          await dropAttachedFiles(paths, ids);
          const comments = file.comments.filter((comment) => !gone.has(comment.id));
          /* A screen whose last comment is approved here was reviewed through it: the change its answer made is settled, so
             a changed mark the screen still carries goes with it rather than surfacing once the pins are gone. */
          const isNote = (comment: CanvasComment) => !comment.kind || comment.kind === "note";
          const settled = new Set(
            file.comments
              .filter((comment) => gone.has(comment.id) && isNote(comment))
              .map((comment) => comment.screenId)
              .filter((screen) => !comments.some((comment) => comment.screenId === screen && isNote(comment))),
          );
          const waiting = Object.fromEntries(
            Object.entries(file.waiting ?? {}).filter(([screen, mark]) => !(mark === "changed" && settled.has(screen))),
          );
          return { ...file, comments, ...(file.waiting ? { waiting } : {}) };
        },
        `approved ${ids.join(", ")}`,
        { reviewer: ids },
      ),
    );
  }

  /* A write on a file changed outside the canvas answers 409 with how to put it back, whichever handler met it. */
  /* A save that is refused, or that fails, takes the pictures it staged with it (`stagedBy`). */
  const refuseChanged =
    (handler: (request: Request) => Promise<Response>) =>
    async (request: Request): Promise<Response> => {
      const discard = async () => {
        const staged = stagedBy.get(request);
        if (staged && staged.tokens.length > 0) await discardPending(staged.paths, staged.tokens);
      };
      try {
        const response = await handler(request);
        if (!response.ok) await discard();
        return response;
      } catch (error) {
        await discard();
        if (error instanceof ChangedFile) return Response.json({ error: error.message }, { status: 409 });
        /* A write that would take out a handed-off note, or one built on a list another writer has replaced: nothing was written. */
        if (error instanceof KeptComments || error instanceof StaleWrite) return Response.json({ error: error.message }, { status: 409 });
        throw error;
      }
    };
  return { GET, POST: refuseChanged(POST), PATCH: refuseChanged(PATCH), DELETE: refuseChanged(DELETE) };
}

/** The handlers over `<cwd>/design-canvas/`. */
export const { GET, POST, PATCH, DELETE } = commentsRoute();
