// @vitest-environment jsdom
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { CanvasComment } from "../types";

(globalThis as { React?: typeof React }).React = React;
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const { AgentRound, frozenAnswer, frozenRead, readStatus, useAgentRound, useHeld, agentMessage } = await import("../agent-status");
const { HandoffButton } = await import("../canvas-handoff");
const { ASKED_AGAIN, LEFT_FOR_LATER, NEEDS_ANSWERS_WORDS, onOpenComment, QuestionBoxLine } = await import("../agent-questions");
const { pageHandoff } = await import("../canvas-handoff");
const { questionsFirstLines } = await import("../questions-first.mjs");

/**
 * Questions first on the page (agent-questions.tsx, the Send button's "answers" state, the freeze letting the batch's questions
 * through): what the button, its hint and menu, and a question's box say, and what the freeze holds or lets through.
 */

const note = (id: string, extra: Partial<CanvasComment> = {}) =>
  ({ id, flowId: "f", screenId: "home", label: "Home", route: "/", state: null, region: { xPct: 1, yPct: 1, wPct: 10, hPct: 10 }, image: `${id}.png`, note: `words of ${id}`, createdAt: "2026-11-20T10:00:00.000Z", handedOffAt: "2026-11-20T10:01:00.000Z", ...extra }) as CanvasComment;
const question = (text: string) => ({ question: { text, at: "2026-11-20T10:05:00.000Z" }, askedFor: "2026-11-20T10:01:00.000Z" });
const working = (questions: { ids: string[]; open: string[]; reminded?: string[]; left?: string[] } | null) =>
  readStatus({ working: true, startedAt: "2026-11-20T10:02:00.000Z", finishedAt: null, step: null, queued: 0, questions: questions && { reminded: [], left: [], ...questions } })!;

describe("the freeze lets the batch's questions through, and nothing else", () => {
  it("a read: the question in a batch note's box shows; its other changes, and every other note, stay held", () => {
    const drawn = [note("c1"), note("c2")];
    const read = [note("c1", { ...question("Which one?"), consumedAt: "x" }), note("c2", question("Not in the batch?"))];
    const through = new Set(["c1"]);
    const shown = frozenRead(drawn, read, through);
    expect(shown[0].question?.text).toBe("Which one?");
    expect(shown[0].consumedAt).toBeUndefined();
    expect(shown[1]).toBe(drawn[1]);
    /* With no batch, as before. */
    expect(frozenRead(drawn, read)).toBe(drawn);
  });

  it("a write's answer (the reviewer's reply in the box): the reply and the question show", () => {
    const drawn = [note("c1", question("Which one?"))];
    const answer = [note("c1", { question: { text: "Which one?", at: "x", reply: { option: null, text: "The left", at: "y" } }, askedFor: "z", handedOffAt: "y" })];
    expect(frozenAnswer(drawn, answer, new Set(["c1"]))[0].question?.reply?.text).toBe("The left");
  });

  it("the held state uses the batch: once asked, the question is drawn and not counted as held", () => {
    const round = new AgentRound("trips");
    const out: { comments?: CanvasComment[]; set?: Function } = {};
    function Host() {
      const [comments, setComments] = useHeld(round, "comments", [] as CanvasComment[]);
      out.comments = comments;
      out.set = setComments;
      return null;
    }
    const host = document.createElement("div");
    const root = createRoot(host);
    act(() => root.render(createElement(Host)));
    act(() => out.set!([note("c1"), note("c2")], "open"));
    round.looked(Date.now(), true);
    round.observe(working({ ids: ["c1"], open: ["c1"] }));
    act(() => out.set!(() => [note("c1", question("Which one?")), note("c2", { consumedAt: "x" })], "read"));
    expect(out.comments![0].question?.text).toBe("Which one?");
    expect(out.comments![1].consumedAt).toBeUndefined();
    expect(round.held.comments).toBe(true);
    act(() => out.set!(() => [note("c1", question("Which one?")), note("c2")], "read"));
    expect(round.held.comments).toBe(false);
    act(() => root.unmount());
  });
});

describe("what the canvas says", () => {
  let host: HTMLDivElement;
  let root: Root;
  let round: InstanceType<typeof AgentRound> | null = null;
  beforeEach(() => {
    window.localStorage.clear();
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ listening: true })));
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  });

  it("the hint's line says how many questions wait", () => {
    expect([agentMessage(working({ ids: ["c1", "c2", "c3"], open: ["c1", "c2", "c3"] }))]).toEqual(["3 questions waiting for your answer"]);
    expect([agentMessage(working({ ids: ["c1", "c2"], open: ["c2"] }))]).toEqual(["1 question waiting for your answer"]);
    expect(agentMessage(working({ ids: ["c1"], open: [] }))).toMatch(/^Working since/);
  });

  it("the button: Needs Your Answers, a press with no ring, opens the first unanswered question; the message says how many", async () => {
    function Host() {
      round = useAgentRound("trips");
      return createElement(HandoffButton, { prompt: { text: "", summary: "Nothing waiting yet", waiting: [] } as never, canvas: "trips", onClearAll: () => {} });
    }
    act(() => root.render(createElement(Host)));
    act(() => round!.observe(working({ ids: ["c1", "c2", "c3"], open: ["c1", "c3"] })));
    const main = host.querySelector("[data-canvas-handoff-send]") as HTMLElement;
    expect(main.textContent).toBe(NEEDS_ANSWERS_WORDS);
    expect(main.getAttribute("data-canvas-handoff-look")).toBe("answers");
    expect(main.tagName).toBe("BUTTON");
    expect(main.querySelector("[data-canvas-work-ring]")).toBeNull();
    expect(document.querySelector("[data-canvas-cut-hint]")?.textContent).toBe("2 questions waiting for your answer");
    const pressed: string[] = [];
    const stop = onOpenComment((id) => pressed.push(id));
    try {
      await act(async () => main.click());
      expect(pressed).toEqual(["c1"]);
      /* The first answered: the next press opens the next one still waiting. */
      act(() => round!.observe(working({ ids: ["c1", "c2", "c3"], open: ["c3"] })));
      await act(async () => (host.querySelector("[data-canvas-handoff-send]") as HTMLElement).click());
      expect(pressed).toEqual(["c1", "c3"]);
    } finally {
      stop();
    }
    /* The last answer sent: Working again. */
    act(() => round!.observe(working({ ids: ["c1", "c2", "c3"], open: [] })));
    expect((host.querySelector("[data-canvas-handoff-send]") as HTMLElement).textContent).toBe("Working");
  });

  it("a question's box: asked again, then left for later; nothing otherwise", () => {
    function Box({ id }: { id: string }) {
      round = useAgentRound("trips");
      return createElement(QuestionBoxLine, { canvas: "trips", id });
    }
    act(() => root.render(createElement(Box, { id: "c2" })));
    act(() => round!.observe(working({ ids: ["c1", "c2"], open: ["c2"] })));
    expect(host.textContent).toBe("");
    act(() => round!.observe(working({ ids: ["c1", "c2"], open: ["c2"], reminded: ["c2"] })));
    expect(host.textContent).toBe(ASKED_AGAIN);
    act(() => round!.observe(readStatus({ working: false, startedAt: "2026-11-20T10:02:00.000Z", finishedAt: "2026-11-20T11:00:00.000Z", questions: { ids: ["c1", "c2"], open: [], reminded: [], left: ["c2"] } })));
    expect(host.textContent).toBe(LEFT_FOR_LATER);
  });
});

describe("Copy carries the questions-first rule, from the one source the waiter uses", () => {
  it("a prompt with something to send ends with the rule; one with nothing has none", () => {
    const declaration = { title: "T", viewport: { w: 1440, h: 900 }, flows: [{ id: "f", title: "F", screens: [{ id: "home", label: "Home", route: "/", kind: "Pages" }], edges: [] }] } as never;
    const sent = pageHandoff({ canvas: "trips", declaration, mapped: false, comments: [note("c1", { handedOffAt: null })], removing: null });
    expect(sent.text.endsWith(`\n\n${questionsFirstLines("trips")}`)).toBe(true);
    const none = pageHandoff({ canvas: "trips", declaration, mapped: false, comments: [], removing: null });
    expect(none.text.includes("Questions first")).toBe(false);
  });
});
