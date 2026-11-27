/**
 * design-canvas: the pages an exploration round opens once before its pictures, each on the app its frame is taken from.
 * A frame with `app` (a Today frame from another app, `today.app`) is opened on that app's address in settings `apps`;
 * every other frame on the project's own app. One entry per app and path, the query left out.
 */
export function warmTargets(screens, base, apps = {}) {
  const seen = new Set();
  const targets = [];
  for (const screen of screens) {
    const on = screen.app ? apps?.[screen.app] : base;
    const at = typeof on === "string" ? on.replace(/\/+$/, "") : null;
    const route = String(screen.route ?? "").split("?")[0];
    const key = `${at ?? `app:${screen.app}`} ${route}`;
    if (seen.has(key)) continue;
    seen.add(key);
    targets.push({ base: at, route, app: screen.app ?? null });
  }
  return targets;
}
