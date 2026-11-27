/**
 * design-canvas — the Flutter adapter, loaded by `adapterFor` (platforms/index.mjs) for every project `platformOf` calls
 * "flutter" (a pubspec.yaml on the Flutter SDK). The app is photographed on a phone while it runs from the canvas's own
 * entrypoint, which needs no change to lib/:
 *
 *   flutter run -d <device> -t design-canvas/flutter/canvas_main.dart \
 *     --pid-file design-canvas/rounds/flutter.pid --vmservice-out-file design-canvas/rounds/vm-service.txt
 *
 * The canvas never builds the app (a Flutter build takes minutes): the person or the agent starts it once with that command, and
 * the tools reach it through its VM service (drivers/flutter.mjs) and signal that `flutter run` to reload or restart it.
 *
 *   capabilities    the phone's tools (device capture and explorer, Open proved on the device), every exploration and Design
 *                   System feature: the slot and option pages are drawn by the canvas's part in the app, the network rules and
 *                   aborted saves live there too (HttpOverrides), and the driver draws each part alone (toImage). Saves count as
 *                   stopped per project (`abortsWritesFor`): only when every request the app sends goes through dart:io
 *   option          `<n>_<name>.dart` (Dart file names take underscores; the id stays `<n>-<name>`), each exporting
 *                   `const OptionInfo option` and `final Map<String, CanvasOptionState> states`; the registry is
 *                   design-canvas/generated/explore.dart, which canvas_main.dart hands the canvas when the app starts
 *   lintOption      the `.tsx` check's rules read on Dart (`lintDartOption`), with no Dart SDK
 *   routeFiles      go_router's paths and a Navigator's named routes (lang/dart.mjs `dartRoutes`), a GoRoute that only redirects left out
 *   sourceIndex     the widgets under lib/ (lang/dart.mjs `dartIndex`)
 *   rawControls     Flutter's own controls (`ElevatedButton`, `TextField`, `AlertDialog`, ...), from lang/raw-controls.mjs, by job
 *   installPlan     the entrypoint, the in-app file, the registry and states starters, a README with the run command; a new canvas
 *                   photographs on the iPhone simulator through the flutter driver; nothing in lib/ changes
 *   prepare         before a run: a hot reload (SIGUSR1) when only lib/ changed since the app last took a change, a hot restart
 *                   (SIGUSR2) when the canvas's own Dart files did, since the options and states are read once when the app starts
 *   openDriver      the flutter driver, through which a frame after a `relaunchAfter` one starts the app again (`relaunch`)
 *   slot            the two local lines that draw an option in place of an element of a lib/ file, and their import, which names
 *                   design_canvas.dart by its absolute `file:` address
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { excusedUses, HAND_DRAWN_CALLS, ownLookCalls } from "../copies-guard.mjs";
import { deviceKindOf } from "../device/index.mjs";
import { DEFAULT_TARGET, DEFAULT_VM_SERVICE, flutterRunCommand } from "../drivers/flutter.mjs";
import { openDriver as openNamedDriver } from "../drivers/index.mjs";
import { callArgs, dartFiles, dartIndex, dartRoutes, lineAt, matchClose, packageOf, readDart, stringAt, topLevel } from "../lang/dart.mjs";
import { codeOf, countRaw, RAW_CONTROLS } from "../lang/raw-controls.mjs";

const SKILL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const LOCAL = "design-canvas:local";

/** The canvas's files inside a Flutter app, by skill path. */
export const IN_APP = Object.freeze({
  runtime: "stubs/flutter/design_canvas.dart",
  main: "stubs/flutter/canvas_main.dart",
  registry: "stubs/flutter/explore.starter.dart",
  states: "stubs/flutter/states.starter.dart",
});
/** Where they sit in the project. */
const RUNTIME_FILE = "design-canvas/flutter/design_canvas.dart";
const REGISTRY_FILE = "generated/explore.dart";
const STATES_FILE = "design-canvas/project/states.dart";

/**
 * The text size of the Large text column: the iPhone lane's (`.dynamicTypeSize(.accessibility2)`), whose body text is 33 points
 * where the default is 17. Flutter on iOS scales text by the body size over 17, so this is the size an iPhone draws at that
 * setting, and the two lanes' Large text columns compare.
 */
export const LARGE_TEXT_SCALE = 33 / 17;

/** Where prepare records the app it last brought current: `{ session, at }` (rounds/ is the canvas's own working folder). */
export const RELOAD_RECORD = "flutter-reload.json";

const posix = (rel) => rel.split(path.sep).join("/");
const oneLine = (text) => String(text ?? "").replace(/\s*\n\s*/g, " ").trim();
const readText = (file) => {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return null;
  }
};

/* ------------------------------------------------------------------ option files and their registry */

const OPTION_PATTERN = /^\d+_[a-z0-9_]+\.dart$/;
/** An option's file name: its number and name, the name's hyphens as underscores. */
export const optionFile = (n, name) => `${n}_${String(name).replace(/-/g, "_")}.dart`;
/** An option's id from its file: `2_by_channel.dart` is `2-by-channel`. */
export const optionId = (file) => path.basename(file, ".dart").replace(/_/g, "-");

/** A Dart string literal of `value`, single-quoted. */
const dartString = (value) => `'${String(value).replace(/\\/g, "\\\\").replace(/'/g, "\\'").replace(/\$/g, "\\$")}'`;

/**
 * The registry's text: every option file imported by its path from design-canvas/generated/, listed by `<canvas>/<question>/<option>`.
 * canvas_main.dart hands it to the canvas when the app starts, so a new round's options arrive by a hot restart.
 */
export function registryText(options) {
  const imports = options.map((one, at) => `import ${dartString(`../project/explore/${one.slug}/${one.question}/${path.basename(one.file)}`)} as o${at + 1};`);
  const entries = options.map((one, at) => `  ${dartString(one.key)}: CanvasOption(info: o${at + 1}.option, states: o${at + 1}.states),`);
  return `// design-canvas: the exploration options this build holds, by \`<canvas>/<question>/<option>\`. Written by each round from the
// option files under design-canvas/project/explore/; never edited by hand. canvas_main.dart hands this map to the canvas when the
// app starts, so the canvas's prepare step sends a hot restart once it changes.
//
// DELETE WITH: the design-canvas/ folder.

import '../flutter/design_canvas.dart';
${imports.length ? `${imports.join("\n")}\n` : ""}
final Map<String, CanvasOption> canvasOptions = <String, CanvasOption>{${entries.length ? `\n${entries.join("\n")}\n` : ""}};
`;
}

export const OPTION = {
  ext: ".dart",
  file: optionFile,
  pattern: OPTION_PATTERN,
  idOf: optionId,
  registry: (options) => ({ file: REGISTRY_FILE, text: registryText(options) }),
};

/* ------------------------------------------------------------------ the option check */

/** Named arguments whose words a person reads, and the widgets whose first argument is words. */
const READ_ARGS = new Set(["label", "title", "subtitle", "text", "hintText", "labelText", "helperText", "errorText", "tooltip", "message", "semanticLabel", "semanticsLabel", "placeholder"]);
const TEXT_WIDGETS = new Set(["Text", "SelectableText", "TextSpan"]);
/** The SDK's own packages, always there for a Flutter app. */
const SDK_PACKAGES = new Set(["flutter", "flutter_test", "flutter_localizations", "flutter_web_plugins", "flutter_driver", "integration_test", "sky_engine"]);

/** Every word the app's Dart files and its translations hold, lowercased and squeezed, read once per project and run. */
const wordsCache = new Map();
function appWords(root) {
  if (wordsCache.has(root)) return wordsCache.get(root);
  const chunks = [];
  for (const file of dartFiles(root).files) chunks.push(readText(path.join(root, file)) ?? "");
  const arbs = (dir, depth = 0) => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const one of entries) {
      if (one.name.startsWith(".") || one.name === "build") continue;
      const at = path.join(dir, one.name);
      if (one.isDirectory() && depth < 4) arbs(at, depth + 1);
      else if (one.isFile() && one.name.endsWith(".arb")) chunks.push(readText(at) ?? "");
    }
  };
  arbs(path.join(root, "lib"));
  arbs(path.join(root, "l10n"));
  const words = chunks.join("\n").toLowerCase().replace(/\s+/g, " ");
  wordsCache.set(root, words);
  return words;
}
const squeeze = (text) => text.toLowerCase().replace(/\s+/g, " ").trim();

/** The top-level declaration of `name` in a file read: `{ at, valueAt, end }` (where its initializer starts), or null. */
function declarationOf(read, name) {
  for (const span of topLevel(read.code)) {
    const text = read.code.slice(span.start, span.end);
    const found = new RegExp(`^(?:@[\\w.]+\\s*)*(?:(?:const|final|var|late)\\s+)*(?:[A-Za-z_][\\w.]*(?:<[^=;]*>)?\\??\\s+)?${name}\\s*=(?!=)`).exec(text);
    if (found) {
      let valueAt = span.start + found[0].length;
      while (/\s/.test(read.code[valueAt] ?? "")) valueAt += 1;
      return { at: span.start, valueAt, end: span.end };
    }
  }
  return null;
}

/** The parentheses of the first call of `callee` in `[from, to)`, or null. */
function callIn(code, callee, from, to) {
  const found = new RegExp(`(?<![\\w$.])(?:const\\s+)?${callee}\\s*\\(`, "g");
  found.lastIndex = from;
  const hit = found.exec(code);
  if (!hit || hit.index >= to) return null;
  const open = hit.index + hit[0].length - 1;
  const close = matchClose(code, open);
  return close < 0 ? null : { open, close };
}

/** Where a project path lands for an option: `file` resolved from the option's folder, project-relative, posix. */
const projectRel = (root, at) => posix(path.relative(root, at));

/**
 * Why one import of an option would break the build or the app, or null. `dart:` and the SDK's packages are always there; the
 * app's own `package:` must name a file under lib/; another package must be among pubspec.yaml's dependencies. A relative import
 * must land inside the project, never in lib/ (Dart would load that library a second time, by its path, beside the app's own
 * `package:` one: two of every type and every singleton), and never in the canvas's own files outside explore/ but the in-app file.
 */
function importProblem(spec, file, root, pkg) {
  if (spec.startsWith("dart:")) return null;
  if (spec.startsWith("package:")) {
    const [name, ...rest] = spec.slice("package:".length).split("/");
    if (SDK_PACKAGES.has(name)) return null;
    if (name === pkg.name) {
      const target = path.join("lib", ...rest);
      return existsSync(path.join(root, target)) ? null : `imports "${spec}", which does not resolve to a file (${posix(target)}), so the build would break`;
    }
    return pkg.dependencies.has(name) ? null : `imports the package "${name}", which is not among the dependencies in pubspec.yaml, so the build would break`;
  }
  if (/^[a-z][\w+.-]*:/i.test(spec)) return `imports "${spec}" by its ${spec.split(":")[0]}: address: an option imports by package: or a relative path`;
  const target = path.resolve(path.dirname(file), spec);
  if (!existsSync(target)) return `imports "${spec}", which does not resolve to a file, so the build would break`;
  const at = projectRel(root, target);
  if (at.startsWith("../") || path.isAbsolute(at)) return `imports "${spec}", a file outside the project, so the build would break`;
  if (at.startsWith("lib/"))
    return `imports "${spec}", a file of lib/, by its path: Dart would load a second copy of it beside the app's own, so import it as package:${pkg.name ?? "<app>"}/${at.slice(4)}`;
  if (at.startsWith("design-canvas/") && !at.startsWith("design-canvas/project/explore/") && at !== RUNTIME_FILE)
    return `imports "${spec}" from the canvas's own files outside explore/: an option imports only the product's files, its exploration's files and ${RUNTIME_FILE}`;
  return null;
}

/** Every raw control call an option makes: `{ name, at }` in source order. */
function rawUses(read, table) {
  const out = [];
  for (const name of Object.keys(countRaw(read.src, table, "dart")))
    for (const found of read.code.matchAll(new RegExp(`(?<![\\w$.])(?<!\\b(?:class|extends)\\s+)${name}(?:\\.[a-z]\\w*)?\\s*(?:<[^<>()]*>)?\\s*\\(`, "g")))
      out.push({ name, at: found.index });
  return out.sort((a, b) => a.at - b.at);
}

/** The words an option prints: string literals a Text draws first, or handed to an argument a person reads; never the option's own record. */
function wordsShown(read, skip) {
  const shown = [];
  const take = (at) => {
    if (skip.some((span) => at >= span.start && at < span.end)) return;
    const literal = stringAt(read.src, at);
    if (literal?.plain && /\p{L}/u.test(literal.value)) shown.push({ at, value: literal.value.replace(/\s+/g, " ").trim() });
  };
  for (const found of read.code.matchAll(/(?<![\w$.])(?:const\s+)?([A-Z]\w*)(?:\.\w+)?\s*\(/g)) {
    const open = found.index + found[0].length - 1;
    const close = matchClose(read.code, open);
    if (close < 0) continue;
    const args = callArgs(read.src, read.code, open, close);
    if (TEXT_WIDGETS.has(found[1]) && args.positional[0] && /^r?['"]/.test(args.positional[0].text)) take(args.positional[0].at);
    for (const [key, value] of Object.entries(args.named)) if (READ_ARGS.has(key) && /^r?['"]/.test(value.text)) take(value.at);
  }
  const seen = new Set();
  return shown.sort((a, b) => a.at - b.at).filter((one) => !seen.has(one.at) && seen.add(one.at)).map((one) => one.value);
}

/**
 * One Dart option file judged, as the `.tsx` check judges its own (option-lint.mjs): `{ problems, newCopy, states, fields, page }`.
 * `ctx` is option-lint's: `root`, `question`, `text`, `words`, `shared`, `inScreen`, `adapter`. Read with no Dart SDK; an import the
 * patterns cannot see past (a conditional import) is left to the compiler.
 */
export function lintDartOption(file, ctx) {
  const { root, question, shared = false, inScreen = false } = ctx;
  const text = ctx.text ?? readText(file) ?? "";
  const where = projectRel(root, file);
  const problems = [];
  const say = (at, line) => problems.push(`${where}:${at === null ? 1 : lineAt(text, at)}: ${line}`);
  const read = readDart(text);
  const pkg = packageOf(root);

  /* Imports first: one that does not resolve breaks the registry, and so every option and every slotted screen. */
  for (const one of read.imports) {
    const broken = importProblem(one.spec, file, root, pkg);
    if (broken) say(one.at, broken);
  }
  const reachesRuntime = read.imports.some((one) => one.spec.endsWith("flutter/design_canvas.dart") && !one.spec.startsWith("file:"));
  if (/(?<![\w$.])OptionInfo\b|\bCanvasOptionState\b/.test(read.code) && !reachesRuntime) say(null, `uses OptionInfo, and imports no ${RUNTIME_FILE}, where it is`);

  const table = {
    ...(ctx.adapter?.rawControls ? Object.fromEntries(Object.entries(ctx.adapter.rawControls).flatMap(([job, names]) => names.map((name) => [name, job]))) : RAW_CONTROLS.flutter),
    /* A press handler around something that is no control is a button drawn by hand. */
    ...Object.fromEntries(HAND_DRAWN_CALLS.dart.map((name) => [name, "button"])),
  };
  /* A bespoke line excuses one call, the one on its line or the next line of code, never the file; each control is named once,
     at its first call kept. */
  const uses = rawUses(read, table).map((one) => ({ ...one, line: lineAt(text, one.at) }));
  const excused = excusedUses(text, uses);
  const reported = new Set();
  for (const one of uses) {
    if (excused.has(one) || reported.has(one.name)) continue;
    reported.add(one.name);
    const what = HAND_DRAWN_CALLS.dart.includes(one.name) ? `a hand-drawn control (${one.name})` : `a raw ${one.name}`;
    say(
      one.at,
      `${what}: the product draws this job with its own part, so use that part (components.mjs find "${table[one.name]}"), or say why this one is one of a kind (// design-canvas:bespoke <why>)`,
    );
  }
  /* A look of its own, whatever bespoke lines it has. */
  for (const one of ownLookCalls(read.code, "dart")) say(one.at, one.line);

  if (inScreen && shared)
    say(null, "draws a page around the options, but this question's options are built inside the real screen (the map's slot), which is already around them: delete this file");

  const optionAt = declarationOf(read, "option");
  const pageAt = declarationOf(read, "page");
  const words = `${ctx.words ?? ""} ${appWords(root)}`;
  const newCopy = [...new Set(wordsShown(read, [optionAt, pageAt].filter(Boolean).map((one) => ({ start: one.at, end: one.end }))).filter((value) => !words.includes(squeeze(value))))];
  if (shared) return { problems, newCopy, states: [], fields: {}, page: false };

  /* `option`: its words as plain text, and whether it is a whole page. */
  const fields = {};
  let page = false;
  let pageArgAt = null;
  const info = optionAt ? callIn(read.code, "OptionInfo", optionAt.valueAt, optionAt.end) : null;
  if (!info) say(null, "exports no `option` (const OptionInfo option = OptionInfo(label: ..., note: ...))");
  else {
    const args = callArgs(read.src, read.code, info.open, info.close).named;
    for (const [key, value] of Object.entries(args)) {
      const literal = /^r?['"]/.test(value.text) ? stringAt(read.src, value.at) : null;
      if (literal?.plain) fields[key] = literal.value;
    }
    if (args.page?.text === "true") {
      page = true;
      pageArgAt = args.page.at;
    }
    for (const key of question.notes ? ["label", "note", "pros", "cons"] : ["label", "note"]) if (typeof fields[key] !== "string") say(optionAt.at, `\`option\` has no "${key}" written as plain text`);
  }

  /* `states`: exactly the map's states, the first one always. */
  const statesAt = declarationOf(read, "states");
  const rendered = [];
  const mapOpen = statesAt ? read.code.indexOf("{", statesAt.valueAt) : -1;
  const mapClose = mapOpen >= 0 && mapOpen < statesAt.end ? matchClose(read.code, mapOpen) : -1;
  if (mapClose < 0) say(null, "exports no `states` map, one draw per state the question map names");
  else {
    let depth = 0;
    for (let at = mapOpen + 1; at < mapClose; at += 1) {
      const c = read.code[at];
      if (c === "(" || c === "[" || c === "{") depth += 1;
      else if (c === ")" || c === "]" || c === "}") depth -= 1;
      else if (depth === 0 && (c === "'" || c === '"')) {
        const literal = stringAt(read.src, at);
        if (!literal) continue;
        let next = literal.end;
        while (/\s/.test(read.src[next] ?? "")) next += 1;
        if (read.src[next] === ":") rendered.push(literal.value);
        at = literal.end - 1;
      }
    }
  }
  const named = (question.states ?? []).map((one) => one.id);
  const required = question.options === 1 || question.allStates === true ? named : named.slice(0, 1);
  if (mapClose >= 0) {
    for (const id of required)
      if (!rendered.includes(id)) say(statesAt.at, required.length === 1 ? `draws no "${id}", the main state every option is drawn in first` : `draws no "${id}", a state the question map names`);
    for (const id of rendered) if (!named.includes(id)) say(statesAt.at, `draws "${id}", which the question map does not name: add it to the map or take it out`);
  }

  /* A whole page: `page: true` in the option, or `const String page = '/<address>'` naming the page it stands for. */
  if (pageAt) {
    const literal = stringAt(read.src, pageAt.valueAt);
    if (literal?.plain && /^\/[^?#\s]*$/.test(literal.value)) page = literal.value;
    else if (literal?.plain) say(pageAt.at, `\`page\` is "${literal.value}": an app address like "/tasks", with no query`);
    else say(pageAt.at, "`page` is the address of the page the option stands for, written as plain text");
  }
  if (inScreen && (pageAt || pageArgAt !== null))
    say(
      pageAt?.at ?? pageArgAt,
      "this question's options are built inside the real screen (the map's slot), never on a page of their own: take `page` out; a page of its own only when the reviewer asks for one (\"standalone\": true in the map)",
    );

  return { problems, newCopy, states: rendered, fields, page };
}

/* ------------------------------------------------------------------ routes */

/** A route's two halves joined, as dartRoutes joins them: a child's relative path under its parent's, an absolute one as written. */
const joinRoute = (parent, child) => (child.startsWith("/") ? child : `${parent && parent !== "/" ? parent.replace(/\/+$/, "") : ""}/${child}`);

/**
 * The paths of one file's GoRoutes, as `{ pages, redirects }`: a GoRoute that only redirects (a `redirect:` and no `builder:` or
 * `pageBuilder:`) is no page of its own, since opening it lands on another route; its nested routes still are.
 */
function goRouteKinds(text) {
  const read = readDart(text);
  const calls = [];
  for (const found of read.code.matchAll(/(?<![\w$.])GoRoute\s*\(/g)) {
    const open = found.index + found[0].length - 1;
    const close = matchClose(read.code, open);
    if (close < 0) continue;
    const named = callArgs(read.src, read.code, open, close).named;
    const literal = named.path ? stringAt(read.src, named.path.at) : null;
    calls.push({ open, close, path: literal?.plain ? literal.value : null, redirectOnly: Boolean(named.redirect) && !named.builder && !named.pageBuilder });
  }
  const pages = new Set();
  const redirects = new Set();
  for (const call of calls) {
    if (call.path === null) continue;
    let full = "/";
    for (const parent of calls.filter((one) => one !== call && one.open < call.open && one.close > call.close && one.path !== null).sort((a, b) => a.open - b.open)) full = joinRoute(full, parent.path);
    (call.redirectOnly ? redirects : pages).add(joinRoute(full, call.path));
  }
  return { pages, redirects };
}

/** The app's pages (the adapter's `routeFiles`): dartRoutes's list without a GoRoute that only redirects. */
export function pageRoutes(root) {
  const kinds = new Map();
  const kindsOf = (file) => {
    if (!kinds.has(file)) {
      let text = "";
      try {
        text = readFileSync(path.join(root, file), "utf8");
      } catch {
        /* Gone since the listing: nothing of it is a redirect. */
      }
      kinds.set(file, goRouteKinds(text));
    }
    return kinds.get(file);
  };
  return dartRoutes(root).filter((one) => {
    const { pages, redirects } = kindsOf(one.file);
    return !redirects.has(one.route) || pages.has(one.route);
  });
}

/* ------------------------------------------------------------------ the slot */

/**
 * The slot's import line for a file under lib/: design_canvas.dart named by its absolute `file:` address. A lib/ file cannot reach
 * it by a relative path (it sits outside lib/, and lib/ files are loaded by `package:`), and the address is the one canvas_main.dart
 * reaches it by, run from its path, so the slot and the entrypoint share one library. The project's real path is used, as
 * `flutter run` names the entrypoint by it. A local line: the address is this machine's.
 */
export function slotImportLine(root) {
  let base = path.resolve(root);
  try {
    base = realpathSync(base);
  } catch {
    /* A project not on disk yet keeps its path as given. */
  }
  return `import '${pathToFileURL(path.join(base, RUNTIME_FILE)).href}'; // ${LOCAL}`;
}

/** The slot's lines, in the form option rounds name them: the import, the line before the element and the line after it. */
export const SLOT = {
  file: RUNTIME_FILE,
  imports: (root) => [slotImportLine(root)],
  open: (name) => `CanvasSlot(name: ${dartString(name)}, props: <String, Object?>{ <the values the options need> }, child: // ${LOCAL}`,
  close: `), // ${LOCAL}`,
};

/* ------------------------------------------------------------------ the install plan */

/**
 * The app's own main, as canvas_main.dart imports it: `{ file, args }`, `file` under lib/ (lib/main.dart when it declares main,
 * else the first file that does), `args` when main takes the command line's arguments. `file` is null when no file declares one.
 */
function appMain(root) {
  /* A top-level main starts its line; a call of main inside a function is indented. */
  const declares = (text) => /^(?:(?:void|Future<void>|FutureOr<void>|dynamic)\s+)?main\s*\(([^)]*)\)/m.exec(codeOf(text));
  const files = ["lib/main.dart", ...dartFiles(root).files.filter((file) => file !== "lib/main.dart").sort((a, b) => a.split("/").length - b.split("/").length || (a < b ? -1 : 1))];
  for (const file of files) {
    const text = readText(path.join(root, file));
    const found = text === null ? null : declares(text);
    if (found) return { file, args: found[1].trim() !== "" };
  }
  return { file: null, args: false };
}

/** canvas_main.dart for this app: the stub with the app's package and main written in. `problem` when it cannot be written right. */
export function canvasMainText(root, skill = SKILL) {
  const stub = readFileSync(path.join(skill, IN_APP.main), "utf8");
  const { name } = packageOf(root);
  const main = appMain(root);
  const problems = [];
  if (!name) problems.push("pubspec.yaml names no package (`name:`), so design-canvas/flutter/canvas_main.dart cannot import the app's main: add it, then run this installer again");
  if (!main.file) problems.push("no file under lib/ declares main(), so design-canvas/flutter/canvas_main.dart cannot start the app: run this installer again once it does");
  const spec = `package:${name ?? "__APP_PACKAGE__"}/${(main.file ?? "lib/main.dart").slice(4)}`;
  let text = stub.replace(/^import 'package:__APP_PACKAGE__\/main\.dart' as app;$/m, `import '${spec}' as app;`);
  if (main.args) text = text.replace(/^(\s*)app\.main\(\);$/m, "$1app.main(const <String>[]);");
  return { text, problems };
}

/** The README the install leaves beside the canvas's files: how the app runs for the canvas. */
function readmeText(command) {
  return `# Design canvas

The canvas photographs this Flutter app on a phone while it runs from the canvas's own entrypoint,
design-canvas/flutter/canvas_main.dart, which starts the app's own main with the canvas installed first. Nothing in lib/
changes for it.

Start the app this way once, and leave it running while the canvas works:

    ${command}

\`flutter devices\` names the device ids. The canvas never builds the app: its tools reach the running app through the VM
service address flutter run writes, and send it a hot reload or a hot restart through the pid file when its Dart files change.
`;
}

/** Is the states file missing, or still the starter's empty map? */
function statesEmpty(root) {
  const text = readText(path.join(root, STATES_FILE));
  if (text === null) return true;
  const read = readDart(text);
  const at = declarationOf(read, "canvasStates");
  if (!at) return true;
  const open = read.code.indexOf("{", at.valueAt);
  const close = open >= 0 ? matchClose(read.code, open) : -1;
  return close < 0 || read.code.slice(open + 1, close).trim() === "";
}

/**
 * What the canvas puts into a Flutter app (`installPlan`, scripts/in-project.mjs): its entrypoint and in-app file, kept current;
 * the registry and the states file, the starters until a round or the team writes them; the README with the run command. No line
 * goes into lib/. A new canvas photographs on the iPhone simulator through the flutter driver.
 */
function installPlan(ctx) {
  const { root, skill = SKILL, needs = {}, settings = null, fresh = false } = ctx;
  const settingsNow = fresh ? { simulator: { driver: "flutter" } } : (settings ?? {});
  const main = canvasMainText(root, skill);
  const command = flutterRunCommand({ root, settings: settingsNow, device: { platform: deviceKindOf(settingsNow, "flutter") } });
  const files = [
    { path: RUNTIME_FILE, from: IN_APP.runtime },
    { path: DEFAULT_TARGET, text: main.text },
    { path: `design-canvas/${REGISTRY_FILE}`, from: IN_APP.registry, overwrite: false },
    { path: STATES_FILE, from: IN_APP.states, overwrite: false },
    { path: "design-canvas/README.md", text: readmeText(command), overwrite: false },
  ];
  const todo = [...main.problems];
  const vmService = settingsNow?.flutter?.vmService ?? path.join(root, DEFAULT_VM_SERVICE);
  if (!existsSync(path.isAbsolute(vmService) ? vmService : path.join(root, vmService)))
    todo.push(`start the app for the canvas and leave it running (the canvas never builds it; design-canvas/README.md says the same): ${command}`);
  if (needs.pin && statesEmpty(root))
    todo.push(
      `a screen declares a state: write its pin in ${STATES_FILE}, one entry per state the declaration names, setting the app's stores before its root is built again (the starter there says how)`,
    );
  return { files, localLines: [], todo, settings: fresh ? settingsNow : {}, kit: ["types.ts", "system.ts"] };
}

/* ------------------------------------------------------------------ the driver, and prepare */

/**
 * The driver with a relaunch: `open({ relaunch: true, ... })` restarts the app first (a hot restart, which also resets what lives
 * outside the widget tree), then opens the frame fresh; `fresh` alone only rebuilds the app's root, as the in-app part does on
 * every fresh open. A driver with no restart is handed back as it is.
 */
export function relaunching(driver) {
  if (typeof driver?.restart !== "function") return driver;
  return {
    ...driver,
    async open(args = {}) {
      const { relaunch = false, ...rest } = args;
      if (!relaunch) return driver.open(rest);
      const restarted = await driver.restart();
      if (!restarted?.ok) return { ok: false, why: `the app could not start again before this frame: ${oneLine(restarted?.why ?? "no reason given")}` };
      return driver.open({ ...rest, fresh: true });
    },
  };
}

/** The app driver for a Flutter app: the one the settings name (the flutter driver by default), with a relaunch. */
async function openDriver(ctx = {}) {
  return relaunching(await openNamedDriver({ ...ctx, platform: "flutter" }));
}

/** The Dart files of the app (lib/) and of the canvas (its flutter/, generated/ and project/ folders), each with its modification time. */
function dartStamps(root, canvasDir) {
  const out = {};
  const stamp = (rel) => {
    try {
      out[rel] = statSync(path.join(root, rel)).mtimeMs;
    } catch {
      /* Gone between the listing and the read: not there. */
    }
  };
  for (const file of dartFiles(root).files) stamp(file);
  const walk = (rel) => {
    let entries;
    try {
      entries = readdirSync(path.join(root, rel), { withFileTypes: true });
    } catch {
      return;
    }
    for (const one of entries) {
      const at = `${rel}/${one.name}`;
      if (one.isDirectory()) walk(at);
      else if (one.isFile() && one.name.endsWith(".dart")) stamp(at);
    }
  };
  const base = posix(path.relative(root, canvasDir));
  for (const folder of ["flutter", "generated", "project"]) walk(`${base}/${folder}`);
  return out;
}

/** When the running app started, from its session (`<microseconds since 1970>-<random>`), in ms; null when it does not say. */
const startedAt = (session) => {
  const micros = Number(String(session ?? "").split("-")[0]);
  return Number.isFinite(micros) && micros > 0 ? micros / 1000 : null;
};

/**
 * Before a run (snap, round, explore-round): bring the running app up to the Dart files. Changes only under lib/ arrive by a hot
 * reload (SIGUSR1 to flutter run); a change to the canvas's own Dart files (the registry, an option, the states, the in-app file)
 * by a hot restart (SIGUSR2), since canvas_main.dart hands them to the canvas once, when the app starts, and a hot reload keeps
 * every value it was handed. "Changed" is against the files the running app last took from prepare (their modification times,
 * kept in design-canvas/rounds/flutter-reload.json with the run of the app they went to), or, for a run prepare has not seen, newer
 * than its start. Never builds. `ctx.driver` replaces the app's driver for tests.
 */
export async function prepare(ctx = {}) {
  const root = ctx.root;
  const canvasDir = ctx.canvasDir ?? path.join(root, "design-canvas");
  const settings = ctx.settings ?? {};
  const record = path.join(canvasDir, "rounds", RELOAD_RECORD);
  let driver = ctx.driver ?? null;
  try {
    driver ??= await openNamedDriver({ platform: "flutter", root, settings, device: { platform: deviceKindOf(settings, "flutter") } });
    await driver.prepare();
    const now = await driver.where();
    let last = null;
    try {
      last = JSON.parse(readFileSync(record, "utf8"));
    } catch {
      last = null;
    }
    /* What the app does not have yet: against the files it last took, while it is the same run of the app; else every file
       newer than its start. */
    const stamps = dartStamps(root, canvasDir);
    const canvasBase = `${posix(path.relative(root, canvasDir))}/`;
    let files;
    if (last?.session === now.session && last.files && typeof last.files === "object")
      files = [...new Set([...Object.keys(stamps), ...Object.keys(last.files)])].filter((rel) => stamps[rel] !== last.files[rel]);
    else {
      const since = startedAt(now.session) ?? 0;
      files = Object.keys(stamps).filter((rel) => stamps[rel] > since);
    }
    files.sort();
    const changed = { canvas: files.filter((rel) => rel.startsWith(canvasBase)), app: files.filter((rel) => !rel.startsWith(canvasBase)) };
    let did = null;
    if (changed.canvas.length > 0) did = "restart";
    else if (changed.app.length > 0) did = "reload";
    if (did) {
      const sent = did === "restart" ? await driver.restart() : await driver.reload();
      if (!sent?.ok) return { rebuilt: false, error: oneLine(sent?.why ?? `the app did not ${did}`) };
    }
    const after = did ? await driver.where() : now;
    mkdirSync(path.dirname(record), { recursive: true });
    writeFileSync(record, `${JSON.stringify({ session: after.session ?? null, files: stamps })}\n`);
    if (!did) return { rebuilt: false, why: "the running app already has every Dart change" };
    const count = `${files.length} changed Dart file${files.length === 1 ? "" : "s"}`;
    return did === "restart"
      ? { rebuilt: true, why: `hot restarted the app for ${count} (${files.join(", ")}): the canvas's options and states are read when it starts` }
      : { rebuilt: true, why: `hot reloaded ${count} into the running app (${files.join(", ")})` };
  } catch (error) {
    return { rebuilt: false, error: oneLine(error?.message ?? error) };
  } finally {
    if (driver && !ctx.driver) await driver.close();
  }
}

/* ------------------------------------------------------------------ saves */

/**
 * Packages whose requests never reach dart:io's HttpClient, where the canvas's part sees them: Firebase and the other native SDKs,
 * gRPC, the platform HTTP clients, sockets and the dio adapters that skip dart:io.
 */
const UNSEEN_PACKAGES =
  /^(?:firebase_\w+|cloud_firestore\w*|cloud_functions|grpc|cupertino_http|cronet_http|ok_http|rhttp|http2|web_socket_channel|web_socket_client|socket_io_client|phoenix_socket|signalr_\w+|stomp_dart_client|mqtt_client|mqtt5_client|native_dio_adapter|dio_http2_adapter|amplify_\w+|realm\w*)$/;
/**
 * Code under lib/ that sends past the canvas's override: an override of the app's own (it replaces the canvas's, which is installed
 * before the app's main), a socket opened by dart:io, a platform client, a dio adapter other than dart:io's.
 */
const UNSEEN_CODE =
  /\bHttpOverrides\s*\.\s*(?:global\s*=(?!=)|runZoned\b)|\b(?:WebSocket|Socket|SecureSocket|RawSocket|RawSecureSocket|RawDatagramSocket)\s*\.\s*(?:connect|startConnect|bind)\s*\(|\b(?:CupertinoClient|CronetClient|NativeAdapter|Http2Adapter)\b|\bhttpClientAdapter\s*=(?!=)\s*(?=\S)(?!IOHttpClientAdapter\b)/;

/**
 * Whether the app's saves are stopped on the device: true when every request it can send goes through dart:io's HttpClient, which
 * the canvas's override sees. False when pubspec.yaml names a package that sends some other way (`UNSEEN_PACKAGES`) or code under
 * lib/ does (`UNSEEN_CODE`, comments and strings left out); the explorer then asks for `"backendSafe": true` first.
 */
export function abortsWritesFor(root) {
  if ([...packageOf(root).dependencies].some((name) => UNSEEN_PACKAGES.test(name))) return false;
  return !dartFiles(root).files.some((file) => UNSEEN_CODE.test(codeOf(readText(path.join(root, file)) ?? "")));
}

/* ------------------------------------------------------------------ the adapter */

/** Flutter's raw controls by job: the registry's `{ job: [names] }` shape. */
function rawByJob() {
  const out = {};
  for (const [name, job] of Object.entries(RAW_CONTROLS.flutter)) (out[job] ??= []).push(name);
  return out;
}

export default {
  capabilities: {
    capture: "device",
    explorer: "device",
    slot: true,
    page: true,
    specimen: true,
    system: true,
    openProof: "device",
    network: "runtime",
    abortsWrites: false,
  },
  abortsWritesFor,
  option: OPTION,
  lintOption: lintDartOption,
  routeFiles: (root) => pageRoutes(root),
  sourceIndex: (root, ctx) => dartIndex(root, ctx),
  rawControls: rawByJob(),
  installPlan,
  prepare,
  openDriver,
  slot: SLOT,
};

export { installPlan, openDriver };
