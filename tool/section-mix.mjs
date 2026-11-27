/**
 * design-canvas: a section of Grouped Screens holds versions of one thing.
 *
 * The rule (SKILL.md, "One canvas per page"): inside a page, a section holds the page itself (at rest, loading, empty, failed, a
 * choice made, another tab), then each dialog, menu or panel shown two or more times in a section of its own, then the page's
 * other dialogs, menus and tooltips as sets. The explorer names its sections this way (`sectionsOf` in page-canvases.mjs); a
 * hand-written frame names its section itself, and nothing held it to the rule: one section could gather a page's states and
 * every sheet and dialog opened from it, dozens of mixed surfaces in one row.
 *
 * What a frame shows is read from what it declares: the explorer's `stateKind` and `surface` when it has them; otherwise its
 * steps, where the first press or pointer that opens something names the surface, on its page (a press on a tab or a choice is
 * the page itself, and so is a frame with no such step). A section is mixed when, on one device, two or more different things are each
 * shown two or more times in it: each of those belongs in a section of its own. A set (each surface once) and a page with its
 * states pass.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { readFileSync } from "node:fs";
import path from "node:path";

/** The page itself: a frame that opens nothing. */
export const PAGE = "";
/** Roles of a press that changes the page rather than opening something over it. */
const PAGE_ROLES = new Set(["tab", "radio", "checkbox", "switch", "option"]);
/** A selector that names a tab or a choice. */
const PAGE_SELECTOR = /role=["']?(?:tab|radio|checkbox|switch|option)\b|[-_]tab\b|\btab[-_=\]"']|\[aria-selected|\[aria-checked/i;
const SET_KINDS = new Set(["dialog", "menu", "tooltip", "sheet", "panel"]);

/** What one frame shows: PAGE, or a key naming the surface it opens. */
export function surfaceOf(screen) {
  if (typeof screen?.stateKind === "string") {
    if (!SET_KINDS.has(screen.stateKind)) return PAGE;
    if (typeof screen.surface === "string" && screen.surface.trim()) return `surface:${screen.surface.trim().toLowerCase()}`;
  }
  for (const step of Array.isArray(screen?.steps) ? screen.steps : []) {
    if (!step || typeof step !== "object") continue;
    const target = typeof step.click === "string" ? step.click : typeof step.hover === "string" ? step.hover : null;
    if (target === null) continue;
    if (PAGE_ROLES.has(String(step.role ?? "").toLowerCase()) || (target.startsWith("css=") && PAGE_SELECTOR.test(target))) continue;
    /* The same control on two pages (an Add Text on a photo's editor and on a video's) opens two different things. */
    const page = String(screen.route ?? "").split(/[?#]/)[0].replace(/\d+/g, "#");
    return `${page} ${typeof step.hover === "string" ? "hover" : "press"}:${target.trim().toLowerCase()}`;
  }
  return PAGE;
}

/** Frames drawn in Grouped Screens: not an option, today's frame, an explanation or an edge case of a journey. */
const grouped = (screen) => !screen.explain && !screen.flowOnly && !["exploration", "reference", "explain", "flowOnly"].includes(screen.view);
/** How many states a list of frames shows: a foldable phone's two folds of one state are one. */
const states = (list) => (list.some((one) => one.fold) ? Math.max(list.filter((one) => one.fold !== "folded").length, list.filter((one) => one.fold === "folded").length) : list.length);

/**
 * The sections that mix surfaces, per device: `{ kind, device, frames, surfaces: [{ key, name, frames }] }`, the surfaces in the
 * order their first frame is declared, the page itself first. `screens` is the served or dumped list (each with `kind`, `device`,
 * `label`, `steps`, and the explorer's `stateKind` and `surface` where it has them).
 */
export function mixedSections(screens, { explorer = new Set() } = {}) {
  const sections = new Map();
  for (const screen of screens ?? []) {
    /* The explorer names its own frames' sections by this rule (`sectionsOf`); only frames written by hand are judged. */
    if (!screen || !grouped(screen) || explorer.has(screen.id)) continue;
    const key = `${screen.device ?? "desktop"}\u0000${screen.kind ?? "Other"}`;
    if (!sections.has(key)) sections.set(key, []);
    sections.get(key).push(screen);
  }
  const out = [];
  for (const [key, frames] of sections) {
    const [device, kind] = key.split("\u0000");
    const bySurface = new Map();
    for (const frame of frames) {
      const surface = surfaceOf(frame);
      if (!bySurface.has(surface)) bySurface.set(surface, []);
      bySurface.get(surface).push(frame);
    }
    const repeated = [...bySurface.values()].filter((list) => states(list) >= 2);
    if (repeated.length < 2) continue;
    const surfaces = [...bySurface.entries()]
      .sort(([a], [b]) => (a === PAGE ? -1 : b === PAGE ? 1 : 0))
      .map(([surface, list]) => ({ key: surface, name: surface === PAGE ? kind : String(list[0].label ?? list[0].id), frames: list.length, states: states(list) }));
    out.push({ kind, device, frames: frames.length, surfaces });
  }
  return out;
}

/** One plain line for a mixed section: which section, how many frames, what it mixes and what to split it into. */
export function mixLine(mix) {
  const shown = mix.surfaces.filter((one) => one.key !== PAGE);
  const page = mix.surfaces.find((one) => one.key === PAGE);
  const own = shown.filter((one) => one.states >= 2);
  const once = shown.filter((one) => one.states < 2);
  const list = (items, cap = 6) => `${items.slice(0, cap).map((one) => `"${one.name}" (${one.frames})`).join(", ")}${items.length > cap ? `, and ${items.length - cap} more` : ""}`;
  const parts = [
    ...(page ? [`"${mix.kind}" for the page itself (${page.frames})`] : []),
    ...own.map((one) => `"${mix.kind}: ${one.name}"`),
    ...(once.length > 0 ? [`one set for the ${once.length} surface(s) shown once`] : []),
  ];
  return (
    `section "${mix.kind}" (${mix.device}) holds ${mix.frames} frames of ${mix.surfaces.length} different things: ${list(mix.surfaces)}. ` +
    `A section holds versions of one thing: give each its own \`kind\`, ${parts.join(", ")}`
  );
}

/**
 * The run's closing notes for a canvas: one line per mixed section of frames written by hand. The explorer's own frames are read
 * from its output for the canvas (`generated/<slug>.json`), and left out.
 */
export function sectionMixNotes({ canvasDir, slug, screens }) {
  let explorer = new Set();
  try {
    const generated = JSON.parse(readFileSync(path.join(canvasDir, "generated", `${slug}.json`), "utf8"));
    explorer = new Set((generated?.flows ?? []).flatMap((flow) => (Array.isArray(flow?.screens) ? flow.screens : []).map((one) => one?.id)));
  } catch {
    /* No explorer output: every frame was written by hand. */
  }
  return mixedSections(screens, { explorer }).map(mixLine);
}
