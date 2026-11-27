/**
 * How a plain web app's part is named: by its style class (`.btn`, as the DOM reader names it) or a custom element's tag
 * (`x-card`), never a component. Its own small module, imported by the Design System generator and the Cleanup audit alike: the
 * audit runs inside components.mjs, which the generator imports, so it cannot import the generator.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
export const STYLE_PART = /^(?:\.-?[_a-zA-Z][\w-]*|[a-z][a-z0-9]*-[a-z0-9-]*)$/;

/** A part named by its style class or a custom element's tag. */
export const isStylePart = (part) => STYLE_PART.test(String(part ?? ""));
