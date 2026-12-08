/**
 * design-canvas — what a drawn page is made of, read from the page itself: its words and where they sit, its visual world (the
 * type, the colors, the icons and the containers it draws with) and the two faults no designer hands over (words in the color of
 * what is behind them, and a word broken across two lines).
 *
 *   snapshotOf(page)            the page as the browser holds it, through the DevTools protocol, out of the page's own reach
 *   readPage(tree, { region })  `{ width, blocks, boxes, icons, background, faults }`, the whole page and, marked, its region
 *   worldOf(read)               the visual world: heading and body fonts, type sizes, surface, text and accent colors, icons,
 *                               corners and how much of the content sits on containers
 *   sameWorld(a, b)             the aspects two worlds share, in design words
 *   worldProblems(...)          the round's lines: a new design that keeps today's world or a sibling's; a restructure that brings
 *                               a font or a color the product's look does not have
 *   faultLines(read, ...)       the round's lines for the two faults
 *
 * Every measure works on any web page the canvas photographs: a plain app's screen, a React, Vue or Svelte page, a Next route.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import path from "node:path";
import { fileURLToPath } from "node:url";

import { rgbaOf } from "./css-color.mjs";

/** The computed styles a snapshot keeps for each drawn node. */
export const SNAP_STYLES = [
  "display",
  "visibility",
  "opacity",
  "font-size",
  "font-weight",
  "font-family",
  "color",
  "background-color",
  "background-image",
  "border-top-width",
  "border-top-color",
  "border-top-left-radius",
  "box-shadow",
  "mask-image",
  "-webkit-mask-image",
];

/** The page through the DevTools protocol: `{ nodes, root }` (`treeOf`). */
export async function snapshotOf(page) {
  const cdp = await page.context().newCDPSession(page);
  try {
    return treeOf(await cdp.send("DOMSnapshot.captureSnapshot", { computedStyles: SNAP_STYLES }));
  } finally {
    await cdp.detach().catch(() => undefined);
  }
}

/**
 * A DOM snapshot as a tree: each node `{ i, type, tag, value, attrs, children, parent, backend, input, layout }`, `layout`
 * `{ box: [x, y, w, h], styles }` for a drawn node, and for a drawn text node `lines`: its boxes, one per line it is set on, with
 * the characters each holds (`{ box, start, length }`). Comments, whitespace-only words and pseudo-elements are left out.
 */
export function treeOf(snap) {
  const strings = snap.strings;
  const doc = snap.documents[0];
  const raw = doc.nodes;
  const str = (at) => (typeof at === "number" && at >= 0 ? strings[at] : null);
  const pseudo = new Set(raw.pseudoType?.index ?? []);
  const values = new Map((raw.inputValue?.index ?? []).map((at, k) => [at, str(raw.inputValue.value[k])]));
  const checked = new Set(raw.inputChecked?.index ?? []);
  const nodes = raw.nodeName.map((name, i) => {
    const attrs = {};
    const pairs = raw.attributes?.[i] ?? [];
    for (let k = 0; k + 1 < pairs.length; k += 2) attrs[str(pairs[k])] = str(pairs[k + 1]);
    return {
      i,
      type: raw.nodeType[i],
      tag: raw.nodeType[i] === 1 ? String(str(name)).toLowerCase() : null,
      value: raw.nodeType[i] === 3 ? (str(raw.nodeValue[i]) ?? "") : null,
      attrs,
      children: [],
      parent: null,
      backend: raw.backendNodeId?.[i] ?? null,
      input: values.has(i) || checked.has(i) ? { value: values.get(i) ?? null, checked: checked.has(i) } : null,
      layout: null,
    };
  });
  const layout = doc.layout;
  const byLayout = new Map();
  layout.nodeIndex.forEach((at, k) => {
    nodes[at].layout = { box: layout.bounds[k], styles: Object.fromEntries(SNAP_STYLES.map((key, j) => [key, str(layout.styles[k]?.[j])])) };
    byLayout.set(k, nodes[at]);
  });
  const boxes = doc.textBoxes;
  if (boxes?.layoutIndex)
    boxes.layoutIndex.forEach((k, at) => {
      const node = byLayout.get(k);
      if (node) (node.lines ??= []).push({ box: boxes.bounds[at], start: boxes.start[at], length: boxes.length[at] });
    });
  raw.parentIndex.forEach((parent, i) => {
    const node = nodes[i];
    if (parent < 0 || pseudo.has(i)) return;
    if (node.type !== 1 && node.type !== 3) return;
    if (node.type === 3 && !node.value.trim()) return;
    node.parent = nodes[parent];
    nodes[parent].children.push(node);
  });
  return { nodes, root: nodes[0] };
}

/* ------------------------------------------------------------------ colors */

/* Every color the page reports (rgb, hex, hsl, hwb, lab, lch, oklab, oklch, color(), color-mix()) is read as sRGB by one reader. */
export { rgbaOf };
/** A color laid over another (alpha over an opaque base). */
const over = (top, base) => (top[3] >= 1 ? top : [0, 1, 2].map((k) => top[k] * top[3] + base[k] * (1 - top[3])).concat(1));
/** Relative luminance (WCAG). */
const luminance = ([r, g, b]) => {
  const lin = (c) => {
    const v = c / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
};
/** The contrast ratio of two opaque colors (1 to 21). */
export const contrast = (a, b) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};
/** How far apart two opaque colors are, as distance in sRGB (0 to 441). */
export const colorDistance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
/** How colorful a color is (HSL saturation weighted by how far from black or white), 0 to 1. */
export const chroma = ([r, g, b]) => (Math.max(r, g, b) - Math.min(r, g, b)) / 255;
const hex = (color) => `#${color.slice(0, 3).map((c) => Math.round(c).toString(16).padStart(2, "0")).join("")}`;

/* ------------------------------------------------------------------ reading a page */

const UNDRAWN = new Set(["head", "script", "style", "link", "meta", "template", "noscript", "title", "base"]);
const squeeze = (text) => String(text ?? "").replace(/\s+/g, " ").trim();
/** The first family of a font stack, as a person names it ("Onest", "IBM Plex Mono"). */
export const familyOf = (stack) =>
  String(stack ?? "")
    .split(",")[0]
    .replace(/["']/g, "")
    .trim();
/** Emoji, as a page draws them: pictographs and flags, never the legal marks. */
const EMOJI = /(?![©®™])[\p{Extended_Pictographic}\p{Regional_Indicator}]/u;
/** A word broken across two lines: a letter right before the break and right after it, and no hyphen. */
const LETTER = /[\p{L}\p{N}]/u;

/**
 * The page read for the round's checks. `region` (optional) is a function telling whether a node is inside the part the options
 * are about; with none, the whole page is the region. Returns:
 *   width       the page's width in CSS pixels
 *   background  the page's own color (the html or body fill)
 *   blocks      every drawn element holding words of its own: `{ text, tag, size, bold, family, color, ground, left, right,
 *               width, top, heading, card, region }` (`ground` the color behind it, `card` the container it sits on, by number)
 *   boxes       every container: a box that paints itself (a fill other than what is behind it, a border or a shadow) and is wide
 *               enough to hold content: `{ id, left, width, top, height, fill, radius, shadow, border, region }`
 *   icons       every small picture: `{ sig, size, region }`, `sig` naming the drawing (its file, its path data, or "emoji")
 *   marks       every wordless thing drawn: a picture, a small painted shape, a control with no words of its own:
 *               `{ kind: "picture" | "paint" | "control", w, h, x, y, region }`, in CSS px
 *   faults      `{ kind: "unseen" | "broken", text, region }`: words in the color of their ground, a word broken across lines
 */
export function readPage(tree, { region = null } = {}) {
  const html = tree.nodes.find((one) => one.tag === "html");
  const body = tree.nodes.find((one) => one.tag === "body") ?? tree.root;
  const width = Math.max(html?.layout?.box?.[2] ?? body?.layout?.box?.[2] ?? 1, 1);
  const fillOf = (node) => rgbaOf(node?.layout?.styles?.["background-color"]) ?? [0, 0, 0, 0];
  const white = [255, 255, 255, 1];
  const htmlFill = fillOf(html);
  const bodyFill = fillOf(body);
  const background = over(bodyFill, over(htmlFill, white));
  const blocks = [];
  const boxes = [];
  const icons = [];
  const marks = [];
  const faults = [];
  const inRegion = (node) => (region ? region(node) : true);
  const shown = (node) => {
    const box = node.layout?.box;
    const styles = node.layout?.styles ?? {};
    return Boolean(box) && box[2] > 0 && box[3] > 0 && styles.visibility !== "hidden" && styles.display !== "none" && String(styles.opacity) !== "0";
  };
  /* `known` is false under a gradient or a picture: the color behind the words is not one color, and is not judged. */
  const visit = (node, ground, card, inside, hidden, known = true) => {
    if (!node || node.type !== 1 || UNDRAWN.has(node.tag)) return;
    const styles = node.layout?.styles ?? {};
    const gone = hidden || (node.layout && (styles.visibility === "hidden" || String(styles.opacity) === "0"));
    const here = inside || inRegion(node);
    let groundHere = ground;
    let cardHere = card;
    let knownHere = known;
    if (node.layout && !gone && node !== html && node !== body) {
      const fill = fillOf(node);
      const painted = fill[3] > 0.05 ? over(fill, ground) : null;
      const border = (Number.parseFloat(styles["border-top-width"]) || 0) > 0;
      const shadow = Boolean(styles["box-shadow"]) && styles["box-shadow"] !== "none";
      if (painted) {
        groundHere = painted;
        knownHere = true;
      }
      if (String(styles["background-image"] ?? "none") !== "none") knownHere = false;
      const [x, y, w, h] = node.layout.box;
      const differs = painted && colorDistance(painted, ground) > 6;
      if ((differs || border || shadow) && w >= width * 0.3 && h >= 24) {
        const id = boxes.length + 1;
        boxes.push({ id, left: x / width, width: w / width, top: y, height: h, fill: hex(groundHere), radius: Number.parseFloat(styles["border-top-left-radius"]) || 0, shadow, border, region: here });
        cardHere = id;
      }
      /* A small picture: an svg, an image, or a drawing set as a mask or a background image. */
      const small = w > 0 && h > 0 && w <= 64 && h <= 64;
      const url = (value) => /url\(["']?([^"')]+)["']?\)/.exec(String(value ?? ""))?.[1] ?? null;
      const art = url(styles["mask-image"]) ?? url(styles["-webkit-mask-image"]) ?? (small ? url(styles["background-image"]) : null);
      const at = { left: x / width, top: y };
      if (small && node.tag === "svg") icons.push({ sig: `svg:${svgSignature(node)}`, size: Math.round(Math.max(w, h)), region: here, ...at });
      else if (small && node.tag === "img" && node.attrs.src) icons.push({ sig: `img:${packOf(node.attrs.src)}`, size: Math.round(Math.max(w, h)), region: here, ...at });
      else if (art) icons.push({ sig: `art:${packOf(art)}`, size: Math.round(Math.max(w, h)), region: here, ...at });
      /* A wordless thing drawn: a picture of any size, a small painted shape (a dot, a pill, a bar), or a pressable control with no
         words of its own (an arrow, a dot that is a button). A part whose change is wordless (how a gallery is moved through) is
         told apart from today's by these, never by its words. */
      const wordless = !node.children.some((child) => child.type === 3 && String(child.value ?? "").trim());
      const pressable = ["button", "a"].includes(node.tag) || ["button", "tab", "link", "slider"].includes(String(node.attrs?.role ?? ""));
      const kind = node.tag === "img" || node.tag === "svg" || node.tag === "picture" || node.tag === "video" ? "picture" : wordless && pressable ? "control" : wordless && small && (differs || border || shadow) ? "paint" : null;
      if (kind && w >= 2 && h >= 2) marks.push({ kind, w: Math.round(w), h: Math.round(h), x, y, region: here });
    }
    let text = squeeze(node.children.filter((child) => child.type === 3).map((child) => child.value).join(" "));
    if (!text && node.tag === "input") text = squeeze(node.input?.value || node.attrs?.placeholder || "");
    if (text && !gone && shown(node)) {
      const [x, y, w, h] = node.layout.box;
      const read = rgbaOf(styles.color);
      const color = over(read ?? [0, 0, 0, 1], groundHere);
      const pictograph = EMOJI.test(text) && text.replace(/\s/g, "").length <= 4;
      if (pictograph) icons.push({ sig: "emoji", size: Math.round(Math.max(w, h)), region: here, left: x / width, top: y });
      else {
        blocks.push({
          text,
          tag: node.tag,
          size: Number.parseFloat(styles["font-size"]) || 0,
          bold: (Number.parseFloat(styles["font-weight"]) || 400) >= 600,
          family: familyOf(styles["font-family"]),
          color: hex(color),
          ground: hex(groundHere),
          left: x / width,
          right: (x + w) / width,
          width: w / width,
          top: y,
          height: h,
          heading: /^h[1-6]$/.test(node.tag),
          card: cardHere ?? 0,
          region: here,
        });
        /* Words in the color of what is behind them: unseen. */
        /* Words in the color of what is behind them: a suspect here, confirmed on the page's own pixels (`confirmFaults`); words
           in a color that cannot be read are left to the pixels too. */
        if (!read || contrast(color, groundHere) < 1.35 || !knownHere) {
          const runs = node.children.filter((child) => child.type === 3).flatMap((child) => child.lines ?? []).map((line) => line.box);
          const box = runs.length
            ? [Math.min(...runs.map((b) => b[0])), Math.min(...runs.map((b) => b[1])), Math.max(...runs.map((b) => b[0] + b[2])) - Math.min(...runs.map((b) => b[0])), Math.max(...runs.map((b) => b[1] + b[3])) - Math.min(...runs.map((b) => b[1]))]
            : [x, y, w, h];
          faults.push({ kind: "unseen", text, region: here, box, suspect: true });
        }
      }
      /* A word broken across two lines: a text node set on several lines whose break falls inside a word. */
      for (const child of node.children.filter((one) => one.type === 3 && (one.lines?.length ?? 0) > 1)) {
        const value = child.value;
        const lines = [...child.lines].sort((a, b) => a.start - b.start);
        for (let k = 1; k < lines.length; k += 1) {
          const at = lines[k].start;
          const before = value[at - 1] ?? "";
          const after = value[at] ?? "";
          if (LETTER.test(before) && LETTER.test(after) && lines[k].box[1] > lines[k - 1].box[1] + 1) {
            const start = value.lastIndexOf(" ", at) + 1;
            const end = value.indexOf(" ", at);
            faults.push({ kind: "broken", text: value.slice(start, end === -1 ? undefined : end).trim(), region: here });
            break;
          }
        }
      }
    }
    for (const child of node.children) visit(child, groundHere, cardHere, here, gone, knownHere);
  };
  /* A page whose own background is a gradient or a picture (on html or body) has no one color behind its words either. */
  const plainPage = [html, body].every((node) => String(node?.layout?.styles?.["background-image"] ?? "none") === "none");
  visit(body, background, 0, region ? false : true, false, plainPage);
  return { width, background: hex(background), blocks, boxes, icons, marks, faults };
}

/**
 * The suspected unseen words of a read, judged on the page's own pixels: the words' box photographed, and kept as a fault only when
 * nearly every pixel in it is one color (the words drew nothing that stands out). Whatever is behind them (a gradient, a picture,
 * a band drawn by a pseudo-element) is judged as it is drawn. `page` is the page the read was taken from. Returns the read with
 * its faults confirmed.
 */
export async function confirmFaults(page, read) {
  const suspects = read.faults.filter((one) => one.kind === "unseen" && one.suspect && one.box && one.box[2] >= 2 && one.box[3] >= 2).slice(0, 40);
  const confirmed = [];
  if (suspects.length) {
    const shots = [];
    /* Each box photographed where it is on screen, never in a whole-page picture: taking one resizes the window, and a page that
       lays itself out by the window's size (a phone app's gate for big screens) would be photographed as another page. */
    const view = page.viewportSize() ?? { width: 1440, height: 900 };
    for (const one of suspects) {
      const [x, y, w, h] = one.box;
      const scrolled = y + h <= view.height ? await page.evaluate(() => (window.scrollTo(0, 0), window.scrollY)).catch(() => 0) : await page.evaluate((top) => (window.scrollTo(0, top), window.scrollY), Math.max(0, y - 40)).catch(() => 0);
      const clip = { x, y: y - scrolled, width: Math.max(2, Math.min(w, view.width - x)), height: Math.max(2, Math.min(h, view.height - (y - scrolled))) };
      const shot = clip.y >= 0 && clip.x >= 0 && clip.width > 0 && clip.height > 0 ? await page.screenshot({ clip, animations: "disabled" }).catch(() => null) : null;
      shots.push(shot ? shot.toString("base64") : null);
    }
    await page.evaluate(() => window.scrollTo(0, 0)).catch(() => undefined);
    const blank = await page.context().newPage();
    try {
      const uniform = await blank.evaluate(async (images) => {
        const out = [];
        for (const data of images) {
          if (!data) {
            out.push(false);
            continue;
          }
          const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
          const bitmap = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
          const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
          const draw = canvas.getContext("2d", { willReadFrequently: true });
          draw.drawImage(bitmap, 0, 0);
          const px = draw.getImageData(0, 0, bitmap.width, bitmap.height).data;
          const tally = new Map();
          for (let k = 0; k < px.length; k += 4) {
            const key = `${px[k] >> 4},${px[k + 1] >> 4},${px[k + 2] >> 4}`;
            tally.set(key, (tally.get(key) ?? 0) + 1);
          }
          const mode = Math.max(...tally.values());
          out.push(mode / (px.length / 4) >= 0.985);
        }
        return out;
      }, shots);
      suspects.forEach((one, k) => {
        if (uniform[k]) confirmed.push(one);
      });
    } finally {
      await blank.close().catch(() => undefined);
    }
  }
  return { ...read, faults: [...read.faults.filter((one) => !(one.kind === "unseen" && one.suspect)), ...confirmed.map(({ suspect, ...one }) => one)] };
}

/** A small svg drawing, named by the shape of its first path, so the same icon set gives the same names. */
function svgSignature(node) {
  const paths = [];
  const walk = (one) => {
    for (const child of one.children) {
      if (child.type !== 1) continue;
      if (child.attrs.d) paths.push(child.attrs.d);
      else if (child.tag === "use") paths.push(child.attrs.href ?? child.attrs["xlink:href"] ?? "");
      walk(child);
    }
  };
  walk(node);
  const first = (paths[0] ?? "").replace(/[\d.]+/g, "n").slice(0, 24);
  const stroke = node.attrs["stroke-width"] ?? node.attrs.stroke ?? node.attrs.fill ?? "";
  return `${first}|${stroke}`;
}
/** An icon file named by its pack: the folder it comes from, or its name for a single file. */
const packOf = (url) => {
  const clean = String(url).split(/[?#]/)[0];
  const parts = clean.split("/").filter(Boolean);
  return parts.length > 1 ? parts.slice(-2, -1)[0] : (parts[0] ?? clean).slice(0, 40);
};

/* ------------------------------------------------------------------ the visual world */

/**
 * A page's visual world, from its read (`readPage`), over the whole page (a new design is the whole screen):
 *   heading   the family of the largest words on the page
 *   body      the family most of the words are set in
 *   scale     `{ heading, body }` sizes in pixels
 *   surface   the page's own color; `cards` the color most containers are filled with
 *   text      the color most of the words are set in
 *   accent    the most colorful color the page draws words or containers in, weighted by how much of it there is, or null
 *   icons     the set of icon names (`sig`), and whether the product's emoji stand in for pictures
 *   corners   the corner radius most containers have, and `boxed`: the share of words that sit on a container
 */
export function worldOf(read) {
  const blocks = read.blocks;
  const weight = (block) => Math.max(1, block.text.length);
  const most = (pairs) => {
    const tally = new Map();
    for (const [key, n] of pairs) if (key !== null && key !== undefined && key !== "") tally.set(key, (tally.get(key) ?? 0) + n);
    return [...tally].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  };
  const sizes = blocks.map((block) => block.size).filter(Boolean);
  const top = Math.max(0, ...sizes);
  const big = blocks.filter((block) => block.size >= top - 1);
  const body = most(blocks.map((block) => [block.family, weight(block)]));
  const bodySize = most(blocks.filter((block) => block.family === body).map((block) => [Math.round(block.size), weight(block)])) ?? 0;
  /* The accent: among the colors words and containers are drawn in, the most colorful one used enough to be a choice. */
  const hues = new Map();
  const add = (color, n) => {
    const rgb = rgbaOf(`rgb(${parseInt(color.slice(1, 3), 16)}, ${parseInt(color.slice(3, 5), 16)}, ${parseInt(color.slice(5, 7), 16)})`);
    if (!rgb || chroma(rgb) < 0.25) return;
    hues.set(color, (hues.get(color) ?? 0) + n);
  };
  for (const block of blocks) add(block.color, weight(block));
  for (const box of read.boxes) add(box.fill, box.width * 40);
  const ranked = [...hues].sort((a, b) => b[1] - a[1]);
  const accent = ranked[0]?.[0] ?? null;
  /* Every colorful color used about as much as the main one: a product often has two (a brand color and a warning red). */
  const accents = ranked.filter(([, n]) => n >= ranked[0][1] * ACCENT_SHARE).map(([color]) => color);
  const cards = most(read.boxes.map((box) => [box.fill, box.width * box.height]));
  const radius = most(read.boxes.map((box) => [Math.round(box.radius), box.width * box.height])) ?? 0;
  const boxed = blocks.length ? blocks.filter((block) => block.card).length / blocks.length : 0;
  return {
    heading: most(big.map((block) => [block.family, weight(block)])),
    body,
    scale: { heading: top, body: bodySize },
    surface: read.background,
    cards,
    text: most(blocks.map((block) => [block.color, weight(block)])),
    accent,
    accents,
    /* The icons a design draws: inside its region when the page marks one (a direction drawn in the app's slot keeps the app's
       own frame around it, a sidebar or a top bar, whose icons are not the design's), else on the whole page. */
    icons: [...new Set((read.icons.some((icon) => icon.region) ? read.icons.filter((icon) => icon.region) : read.icons).map((icon) => icon.sig))],
    corners: { radius, boxed: Math.round(boxed * 100) / 100 },
  };
}

/** A colorful color counts as one of a page's accents when it is drawn at least this share as much as the main one. */
const ACCENT_SHARE = 0.5;
const rgbOfHex = (color) => (color ? [parseInt(color.slice(1, 3), 16), parseInt(color.slice(3, 5), 16), parseInt(color.slice(5, 7), 16), 1] : null);
/** Colors a person reads as the same color. */
const SAME_COLOR = 40;

/**
 * The aspects two worlds share, each in design words, for the refusal lines: `[{ aspect, words }]`. Aspects: the typeface of
 * headings, the typeface of words, the type sizes, the page color, the accent color, the icons, the containers.
 */
export function sameWorld(a, b) {
  const same = [];
  if (a.heading && a.heading === b.heading) same.push({ aspect: "heading", words: `the heading typeface (${a.heading})` });
  if (a.body && a.body === b.body) same.push({ aspect: "body", words: `the text typeface (${a.body})` });
  if (Math.abs(a.scale.heading - b.scale.heading) <= 2 && Math.abs(a.scale.body - b.scale.body) <= 1) same.push({ aspect: "scale", words: `the type sizes (${Math.round(a.scale.heading)} over ${Math.round(a.scale.body)} px)` });
  const surface = colorDistance(rgbOfHex(a.surface), rgbOfHex(b.surface)) <= SAME_COLOR / 2;
  const cards = !a.cards || !b.cards ? a.cards === b.cards : colorDistance(rgbOfHex(a.cards), rgbOfHex(b.cards)) <= SAME_COLOR / 2;
  if (surface && cards) same.push({ aspect: "surface", words: `the page and container colors (${a.surface}${a.cards ? `, ${a.cards}` : ""})` });
  /* The accent is shared when either page's main colorful color is one the other draws about as much as its own. */
  const near = (x, list) => (list ?? [x]).find((one) => one && x && colorDistance(rgbOfHex(x), rgbOfHex(one)) <= SAME_COLOR);
  const sharedAccent = (a.accent && near(a.accent, b.accents ?? [b.accent])) || (b.accent && near(b.accent, a.accents ?? [a.accent]) && b.accent);
  if (sharedAccent) same.push({ aspect: "accent", words: `the accent color (${sharedAccent})` });
  const shared = a.icons.filter((one) => b.icons.includes(one));
  if (a.icons.length > 0 && b.icons.length > 0 && shared.length >= 0.6 * Math.min(a.icons.length, b.icons.length))
    same.push({ aspect: "icons", words: shared.includes("emoji") && shared.length === 1 ? "the same emoji pictures" : "the same icons" });
  if (Math.abs(a.corners.radius - b.corners.radius) <= 3 && Math.abs(a.corners.boxed - b.corners.boxed) <= 0.2)
    same.push({ aspect: "corners", words: `the containers (${a.corners.radius} px corners, ${Math.round(a.corners.boxed * 100)}% of the words on them)` });
  return same;
}

/**
 * How much each shared aspect weighs: the typefaces, the accent and the icons are what a person recognizes a look by first; the
 * page color is shared by most light designs, so it weighs least.
 */
export const WORLD_WEIGHT = { heading: 2, body: 1, scale: 1, surface: 0.5, accent: 2, icons: 2, corners: 1 };
export const worldScore = (same) => same.reduce((sum, one) => sum + (WORLD_WEIGHT[one.aspect] ?? 1), 0);
/**
 * A new design keeps today's world when it uses today's icons unchanged, or when the other aspects it shares with today weigh this
 * much; two options share one world when everything they share weighs `WORLD_SIBLING_LIMIT`. Set from three measured rounds (the
 * calibration in the exploration report): the good round's frames weigh at most 2.5 against today and 3.5 against a sibling.
 */
export const WORLD_LIMIT = 4;
export const WORLD_SIBLING_LIMIT = 5;

/**
 * The lines for one screen's options. `kind` is "new" (each option its own visual world) or "restructure" (each option in the
 * product's look); `today` today's world, `options` `[{ n, label, world }]`, `palette` the product's own colors and fonts for a
 * restructure (`{ fonts: [...], colors: [...] }`, from today's page and the product's stylesheets).
 */
export function worldProblems({ screen, kind, today, options, palette = null, limit = WORLD_LIMIT, siblingLimit = WORLD_SIBLING_LIMIT }) {
  const problems = [];
  const scores = [];
  const list = (items) => (items.length <= 1 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);
  if (kind === "new") {
    for (const one of options) {
      const same = sameWorld(one.world, today);
      const icons = same.some((s) => s.aspect === "icons");
      const weight = worldScore(same.filter((s) => s.aspect !== "icons"));
      scores.push({ n: one.n, label: one.label, with: "today", same: same.map((s) => s.aspect), weight });
      if (icons || weight >= limit)
        problems.push(`${screen} in option ${one.n} (${one.label}) keeps today's visual world: ${list(same.map((s) => (s.aspect === "icons" ? "today's icons, unchanged" : s.words)))}. A new design brings its own type, colors, icons and containers, after its reference.`);
    }
    for (let a = 0; a < options.length; a += 1)
      for (let b = a + 1; b < options.length; b += 1) {
        const same = sameWorld(options[a].world, options[b].world);
        scores.push({ n: options[a].n, label: options[a].label, with: `option ${options[b].n}`, same: same.map((s) => s.aspect), weight: worldScore(same) });
        if (worldScore(same) >= siblingLimit)
          problems.push(`${screen} in options ${options[a].n} (${options[a].label}) and ${options[b].n} (${options[b].label}) share one visual world: ${list(same.map((s) => s.words))}. Give each its own.`);
      }
  } else if (kind === "restructure" && palette) {
    const known = (palette.colors ?? []).map(rgbOfHex).filter(Boolean);
    for (const one of options) {
      const fonts = [one.world.heading, one.world.body].filter((family) => family && !(palette.fonts ?? []).includes(family));
      const colors = [one.world.accent, one.world.cards, one.world.surface].filter((color) => color && !known.some((k) => colorDistance(k, rgbOfHex(color)) <= SAME_COLOR));
      scores.push({ n: one.n, label: one.label, with: "the product's look", same: [...fonts.map((f) => `font ${f}`), ...colors.map((c) => `color ${c}`)] });
      if (fonts.length || colors.length)
        problems.push(
          `${screen} in option ${one.n} (${one.label}) brings ${list([...[...new Set(fonts)].map((f) => `the typeface ${f}`), ...[...new Set(colors)].map((c) => `the color ${c}`)])}, which the product's look does not have. A restructure keeps the product's own look and parts: change the structure, not the look.`,
        );
    }
  }
  return { problems, scores };
}

/** The lines for the faults of one option frame. */
export function faultLines({ screen, n, label, read }) {
  const lines = [];
  const unseen = read.faults.filter((one) => one.kind === "unseen" && one.region && !one.suspect);
  const broken = read.faults.filter((one) => one.kind === "broken" && one.region);
  const words = (items) => [...new Set(items.map((one) => `"${one.text.length > 30 ? `${one.text.slice(0, 27)}...` : one.text}"`))].slice(0, 3).join(", ");
  if (unseen.length)
    lines.push(`${screen} in option ${n} (${label}) draws words in the color of what is behind them, so nobody can read them: ${words(unseen)}. Give them a color that stands out from their background.`);
  if (broken.length)
    lines.push(`${screen} in option ${n} (${label}) breaks a word across two lines: ${words(broken)}. Give it room, or let it wrap between words.`);
  return lines;
}

/* ------------------------------------------------------------------ frames read on the running app */

/**
 * Today's part of a page, for an option drawn into a part of the screen (a slot) on a stack whose today's page marks no part: what
 * lies between the blocks the option's page draws above its part and the ones it draws below it, matched from today's top and
 * bottom. `today` and `option` are reads (`readPage`), the option's with its part marked. Returns today's blocks in that stretch.
 */
export function todayPart(today, option) {
  const outside = option.blocks.filter((block) => !block.region);
  const firstIn = option.blocks.findIndex((block) => block.region);
  if (firstIn === -1) return today.blocks;
  const before = option.blocks.slice(0, firstIn).filter((block) => !block.region);
  const after = outside.slice(before.length);
  let from = 0;
  for (const one of before) {
    const at = today.blocks.findIndex((block, k) => k >= from && block.text === one.text);
    if (at === -1) break;
    from = at + 1;
  }
  let to = today.blocks.length;
  for (const one of [...after].reverse()) {
    let at = -1;
    for (let k = to - 1; k >= from; k -= 1)
      if (today.blocks[k].text === one.text) {
        at = k;
        break;
      }
    if (at === -1) break;
    to = at;
  }
  /* A frame beside the part (a sidebar) reads in among the part's rows: its words, where the option's page draws them outside its
     part at the same place, are the frame's, not the part's. */
  const frame = (block) => outside.some((one) => one.text === block.text && Math.abs(one.top - block.top) <= 12 && Math.abs(one.left - block.left) <= 0.06);
  return today.blocks.slice(from, to).filter((block) => !frame(block)).map((block) => ({ ...block, region: true }));
}

/**
 * Whether a read marks the option's part and draws words outside it too: an option in the app's slot, with the app's own frame
 * (a sidebar, a top bar, a header above the slot) around it. That frame is not the option's to change, so nothing about it is
 * judged as the option's.
 */
export const framedBySlot = (read) => Boolean(read?.blocks?.some((block) => block.region) && read.blocks.some((block) => !block.region));

/** The color most of a set of words sits on (by how many letters), or `fallback`. */
const groundOf = (blocks, fallback) => {
  const tally = new Map();
  for (const block of blocks) if (block.ground) tally.set(block.ground, (tally.get(block.ground) ?? 0) + Math.max(1, block.text.length));
  return [...tally].sort((a, b) => b[1] - a[1])[0]?.[0] ?? fallback;
};

/**
 * An option's read cut to its part (`region`): its words, containers and icons there, and as its page color the color its words sit
 * on there, which the option paints or leaves; the page's own color around the slot is the app's.
 */
export function regionRead(read) {
  const blocks = read.blocks.filter((one) => one.region);
  return { ...read, blocks, boxes: read.boxes.filter((one) => one.region), icons: read.icons.filter((one) => one.region), background: groundOf(blocks, read.background) };
}

/** How far a container or an icon of today's part may reach past the words of that part: its padding, as a share across and in px down. */
const PART_REACH = { across: 0.04, down: 48 };

/**
 * Today's read cut to the part an option takes (`todayPart`, today's page marking no part): its words there, the containers and
 * icons inside the area those words span, and the color those words sit on, read the same way as `regionRead` reads the option.
 */
export function todayRegionRead(today, option) {
  const blocks = todayPart(today, option);
  if (!blocks.length) return today;
  const left = Math.min(...blocks.map((one) => one.left)) - PART_REACH.across;
  const right = Math.max(...blocks.map((one) => one.left + one.width)) + PART_REACH.across;
  const top = Math.min(...blocks.map((one) => one.top)) - PART_REACH.down;
  const bottom = Math.max(...blocks.map((one) => one.top + (one.height ?? 0))) + PART_REACH.down;
  const inside = (one) => one.left >= left && one.left + (one.width ?? 0) <= right && one.top >= top && one.top + (one.height ?? 0) <= bottom;
  return {
    ...today,
    blocks,
    boxes: today.boxes.filter(inside).map((one) => ({ ...one, region: true })),
    icons: today.icons.filter((one) => typeof one.left === "number" && inside(one)).map((one) => ({ ...one, region: true })),
    background: groundOf(blocks, today.background),
  };
}

/**
 * The wait before a page is judged, as the capture waits for a frame: its requests quiet (network.mjs, the capture's `QUIET_MS`),
 * no loading mark drawn (shoot.mjs `VISIBLE_LOADING`), and whatever `ready` asks for present (a chart drawn with data, say). A
 * machine under load answers slowly, so the wait goes on while the page still asks for data or shows a loading mark, up to
 * `capMs`; a page whose requests have been quiet for `stillMs` while `ready` still says no has nothing more coming, and is judged
 * as it is. `stillMs` and `capMs` are the capture's own loading hold (`LOADING_IDLE_MS`, `LOADING_CEILING_MS`).
 */
export const DATA_WAIT = { quietMs: 400, stillMs: 4_000, capMs: 20_000, pollMs: 200 };

/**
 * Wait on `page` as `DATA_WAIT` says. `tracker` is network.mjs `trackRequests(page)`, put on before the page was opened; `ready()` an
 * optional async check that the data is drawn. Returns `{ settled, loading, waited }`: `settled` false when the cap ended the wait,
 * `loading` the loading mark still drawn then (or null).
 */
export async function waitForData(page, { tracker, ready = null, wait = DATA_WAIT, sleep = (ms) => page.waitForTimeout(ms) } = {}) {
  const { LOADING_MARKS, VISIBLE_LOADING } = await import("./shoot.mjs");
  const started = Date.now();
  const left = () => Math.max(0, wait.capMs - (Date.now() - started));
  const loadingNow = () => page.evaluate(VISIBLE_LOADING, { selector: LOADING_MARKS }).catch(() => null);
  for (;;) {
    const quiet = tracker ? await tracker.quiet({ quietMs: wait.quietMs, capMs: left() }) : { quiet: true };
    const loading = await loadingNow();
    const drawn = !loading && quiet.quiet && (ready ? await ready().catch(() => true) : true);
    if (drawn) return { settled: true, loading: null, waited: Date.now() - started };
    if (left() === 0) return { settled: false, loading, waited: Date.now() - started };
    /* Not drawn yet with nothing asked for a while and no loading mark: nothing more is coming. */
    if (!loading && quiet.quiet && tracker && (await tracker.quiet({ quietMs: wait.stillMs, capMs: 0 })).quiet) return { settled: true, loading: null, waited: Date.now() - started };
    await sleep(Math.min(wait.pollMs, left()));
  }
}

/**
 * Open each frame on the running app the way the capture opens it (its size, touch, storage, clock, dismissals and steps) and
 * read it. `frames` are `[{ id, route, steps, device, viewport, mark }]`, `mark` the `data-explore-state` prefix of an option's
 * part (null for today's screen). Returns `{ [id]: read | { problem } }`.
 */
export async function readFrames({ base, frames, settings, root, canvasDir, slug, who = "explore-round" }) {
  const { chromium } = await import("playwright");
  const { launchBrowser, openContext, seedDismissals, loadDismissals } = await import("./browser-guards.mjs");
  const { frameClock, frameStorage, touchContext, touchOf } = await import("./runtime-bundle.mjs");
  const { parseClock } = await import("./runtime/canvas-runtime.js");
  const { runSteps } = await import("./steps.mjs");
  const { LOADING_MARKS, VISIBLE_LOADING } = await import("./shoot.mjs");
  const { trackRequests } = await import("./network.mjs");
  const { closeBrowser } = await import("./browser-lifecycle.mjs");
  const dismissals = loadDismissals(canvasDir, slug, who);
  const browser = await launchBrowser(chromium, { who, storageState: settings.storageState, camera: false });
  const out = {};
  try {
    for (const frame of frames) {
      const size = frame.viewport ?? { w: 1440, h: 900 };
      const touch = touchOf(frame, settings);
      const storage = (() => {
        try {
          return frameStorage(frame, settings, root);
        } catch {
          return null;
        }
      })();
      const context = await openContext(browser, { viewport: { width: size.w, height: size.h }, ...(touch ? touchContext(touch) : {}) }, { who, storageState: settings.storageState, origin: base, camera: false });
      try {
        /* A socket to any host but the app's is closed before it opens: these pages are only read, and a socket can carry a save. */
        const own = new URL(base).origin.replace(/^http/, "ws");
        await context.routeWebSocket?.(
          (url) => {
            try {
              return new URL(String(url)).origin !== own;
            } catch {
              return true;
            }
          },
          (socket) => socket.close().catch(() => undefined),
        );
        const clock = frameClock(frame, settings);
        if (clock !== null && !Number.isNaN(parseClock(clock))) await context.clock.install({ time: parseClock(clock) });
        await context.addInitScript(() => {
          window.__designCanvasCapture = true;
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
        const page = await context.newPage();
        const tracker = trackRequests(page);
        await page.goto(new URL(frame.route, base).href, { waitUntil: "load", timeout: 30_000 });
        if (frame.steps?.length) await runSteps(page, frame.steps, { dismissals });
        if (frame.mark) await page.waitForSelector(`[data-explore-state^="${frame.mark}"]`, { timeout: 15_000 }).catch(() => undefined);
        /* The page's data, as the capture waits for it: a slow machine is waited for, never read half loaded. */
        await waitForData(page, { tracker });
        await page.evaluate(() => document.fonts?.ready).catch(() => undefined);
        await page.waitForTimeout(300);
        const tree = await snapshotOf(page);
        const marked = frame.mark ? tree.nodes.find((node) => node.type === 1 && String(node.attrs["data-explore-state"] ?? "").startsWith(frame.mark)) : null;
        if (frame.mark && !marked) out[frame.id] = { problem: `the option's part (data-explore-state="${frame.mark}...") is not on the page` };
        else {
          const read = await confirmFaults(page, readPage(tree, marked ? { region: (node) => node === marked } : {}));
          /* A loading mark drawn on the page as it is read (`VISIBLE_LOADING`), present only then. */
          const loading = await page.evaluate(VISIBLE_LOADING, { selector: LOADING_MARKS }).catch(() => null);
          out[frame.id] = loading ? { ...read, loading } : read;
        }
      } catch (error) {
        out[frame.id] = { problem: String(error?.message ?? error).split("\n")[0] };
      } finally {
        await context.close().catch(() => undefined);
      }
    }
  } finally {
    await closeBrowser(browser).catch(() => undefined);
  }
  return out;
}

/**
 * The wordless marks of a read (`readPage` `marks`) inside the area a part's words span (`blocks`, reaching past them by
 * `PART_REACH`), and the part's top left in CSS px (`origin`), or null when the part has no words to place it by.
 */
export function marksIn(read, blocks) {
  if (!blocks?.length || !Array.isArray(read?.marks)) return null;
  const width = Math.max(Number(read.width) || 1, 1);
  const left = (Math.min(...blocks.map((one) => one.left)) - PART_REACH.across) * width;
  const right = (Math.max(...blocks.map((one) => one.left + (one.width ?? 0))) + PART_REACH.across) * width;
  const top = Math.min(...blocks.map((one) => one.top)) - PART_REACH.down;
  const bottom = Math.max(...blocks.map((one) => one.top + (one.height ?? 0))) + PART_REACH.down;
  const marks = read.marks.filter((one) => one.x >= left && one.x + one.w <= right && one.y >= top && one.y + one.h <= bottom);
  return { marks, origin: { x: Math.min(...blocks.map((one) => one.left)) * width, y: Math.min(...blocks.map((one) => one.top)) } };
}

/* ------------------------------------------------------------------ one screen's options, judged */

/**
 * Every check of one screen's options on what their pages draw: the structure (sameness.mjs), the visual world for the
 * exploration's kind, and the faults. `today` is `{ blocks, read }` (today's part as blocks, today's whole page read), `options`
 * `[{ n, label, file, blocks, read }]`, `whole` whether the options take the whole screen, `kind` "new design" or "restructure".
 * Each line names the option's file. `only: "world"` judges the visual world alone (the builder's look check). Returns
 * `{ problems, scores }`.
 */
export async function judgeOptions({ screen, kind, whole, today, options: all, rel = (file) => file, only = null }) {
  const { samenessProblems } = await import("./sameness.mjs");
  const named = (line, one) => (one?.file ? `${rel(one.file)}: ${line}` : line);
  /* A page read while it still said it was loading is no evidence of a design: it is named as that, and left out of every
     comparison, so a spinner never reads as two options alike. */
  /* The mark drawn on the page when it was read (`loading` on the read, `VISIBLE_LOADING` in shoot.mjs), never its words alone. */
  const loadingOf = (read) => (typeof read?.loading === "string" && read.loading ? read.loading : null);
  const stillLoading = (what, line) => `${screen}: ${what} was read while the page was still loading ("${line}"), so it says nothing about the design yet: run the round again once the page shows what it loads`;
  if (loadingOf(today.read)) return { problems: [stillLoading("today's screen", loadingOf(today.read))], scores: [] };
  const loadingLines = all.filter((one) => loadingOf(one.read)).map((one) => named(stillLoading(`option ${one.n} (${one.label})`, loadingOf(one.read)), one));
  const options = all.filter((one) => !loadingOf(one.read));
  const byN = new Map(options.map((one) => [one.n, one]));
  /* An option in the app's slot is judged on what it can change: its part, against today's same part, never the frame around the
     slot, which every option and today's screen draw alike. */
  const framed = Boolean(today.read) && options.length > 0 && options.every((one) => framedBySlot(one.read));
  const todayBlocks = framed ? todayPart(today.read, options[0].read) : (today.blocks ?? []);
  const blocksOf = (one) => (framed ? one.read.blocks.filter((block) => block.region) : (one.blocks ?? []));
  /* In a part, its wordless drawing (`marks`) is judged beside its words, each side cut to the area its part's words span. */
  const partMarks = (read, blocks) => (whole || !Array.isArray(read?.marks) ? null : marksIn(read, blocks));
  const todayMarks = partMarks(today.read, todayBlocks);
  const structure =
    only === "world"
      ? { problems: [], scores: [] }
      : samenessProblems({
          screen,
          today: todayBlocks,
          whole,
          ...(todayMarks ? { todayMarks: todayMarks.marks, todayOrigin: todayMarks.origin } : {}),
          options: options.map((one) => {
            const blocks = blocksOf(one);
            const own = todayMarks ? partMarks(one.read, blocks) : null;
            return { n: one.n, label: one.label, blocks, ...(own ? { marks: own.marks, origin: own.origin } : {}) };
          }),
        });
  const problems = structure.problems.map((line) => named(line, byN.get(Number(/option (\d+)/.exec(line)?.[1]))));
  const scores = structure.scores.map((one) => ({ ...one, measure: "structure" }));
  /* A whole screen is judged for the exploration's kind; a part of a screen (a slot) only for a restructure, on what it draws. */
  const partOf = (read) => (whole ? (framed ? regionRead(read) : read) : { ...read, blocks: read.blocks.filter((one) => one.region), boxes: read.boxes.filter((one) => one.region), icons: read.icons.filter((one) => one.region) });
  if ((whole || kind === "restructure") && today.read && options.every((one) => one.read)) {
    const palette = { fonts: [...new Set(today.read.blocks.map((block) => block.family))], colors: [...new Set([today.read.background, ...today.read.blocks.map((block) => block.color), ...today.read.boxes.map((box) => box.fill)])] };
    const todayWorld = worldOf(framed && whole ? todayRegionRead(today.read, options[0].read) : today.read);
    const worlds = worldProblems({ screen, kind: kind === "new design" ? "new" : "restructure", today: todayWorld, options: options.map((one) => ({ n: one.n, label: one.label, world: worldOf(partOf(one.read)) })), palette });
    problems.push(...worlds.problems.map((line) => named(line, byN.get(Number(/option (\d+)/.exec(line)?.[1])))));
    scores.push(...worlds.scores.map((one) => ({ ...one, measure: "world" })));
  }
  for (const one of options) if (one.read && only !== "world") problems.push(...faultLines({ screen, n: one.n, label: one.label, read: one.read }).map((line) => named(line, one)));
  return { problems: [...loadingLines, ...problems], scores };
}


/* ------------------------------------------------------------------ the reader as a process of its own */

/**
 * `node visual-world.mjs --read-frames <in.json> <out.json>`: `readFrames` with the arguments in `in.json`, its result written to
 * `out.json`. The round runs the reader this way so the browser guard's own lines (what it held) are said in that process and
 * the round's last line stays its verdict.
 */
const isMain = (() => {
  try {
    return Boolean(process.argv[1]) && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
  } catch {
    return false;
  }
})();
if (isMain && process.argv[2] === "--read-frames") {
  const { readFileSync, writeFileSync } = await import("node:fs");
  const args = JSON.parse(readFileSync(process.argv[3], "utf8"));
  writeFileSync(process.argv[4], JSON.stringify(await readFrames(args)));
  process.exit(0);
}
