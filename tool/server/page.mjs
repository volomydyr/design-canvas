/**
 * The one HTML page the canvas's server sends for `/design-canvas` and every canvas below it. Its skeleton is the reference
 * host's: the classes its root layout put on <html> and <body> (next/font's class pair, `antialiased`, the host's `word-break`),
 * the font's stylesheet before the canvas's, and the root as `display: contents`. tool/design-ref/serve.mjs renders the
 * reference with the same skeleton, so a difference between the two pictures is the viewer's code alone.
 */
const ASSETS = "/_canvas";
import { GROUNDS, THEME_SCRIPT } from "./open-look.mjs";

/**
 * The canvas's ground (the stage, `STAGE` in core/canvas-surface.tsx), painted by <html> and <body> from the first frame, before the
 * viewer's script has drawn anything: `--canvas-ground`, in the theme this browser chose (`THEME_SCRIPT`, before the first paint).
 */
const GROUND_STYLE = `<style>:root{--canvas-ground:${GROUNDS.dark}}:root[data-canvas-theme="light"]{--canvas-ground:${GROUNDS.light}}</style>`;

/** JSON safe inside a <script> element: no `</script>`, no comment openers, no line separators that end a JS string. */
const inline = (value) =>
  JSON.stringify(value).replace(/</g, "\\u003c").replace(/>/g, "\\u003e").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");

/**
 * `boot` is what the viewer draws first (`{ stamp, canvases, appUrl, error }`, tool/app/src/main.tsx); `env` is what the core
 * reads as the environment a Next build gave it (`__DESIGN_CANVAS_ENV__`, tool/app/build.mjs).
 */
export function page({ boot }) {
  const env = { NODE_ENV: "development" };
  return `<!doctype html>
<html lang="en" class="h-full w-full __className_ref __variable_ref" style="background: var(--canvas-ground)">
<head>
${THEME_SCRIPT}
${GROUND_STYLE}
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover">
<title>Design canvas</title>
<link rel="stylesheet" href="${ASSETS}/font.css">
<link rel="stylesheet" href="${ASSETS}/canvas.css">
<script>window.__DESIGN_CANVAS_ENV__ = ${inline(env)};</script>
<script id="design-canvas-boot" type="application/json">${inline(boot)}</script>
</head>
<body class="word-break h-full w-full overflow-hidden antialiased" style="background: var(--canvas-ground)">
<div id="root" style="display: contents"></div>
<script src="${ASSETS}/canvas.js"></script>
</body>
</html>
`;
}
