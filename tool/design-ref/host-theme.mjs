/**
 * What the host project's own styling did to the reference viewer, copied as values: the canvas was compiled by the
 * host's Tailwind 3.4.18 (its content globs included ./design-canvas/**) under the host's theme, and it rendered under
 * the host's global CSS. Only the parts that reach the canvas's classes and elements are here; tool/design-ref/README
 * in tests/design-reference explains how each was established.
 */
import animate from "tailwindcss-animate";

/** The host's theme pieces that change a class the viewer uses, or a base style it inherits. */
export const THEME = {
  extend: {
    // Preflight gives <html> this stack. next/font's class on <html> overrides it, so it only shows where that class
    // does not reach. `var(--font-inter)` is the next/font face.
    fontFamily: { sans: ["var(--font-inter)", "Inter", "Source Sans", "Roboto", "Arial", "sans-serif"] },
    // `rounded-lg` is the one radius class the viewer uses that the host redefines (same 0.5rem through --radius).
    borderRadius: { lg: "var(--radius)", md: "calc(var(--radius) - 2px)", sm: "calc(var(--radius) - 4px)" },
    colors: { bodyColor: "hsl(var(--body-color) / <alpha-value>)" },
  },
};

/** tailwindcss-animate 1.0.7 was a host plugin: it adds animation-duration and animation-timing-function to `duration-*` and `ease-*`. */
export const PLUGINS = [animate];

/** The host's global CSS that reaches the canvas: its root tokens, its <html>/<body> rules and its `.animate-pulse` override. */
export const GLOBAL_CSS = `
html { font-size: 16px; }
body { color: hsl(var(--body-color)); pointer-events: auto !important; }
:root { --radius: 0.5rem; --body-color: 227.4 26% 28.6%; --muted: 240 25% 98%; --tw-ring-offset-shadow: 0 0% 0%; }
@keyframes shimmer { 0% { background-position: 200% 0; } 100% { background-position: -200% 0; } }
.animate-pulse {
  background-color: hsl(var(--muted));
  background-image: linear-gradient(90deg, rgba(255, 255, 255, 0.1) 25%, rgba(255, 255, 255, 0.6) 50%, rgba(255, 255, 255, 0.1) 75%);
  background-size: 200% 100%;
  animation: shimmer 2.5s infinite linear;
}
.word-break { word-break: break-word; overflow-wrap: break-word; }
textarea::-webkit-scrollbar { width: 4px; }
`;

/**
 * next/font/google's Inter as the host loaded it: a face under a generated family name, applied by a class on <html>,
 * plus its Arial-based fallback face with the metric overrides next/font wrote. The viewer itself asks for the bare
 * family "Inter", which this does not register, exactly as in the host.
 */
export const FONT_CSS = (interUrl) => `
@font-face { font-family: '__Inter_ref'; font-style: normal; font-weight: 100 900; font-display: swap; src: url(${interUrl}) format('woff2'); }
@font-face { font-family: '__Inter_Fallback_ref'; src: local("Arial"); ascent-override: 90.49%; descent-override: 22.56%; line-gap-override: 0.00%; size-adjust: 107.06%; }
.__className_ref { font-family: '__Inter_ref', '__Inter_Fallback_ref'; font-style: normal; }
.__variable_ref { --font-inter: '__Inter_ref', '__Inter_Fallback_ref'; }
`;
