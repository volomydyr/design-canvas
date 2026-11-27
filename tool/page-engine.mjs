/**
 * Which browser engine opens the app's pages for the canvas: the engine the app really draws in.
 *
 * A Tauri app's window on macOS is Safari's engine (WebKit) showing the app's web front end, so its pages are captured, explored,
 * checked and looked at in Playwright's WebKit, at the window size its Tauri config declares. Every other web app keeps Chromium.
 * `browserEngine` in design-canvas/settings.json ("chromium" or "webkit"), or CANVAS_BROWSER_ENGINE, overrides the choice.
 *
 *   pageEngine(root, settings)     "webkit" or "chromium"
 *   isTauriApp(root)                the project is a Tauri app (src-tauri/ with its config, or the Tauri packages)
 *   tauriWindow(root)               the first window's { w, h } from the Tauri config, or Tauri's default 800 by 600
 *   pageBrowser(root, settings)     the Playwright browser type to launch for the app's pages
 *   desktopViewport(root, fallback) the desktop frames' size: the Tauri window for a Tauri app, else `fallback`
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

export const ENGINES = ["chromium", "webkit"];

/** Tauri's own default window size, used when its config names none. */
const TAURI_DEFAULT_WINDOW = { w: 800, h: 600 };

const readJson = (file) => {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
};

/** The project is a Tauri app: its src-tauri folder holds a Tauri config or a Cargo manifest naming tauri, or it depends on Tauri's packages. */
export function isTauriApp(root) {
  const dir = path.join(root, "src-tauri");
  if (["tauri.conf.json", "tauri.conf.json5", "Tauri.toml"].some((name) => existsSync(path.join(dir, name)))) return true;
  try {
    if (/^\s*tauri\s*=/m.test(readFileSync(path.join(dir, "Cargo.toml"), "utf8"))) return true;
  } catch {
    /* No Cargo manifest. */
  }
  const pkg = readJson(path.join(root, "package.json"));
  const deps = { ...(pkg?.dependencies ?? {}), ...(pkg?.devDependencies ?? {}) };
  return Boolean(deps["@tauri-apps/cli"] || deps["@tauri-apps/api"]);
}

/** The engine for the app's pages: the setting (or CANVAS_BROWSER_ENGINE) when it names one, else WebKit for a Tauri app. */
export function pageEngine(root, settings = {}, env = process.env) {
  const asked = env.CANVAS_BROWSER_ENGINE ?? settings?.browserEngine ?? null;
  if (ENGINES.includes(asked)) return asked;
  return root && isTauriApp(root) ? "webkit" : "chromium";
}

/** The first window's size from the Tauri config (v2: `app.windows`, v1: `tauri.windows`), else Tauri's default. */
export function tauriWindow(root) {
  const conf = readJson(path.join(root, "src-tauri", "tauri.conf.json"));
  const windows = conf?.app?.windows ?? conf?.tauri?.windows ?? [];
  const first = Array.isArray(windows) ? windows[0] : null;
  const w = Number(first?.width);
  const h = Number(first?.height);
  return Number.isFinite(w) && w > 0 && Number.isFinite(h) && h > 0 ? { w: Math.round(w), h: Math.round(h) } : { ...TAURI_DEFAULT_WINDOW };
}

/** The desktop frames' size for a new canvas: the Tauri window for a Tauri app, else `fallback`. */
export function desktopViewport(root, fallback = { w: 1440, h: 900 }) {
  return root && isTauriApp(root) ? tauriWindow(root) : fallback;
}

/** The Playwright browser type the app's pages open in. */
export async function pageBrowser(root, settings = {}) {
  const playwright = await import("playwright");
  return pageEngine(root, settings) === "webkit" ? playwright.webkit : playwright.chromium;
}

/** Whether a launched browser (or browser type) is WebKit: its launch takes no Chromium switches and no channel. */
export function isWebKit(browserOrType) {
  try {
    const type = typeof browserOrType?.browserType === "function" ? browserOrType.browserType() : browserOrType;
    return type?.name?.() === "webkit";
  } catch {
    return false;
  }
}

/** The project's design-canvas/settings.json as written, or an empty record: for the installer, before the settings are validated. */
export function settingsFileOf(root) {
  return readJson(path.join(root, "design-canvas", "settings.json")) ?? {};
}
