/**
 * design-canvas core: the pictures a reviewer attaches to a comment's words. Plain JavaScript and pure, so the page, the comments
 * route, the prompts and the tools read one rule.
 *
 * A picture is pasted or dropped into a comment box and belongs to the round of words it was added with: the comment's current
 * words (`attachments` on the record), an earlier round (`attachments` on its `history` entry), or the reviewer's answer in the
 * box (`attachments` on a `reply`), any number of them. Its file sits beside the comment's own picture, `comments/<slug>/<id>-a<n>.<ext>`, holding the
 * bytes exactly as given. What a picture is comes from its own bytes, never from its name or a declared type.
 */

/**
 * The largest picture, in bytes. A round of words takes any number of pictures; this ceiling is only there so a wrong file (a
 * video, a raw photo) is refused before it is read.
 */
export const MAX_ATTACHMENT_BYTES = 50 * 1024 * 1024;
/** The longest original name kept with a picture. */
export const MAX_ATTACHMENT_NAME = 200;
/** A picture waits here, by a token, until the save that names it moves it beside the comment: `comments/<slug>/.pending/`. */
export const PENDING_FOLDER = ".pending";

/** The kinds a picture may be, by the extension its file is written with. */
export const ATTACHMENT_TYPES = { png: "image/png", jpg: "image/jpeg", webp: "image/webp", gif: "image/gif" };

/** An attached picture's file name inside the comment's folder: the comment id, `-a`, its number, and its kind. */
export const ATTACHMENT_FILE = /^(c\d+)-a(\d+)\.(png|jpg|webp|gif)$/;

/** An attached picture's path as a record holds it, repo-relative: the only shape a prompt or a listing prints. */
export const ATTACHMENT_PATH = /^design-canvas\/comments\/[a-z0-9][a-z0-9-]*\/c\d+-a\d+\.(?:png|jpg|webp|gif)$/;

const ascii = (bytes, from, to) => String.fromCharCode(...bytes.subarray(from, to));
const be16 = (bytes, at) => (bytes[at] << 8) | bytes[at + 1];
const le16 = (bytes, at) => bytes[at] | (bytes[at + 1] << 8);
const le24 = (bytes, at) => bytes[at] | (bytes[at + 1] << 8) | (bytes[at + 2] << 16);
const be32 = (bytes, at) => ((bytes[at] << 24) >>> 0) + ((bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3]);

/** What the first bytes of a file say it is (`png`, `jpg`, `webp`, `gif`), or null. Enough for the page to refuse early. */
export function kindOf(bytes) {
  if (!bytes || bytes.length < 12) return null;
  if (bytes[0] === 0x89 && ascii(bytes, 1, 4) === "PNG" && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a) return "png";
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "jpg";
  if (ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 12) === "WEBP") return "webp";
  if (ascii(bytes, 0, 6) === "GIF87a" || ascii(bytes, 0, 6) === "GIF89a") return "gif";
  return null;
}

/** A JPEG's size from its first frame header, or null. Markers are walked by their lengths, never searched for. */
function jpegSize(bytes) {
  let at = 2;
  while (at + 4 <= bytes.length) {
    if (bytes[at] !== 0xff) return null;
    const marker = bytes[at + 1];
    if (marker === 0xff) {
      at += 1;
      continue;
    }
    /* Markers with no length: the start, restarts and the temporary marker. */
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      at += 2;
      continue;
    }
    if (marker === 0xd9 || marker === 0xda) return null;
    const length = be16(bytes, at + 2);
    if (length < 2) return null;
    const frame = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (frame) return at + 9 <= bytes.length ? { width: be16(bytes, at + 7), height: be16(bytes, at + 5) } : null;
    at += 2 + length;
  }
  return null;
}

/** A WebP's size from its first chunk (lossy, lossless or extended), or null. */
function webpSize(bytes) {
  if (bytes.length < 30) return null;
  const chunk = ascii(bytes, 12, 16);
  if (chunk === "VP8 ") {
    if (bytes[23] !== 0x9d || bytes[24] !== 0x01 || bytes[25] !== 0x2a) return null;
    return { width: le16(bytes, 26) & 0x3fff, height: le16(bytes, 28) & 0x3fff };
  }
  if (chunk === "VP8L") {
    if (bytes[20] !== 0x2f) return null;
    return {
      width: 1 + (((bytes[22] & 0x3f) << 8) | bytes[21]),
      height: 1 + (((bytes[24] & 0x0f) << 10) | (bytes[23] << 2) | ((bytes[22] & 0xc0) >> 6)),
    };
  }
  if (chunk === "VP8X") return { width: 1 + le24(bytes, 24), height: 1 + le24(bytes, 27) };
  return null;
}

/**
 * What a picture's bytes are: its kind (`ext`), its type and its size in pixels, or null when they are not a PNG, JPEG, WebP or
 * GIF whose size can be read. Read from the bytes alone.
 */
export function pictureOf(bytes) {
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

/**
 * Why a picture's original name cannot be kept, or null. The name is shown and listed, never used as a path, and still refused
 * when it looks like one: a separator, a dot name, a control character, or longer than `MAX_ATTACHMENT_NAME`.
 */
export function nameProblem(name) {
  if (typeof name !== "string" || !name.trim()) return "a picture's name is text";
  if (name.length > MAX_ATTACHMENT_NAME) return `a picture's name is at most ${MAX_ATTACHMENT_NAME} characters`;
  if (/[/\\]/.test(name) || /[\u0000-\u001f\u007f]/.test(name) || /^\.+$/.test(name.trim())) return "a picture's name is a plain file name, never a path";
  return null;
}

const listOf = (value) => (Array.isArray(value) ? value.filter((one) => one && typeof one.file === "string") : []);

/**
 * Every picture attached to a comment, in the order its rounds were written: each earlier round's (its words', then its answer's
 * in the box), then the current words', then the current answer's. `round` is the round's number (1 is the oldest), `reply` whether
 * it came with the reviewer's answer in the box rather than with the words.
 */
export function attachmentsIn(comment) {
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

/**
 * The pictures the agent showed in a comment's box: those of a question's or an answer's words (`pictures`) and of each of its
 * options (`optionPictures`, one list per option), now and in earlier rounds (`answerPictures` and `optionPictures` on a round for its
 * answer, its `question` as asked). Stored like the reviewer's, in the same folder and numbering, and kept apart from them: a
 * hand-off lists only what the reviewer attached.
 */
export function agentPicturesIn(comment) {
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

/** The files of every picture a comment's record names: the reviewer's and the agent's. */
export const attachmentFilesOf = (comment) => [...attachmentsIn(comment).map((one) => one.attachment), ...agentPicturesIn(comment)].map((one) => one.file);
