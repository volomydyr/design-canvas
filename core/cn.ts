/**
 * design-canvas core: class names, joined.
 *
 * The core carries its own `cn` so it never imports from the project it is installed in.
 *
 * No `tailwind-merge`, on purpose: the core composes its own class lists, so a dependency to resolve conflicts is not
 * worth bringing into every project. A caller passing `px-0` over a core `px-3.5` would keep both, and Tailwind's
 * emission order, not the argument order, would decide. So in development the same utility family twice in one list
 * logs a warning; production is untouched.
 */
const FAMILY = /^-?(p|px|py|pt|pr|pb|pl|m|mx|my|mt|mr|mb|ml|w|h|gap|rounded|z)(?:-|$)/;

export function cn(...parts: Array<string | false | null | undefined>): string {
  const joined = parts.filter(Boolean).join(" ");
  if (typeof process !== "undefined" && process.env?.NODE_ENV !== "production") {
    const seen = new Map<string, string>();
    for (const token of joined.split(/\s+/)) {
      if (!token) continue;
      const family = FAMILY.exec(token)?.[1];
      if (!family) continue;
      const previous = seen.get(family);
      if (previous && previous !== token) {
        console.warn(
          `[design-canvas] two "${family}" utilities in one class list: "${previous}" then "${token}". ` +
            "The core does not merge Tailwind classes, so emission order decides, not argument order. " +
            "Change the core's own value instead of overriding it at the call site.",
        );
      }
      seen.set(family, token);
    }
  }
  return joined;
}
