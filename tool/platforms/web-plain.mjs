/**
 * design-canvas — the plain web adapter: an app of HTML, CSS and script files with no UI framework (a one-file PWA, a static site,
 * a page built by a small script). The registry (platforms/index.mjs) merges it over the web defaults.
 *
 *   appliesTo(root, found, settings)   whether a project detected as plain is one this adapter covers (see below)
 *   capabilities                       everything in the browser; options in the real screen by a DOM slot; Design System from cuts;
 *                                      phone-only when the app gates big screens away
 *   option                             `<n>-<name>.js` DOM option modules, bundled into the canvas runtime (no registry file)
 *   lintOption(file, ctx)              the option drawn by the canvas runtime inside today's real screen, compared with that screen
 *                                      without it, and judged
 *   checkOptionFrame(ctx)              the same check on the capture's own option frame, against today's screen beside it
 *   routeFiles(root)                   the served folder's pages
 *   pageOwner(root, address)           the page file that owns a control drawn outside every part
 *   sourceIndex(root)                  the product's parts: its CSS class identities (lang/css.mjs), by stylesheet
 *   installPlan(ctx)                   a states.js starter, the build step as `prepare`, phone-only by the page's own gate
 *   prepare(ctx)                       the project's `prepare` command, run when a watched file is newer than its last run
 *
 * Which projects: detection says plain for an app with no package.json that has an index.html, and also for any package.json that
 * names no UI framework, which is what many tools' own test folders hold (`{}`). A plain app has a page it is served from, so this
 * adapter covers a project only when an index.html sits at its root, in public/ or in src/, or when its settings name the stack
 * plain. Every other project the detector calls plain keeps today's code path.
 *
 * An option file (`design-canvas/project/explore/<slug>/<question>/<n>-<name>.js`):
 *
 *   export const option = { label: "Paste first", note: "..." };
 *   export const states = { default: ({ el }) => `<section class="group">...</section>` };   // markup, or an element
 *   export const replace = "element";                                                      // or "inside", "before", "after"
 *
 * The check judges what the option really puts on the page, never what it says about itself: today's screen is opened as the
 * capture opens it (its address, storage, clock, dismissals, network rules and every step), once as it is and once with the
 * canvas runtime drawing the option in it, and the two are read through the browser's DevTools protocol, out of the page's own
 * reach, and compared. Its own drawing is what it put where the map's `at` points that today's screen does not show: "real" is
 * decided by today's screen, never by anything the option writes.
 *
 * It is built in the real code base when its own drawing uses the product's own classes only (each one defined in the product's
 * CSS), with no style attribute beyond custom properties, no inline event handler, no picture carried as data or shipped by the
 * exploration, no drawn <svg> bigger than an icon and no <canvas> or frame, every control carrying the product's class for its
 * job; and when it changes nothing else on the page: no element, word, attribute or style of the real screen outside its place,
 * no stylesheet added, adopted or edited by script, nothing hidden or emptied but what its `replace` names. A
 * `// design-canvas:bespoke <why>` comment excuses one control from the part rule: the raw control written on its own line or
 * the next line of code in the same file; nothing excuses the others. When its region (the map's `at`, in every replace mode, or
 * its own drawing put before or after it) is most of its screen, counted with a list of repeated rows as one row, it draws
 * nothing of its own: it shows the real screen, or the app's own drawing of today's screen (`window.__canvasApp`), with a look the
 * product's CSS defines. A region the check cannot reach or find is a refusal with its reason. It imports only files of its own
 * exploration; the app's own functions reach it through `window.__canvasApp`, set by one `design-canvas:local` line in the app.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";

import { closeBrowser, launchTracked } from "../browser-lifecycle.mjs";
import { bespokeMarks, blankComments } from "../copies-guard.mjs";
import { DEVICE_VIEWPORTS } from "../explore-pages.mjs";
import { classUses, cssIndex, elementJob, jobClasses, projectFiles, projectSources } from "../lang/css.mjs";
import { readVerdict, writeVerdict } from "../network.mjs";
import { unitsOf } from "../sameness.mjs";
import { confirmFaults, readPage, snapshotOf } from "../visual-world.mjs";
import { platformOf } from "../stack.mjs";

const rel = (root, at) => path.relative(root, at).split(path.sep).join("/");
const readJson = (file) => {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
};

/* ------------------------------------------------------------------ which projects */

/** The pages a plain app is served from, as the detector looks for them (tool/stack.mjs). */
const PAGES = ["index.html", "public/index.html", "src/index.html"];

/** Whether this adapter covers the project (see the header). `settings` as given to the registry; undefined reads the file. */
export function appliesTo(root, found = platformOf(root), settings) {
  if (found?.platform !== "web" || found?.stack?.kind !== "plain") return false;
  const chosen = settings === undefined ? (readJson(path.join(root, "design-canvas", "settings.json")) ?? {}) : (settings ?? {});
  if (chosen?.stack === "plain" || chosen?.stack?.kind === "plain") return true;
  return PAGES.some((page) => existsSync(path.join(root, page)));
}

/** The folder the app is served from, relative (`.` for the root): the detector's answer (`stack.build.static`). */
export function servedFolderOf(root) {
  return platformOf(root, { settings: null })?.stack?.build?.static ?? PAGES.map((page) => path.dirname(page)).find((dir) => existsSync(path.join(root, dir, "index.html"))) ?? ".";
}

/* ------------------------------------------------------------------ what it can do, and its option files */

export const capabilities = {
  capture: "browser",
  explorer: "browser",
  slot: true,
  page: true,
  specimen: "cuts",
  system: true,
  openProof: "browser",
  network: "browser",
  abortsWrites: true,
  /* Phone-only when a page or script sends big screens away (`phoneOnlyApp`), as the install plan reads it for a new canvas. */
  phoneOnly: ({ root }) => phoneOnlyApp(root),
};

export const option = {
  ext: ".js",
  file: (n, name) => `${n}-${name}.js`,
  pattern: /^\d+-[a-z0-9-]+\.js$/,
  idOf: (file) => path.basename(file, ".js"),
  /* No registry file: the canvas runtime bundles the option files with the skill's own esbuild. */
  registry: null,
};

/* ------------------------------------------------------------------ the product's CSS, read once per moment */

const CACHE_MS = 3000;
const product = new Map();

/** A build's output folder, when the app has a build step: a class defined there and in a source file is placed at the source. */
function builtFolder(root) {
  const settings = readJson(path.join(root, "design-canvas", "settings.json")) ?? {};
  if (!settings.prepare && !buildStep(root)) return null;
  const served = servedFolderOf(root);
  return served === "." ? null : served;
}

/** The product's class index and stylesheets: `{ index, css }`, read again once a few seconds have passed. */
function productOf(root) {
  const cached = product.get(root);
  if (cached && Date.now() - cached.at < CACHE_MS) return cached;
  const sources = projectSources(root);
  const fresh = { at: Date.now(), index: cssIndex({ ...sources, builtLast: builtFolder(root) }), css: sources.css.map(({ file, text }) => ({ file, text })) };
  product.set(root, fresh);
  return fresh;
}

/* ------------------------------------------------------------------ the parts, for the component index */

/**
 * Which rule chose the parts (`partsRule` on each entry): raised whenever a class that was no part becomes one or the other way
 * round (2: a base class that paints through its variants, and a button drawn with its text color alone, are parts), so a
 * component index cached under the older rule is built again (`isFresh` in components.mjs).
 */
export const PARTS_RULE = 2;

/**
 * The product's parts for the component index (`sourceIndex` in components.mjs): one entry per stylesheet, exporting a part per
 * class identity that paints, named as the page's owner reader names it (`.btn`; a custom element by its tag, `price-tag`), with
 * `jobs` (each job's classes in that stylesheet, what the edit guard and the option check read), `parts` (each part's class, job, line, modifiers, states and the files that use it), `contexts` (the controls its classes style
 * by where they sit: `.hud button`) and `importedBy` (the files using any of them). `raw` counts, per page or script, the controls
 * drawn with none of the product's classes for their job, leaving out a control the product also styles by context (the text
 * does not say what a control sits in) and the build's output, which repeats its sources.
 */
export function sourceIndex(root) {
  const { index } = productOf(root);
  const jobs = jobClasses(index);
  const byFile = new Map();
  for (const [name, one] of Object.entries(index.classes)) {
    if (!one.identity || !one.paints || !one.file) continue;
    if (!byFile.has(one.file)) byFile.set(one.file, { parts: {}, users: new Set() });
    const entry = byFile.get(one.file);
    entry.parts[`.${name}`] = { class: name, job: one.job, line: one.line, modifiers: one.modifiers, states: one.states, uses: one.uses, ...(one.text ? { text: true } : {}) };
    for (const file of one.uses) entry.users.add(file);
  }
  for (const [tag, one] of Object.entries(index.elements)) {
    if (!one.paints) continue;
    if (!byFile.has(one.file)) byFile.set(one.file, { parts: {}, users: new Set() });
    const entry = byFile.get(one.file);
    entry.parts[tag] = { element: tag, job: one.job, line: one.line, modifiers: [], states: one.states, uses: one.uses };
    for (const file of one.uses) entry.users.add(file);
  }
  const components = {};
  for (const [file, entry] of [...byFile].sort((a, b) => a[0].localeCompare(b[0]))) {
    const own = Object.fromEntries(
      Object.entries(jobs)
        .map(([job, classes]) => [job, classes.filter((name) => index.classes[name].file === file)])
        .filter(([, classes]) => classes.length > 0),
    );
    const contexts = Object.fromEntries(
      Object.entries(index.contexts)
        .map(([tag, classes]) => [tag, classes.filter((name) => index.classes[name]?.file === file)])
        .filter(([, classes]) => classes.length > 0),
    );
    components[file] = { exports: Object.keys(entry.parts).sort(), jobs: own, contexts, parts: entry.parts, importedBy: [...entry.users].sort(), doc: null, decisions: [], partsRule: PARTS_RULE };
  }
  const raw = {};
  const built = builtFolder(root);
  for (const file of index.markup) {
    if (built && file.startsWith(`${built}/`)) continue;
    let text;
    try {
      text = readFileSync(path.join(root, file), "utf8");
    } catch {
      continue;
    }
    for (const use of classUses(text)) {
      const job = elementJob({ tag: use.tag, type: use.type });
      if (!job || !use.tag || index.contexts[use.tag]) continue;
      const roleJob = use.role ? elementJob({ role: use.role }) : null;
      if ([job, roleJob].some((one) => one && (jobs[one] ?? []).some((name) => use.classes.includes(name)))) continue;
      (raw[file] ??= {})[use.tag] = (raw[file]?.[use.tag] ?? 0) + 1;
    }
  }
  return { components, raw, files: [...new Set([...index.css, ...index.markup])].sort(), folders: [] };
}

/* ------------------------------------------------------------------ routes */

/** The served folder's pages, git-tracked when the project is a checkout: `index.html` is its folder's address. */
export function routeFiles(root) {
  const served = servedFolderOf(root);
  const prefix = served === "." ? "" : `${served}/`;
  return projectFiles(root, [".html", ".htm"], { tracked: true })
    .filter((file) => file.startsWith(prefix))
    .map((file) => {
      const inside = file.slice(prefix.length);
      const route = /(?:^|\/)index\.html?$/.test(inside) ? `/${inside.replace(/index\.html?$/, "")}` : `/${inside}`;
      return { route, file, dynamic: false };
    });
}

/**
 * The page file a frame's address is drawn by (its route file), or null: what owns a control drawn outside every part, so the
 * Cleanup audit names the page where it was drawn. The address's query and hash are no part of it (`/#/settings` is the index
 * page); `/about` is `about.html` or `about/index.html`; a single-page app's other paths are its index page.
 */
export function pageOwner(root, address) {
  let pathname = "/";
  try {
    pathname = decodeURIComponent(new URL(String(address ?? "/"), "http://canvas.local").pathname);
  } catch {
    pathname = "/";
  }
  const routes = routeFiles(root);
  const byRoute = new Map(routes.map((one) => [one.route, one.file]));
  const bare = pathname.replace(/\/+$/, "");
  for (const candidate of [pathname, `${bare}/`, `${bare}.html`, `${bare}/index.html`.replace(/^\/index\.html$/, "/")]) if (byRoute.has(candidate)) return byRoute.get(candidate);
  return byRoute.get("/") ?? null;
}

/* ------------------------------------------------------------------ install */

/** The starter of design-canvas/project/states.js, written once and then the project's own. */
export const STATES_STARTER = `/**
 * Named states for this canvas's screens, for a state the declaration cannot give as data.
 *
 * Most states are data: a screen's \`storage\` (localStorage and sessionStorage, planted before the app's scripts run) and the
 * canvas's \`clock\`. A state that needs more is a function here, named as the screen's \`state\`. The canvas runs it in the page
 * before the app's own scripts, in the canvas's browsers only, so nothing here reaches the app's build. It may write storage, set
 * globals or answer fetch; it never imports the app's code.
 *
 *   export const STATES = {
 *     empty() {
 *       localStorage.removeItem("app.v1");
 *     },
 *   };
 */
export const STATES = {};
`;

/** The project's build step, as a command, or null: a build.py or build.sh at its root. */
export function buildStep(root) {
  if (existsSync(path.join(root, "build.py"))) return "python3 build.py";
  if (existsSync(path.join(root, "build.sh"))) return "sh build.sh";
  return null;
}

/* A page that asks whether the screen has a fine pointer that hovers is telling big screens apart from phones, to send them away. */
const PHONE_GATE = /matchMedia\(\s*(['"`])[^'"`]*\(\s*(?:hover\s*:\s*hover|pointer\s*:\s*fine)\s*\)/;

/** Whether the app is made for phones only: one of its pages or scripts checks for a desktop's hover and fine pointer. */
export function phoneOnlyApp(root) {
  for (const file of projectFiles(root, [".html", ".htm", ".js", ".mjs"])) {
    try {
      if (PHONE_GATE.test(readFileSync(path.join(root, file), "utf8"))) return true;
    } catch {
      /* Unreadable: not the gate. */
    }
  }
  return false;
}

/** The static server port a to-do suggests: any free one works; this one is rarely taken. */
const SERVE_PORT = 8780;

/**
 * What the canvas puts into a plain app (`installPlan`, scripts/in-project.mjs): the states.js starter; for a new canvas, the
 * build step as `prepare` (watching src/ when it exists) and phone-only when the app gates big screens away; no web specimen in the
 * kit, since the app compiles none; no line in the team's files. The to-dos say how to serve it when it has no address yet, and
 * where options and named states go once the canvas has them.
 */
export function installPlan(ctx) {
  const root = ctx.root;
  const served = servedFolderOf(root);
  const settings = {};
  const build = buildStep(root);
  if (build) {
    settings.prepare = build;
    const watch = ["src"].filter((dir) => existsSync(path.join(root, dir)));
    if (watch.length > 0) settings.prepareWatch = watch;
  }
  const todo = [];
  if (!ctx.settings?.appUrl)
    todo.push(
      `the app has no address yet: serve ${served === "." ? "the project folder" : `${served}/`} with a static server (python3 -m http.server ${SERVE_PORT} --directory ${served}) and add "appUrl": "http://localhost:${SERVE_PORT}" to design-canvas/settings.json`,
    );
  if (ctx.needs?.explore)
    todo.push(
      `an option goes into the real screen by the question map's "at" (css=<selector> matching one element on that screen and none on the canvas's other screens), so the app gets no slot lines; options are <n>-<name>.js files whose states return markup in the product's own classes`,
    );
  if (ctx.needs?.pin)
    todo.push(
      `a screen declares a state: give it as the screen's storage or the canvas's clock where it can be, else as a function in design-canvas/project/states.js (STATES.<state>), which runs in the page before the app's own scripts`,
    );
  return {
    files: [{ path: "design-canvas/project/states.js", text: STATES_STARTER, overwrite: false }],
    settings,
    todo,
    phoneOnly: phoneOnlyApp(root),
    kit: ["types.ts", "system.ts"],
  };
}

/* ------------------------------------------------------------------ prepare */

/** The newest modification time among files and folders (a folder by every file in it), or -Infinity when none exists. */
function newestTime(paths) {
  let newest = -Infinity;
  const visit = (at, depth) => {
    let stat;
    try {
      stat = statSync(at);
    } catch {
      return;
    }
    if (!stat.isDirectory()) {
      newest = Math.max(newest, stat.mtimeMs);
      return;
    }
    if (depth > 8) return;
    for (const name of readdirSync(at)) if (!name.startsWith(".") && name !== "node_modules") visit(path.join(at, name), depth + 1);
  };
  for (const one of paths) visit(one, 0);
  return newest;
}

/**
 * The project's `prepare` command (settings), run before pages are opened: always when `prepareWatch` names nothing, else only
 * when a watched file or folder is newer than the last run (recorded in design-canvas/rounds/prepare.json) or the command changed.
 * Returns `{ rebuilt, why }`, or `{ error }` when the command failed, which stops the run (`prepareApp` in snap.mjs).
 */
export async function prepare(ctx) {
  const command = ctx.settings?.prepare;
  if (!command) return { rebuilt: false, why: null };
  const root = ctx.root;
  const record = path.join(ctx.canvasDir ?? path.join(root, "design-canvas"), "rounds", "prepare.json");
  const watch = (ctx.settings.prepareWatch ?? []).map((one) => path.resolve(root, one));
  const names = watch.map((one) => rel(root, one));
  const last = readJson(record);
  if (watch.length > 0 && last?.command === command && newestTime(watch) <= last.at)
    return { rebuilt: false, why: `${names.join(", ")} ${names.length === 1 ? "has" : "have"} not changed since the last run of "${command}"` };
  const run = spawnSync(command, { cwd: root, shell: true, encoding: "utf8", timeout: 10 * 60_000, maxBuffer: 32 * 1024 * 1024 });
  if (run.error || run.status !== 0) {
    const said = String(run.stderr || run.stdout || run.error?.message || "").trim().split("\n").at(-1);
    return { error: `"${command}" failed (exit ${run.status ?? "none"})${said ? `: ${said}` : ""}` };
  }
  mkdirSync(path.dirname(record), { recursive: true });
  /* The later of now and the newest watched time, so a file dated ahead of the clock does not run the step on every visit. */
  writeFileSync(record, `${JSON.stringify({ command, at: Math.max(Date.now(), newestTime(watch)) }, null, 2)}\n`);
  return { rebuilt: true, why: `ran "${command}"` };
}

/* ------------------------------------------------------------------ the option check */

const REPLACE = ["element", "inside", "before", "after"];
const squeeze = (text) => String(text).toLowerCase().replace(/\s+/g, " ").trim();
/** A style attribute that only hands values to the product's CSS: custom properties and nothing else. */
const onlyCustomProperties = (style) =>
  String(style)
    .split(";")
    .map((one) => one.trim())
    .filter(Boolean)
    .every((one) => /^--[\w-]+\s*:/.test(one));

/**
 * The share of its screen at or above which an option's region (the map's `at`) is the screen itself: of the screen's drawn
 * elements, or of its page area, measured on the real page (`measureRegion`). Set from measured phone screens (402x874 and
 * 375x667): a screen's main region holds 0.81 to 0.92 of the drawn elements (0.88 of the area on a page that fills it; a short
 * page leaves area to empty space, so the element share is the one that tells), while one card, one list or one tab's panel
 * holds 0.06 to 0.66 of the elements and 0.05 to 0.50 of the area.
 */
export const WHOLE_SCREEN = 0.75;
/** Whether a measured region is most of its screen. */
/**
 * Whether a measured region is most of its screen: by its share of the screen's drawn elements, a list of repeated rows counted
 * once (`shapeCounts`), so one long list is not the screen and a full-bleed panel of one picture is not either. A region given
 * by its area alone (no element count) is judged by its area.
 */
export const isWholeScreen = (region) => Boolean(region) && (typeof region.dom === "number" ? region.dom >= WHOLE_SCREEN : region.area >= WHOLE_SCREEN);

/** The raw tags a bespoke line can excuse, as the .tsx check reads them (option-lint.mjs `RAW_TAGS`). */
const RAW_CONTROL_TAGS = ["button", "input", "select", "textarea", "dialog", "table"];

/**
 * The raw controls an option file's bespoke lines name: for each `design-canvas:bespoke <why>` comment (a `//` or block comment
 * in code, or an HTML comment inside the markup), the raw control tag written in code on the comment's own line, else on the next
 * line of code (`bespokeMarks` in copies-guard.mjs), as `{ tag, classes }`. A marker inside a string, a tag named only in the
 * comment's own words, and a control whose class is not written out (`class="${...}"`) name nothing. Each excuses one rendered
 * control of that tag and classes from the part rule, and nothing else; only the markers of this file's text count.
 */
export function bespokeControls(text) {
  const source = String(text ?? "");
  const code = blankComments(source).split("\n");
  const opening = new RegExp(`<(${RAW_CONTROL_TAGS.join("|")})\\b([^>]*)>`);
  const named = [];
  for (const mark of bespokeMarks(source)) {
    for (const line of mark.reach) {
      const hit = opening.exec(code[line - 1] ?? "");
      if (!hit) continue;
      const cls = /\bclass\s*=\s*(["'])([^"']*)\1/.exec(hit[2]);
      if (/\bclass\s*=/.test(hit[2]) && (!cls || cls[2].includes("${"))) break;
      named.push({ tag: hit[1], classes: (cls?.[2] ?? "").split(/\s+/).filter(Boolean) });
      break;
    }
  }
  return named;
}

/**
 * An option's render, judged (`lintOption` makes `report` by observing the page). `report` is `{ error, errorLine }` when the
 * file could not run, else `{ fields, stateNames, replace, page, states: { <state>: { error, fault, elements, texts, page, share }
 * }, productClasses, statesGiven }`. Each element is `{ tag, classes, style, role, type, read, inside, real, wraps }` with, for an
 * element of its own, `handlers` (inline event handlers), `picture` (carried as data or shipped by the exploration), `svgDrawn`
 * and `painted` (a canvas or frame): `inside` is its ancestors' classes, `real` that it is a part of today's screen (decided by
 * comparing it with today's screen, never by anything the option writes), `wraps` that it holds one. Each state's `page` is what
 * it did to the page outside its place: `stylesheets` (sheets added, adopted or edited), `restyled` (a style it set on the element
 * the runtime hides), `outside` (each other difference, as a sentence); `share` is its own drawing's share of the screen.
 * `jobs` is `jobClasses` of the product, `contexts` the index's controls styled by where they sit (a bare <button> inside a
 * `.hud` is the product's when `.hud button` has rules), `words` the product's words (`productWords` in option-lint.mjs).
 * `excused` lists the raw controls the file's bespoke lines name (`bespokeControls`), each excusing one control from the part
 * rule and nothing else. `region` is the share of its screen the map's `at` covers (`measureRegion`), or null when unmeasured.
 * Returns what option-lint.mjs reads: `{ problems, newCopy, states, fields, page }`.
 */
export function judgeOption(report, { question, file, jobs = {}, contexts = {}, words = "", excused = [], region = null, shared = false, inScreen = false, drawingOnly = false }) {
  const problems = [];
  const newCopy = [];
  const say = (line) => problems.push(`${file}: ${line}`);
  const none = { newCopy: [], states: [], fields: {}, page: false };
  if (report.error) return { problems: [`${file}${report.errorLine ? `:${report.errorLine}` : ""}: ${report.error}`], ...none };
  if (shared) {
    if (inScreen) say("draws a page around the options, but this question's options are built inside the real screen (the map's \"at\"), which is already around them: delete this file");
    return { problems, ...none };
  }
  const fields = report.fields ?? {};
  const rendered = report.stateNames ?? [];
  const replace = report.replace ?? "element";
  let page = false;
  /* The option's words, states and page are the round's option check's to judge; the capture's check of its frame
     (`drawingOnly`, `checkOptionFrame`) judges only whether what it draws is built in the real code. */
  if (!drawingOnly) {
    if (!report.fields) say("exports no `option` object ({ label, note })");
    else for (const key of question.notes ? ["label", "note", "pros", "cons"] : ["label", "note"]) if (typeof fields[key] !== "string") say(`\`option\` has no "${key}" written as plain text`);

    if (report.statesGiven === false) say("exports no `states` object, one render per state the question map names");
    const named = question.states.map((one) => one.id);
    const required = question.options === 1 || question.allStates === true ? named : named.slice(0, 1);
    for (const id of required)
      if (report.statesGiven !== false && !rendered.includes(id)) say(required.length === 1 ? `renders no "${id}", the main state every option is drawn in first` : `renders no "${id}", a state the question map names`);
    for (const id of rendered) if (!named.includes(id)) say(`renders "${id}", which the question map does not name: add it to the map or take it out`);

    if (!REPLACE.includes(replace)) say(`\`replace\` is "${replace}": one of ${REPLACE.join(", ")}`);

    if (report.page === true) page = true;
    else if (typeof report.page === "string" && /^\/[^?#\s]*$/.test(report.page)) page = report.page;
    else if (report.page !== null && report.page !== undefined && report.page !== false) say(`\`page\` is \`true\` or the address of the page the option stands for, written as plain text`);
    if (page && inScreen)
      say("this question's options are built inside the real screen (the map's \"at\"), never on a page of their own: take `page` out; a page of its own only when the reviewer asks for one (\"standalone\": true in the map)");
  }
  const known = new Set(report.productClasses ?? []);
  const isNew = (text) => typeof text === "string" && /\p{L}/u.test(text) && !words.includes(squeeze(text));
  for (const id of rendered) {
    const state = report.states?.[id] ?? { elements: [], texts: [] };
    const at = (line) => say(`state "${id}": ${line}`);
    /* Most of its screen, in every replace mode: the region the map's `at` names is the screen, or the option's own drawing put
       before or after it is as big as the screen. Then anything it draws of its own is a drawing over the screen. */
    const ownShare = ["before", "after"].includes(replace) && Number(state.share) >= WHOLE_SCREEN ? Number(state.share) : null;
    const wholeScreen = inScreen && (isWholeScreen(region) || ownShare !== null);
    if (state.error) at(`rendering it threw: ${state.error}`);
    if (state.fault) at(state.fault);
    const unknown = new Set();
    /* Which element a refusal is about, by its tag and first words. */
    const on = (el) => (el.label ? `; the element: ${el.label}` : "");
    /* Each bespoke line excuses one raw control, the one it names, in this state's markup. */
    const left = excused.map((one) => ({ ...one }));
    for (const el of state.elements ?? []) {
      for (const value of Object.values(el.read ?? {})) if (isNew(value)) newCopy.push(value.replace(/\s+/g, " ").trim());
      /* A part of today's screen shown again is the product's own drawing: its classes, styles and controls are today's. */
      if (el.real) continue;
      if (el.tag === "script") at("a <script> element: an option is markup, and behavior comes from the app (window.__canvasApp)");
      {
        for (const name of el.handlers ?? []) at(`an inline event handler (${name}): an option is markup, and behavior comes from the app (window.__canvasApp)`);
        if (el.picture) at(`a picture carried as data (<${el.tag}>): a picture standing in for the screen is a drawing, so build it with the product's own parts`);
        if (el.svgDrawn) at("a drawn <svg> picture standing in for UI: draw it with the product's own parts and icons");
        if (el.painted) at(`a <${el.tag}> of its own: a surface painted by script or holding another page is a drawing, so build it with the product's own parts`);
      }
      if (el.tag === "style" || (el.tag === "link" && /stylesheet/i.test(el.rel ?? "stylesheet")))
        at(`a <${el.tag}> element: an option draws with the product's own stylesheet, so it brings none of its own: build the look in the product's own code`);
      for (const name of el.classes ?? []) if (!known.has(name)) unknown.add(name);
      if (el.style && !onlyCustomProperties(el.style))
        at(`a style attribute (${el.style.trim()}): colors and sizes come from the product's classes; only a custom property (--name: value) may hand them a value${on(el)}`);
      const job = elementJob({ tag: el.tag, type: el.type });
      const roleJob = el.role ? elementJob({ role: el.role }) : null;
      const wanted = [job, roleJob].filter((one) => one && (jobs[one] ?? []).length > 0);
      const placed = (contexts[el.tag] ?? []).some((name) => (el.inside ?? []).includes(name));
      if (wanted.length > 0 && !placed && !wanted.some((one) => jobs[one].some((name) => (el.classes ?? []).includes(name)))) {
        const named = left.findIndex((one) => one.tag === el.tag && (one.classes === null || one.classes.join(" ") === (el.classes ?? []).join(" ")));
        if (named >= 0) left.splice(named, 1);
        else at(`a <${el.tag}> with none of the product's ${wanted[0]} classes (${jobs[wanted[0]].join(", ")}): draw it with the product's part, or say why this one is one of a kind (// design-canvas:bespoke <why>)${on(el)}`);
      }
    }
    for (const name of unknown) at(`uses the class "${name}", which the product's CSS does not define: build the look in the product's own code`);
    for (const one of state.page?.stylesheets ?? [])
      if (/^(?:style|link)$/.test(one)) at(`adds a <${one}> to the page: an option draws with the product's own stylesheet, so it brings none of its own: build the look in the product's own code`);
      else if (/^change/.test(one)) at(`changes the product's stylesheet by script (insertRule or an edited rule): an option draws with the product's own stylesheet as it is: build the look in the product's own code`);
      else if (/turned off/.test(one)) at(`turns the product's stylesheet off: an option draws with the product's own stylesheet as it is: build the look in the product's own code`);
      else at(`adopts a stylesheet of its own (adoptedStyleSheets): an option draws with the product's own stylesheet, so it brings none of its own: build the look in the product's own code`);
    if (state.page?.restyled)
      at(`sets a style on the real screen (${state.page.restyled.trim()}), hiding or restyling it from outside: build the look in the product's own code`);
    for (const line of state.page?.outside ?? []) at(line);
    if (wholeScreen) {
      const mine = (state.elements ?? []).filter((el) => !el.real && !el.wraps);
      const own = mine.length + (state.texts ?? []).length;
      const named = mine.slice(0, 3).map((el) => el.label ?? `<${el.tag}>`).join(", ");
      const share = ownShare !== null && !isWholeScreen(region) ? ownShare : typeof region?.dom === "number" ? region.dom : (region?.area ?? 0);
      const what = ownShare !== null && !isWholeScreen(region) ? `the option's own drawing, put ${replace} the map's "at" (${region?.at ?? question.at}), is` : `the map's "at" (${region.at}) is`;
      if (own > 0)
        at(
          `${what} ${Math.round(share * 100)}% of the screen, so this option draws over the whole screen instead of inside it (${own} element(s) and words of its own${named ? `, first ${named}` : ""}): ` +
            `build the look in the product's own code, as product CSS on today's screen, or as the app's own drawing in that look, switched on by \`export const look = "<name>"\``,
        );
    }
    for (const text of state.texts ?? []) if (isNew(text)) newCopy.push(text);
  }
  return { problems, newCopy: [...new Set(newCopy)], states: rendered, fields, page };
}

/* The browser the checks share while they run one after another, closed once none has needed it for a moment. */
let lintBrowser = null;
const IDLE_MS = 1500;

async function withBrowser(work) {
  if (!lintBrowser) {
    const { chromium } = await import("playwright");
    lintBrowser = { browser: launchTracked(chromium, {}, { who: "option-check" }), users: 0, timer: null };
  }
  const own = lintBrowser;
  clearTimeout(own.timer);
  own.users += 1;
  try {
    return await work(await own.browser);
  } finally {
    own.users -= 1;
    if (own.users === 0) {
      own.timer = setTimeout(() => {
        if (lintBrowser !== own || own.users > 0) return;
        lintBrowser = null;
        own.browser.then((browser) => closeBrowser(browser)).catch(() => undefined);
      }, IDLE_MS);
      own.timer.unref?.();
    }
  }
}

/** Close the shared browser now, for a command about to end: waiting for the idle timer would hold the command open. */
export async function closeLintBrowser() {
  const own = lintBrowser;
  if (!own) return;
  lintBrowser = null;
  clearTimeout(own.timer);
  await own.browser.then((browser) => closeBrowser(browser)).catch(() => undefined);
}

/** Attributes whose value a person reads (as option-lint.mjs reads them in a .tsx option). */
const READ = ["label", "title", "placeholder", "aria-label", "description", "alt", "heading", "text"];

/** The app's own functions where no real screen is open (an option on a page of its own): each stands in, drawing an empty element. */
const APP_STAND_IN = `window.__canvasApp = window.__canvasApp || new Proxy({}, { get: () => () => document.createElement("div") });`;

/** The option file bundled for the page: `{ code, files }` (`files`: the exploration files it imports), or `{ problems }`. */
async function bundleOption({ root, file, text, exploreDir }) {
  const esbuild = await import("esbuild");
  const where = rel(root, file);
  const outside = (spec) =>
    `imports "${spec}", which is outside this exploration's folder: an option is bundled into the canvas's runtime, apart from the app, so it imports only its exploration's files, and the app's own functions reach it through window.__canvasApp (one design-canvas:local line in the app)`;
  try {
    const result = await esbuild.build({
      stdin: { contents: text, resolveDir: path.dirname(file), sourcefile: path.basename(file), loader: "js" },
      bundle: true,
      write: false,
      format: "iife",
      globalName: "__canvasOption",
      platform: "browser",
      target: "es2020",
      logLevel: "silent",
      absWorkingDir: root,
      metafile: true,
      plugins: [explorationOnly(exploreDir, outside)],
    });
    const files = Object.keys(result.metafile?.inputs ?? {})
      .filter((one) => one !== "<stdin>")
      .map((one) => path.resolve(root, one));
    return { code: result.outputFiles[0].text, files };
  } catch (error) {
    const errors = error?.errors?.length ? error.errors : [{ text: String(error?.message ?? error) }];
    return {
      problems: errors.map((one) => {
        const line = one.location?.line ? `:${one.location.line}` : "";
        const said = one.pluginName ? one.text : /^Could not resolve/.test(one.text) ? `${one.text}: no such file in this exploration` : `does not parse: ${one.text}`;
        return `${where}${line}: ${said}`;
      }),
    };
  }
}

/** An esbuild plugin that lets an option import only its own exploration's files. */
function explorationOnly(exploreDir, outside) {
  return {
    name: "exploration-only",
    setup(build) {
      build.onResolve({ filter: /.*/ }, (args) => {
        if (args.kind === "entry-point" || args.namespace === "design-canvas-option") return undefined;
        const at = path.resolve(args.resolveDir, args.path);
        if (/^[./]/.test(args.path) && (at === exploreDir || at.startsWith(exploreDir + path.sep))) return undefined;
        return { errors: [{ text: outside(args.path) }] };
      });
    },
  };
}

/* Runs in a blank page: the option's exports as plain data. */
function exportsInPage() {
  const mod = window.__canvasOption;
  if (!mod) return { error: "the file did not run as a module that exports `option` and `states`" };
  const fields = mod.option && typeof mod.option === "object" ? Object.fromEntries(Object.entries(mod.option).filter(([, value]) => typeof value === "string")) : null;
  const given = mod.states && typeof mod.states === "object" ? mod.states : null;
  const page = mod.page === undefined ? null : typeof mod.page === "boolean" || typeof mod.page === "string" ? mod.page : String(mod.page);
  const look = mod.look === undefined || mod.look === null ? null : String(mod.look);
  return { fields, statesGiven: Boolean(given), stateNames: Object.keys(given ?? {}), replace: mod.replace === undefined || mod.replace === null ? null : String(mod.replace), page, look };
}

/** What the option file exports, read in a blank page of its own: `{ fields, statesGiven, stateNames, replace, page }` or `{ error }`. */
async function readExports(code) {
  return withBrowser(async (browser) => {
    const context = await browser.newContext();
    try {
      const page = await context.newPage();
      await page.route("**/*", (route) => route.abort());
      const thrown = [];
      page.on("pageerror", (error) => thrown.push(`${error?.name ?? "Error"}: ${error?.message ?? error}`));
      await page.setContent("<!doctype html><html><head></head><body></body></html>");
      await page.addScriptTag({ content: APP_STAND_IN });
      await page.addScriptTag({ content: code }).catch(() => undefined);
      const report = await page.evaluate(exportsInPage);
      if (report.error && thrown.length > 0) report.error = `the file threw as it loaded: ${thrown[0]}`;
      return report;
    } finally {
      await context.close().catch(() => undefined);
    }
  });
}

/* ------------------------------------------------------------------ the real screen, opened as the capture opens it */

const MIME = { ".html": "text/html", ".htm": "text/html", ".css": "text/css", ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif", ".woff2": "font/woff2", ".woff": "font/woff", ".ico": "image/x-icon" };
/**
 * The answer to a request for one of the app's own files, read from the served folder on disk (`servedFolderOf`), so a plain app
 * needs nothing listening: `(route) => Promise`, fulfilling the file, or a 404 for a path outside the folder or no file there.
 * Shared by the option check's pages and the craft check (`serveFromFiles`).
 */
export function servedFileAnswer(root, served = path.resolve(root, servedFolderOf(root))) {
  return (route) => {
    let pathname = decodeURIComponent(new URL(route.request().url()).pathname);
    if (pathname.endsWith("/")) pathname += "index.html";
    const file = path.resolve(served, `.${pathname}`);
    if (!file.startsWith(served + path.sep) || !existsSync(file) || !statSync(file).isFile()) return route.fulfill({ status: 404, body: "" });
    /* Text is answered as UTF-8, as a static server answers it, so a page with no charset of its own reads its words right. */
    const type = MIME[path.extname(file).toLowerCase()] ?? "application/octet-stream";
    return route.fulfill({ status: 200, body: readFileSync(file), contentType: /^text\/|json|svg/.test(type) ? `${type}; charset=utf-8` : type });
  };
}

/**
 * Every read a page or context makes of the app's own origin answered from the served folder on disk (`servedFileAnswer`). A
 * request to another origin is never seen here, and a write to the app's origin falls back to the routes below this one (the
 * write guard), so only the app's files change where they come from.
 */
export async function serveFromFiles(target, { root, origin }) {
  const answer = servedFileAnswer(root);
  const own = new URL(origin).origin;
  await target.route(
    (url) => url.origin === own,
    (route) => (["GET", "HEAD"].includes(route.request().method()) ? answer(route) : route.fallback()),
  );
}

/** The address the checked pages are served at when the project names none: the one a to-do suggests (`SERVE_PORT`). */
const FALLBACK_ORIGIN = `http://localhost:${SERVE_PORT}`;
/**
 * What the check's pages do with a request to another host than the app's, as the capture does (`readVerdict` in network.mjs):
 * "load" for the page's own parts (a chart library, a stylesheet or a font from a CDN), "offline" for data, which fails as when
 * there is no connection, or null for a request to the app's own address, which the check serves from the project's files.
 * A write never leaves the check's page, whatever its host or kind (a local API, a host the project may read from, a form posted
 * as a document, a GraphQL save sent as a read): the capture holds writes with its own guard, and this page has only this one,
 * so the project's `allowWrites` does not apply here.
 */
export function otherHost(request, origin) {
  if (new URL(request.url()).origin === origin) return null;
  if (writeVerdict(request, { origin, allowed: [] }).write) return "offline";
  return readVerdict(request, { origins: [origin] }).refuse ? "offline" : "load";
}

/** How long the check waits for a page to hold still before it reads it (`settleSheets`). */
const SETTLE_MS = 8_000;

/**
 * A read from another host answered from the run's kept answers: a page's own part (a font, a CDN script or stylesheet, an
 * image) by `servePart`, data by `serveOutside`, anything else sent on as it is.
 */
async function keptOutside(route, origin) {
  const { isOutsidePart, isOutsideRead } = await import("../network.mjs");
  const { servePart, serveOutside } = await import("../outside-reads.mjs");
  const request = route.request();
  const sendOn = () => route.continue().catch(() => undefined);
  try {
    if (isOutsidePart(request, { origins: [origin] })) return await servePart(route);
    if (isOutsideRead(request, { origins: [origin] })) return await serveOutside(route);
  } catch {
    return sendOn();
  }
  return sendOn();
}

/** The page a blank check (an option with no real screen to stand in) opens. */
const BLANK_ROUTE = "/__design-canvas-blank.html";
/** The element of the blank page an option is put in. */
const BLANK_AT = "css=#design-canvas-host";

/** What a project gives every checked page: its settings, the runtime parts it has, its dismissals. */
async function screenSetup({ root, canvasDir, slug }) {
  const { readSettingsSafe } = await import("../project-settings.mjs");
  const settings = readSettingsSafe(canvasDir).settings ?? readJson(path.join(canvasDir, "settings.json")) ?? {};
  const { STATES_FILE, HOST_BRIDGE_FILE } = await import("../runtime-bundle.mjs");
  const states = existsSync(path.join(root, STATES_FILE)) ? path.join(root, STATES_FILE) : null;
  const hostBridge = existsSync(path.join(root, HOST_BRIDGE_FILE)) ? path.join(root, HOST_BRIDGE_FILE) : null;
  /* The project's dismissals (browser-guards.mjs `loadDismissals`, read here without its stop on a broken file): seeds planted,
     clicks for a step that closes a welcome. */
  const { parseDismissals } = await import("../browser-guards.mjs");
  const raw = readJson(path.join(canvasDir, "dismiss.json"));
  const { seeds, clicks } = raw ? parseDismissals(raw, slug) : { seeds: {}, clicks: [] };
  const dismissals = { seeds, clicks };
  let origin = FALLBACK_ORIGIN;
  try {
    if (settings.appUrl) origin = new URL(settings.appUrl).origin;
  } catch {
    /* Not an address: the fallback. */
  }
  /* The hosts the pages may read from, as the capture reads the same settings (`loadSettings`). */
  const { allowReads } = await import("../network.mjs");
  allowReads({ apps: [settings.appUrl, ...Object.values(settings.apps ?? {})].filter(Boolean), hosts: settings.allowReads ?? [] });
  /* Each device's size as the project's canvases declare it, which the round's frames are taken at (`roundFrames`). */
  const { declaredDevices } = await import("../explore-map.mjs");
  const devices = slug ? await declaredDevices(canvasDir, slug) : {};
  return { settings, states, hostBridge, dismissals, origin, devices };
}

/**
 * The canvas runtime as one page script, bundled as runtime-bundle.mjs bundles it, with this option's text in place of its file
 * (the hook checks an edit before it is written): `option` is `{ name, file, text, at }`, or null for today's screen alone.
 */
async function runtimeCode({ root, setup, option, exploreDir }) {
  const esbuild = await import("esbuild");
  const { RUNTIME_FILE } = await import("../runtime-bundle.mjs");
  const lines = [`import { start } from ${JSON.stringify(RUNTIME_FILE)};`];
  if (setup.states) lines.push(`import * as statesModule from ${JSON.stringify(setup.states)};`);
  if (option) lines.push(`import * as option0 from ${JSON.stringify(option.file)};`);
  if (setup.hostBridge) lines.push(`import * as bridgeModule from ${JSON.stringify(setup.hostBridge)};`);
  const pick = (name, key) => `(${name}.${key} ?? ${name}.default?.${key})`;
  const parts = [
    setup.states ? `states: ${pick("statesModule", "STATES")} ?? null` : "states: null",
    `options: {${option ? `${JSON.stringify(option.name)}: { module: option0, at: ${JSON.stringify(option.at)} }` : ""}}`,
    setup.hostBridge ? `hostBridge: { expose: ${pick("bridgeModule", "expose")}, tauri: ${pick("bridgeModule", "tauri")} }` : "hostBridge: null",
  ];
  lines.push(`start(window.__designCanvasRuntimeConfig || {}, { ${parts.join(", ")} });`);
  const plugins = [];
  if (option)
    plugins.push({
      name: "option-text",
      setup(build) {
        build.onLoad({ filter: /.*/ }, (args) => (path.resolve(args.path) === path.resolve(option.file) ? { contents: option.text, loader: "js", resolveDir: path.dirname(option.file) } : undefined));
      },
    });
  const built = await esbuild.build({
    stdin: { contents: lines.join("\n"), resolveDir: path.dirname(RUNTIME_FILE), sourcefile: "design-canvas-runtime.js", loader: "js" },
    bundle: true,
    format: "iife",
    platform: "browser",
    target: "es2020",
    write: false,
    logLevel: "silent",
    absWorkingDir: root,
    plugins,
  });
  return built.outputFiles[0].text;
}

/**
 * The size a question's frames are taken at: its own `viewport`, else its device's size as the project's canvases declare it, else
 * the device's default (`DEVICE_VIEWPORTS`), the desktop's when it names no device. The settings' `devices` say how a device is
 * used (touch, phone only), never its size, so an entry there with no size never stands in for one.
 */
const sizeOf = (question, setup) => {
  const own = question?.viewport;
  if (Number.isInteger(own?.w) && Number.isInteger(own?.h)) return own;
  if (!["phone", "tablet"].includes(question?.device)) return { w: 1280, h: 800 };
  const declared = setup?.devices?.[question.device];
  return Number.isInteger(declared?.w) && Number.isInteger(declared?.h) ? declared : DEVICE_VIEWPORTS[question.device];
};

/**
 * A page of the app opened as the capture opens a frame of it, in a context of its own: the question's size and touch, the
 * project's storage and clock, the dismissals' seeds, the canvas's marks (`__designCanvasCapture`, no webdriver), the slow timers
 * held as on an option frame, and the runtime script. Files come from the served folder at the app's own address
 * (nothing leaves the machine); the question's `today.network` rules answer as on the frame. Then its steps. Returns
 * `{ page, context, control, said, thrown }` or `{ error }`.
 */
async function openScreen(browser, { root, question, setup, script, address, steps, blank = null }) {
  const { frameClock, frameStorage, runtimeScript, touchContext, touchOf } = await import("../runtime-bundle.mjs");
  const { HOLD_SLOW_TIMERS, SLOW_TIMER_MS } = await import("../shoot.mjs");
  const { seedDismissals } = await import("../browser-guards.mjs");
  const { applyNetwork, mergeNetwork } = await import("../network.mjs");
  const { parseSteps, runSteps } = await import("../steps.mjs");
  /* A step the check cannot replay is refused before anything opens, as the capture refuses it: never skipped. */
  try {
    parseSteps(steps ?? [], "today");
  } catch (error) {
    return { error: String(error?.message ?? error).split("\n")[0] };
  }
  const { parseClock } = await import("../runtime/canvas-runtime.js");
  const size = sizeOf(question, setup);
  const touch = touchOf({ device: question?.device }, setup.settings);
  const context = await browser.newContext({ viewport: { width: size.w, height: size.h }, serviceWorkers: "block", ...(touch ? touchContext(touch) : {}) });
  const said = [];
  const thrown = [];
  try {
    /* A socket never meets a route: every one the checked page opens is answered here and closed, to any host. The page is read
       from the project's files, so a socket has nothing of its own to reach, and one to another host could send a write. */
    await context.routeWebSocket?.(() => true, (socket) => socket.close().catch(() => undefined));
    const clock = frameClock(null, setup.settings);
    if (clock !== null && !Number.isNaN(parseClock(clock))) await context.clock.install({ time: parseClock(clock) });
    await context.addInitScript(() => {
      window.__designCanvasCapture = true;
      Object.defineProperty(Navigator.prototype, "webdriver", { get: () => false, configurable: true });
    });
    await context.addInitScript(HOLD_SLOW_TIMERS, SLOW_TIMER_MS);
    let storage = null;
    try {
      storage = frameStorage({ id: question?.id ?? "today" }, setup.settings, root);
    } catch {
      storage = null;
    }
    if (storage && Object.keys(storage.local).length > 0)
      await context.addInitScript((values) => {
        try {
          for (const [key, value] of Object.entries(values)) if (window.localStorage.getItem(key) === null) window.localStorage.setItem(key, value);
        } catch {
          /* A document with no storage. */
        }
      }, storage.local);
    await seedDismissals(context, setup.dismissals.seeds ?? {});
    if (blank) await context.addInitScript({ content: APP_STAND_IN });
    if (script) await context.addInitScript({ content: runtimeScript(script, { storage: { session: storage?.session ?? {} } }) });
    const page = await context.newPage();
    watchSheets(page);
    page.on("pageerror", (error) => thrown.push(`${error?.name ?? "Error"}: ${error?.message ?? error}`));
    page.on("console", (message) => {
      if (message.type() === "error" && message.text().startsWith("design-canvas: ")) said.push(message.text().slice("design-canvas: ".length));
    });
    const answer = servedFileAnswer(root);
    await page.route("**/*", (route) => {
      const url = new URL(route.request().url());
      /* Another host, as the capture treats it (`readVerdict` in network.mjs): the page's own parts load from it (a chart library or
         a font from a CDN), so the checked page is drawn as the frame is; data from it fails as offline, as on the frame. */
      const how = otherHost(route.request(), setup.origin);
      if (how === "offline") return route.abort("internetdisconnected");
      /* Read from another host as the capture reads it: the run's first answer is kept and every later page of the run gets the
         same one (outside-reads.mjs), so today's page and the option's never differ by what a host sent or how fast. */
      if (how === "load") return keptOutside(route, setup.origin);
      if (blank && url.pathname === BLANK_ROUTE) return route.fulfill({ status: 200, contentType: "text/html", body: blank });
      return answer(route);
    });
    const control = await applyNetwork(page, mergeNetwork(undefined, question?.today?.network ?? []));
    try {
      await page.goto(new URL(address, setup.origin).href, { waitUntil: "load", timeout: 30_000 });
    } catch (error) {
      await context.close().catch(() => undefined);
      return { error: `the page ${address} did not load: ${String(error?.message ?? error).split("\n")[0]}` };
    }
    try {
      await runSteps(page, steps ?? [], { dismissals: setup.dismissals });
    } catch (error) {
      await context.close().catch(() => undefined);
      return { error: String(error?.message ?? error).split("\n")[0] };
    }
    await page.waitForLoadState("networkidle", { timeout: 3_000 }).catch(() => undefined);
    await page.waitForTimeout(400);
    return { page, context, control, said, thrown };
  } catch (error) {
    await context.close().catch(() => undefined);
    return { error: String(error?.message ?? error).split("\n")[0] };
  }
}

/* ------------------------------------------------------------------ what a page shows, read from outside the page */

/** The computed styles a snapshot keeps: whether an element is drawn at all. */
const STYLE_KEYS = ["display", "visibility", "opacity"];


/* The page's document as the browser holds it, read through the DevTools protocol (`snapshotOf` and `treeOf` in visual-world.mjs),
   so nothing a page's script does to its own DOM functions can change what is read. */

/* The stylesheet requests, and all requests, each checked page has in flight, read from the browser's side, out of the page's reach. */
const sheetRequests = new WeakMap();
const allRequests = new WeakMap();

/** Follow a page's requests from now on, for `settleSheets`: its stylesheets, and every request (a look's late data or icons). */
export function watchSheets(page) {
  const pending = new Set();
  const every = new Set();
  sheetRequests.set(page, pending);
  allRequests.set(page, every);
  page.on("request", (request) => {
    if (request.resourceType() === "stylesheet") pending.add(request);
    every.add(request);
  });
  for (const done of ["requestfinished", "requestfailed"])
    page.on(done, (request) => {
      pending.delete(request);
      every.delete(request);
    });
}

/**
 * Wait until the page has arrived, at most `ms`: no stylesheet request of the page in flight (an @import's and a late <link>'s
 * too, on a page `watchSheets` follows), the page's sheets the same over two reads, and the fonts they name loaded; and, on a
 * followed page, no request of any kind in flight, no short timer left to fire and the document unchanged over those reads. A
 * sheet, an icon set or data still on its way when the check reads the page would read as a change on one run and not the next,
 * so today's page and the option's are each read once they hold still.
 */
export async function settleSheets(page, ms = SETTLE_MS) {
  const ends = Date.now() + ms;
  const pending = sheetRequests.get(page);
  const every = allRequests.get(page);
  const read = () =>
    page
      .evaluate(() => {
        /* Changes to the document since the first read, counted by an observer kept on the page under a private key. */
        const key = Symbol.for("design-canvas.check.mutations");
        if (!window[key]) {
          const box = { n: 0 };
          new MutationObserver((records) => (box.n += records.length)).observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
          window[key] = box;
        }
        const timers = typeof window.__canvasPending === "function" ? window.__canvasPending() : 0;
        const dom = `${window[key].n}:${timers}`;
        const sheetOf = (sheet) => {
          try {
            return [...sheet.cssRules].map((rule) => (rule instanceof CSSImportRule ? `@${rule.styleSheet ? sheetOf(rule.styleSheet) : "-"}` : "r")).join("");
          } catch {
            /* Another origin's sheet: its rules are not readable. */
            return "?";
          }
        };
        return `${dom}|${[...document.querySelectorAll('link[rel~="stylesheet"]')].map((link) => (link.sheet ? "s" : "-")).join("")}|${[...document.styleSheets].map(sheetOf).join(",")}`;
      })
      .catch(() => null);
  let last = await read();
  let quiet = 0;
  while (Date.now() < ends && last !== null) {
    await new Promise((resolve) => setTimeout(resolve, 100));
    const now = await read();
    quiet = now === last ? quiet + 1 : 0;
    last = now;
    /* Followed: settled once nothing is in flight, no short timer is left and the page held still. Not followed: after a few quiet reads. */
    const idle = !pending || (pending.size === 0 && (every?.size ?? 0) === 0 && /^\d+:0\|/.test(now ?? ""));
    if (pending ? idle && quiet >= 2 : quiet >= 4) break;
  }
  await page.evaluate((limit) => Promise.race([document.fonts?.ready, new Promise((resolve) => setTimeout(resolve, limit))]), Math.max(0, ends - Date.now())).catch(() => undefined);
}

/**
 * The product's sheets the option changed: for each element that owns sheets on both pages (a <style>, a <link> and the sheets it
 * @imports), its sheets compared by their text as a set, so one owner holding several sheets, in any order, is read as it is.
 * A sheet whose text today's same owner does not hold is "change", and one turned off "turned off". `pairs` maps each node of the
 * option's page to today's (`compareScreens`).
 */
export function productSheetChanges({ today, todayTree, sheets, tree, pairs }) {
  const out = [];
  const backendOf = new Map(todayTree.nodes.map((node) => [node, node.backend]));
  const ownerOf = new Map(tree.nodes.map((node) => [node.backend, node]));
  const todayBy = new Map();
  for (const sheet of today) if (!sheet.constructed && sheet.owner !== null) (todayBy.get(sheet.owner) ?? todayBy.set(sheet.owner, []).get(sheet.owner)).push(sheet);
  for (const sheet of sheets) {
    if (sheet.constructed) continue;
    const node = ownerOf.get(sheet.owner);
    const was = node && pairs.has(node) ? todayBy.get(backendOf.get(pairs.get(node))) : null;
    if (!was) continue;
    const same = was.filter((one) => one.text === sheet.text);
    if (same.length === 0) out.push("change");
    else if (same.every((one) => one.disabled !== sheet.disabled)) out.push("turned off");
  }
  return out;
}

/** Every stylesheet the page holds, as the browser's style engine has it now (a sheet edited by script is read as edited). */
async function sheetsOf(page) {
  const cdp = await page.context().newCDPSession(page);
  const headers = [];
  cdp.on("CSS.styleSheetAdded", (event) => headers.push(event.header));
  try {
    await cdp.send("DOM.enable");
    await cdp.send("CSS.enable");
    const out = [];
    for (const header of headers) {
      if (header.origin !== "regular") continue;
      let text = "";
      try {
        text = (await cdp.send("CSS.getStyleSheetText", { styleSheetId: header.styleSheetId })).text;
      } catch {
        /* Gone since: no text. */
      }
      out.push({ text, constructed: Boolean(header.isConstructed), owner: header.ownerNode ?? null, disabled: Boolean(header.disabled) });
    }
    /* The browser keeps no source text for a linked sheet it fetched before the check looked, so a document's own sheets are read
       as their rules now are, each @import's sheet under the element that imports it. */
    const ruled = await ruleTexts(cdp).catch(() => null);
    return ruled ? [...ruled, ...out.filter((one) => one.constructed)] : out;
  } finally {
    await cdp.detach().catch(() => undefined);
  }
}

/**
 * The document's own stylesheets as the style engine holds them now, read in a script world of the check's own (the page's
 * scripts cannot reach it or change what it reads): `[{ owner, text, disabled, constructed: false }]`, `owner` the owning
 * element's backend id, `text` every rule's text, an @imported sheet's included, so a rule added or edited by script reads as a
 * change. A sheet from another origin, whose rules are not readable, is its address.
 */
async function ruleTexts(cdp) {
  const { frameTree } = await cdp.send("Page.getFrameTree");
  const { executionContextId } = await cdp.send("Page.createIsolatedWorld", { frameId: frameTree.frame.id, worldName: "design-canvas-sheets", grantUniveralAccess: false });
  const read = await cdp.send("Runtime.evaluate", {
    contextId: executionContextId,
    returnByValue: false,
    expression: `(() => {
      const out = [];
      const walk = (sheet, owner) => {
        let rules = null;
        try { rules = [...sheet.cssRules]; } catch { rules = null; }
        out.push({ owner, text: rules ? rules.map((rule) => rule.cssText).join("\\n") : "@from " + (sheet.href || ""), disabled: sheet.disabled });
        for (const rule of rules || []) if (rule instanceof CSSImportRule && rule.styleSheet) walk(rule.styleSheet, owner);
      };
      for (const sheet of document.styleSheets) walk(sheet, sheet.ownerNode);
      return out;
    })()`,
  });
  const objectId = read.result?.objectId;
  if (!objectId) return null;
  const sheets = [];
  const { result: items } = await cdp.send("Runtime.getProperties", { objectId, ownProperties: true });
  for (const item of items.filter((one) => /^\d+$/.test(one.name))) {
    const { result: fields } = await cdp.send("Runtime.getProperties", { objectId: item.value.objectId, ownProperties: true });
    const field = (name) => fields.find((one) => one.name === name)?.value;
    let owner = null;
    const node = field("owner");
    if (node?.objectId) owner = (await cdp.send("DOM.describeNode", { objectId: node.objectId }).catch(() => null))?.node?.backendNodeId ?? null;
    sheets.push({ owner, text: String(field("text")?.value ?? ""), disabled: Boolean(field("disabled")?.value), constructed: false });
  }
  await cdp.send("Runtime.releaseObject", { objectId }).catch(() => undefined);
  return sheets;
}

const classList = (node) => String(node?.attrs?.class ?? "").split(/\s+/).filter(Boolean);
/** An element as a person reading a refusal finds it: `<section.hero>`, `<main#main.budget>`. */
const describe = (node) => (node?.type === 3 ? `the words "${node.value.trim().slice(0, 40)}"` : `<${node?.tag ?? "?"}${node?.attrs?.id ? `#${node.attrs.id}` : ""}${classList(node).map((one) => `.${one}`).join("")}>`);
/** The page's width in a snapshot, CSS pixels. */
const pageWidth = (tree) => tree.nodes.find((one) => one.tag === "html")?.layout?.box?.[2] ?? tree.nodes.find((one) => one.tag === "body")?.layout?.box?.[2] ?? 0;
/** Elements that hold no drawing: the document's head and what runs or describes it. */
const UNDRAWN = new Set(["head", "script", "style", "link", "meta", "template", "noscript", "title", "base"]);

/**
 * How much of the page an element is, counted so a list of repeated rows counts as one row: each element is one, and among the
 * children of one parent, those of the same shape (tag, classes and the shapes of what they hold) count once. Only drawn elements
 * count (`layout`). The page's share an element has is its count over the body's (`dom`); `area` its box over the page's.
 */
function shapeCounts(root) {
  const shape = new Map();
  const count = new Map();
  const visit = (node) => {
    if (node.type !== 1 || UNDRAWN.has(node.tag)) {
      shape.set(node, "");
      count.set(node, 0);
      return;
    }
    const kids = node.children.filter((one) => one.type === 1);
    for (const one of kids) visit(one);
    const seen = new Map();
    for (const one of kids) if (count.get(one) > 0 && !seen.has(shape.get(one))) seen.set(shape.get(one), count.get(one));
    shape.set(node, `${node.tag}.${classList(node).sort().join(".")}(${[...seen.keys()].sort().join(",")})`);
    count.set(node, (node.layout ? 1 : 0) + [...seen.values()].reduce((sum, one) => sum + one, 0));
  };
  visit(root);
  return count;
}

/** The share of the page an element is (see `shapeCounts`): `{ dom, area, elements }`. */
function regionOf(tree, element) {
  const body = tree.nodes.find((one) => one.tag === "body") ?? tree.root;
  const html = tree.nodes.find((one) => one.tag === "html");
  const counts = shapeCounts(body);
  const all = counts.get(body) ?? 0;
  const own = counts.get(element) ?? 0;
  const page = html?.layout?.box ?? body.layout?.box ?? [0, 0, 1, 1];
  const box = element.layout?.box ?? [0, 0, 0, 0];
  const w = Math.max(page[2], 1);
  const h = Math.max(page[3], 1);
  const area = (Math.max(0, Math.min(w, box[0] + box[2]) - Math.max(0, box[0])) * Math.max(0, Math.min(h, box[1] + box[3]) - Math.max(0, box[1]))) / (w * h);
  return { dom: all > 0 ? Math.round((own / all) * 100) / 100 : 0, area: Math.round(area * 100) / 100, elements: own };
}

/* ------------------------------------------------------------------ the option's page against today's */

/** The same children of one parent in two snapshots, by their shape: `[[b, o], ...]` and what each side has alone (a longest common run). */
function alignChildren(before, after) {
  const key = (node) => (node.type === 3 ? `#${node.value.trim()}` : `${node.tag}#${node.attrs.id ?? ""}.${node.attrs.class ?? ""}`);
  const a = before.map(key);
  const b = after.map(key);
  if (a.length * b.length > 4_000_000) {
    const pairs = [];
    const n = Math.min(before.length, after.length);
    for (let k = 0; k < n; k += 1) pairs.push([before[k], after[k]]);
    return { pairs, gone: before.slice(n), added: after.slice(n) };
  }
  const table = Array.from({ length: a.length + 1 }, () => new Uint32Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i -= 1) for (let j = b.length - 1; j >= 0; j -= 1) table[i][j] = a[i] === b[j] ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1]);
  const pairs = [];
  const gone = [];
  const added = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      pairs.push([before[i], after[j]]);
      i += 1;
      j += 1;
    } else if (table[i + 1][j] >= table[i][j + 1]) gone.push(before[i++]);
    else added.push(after[j++]);
  }
  while (i < a.length) gone.push(before[i++]);
  while (j < b.length) added.push(after[j++]);
  return { pairs, gone, added };
}

/**
 * Every difference between today's screen (`base`) and the same screen with the option in place (`opt`), beside the one the
 * runtime makes: the option's own element (`mark`) put before, after or inside the element the map's `at` names (`anchor`, a node
 * of `base`), which is hidden (`replace` "element") or emptied ("inside"). Returns `{ placed, pairs, records }`: `placed` the
 * option's element in `opt` (null when the runtime put nothing there), `pairs` each node of `opt` with its node of `base`, and
 * `records` each other difference: `{ kind, b, o, name?, before?, after? }`, `b` the node of `base` it concerns (for an element
 * added or removed, its parent).
 */
function compareScreens({ base, opt, anchor, replace, mark, ignore = () => false }) {
  const records = [];
  const pairs = new Map();
  let placed = null;
  const host = replace === "inside" ? anchor : anchor?.parent;
  const visit = (b, o, hidden) => {
    pairs.set(o, b);
    if (b.type === 3) {
      if (b.value.trim() !== o.value.trim()) records.push({ kind: "text", b, o });
      return;
    }
    if (b.type === 1) {
      const isAnchor = b === anchor && replace === "element";
      for (const name of new Set([...Object.keys(b.attrs), ...Object.keys(o.attrs)])) {
        if (ignore(name) || (isAnchor && (name === "style" || name === "data-canvas-replaced"))) continue;
        if ((b.attrs[name] ?? null) !== (o.attrs[name] ?? null)) records.push({ kind: "attr", b, o, name, before: b.attrs[name] ?? null, after: o.attrs[name] ?? null });
      }
      if ((b.input?.value ?? null) !== (o.input?.value ?? null) || Boolean(b.input?.checked) !== Boolean(o.input?.checked)) records.push({ kind: "input", b, o });
      if (!hidden && !isAnchor) {
        if (b.layout && !o.layout) records.push({ kind: "hidden", b, o });
        else if (!b.layout && o.layout && !UNDRAWN.has(b.tag)) records.push({ kind: "shown", b, o });
        else if (b.layout && o.layout)
          for (const key of STYLE_KEYS) if (b.layout.styles[key] !== o.layout.styles[key]) records.push({ kind: "restyled", b, o, name: key, before: b.layout.styles[key], after: o.layout.styles[key] });
      }
    }
    let after = o.children;
    if (b === host && mark) {
      const at = after.findIndex((one) => one.type === 1 && one.attrs["data-explore-state"] === mark);
      if (at >= 0) {
        placed = after[at];
        after = after.filter((_, k) => k !== at);
      }
    }
    /* The element an "inside" option replaces the content of holds the option alone. */
    if (b === anchor && replace === "inside") {
      for (const one of after) records.push({ kind: "added", b, o: one });
      return;
    }
    const { pairs: same, gone, added } = alignChildren(b.children, after);
    for (const [one, other] of same) visit(one, other, hidden || (b === anchor && replace === "element"));
    for (const one of added) records.push({ kind: "added", b, o: one });
    for (const one of gone) records.push({ kind: "removed", b, gone: one });
  };
  visit(base.root, opt.root, false);
  return { placed, pairs, records };
}

/** The key each record is known by, so a difference today's own page makes over time (a clock, a toast) is told from the option's. */
const recordKey = (record) => (record.kind === "added" || record.kind === "removed" ? `kids:${record.b.i}` : `${record.kind}:${record.b.i}:${record.name ?? ""}`);

/** What a difference outside the option's place says, in the refusal's words. */
function outsideLine(record) {
  const own = "an option changes only the part the map's \"at\" names, inside the real screen: build the look in the product's own code";
  const where = describe(record.b);
  switch (record.kind) {
    case "added": {
      const one = record.o;
      if (one.type === 1 && (one.tag === "style" || (one.tag === "link" && /stylesheet/i.test(one.attrs.rel ?? ""))))
        return `adds a <${one.tag}> to the page: an option draws with the product's own stylesheet, so it brings none of its own: build the look in the product's own code`;
      if (one.type === 1 && one.tag === "script") return "adds a <script> to the page: an option is markup, and behavior comes from the app (window.__canvasApp)";
      return `draws outside its place: ${describe(one)} added inside ${where}: ${own}`;
    }
    case "removed":
      return `removes ${describe(record.gone)} from the real screen (inside ${where}): ${own}`;
    case "attr":
      if (record.name === "style") return `sets a style on the real screen (${String(record.after ?? "").trim() || "none"} on ${where}), hiding or restyling it from outside: build the look in the product's own code`;
      if (record.name === "hidden") return `hides ${where} on the real screen: ${own}`;
      if (/^on/i.test(record.name)) return `an inline event handler (${record.name}) on the real screen (${where}): an option is markup, and behavior comes from the app (window.__canvasApp)`;
      if (record.name === "class") return `changes the classes of ${where} on the real screen (${record.before ?? "none"} to ${record.after ?? "none"}): ${own}`;
      return `changes ${record.name} of ${where} on the real screen: ${own}`;
    case "text":
      return `changes the words of ${describe(record.b.parent)} on the real screen: ${own}`;
    case "input":
      return `changes what ${where} holds on the real screen: ${own}`;
    case "hidden":
      return `hides ${where} on the real screen: ${own}`;
    case "shown":
      return `shows ${where}, which today's screen does not show: ${own}`;
    default:
      return `restyles ${where} on the real screen (${record.name}: ${record.before} to ${record.after}): build the look in the product's own code`;
  }
}

/**
 * The option's own drawing, read element by element as `judgeOption` reads it. "Real" is what today's screen shows: an element
 * of the option is the real screen when it and all it holds are the same as a part of today's screen (`base`), its classes
 * aside from a look the product's CSS defines added to them (`known`) and its id aside. Nothing the option writes decides it.
 * Returns `{ elements, texts }`.
 */
function drawingOf({ placed, base, known, paints = false }) {
  const ids = new Map();
  const intern = (text) => {
    if (!ids.has(text)) ids.set(text, ids.size);
    return ids.get(text);
  };
  const keys = new Map();
  /* A drawn size the product's own script writes (a chart library sizing its <canvas> to its box): the style's property names
     and the canvas's bitmap size attributes are part of what an element is, their size values are not (see `fits`). */
  const sized = (node, name) => node.tag === "canvas" && (name === "width" || name === "height");
  const keyOf = (node) => {
    if (keys.has(node)) return keys.get(node);
    let key;
    if (node.type === 3) key = intern(`t:${node.value.trim()}`);
    else {
      const attrs = Object.entries(node.attrs)
        .filter(([name]) => !["class", "id", "data-explore-state"].includes(name) && !name.startsWith(ANCHOR) && !sized(node, name))
        .map(([name, value]) => (name === "style" ? [name, [...styleOf(value).keys()].filter((one) => !SIZE_PROPERTIES.has(one)).sort().join(";")] : [name, value]))
        /* A style that holds only drawn sizes, or nothing (`style=""` left by a script), is no style of its own. */
        .filter(([name, value]) => !(name === "style" && value === ""))
        .sort(([a], [b]) => a.localeCompare(b));
      key = intern(`e:${node.tag}|${JSON.stringify(attrs)}|${[...Object.keys(node.attrs)].filter((name) => sized(node, name)).sort().join(",")}|${node.children.map(keyOf).join(",")}`);
    }
    keys.set(node, key);
    return key;
  };
  const today = new Map();
  for (const node of base.nodes) if (node.type === 1 && node.parent) (today.get(keyOf(node)) ?? today.set(keyOf(node), []).get(keyOf(node))).push(node);
  const fits = (o, b) => {
    if (o.type === 3) return true;
    const had = new Set(classList(b));
    const extra = classList(o).filter((one) => !had.has(one));
    if ([...had].some((one) => !classList(o).includes(one)) || extra.some((one) => !known.has(one))) return false;
    /* Today's element and the option's one may differ only in a drawn size: the same style but its width and height, which a
       look that resizes the element's box makes the product's script write again. A <canvas> the option's own code paints is
       never today's. */
    if (o.tag === "canvas" && paints) return false;
    const mine = styleOf(o.attrs.style);
    const theirs = styleOf(b.attrs.style);
    if ([...mine].some(([name, value]) => !SIZE_PROPERTIES.has(name) && theirs.get(name) !== value)) return false;
    if ([...theirs].some(([name]) => !SIZE_PROPERTIES.has(name) && !mine.has(name))) return false;
    return o.children.every((child, k) => fits(child, b.children[k]));
  };
  const isReal = (o) => (today.get(keyOf(o)) ?? []).some((b) => fits(o, b));
  const elements = [];
  const texts = [];
  /* The runtime's own wrapper around markup of several roots lays nothing out: its children are the drawing. */
  const wrapper = (node) => node.tag === "div" && Object.keys(node.attrs).every((name) => name === "data-explore-state" || name === "style") && /^display:\s*contents;?$/.test(String(node.attrs.style ?? "").trim());
  const ancestorsClasses = (node) => {
    const out = [];
    for (let up = node.parent; up; up = up.parent) out.push(...classList(up));
    return out;
  };
  const walk = (node) => {
    if (node.type === 3) {
      texts.push(node.value.replace(/\s+/g, " ").trim());
      return { real: false };
    }
    if (node.type !== 1) return { real: false };
    if (isReal(node)) {
      elements.push({ tag: node.tag, classes: classList(node), style: null, role: null, type: null, rel: null, read: {}, inside: ancestorsClasses(node), real: true, wraps: false });
      return { real: true };
    }
    const entry = node === placed && wrapper(node) ? null : ownElement(node, ancestorsClasses(node));
    if (entry) elements.push(entry);
    let holdsReal = false;
    for (const child of node.children) holdsReal = walk(child).real || holdsReal;
    if (entry) entry.wraps = holdsReal;
    return { real: holdsReal };
  };
  if (placed) walk(placed);
  return { elements, texts: texts.filter(Boolean) };
}

/** The style properties whose values a product's script writes as an element's drawn size. */
/* A product's script also fits type to its box (a long amount set smaller), once, at the moment it draws: a page drawn before its
   web fonts arrived fits it otherwise, so that size, there or not, is the product's too. */
const SIZE_PROPERTIES = new Set(["width", "height", "font-size"]);
/** A style attribute as its properties: `Map<name, value>`, names lowercased, values trimmed. */
function styleOf(text) {
  const out = new Map();
  for (const part of String(text ?? "").split(";")) {
    const at = part.indexOf(":");
    if (at > 0) out.set(part.slice(0, at).trim().toLowerCase(), part.slice(at + 1).trim());
  }
  return out;
}
/** Whether an option's bundled code paints a canvas of its own (a 2D or WebGL context, or a canvas handed to a worker). */
const paintsCanvas = (code) => /\bgetContext\s*\(|\bOffscreenCanvas\b|\btransferControlToOffscreen\b/.test(String(code ?? ""));

/** Elements that paint by script, or hold another document: a drawing whatever they show. */
const PAINTED = new Set(["canvas", "iframe", "frame", "object", "embed", "portal"]);
/** An element of the option's own, as `judgeOption` reads it. */
function ownElement(node, inside) {
  const attrs = node.attrs;
  const read = {};
  for (const name of READ) if (attrs[name] !== undefined) read[name] = attrs[name];
  const handlers = Object.keys(attrs).filter((name) => /^on/i.test(name));
  for (const name of ["href", "src", "action", "formaction", "xlink:href"]) if (/^\s*javascript:/i.test(attrs[name] ?? "")) handlers.push(`${name}="javascript:..."`);
  const sources = ["src", "srcset", "href", "xlink:href", "poster", "data"].map((name) => attrs[name]).filter(Boolean);
  const picture = sources.some((one) => /^\s*(?:data:|blob:)/i.test(one) || /(?:^|\/)design-canvas\//.test(one));
  const box = node.layout?.box ?? [0, 0, 0, 0];
  const svgDrawn = node.tag === "svg" && (svgDrawing(attrs, node) || (box[2] > 64 && box[3] > 64));
  const words = drawnText(node).replace(/\s+/g, " ").trim();
  return {
    tag: node.tag,
    /* How a refusal names it: the element and its first words. */
    label: `${describe(node)}${words ? ` "${words.length > 40 ? `${words.slice(0, 37)}...` : words}"` : ""}`,
    classes: classList(node),
    style: attrs.style ?? null,
    role: attrs.role ?? null,
    type: attrs.type ?? null,
    rel: attrs.rel ?? null,
    read,
    inside,
    real: false,
    wraps: false,
    ...(handlers.length > 0 ? { handlers } : {}),
    ...(picture ? { picture: true } : {}),
    ...(svgDrawn ? { svgDrawn: true } : {}),
    ...(PAINTED.has(node.tag) ? { painted: true } : {}),
  };
}

/** A drawn <svg>, as option-lint.mjs `drawnSvg` reads one in a component's markup: bigger than an icon, or holding words or a picture. */
function svgDrawing(attrs, node) {
  const inner = [];
  const visit = (one) => {
    for (const child of one.children) {
      if (child.type !== 1) continue;
      inner.push(child.tag);
      visit(child);
    }
  };
  visit(node);
  return drawnSvgOf({ ...attrs, viewBox: attrs.viewBox ?? attrs.viewbox }, inner);
}
let drawnSvgOf = () => false;

/** How the runtime places an option for its `replace`: anything it does not know places it as "element" does. */
const placedAs = (replace) => (["inside", "before", "after"].includes(replace) ? replace : "element");

/**
 * The style an option set on the element it replaces, or null: that element is hidden by the runtime, which marks it
 * `data-canvas-replaced="restyled"` when the option changed its style as it drew (canvas-runtime.js).
 */
function restyledAnchor(compared, anchor, replace) {
  if (replace !== "element" || !anchor) return null;
  for (const [o, b] of compared.pairs) if (b === anchor) return o.attrs["data-canvas-replaced"] === "restyled" ? String(o.attrs.style ?? "") || "a style" : null;
  return null;
}

/** A key only the check knows: today's element the map's `at` names. */
const ANCHOR = "data-design-canvas-check-anchor";

/** The classes today's page defines, from its stylesheets as the browser read them (no sheet an option adds counts). */
function classesOf(sheets) {
  const out = new Set();
  for (const sheet of sheets) for (const hit of sheet.text.matchAll(/\.((?:\\.|[\w-]|[^\x00-\x7f])+)/g)) out.add(hit[1].replace(/\\(.)/g, "$1"));
  return out;
}

/** The address a state of an option is drawn at: today's route with `explore` and `state` in its query (`roundFrames` in explore-map.mjs). */
const optionAddress = (route, name, state) => {
  const [head, hash = null] = String(route).split("#");
  const withQuery = `${head}${head.includes("?") ? "&" : "?"}explore=${name}&state=${state}`;
  return hash === null ? withQuery : `${withQuery}#${hash}`;
};

/** A look's name as an option names it (`export const look = "<name>"`). */
const LOOK_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/**
 * The product drawing itself in one of its looks, on a page that holds no option: the check, not the option, calls the app's own
 * `window.__canvasApp.look(name)` (one `design-canvas:local` line in the app), so what the page then shows is the product's code
 * alone. Returns null once the look is drawn, or the plain reason it could not be.
 */
async function switchLook(page, name) {
  const said = await page
    .evaluate((look) => {
      const app = window.__canvasApp;
      if (!app || typeof app.look !== "function") return "none";
      try {
        app.look(look);
      } catch (error) {
        return `threw: ${error?.name ?? "Error"}: ${error?.message ?? error}`;
      }
      return "ok";
    }, name)
    .catch((error) => `threw: ${String(error?.message ?? error).split("\n")[0]}`);
  if (said === "none")
    return `names the look "${name}", but the app has no look switch: give the app \`window.__canvasApp = { look(name) { ... } }\` on one line marked design-canvas:local, which draws the screen in that look with the product's own code`;
  if (said !== "ok") return `the app's look switch ${said.replace(/^threw/, "threw on the look \"" + name + "\"")}`;
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))).catch(() => undefined);
  await page.waitForLoadState("networkidle", { timeout: 3_000 }).catch(() => undefined);
  await page.waitForTimeout(300);
  return null;
}

/** The amounts a text shows: money, percentages and figures with a decimal point or a thousands comma ("$1,215", "42%", "3.5"). */
export const amountsIn = (text) =>
  [...String(text ?? "").replace(/\u2212/g, "-").matchAll(/[-+]?(?:[$€£¥]\s?\d[\d,]*(?:\.\d+)?|\d[\d,]*(?:\.\d+)?\s?%|\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+\.\d+)/g)].map((hit) =>
    hit[0].replace(/\s+/g, "").replace(/^\+/, ""),
  );
/** The words a snapshot draws under `node` (every drawn text node), joined. */
const drawnText = (node) => {
  const out = [];
  const visit = (one) => {
    if (one.type === 3) out.push(one.value);
    else if (!UNDRAWN.has(one.tag) && (one.layout || one.children.length)) one.children.forEach(visit);
  };
  visit(node);
  return out.join(" ");
};

/**
 * Today's screen, opened once per check: `{ page, context, tree, sheets, anchor, region }` or `{ problem }`, the
 * plain reason it cannot be measured (a region the check cannot measure is a refusal, never a skip).
 */
async function openToday(browser, { root, question, setup, script, blank, look = null }) {
  const at = blank ? BLANK_AT : question.at;
  const selector = at.slice(4);
  const steps = blank ? [] : (question.today?.steps ?? []);
  const opened = await openScreen(browser, { root, question, setup, script, address: blank ? BLANK_ROUTE : question.today.route, steps, blank });
  const reach = blank ? "" : `${question.today.route}${steps.length ? ` after its ${steps.length} step(s)` : ""}`;
  if (opened.error) return { problem: `the check could not reach today's screen (${reach}) to see where the option goes: ${opened.error}` };
  /* An option that shows one of the product's looks is held against the product drawing that look by itself. */
  if (look) {
    const failed = await switchLook(opened.page, look);
    if (failed) {
      await opened.context.close().catch(() => undefined);
      return { problem: failed };
    }
  }
  const found = await opened.page
    .evaluate(
      ({ selector, attr }) => {
        let all;
        try {
          all = [...document.querySelectorAll(selector)];
        } catch {
          return { invalid: true };
        }
        const element = all.find((one) => !one.closest("[data-explore-state]"));
        if (!element) return { count: 0 };
        element.setAttribute(attr, "");
        return { count: all.length, drawn: element.getClientRects().length > 0 };
      },
      { selector, attr: ANCHOR },
    )
    .catch((error) => ({ failed: String(error?.message ?? error).split("\n")[0] }));
  const close = async (problem) => {
    await opened.context.close().catch(() => undefined);
    return { problem };
  };
  if (found.invalid) return close(`the map's "at" (${at}) is not a selector the page can read`);
  if (found.failed) return close(`the check could not read today's screen (${reach}): ${found.failed}`);
  if (found.count === 0) return close(`the map's "at" (${at}) matches nothing on today's screen (${reach}), so the check cannot see where the option goes: name an element that screen draws`);
  if (!found.drawn) return close(`the map's "at" (${at}) first matches a hidden element on today's screen (${reach}), which is where the runtime would put the option: name the element that is drawn`);
  await settleSheets(opened.page);
  const tree = await snapshotOf(opened.page);
  const sheets = await sheetsOf(opened.page);
  const anchor = tree.nodes.find((one) => one.type === 1 && one.attrs[ANCHOR] !== undefined) ?? null;
  if (!anchor) return close(`the check could not find the map's "at" (${at}) in today's screen as the browser holds it`);
  return { ...opened, tree, sheets, anchor, region: blank ? null : { at, ...regionOf(tree, anchor) } };
}

/**
 * One state of the option as the capture draws it, judged against today's screen (`today`): the option's own drawing, read as
 * `judgeOption` reads it, and every other difference it makes to the page. Returns the state's report entry.
 */
async function judgeState(browser, { root, question, setup, script, today, name, state, replace, blank, known, paints = false }) {
  const mark = `${name}:${state}`;
  const steps = blank ? [] : (question.today?.steps ?? []).filter((step) => !("waitText" in step));
  const opened = await openScreen(browser, { root, question, setup, script, address: optionAddress(blank ? BLANK_ROUTE : question.today.route, name, state), steps, blank });
  const out = { error: null, fault: null, elements: [], texts: [], page: { stylesheets: [], restyled: null, outside: [] }, share: 0 };
  if (opened.error) {
    out.fault = `today's steps could not be replayed with the option in place: ${opened.error}`;
    return out;
  }
  try {
    await settleSheets(opened.page);
    const tree = await snapshotOf(opened.page);
    const sheets = await sheetsOf(opened.page);
    const drew = opened.said.find((line) => /could not draw|has no state|no option/.test(line));
    const compared = compareScreens({ base: today.tree, opt: tree, anchor: today.anchor, replace, mark, ignore: (attr) => attr === ANCHOR });
    if (!compared.placed) {
      const threw = /could not draw "[^"]*": (.*)$/.exec(drew ?? "")?.[1];
      if (threw) out.error = threw;
      else if (opened.thrown[0]) out.error = opened.thrown[0];
      else out.fault = drew ?? `the canvas runtime put nothing where the map's "at" points, so the option drew nothing on today's screen`;
      return out;
    }
    const drawing = drawingOf({ placed: compared.placed, base: today.tree, known, paints });
    out.elements = drawing.elements;
    out.texts = drawing.texts;
    /* What changed outside the option's place, less what today's own page changes by itself over the same time. */
    const later = await snapshotOf(today.page);
    const volatile = new Set(compareScreens({ base: today.tree, opt: later, anchor: null, replace: "none", mark: null, ignore: (attr) => attr === ANCHOR }).records.map(recordKey));
    const outside = compared.records.filter((record) => !volatile.has(recordKey(record)));
    out.page.outside = [...new Set(outside.map(outsideLine))];
    out.page.restyled = restyledAnchor(compared, today.anchor, replace);
    /* Stylesheets: one the option adopts, or a product sheet it edits or turns off. One added as an element is in `outside`, or
       in the drawing when it sits there. Today's sheets are read again now, settled, so a sheet that arrived late on either page
       is not taken for an edit. */
    await settleSheets(today.page);
    const todaySheets = await sheetsOf(today.page).catch(() => today.sheets);
    out.page.stylesheets.push(...productSheetChanges({ today: todaySheets, todayTree: today.tree, sheets, tree, pairs: compared.pairs }));
    const adopted = today.sheets.filter((one) => one.constructed).map((one) => one.text);
    for (const sheet of sheets.filter((one) => one.constructed)) {
      const at = adopted.indexOf(sheet.text);
      if (at >= 0) adopted.splice(at, 1);
      else out.page.stylesheets.push("adopted");
    }
    /* Before or after the real element, the option's own drawing is measured as a region of its own. */
    out.share = regionOf(tree, compared.placed).dom;
    out.shown = drawnText(tree.nodes.find((one) => one.tag === "body") ?? tree.root);
    /* What the option's screen draws in its place, for the sameness check: its own drawing, and the real element it sits beside. */
    const beside = replace === "before" || replace === "after" ? [...compared.pairs].filter(([, b]) => b === today.anchor).map(([o]) => o) : [];
    out.blocks = unitsOf([compared.placed, ...beside], pageWidth(tree), { undrawn: UNDRAWN });
    /* The whole page as drawn, its part marked, for the visual world and the faults (visual-world.mjs). */
    const part = new Set([compared.placed, ...beside]);
    out.read = await confirmFaults(opened.page, readPage(tree, { region: (node) => part.has(node) }));
    return out;
  } finally {
    await opened.control?.dispose?.().catch?.(() => undefined);
    await opened.context.close().catch(() => undefined);
  }
}

/* ------------------------------------------------------------------ the region an option replaces, measured */

/**
 * How much of its screen a question's region is: today's page of the app opened as the capture opens it (from its served folder
 * at the app's own address, nothing leaving the machine, at the question's size, with its storage, clock, dismissals, network
 * rules and every step kind replayed), and the map's `at` measured. Returns `{ at, area, dom, elements }`, `dom` counting a list
 * of repeated rows once (`shapeCounts`); null when the region is not on the page, or `{ at, problem }` when the check cannot
 * measure it (the option check refuses on either).
 */
export async function measureRegion({ root, question, canvasDir = path.join(root, "design-canvas"), slug = null }) {
  const at = typeof question?.at === "string" && /^css=\S/.test(question.at) ? question.at : null;
  if (!at || !question?.today?.route) return null;
  return withBrowser(async (browser) => {
    const setup = await screenSetup({ root, canvasDir, slug });
    const script = await runtimeCode({ root, setup, option: null });
    const today = await openToday(browser, { root, question, setup, script, blank: null });
    if (today.problem) return /matches nothing/.test(today.problem) ? null : { at, problem: today.problem };
    await today.context.close().catch(() => undefined);
    return today.region;
  });
}

/**
 * The option check of a plain app (`lintOption`, read by option-lint.mjs): the file bundled with the skill's esbuild (only its
 * exploration's files may be imported), then drawn as the capture draws it, by the canvas runtime inside today's real screen,
 * one state at a time, and compared with that screen as it is without the option, both read through the browser's DevTools
 * protocol; judged by `judgeOption`. A question with no real screen to stand in (no `at`) is drawn into an empty page beside the
 * product's stylesheets. `ctx` is option-lint.mjs's: `root`, `canvasDir`, `slug`, `question`, `text`, `words`, `shared`, `inScreen`.
 */
export async function lintOption(file, ctx) {
  const root = ctx.root;
  const canvasDir = ctx.canvasDir ?? path.join(root, "design-canvas");
  const slug = ctx.slug ?? path.basename(path.dirname(path.dirname(file)));
  const text = ctx.text ?? readFileSync(file, "utf8");
  const exploreDir = path.join(canvasDir, "project", "explore", slug);
  const where = rel(root, file);
  const none = { newCopy: [], states: [], fields: {}, page: false };
  const bundled = await bundleOption({ root, file, text, exploreDir });
  if (bundled.problems) return { problems: bundled.problems, ...none };
  const judged = (report, region = null) =>
    judgeOption(report, {
      question: ctx.question,
      file: where,
      jobs: jobClasses(productOf(root).index),
      contexts: productOf(root).index.contexts,
      words: ctx.words ?? "",
      excused: [text, ...bundled.files.filter((one) => one !== file).map((one) => readFileSync(one, "utf8"))].flatMap((one) => bespokeControls(one)),
      region,
      shared: Boolean(ctx.shared),
      inScreen: Boolean(ctx.inScreen),
    });
  if (ctx.shared) return judged({ shared: true });
  ({ drawnSvg: drawnSvgOf } = await import("../option-lint.mjs"));
  const exports = await readExports(bundled.code);
  if (exports.error) return judged({ error: exports.error });
  const question = ctx.question ?? { states: [] };
  const real = Boolean(ctx.inScreen) && typeof question.at === "string" && /^css=\S/.test(question.at) && typeof question.today?.route === "string";
  return withBrowser(async (browser) => {
    const setup = await screenSetup({ root, canvasDir, slug });
    const blank = real ? null : `<!doctype html><html><head>${productOf(root).css.map((sheet) => `<style>${sheet.text.replace(/<\/style/gi, "<\\/style")}</style>`).join("")}</head><body><div id="design-canvas-host"></div></body></html>`;
    const name = `${slug}/${question.id ?? path.basename(path.dirname(file))}/${path.basename(file, ".js")}`;
    const at = real ? question.at : BLANK_AT;
    let baseScript;
    let optionScript;
    try {
      baseScript = await runtimeCode({ root, setup, option: null });
      optionScript = await runtimeCode({ root, setup, option: { name, file, text, at } });
    } catch (error) {
      return { problems: [`${where}: the canvas runtime could not be bundled with this option: ${String(error?.message ?? error).split("\n")[0]}`], ...none };
    }
    const look = exports.look;
    if (look !== null && (!real || !LOOK_NAME.test(look)))
      return {
        problems: [
          real
            ? `${where}: \`look\` is the name of one of the product's looks, lowercase letters, digits and dashes ("ledger"), as the app's look switch knows it`
            : `${where}: \`look\` shows the product drawing today's screen in one of its looks, so it needs today's screen: a question with "today" and "at"`,
        ],
        ...none,
      };
    /* Today's screen as it is: where the option goes and how much of the screen that is, and, for a look, the amounts it shows. */
    const today = await openToday(browser, { root, question, setup, script: baseScript, blank });
    if (today.problem) return { problems: [`${where}: ${today.problem}`], ...none };
    /* A look: the product drawing that look by itself is what the option is held against, element by element. */
    const looked = look ? await openToday(browser, { root, question, setup, script: baseScript, blank, look }) : today;
    if (looked.problem) {
      await today.context.close().catch(() => undefined);
      return { problems: [`${where}: ${looked.problem}`], ...none };
    }
    try {
      const known = new Set([...classesOf(looked.sheets), ...Object.keys(productOf(root).index.classes ?? {})]);
      const states = {};
      for (const state of exports.stateNames) states[state] = await judgeState(browser, { root, question, setup, script: optionScript, today: looked, name, state, replace: placedAs(exports.replace), blank, known, paints: paintsCanvas(bundled.code) });
      const result = judged({ ...exports, states, productClasses: [...known] }, today.region);
      /* Today's place and each state's, as drawn text blocks, for the round's sameness check (`samenessProblems`). */
      if (!blank)
        result.sameness = {
          whole: isWholeScreen(today.region),
          today: unitsOf([today.anchor], pageWidth(today.tree), { undrawn: UNDRAWN }),
          states: Object.fromEntries(Object.entries(states).map(([id, entry]) => [id, entry.blocks ?? []])),
        };
      if (!blank)
        result.world = {
          today: readPage(today.tree, { region: (node) => node === today.anchor }),
          states: Object.fromEntries(Object.entries(states).filter(([, entry]) => entry.read).map(([id, entry]) => [id, entry.read])),
        };
      /* A whole-screen option is a look the app draws itself: today's content moved into a wrapper and restyled is not a design of the screen. */
      if (!blank && !look && isWholeScreen(today.region))
        result.problems.push(
          `${where}: this option covers the whole screen without naming a look, so it can only be today's markup restyled: build the direction in the product's own code, drawing its own markup from the same data and handlers, and switch it on with \`export const look = "<name>"\``,
        );
      /* Every amount today's screen shows is still on the page the look draws: the look changes how the numbers read, not which. */
      if (look) {
        const wanted = [...new Set(amountsIn(drawnText(today.anchor)))];
        for (const [state, entry] of Object.entries(states)) {
          const shown = new Set(amountsIn(entry.shown));
          const lost = wanted.filter((one) => !shown.has(one));
          if (entry.shown !== undefined && lost.length > 0)
            result.problems.push(
              `${where}: state "${state}": the look "${look}" no longer shows ${lost.length} amount(s) today's screen shows (${lost.slice(0, 6).map((one) => `"${one}"`).join(", ")}${lost.length > 6 ? ", ..." : ""}): a look keeps every number and action of today's screen`,
            );
        }
      }
      return result;
    } finally {
      await today.context.close().catch(() => undefined);
      if (looked !== today) await looked.context.close().catch(() => undefined);
    }
  });
}

/**
 * The same check on the capture's own page, so an option cannot tell the check from the photograph: `page` is the option frame
 * as the capture drew it (the canvas runtime and its marks in place, the state's address loaded and its steps done), `today` a
 * page of the same screen without the option, opened the same way with a runtime that holds no option. `file` is the option
 * file, `question` its question in the map, `switches` how many earlier states the capture photographed on `page` before
 * pushing this state's address (today's page is frozen and pushed as often), `stack` the project's stack for the shutter's
 * dev-overlay rule (read from the project when left out). Only what the option draws is judged here, whether it is built in the
 * real code: its label, note, states and page are the round's option check's (`lintOption`). Returns the problems, empty when
 * the frame may be photographed.
 */
export async function checkOptionFrame({ root, canvasDir = path.join(root, "design-canvas"), slug, question, file, state, page, today, switches = 0, stack = undefined }) {
  const text = readFileSync(file, "utf8");
  const where = rel(root, file);
  const exploreDir = path.join(canvasDir, "project", "explore", slug);
  const bundled = await bundleOption({ root, file, text, exploreDir });
  if (bundled.problems) return bundled.problems;
  ({ drawnSvg: drawnSvgOf } = await import("../option-lint.mjs"));
  const exports = await readExports(bundled.code);
  if (exports.error) return [`${where}: ${exports.error}`];
  const at = question.at;
  /* An option that shows one of the product's looks: the page beside it draws that look by itself, with no option in it. */
  if (exports.look !== null) {
    if (!LOOK_NAME.test(exports.look)) return [`${where}: \`look\` is the name of one of the product's looks, lowercase letters, digits and dashes`];
    const failed = await switchLook(today, exports.look);
    if (failed) return [`${where}: ${failed}`];
  }
  const found = await today
    .evaluate(
      ({ selector, attr }) => {
        const element = [...document.querySelectorAll(selector)].find((one) => !one.closest("[data-explore-state]"));
        if (!element) return false;
        element.setAttribute(attr, "");
        return element.getClientRects().length > 0;
      },
      { selector: at.slice(4), attr: ANCHOR },
    )
    .catch(() => false);
  if (!found) return [`${where}: the map's "at" (${at}) is not drawn on today's screen beside this frame, so the check cannot see where the option goes`];
  /* A state switched in place: the capture photographed each earlier state on the frame's page (the shutter's freeze and its
     dev-overlay rule stay there, shoot.mjs `shootFrame`) and pushed the next address, so today's page goes through the same, as
     often, and what the shutter left and what the app does on an address change show on both. */
  if (switches > 0) {
    const { FREEZE } = await import("../shoot.mjs");
    const { hideDevOverlay } = await import("../browser-guards.mjs");
    const own = stack === undefined ? (platformOf(root, { settings: null })?.stack ?? null) : stack;
    await today.evaluate(FREEZE, { blur: true }).catch(() => undefined);
    for (let at = 0; at < switches; at += 1) {
      await hideDevOverlay(today, own);
      await today
        .evaluate(() => {
          window.history.pushState(null, "", window.location.href);
          window.dispatchEvent(new PopStateEvent("popstate"));
        })
        .catch(() => undefined);
    }
    await today.waitForTimeout(300);
  }
  /* Both pages read once their stylesheets and fonts have arrived, as the option check reads its own. */
  await settleSheets(today);
  await settleSheets(page);
  const base = await snapshotOf(today);
  const sheets = await sheetsOf(today);
  const anchor = base.nodes.find((one) => one.type === 1 && one.attrs[ANCHOR] !== undefined);
  const opt = await snapshotOf(page);
  const name = `${slug}/${question.id}/${path.basename(file, ".js")}`;
  const replace = placedAs(exports.replace);
  const compared = compareScreens({ base, opt, anchor, replace, mark: `${name}:${state}`, ignore: (attr) => attr === ANCHOR });
  const known = new Set([...classesOf(sheets), ...Object.keys(productOf(root).index.classes ?? {})]);
  const entry = { error: null, fault: null, elements: [], texts: [], page: { stylesheets: [], restyled: null, outside: [] }, share: 0 };
  if (!compared.placed) entry.fault = `the canvas runtime put nothing where the map's "at" points, so the option drew nothing on this frame`;
  else {
    const drawing = drawingOf({ placed: compared.placed, base, known, paints: paintsCanvas(bundled.code) });
    entry.elements = drawing.elements;
    entry.texts = drawing.texts;
    entry.page.outside = [...new Set(compared.records.map(outsideLine))];
    entry.page.restyled = restyledAnchor(compared, anchor, replace);
    entry.share = regionOf(opt, compared.placed).dom;
  }
  const result = judgeOption(
    { ...exports, stateNames: [state], states: { [state]: entry }, productClasses: [...known] },
    {
      question: { ...question, states: (question.states ?? []).filter((one) => one.id === state) },
      file: where,
      jobs: jobClasses(productOf(root).index),
      contexts: productOf(root).index.contexts,
      words: "",
      excused: [text, ...bundled.files.filter((one) => one !== file).map((one) => readFileSync(one, "utf8"))].flatMap((one) => bespokeControls(one)),
      region: { at, ...regionOf(base, anchor) },
      inScreen: true,
      drawingOnly: true,
    },
  );
  return result.problems;
}

export default { appliesTo, capabilities, option, lintOption, checkOptionFrame, routeFiles, pageOwner, sourceIndex, installPlan, prepare };
