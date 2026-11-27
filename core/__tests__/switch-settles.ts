import { act } from "react";
import { vi } from "vitest";

/* A file that waits on the canvas's real state can take longer than vitest's 5 s default on a loaded machine: the cap rises,
   the waits stay what they are. */
vi.setConfig({ testTimeout: 30_000 });

/**
 * Waits for the canvas to come to rest, on what it says about itself rather than on a fixed delay, so a test reads the same state
 * on a loaded machine as on an idle one: no switch fading or handing on its landing, no note's box waiting to be measured or for
 * the camera (`data-canvas-busy`), no glide running (`data-canvas-moving`), no note box leaving and every open one fully open.
 * Two quiet checks in a row, 20 ms apart; gives up after `limitMs` and lets the test's own expectations say what is wrong.
 */
export async function settled(host: ParentNode, limitMs = 8000): Promise<void> {
  const quiet = () =>
    !host.querySelector("[data-canvas-busy], [data-canvas-moving], [data-canvas-veil], [data-canvas-pin-leaving]") &&
    [...host.querySelectorAll("[data-canvas-pin-open] [data-canvas-note-surface]")].every((one) => one.getAttribute("data-open") === "true");
  const end = Date.now() + limitMs;
  for (let calm = 0; calm < 2 && Date.now() < end; ) {
    await act(async () => new Promise((done) => setTimeout(done, 20)));
    calm = quiet() ? calm + 1 : 0;
  }
}

/** Kept for the tests written against it: a switch under way is waited out like any other motion. */
export const afterSwitch = settled;

/** Waits until `ready()` holds (an element drawn, a value read), up to `limitMs`. */
export async function until(ready: () => unknown, limitMs = 8000): Promise<void> {
  const end = Date.now() + limitMs;
  while (!ready() && Date.now() < end) await act(async () => new Promise((done) => setTimeout(done, 20)));
}

/**
 * Holds the display's frames: a glide asked for meanwhile cannot run, so a test can read the canvas mid-move however fast the
 * machine is. Returns the release, which runs the held frames and gives the display back.
 */
export function holdFrames(): () => void {
  const real = window.requestAnimationFrame;
  const held: FrameRequestCallback[] = [];
  /* A real id, never 0: the camera reads 0 as "no glide running". */
  window.requestAnimationFrame = ((callback: FrameRequestCallback) => held.push(callback)) as typeof window.requestAnimationFrame;
  return () => {
    window.requestAnimationFrame = real;
    for (const callback of held.splice(0)) real(callback);
  };
}
