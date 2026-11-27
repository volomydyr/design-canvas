/**
 * design-canvas — the Swift reader: the parts a SwiftUI or UIKit project has, what each caller hands them, the raw controls,
 * the previews. The component index (`components.mjs`) takes it through the iPhone adapter's `sourceIndex`.
 *
 *   swiftIndex(root, ctx) -> { components, raw, files, folders }   the adapter `sourceIndex` contract (components.mjs)
 *   readSwift(text)       -> { types, parts, enums, previews, states, aliases }   one file, no project around it
 *   swiftFiles(root)      -> { files, folders }   the app's own Swift files
 *   valueOf(text)         what an argument is: a string, a number, a switch, an enum case, a binding, a closure, an expression
 *   exactCalls(file)      the Swift compiler's parse of one file (`swiftc -dump-parse`): every call of a capitalized name, its
 *                         labels and argument kinds, in source order
 *   refineSites(index, root, { run })   reads again, with the compiler, the call sites the pattern reader was unsure of
 *
 * Parts: a struct or class conforming to `View`, a style (`ButtonStyle`, `ToggleStyle`, ...), a `ViewModifier`, or a UIKit
 * control or view subclass. A type named as a whole screen (`OrdersScreen`, `SettingsViewController`, `ContentView`), the app,
 * a preview provider or a model is never one. A private part is its file's own (`local`) and is not exported.
 *
 * Variant props: a parameter typed with an enum the project declares (its plain cases; one with associated values cannot be
 * written as a literal), and Bool switches. Parameters come from the part's `init`s, else its memberwise initializer (the stored
 * properties a caller may set: never `@State`, `@Environment`, `@FocusState` or a private property with a start value).
 *
 * Uses: every call `Name(...)`, `Name { ... }` or `Name<T>(...)` outside comments, strings, declarations and member access
 * (`theme.Name(` is something else), a style through its shorthand (`.buttonStyle(.primary)`), a modifier through the View
 * extension that applies it (`.elevated()`). Each site keeps its arguments by label with what they are (`valueOf`), its trailing
 * closures, the top-level type it is written in (`in`), and whether it sits in a preview. A binding (`$query`) carries the literal
 * start value its `@State` (or the preview's `@Previewable @State`) declares, so a specimen can hand `.constant(...)` instead.
 *
 * The pattern reader runs with no compiler (the index is read inside a hook). Where it is unsure of an argument list (a quote
 * inside a string interpolation, a raw string, `#if` between arguments), the site says so (`unsure`), and `refineSites` reads
 * that file once with `swiftc -dump-parse -dump-ast-format json` (about a second a file, no build, no imports needed) and takes
 * the labels and argument kinds from it. The parse gives no ranges for expressions and prints conformances empty, which is why
 * the declarations are read from the text.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { execFile } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { codeOf, countRaw, rawTableFor } from "./raw-controls.mjs";

/** Folders never read: build output, dependencies, the canvas, editor and package-manager state. */
const SKIP = new Set(["node_modules", "design-canvas", "build", "DerivedData", "Pods", "Carthage", "fastlane", "vendor"]);
/** A test target's folder, and a test file: their calls are never the app's. */
const TEST_DIR = /(?:Tests|UITests|Specs)$/;
const TEST_FILE = /(?:Tests?|Spec)\.swift$/;
/** Bundles and packages Xcode keeps as folders: never source. */
const BUNDLE_DIR = /\.(?:xcodeproj|xcworkspace|xcassets|xcdatamodeld|bundle|framework|xcframework|lproj|playground|docc)$/;

/** Conformances that make a part, by the kind of part. The style's value is the modifier that applies it. */
const VIEW_BASES = { View: "view", ViewModifier: "modifier" };
export const STYLE_BASES = {
  ButtonStyle: "buttonStyle",
  PrimitiveButtonStyle: "buttonStyle",
  LabelStyle: "labelStyle",
  ToggleStyle: "toggleStyle",
  TextFieldStyle: "textFieldStyle",
  MenuStyle: "menuStyle",
  ProgressViewStyle: "progressViewStyle",
  GroupBoxStyle: "groupBoxStyle",
  DisclosureGroupStyle: "disclosureGroupStyle",
  LabeledContentStyle: "labeledContentStyle",
  ControlGroupStyle: "controlGroupStyle",
  GaugeStyle: "gaugeStyle",
};
export const UIKIT_BASES = new Set([
  "UIView",
  "UIControl",
  "UIButton",
  "UILabel",
  "UITextField",
  "UITextView",
  "UISwitch",
  "UISlider",
  "UIStepper",
  "UISegmentedControl",
  "UIImageView",
  "UIStackView",
  "UITableViewCell",
  "UICollectionViewCell",
  "UIActivityIndicatorView",
  "UIProgressView",
  "UIPageControl",
  "UIDatePicker",
  "UISearchBar",
  "UIVisualEffectView",
]);
/** A type named as a whole surface of the app, never a part. */
export const SCREEN_NAME = /(?:Screen|Page|Scene|ViewController|Controller|Coordinator|Router|Flow|Delegate)$|^(?:Content|Root|Main|Home|App)View$/;
/** Never parts whatever they conform to. */
const NOT_PARTS = new Set(["App", "Scene", "PreviewProvider", "UIViewController", "UIApplicationDelegate", "UIWindowSceneDelegate"]);
/** Property wrappers a caller never sets: their properties are not parameters of the memberwise initializer. */
const OWN_WRAPPERS = new Set(["State", "StateObject", "Environment", "EnvironmentObject", "FocusState", "AppStorage", "SceneStorage", "Namespace", "GestureState", "FetchRequest", "SectionedFetchRequest", "Query", "AccessibilityFocusState", "ScaledMetric"]);
/** Words that are not a type's name after a declaration keyword (`class func`, `class var`). */
const NOT_NAMES = new Set(["func", "var", "let", "init", "subscript", "case", "deinit", "static", "override"]);
/** Words a literal closure may hold besides labels, members and type names. */
const CLOSURE_WORDS = new Set(["in", "true", "false", "nil", "let", "var", "if", "else", "return", "some", "any", "as", "is", "_", "for", "where", "switch", "case", "default", "guard"]);

/* ------------------------------------------------------------------ text helpers */

const OPENS = { "(": ")", "[": "]", "{": "}" };
const CLOSES = new Set([")", "]", "}"]);

/** The index of the bracket that closes the one at `open` (any of `([{`), read in code with strings blanked; -1 when none. */
export function matchClose(code, open) {
  let depth = 0;
  for (let i = open; i < code.length; i += 1) {
    const c = code[i];
    if (OPENS[c]) depth += 1;
    else if (CLOSES.has(c)) {
      depth -= 1;
      if (depth === 0) return i;
      if (depth < 0) return -1;
    }
  }
  return -1;
}

/** The ranges `[from, to)` of `code` between top-level commas (brackets and generic angles nest). */
export function splitTop(code, from, to) {
  const out = [];
  let depth = 0;
  let angle = 0;
  let start = from;
  for (let i = from; i < to; i += 1) {
    const c = code[i];
    if (OPENS[c]) depth += 1;
    else if (CLOSES.has(c)) depth -= 1;
    else if (c === "<" && /[A-Za-z_]/.test(code[i - 1] ?? "")) angle += 1;
    else if (c === ">" && angle > 0 && code[i - 1] !== "-") angle -= 1;
    else if (c === "," && depth === 0 && angle === 0) {
      out.push([start, i]);
      start = i + 1;
    }
  }
  if (code.slice(start, to).trim() !== "" || out.length > 0) out.push([start, to]);
  return out;
}

/** The text between `open` and `close` with every nested bracket's contents blanked, line breaks and positions kept. */
export function flatBody(code, open, close) {
  let out = "";
  let depth = 0;
  for (let i = open + 1; i < close; i += 1) {
    const c = code[i];
    if (c === "{") {
      if (depth === 0) out += c;
      else out += c === "\n" ? "\n" : " ";
      depth += 1;
      continue;
    }
    if (c === "}") {
      depth -= 1;
      out += depth === 0 ? c : " ";
      continue;
    }
    out += depth > 0 && c !== "\n" ? " " : c;
  }
  return out;
}

function lineIndex(src) {
  const starts = [0];
  for (let i = 0; i < src.length; i += 1) if (src[i] === "\n") starts.push(i + 1);
  return (at) => {
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid] <= at) lo = mid;
      else hi = mid - 1;
    }
    return lo + 1;
  };
}

const unescapeSwift = (body) => body.replace(/\\(u\{[0-9a-fA-F]+\}|.)/g, (_, one) => (one.startsWith("u{") ? String.fromCodePoint(parseInt(one.slice(2, -1), 16)) : { n: "\n", t: "\t", r: "\r", 0: "\0" }[one] ?? one));
/** A string as a Swift literal. */
export const swiftString = (value) => `"${String(value).replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n").replace(/\t/g, "\\t").replace(/\r/g, "\\r")}"`;

/** Does this argument text hold something the pattern reader cannot be sure of? */
function unsureText(text) {
  if (/#if\b|#"|"""/.test(text)) return true;
  for (let at = text.indexOf("\\("); at !== -1; at = text.indexOf("\\(", at + 2)) {
    let depth = 0;
    for (let i = at + 1; i < text.length; i += 1) {
      if (text[i] === "(") depth += 1;
      else if (text[i] === ")") {
        depth -= 1;
        if (depth === 0) break;
      } else if (text[i] === '"') return true;
    }
  }
  return false;
}

/* ------------------------------------------------------------------ values */

const LITERAL_KINDS = new Set(["string", "number", "bool", "nil", "case", "constant", "call"]);
/** Can a specimen write this argument as it is (a closure and a binding are rewritten, never copied when not literal)? */
export const isLiteral = (value) => Boolean(value) && LITERAL_KINDS.has(value.kind);

/** A closure: how many parameters it takes, and whether it names nothing of its caller's (so it can be copied as written). */
function closureOf(text) {
  const code = codeOf(text);
  const inner = code.slice(1, -1);
  const head = /^\s*(?:\[[^\]]*\]\s*)?(?:\(([^)]*)\)|([A-Za-z_][\w\s,]*?))\s*(?:throws\s*)?(?:->\s*[^{}]+?)?\s+in\b/.exec(inner);
  let params = 0;
  let body = inner;
  if (head) {
    params = (head[1] ?? head[2] ?? "").split(",").filter((one) => one.trim() !== "").length;
    body = inner.slice(head[0].length);
  } else {
    for (const m of inner.matchAll(/\$(\d+)/g)) params = Math.max(params, Number(m[1]) + 1);
  }
  let literal = !/\$/.test(body) && !/\bself\b/.test(body);
  if (literal)
    for (const m of body.matchAll(/(?<![\w.$#@\\])([a-z_][A-Za-z0-9_]*)\b(?!\s*:(?!:))/g)) {
      if (!CLOSURE_WORDS.has(m[1])) {
        literal = false;
        break;
      }
    }
  return { kind: "closure", params, literal };
}

/**
 * A call or a chain on a type or an implicit member whose every argument is literal (`Image(systemName: "star")`,
 * `.gray.opacity(0.2)`, `Text("Hi").bold()`): copied as written.
 */
function literalCall(text) {
  const code = codeOf(text);
  const head = /^(?:[A-Z]\w*|\.[a-z]\w*)(?:\.[A-Za-z_]\w*)*/.exec(code);
  if (!head) return false;
  let at = head[0].length;
  let called = false;
  while (at < code.length) {
    const rest = code.slice(at);
    const space = /^\s*/.exec(rest)[0].length;
    const c = code[at + space];
    if (c === "(" || c === "{") {
      const close = matchClose(code, at + space);
      if (close === -1) return false;
      if (c === "(") {
        for (const [s, e] of splitTop(code, at + space + 1, close)) {
          const piece = text.slice(s, e);
          const label = /^\s*[A-Za-z_]\w*\s*:(?!:)/.exec(code.slice(s, e));
          if (!isLiteral(valueOf(label ? piece.slice(label[0].length) : piece)) && valueOf(label ? piece.slice(label[0].length) : piece).kind !== "closure") return false;
        }
      } else if (!closureOf(text.slice(at + space, close + 1)).literal) return false;
      called = true;
      at = close + 1;
      continue;
    }
    const member = /^\s*\.[A-Za-z_]\w*/.exec(rest);
    if (member) {
      at += member[0].length;
      continue;
    }
    if (rest.trim() === "") break;
    return false;
  }
  return called;
}

/**
 * What one argument is, from its text: `{ kind: "string", value }`, `number`, `bool`, `nil`, `case` (an enum case or an
 * implicit member, by its name), `state` (a binding to the caller's state, `$name`), `constant` (`.constant(<literal>)`),
 * `closure` (`{ params, literal }`), `call` (a literal call or chain), else `expr` (the caller's own values).
 */
export function valueOf(text) {
  const t = String(text ?? "").trim();
  if (t === "") return { kind: "expr" };
  if (/^"(?:[^"\\\n]|\\[^(])*"$/.test(t)) return { kind: "string", value: unescapeSwift(t.slice(1, -1)) };
  if (/^-?\d[\d_]*(?:\.\d[\d_]*)?(?:[eE][-+]?\d+)?$/.test(t)) return { kind: "number", value: Number(t.replace(/_/g, "")) };
  if (t === "true" || t === "false") return { kind: "bool", value: t === "true" };
  if (t === "nil") return { kind: "nil" };
  const member = /^\.([A-Za-z_]\w*)$/.exec(t) ?? /^(?:[A-Z]\w*\.)+([a-z_]\w*)$/.exec(t);
  if (member) return { kind: "case", value: member[1] };
  const state = /^\$([A-Za-z_]\w*)$/.exec(t);
  if (state) return { kind: "state", name: state[1] };
  const constant = /^\.constant\(([\s\S]*)\)$/.exec(t);
  if (constant && matchClose(codeOf(t), t.indexOf("(")) === t.length - 1) {
    const inner = valueOf(constant[1]);
    return isLiteral(inner) ? { kind: "constant", value: inner } : { kind: "expr" };
  }
  if (t.startsWith("{") && matchClose(codeOf(t), 0) === t.length - 1) return closureOf(t);
  if (literalCall(t)) return { kind: "call" };
  return { kind: "expr" };
}

/* ------------------------------------------------------------------ one file */

const DECL = /(?<![\w.$])((?:@[A-Za-z_]\w*(?:\([^()]*\))?\s+)*)((?:(?:public|internal|private|fileprivate|open|final|indirect|nonisolated|package)\s+)*)(struct|class|enum|extension|actor|protocol)\s+([A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*)/g;

/** Every type declaration and extension: name, keyword, conformances, access, its header and body ranges, its parent. */
function typesOf(code) {
  const types = [];
  for (const m of code.matchAll(DECL)) {
    const name = m[4];
    if (NOT_NAMES.has(name)) continue;
    const brace = code.indexOf("{", m.index + m[0].length);
    if (brace === -1) continue;
    const header = code.slice(m.index + m[0].length, brace);
    if (/[;}]/.test(header)) continue;
    let rest = header.trim();
    if (rest.startsWith("<")) {
      let depth = 0;
      let end = 0;
      for (; end < rest.length; end += 1) {
        if (rest[end] === "<") depth += 1;
        else if (rest[end] === ">" && rest[end - 1] !== "-") {
          depth -= 1;
          if (depth === 0) break;
        }
      }
      rest = rest.slice(end + 1).trim();
    }
    rest = rest.replace(/\bwhere\b[\s\S]*$/, "").trim();
    const inherits = rest.startsWith(":")
      ? splitTop(rest, 1, rest.length)
          .map(([s, e]) => rest.slice(s, e).replace(/@\w+\s*/g, "").replace(/<[\s\S]*>/, "").trim().split(".").pop())
          .filter(Boolean)
      : [];
    const close = matchClose(code, brace);
    if (close === -1) continue;
    types.push({ keyword: m[3], name, inherits, access: /\b(?:private|fileprivate)\b/.test(m[2]) ? "private" : "open", start: m.index, open: brace, close, where: /\bwhere\b/.test(header) ? header.slice(header.indexOf("where")) : null });
  }
  types.sort((a, b) => a.open - b.open);
  for (const type of types) {
    const outer = types.filter((one) => one !== type && one.open < type.start && one.close > type.open);
    type.parent = outer.length > 0 ? outer.reduce((a, b) => (b.open > a.open ? b : a)) : null;
  }
  for (const type of types) type.qualified = type.parent && type.keyword !== "extension" ? `${type.parent.qualified}.${type.name}` : type.name;
  return types;
}

/** One parameter of an init: `{ label, name, type, default }`, the label null for `_`. */
export function paramOf(text, code) {
  let eq = -1;
  let depth = 0;
  for (let i = 0; i < code.length; i += 1) {
    const c = code[i];
    if (OPENS[c]) depth += 1;
    else if (CLOSES.has(c)) depth -= 1;
    else if (c === "=" && depth === 0 && !"=!<>".includes(code[i - 1] ?? "") && !"=>".includes(code[i + 1] ?? "")) {
      eq = i;
      break;
    }
  }
  const head = (eq === -1 ? text : text.slice(0, eq)).trim();
  const def = eq === -1 ? null : text.slice(eq + 1).trim();
  const m = /^((?:@\w+(?:\([^)]*\))?\s+)*)([A-Za-z_]\w*)(?:\s+([A-Za-z_]\w*))?\s*:\s*([\s\S]+)$/.exec(head);
  if (!m) return null;
  const type = m[4].replace(/@\w+(?:\([^)]*\))?\s*/g, "").replace(/^(?:inout|borrowing|consuming)\s+/, "").replace(/\s+/g, " ").trim();
  return { label: m[2] === "_" ? null : m[2], name: m[3] ?? m[2], type, default: def };
}

/** The parameter lists of the explicit inits written in a body (flat text at `offset` in `code`/`src`). */
export function initsIn(flat, offset, code, src) {
  const out = [];
  for (const m of flat.matchAll(/(?<![\w.])(?:(?:public|internal|private|fileprivate|convenience|required|override|nonisolated|@MainActor)\s+)*init\s*[?!]?\s*(?:<[^>()]*>)?\s*\(/g)) {
    const open = offset + m.index + m[0].length - 1;
    const close = matchClose(code, open);
    if (close === -1) continue;
    const params = splitTop(code, open + 1, close).map(([s, e]) => paramOf(src.slice(s, e), code.slice(s, e)));
    if (params.some((one) => one === null)) continue;
    /* The storyboard initializer is never how a screen makes a part. */
    if (params.some((one) => one.label === "coder")) continue;
    out.push(params);
  }
  return out;
}

/** The memberwise initializer's parameters: the stored properties a caller may set, in order. */
export function memberwiseOf(flat, offset, src) {
  const params = [];
  const lines = flat.split("\n");
  let at = 0;
  for (const line of lines) {
    const start = at;
    at += line.length + 1;
    const m = /^\s*((?:@[A-Za-z_]\w*(?:\([^()]*\))?\s+)*)((?:(?:public|internal|private|fileprivate|static|class|lazy|weak|unowned|final|nonisolated|override|package)\s+)*)(let|var)\s+([A-Za-z_]\w*)\s*(?::\s*([^=\n{]+?))?\s*(=[^\n]*)?\s*(\{)?\s*$/.exec(line);
    if (!m) continue;
    const wrappers = [...m[1].matchAll(/@([A-Za-z_]\w*)/g)].map((one) => one[1]);
    const mods = m[2];
    if (wrappers.some((one) => OWN_WRAPPERS.has(one)) || /\b(?:static|class|lazy)\b/.test(mods)) continue;
    if (m[7] && !m[6]) continue;
    const hasDefault = Boolean(m[6]);
    if (m[3] === "let" && hasDefault) continue;
    if (/\b(?:private|fileprivate)\b/.test(mods) && hasDefault) continue;
    const defText = hasDefault ? src.slice(offset + start + line.indexOf(m[6]) + 1, offset + start + line.indexOf(m[6]) + m[6].length).trim() : null;
    /* A property typed by its start value is still a parameter: its type read from that value where a literal says it. */
    const typeText = m[5]?.trim() ?? inferredType(defText);
    const binding = wrappers.includes("Binding");
    params.push({ label: m[4], name: m[4], type: binding ? `Binding<${typeText}>` : typeText, default: defText });
  }
  return params;
}

/** The type a literal start value gives a property, or `_` when the value does not say. */
function inferredType(text) {
  const value = valueOf(text);
  if (value.kind === "string") return "String";
  if (value.kind === "bool") return "Bool";
  if (value.kind === "number") return Number.isInteger(value.value) && !/[.eE]/.test(String(text)) ? "Int" : "Double";
  return "_";
}

/** The enum `qualified` names a type text could mean, nearest first, among `enums`. */
function resolveEnum(type, owner, enums) {
  const bare = String(type ?? "").replace(/[?!]$/, "").trim();
  if (!/^[A-Z][\w.]*$/.test(bare)) return null;
  const tries = [];
  for (let scope = owner; scope; scope = scope.includes(".") ? scope.slice(0, scope.lastIndexOf(".")) : null) tries.push(`${scope}.${bare}`);
  tries.push(bare);
  for (const one of tries) if (enums[one]) return enums[one];
  const tail = Object.keys(enums).filter((key) => key.endsWith(`.${bare}`));
  return tail.length === 1 ? enums[tail[0]] : null;
}

/** A part's variant props and switches from its parameters. */
function variantsOf(part, enums) {
  const props = {};
  const switches = [];
  for (const params of part.params)
    for (const param of params) {
      const key = param.label ?? param.name;
      const cases = resolveEnum(param.type, part.qualified, enums);
      if (cases && cases.length >= 2 && !props[key]) props[key] = cases;
      if (/^Bool\??$/.test(param.type) && !switches.includes(key)) switches.push(key);
    }
  return { props, switches };
}

/** The previews of a file: `#Preview` bodies and PreviewProvider bodies, each with its literal `@Previewable @State` values. */
function previewsOf(src, code, types) {
  const out = [];
  for (const m of code.matchAll(/#Preview\b/g)) {
    let at = m.index + m[0].length;
    let name = null;
    const space = /^\s*/.exec(code.slice(at))[0].length;
    if (code[at + space] === "(") {
      const close = matchClose(code, at + space);
      if (close === -1) continue;
      name = valueOf(src.slice(at + space + 1, close).split(",")[0]).value ?? null;
      at = close + 1;
    }
    const open = code.indexOf("{", at);
    const close = open === -1 ? -1 : matchClose(code, open);
    if (close === -1) continue;
    out.push({ name, provider: null, open, close });
  }
  for (const type of types)
    if (type.inherits.includes("PreviewProvider")) {
      const previews = /static\s+var\s+previews\s*:[^{]*\{/.exec(code.slice(type.open, type.close));
      const open = previews ? type.open + previews.index + previews[0].length - 1 : type.open;
      out.push({ name: null, provider: type.name, open, close: previews ? matchClose(code, open) : type.close });
    }
  for (const one of out) {
    one.states = {};
    for (const m of src.slice(one.open, one.close).matchAll(/@Previewable\s+@State\s+(?:private\s+)?var\s+([A-Za-z_]\w*)\s*(?::\s*[^=\n]+)?=\s*([^\n;]+)/g))
      if (isLiteral(valueOf(m[2]))) one.states[m[1]] = m[2].trim();
    one.body = src.slice(one.open + 1, one.close).trim();
  }
  return out.sort((a, b) => a.open - b.open);
}

/**
 * One Swift file read alone: its types, its parts (`{ name, qualified, kind, style, conforms, local, line, params, props,
 * switches, open, close }`), its enums (`qualified: [plain cases]`), its previews, the literal `@State` start values per
 * top-level type, and the shorthands it declares for its parts (`.buttonStyle(.primary)`, `.elevated()`).
 */
export function readSwift(text, { enums: known = {} } = {}) {
  const src = String(text ?? "");
  const code = codeOf(src);
  const lineOf = lineIndex(src);
  const types = typesOf(code);

  const enums = {};
  for (const type of types.filter((one) => one.keyword === "enum")) {
    const flat = flatBody(code, type.open, type.close);
    const cases = [];
    for (const m of flat.matchAll(/(?<![\w.])case\s+([^\n;]+)/g))
      for (const [s, e] of splitTop(m[1], 0, m[1].length)) {
        const one = m[1].slice(s, e).trim();
        const plain = /^([A-Za-z_]\w*)\s*(?:=\s*\S+)?$/.exec(one);
        if (plain) cases.push(plain[1]);
      }
    enums[type.qualified] = cases;
  }

  /* Conformances by type, from its declaration and from the extensions this file writes. */
  const conformances = new Map();
  for (const type of types) {
    if (type.keyword === "protocol" || type.keyword === "enum") continue;
    const had = conformances.get(type.qualified) ?? [];
    conformances.set(type.qualified, [...had, ...type.inherits]);
  }
  const parts = [];
  for (const type of types) {
    if (!["struct", "class", "actor"].includes(type.keyword)) continue;
    const conforms = [...new Set(conformances.get(type.qualified) ?? [])];
    if (conforms.some((one) => NOT_PARTS.has(one)) || /_Previews$/.test(type.name) || SCREEN_NAME.test(type.name)) continue;
    const viewKind = conforms.map((one) => VIEW_BASES[one]).find(Boolean);
    const style = conforms.map((one) => STYLE_BASES[one]).find(Boolean);
    const uikit = type.keyword === "class" && conforms.some((one) => UIKIT_BASES.has(one));
    const kind = style ? "style" : viewKind ?? (uikit ? "uikit" : null);
    if (!kind && !(type.keyword === "class" && conforms.length > 0)) continue;
    /* The body of the type, and of this file's extensions of it: where its inits are written. */
    const bodies = types.filter((one) => one.qualified === type.qualified && one.keyword !== "protocol");
    const inits = bodies.flatMap((one) => initsIn(flatBody(code, one.open, one.close), one.open + 1, code, src));
    const params = inits.length > 0 ? inits : type.keyword === "struct" ? [memberwiseOf(flatBody(code, type.open, type.close), type.open + 1, src)] : [[]];
    const part = {
      name: type.name,
      qualified: type.qualified,
      kind,
      ...(style ? { style } : {}),
      /* A class on a base this file does not know (another file's UIKit part) is settled by the project reader. */
      ...(kind ? {} : { base: conforms[0] }),
      conforms,
      local: type.access === "private" || Boolean(type.parent && type.parent.keyword !== "extension"),
      line: lineOf(type.start),
      params,
      open: type.open,
      close: type.close,
    };
    Object.assign(part, variantsOf(part, { ...known, ...enums }));
    parts.push(part);
  }
  /* A class on a base this file cannot settle waits for the project reader (`swiftIndex`). */
  const pending = parts.filter((part) => !part.kind);

  const previews = previewsOf(src, code, types);

  /* Literal start values of `@State` properties, per top-level type: what a binding to them starts as. */
  const states = {};
  for (const type of types.filter((one) => !one.parent)) {
    const flat = flatBody(code, type.open, type.close);
    for (const m of flat.matchAll(/@State\s+(?:(?:private|fileprivate)\s+)?var\s+([A-Za-z_]\w*)\s*(?::\s*[^=\n]+)?=/g)) {
      const start = type.open + 1 + m.index + m[0].length;
      const end = src.indexOf("\n", start);
      const value = src.slice(start, end === -1 ? src.length : end).trim();
      if (isLiteral(valueOf(value))) (states[type.name] ??= {})[m[1]] = value;
    }
  }

  /* Shorthands: a style's static member in `extension ButtonStyle where Self == X`, a View extension method that applies a
     modifier. Calls written inside them are the shorthand's own, never a use. */
  const aliases = [];
  for (const type of types.filter((one) => one.keyword === "extension")) {
    const self = /Self\s*==\s*([A-Z]\w*)/.exec(type.where ?? "");
    if (STYLE_BASES[type.name] && self) {
      for (const m of flatBody(code, type.open, type.close).matchAll(/static\s+(?:var|let|func)\s+([a-z_]\w*)/g))
        aliases.push({ via: STYLE_BASES[type.name], member: m[1], target: self[1], open: type.open, close: type.close });
      continue;
    }
    if (type.name !== "View") continue;
    const flat = flatBody(code, type.open, type.close);
    for (const m of flat.matchAll(/func\s+([a-z_]\w*)\s*(?:<[^>]*>)?\s*\(/g)) {
      const open = code.indexOf("{", type.open + 1 + m.index + m[0].length);
      const close = open === -1 ? -1 : matchClose(code, open);
      if (close === -1) continue;
      const targets = [...new Set([...code.slice(open, close).matchAll(/(?<![\w.$])([A-Z]\w*)\s*\(/g)].map((one) => one[1]))];
      aliases.push({ via: null, member: m[1], targets, open, close });
    }
  }

  return { types, parts: parts.filter((part) => part.kind), pending, enums, previews, states, aliases, src, code, lineOf };
}

/* ------------------------------------------------------------------ call sites */

/** The arguments of a call whose `(` is at `open`: `{ args: [{ label, text, value }], close }`. */
function argsAt(src, code, open) {
  const close = matchClose(code, open);
  if (close === -1) return null;
  const args = splitTop(code, open + 1, close).map(([s, e]) => {
    const label = /^\s*([A-Za-z_]\w*)\s*:(?!:)/.exec(code.slice(s, e));
    const text = src.slice(label ? s + label[0].length : s, e).trim();
    return { label: label ? label[1] : null, text, value: valueOf(text) };
  });
  return { args, close };
}

/** The trailing closures from `at`: the first on the same line, labeled ones after it. `{ trailing, end }`. */
function trailingAt(src, code, at) {
  const trailing = [];
  let end = at;
  const same = /^[ \t]*\{/.exec(code.slice(at));
  if (!same) return { trailing, end };
  let open = at + same[0].length - 1;
  let close = matchClose(code, open);
  if (close === -1) return { trailing, end };
  trailing.push({ label: null, text: src.slice(open, close + 1), value: valueOf(src.slice(open, close + 1)) });
  end = close + 1;
  for (;;) {
    const labeled = /^\s*([A-Za-z_]\w*)\s*:\s*\{/.exec(code.slice(end));
    if (!labeled) break;
    open = end + labeled[0].length - 1;
    close = matchClose(code, open);
    if (close === -1) break;
    trailing.push({ label: labeled[1], text: src.slice(open, close + 1), value: valueOf(src.slice(open, close + 1)) });
    end = close + 1;
  }
  return { trailing, end };
}

/** A site's code as written, at most eight lines, indented as its first line is: what an agent copies. */
function snippetOf(src, start, end) {
  const lineStart = src.lastIndexOf("\n", start - 1) + 1;
  const lead = src.slice(lineStart, start);
  const indent = /^\s*$/.test(lead) ? lead.length : 0;
  const lines = src.slice(start, end).split("\n").slice(0, 8);
  const text = [lines[0], ...lines.slice(1).map((one) => one.slice(Math.min(indent, /^\s*/.exec(one)[0].length)))].join("\n").trim();
  return text.length > 600 ? `${text.slice(0, 597)}...` : text;
}

/**
 * The call sites of `names` (part name -> true) and of `shorthands` in one read file: `[{ name, nth, line, in, preview, args,
 * trailing, text, unsure, via? }]` in source order. `nth` counts every call of that name in the file, the shorthand's own
 * included, so it lines up with the compiler's calls (`exactCalls`).
 */
function sitesIn(read, names, shorthands) {
  const { src, code, types, previews, states, aliases, lineOf } = read;
  const out = [];
  if (names.size === 0 && shorthands.length === 0) return out;
  const headers = types.map((one) => [one.start, one.open]);
  const own = aliases.map((one) => [one.open, one.close]);
  const inside = (ranges, at) => ranges.some(([from, to]) => at >= from && at <= to);
  const topOf = (at) => types.find((one) => !one.parent && one.open < at && one.close > at) ?? null;
  const previewOf = (at) => previews.findIndex((one) => one.open < at && one.close > at);
  /* A binding to the caller's state carries that state's literal start value: the preview's, else its type's. */
  const bind = (site) => {
    const preview = site.preview !== null ? previews[site.preview] : null;
    const pool = preview ? preview.states : (states[site.in] ?? {});
    for (const arg of [...site.args, ...site.trailing]) if (arg.value.kind === "state" && pool[arg.value.name] !== undefined) arg.value.initial = pool[arg.value.name];
  };
  const counts = new Map();
  if (names.size > 0) {
    const alternation = [...names].sort((a, b) => b.length - a.length).join("|");
    const pattern = new RegExp(`(?<!\\b(?:func|struct|class|enum|protocol|extension|typealias|actor|case)\\s+)(?<![\\w.$])(${alternation})\\s*(?:<[^<>(){}\\n]*>)?\\s*([({])`, "g");
    for (const m of code.matchAll(pattern)) {
      const name = m[1];
      const bracket = m.index + m[0].length - 1;
      if (inside(headers, m.index)) continue;
      /* `var card: CardView<Text> {` is a type, not a call. */
      if (m[2] === "{" && /(?::|->)\s*$/.test(code.slice(Math.max(0, m.index - 40), m.index))) continue;
      const nth = counts.get(name) ?? 0;
      counts.set(name, nth + 1);
      if (inside(own, m.index)) continue;
      let args = [];
      let after = bracket;
      let unsure = false;
      if (m[2] === "(") {
        const read = argsAt(src, code, bracket);
        if (!read) {
          unsure = true;
        } else {
          args = read.args;
          after = read.close + 1;
          unsure = args.some((one) => unsureText(one.text));
        }
      }
      const { trailing, end } = trailingAt(src, code, after);
      if (m[2] === "{" && trailing.length === 0) continue;
      const top = topOf(m.index);
      const preview = previewOf(m.index);
      const site = { name, nth, line: lineOf(m.index), in: top ? top.name : null, preview: preview === -1 ? null : preview, args, trailing, text: snippetOf(src, m.index, Math.max(end, after)), unsure };
      bind(site);
      out.push(site);
    }
  }
  for (const alias of shorthands) {
    const pattern = alias.via ? new RegExp(`\\.${alias.via}\\s*\\(\\s*\\.${alias.member}\\b`, "g") : new RegExp(`\\.${alias.member}\\s*\\(`, "g");
    for (const m of code.matchAll(pattern)) {
      if (inside(own, m.index)) continue;
      const top = topOf(m.index);
      const preview = previewOf(m.index);
      const via = alias.via ? `${alias.via}(.${alias.member})` : `${alias.member}()`;
      out.push({ name: alias.target, nth: null, line: lineOf(m.index), in: top ? top.name : null, preview: preview === -1 ? null : preview, args: [], trailing: [], text: snippetOf(src, m.index, m.index + m[0].length), unsure: false, via });
    }
  }
  return out.sort((a, b) => a.line - b.line);
}

/* ------------------------------------------------------------------ the project */

/** The app's own Swift files and the folders walked, as project paths; symbolic links (the canvas's own files) are never read. */
export function swiftFiles(root, { skip = null } = {}) {
  const files = [];
  const folders = [];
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
        if (SKIP.has(one.name) || skip?.has(one.name) || TEST_DIR.test(one.name) || BUNDLE_DIR.test(one.name)) continue;
        walk(at);
      } else if (one.isFile() && one.name.endsWith(".swift") && !TEST_FILE.test(one.name)) files.push(at);
    }
  };
  walk("");
  return { files: files.sort(), folders: folders.sort() };
}

/** The sites a part keeps in the index, and the previews: enough to choose a specimen's call, never every line of a big app. */
const SITES_KEPT = 60;
const PREVIEWS_KEPT = 20;

/** The first sentence of the `///` comment right above a declaration line. */
function docAbove(src, line) {
  const lines = src.split("\n");
  const said = [];
  for (let at = line - 2; at >= 0; at -= 1) {
    const one = lines[at].trim();
    if (one.startsWith("///")) said.unshift(one.replace(/^\/\/\/\s?/, ""));
    else if (one.startsWith("@")) continue;
    else break;
  }
  const text = said.join(" ").trim();
  if (!text) return null;
  const sentence = /^[\s\S]*?[.!?](?=\s|$)/.exec(text);
  return (sentence ? sentence[0] : text).trim();
}

/**
 * The adapter's `sourceIndex` for an iPhone project (`components.mjs` `buildIndex`): `{ components, raw, files, folders }`, an
 * entry per file declaring an exported part, in the index's shape (`exports`, `importedBy`, `props`, `doc`, `draws`, `example`)
 * plus `swift`: `{ parts: { <name>: { kind, style?, conforms, local, line, params, props, switches, bodyRaw, sites, previews,
 * uses, previewBodies } } }`. `ctx.rawTable.swift` is the raw-control table (the iPhone one when none is given).
 */
export function swiftIndex(root, ctx = {}) {
  const { files, folders } = swiftFiles(root, { skip: ctx.skip ?? null });
  const table = ctx.rawTable?.swift ?? rawTableFor("ios").swift;
  const reads = new Map();
  const raw = {};
  for (const file of files) {
    let text;
    try {
      text = readFileSync(path.join(root, file), "utf8");
    } catch {
      continue;
    }
    reads.set(file, readSwift(text));
    const counted = countRaw(text, table, "swift");
    if (Object.keys(counted).length > 0) raw[file] = counted;
  }

  /* The project's enums, and its parts settled across files: a class on another file's UIKit part is a UIKit part. */
  const enums = Object.assign({}, ...[...reads.values()].map((one) => one.enums));
  const byName = new Map();
  for (const [file, read] of reads) for (const part of [...read.parts, ...read.pending]) if (!byName.has(part.name)) byName.set(part.name, { file, part });
  for (let changed = true; changed; ) {
    changed = false;
    for (const { part } of byName.values())
      if (!part.kind && part.base && byName.get(part.base)?.part.kind === "uikit") {
        part.kind = "uikit";
        delete part.base;
        changed = true;
      }
  }
  for (const [name, { part }] of byName) {
    if (!part.kind) byName.delete(name);
    else Object.assign(part, variantsOf(part, enums));
  }
  for (const read of reads.values()) read.parts = [...read.parts, ...read.pending.filter((part) => part.kind)].sort((a, b) => a.open - b.open);

  /* Shorthands, resolved to the parts they apply. */
  const shorthands = [];
  for (const read of reads.values())
    for (const alias of read.aliases) {
      if (alias.via && byName.has(alias.target)) shorthands.push(alias);
      else if (!alias.via) {
        const target = alias.targets.find((name) => byName.get(name)?.part.kind === "modifier");
        if (target) shorthands.push({ ...alias, target });
      }
    }

  /* Every call of an exported part, in every file. */
  const exported = new Set([...byName].filter(([, { part }]) => !part.local).map(([name]) => name));
  const sitesOf = new Map([...exported].map((name) => [name, []]));
  const drawsOf = new Map();
  for (const [file, read] of reads) {
    for (const site of sitesIn(read, exported, shorthands)) {
      const record = { file, ...site };
      sitesOf.get(site.name)?.push(record);
      if (site.preview === null) {
        const top = site.in;
        if (top) (drawsOf.get(`${file}#${top}`) ?? drawsOf.set(`${file}#${top}`, new Set()).get(`${file}#${top}`)).add(site.name);
      }
    }
  }

  const components = {};
  for (const [file, read] of reads) {
    const parts = read.parts;
    if (parts.length === 0) continue;
    const names = parts.filter((part) => !part.local).map((part) => part.name);
    if (names.length === 0) continue;
    const entryParts = {};
    const users = new Set();
    let example = null;
    const props = {};
    const draws = new Set();
    for (const part of parts) {
      const all = part.local ? [] : (sitesOf.get(part.name) ?? []);
      const uses = all.filter((one) => one.preview === null);
      const previews = all.filter((one) => one.preview !== null);
      for (const one of uses) if (one.file !== file) users.add(one.file);
      if (!part.local && !example) {
        const first = uses.find((one) => one.file !== file) ?? previews[0];
        if (first) example = { file: first.file, line: first.line, text: first.text, name: part.name, approved: false };
      }
      if (!part.local) for (const [key, values] of Object.entries(part.props)) props[key] ??= values;
      const bodyRaw = countRaw(read.src.slice(part.open, part.close + 1), table, "swift");
      for (const name of Object.keys(bodyRaw)) draws.add(name);
      for (const name of drawsOf.get(`${file}#${part.name}`) ?? []) draws.add(name);
      /* A style's or a modifier's previews are drawn whole: the button a style dresses is the preview's own. */
      const previewBodies =
        part.kind === "style" || part.kind === "modifier"
          ? read.previews.filter((one) => one.body.includes(part.name) || read.aliases.some((alias) => alias.target === part.name && one.body.includes(`.${alias.member}`))).map((one) => ({ body: one.body, states: one.states }))
          : [];
      entryParts[part.name] = {
        kind: part.kind,
        ...(part.style ? { style: part.style } : {}),
        conforms: part.conforms,
        local: part.local,
        line: part.line,
        params: part.params,
        props: part.props,
        switches: part.switches,
        bodyRaw,
        sites: uses.slice(0, SITES_KEPT),
        previews: previews.slice(0, PREVIEWS_KEPT),
        uses: uses.length,
        previewBodies,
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
      language: "swift",
      swift: { parts: entryParts },
    };
  }
  return { components, raw, files, folders };
}

/* ------------------------------------------------------------------ the exact reader */

/** What the compiler says one argument is, in `valueOf`'s words. `bytes` is the file's text, for a closure's own text. */
function exactValue(expr, bytes) {
  switch (expr?._kind) {
    case "string_literal_expr":
      return { kind: "string", value: expr.value };
    case "boolean_literal_expr":
      return { kind: "bool", value: expr.value === "true" };
    case "integer_literal_expr":
    case "float_literal_expr":
      return { kind: "number", value: Number(`${expr.negative ? "-" : ""}${expr.value}`) };
    case "nil_literal_expr":
      return { kind: "nil" };
    case "unresolved_member_expr":
      return { kind: "case", value: expr.name };
    case "unresolved_dot_expr":
      if (expr.base?._kind === "unresolved_decl_ref_expr" && /^[A-Z]/.test(expr.base.name) && /^[a-z_]/.test(String(expr.field))) return { kind: "case", value: String(expr.field).replace(/\(.*$/, "") };
      return { kind: "expr" };
    case "closure_expr": {
      const list = Object.values(expr.params ?? {}).find(Array.isArray) ?? [];
      const range = expr.body?.range;
      const text = range && bytes ? bytes.subarray(range.start, range.end + 1).toString("utf8") : null;
      const read = text && text.startsWith("{") ? closureOf(text) : null;
      return { kind: "closure", params: Math.max(list.length, read?.params ?? 0), ...(read ? { literal: read.literal, text } : {}) };
    }
    default:
      return { kind: "expr" };
  }
}

/** The compiler's parse of a file (`swiftc -dump-parse -dump-ast-format json`), as JSON text. */
function dumpParse(file) {
  return new Promise((resolve, reject) => {
    execFile("xcrun", ["swiftc", "-dump-parse", "-dump-ast-format", "json", file], { maxBuffer: 512 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (error && !stdout) reject(new Error(`swiftc -dump-parse ${path.basename(file)}: ${String(stderr || error.message).split("\n")[0]}`));
      else resolve(stdout);
    });
  });
}

/**
 * Every call of a capitalized name in one file, as the compiler parses it, in source order: `{ <name>: [{ args: [{ label,
 * value }] }] }`. The parse needs no imports and builds nothing.
 */
export async function exactCalls(file, { dump = dumpParse } = {}) {
  const json = JSON.parse(await dump(file));
  let bytes = null;
  try {
    bytes = readFileSync(file);
  } catch {
    bytes = null;
  }
  const calls = {};
  const walk = (node) => {
    if (Array.isArray(node)) {
      for (const one of node) walk(one);
      return;
    }
    if (!node || typeof node !== "object") return;
    if (node._kind === "call_expr" && !node.implicit && node.fn?._kind === "unresolved_decl_ref_expr" && /^[A-Z]/.test(String(node.fn.name))) {
      const labels = String(node.args?.labels ?? "").split(":").slice(0, -1);
      const args = (node.args?.args ?? []).map((one, at) => ({ label: one.label ?? (labels[at] && labels[at] !== "_" ? labels[at] : null), value: exactValue(one.expr, bytes) }));
      (calls[node.fn.name] ??= []).push({ args });
    }
    for (const value of Object.values(node)) if (value && typeof value === "object") walk(value);
  };
  walk(json);
  return calls;
}

/** An argument's text from what the compiler said it is; null for the caller's own values. */
function textOfValue(value) {
  switch (value.kind) {
    case "string":
      return swiftString(value.value);
    case "number":
      return String(value.value);
    case "bool":
      return String(value.value);
    case "nil":
      return "nil";
    case "case":
      return `.${value.value}`;
    case "closure":
      return value.text ?? (value.params > 0 ? `{ ${Array(value.params).fill("_").join(", ")} in }` : "{}");
    default:
      return null;
  }
}

/**
 * Reads again, with the compiler, every file holding a call site the pattern reader was unsure of, and takes that site's
 * labels and arguments from the parse (the closures at the end become its trailing ones). `run(file)` gives a file's calls
 * (`exactCalls` by default); `only(file, name)` limits it to some parts. Returns how many sites changed; the index is changed in
 * place.
 */
export async function refineSites(index, root, { run = (file) => exactCalls(file), only = () => true } = {}) {
  const unsure = new Map();
  for (const [own, entry] of Object.entries(index.components ?? {}))
    for (const [name, part] of Object.entries(entry.swift?.parts ?? {}))
      if (only(own, name))
        for (const site of [...(part.sites ?? []), ...(part.previews ?? [])]) if (site.unsure && site.nth !== null) (unsure.get(site.file) ?? unsure.set(site.file, []).get(site.file)).push(site);
  let changed = 0;
  for (const [file, sites] of unsure) {
    let calls;
    try {
      calls = await run(path.join(root, file));
    } catch {
      continue;
    }
    for (const site of sites) {
      const exact = calls?.[site.name]?.[site.nth];
      if (!exact) continue;
      const all = exact.args.map((one) => ({ label: one.label, text: textOfValue(one.value), value: one.value }));
      let cut = all.length;
      while (cut > 0 && all[cut - 1].value.kind === "closure") cut -= 1;
      /* A closure written inside the parentheses stays there when the pattern saw it so. */
      const inside = site.args.length > cut && site.args.length <= all.length ? site.args.length : cut;
      site.args = all.slice(0, inside);
      site.trailing = all.slice(inside).map((one, at) => (at === 0 ? { ...one, label: null } : one));
      site.unsure = false;
      site.exact = true;
      changed += 1;
    }
  }
  return changed;
}
