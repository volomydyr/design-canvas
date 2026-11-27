/**
 * design-canvas: the start-of-run checks of a snap. Everything a run can know is wrong before it installs, builds or opens
 * anything, found in one pass in the first seconds and returned together, so a person fixes every blocker at once rather than
 * one per failed run.
 *
 *   startChecks({ root, canvasDir, settings, plan, slugs }) -> { problems, notes }
 *
 * Each is a list of plain one-line strings. A problem stops the run; a note is printed and the run goes on. What is asked:
 *   1. The app at `appUrl`: a production build there (`serverMode` in dev-server.mjs), and the memory verdict on that server and
 *      on the machine (`checkAppHealth` in app-health.mjs). A phone app photographed on a device has only the machine measured.
 *   2. The canvas's lines in the project's own files that the install step cannot add, each one: the build folder line in the
 *      next config, the state pin in the root layout once a screen declares a state, and a platform adapter's own lines. Lines
 *      the install step will add are one note. Two lines are notes even when the install cannot add them, as check-install
 *      --working treats them: the kept names line (Next 13 and 14), without which the parts in a picture go unnamed, and the
 *      capture build's type folders in tsconfig.json, without which the build changes a team file.
 *   3. Each hand-written `answer` in the canvases this run writes, against the fields its GraphQL operation asks for
 *      (`answerFieldProblems`), and each rule whose name has no "/" and is no operation in the source (`addressHints`, a note).
 *
 * Nothing here writes to the project, builds, or opens a browser; reading the declaration bundles it in memory, as every tool
 * does. The install step itself (check-install, then the installer) still runs after these checks and stays the authority on
 * everything else it checks.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

import { baselineFileOf, checkAppHealth, stopClause } from "./app-health.mjs";
import { declarationFor, loadDeclarations, slugsOf } from "./declarations.mjs";
import { devCommand, productionLine, serverMode as askServerMode } from "./dev-server.mjs";
import { project } from "./dump-screens.mjs";
import { addressHints, answerFieldProblems } from "./preflight-rules.mjs";
import { webStackOf } from "./production-app.mjs";
import { nativeApp, SKILL_DIR } from "./project-root.mjs";
import { appDir } from "../scripts/ignore-rules.mjs";
import { declaresState, installPlanOf } from "../scripts/in-project.mjs";
import { buildDirInExport, CANVAS_TYPES, KEPT_NAMES_LINE, KEPT_NAMES_SET, LOCAL_MARK, nextMajor, withBuildDir, withCanvasTypes, withKeptNames, withPin } from "../scripts/seams.mjs";

const NEXT_CONFIGS = ["next.config.mjs", "next.config.js", "next.config.ts", "next.config.cjs"];
const LAYOUTS = ["tsx", "jsx", "js", "ts"].map((ext) => `layout.${ext}`);

const readText = (file) => {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return null;
  }
};

/* ------------------------------------------------------------------ 1. the app's server and the machine's memory */

async function serverChecks({ root, settings, plan, serverMode, checkMemory }) {
  const problems = [];
  const notes = [];
  const appUrl = typeof settings?.appUrl === "string" ? settings.appUrl : null;
  const onDevice = plan?.kind === "device" || Boolean(nativeApp(root));
  const served = !onDevice && appUrl ? appUrl : null;
  const command = devCommand(root).command;
  const fix = (found) => `${stopClause(found)} and ${command ? `start a fresh dev server with \`${command}\`` : "start the app's server again"}`;
  const devProbe = served ? (webStackOf(root)?.devProbe ?? null) : null;
  const [mode, memory] = await Promise.all([served ? serverMode(served, { devProbe }) : "unknown", checkMemory({ appUrl: served, fix })]);
  if (mode === "production") problems.push(productionLine(served, root));
  if (memory?.problem) problems.push(memory.problem);
  else if (memory?.line) notes.push(memory.line);
  return { problems, notes };
}

/* ------------------------------------------------------------------ 2. the canvas's lines in the project's files */

/**
 * Each line the install writes into the project's own files that is missing now: `{ file, label, addable, problem, blocks }`.
 * `addable` when the install step will write it; otherwise `problem` says what to do by hand. `blocks` is false for a line whose
 * absence check-install --working only notes.
 */
export function missingInstallLines(root, { pin = false, planLines = null } = {}) {
  const out = [];
  const find = (names) => names.map((name) => path.join(root, name)).find((file) => existsSync(file));
  const rel = (file) => path.relative(root, file).split(path.sep).join("/");
  /* A platform adapter's plan places every piece in the app itself: its own lines, never the Next ones. */
  if (planLines) {
    for (const entry of planLines) {
      const file = path.join(root, entry.file);
      const text = existsSync(file) ? readText(file) : null;
      if (text === null) continue;
      const has = typeof entry.has === "function" ? Boolean(entry.has(text)) : ((entry.has.lastIndex = 0), entry.has.test(text));
      if (has) continue;
      const next = typeof entry.add === "function" ? entry.add(text) : null;
      const addable = typeof next === "string" && next !== text;
      out.push({ file: entry.file, label: "the platform's line", addable, blocks: true, problem: addable ? null : `${entry.file} is missing the canvas's line, and the install cannot add it: ${entry.todo}` });
    }
    return out;
  }
  const config = find(NEXT_CONFIGS);
  const major = nextMajor(root);
  if (config) {
    const name = rel(config);
    const text = readText(config) ?? "";
    if (!text.includes("CANVAS_BUILD_DIR")) {
      const sets = /\bdistDir\b/.test(text);
      const addable = !sets && withBuildDir(text) !== null;
      out.push({
        file: name,
        label: "the build folder line (distDir)",
        addable,
        blocks: true,
        problem: addable
          ? null
          : `${name} does not read CANVAS_BUILD_DIR, and the install cannot add the line there (${sets ? "it sets distDir already" : "its exported config is not a plain object"}): ` +
            `make it \`distDir: process.env.CANVAS_BUILD_DIR || ".next",\` on a line of its own inside the exported config, ending in // ${LOCAL_MARK}, ` +
            `or the capture build overwrites .next and stops the dev server`,
      });
    } else if (buildDirInExport(text) === false)
      out.push({
        file: name,
        label: "the build folder line (distDir)",
        addable: false,
        blocks: true,
        problem: `${name} sets distDir from CANVAS_BUILD_DIR outside the config object it exports, so the setting does nothing and the capture build would overwrite .next: move the line into the exported config`,
      });
    if (major > 0 && major < 15 && !KEPT_NAMES_SET.test(text)) {
      const sets = /\bswcMinify\b/.test(text);
      const addable = !sets && withKeptNames(text) !== null;
      const line = KEPT_NAMES_LINE.replace(` // ${LOCAL_MARK}`, "");
      out.push({
        file: name,
        label: "the kept names line (swcMinify)",
        addable,
        /* Without it the frames are still photographed; only the parts in them go unnamed. */
        blocks: false,
        problem: addable
          ? null
          : `${name} does not keep component names in the canvas's own build, and the install cannot add the line there (${sets ? "it sets swcMinify already" : "its exported config is not a plain object"}): ` +
            `make it \`${line}\` on a line of its own inside the exported config, ending in // ${LOCAL_MARK}, or a capture cannot tell which part drew what`,
      });
    }
  }
  if (config || major > 0) {
    const tsconfig = find(["tsconfig.json"]);
    const text = tsconfig ? readText(tsconfig) : null;
    if (text !== null && !CANVAS_TYPES.every((one) => text.includes(`"${one}"`))) {
      const addable = withCanvasTypes(text) !== null;
      out.push({
        file: "tsconfig.json",
        label: "the capture build's type folders",
        addable,
        blocks: false,
        problem: addable
          ? null
          : `tsconfig.json does not list ${CANVAS_TYPES.map((one) => `"${one}"`).join(" and ")} in include, and the install cannot add them (the list is not one entry per line): ` +
            `add each on a line of its own ending in // ${LOCAL_MARK}, or the capture build adds them itself and changes the file`,
      });
    }
  }
  if (pin) {
    const app = appDir(root);
    const layout = app === null ? undefined : find(LAYOUTS.map((one) => `${app}/${one}`));
    const text = layout ? readText(layout) : null;
    if (!layout)
      out.push({
        file: `${app ?? "app"}/layout`,
        label: "the state pin",
        addable: false,
        blocks: true,
        problem: `a screen declares a state, and this project has no root layout for the state pin: render <CanvasStatePin /> (from design-canvas/project/canvas-state-pin) first inside the element the app renders everything in, or every frame that names a state shows the screen as it opens`,
      });
    else if (text !== null && !/\bCanvasStatePin\b/.test(text)) {
      const addable = withPin(text, "./canvas-state-pin") !== null;
      out.push({
        file: rel(layout),
        label: "the state pin",
        addable,
        blocks: true,
        problem: addable
          ? null
          : `${rel(layout)} does not render the state pin, and the install cannot add it (the body tag holds its children on one line): put them on a line of their own, ` +
            `then run the install again, or every frame that names a state shows the screen as it opens`,
      });
    }
  }
  return out;
}

/** The lines as the run reports them: each one the install cannot add, and one note naming the lines it will add. */
function installReport(lines) {
  const problems = [];
  const notes = [];
  for (const line of lines.filter((one) => !one.addable)) (line.blocks ? problems : notes).push(line.problem);
  const byFile = new Map();
  for (const line of lines.filter((one) => one.addable)) byFile.set(line.file, [...(byFile.get(line.file) ?? []), line.label]);
  if (byFile.size > 0) {
    const said = [...byFile].map(([file, labels]) => `${labels.length > 1 ? `${labels.slice(0, -1).join(", ")} and ${labels.at(-1)}` : labels[0]} in ${file}`);
    notes.push(`the install step adds the canvas's missing lines: ${said.join("; ")}`);
  }
  return { problems, notes };
}

/* ------------------------------------------------------------------ 3. the declaration */

/** The served shape of every canvas the project declares, by slug, or `{ error }`. */
async function servedCanvases(canvasDir) {
  if (!existsSync(path.join(canvasDir, "project", "flows.ts"))) return { canvases: new Map() };
  let loaded;
  try {
    loaded = await loadDeclarations(canvasDir);
  } catch (error) {
    return { canvases: new Map(), error: String(error?.message ?? error).split("\n")[0] };
  }
  const canvases = new Map();
  for (const slug of slugsOf(loaded)) {
    const picked = declarationFor(loaded, loaded.registry ? slug : undefined);
    if (picked.error) continue;
    try {
      canvases.set(slug, project(picked.declaration));
    } catch {
      /* A canvas that cannot be served is the declaration check's to name, later in the run. */
    }
  }
  return { canvases };
}

/* ------------------------------------------------------------------ all of it */

/**
 * The start-of-run checks: `{ problems, notes }`. `settings` is design-canvas/settings.json as read (`appUrl`), `plan` the run plan
 * (`runPlan` in snap.mjs: `kind` "device" photographs a phone app), `slugs` the canvases this run writes (every declared canvas
 * when left out; one not declared yet has nothing to check). `serverMode` and `checkMemory` replace the live probes in tests.
 */
/* ------------------------------------------------------------------ files in design-canvas/project/ that are not the adapter's */

/** The adapter's own files in design-canvas/project/, and the folders and records the tools keep there. */
export const ADAPTER_FILES = ["flows.ts", "states.ts", "canvas-state-pin.tsx", "canvas-slot.tsx", "system.tsx"];
/* samples.json and samples.swift: what each part of a Design System built from the code is drawn with (code-system.mjs on the
   web, ios/samples.mjs on iPhone), kept and editable. */
const KEPT_THERE = ["canvases", "explore", "system-later.txt", "cleanup-kept.json", "parity-exceptions.json", "system-scope.json", "samples.json", "samples.swift"];

/**
 * Where a file found in design-canvas/project/ belongs, by what it holds, as the end of its refusal line. `states` is the project's
 * states file (states.ts, or states.js where the install keeps that one).
 */
export function placeOf(file, text, states = "states.ts") {
  const code = String(text ?? "");
  if (/seed|fixture|mock|sample|demo/i.test(file) || /\b(?:localStorage|sessionStorage|indexedDB)\b|\.setItem\(/.test(code))
    return `What a pinned state starts from (its seed data, what it stores before the page opens) belongs in project/${states}, in that state's own setup, where the pin applies it`;
  if (/\bCanvasDeclaration\b|\bflows\s*:\s*\[/.test(code))
    return "A canvas's declaration belongs in project/canvases/<slug>.ts, named once in flows.ts";
  if (/\.json$/.test(file))
    return "Data a frame answers with belongs in the declaration's `network` (flows.ts or its canvas file), or in the question map's `today.network`";
  if (/\.(?:tsx|jsx|vue|svelte)$/.test(file) || /<[A-Za-z][\w.]*[\s>/]|export\s+default\s+function/.test(code))
    return "Code an option draws belongs in its option file under project/explore/<slug>/<question>/ (what all of a question's options share: inside.tsx there); a part of the app belongs in the app's own files";
  return "Nothing else belongs here: move it into the app's own files, or delete it once nothing uses it";
}

/**
 * The files in design-canvas/project/ that are none of the adapter's, as refusal lines naming where each belongs. `planned` is the
 * file names the install plan keeps there (a platform's own states file, for one). Read before a run starts, so a run never meets it
 * midway (`startChecks`), and by the install check (scripts/check-install.mjs).
 */
export function strayProjectFiles(projectDir, planned = []) {
  const lines = [];
  let names = [];
  try {
    names = readdirSync(projectDir);
  } catch {
    return lines;
  }
  const states = names.includes("states.ts") ? "states.ts" : names.includes("states.js") ? "states.js" : "states.ts";
  for (const file of names) {
    if (ADAPTER_FILES.includes(file) || planned.includes(file) || KEPT_THERE.includes(file)) continue;
    let text = "";
    try {
      const full = path.join(projectDir, file);
      if (statSync(full).isFile() && statSync(full).size < 1_000_000) text = readFileSync(full, "utf8");
    } catch {
      /* Unreadable: placed by its name alone. */
    }
    lines.push(
      `project/${file} is not one of the adapter files (${ADAPTER_FILES.join(", ")}). The adapter is the declaration, the state ` +
        `pinning, the pin component, the slot an option is drawn in and the Design System sets. ${placeOf(file, text, states)}.`,
    );
  }
  return lines;
}

export async function startChecks({ root, canvasDir = path.join(root, "design-canvas"), settings = {}, plan = null, slugs = null, serverMode = askServerMode, checkMemory = null, health = {} }) {
  /* The project's memory settings, as `loadSettings` hands them to every other check: the server limit it names, and the fresh
     sizes this machine's servers reached, kept in the rounds folder. */
  const memory =
    checkMemory ??
    ((args) => checkAppHealth({ ...args, serverLimitGb: settings?.memory?.serverLimitGb ?? null, baselineFile: baselineFileOf(canvasDir), ...health }));
  const [server, declared] = await Promise.all([serverChecks({ root, settings, plan, serverMode, checkMemory: memory }), servedCanvases(canvasDir)]);
  const problems = [...server.problems];
  const notes = [...server.notes];

  /* The install's lines: the state pin is wanted once any canvas declares a state, as the installer judges it (`appNeeds`). */
  let planLines = null;
  let plannedProject = [];
  const served = [...declared.canvases.values()];
  const pinWanted = !nativeApp(root) && declaresState(served);
  try {
    const planned = await installPlanOf(root, SKILL_DIR, { needs: { pin: pinWanted, specimen: false, explore: false }, declarations: served });
    planLines = planned.plan ? (planned.plan.localLines ?? []) : null;
    plannedProject = (planned.plan?.files ?? []).map((file) => /^design-canvas\/project\/([^/]+)/.exec(file.path)?.[1]).filter(Boolean);
  } catch {
    /* An adapter whose plan cannot be read is named by the install step itself. */
  }
  const install = installReport(missingInstallLines(root, { pin: planLines === null && pinWanted, planLines }));
  problems.push(...install.problems);
  /* A file of the project's own in design-canvas/project/ that the install check refuses: said now, with every other blocker. */
  problems.push(...strayProjectFiles(path.join(canvasDir, "project"), plannedProject));
  notes.push(...install.notes);

  if (declared.error) notes.push(`the declaration could not be read, so no answer was checked against its operation: ${declared.error}`);
  const wanted = (slugs ?? [...declared.canvases.keys()]).filter((slug) => declared.canvases.has(slug));
  for (const slug of wanted) {
    const decl = declared.canvases.get(slug);
    const prefix = wanted.length > 1 ? `[${slug}] ` : "";
    problems.push(...answerFieldProblems(decl.screens, decl.network, { root }).map((line) => prefix + line));
    notes.push(...addressHints(decl.screens, decl.network, { root }).map((line) => prefix + line));
  }
  return { problems, notes };
}
