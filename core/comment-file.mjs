/**
 * design-canvas core: one canvas's review file on disk: where it lives, how it is read and written, and the git history
 * every write is committed to. The comments route and the tools that write the file (capture, verdicts, explore-map, the
 * installer) all go through here, so the rules exist once. Plain JavaScript, so a tool imports it with no build step; the types are in
 * `comment-file.d.mts`.
 *
 * A review is `design-canvas/comments/<slug>.json` plus the annotated pictures in `design-canvas/comments/<slug>/`. Installs
 * that kept a flat `comments.json` or a flat `shots/` are moved to this layout once, by the installer
 * (`scripts/migrate-layout.mjs`); nothing here reads the old layout.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { execFile, spawn } from "node:child_process";
import { createHmac, randomBytes } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

import { handedOff, isNote } from "./note-state.mjs";

const run = promisify(execFile);

/**
 * The file is signed. Only the canvas's own code writes a review file (the route, the capture, the skill's tools), and every
 * write carries `sig`, an HMAC of the records under this machine's key (the one the tool's approvals are signed with, beside the
 * machine's answers file), and leaves a copy in the history. Every reader goes through `readCommentFile`, which finds
 * (`integrity`) a file whose records were edited (the signature no longer holds), whose signature was taken off (its
 * `.<slug>.signed` mark or a signed version in the history says it had one), an earlier signed version copied back over the last
 * one, and a file deleted while the history holds a last version with comments or a queue in it (one with neither is how the
 * installer retires an empty review, and reads as empty). It puts the last version the canvas wrote back from the history
 * (`restoreSigned`, the step `drain.mjs --restore-signed` runs too) and says so in one line (`restored`, also printed); only a
 * file with no signed version left to put back is refused, worded by `integrityProblem`.
 * The history is the reference for the last three, so a project with no history (git missing, or an install from before it)
 * catches only the first two; a file from before signing, with no history, is taken as it is until its first signed write.
 * What it cannot catch: the history itself rewritten, or this machine's key used to sign a new body.
 */
const keyFile = () =>
  path.join(
    path.dirname(process.env.CANVAS_ANSWERS_FILE ? path.resolve(process.env.CANVAS_ANSWERS_FILE) : path.join(os.homedir(), ".config", "design-canvas", "answers.json")),
    "parity-secret",
  );

/** This machine's key when it already has one, or null: for reads that must not create it. */
async function existingKey() {
  try {
    return (await fs.readFile(keyFile(), "utf8")).trim() || null;
  } catch {
    return null;
  }
}

async function machineKey() {
  try {
    const text = (await fs.readFile(keyFile(), "utf8")).trim();
    if (text) return text;
  } catch {
    /* None yet. */
  }
  try {
    await fs.mkdir(path.dirname(keyFile()), { recursive: true, mode: 0o700 });
    await fs.writeFile(keyFile(), `${randomBytes(32).toString("hex")}\n`, { mode: 0o600, flag: "wx" });
  } catch (error) {
    if (error?.code !== "EEXIST") return null;
  }
  try {
    return (await fs.readFile(keyFile(), "utf8")).trim() || null;
  } catch {
    return null;
  }
}

/** What the signature covers: the records and the queue, never the timestamp or the contract text. */
const signedBody = (file) => JSON.stringify([file.comments ?? [], file.waiting ?? null, file.maxId ?? 0, file.viewedAt ?? null]);
const signatureOf = (key, file) => createHmac("sha256", key).update(signedBody(file)).digest("hex");
/* One mark per review file: a file from before signing stays as it is until its own first signed write, whatever its neighbors do. */
const signedMark = (paths) => path.join(path.dirname(paths.json), `.${paths.slug}.signed`);

/** The records of a parsed file as the signature covers them, whatever else the file holds. */
const recordsOf = (parsed) => ({
  comments: Array.isArray(parsed.comments) ? parsed.comments : [],
  waiting: parsed.waiting && typeof parsed.waiting === "object" ? parsed.waiting : null,
  maxId: typeof parsed.maxId === "number" ? parsed.maxId : 0,
  viewedAt: typeof parsed.viewedAt === "string" ? parsed.viewedAt : null,
});

/** The name the history keeps a canvas's review file under, inside `comments/.history`. */
const historyName = (paths) => `${paths.slug}.json`;

/**
 * The history is the reference. A signature proves the canvas wrote a version, not that it is the latest one, and a file with
 * no signature and no mark reads as one from before signing. So the last version the canvas wrote, which every write copies
 * into the history (`commitHistory`), is read beside the file: its records when that copy carries this machine's signature,
 * else null (no history, a machine without git, a copy that does not hold).
 */
async function lastWritten(paths, key) {
  if (!key) return null;
  let parsed;
  try {
    parsed = JSON.parse(await fs.readFile(path.join(paths.history, historyName(paths)), "utf8"));
  } catch {
    return null;
  }
  const records = recordsOf(parsed);
  return typeof parsed.sig === "string" && signatureOf(key, records) === parsed.sig ? records : null;
}

/**
 * Whether losing the last version written loses anything: a comment, or a screen queued for review. The
 * installer removes a review file whose canvas is gone and that holds no comment (scripts/install-canvas.mjs), so a deleted
 * file whose last version held neither is that removal, or no loss, and reads as an empty review.
 */
const holdsReview = (records) => records.comments.length > 0 || Object.keys(records.waiting ?? {}).length > 0;

/**
 * Whether signed records are an earlier version the canvas wrote, copied back: they equal a version committed to the history.
 * Asked only when they differ from the last version written, so a match is an older one. Records found nowhere in the history
 * are a write whose history copy failed, so they hold.
 */
async function earlierVersion(paths, records) {
  const body = signedBody(records);
  try {
    const { stdout } = await run("git", ["-C", paths.history, "log", "--format=%H", "-n", "500", "--", historyName(paths)]);
    for (const commit of stdout.split("\n").filter(Boolean)) {
      try {
        const { stdout: text } = await run("git", ["-C", paths.history, "show", `${commit}:${historyName(paths)}`], { maxBuffer: 64 * 1024 * 1024 });
        if (signedBody(recordsOf(JSON.parse(text))) === body) return true;
      } catch {
        /* A version that does not parse is not this one. */
      }
    }
  } catch {
    /* No history to compare with. */
  }
  return false;
}

/**
 * Whether a review file is the last one the canvas wrote. `parsed` is null for a file that is not there. One of:
 *   "ok"        the last version written (or no review yet, or a deleted one whose last version held no comment and no queue);
 *   "legacy"    from before signing: no signature, no mark, and no signed version in the history (taken as it is);
 *   "unsigned"  its signature gone, while its mark or a signed version in the history says it had one;
 *   "changed"   its signature does not hold;
 *   "older"     an earlier signed version copied back over the last one;
 *   "missing"   deleted, while the history holds the last version written and it held comments or a queue.
 */
async function integrityOf(paths, parsed) {
  /* A file that is not there or carries no signature makes no key: reading never creates one. */
  const key = parsed && typeof parsed.sig === "string" ? await machineKey() : await existingKey();
  const last = await lastWritten(paths, key);
  if (parsed === null) return last && holdsReview(last) ? "missing" : "ok";
  const records = recordsOf(parsed);
  if (typeof parsed.sig === "string") {
    if (!key || signatureOf(key, records) !== parsed.sig) return "changed";
    if (last && signedBody(records) !== signedBody(last) && (await earlierVersion(paths, records))) return "older";
    return "ok";
  }
  if (await fs.access(signedMark(paths)).then(() => true, () => false)) return "unsigned";
  return last ? "unsigned" : "legacy";
}

const INTEGRITY_REASON = {
  unsigned: "its signature is gone",
  changed: "it no longer matches its signature",
  older: "it is an earlier version, not the last one the canvas wrote",
  missing: "it was deleted, and its history holds the last version the canvas wrote",
};

/** Why a review file cannot be acted on, or null when it can. */
export function integrityProblem(file, slug) {
  if (!file || file.integrity === undefined || file.integrity === "ok" || file.integrity === "legacy") return null;
  return (
    `design-canvas/comments/${slug}.json was changed outside the canvas (${INTEGRITY_REASON[file.integrity] ?? INTEGRITY_REASON.changed}), ` +
    `so nothing acts on it. Only the canvas and the skill's own commands write the reviewer's comments. Put back the last version the ` +
    `canvas wrote with: node <skill>/tool/drain.mjs --canvas ${slug} --restore-signed`
  );
}

/**
 * Put back the last version the canvas wrote. The comments history holds every version the canvas wrote, each with its
 * signature, so the newest one whose signature holds is put back as it was: the history's own copy of the last write when it
 * holds (the version every reader compares with), else the newest signed commit. Nothing else is touched. Returns
 * `{ line }`, the sentence saying what was put back, or `{ error }` when no version carries this machine's signature.
 */
export async function restoreSigned(paths) {
  return withCommentLock(paths, () => restoreSignedLocked(paths));
}

async function restoreSignedLocked(paths) {
  const name = historyName(paths);
  const shown = `design-canvas/comments/${name}`;
  const put = async (text) => {
    /* Written whole beside it, then renamed over it, as every write is, so a reader never sees half a file. */
    const temporary = path.join(path.dirname(paths.json), `.${paths.slug}.json.${process.pid}.${randomBytes(6).toString("hex")}.tmp`);
    await fs.mkdir(path.dirname(paths.json), { recursive: true });
    await fs.writeFile(temporary, text, "utf8");
    await fs.rename(temporary, paths.json);
  };
  try {
    const last = await fs.readFile(path.join(paths.history, name), "utf8");
    if (await signedByCanvas(last)) {
      await put(last);
      return { line: `put back ${shown} as the canvas last wrote it (design-canvas/comments/.history/${name})` };
    }
  } catch {
    /* No copy of the last write: the commits below. */
  }
  let commits = [];
  try {
    const { stdout } = await run("git", ["-C", paths.history, "log", "--format=%H", "--", name]);
    commits = stdout.split("\n").filter(Boolean);
  } catch {
    return { error: `no comments history for ${paths.slug} (design-canvas/comments/.history)` };
  }
  for (const commit of commits) {
    let text;
    try {
      ({ stdout: text } = await run("git", ["-C", paths.history, "show", `${commit}:${name}`], { maxBuffer: 64 * 1024 * 1024 }));
    } catch {
      continue;
    }
    if (!(await signedByCanvas(text))) continue;
    await put(text);
    return { line: `put back ${shown} as the canvas wrote it in ${commit.slice(0, 8)}` };
  }
  return { error: `no version of ${name} in the history carries this machine's signature, so nothing was put back` };
}

/** Is this text a review file the canvas wrote (its signature holds)? For restoring one from the history. */
export async function signedByCanvas(text) {
  try {
    const parsed = JSON.parse(text);
    const key = await machineKey();
    if (!key || typeof parsed.sig !== "string") return false;
    return signatureOf(key, recordsOf(parsed)) === parsed.sig;
  } catch {
    return false;
  }
}

/** Written into the file itself, so an agent opening it cold knows the protocol. */
export const CONTRACT = [
  "Design comments from /design-canvas. Each comment names the screen, its real route, the pinned state, and",
  "a rectangle in percentages of that screen. `image` is the screenshot with that rectangle drawn on it:",
  "open it and look inside the outline, because that is what the note is about.",
  "Start with `node <skill>/tool/drain.mjs --canvas <this file's name> --list` (`<skill>` is the folder of the design-canvas",
  "skill): it lists the open notes and, under",
  "each, the other frames drawn from the same files, which a fix in a shared file reaches too.",
  "After acting on comments, mark them consumed inside the round that photographs their frames (`round.mjs --drain <ids>",
  "--shown-on <id>:<frame>`, or `snap.mjs --explore <slug> --drain ...`) so they are never read twice. Consumed is not",
  "resolved: it only means an agent has ingested it.",
  "`stale: true` means that screen has been captured again since the comment was made, so what is under",
  "the outline may have changed: reconcile it, do not drop it. A comment you have consumed on a screen you",
  "have recaptured is the reviewer's to answer: they either approve it, which deletes it, so a comment that",
  "has vanished since you recaptured was accepted, or they dismiss it with another round of feedback, which",
  "puts the new words in `note`, the words you already answered in `history`, and clears `consumedAt`, so it",
  "arrives back in your queue with its picture redrawn from the current screenshot. On any comment that has a",
  "`history`, read it before the `note`: a dismissal is the next message in a thread, not a new remark, and it is",
  "usually written as one, a short reply that only says the fix missed, which says nothing",
  "without the round it is answering. The whole thread is what makes the problem legible. `editedAt` means they",
  "rewrote the words before you acted; the region and the picture are unchanged by an edit.",
  "A comment that asks a question is answered in the record, not in chat: PATCH { id, answer: \"<the answer>\" }",
  "(or `node <skill>/tool/drain.mjs --canvas <slug> --ids cN --answer \"…\"`). The answer is drawn under the",
  "reviewer's words in the open pin, the write marks the comment consumed, and a dismissal carries the pair into",
  "`history` together.",
  "A record is never kept where nobody can reach it. Marking a verdict consumed deletes it, because a like is",
  "not a question and no press on the canvas could ever answer one; marking a note consumed hands it to the",
  "reviewer, who approves or reopens it, and its frame stays declared until they approve it. Every write and",
  "every deletion is a commit in design-canvas/comments/.history, a git repository",
  "of its own: `git -C design-canvas/comments/.history log -p` is where you read what a comment said before it",
  "went, and it is the only place, so do not keep a spent record alive in this file to preserve it.",
  "A note a Hand Off sent leaves this file only when the reviewer approves or deletes it on the canvas. What a rule or a stray",
  "write took out is listed with `node <skill>/tool/drain.mjs --canvas <slug> --lost` and put back with `--restore <ids>`.",
  "`waiting` is the reviewer's queue of screens to look at (\"new\" or \"changed\"), written by the capture.",
  "`viewedAt` is when the reviewer first opened this canvas: until then nothing is queued, and that visit empties `waiting`.",
  "Only the canvas and the skill's own commands write this file: `sig` is this machine's signature over the records, and a",
  "copy changed any other way is put back to the last version the canvas wrote at the next read.",
].join(" ");

/** A canvas's review paths, given the `design-canvas/` folder and the canvas slug. */
export function commentPaths(canvasDir, slug) {
  return {
    slug,
    json: path.join(canvasDir, "comments", `${slug}.json`),
    images: path.join(canvasDir, "comments", slug),
    /* As written into a comment's `image`, repo-relative, for the agent to open. */
    imagesRel: `design-canvas/comments/${slug}`,
    history: path.join(canvasDir, "comments", ".history"),
  };
}

/** The number in a comment id, or 0 for anything that is not an id the route issues (`c` plus digits). */
const numberOf = (id) => {
  const n = /^c(\d+)$/.exec(String(id))?.[1];
  return n === undefined ? 0 : Number.parseInt(n, 10);
};

/** The highest comment number in a list. */
export function highestIdIn(comments) {
  return (comments ?? []).reduce((max, one) => Math.max(max, numberOf(one.id)), 0);
}

/**
 * The next id: one past the larger of the list's highest and `floor`, the highest ever issued (`maxId`). Ids are never
 * reused, because the number on a pin is how a person and an agent refer to a comment.
 */
export function nextCommentId(comments, floor = 0) {
  return `c${Math.max(highestIdIn(comments), floor) + 1}`;
}

/**
 * The file, or an empty review when there is none. A file that exists and does not parse throws: answering it as empty
 * would let the next write persist the emptiness. `maxId` always covers every id in the file as read, so a write that
 * removes the highest comment still remembers it.
 */
export async function readCommentFile(paths) {
  const file = await readAsIs(paths);
  if (file.integrity === undefined || file.integrity === "ok" || file.integrity === "legacy") return file;
  /* Changed outside the canvas: the last version the canvas wrote goes back, and the read goes on from it. */
  const back = await restoreSigned(paths).catch((error) => ({ error: String(error?.message ?? error) }));
  if (!back.line) return file;
  const restored = await readAsIs(paths);
  if (restored.integrity !== "ok") return file;
  const line =
    `design-canvas/comments/${paths.slug}.json was changed outside the canvas (${INTEGRITY_REASON[file.integrity] ?? INTEGRITY_REASON.changed}), ` +
    `so the last version the canvas wrote was put back: ${back.line}`;
  console.error(`design-canvas: ${line}`);
  return { ...restored, restored: line };
}

/** The file as it is on disk, with its integrity, put back from nothing. */
async function readAsIs(paths) {
  let parsed;
  try {
    parsed = JSON.parse(await fs.readFile(paths.json, "utf8"));
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
    /* No file: an empty review, unless the history holds the last version the canvas wrote (it was deleted). */
    const integrity = await integrityOf(paths, null);
    return { contract: CONTRACT, updatedAt: new Date().toISOString(), comments: [], ...(integrity === "ok" ? {} : { integrity }), [READ_AS]: ABSENT };
  }
  const comments = Array.isArray(parsed.comments) ? parsed.comments : [];
  const maxId = Math.max(typeof parsed.maxId === "number" ? parsed.maxId : 0, highestIdIn(comments));
  return {
    contract: CONTRACT,
    updatedAt: parsed.updatedAt ?? new Date().toISOString(),
    comments,
    ...(parsed.waiting && typeof parsed.waiting === "object" ? { waiting: parsed.waiting } : {}),
    ...(maxId > 0 ? { maxId } : {}),
    ...(typeof parsed.viewedAt === "string" ? { viewedAt: parsed.viewedAt } : {}),
    integrity: await integrityOf(paths, parsed),
    [READ_AS]: signedBody(recordsOf(parsed)),
  };
}

/**
 * What a read saw on disk, carried on the object it returns (a symbol, so object spreads keep it and JSON drops it). A write
 * built from that read is refused when the file changed since, so no writer can put back a list older than the one on disk.
 */
const READ_AS = Symbol.for("design-canvas.comment-file.read-as");
const ABSENT = "absent";

/** A write built from a read the file has moved past: nothing was written. */
export class StaleWrite extends Error {}

/** A write that would take out notes nobody may take out (`removalProblems`): nothing was written. `kept` names them. */
export class KeptComments extends Error {
  constructor(message, kept) {
    super(message);
    this.kept = kept;
  }
}

/** The records on disk now, or null when there is no file. A file that does not parse throws, as a read does. */
async function diskRecords(paths) {
  try {
    return recordsOf(JSON.parse(await fs.readFile(paths.json, "utf8")));
  } catch (error) {
    if (error?.code === "ENOENT") return null;
    throw error;
  }
}

/**
 * The notes a write would take out that it may not. A like or a dislike may go (a spent verdict is deleted by design). A note goes
 * only when the reviewer took it out on the canvas (`removes.reviewer`: its ids), or when a rule takes it (`removes.rule`: its
 * ids, or true for any, as Clear All) and no Hand Off ever sent it to the agent. A note a Hand Off carried stays until the reviewer acts on it.
 */
function removalProblems(before, after, removes) {
  const staying = new Set(after.map((one) => one.id));
  const byReviewer = removes?.reviewer === true ? null : new Set(removes?.reviewer ?? []);
  const byRule = removes?.rule === true ? null : new Set(removes?.rule ?? []);
  return before
    .filter((one) => isNote(one) && !staying.has(one.id))
    .filter((one) => !(byReviewer === null || byReviewer.has(one.id)))
    .filter((one) => !((byRule === null || byRule.has(one.id)) && !handedOff(one)))
    .map((one) => one.id);
}

/** Whether a write takes out or changes any record the file holds now. */
function dropsOrChanges(before, after) {
  const next = new Map(after.map((one) => [one.id, JSON.stringify(one)]));
  return before.some((one) => next.get(one.id) !== JSON.stringify(one));
}

/**
 * Write the file and commit it to the history. `why` is the commit message after the slug, the writer's own word for what
 * it did. Only the known fields are written, so nothing a reader does not understand survives a write.
 *
 * Under the file's lock (`withCommentLock`), and refused (`StaleWrite`) when `file` came from a read the disk has moved past.
 * A write that takes out or changes a record first commits the file as found, so the version before it is always in the
 * history, even when an earlier commit failed. `removes` names who takes notes out (`removalProblems`); any other note the
 * write would drop refuses it (`KeptComments`).
 */
export async function writeCommentFile(paths, file, why = "update", { keepUpdatedAt = false, removes = null } = {}) {
  return withCommentLock(paths, async () => {
    const disk = await diskRecords(paths);
    const basis = file?.[READ_AS];
    if (basis !== undefined && basis !== (disk ? signedBody(disk) : ABSENT))
      throw new StaleWrite(
        `design-canvas/comments/${paths.slug}.json was saved by another writer after this one read it, so this write was not made ` +
          `and nothing was lost: run the step again`,
      );
    const comments = file.comments ?? [];
    if (disk) {
      const kept = removalProblems(disk.comments, comments, removes);
      if (kept.length > 0)
        throw new KeptComments(
          `this write would take ${kept.join(", ")} out of design-canvas/comments/${paths.slug}.json, but a Hand Off sent ` +
            `${kept.length === 1 ? "it" : "them"} to Claude and the reviewer has not approved, dismissed or deleted ` +
            `${kept.length === 1 ? "it" : "them"} on the canvas, so nothing was written and ${kept.length === 1 ? "it stays" : "they stay"}`,
          kept,
        );
      if (dropsOrChanges(disk.comments, comments)) await commitHistory(paths, `as found, before: ${why}`);
    }
    const maxId = Math.max(typeof file.maxId === "number" ? file.maxId : 0, highestIdIn(comments));
    const waiting = file.waiting && Object.keys(file.waiting).length > 0 ? file.waiting : null;
    const out = {
      contract: CONTRACT,
      /* A write that changes no record (the contract text brought up to date) keeps the time the records last changed. */
      updatedAt: keepUpdatedAt && typeof file.updatedAt === "string" ? file.updatedAt : new Date().toISOString(),
      comments,
      ...(waiting ? { waiting } : {}),
      ...(maxId > 0 ? { maxId } : {}),
      ...(typeof file.viewedAt === "string" ? { viewedAt: file.viewedAt } : {}),
    };
    const key = await machineKey();
    if (key) out.sig = signatureOf(key, { comments: out.comments, waiting: out.waiting ?? null, maxId: out.maxId ?? 0, viewedAt: out.viewedAt ?? null });
    await fs.mkdir(path.dirname(paths.json), { recursive: true });
    /* Written whole to a temporary name beside it, then renamed over it, so a reader never sees half a file. */
    const temporary = path.join(path.dirname(paths.json), `.${paths.slug}.json.${process.pid}.${randomBytes(6).toString("hex")}.tmp`);
    try {
      await fs.writeFile(temporary, `${JSON.stringify(out, null, 2)}\n`, "utf8");
      /* Windows refuses a rename over a file another program holds open for a moment (an indexer, a virus scan): try again. */
      for (let attempt = 1; ; attempt += 1) {
        try {
          await fs.rename(temporary, paths.json);
          break;
        } catch (error) {
          if (attempt >= 5 || !["EPERM", "EBUSY", "EACCES"].includes(error?.code)) throw error;
          await new Promise((resolve) => setTimeout(resolve, 50 * attempt));
        }
      }
    } catch (error) {
      await fs.rm(temporary, { force: true });
      throw error;
    }
    if (key) await fs.writeFile(signedMark(paths), "", { flag: "a" });
    await commitHistory(paths, why);
    return { ...out, [READ_AS]: signedBody(recordsOf(out)) };
  });
}

/**
 * One writer at a time per review file, across processes: the canvas server, the capture and every tool. A lock file beside
 * the review (`.<slug>.lock`, created exclusively) is held for the whole read, change and write; a lock whose process is gone,
 * or older than `LOCK_STALE_MS`, is taken over. Nested calls in the same flow (a write inside `updateCommentFile`) reuse it.
 */
const LOCK_STALE_MS = 30_000;
const LOCK_WAIT_MS = 15_000;
const heldLocks = new AsyncLocalStorage();
const lockFile = (paths) => path.join(path.dirname(paths.json), `.${paths.slug}.lock`);
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function lockAbandoned(file) {
  try {
    const [text, stat] = await Promise.all([fs.readFile(file, "utf8"), fs.stat(file)]);
    if (Date.now() - stat.mtimeMs > LOCK_STALE_MS) return true;
    let owner;
    try {
      owner = JSON.parse(text);
    } catch {
      /* Half written by a process that is creating it now, unless it has sat like that for a while. */
      return Date.now() - stat.mtimeMs > 2000;
    }
    if (!Number.isInteger(owner?.pid) || owner.pid === process.pid) return false;
    try {
      process.kill(owner.pid, 0);
      return false;
    } catch (error) {
      return error?.code === "ESRCH";
    }
  } catch {
    return false;
  }
}

export async function withCommentLock(paths, job) {
  const file = lockFile(paths);
  const held = heldLocks.getStore();
  if (held?.has(file)) return job();
  await fs.mkdir(path.dirname(file), { recursive: true });
  const started = Date.now();
  for (;;) {
    try {
      const handle = await fs.open(file, "wx");
      try {
        await handle.writeFile(JSON.stringify({ pid: process.pid, at: new Date().toISOString() }));
      } finally {
        await handle.close();
      }
      break;
    } catch (error) {
      if (error?.code !== "EEXIST") throw error;
      if (await lockAbandoned(file)) {
        await fs.rm(file, { force: true });
        continue;
      }
      if (Date.now() - started > LOCK_WAIT_MS)
        throw new Error(
          `design-canvas/comments/${paths.slug}.json is being saved by another process (it holds design-canvas/comments/.${paths.slug}.lock), ` +
            `so this write waited ${Math.round(LOCK_WAIT_MS / 1000)} seconds and was not made: run it again`,
        );
      await pause(15 + Math.floor(Math.random() * 20));
    }
  }
  try {
    return await heldLocks.run(new Set([...(held ?? []), file]), job);
  } finally {
    await fs.rm(file, { force: true });
  }
}

/**
 * The one read, change and write every writer uses: the file is read under its lock, `change` gets it and returns the next
 * file, and that is written; null writes nothing. A writer that lost a race to another process reads again here rather than
 * failing. `why` is the commit message, or a function of the read file that returns it. `options` are `writeCommentFile`'s.
 * Returns what was written, or the file as read when nothing was.
 */
export async function updateCommentFile(paths, change, why, options = {}) {
  return withCommentLock(paths, async () => {
    const file = await readCommentFile(paths);
    const next = await change(file);
    if (next === null) return file;
    return writeCommentFile(paths, next, typeof why === "function" ? why(file) : why, options);
  });
}

/**
 * The history: a git repository of its own inside `design-canvas/comments/`, which the project already ignores, so the
 * app's own repository never sees it. Every write is a commit of the records (never the pictures), which is what makes a
 * deleted record recoverable: `git -C design-canvas/comments/.history log -p`. It never fails a write: a machine without
 * git keeps the tool and loses the log. Nothing prunes it: every version stays (see `lostComments`).
 */
/* Checked on every commit, not once per process: a history folder removed while a server runs is started again at the next write. */
async function openHistory(dir) {
  try {
    await fs.mkdir(dir, { recursive: true });
    /* A file test, never `git rev-parse`, which walks up and would answer with the app's own repository. */
    try {
      await fs.access(path.join(dir, ".git"));
    } catch {
      await run("git", ["-C", dir, "init", "--quiet"]);
      /* A local identity, so the log does not depend on, or sign with, whoever is configured globally. */
      /* Written into the history folder's own repository only: `-C` with a failed init would reach the repository around it. */
      await fs.access(path.join(dir, ".git"));
      await run("git", ["--git-dir", path.join(dir, ".git"), "config", "user.email", "design-canvas@localhost"]);
      await run("git", ["--git-dir", path.join(dir, ".git"), "config", "user.name", "design canvas"]);
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Commit the file as it is on disk now. Called after each write, and before a write that takes out or changes records, so
 * they survive. Several review files share one repository, so a commit names its own file only, and one that meets another
 * writer's git lock is tried again rather than lost.
 */
export async function commitHistory(paths, why) {
  if (!(await openHistory(paths.history))) return;
  const name = `${paths.slug}.json`;
  return withCommentLock(paths, async () => {
    for (let attempt = 1; attempt <= 10; attempt += 1) {
      try {
        await fs.copyFile(paths.json, path.join(paths.history, name));
        await run("git", ["-C", paths.history, "add", "--", name]);
        await run("git", ["-C", paths.history, "commit", "--quiet", "-m", `${paths.slug}: ${why}`, "--", name]);
        return;
      } catch (error) {
        /* Nothing staged (a write that changed no records) exits non-zero, which is not a failure worth reporting. */
        const said = `${error?.stderr ?? ""}${error?.stdout ?? ""}`;
        if (!/index\.lock|could not lock|unable to create|cannot lock/i.test(said)) return;
        await pause(30 * attempt);
      }
    }
  });
}

/** The folder a comment's pictures are kept in while a rule has it out of the file, inside the history folder. */
const keptPicturesDir = (paths) => path.join(paths.history, "pictures", paths.slug);
const picturesOf = (id) => new RegExp(`^${id}(?:-a\\d+)?\\.(?:png|jpg|webp|gif)$`);

async function movePictures(from, to, ids) {
  const wanted = ids.filter((id) => /^c\d+$/.test(id));
  if (wanted.length === 0) return;
  let names = [];
  try {
    names = await fs.readdir(from);
  } catch {
    return;
  }
  const moving = names.filter((name) => wanted.some((id) => picturesOf(id).test(name)));
  if (moving.length === 0) return;
  await fs.mkdir(to, { recursive: true });
  for (const name of moving) await fs.rename(path.join(from, name), path.join(to, name));
}

/** A comment a rule takes out (its screen removed, Clear All) keeps its pictures, so `--restore` brings it back whole. */
export const keepPictures = (paths, ids) => movePictures(paths.images, keptPicturesDir(paths), ids);
export const putPicturesBack = (paths, ids) => movePictures(keptPicturesDir(paths), paths.images, ids);

/** Blobs from the history in one git process: `specs` are `<commit>:<file>`; each answer is the text, or null. */
function catFiles(dir, specs) {
  return new Promise((resolve) => {
    if (specs.length === 0) return resolve([]);
    let child;
    try {
      child = spawn("git", ["-C", dir, "cat-file", "--batch"], { stdio: ["pipe", "pipe", "ignore"] });
    } catch {
      return resolve(specs.map(() => null));
    }
    const chunks = [];
    child.stdout.on("data", (chunk) => chunks.push(chunk));
    child.on("error", () => resolve(specs.map(() => null)));
    child.on("close", () => {
      const all = Buffer.concat(chunks);
      const out = [];
      let at = 0;
      for (let n = 0; n < specs.length; n += 1) {
        const end = all.indexOf(10, at);
        if (end < 0) {
          out.push(null);
          continue;
        }
        const size = /^\S+ blob (\d+)$/.exec(all.subarray(at, end).toString())?.[1];
        at = end + 1;
        if (size === undefined) {
          out.push(null);
          continue;
        }
        out.push(all.subarray(at, at + Number(size)).toString("utf8"));
        at += Number(size) + 1;
      }
      resolve(out);
    });
    child.stdin.on("error", () => undefined);
    child.stdin.end(`${specs.join("\n")}\n`);
  });
}

/**
 * Every version of a review file the history holds that the canvas wrote, newest first: `{ hash, at, why, comments }`.
 * A version whose signature does not hold is left out, so nothing written outside the canvas can come back through it; on a
 * machine with no key yet, unsigned versions from before signing count.
 */
export async function historyVersions(paths) {
  const name = historyName(paths);
  let log = "";
  try {
    ({ stdout: log } = await run("git", ["-C", paths.history, "log", "--format=%H%x09%cI%x09%s", "--", name], { maxBuffer: 64 * 1024 * 1024 }));
  } catch {
    return [];
  }
  const entries = log
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      const [hash, at, ...rest] = line.split("\t");
      return { hash, at, why: rest.join("\t") };
    });
  const texts = await catFiles(paths.history, entries.map((one) => `${one.hash}:${name}`));
  const key = await existingKey();
  const versions = [];
  for (const [n, one] of entries.entries()) {
    let parsed;
    try {
      parsed = JSON.parse(texts[n] ?? "");
    } catch {
      continue;
    }
    const records = recordsOf(parsed);
    const holds = typeof parsed.sig === "string" ? Boolean(key) && signatureOf(key, records) === parsed.sig : !key;
    if (holds) versions.push({ ...one, comments: records.comments });
  }
  return versions;
}

/** Why a comment left the file, read from the history commit that took it out (`why` is that commit's message). */
function causeOf(left, id, slug, record) {
  if (!left) return { kind: "unrecorded", text: "it is missing from the file, and no write the history recorded took it out" };
  const why = left.why.startsWith(`${slug}: `) ? left.why.slice(slug.length + 2) : left.why;
  const approved = /^approved (.+)$/.exec(why)?.[1];
  if (approved && approved.split(/,\s*/).includes(id)) return { kind: "reviewer", text: "the reviewer approved or deleted it on the canvas" };
  /* Clear All takes only unsent comments; a sent one in a "cleared all" commit is from before it kept them. */
  if (/^cleared all\b/.test(why))
    return { kind: "clear-all", text: handedOff(record) ? "Clear All on the canvas took it out, from before Clear All kept sent comments" : "Clear All on the canvas took it out before it was sent" };
  if (/capture swept/.test(why)) return { kind: "rule", text: "a capture took it out with the screen it pointed at" };
  return { kind: "write", text: `the write "${why}" took it out` };
}

/**
 * The notes the history holds that the file does not: `{ id, record, keptIn, left, cause }` in id order. `record` is the
 * note's last version in the history, `left` the commit that took it out (`{ hash, at, why }`, null when none did), `cause`
 * `{ kind, text }` with kind "reviewer" (approved or deleted on the canvas, never put back), "clear-all", "rule", "write" or
 * "unrecorded". `current` is the file's list when the caller has it. Likes and dislikes are not listed: a spent one goes by design.
 */
export async function lostComments(paths, current = null) {
  const now = current ?? (await diskRecords(paths))?.comments ?? [];
  const inFile = new Set(now.map((one) => one.id));
  const last = new Map();
  const left = new Map();
  for (const version of (await historyVersions(paths)).reverse()) {
    const here = new Set(version.comments.map((one) => one.id));
    for (const one of version.comments) {
      last.set(one.id, { record: one, hash: version.hash });
      left.delete(one.id);
    }
    for (const id of last.keys()) if (!here.has(id) && !left.has(id)) left.set(id, version);
  }
  return [...last]
    .filter(([id, one]) => !inFile.has(id) && isNote(one.record))
    .map(([id, one]) => {
      const gone = left.get(id) ?? null;
      return { id, record: one.record, keptIn: one.hash, left: gone && { hash: gone.hash, at: gone.at, why: gone.why }, cause: causeOf(gone, id, paths.slug, one.record) };
    })
    .sort((a, b) => Number(a.id.slice(1)) - Number(b.id.slice(1)));
}

/** `records` put into `comments` at their place by id number, the rest in their order. */
export function insertById(comments, records) {
  const out = [...comments];
  for (const one of records) {
    const n = Number(String(one.id).slice(1));
    const at = out.findIndex((other) => Number(String(other.id).slice(1)) > n);
    if (at < 0) out.push(one);
    else out.splice(at, 0, one);
  }
  return out;
}
