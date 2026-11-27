"use client";

/**
 * design-canvas core: the light theme, in one place. Every color the canvas draws is a solid literal (core/design-tokens.md), so
 * the light theme is a map, not a second copy of the classes: from the canvas's own stylesheet it writes one more stylesheet in
 * which every rule that sets a color has its light twin, scoped to `[data-canvas-theme="light"]` (the canvas root, set by
 * canvas-theme.ts). A color's light value follows from what the dark one is, where it sits and what it colors:
 *   on the chrome (bars, menus, boxes): the dark grey is white at some strength over the near-black chrome; in light it is the
 *     canvas's ink at that strength over white. Words and icons are lifted (a + 0.6 a (1 - a)) so they keep their contrast; lines
 *     are lighter (three quarters of the strength); words already as dark as the chrome (on the white buttons) turn white;
 *   in the world (the stage, section panels, frames' surroundings): the stage turns its own light grey, a panel or a chip lifted
 *     off it turns whiter than the stage (its strength multiplied, so it is still lifted, never sunken), words and lines take the
 *     ink over the light panel, and a near-white fill (a solid button) turns into the ink;
 *   a color that is a hue (red, violet, the review bars, the sticky note) stays, except the few tints made to be read on the dark
 *     chrome, which take their light pair (`HUES`).
 * Never black: the darkest the light theme draws is the canvas's ink, `rgb(16 16 16)`, a neutral grey like every grey of the light theme. What never changes: the pictures, the review
 * row (its bars keep their hues and white words), the tooltips (drawn outside the canvas root), the large view of a picture,
 * everything marked `data-canvas-theme-fixed` (a Design System or Cleanup sheet, a sticky note), and a paper ground written
 * `bg-[#fff]`.
 */

import { registerCanvasTheme } from "./canvas-theme";

type RGB = [number, number, number];
const INK: RGB = [16, 16, 16];
const WHITE: RGB = [255, 255, 255];
const CHROME: RGB = [12, 16, 16];
const STAGE: RGB = [29, 36, 37];
/** The light stage and a section panel on it (white at 62 percent over the stage). */
const LIGHT_STAGE: RGB = [237, 237, 237];
const LIGHT_SECTION = mix(WHITE, 0.62, LIGHT_STAGE);
/** How much more a fill lifted off the stage is lifted in light: a section panel's 7 percent becomes 62. */
const RAISE = 0.62 / 0.07;

function mix(fg: RGB, a: number, bg: RGB): RGB {
  return [0, 1, 2].map((i) => Math.round(fg[i] * a + bg[i] * (1 - a))) as RGB;
}
const lift = (a: number) => a + 0.6 * a * (1 - a);
const avg = (c: RGB) => (c[0] + c[1] + c[2]) / 3;
/** The strength of white over `base` that draws `c`, from 0 to 1. */
const strength = (c: RGB, base: RGB) => Math.max(0, Math.min(1, (avg(c) - avg(base)) / (255 - avg(base))));
const neutral = (c: RGB) => Math.max(...c) - Math.min(...c) <= 12;
const key = (c: RGB) => c.join(",");

/** Tints made to be read on the dark chrome, with their light pair (text tints darker, washes over white). */
const HUES: Record<string, RGB> = {
  "29,36,37": LIGHT_STAGE, // the stage itself, so the canvas draws the same ground as the page before it mounts
  "242,100,100": [197, 32, 32], // the delete words
  "244,123,123": [174, 28, 28], // the delete words on hover
  "44,23,23": mix([239, 68, 68], 0.14, WHITE), // the delete wash on hover
  "58,27,27": [251, 218, 218], // the delete wash one step deeper, on hover where the wash is the resting fill
  "72,31,31": [249, 207, 207], // the delete wash two steps deeper, pressed where the wash is the resting fill
  "142,225,186": [32, 121, 80], // Like, at rest
  "182,236,211": [25, 97, 64], // Like, on hover
  "247,161,161": [197, 32, 32], // Dislike, at rest
  "250,199,199": [174, 28, 28], // Dislike, on hover
  "34,76,60": mix([48, 181, 119], 0.28, LIGHT_SECTION), // Like's wash on hover
  "88,45,46": mix([239, 68, 68], 0.28, LIGHT_SECTION), // Dislike's wash on hover
  "37,30,56": mix([149, 96, 240], 0.18, WHITE), // the press highlights toggle, on
  "174,134,244": [109, 55, 205], // its icon
  "81,65,48": mix([249, 133, 31], 0.25, LIGHT_SECTION), // a search match's ground
  "105,219,124": [32, 121, 80], // a cleanup card's Fix It
  "255,135,135": [197, 32, 32], // a cleanup card's Keep As Is
  "156,163,175": [84, 90, 96], // the Design System list's icons
  "248,250,252": [248, 250, 252], // a pin's number, on its colored disc in both themes
};

/** Words and icons are kept at 4.5 to 1 at least against the darkest ground they sit on in light (a selected row, a hover). */
const FLOOR_GROUND: RGB = [213, 213, 213];
const luminance = (c: RGB) => {
  const ch = (v: number) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  return 0.2126 * ch(c[0]) + 0.7152 * ch(c[1]) + 0.0722 * ch(c[2]);
};
const contrast = (a: RGB, b: RGB) => {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};
/** The ink at strength `a` over `ground`, darkened until it reads at 4.5 to 1 against the floor's ground. */
function legible(a: number, ground: RGB): RGB {
  let at = a;
  let c = mix(INK, at, ground);
  while (contrast(c, FLOOR_GROUND) < 4.5 && at < 1) c = mix(INK, (at = Math.min(1, at + 0.02)), ground);
  return c;
}

type Kind = "text" | "fill" | "line";
type Family = "chrome" | "world" | "pill" | "foot";

/** The light twin of one color. */
export function lightColor(c: RGB, kind: Kind, family: Family): RGB {
  const hue = HUES[key(c)];
  if (hue) return hue;
  if (!neutral(c)) return c;
  if (family === "pill") {
    /* On the Send pill: its grey words were ink at some strength over white; on the inked pill they are white at that strength. */
    const k = Math.max(0, Math.min(1, (255 - avg(c)) / (255 - avg(INK))));
    return mix(WHITE, k, INK);
  }
  if (family === "foot") {
    /* A frame's footer is chrome drawn on the stage, not on a panel: its quiet fills lift off the ground as white does, and a
       strong fill (Open) takes the chrome's ink. */
    const a = strength(c, STAGE);
    return a >= 0.6 ? mix(INK, strength(c, CHROME), WHITE) : mix(WHITE, Math.min(1, a * RAISE), LIGHT_STAGE);
  }
  if (family === "chrome") {
    const a = strength(c, CHROME);
    if (kind === "text") return a < 0.05 ? WHITE : legible(lift(a), WHITE);
    if (kind === "line") return mix(INK, 0.75 * a, WHITE);
    return mix(INK, a, WHITE);
  }
  const a = strength(c, STAGE);
  if (kind === "text") return a < 0.05 ? WHITE : legible(lift(a), LIGHT_SECTION);
  if (kind === "line") return mix(INK, 0.75 * a, LIGHT_SECTION);
  return a >= 0.6 ? mix(INK, strength(c, CHROME), WHITE) : mix(WHITE, Math.min(1, a * RAISE), LIGHT_STAGE);
}

const KINDS: Record<string, Kind> = {
  color: "text",
  fill: "text",
  stroke: "text",
  "caret-color": "text",
  "text-decoration-color": "line",
  "background-color": "fill",
  "border-color": "line",
  "border-top-color": "line",
  "border-right-color": "line",
  "border-bottom-color": "line",
  "border-left-color": "line",
  "outline-color": "line",
  "--tw-ring-color": "line",
};

/** A color written `rgb(...)`, `hsl(...)` or `#hex` and the alpha text after it, if any. */
function parse(value: string): { rgb: RGB; alpha: string | null } | null {
  let m = value.match(/^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)\s*(?:[/,]\s*(.+))?\)$/);
  if (m) return { rgb: [+m[1], +m[2], +m[3]], alpha: m[4] ?? null };
  m = value.match(/^hsla?\(\s*([\d.]+)(?:deg)?[\s,]+([\d.]+)%[\s,]+([\d.]+)%\s*(?:[/,]\s*(.+))?\)$/);
  if (m) {
    const [h, s, l] = [+m[1] / 360, +m[2] / 100, +m[3] / 100];
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
    const p = 2 * l - q;
    const t = (x: number) => {
      const k = x < 0 ? x + 1 : x > 1 ? x - 1 : x;
      return k < 1 / 6 ? p + (q - p) * 6 * k : k < 1 / 2 ? q : k < 2 / 3 ? p + (q - p) * (2 / 3 - k) * 6 : p;
    };
    return { rgb: [Math.round(t(h + 1 / 3) * 255), Math.round(t(h) * 255), Math.round(t(h - 1 / 3) * 255)], alpha: m[4] ?? null };
  }
  m = value.match(/^#([0-9a-f]{6})$/i);
  if (m) return { rgb: [0, 2, 4].map((i) => parseInt(m![1].slice(i, i + 2), 16)) as RGB, alpha: null };
  return null;
}
const write = (c: RGB, alpha: string | null) => `rgb(${c[0]} ${c[1]} ${c[2]}${alpha ? ` / ${alpha}` : ""})`;

/** Splits a selector list on its top-level commas. */
function parts(selector: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let from = 0;
  for (let i = 0; i < selector.length; i++) {
    const ch = selector[i];
    if (ch === "(" || ch === "[") depth++;
    else if (ch === ")" || ch === "]") depth--;
    else if (ch === "," && depth === 0) {
      out.push(selector.slice(from, i).trim());
      from = i + 1;
    }
  }
  out.push(selector.slice(from).trim());
  return out;
}

const FIXED = ":not([data-canvas-theme-fixed] *):not([data-canvas-theme-fixed])";
const NOT_CHROME = ":not([data-canvas-chrome] *):not([data-canvas-chrome])";
/** One selector made light, for one family: the conditions go on its last element, before any pseudo-element. */
function scoped(selector: string, family: Family): string {
  const pseudo = selector.search(/::[\w-]+(\([^)]*\))?$/);
  const head = pseudo === -1 ? selector : selector.slice(0, pseudo);
  const tail = pseudo === -1 ? "" : selector.slice(pseudo);
  if (family === "world") return `[data-canvas-theme="light"] [data-canvas-world] ${head}${FIXED}${NOT_CHROME}${tail}`;
  if (family === "pill") return `[data-canvas-theme="light"] [data-canvas-handoff] ${head}${FIXED}${tail}`;
  if (family === "foot") return `[data-canvas-theme="light"] [data-canvas-foot] ${head}${FIXED}${tail}`;
  /* The canvas root itself carries the theme: its own classes take the light twin too. */
  return `[data-canvas-theme="light"] ${head}${FIXED}${tail},${head}[data-canvas-theme="light"]${tail}`;
}

/** The ground, the frames' edge and shadow and the few colors written in code, as properties the light theme sets. */
const LIGHT_PROPERTIES = `[data-canvas-theme="light"]{--canvas-stage:rgb(${LIGHT_STAGE.join(" ")});--canvas-frame-line:rgb(16 16 16 / 0.1);--canvas-frame-shadow:0 1px 2px rgb(0 0 0 / 0.05), 0 3px 10px rgb(0 0 0 / 0.05);--canvas-box-shadow:0 1px 3px rgb(0 0 0 / 0.06), 0 8px 20px rgb(0 0 0 / 0.08);--canvas-card:rgb(${mix(WHITE, 0.8, LIGHT_STAGE).join(" ")});--canvas-card-ink:rgb(${mix(INK, lift(0.45), WHITE).join(" ")});--canvas-card-line:rgb(${mix(INK, 0.2, WHITE).join(" ")});--canvas-edge:rgb(${mix(INK, 0.45, LIGHT_SECTION).join(" ")});--canvas-edge-branch:rgb(${mix(INK, 0.35, LIGHT_SECTION).join(" ")});--canvas-edge-head:rgb(${mix(INK, 0.55, LIGHT_SECTION).join(" ")});--canvas-match:${write(HUES["81,65,48"], null)};--canvas-mini-panel:rgb(${LIGHT_SECTION.join(" ")});--canvas-mini-ink:rgb(${INK.join(" ")});--canvas-mini-chip:rgb(${mix(INK, 0.1, WHITE).join(" ")});--canvas-mini-skeleton:rgb(232 232 232);--canvas-mini-skeleton-bar:rgb(222 222 222);--canvas-mini-empty:rgb(${mix(INK, 0.08, LIGHT_SECTION).join(" ")});--canvas-home-side-line:rgb(229 229 229);--canvas-home-head-line:rgb(224 224 224)}`;
/** Bars, menus, pins and other lifted parts: a hairline and a short soft shadow in light, far lighter than the dark theme needs. */
const SHADOWS = (selector: string, value: string) => {
  const faint = /rgba\(0,\s*0,\s*0,\s*0\.0\d\)/.test(value);
  return `${scoped(selector, "chrome")}{--tw-shadow:${faint ? "0 0 0 1px rgb(16 16 16 / 0.06), 0 1px 2px rgb(0 0 0 / 0.04), 0 6px 16px rgb(0 0 0 / 0.06)" : "0 1px 2px rgb(0 0 0 / 0.05), 0 6px 16px rgb(0 0 0 / 0.08)"}}`;
};

/**
 * A bar holding an open menu rises one layer above the other bars, so no bar's light shadow falls across the open menu. The
 * bars share one layer and paint in page order, which the dark theme's faint shadow never shows.
 */
const MENU_ABOVE_BARS = `[data-canvas-theme="light"] .z-\\[60\\]:has([aria-expanded="true"]){z-index:61}`;

/**
 * A part's "Where It's Used" chip sits on a near-white section panel, where the outlined chip's light twin all but vanishes: it
 * takes the white of the part cards beside it and a line dark enough to read on white. Stated over the generated twins.
 */
const PART_USES = `[data-canvas-theme="light"] [data-canvas-part-uses]${FIXED}{background-color:rgb(255 255 255)!important;--tw-ring-color:rgb(160 164 164)!important}[data-canvas-theme="light"] [data-canvas-part-uses]${FIXED}:hover{background-color:rgb(240 240 240)!important}`;

/**
 * A busy button (disabled while its spinner runs) is held, not unavailable: in light its word and spinner stay white on a solid
 * grey that reads at 4.5 to 1, where a disabled button's twin is pale, whatever busy fill the dark theme writes. Disabled
 * buttons with no spinner keep their twin.
 */
const BUSY = `[data-canvas-theme="light"] button:disabled:has(.animate-spin)${FIXED}{background-color:rgb(97 100 100)!important;color:rgb(255 255 255)!important}`;

/**
 * The request's button while no agent can take it (an empty view's card, canvas-handoff.tsx) is unavailable: on the white card its
 * words and icon take the lightest ink that still reads at 4.5 to 1 on white, where the generated twin of its grey is held as dark
 * as an available button's words.
 */
const ASK_UNAVAILABLE = `[data-canvas-theme="light"] [data-canvas-request-ask="unavailable"]${FIXED}{color:rgb(118 118 118)!important}`;

/**
 * The parts of the solid Send pill: their light grey hover keeps its strength in the twin, which on the inked pill is a step too
 * small to see. In light they take the twin of a solid white button's hover (`rgb(223 224 225)`, a frame's Open), as every other
 * solid button does.
 */
const HANDOFF_HOVER = `[data-canvas-theme="light"] [data-canvas-handoff] > button:hover${FIXED}{background-color:${write(lightColor([223, 224, 225], "fill", "chrome"), null)}!important}`;

/**
 * The card an empty view says what would be there on (and the one saying the screen is too small) is drawn outside the world,
 * so its section-panel fill would take a bar's twin and sink below the stage. In light it lifts as the part cards do: white with
 * their hairline.
 */
const EMPTY_CARD = `[data-canvas-theme="light"] [data-canvas-empty] > div${FIXED},[data-canvas-theme="light"][data-canvas-too-small] > div${FIXED}{background-color:rgb(255 255 255);box-shadow:0 0 0 1px var(--canvas-card-line)}`;

/**
 * A card on the canvases home page, and the search field and settings button above them, rest white on the light ground and
 * grey a little under the pointer, the way a card does in light, where the dark theme lifts it on hover. Stated over the
 * generated twins.
 */
const HOME_CARD = `[data-canvas-theme="light"] [data-canvas-home-card]${FIXED}{background-color:rgb(255 255 255)!important}[data-canvas-theme="light"] [data-canvas-home-card]${FIXED}:hover{background-color:rgb(243 243 243)!important}[data-canvas-theme="light"] [data-canvas-home-tools] > label${FIXED},[data-canvas-theme="light"] [data-canvas-home-tools] [data-canvas-settings-button] > button${FIXED}{background-color:rgb(255 255 255)!important}[data-canvas-theme="light"] [data-canvas-home-tools] [data-canvas-settings-button] > button${FIXED}:hover{background-color:rgb(243 243 243)!important}`;

/** The light stylesheet for the canvas's own rules. Exported for the tests. */
export function lightRules(rules: Iterable<{ selectorText: string; style: CSSStyleDeclaration }>): string {
  const out: string[] = [];
  for (const rule of rules) {
    if (!rule.selectorText || !rule.selectorText.includes(".") || rule.selectorText.includes("\\#fff")) continue;
    for (const family of ["chrome", "world", "pill", "foot"] as const) {
      const declarations: string[] = [];
      for (let i = 0; i < rule.style.length; i++) {
        const name = rule.style[i];
        const value = rule.style.getPropertyValue(name).trim();
        if (name === "--tw-shadow" && /rgba\(0,\s*0,\s*0|hsl\(0 0% 0%/.test(value) && family === "chrome") {
          out.push(...parts(rule.selectorText).map((one) => SHADOWS(one, value)));
          continue;
        }
        const kind = KINDS[name];
        if (!kind || (family === "pill" && kind !== "text") || (family === "foot" && kind !== "fill")) continue;
        const color = parse(value);
        if (!color) continue;
        const light = lightColor(color.rgb, kind, family);
        declarations.push(`${name}:${write(light, color.alpha)}`);
      }
      if (declarations.length) out.push(`${parts(rule.selectorText).map((one) => scoped(one, family)).join(",")}{${declarations.join(";")}}`);
    }
  }
  return [LIGHT_PROPERTIES, MENU_ABOVE_BARS, ...out, PART_USES, BUSY, ASK_UNAVAILABLE, HANDOFF_HOVER, EMPTY_CARD, HOME_CARD].join("\n");
}

/** Writes the light stylesheet once, from the canvas's stylesheets on this page, and makes Light and Match My Computer available. */
export function installLightTheme(): void {
  if (typeof document === "undefined" || document.getElementById("design-canvas-light")) return;
  const rules: CSSStyleRule[] = [];
  const walk = (list: CSSRuleList) => {
    for (const rule of Array.from(list)) {
      if (rule instanceof CSSStyleRule) rules.push(rule);
      else if ("cssRules" in rule && (rule as CSSGroupingRule).cssRules) walk((rule as CSSGroupingRule).cssRules);
    }
  };
  for (const sheet of Array.from(document.styleSheets)) {
    try {
      walk(sheet.cssRules);
    } catch {
      /* Another origin's sheet: not the canvas's. */
    }
  }
  const style = document.createElement("style");
  style.id = "design-canvas-light";
  style.textContent = lightRules(rules);
  document.head.appendChild(style);
  registerCanvasTheme("light");
}

/* Once, as the canvas's code loads, after its stylesheet: the first paint already knows the light theme. */
if (typeof window !== "undefined" && typeof document !== "undefined" && document.readyState !== "loading") installLightTheme();
else if (typeof document !== "undefined") document.addEventListener("DOMContentLoaded", () => installLightTheme(), { once: true });
