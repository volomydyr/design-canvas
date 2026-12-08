// @vitest-environment jsdom
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { CanvasComment, CanvasShot } from "../types";

(globalThis as { React?: typeof React }).React = React;
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const status = await import("../agent-status");
const { AgentRound, differs, frozenAnswer, frozenMarks, frozenRead, lateSendLine, onRoundFinished, readStatus, sessionEndedLine, useAgentRound, useHeld, agentMessage } = status;
const { COPY_WORDS, HandoffButton, MESSAGE_MS, NO_AGENT_LISTENING, SENT_MS, sendSummary, STATUS_INK, STOPPED_INK, STOPPED_WORDS, stoppedLead } = await import("../canvas-handoff");
const { onOpenComment } = await import("../agent-questions");
const { AgentFinishedNotice, COUNTDOWN_S } = await import("../canvas-place");

/**
 * What the canvas shows while the agent works and when a round is finished (`agent-status.tsx`, the split Send button in
 * canvas-handoff.tsx, the popup in canvas-place.tsx): the freeze, kind by kind, what it holds and what it lets through; the
 * round's end and its offer; the button's words, dot and line; the popup's rules (busy shows nothing, safe counts down, Not Now
 * leaves nothing).
 */

const note = (id: string, extra: Partial<CanvasComment> = {}) =>
  ({
    id,
    flowId: "f",
    screenId: "home",
    label: "Home",
    route: "/",
    state: null,
    region: { xPct: 1, yPct: 1, wPct: 10, hPct: 10 },
    image: `${id}.png`,
    note: `words of ${id}`,
    createdAt: "2026-11-19T10:00:00.000Z",
    handedOffAt: "2026-11-19T10:01:00.000Z",
    ...extra,
  }) as CanvasComment;
const shot = (screenId: string, hash: string) => ({ screenId, hash, file: `${screenId}.webp`, w: 1, h: 1 }) as unknown as CanvasShot;
const working = (extra: Partial<ReturnType<typeof readStatus> & object> = {}) =>
  readStatus({ working: true, startedAt: "2026-11-19T14:02:00.000Z", finishedAt: null, step: null, queued: 0, ...extra })!;
const finished = (at: string) => readStatus({ working: false, startedAt: "2026-11-19T14:02:00.000Z", finishedAt: at, step: null, queued: 0 });

describe("the freeze, kind by kind", () => {
  it("a read holds every comment change the agent made, lets the reviewer's hand-off stamp through, shows no new record and drops none", () => {
    const drawn = [note("c1", { handedOffAt: null }), note("c2"), note("c3")];
    const read = [
      note("c1", { handedOffAt: "2026-11-19T14:05:00.000Z" }),
      note("c2", { consumedAt: "2026-11-19T14:06:00.000Z", shownOn: ["home"] }),
      note("c4"),
    ];
    const kept = frozenRead(drawn, read);
    expect(kept.map((one) => one.id)).toEqual(["c1", "c2", "c3"]);
    expect(kept[0].handedOffAt).toBe("2026-11-19T14:05:00.000Z");
    expect(kept[1].consumedAt).toBeUndefined();
    expect(kept[1]).toBe(drawn[1]);
    expect(frozenRead(drawn, drawn)).toBe(drawn);
    expect(differs("comments", drawn, read)).toBe(true);
    expect(differs("comments", drawn, drawn.map((one) => ({ ...one, handedOffAt: "x" })))).toBe(false);
  });

  it("an answer or a question the agent wrote stays held, and so does a record turning green", () => {
    const drawn = [note("c1"), note("c2")];
    const read = [note("c1", { answer: { text: "Because", at: "x" }, consumedAt: "x" }), note("c2", { question: { text: "Which?", at: "x" } })];
    expect(frozenRead(drawn, read)).toBe(drawn);
  });

  it("a write's answer: the reviewer's change shows, a new record shows, a deleted one goes, and nothing the agent set shows", () => {
    const drawn = [note("c1"), note("c2"), note("c3"), note("c4", { consumedAt: "2026-11-19T13:00:00.000Z", answer: { text: "Old", at: "x" } })];
    const answer = [
      /* The reviewer edited c1 while the agent had just worked it: the words show, the green and the answer do not. */
      note("c1", { note: "new words", editedAt: "y", consumedAt: "2026-11-19T14:06:00.000Z", shownOn: ["home"], answer: { text: "Done", at: "x" }, stale: true }),
      note("c2", { consumedAt: "2026-11-19T14:06:00.000Z", answer: { text: "Done", at: "x" } }),
      note("c5", { handedOffAt: null }),
      /* The reviewer approved c4, drawn worked: it stays worked, with the approval. */
      note("c4", { consumedAt: "2026-11-19T13:00:00.000Z", answer: { text: "Old", at: "x" }, approvedAt: "z" }),
    ];
    const shown = frozenAnswer(drawn, answer);
    expect(shown.map((one) => one.id)).toEqual(["c1", "c2", "c5", "c4"]);
    expect(shown[0].note).toBe("new words");
    expect(shown[0].consumedAt).toBeUndefined();
    expect(shown[0].shownOn).toBeUndefined();
    expect(shown[0].answer).toBeUndefined();
    expect(shown[0].stale).toBeUndefined();
    expect(shown[1]).toBe(drawn[1]);
    expect(shown[2]).toBe(answer[2]);
    expect(shown[3].approvedAt).toBe("z");
    expect(shown[3].consumedAt).toBe("2026-11-19T13:00:00.000Z");
    /* A dismissal with new words reopens a worked note: the cleared fields follow the reviewer's write. */
    const reopened = frozenAnswer([drawn[3]], [note("c4", { note: "still wrong", history: [{ note: "words of c4", at: "w", answer: "Old" }], consumedAt: null, answer: null })])[0];
    expect(reopened.consumedAt).toBeNull();
    expect(reopened.answer).toBeNull();
    /* A reply in the box is the reviewer's; a question the agent changed meanwhile keeps its drawn words. */
    const asked = note("c1", { question: { text: "Which?", at: "x" } });
    const replied = frozenAnswer([asked], [note("c1", { question: { text: "Which one, then?", at: "x2", reply: { option: 1, text: null, at: "y" } } })])[0];
    expect(replied.question?.reply?.option).toBe(1);
    expect(replied.question?.text).toBe("Which?");
    /* A question the agent asked mid-round never shows through a write of the reviewer's on the same note. */
    expect(frozenAnswer([note("c1")], [note("c1", { note: "edited", question: { text: "Which?", at: "x" } })])[0].question).toBeUndefined();
    /* Clear All: the answer holds nothing. */
    expect(frozenAnswer(drawn, [])).toEqual([]);
  });

  it("marks: none added or changed while frozen; one the reviewer cleared goes", () => {
    const drawn = { home: "new", cart: "changed" } as Record<string, "new" | "changed">;
    expect(frozenMarks(drawn, { home: "new", cart: "changed", list: "new" })).toBe(drawn);
    expect(frozenMarks(drawn, { home: "changed", list: "new" })).toEqual({ home: "new" });
  });

  it("pictures differ by their content, not by the object", () => {
    const one = { home: shot("home", "a") };
    expect(differs("pictures", one, { home: shot("home", "a") })).toBe(false);
    expect(differs("pictures", one, { home: shot("home", "b") })).toBe(true);
    expect(differs("pictures", one, { ...one, cart: shot("cart", "c") })).toBe(true);
  });
});

/** A component holding the three held states as canvas-view does, its setters exposed. */
function heldHost(round: InstanceType<typeof AgentRound>) {
  const out: Record<string, unknown> = {};
  function Host() {
    const [comments, setComments] = useHeld(round, "comments", [] as CanvasComment[]);
    const [marks, setMarks] = useHeld(round, "marks", {} as Record<string, "new" | "changed">);
    const [shots, setShots] = useHeld(round, "pictures", null as Record<string, CanvasShot> | null);
    Object.assign(out, { comments, setComments, marks, setMarks, shots, setShots });
    return null;
  }
  return { Host, out: out as { comments: CanvasComment[]; marks: Record<string, string>; shots: Record<string, CanvasShot> | null; setComments: Function; setMarks: Function; setShots: Function } };
}

describe("the held states as the canvas uses them", () => {
  let host: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  it("opened while the agent works: what is on disk shows, then reads are held and recorded as held, and the reviewer's writes show", () => {
    const round = new AgentRound("trips");
    const { Host, out } = heldHost(round);
    act(() => root.render(createElement(Host)));
    round.observe(working());
    act(() => {
      out.setShots({ home: shot("home", "a") }, "open");
      out.setMarks({ home: "new" }, "open");
      out.setComments([note("c1"), note("c2")], "open");
    });
    expect(Object.keys(out.shots!)).toEqual(["home"]);
    expect(round.holds()).toBe(true);
    /* The agent recaptures, marks a screen and works a note. */
    act(() => {
      out.setShots(() => ({ home: shot("home", "b") }), "read");
      out.setMarks(() => ({ home: "new", cart: "changed" }), "read");
      out.setComments(() => [note("c1", { consumedAt: "x" }), note("c2")], "read");
    });
    expect(out.shots!.home.hash).toBe("a");
    expect(out.marks).toEqual({ home: "new" });
    expect(out.comments[0].consumedAt).toBeUndefined();
    expect(round.held).toEqual({ pictures: true, marks: true, comments: true, list: false });
    /* The watcher starting over (another canvas's screen list changed) is no opening: its first read is held too. */
    round.looked(Date.now(), true);
    act(() => out.setShots(() => ({ home: shot("home", "c") }), "open"));
    expect(out.shots!.home.hash).toBe("a");
    /* The reviewer writes a note: the answer carries it, and the agent's change to c1 stays held. */
    act(() => out.setComments([note("c1", { consumedAt: "x" }), note("c2"), note("c3", { handedOffAt: null })]));
    expect(out.comments.map((one) => one.id)).toEqual(["c1", "c2", "c3"]);
    expect(out.comments[0].consumedAt).toBeUndefined();
    /* A local change (an approval shown before its write answers) shows as it is. */
    act(() => out.setComments((was: CanvasComment[]) => was.map((one) => (one.id === "c2" ? { ...one, approvedAt: "now" } : one))));
    expect(out.comments[1].approvedAt).toBe("now");
    /* Mark All Seen: the cleared mark goes, the agent's new one stays out. */
    act(() => out.setMarks({ cart: "changed" }));
    expect(out.marks).toEqual({});
  });

  it("not working: every read shows at once, as before", () => {
    const round = new AgentRound("trips");
    const { Host, out } = heldHost(round);
    act(() => root.render(createElement(Host)));
    round.observe(finished("2026-11-19T13:00:00.000Z"));
    act(() => out.setShots({ home: shot("home", "a") }, "open"));
    act(() => out.setShots(() => ({ home: shot("home", "b") }), "read"));
    expect(out.shots!.home.hash).toBe("b");
    act(() => out.setComments(() => [note("c1", { consumedAt: "x" })], "read"));
    expect(out.comments[0].consumedAt).toBe("x");
    expect(round.held.pictures).toBe(false);
  });
});

describe("the round's end", () => {
  it("nothing changed: no offer, the freeze ends, and the finish is told with changed false", () => {
    const round = new AgentRound("trips");
    const told: Array<{ canvas: string; changed: boolean }> = [];
    const stop = onRoundFinished((one) => told.push(one));
    try {
      round.observe(working());
      expect(round.frozen).toBe(true);
      round.observe(finished("2026-11-19T14:30:00.000Z"));
      const seen = round.endSeenAt!;
      /* A look begun before the end was seen settles nothing. */
      round.looked(seen - 1);
      expect(round.endSeenAt).not.toBeNull();
      /* Nor one before the screen list was compared since. */
      round.looked(seen + 10);
      expect(round.endSeenAt).not.toBeNull();
      round.list(false, seen + 5);
      round.looked(seen + 10);
      expect(round.offer).toBe(false);
      expect(round.frozen).toBe(false);
      expect(told).toEqual([{ canvas: "trips", changed: false }]);
    } finally {
      stop();
    }
  });

  it("something held: the refresh is offered; Not Now keeps the page as it was; the next finished round offers again", () => {
    const round = new AgentRound("trips");
    const told: boolean[] = [];
    const stop = onRoundFinished((one) => told.push(one.changed));
    try {
      round.observe(working());
      round.heldNow("pictures", true);
      round.observe(finished("2026-11-19T14:30:00.000Z"));
      round.list(false, round.endSeenAt! + 1);
      round.looked(round.endSeenAt! + 2);
      expect(round.offer).toBe(true);
      round.decline();
      expect(round.offer).toBe(false);
      expect(round.frozen).toBe(true);
      /* The next round. */
      round.observe(working({ startedAt: "2026-11-19T14:40:00.000Z" }));
      round.observe(finished("2026-11-19T14:50:00.000Z"));
      round.list(false, round.endSeenAt! + 1);
      round.looked(round.endSeenAt! + 2);
      expect(round.offer).toBe(true);
      expect(told).toEqual([true, true]);
    } finally {
      stop();
    }
  });

  it("a changed screen list alone offers the refresh", () => {
    const round = new AgentRound("trips");
    round.observe(working());
    round.observe(finished("2026-11-19T14:30:00.000Z"));
    round.list(true, round.endSeenAt! + 1);
    round.looked(round.endSeenAt! + 2);
    expect(round.offer).toBe(true);
  });

  it("opened after a round ended: that end is no news; a page never sees work it did not see begin or end", () => {
    const round = new AgentRound("trips");
    round.observe(finished("2026-11-19T14:30:00.000Z"));
    expect(round.frozen).toBe(false);
    round.observe(finished("2026-11-19T14:30:00.000Z"));
    expect(round.endSeenAt).toBeNull();
    /* A whole round between two looks still freezes and settles. */
    round.observe(finished("2026-11-19T15:00:00.000Z"));
    expect(round.frozen).toBe(true);
    expect(round.endSeenAt).not.toBeNull();
  });
});

describe("the one message", () => {
  const time = (at: string) => new Intl.DateTimeFormat("en-GB", { hour: "numeric", minute: "2-digit" }).format(new Date(at));
  it("one thing at a time: the step with its count, else since when; comments sent meanwhile never; nothing when not working", () => {
    const at = "2026-11-19T14:02:00.000Z";
    const now = Date.parse("2026-11-19T14:03:00.000Z");
    expect(agentMessage(working(), "en-GB", now)).toBe(`Working since ${time(at)}`);
    expect(agentMessage(working({ step: { text: "Capturing screens", done: 12, total: 40, at } }), "en-GB", now)).toBe("Capturing screens, 12 of 40");
    expect(agentMessage(working({ step: { text: "Exploring the app", at }, queued: 2 }), "en-GB", now)).toBe("Exploring the app");
    expect(agentMessage(finished(at), "en-GB")).toBeNull();
    expect(agentMessage(null)).toBeNull();
    expect(/\d{1,2}:\d{2}\s?(AM|PM)/i.test(agentMessage(working(), "en-US")!)).toBe(true);
    expect(agentMessage(working({ questions: { ids: ["c1"], open: ["c1"], reminded: [], left: [] } }), "en-GB", now)).toBe("1 question waiting for your answer");
  });

  it("says Last update alone once the last report is over two minutes old, never earlier than the start", () => {
    const at = (iso: string) => working({ step: { text: "Capturing screens", done: 3, total: 8, at: iso } });
    expect(agentMessage(at("2026-11-19T14:40:00.000Z"), "en-GB", Date.parse("2026-11-19T14:41:00.000Z"))).toBe("Capturing screens, 3 of 8");
    expect(agentMessage(at("2026-11-19T14:40:00.000Z"), "en-GB", Date.parse("2026-11-19T14:42:01.000Z"))).toBe(`Last update ${time("2026-11-19T14:40:00.000Z")}`);
    /* A report stamped before the work began reads as the start. */
    expect(agentMessage(at("2026-11-19T13:00:00.000Z"), "en-GB", Date.parse("2026-11-19T18:00:00.000Z"))).toBe(`Last update ${time("2026-11-19T14:02:00.000Z")}`);
    /* No report at all: since when, however long the silence. */
    expect(agentMessage(working(), "en-GB", Date.parse("2026-11-19T18:00:00.000Z"))).toBe(`Working since ${time("2026-11-19T14:02:00.000Z")}`);
  });

  it("a session that ended mid-work: only when it ended, and only to a page that saw the work", () => {
    const ended = readStatus({ working: false, startedAt: "2026-11-19T14:02:00.000Z", finishedAt: null, sessionEndedAt: "2026-11-19T23:42:00.000Z" })!;
    expect(ended.working).toBe(false);
    const time = new Intl.DateTimeFormat("en-GB", { hour: "numeric", minute: "2-digit" }).format(new Date("2026-11-19T23:42:00.000Z"));
    expect(sessionEndedLine(ended.sessionEndedAt!, "en-GB")).toBe(`Claude's session ended at ${time}. Paste the prompt into your chat`);
    /* A server that says working and ended at once is not working. */
    expect(readStatus({ working: true, startedAt: "2026-11-19T14:02:00.000Z", sessionEndedAt: "2026-11-19T23:42:00.000Z" })?.working).toBe(false);
    const saw = new AgentRound("trips");
    saw.observe(working());
    saw.heldNow("pictures", true);
    saw.observe(ended);
    expect(saw.status?.sessionEndedAt).toBe("2026-11-19T23:42:00.000Z");
    /* No finished round: nothing is offered, and the page stays frozen until a reload. */
    saw.list(false, Date.now() + 10);
    saw.looked(Date.now() + 20);
    expect(saw.offer).toBe(false);
    expect(saw.frozen).toBe(true);
    /* A page opened after it ended (a reload) holds nothing. */
    const fresh = new AgentRound("trips");
    fresh.observe(ended);
    /* It is said to every page now (Agent Stopped), but the freeze is only a page's that saw the work. */
    expect(fresh.status?.sessionEndedAt).toBe("2026-11-19T23:42:00.000Z");
    expect(agentMessage(fresh.status)).toBeNull();
    expect(fresh.frozen).toBe(false);
  });

  it("reads the comments sent while working: joined to the round in progress, or right after it", () => {
    expect(working({ late: { joined: 2, after: 0 } }).late).toEqual({ joined: 2, after: 0 });
    expect(working({ late: { joined: 0, after: 1 } }).late).toEqual({ joined: 0, after: 1 });
    expect(working({ late: { joined: 1, after: 3 } }).late).toEqual({ joined: 1, after: 3 });
    expect(working({}).late).toBeNull();
    expect(working({ late: { joined: 0, after: 0 } }).late).toBeNull();
    expect(working({ late: { joined: "2", after: -1 } }).late).toBeNull();
    expect(finished("2026-11-19T14:30:00.000Z")?.late ?? null).toBeNull();
    expect(readStatus({ working: false, startedAt: "2026-11-19T14:02:00.000Z", late: { joined: 2, after: 0 } })?.late).toBeNull();
  });

  it("reads the server defensively: anything else is not working", () => {
    expect(readStatus(null)).toBeNull();
    expect(readStatus({ comments: [] })?.working).toBe(false);
    expect(readStatus({ working: true })?.working).toBe(false);
    expect(readStatus({ working: true, startedAt: "x" })?.working).toBe(false);
    expect(readStatus({ working: true, startedAt: "2026-11-19T14:02:00Z", step: { text: "  ", done: 1, total: 2 } })?.step).toBeNull();
    expect(readStatus({ working: true, startedAt: "2026-11-19T14:02:00Z", step: { text: "Capturing screens", done: 50, total: 40 } })?.step?.done).toBe(40);
  });
});

type Prompt = Parameters<typeof HandoffButton>[0]["prompt"];
const promptOf = (ids: string[]) =>
  ({
    text: `Act on all ${ids.length} design comment(s)`,
    summary: `${ids.length} comment${ids.length === 1 ? "" : "s"} to send`,
    /* Written by the reviewer and carried by no send yet (`handedOffAt: null`). */
    waiting: ids.map((id) => ({ id, createdAt: "2026-11-09T10:00:00Z", handedOffAt: null })),
  }) as unknown as Prompt;

describe("Send to Agent, one rule: what the reviewer can do now, a ring while the agent is busy, Copy when no agent can take it", () => {
  let host: HTMLDivElement;
  let root: Root;
  let round: InstanceType<typeof AgentRound> | null = null;
  beforeEach(() => {
    window.localStorage.clear();
    vi.useFakeTimers();
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });
  function Host({ ids }: { ids: string[] }) {
    round = useAgentRound("trips");
    return createElement(HandoffButton, { prompt: promptOf(ids), canvas: "trips", onClearAll: () => {} });
  }
  const render = (ids: string[]) => act(() => root.render(createElement(Host, { ids })));
  const main = () => host.querySelector("[data-canvas-handoff-send]") as HTMLButtonElement;
  const words = () => main().textContent?.trim();
  const look = () => main().getAttribute("data-canvas-handoff-look");
  const menu = () => host.querySelector("[data-canvas-send-menu]");
  const arrow = () => host.querySelector('[aria-label="More send options"]') as HTMLButtonElement;
  const summary = () => host.querySelector("[data-canvas-send-summary]")?.textContent;
  const rows = () => [...host.querySelectorAll("[data-canvas-send-menu] button")].map((one) => one.textContent?.trim());
  const message = () => document.querySelector("[data-canvas-cut-hint]")?.textContent || null;
  const hover = async () => {
    act(() => main().dispatchEvent(new Event("pointerover", { bubbles: true })));
    act(() => (main().tagName === "BUTTON" ? main().focus() : arrow().focus()));
    await act(async () => vi.advanceTimersByTime(50));
    return message();
  };
  const idle = (extra = {}) => readStatus({ working: false, listening: true, startedAt: null, finishedAt: null, ...extra })!;
  const answering = (body: Record<string, unknown> | null) =>
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => (body ? Response.json({ at: new Date().toISOString(), ...body }) : new Response("no", { status: 500 }))),
    );

  it("(1) comments to send and an agent listening: Send to Agent with the count, semibold, a press; no ring", () => {
    answering({ listening: true });
    render(["c1", "c2"]);
    act(() => round!.observe(idle()));
    expect(words()).toBe("Send to Claude2");
    expect(look()).toBe("send");
    expect(main().tagName).toBe("BUTTON");
    expect(main().className).toContain("font-semibold");
    expect(host.querySelector("[data-canvas-work-ring]")).toBeNull();
  });

  it("(1) while the agent works: Send to Agent with the count and the ring; the ring spins until a report carries a count, then fills", () => {
    answering({ listening: false });
    render(["c1", "c2", "c3"]);
    act(() => round!.observe(working()));
    expect(words()).toBe("Send to Claude3");
    expect(main().getAttribute("data-canvas-handoff-send")).toBe("working-send");
    expect(host.querySelector("[data-canvas-work-ring]")?.getAttribute("data-canvas-work-ring")).toBe("spinning");
    act(() => round!.observe(working({ step: { text: "Capturing screens", done: 3, total: 8, at: null } })));
    const ring = host.querySelector("[data-canvas-work-ring]");
    expect(ring?.getAttribute("data-canvas-work-ring")).toBe("filled");
    expect(ring?.getAttribute("data-canvas-work-share")).toBe("0.375");
    act(() => round!.observe(working({ step: { text: "Checking the canvas", at: null } })));
    expect(host.querySelector("[data-canvas-work-ring]")?.getAttribute("data-canvas-work-ring")).toBe("spinning");
    expect(document.querySelector("[data-canvas-working-dot]")).toBeNull();
  });

  it("(2) a press: the pressed words until the answer, then Sent with a check for a moment, then the pressed button again; the message says what the agent does", async () => {
    let answer = () => {};
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>((done) => (answer = () => done(Response.json({ listening: false }))))));
    render(["c1"]);
    act(() => round!.observe(working({ step: { text: "Capturing screens", done: 3, total: 8, at: null } })));
    await act(async () => main().click());
    expect(words()).toBe("Send to Claude1");
    await act(async () => answer());
    await act(async () => vi.advanceTimersByTime(20));
    expect(words()).toMatch(/^Sent to Claude\d*$/);
    expect(main().querySelector("svg")).not.toBeNull();
    expect(menu()).toBeNull();
    /* A send taken while the agent works: the message shows by itself. */
    expect(message()).toBe("Capturing screens, 3 of 8");
    await act(async () => vi.advanceTimersByTime(SENT_MS + 50));
    expect(words()).toBe("Send to Claude1");
    expect(host.querySelector("[data-canvas-work-ring]")).not.toBeNull();
    await act(async () => vi.advanceTimersByTime(MESSAGE_MS));
    expect(message()).toBeNull();
    await act(async () => arrow().click());
    expect(summary()).toBe("Sent: 1 comment");
    expect(host.textContent?.includes("Queued")).toBe(false);
  });

  it("(3) the agent works and nothing new waits: Working, a status with the ring; the menu is the canvas menu: summary and Copy Prompt; nothing unsent, so no Clear Unsent", async () => {
    answering({ listening: true });
    render([]);
    act(() => round!.observe(working({ step: { text: "Capturing screens", done: 12, total: 40, at: null } })));
    expect(words()).toBe("Working");
    expect(look()).toBe("working");
    expect(main().tagName).toBe("SPAN");
    expect(main().className).toContain(STATUS_INK);
    expect(host.querySelector("[data-canvas-work-ring]")).not.toBeNull();
    expect(await hover()).toBe("Capturing screens, 12 of 40");
    await act(async () => arrow().click());
    expect(summary()).toBe("Nothing to send");
    expect(rows()).toEqual(["Copy Prompt"]);
    expect(host.querySelector("[data-canvas-send-menu] p")).toBeNull();
  });

  it("Clear Unsent: only what was never sent, asked once by name, counted as the summary counts; gone once everything went", async () => {
    answering({ listening: true });
    const cleared = vi.fn();
    const waiting = [
      { id: "c1", createdAt: "2026-11-09T10:00:00Z", handedOffAt: null },
      { id: "c2", createdAt: "2026-11-09T10:00:00Z", kind: "note", handedOffAt: null },
      { id: "c3", createdAt: "2026-11-09T10:00:00Z", kind: "dislike", handedOffAt: null },
    ];
    const show = (list: typeof waiting) =>
      act(() => root.render(createElement(HandoffButton, { prompt: { text: "", summary: "", waiting: list } as never, canvas: "trips", onClearAll: cleared })));
    show(waiting);
    await act(async () => arrow().click());
    expect(summary()).toBe("2 comments and 1 dislike to send");
    expect(rows()).toEqual(["Copy Prompt", "Clear Unsent"]);
    await act(async () => (host.querySelector("[data-canvas-send-clear]") as HTMLButtonElement).click());
    expect(rows()).toEqual(["Copy Prompt", "Clear 2 unsent comments and 1 dislike?"]);
    expect(cleared).not.toHaveBeenCalled();
    await act(async () => (host.querySelector("[data-canvas-send-clear]") as HTMLButtonElement).click());
    expect(cleared).toHaveBeenCalledTimes(1);
    /* After a send, what waits went to the agent: the menu holds what was sent and Copy Prompt only. */
    const fetchSent = vi.fn(async () => Response.json({ at: new Date().toISOString(), listening: true }));
    vi.stubGlobal("fetch", fetchSent);
    show(waiting);
    await act(async () => main().click());
    await act(async () => vi.advanceTimersByTime(50));
    await act(async () => arrow().click());
    await act(async () => vi.advanceTimersByTime(50));
    expect(summary()).toMatch(/^Sent: /);
    expect(rows()).toEqual(["Copy Prompt"]);
  });

  it("(4) questions wait: Needs Your Answers even with new comments; a press opens the first question; the menu sends the new ones", async () => {
    answering({ listening: true });
    const opened: string[] = [];
    const stop = onOpenComment((id) => opened.push(id));
    try {
      render(["c4", "c5"]);
      act(() => round!.observe(working({ questions: { ids: ["c1", "c2"], open: ["c2"], reminded: [], left: [] } })));
      expect(words()).toBe("Needs Your Answers");
      expect(look()).toBe("answers");
      /* Questions waiting: the message shows by itself. */
      expect(message()).toBe("1 question waiting for your answer");
      await act(async () => main().click());
      expect(opened).toEqual(["c2"]);
      await act(async () => arrow().click());
      expect(summary()).toBe("2 comments to send");
      expect(rows()).toEqual(["Send 2 New Comments", "Copy Prompt", "Clear Unsent"]);
    } finally {
      stop();
    }
  });

  it("(5) no agent listening, known before a press: Copy Prompt with the count; the message says so by itself; a press copies", async () => {
    answering({ listening: true });
    const writeText = vi.fn(async () => undefined);
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    render(["c1", "c2"]);
    act(() => round!.observe(idle({ listening: false })));
    expect(words()).toBe(`${COPY_WORDS}2`);
    expect(look()).toBe("copy");
    expect(message()).toBe(NO_AGENT_LISTENING);
    await act(async () => vi.advanceTimersByTime(MESSAGE_MS + 50));
    expect(message()).toBeNull();
    expect(await hover()).toBe(NO_AGENT_LISTENING);
    await act(async () => main().click());
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(words()).toBe("Prompt Copied");
    await act(async () => vi.advanceTimersByTime(2100));
    expect(words()).toBe(`${COPY_WORDS}2`);
    await act(async () => arrow().click());
    /* Copied is handed over through the chat: nothing left unsent to clear. */
    expect(rows()).toEqual(["Copy Prompt"]);
    act(() => round!.observe(idle({ listening: true })));
    expect(words()).toBe("Send to Claude2");
  });

  it("(6) the session ended mid-round: Agent Stopped in the failure color with its icon; the line says why; a press opens the menu", async () => {
    answering({ listening: false });
    const writeText = vi.fn(async () => undefined);
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    render(["c1"]);
    act(() => round!.observe(working()));
    act(() => round!.observe(readStatus({ working: false, listening: false, startedAt: "2026-11-19T14:02:00.000Z", sessionEndedAt: "2026-11-19T23:42:00.000Z" })!));
    expect(words()).toBe(STOPPED_WORDS);
    expect(look()).toBe("stopped");
    expect(main().tagName).toBe("BUTTON");
    /* The icon in the failure color; the words in the button's own ink, as Send to Agent's. */
    const icon = main().querySelector("[data-canvas-stopped-icon]") as HTMLElement;
    expect(icon.className).toContain(STOPPED_INK);
    expect(icon.querySelector("svg")).not.toBeNull();
    expect(main().innerHTML.split(STOPPED_INK).length).toBe(2);
    expect(icon.textContent).toBe("");
    const line = /^Claude's session ended at \d{1,2}:\d{2}( ?[AP]M)?, before the round was done\. Paste the prompt into your chat to finish it$/;
    expect(message()).toMatch(line);
    await act(async () => main().click());
    expect(menu()).not.toBeNull();
    expect(summary()).toMatch(line);
    expect(rows()).toEqual(["Copy Prompt", "Clear Unsent"]);
    await act(async () => (host.querySelector("[data-canvas-send-copy]") as HTMLButtonElement).click());
    const copied = writeText.mock.calls[0]?.[0] as string;
    expect(copied.startsWith("An earlier Claude session on this canvas ended at 2026-11-19T23:42:00.000Z before its round was done. Continue that round now")).toBe(true);
    expect(copied).toContain("Act on all 1 design comment(s)");
  });

  it("(6) Agent Stopped on a page that never saw the work (a reload), and only for a round in progress", () => {
    answering({ listening: false });
    render(["c1"]);
    act(() => round!.observe(readStatus({ working: false, listening: false, startedAt: "2026-11-19T14:02:00.000Z", sessionEndedAt: "2026-11-19T23:42:00.000Z" })!));
    expect(words()).toBe(STOPPED_WORDS);
    /* A new session started work: the round goes on, nothing stopped. */
    act(() => round!.observe(working({ startedAt: "2026-11-20T09:00:00.000Z" })));
    expect(words()).toBe("Send to Claude1");
    /* Ended after its round finished: no round in progress, the earlier Copy Prompt with its line. */
    act(() => round!.observe(readStatus({ working: false, listening: false, startedAt: "2026-11-19T14:02:00.000Z", finishedAt: "2026-11-19T15:00:00.000Z", sessionEndedAt: "2026-11-19T23:42:00.000Z" })!));
    expect(words()).toBe(`${COPY_WORDS}1`);
    expect(message()).toMatch(/^Claude's session ended at \d{1,2}:\d{2}( ?[AP]M)?\. Paste the prompt into your chat$/);
  });

  it("the prompt's opening for a stopped agent names what it had already worked", () => {
    expect(stoppedLead("2026-11-19T23:42:00.000Z", [])).not.toContain("marked");
    expect(stoppedLead("2026-11-19T23:42:00.000Z", ["c4", "c7"])).toContain("It had already marked c4, c7 as worked, but their round never passed");
  });

  it("(5) learned only at the press (no listener, or the server refused): Copy Prompt, nothing opens by itself", async () => {
    answering({ listening: false });
    render(["c1"]);
    await act(async () => main().click());
    await act(async () => vi.advanceTimersByTime(20));
    expect(words()).toBe(`${COPY_WORDS}1`);
    expect(menu()).toBeNull();
    answering(null);
    render(["c1", "c2"]);
    act(() => round!.observe(idle({ listening: true })));
    await act(async () => main().click());
    await act(async () => vi.advanceTimersByTime(20));
    expect(words()).toBe(`${COPY_WORDS}2`);
    expect(await hover()).toMatch(/^The canvas server refused it/);
  });

  it("a send while the agent works: Sent for a moment, then the line says what became of it, alone, for its moment", async () => {
    answering({ listening: false });
    render(["c1", "c2"]);
    act(() => round!.observe(working({ step: { text: "Capturing screens", done: 3, total: 8, at: null } })));
    await act(async () => main().click());
    await act(async () => vi.advanceTimersByTime(20));
    expect(words()).toMatch(/^Sent to Claude\d*$/);
    await act(async () => vi.advanceTimersByTime(MESSAGE_MS + 50));
    const late = (joined: number, after: number) =>
      readStatus({ working: true, startedAt: "2026-11-20T09:50:00.000Z", step: { text: "Capturing screens", done: 3, total: 8 }, late: { joined, after } })!;
    /* The round's count of joined comments rises by two. */
    act(() => round!.observe(late(2, 0)));
    expect(message()).toBe("2 comments added to the round in progress");
    await act(async () => vi.advanceTimersByTime(MESSAGE_MS + 50));
    expect(message()).toBeNull();
    /* Its moment over, the line is back to what the agent does; nothing new is said while nothing rises. */
    expect(await hover()).toBe("Capturing screens, 3 of 8");
    act(() => round!.observe(late(2, 0)));
    expect(await hover()).toBe("Capturing screens, 3 of 8");
    /* One more taken right after the round. */
    act(() => round!.observe(late(2, 1)));
    expect(message()).toBe("Claude takes it right after this round");
    await act(async () => vi.advanceTimersByTime(MESSAGE_MS + 50));
    /* Both rise at once: the after line, with its own rise. */
    act(() => round!.observe(late(3, 3)));
    expect(message()).toBe("Claude takes 2 comments right after this round");
    expect(host.textContent?.includes("Queued")).toBe(false);
  });

  it("the two lines for comments sent while the agent works, and the field read only while it works", () => {
    const at = "2026-11-20T10:00:00.000Z";
    expect(lateSendLine("joined", 1)).toBe("Added to the round in progress");
    expect(lateSendLine("joined", 2)).toBe("2 comments added to the round in progress");
    expect(lateSendLine("after", 1)).toBe("Claude takes it right after this round");
    expect(lateSendLine("after", 3)).toBe("Claude takes 3 comments right after this round");
    expect(readStatus({ working: true, startedAt: at, late: { joined: 2, after: -1 } })?.late).toEqual({ joined: 2, after: 0 });
    expect(readStatus({ working: false, startedAt: at, late: { joined: 2, after: 1 } })?.late).toBeNull();
    expect(readStatus({ working: true, startedAt: at })?.late).toBeNull();
  });

  it("the summary in counts and words", () => {
    const of = (kinds: Array<string | undefined>) => sendSummary(kinds.map((kind) => ({ kind }) as never));
    expect(of([undefined, undefined, undefined])).toBe("3 comments");
    expect(of([undefined, undefined, undefined, "dislike"])).toBe("3 comments and 1 dislike");
    expect(of(["note", "like", "like", "dislike"])).toBe("1 comment, 2 likes and 1 dislike");
  });
});

describe("the popup when a round is finished", () => {
  let host: HTMLDivElement;
  let root: Root;
  let round: InstanceType<typeof AgentRound> | null = null;
  const reload = vi.fn();
  beforeEach(() => {
    vi.useFakeTimers();
    reload.mockReset();
    window.sessionStorage.clear();
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    document.body.querySelectorAll("[data-test-busy]").forEach((one) => one.remove());
    vi.useRealTimers();
  });
  function Host() {
    round = useAgentRound("trips");
    return createElement(AgentFinishedNotice, { canvas: "trips", reload });
  }
  const popup = () => document.querySelector("[data-canvas-finished]");
  const cover = () => document.querySelector("[data-canvas-refreshing]");
  /** Mounted, with a round that worked, changed pictures and finished. */
  const offered = async () => {
    act(() => root.render(createElement(Host)));
    act(() => {
      round!.observe(working());
      round!.heldNow("pictures", true);
      round!.observe(finished("2026-11-19T14:30:00.000Z"));
      round!.list(false, round!.endSeenAt! + 1);
      round!.looked(round!.endSeenAt! + 2);
    });
    expect(round!.offer).toBe(true);
    await act(async () => vi.advanceTimersByTime(300));
  };

  it("safe: it says the agent finished and counts 3, 2, 1, then the refresh line shows and the page reloads", async () => {
    await offered();
    expect(popup()?.textContent).toBe(`Claude finishedRefreshing in ${COUNTDOWN_S}Not Now`);
    expect((popup() as HTMLElement).className).toContain("bottom-6");
    expect((popup() as HTMLElement).className).toContain("left-6");
    await act(async () => vi.advanceTimersByTime(1000));
    expect(popup()?.textContent).toContain("Refreshing in 2");
    await act(async () => vi.advanceTimersByTime(1000));
    expect(popup()?.textContent).toContain("Refreshing in 1");
    await act(async () => vi.advanceTimersByTime(1000));
    expect(cover()?.textContent).toBe("Loading what Claude changed");
    expect(window.sessionStorage.getItem("design-canvas:refreshing:trips")).not.toBeNull();
    expect(reload).not.toHaveBeenCalled();
    await act(async () => vi.advanceTimersByTime(1000));
    expect(reload).toHaveBeenCalledTimes(1);
  });

  for (const [what, make] of [
    ["a comment box open, Comment mode or a draft (the view says so)", () => round!.setViewBusy(true)],
    ["a menu open", () => {
      const one = document.createElement("button");
      one.setAttribute("aria-expanded", "true");
      one.dataset.testBusy = "";
      document.body.append(one);
    }],
    ["Hold to See Before held", () => {
      const one = document.createElement("button");
      one.setAttribute("data-canvas-hold", "");
      one.setAttribute("aria-pressed", "true");
      one.dataset.testBusy = "";
      document.body.append(one);
    }],
    ["a comment being written", () => {
      const one = document.createElement("textarea");
      one.dataset.testBusy = "";
      document.body.append(one);
      one.focus();
    }],
    ["a drag in progress", () => window.dispatchEvent(new Event("pointerdown"))],
  ] as const) {
    it(`busy (${what}): nothing shows, and it shows once that ends`, async () => {
      act(() => root.render(createElement(Host)));
      make();
      await offered();
      await act(async () => vi.advanceTimersByTime(4000));
      expect(popup()).toBeNull();
      expect(reload).not.toHaveBeenCalled();
      act(() => {
        round!.setViewBusy(false);
        document.body.querySelectorAll("[data-test-busy]").forEach((one) => one.remove());
        window.dispatchEvent(new Event("pointerup"));
      });
      await act(async () => vi.advanceTimersByTime(400));
      expect(popup()?.textContent).toContain(`Refreshing in ${COUNTDOWN_S}`);
    });
  }

  it("the tab hidden: nothing shows", async () => {
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
    try {
      await offered();
      await act(async () => vi.advanceTimersByTime(4000));
      expect(popup()).toBeNull();
      expect(reload).not.toHaveBeenCalled();
    } finally {
      delete (document as unknown as Record<string, unknown>).visibilityState;
    }
  });

  it("Not Now: the popup goes and nothing stays; no refresh follows", async () => {
    await offered();
    const button = document.querySelector("[data-canvas-not-now]") as HTMLButtonElement;
    expect(button.textContent).toBe("Not Now");
    act(() => button.click());
    await act(async () => vi.advanceTimersByTime(5000));
    expect(popup()).toBeNull();
    expect(cover()).toBeNull();
    expect(document.querySelector("[data-canvas-changed]")).toBeNull();
    expect(reload).not.toHaveBeenCalled();
    expect(round!.frozen).toBe(true);
  });

  it("busy in the middle of the countdown: it goes, and comes back from 3", async () => {
    await offered();
    await act(async () => vi.advanceTimersByTime(1000));
    expect(popup()?.textContent).toContain("Refreshing in 2");
    act(() => round!.setViewBusy(true));
    /* Each step in its own act: an update made inside one is drawn only when it ends. */
    await act(async () => vi.advanceTimersByTime(300));
    await act(async () => vi.advanceTimersByTime(3000));
    expect(popup()).toBeNull();
    expect(reload).not.toHaveBeenCalled();
    act(() => round!.setViewBusy(false));
    await act(async () => vi.advanceTimersByTime(300));
    expect(popup()?.textContent).toContain(`Refreshing in ${COUNTDOWN_S}`);
  });
});
