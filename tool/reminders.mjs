/**
 * design-canvas — the words shared by the canvas's commands and its hook.
 *
 *   - `canvasCommandsIn` and `skillLoadedIn`: what `hook.mjs` reads to refuse a canvas command in a session that has not loaded the
 *     skill since its last compaction (`SKILL_LINE`, `SKILL_COMPACTED_LINE` and `otherCopyLine` are the refusal's words).
 *   - `undrainedIn` and `undrainedByCause`: the notes a capture leaves waiting on the agent, one list for every tool.
 *   - `isRouteFile`: whether a file is a route, whose component is a page (by the stack's extensions when given).
 *   - `actionsInCommand`, `actionsForEdit` and `ACTION_CHECKLISTS`: which important canvas actions a command or an edit is, and
 *     the checklist file of each, which `hook.mjs` hands the agent before the action.
 *
 * Nothing here judges or blocks anything. Pure functions, so the tests can call them directly.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { existsSync, readFileSync, realpathSync } from "node:fs";
import path from "node:path";

import { SKILL_DIR, TOOL_DIR } from "./project-root.mjs";

/* A canvas command run from the skill (its real folder, or `.../design-canvas/tool/capture.mjs`), or as an older text names it
   (`design-canvas/capture.mjs`). */
const SCRIPT = new RegExp(
  `\\bnode\\s+(?:"[^"]*|'[^']*|\\S*)(?:${TOOL_DIR.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/|design-canvas/(?:tool/)?)(capture|capture-run|round|check-canvas|snap|explore-round|explore-map|option-lint)\\.mjs`,
  "g",
);
const COMMENT_PATCH = /\bcurl\b[^\n]*\/api\/design-canvas\/comments/;
const IS_PATCH = /(?:-X|--request)\s*['"]?PATCH\b/;
/* Evidence that the skill itself was loaded in a session: the line Claude Code puts at the top of a loaded skill (by the Skill tool or
   the slash command, by its name with or without the plugin's prefix; a call that fails has no such line). It brings the skill's
   whole text. A load counts only for the folder it names, symlinks resolved, so the folder's own name decides nothing: a copy cloned
   under any name loads, and a load of another installed copy is not a load of this one. Reading SKILL.md with the Read tool counts
   too, once the lines the Reads returned reach the file's last line (`skillReadOf`, `linesOf`, read by hook.mjs); that takes the
   Reads' results, so it is judged across a transcript rather than in one text. The words in this file never contain the line, so
   they cannot count as a load themselves. */
const BASE_LINE = /Base directory for this skill: ([^"\\\n]+)/g;

/** Which canvas commands a shell command runs, in order, each once. */
export function canvasCommandsIn(command) {
  const found = [];
  for (const match of command.matchAll(SCRIPT)) if (!found.includes(match[1])) found.push(match[1]);
  if (COMMENT_PATCH.test(command) && IS_PATCH.test(command)) found.push("comment-patch");
  return found;
}

const resolved = (at) => {
  try {
    return realpathSync(at);
  } catch {
    return path.resolve(at);
  }
};
/** The skill folder this file belongs to, symlinks resolved: the one copy whose loads count for its hook. */
export const OWN_SKILL = resolved(SKILL_DIR);

/** The skill folders a transcript text shows loaded, in order, each resolved, from the base directory line. Nothing is said about whose they are. */
export function skillLoadsIn(text) {
  return [...String(text).matchAll(BASE_LINE)].map((match) => resolved(match[1].trim()));
}

/** The skill folder a Read's input reads the SKILL.md of, resolved, or null. */
export function skillReadOf(input) {
  const file = input?.file_path;
  return typeof file === "string" && path.basename(file) === "SKILL.md" ? resolved(path.dirname(file)) : null;
}

/** The first and last line numbers a Read's result shows (`  12\tline` or `  12→line`), or null when it shows none. */
export function linesOf(result) {
  const numbers = [...String(result ?? "").matchAll(/(?:^|\n)\s*(\d+)(?:\t|→)/g)].map((match) => Number(match[1]));
  return numbers.length > 0 ? [Math.min(...numbers), Math.max(...numbers)] : null;
}

/** How many lines a skill folder's SKILL.md has, or null when it cannot be read. */
export function skillLines(folder) {
  try {
    return readFileSync(path.join(folder, "SKILL.md"), "utf8").replace(/\n$/, "").split("\n").length;
  } catch {
    return null;
  }
}

/** Whether `ranges` ([from, to] pairs of line numbers) cover lines 1 to `last`. */
export function covers(ranges, last) {
  let reached = 0;
  for (const [from, to] of [...ranges].sort((a, b) => a[0] - b[0])) {
    if (from > reached + 1) return false;
    reached = Math.max(reached, to);
  }
  return reached >= last;
}

/** Parts of 400 lines to read a file of `last` lines in: "lines 1 to 400, 401 to 800, 801 to 1042". */
export function readParts(last, size = 400) {
  const parts = [];
  for (let from = 1; from <= last; from += size) parts.push(`${from === 1 ? "lines " : ""}${from} to ${Math.min(last, from + size - 1)}`);
  return parts.join(", ");
}

/** What counts as reading a copy's SKILL.md, in words: to its last line, in parts when the reading tool cuts it. */
const readWords = (root) => {
  const file = path.join(resolved(root), "SKILL.md");
  const last = skillLines(resolved(root));
  return last
    ? `load it with the Skill tool, or read ${file} to its last line (line ${last}), in parts if the reading tool cuts it: ${readParts(last)}`
    : `load it with the Skill tool, or read ${file} to its last line, in parts if the reading tool cuts it`;
};

/** Does this transcript text show the skill at `root` (this copy by default) being loaded? */
export const skillLoadedIn = (text, root = OWN_SKILL) => {
  const own = resolved(root);
  return skillLoadsIn(text).includes(own);
};

/* A folder holding a copy of this skill, told by the skill's own files rather than by its name: another skill's load is no copy. */
export const isCanvasSkill = (folder) => existsSync(path.join(folder, "tool", "hook.mjs")) && existsSync(path.join(folder, "scripts", "install-canvas.mjs"));

/** A load of another installed copy of this skill in this text: its folder, or null. Another skill's load is not one. */
export const otherSkillIn = (text, root = OWN_SKILL) => {
  const own = resolved(root);
  return skillLoadsIn(text).findLast((folder) => folder !== own && isCanvasSkill(folder)) ?? null;
};

export const SKILL_LINE =
  "The design-canvas skill has not been loaded in this session, and its review round (step 8 of the skill) and its traps decide " +
  `how this command is used. Before more canvas work, ${readWords(OWN_SKILL)}.`;

export const SKILL_COMPACTED_LINE =
  "This session was compacted since the design-canvas skill was loaded, and a compaction keeps only the start of the skill. Load " +
  "it again before more canvas work: its review round (step 8 of the skill) and its traps decide how this command is used.";

/** The refusal when the session loaded another installed copy of the skill, not the one this project's canvas runs from. */
export const otherCopyLine = (other, root = OWN_SKILL) =>
  `This session loaded the design-canvas skill from another folder (${other}), and this project's canvas runs from ${resolved(root)}. ` +
  `Its review round (step 8 of the skill) and its traps decide how this command is used. Before more canvas work, ${readWords(root)}.`;

/* ------------------------------------------------------------------ the action checklists */

/**
 * The important canvas actions, each with its checklist in the skill's `references/actions/` folder. Before one runs, the hook
 * hands its checklist to the agent as context (never a refusal), once per kind in a session and once more after each
 * compaction, so the skill's rules for that action arrive with it.
 */
export const ACTION_CHECKLISTS = {
  round: "round.md",
  snap: "snap.md",
  "explore-round": "explore-round.md",
  drain: "drain.md",
  "explore-map": "explore-map.md",
  "explore-done": "explore-done.md",
  "review-build": "review-build.md",
  declaration: "declaration.md",
  "question-map": "question-map.md",
  option: "option.md",
};

/* One of the action scripts, by any path that names the skill's tool folder (this one, a `design-canvas/` or
   `design-canvas/tool/` folder, or the skill folder's variable). */
const ACTION_SCRIPT = new RegExp(
  `\\bnode\\s+(?:"[^"]*|'[^']*|\\S*)(?:${TOOL_DIR.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/|design-canvas/(?:tool/)?|\\$\\{?CLAUDE_SKILL_DIR\\}?/tool/)(round|capture|snap|explore-round|drain|explore-map|review-build)\\.mjs\\b`,
  "g",
);
const READ_ONLY = /(?:^|\s)--(?:list|print|check|plan|dry-run)(?=[\s=]|$)/;
const flag = (args, name) => new RegExp(`(?:^|\\s)--${name}(?=[\\s=]|$)`).test(args);

/** The actions one script run takes, judged by its own arguments. */
function actionsOf(script, args) {
  if (READ_ONLY.test(args)) return [];
  if (script === "round" || script === "capture") return ["round"];
  if (script === "snap") return [flag(args, "explore") ? "explore-round" : "snap"];
  if (script === "explore-round") return ["explore-round"];
  if (script === "drain") return flag(args, "ids") || flag(args, "all") ? ["drain"] : [];
  if (script === "review-build") return ["review-build"];
  const found = [];
  if (["next-round", "remove", "remove-frame"].some((name) => flag(args, name))) found.push("explore-map");
  if (flag(args, "done") || flag(args, "retire")) found.push("explore-done");
  return found;
}

/** The important actions a shell command runs, in order, each once. */
export function actionsInCommand(command) {
  const text = String(command ?? "");
  const found = [];
  for (const match of text.matchAll(ACTION_SCRIPT)) {
    /* The script's own arguments: up to the next command of the line. */
    const rest = text.slice(match.index + match[0].length);
    const end = rest.search(/[;&|\n]/);
    for (const action of actionsOf(match[1], end === -1 ? rest : rest.slice(0, end))) if (!found.includes(action)) found.push(action);
  }
  return found;
}

/**
 * The important actions an edit of this file is, by its path relative to the project. `optionExt` is the extension of the
 * project's option files (`stackFacts(root).optionExt` in closure.mjs): `.tsx`, today's, unless a stack names another.
 */
export function actionsForEdit(rel, { optionExt = ".tsx" } = {}) {
  const file = String(rel ?? "");
  if (/^design-canvas\/project\/(?:flows|canvases\/[^/]+)\.ts$/.test(file)) return ["declaration"];
  if (/^design-canvas\/project\/explore\/[^/]+\/(?:map|directions)\.json$/.test(file)) return ["question-map"];
  const option = optionExt === ".tsx" ? /^design-canvas\/project\/explore\/[^/]+\/[^/]+\/[^/]+\.tsx$/ : new RegExp(`^design-canvas/project/explore/[^/]+/[^/]+/[^/]+${String(optionExt).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`);
  if (option.test(file)) return ["option"];
  return [];
}

const ROUTE_FILE =/(?:^|\/)(?:page|layout|template|loading|error|global-error|not-found|default|route)\.(?:tsx|jsx)$/;
/* Route files of the other web stacks, by the extension that names the stack: SvelteKit's `+page`, `+layout` and `+error`; a Vue
   app's pages, views and layouts folders (Nuxt and the Vue Router habit); every page of a plain app. */
const STACK_ROUTES = {
  ".svelte": /(?:^|\/)\+(?:page|layout|error)(?:@[^/]*)?\.svelte$/,
  ".vue": /(?:^|\/)(?:pages|views|layouts)\/(?:[^/]+\/)*[^/]+\.vue$/,
  ".html": /\.html$/,
};
/**
 * Is this a route file? Its component is a page, not a part to reuse. `exts` are the project's extra source extensions
 * (`stackFacts(root).sourceExts`); with none, Next's file names only, as today. A native app's routes come from its adapter.
 */
export const isRouteFile = (rel, exts = []) => {
  const file = String(rel);
  if (ROUTE_FILE.test(file)) return true;
  return exts.some((ext) => STACK_ROUTES[ext]?.test(file) && !(ext === ".html" && /\.component\.html$/.test(file)));
};

/** The notes a capture leaves waiting on the agent: stale (the picture under them changed) and not consumed. Verdicts never count. */
export const undrainedIn = (comments) =>
  (comments ?? []).filter((one) => (!one.kind || one.kind === "note") && one.stale === true && !one.consumedAt).map((one) => one.id);

/**
 * The undrained notes split by what happened: `recaptured` sit on a frame whose picture now on record was taken after the note
 * was written (its screen was photographed again and the note never marked worked); `inherited` carry the mark with no such
 * picture, a mark left from before (an older capture, an earlier version of the tool), so nothing says this work touched them.
 */
export function undrainedByCause(comments, shots) {
  const takenAt = new Map((shots ?? []).map((shot) => [shot.screenId, Date.parse(shot.capturedAt ?? "")]));
  const out = { recaptured: [], inherited: [] };
  for (const one of comments ?? []) {
    if (!undrainedIn([one]).length) continue;
    const taken = takenAt.get(one.screenId);
    const written = Date.parse(one.editedAt ?? one.createdAt ?? "");
    (Number.isFinite(taken) && Number.isFinite(written) && taken > written ? out.recaptured : out.inherited).push(one.id);
  }
  return out;
}
