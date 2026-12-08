// core/comments-route.ts
import { execFileSync } from "node:child_process";
import { createHash, randomBytes as randomBytes2 } from "node:crypto";
import { promises as fs2, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import path2 from "node:path";

// core/attachment-files.mjs
var MAX_ATTACHMENT_BYTES = 50 * 1024 * 1024;
var MAX_ATTACHMENT_NAME = 200;
var PENDING_FOLDER = ".pending";
var ATTACHMENT_TYPES = { png: "image/png", jpg: "image/jpeg", webp: "image/webp", gif: "image/gif" };
var ATTACHMENT_FILE = /^(c\d+)-a(\d+)\.(png|jpg|webp|gif)$/;
var ascii = (bytes, from, to) => String.fromCharCode(...bytes.subarray(from, to));
var be16 = (bytes, at) => bytes[at] << 8 | bytes[at + 1];
var le16 = (bytes, at) => bytes[at] | bytes[at + 1] << 8;
var le24 = (bytes, at) => bytes[at] | bytes[at + 1] << 8 | bytes[at + 2] << 16;
var be32 = (bytes, at) => (bytes[at] << 24 >>> 0) + (bytes[at + 1] << 16 | bytes[at + 2] << 8 | bytes[at + 3]);
function kindOf(bytes) {
  if (!bytes || bytes.length < 12) return null;
  if (bytes[0] === 137 && ascii(bytes, 1, 4) === "PNG" && bytes[4] === 13 && bytes[5] === 10 && bytes[6] === 26 && bytes[7] === 10) return "png";
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return "jpg";
  if (ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 12) === "WEBP") return "webp";
  if (ascii(bytes, 0, 6) === "GIF87a" || ascii(bytes, 0, 6) === "GIF89a") return "gif";
  return null;
}
function jpegSize(bytes) {
  let at = 2;
  while (at + 4 <= bytes.length) {
    if (bytes[at] !== 255) return null;
    const marker = bytes[at + 1];
    if (marker === 255) {
      at += 1;
      continue;
    }
    if (marker === 216 || marker === 1 || marker >= 208 && marker <= 215) {
      at += 2;
      continue;
    }
    if (marker === 217 || marker === 218) return null;
    const length = be16(bytes, at + 2);
    if (length < 2) return null;
    const frame = marker >= 192 && marker <= 207 && marker !== 196 && marker !== 200 && marker !== 204;
    if (frame) return at + 9 <= bytes.length ? { width: be16(bytes, at + 7), height: be16(bytes, at + 5) } : null;
    at += 2 + length;
  }
  return null;
}
function webpSize(bytes) {
  if (bytes.length < 30) return null;
  const chunk = ascii(bytes, 12, 16);
  if (chunk === "VP8 ") {
    if (bytes[23] !== 157 || bytes[24] !== 1 || bytes[25] !== 42) return null;
    return { width: le16(bytes, 26) & 16383, height: le16(bytes, 28) & 16383 };
  }
  if (chunk === "VP8L") {
    if (bytes[20] !== 47) return null;
    return {
      width: 1 + ((bytes[22] & 63) << 8 | bytes[21]),
      height: 1 + ((bytes[24] & 15) << 10 | bytes[23] << 2 | (bytes[22] & 192) >> 6)
    };
  }
  if (chunk === "VP8X") return { width: 1 + le24(bytes, 24), height: 1 + le24(bytes, 27) };
  return null;
}
function pictureOf(bytes) {
  const ext = kindOf(bytes);
  if (!ext) return null;
  let size = null;
  if (ext === "png") size = bytes.length >= 24 && ascii(bytes, 12, 16) === "IHDR" ? { width: be32(bytes, 16), height: be32(bytes, 20) } : null;
  else if (ext === "gif") size = { width: le16(bytes, 6), height: le16(bytes, 8) };
  else if (ext === "webp") size = webpSize(bytes);
  else size = jpegSize(bytes);
  if (!size || !(size.width > 0) || !(size.height > 0)) return null;
  return { ext, type: ATTACHMENT_TYPES[ext], width: size.width, height: size.height };
}
function nameProblem(name) {
  if (typeof name !== "string" || !name.trim()) return "a picture's name is text";
  if (name.length > MAX_ATTACHMENT_NAME) return `a picture's name is at most ${MAX_ATTACHMENT_NAME} characters`;
  if (/[/\\]/.test(name) || /[\u0000-\u001f\u007f]/.test(name) || /^\.+$/.test(name.trim())) return "a picture's name is a plain file name, never a path";
  return null;
}
var listOf = (value) => Array.isArray(value) ? value.filter((one) => one && typeof one.file === "string") : [];
function attachmentsIn(comment) {
  const out = [];
  const add = (list, round, reply) => {
    for (const attachment of listOf(list)) out.push({ round, reply, attachment });
  };
  const replies = (holder) => [holder?.question?.reply?.attachments, holder?.reply?.attachments, holder?.answer?.reply?.attachments];
  const history = Array.isArray(comment?.history) ? comment.history : [];
  history.forEach((round, at) => {
    add(round?.attachments, at + 1, false);
    for (const list of replies(round)) add(list, at + 1, true);
  });
  add(comment?.attachments, history.length + 1, false);
  for (const list of replies(comment)) add(list, history.length + 1, true);
  return out;
}
function agentPicturesIn(comment) {
  const out = [];
  const add = (list) => out.push(...listOf(list));
  const box = (holder) => {
    add(holder?.pictures);
    for (const list of Array.isArray(holder?.optionPictures) ? holder.optionPictures : []) add(list);
  };
  for (const round of Array.isArray(comment?.history) ? comment.history : []) {
    box(round?.question);
    add(round?.answerPictures);
    for (const list of Array.isArray(round?.optionPictures) ? round.optionPictures : []) add(list);
  }
  box(comment?.question);
  box(comment?.answer);
  return out;
}
var attachmentFilesOf = (comment) => [...attachmentsIn(comment).map((one) => one.attachment), ...agentPicturesIn(comment)].map((one) => one.file);

// core/comment-file.mjs
import { AsyncLocalStorage } from "node:async_hooks";
import { execFile, spawn } from "node:child_process";
import { createHmac, randomBytes } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

// core/note-state.mjs
var isNote = (comment) => !comment?.kind || comment.kind === "note";
var handedOff = (comment) => comment?.handedOffAt !== null;
var offerOf = (comment) => {
  if (!isNote(comment) || comment?.removedAt) return null;
  if (comment?.question?.text && !comment.consumedAt) return { kind: "question", box: comment.question, waiting: !comment.question.reply };
  if (Array.isArray(comment?.answer?.options) && comment.answer.options.length > 0 && (comment.consumedAt || comment.answer.reply))
    return { kind: "answer", box: comment.answer, waiting: !comment.answer.reply };
  return null;
};
var replyOf = (comment) => offerOf(comment)?.box.reply ?? null;
var asking = (comment) => offerOf(comment)?.kind === "question" && offerOf(comment).waiting;
var QUESTION_KINDS = ["waits", "with-result"];
var BLOCKS_MAX = 160;
function questionKindProblem(kind, blocks) {
  if (kind === void 0) return null;
  if (!QUESTION_KINDS.includes(kind)) return `a question's kind is "waits" or "with-result", not ${JSON.stringify(kind)}`;
  if (kind === "waits") {
    const line = typeof blocks === "string" ? blocks.trim() : "";
    if (!line) return `a question that waits says in one line what it blocks ("blocks"): what its answer changes, in the reviewer's terms`;
    if (/[\r\n]/.test(line) || line.length > BLOCKS_MAX) return `"blocks" is one line of at most ${BLOCKS_MAX} characters`;
  } else if (blocks !== void 0) return '"blocks" goes only with a question that waits';
  return null;
}
var handOffOf = (comment) => comment?.handedOffAt === void 0 ? "before hand-offs were recorded" : comment.handedOffAt;
var askedThisHandOff = (comment) => comment?.askedFor !== void 0 && comment.askedFor !== null && comment.askedFor === handOffOf(comment);
var handOffKey = handOffOf;
var MAX_OPTIONS = Infinity;

// core/comment-file.mjs
var run = promisify(execFile);
var keyFile = () => path.join(
  path.dirname(process.env.CANVAS_ANSWERS_FILE ? path.resolve(process.env.CANVAS_ANSWERS_FILE) : path.join(os.homedir(), ".config", "design-canvas", "answers.json")),
  "parity-secret"
);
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
  }
  try {
    await fs.mkdir(path.dirname(keyFile()), { recursive: true, mode: 448 });
    await fs.writeFile(keyFile(), `${randomBytes(32).toString("hex")}
`, { mode: 384, flag: "wx" });
  } catch (error) {
    if (error?.code !== "EEXIST") return null;
  }
  try {
    return (await fs.readFile(keyFile(), "utf8")).trim() || null;
  } catch {
    return null;
  }
}
var signedBody = (file) => JSON.stringify([file.comments ?? [], file.waiting ?? null, file.maxId ?? 0, file.viewedAt ?? null]);
var signatureOf = (key, file) => createHmac("sha256", key).update(signedBody(file)).digest("hex");
var signedMark = (paths) => path.join(path.dirname(paths.json), `.${paths.slug}.signed`);
var recordsOf = (parsed) => ({
  comments: Array.isArray(parsed.comments) ? parsed.comments : [],
  waiting: parsed.waiting && typeof parsed.waiting === "object" ? parsed.waiting : null,
  maxId: typeof parsed.maxId === "number" ? parsed.maxId : 0,
  viewedAt: typeof parsed.viewedAt === "string" ? parsed.viewedAt : null
});
var historyName = (paths) => `${paths.slug}.json`;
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
var holdsReview = (records) => records.comments.length > 0 || Object.keys(records.waiting ?? {}).length > 0;
async function earlierVersion(paths, records) {
  const body = signedBody(records);
  try {
    const { stdout } = await run("git", ["-C", paths.history, "log", "--format=%H", "-n", "500", "--", historyName(paths)]);
    for (const commit of stdout.split("\n").filter(Boolean)) {
      try {
        const { stdout: text } = await run("git", ["-C", paths.history, "show", `${commit}:${historyName(paths)}`], { maxBuffer: 64 * 1024 * 1024 });
        if (signedBody(recordsOf(JSON.parse(text))) === body) return true;
      } catch {
      }
    }
  } catch {
  }
  return false;
}
async function integrityOf(paths, parsed) {
  const key = parsed && typeof parsed.sig === "string" ? await machineKey() : await existingKey();
  const last = await lastWritten(paths, key);
  if (parsed === null) return last && holdsReview(last) ? "missing" : "ok";
  const records = recordsOf(parsed);
  if (typeof parsed.sig === "string") {
    if (!key || signatureOf(key, records) !== parsed.sig) return "changed";
    if (last && signedBody(records) !== signedBody(last) && await earlierVersion(paths, records)) return "older";
    return "ok";
  }
  if (await fs.access(signedMark(paths)).then(() => true, () => false)) return "unsigned";
  return last ? "unsigned" : "legacy";
}
var INTEGRITY_REASON = {
  unsigned: "its signature is gone",
  changed: "it no longer matches its signature",
  older: "it is an earlier version, not the last one the canvas wrote",
  missing: "it was deleted, and its history holds the last version the canvas wrote"
};
function integrityProblem(file, slug) {
  if (!file || file.integrity === void 0 || file.integrity === "ok" || file.integrity === "legacy") return null;
  return `design-canvas/comments/${slug}.json was changed outside the canvas (${INTEGRITY_REASON[file.integrity] ?? INTEGRITY_REASON.changed}), so nothing acts on it. Only the canvas and the skill's own commands write the reviewer's comments. Put back the last version the canvas wrote with: node <skill>/tool/drain.mjs --canvas ${slug} --restore-signed`;
}
async function restoreSigned(paths) {
  return withCommentLock(paths, () => restoreSignedLocked(paths));
}
async function restoreSignedLocked(paths) {
  const name = historyName(paths);
  const shown = `design-canvas/comments/${name}`;
  const put = async (text) => {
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
    if (!await signedByCanvas(text)) continue;
    await put(text);
    return { line: `put back ${shown} as the canvas wrote it in ${commit.slice(0, 8)}` };
  }
  return { error: `no version of ${name} in the history carries this machine's signature, so nothing was put back` };
}
async function signedByCanvas(text) {
  try {
    const parsed = JSON.parse(text);
    const key = await machineKey();
    if (!key || typeof parsed.sig !== "string") return false;
    return signatureOf(key, recordsOf(parsed)) === parsed.sig;
  } catch {
    return false;
  }
}
var CONTRACT = [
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
  'A comment that asks a question is answered in the record, not in chat: PATCH { id, answer: "<the answer>" }',
  '(or `node <skill>/tool/drain.mjs --canvas <slug> --ids cN --answer "\u2026"`). The answer is drawn under the',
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
  '`waiting` is the reviewer\'s queue of screens to look at ("new" or "changed"), written by the capture.',
  "`viewedAt` is when the reviewer first opened this canvas: until then nothing is queued, and that visit empties `waiting`.",
  "Only the canvas and the skill's own commands write this file: `sig` is this machine's signature over the records, and a",
  "copy changed any other way is put back to the last version the canvas wrote at the next read."
].join(" ");
function commentPaths(canvasDir, slug) {
  return {
    slug,
    json: path.join(canvasDir, "comments", `${slug}.json`),
    images: path.join(canvasDir, "comments", slug),
    /* As written into a comment's `image`, repo-relative, for the agent to open. */
    imagesRel: `design-canvas/comments/${slug}`,
    history: path.join(canvasDir, "comments", ".history")
  };
}
var numberOf = (id) => {
  const n = /^c(\d+)$/.exec(String(id))?.[1];
  return n === void 0 ? 0 : Number.parseInt(n, 10);
};
function highestIdIn(comments) {
  return (comments ?? []).reduce((max, one) => Math.max(max, numberOf(one.id)), 0);
}
function nextCommentId(comments, floor = 0) {
  return `c${Math.max(highestIdIn(comments), floor) + 1}`;
}
async function readCommentFile(paths) {
  const file = await readAsIs(paths);
  if (file.integrity === void 0 || file.integrity === "ok" || file.integrity === "legacy") return file;
  const back = await restoreSigned(paths).catch((error) => ({ error: String(error?.message ?? error) }));
  if (!back.line) return file;
  const restored = await readAsIs(paths);
  if (restored.integrity !== "ok") return file;
  const line = `design-canvas/comments/${paths.slug}.json was changed outside the canvas (${INTEGRITY_REASON[file.integrity] ?? INTEGRITY_REASON.changed}), so the last version the canvas wrote was put back: ${back.line}`;
  console.error(`design-canvas: ${line}`);
  return { ...restored, restored: line };
}
async function readAsIs(paths) {
  let parsed;
  try {
    parsed = JSON.parse(await fs.readFile(paths.json, "utf8"));
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
    const integrity = await integrityOf(paths, null);
    return { contract: CONTRACT, updatedAt: (/* @__PURE__ */ new Date()).toISOString(), comments: [], ...integrity === "ok" ? {} : { integrity }, [READ_AS]: ABSENT };
  }
  const comments = Array.isArray(parsed.comments) ? parsed.comments : [];
  const maxId = Math.max(typeof parsed.maxId === "number" ? parsed.maxId : 0, highestIdIn(comments));
  return {
    contract: CONTRACT,
    updatedAt: parsed.updatedAt ?? (/* @__PURE__ */ new Date()).toISOString(),
    comments,
    ...parsed.waiting && typeof parsed.waiting === "object" ? { waiting: parsed.waiting } : {},
    ...maxId > 0 ? { maxId } : {},
    ...typeof parsed.viewedAt === "string" ? { viewedAt: parsed.viewedAt } : {},
    integrity: await integrityOf(paths, parsed),
    [READ_AS]: signedBody(recordsOf(parsed))
  };
}
var READ_AS = /* @__PURE__ */ Symbol.for("design-canvas.comment-file.read-as");
var ABSENT = "absent";
var StaleWrite = class extends Error {
};
var KeptComments = class extends Error {
  constructor(message, kept) {
    super(message);
    this.kept = kept;
  }
};
async function diskRecords(paths) {
  try {
    return recordsOf(JSON.parse(await fs.readFile(paths.json, "utf8")));
  } catch (error) {
    if (error?.code === "ENOENT") return null;
    throw error;
  }
}
function removalProblems(before, after, removes) {
  const staying = new Set(after.map((one) => one.id));
  const byReviewer = removes?.reviewer === true ? null : new Set(removes?.reviewer ?? []);
  const byRule = removes?.rule === true ? null : new Set(removes?.rule ?? []);
  return before.filter((one) => isNote(one) && !staying.has(one.id)).filter((one) => !(byReviewer === null || byReviewer.has(one.id))).filter((one) => !((byRule === null || byRule.has(one.id)) && !handedOff(one))).map((one) => one.id);
}
function dropsOrChanges(before, after) {
  const next = new Map(after.map((one) => [one.id, JSON.stringify(one)]));
  return before.some((one) => next.get(one.id) !== JSON.stringify(one));
}
async function writeCommentFile(paths, file, why = "update", { keepUpdatedAt = false, removes = null } = {}) {
  return withCommentLock(paths, async () => {
    const disk = await diskRecords(paths);
    const basis = file?.[READ_AS];
    if (basis !== void 0 && basis !== (disk ? signedBody(disk) : ABSENT))
      throw new StaleWrite(
        `design-canvas/comments/${paths.slug}.json was saved by another writer after this one read it, so this write was not made and nothing was lost: run the step again`
      );
    const comments = file.comments ?? [];
    if (disk) {
      const kept = removalProblems(disk.comments, comments, removes);
      if (kept.length > 0)
        throw new KeptComments(
          `this write would take ${kept.join(", ")} out of design-canvas/comments/${paths.slug}.json, but a Hand Off sent ${kept.length === 1 ? "it" : "them"} to Claude and the reviewer has not approved, dismissed or deleted ${kept.length === 1 ? "it" : "them"} on the canvas, so nothing was written and ${kept.length === 1 ? "it stays" : "they stay"}`,
          kept
        );
      if (dropsOrChanges(disk.comments, comments)) await commitHistory(paths, `as found, before: ${why}`);
    }
    const maxId = Math.max(typeof file.maxId === "number" ? file.maxId : 0, highestIdIn(comments));
    const waiting = file.waiting && Object.keys(file.waiting).length > 0 ? file.waiting : null;
    const out = {
      contract: CONTRACT,
      /* A write that changes no record (the contract text brought up to date) keeps the time the records last changed. */
      updatedAt: keepUpdatedAt && typeof file.updatedAt === "string" ? file.updatedAt : (/* @__PURE__ */ new Date()).toISOString(),
      comments,
      ...waiting ? { waiting } : {},
      ...maxId > 0 ? { maxId } : {},
      ...typeof file.viewedAt === "string" ? { viewedAt: file.viewedAt } : {}
    };
    const key = await machineKey();
    if (key) out.sig = signatureOf(key, { comments: out.comments, waiting: out.waiting ?? null, maxId: out.maxId ?? 0, viewedAt: out.viewedAt ?? null });
    await fs.mkdir(path.dirname(paths.json), { recursive: true });
    const temporary = path.join(path.dirname(paths.json), `.${paths.slug}.json.${process.pid}.${randomBytes(6).toString("hex")}.tmp`);
    try {
      await fs.writeFile(temporary, `${JSON.stringify(out, null, 2)}
`, "utf8");
      for (let attempt = 1; ; attempt += 1) {
        try {
          await fs.rename(temporary, paths.json);
          break;
        } catch (error) {
          if (attempt >= 5 || !["EPERM", "EBUSY", "EACCES"].includes(error?.code)) throw error;
          await new Promise((resolve2) => setTimeout(resolve2, 50 * attempt));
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
var LOCK_STALE_MS = 3e4;
var LOCK_WAIT_MS = 15e3;
var heldLocks = new AsyncLocalStorage();
var lockFile = (paths) => path.join(path.dirname(paths.json), `.${paths.slug}.lock`);
var pause = (ms) => new Promise((resolve2) => setTimeout(resolve2, ms));
async function lockAbandoned(file) {
  try {
    const [text, stat] = await Promise.all([fs.readFile(file, "utf8"), fs.stat(file)]);
    if (Date.now() - stat.mtimeMs > LOCK_STALE_MS) return true;
    let owner;
    try {
      owner = JSON.parse(text);
    } catch {
      return Date.now() - stat.mtimeMs > 2e3;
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
async function withCommentLock(paths, job) {
  const file = lockFile(paths);
  const held = heldLocks.getStore();
  if (held?.has(file)) return job();
  await fs.mkdir(path.dirname(file), { recursive: true });
  const started = Date.now();
  for (; ; ) {
    try {
      const handle = await fs.open(file, "wx");
      try {
        await handle.writeFile(JSON.stringify({ pid: process.pid, at: (/* @__PURE__ */ new Date()).toISOString() }));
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
          `design-canvas/comments/${paths.slug}.json is being saved by another process (it holds design-canvas/comments/.${paths.slug}.lock), so this write waited ${Math.round(LOCK_WAIT_MS / 1e3)} seconds and was not made: run it again`
        );
      await pause(15 + Math.floor(Math.random() * 20));
    }
  }
  try {
    return await heldLocks.run(/* @__PURE__ */ new Set([...held ?? [], file]), job);
  } finally {
    await fs.rm(file, { force: true });
  }
}
async function openHistory(dir) {
  try {
    await fs.mkdir(dir, { recursive: true });
    try {
      await fs.access(path.join(dir, ".git"));
    } catch {
      await run("git", ["-C", dir, "init", "--quiet"]);
      await fs.access(path.join(dir, ".git"));
      await run("git", ["--git-dir", path.join(dir, ".git"), "config", "user.email", "design-canvas@localhost"]);
      await run("git", ["--git-dir", path.join(dir, ".git"), "config", "user.name", "design canvas"]);
    }
    return true;
  } catch {
    return false;
  }
}
async function commitHistory(paths, why) {
  if (!await openHistory(paths.history)) return;
  const name = `${paths.slug}.json`;
  return withCommentLock(paths, async () => {
    for (let attempt = 1; attempt <= 10; attempt += 1) {
      try {
        await fs.copyFile(paths.json, path.join(paths.history, name));
        await run("git", ["-C", paths.history, "add", "--", name]);
        await run("git", ["-C", paths.history, "commit", "--quiet", "-m", `${paths.slug}: ${why}`, "--", name]);
        return;
      } catch (error) {
        const said = `${error?.stderr ?? ""}${error?.stdout ?? ""}`;
        if (!/index\.lock|could not lock|unable to create|cannot lock/i.test(said)) return;
        await pause(30 * attempt);
      }
    }
  });
}
var keptPicturesDir = (paths) => path.join(paths.history, "pictures", paths.slug);
var picturesOf = (id) => new RegExp(`^${id}(?:-a\\d+)?\\.(?:png|jpg|webp|gif)$`);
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
var keepPictures = (paths, ids) => movePictures(paths.images, keptPicturesDir(paths), ids);
var putPicturesBack = (paths, ids) => movePictures(keptPicturesDir(paths), paths.images, ids);
function catFiles(dir, specs) {
  return new Promise((resolve2) => {
    if (specs.length === 0) return resolve2([]);
    let child;
    try {
      child = spawn("git", ["-C", dir, "cat-file", "--batch"], { stdio: ["pipe", "pipe", "ignore"] });
    } catch {
      return resolve2(specs.map(() => null));
    }
    const chunks = [];
    child.stdout.on("data", (chunk) => chunks.push(chunk));
    child.on("error", () => resolve2(specs.map(() => null)));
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
        if (size === void 0) {
          out.push(null);
          continue;
        }
        out.push(all.subarray(at, at + Number(size)).toString("utf8"));
        at += Number(size) + 1;
      }
      resolve2(out);
    });
    child.stdin.on("error", () => void 0);
    child.stdin.end(`${specs.join("\n")}
`);
  });
}
async function historyVersions(paths) {
  const name = historyName(paths);
  let log = "";
  try {
    ({ stdout: log } = await run("git", ["-C", paths.history, "log", "--format=%H%x09%cI%x09%s", "--", name], { maxBuffer: 64 * 1024 * 1024 }));
  } catch {
    return [];
  }
  const entries = log.split("\n").filter(Boolean).map((line) => {
    const [hash, at, ...rest] = line.split("	");
    return { hash, at, why: rest.join("	") };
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
function causeOf(left, id, slug, record) {
  if (!left) return { kind: "unrecorded", text: "it is missing from the file, and no write the history recorded took it out" };
  const why = left.why.startsWith(`${slug}: `) ? left.why.slice(slug.length + 2) : left.why;
  const approved = /^approved (.+)$/.exec(why)?.[1];
  if (approved && approved.split(/,\s*/).includes(id)) return { kind: "reviewer", text: "the reviewer approved or deleted it on the canvas" };
  if (/^cleared all\b/.test(why))
    return { kind: "clear-all", text: handedOff(record) ? "Clear All on the canvas took it out, from before Clear All kept sent comments" : "Clear All on the canvas took it out before it was sent" };
  if (/capture swept/.test(why)) return { kind: "rule", text: "a capture took it out with the screen it pointed at" };
  return { kind: "write", text: `the write "${why}" took it out` };
}
async function lostComments(paths, current = null) {
  const now = current ?? (await diskRecords(paths))?.comments ?? [];
  const inFile = new Set(now.map((one) => one.id));
  const last = /* @__PURE__ */ new Map();
  const left = /* @__PURE__ */ new Map();
  for (const version of (await historyVersions(paths)).reverse()) {
    const here = new Set(version.comments.map((one) => one.id));
    for (const one of version.comments) {
      last.set(one.id, { record: one, hash: version.hash });
      left.delete(one.id);
    }
    for (const id of last.keys()) if (!here.has(id) && !left.has(id)) left.set(id, version);
  }
  return [...last].filter(([id, one]) => !inFile.has(id) && isNote(one.record)).map(([id, one]) => {
    const gone = left.get(id) ?? null;
    return { id, record: one.record, keptIn: one.hash, left: gone && { hash: gone.hash, at: gone.at, why: gone.why }, cause: causeOf(gone, id, paths.slug, one.record) };
  }).sort((a, b) => Number(a.id.slice(1)) - Number(b.id.slice(1)));
}
function insertById(comments, records) {
  const out = [...comments];
  for (const one of records) {
    const n = Number(String(one.id).slice(1));
    const at = out.findIndex((other) => Number(String(other.id).slice(1)) > n);
    if (at < 0) out.push(one);
    else out.splice(at, 0, one);
  }
  return out;
}

// core/types.ts
var CANVAS_STATE_PARAM = "canvas";
var CANVAS_DEVICES = ["desktop", "tablet", "phone"];
var DEFAULT_DEVICE = "desktop";
var TABLET_VIEWPORT = { w: 1024, h: 768 };
function screenUrl(route, state) {
  if (!route) return null;
  if (!state) return route;
  const separator = route.includes("?") ? "&" : "?";
  return `${route}${separator}${CANVAS_STATE_PARAM}=${encodeURIComponent(state)}`;
}
function isJourney(flow) {
  return !flow.groupedOnly && !flow.reference && (flow.edges ?? []).length > 0;
}
var DESIGN_SYSTEM_SLUG = "design-system";
var CANVAS_SLUG = /^[a-z0-9][a-z0-9-]*$/;
function canvasHidden() {
  try {
    return process.env.NODE_ENV === "production" && process.env.NEXT_PUBLIC_CANVAS_PINS !== "1";
  } catch {
    return true;
  }
}
function viewportFor(screen, declaration) {
  if (screen.viewport) return screen.viewport;
  const device = screen.device ?? DEFAULT_DEVICE;
  return declaration.devices?.[device] ?? (device === "tablet" ? TABLET_VIEWPORT : declaration.viewport);
}
function allScreens(declaration) {
  return [
    ...declaration.flows.flatMap(
      (flow) => flow.screens.map((screen) => ({
        screen,
        groupId: flow.id,
        groupTitle: flow.title,
        ...screen.app ?? flow.app ? { app: screen.app ?? flow.app } : {},
        /* "flow" is drawn by both permanent views, "kinds" only by the grouped one, "flowOnly" only by
           the flows, and "explain" only by the flows with no capture behind it. See `isJourney` and
           `groupedOnly` on the flow, and `flowOnly` and `explain` on the screen. */
        view: flow.reference ? "reference" : screen.explain ? "explain" : !isJourney(flow) ? "kinds" : screen.flowOnly ? "flowOnly" : "flow"
      }))
    ),
    ...(declaration.explorations ?? []).flatMap(
      (exploration) => exploration.screens.map((screen) => ({
        screen,
        groupId: exploration.id,
        groupTitle: exploration.title,
        view: "exploration",
        question: exploration.question ?? exploration.id
      }))
    )
  ];
}

// core/system-id.mjs
var SYSTEM_SCREEN = "system:";
var systemSetOf = (screenId) => typeof screenId === "string" && screenId.startsWith(SYSTEM_SCREEN) ? screenId.slice(SYSTEM_SCREEN.length) : null;
var CLEANUP_SCREEN = "cleanup:";
var cleanupItemOf = (screenId) => typeof screenId === "string" && screenId.startsWith(CLEANUP_SCREEN) ? screenId.slice(CLEANUP_SCREEN.length) : null;

// core/variants.ts
var CANVAS_VARIANT_PARAM = "variant";
var MAX_VARIANTS = 12;
var VARIANT_NAME = /^[a-z0-9][a-z0-9-]*$/;
function variantNames(spec, id) {
  if (typeof spec === "number") {
    if (!Number.isInteger(spec) || spec < 2 || spec > MAX_VARIANTS)
      throw new Error(`screen "${id}": variants as a count must be a whole number from 2 to ${MAX_VARIANTS}, got ${spec}`);
    return Array.from({ length: spec }, (_, at) => String(at + 1));
  }
  if (!Array.isArray(spec))
    throw new Error(`screen "${id}": variants must be a list of names or a count, like ["a", "b", "c"] or 4`);
  if (spec.length < 2 || spec.length > MAX_VARIANTS)
    throw new Error(`screen "${id}": variants must hold from 2 to ${MAX_VARIANTS} names (one variant is just a screen), got ${spec.length}`);
  const seen = /* @__PURE__ */ new Set();
  for (const name of spec) {
    if (typeof name !== "string" || !VARIANT_NAME.test(name))
      throw new Error(`screen "${id}": the variant ${JSON.stringify(name)} is not a lowercase word of letters, digits and dashes (it is part of the frame's id and of its URL)`);
    if (seen.has(name)) throw new Error(`screen "${id}": the variant "${name}" is listed twice`);
    seen.add(name);
  }
  return [...spec];
}
function variantRoute(route, name) {
  return `${route}${route.includes("?") ? "&" : "?"}${CANVAS_VARIANT_PARAM}=${encodeURIComponent(name)}`;
}
function labelPiece(name) {
  return name.split("-").map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join(" ");
}
var fill = (text, name) => text.split("{variant}").join(name);
function expandScreen(screen) {
  const id = screen.id;
  const names = variantNames(screen.variants, id);
  if (!screen.route || screen.explain)
    throw new Error(`screen "${id}": variants need a route of the app (an explanation frame has nothing to pass ?${CANVAS_VARIANT_PARAM}= to)`);
  if (new RegExp(`[?&]${CANVAS_VARIANT_PARAM}=`).test(screen.route))
    throw new Error(`screen "${id}": its route already carries ?${CANVAS_VARIANT_PARAM}=, and the variants add it: drop it from the route`);
  if (screen.twin)
    throw new Error(`screen "${id}": a variants screen cannot declare a twin (one twin cannot answer ${names.length} frames): declare the twin on the frame it belongs to`);
  const rest = { ...screen };
  delete rest.variants;
  return names.map((name) => {
    const claim = (value) => value === void 0 ? void 0 : Array.isArray(value) ? value.map((one) => fill(one, name)) : fill(value, name);
    return {
      ...rest,
      id: `${id}-${name}`,
      label: `${screen.label} ${labelPiece(name)}`,
      route: variantRoute(screen.route, name),
      ...screen.expect === void 0 ? {} : { expect: claim(screen.expect) },
      ...screen.expectMissing === void 0 ? {} : { expectMissing: claim(screen.expectMissing) },
      ...screen.expectSelector === void 0 ? {} : { expectSelector: fill(screen.expectSelector, name) },
      variantOf: id,
      variant: name
    };
  });
}
function expandVariants(declaration) {
  const groups = [...declaration.flows, ...declaration.explorations ?? []];
  if (!groups.some((group) => group.screens.some((screen) => screen.variants !== void 0))) return declaration;
  const problems = [];
  const expandAll = (screens) => screens.flatMap((screen) => {
    if (screen.variants === void 0) return [screen];
    try {
      return expandScreen(screen);
    } catch (error) {
      problems.push(String(error.message));
      return [screen];
    }
  });
  const flows = declaration.flows.map((flow) => ({ ...flow, screens: expandAll(flow.screens) }));
  const explorations = declaration.explorations?.map((one) => ({ ...one, screens: expandAll(one.screens) }));
  if (problems.length > 0) throw new Error(`${problems.length} screen(s) declare variants that cannot expand: ${problems.join("; ")}`);
  return { ...declaration, flows, ...explorations ? { explorations } : {} };
}

// core/handoff.ts
var isNote2 = (one) => !one.kind || one.kind === "note";
var CANVAS_REQUESTS = [
  "build-design-system",
  "run-cleanup",
  "capture-device",
  "capture-screens",
  "build-user-flows",
  "explore-options",
  "build-device-options",
  "add-original"
];
var SYSTEM_REQUESTS = ["build-design-system", "run-cleanup"];
var MAX_FRAME = 200;
var frameOf = (declaration, frame) => allScreens(expandVariants(declaration)).find((one) => one.screen.id === frame);
function requestProblem(body, declaration) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return "a request is { id, device } and, for an original, its frame";
  const record = body;
  const extra = Object.keys(record).filter((key) => !["id", "device", "frame"].includes(key));
  if (extra.length > 0) return `a request carries only its id, device and frame, not ${extra.join(", ")}`;
  const { id, device, frame } = record;
  if (typeof id !== "string" || !CANVAS_REQUESTS.includes(id)) return "the request is not one the canvas offers";
  if (typeof device !== "string" || !CANVAS_DEVICES.includes(device)) return "the device is desktop, tablet or phone";
  if (id === "add-original" ? typeof frame !== "string" || !frame || frame.length > MAX_FRAME || /[\r\n]/.test(frame) : frame !== void 0)
    return id === "add-original" ? "an original is asked for one frame of the canvas" : "only an original names a frame";
  if (!declaration) return "there is no such canvas";
  const system = SYSTEM_REQUESTS.includes(id);
  if (system !== Boolean(declaration.system))
    return system ? "the Design System is asked for on its own canvas" : "the Design System canvas offers only its own requests";
  if (system && device !== "desktop") return "the Design System's parts are photographed on the desktop";
  const exploring = (declaration.explorations ?? []).length > 0;
  if (id === "explore-options" && exploring) return "this canvas has an exploration already";
  if (id === "build-device-options" && !exploring) return "this canvas has no exploration";
  if ((id === "capture-screens" || id === "build-user-flows") && exploring) return "this canvas holds design options only";
  if (id === "add-original") {
    const found = frameOf(declaration, frame);
    if (!found || found.view === "reference" || found.view === "explain" || found.screen.context)
      return "that frame is not one of this canvas's screens";
    const original = found.screen.redesigns;
    if (typeof original === "string" && declaration.flows.some((flow) => flow.screens.some((one) => one.id === original)))
      return "that frame has its original already";
  }
  return null;
}
function offeredIn(comment) {
  return offerOf(comment)?.box ?? null;
}
function replyProblem(comment, body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return "an answer is { option?, text? }";
  const record = body;
  const extra = Object.keys(record).filter((key) => !["option", "text", "attachments", "fromChat"].includes(key));
  if (extra.length > 0) return `an answer carries only the option and the words, not ${extra.join(", ")}`;
  if (record.attachments !== void 0 && !Array.isArray(record.attachments)) return "an answer's pictures are a list";
  if (record.fromChat !== void 0 && record.fromChat !== true) return "fromChat is true or absent";
  if (record.fromChat === true && !(comment && offerOf(comment)?.kind === "question" && offerOf(comment)?.waiting)) return "an answer from the chat goes only to a question still waiting for one";
  if (!comment || !isNote2(comment)) return "there is no such note";
  const offered = offeredIn(comment);
  if (!offered) return "this note's box asks nothing to answer";
  const { option, text } = record;
  if (option !== void 0 && option !== null && (!Number.isInteger(option) || option < 1 || option > (offered.options?.length ?? 0)))
    return "the option is not one the box offers";
  if (text !== void 0 && text !== null && typeof text !== "string") return "the words are text";
  if (typeof text === "string" && text.length > 1e4) return "the words are too long";
  const words = typeof text === "string" ? text.trim() : "";
  if ((option === void 0 || option === null) && !words) return "pick an option or write an answer";
  return null;
}

// core/comments-route.ts
function slugOf(request) {
  const raw = new URL(request.url).searchParams.get("canvas");
  if (!raw) return "main";
  return CANVAS_SLUG.test(raw) ? raw : null;
}
var inCwd = () => path2.join(process.cwd(), "design-canvas");
function contextOf(options = {}) {
  return {
    canvasDir: options.canvasDir ?? inCwd,
    hidden: options.hidden ?? canvasHidden,
    canvases: options.canvases,
    shown: options.shown
  };
}
var pathsFor = (context, slug) => commentPaths(context.canvasDir(), slug);
var VERDICT_NOTE = {
  like: "Liked. This is the pick: refine it with the comments, and drop the options not liked in this panel.",
  dislike: "Disliked. Drop this option."
};
var CLEANUP_VERDICT_NOTE = {
  like: "Liked. Apply this item's suggestion, then run components.mjs audit so it leaves the Cleanup tab.",
  dislike: "Disliked. Keep it as it is: record that with components.mjs audit --keep <the item id>, so it is never offered again."
};
function withVerdict(comments, verdict) {
  const kept = comments.filter(
    (one) => !(one.screenId === verdict.screenId && (one.kind === "like" || one.kind === "dislike"))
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
      handedOffAt: null
    }
  ];
}
function firstVisit(file, at) {
  return file.viewedAt ? null : { ...file, viewedAt: at, waiting: {} };
}
var MACHINE_HEADER = "x-design-canvas-machine";
var VIEW_HEADER = "x-design-canvas-view";
function machineVisit(request) {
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
    }
  }
  return null;
}
var queue = Promise.resolve();
function serialized(job) {
  const next = queue.then(job, job);
  queue = next.catch(() => void 0);
  return next;
}
var UnknownIds = class extends Error {
  constructor(missing) {
    super(`unknown comment ids: ${missing.join(", ")}`);
    this.missing = missing;
  }
  missing;
};
var NoSuchRound = class extends Error {
  constructor(id, round) {
    super(`${id} has no round ${round}`);
    this.id = id;
    this.round = round;
  }
  id;
  round;
};
var ChangedFile = class extends Error {
};
var Refused = class extends Error {
};
var optionsOf = (value) => {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_OPTIONS) return null;
  const out = value.map((one) => typeof one === "string" ? one.trim() : "");
  return out.every((one) => one.length > 0 && one.length <= 1e4) ? out : null;
};
async function readTrusted(paths) {
  const file = await readCommentFile(paths);
  const problem = integrityProblem(file, paths.slug);
  if (problem) throw new ChangedFile(problem);
  return file;
}
function mutate(paths, change, why, removes = null) {
  return serialized(() => withCommentLock(paths, async () => {
    const before = await readTrusted(paths);
    const next = await change(before);
    let written;
    try {
      written = await writeCommentFile(paths, next, why, { removes });
    } catch (error) {
      await dropUnattached(paths, next.comments, before.comments);
      throw error;
    }
    await dropUnattached(paths, before.comments, written.comments);
    return written;
  }));
}
var fromCanvasPage = (request) => request.headers.get("sec-fetch-site") === "same-origin";
var pageOnly = () => Response.json(
  { error: "only the reviewer makes this change, on the canvas page: a tool marks comments done (drain.mjs --ids) or answers a question (--answer-file)" },
  { status: 403 }
);
var ID = /^c\d+$/;
function imagePath(paths, id) {
  if (!ID.test(id)) return null;
  const root = path2.resolve(paths.images);
  const file = path2.resolve(root, `${id}.png`);
  return file.startsWith(`${root}${path2.sep}`) ? file : null;
}
async function dropSpentVerdicts(paths, comments) {
  const spent = comments.filter(
    (one) => Boolean(one.kind) && one.kind !== "note" && Boolean(one.consumedAt)
  );
  if (spent.length === 0) return comments;
  await Promise.all(
    spent.map((one) => imagePath(paths, one.id)).filter((file) => Boolean(file)).map((file) => fs2.rm(file, { force: true }))
  );
  const gone = new Set(spent.map((one) => one.id));
  return comments.filter((one) => !gone.has(one.id));
}
var PNG_URL = "data:image/png;base64,";
var MAX_IMAGE = 8 * 1024 * 1024;
function tooLarge(image) {
  if (typeof image !== "string") return false;
  const base64 = image.startsWith(PNG_URL) ? image.slice(PNG_URL.length) : image;
  const padding = base64.endsWith("==") ? 2 : base64.endsWith("=") ? 1 : 0;
  return Math.floor(base64.length * 3 / 4) - padding > MAX_IMAGE;
}
var imageTooLarge = () => Response.json({ error: "the picture is too large" }, { status: 413 });
async function writeImage(paths, id, dataUrl) {
  if (!dataUrl.startsWith(PNG_URL)) return null;
  const base64 = dataUrl.slice(PNG_URL.length);
  if (!base64) return null;
  const file = imagePath(paths, id);
  if (!file) return null;
  const bytes = Buffer.from(base64, "base64");
  if (bytes.length > MAX_IMAGE) return null;
  await fs2.mkdir(paths.images, { recursive: true });
  await fs2.writeFile(file, bytes);
  return `${paths.imagesRel}/${id}.png`;
}
var PENDING = PENDING_FOLDER;
var TOKEN = /^[0-9a-f]{32}$/;
var PENDING_FILE = /^([0-9a-f]{32})\.(png|jpg|webp|gif)$/;
var PENDING_MS = 60 * 60 * 1e3;
var pendingDir = (paths) => path2.join(paths.images, PENDING);
function attachmentsProblem(list, keep) {
  if (!Array.isArray(list)) return "attachments is a list of pictures";
  for (const one of list) {
    if (!one || typeof one !== "object" || Array.isArray(one)) return "a picture is { token, name }";
    const keys = Object.keys(one);
    const record = one;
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
function stagedTokens(list) {
  return Array.isArray(list) ? list.flatMap((one) => one && typeof one === "object" && typeof one.token === "string" && TOKEN.test(one.token) ? [one.token] : []) : [];
}
function pendingFile(paths, token) {
  let names;
  try {
    names = readdirSync(pendingDir(paths));
  } catch {
    return null;
  }
  for (const name of names) {
    const found = PENDING_FILE.exec(name);
    if (found && found[1] === token) return { file: path2.join(pendingDir(paths), name), ext: found[2] };
  }
  return null;
}
async function discardPending(paths, tokens) {
  for (const token of tokens) {
    const found = pendingFile(paths, token);
    if (found) await fs2.rm(found.file, { force: true });
  }
}
async function discardPendingExcept(paths, keep) {
  let names;
  try {
    names = readdirSync(pendingDir(paths));
  } catch {
    return;
  }
  for (const name of names) {
    const found = PENDING_FILE.exec(name);
    if (found && !keep.has(found[1])) await fs2.rm(path2.join(pendingDir(paths), name), { force: true });
  }
}
async function sweepPending(paths) {
  let names;
  try {
    names = readdirSync(pendingDir(paths));
  } catch {
    return;
  }
  for (const name of names) {
    const file = path2.join(pendingDir(paths), name);
    try {
      if (Date.now() - statSync(file).mtimeMs > PENDING_MS) await fs2.rm(file, { force: true });
    } catch {
    }
  }
}
var tooLargeAttachment = () => Response.json({ error: "the picture is too large (50 MB at most)" }, { status: 413 });
var notAPicture = () => Response.json({ error: "only pictures can be attached: a PNG, JPEG, WebP or GIF, read from the file's own bytes" }, { status: 415 });
async function stagePicture(paths, request) {
  if (!/^application\/octet-stream\b/i.test(request.headers.get("content-type") ?? ""))
    return Response.json({ error: "a picture is staged as its own bytes, application/octet-stream" }, { status: 415 });
  if (Number(request.headers.get("content-length") ?? 0) > MAX_ATTACHMENT_BYTES) return tooLargeAttachment();
  const bytes = Buffer.from(await request.arrayBuffer());
  if (bytes.length > MAX_ATTACHMENT_BYTES) return tooLargeAttachment();
  const picture = pictureOf(new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.length));
  if (!picture) return notAPicture();
  await sweepPending(paths);
  await fs2.mkdir(pendingDir(paths), { recursive: true });
  const token = randomBytes2(16).toString("hex");
  await fs2.writeFile(path2.join(pendingDir(paths), `${token}.${picture.ext}`), bytes);
  return Response.json({ token, width: picture.width, height: picture.height, bytes: bytes.length, kind: picture.ext });
}
var usedNumber = (comment) => Math.max(0, ...attachmentFilesOf(comment).map((file) => Number(ATTACHMENT_FILE.exec(path2.basename(file))?.[2] ?? 0)));
async function placeAttachments(paths, id, list, kept, used) {
  const moved = [];
  const out = [];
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
      const bytes = await fs2.readFile(staged.file);
      const picture = pictureOf(new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.length));
      if (!picture) throw new Refused("only pictures can be attached");
      number += 1;
      const name = `${id}-a${number}.${picture.ext}`;
      const target = path2.join(paths.images, name);
      await fs2.rename(staged.file, target);
      moved.push(target);
      out.push({ file: `${paths.imagesRel}/${name}`, name: one.name.trim(), width: picture.width, height: picture.height, bytes: bytes.length });
    }
  } catch (error) {
    await Promise.all(moved.map((file) => fs2.rm(file, { force: true })));
    throw error;
  }
  return out;
}
function agentPicturesProblem(pictures, optionPictures, options) {
  if (pictures !== void 0) {
    const problem = attachmentsProblem(pictures, false);
    if (problem) return problem;
  }
  if (optionPictures === void 0) return null;
  if (!options) return "an option's pictures go with its options";
  if (!Array.isArray(optionPictures) || optionPictures.length !== options.length) return "optionPictures holds one list of pictures per option, in their order";
  for (const list of optionPictures) {
    const problem = attachmentsProblem(list, false);
    if (problem) return problem;
  }
  return null;
}
async function placeAgentPictures(paths, comment, pictures, optionPictures) {
  let used = usedNumber(comment);
  const placed = [];
  const place = async (list) => {
    if (!Array.isArray(list) || list.length === 0) return [];
    const out = await placeAttachments(paths, comment.id, list, [], used);
    used += out.length;
    placed.push(...out);
    return out;
  };
  try {
    const words = await place(pictures);
    const each = [];
    for (const list of Array.isArray(optionPictures) ? optionPictures : []) each.push(await place(list));
    return { ...words.length > 0 ? { pictures: words } : {}, ...each.some((list) => list.length > 0) ? { optionPictures: each } : {} };
  } catch (error) {
    await Promise.all(placed.map((one) => fs2.rm(path2.join(paths.images, path2.basename(one.file)), { force: true })));
    throw error;
  }
}
function attachedPath(paths, id, file) {
  const name = path2.basename(file);
  const found = ATTACHMENT_FILE.exec(name);
  if (!found || found[1] !== id || file !== `${paths.imagesRel}/${name}`) return null;
  return path2.join(paths.images, name);
}
async function dropUnattached(paths, before, after) {
  const still = new Map(after.map((one) => [one.id, new Set(attachmentFilesOf(one))]));
  for (const one of before) {
    for (const file of attachmentFilesOf(one)) {
      if (still.get(one.id)?.has(file)) continue;
      const found = attachedPath(paths, one.id, file);
      if (found) await fs2.rm(found, { force: true });
    }
  }
}
async function dropAttachedFiles(paths, ids) {
  let names;
  try {
    names = readdirSync(paths.images);
  } catch {
    return;
  }
  const gone = new Set(ids);
  for (const name of names) {
    const found = ATTACHMENT_FILE.exec(name);
    if (found && gone.has(found[1])) await fs2.rm(path2.join(paths.images, name), { force: true });
  }
}
var stagedBy = /* @__PURE__ */ new WeakMap();
var readJson = (file) => {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
};
function refusal(request, { write, configured = null }) {
  const hostOf = (value) => {
    if (!value) return null;
    try {
      return new URL(value.includes("://") ? value : `http://${value}`).host.toLowerCase();
    } catch {
      return null;
    }
  };
  const nameOf = (host2) => new URL(`http://${host2}`).hostname;
  const host = hostOf(request.headers.get("host") ?? new URL(request.url).host);
  const allowed = (one) => {
    const name = nameOf(one);
    return name === "localhost" || name.endsWith(".localhost") || /^127(?:\.\d{1,3}){3}$/.test(name) || name === "[::1]" || configured !== null && name === configured.toLowerCase();
  };
  if (!host || !allowed(host)) return "this canvas answers only on this machine's own address or the project's appUrl";
  if (!write) return null;
  const site = request.headers.get("sec-fetch-site");
  if (site && site !== "same-origin" && site !== "none") return "a write from another site is refused: comments come from the canvas page or a tool";
  const origin = request.headers.get("origin");
  if (origin !== null && hostOf(origin) !== host) return "a write from another site is refused: comments come from the canvas page or a tool";
  return null;
}
function configuredHost(canvasDir) {
  const settings = readJson(path2.join(canvasDir, "settings.json"));
  if (typeof settings?.appUrl !== "string") return null;
  try {
    return new URL(settings.appUrl).hostname;
  } catch {
    return null;
  }
}
function guard(request, write, { canvasDir = inCwd() } = {}) {
  const why = refusal(request, { write, configured: configuredHost(canvasDir) });
  return why ? Response.json({ error: why }, { status: 403 }) : null;
}
var MAX_BODY = 25 * 1024 * 1024;
var MAX_NOTE = 1e4;
async function jsonBody(request) {
  if (!/^application\/json\b/i.test(request.headers.get("content-type") ?? ""))
    return Response.json({ error: "the body must be application/json" }, { status: 415 });
  const length = Number(request.headers.get("content-length") ?? 0);
  if (length > MAX_BODY) return Response.json({ error: "the body is too large" }, { status: 413 });
  const text = await request.text();
  if (text.length > MAX_BODY) return Response.json({ error: "the body is too large" }, { status: 413 });
  try {
    return JSON.parse(text);
  } catch {
    return Response.json({ error: "the body is not JSON" }, { status: 400 });
  }
}
var isRegion = (region) => Boolean(region) && typeof region === "object" && ["xPct", "yPct", "wPct", "hPct"].every((key) => Number.isFinite(region[key]));
function capturedSet(canvasDir, set) {
  const manifest2 = readJson(path2.join(canvasDir, "shots", "_system", "manifest.json"));
  return Array.isArray(manifest2?.sets) && manifest2.sets.some((one) => one?.id === set);
}
function cleanupItem(canvasDir, id) {
  const file = readJson(path2.join(canvasDir, "generated", "cleanup.json"));
  return Array.isArray(file?.items) && file.items.some((one) => one?.id === id);
}
function capturedFrames(canvasDir, slug) {
  const manifest2 = readJson(path2.join(canvasDir, "shots", slug, "manifest.json"));
  if (!manifest2 || !Array.isArray(manifest2.shots)) return null;
  return new Set(manifest2.shots.map((shot) => shot?.screenId).filter((id) => typeof id === "string"));
}
function canHandOff(canvasDir, slug) {
  if (capturedFrames(canvasDir, slug) !== null) return true;
  return slug === DESIGN_SYSTEM_SLUG && Array.isArray(readJson(path2.join(canvasDir, "shots", "_system", "manifest.json"))?.sets);
}
async function stampHandedOff(paths) {
  const at = (/* @__PURE__ */ new Date()).toISOString();
  let carried = [];
  await mutate(
    paths,
    (file) => {
      carried = file.comments.filter((one) => !one.consumedAt && !handedOff(one)).map((one) => one.id);
      return carried.length === 0 ? file : { ...file, comments: file.comments.map((one) => carried.includes(one.id) ? { ...one, handedOffAt: at } : one) };
    },
    "handed off"
  );
  return at;
}
var MAX_HANDOFF_SLUG = 64;
function writeHandoff(canvasDir, slug) {
  return serialized(async () => {
    const dir = path2.join(canvasDir, "rounds", slug);
    await fs2.mkdir(dir, { recursive: true });
    const at = (/* @__PURE__ */ new Date()).toISOString();
    const file = path2.join(dir, "handoff.json");
    const temporary = `${file}.${process.pid}.${randomBytes2(6).toString("hex")}.tmp`;
    await fs2.writeFile(temporary, `${JSON.stringify({ at }, null, 2)}
`);
    await fs2.rename(temporary, file);
    return at;
  });
}
var LISTENING = /^listening-(\d+)\.json$/;
var LISTENING_FRESH_MS = 5e3;
var REFRESH_GRACE_MS = 1500;
function beingWorked(dir) {
  return sessionRuns(readJson(path2.join(dir, "handoff-taken.json"))) || takenRequests(dir).some((one) => one.runs) || takenReplies(dir).some((one) => one.runs);
}
var REPLY_MARKER = /^reply-(c\d+)\.json(\.\d+\.[0-9a-f]+\.claim)?$/;
var TAKEN_REPLY = /^taken-reply-(c\d+)\.json$/;
function takenReplies(dir) {
  let names;
  try {
    names = readdirSync(dir);
  } catch {
    return [];
  }
  return names.flatMap((name) => {
    const found = TAKEN_REPLY.exec(name);
    if (!found) return [];
    const record = readJson(path2.join(dir, name));
    return [{ id: found[1], at: typeof record?.at === "string" ? record.at : null, runs: sessionRuns(record) }];
  });
}
function waitingReplies(dir) {
  let names;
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
function writeReplyMarker(canvasDir, slug, id, at) {
  return serialized(async () => {
    const dir = path2.join(canvasDir, "rounds", slug);
    await fs2.mkdir(dir, { recursive: true });
    const file = path2.join(dir, `reply-${id}.json`);
    const temporary = `${file}.${process.pid}.${randomBytes2(6).toString("hex")}.tmp`;
    await fs2.writeFile(temporary, `${JSON.stringify({ at, id }, null, 2)}
`);
    await fs2.rename(temporary, file);
  });
}
function sessionRuns(record) {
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
var REQUEST_MARKER = /^request-([a-z-]+\.(?:desktop|tablet|phone)(?:\.[0-9a-f]{12})?)\.json(\.\d+\.[0-9a-f]+\.claim)?$/;
var TAKEN_REQUEST = /^taken-([a-z-]+\.(?:desktop|tablet|phone)(?:\.[0-9a-f]{12})?)\.json$/;
var requestKey = (request) => `${request.id}.${request.device}${request.frame ? `.${createHash("sha1").update(request.frame).digest("hex").slice(0, 12)}` : ""}`;
function requestIn(record) {
  if (!record || typeof record !== "object") return null;
  const { id, device, frame } = record;
  if (typeof id !== "string" || typeof device !== "string" || frame !== void 0 && typeof frame !== "string") return null;
  return { id, device, ...frame === void 0 ? {} : { frame } };
}
function takenRequests(dir) {
  let names;
  try {
    names = readdirSync(dir);
  } catch {
    return [];
  }
  return names.flatMap((name) => {
    if (!TAKEN_REQUEST.test(name)) return [];
    const record = readJson(path2.join(dir, name));
    const request = requestIn(record);
    return request ? [{ request, runs: sessionRuns(record) }] : [];
  });
}
function waitingRequests(dir) {
  let names;
  try {
    names = readdirSync(dir);
  } catch {
    return [];
  }
  return names.flatMap((name) => {
    const found = REQUEST_MARKER.exec(name);
    if (!found) return [];
    const request = requestIn(readJson(path2.join(dir, name)));
    return request ? [{ request, claimed: Boolean(found[2]) }] : [];
  });
}
function writeRequest(canvasDir, slug, request) {
  return serialized(async () => {
    const dir = path2.join(canvasDir, "rounds", slug);
    await fs2.mkdir(dir, { recursive: true });
    const at = (/* @__PURE__ */ new Date()).toISOString();
    const file = path2.join(dir, `request-${requestKey(request)}.json`);
    const temporary = `${file}.${process.pid}.${randomBytes2(6).toString("hex")}.tmp`;
    await fs2.writeFile(temporary, `${JSON.stringify({ at, ...request }, null, 2)}
`);
    await fs2.rename(temporary, file);
    return at;
  });
}
async function requestHeard(canvasDir, slug, request) {
  if (!SYSTEM_REQUESTS.includes(request.id)) return listening(canvasDir, slug);
  let slugs;
  try {
    slugs = readdirSync(path2.join(canvasDir, "rounds")).filter((one) => CANVAS_SLUG.test(one));
  } catch {
    return false;
  }
  for (const one of slugs) if (await listening(canvasDir, one)) return true;
  return false;
}
function startOf(pid) {
  try {
    const started = execFileSync("ps", ["-o", "lstart=", "-p", String(pid)], {
      encoding: "utf8",
      timeout: 3e3,
      stdio: ["ignore", "pipe", "ignore"],
      env: { ...process.env, LC_ALL: "C", TZ: "UTC" }
    }).trim();
    return started || null;
  } catch {
    return null;
  }
}
var freshWithin = (file, ms) => {
  try {
    return Date.now() - statSync(file).mtimeMs < ms;
  } catch {
    return false;
  }
};
async function listening(canvasDir, slug) {
  const dir = path2.join(canvasDir, "rounds", slug);
  let names;
  try {
    names = readdirSync(dir);
  } catch {
    return false;
  }
  let heard = false;
  const unrefreshed = [];
  for (const name of names) {
    const named = LISTENING.exec(name);
    if (!named) continue;
    const file = path2.join(dir, name);
    const pid = Number(named[1]);
    let fresh;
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
        gone = error.code === "ESRCH";
      }
    }
    const owned = alive && readJson(file)?.pid === pid;
    if (owned && fresh) heard = true;
    else if (owned) unrefreshed.push(file);
    else if (!fresh || gone) rmSync(file, { force: true });
  }
  if (heard || beingWorked(dir)) return true;
  for (let waited = 0; unrefreshed.length > 0 && waited < REFRESH_GRACE_MS; waited += 100) {
    await new Promise((resolve2) => setTimeout(resolve2, 100));
    if (unrefreshed.some((file) => freshWithin(file, LISTENING_FRESH_MS))) return true;
  }
  for (const file of unrefreshed) rmSync(file, { force: true });
  return false;
}
var badSlug = () => Response.json(
  { error: "canvas must be lowercase letters, digits and dashes" },
  { status: 400 }
);
function commentsRoute(options = {}) {
  const context = contextOf(options);
  async function GET2(request) {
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
  async function attachedPicture(paths, name) {
    const found = ATTACHMENT_FILE.exec(name);
    if (!found) return new Response("Not found", { status: 404 });
    const file = await readCommentFile(paths);
    const owner = file.comments.find((one) => one.id === found[1]);
    if (!owner || !attachmentFilesOf(owner).includes(`${paths.imagesRel}/${name}`)) return new Response("Not found", { status: 404 });
    try {
      const bytes = await fs2.readFile(path2.join(paths.images, name));
      return new Response(new Uint8Array(bytes), {
        headers: { "content-type": ATTACHMENT_TYPES[found[3]], "cache-control": "no-cache", "x-content-type-options": "nosniff" }
      });
    } catch {
      return new Response("Not found", { status: 404 });
    }
  }
  async function replyStates(slug) {
    const file = await readCommentFile(pathsFor(context, slug));
    const dir = path2.join(context.canvasDir(), "rounds", slug);
    const taken = new Map(takenReplies(dir).map((one) => [one.id, one.at]));
    const waiting = new Map(waitingReplies(dir).map((one) => [one.id, one.claimed]));
    let heard = null;
    const out = [];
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
  async function requestStates(slug) {
    const dir = path2.join(context.canvasDir(), "rounds", slug);
    const states = /* @__PURE__ */ new Map();
    const put = (request, state) => {
      const key = requestKey(request);
      if (states.get(key)?.state !== "sent") states.set(key, { ...request, state });
    };
    for (const one of takenRequests(dir)) if (one.runs) put(one.request, "sent");
    const waiting = waitingRequests(dir);
    const heard = /* @__PURE__ */ new Map();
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
  function writtenOnOf(value) {
    if (!value || typeof value !== "object") return void 0;
    const { view, group } = value;
    const name = (one) => typeof one === "string" && one.length > 0 && one.length <= 200;
    return name(view) && name(group) ? { view, group } : void 0;
  }
  async function POST2(request) {
    if (context.hidden()) return new Response("Not found", { status: 404 });
    const refused = guard(request, true, { canvasDir: context.canvasDir() });
    if (refused) return refused;
    const slug = slugOf(request);
    if (!slug) return badSlug();
    const paths = pathsFor(context, slug);
    if (!fromCanvasPage(request)) return pageOnly();
    if (new URL(request.url).searchParams.get("attachment") === "1") return stagePicture(paths, request);
    const parsed = await jsonBody(request);
    if (parsed instanceof Response) return parsed;
    const body = parsed;
    stagedBy.set(request, { paths, tokens: stagedTokens(body.attachments) });
    if (body.request !== void 0) {
      if (Object.keys(body).some((key) => key !== "request"))
        return Response.json({ error: "a request is `{ request: { id, device, frame? } }`, with nothing beside it" }, { status: 400 });
      if (slug.length > MAX_HANDOFF_SLUG)
        return Response.json({ error: `a canvas name is at most ${MAX_HANDOFF_SLUG} characters` }, { status: 400 });
      const declaration = context.canvases?.()?.[slug];
      const problem = requestProblem(body.request, declaration);
      if (problem) return Response.json({ error: problem }, { status: 400 });
      const asked = body.request;
      const checked = { id: asked.id, device: asked.device, ...asked.frame === void 0 ? {} : { frame: asked.frame } };
      const heard = await requestHeard(context.canvasDir(), slug, checked);
      return Response.json({ at: await writeRequest(context.canvasDir(), slug, checked), listening: heard });
    }
    if (body.handoff !== void 0) {
      if (body.handoff !== true && body.handoff !== "copy")
        return Response.json({ error: 'a hand-off is `{ handoff: true }`, or `{ handoff: "copy" }` for Copy, with no text' }, { status: 400 });
      if (slug.length > MAX_HANDOFF_SLUG)
        return Response.json({ error: `a canvas name is at most ${MAX_HANDOFF_SLUG} characters` }, { status: 400 });
      if (!canHandOff(context.canvasDir(), slug))
        return Response.json({ error: `there is no canvas "${slug}" with pictures to hand off` }, { status: 404 });
      const stamped = await stampHandedOff(paths);
      if (body.handoff === "copy") return Response.json({ at: stamped, listening: false });
      const heard = await listening(context.canvasDir(), slug);
      return Response.json({ at: await writeHandoff(context.canvasDir(), slug), listening: heard });
    }
    const { note, screenId, region } = body;
    if (typeof note !== "string" || !note.trim() || typeof screenId !== "string" || !screenId || !region) {
      return Response.json(
        { error: "note, screenId and region are required" },
        { status: 400 }
      );
    }
    if (note.length > MAX_NOTE || screenId.length > 200 || !isRegion(region))
      return Response.json({ error: "a note is text, a screenId a frame id, and a region four percentages" }, { status: 400 });
    const attaching = body.attachments === void 0 ? null : attachmentsProblem(body.attachments, false);
    if (attaching) return Response.json({ error: attaching }, { status: 400 });
    if (tooLarge(body.image)) return imageTooLarge();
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
    let failure = null;
    let minted = null;
    let placed = [];
    let written;
    try {
      written = await mutate(paths, async (file) => {
        const id = nextCommentId(file.comments, file.maxId);
        minted = id;
        const image = body.image ? await writeImage(paths, id, body.image) : null;
        if (!image) {
          failure = "a PNG data URL is required";
          return file;
        }
        const attachments = body.attachments === void 0 ? [] : await placeAttachments(paths, id, body.attachments, [], 0);
        placed = attachments;
        const comment = {
          id,
          flowId: body.flowId ?? "",
          ...writtenOnOf(body.writtenOn) ? { writtenOn: writtenOnOf(body.writtenOn) } : {},
          screenId,
          label: body.label ?? screenId,
          route: body.route ?? "",
          state: body.state ?? null,
          region,
          image,
          note,
          ...attachments.length > 0 ? { attachments } : {},
          createdAt: (/* @__PURE__ */ new Date()).toISOString(),
          consumedAt: null,
          shotHash: body.shotHash,
          stale: false,
          /* The reviewer's until a Hand Off carries it. */
          handedOffAt: null
        };
        return { ...file, comments: [...file.comments, comment] };
      }, "comment left");
    } catch (error) {
      const id = minted;
      if (id) {
        await Promise.all(placed.map((one) => attachedPath(paths, id, one.file)).filter((file) => Boolean(file)).map((file) => fs2.rm(file, { force: true })));
        const own = imagePath(paths, id);
        if (own && !(await readCommentFile(paths)).comments.some((one) => one.id === id)) await fs2.rm(own, { force: true });
      }
      if (error instanceof Refused) return Response.json({ error: error.message }, { status: 400 });
      throw error;
    }
    if (failure) return Response.json({ error: failure }, { status: 400 });
    return Response.json(written);
  }
  async function PATCH2(request) {
    if (context.hidden()) return new Response("Not found", { status: 404 });
    const refused = guard(request, true, { canvasDir: context.canvasDir() });
    if (refused) return refused;
    const slug = slugOf(request);
    if (!slug) return badSlug();
    const paths = pathsFor(context, slug);
    const parsed = await jsonBody(request);
    if (parsed instanceof Response) return parsed;
    const body = parsed;
    stagedBy.set(request, {
      paths,
      tokens: [
        ...stagedTokens(body.attachments),
        ...stagedTokens(body.reply?.attachments),
        ...stagedTokens(body.pictures),
        ...Array.isArray(body.optionPictures) ? body.optionPictures.flatMap((list) => stagedTokens(list)) : []
      ]
    });
    const keys = Object.keys(body).filter((key) => body[key] !== void 0);
    const toolWork = keys.length > 0 && keys.every((key) => ["ids", "id", "consumed", "shownOn", "removed"].includes(key)) && body.consumed === true || keys.length > 0 && keys.every((key) => ["id", "consumed", "answer", "round", "options", "pictures", "optionPictures"].includes(key)) && typeof body.answer === "string" && (body.consumed === void 0 || body.consumed === true) || keys.length > 0 && keys.every((key) => ["id", "ask", "kind", "blocks", "options", "pictures", "optionPictures"].includes(key)) && typeof body.ask === "string" || keys.length === 1 && keys[0] === "restore" || /* An answer the reviewer gave in the chat, recorded by the agent (`drain.mjs --from-chat`), marked as such. */
    keys.length > 0 && keys.every((key) => ["id", "reply"].includes(key)) && body.reply?.fromChat === true;
    if (!toolWork && !fromCanvasPage(request)) return pageOnly();
    if (body.restore !== void 0) {
      const ids2 = Array.isArray(body.restore) ? [...new Set(body.restore)] : null;
      if (!ids2 || ids2.length === 0 || ids2.length > 1e3 || ids2.some((one) => typeof one !== "string" || !ID.test(one)))
        return Response.json({ error: 'restore names comment ids: { "restore": ["c1"] }' }, { status: 400 });
      try {
        return Response.json(
          await mutate(
            paths,
            async (file) => {
              const lost = new Map((await lostComments(paths, file.comments)).map((one) => [one.id, one]));
              const problems = ids2.flatMap((id) => {
                if (file.comments.some((one2) => one2.id === id)) return [`${id} is in the file already`];
                const one = lost.get(id);
                if (!one) return [`${id} is not in this canvas's comments history`];
                if (one.cause.kind === "reviewer") return [`${id} was approved or deleted by the reviewer on the canvas, so it is not put back`];
                return [];
              });
              if (problems.length > 0) throw new Refused(problems.join("; "));
              await putPicturesBack(paths, ids2);
              return { ...file, comments: insertById(file.comments, ids2.map((id) => lost.get(id).record)) };
            },
            `restored ${ids2.join(", ")} from the history`
          )
        );
      } catch (error) {
        if (error instanceof Refused) return Response.json({ error: error.message }, { status: 409 });
        throw error;
      }
    }
    if (body.note !== void 0 && (typeof body.note !== "string" || body.note.length > MAX_NOTE))
      return Response.json({ error: "a note is text" }, { status: 400 });
    if (body.answer !== void 0 && (typeof body.answer !== "string" || body.answer.length > MAX_NOTE))
      return Response.json({ error: "an answer is text" }, { status: 400 });
    if (body.attachments !== void 0) {
      if (body.note === void 0) return Response.json({ error: "pictures go with the words of an edit or another round" }, { status: 400 });
      const problem = attachmentsProblem(body.attachments, body.reopen !== true);
      if (problem) return Response.json({ error: problem }, { status: 400 });
    }
    if (body.round !== void 0 && (body.answer === void 0 || !Number.isInteger(body.round) || body.round < 1))
      return Response.json({ error: "round names an earlier round of the comment (1 is the oldest) and goes with an answer" }, { status: 400 });
    if (body.shownOn !== void 0 && (!body.shownOn || typeof body.shownOn !== "object" || Object.values(body.shownOn).some((frames) => !Array.isArray(frames) || frames.some((one) => typeof one !== "string"))))
      return Response.json({ error: "shownOn maps a comment id to frame ids" }, { status: 400 });
    if (tooLarge(body.image) || tooLarge(body.verdict?.image)) return imageTooLarge();
    if (body.removed !== void 0 && (body.removed !== true || body.consumed !== true))
      return Response.json({ error: "removed goes with consumed: true" }, { status: 400 });
    const options2 = body.options === void 0 ? void 0 : optionsOf(body.options);
    if (options2 === null || options2 !== void 0 && body.round !== void 0)
      return Response.json({ error: "options are one or more lines of text, for an answer to the current words or a question" }, { status: 400 });
    if (body.pictures !== void 0 || body.optionPictures !== void 0) {
      const problem = body.ask === void 0 && (body.answer === void 0 || body.round !== void 0) ? "pictures go with a question or an answer to the current words" : agentPicturesProblem(body.pictures, body.optionPictures, options2);
      if (problem) return Response.json({ error: problem }, { status: 400 });
    }
    if (body.ask !== void 0) {
      if (typeof body.ask !== "string" || !body.ask.trim() || body.ask.length > MAX_NOTE || typeof body.id !== "string" || !ID.test(body.id))
        return Response.json({ error: "a question is { id, ask, options? }: one note, the question as text" }, { status: 400 });
      const kindProblem = questionKindProblem(body.kind, body.blocks);
      if (kindProblem) return Response.json({ error: kindProblem }, { status: 400 });
      const kindFields = body.kind === void 0 ? {} : body.kind === "waits" ? { kind: "waits", blocks: String(body.blocks).trim() } : { kind: "with-result" };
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
              const at = (/* @__PURE__ */ new Date()).toISOString();
              const shown = await placeAgentPictures(paths, comment, body.pictures, body.optionPictures);
              return {
                ...file,
                comments: file.comments.map((one) => one.id === id ? { ...one, question: { text: question, at, ...kindFields, ...options2 ? { options: options2 } : {}, ...shown }, askedFor: handOffKey(one) } : one)
              };
            },
            `asked in ${id}`
          )
        );
      } catch (error) {
        if (error instanceof UnknownIds) return Response.json({ error: `no such comment on canvas "${slug}": ${id}` }, { status: 404 });
        if (error instanceof Refused) return Response.json({ error: error.message }, { status: 409 });
        throw error;
      }
    }
    if (body.walk !== void 0) {
      if (body.walk !== false || keys.some((key) => key !== "ids" && key !== "walk") || !Array.isArray(body.ids) || body.ids.some((one) => typeof one !== "string" || !ID.test(one)))
        return Response.json({ error: "the end of a review is { ids, walk: false }" }, { status: 400 });
      const done = new Set(body.ids);
      return Response.json(
        await mutate(
          paths,
          (file) => ({ ...file, comments: file.comments.map((one) => done.has(one.id) && one.walkKeptAt ? { ...one, walkKeptAt: null } : one) }),
          "review of the comments ended"
        )
      );
    }
    if (body.approved !== void 0) {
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
              return { ...file, comments: file.comments.map((one) => one.id === id ? { ...one, approvedAt: approved ? (/* @__PURE__ */ new Date()).toISOString() : null } : one) };
            },
            approved ? `approved ${id}, kept until the review ends` : `took back the approval of ${id}`
          )
        );
      } catch (error) {
        if (error instanceof UnknownIds) return Response.json({ error: `no such comment on canvas "${slug}": ${id}` }, { status: 404 });
        if (error instanceof Refused) return Response.json({ error: error.message }, { status: 409 });
        throw error;
      }
    }
    if (body.reply !== void 0) {
      if (keys.some((key) => key !== "id" && key !== "reply") || typeof body.id !== "string" || !ID.test(body.id))
        return Response.json({ error: "an answer is { id, reply: { option?, text? } }, with nothing beside it" }, { status: 400 });
      const id = body.id;
      const at = (/* @__PURE__ */ new Date()).toISOString();
      const dir = path2.join(context.canvasDir(), "rounds", slug);
      try {
        const written = await mutate(
          paths,
          async (file) => {
            const comment = file.comments.find((one) => one.id === id);
            const problem = replyProblem(comment, body.reply);
            if (problem) throw new Refused(problem);
            const found = comment;
            const before = replyOf(found);
            if (before && takenReplies(dir).some((one) => one.id === id && one.at === before.at))
              throw new Refused("Claude has taken this answer already");
            const { option, text, attachments: pictures, fromChat } = body.reply;
            const attachments = pictures === void 0 ? [] : await placeAttachments(paths, id, pictures, before?.attachments ?? [], usedNumber(found));
            const reply = {
              option: typeof option === "number" ? option : null,
              text: typeof text === "string" && text.trim() ? text.trim() : null,
              at,
              ...attachments.length > 0 ? { attachments } : {},
              ...fromChat === true ? { fromChat: true } : {}
            };
            const asked = offerOf(found)?.kind === "question";
            const changed = asked ? { ...found, question: { ...found.question, reply }, handedOffAt: at, walkKeptAt: at } : { ...found, answer: { ...found.answer, reply }, consumedAt: null, handedOffAt: at, walkKeptAt: at };
            return { ...file, comments: file.comments.map((one) => one.id === id ? changed : one) };
          },
          `answered in the box of ${id}`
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
          { status: 400 }
        );
      const value = verdict.value ?? null;
      if (value !== null && value !== "like" && value !== "dislike")
        return Response.json(
          { error: "a verdict is like, dislike or null" },
          { status: 400 }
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
              at: (/* @__PURE__ */ new Date()).toISOString()
            })
          }),
          value === null ? `verdict cleared on ${screenId}` : `${value}d ${screenId}`
        )
      );
    }
    if ((body.viewed === true || Array.isArray(body.reviewed)) && machineVisit(request)) return Response.json(await readTrusted(paths));
    if (body.viewed === true) {
      return Response.json(
        await serialized(async () => {
          const file = await readTrusted(paths);
          const visited = firstVisit(file, (/* @__PURE__ */ new Date()).toISOString());
          return visited ? writeCommentFile(paths, visited, "first visit") : file;
        })
      );
    }
    if (Array.isArray(body.reviewed)) {
      const done = new Set(body.reviewed.filter((one) => typeof one === "string"));
      return Response.json(
        await mutate(
          paths,
          (file) => ({
            ...file,
            waiting: Object.fromEntries(
              Object.entries(file.waiting ?? {}).filter(([id]) => !done.has(id))
            )
          }),
          "screens reviewed"
        )
      );
    }
    if (body.unreviewed && typeof body.unreviewed === "object" && !Array.isArray(body.unreviewed)) {
      const back = Object.entries(body.unreviewed).filter((one) => one[1] === "new" || one[1] === "changed");
      if (back.length === 0) return Response.json({ error: "unreviewed needs a new or changed mark" }, { status: 400 });
      return Response.json(
        await mutate(paths, (file) => ({ ...file, waiting: { ...file.waiting ?? {}, ...Object.fromEntries(back) } }), "screens back in review")
      );
    }
    const ids = /* @__PURE__ */ new Set([...body.ids ?? [], ...body.id ? [body.id] : []]);
    if (ids.size === 0)
      return Response.json({ error: "id or ids required" }, { status: 400 });
    if (body.note !== void 0 && body.note.trim().length === 0)
      return Response.json(
        { error: "a note cannot be emptied" },
        { status: 400 }
      );
    if (body.note !== void 0 && ids.size > 1)
      return Response.json(
        { error: "one id at a time when editing a note" },
        { status: 400 }
      );
    if (body.answer !== void 0 && body.answer.trim().length === 0)
      return Response.json(
        { error: "an answer cannot be empty" },
        { status: 400 }
      );
    if (body.answer !== void 0 && ids.size > 1)
      return Response.json(
        { error: "one id at a time when answering" },
        { status: 400 }
      );
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const reopening = body.reopen === true && body.note !== void 0;
    const answering = body.answer !== void 0;
    const only = [...ids][0];
    const change = (comment) => {
      if (answering && body.round !== void 0) {
        const history = comment.history ?? [];
        if (body.round > history.length) throw new NoSuchRound(comment.id, body.round);
        return {
          ...comment,
          history: history.map(
            (round, at) => at + 1 === body.round ? { ...round, answer: (body.answer ?? "").trim(), answeredAt: now } : round
          ),
          consumedAt: comment.consumedAt ?? now
        };
      }
      if (reopening) {
        return {
          ...comment,
          note: (body.note ?? "").trim(),
          history: [
            ...comment.history ?? [],
            {
              note: comment.note,
              at: now,
              /* The pictures stay with the words they were added with. */
              ...comment.attachments?.length ? { attachments: comment.attachments } : {},
              ...comment.answer ? { answer: comment.answer.text } : {},
              ...comment.answer?.options ? { options: comment.answer.options } : {},
              ...comment.answer?.pictures ? { answerPictures: comment.answer.pictures } : {},
              ...comment.answer?.optionPictures ? { optionPictures: comment.answer.optionPictures } : {},
              ...comment.answer?.reply ? { reply: comment.answer.reply } : {},
              ...comment.question?.text ? { question: comment.question } : {}
            }
          ],
          answer: null,
          question: null,
          attachments: void 0,
          approvedAt: null,
          /* A worked note sent back keeps its place in the review row until the review of the comments ends. */
          walkKeptAt: comment.consumedAt ? now : comment.walkKeptAt ?? null,
          consumedAt: null,
          stale: false,
          /* New words: the reviewer's again until their next Hand Off. */
          handedOffAt: null,
          ...typeof body.shotHash === "string" ? { shotHash: body.shotHash } : {}
        };
      }
      if (answering && comment.answer?.reply && !comment.consumedAt)
        throw new Refused(`the reviewer answered the options of ${comment.id}'s last answer: work the note with it, then mark it worked`);
      return {
        ...comment,
        note: body.note === void 0 ? comment.note : body.note.trim(),
        editedAt: body.note === void 0 ? comment.editedAt : now,
        /* Editing the words instead of answering the agent's question drops the question. */
        ...body.note !== void 0 && asking(comment) ? { question: null } : {},
        answer: answering ? { text: (body.answer ?? "").trim(), at: now, ...options2 ? { options: options2 } : {} } : comment.answer,
        ...body.consumed && body.shownOn?.[comment.id] ? { shownOn: body.shownOn[comment.id] } : {},
        ...body.consumed && body.removed ? { removedAt: now } : {},
        /* Worked again: it waits for the reviewer in its own right. */
        ...body.consumed || answering ? { walkKeptAt: null } : {},
        /* An answer consumes: the question has been read and replied to, so it is the reviewer's to close. */
        consumedAt: body.consumed === void 0 ? answering ? comment.consumedAt ?? now : comment.consumedAt : body.consumed ? comment.consumedAt ?? now : null
      };
    };
    try {
      return Response.json(
        await mutate(
          paths,
          async (file) => {
            const missing = [...ids].filter(
              (id) => !file.comments.some((comment) => comment.id === id)
            );
            if (missing.length > 0) throw new UnknownIds(missing);
            let changed = file.comments.map(
              (comment) => ids.has(comment.id) ? change(comment) : comment
            );
            if (reopening && body.image) await writeImage(paths, only, body.image);
            if (body.attachments !== void 0 && body.note !== void 0) {
              const was = file.comments.find((one) => one.id === only);
              const attachments = await placeAttachments(paths, only, body.attachments, reopening ? [] : was?.attachments ?? [], usedNumber(was));
              changed = changed.map((one) => one.id === only ? { ...one, attachments: attachments.length > 0 ? attachments : void 0 } : one);
            }
            if (answering && body.round === void 0 && (body.pictures !== void 0 || body.optionPictures !== void 0)) {
              const was = file.comments.find((one) => one.id === only);
              if (was) {
                const shown = await placeAgentPictures(paths, was, body.pictures, body.optionPictures);
                changed = changed.map((one) => one.id === only && one.answer ? { ...one, answer: { ...one.answer, ...shown } } : one);
              }
            }
            return { ...file, comments: await dropSpentVerdicts(paths, changed) };
          },
          reopening ? `reopened ${only}` : answering ? `answered ${only}` : body.note !== void 0 ? `edited ${only}` : `consumed ${[...ids].join(", ")}`
        )
      );
    } catch (error) {
      if (error instanceof NoSuchRound)
        return Response.json({ error: `${error.id} has no round ${error.round} before its current words` }, { status: 400 });
      if (error instanceof Refused) return Response.json({ error: error.message }, { status: 409 });
      if (error instanceof UnknownIds)
        return Response.json(
          {
            error: `no such comment on canvas "${slug}": ${error.missing.join(", ")}`
          },
          { status: 404 }
        );
      throw error;
    }
  }
  async function DELETE2(request) {
    if (context.hidden()) return new Response("Not found", { status: 404 });
    const refused = guard(request, true, { canvasDir: context.canvasDir() });
    if (refused) return refused;
    const slug = slugOf(request);
    if (!slug) return badSlug();
    if (!fromCanvasPage(request)) return pageOnly();
    const paths = pathsFor(context, slug);
    const params = new URL(request.url).searchParams;
    const pending = params.get("pending");
    if (pending !== null) {
      const tokens = pending.split(",").filter((one) => one.length > 0);
      if (tokens.length === 0 || tokens.length > 1e3 || tokens.some((one) => !TOKEN.test(one)))
        return Response.json({ error: "malformed token" }, { status: 400 });
      await serialized(() => discardPending(paths, tokens));
      return Response.json({ discarded: tokens.length });
    }
    if (params.get("all") === "1") {
      const keep = (params.get("keep") ?? "").split(",").filter((one) => one.length > 0);
      if (keep.length > 1e3 || keep.some((one) => !TOKEN.test(one))) return Response.json({ error: "malformed token" }, { status: 400 });
      let clearAll = { cleared: 0, kept: 0 };
      return Response.json(
        await mutate(
          paths,
          async (file) => {
            const unsent = file.comments.filter((one) => !handedOff(one)).map((one) => one.id);
            clearAll = { cleared: unsent.length, kept: file.comments.length - unsent.length };
            await keepPictures(paths, unsent);
            await discardPendingExcept(paths, new Set(keep));
            return { ...file, comments: file.comments.filter((one) => handedOff(one)) };
          },
          "cleared all unsent",
          /* A rule that may take only what no Hand Off carried: the writer refuses it any sent note. */
          { rule: true }
        ).then((written) => ({ ...written, ...clearAll }))
      );
    }
    const ids = [
      ...new Set(
        [...(params.get("ids") ?? "").split(","), params.get("id") ?? ""].filter(
          (one) => one.length > 0
        )
      )
    ];
    if (ids.length === 0)
      return Response.json({ error: "id required" }, { status: 400 });
    const images = ids.map((one) => imagePath(paths, one));
    if (images.some((image) => image === null))
      return Response.json({ error: "malformed id" }, { status: 400 });
    const gone = new Set(ids);
    return Response.json(
      await mutate(
        paths,
        async (file) => {
          await Promise.all(
            images.map((image) => fs2.rm(image, { force: true }))
          );
          await dropAttachedFiles(paths, ids);
          const comments = file.comments.filter((comment) => !gone.has(comment.id));
          const isNote3 = (comment) => !comment.kind || comment.kind === "note";
          const settled = new Set(
            file.comments.filter((comment) => gone.has(comment.id) && isNote3(comment)).map((comment) => comment.screenId).filter((screen) => !comments.some((comment) => comment.screenId === screen && isNote3(comment)))
          );
          const waiting = Object.fromEntries(
            Object.entries(file.waiting ?? {}).filter(([screen, mark]) => !(mark === "changed" && settled.has(screen)))
          );
          return { ...file, comments, ...file.waiting ? { waiting } : {} };
        },
        `approved ${ids.join(", ")}`,
        { reviewer: ids }
      )
    );
  }
  const refuseChanged = (handler) => async (request) => {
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
      if (error instanceof KeptComments || error instanceof StaleWrite) return Response.json({ error: error.message }, { status: 409 });
      throw error;
    }
  };
  return { GET: GET2, POST: refuseChanged(POST2), PATCH: refuseChanged(PATCH2), DELETE: refuseChanged(DELETE2) };
}
var { GET, POST, PATCH, DELETE } = commentsRoute();

// core/shots-route.ts
import { createHash as createHash2 } from "node:crypto";
import { promises as fs3 } from "node:fs";
import path3 from "node:path";

// core/system.ts
var SYSTEM_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
var PART_USES = 3;

// core/shots-route.ts
var foldersOf = (canvasDir) => ({
  SHOTS: path3.join(canvasDir, "shots"),
  EVIDENCE: path3.join(canvasDir, "evidence"),
  SYSTEM_SHOTS: path3.join(canvasDir, "shots", "_system"),
  /* The setup cleanup's items (components.mjs audit) and the copies it cut out of the screens. */
  CLEANUP_FILE: path3.join(canvasDir, "generated", "cleanup.json"),
  CLEANUP_SHOTS: path3.join(canvasDir, "shots", "_cleanup")
});
var pngSize = (bytes) => {
  if (bytes.length < 24 || String.fromCharCode(...bytes.subarray(12, 16)) !== "IHDR") return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { w: view.getUint32(16), h: view.getUint32(20) };
};
async function heldNotes(canvasDir, slug, manifest2) {
  const out = /* @__PURE__ */ new Map();
  const bare = manifest2.sets.filter((set) => set.held && set.blocks.every((block) => Object.keys(block.cells ?? {}).length === 0));
  if (bare.length === 0) return out;
  const paths = commentPaths(canvasDir, slug);
  const comments = await readCommentFile(paths).then((file) => file.comments).catch(() => []);
  for (const set of bare) {
    const notes = comments.filter((one) => (!one.kind || one.kind === "note") && systemSetOf(one.screenId) === set.id && /^c\d+$/.test(one.id)).sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
    for (const one of notes) {
      const bytes = await fs3.readFile(path3.join(paths.images, `${one.id}.png`)).catch(() => null);
      const size = bytes ? pngSize(bytes) : null;
      if (!bytes || !size) continue;
      const hash = createHash2("sha1").update(bytes).digest("hex").slice(0, 12);
      out.set(set.id, { note: { id: one.id, ...size, hash }, bytes });
      break;
    }
  }
  return out;
}
var AS_IS = (file) => file;
function registryOf(declarations) {
  return "flows" in declarations ? { main: declarations } : declarations;
}
function resolve(registry, slug) {
  const names = Object.keys(registry);
  let chosen;
  if (!slug) {
    if (names.length !== 1)
      return {
        error: `This project has several canvases (${names.join(", ")}). Name one with ?canvas=<slug>.`
      };
    chosen = names[0];
  } else {
    if (!registry[slug])
      return {
        error: `No canvas called "${slug}". This project has: ${names.join(", ")}.`
      };
    chosen = slug;
  }
  try {
    return { slug: chosen, declaration: expandVariants(registry[chosen]) };
  } catch (error) {
    return { error: String(error.message) };
  }
}
var SCREEN_DEFAULTS = {
  kind: null,
  soloKind: false,
  variantOf: null,
  variant: null,
  sticky: null,
  marks: [],
  evidence: [],
  explain: null,
  expectSelector: null,
  steps: [],
  brokenImages: false,
  sparse: false,
  animated: false,
  loading: false,
  oneViewport: false,
  frozen: false,
  viewport: null,
  twin: null,
  repeats: null,
  source: []
};
var toList = (value) => value ? Array.isArray(value) ? value : [value] : [];
var briefCache = /* @__PURE__ */ new Map();
async function briefShots(SHOTS, slug, at = AS_IS) {
  const file = at(path3.join(SHOTS, slug, "manifest.json"));
  const stat = await fs3.stat(file).catch(() => null);
  if (!stat) return [];
  const kept = briefCache.get(file);
  if (kept && kept.mtimeMs === stat.mtimeMs && kept.size === stat.size) return kept.shots;
  const full = await manifest(SHOTS, slug, at);
  const shots = (full?.shots ?? []).map((shot) => ({ screenId: shot.screenId, w: shot.w, h: shot.h, hash: shot.hash, ...shot.small ? { small: true } : {} }));
  briefCache.set(file, { mtimeMs: stat.mtimeMs, size: stat.size, shots });
  return shots;
}
var LISTENING_RECORD = /^listening-(\d+)\.json$/;
var LISTENING_FRESH_MS2 = 5e3;
async function anyListening(canvasDir) {
  const rounds = path3.join(canvasDir, "rounds");
  const folders = await fs3.readdir(rounds, { withFileTypes: true }).catch(() => []);
  for (const folder of folders) {
    if (!folder.isDirectory() || folder.name.startsWith("_")) continue;
    const names = await fs3.readdir(path3.join(rounds, folder.name)).catch(() => []);
    for (const name of names) {
      const pid = Number(LISTENING_RECORD.exec(name)?.[1]);
      if (!Number.isSafeInteger(pid) || pid <= 1) continue;
      const file = path3.join(rounds, folder.name, name);
      const stat = await fs3.stat(file).catch(() => null);
      if (!stat || Date.now() - stat.mtimeMs >= LISTENING_FRESH_MS2) continue;
      try {
        process.kill(pid, 0);
      } catch {
        continue;
      }
      const record = await fs3.readFile(file, "utf8").then((text) => JSON.parse(text)).catch(() => null);
      if (record?.pid === pid) return true;
    }
  }
  return false;
}
async function lastRun(canvasDir) {
  const none = { run: null, stopped: false };
  let raw;
  try {
    raw = JSON.parse(await fs3.readFile(path3.join(canvasDir, "rounds", "_passed", "snap-run.json"), "utf8"));
  } catch {
    return none;
  }
  if (!raw || typeof raw !== "object") return none;
  if (raw.endedAt) return raw.ready === false ? { run: null, stopped: true, listening: await anyListening(canvasDir) } : none;
  const pid = raw.pid;
  if (typeof pid !== "number" || !Number.isSafeInteger(pid) || pid <= 1) return none;
  try {
    process.kill(pid, 0);
  } catch (error) {
    if (error?.code !== "EPERM") return none;
  }
  const count = (value) => Number.isSafeInteger(value) && value >= 0 ? value : null;
  const done = count(raw.done);
  const total = count(raw.total);
  const label = typeof raw.label === "string" && raw.label.trim() ? raw.label.trim().slice(0, 120) : "Exploring the app";
  const startedAt = typeof raw.startedAt === "string" && !Number.isNaN(Date.parse(raw.startedAt)) ? raw.startedAt : null;
  return { run: { label, ...done !== null && total !== null && total > 0 ? { done: Math.min(done, total - 1), total } : {}, startedAt }, stopped: false };
}
async function manifest(SHOTS, slug, at = AS_IS) {
  try {
    return JSON.parse(
      await fs3.readFile(at(path3.join(SHOTS, slug, "manifest.json")), "utf8")
    );
  } catch {
    return null;
  }
}
var previousFolder = (canvasDir, slug) => path3.join(canvasDir, "shots", slug, "previous");
async function previousRecord(canvasDir, slug, at = AS_IS) {
  try {
    const parsed = JSON.parse(await fs3.readFile(at(path3.join(previousFolder(canvasDir, slug), "index.json")), "utf8"));
    return parsed && typeof parsed.frames === "object" && parsed.frames !== null ? parsed.frames : {};
  } catch {
    return {};
  }
}
async function withPrevious(canvasDir, slug, file, at = AS_IS) {
  const records = await previousRecord(canvasDir, slug, at);
  if (Object.keys(records).length === 0) return file;
  return {
    ...file,
    shots: file.shots.map((shot) => {
      const one = records[shot.screenId];
      if (!one || one.current !== shot.hash || typeof one.hash !== "string" || !(one.w > 0) || !(one.h > 0)) return shot;
      const at2 = one.changedAt ?? one.at;
      return {
        ...shot,
        previous: { hash: one.hash, w: one.w, h: one.h, ...one.scale && one.scale !== 1 ? { scale: one.scale } : {}, ...typeof at2 === "string" ? { at: at2 } : {} }
      };
    })
  };
}
var systemPreviousFolder = (canvasDir) => path3.join(canvasDir, "shots", "_system-previous");
async function systemPreviousRecord(canvasDir, at = AS_IS) {
  try {
    const parsed = JSON.parse(await fs3.readFile(at(path3.join(systemPreviousFolder(canvasDir), "index.json")), "utf8"));
    return parsed && typeof parsed.sets === "object" && parsed.sets !== null ? parsed.sets : {};
  } catch {
    return {};
  }
}
var cellsSignature = (set) => createHash2("sha256").update(
  (set.blocks ?? []).flatMap((block) => Object.entries(block.cells ?? {}).map(([key, cell]) => `${key}:${cell?.hash ?? ""}`)).sort().join(";")
).digest("hex").slice(0, 16);
async function capturedCanvases(SHOTS, registry, at = AS_IS) {
  const out = [];
  for (const [slug, declared] of Object.entries(registry)) {
    if (declared.system) continue;
    const file = await manifest(SHOTS, slug, at);
    if (!file) continue;
    let labels = /* @__PURE__ */ new Map();
    try {
      labels = new Map(allScreens(expandVariants(declared)).map(({ screen }) => [screen.id, screen.label]));
    } catch {
    }
    out.push({ slug, title: declared.title, labels, shots: file.shots.filter((shot) => labels.has(shot.screenId)) });
  }
  return out;
}
function useOf(canvas, shot, boxes) {
  const page = (() => {
    try {
      return new URL(shot.url, "http://x").pathname;
    } catch {
      return shot.url;
    }
  })();
  return {
    canvas: canvas.slug,
    canvasTitle: canvas.title,
    screenId: shot.screenId,
    label: canvas.labels.get(shot.screenId) ?? shot.screenId,
    hash: shot.hash,
    w: shot.w,
    h: shot.h,
    boxes: boxes.map(({ x, y, w, h }) => ({ x, y, w, h })),
    page: `${canvas.slug} ${page}`,
    looks: [...new Set(boxes.map((box) => box.look).filter((one) => Boolean(one)))]
  };
}
function pickUses(all) {
  const picked = [];
  while (picked.length < PART_USES) {
    const open = all.filter((one) => !picked.some((was) => was.page === one.page));
    if (open.length === 0) break;
    const score = (one) => one.looks.filter((look) => !picked.some((was) => was.looks.includes(look))).length * 10 + (picked.some((was) => was.canvas === one.canvas) ? 0 : 1);
    let best = open[0];
    for (const one of open) if (score(one) > score(best)) best = one;
    picked.push(best);
  }
  return picked.map(({ page: _page, looks: _looks, ...use }) => use);
}
var FULL_SCREEN = 0.85;
function partUses(canvases) {
  const byPart = /* @__PURE__ */ new Map();
  const onlyFurniture = /* @__PURE__ */ new Map();
  const keyOf = (part, box) => `${part}|${box.x},${box.y},${box.w},${box.h}|${box.look ?? ""}`;
  for (const canvas of canvases) {
    const shots = canvas.shots.filter((shot) => shot.parts);
    const seen = /* @__PURE__ */ new Map();
    for (const shot of shots)
      for (const [part, boxes] of Object.entries(shot.parts ?? {})) for (const key of new Set(boxes.map((box) => keyOf(part, box)))) seen.set(key, (seen.get(key) ?? 0) + 1);
    const furniture = (part, box) => shots.length >= 3 && (seen.get(keyOf(part, box)) ?? 0) > shots.length / 2;
    for (const shot of shots) {
      for (const [part, boxes] of Object.entries(shot.parts ?? {})) {
        const own = boxes.filter((box) => !furniture(part, box));
        if (own.length > 0) byPart.set(part, [...byPart.get(part) ?? [], useOf(canvas, shot, own)]);
        else {
          const seenOn = boxes.filter((box) => !(box.w >= shot.w * FULL_SCREEN && box.h >= shot.h * FULL_SCREEN));
          if (seenOn.length > 0) onlyFurniture.set(part, [...onlyFurniture.get(part) ?? [], useOf(canvas, shot, seenOn)]);
        }
      }
    }
  }
  for (const [part, all] of onlyFurniture) if (!byPart.has(part)) byPart.set(part, all);
  return Object.fromEntries([...byPart].map(([part, all]) => [part, pickUses(all)]));
}
function partScreenCounts(canvases) {
  const counts = {};
  for (const canvas of canvases)
    for (const shot of canvas.shots)
      for (const [part, boxes] of Object.entries(shot.parts ?? {})) if (boxes.length > 0) counts[part] = (counts[part] ?? 0) + 1;
  return counts;
}
function cleanupUses(items, canvases, uses) {
  const out = {};
  for (const item of items) {
    let picked = [];
    if (item.kind === "copies" || (item.screens ?? []).some((screen) => (screen.boxes?.length ?? 0) > 0)) {
      const all = [];
      for (const screen of item.screens ?? []) {
        const canvas = canvases.find((one) => one.slug === screen.canvas);
        const shot = canvas?.shots.find((one) => one.screenId === screen.screenId);
        if (canvas && shot && (screen.boxes?.length ?? 0) > 0) all.push(useOf(canvas, shot, screen.boxes ?? []));
      }
      picked = pickUses(all);
    } else {
      const lists = [...new Set((item.pictures ?? []).map((one) => one.set).filter((one) => Boolean(one)))].map((set) => [...uses[set] ?? []]);
      while (picked.length < PART_USES && lists.some((list) => list.length > 0))
        for (const list of lists) {
          const next = list.shift();
          if (next && picked.length < PART_USES && !picked.some((was) => was.canvas === next.canvas && was.screenId === next.screenId)) picked.push(next);
        }
    }
    if (picked.length > 0) out[item.id] = picked;
  }
  return out;
}
var INSTANCES_SHOWN = 12;
function cleanupInstances(items, canvases) {
  const out = {};
  for (const item of items) {
    const all = [];
    for (const screen of item.screens ?? []) {
      const canvas = canvases.find((one) => one.slug === screen.canvas);
      const shot = canvas?.shots.find((one) => one.screenId === screen.screenId);
      if (!canvas || !shot) continue;
      for (const box of screen.boxes ?? [])
        if (all.length < INSTANCES_SHOWN)
          all.push({
            canvas: canvas.slug,
            screenId: shot.screenId,
            label: canvas.labels.get(shot.screenId) ?? shot.screenId,
            hash: shot.hash,
            w: shot.w,
            h: shot.h,
            box: { x: box.x, y: box.y, w: box.w, h: box.h },
            /* An audit that wrote its boxes in the screen's points says so; an older one wrote a device's in its picture's pixels. */
            ...shot.backend && !screen.points ? { pixels: true } : {}
          });
    }
    if (all.length > 0) out[item.id] = all;
  }
  return out;
}
function shotsRoute(declarations, options = {}) {
  const current = typeof declarations === "function" ? declarations : () => declarations;
  const canvasDir = options.canvasDir ?? (() => path3.join(process.cwd(), "design-canvas"));
  const hidden = options.hidden ?? canvasHidden;
  const at = options.at ?? AS_IS;
  setTimeout(() => {
    try {
      if (hidden()) return;
      const { SHOTS } = foldersOf(canvasDir());
      for (const [slug, declaration] of Object.entries(registryOf(current()))) if (!declaration.system) void briefShots(SHOTS, slug, at).catch(() => void 0);
    } catch {
    }
  }, 0);
  return {
    GET: async (request) => {
      if (hidden()) return new Response("Not found", { status: 404 });
      const dir = canvasDir();
      const { SHOTS, EVIDENCE, SYSTEM_SHOTS, CLEANUP_FILE, CLEANUP_SHOTS } = foldersOf(dir);
      const refused = guard(request, false, { canvasDir: dir });
      if (refused) return refused;
      const registry = registryOf(current());
      const params = new URL(request.url).searchParams;
      if (params.get("home") === "1") {
        const canvases = {};
        await Promise.all(
          Object.entries(registry).map(async ([slug2, declaration2]) => {
            if (declaration2.system) return;
            const [shots2, read] = await Promise.all([
              briefShots(SHOTS, slug2, at),
              readCommentFile(commentPaths(dir, slug2)).catch(() => null)
            ]);
            const notes = read && options.review ? options.review(slug2, read) : read;
            const cover = {};
            for (const theme of ["dark", "light"]) {
              const stat = await fs3.stat(at(path3.join(SHOTS, slug2, `cover-${theme}.png`))).catch(() => null);
              if (stat) cover[theme] = Math.round(stat.mtimeMs);
            }
            canvases[slug2] = { shots: shots2, cover, comments: notes?.comments ?? [], waiting: notes?.waiting ?? {} };
          })
        );
        return Response.json({ canvases });
      }
      if (params.get("run") === "1") return Response.json(await lastRun(dir), { headers: { "cache-control": "no-store" } });
      const found = resolve(registry, params.get("canvas"));
      if ("error" in found)
        return Response.json({ error: found.error }, { status: 400 });
      const { slug, declaration } = found;
      if (params.get("mapped") === "1") {
        const mapped = await fs3.stat(path3.join(dir, "project", "explore", slug, "map.json")).then(() => true).catch(() => false);
        return Response.json({ mapped });
      }
      const systemSet = params.get("system");
      if (systemSet) {
        let manifest2 = null;
        try {
          manifest2 = JSON.parse(await fs3.readFile(at(path3.join(SYSTEM_SHOTS, "manifest.json")), "utf8"));
        } catch {
          manifest2 = null;
        }
        if (systemSet === "1") {
          if (!manifest2) return Response.json({ missing: true });
          const held = await heldNotes(dir, slug, manifest2);
          const records = await systemPreviousRecord(dir, at);
          const previous = Object.fromEntries(
            manifest2.sets.flatMap((set) => {
              const one = records[set.id];
              if (!one || typeof one.hash !== "string" || !Array.isArray(one.cells) || one.current !== cellsSignature(set)) return [];
              const at2 = one.changedAt ?? one.at;
              return [[set.id, { hash: one.hash, cells: one.cells, ...typeof at2 === "string" ? { at: at2 } : {} }]];
            })
          );
          return Response.json({
            ...manifest2,
            sets: manifest2.sets.map((set) => held.has(set.id) ? { ...set, note: held.get(set.id).note } : set),
            ...await (async () => {
              const canvases = await capturedCanvases(SHOTS, registry, at);
              return { uses: partUses(canvases), useCounts: partScreenCounts(canvases) };
            })(),
            ...Object.keys(previous).length > 0 ? { previous } : {}
          });
        }
        const note = params.get("note");
        if (note) {
          const held = manifest2 && SYSTEM_ID.test(systemSet) ? (await heldNotes(dir, slug, manifest2)).get(systemSet) : void 0;
          if (!held || held.note.id !== note) return new Response("Not found", { status: 404 });
          return new Response(new Uint8Array(held.bytes), {
            headers: { "content-type": "image/png", "cache-control": "public, max-age=31536000, immutable" }
          });
        }
        const cell = params.get("cell") ?? "";
        const before2 = params.get("previous");
        if (before2) {
          const one = (await systemPreviousRecord(dir, at))[systemSet];
          if (!one || one.hash !== before2 || !one.cells.includes(cell) || !SYSTEM_ID.test(systemSet)) return new Response("Not found", { status: 404 });
          try {
            const bytes = await fs3.readFile(at(path3.join(systemPreviousFolder(dir), systemSet, `${cell.replace(/\//g, "--")}.png`)));
            return new Response(new Uint8Array(bytes), { headers: { "content-type": "image/png", "cache-control": "public, max-age=31536000, immutable" } });
          } catch {
            return new Response("Not found", { status: 404 });
          }
        }
        const known2 = manifest2?.sets.find((set) => set.id === systemSet)?.blocks.some((block) => cell in block.cells);
        if (!known2 || !SYSTEM_ID.test(systemSet)) return new Response("Not found", { status: 404 });
        try {
          const bytes = await fs3.readFile(at(path3.join(SYSTEM_SHOTS, systemSet, `${cell.replace(/\//g, "--")}.png`)));
          return new Response(new Uint8Array(bytes), {
            headers: { "content-type": "image/png", "cache-control": "public, max-age=31536000, immutable" }
          });
        } catch {
          return new Response("Not captured", { status: 404 });
        }
      }
      const cleanup = params.get("cleanup");
      if (cleanup) {
        let file = null;
        try {
          file = JSON.parse(await fs3.readFile(at(CLEANUP_FILE), "utf8"));
        } catch {
          file = null;
        }
        if (cleanup === "1") {
          if (!file || !Array.isArray(file.items)) return Response.json({ items: [] });
          const canvases = await capturedCanvases(SHOTS, registry, at);
          return Response.json({ ...file, uses: cleanupUses(file.items, canvases, partUses(canvases)), instances: cleanupInstances(file.items, canvases) });
        }
        const named = (file?.items ?? []).some((item) => (item.pictures ?? []).some((one) => one.src === `_cleanup/${cleanup}`));
        if (!named || !/^[\w.-]+\.png$/.test(cleanup)) return new Response("Not found", { status: 404 });
        try {
          const bytes = await fs3.readFile(at(path3.join(CLEANUP_SHOTS, cleanup)));
          return new Response(new Uint8Array(bytes), { headers: { "content-type": "image/png", "cache-control": "no-store" } });
        } catch {
          return new Response("Not captured", { status: 404 });
        }
      }
      if (params.get("screens") === "1") {
        return Response.json({
          canvas: slug,
          /* The canvas's own copy, so the copy checker can hold it to the same rules as everything else. */
          title: declaration.title,
          note: declaration.note,
          groups: declaration.flows.map((flow) => ({
            id: flow.id,
            title: flow.title,
            note: flow.note,
            /* Whether this flow is a comparison set (drawn in the grouped view only). Served so the
               oracle's user-flow rule knows which groups claim to be journeys at all. */
            groupedOnly: flow.groupedOnly ?? false,
            ...flow.reference ? { reference: true } : {},
            ...flow.app ? { app: flow.app } : {},
            /* The flow's own edges, so the oracle can judge each flow as a flow: one whose every edge is a
               condition is a state chain (see the action-edge rule). */
            edges: flow.edges.map((edge) => ({
              from: edge.from,
              to: edge.to,
              label: edge.label ?? null,
              /* Both halves of the origin-completeness rule travel to the oracle: which press edges
                 declared where their press lives, and which declared why they cannot. */
              origin: edge.origin ?? null,
              noOrigin: edge.noOrigin ?? null
            }))
          })),
          viewport: declaration.viewport,
          /* A redesign's canvas: the oracle holds every frame to naming its original (`unsaidOriginalProblems`). */
          ...declaration.redesign ? { redesign: true } : {},
          /* The declared sections travel with the screens, because the oracle checks one against the other. */
          kinds: declaration.kinds ?? null,
          /* The open questions, each naming the screen it departs from. Served so the oracle can enforce
             the original-first rule: every panel opens with today's design. */
          explorations: (declaration.explorations ?? []).map((one) => ({
            id: one.id,
            original: one.original ?? null,
            ...one.pages ? { pages: true } : {},
            directions: one.screens.filter((screen) => !screen.under).length,
            /* Each screen's `under`, so the oracle can hold every step to an option in the same panel:
               the layout reports the orphan as a problem; the oracle makes it a failure. `marks` for the same
               reason: a highlight must sit inside its picture. */
            screens: one.screens.map((screen) => ({
              id: screen.id,
              under: screen.under ?? null,
              marks: screen.marks ?? [],
              stickyOn: screen.stickyOn ?? null,
              evidence: screen.evidence ?? [],
              /* What today's screen of the same state is, or null for nothing today. Left out of the JSON when
                 the declaration never said (undefined), which the oracle refuses. */
              ...screen.redesigns === void 0 ? {} : { redesigns: screen.redesigns }
            }))
          })),
          /* Canvas-wide forbidden text (overlay tripwire): served, or the capture never hears of it. */
          forbid: declaration.forbid ?? [],
          /* What the person asked to leave out of the coverage, and copy the code never renders (`CanvasDeclaration.coverage`). */
          coverage: declaration.coverage ?? {},
          /* What the capture does to the page's data on every frame (`CanvasDeclaration.network`, where `writes: "abort"` lives).
             Served, or the oracle's Open pass photographs a page whose saves are not aborted. */
          network: declaration.network ?? [],
          /* Where a removed frame's comments go (`CanvasDeclaration.successors`). Served, or the capture cannot
             move them and the oracle cannot tell a homeless pin from one that has a place to land. */
          successors: declaration.successors ?? {},
          /**
           * Every declared field is served, because the capture and the oracle read their screens from here: a field copied
           * one by one is a field a new declaration option can be missing from, and then the capture never hears of it. Only
           * defaults (`SCREEN_DEFAULTS`) and what is computed or normalized are set here. Both views are served: an
           * exploration's directions are captured exactly like a flow's screens.
           */
          screens: allScreens(declaration).map(({ screen, view, groupId, app }) => ({
            ...SCREEN_DEFAULTS,
            ...Object.fromEntries(Object.entries(screen).filter(([, value]) => value !== void 0)),
            /* The app the frame is taken from (`app` on the screen or its flow), so the capture and the check open it there. */
            ...app ? { app } : {},
            view,
            /* The group the frame is drawn in, so a comment moved to a successor frame is filed under it. */
            flowId: groupId,
            /* Null for an explanation frame (nothing to capture). */
            /* A pinned frame with steps is photographed from its pinned address, then its steps; Open lands the same way. */
            url: screenUrl(screen.route, screen.state),
            openUrl: screenUrl(screen.route, screen.state),
            explainKind: screen.explain ? screen.explainKind ?? "outside" : null,
            expect: toList(screen.expect),
            expectMissing: toList(screen.expectMissing),
            network: screen.network ?? [],
            device: screen.device ?? DEFAULT_DEVICE,
            /* What the screen's device is photographed at, resolved, so the capture needs no `devices` map. */
            deviceViewport: viewportFor(screen, declaration),
            /* The declared origins of this screen's outgoing edges, which the capture measures. */
            origins: declaration.flows.flatMap(
              (flow) => flow.edges.filter((edge) => edge.from === screen.id && edge.origin).map((edge) => ({ to: edge.to, origin: edge.origin }))
            )
          }))
        });
      }
      const evidenceFile = params.get("evidence");
      if (evidenceFile) {
        const named = allScreens(declaration).some(
          ({ screen }) => (screen.evidence ?? []).some((one) => one.file === evidenceFile)
        );
        if (!named || evidenceFile.includes("/") || evidenceFile.includes("\\"))
          return new Response("Not found", { status: 404 });
        try {
          const bytes = await fs3.readFile(at(path3.join(EVIDENCE, slug, evidenceFile)));
          const type = evidenceFile.endsWith(".png") ? "image/png" : evidenceFile.endsWith(".webp") ? "image/webp" : "image/jpeg";
          return new Response(new Uint8Array(bytes), {
            headers: { "content-type": type, "cache-control": "no-cache" }
          });
        } catch {
          return new Response("Not found", { status: 404 });
        }
      }
      const referenceFile = params.get("reference");
      if (referenceFile) {
        const named = allScreens(declaration).some(({ screen }) => (screen.references ?? []).some((one) => one.file === referenceFile));
        const inside = path3.normalize(referenceFile);
        if (!named || referenceFile.includes("\\") || path3.isAbsolute(inside) || inside.split(path3.sep).includes(".."))
          return new Response("Not found", { status: 404 });
        try {
          const bytes = await fs3.readFile(at(path3.join(EVIDENCE, slug, inside)));
          const type = /\.png$/i.test(inside) ? "image/png" : /\.webp$/i.test(inside) ? "image/webp" : "image/jpeg";
          return new Response(new Uint8Array(bytes), { headers: { "content-type": type, "cache-control": "no-cache" } });
        } catch {
          return new Response("Not found", { status: 404 });
        }
      }
      const coverTheme = params.get("cover");
      if (coverTheme === "dark" || coverTheme === "light") {
        try {
          const bytes = await fs3.readFile(at(path3.join(SHOTS, slug, `cover-${coverTheme}.png`)));
          return new Response(new Uint8Array(bytes), { headers: { "content-type": "image/png", "cache-control": "public, max-age=31536000, immutable" } });
        } catch {
          return new Response("Not found", { status: 404 });
        }
      }
      const id = params.get("id");
      if (!id) {
        const file = await manifest(SHOTS, slug, at);
        return file ? Response.json(await withPrevious(dir, slug, file, at)) : Response.json(
          {
            error: `Nothing captured yet. Run: node <skill>/tool/capture.mjs --canvas ${slug}`
          },
          { status: 404 }
        );
      }
      const known = allScreens(declaration).some(
        ({ screen }) => screen.id === id
      );
      if (!known) return new Response("Not found", { status: 404 });
      const before = params.get("previous");
      if (before) {
        const record = (await previousRecord(dir, slug, at))[id];
        if (!record || record.hash !== before) return new Response("Not found", { status: 404 });
        try {
          const bytes = await fs3.readFile(at(path3.join(previousFolder(dir, slug), `${id}.webp`)));
          return new Response(new Uint8Array(bytes), {
            headers: { "content-type": "image/webp", "cache-control": "public, max-age=31536000, immutable" }
          });
        } catch {
          return new Response("Not found", { status: 404 });
        }
      }
      const shots = path3.join(SHOTS, slug);
      const small = params.get("size") === "small" ? await fs3.readFile(at(path3.join(shots, "small", `${id}.webp`))).catch(() => null) : null;
      try {
        const bytes = small ?? await fs3.readFile(at(path3.join(shots, `${id}.webp`)));
        return new Response(new Uint8Array(bytes), {
          headers: {
            "content-type": "image/webp",
            /* Immutable is honest here: the canvas asks with the shot's content hash in the query, so a
               recaptured screen is a different URL rather than the same one with new bytes. */
            "cache-control": "public, max-age=31536000, immutable"
          }
        });
      } catch {
        return new Response("Not captured", { status: 404 });
      }
    }
  };
}
export {
  commentsRoute,
  refusal,
  shotsRoute
};
