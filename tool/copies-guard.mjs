/**
 * design-canvas — the copies guard: product work never adds a hand-drawn copy of a part the Design System has.
 *
 * An edit to a component file is refused when, counted before against after, it adds a raw `<button>`, `<input>`, `<textarea>`,
 * `<select>`, `<dialog>` or `<table>` for a job the Design System has a shared part for, or a new component whose root element
 * is a hand-drawn control of such a job (`<div role="button">`). The refusal names the shared part and a real place it is used,
 * and says that a look it lacks becomes a new variant of it, never a copy. Old copies already in a file never block an edit:
 * only the count going up does.
 *
 * Never refused: the shared part's own file and the files it is built on (its `<button>` is the one that should exist); an
 * element with a role of its own (`<button role="tab">` is a tab); an input that is no field (hidden, file, color, range); and a
 * one-of-a-kind control the agent declares with a `// design-canvas:bespoke <why>` comment (at least two words of why) on its own
 * line or the line of code above it. A marker keeps that one control, never the file, and counts only as a comment
 * (`bespokeMarks`), exactly as in an exploration option.
 *
 * Which files, and how (`checkedAs`): `.tsx` and `.jsx` as above, on every project. On another stack, by its extra source
 * extensions (`stackFacts` in closure.mjs): a `.vue`, `.svelte` or Angular `.component.html` template the same way, with an
 * HTML comment no element; a plain app's pages and its scripts' template strings by the part's own class (`shared[job].classes`):
 * an element carrying one is the part, one carrying none is a copy, and with no class known nothing is refused. A bare control the
 * product styles by where it sits (`.hud button`, `shared[job].contexts`) is the product's too, since the text does not say what
 * it sits in, as the component index counts it (web-plain.mjs `sourceIndex`); Swift, Kotlin
 * and Dart by the adapter's raw-control names (`rawControls`, the calls that draw a control by hand), and nothing without them.
 *
 * Pure: `copiesVerdict` judges text against the Design System's shared parts (`sharedParts` in components.mjs) and the component
 * index, so the tests hold every case without a project. hook.mjs supplies the real ones.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { isNeverDesign, stripComments } from "./component-exports.mjs";
import { codeOf } from "./lang/raw-controls.mjs";

/** A file that is a one-of-a-kind part says so, with why: `// design-canvas:bespoke <why>`. */
const BESPOKE = /design-canvas:bespoke\b[ \t]*([^\n*]*)/;

/** The reason a file is marked bespoke, or null: the marker needs at least two words of why. */
export function bespokeReason(text) {
  /* In markup the marker sits in an HTML comment, whose end is no part of the why. */
  const why = (String(text ?? "").match(BESPOKE)?.[1] ?? "").replace(/-->.*$/, "").trim();
  return why.split(/\s+/).filter(Boolean).length >= 2 ? why : null;
}

/**
 * The comments of a source text: `[{ from, to }]` offsets. `lang` is "code" (JavaScript, TypeScript, JSX, Swift, Kotlin, Dart:
 * `//` and block comments, which nest as Swift, Kotlin and Dart allow; quoted and triple-quoted strings and template literals
 * are skipped, a template's `${...}` read as code again), or "markup" (a `.vue`, `.svelte` or Angular template: `<!-- -->`
 * comments, and the code comments of its `<script>` blocks). In code an HTML comment inside a template literal is a comment
 * too, the comment of the markup that literal holds. A string's words are never a comment, so a marker written in one excuses
 * nothing. A quoted string never spans lines, so an apostrophe in JSX text opens no string past its own line.
 */
export function commentSpans(text, { lang = "code" } = {}) {
  const src = String(text ?? "");
  if (lang === "markup") {
    const spans = [...src.matchAll(/<!--[\s\S]*?(?:-->|$)/g)].map((hit) => ({ from: hit.index, to: hit.index + hit[0].length }));
    for (const block of src.matchAll(/(<script\b[^>]*>)([\s\S]*?)(?:<\/script\s*>|$)/gi)) {
      const at = block.index + block[1].length;
      for (const one of commentSpans(block[2])) spans.push({ from: at + one.from, to: at + one.to });
    }
    return spans.sort((a, b) => a.from - b.from);
  }
  const spans = [];
  const n = src.length;
  /* The brace depth each open `${` returns to its template literal at. */
  const templates = [];
  let depth = 0;
  let i = 0;
  /* Inside a template literal from `i` (just after its backtick, or after the `}` of a `${`): to its end, or into a `${`. */
  const template = () => {
    while (i < n) {
      const c = src[i];
      if (c === "\\") i += 2;
      else if (c === "`") {
        i += 1;
        return;
      } else if (c === "$" && src[i + 1] === "{") {
        templates.push(depth);
        depth += 1;
        i += 2;
        return;
      } else if (src.startsWith("<!--", i)) {
        const end = src.indexOf("-->", i + 4);
        const to = end === -1 ? n : end + 3;
        spans.push({ from: i, to });
        i = to;
      } else i += 1;
    }
  };
  while (i < n) {
    const c = src[i];
    if (c === "/" && src[i + 1] === "/") {
      const from = i;
      while (i < n && src[i] !== "\n") i += 1;
      spans.push({ from, to: i });
    } else if (c === "/" && src[i + 1] === "*") {
      const from = i;
      let nest = 0;
      while (i < n) {
        if (src[i] === "/" && src[i + 1] === "*") {
          nest += 1;
          i += 2;
        } else if (src[i] === "*" && src[i + 1] === "/") {
          nest -= 1;
          i += 2;
          if (nest === 0) break;
        } else i += 1;
      }
      spans.push({ from, to: i });
    } else if (c === "`") {
      i += 1;
      template();
    } else if (c === '"' || c === "'") {
      const triple = src.startsWith(c.repeat(3), i);
      const quote = triple ? c.repeat(3) : c;
      i += quote.length;
      while (i < n && !src.startsWith(quote, i) && (triple || src[i] !== "\n")) i += src[i] === "\\" ? 2 : 1;
      if (src.startsWith(quote, i)) i += quote.length;
    } else if (c === "{") {
      depth += 1;
      i += 1;
    } else if (c === "}") {
      depth -= 1;
      i += 1;
      if (templates.length > 0 && templates.at(-1) === depth) {
        templates.pop();
        template();
      }
    } else i += 1;
  }
  return spans;
}

/** The line (1-based) an offset of `text` is on. */
function lineFinder(text) {
  const starts = [0];
  for (let at = text.indexOf("\n"); at !== -1; at = text.indexOf("\n", at + 1)) starts.push(at + 1);
  return (offset) => {
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid] <= offset) lo = mid;
      else hi = mid - 1;
    }
    return lo + 1;
  };
}

/**
 * The bespoke markers of a source text, each `{ line, why, reach }`. A marker counts only inside a comment (`commentSpans`), with
 * two words of why, and reaches the control written on its own line outside the comment, else the control on the next line
 * that holds code: blank lines and lines of comments only are passed over. `reach` lists the lines it may excuse a control on.
 */
export function bespokeMarks(text, { lang = "code" } = {}) {
  const src = String(text ?? "");
  if (!src.includes("design-canvas:bespoke")) return [];
  const spans = commentSpans(src, { lang });
  const lineOf = lineFinder(src);
  /* Each line's code: what is left of it once its comments are blanked. */
  const blanked = src.split("");
  for (const { from, to } of spans) for (let at = from; at < to; at += 1) if (blanked[at] !== "\n") blanked[at] = " ";
  const code = blanked.join("").split("\n");
  const marks = [];
  for (const { from, to } of spans) {
    const words = src.slice(from, to);
    const why = bespokeReason(words);
    if (why === null) continue;
    const line = lineOf(from + words.indexOf("design-canvas:bespoke"));
    const reach = [];
    if (code[line - 1]?.trim()) reach.push(line);
    /* A comment over several lines: the line it ends on may hold code after it. */
    const end = lineOf(Math.max(from, to - 1));
    if (end > line && code[end - 1]?.trim()) reach.push(end);
    else {
      let next = end + 1;
      while (next <= code.length && !code[next - 1]?.trim()) next += 1;
      if (next <= code.length) reach.push(next);
    }
    marks.push({ line, why, reach });
  }
  return marks;
}

/**
 * The raw controls a source text's bespoke markers excuse: each marker excuses one part, never the file: the first control (by
 * line) on a line it reaches (`bespokeMarks`) that no earlier marker took. `uses` are `{ line, ... }` (1-based lines) in any
 * order; a use with `many: true` is drawn many times (a control inside a list's `.map`), so no marker excuses it. Returns the
 * Set of the uses excused. Only the markers of `text` itself count: a marker in another file excuses nothing here.
 */
export function excusedUses(text, uses, { lang = "code" } = {}) {
  const excused = new Set();
  const left = [...uses].sort((a, b) => a.line - b.line);
  for (const mark of bespokeMarks(text, { lang })) {
    const one = left.find((use) => mark.reach.includes(use.line) && !use.many && !excused.has(use));
    if (one) excused.add(one);
  }
  return excused;
}

/**
 * Where each raw control call of `names` sits in native code (comments and strings already blanked, `codeOf` in
 * lang/raw-controls.mjs): `[{ name, at }]`, as `countRaw` reads a call there (`Name(`, `Name<T>(`, Swift's `Name {`, a modifier
 * `.sheet(`), never a declaration. What `excusedUses` matches the bespoke lines against in Kotlin and Swift.
 */
export function rawCallSites(code, names, { swift = false } = {}) {
  const opens = swift ? "[({]" : "\\(";
  const out = [];
  for (const name of names) {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    /* A modifier is a call too when its only argument is a trailing closure (`.onTapGesture {`, Kotlin's `.clickable {`). */
    const pattern = name.startsWith(".")
      ? new RegExp(`${escaped}\\s*[({]`, "g")
      : new RegExp(`(?<!\\b(?:func|fun|struct|class|enum|protocol|extension|typealias|actor|object|interface)\\s+)(?<![\\w$.])${escaped}\\s*(?:<[^<>()]*>)?\\s*${opens}`, "g");
    for (const hit of String(code).matchAll(pattern)) out.push({ name, at: hit.index });
  }
  return out.sort((a, b) => a.at - b.at);
}

/** The roles a hand-drawn element takes for a job the Design System has parts for. */
const ROLE_JOB = { button: "button", dialog: "dialog", alertdialog: "dialog", table: "table", grid: "table", textbox: "text field", combobox: "select", listbox: "select", checkbox: "toggle", switch: "toggle" };
/** Input types that are a toggle, and those that are no control a person sees as a field. */
const TOGGLE_INPUTS = new Set(["checkbox", "radio"]);
const NOT_FIELDS = new Set(["hidden", "file", "color", "range", "submit", "reset", "image", "button"]);

/* ------------------------------------------------------------------ which files, and how */

/** Template files judged like JSX: their raw elements are the same lowercase tags. */
const TEMPLATES = [".vue", ".svelte", ".component.html"];
/** Phone source files, judged by the calls that draw a control. */
const PHONE = [".swift", ".kt", ".dart"];

/**
 * How a file is judged: "jsx" (`.tsx`, `.jsx`, today's rule), "markup" (a component template of the project's stack), "classes"
 * (a plain app's page or script), "calls" (phone code), or null when it is not judged. `exts` are the project's extra source
 * extensions (`stackFacts(root).sourceExts`); with none, only today's files are judged.
 */
export function checkedAs(rel, exts = []) {
  const file = String(rel ?? "");
  if (/\.(tsx|jsx)$/.test(file)) return "jsx";
  const ext = exts.filter((one) => file.endsWith(one)).sort((a, b) => b.length - a.length)[0] ?? null;
  if (TEMPLATES.includes(ext)) return "markup";
  if (ext === ".html" || (exts.includes(".html") && /\.m?js$/.test(file))) return "classes";
  if (PHONE.includes(ext)) return "calls";
  return null;
}

/** The opening tags of the text, with comments gone and arrows (`=>`) blanked so a `>` inside a prop never ends a tag. */
function openingTags(text, { html = false } = {}) {
  const raw = String(text ?? "");
  const src = stripComments(html ? raw.replace(/<!--[\s\S]*?(?:-->|$)/g, " ") : raw).replace(/=>/g, "  ");
  return [...src.matchAll(/<([A-Za-z][\w.]*)((?:\s[^<>]*?)?)\/?>/g)].map((match) => ({ tag: match[1], attrs: match[2] ?? "", at: match.index }));
}

const attr = (attrs, name) => attrs.match(new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|\\{\\s*["'\`]([^"'\`]*)["'\`]\\s*\\})`))?.slice(1).find((one) => one !== undefined) ?? null;

/** The job a raw element does, or null: a lowercase tag only, and none for an element with a role of its own. */
function rawJob({ tag, attrs }) {
  if (!/^[a-z]/.test(tag) || /(?:^|\s)role\s*=/.test(attrs)) return null;
  if (tag === "button") return "button";
  if (tag === "textarea") return "text field";
  if (tag === "select") return "select";
  if (tag === "dialog") return "dialog";
  if (tag === "table") return "table";
  if (tag === "input") {
    const type = (attr(attrs, "type") ?? "text").toLowerCase();
    if (TOGGLE_INPUTS.has(type)) return "toggle";
    return NOT_FIELDS.has(type) ? null : "text field";
  }
  return null;
}

/** The adapter's raw-control keys as the jobs the Design System's parts are named by. */
const CALL_JOB = { button: "button", field: "text field", toggle: "toggle", dialog: "dialog", select: "select", table: "table" };

/** How many calls of each job the phone code makes, by the adapter's names; comments and strings say nothing. */
function rawCalls(text, rawControls) {
  const src = stripComments(String(text ?? "")).replace(/"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'/g, '""');
  const out = {};
  for (const [key, names] of Object.entries(rawControls ?? {})) {
    const job = CALL_JOB[key];
    if (!job || !Array.isArray(names)) continue;
    for (const name of names) {
      if (typeof name !== "string" || !/^\.?[A-Za-z_][\w.]*$/.test(name)) continue;
      const lead = /^\w/.test(name) ? "(?<![\\w$.])" : "";
      const count = src.match(new RegExp(`${lead}${name.replace(/[.$]/g, "\\$&")}\\s*[({]`, "g"))?.length ?? 0;
      if (count > 0) out[job] = (out[job] ?? 0) + count;
    }
  }
  return out;
}

const classesOf = (attrs) => (attr(attrs, "class") ?? "").split(/\s+/).filter(Boolean);

/**
 * How many raw elements of each job the text draws. `mode` is `checkedAs`'s answer ("jsx" when not given, today's count);
 * "classes" counts only an element for a job whose part's classes are known (`classes[job]`), that carries none of them and
 * whose tag the product styles by no context (`contexts[tag]`); "calls" counts the adapter's `rawControls` calls instead of tags.
 */
export function rawJobs(text, { mode = "jsx", rawControls = null, classes = {}, contexts = {} } = {}) {
  if (mode === "calls") return rawCalls(text, rawControls);
  const out = {};
  for (const one of openingTags(text, { html: mode !== "jsx" })) {
    const job = rawJob(one);
    if (!job) continue;
    if (mode === "classes") {
      const own = classes[job];
      if (!Array.isArray(own) || own.length === 0 || classesOf(one.attrs).some((name) => own.includes(name))) continue;
      if ((contexts[one.tag] ?? []).length > 0) continue;
    }
    out[job] = (out[job] ?? 0) + 1;
  }
  return out;
}

/** The components the text declares: `function Name(`, `const Name = (…) =>`, `const Name = forwardRef(`/`memo(`. */
function declaredComponents(text, src = stripComments(String(text ?? ""))) {
  const out = [];
  for (const match of src.matchAll(/(?:function\s+([A-Z]\w*)\s*[(<]|const\s+([A-Z]\w*)\s*(?::[^=]+)?=\s*(?:(?:React\.)?(?:forwardRef|memo)\s*[(<]|(?:async\s*)?(?:\([^)]*\)|\w+)\s*(?::[^=]+)?=>))/g))
    out.push({ name: match[1] ?? match[2], at: match.index });
  return out;
}

/** The text with its comments blanked in place (`commentSpans`), every offset and line kept. */
export function blankComments(text, { lang = "code" } = {}) {
  const src = String(text ?? "");
  const out = src.split("");
  for (const { from, to } of commentSpans(src, { lang })) for (let at = from; at < to; at += 1) if (out[at] !== "\n") out[at] = " ";
  return out.join("");
}

/**
 * The hand-drawn controls of new components: a component this edit declares whose first element (its root) is a lowercase
 * element with a control's role, with the line its root sits on. A root that is a raw `<button>` is already counted by `rawJobs`.
 */
function newControlRoots(before, after) {
  const had = new Set(declaredComponents(before).map((one) => one.name));
  /* Read with the comments blanked in place, so each root keeps its line for the bespoke markers. */
  const src = blankComments(after).replace(/=>/g, "  ");
  const arrows = blankComments(after);
  const tags = [...src.matchAll(/<([A-Za-z][\w.]*)((?:\s[^<>]*?)?)\/?>/g)].map((match) => ({ tag: match[1], attrs: match[2] ?? "", at: match.index }));
  const lineOf = lineFinder(String(after));
  const out = [];
  for (const { name, at } of declaredComponents(after, arrows)) {
    if (had.has(name)) continue;
    const gives = /(?:\breturn|=>)\s*\(?\s*</g;
    gives.lastIndex = at;
    const found = gives.exec(arrows);
    const root = found && tags.find((one) => one.at === found.index + found[0].length - 1);
    if (!root || !/^[a-z]/.test(root.tag)) continue;
    const job = ROLE_JOB[(attr(root.attrs, "role") ?? "").toLowerCase()];
    if (job) out.push({ name, job, tag: root.tag, line: lineOf(root.at) });
  }
  return out;
}

/**
 * Each raw control of the text with the line it is written on: `[{ job, line }]`, read as `rawJobs` counts them (`mode`,
 * `rawControls`, `classes`, `contexts`) but with every comment blanked in place, so a bespoke marker can be matched to the
 * control beside it. `lang` is how the text's comments are written (`commentSpans`).
 */
export function rawUses(text, { mode = "jsx", rawControls = null, classes = {}, contexts = {}, lang = mode === "jsx" ? "code" : "markup" } = {}) {
  const raw = String(text ?? "");
  const lineOf = lineFinder(raw);
  const out = [];
  if (mode === "calls") {
    const code = codeOf(raw);
    for (const [key, names] of Object.entries(rawControls ?? {})) {
      const job = CALL_JOB[key];
      if (!job || !Array.isArray(names)) continue;
      for (const name of names) {
        if (typeof name !== "string" || !/^\.?[A-Za-z_][\w.]*$/.test(name)) continue;
        const lead = /^\w/.test(name) ? "(?<![\\w$.])" : "";
        for (const hit of code.matchAll(new RegExp(`${lead}${name.replace(/[.$]/g, "\\$&")}\\s*[({]`, "g"))) out.push({ job, line: lineOf(hit.index) });
      }
    }
    return out;
  }
  const src = blankComments(raw, { lang }).replace(/=>/g, "  ");
  for (const match of src.matchAll(/<([A-Za-z][\w.]*)((?:\s[^<>]*?)?)\/?>/g)) {
    const one = { tag: match[1], attrs: match[2] ?? "" };
    const job = rawJob(one);
    if (!job) continue;
    if (mode === "classes") {
      const own = classes[job];
      if (!Array.isArray(own) || own.length === 0 || classesOf(one.attrs).some((name) => own.includes(name))) continue;
      if ((contexts[one.tag] ?? []).length > 0) continue;
    }
    out.push({ job, line: lineOf(match.index) });
  }
  return out;
}

/**
 * The verdict on one edit: `{ refused: [{ job, part, file, added, name? }], bespoke, message }`. `shared` is `sharedParts(...)`,
 * `index` the component index (for a real call site), `rel` the file's project-relative path, `exts` the project's extra source
 * extensions and `rawControls` the adapter's (both for `checkedAs` and `rawJobs`). `message` is null when the edit may go ahead;
 * `bespoke` is the why of the bespoke markers that keep a control of the edit hand-drawn.
 *
 * A bespoke marker excuses one control, never the file, as in an option (`excusedUses`): the control written on the marker's
 * own line or on the next line of code, and only when the marker is a comment. What is counted, before against after, is the
 * controls no marker excuses.
 */
export function copiesVerdict({ rel, before = "", after, shared, index, exts = [], rawControls = null }) {
  const none = { refused: [], bespoke: null, message: null };
  const mode = checkedAs(rel, exts);
  if (typeof after !== "string" || !mode || isNeverDesign(rel) || rel.startsWith("design-canvas/")) return none;
  const own = (job) => shared[job] && (shared[job].file === rel || (shared[job].under ?? []).includes(rel));
  const refused = [];
  const contexts = Object.assign({}, ...Object.values(shared).map((part) => part?.contexts ?? {}));
  /* How the file's comments are written: a page or a template in markup, a script or a component in code. */
  const lang = mode === "jsx" || mode === "calls" || /\.m?js$/.test(rel) ? "code" : "markup";
  const counting = { mode, rawControls, classes: Object.fromEntries(Object.entries(shared).map(([job, part]) => [job, part?.classes])), contexts, lang };
  /* Each side's controls with the ones its own markers excuse taken out. */
  const kept = (text) => {
    const uses = rawUses(text, counting);
    const excused = excusedUses(text, uses, { lang });
    const out = {};
    for (const one of uses) if (!excused.has(one)) out[one.job] = (out[one.job] ?? 0) + 1;
    return { out, excused: excused.size };
  };
  const was = kept(before).out;
  const now = kept(after);
  for (const [job, count] of Object.entries(now.out)) {
    const added = count - (was[job] ?? 0);
    if (added > 0 && shared[job] && !own(job)) refused.push({ job, part: shared[job].set.name, file: shared[job].file, added });
  }
  /* A new component is declared only in JSX files: a template or a page is one component, or none. */
  if (mode === "jsx") {
    const roots = newControlRoots(before, after);
    const excused = excusedUses(after, roots, { lang });
    for (const one of roots)
      if (!excused.has(one) && shared[one.job] && !own(one.job)) refused.push({ job: one.job, part: shared[one.job].set.name, file: shared[one.job].file, added: 1, name: one.name, tag: one.tag });
  }
  const marks = bespokeMarks(after, { lang });
  const bespoke = refused.length === 0 && now.excused > 0 ? (marks[0]?.why ?? null) : null;
  if (refused.length === 0) return { ...none, bespoke };
  const lines = refused.map((one) => {
    const example = index?.components?.[one.file]?.example;
    const where = example ? `, as ${example.file}:${example.line} does: ${String(example.text).split("\n")[0].trim()}` : "";
    const what = one.name ? `a new component, ${one.name}, that is a hand-drawn ${one.job} (<${one.tag} role=…>)` : `${one.added} hand-drawn ${one.job}${one.added === 1 ? "" : "s"}`;
    return `- ${what}: the Design System draws a ${one.job} with ${one.part} (${one.file}). Use ${one.part}${where}.`;
  });
  return {
    refused,
    bespoke: null,
    message: [
      `${rel}: this edit adds a copy of a Design System part.`,
      ...lines,
      "If the look you need is not one of its variants, add that look to the part as a variant, never a copy. A one-of-a-kind part " +
        "may stay hand-drawn only with a comment in its file, design-canvas:bespoke <why>, naming why in at least two words.",
    ].join("\n"),
  };
}

/* ------------------------------------------------------------------ the look an option may not bring of its own, on phones */

/**
 * The calls of phone code that draw a control by hand: a tap or press handler on something that is no control. Each is read as
 * a button the product has a part for, and a bespoke line may keep one, as it keeps a raw `Button(`.
 */
export const HAND_DRAWN_CALLS = {
  swift: [".onTapGesture", ".onLongPressGesture"],
  kotlin: [".clickable", ".combinedClickable", ".toggleable", ".selectable"],
  dart: ["GestureDetector", "InkWell", "InkResponse"],
};

/* What a phone option may not bring of its own, whatever bespoke lines it has: a color written as a literal, a layer placed over
   the screen, a picture carried as data. */
const OWN_LOOK = {
  swift: [
    { kind: "color", pattern: /(?<![\w.])(?:Color|UIColor|NSColor|CGColor)\s*\(\s*(?:red|hue|white|displayP3Red|hex|rgb|srgbRed|\.sRGB|\.displayP3)\s*:|#colorLiteral\s*\(/g },
    { kind: "place", pattern: /\.(?:ignoresSafeArea|edgesIgnoringSafeArea|position)\s*\(/g },
    { kind: "data", pattern: /(?<![\w.])(?:Data\s*\(\s*base64Encoded\s*:|UIImage\s*\(\s*data\s*:|NSImage\s*\(\s*data\s*:)/g },
  ],
  kotlin: [
    { kind: "color", pattern: /(?<![\w.])Color\s*\(\s*(?:0x[0-9A-Fa-f_]+[uU]?[lL]?|red\s*=|[0-9.]+f?\s*,)[^()]*\)|(?<![\w])Color\s*\.\s*(?:rgb|argb|parseColor)\s*\([^()]*\)/g },
    { kind: "place", pattern: /\.(?:absoluteOffset|zIndex)\s*\(/g },
    { kind: "data", pattern: /(?<![\w])(?:Base64\s*\.\s*decode|BitmapFactory\s*\.\s*decodeByteArray)\s*\(/g },
  ],
  dart: [
    { kind: "color", pattern: /(?<![\w.])Color\s*\(\s*0x[0-9A-Fa-f]+\s*\)|(?<![\w.])Color\s*\.\s*(?:fromARGB|fromRGBO)\s*\([^()]*\)/g },
    { kind: "place", pattern: /(?<![\w.])Positioned(?:\s*\.\s*(?:fill|directional|fromRect|fromRelativeRect))?\s*\(/g },
    { kind: "data", pattern: /(?<![\w.])(?:Image\s*\.\s*memory|MemoryImage|base64Decode)\s*\(/g },
  ],
};
const OWN_LOOK_WHY = {
  color: (text) => `a color of its own (${text}): colors come from the product's own theme and parts, so build the look in the product's own code`,
  place: (text, lang) => `${lang === "dart" ? "a positioned layer" : "a layer placed over the screen"} (${text}): the real screen is around the option, so place nothing over it: build the look in the product's own code`,
  data: (text) => `a picture carried as data (${text}): a picture standing in for the screen is a drawing, so build it with the product's own parts`,
};

/**
 * What phone code (`code`: comments and string contents blanked, `codeOf` in lang/raw-controls.mjs, offsets kept) brings of its
 * own look: `[{ at, line }]`, `line` the sentence. `lang` is "swift", "kotlin" or "dart".
 */
export function ownLookCalls(code, lang) {
  const out = [];
  for (const { kind, pattern } of OWN_LOOK[lang] ?? []) {
    for (const hit of String(code).matchAll(pattern)) {
      const text = hit[0].replace(/\s+/g, "").replace(/\($/, "").replace(/:$/, ":");
      out.push({ at: hit.index, line: OWN_LOOK_WHY[kind](kind === "color" && !text.endsWith(")") && !text.endsWith(":") ? `${text}` : text, lang) });
    }
  }
  return out.sort((a, b) => a.at - b.at);
}
