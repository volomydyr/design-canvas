/**
 * design-canvas: what a phone's picture really shows, against what the app's tree says is on screen. A system surface outside the
 * app (a photo picker, a share sheet, a permission alert, iOS's "Open in" prompt) is drawn over the app and is in no tree the app
 * can read, so a frame whose tree still holds its claims can be a picture of something else. The picture's words are read with
 * macOS's text recognition (`ScreenWords.swift`, built once per Xcode into the canvas's cache folder) and compared with the tree.
 *
 *   screenWords(files, { env, cacheRoot })      -> { ok, pictures: Map(file -> { width, height, words } | { error }) } | { ok: false, why }
 *   coveredBy({ words, tree, claims, before })  -> null | { why, hidden: [line], prompt, appeared? }   pure, for the tests
 *
 * A picture is covered when most of the text the tree draws is missing from it (`hidden`: a sheet or picker over the app), or
 * when it prints one of iOS's own prompts that the tree does not hold (`prompt`: "Open in", a permission request), or, given the
 * words of the screen before a press that changed nothing in the tree (`before`), when new lines appear that the tree does not hold
 * (`appeared`: an alert the platform draws for the app, a share sheet).
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { isShowing, underLayers } from "../drivers/tree.mjs";
import { runCommand } from "./index.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const SCREEN_WORDS_SOURCE = path.join(HERE, "ScreenWords.swift");

/**
 * A surface outside the app hides the app's own text: when this share or more of the tree's drawn text is not in the picture, and
 * the tree has at least this many such lines, the picture is of something else.
 */
export const HIDDEN_SHARE = 0.6;
export const HIDDEN_LINES = 4;
/** New lines a picture must print, after a press that changed nothing in the tree, to count as a surface drawn over the app. */
export const APPEARED_LINES = 2;
/** How sure the recognizer must be of a word for it to count. */
const CONFIDENCE = 0.5;
/** The status bar's own words (a clock, a carrier, a signal): drawn by iOS on every screen, in no app's tree. */
const STATUS = /^(?:\d{1,2}[:.]\d{2}(?:\s?[ap]m)?|\d{1,3}%|lte|5g|4g|3g|wi-?fi|sos|carrier|no service)$/i;
/**
 * The words of iOS's own prompts and sheets that can come up over an app: a link's "Open in", a permission request, the photo
 * library's limited access. A picture that prints one of these, where the app's tree does not, is covered.
 */
const SYSTEM_PROMPTS = [
  /open in [“"'‘].+[”"'’]\s*\?/i,
  /would like to (access|send|use|find|connect|add)/i,
  /don.?t allow/i,
  /allow (once|while using|full access|access to all)/i,
  /select (more )?photos/i,
  /ask app not to track/i,
  /* The keyboard's first-use tip ("Speed up your typing by sliding your finger across the letters to compose a word"). */
  /speed up your typing by sliding/i,
];
/**
 * The iOS share sheet's own lines, read whole from the picture: "Save to Files" or "Edit Actions..." alone are the sheet's, and
 * three of the others together are (an app's own "Copy" or "More" is not enough).
 */
const SHARE_SHEET_ALONE = [/^save to files$/i, /^edit actions\W*$/i];
const SHARE_SHEET_LINES = [/^copy$/i, /^more$/i, /^reminders$/i, /^messages$/i, /^mail$/i, /^notes$/i, /^print$/i, /^add to reading list$/i, /^airdrop$/i, /^save image$/i];
const SHARE_SHEET_TOGETHER = 3;
/** The roles whose label is drawn as text (a text, a heading): an icon's label is never in the picture, so it says nothing. */
const DRAWN_TEXT = new Set(["text", "statictext", "heading", "label", undefined, null]);

/** A word as compared: lower case, letters and digits only, straight quotes and dashes gone. */
const token = (word) => String(word).toLowerCase().normalize("NFKD").replace(/[^\p{L}\p{N}]+/gu, "");

/** The words of a text, as tokens of three or more characters (shorter ones are too often a recognizer's guess). */
export const tokensOf = (text) =>
  String(text ?? "")
    .split(/\s+/)
    .filter((one) => !STATUS.test(one.replace(/[^\w:.%-]/g, "")))
    .map(token)
    .filter((one) => one.length >= 3 && !/^\d+$/.test(one));

/** A recognized word matches a tree word when equal, or when one is the start of the other (a label cut short with an ellipsis). */
const known = (word, tokens) => tokens.has(word) || (word.length >= 4 && [...tokens].some((one) => one.length >= 4 && (one.startsWith(word) || word.startsWith(one))));

/**
 * The tree's lines drawn as text and on the screen: what the picture should print when nothing covers the app. Only text on the
 * open surface (the app's own sheet hides the page under it), inside the screen (a list draws rows past its end), in a Latin
 * script (what the reader is asked to read).
 */
function drawnLines(tree, screen) {
  const inside = (box) => !screen || !box || (box.x >= -1 && box.y >= -1 && box.x + box.w <= screen.w + 1 && box.y + box.h <= screen.h + 1);
  return (tree?.nodes ?? [])
    .filter((node) => DRAWN_TEXT.has(node.role) && typeof node.label === "string" && (!node.box || isShowing(tree, node)) && inside(node.box))
    .map((node) => node.label)
    .filter((label) => tokensOf(label).length > 0 && /\p{Script=Latin}/u.test(label));
}

/**
 * Whether something outside the app may cover the picture: null when not, else `{ why, hidden, prompt }`. `words` are the
 * recognizer's (`{ text, confidence }`), `tree` the app's own, `claims` the frame's `expect` texts the tree holds, `screen` the
 * screen's size in the tree's units (points), so a line drawn past the screen's edge is not looked for.
 *
 * Two signs, each enough: most of the tree's drawn text is missing from the picture (a sheet or picker over the app), or the
 * picture prints one of iOS's own prompts the tree does not hold. Words the picture has and the tree lacks are not a sign by
 * themselves: text inside an image, a field's placeholder and other scripts read that way on a clean screen.
 */
export function coveredBy({ words, tree, claims = [], screen = null, before = null, still = false, scale = null }) {
  const sure = (words ?? []).filter((one) => (one.confidence ?? 1) >= CONFIDENCE);
  const inPicture = new Set(sure.flatMap((one) => tokensOf(one.text)));
  /* A press that changed nothing in the app's tree, after which the picture prints lines that neither the tree nor the screen
     before the press had: something the app's tree does not hold was drawn over it (an alert the platform draws for the app, a
     sheet, a picker). Text inside an image or a placeholder was already in the picture before the press, so it is no sign. */
  /* With no screen from before (`still`), the tree alone says what the app draws; text printed inside one of the app's own
     pictures (`tree.pictures`, boxes in points) is that picture's, never a surface over the app. */
  if (Array.isArray(before) || still) {
    const had = new Set([...(before ?? []).flatMap((one) => tokensOf(one.text)), ...(tree?.nodes ?? []).flatMap((node) => tokensOf(`${node.label ?? ""} ${node.value ?? ""} ${node.hint ?? ""}`))]);
    const inPictureOfApp = (one) => {
      const boxes = Array.isArray(tree?.pictures) ? tree.pictures : [];
      if (boxes.length === 0 || !Number.isFinite(one.x) || !Number.isFinite(one.y) || !(scale > 0)) return false;
      const x = (one.x + (one.w ?? 0) / 2) / scale;
      const y = (one.y + (one.h ?? 0) / 2) / scale;
      return boxes.some((box) => x >= box.x && x <= box.x + box.w && y >= box.y && y <= box.y + box.h);
    };
    /* A word cut short by the reader ("Retr" of "Retouch") is the app's own, as on the tree side (`known`). */
    const fresh = [...new Set(sure.filter((one) => !inPictureOfApp(one)).map((one) => one.text.trim()))].filter((text) => {
      /* A line the app cut short (an ellipsis, read as "‹", "…" or "...") ends in part of a word: that part is matched as a start. */
      const cut = /(\u2026|\.\.\.|[‹›<])$/.test(text);
      const want = tokensOf(text);
      if (cut && want.length > 0) {
        const last = want[want.length - 1];
        if (last.length >= 2 && [...had].some((one) => one.startsWith(last))) want.pop();
        if (want.length === 0) return false;
      }
      return want.length > 0 && want.filter((one) => !known(one, had)).length / want.length >= 0.75;
    });
    if (fresh.length >= APPEARED_LINES)
      return {
        why: `after a press that changed nothing in the app's tree, the picture shows words the app's tree does not hold (${fresh.slice(0, 3).map((one) => `"${one}"`).join(", ")}${fresh.length > 3 ? ", ..." : ""}): a surface the app's tree does not hold (a system alert, sheet or picker) covers it`,
        hidden: [],
        prompt: null,
        appeared: fresh,
      };
  }
  const missing = (text) => {
    const want = tokensOf(text);
    return want.length > 0 && want.filter((one) => known(one, inPicture)).length / want.length < 0.75;
  };
  const lines = [...new Set(drawnLines(tree, screen))];
  /* A line the app draws under its own soft edge (a blur, a fading tint: a `layer` node the tree marks `paint: "soft"`) is the
     app's design, softened on purpose, though the reader cannot read it: it is not hidden by anything outside the app. */
  const softLabels = new Set(underLayers(tree, "soft").map((node) => node.label));
  const hidden = lines.filter((label) => missing(label) && !softLabels.has(label));
  const treeText = (tree?.nodes ?? []).map((node) => `${node.label ?? ""} ${node.value ?? ""}`).join("\n");
  let prompt = sure.map((one) => one.text).find((text) => SYSTEM_PROMPTS.some((rule) => rule.test(text)) && !SYSTEM_PROMPTS.some((rule) => rule.test(treeText))) ?? null;
  /* The share sheet: its own lines that the app's tree does not hold. */
  if (!prompt) {
    const treeLines = new Set((tree?.nodes ?? []).map((node) => String(node.label ?? "").trim().toLowerCase()));
    const sheetLines = [...new Set(sure.map((one) => one.text.trim()))].filter((text) => !treeLines.has(text.toLowerCase()));
    const alone = sheetLines.find((text) => SHARE_SHEET_ALONE.some((rule) => rule.test(text)));
    const together = sheetLines.filter((text) => SHARE_SHEET_LINES.some((rule) => rule.test(text)));
    if (alone || together.length >= SHARE_SHEET_TOGETHER) prompt = `the share sheet (${[...new Set([...(alone ? [alone] : []), ...together])].slice(0, 3).join(", ")})`;
  }
  const mostlyHidden = lines.length >= HIDDEN_LINES && hidden.length / lines.length >= HIDDEN_SHARE;
  if (!prompt && !mostlyHidden) return null;
  const hiddenClaims = claims.filter((claim) => hidden.includes(claim) || (lines.includes(claim) && missing(claim)));
  const said = [];
  if (prompt) said.push(prompt.startsWith("the share sheet") ? `the picture shows iOS's ${prompt.slice(4)}, which is not the app's` : `the picture shows iOS's "${prompt.trim()}", which is not the app's`);
  if (mostlyHidden)
    said.push(`the picture does not show ${hidden.length} of the ${lines.length} lines the app's tree draws${hiddenClaims.length ? ` (${hiddenClaims.map((one) => `"${one}"`).join(", ")} among them)` : ` (${hidden.slice(0, 3).map((one) => `"${one}"`).join(", ")}${hidden.length > 3 ? ", ..." : ""})`}`);
  /* iOS's own prompt is certain. Missing text alone has two causes the picture cannot tell apart: something drawn over the app, or
     text the app's tree lists that is not visible (a closed panel kept in the tree at zero opacity), so the line names both. */
  if (prompt) return { why: `${said.join(", and ")}: a surface outside the app (a system sheet, picker or alert) covers it`, hidden, prompt };
  /* Most hidden lines under the app's own opaque layer (a bar over scrolled rows): the app covers them, named by where it sits. */
  const opaque = underLayers(tree, "opaque").filter((node) => hidden.includes(node.label));
  const bar = (tree?.nodes ?? []).find((node) => node.role === "layer" && node.paint === "opaque");
  if (bar && opaque.length * 2 > hidden.length)
    return {
      why: `${said.join(", and ")}: the app's own opaque layer at y ${Math.round(bar.box.y)}-${Math.round(bar.box.y + bar.box.h)} covers ${opaque.length} of them, so the frame shows less than its tree lists. Scroll so they clear the bar, or claim the words the picture shows`,
      hidden,
      prompt,
    };
  return {
    why:
      `${said.join(", and ")}: either a surface outside the app (a system sheet, picker or alert) covers the screen, or the app's tree lists ` +
      `content that is not visible, such as a closed panel kept in the tree at zero opacity (take such content out of the tree while it is hidden)` +
      /* A tree with no layer at all comes from a canvas part older than the layers: a soft edge cannot be told from a cover. */
      ((tree?.nodes ?? []).some((node) => node.role === "layer") ? "" : `. ${OLDER_PART}`),
    hidden,
    prompt,
  };
}

/** Said with a covered refusal when the app's tree holds no layer nodes at all. */
export const OLDER_PART =
  "This app's canvas part is older than the skill, so its tree marks no soft edge or bar: run the install again to let the canvas tell a soft edge from a cover";

/** The built tool for this Xcode and this source: `<cache>/screen-words/<stamp>/screen-words`. */
export function screenWordsTool({ cacheRoot = path.join(homedir(), "Library", "Caches", "design-canvas"), xcodeBuild = "xcode" } = {}) {
  const stamp = createHash("sha256").update(readFileSync(SCREEN_WORDS_SOURCE)).update(String(xcodeBuild)).digest("hex").slice(0, 16);
  return path.join(cacheRoot, "screen-words", stamp, "screen-words");
}

/** The tool found or built in this process, by cache folder: Xcode does not change under a running tool. */
const built = new Map();

/**
 * Builds the tool once (one `swiftc`, about a minute on a busy Mac): `{ ok, tool }` or `{ ok: false, why }`. Found once per process
 * and cache folder, since asking Xcode its version costs up to two seconds on a busy Mac and the explorer reads a picture per press.
 */
export async function buildScreenWords({ env = process.env, cacheRoot } = {}) {
  const key = cacheRoot ?? "";
  if (built.has(key) && existsSync(built.get(key))) return { ok: true, tool: built.get(key) };
  const found = await findOrBuild({ env, cacheRoot });
  if (found.ok) built.set(key, found.tool);
  return found;
}

async function findOrBuild({ env, cacheRoot }) {
  const version = await runCommand("xcodebuild", ["-version"], { env, timeout: 60_000 });
  const xcodeBuild = /Build version (\S+)/.exec(version.stdout)?.[1] ?? "xcode";
  const tool = screenWordsTool({ ...(cacheRoot ? { cacheRoot } : {}), xcodeBuild });
  if (existsSync(tool)) return { ok: true, tool };
  mkdirSync(path.dirname(tool), { recursive: true });
  const building = `${tool}.${process.pid}`;
  const built = await runCommand("xcrun", ["swiftc", "-O", SCREEN_WORDS_SOURCE, "-o", building], { env, timeout: 10 * 60_000 });
  if (!built.ok || !existsSync(building)) return { ok: false, why: `the screen reader could not be built (swiftc): ${String(built.stderr).trim().split("\n").pop() || "no answer"}` };
  renameSync(building, tool);
  return { ok: true, tool };
}

/** The words of each picture: `{ ok, pictures }`, a Map from file to `{ width, height, words }`. */
export async function screenWords(files, { env = process.env, cacheRoot, tool = null } = {}) {
  let bin = tool;
  if (!bin) {
    const built = await buildScreenWords({ env, cacheRoot });
    if (!built.ok) return built;
    bin = built.tool;
  }
  const read = await runCommand(bin, files, { env, timeout: 120_000 });
  if (!read.ok) return { ok: false, why: `the screen reader did not answer: ${String(read.stderr).trim().split("\n").pop() || "no answer"}` };
  const pictures = new Map();
  for (const one of read.stdout.split("\n").filter(Boolean)) {
    let parsed;
    try {
      parsed = JSON.parse(one);
    } catch {
      continue;
    }
    pictures.set(parsed.file, parsed.error ? { error: parsed.error } : { width: parsed.width, height: parsed.height, words: parsed.words ?? [] });
  }
  return { ok: true, pictures };
}
