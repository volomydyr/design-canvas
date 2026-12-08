/**
 * Holds the canvas as drawn today (current.mjs) against the locked design reference (tool/tests/design-reference/): element by
 * element, and picture by picture. Used by tool/tests/design-ui.test.mjs; plain functions over the two styles.json records and
 * the PNGs, no browser.
 *
 * Matching: a reference element is found again by what does not move when a part is added beside it: its key (the DOM place
 * from the canvas root, data-canvas attributes as anchors), then its chain of data-canvas anchors with its tag, own text, label
 * and role, then its tag path below its nearest anchor, each in document order. An element of a new part (`data-canvas-new` on
 * it or an ancestor) is never matched to a reference element: it is checked by the lint instead (`newPartProblems`).
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const REFERENCE_DIR = path.join(HERE, "..", "tests", "design-reference");
/**
 * Approved new parts, locked as the canvas drew them when they were locked: per part, the states that show it. Each is
 * kept in approved-parts/<part>/ (its states' pictures, and of their elements only the part's own), written by
 * `current.mjs --part <part>`, and held by `comparePart`. A part stays marked `data-canvas-new` so the reference's own
 * comparison still sets it aside.
 */
export const APPROVED_PARTS_DIR = path.join(REFERENCE_DIR, "approved-parts");
export const APPROVED_PARTS = {
  search: ["grouped", "search-open"],
  "switcher-changes": ["switcher"],
  "approve-next": ["comment-review"],
  "open-pin": ["comment-open", "comment-review"],
  "changed-screens": ["changed-switch", "changed-queue"],
  "design-system": ["design-system"],
  "review-hint": ["review-hint-hover"],
  "design-system-canvas": ["switcher"],
  "part-chips": ["grouped", "grouped-frame"],
  "part-flash": ["part-flash"],
  "part-uses": ["design-system", "part-uses", "cleanup", "cleanup-uses"],
  cleanup: ["cleanup", "cleanup-uses"],
  /* The Send button and its menu (marked by the harness in these states only): the menu open on two tabs in both themes (the
     reference's own two states are the dark ones), after Copy, and both press confirmations in both themes. */
  "handoff-send": ["handoff", "exploration-handoff", "handoff-light", "exploration-handoff-light", "handoff-paste", ...["dark", "light"].flatMap((theme) => [`handoff-sent-${theme}`, `handoff-copied-${theme}`])],
  /* Reference pictures in an exploration: options as journeys of three frames under a row of pictures, and options drawn by
     option, each frame with its own pictures. The whole world in view. */
  "exploration-references": ["dark", "light"].flatMap((theme) => [`exploration-references-${theme}`, `exploration-by-option-${theme}`]),
  /* The canvas server's page a frame's Open shows in its new tab, loading and with the app not running. */
  "open-progress": ["dark", "light"].flatMap((theme) => [`open-progress-${theme}`, `open-failed-${theme}`]),
  /* A comment open with pictures attached, saved (under its words) and being edited (inside the field, at its top): the whole box,
     so where the pictures sit in it is held too. */
  "note-attachments": ["dark", "light"].flatMap((theme) => [`note-attachments-${theme}`, `note-attachments-edit-${theme}`]),
  /* The review row with a question waiting and counted, and on the comments when every waiting one holds a question (no
     Approve All slot or divider, left edge held). */
  "review-row": ["dark", "light"].flatMap((theme) => [`review-question-${theme}`, `review-mass-empty-${theme}`]),
  "system-outline": ["system-outline"],
  "device-tablet": ["grouped"],
  "comment-rounds": ["comment-rounds", "comment-rounds-open"],
  /* The canvases home page (`/design-canvas/`) over 1, 8, 33 and 100 canvases and a search that finds none, in both themes. */
  home: ["dark", "light"].flatMap((theme) => [1, 8, 33, 100, "nothing"].map((one) => `home-${one}-${theme}`)),
};

/** The computed styles every reference element must keep. */
export const STYLE_KEYS = [
  "fontFamily",
  "fontSize",
  "fontWeight",
  "lineHeight",
  "letterSpacing",
  "color",
  "backgroundColor",
  "backgroundImage",
  "borderWidth",
  "borderStyle",
  "borderColor",
  "borderRadius",
  "padding",
  "gap",
  "boxShadow",
  "opacity",
  "fontSmoothing",
  "textTransform",
  "whiteSpace",
];

export const readStylesFile = (dir) => JSON.parse(readFileSync(path.join(dir, "styles.json"), "utf8"));

/** The data-canvas attributes the reference's keys name. */
export function vocabulary(reference) {
  const names = new Set();
  for (const state of Object.values(reference.states))
    for (const key of Object.keys(state.elements)) for (const one of key.matchAll(/\[(data-canvas-[a-z-]+)/g)) names.add(one[1]);
  return [...names].sort();
}

/** A key's DOM path, without its text and its duplicate marks. */
const pathOf = (key) => key.replace(/( \+)+$/, "").replace(/ ".*"$/, "");
const steps = (key) => pathOf(key).split(" > ");
const anchors = (key) => steps(key).filter((step) => step.includes("[data-canvas-"));
const plain = (step) => step.replace(/:\d+$/, "");
const belowAnchor = (key) => {
  const all = steps(key);
  let at = all.length - 1;
  while (at >= 0 && !all[at].includes("[data-canvas-")) at -= 1;
  return { anchor: at >= 0 ? all[at] : "", tail: all.slice(at + 1).map(plain).join(" > ") };
};

/**
 * Words as matching reads them: spacing ignored (two text nodes read as one run with a space between), and the zoom readout's
 * number left out, since it is a value the camera sets, not part of the design (`LIVE_TEXT`).
 */
export const LIVE_TEXT = /^\d+\s*%$/;
const words = (text) => (LIVE_TEXT.test(text ?? "") ? "#%" : (text ?? "").replace(/\s+/g, ""));

function signatures(key, element) {
  const own = `${element.tag}|${words(element.text)}|${element.label ?? ""}|${element.role ?? ""}`;
  const below = belowAnchor(key);
  return [
    /* The key's own words are the first 40 characters, so a long text whose later words changed (the Hand Off prompt) is
       still found at its place. */
    `key:${pathOf(key)}|${words(key.replace(/( \+)+$/, "").match(/ "(.*)"$/)?.[1])}`,
    `anchors:${anchors(key).join(" > ")}|${own}`,
    `below:${below.anchor} >> ${below.tail}|${own}`,
    `text:${element.tag}|${words(element.text)}|${element.label ?? ""}`,
  ];
}

/**
 * Pairs every reference element of one state with today's. Returns `{ pairs: [[refKey, curKey]], missing: [refKey], extra:
 * [curKey] }`; elements of new parts are left out of `extra` and returned as `parts`.
 */
export function matchState(reference, current) {
  const refKeys = Object.keys(reference);
  const parts = Object.keys(current).filter((key) => current[key].part);
  /* A new part's elements are matched too, so an existing element a new feature restyles is found (and its change reported as
     the part's, for the lint) rather than counted missing. */
  let curKeys = Object.keys(current);
  let left = refKeys;
  const pairs = [];
  for (let level = 0; level < 4; level += 1) {
    const pool = new Map();
    for (const key of curKeys) {
      const sig = signatures(key, current[key])[level];
      if (!pool.has(sig)) pool.set(sig, []);
      pool.get(sig).push(key);
    }
    const next = [];
    const taken = new Set();
    for (const key of left) {
      const sig = signatures(key, reference[key])[level];
      const list = pool.get(sig);
      /* The last level, text alone, is used only for an element with words, and only when they name one element on each side. */
      const worded = Boolean(reference[key].text || reference[key].label);
      if (level === 3 && (!worded || list?.length !== 1 || left.filter((one) => signatures(one, reference[one])[3] === sig).length !== 1)) {
        next.push(key);
        continue;
      }
      if (list?.length) {
        const found = list.shift();
        pairs.push([key, found]);
        taken.add(found);
      } else next.push(key);
    }
    left = next;
    curKeys = curKeys.filter((key) => !taken.has(key));
  }
  return { pairs, missing: left, extra: curKeys.filter((key) => !current[key].part), parts };
}

const union = (boxes) => {
  if (!boxes.length) return null;
  const x = Math.min(...boxes.map((b) => b.x));
  const y = Math.min(...boxes.map((b) => b.y));
  return { x, y, w: Math.max(...boxes.map((b) => b.x + b.w)) - x, h: Math.max(...boxes.map((b) => b.y + b.h)) - y };
};
const gapOf = (element) => {
  const [row, column] = String(element?.style.gap ?? "").split(" ").map((one) => Number.parseFloat(one) || 0);
  return { row: row ?? 0, column: column ?? row ?? 0 };
};
const overlapsY = (a, b) => a.y < b.y + b.h && b.y < a.y + a.h;
const overlapsX = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w;

/**
 * How far new parts explain a change in one of today's elements, as allowances for `elementDifferences`:
 *   - parts inside it: it may grow by their extent plus its own gap, and move by as much (a box anchored on its far side);
 *   - parts beside it, under the same parent and on the same row (or in the same column): it may move by their extent plus the
 *     parent's gap, and nothing else about it may change.
 */
export function allowanceFor(curKey, current, parts) {
  const own = pathOf(curKey);
  const element = current[curKey];
  /* A part's room includes its margins: a divider's spacing is part of what it adds to a row. */
  const outer = (key) => {
    const { box, margin } = current[key];
    const [top = 0, right = top, bottom = top, left = right] = String(margin ?? "0").split(" ").map((one) => Math.max(0, Number.parseFloat(one) || 0));
    return { x: box.x - left, y: box.y - top, w: box.w + left + right, h: box.h + top + bottom };
  };
  const room = { dx: 0, dy: 0, dw: 0, dh: 0, besideX: 0 };
  const inside = parts.filter((key) => pathOf(key).startsWith(`${own} > `));
  const within = union(inside.map(outer));
  if (within) {
    /* The gap a part adds is its own row's, wherever that row sits inside this element: an outer box grows by the part and
       the gap beside it in the row that holds it, not by its own gap, which may be none. */
    const rowGap = (key) => {
      const holder = pathOf(key).split(" > ").slice(0, -1).join(" > ");
      return gapOf(Object.entries(current).find(([one]) => pathOf(one) === holder)?.[1]);
    };
    const gap = inside.reduce(
      (most, key) => ({ row: Math.max(most.row, rowGap(key).row), column: Math.max(most.column, rowGap(key).column) }),
      gapOf(element),
    );
    room.dw = within.w + gap.column;
    room.dh = within.h + gap.row;
  }
  /* Parts elsewhere in the same parent move it, by at most their own extent and the parent's gap. */
  const parent = own.split(" > ").slice(0, -1).join(" > ");
  if (parent) {
    const parentElement = Object.entries(current).find(([key]) => pathOf(key) === parent)?.[1];
    const gap = gapOf(parentElement);
    const beside = union(
      parts.filter((key) => pathOf(key).startsWith(`${parent} > `) && pathOf(key) !== own && !pathOf(key).startsWith(`${own} > `)).map(outer),
    );
    if (beside) {
      room.dx = beside.w + gap.column;
      room.dy = beside.h + gap.row;
      /* Only a part on the same row, which is what can take width from it. */
      if (overlapsY(beside, element.box)) room.besideX = room.dx;
    }
  }
  room.dx = Math.max(room.dx, room.dw);
  room.dy = Math.max(room.dy, room.dh);
  return room;
}

const near = (a, b, tolerance) => Math.abs(a - b) <= tolerance;

/** A transform's six numbers (`none` is the identity). */
const matrixOf = (value) => {
  const found = String(value ?? "none").match(/^matrix\(([^)]+)\)$/);
  return found ? found[1].split(",").map(Number) : String(value ?? "none") === "none" ? [1, 0, 0, 1, 0, 0] : null;
};
/**
 * Two transforms that draw the same: equal, or scales within 0.0005 of each other with the same offsets. The reference's note
 * boxes carry a counter-zoom of 1.00003 where the camera rests at 1.
 */
export function sameTransform(a, b) {
  if ((a ?? "none") === (b ?? "none")) return "same";
  const x = matrixOf(a);
  const y = matrixOf(b);
  if (!x || !y) return "different";
  const close = x.every((one, i) => near(one, y[i], i < 4 ? 0.0005 : 0.05));
  return close ? "close" : "different";
}

/**
 * Two computed values that draw the same: equal, or the same words with every number within 0.1 percent. A line held at a
 * few screen pixels is computed from the zoom (`--canvas-inv-zoom`), and two viewers fitting the same world can rest a hair
 * apart: 13.0663px against 13.0684px is the same line.
 */
export function sameStyle(a, b) {
  if ((a ?? "") === (b ?? "")) return true;
  const split = (value) => String(value ?? "").split(/(-?\d*\.?\d+)/);
  const x = split(a);
  const y = split(b);
  if (x.length !== y.length) return false;
  return x.every((one, i) => (i % 2 === 0 ? one === y[i] : near(Number(one), Number(y[i]), Math.max(0.0001, Math.abs(Number(one)) * 0.001))));
}

/**
 * Every difference between a reference element and today's: a computed style, its size, its place. `shift(refEl, curEl)` says
 * how far a new part beside it explains a move (`{ dx, dy, dw, dh }` allowances), or null.
 */
export function elementDifferences(refEl, curEl, { tolerance = 0.5, allowance, viewport } = {}) {
  const out = [];
  for (const name of STYLE_KEYS) {
    if (!sameStyle(refEl.style[name], curEl.style[name])) out.push({ what: name, reference: refEl.style[name], now: curEl.style[name] });
  }
  if ((refEl.drawnIn ?? "") !== (curEl.drawnIn ?? "")) out.push({ what: "drawnIn", reference: refEl.drawnIn, now: curEl.drawnIn });
  const room = allowance ?? { dx: 0, dy: 0, dw: 0, dh: 0 };
  /* Boxes are judged by what the window shows: a frame's name running off the right edge narrowed out of sight is the same
     picture. Without a viewport, the whole box. */
  const seen = (box) => {
    if (!viewport) return box;
    const x = Math.max(0, box.x);
    const y = Math.max(0, box.y);
    return { x, y, w: Math.max(0, Math.min(viewport.w, box.x + box.w) - x), h: Math.max(0, Math.min(viewport.h, box.y + box.h) - y) };
  };
  const a = seen(refEl.box);
  const b = seen(curEl.box);
  if (viewport && a.w * a.h === 0 && b.w * b.h === 0) return out;
  const dw = b.w - a.w;
  /* A bar centered by translating half its width (`-translate-x-1/2`) moves its offset by half of what its new parts add. */
  const centered = (() => {
    const x = matrixOf(refEl.style.transform);
    const y = matrixOf(curEl.style.transform);
    return Boolean(x && y && dw > 0 && dw <= room.dw + tolerance && x.every((one, i) => i === 4 || near(one, y[i], 0.0005)) && near(y[4] - x[4], -dw / 2, tolerance + 0.5));
  })();
  if (sameTransform(refEl.style.transform, curEl.style.transform) === "different" && !centered)
    out.push({ what: "transform", reference: refEl.style.transform, now: curEl.style.transform });
  const dh = b.h - a.h;
  /* A part beside it in its row may also take width from it (a name gives way to the link that shows after it), so it may
     narrow, though it keeps its place and its height. */
  const givesWay = dw < 0 && room.besideX > 0;
  if (!near(dw, 0, tolerance) && !(dw > 0 && dw <= room.dw + tolerance) && !givesWay) out.push({ what: "width", reference: a.w, now: b.w });
  if (!near(dh, 0, tolerance) && !(dh > 0 && dh <= room.dh + tolerance)) out.push({ what: "height", reference: a.h, now: b.h });
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  if (!near(dx, 0, tolerance) && !(Math.abs(dx) <= room.dx + tolerance)) out.push({ what: "x", reference: a.x, now: b.x });
  if (!near(dy, 0, tolerance) && !(Math.abs(dy) <= room.dy + tolerance)) out.push({ what: "y", reference: a.y, now: b.y });
  return out;
}

/* ---------- pictures ---------- */

/** Decodes an 8-bit RGB or RGBA PNG (what Chrome's screenshots are) into `{ w, h, rgba }`. */
export function decodePng(file) {
  const bytes = readFileSync(file);
  let at = 8;
  let w = 0;
  let h = 0;
  let type = 0;
  const data = [];
  while (at < bytes.length) {
    const length = bytes.readUInt32BE(at);
    const name = bytes.toString("latin1", at + 4, at + 8);
    const body = bytes.subarray(at + 8, at + 8 + length);
    if (name === "IHDR") {
      w = body.readUInt32BE(0);
      h = body.readUInt32BE(4);
      if (body[8] !== 8 || body[12] !== 0) throw new Error(`${file}: only 8-bit, non-interlaced PNGs are read`);
      type = body[9];
    } else if (name === "IDAT") data.push(body);
    else if (name === "IEND") break;
    at += 12 + length;
  }
  const channels = type === 6 ? 4 : type === 2 ? 3 : 0;
  if (!channels) throw new Error(`${file}: PNG colour type ${type} is not read`);
  const raw = zlib.inflateSync(Buffer.concat(data));
  const stride = w * channels;
  const rgba = Buffer.alloc(w * h * 4);
  let previous = Buffer.alloc(stride);
  for (let y = 0; y < h; y += 1) {
    const filter = raw[y * (stride + 1)];
    const line = Buffer.from(raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)));
    for (let x = 0; x < stride; x += 1) {
      const left = x >= channels ? line[x - channels] : 0;
      const up = previous[x];
      const corner = x >= channels ? previous[x - channels] : 0;
      let add = 0;
      if (filter === 1) add = left;
      else if (filter === 2) add = up;
      else if (filter === 3) add = (left + up) >> 1;
      else if (filter === 4) {
        const p = left + up - corner;
        const pa = Math.abs(p - left);
        const pb = Math.abs(p - up);
        const pc = Math.abs(p - corner);
        add = pa <= pb && pa <= pc ? left : pb <= pc ? up : corner;
      }
      line[x] = (line[x] + add) & 255;
    }
    for (let x = 0; x < w; x += 1) {
      for (let c = 0; c < 3; c += 1) rgba[(y * w + x) * 4 + c] = line[x * channels + c];
      rgba[(y * w + x) * 4 + 3] = channels === 4 ? line[x * channels + 3] : 255;
    }
    previous = line;
  }
  return { w, h, rgba };
}

/**
 * The pixels that differ between two pictures of the same size, outside `masks` (boxes in page pixels, grown by `grow` on every
 * side for antialiased edges). Returns `{ differ, total, box }`, `box` the bounds of what differs.
 */
export function pixelDifference(a, b, { masks = [], grow = 1 } = {}) {
  if (a.w !== b.w || a.h !== b.h) return { differ: a.w * a.h, total: a.w * a.h, box: { x: 0, y: 0, w: a.w, h: a.h }, size: true };
  const masked = new Uint8Array(a.w * a.h);
  for (const m of masks) {
    const x0 = Math.max(0, Math.floor(m.x - grow));
    const y0 = Math.max(0, Math.floor(m.y - grow));
    const x1 = Math.min(a.w, Math.ceil(m.x + m.w + grow));
    const y1 = Math.min(a.h, Math.ceil(m.y + m.h + grow));
    for (let y = y0; y < y1; y += 1) masked.fill(1, y * a.w + x0, y * a.w + x1);
  }
  let differ = 0;
  let minX = a.w;
  let minY = a.h;
  let maxX = -1;
  let maxY = -1;
  for (let i = 0; i < a.w * a.h; i += 1) {
    if (masked[i]) continue;
    const o = i * 4;
    /* Two levels of 255 on a channel are the compositor's rounding of the same color (one on a fill, two where it meets a glyph's
       edge), which the eye cannot see; a real change is many levels (the mutation check's five percent of white is thirteen). */
    if (Math.abs(a.rgba[o] - b.rgba[o]) > 2 || Math.abs(a.rgba[o + 1] - b.rgba[o + 1]) > 2 || Math.abs(a.rgba[o + 2] - b.rgba[o + 2]) > 2) {
      differ += 1;
      const x = i % a.w;
      const y = (i - x) / a.w;
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    }
  }
  return { differ, total: a.w * a.h, box: differ ? { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 } : null };
}

/**
 * The reference one state is held against: the approved variant's picture and elements where the approved changes reach that
 * state (tool/tests/design-reference/approved/), else the e5c39c8 reference's. `{ label, viewport, elements, picture }`.
 */
export function referenceStates(dir = REFERENCE_DIR) {
  const base = readStylesFile(dir);
  const approvedDir = path.join(dir, "approved");
  let approved = { states: {} };
  try {
    approved = readStylesFile(approvedDir);
  } catch {}
  return Object.fromEntries(
    Object.entries(base.states).map(([name, state]) => {
      const own = approved.states[name];
      return [name, { ...(own ?? state), picture: path.join(own ? approvedDir : dir, `${name}.png`), approved: Boolean(own) }];
    }),
  );
}

const moved = (a, b, tolerance = 0.5) =>
  !near(a.x, b.x, tolerance) || !near(a.y, b.y, tolerance) || !near(a.w, b.w, tolerance) || !near(a.h, b.h, tolerance);

/**
 * One state, held against its reference. `reference` is one entry of `referenceStates()`, `current` the same state as current.mjs
 * recorded it, `picture` today's PNG. Returns `{ problems, parts, masks, pixels }`:
 *   problems  every reference element that is gone, every element of today's that is neither a reference element nor marked
 *             as a new part, and every difference in a matched element that new parts do not explain
 *   parts     today's elements of new parts, by part name, for the lint
 *   masks     what the picture comparison leaves out: the new parts, the zoom readout (a value, not design), and the old and
 *             new place of every element a new part moved or resized
 *   pixels    the picture comparison outside the masks (`pixelDifference`)
 */
/* How far an element's shadow reaches past its box, so a moved element's mask covers what it paints. */
const shadowReach = (style) =>
  String(style.boxShadow ?? "none")
    .split(/,(?![^(]*\))/)
    .map((one) => one.replace(/rgba?\([^)]*\)/, "").trim().split(/\s+/).map((n) => Math.abs(Number.parseFloat(n)) || 0))
    /* Chrome paints a blur out to about one and a half times its radius. */
    .reduce((most, [x = 0, y = 0, blur = 0, spread = 0]) => Math.max(most, Math.max(x, y) + blur * 2 + spread), 0);
const grown = (box, by) => ({ x: box.x - by, y: box.y - by, w: box.w + by * 2, h: box.h + by * 2 });

/**
 * An approved new part, held against its locked copy: the same elements (by key) with the same computed styles and boxes, and
 * the same pixels inside the part's boxes. Returns the problems, none when it draws as approved. Pictures are PNG paths or
 * decoded pictures.
 */
export function comparePart(part, locked, current, lockedPicture, currentPicture) {
  const own = (state) => Object.fromEntries(Object.entries(state.elements).filter(([, element]) => element.part === part));
  const a = own(locked);
  const b = own(current);
  const problems = [];
  for (const key of Object.keys(a)) {
    if (!b[key]) problems.push(`gone: ${key}`);
    else for (const one of elementDifferences(a[key], b[key])) problems.push(`${key}: ${one.what} is ${JSON.stringify(one.now)}, approved ${JSON.stringify(one.reference)}`);
  }
  for (const key of Object.keys(b)) if (!a[key]) problems.push(`not in the approved part: ${key}`);
  /* A picture is a PNG's path, or already decoded (`{ w, h, rgba }`). */
  const one = typeof lockedPicture === "string" ? decodePng(lockedPicture) : lockedPicture;
  const two = typeof currentPicture === "string" ? decodePng(currentPicture) : currentPicture;
  if (one.w !== two.w || one.h !== two.h) return [...problems, "the picture's size changed"];
  let differ = 0;
  const seen = new Uint8Array(one.w * one.h);
  for (const { box } of Object.values(a)) {
    for (let y = Math.max(0, Math.floor(box.y)); y < Math.min(one.h, Math.ceil(box.y + box.h)); y += 1)
      for (let x = Math.max(0, Math.floor(box.x)); x < Math.min(one.w, Math.ceil(box.x + box.w)); x += 1) {
        const i = y * one.w + x;
        if (seen[i]) continue;
        seen[i] = 1;
        const o = i * 4;
        if (one.rgba[o] !== two.rgba[o] || one.rgba[o + 1] !== two.rgba[o + 1] || one.rgba[o + 2] !== two.rgba[o + 2]) differ += 1;
      }
  }
  if (differ > 0) problems.push(`${differ} pixels differ inside the part`);
  return problems;
}

export function compareState(reference, current, picture) {
  const ref = reference.elements;
  const cur = current.elements;
  const match = matchState(ref, cur);
  const paired = new Map(match.pairs);
  const keyAt = (elements) => new Map(Object.keys(elements).map((key) => [pathOf(key), key]));
  const refAt = keyAt(ref);
  /* An element that kept its place inside its parent moved only because the parent did, which the parent's own check judges. */
  const followsParent = (refKey, curKey) => {
    const parentRef = refAt.get(pathOf(refKey).split(" > ").slice(0, -1).join(" > "));
    const parentCur = parentRef && paired.get(parentRef);
    if (!parentCur) return false;
    const a = ref[refKey].box;
    const b = cur[curKey].box;
    const pa = ref[parentRef].box;
    const pb = cur[parentCur].box;
    return near(a.x - pa.x, b.x - pb.x, 0.5) && near(a.y - pa.y, b.y - pb.y, 0.5);
  };
  /* A reference element not recorded today because, kept in its place inside its parent (found again, its own move judged by
     its own check), it now lies outside the window: out of view, not gone. Only elements in view are recorded. */
  const view = current.viewport ?? reference.viewport;
  const pushedOutOfView = (refKey) => {
    const parentRef = refAt.get(pathOf(refKey).split(" > ").slice(0, -1).join(" > "));
    const parentCur = parentRef && paired.get(parentRef);
    if (!parentCur || !view) return false;
    const a = ref[refKey].box;
    const pa = ref[parentRef].box;
    const pb = cur[parentCur].box;
    const x = pb.x + (a.x - pa.x);
    const y = pb.y + (a.y - pa.y);
    return x >= view.w || y >= view.h || x + a.w <= 0 || y + a.h <= 0;
  };
  const problems = [];
  for (const key of match.missing) if (!pushedOutOfView(key)) problems.push(`gone: ${key}`);
  for (const key of match.extra) problems.push(`not in the reference and not marked as a new part: ${key}`);
  const masks = [];
  const restyled = [];
  for (const [refKey, curKey] of match.pairs) {
    const a = ref[refKey];
    const b = cur[curKey];
    const differences = elementDifferences(a, b, { allowance: allowanceFor(curKey, cur, match.parts), viewport: current.viewport ?? reference.viewport });
    if (b.part) {
      restyled.push({ part: b.part, key: refKey, differences });
      /* With what its shadow paints past its box, then and now: an outline drawn as a shadow reaches outside it. */
      masks.push(grown(a.box, shadowReach(a.style)), grown(b.box, shadowReach(b.style)));
      continue;
    }
    const follows = followsParent(refKey, curKey);
    for (const one of differences) {
      if ((one.what === "x" || one.what === "y") && follows) continue;
      problems.push(`${refKey}: ${one.what} is ${JSON.stringify(one.now)}, the reference has ${JSON.stringify(one.reference)}`);
    }
    /* Masked as well: a text longer than its key whose later words changed (the Hand Off prompt is generated, not designed),
       and an element whose transform differs below what the eye can see (`sameTransform`), which still rasters differently. */
    const reworded = (a.text ?? "").length > 40 && (a.text !== b.text || a.text.length >= 80);
    const rescaled = sameTransform(a.style.transform, b.style.transform) === "close";
    if (moved(a.box, b.box) || LIVE_TEXT.test(a.text ?? "") || reworded || rescaled) {
      const reach = shadowReach(b.style);
      masks.push(grown(a.box, reach), grown(b.box, reach));
    }
  }
  for (const key of match.parts) {
    const { box, margin, style } = cur[key];
    const [top = 0, right = top, bottom = top, left = right] = String(margin ?? "0").split(" ").map((one) => Math.max(0, Number.parseFloat(one) || 0));
    masks.push(grown({ x: box.x - left, y: box.y - top, w: box.w + left + right, h: box.h + top + bottom }, shadowReach(style)));
  }
  const pixels = pixelDifference(decodePng(reference.picture), decodePng(picture), { masks });
  return { problems, parts: match.parts.map((key) => ({ key, ...cur[key] })), restyled, masks, pixels };
}

/* ---------- rules on what a state measures of its own drawing ---------- */

/**
 * Rules a state's measured facts must keep (`facts` on a state in current.mjs), whatever the lock holds: each returns the
 * problems, none when the drawing keeps it. They hold what a relock could otherwise carry over unseen.
 */
const within = (a, b, by = 1) => Math.abs(a - b) <= by;
/* The empty room a Send confirmation may leave after its words, past the padding, in whole pixels: the approved Sent and Prompt
   Copied leave 3 and 4. */
export const SEND_SLACK = 4;
export const FACT_RULES = {
  /* A reference picture is as tall as the option's frame, its row starts where the option's first frame starts, and the option's
     later frames follow at one frame gap, never pushed right by a row of pictures wider than the first frame. */
  "references-row": ({ options }) => [
    ...options.flatMap(({ id, frames, references }) => {
      const out = [];
      if (references.length < 2) out.push(`${id}: ${references.length} reference pictures drawn, the sample has 2`);
      const first = frames[0];
      const rowEnd = Math.max(...references.map((one) => one.x + one.w));
      if (!(rowEnd > first.x + first.w)) out.push(`${id}: the reference row is no wider than the first frame, so the sample cannot show a push`);
      for (const one of references) if (!within(one.h, first.h)) out.push(`${id}: a reference picture is ${one.h}px tall, the frame ${first.h}px`);
      if (references.length && !within(references[0].x, first.x)) out.push(`${id}: the reference row starts at ${references[0].x}, the frame at ${first.x}`);
      const gaps = frames.slice(1).map((one, at) => one.x - (frames[at].x + frames[at].w));
      if (gaps.some((gap) => !within(gap, gaps[gaps.length - 1]))) out.push(`${id}: the gaps between its frames are ${gaps.join(", ")}, not one gap`);
      if (frames.some((one) => !within(one.y, first.y))) out.push(`${id}: its frames are not on one line`);
      /* Spaced as the frames are: side by side at the frames' gap, and each name as far above its picture as a caption above its
         frame. */
      const pictureGaps = references.slice(1).map((one, at) => one.x - (references[at].x + references[at].w));
      for (const gap of pictureGaps) if (gaps.length && !within(gap, gaps[0])) out.push(`${id}: ${Math.round(gap)}px between its reference pictures, ${Math.round(gaps[0])}px between its frames`);
      const captionGap = first.y - (first.caption.y + first.caption.h);
      for (const one of references) {
        const nameGap = one.y - (one.name.y + one.name.h);
        if (!within(nameGap, captionGap)) out.push(`${id}: ${Math.round(nameGap)}px from a reference name to its picture, ${Math.round(captionGap)}px from the caption to its frame`);
      }
      return out;
    }),
    /* The air from one option's pictures down to its frames is the air from the option above's frames down to these pictures, so
       the pictures read as a row of the panel like any other. */
    ...options.slice(1).flatMap(({ id, frames, references }, at) => {
      if (!references.length) return [];
      const below = frames[0].y - Math.max(...references.map((one) => one.y + one.h));
      const above = Math.min(...references.map((one) => one.y)) - Math.max(...options[at].frames.map((one) => one.y + one.h));
      return within(below, above) ? [] : [`${id}: ${Math.round(below)}px from its reference pictures to its frames, ${Math.round(above)}px from the frames above to the pictures`];
    }),
  ],
  /* An option's row drawn by option: its frames on one line at one gap, never pushed right by the pictures above them, every
     picture as tall as the frames, and the row's pictures in frame order at the frames' gap, each frame's starting at the frame or
     past the pictures before them. */
  "by-option-row": ({ options }) =>
    options.flatMap(({ id, frames }) => {
      const out = [];
      const gaps = frames.slice(1).map((one, at) => one.x - (frames[at].x + frames[at].w));
      if (frames.some((one) => one.references.length < 2)) return [`${id}: a frame shows fewer than the sample's 2 reference pictures`];
      /* The frame gap, read where nothing can push it: between one frame's own two pictures. */
      const [one, two] = frames[0].references;
      const gap = two.x - (one.x + one.w);
      if (gaps.some((each) => !within(each, gap))) out.push(`${id}: the gaps between its frames are ${gaps.map(Math.round).join(", ")}, the frames' gap is ${Math.round(gap)}`);
      if (frames.some((each) => !within(each.y, frames[0].y))) out.push(`${id}: its frames are not on one line`);
      const pictures = frames.flatMap((one) => one.references);
      for (const one of pictures) if (!within(one.h, frames[0].h)) out.push(`${id}: a reference picture is ${Math.round(one.h)}px tall, the frames ${Math.round(frames[0].h)}px`);
      const pictureGaps = pictures.slice(1).map((one, at) => one.x - (pictures[at].x + pictures[at].w));
      if (pictureGaps.some((each) => !within(each, gap))) out.push(`${id}: the gaps between its reference pictures are ${pictureGaps.map(Math.round).join(", ")}, the frames' gap is ${Math.round(gap)}`);
      for (const [at, one] of frames.entries()) {
        const first = one.references[0];
        if (!first) continue;
        const start = at === 0 ? one.x : Math.max(one.x, frames[at - 1].references.at(-1).x + frames[at - 1].references.at(-1).w + gap);
        if (!within(first.x, start)) out.push(`${id}: frame ${at + 1}'s pictures start at ${Math.round(first.x)}, not at ${Math.round(start)}`);
      }
      return out;
    }),
  /* A confirmation on the Send button keeps the width the press held, and its words fill it: they start at the padding, and
     end no more than `SEND_SLACK` past the padding before the arrow (a shorter confirmation in the held width). */
  "send-fill": ({ words, left, right, width, pressedWidth, contentLeft, contentRight, paddingLeft, paddingRight }) => {
    const out = [];
    if (typeof pressedWidth !== "number") out.push(`"${words}": the width at the press was not measured`);
    else if (!within(width, pressedWidth, 0.5)) out.push(`"${words}": ${width}px wide, the pressed button was ${pressedWidth}px`);
    if (!within(contentLeft - left, paddingLeft)) out.push(`"${words}": ${Math.round(contentLeft - left)}px before its words, the padding is ${paddingLeft}px`);
    /* In whole pixels: the words' own width carries a fraction of a pixel. */
    const after = Math.round(right - contentRight);
    if (after < paddingRight - 1 || after > paddingRight + SEND_SLACK) out.push(`"${words}": ${Math.round(after)}px after its words, the padding is ${paddingRight}px and at most ${SEND_SLACK}px more is allowed`);
    return out;
  },
};

/** The problems of one state's facts, by its rule. */
export const factProblems = (facts) => (facts && FACT_RULES[facts.rule] ? FACT_RULES[facts.rule](facts) : facts ? [`no rule named ${facts.rule}`] : []);

/* ---------- the lint for new parts ---------- */

const LINT_KEYS = {
  color: ["color", "backgroundColor", "borderColor"],
  font: ["fontFamily"],
  fontSize: ["fontSize"],
  fontWeight: ["fontWeight"],
  lineHeight: ["lineHeight"],
  radius: ["borderRadius"],
  spacing: ["padding", "gap"],
  shadow: ["boxShadow"],
};
const round = (n, places = 3) => Math.round(n * 10 ** places) / 10 ** places;
/* A color as its channels, so `rgb(1, 2, 3)`, `rgba(1, 2, 3, 1)` and the hsl() that computes to it are one value. */
function colorValue(value) {
  /* A Tailwind opacity variable is 1 unless a class sets it; the reference's classes never do on their own. */
  const text = String(value).trim().replace(/var\([^()]*\)/g, "1");
  const hex = text.match(/^#([0-9a-f]{3,8})$/i);
  if (hex) {
    const h = hex[1].length <= 4 ? [...hex[1]].map((c) => c + c).join("") : hex[1];
    const [r, g, b, a = 255] = h.match(/../g).map((one) => Number.parseInt(one, 16));
    return `${r},${g},${b},${round(a / 255, 2)}`;
  }
  const found = text.match(/^(rgba?|hsla?)\(([^)]*)\)$/);
  if (!found) return text;
  const parts = found[2].split(/[,\s/]+/).filter(Boolean);
  const alpha = parts[3] === undefined ? 1 : parts[3].endsWith("%") ? Number.parseFloat(parts[3]) / 100 : Number(parts[3]);
  if (found[1].startsWith("rgb")) return `${parts.slice(0, 3).map(Number).join(",")},${round(alpha, 3)}`;
  const hue = Number.parseFloat(parts[0]);
  const sat = Number.parseFloat(parts[1]) / 100;
  const light = Number.parseFloat(parts[2]) / 100;
  const k = (n) => (n + hue / 30) % 12;
  const a = sat * Math.min(light, 1 - light);
  const f = (n) => Math.round(255 * (light - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1))));
  return `${f(0)},${f(8)},${f(4)},${round(alpha, 3)}`;
}
const px = (value) => {
  const text = String(value).trim();
  if (/^-?[\d.]+rem$/.test(text)) return `${round(Number.parseFloat(text) * 16, 3)}px`;
  if (/^-?[\d.]+px$/.test(text)) return `${round(Number.parseFloat(text), 3)}px`;
  if (text === "0") return "0px";
  return text;
};
const lengths = (value) => String(value).split(/\s+/).filter(Boolean).map(px);

function valuesOf(kind, style) {
  const out = [];
  for (const name of LINT_KEYS[kind]) {
    const value = style[name];
    if (value === undefined) continue;
    /* A border color with no border draws nothing. */
    if (name === "borderColor" && lengths(style.borderWidth ?? "0px").every((one) => one === "0px")) continue;
    if (kind === "color") out.push(colorValue(value));
    else if (kind === "spacing" || kind === "radius") out.push(...lengths(value));
    else if (kind === "lineHeight") {
      out.push(px(value));
      const size = Number.parseFloat(style.fontSize);
      if (/px$/.test(value) && size) out.push(`x${round(Number.parseFloat(value) / size, 2)}`);
    } else out.push(String(value));
  }
  return out;
}

/** The values a compiled stylesheet declares, by the lint's kinds (shadows and families come from the computed styles). */
export function stylesheetValues(css) {
  const set = Object.fromEntries(Object.keys(LINT_KEYS).map((kind) => [kind, new Set()]));
  for (const one of css.matchAll(/(?:rgba?|hsla?)\([^()]*(?:\([^()]*\)[^()]*)*\)|#[0-9a-f]{3,8}\b/gi)) {
    const value = colorValue(one[0]);
    if (/^\d+,\d+,\d+,[\d.]+$/.test(value)) set.color.add(value);
  }
  for (const [, property, value] of css.matchAll(/([a-z-]+)\s*:\s*([^;}]+)/g)) {
    if (value.includes("var(") || value.includes("calc(")) continue;
    if (property === "font-size") set.fontSize.add(px(value));
    else if (property === "font-weight") set.fontWeight.add(value.trim());
    else if (property === "line-height") set.lineHeight.add(/^[\d.]+$/.test(value.trim()) ? `x${round(Number(value), 2)}` : px(value));
    else if (/^border(-[a-z]+)*-radius$/.test(property)) for (const one of lengths(value)) set.radius.add(one);
    else if (/^(padding|margin|gap|row-gap|column-gap)(-[a-z]+)?$/.test(property)) for (const one of lengths(value)) set.spacing.add(one.replace(/^-/, ""));
  }
  return set;
}

/**
 * Every value the reference uses, by kind: the computed styles of all its states (the approved variant's included), and what
 * its stylesheet declares (hover, focus and placeholder values never show in a picture at rest). Sorted lists, as locked in
 * tool/tests/design-reference/values.json.
 */
export function referenceValues(states, css = "") {
  const set = stylesheetValues(css);
  for (const state of Object.values(states))
    for (const element of Object.values(state.elements)) for (const kind of Object.keys(LINT_KEYS)) for (const one of valuesOf(kind, element.style)) set[kind].add(one);
  return Object.fromEntries(Object.entries(set).map(([kind, values]) => [kind, [...values].sort()]));
}

export const readValues = (dir = REFERENCE_DIR) => JSON.parse(readFileSync(path.join(dir, "values.json"), "utf8"));

/**
 * The new parts' values that the reference never uses: `[{ part, key, kind, value }]`. Transparent and zero values draw nothing
 * and pass. Inside the world (frames, headings, pins) sizes are scaled by the camera, so only colors, families and weights are
 * judged there; the matched elements beside them hold the sizes to the reference.
 */
/* A shadow as its layers: each one's color, and its offsets, blur and spread. */
const shadowLayers = (value) =>
  String(value ?? "none") === "none"
    ? []
    : String(value)
        .split(/,(?![^(]*\))/)
        .map((layer) => {
          const color = layer.match(/(?:rgba?|hsla?)\([^)]*\)/)?.[0] ?? "";
          return { color: colorValue(color), lengths: layer.replace(color, "").trim() };
        });

/**
 * Values a new part may use although the reference never does, each allowed by name: the Changed Screens queue's own orange
 * (its bar, the count on its switch, and its frame edge), so the queue reads apart from every color the canvas already gives a
 * meaning; and the monospace type of the chips under a screen, the type of the e5c39c8 file chips.
 */
const MONO = 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace';
/* Icons are solid, never white at lowered opacity: each of these is what the white it replaced drew over its surface. */
const ICON_ON_CHROME = "182,183,183,1"; // white/70 on the chrome
const ICON_ON_NEW_BAR = "223,232,239,1"; // white/85 on the new screens' bar
const ICON_ON_COMMENTS_BAR = "223,234,229,1"; // white/85 on the comments bar
const ICON_ON_CHROME_DISABLED = "80,83,83,1"; // that chrome grey on a disabled control, faded whole to 40 percent
/* The chrome's selected fill and its hairline, solid: what white at 16 and 14 percent drew on the chrome. */
const CHROME_SELECTED = "51,54,54,1";
const CHROME_DIVIDER = "46,49,49,1";
/* A view tab with nothing to show, clearly dimmer than a quiet one. */
const CHROME_EMPTY_TAB = "92,96,96,1";
export const APPROVED_VALUES = {
  "changed-screens": { color: ["184,92,0,1", "148,74,0,1", ICON_ON_NEW_BAR, ICON_ON_COMMENTS_BAR], "shadow color": ["255,165,61,0.95"] },
  "part-chips": { font: [MONO] },
  /* Search uses the reference's orange press-highlight color; the approved variant draws press highlights violet. */
  /* 81,65,48 is that orange at 18 percent made solid over the canvas ground: the fill of a match inside a frame. */
  search: { color: ["249,133,31,1", "249,133,31,0.18", "81,65,48,1", ICON_ON_CHROME, ICON_ON_CHROME_DISABLED, CHROME_SELECTED, CHROME_DIVIDER] },
  "review-hint": { color: [ICON_ON_NEW_BAR, ICON_ON_COMMENTS_BAR] },
  /* Where it's used takes the 8px corner of the reference's Hand Off prompt box, which the approved variant no longer draws. */
  "part-uses": { radius: ["8px"] },
  /* The side list's surface, a step lighter than the panels so it never reads as the canvas list open above it. */
  "system-outline": { color: ["23,28,28,1"] },
  /* The off state the desktop and phone buttons already draw in, on the canvas with no devices. */
  "device-tablet": { color: ["80,83,83,1"] },
  /* The Design System sheet's state labels (105,123,134) and its row divider and background (238,242,244). */
  /* 95,112,122 is the sheet's quiet words (state names, screen counts) as the Design System tab draws them (GLYPH in system-world.tsx). */
  "design-system": { color: ["105,123,134,1", "95,112,122,1", "238,242,244,1", CHROME_SELECTED, CHROME_EMPTY_TAB] },
  cleanup: { color: [CHROME_SELECTED, CHROME_EMPTY_TAB] },
};

export function partProblems(parts, values) {
  const allowed = Object.fromEntries(Object.entries(values).map(([kind, list]) => [kind, new Set(list)]));
  /* A new shadow may compose the reference's layers anew: each layer's color and its lengths must be the reference's. */
  const layers = new Set(values.shadow.flatMap((one) => shadowLayers(one)).map((layer) => layer.lengths));
  const shadowColors = new Set([...values.color, ...values.shadow.flatMap((one) => shadowLayers(one)).map((layer) => layer.color)]);
  const out = [];
  for (const one of parts) {
    for (const kind of Object.keys(LINT_KEYS)) {
      if (kind === "shadow") {
        for (const layer of shadowLayers(one.style.boxShadow)) {
          if (/,0$/.test(layer.color)) continue;
          if (!shadowColors.has(layer.color) && !APPROVED_VALUES[one.part]?.["shadow color"]?.includes(layer.color))
            out.push({ part: one.part, key: one.key, kind: "shadow color", value: layer.color });
          if (!one.key.includes("[data-canvas-world]") && !layers.has(layer.lengths)) out.push({ part: one.part, key: one.key, kind, value: layer.lengths });
        }
        continue;
      }
      const found = valuesOf(kind, one.style);
      if (kind === "lineHeight") {
        if (one.key.includes("[data-canvas-world]") || found.length === 0 || found.some((value) => allowed.lineHeight.has(value))) continue;
        out.push({ part: one.part, key: one.key, kind, value: found[0] });
        continue;
      }
      for (const value of found) {
        if (kind === "color" && /,0$/.test(value)) continue;
        if ((kind === "spacing" || kind === "radius") && (value === "0px" || value === "normal")) continue;
        if (one.key.includes("[data-canvas-world]") && kind !== "color" && kind !== "font" && kind !== "fontWeight") continue;
        if (!allowed[kind].has(value) && !APPROVED_VALUES[one.part]?.[kind]?.includes(value)) out.push({ part: one.part, key: one.key, kind, value });
      }
    }
  }
  return out;
}

/** values.json's text for a reference folder and the reference viewer's stylesheet (render the reference, then this). */
export const valuesText = (dir, css) => `${JSON.stringify(referenceValues(referenceStates(dir), css), null, 1)}\n`;
