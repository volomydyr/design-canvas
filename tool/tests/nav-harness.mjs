/**
 * A person walking the comments of a canvas, in a real browser, with what they expect written as rules and checked after every
 * action (nav-person.test.mjs walks the obvious paths, nav-random.test.mjs seeded random walks, nav-replay.test.mjs the walks
 * that once broke a rule). The rules, each checked after the page has come to rest:
 *
 *   1. The bar follows the open comment: whenever the open comment is one of the bar's (its number is within the bar's total),
 *      however it was opened (the bar, its pin, its outlined area), the bar stands on it and says its number, and its pin is the
 *      one seen at its place (no other pin lies over it). Opening one that is not the bar's (waiting for the agent) by its pin or
 *      area leaves the bar where it was.
 *   2. One total: the bar's comment total is the same from every tab and device, from the first look until the review ends.
 *   3. Next and Previous: Next from k opens k + 1 and Previous k - 1, over the one queue of comments, then changed screens, then new
 *      screens; past the last item Next goes to the first, before the first Previous goes to the last (the ends as built).
 *   4. Approve & Next from comment k opens the next comment that still needs the reviewer, skipping decided ones; past the last
 *      comment the list goes on into the screens, then round to the lowest-numbered comment still waiting; with none left
 *      waiting, the review of the comments ends.
 *   5. Approved: an approved comment is not drawn (no pin, no outline) unless it is the open one, and the bar is grey exactly
 *      when the comment at its position is approved (read while no kind under the pointer tints the bar).
 *   6. One box: never two ordinary boxes (a saved note's and a new note's together, or two of either); a read-only box only
 *      beside a draft (rule 16).
 *   7. The open box is wholly inside the window and under none of the top bar, the zoom bar and the review bar.
 *   8. The outlined area of the open comment is wholly in the window and under none of those bars.
 *   9. A refresh keeps the tab, the device and the place (the camera), and the bar starts at 1.
 *  10. A removal comment (its frame removed as it asked) is never counted and never drawn, and the bar's total at a fresh look is
 *      the number of comments that need the reviewer now: one approved or sent back on an earlier visit is not in the list.
 *  11. Nothing in the console: no error, no uncaught exception, no failed request and no response of 400 or more.
 *  12. The page answers: every action comes to rest within ACTION_LIMIT_MS, and a question to the page within ANSWER_LIMIT_MS.
 *  13. Numbers never shift: during one look at the canvas a comment keeps the number it was first seen with.
 *  14. A pin does what it says: pressing a closed pin opens its comment, replacing any open one; pressing the open pin closes it
 *      and leaves the view where it is. While a note is being written (a new note, an edit, Dismiss words, a typed answer):
 *      another comment's pin opens it read-only beside the draft, pressing that pin again closes it, the drafted note's own pin
 *      does nothing, and neither the view nor the bar moves.
 *  15. An outlined area does what its pin does: a click inside a drawn area, off any pin, box or bar, acts as a press on the pin
 *      of the smallest area under the pointer (rules 1 and 14).
 *  16. The read-only box: there only while a draft is open, one at most; nothing in it changes the comment (no field, nothing to
 *      pick, its buttons only Close, Copy and the rounds' labels); it never covers the draft and stays in the window; Copy says
 *      Copied; Escape closes it first and leaves the draft; the draft keeps its words through every action but its own Save,
 *      Send, Cancel and Escape; when the draft is saved or cancelled, the read-only comment becomes the open one; when the draft
 *      is left another way (a tab or device switched), the read-only box goes with it.
 *  18. A comment being written is never lost by a switch: a tab or device switch that takes a draft with words out of view leaves
 *      a dot on its tab or device; the next switch that brings a draft back into view brings it as it was.
 *  17. The comments in the bar are owed: the bar never offers comments to review while none waits on the reviewer (worked and not
 *      approved, or holding the agent's question); a note that is the agent's again (sent back, answered) is never all it holds.
 */
import { cpSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { withPort } from "./browser-port.mjs";
import { buildNavLab } from "./nav-lab.mjs";

const SKILL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const { asking } = await import(pathToFileURL(path.join(SKILL, "core", "note-state.mjs")).href);

/**
 * The navigation lab built once, and a browser; `fresh(walk)` serves a new copy of the lab for one walk, so every walk (and its
 * replay) starts from the same notes, then takes it down.
 */
export async function withNavLab(fn) {
  const { chromium } = createRequire(path.join(SKILL, "package.json"))("playwright");
  const root = mkdtempSync(path.join(tmpdir(), "canvas-nav-"));
  const pristine = path.join(root, "pristine");
  const before = process.env.CANVAS_ANSWERS_FILE;
  try {
    const built = await buildNavLab({ out: pristine });
    await withPort(async (port) => {
      const browser = await chromium.launch();
      const { canvasApp, listen } = await import(pathToFileURL(path.join(SKILL, "tool", "server", "app.mjs")).href);
      let count = 0;
      const fresh = async (walk) => {
        const out = path.join(root, `walk-${(count += 1)}`);
        cpSync(pristine, out, { recursive: true });
        process.env.CANVAS_ANSWERS_FILE = path.join(out, "machine", "answers.json");
        const app = await canvasApp({ projectRoot: out, recapture: () => null });
        const close = await listen(app.handle, port);
        try {
          return await walk({ base: `http://127.0.0.1:${port}`, labOut: out });
        } finally {
          app.stop?.();
          await close();
          rmSync(out, { recursive: true, force: true });
        }
      };
      try {
        await fn({ browser, fresh, notes: built.notes });
      } finally {
        await browser.close();
      }
    });
  } finally {
    if (before === undefined) delete process.env.CANVAS_ANSWERS_FILE;
    else process.env.CANVAS_ANSWERS_FILE = before;
    rmSync(root, { recursive: true, force: true });
  }
}

export const ACTION_LIMIT_MS = 5000;
export const ANSWER_LIMIT_MS = 1000;
/** Longer than the camera's glide (240 ms), the pin opening after it and the measuring before it. */
const LAND_MS = 450;
const GREY = "rgb(92, 95, 95)";
const KINDS = ["comments", "changed", "new"];
const TABS = { sample: ["Grouped Screens", "User Flows", "Exploration"], "design-system": ["Design System", "Cleanup"] };
const DEVICES = ["desktop", "tablet", "phone"];

/** A seeded random source (mulberry32): the same seed gives the same walk. */
export function seeded(seed) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { next, int: (n) => Math.floor(next() * n), pick: (list) => list[Math.floor(next() * list.length)] };
}

/** The page at rest: no finite animation running for a dozen frames (an empty view's endless motion is not waited on). */
export const rest = (page) =>
  page.evaluate(async () => {
    const frame = () => new Promise((done) => requestAnimationFrame(() => done()));
    const deadline = performance.now() + 8000;
    for (let still = 0; still < 12 && performance.now() < deadline; ) {
      await frame();
      const moving = document.getAnimations().some((one) => (one.playState === "running" || one.playState === "pending") && one.effect?.getTiming?.().iterations !== Infinity);
      still = moving ? 0 : still + 1;
    }
  });

/** Everything the rules look at, read from the page in one go. */
const look = (page) =>
  page.evaluate(() => {
    const box = (el) => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: r.left, y: r.top, w: r.width, h: r.height };
    };
    const shown = (el) => {
      for (let at = el; at && at !== document.body; at = at.parentElement) {
        const style = getComputedStyle(at);
        if (style.visibility === "hidden" || style.display === "none" || Number(style.opacity) < 0.05) return false;
      }
      return true;
    };
    const label = document.querySelector("[data-canvas-review] [data-canvas-stepper] button[title='Go to this one']");
    const words = label?.textContent?.replace(/\s+/g, " ").trim() ?? "";
    const at = /^(\d+) of (\d+)/.exec(words);
    const bar = document.querySelector("[data-canvas-review]");
    /* The bar counts over the whole review; each kind carries how many items of it the review holds. The rules below reason per
       kind (the place inside the current kind, and the other kinds' sizes), so the place is read back into that. */
    const order = ["comments", "changed", "new"];
    const totals = Object.fromEntries([...document.querySelectorAll("[data-canvas-review-kind]")].map((one) => [one.getAttribute("data-canvas-review-kind"), Number(one.getAttribute("data-canvas-review-kind-total") ?? 0)]));
    const current = bar?.getAttribute("data-canvas-review") ?? null;
    const before = current ? order.slice(0, order.indexOf(current)).reduce((sum, kind) => sum + (totals[kind] ?? 0), 0) : 0;
    const opens = [...document.querySelectorAll("[data-canvas-pin-open]")];
    const open = opens[0]?.getAttribute("data-canvas-pin-open") ?? null;
    const drafts = [...document.querySelectorAll("[data-canvas-draft-box]")];
    const peeks = [...document.querySelectorAll("[data-canvas-peek]")];
    const pressed = [...document.querySelectorAll("[data-canvas-toolbar] button[aria-pressed='true']")];
    /* Comment sits in the second group, with its key: it is no tab. */
    const tab = pressed.filter((one) => !one.hasAttribute("data-canvas-comment")).map((one) => one.textContent?.trim() ?? "").find(Boolean) ?? null;
    const device = document.querySelector("[data-canvas-device][aria-pressed='true']")?.getAttribute("data-canvas-device") ?? null;
    const commentButton = document.querySelector("button[data-canvas-comment]");
    const pins = [...document.querySelectorAll("[data-canvas-pin]")].map((one) => ({
      id: one.getAttribute("data-canvas-pin"),
      n: Number(one.textContent?.trim()),
      tone: one.getAttribute("data-canvas-pin-tone"),
      leaving: one.getAttribute("aria-hidden") === "true",
      shown: shown(one),
      /* The frame instance it is drawn on: its group on this tab (rule 19). */
      group: one.closest("[data-canvas-frame-group]")?.getAttribute("data-canvas-frame-group") ?? null,
      rect: box(one),
      /* What a press at its middle reaches: another pin or a box may lie over it. */
      top: (() => {
        const r = one.getBoundingClientRect();
        return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest("[data-canvas-pin]") === one;
      })(),
      coveredBy: (() => {
        const r = one.getBoundingClientRect();
        const over = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest("[data-canvas-pin]");
        return over && over !== one ? over.getAttribute("data-canvas-pin") : null;
      })(),
      /* Its outlined area, in the clip drawn just before it (`data-canvas-outline-clip`). A quiet outline is not drawn (while
         another box or a draft is open, the other comments keep their pins only), so it is no area to press. */
      area: (() => {
        const outline = one.previousElementSibling?.querySelector(":scope > [data-canvas-outline-tone]");
        return outline && !outline.hasAttribute("data-canvas-outline-quiet") ? box(outline) : null;
      })(),
    }));
    const fieldOf = (scope) => scope?.querySelector("textarea:not([data-canvas-reply-field])");
    const outlines = [...document.querySelectorAll("[data-canvas-outline-tone]")].map((one) => ({
      tone: one.getAttribute("data-canvas-outline-tone"),
      current: one.hasAttribute("data-canvas-outline-current"),
      shown: shown(one),
    }));
    const surface = opens[0]?.querySelector("[data-canvas-note-surface]") ?? opens[0];
    const draftSurface = drafts[0]?.querySelector("[data-canvas-note-surface]") ?? drafts[0];
    return {
      url: location.pathname + location.hash,
      tab,
      device,
      commenting: commentButton?.getAttribute("aria-pressed") === "true",
      camera: window.__devCanvas?.read?.() ?? null,
      window: { w: innerWidth, h: innerHeight },
      row: at ? { kind: current, k: Number(at[1]) - before, n: totals[current] ?? 0, words } : null,
      barColor: bar ? getComputedStyle(bar).backgroundColor : null,
      /* A kind under the pointer lends the bar its color for as long as it stays there. */
      tinted: Boolean(bar?.hasAttribute("data-canvas-review-tint")),
      /* The other kinds the review holds, by their size. */
      switches: Object.fromEntries(Object.entries(totals).filter(([kind, total]) => kind !== current && total > 0)),
      undoBar: Boolean(document.querySelector("[data-canvas-undo]")),
      draftDots: document.querySelectorAll("[data-canvas-draft-dot]").length,
      /* A view with nothing to draw on this device (its empty state). */
      empty: Boolean(document.querySelector("[data-canvas-empty]")),
      open,
      opens: opens.length,
      drafts: drafts.length,
      editing: Boolean(opens[0]?.querySelector("textarea:not([data-canvas-reply-field])")),
      typedAnswer: Boolean(opens[0]?.querySelector("[data-canvas-reply-field]")?.value.trim()),
      /* The words of the draft in progress, wherever it is: a new note's, an edit's or another round's, a typed answer. */
      draftWords: fieldOf(drafts[0])?.value ?? fieldOf(opens[0])?.value ?? opens[0]?.querySelector("[data-canvas-reply-field]")?.value ?? null,
      peek: peeks[0]?.getAttribute("data-canvas-peek") ?? null,
      peeks: peeks.length,
      peekBox: box(peeks[0]),
      peekButtons: peeks[0] ? [...peeks[0].querySelectorAll("button")].map((one) => one.textContent?.trim() || one.getAttribute("aria-label") || "") : [],
      peekFields: peeks[0] ? peeks[0].querySelectorAll("textarea, input, [role='radio'], button[data-canvas-option]").length : 0,
      peekCopy: peeks[0]?.querySelector("[data-canvas-peek-copy]")?.textContent?.trim() ?? null,
      draftOuter: box(drafts[0] ?? null),
      openOuter: box(opens[0] ?? null),
      openBox: box(surface),
      draftBox: box(draftSurface),
      outline: box(document.querySelector("[data-canvas-outline-current]")),
      pins,
      outlines,
      bars: {
        toolbar: box(document.querySelector("[data-canvas-toolbar]")),
        zoombar: box(document.querySelector("[data-canvas-zoombar]")),
        review: [...document.querySelectorAll("[data-canvas-review], [data-canvas-undo]")].map(box),
      },
      buttons: opens[0] ? [...opens[0].querySelectorAll("button")].map((one) => one.textContent?.trim() || one.getAttribute("aria-label") || "") : [],
      options: opens[0] ? opens[0].querySelectorAll("button[data-canvas-option]").length : 0,
      reply: Boolean(opens[0]?.querySelector("[data-canvas-reply-field]")),
    };
  });

const inside = (inner, outer, slack = 1) =>
  inner.x >= outer.x - slack && inner.y >= outer.y - slack && inner.x + inner.w <= outer.x + outer.w + slack && inner.y + inner.h <= outer.y + outer.h + slack;
const overlaps = (a, b, slack = 1) => Boolean(a && b) && a.x + a.w > b.x + slack && b.x + b.w > a.x + slack && a.y + a.h > b.y + slack && b.y + b.h > a.y + slack;
/** A note being written: a new note, an edit or another round in the open box, or words typed as an answer. */
const writing = (snap) => snap.drafts > 0 || snap.editing || snap.typedAnswer;
/** The queue's place of a bar position, over every kind in the row's order. */
const queuePlace = (snap) => {
  const counts = KINDS.map((kind) => (kind === snap.row.kind ? snap.row.n : snap.switches[kind] ?? 0));
  const offset = counts.slice(0, KINDS.indexOf(snap.row.kind)).reduce((a, b) => a + b, 0);
  return { counts, at: offset + snap.row.k - 1, total: counts.reduce((a, b) => a + b, 0) };
};
const placeAt = (counts, at) => {
  let left = at;
  for (const [i, count] of counts.entries()) {
    if (left < count) return { kind: KINDS[i], k: left + 1 };
    left -= count;
  }
  return null;
};

/**
 * One person on one canvas: opens it, acts, and after each action checks every rule. `violations` collects what broke, each with
 * the rule's number, the action and what the page showed.
 */
export class Person {
  constructor(page, { base, labOut, slug }) {
    this.page = page;
    this.base = base;
    this.labOut = labOut;
    this.slug = slug;
    this.console = [];
    this.violations = [];
    this.actions = [];
    this.findings = [];
    page.on("console", (message) => {
      if (message.type() === "error") this.console.push(`console: ${message.text().slice(0, 300)}`);
    });
    page.on("pageerror", (error) => this.console.push(`exception: ${String(error?.message ?? error).slice(0, 300)}`));
    page.on("requestfailed", (request) => {
      const why = request.failure()?.errorText ?? "";
      /* A request the page itself abandoned on reload or navigation is not a failure of the canvas. */
      if (!/ERR_ABORTED|NS_BINDING_ABORTED/.test(why)) this.console.push(`request failed: ${request.method()} ${request.url()} ${why}`);
    });
    page.on("response", (response) => {
      if (response.status() >= 400) this.console.push(`response ${response.status()}: ${response.request().method()} ${response.url()}`);
    });
  }

  file() {
    return JSON.parse(readFileSync(path.join(this.labOut, "design-canvas", "comments", `${this.slug}.json`), "utf8")).comments;
  }

  /** The look starts again: on opening, on a refresh and when the review of the comments ends. */
  newSitting() {
    this.sitting = { total: null, byId: new Map(), byNumber: new Map(), census: false };
  }

  learn(snap) {
    for (const pin of snap.pins) {
      if (pin.leaving || !Number.isFinite(pin.n)) continue;
      const was = this.sitting.byId.get(pin.id);
      const holder = this.sitting.byNumber.get(pin.n);
      /* Inside the row a number is the comment's for the whole review; after it, numbers follow the walking order, so a note
         added earlier in that order moves the later ones up by one: recorded as a finding, not a broken rule. */
      const inRow = (n) => this.sitting.total !== null && n <= this.sitting.total;
      for (const [moved, words] of [
        [was !== undefined && was !== pin.n, `${pin.id} showed ${was}, now ${pin.n}`],
        [holder !== undefined && holder !== pin.id, `number ${pin.n} was ${holder}, now ${pin.id}`],
      ]) {
        if (!moved) continue;
        if (inRow(pin.n) || (was !== undefined && inRow(was))) this.flag(13, words, snap);
        else this.findings.push({ about: "numbers after the row", words, step: this.actions.length, action: this.actions[this.actions.length - 1] ?? null });
      }
      if (was !== undefined && was !== pin.n) this.sitting.byNumber.delete(was);
      this.sitting.byId.set(pin.id, pin.n);
      this.sitting.byNumber.set(pin.n, pin.id);
    }
  }

  flag(rule, words, snap) {
    this.violations.push({ rule, words, step: this.actions.length, action: this.actions[this.actions.length - 1] ?? { type: "open" }, row: snap?.row?.words ?? null, open: snap?.open ?? null, tab: snap?.tab, device: snap?.device });
  }

  async settle() {
    await this.page.waitForTimeout(LAND_MS);
    await rest(this.page);
  }

  async snap() {
    const asked = Date.now();
    const snap = await look(this.page);
    const took = Date.now() - asked;
    if (took > ANSWER_LIMIT_MS) this.flag(12, `the page took ${took} ms to answer`, snap);
    return snap;
  }

  /** The canvas placed after a load: its loading veil gone (a kept place is used only once the pictures arrived). */
  async ready() {
    await this.page.waitForSelector("[data-canvas-toolbar]");
    await this.page.waitForFunction(() => window.__devCanvas && !document.querySelector("[data-canvas-loading]"), null, { timeout: 15_000 });
  }

  async open() {
    await this.page.goto(`${this.base}/design-canvas/${this.slug}`);
    await this.ready();
    await this.settle();
    this.newSitting();
    this.last = await this.snap();
    this.checkFresh(this.last);
    this.checkAlways(this.last);
    await this.census();
    return this.last;
  }

  /** Every pin on every tab and device, so the rules know each drawn comment's number; then back where the person was. */
  async census() {
    const from = await this.snap();
    for (const tab of TABS[this.slug])
      for (const device of DEVICES) {
        await this.clickTab(tab);
        await this.page.locator(`[data-canvas-device="${device}"]`).click();
        await this.page.waitForTimeout(150);
        const seen = await this.snap();
        this.learn(seen);
        this.checkOneHome(seen);
      }
    if (from.tab) await this.clickTab(from.tab.replace(/\(.*$/, "").trim());
    if (from.device) await this.page.locator(`[data-canvas-device="${from.device}"]`).click();
    await this.settle();
    this.sitting.census = true;
    this.last = await this.snap();
  }

  async clickTab(name) {
    const tabs = this.page.locator("[data-canvas-toolbar] button[aria-pressed]", { hasText: new RegExp(`^${name}`) });
    if ((await tabs.count()) > 0) await tabs.first().click();
  }

  /** What the person may do now, given what the page shows. */
  choices(snap) {
    const list = [];
    const add = (weight, action) => list.push({ weight, action });
    if (snap.row) {
      add(4, { type: "next" });
      add(3, { type: "prev" });
      add(2, { type: "label" });
      for (const kind of Object.keys(snap.switches)) add(kind === "comments" ? 1.5 : 0.4, { type: "switchKind", kind });
    }
    if (snap.undoBar) add(1, { type: "undoBar" });
    if (snap.row?.kind === "comments") add(0.15, { type: "approveAll" });
    if (snap.open && !snap.editing) {
      if (snap.buttons.includes("Approve & Next")) add(7, { type: "approveNext" });
      if (snap.buttons.includes("Approve")) add(3, { type: "approve" });
      if (snap.buttons.includes("Undo Approve")) add(3, { type: "undoApprove" });
      if (snap.buttons.includes("Dismiss")) add(1, { type: "dismiss", words: "Still too tight on the left" });
      if (snap.reply) add(2, { type: "answer", words: "Use the shorter one", option: snap.options > 0 ? 1 : null });
      if (snap.reply && !snap.typedAnswer) add(1.5, { type: "typeAnswer", words: "The shorter one, I think" });
      add(1, { type: "closeX" });
      add(1, { type: "pinAgain" });
    }
    if (snap.editing) {
      add(3, { type: "sendWords", words: "Still too tight on the left" });
      add(1, { type: "cancelWords" });
    }
    if (snap.drafts) {
      add(3, { type: "saveDraft", words: "Make this label shorter" });
      add(2, { type: "cancelDraft" });
    }
    const pressable = snap.pins.filter((one) => one.shown && !one.leaving && one.top && one.rect && this.clear(one.rect, snap));
    const writing = snap.drafts > 0 || snap.editing || snap.typedAnswer;
    for (const pin of pressable.slice(0, 12)) add((writing ? 6 : 4) / Math.min(12, pressable.length), { type: "pin", id: pin.id });
    const areas = snap.pins.filter((one) => one.shown && !one.leaving && one.area && one.area.w > 8 && one.area.h > 8);
    for (const pin of areas.slice(0, 12)) add((writing ? 4 : 2.5) / Math.min(12, areas.length), { type: "area", id: pin.id });
    if (snap.peek) {
      add(2, { type: "copy" });
      add(1, { type: "peekClose" });
    }
    for (const tab of TABS[this.slug]) if (!snap.tab?.startsWith(tab)) add(0.6, { type: "tab", name: tab });
    for (const device of DEVICES) if (snap.device !== device) add(0.6, { type: "device", name: device });
    add(0.5, { type: "refresh" });
    add(0.6, { type: "escape" });
    add(0.7, { type: "commentMode" });
    if (snap.commenting) add(2, { type: "draw", fx: 0.3, fy: 0.3 });
    add(0.5, { type: "pan", dx: 120, dy: -80 });
    add(0.4, { type: "zoomOut" });
    return list;
  }

  /** A point the person can press without hitting a bar or a box. */
  clear(rect, snap) {
    const x = rect.x + rect.w / 2;
    const y = rect.y + rect.h / 2;
    const point = { x, y, w: 1, h: 1 };
    if (x < 4 || y < 4 || x > snap.window.w - 4 || y > snap.window.h - 4) return false;
    for (const bar of [snap.bars.toolbar, snap.bars.zoombar, ...snap.bars.review, snap.openBox, snap.draftBox, snap.peekBox]) if (bar && overlaps(point, bar, 0)) return false;
    return true;
  }

  /** Chooses one action at random from what is possible, with fixed weights, then makes it concrete (a draw's place). */
  choose(random, snap) {
    const list = this.choices(snap);
    const sum = list.reduce((a, one) => a + one.weight, 0);
    let roll = random.next() * sum;
    for (const one of list) {
      roll -= one.weight;
      if (roll <= 0) return { ...one.action, ...(one.action.type === "draw" ? { fx: 0.15 + random.next() * 0.6, fy: 0.15 + random.next() * 0.6 } : {}) };
    }
    return list[list.length - 1].action;
  }

  /** Does one action; false when it could not be done as the page stands (nothing pressed, nothing checked). */
  async perform(action) {
    const page = this.page;
    const inBox = (name) => page.locator("[data-canvas-pin-open]").getByRole("button", { name, exact: true }).first();
    const tryClick = async (locator) => {
      if ((await locator.count()) === 0) return false;
      await locator.click({ timeout: 3000 });
      return true;
    };
    switch (action.type) {
      case "next":
        return tryClick(page.locator('[data-canvas-review] button[aria-label="Next"]').first());
      case "prev":
        return tryClick(page.locator('[data-canvas-review] button[aria-label="Previous"]').first());
      case "label":
        return tryClick(page.locator("[data-canvas-review] [data-canvas-stepper] button[title='Go to this one']").first());
      case "switchKind":
        return tryClick(page.locator(`[data-canvas-review-kind="${action.kind}"]`).first());
      case "undoBar":
        return tryClick(page.locator("[data-canvas-undo] button").first());
      case "approveNext":
        return tryClick(inBox("Approve & Next"));
      case "approve":
        return tryClick(inBox("Approve"));
      case "undoApprove":
        return tryClick(inBox("Undo Approve"));
      case "dismiss": {
        if (!(await tryClick(inBox("Dismiss")))) return false;
        await page.waitForTimeout(150);
        await page.locator("[data-canvas-pin-open] textarea").first().fill(action.words);
        return true;
      }
      case "sendWords":
        if ((await page.locator("[data-canvas-pin-open] textarea").count()) === 0) return false;
        await page.locator("[data-canvas-pin-open] textarea").first().fill(action.words);
        return (await tryClick(inBox("Send"))) || (await tryClick(inBox("Save")));
      case "cancelWords":
        return tryClick(inBox("Cancel"));
      case "answer": {
        const field = page.locator("[data-canvas-pin-open] [data-canvas-reply-field]").first();
        if ((await field.count()) === 0) return false;
        if (action.option) await tryClick(page.locator(`[data-canvas-pin-open] button[data-canvas-option="${action.option}"]`).first());
        await field.fill(action.words);
        return tryClick(page.locator("[data-canvas-pin-open] [data-canvas-reply-send]").first());
      }
      case "typeAnswer": {
        const field = page.locator("[data-canvas-pin-open] [data-canvas-reply-field]").first();
        if ((await field.count()) === 0) return false;
        await field.fill(action.words);
        return true;
      }
      case "area": {
        /* The middle of the area's part that a press reaches: off every pin, box and bar. */
        const pin = this.last.pins.find((one) => one.id === action.id && one.area);
        if (!pin) return false;
        const found = await page.evaluate(({ area }) => {
          for (const [fx, fy] of [[0.5, 0.5], [0.75, 0.5], [0.5, 0.75], [0.25, 0.75], [0.75, 0.25]]) {
            const x = area.x + area.w * fx;
            const y = area.y + area.h * fy;
            if (x < 2 || y < 2 || x > innerWidth - 2 || y > innerHeight - 2) continue;
            const hit = document.elementFromPoint(x, y);
            if (!hit || hit.closest("[data-canvas-chrome], button, a, input, textarea, [data-canvas-toolbar], [data-canvas-zoombar], [data-canvas-review-row]")) continue;
            return { x, y };
          }
          return null;
        }, { area: pin.area });
        if (!found) return false;
        /* The comment a person expects: the smallest drawn area under the point. */
        action.expect = this.last.pins
          .filter((one) => one.shown && !one.leaving && one.area && inside({ ...found, w: 0, h: 0 }, one.area, 0))
          .sort((a, b) => a.area.w * a.area.h - b.area.w * b.area.h)[0]?.id;
        action.at = found;
        await page.mouse.click(found.x, found.y);
        return true;
      }
      case "wait":
        await page.waitForTimeout(action.ms);
        return true;
      case "approveAll":
        return tryClick(page.locator("[data-canvas-review] ~ * button, [data-canvas-review] button", { hasText: /^Approve All/ }).first());
      case "copy":
        return tryClick(page.locator("[data-canvas-peek] [data-canvas-peek-copy]").first());
      case "peekClose":
        return tryClick(page.locator("[data-canvas-peek] [data-canvas-peek-close]").first());
      case "closeX":
        return tryClick(page.locator('[data-canvas-pin-open] button[aria-label="Close"]').first());
      case "pinAgain":
      case "pin": {
        const id = action.type === "pinAgain" ? this.last?.open : action.id;
        if (!id) return false;
        const pin = page.locator(`[data-canvas-pin="${id}"]`).first();
        if ((await pin.count()) === 0) return false;
        const rect = await pin.boundingBox();
        if (!rect) return false;
        /* Only a pin the person can see at its place: another pin or a box lying over it takes the press. */
        const reachable = await pin.evaluate((one) => {
          const r = one.getBoundingClientRect();
          return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest("[data-canvas-pin]") === one;
        });
        if (!reachable) return false;
        await page.mouse.click(rect.x + rect.width / 2, rect.y + rect.height / 2);
        return true;
      }
      case "tab":
        await this.clickTab(action.name);
        return true;
      case "device":
        return tryClick(page.locator(`[data-canvas-device="${action.name}"]`));
      case "refresh":
        await page.reload();
        await this.ready();
        return true;
      case "escape":
        await page.keyboard.press("Escape");
        return true;
      case "commentMode":
        return tryClick(page.locator("button[data-canvas-comment]").first());
      case "draw": {
        const snap = this.last;
        const frames = await page.evaluate(() =>
          [...document.querySelectorAll("[data-canvas-screen]")].map((one) => {
            const r = one.getBoundingClientRect();
            return { id: one.getAttribute("data-canvas-screen"), x: r.left, y: r.top, w: r.width, h: r.height };
          }),
        );
        const visible = frames.filter((one) => one.w > 60 && one.h > 60 && one.x > 0 && one.y > 60 && one.x + one.w < snap.window.w && one.y + one.h < snap.window.h - 60);
        if (visible.length === 0) return false;
        const frame = visible[Math.floor(action.fx * visible.length) % visible.length];
        const from = { x: frame.x + frame.w * action.fx, y: frame.y + frame.h * action.fy };
        const to = { x: from.x + Math.min(80, frame.w * 0.2), y: from.y + Math.min(40, frame.h * 0.1) };
        for (const point of [from, to]) if (!this.clear({ ...point, w: 0, h: 0 }, snap)) return false;
        await page.mouse.move(from.x, from.y);
        await page.mouse.down();
        await page.mouse.move(to.x, to.y, { steps: 5 });
        await page.mouse.up();
        return true;
      }
      case "saveDraft": {
        const field = page.locator("[data-canvas-draft-box] textarea").first();
        if ((await field.count()) === 0) return false;
        await field.fill(action.words);
        return tryClick(page.locator("[data-canvas-draft-box]").getByRole("button", { name: "Save", exact: true }).first());
      }
      case "cancelDraft":
        return tryClick(page.locator("[data-canvas-draft-box]").getByRole("button", { name: "Cancel", exact: true }).first());
      case "zoomOut":
        return tryClick(page.locator('[data-canvas-zoombar] button[aria-label="Zoom out"]').first());
      case "pan": {
        const snap = this.last;
        await page.mouse.move(snap.window.w / 2, snap.window.h / 2);
        await page.mouse.wheel(action.dx, action.dy);
        return true;
      }
      default:
        throw new Error(`unknown action ${action.type}`);
    }
  }

  /** One action, then every rule. */
  async act(action) {
    const before = this.last;
    const fileBefore = this.file();
    this.console = [];
    const started = Date.now();
    const done = await this.perform(action);
    if (!done) return false;
    this.actions.push(action);
    await this.settle();
    const took = Date.now() - started;
    const snap = await this.snap();
    if (took > ACTION_LIMIT_MS) this.flag(12, `${action.type} took ${took} ms to come to rest`, snap);
    /* The person moving the canvas themselves carries the open box with it: rules 7 and 8 hold again at the next landing. */
    if (action.type === "pan" || action.type === "zoomOut") this.panned = true;
    else if (snap.open !== before.open || snap.camera?.z !== before.camera?.z || snap.camera?.x !== before.camera?.x || snap.camera?.y !== before.camera?.y) this.panned = false;
    this.checkOneHome(snap);
    /* Rule 18: drafts with words taken out of view by a switch wait, marked, and come back as they were. */
    this.keptWords ??= [];
    if (["tab", "device"].includes(action.type) && writing(before) && (before.draftWords ?? "").trim()) this.keptWords.push(before.draftWords);
    /* Escape closes a box with words in it and keeps them where it stands, marked on its tab. */
    if (action.type === "escape" && !before.peek && writing(before) && !writing(snap) && (before.draftWords ?? "").trim()) this.keptWords.push(before.draftWords);
    /* Opened again in place (its comment's box, Send's line): no longer waiting. */
    if (!["tab", "device"].includes(action.type) && writing(snap) && this.keptWords.includes(snap.draftWords)) this.keptWords.splice(this.keptWords.indexOf(snap.draftWords), 1);
    if (["tab", "device"].includes(action.type) && writing(snap) && (snap.draftWords ?? "").trim()) {
      const at = this.keptWords.indexOf(snap.draftWords);
      if (at < 0) this.flag(18, `a switch opened a draft with "${snap.draftWords}", which was never left`, snap);
      else this.keptWords.splice(at, 1);
    }
    if (this.keptWords.length > 0 && !writing(snap) && snap.draftDots === 0 && action.type !== "refresh")
      this.flag(18, `a comment being written is out of view and nothing marks where it is`, snap);
    /* Approve All's undo window over: the approved notes are gone and the rest are counted afresh, a new look at the review. */
    if (before.undoBar && !snap.undoBar) this.newSitting();
    if (action.type === "refresh") {
      this.checkRefresh(before, snap);
      this.newSitting();
      this.checkFresh(snap);
      this.last = snap;
      await this.census();
    } else {
      this.last = snap;
      this.checkStep(action, before, snap, fileBefore);
    }
    /* The bar turns grey on the press; the approval reaches the file a moment later. A mismatch is read again once it could have. */
    if (this.greyMismatch(this.last)) {
      await this.page.waitForTimeout(800);
      this.last = await this.snap();
    }
    this.checkAlways(this.last);
    for (const line of this.console) this.flag(11, line, snap);
    this.console = [];
    return true;
  }

  /**
   * Rule 5's bar half: the words of a mismatch, or null. The comment at the bar's number is the one whose pin shows that number now
   * (a pin drawn on this view), else the number last seen on a pin (`sitting.byNumber`).
   */
  greyMismatch(snap, byId = new Map(this.file().map((one) => [one.id, one]))) {
    if (snap.row?.kind !== "comments" || snap.tinted) return null;
    const drawn = snap.pins.find((one) => one.n === snap.row.k && !one.leaving)?.id;
    const id = drawn ?? this.sitting.byNumber.get(snap.row.k);
    const approved = id ? Boolean(byId.get(id)?.approvedAt) : this.sitting.census ? true : null;
    const grey = snap.barColor === GREY;
    if (approved === null || approved === grey) return null;
    const open = snap.open ? `${snap.open} open (${byId.get(snap.open)?.approvedAt ? "approved" : "waiting"} on disk)` : "no box open";
    return `the bar is ${grey ? "grey" : "not grey"} at ${snap.row.k} (${id ?? "an approved one never opened"}, ${approved ? "approved" : "waiting"} on disk; ${drawn ? "its pin drawn here" : "known from an earlier look"}; ${open})`;
  }

  /** At a fresh look: the bar starts at 1 (rule 9), and its total counts no removal comment (rule 10). */
  checkFresh(snap) {
    const notes = this.file();
    /* A fresh look's list holds only the comments that need the reviewer now: one approved or sent back on an earlier visit is
       not in it. */
    const expected = notes.filter((one) => !one.removedAt && (!one.kind || one.kind === "note") && (one.consumedAt || asking(one)) && !one.approvedAt).length;
    if (expected > 0) {
      if (!snap.row || snap.row.kind !== "comments") this.flag(9, `a fresh look shows ${snap.row?.words ?? "no bar"}, not the comments`, snap);
      else {
        if (snap.row.k !== 1) this.flag(9, `a fresh look starts the bar at ${snap.row.k}`, snap);
        if (snap.row.n !== expected) this.flag(10, `the bar counts ${snap.row.n}, the review holds ${expected}`, snap);
      }
    }
  }

  /**
   * Rule 19: a comment is drawn on exactly one tab, device and frame instance, the one it was written on (an older one, where the
   * review row places it): never twice on one page, never on a second place over the walk, a refresh included.
   */
  checkOneHome(snap) {
    this.homes ??= new Map();
    const here = new Map();
    for (const pin of snap.pins ?? []) {
      if (pin.leaving || !pin.id) continue;
      here.set(pin.id, (here.get(pin.id) ?? 0) + 1);
      const place = `${(snap.tab ?? "").replace(/\(.*$/, "").trim()} / ${snap.device} / ${pin.group}`;
      const known = this.homes.get(pin.id);
      if (!known) this.homes.set(pin.id, place);
      else if (known !== place) this.flag(19, `${pin.id} is drawn on ${place}, and was drawn on ${known}`, snap);
    }
    for (const [id, count] of here) if (count > 1) this.flag(19, `${id} is drawn ${count} times on ${snap.tab} / ${snap.device}`, snap);
  }

  checkRefresh(before, snap) {
    /* A device with nothing drawn on it is left for one that has screens on a refresh, as the view decides (canvas-view.tsx). */
    if (before.empty && before.device !== snap.device) {
      this.findings.push({ about: "refresh on an empty device", words: `the refresh left the empty ${before.device} view of ${before.tab} for ${snap.device}`, step: this.actions.length });
      return;
    }
    if (before.tab !== snap.tab) this.flag(9, `the refresh changed the tab from ${before.tab} to ${snap.tab}`, snap);
    if (before.device !== snap.device) this.flag(9, `the refresh changed the device from ${before.device} to ${snap.device}`, snap);
    const a = before.camera;
    const b = snap.camera;
    if (a && b && (Math.abs(a.x - b.x) > 2 || Math.abs(a.y - b.y) > 2 || Math.abs(a.z - b.z) > 0.002))
      this.flag(9, `the refresh moved the place from ${JSON.stringify(round(a))} to ${JSON.stringify(round(b))}`, snap);
  }

  /** The rules about what one action did (1 to 4). */
  checkStep(action, before, snap, fileBefore) {
    const byBar = ["label", "next", "prev", "approveNext"].includes(action.type);
    const reviewEnded = before.row?.kind === "comments" && (!snap.row || (snap.row.kind !== "comments" && !snap.switches.comments));
    if (reviewEnded) this.newSitting();
    /* A note being written wins over every other press (one box at a time), so a bar press then changes nothing. */
    const drafting = writing(before);
    if (drafting && byBar) {
      if (snap.row?.words !== before.row?.words || snap.open !== before.open) this.flag(6, `${action.type} acted while a note was being written`, snap);
      return;
    }
    if ((action.type === "next" || action.type === "prev") && before.row) {
      const { counts, at, total } = queuePlace(before);
      const want = placeAt(counts, (at + (action.type === "next" ? 1 : -1) + total) % total);
      if (!snap.row || snap.row.kind !== want.kind || snap.row.k !== want.k)
        this.flag(3, `${action.type} from ${before.row.k} of ${before.row.kind} went to ${snap.row ? `${snap.row.k} of ${snap.row.kind}` : "no bar"}, not ${want.k} of ${want.kind}`, snap);
    }
    if (action.type === "approveNext" && before.open) {
      const id = before.open;
      const number = this.sitting.byId.get(id) ?? before.pins.find((one) => one.id === id)?.n;
      const waiting = new Set(fileBefore.filter((one) => one.id !== id && !one.removedAt && (one.consumedAt || asking(one)) && !one.approvedAt).map((one) => one.id));
      const total = before.row?.kind === "comments" ? before.row.n : (before.switches.comments ?? 0);
      if (waiting.size === 0) {
        if (snap.row?.kind === "comments" && snap.row.n === total) this.flag(4, `Approve & Next on the last one waiting left the review running (${snap.row.words})`, snap);
      } else if (number !== undefined && number <= total) {
        /* The next comment that still needs the reviewer, skipping decided ones; past the last comment the list goes on into the
           screens, and from its end round to the first comment that waits. Known only once every number is known. */
        const numbers = [...waiting].map((one) => this.sitting.byId.get(one)).filter((one) => one !== undefined);
        const later = numbers.filter((one) => one > number);
        const want = later.length > 0 ? Math.min(...later) : this.sitting.census && numbers.length === waiting.size && snap.row?.kind === "comments" ? Math.min(...numbers) : null;
        if (want !== null && (snap.row?.kind !== "comments" || snap.row.k !== want))
          this.flag(4, `Approve & Next from ${number} (${id}) went to ${snap.row ? `${snap.row.k} of ${snap.row.kind}` : "no bar"}, not ${want}`, snap);
      }
    }
    /* Rule 1: the bar follows the open comment when it is one of the bar's, however it was opened. */
    if (snap.open) {
      const shown = snap.pins.find((one) => one.id === snap.open && !one.leaving);
      const total = this.sitting.total ?? (snap.row?.kind === "comments" ? snap.row.n : null);
      if (!shown) {
        if (byBar && snap.row?.kind === "comments") this.flag(1, `the bar opened ${snap.open} and its pin is not drawn`, snap);
      } else {
        if (shown.coveredBy) this.flag(1, `the open pin ${snap.open} lies under the pin of ${shown.coveredBy}, which shows another number`, snap);
        if (total !== null && shown.n <= total) {
          if (snap.row?.kind !== "comments" || snap.row.k !== shown.n) this.flag(1, `${snap.open} (${shown.n}) is open and the bar says ${snap.row?.words ?? "nothing"}`, snap);
        } else if ((action.type === "pin" || action.type === "area") && before.row && snap.open !== before.open && snap.row?.words !== before.row?.words)
          this.flag(1, `opening ${snap.open}, which is not the bar's, moved the bar from ${before.row?.words} to ${snap.row?.words}`, snap);
      }
    }
    if (byBar && snap.row?.kind === "comments" && !snap.open && action.type !== "approveNext") this.flag(1, `${action.type} opened no comment at ${snap.row.words}`, snap);
    /* Rules 14 and 15: a pin, or an outlined area, pressed. */
    if (action.type === "pin" || action.type === "pinAgain" || action.type === "area") {
      const rule = action.type === "area" ? 15 : 14;
      const pressed = action.type === "pinAgain" ? before.open : action.type === "area" ? action.expect : action.id;
      const a = before.camera;
      const b = snap.camera;
      const moved = Boolean(a && b && (Math.abs(a.x - b.x) > 1 || Math.abs(a.y - b.y) > 1 || Math.abs(a.z - b.z) > 0.001));
      if (!pressed) {
        /* A press on an area under nothing drawn: nothing to expect. */
      } else if (drafting) {
        if (moved) this.flag(rule, `pressing ${pressed} while a note was written moved the view`, snap);
        if (snap.row?.words !== before.row?.words) this.flag(rule, `pressing ${pressed} while a note was written moved the bar to ${snap.row?.words}`, snap);
        if (snap.open !== before.open) this.flag(rule, `pressing ${pressed} while a note was written changed the open note to ${snap.open}`, snap);
        if (pressed === before.open) {
          if (snap.peek !== before.peek) this.flag(rule, `pressing the drafted note's own pin changed the read-only box to ${snap.peek}`, snap);
        } else if (pressed === before.peek) {
          if (snap.peek) this.flag(rule, `pressing the pin of the read-only ${pressed} again left ${snap.peek} open`, snap);
        } else if (snap.peek !== pressed) this.flag(rule, `pressing ${pressed} while a note was written opened ${snap.peek ?? "nothing"} read-only`, snap);
      } else if (pressed === before.open) {
        if (action.type !== "area") {
          if (snap.open) this.flag(rule, `pressing the open pin ${pressed} left ${snap.open} open`, snap);
          if (moved) this.flag(rule, `closing ${pressed} by its pin moved the view`, snap);
        }
      } else if (snap.open !== pressed) this.flag(rule, `pressing ${action.type === "area" ? "the area" : "the pin"} of ${pressed} opened ${snap.open ?? "nothing"}`, snap);
    }
    /* Rule 16: the read-only box over the course of an action. */
    if (before.peek) {
      if (action.type === "escape" && snap.peek) this.flag(16, `Escape left the read-only ${snap.peek} open`, snap);
      const ended = writing(before) && !writing(snap);
      const ownEnd = ["saveDraft", "cancelDraft", "sendWords", "cancelWords", "answer"].includes(action.type);
      if (ended && ownEnd && (snap.open !== before.peek || snap.peek)) this.flag(16, `the draft ended and the read-only ${before.peek} did not become the open note (open ${snap.open}, read-only ${snap.peek})`, snap);
      if (ended && !ownEnd && snap.peek) this.flag(16, `the draft was left by ${action.type} and the read-only ${snap.peek} stayed`, snap);
    }
    if (action.type === "copy" && snap.peek && snap.peekCopy !== "Copied") this.flag(16, `Copy says ${snap.peekCopy}, not Copied`, snap);
    /* A new comment's empty box (spaces only count as empty) gives way to an area drawn again, as a new empty box. */
    const redrawn = action.type === "draw" && before.drafts > 0 && !(before.draftWords ?? "").trim();
    /* A switch leaves the draft where it was and reopens the one waiting at the new place: rule 18 checks both. */
    const ownsDraft = redrawn || ["tab", "device"].includes(action.type) || ["saveDraft", "cancelDraft", "sendWords", "cancelWords", "answer", "typeAnswer", "dismiss", "refresh"].includes(action.type) || (action.type === "escape" && !before.peek);
    if (writing(before) && writing(snap) && !ownsDraft && snap.draftWords !== before.draftWords)
      this.flag(16, `${action.type} changed the draft's words from "${before.draftWords}" to "${snap.draftWords}"`, snap);
  }

  /** The rules about what is on the page at any time (2, 5 to 8, 10, 13). */
  checkAlways(snap) {
    this.learn(snap);
    const notes = this.file();
    const byId = new Map(notes.map((one) => [one.id, one]));
    if (snap.row?.kind === "comments" || snap.switches.comments) {
      const total = snap.row?.kind === "comments" ? snap.row.n : snap.switches.comments;
      if (this.sitting.total === null) this.sitting.total = total;
      else if (this.sitting.total !== total) this.flag(2, `the comment total was ${this.sitting.total}, now ${total} on ${snap.tab} ${snap.device}`, snap);
    }
    for (const pin of snap.pins) {
      const note = byId.get(pin.id);
      if (!note) continue;
      if (note.removedAt) this.flag(10, `the removal comment ${pin.id} is drawn`, snap);
      if (note.approvedAt && note.consumedAt && pin.id !== snap.open && !pin.leaving && pin.shown) this.flag(5, `the approved ${pin.id} is drawn while closed`, snap);
    }
    if (snap.row?.kind === "comments" || snap.switches.comments) {
      const owed = notes.some((one) => !one.removedAt && (one.consumedAt || asking(one)) && !one.approvedAt && (!one.kind || one.kind === "note"));
      if (!owed) this.flag(17, `the bar offers comments to review (${snap.row?.words ?? `a switch of ${snap.switches.comments}`}) while none waits on the reviewer`, snap);
    }
    const greyOutlines = snap.outlines.filter((one) => one.tone === "grey" && !one.current && one.shown).length;
    if (greyOutlines > 0) this.flag(5, `${greyOutlines} approved outline(s) drawn while closed`, snap);
    const greyAt = this.greyMismatch(snap, byId);
    if (greyAt) this.flag(5, greyAt, snap);
    if (snap.opens + snap.drafts > 1) this.flag(6, `${snap.opens} open box(es) and ${snap.drafts} new note box(es)`, snap);
    const screen = { x: 0, y: 0, w: snap.window.w, h: snap.window.h };
    if (snap.peek) {
      if (!writing(snap)) this.flag(16, `the read-only ${snap.peek} is open with no draft`, snap);
      if (snap.peeks > 1) this.flag(16, `${snap.peeks} read-only boxes`, snap);
      if (snap.peekFields > 0) this.flag(16, `the read-only ${snap.peek} holds a field or something to pick`, snap);
      const extra = snap.peekButtons.filter((one) => !/^(Close|Copy|Copied|Round \d+|Open picture \d+)$/.test(one));
      if (extra.length) this.flag(16, `the read-only ${snap.peek} offers ${extra.join(", ")}`, snap);
      const draft = snap.draftOuter ?? (writing(snap) ? snap.openOuter : null);
      if (snap.peekBox && draft && overlaps(snap.peekBox, draft)) this.flag(16, `the read-only ${snap.peek} covers the draft`, snap);
      if (snap.peekBox && !inside(snap.peekBox, screen)) this.flag(16, `the read-only ${snap.peek} leaves the window (${JSON.stringify(round(snap.peekBox))})`, snap);
    }
    const bars = [["the top bar", snap.bars.toolbar], ["the zoom bar", snap.bars.zoombar], ...snap.bars.review.map((one) => ["the review bar", one])];
    if (snap.open && snap.openBox && !this.panned) {
      if (!inside(snap.openBox, screen)) this.flag(7, `the box of ${snap.open} leaves the window (${JSON.stringify(round(snap.openBox))})`, snap);
      for (const [name, bar] of bars) if (overlaps(snap.openBox, bar)) this.flag(7, `the box of ${snap.open} is under ${name}`, snap);
    }
    if (snap.open && snap.outline && !this.panned) {
      if (!inside(snap.outline, screen)) this.flag(8, `the area of ${snap.open} is not wholly in the window (${JSON.stringify(round(snap.outline))})`, snap);
      for (const [name, bar] of bars) if (overlaps(snap.outline, bar)) this.flag(8, `the area of ${snap.open} is under ${name}`, snap);
    }
  }
}

const round = (value) => Object.fromEntries(Object.entries(value).map(([key, one]) => [key, typeof one === "number" ? Math.round(one * 1000) / 1000 : one]));

/** A random walk of `steps` actions from `seed`, on a canvas and window the seed also picks. Returns the walk's record. */
export async function randomWalk({ browser, base, labOut, seed, steps, onStep = null }) {
  const random = seeded(seed);
  const slug = random.next() < 0.75 ? "sample" : "design-system";
  const viewport = random.pick([
    { width: 1440, height: 900 },
    { width: 1280, height: 720 },
    { width: 1024, height: 700 },
    { width: 820, height: 640 },
  ]);
  return walkWith({ browser, base, labOut, slug, viewport, seed, plan: (person) => person.choose(random, person.last), steps, onStep });
}

/** Walks a list of actions exactly (a replay), or `plan` chosen ones; the record holds every action done and every broken rule. */
export async function walkWith({ browser, base, labOut, slug, viewport, seed = null, plan, steps, actions = null, onStep = null }) {
  const context = await browser.newContext({ viewport, deviceScaleFactor: 1, permissions: ["clipboard-read", "clipboard-write"] });
  const page = await context.newPage();
  const person = new Person(page, { base, labOut, slug });
  const record = { seed, slug, viewport, actions: [], violations: person.violations, startedAt: new Date().toISOString() };
  try {
    await person.open();
    const list = actions ?? [];
    for (let i = 0; actions ? i < list.length : i < steps; i += 1) {
      const action = actions ? list[i] : plan(person);
      if (onStep) await onStep(person, i, "before", action);
      const at = Date.now();
      let done = false;
      try {
        done = await person.act(action);
      } catch (error) {
        person.flag(12, `${action.type} could not be done: ${String(error?.message ?? error).split("\n")[0]}`, person.last);
        done = true;
        person.actions.push(action);
        await person.settle().catch(() => undefined);
        person.last = await person.snap().catch(() => person.last);
      }
      if (done) record.actions.push({ ...action, ms: Date.now() - at, row: person.last?.row?.words ?? null, open: person.last?.open ?? null });
      if (onStep) await onStep(person, i, "after", action);
    }
  } finally {
    await context.close();
  }
  record.findings = person.findings;
  return record;
}

/** One person on a fresh copy of the lab, for a scripted path: opens the canvas, runs `fn(person)`, closes the window. */
export async function withPerson({ browser, fresh, slug = "sample", viewport = { width: 1440, height: 900 } }, fn) {
  return fresh(async ({ base, labOut }) => {
    const context = await browser.newContext({ viewport, deviceScaleFactor: 1, permissions: ["clipboard-read", "clipboard-write"] });
    const page = await context.newPage();
    const person = new Person(page, { base, labOut, slug });
    try {
      await person.open();
      await fn(person);
    } finally {
      await context.close();
    }
    return person;
  });
}

/** The pins a person can press as the page stands: drawn, on top, and clear of the bars and the boxes. */
export const pressablePins = (person) => person.last.pins.filter((one) => one.shown && !one.leaving && one.top && one.rect && person.clear(one.rect, person.last));

/** Repeats an action until `done(snap)` holds or `limit` actions were done; whether it held. */
export async function until(person, action, done, limit = 60) {
  for (let i = 0; i < limit && !done(person.last); i += 1) if (!(await person.act(action))) return false;
  return done(person.last);
}
