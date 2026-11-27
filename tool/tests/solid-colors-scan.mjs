/**
 * The scanner behind solid-colors.test.mjs: the rules and allowances are written there.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SKILL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

/** Everything the skill draws for a person, relative to the skill. */
export function drawnFiles(root = SKILL) {
  const list = (dir, keep) => {
    const out = [];
    const walk = (at) => {
      for (const name of readdirSync(at)) {
        const full = path.join(at, name);
        if (name === "node_modules" || name === "__tests__") continue;
        if (statSync(full).isDirectory()) walk(full);
        else if (keep(name)) out.push(path.relative(root, full));
      }
    };
    walk(path.join(root, dir));
    return out;
  };
  return [
    ...list("core", (n) => /\.tsx?$/.test(n) && !n.endsWith(".d.ts")),
    ...list("tool/app/src", (n) => /\.(tsx?|css)$/.test(n)),
    ...list("tool/server", (n) => /\.(mjs|html|css)$/.test(n)),
    "tool/server/open-replay.js",
    "tool/review/page.html",
    "tool/canvas-page.tsx",
    ...list("stubs", (n) => /\.(tsx?|jsx?|vue|svelte|swift|dart|kt)$/.test(n)),
  ].sort();
}

/* ---------------------------------------------------------------------------------------------------------------------------- */
/* Values                                                                                                                       */

const num = (s) => (s.trim().endsWith("%") ? Number.parseFloat(s) / 100 : Number.parseFloat(s));

/** The alpha a color literal draws with (Tailwind underscores read as spaces), or null when it is not a color literal. */
export function alphaOf(raw) {
  const v = raw.trim().replace(/_/g, " ");
  if (v === "transparent") return 0;
  let m = v.match(/^#([0-9a-fA-F]{8}|[0-9a-fA-F]{4})$/);
  if (m) {
    const h = m[1];
    return h.length === 8 ? parseInt(h.slice(6), 16) / 255 : parseInt(h[3] + h[3], 16) / 255;
  }
  if (/^#[0-9a-fA-F]{3}([0-9a-fA-F]{3})?$/.test(v)) return 1;
  m = v.match(/^(rgba?|hsla?)\((.*)\)$/s);
  if (!m) return null;
  const body = m[2];
  if (/\$\{|var\(/.test(body)) return null;
  const slash = body.split("/");
  if (slash.length === 2) return num(slash[1]);
  const parts = body.split(",").map((p) => p.trim()).filter(Boolean);
  if (parts.length === 4) return num(parts[3]);
  return 1;
}

/** Every color literal in a piece of text, with its alpha. */
function colorsIn(text) {
  const out = [];
  for (const m of text.matchAll(/(?:rgba?|hsla?)\([^()]*\)|#[0-9a-fA-F]{8}\b|#[0-9a-fA-F]{4}\b|\btransparent\b/g)) {
    const a = alphaOf(m[0]);
    if (a !== null) out.push({ value: m[0], alpha: a });
  }
  return out;
}

const between = (a) => a > 0 && a < 1;

/** The source with every comment blanked (line breaks kept, so line numbers hold). */
export function withoutComments(src, file = "") {
  let out = src.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, " "));
  if (file.endsWith(".html")) out = out.replace(/<!--[\s\S]*?-->/g, (c) => c.replace(/[^\n]/g, " "));
  return out.replace(/(^|[^:"'`\\])\/\/[^\n]*/g, (all, before) => before + " ".repeat(all.length - before.length));
}

/** Reads an expression after `at` up to a `;`, `}`, newline or a `,` outside brackets (a style object's next key). */
function exprAt(line, at) {
  let depth = 0;
  let i = at;
  let quote = null;
  for (; i < line.length; i++) {
    const c = line[i];
    if (quote) {
      if (c === quote) quote = null;
      continue;
    }
    if (c === '"' || c === "'" || c === "`") quote = c;
    else if (c === "(" || c === "[" || c === "{") depth++;
    else if (c === ")" || c === "]" || c === "}") {
      if (depth === 0) break;
      depth--;
    } else if ((c === ";" || c === ",") && depth === 0) break;
  }
  return line.slice(at, i);
}

/** Reads a JSX attribute's value: a quoted string or a balanced `{...}`. */
function attrAt(line, at) {
  const c = line[at];
  if (c === '"' || c === "'") return line.slice(at, line.indexOf(c, at + 1) + 1);
  if (c !== "{") return "";
  let depth = 0;
  for (let i = at; i < line.length; i++) {
    if (line[i] === "{") depth++;
    else if (line[i] === "}" && --depth === 0) return line.slice(at, i + 1);
  }
  return line.slice(at);
}

/* ---------------------------------------------------------------------------------------------------------------------------- */
/* The scan                                                                                                                     */

const VARIANTS = String.raw`((?:[a-z0-9-]+:|\[[^\]\s]*\]:)*)`;
const TW_COLOR = String.raw`((?:white|black|transparent|[a-z]+-\d{2,3})/(?:\d+|\[[\d.]+\])|\[[^\]\s]+\])`;
const TW_FG = new RegExp(String.raw`(?<![\w\[-])${VARIANTS}(text|fill|stroke|decoration|caret|accent)-${TW_COLOR}`, "g");
const TW_CONTROL = new RegExp(String.raw`(?<![\w\[-])${VARIANTS}(bg|border(?:-[trblxy])?|ring|ring-offset|outline|divide)-${TW_COLOR}`, "g");
const TW_OPACITY = new RegExp(String.raw`(?<![\w\[-])${VARIANTS}opacity-(\d+|\[[\d.]+\])(?![\w-])`, "g");
const CSS_FG = /(?<![\w\[-])(color|fill|stroke|caret-color|caretColor|-webkit-text-fill-color|WebkitTextFillColor)\s*:\s*/g;
const CSS_CONTROL = /(?<![\w\[-])(background|background-color|backgroundColor|border|border-color|borderColor|border-(?:top|bottom|left|right)(?:-color)?|outline|outline-color|outlineColor)\s*:\s*/g;
const CSS_OPACITY = /(?<![\w\[-])(opacity|fill-opacity|stroke-opacity|fillOpacity|strokeOpacity)\s*:\s*|(?<=\.)(opacity)\s*=(?!=)\s*|setAttribute\(\s*["'](stroke-opacity|fill-opacity|opacity)["']\s*,\s*/g;
const ATTR_FG = /(?<![\w-])(fill|stroke|color)=(?=["'{])/g;
const SETATTR_FG = /setAttribute\(\s*["'](fill|stroke|color)["']\s*,\s*/g;
const ATTR_OPACITY = /(?<![\w-])(strokeOpacity|fillOpacity|opacity|stroke-opacity|fill-opacity)=(?=["'{])/g;
const NATIVE_OPACITY = /\.opacity\(\s*([\d.]+)\s*\)|withOpacity\(\s*([\d.]+)\s*\)|withAlpha\(\s*(\d+)\s*\)|fromRGBO\([^,]+,[^,]+,[^,]+,\s*([\d.]+)\s*\)/g;

/** Constants in a file that hold a translucent color or a number, so a use by name is read as its value. */
function constantsOf(src) {
  const colors = new Map();
  const numbers = new Map();
  for (const m of src.matchAll(/(?:const|let)\s+([A-Za-z_][\w]*)\s*=\s*(["'`])([^"'`]*)\2/g)) {
    const translucent = colorsIn(m[3]).filter((c) => between(c.alpha));
    if (translucent.length) colors.set(m[1], translucent[0].value);
  }
  for (const m of src.matchAll(/(?:const|let)\s+([A-Za-z_][\w]*)\s*=\s*(-?\d*\.?\d+)\s*;/g)) numbers.set(m[1], Number(m[2]));
  for (const m of src.matchAll(/(--[\w-]+)\s*:\s*([^;{}]+);/g)) {
    const translucent = colorsIn(m[2]).filter((c) => between(c.alpha));
    if (translucent.length) colors.set(m[1], translucent[0].value);
  }
  return { colors, numbers };
}

/** The translucent colors an expression draws: its literals and the constants it names. */
function translucentIn(expr, consts) {
  const found = colorsIn(expr).filter((c) => between(c.alpha)).map((c) => c.value);
  for (const [name, value] of consts.colors) {
    const use = name.startsWith("--") ? new RegExp(String.raw`var\(\s*${name}\s*[,)]`) : new RegExp(String.raw`(?<![\w$])${name}(?![\w])`);
    if (use.test(expr)) found.push(`${name} = ${value}`);
  }
  return found;
}

/** The mid opacities an expression can take: its numeric literals and the numeric constants it names. */
function opacitiesIn(expr, consts) {
  const found = [];
  const stripped = expr.replace(/\$\{[^}]*\}/g, " ").replace(/\b\d+ms\b|\b\d+s\b|cubic-bezier\([^)]*\)/g, " ");
  for (const m of stripped.matchAll(/(?<![\w.#-])(\d*\.\d+|\d+)(?![\w.%])/g)) if (between(Number(m[1]))) found.push(m[1]);
  for (const [name, value] of consts.numbers) if (between(value) && new RegExp(String.raw`(?<![\w$])${name}(?![\w])`).test(expr)) found.push(`${name} = ${value}`);
  return found;
}

/** The value of a Tailwind color token's alpha: `/NN`, `/[0.x]`, or the arbitrary color's own. */
function tokenAlpha(color) {
  const slash = color.match(/^[^\[]*\/(?:(\d+)|\[([\d.]+)\])$/);
  if (slash) return slash[1] !== undefined ? Number(slash[1]) / 100 : Number(slash[2]);
  const arb = color.match(/^\[(.*)\]$/);
  if (arb) {
    const inner = arb[1].replace(/^(?:color|length|percentage):/, "");
    return alphaOf(inner);
  }
  return null;
}

/** The class list a line's token belongs to: the quoted string around `at`. */
function classListAround(line, at) {
  const before = line.lastIndexOf('"', at);
  const tick = line.lastIndexOf("`", at);
  const start = Math.max(before, tick);
  const quote = start === tick ? "`" : '"';
  const end = line.indexOf(quote, at);
  return line.slice(start + 1, end === -1 ? undefined : end);
}

/** Keyframe blocks in a line: [start, end, name]. */
function keyframesIn(line) {
  const out = [];
  for (const m of line.matchAll(/@keyframes\s+([\w-]+)\s*\{/g)) {
    let depth = 0;
    let i = m.index + m[0].length - 1;
    for (; i < line.length; i++) {
      if (line[i] === "{") depth++;
      else if (line[i] === "}" && --depth === 0) break;
    }
    out.push([m.index, i, m[1]]);
  }
  return out;
}

/**
 * The element whose opening tag holds `lineIndex`: true when its content up to its closing tag is a picture alone.
 */
function holdsOnlyPicture(lines, lineIndex) {
  let open = lineIndex;
  while (open > 0 && !/<[a-zA-Z]/.test(lines[open])) open--;
  const tag = lines[open].match(/<([a-zA-Z][\w.]*)/)?.[1];
  if (!tag) return false;
  const body = [];
  for (let i = open; i < Math.min(lines.length, open + 40); i++) {
    body.push(lines[i]);
    if (new RegExp(`</${tag}>`).test(lines[i])) break;
  }
  const text = body.join("\n");
  const inner = text.slice(text.indexOf(">", text.indexOf(`<${tag}`)) + 1);
  return /<img\b/.test(inner) && !/<(span|p|div|svg|Icon\w*)\b/.test(inner.replace(/<img[\s\S]*?\/>/g, ""));
}

/** Every refusal in one file's text. */
export function scanSource(src, file, shared = { colors: new Map(), numbers: new Map() }) {
  const findings = [];
  const clean = withoutComments(src, file);
  const lines = clean.split("\n");
  const own = constantsOf(clean);
  const consts = { colors: new Map([...shared.colors, ...own.colors]), numbers: new Map([...shared.numbers, ...own.numbers]) };
  /* The comment outline drawn on a picture: the body of its component and the places that draw it. */
  const outlineBody = (() => {
    const at = clean.search(/function Outline\(/);
    if (at === -1) return [0, -1];
    const startLine = clean.slice(0, at).split("\n").length - 1;
    let end = startLine;
    while (end < lines.length - 1 && !/^}/.test(lines[end])) end++;
    return [startLine, end];
  })();
  /* A press highlight: the element carrying `data-canvas-origin`, whose opening tag holds this line. */
  const inPressHighlight = (i) => {
    let open = i;
    while (open > 0 && !/<[a-zA-Z]/.test(lines[open])) open--;
    for (let k = open; k < Math.min(lines.length, open + 30); k++) {
      if (/data-canvas-origin=/.test(lines[k])) return true;
      if (/>\s*$/.test(lines[k]) && k > i) return false;
    }
    return false;
  };
  /* An empty full-cover layer: a self-closing, aria-hidden element whose class list holds `inset-0` with `absolute` or `fixed`, whose
     opening tag holds this line. It holds no icon, label or control, so its fill or opacity is a backdrop over the canvas. */
  const inCoverLayer = (i) => {
    let open = i;
    while (open > 0 && !/<[a-zA-Z]/.test(lines[open])) open--;
    const tag = [];
    for (let k = open; k < Math.min(lines.length, open + 12); k++) {
      tag.push(lines[k]);
      if (/\/>\s*$/.test(lines[k])) break;
      if (/>\s*$/.test(lines[k])) return false;
    }
    const text = tag.join("\n");
    if (!/\/>\s*$/.test(text) || !/(?<![\w-])aria-hidden(?![\w-])/.test(text)) return false;
    const list = /className="([^"]*)"/.exec(text)?.[1] ?? "";
    return /(?<![\w-])inset-0(?![\w-])/.test(list) && /(?<![\w-])(fixed|absolute)(?![\w-])/.test(list);
  };
  /* The review page's comment region (`.region`), its copy of the outline. */
  const onPicture = (i) =>
    (i >= outlineBody[0] && i <= outlineBody[1]) || /<Outline\b/.test(lines[i]) || inPressHighlight(i) || /^\s*\.region[\s.:{]/.test(lines[i]);
  const add = (i, rule, value) => findings.push({ file, line: i + 1, rule, value });
  /* Keyframes run by a looping animation (`<name> ... infinite`): a loading placeholder breathing. */
  const loops = new Set([...clean.matchAll(/([\w-]+)\s+[^;"'`]*?\binfinite\b/g)].map((m) => m[1]));

  lines.forEach((line, i) => {
    const frames = keyframesIn(line);
    const inKeyframes = (at) => frames.find(([a, b]) => at > a && at < b);

    /* Tailwind foreground with an alpha. */
    for (const m of line.matchAll(TW_FG)) {
      const a = tokenAlpha(m[3]);
      if (a !== null && between(a)) add(i, "foreground", m[0]);
    }
    /* Tailwind control fill, border, ring with an alpha; a full-cover backdrop is a scrim. */
    for (const m of line.matchAll(TW_CONTROL)) {
      const a = tokenAlpha(m[3]);
      if (a === null || !between(a)) continue;
      const list = classListAround(line, m.index);
      const scrim = m[2] === "bg" && /(?<![\w-])inset-0(?![\w-])/.test(list) && /(?<![\w-])(fixed|absolute)(?![\w-])/.test(list);
      /* The keyboard focus ring: shown only while the keyboard holds the focus, around a control on whatever it sits on. */
      const focusRing = m[2] === "ring" && /(?:^|:)(?:group-)?focus-visible:$/.test(m[1]);
      if (!scrim && !focusRing) add(i, "control", m[0]);
    }
    /* Tailwind arbitrary properties: `[background-image:linear-gradient(...)]`, `[color:...]`, `[opacity:...]`. */
    for (const m of line.matchAll(/(?<![\w-])((?:[a-z0-9-]+:)*)\[(color|fill|stroke|background|background-color|background-image|border-color|outline-color|opacity):([^\]\s]+)\]/g)) {
      const value = m[3].replace(/_/g, " ");
      if (m[2] === "opacity") {
        if (between(Number(value))) add(i, "opacity", m[0]);
        continue;
      }
      for (const c of colorsIn(value)) if (between(c.alpha)) add(i, /^(color|fill|stroke)$/.test(m[2]) ? "foreground" : "control", m[0]);
    }
    /* Tailwind opacity. */
    for (const m of line.matchAll(TW_OPACITY)) {
      const v = m[2].startsWith("[") ? Number(m[2].slice(1, -1)) : Number(m[2]) / 100;
      if (!between(v)) continue;
      if (holdsOnlyPicture(lines, i)) continue;
      add(i, "opacity", m[0]);
    }
    /* CSS and style objects: foreground. */
    for (const m of line.matchAll(CSS_FG)) {
      for (const value of translucentIn(exprAt(line, m.index + m[0].length), consts)) {
        if (onPicture(i)) continue;
        add(i, "foreground", `${m[1]}: ${value}`);
      }
    }
    /* CSS and style objects: control fills and borders. */
    for (const m of line.matchAll(CSS_CONTROL)) {
      /* A panel the replay draws over the app's own page, which changes under it: a scrim; its words are still checked. */
      if (onPicture(i) || file.endsWith("open-replay.js")) continue;
      if (/^background(?:-color|Color)?$/.test(m[1]) && inCoverLayer(i)) continue;
      for (const value of translucentIn(exprAt(line, m.index + m[0].length), consts)) add(i, "control", `${m[1]}: ${value}`);
    }
    /* SVG and JSX attributes: foreground. */
    for (const m of line.matchAll(ATTR_FG)) {
      for (const value of translucentIn(attrAt(line, m.index + m[0].length), consts)) {
        if (onPicture(i)) continue;
        add(i, "foreground", `${m[1]}=${value}`);
      }
    }
    for (const m of line.matchAll(SETATTR_FG)) {
      for (const value of translucentIn(exprAt(line, m.index + m[0].length), consts)) add(i, "foreground", `${m[1]}=${value}`);
    }
    /* Opacity in CSS, style objects, `style.opacity`, `setAttribute("stroke-opacity", ...)` and keyframes. */
    for (const m of [...line.matchAll(CSS_OPACITY), ...line.matchAll(ATTR_OPACITY)]) {
      m[1] = m[1] ?? m[2] ?? m[3];
      const expr = /=$/.test(m[0]) && !/\.opacity\s*=$/.test(m[0]) ? attrAt(line, m.index + m[0].length) : exprAt(line, m.index + m[0].length);
      const values = opacitiesIn(expr, consts);
      if (!values.length) continue;
      const frame = inKeyframes(m.index);
      if (frame && loops.has(frame[2])) continue;
      if (onPicture(i) && m[1] === "opacity") continue;
      if (/\?\s*DIM\s*:\s*1\b/.test(expr) && values.every((v) => v.startsWith("DIM"))) continue;
      /* The review mode's step back (`STEPPED_BACK`, canvas-focus.tsx): while a new comment is written, the column beside it fades. */
      if (/\?\s*STEPPED_BACK\s*:\s*1\b/.test(expr) && values.every((v) => v.startsWith("STEPPED_BACK")) && file.endsWith("canvas-focus.tsx")) continue;
      if (m[1] === "opacity" && inCoverLayer(i)) continue;
      if (holdsOnlyPicture(lines, i)) continue;
      for (const value of values) add(i, "opacity", `${m[1]}: ${value}${frame ? ` (in @keyframes ${frame[2]})` : ""}`);
    }
    /* Native stubs. */
    for (const m of line.matchAll(NATIVE_OPACITY)) {
      const v = m[1] ?? m[2] ?? m[4] ?? (m[3] !== undefined ? Number(m[3]) / 255 : null);
      if (v !== null && between(Number(v))) add(i, "opacity", m[0]);
    }
  });
  return findings;
}

/** Constants a file exports, which other files import by name. */
function exportedConstants(root, files) {
  const shared = { colors: new Map(), numbers: new Map() };
  for (const file of files) {
    const src = withoutComments(readFileSync(path.join(root, file), "utf8"), file);
    const exported = new Set([...src.matchAll(/export\s+const\s+([A-Za-z_]\w*)/g)].map((m) => m[1]));
    const own = constantsOf(src);
    for (const [k, v] of own.colors) if (exported.has(k)) shared.colors.set(k, v);
    for (const [k, v] of own.numbers) if (exported.has(k)) shared.numbers.set(k, v);
  }
  return shared;
}

export function scanSkill(root = SKILL) {
  const files = drawnFiles(root);
  const shared = exportedConstants(root, files);
  return files.flatMap((file) => scanSource(readFileSync(path.join(root, file), "utf8"), file, shared));
}

export const describeFinding = (f) => `${f.file}:${f.line} ${f.rule} ${f.value}`;

