"use client";

/**
 * design-canvas adapter: the one thing the canvas mounts inside the app itself.
 *
 * It exists so `./states.ts` is evaluated inside a canvas frame before the page's own components mount, which
 * is the only moment early enough to pin a state: a screen that reads a store into `useState` on mount, or
 * memoizes a selector with an empty dependency list, will otherwise render the default while the frame claims a
 * special case. It calls the apply again on its first render, because a client-side navigation changes the query
 * without re-evaluating a module.
 *
 * Mounted in the root layout by the installer, as two local lines (the import and the element, each marked `design-canvas:local`),
 * which stay in this working copy and never reach a commit. Delete them and the whole `design-canvas/` folder goes with nothing
 * left behind.
 *
 * DELETE THIS FILE WITH: the design-canvas/ folder. A project that pins no states does not need it at all.
 */

import { useEffect } from "react";

import { applyCanvasState, canvasPinsAllowed } from "./states";

/* The query parameter a canvas frame names its state with, the same word the canvas writes into every frame's address. */
const CANVAS_STATE_PARAM = "canvas";

/**
 * A pinned page never shows a different real state, not even for a moment.
 *
 * Pinning happens in the browser, because the state lives in client stores, so the server renders the route's default state and
 * the page becomes the pinned state only once hydration has run. Until then a frame's Open button would show a plausible but wrong
 * screen, and no automated check sees it, since the capture waits for the settled page.
 *
 * Nothing React does runs before the browser paints the server's HTML, so the fix is markup in the initial document: an inline
 * script that, when the URL carries a pin, adds a style hiding the body, and the effect below removes it once the state is in place.
 * Without `?canvas=` in the URL the script does nothing, and the server and client render the same tree either way.
 *
 * The script removes the style itself after 5 seconds regardless, so a failure never leaves the app blank.
 *
 * `dangerouslySetInnerHTML` here carries no injection surface: the string is a module constant, and its one interpolation is
 * `CANVAS_STATE_PARAM`, a hardcoded literal in this file.
 */
const PIN_STYLE_ID = "canvas-pinning";

/* A style element appended to `<head>` rather than an attribute on `<html>`: React reports an attribute the server did not send as
   a hydration difference, while an appended style element is not diffed. */
const BLANK_UNTIL_PINNED = `
(function () {
  try {
    if (!new URLSearchParams(location.search).has(${JSON.stringify(CANVAS_STATE_PARAM)})) return;
    var style = document.createElement("style");
    style.id = ${JSON.stringify(PIN_STYLE_ID)};
    style.textContent = "body{visibility:hidden!important}";
    document.head.appendChild(style);
    setTimeout(function () { style.remove(); }, 5000);
  } catch (error) {
    /* Never let this stop the app from rendering. */
  }
})();
`;

/**
 * The mark that says the pin is in place, for `capture.mjs` to wait on.
 *
 * "The page has settled" and "the page has settled as the pinned state" are different moments: every settle signal the capture has
 * (network quiet, fonts ready, animations done, two identical screenshots) can be met by the server's default version, and a fixed
 * wait only moves the threshold under load.
 *
 * Set in an effect rather than during render, so it is never a hydration difference.
 */
const PINNED_MARK = "data-canvas-pinned";

/**
 * A state the states file does not have is marked as such, never as pinned: the page then shows the default, and a frame that
 * waits only for the mark would photograph that default under the state's name. The capture fails such a frame and keeps its
 * previous picture.
 */
const UNKNOWN_STATE = "unknown";

export function CanvasStatePin() {
  /* `canvasPinsAllowed()`, not NODE_ENV: see its note in ./states.ts. */
  const known = canvasPinsAllowed() ? applyCanvasState().known : true;

  /* After hydration the store holds the pinned state and React has rendered it, so the page can be shown. */
  useEffect(() => {
    document.getElementById(PIN_STYLE_ID)?.remove();
    /* Same effect on purpose: the page is ready to photograph at the moment it is shown. */
    document.documentElement.setAttribute(PINNED_MARK, known ? "1" : UNKNOWN_STATE);
  }, [known]);

  if (!canvasPinsAllowed()) return null;
  return <script dangerouslySetInnerHTML={{ __html: BLANK_UNTIL_PINNED }} />;
}
