/**
 * design-canvas — the quality floor of an exploration option: measured faults that refuse a round, with or without a design skill.
 *
 * Run by the craft check (craft-check.mjs) when it is called with `--quality`, the round's way in (explore-round.mjs, the craft
 * check on the options' frames). The builder's own runs (explore-look.mjs) leave it off, so there every measure stays a note.
 * Every rule here is measured on the page as the browser draws it; nothing is judged by taste:
 *   - contrast: words need 4.5 to 1 against what is painted behind them, large words (24 px, or 18.66 px at weight 700 or more)
 *     included (WCAG 2 AA 1.4.3 for words, AAA 1.4.6 for large words; `QUALITY.contrast.large`); a field's placeholder is words too. The ground comes from the painted fills around the words, or
 *     from the page's own pixels under the words when a picture or a gradient sits behind them (craft-check.mjs `measurePage`);
 *   - icons that carry meaning (an svg or small picture in a control, or one with a name), WCAG 2 AA (1.4.11): their glyph needs 3 to
 *     1 against their ground, read from the page's pixels; a glyph under 4% of its box is not judged;
 *   - words and icons covered by an open sheet's or dialog's dim layer, inert, or outside an open modal are not measured;
 *   - gradient text (Impeccable's detector rule `gradient-text`);
 *   - a background gradient that none of the direction's references nor its look names, when the direction's references are known
 *     (a fade of one color to transparent, a scrim, is not counted);
 *   - more than two typefaces on one screen, icon fonts left out;
 *   - Impeccable's detector findings that measure the same faults (low contrast, gradient text), when it is installed and ran.
 * Emoji drawn as interface is refused by the craft check itself, with or without this file.
 * Every threshold is in QUALITY below. A failure is one line: the element's words and selector, what was measured, and what passes.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

import { contrastOf, contrastRatio, firstFamily, groundOf, hexOf, ICON_FONT, over, rgbaOf, RULES } from "./craft-check.mjs";

export const QUALITY = {
  /**
   * WCAG 2 AA, success criterion 1.4.3: `normal` for words, `large` for words of `largePx`, or `largeBoldPx` at `boldWeight`.
   * `large` is the one value a reviewer may change: 3 is AA, 4.5 is AAA for large text (1.4.6). It is set to 4.5: every text needs
   * 4.5 to 1 here, large text included.
   */
  contrast: { normal: 4.5, large: 4.5, largePx: 24, largeBoldPx: 18.66, boldWeight: 700 },
  /** WCAG 2 AA, success criterion 1.4.11: an icon that carries meaning, against its ground. `inkShare`: a color counted as ink. */
  icon: { need: 3, maxPx: 64, inkShare: 0.04, noiseShare: 0.01, most: 60 },
  /** A gradient counted as a background: at least `minPx` on each side, its stops at least `stepRgb` apart in some channel. */
  gradient: { minPx: 24, stepRgb: 12 },
  /** Typefaces on one screen. */
  families: { max: 2 },
  /** Impeccable detector rules that measure the faults above, refused like them. */
  impeccableRefused: ["low-contrast", "gradient-text"],
  /** Examples quoted per grouped line. */
  examples: 3,
  sources: { contrast: "WCAG 2: AA 1.4.3, AAA 1.4.6 for large text", icon: "WCAG 2 AA, 1.4.11", gradientText: "Impeccable: gradient text" },
};

/** The contrast rules craft-check.mjs `contrastOf` reads, at AA for every size. */
const AA = { ...RULES, contrast: { ...RULES.contrast, large: QUALITY.contrast.large, largePx: QUALITY.contrast.largePx, largeBoldPx: QUALITY.contrast.largeBoldPx, boldWeight: QUALITY.contrast.boldWeight, normal: QUALITY.contrast.normal, small: QUALITY.contrast.normal } };

/** The stop colors a computed `background-image` gradient names, as `[r, g, b, a]`. */
export function gradientStops(text) {
  return [...String(text ?? "").matchAll(/rgba?\([^)]*\)/g)].map((hit) => rgbaOf(hit[0])).filter(Boolean);
}

/** A gradient whose stops differ in color, not only in how transparent one color is (a fade or a scrim). */
export function visibleGradient(text, rules = QUALITY) {
  if (!/gradient\(/.test(String(text ?? ""))) return false;
  const stops = gradientStops(text).filter((one) => one[3] > 0.05);
  for (const a of stops) for (const b of stops) if ([0, 1, 2].some((k) => Math.abs(a[k] - b[k]) >= rules.gradient.stepRgb)) return true;
  return false;
}

/**
 * What a direction's references and look say for one page, as one text, or null when the direction is not known (no directions
 * file, or no direction of that id). `frameId` is the round's screen id, `<page>-<direction id>`.
 */
export function referencesOf({ canvasDir, slug, frameId }) {
  if (!canvasDir || !slug || !frameId) return null;
  const file = path.join(canvasDir, "project", "explore", slug, "directions.json");
  if (!existsSync(file)) return null;
  let parsed;
  try {
    parsed = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
  const directions = Array.isArray(parsed) ? parsed : parsed?.directions;
  if (!Array.isArray(directions)) return null;
  const direction = directions.find((one) => typeof one?.id === "string" && String(frameId).endsWith(`-${one.id}`));
  if (!direction) return null;
  const page = String(frameId).slice(0, -(direction.id.length + 1));
  const refs = (Array.isArray(direction.references) ? direction.references : []).filter((ref) => {
    if (!ref || typeof ref !== "object") return true;
    const pages = [...(typeof ref.page === "string" ? [ref.page] : []), ...(Array.isArray(ref.pages) ? ref.pages : [])];
    return pages.length === 0 || pages.includes(page);
  });
  return JSON.stringify({ references: refs, look: direction.look ?? null });
}

/** Impeccable's findings split: those that measure a refused fault, and the rest (notes). */
export function splitDetected(detected, rules = QUALITY) {
  const refused = [];
  const rest = [];
  for (const one of detected ?? []) {
    const id = String(one.antipattern ?? one.id ?? one.rule ?? "").toLowerCase();
    const byName = String(one.name ?? "").toLowerCase().replace(/\s+/g, "-");
    const hit = rules.impeccableRefused.some((rule) => id === rule || byName === rule || (rule === "low-contrast" && byName === "low-contrast-text"));
    (hit ? refused : rest).push(one);
  }
  return { refused, rest };
}

/**
 * The quality failures of one screen: `[{ rule, line }]`. `model` is a page read by craft-check.mjs `COLLECT` (and `measurePage`,
 * which adds `pixelGround` and `iconPixels`). `references` is `referencesOf`'s text, or null when unknown. `detected` is the part of
 * Impeccable's findings `splitDetected` refuses.
 */
export function qualityProblems(model, { references = null, detected = null, rules = QUALITY } = {}) {
  const els = model.els ?? [];
  const byIndex = new Map(els.map((el) => [el.i, el]));
  const parent = (el) => (el.p >= 0 ? byIndex.get(el.p) : null);
  const ancestors = function* (el) {
    for (let up = parent(el); up; up = parent(up)) yield up;
  };
  const opacityOf = (el) => {
    let op = Number(el.s?.op ?? 1);
    for (const up of ancestors(el)) op *= Number(up.s?.op ?? 1);
    return op;
  };
  const drawn = (el) => el.rect && el.rect[2] > 1 && el.rect[3] > 1 && el.s?.vis !== "hidden" && el.s?.clip !== true;
  const disabled = (el) => Boolean(el.a?.disabled) || [...ancestors(el)].some((up) => up.tag === "fieldset" && up.a?.disabled);
  const short = (words) => {
    const one = String(words ?? "").replace(/\s+/g, " ").trim();
    return one.length > 32 ? `${one.slice(0, 29)}...` : one;
  };
  const named = (el, words = el.text || el.label) => (short(words) ? `"${short(words)}" (${el.sel})` : el.sel);
  const most = rules.examples;
  const transparentFill = (el) => (rgbaOf(el.s?.tfc)?.[3] ?? 1) <= 0.05;
  const out = [];
  const groups = new Map();
  const group = (rule, key, el, line) => {
    const one = groups.get(`${rule}|${key}`) ?? { rule, line, els: [] };
    one.els.push(el);
    groups.set(`${rule}|${key}`, one);
  };

  /* Words, and placeholders, against what is painted behind them. */
  /* Words and icons under an open sheet's or dialog's dim layer, or made inert behind a modal, are not what a person reads (`cov`). */
  const texts = els.filter((el) => (el.text || el.ph?.text) && !el.cov && !el.inSvg && drawn(el) && opacityOf(el) > 0.05 && !disabled(el) && !ICON_FONT.test(firstFamily(el.s?.ff)));
  for (const el of texts) {
    if (transparentFill(el)) continue;
    const subjects = [];
    if (el.text) subjects.push({ el, words: el.text, kind: "words" });
    if (el.ph?.text && el.ph.color) subjects.push({ el: { ...el, s: { ...el.s, color: el.ph.color }, pixelGround: null }, words: el.ph.text, kind: "placeholder" });
    for (const { el: one, words, kind } of subjects) {
      const verdict = contrastOf(one, { ancestors, opacity: opacityOf(el), rules: AA });
      if (!verdict || verdict.ratio >= verdict.need - 0.005) continue;
      const key = `${hexOf(verdict.color)}|${hexOf(verdict.ground)}|${verdict.need}|${kind}`;
      group("contrast", key, { ...el, words }, (n, list) => {
        const ratio = verdict.ratio.toFixed(2);
        const what = kind === "placeholder" ? "the placeholder" : "the words";
        const size = verdict.large ? "large text" : "text";
        const examples = list.slice(0, most).map((item) => named(item, item.words));
        const subject = n === 1 ? `${what} ${examples[0]}` : `${n} texts (${examples.join(", ")}${n > most ? ", ..." : ""})`;
        return `${subject}: ${hexOf(verdict.color)} on ${hexOf(verdict.ground)} is ${ratio} to 1; ${size} needs ${verdict.need} to 1 (${rules.sources.contrast})`;
      });
    }
  }

  /* Icons that carry meaning, from the page's pixels: their ink against their ground. */
  for (const el of els) {
    const pixels = el.iconPixels;
    if (!Array.isArray(pixels) || pixels.length === 0 || el.cov || !drawn(el) || disabled(el)) continue;
    /* The ground is the fills' color when the pixels show it, else the color most of the icon's box is painted in. */
    const known = groundOf(el, ancestors);
    const seen = known && pixels.find((one) => Math.max(...[0, 1, 2].map((k) => Math.abs(one.color[k] - known[k]))) <= 24);
    const ground = seen ? known : [...pixels[0].color.slice(0, 3), 1];
    /* Ink is a color of the box other than its ground; a box with none shows no icon to judge (an empty one is the craft check's). */
    const apart = (one) => Math.max(...[0, 1, 2].map((k) => Math.abs(one.color[k] - ground[k]))) > 24;
    /* The glyph is the ink that stands out most; a glyph under `inkShare` of the box is too little to read, so it is not judged by its
       plate or its edges. */
    const glyph = pixels
      .filter((one) => one.share >= rules.icon.noiseShare && apart(one))
      .sort((a, b) => contrastRatio([...b.color, 1], ground) - contrastRatio([...a.color, 1], ground))[0];
    if (!glyph || glyph.share < rules.icon.inkShare) continue;
    const ink = [...glyph.color.slice(0, 3), 1];
    const best = contrastRatio(ink, ground);
    if (best >= rules.icon.need - 0.005) continue;
    group("icon", `${hexOf(ink)}|${hexOf(ground)}`, el, (n, list) => {
      const subject = n === 1 ? `the icon ${named(list[0])}` : `${n} icons (${list.slice(0, most).map((item) => named(item)).join(", ")}${n > most ? ", ..." : ""})`;
      return `${subject}: ${hexOf(ink)} on ${hexOf(ground)} is ${best.toFixed(2)} to 1; an icon that carries meaning needs ${rules.icon.need} to 1 (${rules.sources.icon})`;
    });
  }

  /* Gradient text: a gradient painted through the words. */
  const descendantsText = (el) => {
    const words = [];
    for (const one of els) {
      if (!one.text) continue;
      for (let up = one; up; up = parent(up))
        if (up === el) {
          words.push(one.text);
          break;
        }
    }
    return words.join(" ");
  };
  for (const el of els) {
    if (!el.s?.btc || !/gradient\(/.test(String(el.s?.bgg ?? "")) || !drawn(el)) continue;
    const words = descendantsText(el);
    if (!words) continue;
    const gradient = String(el.s.bgg).slice(0, 80);
    group("gradient-text", el.sel, { ...el, words }, (n, list) => {
      const subject = n === 1 ? `the words ${named(list[0], list[0].words)} are` : `${n} texts (${list.slice(0, most).map((item) => named(item, item.words)).join(", ")}) are`;
      return `${subject} painted with a gradient (${gradient}${String(el.s.bgg).length > 80 ? "..." : ""}): set them in one solid color; emphasis comes from weight or size (${rules.sources.gradientText})`;
    });
  }

  /* A background gradient none of the direction's references names, when they are known. */
  if (typeof references === "string" && !/gradient/i.test(references))
    for (const el of els) {
      if (el.s?.btc || el.inSvg || !drawn(el) || opacityOf(el) <= 0.05) continue;
      if (el.rect[2] < rules.gradient.minPx || el.rect[3] < rules.gradient.minPx || !visibleGradient(el.s?.bgg, rules)) continue;
      const gradient = String(el.s.bgg).slice(0, 80);
      group("gradient", `${el.sel}|${gradient}`, el, (n, list) => {
        const subject = n === 1 ? named(list[0]) : `${n} elements (${list.slice(0, most).map((item) => named(item)).join(", ")})`;
        return `${subject} ${n === 1 ? "paints" : "paint"} a gradient background (${gradient}${String(el.s.bgg).length > 80 ? "..." : ""}, ${Math.round(el.rect[2])} by ${Math.round(el.rect[3])} px) that none of this direction's references or its look names: paint it one solid color, or take the gradient from a reference that has it`;
      });
    }

  for (const one of groups.values()) out.push({ rule: one.rule, line: one.line(one.els.length, one.els) });

  /* Typefaces on one screen. */
  const families = new Map();
  for (const el of texts) {
    if (!el.text) continue;
    const family = firstFamily(el.s?.ff);
    if (!family || ICON_FONT.test(family)) continue;
    if (!families.has(family)) families.set(family, el);
  }
  if (families.size > rules.families.max)
    out.push({
      rule: "families",
      line: `${families.size} typefaces on one screen (${[...families.entries()].map(([family, el]) => `${family} on ${named(el)}`).join(", ")}): use ${rules.families.max} at most, a display face and a text face`,
    });

  /* Impeccable's findings that measure the same faults. */
  const findings = new Map();
  for (const one of detected ?? []) {
    const key = `${one.name}|${one.snippet ?? ""}`;
    if (!findings.has(key)) findings.set(key, { ...one, places: [] });
    findings.get(key).places.push(one.selector ?? "the page");
  }
  for (const one of findings.values()) {
    const places = [...new Set(one.places)];
    const why = String(one.description ?? "").split(/(?<=\.)\s/)[0];
    out.push({ rule: "impeccable", line: `Impeccable: ${one.name}: ${one.snippet ? `${one.snippet} ` : ""}(${places.length > most ? `${places.length} places: ${places.slice(0, most).join(", ")}, ...` : places.join(", ")})${why ? `: ${why}` : ""}` });
  }
  return out;
}

/**
 * The elements whose pixels are read as icons, in the page (`page.evaluate`): an svg, or a picture at most `maxPx` on each side,
 * inside a control or named (`aria-label`, `role="img"` with a name, `alt`). Each gets `data-quality-icon`; returns their craft
 * indexes (`data-craft-i`). Runs after `COLLECT`, which numbered the elements.
 */
export function ICON_SUSPECTS(maxPx) {
  const found = [];
  const controls = "button, a[href], [role=button], [role=link], [role=tab], [role=menuitem], label, summary";
  for (const el of document.querySelectorAll("svg, img")) {
    if (el.parentElement?.closest("svg")) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 6 || r.height < 6 || r.width > maxPx || r.height > maxPx) continue;
    const named = el.getAttribute("aria-label") || el.getAttribute("alt") || (el.getAttribute("role") === "img" && el.getAttribute("aria-label"));
    const inControl = el.closest(controls);
    if (!named && !inControl) continue;
    if (el.getAttribute("aria-hidden") === "true" && !inControl) continue;
    /* An icon beside words in its control is decoration of those words; the words carry the meaning. */
    if (inControl && inControl.textContent.trim() && !named) continue;
    const at = el.getAttribute("data-craft-i");
    if (at !== null) found.push(Number(at));
  }
  return found;
}
