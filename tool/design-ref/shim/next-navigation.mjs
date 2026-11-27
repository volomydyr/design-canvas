/**
 * The two `next/navigation` exports the reference viewer imports, without Next. The canvas page calls `notFound()`
 * for an unknown slug, and the canvas switcher calls `useRouter().push()`; both become plain browser behavior.
 */
export function useRouter() {
  return {
    push: (href) => window.location.assign(href),
    replace: (href) => window.location.replace(href),
    refresh: () => window.location.reload(),
    back: () => window.history.back(),
    forward: () => window.history.forward(),
    prefetch: () => {},
  };
}

export function notFound() {
  throw new Error("design-ref: canvas not found");
}
