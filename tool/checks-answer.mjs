/**
 * design-canvas — where this machine's own canvas files live, outside every repo.
 *
 *   $CANVAS_ANSWERS_FILE                   when that variable is set (the tests set it, so they never touch the real file)
 *   ~/.config/design-canvas/answers.json   otherwise
 *
 * `parity.mjs` keeps the machine's signing key beside this file (`answersFile`), so the variable moves both.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import os from "node:os";
import path from "node:path";

/** The one answers file on this machine. */
export function answersFile() {
  const fromEnv = process.env.CANVAS_ANSWERS_FILE;
  return fromEnv ? path.resolve(fromEnv) : path.join(os.homedir(), ".config", "design-canvas", "answers.json");
}
