/**
 * design-canvas: an iPhone app built for the canvas: a Debug build for the simulator into the project's own
 * `design-canvas/.build/ios` (never Xcode's shared DerivedData, so the canvas never fights the person's Xcode for a build), a stamp
 * that says what it was built from, and the install on the phone.
 *
 *   prepareApp({ root, settings, device })  build when stale, install when the phone lacks this build: one call per run
 *   buildApp({ root, settings, udid })      the build alone; `force` builds even when nothing changed
 *   installApp({ root, device, built })     the install alone, recorded in the stamp per phone
 *
 * Debug, because `#Preview` bodies (the Design System's cells) and the canvas's local lines are written for it. Signing is left as
 * the project has it: a simulator build signs to run locally, and turning signing off breaks an app with entitlements.
 *
 * Stale means: never built here, Xcode or the scheme changed, the built app is gone, or any input changed since the stamp: a Swift
 * or Objective-C source, a plist, an asset catalog, a storyboard, strings, the project or workspace files, a package manifest, or
 * the canvas's own Swift (design-canvas/ios, design-canvas/project, design-canvas/generated), followed through the per-file links
 * the install puts in the app's folder. Xcode's per-user state (xcuserdata), build folders and the canvas's pictures never count.
 * A file added or removed counts too (the stamp keeps a digest of the input list). One build per run, never per frame.
 *
 * Every answer is `{ ok, ... }` with `why` in words when it is false; a failed build also carries the compiler's `errors`
 * (`{ file, real, line, column, message }`, `real` being the file a link in the app's folder points at, so an option's compile
 * error is named by the option file itself).
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";

import { oneAtATime, runCommand } from "../device/index.mjs";

/** Where the canvas builds, relative to the project root. */
export const BUILD_DIR = path.join("design-canvas", ".build", "ios");
const XCODE_FIX = '"xcode": { "project": "<name>.xcodeproj", "scheme": "<scheme>" } in design-canvas/settings.json';
const BUNDLE_FIX = '"simulator": { "bundleId": "<app id>" }';
/** A build of a large app can take long; one that runs past this is stopped and reported. */
const BUILD_TIMEOUT_MS = 45 * 60_000;

/** Builds never overlap in one process: two into one derived data folder break each other. */
const buildQueue = oneAtATime();

export function buildPaths(root) {
  const dir = path.join(root, BUILD_DIR);
  return {
    dir,
    stamp: path.join(dir, "stamp.json"),
    log: path.join(dir, "build.log"),
    products: path.join(dir, "Build", "Products", "Debug-iphonesimulator"),
  };
}

/** The `xcodebuild` arguments of the canvas's Debug build. No phone named means any simulator. */
export function xcodebuildArgs(xcode, { udid = null, derivedData } = {}) {
  const container = xcode?.workspace ? ["-workspace", xcode.workspace] : xcode?.project ? ["-project", xcode.project] : null;
  if (!container) throw new Error(`the iPhone app's settings names neither a project nor a workspace: ${XCODE_FIX}`);
  return [
    "build",
    ...container,
    "-scheme",
    xcode.scheme,
    "-configuration",
    "Debug",
    "-destination",
    udid ? `id=${udid}` : "generic/platform=iOS Simulator",
    "-derivedDataPath",
    derivedData,
    /* The project's own macros and package plugins already run in its own builds; the command line would otherwise stop at a
       trust prompt nobody can answer. */
    "-skipMacroValidation",
    "-skipPackagePluginValidation",
    "COMPILER_INDEX_STORE_ENABLE=NO",
  ];
}

/* ------------------------------------------------------------------ what the build is made from */

const INPUT_EXTENSIONS = new Set([
  ".swift", ".m", ".mm", ".h", ".c", ".cc", ".cpp", ".metal",
  ".plist", ".entitlements", ".xcconfig", ".pbxproj", ".xcscheme", ".xcworkspacedata", ".xcprivacy",
  ".storyboard", ".xib", ".strings", ".stringsdict", ".xcstrings",
  ".ttf", ".otf", ".resolved",
]);
/** Folders whose every file is an input (asset catalogs, data models, localizations, bundles). */
const INPUT_FOLDERS = /\.(xcassets|xcdatamodeld|xcdatamodel|lproj|bundle|xcmappingmodel|scnassets|rcproject)$/;
const SKIPPED = new Set([".git", ".build", "build", "DerivedData", "node_modules", "xcuserdata", ".swiftpm-cache", ".DS_Store"]);
/** Under design-canvas/, only the canvas's Swift is part of the app. */
const CANVAS_INPUTS = new Set(["ios", "project", "generated"]);

/**
 * The build's inputs right now: `{ newest, newestFile, count, digest }`, `newest` the latest change time in milliseconds,
 * `digest` a hash of the sorted input list. A link is followed to the file it points at; a linked folder is never walked.
 */
export function sourceState(root) {
  const files = [];
  let newest = 0;
  let newestFile = null;
  let rootReal = root;
  try {
    rootReal = realpathSync(root);
  } catch {
    /* A root that cannot be resolved has no links into itself to name. */
  }
  /* A link in the app's folder is named by the file it points at, so a change reads as the option or runtime file itself. */
  const nameOf = (full, rel) => {
    try {
      const real = realpathSync(full);
      return real.startsWith(`${rootReal}${path.sep}`) ? path.relative(rootReal, real).split(path.sep).join("/") : rel;
    } catch {
      return rel;
    }
  };
  const walk = (dir, relative, inFolder) => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (SKIPPED.has(entry.name)) continue;
      const full = path.join(dir, entry.name);
      const rel = relative ? `${relative}/${entry.name}` : entry.name;
      if (!relative && entry.name === "design-canvas") {
        for (const part of CANVAS_INPUTS) walk(path.join(full, part), `design-canvas/${part}`, false);
        continue;
      }
      let info;
      try {
        info = entry.isSymbolicLink() ? statSync(full) : lstatSync(full);
      } catch {
        continue;
      }
      if (entry.isDirectory()) {
        walk(full, rel, inFolder || INPUT_FOLDERS.test(entry.name));
        continue;
      }
      if (!info.isFile()) continue;
      const counted = inFolder || INPUT_EXTENSIONS.has(path.extname(entry.name)) || entry.name === "Package.swift" || entry.name === "contents";
      if (!counted) continue;
      files.push(rel);
      if (info.mtimeMs > newest) {
        newest = info.mtimeMs;
        newestFile = entry.isSymbolicLink() ? nameOf(full, rel) : rel;
      }
    }
  };
  walk(root, "", false);
  files.sort();
  return { newest, newestFile, count: files.length, digest: createHash("sha256").update(files.join("\n")).digest("hex").slice(0, 16) };
}

/** Why the stamp no longer describes the app on disk, or null when it does. */
export function staleWhy({ stamp, sources, xcode, xcodeVersion, root = null }) {
  if (!stamp) return "it was never built here";
  if (stamp.xcode !== xcodeVersion) return `Xcode changed (${stamp.xcode} to ${xcodeVersion})`;
  if (stamp.scheme !== xcode.scheme) return `the scheme changed (${stamp.scheme} to ${xcode.scheme})`;
  /* The same project named relative to the root or as a full path is the same project. */
  const same = (one) => (root && typeof one === "string" ? path.resolve(root, one) : one);
  const container = xcode.workspace ?? xcode.project;
  if (same(stamp.container) !== same(container)) return `the project changed (${stamp.container} to ${container})`;
  if (stamp.sources?.digest !== sources.digest) return "a file was added or removed";
  if (sources.newest > (stamp.sources?.newest ?? 0)) return `${sources.newestFile} changed`;
  return null;
}

export function readStamp(root) {
  try {
    return JSON.parse(readFileSync(buildPaths(root).stamp, "utf8"));
  } catch {
    return null;
  }
}

function writeStamp(root, stamp) {
  const { dir, stamp: file } = buildPaths(root);
  mkdirSync(dir, { recursive: true });
  writeFileSync(file, `${JSON.stringify(stamp, null, 2)}\n`);
}

/* ------------------------------------------------------------------ errors */

const LOCATED = /^(\/[^\n:]+?):(\d+):(\d+): error: (.+)$/;
const BARE = /^(?:[\w.-]+: )?error: (.+)$/;

/** The compiler's errors in a build log, each once, in order. */
export function compileErrors(log) {
  const seen = new Set();
  const out = [];
  for (const line of String(log ?? "").split("\n")) {
    const located = LOCATED.exec(line.trim());
    const bare = located ? null : BARE.exec(line.trim());
    if (!located && !bare) continue;
    if (seen.has(line.trim())) continue;
    seen.add(line.trim());
    if (located) {
      const file = located[1];
      let real = file;
      try {
        if (lstatSync(file).isSymbolicLink()) real = path.resolve(path.dirname(file), readlinkSync(file));
      } catch {
        /* The file is gone since the build: name it as the compiler did. */
      }
      out.push({ file, real, line: Number(located[2]), column: Number(located[3]), message: located[4] });
    } else out.push({ file: null, real: null, line: null, column: null, message: bare[1] });
  }
  return out;
}

const said = (error) => (error.file ? `${path.basename(error.file)}:${error.line}:${error.column}: ${error.message}` : error.message);

/* ------------------------------------------------------------------ build */

async function xcodeVersion(run) {
  const answer = await run("xcodebuild", ["-version"], { timeout: 60_000 });
  if (!answer.ok) return { ok: false, why: answer.missing ? "Xcode is not on this Mac (xcodebuild)" : `xcodebuild did not answer: ${(answer.stderr || answer.stdout).trim().split("\n").pop()}` };
  const build = /Build version (\S+)/.exec(answer.stdout)?.[1];
  return build ? { ok: true, version: build } : { ok: false, why: "xcodebuild -version said no build version" };
}

/** The app the build made: the one with the settings' bundle id, else the one named after the scheme, else the only one. */
async function builtApp(products, { bundleId, scheme }, run) {
  const apps = existsSync(products) ? readdirSync(products).filter((name) => name.endsWith(".app")).sort() : [];
  if (apps.length === 0) return { ok: false, why: `the build made no app in ${products}` };
  const ids = new Map();
  for (const app of apps) {
    const read = await run("plutil", ["-extract", "CFBundleIdentifier", "raw", path.join(products, app, "Info.plist")], { timeout: 10_000 });
    if (read.ok) ids.set(app, read.stdout.trim());
  }
  let chosen = bundleId ? apps.find((app) => ids.get(app) === bundleId) : null;
  if (!chosen && bundleId) return { ok: false, why: `no built app has the bundle id ${bundleId} (built: ${apps.map((app) => `${app} ${ids.get(app) ?? "?"}`).join(", ")})` };
  chosen ??= apps.find((app) => app === `${scheme}.app`) ?? (apps.length === 1 ? apps[0] : null);
  if (!chosen) return { ok: false, why: `several apps were built (${apps.join(", ")}): name the one to photograph with ${BUNDLE_FIX}` };
  const id = ids.get(chosen);
  if (!id) return { ok: false, why: `the bundle id of ${chosen} could not be read` };
  return { ok: true, app: path.join(products, chosen), bundleId: id };
}

/**
 * Builds the app when it is stale (or `force`). `{ ok, rebuilt, why, app, bundleId, builtAt, errors?, log }`; `why` says what made
 * it build, or why it failed. `run` stands in for the command runner in tests.
 */
export function buildApp({ root, settings = {}, udid = null, run = runCommand, force = false } = {}) {
  return buildQueue(async () => {
    const xcode = settings.xcode;
    const paths = buildPaths(root);
    if (!xcode?.scheme || !(xcode.project || xcode.workspace)) return { ok: false, rebuilt: false, why: `the app has no build settings yet: ${XCODE_FIX}` };
    const version = await xcodeVersion(run);
    if (!version.ok) return { ok: false, rebuilt: false, why: version.why };
    const stamp = readStamp(root);
    const sources = sourceState(root);
    const stale = force ? "a build was asked for" : stamp && !existsSync(stamp.app) ? "the built app is gone" : staleWhy({ stamp, sources, xcode, xcodeVersion: version.version, root });
    if (!stale) return { ok: true, rebuilt: false, why: null, app: stamp.app, bundleId: stamp.bundleId, builtAt: stamp.builtAt, log: paths.log };

    mkdirSync(paths.dir, { recursive: true });
    /* The stamp goes first: a build stopped halfway must never leave the previous stamp describing a changed app. */
    rmSync(paths.stamp, { force: true });
    const started = Date.now();
    const built = await run("xcodebuild", xcodebuildArgs(xcode, { udid, derivedData: paths.dir }), { timeout: BUILD_TIMEOUT_MS, maxBuffer: 512 * 1024 * 1024 });
    const log = `${built.stdout ?? ""}${built.stderr ? `\n${built.stderr}` : ""}`;
    writeFileSync(paths.log, log);
    if (!built.ok) {
      const errors = compileErrors(log);
      const first = errors[0] ? `: ${said(errors[0])}` : built.missing ? ": xcodebuild is not on this Mac" : `: see ${paths.log}`;
      return { ok: false, rebuilt: false, why: `the Debug build failed${first}`, errors, log: paths.log };
    }
    const found = await builtApp(paths.products, { bundleId: settings.simulator?.bundleId ?? null, scheme: xcode.scheme }, run);
    if (!found.ok) return { ok: false, rebuilt: true, why: found.why, log: paths.log };
    const builtAt = new Date(started).toISOString();
    writeStamp(root, {
      builtAt,
      seconds: Math.round((Date.now() - started) / 1000),
      xcode: version.version,
      scheme: xcode.scheme,
      container: xcode.workspace ?? xcode.project,
      app: found.app,
      bundleId: found.bundleId,
      sources,
      installed: {},
    });
    return { ok: true, rebuilt: true, why: stale, app: found.app, bundleId: found.bundleId, builtAt, log: paths.log };
  });
}

/* ------------------------------------------------------------------ install */

/**
 * Installs the build on the device's phone unless the stamp says this build is already there and the phone still has the app.
 * `built` is buildApp's answer. `{ ok, installed, why? }`.
 */
export async function installApp({ root, device, built }) {
  if (!built?.app || !existsSync(built.app)) return { ok: false, installed: false, why: `the built app is missing (${built?.app ?? "no build"}): build again` };
  const phone = await device.target();
  if (!phone.ok) return { ok: false, installed: false, why: phone.why };
  const stamp = readStamp(root);
  if (stamp?.builtAt === built.builtAt && stamp.installed?.[phone.id] === built.builtAt) {
    const there = await device.on(["get_app_container"], [built.bundleId, "app"], { timeout: 30_000 });
    if (there.ok) return { ok: true, installed: false };
  }
  const done = await device.install(built.app);
  if (!done.ok) return { ok: false, installed: false, why: `the app did not install on the simulator: ${done.why}` };
  if (stamp?.builtAt === built.builtAt) writeStamp(root, { ...stamp, installed: { ...(stamp.installed ?? {}), [phone.id]: built.builtAt } });
  return { ok: true, installed: true };
}

/**
 * The app ready on the phone for a run: built when stale, installed when the phone lacks this build. The build targets the
 * device's phone. `{ ok, rebuilt, installed, app, bundleId, why, errors? }`.
 */
export async function prepareApp({ root, settings = {}, device, run = runCommand, force = false } = {}) {
  const phone = await device.target();
  if (!phone.ok) return { ok: false, rebuilt: false, installed: false, why: phone.why };
  const built = await buildApp({ root, settings, udid: phone.id, run, force });
  if (!built.ok) return { ...built, installed: false };
  const installed = await installApp({ root, device, built });
  if (!installed.ok) return { ok: false, rebuilt: built.rebuilt, installed: false, why: installed.why, app: built.app, bundleId: built.bundleId };
  return { ok: true, rebuilt: built.rebuilt, installed: installed.installed, app: built.app, bundleId: built.bundleId, why: built.why };
}
