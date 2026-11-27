/**
 * design-canvas — the Kotlin reader: the parts an Android project has (Jetpack Compose composables and View subclasses), what
 * each caller hands them, the raw Material controls, the previews and the app's theme. The component index (`components.mjs`)
 * takes it through the Android adapter's `sourceIndex`; the adapter's Design System registry (`System.kt`) is written from it.
 *
 *   kotlinIndex(root, ctx) -> { components, raw, files, folders, enums, themes }   the adapter `sourceIndex` contract
 *   readKotlin(text)       -> { package, imports, enums, functions, parts, themes, classes }   one file, no project around it
 *   kotlinFiles(root)      -> { files, folders }   the app's own Kotlin files
 *   valueOf(text)          what an argument is: a string, a number, a switch, a dp or sp size, an enum constant, a lambda,
 *                          null, or an expression
 *   kotlinString(value)    a Kotlin string literal of a value
 *
 * Parts: a public or internal top-level `@Composable fun Name(` with a capitalized name, or a class whose supertypes reach an
 * Android View (`View`, `TextView`, `MaterialButton`, a project class that is one, ...). A whole screen (`TripsScreen`,
 * `SettingsActivity`, `MainApp`, a navigation host), the app's theme (`TripsTheme`), a preview, a composable with a receiver
 * (`RowScope.Chip`, callable only inside its scope) and an Activity or Fragment are never one. A private composable is its file's
 * own (`local`) and is not exported.
 *
 * Variant props: a parameter typed with an enum class the project declares (its constants), or a sealed type whose cases are
 * objects; Bool parameters are switches. Each parameter keeps its type and the text of its default.
 *
 * Uses: every call `Name(...)`, or `Name { ... }` with a trailing lambda, outside comments, strings, declarations and member
 * access (`theme.Name(` is something else), and every `<com.example.Name` in a layout XML file under `res/`. Each site keeps its
 * arguments (named or by position) with what they are (`valueOf`), its trailing lambda's text, the top-level function or class it
 * is written in (`in`), and whether that is a preview (`@Preview`, or an annotation whose name ends in Preview).
 *
 * Read with no compiler: the text with comments and string contents blanked (`codeOf`) gives the structure, the text itself the
 * values. A `@Composable` call written through an alias import is not followed.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { codeOf, countRaw, rawTableFor } from "./raw-controls.mjs";

/** Folders never read: build output, dependencies, the canvas, editor and Gradle state. */
const SKIP = new Set(["build", ".gradle", ".git", ".idea", ".cxx", ".kotlin", "node_modules", "design-canvas", "generated", "intermediates"]);
/** A test source set's folder (`test`, `androidTest`, `testDebug`, `testFixtures`): its calls are never the app's. */
const TEST_DIR = /^(?:test|androidTest|testFixtures|unitTest|screenshotTest)(?:[A-Z]\w*)?$/;
/** The canvas's own files inside the app's debug source set. */
const CANVAS_PACKAGE_DIR = "designcanvas";

/** Declaration modifiers that may stand between a function's annotations and `fun`. */
const MODIFIERS = new Set(["public", "internal", "private", "protected", "inline", "override", "actual", "expect", "suspend", "open", "final", "abstract", "operator", "infix", "tailrec", "external"]);
/** A whole screen, a host or an app: drawn by navigation, never a part of the Design System. */
export const SCREEN_NAME = /(?:Screen|Page|Route|Destination|Activity|Fragment|NavHost|NavGraph|Navigation|Scaffold|Content|App)$|^(?:Main|Root|Home)$/;
/** The app's theme composable: what the Design System's cells are drawn inside. */
export const THEME_NAME = /Theme$/;
/** Android's own views a project's View part may extend. */
const VIEW_BASES = new Set([
  "View",
  "ViewGroup",
  "TextView",
  "Button",
  "ImageButton",
  "EditText",
  "ImageView",
  "CheckBox",
  "Switch",
  "RadioButton",
  "ToggleButton",
  "ProgressBar",
  "SeekBar",
  "Spinner",
  "FrameLayout",
  "LinearLayout",
  "RelativeLayout",
  "ConstraintLayout",
  "CardView",
  "MaterialButton",
  "MaterialCardView",
  "MaterialTextView",
  "MaterialSwitch",
  "MaterialCheckBox",
  "MaterialToolbar",
  "Chip",
  "ChipGroup",
  "TextInputLayout",
  "TextInputEditText",
  "AppCompatButton",
  "AppCompatTextView",
  "AppCompatEditText",
  "AppCompatImageView",
  "AppCompatImageButton",
  "AppCompatCheckBox",
  "SwitchCompat",
  "FloatingActionButton",
  "ExtendedFloatingActionButton",
  "ShapeableImageView",
]);
/** A base name that is a View by its name, for the libraries the table above does not list. */
const VIEW_SUFFIX = /(?:View|Button|Layout|TextView|EditText|Switch|CheckBox|Card)$/;
/** Never a View part, whatever it extends. */
const NOT_A_PART = /(?:Activity|Fragment|Adapter|ViewHolder|ViewModel|Service|Receiver|Provider|Application|Dialog|DialogFragment)$/;

/** Kotlin's hard keywords, which cannot name a package segment or a value. */
export const KEYWORDS = new Set(["as", "break", "class", "continue", "do", "else", "false", "for", "fun", "if", "in", "interface", "is", "null", "object", "package", "return", "super", "this", "throw", "true", "try", "typealias", "typeof", "val", "var", "when", "while"]);

/* ------------------------------------------------------------------ text */

const OPEN = { "(": ")", "{": "}", "[": "]" };
const CLOSE = new Set([")", "}", "]"]);

/** The index of the bracket closing the one at `open` in blanked code ((), {}, []), or -1. */
export function matchClose(code, open) {
  const stack = [];
  for (let at = open; at < code.length; at += 1) {
    const c = code[at];
    if (OPEN[c]) stack.push(OPEN[c]);
    else if (CLOSE.has(c)) {
      if (stack.pop() !== c) return -1;
      if (stack.length === 0) return at;
    }
  }
  return -1;
}

/** The index of the bracket opening the one closing at `close`, walking back, or -1. */
function matchOpen(code, close) {
  const pairs = { ")": "(", "}": "{", "]": "[" };
  const stack = [];
  for (let at = close; at >= 0; at -= 1) {
    const c = code[at];
    if (pairs[c]) stack.push(pairs[c]);
    else if (OPEN[c]) {
      if (stack.pop() !== c) return -1;
      if (stack.length === 0) return at;
    }
  }
  return -1;
}

/**
 * The ranges of a list's items, split at its top-level commas (`from` just inside the opening bracket, `to` at the closing one):
 * brackets and a type's angle brackets (`Map<String, Int>`) nest; a lambda's arrow is no bracket.
 */
export function splitTop(code, from, to) {
  const out = [];
  let depth = 0;
  let angle = 0;
  let start = from;
  for (let at = from; at < to; at += 1) {
    const c = code[at];
    if (OPEN[c]) depth += 1;
    else if (CLOSE.has(c)) depth -= 1;
    else if (c === "<" && /[\w?)]/.test(code[at - 1] ?? "") && /[\w*(@\s]/.test(code[at + 1] ?? "")) angle += 1;
    else if (c === ">" && angle > 0 && code[at - 1] !== "-") angle -= 1;
    else if (c === "," && depth === 0 && angle === 0) {
      out.push([start, at]);
      start = at + 1;
    }
  }
  if (code.slice(start, to).trim() !== "") out.push([start, to]);
  return out;
}

/** The text of a Kotlin string literal's body, its escapes read. */
function unescape(body) {
  return body.replace(/\\(u[0-9a-fA-F]{4}|.)/g, (_, one) => {
    if (one[0] === "u" && one.length === 5) return String.fromCharCode(parseInt(one.slice(1), 16));
    return { n: "\n", t: "\t", r: "\r", b: "\b", "\\": "\\", '"': '"', "'": "'", $: "$" }[one] ?? one;
  });
}

/** A value as a Kotlin string literal. */
export const kotlinString = (value) =>
  `"${String(value).replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\$/g, "\\$").replace(/\n/g, "\\n").replace(/\t/g, "\\t").replace(/\r/g, "\\r")}"`;

/**
 * What an argument is, from its text: `{ kind: "string", value }` (no template in it), `number` (`int`, `long`, `float`, `double`
 * as `type`), `bool`, `null`, `unit` (`12.dp`, `14.sp`), `case` (`ButtonVariant.Primary`: `type` as written, `value`), `lambda`
 * (`params`: how many it names, `text`), or `expr`.
 */
export function valueOf(text) {
  const t = String(text ?? "").trim();
  if (/^"(?:[^"\\$]|\\.)*"$/.test(t)) return { kind: "string", value: unescape(t.slice(1, -1)) };
  if (/^"""[\s\S]*"""$/.test(t) && !t.includes("$")) return { kind: "string", value: t.slice(3, -3) };
  if (t === "true" || t === "false") return { kind: "bool", value: t === "true" };
  if (t === "null") return { kind: "null" };
  let m;
  if ((m = /^(-?\d[\d_]*)([lL])?$/.exec(t))) return { kind: "number", type: m[2] ? "long" : "int", value: Number(m[1].replace(/_/g, "")) };
  if ((m = /^(-?(?:\d[\d_]*\.\d+|\d[\d_]*|\.\d+)(?:[eE][+-]?\d+)?)[fF]$/.exec(t))) return { kind: "number", type: "float", value: Number(m[1].replace(/_/g, "")) };
  if ((m = /^(-?(?:\d[\d_]*\.\d+|\.\d+)(?:[eE][+-]?\d+)?)$/.exec(t))) return { kind: "number", type: "double", value: Number(m[1].replace(/_/g, "")) };
  if ((m = /^(-?\d+(?:\.\d+)?)\.(dp|sp)$/.exec(t))) return { kind: "unit", unit: m[2], value: Number(m[1]) };
  if (t.startsWith("{") && t.endsWith("}") && matchClose(codeOf(t), 0) === t.length - 1) {
    const head = /^\{\s*((?:[A-Za-z_]\w*|_)(?:\s*:\s*[^,>-]+)?(?:\s*,\s*(?:[A-Za-z_]\w*|_)(?:\s*:\s*[^,>-]+)?)*)\s*->/.exec(t);
    return { kind: "lambda", params: head ? head[1].split(",").length : 0, text: t };
  }
  if ((m = /^((?:[a-z_]\w*\.)*[A-Z]\w*(?:\.[A-Z]\w*)*)\.([A-Za-z_]\w*)$/.exec(t))) return { kind: "case", type: m[1], value: m[2] };
  return { kind: "expr" };
}

/** Values a cell can write as they are. */
const LITERAL_KINDS = new Set(["string", "number", "bool", "null", "unit", "case"]);
export const isLiteral = (value) => Boolean(value) && LITERAL_KINDS.has(value.kind);

/** The brace depth before each index of blanked code (0 at the top level of the file). */
function depthsOf(code) {
  const depth = new Int32Array(code.length + 1);
  let d = 0;
  for (let at = 0; at < code.length; at += 1) {
    depth[at] = d;
    if (code[at] === "{") d += 1;
    else if (code[at] === "}") d = Math.max(0, d - 1);
  }
  depth[code.length] = d;
  return depth;
}

/** The annotations and modifiers written right before index `at` (a `fun` or `class` keyword), nearest last. */
function headerBefore(code, at) {
  const annotations = [];
  const modifiers = [];
  let i = at;
  for (let guard = 0; guard < 40; guard += 1) {
    let j = i;
    while (j > 0 && /\s/.test(code[j - 1])) j -= 1;
    if (j === 0) break;
    if (code[j - 1] === ")") {
      const open = matchOpen(code, j - 1);
      if (open < 0) break;
      const head = /@([A-Za-z_][\w.]*)\s*$/.exec(code.slice(Math.max(0, open - 120), open));
      if (!head) break;
      annotations.push(head[1].split(".").pop());
      i = open - head[0].length;
      continue;
    }
    const word = /@?([A-Za-z_][\w.]*)$/.exec(code.slice(Math.max(0, j - 120), j));
    if (!word) break;
    if (word[0].startsWith("@")) {
      annotations.push(word[1].split(".").pop());
      i = j - word[0].length;
      continue;
    }
    if (MODIFIERS.has(word[1])) {
      modifiers.push(word[1]);
      i = j - word[1].length;
      continue;
    }
    break;
  }
  return { annotations, modifiers };
}

const isPreview = (annotations) => annotations.some((one) => /Preview\w*$/.test(one) && one !== "PreviewParameter");

/** One parameter declaration: `{ name, type, default }`, `default` the text after `=` or null; null when it is no parameter. */
function paramOf(code, src, from, to) {
  const text = code.slice(from, to);
  const head = /^\s*(?:@[\w.]+(?:\([^)]*\))?\s*)*(?:(?:vararg|crossinline|noinline|val|var|private|internal|public|protected|override|open)\s+)*([A-Za-z_]\w*)\s*:/.exec(text);
  if (!head) return null;
  let eq = -1;
  let depth = 0;
  for (let at = head[0].length; at < text.length; at += 1) {
    const c = text[at];
    if (OPEN[c]) depth += 1;
    else if (CLOSE.has(c)) depth -= 1;
    else if (c === "=" && depth === 0 && !/[=!<>]/.test(text[at - 1]) && text[at + 1] !== "=" && text[at + 1] !== ">") {
      eq = at;
      break;
    }
  }
  const typeEnd = eq === -1 ? text.length : eq;
  const type = src.slice(from + head[0].length, from + typeEnd).replace(/\s+/g, " ").trim();
  const value = eq === -1 ? null : src.slice(from + eq + 1, to).trim();
  return { name: head[1], type, default: value };
}

/** The parameters of a list whose `(` is at `open` and `)` at `close`. */
function paramsOf(code, src, open, close) {
  return splitTop(code, open + 1, close)
    .map(([from, to]) => paramOf(code, src, from, to))
    .filter(Boolean);
}

/** The arguments of a call whose `(` is at `open` and `)` at `close`: `[{ label, text, value }]`, `label` null by position. */
function argsOf(code, src, open, close) {
  return splitTop(code, open + 1, close).map(([from, to]) => {
    const named = /^\s*([A-Za-z_]\w*)\s*=(?!=)/.exec(code.slice(from, to));
    const start = named ? from + named[0].length : from;
    const text = src.slice(start, to).trim();
    return { label: named ? named[1] : null, text, value: valueOf(text) };
  });
}

/** The first sentence of the KDoc comment right above a declaration line. */
function docAbove(src, line) {
  const lines = src.split("\n");
  let at = line - 2;
  while (at >= 0 && /^\s*@/.test(lines[at])) at -= 1;
  if (at < 0 || !/\*\/\s*$/.test(lines[at])) return null;
  const said = [];
  for (; at >= 0; at -= 1) {
    const one = lines[at].trim();
    said.unshift(one.replace(/^\/\*\*?/, "").replace(/\*\/$/, "").replace(/^\*\s?/, "").trim());
    if (one.startsWith("/**")) break;
    if (one.startsWith("/*")) return null;
  }
  const text = said.filter((one) => one && !one.startsWith("@")).join(" ").trim();
  if (!text) return null;
  const sentence = /^[\s\S]*?[.!?](?=\s|$)/.exec(text);
  return (sentence ? sentence[0] : text).trim();
}

/* ------------------------------------------------------------------ one file */

/**
 * One Kotlin file read alone: `{ package, imports, enums, functions, parts, themes, classes, src, code }`.
 *
 *   enums      { <Name>: [constant] } the enum classes it declares, and its sealed types whose cases are objects
 *   functions  every top-level function: `{ name, open, close, line, preview, composable, local, receiver, params, annotations }`,
 *              `open`/`close` the range of its body (or of its expression)
 *   parts      the composables and View classes that can be parts (see the header): `{ name, kind: "composable" | "view", line,
 *              local, params, base?, open, close }`; a View class whose base is another project class is kept with `base` for
 *              kotlinIndex to settle
 *   themes     the theme composables: `{ name, params }`
 *   classes    every top-level class or object: `{ name, open, close }`
 */
export function readKotlin(text) {
  const src = String(text ?? "");
  const code = codeOf(src);
  const depth = depthsOf(code);
  const lineOf = (at) => src.slice(0, at).split("\n").length;
  const pkg = /^\s*package\s+([\w.]+)/m.exec(code)?.[1] ?? "";
  const imports = [...code.matchAll(/^\s*import\s+([\w.]+)(?:\s+as\s+(\w+))?/gm)].map((m) => ({ path: m[1], alias: m[2] ?? null }));

  const enums = {};
  for (const m of code.matchAll(/\benum\s+class\s+([A-Z]\w*)[^{]*\{/g)) {
    const open = m.index + m[0].length - 1;
    const close = matchClose(code, open);
    if (close < 0) continue;
    const body = code.slice(open + 1, close);
    const end = body.indexOf(";");
    const list = end === -1 ? body : body.slice(0, end);
    const constants = [];
    let d = 0;
    let start = 0;
    const take = (piece) => {
      const name = /^\s*(?:@[\w.]+(?:\([^)]*\))?\s*)*([A-Za-z_]\w*)/.exec(piece)?.[1];
      if (name) constants.push(name);
    };
    for (let at = 0; at < list.length; at += 1) {
      if (OPEN[list[at]]) d += 1;
      else if (CLOSE.has(list[at])) d -= 1;
      else if (list[at] === "," && d === 0) {
        take(list.slice(start, at));
        start = at + 1;
      }
    }
    take(list.slice(start));
    enums[m[1]] = constants;
  }
  for (const m of code.matchAll(/\bsealed\s+(?:class|interface)\s+([A-Z]\w*)/g)) {
    const cases = [...code.matchAll(new RegExp(`\\b(?:data\\s+)?object\\s+([A-Z]\\w*)\\s*:\\s*${m[1]}\\b`, "g"))].map((one) => one[1]);
    if (cases.length > 0) enums[m[1]] = cases;
  }

  const classes = [];
  const views = [];
  for (const m of code.matchAll(/\b(class|object|interface)\s+([A-Z]\w*)/g)) {
    if (depth[m.index] !== 0) continue;
    let at = m.index + m[0].length;
    const skip = () => {
      while (at < code.length && /\s/.test(code[at])) at += 1;
    };
    skip();
    if (code[at] === "<") {
      let d = 0;
      for (; at < code.length; at += 1) {
        if (code[at] === "<") d += 1;
        else if (code[at] === ">" && code[at - 1] !== "-") {
          d -= 1;
          if (d === 0) {
            at += 1;
            break;
          }
        }
      }
      skip();
    }
    /* A primary constructor: its annotations and modifiers, `constructor`, then its parameters. */
    const ctor = /^(?:@[\w.]+(?:\([^)]*\))?\s*|(?:private|internal|public|protected)\s+)*(?:constructor\s*)?(?=\()/.exec(code.slice(at));
    let params = [];
    let ctorOpen = -1;
    if (ctor) {
      ctorOpen = at + ctor[0].length;
      const close = matchClose(code, ctorOpen);
      if (close < 0) continue;
      params = paramsOf(code, src, ctorOpen, close);
      at = close + 1;
      skip();
    }
    const bases = [];
    if (code[at] === ":") {
      let end = at + 1;
      let d = 0;
      for (; end < code.length; end += 1) {
        const c = code[end];
        if (OPEN[c] && c !== "{") d += 1;
        else if (CLOSE.has(c) && c !== "}") d -= 1;
        else if ((c === "{" || c === "\n") && d === 0 && !/[,:]\s*$/.test(code.slice(at, end))) break;
      }
      for (const [from, to] of splitTop(code, at + 1, end)) {
        const name = /^\s*([\w.]+)/.exec(code.slice(from, to))?.[1];
        if (name) bases.push(name.split(".").pop());
      }
      at = end;
      skip();
    }
    const open = code[at] === "{" ? at : -1;
    const close = open === -1 ? at : matchClose(code, open);
    classes.push({ name: m[2], kind: m[1], open: open === -1 ? m.index : open, close: close < 0 ? code.length : close });
    if (m[1] !== "class" || NOT_A_PART.test(m[2]) || bases.length === 0 || /\b(?:enum|annotation|data|value)\s+$/.test(code.slice(Math.max(0, m.index - 20), m.index))) continue;
    const { modifiers } = headerBefore(code, m.index);
    const ownBases = bases.filter((one) => VIEW_BASES.has(one) || (VIEW_SUFFIX.test(one) && !/^[a-z]/.test(one)));
    views.push({
      name: m[2],
      kind: ownBases.some((one) => VIEW_BASES.has(one)) ? "view" : null,
      base: bases[0] ?? null,
      bases,
      line: lineOf(m.index),
      local: modifiers.includes("private"),
      abstract: modifiers.includes("abstract") || modifiers.includes("sealed"),
      params,
      open: open === -1 ? m.index : open,
      close: close < 0 ? code.length : close,
    });
  }

  const functions = [];
  for (const m of code.matchAll(/\bfun\s+(?:<[^>]*>\s*)?(?:([\w.]+(?:<[^>]*>)?\??)\.)?([A-Za-z_]\w*)\s*\(/g)) {
    if (depth[m.index] !== 0) continue;
    const open = m.index + m[0].length - 1;
    const close = matchClose(code, open);
    if (close < 0) continue;
    const { annotations, modifiers } = headerBefore(code, m.index);
    let at = close + 1;
    /* The return type, then the body: a block or an expression. */
    const rest = /^\s*(?::\s*[^={\n]+)?\s*/.exec(code.slice(at))[0];
    at += rest.length;
    let bodyOpen = at;
    let bodyClose = at;
    if (code[at] === "{") bodyClose = matchClose(code, at);
    else if (code[at] === "=") {
      bodyOpen = at + 1;
      let end = bodyOpen;
      let d = 0;
      for (; end < code.length; end += 1) {
        const c = code[end];
        if (OPEN[c]) d += 1;
        else if (CLOSE.has(c)) {
          if (d === 0) break;
          d -= 1;
        } else if (c === "\n" && d === 0 && !/[.,=(+\-*/&|?:]\s*$/.test(code.slice(bodyOpen, end)) && !/^\s*[.?]/.test(code.slice(end + 1))) break;
      }
      bodyClose = end;
    }
    if (bodyClose < 0) bodyClose = code.length;
    functions.push({
      name: m[2],
      receiver: m[1] ?? null,
      line: lineOf(m.index),
      start: m.index,
      open: bodyOpen,
      close: bodyClose,
      annotations,
      composable: annotations.includes("Composable"),
      preview: isPreview(annotations),
      local: modifiers.includes("private"),
      params: paramsOf(code, src, open, close),
    });
  }

  const parts = [];
  const themes = [];
  for (const fn of functions) {
    if (!fn.composable || fn.preview || !/^[A-Z]/.test(fn.name)) continue;
    if (THEME_NAME.test(fn.name)) {
      themes.push({ name: fn.name, params: fn.params, local: fn.local });
      continue;
    }
    if (fn.receiver || SCREEN_NAME.test(fn.name)) continue;
    parts.push({ name: fn.name, kind: "composable", line: fn.line, local: fn.local, params: fn.params, open: fn.open, close: fn.close });
  }
  for (const view of views) if (!view.abstract) parts.push({ ...view, params: view.params });
  return { package: pkg, imports, enums, functions, parts, themes, classes, src, code };
}

/* ------------------------------------------------------------------ the project */

/** The app's own Kotlin files and the folders walked, as project paths: never build output, tests or the canvas's own files. */
export function kotlinFiles(root, { skip = null } = {}) {
  const files = [];
  const folders = [];
  const layouts = [];
  const walk = (rel) => {
    let entries;
    try {
      entries = readdirSync(rel ? path.join(root, rel) : root, { withFileTypes: true });
    } catch {
      return;
    }
    folders.push(rel || ".");
    for (const one of entries) {
      if (one.name.startsWith(".")) continue;
      const at = rel ? `${rel}/${one.name}` : one.name;
      if (one.isDirectory()) {
        if (SKIP.has(one.name) || skip?.has(one.name) || TEST_DIR.test(one.name)) continue;
        if (one.name === CANVAS_PACKAGE_DIR && /(?:^|\/)src\/debug\/(?:java|kotlin)$/.test(rel)) continue;
        walk(at);
      } else if (one.isFile() && one.name.endsWith(".kt")) files.push(at);
      else if (one.isFile() && one.name.endsWith(".xml") && /(?:^|\/)res\/layout[\w-]*$/.test(rel)) layouts.push(at);
    }
  };
  walk("");
  return { files: files.sort(), folders: folders.sort(), layouts: layouts.sort() };
}

/** The sites a part keeps in the index, and the previews: enough to choose a specimen's call, never every line of a big app. */
const SITES_KEPT = 60;
const PREVIEWS_KEPT = 20;

/** The text of a site's call, shortened, for the index's example. */
function snippetOf(src, from, to) {
  const text = src.slice(from, to).replace(/\s+/g, " ").trim();
  return text.length > 300 ? `${text.slice(0, 297)}...` : text;
}

/**
 * Every call in one file of the `names` given: `[{ name, line, in, preview, args, trailing, text }]`. A call is `Name(` or `Name {`
 * (`Name<T>(` too), never `fun Name(`, `class Name`, `.Name(`, an import line or a name inside a longer word.
 */
function sitesIn(read, names) {
  const { code, src, functions, classes } = read;
  const out = [];
  if (names.size === 0) return out;
  const lineOf = (at) => src.slice(0, at).split("\n").length;
  const inOf = (at) => {
    const fn = functions.find((one) => at >= one.start && at <= one.close);
    if (fn) return { in: fn.name, preview: fn.preview };
    const type = classes.find((one) => at >= one.open && at <= one.close);
    return { in: type ? type.name : null, preview: false };
  };
  const list = [...names].sort((a, b) => b.length - a.length).map((one) => one.replace(/\$/g, "\\$"));
  const pattern = new RegExp(`(?<![\\w$.@])(?<!\\b(?:fun|class|object|interface|typealias|import|val|var)\\s+)(${list.join("|")})\\s*(?:<[^<>()\\n]*>\\s*)?([({])`, "g");
  for (const m of code.matchAll(pattern)) {
    if (/^\s*import\s/.test(code.slice(code.lastIndexOf("\n", m.index) + 1, m.index + 1))) continue;
    const open = m.index + m[0].length - 1;
    let args = [];
    let end = open;
    if (m[2] === "(") {
      const close = matchClose(code, open);
      if (close < 0) continue;
      args = argsOf(code, src, open, close);
      end = close + 1;
    }
    const trailing = [];
    const after = /^[ \t]*\{/.exec(code.slice(end));
    if (m[2] === "{" || after) {
      const lambdaOpen = m[2] === "{" ? open : end + after[0].length - 1;
      const close = matchClose(code, lambdaOpen);
      if (close >= 0) {
        const text = src.slice(lambdaOpen, close + 1);
        trailing.push({ text, value: valueOf(text) });
        end = close + 1;
      }
    }
    out.push({ name: m[1], line: lineOf(m.index), ...inOf(m.index), args, trailing, text: snippetOf(src, m.index, end) });
  }
  return out;
}

/** The variant props and switches of a part's parameters: an enum the project declares (two constants or more), a Bool. */
function variantsOf(params, enums) {
  const props = {};
  const switches = [];
  for (const param of params) {
    const type = param.type.replace(/\?$/, "").split(".").pop();
    const cases = enums[type];
    if (cases && cases.length >= 2 && !props[param.name]) props[param.name] = [...cases];
    if (/^Boolean\??$/.test(param.type) && !switches.includes(param.name)) switches.push(param.name);
  }
  return { props, switches };
}

/**
 * The adapter's `sourceIndex` for an Android project (`components.mjs` `buildIndex`): `{ components, raw, files, folders, enums,
 * themes }`, an entry per file declaring an exported part, in the index's shape (`exports`, `importedBy`, `props`, `doc`, `draws`,
 * `example`) plus `kotlin`: `{ package, parts: { <name>: { kind, local, line, params, props, switches, base?, bodyRaw, sites,
 * previews, uses } } }`. `enums` are the project's (`{ <Name>: { package, constants } }`), `themes` its theme composables
 * (`[{ file, package, name, params }]`). `ctx.rawTable.kotlin` is the raw-control table (Compose's when none is given).
 */
export function kotlinIndex(root, ctx = {}) {
  const { files, folders, layouts } = kotlinFiles(root, { skip: ctx.skip ?? null });
  const table = ctx.rawTable?.kotlin ?? rawTableFor("android").kotlin;
  const reads = new Map();
  const raw = {};
  for (const file of files) {
    let text;
    try {
      text = readFileSync(path.join(root, file), "utf8");
    } catch {
      continue;
    }
    reads.set(file, readKotlin(text));
    const counted = countRaw(text, table, "kotlin");
    if (Object.keys(counted).length > 0) raw[file] = counted;
  }

  /* The project's enums, and its View parts settled across files: a class on another file's View part is a View part. */
  const enums = {};
  const enumCases = {};
  for (const read of reads.values())
    for (const [name, constants] of Object.entries(read.enums)) {
      enums[name] ??= { package: read.package, constants };
      enumCases[name] ??= constants;
    }
  const byName = new Map();
  for (const [file, read] of reads) for (const part of read.parts) if (!byName.has(part.name)) byName.set(part.name, { file, part });
  for (let changed = true; changed; ) {
    changed = false;
    for (const { part } of byName.values())
      if (!part.kind && part.bases?.some((base) => byName.get(base)?.part.kind === "view")) {
        part.kind = "view";
        changed = true;
      }
  }
  for (const [name, { part }] of byName) {
    if (!part.kind) byName.delete(name);
    else Object.assign(part, variantsOf(part.params, enumCases));
  }
  for (const read of reads.values()) read.parts = read.parts.filter((part) => part.kind);

  /* Every call of an exported part, in every file; a View part's tag in every layout. */
  const exported = new Set([...byName].filter(([, { part }]) => !part.local).map(([name]) => name));
  const sitesOf = new Map([...exported].map((name) => [name, []]));
  const drawsOf = new Map();
  for (const [file, read] of reads) {
    const local = new Set(read.parts.filter((part) => part.local).map((part) => part.name));
    for (const site of sitesIn(read, new Set([...exported, ...local]))) {
      if (local.has(site.name) && !exported.has(site.name)) continue;
      sitesOf.get(site.name)?.push({ file, ...site });
      if (!site.preview && site.in) {
        const key = `${file}#${site.in}`;
        (drawsOf.get(key) ?? drawsOf.set(key, new Set()).get(key)).add(site.name);
      }
    }
  }
  const layoutUsers = new Map();
  for (const layout of layouts) {
    let text;
    try {
      text = readFileSync(path.join(root, layout), "utf8");
    } catch {
      continue;
    }
    for (const m of text.matchAll(/<([a-z]\w*(?:\.\w+)+\.([A-Z]\w*))[\s/>]/g)) {
      const found = byName.get(m[2]);
      if (!found || found.part.kind !== "view") continue;
      const fqn = `${reads.get(found.file)?.package}.${m[2]}`;
      if (m[1] !== fqn) continue;
      (layoutUsers.get(m[2]) ?? layoutUsers.set(m[2], new Set()).get(m[2])).add(layout);
    }
  }

  const components = {};
  const themes = [];
  for (const [file, read] of reads) {
    for (const theme of read.themes) if (!theme.local) themes.push({ file, package: read.package, name: theme.name, params: theme.params });
    const parts = read.parts;
    const names = parts.filter((part) => !part.local).map((part) => part.name);
    if (names.length === 0) continue;
    const entryParts = {};
    const users = new Set();
    let example = null;
    const props = {};
    const draws = new Set();
    for (const part of parts) {
      const all = part.local ? [] : (sitesOf.get(part.name) ?? []);
      const uses = all.filter((one) => !one.preview);
      const previews = all.filter((one) => one.preview);
      for (const one of uses) if (one.file !== file) users.add(one.file);
      for (const one of layoutUsers.get(part.name) ?? []) users.add(one);
      if (!part.local && !example) {
        const first = uses.find((one) => one.file !== file) ?? previews[0];
        if (first) example = { file: first.file, line: first.line, text: first.text, name: part.name, approved: false };
      }
      if (!part.local) for (const [key, values] of Object.entries(part.props)) props[key] ??= values;
      const bodyRaw = countRaw(read.src.slice(part.open, part.close + 1), table, "kotlin");
      for (const name of Object.keys(bodyRaw)) draws.add(name);
      for (const name of drawsOf.get(`${file}#${part.name}`) ?? []) draws.add(name);
      entryParts[part.name] = {
        kind: part.kind,
        local: part.local,
        line: part.line,
        params: part.params,
        props: part.props,
        switches: part.switches,
        ...(part.kind === "view" ? { bases: part.bases } : {}),
        bodyRaw,
        sites: uses.slice(0, SITES_KEPT),
        previews: previews.slice(0, PREVIEWS_KEPT),
        uses: uses.length + (layoutUsers.get(part.name)?.size ?? 0),
      };
    }
    const first = parts.find((part) => !part.local);
    components[file] = {
      exports: [...names].sort(),
      importedBy: [...users].sort(),
      props,
      doc: docAbove(read.src, first.line),
      draws: [...draws].sort(),
      example,
      language: "kotlin",
      kotlin: { package: read.package, imports: read.imports.map((one) => one.path), parts: entryParts },
    };
  }
  return { components, raw, files: [...files, ...layouts], folders, enums, themes };
}
