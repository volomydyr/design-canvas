#!/usr/bin/env node
/**
 * design-canvas — the canvas's Claude Code hooks, one file for both events it is wired to.
 *
 * Runs from the skill (`<skill>/tool/hook.mjs --project <root>`): the hook entries the install writes in the project's
 * `.claude/settings.local.json` name this file by its absolute path and pass the project the event came from. Claude Code runs it with the event on stdin as JSON,
 * and it does one of these things:
 *
 *   PreToolUse, Bash                    The overlay (`overlay.mjs`), when the command runs git: files that gained local lines are
 *                                       registered with the filter before git reads them, and the explorations' option files are
 *                                       in the repository's exclude list (read from the record a canvas command wrote; the hook
 *                                       never loads the declaration). Where the project's git hooks live in its
 *                                       own folder, a push that carries canvas code is denied here, with one line per file.
 *                                       The parity records early warning: a command that writes the parity exceptions file, or
 *                                       writes mode: "simple" into the declaration, is denied with one line (`parityGuard`); the
 *                                       control is the check in parity.mjs.
 *                                       The shell write refusal: a command that writes an exploration option, its question map
 *                                       or the option registry is denied (an app file passes), judged by the files it writes
 *                                       (`exploreShellGuard`, shell-writes.mjs), and so is a canvas command in a session
 *                                       that has not loaded the skill since its last compaction (`skillGuard`), and so is a
 *                                       command that writes a run of the person's own words into a file git would commit, or a
 *                                       commit whose message holds one (`privacyShellGuard`). These and the push refusal are the
 *                                       only denies it prints for Bash, beside the go: `explore-map.mjs --go` runs only when the
 *                                       person typed a message after the call that ran --print (`goGuard`, explore-go.mjs);
 *                                       `--no-references` only after one typed after --ask-references (`noReferencesGuard`).
 *                                       The action checklists, when nothing above refused: each kind of important canvas action
 *                                       (a round or capture, snap, an exploration round, drain marking or answering, explore-map's
 *                                       round, removal and fold-in steps, the team page) gets that action's checklist from the
 *                                       skill's references/actions/ as context, never a refusal, once in a session and once more
 *                                       after each compaction (`checklistContext`). Where the transcript cannot be read or what
 *                                       was shown cannot be kept, the checklist goes along every time.
 *   PostToolUse, Bash                   The overlay, after a git command: local lines that no longer fit the updated files, and the
 *                                       hand-off list taken out of the code at a push, as context for the agent to act on and show.
 *                                       The parity bases, after any git command, and before a canvas command that runs the parity
 *                                       check: an exploration's base moves to the developers' newest commit when commits fetched
 *                                       from a remote changed its files since the base, however they arrived (a pull through the
 *                                       agent, a terminal or an editor, a merge finished with git commit, a reset). One line each.
 *                                       The option files, after a canvas command: the record it wrote goes in the exclude list.
 *                                       The option registry, after any command, rebuilt from the option files as they are now.
 *   PostToolUse, Write, Edit, MultiEdit The overlay: the edited file is registered and re-staged when only its local lines changed,
 *                                       so git does not call it modified and a pull from a terminal right after it goes through.
 *                                       After an edit of the declaration, the explorations' option files the record names go in the
 *                                       repository's exclude list (`keepOptionsLocal` in overlay.mjs), as they do before every git
 *                                       command, so no commit takes one. The record is data written by the last canvas command
 *                                       that loaded the declaration (`declarations.mjs`): loading it runs the declaration and what
 *                                       it imports, so no hook event ever does, and a pulled commit never runs on a git command.
 *   PreToolUse, Write, Edit, MultiEdit  The parity records early warning, always: an edit that adds a removal or simple-mode
 *                                       entry not recorded by parity.mjs, or a mode: "simple" line to the declaration, is denied
 *                                       with one line. The control is the check in parity.mjs, which refuses such an entry.
 *                                       The local marker, always: an edit that adds canvas code (an import from the canvas folder,
 *                                       a pin helper, a canvas build setting, a marker written wrong) to an app file on a line
 *                                       without the design-canvas:local marker is denied with one line saying how to mark it
 *                                       (`unmarkedCanvasLines` in overlay.mjs, the push scan's own rules).
 *                                       The explorer's flows, always: an edit that takes `<name>.flows` (or its import of the
 *                                       explorer's output) out of a canvas file reading generated/<slug>.json is denied with one
 *                                       line (`explorerFlowsGuard`); the control is the check's explorer rule.
 *                                       The copies guard, from the project's first Design System on: an edit that adds a
 *                                       hand-drawn copy of a Design System part (a raw control, or a new component whose root is
 *                                       one) is denied, naming the part (`copiesVerdict` in copies-guard.mjs). JSX files always;
 *                                       on another stack its own files too (`checkedAs`, by `stackFacts` in closure.mjs).
 *                                       The address read, always: an edit that adds a design-canvas:local line reading the canvas
 *                                       parameter from the page address instead of through the states file's helpers is denied,
 *                                       naming canvasCapturing() and canvasStateId() (`pinReadGuard`, `canvasParamReads` in overlay.mjs).
 *                                       The person's words, always: an edit that adds a run of the person's own words (from the
 *                                       transcript) to a file git tracks or would commit is denied (`privacyEditGuard`,
 *                                       privacy-guard.mjs); a file git ignores, the canvas folder among them, may keep them.
 *                                       The design skill, during an exploration: the directions, an option file, a direction's
 *                                       look files and, after the go, a subagent's app files (by an edit tool or a shell command
 *                                       that writes them) are denied until the agent making the call called the design skill
 *                                       (Impeccable, else frontend-design) itself, and a builder's until it opened one of its
 *                                       reference pictures (`designSkillGuard`, design-skill-guard.mjs).
 *                                       The action checklists, when no guard above refused: an edit of a canvas file or the
 *                                       canvases list, a question map, or an option file gets that kind's checklist as context,
 *                                       once in a session and once more after each compaction (`checklistContext`).
 *
 * It fails open, always. Anything that goes wrong (garbage on stdin, a typo in settings.json, git
 * missing, a file of the canvas that is missing or broken) ends in exit 0 with nothing on stdout. Exit code 2 is never used: in a
 * PreToolUse hook it blocks the action, so a broken check would stop all work in the project. That is why only `node:` modules are
 * imported at the top: a static import of a canvas file that is missing would fail before any handler exists. Everything else is
 * loaded with `await import(...)` inside the `try`.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/* The skill's tool folder, and the project the event is about: `--project` (the hook entry passes the project the event came
   from), else the git top of the working directory (`project-root.mjs`, loaded here inside a try so a missing file still fails
   open). A project without a canvas folder is not one this hook serves. */
const TOOLS = path.dirname(fileURLToPath(import.meta.url));
let where = null;
/* How a printed line names a tool (`toolCommand` in project-root.mjs). */
let toolCommand = (name) => `node ${path.join(TOOLS, name)}`;
try {
  const roots = await import("./project-root.mjs");
  where = roots.projectFrom();
  toolCommand = roots.toolCommand;
} catch {
  where = null;
}
if (!where || !existsSync(where.canvasDir)) process.exit(0);
const CANVAS_DIR = where.canvasDir;
const ROOT = where.root;

/* ------------------------------------------------------------------ the skill check */

/**
 * Has this session loaded the skill since its last compaction? A compaction keeps only the start of a loaded skill (Claude Code
 * restores a copy cut at 20,000 characters), so a load counts only when it comes after the transcript's last compact boundary line
 * (`compactionKey`). The transcript is read backward from the end, line by line, and the first of the two found decides: a load
 * passes, the boundary refuses. Nothing before the last compaction is read, so a long session costs one read of what followed it.
 *
 * What counts as a load (`loadKind`): the Skill tool's or the slash command's load (the skill's text, opening with its base
 * directory, as a message of its own), Claude Code's answer that the skill is already loaded, or Reads of SKILL.md whose results
 * together reach the file's last line (`readCoverage`): in parts with offset and limit, or whole when the reading tool did not cut
 * it. A Read counts for the lines its result shows, so a whole-file Read the tool cut at its size cap counts only that far, and a
 * Read with no result counts for nothing.
 * A load counts only when the folder it names is the one this hook runs from, symlinks resolved (`skillLoadedIn` in reminders.mjs):
 * the folder's name decides nothing, and with two installed copies only this one's load counts. A load of another copy, with none
 * of this one since the last compaction, is refused with a line naming both folders and this copy's SKILL.md (`otherCopyLine`).
 * The copy restored at a compaction, the request dumps, the compaction's summary, a load quoted in a tool's result, and a command or
 * a Read of a few lines that only names SKILL.md are not. A line that is not a transcript record is judged by its words alone.
 *
 * What the last read found is kept with the size it read up to and a print of the bytes just before that size, a transcript only
 * grows: a load in `rounds/skill-sessions.json`, a refusal in `rounds/skill-misses.json` (scratch). The next check reads only the
 * bytes added since, and none at the same size; a shorter transcript, or one whose bytes at that size changed, was replaced and is
 * read again. Records in another form are not used. No transcript, or one that cannot be read, says nothing about the skill rather
 * than guess.
 */
const SKILL_CHUNK = 8 * 1024 * 1024;
const ALREADY_LOADED = /Skill \/?(?:design-canvas:)?design-canvas is already loaded/;
/* Words without which a line holds no load and no other copy's load: the cheap test before a line is parsed. */
const LOAD_WORDS = ["Base directory for this skill", "SKILL.md", "is already loaded"];
const mayLoad = (text) => LOAD_WORDS.some((words) => text.includes(words));
const SESSIONS_FILE = path.join(CANVAS_DIR, "rounds", "skill-sessions.json");
const MISSES_FILE = path.join(CANVAS_DIR, "rounds", "skill-misses.json");

/**
 * What one transcript line is to the skill check: `{ kind: "load" }`, `{ kind: "other", folder }` (a load of another installed copy
 * of the skill), `{ kind: "restored" }` (the copy a compaction keeps), or null. `marks.shows(text)` says whether text holds a load of
 * this copy, `marks.other(text)` names another copy's folder it loads, or null.
 */
function loadKind(line, marks) {
  if (!mayLoad(line) || (!marks.shows(line) && !marks.other(line))) return null;
  /* The texts in a line where a load is written: a user message of its own, or a Read's input. */
  const judge = (texts) => {
    if (texts.some((text) => marks.shows(text))) return { kind: "load" };
    const folder = texts.map((text) => marks.other(text)).find(Boolean);
    return folder ? { kind: "other", folder } : null;
  };
  let entry;
  try {
    entry = JSON.parse(line);
  } catch {
    return judge([line]);
  }
  if (entry?.type === "attachment") return marks.shows(line) ? { kind: "restored" } : null;
  const message = entry?.message;
  const content = typeof message === "string" ? message : message?.content;
  const items = Array.isArray(content) ? content : [];
  if (entry?.type === "user" && entry.isCompactSummary !== true) {
    if (typeof content === "string") return judge([content]);
    return judge(items.filter((item) => item?.type === "text" && typeof item.text === "string").map((item) => item.text));
  }
  if (entry?.type === "assistant") return judge(items.filter((item) => item?.type === "tool_use" && item.name === "Read").map((item) => JSON.stringify(item.input ?? {})));
  return null;
}

/**
 * The latest load or compaction between `from` (a line's start) and `size`, read backward: `{ mark: "load" | "compaction" | null,
 * restored, other, whole }`, where `restored` says a restored copy of the skill followed that compaction, `other` names the folder of
 * the latest load of another copy after it (or null), and `whole` says the file ends at a line's end. Null when the file cannot be
 * read.
 */
function latestSkillMark(file, from, size, marks, readBefore = []) {
  let fd;
  const reading = readCoverage(marks.reads, readBefore);
  try {
    fd = openSync(file, "r");
    let end = size;
    let carry = Buffer.alloc(0);
    let restored = false;
    let other = null;
    let whole = null;
    while (end > from) {
      const start = Math.max(from, end - SKILL_CHUNK);
      const buffer = Buffer.alloc(end - start);
      readSync(fd, buffer, 0, buffer.length, start);
      if (whole === null) whole = buffer[buffer.length - 1] === 0x0a;
      const joined = carry.length > 0 ? Buffer.concat([buffer, carry]) : buffer;
      /* The first piece may be cut by the chunk: it goes with the next chunk read, unless this chunk starts the range. */
      const cut = start === from ? -1 : joined.indexOf(0x0a);
      if (cut === -1 && start !== from) {
        carry = joined;
        end = start;
        continue;
      }
      const lines = joined.subarray(cut + 1);
      if (lines.includes("compact_boundary") || lines.includes("tool_result") || LOAD_WORDS.some((words) => lines.includes(words))) {
        const each = lines.toString("utf8").split("\n");
        for (let at = each.length - 1; at >= 0; at -= 1) {
          if (compactionKey(each[at]) !== null) return { mark: "compaction", restored, other, whole, read: [] };
          const read = reading.line(each[at]);
          if (read === "load") return { mark: "load", restored, other, whole };
          if (read) other ??= read;
          const kind = loadKind(each[at], marks);
          if (kind?.kind === "load") return { mark: "load", restored, other, whole };
          if (kind?.kind === "other") other ??= kind.folder;
          if (kind?.kind === "restored") restored = true;
        }
      }
      carry = cut === -1 ? Buffer.alloc(0) : joined.subarray(0, cut);
      end = start;
    }
    return { mark: null, restored, other, whole: whole ?? true, read: reading.own() };
  } catch {
    return null;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

/**
 * Reads of a SKILL.md, met line by line from the transcript's end: a Read's result comes after its call, so the lines each result
 * shows are kept by the call's id until the call is met. `line(text)` answers "load" once the Reads of this copy's SKILL.md reach its
 * last line, the folder of another installed copy whose SKILL.md a Read reached, or null.
 */
function readCoverage(reads, readBefore = []) {
  const shown = new Map();
  const parts = new Map(reads && Array.isArray(readBefore) && readBefore.length > 0 ? [[reads.own, readBefore.filter((one) => Array.isArray(one) && one.length === 2)]] : []);
  const ownLast = reads ? reads.lines(reads.own) : null;
  return {
    /** The lines of this copy's SKILL.md read so far, as [from, to] pairs. */
    own: () => (reads ? (parts.get(reads.own) ?? []) : []),
    line(text) {
      if (!reads) return null;
      if (text.includes('"tool_result"') && text.includes('"tool_use_id"') && /\d(?:\\t|→)/.test(text)) {
        try {
          const entry = JSON.parse(text);
          for (const item of Array.isArray(entry?.message?.content) ? entry.message.content : []) {
            if (item?.type !== "tool_result" || typeof item.tool_use_id !== "string") continue;
            const body = typeof item.content === "string" ? item.content : (Array.isArray(item.content) ? item.content : []).map((one) => (typeof one?.text === "string" ? one.text : "")).join("\n");
            const range = reads.linesOf(body);
            if (range) shown.set(item.tool_use_id, range);
          }
        } catch {
          /* Not a record: nothing read. */
        }
        return null;
      }
      if (!text.includes("SKILL.md") || !text.includes('"Read"')) return null;
      let entry;
      try {
        entry = JSON.parse(text);
      } catch {
        return null;
      }
      if (entry?.type !== "assistant") return null;
      let other = null;
      for (const item of Array.isArray(entry?.message?.content) ? entry.message.content : []) {
        if (item?.type !== "tool_use" || item.name !== "Read") continue;
        const folder = reads.ofRead(item.input);
        const range = folder ? shown.get(item.id) : null;
        if (!folder || !range) continue;
        parts.set(folder, [...(parts.get(folder) ?? []), range]);
        if (folder === reads.own) {
          if (ownLast !== null && reads.covers(parts.get(folder), ownLast)) return "load";
        } else if (reads.isCopy(folder)) other ??= folder;
      }
      return other;
    },
  };
}

/** A print of the 64 bytes before `size`, so a transcript replaced by another of the same or a greater size is told apart. */
function endPrint(file, size) {
  let fd;
  try {
    fd = openSync(file, "r");
    const length = Math.min(size, 64);
    const buffer = Buffer.alloc(length);
    readSync(fd, buffer, 0, length, size - length);
    return createHash("sha256").update(buffer).digest("hex").slice(0, 16);
  } catch {
    return null;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

/** A record of transcripts, `{ [file]: value }`; empty when missing, unreadable or in another form. */
function skillRecord(file) {
  try {
    const read = JSON.parse(readFileSync(file, "utf8"));
    return read && typeof read === "object" && !Array.isArray(read) ? read : {};
  } catch {
    return {};
  }
}

/** Keeps `value` for `transcript` in one record, and takes the transcript out of the other when that record holds it. */
function rememberSkill(keep, value, other, transcript) {
  try {
    const kept = skillRecord(keep);
    delete kept[transcript];
    kept[transcript] = value;
    mkdirSync(path.dirname(keep), { recursive: true });
    writeFileSync(keep, `${JSON.stringify(Object.fromEntries(Object.entries(kept).slice(-50)), null, 2)}\n`);
    const others = skillRecord(other);
    if (transcript in others) {
      delete others[transcript];
      writeFileSync(other, `${JSON.stringify(others, null, 2)}\n`);
    }
  } catch {
    /* Not remembered; the next check reads again. */
  }
}

/**
 * `{ state, other }`: the state is "loaded" (or nothing can be told), "missing" (never loaded since the last compaction, or at all) or
 * "compacted" (loaded, then compacted); `other` is the folder of another installed copy the session loaded instead since the last
 * compaction, or null. Records are kept per copy (`root`), so a record one copy's hook wrote never answers for another's.
 */
function skillState(file, { skillLoadedIn, otherSkillIn, OWN_SKILL, skillReadOf, linesOf, skillLines, covers, isCanvasSkill }) {
  if (typeof file !== "string" || file === "") return { state: "loaded", other: null };
  const marks = {
    shows: (text) => skillLoadedIn(text) || ALREADY_LOADED.test(text),
    other: (text) => otherSkillIn(text),
    reads: skillReadOf ? { own: OWN_SKILL, ofRead: skillReadOf, linesOf, lines: skillLines, covers, isCopy: isCanvasSkill } : null,
  };
  let size;
  try {
    size = statSync(file).size;
  } catch {
    return { state: "loaded", other: null };
  }
  const load = skillRecord(SESSIONS_FILE)[file];
  const miss = skillRecord(MISSES_FILE)[file];
  const kept = (one) =>
    Number.isInteger(one?.size) && one.size <= size && one.root === OWN_SKILL && one.end === endPrint(file, one.size) ? one.size : -1;
  const loadAt = kept(load);
  const missAt = kept(miss);
  const known =
    loadAt < 0 && missAt < 0
      ? null
      : loadAt >= missAt
        ? { at: loadAt, state: "loaded", other: null }
        : { at: missAt, state: miss.compacted === true ? "compacted" : "missing", other: typeof miss.other === "string" ? miss.other : null };
  if (known && known.at === size) return { state: known.state, other: known.other };
  /* The lines of SKILL.md read before a refusal count together with the ones read after it: the refusal keeps them. */
  const found = latestSkillMark(file, known ? known.at : 0, size, marks, known?.state === "loaded" ? [] : (miss?.read ?? []));
  if (found === null) return { state: "loaded", other: null };
  const state =
    found.mark === "load" ? "loaded" : found.mark === "compaction" ? (found.restored ? "compacted" : "missing") : known ? known.state : "missing";
  const other = state === "loaded" ? null : (found.other ?? (found.mark === null ? (known?.other ?? null) : null));
  /* Kept only at a line's end, so the next read starts on a whole line. */
  const end = found.whole ? endPrint(file, size) : null;
  if (end !== null) {
    if (state === "loaded") rememberSkill(SESSIONS_FILE, { size, end, root: OWN_SKILL }, MISSES_FILE, file);
    else
      rememberSkill(
        MISSES_FILE,
        { size, end, root: OWN_SKILL, compacted: state === "compacted", ...(other ? { other } : {}), ...(found.read?.length ? { read: found.read } : {}) },
        SESSIONS_FILE,
        file,
      );
  }
  return { state, other };
}

/** A canvas command in a session that has not loaded the skill since its last compaction is refused: the skill decides how it is used. */
async function skillGuard(input) {
  try {
    const reminders = await import("./reminders.mjs");
    const command = input.tool_input?.command;
    if (typeof command !== "string" || reminders.canvasCommandsIn(command).length === 0) return null;
    const { state, other } = skillState(input.transcript_path, reminders);
    if (state === "loaded") return null;
    const line = other ? reminders.otherCopyLine(other) : state === "compacted" ? reminders.SKILL_COMPACTED_LINE : reminders.SKILL_LINE;
    return `design-canvas: refused. ${line}`;
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ the overlay */

/** The overlay's answer for a git command, `{ context, deny }`. Its failures say nothing, like every branch here. */
async function overlay(input) {
  try {
    const { agentHook } = await import("./overlay.mjs");
    process.chdir(ROOT);
    return agentHook(input);
  } catch {
    return {};
  }
}

/**
 * The project's option record (`adapter.option`, tool/platforms/index.mjs): how its option files are named and what registry they
 * need. Today's `.tsx` record when the project has no adapter file or its adapter cannot be read.
 */
async function projectOption() {
  const { loadAdapter, TODAY_OPTION } = await import("./explore-map.mjs");
  try {
    return (await loadAdapter(ROOT))?.option ?? TODAY_OPTION;
  } catch {
    return TODAY_OPTION;
  }
}

/**
 * An exploration's option files, kept out of every commit (`keepOptionsLocal` in overlay.mjs): before a git command, so `git add`
 * never takes one, and after an edit of the declaration or a canvas command, so a commit from a terminal right after it does not
 * either. Only the record in `rounds/option-files.json` is read; the declaration is never loaded from here. Silent.
 */
/** The option registry rebuilt from the files as they are now, so an option moved, renamed or removed never breaks the option pages. */
async function optionRegistry() {
  try {
    if (!existsSync(path.join(CANVAS_DIR, "project", "explore"))) return;
    const { writeOptionRegistry } = await import("./option-lint.mjs");
    writeOptionRegistry(CANVAS_DIR, { option: await projectOption() });
  } catch {
    /* The registry stays as it was; the next round writes it. */
  }
}

async function optionsLocal() {
  try {
    const { keepOptionsLocal } = await import("./overlay.mjs");
    process.chdir(ROOT);
    await keepOptionsLocal(CANVAS_DIR);
  } catch {
    /* The list stays as it was. */
  }
}

/* ------------------------------------------------------------------ the parity bases */

const gitLines = (args) => {
  const run = spawnSync("git", ["-C", ROOT, ...args], { encoding: "utf8", maxBuffer: 1 << 28 });
  return run.status === 0 ? run.stdout.split("\n").filter(Boolean) : null;
};
const revs = (args) => gitLines(["rev-list", ...args]) ?? [];

/**
 * The values a fetch, a pull or a clone wrote into the remote-tracking refs' logs: what the remote had when this clone last asked it.
 * A push writes there too, and is left out, so the designer's own pushed commits are not taken for the developers'. Null when the refs
 * keep no log (then every remote-tracking commit counts).
 */
function fetchedTips() {
  const tips = new Set();
  let logged = false;
  for (const ref of gitLines(["for-each-ref", "--format=%(refname)", "refs/remotes"]) ?? []) {
    for (const line of gitLines(["log", "-g", "--format=%H%x09%gs", ref, "--"]) ?? []) {
      logged = true;
      const [sha, subject = ""] = line.split("\t");
      if (/^(?:fetch|pull|clone)\b/.test(subject)) tips.add(sha);
    }
  }
  return logged ? [...tips] : null;
}

/**
 * The bases follow the developers, however their commits arrived. For each exploration's base: the commits checked out now that the
 * base does not have and that a fetch brought (this clone's own commits, pushed or not, are not among them until the developers build
 * on them). When any
 * of them changed the files the base lists, the base moves to the newest of them, so parity compares the option with the developers'
 * version of those files and never asks for what they removed. Manifests are written under each canvas's capture lock; a canvas whose
 * capture is running gets the command to move it by hand. Returns one line per base.
 */
async function followBases() {
  const { filesAt, headCommit, readManifest } = await import("./parity.mjs");
  const head = headCommit(ROOT);
  if (!head) return [];
  let slugs = [];
  try {
    slugs = readdirSync(path.join(CANVAS_DIR, "shots"), { withFileTypes: true }).filter((one) => one.isDirectory() && !one.name.startsWith("_")).map((one) => one.name);
  } catch {
    return [];
  }
  const fetched = fetchedTips();
  const theirsSince = new Map();
  const theirs = (base) => {
    if (!theirsSince.has(base)) theirsSince.set(base, new Set(fetched === null ? revs(["--remotes", "--not", base]) : fetched.length > 0 ? revs([...fetched, "--not", base]) : []));
    return theirsSince.get(base);
  };
  const lines = [];
  const { lockHolder, takeLock } = await import("./recapture.mjs");
  for (const slug of slugs) {
    const manifest = readManifest(CANVAS_DIR, slug);
    const moves = [];
    for (const [id, record] of Object.entries(manifest.bases ?? {})) {
      const files = record?.files ?? [];
      if (typeof record?.commit !== "string" || files.length === 0 || record.commit === head) continue;
      const brought = theirs(record.commit);
      if (brought.size === 0) continue;
      const changed = files.filter((rel) => revs([head, "--not", record.commit, "--", rel]).some((sha) => brought.has(sha)));
      if (changed.length === 0) continue;
      const tip = revs(["--topo-order", head, "--not", record.commit]).find((sha) => brought.has(sha));
      if (tip) moves.push({ id, tip, changed });
    }
    if (moves.length === 0) continue;
    const lock = path.join(CANVAS_DIR, "rounds", slug, "capture.lock");
    if (!takeLock(lock)) {
      for (const one of moves)
        lines.push(
          `design-canvas: the developers' commits changed files of exploration ${shown(one.id)} on ${named(slug)}, and its base did not move because a capture of ${named(slug)} is running (pid ${Number(lockHolder(lock)) || "unknown"}): ` +
            (PLAIN.test(slug) && PLAIN.test(one.id) ? `${toolCommand("parity.mjs")} --canvas ${slug} --exploration ${one.id} --base ${one.tip.slice(0, 12)}` : `move it with parity.mjs --base ${one.tip.slice(0, 12)} once the capture ends`),
        );
      continue;
    }
    try {
      const fresh = readManifest(CANVAS_DIR, slug);
      for (const one of moves) {
        const record = fresh.bases?.[one.id];
        if (!record) continue;
        fresh.bases[one.id] = { ...record, commit: one.tip, files: filesAt(ROOT, record, one.tip), movedAt: new Date().toISOString() };
        lines.push(`design-canvas: the base of exploration ${shown(one.id)} on ${named(slug)} moved to ${one.tip.slice(0, 12)}, the pulled commit, because it changed ${one.changed.slice(0, 2).map(named).join(", ")}${one.changed.length > 2 ? ` and ${one.changed.length - 2} more` : ""}`);
      }
      writeFileSync(path.join(CANVAS_DIR, "shots", slug, "manifest.json"), `${JSON.stringify(fresh, null, 2)}\n`, "utf8");
    } finally {
      rmSync(lock, { force: true });
    }
  }
  return lines;
}

/* Only a plain name (letters, digits, dash, underscore) is ever put into a command line the hook prints. Any other name from a
   manifest or a path is shown as quoted data. */
const PLAIN = /^[A-Za-z0-9_-]+$/;
const shown = (text) => JSON.stringify(String(text).replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, " ").slice(0, 200));
const named = (text) => (/^[\w./@[\]-]+$/.test(String(text)) ? String(text) : shown(text));

/* The tools' folder as a command line names it: this file's own, wherever the skill sits, or any `design-canvas/` or
   `design-canvas/tool/` folder (the skill under its usual name, or a command an older text still names). */
const TOOLS_IN = `(?:${TOOLS.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/|design-canvas/(?:tool/)?)`;

/* A canvas command, which may have loaded the declaration and rewritten the option files record. */
const CANVAS_COMMAND = new RegExp(`${TOOLS_IN}[\\w-]+\\.mjs\\b`);

/* A canvas command that runs the parity check: the bases are brought up to date before it. */
const RUNS_PARITY = new RegExp(`${TOOLS_IN}(?:parity|round|preflight|capture|capture-run|check-canvas)\\.mjs\\b`);

/** Does this command line run git? Asked of the overlay's parser, which reads the subcommand; a plain word match when it is missing. */
async function runsGit(command) {
  try {
    const { gitCommands } = await import("./overlay.mjs");
    return gitCommands(command).length > 0;
  } catch {
    return /\bgit\b/.test(command);
  }
}

/** The bases' lines for this Bash event, or null. Like every branch here, a failure says nothing. */
async function basesFor(input, event) {
  try {
    const command = String(input.tool_input?.command ?? "");
    const due = event === "PostToolUse" ? await runsGit(command) : RUNS_PARITY.test(command);
    if (!due) return null;
    const lines = await followBases();
    return lines.length > 0 ? lines.join("\n") : null;
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ the parity records guard */

const EXCEPTIONS = "design-canvas/project/parity-exceptions.json";
const MODE_REFUSED = `design-canvas: refused, mode: "simple" turns the parity check off for an exploration, so it is recorded only by ${toolCommand("parity.mjs")} --canvas <slug> --exploration <id> --mode simple`;
const WRITTEN_BY_TOOL = `design-canvas: refused, removal and simple-mode entries in design-canvas/project/parity-exceptions.json are written only by ${toolCommand("parity.mjs")} (--remove <file:line> or --mode simple)`;

/** The tool's records an exceptions file's text holds, or null when the text is not a list. */
function recordsIn(text, isToolRecord) {
  try {
    const list = JSON.parse(text);
    return Array.isArray(list) ? list.filter(isToolRecord) : null;
  } catch {
    return null;
  }
}

/** The file after a Write, Edit or MultiEdit, or null when it cannot be told. */
function afterEdit(tool, params, before) {
  const apply = (text, edit) => {
    if (typeof edit?.old_string !== "string" || typeof edit?.new_string !== "string") return null;
    if (edit.old_string === "") return text === "" ? edit.new_string : null;
    if (!text.includes(edit.old_string)) return null;
    return edit.replace_all ? text.split(edit.old_string).join(edit.new_string) : text.replace(edit.old_string, () => edit.new_string);
  };
  if (tool === "Write") return typeof params.content === "string" ? params.content : null;
  if (tool === "Edit") return apply(before, params);
  if (!Array.isArray(params.edits)) return null;
  let text = before;
  for (const edit of params.edits) {
    text = apply(text, edit);
    if (text === null) return null;
  }
  return text;
}

/** Is the file system under the project case-insensitive (the same folder under another case)? */
function caseInsensitive() {
  try {
    const flipped = ROOT.replace(/[A-Za-z]/g, (ch) => (ch === ch.toLowerCase() ? ch.toUpperCase() : ch.toLowerCase()));
    return flipped !== ROOT && existsSync(flipped) && statSync(flipped).ino === statSync(ROOT).ino;
  } catch {
    return false;
  }
}

/** A path inside the project, as git would name it: links resolved, its true case, and folded where the file system ignores case. */
function projectPath(file) {
  const resolve = (at) => {
    try {
      return realpathSync.native(at);
    } catch {
      const parent = path.dirname(at);
      return parent === at ? at : path.join(resolve(parent), path.basename(at));
    }
  };
  const rel = path.relative(resolve(ROOT), resolve(path.resolve(file))).split(path.sep).join("/");
  return caseInsensitive() ? rel.toLowerCase() : rel;
}

/**
 * An early warning, not the control. The local agent has the machine's shell, so no refusal here can bind it: the check in
 * parity.mjs is the control, and refuses any entry it did not record (its `sig`, checked by `recordProblem`, which this imports
 * so both judge an entry the same way). This only says so earlier, before an edit or a shell command that would write one by
 * hand. A shell command is read by its words, which no filter reads completely. Anything that goes wrong allows the action.
 */
async function parityGuard(input) {
  try {
    const { isToolRecord, recordProblem, simpleModeLines } = await import("./parity.mjs");
    const params = input.tool_input ?? {};
    if (input.tool_name === "Bash") {
      const command = String(params.command ?? "");
      const writes = /(?:^|[^0-9&>])>{1,2}(?!\s*\/dev\/null)|\btee\b|\b(?:sed|perl)\b[^|;&]*\s-i|\b(?:cp|mv|truncate|dd|install|ln)\b|\b(?:node|python3?|ruby|perl|deno|bun|awk)\b/;
      const parityCommand = /design-canvas\/parity\.mjs\b/.test(command);
      if (!parityCommand && /parity-exceptions\.json/i.test(command) && writes.test(command)) return WRITTEN_BY_TOOL;
      if (!parityCommand && /design-canvas\/project\//i.test(command) && simpleModeLines(command) > 0 && writes.test(command)) return MODE_REFUSED;
      return null;
    }
    if (typeof params.file_path !== "string") return null;
    const rel = projectPath(params.file_path);
    const folded = caseInsensitive() ? (text) => text.toLowerCase() : (text) => text;
    if (!rel.startsWith(folded("design-canvas/project/"))) return null;
    const full = path.resolve(params.file_path);
    const before = existsSync(full) ? readFileSync(full, "utf8") : "";
    const after = afterEdit(input.tool_name, params, before);
    if (after === null) return null;
    if (rel === folded(EXCEPTIONS)) {
      const had = new Set((recordsIn(before, isToolRecord) ?? []).map((one) => JSON.stringify(one)));
      const added = (recordsIn(after, isToolRecord) ?? []).filter((one) => !had.has(JSON.stringify(one)));
      const bad = added.map(recordProblem).find(Boolean);
      return bad ? `${WRITTEN_BY_TOOL}: ${bad}` : null;
    }
    return simpleModeLines(after) > simpleModeLines(before) ? MODE_REFUSED : null;
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ the local marker */

/** A file's path relative to the project as the agent spelled it (links resolved), or null when it is not inside the project. */
function relInProject(file) {
  const rel = path.relative(realPath(ROOT), realPath(path.resolve(file))).split(path.sep).join("/");
  return rel === "" || rel === ".." || rel.startsWith("../") || path.isAbsolute(rel) ? null : rel;
}

/**
 * An edit that adds canvas code to an app file on a line without the local marker: refused with one line, so the agent marks it at
 * once instead of meeting the refusal at the push. The reading of a line is the overlay's (`unmarkedCanvasLines`). A file outside
 * the project, inside the canvas folders, or one git ignores (or no git at all) is never judged. Anything that goes wrong allows it.
 */
async function markerGuard(input) {
  try {
    const params = input.tool_input ?? {};
    if (typeof params.file_path !== "string") return null;
    const rel = relInProject(params.file_path);
    if (rel === null) return null;
    const { quoted, unmarkedCanvasLines } = await import("./overlay.mjs");
    const full = path.resolve(params.file_path);
    const before = existsSync(full) ? readFileSync(full, "utf8") : "";
    const after = afterEdit(input.tool_name, params, before);
    if (after === null) return null;
    const found = unmarkedCanvasLines(rel, before, after);
    if (found.length === 0) return null;
    /* Exit 1 is git's "not ignored" (a tracked file always is); 0 is ignored, anything else is no repository or an error. */
    if (spawnSync("git", ["-C", ROOT, "check-ignore", "-q", "--", rel], { stdio: "ignore" }).status !== 1) return null;
    const [first] = found;
    const more = found.length > 1 ? ` (and ${found.length - 1} more line(s) like it)` : "";
    const how = /marker/.test(first.what)
      ? "put the marker at the very end of the line, after the code, or make a hand-off note a comment line of its own"
      : "end that line with a design-canvas:local comment in the file's own comment syntax (// design-canvas:local, or {/* design-canvas:local */} inside JSX), or put the lines between a design-canvas:local begin comment line and a design-canvas:local end one";
    return `design-canvas: refused, line ${first.line} of ${quoted(rel)} adds ${first.what} without the design-canvas:local marker${more}, so a commit would carry it to the developers: ${how}, then edit again. The line, quoted as data: ${quoted(first.text, 160)}`;
  } catch {
    return null;
  }
}

/**
 * A local line in app code reads the canvas parameter only through the states file's helpers: an edit that adds a
 * design-canvas:local line reading it from the page address directly is refused, naming the helper to use
 * (`canvasParamReads` in overlay.mjs). Open carries the capture's address, so a change keyed on it reaches the reviewer's page.
 */
async function pinReadGuard(input) {
  try {
    const params = input.tool_input ?? {};
    if (typeof params.file_path !== "string") return null;
    const rel = relInProject(params.file_path);
    if (rel === null) return null;
    const { quoted, canvasParamReads } = await import("./overlay.mjs");
    const full = path.resolve(params.file_path);
    const before = existsSync(full) ? readFileSync(full, "utf8") : "";
    const after = afterEdit(input.tool_name, params, before);
    if (after === null) return null;
    const found = canvasParamReads(rel, before, after);
    if (found.length === 0) return null;
    const [first] = found;
    const more = found.length > 1 ? ` (and ${found.length - 1} more line(s) like it)` : "";
    return (
      `design-canvas: refused, line ${first.line} of ${quoted(rel)} is a design-canvas:local line that reads the canvas setting from the page address directly${more}. ` +
      "Open carries the same address as the capture, so whatever it changes for a photograph changes the page the reviewer opens too (a list cut to its first rows). " +
      "Gate a change meant only for the picture on canvasCapturing(), and read which state is pinned with canvasStateId(), which goes through canvasPinsAllowed(); both are in design-canvas/project/states.ts. " +
      `The line, quoted as data: ${quoted(first.text, 160)}`
    );
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ the person's words */

/*
 * The person's own words stay out of what the repository shares (privacy-guard.mjs reads and compares them): an edit that adds a
 * run of their words to a file git tracks or would commit is refused, and so is a shell command that writes one into such a file
 * and a commit whose message holds one. Files git never sees, the canvas folder among them, may keep them. Only files inside the
 * project are judged, and anything that goes wrong allows the action.
 */
const KEEP_THEM =
  "their exact words stay in the chat, or in the canvas's own records under design-canvas/, which git never sees";

/** Would git commit this path (tracked, or new and not ignored)? Exit 1 is git's "not ignored"; anything else is no. */
const gitWouldShare = (rel) => spawnSync("git", ["-C", ROOT, "check-ignore", "-q", "--", rel], { stdio: "ignore" }).status === 1;

async function privacyEditGuard(input) {
  try {
    const params = input.tool_input ?? {};
    if (typeof params.file_path !== "string") return null;
    const rel = relInProject(params.file_path);
    if (rel === null) return null;
    const { copiedRun, opening, personRuns } = await import("./privacy-guard.mjs");
    const full = path.resolve(params.file_path);
    const before = existsSync(full) ? readFileSync(full, "utf8") : "";
    const after = afterEdit(input.tool_name, params, before);
    if (after === null) return null;
    /* The transcript is read only for a long enough text in a file git would share. */
    const copy = copiedRun(after, before, () => (gitWouldShare(rel) ? personRuns(input.transcript_path) : null));
    if (!copy) return null;
    return (
      `design-canvas: refused, this edit puts ${copy.count} words in a row from the person's own messages into ${shown(rel)}, a file git tracks or would commit, so they would travel with the repository to everyone it is shared with. ` +
      `Say it in neutral words of your own (a comment carries only the reason a reader needs); ${KEEP_THEM}. The copied words begin: ${shown(opening(copy))}`
    );
  } catch {
    return null;
  }
}


async function privacyShellGuard(input) {
  try {
    const command = String(input.tool_input?.command ?? "");
    const { copiedRun, opening, personRuns, wordsOf, RUN } = await import("./privacy-guard.mjs");
    const cwd = typeof input.cwd === "string" && input.cwd ? input.cwd : ROOT;
    let runs;
    const theirs = () => (runs ??= personRuns(input.transcript_path));
    /* A commit's message: the command line (-m, a heredoc) and the file -F names. The whole line is judged, as a message can be
       built anywhere in it. */
    const { gitCommands } = await import("./overlay.mjs");
    const commits = gitCommands(command).filter((one) => one.sub === "commit");
    if (commits.length > 0) {
      const texts = [command];
      for (const { args } of commits)
        args.forEach((arg, at) => {
          const named = arg === "-F" || arg === "--file" ? args[at + 1] : /^--file=/.test(arg) ? arg.slice(7) : /^-F./.test(arg) ? arg.slice(2) : null;
          if (!named || named === "-") return;
          try {
            texts.push(readFileSync(path.resolve(cwd, named), "utf8").slice(0, 1 << 20));
          } catch {
            /* No such file: git refuses it too. */
          }
        });
      const copy = texts.map((text) => copiedRun(text, "", theirs)).find(Boolean);
      if (copy)
        return (
          `design-canvas: refused, this commit's message holds ${copy.count} words in a row from the person's own messages, and a commit carries them to everyone the repository is shared with. ` +
          `Write the message in neutral words of your own, then commit again. The copied words begin: ${shown(opening(copy))}`
        );
    }
    if (wordsOf(command).length < RUN) return null;
    const { shellWrites } = await import("./shell-writes.mjs");
    const isDir = (at) => {
      try {
        return statSync(at).isDirectory();
      } catch {
        return false;
      }
    };
    const root = realPath(ROOT);
    let target;
    for (const one of shellWrites(command, { cwd, isDir }).writes) {
      if (one.path === null) {
        target = "a file this reading cannot name (a variable, a substitution or a pattern), which may be one git would commit";
        break;
      }
      const full = realPath(one.path);
      if (!full.startsWith(root + path.sep)) continue;
      const rel = path.relative(root, full).split(path.sep).join("/");
      if (gitWouldShare(rel)) {
        target = `${shown(rel)}, a file git tracks or would commit`;
        break;
      }
    }
    if (!target) return null;
    const copy = copiedRun(command, "", theirs);
    if (!copy) return null;
    return (
      `design-canvas: refused, this command writes ${copy.count} words in a row from the person's own messages into ${target}, so they would travel with the repository to everyone it is shared with. ` +
      `Say it in neutral words of your own; ${KEEP_THEM}. The copied words begin: ${shown(opening(copy))}`
    );
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ the exploration guards */

/**
 * What an option is made of is checked where it is written. An option file reaches the project only through the edit tools, which
 * run the option check on the new text, refusing first an edit that leaves a file that parsed unparseable (`exploreEditGuard`); a shell command that writes an option, its question map or the option
 * registry by redirect, heredoc, tee, sed -i or a script's writeFileSync is refused, because nothing reads what it wrote. App files
 * are not judged here: the edit tools run no option check on them either, so a shell copy or edit of one (a port's `cp` or
 * `git show >`) is as checked as an edit. The canvas's own commands (snap, explore-round) write the registry and are let through.
 *
 * Two readings. `exploreShellGuard` first reads the files the command writes (shell-writes.mjs, with its `cd`s and literal
 * assignments worked out). A command whose every target is plain (a literal path, or a variable assigned one earlier in the
 * command, with no substitution, environment variable, glob, brace or `..`, not fed by a pipe, xargs or find), resolved to a path
 * outside the project in a folder that exists, with no link made, passes: a temp folder, a session scratchpad, another repository.
 * Otherwise a resolved target that is an option, a map or the registry is refused, and a command whose every target was worked
 * out passes, whatever its text names. A target that could not be worked out is refused when it is written from inside an
 * exploration's folder or the generated folder, and otherwise gets the text reading's verdict (`oldShellGuard`): a redirect's or
 * tee's target, a sed -i, perl -i, cp or mv segment, a write call's target or, for a variable target, the whole command, refused
 * when that names an option or registry path. The text reading alone decides when the first reading fails to load.
 */
/**
 * For each character of a command, whether the shell reads it as text rather than as an operator: inside quotes (a quoted grep
 * pattern can hold `>`), inside `$'...'` (where a backslash escapes the quote), or right after a backslash outside quotes.
 */
function quotedAt(command) {
  const inside = new Array(command.length).fill(false);
  let quote = null;
  for (let at = 0; at < command.length; at += 1) {
    const ch = command[at];
    if (quote) {
      inside[at] = true;
      if (ch === "\\" && (quote === '"' || quote === "$'")) {
        at += 1;
        if (at < command.length) inside[at] = true;
      } else if (ch === quote.slice(-1)) quote = null;
    } else if (ch === "\\") {
      inside[at] = true;
      at += 1;
      if (at < command.length) inside[at] = true;
    } else if (ch === "$" && command[at + 1] === "'") {
      quote = "$'";
      inside[at] = true;
      inside[(at += 1)] = true;
    } else if (ch === "'" || ch === '"') {
      quote = ch;
      inside[at] = true;
    }
  }
  return inside;
}
const SHELL_REFUSED =
  "design-canvas: refused, this reading could not tell which files this command writes (a name built as it runs, or a link it makes), " +
  "and it names an exploration's folder or the option registry. Write an option or a question map with the Write or Edit tool: the " +
  "option check runs there, and the canvas's own commands write the registry. Any other file can be written through a plain path";
/** Text that names an exploration's folder (its options and question map) or the option registry. */
const WRITES_OPTION = /design-canvas\/(?:project\/explore(?:\/|(?![\w.-]))|generated\/explore)/;
/** One quoted string and nothing else: no escape, no interpolation, no other quote inside. */
const ONE_LITERAL = /^(["'])[^"'`\\$\n]*\1$/;
/** Where a quoted string that opens at `at` closes, its escapes skipped; -1 when it never does. */
function quoteEnd(text, at) {
  for (let end = at + 1; end < text.length; end += text[end] === "\\" ? 2 : 1) if (text[end] === text[at]) return end;
  return -1;
}
/** A call's arguments, from the bracket that opens them: split at top-level commas, or null when the call never closes. */
function callArguments(text, open) {
  const args = [];
  let depth = 0;
  let from = open + 1;
  for (let at = open; at < text.length; at += 1) {
    const ch = text[at];
    if (ch === "'" || ch === '"' || ch === "`") {
      at = quoteEnd(text, at);
      if (at < 0) return null;
    } else if (ch === "(" || ch === "[" || ch === "{") depth += 1;
    else if (ch === ")" || ch === "]" || ch === "}") {
      depth -= 1;
      if (depth === 0) return [...args, text.slice(from, at)].map((one) => one.trim());
    } else if (ch === "," && depth === 1) {
      args.push(text.slice(from, at));
      from = at + 1;
    }
  }
  return null;
}
/**
 * What each write call in a text writes to: its first argument when that is one plain quoted path, else null, which means the
 * whole command is judged. Every call is read on its own, its arguments by their brackets, so one call never hides the next.
 * writeFile, writeFileSync, open with a mode that writes (or one that cannot be read), write_text and write_bytes.
 */
function writeTargets(text) {
  const out = [];
  for (const found of text.matchAll(/\b(writeFile(?:Sync)?|open)\s*\(/g)) {
    const args = callArguments(text, found.index + found[0].length - 1);
    if (!args) {
      out.push(null);
      continue;
    }
    if (found[1] === "open") {
      /* The mode is the argument named mode, else the second one when it is positional: `open(f, errors='ignore')` reads. */
      const named = args.find((one) => /^mode\s*=/.test(one));
      const second = args[1] !== undefined && !/^[A-Za-z_]\w*\s*=(?!=)/.test(args[1]) ? args[1] : "";
      const mode = named ? named.replace(/^mode\s*=\s*/, "") : second;
      if (!mode || (ONE_LITERAL.test(mode) && !/[wax+]/.test(mode))) continue;
    }
    out.push(ONE_LITERAL.test(args[0] ?? "") ? args[0].slice(1, -1) : null);
  }
  for (const _ of text.matchAll(/\.write_(?:text|bytes)\s*\(/g)) out.push(null);
  return out;
}
function oldShellGuard(input) {
  const command = String(input.tool_input?.command ?? "");
  if (/\b(?:snap|explore-round)\.mjs\b/.test(command)) return null;
  const judge = (text) => (WRITES_OPTION.test(text) ? SHELL_REFUSED : null);
  /* Only what the command writes to is judged: a redirect's or tee's target outside quotes, a sed -i or perl -i command's own
     segment, and the target of a write call inline (node -e, python -c), so a read whose output goes elsewhere passes. */
  const quoted = quotedAt(command);
  const unquote = (word) => word.replace(/^(["'])(.*)\1$/, "$2");
  const targets = [
    /* `>`, `>>`, `>|`, `1>`, `&>`: any redirect outside quotes, to whatever it names. */
    ...[...command.matchAll(/(>{1,2}[|!]?)\s*("[^"]+"|'[^']+'|[^\s;|&)]+)/g)]
      .filter((one) => !quoted[one.index] && command[one.index - 1] !== ">")
      .map((one) => unquote(one[2])),
    ...[...command.matchAll(/\btee\s+(?:-a\s+)?("[^"]+"|'[^']+'|[^\s;|&)]+)/g)].map((one) => unquote(one[1])),
    /* An in-place edit, a copy, a move or an install writes into the files its segment names. */
    ...command.split(/[;&|]+/).filter((segment) => /\b(?:sed|perl)\b[^|;&]*\s-i|(?:^|\s)(?:cp|mv|install|dd|ln)\s/.test(segment)),
    /* A write call is judged by its target alone only when that is one plain quoted path; a target built in a variable or a
       call (`open(p, "w")`, `path.join(out, "a.tsx")`) cannot be read alone, so the whole command is judged. */
    ...writeTargets(command).map((target) => target ?? command),
  ];
  for (const target of targets) {
    if (target === "/dev/null") continue;
    const verdict = judge(target);
    if (verdict) return verdict;
  }
  return null;
}

async function exploreShellGuard(input) {
  const command = String(input.tool_input?.command ?? "");
  if (/\b(?:snap|explore-round)\.mjs\b/.test(command)) return null;
  try {
    const { shellWrites } = await import("./shell-writes.mjs");
    const root = realPath(ROOT);
    const canvas = realPath(CANVAS_DIR);
    const isDir = (at) => {
      try {
        return statSync(at).isDirectory();
      } catch {
        return false;
      }
    };
    const cwd = typeof input.cwd === "string" && input.cwd ? input.cwd : ROOT;
    const { writes, links } = shellWrites(command, { cwd, isDir });
    const inside = (one) => realPath(one.path).startsWith(root + path.sep);
    const plain = (one) =>
      one.plain === true && one.path !== null && path.isAbsolute(one.path) && !/[*?[\]{}]/.test(one.text) && !one.text.split(/\/+/).includes("..");
    /* The one leniency: every target a plain path that lands outside the project, in a folder that exists, with no link made. */
    if (writes.length > 0 && !links && writes.every((one) => plain(one) && !inside(one) && existsSync(path.dirname(one.path)))) return null;
    /* Where in the canvas folder a path is, or null outside it. */
    const inCanvasOf = (full) => (full.startsWith(canvas + path.sep) ? path.relative(canvas, full).split(path.sep).join("/") : null);
    const GUARDED = /^(?:project\/explore\/|generated\/explore)/i;
    for (const one of writes) {
      if (one.path === null || !inside(one)) continue;
      const full = realPath(one.path);
      const rel = path.relative(root, full).split(path.sep).join("/");
      const inCanvas = inCanvasOf(full);
      if (inCanvas === null || !GUARDED.test(inCanvas)) continue;
      return /^project\/explore\/[^/]+\/map\.json$/i.test(inCanvas)
        ? `design-canvas: refused, this command writes ${rel}, an exploration's question map, from the shell. Write it with the Write or Edit tool; the round checks it when it starts`
        : `design-canvas: refused, this command writes ${rel}, an exploration option or its registry, from the shell, where nothing checks it. Write the file with the Write or Edit tool: the option check runs there, and the canvas's own commands write the registry`;
    }
    const unknown = writes.filter((one) => one.path === null);
    /* Every target worked out and none guarded: what the command's text names besides is not written. A link made by the same
       command can lead a path that looked unguarded into an exploration, so a command that makes one and names an exploration's
       folder anywhere is refused, and otherwise the text reading decides. */
    if (unknown.length === 0 && !links) return null;
    if (links && WRITES_OPTION.test(command)) return SHELL_REFUSED;
    /* A target the reading could not work out, written from inside an exploration's folder or the generated folder: it may
       well be an option there, whatever the text names. */
    const guardedFolder = (base) => {
      if (typeof base !== "string") return false;
      const inCanvas = inCanvasOf(realPath(base) + path.sep);
      return inCanvas !== null && /^(?:project\/explore|generated)(?:\/|$)/i.test(inCanvas);
    };
    if (unknown.some((one) => guardedFolder(one.base))) return SHELL_REFUSED;
  } catch {
    /* A reading that failed decides nothing: the text reading below does. */
  }
  return oldShellGuard(input);
}

/**
 * A canvas starts from the one command: a new canvas file (`project/canvases/<slug>.ts`) written by hand, reading nothing the
 * explorer or a question map generated, is refused where it is written. The preflight refuses one before its first capture too.
 */
function canvasFileGuard(input) {
  try {
    if (input.tool_name !== "Write" || typeof input.tool_input?.file_path !== "string") return null;
    const full = realPath(path.resolve(input.tool_input.file_path));
    const folder = realPath(path.join(CANVAS_DIR, "project", "canvases"));
    if (path.dirname(full) !== folder || !/^[a-z0-9][a-z0-9-]*\.ts$/.test(path.basename(full)) || existsSync(full)) return null;
    if (/generated\/(?:explore-)?[a-z0-9-]+\.json/.test(String(input.tool_input.content ?? ""))) return null;
    const slug = path.basename(full, ".ts");
    return (
      `design-canvas: refused, a canvas starts from the one command, never a hand-written file: ${toolCommand("snap.mjs")} --canvas ${slug} ` +
      "--routes /its-page (--start for the part asked for; several pages share one canvas only with --together). It writes this file; then add pins, data answers or frames beside what it generated, only for what it could not reach"
    );
  } catch {
    return null;
  }
}

/**
 * Hand-written frames add to the explorer's, never replace them: an edit of a canvas file that reads the explorer's output
 * (`import <name> from "../../generated/<slug>.json"` and `<name>.flows`) is refused when the text it leaves no longer has both.
 * The check holds the same rule frame by frame (`explorerProblems` in check-canvas.mjs); this says it where the edit is made.
 */
function explorerFlowsGuard(input) {
  try {
    const params = input.tool_input ?? {};
    if (!["Write", "Edit", "MultiEdit"].includes(input.tool_name) || typeof params.file_path !== "string") return null;
    const full = realPath(path.resolve(params.file_path));
    if (path.dirname(full) !== realPath(path.join(CANVAS_DIR, "project", "canvases")) || !full.endsWith(".ts") || !existsSync(full)) return null;
    const before = readFileSync(full, "utf8");
    const imported = /^import\s+(\w+)\s+from\s+["']((?:\.\.\/)+generated\/(?!explore-)[a-z0-9-]+\.json)["']/m.exec(before);
    const flows = imported ? new RegExp(`\\b${imported[1]}\\.flows\\b`) : null;
    if (!imported || !flows.test(before)) return null;
    const after = afterEdit(input.tool_name, params, before);
    if (after === null || (after.includes(imported[2]) && flows.test(after))) return null;
    return (
      `design-canvas: refused, this edit takes the explorer's frames out of ${path.relative(ROOT, full)}: hand-written frames go after ` +
      `\`...${imported[1]}.flows\`, never instead of it, and the check fails a canvas missing any frame the explorer reached. If the explorer reached too little, ` +
      `fix what blocked it (a first-visit popup, welcome dialog or promo goes into design-canvas/dismiss.json) and run ${toolCommand("snap.mjs")} again; a state to leave out is the explorer's --skip`
    );
  } catch {
    return null;
  }
}

/** The syntax errors in an option file's text, each with its line and message, as the project's TypeScript parses it. */
function syntaxErrors(ts, file, text) {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const found =
    source.parseDiagnostics ?? ts.transpileModule(text, { fileName: file, reportDiagnostics: true, compilerOptions: { jsx: ts.JsxEmit.Preserve } }).diagnostics ?? [];
  return found.map((one) => ({ line: source.getLineAndCharacterOfPosition(one.start ?? 0).line + 1, text: ts.flattenDiagnosticMessageText(one.messageText, " ") }));
}

/** The option check on the text an edit would leave in an option file, or null when the file is no option or the text passes. */
async function exploreEditGuard(input) {
  try {
    const params = input.tool_input ?? {};
    if (typeof params.file_path !== "string") return null;
    const full = path.resolve(params.file_path);
    /* Both sides with their links resolved, so a temp folder reached through a link (macOS /var) is still inside the project. Only
       a file under the explorations is read further, so no other edit loads the project's adapter. */
    if (!realPath(full).startsWith(path.join(realPath(CANVAS_DIR), "project", "explore") + path.sep)) return null;
    const { questionOfFile, lintOption, projectTypescript } = await import("./option-lint.mjs");
    const option = await projectOption();
    const owner = questionOfFile(realPath(CANVAS_DIR), realPath(full), option);
    if (!owner) return null;
    /* The checks below read TSX; another stack's options are checked by its adapter in the round (option-lint.mjs). */
    if ((option.ext ?? ".tsx") !== ".tsx") return null;
    const { readMap } = await import("./explore-map.mjs");
    const read = readMap(CANVAS_DIR, owner.slug);
    if (read.error) return `design-canvas: refused, ${read.error}: an option belongs to a question of the map`;
    const question = read.map.questions?.find((one) => one.id === owner.question);
    if (!question) return `design-canvas: refused, "${owner.question}" is no question of the ${owner.slug} map, so this file is no option of it`;
    const before = existsSync(full) ? readFileSync(full, "utf8") : "";
    const after = afterEdit(input.tool_name, params, before);
    if (after === null) return null;
    const ts = projectTypescript(ROOT);
    if (!ts) return null;
    /* Edits sent side by side are judged each on its own. A change made in two halves (an opening tag and its closing tag) breaks
       the parse with either half alone, so a parse this edit breaks is refused: neither half lands, and the file stays whole. A
       broken parse also reads as missing exports below, which would name the wrong problem. A file that already fails to parse is
       judged as before, so the edit that completes it passes. */
    const broken = syntaxErrors(ts, full, after);
    if (broken.length > 0 && syntaxErrors(ts, full, before).length === 0) {
      const oneEdit =
        input.tool_name === "Write"
          ? ""
          : ". Each edit is judged on its own, so when one change spans several places (an opening tag and its closing tag, a name and its import), make it in one edit (one Edit whose text spans them, a MultiEdit, or a Write of the whole file)";
      return `design-canvas: refused, the option file this edit leaves does not parse (${path.relative(ROOT, full)}:${broken[0].line}: ${broken[0].text}), and the option pages import it as soon as it is saved${oneEdit}`;
    }
    const { mustBeInScreen } = await import("./explore-map.mjs");
    const result = lintOption({ ts, root: ROOT, file: full, text: after, question, words: "", shared: owner.shared, inScreen: mustBeInScreen(question) });
    if (result.problems.length === 0) return null;
    /* The check reads the whole file this edit leaves; a later edit cannot be seen from here, and the option registry imports the
       file as soon as it is saved, so a name and its import changed apart leave the option pages broken in between. */
    const split =
      input.tool_name !== "Write" && result.problems.some((line) => /is not imported from anywhere$/.test(line))
        ? "\nThe check reads the whole file this edit leaves, and the option pages import it as soon as it is saved: change a name and its import in one edit (one Edit whose text spans both lines, a MultiEdit, or a Write of the whole file)"
        : "";
    return `design-canvas: refused, the option fails the option check (option-lint.mjs):\n${result.problems.map((line) => `  - ${line}`).join("\n")}${split}`;
  } catch {
    return null;
  }
}

/**
 * Comments are written only by the canvas and the skill's commands. An agent's edit into design-canvas/comments/ (the edit tools),
 * a shell command that calls the comments server, and any read or write of the machine's signing key are refused. The server
 * signs what it writes, so a call to it is the one change the signature could not tell from the reviewer's own. Every other
 * shell command on the review files passes, a write among them: the file's signature (`comment-file.mjs`) catches it at the next
 * read, which puts back the last version the canvas wrote and says so.
 */
const commentsRefused = () =>
  "design-canvas: refused, the reviewer's comments are written only by the canvas and the skill's own commands. Mark one done with " +
  `${toolCommand("drain.mjs")} --canvas <slug> --ids <id> --shown-on <id>:<frame>, answer a question with --answer-file, and read them with ` +
  "drain.mjs --canvas <slug> --list. Approving, reopening or writing a comment is the reviewer's, on the canvas page";

function commentsEditGuard(input) {
  const file = input.tool_input?.file_path;
  if (typeof file !== "string") return null;
  const full = realPath(path.resolve(file));
  const folder = realPath(path.join(CANVAS_DIR, "comments"));
  return full === folder || full.startsWith(folder + path.sep) || /parity-secret$/.test(full) ? commentsRefused() : null;
}

/** The comments server's address in a command, as written or with its quotes and escapes taken out (`comm""ents`). */
const COMMENTS_ROUTE = /api\/design-canvas\/comments\b/;

function commentsShellGuard(input) {
  const command = String(input.tool_input?.command ?? "");
  if (/parity-secret/.test(command)) return "design-canvas: refused, this machine's signing key is the canvas's own: nothing reads or writes it by hand";
  return COMMENTS_ROUTE.test(command) || COMMENTS_ROUTE.test(command.replace(/["'\\]/g, "")) ? commentsRefused() : null;
}

/**
 * The reviewer's go (explore-go.mjs): `explore-map.mjs --go` records that the reviewer answered the plan, so it runs only when the
 * transcript shows a message the person typed after the tool call that ran `--print` for that canvas. A tool's result, a skill's
 * load or the harness's own text is no answer. A transcript that cannot be read lets the command through: the tool still holds the
 * go to the plan that was shown.
 */
async function goGuard(input) {
  try {
    const command = String(input.tool_input?.command ?? "");
    const segment = command.split(/[;&|\n]+/).find((one) => /explore-map\.mjs\b/.test(one) && /(?:^|\s)--go(?=\s|$)/.test(one));
    if (!segment) return null;
    const slug = /(?:^|\s)--canvas(?:=|\s+)["']?([a-z0-9-]+)/.exec(segment)?.[1] ?? null;
    const { answeredInFile } = await import("./explore-go.mjs");
    const found = answeredInFile(input.transcript_path, slug);
    if (!found) return null;
    const { printed, answered } = found;
    if (answered) return null;
    const shown = slug ?? "<slug>";
    return printed
      ? `design-canvas: refused, the reviewer has not answered since the plan was shown (--print): end your turn with the directions in chat and wait for their answer. --go works once they have answered, also when their first message already said to go ahead`
      : `design-canvas: refused, --go records the reviewer's answer to the plan, and this session has not shown the ${shown} plan yet: run ${toolCommand("explore-map.mjs")} --canvas ${shown} --print, show the directions in chat, end your turn and wait for the answer. --go works once they have answered`;
  } catch {
    return null;
  }
}

/**
 * The reviewer's answer that they have no references (explore-go.mjs): `explore-map.mjs --no-references` runs only when the
 * transcript shows a message the person typed after the tool call that ran `--ask-references` for that canvas, the same test as the
 * go. A transcript that cannot be read lets the command through: the tool still refuses it without the recorded question.
 */
async function noReferencesGuard(input) {
  try {
    const command = String(input.tool_input?.command ?? "");
    const segment = command.split(/[;&|\n]+/).find((one) => /explore-map\.mjs\b/.test(one) && /(?:^|\s)--no-references(?=\s|$)/.test(one));
    if (!segment) return null;
    const slug = /(?:^|\s)--canvas(?:=|\s+)["']?([a-z0-9-]+)/.exec(segment)?.[1] ?? null;
    const { answeredInFile } = await import("./explore-go.mjs");
    const found = answeredInFile(input.transcript_path, slug, "--ask-references");
    if (!found || found.answered) return null;
    const shown = slug ?? "<slug>";
    return found.printed
      ? `design-canvas: refused, the reviewer has not answered since they were asked for references (--ask-references): end your turn and wait for their answer. --no-references records it only when they say they have none`
      : `design-canvas: refused, ask first and wait: run ${toolCommand("explore-map.mjs")} --canvas ${shown} --ask-references, show the question in chat, end your turn and wait for the answer. --no-references records it only when they say they have none`;
  } catch {
    return null;
  }
}

/**
 * The design skill (design-skill-guard.mjs): an exploration's directions, option files, look files and, after the go, a subagent's
 * app files are written only by an agent that called the design skill itself, and a builder opens its reference pictures first.
 * Returns `{ refuse }`, `{ note }` or null; a check that cannot run returns null.
 */
async function designSkillGuard(input, files) {
  try {
    if (!files.length) return null;
    const { designSkillVerdict } = await import("./design-skill-guard.mjs");
    return designSkillVerdict({ input, root: realPath(ROOT), canvasDir: realPath(CANVAS_DIR), files: files.map((file) => realPath(path.resolve(typeof input.cwd === "string" ? input.cwd : ROOT, file))) });
  } catch {
    return null;
  }
}
async function designShellFiles(input) {
  try {
    const { shellWrites } = await import("./design-skill-guard.mjs");
    return shellWrites(input.tool_input?.command, typeof input.cwd === "string" ? input.cwd : ROOT);
  } catch {
    return [];
  }
}

const deny =(event, reason) => process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: event, permissionDecision: "deny", permissionDecisionReason: reason } }));

/** Bash, before and after: the refusals, the overlay and the parity bases, printed as one hook output. */
async function bash(input) {
  const event = input.hook_event_name === "PostToolUse" ? "PostToolUse" : "PreToolUse";
  const texts = [];
  const refused = event === "PreToolUse" ? (await commentsShellGuard(input)) ?? (await parityGuard(input)) ?? (await exploreShellGuard(input)) ?? (await goGuard(input)) ?? (await noReferencesGuard(input)) ?? (await skillGuard(input)) ?? (await privacyShellGuard(input)) : null;
  if (refused) return void deny(event, refused);
  const design = event === "PreToolUse" ? await designSkillGuard(input, await designShellFiles(input)) : null;
  if (design?.refuse) return void deny(event, design.refuse);
  texts.push(design?.note ?? null);
  const command = String(input.tool_input?.command ?? "");
  if (event === "PreToolUse" ? await runsGit(command) : CANVAS_COMMAND.test(command)) await optionsLocal();
  if (event === "PostToolUse") await optionRegistry();
  const found = await overlay(input);
  if (found.deny && event === "PreToolUse") {
    process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: event, permissionDecision: "deny", permissionDecisionReason: found.deny } }));
    return;
  }
  texts.push(found.context ?? null);
  texts.push(await basesFor(input, event));
  /* An important action's checklist, as context; only reached when nothing above refused the command. */
  texts.push(event === "PreToolUse" ? await checklistContext(input) : null);
  const text = texts.filter(Boolean).join("\n\n");
  if (text) process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: event, additionalContext: text } }));
}

/* ------------------------------------------------------------------ paths */

/**
 * A path with its symlinks resolved, even when the file itself does not exist yet (a Write that creates it): the nearest existing
 * folder is resolved and the rest is put back. Node resolves this file's own location through symlinks (on macOS `/tmp` and `/var`
 * are links), while Claude Code reports the path the agent typed, so the two are compared resolved.
 */
function realPath(at) {
  try {
    return realpathSync(at);
  } catch {
    const parent = path.dirname(at);
    return parent === at ? at : path.join(realPath(parent), path.basename(at));
  }
}

/** The copies guard's record of its refusals (read by `readKnowledge` in components.mjs). */
const LOG_FILE = path.join(CANVAS_DIR, "rounds", "checks-log.jsonl");

/** One line in the log. A log that cannot be written never stops the check. */
function logLine(entry) {
  try {
    mkdirSync(path.dirname(LOG_FILE), { recursive: true });
    appendFileSync(LOG_FILE, JSON.stringify(entry) + "\n");
  } catch {
    /* Not logged: carry on. */
  }
}

/**
 * The copies guard (copies-guard.mjs): an edit that adds a hand-drawn copy of a Design System part is refused, from the
 * project's first Design System on; a project without one has nothing to name. Returns the refusal, or null.
 */
async function copiesGuard(input) {
  const params = input.tool_input ?? {};
  if (typeof params.file_path !== "string") return null;
  const rel = relInProject(params.file_path);
  if (!rel) return null;
  const manifestFile = path.join(CANVAS_DIR, "shots", "_system", "manifest.json");
  if (!existsSync(manifestFile)) return null;
  /* JSX on every project, as always; another stack's own files by its extra source extensions (`checkedAs` in copies-guard.mjs). */
  const exts = /\.(tsx|jsx)$/.test(rel) ? [] : (await import("./closure.mjs")).stackFacts(ROOT).sourceExts;
  const { checkedAs, copiesVerdict, rawJobs } = await import("./copies-guard.mjs");
  const judged = checkedAs(rel, exts);
  if (!judged) return null;
  /* Phone code is judged by the adapter's raw-control names; without an adapter that names them there is nothing to count. */
  let rawControls = null;
  if (judged === "calls") {
    const { adapterFor } = await import("./platforms/index.mjs");
    rawControls = (await adapterFor(ROOT))?.rawControls ?? null;
    if (!rawControls) return null;
  }
  const abs = path.join(ROOT, rel);
  let before = "";
  try {
    before = existsSync(abs) ? readFileSync(abs, "utf8") : "";
  } catch {
    return null;
  }
  const after = afterEdit(input.tool_name, params, before);
  if (typeof after !== "string") return null;
  /* Cheap first: an edit that adds no raw control and declares no component costs no index. A plain page's raw elements are all
     counted here: the part's classes come with the shared parts, read below. */
  const counting = { mode: judged === "classes" ? "markup" : judged, rawControls };
  const was = rawJobs(before, counting);
  const added = Object.entries(rawJobs(after, counting)).some(([job, n]) => n > (was[job] ?? 0));
  if (!added && !/(?:function\s+[A-Z]|const\s+[A-Z]\w*\s*(?::[^=]+)?=)/.test(params.new_string ?? params.content ?? JSON.stringify(params.edits ?? ""))) return null;
  const { readSettingsSafe } = await import("./project-settings.mjs");
  const { loadIndex, sharedParts } = await import("./components.mjs");
  const { settings } = readSettingsSafe(CANVAS_DIR);
  const index = await loadIndex({ root: ROOT, canvasDir: CANVAS_DIR, settings });
  const shared = sharedParts(index, JSON.parse(readFileSync(manifestFile, "utf8")));
  const verdict = copiesVerdict({ rel, before, after, shared, index, exts, rawControls });
  const at = new Date().toISOString();
  const mode = process.env.CANVAS_CHECKS_MODE === "log" ? "log" : "block";
  for (const one of verdict.refused) logLine({ at, tool: input.tool_name, file: rel, check: "copies", outcome: "refused", name: one.part, mode });
  return verdict.message && mode === "block" ? verdict.message : null;
}

/* ------------------------------------------------------------------ the action checklists */

/*
 * Before an important canvas action (`actionsInCommand` and `actionsForEdit` in reminders.mjs), the agent is handed that action's
 * checklist from the skill's references/actions/ as added context, never a refusal: a refusal made the agent repeat the same
 * call without changing it. Each kind of action is shown once in a session, and once more after each compaction of the
 * conversation, since a compaction drops what was shown before it. A compaction is the transcript's compact boundary line
 * (`lastCompaction`). Which kinds were shown since which compaction is kept in `rounds/checklists-shown.json` (scratch). It
 * fails open: when the transcript cannot be read, or what was shown cannot be kept, the checklist goes along every time.
 */
const SHOWN_FILE = path.join(CANVAS_DIR, "rounds", "checklists-shown.json");
const CHUNK = 8 * 1024 * 1024;
const BOUNDARY = Buffer.from('"compact_boundary"');

/** Is this transcript line the line Claude Code writes where it compacted the conversation? Its key (uuid, else the line), or null. */
function compactionKey(line) {
  if (!line.includes('"compact_boundary"')) return null;
  let entry;
  try {
    entry = JSON.parse(line);
  } catch {
    return null;
  }
  if (entry?.type !== "system" || entry.subtype !== "compact_boundary") return null;
  return typeof entry.uuid === "string" && entry.uuid ? entry.uuid : line;
}

/**
 * The last compaction in a transcript, as a key; "" when it has none; null when it cannot be read. Read from the end in chunks,
 * and a chunk without the boundary's words is skipped unsplit, so a long session costs one search of what follows its last
 * compaction.
 */
function lastCompaction(file) {
  let fd;
  try {
    fd = openSync(file, "r");
    let end = statSync(file).size;
    let carry = Buffer.alloc(0);
    while (end > 0) {
      const start = Math.max(0, end - CHUNK);
      const buffer = Buffer.alloc(end - start);
      readSync(fd, buffer, 0, buffer.length, start);
      const joined = Buffer.concat([buffer, carry]);
      /* The first piece may be cut by the chunk: it goes with the next chunk read, unless this chunk starts the file. */
      const cut = start === 0 ? -1 : joined.indexOf(0x0a);
      if (cut === -1 && start !== 0) {
        carry = joined;
        end = start;
        continue;
      }
      const whole = joined.subarray(cut + 1);
      if (whole.includes(BOUNDARY)) {
        const lines = whole.toString("utf8").split("\n");
        for (let at = lines.length - 1; at >= 0; at -= 1) {
          const key = compactionKey(lines[at]);
          if (key !== null) return key;
        }
      }
      carry = cut === -1 ? Buffer.alloc(0) : joined.subarray(0, cut);
      end = start;
    }
    return "";
  } catch {
    return null;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

/** The checklist texts of these actions, each the file's own text under one line naming it; a missing file is left out. */
function checklistTexts(actions, files) {
  const texts = [];
  for (const action of actions) {
    try {
      const body = readFileSync(path.join(path.dirname(TOOLS), "references", "actions", files[action]), "utf8").trim();
      texts.push({ action, text: `design-canvas checklist for this action (references/actions/${files[action]}), the skill's own rules:\n${body}` });
    } catch {
      /* No checklist file: nothing to hand over for it. */
    }
  }
  return texts;
}

/**
 * The important actions an edit is (`actionsForEdit` in reminders.mjs). A file in an exploration's folder that is no `.tsx` is
 * judged by the stack's own option extension (`stackFacts` in closure.mjs); every other edit as always.
 */
async function actionsOfEdit(actionsForEdit, rel) {
  if (!rel || !/^design-canvas\/project\/explore\//.test(rel) || rel.endsWith(".tsx")) return actionsForEdit(rel);
  const { stackFacts } = await import("./closure.mjs");
  return actionsForEdit(rel, { optionExt: stackFacts(ROOT).optionExt });
}

/**
 * For an important action: the checklists of the kinds not yet shown since the session's last compaction, as context; every
 * checklist of the action when the transcript cannot be read or what was shown cannot be kept; null otherwise.
 */
async function checklistContext(input) {
  try {
    const { ACTION_CHECKLISTS, actionsForEdit, actionsInCommand } = await import("./reminders.mjs");
    const params = input.tool_input ?? {};
    const actions = input.tool_name === "Bash" ? actionsInCommand(params.command) : typeof params.file_path === "string" ? await actionsOfEdit(actionsForEdit, relInProject(params.file_path)) : [];
    if (actions.length === 0) return null;
    const joined = (texts) => (texts.length > 0 ? texts.map((one) => one.text).join("\n\n") : null);
    const file = input.transcript_path;
    const compaction = typeof file === "string" && file !== "" ? lastCompaction(file) : null;
    if (compaction === null) return joined(checklistTexts(actions, ACTION_CHECKLISTS));
    const session = typeof input.session_id === "string" && input.session_id ? input.session_id : file;
    const since = createHash("sha256").update(`${session}\n${compaction}`).digest("hex").slice(0, 24);
    let shown = {};
    try {
      shown = JSON.parse(readFileSync(SHOWN_FILE, "utf8"));
    } catch {
      /* Nothing shown yet, or a record that cannot be read: start again. */
    }
    if (!shown || typeof shown !== "object" || Array.isArray(shown)) shown = {};
    const seen = Array.isArray(shown[since]) ? shown[since] : [];
    const texts = checklistTexts(actions.filter((one) => !seen.includes(one)), ACTION_CHECKLISTS);
    if (texts.length === 0) return null;
    const others = Object.entries(shown).filter(([key]) => key !== since).slice(-49);
    try {
      mkdirSync(path.dirname(SHOWN_FILE), { recursive: true });
      writeFileSync(SHOWN_FILE, `${JSON.stringify(Object.fromEntries([...others, [since, [...seen, ...texts.map((one) => one.action)]]]), null, 2)}\n`);
    } catch {
      /* Not remembered: every checklist of this action goes along, as it would the first time. */
      return joined(checklistTexts(actions, ACTION_CHECKLISTS));
    }
    return joined(texts);
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ a picture opened */

/**
 * PostToolUse, Read: a frame's picture, its small copy or a round's contact sheet read by the agent is recorded, so drain.mjs may
 * mark a note worked whose fix that picture shows (`opened-pictures.mjs`). Prints nothing; any other file records nothing.
 */
async function pictureOpened(input) {
  const file = input.tool_input?.file_path;
  if (input.hook_event_name !== "PostToolUse" || typeof file !== "string" || !file.includes("design-canvas")) return;
  try {
    const { recordOpened } = await import("./opened-pictures.mjs");
    recordOpened(path.resolve(typeof input.cwd === "string" ? input.cwd : ROOT, file));
  } catch {
    /* Nothing recorded: drain then names the picture to open. */
  }
}

/* ------------------------------------------------------------------ the dispatch */

async function run() {
  let input;
  try {
    input = JSON.parse(readFileSync(0, "utf8"));
  } catch {
    return;
  }
  const tool = input?.tool_name;
  if (tool === "Bash") return bash(input);
  if (tool === "Read") return pictureOpened(input);
  if (tool === "Write" || tool === "Edit" || tool === "MultiEdit") {
    /* After an edit, the overlay alone: it prints nothing. Before one, the early refusals. */
    if (input.hook_event_name === "PostToolUse") {
      await overlay(input);
      const edited = typeof input.tool_input?.file_path === "string" ? realPath(path.resolve(input.tool_input.file_path)) : "";
      if (edited.startsWith(realPath(path.join(CANVAS_DIR, "project")) + path.sep)) {
        await optionsLocal();
        await optionRegistry();
      }
      return;
    }
    const refused = commentsEditGuard(input) ?? (await parityGuard(input)) ?? (await markerGuard(input)) ?? (await pinReadGuard(input)) ?? canvasFileGuard(input) ?? explorerFlowsGuard(input) ?? (await exploreEditGuard(input)) ?? (await privacyEditGuard(input));
    if (refused) return void deny("PreToolUse", refused);
    const design = await designSkillGuard(input, typeof input.tool_input?.file_path === "string" ? [input.tool_input.file_path] : []);
    if (design?.refuse) return void deny("PreToolUse", design.refuse);
    let copy = null;
    try {
      copy = await copiesGuard(input);
    } catch {
      /* A guard that cannot run allows the edit. */
    }
    if (copy) return void deny("PreToolUse", copy);
    const checklist = [design?.note, await checklistContext(input)].filter(Boolean).join("\n\n");
    if (checklist) process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", additionalContext: checklist } }));
  }
}

/* Whatever happens, the process ends with exit code 0 and, unless one of the outputs above was printed, nothing on stdout. */
process.on("uncaughtException", () => process.exit(0));
process.on("unhandledRejection", () => process.exit(0));
run()
  .catch(() => {})
  .finally(() => {
    process.exitCode = 0;
  });
