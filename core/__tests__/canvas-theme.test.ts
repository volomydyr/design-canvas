// @vitest-environment jsdom
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

(globalThis as { React?: typeof React }).React = React;
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const theme = await import("../canvas-theme");

/** The computer's theme, as `prefers-color-scheme: light` reports it. */
let computerLight = false;
window.matchMedia = ((query: string) => ({
  matches: query.includes("light") ? computerLight : !computerLight,
  media: query,
  addEventListener: () => undefined,
  removeEventListener: () => undefined,
})) as unknown as typeof window.matchMedia;

/** A canvas root as the canvas draws it: its theme on `data-canvas-theme`. */
function CanvasRoot() {
  const { theme: drawn } = theme.useCanvasTheme();
  return createElement("main", { "data-canvas-theme": drawn });
}

describe("the page's <html> follows every theme change", () => {
  let host: HTMLDivElement;
  let root: Root;
  const html = () => document.documentElement.getAttribute("data-canvas-theme");
  const main = () => document.querySelector("main")!.getAttribute("data-canvas-theme");

  beforeEach(() => {
    window.localStorage.clear();
    theme.registerCanvasTheme("light");
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    document.documentElement.removeAttribute("data-canvas-theme");
    computerLight = false;
  });

  it("a page loaded in light (the pre-paint mark on <html>) turns dark when Dark is chosen, and back", () => {
    /* What the server's page does before the first paint when the stored choice is light. */
    window.localStorage.setItem(theme.THEME_KEY, "light");
    document.documentElement.setAttribute("data-canvas-theme", "light");
    act(() => root.render(createElement(CanvasRoot)));
    expect([main(), html()]).toEqual(["light", "light"]);

    act(() => theme.setThemeChoice("dark"));
    expect(main()).toBe("dark");
    expect(html()).toBeNull();

    act(() => theme.setThemeChoice("light"));
    expect([main(), html()]).toEqual(["light", "light"]);

    act(() => theme.setThemeChoice("system"));
    expect(main()).toBe("dark");
    expect(html()).toBeNull();
  });

  it("Match My Computer on a light computer marks <html> light, and Dark clears it", () => {
    computerLight = true;
    act(() => root.render(createElement(CanvasRoot)));
    act(() => theme.setThemeChoice("system"));
    expect([main(), html()]).toEqual(["light", "light"]);
    act(() => theme.setThemeChoice("dark"));
    expect([main(), html()]).toEqual(["dark", null]);
  });
});
