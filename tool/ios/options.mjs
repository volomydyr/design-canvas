/**
 * design-canvas — exploration options in an iPhone app: the option file, its check, the registry the app is built with, and a
 * build's compiler messages named by the option file they belong to.
 *
 *   OPTION                         the option record (`adapter.option`): `<n>-<name>.swift` files, ids, and `registry`
 *   optionTypeName(slug, q, id)    the one type an option file declares: `Option_<slug>_<question>_<id>`
 *   optionRegistry(options, ctx)   `{ file, text }`: generated/ios/CanvasOptions.swift, every option inside it
 *   lintSwiftOption(file, ctx)     the adapter's `lintOption`: `{ problems, newCopy, states, fields, page }`
 *   optionErrors(errors, dir)      a build's errors (`compileErrors` in ios/build.mjs) that are in option files, by option
 *   buildProblem(built, dir)       one line for a failed build, its option errors first
 *
 * An option is a SwiftUI view in `design-canvas/project/explore/<slug>/<question>/<n>-<name>.swift`:
 *
 *   import SwiftUI
 *
 *   struct Option_checkout_summary_1_compact: View {
 *     static let label = "Compact summary"
 *     static let note = "One line per item, the total under them"
 *     static let states = ["default", "empty"]       // the states it draws, each one the question map names
 *     let state: String                              // which of them to draw
 *     let props: [String: Any]                       // what the real screen hands its slot (CanvasSlot props), empty on a page
 *     var body: some View { ... }
 *   }
 *
 * `static let page = true` (or the address of the page it stands for) makes it a whole new screen; `pros` and `cons` sit beside
 * `label` and `note` on a question whose map asks for notes. Everything else the option needs (a row, a helper) is declared inside
 * that one type.
 *
 * Why one type per file and nothing else at the top: every option is compiled inside the registry, one file, rather than as a
 * file of its own. Each question's options are named `1-<name>.swift`, `2-<name>.swift`, and a Swift module refuses two source
 * files of the same name, so the options cannot be handed to the compiler as files; inside the registry each option sits behind
 * `#sourceLocation(file:line:)`, so a compiler message still names the option's own file and line. The app keeps the same five
 * canvas files whatever the round (no link and no project file entry per option), and the registry is compiled in Debug builds
 * only, so an option never reaches a release build.
 *
 * The check (`lintSwiftOption`), each a problem with the file and line:
 *   - the file does not parse (`swiftc -parse`, about a second, nothing built);
 *   - it declares anything at the top but imports and its one view type, or the type is not named as above, or lacks `state` and
 *     `props` in that order (the registry makes it with `(state:props:)`);
 *   - `label` and `note` (and `pros`, `cons` when the map asks for notes) are not plain text, `states` is not a list of plain text,
 *     a state is missing or not in the map, `page` is neither `true` nor an address, or a page on a question built in the screen;
 *   - a part it calls that the app declares nowhere (a name that reads as a part: `...Button`, `...Row`, `...Card`);
 *   - a raw SwiftUI or UIKit control (`Button(`, `TextField(`, `.sheet(`, `.onTapGesture`, ...) where the app has its own part
 *     for the job, unless the app's own style for that job (`.buttonStyle(...)` with a style part of the app) is applied to that
 *     control or to a view around it, or a `// design-canvas:bespoke <why>` comment on its line or the line above it says why
 *     that one control is one of a kind; a style or a marker excuses the controls it reaches, never the file;
 *   - whatever bespoke lines it has, a look of its own: a color written as a literal (`Color(red:...)`), a layer placed over
 *     the screen (`.ignoresSafeArea`, `.position`), a picture carried as data (`UIImage(data:)`);
 *   - on a question built inside the real screen, a navigation of its own (`NavigationStack`, `TabView`): the screen is around it.
 * Words it shows that the app's code and strings never do are new copy, listed, not refused.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { execFile } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { excusedUses, HAND_DRAWN_CALLS, ownLookCalls, rawCallSites } from "../copies-guard.mjs";
import { codeOf, countRaw, rawTableFor } from "../lang/raw-controls.mjs";
import { swiftFiles, swiftString } from "../lang/swift.mjs";
import { partJob, swiftParts } from "./specimens.mjs";

/** Where the registry is written, under design-canvas/. */
export const REGISTRY_FILE = "generated/ios/CanvasOptions.swift";
/** The one file of a question its options may share elsewhere (`sharedFileOf` in option-lint.mjs); an iPhone option has none. */
const SHARED = "inside.swift";

export const OPTION_PATTERN = /^\d+-[a-z0-9-]+\.swift$/;
export const OPTION = Object.freeze({
  ext: ".swift",
  file: (n, name) => `${n}-${name}.swift`,
  pattern: OPTION_PATTERN,
  idOf: (file) => path.basename(file, ".swift"),
  registry: (options, ctx) => optionRegistry(options, ctx),
});

/** A Swift identifier piece: every character that cannot be in one becomes `_`. */
const ident = (text) => String(text).replace(/[^A-Za-z0-9]/g, "_");
/** The type an option file declares. Unique in the app: the canvas, the question and the option are all in it. */
export const optionTypeName = (slug, question, id) => `Option_${ident(slug)}_${ident(question)}_${ident(id)}`;

/* ------------------------------------------------------------------ the registry */

const REGISTRY_HEAD = [
  "// design-canvas: every exploration option of this app, keyed <canvas>/<question>/<option>, with the options themselves inside.",
  "// Written by the canvas's tools from design-canvas/project/explore/ (option files are changed there, never here). Local to this",
  "// Mac and never committed. Compiled in Debug builds only: a release build has none of it.",
  "",
];

/**
 * The registry (`option.registry`, explore-map.mjs `writeOptionRegistry`): `options` as `[{ slug, question, id, key, file }]`,
 * `file` absolute. Returns `{ file, text }`, `file` relative to design-canvas/. An option file that cannot be read is left out.
 */
export function optionRegistry(options = []) {
  const kept = [];
  for (const one of options) {
    let text;
    try {
      text = readFileSync(one.file, "utf8");
    } catch {
      continue;
    }
    kept.push({ ...one, type: optionTypeName(one.slug, one.question, one.id), text });
  }
  kept.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  const cases = kept.flatMap((one) => [
    `    case ${swiftString(one.key)}:`,
    `      return ${one.type}.states.contains(state) ? AnyView(${one.type}(state: state, props: props)) : nil`,
  ]);
  const bodies = kept.flatMap((one) => [
    "",
    `#sourceLocation(file: ${swiftString(one.file)}, line: 1)`,
    one.text.replace(/\s+$/, ""),
    "#sourceLocation()",
  ]);
  const text = [
    ...REGISTRY_HEAD,
    "#if DEBUG && canImport(UIKit)",
    "import SwiftUI",
    "",
    "@objc(DesignCanvasOptions) final class CanvasOptions: NSObject, DesignCanvasOptionSource {",
    "  static func view(_ key: String, state: String, props: [String: Any]) -> AnyView? {",
    "    switch key {",
    ...cases,
    "    default:",
    "      return nil",
    "    }",
    "  }",
    "}",
    ...bodies,
    "#endif",
    "",
  ].join("\n");
  return { file: REGISTRY_FILE, text };
}

/* ------------------------------------------------------------------ compiler messages, by option */

const posix = (rel) => rel.split(path.sep).join("/");

/**
 * The errors of a build (`compileErrors` in ios/build.mjs: `{ file, real, line, column, message }`) that are in an option file
 * under `canvasDir`, as `{ key, file, line, column, message }`, `file` relative to the project (the folder above `canvasDir`).
 */
export function optionErrors(errors = [], canvasDir) {
  const explore = path.join(canvasDir, "project", "explore");
  const root = path.dirname(canvasDir);
  const out = [];
  for (const error of errors) {
    const at = error.real ?? error.file;
    if (!at) continue;
    const parts = path.relative(explore, at).split(path.sep);
    if (parts.length !== 3 || parts[0].startsWith("..") || !OPTION_PATTERN.test(parts[2])) continue;
    out.push({ key: `${parts[0]}/${parts[1]}/${OPTION.idOf(parts[2])}`, file: posix(path.relative(root, at)), line: error.line, column: error.column, message: error.message });
  }
  return out;
}

/**
 * One line for a build that failed (`prepareApp`'s answer): an option's compiler messages are named by the option and its file,
 * since that is the file to change; any other failure is the build's own words.
 */
export function buildProblem(built, canvasDir) {
  const options = optionErrors(built?.errors ?? [], canvasDir);
  if (options.length === 0) return built?.why ?? "the Debug build failed";
  const listed = options.slice(0, 5).map((one) => `option ${one.key} (${one.file}:${one.line}:${one.column}): ${one.message}`);
  const more = options.length > 5 ? `; and ${options.length - 5} more` : "";
  return `the Debug build failed in an exploration option, so fix the option file: ${listed.join("; ")}${more}`;
}

/* ------------------------------------------------------------------ the check */

/** `swiftc -parse` of a text, as `[{ line, column, message }]` errors; null when Swift is not on this Mac. */
function parseWithSwift(text, name) {
  const dir = mkdtempSync(path.join(tmpdir(), "canvas-swift-option-"));
  const file = path.join(dir, name);
  writeFileSync(file, text);
  return new Promise((resolve) => {
    execFile("xcrun", ["swiftc", "-parse", file], { timeout: 60_000, maxBuffer: 16 * 1024 * 1024 }, (error, stdout, stderr) => {
      rmSync(dir, { recursive: true, force: true });
      if (error && (error.code === "ENOENT" || /unable to find utility|xcrun: error/.test(String(stderr)))) return resolve(null);
      const found = [];
      for (const line of String(stderr ?? "").split("\n")) {
        const hit = /^(.*?):(\d+):(\d+): error: (.+)$/.exec(line.trim());
        if (hit && path.basename(hit[1]) === name) found.push({ line: Number(hit[2]), column: Number(hit[3]), message: hit[4] });
      }
      resolve(found);
    });
  });
}

/** The line a character offset is on, from 1. */
const lineAt = (text, at) => text.slice(0, at).split("\n").length;

/**
 * The declarations at the top of a file (brace depth 0), as `[{ kind, name, at }]`, read from the code with comments and strings
 * blanked. Imports and compiler directives are not declarations.
 */
function topDeclarations(code) {
  const out = [];
  let depth = 0;
  const DECL = /\b(struct|class|enum|actor|protocol|extension|func|let|var|typealias|macro)\s+([A-Za-z_][\w.]*)/y;
  for (let at = 0; at < code.length; at += 1) {
    const char = code[at];
    if (char === "{" || char === "(" || char === "[") depth += 1;
    else if (char === "}" || char === ")" || char === "]") depth = Math.max(0, depth - 1);
    else if (depth === 0 && /[a-z]/.test(char) && (at === 0 || !/[\w.]/.test(code[at - 1]))) {
      DECL.lastIndex = at;
      const hit = DECL.exec(code);
      if (hit) {
        out.push({ kind: hit[1], name: hit[2], at });
        at = DECL.lastIndex - 1;
      }
    }
  }
  return out;
}

/** A static property's value as written (`static let <name> = <value>`), from the original text, or undefined. */
function staticValue(text, name, code = codeOf(text)) {
  const pattern = new RegExp(`\\bstatic\\s+(?:let|var)\\s+${name}\\s*(?::[^=\\n]+)?=\\s*`, "g");
  for (const hit of text.matchAll(pattern)) {
    /* One in a comment is blanked in the code. */
    if (code[hit.index] !== "s") continue;
    return { at: hit.index, rest: text.slice(hit.index + hit[0].length) };
  }
  return undefined;
}

/** A Swift string literal at the start of `rest` (no interpolation), as its text, or null. */
function stringAt(rest) {
  const hit = /^"((?:[^"\\\n]|\\[^(])*)"/.exec(rest);
  return hit ? hit[1].replace(/\\(.)/g, (_, one) => ({ n: "\n", t: "\t", r: "\r", 0: "\0" })[one] ?? one) : null;
}

/** A list of string literals at the start of `rest` (`["default", "empty"]`), or null. */
function stringListAt(rest) {
  const hit = /^\[([^\]]*)\]/.exec(rest);
  if (!hit) return null;
  const items = hit[1].split(",").map((one) => one.trim()).filter(Boolean);
  const out = [];
  for (const item of items) {
    const value = stringAt(item);
    if (value === null || item !== `"${item.slice(1, -1)}"`) return null;
    out.push(value);
  }
  return out;
}

/** Names that read as a part (a control or a piece of a screen), which an option must take from the app or declare itself. */
const PART_LIKE = /^[A-Z]\w*(?:Button|Field|Row|Card|Badge|Chip|Pill|Tag|Cell|Tile|Banner|Bar|Header|Footer|Avatar|Toast|Tab|Pane|Panel|Sheet|Item|Label|Toggle|Picker|Menu|Stepper|Slider|Selector|View)$/;
/** SwiftUI and UIKit types an option may call that read as parts. */
const PLATFORM_NAMES = new Set([
  "Button", "EditButton", "PasteButton", "TextField", "SecureField", "RenameButton", "ShareLink", "Label", "LabeledContent", "Toggle", "Picker", "Menu", "Stepper",
  "Slider", "DatePicker", "MultiDatePicker", "ColorPicker", "PhotosPicker", "ProgressView", "ScrollView", "ContentUnavailableView",
  "AsyncImage", "TabView", "NavigationView", "GroupBox", "ControlGroup", "DisclosureGroup", "OutlineGroup", "TimelineView",
  "GeometryReader", "SignInWithAppleButton", "PayWithApplePayButton", "AnyView", "EmptyView", "TupleView", "MapView", "Tab",
  "UIView", "UILabel", "UIButton", "UIImageView", "UITableViewCell", "UICollectionViewCell", "UIStackView", "UIScrollView",
  "UISearchBar", "UITabBar", "UINavigationBar", "UIToolbar", "UISwitch", "UISlider", "UIStepper", "UITextField", "UITextView",
  "UIDatePicker", "UIPickerView", "UISegmentedControl", "UIActivityIndicatorView", "UIProgressView", "UIPageControl", "UIMenu",
]);
/** The modifiers that apply a style part, by the job the style does. */
const STYLE_MODIFIERS = { button: /\.buttonStyle\s*\(/, toggle: /\.toggleStyle\s*\(/, "text field": /\.textFieldStyle\s*\(/, menu: /\.menuStyle\s*\(/ };
/**
 * Where a style modifier applies: for each `.buttonStyle(...)` (or another job's) in the code, the range of the view it is applied
 * to, `[from, to]` offsets: the expression the modifier follows, back through its chain of calls and their closures. A control
 * inside that range (the view itself, or a view inside its closures) wears the style; one outside it does not.
 */
function styledRanges(code, modifier) {
  const ranges = [];
  const opener = { ")": "(", "}": "{", "]": "[" };
  const matchBack = (at) => {
    const close = code[at];
    let depth = 0;
    for (let k = at; k >= 0; k -= 1) {
      if (code[k] === close) depth += 1;
      else if (code[k] === opener[close]) {
        depth -= 1;
        if (depth === 0) return k;
      }
    }
    return -1;
  };
  for (const hit of code.matchAll(new RegExp(modifier.source, "g"))) {
    const to = hit.index;
    let k = to - 1;
    for (;;) {
      while (k >= 0 && /\s/.test(code[k])) k -= 1;
      if (k < 0) break;
      if (opener[code[k]]) {
        const open = matchBack(k);
        if (open < 0) break;
        k = open - 1;
        continue;
      }
      /* A trailing closure's label (`} label: {`) belongs to the same call. */
      if (code[k] === ":") {
        let j = k - 1;
        while (j >= 0 && /[ \t]/.test(code[j])) j -= 1;
        let i = j;
        while (i >= 0 && /\w/.test(code[i])) i -= 1;
        let before = i;
        while (before >= 0 && /\s/.test(code[before])) before -= 1;
        if (i < j && (code[before] === "}" || code[before] === ")")) {
          k = before;
          continue;
        }
        break;
      }
      if (/\w/.test(code[k])) {
        let i = k;
        while (i >= 0 && /\w/.test(code[i])) i -= 1;
        /* A modifier of the chain (`.padding()`): the chain goes on before it. */
        if (code[i] === ".") {
          k = i - 1;
          continue;
        }
        k = i;
      }
      break;
    }
    ranges.push([k + 1, to]);
  }
  return ranges;
}
/** A navigation of its own: the real screen already has one around a slotted option. */
const OWN_NAVIGATION = /(?<![\w.])(NavigationStack|NavigationView|NavigationSplitView|TabView)\s*[({]/g;
/**
 * A call's first unnamed string, words a person reads (`Text("Paid")`, `PrimaryButton("Pay now")`), except where it names an asset,
 * a color, a key or an address; and the modifiers and labels whose string is read.
 */
const READ_CALLS = /(?<![\w.])(?!(?:Image|UIImage|Color|UIColor|Font|URL|AppStorage|SceneStorage|NSLocalizedString|Notification|Bundle|Logger|UserDefaults)\b)[A-Z]\w*\s*\(\s*"((?:[^"\\\n]|\\[^(])*)"/g;
const READ_MODIFIERS = /\.(?:navigationTitle|alert|confirmationDialog|help|accessibilityLabel|badge)\s*\(\s*"((?:[^"\\\n]|\\[^(])*)"/g;
const READ_LABELS = /\b(?:title|label|placeholder|message|prompt|subtitle|caption|text)\s*:\s*"((?:[^"\\\n]|\\[^(])*)"/g;

/** A short-lived memo of per-project reads (type names, words) so a check run once per option reads the app once. */
const memo = new Map();
const MEMO_MS = 60_000;
function remembered(key, make) {
  const had = memo.get(key);
  if (had && Date.now() - had.at < MEMO_MS) return had.value;
  const value = make();
  memo.set(key, { at: Date.now(), value });
  return value;
}

/** Every type name the app's own Swift files declare. */
function declaredNames(root) {
  return remembered(`names:${root}`, () => {
    const names = new Set();
    for (const file of swiftFiles(root).files) {
      let text;
      try {
        text = readFileSync(path.join(root, file), "utf8");
      } catch {
        continue;
      }
      for (const hit of codeOf(text).matchAll(/\b(?:struct|class|enum|actor|protocol|typealias)\s+([A-Z]\w*)/g)) names.add(hit[1]);
    }
    return names;
  });
}

/** Every word the app's Swift code and string files hold, lowercased and squeezed (the iPhone form of `productWords`). */
function appWords(root) {
  return remembered(`words:${root}`, () => {
    const chunks = [];
    const visit = (dir, depth) => {
      if (depth > 10) return;
      let entries;
      try {
        entries = readdirSync(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const entry of entries) {
        if (entry.name.startsWith(".") || ["design-canvas", "build", "DerivedData", "Pods", "node_modules"].includes(entry.name)) continue;
        const at = path.join(dir, entry.name);
        if (entry.isDirectory()) visit(at, depth + 1);
        else if (entry.isFile() && /\.(swift|strings|stringsdict|xcstrings|plist|json)$/.test(entry.name) && statSync(at).size < 2_000_000) chunks.push(readFileSync(at, "utf8"));
      }
    };
    visit(root, 0);
    return chunks.join("\n").toLowerCase().replace(/\s+/g, " ");
  });
}

const squeeze = (text) => text.toLowerCase().replace(/\s+/g, " ").trim();

/**
 * The app's parts by job, from the component index (`ctx.index`, or `ctx.loadIndex()`): `{ job: { parts: [name], styles: [name] } }`.
 * Null when there is no index to read, and then a raw control is refused as on the web.
 */
async function partsByJob(ctx) {
  let index = ctx.index;
  if (index === undefined && typeof ctx.loadIndex === "function") {
    try {
      index = await ctx.loadIndex();
    } catch {
      index = null;
    }
  }
  if (!index) return null;
  const out = {};
  for (const { name, part } of swiftParts(index)) {
    const job = partJob(name, part);
    if (!job) continue;
    const slot = (out[job] ??= { parts: [], styles: [] });
    (part.kind === "style" ? slot.styles : slot.parts).push(name);
  }
  return out;
}

/**
 * One option file judged (see the header). `ctx` as option-lint.mjs's `optionChecker` hands it (`root`, `canvasDir`, `slug`,
 * `question`, `text`, `shared`, `inScreen`), plus, to override or test: `parse(text, name)` (the Swift parse, null when there is
 * none), `index` or `loadIndex()` (the component index), `names` (the app's declared type names) and `words`.
 */
export async function lintSwiftOption(file, ctx = {}) {
  const { root = ".", canvasDir = path.join(root, "design-canvas"), slug, question = { states: [] }, inScreen = false } = ctx;
  const text = ctx.text ?? readFileSync(file, "utf8");
  const where = posix(path.relative(root, file));
  const problems = [];
  const newCopy = [];
  const say = (line, words) => problems.push(`${where}:${line}: ${words}`);
  if (ctx.shared || path.basename(file) === SHARED)
    return { problems: [`${where}:1: an iPhone option has no shared page file: draw what the options share inside each option, and delete this file`], newCopy, states: [], fields: {}, page: false };

  const parse = ctx.parse ?? parseWithSwift;
  const parsed = await parse(text, path.basename(file));
  for (const one of parsed ?? []) say(one.line, `does not parse: ${one.message}`);

  const code = codeOf(text);
  const id = OPTION.idOf(file);
  const questionId = question.id ?? path.basename(path.dirname(file));
  const expected = optionTypeName(slug ?? path.basename(path.dirname(path.dirname(file))), questionId, id);

  /* One view type at the top, named for the option. */
  const top = topDeclarations(code);
  const own = top.find((one) => one.kind === "struct" && one.name === expected);
  for (const one of top)
    if (one !== own)
      say(
        lineAt(text, one.at),
        `declares ${one.kind} ${one.name} at the top of the file: an option is compiled inside the registry with every other option of the app, so it declares one type, ${expected}, and puts its helpers inside it`,
      );
  if (!own) say(1, `declares no struct ${expected}: View, the one view the registry draws for this option`);
  else {
    const head = code.slice(own.at, code.indexOf("{", own.at));
    if (!/:\s*[^{]*\bView\b/.test(head)) say(lineAt(text, own.at), `${expected} is not a View: declare it as struct ${expected}: View`);
    const state = /\b(?:let|var)\s+state\s*:\s*String\b/.exec(code);
    const props = /\b(?:let|var)\s+props\s*:\s*\[\s*String\s*:\s*Any\s*\]/.exec(code);
    if (!state || !props) say(lineAt(text, own.at), `${expected} needs \`let state: String\` and \`let props: [String: Any]\`: the registry makes it with ${expected}(state:props:)`);
    else if (props.index < state.index) say(lineAt(text, props.index), "`state` is declared after `props`: declare `state` first, as the registry passes them");
  }

  /* The words beside the option, and the states it draws. */
  const fields = {};
  for (const key of question.notes ? ["label", "note", "pros", "cons"] : ["label", "note"]) {
    const found = staticValue(text, key);
    const value = found ? stringAt(found.rest) : null;
    if (value === null) say(found ? lineAt(text, found.at) : 1, `has no \`static let ${key} = "..."\` written as plain text`);
    else fields[key] = value;
  }
  const statesAt = staticValue(text, "states");
  const rendered = statesAt ? stringListAt(statesAt.rest) : null;
  const statesLine = statesAt ? lineAt(text, statesAt.at) : 1;
  if (rendered === null) say(statesLine, '`static let states = ["..."]` lists no states as plain text, one per state the question map names');
  const named = (question.states ?? []).map((one) => one.id);
  const required = question.options === 1 || question.allStates === true ? named : named.slice(0, 1);
  for (const one of rendered ? required : [])
    if (!rendered.includes(one)) say(statesLine, required.length === 1 ? `draws no "${one}", the main state every option is drawn in first` : `draws no "${one}", a state the question map names`);
  for (const one of rendered ?? []) if (!named.includes(one)) say(statesLine, `draws "${one}", which the question map does not name: add it to the map or take it out`);

  let page = false;
  const pageAt = staticValue(text, "page");
  if (pageAt) {
    const word = /^(true|false)\b/.exec(pageAt.rest)?.[1];
    const address = stringAt(pageAt.rest);
    if (word === "true") page = true;
    else if (address !== null && /^\/[^?#\s]*$/.test(address)) page = address;
    else if (word !== "false") say(lineAt(text, pageAt.at), "`page` is `true` or the address of the page the option stands for, like \"/orders\"");
    if (page && inScreen)
      say(lineAt(text, pageAt.at), "this question's options are built inside the real screen (the map's slot), never on a page of their own: take `page` out");
  }

  /* Parts from nowhere. */
  const names = ctx.names ?? declaredNames(root);
  const local = new Set([...code.matchAll(/\b(?:struct|class|enum|actor|typealias)\s+([A-Z]\w*)/g)].map((hit) => hit[1]));
  const reported = new Set();
  for (const hit of code.matchAll(/(?<![\w.])([A-Z]\w*)\s*(?:<[^<>()]*>)?\s*[({]/g)) {
    const name = hit[1];
    if (reported.has(name) || !PART_LIKE.test(name) || PLATFORM_NAMES.has(name) || names.has(name) || local.has(name) || name === expected) continue;
    reported.add(name);
    say(lineAt(text, hit.index), `${name} is declared nowhere in the app: use the app's own part (components.mjs find), or declare it inside ${expected}`);
  }

  /* Raw controls where the app has its own part, and a tap handler on something that is no control. Each call is judged on its
     own: the app's style for its job applied to it or to a view around it keeps it, and a bespoke line keeps the one call it
     reaches; neither ever keeps the file. */
  const table = { ...rawTableFor("ios").swift, ...Object.fromEntries(HAND_DRAWN_CALLS.swift.map((name) => [name, "button"])) };
  const counted = countRaw(text, table, "swift");
  for (const name of HAND_DRAWN_CALLS.swift) {
    const found = rawCallSites(code, [name], { swift: true }).length;
    if (found > 0) counted[name] = found;
  }
  const byJob = Object.keys(counted).length > 0 ? await partsByJob(ctx) : {};
  const sites = rawCallSites(code, Object.keys(counted), { swift: true }).map((one) => ({ ...one, line: lineAt(text, one.at) }));
  const excused = excusedUses(text, sites);
  for (const [name, count] of Object.entries(counted)) {
    const job = table[name];
    const theirs = byJob === null ? null : byJob[job];
    if (byJob !== null && !theirs) continue;
    const styled = theirs?.styles.length > 0 && STYLE_MODIFIERS[job] ? styledRanges(code, STYLE_MODIFIERS[job]) : [];
    const own = sites.filter((one) => one.name === name);
    const kept = own.filter((one) => excused.has(one) || styled.some(([from, to]) => one.at >= from && one.at < to));
    if (count <= kept.length) continue;
    const at = own.find((one) => !kept.includes(one))?.at ?? new RegExp(`(?<![\\w.])${name.replace(/^\./, "\\.")}\\s*(?:<[^<>()]*>)?\\s*[({]`).exec(code)?.index ?? 0;
    const use = theirs ? ` (${[...theirs.parts, ...theirs.styles].slice(0, 3).join(", ")})` : "";
    say(
      lineAt(text, at),
      `a raw ${name.replace(/^\./, ".")}: the app draws this job (${job}) with its own part${use}, so use that part, or say why this one is one of a kind (// design-canvas:bespoke <why>)`,
    );
  }

  /* A look of its own, whatever bespoke lines it has. */
  for (const one of ownLookCalls(code, "swift")) say(lineAt(text, one.at), one.line);

  /* Built inside the real screen: nothing may draw its navigation again. */
  if (inScreen)
    for (const hit of code.matchAll(OWN_NAVIGATION))
      say(lineAt(text, hit.index), `a ${hit[1]} of its own: the real screen is drawn around this option, so draw only what the option changes`);

  /* New copy: words a person reads that the app never shows. */
  const words = ctx.words ?? appWords(root);
  const skip = new Set(Object.values(fields));
  for (const pattern of [READ_CALLS, READ_MODIFIERS, READ_LABELS])
    for (const hit of text.matchAll(pattern)) {
      const value = hit[1];
      /* A call written inside a comment is blanked in the code: it is no copy. */
      if (code[hit.index] !== text[hit.index]) continue;
      if (!value || !/\p{L}/u.test(value) || skip.has(value) || words.includes(squeeze(value))) continue;
      newCopy.push(value);
    }

  return { problems, newCopy: [...new Set(newCopy)], states: rendered ?? [], fields, page };
}
