/**
 * The `next/navigation` exports the viewer imports, without Next. The prebuilt viewer is one page app: moving between
 * canvases and the list of canvases changes the address and draws the new page in place (`navigate`), as Next's client
 * router does, so what the viewer keeps in memory survives the move.
 * An address outside the canvas's own pages is a normal page load.
 */

type Listener = () => void;
const listeners = new Set<Listener>();

/** Whether the viewer draws this address itself: `/design-canvas` and every page below it. */
export function ownPage(href: string): boolean {
  try {
    const url = new URL(href, window.location.href);
    return url.origin === window.location.origin && /^\/design-canvas(\/|$)/.test(url.pathname);
  } catch {
    return false;
  }
}

/** Go to `href`: in place when the viewer draws it, else a page load. */
export function navigate(href: string, replace = false): void {
  if (!ownPage(href)) {
    if (replace) window.location.replace(href);
    else window.location.assign(href);
    return;
  }
  if (replace) window.history.replaceState(null, "", href);
  else window.history.pushState(null, "", href);
  for (const listener of [...listeners]) listener();
}

/** Called after every move, including the browser's back and forward. Returns the unsubscribe. */
export function onNavigate(listener: Listener): () => void {
  listeners.add(listener);
  window.addEventListener("popstate", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("popstate", listener);
  };
}

/** One router for the page's lifetime, as Next's is, so a callback that lists it as a dependency is not remade every render. */
const ROUTER = {
  push: (href: string) => navigate(href),
  replace: (href: string) => navigate(href, true),
  refresh: () => {
    for (const listener of [...listeners]) listener();
  },
  back: () => window.history.back(),
  forward: () => window.history.forward(),
  prefetch: () => {},
};

export function useRouter() {
  return ROUTER;
}

/** What `notFound()` throws; the viewer's error boundary draws the page for an unknown address. */
export class CanvasNotFound extends Error {
  readonly digest = "NEXT_NOT_FOUND";
  constructor() {
    super("design canvas: no such page");
  }
}

export function notFound(): never {
  throw new CanvasNotFound();
}

/** The address's own segments: `/design-canvas/<canvas>`, or `/design-canvas/system/<set>`. */
export function useParams<T extends Record<string, string>>(): T {
  const [, , first, second] = window.location.pathname.split("/").map((one) => decodeURIComponent(one));
  return (first === "system" ? { set: second ?? "" } : { canvas: first ?? "" }) as unknown as T;
}

export function usePathname(): string {
  return window.location.pathname;
}

export function useSearchParams(): URLSearchParams {
  return new URLSearchParams(window.location.search);
}
