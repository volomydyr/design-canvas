"use client";

/**
 * design-canvas core: questions first, on the page. While the agent waits for the reviewer's answers (its batch of questions,
 * tool/questions.mjs), the Send to Agent button says it needs them, and a press on it opens the first question wherever it is
 * (`openComment`); the line under it says how many. In a question's box, one line says when the agent asked again, or
 * that the question was left for later when the round ended (still answerable: an answer then reaches the agent as a new send).
 *
 * DELETE WITH: the design-canvas/ folder.
 */

import { useSyncExternalStore } from "react";

import { useAgentStatus } from "./agent-status";

/** The button's words while the agent waits for the reviewer's answers: a status, in the white button. */
export const NEEDS_ANSWERS_WORDS = "Needs Your Answers";
/** A question's box after the agent asked about it once more. */
export const ASKED_AGAIN = "Claude asked again";
/** A question's box after the round ended without its answer. */
export const LEFT_FOR_LATER = "Left for later: not answered";


/** The event that asks the canvas to open a comment wherever it is, on any tab or device (canvas-view.tsx listens). */
const OPEN_COMMENT = "design-canvas:open-comment";

/** Asks the canvas to open a comment's box, crossing tab and device as the review row does. */
export function openComment(id: string) {
  window.dispatchEvent(new CustomEvent(OPEN_COMMENT, { detail: { id } }));
}

/** Listens for `openComment`; returns the unsubscribe. */
export function onOpenComment(listener: (id: string) => void): () => void {
  const handle = (event: Event) => {
    const id = (event as CustomEvent<{ id?: unknown }>).detail?.id;
    if (typeof id === "string") listener(id);
  };
  window.addEventListener(OPEN_COMMENT, handle);
  return () => window.removeEventListener(OPEN_COMMENT, handle);
}

/**
 * The questions this page answered, per canvas, whose answer the server took: the button stops asking for them at once, without
 * waiting for the agent's state to be read again; once that state no longer lists one, it is forgotten (`settleAnswered`).
 */
const answeredHere = new Map<string, ReadonlySet<string>>();
const answeredListeners = new Set<() => void>();
const NO_ANSWERS: ReadonlySet<string> = new Set();

/** Records that the server took this page's answer to a note's question. */
export function answeredOnPage(canvas: string, id: string) {
  const was = answeredHere.get(canvas) ?? NO_ANSWERS;
  if (was.has(id)) return;
  answeredHere.set(canvas, new Set([...was, id]));
  for (const listener of answeredListeners) listener();
}

/**
 * Forgets the answers the server no longer lists as open (`open`, the agent's state): its own state says it now, and a question
 * asked later on the same note is asked for again.
 */
export function settleAnswered(canvas: string, open: readonly string[]) {
  const was = answeredHere.get(canvas);
  if (!was) return;
  const still = [...was].filter((id) => open.includes(id));
  if (still.length === was.size) return;
  answeredHere.set(canvas, new Set(still));
  for (const listener of answeredListeners) listener();
}

/** The questions this page answered on a canvas (`answeredOnPage`). */
export function useAnsweredOnPage(canvas: string): ReadonlySet<string> {
  return useSyncExternalStore(
    (listener) => {
      answeredListeners.add(listener);
      return () => answeredListeners.delete(listener);
    },
    () => answeredHere.get(canvas) ?? NO_ANSWERS,
    () => NO_ANSWERS,
  );
}

/** The one line under a question in its box: asked again, or left for later; nothing otherwise. */
export function QuestionBoxLine({ canvas, id }: { canvas: string; id: string }) {
  const status = useAgentStatus(canvas);
  const words = status?.questions?.reminded.includes(id) ? ASKED_AGAIN : status?.questions?.left.includes(id) ? LEFT_FOR_LATER : null;
  if (!words) return null;
  return (
    <p className="mt-1 text-[0.75rem] font-medium leading-snug text-[rgb(182_183_183)]" data-canvas-question-state={words === ASKED_AGAIN ? "asked-again" : "left"}>
      {words}
    </p>
  );
}
