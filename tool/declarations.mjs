/**
 * design-canvas — reading a project's declaration from source, the one loader every tool uses (dump-screens.mjs,
 * review-build.mjs, the installer).
 *
 * Bundles `<canvasDir>/project/flows.ts` (types erase, per-canvas files under `project/canvases/` fold in, and
 * nothing runs that the app does), imports the result, finds the registry or the bare declaration in it, and expands every
 * variants screen through `core/variants.ts`, which is bundled the same way from this file's own checkout or install, so the
 * expansion a tool applies is the core's own function and not a second copy of its rules.
 *
 * `canvasDir` is the `design-canvas/` folder whose declaration is read; it defaults to the project's (`project-root.mjs`). The
 * installer passes the project's folder while running the skill's copy of this file, which is how it judges the declaration
 * against the new version's rules before anything is overwritten. esbuild is found from the skill first and from `canvasDir`
 * second.
 *
 * Two sources in one bundle. A screen list imports the core (`../core/types`, values as well as types) and, often, app code. The
 * core is the skill's own: any import that lands in `<canvasDir>/core/` is read from the skill's core (`CORE_DIR`), never from the
 * three core files the project keeps for its app's own build, so the canvas cannot differ between projects. App code is the project's: packages resolve from the project's own
 * node_modules, wherever the file that imports them sits.
 *
 * The declaration record. Each load also writes `<canvasDir>/rounds/option-files.json` (`recordDeclaration`): the files every
 * exploration screen lists in `source`, and the files every flow screen lists, as project paths; what the recapture reads from
 * each canvas; and the modification time of every file the declaration was read from. Loading runs the declaration and whatever
 * it imports, so only a canvas command run on purpose does it. Every hook event reads this record as data and never loads the
 * declaration itself (`keepOptionsLocal` in overlay.mjs): a commit pulled from someone else never runs on a hook event. A
 * record older than the files it was read from is not used for new judgments; the next canvas command writes it again.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

/* Both are imported statically: a dynamic import of a module that is the running command, still in its top-level await
   (`dump-screens.mjs` is one), would wait for that command to finish and never return. */
import { project } from "./dump-screens.mjs";
import { CORE_DIR, projectFrom, TOOL_DIR } from "./project-root.mjs";
import { readSettingsSafe } from "./project-settings.mjs";
import { declStamp } from "./recapture.mjs";
import { platformOf } from "./stack.mjs";

const OWN = TOOL_DIR;
const projectCanvas = () => projectFrom().canvasDir;

/** esbuild, from the skill first and from the project being read second. */
function esbuildFor(canvasDir) {
  for (const from of [OWN, canvasDir]) {
    try {
      return createRequire(path.join(from, "resolve-esbuild.cjs"))("esbuild");
    } catch {
      /* Not installed along this path. */
    }
  }
  throw new Error("esbuild is not installed for this project (npm install it: the declaration is read from source with it)");
}


const CORE_EXTENSIONS = ["", ".ts", ".tsx", ".mjs", ".js", "/index.ts", "/index.tsx"];

/**
 * The esbuild plugin that reads the core from the skill: an import whose path lands in `<canvasDir>/core/` (the
 * screen list's `../core/types`) is the same file in `CORE_DIR`. Null when there is no canvas folder to map from.
 */
function coreFromSkill(canvasDir) {
  if (!canvasDir) return null;
  const local = path.join(path.resolve(canvasDir), "core");
  if (path.resolve(local) === path.resolve(CORE_DIR)) return null;
  return {
    name: "design-canvas-core",
    setup(build) {
      build.onResolve({ filter: /(^|\/)core(\/|$)/ }, (args) => {
        if (!args.path.startsWith(".")) return undefined;
        const wanted = path.resolve(args.resolveDir, args.path);
        if (wanted !== local && !wanted.startsWith(local + path.sep)) return undefined;
        const rest = path.relative(local, wanted);
        for (const ending of CORE_EXTENSIONS) {
          const file = path.join(CORE_DIR, rest) + ending;
          if (existsSync(file) && statSync(file).isFile()) return { path: file };
        }
        return { errors: [{ text: `the core has no ${rest} (looked in ${CORE_DIR})` }] };
      });
    },
  };
}

/**
 * One TypeScript entry bundled bare and imported. The temp folder is removed before this returns. `inputs`, when given, receives
 * the absolute path of every file the bundle was made from. `canvasDir`, when given, is the canvas folder whose `core/` imports
 * read the skill's core, and whose project's node_modules every package resolves from.
 */
async function importBundle(esbuild, entry, inputs = null, tsconfig = null, canvasDir = null) {
  const plugin = coreFromSkill(canvasDir);
  const modules = canvasDir ? [path.join(path.dirname(path.resolve(canvasDir)), "node_modules")].filter((one) => existsSync(one)) : [];
  const built = await esbuild.build({
    entryPoints: [entry],
    bundle: true,
    format: "esm",
    target: "node18",
    platform: "neutral",
    /* Packages a screen list's app code imports: the project's own, read as node reads them. */
    mainFields: ["module", "main"],
    ...(modules.length > 0 ? { nodePaths: modules } : {}),
    write: false,
    metafile: inputs !== null,
    logLevel: "silent",
    ...(plugin ? { plugins: [plugin] } : {}),
    /* Without the project's own tsconfig, none applies: a tsconfig.json beside the skill's core (Claude Code writes one for mods
       when the skill folder is loaded with --plugin-dir) must never change how a declaration compiles. */
    ...(tsconfig ? { tsconfig } : { tsconfigRaw: {} }),
  });
  const js = built.outputFiles[0].text;
  /* The metafile names inputs relative to the working directory esbuild was given, which is this process's own. */
  if (inputs !== null) for (const one of Object.keys(built.metafile?.inputs ?? {})) inputs.push(path.resolve(process.cwd(), one));
  const dir = mkdtempSync(path.join(tmpdir(), "canvas-declaration-"));
  try {
    const file = path.join(dir, "bundle.mjs");
    writeFileSync(file, js);
    return await import(pathToFileURL(file).href);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * The project's own tsconfig (or jsconfig), so a screen list that imports app code through the app's path aliases (`@/lib/routes`)
 * resolves them as the app does. Named explicitly because esbuild otherwise uses the tsconfig nearest to each file, and a
 * `design-canvas/` folder that holds one of its own would hide the project's aliases. Null when the project has neither.
 */
export function projectTsconfig(canvasDir) {
  const root = path.dirname(path.resolve(canvasDir));
  return ["tsconfig.json", "jsconfig.json"].map((name) => path.join(root, name)).find((one) => existsSync(one)) ?? null;
}

/**
 * One of the core's modules, bundled and imported, or null when the skill's core has no such file (`CORE_DIR`). Tools reach the core's own functions this way rather than keeping
 * a second copy of their rules.
 */
export async function importCore(name, canvasDir = projectCanvas()) {
  const file = path.join(CORE_DIR, name);
  return existsSync(file) ? importBundle(esbuildFor(canvasDir), file) : null;
}

/**
 * Everything the project's declaration file exports, and the core's expansion. Throws a sentence when the file cannot be read
 * (no esbuild, a syntax error): the callers turn it into their own one-line stop.
 */
export async function loadDeclarations(canvasDir = projectCanvas()) {
  const source = path.join(canvasDir, "project", "flows.ts");
  if (!existsSync(source)) throw new Error(`there is no declaration at ${source}`);
  const esbuild = esbuildFor(canvasDir);
  const inputs = [];
  const mod = await importBundle(esbuild, source, inputs, projectTsconfig(canvasDir), canvasDir);
  const variants = await importCore("variants.ts", canvasDir);
  const expand = variants ? variants.expandVariants : (declaration) => declaration;
  /* The registry is read first and a bare declaration second, so a project not yet upgraded to `CANVASES` still loads. */
  const registry =
    Object.values(mod).find(
      (value) => value && typeof value === "object" && !Array.isArray(value.flows) && Object.values(value).some((one) => one && Array.isArray(one.flows)),
    ) ?? null;
  const bare = Object.values(mod).find((value) => value && typeof value === "object" && Array.isArray(value.flows)) ?? null;
  const loaded = phoneByDefault({ source, registry, bare, expand }, canvasDir);
  recordDeclaration(canvasDir, loaded, inputs);
  return loaded;
}

/**
 * In a phone project (React Native, iPhone, Android, Flutter), a frame that names no device is a phone frame: the canvas files it
 * under the Phone tab, as the device capture photographs it on a phone. A frame that names a device keeps it. A web project's
 * frames are left as they are (no device is Desktop).
 */
export function phoneByDefault(loaded, canvasDir) {
  let platform = null;
  try {
    platform = platformOf(path.dirname(path.resolve(canvasDir)))?.platform ?? null;
  } catch {
    platform = null;
  }
  if (!platform || platform === "web") return loaded;
  for (const declaration of new Set([...Object.values(loaded.registry ?? {}), ...(loaded.bare ? [loaded.bare] : [])]))
    for (const group of [...(declaration?.flows ?? []), ...(declaration?.explorations ?? [])])
      for (const screen of group?.screens ?? []) if (screen && typeof screen === "object" && screen.device === undefined) screen.device = "phone";
  return loaded;
}

/** A `source` entry as a project path: trimmed, a leading `./` dropped, normalized. */
const sourcePath = (one) => path.posix.normalize(one.trim().replace(/^\.\//, ""));
const sourcesOf = (screen) => [screen?.source ?? []].flat().filter((one) => typeof one === "string" && one.trim() !== "").map(sourcePath);

/**
 * What the hook events need from one expanded canvas, as plain data: `frames`, each frame the recapture judges, with its
 * `declStamp` (recapture.mjs) worked out from the served shape (`project` in dump-screens.mjs), exactly as `planCanvases` works
 * it out. When the served shape cannot be made, `frames` is left out, and the recapture then treats the record as not read yet.
 */
function canvasRecord(declaration, settings) {
  const entry = {};
  try {
    const served = project(declaration);
    entry.frames = served.screens.map((frame) => ({ id: frame.id, decl: declStamp(frame, served, settings), ...(frame.explain ? { explain: true } : {}), ...(frame.frozen ? { frozen: true } : {}) }));
  } catch {
    /* No recapture data for this canvas. */
  }
  return entry;
}

/**
 * Write `<canvasDir>/rounds/option-files.json` from a loaded declaration: `{ files, screens, canvases, inputs }`. `files` are the
 * exploration screens' `source` entries (the option files) and `screens` the flow screens' (the originals an `explorations/`
 * folder sits beside), both sorted project paths, read from each canvas expanded, or as written when its expansion fails.
 * `canvases` holds each canvas's `canvasRecord`, or `{ error }` when it cannot be expanded. `inputs` is the modification time of
 * every file the declaration was bundled from (dependencies left out), and of the per-canvas folder, as paths relative to the
 * canvas folder: a record whose times no longer hold was read from older files. Written only when it changes, and not created
 * while it would hold nothing. A record that cannot be written never stops the command that loaded the declaration. `loaded` is
 * what `loadDeclarations` returns (tests pass one of their own) and `bundled` the files the bundle was made from.
 */
export function recordDeclaration(canvasDir, loaded, bundled = []) {
  try {
    const files = new Set();
    const screens = new Set();
    const canvases = {};
    /* The settings every frame is opened with, as the capture stamps it (`declStamp`); unreadable settings stamp as none. */
    const settings = readSettingsSafe(canvasDir).settings ?? undefined;
    for (const slug of slugsOf(loaded)) {
      const raw = loaded.registry ? loaded.registry[slug] : loaded.bare;
      const picked = declarationFor(loaded, loaded.registry ? slug : undefined);
      const declaration = picked.declaration ?? raw;
      for (const exploration of declaration?.explorations ?? []) for (const screen of exploration?.screens ?? []) for (const one of sourcesOf(screen)) files.add(one);
      for (const flow of declaration?.flows ?? []) for (const screen of flow?.screens ?? []) for (const one of sourcesOf(screen)) screens.add(one);
      canvases[slug] = picked.error ? { error: picked.error } : canvasRecord(picked.declaration, settings);
    }
    const real = realpathSync(canvasDir);
    const inputs = {};
    const stamp = (at) => {
      const rel = path.relative(real, at).split(path.sep).join("/");
      try {
        inputs[rel] = statSync(at).mtimeMs;
      } catch {
        inputs[rel] = null;
      }
    };
    for (const at of [loaded.source, path.join(canvasDir, "project", "canvases"), ...bundled].map((one) => (existsSync(one) ? realpathSync(one) : one)).sort()) {
      if (!/(^|[\\/])node_modules[\\/]/.test(at)) stamp(at);
    }
    const record = path.join(canvasDir, "rounds", "option-files.json");
    const empty = files.size + screens.size + Object.keys(canvases).length === 0;
    const text = `${JSON.stringify({ files: [...files].sort(), screens: [...screens].sort(), canvases, inputs }, null, 2)}\n`;
    const before = existsSync(record) ? readFileSync(record, "utf8") : null;
    if (before === text || (before === null && empty)) return;
    mkdirSync(path.dirname(record), { recursive: true });
    const part = `${record}.${process.pid}.part`;
    writeFileSync(part, text);
    renameSync(part, record);
  } catch {
    /* The record stays as it was. */
  }
}

/** The slugs a project declares: the registry's keys, or `main` for a bare declaration, or none. */
export function slugsOf(loaded) {
  return loaded.registry ? Object.keys(loaded.registry) : loaded.bare ? ["main"] : [];
}

/**
 * One canvas's declaration, expanded, chosen by slug when the project has several,
 * by being the only one when it does not. Returns `{ declaration }` or `{ error }` (one sentence, for the caller to print).
 */
export function declarationFor(loaded, wanted) {
  let declaration = null;
  if (loaded.registry) {
    const names = Object.keys(loaded.registry);
    if (wanted) {
      declaration = loaded.registry[wanted];
      if (!declaration) return { error: `No canvas called "${wanted}" in ${loaded.source}. This project has: ${names.join(", ")}.` };
    } else if (names.length === 1) declaration = loaded.registry[names[0]];
    else return { error: `${loaded.source} declares several canvases (${names.join(", ")}). Name one with --canvas <slug>.` };
  } else declaration = loaded.bare;
  if (!declaration) return { error: `No canvas declaration found in ${loaded.source}: expected a \`CANVASES\` record, or an export with a \`flows\` array.` };
  try {
    return { declaration: loaded.expand(declaration) };
  } catch (error) {
    return { error: String(error?.message ?? error).split("\n")[0] };
  }
}
