/**
 * design-canvas — words that are a measurement of the moment: a number read off the app as it runs (a timing, a share, a score,
 * a count, a time of day, how long ago), which the next visit reads differently on a page that did not change. They never name
 * a state and never prove a frame: a claim of "0.108" fails the next visit that measures "0.129". Shared by the explorer (state
 * names and claims), the capture and the check (the claims a frame is held to). Pure, so it is tested without a browser.
 */

/** A month name, as in a date. */
const MONTH = "(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\\.?";
/** The units a measured number carries: time, size, share, rate. Short ones only: "Last 24 hours" and "7 days" name a period
    someone picks, while "24 h" and "1.68 s" are readings. */
const UNIT = "(?:ms|µs|us|ns|s|sec|secs|min|mins|h|hr|hrs|kb|mb|gb|tb|kib|mib|gib|bytes|fps|rpm|rps|qps|req\\/s|kbps|mbps|gbps|%)";
/** One measured number: a sign, digits with separators, a unit. */
const NUMBER = "[-+−~≈<>]?\\s?\\d[\\d,]*(?:\\.\\d+)?";
const PARTS = [
  /* How long ago. */
  `\\b(?:\\d+|an?|one)\\s+(?:seconds?|secs?|minutes?|mins?|hours?|hrs?|days?|weeks?|months?|years?)\\s+ago\\b|\\bjust now\\b`,
  /* A number with a unit: "621 ms", "1.68 s", "45%", "2.3 MB". */
  `${NUMBER}\\s?${UNIT}(?![\\p{L}\\d])`,
  /* A duration in parts: "2m 14s", "1h 05m". */
  `\\b\\d+\\s?[hm]\\s?\\d+\\s?[ms]\\b`,
  /* A decimal number: "0.108", "4.75"; a version ("1.2.3", "v2.1") and an amount of money ("$12.50", the app's data) are not one. */
  `(?<![\\p{L}\\d.$€£¥])[-+−]?\\d[\\d,]*\\.\\d+(?![\\d.]*\\p{L})(?!\\.\\d)`,
  /* A count against another: "56 / 669". */
  `\\d[\\d,]*\\s?\\/\\s?\\d[\\d,]*`,
  /* A time of day: "09:41", "9:41:07 pm". */
  `\\b\\d{1,2}:\\d{2}(?::\\d{2})?(?:\\s?[ap]\\.?m\\.?)?`,
  /* A date. */
  `\\b${MONTH}\\s+\\d{1,2}(?:,?\\s+\\d{4})?\\b|\\b\\d{1,2}\\s+${MONTH}(?:\\s+\\d{4})?(?=\\s|$)|\\b\\d{4}-\\d{2}-\\d{2}(?:[T ]\\d{2}:\\d{2}(?::\\d{2})?)?\\b|\\b\\d{1,2}\\/\\d{1,2}\\/\\d{2,4}\\b`,
  /* A count of things: "669 visitors", "12 results", "3 items". */
  `(?<![\\p{L}\\d])\\d[\\d,]*\\s+(?:visitors?|visits?|views?|pageviews?|sessions?|events?|users?|people|members?|results?|items?|rows?|records?|entries|matches|hits|clicks?|requests?|errors?|orders?|messages?|notifications?|comments?|likes?|followers?|downloads?)\\b`,
];
const MOMENT = new RegExp(PARTS.join("|"), "giu");

/** Whether a line holds a measurement of the moment anywhere in it, or is nothing but a number. */
export function momentText(text) {
  const line = String(text ?? "").replace(/\s+/g, " ").trim();
  if (!line || (!/\d/.test(line) && !/\bjust now\b/i.test(line))) return false;
  MOMENT.lastIndex = 0;
  if (MOMENT.test(line)) return true;
  /* A line of a number and nothing more ("669", "#4", "1,204"): a count or a reading, never copy. An amount of money ("$3") is
     the app's data, as a name or a price is, and stays a claim. */
  if (/^[-+−]?[$€£¥]\s?\d[\d,]*(?:\.\d+)?$/.test(line)) return false;
  return !/\p{L}{2}/u.test(line.replace(/\b[a-z]\b/gi, ""));
}

/**
 * A name with its measurements taken out ("CLS 0.108 Needs improvement" is "CLS Needs improvement", "TTFB 621 ms Good" is
 * "TTFB Good"), or "" when nothing but measurements is left. The words around a reading name what was pressed; the reading does not.
 */
export function steadyName(text) {
  const line = String(text ?? "").replace(/\s+/g, " ").trim();
  if (!momentText(line)) return line;
  const left = line
    .replace(MOMENT, " ")
    .replace(/(?<![\p{L}])[-+−~≈<>$€£¥#]?\d[\d,.:]*(?![\p{L}])/gu, " ")
    .replace(/\s+[-–—|·•,:\/]+(?=\s|$)/g, " ")
    .replace(/^[\s\-–—|·•,:\/()]+|[\s\-–—|·•,:\/(]+$/g, "")
    .replace(/\(\s*\)/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return /\p{L}{2}/u.test(left) ? left : "";
}

/**
 * The lines a frame may claim, in order: each that holds no measurement of the moment (`momentText`) and that did not read
 * otherwise on another load of the same state (`moved`, the lines two loads disagreed on).
 */
export function steadyClaims(lines, moved = new Set()) {
  return [...(lines ?? [])].filter((line) => !momentText(line) && !moved.has(line));
}

/**
 * The lines two reads of one state disagree on: what either shows and the other does not. Empty when the two are far apart (a
 * different page, not the same one measured again): only reads that share `alike` of the shorter one's lines count.
 */
export function movedLines(one, other, { alike = 0.6 } = {}) {
  const a = new Set(one ?? []);
  const b = new Set(other ?? []);
  const shared = [...a].filter((line) => b.has(line)).length;
  if (shared / (Math.min(a.size, b.size) || 1) < alike) return [];
  return [...[...a].filter((line) => !b.has(line)), ...[...b].filter((line) => !a.has(line))];
}

/**
 * The claims a frame is held to: the explorer's readings of the moment (`momentText`) left out of a frame the explorer made
 * (`explored`, its copy in generated/<slug>.json), since a reading it took on one visit fails the next. A claim written by hand, or
 * one the explorer's copy does not hold, is kept as it is. Returns `{ expect, dropped }`.
 */
export function steadyExpect(screen, explored) {
  const expect = Array.isArray(screen?.expect) ? screen.expect : [];
  const own = new Set(Array.isArray(explored?.expect) ? explored.expect : []);
  const dropped = explored ? expect.filter((claim) => own.has(claim) && momentText(claim)) : [];
  return { expect: dropped.length > 0 ? expect.filter((claim) => !dropped.includes(claim)) : expect, dropped };
}
