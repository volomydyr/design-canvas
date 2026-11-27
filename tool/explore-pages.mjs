/**
 * design-canvas — the explorer's pure parts (explore.mjs): which pages an app has, which file draws an address, which
 * addresses are one page, and a data answer with nothing in it. No browser, so they are tested on their own.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { readdirSync } from "node:fs";
import path from "node:path";

/** A Next route folder segment as it appears in the address: groups and slots vanish, a dynamic one cannot be guessed. */
const segmentOf = (name) => (/^\(.*\)$/.test(name) || name.startsWith("@") ? "" : /^\[.*\]$/.test(name) ? null : name);

/**
 * A platform adapter's route files (`adapter.routeFiles(root)`, `[{ route, file, dynamic }]`), or null when it gives none. A route
 * marks a dynamic segment the way its router writes one (`[id]`, `[...rest]`, `:id`, `{id}`); `dynamic` is read from that when the
 * adapter leaves it out.
 */
function adapterRoutes(root, adapter) {
  if (typeof adapter?.routeFiles !== "function") return null;
  return (adapter.routeFiles(root) ?? []).map((one) => ({ route: one.route, file: one.file, dynamic: one.dynamic ?? /\[|\{|(^|\/):/.test(one.route) }));
}

/** One address segment as a pattern: `[[...x]]` any tail or none, `[...x]` any tail, `[x]`, `:x`, `{x}` one segment, else itself. */
const segmentPattern = (part) =>
  /^\[\[\.\.\..+\]\]$/.test(part)
    ? "(?:/.+)?"
    : /^\[\.\.\..+\]$/.test(part)
      ? "/.+"
      : /^\[.+\]$/.test(part) || /^:.+/.test(part) || /^\{.+\}$/.test(part)
        ? "/[^/]+"
        : `/${part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`;

/**
 * The static routes of a Next app (`app/**\/page.*`, `pages/**`), with and without a `src/` folder. With `adapter` (a platform
 * adapter, `tool/platforms/`) that gives route files, its static routes instead.
 */
export function routeFiles(root, { adapter } = {}) {
  const own = adapterRoutes(root, adapter);
  if (own) return [...new Set(own.filter((one) => !one.dynamic).map((one) => one.route))].sort();
  const found = new Set();
  const walk = (dir, parts, kind) => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name.startsWith(".") || entry.name === "node_modules" || entry.name === "api" || entry.name === "design-canvas") continue;
      if (entry.isDirectory()) {
        const part = segmentOf(entry.name);
        if (part !== null) walk(path.join(dir, entry.name), part ? [...parts, part] : parts, kind);
        continue;
      }
      const stem = entry.name.replace(/\.(tsx|ts|jsx|js|mdx)$/, "");
      if (stem === entry.name) continue;
      if (kind === "app" && stem === "page") found.add(`/${parts.join("/")}`);
      if (kind === "pages" && !stem.startsWith("_") && !/^\[.*\]$/.test(stem)) found.add(`/${[...parts, stem === "index" ? "" : stem].filter(Boolean).join("/")}`);
    }
  };
  for (const top of ["", "src"]) {
    walk(path.join(root, top, "app"), [], "app");
    walk(path.join(root, top, "pages"), [], "pages");
  }
  return [...found].sort();
}

/**
 * Which file draws an address: every Next page file (app and pages routers, with and without `src/`) as a pattern, its
 * dynamic segments matching any value. A screen names it as its `source`, which is where the coverage check starts. With an
 * `adapter` that gives route files, its files instead, each route read as a pattern the same way.
 */
export function routeTable(root, { adapter } = {}) {
  const own = adapterRoutes(root, adapter);
  if (own)
    return own
      .map((one) => ({ regex: new RegExp(`^${String(one.route).split(/[?#]/)[0].split("/").filter(Boolean).map(segmentPattern).join("") || "/"}$`), file: one.file, dynamic: one.dynamic }))
      .sort((a, b) => Number(a.dynamic) - Number(b.dynamic));
  const table = [];
  const walk = (dir, parts, kind) => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name.startsWith(".") || entry.name === "node_modules" || entry.name === "api" || entry.name === "design-canvas") continue;
      if (entry.isDirectory()) {
        if (/^\(.*\)$/.test(entry.name) || entry.name.startsWith("@")) walk(path.join(dir, entry.name), parts, kind);
        else walk(path.join(dir, entry.name), [...parts, entry.name], kind);
        continue;
      }
      const stem = entry.name.replace(/\.(tsx|ts|jsx|js|mdx)$/, "");
      if (stem === entry.name) continue;
      const segments = kind === "app" ? (stem === "page" ? parts : null) : stem.startsWith("_") ? null : stem === "index" ? parts : [...parts, stem];
      if (!segments) continue;
      const pattern = segments
        .map((part) => (/^\[\[\.\.\..+\]\]$/.test(part) ? "(?:/.+)?" : /^\[\.\.\..+\]$/.test(part) ? "/.+" : /^\[.+\]$/.test(part) ? "/[^/]+" : `/${part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`))
        .join("");
      table.push({ regex: new RegExp(`^${pattern || "/"}$`), file: path.relative(root, path.join(dir, entry.name)), dynamic: segments.some((part) => part.startsWith("[")) });
    }
  };
  for (const top of ["", "src"]) {
    walk(path.join(root, top, "app"), [], "app");
    walk(path.join(root, top, "pages"), [], "pages");
  }
  /* A static address wins over a dynamic one that also matches it. */
  return table.sort((a, b) => Number(a.dynamic) - Number(b.dynamic));
}
export function sourceOf(table, route) {
  const parts = (route.split("?")[0].replace(/\/+$/, "") || "/").split("/").filter(Boolean);
  /* The address itself, else the longest end of it that names a page: an app that rewrites `/teams/<id>/websites` onto
     `/websites` (next.config's rewrites) draws it with that page. */
  for (let from = 0; from < Math.max(parts.length, 1); from += 1) {
    const address = `/${parts.slice(from).join("/")}`;
    const hit = table.find((one) => one.regex.test(address));
    if (hit) return hit.file;
  }
  return null;
}

/** A response with nothing in it, shaped like the real one: every list emptied, every count at zero. */
export function emptied(value, key = "") {
  if (Array.isArray(value)) return [];
  if (typeof value === "number" && /count|total|size|length|records|pages/i.test(key)) return 0;
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([name, one]) => [name, emptied(one, name)]));
  return value;
}
/**
 * One page per template: an address whose segments are ids (numbers, uuids, long hashes) is the same page as another record's, so
 * `/teams/7/websites/9` and `/teams/8/websites/3` are explored once. The person sees every state of the page, not every record.
 */
export const templateOf = (route) =>
  route
    .split("/")
    .map((part) => (/^\d+$|^[0-9a-f]{8}-[0-9a-f]{4}-|^[0-9a-f]{16,}$|^[A-Za-z0-9_-]{20,}$/i.test(part) ? ":id" : part))
    .join("/");

/**
 * The devices explored beside the desktop, in the canvas's order (`CANVAS_DEVICES` in core/types.ts), each at the size a person
 * did not choose: an iPad held landscape (`TABLET_VIEWPORT` there) and an iPhone 15.
 */
export const OTHER_DEVICES = ["tablet", "phone"];
export const DEVICE_VIEWPORTS = { tablet: { w: 1024, h: 768 }, phone: { w: 390, h: 844 } };

/**
 * `--<device>` on the command line (`--tablet`, `--phone`): null when absent, `{ w, h }` when it names a size
 * (`--phone 402x874`, `--tablet 768x1024`), else `true` (the device, at the size a canvas declares or `DEVICE_VIEWPORTS`).
 */
export function deviceFlag(argv, device) {
  const at = argv.indexOf(`--${device}`);
  if (at === -1) return null;
  const size = /^(\d{3,4})x(\d{3,4})$/.exec(argv[at + 1] ?? "");
  return size ? { w: Number(size[1]), h: Number(size[2]) } : true;
}

/**
 * Which pages are explored at a device's size too, and at which size. `canvases` is every declared canvas as
 * `{ slug, devices, routes }` (`devices` its `devices` map, `routes` the addresses its screens open). A run asked for the device
 * (`flag`), or one whose own canvas (`slug`) declares it, explores every page at it; otherwise each page some canvas with that
 * device draws (by template, so another record of the same page counts) is. Returns `{ viewport, all, templates }` or null.
 */
export function devicePlan({ device, flag = null, slug, canvases = [] }) {
  const sizeOf = (one) => one.devices?.[device];
  const declared = canvases.filter((one) => sizeOf(one)?.w && sizeOf(one)?.h);
  const own = declared.find((one) => one.slug === slug);
  if (flag) return { viewport: typeof flag === "object" ? flag : sizeOf(own ?? declared[0] ?? {}) ?? DEVICE_VIEWPORTS[device], all: true, templates: new Set() };
  if (own) return { viewport: sizeOf(own), all: true, templates: new Set() };
  if (declared.length === 0) return null;
  const templates = new Set(declared.flatMap((one) => one.routes.filter(Boolean).map((route) => templateOf(route.split(/[?#]/)[0]))));
  return templates.size > 0 ? { viewport: sizeOf(declared[0]), all: false, templates } : null;
}

/** A visit's key in the explorer's cache and job list: the route on the desktop, `<route> @tablet` and `<route> @phone` beside it. */
const KEY_DEVICE = new RegExp(` @(${OTHER_DEVICES.join("|")})$`);
export const jobKey = (route, device) => (device === "desktop" ? route : `${route} @${device}`);
export const routeOfKey = (key) => key.replace(KEY_DEVICE, "");
export const deviceOfKey = (key) => KEY_DEVICE.exec(key)?.[1] ?? "desktop";

/**
 * The visits a cache holds, as jobs to queue again: each route's desktop visit first, then its other devices in the canvas's
 * order, routes in the order the cache first names them. A device visit runs only once its page's desktop visit has started,
 * so one queued ahead of it would be dropped for good. The desktop visit is queued even when the cache kept only a device's.
 */
export function cachedJobs(keys) {
  const devices = new Map();
  for (const key of keys) {
    const route = routeOfKey(key);
    if (!devices.has(route)) devices.set(route, new Set());
    devices.get(route).add(deviceOfKey(key));
  }
  return [...devices].flatMap(([route, seen]) => [
    { route, device: "desktop" },
    ...OTHER_DEVICES.filter((one) => seen.has(one)).map((device) => ({ route, device })),
  ]);
}

/**
 * Every device's plan for a run, `{ tablet, phone }`, each `devicePlan`'s answer, or null where `--no-<device>` leaves it out.
 */
export function devicePlans(argv, { slug, canvases = [] }) {
  return Object.fromEntries(
    OTHER_DEVICES.map((device) => [device, argv.includes(`--no-${device}`) ? null : devicePlan({ device, flag: deviceFlag(argv, device), slug, canvases })]),
  );
}

/**
 * The same screen on another device: a tablet or phone state reached by the very presses and data of a desktop state of its page
 * is that state's twin, and the page at rest on the device is the desktop page's. Returns device id to desktop id.
 */
export function twinsOf(desktop, other) {
  const signature = (one) => JSON.stringify([one.steps ?? [], one.network ?? []]);
  const bySignature = new Map();
  for (const one of desktop) if (!bySignature.has(signature(one))) bySignature.set(signature(one), one.id);
  const out = new Map();
  for (const one of other) {
    const twin = bySignature.get(signature(one));
    if (twin) out.set(one.id, twin);
  }
  return out;
}

const MONTH = "(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\\.?";
const DATED = new RegExp(
  `\\b${MONTH}\\s+\\d{1,2}\\b|\\b\\d{1,2}\\s+${MONTH}(?:\\s|$)|\\b\\d{4}-\\d{2}-\\d{2}\\b|\\b\\d{1,2}/\\d{1,2}/\\d{2,4}\\b`,
  "i",
);
/**
 * Text that holds a date ("Oct 21, 2026 — Oct 22, 2026", "21 Oct", "2026-10-21", "10/21/2026"): it moves with the clock, so it
 * never becomes a claim or a state's name. A claim read today would fail tomorrow on a page that did not change.
 */
export const datedText = (text) => DATED.test(String(text ?? ""));


/** A line that says when, not what: it reads differently on the next run of the same page. */
const RELATIVE_TIME = /\b(?:ago|just now|today|yesterday|tomorrow)\b|\b\d{1,2}:\d{2}\b/i;
/** The words a count, a range or a span of time is made of ("Showing 1-10 of 42", "3 items", "12 min"). */
const COUNT_WORDS = /\b(?:showing|of|total|per|page|pages|items?|results?|rows?|records?|entries|selected|sec|secs|seconds?|min|mins|minutes?|hrs?|hours?|days?|weeks?|months?|years?|am|pm|[smhdw])\b/gi;
const maskNumbers = (line) => line.replace(/\d+([.,:]\d+)*/g, "#");

/**
 * What an Empty frame proves itself by (`expectMissing`, references/declaration.md): up to `most` lines the page at rest showed
 * (`restLines`, in page order) that the page with its list emptied (`empty`, its lines or its text) does not. Every word of an
 * empty list page is also on the same page full, so only what the rows drew tells the two apart: a column header, a filter
 * strip, a row's text.
 *
 * The capture refuses the frame when the page prints a line of it, so a line is left out when the empty page could print it on
 * a later run: one its text already holds, a date, a clock or relative time, and one that reads as a line of the empty page
 * with other numbers (a count, a total, a range). A line that is nothing but a count or a time is left out too, and so is one
 * too short to be told from other copy or longer than any claim. Lines without a number come first: a header is copy, while a
 * row's number (a price, a total) is data that can change and leave the claim proving nothing. Pure, so it is tested without
 * a browser.
 */
export function missingProof(restLines, empty, most = 2) {
  const emptyLines = (typeof empty === "string" ? empty.split("\n") : [...(empty ?? [])]).map((line) => String(line).replace(/\s+/g, " ").trim()).filter(Boolean);
  const emptyText = emptyLines.join("\n");
  const emptyMasked = new Set(emptyLines.map(maskNumbers));
  const usable = [...(restLines ?? [])].filter((line) => {
    if (line.length < 3 || line.length > 60 || !/\p{L}{2}/u.test(line)) return false;
    if (emptyText.includes(line) || datedText(line) || RELATIVE_TIME.test(line)) return false;
    if (!/\d/.test(line)) return true;
    return !emptyMasked.has(maskNumbers(line)) && /\p{L}{2}/u.test(maskNumbers(line).replace(COUNT_WORDS, ""));
  });
  return [...usable.filter((line) => !/\d/.test(line)), ...usable.filter((line) => /\d/.test(line))].slice(0, most);
}
