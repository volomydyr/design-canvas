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
 *   4. With a saved session set (`storageState`) and `signIn` given: the first page the explorer would open, loaded once at
 *      `appUrl` in a browser set up as the explorer's (the saved session, the write guard and its `allowWrites`), and judged by the
 *      explorer's own signed-out test (`signedOutLine` in browser-guards.mjs). Signed out is a problem worded as the explorer
 *      words it, so a run never spends minutes on the Design System and every page before saying so. A session check the guard
 *      held keeps the page watched for the sign-in page up to `SESSION_WAIT_MS` (an app may retry it first); a page still waiting
 *      on it then gets the same advice (`heldStillLine`). No session set, no `appUrl`,
 *      a phone app on its device, or a run whose pages are all sign-in or sign-out pages: nothing is loaded (`signInCheckRoute`).
 *
 * Nothing here writes to the project or builds; reading the declaration bundles it in memory, as every tool does, and the one
 * browser (check 4) runs in a child process of its own, so a write guard that stops it never stops the run before every problem
 * is listed. The install step itself (check-install, then the installer) still runs after these checks and stays the authority on
 * everything else it checks.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { baselineFileOf, checkAppHealth, stopClause } from "./app-health.mjs";
import { unreachable } from "./app-reachable.mjs";
import { closeBrowser, FIRST_PAGE_QUIET_MS, guardCrashes, heldAdvice, heldRequestOf, heldWrites, launchBrowser, onSignInRoute, openContext, requireStorageState, sessionSuspect, SETUP_EXIT, signedOutLine, signInCommand } from "./browser-guards.mjs";
import { spawnCollected } from "./browser-lifecycle.mjs";
import { declarationFor, loadDeclarations, slugsOf } from "./declarations.mjs";
import { devCommand, productionLine, serverMode as askServerMode } from "./dev-server.mjs";
import { project } from "./dump-screens.mjs";
import { QUIET_CAP_MS, trackRequests } from "./network.mjs";
import { desktopViewport, pageBrowser } from "./page-engine.mjs";
import { addressHints, answerFieldProblems } from "./preflight-rules.mjs";
import { webStackOf } from "./production-app.mjs";
import { loadSettings } from "./project-settings.mjs";
import { nativeApp, SKILL_DIR } from "./project-root.mjs";
import { appDir } from "../scripts/ignore-rules.mjs";
import { declaresState, installPlanOf } from "../scripts/in-project.mjs";
import { buildDirInExport, CANVAS_TYPES, KEPT_NAMES_LINE, KEPT_NAMES_SET, LOCAL_MARK, nextMajor, withBuildDir, withCanvasTypes, withKeptNames, withPin } from "../scripts/seams.mjs";
import { sampleProblems } from "./sample.mjs";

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

/* ------------------------------------------------------------------ 4. signed in */

/** The flag that runs this file as the sign-in check's child process. */
export const SIGN_IN_CHECK_FLAG = "--sign-in-check";
/** The name the child's own lines start with. */
const SIGN_IN_WHO = "sign-in check";
/** What starts the child's one result line on its output, followed by its JSON. */
const SIGN_IN_RESULT = "sign-in check result: ";
/** A sign-out page: the explorer never opens one, since opening it ends the session. */
const SIGN_OUT_PAGE = /(?:^|\/)(?:log-?out|sign-?out|log-?off|sign-?off)(?:\/|$)/i;
/** How long the first page may take to load: a dev server compiles it on this first visit, as the explorer allows it (60 s). */
const SIGN_IN_LOAD_MS = 60_000;
/** How long the page's own files may keep loading before its data is watched (a dev server compiles them on this first visit). */
const SIGN_IN_FILES_MS = 10_000;
/**
 * How long a page whose session check the write guard held may take to go to the sign-in page: an app's data library retries a
 * failed check with growing pauses (about 1, 2 and 4 s) before it gives up and sends the visitor on.
 */
export const SESSION_WAIT_MS = 20_000;
/** The child's ceiling, past every wait above: it says it ran out of time and the run goes on. */
const SIGN_IN_CAP_MS = 120_000;

/**
 * The page the sign-in check loads: the first of `routes` (the run's pages as named, or the explorer's start page "/" when none
 * are) that is neither a sign-in page (`onSignInRoute`, with the project's `loginRoute`) nor a sign-out page, since the explorer
 * opens neither with a session set. Null when every page is one of those: nothing to check.
 */
export function signInCheckRoute(routes, { loginRoute = null } = {}) {
  const list = (routes ?? []).map((one) => String(one).trim()).filter(Boolean);
  return (
    (list.length > 0 ? list : ["/"]).find((route) => {
      try {
        return !SIGN_OUT_PAGE.test(new URL(route, "http://localhost").pathname) && !onSignInRoute(new URL(route, "http://localhost").href, loginRoute);
      } catch {
        return false;
      }
    }) ?? null
  );
}

/**
 * Whether this run's app keeps its saved session, judged on one page before anything else opens: `{ problem }` when the explorer
 * would find it signed out (its own line), `{ note }` when the check could not tell, neither when signed in or nothing was checked;
 * `waitedMs` beside them is how long the page itself took to judge.
 * `routes` are the run's pages (`signInCheckRoute`). Nothing is loaded without a saved session, without `appUrl`, for a phone app
 * on its device, or when nothing answers at `appUrl` (the run's own checks name a dead address).
 */
export async function signInCheck({ root, canvasDir, settings, plan = null, routes = null }) {
  const appUrl = typeof settings?.appUrl === "string" ? settings.appUrl.replace(/\/+$/, "") : null;
  if (!appUrl || !settings?.storageState) return {};
  if ((plan?.kind === "device" && !plan.browserExplorer) || (!plan && nativeApp(root))) return {};
  const route = signInCheckRoute(routes, { loginRoute: settings.loginRoute ?? null });
  if (!route) return {};
  if (await unreachable(appUrl, { timeoutMs: 2_000 })) return {};
  const { status, output } = await spawnCollected(process.execPath, [fileURLToPath(import.meta.url), SIGN_IN_CHECK_FLAG, "--root", root, "--canvas-dir", canvasDir, "--route", route], {
    cwd: root,
    tee: false,
  });
  const lines = String(output ?? "").split("\n");
  const result = lines.find((line) => line.startsWith(SIGN_IN_RESULT));
  if (result) {
    let read = null;
    try {
      read = JSON.parse(result.slice(SIGN_IN_RESULT.length));
    } catch {
      read = null;
    }
    /* `waitedMs`: from asking for the page to the verdict, the browser's start left out. */
    const waited = Number.isFinite(read?.waitedMs) ? { waitedMs: read.waitedMs } : {};
    if (read?.line) return { problem: read.line, ...waited };
    if (read?.error) return { note: `the sign-in check could not load ${route} (${read.error}), so whether the saved session still signs the app in is left to the explorer` };
    return waited;
  }
  /* The child stopped the way the explorer stops at its start (`die`: a blocked session refresh, a session file that is missing or
     not a session, a browser that cannot start): its own line, without the write guard's tallies printed beside it. */
  const own = lines
    .filter((line) => line.startsWith(`${SIGN_IN_WHO}: `))
    .map((line) => line.slice(SIGN_IN_WHO.length + 2))
    .filter((line) => !/^write guard(?: blocked|:)|^refused a request|^\d+ request\(s\) to other hosts/.test(line));
  if (status === SETUP_EXIT && own.length > 0) return { problem: own.at(-1) };
  return { note: `the sign-in check stopped before it could tell (exit ${status}${own.length > 0 ? `: ${own.at(-1)}` : ""}), so whether the saved session still signs the app in is left to the explorer` };
}

/**
 * The child: one page at `--route` on the app at `appUrl`, opened as the explorer opens a page (its settings read through
 * `loadSettings`, which gives the write guard its `allowWrites`; its browser; a context with the saved session and the guard;
 * the capture's mark), then judged by `signedOutLine` with the requests the guard held. Prints one result line, or stops as the
 * explorer would at its start (`die`).
 */
async function signInCheckChild(argv) {
  const valueOf = (name) => {
    const at = argv.indexOf(`--${name}`);
    return at === -1 ? null : argv[at + 1];
  };
  const root = valueOf("root");
  const canvasDir = valueOf("canvas-dir");
  const route = valueOf("route");
  const say = (result) => console.log(`${SIGN_IN_RESULT}${JSON.stringify(result)}`);
  setTimeout(() => {
    say({ error: `no answer in ${SIGN_IN_CAP_MS / 1000} s` });
    process.exit(0);
  }, SIGN_IN_CAP_MS).unref();
  const settings = loadSettings(canvasDir, SIGN_IN_WHO);
  const appUrl = settings.appUrl.replace(/\/+$/, "");
  const storageState = settings.storageState ?? undefined;
  const loginRoute = settings.loginRoute ?? null;
  requireStorageState(SIGN_IN_WHO, storageState, appUrl);
  guardCrashes({ who: SIGN_IN_WHO, storageState });
  const browser = await launchBrowser(await pageBrowser(root, settings), { who: SIGN_IN_WHO, channel: settings.browserChannel, storageState, cameraFeed: settings.cameraFeed });
  try {
    const { w, h } = desktopViewport(root);
    const context = await openContext(browser, { viewport: { width: w, height: h } }, { who: SIGN_IN_WHO, storageState, origin: appUrl });
    await context.addInitScript(() => {
      window.__designCanvasCapture = true;
    });
    const page = await context.newPage();
    const requests = trackRequests(page);
    const requested = new URL(route, `${appUrl}/`).href;
    const asked = Date.now();
    try {
      await page.goto(requested, { waitUntil: "domcontentloaded", timeout: SIGN_IN_LOAD_MS });
    } catch (error) {
      say({ error: String(error?.message ?? error).split("\n")[0] });
      return;
    }
    const onSignIn = () => onSignInRoute(page.url(), loginRoute);
    /* A held request whose name or body says it checks the session (`sessionSuspect` with its word): one held only because it
       writes (an analytics beacon) says nothing about the session. */
    const sessionHeld = () => {
      const suspect = sessionSuspect(heldWrites());
      return suspect?.word ? suspect : null;
    };
    /* The load, the page's own files (so the app has started), then its data until nothing new is asked for: an app that checks its
       session from client code sends the visitor on only after that check, as the first page of a capture is watched
       (`checkLoginRedirect`). A session check the guard held keeps the wait going for the sign-in page (`SESSION_WAIT_MS`), since
       the app may retry it before it gives up. A sign-in page ends every wait at once, then a short quiet counts what was held. */
    await Promise.race([page.waitForLoadState("load", { timeout: 6_000 }).catch(() => undefined), until(onSignIn)]);
    if (!onSignIn()) await Promise.race([page.waitForLoadState("networkidle", { timeout: SIGN_IN_FILES_MS }).catch(() => undefined), until(onSignIn)]);
    if (!onSignIn()) await Promise.race([requests.quiet({ quietMs: FIRST_PAGE_QUIET_MS, capMs: QUIET_CAP_MS }).catch(() => undefined), until(onSignIn)]);
    if (!onSignIn() && sessionHeld()) await Promise.race([until(onSignIn), new Promise((resolve) => setTimeout(resolve, SESSION_WAIT_MS))]);
    if (onSignIn()) await requests.quiet({ quietMs: 300, capMs: 2_000 }).catch(() => undefined);
    const pathOf = (address) => {
      const url = new URL(address);
      return url.pathname.replace(/\/+$/, "") || "/";
    };
    const landed = pathOf(page.url());
    const stayed = landed === pathOf(requested);
    const visits = [{ route, redirect: stayed ? null : landed, states: stayed ? 1 : 0 }];
    const line = signedOutLine({ visits, storageState, appUrl, loginRoute, root });
    /* Still on the page after the wait, with its session check held: the explorer's pages end signed out all the same, so the
       same advice, naming the request and the setting that lets it through. */
    const suspect = !line && stayed ? sessionHeld() : null;
    say({ line: line ?? (suspect ? heldStillLine({ route, suspect, storageState, appUrl, loginRoute, root }) : null), landed, waitedMs: Date.now() - asked });
  } finally {
    await closeBrowser(browser);
  }
}

/**
 * The line for a page that stayed where it was while the write guard held its session check: worded as `signedOutLine` words a
 * page sent to the sign-in page, with the same advice (`heldAdvice`).
 */
export function heldStillLine({ route, suspect, storageState, appUrl, loginRoute = null, root = null, waitedMs = SESSION_WAIT_MS }) {
  const file = root && path.isAbsolute(storageState) ? path.relative(root, storageState) || storageState : storageState;
  const refresh = signInCommand({ file, url: loginRoute ? new URL(loginRoute, `${appUrl}/`).href : appUrl });
  const to = loginRoute ?? "the sign-in page";
  return (
    `signed out: ${route} was still waiting on its session check after ${Math.round(waitedMs / 1000)} s although a saved session is set (${file}), and the write guard held ` +
    `${heldRequestOf(suspect.label).shown} (x${suspect.count}) while it loaded: an app that confirms its session with it treats the visitor as signed out. ` +
    heldAdvice(suspect, { file, refresh, to })
  );
}

/** Resolves once `test()` holds, looked at every quarter second; never rejects. */
const until = (test) =>
  new Promise((resolve) => {
    const look = () => (test() ? resolve(true) : setTimeout(look, 250).unref());
    look();
  });

/* ------------------------------------------------------------------ all of it */

/**
 * The start-of-run checks: `{ problems, notes }`. `settings` is design-canvas/settings.json as read (`appUrl`), `plan` the run plan
 * (`runPlan` in snap.mjs: `kind` "device" photographs a phone app), `slugs` the canvases this run writes (every declared canvas
 * when left out; one not declared yet has nothing to check). `serverMode` and `checkMemory` replace the live probes in tests.
 * `signIn`: `{ routes }`, the run's pages as the explorer will be given them (null for its start page), to check the saved session
 * on the first of them (`signInCheck`); left out, nothing is loaded.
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

export async function startChecks({ root, canvasDir = path.join(root, "design-canvas"), settings = {}, plan = null, slugs = null, serverMode = askServerMode, checkMemory = null, health = {}, signIn = null }) {
  /* The project's memory settings, as `loadSettings` hands them to every other check: the server limit it names, and the fresh
     sizes this machine's servers reached, kept in the rounds folder. */
  const memory =
    checkMemory ??
    ((args) => checkAppHealth({ ...args, serverLimitGb: settings?.memory?.serverLimitGb ?? null, baselineFile: baselineFileOf(canvasDir), ...health }));
  const [server, declared, session] = await Promise.all([
    serverChecks({ root, settings, plan, serverMode, checkMemory: memory }),
    servedCanvases(canvasDir),
    signIn ? signInCheck({ root, canvasDir, settings, plan, routes: signIn.routes ?? null }) : {},
  ]);
  const problems = [...server.problems, ...(session.problem ? [session.problem] : [])];
  const notes = [...server.notes, ...(session.note ? [session.note] : [])];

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
  /* A planted sample in design-canvas/seeds/ is the one sample.mjs built for the app's current data shape, or the reviewer's own. */
  problems.push(...sampleProblems(root, settings));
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

/* Run as the sign-in check's child (`signInCheck`). */
if (process.argv.includes(SIGN_IN_CHECK_FLAG) && process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) await signInCheckChild(process.argv.slice(2));
