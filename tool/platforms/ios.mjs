/**
 * design-canvas — the iPhone adapter (Swift: SwiftUI and UIKit), loaded by `adapterFor` (platforms/index.mjs) for every project
 * `platformOf` calls "ios". The app is built in Debug for the canvas's own simulator, steered by the xcuitest driver, and draws the
 * canvas's states, options and Design System through the canvas's one Swift file inside it.
 *
 *   capabilities    device capture and explorer, options in the real screen (`CanvasSlot`) and on pages of their own, the Design
 *                   System, Open proved on the device, network rules answered inside the app with every write aborted that goes
 *                   through URLSession's shared, default or ephemeral sessions; saves count as stopped per project
 *                   (`abortsWritesFor`), never for an app with a network stack of its own
 *   option          `<n>-<name>.swift` options and the registry `generated/ios/CanvasOptions.swift` (ios/options.mjs)
 *   lintOption      the Swift option check (ios/options.mjs `lintSwiftOption`)
 *   routeFiles      the screens design-canvas/project/routes.swift shows by address alone (`case "/orders/1":`)
 *   sourceIndex     the Swift reader (lang/swift.mjs `swiftIndex`)
 *   installPlan     what the canvas puts into the app (below)
 *   prepare         before a run: Xcode 16.3 or later, the option registry current, the phone running, the Debug build when stale and installed, every
 *                   privacy permission granted so no system prompt covers a frame
 *   openDriver      the xcuitest driver (or the one the settings name), with the permissions granted in its prepare too
 *   specimenSource  generated/ios/CanvasSpecimens.swift, the Design System's cells in the runtime's shape
 *   markParts       the Design System's candidate parts wrapped by two local lines each (ios/part-lines.mjs), so every screen
 *                   picture records where each part sits and a part that cannot be drawn alone is cut from its screen
 *
 * The install plan. Five canvas files live under design-canvas/ and reach the app's build as five links in one folder:
 *
 *   design-canvas/ios/DesignCanvas.swift            the runtime (stubs/ios/DesignCanvas.swift), Debug builds only (below)
 *   design-canvas/project/states.swift              the states a frame can pin, the team's to fill (a starter once)
 *   design-canvas/project/routes.swift              screens shown by address alone, the team's to fill (a starter once)
 *   design-canvas/generated/ios/CanvasOptions.swift every option, written by the tools (an empty registry once)
 *   design-canvas/generated/ios/CanvasSpecimens.swift  the Design System's cells, written by the tools (an empty registry once)
 *
 * The links are named DesignCanvas*.swift, since a Swift module refuses two files of one name (an app's own `States.swift`):
 *
 *   a project made with Xcode 16 or later   the app target compiles a synchronized folder (`PBXFileSystemSynchronizedRootGroup`),
 *                                           so the links go in `<that folder>/DesignCanvas/`, one link per file (a linked folder
 *                                           is not compiled), and nothing in the project file changes. The links are in the
 *                                           repository's exclude list.
 *   an older project                        the links go in design-canvas/ios/app/, and the project file gets marked lines that
 *                                           add them to the app target: a file reference and a build file per link, one group,
 *                                           the group in the main group, the build files in the target's Sources phase. Every
 *                                           line ends in the local mark, so the overlay keeps them out of every commit; Xcode
 *                                           drops comments it did not write whenever it saves the project, so each line also
 *                                           names the canvas (`design-canvas/` or `DesignCanvas`), the installer marks such a
 *                                           line again (`canvasLine`) and the check names it until then, and the pre-push scan
 *                                           refuses a pushed reference into design-canvas/. When the file has no place for
 *                                           them, the to-do prints the steps by hand.
 *
 * One local line starts the runtime, first thing in the app: `init() { DesignCanvas.start() }` in the SwiftUI `@main` App (or
 * `DesignCanvas.start()` as the first line of its own `init()`), or the first line of `application(_:didFinishLaunchingWithOptions:)`
 * in a UIKit app delegate.
 *
 * Debug builds only. Every canvas file the app compiles is inside `#if DEBUG`: the runtime file has a release stand-in in its
 * `#else` (an inert `DesignCanvas.start()`, and `CanvasSlot` and `CanvasSlotView` that draw their real content), so the local
 * lines still build in Release while nothing of the canvas is in it: no launch argument read, no URLProtocol, no window. The
 * states and routes starters and both registries are wrapped whole. An app whose Debug configuration does not define DEBUG for
 * Swift gets a to-do, since the canvas would stay off in its own build.
 *
 * New settings: `xcode` (project or workspace, scheme, the synchronized folder, the URL scheme from Info.plist) and `simulator`
 * (the xcuitest driver, the bundle id of the Debug build, and the canvas's phone: the simulator named "Design Canvas iPhone 17
 * Pro", else the newest iPhone 17 Pro, pinned by UDID). Read from the files, never from xcodebuild, so the plan stays quick and
 * writes nothing; what cannot be read is a to-do.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { createHash } from "node:crypto";
import { existsSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { deviceFor, runCommand } from "../device/index.mjs";
import { openDriver as openAppDriver } from "../drivers/index.mjs";
import { buildProblem, lintSwiftOption, OPTION } from "../ios/options.mjs";
import { markParts } from "../ios/part-lines.mjs";
import { codeOf } from "../lang/raw-controls.mjs";
import { swiftFiles, swiftIndex, swiftString } from "../lang/swift.mjs";

const SKILL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const LOCAL = "design-canvas:local";
/** The canvas's phone: its own simulator by this name, else this device type. */
export const CANVAS_PHONE = "Design Canvas iPhone 17 Pro";
export const PHONE_TYPE = "com.apple.CoreSimulator.SimDeviceType.iPhone-17-Pro";
/** The folder of links inside a synchronized app folder, and the one under design-canvas/ for an older project. */
export const LINK_FOLDER = "DesignCanvas";
export const OLDER_LINK_FOLDER = "design-canvas/ios/app";

/** The five canvas files the app compiles: where each lives under the project, the link's name, and how it is first written. */
export const CANVAS_FILES = Object.freeze([
  { path: "design-canvas/ios/DesignCanvas.swift", link: "DesignCanvas.swift", from: "stubs/ios/DesignCanvas.swift", make: "runtime" },
  { path: "design-canvas/project/states.swift", link: "DesignCanvasStates.swift", from: "stubs/ios/states.starter.swift", make: "starter" },
  { path: "design-canvas/project/routes.swift", link: "DesignCanvasRoutes.swift", from: "stubs/ios/routes.starter.swift", make: "starter" },
  { path: "design-canvas/generated/ios/CanvasOptions.swift", link: "DesignCanvasOptions.swift", make: "options" },
  { path: "design-canvas/generated/ios/CanvasSpecimens.swift", link: "DesignCanvasSpecimens.swift", make: "specimens" },
]);

const posix = (rel) => rel.split(path.sep).join("/");
const readText = (file) => {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return null;
  }
};

/* ------------------------------------------------------------------ Debug builds only */

/** What a release build has in place of the runtime: the calls the app's local lines make, doing nothing. */
const RELEASE_STAND_IN = `#else

// Every configuration without DEBUG (Release, an archive): the canvas is not in the app. These stand-ins keep the app's local
// lines building and do nothing; a slot draws its real content.
#if canImport(UIKit)
import SwiftUI
import UIKit

enum DesignCanvas {
  static func start() {}
}

struct CanvasSlot<Content: View>: View {
  private let content: Content

  init(_ name: String, props: [String: Any] = [:], @ViewBuilder content: () -> Content) {
    self.content = content()
  }

  var body: some View { content }
}

struct DesignCanvasPart<Content: View>: View {
  private let content: Content

  init(_ name: String, @ViewBuilder content: () -> Content) {
    self.content = content()
  }

  var body: some View { content }
}

final class CanvasSlotView: UIView {
  init(_ name: String, props: [String: Any] = [:], content: UIView) {
    super.init(frame: .zero)
    content.translatesAutoresizingMaskIntoConstraints = false
    addSubview(content)
    NSLayoutConstraint.activate([
      content.leadingAnchor.constraint(equalTo: leadingAnchor),
      content.trailingAnchor.constraint(equalTo: trailingAnchor),
      content.topAnchor.constraint(equalTo: topAnchor),
      content.bottomAnchor.constraint(equalTo: bottomAnchor),
    ])
  }

  required init?(coder: NSCoder) {
    return nil
  }
}
#endif
#endif
`;

/** The leading comment lines of a Swift file, and the rest. */
function splitHeader(text) {
  const lines = String(text).split("\n");
  let at = 0;
  while (at < lines.length && (/^\s*\/\//.test(lines[at]) || lines[at].trim() === "")) at += 1;
  return { header: lines.slice(0, at).join("\n"), body: lines.slice(at).join("\n") };
}

/** The runtime as the app compiles it: its code in Debug builds only, the release stand-in otherwise. */
export function debugOnlyRuntime(stub) {
  const { header, body } = splitHeader(stub);
  return `${header}\n// Compiled in Debug builds only (the install wraps it): a release build gets the inert stand-ins at the end.\n\n#if DEBUG\n${body.replace(/\s+$/, "")}\n\n${RELEASE_STAND_IN}`;
}

/** A starter (states, routes) as the app compiles it: wrapped whole in `#if DEBUG`, its header comment above. */
export function debugOnlyStarter(text) {
  const { header, body } = splitHeader(text);
  return `${header}\n// Compiled in Debug builds only: keep what you write between the #if DEBUG and its #endif.\n\n#if DEBUG\n${body.replace(/\s+$/, "")}\n#endif\n`;
}

/** The empty specimen registry an install writes once; the Design System run writes it anew (`specimenSource`). */
export const EMPTY_SPECIMENS = specimensText([]);

/* ------------------------------------------------------------------ the Xcode project, read from its files */

/** The parse of an old-style property list (an Xcode project file): dictionaries, lists and strings, comments skipped. */
export function parsePlist(text) {
  const src = String(text);
  let at = 0;
  const skip = () => {
    for (;;) {
      while (at < src.length && /\s/.test(src[at])) at += 1;
      if (src.startsWith("//", at)) {
        const end = src.indexOf("\n", at);
        at = end < 0 ? src.length : end + 1;
      } else if (src.startsWith("/*", at)) {
        const end = src.indexOf("*/", at + 2);
        at = end < 0 ? src.length : end + 2;
      } else return;
    }
  };
  const fail = (what) => {
    throw new Error(`the project file does not read at character ${at}: ${what}`);
  };
  const word = () => {
    skip();
    if (src[at] === '"') {
      let out = "";
      at += 1;
      while (at < src.length && src[at] !== '"') {
        if (src[at] === "\\") {
          const next = src[at + 1];
          out += { n: "\n", t: "\t", r: "\r" }[next] ?? next;
          at += 2;
        } else out += src[(at += 1) - 1];
      }
      at += 1;
      return out;
    }
    const hit = /^[^\s;,=(){}"]+/.exec(src.slice(at, at + 4096));
    if (!hit) fail("a value was expected");
    at += hit[0].length;
    return hit[0];
  };
  const value = () => {
    skip();
    if (src[at] === "{") {
      at += 1;
      const out = {};
      for (;;) {
        skip();
        if (src[at] === "}") {
          at += 1;
          return out;
        }
        const key = word();
        skip();
        if (src[at] !== "=") fail(`= after ${key}`);
        at += 1;
        out[key] = value();
        skip();
        if (src[at] === ";") at += 1;
      }
    }
    if (src[at] === "(") {
      at += 1;
      const out = [];
      for (;;) {
        skip();
        if (src[at] === ")") {
          at += 1;
          return out;
        }
        out.push(value());
        skip();
        if (src[at] === ",") at += 1;
      }
    }
    return word();
  };
  return value();
}

/** The Xcode project and workspace of a root: the settings' when they name them, else the first found at the root or one down. */
export function findProject(root, xcode = {}) {
  const dirs = [".", ...listDirs(root).filter((one) => !one.startsWith(".") && !one.endsWith(".xcodeproj") && !one.endsWith(".xcworkspace") && !["design-canvas", "node_modules", "Pods", "build"].includes(one))];
  let workspace = xcode.workspace ?? null;
  let project = xcode.project ?? null;
  if (!project) {
    for (const dir of dirs) {
      const here = listDirs(path.join(root, dir));
      const own = here.filter((one) => one.endsWith(".xcodeproj") && one !== "Pods.xcodeproj").sort();
      if (own.length === 0) continue;
      const ws = here.find((one) => one.endsWith(".xcworkspace"));
      project = posix(path.join(dir, own[0]));
      if (!workspace && ws) workspace = posix(path.join(dir, ws));
      break;
    }
  } else if (workspace && !existsSync(path.join(root, project))) project = null;
  if (!project) return null;
  const pbxproj = path.join(root, project, "project.pbxproj");
  const text = readText(pbxproj);
  if (text === null) return null;
  return { project, workspace, projectDir: path.dirname(path.join(root, project)), pbxproj, text };
}

function listDirs(dir) {
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter((one) => one.isDirectory())
      .map((one) => one.name);
  } catch {
    return [];
  }
}

const listOf = (value) => (Array.isArray(value) ? value : []);

/** A build setting with `$(NAME)` and `${NAME}` filled from `vars` (with `:rfc1034identifier` and `:c99extidentifier`); null when one stays unknown. */
function expand(value, vars, depth = 0) {
  if (typeof value !== "string") return null;
  if (depth > 5) return null;
  let unknown = false;
  const out = value.replace(/\$[({]([A-Za-z_][\w]*)(?::([\w,]+))?[)}]/g, (_, name, how) => {
    const raw = vars[name];
    const got = raw === undefined ? null : expand(raw, vars, depth + 1);
    if (got === null) {
      unknown = true;
      return "";
    }
    if (how === "rfc1034identifier") return got.replace(/[^A-Za-z0-9.-]/g, "-");
    if (how === "c99extidentifier") return got.replace(/[^A-Za-z0-9_]/g, "_");
    return got;
  });
  return unknown ? null : out;
}

/**
 * What the canvas needs from the project file: `{ objectVersion, target, synchronized: [{ id, path }], sources, mainGroup,
 * bundleId, debugFlag, infoPlist }`, or `{ problem }`. The app target is the settings' scheme's when one is named that
 * way, else the only application target, else the one named after the project.
 */
export function readProject(found, xcode = {}) {
  let tree;
  try {
    tree = parsePlist(found.text);
  } catch (error) {
    return { problem: error.message };
  }
  const objects = tree?.objects ?? {};
  const apps = Object.entries(objects).filter(([, one]) => one?.isa === "PBXNativeTarget" && one.productType === "com.apple.product-type.application");
  if (apps.length === 0) return { problem: `${found.project} has no iPhone app target` };
  const named = path.basename(found.project, ".xcodeproj");
  const chosen = apps.find(([, one]) => one.name === xcode.scheme) ?? (apps.length === 1 ? apps[0] : apps.find(([, one]) => one.name === named) ?? apps[0]);
  const [targetId, target] = chosen;
  const synchronized = listOf(target.fileSystemSynchronizedGroups)
    .map((id) => ({ id, group: objects[id] }))
    .filter((one) => one.group?.isa === "PBXFileSystemSynchronizedRootGroup" && typeof one.group.path === "string")
    .map((one) => ({ id: one.id, path: one.group.path }));
  const sources = listOf(target.buildPhases).find((id) => objects[id]?.isa === "PBXSourcesBuildPhase") ?? null;
  const project = objects[tree.rootObject] ?? {};
  const configs = (listId) => listOf(objects[listId]?.buildConfigurations).map((id) => objects[id]).filter(Boolean);
  const debugOf = (listId) => configs(listId).find((one) => one.name === "Debug") ?? configs(listId)[0] ?? null;
  const targetDebug = debugOf(target.buildConfigurationList);
  const projectDebug = debugOf(project.buildConfigurationList);
  const settings = { ...(projectDebug?.buildSettings ?? {}), ...(targetDebug?.buildSettings ?? {}) };
  const vars = { TARGET_NAME: target.name, PROJECT_NAME: named, PRODUCT_NAME: target.productName ?? target.name, ...settings };
  const bundleId = expand(settings.PRODUCT_BUNDLE_IDENTIFIER ?? null, vars);
  const flags = (one) => (Array.isArray(one) ? one.join(" ") : String(one ?? ""));
  /* The target's value, with the project's in place of $(inherited); the project's alone when the target sets none. */
  const effective = (key) => {
    const own = targetDebug?.buildSettings?.[key];
    const above = flags(projectDebug?.buildSettings?.[key]);
    if (own === undefined) return above;
    return flags(own).replace(/\$[({]inherited[)}]/g, above);
  };
  const fromFile = Boolean(targetDebug?.baseConfigurationReference || projectDebug?.baseConfigurationReference);
  const debugFlag = /(?:^|\s)DEBUG(?:\s|$)/.test(effective("SWIFT_ACTIVE_COMPILATION_CONDITIONS")) || /-D\s*DEBUG\b/.test(effective("OTHER_SWIFT_FLAGS")) ? true : fromFile ? null : false;
  const infoPlist = typeof settings.INFOPLIST_FILE === "string" ? expand(settings.INFOPLIST_FILE, { ...vars, SRCROOT: ".", PROJECT_DIR: "." }) : null;
  return {
    objectVersion: Number(tree.objectVersion) || 0,
    targetId,
    target: target.name,
    synchronized,
    sources,
    mainGroup: project.mainGroup ?? null,
    bundleId: bundleId && /^[\w.-]+$/.test(bundleId) ? bundleId : null,
    debugFlag,
    infoPlist,
  };
}

/** The app's URL scheme, from its Info.plist's first CFBundleURLSchemes entry, or null. */
function urlSchemeOf(found, facts) {
  if (!facts.infoPlist) return null;
  const text = readText(path.join(found.projectDir, facts.infoPlist)) ?? "";
  const hit = /<key>CFBundleURLSchemes<\/key>\s*<array>\s*<string>([^<]+)<\/string>/.exec(text);
  return hit && /^[a-z][\w+.-]*$/i.test(hit[1].trim()) ? hit[1].trim() : null;
}

/** The shared scheme that builds the target, else the target's own name (Xcode makes a scheme per target). */
function schemeOf(found, facts) {
  const dir = path.join(found.projectDir, path.basename(found.project), "xcshareddata", "xcschemes");
  let files = [];
  try {
    files = readdirSync(dir).filter((one) => one.endsWith(".xcscheme"));
  } catch {
    files = [];
  }
  const builds = files.find((one) => new RegExp(`BlueprintName\\s*=\\s*"${facts.target.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"`).test(readText(path.join(dir, one)) ?? ""));
  return builds ? path.basename(builds, ".xcscheme") : facts.target;
}

/* ------------------------------------------------------------------ the start line */

const START = "DesignCanvas.start()";
const HAS_START = /\bDesignCanvas\.start\(\)/;
const indentOf = (line) => /^\s*/.exec(line ?? "")[0];

/** The line a character offset is on (from 0), in the text's lines. */
const lineIndexAt = (text, at) => text.slice(0, at).split("\n").length - 1;

/** The body's first line's indent after line `open`, else the opening line's plus four spaces. */
function bodyIndent(lines, open) {
  for (let at = open + 1; at < lines.length; at += 1) if (lines[at].trim() !== "") return lines[at].trim().startsWith("}") ? `${indentOf(lines[open])}    ` : indentOf(lines[at]);
  return `${indentOf(lines[open])}    `;
}

/**
 * The app's entry, `{ file, kind: "swiftui" | "uikit", name }`, from the Swift files given (project paths): the `@main` App, else
 * the app delegate with `didFinishLaunchingWithOptions`. Null when there is neither.
 */
export function findEntry(root, files) {
  let delegate = null;
  for (const file of files) {
    const text = readText(path.join(root, file));
    if (text === null) continue;
    const code = codeOf(text);
    const app = /@main\s+(?:@\w+(?:\([^)]*\))?\s+)*(?:(?:public|internal|final)\s+)*struct\s+(\w+)\s*:[^{]*\bApp\b[^{]*\{/.exec(code);
    if (app) return { file, kind: "swiftui", name: app[1] };
    if (!delegate && /func\s+application\s*\(\s*_\s+\w+\s*:\s*UIApplication\s*,\s*didFinishLaunchingWithOptions\b/.test(code)) delegate = { file, kind: "uikit", name: "application(_:didFinishLaunchingWithOptions:)" };
  }
  return delegate;
}

/** The entry file with the start line added (see the header), or null when there is no line of its own to put it on. */
export function withStartLine(text, kind) {
  const code = codeOf(text);
  const lines = text.split("\n");
  const opensLine = (at) => {
    const index = lineIndexAt(code, at);
    return code.split("\n")[index].trim().endsWith("{") ? index : -1;
  };
  if (kind === "swiftui") {
    const app = /@main\s+(?:@\w+(?:\([^)]*\))?\s+)*(?:(?:public|internal|final)\s+)*struct\s+\w+\s*:[^{]*\bApp\b[^{]*\{/.exec(code);
    if (!app) return null;
    const open = opensLine(app.index + app[0].length - 1);
    if (open < 0) return null;
    /* The App's own init(), at the top level of its body. */
    let depth = 0;
    const codeLines = code.split("\n");
    for (let at = open + 1; at < codeLines.length; at += 1) {
      const line = codeLines[at];
      if (depth === 0 && /^\s*(?:(?:public|internal|private|fileprivate)\s+)?init\s*\(\s*\)\s*\{\s*$/.test(line)) {
        lines.splice(at + 1, 0, `${bodyIndent(lines, at)}${START} // ${LOCAL}`);
        return lines.join("\n");
      }
      if (depth === 0 && /^\s*(?:(?:public|internal|private|fileprivate)\s+)?init\s*\(\s*\)/.test(line)) return null;
      for (const char of line) depth += char === "{" ? 1 : char === "}" ? -1 : 0;
      if (depth < 0) break;
    }
    lines.splice(open + 1, 0, `${bodyIndent(lines, open)}init() { ${START} } // ${LOCAL}`);
    return lines.join("\n");
  }
  const launch = /func\s+application\s*\(\s*_\s+\w+\s*:\s*UIApplication\s*,\s*didFinishLaunchingWithOptions\b[^{]*\{/.exec(code);
  if (!launch) return null;
  const open = opensLine(launch.index + launch[0].length - 1);
  if (open < 0) return null;
  lines.splice(open + 1, 0, `${bodyIndent(lines, open)}${START} // ${LOCAL}`);
  return lines.join("\n");
}

const startTodo = (kind) =>
  kind === "uikit"
    ? `add the canvas's start as the first line of application(_:didFinishLaunchingWithOptions:), marked: ${START} // ${LOCAL}`
    : `add the canvas's start to the @main App, marked: init() { ${START} } // ${LOCAL} (or ${START} // ${LOCAL} as the first line of its own init())`;

/* ------------------------------------------------------------------ an older project's file */

/** A stable 24-digit object id for one canvas entry of the project file. */
const objectId = (what) => createHash("sha256").update(`design-canvas:${what}`).digest("hex").slice(0, 24).toUpperCase();
/** The canvas's lines in an Xcode project file, with or without their mark (`canvasLine` of the plan). */
export const PROJECT_CANVAS_LINE = /design-canvas\/|DesignCanvas/;
const mark = `/* ${LOCAL} */`;

/** Inserts `added` after the first line `anchor` matches at or after `from`; null when there is none. */
function insertAfter(lines, anchor, added, from = 0) {
  for (let at = from; at < lines.length; at += 1)
    if (anchor.test(lines[at])) {
      lines.splice(at + 1, 0, ...added);
      return at;
    }
  return null;
}

/** The line index where an object's definition starts (`\t\t<id> /* ... *\/ = {`), or -1. */
const objectLine = (lines, id) => lines.findIndex((line) => new RegExp(`^\\s*${id}\\b(?:\\s*/\\*.*?\\*/)?\\s*=\\s*\\{`).test(line));

/**
 * Inserts `added` after the line `anchor` matches inside the object `id` (between its opening line and the line that closes it),
 * or returns null: an object written on one line, or one without the anchor, has no place for them.
 */
function insertInObject(lines, id, anchor, added) {
  const start = objectLine(lines, id);
  if (start < 0) return null;
  let depth = 0;
  for (let at = start; at < lines.length; at += 1) {
    const bare = lines[at].replace(/\/\*.*?\*\//g, "").replace(/"(?:[^"\\]|\\.)*"/g, '""');
    for (const char of bare) depth += char === "{" ? 1 : char === "}" ? -1 : 0;
    if (depth <= 0) return null;
    if (at > start && anchor.test(lines[at])) {
      lines.splice(at + 1, 0, ...added);
      return at;
    }
  }
  return null;
}

/**
 * The project file with the canvas's links added to the app target, every added line marked (see the header), or null when one
 * of its places is missing or written on one line (then the steps are printed instead). `links` are project paths of the links,
 * `found` and `facts` from `findProject` and `readProject`.
 */
export function withProjectLines(text, { root, found, facts, links }) {
  if (!facts.sources || !facts.mainGroup) return null;
  const lines = text.split("\n");
  const group = objectId(`${found.project}:group`);
  const refs = links.map((link) => ({ link, name: path.posix.basename(link), file: objectId(`${found.project}:file:${link}`), build: objectId(`${found.project}:build:${link}`) }));
  /* SOURCE_ROOT is the folder that holds the .xcodeproj; the links are project paths. */
  const pathOf = (link) => swiftString(posix(path.relative(found.projectDir, path.join(root, link))));
  const buildLines = refs.map((one) => `\t\t${one.build} /* ${one.name} in Sources */ = {isa = PBXBuildFile; fileRef = ${one.file} /* ${one.name} */; }; ${mark}`);
  const fileLines = refs.map((one) => `\t\t${one.file} /* ${one.name} */ = {isa = PBXFileReference; lastKnownFileType = sourcecode.swift; name = ${one.name}; path = ${pathOf(one.link)}; sourceTree = SOURCE_ROOT; }; ${mark}`);
  const groupLine = `\t\t${group} /* ${LINK_FOLDER} */ = {isa = PBXGroup; children = (${refs.map((one) => `${one.file} /* ${one.name} */, `).join("")}); name = ${LINK_FOLDER}; sourceTree = "<group>"; }; ${mark}`;

  if (insertAfter(lines, /^\/\* Begin PBXBuildFile section \*\/\s*$/, buildLines) === null) return null;
  if (insertAfter(lines, /^\/\* Begin PBXFileReference section \*\/\s*$/, fileLines) === null) return null;
  if (insertAfter(lines, /^\/\* Begin PBXGroup section \*\/\s*$/, [groupLine]) === null) return null;
  /* The group in the main group, and the build files in the target's Sources phase: lists written one item per line. */
  if (insertInObject(lines, facts.mainGroup, /^\s*children = \($/, [`\t\t\t\t${group} /* ${LINK_FOLDER} */, ${mark}`]) === null) return null;
  if (insertInObject(lines, facts.sources, /^\s*files = \($/, refs.map((one) => `\t\t\t\t${one.build} /* ${one.name} in Sources */, ${mark}`)) === null) return null;
  return lines.join("\n");
}

/** The steps an older project takes by hand when its project file has no place for the lines. */
const projectTodo = (found, links) =>
  `add the canvas's files to the app target by hand, in Xcode: File > Add Files to "${path.basename(found.project, ".xcodeproj")}", choose ${links.join(", ")} (create no copies, the app target only), ` +
  `then run install-canvas.mjs again, which marks the added project lines local so they never reach a commit`;

/* ------------------------------------------------------------------ the canvas's phone */

/**
 * The canvas's phone from `simctl list devices available --json` text: the one named `CANVAS_PHONE`, else the iPhone 17 Pro on the
 * newest iOS runtime. `{ udid, name, os, own }` or null.
 */
export function canvasPhoneOf(listJson) {
  let devices;
  try {
    devices = JSON.parse(listJson).devices ?? {};
  } catch {
    return null;
  }
  const all = Object.entries(devices).flatMap(([runtime, phones]) =>
    (phones ?? []).map((one) => ({ udid: one.udid, name: one.name, type: one.deviceTypeIdentifier, os: /iOS[-.](\d+)[-.](\d+)/.exec(runtime)?.slice(1).map(Number) ?? null, available: one.isAvailable !== false })),
  );
  const ios = all.filter((one) => one.os && one.available);
  const newest = (list) => list.sort((a, b) => b.os[0] - a.os[0] || b.os[1] - a.os[1])[0] ?? null;
  const own = newest(ios.filter((one) => one.name === CANVAS_PHONE));
  if (own) return { udid: own.udid, name: own.name, os: own.os.join("."), own: true };
  const pro = newest(ios.filter((one) => one.type === PHONE_TYPE || one.name === "iPhone 17 Pro"));
  return pro ? { udid: pro.udid, name: pro.name, os: pro.os.join("."), own: false } : null;
}

/* ------------------------------------------------------------------ the install plan */

/** The text each canvas file is first written with. */
function canvasFileText(skill, one) {
  if (one.make === "options") return OPTION.registry([]).text;
  if (one.make === "specimens") return EMPTY_SPECIMENS;
  const stub = readFileSync(path.join(skill, one.from), "utf8");
  return one.make === "runtime" ? debugOnlyRuntime(stub) : debugOnlyStarter(stub);
}

/** Does a folder hold anything but links (the team's own files under the canvas's folder name)? */
function holdsFiles(dir) {
  try {
    return readdirSync(dir).some((name) => !lstatSync(path.join(dir, name)).isSymbolicLink());
  } catch {
    return false;
  }
}

async function installPlan(ctx) {
  const { root, skill = SKILL, settings = null, fresh = false, run = runCommand } = ctx;
  const xcode = settings?.xcode ?? {};
  const files = [];
  const localLines = [];
  const todo = [];
  const plan = { files, localLines, todo, settings: {}, kit: ["types.ts", "system.ts"] };

  const found = findProject(root, xcode);
  if (!found) {
    todo.push('no Xcode project was found at the root or one folder down: name it in design-canvas/settings.json, "xcode": { "project": "<name>.xcodeproj", "scheme": "<scheme>" }, then run install-canvas.mjs again');
    return plan;
  }
  const facts = readProject(found, xcode);
  if (facts.problem) {
    todo.push(`${found.project} could not be read (${facts.problem}): add the canvas's files by hand, then run install-canvas.mjs again`);
    return plan;
  }

  /* The five canvas files, each written once or kept current. */
  for (const one of CANVAS_FILES) files.push({ path: one.path, text: canvasFileText(skill, one), overwrite: one.make === "runtime" });

  /* Their links, in the synchronized folder or under design-canvas/ for the project file's lines. */
  const appFolder = xcode.appFolder ?? null;
  const synced = facts.synchronized.find((one) => one.path === appFolder) ?? null;
  const own = swiftFiles(root);
  const folderOf = (group) => posix(path.relative(root, path.join(found.projectDir, group.path)));
  const entryIn = (group) => findEntry(root, own.files.filter((file) => file.startsWith(`${folderOf(group)}/`)));
  const chosen = synced ?? facts.synchronized.find((group) => entryIn(group)) ?? facts.synchronized[0] ?? null;
  let linkDir;
  if (chosen) {
    linkDir = `${folderOf(chosen)}/${LINK_FOLDER}`;
    if (holdsFiles(path.join(root, linkDir))) {
      todo.push(`${linkDir} already holds files of the app's own, so the canvas's links were not put there: move them, then run install-canvas.mjs again`);
      linkDir = null;
    }
  } else linkDir = OLDER_LINK_FOLDER;
  const links = [];
  if (linkDir)
    for (const one of CANVAS_FILES) {
      const at = `${linkDir}/${one.link}`;
      files.push({ path: at, link: posix(path.relative(path.dirname(path.join(root, at)), path.join(root, one.path))) });
      links.push(at);
    }
  if (!chosen && linkDir) {
    const lines = (text) => withProjectLines(text, { root, found, facts, links });
    localLines.push({
      file: posix(path.relative(root, found.pbxproj)),
      has: (text) => text.includes(objectId(`${found.project}:group`)),
      add: lines,
      todo: projectTodo(found, links),
      canvasLine: PROJECT_CANVAS_LINE,
    });
  }

  /* The one start line. */
  const entryFiles = chosen ? own.files.filter((file) => file.startsWith(`${folderOf(chosen)}/`)) : own.files;
  const entry = findEntry(root, entryFiles) ?? findEntry(root, own.files);
  if (entry)
    localLines.push({ file: entry.file, has: HAS_START, add: (text) => withStartLine(text, entry.kind), todo: startTodo(entry.kind) });
  else todo.push(`no @main App and no app delegate was found in the app's Swift files: ${startTodo("swiftui")}`);

  if (facts.debugFlag === false)
    todo.push(
      `${facts.target}'s Debug configuration does not define DEBUG for Swift, and the canvas's part in the app is compiled only when it does: add DEBUG to Active Compilation Conditions (SWIFT_ACTIVE_COMPILATION_CONDITIONS) of Debug`,
    );

  /* A new canvas's settings. */
  if (fresh) {
    const scheme = schemeOf(found, facts);
    const urlScheme = urlSchemeOf(found, facts);
    plan.settings.xcode = {
      ...(found.workspace ? { workspace: found.workspace } : { project: found.project }),
      scheme,
      ...(chosen ? { appFolder: chosen.path } : {}),
      ...(urlScheme ? { urlScheme } : {}),
    };
    const simulator = { driver: "xcuitest" };
    if (facts.bundleId) simulator.bundleId = facts.bundleId;
    else todo.push(`the app's bundle id could not be read from ${found.project}: name it in design-canvas/settings.json, "simulator": { "bundleId": "<bundle id>" }`);
    const listed = await run("xcrun", ["simctl", "list", "devices", "available", "--json"], { timeout: 30_000 });
    const phone = listed.ok ? canvasPhoneOf(listed.stdout) : null;
    if (phone) simulator.device = phone.udid;
    if (!phone || !phone.own)
      todo.push(
        `the canvas works on its own phone, an iPhone 17 Pro${phone ? ` (until it exists, ${phone.name} on iOS ${phone.os}, ${phone.udid}, the one named in settings)` : ""}: ` +
          `xcrun simctl create "${CANVAS_PHONE}" ${PHONE_TYPE} <the newest iOS runtime, from xcrun simctl list runtimes>, then name its UDID as "device" under "simulator" in design-canvas/settings.json`,
      );
    plan.settings.simulator = simulator;
  }
  return plan;
}

/* ------------------------------------------------------------------ routes */

/** The addresses routes.swift shows a screen for: its `case "/path":` lines that are not comments. */
function routeFiles(root) {
  const file = "design-canvas/project/routes.swift";
  const text = readText(path.join(root, file));
  if (text === null) return [];
  const code = text.replace(/\/\/.*$/gm, "");
  const out = new Map();
  for (const hit of code.matchAll(/\bcase\s+((?:"[^"\n]*"\s*,?\s*)+):/g))
    for (const one of hit[1].matchAll(/"(\/[^"\n]*)"/g)) out.set(one[1], { route: one[1], file, dynamic: false });
  return [...out.values()].sort((a, b) => (a.route < b.route ? -1 : 1));
}

/* ------------------------------------------------------------------ prepare and the driver */

/** Every privacy permission granted to the app on the phone, so no system prompt covers a frame. `{ ok, why }`. */
export async function grantPermissions(device, bundleId) {
  if (!bundleId) return { ok: false, why: "no bundle id to grant permissions to" };
  const done = await device.on(["privacy"], ["grant", "all", bundleId], { timeout: 30_000 });
  return done.ok ? { ok: true } : { ok: false, why: done.why };
}

/** The oldest Xcode the canvas's Swift builds with: Swift 6.1, for `nonisolated` on a type. */
export const MIN_XCODE = [16, 3];

/** Why this Mac's Xcode cannot build the canvas's part, or null (also null when the version cannot be read: the build says). */
export async function xcodeProblem(run = runCommand) {
  const answer = await run("xcodebuild", ["-version"], { timeout: 60_000 });
  const hit = /Xcode (\d+)(?:\.(\d+))?/.exec(answer.stdout ?? "");
  if (!answer.ok || !hit) return null;
  const [major, minor] = [Number(hit[1]), Number(hit[2] ?? 0)];
  if (major > MIN_XCODE[0] || (major === MIN_XCODE[0] && minor >= MIN_XCODE[1])) return null;
  return `the canvas's part in the app needs Xcode ${MIN_XCODE.join(".")} or later (Swift 6.1), and this Mac has Xcode ${major}.${minor}: update Xcode, then run this again`;
}

/**
 * Before a run (snap, round, explore-round): Xcode new enough, the option registry from the option files as they are now, the
 * canvas's phone running, the Debug build when stale and installed (ios/build.mjs `prepareApp`), every permission granted. `{ rebuilt, why }`, or
 * `{ error }` when nothing can be photographed; a build that failed in an option names the option file. `ctx.device`, `ctx.run`
 * and `ctx.build` stand in for the phone, the commands and the build in tests.
 */
async function prepare(ctx = {}) {
  const { root, settings = {} } = ctx;
  const canvasDir = ctx.canvasDir ?? path.join(root, "design-canvas");
  if (!settings.xcode?.scheme || !(settings.xcode.project || settings.xcode.workspace))
    return { rebuilt: false, error: 'design-canvas/settings.json names no Xcode project and scheme ("xcode"): run install-canvas.mjs, which writes them' };
  const missing = CANVAS_FILES.filter((one) => !existsSync(path.join(root, one.path))).map((one) => one.path);
  if (missing.length > 0) return { rebuilt: false, error: `the canvas's files are not in the project (${missing.join(", ")}): run install-canvas.mjs` };

  try {
    const { writeOptionRegistry } = await import("../explore-map.mjs");
    writeOptionRegistry(canvasDir, { option: OPTION });
  } catch {
    /* The registry stays as the last round wrote it. */
  }

  const old = await xcodeProblem(ctx.run ?? runCommand);
  if (old) return { rebuilt: false, error: old };

  const device = ctx.device ?? deviceFor(settings, "ios");
  const ready = await device.ready();
  if (!ready.ok) return { rebuilt: false, error: `${ready.why}${ready.fix ? `: start it with ${ready.fix}, then run this again` : ""}` };
  const build = ctx.build ?? (await import("../ios/build.mjs")).prepareApp;
  let built = await build({ root, settings, device, ...(ctx.run ? { run: ctx.run } : {}) });
  /* A Design System sample the compiler refuses never costs the app its build: its block becomes a left-out line with the
     error (project/samples.swift), its cells come out of the registry, and the app is built again, at most twice. */
  const healed = [];
  for (let again = 0; !built.ok && again < 2; again += 1) {
    const { healAfterBuild } = await import("../ios/samples.mjs");
    const done = healAfterBuild(canvasDir, built.errors ?? []);
    if (done.samples.length === 0 && done.cells === 0) break;
    healed.push(`${done.samples.length > 0 ? `the samples of ${done.samples.join(", ")} did not compile and are left out (project/samples.swift says why)` : ""}${done.cells > 0 ? `${done.samples.length > 0 ? "; " : ""}${done.cells} Design System cell(s) that did not compile taken out` : ""}`);
    built = await build({ root, settings, device, ...(ctx.run ? { run: ctx.run } : {}) });
  }
  if (!built.ok) return { rebuilt: false, error: buildProblem(built, canvasDir) };
  const parts = [built.rebuilt ? `built in Debug (${built.why})` : "the Debug build is current", built.installed ? "installed on the phone" : null, ...healed];
  const granted = await grantPermissions(device, built.bundleId);
  parts.push(granted.ok ? "permissions granted" : `permissions not granted (${granted.why}): a system prompt may cover a frame`);
  return { rebuilt: built.rebuilt, why: parts.filter(Boolean).join("; ") };
}

/** The app driver (xcuitest unless the settings name another), whose prepare also grants every permission. */
async function openDriver(ctx = {}) {
  const driver = await openAppDriver({ ...ctx, platform: "ios" });
  const base = driver.prepare.bind(driver);
  driver.prepare = async (...args) => {
    const done = await base(...args);
    const bundleId = driver.appId ?? ctx.settings?.simulator?.bundleId ?? ctx.settings?.simulator?.app ?? null;
    if (ctx.device && bundleId) await grantPermissions(ctx.device, bundleId);
    return done;
  };
  return driver;
}

/* ------------------------------------------------------------------ the Design System */

/** The specimen registry text for cells `[{ set, variant, state, view }]`, `view` the part's Swift. */
function specimensText(cells, { bySet = false } = {}) {
  if (bySet) return specimensBySet(cells);
  const rows = cells.map((one) => `      DesignCanvasCell(set: ${swiftString(one.set)}, variant: ${swiftString(one.variant)}, state: ${swiftString(one.state)}, view: AnyView(${one.view.replace(/\n/g, "\n        ")})),`);
  return [
    "// design-canvas: the Design System's parts drawn alone, one cell per variant and state, written by system-generate.mjs from",
    "// generated/system-plan.json. Local to this Mac and never committed; written again on every Design System run, so change a",
    "// part or its preview, never this file. The specimen sheet turns a cell's disabled, dark and large-text state on itself; a",
    "// cell here gives the part's arguments (its busy ones for busy). Compiled in Debug builds only.",
    "",
    "#if DEBUG && canImport(UIKit)",
    "import SwiftUI",
    "import UIKit",
    "",
    "@objc(DesignCanvasSpecimens) final class CanvasSpecimens: NSObject, DesignCanvasSpecimenSource {",
    "  static func cells(_ sets: [String]) -> [DesignCanvasCell] {",
    rows.length > 0 ? "    let all: [DesignCanvasCell] = [" : "    let all: [DesignCanvasCell] = []",
    ...(rows.length > 0 ? [...rows, "    ]"] : []),
    "    return sets.isEmpty ? all : all.filter { sets.contains($0.set) }",
    "  }",
    "}",
    "",
    "/// A UIKit part inside the SwiftUI sheet, at its own size.",
    "private struct CanvasSpecimenUIKit<V: UIView>: UIViewRepresentable {",
    "  let make: @MainActor () -> V",
    "  init(_ make: @escaping @MainActor () -> V) { self.make = make }",
    "  func makeUIView(context: Context) -> V { make() }",
    "  func updateUIView(_ uiView: V, context: Context) {}",
    "  func sizeThatFits(_ proposal: ProposedViewSize, uiView: V, context: Context) -> CGSize? { uiView.intrinsicContentSize }",
    "}",
    "#endif",
    "",
  ].join("\n");
}

/**
 * The registry with one small function per set and a table of them: the compiler checks each set's few cells on their own, where
 * one literal of every cell (hundreds, for a Design System read from the code) takes it minutes; only the asked sets are drawn.
 */
function specimensBySet(cells) {
  const order = [...new Set(cells.map((one) => one.set))];
  const fn = (set, at) => `set${at}`;
  const bodies = order.map((set, at) => {
    const rows = cells.filter((one) => one.set === set).map((one) => `      DesignCanvasCell(set: ${swiftString(one.set)}, variant: ${swiftString(one.variant)}, state: ${swiftString(one.state)}, view: AnyView(${one.view.replace(/\n/g, "\n        ")})),`);
    return [`  private static func ${fn(set, at)}() -> [DesignCanvasCell] {`, "    [", ...rows, "    ]", "  }"].join("\n");
  });
  return [
    "// design-canvas: the Design System's parts and tokens drawn alone, one cell per variant and state, written by system-generate.mjs",
    "// from generated/system-plan.json and project/samples.swift. Local to this Mac and never committed; written again on every Design",
    "// System run, so change a part, its sample or a token, never this file. The specimen sheet turns a cell's disabled, dark and",
    "// large-text state on itself. Compiled in Debug builds only.",
    "",
    "#if DEBUG && canImport(UIKit)",
    "import SwiftUI",
    "import UIKit",
    "",
    "@objc(DesignCanvasSpecimens) final class CanvasSpecimens: NSObject, DesignCanvasSpecimenSource {",
    "  private static let table: [(String, () -> [DesignCanvasCell])] = [",
    ...order.map((set, at) => `    (${swiftString(set)}, ${fn(set, at)}),`),
    "  ]",
    "",
    "  static func cells(_ sets: [String]) -> [DesignCanvasCell] {",
    "    table.filter { sets.isEmpty || sets.contains($0.0) }.flatMap { $0.1() }",
    "  }",
    "",
    ...bodies,
    "}",
    "#endif",
    "",
  ].join("\n");
}

/**
 * The cell's part alone, from the specimen reader's dressed cell (ios/specimens.mjs `specimenSwift`): its mark and the column's own
 * modifiers taken off, since the runtime's sheet marks every cell and applies disabled, dark and large text itself. A UIKit part
 * keeps its host, and its disabled cell keeps `isEnabled = false`, which no SwiftUI modifier reaches.
 */
export function cellView(cell) {
  const markText = `.canvasSpecimenCell(${swiftString(cell.id)})`;
  const at = cell.code.indexOf(markText);
  let view = at >= 0 ? cell.code.slice(0, at) : cell.call;
  if (cell.state === "large-text") view = view.replace(/\.dynamicTypeSize\(\.accessibility2\)$/, "");
  return view;
}

/**
 * The adapter's `specimenSource(sets, ctx)` (system-generate.mjs `generateSystem`): the specimen reader's cells for the plan's sets,
 * written in the runtime's registry shape. `ctx.read(sets, ctx)` stands in for the reader in tests. `left` names what is cut from
 * the screens instead.
 */
async function specimenSource(sets, ctx = {}) {
  /* The Design System read from the code (ios/catalog.mjs): each part from its sample in project/samples.swift, each token
     drawn by its group. */
  if (sets.some((set) => set.kind)) {
    const { codeCells, withSamples, SAMPLES_FILE } = await import("../ios/samples.mjs");
    const samples = readText(path.join(ctx.canvasDir ?? path.join(ctx.root, "design-canvas"), SAMPLES_FILE)) ?? "";
    return { file: "generated/ios/CanvasSpecimens.swift", text: withSamples(specimensText(codeCells(sets), { bySet: true }), samples), left: [] };
  }
  let out;
  if (typeof ctx.read === "function") out = await ctx.read(sets, ctx);
  else {
    const { loadIndex } = await import("../components.mjs");
    const { specimenSwift } = await import("../ios/specimens.mjs");
    const { refineSites } = await import("../lang/swift.mjs");
    const index = await loadIndex({ root: ctx.root, canvasDir: ctx.canvasDir, settings: ctx.settings, adapter: ctx.adapter });
    const wanted = new Set(sets.map((set) => `${set.source}#${set.part}`));
    await refineSites(index, ctx.root, { only: (file, name) => wanted.has(`${file}#${name}`) }).catch(() => 0);
    out = specimenSwift(sets, index);
  }
  const cells = (out.cells ?? []).map((one) => ({ set: one.set, variant: one.variant, state: one.state, view: cellView(one) }));
  return { file: "generated/ios/CanvasSpecimens.swift", text: specimensText(cells), left: out.left ?? [] };
}

/* ------------------------------------------------------------------ saves */

/** The files that name the app's dependencies: CocoaPods, Swift packages, Carthage, and the Xcode project's package references. */
const MANIFESTS = new Set(["Podfile", "Podfile.lock", "Package.swift", "Package.resolved", "Cartfile", "Cartfile.resolved", "project.pbxproj"]);
/** Dependencies with a network stack of their own, which URLSession's protocol classes never see. */
const UNSEEN_PACKAGES = /firebase|grpc|\brealm|starscream|socket\.io|socketio|swiftphoenixclient|swift-nio|async-http-client|amplify|aws-sdk-swift/i;
/**
 * Swift that sends past the canvas's URLProtocol: those SDKs imported, a WebSocket task, a background session, a configuration made
 * with its plain initializer, Network.framework's connections, streams to a host.
 */
const UNSEEN_CODE =
  /\bimport\s+(?:Firebase\w*|GRPC\w*|NIO\w*|AsyncHTTPClient|Starscream|SocketIO|SwiftPhoenixClient|ApolloWebSocket|RealmSwift|Realm|Amplify\w*)\b|\bURLSessionWebSocketTask\b|\bwebSocketTask\s*\(|\bstreamTask\s*\(|\.background\s*\(\s*withIdentifier\s*:|\bURLSessionConfiguration\s*\(\s*\)|\bNW(?:Connection|Listener|ConnectionGroup|Multiplex\w*)\b|\bCFStreamCreatePairWith\w*|\bgetStreamsToHost\b/;
const MANIFEST_SKIP = new Set(["node_modules", "design-canvas", "build", "DerivedData", "Pods", "Carthage", "vendor", ".git", ".build"]);

/** The dependency files under the project, a few folders deep (a workspace's Package.resolved sits three down). */
function manifestFiles(root) {
  const found = [];
  const walk = (dir, depth) => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const one of entries) {
      if (one.isDirectory()) {
        if (depth < 4 && !MANIFEST_SKIP.has(one.name)) walk(path.join(dir, one.name), depth + 1);
      } else if (one.isFile() && MANIFESTS.has(one.name)) found.push(path.join(dir, one.name));
    }
  };
  walk(root, 0);
  return found;
}

/**
 * Whether the app's saves are stopped on the device: true when its requests go through URLSession's shared session or sessions made
 * from the default or ephemeral configuration, which the canvas's URLProtocol sees. False when a dependency file names a stack of
 * its own (`UNSEEN_PACKAGES`: Firebase, gRPC, Realm, a socket library) or the app's Swift sends another way (`UNSEEN_CODE`); the
 * explorer then asks for `"backendSafe": true` first.
 */
export function abortsWritesFor(root) {
  if (manifestFiles(root).some((file) => UNSEEN_PACKAGES.test(readText(file) ?? ""))) return false;
  return !swiftFiles(root).files.some((file) => UNSEEN_CODE.test(codeOf(readText(path.join(root, file)) ?? "")));
}

/* ------------------------------------------------------------------ the adapter */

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
  lintOption: (file, ctx) =>
    lintSwiftOption(file, {
      ...ctx,
      loadIndex: async () => {
        const { loadIndex } = await import("../components.mjs");
        return loadIndex({ root: ctx.root, canvasDir: ctx.canvasDir, adapter: ctx.adapter });
      },
    }),
  routeFiles,
  sourceIndex: (root, ctx) => swiftIndex(root, ctx),
  installPlan,
  prepare,
  openDriver,
  specimenSource,
  markParts,
};
