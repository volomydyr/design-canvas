/**
 * design-canvas — how a plain app's class looks, read from its stylesheet: its fill, text color, corner radius, padding, ring
 * (an inset box-shadow or a border) and type, each resolved through the stylesheet's custom properties. A part's variants are its
 * base class with one or two of the modifiers its stylesheet writes beside it (`.btn.primary`, `.btn.quiet.small`).
 *
 *   classStyles(css)                     -> { looks: { [class]: look }, variants: { [class]: [{ modifiers, look }] } }
 *   sameLook(a, b)                       -> whether two looks are one, within small differences
 *
 * Two looks are one when their fills, text colors and rings are the same colors to a small distance (a hex digit or two, as a
 * color picked by eye from another), their corners and padding within 4 pixels, and their type within 2 pixels and one weight.
 * What one look leaves unset (its type size, inherited) is not held against the other.
 *
 * Only `node:` modules are imported. DELETE WITH: the design-canvas/ folder.
 */
import { parseCss, selectorParts } from "./css.mjs";

/** How far two colors may be, summed over red, green and blue, and still be one color picked twice. */
export const COLOR_NEAR = 24;
/** How far corners and padding may be, in pixels. */
export const SIZE_NEAR = 4;

const NAMED = { white: [255, 255, 255], black: [0, 0, 0] };
/** A color as `[r, g, b]` (an alpha under 1 laid over white), null for none or one this reader does not know. */
export function colorOf(text) {
  const value = String(text ?? "").trim().toLowerCase();
  if (!value || value === "transparent" || value === "none" || value === "inherit" || value === "currentcolor") return null;
  if (NAMED[value]) return NAMED[value];
  const hex = /^#([0-9a-f]{3,8})$/.exec(value)?.[1];
  if (hex) {
    const full = hex.length <= 4 ? [...hex].map((one) => one + one).join("") : hex;
    const alpha = full.length === 8 ? Number.parseInt(full.slice(6, 8), 16) / 255 : 1;
    return over([0, 2, 4].map((at) => Number.parseInt(full.slice(at, at + 2), 16)), alpha);
  }
  const rgb = /^rgba?\(([^)]*)\)$/.exec(value)?.[1];
  if (rgb) {
    const parts = rgb.split(/[\s,/]+/).filter(Boolean).map(Number.parseFloat);
    if (parts.length < 3 || parts.slice(0, 3).some(Number.isNaN)) return null;
    return over(parts.slice(0, 3), parts.length > 3 && !Number.isNaN(parts[3]) ? parts[3] : 1);
  }
  return null;
}
/** A color with its alpha laid over white, rounded. */
const over = (rgb, alpha) => rgb.map((one) => Math.round(one * alpha + 255 * (1 - alpha)));
/** The first color in a value (`inset 0 0 0 1px #ddd`, `1px solid var(--line)`), once its custom properties are resolved. */
const firstColor = (value) => {
  for (const token of String(value ?? "").match(/#[0-9a-fA-F]{3,8}\b|rgba?\([^)]*\)|\b(?:white|black|transparent)\b/g) ?? []) {
    const color = colorOf(token);
    if (color || token === "transparent") return color;
  }
  return null;
};
/** A length in pixels (`16px`, `0`), a share of the size (`50%`, `999px`) as a large radius; null for none. */
const px = (text) => {
  const value = String(text ?? "").trim();
  if (/%$/.test(value)) return 999;
  const number = Number.parseFloat(value);
  return Number.isNaN(number) ? null : number;
};
/** Padding as `[top, right, bottom, left]` from its shorthand. */
const sides = (text) => {
  const list = String(text ?? "").trim().split(/\s+/).map((one) => px(one) ?? 0);
  const [t = 0, r = t, b = t, l = r] = list;
  return [t, r, b, l];
};

/** A rule's declarations with the stylesheet's custom properties put in (`var(--accent)` is `#2E6E72`), a few levels deep. */
const resolve = (value, vars) => {
  let out = String(value ?? "");
  for (let depth = 0; depth < 5 && out.includes("var("); depth += 1) out = out.replace(/var\(\s*(--[\w-]+)\s*(?:,\s*([^()]*))?\)/g, (whole, name, fallback) => vars[name] ?? fallback ?? "");
  return out;
};

/** A look from declarations (later ones win): `{ fill, text, ring, radius, padding, size, weight }`, each null when unset. */
function lookOf(decls, vars) {
  const get = (prop) => {
    const found = decls.filter(([name]) => name === prop).at(-1);
    return found ? resolve(found[1], vars).replace(/\s*!important\s*$/, "") : null;
  };
  const background = get("background-color") ?? get("background");
  const shadow = get("box-shadow");
  const border = get("border");
  return {
    fill: background ? firstColor(background) : null,
    text: get("color") ? colorOf(get("color")) : null,
    ring: shadow && /\binset\b/.test(shadow) ? firstColor(shadow) : border && !/^(?:0|none)\b/.test(border.trim()) ? firstColor(border) : null,
    radius: px(get("border-radius")?.split(/\s+/)[0]) ?? 0,
    padding: get("padding") ? sides(get("padding")) : [0, 0, 0, 0],
    size: px(get("font-size")),
    weight: get("font-weight") ? Number.parseFloat(get("font-weight").replace(/^bold$/, "700").replace(/^normal$/, "400")) : null,
  };
}

/**
 * Every class's look from its own rules (a rule whose subject is that class alone, in no state and no other context), and every
 * variant a base class has (the base with one modifier, or two written together or each on its own), from the stylesheets
 * (`[{ file, text }]`, as `productCss` gives them). Rules inside @media are read as the page's first width reads them: left out.
 */
export function classStyles(css) {
  const vars = {};
  const own = new Map();
  const compound = new Map();
  for (const sheet of css)
    for (const rule of parseCss(sheet.text)) {
      if (rule.at.length > 0) continue;
      for (const selector of rule.selectors) {
        if (/^:root$|^html$/.test(selector.trim())) {
          for (const [name, value] of rule.decls ?? []) if (name.startsWith("--")) vars[name] = value;
          continue;
        }
        const parts = selectorParts(selector);
        if (parts.context || parts.subject.tag || parts.subject.states.length > 0 || /[:[]/.test(selector)) continue;
        const classes = parts.subject.classes;
        if (classes.length === 1) own.set(classes[0], [...(own.get(classes[0]) ?? []), ...(rule.decls ?? [])]);
        else if (classes.length > 1) {
          const key = [...classes].sort().join(".");
          compound.set(key, [...(compound.get(key) ?? []), ...(rule.decls ?? [])]);
        }
      }
    }
  const looks = {};
  for (const [name, decls] of own) looks[name] = lookOf(decls, vars);
  const variants = {};
  for (const key of compound.keys())
    for (const base of key.split(".")) {
      if (!own.has(base)) continue;
      const mods = key.split(".").filter((one) => one !== base);
      if (mods.some((one) => own.has(one))) continue;
      (variants[base] ??= new Set()).add(JSON.stringify(mods.sort()));
    }
  /* Pairs of modifiers the stylesheet writes on their own: a small quiet button is the quiet one, small. */
  const out = {};
  for (const [base, found] of Object.entries(variants)) {
    const singles = [...found].map((one) => JSON.parse(one)).filter((mods) => mods.length === 1).map((mods) => mods[0]);
    const all = new Set(found);
    for (let a = 0; a < singles.length; a += 1) for (let b = a + 1; b < singles.length; b += 1) all.add(JSON.stringify([singles[a], singles[b]].sort()));
    out[base] = [...all]
      .map((one) => JSON.parse(one))
      .filter((mods) => mods.length <= 2)
      .map((mods) => {
        const decls = [...own.get(base)];
        for (const mod of mods) decls.push(...(compound.get([base, mod].sort().join(".")) ?? []));
        if (mods.length === 2) decls.push(...(compound.get([base, ...mods].sort().join(".")) ?? []));
        return { modifiers: mods, look: lookOf(decls, vars) };
      });
  }
  return { looks, variants: out };
}

const distance = (a, b) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]);
/** Two colors, or two that are none, are one; a color and none are not. */
const sameColor = (a, b) => (a === null || b === null ? a === b : distance(a, b) <= COLOR_NEAR);

/** Whether two looks are one, within small differences (see the header). A look with neither fill nor text color is no look. */
export function sameLook(a, b) {
  if (!a || !b || (!a.fill && !a.text) || (!b.fill && !b.text)) return false;
  if (!sameColor(a.fill, b.fill) || !sameColor(a.ring, b.ring)) return false;
  if (a.text && b.text && distance(a.text, b.text) > COLOR_NEAR) return false;
  if (Boolean(a.text) !== Boolean(b.text) && (a.fill || b.fill)) return false;
  if (Math.abs(a.radius - b.radius) > SIZE_NEAR) return false;
  if (a.padding.some((side, at) => Math.abs(side - b.padding[at]) > SIZE_NEAR)) return false;
  if (a.size !== null && b.size !== null && Math.abs(a.size - b.size) > 2) return false;
  if (a.weight !== null && b.weight !== null && Math.abs(a.weight - b.weight) > 100) return false;
  return true;
}
