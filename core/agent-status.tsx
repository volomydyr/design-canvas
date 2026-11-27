"use client";

/**
 * design-canvas core: what the agent is doing on this canvas, and the one place that decides what the page holds back while it
 * works.
 *
 *   status   read from the canvas server (`/api/design-canvas/agent?canvas=<slug>`, written by the tools: tool/agent-status.mjs)
 *            by the canvas's own watcher, after each read of pictures, marks and comments, so a read that saw the agent's
 *            first writes always sees its state too. Unknown (no answer, an older server) is not working.
 *   freeze   while the agent works, and after it until the page is refreshed, the page applies nothing the agent's side wrote:
 *            no new pictures, no new or changed marks, no comment turning green or holding a question or an answer, no change
 *            of the screen list. The reviewer's own writes show at once (`frozenAnswer`, `frozenMarks`). A canvas opened while
 *            the agent works shows what its server serves then (the last passed round, `tool/passed-state.mjs`), and freezes
 *            from there.
 *   finish   a round has ended when the state's `finishedAt` moves past the one this page last settled. The next read decides:
 *            when anything is held back, the page offers to refresh itself (canvas-place.tsx, `AgentFinishedNotice`) once the
 *            reviewer is not busy; when nothing is, the freeze ends and nothing is said. `onRoundFinished` is told either way.
 *
 * What is held, exactly (`HELD`):
 *   pictures   the shot manifest (new or changed pictures, their earlier pictures)
 *   marks      the screens waiting as new or changed (`waiting`): any mark added or changed; a mark the reviewer clears goes
 *   comments   every field of a record no write of this page touched; records that appear from elsewhere; records that go
 *              from elsewhere between the page's own writes
 *   list       the screen list (the declaration): held for the canvas on screen always, as before, and counted for the offer
 *   switcher   the other canvases' counts in the switcher, until the refresh
 * What is let through:
 *   - in a record a write of this page answered and changed (`reviewerSignature`), the fields the reviewer writes: words, edit,
 *     approval, review-row place, rounds, attachments, outline, picture, kind, replies; and an agent's field the write cleared
 *     (an edit drops the agent's question, a dismissal reopens the note). Every field only the agent sets stays as drawn.
 *   - every record a write of this page created; the record set of a write's answer (a delete, Clear All)
 *   - `handedOffAt` on every record: the reviewer's own Send and Copy mark it
 *   - a mark the reviewer cleared (Mark All Seen, the first visit)
 *   - the page's own local changes (an approval shown before its write answers, an undo)
 *   - the question-map flag Copy's prompt reads
 *
 * DELETE WITH: the design-canvas/ folder.
 */

import { type SetStateAction, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";

import type { CanvasComment, CanvasShot } from "./types";

export const AGENT_STATUS_ENDPOINT = "/api/design-canvas/agent";

export type AgentStep = { text: string; done?: number; total?: number; at: string | null };
/**
 * `sessionEndedAt`: the agent's session was found gone while the work was under way (a closed terminal, a crash), so the work is
 * over without a finished round, and when the server first found it gone.
 */
export type AgentStatus = {
  working: boolean;
  /** A wait listens on this canvas now, so a send reaches an agent at once. */
  listening: boolean;
  startedAt: string | null;
  finishedAt: string | null;
  step: AgentStep | null;
  queued: number;
  /**
   * The comments sent while the agent works (tool/agent-status.mjs `statusFor`): `joined` were added to the round in progress (or
   * will be at its next checkpoint, its capture not begun), `after` wait for right after this round. Null when there are none.
   */
  late: AgentLate | null;
  sessionEndedAt: string | null;
  /**
   * The batch of questions the agent asked in this work (tool/questions.mjs): `ids` every one asked, `open` those still waiting for
   * the reviewer's answer, `reminded` those it asked about once more, `left` those left for later when the round ended.
   */
  questions: AgentQuestions | null;
};
export type AgentLate = { joined: number; after: number };
export type AgentQuestions = { ids: string[]; open: string[]; reminded: string[]; left: string[] };

/** The kinds of data the freeze holds back, and the one more it counts for the offer. */
export const HELD = ["pictures", "marks", "comments", "list"] as const;
export type HeldKind = (typeof HELD)[number];

const isTime = (value: unknown): value is string => typeof value === "string" && !Number.isNaN(Date.parse(value));

/** The line under the button for comments sent while the agent works, by where they went and how many. */
export function lateSendLine(where: "joined" | "after", count: number): string {
  const many = count > 1;
  if (where === "joined") return many ? `${count} comments added to the round in progress` : "Added to the round in progress";
  return many ? `Claude takes ${count} comments right after this round` : "Claude takes it right after this round";
}

/** The server's answer as the page uses it, or null when it is not one: unknown means not working. */
export function readStatus(body: unknown): AgentStatus | null {
  if (!body || typeof body !== "object") return null;
  const record = body as Record<string, unknown>;
  const startedAt = isTime(record.startedAt) ? record.startedAt : null;
  const finishedAt = isTime(record.finishedAt) ? record.finishedAt : null;
  const raw = record.step as Record<string, unknown> | null | undefined;
  const step =
    raw && typeof raw === "object" && typeof raw.text === "string" && raw.text.trim()
      ? {
          text: raw.text.trim().slice(0, 120),
          ...(Number.isSafeInteger(raw.done) && Number.isSafeInteger(raw.total) && (raw.total as number) > 0
            ? { done: Math.max(0, Math.min(raw.done as number, raw.total as number)), total: raw.total as number }
            : {}),
          at: isTime(raw.at) ? raw.at : null,
        }
      : null;
  const queued = Number.isSafeInteger(record.queued) && (record.queued as number) > 0 ? (record.queued as number) : 0;
  const sessionEndedAt = isTime(record.sessionEndedAt) ? record.sessionEndedAt : null;
  const working = record.working === true && startedAt !== null && sessionEndedAt === null;
  const list = (value: unknown) => (Array.isArray(value) ? value.filter((one): one is string => typeof one === "string") : []);
  const q = record.questions as Record<string, unknown> | null | undefined;
  const questions = q && typeof q === "object" ? { ids: list(q.ids), open: list(q.open), reminded: list(q.reminded), left: list(q.left) } : null;
  const lateRaw = record.late as Record<string, unknown> | null | undefined;
  const count = (value: unknown) => (Number.isSafeInteger(value) && (value as number) > 0 ? (value as number) : 0);
  const late = working && lateRaw && typeof lateRaw === "object" && count(lateRaw.joined) + count(lateRaw.after) > 0 ? { joined: count(lateRaw.joined), after: count(lateRaw.after) } : null;
  return { working, listening: record.listening === true, startedAt, finishedAt, step, queued, late, sessionEndedAt, questions };
}

/** The agent's state on a canvas, or null when the server does not say. */
export async function loadAgentStatus(canvas: string): Promise<AgentStatus | null> {
  try {
    const response = await fetch(`${AGENT_STATUS_ENDPOINT}?canvas=${encodeURIComponent(canvas)}`, { cache: "no-store" });
    if (!response.ok) return null;
    return readStatus(await response.json());
  } catch {
    return null;
  }
}

/** The time work began, in the reviewer's own clock and their browser's 12 or 24 hour habit. */
export function clockTime(at: string, locale?: string): string {
  try {
    return new Intl.DateTimeFormat(locale, { hour: "numeric", minute: "2-digit" }).format(new Date(at));
  } catch {
    return new Date(at).toTimeString().slice(0, 5);
  }
}

/** How old the last report is before the line says when it came: silence is a fact, never named as a cause. */
export const QUIET_MS = 2 * 60 * 1000;

/**
 * The one thing said under the button while the agent works, never a stack: the questions waiting for the reviewer's answers;
 * else "Last update" alone once the last report is older than `QUIET_MS` (never earlier than the start); else the current step
 * with its count; else when the work began. Null when the agent is not at work. Never a guess.
 */
export function agentMessage(status: AgentStatus | null, locale?: string, now = Date.now()): string | null {
  if (!status?.working || !status.startedAt) return null;
  const waiting = status.questions?.open.length ?? 0;
  if (waiting > 0) return questionsLine(waiting);
  const reported = status.step?.at ?? null;
  if (reported) {
    const last = Math.max(Date.parse(reported), Date.parse(status.startedAt));
    if (now - last > QUIET_MS) return `Last update ${clockTime(new Date(last).toISOString(), locale)}`;
  }
  if (status.step) return status.step.total ? `${status.step.text}, ${status.step.done ?? 0} of ${status.step.total}` : status.step.text;
  return `Working since ${clockTime(status.startedAt, locale)}`;
}

/**
 * The agent stopped: its session was found gone while a round was in progress (the status says when, and no round finished since).
 * It lasts until a new session starts work on the canvas, across reloads.
 */
export const agentStopped = (status: AgentStatus | null) =>
  Boolean(
    status &&
      !status.working &&
      status.sessionEndedAt &&
      status.startedAt &&
      (!status.finishedAt || Date.parse(status.finishedAt) < Date.parse(status.startedAt)),
  );

/** The line for a stopped agent: the fact, its time, and what to do now. */
export const stoppedLine = (at: string, locale?: string) =>
  `Claude's session ended at ${clockTime(at, locale)}, before the round was done. Paste the prompt into your chat to finish it`;

/** Whether the agent on this canvas stopped mid-round (`agentStopped`). */
export function useAgentStopped(round: AgentRound): boolean {
  return agentStopped(useRound(round)?.status ?? null);
}

/** The line when the agent's session ended mid-work: the fact, its time, and what to do now. */
export const sessionEndedLine = (at: string, locale?: string) => `Claude's session ended at ${clockTime(at, locale)}. Paste the prompt into your chat`;

/** What the button's line says while the agent waits for the reviewer's answers. */
export const questionsLine = (count: number) => `${count} ${count === 1 ? "question" : "questions"} waiting for your answer`;

/* ------------------------------------------------------------------ the freeze, as pure functions */

/** The fields of a comment the reviewer writes from the page; a change in any of them is the reviewer's own. */
export function reviewerSignature(one: CanvasComment): string {
  return JSON.stringify([
    one.note,
    one.editedAt ?? null,
    one.approvedAt ?? null,
    one.walkKeptAt ?? null,
    one.kind ?? "note",
    one.history ?? null,
    one.attachments ?? null,
    one.region ?? null,
    one.image ?? null,
    one.shotHash ?? null,
    one.question?.reply ?? null,
    one.answer?.reply ?? null,
  ]);
}

/** What a comment shows, minus the hand-off stamp: two lists with the same signature draw the same. */
export function commentsSignature(list: CanvasComment[]): string {
  return list
    .map((one) =>
      JSON.stringify([
        one.id,
        reviewerSignature(one),
        one.screenId,
        one.consumedAt ?? null,
        one.stale ? 1 : 0,
        one.removedAt ?? null,
        one.shownOn ?? null,
        one.answer ?? null,
        one.question ?? null,
        one.askedFor ?? null,
        one.movedFrom ?? null,
      ]),
    )
    .join("|");
}

const withStamp = (drawn: CanvasComment, from: CanvasComment) =>
  (drawn.handedOffAt ?? null) === (from.handedOffAt ?? null) ? drawn : { ...drawn, handedOffAt: from.handedOffAt };

const NONE: ReadonlySet<string> = new Set();
/**
 * While the agent waits for the reviewer's answers, the questions of its batch are let through (`through`, the batch's ids from
 * the status): the agent's question in the box and the record of when it asked (`question`, `askedFor`). Everything else of those
 * records, and every other record, stays held.
 */
const withQuestion = (drawn: CanvasComment, from: CanvasComment, through: ReadonlySet<string>) =>
  !through.has(drawn.id) || JSON.stringify([drawn.question ?? null, drawn.askedFor ?? null]) === JSON.stringify([from.question ?? null, from.askedFor ?? null])
    ? drawn
    : { ...drawn, question: from.question, askedFor: from.askedFor };

/**
 * The comments drawn when a read of the file answers while the page is frozen: the drawn records, with the reviewer's own hand-off
 * stamp; nothing appears and nothing goes.
 */
export function frozenRead(drawn: CanvasComment[], read: CanvasComment[], through: ReadonlySet<string> = NONE): CanvasComment[] {
  const byId = new Map(read.map((one) => [one.id, one]));
  let changed = false;
  const next = drawn.map((one) => {
    const from = byId.get(one.id);
    const kept = from ? withQuestion(withStamp(one, from), from, through) : one;
    if (kept !== one) changed = true;
    return kept;
  });
  return changed ? next : drawn;
}

/** The fields of a comment only the agent's tools set (drain, capture); a write of the reviewer's can only clear them. */
const AGENT_FIELDS = ["consumedAt", "shownOn", "askedFor", "removedAt", "stale", "movedFrom", "movedFromRoute", "screenId", "flowId", "label", "route", "state"] as const;
const isEmpty = (value: unknown) => value === undefined || value === null || value === false;

/**
 * A record the page's own write changed, as the page draws it while frozen: the reviewer's fields from the answer; each field only
 * the agent sets as drawn, unless the write cleared it (an edit drops the agent's question, a dismissal reopens the note); the
 * agent's answer and question as drawn, with the reviewer's reply from the answer.
 */
export function touchedRecord(drawn: CanvasComment, answer: CanvasComment): CanvasComment {
  const out = { ...answer } as Record<string, unknown>;
  const was = drawn as unknown as Record<string, unknown>;
  for (const key of AGENT_FIELDS) {
    if (isEmpty(out[key]) || JSON.stringify(out[key]) === JSON.stringify(was[key])) continue;
    if (was[key] === undefined) delete out[key];
    else out[key] = was[key];
  }
  for (const key of ["answer", "question"] as const) {
    const now = answer[key];
    const then = drawn[key];
    if (isEmpty(now)) continue;
    if (isEmpty(then)) {
      if (then === undefined) delete out[key];
      else out[key] = then;
      continue;
    }
    const { reply: _reply, ...kept } = then!;
    out[key] = now!.reply === undefined ? kept : { ...kept, reply: now!.reply };
  }
  return out as unknown as CanvasComment;
}

/**
 * The comments drawn when one of the page's own writes answers while the page is frozen: the answer's records, in its order; one
 * the write created, whole; one it changed (a field the reviewer writes differs from what is drawn), with only the reviewer's
 * changes (`touchedRecord`); every other as drawn, with its hand-off stamp. A record the answer no longer holds goes: the page's
 * write deleted it (a delete, Approve All, Clear All).
 */
export function frozenAnswer(drawn: CanvasComment[], answer: CanvasComment[], through: ReadonlySet<string> = NONE): CanvasComment[] {
  const byId = new Map(drawn.map((one) => [one.id, one]));
  return answer.map((one) => {
    const was = byId.get(one.id);
    if (!was) return one;
    if (reviewerSignature(was) !== reviewerSignature(one)) return withQuestion(touchedRecord(was, one), one, through);
    return withQuestion(withStamp(was, one), one, through);
  });
}

/** The marks drawn when a write answers while frozen: the ones the reviewer cleared go, and none is added or changed. */
export function frozenMarks<T extends Record<string, string>>(drawn: T, answer: T): T {
  const kept = Object.fromEntries(Object.entries(drawn).filter(([id]) => id in answer)) as T;
  return Object.keys(kept).length === Object.keys(drawn).length ? drawn : kept;
}

type Shots = Record<string, CanvasShot> | null;
type Marks = Record<string, "new" | "changed">;
type HeldValue = { comments: CanvasComment[]; marks: Marks; pictures: Shots };

/** Whether what a read found differs from what is drawn, kind by kind. */
export function differs<K extends keyof HeldValue>(kind: K, drawn: HeldValue[K], read: HeldValue[K]): boolean {
  if (drawn === read) return false;
  if (kind === "comments") return commentsSignature(drawn as CanvasComment[]) !== commentsSignature(read as CanvasComment[]);
  if (kind === "pictures") {
    const signature = (of: Shots) =>
      of
        ? Object.values(of)
            .map((shot) => `${shot.screenId}:${shot.hash}`)
            .sort()
            .join("|")
        : "";
    return signature(drawn as Shots) !== signature(read as Shots);
  }
  return JSON.stringify(drawn) !== JSON.stringify(read);
}

/** What the page draws for a write's answer while frozen. */
function heldAnswer<K extends keyof HeldValue>(kind: K, drawn: HeldValue[K], answer: HeldValue[K], through: ReadonlySet<string>): HeldValue[K] {
  if (kind === "comments") return frozenAnswer(drawn as CanvasComment[], answer as CanvasComment[], through) as HeldValue[K];
  if (kind === "marks") return frozenMarks(drawn as Marks, answer as Marks) as HeldValue[K];
  return drawn;
}

/** What the page draws for a read while frozen. */
function heldRead<K extends keyof HeldValue>(kind: K, drawn: HeldValue[K], read: HeldValue[K], through: ReadonlySet<string>): HeldValue[K] {
  if (kind === "comments") return frozenRead(drawn as CanvasComment[], read as CanvasComment[], through) as HeldValue[K];
  return drawn;
}

/* ------------------------------------------------------------------ the round, one per open canvas */

type Finished = { canvas: string; changed: boolean };
const finishedListeners = new Set<(round: Finished) => void>();

/**
 * Told once per finished round, at the moment the page learns it (the same moment the refresh may be offered): `changed` is
 * whether anything was held back, so the page offers to refresh. For a sound or any other cue; returns the unsubscribe.
 */
export function onRoundFinished(listener: (round: Finished) => void): () => void {
  finishedListeners.add(listener);
  return () => finishedListeners.delete(listener);
}

/** One canvas's round as this page load sees it: the state read last, the freeze, what is held, and the offer. */
export class AgentRound {
  readonly canvas: string;
  status: AgentStatus | null = null;
  /** Whether a state has been read since the canvas opened. */
  seen = false;
  /**
   * Whether an opening look has been applied: only that one always shows. A later look the view starts as an opening (its watcher
   * restarts when another canvas's screen list changes) is held like any read; an opening cut short by such a restart is not one.
   */
  openApplied = false;
  /** The end of a round this page last settled (`finishedAt`), or the one on disk when it opened. */
  settled: string | null = null;
  frozen = false;
  /** When a round's end was first seen and not yet settled, and that end. */
  endSeenAt: number | null = null;
  ending: string | null = null;
  /** The reviewer may be offered the refresh. */
  offer = false;
  held: Record<HeldKind, boolean> = { pictures: false, marks: false, comments: false, list: false };
  /** When the screen list was last compared (`list`): an end is settled only after a comparison made since. */
  listCheckedAt = 0;
  /** The view says the reviewer is busy (a comment box open, Comment mode, a note being written). */
  viewBusy = false;
  private listeners = new Set<() => void>();
  private version = 0;

  constructor(canvas: string) {
    this.canvas = canvas;
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
  snapshot = () => this.version;
  private emit() {
    this.version += 1;
    for (const listener of [...this.listeners]) listener();
  }

  /** Whether this page saw the agent at work: only then is a session that ended said (a reload says nothing). */
  sawWorking = false;

  /** A state read after a read of the data. The first one is the opening: what is on disk shows, then the freeze starts. */
  observe(read: AgentStatus | null) {
    if (read?.working) this.sawWorking = true;
    /* A session that ended is not news to a page that never saw it working. Its freeze stays until a reload: no round finished. */
    /* A session that ended mid-round is said to every page, a reloaded one too; only a page that saw the work holds its freeze. */
    const status = read;
    if (read?.sessionEndedAt && this.sawWorking) this.frozen = true;
    const was = JSON.stringify(this.status);
    this.status = status;
    if (!this.seen) {
      this.seen = true;
      this.settled = status?.finishedAt ?? null;
      this.frozen = Boolean(status?.working);
    } else {
      if (status?.working) this.frozen = true;
      const end = status?.finishedAt ?? null;
      if (end && end !== this.settled && (!this.settled || Date.parse(end) > Date.parse(this.settled))) {
        this.frozen = true;
        this.ending = end;
        if (this.endSeenAt === null) this.endSeenAt = Date.now();
      }
    }
    if (JSON.stringify(status) !== was) this.emit();
  }

  /**
   * Reads the state from the server, after a read of the data begun at `began`. True when a round's end is waiting for a look
   * begun after it, so the caller looks again soon rather than at its next turn.
   */
  async read(began: number): Promise<boolean> {
    this.observe(await loadAgentStatus(this.canvas));
    return this.endSeenAt !== null && began <= this.endSeenAt;
  }

  /** Whether a read of this kind now is held back. The opening read never is. */
  holds() {
    return this.seen && this.frozen;
  }

  /** What a read found against what is drawn, for the offer. */
  heldNow(kind: HeldKind, held: boolean) {
    this.held[kind] = held;
  }

  /** The screen list compared (main.tsx): whether the one on disk differs from the one drawn. */
  list(changed: boolean, at = Date.now()) {
    this.held.list = changed;
    this.listCheckedAt = at;
  }

  /**
   * A look at the data finished; `began` is when its read began. A round's end is settled by the first look begun after it was
   * seen and after a comparison of the screen list made since: held data offers the refresh, none ends the freeze.
   */
  looked(began: number, opening = false) {
    if (opening) this.openApplied = true;
    if (this.endSeenAt === null || began <= this.endSeenAt || this.listCheckedAt <= this.endSeenAt) return;
    const changed = HELD.some((kind) => this.held[kind]);
    this.settled = this.ending;
    this.endSeenAt = null;
    this.ending = null;
    if (changed) this.offer = true;
    else this.frozen = Boolean(this.status?.working);
    this.emit();
    for (const listener of [...finishedListeners]) {
      try {
        listener({ canvas: this.canvas, changed });
      } catch {
        /* A listener's failure is its own. */
      }
    }
  }

  /** Not Now: nothing stays, the page stays as it was, and the next finished round offers again. */
  decline() {
    if (!this.offer) return;
    this.offer = false;
    this.emit();
  }

  /** The ids of this work's questions, let through the freeze (`withQuestion`): empty when the agent asked none. */
  questionIds(): ReadonlySet<string> {
    return new Set(this.status?.working ? (this.status.questions?.ids ?? []) : []);
  }

  setViewBusy(busy: boolean) {
    this.viewBusy = busy;
  }
}

/** The rounds of the canvases open in this page, by slug: the canvas's view makes one, the button and the page read it. */
const rounds = new Map<string, AgentRound>();
const roundListeners = new Set<() => void>();
const roundsChanged = () => {
  for (const listener of [...roundListeners]) listener();
};

/** The round of the canvas open under this slug, or null: for code outside React (the page's poll of the screen list). */
export function roundOf(canvas: string | null): AgentRound | null {
  return canvas ? (rounds.get(canvas) ?? null) : null;
}

/** The round of this canvas's view, made when it opens (a new view of the same canvas starts a new one). */
export function useAgentRound(canvas: string): AgentRound {
  const round = useMemo(() => new AgentRound(canvas), [canvas]);
  useEffect(() => {
    rounds.set(canvas, round);
    roundsChanged();
    return () => {
      if (rounds.get(canvas) === round) rounds.delete(canvas);
      roundsChanged();
    };
  }, [canvas, round]);
  return round;
}

/** The round of the canvas open under this slug, or null, followed as views open and close. */
export function useRoundOf(canvas: string | null): AgentRound | null {
  const subscribe = useCallback((listener: () => void) => {
    roundListeners.add(listener);
    return () => roundListeners.delete(listener);
  }, []);
  return useSyncExternalStore(subscribe, () => (canvas ? (rounds.get(canvas) ?? null) : null), () => null);
}

/** Re-renders whenever the round changes; returns it. */
export function useRound(round: AgentRound | null): AgentRound | null {
  const subscribe = useCallback((listener: () => void) => (round ? round.subscribe(listener) : () => undefined), [round]);
  useSyncExternalStore(subscribe, () => (round ? round.snapshot() : 0), () => 0);
  return round;
}

/** The agent's state on a canvas, for its button: null until read or when unknown. */
export function useAgentStatus(canvas: string): AgentStatus | null {
  return useRound(useRoundOf(canvas))?.status ?? null;
}

/** Whether the agent works on this view's canvas, with what the view knows about the reviewer being busy. */
export function useAgentWorking(round: AgentRound, viewBusy: boolean): boolean {
  useEffect(() => round.setViewBusy(viewBusy), [round, viewBusy]);
  return Boolean(useRound(round)?.status?.working);
}

/**
 * A state the freeze may hold, in place of `useState`. Its setter takes where the value came from: `"write"` (the default: the
 * page's own change, or the answer of its own write), `"read"` (a read of the file by the watcher) or `"open"` (the first read,
 * which always shows). While frozen, a read is held and recorded as held when it differs; a write's answer lets through only the
 * reviewer's own changes. A function passed as a write is the page's own local change, applied as it is.
 */
export function useHeld<K extends keyof HeldValue>(round: AgentRound, kind: K, initial: HeldValue[K]) {
  const [value, setValue] = useState<HeldValue[K]>(initial);
  const drawn = useRef(value);
  drawn.current = value;
  const set = useCallback(
    (update: SetStateAction<HeldValue[K]>, given: "write" | "read" | "open" = "write") => {
      /* Only the view's first look is an opening; a later one is a read like any other. */
      const from = given === "open" && round.openApplied ? "read" : given;
      if (from === "open" || !round.holds()) {
        if (from !== "write") round.heldNow(kind, false);
        setValue(update);
        return;
      }
      if (from === "read") {
        const read = typeof update === "function" ? (update as (was: HeldValue[K]) => HeldValue[K])(drawn.current) : update;
        /* Held is what stays out: what is kept, the batch's questions let through, against what is on disk. */
        round.heldNow(kind, differs(kind, heldRead(kind, drawn.current, read, round.questionIds()), read));
        setValue((was) => heldRead(kind, was, read, round.questionIds()));
        return;
      }
      if (typeof update === "function") {
        setValue(update);
        return;
      }
      setValue((was) => heldAnswer(kind, was, update, round.questionIds()));
    },
    [round, kind],
  );
  return [value, set] as const;
}

/* ------------------------------------------------------------------ whether the reviewer is busy */

/** How long after the last wheel, gesture or key the reviewer still counts as moving the view or typing. */
export const ACTIVE_MS = 700;

const activity = { pressed: false, lastWheel: 0, lastKey: 0, installed: false, popup: null as Element | null };

/** Watches the pointer, the wheel and the keys once per page, for `reviewerBusy`. A press inside the popup does not count. */
export function watchActivity() {
  if (activity.installed || typeof window === "undefined") return;
  activity.installed = true;
  const inPopup = (event: Event) => Boolean(activity.popup && event.target instanceof Node && activity.popup.contains(event.target));
  window.addEventListener(
    "pointerdown",
    (event) => {
      if (!inPopup(event)) activity.pressed = true;
    },
    true,
  );
  const release = () => {
    activity.pressed = false;
  };
  window.addEventListener("pointerup", release, true);
  window.addEventListener("pointercancel", release, true);
  window.addEventListener("blur", () => {
    release();
    activity.lastKey = 0;
  });
  window.addEventListener("wheel", () => (activity.lastWheel = Date.now()), { capture: true, passive: true });
  window.addEventListener("gesturechange", () => (activity.lastWheel = Date.now()), true);
  /* Moving the focus is no work on the canvas: Tab (and Shift with it) reaches the popup's own button. */
  window.addEventListener(
    "keydown",
    (event) => {
      if (!inPopup(event) && event.key !== "Tab" && event.key !== "Shift") activity.lastKey = Date.now();
    },
    true,
  );
}

/** The popup's own element: a press or key inside it is the reviewer answering it, not being busy. */
export function setPopupElement(element: Element | null) {
  activity.popup = element;
}

/**
 * Whether the reviewer is busy, so nothing may show: the tab hidden; a comment box open, Comment mode on or a note being written
 * (`viewBusy`, from the view); a menu open; Hold to See Before held; a field in use; a press, a drag, a wheel or a pinch in
 * progress; a key held or just typed; the undo bar of Approve All up.
 */
export function reviewerBusy(viewBusy: boolean, doc: Document = document, now = Date.now()): boolean {
  watchActivity();
  if (doc.visibilityState !== "visible" || viewBusy) return true;
  if (activity.pressed || now - activity.lastWheel < ACTIVE_MS || now - activity.lastKey < ACTIVE_MS) return true;
  if (doc.querySelector('[aria-expanded="true"], [data-canvas-hold][aria-pressed="true"], [data-canvas-draft-box], [data-canvas-undo]')) return true;
  const active = doc.activeElement as HTMLElement | null;
  if (active && (active.tagName === "TEXTAREA" || active.isContentEditable)) return true;
  if (active && active.tagName === "INPUT" && !["button", "checkbox", "radio", "range"].includes((active as HTMLInputElement).type)) return true;
  return false;
}

/* ------------------------------------------------------------------ the refresh, kept across the reload */

/** How long the refresh shows at least, from its first frame to the canvas drawn again: long enough to read its one line. */
export const REFRESH_MIN_MS = 2400;
/** How long the line shows before the page reloads. */
export const REFRESH_LEAD_MS = 900;
/** The longest the refresh waits for the canvas to be drawn after the reload, before it leaves anyway. */
export const REFRESH_MAX_MS = 15000;
const refreshKey = (canvas: string) => `design-canvas:refreshing:${canvas}`;

/** Marks that this tab is refreshing the canvas, from when, so the reloaded page goes on with the same line. */
export function markRefresh(canvas: string, at = Date.now()) {
  try {
    window.sessionStorage.setItem(refreshKey(canvas), String(at));
  } catch {
    /* No storage: the reloaded page opens as a reload does. */
  }
}

/** The refresh this tab began on this canvas, taken once (the reloaded page's first look), or null. */
export function takeRefresh(canvas: string, now = Date.now()): number | null {
  try {
    const raw = window.sessionStorage.getItem(refreshKey(canvas));
    window.sessionStorage.removeItem(refreshKey(canvas));
    const at = Number(raw);
    return raw && Number.isFinite(at) && at <= now && now - at < REFRESH_MAX_MS ? at : null;
  } catch {
    return null;
  }
}

/** The canvas is drawn: the world placed and shown. */
export function canvasDrawn(doc: Document = document): boolean {
  const world = doc.querySelector("[data-canvas-world]") as HTMLElement | null;
  return Boolean(world && world.style.visibility !== "hidden" && !doc.querySelector('[data-canvas-loading="waiting"]'));
}

/** Holds a value's latest in a ref, for timers that outlive a render. */
export function useLatest<T>(value: T) {
  const ref = useRef(value);
  ref.current = value;
  return ref;
}

/** Writes a style sheet into the page's head once, by id: keyframes that must not sit inside a control's own text. */
export function useStyleOnce(id: string, css: string) {
  useEffect(() => {
    if (typeof document === "undefined" || document.getElementById(id)) return;
    const style = document.createElement("style");
    style.id = id;
    style.textContent = css;
    document.head.append(style);
  }, [id, css]);
}

/** Re-renders every `ms` while `on`. */
export function useTick(on: boolean, ms: number) {
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!on) return;
    const timer = window.setInterval(() => setTick((one) => one + 1), ms);
    return () => window.clearInterval(timer);
  }, [on, ms]);
}
