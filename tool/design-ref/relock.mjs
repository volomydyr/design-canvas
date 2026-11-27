#!/usr/bin/env node
/**
 * Locks the design reference to the canvas as the skill draws it now (tool/app/dist/ over the current-schema sample), once the
 * reviewer has approved its look: the 15 reference states (tool/tests/design-reference/<state>.png, styles.json and the same in
 * approved/), values.json from those states and the canvas's own stylesheet, and every approved part again
 * (approved-parts/<part>/, its states' pictures and of their elements only the part's own).
 *
 *   node tool/design-ref/relock.mjs --port <a free port>                  writes tool/tests/design-reference/
 *   node tool/design-ref/relock.mjs --port <a free port> --out <dir>      writes the same files into <dir> (the design-reference test)
 *
 * The keys of the recorded elements name the data-canvas attributes the reference already uses, so a lock is rendered until
 * that vocabulary stops changing (two renders at most in practice) and the files written are those of the last render.
 */
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { APPROVED_PARTS, REFERENCE_DIR, readStylesFile, valuesText, vocabulary } from "./compare.mjs";
import { renderCurrent } from "./current.mjs";
import { STATES } from "./render.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SKILL = path.resolve(HERE, "..", "..");
export const CANVAS_CSS = path.join(SKILL, "tool", "app", "dist", "canvas.css");

const pick = (result, names) => ({ ...result, states: Object.fromEntries(names.filter((name) => result.states[name]).map((name) => [name, result.states[name]])) });
const write = (file, data) => writeFileSync(file, `${JSON.stringify(data, null, 1)}\n`);

/** Writes one render's files into `dir` (the reference's layout). */
function writeLock(dir, rendered, result) {
  const names = STATES.map((state) => state.name);
  for (const sub of ["", "approved"]) {
    const into = path.join(dir, sub);
    mkdirSync(into, { recursive: true });
    for (const name of names) copyFileSync(path.join(rendered, `${name}.png`), path.join(into, `${name}.png`));
    write(path.join(into, "styles.json"), { ...pick(result, names), reference: sub || "current" });
  }
  writeFileSync(path.join(dir, "values.json"), valuesText(dir, readFileSync(CANVAS_CSS, "utf8")));
  for (const [part, states] of Object.entries(APPROVED_PARTS)) {
    const into = path.join(dir, "approved-parts", part);
    mkdirSync(into, { recursive: true });
    for (const name of states) copyFileSync(path.join(rendered, `${name}.png`), path.join(into, `${name}.png`));
    /* Each part gets its own copy of a state: several parts share a state (grouped, switcher), and each keeps only its own elements. */
    const own = pick(result, states);
    own.states = Object.fromEntries(
      Object.entries(own.states).map(([name, state]) => [name, { ...state, elements: Object.fromEntries(Object.entries(state.elements).filter(([, element]) => element.part === part)) }]),
    );
    write(path.join(into, "styles.json"), own);
  }
}

/**
 * Renders today's canvas into `work` and locks it into `out` (the reference folder by default). The element keys follow the
 * vocabulary of the reference folder, so a relock of the folder itself renders again while its vocabulary changes.
 */
export async function relock({ port, out = REFERENCE_DIR, work }) {
  let before = vocabulary(readStylesFile(REFERENCE_DIR)).join(",");
  for (let round = 1; round <= 3; round += 1) {
    const rendered = path.join(work, `render-${round}`);
    const result = await renderCurrent({ port, out: rendered });
    writeLock(out, rendered, result);
    if (out !== REFERENCE_DIR) return result;
    const after = vocabulary(readStylesFile(REFERENCE_DIR)).join(",");
    if (after === before) return result;
    before = after;
  }
  throw new Error("relock: the reference's vocabulary kept changing after three renders");
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const arg = (name) => {
    const at = process.argv.indexOf(name);
    return at > 0 ? process.argv[at + 1] : undefined;
  };
  const port = Number(arg("--port"));
  const work = arg("--work");
  if (!port || !work) {
    console.error("relock: pass --port <a free port> --work <a folder for the renders> [--out <dir>]");
    process.exit(1);
  }
  await relock({ port, out: arg("--out") ? path.resolve(arg("--out")) : REFERENCE_DIR, work: path.resolve(work) });
}
