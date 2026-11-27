/**
 * design-canvas — the CSS class index: a plain web app's parts, read from its stylesheets and from where its markup uses them.
 *
 *   parseCss(text, { line })        -> [{ selectors, props, line, at }]      style rules, nesting resolved, @keyframes skipped
 *   selectorParts(selector)         -> { subject: { tag, classes, states }, context, classes }
 *   styleBlocks(html)               -> [{ text, line }]                       a page's own <style> blocks
 *   classUses(text)                 -> [{ tag, classes, role, type }]         class lists in markup, template strings, h(), classList
 *   cssIndex({ css, markup, builtLast }) -> index                             from texts; pure
 *   readCssIndex(root, { builtLast }) -> index                                the project's files read, then cssIndex
 *   knownClasses(index)             -> Set                                    every class the product's CSS names
 *   jobClasses(index)               -> { job: [class] }                       the classes that draw each job
 *   productCss(root)                -> [{ file, text }]                       the stylesheets' text, for a browser that judges markup
 *
 * A plain app has no components, so its parts are its CSS classes. A class is a part (a "class identity") when the stylesheet
 * gives it rules of its own: a rule whose subject is that class alone (`.btn`, `.list .row`, `.btn:hover`). A class that only
 * appears compounded with an identity (`.btn.primary`, `.row.slim`) is that identity's modifier; the first identity of a compound
 * is the one modified, and a BEM modifier (`.btn--primary`) is its block's modifier even with rules of its own. A custom element
 * styled by its tag (`price-tag { ... }`) is a part too (`elements`). A class's job (the names of `components.mjs`'s KINDS) comes from the elements it is drawn on (a `<button>`,
 * `role="tab"`, an `<input type="checkbox">`), else from its name's last word (`.sheet`, `.chip`), else it has none.
 *
 * A control can also be styled by where it sits: `.hud button` draws every button inside `.hud`, which carries no class of its
 * own. `contexts` lists, per control tag, the classes that style it that way.
 *
 * The index:
 *
 *   { css: [files with CSS], markup: [files scanned for uses], contexts: { <tag>: [class] },
 *     classes: { <name>: { identity, file, line, paints, modifiers, of, states, job, tags, roles, uses } },
 *     elements: { <tag>: { file, line, paints, states, job, uses } } }
 *
 * `file` and `line` are the class's first rule of its own (an identity) or its first mention (any other class); `paints` says a
 * rule of its own sets a fill, a border or a shadow (not layout or type alone), or a compound with it as its base does
 * (`.btn.primary`), or, for a button or a link, its own text color (then `text` is true too); `of` the identities a modifier modifies;
 * `states` the pseudo-classes its own rules style (hover, focus, active, disabled); `uses` the files whose markup names it.
 *
 * Only `node:` modules are imported. DELETE WITH: the design-canvas/ folder.
 */
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

/* ------------------------------------------------------------------ jobs, as components.mjs's KINDS names them */

/** Each job's name words (components.mjs KINDS; kept the same there and here). */
export const JOB_WORDS = {
  button: ["button", "btn"],
  menu: ["menu", "dropdown"],
  dialog: ["dialog", "modal"],
  sheet: ["sheet", "drawer"],
  "pill or badge": ["pill", "badge", "chip", "tag"],
  "text field": ["input", "field", "textarea"],
  select: ["select", "picker", "combobox"],
  tabs: ["tabs", "tab"],
  card: ["card"],
  toggle: ["toggle", "switch", "checkbox"],
  tooltip: ["tooltip", "popover"],
  table: ["table"],
};
/** The job a raw element does by its tag (the web raw-control table, lang/raw-controls.mjs). */
export const TAG_JOB = { button: "button", dialog: "dialog", input: "text field", select: "select", table: "table", textarea: "text field" };
/** The job an element does by its role (as copies-guard.mjs reads roles), plus the tab roles. */
const ROLE_JOB = {
  button: "button",
  dialog: "dialog",
  alertdialog: "dialog",
  table: "table",
  grid: "table",
  textbox: "text field",
  combobox: "select",
  listbox: "select",
  checkbox: "toggle",
  switch: "toggle",
  tab: "tabs",
  tablist: "tabs",
  menu: "menu",
  menuitem: "menu",
  tooltip: "tooltip",
};
/** Input types that toggle, and those no person sees as a field. */
const TOGGLE_TYPES = new Set(["checkbox", "radio"]);
const NO_FIELD_TYPES = new Set(["hidden", "submit", "button", "reset", "image", "file", "range", "color"]);

/** The job one element does, by its role, then its tag (an input by its type), or null. */
export function elementJob({ tag, role, type }) {
  if (role && ROLE_JOB[role]) return ROLE_JOB[role];
  if (!tag) return null;
  if (tag === "input") {
    const kind = String(type ?? "text").toLowerCase();
    if (TOGGLE_TYPES.has(kind)) return "toggle";
    if (kind === "submit" || kind === "button" || kind === "reset") return "button";
    return NO_FIELD_TYPES.has(kind) ? null : "text field";
  }
  return TAG_JOB[tag] ?? null;
}

/** The words of a class name: `nav-row`, `navRow`, `nav_row` are ["nav", "row"]. */
export const classWords = (name) =>
  String(name)
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);

/** The job a class's name says it does, by its last word, or null. */
export function jobOfName(name) {
  const last = classWords(name).at(-1);
  if (!last) return null;
  return Object.entries(JOB_WORDS).find(([, words]) => words.includes(last))?.[0] ?? null;
}

/* ------------------------------------------------------------------ reading CSS */

/** The text with comments blanked (line breaks kept), strings left as they are. */
function blankComments(text) {
  let out = "";
  let i = 0;
  const n = text.length;
  while (i < n) {
    const c = text[i];
    if (c === "/" && text[i + 1] === "*") {
      const end = text.indexOf("*/", i + 2);
      const stop = end < 0 ? n : end + 2;
      out += text.slice(i, stop).replace(/[^\n]/g, " ");
      i = stop;
    } else if (c === '"' || c === "'") {
      const stop = stringEnd(text, i);
      out += text.slice(i, stop);
      i = stop;
    } else {
      out += c;
      i += 1;
    }
  }
  return out;
}

/** Where the quoted string that starts at `i` ends (one past its closing quote, or the end of its line). */
function stringEnd(text, i) {
  const quote = text[i];
  let j = i + 1;
  while (j < text.length && text[j] !== quote && text[j] !== "\n") j += text[j] === "\\" ? 2 : 1;
  return Math.min(text.length, j + 1);
}

/** The index of the `}` that closes the `{` at `open`, skipping strings and nested blocks; the text's end when there is none. */
function closing(text, open) {
  let depth = 0;
  for (let i = open; i < text.length; i += 1) {
    const c = text[i];
    if (c === '"' || c === "'") i = stringEnd(text, i) - 1;
    else if (c === "{") depth += 1;
    else if (c === "}") {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return text.length;
}

/** Split at `sep` where no bracket, parenthesis or string is open. */
function splitTop(text, sep) {
  const parts = [];
  let depth = 0;
  let from = 0;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (c === "\\") i += 1;
    else if (c === '"' || c === "'") i = stringEnd(text, i) - 1;
    else if (c === "(" || c === "[") depth += 1;
    else if (c === ")" || c === "]") depth -= 1;
    else if (c === sep && depth === 0) {
      parts.push(text.slice(from, i));
      from = i + 1;
    }
  }
  parts.push(text.slice(from));
  return parts;
}

/* At-rules whose block holds style rules; every other block at-rule (@keyframes, @font-face, @page, @property) is skipped. */
const GROUPING = new Set(["media", "supports", "layer", "container", "document", "scope", "starting-style"]);

/** A nested selector against its parents: `&` replaced by each parent, or the parent and a space put before it. */
function resolveNested(selectors, parents) {
  if (!parents) return selectors;
  const out = [];
  for (const parent of parents) for (const one of selectors) out.push(one.includes("&") ? one.replaceAll("&", parent) : `${parent} ${one}`);
  return out;
}

/**
 * The style rules of a stylesheet, in order: `{ selectors, props, decls, line, at }`. `props` are the property names its own
 * declarations set, `decls` each of them with its value (`[prop, value]`), `at` the grouping at-rules around it, `line` the line its selector starts on (`line` is the text's first
 * line, for a <style> block inside a page).
 */
export function parseCss(text, { line = 1 } = {}) {
  const src = blankComments(String(text ?? ""));
  const starts = [0];
  for (let i = 0; i < src.length; i += 1) if (src[i] === "\n") starts.push(i + 1);
  const lineAt = (offset) => {
    let low = 0;
    let high = starts.length - 1;
    while (low < high) {
      const mid = (low + high + 1) >> 1;
      if (starts[mid] <= offset) low = mid;
      else high = mid - 1;
    }
    return low + line;
  };
  const rules = [];
  const walk = (from, to, parents, at) => {
    let prelude = from;
    for (let i = from; i < to; i += 1) {
      const c = src[i];
      if (c === '"' || c === "'") {
        i = stringEnd(src, i) - 1;
        continue;
      }
      if (c === ";" || c === "}") {
        prelude = i + 1;
        continue;
      }
      if (c !== "{") continue;
      const close = Math.min(closing(src, i), to);
      const head = src.slice(prelude, i);
      const startsAt = prelude + (head.length - head.trimStart().length);
      const text = head.trim();
      if (text.startsWith("@")) {
        const name = /^@([\w-]+)/.exec(text)?.[1]?.toLowerCase();
        if (GROUPING.has(name)) walk(i + 1, close, parents, [...at, text.replace(/\s+/g, " ")]);
      } else if (text) {
        const selectors = resolveNested(
          splitTop(text, ",")
            .map((one) => one.trim().replace(/\s+/g, " "))
            .filter(Boolean),
          parents,
        );
        /* The rule's own declarations: its body at its own depth, nested rules left out. */
        const props = [];
        const decls = [];
        let depth = 0;
        let piece = "";
        for (let j = i + 1; j < close; j += 1) {
          const d = src[j];
          if (d === '"' || d === "'") {
            const end = stringEnd(src, j);
            if (depth === 0) piece += src.slice(j, end);
            j = end - 1;
            continue;
          }
          if (d === "{") depth += 1;
          if (depth === 0) {
            if (d === ";") {
              const decl = /^\s*(-{0,2}[a-zA-Z][\w-]*)\s*:([\s\S]*)$/.exec(piece);
              if (decl) {
                props.push(decl[1].toLowerCase());
                decls.push([decl[1].toLowerCase(), decl[2].trim()]);
              }
              piece = "";
            } else piece += d;
          } else if (d === "}") {
            depth -= 1;
            piece = "";
          }
        }
        const last = /^\s*(-{0,2}[a-zA-Z][\w-]*)\s*:([\s\S]*)$/.exec(piece);
        if (last && !piece.includes("{")) {
          props.push(last[1].toLowerCase());
          decls.push([last[1].toLowerCase(), last[2].trim()]);
        }
        rules.push({ selectors, props, decls, line: lineAt(startsAt), at });
        walk(i + 1, close, selectors, at);
      }
      i = close;
      prelude = close + 1;
    }
  };
  walk(0, src.length, null, []);
  return rules;
}

/** A class name as written in a selector, its escapes undone (`md\:flex` is `md:flex`). */
const unescape = (name) => name.replace(/\\([0-9a-fA-F]{1,6}\s?|.)/g, (whole, one) => (/^[0-9a-fA-F]/.test(one) && one.length > 1 ? String.fromCodePoint(Number.parseInt(one, 16)) : one));
const CLASS = /\.((?:\\.|[\w-]|[^\x00-\x7f])+)/g;
const STATES = ["hover", "focus", "focus-visible", "focus-within", "active", "disabled", "checked"];

/** The compound selectors of one complex selector, split at its combinators. */
function compounds(selector) {
  const out = [];
  let depth = 0;
  let current = "";
  for (let i = 0; i < selector.length; i += 1) {
    const c = selector[i];
    if (c === "\\") {
      current += c + (selector[i + 1] ?? "");
      i += 1;
      continue;
    }
    if (c === "(" || c === "[") depth += 1;
    if (c === ")" || c === "]") depth -= 1;
    if (depth === 0 && (c === " " || c === ">" || c === "+" || c === "~")) {
      if (current) out.push(current);
      current = "";
      continue;
    }
    current += c;
  }
  if (current) out.push(current);
  return out;
}

/** A compound with whatever sits inside parentheses or brackets taken out (`:not(.x)`, `[class="y"]`). */
function topLevel(compound) {
  let depth = 0;
  let out = "";
  for (let i = 0; i < compound.length; i += 1) {
    const c = compound[i];
    if (c === "\\" && depth === 0) {
      out += c + (compound[i + 1] ?? "");
      i += 1;
      continue;
    }
    if (c === "(" || c === "[") depth += 1;
    else if (c === ")" || c === "]") depth -= 1;
    else if (depth === 0) out += c;
  }
  return out;
}

/**
 * One complex selector read: its subject (the last compound: its tag, the classes written at its top level, the states it styles),
 * `context` (the classes of the nearest compound before the subject that has any, or null) and every class it names, inside
 * :not() and :is() too.
 */
export function selectorParts(selector) {
  const all = [...new Set([...String(selector).matchAll(CLASS)].map((one) => unescape(one[1])))];
  const list = compounds(String(selector).trim());
  const last = topLevel(list.at(-1) ?? "");
  const tag = /^([a-zA-Z][\w-]*)/.exec(last)?.[1]?.toLowerCase() ?? null;
  const classes = [...last.matchAll(CLASS)].map((one) => unescape(one[1]));
  const states = STATES.filter((state) => new RegExp(`:${state}(?![\\w-])`).test(last));
  const context =
    list
      .slice(0, -1)
      .reverse()
      .map((one) => [...topLevel(one).matchAll(CLASS)].map((hit) => unescape(hit[1])))
      .find((found) => found.length > 0) ?? null;
  return { subject: { tag, classes, states }, context, classes: all };
}

/** A page's own <style> blocks, with the line each one's text starts on. */
export function styleBlocks(html) {
  const out = [];
  const text = String(html ?? "");
  for (const one of text.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)) {
    const start = one.index + one[0].indexOf(">") + 1;
    out.push({ text: one[1], line: text.slice(0, start).split("\n").length });
  }
  return out;
}

/* ------------------------------------------------------------------ where markup uses classes */

/** The class names in a class list as written, leaving out anything inside `${...}` or `{...}`, which is not read as written. */
const classList = (value) =>
  String(value ?? "")
    .replace(/\$\{[^}]*\}/g, " ")
    .replace(/\{[^}]*\}/g, " ")
    .split(/\s+/)
    .filter((one) => /^-?[_a-zA-Z][\w-]*$/.test(one));
const attrOf = (attrs, name) => {
  const hit = new RegExp(`(?:^|[\\s"'])${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, "i").exec(attrs);
  return hit ? (hit[1] ?? hit[2] ?? hit[3]) : null;
};
const literal = (text) => /^\s*(['"`])((?:\\.|(?!\1)[^\\])*)\1\s*$/.exec(text)?.[2] ?? null;

/**
 * Every place a text names classes: markup tags (in a page, or in a script's template strings), the `h(tag, { class })` helper
 * many small apps write, `className =`, `classList.add/toggle/replace(...)` and `setAttribute("class", ...)`. Each use is
 * `{ tag, classes, role, type }`; `tag` is null where the text does not say which element.
 */
export function classUses(text) {
  const src = String(text ?? "");
  const uses = [];
  for (const one of src.matchAll(/<([a-zA-Z][\w-]*)((?:\s(?:[^<>"'`$]|"[^"]*"|'[^']*'|\$\{[^}]*\})*)?)\/?>/g)) {
    const attrs = one[2] ?? "";
    uses.push({ tag: one[1].toLowerCase(), classes: classList(attrOf(attrs, "class")), role: attrOf(attrs, "role")?.toLowerCase() ?? null, type: attrOf(attrs, "type")?.toLowerCase() ?? null });
  }
  for (const one of src.matchAll(/\bh\(\s*(['"`])([a-zA-Z][\w-]*)((?:[.#][\w-]+)*)\1\s*(?:,\s*\{([^{}]*)\})?/g)) {
    const props = one[4] ?? "";
    const prop = (name) => literal(new RegExp(`(?:^|[\\s,{])['"]?${name}['"]?\\s*:\\s*((['"\`])(?:\\\\.|(?!\\2)[^\\\\])*\\2)`).exec(props)?.[1] ?? "");
    const fromTag = [...(one[3] ?? "").matchAll(/\.([\w-]+)/g)].map((hit) => hit[1]);
    uses.push({ tag: one[2].toLowerCase(), classes: [...fromTag, ...classList(prop("class") ?? prop("className"))], role: prop("role")?.toLowerCase() ?? null, type: prop("type")?.toLowerCase() ?? null });
  }
  for (const one of src.matchAll(/\.className\s*=\s*((['"`])(?:\\.|(?!\2)[^\\])*\2)/g)) uses.push({ tag: null, classes: classList(literal(one[1])), role: null, type: null });
  for (const one of src.matchAll(/\bclassList\.(?:add|toggle|replace)\(([^)]*)\)/g)) {
    const names = [...one[1].matchAll(/(['"`])((?:\\.|(?!\1)[^\\])*)\1/g)].flatMap((hit) => classList(hit[2]));
    if (names.length > 0) uses.push({ tag: null, classes: names, role: null, type: null });
  }
  for (const one of src.matchAll(/\bsetAttribute\(\s*['"]class['"]\s*,\s*((['"`])(?:\\.|(?!\2)[^\\])*\2)/g)) uses.push({ tag: null, classes: classList(literal(one[1])), role: null, type: null });
  return uses.filter((one) => one.tag !== null || one.classes.length > 0);
}

/* ------------------------------------------------------------------ the index */

/**
 * Properties that paint a box: a fill, a border or a shadow, as the page's owner reader (tool/owners/dom.js) tells a part from a
 * wrapper. A class with only layout or type rules is no part of its own.
 */
const PAINT = /^(?:background|border(?!-radius|-collapse|-spacing|-image-outset)|box-shadow$|fill$)/;

/**
 * The index from texts (see the header). `css` holds `{ file, text, line }` stylesheets (a <style> block with its first line),
 * `markup` holds `{ file, text }` pages and scripts. `builtLast` is a folder (relative) whose files are a build's output: a class
 * defined both in it and elsewhere keeps the other file as its place, since that is the file a person edits.
 */
export function cssIndex({ css = [], markup = [], builtLast = null } = {}) {
  const built = (file) => Boolean(builtLast) && (file === builtLast || file.startsWith(`${builtLast.replace(/\/+$/, "")}/`));
  const sheets = [...css].sort((a, b) => Number(built(a.file)) - Number(built(b.file)));
  const classes = {};
  const entry = (name) =>
    (classes[name] ??= { identity: false, file: null, line: null, paints: false, modifiers: [], of: [], states: [], job: null, tags: {}, roles: {}, uses: [] });
  const own = new Map();
  const compoundsSeen = [];
  const paintedCompounds = [];
  /* The classes whose own rules set a text color: a button or link drawn with color alone paints with it. */
  const colored = new Set();
  const contexts = {};
  /* Custom elements (`<price-tag>`) are parts by their tag: a rule whose subject is the tag alone. */
  const elements = {};
  for (const sheet of sheets) {
    for (const rule of parseCss(sheet.text, { line: sheet.line ?? 1 })) {
      for (const selector of rule.selectors) {
        const parts = selectorParts(selector);
        for (const name of parts.classes) {
          const one = entry(name);
          if (one.file === null) Object.assign(one, { file: sheet.file, line: rule.line });
        }
        const subject = parts.subject;
        if (subject.classes.length === 1 && subject.tag === null) {
          const name = subject.classes[0];
          if (!own.has(name)) own.set(name, { file: sheet.file, line: rule.line, paints: false, states: new Set() });
          const record = own.get(name);
          if (rule.props.some((prop) => PAINT.test(prop))) record.paints = true;
          if (subject.states.length === 0 && rule.props.includes("color")) colored.add(name);
          for (const state of subject.states) record.states.add(state);
        } else if (subject.classes.length > 1) {
          compoundsSeen.push(subject.classes);
          /* A compound that paints (`.btn.primary { background }`) paints its base: a base class whose variants carry its look. */
          if (subject.states.length === 0 && rule.props.some((prop) => PAINT.test(prop))) paintedCompounds.push(subject.classes);
        }
        if (subject.classes.length === 0 && subject.tag?.includes("-")) {
          const one = (elements[subject.tag] ??= { file: sheet.file, line: rule.line, paints: false, states: [], job: null, uses: [] });
          if (rule.props.some((prop) => PAINT.test(prop))) one.paints = true;
          for (const state of subject.states) if (!one.states.includes(state)) one.states.push(state);
        }
        if (subject.classes.length === 0 && TAG_JOB[subject.tag] && parts.context) {
          const list = (contexts[subject.tag] ??= []);
          if (!list.includes(parts.context[0])) list.push(parts.context[0]);
        }
      }
    }
  }
  /* BEM: `.btn--primary` is a switch of `.btn` even with rules of its own. */
  for (const name of [...own.keys()]) {
    const base = name.includes("--") ? name.slice(0, name.indexOf("--")) : null;
    if (base && own.has(base)) {
      own.delete(name);
      compoundsSeen.push([base, name]);
    }
  }
  for (const list of paintedCompounds) {
    const base = list.find((name) => own.has(name));
    if (base) own.get(base).paints = true;
  }
  for (const [name, record] of own) Object.assign(entry(name), { identity: true, file: record.file, line: record.line, paints: record.paints, states: [...record.states].sort() });
  /* A compound's first identity is the part; every other class in it that is no identity is its modifier. */
  for (const list of compoundsSeen) {
    const base = list.find((name) => own.has(name));
    if (!base) continue;
    for (const name of list)
      if (name !== base && !own.has(name)) {
        if (!classes[base].modifiers.includes(name)) classes[base].modifiers.push(name);
        if (!classes[name].of.includes(base)) classes[name].of.push(base);
      }
  }
  /* Where markup uses each class, and what it is drawn on. */
  const votes = {};
  for (const page of markup) {
    for (const use of classUses(page.text)) {
      const job = elementJob(use);
      const element = use.tag ? elements[use.tag] : null;
      if (element && !element.uses.includes(page.file)) element.uses.push(page.file);
      for (const name of use.classes) {
        const one = classes[name];
        if (!one) continue;
        if (!one.uses.includes(page.file)) one.uses.push(page.file);
        if (use.tag) one.tags[use.tag] = (one.tags[use.tag] ?? 0) + 1;
        if (use.role) one.roles[use.role] = (one.roles[use.role] ?? 0) + 1;
        if (job) (votes[name] ??= {})[job] = (votes[name]?.[job] ?? 0) + 1;
      }
    }
  }
  const order = Object.keys(JOB_WORDS);
  for (const [name, one] of Object.entries(classes)) {
    one.uses.sort();
    one.modifiers.sort();
    one.of.sort();
    if (!one.identity) continue;
    const counted = Object.entries(votes[name] ?? {}).sort((a, b) => b[1] - a[1] || order.indexOf(a[0]) - order.indexOf(b[0]));
    one.job = counted[0]?.[0] ?? jobOfName(name);
    /* A button or a link drawn with a text color alone (a header's Done) paints with it: its look is its color. Text color on
       anything else is type. */
    const link = (one.tags.a ?? 0) > 0 && (one.tags.a ?? 0) >= Math.max(0, ...Object.values(one.tags));
    if (!one.paints && colored.has(name) && (one.job === "button" || link)) Object.assign(one, { paints: true, text: true });
  }
  for (const [tag, one] of Object.entries(elements)) {
    one.uses.sort();
    one.states.sort();
    one.job = jobOfName(tag);
  }
  const sorted = Object.fromEntries(Object.keys(classes).sort().map((name) => [name, classes[name]]));
  return {
    css: [...new Set(css.map((one) => one.file))].sort(),
    markup: [...new Set(markup.map((one) => one.file))].sort(),
    contexts: Object.fromEntries(Object.keys(contexts).sort().map((tag) => [tag, contexts[tag].sort()])),
    classes: sorted,
    elements: Object.fromEntries(Object.keys(elements).sort().map((tag) => [tag, elements[tag]])),
  };
}

/** Every class the product's CSS names, in any selector. */
export const knownClasses = (index) => new Set(Object.keys(index?.classes ?? {}));

/**
 * The classes that draw each job: every identity whose job it is, and every identity drawn on that job's raw element (a `.tab`
 * on a `<button>` is a button the product draws), most used first, then by name.
 */
export function jobClasses(index) {
  const out = {};
  const add = (job, name) => {
    if (!(out[job] ??= []).includes(name)) out[job].push(name);
  };
  for (const [name, one] of Object.entries(index?.classes ?? {})) {
    if (!one.identity) continue;
    if (one.job) add(one.job, name);
    for (const tag of Object.keys(one.tags)) if (TAG_JOB[tag]) add(TAG_JOB[tag], name);
  }
  const uses = (name) => index.classes[name].uses.length;
  for (const job of Object.keys(out)) out[job].sort((a, b) => uses(b) - uses(a) || a.localeCompare(b));
  return out;
}

/* ------------------------------------------------------------------ the project's files */

/** Folders never read as the product: installed packages, the canvas's own folder, build caches. Hidden folders are skipped too. */
export const SKIP = new Set(["node_modules", "design-canvas", "bower_components", "coverage", "vendor"]);
const MAX_BYTES = 3_000_000;
const MAX_FILES = 4000;
/** A path inside a folder that is never the product's (see `SKIP`), or inside a hidden folder. */
const skipped = (rel) =>
  rel
    .split("/")
    .slice(0, -1)
    .some((part) => part.startsWith(".") || SKIP.has(part));

/**
 * The project's files with one of `exts`, relative and sorted: in a git checkout its tracked files and, unless `tracked`, the
 * untracked ones it does not ignore; elsewhere a walk. The canvas's folder, installed packages and hidden folders are never listed.
 */
export function projectFiles(root, exts, { tracked = false } = {}) {
  const wanted = (rel) => exts.some((ext) => rel.endsWith(ext)) && !skipped(rel);
  let listed = null;
  try {
    listed = execFileSync("git", ["ls-files", ...(tracked ? [] : ["-co", "--exclude-standard"]), "-z"], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 64 * 1024 * 1024 })
      .split("\0")
      .filter(Boolean);
  } catch {
    listed = null;
  }
  if (!listed) {
    listed = [];
    const visit = (dir, depth) => {
      if (depth > 10 || listed.length > MAX_FILES * 4) return;
      let entries;
      try {
        entries = readdirSync(path.join(root, dir), { withFileTypes: true });
      } catch {
        return;
      }
      for (const one of entries) {
        if (one.name.startsWith(".") || SKIP.has(one.name)) continue;
        const rel = dir ? `${dir}/${one.name}` : one.name;
        if (one.isDirectory()) visit(rel, depth + 1);
        else if (one.isFile()) listed.push(rel);
      }
    };
    visit("", 0);
  }
  return listed
    .filter(wanted)
    .filter((rel) => {
      try {
        return statSync(path.join(root, rel)).size <= MAX_BYTES;
      } catch {
        return false;
      }
    })
    .sort()
    .slice(0, MAX_FILES);
}

const read = (root, rel) => {
  try {
    return readFileSync(path.join(root, rel), "utf8");
  } catch {
    return null;
  }
};

/**
 * The project's stylesheets and markup, read: `{ css: [{ file, text, line }], markup: [{ file, text }] }`, the stylesheets being
 * every `.css` file and every page's <style> blocks, the markup every page and script.
 */
export function projectSources(root) {
  const css = [];
  const markup = [];
  for (const rel of projectFiles(root, [".css", ".html", ".htm", ".js", ".mjs"])) {
    const text = read(root, rel);
    if (text === null) continue;
    if (rel.endsWith(".css")) css.push({ file: rel, text, line: 1 });
    else {
      if (/\.html?$/.test(rel)) for (const block of styleBlocks(text)) css.push({ file: rel, text: block.text, line: block.line });
      markup.push({ file: rel, text });
    }
  }
  return { css, markup };
}

/** The project's CSS class index (see the header). `builtLast` as `cssIndex` takes it. */
export function readCssIndex(root, { builtLast = null } = {}) {
  return cssIndex({ ...projectSources(root), builtLast });
}

/** The product's stylesheets as text, every .css file and every page's <style> blocks, for a browser that judges markup. */
export function productCss(root) {
  return projectSources(root).css.map(({ file, text }) => ({ file, text }));
}
