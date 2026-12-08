/**
 * design-canvas — the quality floor of an exploration option: measured faults that refuse a round, with or without a design skill.
 *
 * Run by the craft check (craft-check.mjs) when it is called with `--quality`: by the builder's look check (explore-look.mjs),
 * where its lines are to fix, and by the round (explore-round.mjs), where what is still left is listed per option and blocks nothing.
 * Every rule here is measured on the page as the browser draws it; nothing is judged by taste:
 *   - contrast: words need 4.5 to 1 against what is painted behind them, large words (24 px, or 18.66 px at weight 700 or more)
 *     included, and 7 to 1 under 14 px (WCAG 2 AA 1.4.3 for words, AAA 1.4.6 for large words; `QUALITY.contrast.large`); a field's placeholder is words too. The ground comes from the painted fills around the words, or
 *     from the page's own pixels under the words when a picture or a gradient sits behind them (craft-check.mjs `measurePage`);
 *   - icons that carry meaning (an svg or small picture in a control, or one with a name), WCAG 2 AA (1.4.11): their glyph needs 3 to
 *     1 against their ground, read from the page's pixels; a glyph under 4% of its box is not judged;
 *   - words and icons covered by an open sheet's or dialog's dim layer, inert, or outside an open modal are not measured;
 *   - gradient text (Impeccable's detector rule `gradient-text`), unless the direction's references show a gradient;
 *   - a background gradient that none of the direction's references (their plan lines and the notes beside their pictures) nor its look names, when the direction's references are known
 *     (a fade of one color to transparent, a scrim, is not counted);
 *   - more than two typefaces on one screen, icon fonts left out;
 *   - Impeccable's detector findings that measure the same faults (low contrast, gradient text), when it is installed and ran.
 * When the page marks an option's part (`data-explore-state`, craft-check.mjs `judgedOf`), the rules on single elements (contrast,
 * icons, gradients, controls nobody can see, blocks touching) look only inside it; the typeface count reads the whole screen. A
 * color that cannot be read (css-color.mjs reads every form a browser reports) is never counted as a fault.
 * Emoji drawn as interface is refused by the craft check itself, with or without this file.
 * Every threshold is in QUALITY below. A failure is one line: the element's words and selector, what was measured, and what passes.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

import { contrastOf, contrastRatio, firstFamily, groundOf, hexOf, ICON_FONT, isControl, judgedOf, over, RULES } from "./craft-check.mjs";
import { colorsIn, rgbaOf } from "./css-color.mjs";

export const QUALITY = {
  /**
   * WCAG 2 AA, success criterion 1.4.3: `normal` for words, `large` for words of `largePx`, or `largeBoldPx` at `boldWeight`.
   * `large` is the one value a reviewer may change: 3 is AA, 4.5 is AAA for large text (1.4.6). It is set to 4.5: every text needs
   * 4.5 to 1 here, large text included. Words under `normalPx`, smaller than body size, need `small` (WCAG AAA 1.4.6, Impeccable).
   */
  contrast: { normal: 4.5, large: 4.5, largePx: 24, largeBoldPx: 18.66, boldWeight: 700, small: 7, normalPx: 14 },
  /** WCAG 2 AA, success criterion 1.4.11: an icon that carries meaning, against its ground. `inkShare`: a color counted as ink. */
  icon: { need: 3, maxPx: 64, inkShare: 0.04, noiseShare: 0.01, most: 60 },
  /** A gradient counted as a background: at least `minPx` on each side, its stops at least `stepRgb` apart in some channel. */
  gradient: { minPx: 24, stepRgb: 12 },
  /** Typefaces on one screen. */
  families: { max: 2 },
  /**
   * Blocks: two painted blocks (or a painted block and a line of words) that neither holds the other and that overlap, or touch
   * edge to edge, by more than `overlapPx`, along at least `sharePart` of the smaller one's side. A control stands out when its
   * fill or border is at least `standOut` apart in a channel from what is behind it, or its words reach `wordsNeed` against it.
   */
  blocks: { overlapPx: 1, sharePart: 0.5, minPx: 8 },
  control: { standOut: 12, wordsNeed: 3 },
  /** Impeccable detector rules that measure the faults above, refused like them. */
  impeccableRefused: ["low-contrast", "gradient-text"],
  /** Examples quoted per grouped line. */
  examples: 3,
  sources: { contrast: "WCAG 2: AA 1.4.3, AAA 1.4.6 for large text", icon: "WCAG 2 AA, 1.4.11", gradientText: "Impeccable: gradient text" },
};

/** The contrast rules craft-check.mjs `contrastOf` reads: 7 to 1 under body size, 4.5 to 1 for every other size. */
const AA = { ...RULES, contrast: { ...RULES.contrast, ...QUALITY.contrast } };

/** The stop colors a computed `background-image` gradient names, as `[r, g, b, a]`. */
export function gradientStops(text) {
  return colorsIn(text);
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
  return JSON.stringify({ references: refs, look: direction.look ?? null, seen: referenceNotes({ canvasDir, slug, references: direction.references }) });
}

/**
 * What the notes beside the reference pictures say each of a direction's pictures shows (`evidence/<slug>/references/<page>/
 * notes.md`, the line that names the picture's file), on every page: a treatment one of its pictures shows belongs to the
 * direction even where its plan does not name it.
 */
export function referenceNotes({ canvasDir, slug, references }) {
  const lines = [];
  for (const ref of Array.isArray(references) ? references : []) {
    const file = typeof ref === "string" ? ref : typeof ref?.ref === "string" ? ref.ref : null;
    if (!file) continue;
    const notes = path.join(canvasDir, "evidence", slug, path.dirname(file), "notes.md");
    if (!existsSync(notes)) continue;
    const name = path.basename(file).replace(/\.[a-z0-9]+$/i, "");
    let text = "";
    try {
      text = readFileSync(notes, "utf8");
    } catch {
      continue;
    }
    const line = text.split("\n").find((one) => one.replace(/^[\s*-]+/, "").startsWith(`${name}:`) || one.includes(path.basename(file)));
    if (line) lines.push(line.trim());
  }
  return lines;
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
  /* Inside the option's marked part when the page has one, else the whole page. */
  const judged = judgedOf(model);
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
    if (!judged(el) || transparentFill(el)) continue;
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
        const size = verdict.large ? "large text" : verdict.small ? `text under ${rules.contrast.normalPx} px` : "text";
        const examples = list.slice(0, most).map((item) => named(item, item.words));
        const subject = n === 1 ? `${what} ${examples[0]}` : `${n} texts (${examples.join(", ")}${n > most ? ", ..." : ""})`;
        return `${subject}: ${hexOf(verdict.color)} on ${hexOf(verdict.ground)} is ${ratio} to 1; ${size} needs ${verdict.need} to 1 (${rules.sources.contrast})`;
      });
    }
  }

  /* Icons that carry meaning, from the page's pixels: their ink against their ground. */
  for (const el of els) {
    const pixels = el.iconPixels;
    if (!Array.isArray(pixels) || pixels.length === 0 || !judged(el) || el.cov || !drawn(el) || disabled(el)) continue;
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
  /* A gradient one of the direction's reference pictures shows (its notes or its plan say so) is the direction's own treatment. */
  const referenceGradient = typeof references === "string" && /gradient/i.test(references);
  for (const el of referenceGradient ? [] : els) {
    if (!judged(el) || !el.s?.btc || !/gradient\(/.test(String(el.s?.bgg ?? "")) || !drawn(el)) continue;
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
      if (!judged(el) || el.s?.btc || el.inSvg || !drawn(el) || opacityOf(el) <= 0.05) continue;
      if (el.rect[2] < rules.gradient.minPx || el.rect[3] < rules.gradient.minPx || !visibleGradient(el.s?.bgg, rules)) continue;
      const gradient = String(el.s.bgg).slice(0, 80);
      group("gradient", `${el.sel}|${gradient}`, el, (n, list) => {
        const subject = n === 1 ? named(list[0]) : `${n} elements (${list.slice(0, most).map((item) => named(item)).join(", ")})`;
        return `${subject} ${n === 1 ? "paints" : "paint"} a gradient background (${gradient}${String(el.s.bgg).length > 80 ? "..." : ""}, ${Math.round(el.rect[2])} by ${Math.round(el.rect[3])} px) that none of this direction's references or its look names: paint it one solid color, or take the gradient from a reference that has it`;
      });
    }

  for (const one of groups.values()) out.push({ rule: one.rule, line: one.line(one.els.length, one.els) });
  out.push(...blockProblems(model, { ancestorsOf: ancestors, parent, drawn, opacityOf, named, rules, judged }));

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
    if (referenceGradient && /gradient/i.test(String(one.antipattern ?? one.id ?? one.name ?? ""))) continue;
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

/**
 * Separate blocks with no room between them, and controls nobody can see, on one built screen: `[{ rule, line }]`.
 *   - "touching": two blocks that neither holds the other (a painted box: a fill or border that stands out from what is behind
 *     it, or a shadow; or a line of words) overlapping, or meeting edge to edge with no gap, along at least half the smaller one's
 *     side. Repeated siblings of one kind (rows of one list, segments of one control) are left out, and blocks are compared only within one layer (the page, or one fixed sheet or bar);
 *   - "invisible control": a button, link or field with no fill, border or shadow that stands out from what is behind it, no
 *     picture or icon in it, and no words that reach 3 to 1 against it.
 * Both look only at elements `judged` says are the option's (craft-check.mjs `judgedOf`: its marked part, or the whole page), and a
 * control whose colors cannot be read is not judged. `ancestorsOf`, `parent`, `drawn`, `opacityOf` and `named` are
 * `qualityProblems`'s helpers.
 */
export function blockProblems(model, { ancestorsOf, parent, drawn, opacityOf, named, rules = QUALITY, judged = judgedOf(model) }) {
  const els = model.els ?? [];
  const out = [];
  const apart = (a, b) => [0, 1, 2].some((k) => Math.abs(a[k] - b[k]) >= rules.control.standOut);
  const behind = (el) => {
    const up = parent(el);
    return up ? (groundOf(up, ancestorsOf) ?? null) : [255, 255, 255, 1];
  };
  /* The layer an element scrolls with: its nearest fixed or sticky box (a sheet, a bar), or the page itself. Blocks are compared
     only within one layer, so a bar over scrolling content is not a fault, while two parts inside one sheet still are. */
  const layerOf = (el) => [el, ...ancestorsOf(el)].find((one) => one.s?.pos === "fixed" || one.s?.pos === "sticky")?.i ?? -1;
  const shows = (el) => drawn(el) && !el.cov && !el.inSvg && opacityOf(el) > 0.05 && el.tag !== "html" && el.tag !== "body";
  const standsOut = (el, ground) => {
    if (el.s?.sh || el.s?.bgi) return true;
    const fill = rgbaOf(el.s?.bg);
    if (fill && fill[3] > 0.05 && ground && apart(over(fill, ground), ground)) return true;
    const edge = rgbaOf(el.s?.bc);
    if (Number(el.s?.bw) > 0 && (!edge || (edge[3] > 0.05 && (!ground || apart(over(edge, ground), ground))))) return true;
    return false;
  };
  const unreadable = (el) =>
    (el.s?.bg && !rgbaOf(el.s.bg)) || (Number(el.s?.bw) > 0 && el.s?.bc && !rgbaOf(el.s.bc)) || (el.text && el.s?.color && !rgbaOf(el.s.color));
  const kids = new Map();
  for (const el of els) if (el.p >= 0) (kids.get(el.p) ?? kids.set(el.p, []).get(el.p)).push(el);
  const inside = (el) => {
    const all = [];
    const walk = (one) => (kids.get(one.i) ?? []).forEach((kid) => (all.push(kid), walk(kid)));
    walk(el);
    return all;
  };

  /* Controls nobody can see. */
  for (const el of els) {
    if (!judged(el) || !isControl(el) || !shows(el) || el.a?.disabled || el.a?.type === "hidden") continue;
    if (el.rect[2] < rules.blocks.minPx || el.rect[3] < rules.blocks.minPx) continue;
    const ground = behind(el);
    if (!ground || standsOut(el, ground)) continue;
    /* A control under an open sheet's dim layer, or behind a modal, is not what a person sees now. */
    if (inside(el).some((one) => one.cov)) continue;
    const within = [el, ...inside(el)].filter(shows);
    /* A fill, border or word color that cannot be read cannot be judged. */
    if (within.some(unreadable)) continue;
    if (within.some((one) => one !== el && standsOut(one, ground))) continue;
    /* An icon drawn by an element of its own (a font glyph or a mask the page reads as an empty element) is content too. */
    if (within.some((one) => one !== el && !one.text)) continue;
    /* A control set inside a box that stands out and is little bigger than it (a field in its pill) is seen as that box. */
    {
      let up = parent(el);
      let box = null;
      for (let k = 0; up && k < 3 && !box; k += 1, up = parent(up)) if (standsOut(up, behind(up))) box = up;
      if (box && box.rect[2] * box.rect[3] <= 4 * el.rect[2] * el.rect[3]) continue;
    }
    const hint = rgbaOf(el.ph?.color);
    if (el.ph?.text && hint && contrastRatio(over(hint, ground), ground) >= rules.control.wordsNeed) continue;
    if (within.some((one) => ["svg", "img", "canvas", "video", "picture"].includes(one.tag) || ICON_FONT.test(firstFamily(one.s?.ff)) || one.s?.bgi)) continue;
    const words = within.filter((one) => one.text);
    if (words.some((one) => {
      const color = rgbaOf(one.s?.color);
      return color && contrastRatio(over(color, ground), ground) >= rules.control.wordsNeed;
    })) continue;
    out.push({ rule: "invisible", line: `${named(el)} has no fill, border or words that stand out from what is behind it (${hexOf(ground)}), so nobody can see it is there: give it a fill, a border or words in a color that reads` });
  }

  /* Separate blocks touching or overlapping. */
  const blocks = els.filter((el) => judged(el) && shows(el) && el.rect[2] >= rules.blocks.minPx && el.rect[3] >= rules.blocks.minPx && (el.text || standsOut(el, behind(el))));
  const holds = (a, b) => [...ancestorsOf(b)].includes(a);
  /* Siblings of one kind (rows of one list, segments of one control, a row and the same row marked over): one class in common,
     or the same tag when neither has a class. */
  const classes = (el) => (String(el.sel).match(/\.[\w-]+/g) ?? []).map((one) => one.slice(1));
  const sameKind = (a, b) => {
    const [ca, cb] = [classes(a), classes(b)];
    return ca.length || cb.length ? ca.some((one) => cb.includes(one)) : a.tag === b.tag;
  };
  const seen = new Set();
  for (let x = 0; x < blocks.length; x += 1)
    for (let y = x + 1; y < blocks.length; y += 1) {
      const a = blocks[x];
      const b = blocks[y];
      if (layerOf(a) !== layerOf(b) || holds(a, b) || holds(b, a) || (a.p === b.p && sameKind(a, b))) continue;
      if (a.text && b.text && !standsOut(a, behind(a)) && !standsOut(b, behind(b))) continue;
      const [ax, ay, aw, ah] = a.rect;
      const [bx, by, bw, bh] = b.rect;
      const across = Math.min(ax + aw, bx + bw) - Math.max(ax, bx);
      const down = Math.min(ay + ah, by + bh) - Math.max(ay, by);
      const share = rules.blocks.sharePart;
      const overlap = across > rules.blocks.overlapPx && down > rules.blocks.overlapPx;
      const stacked = Math.abs(down) <= 0.5 && across >= share * Math.min(aw, bw);
      const side = Math.abs(across) <= 0.5 && down >= share * Math.min(ah, bh);
      if (!overlap && !stacked && !side) continue;
      const key = `${a.sel}|${b.sel}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({
        rule: "touching",
        line: overlap
          ? `${named(a)} and ${named(b)} overlap by ${Math.round(Math.min(across, aw, bw))} by ${Math.round(Math.min(down, ah, bh))} px: separate blocks need room between them, so move one off the other`
          : `${named(a)} and ${named(b)} touch with no gap: separate blocks need room between them, so give them space`,
      });
    }
  return out;
}
