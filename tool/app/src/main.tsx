/**
 * The prebuilt viewer's entry: the page the canvas's own server (`tool/serve.mjs`) sends for `/design-canvas` and every canvas
 * below it. It draws `CanvasIndex` and `CanvasPage` from tool/canvas-page.tsx with the declaration the server loaded.
 *
 * The page carries its first data inline (`#design-canvas-boot`: the declaration, its stamp, the app's address), so the first
 * paint needs no request. The server reloads the declaration when the screen list files change; this page asks for it every
 * two seconds while it is visible. The other canvases (the switcher's list) take the new one in place; the canvas on screen keeps
 * the one it draws, so nothing moves under the reviewer. Whether the one on disk differs is told to the canvas's round
 * (`agent-status.tsx`), which counts it among what a finished round changed: the page then offers to refresh itself, at the
 * bottom left (`AgentFinishedNotice` in canvas-place.tsx), and a refresh it began goes on across the reload (`RefreshCover`).
 */
import { Component, type ReactNode, StrictMode, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";

import { setAppBase, setApps, setOpenThrough, type CanvasRegistry } from "../../../core/types";
import { FOCUS_RING } from "../../../core/canvas-motion";
import { roundOf, takeRefresh } from "../../../core/agent-status";
import { AgentFinishedNotice, RefreshCover } from "../../../core/canvas-place";
import { CanvasIndex, CanvasPage } from "../../canvas-page";
import { CanvasNotFound, onNavigate } from "./next-navigation";

/* `apps`: the other apps frames are taken from (settings `apps`), each with the canvas server's door to it. `device`: the frames
   open on a phone or tablet through the canvas server (a React Native, iPhone, Android or Flutter project). */
type Boot = {
  stamp: string;
  canvases: CanvasRegistry;
  appUrl: string | null;
  apps?: Record<string, { url: string; door: string | null }>;
  device?: boolean;
  /** The canvases declared and left off this page because none of their rounds passed yet. */
  waiting?: string[];
  error: string | null;
};

const DECLARATION_ENDPOINT = "/api/design-canvas/declaration";
const POLL_MS = 2000;

function readBoot(): Boot {
  const node = document.getElementById("design-canvas-boot");
  try {
    return JSON.parse(node?.textContent ?? "") as Boot;
  } catch {
    return { stamp: "", canvases: {}, appUrl: null, error: "The page arrived without its data" };
  }
}

/** The page an address names: the list, or one canvas by its slug. */
function pageOf(pathname: string): { canvas: string | null } {
  const [, , slug] = pathname.split("/");
  return { canvas: slug ? decodeURIComponent(slug) : null };
}

/** The tool's own dark ground, for the two pages that are not a canvas: an unknown address and a screen list that failed. */
function Notice({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main className="h-screen overflow-y-auto bg-[hsl(180_10%_11%)] px-10 py-14 text-white">
      <h1 className="text-[1.0625rem] font-semibold">{title}</h1>
      <div className="mt-3 max-w-2xl text-[0.875rem] leading-6 text-[rgb(152_154_154)]">{children}</div>
    </main>
  );
}

const AllCanvases = () => (
  <a href="/design-canvas" className={`mt-6 inline-block rounded text-[rgb(209_210_210)] underline-offset-4 hover:underline ${FOCUS_RING}`}>
    All Canvases
  </a>
);

class Boundary extends Component<{ children: ReactNode; slug: string | null; waiting: boolean }, { error: unknown }> {
  state = { error: null as unknown };
  static getDerivedStateFromError(error: unknown) {
    return { error };
  }
  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    if (error instanceof CanvasNotFound && this.props.waiting)
      return (
        <Notice title="Not ready yet">
          <p>{`The ${this.props.slug} canvas isn't shown here until a round of it passes`}</p>
          <AllCanvases />
        </Notice>
      );
    if (error instanceof CanvasNotFound)
      return (
        <Notice title="No such canvas">
          <p>{this.props.slug ? `This project has no canvas called ${this.props.slug}` : "This address is not a canvas"}</p>
          <AllCanvases />
        </Notice>
      );
    return (
      <Notice title="The canvas stopped with an error">
        <p className="whitespace-pre-wrap font-mono text-[0.8125rem]">{String((error as Error)?.stack ?? error)}</p>
      </Notice>
    );
  }
}

/** The data drawn: the server's newest, except the canvas on screen, which keeps the declaration the page drew it from. */
function holdingOpen(drawn: Boot, next: Boot): Boot {
  const { canvas } = pageOf(window.location.pathname);
  if (!canvas || !(canvas in drawn.canvases)) return next;
  return { ...next, canvases: { ...next.canvases, [canvas]: drawn.canvases[canvas] } };
}

function App({ boot, refreshing }: { boot: Boot; refreshing: number | null }) {
  const [data, setData] = useState(boot);
  /** The newest declaration the server has, which `data` follows except for the canvas on screen. */
  const [disk, setDisk] = useState(boot);
  const [pathname, setPathname] = useState(window.location.pathname);

  const newest = useRef(boot);
  newest.current = disk;
  const drawn = useRef(boot);
  drawn.current = data;
  /* Another canvas opened in the page starts from the newest declaration, as a fresh page would. */
  useEffect(
    () =>
      onNavigate(() => {
        setPathname(window.location.pathname);
        setData(newest.current);
      }),
    [],
  );

  useEffect(() => {
    let stamp = boot.stamp;
    let stopped = false;
    let onDisk = boot;
    /* The canvas on screen against the one on disk, for its round: a finished round that changed the list offers the refresh. */
    const compared = () => {
      const { canvas } = pageOf(window.location.pathname);
      const round = roundOf(canvas);
      if (!canvas || !round) return;
      round.list(JSON.stringify(onDisk.canvases[canvas] ?? null) !== JSON.stringify(drawn.current.canvases[canvas] ?? null));
    };
    const ask = async () => {
      if (stopped || document.visibilityState !== "visible") return;
      try {
        const response = await fetch(`${DECLARATION_ENDPOINT}?have=${encodeURIComponent(stamp)}`, { cache: "no-store" });
        if (response.status !== 200) {
          if (response.status === 204) compared();
          return;
        }
        const next = (await response.json()) as Boot;
        if (stopped || next.stamp === stamp) return;
        stamp = next.stamp;
        onDisk = next;
        compared();
        setAppBase(next.appUrl);
        setApps(next.apps);
        setDisk(next);
        setData((drawn) => holdingOpen(drawn, next));
      } catch {
        /* The server is restarting or gone: the next ask tries again. */
      }
    };
    const timer = window.setInterval(ask, POLL_MS);
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [boot.stamp]);

  const { canvas } = pageOf(pathname);
  /* The browser tab names the canvas on screen, so several open canvases tell apart. */
  const tabTitle = canvas === null ? "All canvases" : (data.canvases[canvas]?.title ?? "Design canvas");
  useEffect(() => {
    document.title = tabTitle;
  }, [tabTitle]);
  /* The Design System is always listed, so it alone never proves the declaration was read. */
  if (data.error && Object.keys(data.canvases).every((name) => name === "design-system"))
    return (
      <Notice title="The screen list could not be read">
        <p className="whitespace-pre-wrap">{data.error}</p>
      </Notice>
    );
  return (
    /* Keyed by the address, so another canvas starts from its own first state. */
    <>
      <Boundary key={pathname} slug={canvas} waiting={canvas !== null && (data.waiting ?? []).includes(canvas)}>
        {canvas === null ? (
          <CanvasIndex canvases={data.canvases} />
        ) : (
          <CanvasPage canvases={data.canvases} canvas={canvas} />
        )}
      </Boundary>
      <AgentFinishedNotice canvas={canvas} />
      {refreshing !== null ? <RefreshCover since={refreshing} until="drawn" /> : null}
    </>
  );
}

const boot = readBoot();
setAppBase(boot.appUrl);
setApps(boot.apps);
/* This server passes the app through and opens a frame in it as the capture had it: signed in, its state replayed, a page that
   films with its camera (tool/server/proxy.mjs). On a device canvas it opens the frame on the phone instead, found by the same
   frame address (tool/server/app.mjs). */
setOpenThrough(Boolean(boot.appUrl) || boot.device === true);
/* A refresh this tab began on this canvas before its reload: its line goes on until the canvas is drawn again. Taken once. */
const refreshing = (() => {
  const { canvas } = pageOf(window.location.pathname);
  return canvas ? takeRefresh(canvas) : null;
})();
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App boot={boot} refreshing={refreshing} />
  </StrictMode>,
);
