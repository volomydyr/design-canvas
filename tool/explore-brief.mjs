/**
 * design-canvas — the whole prompt for the helper that builds one direction of an exploration.
 *
 *   explore-map.mjs --canvas <slug> --brief <direction id>
 *
 * A builder has read neither the skill nor the design skill Impeccable, so everything it needs is in the text this prints: the
 * product (PRODUCT.md), today's screens item by item (the inventory), the groundwork notes on how a direction plugs in, the
 * direction's foundation as a ready block of CSS custom properties when directions.json gives one, its whole plan on every page,
 * its reference pictures and their notes, its limits, its loop (explore-look.mjs, looked at and run again until LOOK PASS), and
 * where Impeccable is and how to load it. Plain text, read top to bottom. A builder that is a fork of the designer session already
 * knows most of it; the brief stays whole so an ordinary subagent can build from it too.
 *
 * The same file holds the session's card (`cardText`, printed by `explore-map.mjs --start`), the shared base's contract it writes
 * (`baseText`, `explore-map.mjs --base`) and the reference sheets it makes.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { closeSync, copyFileSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";

import { foundationCss, lookNameOf, OVERUSED_FONTS } from "./directions.mjs";
import { noneRefusal, referencesFolder } from "./explore-go.mjs";
import { installedSkill } from "./design-skill-guard.mjs";

/** Longest a file is quoted into a brief, in lines; past it, the brief quotes its start and names the file to read whole. */
export const QUOTE_LINES = 70;

export const inventoryFile = (canvasDir, slug) => path.join(canvasDir, "evidence", slug, "inventory.md");
export const baseFile = (canvasDir, slug) => path.join(canvasDir, "evidence", slug, "base.md");
export const builtFolder = (canvasDir, slug, id) => path.join(canvasDir, "evidence", slug, "built", id);

/**
 * Impeccable's folder: the project's `.claude/skills/impeccable`, then the person's `~/.claude/skills/impeccable`, then any
 * `impeccable` skill folder under `~/.claude/plugins`. A folder counts when it holds a SKILL.md. Null when none is installed.
 */
export function impeccableFolder(root, home = homedir()) {
  const holds = (dir) => existsSync(path.join(dir, "SKILL.md"));
  for (const dir of [path.join(root, ".claude", "skills", "impeccable"), path.join(home, ".claude", "skills", "impeccable")]) if (holds(dir)) return dir;
  const plugins = path.join(home, ".claude", "plugins");
  const found = [];
  const walk = (dir, depth) => {
    if (depth > 6 || found.length) return;
    let entries = [];
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name === "node_modules" || entry.name.startsWith(".")) continue;
      const at = path.join(dir, entry.name);
      if (entry.name === "impeccable" && holds(at)) {
        found.push(at);
        return;
      }
      walk(at, depth + 1);
    }
  };
  walk(plugins, 0);
  return found[0] ?? null;
}

/** A file quoted into the brief: its text, cut at QUOTE_LINES with a line naming it, or null when it does not exist. */
function quoted(file, shown) {
  if (!existsSync(file)) return null;
  const lines = readFileSync(file, "utf8").replace(/\s+$/, "").split("\n");
  if (lines.length <= QUOTE_LINES) return lines;
  return [...lines.slice(0, QUOTE_LINES), `[${lines.length - QUOTE_LINES} more lines: read ${shown} whole before you start]`];
}

/** A direction's whole plan, from directions.json when it holds it, else from the map's plan entries of that option. */
function directionOf({ id, directions, map, optionIds }) {
  const fromFile = (directions ?? []).find((one) => one?.id === id);
  const pages = [];
  for (const question of map.questions ?? []) {
    const plans = Array.isArray(question.plan) ? question.plan : [];
    const ids = optionIds(question);
    let at = plans.findIndex((one) => one?.option === id);
    if (at === -1) at = ids.indexOf(id);
    if (at === -1 || !plans[at]) continue;
    pages.push({ question, plan: plans[at] });
  }
  if (pages.length === 0) return null;
  const first = pages[0].plan;
  return {
    id,
    label: fromFile?.label ?? id.replace(/^\d+-/, "").split("-").map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join(" "),
    note: fromFile?.note ?? first.answers ?? "",
    differs: fromFile?.differs ?? first.differs ?? "",
    foundation: fromFile?.foundation ?? null,
    lookName: fromFile ? lookNameOf(fromFile) : id.replace(/^\d+-/, ""),
    look: fromFile?.look ?? first.look ?? {},
    reuse: fromFile?.reuse ?? first.reuse ?? [],
    /* Without the directions file, the edge cases every page's plan lists are the direction's own. */
    edges: Array.isArray(fromFile?.edges) ? fromFile.edges : (Array.isArray(first.edges) ? first.edges : []).filter((edge) => pages.every(({ plan }) => Array.isArray(plan.edges) && plan.edges.includes(edge))),
    pages,
  };
}

/** Where a reference picture is: a kept file under the exploration's evidence, a question's own reference, or as written. */
function picturePath({ root, canvasDir, slug, question, ref }) {
  const name = String(ref ?? "").trim();
  const kept = path.join(canvasDir, "evidence", slug, name);
  if (name && !name.includes("..") && existsSync(kept)) return path.relative(root, kept);
  const listed = (question.references ?? []).find((one) => typeof one === "string" && (one === name || one.endsWith(`/${name}`)));
  return listed ?? name;
}

/** The notes kept beside a page's references (`evidence/<slug>/references/<page>/notes.md`), those that exist. */
function notesOf({ root, canvasDir, slug, question }) {
  const out = [];
  for (const name of [question.id, question.surface].filter(Boolean)) {
    const file = path.join(canvasDir, "evidence", slug, "references", String(name).toLowerCase().replace(/[^a-z0-9-]+/g, "-"), "notes.md");
    if (existsSync(file) && !out.includes(path.relative(root, file))) out.push(path.relative(root, file));
  }
  return out;
}

/* ------------------------------------------------------------------ references carried by pictures */

/**
 * Words that say a reference screen is carried by pictures: illustrations, 3D objects, textured or photographed imagery. "Picture",
 * "image" and "icon" alone name nothing, and a profile photo or an avatar is no picture a design is built around.
 */
export const PICTURE_WORDS = /\billustrat\w*|\b3-?d\b|\bthree[- ]dimensional\b|\btextur\w*|\bleather\b|\bfabric\b|\bphoto(?:s|graph\w*)?\b|\bartwork\b|\bmascots?\b|\bstickers?\b|\bisometric\b|\bclay\b|\bskeuomorph\w*/gi;
const NOT_A_PICTURE = /\b(?:profile|avatar|user|contact|account)\s+(?:photo|picture|image)s?\b|\bphoto\s+avatars?\b/gi;
const NEGATION = /\b(?:no|not|never|without|none)\b/i;

/** The picture words a text uses for what a screen shows, a word said as absent ("no illustrations") left out. */
export function pictureWords(text) {
  const clean = String(text ?? "").replace(NOT_A_PICTURE, " ");
  const found = [];
  for (const hit of clean.matchAll(PICTURE_WORDS)) {
    const clause = clean.slice(0, hit.index).split(/[.;:,(]/).pop();
    if (NEGATION.test(clause.split(/\s+/).slice(-4).join(" "))) continue;
    const word = hit[0].toLowerCase();
    if (!found.includes(word)) found.push(word);
  }
  return found;
}

/** The line of a references folder's notes.md that describes one picture (the line naming its file), or "". */
export function noteLineOf(canvasDir, slug, ref) {
  const name = String(ref ?? "").trim();
  if (!canvasDir || !slug || !name || name.includes("..")) return "";
  const file = path.join(canvasDir, "evidence", slug, path.dirname(name), "notes.md");
  if (!existsSync(file)) return "";
  const base = path.basename(name);
  return readFileSync(file, "utf8").split("\n").find((line) => line.includes(base)) ?? "";
}

/**
 * The references of a direction whose own words or notes say the screen is carried by pictures, as `[{ ref, words }]`: what it
 * takes, what it is, and its line in the notes are read.
 */
export function pictureUse({ canvasDir, slug, references }) {
  const out = [];
  for (const ref of Array.isArray(references) ? references : []) {
    const name = typeof ref?.ref === "string" ? ref.ref.trim() : "";
    if (!name) continue;
    const words = pictureWords([ref.takes, ref.of, ref.job, noteLineOf(canvasDir, slug, name)].filter(Boolean).join(". "));
    if (words.length && !out.some((one) => one.ref === name)) out.push({ ref: name, words });
  }
  return out;
}

/* ------------------------------------------------------------------ references of the same content, and what each lends */

/*
 * A reference's product shows the same kind of content as the page it serves: a page of a product's photos is designed after apps
 * that curate photos, never after a settings screen that happens to hold the same switch. Each page of the map says its "content"
 * (what it shows and works on, in the person's words), and each reference says its own product's "content". A reference counts
 * toward a page's three screens only when its content and its line in notes.md share a word with the page's content. A reference
 * kept for a control's shape alone is "secondary": true, beside same-content screens, and never counts. A product the reviewer
 * typed in their own words (in a message, or as their own text in an answer, never an offered option they picked) is kept as secondary.
 *
 * Each reference names what it lends to the option that cites it ("lends": { "what", "part", "control" }): the part of the
 * page's plan it lands in, and for a control, which one. The option check refuses a lent control the option's file never draws;
 * the round's seen.json says, per cited reference, where it shows on the option's picture.
 */

/** Words that name no content of their own: a page of "settings" or "items" can be anything. */
export const GENERIC_CONTENT = new Set(
  "setting settings preference preferences option options item items thing things data content contents information info configuration config control controls rule rules value values field fields row rows record records stuff page pages screen screens list lists detail details editor panel section sections view views product products user users account accounts workspace app apps application".split(" "),
);
/** The fewest words a page's "content" says. */
export const CONTENT_WORDS = 3;
/** What a reference can lend an option, and the controls whose lending the option check can see in its file. */
export const LEND_KINDS = ["control", "layout", "pattern", "picture"];
export const LEND_CONTROLS = {
  switch: /\bSwitch\w*\b|role=["']switch["']/,
  radio: /\bRadio\w*\b|type=["']radio["']|role=["']radio(?:group)?["']/,
  checkbox: /\bCheckbox\w*\b|type=["']checkbox["']|role=["']checkbox["']/,
  segmented: /\bSegment\w*|\bToggleGroup\w*/,
  select: /\bSelect\w*\b|<select\b|\bCombobox\w*|\bDropdown\w*/,
  table: /\bTable\w*\b|<table\b|role=["']grid["']/,
  toast: /\btoast\b|\bToast\w*|\bSonner\b/,
  "number field": /type=["']number["']|\bNumber(?:Input|Field)\b|inputMode=["'](?:numeric|decimal)["']/,
  slider: /\bSlider\w*\b|type=["']range["']/,
  tabs: /\bTabs?(?:List|Trigger)?\b|role=["']tab(?:list)?["']/,
  chips: /\bChip\w*\b|\bBadge\w*\b|\bTag\b/,
};
/** The fewest words a seen.json line gives each reference an option cites. */
export const SEEN_REF_WORDS = 6;

const wordList = (text) => String(text ?? "").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
const stemWord = (word) => word.replace(/ies$/u, "y").replace(/(?:es|s)$/u, "");
/** The content words of a text: four letters or more, the generic ones left out, as stems. */
export function contentWords(text) {
  return [...new Set(wordList(text).filter((word) => word.length >= 4 && !GENERIC_CONTENT.has(word) && !GENERIC_CONTENT.has(stemWord(word))).map(stemWord))];
}
const sameWord = (a, b) => a === b || (a.length >= 5 && b.length >= 5 && a.slice(0, 5) === b.slice(0, 5));
/** Whether a text names some of the content `page` names. */
export const namesContent = (text, page) => {
  const own = contentWords(page);
  return own.length > 0 && contentWords(text).some((word) => own.some((mine) => sameWord(word, mine)));
};

const refNameOf = (ref) => (typeof ref?.ref === "string" ? ref.ref.trim() : "");
const refPages = (ref) => [...(typeof ref?.page === "string" ? [ref.page] : []), ...(Array.isArray(ref?.pages) ? ref.pages : [])];
const said = (text) => (typeof text === "string" ? text.trim() : "");

/* ---- the reviewer's own words, read from the session transcripts of the project */

/** The transcript folders of a project: the one Claude Code keeps for its folder and for each folder above it. */
export function transcriptFolders(root, home = homedir()) {
  if (process.env.CANVAS_TRANSCRIPTS) return process.env.CANVAS_TRANSCRIPTS.split(path.delimiter).filter(Boolean);
  const out = [];
  for (let dir = path.resolve(root); ; dir = path.dirname(dir)) {
    const folder = path.join(home, ".claude", "projects", dir.replace(/[^A-Za-z0-9]/g, "-"));
    if (existsSync(folder)) out.push(folder);
    if (path.dirname(dir) === dir) break;
  }
  return out;
}

/** How many of the newest transcripts are read, and how much of each from its end. */
const TRANSCRIPTS = 20;
const TRANSCRIPT_TAIL = 32 * 1024 * 1024;

/** The texts of one transcript line that the person wrote: a typed message, or their own words in an answer to a question. */
export function ownTextsOfLine(line) {
  let entry;
  try {
    entry = JSON.parse(line);
  } catch {
    return [];
  }
  if (!entry || entry.type !== "user" || entry.isSidechain || entry.isMeta || entry.isSynthetic || entry.isCompactSummary || entry.parent_tool_use_id) return [];
  if (entry.origin && typeof entry.origin === "object" && "kind" in entry.origin && entry.origin.kind !== "human") return [];
  /* An answer to a question: an offered option picked is the agent's words; the person's own text, or a note, is theirs. */
  const result = entry.toolUseResult;
  if (result && typeof result === "object" && result.answers && typeof result.answers === "object") {
    const out = [];
    const questions = Array.isArray(result.questions) ? result.questions : [];
    for (const [question, answer] of Object.entries(result.answers)) {
      const offered = new Set((questions.find((one) => one?.question === question)?.options ?? []).map((one) => String(one?.label ?? "").trim()));
      const text = String(answer ?? "").trim();
      if (!offered.has(text) && !text.split(/,\s*/).every((pick) => offered.has(pick.trim()))) out.push(text);
    }
    for (const note of Object.values(result.annotations ?? {})) {
      if (typeof note === "string") out.push(note);
      else if (note && typeof note === "object") for (const value of Object.values(note)) if (typeof value === "string") out.push(value);
    }
    return out;
  }
  const content = entry.message?.content;
  if (Array.isArray(content) && content.some((one) => one?.type === "tool_result")) return [];
  const text = typeof content === "string" ? content : Array.isArray(content) ? content.filter((one) => one?.type === "text").map((one) => one.text).join("\n") : "";
  const own = String(text)
    .replace(/<(system-reminder|command-[a-z]+|local-command-[a-z]+|bash-[a-z]+|task-notification|cross-session-message|pasted_content)\b[^>]*>[\s\S]*?<\/\1\b[^>]*>/g, " ")
    .trim();
  return own && !/^\s*(?:Base directory for this skill:|\[Image|\[Request interrupted|Caveat: The messages below)/.test(own) ? [own] : [];
}

/** The texts read in this run, by the transcripts as they stood: the plan check asks twice. */
const readTexts = new Map();

/** Every text the person wrote in the project's newest transcripts. */
export function reviewerTexts(root) {
  const files = [];
  for (const folder of transcriptFolders(root)) {
    let entries = [];
    try {
      entries = readdirSync(folder, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const one of entries) {
      if (!one.isFile() || !one.name.endsWith(".jsonl")) continue;
      const file = path.join(folder, one.name);
      try {
        const stat = statSync(file);
        files.push({ file, at: stat.mtimeMs, size: stat.size });
      } catch {
        /* Gone while read. */
      }
    }
  }
  const newest = files.sort((a, b) => b.at - a.at).slice(0, TRANSCRIPTS);
  const key = newest.map((one) => `${one.file}:${one.at}:${one.size}`).join("\n");
  if (readTexts.has(key)) return readTexts.get(key);
  const texts = [];
  for (const one of newest) {
    let fd;
    try {
      fd = openSync(one.file, "r");
      const start = Math.max(0, one.size - TRANSCRIPT_TAIL);
      const buffer = Buffer.alloc(one.size - start);
      readSync(fd, buffer, 0, buffer.length, start);
      const lines = buffer.toString("utf8").split("\n");
      if (start > 0) lines.shift();
      for (const line of lines) if (line.includes('"user"')) texts.push(...ownTextsOfLine(line));
    } catch {
      /* An unreadable transcript names nothing. */
    } finally {
      if (fd !== undefined) closeSync(fd);
    }
  }
  readTexts.set(key, texts);
  return texts;
}

/** Whether the person typed a product's name in their own words. */
export const typedByReviewer = (name, texts) => {
  const plain = String(name ?? "").trim();
  if (plain.length < 2) return false;
  const pattern = new RegExp(`(?:^|[^\\p{L}\\p{N}])${plain.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}])`, "iu");
  return texts.some((text) => pattern.test(text));
};

/** The product a reference is of: the words of its "of" before the first comma. */
const productOf = (ref) => said(ref?.of).split(/[,:(]/)[0].trim();

/**
 * Every reason the directions' references are not of the page's content or name nothing they lend, with `counts(ref)` (the
 * reference counts toward its page's three screens), `secondary(ref)` and `notes` (one line per product the reviewer typed that
 * shows other content, kept as secondary). `texts` are the reviewer's own words (`reviewerTexts`), read only when needed.
 */
export function referenceKindProblems(map, directions, { canvasDir, slug, root = canvasDir ? path.dirname(canvasDir) : null, texts = null } = {}) {
  const problems = [];
  const notes = [];
  const questions = (Array.isArray(map?.questions) ? map.questions : []).filter((one) => one && typeof one.id === "string");
  const valid = (Array.isArray(directions) ? directions : []).filter((one) => one && typeof one === "object" && typeof one.id === "string" && one.pages && typeof one.pages === "object");
  const planned = questions.filter((question) => valid.some((one) => Object.hasOwn(one.pages, question.id)));
  const contentOf = new Map();
  for (const question of planned) {
    const content = said(question.content);
    if (wordList(content).length < CONTENT_WORDS || contentWords(content).length === 0)
      problems.push(
        `page ${question.id}: "content" says what the page shows and works on, in at least ${CONTENT_WORDS} words and by its own things ("the photos and videos of one product", "a month's spending by category"); ` +
          `"settings", "items" or "options" name no content: each reference for it is a screen of a product that shows that content`,
      );
    else contentOf.set(question.id, content);
  }
  let typed = texts;
  const reviewerTyped = (name) => typedByReviewer(name, (typed ??= root ? reviewerTexts(root) : []));
  const counted = new Set();
  const second = new Set();
  const noted = new Set();
  for (const one of valid) {
    const who = `direction ${one.id}`;
    const refs = (Array.isArray(one.references) ? one.references : []).filter((ref) => ref && typeof ref === "object" && refNameOf(ref));
    for (const ref of refs) {
      const name = refNameOf(ref);
      const pages = (refPages(ref).length ? refPages(ref) : Object.keys(one.pages)).filter((page) => Object.hasOwn(one.pages, page));
      /* What it lends: a part of the plan of a page it serves, and the control when it lends one. */
      const lends = ref.lends && typeof ref.lends === "object" && !Array.isArray(ref.lends) ? ref.lends : null;
      const parts = pages.flatMap((page) => (Array.isArray(one.pages[page]?.screen) ? one.pages[page].screen : []).map((part) => said(part?.part).toLowerCase()).filter(Boolean));
      if (!lends || !LEND_KINDS.includes(lends.what))
        problems.push(
          `${who}: reference "${name}" names nothing it lends: "lends": { "what": ${LEND_KINDS.map((kind) => `"${kind}"`).join(" | ")}, "part": "<the part of the page's screen it lands in>", ` +
            `"control": "<for a control: ${Object.keys(LEND_CONTROLS).join(", ")}>" }: a reference that leaves no visible trace on its option is not cited`,
        );
      else {
        if (!said(lends.part) || (parts.length && !parts.includes(said(lends.part).toLowerCase())))
          problems.push(`${who}: reference "${name}" lends to "${said(lends.part)}", which is no part of its page's "screen" (${parts.join(", ") || "none planned"}): name the part it lands in`);
        if (lends.what === "control" && !Object.hasOwn(LEND_CONTROLS, said(lends.control).toLowerCase()))
          problems.push(`${who}: reference "${name}" lends a control and names none of ${Object.keys(LEND_CONTROLS).join(", ")} in "control": the option check looks for that control in the option's file`);
      }
      const page = pages.find((one) => contentOf.has(one));
      if (!page) continue;
      if (ref.secondary === true) {
        second.add(ref);
        continue;
      }
      const content = said(ref.content);
      const pageContent = contentOf.get(page);
      if (!content) {
        problems.push(`${who}: reference "${name}" says no "content": what its product's screen shows and works on, in its own words`);
        continue;
      }
      if (!namesContent(content, pageContent)) {
        const product = productOf(ref) || said(one.app);
        if (product && reviewerTyped(product)) {
          second.add(ref);
          if (!noted.has(product.toLowerCase())) {
            noted.add(product.toLowerCase());
            notes.push(
              `${product}, which the reviewer named, shows ${content}, not ${pageContent}: its screens are kept as secondary references and never count toward a page's three, so the direction follows a product that shows ${pageContent} as its "app"; say so to the reviewer in one plain line`,
            );
          }
          continue;
        }
        const job = said(questions.find((question) => question.id === page)?.job);
        problems.push(
          `${who}: reference "${name}" shows ${content}, and ${page} shows ${pageContent}: a reference is a screen of a product that shows the same content, never one kept for a control's shape alone. ` +
            `Find screens of products that show it (a Mobbin search by the content and the job: "${pageContent}${job ? ` ${job}` : ""}"), or keep this one only beside them as "secondary": true`,
        );
        continue;
      }
      const note = noteLineOf(canvasDir, slug, name);
      if (canvasDir && slug && !note) {
        problems.push(`${who}: reference "${name}" has no line in its notes.md: say there what the screen shows, its content first, before it counts`);
        continue;
      }
      if (note && !namesContent(note, pageContent)) {
        problems.push(
          `${who}: reference "${name}" says it shows ${content}, and its line in notes.md names nothing of ${pageContent} ("${note.trim().slice(0, 120)}"): the notes say what the picture shows; keep a screen that shows that content`,
        );
        continue;
      }
      counted.add(ref);
    }
  }
  return { problems, notes, counts: (ref) => counted.has(ref), secondary: (ref) => second.has(ref) };
}

/** The lines an option's file fails for the controls its references lend: a lent control its file never draws. */
export function lentControlProblems({ direction, page, text, file = "" }) {
  const problems = [];
  for (const ref of Array.isArray(direction?.references) ? direction.references : []) {
    if (!ref || typeof ref !== "object" || ref.lends?.what !== "control") continue;
    const pages = refPages(ref);
    if (pages.length && !pages.includes(page)) continue;
    const control = said(ref.lends.control).toLowerCase();
    const test = LEND_CONTROLS[control];
    if (test && !test.test(String(text ?? "")))
      problems.push(
        `${file || `${page}/${direction.id}`}: reference "${refNameOf(ref)}" lends a ${control} to "${said(ref.lends.part)}", and the option draws no ${control}: draw it from the product's parts, or drop the reference from the plan`,
      );
  }
  return problems;
}

/**
 * Per option of the round, one seen.json line per reference it cites ("refs": { "<ref>": "<where it shows on this option's picture>" }),
 * each at least SEEN_REF_WORDS words. `lines` is seen.json as read, `state` the round's record.
 */
export function referenceSeenProblems({ canvasDir, slug, state, lines, directions = null }) {
  const problems = [];
  let list = directions;
  if (!list) {
    try {
      list = JSON.parse(readFileSync(path.join(canvasDir, "project", "explore", slug, "directions.json"), "utf8"))?.directions;
    } catch {
      list = null;
    }
  }
  if (!Array.isArray(list) || !lines || typeof lines !== "object") return problems;
  for (const one of state?.options ?? []) {
    const [page, id] = String(one.key).split("/");
    const direction = list.find((each) => each?.id === id);
    if (!direction) continue;
    const cited = (Array.isArray(direction.references) ? direction.references : []).filter((ref) => refNameOf(ref) && (refPages(ref).length === 0 || refPages(ref).includes(page)));
    const refs = lines[one.key]?.refs && typeof lines[one.key].refs === "object" ? lines[one.key].refs : {};
    for (const ref of cited) {
      const name = refNameOf(ref);
      const line = refs[name] ?? refs[path.basename(name)];
      if (wordList(line).length < SEEN_REF_WORDS)
        problems.push(
          `${one.screen} in option ${one.label}: "refs" says ${wordList(line).length} words for "${name}": say where on this option's picture what it lends shows (${said(ref.lends?.what) || "its lend"}, "${said(ref.lends?.part)}"), ` +
            `in at least ${SEEN_REF_WORDS} words; where nothing of it shows, drop it from the plan and the option, never keep it cited`,
        );
    }
  }
  return problems;
}

/** Whether the app runs on a phone (its canvas photographs a simulator or an emulator, never a web browser). */
const onPhone = (stack) => ["ios", "android", "react-native", "flutter"].includes(stack?.platform);

/** Whether a stack is the plain HTML one, where a look is switched on by `data-look` on the page's root element. */
const isPlain = (stack) => !stack || (stack.platform === "web" && stack.stack?.kind === "plain");

/** The selector a direction's styles are scoped by in this stack. */
export const lookSelector = (name, stack = null) => (isPlain(stack) ? `html[data-look="${name}"]` : `[data-look="${name}"]`);

/**
 * The brief's foundation section: the ready block of custom properties, and the rules for using it. Empty when the direction gives
 * no foundation, which is optional: the builder then takes its values from the reference pictures. `number` is the section's place.
 */
export function foundationSection({ direction, stack = null, number = 2 }) {
  const css = direction.foundation ? foundationCss({ id: direction.id, lookName: direction.lookName, foundation: direction.foundation }, { selector: lookSelector(direction.lookName, stack) }) : null;
  if (!css) return [];
  const lines = [`== ${number}. The foundation: use these values, invent none`];
  lines.push("Start your direction's stylesheet with exactly this block:", ...css.split("\n"));
  if (!isPlain(stack)) lines.push(`Put data-look="${direction.lookName}" on the outermost element your direction draws, so the block applies.`);
  lines.push(
    "- Every font size, every margin, padding and gap, every corner and every color in the stylesheet is one of these variables. A hairline, an icon's size and a chart's own colors are the only exceptions.",
    "- Every block of a screen starts and ends at var(--margin) from the screen's side edges; what sits inside a card starts at the card's own padding step.",
    "- The one big figure of a screen may be larger than --fs-display only where the plan says so.",
  );
  return lines;
}

const STATE_LABEL = (question, id) => (question.states ?? []).find((state) => state.id === id)?.label ?? id;

/**
 * The brief, as `{ text }`, or `{ problem }` in one plain line. `tool(name)` is how a line names one of the skill's tools;
 * `viewportOf(question)` the size a question's frames are taken at; `optionIds(question)` its option files' names in number order.
 */
export function briefText({ root, canvasDir, slug, id, map, directions = null, stack = null, tool = (name) => `node ${name}`, viewportOf = (question) => question.viewport ?? null, optionIds = () => [], home = homedir() }) {
  const direction = directionOf({ id, directions, map, optionIds });
  if (!direction) {
    const known = [...new Set((map.questions ?? []).flatMap((question) => (Array.isArray(question.plan) ? question.plan.map((one) => one?.option).filter(Boolean) : [])))];
    return { problem: `no direction "${id}" in the ${slug} map: name one by its option file's name (${known.join(", ") || "write the plans first"})` };
  }
  const rel = (file) => path.relative(root, file);
  const base = quoted(baseFile(canvasDir, slug), rel(baseFile(canvasDir, slug)));
  if (!base)
    return {
      problem: `there are no groundwork notes yet (${rel(baseFile(canvasDir, slug))}): after the groundwork, write there how a direction plugs in (the files each direction owns, how it is switched on, how its screens are photographed), then ask for the brief again`,
    };
  const impeccable = impeccableFolder(root, home);
  const pictures = rel(builtFolder(canvasDir, slug, id));
  const lines = [];
  /* Sections are numbered as they are written: the foundation section is there only when the direction gives one. */
  let section = 0;
  const head = (title) => `== ${++section}. ${title}`;
  const fallback = impeccable ? null : installedSkill("frontend-design", root, home);
  if (!impeccable && !fallback) lines.push("Impeccable is not installed on this machine: there is no design skill to load, so this brief and the plan below are your whole guide.", "");
  lines.push(
    `You build one direction of a design exploration of ${map.title ?? "this product"}, in the product's real code: ${direction.label} (${id}). Work in ${root}.`,
    `${direction.note}`,
    "Other helpers build the other directions at the same time, each in files of its own. Do not ask the person anything: the plan below is settled.",
    "If you are a fork of the session that planned this, you already know the product, the references and the plan: skim what you know and go by the limits and the loop. The brief is complete for a helper that knows none of it.",
    "",
  );
  /* A big exploration is built in rounds of pages: the builder builds only the pages this round added. */
  {
    const later = (Array.isArray(map.later) ? map.later : []).map((one) => one?.id).filter(Boolean);
    const drawn = (map.questions ?? []).map((one) => one?.id).filter(Boolean);
    const fresh = (Array.isArray(map.newPages) ? map.newPages : []).filter((page) => drawn.includes(page));
    const earlier = fresh.length ? drawn.filter((page) => !fresh.includes(page)) : [];
    if (later.length || earlier.length) {
      lines.push(`This round builds ${(fresh.length ? fresh : drawn).join(", ")} in your direction, and only those.`);
      if (earlier.length) lines.push(`${earlier.join(", ")} ${earlier.length === 1 ? "was" : "were"} built in an earlier round: leave ${earlier.length === 1 ? "it" : "them"} as ${earlier.length === 1 ? "it is" : "they are"}.`);
      if (later.length) lines.push(`${later.join(", ")} come in later rounds: do not build them now.`);
      lines.push("");
    }
  }
  lines.push(head("The design skill Impeccable, before you write anything"));
  if (impeccable)
    lines.push(
      `It is installed at ${impeccable}. Load it with the Skill tool (impeccable). Without that tool, read ${path.join(impeccable, "SKILL.md")} and then ${path.join(impeccable, "reference", "craft-floor.md")} before you write anything.`,
      "Its craft floor is what finished means. Do not run its setup or context steps: the product brief is below.",
      "Call it yourself, even when the session you were forked from already did: the canvas's hook refuses your first file until you have.",
    );
  else if (fallback)
    lines.push(
      "Impeccable is not installed. Call the frontend-design skill with the Skill tool (frontend-design) and follow it before you write anything.",
      "Call it yourself, even when the session you were forked from already did: the canvas's hook refuses your first file until you have.",
    );
  else lines.push("Not installed: hold the work to the limits and the loop below.");
  lines.push("");
  const foundation = foundationSection({ direction, stack, number: section + 1 });
  if (foundation.length) {
    section += 1;
    lines.push(...foundation, "");
  }
  /* The reference pictures come before the plan: the direction is built after them, and the plan's words only name the parts. A
     direction that names no reference picture is not built. */
  const picturesOf = ({ question, plan }) => [
    ...(Array.isArray(plan.references) ? plan.references : []).map((ref) => picturePath({ root, canvasDir, slug, question, ref: ref?.ref })),
    ...notesOf({ root, canvasDir, slug, question }),
  ];
  if (direction.pages.some(({ plan }) => !Array.isArray(plan.references) || plan.references.length === 0)) return { problem: noneRefusal(tool("explore-map.mjs"), slug) };
  {
    lines.push(head("The reference pictures are what you build from"));
    lines.push(
      "Before you write a page, open every reference picture of that page with the Read tool. Build the page the way that reference product would show this product's data: its structure, proportions, density, type feel and color world, adapted, never its brand name, logo or texts.",
      "The plan below says what each part becomes. When the plan and the picture disagree on how something looks, the picture wins.",
    );
    for (const one of direction.pages) {
      const shown = [...new Set(picturesOf(one))];
      lines.push(`${one.question.surface ?? one.question.id} (${one.question.id}): ${shown.length ? shown.join(", ") : "no reference picture is kept for this page"}`);
    }
  }
  lines.push("");
  lines.push(head("The product"));
  const product = quoted(path.join(root, "PRODUCT.md"), "PRODUCT.md");
  lines.push(...(product ?? ["There is no PRODUCT.md: what the product is for comes from the inventory and the plan below."]), "");
  lines.push(head(`Today's screens, item by item (${rel(path.join(canvasDir, "evidence", slug, "inventory.md"))})`));
  lines.push("Every number, label, state and action listed here is in your direction too, and works.");
  lines.push(...(quoted(inventoryFile(canvasDir, slug), rel(inventoryFile(canvasDir, slug))) ?? ["There is no inventory yet: read the code that draws each screen and keep every number, label and action it shows."]), "");
  lines.push(head(`How a direction plugs in (${rel(baseFile(canvasDir, slug))}, the groundwork)`));
  lines.push(...base, "");
  lines.push(head(`Your direction: ${direction.label} (${id})`));
  lines.push(`How it differs from the other directions: ${direction.differs}`);
  lines.push(
    `Its name on the canvas is "${direction.label}"${componentStack(stack) ? ": write it as the option's label word for word" : ""}. A label says in plain words what the direction does, two to six words from its plan ("Map first", "Activity as a table"); a coined name tells the reviewer nothing, and the checks refuse it.`,
  );
  const look = direction.look ?? {};
  lines.push(
    `Its look (${look.case === "new look" ? "a new look of its own, after its references" : "inside the product's own look and colors"}): font ${look.font ?? "?"}; icons ${look.icons ?? "?"}; illustrations ${look.illustrations ?? "?"}${look.color ? `; color ${look.color}` : ""}.`,
  );
  /* A new look is the asked work itself: the builder writes it with the structure, never hands it back as a question. */
  if (look.case === "new look")
    lines.push(
      componentStack(stack)
        ? `${NEW_LOOK_OPTION.replace("<name>", direction.lookName)}${foundation.length ? " The foundation block's values are set there too." : ""} A page that still draws today's typeface, colors or icons is a line to fix in your look check.`
        : `Its new look is part of it, written now and never left for a later round: your stylesheet loads the direction's font from its copy saved in the project (@import url("${FONT_SHEET}") first, the address assets-check printed), never from another host, and sets its colors and containers under ${lookSelector(direction.lookName, stack)}, and every icon comes from its named pack. A page that still draws today's typeface, colors or icons is refused by the checks.`,
    );
  /* References carried by pictures are built with pictures: the plan's named source, never plain cards in their place. */
  const carried = pictureUse({ canvasDir, slug, references: direction.pages.flatMap(({ plan }) => (Array.isArray(plan.references) ? plan.references : [])) });
  if (carried.length)
    lines.push(
      `Its references are carried by pictures (${carried.map((one) => `${path.basename(one.ref)}: ${one.words.join(", ")}`).join("; ")}). Draw those pictures with ${look.illustrations ?? "the plan's named picture source"}, wherever a reference shows them (a card, a tile, a header, an empty state), from that source only. A screen with plain cards where its reference has pictures has drifted from it, however close its layout is.`,
    );
  if (Array.isArray(direction.reuse) && direction.reuse.length) lines.push(`Reuses from the product: ${direction.reuse.map((one) => `${one?.what} (${one?.file})`).join("; ")}.`);
  const sharedEdges = direction.edges ?? [];
  if (sharedEdges.length) lines.push("Edge cases on every page:", ...sharedEdges.map((one) => `- ${one}`));
  for (const { question, plan } of direction.pages) {
    const size = viewportOf(question);
    lines.push("", `-- ${question.surface ?? question.id} (${question.id})${size ? `, at ${size.w} by ${size.h}` : ""}`);
    lines.push(`What it answers: ${plan.answers ?? ""}`);
    lines.push("The screen, top to bottom:");
    for (const part of Array.isArray(plan.screen) ? plan.screen : []) lines.push(`- ${part?.part}: ${part?.does}`);
    const states = plan.states && typeof plan.states === "object" ? Object.entries(plan.states) : [];
    if (states.length) lines.push("States:", ...states.map(([state, text]) => `- ${STATE_LABEL(question, state)}: ${text}`));
    const ownEdges = (Array.isArray(plan.edges) ? plan.edges : []).filter((one) => !sharedEdges.includes(one));
    if (ownEdges.length) lines.push("Edge cases on this page:", ...ownEdges.map((one) => `- ${one}`));
    const refs = Array.isArray(plan.references) ? plan.references : [];
    if (refs.length) {
      lines.push("Taken from its references here:");
      for (const ref of refs) lines.push(`- ${ref?.of} (${picturePath({ root, canvasDir, slug, question, ref: ref?.ref })}): ${ref?.takes}`);
    }
  }
  const sizes = [...new Set(direction.pages.map(({ question }) => viewportOf(question)).filter(Boolean).map((size) => `${size.w} by ${size.h}`))];
  const loop = `${tool("explore-look.mjs")} --canvas ${slug} --direction ${id} --project ${root}`;
  /* On a React stack the go wrote this direction's option files as starters: the builder designs inside them. */
  const starts = startsOptions(stack);
  lines.push("", head("Your limits"));
  lines.push(
    componentStack(stack)
      ? `- Write only your direction's option files, one per page above: ${rel(path.join(canvasDir, "project", "explore", slug))}/<page>/${id}${stack?.stack?.optionExt ?? ".tsx"}, ${starts ? "the starters --go wrote" : "in the shape the groundwork notes show"}. Never another direction's files, never the app's own files or the slot lines.`
      : "- Write only your direction's own two files, the ones the groundwork notes name for it (what it draws, and its styles). Never another direction's files, never the product's shared files, never the option files (they are written already).",
    `- Only the pages above, in the one state today's pictures show, at ${sizes.length ? sizes.join(" and ") : "the map's device size"}. No other data, state, size, dark mode or animation beyond a press state.`,
    "- Draw your own markup for every page, from the same data and handlers. Never CSS laid over today's markup, never today's content moved into a wrapper, never a picture over the screen.",
    "- Never emoji, never a Unicode glyph standing in for an icon, never a picture or icon drawn in code: pictures and icons come only from the direction's named packs (the look above). Shapes computed from data (a chart, a ring, a bar) are fine.",
    "- Never write a photograph script, and never start a browser or a server of your own: the one command below measures, photographs and checks your direction.",
    "- The canvas's own tools and its in-page runtime are never yours to edit, rebuild, copy or reproduce. When a check or the photographing refuses a page and one fix in your own files does not clear it, stop there and send back that refusal in one plain sentence: the round goes on without that page.",
  );
  lines.push("", head(starts ? "Your loop: design inside the starter, look once, fix, look again" : "Your loop: build, look, fix, look again"));
  if (starts)
    lines.push(
      `1. Open the full-size reference pictures of each page first (listed above). Your option files are written already, one per page: starters from --go that pass the checks of a save as they are; Read each one before your first Write or Edit of it. Design each page inside its starter from the pictures; the plan names the parts. Keep its data-look element, its font links, its font stack (the fallbacks after the plan's font draw the characters it has not) and its fontFamily line, which makes the font draw however the product sets its own; set each theme variable it lists to your look's value; draw the page from the product's parts and the slot's props, every icon with ${PACK_ICON}.`,
      "2. Every save of an option file is checked at once, in about a second: the option check and the font lines the look check raises. A refused save names its line: fix it and save again, then go on. Run the look only when every page above is designed: it refuses a page still holding its starter.",
      `3. Run ${loop}`,
      "   The first run may wait a few minutes when the shared base is still being finished; the command waits for it on its own.",
      `   It opens each page on the running dev server with your option in its slot (no build), photographs every screen into ${pictures}/ (<page>.png the first screenful, <page>-full.png the whole page) and puts each beside its reference.`,
      "4. Open EVERY picture it names with the Read tool and fix what you see, in one pass: drift from the reference in structure, proportions, density, feel and picture use (illustrations, 3D objects or textures where the reference has them); anything misaligned or hard to read; nothing of the old look left; every amount and action of today's screen there. Fix its numbered lines to fix in the same pass.",
      "5. Run it again. It says LOOK AGAIN until a second look has changed the screens; then it also runs the option check and the full craft check and says LOOK PASS, or LOOK FAIL with numbered lines: fix those and run it once more.",
      `6. The lines to fix are broken things only: cut text, a missing amount or action, an emoji, an empty picture, a picture or icon drawn in code${look.case === "new look" ? ", a page that keeps today's visual world" : ""}. Its list "to judge by eye" refuses nothing: judge each item on the picture.`,
      `7. Last, always, after your last look run and before you send anything back: ${tool("explore-map.mjs")} --canvas ${slug} --builder-done ${id} --verdict pass --project ${root} when that run said LOOK PASS, else ${tool("explore-map.mjs")} --canvas ${slug} --builder-done ${id} --verdict fail --why "<what is left, in one sentence>" --project ${root}. The designer's wait ends only on it, and it refuses a pass your last look did not give.`,
    );
  else lines.push(
    `1. Open the full-size reference pictures of each page first (listed above), then write your direction's ${componentStack(stack) ? "option files" : "two files"} from them; the plan names the parts.`,
    `2. Run ${loop}`,
    "   The first run may wait a few minutes when the shared base is still being finished; the command waits for it on its own.",
    onPhone(stack)
      ? `   It builds the app only when its build is stale, opens each page on the canvas's phone with your option drawn, photographs it into ${pictures}/<page>.png and puts each beside its reference. Never write a script of your own to build, open or photograph the app.`
      : `   It ${componentStack(stack) ? "opens each page on the running dev server with your option in its slot (no build)" : "builds the app"} and photographs every screen into ${pictures}/ (<page>.png the first screenful, <page>-full.png the whole page) and puts each beside its reference, in seconds.`,
    "3. Open EVERY picture it names with the Read tool and fix what you see: drift from the reference in structure, proportions, density, feel and picture use (illustrations, 3D objects or textures where the reference has them); anything misaligned or hard to read; nothing of the old look left; every amount and action of today's screen there.",
    "4. Run it again and look again. It says LOOK AGAIN until a second look has changed the screens; then it also checks the option files and says LOOK PASS, or LOOK FAIL with numbered lines to fix.",
    `5. The lines to fix are broken things only: cut text, a missing amount or action, an emoji, an empty picture, a picture or icon drawn in code${look.case === "new look" ? ", a page that keeps today's visual world" : ""}. Its list "to judge by eye" refuses nothing: judge each item on the picture.`,
    `6. Last, always, after your last look run and before you send anything back: ${tool("explore-map.mjs")} --canvas ${slug} --builder-done ${id} --verdict pass --project ${root} when that run said LOOK PASS, else ${tool("explore-map.mjs")} --canvas ${slug} --builder-done ${id} --verdict fail --why "<what is left, in one sentence>" --project ${root}. The designer's wait ends only on it, and it refuses a pass your last look did not give.`,
  );
  lines.push(
    "Never hand the direction back while a line to fix is left, or before LOOK PASS, except a page a tool fault holds (Your limits).",
    "A control the map's today.steps press keeps its words or test id in your direction, wherever you move it: every frame of every direction presses it by name.",
    "Edit your files only with the Edit and Write tools, never with a script that rewrites a file (python, sed, node -e), and keep to every rule of the project's own instructions (its CLAUDE.md).",
    "An action today's screen offers and your page no longer shows (a line \"today's screen offers ... and this page no longer does\") is yours to bring back in your two files, in your direction's own way, where a person finds it: your files may draw it, restyle it or move it, never drop it. Only when the plan itself drops it on purpose does the designer write that into the plan; then say so in your report.",
  );
  lines.push("", head("What you send back"));
  lines.push(
    "- The last line explore-look printed, and the picture paths it listed.",
    "- The line --builder-done printed.",
    `- Anything you could not build as planned, with the reason, and the ${componentStack(stack) ? "option files" : "two files"} you wrote. Nothing else changed.`,
  );
  return { text: lines.join("\n") };
}

/**
 * The address a new look's option links a font at: the copy assets-check.mjs saved into the folder the app serves
 * (explore-assets.mjs `saveLocalFont`), the one form option-lint.mjs `planFontSheet` lets through.
 */
export const FONT_SHEET = "/design-canvas-fonts/<family>/font.css";

/** How an option draws one icon of its pack: the form option-lint.mjs lets through and the look run saves (`savePackIcons`). */
export const PACK_ICON = `<PackIcon src="<the icon file's address>" />`;

/** Where a component option's icons come from, as the brief and the look run's fixes say it. */
export const ICONS_OPTION =
  `every icon from the direction's named pack, never an <svg> drawn in the option, an <img> of an icon or a CSS mask: the pack's own React package when the project has it installed (lucide-react, @phosphor-icons/react, ...), else ${PACK_ICON} imported from design-canvas/project/explore/pack-icons ("../../pack-icons" from the option file), each address written out in full as assets-check printed it (an Iconify or jsDelivr .svg file); the look run saves every address it finds in the option before the pages are photographed, and the icon takes the color of the words around it, so its color comes from the text colors the look sets`;

/**
 * How a component option carries a new look: on its outermost element, through the theme variables the product's parts already
 * read, so the look applies without a stylesheet of the option's own beyond its font.
 */
export const NEW_LOOK_OPTION =
  `Its new look is part of it, written in the option file now and never left for a later round: data-look="<name>" on the outermost element it draws, with the direction's font, colors and containers set there as the CSS variables the product's component library and stylesheets read (font, page and container colors, text, accent, borders, corners), so the library's own theme is overridden under [data-look] and never edited; the font loaded in the option file from its copy saved in the project, never from another host (an app's content policy may block it): one <link rel="stylesheet" href="${FONT_SHEET}"> per family the plan's font names, the address assets-check printed on its FONT SAVED line, the only stylesheet an option loads, with those families set in the product's font variable in the plan's order and read on that same element (fontFamily: "var(<that variable>)", the one painting style an option may set, so the font draws even where the product sets its own once on html or body); ${ICONS_OPTION}.`;

/**
 * How a direction is drawn in this stack, as the card and base.md say it. `newLook`: true when the exploration's directions take
 * new looks, false when they keep the product's look, left out (the card, before the plan) to say both.
 */
export function stackLines({ slug, stack, optionText = null, newLook = null }) {
  const ex = `design-canvas/project/explore/${slug}`;
  const lines = [];
  if (stack?.platform === "web" && stack?.stack?.kind === "plain") {
    lines.push(
      `- Each direction owns two files beside the app's source, what it draws and its styles (src/looks/<name>.js, src/looks/<name>.css), added to the page by the app's own build ("build" above). Directions never touch the same file or the shared base.`,
      `- The switch is one line in the app: window.__canvasApp = { look: function (n) { lookName = n; document.documentElement.dataset.look = n; render(); } }; // design-canvas:local. The app's render asks the chosen look to draw each screen, and draws today's screen when none is chosen. Every rule of a look's stylesheet starts with html[data-look="<name>"].`,
      `- A look draws its own markup for the whole screen from the same data and handlers; never CSS over today's markup, never today's content moved into a wrapper.`,
      `- Look code and CSS added to the app's own file sit between design-canvas:local begin and end lines; a product line a look replaces stays, with the look's line before it ending else // design-canvas:local.`,
      `- The map: "at" names the tab's content by what only that tab has (css=#main.budget), "today" its route, "slot" that element in the app's source by text only its line holds ("<file>@<text>"), never by a line number, so edits never move it. An exploration of pages the first canvas holds takes that canvas's slug (the installer's is main).`,
      `- Everything a look loads (fonts, icon packs, a chart library) is in the page from the start, never fetched when the look switches on.`,
      `- The switch also redraws what is open when it runs: a sheet, a dialog or a menu opened by the frame's steps before the look is switched on is drawn again in that look (the groundwork does this once, in the shared base, for every direction).`,
      `- The option file, written by --go for every direction and page (one per state the page lists):`,
      ...(optionText ?? "").trimEnd().split("\n").map((one) => `    ${one}`),
    );
  } else {
    const ext = stack?.stack?.optionExt ?? ".tsx";
    lines.push(
      startsOptions(stack)
        ? `- A direction is its option file, one per page: ${ex}/<page>/<n>-<name>${ext} (the direction's id as its name). --go writes each one as a starter that passes the save check (in a new look: its font links and font stack, the theme variables the product reads under data-look, the slot's props), and its builder designs the page inside it. Directions never touch the same file, and none edits the app's files.`
        : `- A direction is its option file, one per page: ${ex}/<page>/<n>-<name>${ext} (the direction's id as its name). Each builder writes its own option files; --go writes none on this stack. Directions never touch the same file, and none edits the app's files.`,
      `- The option is drawn inside the real screen at the page's slot. The designer wraps the slotted element once, before the plan is shown, with two local lines in the app's file, the element itself untouched between them:`,
      `    <CanvasSlot name="${slug}/<page>" props={{ <the values the element is drawn from> }}>{/* design-canvas:local */}`,
      `    </CanvasSlot>{/* design-canvas:local */}   (or </CanvasSlot> // design-canvas:local when the element is the outermost of its expression)`,
      `  and imports it on a line of its own: import { CanvasSlot } from "<relative path to>/design-canvas/project/canvas-slot"; // design-canvas:local. The map's "slot" names the element's line after these lines go in by text only it holds ("<file>@<Element"), and each state's "source" its function ("<file>#<name>"): both survive edits.`,
      `- After map.json is written, run install-canvas.mjs --target . again: it adds design-canvas/project/canvas-slot.tsx, the option page and the option registry the app compiles; until then the slot's import does not resolve.`,
      `- The option file exports option { label, note } and states, one render per state the page lists; each state takes the props the slot passes and draws the redesigned element from the product's own parts, never the rest of the screen:`,
      ...[
        `import { PageHeader } from "@/components/common/PageHeader";`,
        ``,
        `export const option = { label: "Items as a dense table", note: "Every item as one line of a dense table" };`,
        ``,
        `type Props = { title?: string };`,
        ``,
        `export const states = {`,
        `  default: ({ title }: Props) => <PageHeader title={title ?? ""} description="What the list holds" />,`,
        `};`,
      ].map((one) => `    ${one}`),
      newLook === true
        ? `- The option builds from the product's parts and adds no stylesheet or classes of its own. ${NEW_LOOK_OPTION} It never draws an icon or emoji itself.`
        : `- The option builds from the product's parts, adds no stylesheet, classes or painting styles of its own, and never draws an icon or emoji itself.${newLook === false ? "" : ` In a new look (a map of "kind" "new design"): ${NEW_LOOK_OPTION}`}`,
      `- A dev server at the settings' appUrl reloads an option file on save: no build runs between looks.`,
    );
  }
  return lines;
}

/** Whether a stack draws its options as component files (React and the other framework stacks), not as looks of a plain app. */
export const componentStack = (stack) => Boolean(stack) && !isPlain(stack);

/** The line base.md holds until the session has written the section it marks; --print refuses while one is left. */
export const FILL_LINE = "FILL: the data and handlers a direction may call, each with what it returns or does (from inventory.md)";
/** A base.md that still holds a section to fill. */
export const holdsFill = (text) => /^FILL:/m.test(String(text ?? ""));

/**
 * base.md as `--base` writes it, from the card's own text: the files each direction owns, how a direction is switched on, the
 * skeleton of a look file, the build command and each direction's look, with the one section the session fills marked by FILL_LINE.
 * `pages` are the map's page ids; `build` is the settings' `prepare` or the directions' `build`.
 */
export function baseText({ slug, stack, pages = [], directions = [], build = null, optionText = null }) {
  const plain = stack?.platform === "web" && stack?.stack?.kind === "plain";
  const names = pages.length ? pages : ["<page>"];
  const lines = [
    `# The shared base of the ${slug} exploration`,
    "",
    "Written by explore-map.mjs --base from the card. Builders start from this file: fill the FILL section, then run --print.",
    "",
    "## How a direction is drawn and switched on",
    ...stackLines({ slug, stack, optionText, newLook: directions.length ? directions.some((one) => one?.look?.case === "new look") : null }),
    "",
    plain ? "## A look file" : "## The option file",
  ];
  if (plain)
    lines.push(
      "`src/looks/<name>.js` draws every page of the direction; the app's render calls the function of the page it shows with the element to draw into and the api below:",
      "```js",
      "(window.Looks = window.Looks || {})[\"<name>\"] = {",
      ...names.map((page) => `  ${/^[A-Za-z_$][\w$]*$/.test(page) ? page : JSON.stringify(page)}: function (main, api) { /* the whole screen, drawn into main from the data and handlers below */ },`),
      "};",
      "```",
      "`src/looks/<name>.css` starts with the foundation block of the direction's brief when the direction has one, and every rule after it starts with `html[data-look=\"<name>\"]`.",
    );
  else
    lines.push(
      "The option file above is the whole direction: each builder writes its own, one per page, from the product's parts and the props the slot passes. A foundation block, when the direction has one, applies under `[data-look=\"<name>\"]` on the outermost element it draws.",
      "When the slot's props already carry everything a direction draws, no shared base code is written: the section below names those props and the product's parts, and --base-ready only tells the builders' runs to go on.",
    );
  lines.push(
    "",
    "## Build",
    build ? `\`${build}\`, run in the project root after a direction's files change.` : plain ? "No build command is set: the app serves its source as it is." : "No build: the dev server at the settings' appUrl reloads an option file on save.",
    "",
  );
  if (directions.length) {
    lines.push("## Per direction", "| Direction | Look name | Font | Icons | Illustrations |", "| --- | --- | --- | --- | --- |");
    for (const one of directions) {
      const look = one?.look ?? {};
      const cell = (text) => String(text ?? "").replace(/\|/g, "/").replace(/\s+/g, " ").trim();
      lines.push(`| ${cell(one?.id)} ${cell(one?.label)} | \`${lookNameOf(one)}\` | ${cell(look.font)} | ${cell(look.icons)} | ${cell(look.illustrations)} |`);
    }
    lines.push("");
  }
  lines.push("## The data and handlers a direction may call", FILL_LINE, "");
  return lines.join("\n");
}

/* ------------------------------------------------------------------ the research brief for fonts, icons and pictures */


/** The reference products of an exploration, by name: the sheets --start made (`ref-<name>.jpg`), else the pictures grouped as it groups them. */
export function referenceProducts(referencesDir, sheetsDir) {
  let sheets = [];
  try {
    sheets = readdirSync(sheetsDir).filter((name) => /^ref-.+\.jpg$/.test(name)).map((name) => name.slice(4, -4)).sort();
  } catch {
    /* No sheets yet. */
  }
  if (sheets.length) return sheets;
  return sheetGroups(referencePictures(referencesDir)).map((one) => one.name);
}

/** The device an exploration is drawn for, in a few words, from the map's pages and the settings' devices. */
export function deviceLine(map, settings = null) {
  const questions = Array.isArray(map?.questions) ? map.questions : [];
  const devices = new Set(questions.map((one) => one?.device).filter((one) => typeof one === "string"));
  for (const name of Object.keys(settings?.devices ?? {})) devices.add(name);
  const size = questions.map((one) => one?.viewport).find((one) => Number.isFinite(one?.w)) ?? map?.viewport;
  if (devices.has("phone")) return `a phone${size ? `, ${size.w} by ${size.h}` : ""}`;
  if (devices.has("tablet")) return `a tablet${size ? `, ${size.w} by ${size.h}` : ""}`;
  return size ? `a screen ${size.w} by ${size.h}` : "a desktop browser";
}

/**
 * The whole prompt for the one research subagent the designer starts in its first minute: a few minutes of web research that
 * returns, per reference product, the one typeface, icon set and picture set closest to what that product itself uses.
 */
export function assetsBriefText({ product, products = [], device = "a desktop browser", tool = (name) => `node ${name}`, project = null }) {
  const check = `${tool("assets-check.mjs")}${project ? ` --project ${project}` : ""} --font "<Google Fonts family>:<weights, e.g. 400;600>" --icons <package>@<exact version>:<icon>,<icon> [--pictures <package>@<exact version>:<name>,<name>]`;
  return [
    "You research the type, icons and pictures for a design exploration. Work fast: about three minutes, then answer with what you have.",
    "",
    `The product: ${product}`,
    `The device: ${device}`,
    products.length
      ? `The reference products the directions follow: ${products.join(", ")}`
      : "No reference products are kept yet: the directions wait for the reviewer's reference pictures. Research for the product's own domain and the platform it runs on meanwhile.",
    "",
    products.length ? "Your task, for EACH reference product:" : "Your task, for EACH of three leading products of this domain:",
    "- ONE typeface, ONE icon set, and ONE picture or illustration set only where that product's own screens use pictures. Nothing more per product.",
    "- Each one chosen because it is the closest in feel to what that reference product itself uses: its typeface's proportions and weight, its icon style (line or fill, stroke, corners), its picture style.",
    "- Each one professional in quality and not a default every generated app uses. No set that looks home-made or unfinished, " +
      `no typeface from the overused list (${OVERUSED_FONTS.join(", ")}), no set of the "with icons" family (any withicons-* prefix or package).`,
    "- Never emoji characters, Unicode glyphs or symbols standing in for icons or pictures. Real illustration and 3D packs are welcome, emoji-like ones included.",
    `- Where a reference product's screens use pictures or 3D objects, look at Thiings (https://www.thiings.co, 3D objects): each picture is a free download, and commercial use of the collection needs their license, so say so. Check the pictures you pick with ${tool("assets-check.mjs")} --thiings <slug>,<slug>.`,
    `- A set from Iconify's catalog is checked with ${tool("assets-check.mjs")} --iconify <prefix>:<name>,<name> and loads as https://api.iconify.design/<prefix>/<name>.svg, saved into the project once, never requested per icon on every page load (that service limits requests).`,
    "- A picture pack with fewer pictures than the product needs (one per category, item or empty state it shows) is said so, with how many it has.",
    "- Licenses: free for commercial use or open source only.",
    "",
    "Sources worth opening. Icons: Iconify's open search (icon-sets.iconify.design, or api.iconify.design/search?query=<word>, no key) shows which sets hold an icon for every word the product needs. Typefaces: Google Fonts, Fontshare, foundries' free families. Pictures and illustrations: the makers' own pages and catalogs of free sets.",
    "",
    "For each pick give:",
    "- its name, and one line on what in the reference product it is closest to",
    "- found: the page where you found it, a real URL you opened",
    "- its license, in a few words",
    `- how it loads: a Google Fonts or Fontshare address, or an npm package at a pinned version checked with this command (it asks Google Fonts and the npm registry; run it once with everything you propose; a Fontshare typeface is given by its Fontshare address instead): ${check}`,
    "",
    "Answer with one compact table: reference product, kind, name, closest to, found, license, loads as. Write nothing into the project: no files, no notes.",
  ].join("\n");
}

/* ------------------------------------------------------------------ the session's card, printed by --start */

/** A directions file as JSON laid out to be read: a direction's short fields on one line, each reference and page part on its own. */
export function directionsJson(file) {
  const j = (value) => JSON.stringify(value);
  const field = (key, value) => `${j(key)}: ${j(value)}`;
  const out = ["{"];
  if (file.build !== undefined) out.push(`  ${field("build", file.build)},`);
  out.push(`  "directions": [`);
  file.directions.forEach((one, n) => {
    const { id, label, note, lookName, differs, references, look, reuse, edges, foundation, pages, ...rest } = one;
    const head = [["id", id], ["label", label], ["note", note], ...(lookName !== undefined ? [["lookName", lookName]] : [])].map(([key, value]) => field(key, value)).join(", ");
    out.push(`    { ${head},`, `      ${field("differs", differs)},`);
    if (Array.isArray(references ?? [])) {
      out.push(`      "references": [`);
      (references ?? []).forEach((ref, at) => out.push(`        ${j(ref)}${at < references.length - 1 ? "," : ""}`));
      out.push(`      ],`);
    } else out.push(`      ${field("references", references)},`);
    out.push(`      ${field("look", look)},`, `      ${field("reuse", reuse)},`);
    if (edges !== undefined) out.push(`      ${field("edges", edges)},`);
    if (foundation !== undefined) {
      const { type, weights, margin, spacing, radius, colors } = foundation;
      out.push(`      "foundation": { ${[["type", type], ...(weights !== undefined ? [["weights", weights]] : []), ["margin", margin], ["spacing", spacing], ["radius", radius]].map(([key, value]) => field(key, value)).join(", ")},`);
      out.push(`        ${field("colors", colors)} },`);
    }
    for (const [key, value] of Object.entries(rest)) out.push(`      ${field(key, value)},`);
    out.push(`      "pages": {`);
    const entries = Object.entries(pages ?? {});
    entries.forEach(([page, own], at) => {
      const parts = Object.entries(own).map(([key, value]) => `          ${field(key, value)}`);
      out.push(`        ${j(page)}: {`, parts.join(",\n"), `        }${at < entries.length - 1 ? "," : ""}`);
    });
    out.push(`      }`, `    }${n < file.directions.length - 1 ? "," : ""}`);
  });
  out.push("  ]", "}");
  return out.join("\n");
}

/** The question map's page ids the card's example plans (its first two), and each page's first state id. */
function examplePages(map) {
  const questions = (Array.isArray(map?.questions) ? map.questions : []).filter((one) => one && typeof one.id === "string").slice(0, 2);
  if (questions.length === 0) return [{ id: "home", state: "default" }, { id: "list", state: "default" }];
  return questions.map((one) => ({ id: one.id, state: (one.states ?? []).find((state) => typeof state?.id === "string")?.id ?? "default" }));
}

/**
 * A directions file of two directions over the map's first two pages (or two sample pages), each plan long enough to pass the
 * checks `--from-directions` runs. `reuseFile` is a file of the project a direction builds from.
 */
export function cardExample({ map = null, reuseFile = "src/app.js", build = undefined } = {}) {
  const pages = examplePages(map);
  const [one, two] = pages;
  const ref = (product, page) => `references/${page}/${product}-${page}.jpg`;
  const reuse = [{ what: "The app's own data and handlers, drawn by the look", file: reuseFile }];
  const ledgerPages = {
    [one.id]: {
      answers: "The screen becomes a colored header with tabs, a summary card, and one table of aligned columns",
      screen: [
        { part: "Header", does: "the title centered, the settings icon on the left, and the pill tabs across it" },
        { part: "Summary card", does: "overlaps the header with what was spent, a thin ring, and what is left of the budget" },
        { part: "Table", does: "one line per item with a colored dot, its icon, its name, the amount left and a thin bar" },
      ],
      states: { [one.state]: "the running month with every item listed and one item over its plan in red" },
    },
  };
  const cardsPages = {
    [one.id]: {
      answers: "Every item becomes a large tile in a two column grid under one big amount",
      screen: [
        { part: "Big amount", does: "what is left this month in very large type with the month's name above it" },
        { part: "Tile grid", does: "two tiles across, each with its picture, its name and the amount under it" },
        { part: "Bottom bar", does: "the three tabs and a raised add button fixed to the bottom of the screen" },
      ],
      states: { [one.state]: "the running month with every tile filled and an over tile tinted red" },
    },
  };
  const ledgerRefs = [
    { ref: ref("product-a", one.id), of: "Product A, its home", takes: "the colored header with pill tabs, a white summary card overlapping it, and one dense line per item with aligned amounts", job: "the home: what is left and every item as a line", content: "a month's spending by category", lends: { what: "layout", part: "Summary card" }, page: one.id },
  ];
  const cardsRefs = [
    { ref: ref("product-b", one.id), of: "Product B, its home", takes: "big rounded tiles two across with a picture on each, the amount under the name, and a bottom bar", job: "the home: what is left and every item as a tile", content: "a month's spending by category", lends: { what: "layout", part: "Tile grid" }, page: one.id },
  ];
  if (two) {
    ledgerPages[two.id] = {
      answers: "Entries read as a dense table grouped by day under the same colored header",
      screen: [
        { part: "Header", does: "the same tabs with the search field inside a white card that overlaps it" },
        { part: "Day labels", does: "each day as a small gray label with that day's total on its right" },
        { part: "Entry lines", does: "one dense line per entry with a colored pill for its category and the amount aligned right" },
      ],
      states: { [two.state]: "this month's entries, newest first, with today's day label on top" },
    };
    cardsPages[two.id] = {
      answers: "Entries become cards grouped by day, each card with the category picture on its left",
      screen: [
        { part: "Title row", does: "the screen title on the left and a search button on the right side" },
        { part: "Day cards", does: "one card per day holding its entries, the day's total in the card's corner" },
        { part: "Bottom bar", does: "the same three tabs and the raised add button, fixed to the bottom edge" },
      ],
      states: { [two.state]: "this month's days as cards, today's card first, each entry with its picture" },
    };
    ledgerRefs.push({ ref: ref("product-a", two.id), of: `Product A, its ${two.id} screen`, takes: "days as small gray labels, one dense line per entry with a colored pill, and the search inside the header", job: "the list of entries, read by day", content: "a month's spending entries by day", lends: { what: "pattern", part: "Day labels" }, page: two.id });
    cardsRefs.push({ ref: ref("product-b", two.id), of: `Product B, its ${two.id} screen`, takes: "each day as a soft card of its own with pictures on the left and the total in a corner", job: "the list of entries, read by day", content: "a month's spending entries by day", lends: { what: "layout", part: "Day cards" }, page: two.id });
  }
  return {
    ...(build ? { build } : {}),
    directions: [
      {
        id: "1-ledger",
        label: "Items as a dense table",
        note: "Every item as one line of a dense table under a colored header",
        lookName: "ledger",
        differs: "The only direction that moves navigation to the top as pill tabs inside a colored header and reads every list as a dense table with aligned columns",
        references: ledgerRefs,
        look: {
          case: "new look",
          font: "Figtree, from Google Fonts",
          icons: "Phosphor Fill 2.1.1, every icon of the screen",
          illustrations: "none: the screens carry color dots, bars and icons only",
          color: "Product A's cool blue header over a near white ground, one color per category",
          sources: [
            { what: "Figtree", found: "https://fonts.google.com/specimen/Figtree" },
            { what: "Phosphor Fill", found: "https://phosphoricons.com/" },
          ],
        },
        reuse,
        edges: ["a very long category name wraps to two lines and never pushes the amount out of its column"],
        pages: ledgerPages,
      },
      {
        id: "2-cards",
        label: "Big tiles two across",
        note: "Big tiles two across, the amount under each, and the tabs at the bottom",
        lookName: "cards",
        differs: "The only direction that turns each item into a large tile in a grid of two columns with the navigation in a bottom bar",
        references: cardsRefs,
        look: {
          case: "new look",
          font: "Manrope, from Google Fonts",
          icons: "Boxicons 2.1.4, every icon of the screen",
          illustrations: "Open Peeps, one drawn person on the empty month",
          color: "Product B's warm gradients on a soft gray ground",
          sources: [
            { what: "Manrope", found: "https://fonts.google.com/specimen/Manrope" },
            { what: "Boxicons", found: "https://boxicons.com/" },
            { what: "Open Peeps", found: "https://www.openpeeps.com/" },
          ],
        },
        reuse,
        edges: ["an item with no picture shows the fallback picture and keeps its tile size"],
        pages: cardsPages,
      },
    ],
  };
}

/** A plain app's question in the map, as the card shows it. */
export const PLAIN_QUESTION = (page) => ({
  id: page.id,
  surface: "Budget",
  title: "Budget",
  note: "What is left this month, by category",
  content: "a month's spending by category",
  asked: "five complete redesigns of the Budget screen, after the reference pictures",
  cases: [],
  options: 2,
  device: "phone",
  viewport: { w: 402, h: 874 },
  today: { route: "/", steps: [], fullPage: true },
  slot: "src/index.html@<main id=\"main\"",
  at: "css=#main.budget",
  reuse: [],
  states: [{ id: page.state, label: "The Running Month", source: "src/index.html#drawBudget" }],
});

/** A component stack's question in the map, as the card shows it: drawn inside the real screen at its slot, with no `at`. */
export const COMPONENT_QUESTION = (page) => ({
  id: page.id,
  surface: "Budget",
  title: "Budget",
  note: "What is left this month, by category",
  content: "a month's spending by category",
  asked: "five complete redesigns of the Budget screen, after the reference pictures",
  cases: [],
  options: 2,
  device: "desktop",
  viewport: { w: 1440, h: 900 },
  today: { route: "/budget", steps: [] },
  slot: "src/app/budget/BudgetPage.tsx@<BudgetSummary",
  reuse: [],
  states: [{ id: page.state, label: "The Running Month", source: "src/app/budget/BudgetPage.tsx#useBudget" }],
});

/**
 * The card `--start` prints: every command of an exploration in order, the shape of directions.json with an example that passes
 * `--from-directions`, the look contract of the project's stack, what base.md holds, and the go, which follows --print at once. Plain text, under 120 lines.
 * `floor` is the plan's minimums (explore-map.mjs `PLAN_FLOOR`), passed in so the card says what the check enforces. `impeccable`
 * is Impeccable's folder (`impeccableFolder`), or null when it is not installed.
 */
export function cardText({ slug, stack, map = null, floor, tool = (name) => `node ${name}`, optionText = null, build = null, impeccable = null }) {
  const em = tool("explore-map.mjs");
  const ev = `design-canvas/evidence/${slug}`;
  const ex = `design-canvas/project/explore/${slug}`;
  const plain = stack?.platform === "web" && stack?.stack?.kind === "plain";
  const kind = stack ? (stack.platform === "web" ? `web, ${stack.stack?.kind ?? "unknown"} stack` : stack.platform) : "no stack found";
  const pages = examplePages(map);
  const lines = [];
  lines.push(`The card for the ${slug} exploration (${kind}${stack?.why ? `: ${stack.why}` : ""}). The mechanics are all here: do not open the tools' sources or the reference pages for them.`, "");
  lines.push("== The commands, in order, each with who does it");
  const fork = 'the Agent tool, subagent_type "fork": a copy of this session that knows everything said so far and starts at once';
  const steps = [
    `you: ${em} --canvas ${slug} --start [--references <folder>]   right after the one early question is answered: this card and the reference sheets, one per product`,
    `you, at once, in ONE message, so no part waits for another: the research, ${em} --canvas ${slug} --assets-brief "<the product and who uses it, one line>", one research subagent (an ordinary subagent, the Agent tool, in the background) with the text as its whole prompt; ` +
      (plain ? `the groundwork fork of step 4; ` : "") +
      `today's screens as one background command (step 3); Impeccable's installer on an install pick (npx impeccable install --providers=claude --scope=project, or --scope=global), then load it with the Skill tool or by reading its installed SKILL.md`,
    (stack?.platform === "ios"
      ? `you: photograph today's screens on the simulator, per screen: ${tool("ios/shoot.mjs")} --route <the screen's address> --shots ${ev}/today --label <page>   (it builds the app only when its build is stale; a screen behind a sign-in is reached through design-canvas/project/routes.swift with demo data). `
      : `you: photograph today's screens the way the canvas's camera opens them, per screen: ${tool("craft-check.mjs")} --url <the app's address and path> --device phone --shots ${ev}/today --label <page> [--steps '<json>']   (<page>.png and <page>-full.png). `) +
      `If a picture is not the screen expected (a gate page, a first-run dialog), settle that now in design-canvas/settings.json ("storage", "devices") or dismiss.json, before anything else; for a phone app the settings carry "devices": { "phone": { "touch": true, "only": true } }. ` +
      `While the starts run: the references page for page (built in parts, the main page's only), then read the code; write PRODUCT.md (drafted from the project's own files, never asked) and ${ev}/inventory.md.`,
    plain
      ? `a fork, the groundwork, started in step 2's message (${fork}) with a short prompt: first run ${em} --canvas ${slug} --base and fill its FILL part from the code, so --print never waits for the code; then write the shared base's code exactly as "How a direction is drawn in this stack" says (computing apart from drawing, a file pair per direction); ` +
        `prove today's screens photograph unchanged with the command of step 3; run ${em} --canvas ${slug} --base-ready; return in a few lines what a direction may call. ` +
        `Where the Agent tool has no fork type, write base.md yourself before --print and the code after the go while the builders write.`
      : `you, the groundwork: put the slot lines and the import around each page's element (below), name that element as the page's "slot" in map.json by text only its line holds (<file>@<text>), run ${tool("../scripts/install-canvas.mjs")} --target . again, and photograph today's screens again to prove they are unchanged; ` +
        `then ${em} --canvas ${slug} --base and fill its FILL part with the props the slot passes and the product's parts a direction may use (no shared code is needed when the props carry everything); then ${em} --canvas ${slug} --base-ready. ` +
        `Only when a direction needs data the screen does not compute yet, write that shared code first (a fork of yourself may do it while you plan).`,
    `you, meanwhile: choose the assets from the research answer and run ${tool("assets-check.mjs")} --canvas ${slug} --font "Figtree:400;700" --icons @phosphor-icons/core@2.1.1:shopping-cart,gear [--pictures <pkg>@<version>:<name>,...] (--iconify <prefix>:<names> and --thiings <slugs> for those sources) until ASSETS PASS; ` +
      `write ${ex}/map.json (every confirmed page) and ${ex}/directions.json (below), every direction in one pass; ${em} --canvas ${slug} --from-directions until it passes. ` +
      `Built in parts ("rounds": "parts"), directions.json plans only the main page now: the other pages' references and plans come in step 9, while the builders build`,
    `you: ${em} --canvas ${slug} --print   it runs every plan check (in parts, on the main page) and needs ${ev}/base.md ${plain ? "(the groundwork fork writes it first)" : "from step 4"}; keep its text for the hand-over, show nothing and ask nothing`,
    `you, at once in the same turn: ${em} --canvas ${slug} --go   no reply is awaited; ${plain ? "writes every option file" : startsOptions(stack) ? "records the go and writes each direction a starter option file per page (its font, its look layer, the slot's props), which passes the save check; it refuses, naming the fix, while no saved font draws a character the product shows that a plan's font has not" : "records the go and writes no option file: each builder writes its own"}`,
    `forks, the builders: right after --go and before anything else, one fork of yourself per direction, all started in ONE message, each with the one-line prompt --go prints ("You build direction <id>: run ${em} --canvas ${slug} --brief <id> and follow it."), without waiting for the groundwork (each look run waits for --base-ready itself): a fork already carries this session, so never write a builder's brief into its prompt; each ${plain ? "writes its look's files" : startsOptions(stack) ? `designs inside its starter per page (${ex}/<page>/<id>${stack?.stack?.optionExt ?? ".tsx"}), every save checked at once` : `writes its option file per page (${ex}/<page>/<id>${stack?.stack?.optionExt ?? ".tsx"})`}, then runs ${tool("explore-look.mjs")} --canvas ${slug} --direction <id>, opens every picture it names, changes what it sees, and runs it again until LOOK PASS (LOOK AGAIN until a second run shows a visible change), then closes with ${em} --canvas ${slug} --builder-done <id> --verdict pass|fail, which is what ends your wait. ` +
      `Where there is no fork type: ordinary subagents with the same one-line prompt.`,
    `you, while the builders build (in parts only): plan the next part, the pages --go names from "later" in ${ex}/map.json: their references page for page in ${ev}/references/<page>/ with notes.md (three screens of each direction's product, of the page's kind, content and job), ` +
      `then each direction's "pages"."<page>" and those references, with "page", "kind", "job", "content" and "lends", in ${ex}/directions.json. ${em} --canvas ${slug} --next-pages checks each page it adds and refuses, naming what a page still lacks, ` +
      `so the next part starts the moment this part is handed over; after each --next-pages, plan the part after it the same way while its builders build`,
    `you, when all are back: look at all directions side by side once (${ev}/built/<id>/), then the round in the foreground: ${tool("snap.mjs")} --explore ${slug}; at ROUND CAPTURED write ${ex}/seen.json (per option "first", "differs" and "refs": one line per reference it cites, where on its picture what it lends shows), then ${em} --canvas ${slug} --seen; hand over the result with the plans (the --print text), the directions: line and the product brief when this run wrote it; in parts, as "part K of N", then at once ${em} --canvas ${slug} --next-pages and its builders`,
  ];
  steps.forEach((one, at) => lines.push(`${String(at + 1).padStart(2)}. ${one}`));
  lines.push(
    "",
    `References first, always: with none given, run ${em} --canvas ${slug} --ask-references, show its question in chat word for word and end the turn; with pictures or products they like, keep them (--start --references <folder>, or Mobbin's screens of the products they name) and build from them. Never screenshots you found on the web yourself.`,
    `No exploration starts without reference pictures: the reviewer's own, or screens found with Mobbin for the products they name, kept in ${referencesFolder(slug)} with notes.md. There is no way around them.`,
    impeccable
      ? "The designs are Impeccable's work: call it with the Skill tool (impeccable) before you plan, and every builder calls it itself before its first file. The canvas's hook refuses the directions and each builder's files until the agent writing them has called it."
      : "Designs come out much better with the design skill Impeccable (impeccable.style). It is not installed: the one early question offers \"Install it for this project (Recommended)\", \"Install it for all your projects\" and \"Go on without it\"; on an install pick run its installer yourself (step 2) and load it at once, never asking the reviewer to install or reload. Going on without it, call the frontend-design skill with the Skill tool instead, before you plan, and every builder calls it itself before its first file (the canvas's hook holds the files until it has); with neither skill, say in one sentence that these designs come out clearly weaker.",
    "",
    "The clock: --start starts it, and --print, --go, every look run and the round print the time since then beside the budget (about 10 minutes for three directions, 15 for five, 20 at most).",
    "",
    "One stop only: the early question. After its answer nothing is asked before the hand-over: no plan is shown before the result, and no product brief, install or download waits for a reply. Nothing of a direction is built before the go: --brief and the round refuse without it. A direction added or rewritten after the go needs --print and --go again, with no question.",
    "",
    `The round photographs every page in scope as it is today as the original: each option's switch flips to it and each sheet shows it in its Today column, so "compare" is never written (an original in another app, "today": { "app" }, still asks for it with "compare": true). Every frame is the whole page; "screenful": true on a question only when the reviewer asked to see the first screen alone, and the round fails a picture that cuts its page.`,
    "",
  );
  lines.push(`== ${ex}/directions.json`);
  lines.push(
    `Required per direction: "id" (<n>-<name>, its option file's name), "label", "note", "differs", "references", "look", "reuse", "pages"; optional "edges" and "lookName" (the look switch's name, else the id without its number). Optional at the top: "build", the command that rebuilds the app, run in the project root.`,
    `"label" says in plain words what the direction does, two to six words taken from its own note, differs, answers or screen parts ("Map first", "Activity as a table"; a reference may follow: "Map first, after Shopify"). A one-word or coined name ("Pulse", "Feed") is refused: it tells the reviewer nothing.`,
    `An optional "foundation" (fixed text sizes, margin, spacing, corners and colors) exists for a direction that needs set values; without one, the builder takes them from the reference pictures.`,
    `"pages" holds, by the map's question id, only "answers", "screen" and "states" (one entry per state id the page lists); every direction plans the same pages. A reference with "page" goes into that page's plan only.`,
    `Limits the check enforces per page plan: at least ${floor.words} words, the direction's shared parts counted in; "differs" ${floor.differs} words; "screen" ${floor.parts} parts, each "does" ${floor.does} words; each state ${floor.state} words; each edge ${floor.edge} words; reference "of" ${floor.of} words and "takes" ${floor.takes} words; a new look's "color" ${floor.color} words; at least ${Math.round(floor.variety * 100)}% distinct words.`,
    `"look": "case" is "new look" or "product look" (as the map's "kind" says); "font", "icons" and "illustrations" name a real source ("none: <why>" for pictures, never when the references are carried by pictures); "sources" holds { "what", "found": "<URL of the page it was found on, or, for the product's own icons or fonts, the path of their file or folder inside the project>" } for each of them, from the research answer, and ${OVERUSED_FONTS.join(", ")} need "asked": true (the person named it) in a new look; a "product look" keeps the product\'s own typeface, whichever it is. Every "ref" is a picture kept under ${ev}/ or one of the page's "references"; every "reuse" file exists. No two directions say the same "differs" or take the same thing from one reference. Each reference says its product's "content" (it counts only when that and its notes.md line name the page's "content"; one kept for a control's shape alone is "secondary": true) and "lends": { "what": "control" | "layout" | "pattern" | "picture", "part": "<a part of the page's screen>", "control": "<switch, radio, ...>" }; a lent control the option never draws is refused.`,
    `An example that passes (${pages.map((one) => one.id).join(" and ")}; your directions plan every page of the map, in parts the main page first and each later page before --next-pages adds it):`,
  );
  lines.push(...directionsJson(cardExample({ map, build: build ?? (plain ? stack?.stack?.build?.cmd ?? undefined : undefined) })).split("\n"), "");
  if (!map) {
    lines.push(`== ${ex}/map.json, one question per page (written before --from-directions)`);
    lines.push(`{ "canvas": "${slug}", "title": "<product> Redesign", "note": "<one line>", "kind": "new design" | "restructure", "round": 1, "questions": [ <one per page> ] }`);
    lines.push(JSON.stringify(plain ? PLAIN_QUESTION(pages[0]) : COMPONENT_QUESTION(pages[0])), "");
  }
  lines.push("== How a direction is drawn in this stack");
  lines.push(...stackLines({ slug, stack, optionText }));
  lines.push("");
  lines.push(`== ${ev}/base.md, written by --base before --print (builders start from it)`);
  lines.push(
    `- --base writes from this card: the files each direction owns with <name>, how a direction is switched on, the skeleton of a look file, the build command, and per direction its look name, font and icons`,
    `- the groundwork fork fills the one section marked FILL: the data and handlers a direction may call, each named with what it returns or does (from inventory.md); add the font sheet addresses (its FONT SAVED lines) and icon addresses from assets-check`,
    `- --base never overwrites a base.md without a FILL line unless --force is given`,
    `Builders take no photographs of their own: explore-look photographs every screen and sets each beside its reference.`,
  );
  return lines.join("\n");
}

/* ------------------------------------------------------------------ the reference pictures, copied and laid out per product */

const PICTURE = /\.(?:png|jpe?g|webp|gif)$/i;

/** Copies a folder of reference pictures (subfolders and notes.md kept) into `to`; returns the files copied. Same files are skipped. */
export function copyReferences(from, to) {
  const copied = [];
  const walk = (dir, rel) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name.startsWith(".")) continue;
      const source = path.join(dir, entry.name);
      const target = path.join(to, rel, entry.name);
      if (entry.isDirectory()) walk(source, path.join(rel, entry.name));
      else if (entry.isFile() && (PICTURE.test(entry.name) || /\.(?:md|txt)$/i.test(entry.name))) {
        if (existsSync(target) && readFileSync(target).equals(readFileSync(source))) continue;
        mkdirSync(path.dirname(target), { recursive: true });
        copyFileSync(source, target);
        copied.push(target);
      }
    }
  };
  walk(from, "");
  return copied;
}

/** Every picture under a references folder: `[{ file, screen, name }]`, `screen` its subfolder ("" at the top). */
export function referencePictures(dir) {
  const out = [];
  const walk = (at, screen) => {
    let entries = [];
    try {
      entries = readdirSync(at, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name.startsWith(".")) continue;
      if (entry.isDirectory()) walk(path.join(at, entry.name), screen ? `${screen}/${entry.name}` : entry.name);
      else if (PICTURE.test(entry.name)) out.push({ file: path.join(at, entry.name), screen, name: entry.name });
    }
  };
  walk(dir, "");
  return out;
}

/**
 * The sheets to make, `[{ name, pictures }]`: one per reference product, read from the file names (`<product>-...` after any
 * leading word every picture shares, such as a source's name), else one per subfolder.
 */
export function sheetGroups(pictures) {
  if (pictures.length === 0) return [];
  const tokens = pictures.map((one) => one.name.replace(PICTURE, "").toLowerCase().split(/[-_\s]+/).filter(Boolean));
  let skip = 0;
  while (tokens.every((one) => one.length > skip + 1 && one[skip] === tokens[0][skip])) skip += 1;
  const byProduct = new Map();
  pictures.forEach((one, at) => {
    const product = tokens[at][skip] ?? "";
    if (!byProduct.has(product)) byProduct.set(product, []);
    byProduct.get(product).push(one);
  });
  const usable = byProduct.size >= 2 && [...byProduct.values()].some((list) => list.length >= 2) && !byProduct.has("");
  if (usable) return [...byProduct].map(([name, list]) => ({ name: name.replace(/[^a-z0-9-]/g, "") || "other", pictures: list }));
  const byScreen = new Map();
  for (const one of pictures) {
    const name = (one.screen || "references").toLowerCase().replace(/[^a-z0-9-]+/g, "-");
    if (!byScreen.has(name)) byScreen.set(name, []);
    byScreen.get(name).push(one);
  }
  return [...byScreen].map(([name, list]) => ({ name, pictures: list }));
}

/** The height each picture of a reference sheet is drawn at, in CSS px. */
export const SHEET_HEIGHT = 640;

/** The page a sheet is photographed from: per screen a label and its pictures in a row, every picture at one height. */
export function sheetHtml({ title, pictures, dir, height = SHEET_HEIGHT }) {
  const esc = (text) => String(text).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  const src = (file) => esc(path.relative(dir, file).split(path.sep).join("/"));
  const screens = [...new Set(pictures.map((one) => one.screen))];
  const rows = screens
    .map((screen) => {
      const pics = pictures.filter((one) => one.screen === screen).map((one) => `<figure><img src="${src(one.file)}" style="height:${height}px" alt=""><figcaption>${esc(one.name)}</figcaption></figure>`);
      return `<section><h2>${esc(screen || "references")}</h2><div class="pics">${pics.join("")}</div></section>`;
    })
    .join("");
  return `<!doctype html><html><head><meta charset="utf-8"><style>
body { margin: 0; padding: 16px; background: #ffffff; font: 13px/1.3 -apple-system, "Helvetica Neue", Arial, sans-serif; color: #6b6b6b; }
h1 { font-size: 16px; color: #2b2b2b; margin: 0 0 12px; }
h2 { font-size: 13px; margin: 16px 0 6px; }
.pics { display: flex; flex-wrap: wrap; gap: 12px; max-width: 2400px; }
figure { margin: 0; }
img { display: block; width: auto; border: 1px solid #e4e4e4; }
</style></head><body><h1>${esc(title)}</h1>${rows}</body></html>`;
}

/** Photographs each sheet into `outDir/ref-<name>.jpg`, in one browser; returns the files written. */
export async function writeSheets(groups, { outDir, chromium }) {
  const { withBrowser } = await import("./browser-lifecycle.mjs");
  const { pathToFileURL } = await import("node:url");
  if (groups.length === 0) return [];
  mkdirSync(outDir, { recursive: true });
  const written = [];
  await withBrowser(
    chromium,
    {},
    async (browser) => {
      for (const group of groups) {
        const out = path.join(outDir, `ref-${group.name}.jpg`);
        const html = path.join(outDir, `ref-${group.name}.html`);
        writeFileSync(html, sheetHtml({ title: group.name, pictures: group.pictures, dir: outDir }), "utf8");
        const page = await browser.newPage({ viewport: { width: 2440, height: SHEET_HEIGHT + 120 } });
        try {
          /* Local pictures only: nothing leaves the machine. */
          await page.route("**/*", (route) => (route.request().url().startsWith("file:") ? route.continue() : route.abort("blockedbyclient")));
          await page.goto(pathToFileURL(html).href);
          await page.waitForFunction(() => [...document.images].every((image) => image.complete), null, { timeout: 15_000 }).catch(() => undefined);
          await page.screenshot({ path: out, fullPage: true, type: "jpeg", quality: 80 });
          written.push(out);
        } finally {
          await page.close().catch(() => undefined);
        }
      }
    },
    { who: "reference-sheets", timeoutMs: 120_000 },
  );
  return written;
}

/* ------------------------------------------------------------------ the starter option files the go writes on a React stack */

/** Whether the go writes a starter option file per direction and page: a web app whose options are React components (`.tsx`). */
export const startsOptions = (stack) => stack?.platform === "web" && ["next", "react"].includes(stack?.stack?.kind) && (stack?.stack?.optionExt ?? ".tsx") === ".tsx";

/** The font families saved in the project (`design-canvas-fonts/<slug>/font.css`), each as `{ slug, family, file, href }`. */
export async function savedFamilies(root) {
  const { FONT_FOLDER, servedFolder } = await import("./explore-assets.mjs");
  const { fontFaces } = await import("./assets-check.mjs");
  const dir = path.join(servedFolder(root).dir, FONT_FOLDER);
  const out = [];
  let names = [];
  try {
    names = readdirSync(dir).sort();
  } catch {
    return out;
  }
  for (const slug of names) {
    const file = path.join(dir, slug, "font.css");
    if (!existsSync(file)) continue;
    const text = readFileSync(file, "utf8");
    const family = /^\/\* design-canvas: (.+?) [\d;]*, from /m.exec(text)?.[1] ?? fontFaces(text)[0]?.family ?? slug;
    out.push({ slug, family, file, href: `${servedFolder(root).base}/${FONT_FOLDER}/${slug}/font.css` });
  }
  return out;
}

/** A Noto family that draws a script, by the script's name, for the line that says which fallback to save. */
const SCRIPT_FALLBACKS = [
  ["Latin", "Noto Sans"], ["Greek", "Noto Sans"], ["Cyrillic", "Noto Sans"], ["Arabic", "Noto Sans Arabic"], ["Hebrew", "Noto Sans Hebrew"],
  ["Georgian", "Noto Sans Georgian"], ["Armenian", "Noto Sans Armenian"], ["Devanagari", "Noto Sans Devanagari"], ["Bengali", "Noto Sans Bengali"],
  ["Gurmukhi", "Noto Sans Gurmukhi"], ["Gujarati", "Noto Sans Gujarati"], ["Tamil", "Noto Sans Tamil"], ["Telugu", "Noto Sans Telugu"],
  ["Kannada", "Noto Sans Kannada"], ["Malayalam", "Noto Sans Malayalam"], ["Sinhala", "Noto Sans Sinhala"], ["Thai", "Noto Sans Thai"],
  ["Lao", "Noto Sans Lao"], ["Khmer", "Noto Sans Khmer"], ["Myanmar", "Noto Sans Myanmar"], ["Ethiopic", "Noto Sans Ethiopic"],
  ["Mongolian", "Noto Sans Mongolian"], ["Tibetan", "Noto Serif Tibetan"], ["Hangul", "Noto Sans KR"], ["Hiragana", "Noto Sans JP"],
  ["Katakana", "Noto Sans JP"], ["Han", "Noto Sans SC"],
];

/** The families that would draw some characters, by their scripts: `["Noto Sans Georgian", ...]`, each once. */
export function fallbackSuggestions(cps) {
  const out = [];
  for (const cp of cps) {
    const one = String.fromCodePoint(cp);
    const hit = SCRIPT_FALLBACKS.find(([script]) => new RegExp(`\\p{Script=${script}}`, "u").test(one));
    if (hit && !out.includes(hit[1])) out.push(hit[1]);
  }
  return out;
}

/**
 * A new look's fonts for its starter: the saved families its plan's font names, in the plan's order, then the saved families that
 * draw the characters the product shows and the plan's font has not, picked fewest first. `{ stack, links, problem }`: `stack` the
 * family names in order, `links` their sheet addresses, `problem` one line for the designer when the plan's font is not saved or no
 * saved family draws what it lacks. `others` are the other directions' first families, never taken as a fallback. Reads only files
 * in the project.
 */
export async function starterFonts({ root, look, saved, chars, others = [], slug = null }) {
  const check = `${toolPath("assets-check.mjs")}${slug ? ` --canvas ${slug}` : ""}`;
  const { fontSlug } = await import("./explore-assets.mjs");
  const { fontFaces, missingCharacters, missingLine } = await import("./assets-check.mjs");
  const named = `-${fontSlug(look?.font ?? "")}-`;
  const groups = [...String(look?.font ?? "").toLowerCase().matchAll(/([a-z0-9][a-z0-9 ]*?) families\b/g)].map((hit) => fontSlug(hit[1]));
  const at = (one) => named.indexOf(`-${one.slug}-`);
  const planned = saved
    .filter((one) => at(one) !== -1 || groups.some((group) => group && one.slug.startsWith(`${group}-`)))
    .sort((a, b) => (at(a) === -1 ? Infinity : at(a)) - (at(b) === -1 ? Infinity : at(b)) || a.slug.localeCompare(b.slug));
  if (!planned.length) return { stack: [], links: [], unsaved: true, problem: `its font (${look?.font ?? "none named"}) is not saved in the project: run ${check} --font "<family>:<the plan's weights>" in the project` };
  const faces = (one) => fontFaces(readFileSync(one.file, "utf8")).map((face) => ({ ...face, src: face.src.map((src) => (/^https?:/i.test(src) ? src : path.resolve(path.dirname(one.file), src))) }));
  const offline = async () => {
    throw { network: "not read here" };
  };
  const cache = new Map();
  const readLocal = (file) => readFileSync(file);
  const lacks = async (one, wanted, fallbacks = []) => {
    try {
      return (await missingCharacters(faces(one), wanted, { fallbacks, fetcher: offline, cache, readLocal })).map((miss) => miss.cp);
    } catch (error) {
      if (error?.network) return [];
      throw error;
    }
  };
  const [main, ...rest] = planned;
  const stack = [main, ...rest];
  let missing = chars?.size ? await lacks(main, chars, rest.flatMap(faces)) : [];
  /* Noto's families are made to draw every script, so they are tried first; any other saved family after them. */
  const candidates = saved.filter((one) => !stack.includes(one) && !others.includes(one.slug));
  const rounds = [candidates.filter((one) => /^noto-/.test(one.slug)), candidates];
  while (missing.length) {
    const wanted = new Map(missing.map((cp) => [cp, chars.get(cp) ?? ""]));
    let best = null;
    for (const one of rounds[0].length && !rounds[0].every((each) => stack.includes(each)) ? rounds[0] : rounds[1]) {
      if (stack.includes(one)) continue;
      const left = await lacks(one, wanted);
      const covers = missing.length - left.length;
      if (covers > 0 && (!best || covers > best.covers)) best = { one, covers, left };
    }
    if (!best && rounds[0].length) {
      rounds[0] = [];
      continue;
    }
    if (!best) break;
    stack.push(best.one);
    missing = best.left;
  }
  /* The fallbacks picked read from the widest family to the most particular one ("Noto Sans" before "Noto Sans KR"), so a
     character two of them draw is drawn by the general one. */
  const picked = stack.slice(planned.length).sort((a, b) => a.family.length - b.family.length || a.family.localeCompare(b.family));
  stack.splice(planned.length, picked.length, ...picked);
  const problem = missing.length
    ? `${missingLine(main.family, missing.map((cp) => ({ cp, text: chars.get(cp) ?? "", weights: [] })))}; no font saved in the project draws ${missing.length === 1 ? "it" : "them"}: save a fallback with ${check} --font "${main.family}:<the plan's weights>" ${fallbackSuggestions(missing).map((family) => `--fallback "${family}:<the plan's weights>"`).join(" ") || '--fallback "<family>:<weights>"'}`
    : null;
  return { stack: stack.map((one) => one.family), links: stack.map((one) => one.href), problem };
}

/** A tool of the skill as a line names it for the person who runs it. */
const toolPath = (name) => `node ${path.join(path.dirname(new URL(import.meta.url).pathname), name)}`;

/** The theme variables a look sets, by what the product names them for: the foundation's role of each, by its name. */
const ROLE_OF = [
  [/-(?:fg|foreground|text)-(?:muted|secondary|subtle)$/, "textSecondary"],
  [/-(?:primary|accent|brand)-(?:fg|foreground|text|contrast)$|-on-(?:primary|accent|brand)$/, "onAccent"],
  [/-(?:fg|foreground|text)(?:-(?:default|primary|base))?$/, "text"],
  [/-(?:primary|accent|brand)$/, "accent"],
  [/-(?:background|bg|ground|page|canvas)$/, "ground"],
  [/-(?:surface|card|panel)(?:-(?:default|base))?$/, "surface"],
];
/** Each foundation color's variable in the block `foundationCss` writes. */
const FOUNDATION_VAR = { ground: "--c-ground", surface: "--c-surface", text: "--c-text", textSecondary: "--c-text-2", accent: "--c-accent", onAccent: "--c-on-accent" };

/**
 * The product's theme as its root stylesheets define it (code-system.mjs `designTokens`): the variable its parts read the font
 * from, and its semantic colors and corners, each with today's value. `{ fontVar, vars: [{ name, value }] }`.
 */
export async function productTheme(root) {
  const { designTokens, rootStylesheets, tokenRows } = await import("./code-system.mjs");
  const appDir = ["src/app", "app"].find((one) => existsSync(path.join(root, one))) ?? null;
  const rows = tokenRows(designTokens(rootStylesheets(root, appDir)));
  const row = (id) => rows.find((one) => one.id === id)?.tokens ?? [];
  const fontVar = row("font-families").find((one) => !/mono|code/i.test(one.name))?.name ?? null;
  const vars = [...row("semantic-colors"), ...row("corners")].map((one) => ({ name: one.name, value: one.value }));
  return { fontVar, vars };
}

/** The variable a starter sets the look's font stack in: the product's own font variable, or one of the look's own. */
export const lookFontVar = (theme) => theme?.fontVar ?? "--look-font";

/**
 * The one painting line a new look's starter writes, on its data-look element: the font read from the variable the same element
 * sets. A product that sets its font once on html or body, or on a wrapper around the screen, has resolved that variable there,
 * and its elements inherit the font already chosen, so a variable set lower down never reaches them; set on the look's own
 * element, the font is chosen again inside it. A product whose parts read the variable themselves draws the same font with or
 * without the line. option-lint.mjs `lookFontLine` lets exactly this line through.
 */
export const lookFontStyle = (fontVar) => ["fontFamily", `var(${fontVar})`];

/** The theme variables a direction's starter sets: the foundation's block when it has one, mapped onto the product's own names. */
function themeEntries({ theme, direction, fonts }) {
  const entries = [];
  /* A product with no font variable still gets the stack written once, in a variable of the look's own, so the fallbacks read as
     the plan font's; the starter's font line (`starterText`) draws it either way. */
  if (fonts.stack.length) entries.push([lookFontVar(theme), `${fonts.stack.map((one) => `"${one}"`).join(", ")}, sans-serif`]);
  const block = direction.foundation ? foundationCss(direction, { selector: "x" }) : null;
  const own = block ? [...block.matchAll(/^\s*(--[\w-]+):\s*([^;]+);$/gm)].map((hit) => [hit[1], hit[2]]) : [];
  entries.push(...own);
  for (const one of theme.vars) {
    const role = ROLE_OF.find(([pattern]) => pattern.test(one.name))?.[1];
    const fromFoundation = role && own.some(([name]) => name === FOUNDATION_VAR[role]) ? `var(${FOUNDATION_VAR[role]})` : null;
    entries.push([one.name, fromFoundation ?? one.value]);
  }
  return entries;
}

/** The names the slot of a page passes its option (`<CanvasSlot name="<slug>/<page>" props={{ a, b: c }}>` in the app's file). */
export function slotPropNames({ root, slug, question }) {
  const file = String(question?.slot ?? "").split(/[@#]/)[0].replace(/:\d+$/, "");
  let text = "";
  try {
    text = readFileSync(path.join(root, file), "utf8");
  } catch {
    return [];
  }
  const open = new RegExp(`<CanvasSlot\\s+name=["'\`]${`${slug}/${question.id}`.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}["'\`]\\s+props=\\{\\{`).exec(text);
  if (!open) return [];
  let depth = 0;
  let end = open.index + open[0].length;
  for (; end < text.length; end += 1) {
    if (text[end] === "{") depth += 1;
    else if (text[end] === "}") {
      if (depth === 0) break;
      depth -= 1;
    }
  }
  const body = text.slice(open.index + open[0].length, end);
  const names = [];
  let part = "";
  depth = 0;
  for (const one of `${body},`) {
    if ("([{".includes(one)) depth += 1;
    if (")]}".includes(one)) depth -= 1;
    if (one === "," && depth === 0) {
      const hit = /^\s*(?:(["'])([^"']+)\1|([A-Za-z_$][\w$]*))\s*(?::|$)/.exec(part);
      const name = hit?.[2] ?? hit?.[3];
      if (name && !part.trim().startsWith("...") && !names.includes(name)) names.push(name);
      part = "";
    } else part += one;
  }
  return names;
}

/**
 * One starter option file's text: the option's words, one render per state the page names, each drawing the direction's page
 * component with the slot's props; and in a new look, that component's outermost element under data-look with the look's font
 * links, its font set in the product's font variable and read there (`lookFontStyle`), and the product's theme variables listed for
 * the look to set. Nothing else in it paints, positions or draws: it passes the option check as written, and the builder designs
 * the page inside it.
 */
export function starterText({ label, note, lookName, newLook, links = [], entries = [], fontVar = null, states = ["default"], props = [], packIcons = false }) {
  const key = (id) => (/^[A-Za-z_$][\w$]*$/.test(id) ? id : JSON.stringify(id));
  const lines = [];
  if (newLook) lines.push(`import type { CSSProperties } from "react";`, "");
  if (newLook && packIcons) lines.push(`import { PackIcon } from "../../pack-icons";`, "");
  lines.push(`export const option = { label: ${JSON.stringify(label)}, note: ${JSON.stringify(note)} };`, "");
  lines.push(props.length ? `type Props = { ${props.map((one) => `${key(one)}?: any;`).join(" ")} };` : "type Props = Record<string, unknown>;", "");
  lines.push("function Page(props: Props) {");
  if (newLook) {
    lines.push("  return (", `    <div`, `      data-look=${JSON.stringify(lookName)}`, "      style={", "        {");
    const quote = (value) => (value.includes('"') && !value.includes("'") && !value.includes("\\") ? `'${value}'` : JSON.stringify(value));
    for (const [name, value] of entries) lines.push(`          ${JSON.stringify(name)}: ${quote(String(value))},`);
    if (fontVar && entries.some(([name]) => name === fontVar)) {
      const [name, value] = lookFontStyle(fontVar);
      lines.push(`          ${name}: ${JSON.stringify(value)},`);
    }
    lines.push("        } as CSSProperties", "      }", "    >");
    for (const href of links) lines.push(`      <link rel="stylesheet" href=${JSON.stringify(href)} />`);
    lines.push("    </div>", "  );");
  } else lines.push("  return null;");
  lines.push("}", "");
  lines.push("export const states = {");
  for (const id of states.length ? states : ["default"]) lines.push(`  ${key(id)}: (props: Props) => <Page {...props} />,`);
  lines.push("};", "");
  return lines.join("\n");
}

/**
 * The fonts and theme of every direction's starter, worked out once before the go is recorded: `{ looks: { <id>: { fonts, entries } },
 * problems, notes }`. A problem is a line for the designer (characters the plan's font has not that no saved family draws); the go
 * is not recorded while one is left, since every builder would meet it in its first look. A note says a plan's font is not saved
 * in the project: its starter has no font links, and the go goes on.
 */
export async function starterLooks({ root, directions, slug = null }) {
  const looks = {};
  const problems = [];
  const notes = [];
  const fresh = (directions ?? []).filter((one) => one && typeof one.id === "string");
  if (!fresh.some((one) => one.look?.case === "new look")) {
    for (const one of fresh) looks[one.id] = { fonts: { stack: [], links: [] }, entries: [] };
    return { looks, problems, notes };
  }
  const saved = await savedFamilies(root);
  const { shownCharacters } = await import("./option-lint.mjs");
  /* The characters the exploration's own pages show: only those pages are photographed with this font. */
  const chars = await shownCharacters(root, { slug });
  const theme = await productTheme(root).catch(() => ({ fontVar: null, vars: [] }));
  const { fontSlug } = await import("./explore-assets.mjs");
  const firsts = Object.fromEntries(
    fresh.map((one) => {
      const named = `-${fontSlug(one.look?.font ?? "")}-`;
      const hits = saved.filter((family) => named.includes(`-${family.slug}-`)).sort((a, b) => named.indexOf(`-${a.slug}-`) - named.indexOf(`-${b.slug}-`));
      return [one.id, hits[0]?.slug ?? null];
    }),
  );
  for (const one of fresh) {
    if (one.look?.case !== "new look") {
      looks[one.id] = { fonts: { stack: [], links: [] }, entries: [] };
      continue;
    }
    const others = Object.entries(firsts).filter(([id, slug]) => id !== one.id && slug).map(([, slug]) => slug);
    const fonts = await starterFonts({ root, look: one.look, saved, chars, others, slug });
    /* A font that is not saved may be one the skill cannot save (not on Google Fonts): said, never a stop. */
    if (fonts.problem) (fonts.unsaved ? notes : problems).push(`${one.id}: ${fonts.problem}`);
    looks[one.id] = { fonts, entries: themeEntries({ theme, direction: one, fonts }), fontVar: fonts.stack.length ? lookFontVar(theme) : null };
  }
  return { looks, problems, notes };
}

/**
 * The starter option files of the pages a map draws now, one per direction and page: `[{ file, text, direction, page }]`. `looks`
 * comes from `starterLooks`; `packIcons` says the skill's icon module exists for the option to import.
 */
export function starterFiles({ root, canvasDir, slug, map, directions, looks, packIcons = false }) {
  const files = [];
  const number = (id) => Number(/^\d+/.exec(id)?.[0] ?? 0);
  for (const one of [...(directions ?? [])].filter((each) => each && /^\d+-[a-z0-9-]+$/.test(String(each.id))).sort((a, b) => number(a.id) - number(b.id))) {
    for (const question of map?.questions ?? []) {
      if (!question || typeof question.id !== "string" || !one.pages || !Object.hasOwn(one.pages, question.id)) continue;
      const look = looks?.[one.id] ?? { fonts: { links: [] }, entries: [] };
      const allStates = question.options === 1 || question.allStates === true;
      const states = (question.states ?? []).map((state) => state?.id).filter((id) => typeof id === "string" && id);
      files.push({
        file: path.join(canvasDir, "project", "explore", slug, question.id, `${one.id}.tsx`),
        text: starterText({
          label: String(one.label ?? "").trim(),
          note: String(one.note ?? "").trim(),
          lookName: lookNameOf(one),
          newLook: one.look?.case === "new look",
          links: look.fonts?.links ?? [],
          entries: look.entries ?? [],
          fontVar: look.fontVar ?? null,
          states: allStates ? states : states.slice(0, 1),
          props: slotPropNames({ root, slug, question }),
          packIcons,
        }),
        direction: one.id,
        page: question.id,
      });
    }
  }
  return files;
}
