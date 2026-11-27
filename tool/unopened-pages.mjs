/**
 * The pages the explorer could not open, kept across runs (`design-canvas/generated/unopened.json`), so the list of what needs
 * judgment at the end of every snap run names each of them until a later run opens it: a run that explores only one canvas, or
 * stops early, no longer drops a page an earlier run could not open.
 *
 *   explorerPages(output)               the routes the explorer's output reports: `{ opened: [...], failed: [{ route, why }] }`
 *   rememberUnopened(canvasDir, output) updates the record from one run's output and returns every page still unopened
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

/** The record's file. */
export const unopenedFile = (canvasDir) => path.join(canvasDir, "generated", "unopened.json");

/** The explorer's per-page result lines: `ok   /route   ...` and `FAIL /route   ...: why`. */
export function explorerPages(output) {
  const opened = [];
  const failed = [];
  for (const raw of String(output ?? "").split("\n")) {
    const line = raw.trim();
    const ok = /^ok\s+(\/\S*)/.exec(line);
    if (ok) {
      opened.push(ok[1]);
      continue;
    }
    const fail = /^FAIL\s+(\/\S*)\s*(.*)$/.exec(line);
    if (fail) failed.push({ route: fail[1], why: fail[2].replace(/^[^:]*:\s*/, "") || fail[2] });
  }
  return { opened, failed };
}

const read = (file) => {
  try {
    return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};
  } catch {
    return {};
  }
};

/**
 * Updates the record from one explorer run's output (`now` is the time to stamp) and returns `[{ route, why, at }]`, every page
 * no run has opened since one failed to: a page this run failed on is added or refreshed, a page this run opened is taken off.
 */
export function rememberUnopened(canvasDir, output, now = new Date().toISOString()) {
  const file = unopenedFile(canvasDir);
  const record = read(file);
  const { opened, failed } = explorerPages(output);
  for (const route of opened) delete record[route];
  for (const { route, why } of failed) record[route] = { why, at: now };
  try {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, `${JSON.stringify(record, null, 2)}\n`);
  } catch {
    /* The list below still names this run's pages. */
  }
  return Object.entries(record).map(([route, one]) => ({ route, why: one.why, at: one.at }));
}
