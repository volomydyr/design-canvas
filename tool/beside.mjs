/**
 * design-canvas — a direction's built screens beside the reference pictures they were built after.
 *
 *   explore-map.mjs --canvas <slug> --beside <direction id>
 *
 * For every page of the direction, one picture: `design-canvas/evidence/<slug>/built/<direction>/beside-<page>.jpg`, the page's
 * reference picture(s) from its plan on the left and the built screen's first screenful on the right
 * (`built/<direction>/<page>.png`, as the builder photographed it), all at one height, labelled "Reference" and "Built". A builder
 * looks at it to see where the screen drifted from what it was built after. The round refuses a first-round direction whose beside
 * pictures are older than its files (`besideProblems`).
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

/** The height every picture of a beside picture is drawn at, in CSS px. */
export const BESIDE_HEIGHT = 900;
const PICTURE_EXTS = [".png", ".jpg", ".jpeg", ".webp"];

export const builtDir = (canvasDir, slug, id) => path.join(canvasDir, "evidence", slug, "built", id);
export const besideFile = (canvasDir, slug, id, page) => path.join(builtDir(canvasDir, slug, id), `beside-${page}.jpg`);

/** The built screen's first screenful of a page: `built/<direction>/<page>.png` (or .jpg, .jpeg, .webp), or null. */
export function builtPicture(canvasDir, slug, id, page) {
  for (const ext of PICTURE_EXTS) {
    const file = path.join(builtDir(canvasDir, slug, id), `${page}${ext}`);
    if (existsSync(file)) return file;
  }
  return null;
}

/** A reference a plan names, as a picture on disk: kept under the exploration's evidence, or a question's own reference path. */
function referencePicture({ root, canvasDir, slug, question, ref }) {
  const name = String(ref ?? "").trim();
  if (!name || name.includes("..")) return null;
  const candidates = [
    path.join(canvasDir, "evidence", slug, name),
    ...(question.references ?? []).filter((one) => typeof one === "string" && (one === name || one.endsWith(`/${name}`))).map((one) => path.join(root, one)),
  ];
  return candidates.find((file) => PICTURE_EXTS.includes(path.extname(file).toLowerCase()) && existsSync(file)) ?? null;
}

/** The plan entry of a direction on one page: by its `option` name, else by its option file's place. */
function planOf(question, id, ids) {
  const plans = Array.isArray(question.plan) ? question.plan : [];
  let at = plans.findIndex((one) => one?.option === id);
  if (at === -1) at = ids.indexOf(id);
  return at === -1 ? null : (plans[at] ?? null);
}

/**
 * What each page of a direction needs for its beside picture: `[{ page, surface, refs, built, out, missing }]`, `missing` the plain
 * lines for what is not there. Every page is built from reference pictures, so every page has one to set beside.
 * `optionIds(question)` is a question's option files' names in number order.
 */
export function besidePlan({ root, canvasDir, slug, id, map, optionIds = () => [] }) {
  const rel = (file) => path.relative(root, file).split(path.sep).join("/");
  const pages = [];
  for (const question of map.questions ?? []) {
    const plan = planOf(question, id, optionIds(question));
    if (!plan) continue;
    const named = Array.isArray(plan.references) ? plan.references.map((one) => one?.ref).filter(Boolean) : [];
    const refs = [...new Set(named.map((ref) => referencePicture({ root, canvasDir, slug, question, ref })).filter(Boolean))];
    const built = builtPicture(canvasDir, slug, id, question.id);
    const missing = [];
    if (!built) missing.push(`${question.id}: the built screen is missing: photograph the page's first screenful as ${rel(path.join(builtDir(canvasDir, slug, id), `${question.id}.png`))}`);
    if (refs.length === 0)
      missing.push(
        named.length
          ? `${question.id}: none of the plan's reference pictures is on disk (${named.join(", ")}): keep them in ${rel(path.join(canvasDir, "evidence", slug))}/`
          : `${question.id}: the plan names no reference picture for this page`,
      );
    pages.push({ page: question.id, surface: question.surface ?? question.id, refs, built, out: besideFile(canvasDir, slug, id, question.id), missing });
  }
  return pages;
}

const escapeHtml = (text) => String(text).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

/** The page a beside picture is photographed from: the references on the left, the built screen on the right, one height. */
export function besideHtml({ refs, built, height = BESIDE_HEIGHT, dir }) {
  const src = (file) => escapeHtml(path.relative(dir, file).split(path.sep).join("/"));
  const pics = (files) => files.map((file) => `<img src="${src(file)}" style="height:${height}px" alt="">`).join("");
  return `<!doctype html><html><head><meta charset="utf-8"><style>
body { margin: 0; padding: 16px; background: #ffffff; font: 13px/1.3 -apple-system, "Helvetica Neue", Arial, sans-serif; color: #6b6b6b; }
.row { display: flex; gap: 32px; align-items: flex-start; width: max-content; }
.side { display: flex; flex-direction: column; gap: 6px; }
.pics { display: flex; gap: 12px; }
img { display: block; width: auto; border: 1px solid #e4e4e4; }
</style></head><body><div class="row">
<div class="side"><div>Reference</div><div class="pics">${pics(refs)}</div></div>
<div class="side"><div>Built</div><div class="pics">${pics([built])}</div></div>
</div></body></html>`;
}

/** Photographs each page that has what it needs into its beside picture, in one browser. Returns the files written. */
export async function writeBeside(pages, { chromium }) {
  const { withBrowser } = await import("./browser-lifecycle.mjs");
  const ready = pages.filter((one) => one.missing.length === 0);
  if (ready.length === 0) return [];
  const written = [];
  await withBrowser(
    chromium,
    {},
    async (browser) => {
      for (const one of ready) {
        mkdirSync(path.dirname(one.out), { recursive: true });
        const html = path.join(path.dirname(one.out), `beside-${one.page}.html`);
        writeFileSync(html, besideHtml({ refs: one.refs, built: one.built, dir: path.dirname(html) }), "utf8");
        const page = await browser.newPage({ viewport: { width: 1600, height: BESIDE_HEIGHT + 80 } });
        try {
          /* Local pictures only: nothing leaves the machine. */
          await page.route("**/*", (route) => (route.request().url().startsWith("file:") ? route.continue() : route.abort("blockedbyclient")));
          await page.goto(pathToFileURL(html).href);
          await page.waitForFunction(() => [...document.images].every((image) => image.complete), null, { timeout: 15_000 }).catch(() => undefined);
          await page.screenshot({ path: one.out, fullPage: true, type: "jpeg", quality: 85 });
          written.push(one.out);
        } finally {
          await page.close().catch(() => undefined);
        }
      }
    },
    { who: "beside", timeoutMs: 120_000 },
  );
  return written;
}

/* ------------------------------------------------------------------ the round's check */

/** The look an option file switches on (`export const look = "<name>"`), or null. */
const lookOfFile = (file) => {
  try {
    return /export\s+const\s+look\s*=\s*["'`]([a-z0-9-]+)["'`]/.exec(readFileSync(file, "utf8"))?.[1] ?? null;
  } catch {
    return null;
  }
};

/**
 * A direction's own files: its option files, and the files the groundwork notes name with a placeholder for the direction
 * (`src/looks/<name>.js`, `{look}.css`, `<direction>`), filled with its look's name and its id, those that exist.
 */
export function directionFiles({ root, canvasDir, slug, id, optionFiles = [] }) {
  const look = optionFiles.map(lookOfFile).find(Boolean) ?? id.replace(/^\d+-/, "");
  const files = new Set(optionFiles.filter((file) => existsSync(file)));
  let notes = "";
  try {
    notes = readFileSync(path.join(canvasDir, "evidence", slug, "base.md"), "utf8");
  } catch {
    notes = "";
  }
  for (const hit of notes.matchAll(/[\w@./-]*(?:<(?:name|look|direction|id)>|\{(?:name|look|direction|id)\})[\w@./-]*/g)) {
    const file = hit[0].replace(/<(?:name|look)>|\{(?:name|look)\}/g, look).replace(/<(?:direction|id)>|\{(?:direction|id)\}/g, id);
    const full = path.resolve(root, file);
    if (full.startsWith(path.resolve(root) + path.sep) && existsSync(full) && statSync(full).isFile()) files.add(full);
  }
  return [...files];
}

/**
 * The round's lines for first-round directions with no beside picture newer than their files: one per direction. `options` are the
 * round's option files `[{ question, id, file }]`; `tool` how a line names explore-map.mjs. Every page of a direction needs one.
 */
export function besideProblems({ root, canvasDir, slug, options, tool = "explore-map.mjs" }) {
  const lines = [];
  const ids = [...new Set(options.map((one) => one.id))];
  for (const id of ids) {
    const mine = options.filter((one) => one.id === id);
    const files = directionFiles({ root, canvasDir, slug, id, optionFiles: mine.map((one) => one.file) });
    const newest = Math.max(0, ...files.map((file) => statSync(file).mtimeMs));
    const stale = mine.map((one) => one.question).filter((page) => {
      const file = besideFile(canvasDir, slug, id, page);
      return !existsSync(file) || statSync(file).mtimeMs < newest;
    });
    if (stale.length)
      lines.push(
        `${id}: no picture of its screens beside their references newer than its files (${stale.join(", ")}): run ${tool} --canvas ${slug} --beside ${id}, open each beside picture, and fix where the screen drifted from its reference`,
      );
  }
  return lines;
}
