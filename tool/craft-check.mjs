#!/usr/bin/env node
/**
 * design-canvas — the craft check: a direction's screens measured as the browser draws them, for the faults no designer hands over.
 *
 *   node <skill>/tool/craft-check.mjs --canvas <slug> --direction <id> [--look <name>] [--project <root>] [--url <app address>] [--shots <dir>]
 *       every page of one direction, opened as the capture opens it: the round's frames of that option when a round declared them,
 *       else each page's today route and steps with the app's look switch (`window.__canvasApp.look`) set to the direction's look;
 *       with --shots, each page's pictures saved in the same pass, after it is measured: `<page>.png` (the first screenful) and
 *       `<page>-full.png` (the whole page), <page> as `explore-map.mjs --beside` names it (built/<direction>/<page>.png)
 *   node <skill>/tool/craft-check.mjs --frames <in.json> [<out.json>]
 *       the frames a file names (`{ base, frames: [{ id, label, route, steps, viewport, device, look, kind }] }`, kind "today" for today's app, with `root`, `canvasDir`,
 *       `slug` and `runtime: true` for frames the canvas runtime draws); with <out.json> the results are written there as JSON
 *       (the round's way in), else printed
 *   For a plain web app (tool/stack.mjs), these two forms read the app's own origin (its appUrl, or `base`) from its served folder
 *   on disk, so nothing needs to listen there; requests to other origins (fonts, icon packs) load from the network as before.
 *   node <skill>/tool/craft-check.mjs --url <address> [--device phone|tablet|desktop] [--viewport <w>x<h>] [--steps '<json>'] [--label <name>] [--shots <dir>] [--look <name>] [--today]
 *       one page of any app: with --shots, `<label>.png` (the first screenful) and `<label>-full.png` (the whole page) saved into
 *       <dir>, the label "page" when none is given. With --today, or a --shots folder named `today` and no --look, the page is
 *       today's app, the baseline the options are shown beside: it is photographed and never judged (no refusals, no CRAFT FAIL),
 *       one line names it as today's app and the last line is `today's app photographed (...)`, exit 0. The viewport is the device's as the project's canvases declare it
 *       (desktop 1440x900), else 402x874. Run inside a
 *       project with a canvas, the page opens as a frame of that device does: the settings' saved session, storage, clock and
 *       devices (a phone taken by touch when `devices.phone.touch` is set), and a plain app's own origin (its appUrl) read from disk.
 *   --no-detector, in any form: Impeccable's detector is not run (explore-look.mjs runs it only on the run that would pass).
 *   --quality, in any form: the quality floor of option-quality.mjs refuses too (4.5 to 1 contrast for all words and placeholders, 3 to 1 for icons,
 *       7 to 1 under 14 px, gradient text and a gradient no reference shows, more than two typefaces, and Impeccable's findings of
 *       the same faults); the builder's look check (explore-look.mjs) and the round pass it alike, so the same rules judge both.
 *   Every form opens a page as the canvas's capture does, `navigator.webdriver` reading false.
 *
 * Measured, each line naming the element or elements (their words and a short selector), what was measured and the value needed
 * (`craftProblems`), grouped by cause: one line per rule, element and measured value, with its count and up to 3 quoted examples,
 * so a builder clears them in one pass:
 *   - words with too little contrast against what is painted behind them (read from the page's own pixels when the colors around
 *     them do not settle it), by size: 3 to 1 at 24 px or 19 px bold (WCAG AA), 4.5 to 1 from 14 px (WCAG AA, Impeccable), 7 to 1
 *     under 14 px (WCAG AAA for words smaller than body size); each line gives the nearest color of the same hue that reaches it
 *     on that ground, and for words under 14 px that setting them at 14 px or more lowers the need to 4.5 to 1;
 *   - small type: anything under 12 px, on every page (Impeccable); words in an svg are left to their chart;
 *   - body size ("body"): on a phone or tablet page, the size most of the screen's words are set in (by characters, headings
 *     and sizes of 20 px and up left out) under 14 px (Impeccable: 14 px for body content, 16 ideal), one line per screen;
 *   - content edges in one column 1 to 6 px apart: left edges, and right edges, of text that begins a line and of painted boxes,
 *     each position used twice or more ("edges", Impeccable polish: align to the grid);
 *   - corner radii a pixel apart, and spacing (padding, margin, gap) a pixel apart when both values are 8 px or more (Impeccable
 *     layout: one spacing scale);
 *   - text cut off by a box that hides what overflows, with no ellipsis, and anything reaching past the screen's edge;
 *   - an emoji drawn as interface;
 *   - a picture that did not load, a canvas with nothing drawn on it, an svg that draws nothing, taking space on the screen;
 *   - a whole-screen direction whose page still draws today's design: the direction did not apply (sameness.mjs, the round's own
 *     measure of today's screen drawn unchanged);
 *   - when Impeccable is installed (in the project's or the home folder's .claude/skills), its detector's findings on each page
 *     as shown, through the browser's DevTools port;
 *   - on a phone or tablet page, a control under 44 by 44 CSS px, its padding and a pressable parent counted; more than 8 type
 *     sizes, more than 3 typefaces, spacing under 8 px a pixel apart; Impeccable not installed, or its detector failing on a page.
 * When the page marks an option's part (`data-explore-state`, an option drawn in the app's slot), the measures of single elements
 * (contrast, small type, controls under 44 px, cut text, anything past the edge, emoji, empty pictures, edges, radii, spacing) look
 * only inside it: the app's own parts around it are not the option's to fix. Every CSS color form a browser reports is read
 * (css-color.mjs); words in a color that cannot be read are not judged.
 * Refused are only the broken things: cut text, anything past the screen's edge, emoji as interface, an empty picture, canvas or
 * svg, a direction that did not apply. Every other measure is a note (`RULES.noteRules`), to be judged by eye on the pictures: a
 * few lines per kind per screen, the largest groups first, the rest counted.
 * Every threshold is in RULES below. The last line is `CRAFT PASS (...)` (exit 0) or `CRAFT FAIL (...)` (exit 1); a page that
 * could not be opened exits 2 with the reason.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { accessSync, constants, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { rgbaOf } from "./css-color.mjs";

/* ------------------------------------------------------------------ the thresholds, all of them */

export const RULES = {
  /**
   * Words against what is behind them, by size: the smaller the words, the more contrast they need. Large text (`largePx`, or
   * `largeBoldPx` at `boldWeight`) needs `large` (WCAG AA); text of `normalPx` up to large needs `normal` (WCAG AA, Impeccable);
   * text under `normalPx`, smaller than body size, needs `small` (WCAG AAA).
   */
  contrast: { large: 3, largePx: 24, largeBoldPx: 19, boldWeight: 700, normal: 4.5, normalPx: 14, small: 7, groundShare: 0.2, pixelChecks: 120 },
  /** A control a person presses on a phone or tablet page, in CSS px (Apple's 44 pt), `parents` pressable ancestors counted. A note. */
  target: { min: 44, slack: 0.5, parents: 3 },
  /** A page with no device named is judged as a touch page at this width or narrower. */
  touchWidth: 1100,
  /**
   * Type sizes, in CSS px. Nothing is set under `min` (Impeccable), on any page. On a phone or tablet page the size most of the
   * screen's words are set in, counted by characters with headings and sizes of `displayPx` and up left out, is at least
   * `bodyMin` (Impeccable's floor for body content; `bodyIdeal` is its ideal).
   */
  text: { min: 12, bodyMin: 14, bodyIdeal: 16, displayPx: 20 },
  /** Where each threshold comes from, said in its lines. */
  sources: {
    small: "Impeccable: text under 12 px is hard to read",
    contrastLarge: "WCAG AA",
    contrastNormal: "WCAG AA, Impeccable",
    contrastSmall: "WCAG AAA for words smaller than body size",
    edges: "Impeccable polish: align to the grid",
    spacing: "Impeccable layout: one spacing scale",
  },
  /**
   * Content edges in one column that nearly line up: two edge positions, each used by `uses` elements or more, between `min` and
   * `max` px apart. Positions closer than `merge` px are one position.
   */
  edges: { min: 1, max: 6, uses: 2, merge: 1, icon: 28 },
  /** Declared values a pixel apart: corner radii always; spacing only when both values are `spacingFloor` px or more, up to `spacingMax`. */
  near: { px: 1, spacingFloor: 8, spacingMax: 64 },
  /** Impeccable's detector, per page: at most `timeoutMs`. */
  impeccable: { timeoutMs: 15_000 },
  /** The whole-page picture: grown to the page's height, at most `maxHeight` px, then `settleMs` for charts to redraw. */
  shots: { maxHeight: 16_000, settleMs: 500 },
  /** Quoted examples per grouped line. */
  examples: 3,
  /**
   * How far words may run past the box that hides them before they count as cut: `slack` px across; down, `lineShare` of their
   * type size, since a glyph's box rises above a tight line height without anything being cut.
   */
  clip: { slack: 2, lineShare: 0.5 },
  wide: { slack: 1 },
  /** A picture, canvas or svg this big or bigger that draws nothing is a hole in the screen, in CSS px. */
  empty: { min: 24 },
  /** The notes: distinct type sizes and typefaces on one screen, and values this close counted as near-duplicates. */
  notes: { sizes: 8, families: 3, nearPx: 1, nearShare: 0.05, nearFloor: 2 },
  /** A whole-screen direction drawing this share of today's screen unchanged did not apply (sameness.mjs `SAME_AS_TODAY`). */
  unapplied: { share: 0.4, fewest: 8, whole: 0.75 },
  /**
   * A chart area: a canvas, an svg or a container named as a chart, at least `minW` by `minH` CSS px. On its picture, a data mark is
   * a bar (`barCols` CSS px of neighboring columns, each painted at least `barPx` CSS px or `barShare` of the area's height in one
   * color) or a line that crosses `lineBins` of `bins` across the area and rises or falls `lineShare` of its height, the `lineTrim` highest and
   * lowest stretches left out. A painted pixel
   * differs from the area's own background by more than `ink` (summed over red, green and blue); a color with less than `fewest`
   * of the area's pixels is an edge's blur.
   */
  chart: { minW: 120, minH: 80, barPx: 16, barShare: 0.15, barCols: 4, bins: 12, lineBins: 8, lineTrim: 2, lineShare: 0.15, ink: 60, fewest: 0.002 },
  /**
   * The rules that are notes, never refusals: measured values a person judges by eye on the pictures. Refused stay only the broken
   * things: cut text, content past the screen's edge, emoji as interface, an empty picture, canvas or svg, a direction that did not
   * apply.
   */
  noteRules: ["target", "contrast", "small", "body", "edges", "spacing", "radii", "impeccable"],
  /** Lines of one noted rule said per screen, the largest groups first; the rest are counted. Refusals are all said, grouped by cause. */
  perNote: 3,
};

/* ------------------------------------------------------------------ colors */

/* Every color the page reports (rgb, hex, hsl, hwb, lab, lch, oklab, oklch, color(), color-mix()) is read as sRGB by one reader;
   a color it cannot read is null, and the measures that need it skip the element. */
export { rgbaOf };
/** A color laid over an opaque one. */
export const over = (top, base) => (top[3] >= 1 ? [top[0], top[1], top[2], 1] : [0, 1, 2].map((k) => top[k] * top[3] + base[k] * (1 - top[3])).concat(1));
const luminance = ([r, g, b]) => {
  const lin = (c) => {
    const v = c / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
};
/** The contrast ratio of two opaque colors, 1 to 21. */
export const contrastRatio = (a, b) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};
export const hexOf = (color) => `#${color.slice(0, 3).map((c) => Math.round(c).toString(16).padStart(2, "0")).join("")}`;

const hslOf = ([r, g, b]) => {
  const [R, G, B] = [r / 255, g / 255, b / 255];
  const hi = Math.max(R, G, B);
  const lo = Math.min(R, G, B);
  const l = (hi + lo) / 2;
  if (hi === lo) return [0, 0, l];
  const d = hi - lo;
  const s = l > 0.5 ? d / (2 - hi - lo) : d / (hi + lo);
  const h = hi === R ? (G - B) / d + (G < B ? 6 : 0) : hi === G ? (B - R) / d + 2 : (R - G) / d + 4;
  return [h / 6, s, l];
};
const rgbOfHsl = ([h, s, l]) => {
  if (s === 0) return [l * 255, l * 255, l * 255, 1];
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const channel = (t) => {
    const u = t < 0 ? t + 1 : t > 1 ? t - 1 : t;
    if (u < 1 / 6) return p + (q - p) * 6 * u;
    if (u < 1 / 2) return q;
    if (u < 2 / 3) return p + (q - p) * (2 / 3 - u) * 6;
    return p;
  };
  return [channel(h + 1 / 3) * 255, channel(h) * 255, channel(h - 1 / 3) * 255, 1];
};

/**
 * The nearest color of the same hue and saturation that reaches `need` against `ground`: the text color darkened or lightened,
 * whichever needs the smaller step. Returns `[r, g, b, 1]` with whole channels, or null when neither way reaches it.
 */
export function fixColor(color, ground, need) {
  const [h, s, l] = hslOf(color);
  let best = null;
  for (const dir of [-1, 1])
    for (let step = 1; step <= 200; step += 1) {
      const lightness = l + dir * step * 0.005;
      if (lightness < 0 || lightness > 1) break;
      const candidate = rgbOfHsl([h, s, lightness]).map((c, k) => (k < 3 ? Math.round(c) : 1));
      if (contrastRatio(candidate, ground) >= need) {
        if (!best || step < best.step) best = { step, candidate };
        break;
      }
    }
  return best?.candidate ?? null;
}

/**
 * The colors a picture is mostly painted in: `[{ color, share }]`, largest share first, colors a few steps apart counted as one.
 * `pixels` is `{ w, h, data }` (RGBA bytes).
 */
export function dominantColors(pixels) {
  const tally = new Map();
  const total = Math.max(1, pixels.w * pixels.h);
  for (let at = 0; at + 3 < pixels.data.length; at += 4) {
    const key = `${pixels.data[at] >> 3},${pixels.data[at + 1] >> 3},${pixels.data[at + 2] >> 3}`;
    const one = tally.get(key) ?? { n: 0, r: 0, g: 0, b: 0 };
    one.n += 1;
    one.r += pixels.data[at];
    one.g += pixels.data[at + 1];
    one.b += pixels.data[at + 2];
    tally.set(key, one);
  }
  return [...tally.values()].sort((a, b) => b.n - a.n).map((one) => ({ color: [one.r / one.n, one.g / one.n, one.b / one.n], share: one.n / total }));
}

/* ------------------------------------------------------------------ what is a control, and what is drawn */

const CONTROL_ROLES = new Set(["button", "link", "tab", "checkbox", "radio", "switch", "menuitem", "menuitemcheckbox", "menuitemradio", "option", "slider", "spinbutton", "combobox", "searchbox", "textbox"]);
/** An element a person presses: a button, a link, a field, a control by its role, or a focusable element the page listens to clicks on. */
export function isControl(el) {
  const a = el.a ?? {};
  if (["button", "select", "textarea", "summary"].includes(el.tag)) return true;
  if (el.tag === "a" && typeof a.href === "string") return true;
  if (el.tag === "input" && a.type !== "hidden") return true;
  if (CONTROL_ROLES.has(String(a.role ?? "").toLowerCase())) return true;
  return Boolean(el.clickable) && a.tabindex !== undefined && a.tabindex !== null && Number(a.tabindex) >= 0;
}
/* Icon fonts draw pictures, not words: never counted among the typefaces. */
export const ICON_FONT = /icon|symbol|glyph|material|remix|tabler|phosphor|bootstrap|awesome|feather|lucide|ionic/i;
/** Emoji, as an interface draws them: pictographs and flags, never the legal marks. */
export const EMOJI = /(?![©®™])[\p{Extended_Pictographic}\p{Regional_Indicator}]/u;

export const firstFamily = (stack) => String(stack ?? "").split(",")[0].replace(/["']/g, "").trim();

/* ------------------------------------------------------------------ the measures, on a page read into plain data */

/**
 * Every refusal and note of one screen. `model` is a page read by `COLLECT` (in this file), each element
 * `{ i, p, tag, sel, text, label, rect, client, textRect, s, a, clickable, scrollX, img, canvas, svg, pixelGround }`, rectangles
 * `[x, y, w, h]` in page pixels, and `viewport` `{ w, h }`, `scrollWidth` the page's own width. `touch` says the page is a phone
 * or tablet page. `detected` is Impeccable's findings on the page, when its detector ran. Returns
 * `{ refusals: [{ rule, line }], notes: [line], counts: { rule: lines } }`, the refusals grouped by cause: one line per rule,
 * element and measured value, with its count and a few quoted examples.
 */
export function craftProblems(model, { touch = false, rules = RULES, detected = null, refusedBelow = null } = {}) {
  const els = model.els ?? [];
  const byIndex = new Map(els.map((el) => [el.i, el]));
  const parent = (el) => (el.p >= 0 ? byIndex.get(el.p) : null);
  const ancestors = function* (el) {
    for (let up = parent(el); up; up = parent(up)) yield up;
  };
  const isAncestor = (up, el) => {
    for (const one of ancestors(el)) if (one === up) return true;
    return false;
  };
  const related = (a, b) => a === b || isAncestor(a, b) || isAncestor(b, a);
  const wordsOf = (el) => {
    const words = String(el.text || el.label || "").replace(/\s+/g, " ").trim();
    return words.length > 32 ? `${words.slice(0, 29)}...` : words;
  };
  const named = (el) => {
    const shown = wordsOf(el);
    return shown ? `"${shown}" (${el.sel})` : `${el.a?.role ? `the ${el.a.role} ` : ""}${el.sel}`;
  };
  const opacityOf = (el) => {
    let op = Number(el.s?.op ?? 1);
    for (const up of ancestors(el)) op *= Number(up.s?.op ?? 1);
    return op;
  };
  const drawn = (el) => el.rect && el.rect[2] > 0 && el.rect[3] > 0 && el.s?.vis !== "hidden";
  const visuallyHidden = (el) => el.rect[2] <= 1 || el.rect[3] <= 1 || el.s?.clip === true;
  const disabled = (el) => Boolean(el.a?.disabled) || [...ancestors(el)].some((up) => up.tag === "fieldset" && up.a?.disabled);
  const most = rules.examples ?? 3;
  const px = (value) => `${Number(Number(value).toFixed(1))} px`;

  /*
   * What is found, before grouping: `{ rule, key, el, line(n, examples) }`. Findings of one rule with one key are one line: the
   * first element's line when alone, else the count and up to `most` quoted examples.
   */
  const found = [];
  const add = (rule, key, el, line) => found.push({ rule, key: `${rule}|${key}`, el, line });
  const quoted = (list) => list.map((el) => (wordsOf(el) ? `"${wordsOf(el)}"` : el.sel));
  /* Every distinct selector of a group, most used first. */
  const selectorsOf = (list) => {
    const tally = new Map();
    for (const el of list) tally.set(el.sel, (tally.get(el.sel) ?? 0) + 1);
    return [...tally.entries()].sort((a, b) => b[1] - a[1]).map(([sel]) => sel).join(", ");
  };
  /* The usual grouped line: `${n} <what> (sel: "a", "b", "c") <rest>`, or the single element's own line. */
  const grouped = (what, el, rest, single) => (n, examples) => (n === 1 ? single : `${n} ${what} (${el.sel}: ${quoted(examples).join(", ")}) ${rest}`);

  /* Words inside an svg are painted by their fill at the drawing's scale: a chart's labels are judged by the chart. */
  const texts = els.filter((el) => el.text && !el.inSvg && drawn(el) && !visuallyHidden(el) && opacityOf(el) > 0.05);
  /* The per-element measures look only inside the option's marked part when the page has one; the screen-wide ones (body size,
     type sizes, typefaces, the page's own width, a direction that did not apply, Impeccable) read the whole page. */
  const judged = judgedOf(model);
  const judgedTexts = texts.filter(judged);

  /*
   * Words against what is behind them, by size. One line per text color and need: one new color value fixes every element using
   * it, on every ground it sits on, so each selector and ground is named.
   */
  const verdicts = new Map();
  for (const el of judgedTexts) {
    if (disabled(el)) continue;
    const verdict = contrastOf(el, { ancestors, opacity: opacityOf(el), rules });
    if (!verdict || verdict.ratio >= verdict.need - 0.005) continue;
    /* Words the quality check refuses (option-quality.mjs, `refusedBelow` its AA needs) are said there once, not noted here too. */
    if (refusedBelow && verdict.ratio < (verdict.large ? refusedBelow.large : verdict.small ? (refusedBelow.small ?? refusedBelow.normal) : refusedBelow.normal) - 0.005) continue;
    const key = `${hexOf(verdict.color)}|${verdict.need}`;
    if (!verdicts.has(key)) verdicts.set(key, []);
    verdicts.get(key).push(verdict);
    add("contrast", key, el, (n, examples, all) => {
      const list = verdicts.get(key);
      const grounds = [...new Map(list.map((one) => [hexOf(one.ground), one.ground])).values()];
      const ratios = list.map((one) => one.ratio);
      const [lo, hi] = [Math.min(...ratios), Math.max(...ratios)];
      const ratio = hi - lo < 0.005 ? lo.toFixed(2) : `${lo.toFixed(2)} to ${hi.toFixed(2)}`;
      const kind = verdict.large ? "large text" : verdict.small ? `text under ${rules.contrast.normalPx} px` : `text of ${rules.contrast.normalPx} px and up`;
      const source = verdict.large ? rules.sources.contrastLarge : verdict.small ? rules.sources.contrastSmall : rules.sources.contrastNormal;
      const measured = `${ratio} to 1 against what is painted behind them (${hexOf(verdict.color)} on ${grounds.map(hexOf).join(", ")}); ${kind} needs ${verdict.need} to 1 (${source})`;
      /* The fix for the worst ground, checked on every other ground. */
      const fix = grounds
        .map((ground) => fixColor(verdict.color, ground, verdict.need))
        .filter(Boolean)
        .find((candidate) => grounds.every((ground) => contrastRatio(candidate, ground) >= verdict.need));
      const remedy = fix
        ? `: set the color to ${hexOf(fix)} (the same hue, ${Math.min(...grounds.map((ground) => contrastRatio(fix, ground))).toFixed(2)} to 1)`
        : `: no color of this hue reaches it on ${grounds.map(hexOf).join(", ")}, so change what is behind them`;
      const larger = verdict.small ? `, or set it at ${rules.contrast.normalPx} px or more, where ${rules.contrast.normal} to 1 is enough` : "";
      return n === 1 ? `the words ${named(el)} are ${measured}${remedy}${larger}` : `${n} texts in ${selectorsOf(all)} (${quoted(examples).join(", ")}) are ${measured}${remedy}${larger}`;
    });
  }

  /* What a person presses, on a phone or tablet page. */
  if (touch)
    for (const el of els) {
      if (!judged(el) || !isControl(el) || !drawn(el) || disabled(el) || opacityOf(el) <= 0.05 || el.a?.type === "hidden") continue;
      /* A link inside running text is sized by its sentence. */
      if (el.tag === "a" && parent(el)?.text) continue;
      let [w, h] = [el.rect[2], el.rect[3]];
      let level = 0;
      for (const up of ancestors(el)) {
        if (level++ >= rules.target.parents) break;
        if ((isControl(up) || up.clickable || up.tag === "label") && drawn(up) && contains(up.rect, el.rect)) {
          w = Math.max(w, up.rect[2]);
          h = Math.max(h, up.rect[3]);
        }
      }
      if (w < rules.target.min - rules.target.slack || h < rules.target.min - rules.target.slack)
        add(
          "target",
          `${el.i}`,
          el,
          () =>
            `the control ${named(el)} is ${Math.round(w)} by ${Math.round(h)} px; on a phone or tablet whatever a person presses is at least ${rules.target.min} by ${rules.target.min} px, padding and a pressable parent counted. Give it more padding or a bigger pressable parent`,
        );
    }

  /* The smallest type, on every page. */
  for (const el of judgedTexts) {
    const size = Number(el.s?.fs) || 0;
    if (!(size > 0 && size < rules.text.min - 0.01) || ICON_FONT.test(firstFamily(el.s?.ff))) continue;
    const rest = rules.sources.small;
    add("small", px(size), el, (n, examples, all) => (n === 1 ? `the words ${named(el)} are set at ${px(size)}: ${rest}` : `${n} texts at ${px(size)} in ${selectorsOf(all)} (${quoted(examples).join(", ")}): ${rest}`));
  }

  /* Body size on a phone or tablet page: the size most of the words are set in, by characters, headings and display sizes left out. */
  if (touch) {
    const bySize = new Map();
    for (const el of texts) {
      const size = Math.round((Number(el.s?.fs) || 0) * 2) / 2;
      if (!(size > 0) || size >= rules.text.displayPx || /^h[1-6]$/.test(el.tag) || ICON_FONT.test(firstFamily(el.s?.ff))) continue;
      const one = bySize.get(size) ?? { chars: 0, els: [] };
      one.chars += el.text.replace(/\s/g, "").length;
      one.els.push(el);
      bySize.set(size, one);
    }
    const [body, most] = [...bySize.entries()].sort((a, b) => b[1].chars - a[1].chars)[0] ?? [];
    if (body !== undefined && body < rules.text.bodyMin - 0.01)
      add("body", "page", null, () => `most of this screen's words are set at ${px(body)} (${most.els.length} texts, e.g. ${quoted(most.els.slice(0, rules.examples ?? 3)).join(", ")}): Impeccable asks at least ${rules.text.bodyMin} px for body content, ${rules.text.bodyIdeal} is ideal; keep smaller sizes for short labels`);
  }

  /* Words cut off by a box that hides what overflows. */
  const hides = (value) => value === "hidden" || value === "clip";
  const scrolls = (value) => value === "auto" || value === "scroll";
  for (const el of judgedTexts) {
    if (!el.textRect || el.scrollX || ICON_FONT.test(firstFamily(el.s?.ff))) continue;
    let clipper = null;
    for (const box of [el, ...ancestors(el)]) {
      if (box.tag === "html" || box.tag === "body") break;
      if (scrolls(box.s?.ox) || scrolls(box.s?.oy)) break;
      if (hides(box.s?.ox) || hides(box.s?.oy)) {
        clipper = box;
        break;
      }
    }
    if (!clipper || !clipper.client) continue;
    const [tx, ty, tw, th] = el.textRect;
    const [cx, cy, cw, ch] = clipper.client;
    /* Words wholly outside the box are hidden on purpose (an inactive slide, a closed drawer), not cut. */
    if (tx >= cx + cw || tx + tw <= cx || ty >= cy + ch || ty + th <= cy) continue;
    const across = hides(clipper.s?.ox) ? Math.max(tx + tw - (cx + cw), cx - tx) : 0;
    const down = hides(clipper.s?.oy) ? Math.max(ty + th - (cy + ch), cy - ty) : 0;
    const chain = [el, ...ancestors(el)].slice(0, [el, ...ancestors(el)].indexOf(clipper) + 1);
    const ellipsis = chain.some((box) => box.s?.to === "ellipsis");
    const clamped = chain.some((box) => box.s?.lc && box.s.lc !== "none");
    const cutAcross = across > rules.clip.slack && !ellipsis ? across : 0;
    const cutDown = down > Math.max(rules.clip.slack, rules.clip.lineShare * (Number(el.s?.fs) || 0)) && !clamped ? down : 0;
    if (cutAcross || cutDown) {
      const by = Math.round(Math.max(cutAcross, cutDown));
      const box = clipper === el ? "their own" : clipper.sel;
      add("clipped", `${el.sel}|${box}`, el, grouped("texts", el, `run up to ${by} px past their box (${box}, which hides what overflows) with no ellipsis. Give them room, let them wrap, or end them with an ellipsis`, `the words ${named(el)} run ${by} px past their box (${box}, which hides what overflows) with no ellipsis. Give them room, let them wrap, or end them with an ellipsis`));
    }
  }

  /* Anything past the screen's edge. */
  const vw = model.viewport?.w ?? 0;
  const paintsBox = (el) => (rgbaOf(el.s?.bg)?.[3] ?? 0) > 0.05 || Number(el.s?.bw) > 0 || el.s?.bgi === true || el.s?.sh === true;
  const paints = (el) => Boolean(el.text) || ["img", "svg", "canvas", "video", "input", "button"].includes(el.tag) || paintsBox(el);
  const wider = Number(model.scrollWidth ?? 0) > vw + rules.wide.slack;
  const outside = els.filter((el) => {
    if (!drawn(el) || el.scrollX || el.tag === "html" || el.tag === "body") return false;
    const right = el.rect[0] + el.rect[2];
    if (!(right > vw + rules.wide.slack && el.rect[0] < vw)) return false;
    if ([...ancestors(el)].some((up) => up.tag !== "html" && up.tag !== "body" && up.s?.ox && up.s.ox !== "visible")) return false;
    return wider || paints(el);
  });
  const outermost = outside.filter((el) => !outside.includes(parent(el)));
  /* Of what reaches past the edge inside the marked part, the outermost of it is named. */
  const outsideJudged = outside.filter(judged);
  const outermostJudged = outsideJudged.filter((el) => !outsideJudged.includes(parent(el)));
  if (wider && outermost.length === 0)
    add("wide", "page", null, () => `the page is ${Math.round(model.scrollWidth)} px wide on a ${vw} px screen. Nothing reaches past the screen's edge unless it scrolls sideways on purpose (data-scroll-x)`);
  for (const el of outermostJudged) {
    const reach = Math.round(el.rect[0] + el.rect[2]);
    const tail = `past its edge${wider ? `, and the page scrolls sideways (${Math.round(model.scrollWidth)} px wide)` : ""}. Fit it to the screen, or mark a row that scrolls sideways on purpose with data-scroll-x`;
    add("wide", `${el.sel}|${reach}`, el, grouped("elements", el, `reach ${reach} px on a ${vw} px screen, ${tail}`, `${named(el)} reaches ${reach} px on a ${vw} px screen, ${tail}`));
  }

  /* Emoji as interface. */
  for (const el of judgedTexts) {
    if (!EMOJI.test(el.text)) continue;
    const short = el.text.replace(/\s/g, "").length <= 4;
    const inControl = isControl(el) || [...ancestors(el)].slice(0, 3).some(isControl);
    if (short || inControl) add("emoji", el.sel, el, grouped("elements", el, "draw emoji as interface. Use the icon set the look names", `${named(el)} draws an emoji as interface. Use the icon set the look names`));
  }

  /* Space taken by a picture, canvas or svg that draws nothing. */
  const big = (el) => el.rect[2] >= rules.empty.min && el.rect[3] >= rules.empty.min;
  for (const el of els) {
    /* A pack icon (`<PackIcon>`, explore-assets.mjs) whose address is not saved draws nothing at any size: its address was built
       in code or not written out, so the look run could not save it. */
    if (el.tag === "svg" && el.svg?.pack && el.svg.empty && judged(el) && drawn(el) && opacityOf(el) > 0.05) {
      add("empty", `pack|${el.svg.pack}`, el, () => `the pack icon ${el.svg.pack} draws nothing: its file is not saved in the project. Write its address out in full in the option file (never built from parts) and run the look again, which saves it`);
      continue;
    }
    if (!judged(el) || !drawn(el) || !big(el) || opacityOf(el) <= 0.05) continue;
    const size = `${Math.round(el.rect[2])} by ${Math.round(el.rect[3])} px`;
    if (el.tag === "img" && (el.img?.broken || el.img?.nosrc))
      add("empty", `${el.sel}|${size}`, el, () => `the picture ${named(el)} takes ${size} and draws nothing (${el.img?.nosrc ? "it names no picture" : "its picture did not load"}). Give it a picture that loads, or take its space away`);
    else if (el.tag === "canvas" && el.canvas?.blank) add("empty", `${el.sel}|${size}`, el, () => `the canvas ${named(el)} takes ${size} and nothing is drawn on it: a chart that did not draw. Make it draw, or take its space away`);
    else if (el.tag === "svg" && el.svg?.empty) add("empty", `${el.sel}|${size}`, el, () => `the svg ${named(el)} takes ${size} and draws nothing. Give it its drawing, or take its space away`);
  }

  /* A whole-screen direction that still draws today's screen: switched on, it did not apply. */
  const same = model.sameAsToday;
  if (same && same.whole && same.todayBlocks >= rules.unapplied.fewest && same.share >= rules.unapplied.share)
    add(
      "unapplied",
      "page",
      null,
      () =>
        `the page still draws today's design with the direction switched on: ${Math.round(same.share * 100)}% of today's screen is drawn unchanged${same.first ? `, from "${same.first}"` : ""}. The direction did not apply: check how it is switched on (the groundwork notes) and that it draws this page`,
    );

  /* Content edges a few pixels apart in one column. */
  for (const one of edgeProblems({ els, vw, rules, ancestors, related, drawn, visuallyHidden, opacityOf, paintsBox, parent, judged }))
    add("edges", one.key, null, () => one.line(named));

  /* Corner radii a pixel apart, and spacing a pixel apart once both values are big enough to be chosen rather than nudged. */
  const notes = [];
  const firstOf = new Map();
  const radiusOf = new Map();
  for (const el of els) {
    if (!judged(el) || !drawn(el) || el.inSvg || !(Number(el.s?.rad) > 0) || !(paintsBox(el) || el.tag === "img")) continue;
    /* A pill or a circle draws the same with any radius past half its side. */
    if (Number(el.s.rad) >= Math.min(el.rect[2], el.rect[3]) / 2 - 0.5) continue;
    const value = Math.round(Number(el.s.rad) * 2) / 2;
    if (!radiusOf.has(value)) radiusOf.set(value, el);
  }
  /* Values a pixel apart chained together (8, 9, 10) are one cause: one line names each value with one element using it. */
  const each = (run, of) => run.map((value) => of(value)).join(", ");
  for (const run of nearRuns([...radiusOf.keys()], rules))
    add("radii", run.join("|"), null, () => `corner radii ${run.map(px).join(", ")} sit a pixel apart (${each(run, (v) => `${px(v)} on ${named(radiusOf.get(v))}`)}): use one value`);
  const small = [];
  for (const el of els) {
    if (!judged(el) || !drawn(el) || el.inSvg || el.tag === "html" || el.tag === "body") continue;
    const sides = ["top", "right", "bottom", "left"];
    const values = [...(el.s?.pad ?? []).map((v, k) => [`padding-${sides[k]}`, v]), ...(el.s?.mar ?? []).map((v, k) => [`margin-${sides[k]}`, v]), ...(el.s?.gap ? [["gap", el.s.gap]] : [])];
    for (const [prop, v] of values) {
      const value = Math.round(Number(v) * 2) / 2;
      if (!Number.isFinite(value) || value < rules.notes.nearFloor || value > rules.near.spacingMax) continue;
      if (!firstOf.has(value)) firstOf.set(value, { el, prop });
    }
  }
  for (const [a, b] of nearPairs([...firstOf.keys()], rules)) if (a < rules.near.spacingFloor) small.push([a, b]);
  for (const run of nearRuns([...firstOf.keys()].filter((v) => v >= rules.near.spacingFloor), rules))
    add("spacing", run.join("|"), null, () => `spacing values ${run.map(px).join(", ")} sit a pixel apart (${each(run, (v) => `${firstOf.get(v).prop} ${px(v)} on ${named(firstOf.get(v).el)}`)}): use one value${run.length > 2 ? " for each step of one spacing scale" : ""} (${rules.sources.spacing})`);
  if (small.length) notes.push(`spacing values a pixel apart: ${small.slice(0, 6).map(([a, b]) => `${a} and ${b}`).join(", ")} px: one spacing scale reads as one design`);

  /* Impeccable's findings, one line per finding and snippet with every place it was found: its "slop" category is a plain note, every
     other category a line of its own rule ("impeccable"), a note too unless the rules refuse it. */
  const findings = new Map();
  for (const one of detected ?? []) {
    const key = `${one.category === "slop" ? "slop" : "fault"}|${one.name}|${one.snippet ?? ""}`;
    if (!findings.has(key)) findings.set(key, { ...one, places: [] });
    findings.get(key).places.push(one.selector ?? "the page");
  }
  for (const [key, one] of findings) {
    const places = [...new Set(one.places)];
    const head = `Impeccable: ${one.name}: ${one.snippet ? `${one.snippet} ` : ""}`;
    if (one.category === "slop") {
      notes.push(`${head}(${places.length > most ? `${places.length} places: ${places.slice(0, most).join(", ")}, ...` : places.join(", ")})`);
      continue;
    }
    const why = String(one.description ?? "").split(/(?<=\.)\s/)[0];
    add("impeccable", key, null, () => `${head}(${places.join(", ")})${why ? `: ${why}` : ""}`);
  }

  /* The other notes. */
  const sizes = [...new Set(texts.map((el) => Math.round((Number(el.s?.fs) || 0) * 2) / 2).filter((one) => one > 0))].sort((a, b) => a - b);
  if (sizes.length > rules.notes.sizes) notes.push(`${sizes.length} type sizes on one screen (${sizes.join(", ")} px): a screen usually reads best with ${rules.notes.sizes} or fewer`);
  const families = [...new Set(texts.map((el) => firstFamily(el.s?.ff)).filter((one) => one && !ICON_FONT.test(one)))];
  if (families.length > rules.notes.families) notes.push(`${families.length} typefaces on one screen (${families.join(", ")}): ${rules.notes.families} or fewer read as one design`);

  /* Grouped: one line per rule and key, in the order first found. */
  const groups = new Map();
  for (const one of found) {
    const group = groups.get(one.key) ?? { rule: one.rule, line: one.line, els: [] };
    if (one.el) group.els.push(one.el);
    groups.set(one.key, group);
  }
  const noted = new Set(rules.noteRules ?? []);
  const refusals = [];
  const counts = {};
  const guided = new Map();
  const guidedLines = [];
  /* Noted groups largest first, so the lines said per screen are the heaviest; refusals keep the order they were found in. */
  const size = (group) => (noted.has(group.rule) ? group.els.length : 0);
  for (const group of [...groups.values()].sort((a, b) => size(b) - size(a))) {
    const n = Math.max(1, group.els.length);
    const seen = new Set();
    const examples = group.els.filter((el) => {
      const words = wordsOf(el) || el.sel;
      if (seen.has(words)) return false;
      seen.add(words);
      return true;
    });
    const line = group.line(n, examples.slice(0, most), group.els);
    if (noted.has(group.rule)) {
      const said = (guided.get(group.rule) ?? 0) + 1;
      guided.set(group.rule, said);
      if (said <= rules.perNote) guidedLines.push(line);
      continue;
    }
    refusals.push({ rule: group.rule, line });
    counts[group.rule] = (counts[group.rule] ?? 0) + 1;
  }
  for (const [rule, said] of guided) if (said > rules.perNote) guidedLines.push(`and ${said - rules.perNote} more of the same kind (${rule})`);
  return { refusals, notes: [...guidedLines, ...notes], counts };
}

/**
 * Content edges that nearly line up, on the left and, separately, on the right: text that begins a line (its glyphs' edge) and
 * painted boxes (their border edge). Elements fixed or sticky to the screen are compared among themselves, apart from the scrolling
 * content. Left out: anything in an svg or canvas, icons and glyph-only words, inline pieces in a line of text, centered text and
 * centered boxes, what sits in a strip that scrolls sideways, bands as wide as the screen, and what is not drawn. Returns
 * `[{ key, line(named) }]`, one per pair of neighboring edge positions `rules.edges.min` to `max` px apart, each position used by
 * `uses` or more elements none of which is the other's ancestor.
 */
export function edgeProblems({ els, vw, rules, ancestors, related, drawn, visuallyHidden, opacityOf, paintsBox, parent, judged = () => true }) {
  const children = new Map();
  for (const el of els) {
    if (el.p < 0) continue;
    const list = children.get(el.p) ?? [];
    list.push(el);
    children.set(el.p, list);
  }
  const overlapsLine = (a, b) => {
    const top = Math.max(a[1], b[1]);
    const bottom = Math.min(a[1] + a[3], b[1] + b[3]);
    return bottom - top > 0.5 * Math.min(a[3], b[3]);
  };
  /* Whether something drawn sits beside `el` on its line, on `side`, at `el`'s level or at a wrapper's that starts where it does. */
  const besideOnLine = (el, edge, side) => {
    for (let box = el; box && box.tag !== "body" && box.tag !== "html"; box = parent(box)) {
      const boxEdge = side === "left" ? box.rect[0] : box.rect[0] + box.rect[2];
      if (box !== el && Math.abs(boxEdge - edge) > 1 && (side === "left" ? boxEdge < edge : boxEdge > edge)) return false;
      for (const sib of children.get(box.p) ?? []) {
        if (sib === box || !drawn(sib) || visuallyHidden(sib) || !overlapsLine(sib.rect, box.rect)) continue;
        if (side === "left" ? sib.rect[0] + sib.rect[2] <= box.rect[0] + 1 : sib.rect[0] >= box.rect[0] + box.rect[2] - 1) return true;
      }
    }
    return false;
  };
  const glyphOnly = (text) => !/[\p{L}\p{N}]/u.test(String(text ?? ""));
  const fixedOf = (el) => [el, ...ancestors(el)].some((one) => one.s?.pos === "fixed" || one.s?.pos === "sticky");
  const sideways = (el) => el.scrollX || [el, ...ancestors(el)].some((one) => one.s?.sxs === true);
  const centeredBox = (el) => {
    const up = parent(el);
    if (!up || up.tag === "html") return false;
    const leftGap = el.rect[0] - up.rect[0];
    const rightGap = up.rect[0] + up.rect[2] - (el.rect[0] + el.rect[2]);
    return Math.abs(leftGap - rightGap) <= 1 && leftGap > Math.max(24, 0.1 * up.rect[2]);
  };
  const marks = [];
  for (const el of els) {
    if (!judged(el) || el.tag === "html" || el.tag === "body" || el.inSvg || ["svg", "canvas", "img", "video", "picture"].includes(el.tag)) continue;
    if (!drawn(el) || visuallyHidden(el) || opacityOf(el) <= 0.05 || sideways(el)) continue;
    const [x, , w, h] = el.rect;
    if (x < -0.5 || x + w > vw + 0.5) continue;
    const group = fixedOf(el) ? "bar" : "flow";
    if (paintsBox(el)) {
      if (w <= rules.edges.icon && h <= rules.edges.icon) continue;
      if (x <= 0.5 && x + w >= vw - 0.5) continue;
      if (centeredBox(el)) continue;
      for (const side of ["left", "right"]) {
        const edge = side === "left" ? x : x + w;
        if (!besideOnLine(el, edge, side)) marks.push({ el, side, group, edge });
      }
      continue;
    }
    if (!el.text || !el.textRect || glyphOnly(el.text) || ICON_FONT.test(firstFamily(el.s?.ff))) continue;
    /* An inline piece of a line of text starts where the sentence puts it; words after a child of their own (a "$" before the
       amount) do not begin the line either. */
    if (el.s?.disp === "inline" && parent(el)?.text) continue;
    if ((children.get(el.i) ?? []).some((child) => drawn(child) && child.rect[0] + child.rect[2] <= el.textRect[0] + 1 && overlapsLine(child.rect, el.textRect))) continue;
    const align = String(el.s?.ta ?? "start");
    if (align === "center" || align === "-webkit-center") continue;
    const right = align === "right" || align === "end";
    const side = right ? "right" : "left";
    const edge = right ? el.textRect[0] + el.textRect[2] : el.textRect[0];
    if (!besideOnLine(el, edge, side)) marks.push({ el, side, group, edge });
  }
  const out = [];
  for (const side of ["left", "right"])
    for (const group of ["flow", "bar"]) {
      const here = marks.filter((one) => one.side === side && one.group === group).sort((a, b) => a.edge - b.edge);
      /* Positions closer than `merge` px are one position. */
      const clusters = [];
      for (const one of here) {
        const last = clusters.at(-1);
        if (last && one.edge - last.start < rules.edges.merge) last.members.push(one);
        else clusters.push({ start: one.edge, members: [one] });
      }
      for (const cluster of clusters) {
        cluster.at = Math.round((cluster.members.reduce((sum, one) => sum + one.edge, 0) / cluster.members.length) * 2) / 2;
        /* An element and its descendant on one edge are one use of it. */
        const own = cluster.members.map((one) => one.el);
        cluster.els = own.filter((el) => !own.some((other) => other !== el && related(other, el) && [...ancestors(el)].includes(other)));
      }
      for (let k = 1; k < clusters.length; k += 1) {
        const [a, b] = [clusters[k - 1], clusters[k]];
        const gap = b.at - a.at;
        if (gap < rules.edges.min || gap > rules.edges.max) continue;
        /* An element with its own part on the other edge is a component's inset (a ring and its label), repeated per copy: left out. */
        const fromA = a.els.filter((el) => !b.els.some((other) => related(el, other)));
        const fromB = b.els.filter((el) => !a.els.some((other) => related(el, other)));
        if (fromA.length < rules.edges.uses || fromB.length < rules.edges.uses) continue;
        const most = rules.examples ?? 3;
        out.push({
          key: `${side}|${group}|${a.at}|${b.at}`,
          line: (named) =>
            `${side} edges at ${a.at} and ${b.at} px${group === "bar" ? " in the bars fixed to the screen" : ""}: ${fromA.length} at ${a.at} (${fromA.slice(0, most).map(named).join(", ")}) and ${fromB.length} at ${b.at} (${fromB.slice(0, most).map(named).join(", ")}): put them on one line or clearly apart (${rules.sources.edges})`,
        });
      }
    }
  return out;
}

/** Runs of distinct values each at most `rules.near.px` from the next (8, 9, 10), two values or more, from half-pixel values. */
export function nearRuns(values, rules = RULES) {
  const runs = [];
  for (const [a, b] of nearPairs(values, rules)) {
    const last = runs.at(-1);
    if (last && last.at(-1) === a) last.push(b);
    else runs.push([a, b]);
  }
  return runs;
}

/** Pairs of distinct values at most `rules.near.px` apart, from values already rounded to half pixels. */
export function nearPairs(values, rules = RULES) {
  const distinct = [...new Set(values)].filter((one) => one >= rules.notes.nearFloor).sort((a, b) => a - b);
  const pairs = [];
  for (let k = 1; k < distinct.length; k += 1) if (distinct[k] - distinct[k - 1] <= rules.near.px) pairs.push([distinct[k - 1], distinct[k]]);
  return pairs;
}

/** Whether rectangle `a` holds rectangle `b`, a pixel's slack allowed. */
const contains = (a, b) => a[0] <= b[0] + 1 && a[1] <= b[1] + 1 && a[0] + a[2] >= b[0] + b[2] - 1 && a[1] + a[3] >= b[1] + b[3] - 1;

/**
 * How an element's words stand against what is behind them: `{ ratio, need, large, color, ground }`, judged against the page's own
 * pixels when they were read (`pixelGround`, every color covering `groundShare` of the box, the worst counted), else against the
 * colors of the elements around it; null when neither can tell. `opacity` is the element's own opacity times its ancestors'.
 */
export function contrastOf(el, { ancestors, opacity = 1, rules = RULES }) {
  const fg = rgbaOf(el.s?.color);
  if (!fg) return null;
  const size = Number(el.s?.fs) || 0;
  const large = size >= rules.contrast.largePx - 0.01 || (size >= rules.contrast.largeBoldPx - 0.01 && Number(el.s?.fw) >= rules.contrast.boldWeight);
  const small = !large && size < rules.contrast.normalPx - 0.01;
  const need = large ? rules.contrast.large : small ? rules.contrast.small : rules.contrast.normal;
  let grounds;
  if (Array.isArray(el.pixelGround) && el.pixelGround.length) {
    grounds = el.pixelGround.filter((one) => one.share >= rules.contrast.groundShare).map((one) => [...one.color.slice(0, 3), 1]);
    if (grounds.length === 0) grounds = [[...el.pixelGround[0].color.slice(0, 3), 1]];
  } else {
    const known = groundOf(el, ancestors);
    if (!known) return null;
    grounds = [known];
  }
  let worst = null;
  for (const ground of grounds) {
    const color = over([fg[0], fg[1], fg[2], fg[3] * opacity], ground);
    const ratio = contrastRatio(color, ground);
    if (!worst || ratio < worst.ratio) worst = { ratio, need, large, small, color, ground };
  }
  return worst;
}

/**
 * The color behind an element's words from the elements around it: its own fill and its ancestors', laid over each other up to
 * the first opaque one, on white. Null when a picture or a gradient is among them, or nothing opaque is found before the page:
 * then only the page's pixels can tell.
 */
export function groundOf(el, ancestors) {
  const layers = [];
  for (const box of [el, ...ancestors(el)]) {
    if (box.s?.bgi === true) return null;
    const fill = rgbaOf(box.s?.bg);
    /* A fill in a color that cannot be read leaves the ground unknown. */
    if (!fill && box.s?.bg) return null;
    if (fill && fill[3] > 0) {
      layers.push(fill);
      if (fill[3] >= 1) break;
    }
  }
  let ground = [255, 255, 255, 1];
  for (const layer of layers.reverse()) ground = over(layer, ground);
  return ground;
}

/**
 * Whether an element is judged by the per-element rules: inside the part of the page an option redesigned when the page marks one
 * (`data-explore-state`, read by `COLLECT` as `inOption`, the same mark visual-world.mjs reads as its region), else anywhere on the
 * page. The app's own parts around a marked option are not the option's to fix. `model.marked` says the page carries the mark; a
 * page read before it was recorded counts as marked when any element is inside it.
 */
export function judgedOf(model) {
  const marked = model?.marked ?? (model?.els ?? []).some((el) => el.inOption);
  return marked ? (el) => Boolean(el?.inOption) : () => true;
}

/** Pairs of distinct values that sit a pixel apart (or within `nearShare` of each other, past 24 px), each pair once. */
export function nearDuplicates(values, rules = RULES) {
  const distinct = [...new Set(values.filter((one) => Number.isFinite(one) && one >= rules.notes.nearFloor).map((one) => Math.round(one * 2) / 2))].sort((a, b) => a - b);
  const pairs = [];
  for (let k = 1; k < distinct.length; k += 1) {
    const [a, b] = [distinct[k - 1], distinct[k]];
    if (b - a <= rules.notes.nearPx || (b > 24 && (b - a) / b <= rules.notes.nearShare)) pairs.push([a, b]);
  }
  return pairs;
}

/* ------------------------------------------------------------------ reading the page */

/**
 * Run in the page: every element of the body read into plain data (see `craftProblems`), each tagged with `data-craft-i` so the
 * DevTools snapshot can say which ones the page listens to clicks on. Returns `{ viewport, scrollWidth, marked, els }`, `marked`
 * when the page carries an option's mark (`data-explore-state`), each element's `inOption` saying it is inside it.
 */
export function COLLECT() {
  const EMPTY_SVG_TAGS = new Set(["defs", "title", "desc", "style", "script", "metadata", "lineargradient", "radialgradient", "clippath", "mask", "pattern", "filter", "symbol"]);
  const sx = window.scrollX;
  const sy = window.scrollY;
  const rectOf = (r) => [r.left + sx, r.top + sy, r.width, r.height];
  const squeeze = (text) => String(text ?? "").replace(/\s+/g, " ").trim();
  const shortSel = (el) => {
    let sel = el.tagName.toLowerCase();
    if (el.id && /^[A-Za-z][\w-]*$/.test(el.id)) return `${sel}#${el.id}`;
    const classes = typeof el.className === "string" ? el.className.split(/\s+/).filter((one) => /^[A-Za-z_-][\w-]*$/.test(one)).slice(0, 2) : [];
    if (classes.length) sel += `.${classes.join(".")}`;
    return sel;
  };
  const els = [];
  const index = new Map();
  const all = [document.documentElement, ...document.body.querySelectorAll("*")];
  /* Covered: inert, outside an open modal, or, inside the window, drawn under another element (a sheet's dim layer, a dialog). */
  const modals = [...document.querySelectorAll('dialog[open], [aria-modal="true"]')].filter((one) => one.getClientRects().length > 0);
  const coveredOf = (el, r) => {
    if (el.closest("[inert]")) return true;
    if (modals.length && !modals.some((one) => one.contains(el))) return true;
    const x = r.left + r.width / 2;
    const y = r.top + r.height / 2;
    if (x < 0 || y < 0 || x >= window.innerWidth || y >= window.innerHeight) return false;
    const top = document.elementFromPoint(x, y);
    return Boolean(top) && top !== el && !el.contains(top) && !top.contains(el);
  };
  all.splice(1, 0, document.body);
  for (const el of all) {
    const cs = getComputedStyle(el);
    if (cs.display === "none") continue;
    if (el.parentElement && !index.has(el.parentElement) && el !== document.body) continue;
    const i = els.length;
    index.set(el, i);
    el.setAttribute("data-craft-i", String(i));
    const r = el.getBoundingClientRect();
    const textNodes = [...el.childNodes].filter((one) => one.nodeType === 3 && one.nodeValue.trim());
    let textRect = null;
    if (textNodes.length) {
      const range = document.createRange();
      let box = null;
      for (const node of textNodes) {
        range.selectNodeContents(node);
        for (const one of range.getClientRects()) {
          if (one.width === 0 && one.height === 0) continue;
          box = box ? { l: Math.min(box.l, one.left), t: Math.min(box.t, one.top), r: Math.max(box.r, one.right), b: Math.max(box.b, one.bottom) } : { l: one.left, t: one.top, r: one.right, b: one.bottom };
        }
      }
      if (box) textRect = [box.l + sx, box.t + sy, box.r - box.l, box.b - box.t];
    }
    const px = (value) => Number.parseFloat(value) || 0;
    const record = {
      i,
      p: el === document.documentElement ? -1 : (index.get(el.parentElement) ?? -1),
      tag: el.tagName.toLowerCase(),
      sel: shortSel(el),
      text: squeeze(textNodes.map((one) => one.nodeValue).join(" ")) || (el.tagName === "INPUT" && !["checkbox", "radio", "range", "color", "file", "hidden"].includes(el.type) ? squeeze(el.value) : ""),
      label: squeeze(el.getAttribute("aria-label") || el.getAttribute("title") || el.getAttribute("alt") || (el.tagName === "INPUT" ? el.placeholder : "") || ""),
      rect: rectOf(r),
      client: [r.left + sx + el.clientLeft, r.top + sy + el.clientTop, el.clientWidth, el.clientHeight],
      textRect,
      s: {
        fs: px(cs.fontSize),
        fw: Number(cs.fontWeight) || 400,
        ff: cs.fontFamily,
        color: cs.color,
        bg: cs.backgroundColor,
        bgi: cs.backgroundImage !== "none",
        bgg: /gradient\(/.test(cs.backgroundImage) ? cs.backgroundImage.slice(0, 400) : undefined,
        btc: cs.backgroundClip === "text" || cs.webkitBackgroundClip === "text" || undefined,
        tfc: cs.webkitTextFillColor || undefined,
        op: Number(cs.opacity),
        vis: cs.visibility,
        ox: cs.overflowX,
        oy: cs.overflowY,
        to: cs.textOverflow,
        lc: cs.webkitLineClamp || cs.getPropertyValue("-webkit-line-clamp") || "none",
        rad: String(cs.borderTopLeftRadius).includes("%") ? 0 : px(cs.borderTopLeftRadius),
        ta: cs.textAlign,
        pos: cs.position,
        disp: cs.display,
        sxs: (cs.overflowX === "auto" || cs.overflowX === "scroll") && el.scrollWidth > el.clientWidth + 1,
        bw: px(cs.borderTopWidth) + px(cs.borderRightWidth) + px(cs.borderBottomWidth) + px(cs.borderLeftWidth),
        bc: cs.borderTopWidth !== "0px" ? cs.borderTopColor : cs.borderBottomWidth !== "0px" ? cs.borderBottomColor : cs.borderLeftColor,
        sh: cs.boxShadow !== "none",
        clip: (cs.clip && cs.clip !== "auto") || /inset\(50%|rect\(0/.test(cs.clipPath || ""),
        pad: [cs.paddingTop, cs.paddingRight, cs.paddingBottom, cs.paddingLeft].map(px),
        mar: [cs.marginTop, cs.marginRight, cs.marginBottom, cs.marginLeft].map(px),
        gap: px(cs.rowGap) || px(cs.columnGap) || 0,
      },
      a: {
        href: el.getAttribute("href") ?? undefined,
        type: el.tagName === "INPUT" ? el.type : undefined,
        role: el.getAttribute("role") ?? undefined,
        tabindex: el.getAttribute("tabindex") ?? undefined,
        disabled: el.disabled === true || el.getAttribute("aria-disabled") === "true" || undefined,
      },
      scrollX: Boolean(el.closest("[data-scroll-x]")),
      cov: (textNodes.length > 0 || ["svg", "img", "input", "textarea"].includes(el.tagName.toLowerCase())) && r.width > 0 && r.height > 0 ? coveredOf(el, textRect ? { left: textRect[0] - sx, top: textRect[1] - sy, width: textRect[2], height: textRect[3] } : r) || undefined : undefined,
      inOption: Boolean(el.closest("[data-explore-state]")),
      inSvg: el instanceof SVGElement && el.tagName.toLowerCase() !== "svg",
    };
    if ((el.tagName === "INPUT" || el.tagName === "TEXTAREA") && !el.value && el.placeholder) record.ph = { text: squeeze(el.placeholder), color: getComputedStyle(el, "::placeholder").color };
    if (el.tagName === "IMG") record.img = { broken: el.complete && el.naturalWidth === 0 && Boolean(el.getAttribute("src")), nosrc: !el.getAttribute("src") && !el.currentSrc };
    if (el.tagName === "CANVAS" && el.width > 0 && el.height > 0) {
      try {
        const draw = el.getContext("2d");
        if (draw) {
          const data = draw.getImageData(0, 0, el.width, el.height).data;
          let painted = false;
          for (let k = 3; k < data.length; k += 4 * 7)
            if (data[k] !== 0) {
              painted = true;
              break;
            }
          record.canvas = { blank: !painted };
        }
      } catch {
        /* A canvas another host drew on, or one drawn with WebGL: not judged. */
      }
    }
    if (el.tagName.toLowerCase() === "svg") {
      let empty = true;
      try {
        const box = el.getBBox();
        empty = !(box.width > 0 || box.height > 0);
      } catch {
        empty = false;
      }
      if (empty) empty = ![...el.querySelectorAll("*")].some((one) => !EMPTY_SVG_TAGS.has(one.tagName.toLowerCase()) && (one.getBoundingClientRect().width > 0 || one.tagName.toLowerCase() === "use" || one.tagName.toLowerCase() === "image"));
      record.svg = { empty, pack: el.getAttribute("data-pack-icon") };
    }
    els.push(record);
  }
  return { viewport: { w: window.innerWidth, h: window.innerHeight }, scrollWidth: document.documentElement.scrollWidth, marked: Boolean(document.querySelector("[data-explore-state]")), els };
}

/** The elements whose words are judged on the page's own pixels: those the colors around them fail, or cannot settle. */
export function pixelSuspects(model, rules = RULES) {
  const byIndex = new Map(model.els.map((el) => [el.i, el]));
  const ancestors = function* (el) {
    for (let up = byIndex.get(el.p); up; up = byIndex.get(up.p)) yield up;
  };
  const out = [];
  const judged = judgedOf(model);
  for (const el of model.els) {
    if (!judged(el) || !el.text || el.inSvg || !el.textRect || el.textRect[2] < 2 || el.textRect[3] < 2) continue;
    let opacity = Number(el.s?.op ?? 1);
    for (const up of ancestors(el)) opacity *= Number(up.s?.op ?? 1);
    if (opacity <= 0.05) continue;
    const verdict = contrastOf(el, { ancestors, opacity, rules });
    if (!verdict || verdict.ratio < verdict.need) out.push(el.i);
  }
  return out.slice(0, rules.contrast.pixelChecks);
}

/**
 * The page measured: `COLLECT` in the page; the elements it listens to clicks on, from the DevTools snapshot; and, for the words
 * the colors around them do not settle, what is painted behind them read from the page's pixels with those words hidden.
 */
export async function measurePage(page, rules = RULES, { icons = false } = {}) {
  const { decodePng } = await import("./device-look.mjs");
  const model = await page.evaluate(COLLECT);
  try {
    const cdp = await page.context().newCDPSession(page);
    try {
      const snap = await cdp.send("DOMSnapshot.captureSnapshot", { computedStyles: [] });
      const nodes = snap.documents[0].nodes;
      const strings = snap.strings;
      for (const at of nodes.isClickable?.index ?? []) {
        const pairs = nodes.attributes?.[at] ?? [];
        for (let k = 0; k + 1 < pairs.length; k += 2)
          if (strings[pairs[k]] === "data-craft-i") {
            const el = model.els[Number(strings[pairs[k + 1]])];
            if (el) el.clickable = true;
          }
      }
    } finally {
      await cdp.detach().catch(() => undefined);
    }
  } catch {
    /* No snapshot: only the page's own controls count as pressable. */
  }
  for (const i of pixelSuspects(model, rules)) {
    const clip = await page
      .evaluate((at) => {
        const el = document.querySelector(`[data-craft-i="${at}"]`);
        if (!el) return null;
        el.scrollIntoView({ block: "center", inline: "nearest" });
        const range = document.createRange();
        let box = null;
        for (const node of el.childNodes) {
          if (node.nodeType !== 3 || !node.nodeValue.trim()) continue;
          range.selectNodeContents(node);
          for (const one of range.getClientRects()) box = box ? { l: Math.min(box.l, one.left), t: Math.min(box.t, one.top), r: Math.max(box.r, one.right), b: Math.max(box.b, one.bottom) } : { l: one.left, t: one.top, r: one.right, b: one.bottom };
        }
        if (!box) return null;
        el.setAttribute("data-craft-was", el.getAttribute("style") ?? "");
        el.style.setProperty("color", "transparent", "important");
        el.style.setProperty("text-shadow", "none", "important");
        el.style.setProperty("-webkit-text-fill-color", "transparent", "important");
        const x = Math.max(0, Math.floor(box.l));
        const y = Math.max(0, Math.floor(box.t));
        return { x, y, width: Math.max(1, Math.min(Math.ceil(box.r) - x, window.innerWidth - x)), height: Math.max(1, Math.min(Math.ceil(box.b) - y, window.innerHeight - y)) };
      }, i)
      .catch(() => null);
    if (!clip) continue;
    const shot = await page.screenshot({ clip, animations: "disabled", scale: "css" }).catch(() => null);
    await page
      .evaluate((at) => {
        const el = document.querySelector(`[data-craft-i="${at}"]`);
        if (!el) return;
        const was = el.getAttribute("data-craft-was");
        if (was) el.setAttribute("style", was);
        else el.removeAttribute("style");
        el.removeAttribute("data-craft-was");
      }, i)
      .catch(() => undefined);
    if (!shot) continue;
    try {
      model.els[i].pixelGround = dominantColors(decodePng(shot)).slice(0, 4);
    } catch {
      /* A picture that cannot be read leaves the words to the colors around them. */
    }
  }
  /* Icons that carry meaning, for the quality check: the colors their box is painted in, read from the page's pixels. */
  if (icons) {
    const { ICON_SUSPECTS, QUALITY } = await import("./option-quality.mjs");
    const found = (await page.evaluate(ICON_SUSPECTS, QUALITY.icon.maxPx).catch(() => [])).slice(0, QUALITY.icon.most);
    for (const i of found) {
      const clip = await page
        .evaluate((at) => {
          const el = document.querySelector(`[data-craft-i="${at}"]`);
          if (!el) return null;
          el.scrollIntoView({ block: "center", inline: "nearest" });
          const r = el.getBoundingClientRect();
          const x = Math.max(0, Math.floor(r.left));
          const y = Math.max(0, Math.floor(r.top));
          return { x, y, width: Math.max(1, Math.min(Math.ceil(r.right) - x, window.innerWidth - x)), height: Math.max(1, Math.min(Math.ceil(r.bottom) - y, window.innerHeight - y)) };
        }, i)
        .catch(() => null);
      if (!clip) continue;
      const shot = await page.screenshot({ clip, animations: "disabled", scale: "css" }).catch(() => null);
      if (!shot) continue;
      try {
        model.els[i].iconPixels = dominantColors(decodePng(shot)).slice(0, 12);
      } catch {
        /* A picture that cannot be read leaves the icon unjudged. */
      }
    }
  }
  await page.evaluate(() => window.scrollTo(0, 0)).catch(() => undefined);
  await page.evaluate(() => document.querySelectorAll("[data-craft-i]").forEach((el) => el.removeAttribute("data-craft-i"))).catch(() => undefined);
  return model;
}

/* ------------------------------------------------------------------ Impeccable's detector, and the pictures */

/** Impeccable's executable: the project's own install first, then the person's. Null when it is not installed. */
export function impeccableOf(root, home = homedir()) {
  const tries = [root ? path.join(root, ".claude", "skills", "impeccable", "scripts", "impeccable") : null, path.join(home, ".claude", "skills", "impeccable", "scripts", "impeccable")].filter(Boolean);
  return (
    tries.find((file) => {
      try {
        accessSync(file, constants.X_OK);
        return true;
      } catch {
        return false;
      }
    }) ?? null
  );
}

/** A free local port for the browser's DevTools. */
const freePort = () =>
  new Promise((done, fail) => {
    const server = createServer();
    server.unref();
    server.on("error", fail);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => done(port));
    });
  });

/**
 * Impeccable's detector on the page the browser at `port` shows, scanned as shown (it neither navigates nor resizes): `{ findings }`
 * or `{ problem }`, never thrown. The detector exits 2 when it finds something, so its exit code says nothing here; its JSON does.
 * It runs in the project's folder with the project's own Impeccable settings (`.impeccable/config.json`), so a value the project
 * settled there (`detector.ignoreValues`) is not found again.
 */
export function runDetector(bin, { port, target = null, cwd = process.cwd(), timeoutMs = RULES.impeccable.timeoutMs }) {
  return new Promise((done) => {
    const args = ["detect", "--cdp", String(port), "--json", "--no-advisory", ...(target ? ["--target", target] : [])];
    execFile(bin, args, { cwd, encoding: "utf8", timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (error?.killed) return done({ problem: `it did not finish within ${Math.round(timeoutMs / 1000)} s` });
      try {
        const parsed = JSON.parse(String(stdout ?? "").trim() || "null");
        if (Array.isArray(parsed)) return done({ findings: parsed });
      } catch {
        /* Not a findings list: said below. */
      }
      done({ problem: String(stderr || error?.message || "it gave no findings list").trim().split("\n").at(-1) });
    });
  });
}

/**
 * A frame's two pictures into `dir`: `<page>.png`, the first screenful at the frame's viewport, and `<page>-full.png`, the whole
 * page with the window grown to its height (the page's own, or its main scroller's), so bars fixed to the screen sit at the bottom.
 * Taken after the page is measured: growing the window changes what the measures would read.
 */
export async function shootFrame(page, frame, dir, rules = RULES) {
  const size = frame.viewport ?? { w: 1440, h: 900 };
  const name = frame.page ?? frame.id;
  mkdirSync(dir, { recursive: true });
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: path.join(dir, `${name}.png`), animations: "disabled" });
  const height = await page.evaluate(() => {
    const own = Math.max(document.documentElement.scrollHeight, document.body?.scrollHeight ?? 0);
    let inner = 0;
    for (const el of document.querySelectorAll("body *")) {
      const cs = getComputedStyle(el);
      if ((cs.overflowY === "auto" || cs.overflowY === "scroll") && el.scrollHeight > el.clientHeight + 1 && el.clientWidth >= window.innerWidth / 2) inner = Math.max(inner, el.scrollHeight - el.clientHeight);
    }
    return Math.max(own, window.innerHeight + inner);
  });
  const tall = Math.min(rules.shots.maxHeight, Math.ceil(height));
  if (tall > size.h) {
    await page.setViewportSize({ width: size.w, height: tall });
    /* Charts redraw on a resize: two frames, then time for what they animate. */
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))).catch(() => undefined);
    await page.waitForTimeout(rules.shots.settleMs);
  }
  await page.screenshot({ path: path.join(dir, `${name}-full.png`), animations: "disabled" });
  return [`${name}.png`, `${name}-full.png`];
}

/* ------------------------------------------------------------------ opening frames as the capture does */

/**
 * Run in the page: the first line of a framework dev server's error overlay when one is open (Next's error dialog in its
 * `nextjs-portal`, Vite's `vite-error-overlay`), else null. Next's portal is always there for its dev badge, so only its dialog counts.
 */
export const FRAMEWORK_ERROR = () => {
  const firstLine = (text) => {
    const lines = String(text ?? "").split("\n").map((one) => one.trim()).filter(Boolean);
    /* The message itself before a heading such as "Build Error". */
    const message = lines.find((one) => /not found|failed|cannot|can't|unexpected|is not|error:/i.test(one));
    return (message ?? lines.find((one) => /error/i.test(one)) ?? lines[0] ?? "an error").slice(0, 200);
  };
  for (const portal of document.querySelectorAll("nextjs-portal")) {
    const dialog = portal.shadowRoot?.querySelector("[data-nextjs-dialog], [data-nextjs-error-overlay]");
    if (dialog) return firstLine(dialog.innerText);
  }
  const vite = document.querySelector("vite-error-overlay");
  if (vite) return firstLine(vite.shadowRoot?.querySelector(".message")?.innerText ?? vite.shadowRoot?.textContent);
  return null;
};

/** Whether a frame is judged as a phone or tablet page: its device, or a narrow page when it names none. */
export const touchFrame = (frame, rules = RULES) => (frame.device === "phone" || frame.device === "tablet" ? true : frame.device === "desktop" ? false : (frame.viewport?.w ?? 1440) <= rules.touchWidth);

/**
 * Each frame opened in a context of its own (its size and touch, the project's saved session, storage and clock, the dismissals'
 * seeds, the canvas runtime when the frame is drawn by it), its address loaded and its steps done, the look switched on when the
 * frame names one, then measured, then scanned by Impeccable's detector when it is installed (`impeccable`: its executable, false
 * for none, left out to look for it), then photographed into `shots` when given. `files`: true reads the app's own origin from its
 * served folder on disk (`serveFromFiles` in platforms/web-plain.mjs), false loads it from the address, left out to do so for a
 * plain app (`plainApp`) when `root` is given. `todayCache`: a folder that keeps today's screen as measured, by its address, steps,
 * size and device, so the runs that share one finished base open each of today's screens once (`todayCacheDir`). Returns
 * `{ [id]: { refusals, notes, counts } | { problem } }`.
 */
export async function checkFrames({ base, frames, settings = {}, root = null, canvasDir = null, slug = null, runtime = null, impeccable, shots = null, files, todayCache = null, quality = false }) {
  const floor = quality ? await import("./option-quality.mjs") : null;
  const fromFiles = files ?? (root ? await plainApp(root) : false);
  const { serveFromFiles } = fromFiles ? await import("./platforms/web-plain.mjs") : {};
  /* `runtime: true` asks for the canvas runtime the project's frames are drawn with, bundled here. */
  if (runtime === true) runtime = root && canvasDir && slug ? await runtimeOf({ root, canvasDir, slug }) : null;
  const { pageBrowser, pageEngine } = await import("./page-engine.mjs");
  const engine = pageEngine(root, settings);
  const { launchBrowser, openContext, seedDismissals, loadDismissals } = await import("./browser-guards.mjs");
  const { frameClock, frameStorage, touchContext, touchOf, runtimeScript } = await import("./runtime-bundle.mjs");
  const { parseClock } = await import("./runtime/canvas-runtime.js");
  const { runSteps } = await import("./steps.mjs");
  const { closeBrowser } = await import("./browser-lifecycle.mjs");
  const { sameness } = await import("./sameness.mjs");
  const { trackRequests } = await import("./network.mjs");
  const { waitForData, todayPart } = await import("./visual-world.mjs");
  /* The guards read the project's own lists, as every capture does (`loadSettings`): an app that checks its saved session with a
     POST it lists in `allowWrites` otherwise shows its login page here and nowhere else. */
  {
    const { allowWrites, allowReads } = await import("./network.mjs");
    if (Array.isArray(settings.allowWrites)) allowWrites(settings.allowWrites);
    if (settings.appUrl || settings.allowReads) allowReads({ apps: [settings.appUrl, ...Object.values(settings.apps ?? {})].filter(Boolean), hosts: settings.allowReads ?? [] });
  }
  const dismissals = canvasDir && slug ? loadDismissals(canvasDir, slug, "craft-check") : { seeds: {}, clicks: [] };
  /* Impeccable's detector reads the page through Chromium's DevTools port, which Safari's engine (a Tauri app) does not have. */
  const detector = impeccable === false || engine === "webkit" || frames.every(isTodayFrame) ? null : (impeccable ?? impeccableOf(root));
  const port = detector ? await freePort() : null;
  const browser = await launchBrowser(await pageBrowser(root, settings), { who: "craft-check", storageState: settings.storageState, camera: false, extraArgs: port ? [`--remote-debugging-port=${port}`] : [] });
  /* One page of a frame in a context of its own, its address loaded and its steps done; `look` switched on when named. Returns
     `{ page, context }` or `{ problem }` (the context closed). */
  const open = async (frame, { route, look }) => {
    const size = frame.viewport ?? { w: 1440, h: 900 };
    const touch = touchOf(frame, settings);
    let storage = null;
    try {
      storage = root ? frameStorage(frame, settings, root) : null;
    } catch {
      storage = null;
    }
    const context = await openContext(browser, { viewport: { width: size.w, height: size.h }, ...(touch ? touchContext(touch) : {}) }, { who: "craft-check", storageState: settings.storageState, origin: base, camera: false });
    try {
      if (fromFiles) await serveFromFiles(context, { root, origin: base });
      const clock = frameClock(frame, settings);
      if (clock !== null && !Number.isNaN(parseClock(clock))) await context.clock.install({ time: parseClock(clock) });
      await context.addInitScript(() => {
        window.__designCanvasCapture = true;
      });
      /* As the capture opens a page: `navigator.webdriver` reads false, so an app that treats automated browsers differently (a
         phone-only notice, a bot check) draws here what the canvas's photograph shows. */
      await context.addInitScript(() => {
        Object.defineProperty(Navigator.prototype, "webdriver", { get: () => false, configurable: true });
      });
      if (storage?.local && Object.keys(storage.local).length)
        await context.addInitScript((values) => {
          try {
            for (const [key, value] of Object.entries(values)) if (window.localStorage.getItem(key) === null) window.localStorage.setItem(key, value);
          } catch {
            /* no storage */
          }
        }, storage.local);
      await seedDismissals(context, dismissals.seeds ?? {});
      if (runtime) await context.addInitScript({ content: runtimeScript(runtime, { storage: { session: storage?.session ?? {} } }) });
      const page = await context.newPage();
      const tracker = trackRequests(page);
      await page.goto(new URL(route, base).href, { waitUntil: "load", timeout: 30_000 });
      /* A step that met its control only by the start of the control's name says which control, in the frame's lines. */
      const stepNotes = [];
      if (frame.steps?.length) await runSteps(page, frame.steps, { dismissals, onNote: (line) => stepNotes.push(line) });
      if (frame.mark && route === frame.route) await page.waitForSelector(`[data-explore-state^="${frame.mark}"]`, { timeout: 15_000 }).catch(() => undefined);
      if (look) {
        const said = await page
          .evaluate((name) => {
            const app = window.__canvasApp;
            if (!app || typeof app.look !== "function") return "none";
            app.look(name);
            return "ok";
          }, look)
          .catch((error) => `threw: ${String(error?.message ?? error).split("\n")[0]}`);
        if (said !== "ok") {
          await context.close().catch(() => undefined);
          return {
            problem:
              said === "none"
                ? `the app has no look switch (window.__canvasApp.look), so the look "${look}" cannot be switched on: give the app one, as the groundwork notes say`
                : `the app's look switch ${said} on the look "${look}"`,
          };
        }
        await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))).catch(() => undefined);
      }
      /* The page's data, as the capture waits for it (visual-world.mjs `waitForData`): its requests quiet, no loading mark, and its
         charts drawn with data, so a slow machine is waited for and a chart is never judged before its data came. */
      await waitForData(page, { tracker, ready: async () => (await measureCharts(page, RULES)).every((one) => one.data) });
      await page.evaluate(() => document.fonts?.ready).catch(() => undefined);
      await page.waitForTimeout(300);
      /* A dev server's error overlay (a build or runtime error) is not the screen: measured, it would pass as one. */
      const overlay = await page.evaluate(FRAMEWORK_ERROR).catch(() => null);
      if (overlay) {
        await context.close().catch(() => undefined);
        return { problem: `the page shows the dev server's error overlay, not the screen: ${overlay}` };
      }
      return { page, context, stepNotes };
    } catch (error) {
      await context.close().catch(() => undefined);
      return { problem: String(error?.message ?? error).split("\n")[0] };
    }
  };
  const out = {};
  try {
    for (const frame of frames) {
      const opened = await open(frame, { route: frame.route, look: frame.look });
      if (opened.problem) {
        out[frame.id] = { problem: opened.problem };
        continue;
      }
      /* Today's app is the baseline beside the options: photographed only, its craft never judged. */
      if (isTodayFrame(frame)) {
        try {
          if (shots) await shootFrame(opened.page, frame, shots);
          out[frame.id] = { today: true, refusals: [], notes: [], counts: {}, steps: opened.stepNotes };
        } catch (error) {
          out[frame.id] = { problem: `the pictures of this page could not be saved: ${String(error?.message ?? error).split("\n")[0]}` };
        } finally {
          await opened.context.close().catch(() => undefined);
        }
        continue;
      }
      try {
        const model = await measurePage(opened.page, RULES, { icons: Boolean(floor) });
        const said = [];
        let detected = null;
        if (detector) {
          /* One page is open while it scans; its address picks it among the browser's pages all the same. */
          const ran = await runDetector(detector, { port, target: opened.page.url(), cwd: root ?? process.cwd() });
          if (ran.findings) detected = ran.findings;
          else said.push(`Impeccable's detector did not run on this page: ${ran.problem}`);
        }
        if (shots) await shootFrame(opened.page, frame, shots).catch((error) => said.push(`the pictures of this page could not be saved: ${String(error?.message ?? error).split("\n")[0]}`));
        let todayFound = [];
        /* Today's screen the same way, the direction left off: a whole-screen direction drawing it unchanged did not apply. */
        const todayRoute = todayRouteOf(frame.route);
        if (frame.today !== false && (frame.look || todayRoute !== frame.route)) {
          const kept = todayCache ? path.join(todayCache, `${todayKey(base, frame, todayRoute, settings)}.json`) : null;
          let todayModel = kept ? readJsonFile(kept) : null;
          /* A kept measure from before today's actions and charts were measured is measured again. */
          if (!todayModel || !Array.isArray(todayModel.actions) || !Array.isArray(todayModel.charts)) {
            todayModel = null;
            const today = await open(frame, { route: todayRoute, look: null });
            if (!today.problem) {
              try {
                todayModel = await today.page.evaluate(COLLECT);
                todayModel.actions = await today.page.evaluate(ACTIONS, false);
                todayModel.charts = await measureCharts(today.page);
                if (kept) writeJsonFile(kept, todayModel);
              } finally {
                await today.context.close().catch(() => undefined);
              }
            }
          }
          if (todayModel) model.sameAsToday = sameAsToday(model, todayModel, { whole: Boolean(frame.look) || optionCovers(model) >= RULES.unapplied.whole, sameness, todayPart });
          /* A direction's page against today's: the actions it no longer offers and its charts drawn with no data. */
          if (todayModel && typeof frame.plan === "string") {
            const option = {
              controls: await opened.page.evaluate(ACTIONS, true),
              words: await opened.page.evaluate(() => (document.body?.innerText ?? "").split("\n").map((line) => line.replace(/\s+/g, " ").trim()).filter(Boolean)),
              charts: await measureCharts(opened.page),
            };
            todayFound = againstToday({ option, today: todayModel, plan: frame.plan });
          }
        }
        if (floor) {
          /* The quality floor: its refusals join the craft check's, and Impeccable's findings that measure the same faults with them. */
          const split = floor.splitDetected(detected);
          const failed = floor.qualityProblems(model, { references: floor.referencesOf({ canvasDir, slug, frameId: frame.id }), detected: split.refused });
          const { contrast } = floor.QUALITY;
          out[frame.id] = craftProblems(model, { touch: touchFrame(frame), detected: detected ? split.rest : null, refusedBelow: contrast });
          for (const one of failed) {
            out[frame.id].refusals.push({ rule: `quality-${one.rule}`, line: one.line });
            out[frame.id].counts[`quality-${one.rule}`] = (out[frame.id].counts[`quality-${one.rule}`] ?? 0) + 1;
          }
        } else out[frame.id] = craftProblems(model, { touch: touchFrame(frame), detected });
        for (const one of todayFound) {
          out[frame.id].refusals.push(one);
          out[frame.id].counts[one.rule] = (out[frame.id].counts[one.rule] ?? 0) + 1;
        }
        out[frame.id].notes.push(...opened.stepNotes, ...said);
      } catch (error) {
        out[frame.id] = { problem: String(error?.message ?? error).split("\n")[0] };
      } finally {
        await opened.context.close().catch(() => undefined);
      }
    }
  } finally {
    await closeBrowser(browser).catch(() => undefined);
  }
  const judged = frames.filter((frame) => !isTodayFrame(frame));
  if (!detector && impeccable !== false && engine === "webkit") {
    const first = judged.map((frame) => out[frame.id]).find((one) => one?.notes);
    first?.notes.push("Impeccable's detector reads pages through Chromium, and this Tauri app's pages are checked in Safari's engine, so it did not run");
  } else if (!detector && impeccable !== false) {
    const first = judged.map((frame) => out[frame.id]).find((one) => one?.notes);
    first?.notes.push("Impeccable is not installed (.claude/skills/impeccable/scripts/impeccable in the project or the home folder), so its detector did not run");
  }
  return out;
}

const readJsonFile = (file) => {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
};
/* Written whole under another name and renamed, so a run reading at the same moment never sees half a file. */
const writeJsonFile = (file, value) => {
  try {
    mkdirSync(path.dirname(file), { recursive: true });
    const next = `${file}.${process.pid}-${Math.random().toString(36).slice(2, 8)}`;
    writeFileSync(next, JSON.stringify(value));
    renameSync(next, file);
  } catch {
    /* Measured again next time. */
  }
};

/** The name today's screen is kept under: everything that changes what it draws. */
export const todayKey = (base, frame, route, settings = {}) =>
  createHash("sha1")
    .update(JSON.stringify({ base, route, steps: frame.steps ?? [], viewport: frame.viewport ?? null, device: frame.device ?? null, clock: settings.clock ?? null, storage: settings.storage ?? null, devices: settings.devices ?? null }))
    .digest("hex")
    .slice(0, 20);

/**
 * The folder today's screens are kept in for one finished base: `design-canvas/rounds/<slug>/today/<the base's mark>/`. Today's
 * screen does not change while the base stays marked finished; marking it again starts an empty folder. Null with no mark.
 */
export function todayCacheDir(canvasDir, slug, marker) {
  if (!marker?.at) return null;
  return path.join(canvasDir, "rounds", slug, "today", createHash("sha1").update(String(marker.at)).digest("hex").slice(0, 12));
}

/** Whether a project is a plain web app (tool/stack.mjs), whose pages the checks read from its served folder on disk. */
export async function plainApp(root) {
  try {
    const { platformOf } = await import("./stack.mjs");
    const found = platformOf(root);
    return found?.platform === "web" && found?.stack?.kind === "plain";
  } catch {
    return false;
  }
}

/** A frame's address with the option's pins (`explore`, `state`) taken out: today's screen at the same place. */
export function todayRouteOf(route) {
  const url = new URL(String(route ?? ""), "http://canvas.invalid");
  url.searchParams.delete("explore");
  url.searchParams.delete("state");
  return `${url.pathname}${url.search}${url.hash}`;
}

/* ------------------------------------------------------------------ what today's screen does that the option no longer does */

/**
 * The actions a page offers: its visible controls (buttons, links, tabs, menu items, switches, fields), each by its visible words or
 * its accessible name. `rows`: false leaves out controls inside rows of data (a table's body, the items of a long list) and names
 * with a digit (a row's own content), which the mock data decides; true lists every control's name. Self-contained: it runs in the
 * page.
 */
export const ACTIONS = (rows) => {
  const shown = (el) => {
    const box = el.getBoundingClientRect();
    if (box.width < 2 || box.height < 2) return false;
    const style = getComputedStyle(el);
    return style.visibility !== "hidden" && style.display !== "none" && style.opacity !== "0";
  };
  const inRows = (el) => {
    if (el.closest("tbody, [role=row]") && !el.closest("thead, th, [role=columnheader]")) return true;
    const item = el.closest("li");
    return Boolean(item?.parentElement && item.parentElement.children.length > 3);
  };
  const selector =
    'button,a[href],[role=button],[role=link],[role=tab],[role=menuitem],[role=checkbox],[role=switch],[role=radio],[role=combobox],input:not([type=hidden]),select,textarea';
  const out = [];
  for (const el of document.querySelectorAll(selector)) {
    if (!shown(el)) continue;
    let text = (el.innerText || "").replace(/\s+/g, " ").trim();
    if (!text) text = (el.getAttribute("aria-label") || el.getAttribute("title") || el.getAttribute("placeholder") || "").replace(/\s+/g, " ").trim();
    const label = (el.getAttribute("aria-label") || "").replace(/\s+/g, " ").trim();
    if (rows) {
      for (const one of [text, label]) if (one) out.push(one);
      continue;
    }
    if (!text || text.length > 40 || !/\p{L}/u.test(text) || /\d/.test(text) || inRows(el)) continue;
    out.push(text);
  }
  return [...new Set(out)];
};

const FILLER = new Set(["the", "a", "an", "of", "to", "and", "or", "for", "in", "on", "your", "my", "all"]);
const plainWords = (text) => String(text ?? "").toLowerCase().replace(/\s+/g, " ").trim();

/** The words a plan gives one page of a direction: every string under the page's entry in directions.json, lower-cased. */
export function pagePlanText(entry, page) {
  const out = [];
  const walk = (value) => {
    if (typeof value === "string") out.push(value);
    else if (Array.isArray(value)) value.forEach(walk);
    else if (value && typeof value === "object") Object.values(value).forEach(walk);
  };
  walk(entry?.pages?.[page]);
  return plainWords(out.join(" \n "));
}

/** Whether a plan names an action: every word of its name (filler words aside) is in the plan, a plural counted as the word. */
export function planNames(plan, name) {
  const words = plainWords(name).split(/[^\p{L}]+/u).filter((one) => one.length > 1 && !FILLER.has(one));
  if (!words.length || !plan) return false;
  return words.every((one) => new RegExp(`(?<!\\p{L})${one.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?:s|es)?(?!\\p{L})`, "u").test(plan));
}

/**
 * Today's actions the option no longer offers: those of `today` that neither an option's control (`controls`) nor a line it prints
 * (`words`) names, and that the page's plan (`plan`, pagePlanText) does not name, since a plan that says where an action now lives or
 * why it is dropped has decided it.
 */
export function lostActions({ today, controls = [], words = [], plan = "" }) {
  const kept = new Set([...controls, ...words].map(plainWords));
  const phrase = (text) => ` ${plainWords(text).replace(/[^\p{L}\p{N}$€£¥₴]+/gu, " ").trim()} `;
  const names = controls.map(phrase).filter((one) => one.trim());
  /* The same action under a longer or shorter name: a control whose name holds today's ("Jul July" in "Jul July New"), or one that
     is today's name's first words ("Export" of "Export history") or two or more of its words ("Add another amount"). */
  const renamed = (one) => {
    const mine = phrase(one);
    if (!mine.trim()) return false;
    return names.some((name) => name.includes(mine) || (mine.includes(name) && (mine.startsWith(name) || name.trim().split(" ").length > 1)));
  };
  return (today ?? []).filter((one) => !kept.has(plainWords(one)) && !renamed(one) && !planNames(plan, one));
}

/** The line of a lost action. */
export const lostActionLine = (names) =>
  `today's screen offers ${names.map((one) => `"${one}"`).join(", ")} and this page no longer does: show ${names.length > 1 ? "each" : "it"} where a person finds it, or write in this page's plan in directions.json where it now lives or why it is dropped`;

/**
 * The chart areas of a page, each marked `data-craft-chart="<n>"` so its picture can be taken: canvases and top svgs of at least
 * RULES.chart's size outside controls, and containers named as a chart (class, aria-label) holding neither, with little text of
 * their own. Returns `[{ at, w, h, name }]`. Self-contained: it runs in the page.
 */
export const CHART_AREAS = ({ minW, minH }) => {
  const big = (el) => {
    const box = el.getBoundingClientRect();
    if (box.width < minW || box.height < minH) return false;
    const style = getComputedStyle(el);
    return style.visibility !== "hidden" && style.display !== "none" && Number(style.opacity) > 0.05;
  };
  const picked = [];
  for (const el of document.querySelectorAll("canvas, svg")) {
    if (!big(el) || el.closest("button, a[href], [role=button]")) continue;
    if (el.tagName.toLowerCase() === "svg" && el.parentElement?.closest("svg")) continue;
    picked.push(el);
  }
  for (const el of document.querySelectorAll('[class*="chart" i], [class*="graph" i], [aria-label*="chart" i], [aria-label*="graph" i]')) {
    if (!big(el) || el.querySelector("canvas, svg") || picked.some((one) => one.contains(el) || el.contains(one))) continue;
    if ((el.innerText || "").replace(/\s+/g, "").length > 40) continue;
    picked.push(el);
  }
  return picked.map((el, at) => {
    el.setAttribute("data-craft-chart", String(at));
    const box = el.getBoundingClientRect();
    const label = el.getAttribute("aria-label") || el.closest("[aria-label]")?.getAttribute("aria-label") || "";
    return { at, w: Math.round(box.width), h: Math.round(box.height), name: `${el.tagName.toLowerCase()}${label ? ` "${label}"` : el.className && typeof el.className === "string" ? `.${el.className.trim().split(/\s+/)[0]}` : ""}` };
  });
};

/**
 * Whether a chart area's picture (`{ w, h, data }`, RGBA) draws data: a bar or a line that follows values, by RULES.chart. Axes,
 * grid lines, flat or dashed baselines, end dots and tick labels are not data. `scale` is the picture's pixels per CSS px.
 */
export function chartDrawsData({ w, h, data }, { scale = 1, rules = RULES } = {}) {
  const r = rules.chart;
  const counts = new Map();
  for (let k = 0; k < w * h; k += 1) if (data[k * 4 + 3] > 0) {
    const key = (data[k * 4] << 16) | (data[k * 4 + 1] << 8) | data[k * 4 + 2];
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  let bg = 0;
  let most = -1;
  for (const [key, n] of counts) if (n > most) [bg, most] = [key, n];
  const [br, bgr, bb] = [(bg >> 16) & 255, (bg >> 8) & 255, bg & 255];
  /* Painted pixels by color, eight steps per channel, so the blur at a mark's edge joins its mark. */
  const colors = new Map();
  for (let y = 0; y < h; y += 1)
    for (let x = 0; x < w; x += 1) {
      const k = (y * w + x) * 4;
      if (data[k + 3] === 0) continue;
      if (Math.abs(data[k] - br) + Math.abs(data[k + 1] - bgr) + Math.abs(data[k + 2] - bb) <= r.ink) continue;
      const key = ((data[k] >> 5) << 6) | ((data[k + 1] >> 5) << 3) | (data[k + 2] >> 5);
      let one = colors.get(key);
      if (!one) colors.set(key, (one = { n: 0, cols: new Uint16Array(w), binN: new Uint32Array(r.bins), rows: Array.from({ length: r.bins }, () => new Uint16Array(h)) }));
      one.n += 1;
      one.cols[x] += 1;
      const bin = Math.min(r.bins - 1, Math.floor((x * r.bins) / w));
      one.binN[bin] += 1;
      one.rows[bin][y] += 1;
    }
  const tall = Math.max(r.barPx * scale, r.barShare * h);
  const wide = Math.max(1, Math.round(r.barCols * scale));
  for (const one of colors.values()) {
    if (one.n < r.fewest * w * h) continue;
    let run = 0;
    for (let x = 0; x < w; x += 1) {
      run = one.cols[x] >= tall ? run + 1 : 0;
      if (run >= wide) return true;
    }
    /* Per stretch across, the row this color paints most; a few stretches where a label of the same color wins are left out. */
    const heights = [];
    for (let b = 0; b < r.bins; b += 1) {
      if (one.binN[b] < 2 * scale) continue;
      let best = 0;
      for (let y = 1; y < h; y += 1) if (one.rows[b][y] > one.rows[b][best]) best = y;
      heights.push(best);
    }
    if (heights.length < r.lineBins) continue;
    heights.sort((a, b) => a - b);
    const cut = r.lineTrim;
    if (heights[heights.length - 1 - cut] - heights[cut] >= r.lineShare * h) return true;
  }
  return false;
}

/** Each chart area of an open page with whether it draws data: `[{ name, w, h, data }]`; an area whose picture fails is left out. */
export async function measureCharts(page, rules = RULES) {
  const areas = await page.evaluate(CHART_AREAS, { minW: rules.chart.minW, minH: rules.chart.minH }).catch(() => []);
  if (!areas.length) return [];
  const { decodePng } = await import("./device-look.mjs");
  /* Bars and buttons fixed over the page would land on an area's picture as it scrolls under them: hidden while the pictures are taken. */
  const hide = () => {
    for (const el of document.querySelectorAll("body *")) {
      const at = getComputedStyle(el).position;
      if ((at === "fixed" || at === "sticky") && !el.querySelector("[data-craft-chart]")) {
        el.setAttribute("data-craft-hidden", el.style.visibility);
        el.style.visibility = "hidden";
      }
    }
  };
  const show = () => {
    for (const el of document.querySelectorAll("[data-craft-hidden]")) {
      el.style.visibility = el.getAttribute("data-craft-hidden");
      el.removeAttribute("data-craft-hidden");
    }
  };
  await page.evaluate(hide).catch(() => undefined);
  const out = [];
  for (const area of areas) {
    try {
      const picture = decodePng(await page.locator(`[data-craft-chart="${area.at}"]`).first().screenshot({ timeout: 10_000 }));
      out.push({ name: area.name, w: area.w, h: area.h, data: chartDrawsData(picture, { scale: picture.w / Math.max(1, area.w), rules }) });
    } catch {
      /* Not photographed: not judged. */
    }
  }
  await page.evaluate(show).catch(() => undefined);
  return out;
}

/** The line of a chart drawn without data where today's screen draws its charts with data. */
export const emptyChartLine = (chart) =>
  `the chart ${chart.name} (${chart.w} by ${chart.h} px) draws no data: only axes, grid lines, flat or dashed baselines and labels, while today's screen draws its charts with data. Draw the values as bars or as a line that follows them`;

/**
 * The refusals of an option page measured against today's screen: today's actions it no longer offers, and its charts drawn with no
 * data while today's draws data. `option` and `today`: `{ actions, controls, words, charts }`. Returns `[{ rule, line }]`.
 */
export function againstToday({ option, today, plan = "" }) {
  const out = [];
  const lost = lostActions({ today: today?.actions, controls: option?.controls, words: option?.words, plan });
  if (lost.length) out.push({ rule: "lost-action", line: lostActionLine(lost) });
  if ((today?.charts ?? []).some((one) => one.data))
    for (const chart of option?.charts ?? []) if (!chart.data) out.push({ rule: "empty-chart", line: emptyChartLine(chart) });
  return out;
}

/** The drawn text blocks of a page read by COLLECT, as sameness.mjs reads a page: `{ text, tag, size, bold, left, right, width, top, heading }`. */
export function blocksOf(model) {
  const width = Math.max(1, model.viewport?.w ?? 1);
  return (model.els ?? [])
    .filter((el) => el.text && el.rect && el.rect[2] > 0 && el.rect[3] > 0 && el.s?.vis !== "hidden" && Number(el.s?.op ?? 1) > 0)
    .map((el) => ({ text: el.text, tag: el.tag, size: Number(el.s?.fs) || 0, bold: Number(el.s?.fw) >= 600, left: el.rect[0] / width, right: (el.rect[0] + el.rect[2]) / width, width: el.rect[2] / width, top: el.rect[1], heading: /^h[1-6]$/.test(el.tag), region: Boolean(el.inOption) }))
    .sort((a, b) => (Math.abs(a.top - b.top) > 12 ? a.top - b.top : a.left - b.left));
}

/** The share of a page's words inside the option's own mark (`data-explore-state`): 1 for a whole-screen option. */
export function optionCovers(model) {
  const texts = (model.els ?? []).filter((el) => el.text);
  return texts.length ? texts.filter((el) => el.inOption).length / texts.length : 0;
}

/**
 * How much of today's screen the option's page draws unchanged (sameness.mjs `sameness`), for the "did not apply" refusal. An
 * option in the app's slot (its page marks its part and draws words outside it) is measured on its part against today's same part
 * (visual-world.mjs `todayPart`): the frame around the slot is the app's, drawn alike by every option, and not the option's to change.
 */
export function sameAsToday(model, todayModel, { whole, sameness, todayPart = null }) {
  let today = blocksOf(todayModel);
  let option = blocksOf(model);
  if (todayPart && option.some((block) => block.region) && option.some((block) => !block.region)) {
    today = todayPart({ blocks: today }, { blocks: option });
    option = option.filter((block) => block.region);
  }
  const found = sameness(option, today);
  return { share: found.share, first: found.run?.first ?? "", todayBlocks: today.length, whole };
}

/** Whether a frame is today's app, the baseline the options are shown beside: photographed, never judged. */
export const isTodayFrame = (frame) => frame?.kind === "today";

/** The one line a frame of today's app prints: named as today's app, never as something to fix. */
export const todayLine = (name) => `${name}: today's app as it is, photographed as the baseline beside the options; the craft check judges only what the exploration builds, so nothing here is to fix`;

/**
 * The lines a set of results prints, per frame: its refusals, then its notes; a frame of today's app one line naming it as today's.
 * Returns `{ lines, refused, notes, problems }`.
 */
export function resultLines(frames, results) {
  const lines = [];
  let refused = 0;
  let notes = 0;
  let problems = 0;
  for (const frame of frames) {
    const result = results[frame.id];
    const name = frame.label ?? frame.id;
    if (!result) continue;
    if (result.problem) {
      problems += 1;
      lines.push(isTodayFrame(frame) ? `${name}: today's app could not be photographed: ${result.problem}` : `${name}: could not be measured: ${result.problem}`);
      continue;
    }
    if (isTodayFrame(frame)) {
      lines.push(todayLine(name));
      for (const one of result.steps ?? []) lines.push(`${name}: ${one}`);
      continue;
    }
    refused += Object.values(result.counts ?? {}).reduce((sum, n) => sum + n, 0);
    for (const one of result.refusals) lines.push(`${name}: ${one.line}`);
    for (const one of result.notes) {
      notes += 1;
      lines.push(`${name}: note: ${one}`);
    }
  }
  return { lines, refused, notes, problems };
}

/* ------------------------------------------------------------------ the frames of one direction */

/** The look an option file switches on (`export const look = "<name>"`), or null. */
function lookOfFile(file) {
  try {
    return /export\s+const\s+look\s*=\s*["'`]([a-z0-9-]+)["'`]/.exec(readFileSync(file, "utf8"))?.[1] ?? null;
  } catch {
    return null;
  }
}

/**
 * One direction's frames: each page's first-state frame as the round declared it (`generated/explore-<slug>.json`), else each
 * page's today route and steps with the direction's look. Returns `{ frames, runtime }` or `{ problem }`.
 */
export async function directionFrames({ root, canvasDir, slug, id, look = null }) {
  const { readMap, questionViewport, declaredDevices } = await import("./explore-map.mjs");
  const read = readMap(canvasDir, slug);
  if (read.error) return { problem: read.error };
  const map = read.map;
  const devices = await declaredDevices(canvasDir, slug);
  const questions = (map.questions ?? []).filter((one) => one?.id);
  const fallback = map.viewport ?? { w: 1440, h: 900 };
  let generated = null;
  try {
    generated = JSON.parse(readFileSync(path.join(canvasDir, "generated", `explore-${slug}.json`), "utf8"));
  } catch {
    generated = null;
  }
  const screens = (generated?.explorations ?? []).flatMap((one) => one.screens ?? []);
  /* After the option file's own look: the look name the directions file gives this direction (its "lookName", else its id without
     the number), as the other tools read it. */
  let planned = null;
  let entry = null;
  try {
    const { readDirections, lookNameOf } = await import("./directions.mjs");
    entry = (readDirections(canvasDir, slug).directions ?? []).find((one) => one?.id === id) ?? null;
    planned = entry ? lookNameOf(entry) : null;
  } catch {
    planned = null;
  }
  const frames = [];
  for (const question of questions) {
    const screen = screens.find((one) => one.id === `${question.id}-${id}` && !one.context && !one.under);
    const size = screen?.viewport ?? questionViewport(question, devices) ?? fallback;
    const label = `${question.surface ?? question.id} / ${id}`;
    if (screen) {
      frames.push({ id: screen.id, label, route: screen.route, steps: screen.steps ?? [], viewport: size, device: screen.device ?? question.device, mark: `${slug}/${question.id}/${id}:`, page: question.id, plan: pagePlanText(entry, question.id) });
      continue;
    }
    const file = path.join(canvasDir, "project", "explore", slug, question.id);
    const own = existsSync(file) ? readdirSync(file).find((name) => name.startsWith(`${id}.`)) : null;
    /* A component stack's option draws itself: before a round declares its frames, it opens at the address the round gives it
       (`optionRouteOf`), today's page with the option named in its slot or the option's own page, never through a look switch. */
    if (!look && !(await plainApp(root))) {
      if (!own) continue;
      const states = (question.states ?? []).map((one) => one?.id).filter(Boolean);
      const route = await optionRouteOf({ root, slug, question, id, state: states[0] ?? "default", file: path.join(file, own) });
      if (!route) continue;
      const slotted = /[?&]explore=/.test(route);
      frames.push({
        id: `${question.id}-${id}`,
        label,
        route,
        steps: slotted ? (question.today?.steps ?? []).filter((step) => !("waitText" in step)) : [],
        viewport: size,
        device: question.device,
        mark: `${slug}/${question.id}/${id}:`,
        page: question.id,
        plan: pagePlanText(entry, question.id),
        component: true,
      });
      continue;
    }
    if (!question.today?.route) continue;
    const name = look ?? (own ? lookOfFile(path.join(file, own)) : null) ?? planned ?? id.replace(/^\d+-/, "");
    frames.push({ id: `${question.id}-${id}`, label, route: question.today.route, steps: (question.today.steps ?? []).filter((step) => !("waitText" in step)), viewport: size, device: question.device, look: name, page: question.id, plan: pagePlanText(entry, question.id) });
  }
  if (frames.length === 0) return { problem: `the ${slug} map plans no page for "${id}" that can be opened: name the direction by its option file's name, on pages with a "today" route` };
  /* Frames the canvas runtime draws (a plain app's options) get the runtime, as their capture does; a component option is compiled
     into the app and needs none. */
  return { frames, runtime: frames.some((one) => !one.look && !one.component) ? await runtimeOf({ root, canvasDir, slug }) : null };
}

/**
 * The address a component stack's option opens at, as the round's frames give it (`roundFrames` in explore-map.mjs): today's page
 * with `?explore=<slug>/<question>/<option>&state=<state>` when the option is drawn in the screen's slot, else the option's own page.
 * `export const page` in the option file is read as the round reads it. Null when the question can be opened neither way.
 */
export async function optionRouteOf({ root, slug, question, id, state, file }) {
  const { slottedIn, optionPageAt, loadAdapter } = await import("./explore-map.mjs");
  const adapter = await loadAdapter(root).catch(() => null);
  const capabilities = adapter?.capabilities ?? null;
  let page;
  try {
    const text = readFileSync(file, "utf8");
    const named = /export\s+const\s+page\s*=\s*(true|["'`]([^"'`]+)["'`])/.exec(text);
    page = named ? (named[1] === "true" ? true : named[2]) : undefined;
  } catch {
    page = undefined;
  }
  const option = { id, page };
  const withQuery = (at) => `${at}${at.includes("?") ? "&" : "?"}explore=${slug}/${question.id}/${id}&state=${state}`;
  if (slottedIn(question, capabilities ?? false)) return withQuery(question.today.route);
  if (capabilities?.address === "query") return withQuery(optionPageAt(question, option) || "/");
  return `${optionPageAt(question, option).replace(/\/+$/, "")}/design-canvas/explore/${slug}/${question.id}/${id}?state=${state}`;
}

/** The canvas runtime a project's frames are drawn with (its DOM options, states and host bridge), as page script; null with none. */
export async function runtimeOf({ root, canvasDir, slug }) {
  const { bundleRuntime, runtimeParts } = await import("./runtime-bundle.mjs");
  const { loadAdapter } = await import("./explore-map.mjs");
  const parts = runtimeParts({ root, canvasDir, slug, adapter: await loadAdapter(root) });
  return parts.options.length || parts.states || parts.hostBridge ? (await bundleRuntime(parts)).code : null;
}

/** The round's lines from a set of results: `{ refused, notes }`, each line naming its frame; a frame not measured is refused. */
export function craftLinesOf(frames, results, { canvasDir = null, slug = null, passed = passedLookOf } = {}) {
  const notes = [];
  /* What is left to fix, by option: listed in the hand-over, never a reason to keep the round off the canvas. */
  const left = {};
  for (const frame of frames) {
    const result = results?.[frame.id];
    const name = frame.label ?? frame.id;
    if (isTodayFrame(frame) && !result?.problem) continue;
    const leave = (line) => (left[name] ??= []).push(line);
    if (!result) leave("the craft check did not measure it");
    else if (result.problem) leave(`the craft check could not measure it: ${result.problem}`);
    else {
      /* A direction whose look check passed on these same files was measured clean under these same rules: a line now is the
         round's page, not the direction's work, so it is not handed back to its builder. */
      const clean = canvasDir && slug ? passed({ canvasDir, slug, frameId: frame.id }) : false;
      if (!clean) for (const one of result.refusals) leave(one.line);
      for (const one of result.notes) notes.push(`${name}: ${one}`);
    }
  }
  return { refused: [], left, notes: [...notes, ...Object.entries(left).flatMap(([name, lines]) => lines.map((line) => `left to fix in ${name}: ${line}`))] };
}

/**
 * Whether the direction a round frame belongs to (`<page>-<direction id>`) passed its look check on the files it has now: its
 * record (`look-<id>.json`, written only by a clean run) is newer than every option file of that direction.
 */
export function passedLookOf({ canvasDir, slug, frameId }) {
  const explore = path.join(canvasDir, "project", "explore", slug);
  let ids = [];
  try {
    const parsed = JSON.parse(readFileSync(path.join(explore, "directions.json"), "utf8"));
    ids = (Array.isArray(parsed) ? parsed : (parsed?.directions ?? [])).map((one) => one?.id).filter((one) => typeof one === "string");
  } catch {
    return false;
  }
  const id = ids.find((one) => String(frameId).endsWith(`-${one}`));
  if (!id) return false;
  const record = path.join(canvasDir, "rounds", slug, `look-${id}.json`);
  if (!existsSync(record)) return false;
  const at = statSync(record).mtimeMs;
  for (const question of readdirSync(explore, { withFileTypes: true }).filter((one) => one.isDirectory()))
    for (const file of readdirSync(path.join(explore, question.name)))
      if (file.startsWith(`${id}.`) && statSync(path.join(explore, question.name, file)).mtimeMs > at) return false;
  return true;
}

/* ------------------------------------------------------------------ the command line */

const isMain = (() => {
  try {
    return Boolean(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
})();

/*
 * The command line runs in a function, never as top-level await: a module this one loads (explore-map.mjs, directions.mjs) may
 * import this file in turn, and that import would wait forever on a module still evaluating.
 */
async function main() {
  const argv = process.argv.slice(2);
  const argOf = (name) => {
    const at = argv.indexOf(`--${name}`);
    return at === -1 ? null : argv[at + 1];
  };
  const detectorOff = argv.includes("--no-detector");
  const quality = argv.includes("--quality");
  const stop = (line, code = 2) => {
    console.error(`craft-check: ${line}`);
    process.exit(code);
  };
  const finish = (frames, results) => {
    const { lines, refused, notes, problems } = resultLines(frames, results);
    for (const line of lines) console.log(line);
    const onlyToday = frames.every(isTodayFrame);
    if (problems) {
      console.log(onlyToday ? `today's app: ${problems} screen(s) could not be photographed; their lines say why` : `CRAFT FAIL (${problems} screen(s) could not be measured; their lines say why)`);
      process.exit(2);
    }
    if (onlyToday) {
      console.log(`today's app photographed (${frames.length} screen(s), the baseline beside the options, not judged)`);
      process.exit(0);
    }
    console.log(refused ? `CRAFT FAIL (${refused} line(s) to fix on ${frames.length} screen(s); ${notes} note(s))` : `CRAFT PASS (${frames.length} screen(s) measured; ${notes} note(s))`);
    process.exit(refused ? 1 : 0);
  };
  try {
    if (argv.includes("--frames")) {
      const at = argv.indexOf("--frames");
      const input = JSON.parse(readFileSync(argv[at + 1], "utf8"));
      const outFile = argv[at + 2] && !argv[at + 2].startsWith("--") ? argv[at + 2] : null;
      const results = await checkFrames({ ...input, quality: quality || input.quality === true });
      if (outFile) {
        writeFileSync(outFile, JSON.stringify(results));
        process.exit(0);
      }
      finish(input.frames, results);
    } else if (argOf("canvas")) {
      const slug = argOf("canvas");
      const id = argOf("direction");
      if (!/^[a-z0-9][a-z0-9-]*$/.test(slug)) stop("--canvas <slug> names the exploration's canvas");
      if (!id || !/^\d+-[a-z0-9-]+$/.test(id)) stop("--direction <id> names one direction by its option file's name (\"1-ledger\")");
      const { projectFrom } = await import("./project-root.mjs");
      const { root, canvasDir } = projectFrom();
      const { readSettingsSafe } = await import("./project-settings.mjs");
      const settings = readSettingsSafe(canvasDir).settings ?? {};
      const base = argOf("url") ?? settings.appUrl;
      if (!base) stop("the app has no address: start it and pass --url <its address>, or name it as appUrl in design-canvas/settings.json");
      const found = await directionFrames({ root, canvasDir, slug, id, look: argOf("look") });
      if (found.problem) stop(found.problem);
      const shots = argOf("shots") ? path.resolve(argOf("shots")) : null;
      const { readBaseReady } = await import("./explore-go.mjs");
      const todayCache = todayCacheDir(canvasDir, slug, readBaseReady(canvasDir, slug));
      finish(found.frames, await checkFrames({ base, frames: found.frames, settings, root, canvasDir, slug, runtime: found.runtime, shots, todayCache, impeccable: detectorOff ? false : undefined, quality }));
    } else if (argOf("url")) {
      const address = new URL(argOf("url"));
      const device = argOf("device");
      if (device && !["phone", "tablet", "desktop"].includes(device)) stop("--device is phone, tablet or desktop");
      /* Inside a project with a canvas, the page opens as that project's frames do: its saved session, storage, clock and devices,
         and a plain app's own origin read from disk. */
      const { projectFrom } = await import("./project-root.mjs");
      let root = null;
      let canvasDir = null;
      try {
        ({ root, canvasDir } = projectFrom());
      } catch {
        root = null;
      }
      let settings = {};
      if (canvasDir && existsSync(canvasDir)) {
        const { readSettingsSafe } = await import("./project-settings.mjs");
        settings = readSettingsSafe(canvasDir).settings ?? {};
      }
      let own = null;
      try {
        own = settings.appUrl ? new URL(settings.appUrl).origin : null;
      } catch {
        own = null;
      }
      const files = Boolean(root && own === address.origin && (await plainApp(root)));
      /* A device's size as the project's canvases declare it, as that device's frames are drawn; else the explorer's. */
      let sized = argOf("viewport");
      if (!sized && device === "desktop") sized = "1440x900";
      else if (!sized && device) {
        const { questionViewport, declaredDevices } = await import("./explore-map.mjs");
        const size = questionViewport({ device }, canvasDir && existsSync(canvasDir) ? await declaredDevices(canvasDir, null) : {});
        sized = `${size.w}x${size.h}`;
      }
      const [w, h] = String(sized ?? "402x874").split("x").map(Number);
      if (!(w > 0 && h > 0)) stop("--viewport is <width>x<height> in CSS px (402x874)");
      const steps = argOf("steps") ? JSON.parse(argOf("steps")) : [];
      const label = argOf("label") ?? "page";
      if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(label)) stop("--label names the pictures: letters, digits, dots, dashes and underscores");
      const shots = argOf("shots") ? path.resolve(argOf("shots")) : null;
      /* Today's pictures go to a folder named `today` (evidence/<slug>/today): that run is today's app, not an option. */
      if (argv.includes("--today") && argOf("look")) stop("--today photographs today's app as it is, and --look switches on a direction: leave one off");
      const today = argv.includes("--today") || (!argOf("look") && Boolean(shots) && path.basename(shots) === "today");
      const frame = { id: "page", label, page: label, route: `${address.pathname}${address.search}${address.hash}`, steps, viewport: { w, h }, device: device ?? undefined, look: argOf("look") ?? undefined, ...(today ? { kind: "today" } : {}) };
      finish([frame], await checkFrames({ base: address.origin, frames: [frame], settings, root, canvasDir, files, shots, impeccable: detectorOff || today ? false : undefined, quality: quality && !today }));
    } else stop("reads --canvas <slug> --direction <id> [--shots <dir>] [--no-detector], --frames <in.json> [<out.json>], or --url <address> [--look <name>] [--viewport <w>x<h>] [--device phone|tablet|desktop] [--steps '<json>'] [--label <name>] [--shots <dir>] [--today] [--no-detector]; any form takes --quality");
  } catch (error) {
    stop(String(error?.message ?? error).split("\n")[0]);
  }
}

if (isMain) main();
