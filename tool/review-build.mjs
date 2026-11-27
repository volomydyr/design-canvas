#!/usr/bin/env node
/**
 * design-canvas — a canvas the team can comment on, as one claude.ai page.
 *
 *   node <skill>/tool/review-build.mjs --canvas <slug> [--view explorations|flows|kinds] [--live <review.json read from the live page just now>] [--as-is]
 *
 * The canvas lives on one machine and its comments land in a local file, so nobody else can open it. This turns one view of one
 * canvas into one static page that the Artifact tool publishes, with no tabs: its explorations (every direction frame in its
 * section), its User Flows, or its Grouped Screens, drawn as the canvas draws it (the core's own layout; the same section panels,
 * titles, numbered captions, frames, arrows and press labels, at the same sizes, and the switch to the original under every frame), with pan,
 * zoom and search, and comments people draw as a box on a screen and save into the page itself (`review.json`, beside it). Read
 * them back with review-comments.mjs, naming the page.
 *
 * One view, one page. `--view` names it: `explorations` (the default for a canvas that has them), `flows` or `kinds`; a canvas
 * without explorations has two views to choose from, so it is named. Each view is its own page, with its own name, folder,
 * settings, address and comments (`pageName`): the explorations page is `<slug>`, and the others are `<slug>--flows` and
 * `<slug>--kinds`.
 *
 * The page is review/page.html, filled and never rewritten: this script only fills its blanks (the canvas's title, the page's
 * name, the page owner's name and the data), so every share page looks the same.
 *
 * What it reads: the declaration (`project/flows.ts`, bundled the way dump-screens.mjs bundles it) and the captures
 * (`shots/<slug>/manifest.json`), after the canvas's out-of-date frames are captured against the dev server (`refreshCanvas` in
 * recapture.mjs): a share never shows an older picture than the code. A frame on the page that cannot be refreshed stops the
 * build. `--as-is` skips that and shares the pictures the canvas holds now, as they are. Nothing else is written to the canvas.
 * Optional share settings, per page, in `review/<page>.json`:
 *   { "owner": "the design lead",                         // "Ask <owner> for editor access"; default "the owner"
 *     "include": ["<section id>", ...],                    // the sections shown; default every one: an exploration's id,
 *                                                          // flows-<flow id>, kinds-<kind>
 *     "title": "...",                                      // the page's title; default the canvas's title
 *     "sections": { "<exploration id>": { "title": "..." } },  // a section's heading; default: its surface, as on the canvas
 *     "url": "https://..." }                               // the published page, recorded after the first publish
 *
 * Section links. Each heading (an exploration's, a flow's, a kind's) carries a button that copies `<url>#<anchor>`; opening that link fits the section. The page
 * runs in a sandboxed frame and cannot read its own address, so the address is the recorded `url`, baked in here. Until a
 * `url` is recorded the buttons are left out, and the build says so.
 *
 * What it writes, all under `review/<page>/` (gitignored): `index.html`, `shots/<screen>.webp`, `review.json` (created
 * empty once; after that only ever replaced by a copy read off the live page, because it holds the team's comments),
 * `snapshots/` (every distinct copy of the team's comments this project has seen), `proof/` (the two screenshots below), and
 * `publish.json`, the exact Artifact call.
 *
 * Seen before it is published. A page built from data can still draw the wrong thing, so the built page is opened in a headless browser from the canvas's own server (`/design-canvas/<page>/share/`), beside its canvas,
 * and each is screenshotted (`share-proof.mjs`). `publish.json` is written only when both screenshots exist and the page draws
 * every section, frame and arrow of its data with every picture decoded; until then there is no publish call and the run
 * exits 1. The run prints both screenshot paths and the page's served address. Read the two screenshots before publishing.
 *
 * The live page first. Publishing is where the team's comments are put at risk: a first publish of a re-made page
 * carries `review.json`, and a page that was deleted or overwritten has no other copy. So before a publish the flow
 * reads the live page's review.json (Artifact `read` with `path: "review.json"`), saves it to a file, and builds with
 * `--live <that file>`. The build then keeps it as a snapshot, says so when it differs from the last one the project
 * held (comments added, removed or edited elsewhere), and makes it the working `review.json`. Without `--live`, a
 * page that is already published (`url` in review/<page>.json) gets a warning, never a silent build.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

import { declarationFor, importCore, loadDeclarations } from "./declarations.mjs";
import { newestSnapshot, takeLive } from "./review-store.mjs";
import { projectFrom, TOOL_DIR } from "./project-root.mjs";
import { canvasAddress } from "./canvas-address.mjs";
import { proveShare } from "./share-proof.mjs";

/* The project this run works on (`--project`, else the git top of the working directory) and its canvas folder. */
const { root: ROOT, canvasDir: CANVAS_DIR } = projectFrom();
await (await import("../scripts/catch-up.mjs")).startOfRun({ who: "review-build", root: ROOT });
const VIEW_TITLES = { explorations: "Explorations", flows: "User Flows", kinds: "Grouped Screens" };
/** A page's name, which keys its folder, its settings, its address and its comments: one view of one canvas. */
const pageName = (canvas, shown) => (shown === "explorations" ? canvas : `${canvas}--${shown}`);
const argOf = (name) => {
  const at = process.argv.indexOf(`--${name}`);
  return at >= 0 ? process.argv[at + 1] : undefined;
};
const fail = (message) => {
  console.error(`review-build: ${message}`);
  process.exit(1);
};

const slug = argOf("canvas");
if (!slug || !/^[a-z0-9][a-z0-9-]*$/.test(slug)) fail("name the canvas: --canvas <slug>");
if (slug.includes("--")) fail(`refusing --canvas "${slug}": "--" separates a canvas from its view in a page's name`);
if (process.argv.includes("--views")) fail("one page shows one view: name it with --view explorations, --view flows or --view kinds, and build each view as its own page");
/* `--as-is` shares the pictures the canvas holds now, with nothing captured first. */
const asIs = process.argv.includes("--as-is");

/* ---- the declaration, read through the one loader every tool uses (declarations.mjs): variants already expanded, so a share
   page of a canvas that declares them has a frame, and a capture, for each. */
let loaded;
try {
  loaded = await loadDeclarations(CANVAS_DIR);
} catch (error) {
  fail(`could not read the declaration: ${String(error?.message ?? error).split("\n")[0]}`);
}
const picked = declarationFor(loaded, slug);
if (picked.error) fail(picked.error);
const declaration = picked.declaration;
/* The one view this page shows: `--view`, else the explorations of a canvas that has them. */
const view = argOf("view") ?? ((declaration.explorations ?? []).length > 0 ? "explorations" : null);
if (!view) fail(`"${slug}" has no explorations, so name the view to share: --view flows (User Flows) or --view kinds (Grouped Screens), each its own page`);
if (!Object.hasOwn(VIEW_TITLES, view)) fail(`--view takes explorations, flows or kinds, not "${view}"`);
const page = pageName(slug, view);
const settingsPath = path.join(CANVAS_DIR, "review", `${page}.json`);
const settings = existsSync(settingsPath) ? JSON.parse(readFileSync(settingsPath, "utf8")) : {};
/* The page's folder, and no publish call left in it from an earlier build: a call exists only for a page this run has seen. */
const out = path.join(CANVAS_DIR, "review", page);
rmSync(path.join(out, "publish.json"), { force: true });
/* Settings under the canvas's own name for a canvas without explorations belong to an older page that showed both views: it is
   reported and left as it is. */
if (view !== "explorations" && existsSync(path.join(CANVAS_DIR, "review", `${slug}.json`))) {
  let old = {};
  try {
    old = JSON.parse(readFileSync(path.join(CANVAS_DIR, "review", `${slug}.json`), "utf8"));
  } catch {
    /* Unreadable: nothing to say about it. */
  }
  if ((declaration.explorations ?? []).length === 0 && typeof old.url === "string" && old.url)
    console.log(`review-build: review/${slug}.json records ${old.url}, a page that showed both views; each view is now its own page, and this one is "${page}". The old page and its comments are left as they are`);
}

/* ---- refreshed first: a share shows what the code draws now, so this canvas's out-of-date frames are captured before the
   pictures are read, open or not (`refreshCanvas`). The capture's output goes to the recapture log. */
const { logFile, refreshCanvas } = await import("./recapture.mjs");
const toLog = (line) => {
  if (line) appendFileSync(logFile(CANVAS_DIR), `[${new Date().toISOString()}] review-build: ${line}\n`);
};
mkdirSync(path.dirname(logFile(CANVAS_DIR)), { recursive: true });
const { left: stillStale, refreshed } = asIs ? { left: [], refreshed: 0 } : await refreshCanvas(CANVAS_DIR, slug, toLog);
if (refreshed > 0) console.log(`review-build: ${refreshed} out-of-date frame(s) of "${slug}" captured first`);

/* ---- the captures */
const shotDir = path.join(CANVAS_DIR, "shots", slug);
const manifestPath = path.join(shotDir, "manifest.json");
if (!existsSync(manifestPath)) fail(`no captures for "${slug}" yet: capture the canvas first`);
const shots = new Map(JSON.parse(readFileSync(manifestPath, "utf8")).shots.map((shot) => [shot.screenId, shot]));

const anchorsModule = await importCore("anchors.ts");
const layoutModule = await importCore("graph-layout.ts");
if (!anchorsModule || !layoutModule) fail("core/anchors.ts or core/graph-layout.ts is missing: reinstall the skill");
/* A frame's name as the canvas builds it (core/frame-name.ts); a skill without the file names frames by their labels. */
const nameOf = (await importCore("frame-name.ts"))?.frameNamer(declaration) ?? ((screen) => screen.label);
const canvasAnchors = anchorsModule.canvasSectionAnchors(declaration);
const anchorFor = (view, group) => canvasAnchors.find((one) => one.view === view && one.group === group)?.anchor ?? null;
const include = Array.isArray(settings.include) ? settings.include : null;
const uncaptured = [];

/* ---- the captures as the layout reads them, and the original screens a frame's switch flips to */
const captured = (id) => {
  const shot = shots.get(id);
  return shot ? { w: shot.w, h: shot.h, origins: shot.origins } : undefined;
};
const permanent = new Map(declaration.flows.flatMap((flow) => flow.screens).map((screen) => [screen.id, screen]));
/** The original screen a frame's switch flips to, when it is declared and photographed; else null (a switch that shows there is no original version). */
const originalOf = (screen) => {
  const linked = typeof screen.redesigns === "string" ? permanent.get(screen.redesigns) : null;
  return linked && shots.get(linked.id) ? linked.id : null;
};

/**
 * ---- explorations, as the canvas lays them: the core's own layout (`layoutExplorations`) in world pixels, one section per
 * question with its box, and each frame with its place, its size, its spoken number (`option`) and its switch (`today`). A real
 * screen shown around the options (`context`) has no number and no switch. Sections left out by `include` close up.
 */
const sections = [];
if (view === "explorations") {
  const byId = new Map((declaration.explorations ?? []).map((one) => [`explore-${one.id}`, one]));
  let nextY = null;
  for (const group of layoutModule.layoutExplorations(declaration, captured).groups) {
    /* Options that span several key screens are laid out one section per option, which no single question names: such a
       section is its own entry, under its own heading. */
    const one = byId.get(group.id) ?? (group.nodes.some((node) => node.screen.byOption || node.screen.context) ? { id: group.id.replace(/^explore-/, ""), surface: group.title } : null);
    if (!one || (include && !include.includes(one.id))) continue;
    const shift = nextY === null ? 0 : nextY - group.box.y;
    nextY = group.box.y + shift + group.box.h + layoutModule.FLOW_GAP;
    const own = settings.sections?.[one.id] ?? {};
    const frames = group.nodes.flatMap((node) => {
      const screen = node.screen;
      const shot = shots.get(screen.id);
      if (!shot) {
        uncaptured.push(screen.id);
        return [];
      }
      return [{
        id: screen.id,
        label: screen.label,
        note: screen.note ?? "",
        w: shot.w,
        h: shot.h,
        x: node.x,
        y: node.y,
        fw: node.w,
        fh: node.h,
        ...(node.option !== undefined ? { option: node.option } : {}),
        ...(screen.context ? { context: true } : {}),
        today: screen.context ? null : originalOf(screen),
      }];
    });
    sections.push({ id: one.id, title: own.title ?? one.surface, frames, anchor: anchorFor("explore", group.id), box: group.box, shift });
  }
}

/**
 * ---- User Flows and Grouped Screens, as the canvas lays them: the core's own layout (`layoutFlows`, `layoutKinds`) in world
 * pixels, every group with its box, its frames and its arrows, which the page draws with the canvas's own measures. A Grouped
 * Screens frame is the same picture as its flow's, filed under its own id (`kinds-<screen>`), so a comment lands in one place.
 * Groups left out by `include` close up, so the page has no holes.
 */
const VIEWS = { flows: { title: "User Flows", layout: layoutModule.layoutFlows, idOf: (id) => id }, kinds: { title: "Grouped Screens", layout: layoutModule.layoutKinds, idOf: (id) => `kinds-${id}` } };
/* The page's one view, as a list of at most one: the shape the page and its browser proof read. */
const views_ = ["kinds", "flows"].filter((one) => one === view).map((one) => {
  const { title, layout, idOf } = VIEWS[one];
  const groups = [];
  let nextY = null;
  for (const group of layout(declaration, captured).groups) {
    const sectionId = `${one}-${group.id.replace(/^kind-/, "")}`;
    if (include && !include.includes(sectionId)) continue;
    const shift = nextY === null ? 0 : nextY - group.box.y;
    nextY = group.box.y + shift + group.box.h + layoutModule.FLOW_GAP;
    const nodes = group.nodes.flatMap((node) => {
      const screen = node.screen;
      const place = { x: node.x, y: node.y, w: node.w, h: node.h };
      if (screen.explain) return [{ id: idOf(screen.id), label: nameOf(screen), note: screen.note ?? "", explain: true, ...place }];
      if (!shots.get(screen.id)) {
        uncaptured.push(screen.id);
        return [];
      }
      return [{ id: idOf(screen.id), pic: screen.id, label: nameOf(screen), note: screen.note ?? "", today: originalOf(screen), ...place }];
    });
    const edges = (group.edges ?? []).map((edge) => ({ d: edge.d, mx: edge.mx, my: edge.my, label: edge.label ?? "", dashed: edge.kind === "branch" || Boolean(edge.longWay) }));
    groups.push({ id: sectionId, title: group.title, anchor: anchorFor(one, group.id), box: group.box, shift, nodes, edges });
  }
  return { id: one, title, captions: one === "kinds", groups };
}).filter((one) => one.groups.length > 0);

/* The original screens behind the switches on this page, each with its name for the caption and its size. */
const today = {};
for (const id of [...sections.flatMap((section) => section.frames.map((frame) => frame.today)), ...views_.flatMap((one) => one.groups.flatMap((group) => group.nodes.map((node) => node.today)))]) {
  if (!id || today[id]) continue;
  const shot = shots.get(id);
  today[id] = { label: permanent.get(id).label, w: shot.w, h: shot.h };
}

if (sections.length === 0 && views_.length === 0) fail(`"${slug}" has nothing to share in its ${VIEW_TITLES[view]}`);
const pageUrl = typeof settings.url === "string" && settings.url ? settings.url.split("#")[0] : null;
if (uncaptured.length > 0) fail(`${new Set(uncaptured).size} frame(s) have no capture, recapture first: ${[...new Set(uncaptured)].join(", ")}`);
const pics = new Set([...sections.flatMap((section) => section.frames.map((frame) => frame.id)), ...Object.keys(today), ...views_.flatMap((view) => view.groups.flatMap((group) => group.nodes.map((node) => node.pic).filter(Boolean)))]);
{
  const stale = stillStale.filter((id) => pics.has(id));
  if (stale.length > 0)
    fail(`${stale.length} frame(s) on the page are out of date and could not be captured first (${stale.join(", ")}): start the dev server at the settings' appUrl and build again; the reason is in design-canvas/rounds/recapture-log.txt`);
  if (stillStale.length > stale.length) console.log(`review-build: ${stillStale.length - stale.length} other frame(s) of "${slug}" are still out of date; none of them is on the page`);
}

/* ---- the page */
const escape = (text) => String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const template = readFileSync(path.join(TOOL_DIR, "review", "page.html"), "utf8");
const blanks = ["__TITLE__", "__CANVAS_TITLE__", "__SLUG__", "__OWNER__", "__CANVAS_DATA__"];
const missing = blanks.filter((blank) => !template.includes(blank));
if (missing.length > 0) fail(`review/page.html lost its blank(s) ${missing.join(", ")}: reinstall the skill`);
const title = settings.title ?? declaration.title ?? slug;
/* A page of directions is a redesign review; a page of the product as it is, a review of its one view. */
const kindOfReview = view === "explorations" ? "Redesign Review" : `${VIEW_TITLES[view]} Review`;
const data = { sections, views: views_, today, url: pageUrl };
const html = template
  .replace("__TITLE__", escape(`${title} ${kindOfReview}`))
  .replace("__CANVAS_TITLE__", escape(title))
  .replaceAll("__SLUG__", page)
  .replaceAll("__OWNER__", escape(settings.owner ?? "the owner"))
  .replace("__CANVAS_DATA__", () => JSON.stringify(data).replace(/<\//g, "<\\/"));

mkdirSync(path.join(out, "shots"), { recursive: true });
writeFileSync(path.join(out, "index.html"), html);

/* ---- the team's comments, from the live page first */
const relativeTo = path.dirname(CANVAS_DIR);
const liveArg = argOf("live");
if (liveArg) {
  if (!existsSync(liveArg)) fail(`--live names ${liveArg}, which does not exist: read review.json off the live page (Artifact action read, path review.json) and pass the file it was saved to`);
  const liveText = readFileSync(liveArg, "utf8");
  let parsed;
  try {
    parsed = JSON.parse(liveText);
  } catch {
    fail(`${liveArg} is not valid JSON`);
  }
  if (!parsed || !Array.isArray(parsed.comments)) fail(`${liveArg} holds no comments list`);
  if (path.resolve(liveArg) === path.resolve(out, "review.json"))
    console.error(`review-build: WARNING --live is the project's own copy (${path.relative(relativeTo, liveArg)}), not the live page: it proves nothing about what the team added`);
  takeLive({ who: "review-build", outDir: out, liveText, source: "live-at-build", relativeTo });
} else if (typeof settings.url === "string" && settings.url) {
  console.error(
    `review-build: WARNING this page is already published (${settings.url}) and its live review.json was NOT read first. ` +
      `Read it now (Artifact action read, path review.json), save it to a file, and build again with --live <that file>. ` +
      `Until then nothing here knows what the team added since the last snapshot, and a publish built on an older read drops a teammate's note or is refused.`,
  );
} else {
  const newest = newestSnapshot(out);
  if (newest)
    console.log(`review-build: no live page recorded for "${page}" (no url in review/${page}.json): a first publish will carry the newest snapshot, ${path.relative(relativeTo, newest)}`);
}
const used = [...pics];
for (const id of used) copyFileSync(path.join(shotDir, shots.get(id).file), path.join(out, "shots", `${id}.webp`));
const fresh = !existsSync(path.join(out, "review.json"));
if (fresh) writeFileSync(path.join(out, "review.json"), '{\n  "comments": []\n}\n');

const frames = sections.reduce((sum, section) => sum + section.frames.length, 0) + views_.reduce((sum, view) => sum + view.groups.reduce((n, group) => n + group.nodes.length, 0), 0);
if (!pageUrl) console.log(`review-build: no section links yet: record the page's url in review/${page}.json after the first publish and build again`);
console.log(
  `built ${path.relative(path.dirname(CANVAS_DIR), out)}, the page "${page}": ${[sections.length ? `${sections.length} exploration section(s)` : null, ...views_.map((view) => `${view.title} ${view.groups.length}`)].filter(Boolean).join(", ")}, ${frames} frames, ` +
    `${Object.keys(today).length} of the original screens behind the switch, ${used.length} pictures` +
    (liveArg ? ", review.json taken from the live page" : fresh ? ", an empty review.json" : ", review.json kept as it was"),
);

/* ---- seen in a browser beside its canvas, before there is anything to publish */
const where = canvasAddress({ root: ROOT });
if (where.error) fail(`${where.error}, and the page is opened beside its canvas before it is published: start it with serve.mjs and build again`);
const shareUrl = `${where.base}/design-canvas/${page}/share/`;
const canvasUrl = `${where.base}/design-canvas/${slug}`;
const proof = await proveShare({ shareUrl, canvasUrl, outDir: path.join(out, "proof"), data });
/* Full paths: the screenshots are opened from anywhere. */
const shown = (file) => file ?? "not taken";
console.log(`review-build: the share page, screenshotted: ${shown(proof.share)}`);
console.log(`review-build: its canvas, screenshotted: ${shown(proof.canvas)}`);
console.log(`review-build: the share page, served: ${shareUrl}`);
if (proof.retried.length > 0)
  console.log(`review-build: ${proof.retried.length} picture(s) took longer than their limit and decoded on a second try (a busy machine): ${proof.retried.join(", ")}`);
if (proof.problems.length > 0) {
  for (const problem of proof.problems) console.error(`review-build: ${problem}`);
  fail(`NOT READY: the share page did not pass its look in a browser (${proof.problems.length} problem(s) above), so no publish call was written. Fix the cause, build again`);
}

const published = Object.fromEntries(used.sort().map((id) => [`shots/${id}.webp`, `shots/${id}.webp`]));
writeFileSync(
  path.join(out, "publish.json"),
  `${JSON.stringify(
    {
      file_path: path.join(out, "index.html"),
      root: out,
      capabilities: { artifact: {}, user: { scopes: ["profile"] } },
      /* The first publish carries the working review file: empty the first time, afterwards the newest copy of the
         team's comments the project holds, so a page that was deleted comes back with them. An update leaves it out, or
         a stale file replaces what the team wrote since. */
      first: { files: { "review.json": "review.json", ...published } },
      update: { files: published },
    },
    null,
    2,
  )}\n`,
);
console.log(`review-build: READY to publish: both screenshots exist and the page draws every section and frame of its data; read the two screenshots first, then publish with ${path.relative(path.dirname(CANVAS_DIR), path.join(out, "publish.json"))}`);
