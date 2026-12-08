#!/usr/bin/env node
/**
 * design-canvas — an exploration round in one command, from the question map to the link.
 *
 *   node <skill>/tool/snap.mjs --explore <slug>             (this file; snap passes the flag on)
 *   node <skill>/tool/explore-round.mjs --canvas <slug> [--url <app>] [--build] [--all] [--only <frame ids>] [--replace] [--device <udid | AVD name>]
 *     [--drain <comment ids> --shown-on <id>:<frame>[+<frame>],...]
 *
 * Everything mechanical, in order, with nobody choosing anything:
 *   1. the map       refused unless the question map is whole (`explore-map.mjs`)
 *   2. install       the canvas's files and the option page in the project (`check-install`, and `install-canvas` when it fails)
 *   3. options       the fonts, icons and pictures the options load from other hosts downloaded into the project once
 *                    (explore-assets.mjs); then every option file checked (`option-lint.mjs`): made of the product's own parts, every state the map names
 *   4. declare       the generated exploration (`generated/explore-<slug>.json`): one panel per question, an option per file, a
 *                    frame per state, the real screens around the options (`context`) as rows with no verdicts, and, on every
 *                    question with a `today` (`showsToday`), each option's Today switch on a reference flow of today's app drawn
 *                    in no view; and the registry the option page renders from (`generated/explore.tsx`). On the web every frame
 *                    is the whole page unless the question says `screenful: true`, and a picture that cuts its page fails the round
 *   5. system        nothing: the Design System is built only when the reviewer asks for it (`snap.mjs --system-scope`)
 *   6. capture       every frame, by its own address (no presses), against the dev server, or a production build with --build
 *                    (only a Next app is built with next; another stack with its own commands). The platform decides
 *                    (`runPlan` in snap.mjs): a React Native app with no adapter file is photographed through capture-sim.mjs as
 *                    before, a phone app with its adapter on its device (`capture-device.mjs`), after the adapter's prepare; one
 *                    whose adapter the skill lacks is refused before anything is built
 *   7. check         the preflight
 *   8. serve         the canvas, and its link
 *   8c. drain        `--drain c1,c2 --shown-on c1:<frame>,c2:<frame>`: the comments the agent worked are marked done
 *                    (`drain.mjs`), after the capture succeeded and before the oracle. A "more options" comment names frames of the
 *                    new section, which is on the same canvas. A note is marked done only once the new picture that shows its fix
 *                    was opened (`opened-pictures.mjs`), which a picture this round just took cannot have been: such a note waits,
 *                    and the others drain as before
 *   9. oracle        `check-canvas.mjs`, by itself, on the round's own frames (`--within`): every frame built in the app, no comment
 *                    lost, no failed frame, no two options one design, every state on record, Open landing on each frame; its
 *                    verdict is carried into the last line. On a canvas the exploration joined, the canvas's other screens are left
 *                    to a check of their own, and the last line says so with its command. While
 *                    notes wait for a look it runs after they are marked, from the command the last line names, since it would fail
 *                    on exactly those notes
 * The last line is `ROUND READY FOR REVIEW` (exit 0), `ROUND FAIL` (exit 1), or, when notes wait for a look,
 * `ROUND CAPTURED: open <the pictures>, then mark ... and check ...` (exit 3: not done, the line names the three steps left), or
 * `ROUND JOINED` (exit 6): comments sent since the work began joined this round before anything was photographed, so they are
 * worked and the round runs again (late-join.mjs). A round ready for review prints the comments sent once its capture began, above
 * its verdict, and the next work begins with them. On a
 * foldable (`fold` on a question), a run photographs the frames of the way the phone is folded now and keeps the other fold's;
 * while the other fold's frames have no picture, or one older than their files, the round ends `ROUND CAPTURED: Unfold the phone,
 * then run again: ...` (or its folded twin, exit 3), and the next run, on the phone folded the other way, takes them. `--device`
 * names the phone for this run (a foldable simulator held folded, and another held unfolded), passed on to the capture and the check.
 * Then the hand-over per option: the new copy, and, on a question that compares, what it no longer shows of today's screen. The
 * preflight (7) also notes coverage, and runs the parity check on a real-code exploration.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { spawnCollected } from "./browser-lifecycle.mjs";
import { closingNoteLines, commentsFileFor, parseShownOn } from "./comment-integrity.mjs";
import { splitForLook, whatToOpen } from "./opened-pictures.mjs";
import { checkDevServer } from "./dev-server.mjs";
import { undrainedIn } from "./reminders.mjs";
import { attachReferences } from "../core/reference-pictures.mjs";
import { readDirections } from "./directions.mjs";
import { asking, carried } from "../core/note-state.mjs";
import { directionKind } from "./direction-kind.mjs";
import { acceptSeen, canvasAt, roundAnchor, roundLinkFile, roundStateFile, seenFile, seenProblems, questionViewport } from "./explore-map.mjs";
import { canvasProblems, cutPageLines, declaredDevices, explorationBuilt, goLine, handCanvas, joinExploration, loadAdapter, mapProblems, planProblems, preflightFixLines, recordLines, staleLineProblems, recordPlans, recordRoundTime, recordVariations, slotKindOf, slotProblems, variationsProblems, optionPageAt, partOf, readMap, roundFrames, showsToday, slottedIn } from "./explore-map.mjs";
import { lintCanvas, nativeOptionRoute, optionPages, stickyOf, writeOptionRegistry } from "./option-lint.mjs";
import { openOnce, productionApp } from "./production-app.mjs";
import { warmTargets } from "./warm-targets.mjs";
import { appAddress, loadSettings } from "./project-settings.mjs";
import { desktopViewport } from "./page-engine.mjs";
import { nativeApp, projectFrom, TOOL_DIR, toolCommand } from "./project-root.mjs";
import { passedSystemCheck, recordSystemCheck, systemBuiltAt, systemLater } from "./system-generate.mjs";
import { clearStarter, platformName, prepareApp, projectAdapter, runPlan } from "./snap.mjs";
import { removedControls } from "./visual-delta.mjs";
import { readRun } from "./capture-gates.mjs";
import { isToolFault, leftOutLine, onlyToolFaults, readRefused, refusedFrames, retakeLine, toolFaultFrames, writeRefused } from "./round-retake.mjs";
import { CAUSE_PREFIX, DEV_ONLY_PREFIX } from "./capture-breaker.mjs";
import { deviceKindOf } from "./device/index.mjs";
import { captureBegan, JOIN_EXIT, reportRun } from "./agent-status.mjs";
import { lateCheckpoint } from "./late-join.mjs";
import { clearRoundFailed, failedRoundPageLine, IN_ROUND, markRoundFailed, passRound, waitingCanvases } from "./passed-state.mjs";
import { roundHoldLine } from "./questions.mjs";

const { root: ROOT, canvasDir: CANVAS_DIR } = projectFrom();
const SKILL_DIR = path.dirname(TOOL_DIR);
const argv = process.argv.slice(2);
const argOf = (name) => {
  const at = argv.indexOf(`--${name}`);
  return at === -1 ? null : argv[at + 1];
};
const has = (name) => argv.includes(`--${name}`);
const slug = argOf("canvas") ?? argOf("explore");
if (!slug || !/^[a-z0-9][a-z0-9-]*$/.test(slug) || slug.includes("--")) {
  console.error("explore-round: --canvas <slug> names the exploration canvas (lowercase letters, digits and single dashes)");
  process.exit(2);
}

/* A question that changes the result stops the round before anything is captured, until it is answered (questions.mjs). */
{
  const hold = roundHoldLine(CANVAS_DIR, slug);
  if (hold) {
    console.error(`explore-round: ${hold}`);
    process.exit(2);
  }
}
/* One heavy job at a time on the app server: the Design System's background job is stopped while this round runs and started
   again when it ends (system-rest.mjs), so the round never waits for it. */
{
  const held = (await import("./system-rest.mjs")).holdRest({ root: ROOT, canvasDir: CANVAS_DIR });
  if (held) console.log(`[explore 0s] ${held}`);
}
const started = Date.now();
/* The page shows the agent at work until this round's verdict, and refreshes itself when it is ready (agent-status.mjs). */
reportRun({ canvasDir: CANVAS_DIR, slugs: [slug], step: "Preparing the options" });
const since = () => `${((Date.now() - started) / 1000).toFixed(0)}s`;
const say = (line) => console.log(`[explore ${since()}] ${line}`);
/**
 * A checkpoint (late-join.mjs): comments sent since the work began join this round while nothing is photographed yet. The round
 * stops here, so the agent works them and runs it again with them in --drain.
 */
async function joinLate() {
  const late = await lateCheckpoint({ canvasDir: CANVAS_DIR, slug, mode: "join" });
  if (late?.error) say(`comments were sent while you work, but their prompt cannot be built (${late.error}): the next waiter takes them`);
  if (!late || late.error) return;
  console.log(
    `\n${late.text}\n\nROUND JOINED: nothing was photographed. Work ${late.ids.join(", ")}, then run ${toolCommand("snap.mjs")} --explore ${slug} again with their ids in --drain`,
  );
  process.exit(JOIN_EXIT);
}
await joinLate();
const timings = [];
async function step(name, file, args, { must = true, project = true } = {}) {
  const at = Date.now();
  say(name);
  const { status, output } = await spawnCollected("node", [file, ...args, ...(project ? ["--project", ROOT] : [])], { cwd: ROOT, env: process.env });
  timings.push([name, Date.now() - at]);
  if (status !== 0 && must) {
    console.error(`explore-round: ${name} failed (exit ${status}); its last lines:\n${output.trim().split("\n").slice(-20).join("\n")}`);
    process.exit(status || 1);
  }
  return { status, output };
}
const tool = (name) => path.join(TOOL_DIR, name);
const rel = (at) => path.relative(ROOT, at).split(path.sep).join("/");
const fail = (lines, code = 1) => {
  console.error(`explore-round: ${slug} cannot be built:\n${lines.map((line) => `  - ${line}`).join("\n")}`);
  /* The round's last line, as at its end: a round stopped before its capture failed too. */
  console.log(`ROUND FAIL (${lines.length} line(s) above to fix before anything is captured)`);
  process.exit(code);
};

/* The comments this round worked (`--drain`, `--shown-on`), checked before anything is built: a note marked worked names the
   frames that show its fix. */
const drainIds = (argOf("drain") ?? "").split(",").map((one) => one.trim()).filter(Boolean);
const shownOnArg = argOf("shown-on");
if (shownOnArg && drainIds.length === 0) fail(["--shown-on names where the fixes of the comments in --drain show: pass --drain <ids> with it"]);
if (drainIds.length > 0) {
  const named = new Set((shownOnArg ?? "").split(",").map((pair) => pair.split(":")[0].trim()).filter(Boolean));
  let comments = [];
  try {
    comments = JSON.parse(readFileSync(commentsFileFor(CANVAS_DIR, slug) ?? "", "utf8")).comments ?? [];
  } catch {
    /* No review file: drain.mjs says so after the capture. */
  }
  const isNote = (id) => {
    const one = comments.find((comment) => comment.id === id);
    return !one || !one.kind || one.kind === "note";
  };
  const unnamed = drainIds.filter((id) => isNote(id) && !named.has(id));
  if (unnamed.length > 0)
    fail(unnamed.map((id) => `${id}: name the frames that show its fix with --shown-on ${id}:<frame>; for a comment asking for more options, the new section's frames`));
}

/* The tools this round uses, by the project's platform (`runPlan` in snap.mjs): a phone app whose adapter the skill lacks is refused
   before anything is built. */
const adapter = await projectAdapter(ROOT);
const plan = runPlan(adapter, loadSettings(CANVAS_DIR, "explore-round"));
if (plan.kind === "missing") fail([plan.problem]);
/* What the project's platform can do and how its options are written (tool/platforms/index.mjs): the map check, the option check,
   the frames, the slots and the registry read it. With no adapter file, the platform's defaults, which are today's. */
const mapAdapter = await loadAdapter(ROOT);

/* Every option's requirement plan, whole, before the app is asked for anything: an option is designed from its plan, never
   improvised, and a missing or thin plan is said in a second, with no server running. */
{
  const early = readMap(CANVAS_DIR, slug);
  const planned = early.error ? { problems: [], notes: [] } : planProblems(early.map, { root: ROOT, canvasDir: CANVAS_DIR, slug, option: mapAdapter.option });
  if (planned.problems.length) fail(planned.problems);
  for (const note of planned.notes) say(`note: ${note}`);
}

/* Every blocker a run can know at its start, together, before the round writes or installs anything (`startChecks`): a stray
   file in design-canvas/project/, a production build at the reviewer's app, the memory verdict, a canvas line the install cannot
   add. Run by snap.mjs already when it opened this round (`DESIGN_CANVAS_STARTED`). */
if (process.env.DESIGN_CANVAS_STARTED !== "1") {
  const { startChecks } = await import("./snap-preflight.mjs");
  const start = await startChecks({ root: ROOT, canvasDir: CANVAS_DIR, settings: loadSettings(CANVAS_DIR, "explore-round"), plan, slugs: [slug] });
  for (const note of start.notes) say(`note: ${note}`);
  /* A round that could not start exits as the other doors do for the same blockers (snap.mjs, round.mjs). */
  if (start.problems.length) fail(start.problems, 2);
}

/* The app is the dev server, asked before anything is written: a production build shows an edited option only after a full
   rebuild, minutes per round. `--build` builds one on purpose, and a native app is photographed in the simulator. The mode is
   recorded with the round's time (`recordRoundTime`). */
const server = await checkDevServer({ appUrl: appAddress(argOf("url"), loadSettings(CANVAS_DIR, "explore-round")), root: ROOT, build: has("build") });
if (server.problem) {
  console.error(`explore-round: ${server.problem}`);
  process.exit(2);
}

/* A review round that did not pass (`round.mjs` leaves its folder marked open, to continue it as a retry) is over once an
   exploration round starts, so the next review round writes its records into a folder of its own. */
{
  const roundsDir = path.join(CANVAS_DIR, "rounds", slug);
  const newest = existsSync(roundsDir) ? readdirSync(roundsDir).filter((name) => /^\d{8}-\d{6}$/.test(name)).sort().at(-1) : null;
  if (newest && existsSync(path.join(roundsDir, newest, "open"))) {
    rmSync(path.join(roundsDir, newest, "open"), { force: true });
    say(`closed review round ${newest}, which did not pass: the next review round starts a folder of its own`);
  }
}

/* ---- 1. the map, whole */
const read = readMap(CANVAS_DIR, slug);
if (read.error) fail([read.error]);
const map = read.map;
const variations = await variationsProblems({ canvasDir: CANVAS_DIR, slug, map });
/* Each device's size as the project's canvases declare it: a question naming a device is drawn at it. */
const devices = await declaredDevices(CANVAS_DIR, slug);
const staleLines = staleLineProblems({ root: ROOT, canvasDir: CANVAS_DIR, slug, map });
const mapIssues = [...mapProblems(map, { root: ROOT, slug, devices, adapter: mapAdapter }), ...(await canvasProblems({ canvasDir: CANVAS_DIR, slug, map })), ...variations.problems, ...staleLines.problems];
if (mapIssues.length) fail(mapIssues);
/* Nothing is built before the go to the plan --print checked (explore-go.mjs): a first round with no go recorded, or one
   the map has outgrown since, stops here in one line saying how to get it. A round after one that was photographed needs none. */
{
  const gate = goLine({ canvasDir: CANVAS_DIR, slug, map, option: mapAdapter.option });
  if (gate) fail([gate]);
}
/* A like or dislike no next round has acted on yet: the round would rebuild options the reviewer already judged. */
{
  const { unactedVerdictLines } = await import("./explore-map.mjs");
  const unacted = await unactedVerdictLines({ canvasDir: CANVAS_DIR, slug, map });
  if (unacted.error) fail([unacted.error]);
  if (unacted.lines.length > 0) fail(unacted.lines);
}
/* What a direction is in this exploration, in design words, for the agent to tell the reviewer (direction-kind.mjs). */
const KIND = directionKind({ map, root: ROOT });
say(`directions: ${KIND.line}`);
recordLines({ root: ROOT, canvasDir: CANVAS_DIR, slug, map });
for (const note of staleLines.notes) say(note);
/* A note asking for other ways to do one option is recorded, so the section keeps its ask once that note is approved. */
for (const one of variations.accepted) recordVariations(CANVAS_DIR, slug, one.question, one);

/* ---- 2. install: the option page appears once a map exists (`catchUp` in scripts/catch-up.mjs, the step snap.mjs runs too) */
await (await import("../scripts/catch-up.mjs")).startOfRun({
  who: "explore-round",
  root: ROOT,
  full: true,
  run: step,
  say,
  afterInstall: () => {
    if (clearStarter(CANVAS_DIR)) say("the starter screen list is replaced by an empty one: this round declares its canvas itself");
  },
});

/* ---- 3. options. First every font, icon and picture the options load from other hosts, downloaded into the project once
   (explore-assets.mjs), so neither the option check nor the capture waits on another host for them. */
{
  const savedAt = Date.now();
  const { saveExploration } = await import("./explore-assets.mjs");
  const saved = await saveExploration({ root: ROOT, canvasDir: CANVAS_DIR, slug }).catch(() => "");
  if (saved) say(saved);
  timings.push(["saving the fonts and icons", Date.now() - savedAt]);
}
const lintAt = Date.now();
say("checking every option against the product's parts");
const lint = await lintCanvas({ root: ROOT, canvasDir: CANVAS_DIR, slug, map, adapter: mapAdapter });
timings.push(["checking the options", Date.now() - lintAt]);
/* A refusal that is not about the option's code (today's screen did not open for the check) leaves that option's frames out of the
   round, said in one line; any other refusal stops the round as before. */
const lintToolFaults = lint.problems.filter((line) => isToolFault(line));
{
  const own = lint.problems.filter((line) => !isToolFault(line));
  if (own.length) fail(own);
}
/* A first round's directions were looked at beside the reference pictures they were built after (beside.mjs): each needs, on every
   page, a beside picture of its files as they are now, judged by the hash kept beside it. Later rounds follow the reviewer's verdicts. */
if (!explorationBuilt(CANVAS_DIR, slug, map, mapAdapter.option)) {
  const { besideProblems } = await import("./beside.mjs");
  const drifted = besideProblems({ root: ROOT, canvasDir: CANVAS_DIR, slug, options: lint.options.map((one) => ({ question: one.question, id: one.id, file: one.file })), tool: toolCommand("explore-map.mjs"), map });
  if (drifted.length) fail(drifted);
}
/* Which plan each option is built from, kept so an option set aside later keeps its plan. */
{
  const files = {};
  for (const one of lint.options) (files[one.question] ??= []).push(one.id);
  recordPlans({ canvasDir: CANVAS_DIR, slug, map, files });
}
/* A canvas of this name written by hand holds the exploration beside its own screens: its frames keep the map's size, never the
   canvas's, and its file takes the generated exploration once that file exists. */
/* Kept word for word: it is how a canvas file this round wrote is told apart from one written by hand. */
const GENERATED_CANVAS = "An exploration canvas, written from its approved question map by snap.mjs --explore.";
const ownCanvas = path.join(CANVAS_DIR, "project", "canvases", `${slug}.ts`);
const intoHandCanvas = existsSync(ownCanvas) && !has("replace") && !readFileSync(ownCanvas, "utf8").includes(GENERATED_CANVAS);
{
  const handWritten = handCanvas({ canvasDir: CANVAS_DIR, slug, replace: has("replace") });
  if (handWritten.error) fail([handWritten.error]);
  if (handWritten.aside) say(`set the hand-written ${slug} canvas aside, with its pictures and comments, in ${rel(handWritten.aside)}`);
}

/* ---- 4. declare */
const settings = loadSettings(CANVAS_DIR, "explore-round");
/* A React Native app with no adapter file (today's path): its options render in an Expo Router screen and every frame is
   photographed in the iOS Simulator. A phone app with its adapter is photographed on its device by the adapter's own means. */
const native = nativeApp(ROOT);
if (plan.kind === "rn-today" && !native?.expoRouter) fail(["this React Native app has no expo-router, and an option renders in an Expo Router screen"]);
if (plan.kind === "rn-today" && !settings.simulator)
  fail([`a React Native app is photographed in the iOS Simulator: write "simulator": { "linkBase": "exp://127.0.0.1:<metro port>/--" } (Expo Go) or "<scheme>://" in design-canvas/settings.json`]);
/* A React Native app's canvas is a phone's: every frame is a phone frame at the screen's size in points (iPhone 17 Pro's
   unless the map names another), the size the simulator's pictures are drawn at. */
const PHONE = { w: 402, h: 874 };
const viewport = map.viewport ?? (native ? PHONE : desktopViewport(ROOT));
const pageAt = (question, option) => optionPageAt(question, option, native);
const slotted = (question) => slottedIn(question, mapAdapter);
{
  const homeless = lint.options.filter((option) => option.page === true && !map.questions.find((one) => one.id === option.question)?.today);
  if (homeless.length)
    fail(homeless.map((option) => `${rel(option.file)}: \`page = true\` on a question with no \`today\`: write the address of the page it stands for, \`export const page = "/<address>"\``));
}
const built = map.questions.filter((question) => !lint.waiting.includes(question.id));
if (lint.waiting.length) say(`not built in this round, no option files yet: ${lint.waiting.join(", ")}`);
/* The slot is in place before anything is photographed: the two local lines around the element the map names. */
{
  const missing = slotProblems({ root: ROOT, slug, questions: built.filter(slotted), kind: slotKindOf(mapAdapter) });
  if (missing.length) fail(missing);
}
const compares = showsToday;
const { explorations, reference, frameOf } = roundFrames({ slug, map, built, options: lint.options, native, capabilities: mapAdapter.capabilities, devices, rel, sticky: stickyOf });
/* Each option's reference pictures from its plan, drawn above its frame on the Exploration tab. */
{
  const directions = readDirections(CANVAS_DIR, slug).directions ?? [];
  const { skipped } = attachReferences({ map, explorations, frameOf, evidenceDir: path.join(CANVAS_DIR, "evidence", slug), directions });
  for (const line of skipped) say(`reference not drawn: ${line}`);
}
/* On a canvas written by hand, every frame names the map's size: the canvas's own size is for its own screens. */
const sized = (group) => (intoHandCanvas ? { ...group, screens: group.screens.map((screen) => (screen.viewport ? screen : { ...screen, viewport })) } : group);
const generatedDir = path.join(CANVAS_DIR, "generated");
mkdirSync(generatedDir, { recursive: true });
writeFileSync(
  path.join(generatedDir, `explore-${slug}.json`),
  `${JSON.stringify({ generatedAt: new Date().toISOString(), title: map.title, note: map.note, viewport, flows: reference.screens.length ? [sized(reference)] : [], explorations: explorations.map(sized) }, null, 2)}\n`,
);

/* The registry every option page renders from, and the route each whole-page option renders at. */
writeOptionRegistry(CANVAS_DIR, { option: mapAdapter.option });
{
  /* The Expo Router screen is React Native's; another phone platform's options are its adapter's. */
  if (native) {
    if (plan.platform === "react-native") nativeOptionRoute({ root: ROOT, skillDir: SKILL_DIR, canvasDir: CANVAS_DIR });
  } else {
    const addressOf = (option) => pageAt(map.questions.find((one) => one.id === option.question), option);
    /* A page designed from nothing (no `today`) gets a local route at its address. */
    const newPages = lint.options.filter((option) => !map.questions.find((one) => one.id === option.question)?.today).map(addressOf);
    const written = optionPages({ root: ROOT, canvasDir: CANVAS_DIR, skillDir: SKILL_DIR, addresses: lint.options.map(addressOf), newPages });
    if (written.problems.length) fail(written.problems);
  }
}

/* The canvas file and its place in the CANVASES record, once; after that the project's own. */
{
  const flows = path.join(CANVAS_DIR, "project", "flows.ts");
  const own = path.join(CANVAS_DIR, "project", "canvases", `${slug}.ts`);
  const constant = `${slug.replace(/-([a-z0-9])/g, (_, letter) => letter.toUpperCase()).replace(/^[a-z]/, (letter) => letter.toUpperCase())}Canvas`;
  const registry = readFileSync(flows, "utf8");
  const named = new RegExp(`^\\s*["']?${slug}["']?\\s*:`, "m").test(registry.slice(registry.indexOf("CANVASES")));
  if (!existsSync(own)) {
    mkdirSync(path.dirname(own), { recursive: true });
    writeFileSync(
      own,
      `import type { CanvasDeclaration, CanvasExploration, CanvasFlow } from "../../core/types";
import generated from "../../generated/explore-${slug}.json";

/** ${GENERATED_CANVAS} Nothing here is written by hand. */
export const ${constant}: CanvasDeclaration = {
  title: generated.title,
  note: generated.note,
  viewport: generated.viewport,
  frameScale: 0.8,
  flows: generated.flows as unknown as CanvasFlow[],
  explorations: generated.explorations as unknown as CanvasExploration[],
};
`,
    );
  }
  if (intoHandCanvas && !readFileSync(own, "utf8").includes(`generated/explore-${slug}.json`)) {
    const joined = joinExploration({ canvasDir: CANVAS_DIR, slug });
    if (joined.problem) fail([joined.problem]);
    say(`added the exploration to the ${slug} canvas, beside its own screens (design-canvas/project/canvases/${slug}.ts)`);
  }
  if (!named) {
    const lines = registry.split("\n");
    const lastImport = lines.reduce((at, line, index) => (/^import\b/.test(line) ? index : at), -1);
    lines.splice(lastImport + 1, 0, `import { ${constant} } from "./canvases/${slug}";`);
    writeFileSync(flows, lines.join("\n").replace(/(export const CANVASES[^{]*\{\n?)/, `$1  ${/-/.test(slug) ? JSON.stringify(slug) : slug}: ${constant},\n`));
    say(`declared the canvas "${slug}" in design-canvas/project/flows.ts`);
  }
}

/* ---- 5. the Design System: never built or photographed here. It is built only when the reviewer asks for it
   (`snap.mjs --system-scope`), so a round never waits on it; one the project already has is only checked (8b). */

/* ---- 6. the app: the running dev server, or a production build on its own port */
/* The adapter's prepare first (build when stale, hot reload, the Metro check, the project's prepare command): every picture, and a
   production build, use what it made. Only a platform whose adapter has one: today's paths have none. */
if (plan.prepare) {
  const prepareAt = Date.now();
  say("preparing the app");
  const prepared = await prepareApp(plan, { root: ROOT, canvasDir: CANVAS_DIR, settings, platform: plan.platform, slug, say });
  timings.push(["preparing the app", Date.now() - prepareAt]);
  if (!prepared.ok) fail([prepared.problem]);
  if (prepared.line) say(prepared.line);
}
let app = { base: null, stop: () => {} };
if (plan.kind === "device") say(`the app runs on its device, as the ${platformName(plan.platform)} adapter drives it`);
else if (native) say(`the app runs in the iOS Simulator (${settings.simulator.linkBase})`);
else if (has("build")) {
  const buildAt = Date.now();
  /* Only a Next app is built with next: another stack builds with its own commands, and one with no server of its own cannot. */
  const production = runPlan(adapter, settings).production;
  if (!production)
    fail([`this app's stack has no production server of its own: write "buildCommand" and "serveCommand" in design-canvas/settings.json, or run the round against the dev server (no --build)`]);
  app = await productionApp({
    root: ROOT,
    canvas: slug,
    port: Number(argOf("port") ?? 3055),
    ...production,
    say,
  });
  timings.push(["build", Date.now() - buildAt]);
  if (app.error) fail([app.error]);
} else {
  const base = appAddress(argOf("url"), settings);
  if (!base) fail([`no app address: write "appUrl" in design-canvas/settings.json, or pass --url, or --build for a production build`]);
  app = { base: base.replace(/\/+$/, ""), stop: () => {} };
}

/* Every option page asked for once, four at a time, so the dev server has compiled them before the first picture. */
if (!native) {
  const warmAt = Date.now();
  /* A Today frame from another app (`today.app`) is opened on that app, every other page on the project's own. */
  const targets = warmTargets([...explorations.flatMap((one) => one.screens), ...reference.screens], app.base, settings.apps ?? {});
  say(`opening ${targets.length} option page(s) once, so they are compiled before the pictures`);
  const queue = [...targets];
  const misses = [];
  await Promise.all(
    Array.from({ length: Math.min(4, queue.length) }, async () => {
      for (let next = queue.shift(); next; next = queue.shift()) {
        const miss = next.base ? await openOnce(next.base, next.route) : `the app "${next.app}" has no address in settings.json "apps"`;
        if (miss) misses.push(next.app && next.base ? `${miss} (on the app "${next.app}", ${next.base})` : miss);
      }
    }),
  );
  timings.push(["compiling the option pages", Date.now() - warmAt]);
  /* A production server that stopped on the way is the reason, with its own last lines. */
  const gone = app.stopped?.();
  if (misses.length) fail([...misses.map((one) => `an option page did not open: ${one}`), ...(gone ? [gone] : [])]);
}

const everything = has("all") || !existsSync(path.join(CANVAS_DIR, "shots", slug, "manifest.json"));
/* `--device` names the phone this run photographs on, in place of the settings' (a foldable held folded on one simulator and
   unfolded on another): the device read below, the capture and the check all use it. */
const named = argOf("device");
const deviceKey = deviceKindOf(settings, plan.platform) === "android" ? "emulator" : "simulator";
const onDevice = named ? { ...settings, [deviceKey]: { ...(settings[deviceKey] ?? {}), device: named } } : settings;
const deviceArgs = native && named ? ["--device", named] : [];
const roundScreens = [...reference.screens, ...explorations.flatMap((one) => one.screens)];
/* The device capture's own rules, read only for a phone app, whose capture they are. */
const { deviceSize, FOLD_NEXT = /(?!)/, foldNext, partNamesOf, phoneDue } = native ? await import("./capture-device.mjs") : {};
/* A phone's pictures are drawn at the device's own size in points, read from the device the capture uses; null when it cannot be
   read (no device running), and then the frame's declared width is the measure, as before. On a foldable it also says how the
   phone is folded now, read on every run that has frames with a fold. */
const deviceNow = native && (!everything || roundScreens.some((frame) => frame.fold)) ? await deviceSize({ settings: onDevice, platform: plan.platform }) : null;
/* The simulator photographs only what changed, as the web capture does (`phoneDue`): a frame with no picture, or whose option files
   or the map changed after its picture, or whose picture is recorded at another width than the device draws. On a foldable, the
   other fold's frames keep their pictures and are owed to the run on the phone folded that way. --all takes every frame again. */
/* `--all` asks for every frame again: the frames of the fold the phone is in now, and on a foldable the other fold's frames on
   the run on the phone folded that way. The time it was asked is kept, so a picture older than it is taken again by that run, and
   is owed until then. */
const retakeFile = path.join(CANVAS_DIR, "rounds", `explore-${slug}.retake.json`);
if (native && has("all")) {
  mkdirSync(path.dirname(retakeFile), { recursive: true });
  writeFileSync(retakeFile, `${JSON.stringify({ at: new Date(started).toISOString() }, null, 2)}\n`);
}
const retakeSince = (() => {
  try {
    return Date.parse(JSON.parse(readFileSync(retakeFile, "utf8")).at) || 0;
  } catch {
    return 0;
  }
})();
/* The component index's files by component name: a capture recorded before its `drew` carried files names the components only. */
const fileOf = native && roundScreens.length > 0 ? ((await partNamesOf({ root: ROOT, canvasDir: CANVAS_DIR, settings }).catch(() => null))?.fileOf ?? null) : null;
const { due: simDue, owed: foldOwed, untraced } = (() => {
  if (!native) return { due: [], owed: [], untraced: [] };
  let shots = [];
  try {
    shots = JSON.parse(readFileSync(path.join(CANVAS_DIR, "shots", slug, "manifest.json"), "utf8")).shots ?? [];
  } catch {
    /* Nothing photographed yet. */
  }
  return phoneDue({ frames: roundScreens, shots, shotsDir: path.join(CANVAS_DIR, "shots", slug), root: ROOT, changedAt: statSync(read.file).mtimeMs, retakeSince, now: deviceNow, everything, viewport, fileOf });
})();
/* The one line for the frames the other fold owes, said as the device capture says it for declared screens. */
const owedLine = foldOwed.length > 0 ? foldNext({ fold: deviceNow.fold, later: foldOwed }) : null;
if (native && simDue.length === 0)
  say(owedLine ? `no frame of the ${deviceNow.fold} phone changed since its pictures. ${owedLine}` : "nothing changed since the last pictures: no frame is photographed again (--all takes every one)");
else if (owedLine) say(`photographing the frames of the ${deviceNow.fold} phone; the others keep their pictures. ${owedLine}`);
/* A frame whose files are not known (no option file, and no record of the components it drew) is retaken by no edit: said once. */
if (untraced.length > 0)
  say(
    `${untraced.length} frame(s) have no record of the files they draw, so a change to those files does not take them again (${untraced.join(", ")}): ` +
      `after changing what they show, run with --only ${untraced.join(",")} or --all`,
  );
/* Every capture run's output, for the notes it released (read again in the closing summary). */
const captureOutputs = [];
/* The round's own frames: its options and their states, its context screens and the Today reference. Every capture below is scoped
   to them (`--within`), so on a canvas the exploration joined, the canvas's grouped screens and flows are never retaken here, and
   their failed frames stay owed to the canvas's own run (round.mjs, snap.mjs). */
const declared = new Set([...explorations.flatMap((one) => one.screens.map((screen) => screen.id)), ...reference.screens.map((screen) => screen.id)]);
/* The frames this round goes on without, with their refusal's own words: an option the check could not judge, then any frame the
   capture refused for a reason that is not the option's code. */
const leftOut = new Map();
const leftOutOptions = [];
/** A check line about a frame or an option this round went on without. */
const aboutLeftOut = (line) =>
  [...leftOut.keys()].some((id) => new RegExp(`(^|[^\\w-])${id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w-])`).test(line)) ||
  leftOutOptions.some((one) => line.startsWith(`${one.question}: option ${one.option} `) || line.includes(`/${one.question}/${one.option}.`));
{
  const frames = roundScreens.map((screen) => ({ id: screen.id, label: screen.label, source: Array.isArray(screen.source) ? screen.source : screen.source ? [screen.source] : [] }));
  for (const line of lintToolFaults) {
    const ids = refusedFrames([line], frames);
    for (const id of ids) if (!leftOut.has(id)) leftOut.set(id, line);
    /* An option the check could not place has no frame yet: it is left out by its question and file name. */
    const named = /\/explore\/[^/\s]+\/([^/\s]+)\/([^/\s:]+)\.\w+/.exec(line);
    if (named) leftOutOptions.push({ question: named[1], option: named[2] });
    if (named && ids.length === 0 && !leftOut.has(`${named[1]}-${named[2]}`)) leftOut.set(`${named[1]}-${named[2]}`, line);
    /* Today's screen the check could not reach is the question's own Today frame too: it opens the same screen with the same steps. */
    const question = /\/explore\/[^/\s]+\/([^/\s]+)\/[^/\s:]+\.\w+/.exec(line)?.[1];
    for (const screen of reference.screens) if (question && screen.id === `${question}-today` && !leftOut.has(screen.id)) leftOut.set(screen.id, line);
  }
  for (const id of leftOut.keys()) declared.delete(id);
  /* Nothing of the exploration left to photograph: the round has nothing to go on with. */
  if (leftOut.size > 0 && !explorations.some((one) => one.screens.some((screen) => declared.has(screen.id)))) fail(lintToolFaults);
}
const within = ["--within", [...declared].join(",")];
/* `--only <ids>`: frames of this round taken again by name, whatever changed (a picture that is wrong while its files are not). */
const namedOnly = (argOf("only") ?? "").split(",").map((one) => one.trim()).filter(Boolean);
{
  const unknown = namedOnly.filter((id) => !declared.has(id));
  if (unknown.length > 0) fail([`--only names frames this round does not have: ${unknown.join(", ")}; its frames: ${[...declared].join(", ")}`]);
}
/* The last checkpoint before the capture; from here on a comment sent meanwhile is taken right after the round. */
await joinLate();
captureBegan(CANVAS_DIR, slug);
/* Frames that failed last time go first, alone (the capture takes them first too, capture-gates.mjs): the round retakes them by
   name before the whole canvas, and stops on them if they still fail, rather than leave a canvas that is half the old round. */
/* So are the frames the last round refused (`round-retake.mjs`), whose files may not have changed (a look's stylesheet, a fault of
   the capture), and the frames named with --only: each is taken again by name, and every other frame only when its files changed. */
if (!native) {
  const failedBefore = readRun(CANVAS_DIR, slug).failed.filter((id) => declared.has(id));
  /* With --all every frame is taken anyway: only the failed ones still go first, alone. */
  const refusedBefore = everything ? [] : readRefused(CANVAS_DIR, slug).filter((id) => declared.has(id));
  const named = everything ? [] : namedOnly;
  const owed = [...new Set([...named, ...failedBefore, ...refusedBefore])];
  const line = retakeLine({ refused: refusedBefore, failed: failedBefore, named });
  if (line) say(line);
  if (owed.length > 0) {
    const retaken = await step(`capturing first the ${owed.length} frame(s) taken again by name`, tool("capture.mjs"), ["--canvas", slug, "--url", app.base, "--no-warm", "--lanes", "4", "--only", owed.join(","), ...within], { must: false });
    captureOutputs.push(retaken.output);
    if (retaken.status !== 0) {
      if (!onlyToolFaults(retaken.output, [CAUSE_PREFIX, DEV_ONLY_PREFIX])) fail([`the frames taken again by name still fail (${owed.join(", ")}); their lines are above`]);
      for (const [id, words] of toolFaultFrames(retaken.output)) leftOut.set(id, words);
    }
  }
}
const capture = native
  ? simDue.length === 0
    ? { status: 0, output: "" }
    : await step(`capturing ${simDue.length} frame(s) ${plan.kind === "device" ? "on the device" : "in the simulator"}`, tool(plan.capture), ["--canvas", slug, "--only", simDue.join(","), ...deviceArgs], { must: false })
  : await step(everything ? "capturing every frame of the exploration" : "capturing the exploration's frames that changed", tool("capture.mjs"), ["--canvas", slug, "--url", app.base, "--no-warm", "--lanes", has("build") ? "8" : "6", ...(everything ? ["--all"] : []), ...within], { must: false });
captureOutputs.push(capture.output);
/* A capture whose every failure is a tool fault delivered the rest: the round goes on without those frames. */
const captureOk = capture.status === 0 || (!native && onlyToolFaults(capture.output, [CAUSE_PREFIX, DEV_ONLY_PREFIX]));
if (!native) for (const [id, words] of toolFaultFrames(capture.output)) leftOut.set(id, words);
for (const id of leftOut.keys()) declared.delete(id);
if (leftOut.size > 0) say(leftOutLine(leftOut));
/* A first visit to an option page can photograph before its pictures arrive (the dev server sizes each image once): the frames
   with images still empty are shot once more, alone. */
if (!native) {
  let shots = [];
  try {
    shots = JSON.parse(readFileSync(path.join(CANVAS_DIR, "shots", slug, "manifest.json"), "utf8")).shots ?? [];
  } catch {
    /* No manifest: the capture's own lines say why. */
  }
  const ours = new Set(explorations.flatMap((one) => one.screens.map((screen) => screen.id)));
  const unloaded = shots.filter((shot) => ours.has(shot.screenId) && (shot.images?.empty ?? 0) > 0).map((shot) => shot.screenId);
  if (unloaded.length > 0)
    captureOutputs.push(
      (await step(`capturing again the ${unloaded.length} frame(s) whose pictures had not arrived`, tool("capture.mjs"), ["--canvas", slug, "--url", app.base, "--no-warm", "--lanes", "4", "--only", unloaded.join(","), ...within], { must: false })).output,
    );
}
/* ---- 7. the preflight */
/* Scoped to the round's own frames, as its check is: a claim of another frame of the canvas is a note here, and that frame's own
   check (`check-canvas.mjs --canvas <slug>`) judges it. The declaration's own rules still read the whole canvas. */
const preflight = await step("checking the declaration", tool("preflight.mjs"), ["--canvas", slug, "--only", [...declared].join(",")], { must: false });

/* ---- 8. serve */
const served = await step("serving the canvas", tool("serve.mjs"), []);
const link = (served.output.match(/https?:\/\/\S+\/design-canvas\S*/) ?? [null])[0];

/* ---- 8b. a Design System the project already has, checked through the canvas server just started, and only when its
   pictures changed since a passing check (`passedSystemCheck`), so a round whose Design System did not move pays nothing. None
   without one, and none while it is on hold. */
let systemCheck = null;
if (plan.system && !systemLater(CANVAS_DIR) && systemBuiltAt(CANVAS_DIR)) {
  systemCheck = passedSystemCheck(CANVAS_DIR);
  if (!systemCheck) {
    const ran = await step("checking the Design System canvas", tool("check-canvas.mjs"), ["--canvas", "design-system"], { must: false });
    systemCheck = recordSystemCheck(CANVAS_DIR, { ...ran, builtAt: systemBuiltAt(CANVAS_DIR) });
  }
}

/* ---- 9b. the options' pages read, on a web app whose option check reads no page (React, Vue, Svelte, Next): today's screen and
   each option's first state opened on the running app, and judged as a plain app's options are judged before their capture: the
   structure, the visual world for the exploration's kind, and the faults (visual-world.mjs). */
const pageLines = [];
if (!native && app.base && captureOk && !lint.options.some((option) => option.world)) {
  const { judgeOptions, todayPart } = await import("./visual-world.mjs");
  const frames = [];
  const asked = [];
  for (const question of built) {
    if (!question.today) continue;
    const first = question.states?.[0]?.id;
    const mine = lint.options.filter((option) => option.question === question.id);
    const shot = (option) => explorations.flatMap((one) => one.screens).find((screen) => screen.id === `${question.id}-${option.id}`);
    frames.push({ id: `${question.id}::today`, route: question.today.route, steps: question.today.steps ?? [], device: question.device, viewport: questionViewport(question, devices) ?? viewport, mark: null });
    for (const option of mine) {
      const screen = shot(option);
      if (screen) frames.push({ id: `${question.id}::${option.id}`, route: screen.route, steps: screen.steps ?? [], device: screen.device, viewport: screen.viewport ?? viewport, mark: `${slug}/${question.id}/${option.id}:${first}` });
    }
    asked.push({ question, options: mine });
  }
  const at = Date.now();
  say(`reading the options' pages (${frames.length})`);
  /* In a process of its own, so what its browser guard held is said there and this round's last line stays its verdict. */
  const io = path.join(CANVAS_DIR, "rounds", slug, "page-reads");
  mkdirSync(io, { recursive: true });
  writeFileSync(path.join(io, "in.json"), JSON.stringify({ base: app.base, frames, settings, root: ROOT, canvasDir: CANVAS_DIR, slug }));
  /* visual-world.mjs is imported, not run as the entry module: its reader loads modules that import it back (explore-map.mjs,
     option-lint.mjs), and an entry module awaiting at its top level inside that cycle never settles. */
  /* The guards get the project's own lists first, as every capture's do (`loadSettings`): an app that checks its saved session with
     a POST listed in `allowWrites` would otherwise show its login page to the reader. */
  const toolUrl = (name) => pathToFileURL(path.join(path.dirname(fileURLToPath(import.meta.url)), name)).href;
  const readerCode =
    `import { readFileSync, writeFileSync } from "node:fs"; const [input, output] = process.argv.slice(-2); const args = JSON.parse(readFileSync(input, "utf8")); ` +
    `const { loadSettings } = await import(${JSON.stringify(toolUrl("project-settings.mjs"))}); loadSettings(args.canvasDir, "explore-round"); ` +
    `const { readFrames } = await import(${JSON.stringify(toolUrl("visual-world.mjs"))}); writeFileSync(output, JSON.stringify(await readFrames(args))); process.exit(0);`;
  const reader = spawnSync(process.execPath, ["--input-type=module", "-e", readerCode, path.join(io, "in.json"), path.join(io, "out.json")], { cwd: ROOT, encoding: "utf8", timeout: 600_000 });
  for (const line of `${reader.stdout ?? ""}`.split("\n").filter(Boolean)) say(line);
  let reads = {};
  try {
    reads = JSON.parse(readFileSync(path.join(io, "out.json"), "utf8"));
  } catch {
    pageLines.push(`the options' pages could not be read: ${String(reader.stderr || reader.error?.message || `exit ${reader.status}`).trim().split("\n").at(-1)}`);
  }
  timings.push(["reading the options' pages", Date.now() - at]);
  for (const { question, options } of asked) {
    const today = reads[`${question.id}::today`];
    if (!today || today.problem) {
      pageLines.push(`${question.surface || question.id}: today's screen could not be read: ${today?.problem ?? "no page"}`);
      continue;
    }
    const judged = options
      .map((option) => ({ option, read: reads[`${question.id}::${option.id}`] }))
      .filter(({ option, read }) => {
        if (read && !read.problem) return true;
        pageLines.push(`${rel(option.file)}: its page could not be read: ${read?.problem ?? "no page"}`);
        return false;
      });
    if (judged.length === 0) continue;
    /* The part an option takes: the whole page for a whole-page option or one that covers most of it, else its slot. */
    const covered = (read) => read.blocks.filter((block) => block.region).length / Math.max(1, read.blocks.length);
    const whole = judged.every(({ read }) => covered(read) >= 0.75);
    const result = await judgeOptions({
      screen: question.surface || question.id,
      kind: KIND.kind,
      whole,
      today: { blocks: whole ? today.blocks : todayPart(today, judged[0].read), read: today },
      options: judged.map(({ option, read }) => ({ n: Number(/^\d+/.exec(option.id)?.[0] ?? 0), label: option.fields?.label || option.id, file: option.file, blocks: read.blocks.filter((block) => whole || block.region), read })),
      rel,
    });
    for (const one of result.scores)
      if (one.measure === "structure") say(`${question.id}/option ${one.n} (${one.label}) against ${one.with}: ${Math.round(one.share * 100)}% drawn alike${whole ? "" : " in its part"}${typeof one.marks === "number" ? `, ${Math.round(one.marks * 100)}% of its wordless drawing (pictures, dots, controls) as today` : ""}`);
      else if (one.same) say(`${question.id}/option ${one.n} (${one.label}) against ${one.with}: ${one.same.length ? `shares ${one.same.join(", ")}` : "shares nothing of its visual world"}`);
    pageLines.push(...result.problems);
  }
}
/* ---- 9b'. the rule for a fault of the check: an option its page check refuses again by the same rule, though its file changed
   since (one fix in its code did not clear it), is left out of this round as the capture's tool faults are, and the round goes on
   (explore-refusals.mjs). Its frames keep the pictures this round took; the closing line names it for the hand-over. */
if (!native && app.base && captureOk) {
  const { fileHash, readPageRefusals, splitRepeated, writePageRefusals } = await import("./explore-refusals.mjs");
  const files = Object.fromEntries(lint.options.filter((option) => option.file).map((option) => [rel(option.file), fileHash(option.file)]));
  const { kept, repeated, record } = splitRepeated({ lines: pageLines, files, last: readPageRefusals(CANVAS_DIR, slug) });
  writePageRefusals(CANVAS_DIR, slug, record);
  if (repeated.length > 0) {
    const roundOwn = [...reference.screens, ...explorations.flatMap((one) => one.screens)].map((screen) => ({ id: screen.id, label: screen.label, source: Array.isArray(screen.source) ? screen.source : screen.source ? [screen.source] : [] }));
    for (const { file, line } of repeated) {
      const words = `the check refused it again after a change to its code, so it could not judge it: ${line.slice(file.length + 2)}`;
      for (const id of refusedFrames([line], roundOwn)) if (!reference.screens.some((screen) => screen.id === id)) leftOut.set(id, words);
      const named = /\/explore\/[^/\s]+\/([^/\s]+)\/([^/\s:]+)\.\w+$/.exec(file);
      if (named) {
        leftOutOptions.push({ question: named[1], option: named[2] });
        const own = `${named[1]}-${named[2]}`;
        for (const screen of explorations.flatMap((one) => one.screens)) if (screen.id === own || screen.id.startsWith(`${own}-`)) leftOut.set(screen.id, words);
      }
    }
    for (const id of leftOut.keys()) declared.delete(id);
    /* Nothing of the exploration left to show: the round fails on its lines as before. */
    if (explorations.some((one) => one.screens.some((screen) => declared.has(screen.id)))) {
      pageLines.splice(0, pageLines.length, ...kept);
      say(leftOutLine(leftOut));
    }
  }
}
/* ---- 9d. every frame shows its whole page: the capture recorded how tall each page is (`pageH`), and a picture shorter than its
   page, on a question that did not ask for the first screen only, fails the round with one line per frame. */
if (!native && captureOk) {
  let shots = [];
  try {
    shots = JSON.parse(readFileSync(path.join(CANVAS_DIR, "shots", slug, "manifest.json"), "utf8")).shots ?? [];
  } catch {
    /* No manifest: the capture's own lines say why. */
  }
  pageLines.push(...cutPageLines({ explorations, reference, built, shots: shots.filter((shot) => declared.has(shot.screenId)) }));
}

/* ---- 8c. drain, only after a capture that delivered, and before the oracle, which fails on a recaptured note never marked worked */
let drained = null;
/* The notes that wait for a look at their new pictures (`splitForLook`): marked by the agent after opening them. */
let look = null;
/* A round its options' pages or its preflight already failed reaches no reviewer: their page keeps the last passed round, so
   nothing is marked worked on pictures it will not show. The next round that passes marks them. */
const failedBeforeDrain = preflight.status !== 0 || pageLines.length > 0;
if (drainIds.length > 0) {
  if (!captureOk) say(`not marking ${drainIds.join(", ")} worked: the capture reported problems, so the work is not on the canvas yet`);
  else if (failedBeforeDrain) say(`not marking ${drainIds.join(", ")} worked: this round fails on the lines at the end, so the reviewer's page keeps the last passed round; the round that passes marks them`);
  else {
    look = await splitForLook({ root: ROOT, canvasDir: CANVAS_DIR, slug, ids: drainIds, shownOn: parseShownOn(shownOnArg) });
    if (look.waiting.length > 0) say(`${look.waiting.join(", ")} wait for a look at their new pictures: the last line says what to open and how to mark them`);
    if (look.now.length > 0)
      drained = await step("marking the worked comments", tool("drain.mjs"), ["--canvas", slug, `--${IN_ROUND}`, "--ids", look.now.join(","), ...(look.shownNow ? ["--shown-on", look.shownNow] : [])], { must: false });
  }
} else if (captureOk) {
  /* The oracle fails on exactly this pair (recaptured, never marked worked), so it is said before it costs a check. */
  try {
    const undrained = undrainedIn(carried(JSON.parse(readFileSync(commentsFileFor(CANVAS_DIR, slug) ?? "", "utf8")).comments).filter((one) => !asking(one)));
    if (undrained.length > 0)
      say(`${undrained.length} comment(s) sit on a recaptured frame and are not marked worked (${undrained.join(", ")}): the check will fail on them. Run again with --drain ${undrained.join(",")} --shown-on <id>:<frame> if you worked them.`);
  } catch {
    /* No review file, or an unreadable one: the oracle's to report. */
  }
}

/* ---- 9. the oracle, while the app still runs: a phone's screens open in the simulator, so there its Open pass waits */
/* Notes waiting for a look are not marked yet, and the check would fail on exactly them: it runs after they are marked. */
const waiting = Boolean(look?.waiting.length);
const check = waiting
  ? { status: 0, output: "" }
  : await step("checking the canvas", tool("check-canvas.mjs"), ["--canvas", slug, ...(app.base ? ["--url", app.base] : []), ...(plan.openLater ? ["--live-later"] : []), ...deviceArgs, "--within", [...declared].join(",")], { must: false });
/* The check's verdict line: its last `PASS` or `FAIL` line, whatever it printed after it. */
const checkVerdict = waiting ? "not run yet" : (check.output.split("\n").map((line) => line.trim()).findLast((line) => /^(PASS|FAIL)\b/.test(line)) ?? `exit ${check.status}`);
/* Every failure the check names, under its "FAILURE(S):" heading. */
const checkFailures = (() => {
  const out = check.output.split("\n");
  const from = out.findIndex((line) => /^\d+ FAILURE\(S\):/.test(line.trim()));
  return from === -1 ? [] : out.slice(from + 1).filter((line) => /^\s+- /.test(line)).map((line) => line.trim().replace(/^- /, ""));
})();
/* Frames owed to the other fold are not failures: a check whose every failure is such a line passed all the rest. */
const checkOwesFolds = check.status !== 0 && checkFailures.length > 0 && checkFailures.every((line) => FOLD_NEXT.test(line));
/* A check whose every other failure is about the frames this round went on without passed the rest. */
const checkOnlyLeftOut = check.status !== 0 && leftOut.size > 0 && checkFailures.length > 0 && checkFailures.some((line) => aboutLeftOut(line)) && checkFailures.every((line) => FOLD_NEXT.test(line) || aboutLeftOut(line));
const owed = owedLine ?? (checkOwesFolds ? checkFailures.join("; ") : null);

/* ---- 9c. the craft check (craft-check.mjs) on every option's first-state frame, opened as the capture opened it and measured as
   drawn, under --quality. Its lines never fail the round: what it leaves open per frame (`left`) is listed per option in the
   hand-over, and its notes are said. A round whose canvas check passes ends on the canvas. In a process of its own, as the page
   reading is. */
/** What the craft check left open, by option frame id, for the hand-over. */
const craftLeft = new Map();
if (!native && app.base && captureOk) {
  const { craftLinesOf } = await import("./craft-check.mjs");
  const frames = explorations
    .flatMap((one) => one.screens)
    .filter((screen) => !screen.context && !screen.under && typeof screen.route === "string" && !leftOut.has(screen.id))
    .map((screen) => ({ id: screen.id, label: screen.label, route: screen.route, steps: screen.steps ?? [], viewport: screen.viewport ?? viewport, device: screen.device }));
  if (frames.length > 0) {
    const at = Date.now();
    const io = path.join(CANVAS_DIR, "rounds", slug, "craft");
    mkdirSync(io, { recursive: true });
    /* A frame whose picture is the one the last craft check measured, under the same directions and map, keeps that result. */
    const { craftKey, readKept, splitKept, writeKept } = await import("./explore-craft-kept.mjs");
    let shotsNow = [];
    try {
      shotsNow = JSON.parse(readFileSync(path.join(CANVAS_DIR, "shots", slug, "manifest.json"), "utf8")).shots ?? [];
    } catch {
      /* No manifest: every frame is measured. */
    }
    const key = craftKey(path.join(CANVAS_DIR, "project", "explore", slug));
    const { measure, reused } = splitKept({ frames, shots: shotsNow, kept: readKept(io), key });
    say(`the craft check on the options' frames (${measure.length}${Object.keys(reused).length ? `; ${Object.keys(reused).length} unchanged since the last check keep its result` : ""})`);
    let results = measure.length ? null : {};
    let craft = null;
    if (measure.length) {
      writeFileSync(path.join(io, "in.json"), JSON.stringify({ base: app.base, frames: measure, settings, root: ROOT, canvasDir: CANVAS_DIR, slug, runtime: true }));
      rmSync(path.join(io, "out.json"), { force: true });
      craft = spawnSync(process.execPath, [tool("craft-check.mjs"), "--frames", path.join(io, "in.json"), path.join(io, "out.json"), "--project", ROOT, "--quality"], { cwd: ROOT, encoding: "utf8", timeout: 600_000 });
      try {
        results = JSON.parse(readFileSync(path.join(io, "out.json"), "utf8"));
      } catch {
        pageLines.push(`the craft check could not run: ${String(craft.stderr || craft.error?.message || `exit ${craft.status}`).trim().split("\n").at(-1)}`);
      }
    }
    if (results) {
      results = { ...reused, ...results };
      writeKept(io, { key, shots: shotsNow, results });
      const { notes } = craftLinesOf(frames, results, { canvasDir: CANVAS_DIR, slug });
      for (const line of notes) say(`craft note: ${line}`);
      for (const frame of frames) {
        const { left } = craftLinesOf([frame], results, { canvasDir: CANVAS_DIR, slug });
        if (left?.length) craftLeft.set(frame.id, left);
      }
    }
    timings.push(["the craft check", Date.now() - at]);
  }
}
app.stop();

/**
 * One sheet per screen of the round: today's picture (the canvas's frame of today's route and steps on the question's device, or the
 * round's own Today frame) beside each option's first-state picture. Returns the round state `seenProblems` reads, or null when
 * nothing was photographed.
 */
async function writeSheets() {
  if (!captureOk) return null;
  let shots = [];
  try {
    shots = JSON.parse(readFileSync(path.join(CANVAS_DIR, "shots", slug, "manifest.json"), "utf8")).shots ?? [];
  } catch {
    return null;
  }
  const byId = new Map(shots.map((shot) => [shot.screenId, shot]));
  let declaredScreens = [];
  try {
    const generated = JSON.parse(readFileSync(path.join(CANVAS_DIR, "generated", `${slug}.json`), "utf8"));
    declaredScreens = (generated.flows ?? []).flatMap((flow) => flow.screens ?? []);
  } catch {
    declaredScreens = [];
  }
  const same = (a, b) => JSON.stringify((a ?? []).filter((step) => !("waitText" in step))) === JSON.stringify((b ?? []).filter((step) => !("waitText" in step)));
  const dir = path.join(CANVAS_DIR, "rounds", slug, "sheets");
  mkdirSync(dir, { recursive: true });
  const { chromium } = await import("playwright");
  const { buildScreenSheet } = await import("./contact-sheet.mjs");
  const { createHash } = await import("node:crypto");
  const state = { sheetsAt: 0, sheets: [], options: [] };
  for (const question of built) {
    const first = question.states?.[0]?.id;
    const mine = lint.options.filter((option) => option.question === question.id);
    /* The round's own Today frame first, the one every option's switch flips to (shared by questions of one surface). */
    const original = explorations.find((one) => (one.question ?? one.id) === question.id && one.original)?.original;
    const todayShot =
      (original ? byId.get(original) : null) ??
      byId.get(`${question.id}-today`) ??
      byId.get(declaredScreens.find((screen) => (screen.route ?? screen.url) === question.today?.route && same(screen.steps, question.today?.steps) && (screen.device ?? null) === (question.device ?? null))?.id);
    const cells = [{ label: "Today", src: todayShot ? path.join(CANVAS_DIR, "shots", slug, todayShot.file) : null, w: todayShot?.w, h: todayShot?.h }];
    for (const option of mine) {
      const shot = byId.get(`${question.id}-${option.id}`) ?? byId.get(`${question.id}-${option.id}-${first}`);
      const file = shot ? path.join(CANVAS_DIR, "shots", slug, shot.file) : null;
      cells.push({ label: `${option.fields?.label ?? option.id}`, src: file, w: shot?.w, h: shot?.h });
      const picture = file && existsSync(file) ? createHash("sha1").update(readFileSync(file)).digest("hex").slice(0, 16) : null;
      state.options.push({ key: `${question.id}/${option.id}`, screen: question.surface || question.id, label: `${Number(/^\d+/.exec(option.id)?.[0] ?? 0)} (${option.fields?.label ?? option.id})`, picture });
    }
    const sheet = path.join(dir, `${question.id}.png`);
    try {
      await buildScreenSheet({ chromium, file: sheet, title: `${question.surface || question.id}: today and ${mine.length} option(s)`, note: KIND.line, cells });
      state.sheets.push(path.relative(ROOT, sheet));
    } catch (error) {
      say(`the sheet of ${question.id} could not be drawn: ${String(error?.message ?? error).split("\n")[0]}`);
    }
  }
  state.sheetsAt = Date.now();
  return state.sheets.length ? state : null;
}

/* ---- the hand-over */
let manifest = { shots: [] };
try {
  manifest = JSON.parse(readFileSync(path.join(CANVAS_DIR, "shots", slug, "manifest.json"), "utf8"));
} catch {
  /* No manifest: the capture's own lines say why. */
}
const dropped = removedControls({ explorations, shots: manifest.shots });
console.log(`\n${"-".repeat(72)}`);
for (const [name, ms] of timings) console.log(`  ${name.padEnd(46)} ${(ms / 1000).toFixed(0)}s`);
console.log(`  ${"total".padEnd(46)} ${since()}`);
/* The address the reviewer opens: the canvas on its Exploration tab, at this round's first question section. */
/* A later part of an exploration built in parts lands on the pages it added, not on the main page drawn before. */
const freshPages = Array.isArray(map?.newPages) && map.newPages.length ? new Set(map.newPages) : null;
const linkedExplorations = freshPages && explorations.some((one) => freshPages.has(one.id)) ? explorations.filter((one) => freshPages.has(one.id)) : explorations;
const roundHash = link ? await roundAnchor({ canvasDir: CANVAS_DIR, slug, screenIds: linkedExplorations.flatMap((one) => one.screens.map((screen) => screen.id)) }) : null;
const address = link ? canvasAt(link, slug, roundHash) : null;
/* A canvas none of whose rounds passed is not on the reviewer's page, so it has no link to give yet (passed-state.mjs). */
if (waitingCanvases(CANVAS_DIR, [slug]).length) console.log(`\nthe canvas: ${slug} is not shown to the reviewer until a round of it passes, so there is no link yet`);
else console.log(`\nthe canvas: ${address ?? "(serve.mjs printed no link: run it again)"}`);
console.log(`\nper option, what the reviewer reads in the hand-over:`);
for (const option of lint.options) {
  const id = `${option.question}-${option.id}`;
  /* Today's frame is the surface in its first state, so it is held against each option's first frame only. */
  const gone = dropped.filter((one) => one.frame === id && Array.isArray(one.removed)).flatMap((one) => one.removed);
  console.log(`  ${option.question} / ${option.fields.label}`);
  console.log(`    new copy: ${option.newCopy.length ? option.newCopy.map((one) => `"${one}"`).join(", ") : "none"}`);
  if (compares(map.questions.find((one) => one.id === option.question)))
    console.log(`    no longer shows of the original screen: ${gone.length ? [...new Set(gone)].map((one) => `"${one}"`).join(", ") : "nothing"}`);
  const left = craftLeft.get(id) ?? [];
  if (left.length) console.log(`    the craft check left open: ${left.join("; ")}`);
}
const problems = [
  /* A capture that stopped on one cause says it, and when the page works only in development, in lines of their own. */
  ...(captureOk ? [] : capture.output.split("\n").filter((line) => line.trim().startsWith(CAUSE_PREFIX) || line.trim().startsWith(DEV_ONLY_PREFIX))),
  ...(captureOk ? [] : capture.output.split("\n").filter((line) => /^FAIL|^- /.test(line.trim())).slice(0, 20)),
  ...(preflight.status === 0 ? [] : preflightFixLines(preflight.output).slice(0, 20)),
  ...(drained && drained.status !== 0 ? drained.output.split("\n").filter((line) => /^\s+c\d+: |^not in the file|^drained \d+ of/.test(line)).map((line) => `from the drain: ${line.trim()}`) : []),
  ...(drainIds.length > 0 && !captureOk ? [`not marked worked, the capture failed: ${drainIds.join(", ")}`] : []),
  ...(systemCheck && !systemCheck.ok ? systemCheck.failures.map((line) => `from the Design System check: ${line}`) : []),
  /* Every failure the check names, but the frames owed to the other fold, which the last line names. */
  ...checkFailures.filter((line) => !FOLD_NEXT.test(line) && !aboutLeftOut(line)).map((line) => `from the check: ${line}`),
  ...pageLines,
];
if (problems.length) {
  console.log(`\n${problems.length} line(s) to fix before the hand-over:`);
  for (const one of problems) console.log(`  ${one.trim()}`);
}
/* Notes released with a removed question are printed by the capture (`planSummary` in comment-integrity.mjs) among many lines, so
   they are repeated here, at the end, where the hand-over is written from. */
const { released: releasedLines, kept: keptLines } = closingNoteLines(captureOutputs);
if (releasedLines.length) {
  console.log(`\nnotes that left with a removed question: tell the reviewer about each in the hand-over:`);
  for (const one of releasedLines) console.log(`  ${one}`);
}
/* Sent notes on a removed question or frame stay for the reviewer: said here too, with how to close one the reviewer asked to remove. */
if (keptLines.length) {
  console.log(`\nsent notes that stayed though their screens were removed:`);
  for (const one of keptLines) console.log(`  ${one}`);
}
console.log(`\nnext round: change the option files, then ${toolCommand("snap.mjs")} --explore ${slug}, with --drain <ids> --shown-on <id>:<frame> for the comments it works`);
/* What this round took, and against which server, read by `measuredLine` in explore-map.mjs. */
recordRoundTime(CANVAS_DIR, slug, {
  frames: explorations.reduce((sum, one) => sum + one.screens.length, 0) + reference.screens.length,
  seconds: (Date.now() - started) / 1000,
  phases: Object.fromEntries(timings.map(([name, ms]) => [name, Math.round(ms / 100) / 10])),
  mode: server.mode,
});
/* The check proved the exploration's own frames (`--within`); on a canvas the exploration joined, its other screens are not
   rechecked here, and the last line says so with the command that checks them. */
const othersUnchecked = intoHandCanvas && !waiting ? `; the canvas's other screens were not rechecked in this run: ${toolCommand("check-canvas.mjs")} --canvas ${slug} checks them` : "";
const failed = !captureOk || preflight.status !== 0 || (check.status !== 0 && !checkOwesFolds && !checkOnlyLeftOut) || Boolean(drained && drained.status !== 0) || Boolean(systemCheck && !systemCheck.ok) || pageLines.length > 0;
/* A failed round leaves its record, so the reviewer's page, a drain by hand, a check and the waiter all know the files on disk are
   not a passed round (passed-state.mjs); a round that does not fail clears it. */
if (failed) markRoundFailed(CANVAS_DIR, slug, problems);
else clearRoundFailed(CANVAS_DIR, slug);
/* The frames this round refused, taken again by name in the next round whether or not their files change (`round-retake.mjs`). */
if (!native) {
  const roundOwn = [...reference.screens, ...explorations.flatMap((one) => one.screens)].map((screen) => ({ id: screen.id, label: screen.label, source: Array.isArray(screen.source) ? screen.source : screen.source ? [screen.source] : [] }));
  const refusedNow = [...new Set([...(failed ? refusedFrames(problems, roundOwn) : []), ...leftOut.keys()])];
  writeRefused(CANVAS_DIR, slug, refusedNow);
  if (refusedNow.length > 0) console.log(`\nthe next round takes again by name the ${refusedNow.length} frame(s) refused here (${refusedNow.join(", ")}), and other frames only when their files change`);
}
/* ---- 10. the sheets: per screen, today beside every option at one scale; the round is ready once what a person sees first and how
   each structure differs from today is written from them (`seenProblems` in explore-map.mjs, `--seen`). */
const sheetState = await writeSheets();
const unseen = !failed && !waiting && !owed && sheetState ? seenProblems({ canvasDir: CANVAS_DIR, slug, state: sheetState }).problems : [];
if (sheetState) {
  sheetState.passed = !failed && !owed && !waiting;
  sheetState.check = checkVerdict;
  /* Where this round's link lands, kept for the step that finishes the round once its sheets are looked at. */
  sheetState.hash = roundHash ?? null;
  writeFileSync(roundStateFile(CANVAS_DIR, slug), `${JSON.stringify(sheetState, null, 2)}\n`);
  console.log(`\nthe sheets, one per screen, today beside every option: ${sheetState.sheets.join(", ")}`);
}
{
  /* The time since the exploration's --start, beside its budget: information only. */
  const { clockLine } = await import("./explore-go.mjs");
  const clock = clockLine({ canvasDir: CANVAS_DIR, slug });
  if (clock) console.log(`\n${clock}`);
}
/* Said whatever the round's end, so the frames it went on without reach the reviewer. */
if (leftOut.size > 0) console.log(`\n${leftOutLine(leftOut)}`);
if (unseen.length) {
  console.log(`\nwhat you saw is not written yet:`);
  for (const one of unseen) console.log(`  - ${one}`);
  console.log(
    `ROUND CAPTURED: look at ${sheetState.sheets.join(", ")} with the Read tool, write ${path.relative(ROOT, seenFile(CANVAS_DIR, slug))} ` +
      `(for each option, what a person sees first and how its structure differs from today), then run ${toolCommand("explore-map.mjs")} --canvas ${slug} --seen`,
  );
  process.exit(3);
}
if (!failed && !waiting && !owed && sheetState) acceptSeen({ canvasDir: CANVAS_DIR, slug, state: sheetState, map });
if (!failed && waiting)
  console.log(
    `ROUND CAPTURED: open ${whatToOpen({ root: ROOT, canvasDir: CANVAS_DIR, slug, pictures: look.pictures })} with the Read tool, then mark ` +
      `the notes worked with ${toolCommand("drain.mjs")} --canvas ${slug} --ids ${look.waiting.join(",")}${look.shownWaiting ? ` --shown-on ${look.shownWaiting}` : ""} ` +
      `and check with ${toolCommand("check-canvas.mjs")} --canvas ${slug}${plan.openLater ? " --live-later" : ""}${deviceArgs.length ? ` ${deviceArgs.join(" ")}` : ""} ${within.join(" ")}${look.reinstall ? `. ${look.reinstall}` : ""}` +
      `${owed ? `. Then: ${owed}` : ""}`,
  );
/* One fold photographed and the other owed: not done, and nothing failed. */
else if (!failed && owed) console.log(`ROUND CAPTURED: ${owed} (check: ${checkOwesFolds ? "every other frame passed" : checkVerdict}${othersUnchecked})`);
else {
  /* Only a round ready for review reaches the reviewer's canvas, all of it at once, before the work ends. */
  if (!failed) for (const line of await passRound({ canvasDir: CANVAS_DIR, slugs: [slug] })) console.log(line);
  /* A round ready for review hands over the comments sent once its capture began, and the next work begins with them. */
  const handed = failed ? null : await lateCheckpoint({ canvasDir: CANVAS_DIR, slug, mode: "after", fresh: true });
  if (handed?.error) say(`comments were sent during this round, but their prompt cannot be built (${handed.error}): the waiter takes them`);
  if (handed?.text) console.log(`\n${handed.text}\n`);
  if (!failed) {
    /* The one link the hand-over gives, and the one the mod's Open goes to for this round. */
    try {
      mkdirSync(path.dirname(roundLinkFile(CANVAS_DIR, slug)), { recursive: true });
      /* A part of an exploration built in parts names its place and the pages it drew, so the mod's row offers it while the next part builds. */
      const stage = partOf(map);
      writeFileSync(roundLinkFile(CANVAS_DIR, slug), `${JSON.stringify({ at: new Date().toISOString(), hash: roundHash, ...(stage ? { part: stage.part, of: stage.of, pages: (map.questions ?? []).map((one) => one.id) } : {}) })}\n`);
    } catch {
      /* Open then goes to the canvas itself. */
    }
    if (address) console.log(`the link to hand over (the Exploration tab, at this round's question): ${address}`);
  }
  /* A failed round still names the frames the other fold owes, so the run on the other phone is not forgotten once the cause is fixed. */
  /* What the reviewer sees after a failed round, and how this round's work and notes reach them. */
  if (failed) {
    const marked = drained && drained.status === 0 ? (look?.now ?? []) : [];
    const notes = [...new Set([...drainIds, ...(look?.waiting ?? [])])].filter((id) => !marked.includes(id));
    console.log(
      `\n${failedRoundPageLine(CANVAS_DIR, slug)}` +
        (notes.length ? ` ${notes.join(", ")} stay sent and unmarked: never mark them by hand now (drain.mjs refuses); run the next round with --drain ${notes.join(",")} --shown-on <id>:<frame>, and it marks them once it delivers.` : "") +
        (marked.length ? ` ${marked.join(", ")} were marked before the check failed: the reviewer's page shows them as sent until a round passes.` : ""),
    );
  }
  console.log(`${failed ? "ROUND FAIL" : "ROUND READY FOR REVIEW"} (check: ${checkOnlyLeftOut ? "every frame passed but the ones left out" : checkVerdict}${othersUnchecked})${failed && owed ? `. Once fixed: ${owed}` : ""}`);
}
process.exit(failed ? 1 : waiting || owed ? 3 : 0);
