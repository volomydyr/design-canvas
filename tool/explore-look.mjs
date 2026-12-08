#!/usr/bin/env node
/**
 * design-canvas — the one command a builder runs after writing or changing its direction, as often as needed.
 *
 *   node <skill>/tool/explore-look.mjs --canvas <slug> --direction <id> [--project <root>]
 *
 * In order:
 *   0. the save check of the direction's option files (option-lint.mjs `directionPrecheck`), in about a second and with no browser:
 *      a page still holding the starter the go wrote, or a file that fails the save check, ends the run with LOOK FAIL before
 *      anything is built or photographed. A file the save check already proved as it is now is not read again, and when every
 *      file is proved, its font lines are left to the run that would pass (step 6), which checks them over all the files;
 *   1. waits for the shared base (`explore-map.mjs --base-ready`, explore-go.mjs `readBaseReady`), up to WAIT_MS, saying so every
 *      SAY_MS, since a direction drawn on a base still being finished measures nothing true;
 *   2. runs the project's build when directions.json names one (`"build"`, a shell command run in the project root), else the
 *      canvas settings' `prepare`. Every run in the project shares one build lock (`buildGate`): builds run one after another, a
 *      build waits until no other run is still measuring the files the last build wrote, and a build whose inputs (the settings'
 *      `prepareWatch` folders) did not change since the last good build is skipped. A failed build is printed and ends the run;
 *   3. craft-check.mjs for the direction in one browser pass (`--no-detector`): it measures every page and saves its pictures into
 *      design-canvas/evidence/<slug>/built/<id>/ (`<page>.png`, `<page>-full.png`) in the same pass; today's screen it compares
 *      with is measured once per finished base and kept (`todayCacheDir` in craft-check.mjs). While it runs, this run is registered
 *      as reading the built files, so no other run's build rewrites them under it. Beside it, in a direction whose plan gives it a
 *      new look on a web app whose options are components, its pages and today's are read and judged as the round judges them
 *      (`worldLines`): a page that keeps today's visual world is a line to fix, saying what to write into the option file;
 *   4. the direction's own .js and .css files scanned for pictures and icons drawn in code (`drawnPictures`);
 *   5. when pictures were saved, `explore-map.mjs --beside <id>`, which sets each page beside its reference pictures;
 *   6. only on the run that would say LOOK PASS: the option check of this direction (`option-lint.mjs --direction`) and the full
 *      craft check with Impeccable's detector, side by side (one browser between them), and the font lines when step 0 left them
 *      here. What they find makes that run LOOK FAIL;
 *   7. a closing block: "== To fix (n)", numbered, only the broken things (the craft check's refusals, pictures drawn in code, the
 *      option check's problems, a failed build); "== The pictures: open every one", absolute paths; "== To judge by eye (nothing
 *      here is refused)", at most JUDGE_MAX lines, the heaviest first: the craft check's notes (Impeccable's findings on the run
 *      that would pass) and the direction stylesheet's values off its foundation (`foundationOf` in directions.mjs, when it
 *      exists); then the verdict:
 *        `LOOK FAIL (<id>: n line(s) to fix)`                                              exit 1, while anything is to fix;
 *        `LOOK AGAIN (<id>: open every picture above, fix what you see, and run this again)` exit 3, on the direction's first clean
 *            run, or when no built picture changed since its previous clean run;
 *        `LOOK PASS (<id>)`                                                                 exit 0;
 *        `LOOK UNCHECKED (<id>: ...)`                                                       exit 4, when a file from another host
 *            (a font, an icon) still did not load after the check was run once more: a tool fault, never a design fault.
 *      Before the pictures, the direction's fonts, icons and pictures from other hosts are downloaded into the project once
 *      (explore-assets.mjs), so the checks serve them from that copy; a check that still saw one cut (`cutLine` in
 *      outside-reads.mjs) is run once more, and that line is never a line to fix.
 *      So a pass needs two clean runs with a visible change between them (at least 0.1% of one picture's pixels, `visiblyChanged`),
 *      the second also clean under the option check and the full craft check. The record of the last clean run per direction (its
 *      built pictures' hashes, and a copy of them) is design-canvas/rounds/<slug>/look-<id>.json and look-<id>/; a run that fails
 *      the checks of step 6 records nothing, so the next clean run checks again. Wrong arguments exit 2.
 *
 * Each step is stopped after 240 s. The app's address is the canvas settings' `appUrl`, as craft-check reads it.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { recordLookPass } from "./design-skill-guard.mjs";
import { spawn } from "node:child_process";
import { inflateSync } from "node:zlib";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { lookNameOf, readDirections } from "./directions.mjs";
import { clockLine, readBaseReady } from "./explore-go.mjs";
/* Loaded first, so every check this run starts shares one run of outside reads (`CANVAS_OUTSIDE_RUN`). */
import { cutAddresses, isOutsideFaultLine, RUN_ENV, runId, saveParts } from "./outside-reads.mjs";

const TOOL_DIR = path.dirname(fileURLToPath(import.meta.url));

/**
 * The page addresses one direction's whole-page options stand at (`export const page = "<address>"`, or `true` for the page of the
 * question's `today`), and which of them are pages designed from nothing (a question with no `today`). Read from the option
 * files' text, without running them.
 */
export function directionPages({ canvasDir, slug, id }) {
  const addresses = [];
  const newPages = [];
  let map = null;
  try {
    map = JSON.parse(readFileSync(path.join(canvasDir, "project", "explore", slug, "map.json"), "utf8"));
  } catch {
    return { addresses, newPages };
  }
  for (const question of map?.questions ?? []) {
    const dir = path.join(canvasDir, "project", "explore", slug, String(question?.id ?? ""));
    let file = null;
    try {
      file = readdirSync(dir).find((name) => name.startsWith(`${id}.`));
    } catch {
      continue;
    }
    if (!file) continue;
    const text = readFileSync(path.join(dir, file), "utf8");
    const named = /export\s+const\s+page\s*=\s*(["'`])([^"'`]+)\1/.exec(text);
    const address = named ? named[2] : /export\s+const\s+page\s*=\s*true\b/.test(text) ? (question.today?.route ?? "").split("?")[0] : "";
    if (!address || address === "/") continue;
    addresses.push(address);
    if (!question.today) newPages.push(address);
  }
  return { addresses, newPages };
}
/** How long the first run waits for the shared base, and how often it says it is still waiting, in ms. */
export const WAIT_MS = 6 * 60_000;
export const SAY_MS = 30_000;
const POLL_MS = 2_000;
/** The cap on each step, in ms. */
export const STEP_MS = 240_000;
/** A build lock whose holder is gone or has not renewed it for this long is taken over, in ms. */
export const LOCK_STALE_MS = 120_000;
/** How often a holder renews its lock, in ms. */
const LOCK_RENEW_MS = 10_000;
/** A run still registered as reading after this long (its two checks are capped at STEP_MS) is gone, in ms. */
export const READER_STALE_MS = STEP_MS + 60_000;
/** The lines under "To judge by eye", at most. */
export const JUDGE_MAX = 14;
/** The verdict that asks for a second look, and its exit code. */
export const AGAIN_CODE = 3;

/** A child command run to its end: `{ code, stdout, stderr }`. */
export function runCommand(command, args, { cwd, shell = false, capMs = STEP_MS, env = process.env } = {}) {
  return new Promise((done) => {
    const child = spawn(command, args, { cwd, shell, env, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      done(result);
    };
    /* A step that never returns must not hold the builder: it is stopped and said so. */
    const timer = setTimeout(() => {
      try {
        child.kill("SIGKILL");
      } catch {
        /* Already gone. */
      }
      finish({ code: 124, stdout, stderr: `${stderr}the step did not finish within ${Math.round(capMs / 1000)} seconds and was stopped\n` });
    }, capMs);
    child.stdout.on("data", (chunk) => (stdout += chunk));
    child.stderr.on("data", (chunk) => (stderr += chunk));
    child.on("error", (error) => finish({ code: 127, stdout, stderr: `${stderr}${String(error?.message ?? error)}\n` }));
    child.on("close", (code, signal) => finish({ code: code ?? (signal ? 128 : 1), stdout, stderr }));
  });
}

const linesOf = (text) => String(text ?? "").split("\n").map((one) => one.trimEnd()).filter((one) => one.trim());
const NOTE = /^(.+?): note: (.*)$/;

/**
 * The lines of a check's output that say a file from another host did not load in time (`cutLine` in outside-reads.mjs): a fault
 * of the network or the tools, never of the design.
 */
export const outsideFaultLines = (result) => (result ? [...linesOf(result.stdout), ...linesOf(result.stderr)].filter(isOutsideFaultLine) : []);

/** The verdict of a run whose pictures were taken while a file from another host was missing, even after one retry, and its exit code. */
export const UNCHECKED_CODE = 4;
export const uncheckedLine = (id) =>
  `LOOK UNCHECKED (${id}: a file from another host did not load, so fonts or icons may be missing from the pictures; this is not the design's fault: run this again)`;

/** The lines to fix in craft-check's output: every refusal and every page it could not open; never a note or its verdict. */
export function craftFixLines({ code, stdout, stderr }) {
  const fix = linesOf(stdout).filter((one) => !/^CRAFT (?:PASS|FAIL)\b/.test(one) && !NOTE.test(one) && !isOutsideFaultLine(one));
  if (code !== 0 && code !== 1) fix.push(...linesOf(stderr).map((one) => one.replace(/^craft-check: /, "")));
  else if (code === 1 && fix.length === 0) fix.push(...(linesOf(stderr).length ? linesOf(stderr) : ["the craft check failed without naming a line: run it alone to see why"]));
  return fix.map((one) => `craft: ${one}`);
}

/** The lines to fix in the option check's output: its listed problems, or its one line when it stopped before listing any. */
export function lintFixLines({ code, stderr }) {
  if (code === 0) return [];
  const listed = linesOf(stderr).filter((one) => /^\s+- /.test(one)).map((one) => one.replace(/^\s+- /, ""));
  const said = listed.length ? listed : linesOf(stderr).filter((one) => !/^option-lint: \d+ problem\(s\):$/.test(one)).map((one) => one.replace(/^option-lint: /, ""));
  return (said.length ? said : ["the option check failed without naming a line: run it alone to see why"]).map((one) => `option check: ${one}`);
}

/**
 * The craft check's notes as lines to judge by eye: `[{ weight, line }]`, `line` as `<screen>: <note>`. The weight is how many
 * elements a grouped line counts (its leading number, the count in "and n more", the places of an Impeccable finding), else 1.
 */
export function craftJudgeLines({ stdout }) {
  return linesOf(stdout)
    .map((one) => NOTE.exec(one))
    .filter(Boolean)
    .map(([, screen, note]) => {
      const lead = /^(\d+) /.exec(note) ?? /^and (\d+) more\b/.exec(note) ?? /\((\d+) places: /.exec(note);
      let weight = lead ? Number(lead[1]) : 1;
      if (!lead && /^Impeccable: /.test(note)) weight = (/\(([^()]*)\)$/.exec(note)?.[1] ?? "").split(", ").filter(Boolean).length || 1;
      return { weight, line: `${screen}: ${note}` };
    });
}

/** The pictures a run saved: `<page>.png` and `<page>-full.png` in the direction's folder, written at or after `since` (ms). */
export function savedPictures(dir, since) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => /\.png$/i.test(name) && !name.startsWith("beside-"))
    .map((name) => path.join(dir, name))
    .filter((file) => statSync(file).mtimeMs >= since - 1000)
    .sort();
}

/** Each picture's content hash, by file name. */
export function pictureHashes(files) {
  const out = {};
  for (const file of files) {
    try {
      out[path.basename(file)] = createHash("sha1").update(readFileSync(file)).digest("hex");
    } catch {
      /* Gone since it was listed: not part of the record. */
    }
  }
  return out;
}

/** The built pictures, then the beside pictures, grouped by page: `<page>.png`, `<page>-full.png`, `beside-<page>.jpg`. */
export function picturesInOrder(saved, beside) {
  const pageOf = (file) => path.basename(file).replace(/^beside-/, "").replace(/(?:-full)?\.(?:png|jpe?g|webp)$/i, "");
  const pages = [...new Set([...saved, ...beside].map(pageOf))];
  const rank = (file) => (path.basename(file).startsWith("beside-") ? 2 : /-full\./.test(path.basename(file)) ? 1 : 0);
  return pages.flatMap((page) => [...saved, ...beside].filter((file) => pageOf(file) === page).sort((a, b) => rank(a) - rank(b)));
}

/* ------------------------------------------------------------------ values off the direction's foundation */

const SIZE_PROPS = /^font-size$/;
const SPACING_PROPS = /^(?:margin|padding)(?:-(?:top|right|bottom|left|inline|block|inline-start|inline-end|block-start|block-end))?$|^(?:row-|column-)?gap$/;
const RADIUS_PROPS = /^border(?:-(?:top|bottom|start|end)-(?:left|right|start|end))?-radius$/;

const hexKey = (hex) => {
  const raw = hex.replace(/^#/, "").toLowerCase();
  return `#${raw.length === 3 || raw.length === 4 ? [...raw].map((c) => c + c).join("") : raw}`;
};
const numbers = (list) => new Set((Array.isArray(list) ? list : [list]).map(Number).filter(Number.isFinite));

/**
 * The px values and hex colors of a direction's stylesheets that are not on its foundation (`{ sizes, spacing, radius, colors,
 * margin }`), one line per kind: `[{ weight, line }]`, the weight the number of distinct values off it. A declaration written
 * with `var(--...)` is on the foundation by construction and is not read; 0 is on every scale.
 */
export function offFoundation(cssTexts, foundation) {
  if (!foundation || typeof foundation !== "object") return [];
  const allowed = {
    size: numbers(foundation.sizes ?? []),
    spacing: new Set([...numbers(foundation.spacing ?? []), ...numbers(foundation.margin ?? [])]),
    radius: numbers(foundation.radius ?? []),
  };
  const colors = new Set((Array.isArray(foundation.colors) ? foundation.colors : []).filter((one) => typeof one === "string" && /^#[0-9a-f]{3,8}$/i.test(one.trim())).map((one) => hexKey(one.trim())));
  const off = { size: new Set(), spacing: new Set(), radius: new Set(), color: new Set() };
  for (const text of cssTexts) {
    const css = String(text).replace(/\/\*[\s\S]*?\*\//g, "");
    for (const [, rawProp, value] of css.matchAll(/([-a-zA-Z]+)\s*:\s*([^;{}]+)/g)) {
      if (/var\(/.test(value)) continue;
      const prop = rawProp.toLowerCase();
      const kind = SIZE_PROPS.test(prop) ? "size" : SPACING_PROPS.test(prop) ? "spacing" : RADIUS_PROPS.test(prop) ? "radius" : null;
      if (kind && allowed[kind].size)
        for (const [, n] of value.matchAll(/(-?\d*\.?\d+)px\b/g)) {
          const v = Math.abs(Number(n));
          if (v !== 0 && !allowed[kind].has(v)) off[kind].add(v);
        }
      if (colors.size) for (const [hex] of value.matchAll(/#[0-9a-fA-F]{3,8}\b/g)) if ([3, 4, 6, 8].includes(hex.length - 1) && !colors.has(hexKey(hex))) off.color.add(hexKey(hex));
    }
  }
  const names = { size: "font sizes", spacing: "spacing values", radius: "corner radii", color: "colors" };
  const lines = [];
  for (const kind of ["size", "spacing", "radius", "color"]) {
    const list = [...off[kind]].sort((a, b) => (typeof a === "number" ? a - b : String(a).localeCompare(String(b))));
    if (!list.length) continue;
    const shown = list.slice(0, 5).map((one) => (typeof one === "number" ? `${one}px` : one));
    lines.push({ weight: list.length, line: `${list.length} ${names[kind]} off the foundation: ${shown.join(", ")}${list.length > 5 ? ", ..." : ""}` });
  }
  return lines;
}

/**
 * The direction's own stylesheets: the .css files its option files and the base notes name for it (beside.mjs `directionFiles`),
 * and for a plain app `src/looks/<look>.css`. With `scripts`, its .js files the same way too.
 */
export async function directionSheets({ root, canvasDir, slug, id, scripts = false }) {
  const exploreDir = path.join(canvasDir, "project", "explore", slug);
  const optionFiles = [];
  for (const question of existsSync(exploreDir) ? readdirSync(exploreDir) : []) {
    const dir = path.join(exploreDir, question);
    if (!statSync(dir).isDirectory()) continue;
    for (const name of readdirSync(dir)) if (name.startsWith(`${id}.`)) optionFiles.push(path.join(dir, name));
  }
  const { directionFiles } = await import("./beside.mjs");
  const own = scripts ? /\.(?:css|js|mjs|cjs)$/ : /\.css$/;
  const files = new Set(directionFiles({ root, canvasDir, slug, id, optionFiles }).filter((file) => own.test(file)));
  const look = optionFiles.map((file) => /export\s+const\s+look\s*=\s*["'`]([a-z0-9-]+)["'`]/.exec(readFileSync(file, "utf8"))?.[1]).find(Boolean) ?? id.replace(/^\d+-/, "");
  for (const ext of scripts ? ["css", "js"] : ["css"]) {
    const plain = path.join(root, "src", "looks", `${look}.${ext}`);
    if (existsSync(plain)) files.add(plain);
  }
  return [...files];
}

/** The lines off the foundation for one direction, or none when directions.mjs has no `foundationOf` or the direction no foundation. */
export async function foundationLines({ root, canvasDir, slug, id }) {
  try {
    const mod = await import("./directions.mjs");
    if (typeof mod.foundationOf !== "function") return [];
    const entry = (readDirections(canvasDir, slug).directions ?? []).find((one) => one?.id === id);
    if (!entry) return [];
    const foundation = mod.foundationOf(entry);
    if (!foundation) return [];
    const sheets = await directionSheets({ root, canvasDir, slug, id });
    return offFoundation(sheets.map((file) => readFileSync(file, "utf8")), foundation);
  } catch {
    return [];
  }
}

/* ------------------------------------------------------------------ pictures drawn in code */

/** The line every drawn picture is refused with. */
export const DRAWN_WHY =
  "a picture or icon drawn in code: pictures and icons come only from the direction's named packs (an address of the pack, or its font classes); shapes computed from data, such as a chart's arcs and bars, are fine";
/** Literal path data this long or longer is a drawing; a shorter one is a tick or a chevron's worth, left alone. */
export const DRAWN_PATH_MIN = 40;
/** More literal shapes than this in one markup string is a drawing. */
export const DRAWN_SHAPES_MAX = 3;

/* Path data written out: a move, then path commands and numbers only (a variable or a concatenation breaks it). */
const LITERAL_PATH = /^\s*[Mm]\s*[-+]?(?:\d|\.\d)[\sMmLlHhVvCcSsQqTtAaZz\d.,+\-eE]*$/;

/** The text with its comments blanked, line breaks kept, so a line number still points at the same line. */
function withoutComments(text) {
  const blank = (hit) => hit.replace(/[^\n]/g, " ");
  return String(text)
    .replace(/\/\*[\s\S]*?\*\//g, blank)
    .replace(/(^|[\s;{}(),])\/\/[^\n]*/g, (hit, before) => before + blank(hit.slice(before.length)));
}

/** Every string literal of a text with the line it starts on; a template literal may span lines. */
function stringLiterals(code) {
  const out = [];
  for (const hit of code.matchAll(/(["'])((?:(?!\1)[^\\\n]|\\.)*)\1|`((?:[^`\\]|\\.)*)`/g)) {
    out.push({ text: hit[2] ?? hit[3] ?? "", line: code.slice(0, hit.index).split("\n").length });
  }
  return out;
}

/**
 * Pictures and icons a direction's own .js and .css files draw in code: literal path data of DRAWN_PATH_MIN characters or more
 * (a `d` attribute, or a string that reads as path data), a `data:image/svg+xml` picture, or more than DRAWN_SHAPES_MAX literal
 * `<path`, `<polygon` or `<ellipse` shapes in one markup string. Circles, rectangles and lines, paths built from numbers at run
 * time, pictures loaded from an address and icon font classes are not drawings. `files`: `[{ file, text }]`. Returns one line per
 * file and line: `<file>:<line> (<first 40 characters>): <why>`.
 */
export function drawnPictures(files, root = "") {
  const lines = [];
  for (const { file, text } of files) {
    const code = withoutComments(text);
    const rows = code.split("\n");
    const found = new Map();
    const note = (line, sample) => {
      if (!found.has(line)) found.set(line, String(sample).replace(/\s+/g, " ").trim().slice(0, 40));
    };
    for (const [at, row] of rows.entries()) {
      for (const hit of row.matchAll(/\bd\s*=\s*\\?(["'])([^"'\\\n]*)\\?\1/g)) if (hit[2].length >= DRAWN_PATH_MIN && LITERAL_PATH.test(hit[2])) note(at + 1, hit[2]);
      const svgData = /data:image\/svg\+xml/i.exec(row);
      if (svgData) note(at + 1, row.slice(svgData.index));
    }
    for (const one of stringLiterals(code)) {
      if (one.text.length >= DRAWN_PATH_MIN && LITERAL_PATH.test(one.text)) note(one.line, one.text);
      const shapes = one.text.match(/<(?:path|polygon|ellipse)\b/gi) ?? [];
      if (shapes.length > DRAWN_SHAPES_MAX) note(one.line, one.text.slice(one.text.search(/<(?:path|polygon|ellipse)\b/i)));
    }
    const where = root ? path.relative(root, file) || file : file;
    for (const [line, sample] of [...found].sort((a, b) => a[0] - b[0])) lines.push(`${where}:${line} (${sample}): ${DRAWN_WHY}`);
  }
  return lines;
}

/** The drawn pictures of one direction's own .js and .css files (`directionSheets` with its scripts). */
export async function drawnLines({ root, canvasDir, slug, id }) {
  try {
    const files = await directionSheets({ root, canvasDir, slug, id, scripts: true });
    return drawnPictures(files.map((file) => ({ file, text: readFileSync(file, "utf8") })), root);
  } catch {
    return [];
  }
}

/* ------------------------------------------------------------------ a new look that keeps today's visual world */

/** An option counts as the whole screen when this share of its page's words is inside its part, as the round reads it. */
export const WHOLE_SHARE = 0.75;

/** What a direction of a new look changes in its option file when its page keeps today's visual world, in the builder's terms. */
export const worldFix = ({ look = {}, lookName }) =>
  `Write the look into the option file now: load its font (${look.font ?? "the plan's font"}) from its copy saved in the project, one <link rel="stylesheet" href="/design-canvas-fonts/<family>/font.css"> per family (assets-check's FONT SAVED lines), set its own colors and containers on the option's outermost element under data-look="${lookName}" (there, the CSS variables the product's component library and stylesheets read for the font, page and container colors, text, accent, borders and corners), and draw every icon from its pack (${look.icons ?? "the plan's icon pack"}) with the pack's own React package or <PackIcon src="<the icon file's address>" /> from design-canvas/project/explore/pack-icons.`;

/** The pages of one direction and today's, read on the running app in a process of its own (visual-world.mjs `readFrames`). */
async function readInChild({ run, root, canvasDir, slug, id, input }) {
  const io = path.join(canvasDir, "rounds", slug, `look-world-${id}`);
  mkdirSync(io, { recursive: true });
  const [inFile, outFile] = [path.join(io, "in.json"), path.join(io, "out.json")];
  writeFileSync(inFile, JSON.stringify(input));
  rmSync(outFile, { force: true });
  const url = (name) => JSON.stringify(new URL(name, import.meta.url).href);
  /* The guards get the project's own lists first, as every capture's do (`loadSettings`); a guard that stops the reader ends that
     process, never this run. */
  const code =
    `import { readFileSync, writeFileSync } from "node:fs"; const [input, output] = process.argv.slice(-2); const args = JSON.parse(readFileSync(input, "utf8")); ` +
    `const { loadSettings } = await import(${url("./project-settings.mjs")}); loadSettings(args.canvasDir, "explore-look"); ` +
    `const { readFrames } = await import(${url("./visual-world.mjs")}); writeFileSync(output, JSON.stringify(await readFrames({ ...args, who: "explore-look" }))); process.exit(0);`;
  const ran = await run(process.execPath, ["--input-type=module", "-e", code, inFile, outFile], { cwd: root });
  try {
    return JSON.parse(readFileSync(outFile, "utf8"));
  } catch {
    return { problem: linesOf(ran.stderr).at(-1) ?? linesOf(ran.stdout).at(-1) ?? `exit ${ran.code}` };
  }
}

/**
 * The look check of a direction whose plan gives it a new look (`look.case` "new look" in directions.json), on a web app whose
 * options are components: each of its pages and today's page read on the running app and judged as the round judges them
 * (visual-world.mjs `judgeOptions`, its visual world only, `todayPart` for an option drawn in a part of the screen). A page that
 * keeps today's visual world is a line to fix, with what to change in the option file (`worldFix`). Today's reads are kept per
 * finished base beside the craft check's (`todayCacheDir`). A plain app's options are judged the same way by the option check,
 * and a device app's pages are not read in a browser. `frames()` gives the direction's frames (craft-check.mjs
 * `directionFrames`), `read(input)` the reads by frame id. Returns `{ fixes, notes, said }`: `said` one line per page, what it
 * shares with today.
 */
export async function worldLines({ root, canvasDir, slug, id, run = runCommand, settings = null, stack = undefined, frames = null, read = null, todayDir = undefined }) {
  const none = { fixes: [], notes: [], said: [] };
  const entry = (readDirections(canvasDir, slug).directions ?? []).find((one) => one?.id === id);
  if (entry?.look?.case !== "new look") return none;
  if (stack === undefined) stack = (await import("./stack.mjs")).platformOf(root);
  if (stack?.platform !== "web" || stack.stack?.kind === "plain") return none;
  settings ??= (await import("./project-settings.mjs")).readSettingsSafe(canvasDir).settings ?? {};
  const base = settings.appUrl;
  if (!base) return none;
  const { readMap } = await import("./explore-map.mjs");
  const map = readMap(canvasDir, slug).map;
  const { directionFrames, todayCacheDir, todayKey } = await import("./craft-check.mjs");
  const found = frames ? await frames() : await directionFrames({ root, canvasDir, slug, id });
  if (found.problem) return { ...none, notes: [`today's visual world was not compared: ${found.problem}`] };
  const cache = todayDir === undefined ? todayCacheDir(canvasDir, slug, readBaseReady(canvasDir, slug)) : todayDir;
  const pages = [];
  const wanted = [];
  for (const frame of found.frames ?? []) {
    const question = (map?.questions ?? []).find((one) => one?.id === frame.page);
    /* A page designed from nothing has no today to keep; a frame switched on by a look is a plain app's. */
    if (!question?.today?.route || !frame.mark) continue;
    const today = { id: `${frame.page}::today`, route: question.today.route, steps: question.today.steps ?? [], device: frame.device, viewport: frame.viewport, mark: null };
    const kept = cache ? path.join(cache, `${todayKey(base, today, today.route, settings)}.world.json`) : null;
    const page = { question, kept, today: kept ? readJson(kept) : null, option: { id: `${frame.page}::${id}`, route: frame.route, steps: frame.steps ?? [], device: frame.device, viewport: frame.viewport, mark: frame.mark } };
    if (!page.today) wanted.push(today);
    wanted.push(page.option);
    pages.push(page);
  }
  if (!pages.length) return none;
  const input = { base, frames: wanted, settings, root, canvasDir, slug };
  const reads = read ? await read(input) : await readInChild({ run, root, canvasDir, slug, id, input });
  if (reads?.problem) return { ...none, notes: [`today's visual world was not compared: the pages could not be read: ${reads.problem}`] };
  const { judgeOptions, todayPart } = await import("./visual-world.mjs");
  const rel = (file) => path.relative(root, file);
  const lookName = lookNameOf(entry);
  const out = { fixes: [], notes: [], said: [] };
  for (const page of pages) {
    const screen = page.question.surface || page.question.id;
    if (!page.today) {
      const fresh = reads?.[`${page.question.id}::today`];
      if (fresh && !fresh.problem && !fresh.loading && page.kept) {
        mkdirSync(path.dirname(page.kept), { recursive: true });
        writeFileSync(page.kept, JSON.stringify(fresh));
      }
      page.today = fresh ?? { problem: "no page" };
    }
    const option = reads?.[page.option.id] ?? { problem: "no page" };
    const unread = page.today.problem ? `today's screen could not be read: ${page.today.problem}` : option.problem ? `its page could not be read: ${option.problem}` : page.today.loading || option.loading ? "a page was read while it still said it was loading" : null;
    if (unread) {
      out.notes.push(`${screen}: today's visual world was not compared, ${unread}`);
      continue;
    }
    const dir = path.join(canvasDir, "project", "explore", slug, page.question.id);
    const own = existsSync(dir) ? readdirSync(dir).find((name) => name.startsWith(`${id}.`)) : null;
    const whole = option.blocks.filter((block) => block.region).length / Math.max(1, option.blocks.length) >= WHOLE_SHARE;
    const judged = await judgeOptions({
      screen,
      kind: "new design",
      whole,
      today: { blocks: whole ? page.today.blocks : todayPart(page.today, option), read: page.today },
      options: [{ n: Number(/^\d+/.exec(id)?.[0] ?? 0), label: entry.label || id, file: own ? path.join(dir, own) : null, blocks: option.blocks.filter((block) => whole || block.region), read: option }],
      rel,
      only: "world",
    });
    for (const one of judged.scores) out.said.push(`${screen} against today's screen: ${one.same?.length ? `shares ${one.same.join(", ")}` : "shares nothing of its visual world"}`);
    out.fixes.push(...judged.problems.map((line) => `${line} ${worldFix({ look: entry.look, lookName })}`));
  }
  return out;
}

/* ------------------------------------------------------------------ the shared build lock */

const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error?.code === "EPERM";
  }
};
const readJson = (file) => {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
};
const tag = () => `${process.pid}-${Math.random().toString(36).slice(2, 10)}`;

/** A fingerprint of every file under the watched folders (path, size, time written), or null with nothing to watch. */
export function sourcePrint(root, watch) {
  const folders = (Array.isArray(watch) ? watch : []).filter((one) => typeof one === "string" && one.trim());
  if (!folders.length) return null;
  const hash = createHash("sha1");
  const walk = (dir) => {
    let names = [];
    try {
      names = readdirSync(dir).sort();
    } catch {
      return;
    }
    for (const name of names) {
      if (name === "node_modules" || name === ".git") continue;
      const file = path.join(dir, name);
      let stat;
      try {
        stat = statSync(file);
      } catch {
        continue;
      }
      if (stat.isDirectory()) walk(file);
      else hash.update(`${path.relative(root, file)}\0${stat.size}\0${stat.mtimeMs}\n`);
    }
  };
  for (const folder of folders) walk(path.resolve(root, folder));
  return hash.digest("hex");
}

/**
 * The build lock every run in a project shares, under design-canvas/rounds/:
 *   - `build-lock/` (made whole by renaming a filled folder into place, so it never exists without its holder's pid and time):
 *     one run at a time decides on the build and runs it; a lock whose pid is gone or that was not renewed for LOCK_STALE_MS is
 *     taken over; the holder renews it every LOCK_RENEW_MS;
 *   - `build-readers/<pid>-<tag>.json`: the runs still measuring what the last build wrote; a build waits until there are none, so
 *     no file is rewritten under a running check. A run registers while it holds the lock, so a build never starts between;
 *   - `build-state.json`: the command and input fingerprint of the last good build, so a build with nothing new to read is skipped.
 */
export function buildGate(canvasDir, { root, watch = null, staleMs = LOCK_STALE_MS, readerStaleMs = READER_STALE_MS, pollMs = 500, now = () => Date.now() } = {}) {
  const rounds = path.join(canvasDir, "rounds");
  const lockDir = path.join(rounds, "build-lock");
  const readersDir = path.join(rounds, "build-readers");
  const stateFile = path.join(rounds, "build-state.json");
  const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
  const staleHolder = (owner) => !owner || now() - Number(owner.at) > staleMs || (!owner.unread && (!Number.isInteger(owner.pid) || !alive(owner.pid)));
  const writeOwner = (dir, me) => writeFileSync(path.join(dir, "owner.json"), JSON.stringify({ pid: process.pid, tag: me, at: now() }));
  const ownerNow = () => {
    const owner = readJson(path.join(lockDir, "owner.json"));
    if (owner) return owner;
    /* A folder whose holder file cannot be read at this instant is judged by its age alone. */
    try {
      return { pid: null, at: statSync(lockDir).mtimeMs, unread: true };
    } catch {
      return null;
    }
  };
  const cleanups = new Set();
  const onExit = () => {
    for (const one of cleanups) one();
  };
  process.once("exit", onExit);
  for (const signal of ["SIGINT", "SIGTERM"])
    process.once(signal, () => {
      onExit();
      process.exit(128 + (signal === "SIGINT" ? 2 : 15));
    });

  return {
    /** Takes the lock, waiting for another run's build with one line said; returns the release. */
    async lock({ say }) {
      mkdirSync(rounds, { recursive: true });
      const me = tag();
      let said = false;
      for (;;) {
        const fresh = path.join(rounds, `build-lock.${me}`);
        mkdirSync(fresh, { recursive: true });
        writeOwner(fresh, me);
        try {
          renameSync(fresh, lockDir);
          break;
        } catch {
          rmSync(fresh, { recursive: true, force: true });
        }
        const owner = ownerNow();
        if (!owner) continue;
        if (staleHolder(owner)) {
          /* Taken over: moved aside whole, so two runs taking over at once cannot both win. */
          const aside = path.join(rounds, `build-lock.stale.${me}`);
          try {
            renameSync(lockDir, aside);
            const moved = readJson(path.join(aside, "owner.json"));
            if (moved && moved.tag !== owner.tag && !staleHolder(moved)) renameSync(aside, lockDir);
          } catch {
            /* Another run moved it first. */
          }
          rmSync(aside, { recursive: true, force: true });
          continue;
        }
        if (!said) {
          said = true;
          say(`waiting for another run's build in this project${owner.pid ? ` (pid ${owner.pid})` : ""}`);
        }
        await sleep(pollMs);
      }
      const renew = setInterval(() => {
        try {
          if (readJson(path.join(lockDir, "owner.json"))?.tag === me) {
            const next = path.join(lockDir, `owner.${me}.json`);
            writeFileSync(next, JSON.stringify({ pid: process.pid, tag: me, at: now() }));
            renameSync(next, path.join(lockDir, "owner.json"));
          }
        } catch {
          /* Renewed on the next beat. */
        }
      }, LOCK_RENEW_MS);
      renew.unref?.();
      const release = () => {
        clearInterval(renew);
        cleanups.delete(release);
        if (readJson(path.join(lockDir, "owner.json"))?.tag === me) rmSync(lockDir, { recursive: true, force: true });
      };
      cleanups.add(release);
      return release;
    },
    /** Waits until no other run is still measuring the last build's files, with one line said. */
    async waitReaders({ say }) {
      let said = false;
      for (;;) {
        const live = [];
        for (const name of existsSync(readersDir) ? readdirSync(readersDir) : []) {
          const file = path.join(readersDir, name);
          const one = readJson(file);
          if (!one || !alive(one.pid) || now() - Number(one.at) > readerStaleMs) rmSync(file, { force: true });
          else live.push(one);
        }
        if (!live.length) return;
        if (!said) {
          said = true;
          say(`waiting for ${live.length} other run(s) still measuring the last build before building again`);
        }
        await sleep(pollMs);
      }
    },
    /** Registers this run as reading the built files; returns the call that ends it. */
    read() {
      mkdirSync(readersDir, { recursive: true });
      const file = path.join(readersDir, `${tag()}.json`);
      writeFileSync(file, JSON.stringify({ pid: process.pid, at: now() }));
      const leave = () => {
        cleanups.delete(leave);
        rmSync(file, { force: true });
      };
      cleanups.add(leave);
      return leave;
    },
    print: () => sourcePrint(root, watch),
    lastPrint: (build) => {
      const state = readJson(stateFile);
      return state?.build === build ? (state.print ?? null) : null;
    },
    remember: (build, print) => {
      mkdirSync(rounds, { recursive: true });
      const next = `${stateFile}.${tag()}`;
      writeFileSync(next, JSON.stringify({ build, print, at: now() }));
      renameSync(next, stateFile);
    },
  };
}

/* ------------------------------------------------------------------ the record of clean runs */

/**
 * The record of a direction's last clean run: `look-<id>.json` (`{ hashes: { <picture>: <sha1> }, at }`) and a copy of its built
 * pictures in `look-<id>/`, which the next clean run is compared with.
 */
export const lookRecordFile = (canvasDir, slug, id) => path.join(canvasDir, "rounds", slug, `look-${id}.json`);
/** A direction's last look verdict (`{ at, verdict }`, verdict pass, fail, again or unchecked). */
export const lastLookFile = (canvasDir, slug, id) => path.join(canvasDir, "rounds", slug, `look-${id}.last.json`);

function fileRecord(file) {
  const dir = file.replace(/\.json$/, "");
  return {
    read: () => readJson(file),
    /** The copy of a picture of the last clean run, by its name, or null. */
    copy: (name) => (existsSync(path.join(dir, name)) ? path.join(dir, name) : null),
    write: (value, files = []) => {
      mkdirSync(path.dirname(file), { recursive: true });
      rmSync(dir, { recursive: true, force: true });
      mkdirSync(dir, { recursive: true });
      for (const one of files) writeFileSync(path.join(dir, path.basename(one)), readFileSync(one));
      const next = `${file}.${tag()}`;
      writeFileSync(next, JSON.stringify(value, null, 2));
      renameSync(next, file);
    },
  };
}

/** Whether two sets of picture hashes differ in any picture. */
export const picturesChanged = (before, after) => {
  const names = new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})]);
  return [...names].some((name) => before?.[name] !== after?.[name]);
};

/**
 * A PNG's pixels as `{ w, h, channels, data }` (8 bits per channel, truecolor with or without alpha, not interlaced, as the
 * browser saves them), or null for any other kind.
 */
export function decodePng(bytes) {
  if (bytes.length < 33 || bytes.readUInt32BE(0) !== 0x89504e47) return null;
  let at = 8;
  let w = 0;
  let h = 0;
  let channels = 0;
  const parts = [];
  while (at + 8 <= bytes.length) {
    const size = bytes.readUInt32BE(at);
    const type = bytes.toString("latin1", at + 4, at + 8);
    const body = bytes.subarray(at + 8, at + 8 + size);
    if (type === "IHDR") {
      w = body.readUInt32BE(0);
      h = body.readUInt32BE(4);
      const [depth, color, , , interlace] = body.subarray(8, 13);
      channels = color === 6 ? 4 : color === 2 ? 3 : 0;
      if (depth !== 8 || !channels || interlace !== 0) return null;
    } else if (type === "IDAT") parts.push(body);
    else if (type === "IEND") break;
    at += 12 + size;
  }
  if (!w || !h || !channels) return null;
  const raw = inflateSync(Buffer.concat(parts));
  const stride = w * channels;
  const data = Buffer.alloc(stride * h);
  for (let y = 0; y < h; y += 1) {
    const filter = raw[y * (stride + 1)];
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let x = 0; x < stride; x += 1) {
      const left = x >= channels ? data[y * stride + x - channels] : 0;
      const up = y > 0 ? data[(y - 1) * stride + x] : 0;
      const corner = y > 0 && x >= channels ? data[(y - 1) * stride + x - channels] : 0;
      let value = line[x];
      if (filter === 1) value += left;
      else if (filter === 2) value += up;
      else if (filter === 3) value += (left + up) >> 1;
      else if (filter === 4) {
        const p = left + up - corner;
        const [pa, pb, pc] = [Math.abs(p - left), Math.abs(p - up), Math.abs(p - corner)];
        value += pa <= pb && pa <= pc ? left : pb <= pc ? up : corner;
      }
      data[y * stride + x] = value & 0xff;
    }
  }
  return { w, h, channels, data };
}

/**
 * Whether a picture changed visibly from its copy: a different size, or at least CHANGED_SHARE of its pixels different. A sliver
 * that differs between two photographs of the same page (a transition caught at another frame) is not a change.
 */
export const CHANGED_SHARE = 0.001;
export function visiblyChanged(beforeFile, afterFile) {
  try {
    const [a, b] = [decodePng(readFileSync(beforeFile)), decodePng(readFileSync(afterFile))];
    if (!a || !b) return true;
    if (a.w !== b.w || a.h !== b.h) return true;
    let differ = 0;
    const need = Math.max(1, Math.ceil(a.w * a.h * CHANGED_SHARE));
    for (let k = 0; k < a.w * a.h; k += 1) {
      for (let c = 0; c < 3; c += 1)
        if (a.data[k * a.channels + c] !== b.data[k * b.channels + c]) {
          differ += 1;
          break;
        }
      if (differ >= need) return true;
    }
    return false;
  } catch {
    return true;
  }
}

/* ------------------------------------------------------------------ the run */

/**
 * The whole run. Everything outside is passed in, so the order and the verdict can be tested with stand-ins: `run(command, args,
 * opts)` runs a child to its end; `ready()` says whether the shared base is finished; `sleep(ms)`; `now()`; `say(line)` prints;
 * `gate` is the build lock (`buildGate`); `record` reads and writes the direction's last clean run; `hashes(files)` hashes
 * pictures; `compare(before, after)` says whether a picture changed visibly; `foundation()` gives the lines off the foundation;
 * `drawn()` the pictures drawn in the direction's code. Returns `{ code, fixes, pictures, judge, last }`.
 */
export async function lookRun({
  root,
  canvasDir,
  slug,
  id,
  build = null,
  watch = null,
  run = runCommand,
  ready = () => Boolean(readBaseReady(canvasDir, slug)),
  sleep = (ms) => new Promise((done) => setTimeout(done, ms)),
  now = () => Date.now(),
  say = (line) => console.log(line),
  waitMs = WAIT_MS,
  sayMs = SAY_MS,
  pictures = (dir, since) => savedPictures(dir, since),
  tool = (name) => path.join(TOOL_DIR, name),
  gate = null,
  record = fileRecord(lookRecordFile(canvasDir, slug, id)),
  hashes = pictureHashes,
  compare = visiblyChanged,
  foundation = () => foundationLines({ root, canvasDir, slug, id }),
  drawn = () => drawnLines({ root, canvasDir, slug, id }),
  world = () => worldLines({ root, canvasDir, slug, id }),
  passed = recordLookPass,
  onDevice = false,
  save = async () => {
    const { saveExploration } = await import("./explore-assets.mjs");
    return saveExploration({ root, canvasDir, slug, direction: id, sheets: directionSheets });
  },
  glyphs = async () => {
    const { glyphLines } = await import("./explore-assets.mjs");
    const { shownCharacters } = await import("./option-lint.mjs");
    return glyphLines({ root, canvasDir, slug, direction: id, sheets: directionSheets, chars: await shownCharacters(root, { slug }) });
  },
  saveCut = async () => {
    const store = path.join(canvasDir, "rounds", "_outside");
    return saveParts(cutAddresses(store, runId()), { root: store });
  },
  precheck = async () => {
    const { loadAdapter, readMap } = await import("./explore-map.mjs");
    const read = readMap(canvasDir, slug);
    if (read.error) return { lines: [], checked: 0, proven: 0, total: 0 };
    const { directionPrecheck } = await import("./option-lint.mjs");
    return directionPrecheck({ root, canvasDir, slug, id, map: read.map, adapter: await loadAdapter(root).catch(() => null) });
  },
}) {
  const fixes = [];
  /* Whether the save check proved every option file of the direction as it is now: its font lines are then left to the run that
     would pass, which checks every file again. */
  let glyphsAtSave = false;
  /* Files from another host that still did not load after one retry: the run is unchecked, not failed. */
  let outsideFault = [];
  /* A check run again once when a file from another host did not load in time: by then the project holds its copy. */
  const checkOnce = async (args) => {
    const first = await run(process.execPath, args, { cwd: root });
    const slow = outsideFaultLines(first);
    if (!slow.length) return first;
    say(`${slow[0]}: taken again from the project's copy (not the design's fault)`);
    /* What was cut is downloaded without the page's cutoff, then the check runs as a new run of outside reads, which reads the copy. */
    await saveCut().catch(() => null);
    const again = await run(process.execPath, args, { cwd: root, env: { ...process.env, [RUN_ENV]: `${runId()}-again-${Date.now().toString(36)}` } });
    outsideFault = outsideFaultLines(again);
    return again;
  };
  let shown = [];
  let judged = [];
  let saved = [];
  let foundationJudged = [];
  /* Whether this clean run's pictures changed visibly since the previous clean run, and the hashes to record. */
  const cleanState = () => {
    const current = hashes(saved);
    const before = record.read();
    /* A picture whose bytes differ is compared pixel by pixel with its copy: only a visible change counts. */
    const changed =
      !before?.hashes ||
      picturesChanged(before.hashes, current) &&
        (Object.keys(before.hashes).sort().join() !== Object.keys(current).sort().join() ||
          saved.some((file) => {
            const name = path.basename(file);
            if (before.hashes[name] === current[name]) return false;
            const copy = record.copy?.(name);
            return !copy || compare(copy, file);
          }));
    return { current, again: !before?.hashes || !changed, changed };
  };
  const close = async ({ measured = false } = {}) => {
    let state = null;
    if (measured && !fixes.length && !outsideFault.length) {
      state = cleanState();
      /* The run that would pass: the option check and the full craft check (with Impeccable's detector) run only here, side by
         side, since a look before it is for the pictures. What they find makes this run LOOK FAIL; nothing is recorded, so the
         next clean run checks again. */
      if (!state.again) {
        say(onDevice ? "== checks of the run that would pass: the option check (the craft check measures in a web browser only)" : "== checks of the run that would pass: the option check and the full craft check");
        const leaveAgain = gate?.read?.() ?? null;
        let full = null;
        let lint;
        try {
          [full, lint] = await Promise.all([
            onDevice ? null : checkOnce([tool("craft-check.mjs"), "--canvas", slug, "--project", root, "--direction", id, "--quality"]),
            run(process.execPath, [tool("option-lint.mjs"), "--canvas", slug, "--project", root, "--direction", id], { cwd: root }),
          ]);
        } finally {
          leaveAgain?.();
        }
        if (full) {
          say("== craft check, with Impeccable's detector");
          for (const one of [...linesOf(full.stdout).filter((line) => !NOTE.test(line)), ...linesOf(full.stderr)]) say(one);
        }
        say("== option check");
        for (const one of [...linesOf(lint.stdout), ...linesOf(lint.stderr)]) say(one);
        fixes.push(...(full ? craftFixLines(full) : []), ...lintFixLines(lint));
        if (glyphsAtSave) fixes.push(...(await glyphs().catch(() => [])).map((one) => `font: ${one}`));
        const fullNotes = full ? craftJudgeLines(full) : [];
        if (!full || full.code === 0 || full.code === 1) judged = [...fullNotes, ...foundationJudged];
      }
    }
    say("");
    say(`== To fix (${fixes.length})`);
    fixes.forEach((one, at) => say(`${at + 1}. ${one}`));
    say("== The pictures: open every one");
    if (shown.length) for (const one of shown) say(one);
    else say("(none were saved this run)");
    const heaviest = judged.map((one, at) => ({ ...one, at })).sort((a, b) => b.weight - a.weight || a.at - b.at);
    const listed = heaviest.length > JUDGE_MAX ? heaviest.slice(0, JUDGE_MAX - 1) : heaviest;
    say("== To judge by eye (nothing here is refused)");
    for (const one of listed) say(one.line);
    if (heaviest.length > listed.length) say(`and ${heaviest.length - listed.length} lighter line(s) of the same kinds`);
    if (!heaviest.length) say("(nothing measured stands out: judge the pictures)");
    let code;
    let last;
    if (outsideFault.length) {
      for (const one of outsideFault) say(`tool: ${one}`);
      code = UNCHECKED_CODE;
      last = uncheckedLine(id);
    } else if (fixes.length) {
      code = 1;
      last = `LOOK FAIL (${id}: ${fixes.length} line(s) to fix)`;
    } else {
      /* A pass needs a second clean run whose pictures changed since the previous clean run: the pictures were looked at and acted on. */
      state ??= cleanState();
      if (Object.keys(state.current).length && state.changed) record.write({ hashes: state.current, at: new Date().toISOString() }, saved);
      code = state.again ? AGAIN_CODE : 0;
      last = state.again ? `LOOK AGAIN (${id}: open every picture above, fix what you see, and run this again)` : `LOOK PASS (${id})`;
    }
    const clock = clockLine({ canvasDir, slug });
    if (clock) say(clock);
    /* The first pass ends the builder's work for this round: its files are closed until the reviewer's comments reopen them. */
    if (code === 0) {
      passed({ canvasDir, slug, id });
      say(`${id} is done for this round: report back now in a few lines and change nothing more; its files are closed until the reviewer's comments reopen them.`);
    }
    say(last);
    return { code, fixes, pictures: shown, judge: judged.map((one) => one.line), last };
  };

  /* 0. The save check, before anything is built or photographed: a page still holding its starter, or an option file that fails
     the save check, ends the run here in about a second. A file the save check proved as it is now is not read again. A device
     app's options are checked by its own platform's check, on the run that would pass, as before. */
  {
    const pre = onDevice ? null : await precheck().catch(() => null);
    if (pre?.lines?.length) {
      say(`== the save check (${pre.lines.length} line(s); nothing was built or photographed)`);
      fixes.push(...pre.lines.map((one) => `save: ${one}`));
      return close();
    }
    glyphsAtSave = Boolean(pre && pre.total > 0 && pre.proven + pre.checked === pre.total);
  }

  /* 1. The shared base. */
  const started = now();
  if (!ready()) {
    say("the shared base is still being finished: waiting for it");
    let saidAt = started;
    while (!ready()) {
      if (now() - started >= waitMs) {
        fixes.push(
          `the shared base was not marked finished within ${Math.round(waitMs / 60_000)} minutes: nothing can be measured on it yet. Run this command again in a few minutes; if it still waits, say so in your report`,
        );
        return close();
      }
      await sleep(POLL_MS);
      if (now() - saidAt >= sayMs) {
        saidAt = now();
        say(`the shared base is still being finished (${Math.round((now() - started) / 1000)} s)`);
      }
    }
  }

  /* 2. The build, under the lock every run in the project shares. */
  let leave = null;
  if (build) {
    gate ??= buildGate(canvasDir, { root, watch });
    const release = await gate.lock({ say });
    try {
      const print = gate.print();
      if (print && print === gate.lastPrint(build)) say(`build: skipped, nothing it reads changed since the last build (${build})`);
      else {
        await gate.waitReaders({ say });
        say(`build: ${build}`);
        const built = await run(build, [], { cwd: root, shell: true });
        if (built.code !== 0) {
          gate.remember(build, null);
          for (const one of [...linesOf(built.stdout), ...linesOf(built.stderr)]) say(`  ${one}`);
          fixes.push(`the build failed (${build}, exit ${built.code}): its output is above; fix your files so it builds`);
          return close();
        }
        gate.remember(build, print);
      }
      leave = gate.read();
    } finally {
      release();
    }
  }
  const since = now();

  /* The direction's fonts, icons and pictures from other hosts, downloaded into the project once, before anything is photographed. */
  if (!onDevice) {
    const saved = await save().catch(() => "");
    if (saved) say(saved);
  }

  /* 3. The craft check with its pictures: one browser pass, Impeccable's detector left to the run that would pass. A device app's
     pages are photographed on the phone instead (look-device.mjs), with the option drawn; the web-only measurements are skipped. */
  const shots = path.join(canvasDir, "evidence", slug, "built", id);
  const common = ["--canvas", slug, "--project", root];
  let craft;
  /* A new look's pages against today's visual world, read beside the craft check in a browser of their own. */
  let worldRead = null;
  try {
    [craft, worldRead] = await Promise.all([
      onDevice
        ? run(process.execPath, [tool("look-device.mjs"), ...common, "--direction", id, "--shots", shots], { cwd: root })
        : checkOnce([tool("craft-check.mjs"), ...common, "--direction", id, "--shots", shots, "--no-detector", "--quality"]),
      onDevice ? null : world().catch((error) => ({ fixes: [], said: [], notes: [`today's visual world was not compared: ${String(error?.message ?? error).split("\n")[0]}`] })),
    ]);
  } finally {
    leave?.();
  }
  const craftNotes = craftJudgeLines(craft);
  say(onDevice ? "== the pages on the phone" : "== craft check");
  for (const one of [...linesOf(craft.stdout).filter((line) => !NOTE.test(line)), ...linesOf(craft.stderr)]) say(one);
  if (craftNotes.length) say(`(${craftNotes.length} note(s): the heaviest are under "To judge by eye" below)`);
  say(onDevice ? "(the option check runs on the run that would pass)" : "(the option check and Impeccable's detector run on the run that would pass)");
  if (worldRead && (worldRead.said.length || worldRead.notes.length || worldRead.fixes.length)) {
    say("== a new look against today's visual world");
    for (const one of [...worldRead.said, ...worldRead.notes]) say(one);
  }
  /* 4. Pictures and icons drawn in the direction's own code. */
  fixes.push(...craftFixLines(craft), ...(worldRead?.fixes ?? []).map((one) => `look: ${one}`), ...(await drawn()).map((one) => `drawn: ${one}`), ...(glyphsAtSave ? [] : (await glyphs().catch(() => [])).map((one) => `font: ${one}`)));
  foundationJudged = await foundation();
  judged = [...craftNotes, ...foundationJudged];

  /* 5. Each page beside its references, when the pictures were saved. */
  saved = pictures(shots, since);
  let beside = [];
  if (saved.length) {
    const ran = await run(process.execPath, [tool("explore-map.mjs"), ...common, "--beside", id], { cwd: root });
    say("== beside the references");
    /* The beside step's own closing advice is left out: the closing block below says what to do with the pictures. */
    for (const one of [...linesOf(ran.stdout), ...linesOf(ran.stderr)]) if (!/^Open each picture\b/.test(one)) say(one);
    beside = linesOf(ran.stdout).filter((one) => /^wrote /.test(one)).map((one) => path.resolve(root, one.slice("wrote ".length)));
    if (ran.code !== 0 && beside.length === 0) say("no beside picture could be made: the lines above say what is missing");
  } else say(`no pictures were saved into ${path.relative(root, shots)}/ this run, so nothing was set beside the references`);
  shown = picturesInOrder(saved.map((file) => path.resolve(root, file)), beside);
  return close({ measured: true });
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
    return at === -1 ? null : argv[at + 1];
  };
  const slug = argOf("canvas");
  const id = argOf("direction");
  if (!slug || !/^[a-z0-9][a-z0-9-]*$/.test(slug) || !id || !/^\d+-[a-z0-9-]+$/.test(id)) {
    console.error("explore-look: --canvas <slug> --direction <id> (the direction's option file name without the extension, such as 1-ledger) [--project <root>]");
    process.exit(2);
  }
  const { projectFrom } = await import("./project-root.mjs");
  const { root, canvasDir } = projectFrom();
  const directions = readDirections(canvasDir, slug);
  /* The build the directions name, else the one the canvas settings already hold for the app. */
  const { readSettingsSafe } = await import("./project-settings.mjs");
  const settings = readSettingsSafe(canvasDir).settings ?? {};
  const prepare = settings.prepare;
  const watch = Array.isArray(settings.prepareWatch) ? settings.prepareWatch : null;
  /* A component stack compiles its options through the option registry, which a builder working without the canvas's hook would
     leave behind its new files; and the slot's own file comes with the installer's second run, once a map exists. */
  {
    const { platformOf } = await import("./stack.mjs");
    const stack = platformOf(root);
    if (stack && !(stack.platform === "web" && stack.stack?.kind === "plain")) {
      const { loadAdapter, writeOptionRegistry } = await import("./explore-map.mjs");
      const adapter = await loadAdapter(root).catch(() => null);
      try {
        writeOptionRegistry(canvasDir, adapter?.option ? { option: adapter.option } : {});
      } catch {
        /* The round writes it again; the craft check below names an option it cannot open. */
      }
      if (stack.platform === "web" && ["next", "react"].includes(stack.stack?.kind) && !existsSync(path.join(canvasDir, "project", "canvas-slot.tsx")) && !existsSync(path.join(canvasDir, "project", "canvas-slot.ts"))) {
        console.log(`== To fix (1)\n1. design-canvas/project/canvas-slot.tsx is missing, so the slot's import does not resolve: run node ${path.join(TOOL_DIR, "..", "scripts", "install-canvas.mjs")} --target . in the project root, then run this again`);
        console.log(`LOOK FAIL (${id}: 1 line(s) to fix)`);
        process.exit(1);
      }
      /* A whole-page option opens under the address of its page; that route, and for a page designed from nothing the page's own
         local route, are written before the first look, not only by the round. Other directions' routes are kept. */
      if (stack.platform === "web" && stack.stack?.kind === "next") {
        const pages = directionPages({ canvasDir, slug, id });
        if (pages.addresses.length) {
          const { optionPages } = await import("./option-lint.mjs");
          const made = optionPages({ root, canvasDir, skillDir: path.join(TOOL_DIR, ".."), addresses: pages.addresses, newPages: pages.newPages, keep: true });
          for (const line of made.problems) console.log(`note: ${line}`);
        }
      }
    }
  }
  /* A device app (its canvas captures on a phone) is looked at on the phone; its own build runs there, only when stale. */
  let onDevice = false;
  {
    const { loadAdapter } = await import("./explore-map.mjs");
    const adapter = await loadAdapter(root).catch(() => null);
    onDevice = (adapter?.capabilities ?? {}).capture === "device";
  }
  const result = await lookRun({ root, canvasDir, slug, id, watch, onDevice, build: onDevice ? null : directions.build ?? (typeof prepare === "string" && prepare.trim() ? prepare : null) });
  /* The direction's last verdict, for the designer's wait (explore-map.mjs --wait-builders). */
  try {
    const verdict = { 0: "pass", 1: "fail", 3: "again", 4: "unchecked" }[result.code] ?? "fail";
    writeFileSync(lastLookFile(canvasDir, slug, id), `${JSON.stringify({ at: new Date().toISOString(), verdict })}\n`);
  } catch {}
  process.exit(result.code);
}
