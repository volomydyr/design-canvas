/**
 * design-canvas — raw controls: a job done with no part at all, per platform.
 *
 *   RAW_CONTROLS            { web, "react-native", swiftui, uikit, compose, flutter }: each a table { name: job }
 *   rawTableFor(platform, adapter) -> { <language>: { name: job } }
 *   languageOf(file)        "jsx" | "markup" | "swift" | "kotlin" | "dart" | null
 *   countRaw(text, table, language) -> { name: count }
 *   codeOf(text)            a C-family source with its comments and string contents blanked, lines kept
 *
 * A raw control is the platform's own control drawn where the project has a part for that job: a `<button>` on the web, a
 * `<Pressable>` in React Native, a SwiftUI `Button(`, a Compose `Button(`, a Flutter `ElevatedButton(`. The component index
 * counts them per file (`components.mjs` `raw`), and the look-alikes and hard-coded copies read them by job. Jobs are the
 * names of `components.mjs`'s `KINDS`. One name means one job on every platform, so a table can be merged with another.
 *
 * The web table is exactly the raw tags the index counted before platforms existed, in the same order, so a web project's
 * index does not change.
 *
 * React Native's pressables (`Pressable`, `Touchable*`) wrap anything a finger can press: a row, a card, a photo, a backdrop. One
 * is a hand-drawn button only when its children are a single text label (`<Pressable><Text>Save</Text></Pressable>`, the label
 * part any name ending in Text, spans of Text inside it allowed); every other use is the screen's own layout, not a copy.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { stripComments } from "../component-exports.mjs";

export const RAW_CONTROLS = {
  /* KINDS order (button, dialog, text field, select, table), then textarea: the order the index wrote them in. */
  web: { button: "button", dialog: "dialog", input: "text field", select: "select", table: "table", textarea: "text field" },
  "react-native": {
    Pressable: "button",
    TouchableOpacity: "button",
    TouchableHighlight: "button",
    TouchableWithoutFeedback: "button",
    TextInput: "text field",
    Switch: "toggle",
    Modal: "dialog",
  },
  /* A name starting with a dot is a view modifier (`.sheet(isPresented:)`), counted wherever it is applied. */
  swiftui: {
    Button: "button",
    TextField: "text field",
    SecureField: "text field",
    Picker: "select",
    Toggle: "toggle",
    Menu: "menu",
    ".sheet": "sheet",
    ".fullScreenCover": "sheet",
    ".alert": "dialog",
    ".confirmationDialog": "dialog",
    Table: "table",
    List: "table",
  },
  uikit: { UIButton: "button", UITextField: "text field", UISwitch: "toggle", UIAlertController: "dialog", UITableView: "table" },
  compose: {
    Button: "button",
    TextButton: "button",
    OutlinedButton: "button",
    ElevatedButton: "button",
    FilledTonalButton: "button",
    TextField: "text field",
    OutlinedTextField: "text field",
    BasicTextField: "text field",
    Switch: "toggle",
    Checkbox: "toggle",
    AlertDialog: "dialog",
    ModalBottomSheet: "sheet",
    DropdownMenu: "menu",
    ExposedDropdownMenuBox: "select",
  },
  flutter: {
    ElevatedButton: "button",
    TextButton: "button",
    OutlinedButton: "button",
    FilledButton: "button",
    CupertinoButton: "button",
    TextField: "text field",
    TextFormField: "text field",
    CupertinoTextField: "text field",
    Switch: "toggle",
    Checkbox: "toggle",
    CupertinoSwitch: "toggle",
    AlertDialog: "dialog",
    SimpleDialog: "dialog",
    CupertinoAlertDialog: "dialog",
    showModalBottomSheet: "sheet",
    DropdownButton: "select",
    PopupMenuButton: "menu",
    DataTable: "table",
  },
};

/** The jobs a table may name: `components.mjs` `KINDS`. `field` is the registry's short word for a text field. */
const JOBS = ["button", "menu", "dialog", "sheet", "pill or badge", "text field", "select", "tabs", "card", "toggle", "tooltip", "table"];
const JOB_WORDS = { field: "text field" };

/** The tables each platform reads, by language. Web markup (`.vue`, `.svelte`, Angular templates) reads the web tags. */
const PLATFORM_TABLES = {
  web: () => ({ jsx: RAW_CONTROLS.web, markup: RAW_CONTROLS.web }),
  /* A web tag in a React Native file still counts, as it did before the platform had a table. */
  "react-native": () => ({ jsx: { ...RAW_CONTROLS.web, ...RAW_CONTROLS["react-native"] } }),
  ios: () => ({ swift: { ...RAW_CONTROLS.swiftui, ...RAW_CONTROLS.uikit } }),
  android: () => ({ kotlin: RAW_CONTROLS.compose }),
  flutter: () => ({ dart: RAW_CONTROLS.flutter }),
};

/**
 * The raw-control table of a platform, by language. An adapter's `rawControls` (`{ job: [names] }`, the registry's shape)
 * replaces the platform's table for every language it reads. An unknown or missing platform reads today's web table.
 */
export function rawTableFor(platform, adapter = null) {
  const tables = (PLATFORM_TABLES[platform] ?? PLATFORM_TABLES.web)();
  const own = adapter?.rawControls;
  if (!own) return tables;
  const table = {};
  for (const [word, names] of Object.entries(own)) {
    const job = JOB_WORDS[word] ?? word;
    if (!JOBS.includes(job)) throw new Error(`raw-controls: the adapter's rawControls names "${word}", which is no job (${JOBS.join(", ")})`);
    for (const name of names) table[name] = job;
  }
  return Object.fromEntries(Object.keys(tables).map((language) => [language, table]));
}

/** The language a file's raw controls are read in, by its name; null when no table reads it. */
export function languageOf(file) {
  const name = String(file);
  if (/\.(tsx|jsx)$/.test(name)) return "jsx";
  if (/\.(vue|svelte)$/.test(name) || /\.component\.html$/.test(name)) return "markup";
  if (name.endsWith(".swift")) return "swift";
  if (/\.kts?$/.test(name)) return "kotlin";
  if (name.endsWith(".dart")) return "dart";
  return null;
}

/**
 * Swift, Kotlin or Dart text with every comment and every string's contents blanked, line breaks kept, so a control named
 * in a comment or in copy is never counted. Block comments nest (all three languages allow it); `"""` and `'''` strings span
 * lines; a backslash escapes one character.
 */
export function codeOf(text) {
  const src = String(text ?? "");
  const n = src.length;
  let out = "";
  const blank = (from, to) => src.slice(from, to).replace(/[^\n]/g, " ");
  let i = 0;
  while (i < n) {
    const c = src[i];
    if (c === "/" && src[i + 1] === "/") {
      let end = i;
      while (end < n && src[end] !== "\n") end += 1;
      out += blank(i, end);
      i = end;
    } else if (c === "/" && src[i + 1] === "*") {
      let depth = 0;
      let end = i;
      while (end < n) {
        if (src[end] === "/" && src[end + 1] === "*") {
          depth += 1;
          end += 2;
        } else if (src[end] === "*" && src[end + 1] === "/") {
          depth -= 1;
          end += 2;
          if (depth === 0) break;
        } else end += 1;
      }
      out += blank(i, end);
      i = end;
    } else if (c === '"' || c === "'") {
      const triple = src.startsWith(c.repeat(3), i);
      const quote = triple ? c.repeat(3) : c;
      const open = i + quote.length;
      let end = open;
      while (end < n && !src.startsWith(quote, end) && (triple || src[end] !== "\n")) end += src[end] === "\\" ? 2 : 1;
      end = Math.min(end, n);
      const closed = src.startsWith(quote, end);
      out += quote + blank(open, end) + (closed ? quote : "");
      i = closed ? end + quote.length : end;
    } else {
      out += c;
      i += 1;
    }
  }
  return out;
}

/* A declaration of the name (a project's own `fun Button(`, `struct Button`) is a part, not a use of the platform's control. */
const DECLARED = String.raw`(?<!\b(?:func|fun|struct|class|enum|protocol|extension|typealias|actor|object|interface|mixin|typedef)\s+)`;
const escape = (name) => name.replace(/[.$]/g, (one) => `\\${one}`);
/**
 * Dart's static helpers on a control's class, which build a value for it and are no control (`ElevatedButton.styleFrom(`, used
 * inside an ElevatedButton's own `style:`); a named constructor (`ElevatedButton.icon(`) is still one.
 */
const DART_HELPERS = "(?!styleFrom\\b)";

/** The React Native names that count as a button only around a single text label. */
export const LABEL_ONLY = new Set(["Pressable", "TouchableOpacity", "TouchableHighlight", "TouchableWithoutFeedback"]);
/** A text part: React Native's own Text, or a project's (`ThemedText`, `Typography.Text`). */
const TEXT_TAG = /^(?:[\w$]+\.)*(?:Text|[A-Z][\w$]*Text)$/;

/**
 * The end of a JSX opening tag that starts at `from` (its `<`): `{ end, closed }`, `end` the index after its `>`, `closed` true
 * for `/>`. Quoted props and `{...}` expressions are skipped whole, so a `>` inside one does not end the tag. Null when it never ends.
 */
function openingTag(src, from) {
  let depth = 0;
  let quote = null;
  for (let at = from + 1; at < src.length; at += 1) {
    const c = src[at];
    if (quote) {
      if (c === "\\") at += 1;
      else if (c === quote) quote = null;
      continue;
    }
    if (c === '"' || c === "'" || c === "`") quote = c;
    else if (c === "{") depth += 1;
    else if (c === "}") depth -= 1;
    else if (depth === 0 && c === ">") return { end: at + 1, closed: src[at - 1] === "/" };
  }
  return null;
}

/** The children of the element whose opening tag ends at `end`, up to its own closing tag (same-name tags inside counted). */
function childrenOf(src, name, end) {
  const tag = new RegExp(`<(/?)${escape(name)}(?=[\\s/>])`, "g");
  tag.lastIndex = end;
  let depth = 1;
  for (let found = tag.exec(src); found; found = tag.exec(src)) {
    if (found[1] === "/") {
      depth -= 1;
      if (depth === 0) return src.slice(end, found.index);
      continue;
    }
    const opened = openingTag(src, found.index);
    if (opened && !opened.closed) depth += 1;
  }
  return null;
}

/** Is this JSX (an element's children) one text part and nothing else, holding only words, expressions and more text parts? */
function singleLabel(children) {
  const text = children.trim();
  const head = /^<((?:[\w$]+\.)*[\w$]+)(?=[\s/>])/.exec(text);
  if (!head || !TEXT_TAG.test(head[1])) return false;
  const opened = openingTag(text, 0);
  if (!opened) return false;
  if (opened.closed) return text.slice(opened.end).trim() === "";
  const inner = childrenOf(text, head[1], opened.end);
  if (inner === null) return false;
  const close = `</${head[1]}>`;
  const rest = text.slice(opened.end + inner.length);
  if (!rest.startsWith(close) || rest.slice(close.length).trim() !== "") return false;
  /* Inside the label: words, expressions and spans of text, never another element (an icon beside the words makes it a row). */
  for (const [, inside] of inner.matchAll(/<\/?((?:[\w$]+\.)*[\w$]+)/g)) if (!TEXT_TAG.test(inside)) return false;
  return true;
}

/** How many of `name`'s elements in `src` (comments taken out) wrap a single text label. */
function labelCount(src, name) {
  let count = 0;
  const tag = new RegExp(`<${escape(name)}(?=[\\s/>])`, "g");
  for (let found = tag.exec(src); found; found = tag.exec(src)) {
    const opened = openingTag(src, found.index);
    if (!opened || opened.closed) continue;
    const children = childrenOf(src, name, opened.end);
    if (children !== null && singleLabel(children)) count += 1;
  }
  return count;
}

/**
 * How often each control of `table` is drawn in one file's text, in table order, counts above zero only. `jsx` and `markup`
 * read tags exactly as the index always has (`<name` then a space, `/` or `>`, comments taken out); the native languages read
 * calls: `Name(`, a named constructor `Name.icon(`, a Swift trailing closure `Name {`, or a modifier `.sheet(`, never a member
 * of something else (`theme.Button(`), a declaration, a type (`Button<Text>`), a comment or a string.
 */
export function countRaw(text, table, language) {
  const out = {};
  if (!table) return out;
  const tags = language === "jsx" || language === "markup";
  const src = tags ? stripComments(text) : codeOf(text);
  const opens = language === "swift" ? "[({]" : "\\(";
  for (const name of Object.keys(table)) {
    if (language === "jsx" && LABEL_ONLY.has(name)) {
      const count = labelCount(src, name);
      if (count > 0) out[name] = count;
      continue;
    }
    let pattern;
    if (tags) pattern = new RegExp(`<${escape(name)}(?=[\\s/>])`, "g");
    else if (name.startsWith(".")) pattern = new RegExp(`${escape(name)}\\s*\\(`, "g");
    else pattern = new RegExp(`${DECLARED}(?<![\\w$.])${escape(name)}(?:\\.${language === "dart" ? DART_HELPERS : ""}[a-z]\\w*)?\\s*(?:<[^<>()]*>)?\\s*${opens}`, "g");
    const count = (src.match(pattern) ?? []).length;
    if (count > 0) out[name] = count;
  }
  return out;
}
