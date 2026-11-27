// @vitest-environment jsdom
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

(globalThis as { React?: typeof React }).React = React;
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/* The round event is captured, so a test can finish a round. */
const finished: Array<(round: { canvas: string; changed: boolean }) => void> = [];
vi.mock("../agent-status", () => ({
  onRoundFinished: (listener: (round: { canvas: string; changed: boolean }) => void) => {
    finished.push(listener);
    return () => finished.splice(finished.indexOf(listener), 1);
  },
}));

/* The switcher reads the router; outside an app there is none. */
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => undefined }) }));

const theme = await import("../canvas-theme");
const sound = await import("../finish-sound");
const { CanvasSwitcher } = await import("../canvas-switcher");
const { FEEDBACK_URL, LIGHT_COMING, NO_SOUND } = await import("../canvas-settings");

/** A Web Audio context that records the notes it is given. */
function fakeContext(state: AudioContextState = "running") {
  const notes: Array<{ hz: number; at: number }> = [];
  const param = () => ({ setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() });
  const ctx = {
    state,
    currentTime: 1,
    destination: {},
    resume: vi.fn(async () => {
      ctx.state = "running";
    }),
    createGain: () => ({ gain: param(), connect: (to: unknown) => to }),
    createOscillator: () => {
      const frequency = {
        setValueAtTime: (hz: number, at: number) => notes.push({ hz, at }),
        exponentialRampToValueAtTime: vi.fn(),
      };
      return { type: "sine", frequency, connect: (to: unknown) => to, start: vi.fn(), stop: vi.fn() };
    },
  };
  return { ctx, notes };
}

describe("the theme, one source for the canvas", () => {
  beforeEach(() => window.localStorage.clear());
  it("resolves to dark until a light theme is registered, then follows the choice and the system", () => {
    expect(theme.resolveTheme("light", true, false)).toBe("dark");
    expect(theme.resolveTheme("system", true, false)).toBe("dark");
    expect(theme.resolveTheme("dark", true, true)).toBe("dark");
    expect(theme.resolveTheme("light", false, true)).toBe("light");
    expect(theme.resolveTheme("system", true, true)).toBe("light");
    expect(theme.resolveTheme("system", false, true)).toBe("dark");
  });
  it("is dark by default and keeps a choice per browser", () => {
    expect(theme.readThemeChoice()).toBe("dark");
    theme.setThemeChoice("system");
    expect(window.localStorage.getItem(theme.THEME_KEY)).toBe("system");
    window.localStorage.setItem(theme.THEME_KEY, "nonsense");
    expect(theme.readThemeChoice()).toBe("dark");
  });
});

describe("the finish sound", () => {
  beforeEach(() => window.localStorage.clear());
  it("is the two notes up, ported as they were: E5, then B5 0.13 s later", () => {
    const { ctx, notes } = fakeContext();
    expect(sound.playTwoUp(ctx as unknown as BaseAudioContext, 2)).toBe(0.7);
    expect(notes).toEqual([
      { hz: 659.25, at: 2 },
      { hz: 987.77, at: 2.13 },
    ]);
  });
  it("lets one tab play a round: a second claim within the window, or a lost race, does not play", async () => {
    const storage = window.localStorage;
    expect(await sound.claimRound("trips", storage, 1_000, 0)).toBe(true);
    expect(await sound.claimRound("trips", storage, 1_000 + sound.CLAIM_MS - 1, 0)).toBe(false);
    expect(await sound.claimRound("other", storage, 1_000, 0)).toBe(true);
    expect(await sound.claimRound("trips", storage, 1_000 + sound.CLAIM_MS + 1, 0)).toBe(true);
    /* Two tabs at once: both write, the later write stands, only its tab plays. */
    const shared = new Map<string, string>();
    const store = { getItem: (key: string) => shared.get(key) ?? null, setItem: (key: string, value: string) => void shared.set(key, value) };
    const plays = await Promise.all([sound.claimRound("both", store, 5_000, 20), sound.claimRound("both", store, 5_000, 20)]);
    expect(plays.filter(Boolean)).toHaveLength(1);
    expect(await sound.claimRound("x", null)).toBe(true);
  });
  it("is off by default and kept per browser", () => {
    expect(sound.readSoundOn()).toBe(false);
    sound.setSoundOn(true);
    expect(window.localStorage.getItem(sound.SOUND_KEY)).toBe("on");
    sound.setSoundOn(false);
    expect(sound.readSoundOn()).toBe(false);
  });
});

describe("Settings in the canvas switcher's menu", () => {
  let host: HTMLDivElement;
  let root: Root;
  let made: ReturnType<typeof fakeContext>[] = [];
  beforeEach(() => {
    window.localStorage.clear();
    sound.setSoundOn(false);
    theme.setThemeChoice("dark");
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    made = [];
    vi.stubGlobal(
      "AudioContext",
      function AudioContext() {
        const one = fakeContext("suspended");
        made.push(one);
        return one.ctx;
      } as unknown as typeof AudioContext,
    );
    vi.stubGlobal("requestAnimationFrame", (fn: FrameRequestCallback) => setTimeout(() => fn(0), 0) as unknown as number);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  });
  const render = () =>
    act(() =>
      root.render(
        createElement(CanvasSwitcher, {
          title: "Trips",
          canvas: "trips",
          siblings: [
            { slug: "trips", title: "Trips", section: null, frames: 4 },
            { slug: "other", title: "Other", section: null, frames: 2 },
          ],
          waitingIn: () => undefined,
          waitsElsewhere: false,
        }),
      ),
    );
  const tick = () => act(async () => void (await new Promise((done) => setTimeout(done, 400))));
  const $ = (selector: string) => host.querySelector<HTMLElement>(selector);
  const key = (key: string) => act(() => void (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true })));
  const items = () => [...host.querySelectorAll<HTMLElement>("[data-canvas-menu-item]")];

  it("shows Settings last, opens its level in place, and goes back to the canvases with the Settings item focused", async () => {
    render();
    act(() => $("[data-canvas-switcher] button")!.click());
    await tick();
    const all = items();
    expect(all[all.length - 1].hasAttribute("data-canvas-settings-open")).toBe(true);
    expect(all[all.length - 1].textContent).toBe("Settings");
    act(() => $("[data-canvas-settings-open]")!.click());
    await tick();
    expect($("[data-canvas-menu-level]")!.getAttribute("data-canvas-menu-level")).toBe("settings");
    expect($("[data-canvas-all-canvases]")).toBeNull();
    expect(document.activeElement?.hasAttribute("data-canvas-settings-back")).toBe(true);
    act(() => $("[data-canvas-settings-back]")!.click());
    await tick();
    expect($("[data-canvas-menu-level]")!.getAttribute("data-canvas-menu-level")).toBe("canvases");
    expect(document.activeElement?.hasAttribute("data-canvas-settings-open")).toBe(true);
  });

  it("from the keyboard: arrows move, Right opens Settings, Left and Escape go back first, a second Escape closes", async () => {
    render();
    const button = $("[data-canvas-switcher] button")!;
    button.focus();
    key("ArrowDown");
    await tick();
    expect(document.activeElement?.hasAttribute("data-canvas-menu-item")).toBe(true);
    key("End");
    expect(document.activeElement?.hasAttribute("data-canvas-settings-open")).toBe(true);
    key("ArrowRight");
    await tick();
    expect(document.activeElement?.hasAttribute("data-canvas-settings-back")).toBe(true);
    key("ArrowDown");
    expect(document.activeElement?.getAttribute("data-canvas-theme-choice")).toBe("dark");
    key("ArrowLeft");
    await tick();
    expect($("[data-canvas-menu-level]")!.getAttribute("data-canvas-menu-level")).toBe("canvases");
    key("ArrowRight");
    await tick();
    key("Escape");
    await tick();
    expect($("[data-canvas-menu-level]")!.getAttribute("data-canvas-menu-level")).toBe("canvases");
    key("Escape");
    await tick();
    expect($("[data-canvas-menu-level]")).toBeNull();
  });

  it("theme: Dark is chosen; Light and Match My Computer say they are coming and stay unchosen until a light theme is registered", async () => {
    render();
    act(() => $("[data-canvas-switcher] button")!.click());
    await tick();
    act(() => $("[data-canvas-settings-open]")!.click());
    await tick();
    const choice = (name: string) => $(`[data-canvas-theme-choice="${name}"]`)!;
    expect(choice("dark").getAttribute("aria-checked")).toBe("true");
    for (const name of ["light", "system"]) {
      expect(choice(name).textContent).toContain(LIGHT_COMING);
      act(() => choice(name).click());
      expect(choice(name).getAttribute("aria-checked")).toBe("false");
    }
    expect(theme.readThemeChoice()).toBe("dark");
    act(() => theme.registerCanvasTheme("light"));
    expect(choice("light").textContent).not.toContain(LIGHT_COMING);
    act(() => choice("light").click());
    expect(choice("light").getAttribute("aria-checked")).toBe("true");
    expect(theme.readThemeChoice()).toBe("light");
  });

  it("sound: off by default; on plays the preview once (the gesture that unlocks it); a finished round then plays once", async () => {
    render();
    act(() => $("[data-canvas-switcher] button")!.click());
    await tick();
    act(() => $("[data-canvas-settings-open]")!.click());
    await tick();
    const toggle = $("[data-canvas-sound-switch]")!;
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    expect(toggle.textContent).toBe("When Claude finishes");
    expect(toggle.getAttribute("aria-label")).toBe("Sound when Claude finishes");
    act(() => toggle.click());
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    expect(made).toHaveLength(1);
    expect(made[0].notes.map((one) => one.hz)).toEqual([659.25, 987.77]);
    expect(sound.readSoundOn()).toBe(true);
    /* The feedback link opens the community in a new tab. */
    const link = $("[data-canvas-feedback]") as HTMLAnchorElement;
    expect([link.getAttribute("href"), link.target, link.rel]).toEqual([FEEDBACK_URL, "_blank", "noreferrer"]);
    expect(link.textContent).toContain("Join our Telegram community and tell us what you like, miss or dislike");
    act(() => toggle.click());
    expect(sound.readSoundOn()).toBe(false);
    expect(NO_SOUND).toBe("This browser cannot play sounds");
  });
});

describe("the sound on a finished round", () => {
  let host: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    window.localStorage.clear();
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  });
  let fresh: typeof sound;
  function Canvas({ canvas }: { canvas: string }) {
    fresh.useFinishSound(canvas);
    return null;
  }

  it("plays once per round of this canvas while on and unlocked; nothing while locked, off, or for another canvas", async () => {
    /* A page load of its own: no audio context made yet. */
    vi.resetModules();
    fresh = await import("../finish-sound");
    const one = fakeContext("running");
    vi.stubGlobal("AudioContext", function AudioContext() {
      return one.ctx;
    } as unknown as typeof AudioContext);
    fresh.setSoundOn(true);
    act(() => root.render(createElement(Canvas, { canvas: "trips" })));
    /* Before any gesture there is no context: a round plays nothing. */
    act(() => finished.forEach((listener) => listener({ canvas: "trips", changed: true })));
    await act(async () => void (await new Promise((done) => setTimeout(done, 250))));
    expect(one.notes).toHaveLength(0);
    act(() => void window.dispatchEvent(new Event("pointerdown")));
    act(() => finished.forEach((listener) => listener({ canvas: "other", changed: true })));
    act(() => finished.forEach((listener) => listener({ canvas: "trips", changed: false })));
    await act(async () => void (await new Promise((done) => setTimeout(done, 250))));
    expect(one.notes.map((note) => note.hz)).toEqual([659.25, 987.77]);
    act(() => fresh.setSoundOn(false));
    window.localStorage.clear();
    act(() => finished.forEach((listener) => listener({ canvas: "trips", changed: true })));
    await act(async () => void (await new Promise((done) => setTimeout(done, 250))));
    expect(one.notes).toHaveLength(2);
  });
});
