/**
 * design-canvas: an option refused again on its page, after a change to its code, is a fault of the check, not of the option.
 *
 * The skill's rule: a refusal one fix in the option's own code does not clear is the tool's fault, and the round goes on without
 * those frames. A round records the page-read refusals it made, per option file, with the file's hash (`writePageRefusals`). The
 * next round (`splitRepeated`) leaves out an option whose refusal by the same rule comes back though its file changed since, and
 * keeps leaving it out while that refusal stays; the rest of its lines fail the round as before. An option whose file did not
 * change since its refusal is refused again: nothing was tried.
 *
 *   ruleOf(line)                                         a refusal's rule: its words with numbers and quoted words taken out
 *   readPageRefusals(canvasDir, slug)                    the last round's record, {} when none
 *   writePageRefusals(canvasDir, slug, record)           the record for the next round (an empty one clears it)
 *   splitRepeated({ lines, files, last })                `{ kept, repeated, record }`
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

export const pageRefusalsFile = (canvasDir, slug) => path.join(canvasDir, "rounds", `explore-${slug}.page-refusals.json`);

/** A refusal's rule: the line after its file, numbers and quoted words taken out, so the same rule on other words is one rule. */
export const ruleOf = (line) =>
  String(line ?? "")
    .replace(/^[^\s:]+:\s*/, "")
    .replace(/"[^"]*"/g, '""')
    .replace(/\d+(\.\d+)?/g, "#")
    .replace(/\s+/g, " ")
    .trim();

export function readPageRefusals(canvasDir, slug) {
  try {
    const record = JSON.parse(readFileSync(pageRefusalsFile(canvasDir, slug), "utf8"));
    return record && typeof record.options === "object" && record.options !== null ? record.options : {};
  } catch {
    return {};
  }
}

export function writePageRefusals(canvasDir, slug, options) {
  const file = pageRefusalsFile(canvasDir, slug);
  if (Object.keys(options).length === 0) return rmSync(file, { force: true });
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify({ at: new Date().toISOString(), options }, null, 2)}\n`);
}

/** The hash of a file's bytes, or null when it cannot be read. */
export function fileHash(file) {
  try {
    return createHash("sha1").update(readFileSync(file)).digest("hex").slice(0, 16);
  } catch {
    return null;
  }
}

/**
 * Splits a round's page-read refusal lines. `lines`: the lines, each starting with its option file as `rel` gives it. `files`:
 * `{ [rel]: hash }` of the round's option files. `last`: the record of the round before (`readPageRefusals`). Returns `kept` (the
 * lines that fail the round), `repeated` (`[{ file, line }]`, the options left out as a fault of the check) and `record`, this
 * round's record.
 */
export function splitRepeated({ lines, files, last = {} }) {
  const kept = [];
  const repeated = [];
  const record = {};
  for (const line of lines) {
    const file = Object.keys(files).find((one) => String(line).startsWith(`${one}: `));
    if (!file) {
      kept.push(line);
      continue;
    }
    const rule = ruleOf(line);
    const before = last[file];
    const again = Boolean(before && Array.isArray(before.rules) && before.rules.includes(rule));
    /* Left out once its refusal came back after a change, and for as long as that refusal stays. */
    const leftOut = again && (before.hash !== files[file] || before.leftOut === true);
    const entry = (record[file] ??= { hash: files[file], rules: [], leftOut: false });
    if (!entry.rules.includes(rule)) entry.rules.push(rule);
    if (leftOut) {
      entry.leftOut = true;
      repeated.push({ file, line });
    } else kept.push(line);
  }
  /* An option with one line that fails the round still fails it: its other lines are not left out either. */
  const failing = new Set(kept.map((line) => Object.keys(files).find((one) => String(line).startsWith(`${one}: `))).filter(Boolean));
  const out = repeated.filter((one) => !failing.has(one.file));
  for (const one of repeated) if (failing.has(one.file)) kept.push(one.line);
  for (const file of failing) if (record[file]) record[file].leftOut = false;
  return { kept, repeated: out, record };
}
