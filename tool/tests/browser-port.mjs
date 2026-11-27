/**
 * The one port the browser tests share. The design reference, the design test and the feature test each serve a canvas on
 * `DESIGN_REF_PORT` and drive one browser; set it to a free port (a test slot's) to run them, leave it unset to skip them.
 * `node --test` runs test files side by side, so a test takes the port with `withPort`, which waits for the others to finish:
 * one server and one browser at a time, on the one port.
 */
import { existsSync, mkdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SKILL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
export const PORT = Number(process.env.DESIGN_REF_PORT) || 0;
/** Why a browser test cannot run here, or false. */
export const browserSkip = !PORT
  ? "set DESIGN_REF_PORT to a free port to run the browser tests (design reference, design test, feature test)"
  : !existsSync(path.join(SKILL, "tool", "design-ref", "node_modules", "playwright"))
    ? "run npm install in tool/design-ref first"
    : false;

const STALE_MS = 20 * 60 * 1000;
const wait = (ms) => new Promise((done) => setTimeout(done, ms));

/** Runs `fn` holding the port: a lock folder in the temp folder, taken over when it is older than any run takes. */
export async function withPort(fn) {
  const lock = path.join(tmpdir(), `design-canvas-browser-port-${PORT}`);
  for (;;) {
    try {
      mkdirSync(lock);
      break;
    } catch {
      try {
        if (Date.now() - statSync(lock).mtimeMs > STALE_MS) rmSync(lock, { recursive: true, force: true });
      } catch {}
      await wait(500);
    }
  }
  try {
    return await fn(PORT);
  } finally {
    rmSync(lock, { recursive: true, force: true });
  }
}
