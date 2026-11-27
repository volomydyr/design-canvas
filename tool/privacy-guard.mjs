/**
 * design-canvas: the person's own words stay out of everything a repository shares.
 *
 * The person's messages are theirs: they stay in the chat and in the canvas's own records (the design-canvas/ folder, which the
 * install keeps out of git), never in a file git tracks or would commit, and never in a commit message. The hook (`hook.mjs`)
 * asks this module before an edit, a shell write and a `git commit`; this module only reads and compares, it decides nothing
 * about which files count.
 *
 * What counts as a copy: RUN words in a row (12), compared after normalizing (lower case, punctuation and spacing dropped, curly
 * apostrophes made straight). Twelve keeps ordinary shared phrasing out ("change the label to Save and close it" is nine words),
 * while a sentence of a note copied whole, or a long clause of one, is caught. Only the text an edit adds is judged: a run the
 * file already held is not new.
 *
 * What counts as the person's message: a transcript entry the person typed (a `user` entry that is not a tool result, not a
 * skill's or the harness's text (`isMeta`), not a summary, not a subagent's prompt (`isSidechain`), and, where the entry says
 * where it came from, one whose `origin.kind` is `human`), and a message they sent while the agent was working, which the
 * transcript keeps as a `queued_command` attachment (counted only when its `origin.kind` is `human`: the same attachment also
 * carries peer messages and task notifications). The harness's own wrappers are taken out (system reminders, slash-command
 * names, local command output, task notifications), and so is the text given to `/compact` (the summary the agent drafts for
 * the next context; other commands' arguments stay the person's words), and so is a shell command the person ran with `!`
 * (`bash-input`): that is a line of code, not their notes. Text the person put in quotation marks, backticks or a code block is left out too: that is
 * an exact string handed over for use (a label, a line of code, an error), not their notes.
 *
 * A hook that fires inside a subagent is given the session's transcript, not the subagent's own, so the person's messages are
 * read there too, and the subagent's task (an Agent call in the session's transcript, an `isSidechain` entry in its own) never
 * counts.
 *
 * Bounded: the transcript is read from its end, at most WINDOW bytes and MESSAGES messages, so a session of any length costs the
 * same. Anything that cannot be read gives no words, and so no refusal.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { closeSync, openSync, readSync, statSync } from "node:fs";

/** Words in a row that make a copy. */
export const RUN = 12;
/** How much of a transcript's end is read, and how many of the person's messages at most. */
export const WINDOW = 32 * 1024 * 1024;
export const MESSAGES = 400;
const CHUNK = 4 * 1024 * 1024;

/* What a command line is made of rather than words: a file path (one that starts at a root, a home folder or a dot, holds two or
   more slashes or names a file, or a URL), a file name with an extension, a variable set for a command, and a flag with the
   plain value after it. A text in quotes after a flag (a commit's -m "...") is words and stays. */
const FILE_END = /\.(?:[cm]?[jt]sx?|json|jsonl|md|mdx|sh|zsh|py|rb|go|rs|swift|kt|kts|java|dart|ya?ml|toml|lock|log|txt|html?|css|scss|png|jpe?g|webp|gif|svg|pdf|plist|xml|gradle|xcodeproj|xcworkspace|apk|ipa)$/i;
const WRAPPING = /^[([{<'"`“‘]+|[)\]}>'"`”’,;:.!?]+$/g;
function codeToken(token) {
  const bare = token.replace(WRAPPING, "");
  if (!bare) return false;
  if (/^[A-Z][A-Z0-9_]*=/.test(bare) || /^\w+:\/\//.test(bare) || bare.includes("\\")) return true;
  if (FILE_END.test(bare) && /^[\w@~./-]+$/.test(bare)) return true;
  if (!bare.includes("/")) return false;
  return /^(?:~|\.{1,2}\/|\/)/.test(bare) || (bare.match(/\//g) ?? []).length >= 2 || /\.\w{1,6}(?:\/|$)/.test(bare);
}
const FLAG = /(^|\s)--?[A-Za-z][\w-]*(?:=\S*|\s+(?![-"'“‘(<$])[^\s"'“‘]+)?(?=\s|$)/g;

/**
 * A text without the parts of a command line that are not words: a tool's path, its flags and the ids handed to them, a file
 * path on its own. Pasted from a terminal or a report they are not the person's notes, and named in a command being judged they
 * are not a copy of them. Taken out of both, so the person's prose around them still meets itself.
 */
export function withoutCode(text) {
  return String(text ?? "")
    .replace(FLAG, "$1 ")
    .split(/(\s+)/)
    .map((token) => (codeToken(token) ? " " : token))
    .join("");
}

/** The words of a text, normalized: lower case, letters and digits only, an apostrophe kept inside a word, code left out (`withoutCode`). */
export function wordsOf(text) {
  return withoutCode(text)
    .toLowerCase()
    .replace(/[‘’ʼ]/g, "'")
    .match(/[\p{L}\p{N}]+(?:'[\p{L}\p{N}]+)*/gu) ?? [];
}

/* The harness's own wrappers in a typed entry: never the person's words. */
const WRAPPERS = /<(system-reminder|command-name|command-message|local-command-stdout|local-command-stderr|local-command-caveat|bash-input|bash-stdout|bash-stderr|task-notification)>[\s\S]*?<\/\1>/g;
/* Exact strings handed over: a code block, a backtick span, a span in straight or curly double quotes. */
const HANDED = /```[\s\S]*?```|`[^`\n]*`|"[^"\n]*"|“[^”\n]*”/g;

/* The text given to /compact is the summary carried into the next context, which the agent drafts for the person to paste: it
   is not their notes. Only /compact's arguments are left out; the arguments of any other command stay the person's words. */
const COMPACT = /<command-name>\/compact<\/command-name>/;
const COMMAND_ARGS = /<command-args>[\s\S]*?<\/command-args>/g;

/** A typed message's own words: the harness's wrappers, the text given to /compact and the person's quoted strings taken out. */
export function ownWords(text) {
  const typed = String(text ?? "");
  return (COMPACT.test(typed) ? typed.replace(COMMAND_ARGS, " ") : typed)
    .replace(WRAPPERS, " ")
    .replace(/<\/?[a-z][\w-]*>/g, " ")
    .replace(HANDED, " ");
}

/** The text of a message's content: a string, or the text parts of a list. */
function textOf(content) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return null;
  return content
    .filter((one) => one?.type === "text" && typeof one.text === "string")
    .map((one) => one.text)
    .join("\n");
}

/** The text of a transcript line when it is a message the person typed, else null. */
export function personText(line) {
  if ((!line.includes('"user"') && !line.includes('"queued_command"')) || line.includes('"tool_result"')) return null;
  let entry;
  try {
    entry = JSON.parse(line);
  } catch {
    return null;
  }
  if (entry?.isSidechain) return null;
  if (entry?.type === "attachment") {
    /* A message sent while the agent was working; the same attachment carries peer messages and task notifications. */
    const queued = entry.attachment;
    if (queued?.type !== "queued_command" || queued.isMeta || queued.origin?.kind !== "human") return null;
    if ((queued.commandMode ?? "prompt") !== "prompt") return null;
    return textOf(queued.prompt);
  }
  if (entry?.type !== "user" || entry.isMeta || entry.isCompactSummary) return null;
  if (entry.origin && typeof entry.origin === "object" && "kind" in entry.origin && entry.origin.kind !== "human") return null;
  return textOf(entry.message?.content);
}

/** The person's messages in a transcript, newest first, read backward within WINDOW bytes and MESSAGES messages. */
export function personMessages(file, { window = WINDOW, messages = MESSAGES } = {}) {
  const out = [];
  let fd;
  try {
    fd = openSync(file, "r");
    const size = statSync(file).size;
    const floor = Math.max(0, size - window);
    let end = size;
    let carry = Buffer.alloc(0);
    while (end > floor && out.length < messages) {
      const start = Math.max(floor, end - CHUNK);
      const buffer = Buffer.alloc(end - start);
      readSync(fd, buffer, 0, buffer.length, start);
      const joined = Buffer.concat([buffer, carry]);
      /* The first line of a chunk may be cut: it waits for the chunk before it, unless this chunk starts the window. */
      const cut = start === floor ? -1 : joined.indexOf(0x0a);
      if (cut === -1 && start !== floor) {
        carry = joined;
        end = start;
        continue;
      }
      const lines = joined.subarray(cut + 1).toString("utf8").split("\n");
      for (let at = lines.length - 1; at >= 0 && out.length < messages; at -= 1) {
        const text = personText(lines[at]);
        if (text) out.push(text);
      }
      carry = cut === -1 ? Buffer.alloc(0) : joined.subarray(0, cut);
      end = start;
    }
  } catch {
    /* Unreadable: what was read so far. */
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
  return out;
}

/** Every run of RUN words in a list of words, as one string each. */
function runsOf(words) {
  const runs = new Set();
  for (let at = 0; at + RUN <= words.length; at += 1) runs.add(words.slice(at, at + RUN).join(" "));
  return runs;
}

/** The runs of the person's own words in a transcript, or an empty set when there are none or it cannot be read. */
export function personRuns(file, options) {
  if (typeof file !== "string" || file === "") return new Set();
  const runs = new Set();
  for (const text of personMessages(file, options)) for (const run of runsOf(wordsOf(ownWords(text)))) runs.add(run);
  return runs;
}

/**
 * The longest stretch of `after` (a text) made of the person's runs that `before` did not already hold, as
 * `{ count, words }`, or null. `runs` is `personRuns(...)`, or a function that returns it, called only when `after` is long enough.
 */
export function copiedRun(after, before, runs) {
  const words = wordsOf(after);
  if (words.length < RUN) return null;
  const theirs = typeof runs === "function" ? runs() : runs;
  if (!theirs || theirs.size === 0) return null;
  const had = runsOf(wordsOf(before));
  let best = null;
  let from = -1;
  let last = -1;
  const close = () => {
    if (from < 0) return;
    const count = last + RUN - from;
    if (!best || count > best.count) best = { count, words: words.slice(from, last + RUN) };
    from = -1;
  };
  for (let at = 0; at + RUN <= words.length; at += 1) {
    const run = words.slice(at, at + RUN).join(" ");
    if (theirs.has(run) && !had.has(run)) {
      if (from < 0) from = at;
      last = at;
    } else close();
  }
  close();
  return best;
}

/** The first words of a copy, for a refusal: enough for the agent to find them, never the whole message. */
export const opening = (copy, shown = 8) => `${copy.words.slice(0, shown).join(" ")}${copy.words.length > shown ? " ..." : ""}`;
