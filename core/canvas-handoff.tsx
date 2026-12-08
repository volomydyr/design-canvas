"use client";

/**
 * design-canvas core: Send to Agent and its menu, on one rule: the button says what the reviewer can do now; a ring on it says
 * the agent is busy; when no agent can take a send, the button offers Copy.
 *
 *   Send to Agent N    comments to send, and an agent listening or at work (the ring before the words while it works); a send
 *                      marks the hand-off where the waiting agent looks (`tool/wait-handoff.mjs`, which builds the prompt itself)
 *   Sent               a press's one confirmation, at the pressed width, then the pressed button again; while the send is on
 *                      its way the pressed words stay; a send while the agent works is sent too (it takes it after its round)
 *   Working            the agent works and nothing new waits: a status, with the ring
 *   Needs Your Answers the agent's questions wait for answers, even while new comments wait; a press opens the first question
 *   Copy Prompt N      no agent can take a send (none listens and none works, as the server tells; or a press found none):
 *                      a press copies the prompt, until an agent listens again
 *   (no button)        nothing to send and the agent idle
 *
 * The ring (`WorkRing`) spins while progress is unknown and fills with the share once a report carries a count. Every message is
 * one line under the button (the hint): shown by itself for `MESSAGE_MS` when it must be known (no agent listening, the session
 * ended, questions waiting, a send taken while the agent works), and on hover or focus. The menu the arrow opens is the canvas
 * menu's own style: a summary of what a send carries, Send N New Comments (only while questions wait and new comments wait too),
 * Copy Prompt and Clear Unsent (what was never sent, shown only when there is some). It never opens by itself.
 */

import { type CSSProperties, useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";

import { cn } from "./cn";
import {
  BAR_SOLID,
  DANGER,
  FOCUS_RING,
  FOCUS_RING_WIDTH,
  MOTION_STYLE,
  PANEL_MOTION,
  PANEL_SURFACE,
  PRESSED,
  useDismissOnOutside,
  useOpenState,
} from "./canvas-motion";
import { OUTLINED, ROUND } from "./canvas-frame";
import { CanvasTooltip, CutTextHint } from "./canvas-tooltip";
import { type AgentLate, agentMessage, agentStopped, lateSendLine, sessionEndedLine, stoppedLine, useAgentStatus, useTick } from "./agent-status";
import { NEEDS_ANSWERS_WORDS, openComment, settleAnswered, useAnsweredOnPage } from "./agent-questions";
import { questionsFirstLines } from "./questions-first.mjs";
import { handedOff as handedOffRecord } from "./note-state.mjs";
import { CANVAS_SHOTS_ENDPOINT, loadComments, loadRequests, markCopied, saveHandoff, saveRequest } from "./comments-client";
import { type CanvasRequest, handoffPrompt, requestLabel, requestPrompt } from "./handoff";
import { IconCheck, IconChevron, IconClaude, IconCopy, IconSpinner, IconTrash, IconWarning } from "./icons";
import { unsavedLine } from "./draft-keep";

/** The focus ring's color on the solid white Hand Off pill: its own dark ink, as white would not show on it. */
const PART_RING = "focus-visible:ring-[hsl(180_15%_5.5%_/_0.4)]";
/**
 * The one weight of Send to Agent's words, as the approved top bar draws them: semibold for every form, action or status, in the
 * bar's button and in the menu's white button; the count beside them at medium (`COUNT`).
 */
const SEND_WEIGHT = "font-semibold";
/** Send to Agent's main part: its size and type, the same at rest, while it says how a send went, and in its kept room. */
const MAIN_PART = `inline-flex h-9 items-center gap-2 whitespace-nowrap rounded-l-full pl-3.5 pr-3 text-[0.8125rem] ${SEND_WEIGHT}`;
/** A part's hover and press on the white button: a light grey, darker under the pointer. */
const PART_HOVER = `hover:bg-[rgb(240_240_240)] ${PRESSED}`;
/** The count beside Send to Agent: in the status ink, which still reads at 4.5:1 on the white button. */
const COUNT = "tabular-nums font-medium text-[rgb(115_119_119)]";
import { allScreens, type CanvasComment, type CanvasDeclaration } from "./types";

/**
 * What a sent record is remembered by: its id, its last edit and its last reopen (the newest `history` round, stamped when the
 * reopen moved the answered words there). An edited or reopened note counts as new, so Send is offered again for it.
 */
const sentKey = (one: Pick<CanvasComment, "id" | "createdAt" | "editedAt" | "history">) => {
  const reopened = one.history?.length ? one.history[one.history.length - 1].at : null;
  return `${one.id}@${one.editedAt ?? one.createdAt}${reopened ? `@${reopened}` : ""}`;
};

/**
 * Whether Send offers a record: it has no hand-off stamp (a record from before stamps were kept included, since nothing says the
 * agent holds it), or its words were edited after the hand-off that carried them, since an edit keeps the stamp.
 */
export const notCarried = (one: Pick<CanvasComment, "handedOffAt" | "editedAt">) =>
  typeof one.handedOffAt !== "string" || (typeof one.editedAt === "string" && Date.parse(one.editedAt) > Date.parse(one.handedOffAt));

/**
 * The prompt Copy puts on the clipboard, built exactly as `tool/wait-handoff.mjs` builds the one Send wakes the agent with: every
 * verdict on an exploration panel written as a round on any tab, `mapped` from the question map's presence, and the screens the
 * declaration names. So Copy and Send always hand over the same instructions.
 */
export function pageHandoff({
  canvas,
  declaration,
  mapped,
  comments,
  removing,
}: {
  canvas: string;
  declaration: CanvasDeclaration;
  mapped: boolean;
  comments: CanvasComment[];
  removing: string[] | null;
}) {
  const built = handoffPrompt({
    canvas,
    file: `design-canvas/comments/${canvas}.json`,
    explore: true,
    mapped,
    comments,
    removing,
    screens: allScreens(declaration),
  });
  /* The questions-first rule closes it, as it closes the waiter's prompt after a Send (core/questions-first.mjs). */
  return built.waiting.length > 0 ? { ...built, text: `${built.text}\n\n${questionsFirstLines(canvas)}` } : built;
}

/** Whether the canvas's exploration was built from a question map (the shots route's `?mapped=1`); false when it cannot tell. */
export async function loadMapped(canvas: string): Promise<boolean> {
  try {
    const response = await fetch(`${CANVAS_SHOTS_ENDPOINT}?canvas=${encodeURIComponent(canvas)}&mapped=1`, { cache: "no-store" });
    if (!response.ok) return false;
    return (await response.json())?.mapped === true;
  } catch {
    return false;
  }
}

/**
 * Text written to the clipboard. A refused write falls back to a selected text field and the browser's copy command; `false`
 * means neither worked.
 */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    /* Selecting the field takes focus; it goes back to the button, which keeps its tooltip open. */
    const was = document.activeElement as HTMLElement | null;
    const field = document.createElement("textarea");
    field.value = text;
    field.setAttribute("readonly", "");
    field.style.position = "fixed";
    field.style.opacity = "0";
    document.body.append(field);
    field.select();
    let done = false;
    try {
      done = document.execCommand("copy");
    } catch {
      done = false;
    }
    field.remove();
    was?.focus({ preventScroll: true });
    return done;
  }
}

/**
 * Why a Send did not reach the agent, from the route's answer (`null` when none came). The route marks a hand-off only for a
 * canvas with pictures, so its 404 means none were captured yet, and Copy cannot help there either.
 */
function failureReason(status: number | null): string {
  if (status === 404) return "This canvas has no pictures yet";
  if (status === null) return "The canvas server is not answering. Press Copy and paste the prompt into your chat";
  return "The canvas server refused it. Press Copy and paste the prompt into your chat";
}

/** How long Copy says "Copied" before it offers Copy again. */
export const COPIED_MS = 2000;


/** How long the button says Sent, with its check, after a send went through, before it follows the agent's state again. */
export const SENT_MS = 1500;

/** The words on the button while the agent works with nothing to send. */
export const WORKING_WORDS = "Working";
/** The button's words when no agent can take a send on this canvas: a press copies the prompt. */
export const COPY_WORDS = "Copy Prompt";
export const COPIED_WORDS = "Prompt Copied";
/** What the hint says then. */
export const NO_AGENT_LISTENING = "Claude is not listening on this canvas. Paste the prompt into your chat";
/** Why an empty view's request button is unavailable: no agent can take it now. */
export const ASK_UNAVAILABLE = "Claude is not listening on this canvas. Copy the prompt and paste it into your chat";

/**
 * What the look reads, one value: `send`, `copy` and `answers` are presses (the full white button); `stopped` is a press whose
 * icon takes the failure color (`STOPPED_INK`) and that opens the menu; `sent` and `working` are statuses: the same white button with its content in
 * `STATUS_INK`, only the arrow active.
 */
export type SendLook = "send" | "copy" | "sent" | "working" | "answers" | "stopped";
/** What the main part says when the agent stopped mid-round. */
export const STOPPED_WORDS = "Claude Stopped";
/** The canvas's failure color, for Agent Stopped's icon (its words keep the button's own ink), solid in both themes. */
export const STOPPED_INK = "text-[hsl(0_84.2%_60.2%)]";

/**
 * The opening of the prompt for a stopped agent: an earlier session ended mid-round, the next one continues that round. The
 * comments below it are every one not yet worked; those worked during the stopped round (`worked`) are named, since their round
 * never passed and their frames were never checked.
 */
export function stoppedLead(endedAt: string, worked: string[]): string {
  return [
    `An earlier Claude session on this canvas ended at ${endedAt} before its round was done. Continue that round now: do not start over.`,
    "The comments below are the ones that session had taken and not finished, and any sent since. Some may already be partly done in the code: check each against the code before you change anything, then finish it.",
    worked.length > 0
      ? `It had already marked ${worked.join(", ")} as worked, but their round never passed: their frames still need the round's capture and check, so run the round to its end with them.`
      : null,
    "Then run the round to its end as usual.",
  ]
    .filter(Boolean)
    .join(" ");
}
/** The greyed content of a status: the darkest grey of the bar's hue that reads as a status, 4.54:1 on the white button. */
export const STATUS_INK = "text-[rgb(115_119_119)]";

/** The menu's row that deletes what was never sent. */
export const CLEAR_WORDS = "Clear Unsent";

/** An empty view's request button: the agent is asked for what the view would hold. */
export const ASK_WORDS = "Ask Claude";

/** What Send and a request's button say when the press is kept because no agent waits on the canvas: Copy is the way there. */
export const NO_AGENT_WAITING = "Claude is not waiting on this canvas. Press Copy and paste the prompt into your chat";
/** What a request's card says once a waiting agent has it, for as long as the session working it runs. */
export const REQUEST_SENT =
  "Sent to Claude. This can take a few minutes, so feel free to do something else. If it needs anything from you, it will ask in the chat";
/** The same for Explore Options, whose first step is a question in the chat. */
export const REQUEST_SENT_EXPLORE = "Sent to Claude. It will ask you in the chat what to explore";
/** What a card says when the browser refused the clipboard. */
const COPY_BLOCKED = "The browser blocked copying. Send it to Claude instead";
/** How often a card that may have sent a request asks what became of it: the session working it may end with nothing built. */
const REQUEST_POLL_MS = 4000;

const sameRequest = (a: CanvasRequest, b: CanvasRequest) => a.id === b.id && a.device === b.device && (a.frame ?? "") === (b.frame ?? "");

/**
 * One request's button and Copy, and what came of a press, as the Hand Off menu's Send and Copy do it. The press writes only the
 * request (`saveRequest`); the server's answer says whether a waiting agent will take it or it is kept with none waiting. After
 * that the card follows the server (`loadRequests`), never a timer: sent while the session working it runs, kept while it waits
 * for an agent, and the button again once that session ended with nothing built. The card itself goes once what it asks for is
 * on the canvas. Copy puts the waiter's own prompt for it on the clipboard (`requestPrompt`).
 */
function useCanvasRequest(canvas: string, request: CanvasRequest, declaration: CanvasDeclaration) {
  /** The press in flight or just answered; `failed` holds until the next press. */
  const [pressed, setPressed] = useState<{ state: "sending" | "sent" | "kept" | "failed"; why?: string } | null>(null);
  /** The server's word on this request, or undefined while it lists none. */
  const [server, setServer] = useState<"sent" | "kept" | undefined>(undefined);
  const [copied, setCopied] = useState<"copied" | "blocked" | null>(null);
  /* Only an answer asked for after the last press was answered settles the card: one asked before may not know of the press. */
  const asked = useRef(0);
  const settledFrom = useRef(Number.POSITIVE_INFINITY);
  const latest = useRef({ request, declaration });
  latest.current = { request, declaration };
  const key = `${request.id}|${request.device}|${request.frame ?? ""}`;
  const refresh = useCallback(async () => {
    const mine = ++asked.current;
    const list = await loadRequests(canvas);
    if (!list) return;
    setServer(list.find((one) => sameRequest(one, latest.current.request))?.state);
    if (mine > settledFrom.current) setPressed((was) => (was && (was.state === "sent" || was.state === "kept") ? null : was));
  }, [canvas]);
  useEffect(() => {
    setPressed(null);
    setServer(undefined);
    settledFrom.current = Number.POSITIVE_INFINITY;
    void refresh();
    const timer = window.setInterval(() => void refresh(), REQUEST_POLL_MS);
    return () => window.clearInterval(timer);
  }, [refresh, key]);
  useEffect(() => {
    if (copied !== "copied") return;
    const timer = window.setTimeout(() => setCopied(null), COPIED_MS);
    return () => window.clearTimeout(timer);
  }, [copied]);
  const send = useCallback(() => {
    setPressed({ state: "sending" });
    void saveRequest(canvas, latest.current.request).then(({ ok, status, listening }) => {
      settledFrom.current = asked.current;
      if (!ok) {
        setPressed({ state: "failed", why: requestFailure(status) });
        return;
      }
      setPressed({ state: listening ? "sent" : "kept" });
      setServer(listening ? "sent" : "kept");
    });
  }, [canvas]);
  const copy = useCallback(async () => {
    const prompt = requestPrompt({ request: latest.current.request, canvas, declaration: latest.current.declaration });
    setCopied((await copyText(prompt)) ? "copied" : "blocked");
  }, [canvas]);
  const outcome = pressed?.state === "sending" || pressed?.state === "failed" ? pressed.state : (server ?? pressed?.state ?? null);
  const line =
    outcome === "sent"
      ? request.id === "explore-options"
        ? REQUEST_SENT_EXPLORE
        : REQUEST_SENT
      : outcome === "kept"
        ? NO_AGENT_WAITING
        : outcome === "failed"
          ? (pressed?.why ?? null)
          : outcome === "sending"
            ? "Sending"
            : copied === "blocked"
              ? COPY_BLOCKED
              : null;
  return { label: requestLabel(request), line, outcome, copied, send, copy };
}

/** Why a request did not reach the agent, from the route's answer (`null` when none came). */
function requestFailure(status: number | null): string {
  if (status === null) return "The canvas server is not answering. Press Copy and paste the prompt into your chat";
  return "The canvas server refused it. Press Copy and paste the prompt into your chat";
}

/**
 * The body of an empty view's card under its title: what would be there, or once pressed what came of it, then the request's
 * button and Copy beside it, plainly lesser: the same pair as Send and Copy in the Hand Off menu.
 */
export function RequestCard({
  canvas,
  declaration,
  request,
  text,
}: {
  canvas: string;
  declaration: CanvasDeclaration;
  request: CanvasRequest;
  /** What the view would hold, said until a press says something else. */
  text: string;
}) {
  const { line, outcome, copied, send, copy } = useCanvasRequest(canvas, request, declaration);
  const done = outcome === "sent" || outcome === "kept";
  /* With no agent to take it (none listens and none works), the request's button stays in its place, unavailable, and says why
     on hover; Copy Prompt becomes the white button. */
  const status = useAgentStatus(canvas);
  const canTake = status === null || status.working || status.listening;
  /* Grey under the pointer, as a frame's white buttons are; never while disabled. */
  const WHITE =
    "flex h-9 items-center justify-center gap-1.5 rounded-full bg-white px-4 text-[0.8125rem] font-semibold text-[hsl(180_15%_5.5%)] transition-colors enabled:hover:bg-[rgb(223_224_225)] [.canvas-explore_&]:enabled:hover:bg-[rgb(221_222_222)]";
  const OUTLINED_PILL = "flex h-9 items-center justify-center gap-1.5 rounded-full px-4 text-[0.8125rem] font-semibold ring-1 ring-inset";
  const unavailableId = useId();
  return (
    <>
      <p className="m-0 text-[0.75rem] text-[rgb(160_164_164)] [.canvas-explore_&]:text-[rgb(153_156_157)]" role="status">
        {line ?? text}
      </p>
      <div className="mt-4 flex items-center gap-2" data-canvas-request={request.id}>
        {canTake ? (
          /* Done once a press went through, until the server says the session working it ended with nothing built. */
          <button
            type="button"
            disabled={outcome === "sending" || done}
            className={cn(WHITE, "disabled:bg-[rgb(171_173_174)] [.canvas-explore_&]:disabled:bg-[rgb(165_167_168)] disabled:text-[rgb(27_31_31)] [.canvas-explore_&]:disabled:text-[rgb(19_24_25)]", FOCUS_RING)}
            onClick={send}
            data-canvas-request-ask=""
          >
            {done ? <IconCheck size={14} /> : <IconClaude size={14} />}
            {ASK_WORDS}
          </button>
        ) : (
          /* Marked unavailable rather than disabled, so the pointer still reaches it and its hint opens. */
          <CanvasTooltip
            compact
            mark={0}
            label={
              <button
                type="button"
                aria-disabled="true"
                aria-describedby={unavailableId}
                className={cn(OUTLINED_PILL, "cursor-default text-[rgb(150_154_154)] ring-[rgb(76_81_82)] [.canvas-explore_&]:ring-[rgb(70_75_76)]", FOCUS_RING)}
                onClick={(event) => event.preventDefault()}
                data-canvas-request-ask="unavailable"
              >
                {/* Its words and icon in one solid grey, as the canvas's other unavailable buttons: no brand color, no hover. */}
                <IconClaude size={14} className="[&_path]:fill-current" />
                {ASK_WORDS}
              </button>
            }
          >
            <span id={unavailableId}>{ASK_UNAVAILABLE}</span>
          </CanvasTooltip>
        )}
        {/* Wide enough for Copied, so the button beside it never moves. */}
        <button
          type="button"
          className={cn(
            canTake
              ? "inline-flex h-9 w-[8.5rem] items-center justify-center gap-1.5 rounded-full bg-[rgb(61_67_68)] [.canvas-explore_&]:bg-[rgb(49_55_57)] text-[0.8125rem] font-medium text-white transition-colors hover:bg-[rgb(73_78_79)] [.canvas-explore_&]:hover:bg-[rgb(61_67_68)]"
              : cn(WHITE, "w-[8.5rem]"),
            FOCUS_RING,
          )}
          onClick={() => void copy()}
          data-canvas-request-copy=""
        >
          {copied === "copied" ? <IconCheck size={14} /> : <IconCopy size={14} />}
          {copied === "copied" ? "Copied" : COPY_WORDS}
        </button>
      </div>
    </>
  );
}

/**
 * The same for a frame with no original, drawn inside the frame at its world sizes (`sizes`, the frame's own): the note, then
 * Add Original and Copy in the outlined style of the switch under the frame.
 */
export function FrameRequest({
  canvas,
  declaration,
  request,
  text,
  sizes,
}: {
  canvas: string;
  declaration: CanvasDeclaration;
  request: CanvasRequest;
  text: string;
  sizes: { note: number; meta: number; button: number };
}) {
  const { label, line, outcome, copied, send, copy } = useCanvasRequest(canvas, request, declaration);
  const done = outcome === "sent" || outcome === "kept";
  const button: CSSProperties = { fontSize: sizes.meta, height: sizes.button, lineHeight: 1, gap: sizes.meta * 0.4, padding: `0 ${sizes.meta}px` };
  return (
    <>
      <p className="m-0 text-[rgb(167_170_170)] [.canvas-explore_&]:text-[rgb(160_164_164)]" style={{ fontSize: sizes.note, lineHeight: 1.45, maxWidth: 900, textWrap: "balance" }} role="status">
        {line ?? text}
      </p>
      {/* Inside the world: a press here is the buttons', not the start of a pan, which would take the pointer from them. */}
      <div
        className="flex items-center"
        style={{ gap: sizes.meta * 0.5 }}
        data-canvas-request={request.id}
        onPointerDown={(event) => event.stopPropagation()}
      >
        <button type="button" disabled={outcome === "sending" || done} className={cn(ROUND, OUTLINED, "disabled:text-[rgb(179_181_181)] [.canvas-explore_&]:disabled:text-[rgb(171_173_174)] disabled:ring-[rgb(85_90_91)] [.canvas-explore_&]:disabled:ring-[rgb(80_85_86)]")} style={button} onClick={send}>
          {done ? <IconCheck size={sizes.meta} /> : null}
          {label}
        </button>
        <button type="button" className={cn(ROUND, OUTLINED)} style={button} onClick={() => void copy()}>
          {copied === "copied" ? <IconCheck size={sizes.meta} /> : <IconCopy size={sizes.meta} />}
          {copied === "copied" ? "Copied" : "Copy"}
        </button>
      </div>
    </>
  );
}

/** The last hand-off that went through on a canvas: what it carried, its summary, and whether an agent was listening. */
/** `copied`: Copy put these records on the clipboard, which hands them over through the chat. */
type HandedOff = { ids: string[]; summary: string; outcome: "sent" | "kept" | "copied" };

const handedOffKey = (canvas: string) => `design-canvas:handed-off:${canvas}`;

/** The viewer's own record of the last hand-off, or null when there is none or the browser keeps no storage. */
export function readHandedOff(canvas: string): HandedOff | null {
  try {
    const read = JSON.parse(window.localStorage.getItem(handedOffKey(canvas)) ?? "null");
    return read && Array.isArray(read.ids) && typeof read.summary === "string" && (read.outcome === "sent" || read.outcome === "kept" || read.outcome === "copied") ? read : null;
  } catch {
    return null;
  }
}

function writeHandedOff(canvas: string, record: HandedOff) {
  try {
    window.localStorage.setItem(handedOffKey(canvas), JSON.stringify(record));
  } catch {
    /* No storage: the record lasts as long as the page. */
  }
}

/** The menu's rows, the canvas menu's own (the switcher's): quiet words, lighter on hover and focus. */
const MENU_ITEM =
  "flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-[0.8125rem] font-medium outline-none transition-colors focus-visible:ring-1 focus-visible:ring-[rgb(109_112_112)]";
const MENU_QUIET = "text-[rgb(182_183_183)] hover:bg-[rgb(27_31_31)] hover:text-white focus-visible:bg-[rgb(27_31_31)] focus-visible:text-white";
/** The menu's summary line, the menus' quiet label. */
const MENU_LABEL = "px-3 pb-1 pt-2 text-[0.75rem] font-semibold text-[rgb(109_112_112)]";
/** How long a message shows by itself under the button when it says something the reviewer must know. */
export const MESSAGE_MS = 4000;

/** What waits to be sent, in counts and words: "3 comments and 1 dislike". */
export function sendSummary(waiting: Array<Pick<CanvasComment, "kind">>, adjective = ""): string {
  const count = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;
  const notes = waiting.filter((one) => !one.kind || one.kind === "note").length;
  const likes = waiting.filter((one) => one.kind === "like").length;
  const dislikes = waiting.filter((one) => one.kind === "dislike").length;
  const parts = [notes ? count(notes, "comment") : null, likes ? count(likes, "like") : null, dislikes ? count(dislikes, "dislike") : null].filter(
    (one): one is string => one !== null,
  );
  /* The word that qualifies them goes on the first part only: "12 unsent comments and 1 dislike". */
  if (adjective && parts.length > 0) parts[0] = parts[0].replace(/^(\d+) /, `$1 ${adjective} `);
  return parts.length <= 1 ? (parts[0] ?? "") : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;
}

/**
 * The sign of work: a ring before the word, in "Working" and in "Send to Agent N" while the agent works. The canvas's own
 * spinner (the one Saving uses, same size and stroke) while progress is unknown; once the agent's last report carries a count,
 * the ring stops and shows that share filled, growing smoothly as reports arrive. In the word's own solid ink, on a solid track;
 * still where motion is reduced (the share still shown).
 */
export function WorkRing({ share }: { share: number | null }) {
  if (share === null)
    return (
      <span className="inline-flex shrink-0" data-canvas-work-ring="spinning">
        <IconSpinner size={13} className="animate-spin motion-reduce:animate-none" />
      </span>
    );
  const length = 2 * Math.PI * 9;
  return (
    <svg
      width={13}
      height={13}
      viewBox="0 0 24 24"
      fill="none"
      strokeWidth={1.75}
      strokeLinecap="round"
      aria-hidden="true"
      className="shrink-0 -rotate-90"
      data-canvas-work-ring="filled"
      data-canvas-work-share={share.toFixed(3)}
    >
      <circle cx="12" cy="12" r="9" className="stroke-[rgb(232_233_233)]" />
      <circle
        cx="12"
        cy="12"
        r="9"
        stroke="currentColor"
        strokeDasharray={`${(length * Math.max(0.02, Math.min(1, share))).toFixed(2)} ${length.toFixed(2)}`}
        className="transition-[stroke-dasharray] duration-500 ease-out motion-reduce:transition-none"
      />
    </svg>
  );
}

export function HandoffButton({
  prompt,
  canvas,
  onClearAll,
  folded = false,
  unsaved = null,
  onSent,
}: {
  /** Comments being written and not saved, which a send does not carry: the menu names how many, and `go` goes to one. */
  unsaved?: { count: number; go: () => void } | null;
  /** A send went through: `sent` when an agent picked it up or it is taken by the working agent after its round, `kept` when no
      agent was waiting. Not called when it failed. */
  onSent?: (outcome: "sent" | "kept") => void;
  /** Too narrow a window for its word: the main part keeps its count, the word stays its accessible name. */
  folded?: boolean;
  /** The hand-off: its text is what Copy copies, `waiting` is the number on the button. */
  prompt: ReturnType<typeof handoffPrompt>;
  /** The canvas's slug, which names where the hand-off is marked. */
  canvas: string;
  onClearAll: () => void;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  /* The whole button-plus-menu, so a press on the button itself is not read as a press outside. */
  const boxRef = useRef<HTMLDivElement | null>(null);
  /** The arrow that opens the menu, where Escape gives the focus back. */
  const arrowRef = useRef<HTMLButtonElement | null>(null);
  /** The main part's id while it is a status, which names it on the arrow. */
  const statusId = useId();
  /** Clear Unsent, pressed once: the second press deletes. */
  const [armed, setArmed] = useState(false);
  /** What the last Copy did, null until it is pressed; "copied" goes back after a moment. */
  const [copied, setCopied] = useState<"copied" | "blocked" | null>(null);
  /** A send on its way. */
  const [sending, setSending] = useState(false);
  /* Set at the press itself: two presses inside one task both see `sending` still false, and must make one send. */
  const sendingNow = useRef(false);
  /* Only the newest press's answer counts, so a slow earlier one cannot overwrite it. */
  const latest = useRef(0);
  /**
   * The last hand-off that went through: the ids it carried and its words. Kept in the viewer's browser per canvas, so Sent stays
   * across a reload until something new waits.
   */
  const [handedOff, setHandedOff] = useState<HandedOff | null>(() => readHandedOff(canvas));
  useEffect(() => setHandedOff(readHandedOff(canvas)), [canvas]);
  const keys = prompt.waiting.map(sentKey);
  const alreadySent = Boolean(handedOff && handedOff.outcome === "sent" && keys.length > 0 && keys.every((key) => handedOff.ids.includes(key)));
  /*
   * What the menu counts as still to send, and what Clear Unsent takes, by the record's own stamp (`handedOff` in note-state.mjs,
   * the server's rule for Clear Unsent), which a Send, a Send kept for the next agent and Copy all set, from any browser. One with
   * no `handedOffAt` at all counts as sent. The viewer's record covers a press whose stamp the page has not read back yet.
   */
  const unsent = prompt.waiting.filter((one) => !handedOffRecord(one) && !handedOff?.ids.includes(sentKey(one)));
  /*
   * What a press on the main part sends, and what its count says: the records no hand-off carried yet, and those edited since the
   * hand-off that carried them. One the agent already holds (stamped by a Send or a Copy from any browser, not yet worked) is not
   * offered again, whatever the agent did with it since.
   */
  const fresh = prompt.waiting.filter((one) => notCarried(one) && !handedOff?.ids.includes(sentKey(one)));
  /* What waits on the agent but was already handed over, and whether that hand-over was this browser's Copy. */
  const handedOver = prompt.waiting.filter((one) => !unsent.includes(one));
  const copiedHere = Boolean(
    handedOff?.outcome === "copied" && handedOver.length > 0 && handedOver.every((one) => handedOff.ids.includes(sentKey(one))),
  );
  /* What the agent is doing on this canvas, and whether an agent can take a send at all. */
  const status = useAgentStatus(canvas);
  const working = Boolean(status?.working);
  /* Questions wait for answers: the button asks for them until every one is answered, new comments or not. */
  /* An answer this page sent and the server took counts as given at once, before the agent's state is read again. */
  const answered = useAnsweredOnPage(canvas);
  const serverOpen = status?.questions?.open;
  useEffect(() => {
    if (serverOpen) settleAnswered(canvas, serverOpen);
  }, [canvas, serverOpen]);
  const openQuestions = working ? (serverOpen ?? []).filter((id) => !answered.has(id)) : [];
  const asking = openQuestions.length > 0;
  /**
   * No agent can take a send: none listens and none works (it would take a send after its round), as the server tells before any
   * press; or a press just found none, until an agent listens again. Unknown (no answer yet) offers the send.
   */
  const [noAgentAtPress, setNoAgentAtPress] = useState<string | null>(null);
  const canTake = status === null || working || status.listening;
  useEffect(() => {
    if (status && (status.working || status.listening)) setNoAgentAtPress(null);
  }, [status]);
  const copyMode = !canTake || noAgentAtPress !== null;
  /* The time of the last report shows once it is old, with nothing else read. */
  useTick(working, 15_000);
  /** A send that just went through: Sent, with its check, for a moment. */
  const [justSent, setJustSent] = useState(false);
  useEffect(() => {
    if (!justSent) return;
    const timer = window.setTimeout(() => setJustSent(false), SENT_MS);
    return () => window.clearTimeout(timer);
  }, [justSent]);
  const workingNow = useRef(working);
  workingNow.current = working;
  /** The message shows by itself a moment when it says something the reviewer must know (`MESSAGE_MS`). */
  const [told, setTold] = useState(0);
  const tell = useCallback(() => setTold((one) => one + 1), []);
  const [telling, setTelling] = useState(false);
  useEffect(() => {
    if (told === 0) return;
    setTelling(true);
    const timer = window.setTimeout(() => setTelling(false), MESSAGE_MS);
    return () => window.clearTimeout(timer);
  }, [told]);
  /* The agent stopped mid-round: its session ended before the round was done (on any page load, until a new session starts). */
  const stopped = agentStopped(status);
  /* What must be known: the agent stopped, no agent listening, the session ended, questions waiting. Said once on the change. */
  const mustKnow = asking ? "answers" : stopped ? "stopped" : copyMode ? (status?.sessionEndedAt ? "ended" : "no-agent") : null;
  useEffect(() => {
    if (mustKnow) tell();
  }, [mustKnow, tell]);
  /*
   * Comments sent while the agent works: when its count of those added to the round, or of those it takes right after, rises,
   * that is said alone for its moment (the second when both rise at once), with how many the rise carried.
   */
  const lateJoined = working ? (status?.late?.joined ?? null) : null;
  const lateAfter = working ? (status?.late?.after ?? null) : null;
  const lateSeen = useRef<AgentLate | null>(null);
  const [lateLine, setLateLine] = useState<string | null>(null);
  useEffect(() => {
    const was = lateSeen.current ?? { joined: 0, after: 0 };
    lateSeen.current = lateJoined === null || lateAfter === null ? null : { joined: lateJoined, after: lateAfter };
    if (lateJoined === null || lateAfter === null) return;
    const after = lateAfter - was.after;
    const joined = lateJoined - was.joined;
    if (after > 0) setLateLine(lateSendLine("after", after));
    else if (joined > 0) setLateLine(lateSendLine("joined", joined));
    else return;
    tell();
  }, [lateJoined, lateAfter, tell]);
  useEffect(() => {
    if (!lateLine) return;
    const timer = window.setTimeout(() => setLateLine(null), MESSAGE_MS);
    return () => window.clearTimeout(timer);
  }, [lateLine]);
  /* Who is told a send went through (the review mode's closing step leaves the mode on it). */
  const onSentNow = useRef(onSent);
  onSentNow.current = onSent;
  const send = useCallback(() => {
    if (sending || sendingNow.current) return;
    sendingNow.current = true;
    const press = ++latest.current;
    const going = { ids: prompt.waiting.map(sentKey), summary: sendSummary(prompt.waiting) };
    setSending(true);
    void saveHandoff(canvas).then(({ ok, status: code, listening }) => {
      sendingNow.current = false;
      if (press !== latest.current) return;
      setSending(false);
      /* The agent at work takes it after its round: that is sent too, and said under the button. */
      const taken = ok && (listening || workingNow.current);
      if (taken) {
        const record = { ...going, outcome: "sent" as const };
        setHandedOff(record);
        writeHandedOff(canvas, record);
        setJustSent(true);
        if (workingNow.current) tell();
        onSentNow.current?.("sent");
        return;
      }
      /* It could not arrive: the button turns to Copy Prompt now and says why. Nothing opens by itself. */
      setNoAgentAtPress(ok ? NO_AGENT_LISTENING : failureReason(code));
      if (ok) onSentNow.current?.("kept");
    });
  }, [canvas, prompt.waiting, sending, tell]);
  /* "Copied" says what the press did, then the words go back. */
  useEffect(() => {
    if (copied !== "copied") return;
    const timer = window.setTimeout(() => setCopied(null), COPIED_MS);
    return () => window.clearTimeout(timer);
  }, [copied]);
  /*
   * For a stopped agent the prompt opens with what the next session must do: continue the unfinished round. The waiting comments
   * below it are every one not yet worked, so the ones the stopped session had taken and any sent since; the ones it had already
   * marked worked during that round are named, since their round never passed.
   */
  const [workedInRound, setWorkedInRound] = useState<string[]>([]);
  const stoppedFrom = stopped ? (status?.startedAt ?? null) : null;
  useEffect(() => {
    if (!stoppedFrom) return;
    let alive = true;
    void loadComments(canvas)
      .then(({ comments }) => {
        if (alive) setWorkedInRound(comments.filter((one) => one.consumedAt && Date.parse(one.consumedAt) >= Date.parse(stoppedFrom)).map((one) => one.id));
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [canvas, stoppedFrom]);
  const promptText = stopped && status?.sessionEndedAt ? `${stoppedLead(status.sessionEndedAt, workedInRound)}\n\n${prompt.text}` : prompt.text;
  const copy = async () => {
    const done = await copyText(promptText);
    setCopied(done ? "copied" : "blocked");
    /* The records Copy carries are handed off through the chat, so they are recorded as a Send's are. */
    if (!done) return;
    void markCopied(canvas);
    const record = { ids: prompt.waiting.map(sentKey), summary: sendSummary(prompt.waiting), outcome: "copied" as const };
    setHandedOff(record);
    writeHandedOff(canvas, record);
  };
  const [menuPresent, menuShown] = useOpenState(menuOpen);
  const closeMenu = useCallback(() => {
    setMenuOpen(false);
    setArmed(false);
  }, []);
  useDismissOnOutside(menuOpen, boxRef, closeMenu);
  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") arrowRef.current?.focus();
    };
    /* In the capture phase, beside the menu's own Escape, which goes no further (`useDismissOnOutside`). */
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [menuOpen]);
  /**
   * The main part, one per situation: Sending, then Sent for a moment; Needs Your Answers while questions wait (a press opens
   * the first); Copy Prompt when no agent can take a send; Send to Agent with the count when something new waits (the ring
   * while the agent works); Working when the agent works with nothing new; Sent while everything waiting went to an agent that
   * has not begun; else Send to Agent.
   */
  const main = sending
    ? "sending"
    : justSent && fresh.length === 0
      ? "sent"
      : asking
        ? "answers"
        : stopped
          ? "stopped"
          : copyMode
          ? "copy"
          : working
            ? fresh.length > 0
              ? "working-send"
              : "working"
            : fresh.length === 0 && prompt.waiting.length > 0
              ? "sent"
              : "rest";
  /* While a send is on its way the button keeps the words that were pressed; only its answer changes them, to Sent. */
  const pressable = main !== "sent" && main !== "working";
  const look: SendLook =
    main === "copy" ? "copy" : main === "sent" ? "sent" : main === "working" ? "working" : main === "answers" ? "answers" : main === "stopped" ? "stopped" : "send";
  const share = status?.step?.total ? (status.step.done ?? 0) / status.step.total : null;
  const ring = working && (main === "working" || main === "working-send") ? <WorkRing share={share} /> : null;
  /**
   * A press's one confirmation (Sent, Copied) is drawn at the width the pressed button had, so nothing in the top bar moves, and
   * the button comes back as it was pressed. The width is read at the press.
   */
  const [held, setHeld] = useState<number | null>(null);
  /* Only the press's own moment: Sent that stands because everything waiting was carried earlier takes its own width. */
  const confirming = (main === "sent" && justSent) || main === "sending" || (main === "copy" && copied === "copied");
  useEffect(() => {
    if (!confirming) setHeld(null);
  }, [confirming]);
  const hold = () => setHeld(mainRef.current?.getBoundingClientRect().width ?? null);
  const heldStyle = held !== null && confirming ? { minWidth: held } : undefined;
  /* A confirmation is shorter than the pressed words: it sits at the arrow's side of the held width, not at its start. */
  /* The message under the button: why there is no agent (and when the session ended), the questions, or what the agent does. */
  /*
   * One message at a time, the highest first: why no agent can take a send (the ended session in its place), the questions, a
   * late send's outcome for its moment, then what the agent does now.
   */
  const message = stopped && status?.sessionEndedAt
    ? stoppedLine(status.sessionEndedAt)
    : copyMode
    ? noAgentAtPress && noAgentAtPress !== NO_AGENT_LISTENING
      ? noAgentAtPress
      : status?.sessionEndedAt
        ? sessionEndedLine(status.sessionEndedAt)
        : NO_AGENT_LISTENING
    : !asking && lateLine
      ? lateLine
      : agentMessage(status?.questions && answered.size > 0 ? { ...status, questions: { ...status.questions, open: status.questions.open.filter((id) => !answered.has(id)) } } : status);
  /** The pointer or the keyboard is on the button. */
  const [hovered, setHovered] = useState(false);
  const mainRef = useRef<HTMLElement | null>(null);
  /** The question a press on Needs Your Answers opened last. */
  const lastOpened = useRef<string | null>(null);
  /* A keyboard or pointer press on the main part that turns it into a status leaves the focus on the arrow, not on nothing. */
  const mainFocused = useRef(false);
  useLayoutEffect(() => {
    if (pressable || !mainFocused.current) return;
    mainFocused.current = false;
    arrowRef.current?.focus();
  }, [pressable]);
  const messageOpen = (hovered || telling) && message !== null && !menuOpen;
  /* The menu's summary: what a send carries, in counts and words; once everything went, what was sent. */
  const summary =
    alreadySent && handedOff
      ? `Sent: ${handedOff.summary.replace(/ to send.*$/, "")}`
      : unsent.length > 0
        ? `${sendSummary(unsent)} to send`
        : handedOver.length > 0
          ? copiedHere
            ? `${sendSummary(handedOver)} copied`
            : `Sent: ${sendSummary(handedOver)}`
          : "Nothing to send";
  const press = () => {
    if (main === "sending") return;
    if (main === "copy") {
      hold();
      void copy();
      return;
    }
    if (main === "stopped") {
      setMenuOpen(true);
      return;
    }
    if (main === "answers") {
      /* The first one still waiting, going on past the one opened last: the agent's state can lag the answer just sent. */
      const order = status?.questions?.ids ?? openQuestions;
      const after = lastOpened.current ? order.indexOf(lastOpened.current) : -1;
      const next = openQuestions.find((id) => order.indexOf(id) > after) ?? openQuestions[0];
      lastOpened.current = next;
      openComment(next);
      return;
    }
    /* Nothing new to send: the menu. */
    if (fresh.length === 0) {
      setMenuOpen(true);
      return;
    }
    hold();
    send();
    /* What is being written does not go with it: the menu opens and says so. */
    if (unsaved) setMenuOpen(true);
  };
  return (
    <div className="relative" ref={boxRef}>
      {/* One solid pill in two parts: the main part does what it says, the arrow opens the menu. While it says a status the main
          part is no button (greyed, no press, no tab stop, named on the arrow). */}
      <div className={cn("relative inline-flex h-9 items-center rounded-full", BAR_SOLID)} data-canvas-handoff="">
        {pressable ? (
          <button
            ref={(node) => {
              mainRef.current = node;
            }}
            type="button"
            onClick={press}
            onPointerEnter={() => setHovered(true)}
            onPointerLeave={() => setHovered(false)}
            onFocus={() => {
              mainFocused.current = true;
              setHovered(true);
            }}
            onBlur={() => {
              mainFocused.current = false;
              setHovered(false);
            }}
            style={heldStyle}
            className={cn(MAIN_PART, PART_HOVER, "focus-visible:ring-inset", FOCUS_RING_WIDTH, PART_RING)}
            data-canvas-handoff-send={main}
            data-canvas-handoff-look={look}
          >
            {main === "copy" ? (
              <>
                {copied === "copied" ? <IconCheck size={14} /> : <IconCopy size={14} />}
                <span className={folded ? "sr-only" : undefined}>{copied === "copied" ? COPIED_WORDS : COPY_WORDS}</span>
                {copied === "copied" ? null : <span className={folded ? "tabular-nums font-medium" : COUNT}>{prompt.waiting.length}</span>}
              </>
            ) : main === "answers" ? (
              <span className={folded ? "sr-only" : undefined}>{NEEDS_ANSWERS_WORDS}</span>
            ) : main === "stopped" ? (
              <>
                <span className={cn("inline-flex", STOPPED_INK)} data-canvas-stopped-icon="">
                  <IconWarning size={14} />
                </span>
                <span className={folded ? "sr-only" : undefined}>{STOPPED_WORDS}</span>
              </>
            ) : (
              <>
                {ring ?? <IconClaude size={14} />}
                <span className={folded ? "sr-only" : undefined}>Send to Claude</span>
                {/* Everything no hand-off carried yet, verdicts included since they are comments. */}
                <span className={folded ? "tabular-nums font-medium" : COUNT}>{fresh.length}</span>
              </>
            )}
          </button>
        ) : (
          <span
            ref={(node) => {
              mainRef.current = node;
            }}
            id={statusId}
            role="status"
            onPointerEnter={() => setHovered(true)}
            onPointerLeave={() => setHovered(false)}
            style={heldStyle}
            className={cn(MAIN_PART, STATUS_INK, "cursor-default")}
            data-canvas-handoff-send={main}
            data-canvas-handoff-look={look}
          >
            {main === "sent" ? (
              <>
                <IconCheck size={14} />
                <span className={folded ? "sr-only" : undefined}>Sent to Claude</span>
                {/* The confirmation keeps the button's own parts, so it fills the width the press held. */}
                <span className={folded ? "tabular-nums font-medium" : COUNT}>{handedOver.length}</span>
              </>
            ) : (
              <>
                {ring}
                <span className={folded ? "sr-only" : undefined}>{WORKING_WORDS}</span>
              </>
            )}
          </span>
        )}
        {/* The message: one line under the button, shown by itself a moment when it must be known, and on hover or focus. */}
        <CutTextHint
          anchor={mainRef.current}
          text={messageOpen && message ? message : ""}
          open={messageOpen}
        />
        <span aria-hidden className="h-4 w-px bg-[rgb(216_217_217)]" />
        <button
          ref={arrowRef}
          type="button"
          aria-label="More send options"
          aria-expanded={menuOpen}
          aria-haspopup="menu"
          aria-describedby={pressable ? undefined : statusId}
          onFocus={pressable ? undefined : () => setHovered(true)}
          onBlur={pressable ? undefined : () => setHovered(false)}
          onClick={() => {
            setArmed(false);
            if (!menuOpen) setCopied(null);
            setMenuOpen((open) => !open);
          }}
          className={cn("inline-flex h-9 w-8 items-center justify-center rounded-r-full focus-visible:ring-inset", PART_HOVER, FOCUS_RING_WIDTH, PART_RING)}
          data-canvas-handoff-more=""
        >
          <IconChevron className={cn("transition-transform motion-reduce:transition-none", menuOpen && "rotate-180")} />
        </button>
      </div>
      {/* The canvas menu's own style: one summary line, then rows. It never opens by itself. */}
      {menuPresent ? (
        <div
          data-open={menuShown}
          style={MOTION_STYLE}
          role="menu"
          className={cn("absolute right-0 top-[calc(100%+12px)] w-[min(300px,calc(100vw-40px))] origin-top-right p-2", PANEL_SURFACE, PANEL_MOTION)}
          data-canvas-chrome=""
          data-canvas-send-menu=""
        >
          <div className={MENU_LABEL} data-canvas-send-summary="">
            {stopped && status?.sessionEndedAt ? stoppedLine(status.sessionEndedAt) : summary}
          </div>
          {unsaved ? (
            <button
              type="button"
              className={cn("mx-3 mb-1.5 block rounded-full text-left text-[0.75rem] font-medium leading-snug text-white underline underline-offset-2", FOCUS_RING)}
              onClick={() => {
                closeMenu();
                unsaved.go();
              }}
              data-canvas-handoff-unsaved=""
            >
              {unsavedLine(unsaved.count)}
            </button>
          ) : null}
          {asking && fresh.length > 0 ? (
            <button
              type="button"
              role="menuitem"
              className={cn(MENU_ITEM, MENU_QUIET)}
              onClick={() => {
                send();
                closeMenu();
              }}
              data-canvas-send-new=""
            >
              <span className="grid h-4 w-4 shrink-0 place-items-center">
                <IconClaude size={16} />
              </span>
              Send {fresh.length} New {fresh.length === 1 ? "Comment" : "Comments"}
            </button>
          ) : null}
          <button type="button" role="menuitem" className={cn(MENU_ITEM, MENU_QUIET)} onClick={() => void copy()} data-canvas-send-copy="">
            <span className="grid h-4 w-4 shrink-0 place-items-center">{copied === "copied" ? <IconCheck size={16} /> : <IconCopy size={16} />}</span>
            {copied === "copied" ? "Copied" : copied === "blocked" ? "The browser blocked copying" : COPY_WORDS}
          </button>
          {/* Only what was never sent, and only when there is some. Two presses, because it deletes: the first names what goes. */}
          {unsent.length > 0 ? (
          <button
            type="button"
            role="menuitem"
            className={cn(MENU_ITEM, DANGER)}
            onClick={() => {
              if (!armed) {
                setArmed(true);
                return;
              }
              onClearAll();
              closeMenu();
            }}
            data-canvas-send-clear=""
          >
            <span className="grid h-4 w-4 shrink-0 place-items-center">
              <IconTrash size={16} />
            </span>
            {armed ? `Clear ${sendSummary(unsent, "unsent")}?` : CLEAR_WORDS}
          </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
