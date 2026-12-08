/**
 * design-canvas — the go: nothing of an exploration is built from a plan that has not passed every plan check and been printed.
 *
 *   explore-map.mjs --canvas <slug> --print   runs every plan check and records the plan it printed (`recordPrinted`)
 *   explore-map.mjs --canvas <slug> --go      records the go (`recordGo`) right after, in the same turn: no reply is awaited,
 *                                             since the plans reach the reviewer with the first round's result
 *   the brief (--brief) and the round         refuse without a go that still holds (`goProblem`)
 *
 * What a go covers is each direction's difference and screen, page by page (`planSnapshot`). An edit after the go clears it only
 * when a page or a direction was added, or a direction's `differs` or `screen` was rewritten (`planChanges`): a word or two changed
 * keeps it, so a wording fix never needs a new print.
 *
 * The record is `design-canvas/rounds/explore-<slug>.go.json`: `{ printed: { at, snapshot }, go: { at, snapshot } }`.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";

export const goFile = (canvasDir, slug) => path.join(canvasDir, "rounds", `explore-${slug}.go.json`);

/** How much two texts must share (their meaningful words, Jaccard) to count as the same difference or the same screen. */
export const SAME_TEXT = 0.7;

const STOP = new Set("a an the and or of for to in on with by from as at is are it its this that these those each every one".split(" "));
const wordSet = (text) =>
  new Set(
    String(text ?? "")
      .toLowerCase()
      .split(/[^\p{L}\p{N}]+/u)
      .filter((word) => word.length > 2 && !STOP.has(word)),
  );
/** The share of meaningful words two texts have in common, of all the words either has (1 when both are empty). */
export function sameness(a, b) {
  const x = wordSet(a);
  const y = wordSet(b);
  if (x.size === 0 && y.size === 0) return 1;
  const common = [...x].filter((word) => y.has(word)).length;
  return common / (x.size + y.size - common);
}

/** What a go covers: per question id, each plan entry's id (its option file name, else its place), difference and screen. */
export function planSnapshot(map) {
  const out = {};
  for (const question of Array.isArray(map?.questions) ? map.questions : []) {
    if (!question || typeof question.id !== "string") continue;
    out[question.id] = (Array.isArray(question.plan) ? question.plan : []).map((one, n) => ({
      id: typeof one?.option === "string" && one.option ? one.option : `#${n + 1}`,
      differs: String(one?.differs ?? one?.answers ?? ""),
      screen: (Array.isArray(one?.screen) ? one.screen : []).map((part) => `${part?.part ?? ""}: ${part?.does ?? ""}`),
    }));
  }
  return out;
}

/** What changed between two snapshots that needs the plan checked and printed again, in plain words; empty when nothing did. */
export function planChanges(before, after) {
  const changes = [];
  for (const [question, entries] of Object.entries(after ?? {})) {
    const was = before?.[question];
    if (!was) {
      if (entries.length) changes.push(`the page "${question}" was added`);
      continue;
    }
    for (const one of entries) {
      const old = was.find((other) => other.id === one.id);
      if (!old) {
        changes.push(`direction ${one.id} was added on "${question}"`);
        continue;
      }
      if (sameness(old.differs, one.differs) < SAME_TEXT) changes.push(`what makes ${one.id} different on "${question}" was rewritten`);
      if (old.screen.length !== one.screen.length) changes.push(`the screen of ${one.id} on "${question}" gained or lost a part`);
      else if (sameness(old.screen.join(" "), one.screen.join(" ")) < SAME_TEXT) changes.push(`the screen of ${one.id} on "${question}" was rewritten`);
    }
  }
  return changes;
}

/** The record, `{}` when there is none or it cannot be read. */
export function readGo(canvasDir, slug) {
  try {
    const record = JSON.parse(readFileSync(goFile(canvasDir, slug), "utf8"));
    return record && typeof record === "object" && !Array.isArray(record) ? record : {};
  } catch {
    return {};
  }
}
function writeGo(canvasDir, slug, record) {
  mkdirSync(path.dirname(goFile(canvasDir, slug)), { recursive: true });
  writeFileSync(goFile(canvasDir, slug), `${JSON.stringify(record, null, 2)}\n`);
}

/** `--print` showed the plan: kept with what it held. A go whose plan has since changed is cleared here too. */
export function recordPrinted({ canvasDir, slug, map, now = new Date() }) {
  const record = readGo(canvasDir, slug);
  const snapshot = planSnapshot(map);
  const next = { ...record, printed: { at: now.toISOString(), snapshot } };
  if (record.go && planChanges(record.go.snapshot, snapshot).length > 0) delete next.go;
  writeGo(canvasDir, slug, next);
}

/** The command line that shows the plan, and the one that records the go, as a refusal names them. */
const steps = (tool, slug) =>
  `check and print the plan with ${tool} --canvas ${slug} --print, then record the go with ${tool} --canvas ${slug} --go at once ` +
  `(no reply is awaited: the plans go to the reviewer with the first round's result)`;

/** `--go`: `{ ok: true }` once recorded, or `{ problem }` in one plain line. `tool` is how a line names explore-map.mjs. */
export function recordGo({ canvasDir, slug, map, tool = "explore-map.mjs", now = new Date() }) {
  const record = readGo(canvasDir, slug);
  if (!record.printed) return { problem: `the plan of ${slug} was never checked and printed, so there is nothing to go on: ${steps(tool, slug)}` };
  const changes = planChanges(record.printed.snapshot, planSnapshot(map));
  if (changes.length > 0) return { problem: `the plan changed since it was printed (${changes.join("; ")}), so its checks have not run on it: ${steps(tool, slug)}` };
  writeGo(canvasDir, slug, { ...record, go: { at: now.toISOString(), snapshot: planSnapshot(map) } });
  return { ok: true };
}

/**
 * Pages of an exploration built in parts join its go once `--next-pages` has checked their plans: the printed plan and the go both
 * cover them from then on. A map with no go recorded is left as it is. Returns whether the record changed.
 */
export function extendGo({ canvasDir, slug, map }) {
  const record = readGo(canvasDir, slug);
  if (!record.go) return false;
  const added = planSnapshot(map);
  const next = { ...record, go: { ...record.go, snapshot: { ...record.go.snapshot, ...added } } };
  if (record.printed) next.printed = { ...record.printed, snapshot: { ...record.printed.snapshot, ...added } };
  writeGo(canvasDir, slug, next);
  return true;
}

/**
 * Null while the recorded go still covers the map, else the one line that refuses a build. A go the map has outgrown (a page or a
 * direction added, a difference or a screen rewritten) is cleared, so the next try asks again. `built` says the exploration was
 * photographed in an earlier round: later rounds follow the reviewer's verdicts and comments on the canvas, and need no new go.
 */
export function goProblem({ canvasDir, slug, map, built = false, tool = "explore-map.mjs" }) {
  if (built) return null;
  const record = readGo(canvasDir, slug);
  if (!record.go) return `nothing is built before the go: ${steps(tool, slug)}`;
  const changes = planChanges(record.go.snapshot, planSnapshot(map));
  if (changes.length === 0) return null;
  const { go, ...rest } = record;
  void go;
  writeGo(canvasDir, slug, rest);
  return `the plan changed after the go (${changes.join("; ")}), so the go no longer covers it: ${steps(tool, slug)}`;
}

/* ------------------------------------------------------------------ the shared base, finished */

/**
 * The groundwork's code is finished: `explore-map.mjs --canvas <slug> --base-ready` writes
 * `design-canvas/rounds/explore-<slug>.base-ready.json` (`{ at }`), and each builder's `explore-look.mjs` waits for it before it
 * builds or measures anything, since a direction cannot be drawn on a base that is still changing.
 */
export const baseReadyFile = (canvasDir, slug) => path.join(canvasDir, "rounds", `explore-${slug}.base-ready.json`);

/** Records that the shared base is finished, now. */
export function recordBaseReady({ canvasDir, slug, now = new Date() }) {
  const file = baseReadyFile(canvasDir, slug);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify({ at: now.toISOString() }, null, 2)}\n`);
  return file;
}

/** The record (`{ at }`), or null while the shared base is not marked finished. */
export function readBaseReady(canvasDir, slug) {
  try {
    const record = JSON.parse(readFileSync(baseReadyFile(canvasDir, slug), "utf8"));
    return record && typeof record.at === "string" ? record : null;
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ the transcript: was a question answered (--ask-references)? */

/* The harness's own wrappers in a typed entry: never the person's words. */
const WRAPPERS = /<(system-reminder|command-name|command-message|command-args|local-command-stdout|local-command-stderr|local-command-caveat|bash-input|bash-stdout|bash-stderr|task-notification)>[\s\S]*?<\/\1>/g;
/* Texts the harness writes in a user entry of its own: a skill's load, a picture's size, an interruption. */
const HARNESS = /^\s*(?:Base directory for this skill:|\[Image[:\s#]|\[Request interrupted|Caveat: The messages below)/;

/** The text of a message's content: a string, or the text parts of a list; null when it holds a tool's result. */
function textOf(content) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return null;
  if (content.some((one) => one?.type === "tool_result")) return null;
  return content
    .filter((one) => one?.type === "text" && typeof one.text === "string")
    .map((one) => one.text)
    .join("\n");
}

/**
 * Whether a transcript line is a message the person typed: a user entry that is no tool result, no skill's or harness's text
 * (`isMeta`, `isSynthetic`, a skill's load, a picture's caption), no summary, no subagent's prompt (`isSidechain`, or a stream
 * event of a subagent), and, where it says where it came from, the person's; or a message they sent while the agent worked
 * (a `queued_command` attachment from a human). A line that is not JSON counts for nothing.
 */
export function isPersonMessage(line) {
  if (!line.includes('"user"') && !line.includes('"queued_command"')) return false;
  let entry;
  try {
    entry = JSON.parse(line);
  } catch {
    return false;
  }
  if (!entry || entry.isSidechain || entry.isMeta || entry.isSynthetic || entry.isCompactSummary || entry.parent_tool_use_id) return false;
  let text = null;
  if (entry.type === "attachment") {
    const queued = entry.attachment;
    if (queued?.type !== "queued_command" || queued.isMeta || queued.origin?.kind !== "human" || (queued.commandMode ?? "prompt") !== "prompt") return false;
    text = textOf(queued.prompt);
  } else {
    if (entry.type !== "user") return false;
    if (entry.origin && typeof entry.origin === "object" && "kind" in entry.origin && entry.origin.kind !== "human") return false;
    text = textOf(entry.message?.content);
  }
  if (typeof text !== "string") return false;
  const own = text.replace(WRAPPERS, " ").trim();
  return own.length > 0 && !HARNESS.test(own);
}

/** Does this Bash command run explore-map.mjs with `flag` (--print by default; for `slug`, when the command names a canvas)? */
export function printsPlan(command, slug = null, flag = "--print") {
  const runs = new RegExp(`(?:^|\\s)${flag}(?=\\s|$)`);
  for (const segment of String(command ?? "").split(/[;&|\n]+/)) {
    if (!/explore-map\.mjs\b/.test(segment) || !runs.test(segment)) continue;
    const named = /(?:^|\s)--canvas(?:=|\s+)["']?([a-z0-9-]+)/.exec(segment)?.[1] ?? null;
    if (!slug || !named || named === slug) return true;
  }
  return false;
}

/** Whether a transcript line is the agent's call that ran `flag` (--print) for `slug`. */
function isPrintCall(line, slug, flag = "--print") {
  if (!line.includes('"tool_use"') || !line.includes(flag)) return false;
  let entry;
  try {
    entry = JSON.parse(line);
  } catch {
    return false;
  }
  if (entry?.type !== "assistant" || entry.isSidechain || entry.parent_tool_use_id) return false;
  const items = Array.isArray(entry.message?.content) ? entry.message.content : [];
  return items.some((item) => item?.type === "tool_use" && item.name === "Bash" && printsPlan(item.input?.command, slug, flag));
}

/** A line's transcript record: a stream-json log puts a clock and a tab before it. */
const record = (line) => {
  const tab = line.indexOf("\t");
  return tab > 0 && tab < 40 && !line.trimStart().startsWith("{") ? line.slice(tab + 1) : line;
};

/**
 * Lines of a transcript, oldest first: `{ printed, answered }`, where `printed` says a call ran --print for `slug`, and `answered`
 * that the person typed a message after the last such call. A line may be a raw transcript record or "time<TAB>record".
 */
export function answeredAfterPrint(lines, slug = null, flag = "--print") {
  let answered = false;
  for (let at = lines.length - 1; at >= 0; at -= 1) {
    const line = record(lines[at]);
    if (isPrintCall(line, slug, flag)) return { printed: true, answered };
    if (!answered && isPersonMessage(line)) answered = true;
  }
  return { printed: false, answered: false };
}

/** How much of a transcript is read at most, from its end, in pieces of CHUNK bytes. */
const LIMIT = 512 * 1024 * 1024;
const CHUNK = 8 * 1024 * 1024;

/**
 * `answeredAfterPrint` on a transcript file, read backward from its end in pieces until the last --print call is met, so a long
 * session costs only what followed it. `flag` names the call the answer must follow (--print, or --ask-references). Null when the
 * file cannot be read.
 */
export function answeredInFile(file, slug = null, flag = "--print") {
  if (typeof file !== "string" || file === "" || !existsSync(file)) return null;
  let fd;
  try {
    fd = openSync(file, "r");
    const size = statSync(file).size;
    const floor = Math.max(0, size - LIMIT);
    let end = size;
    let carry = Buffer.alloc(0);
    let answered = false;
    while (end > floor) {
      const start = Math.max(floor, end - CHUNK);
      const buffer = Buffer.alloc(end - start);
      readSync(fd, buffer, 0, buffer.length, start);
      const joined = carry.length ? Buffer.concat([buffer, carry]) : buffer;
      /* The first line of a piece may be cut: it waits for the piece before it, unless this piece starts the range. */
      const cut = start === floor ? -1 : joined.indexOf(0x0a);
      if (cut === -1 && start !== floor) {
        carry = joined;
        end = start;
        continue;
      }
      const lines = joined.subarray(cut + 1).toString("utf8").split("\n");
      const found = answeredAfterPrint(lines, slug, flag);
      if (found.printed) return { printed: true, answered: answered || found.answered };
      answered ||= lines.some((line) => isPersonMessage(record(line)));
      carry = cut === -1 ? Buffer.alloc(0) : joined.subarray(0, cut);
      end = start;
    }
    return { printed: false, answered: false };
  } catch {
    return null;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

/* ------------------------------------------------------------------ reference pictures are required */

/**
 * An exploration is built from reference pictures: the person's own, or screens found with Mobbin for the products they name. With
 * none given, `explore-map.mjs --ask-references` prints the question and records that it was asked (`recordAsked`); nothing is planned
 * until pictures are kept in design-canvas/evidence/<slug>/references/<screen>/. There is no answer that unlocks planning without them:
 * `--no-references` and a plan's `"references": { "none": ... }` are refused with `NO_REFERENCES_REFUSAL`.
 *
 * The record is `design-canvas/rounds/explore-<slug>.references.json`: `{ asked: { at } }`.
 */
export const referencesFile = (canvasDir, slug) => path.join(canvasDir, "rounds", `explore-${slug}.references.json`);

/** The question shown to the reviewer, word for word. */
export const REFERENCES_QUESTION =
  "Which reference pictures should these designs be built from? The exploration starts only from real reference screens: drop screenshots of products you like into the project, or connect Mobbin and name the products, and say so.";

/** Where the reference pictures of an exploration are kept. */
export const referencesFolder = (slug = "<slug>") => `design-canvas/evidence/${slug}/references/<screen>/`;

/** The one line that refuses planning without reference pictures. */
export const noneRefusal = (tool = "explore-map.mjs", slug = "<slug>") =>
  `an exploration is built only from reference pictures, and this one names none: keep the reviewer's pictures, or screens found with Mobbin for the products they name, in ${referencesFolder(slug)} with notes.md and name them in "references"; with none given, ask with ${tool} --canvas ${slug} --ask-references, end the turn and wait for them`;

/** The same refusal, for the old way of answering that there are none. */
export const NO_REFERENCES_REFUSAL = (tool = "explore-map.mjs", slug = "<slug>") =>
  `refused: an exploration does not start without reference pictures. Keep the reviewer's pictures, or screens found with Mobbin for the products they name, in ${referencesFolder(slug)} with notes.md, then run ${tool} --canvas ${slug} --start again`;

function writeReferences(canvasDir, slug, record) {
  mkdirSync(path.dirname(referencesFile(canvasDir, slug)), { recursive: true });
  writeFileSync(referencesFile(canvasDir, slug), `${JSON.stringify(record, null, 2)}\n`);
}

/** `--ask-references`: records that the question was asked, now. */
export function recordAsked({ canvasDir, slug, now = new Date() }) {
  writeReferences(canvasDir, slug, { asked: { at: now.toISOString() } });
  return referencesFile(canvasDir, slug);
}

const PICTURE = /\.(?:png|jpe?g|webp|gif|avif|heic)$/i;
/** The reference pictures the project holds for the exploration: files under evidence/<slug>/references/, and the questions' own references. */
export function referencePicturesHeld({ canvasDir, slug, map }) {
  const held = [];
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
      else if (PICTURE.test(one.name)) held.push(full);
    }
  };
  walk(path.join(canvasDir, "evidence", slug, "references"));
  for (const question of Array.isArray(map?.questions) ? map.questions : [])
    for (const one of Array.isArray(question?.references) ? question.references : []) if (typeof one === "string" && one.trim()) held.push(one);
  return held;
}

/** `--no-references`: always refused, since an exploration is built only from reference pictures. */
export function recordNoReferences({ slug, tool = "explore-map.mjs" } = {}) {
  return { problem: NO_REFERENCES_REFUSAL(tool, slug) };
}

/** Kept for callers that ask: an answer of "no references" never counts, so this is always false. */
export const noReferencesRecorded = () => false;

/* ------------------------------------------------------------------ the step clock */

/** Where `--start` keeps when the exploration began: rounds/explore-<slug>.clock.json. */
export const clockFile = (canvasDir, slug) => path.join(canvasDir, "rounds", `explore-${slug}.clock.json`);

/** `--start`: the exploration's clock starts now. */
export function recordClockStart({ canvasDir, slug, now = new Date() }) {
  mkdirSync(path.dirname(clockFile(canvasDir, slug)), { recursive: true });
  writeFileSync(clockFile(canvasDir, slug), `${JSON.stringify({ start: now.toISOString() }, null, 2)}\n`);
}

/** The time budget of an exploration of `count` directions, in minutes: about 10 for three, 15 for five, never more than 20. */
export const clockBudget = (count) => Math.min(20, Math.max(10, Math.round(10 + (Math.max(3, count) - 3) * 2.5)));

/**
 * One line: the time since `--start` beside the budget for the directions written, or null without a start. Information only:
 * nothing is refused for time.
 */
export function clockLine({ canvasDir, slug, count = null, now = new Date() }) {
  let start = NaN;
  try {
    start = Date.parse(JSON.parse(readFileSync(clockFile(canvasDir, slug), "utf8")).start);
  } catch {
    return null;
  }
  if (!Number.isFinite(start)) return null;
  let directions = count;
  if (directions === null) {
    try {
      const read = JSON.parse(readFileSync(path.join(canvasDir, "project", "explore", slug, "directions.json"), "utf8"));
      directions = Array.isArray(read?.directions) ? read.directions.length : 3;
    } catch {
      directions = 3;
    }
  }
  const seconds = Math.max(0, Math.round((now.getTime() - start) / 1000));
  const shown = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
  const budget = clockBudget(directions);
  const over = seconds > 20 * 60 ? ", past 20 minutes" : seconds > budget * 60 ? ", past the budget" : "";
  return `clock: ${shown} since --start (about ${budget} minutes for ${directions} direction(s), 20 at most${over})`;
}
