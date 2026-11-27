/**
 * design-canvas — the Android adapter (Kotlin, Jetpack Compose and Views), loaded by `adapterFor` (platforms/index.mjs) for every
 * project `platformOf` calls "android": a Gradle module that applies `com.android.application`.
 *
 *   capabilities    pictures from the emulator, the device explorer, a slot inside a real screen (`CanvasSlot`), options and the
 *                   Design System on the canvas's own page (`SpecimenActivity`), Open proved on the device, network rules through
 *                   the OkHttp interceptor. Saves are not aborted by the adapter's word: whether every client the app builds
 *                   carries the interceptor, with no other HTTP stack beside OkHttp, is the project's (`abortsWritesFor`, which
 *                   the explorer's saves gate asks for each project), so the explorer asks for `"backendSafe": true` until then
 *   option          `<n>-<name>.kt` options, each in a package of its own (`optionPackage`) and named on the JVM by
 *                   `@file:JvmName("Option<n><Name>")`; the registry `generated/android/Explore.kt` (`object CanvasExplore`)
 *   lintOption      what can be read without a compiler: the file's JvmName and package, `option` with its label and note,
 *                   `states` against the question map, an import of the product that names nothing there, a raw Material control
 *                   where the product has a part for the job (a `// design-canvas:bespoke <why>` line excuses one, the first on or after it), the screen drawn again
 *                   inside a slot, and the new words. The Gradle build is the import check
 *   routeFiles      the app's Navigation Compose routes (`composable("trips/{id}")`, `dialog(...)`)
 *   sourceIndex     the Kotlin reader (lang/kotlin.mjs)
 *   installPlan     what the canvas puts into the app (below)
 *   prepare         `./gradlew <module>:install<Variant>` (settings `gradle`, `:app` and `debug` by default), only when a file the
 *                   debug build is made of changed since the last install (design-canvas/rounds/gradle-install.json)
 *   openDriver      the driver the settings name, handed the app's package from its Gradle file when the settings name none, and,
 *                   for the compose driver, the component index's names (the Kotlin index) to tell the project's parts apart
 *   specimenSource  `generated/android/System.kt` (`object CanvasSystem`): each Design System cell, a part drawn alone inside the
 *                   app's theme (`systemKotlin`)
 *
 * The install plan, for an app that uses Compose (the canvas's part inside the app is written in it):
 *
 *   the canvas's files   the stubs (`ANDROID_STUBS` in drivers/compose.mjs: the provider, the state, the slot, the specimen
 *                        activity, the semantics and inspection readers) into the module's `src/debug/`, which Android merges into
 *                        debug builds only; the OkHttp interceptor only into an app that uses OkHttp. When the module already has a
 *                        debug manifest of its own, the provider and the activity go into its <application> as one
 *                        `design-canvas:local` block instead
 *   local lines          in the module's Gradle file: the debug source set takes design-canvas/project (the states file and the
 *                        options) and design-canvas/generated/android (the registries); `ui-tooling` for the debug build when the
 *                        module has none (what drew which part is read through it). Beside the app's `rememberNavController()`:
 *                        `designcanvas.CanvasNav.bind(...)`, so a frame's route is navigated to. After the app's
 *                        `OkHttpClient.Builder()`: the interceptor. Each line is marked and never reaches a commit
 *   the states file      design-canvas/project/CanvasStates.kt, a starter the team writes each pinned state's setup in, once a
 *                        screen declares a state
 *   new settings         `emulator`: the app's package and the compose driver (uiautomator for an app without Compose); `gradle`
 *                        when the module is not `:app`
 *
 * An app built with Views only gets no files: its frames are photographed through UI Automator, and a pinned state, an option or
 * a Design System cell is a to-do. The canvas's lines in the app's main source name `designcanvas.*`, which only the debug source
 * set has, so a release build of the working copy fails while they are in it; the install says so.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";

import { jobOf } from "../components.mjs";
import { excusedUses, HAND_DRAWN_CALLS, ownLookCalls, rawCallSites } from "../copies-guard.mjs";
import { ANDROID_STUBS } from "../drivers/compose.mjs";
import { kotlinFiles, kotlinIndex, kotlinString, KEYWORDS, matchClose, readKotlin, SCREEN_NAME, splitTop, valueOf } from "../lang/kotlin.mjs";
import { codeOf, countRaw, rawTableFor } from "../lang/raw-controls.mjs";
import { platformOf } from "../stack.mjs";

const LOCAL = "design-canvas:local";
/** Where the canvas's Kotlin files live under design-canvas/. */
export const STATES_FILE = "design-canvas/project/CanvasStates.kt";
export const EXPLORE_FILE = "generated/android/Explore.kt";
export const SYSTEM_FILE = "generated/android/System.kt";
/** The core files a phone app keeps: no web specimen. */
const KIT = ["types.ts", "system.ts"];
const RAW = rawTableFor("android").kotlin;

const posix = (rel) => rel.split(path.sep).join("/");
const readText = (file) => {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return null;
  }
};
const readJson = (file) => {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
};
const upperFirst = (text) => text.charAt(0).toUpperCase() + text.slice(1);

/* ------------------------------------------------------------------ the project's facts */

/**
 * The app module: `{ dir, buildFile, kts, gradlePath, appId, compose, okhttp, text }`, or null when no Gradle file applies
 * `com.android.application`. `dir` is the module's folder ("." at the root), `gradlePath` its Gradle path (":app", "" at the root),
 * `appId` its `applicationId` (else its `namespace`, which AGP takes for it), `compose` whether it builds Compose, `okhttp` whether
 * the app builds its requests through OkHttp (or Retrofit).
 */
export function moduleOf(root) {
  let found = null;
  try {
    found = platformOf(root);
  } catch {
    found = null;
  }
  const named = /^(\S+) applies com\.android\.application$/.exec(found?.why ?? "")?.[1] ?? null;
  const buildFile = named ?? ["app/build.gradle.kts", "app/build.gradle", "build.gradle.kts", "build.gradle"].find((one) => /com\.android\.application|android\.application/.test(readText(path.join(root, one)) ?? "")) ?? null;
  if (!buildFile) return null;
  const text = readText(path.join(root, buildFile)) ?? "";
  const dir = path.posix.dirname(posix(buildFile));
  const catalog = readText(path.join(root, "gradle", "libs.versions.toml")) ?? "";
  const appId = /\bapplicationId\s*=?\s*["']([\w.]+)["']/.exec(text)?.[1] ?? /\bnamespace\s*=?\s*["']([\w.]+)["']/.exec(text)?.[1] ?? null;
  const compose =
    /buildFeatures\s*\{[^}]*\bcompose\s*=?\s*true/.test(text) || /plugins?\.kotlin\.compose|org\.jetbrains\.kotlin\.plugin\.compose|compose[-.]bom|androidx\.compose|libs\.androidx\.compose/.test(text);
  const uses = /\bokhttp3?\b|\bretrofit2?\b/i;
  const okhttp = uses.test(text) || /com\.squareup\.okhttp3|com\.squareup\.retrofit2/.test(catalog) || kotlinFiles(root).files.some((file) => /\bimport\s+okhttp3\./.test(readText(path.join(root, file)) ?? ""));
  return { dir, buildFile: posix(buildFile), kts: buildFile.endsWith(".kts"), gradlePath: dir === "." ? "" : `:${dir.split("/").join(":")}`, appId, compose, okhttp, text };
}

/** The folder holding the Gradle wrapper: the project, else the module's folder or one above it; null when there is none. */
export function gradleRootOf(root, mod = moduleOf(root)) {
  const candidates = [root, ...(mod && mod.dir !== "." ? [path.join(root, mod.dir), path.dirname(path.join(root, mod.dir))] : [])];
  return candidates.find((dir) => existsSync(path.join(dir, "gradlew"))) ?? null;
}

/** The Gradle task that builds and installs the debug build: `<module>:install<Variant>`. */
export function installTask(settings = {}, mod = null) {
  const module = settings?.gradle?.module ?? (mod ? mod.gradlePath : ":app");
  const variant = settings?.gradle?.variant ?? "debug";
  return `${module ? `${module}:` : ""}install${upperFirst(variant)}`;
}

/** Other HTTP stacks a module may name in its Gradle file or the version catalog, whose requests never meet an OkHttp interceptor. */
const OTHER_STACKS = /io\.ktor|ktor-client|com\.android\.volley|\bvolley\b|com\.google\.firebase|\bfirebase[-.]|io\.grpc|\bgrpc[-.]|org\.chromium\.net|\bcronet\b|com\.apollographql/i;
const CLIENT_SKIP = new Set(["build", ".gradle", ".git", ".idea", ".cxx", ".kotlin", "node_modules", "design-canvas", "generated", "intermediates"]);
const CLIENT_TEST_DIR = /^(?:test|androidTest|testFixtures|unitTest|screenshotTest)(?:[A-Z]\w*)?$/;

/** The app's Kotlin and Java sources outside the debug and test source sets, `{ file, code }` with comments and strings blanked. */
function clientSources(root) {
  const out = [];
  const walk = (rel) => {
    let entries;
    try {
      entries = readdirSync(rel ? path.join(root, rel) : root, { withFileTypes: true });
    } catch {
      return;
    }
    for (const one of entries) {
      if (one.name.startsWith(".")) continue;
      const at = rel ? `${rel}/${one.name}` : one.name;
      if (one.isDirectory()) {
        if (CLIENT_SKIP.has(one.name) || CLIENT_TEST_DIR.test(one.name) || /(?:^|\/)src\/debug$/.test(at)) continue;
        walk(at);
      } else if (one.isFile() && /\.(?:kt|java)$/.test(one.name)) out.push({ file: at, code: codeOf(readText(path.join(root, at)) ?? "") });
    }
  };
  walk("");
  return out;
}

const BUILDER = /\bOkHttpClient\s*\.\s*Builder\s*\(\s*\)|\bOkHttpClient\s*\(\s*\)\s*\.\s*newBuilder\s*\(\s*\)/g;
const HOOKED = /designcanvas\s*\.\s*CanvasOkHttp\s*\.\s*interceptor/;
/** A client made with no builder, which carries no interceptor of the canvas's. */
const BARE_CLIENT = /\bOkHttpClient\s*\(\s*\)(?!\s*\.\s*newBuilder\b)/;

/** Each OkHttp builder chain in blanked code, `{ at, chain }`: from the builder to its `.build()`. */
function builderChains(code) {
  const chains = [];
  for (const match of code.matchAll(BUILDER)) {
    const from = match.index;
    const end = code.slice(from).search(/\.\s*build\s*\(\s*\)/);
    chains.push({ at: from, chain: end < 0 ? code.slice(from) : code.slice(from, from + end) });
  }
  return chains;
}

/**
 * The OkHttp builders in main source that do not carry the canvas's interceptor, `{ file, line }`, and whether any other client
 * escapes it: a client made with no builder, an OkHttp socket (its messages never meet an interceptor), a Retrofit that makes its
 * own client because it is given none.
 */
export function okhttpClients(root) {
  const bare = [];
  let escapes = false;
  for (const { file, code } of clientSources(root)) {
    for (const { at, chain } of builderChains(code)) if (!HOOKED.test(chain)) bare.push({ file, line: code.slice(0, at).split("\n").length });
    if (BARE_CLIENT.test(code) || /\.\s*newWebSocket\s*\(/.test(code)) escapes = true;
    for (const match of code.matchAll(/\bRetrofit\s*\.\s*Builder\s*\(\s*\)/g)) {
      const rest = code.slice(match.index);
      const end = rest.search(/\.\s*build\s*\(\s*\)/);
      if (!/\.\s*(?:client|callFactory)\s*\(/.test(end < 0 ? rest : rest.slice(0, end))) escapes = true;
    }
  }
  return { bare, escapes };
}

/**
 * Whether the app's saves are stopped on the device (decision 6): the module builds its requests through OkHttp, every OkHttp client
 * it builds carries the canvas's interceptor, no client escapes it (`okhttpClients`), and neither its Gradle file nor the version
 * catalog names another HTTP stack (`OTHER_STACKS`: Ktor, Volley, Firebase, gRPC, Cronet, Apollo). Any other Android app is
 * explored only after the project says it talks to a test or local backend.
 */
export function abortsWritesFor(root) {
  const mod = moduleOf(root);
  if (!mod?.okhttp) return false;
  const catalog = readText(path.join(root, "gradle", "libs.versions.toml")) ?? "";
  if (OTHER_STACKS.test(mod.text) || OTHER_STACKS.test(catalog)) return false;
  const sources = clientSources(root);
  if (!sources.some(({ code }) => HOOKED.test(code))) return false;
  const { bare, escapes } = okhttpClients(root);
  return bare.length === 0 && !escapes;
}

/* ------------------------------------------------------------------ options */

/** A name as one segment of a Kotlin package: `-` as `_`, a leading digit or a keyword taken out of the way. */
export function kotlinSegment(id) {
  let out = String(id).replace(/[^A-Za-z0-9_]/g, "_");
  if (/^\d/.test(out)) out = `_${out}`;
  if (KEYWORDS.has(out)) out = `${out}_`;
  return out;
}

/** The package an option file declares: `designcanvas.explore.<canvas>.<question>.o<n>_<name>`, one per file. */
export const optionPackage = (slug, question, id) => ["designcanvas", "explore", kotlinSegment(slug), kotlinSegment(question), kotlinSegment(`o${id}`)].join(".");
/** The package the files a question's options share declare (`inside.kt`). */
export const questionPackage = (slug, question) => ["designcanvas", "explore", kotlinSegment(slug), kotlinSegment(question)].join(".");
/** The JVM name an option file gives itself: `Option<n><Name>` (a hyphen is no legal JVM name). */
export const jvmNameOf = (id) => {
  const [n, ...words] = String(id).split("-");
  return `Option${n}${words.map(upperFirst).join("")}`;
};

/** The registry of every option (`generated/android/Explore.kt`): `{ file, text }`, `file` relative to design-canvas/. */
export function exploreRegistry(options) {
  const rows = options.map((one) => {
    const pkg = optionPackage(one.slug, one.question, one.id);
    return `        ${kotlinString(one.key)} to CanvasOption(${pkg}.option, ${pkg}.states),`;
  });
  const text = [
    "// design-canvas: every exploration option the app draws, keyed <canvas>/<question>/<option>. Written by snap.mjs --explore and",
    "// the canvas's hook from the files under design-canvas/project/explore/; never edited, never committed.",
    "package designcanvas.generated",
    "",
    "import designcanvas.CanvasOption",
    "import designcanvas.CanvasOptionSource",
    "",
    "object CanvasExplore : CanvasOptionSource {",
    rows.length > 0 ? "    override val options: Map<String, CanvasOption> = mapOf(" : "    override val options: Map<String, CanvasOption> = emptyMap()",
    ...(rows.length > 0 ? [...rows, "    )"] : []),
    "}",
    "",
  ].join("\n");
  return { file: EXPLORE_FILE, text };
}

export const option = {
  ext: ".kt",
  file: (n, name) => `${n}-${name}.kt`,
  pattern: /^\d+-[a-z0-9-]+\.kt$/,
  idOf: (file) => path.basename(file, ".kt"),
  registry: (options) => exploreRegistry(options),
};

/* ------------------------------------------------------------------ the option check */

const squeeze = (text) => String(text).toLowerCase().replace(/\s+/g, " ").trim();
const WORDS = new Map();
/** The product's words, lowercase: its Kotlin strings and its string resources. Read once per project. */
function productText(root) {
  if (WORDS.has(root)) return WORDS.get(root);
  const chunks = [];
  const { files, folders } = kotlinFiles(root);
  for (const file of files) chunks.push(readText(path.join(root, file)) ?? "");
  for (const folder of folders)
    if (/(?:^|\/)res$/.test(folder))
      for (const values of readdirSync(path.join(root, folder)).filter((one) => /^values/.test(one)))
        for (const file of ["strings.xml", "plurals.xml"]) chunks.push(readText(path.join(root, folder, values, file)) ?? "");
  const text = squeeze(chunks.join("\n"));
  WORDS.set(root, text);
  return text;
}

/** What each package of the product declares at its top level: `{ <package>: Set(name) }`. */
function declaredOf(root) {
  const out = {};
  for (const file of kotlinFiles(root).files) {
    const read = readKotlin(readText(path.join(root, file)) ?? "");
    const names = (out[read.package] ??= new Set());
    for (const fn of read.functions) names.add(fn.name);
    for (const type of read.classes) names.add(type.name);
    /* An extension property (`val TripStatus.label`, `val <T> List<T>.second`) declares the name after its receiver. */
    for (const m of read.code.matchAll(/^(?:[a-z]+\s+)*(?:val|var)\s+(?:<[^>\n]*>\s*)?(?:[\w.]+(?:<[^\n=]*?>)?\??\.)?([A-Za-z_]\w*)/gm)) names.add(m[1]);
  }
  return out;
}

/** The parts the product has for each job: `{ job: [name] }`, from the Kotlin index's exported parts. */
function partJobs(index) {
  const out = {};
  for (const entry of Object.values(index.components ?? {}))
    for (const [name, part] of Object.entries(entry.kotlin?.parts ?? {})) {
      /* An option is Compose: a View part is no replacement for a Compose control. */
      if (part.local || part.kind !== "composable") continue;
      const job = jobOf(name);
      if (job) (out[job] ??= []).push(name);
    }
  return out;
}

/**
 * The string arguments a person reads: `Text("...")`'s first, and `text`, `label`, `title`, `placeholder`, `description` ones.
 * `skip` holds ranges whose words are no copy (the option's own label and note).
 */
function readWords(src, code, skip = []) {
  const out = [];
  const skipped = (at) => skip.some(([from, to]) => at >= from && at <= to);
  for (const m of code.matchAll(/(?<![\w.])(?:Text|BasicText)\s*\(/g)) {
    if (skipped(m.index)) continue;
    const open = m.index + m[0].length - 1;
    const close = matchClose(code, open);
    if (close < 0) continue;
    const first = splitTop(code, open + 1, close)[0];
    if (!first) continue;
    const named = /^\s*([A-Za-z_]\w*)\s*=(?!=)/.exec(code.slice(first[0], first[1]));
    if (named && named[1] !== "text") continue;
    const value = valueOf(src.slice(named ? first[0] + named[0].length : first[0], first[1]));
    if (value.kind === "string") out.push(value.value);
  }
  for (const m of code.matchAll(/\b(?:text|label|title|placeholder|description|contentDescription)\s*=\s*"/g)) {
    if (skipped(m.index)) continue;
    const at = m.index + m[0].length - 1;
    const end = code.indexOf('"', at + 1);
    if (end < 0) continue;
    const value = valueOf(src.slice(at, end + 1));
    if (value.kind === "string") out.push(value.value);
  }
  return out;
}

/** The parts of an option file: `{ fields, states, statesAt }` from `val option = OptionInfo(...)` and `val states = mapOf(...)`. */
function optionParts(src, code) {
  const fields = {};
  let hasOption = false;
  const info = /^\s*(?:internal\s+|public\s+)?val\s+option\b[^=\n]*=\s*(?:designcanvas\.)?OptionInfo\s*\(/m.exec(code);
  if (info) {
    hasOption = true;
    const open = info.index + info[0].length - 1;
    const close = matchClose(code, open);
    const names = ["label", "note", "pros", "cons"];
    splitTop(code, open + 1, close).forEach(([from, to], at) => {
      const named = /^\s*([A-Za-z_]\w*)\s*=(?!=)/.exec(code.slice(from, to));
      const key = named ? named[1] : names[at];
      const value = valueOf(src.slice(named ? from + named[0].length : from, to));
      if (key && value.kind === "string") fields[key] = value.value;
    });
  }
  const statesAt = /^\s*(?:internal\s+|public\s+)?val\s+states\b[^\n=]*=\s*(?:mapOf|linkedMapOf|mutableMapOf)\s*(?:<[^\n]*?>)?\s*\(/m.exec(code);
  let states = null;
  if (statesAt) {
    const open = statesAt.index + statesAt[0].length - 1;
    const close = matchClose(code, open);
    states = [];
    for (const [from, to] of close < 0 ? [] : splitTop(code, open + 1, close)) {
      if (!/^\s*"/.test(code.slice(from, to))) continue;
      const open = code.indexOf('"', from);
      const key = valueOf(src.slice(open, code.indexOf('"', open + 1) + 1));
      if (key.kind === "string") states.push(key.value);
    }
  }
  const infoRange = info ? [info.index, matchClose(code, info.index + info[0].length - 1)] : null;
  return { fields, hasOption, states, infoRange, statesLine: statesAt ? src.slice(0, statesAt.index).split("\n").length + 1 : null };
}

/**
 * An option file judged (the adapter's `lintOption`, option-lint.mjs `optionChecker`): `{ problems, newCopy, states, fields, page }`.
 * `ctx` holds `root`, `canvasDir`, `slug`, `question`, `text`, `words`, `shared`, `inScreen`.
 */
export function lintOption(file, ctx = {}) {
  const { root, slug, question = { id: "", states: [] }, shared = false, inScreen = false } = ctx;
  const src = ctx.text ?? readText(file) ?? "";
  const code = codeOf(src);
  const name = path.basename(file);
  const problems = [];
  const say = (line, at = null) => problems.push(`${name}${at ? `:${at}` : ""}: ${line}`);
  const lineAt = (index) => src.slice(0, index).split("\n").length;
  const none = { newCopy: [], states: [], fields: {}, page: false };
  const id = shared ? null : option.idOf(file);

  if (!shared && !option.pattern.test(name)) say(`an Android option file is named <n>-<name>.kt in lowercase words (like 1-grouped.kt)`);
  const expected = shared ? questionPackage(slug, question.id) : optionPackage(slug, question.id, id);
  const pkg = /^\s*package\s+([\w.]+)/m.exec(code)?.[1] ?? null;
  if (pkg !== expected) say(`declares ${pkg ? `package ${pkg}` : "no package"}: write \`package ${expected}\`, the package of its own every option has, so two options never declare the same names`);
  if (!shared) {
    const jvm = /^\s*@file\s*:\s*JvmName\s*\(\s*"([^"]*)"\s*\)/m.exec(src)?.[1] ?? null;
    if (jvm !== jvmNameOf(id)) say(`${jvm ? `names itself ${jvm} on the JVM` : "gives no JVM name"}: write \`@file:JvmName("${jvmNameOf(id)}")\` above its package line`);
  }

  /* Imports: the canvas's own files are not the option's; a name the product's package does not declare breaks the debug build. */
  const declared = root ? declaredOf(root) : {};
  for (const m of code.matchAll(/^\s*import\s+([\w.]+)(?:\s+as\s+\w+)?/gm)) {
    const target = m[1];
    if (/^designcanvas\.(?:project|generated)\b/.test(target) || (target.startsWith("designcanvas.explore.") && !target.startsWith(questionPackage(slug, question.id))))
      say(`imports ${target} from the canvas's own files: an option imports only the product's code, the canvas's runtime (designcanvas.*) and its own question's shared file`, lineAt(m.index));
    else if (!target.startsWith("designcanvas.")) {
      const at = target.lastIndexOf(".");
      const pkgOf = target.slice(0, at);
      const last = target.slice(at + 1);
      if (declared[pkgOf] && last !== "*" && !declared[pkgOf].has(last)) say(`imports ${target}, which ${pkgOf} does not declare, so the debug build would break`, lineAt(m.index));
    }
  }

  /* Raw Material controls where the product has its own part for the job. */
  const index = root ? kotlinIndex(root) : { components: {} };
  const jobs = partJobs(index);
  /* A press handler on something that is no control (`Modifier.clickable {}`) is a button drawn by hand. A bespoke line excuses
     one call, the one on its line or the next line of code, never the file. */
  const table = { ...RAW, ...Object.fromEntries(HAND_DRAWN_CALLS.kotlin.map((name) => [name, "button"])) };
  const raw = countRaw(src, RAW, "kotlin");
  for (const name of HAND_DRAWN_CALLS.kotlin) {
    const found = rawCallSites(code, [name]).length;
    if (found > 0) raw[name] = found;
  }
  const counted = Object.entries(raw).filter(([control, count]) => count > 0 && (jobs[table[control]] ?? []).length > 0);
  const calls = rawCallSites(code, counted.map(([control]) => control)).map((one) => ({ ...one, line: lineAt(one.at) }));
  const excused = excusedUses(src, calls);
  for (const [control, count] of counted) {
    const job = table[control];
    const parts = jobs[job];
    const kept = calls.filter((one) => one.name === control && excused.has(one)).length;
    const what = control.startsWith(".") ? `a hand-drawn control (${control})` : `a raw ${control}(`;
    if (count > kept)
      say(`${what}: the product draws the ${job} job with its own part (${parts.slice(0, 3).join(", ")}), so use that part, or say why this one is one of a kind (// design-canvas:bespoke <why>)`);
  }
  /* A look of its own, whatever bespoke lines it has. */
  for (const one of ownLookCalls(code, "kotlin")) say(one.line, lineAt(one.at));

  /* Inside a real screen: the screen is drawn around the option, so the option never draws a screen again. */
  if (inScreen) {
    if (shared) say("draws a page around the options, but this question's options are built inside the real screen (the map's slot), which is already around them: delete this file");
    const screens = new Set();
    for (const entry of Object.values(declared)) for (const one of entry) if (/^[A-Z]/.test(one) && SCREEN_NAME.test(one)) screens.add(one);
    for (const m of code.matchAll(/(?<![\w.])([A-Z]\w*)\s*[({]/g))
      if (screens.has(m[1])) say(`draws ${m[1]}, a whole screen: the real screen is drawn around this option, so draw only what the option changes`, lineAt(m.index));
  }

  const parts = optionParts(src, code);
  const words = `${squeeze(ctx.words ?? "")} ${root ? productText(root) : ""}`;
  const newCopy = [...new Set(readWords(src, code, parts.infoRange ? [parts.infoRange] : []).filter((one) => /\p{L}/u.test(one) && !words.includes(squeeze(one))))];
  if (shared) return { problems, ...none, newCopy };

  if (!parts.hasOption) say('declares no `val option = OptionInfo(label = "...", note = "...")`');
  else for (const key of ["label", "note"]) if (typeof parts.fields[key] !== "string") say(`\`option\` has no ${key} written as plain text`);
  const rendered = parts.states ?? [];
  if (parts.states === null) say("declares no `val states = mapOf(...)`, one drawing per state the question map names, as `\"<state>\" to { props -> ... }`");
  const named = (question.states ?? []).map((one) => one.id);
  const required = question.options === 1 || question.allStates === true ? named : named.slice(0, 1);
  if (parts.states !== null)
    for (const want of required)
      if (!rendered.includes(want)) say(required.length === 1 ? `draws no "${want}", the main state every option is drawn in first` : `draws no "${want}", a state the question map names`, parts.statesLine);
  for (const one of rendered) if (!named.includes(one)) say(`draws "${one}", which the question map does not name: add it to the map or take it out`, parts.statesLine);

  /* A whole page: `val page = true`, or the address of the page it stands for. */
  let page = false;
  const pageAt = /^\s*(?:internal\s+|public\s+)?val\s+page\b[^=\n]*=\s*([^\n]+)/m.exec(code);
  if (pageAt) {
    const value = valueOf(src.slice(pageAt.index + pageAt[0].length - pageAt[1].length, pageAt.index + pageAt[0].length));
    if (value.kind === "bool" && value.value) page = true;
    else if (value.kind === "string" && /^\/[^?#\s]*$/.test(value.value)) page = value.value;
    else say("`page` is `true` or the address of the page the option stands for, written as plain text", lineAt(pageAt.index));
    if (inScreen) say("this question's options are built inside the real screen (the map's slot), never on a page of their own: take `page` out", lineAt(pageAt.index));
  }
  return { problems, newCopy, states: rendered, fields: parts.fields, page };
}

/* ------------------------------------------------------------------ route files */

/** The app's Navigation Compose routes: `[{ route, file, dynamic }]`, a route's own arguments (`?tab={tab}`) left out. */
export function routeFiles(root) {
  const out = new Map();
  for (const file of kotlinFiles(root).files) {
    const src = readText(path.join(root, file)) ?? "";
    if (!/\b(?:composable|dialog)\s*\(/.test(src)) continue;
    const code = codeOf(src);
    for (const m of code.matchAll(/(?<![\w.])(?:composable|dialog)\s*\(\s*(?:route\s*=\s*)?"/g)) {
      const at = m.index + m[0].length - 1;
      const end = code.indexOf('"', at + 1);
      if (end < 0) continue;
      const value = valueOf(src.slice(at, end + 1));
      if (value.kind !== "string" || !value.value.trim()) continue;
      const route = `/${value.value.replace(/^\/+/, "").replace(/\?.*$/, "")}`;
      if (!out.has(route)) out.set(route, { route, file, dynamic: /\{[^}]+\}/.test(route) });
    }
  }
  return [...out.values()].sort((a, b) => a.route.localeCompare(b.route));
}

/* ------------------------------------------------------------------ the install plan */

/** The states starter: what each pinned state sets up before a screen, written by the team. */
export const STATES_STARTER = `/*
 * design-canvas: what each pinned state sets up before the app's first screen, for canvas frames that name one
 * (\`/trips?canvas=empty\`). Each entry runs once, before any activity is created, with the app's context: put the app's data where
 * that state needs it (an empty repository, a signed-out session, a seeded database). A frame naming a state missing here shows
 * the app as it opens, and the capture says so. Local to this Mac, never committed.
 */
package designcanvas.project

import android.content.Context
import designcanvas.CanvasStateSource

object CanvasStates : CanvasStateSource {
    override val states: Map<String, (Context) -> Unit> = mapOf(
        // "empty" to { context -> },
    )
}
`;

/** Is this debug manifest the canvas's own copy (written by an earlier install), not the team's? */
const isCanvasManifest = (text) => /designcanvas\.DesignCanvasProvider/.test(text ?? "") && /DELETE WITH: the design-canvas\/ folder/.test(text ?? "");

/** The provider and activity block of the stub manifest, `design-canvas:local begin` to `end`, as lines. */
function manifestBlock(skill) {
  const stub = readText(path.join(skill, "stubs", "android", "AndroidManifest.xml")) ?? "";
  const lines = stub.split("\n");
  const begin = lines.findIndex((line) => /design-canvas:local begin/.test(line));
  const end = lines.findIndex((line) => /design-canvas:local end/.test(line));
  return begin >= 0 && end > begin ? lines.slice(begin, end + 1) : [];
}

/** A team's debug manifest with the canvas's block added inside its <application>, or in an <application> of its own; null when it has no place. */
export function withManifestBlock(text, block) {
  const lines = text.split("\n");
  const close = lines.findIndex((line) => /^\s*<\/application>\s*$/.test(line));
  if (close >= 0) {
    const indent = `${/^\s*/.exec(lines[close])[0]}    `;
    lines.splice(close, 0, ...block.map((line) => `${indent}${line.trim() ? line.replace(/^\s{8}/, "") : ""}`.replace(/\s+$/, "")));
    return lines.join("\n");
  }
  if (lines.some((line) => /<application\b/.test(line))) return null;
  const end = lines.findIndex((line) => /^\s*<\/manifest>\s*$/.test(line));
  if (end < 0) return null;
  const body = block.slice(1, -1).map((line) => `        ${line.trim() ? line.replace(/^\s{8}/, "") : ""}`.replace(/\s+$/, ""));
  lines.splice(end, 0, `    ${block[0].trim()}`, "    <application>", ...body, "    </application>", `    ${block.at(-1).trim()}`);
  return lines.join("\n");
}

/** The text with lines added at its end, after its last line (which keeps its own end). */
const appended = (text, added) => `${text.endsWith("\n") || text === "" ? text : `${text}\n`}${added.join("\n")}\n`;

/** The debug source set line of the module's Gradle file: design-canvas/project and design-canvas/generated/android. */
export function sourceSetLine(mod) {
  const up = path.posix.relative(mod.dir === "." ? "." : mod.dir, "design-canvas") || "design-canvas";
  const dirs = [`${up}/project`, `${up}/generated/android`].map((one) => JSON.stringify(one));
  return mod.kts
    ? `android.sourceSets.getByName("debug").java.srcDirs(${dirs.join(", ")}) // ${LOCAL}`
    : `android.sourceSets.debug.java.srcDirs += [${dirs.join(", ")}] // ${LOCAL}`;
}

/** The ui-tooling line for the debug build: versionless under the Compose BOM, else at the module's Compose UI version; null when neither is known. */
export function toolingLine(mod, root) {
  const catalog = readText(path.join(root, "gradle", "libs.versions.toml")) ?? "";
  let coordinate = null;
  if (/compose[-.]bom/.test(mod.text)) coordinate = "androidx.compose.ui:ui-tooling";
  else {
    const version = /["']androidx\.compose\.ui:ui:([\w.-]+)["']/.exec(mod.text)?.[1] ?? /^\s*compose(?:-ui|Ui)?\s*=\s*["']([\w.-]+)["']/m.exec(catalog)?.[1] ?? null;
    if (version) coordinate = `androidx.compose.ui:ui-tooling:${version}`;
  }
  if (!coordinate) return null;
  return mod.kts ? `dependencies { debugImplementation("${coordinate}") } // ${LOCAL}` : `dependencies { debugImplementation "${coordinate}" } // ${LOCAL}`;
}

/** The first main-source Kotlin file holding `pattern` on a line of its own, with that line: `{ file, at, match }`, or null. */
function findLine(root, pattern) {
  for (const file of kotlinFiles(root).files) {
    if (/(?:^|\/)src\/debug\//.test(file)) continue;
    const text = readText(path.join(root, file)) ?? "";
    const lines = text.split("\n");
    const code = codeOf(text).split("\n");
    const at = code.findIndex((line) => pattern.test(line));
    if (at >= 0) return { file, at, match: pattern.exec(code[at]), indent: /^\s*/.exec(lines[at])[0] };
  }
  return null;
}

/** A text with `line` added after the first line `pattern` matches (in the blanked code); null when no line matches. */
function addAfter(text, pattern, lineFor) {
  const lines = text.split("\n");
  const code = codeOf(text).split("\n");
  const at = code.findIndex((line) => pattern.test(line));
  if (at < 0) return null;
  const match = pattern.exec(code[at]);
  lines.splice(at + 1, 0, lineFor(match, /^\s*/.exec(lines[at])[0]));
  return lines.join("\n");
}

const NAV = /^\s*(?:val|var)\s+([A-Za-z_]\w*)\s*(?::\s*NavHostController\s*)?=\s*rememberNavController\s*\(\s*\)\s*$/;
/* The route the app shows, its arguments filled in: the destination's own route is only its pattern ("trips/{id}"). */
const navLine = (name, indent) =>
  `${indent}designcanvas.CanvasNav.bind({ ${name}.navigate(it) }) { ${name}.currentBackStackEntry?.let { designcanvas.CanvasNav.filled(it.destination.route, it.arguments) } } // ${LOCAL}`;
const OKHTTP = /OkHttpClient\.Builder\s*\(\s*\)\s*$/;
const interceptorLine = (indent) => `${indent}    .addInterceptor(designcanvas.CanvasOkHttp.interceptor) // ${LOCAL}`;

/** The settings a new canvas starts with: the app's package and its driver, and the module when it is not `:app`. */
function newSettings(mod) {
  const emulator = { ...(mod.appId ? { app: mod.appId } : {}), driver: mod.compose ? "compose" : "uiautomator" };
  return { emulator, ...(mod.gradlePath && mod.gradlePath !== ":app" ? { gradle: { module: mod.gradlePath } } : {}) };
}

/** What the canvas puts into the app (see the header). */
export function installPlan(ctx) {
  const { root, skill, needs = {}, fresh = false } = ctx;
  const mod = moduleOf(root);
  const files = [];
  const localLines = [];
  const todo = [];
  if (!mod) return { todo: ["no Gradle module of this project applies com.android.application, so nothing of the canvas goes into the app"], kit: KIT };
  const settings = fresh ? newSettings(mod) : {};
  if (fresh && !mod.appId) todo.push('design-canvas/settings.json: write the app\'s package under "emulator" ("app": "com.example.app"), which its Gradle file does not name');
  if (!mod.compose) {
    const what = "this Android app does not use Jetpack Compose, which the canvas's part inside the app is written in";
    if (needs.pin) todo.push(`a screen declares a state, and ${what}, so a frame that names a state shows the screen as it opens`);
    if (needs.specimen) todo.push(`project/system.tsx declares a set, and ${what}, so the Design System's parts are cut from the screens`);
    if (needs.explore) todo.push(`a question map exists, and ${what}, so its options cannot be drawn in the app`);
    return { files, localLines, todo, settings, kit: KIT };
  }
  const prefix = mod.dir === "." ? "" : `${mod.dir}/`;
  const debugManifest = `${prefix}src/debug/AndroidManifest.xml`;
  const existing = readText(path.join(root, debugManifest));
  const teamManifest = existing !== null && !isCanvasManifest(existing);
  for (const stub of ANDROID_STUBS) {
    if (stub.when === "okhttp" && !mod.okhttp) continue;
    if (stub.from === "AndroidManifest.xml" && teamManifest) continue;
    files.push({ path: `${prefix}${stub.to}`, from: path.join("stubs", "android", stub.from) });
  }
  if (teamManifest) {
    const block = manifestBlock(skill);
    localLines.push({
      file: debugManifest,
      has: /designcanvas\.DesignCanvasProvider/,
      add: (text) => withManifestBlock(text, block),
      todo: "add the canvas's provider and specimen activity (stubs/android/AndroidManifest.xml in the skill, the lines between its design-canvas:local begin and end) inside its <application>, the block's two marker lines around them",
    });
  }
  localLines.push({
    file: mod.buildFile,
    has: /design-canvas\/generated\/android/,
    add: (text) => appended(text, [sourceSetLine(mod)]),
    todo: `add this line at its end, so the debug build compiles the canvas's states, options and registries: ${sourceSetLine(mod)}`,
  });
  if (!/ui[-.]tooling(?![-.]preview|[-.]data)/.test(mod.text)) {
    const line = toolingLine(mod, root);
    if (line) localLines.push({ file: mod.buildFile, has: /ui[-.]tooling(?![-.]preview|[-.]data)/, add: (text) => appended(text, [line]), todo: `add this line at its end: ${line}` });
    else todo.push(`${mod.buildFile}: the debug build needs androidx.compose.ui:ui-tooling (what drew which part is read through it): add it as debugImplementation at the module's Compose version, the line marked ${LOCAL}`);
  }
  if (!/activity[-.]compose/.test(mod.text)) todo.push(`${mod.buildFile}: the canvas's own page draws with androidx.activity:activity-compose, which this module does not name: add it`);

  let mainLines = false;
  const nav = findLine(root, NAV);
  if (nav) {
    mainLines = true;
    localLines.push({ file: nav.file, has: /designcanvas\.CanvasNav\.bind/, add: (text) => addAfter(text, NAV, (match, indent) => navLine(match[1], indent)), todo: `after the app's rememberNavController() line add: ${navLine("navController", "")}` });
  } else todo.push(`no rememberNavController() found: bind the app's navigation once where it is created, on a line marked ${LOCAL}: ${navLine("navController", "").replace(` // ${LOCAL}`, "")}`);
  if (mod.okhttp) {
    const client = findLine(root, OKHTTP);
    if (client) {
      mainLines = true;
      localLines.push({ file: client.file, has: /designcanvas\.CanvasOkHttp\.interceptor/, add: (text) => addAfter(text, OKHTTP, (_, indent) => interceptorLine(indent)), todo: `after OkHttpClient.Builder() add: ${interceptorLine("").trim()}` });
    } else todo.push(`the app uses OkHttp, and no OkHttpClient.Builder() line was found: add .addInterceptor(designcanvas.CanvasOkHttp.interceptor) to the app's client on a line marked ${LOCAL}, so a frame's network rules apply and its saves are stopped`);
    /* The line above goes after the first builder only; every other client needs it too, or the explorer asks for backendSafe. */
    for (const other of okhttpClients(root).bare.filter((one) => !(client && one.file === client.file && one.line === client.at + 1)))
      todo.push(`${other.file}:${other.line}: another OkHttpClient.Builder() the interceptor is not added to: add .addInterceptor(designcanvas.CanvasOkHttp.interceptor) to it on a line marked ${LOCAL}, or the explorer asks for "backendSafe": true before it presses anything`);
  }
  if (needs.pin) {
    files.push({ path: STATES_FILE, text: STATES_STARTER, overwrite: false });
    const now = readText(path.join(root, STATES_FILE));
    if (now === null || now === STATES_STARTER) todo.push(`${STATES_FILE}: write what each declared state sets up, so a frame that names it opens in it`);
  }
  if (mainLines) todo.push("the canvas's lines in the app's main source name designcanvas.*, which only the debug build has: build a release of this working copy only after taking them out (the overlay keeps them out of every commit)");
  return { files, localLines, todo, settings, kit: KIT };
}

/* ------------------------------------------------------------------ prepare */

const SKIPPED = new Set(["build", ".gradle", ".git", ".idea", ".cxx", ".kotlin", "node_modules"]);
/** The newest modification time of the files under `dir` (build output and dependencies left out). */
function newestUnder(dir, keep = () => true) {
  let newest = 0;
  const walk = (at) => {
    let entries;
    try {
      entries = readdirSync(at, { withFileTypes: true });
    } catch {
      return;
    }
    for (const one of entries) {
      const full = path.join(at, one.name);
      if (one.isDirectory()) {
        if (!SKIPPED.has(one.name)) walk(full);
      } else if (keep(full)) {
        try {
          newest = Math.max(newest, statSync(full).mtimeMs);
        } catch {
          /* Gone since the listing. */
        }
      }
    }
  };
  walk(dir);
  return newest;
}

/** The newest time of what the debug build is made of: the module, the project's Gradle files, the canvas's Kotlin files. */
export function buildInputsTime(root, mod, canvasDir = path.join(root, "design-canvas")) {
  const times = [newestUnder(path.join(root, mod.dir), (file) => !file.startsWith(canvasDir + path.sep))];
  for (const one of ["build.gradle", "build.gradle.kts", "settings.gradle", "settings.gradle.kts", "gradle.properties", path.join("gradle", "libs.versions.toml")]) {
    try {
      times.push(statSync(path.join(root, one)).mtimeMs);
    } catch {
      /* Not in this project. */
    }
  }
  times.push(newestUnder(path.join(canvasDir, "project"), (file) => file.endsWith(".kt")));
  times.push(newestUnder(path.join(canvasDir, "generated", "android"), (file) => file.endsWith(".kt")));
  return Math.max(...times);
}

/** Whether the emulator has the app (`pm path`): true, false, or null when no emulator answers. */
async function installedOn(app, settings = {}) {
  try {
    const { deviceFor } = await import("../device/index.mjs");
    const asked = await deviceFor(settings, "android").on(["shell", "pm", "path", app], { timeout: 60_000 });
    if (!asked.ok) return null;
    return /^package:/m.test(asked.stdout ?? "");
  } catch {
    return null;
  }
}

/**
 * The cause in Gradle's report: a compiler's first error line (`e: `, `error:`), else the line under "* What went wrong:" with
 * the `>` lines that follow it, else the report's last line. "FAILURE: Build failed with an exception." names no cause.
 */
export function gradleWhy(text) {
  const lines = String(text ?? "").split("\n").map((line) => line.trim()).filter(Boolean);
  const compiler = lines.find((line) => /^(?:e: |error: )/.test(line));
  if (compiler) return compiler;
  const at = lines.findIndex((line) => /^\* What went wrong/.test(line));
  if (at >= 0) {
    const cause = [];
    for (const line of lines.slice(at + 1)) {
      if (/^\* /.test(line)) break;
      cause.push(line.replace(/^>\s*/, ""));
    }
    if (cause.length > 0) return cause.join(" ");
  }
  return lines.filter((line) => !/^(?:FAILURE:|BUILD FAILED|\d+ actionable tasks)/.test(line)).at(-1) ?? null;
}

const runGradle = (file, args, { cwd }) => spawnSync(file, args, { cwd, encoding: "utf8", timeout: 30 * 60_000, maxBuffer: 64 * 1024 * 1024 });

/**
 * Before a run: the debug build installed on the emulator, rebuilt only when a file it is made of changed since the last install.
 * `ctx.run(file, args, { cwd })` replaces the Gradle run for tests; `ctx.installed(app, settings)` answers whether the emulator
 * has the app (default `pm path`, true, false or null); `ctx.force` installs whatever the record says.
 */
export async function prepare(ctx = {}) {
  const root = ctx.root;
  const settings = ctx.settings ?? {};
  const canvasDir = ctx.canvasDir ?? path.join(root, "design-canvas");
  const mod = moduleOf(root);
  if (!mod) return { error: "no Gradle module of this project applies com.android.application" };
  const where = gradleRootOf(root, mod);
  if (!where) return { error: "no Gradle wrapper (gradlew) in the project: build and install the debug build on the emulator yourself, then run this again" };
  const task = installTask(settings, mod);
  const record = path.join(canvasDir, "rounds", "gradle-install.json");
  const newest = buildInputsTime(root, mod, canvasDir);
  const last = readJson(record);
  const app = settings?.emulator?.app ?? settings?.emulator?.appId ?? mod.appId;
  /* The record is the build's word; the emulator may have lost the app since (restarted, wiped, another AVD). */
  /* A Gradle run handed in (tests) asks no real emulator unless `installed` is handed in too. */
  const ask = ctx.installed ?? (ctx.run ? null : installedOn);
  const gone = async () => Boolean(app && ask && (await ask(app, settings)) === false);
  if (!ctx.force && last?.task === task && newest <= last.at && !(await gone()))
    return { rebuilt: false, why: `nothing the debug build is made of changed since the last ./gradlew ${task} (an emulator that lost the app needs it installed again: delete ${posix(path.relative(root, record))})` };
  const run = (ctx.run ?? runGradle)(path.join(where, "gradlew"), [task, "--console=plain"], { cwd: where });
  const done = () => {
    mkdirSync(path.dirname(record), { recursive: true });
    writeFileSync(record, `${JSON.stringify({ task, at: Math.max(Date.now(), newest) }, null, 2)}\n`);
  };
  if (run.error || run.status !== 0) {
    const said = gradleWhy(`${run.stdout ?? ""}\n${run.stderr ?? ""}`) ?? String(run.error?.message ?? "").trim().split("\n").at(-1);
    const failed = `./gradlew ${task} failed (exit ${run.status ?? "none"})${said ? `: ${said.trim()}` : ""}`;
    /* Gradle's own device connection gives up on a slow emulator after the APK is built; adb then installs it in seconds. */
    const apk = INSTALL_ONLY.test(said ?? "") ? builtApk(root, mod, settings) : null;
    if (!apk) return { error: failed };
    const put = await (ctx.installApk ?? installWithAdb)(apk, settings);
    if (!put.ok) return { error: `${failed}; adb install ${posix(path.relative(root, apk))} failed too: ${put.why}` };
    done();
    return { rebuilt: true, why: `ran ./gradlew ${task}, whose install step failed (${said.trim()}), and installed ${posix(path.relative(root, apk))} with adb` };
  }
  done();
  return { rebuilt: true, why: `ran ./gradlew ${task}` };
}

/** Gradle's report of a build that only failed to reach the device. */
const INSTALL_ONLY = /Failed to install on any devices|InstallException|DeviceException|No connected devices|ShellCommandUnresponsiveException/;

/** The variant's built APK (its output-metadata.json under the module's build/outputs/apk), or null when there is none. */
export function builtApk(root, mod, settings = {}) {
  const variant = settings?.gradle?.variant ?? "debug";
  const base = path.join(root, mod.dir, "build", "outputs", "apk");
  const found = [];
  const walk = (dir, depth) => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const one of entries) {
      if (one.isDirectory() && depth < 3) walk(path.join(dir, one.name), depth + 1);
      else if (one.name === "output-metadata.json") found.push(path.join(dir, one.name));
    }
  };
  walk(base, 0);
  for (const file of found) {
    const meta = readJson(file);
    const output = meta?.variantName === variant ? meta.elements?.find((one) => one.type === "SINGLE" || !one.filters?.length)?.outputFile : null;
    if (output && /^[\w.-]+\.apk$/.test(output) && existsSync(path.join(path.dirname(file), output))) return path.join(path.dirname(file), output);
  }
  return null;
}

/** The APK installed on the run's emulator through the device layer (`adb install -r -t`). */
async function installWithAdb(file, settings = {}) {
  try {
    const { deviceFor } = await import("../device/index.mjs");
    return await deviceFor(settings, "android").install(file);
  } catch (error) {
    return { ok: false, why: String(error?.message ?? error) };
  }
}

/* ------------------------------------------------------------------ the driver */

/** The component index's names (drawn-parts.mjs `drawnPartNames`), read through this adapter's Kotlin index; null when unreadable. */
async function partNames({ root, canvasDir, settings }) {
  try {
    const [{ loadIndex }, { drawnPartNames }] = await Promise.all([import("../components.mjs"), import("../drawn-parts.mjs")]);
    const manifest = readJson(path.join(canvasDir, "shots", "_system", "manifest.json"));
    return drawnPartNames(await loadIndex({ root, canvasDir, settings }), manifest);
  } catch {
    return null;
  }
}

/** The app's driver (drivers/index.mjs `openDriver`), with the app's package and, for the compose driver, the index's names. */
export async function openDriver(ctx = {}) {
  const drivers = await import("../drivers/index.mjs");
  const settings = ctx.settings ?? {};
  const name = drivers.driverNameOf({ ...ctx, platform: "android" });
  const extra = {};
  const conf = settings.emulator ?? {};
  if (ctx.appId === undefined && !conf.app && !conf.appId && ctx.root) {
    const mod = moduleOf(ctx.root);
    if (mod?.appId) extra.appId = mod.appId;
  }
  if (name === "compose" && !ctx.names && !ctx.namesOf && ctx.root) {
    const canvasDir = ctx.canvasDir ?? path.join(ctx.root, "design-canvas");
    extra.namesOf = () => partNames({ root: ctx.root, canvasDir, settings });
  }
  return drivers.openDriver({ ...ctx, platform: "android", ...extra });
}

/* ------------------------------------------------------------------ the Design System */

const DP = "androidx.compose.ui.unit.Dp";

/** A value as Kotlin for a parameter of `type`, or null when it cannot be written for it. Recorded enums arrive as `{ $enum }`. */
function literalFor(type, value, enums) {
  const bare = String(type ?? "").replace(/\?$/, "").trim();
  const simple = bare.split(".").pop();
  /* The value comes from the running app's report, so it is written only as a dotted name whose type is the parameter's and whose
     constant the index knows: nothing else of it reaches the generated Kotlin. */
  if (value && typeof value === "object" && typeof value.$enum === "string") {
    const named = value.$enum;
    if (!/^[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)+$/.test(named)) return null;
    const owner = named.slice(0, named.lastIndexOf("."));
    const constant = named.slice(named.lastIndexOf(".") + 1);
    if (owner.split(".").pop() !== simple || !enums?.[simple]?.constants?.includes(constant)) return null;
    return named;
  }
  if (value && typeof value === "object" && value.kind) {
    const read = value;
    if (read.kind === "string") return literalFor(type, read.value, enums);
    if (read.kind === "bool") return literalFor(type, read.value, enums);
    if (read.kind === "null") return type.endsWith("?") ? "null" : null;
    if (read.kind === "number") return literalFor(type, read.value, enums);
    if (read.kind === "unit") return read.unit === "dp" && simple === "Dp" ? `${DP}(${read.value}f)` : null;
    if (read.kind === "case") {
      const enumType = read.type.split(".").pop();
      const known = enums[enumType];
      if (enumType !== simple || !known || !known.constants.includes(read.value)) return null;
      return `${known.package ? `${known.package}.` : ""}${enumType}.${read.value}`;
    }
    return null;
  }
  if (typeof value === "string") return /^(?:String|CharSequence|Any)$/.test(simple) ? kotlinString(value) : null;
  if (typeof value === "boolean") return simple === "Boolean" || simple === "Any" ? String(value) : null;
  if (typeof value === "number" && Number.isFinite(value)) {
    if (simple === "Int" || simple === "Short" || simple === "Byte") return Number.isInteger(value) ? String(value) : null;
    if (simple === "Long") return Number.isInteger(value) ? `${value}L` : null;
    if (simple === "Float") return `${value}f`;
    if (simple === "Double") return Number.isInteger(value) ? `${value}.0` : String(value);
    if (simple === "Dp") return `${DP}(${value}f)`;
  }
  return null;
}

/** A lambda parameter's empty body, by its type (`() -> Unit` is `{}`, `(A, B) -> Unit` is `{ _, _ -> }`); null for one that returns a value. */
function emptyLambda(type) {
  const bare = String(type).replace(/^@Composable\s*/, "").replace(/^\((.*)\)\?$/, "$1").trim();
  const m = /^(?:[\w.]+\.)?\(([^()]*)\)\s*->\s*(\w+)$/.exec(bare);
  if (!m || m[2] !== "Unit") return null;
  const count = m[1].trim() === "" ? 0 : splitTop(m[1], 0, m[1].length).length;
  return count <= 1 ? "{}" : `{ ${Array(count).fill("_").join(", ")} -> }`;
}

const isComposableContent = (type) => /^@Composable\b/.test(String(type).trim()) && /->\s*Unit\??\s*$/.test(String(type));

/** The Text composable the product draws words with (Material 3's or Material's), fully qualified; null when it draws none. */
function textComposable(index) {
  const imports = Object.values(index.components ?? {}).flatMap((entry) => entry.kotlin?.imports ?? []);
  const files = index.files ?? [];
  if (imports.includes("androidx.compose.material3.Text") || imports.includes("androidx.compose.material3.*")) return "androidx.compose.material3.Text";
  if (imports.includes("androidx.compose.material.Text") || imports.includes("androidx.compose.material.*")) return "androidx.compose.material.Text";
  return files.length > 0 ? "androidx.compose.material3.Text" : null;
}

/** The argument a parameter is given by a call site: by its name, else by its position. */
function siteArg(site, params, param) {
  const named = site.args.find((arg) => arg.label === param.name);
  if (named) return named;
  const at = params.indexOf(param);
  const positional = site.args.filter((arg) => arg.label === null);
  if (at < positional.length && site.args.slice(0, at + 1).every((arg) => arg.label === null)) return positional[at];
  if (at === params.length - 1 && site.trailing?.[0]) return { label: param.name, text: site.trailing[0].text, value: site.trailing[0].value };
  return null;
}

/** A lambda written in a call site that a cell may copy: only words drawn with Text, nothing of its caller's. */
const plainContent = (text) => /^\{\s*(?:(?:androidx\.compose\.material3?\.)?Text\s*\(\s*"(?:[^"\\$]|\\.)*"\s*\)\s*)?\}$/.test(String(text ?? "").trim());

/**
 * The arguments a variant's cells start from: `{ args: Map(name -> text) }`, from what the screens handed the variant, the
 * parameters it needs filled from its previews and call sites (literals only), an empty lambda for an action, its words for its
 * content; or `{ why }` when a parameter it needs cannot be written.
 */
function baseArgs(record, variant, { enums, text }) {
  const args = new Map();
  for (const [key, value] of Object.entries(variant.props ?? {})) {
    const param = record.params.find((one) => one.name === key);
    if (!param) continue;
    const written = literalFor(param.type, value, enums);
    if (written !== null) args.set(key, written);
  }
  const sites = [...(record.previews ?? []), ...(record.sites ?? [])];
  for (const param of record.params) {
    if (args.has(param.name) || param.default !== null) continue;
    if (isComposableContent(param.type)) {
      const words = (variant.children ?? []).filter((one) => typeof one === "string" && one.trim());
      if (words.length > 0 && text) {
        args.set(param.name, `{ ${text}(${kotlinString(words.join(" "))}) }`);
        continue;
      }
      const copied = sites.map((site) => siteArg(site, record.params, param)).find((arg) => arg && plainContent(arg.text));
      if (copied) {
        args.set(param.name, copied.text.replace(/(^\{\s*)Text\s*\(/, `$1${text ?? "androidx.compose.material3.Text"}(`));
        continue;
      }
      return { why: `no words to draw inside its ${param.name}` };
    }
    if (/->/.test(param.type)) {
      const empty = emptyLambda(param.type);
      if (empty === null) return { why: `its ${param.name} returns a value, which a cell cannot make up` };
      args.set(param.name, empty);
      continue;
    }
    const counts = new Map();
    for (const site of sites) {
      const arg = siteArg(site, record.params, param);
      const written = arg ? literalFor(param.type, arg.value, enums) : null;
      if (written !== null) counts.set(written, (counts.get(written) ?? 0) + 1);
    }
    const best = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? (param.type.trim().endsWith("?") ? "null" : null);
    if (best === null) return { why: `no preview or call site gives its ${param.name} as a literal` };
    args.set(param.name, best);
  }
  /* The variant's look, from the recorded look when the props did not carry it. */
  for (const [key, value] of Object.entries(variant.look ?? {})) {
    if (args.has(key)) continue;
    const param = record.params.find((one) => one.name === key);
    if (!param) continue;
    const enumType = param.type.replace(/\?$/, "").split(".").pop();
    const known = enums[enumType];
    const constant = String(value).split(".").pop();
    const written = value === true ? literalFor(param.type, true, enums) : known?.constants.includes(constant) ? `${known.package ? `${known.package}.` : ""}${enumType}.${constant}` : literalFor(param.type, value, enums);
    if (written !== null) args.set(key, written);
  }
  return { args };
}

/** One cell's drawing as Kotlin, or `{ why }` when the part cannot be drawn in that state from outside. */
function cellCode(record, fq, base, state, set) {
  const params = record.params;
  const has = (name) => params.some((one) => one.name === name);
  if (record.kind === "view") {
    const first = params[0];
    if (!first || !/^Context\b/.test(first.type) || params.slice(1).some((one) => one.default === null)) return { why: "it has no constructor taking only a Context" };
    const make = `${fq}(it)`;
    if (state === "default") return { code: `androidx.compose.ui.viewinterop.AndroidView(factory = { ${make} })` };
    if (state === "disabled") return { code: `androidx.compose.ui.viewinterop.AndroidView(factory = { ${make}.apply { isEnabled = false } })` };
    if (state === "pressed") return { code: `androidx.compose.ui.viewinterop.AndroidView(factory = { ${make}.apply { isPressed = true } })` };
    return { why: `a View part is not drawn ${state} from outside` };
  }
  const args = new Map(base.args);
  if (state === "disabled") {
    if (!has("enabled")) return { why: `${set.part} takes no enabled parameter` };
    args.set("enabled", "false");
  } else if (state === "busy") {
    if (!set.busy || !has(set.busy)) return { why: `${set.part} takes no ${set.busy ?? "busy"} parameter` };
    args.set(set.busy, "true");
  } else if (state === "pressed") {
    if (!params.some((one) => one.name === "interactionSource" && /MutableInteractionSource/.test(one.type))) return { why: `${set.part} takes no interactionSource, so it cannot be held pressed from outside` };
    args.set("interactionSource", "designcanvas.canvasPressed()");
  } else if (state === "focus") {
    if (!params.some((one) => one.name === "modifier" && /^Modifier\b/.test(one.type))) return { why: `${set.part} takes no modifier, so it cannot be given the focus from outside` };
    args.set("modifier", "canvasFocused()");
  } else if (state !== "default") return { why: `Android has no ${state} column` };
  const ordered = params.filter((one) => args.has(one.name)).map((one) => `${one.name} = ${args.get(one.name)}`);
  return { code: `${fq}(${ordered.join(", ")})`, focus: state === "focus" };
}

/** The theme the cells are drawn inside: a project theme composable whose only needed parameter is its content, fully qualified; null for none. */
function themeOf(index) {
  const fit = (index.themes ?? []).filter((theme) => {
    const last = theme.params.at(-1);
    return last && isComposableContent(last.type) && theme.params.slice(0, -1).every((one) => one.default !== null);
  });
  const chosen = fit.sort((a, b) => a.file.localeCompare(b.file))[0];
  return chosen ? `${chosen.package ? `${chosen.package}.` : ""}${chosen.name}` : null;
}

/**
 * The Design System registry for the plan's sets: `{ file, text, cells: [{ id, set, variant, state, code }], left: [{ set, variant,
 * state?, why }] }`. Each set's part is found in the Kotlin index by its source file and name; a variant the app does not draw
 * again (`replay` false) is cut from its screen and has no cell, and neither has a cell whose call cannot be written as literals.
 */
export function systemKotlin(sets, index) {
  const cells = [];
  const left = [];
  const enums = index.enums ?? {};
  const text = textComposable(index);
  for (const set of sets) {
    const entry = index.components?.[set.source];
    const record = entry?.kotlin?.parts?.[set.part];
    if (!record || record.local) {
      for (const variant of set.variants ?? []) if (variant.replay) left.push({ set: set.id, variant: variant.id, why: `${set.part} is not a part ${set.source} shares` });
      continue;
    }
    const fq = `${entry.kotlin.package ? `${entry.kotlin.package}.` : ""}${set.part}`;
    for (const variant of set.variants ?? []) {
      if (!variant.replay) continue;
      const base = record.kind === "view" ? { args: new Map() } : baseArgs(record, variant, { enums, text });
      if (base.why) {
        left.push({ set: set.id, variant: variant.id, why: base.why });
        continue;
      }
      for (const state of set.columns ?? ["default"]) {
        const made = cellCode(record, fq, base, state, set);
        if (made.why) {
          left.push({ set: set.id, variant: variant.id, state, why: made.why });
          continue;
        }
        cells.push({ id: `canvas-cell:${set.id}/${variant.id}/${state}`, set: set.id, variant: variant.id, state, code: made.code, focus: Boolean(made.focus) });
      }
    }
  }
  return { file: SYSTEM_FILE, text: systemText(cells, themeOf(index)), cells, left };
}

/** The Kotlin file: the cells in plan order, the app's theme around them, and the focus helper when a cell needs it. */
function systemText(cells, theme) {
  const focus = cells.some((one) => one.focus);
  const rows = cells.map((one) => `        CanvasCell(${kotlinString(one.set)}, ${kotlinString(one.variant)}, ${kotlinString(one.state)}) { ${one.code} },`);
  return [
    "// design-canvas: the Design System's parts drawn alone, one cell per variant and state, written by system-generate.mjs from",
    "// generated/system-plan.json. Local to this Mac and never committed; it is written again on every Design System run, so",
    "// change a part or its preview, never this file.",
    "package designcanvas.generated",
    "",
    "import androidx.compose.runtime.Composable",
    ...(focus
      ? ["import androidx.compose.runtime.LaunchedEffect", "import androidx.compose.runtime.remember", "import androidx.compose.ui.Modifier", "import androidx.compose.ui.focus.FocusRequester", "import androidx.compose.ui.focus.focusRequester"]
      : []),
    "import designcanvas.CanvasCell",
    "import designcanvas.CanvasSystemSource",
    "",
    "object CanvasSystem : CanvasSystemSource {",
    rows.length > 0 ? "    override val cells: List<CanvasCell> = listOf(" : "    override val cells: List<CanvasCell> = emptyList()",
    ...(rows.length > 0 ? [...rows, "    )"] : []),
    "",
    "    @Composable",
    "    override fun Theme(content: @Composable () -> Unit) {",
    theme ? `        ${theme} { content() }` : "        content()",
    "    }",
    "}",
    ...(focus
      ? [
          "",
          "/** A field given the focus as it appears, for a Focus cell. */",
          "@Composable",
          "private fun canvasFocused(): Modifier {",
          "    val focus = remember { FocusRequester() }",
          "    LaunchedEffect(focus) { focus.requestFocus() }",
          "    return Modifier.focusRequester(focus)",
          "}",
        ]
      : []),
    "",
  ].join("\n");
}

/** The adapter's `specimenSource(sets, ctx)` (system-generate.mjs `generateSystem`): the Kotlin index read now, then the registry. */
export function specimenSource(sets, { root } = {}) {
  const out = systemKotlin(sets, kotlinIndex(root));
  return { file: out.file, text: out.text, left: out.left };
}

/** The adapter's `sourceIndex`: the Kotlin reader. */
export const sourceIndex = (root, ctx) => kotlinIndex(root, ctx);

/* ------------------------------------------------------------------ the adapter */

export const capabilities = {
  capture: "device",
  explorer: "device",
  /* The part inside the app (CanvasSlot) is written in Compose, so an app built with Views only has no slot. */
  slot: ({ root }) => moduleOf(root)?.compose !== false,
  page: true,
  specimen: true,
  system: true,
  openProof: "device",
  network: "runtime",
  abortsWrites: false,
  address: "route",
};

export default {
  capabilities,
  option,
  lintOption,
  routeFiles,
  sourceIndex,
  installPlan,
  prepare,
  openDriver,
  specimenSource,
  /* Whether this app's saves are stopped is the project's (its client and the interceptor line), so the explorer asks per root. */
  abortsWritesFor,
};
