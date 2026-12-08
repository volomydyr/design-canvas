/**
 * design-canvas — app-wide notices: an update banner, a cookie bar, a promotion or a first-visit popup that the app shows over
 * every page, found and dismissed by the explorer itself, so no state and no picture holds it.
 *
 * A notice is told apart from a page's own content by being the same: the same words, over the content or with a close control,
 * on every page looked at. Three parts:
 *
 *   1. `probeNotices`: before anything is explored, the first pages of the run (up to `PROBE_PAGES`, side by side) are opened fresh
 *      as the explorer opens them. A notice on every one of them (two at least) that has a close control is pressed closed on one
 *      page; what the press changed in the page's localStorage and sessionStorage is the app's own stored setting for it, kept as
 *      a seed once a fresh page with it planted no longer shows the notice. The click (narrowed to the notice by `within` where a
 *      selector finds it first) and the seed are written to `design-canvas/dismiss.json` under "*", as a hand-written entry would
 *      be, and are in force for the rest of the run: the capture and the check read the same file.
 *   2. `noticeWatch(...).note`: each page's first load in the run is read for notices, so the run's end can say which notice was
 *      on (nearly) every page explored, dismissed or not, in one line each (`lines`).
 *   3. `coveringNotices`: what the capture records on a frame's manifest entry (`notices`), read by the check
 *      (`repeatedNoticeProblems` in check-canvas.mjs), so a canvas whose pictures all carry one notice never passes unnoticed.
 *
 * Kept: a notice whose words a declared frame claims (`expect`, `claimedBy`) is one the canvas shows on purpose, and a notice on
 * only some of the pages is a page's own content; neither is pressed, recorded or flagged.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import { clickDismissals, SESSION_SEED, seedDismissals } from "./browser-guards.mjs";

/** How many pages the probe opens before exploring, side by side. */
export const PROBE_PAGES = 3;
/** A notice the run's end names as app-wide: on at least this share of the pages explored, and on `NAMED_MIN_PAGES` at least. */
export const NAMED_SHARE = 0.8;
export const NAMED_MIN_PAGES = 3;
/** A claim this long or longer, found in a notice's words, makes the notice one the canvas shows on purpose. */
export const CLAIM_MIN_CHARS = 8;

/**
 * The notices on the page now, read in the page (self-contained, for `page.evaluate`). A notice is an element that reads as one
 * (an alert or status role, a live region, a dialog, a class or id that says notice, banner, toast and the like, or a close control
 * inside) and is either positioned over the content (fixed or sticky) or has a close control. Navigation is never one: an element
 * holding a navigation landmark, a menu bar or a tab list, or more than six controls, is the app's frame. Each comes back as
 * `{ text, key, role, positioned, covers, box, close, within, unique }`: `covers` when it is positioned and something else lies
 * under it; `close`, the accessible name of its close control; `within`, a CSS selector whose first match holds that control;
 * `unique`, when no other control in the page has that name.
 */
export const NOTICES_IN_PAGE = () => {
  const W = window.innerWidth;
  const H = window.innerHeight;
  const DISMISS = /^(dismiss|close|close banner|close notice|close message|got it|ok|okay|not now|later|maybe later|remind me later|no thanks|no, thanks|hide|skip|x|×|✕|✖|accept|accept all|i understand|understood)$/i;
  const LABEL_CLOSE = /\b(close|dismiss)\b/i;
  const HINT = /notice|banner|toast|snackbar|alert|announce|promo|cookie|consent|callout|infobar|update-?available/i;
  const NOTICE_ROLES = new Set(["alert", "alertdialog", "status", "dialog"]);
  const FRAME = "nav,[role=navigation],[role=menubar],[role=tablist]";
  const CONTROLS = "button,a[href],[role=button],[role=link],input[type=button],input[type=submit]";
  const styles = new Map();
  const style = (el) => {
    if (!styles.has(el)) styles.set(el, getComputedStyle(el));
    return styles.get(el);
  };
  const shown = (el) => {
    const s = style(el);
    if (s.visibility === "hidden" || s.display === "none" || Number(s.opacity) === 0) return false;
    const b = el.getBoundingClientRect();
    return b.width > 1 && b.height > 1 && b.bottom > 0 && b.right > 0 && b.top < H && b.left < W;
  };
  const words = (text) => String(text ?? "").replace(/\s+/g, " ").trim();
  const nameOf = (el) =>
    words(
      el.getAttribute("aria-label") ||
        (el.getAttribute("aria-labelledby") || "")
          .split(/\s+/)
          .map((id) => document.getElementById(id)?.textContent ?? "")
          .join(" ") ||
        el.innerText ||
        el.value ||
        el.getAttribute("title") ||
        el.querySelector("img[alt]")?.alt ||
        "",
    );
  const isClose = (el) => {
    const name = nameOf(el);
    return DISMISS.test(name) || LABEL_CLOSE.test(el.getAttribute("aria-label") ?? "");
  };
  const positionedOf = (el) => {
    for (let at = el; at && at !== document.body && at !== document.documentElement; at = at.parentElement) {
      const position = style(at).position;
      if (position === "fixed" || position === "sticky") return at;
    }
    return null;
  };
  const roots = new Set();
  /* Positioned layers over the window, found where they are drawn: the innermost fixed or sticky element at each point of a grid. */
  for (let y = 6; y < H; y += 40)
    for (let x = 6; x < W; x += 40) {
      const hit = document.elementFromPoint(x, y);
      if (!hit) continue;
      for (let at = hit; at && at !== document.body && at !== document.documentElement; at = at.parentElement) {
        const position = style(at).position;
        if (position === "fixed" || position === "sticky") {
          roots.add(at);
          break;
        }
      }
    }
  /* Notices by role or name, positioned or in the page's flow. */
  for (const el of document.querySelectorAll("[role=alert],[role=alertdialog],[role=status],[role=dialog],dialog[open],[aria-live=assertive],[aria-live=polite]")) roots.add(el);
  for (const el of document.querySelectorAll("[class*=notice i],[class*=banner i],[class*=toast i],[class*=snackbar i],[class*=announce i],[class*=promo i],[class*=cookie i],[class*=consent i],[id*=notice i],[id*=banner i],[id*=cookie i],[id*=consent i]"))
    roots.add(el);
  /* Around each close control: its nearest positioned or notice-like ancestor, else the smallest ancestor that holds more words. */
  for (const control of document.querySelectorAll(CONTROLS)) {
    if (!isClose(control) || !shown(control)) continue;
    let pick = null;
    for (let at = control.parentElement; at && at !== document.body; at = at.parentElement) {
      if (at.matches(FRAME)) break;
      const role = at.getAttribute("role");
      if (NOTICE_ROLES.has(role) || ["fixed", "sticky"].includes(style(at).position) || HINT.test(`${at.id} ${typeof at.className === "string" ? at.className : ""}`)) {
        pick = at;
        break;
      }
      if (!pick && words(at.innerText).length > nameOf(control).length + 2) pick = at;
    }
    if (pick) roots.add(pick);
  }
  const stable = (value) => /^[A-Za-z][\w-]{0,40}$/.test(value) && !/\d{3,}|[a-f0-9]{8,}|__|-[A-Za-z0-9]{5,}$/.test(value);
  const quote = (value) => `"${String(value).replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
  const selectorsOf = (el) => {
    const out = [];
    const tag = el.tagName.toLowerCase();
    if (el.id && stable(el.id)) out.push(`#${el.id}`);
    for (const attr of ["data-testid", "data-test", "data-qa", "role", "aria-label"]) {
      const value = el.getAttribute(attr);
      if (value && value.length <= 60) out.push(`${tag}[${attr}=${quote(value)}]`, `[${attr}=${quote(value)}]`);
    }
    const classes = (typeof el.className === "string" ? el.className : "").split(/\s+/).filter(stable);
    for (const one of classes) out.push(`${tag}.${one}`);
    if (classes.length > 1) out.push(`${tag}.${classes.join(".")}`);
    return out;
  };
  /* A selector whose first match in the page holds the control (the capture looks inside the first match only): a named
     attribute on the notice or inside it before any class, the outermost first. */
  const withinOf = (root, control) => {
    const chain = [];
    for (let at = control.parentElement; at && at !== document.body; at = at.parentElement) {
      chain.push(at);
      if (at === root) break;
    }
    chain.reverse();
    for (const kind of ["named", "class"])
      for (const at of chain)
        for (const selector of selectorsOf(at).filter((one) => (kind === "class") === /^[a-z0-9]+\.[^[]+$/.test(one))) {
          try {
            if (document.querySelector(selector)?.contains(control)) return selector;
          } catch {
            /* A selector the page's engine does not take is not offered. */
          }
        }
    return null;
  };
  const found = new Map();
  for (const root of roots) {
    if (!root.isConnected || !shown(root)) continue;
    const text = words(root.innerText);
    if (text.length < 3 || text.length > 400) continue;
    if (root.matches(FRAME) || root.querySelector(FRAME)) continue;
    const controls = [...root.querySelectorAll(CONTROLS)].filter(shown);
    if (controls.length > 6) continue;
    const close = controls.find(isClose) ?? null;
    const role = root.getAttribute("role") ?? (root.tagName === "DIALOG" ? "dialog" : null);
    const hinted = HINT.test(`${root.id} ${typeof root.className === "string" ? root.className : ""}`) || Boolean(root.getAttribute("aria-live"));
    const layer = positionedOf(root);
    if (!close && !layer) continue;
    if (!close && !NOTICE_ROLES.has(role) && !hinted) continue;
    const box = root.getBoundingClientRect();
    /* Over the content: at a point inside it, something that is neither it nor around it is drawn underneath. */
    let covers = false;
    if (layer) {
      /* Words or a picture of the page drawn under it, never only a container's empty padding (a header over a padded page). */
      const drawn = (el) =>
        /^(IMG|SVG|CANVAS|VIDEO|INPUT|BUTTON|SELECT|TEXTAREA)$/i.test(el.tagName) || [...el.childNodes].some((node) => node.nodeType === 3 && node.textContent.trim().length > 0);
      const points = [];
      for (const fy of [0.25, 0.5, 0.75]) for (const fx of [0.1, 0.3, 0.5, 0.7, 0.9]) points.push([box.left + box.width * fx, box.top + box.height * fy]);
      covers = points.some(
        ([x, y]) =>
          x >= 0 && y >= 0 && x < W && y < H &&
          document.elementsFromPoint(x, y).some((el) => el !== document.body && el !== document.documentElement && !root.contains(el) && !el.contains(root) && !layer.contains(el) && drawn(el)),
      );
    }
    const key = text.toLowerCase().replace(/\d+/g, "#").slice(0, 160);
    const closeName = close ? nameOf(close) : null;
    const unique = closeName ? [...document.querySelectorAll(CONTROLS)].filter((el) => shown(el) && nameOf(el) === closeName).length === 1 : false;
    /* Its words as a person reads the message: its controls' names left out. */
    const message = (() => {
      const copy = root.cloneNode(true);
      for (const el of copy.querySelectorAll(CONTROLS)) el.remove();
      return words(copy.textContent) || text;
    })();
    const one = {
      text: message.slice(0, 200),
      key,
      role,
      positioned: Boolean(layer),
      covers,
      box: { x: Math.round(box.left), y: Math.round(box.top), w: Math.round(box.width), h: Math.round(box.height) },
      close: closeName,
      within: close ? withinOf(layer && layer.contains(root) ? layer : root, close) : null,
      unique,
    };
    /* One notice found from several of its elements (its layer, its role, its close control) is kept once: the one that says most. */
    const was = found.get(key);
    if (!was) found.set(key, one);
    else
      found.set(key, {
        ...was,
        positioned: was.positioned || one.positioned,
        covers: was.covers || one.covers,
        close: was.close ?? one.close,
        within: was.within ?? one.within,
        unique: was.unique || one.unique,
        role: was.role ?? one.role,
      });
  }
  return [...found.values()];
};

/** Whether a declared claim names this notice: a claim of `CLAIM_MIN_CHARS` or more found in its words. */
export function claimedBy(text, claims = []) {
  const lower = String(text ?? "").toLowerCase();
  return claims.some((claim) => typeof claim === "string" && claim.trim().length >= CLAIM_MIN_CHARS && lower.includes(claim.trim().toLowerCase()));
}

/** Every claim the project's canvases declare (`expect`), for `claimedBy`; none when the declaration does not load. */
export async function declaredClaims(canvasDir) {
  try {
    const { loadDeclarations } = await import("./declarations.mjs");
    const loaded = await loadDeclarations(canvasDir);
    const declarations = loaded.registry ? Object.values(loaded.registry) : loaded.bare ? [loaded.bare] : [];
    return declarations
      .flatMap((one) => [...(one?.flows ?? []), ...(one?.explorations ?? [])])
      .flatMap((group) => group?.screens ?? [])
      .flatMap((screen) => [screen?.expect ?? []].flat())
      .filter((claim) => typeof claim === "string");
  } catch {
    return [];
  }
}

/** The notices on (nearly) every page: `byPage` is `[{ route, notices }]`; one on every page when `all`, else `NAMED_SHARE`. */
export function sharedNotices(byPage, { all = false } = {}) {
  const pages = byPage.length;
  const count = new Map();
  for (const { notices } of byPage)
    for (const one of notices ?? []) {
      const was = count.get(one.key);
      count.set(one.key, { notice: was?.notice ?? one, pages: (was?.pages ?? 0) + 1 });
    }
  const enough = all ? (n) => pages >= 2 && n === pages : (n) => n >= NAMED_MIN_PAGES && n >= pages * NAMED_SHARE;
  return [...count.values()].filter((one) => enough(one.pages)).map((one) => ({ ...one, of: pages }));
}

/** The step that presses a notice's close control, as dismiss.json holds it; null when it cannot be told from other controls. */
export function closeStep(notice) {
  if (!notice?.close) return null;
  if (notice.within) return { click: notice.close, within: notice.within };
  return notice.unique ? { click: notice.close } : null;
}

/** What one of the app's storages holds now, `{ local, session }`. */
const STORAGE_NOW = () => {
  const read = (area) => {
    try {
      return Object.fromEntries(Object.keys(area).map((key) => [key, area.getItem(key)]));
    } catch {
      return {};
    }
  };
  return { local: read(window.localStorage), session: read(window.sessionStorage) };
};

/**
 * The keys a press set in storage, as dismissal seeds (`SESSION_SEED` before a sessionStorage key): set or changed between `before`
 * and `after`, and left alone between `before` and `earlier`, so a key the app rewrites by itself (a timestamp, a counter) is not
 * taken for the dismissal.
 */
export function pressedKeys(earlier, before, after) {
  const seeds = {};
  for (const [area, prefix] of [
    ["local", ""],
    ["session", SESSION_SEED],
  ])
    for (const [key, value] of Object.entries(after?.[area] ?? {})) {
      if (before?.[area]?.[key] === value) continue;
      if ((earlier?.[area]?.[key] ?? null) !== (before?.[area]?.[key] ?? null)) continue;
      seeds[`${prefix}${key}`] = value;
    }
  return seeds;
}

/**
 * Add a dismissal to `design-canvas/dismiss.json` under "*" (a bare list stays a list): its seeds as one storage step per storage,
 * then its click. A seed or a click the file already holds is not written again. Returns whether the file changed.
 */
export function recordDismissal(canvasDir, { seeds = {}, step = null }) {
  const file = path.join(canvasDir, "dismiss.json");
  let raw = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};
  const bare = Array.isArray(raw);
  const list = bare ? raw : Array.isArray(raw["*"]) ? raw["*"] : [];
  const held = new Map();
  for (const one of list)
    for (const area of ["localStorage", "sessionStorage"]) for (const [key, value] of Object.entries(one?.[area] ?? {})) held.set(`${area} ${key}`, typeof value === "string" ? value : JSON.stringify(value));
  const added = [];
  const local = {};
  const session = {};
  for (const [key, value] of Object.entries(seeds)) {
    const area = key.startsWith(SESSION_SEED) ? "sessionStorage" : "localStorage";
    const name = area === "sessionStorage" ? key.slice(SESSION_SEED.length) : key;
    if (held.get(`${area} ${name}`) === value) continue;
    (area === "sessionStorage" ? session : local)[name] = value;
  }
  if (Object.keys(local).length > 0) added.push({ localStorage: local });
  if (Object.keys(session).length > 0) added.push({ sessionStorage: session });
  if (step && !list.some((one) => one?.click === step.click && (one?.within ?? null) === (step.within ?? null))) added.push(step);
  if (added.length === 0) return false;
  const next = [...list, ...added];
  if (bare) raw = next;
  else raw = { ...raw, "*": next };
  writeFileSync(file, `${JSON.stringify(raw, null, 2)}\n`);
  return true;
}

/** Where a page's notices settle: loaded, its requests quiet for a moment (four seconds at most), then a short wait. */
async function settled(page) {
  await page.waitForLoadState("load", { timeout: 10_000 }).catch(() => undefined);
  await page.waitForLoadState("networkidle", { timeout: 4_000 }).catch(() => undefined);
  await page.waitForTimeout(400);
}
const noticesOn = (page) => page.evaluate(NOTICES_IN_PAGE).catch(() => []);
const shortText = (text, most = 70) => (text.length > most ? `${text.slice(0, most - 1).trimEnd()}…` : text);

/**
 * The explorer's record of app-wide notices for one run: `probe` before exploring, `note` on each page's first load, `lines` at
 * the end. `dismissals` is the run's own `{ seeds, clicks }` (loadDismissals), extended in place when a notice is adopted, so
 * every context opened after the probe plants its seed and every load presses its close control.
 */
export function noticeWatch({ canvasDir, dismissals, claims = async () => [] }) {
  const adopted = [];
  const kept = [];
  const refused = [];
  const pages = new Map();
  let claimList = null;
  const claimed = async (text) => claimedBy(text, (claimList ??= await claims()));

  /**
   * Open up to `PROBE_PAGES` of `routes` fresh, each in a context from `openContext(browser)` (the explorer's own: its session, its
   * write guard, its seeds), and adopt every notice on all of them that a press closes. `base` is the app's address.
   */
  async function probe({ browser, base, routes, openContext, log = () => undefined }) {
    const picked = [...new Set(routes)].slice(0, PROBE_PAGES);
    if (picked.length < 2) return [];
    const opened = [];
    const fresh = async (route) => {
      const context = await openContext(browser);
      await seedDismissals(context, dismissals.seeds);
      const page = await context.newPage();
      opened.push(context);
      const response = await page.goto(base + route, { waitUntil: "domcontentloaded", timeout: 30_000 }).catch(() => null);
      if (!response || response.status() >= 400 || !/html/.test(response.headers()["content-type"] ?? "html")) return null;
      await settled(page);
      if (dismissals.clicks.length > 0) await clickDismissals(page, dismissals.clicks);
      return { route, page, notices: await noticesOn(page) };
    };
    try {
      const looked = (await Promise.all(picked.map((route) => fresh(route).catch(() => null)))).filter(Boolean);
      for (const { notice, pages: on, of } of sharedNotices(looked, { all: true })) {
        if (await claimed(notice.text)) {
          kept.push({ notice, on, of, why: "a frame claims its words" });
          continue;
        }
        const step = closeStep(notice);
        if (!step) {
          refused.push({ notice, on, of, why: notice.close ? `its "${notice.close}" is not the only control of that name and no selector finds the notice first` : "it has no close control to press" });
          continue;
        }
        const { page, route } = looked[0];
        const earlier = await page.evaluate(STORAGE_NOW);
        await page.waitForTimeout(300);
        const before = await page.evaluate(STORAGE_NOW);
        /* Pressed on every page looked at, so the step is proved on each of them, not only where it was read. */
        const closes = await Promise.all(
          looked.map(async (one) => {
            const fired = await clickDismissals(one.page, [{ click: step.click, within: step.within ?? null }]);
            await one.page.waitForTimeout(400);
            return fired.length > 0 && !(await noticesOn(one.page)).some((other) => other.key === notice.key);
          }),
        );
        const gone = closes.every(Boolean);
        if (!gone) {
          refused.push({ notice, on, of, why: `pressing its "${step.click}" did not close it` });
          continue;
        }
        let seeds = pressedKeys(earlier, before, await page.evaluate(STORAGE_NOW));
        /* The stored setting is kept only when a fresh page with it planted shows no notice at all. */
        if (Object.keys(seeds).length > 0) {
          const context = await openContext(browser);
          opened.push(context);
          await seedDismissals(context, { ...dismissals.seeds, ...seeds });
          const again = await context.newPage();
          await again.goto(base + (looked[1]?.route ?? route), { waitUntil: "domcontentloaded", timeout: 30_000 }).catch(() => null);
          await settled(again);
          if ((await noticesOn(again)).some((one) => one.key === notice.key)) seeds = {};
        }
        Object.assign(dismissals.seeds, seeds);
        dismissals.clicks.push({ click: step.click, within: step.within ?? null });
        const written = recordDismissal(canvasDir, { seeds, step });
        adopted.push({ notice, on, of, step, seeds: Object.keys(seeds), written });
        log(`explore: an app-wide notice is on every page looked at (${on} of ${of}): "${shortText(notice.text)}"; it is dismissed on every load from here on (${path.join("design-canvas", "dismiss.json")})`);
      }
    } finally {
      for (const context of opened) await context.close().catch(() => undefined);
    }
    return adopted;
  }

  /** Read a page's notices on its first load in the run (each route once). */
  async function note(page, route) {
    if (pages.has(route)) return;
    pages.set(route, null);
    pages.set(route, await noticesOn(page));
  }

  /** One line per app-wide notice: dismissed, kept on purpose, or still on (nearly) every page. */
  async function lines() {
    const out = [];
    const looked = [...pages].filter(([, notices]) => notices !== null).map(([route, notices]) => ({ route, notices }));
    const named = new Set();
    for (const { notice, on, of, step, seeds } of adopted) {
      named.add(notice.key);
      const still = looked.filter((one) => one.notices.some((other) => other.key === notice.key)).length;
      const stored = seeds.length > 0 ? `, planted the app's own stored setting for it (${seeds.map((key) => key.replace(SESSION_SEED, "sessionStorage ")).join(", ")}),` : "";
      out.push(
        still > 0
          ? `notice: "${shortText(notice.text)}" is the app's, on every page looked at (${on} of ${of}); its "${step.click}" was pressed on every load${stored.replace(/,$/, "")}, yet it still showed on ${still} of ${looked.length} page(s) explored: declare how the app dismisses it in design-canvas/dismiss.json`
          : `notice: "${shortText(notice.text)}" is the app's, on every page looked at (${on} of ${of}), so the explorer pressed its "${step.click}" on every load${stored} and wrote ${stored ? "both" : "that"} to design-canvas/dismiss.json for the capture; no state or picture shows it`,
      );
    }
    for (const { notice, on, of, why } of kept) {
      named.add(notice.key);
      out.push(`notice: "${shortText(notice.text)}" is on every page looked at (${on} of ${of}) and kept, since ${why}`);
    }
    const refusedKeys = new Map(refused.map((one) => [one.notice.key, one]));
    for (const { notice, pages: on, of } of sharedNotices(looked)) {
      if (named.has(notice.key)) continue;
      if (!notice.covers && !notice.close) continue;
      named.add(notice.key);
      if (await claimed(notice.text)) {
        out.push(`notice: "${shortText(notice.text)}" shows on ${on} of ${of} page(s) explored and is kept, since a frame claims its words`);
        continue;
      }
      const why = refusedKeys.get(notice.key)?.why ?? (notice.close ? `it came up after the first pages were looked at` : "it has no close control to press");
      out.push(
        `notice: "${shortText(notice.text)}" shows on ${on} of ${of} page(s) explored${notice.covers ? ", over the content" : ""}, and the explorer did not dismiss it (${why}): ` +
          `declare its dismissal in design-canvas/dismiss.json (the app's stored setting for it, or a click on its close control), or claim its words on a frame if the canvas shows it on purpose`,
      );
    }
    return out;
  }

  return { probe, note, lines, adopted };
}

/** What the capture keeps of a frame's notices on its manifest entry: the ones over the content, `{ notices }`, or nothing. */
export function coveringNotices(notices) {
  const over = (notices ?? []).filter((one) => one?.covers && one.key);
  return over.length > 0 ? { notices: over.map(({ text, key, box }) => ({ text, key, ...box })) } : {};
}
