"use client";

/**
 * design-canvas core: the sound when the agent finishes a round. Off by default, switched on in the switcher's Settings and kept per
 * browser. When on, the canvas plays it once per finished round (`onRoundFinished`), a hidden tab too, and only one of the tabs open on
 * the same canvas plays it. The sound is two short rising notes made on a Web Audio context, no audio file.
 *
 * A browser lets a page make sound only after a gesture on it: switching the sound on plays it once as a preview, which also unlocks it;
 * after a reload the first press or key on the page unlocks it again. A round that finishes while it is still locked plays nothing.
 */

import { useCallback, useEffect, useState } from "react";

import { onRoundFinished } from "./agent-status";

export const SOUND_KEY = "design-canvas:finish-sound";
/** Where the tabs of one canvas agree which of them plays a finished round. */
const CLAIM_KEY = (canvas: string) => `design-canvas:finish-sound-played:${canvas}`;
/** A round claimed this recently by any tab is not played again. */
export const CLAIM_MS = 10_000;
/** How long a tab waits after claiming a round, for another tab's claim to land, before it plays. */
const CLAIM_SETTLE_MS = 150;

/** One note: an oscillator whose gain rises and fades exponentially. */
function note(
  ctx: BaseAudioContext,
  at: number,
  { hz, peak = 0.12, attack = 0.008, decay = 0.6, wave = "sine", to = null }: { hz: number; peak?: number; attack?: number; decay?: number; wave?: OscillatorType; to?: number | null },
): number {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = wave;
  osc.frequency.setValueAtTime(hz, at);
  if (to) osc.frequency.exponentialRampToValueAtTime(to, at + decay * 0.6);
  gain.gain.setValueAtTime(0.0001, at);
  gain.gain.exponentialRampToValueAtTime(peak, at + attack);
  gain.gain.exponentialRampToValueAtTime(0.0001, at + attack + decay);
  osc.connect(gain).connect(ctx.destination);
  osc.start(at);
  osc.stop(at + attack + decay + 0.02);
  return attack + decay;
}

/** The sound: two notes up, E5 then B5, a small rising pair. Returns its length in seconds. */
export function playTwoUp(ctx: BaseAudioContext, at = ctx.currentTime): number {
  note(ctx, at, { hz: 659.25, peak: 0.1, decay: 0.32 });
  note(ctx, at + 0.13, { hz: 987.77, peak: 0.1, decay: 0.55 });
  return 0.7;
}

type AudioContextClass = typeof AudioContext;
const contextClass = (): AudioContextClass | null => {
  if (typeof window === "undefined") return null;
  const found = window.AudioContext ?? (window as unknown as { webkitAudioContext?: AudioContextClass }).webkitAudioContext;
  return typeof found === "function" ? found : null;
};

/** Whether this browser can make the sound at all. */
export const soundSupported = () => contextClass() !== null;

let context: AudioContext | null = null;
/** The page's one audio context, made on a gesture; null where the browser has none. */
function audio(): AudioContext | null {
  if (context) return context;
  const Class = contextClass();
  if (!Class) return null;
  try {
    context = new Class();
  } catch {
    return null;
  }
  return context;
}

/** Unlocks the sound from a gesture: makes the context and resumes it. */
function unlock(): AudioContext | null {
  const ctx = audio();
  if (ctx && ctx.state === "suspended") void ctx.resume().catch(() => {});
  return ctx;
}

/** Plays the sound now, from a gesture (the switch turned on): the preview, which also unlocks it for later. */
export function previewSound(): boolean {
  const ctx = unlock();
  if (!ctx) return false;
  playTwoUp(ctx);
  return true;
}

export function readSoundOn(): boolean {
  try {
    return window.localStorage.getItem(SOUND_KEY) === "on";
  } catch {
    return false;
  }
}

const listeners = new Set<() => void>();
export function setSoundOn(on: boolean): void {
  try {
    if (on) window.localStorage.setItem(SOUND_KEY, "on");
    else window.localStorage.removeItem(SOUND_KEY);
  } catch {
    /* Kept for this page load only. */
  }
  memory = on;
  for (const listener of [...listeners]) listener();
}
let memory: boolean | null = null;

/** The switch's state, following a change in this tab or another. */
export function useSoundSetting(): [boolean, (on: boolean) => void] {
  const [on, setOn] = useState(() => memory ?? readSoundOn());
  useEffect(() => {
    const update = () => setOn(memory ?? readSoundOn());
    listeners.add(update);
    const onStorage = (event: StorageEvent) => {
      if (event.key !== SOUND_KEY) return;
      memory = null;
      update();
    };
    window.addEventListener("storage", onStorage);
    return () => {
      listeners.delete(update);
      window.removeEventListener("storage", onStorage);
    };
  }, []);
  return [on, useCallback((next: boolean) => setSoundOn(next), [])];
}

/**
 * Whether this tab plays a finished round of `canvas`: it writes its claim, waits for any other tab's to land, and plays only when
 * its own claim stands and no tab claimed the round before it. Storage that cannot be read means this tab plays.
 */
export async function claimRound(canvas: string, storage: Pick<Storage, "getItem" | "setItem"> | null, now = Date.now(), settle = CLAIM_SETTLE_MS): Promise<boolean> {
  if (!storage) return true;
  const token = `${now}:${Math.random().toString(36).slice(2)}`;
  try {
    const before = JSON.parse(storage.getItem(CLAIM_KEY(canvas)) ?? "null") as { at?: number } | null;
    if (before && typeof before.at === "number" && now - before.at < CLAIM_MS) return false;
    storage.setItem(CLAIM_KEY(canvas), JSON.stringify({ at: now, token }));
    await new Promise((done) => setTimeout(done, settle));
    const after = JSON.parse(storage.getItem(CLAIM_KEY(canvas)) ?? "null") as { token?: string } | null;
    return after?.token === token;
  } catch {
    return true;
  }
}

const storageOf = () => {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
};

/**
 * Plays the sound once per finished round of the canvas on screen while it is switched on. Mounted once by the canvas. While it is
 * on, the first press or key on the page unlocks the sound, as a browser requires.
 */
export function useFinishSound(canvas: string): void {
  const [on] = useSoundSetting();
  useEffect(() => {
    if (!on || !soundSupported()) return;
    const gesture = () => unlock();
    window.addEventListener("pointerdown", gesture, { capture: true, once: true });
    window.addEventListener("keydown", gesture, { capture: true, once: true });
    const stop = onRoundFinished((round) => {
      if (round.canvas !== canvas) return;
      const ctx = context;
      /* Still locked: nothing is played and nothing is said. */
      if (!ctx || ctx.state !== "running") return;
      void claimRound(canvas, storageOf()).then((mine) => {
        if (mine && ctx.state === "running") playTwoUp(ctx);
      });
    });
    return () => {
      stop();
      window.removeEventListener("pointerdown", gesture, { capture: true });
      window.removeEventListener("keydown", gesture, { capture: true });
    };
  }, [on, canvas]);
}
