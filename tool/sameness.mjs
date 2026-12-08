/**
 * design-canvas — how much of an option's screen is today's screen, read from the page's structure, never its pixels.
 *
 * A page is read as its drawn text blocks (`unitsOf`): every element that holds words of its own and is drawn, with its tag, its
 * type (size, and bold or not) and where it sits across the page (its left and right edges and its width, as shares of the page's
 * width), in reading order (top to bottom, then left to right). Two blocks are the same when they say the same words in the same
 * tag, at the same type, lined up the same way across the page (`sameBlock`); how far down the page they sit is left out, so a
 * list pushed down by a new header is still the same list.
 *
 * How much of today's screen an option draws as today is the largest part of today's screen (a stretch of its blocks in reading
 * order, at least 80% of them matched) that the option draws in the same order, over all of today's blocks (`sameness`). So a
 * screen whose content is regrouped (the same rows in another order), laid out anew (a grid of tiles, a table of columns) or set in
 * other type sizes counts as changed, and a screen that is today's with a new header, other colors, a badge in each row or one
 * reworked block counts as today's.
 *
 * DELETE WITH: the design-canvas/ folder.
 */

/**
 * The share of its screen drawn as today at or above which an option is today's screen with small changes (`samenessProblems`),
 * and the share two options draw alike at or above which they are one option twice. Set from three measured rounds: see the
 * calibration in the exploration report (out/platforms/rel/explorefix2-work).
 */
export const SAME_AS_TODAY = 0.4;
export const SAME_AS_EACH_OTHER = 0.6;
/** In a part of a screen (a slot), the option changed nothing when this much of the part is drawn as today in one stretch. */
export const SAME_IN_PART = 0.8;
/** Fewer blocks than this is too little to judge: a part with a handful of words. */
export const FEWEST_BLOCKS = 8;

/** How far apart two blocks may sit across the page and still line up, as a share of the page's width. */
const EDGE = 0.06;
/** How far apart two blocks' tops may be and still sit on one row, in CSS pixels. */
const ROW_PX = 12;
/** How much the type may change and still be the same type, in CSS pixels. */
const TYPE_PX = 2;

const squeeze = (text) => String(text ?? "").replace(/\s+/g, " ").trim();

/**
 * The drawn text blocks of a snapshot's subtrees (`roots`, nodes of web-plain.mjs `treeOf`), in reading order. `width` is the
 * page's width in CSS pixels. Each block is `{ text, tag, size, bold, left, right, width, top, heading }`.
 */
export function unitsOf(roots, width, { undrawn = new Set() } = {}) {
  const out = [];
  const page = Math.max(Number(width) || 1, 1);
  const shown = (node) => {
    const box = node.layout?.box;
    const styles = node.layout?.styles ?? {};
    return Boolean(box) && box[2] > 0 && box[3] > 0 && styles.visibility !== "hidden" && styles.display !== "none" && String(styles.opacity) !== "0";
  };
  const visit = (node, hidden) => {
    if (!node || node.type !== 1 || undrawn.has(node.tag)) return;
    const styles = node.layout?.styles ?? {};
    const gone = hidden || (node.layout && (styles.visibility === "hidden" || String(styles.opacity) === "0"));
    let text = squeeze(node.children.filter((child) => child.type === 3).map((child) => child.value).join(" "));
    if (!text && node.tag === "input") text = squeeze(node.input?.value || node.attrs?.placeholder || "");
    if (text && !gone && shown(node)) {
      const [x, y, w] = node.layout.box;
      out.push({
        text,
        tag: node.tag,
        size: Number.parseFloat(styles["font-size"]) || 0,
        bold: (Number.parseFloat(styles["font-weight"]) || 400) >= 600,
        left: x / page,
        right: (x + w) / page,
        width: w / page,
        top: y,
        heading: /^h[1-6]$/.test(node.tag),
      });
    }
    for (const child of node.children) visit(child, gone);
  };
  for (const root of roots) visit(root, false);
  /* Reading order: rows top to bottom (blocks whose tops are within 12 pixels are one row: an icon, a name and an amount set on
     one line), then left to right. */
  return out.sort((a, b) => (Math.abs(a.top - b.top) > ROW_PX ? a.top - b.top : a.left - b.left));
}

/** Whether two blocks are one block drawn the same way (see the header). */
export function sameBlock(a, b) {
  if (a.text !== b.text || a.tag !== b.tag || a.bold !== b.bold) return false;
  if (Math.abs(a.size - b.size) > TYPE_PX) return false;
  const lined = Math.abs(a.left - b.left) <= EDGE || Math.abs(a.right - b.right) <= EDGE;
  const ratio = Math.max(a.width, 0.001) / Math.max(b.width, 0.001);
  return lined && ratio >= 0.6 && ratio <= 1.6;
}

/** The share of a stretch of today's blocks that must be drawn as today for the stretch to be one unchanged part. */
const DENSE = 0.8;

/**
 * How much of `base` (today's screen, or another option's) `option` draws as it is: `{ share, matched, blocks, run }`. Blocks are
 * matched one to one in reading order (a longest common subsequence); then the largest part of `base` drawn as it is, a stretch of
 * its blocks of which at least 80% are matched, so a heading set a little larger or a badge added in a row does not cut it.
 * `share` is that part's matched blocks over all of `base`'s, `matched` every matched block, `run` `{ length, first }` the part,
 * `first` its heading or its first words.
 */
export function sameness(option, base) {
  const n = option.length;
  const m = base.length;
  if (n === 0 || m === 0) return { share: 0, matched: 0, blocks: n, run: { length: 0, first: "" } };
  const table = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i -= 1)
    for (let j = m - 1; j >= 0; j -= 1) table[i][j] = sameBlock(option[i], base[j]) ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1]);
  const kept = new Uint8Array(m);
  let i = 0;
  let j = 0;
  let matched = 0;
  while (i < n && j < m) {
    if (sameBlock(option[i], base[j]) && table[i][j] === table[i + 1][j + 1] + 1) {
      kept[j] = 1;
      matched += 1;
      i += 1;
      j += 1;
    } else if (table[i + 1][j] >= table[i][j + 1]) i += 1;
    else j += 1;
  }
  /* The largest dense stretch of `base`: starts and ends on a kept block, at least DENSE of it kept. */
  const before = [0];
  for (const one of kept) before.push(before.at(-1) + one);
  let best = { from: 0, to: -1, kept: 0 };
  for (let from = 0; from < m; from += 1) {
    if (!kept[from]) continue;
    for (let to = m - 1; to >= from; to -= 1) {
      if (!kept[to]) continue;
      const count = before[to + 1] - before[from];
      if (count <= best.kept) break;
      if (count >= DENSE * (to - from + 1)) {
        best = { from, to, kept: count };
        break;
      }
    }
  }
  const part = base.slice(best.from, best.to + 1).filter((_, k) => kept[best.from + k]);
  const first = (part.find((one) => one.heading) ?? part[0])?.text ?? "";
  return { share: best.kept / m, matched, blocks: n, run: { length: best.kept, first } };
}

/** How far apart two wordless marks may be drawn and still be one, in CSS px: their size, and their place within their part. */
const MARK_SIZE_PX = 2;
const MARK_AT_PX = 12;

/**
 * How much of a part's wordless drawing (`marks`, visual-world.mjs `readPage`: pictures, small painted shapes, controls with no
 * words) an option draws as today: each mark matched once to a mark of the same kind, the same size, at the same place within
 * its part (its place taken from the part's top left, `origin`), over the larger of the two counts. A part with no wordless
 * marks on either side is drawn alike (1); one side with none and the other with some, not at all (0).
 */
export function marksSameness(option, base, { optionOrigin = { x: 0, y: 0 }, baseOrigin = { x: 0, y: 0 } } = {}) {
  const most = Math.max(option.length, base.length);
  if (most === 0) return 1;
  const free = base.map(() => true);
  let matched = 0;
  for (const one of option) {
    const at = base.findIndex(
      (other, k) =>
        free[k] &&
        other.kind === one.kind &&
        Math.abs(other.w - one.w) <= MARK_SIZE_PX &&
        Math.abs(other.h - one.h) <= MARK_SIZE_PX &&
        Math.abs(other.x - baseOrigin.x - (one.x - optionOrigin.x)) <= MARK_AT_PX &&
        Math.abs(other.y - baseOrigin.y - (one.y - optionOrigin.y)) <= MARK_AT_PX,
    );
    if (at === -1) continue;
    free[at] = false;
    matched += 1;
  }
  return matched / most;
}

const percent = (share) => `${Math.round(share * 100)}%`;
const words = (text) => {
  const clean = squeeze(text);
  return clean.length > 40 ? `${clean.slice(0, 37)}...` : clean;
};

/**
 * The options of one screen judged against today's screen and against each other. `screen` is the screen's name as the reviewer
 * reads it, `today` today's blocks, `options` `[{ n, label, blocks }]` (n the option's number). `whole` says the options take the
 * whole screen: there an option mostly drawn as today is today's screen with small changes; in a part of a screen it changed
 * nothing; there, when `todayMarks` and each option's `marks` are given (with `origin`/`todayOrigin`, the part's top left), it
 * changed nothing only when its wordless drawing is today's too (`marksSameness`). Returns `{ problems, scores }`: `problems` one
 * line per frame, `scores` `[{ n, label, share, with, marks? }]` for the record.
 */
export function samenessProblems({ screen, today, todayMarks = null, todayOrigin = { x: 0, y: 0 }, options, whole = true, limit = whole ? SAME_AS_TODAY : SAME_IN_PART, pairLimit = SAME_AS_EACH_OTHER }) {
  const problems = [];
  const scores = [];
  const judged = options.filter((one) => one.blocks.length >= FEWEST_BLOCKS);
  if (today.length >= FEWEST_BLOCKS)
    for (const one of judged) {
      const found = sameness(one.blocks, today);
      /* In a part, its wordless drawing counts too: an option that moves only what carries no words (dots, thumbnails, arrows)
         changed its part, though every word in it is today's. Judged only when both reads carry their marks. */
      const drawn = !whole && Array.isArray(one.marks) && Array.isArray(todayMarks) ? marksSameness(one.marks, todayMarks, { optionOrigin: one.origin, baseOrigin: todayOrigin }) : null;
      scores.push({ n: one.n, label: one.label, with: "today", share: found.share, ...(drawn === null ? {} : { marks: drawn }) });
      if (found.share < limit || (drawn !== null && drawn < SAME_IN_PART)) continue;
      const from = found.run.first ? `, in one part from "${words(found.run.first)}"` : "";
      problems.push(
        whole
          ? `${screen} in option ${one.n} (${one.label}) is today's screen with small changes: ${percent(found.share)} of today's screen is drawn in it as today${from}. Give this screen a different structure for its main content, or take this screen out of the option.`
          : `${screen} in option ${one.n} (${one.label}) changes almost nothing: ${percent(found.share)} of today's part is drawn in it as today${from}. Redesign the part this option is about.`,
      );
    }
  /* Two options are one when each draws most of the other: the smaller of the two shares. */
  if (whole)
    for (let a = 0; a < judged.length; a += 1)
      for (let b = a + 1; b < judged.length; b += 1) {
        const there = sameness(judged[a].blocks, judged[b].blocks);
        const back = sameness(judged[b].blocks, judged[a].blocks);
        const found = there.share <= back.share ? there : back;
        scores.push({ n: judged[a].n, label: judged[a].label, with: `option ${judged[b].n}`, share: found.share });
        if (found.share < pairLimit) continue;
        const from = found.run.first ? `, in one part from "${words(found.run.first)}"` : "";
        problems.push(
          `${screen} in options ${judged[a].n} (${judged[a].label}) and ${judged[b].n} (${judged[b].label}) are mostly one screen: ${percent(found.share)} of each is drawn in the other alike${from}. Give one of them a different structure for its main content.`,
        );
      }
  return { problems, scores };
}
