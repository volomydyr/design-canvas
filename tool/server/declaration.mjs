/**
 * The project's screen list, as the canvas's server holds it: loaded on purpose when the server starts (loading runs the
 * declaration and what it imports), and again whenever a file it was read from changes, so the open canvas follows an edit the
 * way a dev server's reload would. A load that fails keeps the last good declaration and records why.
 *
 * What is watched: every file under `design-canvas/project/`, plus every file the last load was bundled from (the record
 * `loadDeclarations` writes, `rounds/option-files.json`), which covers app code a screen list imports. Polled, not watched
 * through the file system's events: a few dozen `stat` calls a second, the same on every platform and editor.
 */
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

import { loadDeclarations } from "../declarations.mjs";

const POLL_MS = 1000;

function walk(dir, into = []) {
  let entries = [];
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return into;
  }
  for (const one of entries) {
    const at = path.join(dir, one.name);
    if (one.isDirectory()) {
      if (one.name !== "node_modules") walk(at, into);
    } else into.push(at);
  }
  return into;
}

/** Every file a reload should follow, with its modification time (null when it is gone). */
function snapshot(canvasDir) {
  const files = new Set(walk(path.join(canvasDir, "project")));
  try {
    const record = JSON.parse(readFileSync(path.join(canvasDir, "rounds", "option-files.json"), "utf8"));
    for (const rel of Object.keys(record?.inputs ?? {})) files.add(path.resolve(canvasDir, rel));
  } catch {
    /* No record yet: the project folder alone. */
  }
  const times = {};
  for (const file of [...files].sort()) {
    try {
      times[file] = statSync(file).mtimeMs;
    } catch {
      times[file] = null;
    }
  }
  return JSON.stringify(times);
}

/** The registry a loaded declaration holds: `CANVASES`, or a bare declaration as the one canvas `main`, or nothing. */
export function registryOf(loaded) {
  if (loaded.registry) return loaded.registry;
  return loaded.bare ? { main: loaded.bare } : {};
}

/**
 * Loads the declaration now and keeps it current. `current()` is `{ stamp, canvases, error }`: the stamp changes only when what
 * the viewer would draw changes. `onChange` hears every reload that changed it, and every failure.
 */
export async function watchDeclaration(canvasDir, { onChange = () => {}, pollMs = POLL_MS } = {}) {
  let state = { stamp: "", canvases: {}, error: null };
  let seen = "";
  let loading = null;

  const load = async () => {
    seen = snapshot(canvasDir);
    try {
      const canvases = registryOf(await loadDeclarations(canvasDir));
      const stamp = createHash("sha1").update(JSON.stringify(canvases)).digest("hex").slice(0, 16);
      const changed = stamp !== state.stamp || state.error !== null;
      state = { stamp, canvases, error: null };
      /* The bundle's own inputs are known only after a load: the record it wrote is part of what is watched from now on. */
      seen = snapshot(canvasDir);
      if (changed) onChange(state);
    } catch (error) {
      const message = String(error?.message ?? error).trim();
      state = { ...state, stamp: `${state.stamp.split("!")[0]}!${createHash("sha1").update(message).digest("hex").slice(0, 8)}`, error: message };
      onChange(state);
    }
  };

  await load();
  const timer = setInterval(() => {
    if (loading) return;
    if (snapshot(canvasDir) === seen) return;
    loading = load().finally(() => {
      loading = null;
    });
  }, pollMs);
  timer.unref();

  return {
    current: () => state,
    reload: () => (loading ??= load().finally(() => (loading = null))),
    stop: () => clearInterval(timer),
  };
}
