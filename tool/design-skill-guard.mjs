/**
 * The design skill an exploration's designs are made with, held by the canvas's hook (hook.mjs).
 *
 * The design of an exploration is the design skill's work, not this skill's: Impeccable when it is installed, else the
 * frontend-design skill, else none. The hook makes sure the agent that writes a design actually called that skill itself:
 *
 *   - the directions (`design-canvas/project/explore/<slug>/directions.json`), an option file (`explore/<slug>/<page>/<file>`), a
 *     direction's look files (a file outside the canvas folder whose name, up to its first dot, is a direction's `lookName`), and,
 *     after the go, any app file a subagent writes, are refused until the agent making the call has called the design
 *     skill with the Skill tool in its own session (or, for one installed during the session, read its SKILL.md);
 *   - an option or look file, or a subagent's app file after the go, of an exploration that keeps reference pictures is refused
 *     until that agent has opened one of its direction's reference pictures (any of the exploration's when the direction is not
 *     known from the file);
 *   - a builder's files of a direction that passed its look, once the round was handed to the reviewer (`lookLocked`): before the
 *     hand-over any direction may still be fixed.
 *
 * Whose session: Claude Code gives a subagent's or a fork's tool call to the hook with `agent_id`, and keeps that agent's own calls
 * in `<transcript folder>/<session id>/subagents/agent-<agent_id>.jsonl`; a fork's file starts with a reference to the
 * conversation it was forked from, not a copy of it, so the designer's own call never counts for a builder. The designer's calls
 * are in `transcript_path`. A transcript that cannot be read lets the write through: a check that cannot run never blocks work.
 *
 * With neither skill installed nothing is refused; the first such write in a session gets a one-line note instead.
 * Only `node:` modules: the hook runs before every edit.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";

import { shellWrites as parsedWrites } from "./shell-writes.mjs";

const PICTURE = /\.(?:png|jpe?g|webp|gif|avif|heic)$/i;
const SKIP_DIRS = new Set(["node_modules", ".git", ".claude", "design-canvas", ".next", ".next-canvas", "dist", "build"]);

/** The folder of an installed skill named `name` (its SKILL.md), in the project, the user's skills or a plugin; null when none. */
export function installedSkill(name, root, home = homedir()) {
  const holds = (dir) => existsSync(path.join(dir, "SKILL.md"));
  for (const dir of [path.join(root, ".claude", "skills", name), path.join(home, ".claude", "skills", name)]) if (holds(dir)) return dir;
  let found = null;
  const walk = (dir, depth) => {
    if (depth > 7 || found) return;
    let entries = [];
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (found) return;
      if (!entry.isDirectory() || entry.name === "node_modules" || entry.name.startsWith(".")) continue;
      const at = path.join(dir, entry.name);
      if (entry.name === name && holds(at)) {
        found = at;
        return;
      }
      walk(at, depth + 1);
    }
  };
  walk(path.join(home, ".claude", "plugins", "cache"), 0);
  return found;
}

/** The design skill the project's explorations are made with: "impeccable", else "frontend-design", else null. */
export function designSkill(root, home = homedir()) {
  if (installedSkill("impeccable", root, home)) return "impeccable";
  if (installedSkill("frontend-design", root, home)) return "frontend-design";
  return null;
}

/** The transcript holding the calling agent's own tool calls: the subagent's file, or the session's. */
export function ownTranscript(input) {
  const main = typeof input?.transcript_path === "string" ? input.transcript_path : null;
  if (!main) return null;
  const agent = typeof input?.agent_id === "string" && /^[\w-]+$/.test(input.agent_id) ? input.agent_id : null;
  if (!agent) return main;
  const session = typeof input?.session_id === "string" && /^[\w-]+$/.test(input.session_id) ? input.session_id : path.basename(main, ".jsonl");
  return path.join(path.dirname(main), session, "subagents", `agent-${agent}.jsonl`);
}

/** The text of a transcript, or null when it cannot be read. */
function readText(file) {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return null;
  }
}

/**
 * The skill names a transcript's own Skill tool calls (and slash commands typed into it) loaded, last segment, lower case. A skill
 * installed during the session may be loaded by reading its SKILL.md with the Read tool, which counts as loading it too.
 */
export function skillsCalled(text) {
  const out = new Set();
  if (typeof text !== "string") return out;
  const call = /"name"\s*:\s*"Skill"\s*,\s*"input"\s*:\s*\{[^{}]*?"skill"\s*:\s*"([^"]+)"/g;
  for (const hit of text.matchAll(call)) out.add(hit[1].split(":").at(-1).toLowerCase());
  for (const hit of text.matchAll(/<command-name>\/([\w:-]+)<\/command-name>/g)) out.add(hit[1].split(":").at(-1).toLowerCase());
  for (const file of filesRead(text)) {
    const parts = String(file).split(/[\\/]/);
    if (parts.at(-1) === "SKILL.md" && parts.length > 1) out.add(parts.at(-2).toLowerCase());
  }
  return out;
}

/** The files a transcript's own Read tool calls opened. */
export function filesRead(text) {
  const out = [];
  if (typeof text !== "string") return out;
  const call = /"name"\s*:\s*"Read"\s*,\s*"input"\s*:\s*\{[^{}]*?"file_path"\s*:\s*"((?:\\.|[^"\\])*)"/g;
  for (const hit of text.matchAll(call)) {
    try {
      out.push(JSON.parse(`"${hit[1]}"`));
    } catch {
      out.push(hit[1]);
    }
  }
  return out;
}

const readJson = (file) => {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
};

/** Every exploration of the project: `{ slug, directions }`, from the folders under project/explore. */
function explorations(canvasDir) {
  const base = path.join(canvasDir, "project", "explore");
  let slugs = [];
  try {
    slugs = readdirSync(base, { withFileTypes: true }).filter((one) => one.isDirectory()).map((one) => one.name);
  } catch {
    return [];
  }
  return slugs.map((slug) => {
    const read = readJson(path.join(base, slug, "directions.json"));
    return { slug, directions: Array.isArray(read?.directions) ? read.directions : [] };
  });
}

/** Whether the go is recorded for the exploration (`explore-go.mjs`, rounds/explore-<slug>.go.json). */
const goAt = (canvasDir, slug) => readJson(path.join(canvasDir, "rounds", `explore-${slug}.go.json`))?.go?.at ?? null;
const goRecorded = (canvasDir, slug) => Boolean(goAt(canvasDir, slug));

/** The record of the directions whose look run passed under the current go (rounds/explore-<slug>.passed.json). */
export const passedFile = (canvasDir, slug) => path.join(canvasDir, "rounds", `explore-${slug}.passed.json`);

/** Records that a direction's look run passed, under the go it was built for (explore-look.mjs, on its first LOOK PASS). */
export function recordLookPass({ canvasDir, slug, id, at = new Date().toISOString() }) {
  try {
    const file = passedFile(canvasDir, slug);
    const held = readJson(file) ?? {};
    /* A pass again under the same go keeps the first pass's go (the lock's time) and records the latest pass. */
    held[id] = { ...(held[id]?.go && held[id].go === goAt(canvasDir, slug) ? held[id] : {}), at, go: goAt(canvasDir, slug) };
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, `${JSON.stringify(held, null, 2)}\n`);
  } catch {
    /* The lock is a time guard; a record that cannot be written leaves the builder free. */
  }
}

/** Whether a direction passed its look under the exploration's current go: a new go (the next round) opens it again. */
export function lookPassed(canvasDir, slug, id) {
  const entry = readJson(passedFile(canvasDir, slug))?.[id];
  return Boolean(entry?.go) && entry.go === goAt(canvasDir, slug);
}

/** The record of the round's hand-over to the reviewer (rounds/explore-<slug>.handed.json, `{ at }`). */
export const handedFile = (canvasDir, slug) => path.join(canvasDir, "rounds", `explore-${slug}.handed.json`);

/** Records that the exploration's round was handed to the reviewer (a round ready for review: explore-map.mjs `acceptSeen`). */
export function recordHandOver({ canvasDir, slug, at = new Date().toISOString() }) {
  try {
    mkdirSync(path.join(canvasDir, "rounds"), { recursive: true });
    writeFileSync(handedFile(canvasDir, slug), `${JSON.stringify({ at }, null, 2)}\n`);
  } catch {
    /* Without the record the direction stays open, which never blocks work. */
  }
}

/** When the round was last handed to the reviewer: the hand-over record, or the round's link (rounds/<slug>/round-link.json). */
function handedAt(canvasDir, slug) {
  const times = [readJson(handedFile(canvasDir, slug))?.at, readJson(path.join(canvasDir, "rounds", slug, "round-link.json"))?.at]
    .map((one) => (typeof one === "string" ? Date.parse(one) : NaN))
    .filter(Number.isFinite);
  return times.length ? Math.max(...times) : null;
}

/**
 * Whether a direction is closed to its builder: it passed its look under the current go and the round was handed to the reviewer
 * after that pass. Before the hand-over any direction may still be fixed, and its look run again.
 */
export function lookLocked(canvasDir, slug, id) {
  if (!lookPassed(canvasDir, slug, id)) return false;
  const passedAt = Date.parse(readJson(passedFile(canvasDir, slug))?.[id]?.at ?? "");
  const handed = handedAt(canvasDir, slug);
  return handed !== null && (!Number.isFinite(passedAt) || handed >= passedAt);
}

/** The direction a builder was started for, read from its own record: its one-line prompt or the --brief it ran. */
export function builderDirection(text) {
  if (typeof text !== "string") return null;
  return /You build direction ([\w-]+):/.exec(text)?.[1] ?? /--brief\s+([\w-]+)/.exec(text)?.[1] ?? null;
}

/** The reference pictures named by a direction (its own and its pages' `references`), as kept paths relative to the exploration. */
function directionPictures(direction) {
  const refs = [];
  const take = (list) => {
    for (const one of Array.isArray(list) ? list : []) if (typeof one?.ref === "string" && PICTURE.test(one.ref)) refs.push(one.ref);
  };
  take(direction?.references);
  for (const page of Object.values(direction?.pages ?? {})) take(page?.references);
  return refs;
}

/** Every reference picture kept for an exploration, as paths relative to its evidence folder. */
function keptPictures(canvasDir, slug) {
  const held = [];
  const top = path.join(canvasDir, "evidence", slug);
  const walk = (dir) => {
    let entries = [];
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const one of entries) {
      const full = path.join(dir, one.name);
      if (one.isDirectory()) walk(full);
      else if (PICTURE.test(one.name)) held.push(path.relative(top, full));
    }
  };
  walk(path.join(top, "references"));
  return held;
}

/**
 * What a write is to the explorations: `{ kind, slug, direction }` with kind "directions", "option", "look" or "app" (a subagent's
 * app file after the go), or null when the file is none of these.
 */
export function designTarget({ root, canvasDir, file, agent = null }) {
  const full = path.resolve(root, file);
  const explore = path.join(canvasDir, "project", "explore") + path.sep;
  const all = explorations(canvasDir);
  if (full.startsWith(explore)) {
    const parts = path.relative(explore, full).split(path.sep);
    if (parts.length === 2 && parts[1] === "directions.json") return { kind: "directions", slug: parts[0], direction: null };
    if (parts.length === 3) {
      const one = all.find((each) => each.slug === parts[0]);
      const id = parts[2].split(".")[0];
      return { kind: "option", slug: parts[0], direction: one?.directions.find((each) => each.id === id) ?? null };
    }
    return null;
  }
  const rel = path.relative(root, full);
  if (rel.startsWith("..") || path.isAbsolute(rel)) return null;
  if (rel.split(path.sep).some((part) => SKIP_DIRS.has(part))) return null;
  const stem = path.basename(full).split(".")[0];
  for (const one of all)
    for (const direction of one.directions)
      if (typeof direction?.lookName === "string" && direction.lookName.length >= 3 && direction.lookName === stem) return { kind: "look", slug: one.slug, direction };
  if (agent) {
    const going = all.find((one) => goRecorded(canvasDir, one.slug));
    if (going) return { kind: "app", slug: going.slug, direction: null };
  }
  return null;
}

/** The scratch record of notes already given (rounds/design-skill-notes.json), so a note is said once per session. */
function noteOnce(canvasDir, key) {
  const file = path.join(canvasDir, "rounds", "design-skill-notes.json");
  const seen = readJson(file) ?? {};
  if (seen[key]) return false;
  seen[key] = new Date().toISOString();
  try {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, `${JSON.stringify(seen, null, 2)}\n`);
  } catch {
    /* Said again next time. */
  }
  return true;
}

const SKILL_WORDS = {
  impeccable: "the Impeccable skill (the Skill tool, skill \"impeccable\")",
  "frontend-design": "the frontend-design skill (the Skill tool, skill \"frontend-design\")",
};

/**
 * The verdict on one write: `{ refuse }` with the line to show, `{ note }` once when no design skill is installed, or null.
 * `files` are the paths the write touches (the edit tools' one file, or the files a shell command names).
 */
export function designSkillVerdict({ input, root, canvasDir, files, home = homedir(), transcript = null }) {
  const agent = typeof input?.agent_id === "string" ? input.agent_id : null;
  const targets = files.map((file) => designTarget({ root, canvasDir, file, agent })).filter(Boolean);
  if (targets.length === 0) return null;
  const skill = designSkill(root, home);
  if (!skill) {
    const key = `${input?.session_id ?? "session"}:${agent ?? "main"}`;
    return noteOnce(canvasDir, key)
      ? { note: "design-canvas: neither Impeccable nor the frontend-design skill is installed, so these designs are made without a design skill and come out clearly weaker. Impeccable installs from impeccable.style" }
      : null;
  }
  const own = transcript === null ? ownTranscript(input) : null;
  const text = transcript ?? readText(own);
  if (text === null) {
    /* A check that cannot run never blocks work, but it is never silent: the agent is told, and the install check reports it. */
    const key = `unreadable:${input?.session_id ?? "session"}:${agent ?? "main"}`;
    return noteOnce(canvasDir, key)
      ? {
          note:
            `design-canvas: the check that ${agent ? "this agent" : "this session"} called ${SKILL_WORDS[skill]} could not run: its own record (${own ?? "no transcript path given"}) could not be read, so nothing holds the design to it. ` +
            `Call it yourself before writing designs`,
        }
      : null;
  }
  const who = agent ? "this agent" : "this session";
  /* A builder's work ends once its direction passed its look and the round was handed to the reviewer; until the hand-over a
     fix to any direction is still welcome. The designer is never held by it. */
  if (agent) {
    const mine = builderDirection(text);
    for (const one of targets) {
      const id = one.direction?.id ?? (one.kind === "app" || one.kind === "look" ? mine : null);
      if (id && (!mine || mine === id) && lookLocked(canvasDir, one.slug, id))
        return {
          refuse:
            `design-canvas: refused, the direction ${id} passed its look and this round is with the reviewer, so its work is done: report back now and change nothing more. ` +
            `The reviewer's comments on the canvas reopen it in the next round`,
        };
    }
  }
  if (!skillsCalled(text).has(skill))
    return {
      refuse:
        `design-canvas: refused, the designs of an exploration are made with ${SKILL_WORDS[skill]}, and ${who} has not called it yet. ` +
        `Call it now and follow it, then write this file again. A call made by another agent of the session does not count: every builder calls it itself`,
    };
  /* Reference pictures: the files a builder writes come after opening its direction's pictures. */
  const drawn = targets.filter((one) => one.kind !== "directions");
  if (drawn.length === 0) return null;
  const opened = filesRead(text).map((file) => file.split(path.sep).join("/"));
  for (const one of drawn) {
    const own = one.direction ? directionPictures(one.direction) : [];
    const wanted = own.length > 0 ? own : keptPictures(canvasDir, one.slug);
    if (wanted.length === 0) continue;
    const seen = wanted.some((ref) => opened.some((file) => file.endsWith(`/${ref.replace(/^\/+/, "")}`) || file.endsWith(`/${path.basename(ref)}`)));
    if (!seen) {
      const list = wanted.slice(0, 4).map((ref) => path.join("design-canvas", "evidence", one.slug, ref)).join(", ");
      return {
        refuse:
          `design-canvas: refused, ${one.direction ? `the direction ${one.direction.id}` : "this direction"} is built from its reference pictures, and ${who} has not opened one yet. ` +
          `Open them with the Read tool (${list}${wanted.length > 4 ? ", ..." : ""}), then write this file again`,
      };
    }
  }
  return null;
}

/**
 * The project files a shell command writes, read by the skill's own shell reader (shell-writes.mjs), so a read-only command
 * (grep, cat, a pattern that only looks like a write) is never taken for one. A target the reader cannot name is left out.
 */
export function shellWrites(command, root) {
  const isDir = (abs) => {
    try {
      return statSync(abs).isDirectory();
    } catch {
      return false;
    }
  };
  try {
    return parsedWrites(String(command ?? ""), { cwd: root, isDir })
      .writes.map((one) => one.path)
      .filter((file) => typeof file === "string" && !isDir(file));
  } catch {
    return [];
  }
}

/** The sessions in which the design-skill check could not read an agent's own record (the notes file), for the install check. */
export function unreadableChecks(canvasDir) {
  const seen = readJson(path.join(canvasDir, "rounds", "design-skill-notes.json")) ?? {};
  return Object.entries(seen)
    .filter(([key]) => key.startsWith("unreadable:"))
    .map(([key, at]) => ({ who: key.slice("unreadable:".length), at }));
}
