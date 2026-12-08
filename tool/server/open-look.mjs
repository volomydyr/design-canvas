/**
 * design-canvas: the look of the pages an Open lands on while it works, shared by the device Open page (simulator.mjs) and the
 * web Open's progress page and overlay (open-progress.mjs): a dark page, one card with the app's square and its state badge, a
 * title and one line. One set of declarations, so the two read as the same canvas.
 *
 * DELETE WITH: the design-canvas/ folder.
 */

/**
 * The canvas's ground, in its two themes: the one place it is written. The canvas page (page.mjs) paints it from the first frame
 * as `--canvas-ground`, and these pages paint theirs with it.
 */
/* Light: what the canvas itself draws as its stage once it has mounted (its root's light twin, core/canvas-light.ts), so the
   ground does not change tint when the canvas appears. */
export const GROUNDS = { dark: "hsl(192 12% 13%)", light: "rgb(234 239 239)" };

/**
 * The theme this browser chose for the canvas (core/canvas-theme.ts keeps it under `design-canvas:theme`), set on <html> before
 * the first paint: light when it says light, or when it says Match My Computer and the computer is light.
 */
export const THEME_SCRIPT = `<script>try{var c=localStorage.getItem("design-canvas:theme");if(c==="light"||(c==="system"&&matchMedia("(prefers-color-scheme: light)").matches))document.documentElement.setAttribute("data-canvas-theme","light")}catch(e){}</script>`;

/** These pages' colors in the two themes, as properties: the ground, the card, its words, its square and its badge. */
const LOOK_COLORS = `  :root, :host { --canvas-ground: ${GROUNDS.dark}; --look-ink: hsl(0 0% 100%); --look-card: hsl(192 12% 17%); --look-card-shadow: 0 24px 64px hsl(0 0% 0% / 0.45);
    --look-square: hsl(192 9% 24%); --look-badge: hsl(192 12% 24%); --look-line: hsl(192 4% 69%); --look-mark: hsl(192 4% 64%);
    --look-button: hsl(0 0% 100%); --look-button-ink: hsl(180 15% 5.5%); --look-button-hover: hsl(192 4% 88%); color-scheme: dark; }
  :root[data-canvas-theme="light"] { --canvas-ground: ${GROUNDS.light}; --look-ink: rgb(12 16 16); --look-card: rgb(255 255 255);
    --look-card-shadow: 0 0 0 1px rgb(12 16 16 / 0.08), 0 2px 4px rgb(0 0 0 / 0.06), 0 12px 32px rgb(0 0 0 / 0.14); --look-square: rgb(233 236 236);
    --look-badge: rgb(222 226 226); --look-line: rgb(84 88 88); --look-mark: rgb(96 100 100); --look-button: rgb(12 16 16);
    --look-button-ink: rgb(255 255 255); --look-button-hover: rgb(48 52 52); color-scheme: light; }`;

/** The page behind the card, and the card itself, as CSS declarations. */
export const PAGE_LOOK =
  'margin: 0; min-height: 100vh; display: grid; place-items: center; background: var(--canvas-ground); color: var(--look-ink);\n    font: 16px/1.5 ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif;';
export const CARD_LOOK = "width: min(440px, calc(100vw - 48px)); padding: 32px; border-radius: 20px; background: var(--look-card);\n    box-shadow: var(--look-card-shadow);";

/** The card's parts: the app's square with its state badge, the title, the line, the spinner. */
const CARD_PARTS = `  .app { position: relative; width: 64px; height: 64px; margin-bottom: 20px; }
  .app img { width: 64px; height: 64px; display: block; }
  .app .plain { width: 64px; height: 64px; border-radius: 16px; background: var(--look-square); display: grid; place-items: center; }
  .state { position: absolute; right: -6px; bottom: -6px; width: 26px; height: 26px; border-radius: 999px; display: grid;
    place-items: center; background: var(--look-badge); box-shadow: 0 0 0 3px var(--look-card); color: var(--look-ink); }
  .state svg { width: 16px; height: 16px; }
  h1 { margin: 0 0 8px; font-size: 22px; line-height: 1.25; font-weight: 600; letter-spacing: -0.015em; text-wrap: balance; }
  p { margin: 0; color: var(--look-line); text-wrap: pretty; }
  .spin { animation: spin 1s linear infinite; transform-origin: center; }
  @keyframes spin { to { transform: rotate(360deg); } }
  @media (prefers-reduced-motion: reduce) { .spin { animation: none; } }`;

/** The stylesheet, with `page` and `card` the selectors of the page and of the card. */
export const lookStyles = (page = "body", card = "main") => `${LOOK_COLORS}
  ${page} { ${PAGE_LOOK} }
  ${card} { ${CARD_LOOK} }
${CARD_PARTS}`;

/** The badge's three states: working, done, failed, and the colors of the last two. */
export const SPINNER = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path class="spin" d="M12 3a9 9 0 1 0 9 9"/></svg>';
export const DONE_MARK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
export const FAIL_MARK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round"><path d="M12 7v6M12 17h.01"/></svg>';
export const DONE_COLOR = "hsl(152 58% 38%)";
export const FAIL_COLOR = "hsl(0 72% 52%)";

/** A web page's mark inside the app's square, where a device page shows the simulator's icon: a browser window. */
export const PAGE_MARK =
  '<svg class="mark" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="5" width="17" height="14" rx="2.5"/><path d="M3.5 9h17M6.5 7h.01M8.8 7h.01"/></svg>';

/** The action under the line on a failed Open, in the canvas's own button: solid white, round. */
export const ACTION_STYLES = `  .mark { width: 28px; height: 28px; color: var(--look-mark); display: block; }
  .actions { margin-top: 20px; display: flex; gap: 8px; }
  .actions[hidden] { display: none; }
  button { font-family: inherit; font-size: 14px; font-weight: 500; line-height: 1; height: 36px; padding: 0 16px; border: 0; border-radius: 999px; cursor: pointer;
    background: var(--look-button); color: var(--look-button-ink); transition: background-color 220ms cubic-bezier(0.22, 1, 0.36, 1); }
  button:hover { background: var(--look-button-hover); }
  button:focus-visible { outline: 2px solid var(--look-ink); outline-offset: 2px; }`;
