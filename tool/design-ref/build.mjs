#!/usr/bin/env node
/**
 * Builds the reference viewer: the canvas exactly as skill commit e5c39c8 drew it, bundled without Next and styled the
 * way its host compiled it.
 *
 *   node tool/design-ref/build.mjs                       the e5c39c8 viewer into tool/design-ref/.work/e5c39c8/
 *   node tool/design-ref/build.mjs --name approved       the same viewer with the later edits listed in APPROVED below
 *   node tool/design-ref/build.mjs --source <dir> --name <name>
 *                                                        another copy of a viewer (a folder holding canvas-page.tsx and
 *                                                        core/), for comparing it against the reference
 *
 * Steps: `git archive` of e5c39c8's core/ and tool/canvas-page.tsx, laid out the way the installer placed them in a
 * project (design-canvas/canvas-page.tsx beside design-canvas/core/); esbuild over a small entry with `next/navigation`
 * replaced by shim/next-navigation.mjs; Tailwind 3.4.18 over design-canvas/** (tests excluded, as the host's globs
 * did) with the host's theme pieces from host-theme.mjs; the host's global CSS after the utilities; Inter as next/font
 * loaded it. Needs `npm install` in tool/design-ref once.
 */
import { execFileSync } from "node:child_process";
import { cpSync, copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import esbuild from "esbuild";
import postcss from "postcss";
import tailwind from "tailwindcss";

import { FONT_CSS, GLOBAL_CSS, PLUGINS, THEME } from "./host-theme.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SKILL = path.resolve(HERE, "..", "..");
export const REFERENCE_COMMIT = "e5c39c8";
export const FIXTURE = path.join(SKILL, "tool", "tests", "fixtures", "design-sample", "design-canvas");

function arg(name) {
  const at = process.argv.indexOf(name);
  return at > 0 ? process.argv[at + 1] : undefined;
}

/** Lays the viewer out under `<work>/design-canvas/` the way a project held it. */
function extract(work, source) {
  const canvas = path.join(work, "design-canvas");
  rmSync(work, { recursive: true, force: true });
  mkdirSync(canvas, { recursive: true });
  if (source) {
    cpSync(path.join(source, "core"), path.join(canvas, "core"), {
      recursive: true,
      filter: (from) => !from.includes(`${path.sep}__tests__`) && !/\.json$/.test(from),
    });
    copyFileSync(path.join(source, "canvas-page.tsx"), path.join(canvas, "canvas-page.tsx"));
    return canvas;
  }
  const scratch = path.join(work, "archive");
  mkdirSync(scratch, { recursive: true });
  const tar = execFileSync("git", ["-C", SKILL, "archive", REFERENCE_COMMIT, "core", "tool/canvas-page.tsx"], { maxBuffer: 64 << 20 });
  execFileSync("tar", ["-x", "-C", scratch], { input: tar });
  cpSync(path.join(scratch, "core"), path.join(canvas, "core"), { recursive: true, filter: (from) => !from.includes(`${path.sep}__tests__`) });
  copyFileSync(path.join(scratch, "tool", "canvas-page.tsx"), path.join(canvas, "canvas-page.tsx"));
  rmSync(scratch, { recursive: true, force: true });
  return canvas;
}

/**
 * The approved variant: the reference viewer with the later changes that are removals or rules rather than new parts, applied
 * to its own source, so the design test holds today's canvas against the current reference look. Each edit is one exact piece
 * of e5c39c8's code and must be found exactly once.
 *   - The Exploration tab's round heading ("The first directions" and its line) is gone, and the tab fits its sections alone.
 *   - No separate frame of today's design opens an exploration panel: each option's own switch shows today's screen.
 *   - The comments in the review bar are the ones on the frames the tab draws on any device the canvas holds, so a tab
 *     with nothing to review shows no comments queue.
 *   - Every status edge has one shape, steady at any zoom (a gap of the canvas ground, then a 4px line): the new screen's
 *     blue and the failed screen's red, as the changed screens' orange is drawn.
 *   - A phone frame's caption and foot stay inside its picture: a smaller name that truncates and shows in full on hover, its
 *     link always beside it, the verdicts on a line of their own lined up with the name and the picture, no file badges.
 *   - The Hand Off menu is titled by what travels and has no exploration-done checkbox; Send to the agent and a lesser Copy
 *     sit side by side, and the prompt itself is never drawn (a new part, `handoff-send`). The menu is 360px wide.
 *   - Icons take a solid color, never white at lowered opacity: each is what its old translucent white drew over its surface
 *     (the grey of white/70 on the chrome, of white/45 on the note box, of white/35 at 70 percent on the Hand Off panel, and
 *     the tints of white/85 on the review bars).
 *   - The tabs keep one fixed order, Grouped Screens, User Flows, Exploration, and the canvas opens on the first one with
 *     something on it: a canvas with screens opens on Grouped Screens.
 *   - The tabs are views of one canvas, so they carry no dots, and the review row is the whole canvas's: its new screens and
 *     its comments are the ones on every tab, so it shows on every tab while anything waits anywhere.
 *   - Opening a comment, by its pin or the review row, fits the frame it was drawn on, its whole picture and the caption
 *     above it, with the surface's frame fit (never past actual size); closing a pin leaves the view where it is.
 *   - A fit centres what it fits in the band the toolbar and any bottom row leave free, so the gaps above and below match.
 *   - A bar that shows or goes after the opening fit (the review row once the comments load) re-centres the opening view, while
 *     the view is still the one the opening fit set; once anything else has moved it or the person has pressed or typed
 *     anything (a menu opening is a bar too), a bar never moves the view.
 */
export const APPROVED = "approved";
const STATUS_LINE = (color) =>
  `0 0 0 calc(2px * var(--canvas-inv-zoom, 1)) hsl(192 12% 13%), 0 0 0 calc(4px * var(--canvas-inv-zoom, 1)) ${color}, 0 \${RING * 8}px \${RING * 22}px hsl(0 0% 0% / 0.55)`;
const APPROVED_EDITS = [
  {
    file: "core/canvas-edges.tsx",
    what: "the press highlights are violet, a color nothing else on the canvas uses",
    from: 'const ORIGIN_ACCENT = "hsl(28 95% 55%)";',
    to: 'const ORIGIN_ACCENT = "hsl(262 83% 66%)";',
  },
  {
    file: "core/canvas-origins.tsx",
    what: "the press highlight's ring is violet",
    from: 'const ORIGIN_ACCENT = "hsl(28 95% 55%)";',
    to: 'const ORIGIN_ACCENT = "hsl(262 83% 66%)";',
  },
  {
    file: "core/canvas-origins.tsx",
    what: "the press highlight's fill is violet",
    from: 'background: "hsl(28 95% 55% / 0.16)",',
    to: 'background: "hsl(262 83% 66% / 0.16)",',
  },
  {
    file: "core/canvas-view.tsx",
    what: "the press-highlights switch, on, is violet like its highlights",
    from: '? "bg-[hsl(28_95%_55%/0.18)] text-[hsl(28_95%_60%)]"',
    to: '? "bg-[hsl(262_83%_66%/0.18)] text-[hsl(262_83%_74%)]"',
  },
  {
    file: "core/canvas-frame.tsx",
    what: "no file or page names under a screen: its chips are its Design System parts, a new part",
    from: `fitBadges(
    screen.source ?? [],`,
    to: `fitBadges(
    [] as string[],`,
  },
  {
    file: "core/canvas-view.tsx",
    what: "Comment, while on, looks like a chosen tab",
    from: "commenting ? BAR_MODE_ON : BAR_QUIET,",
    to: "commenting ? BAR_TAB_ON : BAR_QUIET,",
  },
  {
    file: "core/canvas-view.tsx",
    what: "a tab's corner dot is white, like the canvas list's",
    from: 'className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-[hsl(211_100%_60%)]"',
    to: 'className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-white"',
  },
  {
    file: "core/canvas-frame.tsx",
    what: "the new screen's edge is the steady status edge",
    from: "const NEW_EDGE = `0 0 0 ${RING * 1.5}px hsl(206 92% 66% / 0.95), 0 ${RING * 8}px ${RING * 22}px hsl(0 0% 0% / 0.55)`;",
    to: `const NEW_EDGE = \`${STATUS_LINE("hsl(206 92% 66% / 0.95)")}\`;`,
  },
  {
    file: "core/canvas-frame.tsx",
    what: "the failed screen's edge is the steady status edge",
    from: "? `0 0 0 ${RING}px ${RED}, 0 ${RING * 8}px ${RING * 22}px hsl(0 0% 0% / 0.55)`",
    to: `? \`${STATUS_LINE("${RED}")}\``,
  },
  {
    file: "core/canvas-view.tsx",
    what: "the round heading is not drawn",
    from: `{view === "explore" && layout.groups.length > 0 ? (`,
    to: `{false ? (`,
  },
  {
    file: "core/canvas-view.tsx",
    what: "the tab fits its sections alone",
    from: `const lift = view === "explore" ? HEADING_LIFT : 0;`,
    to: `const lift = 0;`,
  },
  {
    file: "core/graph-layout.ts",
    what: "no frame of today's design opens a panel",
    from: `      ...(originalScreen
        ? [{ screens: [originalScreen], incumbent: true }]`,
    to: `      ...(false
        ? [{ screens: [originalScreen!], incumbent: true }]`,
  },
  {
    file: "core/canvas-view.tsx",
    what: "the comments queue holds the tab's frames on every device the canvas holds, the devices being views of one canvas",
    from: `      visible.filter(
        (comment) =>
          comment.consumedAt && (!comment.kind || comment.kind === "note"),
      ),
    [visible],`,
    to: `      visible.filter(
        (comment) =>
          comment.consumedAt &&
          (!comment.kind || comment.kind === "note") &&
          allScreens(declaration).some(
            ({ screen, view: drawnIn }) =>
              screen.id === comment.screenId &&
              (drawnIn === "flow"
                ? view === "flows" || view === "kinds"
                : drawnIn === "flowOnly"
                  ? view === "flows"
                  : drawnIn === "kinds"
                    ? view === "kinds"
                    : drawnIn === "exploration" && view === "explore"),
          ),
      ),
    [visible, declaration, view],`,
  },
  {
    file: "core/graph-layout.ts",
    what: "a phone frame's chrome is its picture's width",
    from: "? Math.max(frame, PHONE_CHROME_W)",
    to: "? frame",
  },
  {
    file: "core/graph-layout.ts",
    what: "a section is wide enough for its heading and the heading's link, which a section of one phone frame now shows",
    from: "return Math.max(width, title.length * TITLE_CHAR_W);",
    to: "return Math.max(width, title.length * TITLE_CHAR_W + 13 + 106);",
  },
  {
    file: "core/canvas-frame.tsx",
    what: "a phone frame's caption stacks its name line over its verdicts",
    from: `className="absolute bottom-full left-0 flex items-center text-white"`,
    to: `className={(screen.device ?? "desktop") === "phone" ? "absolute bottom-full left-0 flex text-white flex-col items-start" : "absolute bottom-full left-0 flex text-white items-center"}`,
  },
  {
    file: "core/canvas-frame.tsx",
    what: "a phone frame's name is a little smaller and takes its own width in a line of its own (a name cut short shows in full in the canvas's hint, not a browser title)",
    from: `<span
            className="min-w-0 flex-1 truncate font-semibold tracking-[-0.015em]"
            style={{ fontSize: NAME_SIZE, lineHeight: 1.15 }}
          >`,
    to: `{((line) => (screen.device ?? "desktop") === "phone" ? <span className="flex w-full min-w-0 items-center" style={{ gap: 12 }}>{line}</span> : line)(<span
            className={(screen.device ?? "desktop") === "phone" ? "min-w-0 truncate font-semibold tracking-[-0.015em] flex-initial" : "min-w-0 truncate font-semibold tracking-[-0.015em] flex-1"}
            style={{ fontSize: (screen.device ?? "desktop") === "phone" ? 34 : NAME_SIZE, lineHeight: 1.15 }}
          >`,
  },
  {
    file: "core/canvas-frame.tsx",
    what: "the name line closes",
    from: `{flipped ? flipped.screen.label : screen.label}
          </span>

          {/**
           * LIKE AND DISLIKE`,
    to: `{flipped ? flipped.screen.label : screen.label}
          </span>)}

          {/**
           * LIKE AND DISLIKE`,
  },
  {
    file: "core/canvas-frame.tsx",
    what: "a phone frame's verdicts start where its name and picture do, the glyph lined up, not its circle",
    from: `<span className="flex shrink-0 items-center" style={{ gap: 4 }}>`,
    to: `<span className="flex shrink-0 items-center" style={{ gap: 4, marginLeft: (screen.device ?? "desktop") === "phone" ? (-(1.7 - 1) * 34) / 2 : undefined }}>`,
  },
  {
    file: "core/canvas-frame.tsx",
    what: "a phone frame's verdicts follow its name size",
    from: "style={{ width: NAME_SIZE * 1.7, height: NAME_SIZE * 1.7 }}",
    to: `style={(screen.device ?? "desktop") === "phone" ? { width: 34 * 1.7, height: 34 * 1.7 } : { width: NAME_SIZE * 1.7, height: NAME_SIZE * 1.7 }}`,
  },
  {
    file: "core/canvas-frame.tsx",
    what: "and so does their glyph",
    from: "<Glyph size={Math.round(NAME_SIZE)} />",
    to: `<Glyph size={Math.round((screen.device ?? "desktop") === "phone" ? 34 : NAME_SIZE)} />`,
  },
  {
    file: "core/canvas-frame.tsx",
    what: "a phone frame has no file badges",
    from: `        {flipped
          ? null
          : shownSource.map((file) => (`,
    to: `        {flipped || (screen.device ?? "desktop") === "phone"
          ? null
          : shownSource.map((file) => (`,
  },
  {
    file: "core/canvas-frame.tsx",
    what: "nor the badge that counts the files left out",
    from: "{!flipped && hiddenSource.length > 0 ? (",
    to: `{!flipped && (screen.device ?? "desktop") !== "phone" && hiddenSource.length > 0 ? (`,
  },
  {
    file: "core/canvas-view.tsx",
    what: "the Hand Off menu's first line is its title and only counts what travels",
    from: '<p className="text-[0.8125rem] text-white">\n                  {handoffSummary}. Give the agent this line:',
    to: '<p className="text-[0.9375rem] font-semibold text-white">\n                  {handoffSummary}',
  },
  {
    file: "core/canvas-view.tsx",
    what: "no exploration-done checkbox in the Hand Off menu: the exploration ends on the reviewer's words",
    from: '{view === "explore" && handoffPanels.length > 0 ? (',
    to: "{false ? (",
  },
  {
    file: "core/canvas-view.tsx",
    what: "the prompt itself is never drawn: Copy, in the new part handoff-send, puts it on the clipboard",
    from: 'className="mt-2 max-h-[168px] overflow-y-auto',
    to: 'className="hidden mt-2 max-h-[168px] overflow-y-auto',
  },
  {
    file: "core/canvas-view.tsx",
    what: "and so is the button that copies it",
    from: 'className="inline-flex h-8 items-center gap-1.5 rounded-full bg-white px-3 text-[0.75rem] font-medium text-[hsl(180_15%_5.5%)]"',
    to: 'className="hidden"',
  },
  {
    file: "core/canvas-view.tsx",
    what: "the Hand Off menu is 360px wide",
    from: '"absolute right-0 top-[calc(100%+12px)] w-[420px] origin-top-right',
    to: '"absolute right-0 top-[calc(100%+12px)] w-[360px] origin-top-right',
  },
  {
    file: "core/canvas-view.tsx",
    what: "icons are solid: the switcher's chevron is the grey white/70 draws on the chrome, white on the control's hover",
    from: `              className={cn(BAR_ITEM, BAR_PAD, BAR_QUIET)}
            >
              {/* Truncated anyway: a project can declare a longer title than the copy checker allows. */}
              <span className="max-w-[220px] truncate">{declaration.title}</span>
              <IconChevron
                className={cn(
                  "transition-transform motion-reduce:transition-none",`,
    to: `              className={cn(BAR_ITEM, BAR_PAD, BAR_QUIET, "group")}
            >
              {/* Truncated anyway: a project can declare a longer title than the copy checker allows. */}
              <span className="max-w-[220px] truncate">{declaration.title}</span>
              <IconChevron
                className={cn(
                  "text-[rgb(182_183_183)] group-hover:text-white transition-[color,transform] motion-reduce:transition-none",`,
  },
  {
    file: "core/canvas-view.tsx",
    what: "a quiet device button, an icon alone, is that solid grey",
    from: "device === one ? BAR_TAB_ON : BAR_QUIET,",
    to: 'device === one ? BAR_TAB_ON : "text-[rgb(182_183_183)] hover:bg-white/[0.08] hover:text-white",',
  },
  {
    file: "core/canvas-view.tsx",
    what: "so is the press-highlights switch while off",
    from: `? "bg-[hsl(262_83%_66%/0.18)] text-[hsl(262_83%_74%)]"
                : BAR_QUIET,`,
    to: `? "bg-[hsl(262_83%_66%/0.18)] text-[hsl(262_83%_74%)]"
                : "text-[rgb(182_183_183)] hover:bg-white/[0.08] hover:text-white",`,
  },
  {
    file: "core/canvas-view.tsx",
    what: "the Comment icon, off, is the grey beside its white/70 word",
    from: `              commenting ? BAR_TAB_ON : BAR_QUIET,
            )}
          >
            <IconComment />`,
    to: `              commenting ? BAR_TAB_ON : BAR_QUIET,
              "group",
            )}
          >
            <IconComment className={commenting ? undefined : "text-[rgb(182_183_183)] group-hover:text-white transition-[color,transform]"} />`,
  },
  {
    file: "core/canvas-view.tsx",
    what: "zoom out is the solid grey",
    from: `          aria-label="Zoom out"
          className={cn(BAR_ITEM, BAR_QUIET, BAR_SQUARE)}`,
    to: `          aria-label="Zoom out"
          className={cn(BAR_ITEM, "text-[rgb(182_183_183)] hover:bg-white/[0.08] hover:text-white", BAR_SQUARE)}`,
  },
  {
    file: "core/canvas-view.tsx",
    what: "and zoom in",
    from: `          aria-label="Zoom in"
          className={cn(BAR_ITEM, BAR_QUIET, BAR_SQUARE)}`,
    to: `          aria-label="Zoom in"
          className={cn(BAR_ITEM, "text-[rgb(182_183_183)] hover:bg-white/[0.08] hover:text-white", BAR_SQUARE)}`,
  },
  {
    file: "core/canvas-view.tsx",
    what: "the review bar's arrows are the solid tint white/85 draws on that bar: previous",
    from: `            aria-label="Previous"
            className={cn(BAR_ITEM, REVIEW_QUIET, BAR_SQUARE)}`,
    to: `            aria-label="Previous"
            className={cn(BAR_ITEM, onNew ? "text-[rgb(223_232_239)]" : "text-[rgb(223_234_229)]", "hover:bg-white/[0.16] hover:text-white transition-colors", BAR_SQUARE)}`,
  },
  {
    file: "core/canvas-view.tsx",
    what: "and next",
    from: `            aria-label="Next"
            className={cn(BAR_ITEM, REVIEW_QUIET, BAR_SQUARE)}`,
    to: `            aria-label="Next"
            className={cn(BAR_ITEM, onNew ? "text-[rgb(223_232_239)]" : "text-[rgb(223_234_229)]", "hover:bg-white/[0.16] hover:text-white transition-colors", BAR_SQUARE)}`,
  },
  {
    file: "core/canvas-view.tsx",
    what: "and the switch to the other queue, on that queue's bar",
    from: `                onClick={() => step(onNew ? newHere.length : 0)}
                className={cn(BAR_ITEM, REVIEW_QUIET, BAR_SQUARE)}`,
    to: `                onClick={() => step(onNew ? newHere.length : 0)}
                className={cn(BAR_ITEM, onNew ? "text-[rgb(223_234_229)]" : "text-[rgb(223_232_239)]", "hover:bg-white/[0.16] hover:text-white transition-colors", BAR_SQUARE)}`,
  },
  {
    file: "core/canvas-frame.tsx",
    what: "the open note's X is the solid grey white/45 draws on the note box",
    from: "absolute right-3 top-3 grid h-7 w-7 place-items-center rounded-full text-white/45 transition-colors",
    to: "absolute right-3 top-3 grid h-7 w-7 place-items-center rounded-full text-[rgb(121_124_124)] transition-colors",
  },
  {
    file: "core/canvas-tooltip.tsx",
    what: "an info mark takes no opacity: its color is its own",
    from: '<IconInfo size={mark} className="opacity-70" />',
    to: "<IconInfo size={mark} className={markClassName} />",
  },
  {
    file: "core/canvas-tooltip.tsx",
    what: "given by the caller",
    from: `  mark = 15,
  className = "",`,
    to: `  mark = 15,
  markClassName = "",
  className = "",`,
  },
  {
    file: "core/canvas-tooltip.tsx",
    what: "as a prop",
    from: `  mark?: number;
  className?: string;`,
    to: `  mark?: number;
  markClassName?: string;
  className?: string;`,
  },
  {
    file: "core/canvas-view.tsx",
    what: "the mark beside Where? is the solid grey its white/35 at 70 percent drew on the panel",
    from: `                    label="Where?"`,
    to: `                    label="Where?"
                    markClassName="text-[rgb(71_75_75)]"`,
  },
  {
    file: "core/canvas-frame.tsx",
    what: "the turned option's caption names the original design",
    from: `? "Today: "`,
    to: `? "Original: "`,
  },
  {
    file: "core/canvas-view.tsx",
    what: "the tabs keep one fixed order on every canvas: Grouped Screens, User Flows, Exploration",
    from: `() => (exploring ? ["explore", "kinds", "flows"] : ["kinds", "flows"]),`,
    to: `() => (exploring ? ["kinds", "flows", "explore"] : ["kinds", "flows"]),`,
  },
  {
    file: "core/canvas-view.tsx",
    what: "the canvas opens on its first tab with something on it, so only a canvas holding nothing but options opens on Exploration",
    from: `(declaration.explorations ?? []).length > 0 ? "explore" : "kinds",`,
    to: `!declaration.flows.some((flow) => flow.screens.length > 0) && (declaration.explorations ?? []).length > 0 ? "explore" : "kinds",`,
  },
  {
    file: "core/canvas-view.tsx",
    what: "the tabs carry no dots: they are views of one canvas, whose review row covers them all",
    from: "{unseenTabs.has(mode) ? (",
    to: "{false ? (",
  },
  {
    file: "core/canvas-view.tsx",
    what: "the review row's new screens are the whole canvas's, each once, in the tabs' order",
    from: "const newHere = useMemo(() => unseenByTab[view], [unseenByTab, view]);",
    to: "const newHere = useMemo(() => [...new Set([...unseenByTab.kinds, ...unseenByTab.flows, ...unseenByTab.explore])], [unseenByTab]);",
  },
  {
    file: "core/canvas-view.tsx",
    what: "and its comments are the ones on the frames any tab draws",
    from: `              (drawnIn === "flow"
                ? view === "flows" || view === "kinds"
                : drawnIn === "flowOnly"
                  ? view === "flows"
                  : drawnIn === "kinds"
                    ? view === "kinds"
                    : drawnIn === "exploration" && view === "explore"),`,
    to: `              ["flow", "flowOnly", "kinds", "exploration"].includes(drawnIn),`,
  },
  {
    file: "core/canvas-view.tsx",
    what: "opening a comment fits its own frame, the whole picture and the caption above it, with the surface's frame fit",
    from: `      if (node) {
        const PADDING = 420;
        const region = comment.region;
        surface.current?.centre(
          {
            x: node.x + (region.xPct / 100) * node.w,
            y: node.y + (region.yPct / 100) * node.h,
            w: Math.max((region.wPct / 100) * node.w, 200),
            h: (region.hPct / 100) * node.h + PADDING,
          },
          1,
        );
      }
      setOpenPin(comment.id);
    },
    [layout],`,
    to: `      if (node) {
        const caption = view === "flows" ? 0 : (node.screen.device ?? DEFAULT_DEVICE) === "phone" ? 160 : 90;
        surface.current?.frame({ x: node.x, y: node.y - caption, w: node.w, h: node.h + caption });
      }
      setOpenPin(comment.id);
    },
    [layout, view],`,
  },
  {
    file: "core/canvas-view.tsx",
    what: "a pin pressed opens its comment the way the review row does; closing it leaves the view where it is",
    from: "onOpenPin={setOpenPin}",
    to: `onOpenPin={(id) => {
          const comment = id ? visible.find((one) => one.id === id) : undefined;
          if (comment) focus(comment);
          else setOpenPin(id);
        }}`,
  },
  {
    file: "core/canvas-surface.tsx",
    what: "the open note box takes the zoom on every change, so it counter-scales by exactly 1/zoom wherever a comment lands",
    from: "node.style.transform = `translate3d(${x}px, ${y}px, 0) scale(${z})`;",
    to: "node.style.transform = `translate3d(${x}px, ${y}px, 0) scale(${z})`;\n    node.querySelectorAll<HTMLElement>(\"[data-canvas-pin-open]\").forEach((box) => box.style.setProperty(\"--canvas-inv-zoom\", String(1 / z)));",
  },  {
    file: "core/canvas-surface.tsx",
    what: "a fit centres its box in the band the bars along the top and the bottom of the window leave free, not in the whole window",
    from: "centre(box, z);",
    to: `const bars = [...document.querySelectorAll<HTMLElement>("[data-canvas-chrome]")]
        .filter((el) => !el.closest("[data-canvas-world]"))
        .map((el) => el.getBoundingClientRect());
      const offset = hostRef.current?.getBoundingClientRect().top ?? 0;
      let top = 0;
      let bottom = 0;
      for (const bar of bars) {
        if (bar.width <= 0 || bar.height <= 0 || bar.height > h / 3) continue;
        if (bar.bottom - offset <= h / 3) top = Math.max(top, bar.bottom - offset);
        else if (bar.top - offset >= (h * 2) / 3) bottom = Math.max(bottom, h - (bar.top - offset));
      }
      centre({ ...box, y: box.y - (top - bottom) / (2 * z) }, z);`,
  },
  {
    file: "core/canvas-surface.tsx",
    what: "the opening view follows a bar that shows or goes after the opening fit, until anything else moves the view or the person presses or types",
    from: "    onPlaced?.();\n  }, [opening, frame, paint, onPlaced]);",
    to: `    openingView.current = { at: { ...target.current }, band: bandNow() };
    onPlaced?.();
  }, [opening, frame, paint, onPlaced]);

  const openingView = useRef<{ at: Transform; band: { top: number; bottom: number } } | null>(null);
  const bandNow = () => {
    const h = viewport().h;
    const offset = hostRef.current?.getBoundingClientRect().top ?? 0;
    let top = 0;
    let bottom = 0;
    for (const el of document.querySelectorAll<HTMLElement>("[data-canvas-chrome]")) {
      if (el.closest("[data-canvas-world]")) continue;
      const bar = el.getBoundingClientRect();
      if (bar.width <= 0 || bar.height <= 0 || bar.height > h / 3) continue;
      if (bar.bottom - offset <= h / 3) top = Math.max(top, bar.bottom - offset);
      else if (bar.top - offset >= (h * 2) / 3) bottom = Math.max(bottom, h - (bar.top - offset));
    }
    return { top, bottom };
  };
  useEffect(() => {
    if (!placed || !openingView.current) return;
    let pending = 0;
    const observer = new MutationObserver(() => {
      if (pending === 0) pending = window.requestAnimationFrame(follow);
    });
    const stop = () => {
      openingView.current = null;
      observer.disconnect();
      window.removeEventListener("pointerdown", stop, true);
      window.removeEventListener("keydown", stop, true);
    };
    function follow() {
      pending = 0;
      const was = openingView.current;
      const to = target.current;
      if (!was || to.x !== was.at.x || to.y !== was.at.y || to.z !== was.at.z) return stop();
      const band = bandNow();
      const shift = (band.top - band.bottom - (was.band.top - was.band.bottom)) / 2;
      openingView.current = { at: was.at, band };
      if (Math.abs(shift) < 0.5) return;
      target.current = { ...to, y: to.y + shift };
      openingView.current = { at: { ...target.current }, band };
      run();
    }
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["class", "style", "hidden"] });
    window.addEventListener("pointerdown", stop, true);
    window.addEventListener("keydown", stop, true);
    return () => {
      observer.disconnect();
      window.cancelAnimationFrame(pending);
      window.removeEventListener("pointerdown", stop, true);
      window.removeEventListener("keydown", stop, true);
    };
  }, [placed, run]);`,
  },
];

function applyApproved(canvas) {
  for (const edit of APPROVED_EDITS) {
    const file = path.join(canvas, edit.file);
    const text = readFileSync(file, "utf8");
    const count = text.split(edit.from).length - 1;
    if (count !== 1) throw new Error(`build: the approved edit "${edit.what}" found its code ${count} times in ${edit.file}, not once`);
    writeFileSync(file, text.replace(edit.from, edit.to));
  }
}

export async function build({ name = REFERENCE_COMMIT, source } = {}) {
  const work = path.join(HERE, ".work", name);
  const canvas = extract(work, source);
  if (name === APPROVED) applyApproved(canvas);

  const entry = path.join(work, "entry.tsx");
  writeFileSync(
    entry,
    `import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { CanvasPage } from "./design-canvas/canvas-page";
import { CANVASES } from ${JSON.stringify(path.join(FIXTURE, "project", "flows.ts"))};

const slug = decodeURIComponent(window.location.pathname.split("/")[2] ?? "");
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <CanvasPage canvases={CANVASES} canvas={slug} />
  </StrictMode>,
);
`,
  );
  await esbuild.build({
    entryPoints: [entry],
    bundle: true,
    outfile: path.join(work, "canvas.js"),
    format: "iife",
    jsx: "automatic",
    target: "es2020",
    alias: { "next/navigation": path.join(HERE, "shim", "next-navigation.mjs") },
    define: {
      "process.env.NODE_ENV": JSON.stringify("development"),
      "process.env.NEXT_PUBLIC_CANVAS_VIEW_ONLY": "undefined",
    },
    logLevel: "warning",
  });

  const config = {
    content: [path.join(canvas, "**", "*.{ts,tsx}"), `!${path.join(canvas, "**", "__tests__", "**")}`],
    darkMode: ["class"],
    // The classes the host's root layout put on <html> and <body>, which its own content globs compiled.
    safelist: ["h-full", "w-full", "overflow-hidden", "antialiased"],
    theme: THEME,
    plugins: PLUGINS,
  };
  const css = await postcss([tailwind(config)]).process(`@tailwind base;\n@tailwind components;\n@tailwind utilities;\n${GLOBAL_CSS}`, { from: undefined });
  writeFileSync(path.join(work, "canvas.css"), css.css);

  const inter = path.join(HERE, "node_modules", "@fontsource-variable", "inter", "files", "inter-latin-wght-normal.woff2");
  copyFileSync(inter, path.join(work, "inter.woff2"));
  writeFileSync(path.join(work, "font.css"), FONT_CSS("/assets/inter.woff2"));
  return work;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const source = arg("--source");
  if (source && !existsSync(path.join(source, "canvas-page.tsx"))) {
    console.error(`build: ${source} holds no canvas-page.tsx`);
    process.exit(1);
  }
  const work = await build({ name: arg("--name") ?? (source ? "other" : REFERENCE_COMMIT), source: source && path.resolve(source) });
  console.log(`built ${path.relative(process.cwd(), work)}`);
}
