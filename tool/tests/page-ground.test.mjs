/**
 * The page the canvas's server sends paints the canvas's own ground from its first frame: before the viewer's script has run,
 * <html> and <body> already carry the stage's color, so a load or a Refresh never shows a white page first. The color is set once,
 * as a custom property of the root (`--canvas-ground`) in a <style> in <head>, one value per theme; the dark one is the stage's
 * color in core/canvas-surface.tsx (`STAGE`).
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { page } from "../server/page.mjs";

const SKILL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const html = page({ boot: { stamp: "s", canvases: {}, appUrl: null, error: null } });

test("html and body carry the canvas's ground before any script runs", () => {
  const htmlTag = /<html[^>]*>/.exec(html)?.[0] ?? "";
  const bodyTag = /<body[^>]*>/.exec(html)?.[0] ?? "";
  /* The ground is a property of the root in each theme, set by a <style> in <head> (the theme is chosen on <html> before it). */
  const ground = /<style>[^<]*:root\{--canvas-ground:\s*[^;}"]+\}[^<]*:root\[data-canvas-theme="light"\]\{--canvas-ground:\s*[^;}"]+\}[^<]*<\/style>/.exec(html);
  assert.ok(ground, "a <style> setting --canvas-ground for the dark and the light theme");
  assert.ok(ground.index < html.indexOf("</head>"), "in <head>");
  assert.match(htmlTag, /style="[^"]*background:\s*var\(--canvas-ground\)/);
  assert.match(bodyTag, /style="[^"]*background:\s*var\(--canvas-ground\)/);
  /* Before the first stylesheet and the viewer's script. */
  assert.ok(ground.index < html.indexOf("<link"));
  assert.ok(ground.index < html.indexOf("/canvas.js"));
});

test("the ground is the stage's color, written once", () => {
  const stage = /export const STAGE = "bg-\[hsl\(([^)]+)\)\]"/.exec(readFileSync(path.join(SKILL, "core", "canvas-surface.tsx"), "utf8"));
  assert.ok(stage, "STAGE in core/canvas-surface.tsx");
  const color = `hsl(${stage[1].replace(/_/g, " ")})`;
  assert.match(html, new RegExp(`--canvas-ground:\\s*${color.replace(/[()]/g, "\\$&")}`));
  assert.equal(html.split(color).length - 1, 1);
});
