"use client";

/**
 * design-canvas — the page. Three facts and nothing else: it is dev-only, it uses this project's
 * declarations, and the viewer draws them.
 *
 * Reached at `/design-canvas/<slug>` through the one-line stubs in `app/design-canvas/`. Never linked from app
 * navigation, and both hard-404 in production.
 *
 * One project can hold several canvases, separated by a URL segment: design-canvas/signup for one feature,
 * design-canvas/settings for another. The address bar is the switcher.
 *
 * DELETE WITH: the design-canvas/ folder.
 */

import { notFound } from "next/navigation";
import { memo, type ReactNode, useEffect, useMemo, useRef, useState } from "react";

import { FOCUS_RING, LATE_KEYFRAMES, PULSE_LATER_STYLE } from "./core/canvas-motion";
import { SettingsButton } from "./core/canvas-settings";
import { useCanvasTheme } from "./core/canvas-theme";
import { SECTION_PANEL, STAGE } from "./core/canvas-surface";
import { COPIED_MS, COPY_WORDS, copyText } from "./core/canvas-handoff";
import { CanvasView } from "./core/canvas-view";
import { CANVAS_SHOTS_ENDPOINT, loadComments, loadHome, loadSystem, systemShotUrl, waitingOn } from "./core/comments-client";
import { cn } from "./core/cn";
import { layoutKinds } from "./core/graph-layout";
import { IconCheck, IconComponent, IconCopy, IconHome, IconSearch } from "./core/icons";
import { systemCellKey } from "./core/system";
import { SYSTEM_SCREEN } from "./core/system-id.mjs";
import { allScreens, canvasHidden, type CanvasRegistry, restingScreen } from "./core/types";
import { listedGroups } from "./core/canvas-home";
import { expandVariants } from "./core/variants";
import { TEXT_WRAP_CSS, useLastWordsKept } from "./core/text-wrap";

/** The narrowest window the canvas is drawn in: tablets and laptops. Below it the page says so instead. */
export const NARROWEST = 700;

/** Whether the window is narrower than the canvas is drawn in, live as the window changes. */
function useTooSmall(): boolean {
  const query = `(max-width: ${NARROWEST - 0.02}px)`;
  const [small, setSmall] = useState(() => typeof window !== "undefined" && Boolean(window.matchMedia?.(query).matches));
  useEffect(() => {
    const list = window.matchMedia?.(query);
    if (!list) return;
    const follow = () => setSmall(list.matches);
    follow();
    list.addEventListener("change", follow);
    return () => list.removeEventListener("change", follow);
  }, [query]);
  return small;
}

/**
 * A page that holds the canvas, or in a window too narrow for it one centered card that says so, in the empty states' own look.
 * The page stays mounted under the card, hidden and out of reach, so widening the window brings it back at once as it was.
 */
function TooSmallGuard({ children }: { children: ReactNode }) {
  const small = useTooSmall();
  const { theme } = useCanvasTheme();
  const held = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (held.current) held.current.inert = small;
  }, [small]);
  return (
    <>
      <div ref={held} className={small ? "invisible" : undefined} aria-hidden={small || undefined}>
        {children}
      </div>
      {small ? (
        <div className={`fixed inset-0 z-[300] flex items-center justify-center p-6 ${STAGE}`} data-canvas-theme={theme} data-canvas-too-small="">
          <div className={`flex max-w-[30rem] flex-col items-center gap-2 rounded-[36px] px-10 py-10 text-center ${SECTION_PANEL}`}>
            <p className="m-0 text-[0.8125rem] font-semibold text-white">This screen is too small</p>
            <p className="m-0 text-[0.75rem] text-[rgb(160_164_164)]">Design Canvas works on tablets and laptops</p>
          </div>
        </div>
      ) : null}
    </>
  );
}

/** One canvas, named by the URL segment. An unknown slug is a 404, never a redirect to a different canvas. */
export function CanvasPage({
  canvases,
  canvas,
}: {
  canvases: CanvasRegistry;
  canvas: string;
}) {
  if (canvasHidden()) notFound();
  const declaration = canvases[canvas];
  if (!declaration) notFound();
  /* The whole registry goes down: the switcher in the top-left corner lists the project's canvases. */
  return (
    <TooSmallGuard>
      <CanvasView declaration={declaration} canvas={canvas} canvases={canvases} />
    </TooSmallGuard>
  );
}

/** A canvas's frames as the home page counts and pictures them: what its views draw, explanation panels aside. */
function framesOf(declaration: CanvasRegistry[string]) {
  let expanded = declaration;
  try {
    expanded = expandVariants(declaration);
  } catch {
    /* A canvas whose variants cannot expand is counted as declared. */
  }
  return allScreens(expanded).filter(({ view }) => view !== "reference");
}

/** A canvas's screens by section, in the order its Grouped Screens view lays them out, or as declared when that layout fails. */
function sectionsOf(declaration: CanvasRegistry[string], shots: Record<string, { w: number; h: number }>) {
  let expanded = declaration;
  try {
    expanded = expandVariants(declaration);
  } catch {
    /* Laid out as declared. */
  }
  try {
    return layoutKinds(expanded, (id) => (shots[id] ? { w: shots[id].w, h: shots[id].h } : undefined)).groups.map((group) => group.nodes.map((node) => node.screen));
  } catch {
    return [framesOf(declaration).map(({ screen }) => screen)];
  }
}

type HomeShot = { src: string; w: number; h: number };
type HomeFacts = { cover: string | null; covers?: { dark?: number; light?: number }; waits: boolean; parts?: string[]; partCount?: number; shots?: Record<string, HomeShot> };

/**
 * What the home page shows beside each canvas's name, read once: the picture of its first screen, whether something waits
 * for the reviewer there (the canvas dropdown's own rule), and for the Design System a few of its parts.
 */
function useHomeFacts(canvases: CanvasRegistry): Record<string, HomeFacts> {
  const [facts, setFacts] = useState<Record<string, HomeFacts>>({});
  useEffect(() => {
    let alive = true;
    /* Answers are gathered and applied together once per frame, so a hundred canvases arriving one by one do not redraw
       the page a hundred times. */
    let pending: Record<string, HomeFacts> = {};
    let frame = 0;
    const put = (slug: string, one: HomeFacts) => {
      pending[slug] = one;
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        const batch = pending;
        pending = {};
        if (alive) setFacts((was) => ({ ...was, ...batch }));
      });
    };
    /* Every feature canvas's facts arrive in one answer; only the Design System is read on its own. */
    const home = loadHome();
    for (const [slug, declaration] of Object.entries(canvases)) {
      void (async () => {
        if (declaration.system) {
          const [manifest, notes] = await Promise.all([loadSystem(slug), loadComments(slug)]);
          if (manifest === undefined) return;
          if (manifest === null) {
            put(slug, { cover: null, parts: [], partCount: 0, waits: false });
            return;
          }
          const frames = manifest.sets.map((set) => ({ screenId: `${SYSTEM_SCREEN}${set.id}`, groupId: "system" }));
          const pictured = Object.fromEntries(frames.map((one) => [one.screenId, true]));
          const found = waitingOn({ frames, shots: pictured, waiting: notes.waiting, comments: notes.comments });
          const parts = manifest.sets
            .map((set) => {
              const block = set.blocks[0];
              const row = block?.rows[0];
              const column = block?.columns[0];
              if (!block || !row || !column) return null;
              const key = systemCellKey(block.id, row.id, column.id);
              const shot = block.cells[key];
              return shot ? systemShotUrl(slug, set.id, key, shot.hash) : null;
            })
            .filter((one): one is string => Boolean(one))
            .slice(0, 8);
          put(slug, { cover: null, parts, partCount: manifest.sets.length, waits: found.fresh.length + found.changed.length + found.comments > 0 });
          return;
        }
        const one = (await home)[slug];
        const manifest = one?.shots ?? [];
        const notes = { comments: one?.comments ?? [], waiting: one?.waiting ?? {} };
        const shots = Object.fromEntries(manifest.map((shot) => [shot.screenId, shot]));
        const drawn = framesOf(declaration);
        const resting = restingScreen(sectionsOf(declaration, shots), (id) => Boolean(shots[id]));
        const first = (resting ? shots[resting.id] : undefined) ?? manifest[0];
        const reviewed = drawn.filter(({ view }) => view !== "explain").map(({ screen, groupId }) => ({ screenId: screen.id, groupId }));
        const found = waitingOn({ frames: reviewed, shots, waiting: notes.waiting, comments: notes.comments });
        /* The full-size picture, shown smaller than it is: the small one is a quarter of it and would be enlarged on the card. */
        const cover = first ? `/api/design-canvas/shots?canvas=${encodeURIComponent(slug)}&id=${encodeURIComponent(first.screenId)}&v=${first.hash}` : null;
        const pictures: Record<string, HomeShot> = {};
        for (const shot of manifest)
          pictures[shot.screenId] = {
            src: `/api/design-canvas/shots?canvas=${encodeURIComponent(slug)}&id=${encodeURIComponent(shot.screenId)}&v=${shot.hash}${shot.small ? "&size=small" : ""}`,
            w: shot.w,
            h: shot.h,
          };
        put(slug, { cover, covers: one?.cover, shots: pictures, waits: found.fresh.length + found.changed.length + found.comments > 0 });
      })().catch(() => undefined);
    }
    return () => {
      alive = false;
      if (frame) cancelAnimationFrame(frame);
    };
  }, [canvases]);
  return facts;
}

/* Every miniature shows the same stretch of the canvas's world, whatever the canvas's size: a card of a one-screen canvas and
   one of a thousand screens are at one zoom, the large one showing its top-left corner. In world units (frames are drawn at
   the declaration's frameScale, so a desktop screen is about 1150 wide). */
const MINI_W = 3800;
const MINI_H = (MINI_W * 10) / 16;
const MINI_MARGIN = 150;

/**
 * A canvas in small, as it opens: its Grouped Screens view laid out by the canvas's own layout (`layoutKinds`), each group on
 * its panel and each screen as its small picture, at one fixed zoom (`MINI_W`). Drawn only on the cover page
 * (`/design-canvas/?cover=<slug>`), which `tool/canvas-cover.mjs` photographs; `data-mini-ready` says when every picture in it
 * has loaded.
 */
const CanvasMini = memo(function CanvasMini({ declaration, shots }: { declaration: CanvasRegistry[string]; shots?: Record<string, HomeShot> }) {
  const layout = useMemo(() => {
    let expanded = declaration;
    try {
      expanded = expandVariants(declaration);
    } catch {
      /* Drawn as declared. */
    }
    try {
      return layoutKinds(expanded, (id) => (shots?.[id] ? { w: shots[id].w, h: shots[id].h } : undefined));
    } catch {
      return null;
    }
  }, [declaration, shots]);
  /* Drawn at the canvas's own world sizes (canvas-view.tsx and canvas-frame.tsx): each group on its rounded panel with its title,
     each screen with its name above it and its row of buttons under it. A screen's name is cut with an ellipsis at its picture's
     width, as on the canvas (`chromeWidth`), a phone's at its smaller size; a section's title at its panel's inner width. */
  const SECTION_PAD = 90;
  const GROUP_SIZE = 132;
  const NAME_SIZE = 42;
  const PHONE_NAME_SIZE = 34;
  const CAPTION_GAP = 26;
  const FOOT_GAP = 20;
  const BUTTON_H = 52;
  const view = useMemo(() => {
    const box = layout?.box;
    if (!layout || !box || box.w <= 0) return null;
    /* The stretch shown: the canvas's top-left corner at the fixed zoom. What falls inside it is then centered in the card,
       so a small canvas sits in the middle and a large one fills the card with an even margin. */
    const wx = box.x - SECTION_PAD - MINI_MARGIN;
    const wy = box.y - SECTION_PAD - MINI_MARGIN;
    const inside = (x: number, y: number, w: number, h: number) => x < wx + MINI_W && x + w > wx && y < wy + MINI_H && y + h > wy;
    const panel = (group: (typeof layout.groups)[number]) => ({ x: group.box.x - SECTION_PAD, y: group.box.y - SECTION_PAD, w: group.box.w + SECTION_PAD * 2, h: group.box.h + SECTION_PAD * 2 });
    const groups = layout.groups.filter((group) => {
      const one = panel(group);
      return inside(one.x, one.y, one.w, one.h);
    });
    const nodes = groups.flatMap((group) => group.nodes.filter((node) => inside(node.x, node.y - NAME_SIZE - CAPTION_GAP, node.w, node.h + NAME_SIZE + CAPTION_GAP + FOOT_GAP + BUTTON_H)));
    let left = Infinity;
    let top = Infinity;
    let right = -Infinity;
    let bottom = -Infinity;
    for (const group of groups) {
      const one = panel(group);
      left = Math.min(left, Math.max(one.x, wx + MINI_MARGIN));
      top = Math.min(top, Math.max(one.y, wy + MINI_MARGIN));
      right = Math.max(right, Math.min(one.x + one.w, wx + MINI_W - MINI_MARGIN));
      bottom = Math.max(bottom, Math.min(one.y + one.h, wy + MINI_H - MINI_MARGIN));
    }
    const x0 = groups.length ? (left + right) / 2 - MINI_W / 2 : wx;
    const y0 = groups.length ? (top + bottom) / 2 - MINI_H / 2 : wy;
    return { x0, y0, groups, nodes };
  }, [layout]);
  const pictured = shots ? (view?.nodes ?? []).filter((node) => shots[node.screen.id]).length : -1;
  const [loaded, setLoaded] = useState(0);
  const ready = pictured >= 0 && loaded >= pictured;
  /* Percent of the card for a world length, and container-width units for a world font size. */
  const px = (n: number) => `${(n / MINI_W) * 100}%`;
  const py = (n: number) => `${(n / MINI_H) * 100}%`;
  const fs = (n: number) => `${(n / MINI_W) * 100}cqw`;
  const ink = "var(--canvas-mini-ink, rgb(255 255 255))";
  return (
    <span data-canvas-cover="" data-mini-ready={ready ? "true" : "false"} className="relative block aspect-[16/10] overflow-hidden bg-[hsl(192_12%_13%)]" style={{ containerType: "inline-size" }}>
      {view ? (
        <span aria-hidden className="absolute inset-0">
          {view.groups.map((group) => (
            <span
              key={group.id}
              className="absolute"
              style={{
                left: px(group.box.x - SECTION_PAD - view.x0),
                top: py(group.box.y - SECTION_PAD - view.y0),
                width: px(group.box.w + SECTION_PAD * 2),
                height: py(group.box.h + SECTION_PAD * 2),
                borderRadius: fs(36),
                background: "var(--canvas-mini-panel, rgb(46 50 50))",
              }}
            />
          ))}
          {view.groups.map((group) => (
            <span
              key={`${group.id}-title`}
              className="absolute overflow-hidden text-ellipsis whitespace-nowrap font-semibold leading-none"
              style={{ left: px(group.box.x - view.x0), top: py(group.box.y - view.y0), maxWidth: px(group.box.w), fontSize: fs(GROUP_SIZE), letterSpacing: fs(-GROUP_SIZE * 0.025), color: ink }}
            >
              {group.title}
            </span>
          ))}
          {view.nodes.map((node) => {
            const shot = shots?.[node.screen.id];
            const nameSize = (node.screen.device ?? "desktop") === "phone" ? PHONE_NAME_SIZE : NAME_SIZE;
            return (
              <span key={node.screen.id}>
                <span
                  className="absolute overflow-hidden text-ellipsis whitespace-nowrap font-semibold leading-none"
                  style={{ left: px(node.x - view.x0), top: py(node.y - CAPTION_GAP - nameSize - view.y0), width: px(node.w), fontSize: fs(nameSize), letterSpacing: fs(-nameSize * 0.015), color: ink }}
                >
                  {node.screen.label}
                </span>
                {shot ? (
                  <img
                    src={shot.src}
                    alt=""
                    decoding="async"
                    draggable={false}
                    onLoad={() => setLoaded((n) => n + 1)}
                    onError={() => setLoaded((n) => n + 1)}
                    className="absolute object-cover object-top"
                    style={{ left: px(node.x - view.x0), top: py(node.y - view.y0), width: px(node.w), height: py(node.h) }}
                  />
                ) : (
                  <span className="absolute" style={{ left: px(node.x - view.x0), top: py(node.y - view.y0), width: px(node.w), height: py(node.h), background: "var(--canvas-mini-skeleton, rgb(63 69 70))" }} />
                )}
                <span
                  className="absolute rounded-full"
                  style={{ left: px(node.x - view.x0), top: py(node.y + node.h + FOOT_GAP - view.y0), width: px(BUTTON_H * 2.6), height: py(BUTTON_H), background: "var(--canvas-mini-chip, rgb(61 67 68))" }}
                />
              </span>
            );
          })}
        </span>
      ) : null}
    </span>
  );
});

/**
 * A card's picture on the home page: the canvas's cover for the current theme (`tool/canvas-cover.mjs`, taken when a round
 * passes), or before its first cover, the canvas's first screen. One image, nothing drawn here.
 */
function CoverPicture({ slug, facts, theme }: { slug: string; facts?: HomeFacts; theme: "dark" | "light" }) {
  const version = facts?.covers?.[theme];
  const src = version ? `/api/design-canvas/shots?canvas=${encodeURIComponent(slug)}&cover=${theme}&v=${version}` : (facts?.cover ?? null);
  const [shown, setShown] = useState<string | null>(null);
  const loaded = src !== null && shown === src;
  return (
    <span className="relative block aspect-[16/10] overflow-hidden rounded-xl bg-[hsl(192_12%_13%)]">
      {/* One plain skeleton until the picture has loaded; its pulse starts late, so a quick load never flickers. */}
      {loaded ? null : <span aria-hidden className="absolute inset-0 motion-reduce:animate-none" style={{ background: "var(--canvas-mini-skeleton, rgb(63 69 70))", ...PULSE_LATER_STYLE }} />}
      {src ? (
        <img
          src={src}
          alt=""
          decoding="async"
          draggable={false}
          onLoad={() => setShown(src)}
          className={version ? "absolute inset-0 h-full w-full object-cover" : "absolute inset-[12%] h-[76%] w-[76%] rounded-[3px] object-cover object-top"}
        />
      ) : null}
    </span>
  );
}

/** A snap run in progress as the server words it (`?run=1` in core/shots-route.ts), the mod's row's own words. */
type RunProgress = { label: string; done?: number; total?: number; startedAt: string | null };

/** How often the list asks whether a run is under way while it has no canvas to show. */
const RUN_POLL_MS = 2000;
/** How long a run that just ended still reads as building, so its canvases arrive before "No canvas yet" could show. */
const RUN_SETTLE_MS = 6000;

/** What the list knows of the project's runs: the one under way, or none, and whether the last one stopped without being ready. */
type RunState = { run: RunProgress | null; stopped: boolean; listening: boolean };

/**
 * The snap run under way while `active`: undefined until the first answer. A run that ends keeps reading as under way for
 * `RUN_SETTLE_MS`, the time the page's own declaration poll takes to bring the canvases it passed.
 */
function useRunProgress(active: boolean): RunState | undefined {
  const [run, setRun] = useState<RunState | undefined>(undefined);
  useEffect(() => {
    if (!active) return;
    let alive = true;
    let last: { run: RunProgress; at: number } | null = null;
    const ask = async () => {
      if (document.visibilityState !== "visible") return;
      try {
        const response = await fetch(`${CANVAS_SHOTS_ENDPOINT}?run=1`, { cache: "no-store" });
        if (!response.ok || !alive) return;
        const body = (await response.json()) as { run?: RunProgress | null; stopped?: boolean; listening?: boolean };
        if (!alive) return;
        const next = body.run ?? null;
        if (next) last = { run: next, at: Date.now() };
        const held = next ?? (last && Date.now() - last.at < RUN_SETTLE_MS ? last.run : null);
        setRun({ run: held, stopped: !held && body.stopped === true, listening: body.listening === true });
      } catch {
        /* The server is restarting: the next ask tries again. */
      }
    };
    void ask();
    const timer = window.setInterval(ask, RUN_POLL_MS);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [active]);
  return run;
}

/** Minutes and seconds since `from`, as the mod's row reads it: 0:26, 12:05, 1:02:09. */
function sinceWords(from: string, now: number): string {
  const total = Math.max(0, Math.floor((now - Date.parse(from)) / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = String(total % 60).padStart(2, "0");
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, "0")}:${seconds}` : `${minutes}:${seconds}`;
}

/** The prompt the empty list copies: the plain ask that puts a product on a canvas. */
const FIRST_CANVAS_PROMPT = "Put this product on a canvas";

/**
 * The list with no canvas to show, centered in the empty state's own card (`data-canvas-empty`, as a canvas's empty tab): while
 * a run builds the canvases, what it does and how far it is, with nothing to press; after a run that stopped, that Claude is fixing
 * it while a Claude session listens on the project, with nothing to press, or else the prompt that runs it again; otherwise that
 * there is no canvas yet and the prompt that asks Claude for one. Nothing until the
 * server has said whether a run is under way, so none of them flashes.
 */
function NoCanvasYet({ state }: { state: RunState | undefined }) {
  const run = state?.run ?? null;
  const [now, setNow] = useState(() => Date.now());
  const [copied, setCopied] = useState<"copied" | null>(null);
  const building = Boolean(run);
  useEffect(() => {
    if (!building) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [building]);
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(null), COPIED_MS);
    return () => window.clearTimeout(timer);
  }, [copied]);
  if (state === undefined) return null;
  const stopped = !run && state.stopped;
  const copyButton = (
    <div className="mt-4 flex items-center gap-2">
      {/* Wide enough for Copied, so the button never changes size. */}
      <button
        type="button"
        onClick={() => void copyText(FIRST_CANVAS_PROMPT).then((done) => setCopied(done ? "copied" : null))}
        className={`flex h-9 w-[8.5rem] items-center justify-center gap-1.5 rounded-full bg-white px-4 text-[0.8125rem] font-semibold text-[hsl(180_15%_5.5%)] transition-colors hover:bg-[rgb(223_224_225)] ${FOCUS_RING}`}
        data-canvas-request-copy=""
      >
        {copied ? <IconCheck size={14} /> : <IconCopy size={14} />}
        {copied ? "Copied" : COPY_WORDS}
      </button>
    </div>
  );
  if (stopped)
    return (
      <div className="flex min-h-[calc(100vh-180px)] items-center justify-center" data-canvas-empty={state.listening ? "stopped" : "stopped-idle"}>
        <div className={`flex max-w-[30rem] flex-col items-center gap-2 rounded-[36px] px-10 py-10 text-center ${SECTION_PANEL}`}>
          <p className="m-0 text-[0.8125rem] font-semibold text-white">The last run stopped</p>
          {state.listening ? (
            <p className="m-0 text-[0.75rem] text-[rgb(160_164_164)]">Claude is fixing it; your canvases show up here once a run is ready</p>
          ) : (
            <>
              <p className="m-0 text-[0.75rem] text-[rgb(160_164_164)]">Ask Claude to run it again</p>
              {copyButton}
            </>
          )}
        </div>
      </div>
    );
  const progress = run ? [run.label, run.total ? `${run.done ?? 0} of ${run.total}` : null, run.startedAt ? sinceWords(run.startedAt, now) : null].filter(Boolean).join(" · ") : null;
  return (
    <div className="flex min-h-[calc(100vh-180px)] items-center justify-center" data-canvas-empty={run ? "building" : "none"}>
      <div className={`flex max-w-[30rem] flex-col items-center gap-2 rounded-[36px] px-10 py-10 text-center ${SECTION_PANEL}`}>
        <p className="m-0 text-[0.8125rem] font-semibold text-white">{run ? "Claude is building your canvases" : "No canvas yet"}</p>
        {run ? (
          <>
            <p className="m-0 text-[0.75rem] tabular-nums text-[rgb(160_164_164)]" role="status" data-canvas-run-progress="">
              {progress}
            </p>
            <p className="m-0 text-[0.75rem] text-[rgb(160_164_164)]">They show up here once the whole run is ready</p>
          </>
        ) : (
          <>
            <p className="m-0 text-[0.75rem] text-[rgb(160_164_164)]">Claude photographs every screen of your app and puts them here. Copy the prompt and paste it into your chat</p>
            {copyButton}
          </>
        )}
      </div>
    </div>
  );
}

/** The dot the canvas dropdown puts after a name when something there waits for the reviewer. */
function WaitDot() {
  return <span aria-label="Waiting for your review" className="ml-2 inline-block h-1.5 w-1.5 shrink-0 rounded-full bg-white align-middle" />;
}

/**
 * `/design-canvas` itself, with no slug: the project's canvases, each by the picture of its first screen, sorted into the
 * product's areas by their pages' addresses (canvas-home.ts), the Design System first and on its own. In the tool's own dark
 * surface, so it cannot be mistaken for a page of the app.
 *
 * Not a redirect, even when there is only one canvas, so the short URL keeps meaning the list once a second canvas arrives.
 */
export function CanvasIndex({ canvases }: { canvases: CanvasRegistry }) {
  /* No word alone on a last line, where the browser cannot break lines prettily itself. */
  useLastWordsKept();
  const [query, setQuery] = useState("");
  const [area, setArea] = useState<string | null>(null);
  const [scrolled, setScrolled] = useState(false);
  const { theme } = useCanvasTheme();
  const facts = useHomeFacts(canvases);
  const field = useRef<HTMLInputElement | null>(null);
  const [coverOf] = useState(() => (typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get("cover")));
  /* No feature canvas to show (none passed yet): the list says why, and while a run builds them, how far it is. */
  const run = useRunProgress(!coverOf && Object.values(canvases).every((one) => one.system));
  if (canvasHidden()) notFound();
  /* The cover page: one canvas in small at the cover's size, for `tool/canvas-cover.mjs` to photograph. */
  if (coverOf && canvases[coverOf])
    return (
      <main className="bg-[hsl(180_10%_11%)]" data-canvas-theme={theme}>
        <span className="block w-[640px]">
          <CanvasMini declaration={canvases[coverOf]} shots={facts[coverOf]?.shots} />
        </span>
      </main>
    );
  const names = Object.keys(canvases);
  /* The field keeps the canvases whose title or address holds every word typed, case aside. */
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const finds = (slug: string) => {
    const text = `${canvases[slug].title} ${slug}`.toLowerCase();
    return words.every((word) => text.includes(word));
  };
  const system = names.find((slug) => canvases[slug].system) ?? null;
  const pages = names
    .filter((slug) => slug !== system)
    .map((slug) => {
      const drawn = framesOf(canvases[slug]);
      return { slug, title: canvases[slug].title, order: canvases[slug].order, address: drawn.find(({ screen }) => screen.route)?.screen.route ?? null, count: drawn.length };
    });
  const counts = Object.fromEntries(pages.map((one) => [one.slug, one.count]));
  /* Areas are worked out over every canvas, so typing never reshapes them; the search only hides what does not match. */
  const groups = listedGroups(pages)
    .map((group) => ({ ...group, cards: group.cards.filter((card) => finds(card.slug)) }))
    .filter((group) => group.cards.length > 0);
  const showSystem = system !== null && finds(system);
  const nothing = names.length > 0 && groups.length === 0 && !showSystem;
  const firstMatch = (showSystem ? system : null) ?? groups[0]?.cards[0]?.slug ?? null;
  const total = pages.length;
  const search = total > 0 ? (
    <label className="flex h-9 w-[280px] max-w-[calc(100vw-124px)] items-center gap-2 rounded-full bg-[rgb(38_42_42)] px-4">
      <IconSearch className="shrink-0 text-[rgb(156_163_175)]" />
      <input
        ref={field}
        type="text"
        enterKeyHint="search"
        aria-label="Find a canvas"
        placeholder="Find a canvas"
        autoComplete="off"
        spellCheck={false}
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && firstMatch) window.location.assign(`/design-canvas/${firstMatch}`);
          else if (event.key === "Escape") setQuery("");
        }}
        className="min-w-0 flex-1 bg-transparent text-[0.8125rem] font-medium text-white outline-none placeholder:text-[rgb(125_129_130)]"
        data-canvas-index-search=""
      />
    </label>
  ) : null;
  const screens = (slug: string) => (counts[slug] === 1 ? "1 screen" : `${counts[slug]} screens`);
  const parts = system ? facts[system] : undefined;
  const nothingFound = nothing ? (
    <div className="flex min-h-[calc(100vh-180px)] flex-col items-center justify-center text-center" data-canvas-home-nothing="">
      <span className="mb-4 grid h-11 w-11 place-items-center rounded-xl bg-[rgb(38_42_42)] text-[rgb(156_163_175)]">
        <IconSearch />
      </span>
      <p className="m-0 text-[0.875rem] font-semibold text-white">No canvas matches &ldquo;{query.trim()}&rdquo;</p>
      <p className="mb-5 mt-1 text-[0.8125rem] text-[rgb(140_144_144)]">Try another name, or part of one</p>
      <button
        type="button"
        onClick={() => {
          setQuery("");
          field.current?.focus();
        }}
        className={`h-9 rounded-full bg-[rgb(38_42_42)] px-4 text-[0.8125rem] font-medium text-white transition-colors hover:bg-[rgb(52_57_57)] ${FOCUS_RING}`}
      >
        Clear Search
      </button>
    </div>
  ) : null;
  const noCanvas = total === 0 ? <NoCanvasYet state={run} /> : null;
  /* A card: the picture on its bed inside the card, the name and one line of facts under it, inside the card too. */
  const Card = ({ slug, name, picture, line }: { slug: string; name: string; picture: ReactNode; line: string }) => (
    <a href={`/design-canvas/${slug}`} className={`group flex flex-col rounded-2xl bg-[rgb(40_45_46)] p-2 ring-1 ring-inset ring-[rgb(51_56_56)] transition-colors hover:bg-[rgb(48_54_55)] hover:ring-[rgb(58_64_65)] ${FOCUS_RING}`} data-canvas-home-card={slug}>
      {picture}
      <span className="flex min-w-0 flex-col gap-0.5 px-1.5 pb-1 pt-2.5">
        <span className="flex min-w-0 items-center text-[0.875rem] font-semibold text-[rgb(236_237_237)] group-hover:text-white">
          <span className="truncate">{name}</span>
          {facts[slug]?.waits ? <WaitDot /> : null}
        </span>
        <span className="text-[0.75rem] tabular-nums text-[rgb(128_131_131)]">{line}</span>
      </span>
    </a>
  );
  const shell = (children: ReactNode) => (
    /* Its own scroller: the canvas layout locks the document's scroll for the pan surface. */
    <TooSmallGuard>
      <main
        className="h-screen overflow-y-auto bg-[hsl(180_10%_11%)] text-white"
        data-canvas-theme={theme}
        data-canvas-home=""
        onScroll={(event) => setScrolled(event.currentTarget.scrollTop > 4)}
      >
        {/* The skeletons' pulse and the late fade, and how lines of words break, written once. */}
        <style>{LATE_KEYFRAMES}</style>
        <style>{TEXT_WRAP_CSS}</style>
        {children}
      </main>
    </TooSmallGuard>
  );

  /* A sidebar of places, as file browsers have: every canvas, the Design System, then the product's areas with their counts. */
  const areaGroups = groups.filter((group) => group.area !== null);
  const shown = area ? groups.filter((group) => group.area === area) : groups;
  const SideItem = ({ on, icon, label, count, onClick, href, dot }: { on?: boolean; icon?: ReactNode; label: string; count?: number | string; onClick?: () => void; href?: string; dot?: boolean }) => {
    const inner = (
      <>
        {icon ? <span className="grid h-4 w-4 shrink-0 place-items-center">{icon}</span> : null}
        <span className="min-w-0 flex-1 truncate">{label}</span>
        {dot ? <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-white" /> : null}
        {count !== undefined ? <span className="shrink-0 tabular-nums text-[rgb(128_131_131)]">{count}</span> : null}
      </>
    );
    const style = cn("flex h-9 w-full items-center gap-2.5 rounded-lg px-3 text-left text-[0.8125rem] font-medium transition-colors", on ? "bg-[rgb(38_44_44)] text-white" : "text-[rgb(182_183_183)] hover:bg-[rgb(30_35_35)] hover:text-white", FOCUS_RING);
    return href ? <a href={href} className={style}>{inner}</a> : <button type="button" onClick={onClick} className={style}>{inner}</button>;
  };
  return shell(
    <div className="grid min-h-full grid-cols-[248px_minmax(0,1fr)]">
      <aside className="sticky top-0 flex h-screen flex-col gap-1 overflow-y-auto border-r border-[color:var(--canvas-home-side-line,rgb(41_47_47))] px-3 py-6">
        <SideItem on={area === null} icon={<IconHome size={16} />} label="All Canvases" count={total} onClick={() => setArea(null)} />
        {system ? <SideItem icon={<IconComponent size={16} />} label="Design System" count={parts?.partCount || undefined} href={`/design-canvas/${system}`} dot={parts?.waits} /> : null}
        {areaGroups.length > 0 ? (
          <>
            <p className="mb-1 mt-5 px-3 text-[0.75rem] font-semibold text-[rgb(121_124_124)]">Areas</p>
            {areaGroups.map((group) => (
              <SideItem key={group.area} on={area === group.area} label={group.area ?? ""} count={group.cards.length} onClick={() => setArea(group.area)} />
            ))}
          </>
        ) : null}
      </aside>
      <section className="min-w-0" data-canvas-world="">
        <div className="min-h-screen bg-[hsl(180_12%_7.5%)] px-10 pb-16">
        <header
          className={cn(
            "sticky top-0 z-10 -mx-10 flex items-center justify-between gap-4 border-b bg-[hsl(180_12%_7.5%)] px-10 pb-4 pt-6 transition-colors",
            scrolled ? "border-[color:var(--canvas-home-head-line,rgb(43_49_49))]" : "border-transparent",
          )}
        >
          <h1 className="text-[1.0625rem] font-semibold text-white">{area ?? "All Canvases"}</h1>
          <div className="flex items-center gap-2" data-canvas-home-tools="" data-canvas-chrome="">
            {search}
            <SettingsButton className="shrink-0" />
          </div>
        </header>
        {shown.map((group) => (
          <div key={group.area ?? ""} className="mb-9 first-of-type:mt-5">
            {area === null && group.area ? (
              <h2 className="mb-3 flex items-baseline gap-2 text-[0.8125rem] font-semibold text-[rgb(170_173_173)]">
                {group.area}
                <span className="font-medium tabular-nums text-[rgb(121_124_124)]">{group.cards.length}</span>
              </h2>
            ) : null}
            <ul className="grid grid-cols-[repeat(auto-fill,minmax(220px,1fr))] gap-4">
              {group.cards.map((card) => (
                <li key={card.slug}>
                  <Card slug={card.slug} name={card.name} picture={<CoverPicture slug={card.slug} facts={facts[card.slug]} theme={theme === "light" ? "light" : "dark"} />} line={screens(card.slug)} />
                </li>
              ))}
            </ul>
          </div>
        ))}
        {nothingFound}
        {noCanvas}
        </div>
      </section>
    </div>,
  );
}
