/**
 * design-canvas — the whole prompt for the helper that builds one direction of an exploration.
 *
 *   explore-map.mjs --canvas <slug> --brief <direction id>
 *
 * A builder has read neither the skill nor the design skill Impeccable, so everything it needs is in the text this prints: the
 * product (PRODUCT.md), today's screens item by item (the inventory), the groundwork notes on how a direction plugs in, the
 * direction's foundation as a ready block of CSS custom properties when directions.json gives one, its whole plan on every page,
 * its reference pictures and their notes, its limits, its loop (explore-look.mjs, looked at and run again until LOOK PASS), and
 * where Impeccable is and how to load it. Plain text, read top to bottom. A builder that is a fork of the designer session already
 * knows most of it; the brief stays whole so an ordinary subagent can build from it too.
 *
 * The same file holds the session's card (`cardText`, printed by `explore-map.mjs --start`), the shared base's contract it writes
 * (`baseText`, `explore-map.mjs --base`) and the reference sheets it makes.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";

import { foundationCss, lookNameOf, OVERUSED_FONTS } from "./directions.mjs";
import { noneRefusal, referencesFolder } from "./explore-go.mjs";
import { installedSkill } from "./design-skill-guard.mjs";

/** Longest a file is quoted into a brief, in lines; past it, the brief quotes its start and names the file to read whole. */
export const QUOTE_LINES = 70;

export const inventoryFile = (canvasDir, slug) => path.join(canvasDir, "evidence", slug, "inventory.md");
export const baseFile = (canvasDir, slug) => path.join(canvasDir, "evidence", slug, "base.md");
export const builtFolder = (canvasDir, slug, id) => path.join(canvasDir, "evidence", slug, "built", id);

/**
 * Impeccable's folder: the project's `.claude/skills/impeccable`, then the person's `~/.claude/skills/impeccable`, then any
 * `impeccable` skill folder under `~/.claude/plugins`. A folder counts when it holds a SKILL.md. Null when none is installed.
 */
export function impeccableFolder(root, home = homedir()) {
  const holds = (dir) => existsSync(path.join(dir, "SKILL.md"));
  for (const dir of [path.join(root, ".claude", "skills", "impeccable"), path.join(home, ".claude", "skills", "impeccable")]) if (holds(dir)) return dir;
  const plugins = path.join(home, ".claude", "plugins");
  const found = [];
  const walk = (dir, depth) => {
    if (depth > 6 || found.length) return;
    let entries = [];
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name === "node_modules" || entry.name.startsWith(".")) continue;
      const at = path.join(dir, entry.name);
      if (entry.name === "impeccable" && holds(at)) {
        found.push(at);
        return;
      }
      walk(at, depth + 1);
    }
  };
  walk(plugins, 0);
  return found[0] ?? null;
}

/** A file quoted into the brief: its text, cut at QUOTE_LINES with a line naming it, or null when it does not exist. */
function quoted(file, shown) {
  if (!existsSync(file)) return null;
  const lines = readFileSync(file, "utf8").replace(/\s+$/, "").split("\n");
  if (lines.length <= QUOTE_LINES) return lines;
  return [...lines.slice(0, QUOTE_LINES), `[${lines.length - QUOTE_LINES} more lines: read ${shown} whole before you start]`];
}

/** A direction's whole plan, from directions.json when it holds it, else from the map's plan entries of that option. */
function directionOf({ id, directions, map, optionIds }) {
  const fromFile = (directions ?? []).find((one) => one?.id === id);
  const pages = [];
  for (const question of map.questions ?? []) {
    const plans = Array.isArray(question.plan) ? question.plan : [];
    const ids = optionIds(question);
    let at = plans.findIndex((one) => one?.option === id);
    if (at === -1) at = ids.indexOf(id);
    if (at === -1 || !plans[at]) continue;
    pages.push({ question, plan: plans[at] });
  }
  if (pages.length === 0) return null;
  const first = pages[0].plan;
  return {
    id,
    label: fromFile?.label ?? id.replace(/^\d+-/, "").split("-").map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join(" "),
    note: fromFile?.note ?? first.answers ?? "",
    differs: fromFile?.differs ?? first.differs ?? "",
    foundation: fromFile?.foundation ?? null,
    lookName: fromFile ? lookNameOf(fromFile) : id.replace(/^\d+-/, ""),
    look: fromFile?.look ?? first.look ?? {},
    reuse: fromFile?.reuse ?? first.reuse ?? [],
    /* Without the directions file, the edge cases every page's plan lists are the direction's own. */
    edges: Array.isArray(fromFile?.edges) ? fromFile.edges : (Array.isArray(first.edges) ? first.edges : []).filter((edge) => pages.every(({ plan }) => Array.isArray(plan.edges) && plan.edges.includes(edge))),
    pages,
  };
}

/** Where a reference picture is: a kept file under the exploration's evidence, a question's own reference, or as written. */
function picturePath({ root, canvasDir, slug, question, ref }) {
  const name = String(ref ?? "").trim();
  const kept = path.join(canvasDir, "evidence", slug, name);
  if (name && !name.includes("..") && existsSync(kept)) return path.relative(root, kept);
  const listed = (question.references ?? []).find((one) => typeof one === "string" && (one === name || one.endsWith(`/${name}`)));
  return listed ?? name;
}

/** The notes kept beside a page's references (`evidence/<slug>/references/<page>/notes.md`), those that exist. */
function notesOf({ root, canvasDir, slug, question }) {
  const out = [];
  for (const name of [question.id, question.surface].filter(Boolean)) {
    const file = path.join(canvasDir, "evidence", slug, "references", String(name).toLowerCase().replace(/[^a-z0-9-]+/g, "-"), "notes.md");
    if (existsSync(file) && !out.includes(path.relative(root, file))) out.push(path.relative(root, file));
  }
  return out;
}

/** Whether the app runs on a phone (its canvas photographs a simulator or an emulator, never a web browser). */
const onPhone = (stack) => ["ios", "android", "react-native", "flutter"].includes(stack?.platform);

/** Whether a stack is the plain HTML one, where a look is switched on by `data-look` on the page's root element. */
const isPlain = (stack) => !stack || (stack.platform === "web" && stack.stack?.kind === "plain");

/** The selector a direction's styles are scoped by in this stack. */
export const lookSelector = (name, stack = null) => (isPlain(stack) ? `html[data-look="${name}"]` : `[data-look="${name}"]`);

/**
 * The brief's foundation section: the ready block of custom properties, and the rules for using it. Empty when the direction gives
 * no foundation, which is optional: the builder then takes its values from the reference pictures. `number` is the section's place.
 */
export function foundationSection({ direction, stack = null, number = 2 }) {
  const css = direction.foundation ? foundationCss({ id: direction.id, lookName: direction.lookName, foundation: direction.foundation }, { selector: lookSelector(direction.lookName, stack) }) : null;
  if (!css) return [];
  const lines = [`== ${number}. The foundation: use these values, invent none`];
  lines.push("Start your direction's stylesheet with exactly this block:", ...css.split("\n"));
  if (!isPlain(stack)) lines.push(`Put data-look="${direction.lookName}" on the outermost element your direction draws, so the block applies.`);
  lines.push(
    "- Every font size, every margin, padding and gap, every corner and every color in the stylesheet is one of these variables. A hairline, an icon's size and a chart's own colors are the only exceptions.",
    "- Every block of a screen starts and ends at var(--margin) from the screen's side edges; what sits inside a card starts at the card's own padding step.",
    "- The one big figure of a screen may be larger than --fs-display only where the plan says so.",
  );
  return lines;
}

const STATE_LABEL = (question, id) => (question.states ?? []).find((state) => state.id === id)?.label ?? id;

/**
 * The brief, as `{ text }`, or `{ problem }` in one plain line. `tool(name)` is how a line names one of the skill's tools;
 * `viewportOf(question)` the size a question's frames are taken at; `optionIds(question)` its option files' names in number order.
 */
export function briefText({ root, canvasDir, slug, id, map, directions = null, stack = null, tool = (name) => `node ${name}`, viewportOf = (question) => question.viewport ?? null, optionIds = () => [], home = homedir() }) {
  const direction = directionOf({ id, directions, map, optionIds });
  if (!direction) {
    const known = [...new Set((map.questions ?? []).flatMap((question) => (Array.isArray(question.plan) ? question.plan.map((one) => one?.option).filter(Boolean) : [])))];
    return { problem: `no direction "${id}" in the ${slug} map: name one by its option file's name (${known.join(", ") || "write the plans first"})` };
  }
  const rel = (file) => path.relative(root, file);
  const base = quoted(baseFile(canvasDir, slug), rel(baseFile(canvasDir, slug)));
  if (!base)
    return {
      problem: `there are no groundwork notes yet (${rel(baseFile(canvasDir, slug))}): after the groundwork, write there how a direction plugs in (the files each direction owns, how it is switched on, how its screens are photographed), then ask for the brief again`,
    };
  const impeccable = impeccableFolder(root, home);
  const pictures = rel(builtFolder(canvasDir, slug, id));
  const lines = [];
  /* Sections are numbered as they are written: the foundation section is there only when the direction gives one. */
  let section = 0;
  const head = (title) => `== ${++section}. ${title}`;
  const fallback = impeccable ? null : installedSkill("frontend-design", root, home);
  if (!impeccable && !fallback) lines.push("Impeccable is not installed on this machine: there is no design skill to load, so this brief and the plan below are your whole guide.", "");
  lines.push(
    `You build one direction of a design exploration of ${map.title ?? "this product"}, in the product's real code: ${direction.label} (${id}). Work in ${root}.`,
    `${direction.note}`,
    "Other helpers build the other directions at the same time, each in files of its own. Do not ask the person anything: the plan below is settled.",
    "If you are a fork of the session that planned this, you already know the product, the references and the plan: skim what you know and go by the limits and the loop. The brief is complete for a helper that knows none of it.",
    "",
  );
  /* A big exploration is built in rounds of pages: the builder builds only the pages this round added. */
  {
    const later = (Array.isArray(map.later) ? map.later : []).map((one) => one?.id).filter(Boolean);
    const drawn = (map.questions ?? []).map((one) => one?.id).filter(Boolean);
    const fresh = (Array.isArray(map.newPages) ? map.newPages : []).filter((page) => drawn.includes(page));
    const earlier = fresh.length ? drawn.filter((page) => !fresh.includes(page)) : [];
    if (later.length || earlier.length) {
      lines.push(`This round builds ${(fresh.length ? fresh : drawn).join(", ")} in your direction, and only those.`);
      if (earlier.length) lines.push(`${earlier.join(", ")} ${earlier.length === 1 ? "was" : "were"} built in an earlier round: leave ${earlier.length === 1 ? "it" : "them"} as ${earlier.length === 1 ? "it is" : "they are"}.`);
      if (later.length) lines.push(`${later.join(", ")} come in later rounds: do not build them now.`);
      lines.push("");
    }
  }
  lines.push(head("The design skill Impeccable, before you write anything"));
  if (impeccable)
    lines.push(
      `It is installed at ${impeccable}. Load it with the Skill tool (impeccable). Without that tool, read ${path.join(impeccable, "SKILL.md")} and then ${path.join(impeccable, "reference", "craft-floor.md")} before you write anything.`,
      "Its craft floor is what finished means. Do not run its setup or context steps: the product brief is below.",
      "Call it yourself, even when the session you were forked from already did: the canvas's hook refuses your first file until you have.",
    );
  else if (fallback)
    lines.push(
      "Impeccable is not installed. Call the frontend-design skill with the Skill tool (frontend-design) and follow it before you write anything.",
      "Call it yourself, even when the session you were forked from already did: the canvas's hook refuses your first file until you have.",
    );
  else lines.push("Not installed: hold the work to the limits and the loop below.");
  lines.push("");
  const foundation = foundationSection({ direction, stack, number: section + 1 });
  if (foundation.length) {
    section += 1;
    lines.push(...foundation, "");
  }
  /* The reference pictures come before the plan: the direction is built after them, and the plan's words only name the parts. A
     direction that names no reference picture is not built. */
  const picturesOf = ({ question, plan }) => [
    ...(Array.isArray(plan.references) ? plan.references : []).map((ref) => picturePath({ root, canvasDir, slug, question, ref: ref?.ref })),
    ...notesOf({ root, canvasDir, slug, question }),
  ];
  if (direction.pages.some(({ plan }) => !Array.isArray(plan.references) || plan.references.length === 0)) return { problem: noneRefusal(tool("explore-map.mjs"), slug) };
  {
    lines.push(head("The reference pictures are what you build from"));
    lines.push(
      "Before you write a page, open every reference picture of that page with the Read tool. Build the page the way that reference product would show this product's data: its structure, proportions, density, type feel and color world, adapted, never its brand name, logo or texts.",
      "The plan below says what each part becomes. When the plan and the picture disagree on how something looks, the picture wins.",
    );
    for (const one of direction.pages) {
      const shown = [...new Set(picturesOf(one))];
      lines.push(`${one.question.surface ?? one.question.id} (${one.question.id}): ${shown.length ? shown.join(", ") : "no reference picture is kept for this page"}`);
    }
  }
  lines.push("");
  lines.push(head("The product"));
  const product = quoted(path.join(root, "PRODUCT.md"), "PRODUCT.md");
  lines.push(...(product ?? ["There is no PRODUCT.md: what the product is for comes from the inventory and the plan below."]), "");
  lines.push(head(`Today's screens, item by item (${rel(path.join(canvasDir, "evidence", slug, "inventory.md"))})`));
  lines.push("Every number, label, state and action listed here is in your direction too, and works.");
  lines.push(...(quoted(inventoryFile(canvasDir, slug), rel(inventoryFile(canvasDir, slug))) ?? ["There is no inventory yet: read the code that draws each screen and keep every number, label and action it shows."]), "");
  lines.push(head(`How a direction plugs in (${rel(baseFile(canvasDir, slug))}, the groundwork)`));
  lines.push(...base, "");
  lines.push(head(`Your direction: ${direction.label} (${id})`));
  lines.push(`How it differs from the other directions: ${direction.differs}`);
  lines.push(
    `Its name on the canvas is "${direction.label}"${componentStack(stack) ? ": write it as the option's label word for word" : ""}. A label says in plain words what the direction does, two to six words from its plan ("Map first", "Activity as a table"); a coined name tells the reviewer nothing, and the checks refuse it.`,
  );
  const look = direction.look ?? {};
  lines.push(
    `Its look (${look.case === "new look" ? "a new look of its own, after its references" : "inside the product's own look and colors"}): font ${look.font ?? "?"}; icons ${look.icons ?? "?"}; illustrations ${look.illustrations ?? "?"}${look.color ? `; color ${look.color}` : ""}.`,
  );
  if (Array.isArray(direction.reuse) && direction.reuse.length) lines.push(`Reuses from the product: ${direction.reuse.map((one) => `${one?.what} (${one?.file})`).join("; ")}.`);
  const sharedEdges = direction.edges ?? [];
  if (sharedEdges.length) lines.push("Edge cases on every page:", ...sharedEdges.map((one) => `- ${one}`));
  for (const { question, plan } of direction.pages) {
    const size = viewportOf(question);
    lines.push("", `-- ${question.surface ?? question.id} (${question.id})${size ? `, at ${size.w} by ${size.h}` : ""}`);
    lines.push(`What it answers: ${plan.answers ?? ""}`);
    lines.push("The screen, top to bottom:");
    for (const part of Array.isArray(plan.screen) ? plan.screen : []) lines.push(`- ${part?.part}: ${part?.does}`);
    const states = plan.states && typeof plan.states === "object" ? Object.entries(plan.states) : [];
    if (states.length) lines.push("States:", ...states.map(([state, text]) => `- ${STATE_LABEL(question, state)}: ${text}`));
    const ownEdges = (Array.isArray(plan.edges) ? plan.edges : []).filter((one) => !sharedEdges.includes(one));
    if (ownEdges.length) lines.push("Edge cases on this page:", ...ownEdges.map((one) => `- ${one}`));
    const refs = Array.isArray(plan.references) ? plan.references : [];
    if (refs.length) {
      lines.push("Taken from its references here:");
      for (const ref of refs) lines.push(`- ${ref?.of} (${picturePath({ root, canvasDir, slug, question, ref: ref?.ref })}): ${ref?.takes}`);
    }
  }
  const sizes = [...new Set(direction.pages.map(({ question }) => viewportOf(question)).filter(Boolean).map((size) => `${size.w} by ${size.h}`))];
  const loop = `${tool("explore-look.mjs")} --canvas ${slug} --direction ${id} --project ${root}`;
  lines.push("", head("Your limits"));
  lines.push(
    componentStack(stack)
      ? `- Write only your direction's option files, one per page above: ${rel(path.join(canvasDir, "project", "explore", slug))}/<page>/${id}${stack?.stack?.optionExt ?? ".tsx"}, in the shape the groundwork notes show. Never another direction's files, never the app's own files or the slot lines.`
      : "- Write only your direction's own two files, the ones the groundwork notes name for it (what it draws, and its styles). Never another direction's files, never the product's shared files, never the option files (they are written already).",
    `- Only the pages above, in the one state today's pictures show, at ${sizes.length ? sizes.join(" and ") : "the map's device size"}. No other data, state, size, dark mode or animation beyond a press state.`,
    "- Draw your own markup for every page, from the same data and handlers. Never CSS laid over today's markup, never today's content moved into a wrapper, never a picture over the screen.",
    "- Never emoji, never a Unicode glyph standing in for an icon, never a picture or icon drawn in code: pictures and icons come only from the direction's named packs (the look above). Shapes computed from data (a chart, a ring, a bar) are fine.",
    "- Never write a photograph script, and never start a browser or a server of your own: the one command below measures, photographs and checks your direction.",
    "- The canvas's own tools and its in-page runtime are never yours to edit, rebuild, copy or reproduce. When a check or the photographing refuses a page and one fix in your own files does not clear it, stop there and send back that refusal in one plain sentence: the round goes on without that page.",
  );
  lines.push("", head("Your loop: build, look, fix, look again"));
  lines.push(
    `1. Open the full-size reference pictures of each page first (listed above), then write your direction's ${componentStack(stack) ? "option files" : "two files"} from them; the plan names the parts.`,
    `2. Run ${loop}`,
    "   The first run may wait a few minutes when the shared base is still being finished; the command waits for it on its own.",
    onPhone(stack)
      ? `   It builds the app only when its build is stale, opens each page on the canvas's phone with your option drawn, photographs it into ${pictures}/<page>.png and puts each beside its reference. Never write a script of your own to build, open or photograph the app.`
      : `   It ${componentStack(stack) ? "opens each page on the running dev server with your option in its slot (no build)" : "builds the app"} and photographs every screen into ${pictures}/ (<page>.png the first screenful, <page>-full.png the whole page) and puts each beside its reference, in seconds.`,
    "3. Open EVERY picture it names with the Read tool and fix what you see: drift from the reference in structure, proportions, density and feel; anything misaligned or hard to read; nothing of the old look left; every amount and action of today's screen there.",
    "4. Run it again and look again. It says LOOK AGAIN until a second look has changed the screens; then it also checks the option files and says LOOK PASS, or LOOK FAIL with numbered lines to fix.",
    "5. The lines to fix are broken things only: cut text, a missing amount or action, an emoji, an empty picture, a picture or icon drawn in code. Its list \"to judge by eye\" refuses nothing: judge each item on the picture.",
    "Never hand the direction back while a line to fix is left, or before LOOK PASS, except a page a tool fault holds (Your limits).",
  );
  lines.push("", head("What you send back"));
  lines.push(
    "- The last line explore-look printed, and the picture paths it listed.",
    `- Anything you could not build as planned, with the reason, and the ${componentStack(stack) ? "option files" : "two files"} you wrote. Nothing else changed.`,
  );
  return { text: lines.join("\n") };
}

/** How a direction is drawn in this stack, as the card and base.md say it. */
export function stackLines({ slug, stack, optionText = null }) {
  const ex = `design-canvas/project/explore/${slug}`;
  const lines = [];
  if (stack?.platform === "web" && stack?.stack?.kind === "plain") {
    lines.push(
      `- Each direction owns two files beside the app's source, what it draws and its styles (src/looks/<name>.js, src/looks/<name>.css), added to the page by the app's own build ("build" above). Directions never touch the same file or the shared base.`,
      `- The switch is one line in the app: window.__canvasApp = { look: function (n) { lookName = n; document.documentElement.dataset.look = n; render(); } }; // design-canvas:local. The app's render asks the chosen look to draw each screen, and draws today's screen when none is chosen. Every rule of a look's stylesheet starts with html[data-look="<name>"].`,
      `- A look draws its own markup for the whole screen from the same data and handlers; never CSS over today's markup, never today's content moved into a wrapper.`,
      `- Look code and CSS added to the app's own file sit between design-canvas:local begin and end lines; a product line a look replaces stays, with the look's line before it ending else // design-canvas:local.`,
      `- The map: "at" names the tab's content by what only that tab has (css=#main.budget), "today" its route, "slot" that element in the app's source by text only its line holds ("<file>@<text>"), never by a line number, so edits never move it. An exploration of pages the first canvas holds takes that canvas's slug (the installer's is main).`,
      `- Everything a look loads (fonts, icon packs, a chart library) is in the page from the start, never fetched when the look switches on.`,
      `- The option file, written by --go for every direction and page (one per state the page lists):`,
      ...(optionText ?? "").trimEnd().split("\n").map((one) => `    ${one}`),
    );
  } else {
    const ext = stack?.stack?.optionExt ?? ".tsx";
    lines.push(
      `- A direction is its option file, one per page: ${ex}/<page>/<n>-<name>${ext} (the direction's id as its name). Each builder writes its own option files; --go writes none on this stack. Directions never touch the same file, and none edits the app's files.`,
      `- The option is drawn inside the real screen at the page's slot. The designer wraps the slotted element once, before the plan is shown, with two local lines in the app's file, the element itself untouched between them:`,
      `    <CanvasSlot name="${slug}/<page>" props={{ <the values the element is drawn from> }}>{/* design-canvas:local */}`,
      `    </CanvasSlot>{/* design-canvas:local */}   (or </CanvasSlot> // design-canvas:local when the element is the outermost of its expression)`,
      `  and imports it on a line of its own: import { CanvasSlot } from "<relative path to>/design-canvas/project/canvas-slot"; // design-canvas:local. The map's "slot" names the element's line after these lines go in by text only it holds ("<file>@<Element"), and each state's "source" its function ("<file>#<name>"): both survive edits.`,
      `- After map.json is written, run install-canvas.mjs --target . again: it adds design-canvas/project/canvas-slot.tsx, the option page and the option registry the app compiles; until then the slot's import does not resolve.`,
      `- The option file exports option { label, note } and states, one render per state the page lists; each state takes the props the slot passes and draws the redesigned element from the product's own parts, never the rest of the screen:`,
      ...[
        `import { PageHeader } from "@/components/common/PageHeader";`,
        ``,
        `export const option = { label: "Items as a dense table", note: "Every item as one line of a dense table" };`,
        ``,
        `type Props = { title?: string };`,
        ``,
        `export const states = {`,
        `  default: ({ title }: Props) => <PageHeader title={title ?? ""} description="What the list holds" />,`,
        `};`,
      ].map((one) => `    ${one}`),
      `- The option builds from the product's parts, adds no stylesheet, classes or painting styles of its own, and never draws an icon or emoji itself.`,
      `- A dev server at the settings' appUrl reloads an option file on save: no build runs between looks.`,
    );
  }
  return lines;
}

/** Whether a stack draws its options as component files (React and the other framework stacks), not as looks of a plain app. */
export const componentStack = (stack) => Boolean(stack) && !isPlain(stack);

/** The line base.md holds until the session has written the section it marks; --print refuses while one is left. */
export const FILL_LINE = "FILL: the data and handlers a direction may call, each with what it returns or does (from inventory.md)";
/** A base.md that still holds a section to fill. */
export const holdsFill = (text) => /^FILL:/m.test(String(text ?? ""));

/**
 * base.md as `--base` writes it, from the card's own text: the files each direction owns, how a direction is switched on, the
 * skeleton of a look file, the build command and each direction's look, with the one section the session fills marked by FILL_LINE.
 * `pages` are the map's page ids; `build` is the settings' `prepare` or the directions' `build`.
 */
export function baseText({ slug, stack, pages = [], directions = [], build = null, optionText = null }) {
  const plain = stack?.platform === "web" && stack?.stack?.kind === "plain";
  const names = pages.length ? pages : ["<page>"];
  const lines = [
    `# The shared base of the ${slug} exploration`,
    "",
    "Written by explore-map.mjs --base from the card. Builders start from this file: fill the FILL section, then run --print.",
    "",
    "## How a direction is drawn and switched on",
    ...stackLines({ slug, stack, optionText }),
    "",
    plain ? "## A look file" : "## The option file",
  ];
  if (plain)
    lines.push(
      "`src/looks/<name>.js` draws every page of the direction; the app's render calls the function of the page it shows with the element to draw into and the api below:",
      "```js",
      "(window.Looks = window.Looks || {})[\"<name>\"] = {",
      ...names.map((page) => `  ${/^[A-Za-z_$][\w$]*$/.test(page) ? page : JSON.stringify(page)}: function (main, api) { /* the whole screen, drawn into main from the data and handlers below */ },`),
      "};",
      "```",
      "`src/looks/<name>.css` starts with the foundation block of the direction's brief when the direction has one, and every rule after it starts with `html[data-look=\"<name>\"]`.",
    );
  else
    lines.push(
      "The option file above is the whole direction: each builder writes its own, one per page, from the product's parts and the props the slot passes. A foundation block, when the direction has one, applies under `[data-look=\"<name>\"]` on the outermost element it draws.",
      "When the slot's props already carry everything a direction draws, no shared base code is written: the section below names those props and the product's parts, and --base-ready only tells the builders' runs to go on.",
    );
  lines.push(
    "",
    "## Build",
    build ? `\`${build}\`, run in the project root after a direction's files change.` : plain ? "No build command is set: the app serves its source as it is." : "No build: the dev server at the settings' appUrl reloads an option file on save.",
    "",
  );
  if (directions.length) {
    lines.push("## Per direction", "| Direction | Look name | Font | Icons | Illustrations |", "| --- | --- | --- | --- | --- |");
    for (const one of directions) {
      const look = one?.look ?? {};
      const cell = (text) => String(text ?? "").replace(/\|/g, "/").replace(/\s+/g, " ").trim();
      lines.push(`| ${cell(one?.id)} ${cell(one?.label)} | \`${lookNameOf(one)}\` | ${cell(look.font)} | ${cell(look.icons)} | ${cell(look.illustrations)} |`);
    }
    lines.push("");
  }
  lines.push("## The data and handlers a direction may call", FILL_LINE, "");
  return lines.join("\n");
}

/* ------------------------------------------------------------------ the research brief for fonts, icons and pictures */


/** The reference products of an exploration, by name: the sheets --start made (`ref-<name>.jpg`), else the pictures grouped as it groups them. */
export function referenceProducts(referencesDir, sheetsDir) {
  let sheets = [];
  try {
    sheets = readdirSync(sheetsDir).filter((name) => /^ref-.+\.jpg$/.test(name)).map((name) => name.slice(4, -4)).sort();
  } catch {
    /* No sheets yet. */
  }
  if (sheets.length) return sheets;
  return sheetGroups(referencePictures(referencesDir)).map((one) => one.name);
}

/** The device an exploration is drawn for, in a few words, from the map's pages and the settings' devices. */
export function deviceLine(map, settings = null) {
  const questions = Array.isArray(map?.questions) ? map.questions : [];
  const devices = new Set(questions.map((one) => one?.device).filter((one) => typeof one === "string"));
  for (const name of Object.keys(settings?.devices ?? {})) devices.add(name);
  const size = questions.map((one) => one?.viewport).find((one) => Number.isFinite(one?.w)) ?? map?.viewport;
  if (devices.has("phone")) return `a phone${size ? `, ${size.w} by ${size.h}` : ""}`;
  if (devices.has("tablet")) return `a tablet${size ? `, ${size.w} by ${size.h}` : ""}`;
  return size ? `a screen ${size.w} by ${size.h}` : "a desktop browser";
}

/**
 * The whole prompt for the one research subagent the designer starts in its first minute: a few minutes of web research that
 * returns, per reference product, the one typeface, icon set and picture set closest to what that product itself uses.
 */
export function assetsBriefText({ product, products = [], device = "a desktop browser", tool = (name) => `node ${name}` }) {
  const check = `${tool("assets-check.mjs")} --font "<Google Fonts family>:<weights, e.g. 400;600>" --icons <package>@<exact version>:<icon>,<icon> [--pictures <package>@<exact version>:<name>,<name>]`;
  return [
    "You research the type, icons and pictures for a design exploration. Work fast: about three minutes, then answer with what you have.",
    "",
    `The product: ${product}`,
    `The device: ${device}`,
    products.length
      ? `The reference products the directions follow: ${products.join(", ")}`
      : "No reference products are kept yet: the directions wait for the reviewer's reference pictures. Research for the product's own domain and the platform it runs on meanwhile.",
    "",
    products.length ? "Your task, for EACH reference product:" : "Your task, for EACH of three leading products of this domain:",
    "- ONE typeface, ONE icon set, and ONE picture or illustration set only where that product's own screens use pictures. Nothing more per product.",
    "- Each one chosen because it is the closest in feel to what that reference product itself uses: its typeface's proportions and weight, its icon style (line or fill, stroke, corners), its picture style.",
    "- Each one professional in quality and not a default every generated app uses. No set that looks home-made or unfinished, " +
      `no typeface from the overused list (${OVERUSED_FONTS.join(", ")}), no set of the "with icons" family (any withicons-* prefix or package).`,
    "- Never emoji characters, Unicode glyphs or symbols standing in for icons or pictures. Real illustration and 3D packs are welcome, emoji-like ones included.",
    `- Where a reference product's screens use pictures or 3D objects, look at Thiings (https://www.thiings.co, 3D objects): each picture is a free download, and commercial use of the collection needs their license, so say so. Check the pictures you pick with ${tool("assets-check.mjs")} --thiings <slug>,<slug>.`,
    `- A set from Iconify's catalog is checked with ${tool("assets-check.mjs")} --iconify <prefix>:<name>,<name> and loads as https://api.iconify.design/<prefix>/<name>.svg, saved into the project once, never requested per icon on every page load (that service limits requests).`,
    "- A picture pack with fewer pictures than the product needs (one per category, item or empty state it shows) is said so, with how many it has.",
    "- Licenses: free for commercial use or open source only.",
    "",
    "Sources worth opening. Icons: Iconify's open search (icon-sets.iconify.design, or api.iconify.design/search?query=<word>, no key) shows which sets hold an icon for every word the product needs. Typefaces: Google Fonts, Fontshare, foundries' free families. Pictures and illustrations: the makers' own pages and catalogs of free sets.",
    "",
    "For each pick give:",
    "- its name, and one line on what in the reference product it is closest to",
    "- found: the page where you found it, a real URL you opened",
    "- its license, in a few words",
    `- how it loads: a Google Fonts or Fontshare address, or an npm package at a pinned version checked with this command (it asks Google Fonts and the npm registry; run it once with everything you propose; a Fontshare typeface is given by its Fontshare address instead): ${check}`,
    "",
    "Answer with one compact table: reference product, kind, name, closest to, found, license, loads as. Write nothing into the project: no files, no notes.",
  ].join("\n");
}

/* ------------------------------------------------------------------ the session's card, printed by --start */

/** A directions file as JSON laid out to be read: a direction's short fields on one line, each reference and page part on its own. */
export function directionsJson(file) {
  const j = (value) => JSON.stringify(value);
  const field = (key, value) => `${j(key)}: ${j(value)}`;
  const out = ["{"];
  if (file.build !== undefined) out.push(`  ${field("build", file.build)},`);
  out.push(`  "directions": [`);
  file.directions.forEach((one, n) => {
    const { id, label, note, lookName, differs, references, look, reuse, edges, foundation, pages, ...rest } = one;
    const head = [["id", id], ["label", label], ["note", note], ...(lookName !== undefined ? [["lookName", lookName]] : [])].map(([key, value]) => field(key, value)).join(", ");
    out.push(`    { ${head},`, `      ${field("differs", differs)},`);
    if (Array.isArray(references ?? [])) {
      out.push(`      "references": [`);
      (references ?? []).forEach((ref, at) => out.push(`        ${j(ref)}${at < references.length - 1 ? "," : ""}`));
      out.push(`      ],`);
    } else out.push(`      ${field("references", references)},`);
    out.push(`      ${field("look", look)},`, `      ${field("reuse", reuse)},`);
    if (edges !== undefined) out.push(`      ${field("edges", edges)},`);
    if (foundation !== undefined) {
      const { type, weights, margin, spacing, radius, colors } = foundation;
      out.push(`      "foundation": { ${[["type", type], ...(weights !== undefined ? [["weights", weights]] : []), ["margin", margin], ["spacing", spacing], ["radius", radius]].map(([key, value]) => field(key, value)).join(", ")},`);
      out.push(`        ${field("colors", colors)} },`);
    }
    for (const [key, value] of Object.entries(rest)) out.push(`      ${field(key, value)},`);
    out.push(`      "pages": {`);
    const entries = Object.entries(pages ?? {});
    entries.forEach(([page, own], at) => {
      const parts = Object.entries(own).map(([key, value]) => `          ${field(key, value)}`);
      out.push(`        ${j(page)}: {`, parts.join(",\n"), `        }${at < entries.length - 1 ? "," : ""}`);
    });
    out.push(`      }`, `    }${n < file.directions.length - 1 ? "," : ""}`);
  });
  out.push("  ]", "}");
  return out.join("\n");
}

/** The question map's page ids the card's example plans (its first two), and each page's first state id. */
function examplePages(map) {
  const questions = (Array.isArray(map?.questions) ? map.questions : []).filter((one) => one && typeof one.id === "string").slice(0, 2);
  if (questions.length === 0) return [{ id: "home", state: "default" }, { id: "list", state: "default" }];
  return questions.map((one) => ({ id: one.id, state: (one.states ?? []).find((state) => typeof state?.id === "string")?.id ?? "default" }));
}

/**
 * A directions file of two directions over the map's first two pages (or two sample pages), each plan long enough to pass the
 * checks `--from-directions` runs. `reuseFile` is a file of the project a direction builds from.
 */
export function cardExample({ map = null, reuseFile = "src/app.js", build = undefined } = {}) {
  const pages = examplePages(map);
  const [one, two] = pages;
  const ref = (product, page) => `references/${page}/${product}-${page}.jpg`;
  const reuse = [{ what: "The app's own data and handlers, drawn by the look", file: reuseFile }];
  const ledgerPages = {
    [one.id]: {
      answers: "The screen becomes a colored header with tabs, a summary card, and one table of aligned columns",
      screen: [
        { part: "Header", does: "the title centered, the settings icon on the left, and the pill tabs across it" },
        { part: "Summary card", does: "overlaps the header with what was spent, a thin ring, and what is left of the budget" },
        { part: "Table", does: "one line per item with a colored dot, its icon, its name, the amount left and a thin bar" },
      ],
      states: { [one.state]: "the running month with every item listed and one item over its plan in red" },
    },
  };
  const cardsPages = {
    [one.id]: {
      answers: "Every item becomes a large tile in a two column grid under one big amount",
      screen: [
        { part: "Big amount", does: "what is left this month in very large type with the month's name above it" },
        { part: "Tile grid", does: "two tiles across, each with its picture, its name and the amount under it" },
        { part: "Bottom bar", does: "the three tabs and a raised add button fixed to the bottom of the screen" },
      ],
      states: { [one.state]: "the running month with every tile filled and an over tile tinted red" },
    },
  };
  const ledgerRefs = [
    { ref: ref("product-a", one.id), of: `Product A, its ${one.id} screen`, takes: "the colored header with pill tabs, a white summary card overlapping it, and one dense line per item with aligned amounts", page: one.id },
  ];
  const cardsRefs = [
    { ref: ref("product-b", one.id), of: `Product B, its ${one.id} screen`, takes: "big rounded tiles two across with a picture on each, the amount under the name, and a bottom bar", page: one.id },
  ];
  if (two) {
    ledgerPages[two.id] = {
      answers: "Entries read as a dense table grouped by day under the same colored header",
      screen: [
        { part: "Header", does: "the same tabs with the search field inside a white card that overlaps it" },
        { part: "Day labels", does: "each day as a small gray label with that day's total on its right" },
        { part: "Entry lines", does: "one dense line per entry with a colored pill for its category and the amount aligned right" },
      ],
      states: { [two.state]: "this month's entries, newest first, with today's day label on top" },
    };
    cardsPages[two.id] = {
      answers: "Entries become cards grouped by day, each card with the category picture on its left",
      screen: [
        { part: "Title row", does: "the screen title on the left and a search button on the right side" },
        { part: "Day cards", does: "one card per day holding its entries, the day's total in the card's corner" },
        { part: "Bottom bar", does: "the same three tabs and the raised add button, fixed to the bottom edge" },
      ],
      states: { [two.state]: "this month's days as cards, today's card first, each entry with its picture" },
    };
    ledgerRefs.push({ ref: ref("product-a", two.id), of: `Product A, its ${two.id} screen`, takes: "days as small gray labels, one dense line per entry with a colored pill, and the search inside the header", page: two.id });
    cardsRefs.push({ ref: ref("product-b", two.id), of: `Product B, its ${two.id} screen`, takes: "each day as a soft card of its own with pictures on the left and the total in a corner", page: two.id });
  }
  return {
    ...(build ? { build } : {}),
    directions: [
      {
        id: "1-ledger",
        label: "Items as a dense table",
        note: "Every item as one line of a dense table under a colored header",
        lookName: "ledger",
        differs: "The only direction that moves navigation to the top as pill tabs inside a colored header and reads every list as a dense table with aligned columns",
        references: ledgerRefs,
        look: {
          case: "new look",
          font: "Figtree, from Google Fonts",
          icons: "Phosphor Fill 2.1.1, every icon of the screen",
          illustrations: "none: the screens carry color dots, bars and icons only",
          color: "Product A's cool blue header over a near white ground, one color per category",
          sources: [
            { what: "Figtree", found: "https://fonts.google.com/specimen/Figtree" },
            { what: "Phosphor Fill", found: "https://phosphoricons.com/" },
          ],
        },
        reuse,
        edges: ["a very long category name wraps to two lines and never pushes the amount out of its column"],
        pages: ledgerPages,
      },
      {
        id: "2-cards",
        label: "Big tiles two across",
        note: "Big tiles two across, the amount under each, and the tabs at the bottom",
        lookName: "cards",
        differs: "The only direction that turns each item into a large tile in a grid of two columns with the navigation in a bottom bar",
        references: cardsRefs,
        look: {
          case: "new look",
          font: "Manrope, from Google Fonts",
          icons: "Boxicons 2.1.4, every icon of the screen",
          illustrations: "Open Peeps, one drawn person on the empty month",
          color: "Product B's warm gradients on a soft gray ground",
          sources: [
            { what: "Manrope", found: "https://fonts.google.com/specimen/Manrope" },
            { what: "Boxicons", found: "https://boxicons.com/" },
            { what: "Open Peeps", found: "https://www.openpeeps.com/" },
          ],
        },
        reuse,
        edges: ["an item with no picture shows the fallback picture and keeps its tile size"],
        pages: cardsPages,
      },
    ],
  };
}

/** A plain app's question in the map, as the card shows it. */
export const PLAIN_QUESTION = (page) => ({
  id: page.id,
  surface: "Budget",
  title: "Budget",
  note: "What is left this month, by category",
  asked: "five complete redesigns of the Budget screen, after the reference pictures",
  cases: [],
  options: 2,
  device: "phone",
  viewport: { w: 402, h: 874 },
  today: { route: "/", steps: [], fullPage: true },
  slot: "src/index.html@<main id=\"main\"",
  at: "css=#main.budget",
  reuse: [],
  states: [{ id: page.state, label: "The Running Month", source: "src/index.html#drawBudget" }],
});

/** A component stack's question in the map, as the card shows it: drawn inside the real screen at its slot, with no `at`. */
export const COMPONENT_QUESTION = (page) => ({
  id: page.id,
  surface: "Budget",
  title: "Budget",
  note: "What is left this month, by category",
  asked: "five complete redesigns of the Budget screen, after the reference pictures",
  cases: [],
  options: 2,
  device: "desktop",
  viewport: { w: 1440, h: 900 },
  today: { route: "/budget", steps: [] },
  slot: "src/app/budget/BudgetPage.tsx@<BudgetSummary",
  reuse: [],
  states: [{ id: page.state, label: "The Running Month", source: "src/app/budget/BudgetPage.tsx#useBudget" }],
});

/**
 * The card `--start` prints: every command of an exploration in order, the shape of directions.json with an example that passes
 * `--from-directions`, the look contract of the project's stack, what base.md holds, and the go. Plain text, under 120 lines.
 * `floor` is the plan's minimums (explore-map.mjs `PLAN_FLOOR`), passed in so the card says what the check enforces. `impeccable`
 * is Impeccable's folder (`impeccableFolder`), or null when it is not installed.
 */
export function cardText({ slug, stack, map = null, floor, tool = (name) => `node ${name}`, optionText = null, build = null, impeccable = null }) {
  const em = tool("explore-map.mjs");
  const ev = `design-canvas/evidence/${slug}`;
  const ex = `design-canvas/project/explore/${slug}`;
  const plain = stack?.platform === "web" && stack?.stack?.kind === "plain";
  const kind = stack ? (stack.platform === "web" ? `web, ${stack.stack?.kind ?? "unknown"} stack` : stack.platform) : "no stack found";
  const pages = examplePages(map);
  const lines = [];
  lines.push(`The card for the ${slug} exploration (${kind}${stack?.why ? `: ${stack.why}` : ""}). The mechanics are all here: do not open the tools' sources or the reference pages for them.`, "");
  lines.push("== The commands, in order, each with who does it");
  const fork = 'the Agent tool, subagent_type "fork": a copy of this session that knows everything said so far and starts at once';
  const steps = [
    `you: ${em} --canvas ${slug} --start [--references <folder>]   this card and the reference sheets, one per product`,
    `you, at once: ${em} --canvas ${slug} --assets-brief "<the product and who uses it, one line>"   one research subagent (an ordinary subagent, the Agent tool, in the background) with the text as its whole prompt`,
    (stack?.platform === "ios"
      ? `you: photograph today's screens on the simulator, per screen: ${tool("ios/shoot.mjs")} --route <the screen's address> --shots ${ev}/today --label <page>   (it builds the app only when its build is stale; a screen behind a sign-in is reached through design-canvas/project/routes.swift with demo data). `
      : `you: photograph today's screens the way the canvas's camera opens them, per screen: ${tool("craft-check.mjs")} --url <the app's address and path> --device phone --shots ${ev}/today --label <page> [--steps '<json>']   (<page>.png and <page>-full.png). `) +
      `If a picture is not the screen expected (a gate page, a first-run dialog), settle that now in design-canvas/settings.json ("storage", "devices") or dismiss.json, before anything else; for a phone app the settings carry "devices": { "phone": { "touch": true, "only": true } }. ` +
      `Read the code; write PRODUCT.md and ${ev}/inventory.md.`,
    plain
      ? `a fork, the groundwork: start ONE fork of yourself now (${fork}) with a short prompt: write the shared base's code exactly as "How a direction is drawn in this stack" says (computing apart from drawing, a file pair per direction); ` +
        `prove today's screens photograph unchanged with the command of step 3; run ${em} --canvas ${slug} --base and fill its FILL part; run ${em} --canvas ${slug} --base-ready; return in a few lines what a direction may call. ` +
        `Where the Agent tool has no fork type, do the groundwork yourself after the go while the builders write.`
      : `you, the groundwork: put the slot lines and the import around each page's element (below), name that element as the page's "slot" in map.json by text only its line holds (<file>@<text>), run ${tool("../scripts/install-canvas.mjs")} --target . again, and photograph today's screens again to prove they are unchanged; ` +
        `then ${em} --canvas ${slug} --base and fill its FILL part with the props the slot passes and the product's parts a direction may use (no shared code is needed when the props carry everything); then ${em} --canvas ${slug} --base-ready. ` +
        `Only when a direction needs data the screen does not compute yet, write that shared code first (a fork of yourself may do it while you plan).`,
    `you, meanwhile: choose the assets from the research answer and run ${tool("assets-check.mjs")} --font "Figtree:400;700" --icons @phosphor-icons/core@2.1.1:shopping-cart,gear [--pictures <pkg>@<version>:<name>,...] (--iconify <prefix>:<names> and --thiings <slugs> for those sources) until ASSETS PASS; ` +
      `write ${ex}/map.json (the pages) and ${ex}/directions.json (below); ${em} --canvas ${slug} --from-directions until it passes`,
    `you: ${em} --canvas ${slug} --print   it needs ${ev}/base.md ${plain ? "from the groundwork fork (wait for the fork here if it is not back)" : "from step 4"}; show the directions in chat, then end the turn`,
    `you: ${em} --canvas ${slug} --go   after the reviewer's answer; ${plain ? "writes every option file" : "records the go and writes no option file: each builder writes its own"}`,
    `forks, the builders: right after --go and before anything else, one fork of yourself per direction, all started in ONE message, each with the one-line prompt --go prints ("You build direction <id>: run ${em} --canvas ${slug} --brief <id> and follow it."): a fork already carries this session, so never write a builder's brief into its prompt; each ${plain ? "writes its look's files" : `writes its option file per page (${ex}/<page>/<id>${stack?.stack?.optionExt ?? ".tsx"})`}, then runs ${tool("explore-look.mjs")} --canvas ${slug} --direction <id>, opens every picture it names, changes what it sees, and runs it again until LOOK PASS (LOOK AGAIN until a second run shows a visible change). ` +
      `Where there is no fork type: ordinary subagents with the same one-line prompt.`,
    `you, when all are back: look at all directions side by side once (${ev}/built/<id>/), then the round in the foreground: ${tool("snap.mjs")} --explore ${slug}; at ROUND CAPTURED write ${ex}/seen.json, then ${em} --canvas ${slug} --seen`,
  ];
  steps.forEach((one, at) => lines.push(`${String(at + 1).padStart(2)}. ${one}`));
  lines.push(
    "",
    `References first, always: with none given, run ${em} --canvas ${slug} --ask-references, show its question in chat word for word and end the turn; with pictures or products they like, keep them (--start --references <folder>, or Mobbin's screens of the products they name) and build from them. Never screenshots you found on the web yourself.`,
    `No exploration starts without reference pictures: the reviewer's own, or screens found with Mobbin for the products they name, kept in ${referencesFolder(slug)} with notes.md. There is no way around them.`,
    impeccable
      ? "The designs are Impeccable's work: call it with the Skill tool (impeccable) before you plan, and every builder calls it itself before its first file. The canvas's hook refuses the directions and each builder's files until the agent writing them has called it."
      : "Designs come out much better with the design skill Impeccable (impeccable.style). When it is not installed, call the frontend-design skill with the Skill tool instead, before you plan, and every builder calls it itself before its first file (the canvas's hook holds the files until it has); with neither skill, say in one sentence that these designs come out clearly weaker.",
    "",
    "The clock: --start starts it, and --print, --go, every look run and the round print the time since then beside the budget (about 10 minutes for three directions, 15 for five, 20 at most).",
    "",
    "Nothing of a direction is built before the reviewer's go: --brief and the round refuse without it; before it, the groundwork fork writes only the shared base. A direction added or rewritten after the go needs --print and --go again.",
    "",
    `The round photographs every page in scope as it is today as the original: each option's switch flips to it and each sheet shows it in its Today column, so "compare" is never written (an original in another app, "today": { "app" }, still asks for it with "compare": true). Every frame is the whole page; "screenful": true on a question only when the reviewer asked to see the first screen alone, and the round fails a picture that cuts its page.`,
    "",
  );
  lines.push(`== ${ex}/directions.json`);
  lines.push(
    `Required per direction: "id" (<n>-<name>, its option file's name), "label", "note", "differs", "references", "look", "reuse", "pages"; optional "edges" and "lookName" (the look switch's name, else the id without its number). Optional at the top: "build", the command that rebuilds the app, run in the project root.`,
    `"label" says in plain words what the direction does, two to six words taken from its own note, differs, answers or screen parts ("Map first", "Activity as a table"; a reference may follow: "Map first, after Shopify"). A one-word or coined name ("Pulse", "Feed") is refused: it tells the reviewer nothing.`,
    `An optional "foundation" (fixed text sizes, margin, spacing, corners and colors) exists for a direction that needs set values; without one, the builder takes them from the reference pictures.`,
    `"pages" holds, by the map's question id, only "answers", "screen" and "states" (one entry per state id the page lists); every direction plans the same pages. A reference with "page" goes into that page's plan only.`,
    `Limits the check enforces per page plan: at least ${floor.words} words, the direction's shared parts counted in; "differs" ${floor.differs} words; "screen" ${floor.parts} parts, each "does" ${floor.does} words; each state ${floor.state} words; each edge ${floor.edge} words; reference "of" ${floor.of} words and "takes" ${floor.takes} words; a new look's "color" ${floor.color} words; at least ${Math.round(floor.variety * 100)}% distinct words.`,
    `"look": "case" is "new look" or "product look" (as the map's "kind" says); "font", "icons" and "illustrations" name a real source ("none: <why>" for pictures); "sources" holds { "what", "found": "<URL of the page it was found on>" } for each of them, from the research answer, and ${OVERUSED_FONTS.join(", ")} need "asked": true (the person named it) in a new look; a "product look" keeps the product\'s own typeface, whichever it is. Every "ref" is a picture kept under ${ev}/ or one of the page's "references"; every "reuse" file exists. No two directions say the same "differs" or take the same thing from one reference.`,
    `An example that passes (${pages.map((one) => one.id).join(" and ")}; your directions plan every page of the map):`,
  );
  lines.push(...directionsJson(cardExample({ map, build: build ?? (plain ? stack?.stack?.build?.cmd ?? undefined : undefined) })).split("\n"), "");
  if (!map) {
    lines.push(`== ${ex}/map.json, one question per page (written before --from-directions)`);
    lines.push(`{ "canvas": "${slug}", "title": "<product> Redesign", "note": "<one line>", "kind": "new design" | "restructure", "round": 1, "questions": [ <one per page> ] }`);
    lines.push(JSON.stringify(plain ? PLAIN_QUESTION(pages[0]) : COMPONENT_QUESTION(pages[0])), "");
  }
  lines.push("== How a direction is drawn in this stack");
  lines.push(...stackLines({ slug, stack, optionText }));
  lines.push("");
  lines.push(`== ${ev}/base.md, written by --base before --print (builders start from it)`);
  lines.push(
    `- --base writes from this card: the files each direction owns with <name>, how a direction is switched on, the skeleton of a look file, the build command, and per direction its look name, font and icons`,
    `- the groundwork fork fills the one section marked FILL: the data and handlers a direction may call, each named with what it returns or does (from inventory.md); add the font and icon addresses from assets-check`,
    `- --base never overwrites a base.md without a FILL line unless --force is given`,
    `Builders take no photographs of their own: explore-look photographs every screen and sets each beside its reference.`,
  );
  return lines.join("\n");
}

/* ------------------------------------------------------------------ the reference pictures, copied and laid out per product */

const PICTURE = /\.(?:png|jpe?g|webp|gif)$/i;

/** Copies a folder of reference pictures (subfolders and notes.md kept) into `to`; returns the files copied. Same files are skipped. */
export function copyReferences(from, to) {
  const copied = [];
  const walk = (dir, rel) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name.startsWith(".")) continue;
      const source = path.join(dir, entry.name);
      const target = path.join(to, rel, entry.name);
      if (entry.isDirectory()) walk(source, path.join(rel, entry.name));
      else if (entry.isFile() && (PICTURE.test(entry.name) || /\.(?:md|txt)$/i.test(entry.name))) {
        if (existsSync(target) && readFileSync(target).equals(readFileSync(source))) continue;
        mkdirSync(path.dirname(target), { recursive: true });
        copyFileSync(source, target);
        copied.push(target);
      }
    }
  };
  walk(from, "");
  return copied;
}

/** Every picture under a references folder: `[{ file, screen, name }]`, `screen` its subfolder ("" at the top). */
export function referencePictures(dir) {
  const out = [];
  const walk = (at, screen) => {
    let entries = [];
    try {
      entries = readdirSync(at, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name.startsWith(".")) continue;
      if (entry.isDirectory()) walk(path.join(at, entry.name), screen ? `${screen}/${entry.name}` : entry.name);
      else if (PICTURE.test(entry.name)) out.push({ file: path.join(at, entry.name), screen, name: entry.name });
    }
  };
  walk(dir, "");
  return out;
}

/**
 * The sheets to make, `[{ name, pictures }]`: one per reference product, read from the file names (`<product>-...` after any
 * leading word every picture shares, such as a source's name), else one per subfolder.
 */
export function sheetGroups(pictures) {
  if (pictures.length === 0) return [];
  const tokens = pictures.map((one) => one.name.replace(PICTURE, "").toLowerCase().split(/[-_\s]+/).filter(Boolean));
  let skip = 0;
  while (tokens.every((one) => one.length > skip + 1 && one[skip] === tokens[0][skip])) skip += 1;
  const byProduct = new Map();
  pictures.forEach((one, at) => {
    const product = tokens[at][skip] ?? "";
    if (!byProduct.has(product)) byProduct.set(product, []);
    byProduct.get(product).push(one);
  });
  const usable = byProduct.size >= 2 && [...byProduct.values()].some((list) => list.length >= 2) && !byProduct.has("");
  if (usable) return [...byProduct].map(([name, list]) => ({ name: name.replace(/[^a-z0-9-]/g, "") || "other", pictures: list }));
  const byScreen = new Map();
  for (const one of pictures) {
    const name = (one.screen || "references").toLowerCase().replace(/[^a-z0-9-]+/g, "-");
    if (!byScreen.has(name)) byScreen.set(name, []);
    byScreen.get(name).push(one);
  }
  return [...byScreen].map(([name, list]) => ({ name, pictures: list }));
}

/** The height each picture of a reference sheet is drawn at, in CSS px. */
export const SHEET_HEIGHT = 640;

/** The page a sheet is photographed from: per screen a label and its pictures in a row, every picture at one height. */
export function sheetHtml({ title, pictures, dir, height = SHEET_HEIGHT }) {
  const esc = (text) => String(text).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  const src = (file) => esc(path.relative(dir, file).split(path.sep).join("/"));
  const screens = [...new Set(pictures.map((one) => one.screen))];
  const rows = screens
    .map((screen) => {
      const pics = pictures.filter((one) => one.screen === screen).map((one) => `<figure><img src="${src(one.file)}" style="height:${height}px" alt=""><figcaption>${esc(one.name)}</figcaption></figure>`);
      return `<section><h2>${esc(screen || "references")}</h2><div class="pics">${pics.join("")}</div></section>`;
    })
    .join("");
  return `<!doctype html><html><head><meta charset="utf-8"><style>
body { margin: 0; padding: 16px; background: #ffffff; font: 13px/1.3 -apple-system, "Helvetica Neue", Arial, sans-serif; color: #6b6b6b; }
h1 { font-size: 16px; color: #2b2b2b; margin: 0 0 12px; }
h2 { font-size: 13px; margin: 16px 0 6px; }
.pics { display: flex; flex-wrap: wrap; gap: 12px; max-width: 2400px; }
figure { margin: 0; }
img { display: block; width: auto; border: 1px solid #e4e4e4; }
</style></head><body><h1>${esc(title)}</h1>${rows}</body></html>`;
}

/** Photographs each sheet into `outDir/ref-<name>.jpg`, in one browser; returns the files written. */
export async function writeSheets(groups, { outDir, chromium }) {
  const { withBrowser } = await import("./browser-lifecycle.mjs");
  const { pathToFileURL } = await import("node:url");
  if (groups.length === 0) return [];
  mkdirSync(outDir, { recursive: true });
  const written = [];
  await withBrowser(
    chromium,
    {},
    async (browser) => {
      for (const group of groups) {
        const out = path.join(outDir, `ref-${group.name}.jpg`);
        const html = path.join(outDir, `ref-${group.name}.html`);
        writeFileSync(html, sheetHtml({ title: group.name, pictures: group.pictures, dir: outDir }), "utf8");
        const page = await browser.newPage({ viewport: { width: 2440, height: SHEET_HEIGHT + 120 } });
        try {
          /* Local pictures only: nothing leaves the machine. */
          await page.route("**/*", (route) => (route.request().url().startsWith("file:") ? route.continue() : route.abort("blockedbyclient")));
          await page.goto(pathToFileURL(html).href);
          await page.waitForFunction(() => [...document.images].every((image) => image.complete), null, { timeout: 15_000 }).catch(() => undefined);
          await page.screenshot({ path: out, fullPage: true, type: "jpeg", quality: 80 });
          written.push(out);
        } finally {
          await page.close().catch(() => undefined);
        }
      }
    },
    { who: "reference-sheets", timeoutMs: 120_000 },
  );
  return written;
}
