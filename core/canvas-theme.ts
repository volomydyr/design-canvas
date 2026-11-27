"use client";

/**
 * design-canvas core: the canvas's theme, one source for the whole canvas. The reviewer chooses Dark, Light or Match My Computer in
 * the switcher's Settings; the choice is kept per browser (`localStorage`) and resolved to `dark` or `light`, which the canvas root
 * carries as `data-canvas-theme` and any part reads with `useCanvasTheme()`. Match My Computer follows `prefers-color-scheme`, live.
 *
 * Light is drawn only once a light theme is registered (`registerCanvasTheme("light")`): until then every choice resolves to dark,
 * so nothing is ever half light, and the settings say the light choices are coming.
 */

import { useCallback, useEffect, useState } from "react";

export type ThemeChoice = "dark" | "light" | "system";
export type CanvasTheme = "dark" | "light";

export const THEME_KEY = "design-canvas:theme";
export const DEFAULT_THEME: ThemeChoice = "dark";

const listeners = new Set<() => void>();
const changed = () => {
  for (const listener of [...listeners]) listener();
};

/** The themes a package has registered beyond dark. */
const registered = new Set<CanvasTheme>(["dark"]);

/** Called once by the package that draws the light theme: from then on Light and Match My Computer take effect. */
export function registerCanvasTheme(theme: CanvasTheme): void {
  if (registered.has(theme)) return;
  registered.add(theme);
  changed();
}

/** Whether a light theme is registered. */
export const lightRegistered = () => registered.has("light");

/** The stored choice, dark when none is stored or storage cannot be read. */
export function readThemeChoice(): ThemeChoice {
  try {
    const stored = window.localStorage.getItem(THEME_KEY);
    return stored === "light" || stored === "system" || stored === "dark" ? stored : DEFAULT_THEME;
  } catch {
    return DEFAULT_THEME;
  }
}

/** Keeps the choice for this browser and tells every part of the canvas, in this tab and the others (`storage`). */
export function setThemeChoice(choice: ThemeChoice): void {
  try {
    window.localStorage.setItem(THEME_KEY, choice);
  } catch {
    /* Kept for this page load only. */
  }
  memory = choice;
  changed();
}
let memory: ThemeChoice | null = null;

/** The theme drawn for a choice: light only when one is registered. Pure, and exported for the tests. */
export function resolveTheme(choice: ThemeChoice, prefersLight: boolean, light: boolean): CanvasTheme {
  if (!light) return "dark";
  if (choice === "light") return "light";
  if (choice === "system") return prefersLight ? "light" : "dark";
  return "dark";
}

/**
 * The page's own element carries the theme too: the server's page sets `data-canvas-theme="light"` on <html> before the first
 * paint (tool/server/open-look.mjs), and the light stylesheet's rules match any light ancestor, so <html> has to follow every
 * later change or a stale light mark keeps the canvas light under a dark root. Exported for the tests.
 */
export function markDocumentTheme(theme: CanvasTheme): void {
  if (typeof document === "undefined") return;
  const html = document.documentElement;
  if (theme === "light") html.setAttribute("data-canvas-theme", "light");
  else html.removeAttribute("data-canvas-theme");
}

const prefersLight = () => typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(prefers-color-scheme: light)").matches;

/**
 * The theme as the canvas draws it: the stored `choice`, the resolved `theme`, whether a light theme is registered (`lightReady`),
 * and `setChoice`. Every part that reads it follows a change at once, a change in another tab and a change of the system's theme.
 */
export function useCanvasTheme(): { choice: ThemeChoice; theme: CanvasTheme; lightReady: boolean; setChoice: (choice: ThemeChoice) => void } {
  const read = useCallback(() => {
    const choice = memory ?? readThemeChoice();
    const light = lightRegistered();
    return { choice, light, theme: resolveTheme(choice, prefersLight(), light) };
  }, []);
  const [state, setState] = useState(read);
  useEffect(() => {
    const update = () => setState(read());
    listeners.add(update);
    const onStorage = (event: StorageEvent) => {
      if (event.key !== THEME_KEY) return;
      memory = null;
      update();
    };
    window.addEventListener("storage", onStorage);
    const media = typeof window.matchMedia === "function" ? window.matchMedia("(prefers-color-scheme: light)") : null;
    media?.addEventListener?.("change", update);
    update();
    return () => {
      listeners.delete(update);
      window.removeEventListener("storage", onStorage);
      media?.removeEventListener?.("change", update);
    };
  }, [read]);
  useEffect(() => markDocumentTheme(state.theme), [state.theme]);
  return { choice: state.choice, theme: state.theme, lightReady: state.light, setChoice: setThemeChoice };
}
