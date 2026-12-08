#!/usr/bin/env node
/**
 * design-canvas — the fonts, icons and pictures an exploration loads from other hosts, downloaded into the project once.
 *
 *   node <skill>/tool/explore-assets.mjs --canvas <slug> [--direction <id>] [--project <root>]
 *
 * Reads every address of another host that the exploration's own files name (the map, directions.json, every option file, and
 * each direction's own stylesheets and scripts, `directionSheets` in explore-look.mjs), keeps those that do not change (fonts,
 * pictures, stylesheets and scripts at a pinned version: `lastingPart` in outside-reads.mjs) and downloads each one not yet in
 * the project's kept copy (`design-canvas/rounds/_outside/_kept/`), with the files a font stylesheet loads. From then on every
 * look run, check and round serves them from that copy and never waits on another host for them. An address built at run time
 * (a folder plus an icon's name) is kept the first time a page loads it. assets-check.mjs saves what it verified the same way.
 *
 * It prints one line, `ASSETS SAVED (n new, m already in the project[, k could not be downloaded: ...])`, and exits 0 also when a
 * host did not answer: a file that could not be downloaded loads live as before and is never a fault of the design. Wrong
 * arguments exit 2.
 *
 * `glyphLines` reads the same files for the fonts a direction loads (the project's saved font sheets, Google Fonts css2 addresses
 * and its own @font-face rules) and the font stacks its stylesheets and option files set, and names each font that does not draw a
 * character the product's screens show (`productCharacters` in assets-check.mjs) where the stack has no loaded family after it
 * that does: the look run refuses those.
 *
 * Two kinds of asset an option needs from its own origin are written into the project, outside the kept copy:
 *   - fonts (`saveLocalFont`): a plan's font family, downloaded once as its woff2 files with one stylesheet of @font-face rules,
 *     into the folder the app serves as is (`servedFolder`): `<public>/design-canvas-fonts/<family>/font.css`. An option loads it
 *     with one `<link rel="stylesheet" href="/design-canvas-fonts/<family>/font.css">`, so an app whose content policy allows fonts
 *     and styles only from itself still draws it. The folder is kept out of commits like every canvas file.
 *   - pack icons (`savePackIcons`): each icon file address an option names, saved into `design-canvas/project/explore/pack-icons.tsx`,
 *     whose `<PackIcon src="<address>" />` draws the file's own drawing in the color of the words around it.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { keptAnswer, lastingPart, saveParts, stylesheetUrls } from "./outside-reads.mjs";

/** An address in source text; one that goes on with a template part (`${name}.svg`) is a folder, cut off before it. */
const ADDRESS = /https?:\/\/[^\s"'`()<>\\]+/g;

/** The lasting addresses of other hosts named in some texts, each once, without folders and half-built addresses. */
export function outsideAddresses(texts) {
  const found = new Set();
  for (const text of texts)
    for (const hit of String(text ?? "").matchAll(ADDRESS)) {
      let raw = hit[0].replace(/[.,;:]+$/, "");
      const template = raw.indexOf("${");
      if (template !== -1) continue;
      if (raw.endsWith("/")) continue;
      raw = raw.replace(/&amp;/g, "&");
      try {
        const url = new URL(raw);
        /* A browser never sends the part after #. */
        url.hash = "";
        if (url.hostname === "localhost" || url.hostname === "www.w3.org") continue;
        if (lastingPart(url.href)) found.add(url.href);
      } catch {
        /* Not an address. */
      }
    }
  return [...found];
}

/** The exploration's own files: the map, directions.json, every option file and each direction's stylesheets and scripts. */
export async function explorationFiles({ root, canvasDir, slug, direction = null, sheets = null }) {
  const exploreDir = path.join(canvasDir, "project", "explore", slug);
  const files = new Set();
  for (const name of ["map.json", "directions.json"]) if (existsSync(path.join(exploreDir, name))) files.add(path.join(exploreDir, name));
  const ids = new Set();
  for (const question of existsSync(exploreDir) ? readdirSync(exploreDir) : []) {
    const dir = path.join(exploreDir, question);
    if (!statSync(dir).isDirectory()) continue;
    for (const name of readdirSync(dir)) {
      const id = name.replace(/\.[^.]+$/, "");
      if (direction && id !== direction) continue;
      files.add(path.join(dir, name));
      ids.add(id);
    }
  }
  if (direction) ids.add(direction);
  /* explore-look.mjs passes its own `directionSheets`: importing it from here while it runs as the main module would wait forever. */
  const directionSheets = sheets ?? (await import("./explore-look.mjs")).directionSheets;
  for (const id of ids) for (const file of await directionSheets({ root, canvasDir, slug, id, scripts: true }).catch(() => [])) files.add(file);
  return [...files];
}

/** Download `urls` into the project's kept copy and return the one line that says so, or "" when there was nothing to keep. */
export async function saveLine(urls, options = {}) {
  const lasting = urls.filter((one) => lastingPart(one));
  if (!lasting.length) return "";
  const { saved, already, failed } = await saveParts(lasting, options);
  if (!saved.length && !already.length && !failed.length) return "";
  const missed = failed.length
    ? `, ${failed.length} could not be downloaded and load live: ${failed.slice(0, 3).map((one) => `${one.url} (${one.why})`).join("; ")}${failed.length > 3 ? ` and ${failed.length - 3} more` : ""}`
    : "";
  return `ASSETS SAVED (${saved.length} new, ${already.length} already in the project${missed})`;
}

/**
 * Every lasting outside address of the exploration (or of one direction) downloaded into the project, and every pack icon its
 * option files name saved into the icon module (`savePackIcons`): the lines to print.
 */
export async function saveExploration({ root, canvasDir, slug, direction = null, sheets = null, ...options }) {
  const files = await explorationFiles({ root, canvasDir, slug, direction, sheets });
  const texts = files.map((file) => {
    try {
      return readFileSync(file, "utf8");
    } catch {
      return "";
    }
  });
  const store = path.join(canvasDir, "rounds", "_outside");
  const line = await saveLine(outsideAddresses(texts), { root: store, ...options });
  const icons = await savePackIcons({ root, canvasDir, addresses: iconAddresses(texts), store, ...(options.fetcher ? { fetcher: options.fetcher } : {}) }).catch(() => null);
  return [line, icons?.line ?? ""].filter(Boolean).join("\n");
}

/* ------------------------------------------------------------------ fonts served by the app itself */

/** The folder, inside the one the app serves as is, that holds each saved font family in a folder of its own. */
export const FONT_FOLDER = "design-canvas-fonts";
/** A family's folder name: "Golos Text" is golos-text. */
export const fontSlug = (family) =>
  String(family ?? "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

/**
 * The folder the app's dev server serves at its root as is, and the address prefix it is served at: `public/` (Next.js, Vite,
 * Create React App, Nuxt, Astro, Remix, Angular 17+), `static/` (SvelteKit, Gatsby), `src/assets/` at /assets (an Angular app
 * without public/), the project itself for a plain page at its root, `src/` for one there; `public/` when there is none yet.
 */
export function servedFolder(root) {
  const has = (one) => existsSync(path.join(root, one));
  if (has("public")) return { dir: path.join(root, "public"), base: "" };
  if (has("static")) return { dir: path.join(root, "static"), base: "" };
  if (has("angular.json") && has(path.join("src", "assets"))) return { dir: path.join(root, "src", "assets"), base: "/assets" };
  if (has("index.html")) return { dir: root, base: "" };
  if (has(path.join("src", "index.html"))) return { dir: path.join(root, "src"), base: "" };
  return { dir: path.join(root, "public"), base: "" };
}

/** The address an option links a saved family's stylesheet at: `/design-canvas-fonts/<family>/font.css`. */
export const fontSheetHref = (root, family) => `${servedFolder(root).base}/${FONT_FOLDER}/${fontSlug(family)}/font.css`;

/** A saved font stylesheet's address, read: `{ base, slug }`, or null for any other address. */
export function fontSheetOf(href) {
  const hit = /^((?:\/[\w.-]+)*)\/design-canvas-fonts\/([a-z0-9]+(?:-[a-z0-9]+)*)\/font\.css$/.exec(String(href ?? "").trim());
  return hit ? { base: hit[1], slug: hit[2] } : null;
}

/** The file on disk a saved font stylesheet's address names in this project, or null for any other address. */
export const fontSheetFile = (root, href) => {
  const sheet = fontSheetOf(href);
  return sheet ? path.join(servedFolder(root).dir, FONT_FOLDER, sheet.slug, "font.css") : null;
};

/** Every saved font stylesheet some texts name, as an option links it (or a stylesheet imports it), each once. */
export const fontSheetHrefs = (texts) => [
  ...new Set(texts.flatMap((text) => [...String(text ?? "").matchAll(/(?:\/[\w.-]+)*\/design-canvas-fonts\/[a-z0-9]+(?:-[a-z0-9]+)*\/font\.css/g)].map((hit) => hit[0]))),
];

/**
 * Keep a folder the skill wrote into the app's tree out of every commit, through the repository's exclude list as the installer
 * keeps the canvas (`excludeCanvas` in ignore-rules.mjs). Outside a git checkout there is nothing to do.
 */
async function keepOutOfCommits(root, folder) {
  try {
    const { canvasMode, excludeCanvas } = await import("../scripts/ignore-rules.mjs");
    const { mode } = canvasMode(root);
    if (mode === "none") return;
    const rel = path.relative(root, folder).split(path.sep).join("/");
    if (!rel || rel.startsWith("..")) return;
    excludeCanvas(root, mode === "shared", [`${rel}/`]);
  } catch {
    /* A repository that cannot be written to keeps the folder as an untracked one; git status shows it. */
  }
}

/**
 * One Google Fonts family saved into the folder the app serves: its css2 stylesheet asked as a browser asks (woff2 files split by
 * `unicode-range`), each file it loads downloaded once (through the kept copy, `saveParts`), and the stylesheet written beside
 * them with its addresses made local. A family already saved at the same weights is left as it is. Returns
 * `{ family, href, files, already }`, or `{ family, href, error }` when a file could not be downloaded.
 */
export async function saveLocalFont({ root, family, weights = [], fetcher = globalThis.fetch, store = path.join(root, "design-canvas", "rounds", "_outside") }) {
  /* The address assets-check.mjs `fontAddress` checks, written here: that module runs this one while it is still loading. */
  const address = `https://fonts.googleapis.com/css2?family=${family.trim().replace(/\s+/g, "+")}${weights.length ? `:wght@${weights.join(";")}` : ""}&display=swap`;
  const href = fontSheetHref(root, family);
  const folder = path.join(servedFolder(root).dir, FONT_FOLDER, fontSlug(family));
  const sheet = path.join(folder, "font.css");
  const head = `/* design-canvas: ${family} ${weights.join(";")}, from ${address} */`;
  try {
    if (readFileSync(sheet, "utf8").startsWith(`${head}\n`)) return { family, href, files: 0, already: true };
  } catch {
    /* Not saved yet. */
  }
  const bytes = (url) => {
    const answer = keptAnswer(url, store);
    return answer?.body && answer.status >= 200 && answer.status < 300 ? Buffer.from(answer.body, "base64") : null;
  };
  const saved = await saveParts([address], { root: store, fetcher });
  const css = bytes(address)?.toString("utf8");
  if (!css) return { family, href, error: saved.failed[0]?.why ?? "Google Fonts did not answer for it" };
  const urls = stylesheetUrls(css, address);
  const bodies = urls.map((url) => ({ url, body: bytes(url) }));
  const gone = bodies.find((one) => !one.body);
  if (gone) return { family, href, error: `${gone.url} could not be downloaded` };
  rmSync(folder, { recursive: true, force: true });
  mkdirSync(folder, { recursive: true });
  const names = new Map();
  bodies.forEach(({ url, body }, n) => {
    const ext = /\.(woff2|woff|ttf|otf)$/i.exec(new URL(url).pathname)?.[1]?.toLowerCase() ?? "woff2";
    const name = `${fontSlug(family)}-${n + 1}.${ext}`;
    names.set(url, name);
    writeFileSync(path.join(folder, name), body);
  });
  const local = css.replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/g, (whole, _quote, raw) => {
    try {
      const name = names.get(new URL(raw.trim(), address).href);
      return name ? `url(./${name})` : whole;
    } catch {
      return whole;
    }
  });
  writeFileSync(sheet, `${head}\n${local.trim()}\n`);
  await keepOutOfCommits(root, path.dirname(folder));
  return { family, href, files: bodies.length, already: false };
}

/** The line a saved font prints: where its stylesheet is, and how an option loads it. */
export const fontSavedLine = (one) =>
  one.error
    ? `FONT NOT SAVED  ${one.family}: ${one.error}. Run this again: an option loads its fonts only from the project`
    : `FONT SAVED  ${one.family}${one.already ? " (already in the project)" : ` (${one.files} file(s))`}: an option loads it with <link rel="stylesheet" href="${one.href}" />`;

/* ------------------------------------------------------------------ pack icons drawn from their own files */

/** The module, beside the explorations (where an option may import from), that holds every saved pack icon and draws it (`<PackIcon src="..." />`). */
export const PACK_ICONS_FILE = "pack-icons.tsx";
export const packIconsFile = (canvasDir) => path.join(canvasDir, "project", "explore", PACK_ICONS_FILE);

/** The icon file addresses some texts name, written out in full: an svg file of a pinned pack or an icon service. */
export const iconAddresses = (texts) =>
  outsideAddresses(texts).filter((one) => {
    try {
      return /\.svg$/i.test(new URL(one).pathname);
    } catch {
      return false;
    }
  });

/** Paint values that are no color of their own. */
const NOT_A_COLOR = /^(?:none|currentcolor|transparent|inherit|initial|unset|context-fill|context-stroke|url\(.*\))$/i;
/* A paint written as an attribute (fill="#000") or in a style (fill: #000), after a space, a quote, a semicolon or a brace. */
const PAINT = /(?<=[\s"';{])(fill|stroke|stop-color|color)(\s*=\s*(["'])([^"']*)\3|\s*:\s*([^;"'}]+))/gi;

/**
 * An icon file read for drawing in a page: `{ box, attrs, body }` (its viewBox, the root's paint and stroke attributes as React
 * props, and its inner markup), or null when it is no svg. Scripts, foreign objects, event attributes and links to other files
 * are dropped. A one-color icon is drawn in `currentColor`, the color of the words around it; an icon of several colors keeps them.
 */
export function packIcon(svg) {
  const text = String(svg ?? "")
    .replace(/<\?xml[\s\S]*?\?>|<!--[\s\S]*?-->|<!DOCTYPE[^>]*>/gi, "")
    .trim();
  const whole = /^<svg\b([^>]*)>([\s\S]*)<\/svg>$/i.exec(text);
  if (!whole) return null;
  const attrs = Object.fromEntries([...whole[1].matchAll(/([\w:-]+)\s*=\s*(["'])(.*?)\2/g)].map((hit) => [hit[1], hit[3]]));
  const side = (value) => Number.parseFloat(String(value ?? ""));
  const box = attrs.viewBox ?? (side(attrs.width) > 0 && side(attrs.height) > 0 ? `0 0 ${side(attrs.width)} ${side(attrs.height)}` : null);
  if (!box) return null;
  let body = whole[2]
    .replace(/<script\b[\s\S]*?<\/script\s*>/gi, "")
    .replace(/<foreignObject\b[\s\S]*?<\/foreignObject\s*>/gi, "")
    .replace(/\s+on[a-z]+\s*=\s*(["'])[\s\S]*?\1/gi, "")
    .replace(/\s+(?:xlink:)?href\s*=\s*(["'])(?!#)[\s\S]*?\1/gi, "")
    .replace(/@import[^;]*;?/gi, "")
    .replace(/url\(\s*(?!['"]?#)[^)]*\)/gi, "none")
    .trim();
  const PROPS = { fill: "fill", stroke: "stroke", "stroke-width": "strokeWidth", "stroke-linecap": "strokeLinecap", "stroke-linejoin": "strokeLinejoin", "fill-rule": "fillRule", "clip-rule": "clipRule" };
  const kept = {};
  for (const [name, prop] of Object.entries(PROPS)) if (typeof attrs[name] === "string") kept[prop] = attrs[name];
  const colors = new Set();
  for (const hit of ` ${whole[1]} ${body}`.matchAll(PAINT)) {
    const value = (hit[4] ?? hit[5] ?? "").trim();
    if (value && !NOT_A_COLOR.test(value)) colors.add(value.toLowerCase().replace(/\s+/g, ""));
  }
  if (colors.size <= 1) {
    body = body.replace(PAINT, (all, name, _rest, quote, attr, css) => {
      const value = (attr ?? css ?? "").trim();
      if (!value || NOT_A_COLOR.test(value)) return all;
      return quote ? `${name}=${quote}currentColor${quote}` : `${name}: currentColor`;
    });
    for (const prop of ["fill", "stroke"]) if (kept[prop] && !NOT_A_COLOR.test(kept[prop].trim())) kept[prop] = "currentColor";
    if (kept.fill === undefined) kept.fill = "currentColor";
  }
  return { box, attrs: kept, body };
}

/** The icons a module the skill wrote holds: `{ [address]: { box, attrs, body } }`, empty when there is none or it cannot be read. */
export function readPackIcons(file) {
  try {
    const hit = /export const PACK_ICONS[^=]*=\s*(\{\}|\{[\s\S]*?\n\});/.exec(readFileSync(file, "utf8"));
    return hit ? JSON.parse(hit[1]) : {};
  } catch {
    return {};
  }
}

/** The icon module's text for some saved icons. */
export function packIconsModule(icons) {
  const sorted = Object.fromEntries(Object.keys(icons).sort().map((key) => [key, icons[key]]));
  return `/**
 * design-canvas: the icons of the packs an exploration's plans name, each saved from its own file by the skill
 * (tool/explore-assets.mjs) and written again whenever an option names a new address. Not edited by hand.
 *
 * An option draws one with <PackIcon src="<the icon file's address, written out in full>" />: the pack's own drawing, in the
 * color of the words around it (currentColor), at 1em unless a size is given. An address not saved yet draws an empty icon
 * until the next look run saves it.
 */
import type { SVGProps } from "react";

type PackIconData = { box: string; attrs: Record<string, string>; body: string };

export const PACK_ICONS: Record<string, PackIconData> = ${JSON.stringify(sorted, null, 2)};

type PackIconProps = { src: string; size?: number | string; label?: string } & Omit<SVGProps<SVGSVGElement>, "src" | "children" | "dangerouslySetInnerHTML">;

export function PackIcon({ src, size = "1em", label, ...rest }: PackIconProps) {
  const icon = PACK_ICONS[src];
  return (
    <svg
      data-pack-icon={src}
      width={size}
      height={size}
      viewBox={icon?.box ?? "0 0 24 24"}
      {...icon?.attrs}
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      focusable="false"
      {...rest}
      dangerouslySetInnerHTML={{ __html: icon?.body ?? "" }}
    />
  );
}
`;
}

/** Whether the project draws its web pages with React, the stack the icon module is written for. */
export function reactWeb(root) {
  try {
    const pkg = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));
    const deps = { ...pkg.dependencies, ...pkg.devDependencies, ...pkg.peerDependencies };
    return Boolean(deps["react-dom"] || deps.next || deps["@remix-run/react"] || deps.gatsby);
  } catch {
    return false;
  }
}

/**
 * Save icon file addresses into the icon module (`PACK_ICONS_FILE`): each address not saved yet is downloaded once (through the
 * kept copy) and read with `packIcon`; the module is written when it changed or does not exist yet, so an option can import it
 * before its first icon is saved. Only a React web project gets the module. Returns `{ added, already, failed: [{ url, why }],
 * line }`, or null when the project has no canvas project folder or does not draw with React on the web.
 */
export async function savePackIcons({ root, canvasDir, addresses = [], store = path.join(canvasDir, "rounds", "_outside"), fetcher = globalThis.fetch }) {
  if (!existsSync(path.join(canvasDir, "project")) || !reactWeb(root)) return null;
  const file = packIconsFile(canvasDir);
  const icons = readPackIcons(file);
  const wanted = [...new Set(addresses)];
  const todo = wanted.filter((one) => !icons[one]);
  const failed = [];
  if (todo.length) {
    const saved = await saveParts(todo, { root: store, fetcher });
    for (const url of todo) {
      const answer = keptAnswer(url, store);
      const read = answer?.body && answer.status >= 200 && answer.status < 300 ? packIcon(Buffer.from(answer.body, "base64").toString("utf8")) : null;
      if (read) icons[url] = read;
      else failed.push({ url, why: saved.failed.find((one) => one.url === url)?.why ?? "not an svg file" });
    }
  }
  const added = todo.length - failed.length;
  const text = packIconsModule(icons);
  let before = null;
  try {
    before = readFileSync(file, "utf8");
  } catch {
    /* Not written yet. */
  }
  if (before !== text) {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, text);
  }
  const missed = failed.length ? `; ${failed.length} not saved: ${failed.slice(0, 3).map((one) => `${one.url} (${one.why})`).join("; ")}` : "";
  const line = wanted.length ? `PACK ICONS SAVED (${added} new, ${wanted.length - todo.length} already in design-canvas/project/explore/${PACK_ICONS_FILE}${missed})` : "";
  return { added, already: wanted.length - todo.length, failed, line };
}

/** The font stacks some stylesheets set, `var(--name)` read from the custom properties they define: `[[family, ...]]`, lowercase. */
export function fontStacks(texts) {
  /* An @font-face rule names the family it defines, not a stack. */
  const css = texts.join("\n").replace(/@font-face\s*\{[^}]*\}/gi, "");
  const props = new Map([...css.matchAll(/(--[\w-]+)\s*:\s*([^;}]+)/g)].map((one) => [one[1], one[2].trim()]));
  const resolve = (value, depth = 0) =>
    depth > 4 ? value : value.replace(/var\(\s*(--[\w-]+)\s*(?:,\s*([^)]*))?\)/g, (_, name, fallback) => resolve(props.get(name) ?? fallback ?? "", depth + 1));
  const stacks = new Map();
  for (const hit of css.matchAll(/(?:^|[;{\s])font-family\s*:\s*([^;}]+)/g)) {
    const list = resolve(hit[1]).split(",").map((one) => one.trim().replace(/^["']|["']$/g, "").replace(/\s*!important$/, "").toLowerCase()).filter(Boolean);
    if (list.length) stacks.set(list.join(","), list);
  }
  return [...stacks.values()];
}

/** An option or look file written as code or markup, whose font declarations are read with `scriptFontStacks`. */
const SCRIPT_FILE = /\.(?:tsx|jsx|ts|js|mjs|cjs|vue|svelte|html)$/;

/** The end of one expression in code: the index of the first `,`, `;`, `}` or `)` outside brackets and quotes, from `from`. */
function expressionEnd(code, from) {
  let depth = 0;
  for (let at = from; at < code.length; at += 1) {
    const one = code[at];
    if (one === '"' || one === "'" || one === "`") {
      for (at += 1; at < code.length && code[at] !== one; at += 1) if (code[at] === "\\") at += 1;
      continue;
    }
    if (one === "(" || one === "[" || one === "{") depth += 1;
    else if (one === ")" || one === "]" || one === "}") {
      if (depth === 0) return at;
      depth -= 1;
    } else if ((one === "," || one === ";") && depth === 0) return at;
    else if (one === "\n" && depth === 0 && /^\s*(?:export|const|let|var|function|type|interface|import|class)\b/.test(code.slice(at + 1, at + 40))) return at;
  }
  return code.length;
}

/** The parts of a list written in code (`a, b, c`), split at its top-level commas. */
function topLevelParts(code) {
  const parts = [];
  let from = 0;
  while (from <= code.length) {
    const end = expressionEnd(code, from);
    parts.push(code.slice(from, end));
    if (end >= code.length || code[end] !== ",") break;
    from = end + 1;
  }
  return parts.map((one) => one.trim()).filter(Boolean);
}

/**
 * The string a short expression in code comes to, or null: a string or template literal (its `${NAME}` parts from `consts`), a
 * name of `consts`, strings joined with `+`, or a list of them joined with `.join("<separator>")`.
 */
function stringValue(expression, consts, depth = 0) {
  if (depth > 6) return null;
  const text = String(expression ?? "")
    .trim()
    .replace(/\s+as\s+[\w.<>[\]\s|]+$/, "")
    .trim();
  const joined = /^\[([\s\S]*)\]\s*\.join\(\s*([\s\S]*?)\s*\)$/.exec(text);
  if (joined) {
    const parts = topLevelParts(joined[1]).map((one) => stringValue(one, consts, depth + 1));
    const separator = joined[2] ? stringValue(joined[2], consts, depth + 1) : ",";
    return parts.some((one) => one === null) || separator === null ? null : parts.join(separator);
  }
  const plus = text.split(/\s\+\s/);
  if (plus.length > 1) {
    const parts = plus.map((one) => stringValue(one, consts, depth + 1));
    return parts.some((one) => one === null) ? null : parts.join("");
  }
  const literal = /^(["'])((?:(?!\1)[^\\]|\\.)*)\1$/.exec(text);
  if (literal) return literal[2].replace(/\\(.)/g, "$1");
  const template = /^`((?:[^`\\]|\\.)*)`$/.exec(text);
  if (template) {
    let broken = false;
    const out = template[1].replace(/\$\{\s*([A-Za-z_$][\w$]*)\s*\}/g, (_, name) => {
      const value = consts.get(name);
      if (value === undefined || value === null) broken = true;
      return value ?? "";
    });
    return broken || /\$\{/.test(out) ? null : out;
  }
  if (/^[A-Za-z_$][\w$]*$/.test(text)) return consts.get(text) ?? null;
  return null;
}

/**
 * The font stacks an option or look file written as code sets (`[[family, ...]]`, lowercase, as `fontStacks` gives them): a
 * `fontFamily` or `font-family` property or attribute, and every custom property whose name holds "font" (`--zen-font-family`),
 * written out or held by a constant of the file (a string, a template, strings joined with `+`, a list joined with `.join(", ")`);
 * `var(--name)` is read from the custom properties the same files set. CSS written inside the file is read by `fontStacks`.
 */
export function scriptFontStacks(texts) {
  const consts = new Map();
  const props = new Map();
  const declared = [];
  for (const text of texts) {
    const code = String(text ?? "");
    for (const hit of code.matchAll(/\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=\n]+)?=\s*/g)) {
      const start = hit.index + hit[0].length;
      const value = stringValue(code.slice(start, expressionEnd(code, start)), consts);
      if (value !== null) consts.set(hit[1], value);
    }
  }
  for (const text of texts) {
    const code = String(text ?? "");
    for (const hit of code.matchAll(/(?:(["'`])(--[\w-]*font[\w-]*|font-family)\1|\b(fontFamily))\s*(:|=\s*(?=["'{`]))\s*/gi)) {
      const start = hit.index + hit[0].length;
      let raw = code.slice(start, expressionEnd(code, start));
      /* A JSX attribute (fontFamily="..." or fontFamily={...}) ends where the next attribute starts. */
      if (hit[4].startsWith("=")) raw = raw.replace(/\s+[\w-]+\s*=[\s\S]*$/, "");
      const value = stringValue(raw.trim().replace(/^\{([\s\S]*)\}$/, "$1"), consts);
      if (value === null) continue;
      const name = hit[2] ?? hit[3];
      if (name.startsWith("--")) props.set(name, value);
      declared.push(value);
    }
  }
  const css = [...props].map(([name, value]) => `${name}: ${value};`).join(" ");
  /* CSS written inside the files (a <style> text, a template) is read as stylesheets are. */
  return fontStacks([`:root { ${css} } ${declared.map((value) => `.x { font-family: ${value}; }`).join(" ")}`, ...texts]);
}

/** The families a css2 address loads, by lowercase name: `Map<name, address>`. */
function googleFamilies(addresses) {
  const found = new Map();
  for (const address of addresses) {
    try {
      const url = new URL(address);
      if (url.hostname !== "fonts.googleapis.com") continue;
      for (const family of url.searchParams.getAll("family")) found.set(family.split(":")[0].trim().toLowerCase(), { name: family.split(":")[0].trim(), address });
    } catch {
      /* Not an address. */
    }
  }
  return found;
}

/**
 * The fonts of one direction (or the whole exploration) that do not draw a character the product's screens show: one line each,
 * as the look run prints its fixes. A font is read where the direction's stacks set it first; a family loaded after it in the same
 * stack (an @font-face with a `unicode-range` for one sign, or a second family) may draw what it has not. A file that could not
 * be read leaves that font unchecked, never failed. `fetcher` is `fetch` or a stand-in.
 */
export async function glyphLines({ root, canvasDir, slug, direction = null, sheets = null, fetcher = globalThis.fetch, chars = null }) {
  /* Imported here: assets-check.mjs imports this module while it runs as the main module, and a cycle there would wait forever. */
  const { fontFaces, googleFaces, missingCharacters, missingLine, productCharacters } = await import("./assets-check.mjs");
  const shown = chars ?? productCharacters(root).chars;
  if (!shown.size) return [];
  const files = await explorationFiles({ root, canvasDir, slug, direction, sheets });
  const read = files.map((file) => {
    try {
      return { file, text: readFileSync(file, "utf8") };
    } catch {
      return { file, text: "" };
    }
  });
  const cssTexts = read.filter((one) => /\.css$/.test(one.file)).map((one) => one.text);
  const scriptTexts = read.filter((one) => SCRIPT_FILE.test(one.file)).map((one) => one.text);
  const google = googleFamilies(read.flatMap((one) => [...one.text.matchAll(ADDRESS)].map((hit) => hit[0].replace(/&amp;/g, "&"))));
  /* The font stylesheets saved into the project that the files load (`saveLocalFont`), read like the direction's own sheets. */
  const saved = fontSheetHrefs(read.map((one) => one.text))
    .map((href) => fontSheetFile(root, href))
    .filter((file) => file && existsSync(file))
    .map((file) => ({ file, text: readFileSync(file, "utf8") }));
  /* The direction's own @font-face rules, their files resolved against the sheet (or the project's public folder for "/..."). */
  const own = [...read.filter((one) => /\.css$/.test(one.file)), ...saved].flatMap((one) =>
    fontFaces(one.text).map((face) => ({
      ...face,
      src: face.src.map((src) => (/^https?:/i.test(src) ? src : src.startsWith("/") ? [path.join(root, "public", src), path.join(root, src)].find(existsSync) ?? src : path.resolve(path.dirname(one.file), src))),
    })),
  );
  const cache = new Map();
  const facesOf = new Map();
  const faces = async (name) => {
    if (!facesOf.has(name))
      facesOf.set(
        name,
        (async () => [
          ...(google.has(name) ? (await googleFaces(google.get(name).address, fetcher)).filter((face) => face.family.toLowerCase() === name) : []),
          ...own.filter((face) => face.family.toLowerCase() === name),
        ])(),
      );
    return facesOf.get(name);
  };
  const loaded = (name) => google.has(name) || own.some((face) => face.family.toLowerCase() === name);
  const stacks = [];
  for (const stack of [...fontStacks(cssTexts), ...scriptFontStacks(scriptTexts)])
    if (loaded(stack[0]) && !stacks.some((one) => one.join(",") === stack.join(","))) stacks.push(stack);
  /* A loaded family no stack names is read on its own; one set after another family is that family's fallback, never alone. */
  const families = [...new Set([...google.keys(), ...saved.flatMap((one) => fontFaces(one.text).map((face) => face.family.toLowerCase()))])];
  for (const name of families) if (!stacks.some((stack) => stack.includes(name))) stacks.push([name]);
  const lines = new Map();
  for (const stack of stacks) {
    const first = stack[0];
    if (lines.has(first)) continue;
    try {
      const after = (await Promise.all(stack.slice(1).filter(loaded).map(faces))).flat();
      const missing = await missingCharacters(await faces(first), shown, { fallbacks: after, fetcher, cache, readLocal: (file) => readFileSync(file) });
      if (missing.length) lines.set(first, missingLine(google.get(first)?.name ?? own.find((face) => face.family.toLowerCase() === first)?.family ?? first, missing));
    } catch (error) {
      if (!error?.network) throw error;
    }
  }
  return [...lines.values()];
}

const isMain = (() => {
  try {
    return Boolean(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
})();

if (isMain) {
  const argv = process.argv.slice(2);
  const argOf = (name) => {
    const at = argv.indexOf(`--${name}`);
    return at === -1 ? null : (argv[at + 1] ?? null);
  };
  const slug = argOf("canvas");
  if (!slug) {
    console.error("explore-assets: name the exploration's canvas with --canvas <slug> (and --direction <id> for one direction)");
    process.exit(2);
  }
  const root = path.resolve(argOf("project") ?? process.cwd());
  const canvasDir = path.join(root, "design-canvas");
  if (!existsSync(canvasDir)) {
    console.error(`explore-assets: ${root} has no design-canvas folder`);
    process.exit(2);
  }
  const line = await saveExploration({ root, canvasDir, slug, direction: argOf("direction") });
  console.log(line || "ASSETS SAVED (0 new: the exploration's files name no font, icon or picture of another host)");
  process.exit(0);
}
