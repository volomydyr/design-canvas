#!/usr/bin/env node
/**
 * design-canvas — the verdict on each option, and whether the canvas knows it.
 *
 * A verdict is a comment: liking or disliking an option writes a record into `design-canvas/comments/<canvas>.json`, and the
 * hand-off prompt and the next round are generated from that file. A verdict given in conversation instead of on the canvas
 * would be missing from it, so it is recorded here and the file and the conversation agree.
 *
 *   node <skill>/tool/verdicts.mjs list   --canvas <slug>
 *   node <skill>/tool/verdicts.mjs check  --canvas <slug>
 *   node <skill>/tool/verdicts.mjs record --canvas <slug> --screen <id> --value like|dislike
 *
 * `check` exits 1 when any option on the exploration has no verdict, and names them. Run it before
 * generating a round; a round built on an unknown verdict is a guess presented as a decision.
 *
 * Likes and dislikes are the reviewer's until Hand Off, like notes (`handedOffAt`, core/note-state.mjs): `list` and `check` read
 * only what a Hand Off carried and say how many more there are, without naming them. `--before-handoff` reads them all, only when
 * the reviewer asked in the chat to have them looked at early, and says so.
 *
 * `record` is for a verdict given in conversation. It writes the same shape the canvas button writes, so it drains, replaces
 * and decides the next round identically; it is marked `recordedBy: "agent"`, so Send to Agent never counts it, and its note
 * says it came from conversation.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { handedOff } from "../core/note-state.mjs";
import { coreFile, projectFrom, toolCommand, withoutProject } from "./project-root.mjs";

/* The project this run works on (`--project`, else the git top of the working directory) and its canvas folder. */
const { root: ROOT, canvasDir: CANVAS_DIR } = projectFrom();
await (await import("../scripts/catch-up.mjs")).startOfRun({ who: "verdicts", root: ROOT });
const relative = (file) => path.relative(ROOT, file);

const argv = withoutProject(process.argv.slice(2));
const mode = argv[0];
const argOf = (name) => {
  const at = argv.indexOf(`--${name}`);
  return at === -1 ? undefined : argv[at + 1];
};

/* A flag this tool does not read is refused, never ignored. Every flag it reads takes a value. */
{
  const valued = ["canvas", "screens", "screen", "value"];
  const unknown = [];
  for (let at = 1; at < argv.length; at += 1) {
    const name = argv[at].startsWith("--") ? argv[at].slice(2) : null;
    if (name === "before-handoff") continue;
    if (name === null || !valued.includes(name)) unknown.push(argv[at]);
    else at += 1;
  }
  if (unknown.length) {
    console.error(
      `verdicts: ${unknown.map((one) => JSON.stringify(one)).join(", ")}: not an argument this tool reads. It reads list, check or ` +
        `record, then --canvas <slug>, --screens <dump-screens output>, and for record --screen <id> --value like|dislike; --before-handoff; and --project <root>`,
    );
    process.exit(2);
  }
}

const canvas = argOf("canvas") ?? "main";
if (!/^[a-z0-9][a-z0-9-]*$/.test(canvas)) {
  console.error(`refusing --canvas "${canvas}": a canvas slug is lowercase letters, digits and dashes only`);
  process.exit(1);
}

const file = path.join(CANVAS_DIR, "comments", `${canvas}.json`);
if (!existsSync(file)) {
  console.error(`no review file for canvas "${canvas}", looked for:`);
  console.error(`  ${relative(file)}`);
  console.error("nothing has been reviewed here yet, so there are no verdicts to read.");
  process.exit(1);
}

/* Through the canvas's own reader and writer, so the file stays signed and a changed one is refused (`comment-file.mjs`). */
const { commentPaths, integrityProblem, readCommentFile, updateCommentFile } = await import(pathToFileURL(coreFile("comment-file.mjs")).href);
const paths = commentPaths(CANVAS_DIR, canvas);
const data = await readCommentFile(paths);
const changedOutside = integrityProblem(data, canvas);
if (changedOutside) {
  console.error(changedOutside);
  process.exit(1);
}
const comments = data.comments ?? [];
const isVerdict = (one) => one.kind === "like" || one.kind === "dislike";
/* What the reviewer has not handed off is theirs: read only with --before-handoff, and said when it is. */
const early = argv.includes("--before-handoff");
const visible = comments.filter((one) => early || handedOff(one));
const unsentVerdicts = comments.filter((one) => isVerdict(one) && !one.consumedAt && !handedOff(one));
const verdictOf = (screenId) => visible.find((one) => one.screenId === screenId && isVerdict(one));

/**
 * Which screens are options. Read from the served declaration when it is there, so this tool does not carry a
 * second idea of what an exploration is. `--screens` accepts the same dump the capture uses, for a project
 * whose declaration lives somewhere this cannot guess.
 */
function options() {
  const dump = argOf("screens");
  if (dump && existsSync(dump)) {
    const parsed = JSON.parse(readFileSync(dump, "utf8"));
    const screens = parsed.screens ?? parsed;
    return screens.filter((one) => one.exploration || one.round).map((one) => one.id);
  }
  /* Fallback: the screens already carrying a verdict. Enough for `record`; `check` says the list may be partial. */
  return [...new Set(visible.map((one) => one.screenId))];
}

if (mode === "list" || mode === "check") {
  const ids = options();
  if (early && unsentVerdicts.length > 0)
    console.log(`--before-handoff: ${unsentVerdicts.length} like(s) or dislike(s) the reviewer has not handed off yet are included, because they asked to have them looked at early`);
  const missing = ids.filter((id) => !verdictOf(id));
  for (const id of ids) {
    const verdict = verdictOf(id);
    const said = verdict?.note ? `: ${verdict.note.split("\n")[0].slice(0, 80)}` : "";
    console.log(`  ${verdict ? verdict.kind.padEnd(7) : "none".padEnd(7)} ${id}${said}`);
  }
  if (!early && unsentVerdicts.length > 0)
    console.log(`\n${unsentVerdicts.length} more ${unsentVerdicts.length === 1 ? "like or dislike" : "likes or dislikes"} the reviewer has not handed off yet (theirs until they press Hand Off)`);
  if (!argOf("screens")) {
    console.log(
      "\nnote: no --screens dump given, so this lists only screens the reviewer has already touched.\n" +
        "For the full option list pass --screens <dump-screens output>.",
    );
  }
  if (mode === "check" && missing.length > 0) {
    console.error(
      `\n${missing.length} option(s) have no recorded verdict: ${missing.join(", ")}\n` +
        "A round generated now would be built on an assumption. If the reviewer decided in conversation, record it:\n" +
        `  ${toolCommand("verdicts.mjs")} record --canvas ${canvas} --screen <id> --value like|dislike`,
    );
    process.exit(1);
  }
  process.exit(0);
}

if (mode === "record") {
  const screenId = argOf("screen");
  const value = argOf("value");
  if (!screenId || (value !== "like" && value !== "dislike")) {
    console.error("record needs --screen <id> and --value like|dislike.");
    process.exit(1);
  }

  const photographedAt = (id) => {
    try {
      const shots = JSON.parse(readFileSync(path.join(CANVAS_DIR, "shots", canvas, "manifest.json"), "utf8")).shots ?? [];
      const shot = shots.find((one) => one.screenId === id);
      return typeof shot?.url === "string" ? shot.url.replace(/^https?:\/\/[^/]+/, "") : "";
    } catch {
      return "";
    }
  };
  const existing = verdictOf(screenId);
  const shape = comments.find((one) => one.screenId === screenId);
  const now = new Date().toISOString();
  /* One verdict per screen: replaced, never appended — the same rule the canvas button follows. */
  const record = {
    id: existing?.id ?? `v${Date.now().toString(36)}`,
    flowId: existing?.flowId ?? shape?.flowId ?? "",
    screenId,
    kind: value,
    label: existing?.label ?? shape?.label ?? screenId,
    /* The address the frame was photographed at goes into the signed record, so what the verdict judged never rests on an unsigned file. */
    route: existing?.route || shape?.route || photographedAt(screenId) || "",
    state: existing?.state ?? shape?.state ?? null,
    region: existing?.region ?? shape?.region ?? { x: 0, y: 0, w: 1, h: 1 },
    image: existing?.image ?? shape?.image ?? "",
    note: `${value === "like" ? "Liked" : "Disliked"} in conversation, not clicked on the canvas.`,
    createdAt: existing?.createdAt ?? now,
    editedAt: existing ? now : undefined,
    /* Said to the agent in conversation: handed off as it is recorded, and marked as the agent's record, so the canvas never counts
       it as the reviewer's to send (core/handoff.ts `handoffPrompt`). */
    handedOffAt: now,
    recordedBy: "agent",
  };

  /* Applied to the file as it is under the lock, so a save on the page meanwhile is kept. */
  await updateCommentFile(paths, (file) => ({ ...file, comments: [...file.comments.filter((one) => one.id !== record.id), record] }), `${value} on ${screenId}, recorded from conversation`);
  console.log(`  ${value} recorded on ${screenId} in ${relative(file)}`);
  console.log("  it drains, replaces and decides the next round like a clicked one; Send to Claude does not count it, since you already have it");
  process.exit(0);
}

console.error(readFileSync(new URL(import.meta.url), "utf8").split("*/")[0]);
process.exit(2);
