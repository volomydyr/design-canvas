#!/usr/bin/env node
/**
 * design-canvas — the canvas's Claude Code hooks, one file for both events it is wired to.
 *
 * Runs from the skill, by two routes: the plugin's own entries (`hooks/hooks.json`, `<plugin>/tool/hook.mjs --plugin`), which apply
 * wherever a session was started, and the entries the install writes in a project's `.claude/settings.local.json`
 * (`<skill>/tool/hook.mjs --project <root>`). When both would run for one event, the plugin's call does nothing. The project is
 * found from the tool call itself (the file it edits, the folders a command works in), so a session started in a parent folder
 * reaches the project it works in (see "the event, and the project it is about" below). Claude Code runs it with the event on stdin
 * as JSON, and it does one of these things:
 *
 *   PreToolUse, Bash                    The overlay (`overlay.mjs`), when the command runs git: files that gained local lines are
 *                                       registered with the filter before git reads them, and the explorations' option files are
 *                                       in the repository's exclude list (read from the record a canvas command wrote; the hook
 *                                       never loads the declaration). Where the project's git hooks live in its
 *                                       own folder, a push that carries canvas code is denied here, with one line per file.
 *                                       The parity records early warning: a command that writes the parity exceptions file, or
 *                                       writes mode: "simple" into the declaration, is denied with one line (`parityGuard`); the
 *                                       control is the check in parity.mjs.
 *                                       The capture source: a command that writes "captureFrom": "dev" into a canvas folder's
 *                                       settings.json is denied with one line (`captureFromGuard`); snap writes it itself when
 *                                       the production build fails.
 *                                       The shell write refusal: a command that writes an exploration option, its question map
 *                                       or the option registry is denied (an app file passes), judged by the files it writes
 *                                       (`exploreShellGuard`, shell-writes.mjs), and so is a canvas command in a session
 *                                       that has not loaded the skill since its last compaction (`skillGuard`), and so is a
 *                                       command that writes a run of the person's own words into a file git would commit, or a
 *                                       commit whose message holds one (`privacyShellGuard`), and so is a long tool (snap, round,
 *                                       capture-run, system-capture, explore-round) run attached to the Bash call rather than
 *                                       detached with `&`, `--help` aside (`longRunGuard`). These and the push refusal are the
 *                                       only denies it prints for Bash, beside one: `--no-references` runs only after a message the
 *                                       person typed after --ask-references (`noReferencesGuard`, explore-go.mjs), and
 *                                       `--join` only after a message the person typed after --ask-join (`joinGuard`). `--go`
 *                                       is not held to a reply: the tool holds it to the plan --print checked and printed.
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
 *                                       The capture source, always: an edit of a canvas folder's settings.json that adds
 *                                       "captureFrom": "dev" is denied with one line (`captureFromGuard`).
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
 *   PreToolUse, Bash, Write, Edit,      The hand-over of a part, before every other check: once `explore-map.mjs --seen` recorded
 *   MultiEdit, Read, Agent, Task        a part's hand-over line, the session's next call is denied with that line to send, until
 *                                       its own text holds it (`handOverGuard`). One stat when nothing is pending. For Read,
 *                                       Agent and Task it is the only check before the call.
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
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

/* ------------------------------------------------------------------ the event, and the project it is about */

/*
 * Two routes run this file. The plugin's own hook entries (`hooks/hooks.json`, with `--plugin`) apply in every session where the
 * plugin is enabled, wherever it was started. The entries an install writes in a project's `.claude/settings.local.json` (with
 * `--project`) apply only to a session started in that project. When both would run for one event, the plugin's call does nothing
 * (`settingsHookRuns`), so every check runs once.
 *
 * The project is found from the tool call itself, so a session started in a parent folder still reaches the project it works in:
 * the edited or read file's folder and the folders above it, or, for a shell command, its `--project` / `--target` values, the
 * folders it changes into with `cd`, and its working folder; the first that holds a project's canvas folder decides
 * (`projectOfCall`). Then `--project`, then `$CLAUDE_PROJECT_DIR` or its git top, then the working folder or its git top. String
 * work and a few stat calls: this runs before every tool call in every project where the plugin is enabled.
 */
const TOOLS = path.dirname(fileURLToPath(import.meta.url));
/** The tag every hook entry an install writes ends with (`HOOK_TAG` in scripts/seams.mjs). */
const SETTINGS_HOOK_TAG = "design-canvas hook";

const isDirectory = (at) => {
  try {
    return statSync(at).isDirectory();
  } catch {
    return false;
  }
};

/**
 * Does `dir` hold an installed project's canvas folder? Every install writes its settings.json. A copy of the skill has a folder of
 * the same name and is never one.
 */
function holdsCanvas(dir) {
  const canvas = path.join(dir, "design-canvas");
  return existsSync(path.join(canvas, "settings.json")) && !existsSync(path.join(canvas, "SKILL.md"));
}

/** The nearest folder at or above `start` that holds a project's canvas folder, or null. */
function canvasAbove(start) {
  for (let dir = path.resolve(start); ; dir = path.dirname(dir)) {
    if (holdsCanvas(dir)) return dir;
    if (path.dirname(dir) === dir) return null;
  }
}

/** The git top of `start`, found by its `.git` entry (a folder, or a linked worktree's file), or null. */
function gitTopAbove(start) {
  for (let dir = path.resolve(start); ; dir = path.dirname(dir)) {
    if (existsSync(path.join(dir, ".git"))) return dir;
    if (path.dirname(dir) === dir) return null;
  }
}

/* A `cd` (or `pushd`) and its folder, or `--project` / `--target` and its value, in a shell command. */
const COMMAND_PLACES = /(?:^|[\s;&|(])(?:(cd|pushd)\s+|(--project|--target)(?:=|\s+))("[^"]*"|'[^']*'|[^\s;&|()<>]+)/g;

/** The folders a shell command names as its project, nearest first: `--project` and `--target` values, then each `cd`, the last first. */
function commandPlaces(command, cwd) {
  const named = [];
  const changed = [];
  let here = cwd;
  for (const found of command.matchAll(COMMAND_PLACES)) {
    let value = found[3].replace(/^(["'])([\s\S]*)\1$/, "$2");
    if (value === "" || value === "-" || /[$`*?]/.test(value)) continue;
    if (value === "~" || value.startsWith("~/")) value = path.join(homedir(), value.slice(1));
    const at = path.resolve(here, value);
    if (found[1]) {
      here = at;
      changed.push(at);
    } else named.push(at);
  }
  return [...named, ...changed.reverse()];
}

/** The project the tool call itself is about, or null: see the note above. */
function projectOfCall(input) {
  const params = input?.tool_input ?? {};
  const cwd = typeof input?.cwd === "string" && input.cwd ? input.cwd : null;
  const places = [];
  if (input?.tool_name === "Bash" && typeof params.command === "string") {
    places.push(...commandPlaces(params.command, cwd ?? process.cwd()));
    if (cwd) places.push(cwd);
  } else if (typeof params.file_path === "string" && params.file_path) {
    places.push(path.dirname(path.resolve(cwd ?? process.cwd(), params.file_path)));
  }
  for (const place of places) {
    const found = canvasAbove(place);
    if (found) return found;
  }
  return null;
}

/** Does a hook entry's matcher take this tool? No matcher, an empty one or `*` takes every tool. */
function matcherFits(matcher, tool) {
  if (matcher === undefined || matcher === null || matcher === "" || matcher === "*") return true;
  try {
    return new RegExp(`^(?:${matcher})$`).test(tool);
  } catch {
    return matcher === tool;
  }
}

/**
 * Will an install's entry in the session's project settings run the hook for this event? Then the plugin's call stands aside. The
 * entry runs it when its hook file exists and `$CLAUDE_PROJECT_DIR` or its git top holds a `design-canvas/` folder (`hookCommand`
 * in scripts/seams.mjs); an older install's entry runs the copy in the project's canvas folder.
 */
function settingsHookRuns(input) {
  const dir = process.env.CLAUDE_PROJECT_DIR;
  const event = input?.hook_event_name;
  const tool = input?.tool_name;
  if (!dir || typeof event !== "string" || typeof tool !== "string") return false;
  const top = gitTopAbove(dir);
  if (!isDirectory(path.join(dir, "design-canvas")) && !(top && isDirectory(path.join(top, "design-canvas")))) return false;
  for (const file of [path.join(dir, ".claude", "settings.local.json"), path.join(dir, ".claude", "settings.json")]) {
    let hooks;
    try {
      hooks = JSON.parse(readFileSync(file, "utf8").replace(/^\uFEFF/, ""))?.hooks;
    } catch {
      continue;
    }
    for (const entry of Array.isArray(hooks?.[event]) ? hooks[event] : []) {
      if (!matcherFits(entry?.matcher, tool)) continue;
      for (const hook of Array.isArray(entry?.hooks) ? entry.hooks : []) {
        const command = typeof hook?.command === "string" ? hook.command : "";
        if (command.includes(SETTINGS_HOOK_TAG)) {
          const named = /f="((?:[^"\\]|\\.)*)"/.exec(command.replace(/'\\''/g, "'"))?.[1]?.replace(/\\(.)/g, "$1");
          if (named && existsSync(named)) return true;
        } else if (command.includes("design-canvas/hook.mjs") && existsSync(path.join(dir, "design-canvas", "hook.mjs"))) return true;
      }
    }
  }
  return false;
}

const realOr = (at) => {
  try {
    return realpathSync(at);
  } catch {
    return path.resolve(at);
  }
};

/* The event, read once, before anything else. */
let INPUT = null;
try {
  INPUT = JSON.parse(readFileSync(0, "utf8"));
} catch {
  INPUT = null;
}
if (!INPUT || typeof INPUT !== "object") process.exit(0);
if (process.argv.includes("--plugin") && settingsHookRuns(INPUT)) process.exit(0);

/** `--project <root>` from the arguments, or null. */
const projectFlag = (() => {
  const at = process.argv.indexOf("--project");
  if (at >= 0) return process.argv[at + 1] ?? null;
  return process.argv.find((one) => one.startsWith("--project="))?.slice("--project=".length) ?? null;
})();

const ROOT = (() => {
  const found = projectOfCall(INPUT);
  if (found) return realOr(found);
  const fallbacks = projectFlag ? [path.resolve(projectFlag)] : [];
  for (const start of [process.env.CLAUDE_PROJECT_DIR, process.cwd()]) {
    if (!start) continue;
    fallbacks.push(path.resolve(start));
    const top = gitTopAbove(start);
    if (top) fallbacks.push(top);
  }
  /* `--project` is taken as the entry names it; a folder found otherwise must hold a project's canvas, never a copy of the skill. */
  const root = projectFlag ? fallbacks[0] : fallbacks.find(holdsCanvas);
  return root && isDirectory(path.join(root, "design-canvas")) ? realOr(root) : null;
})();
if (!ROOT) process.exit(0);
const CANVAS_DIR = path.join(ROOT, "design-canvas");
/* Every module that asks which project it works on (`projectFrom` in project-root.mjs) gets the one found here. */
process.argv = [...process.argv.slice(0, 2), ...process.argv.slice(2).filter((one, at, list) => one !== "--project" && !one.startsWith("--project=") && list[at - 1] !== "--project"), "--project", ROOT];

/* How a printed line names a tool (`toolCommand` in project-root.mjs). */
let toolCommand = (name) => `node ${path.join(TOOLS, name)}`;
try {
  toolCommand = (await import("./project-root.mjs")).toolCommand;
} catch {
  /* The plain form above. */
}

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

/* ------------------------------------------------------------------ long runs */

/*
 * The skill's tools whose run can outlast one Bash call's time limit. The harness stops a call at that limit whether it runs in
 * the foreground or with `run_in_background`, so these start detached from the call and are waited on with separate commands.
 */
const LONG_TOOL = /(?:^|[\s/'"=])(snap|round|capture-run|system-capture|explore-round)\.mjs(?=$|[\s'";&|)])/g;
/* What may stand before the tool's path in its own simple command: assignments and wrappers, then node and its flags. Node's
   flags that only read the file (a syntax check, the test runner) never run it. */
const LAUNCH = /^\s*(?:(?:[A-Za-z_]\w*=\S*|nohup|exec|time|env|setsid|caffeinate(?:\s+-\w+)*|nice(?:\s+-n\s*-?\d+)?|timeout\s+\S+)\s+)*node(?:\s+(?!--check\b|-c\b|--test\b)-\S+)*\s+\S*$/;
const QUICK_FLAG = /(?:^|\s)(?:--help|-h|help)(?=$|[\s'"])/;
/* A quote that is the script argument of `sh -c` and its kin holds commands of its own; any other quote is one word. */
const SHELL_SCRIPT_BEFORE = /\b(?:sh|bash|zsh|dash)\s+(?:-[A-Za-z]+\s+)*-[A-Za-z]*c[A-Za-z]*\s+$/;

/**
 * The first long tool a command runs attached to the Bash call, or null. Plain string work: the command is split into its jobs,
 * nested through `( )`, `{ }` and `sh -c '...'`, and a tool counts as detached when the job holding it, at its own level or any
 * level around it, ends in a lone `&`. A `--help` run is quick and passes.
 */
function attachedLongRun(command) {
  if (typeof command !== "string" || !command.includes(".mjs")) return null;
  const names = new Map();
  for (const m of command.matchAll(LONG_TOOL)) names.set(m.index + m[0].length - m[1].length - ".mjs".length, m[1]);
  if (names.size === 0) return null;

  /* One pass: separators with the depth they sit at, and each tool mention with its depth and the start of its simple command. */
  const tokens = [];
  const found = [];
  const stack = [];
  let segStart = 0;
  let opaque = null;
  const n = command.length;
  for (let i = 0; i < n; i++) {
    if (names.has(i)) found.push({ name: names.get(i), at: i, depth: stack.length, segStart });
    const c = command[i];
    const next = command[i + 1];
    if (opaque) {
      if (c === "\\" && opaque === '"') i++;
      else if (c === opaque) opaque = null;
      continue;
    }
    const top = stack.at(-1);
    if (c === "\\" && top?.quote !== "'") {
      i++;
      continue;
    }
    if (top?.quote === c) {
      stack.pop();
      segStart = top.segStart;
      tokens.push({ at: i, type: "close", depth: stack.length });
      continue;
    }
    if (c === "'" || c === '"') {
      if (SHELL_SCRIPT_BEFORE.test(command.slice(Math.max(segStart, i - 60), i))) {
        tokens.push({ at: i, type: "open", depth: stack.length });
        stack.push({ quote: c, segStart });
        segStart = i + 1;
      } else opaque = c;
      continue;
    }
    if (c === "(" || (c === "{" && /^\s?$/.test(command[i - 1] ?? "") && /\s/.test(next ?? ""))) {
      tokens.push({ at: i, type: "open", depth: stack.length });
      stack.push({ group: c, segStart });
      segStart = i + 1;
      continue;
    }
    if ((c === ")" && top?.group === "(") || (c === "}" && top?.group === "{" && /[\s;]/.test(command[i - 1] ?? ""))) {
      stack.pop();
      segStart = top.segStart;
      tokens.push({ at: i, type: "close", depth: stack.length });
      continue;
    }
    if (c === ";" || c === "\n") {
      tokens.push({ at: i, type: "sep", depth: stack.length });
      segStart = i + 1;
    } else if (c === "&") {
      if (next === "&") {
        tokens.push({ at: i, type: "chain", depth: stack.length });
        segStart = i + 2;
        i++;
      } else if (next !== ">" && !/[<>|]/.test(command[i - 1] ?? "")) {
        tokens.push({ at: i, type: "bg", depth: stack.length });
        segStart = i + 1;
      }
    } else if (c === "|") {
      tokens.push({ at: i, type: "chain", depth: stack.length });
      if (next === "|" || next === "&") i++;
      segStart = i + 1;
    }
  }

  for (const one of found) {
    if (!LAUNCH.test(command.slice(one.segStart, one.at))) continue;
    const after = tokens.filter((token) => token.at > one.at);
    const argsEnd = after.find((token) => token.depth <= one.depth && token.type !== "open")?.at ?? n;
    if (QUICK_FLAG.test(command.slice(one.at, argsEnd))) continue;
    let level = one.depth;
    let ended = false;
    let detached = false;
    for (const token of after) {
      if (token.type === "close" && token.depth < level) {
        level = token.depth;
        ended = false;
        continue;
      }
      if (ended || token.depth !== level) continue;
      if (token.type === "bg") {
        detached = true;
        break;
      }
      if (token.type === "sep") {
        if (level === 0) break;
        ended = true;
      }
    }
    if (!detached) return one.name;
  }
  return null;
}

/** A long tool run attached to the Bash call is refused before it starts: a cut run loses its work and its time. */
function longRunGuard(input) {
  const name = attachedLongRun(input.tool_input?.command);
  if (!name) return null;
  const log = `design-canvas/rounds/${name}-<n>.log`;
  const end = `${name.toUpperCase()} EXIT`;
  return (
    `design-canvas: refused. ${name}.mjs can run longer than one command's time limit, in the foreground and with run_in_background alike, and a run cut there is lost. ` +
    `Start it detached with its output into a log under design-canvas/rounds/: nohup sh -c 'node <skill>/tool/${name}.mjs ... > ${log} 2>&1; echo "${end} $?" >> ${log}' > /dev/null 2>&1 & ` +
    `Then wait for that log's ${end} line with a separate command (Monitor, or an until-loop under 10 minutes, repeated).`
  );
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

/* "captureFrom" set to "dev", as JSON, a script's assignment or a shell-quoted string writes it. */
const CAPTURE_FROM_DEV = /captureFrom(?:\\?["'])?\]?\s*[:=]\s*\\?["']dev\\?["']/g;
const devSettingCount = (text) => (String(text ?? "").match(CAPTURE_FROM_DEV) ?? []).length;
const CAPTURE_FROM_REFUSED =
  'design-canvas: refused, "captureFrom": "dev" is never set in design-canvas/settings.json by hand: the run photographs a production build it makes, ' +
  "and snap itself switches to the dev server when the build fails. If a page works only on the dev server, run snap with --capture-from dev; otherwise leave it, the run builds the app";

/**
 * The capture source stays the run's call: an edit of a canvas folder's settings.json, or a shell command that writes one, adding
 * "captureFrom": "dev" is refused with one line. Snap writes the setting itself (its own process, never a tool call): with
 * `--capture-from dev`, and when the production build fails and the dev server answers. Any other edit of the file passes.
 */
async function captureFromGuard(input) {
  try {
    const params = input.tool_input ?? {};
    const inCanvas = (file) => path.basename(file) === "settings.json" && path.basename(path.dirname(file)) === "design-canvas";
    if (input.tool_name === "Bash") {
      const command = String(params.command ?? "");
      if (!command.includes("settings.json") || devSettingCount(command) === 0) return null;
      const { shellWrites } = await import("./shell-writes.mjs");
      const cwd = typeof input.cwd === "string" && input.cwd ? input.cwd : ROOT;
      const writes = shellWrites(command, { cwd, isDir: isDirectory }).writes;
      const hit = writes.some((one) => (one.path === null ? /design-canvas\/settings\.json/.test(command) : inCanvas(one.path)));
      return hit ? CAPTURE_FROM_REFUSED : null;
    }
    if (!["Write", "Edit", "MultiEdit"].includes(input.tool_name) || typeof params.file_path !== "string") return null;
    const full = path.resolve(typeof input.cwd === "string" && input.cwd ? input.cwd : ROOT, params.file_path);
    if (!inCanvas(full)) return null;
    const before = existsSync(full) ? readFileSync(full, "utf8") : "";
    const after = afterEdit(input.tool_name, params, before);
    if (typeof after !== "string") return null;
    return devSettingCount(after) > devSettingCount(before) ? CAPTURE_FROM_REFUSED : null;
  } catch {
    return null;
  }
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
    const { questionOfFile, projectTypescript, recordSaveProof, saveCheck } = await import("./option-lint.mjs");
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
    /* The save check: the option check and the font lines the look run raises, in about a second and with no browser. A pass
       is recorded, so the builder's look run does not check this text again. */
    const result = await saveCheck({ ts, root: ROOT, file: full, text: after, question, shared: owner.shared, inScreen: mustBeInScreen(question) });
    if (result.problems.length === 0) {
      if (!owner.shared) await recordSaveProof({ root: ROOT, canvasDir: CANVAS_DIR, slug: owner.slug, file: full, text: after, question }).catch(() => undefined);
      return null;
    }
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

/* The record of the reviewer's yes to joining a canvas (`rounds/join-<canvas>.json`) is written only by explore-map.mjs. */
const JOIN_RECORD = /(?:^|[\s"'=>\\/])rounds[\\/]join-[a-z0-9-]+\.json\b/;
const joinRecordRefused = () =>
  "design-canvas: refused, the record of the reviewer's yes to joining a canvas is written only by explore-map.mjs --ask-join and --join";
function joinRecordEditGuard(input) {
  const file = input.tool_input?.file_path ?? input.tool_input?.notebook_path;
  return typeof file === "string" && JOIN_RECORD.test(file) ? joinRecordRefused() : null;
}
function joinRecordShellGuard(input) {
  const command = String(input.tool_input?.command ?? "");
  return JOIN_RECORD.test(command) || JOIN_RECORD.test(command.replace(/["'\\]/g, "")) ? joinRecordRefused() : null;
}

/**
 * The reviewer's yes to putting an exploration on an existing canvas (explore-map.mjs `joinProblems`): `explore-map.mjs --join`
 * runs only when the transcript shows a message the person typed after the tool call that ran `--ask-join` for that canvas, the
 * same test as `noReferencesGuard`. Unlike that guard, a transcript that cannot be read refuses: the yes must be seen.
 */
async function joinGuard(input) {
  try {
    const command = String(input.tool_input?.command ?? "");
    const segment = command.split(/[;&|\n]+/).find((one) => /explore-map\.mjs\b/.test(one) && /(?:^|\s)--join(?=\s|$)/.test(one));
    if (!segment) return null;
    const slug = /(?:^|\s)--canvas(?:=|\s+)["']?([a-z0-9-]+)/.exec(segment)?.[1] ?? null;
    const canvas = /(?:^|\s)--join\s+["']?([a-z0-9-]+)/.exec(segment)?.[1] ?? "<canvas>";
    const { answeredInFile } = await import("./explore-go.mjs");
    const found = answeredInFile(input.transcript_path, slug, "--ask-join");
    if (found?.answered) return null;
    const ask = `${toolCommand("explore-map.mjs")} --canvas ${slug ?? "<slug>"} --ask-join ${canvas}`;
    return found?.printed
      ? `design-canvas: refused, the reviewer has not answered since they were asked about the ${canvas} canvas (--ask-join): end your turn and wait. --join records only their yes`
      : `design-canvas: refused, an existing canvas is joined only on the reviewer's yes: run ${ask}, show the question in chat, end your turn and wait. --join records only their yes`;
  } catch {
    return "design-canvas: refused, the reviewer's yes to joining an existing canvas could not be checked: the exploration keeps its own canvas";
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
  const refused = event === "PreToolUse" ? handOverGuard(input) ?? (await commentsShellGuard(input)) ?? (await parityGuard(input)) ?? (await captureFromGuard(input)) ?? (await exploreShellGuard(input)) ?? (await noReferencesGuard(input)) ?? joinRecordShellGuard(input) ?? (await joinGuard(input)) ?? (await skillGuard(input)) ?? (await privacyShellGuard(input)) ?? longRunGuard(input) : null;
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

/* ------------------------------------------------------------------ the hand-over of a part */

/**
 * A part of an exploration built in parts that reached the canvas is told to the reviewer before the work goes on. `explore-map.mjs
 * --seen` records the line it printed in `rounds/hand-over-pending.json` (`pendingHandOverFile` there), `{ [slug]: { line, part,
 * of, at } }`. Before each tool call of the main session (a subagent's call has `agent_id` and is never held: its text does not
 * reach the reviewer), the session's own text since `at` is searched for the line's start, "Part K of N is on the canvas". Found:
 * the record is cleared and the call passes. Not found: the call is denied with the line to send.
 *
 * It never holds work for long: a transcript that cannot be read, a tail that does not reach back to `at`, a record older than an
 * hour or one already refused HAND_OVER_REFUSALS times is cleared and the call passes. The first session that meets a record is
 * written into it, so another session in the same project is not held. Nothing pending costs one stat.
 */
const HAND_OVER_FILE = path.join(CANVAS_DIR, "rounds", "hand-over-pending.json");
const HAND_OVER_TAIL = 4 * 1024 * 1024;
const HAND_OVER_REFUSALS = 3;
const HAND_OVER_MAX_AGE = 60 * 60 * 1000;

/** Text compared without case, markdown emphasis or repeated spaces. */
const handOverWords = (text) => String(text).toLowerCase().replace(/[*_`#>]/g, "").replace(/\s+/g, " ").trim();

/**
 * The main session's own texts in the transcript's last HAND_OVER_TAIL bytes, `{ texts: [{ at, text }], since }`, where `since` is
 * the time of the first entry read (0 when the whole file was read). Null when the file cannot be read.
 */
function sessionTexts(file) {
  if (typeof file !== "string" || file === "") return null;
  let fd;
  try {
    const size = statSync(file).size;
    const start = Math.max(0, size - HAND_OVER_TAIL);
    fd = openSync(file, "r");
    const buffer = Buffer.alloc(size - start);
    readSync(fd, buffer, 0, buffer.length, start);
    const lines = buffer.toString("utf8").split("\n");
    if (start > 0) lines.shift();
    const texts = [];
    let since = start === 0 ? 0 : null;
    for (const raw of lines) {
      if (!raw.trim()) continue;
      let entry;
      try {
        entry = JSON.parse(raw);
      } catch {
        continue;
      }
      const at = Date.parse(entry?.timestamp ?? "");
      if (since === null && Number.isFinite(at)) since = at;
      if (entry?.type !== "assistant" || entry.isSidechain || !Array.isArray(entry.message?.content)) continue;
      for (const item of entry.message.content) if (item?.type === "text" && typeof item.text === "string") texts.push({ at: Number.isFinite(at) ? at : Infinity, text: item.text });
    }
    return { texts, since: since ?? Infinity };
  } catch {
    return null;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

/** PreToolUse: the denial that asks for a pending hand-over line, or null. Fails open. */
function handOverGuard(input) {
  try {
    if (input.hook_event_name === "PostToolUse") return null;
    try {
      statSync(HAND_OVER_FILE);
    } catch {
      return null;
    }
    if (typeof input.agent_id === "string" && input.agent_id) return null;
    let records = null;
    try {
      records = JSON.parse(readFileSync(HAND_OVER_FILE, "utf8"));
    } catch {
      records = null;
    }
    if (!records || typeof records !== "object" || Array.isArray(records)) records = {};
    const session = typeof input.session_id === "string" && input.session_id ? input.session_id : typeof input.transcript_path === "string" ? input.transcript_path : null;
    const now = Date.now();
    let read;
    let refusal = null;
    const kept = {};
    for (const [slug, record] of Object.entries(records)) {
      const at = Date.parse(record?.at ?? "");
      if (typeof record?.line !== "string" || !Number.isSafeInteger(record.part) || !Number.isSafeInteger(record.of) || !Number.isFinite(at) || now - at > HAND_OVER_MAX_AGE) continue;
      if (record.session && session && record.session !== session) {
        kept[slug] = record;
        continue;
      }
      read ??= sessionTexts(input.transcript_path);
      if (!read || read.since > at) continue;
      const start = handOverWords(`Part ${record.part} of ${record.of} is on the canvas`);
      if (read.texts.some((one) => one.at >= at && handOverWords(one.text).includes(start))) continue;
      const refused = (Number.isSafeInteger(record.refused) ? record.refused : 0) + 1;
      if (refused > HAND_OVER_REFUSALS) continue;
      kept[slug] = { ...record, session: record.session ?? session, refused };
      refusal ??= record.line;
    }
    if (Object.keys(kept).length === 0) rmSync(HAND_OVER_FILE, { force: true });
    else writeFileSync(HAND_OVER_FILE, `${JSON.stringify(kept, null, 2)}\n`);
    return refusal ? `The reviewer has not been told this part is on the canvas. Send this as your message now, word for word, then continue in the same turn: "${refusal}"` : null;
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ the dispatch */

async function run() {
  const input = INPUT;
  const tool = input?.tool_name;
  if (tool === "Bash") return bash(input);
  /* Before a Read or a subagent's start, the pending hand-over alone; after a Read, the picture it opened. */
  if ((tool === "Read" || tool === "Agent" || tool === "Task") && input.hook_event_name !== "PostToolUse") {
    const refused = handOverGuard(input);
    if (refused) deny("PreToolUse", refused);
    return;
  }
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
    const refused = handOverGuard(input) ?? commentsEditGuard(input) ?? joinRecordEditGuard(input) ?? (await parityGuard(input)) ?? (await captureFromGuard(input)) ?? (await markerGuard(input)) ?? (await pinReadGuard(input)) ?? canvasFileGuard(input) ?? explorerFlowsGuard(input) ?? (await exploreEditGuard(input)) ?? (await privacyEditGuard(input));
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
