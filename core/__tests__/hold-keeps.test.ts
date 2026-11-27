// @vitest-environment jsdom
import * as React from "react";
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { FramePin } from "../canvas-comments";
import type { AgentRound } from "../agent-status";
import type { CanvasComment, CanvasScreen, CanvasShot } from "../types";

/**
 * Hold to see before stays through the review of the round that changed the frame: Approve, Dismiss and the end of the review
 * (the approved notes deleted) leave it in place; it leaves once the agent takes work again, and on a picture the next round
 * replaced. The rule lives in the hold (`keptThisRound`) and in the shot's data (`previous.at`), so every frame's foot follows it.
 */
(globalThis as { React?: typeof React }).React = React;
const { CanvasFrame } = await import("../canvas-frame");
const { keptThisRound } = await import("../canvas-hold");
const { useAgentRound } = await import("../agent-status");
const { shotsRoute } = await import("../shots-route");
const { layoutSystem } = await import("../system");
const { SystemWorld } = await import("../system-world");

beforeEach(() => {
  (HTMLImageElement.prototype as { decode?: () => Promise<void> }).decode = () => Promise.resolve();
});

const KEPT = "2026-11-10T10:30:00.000Z";
const screen = { id: "home", label: "Home", route: "/home" } as CanvasScreen;
const shot = (previous: Record<string, unknown> | null = { hash: "was1", w: 1440, h: 1200, at: KEPT }, hash = "now1") =>
  ({ screenId: "home", url: "/home", file: "home.webp", w: 1440, h: 900, bytes: 1, capturedAt: KEPT, claims: [], stable: true, tries: 1, hash, ...(previous ? { previous } : {}) }) as CanvasShot;
const note = (extra: Partial<CanvasComment> = {}) =>
  ({ id: "c1", screenId: "home", region: { xPct: 10, yPct: 10, wPct: 20, hPct: 20 }, note: "Tighter", createdAt: "2026-11-10T09:00:00.000Z", consumedAt: KEPT, ...extra }) as CanvasComment;

let host: HTMLDivElement;
let root: Root;
let round: AgentRound | null = null;
beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  round = null;
});

/** The view's round for the canvas, as the canvas view makes it, so the frame reads the agent's state as it does on the page. */
function WithRound({ children }: { children: ReactNode }) {
  round = useAgentRound("tasks");
  return createElement(React.Fragment, null, children);
}
const draw = async ({ frameShot = shot(), isChanged = false, pins = [] as FramePin[], startedAt = "2026-11-10T10:00:00.000Z" as string | null } = {}) => {
  await act(async () => {
    root.render(
      createElement(
        WithRound,
        null,
        createElement(CanvasFrame, {
          canvas: "tasks",
          screen,
          groupId: "main",
          shot: frameShot,
          manifestLoaded: true,
          scale: 0.5,
          pins,
          nextNumber: 2,
          showTitle: false,
          commenting: false,
          onSave: async () => undefined,
          onDeletePin: () => undefined,
          onEditPin: async () => undefined,
          onFeedback: async () => undefined,
          openPin: null,
          onOpenPin: () => undefined,
          isChanged,
        }),
      ),
    );
  });
  await act(async () => {
    round?.observe({ working: false, startedAt, finishedAt: "2026-11-10T10:45:00.000Z", step: null, queued: 0, sessionEndedAt: null, questions: null });
  });
};
const action = () => host.querySelector<HTMLButtonElement>("[data-canvas-hold]");

describe("the hold through the review of its round", () => {
  it("stays after Approve, with the note approved and kept in the review", async () => {
    await draw({ pins: [{ comment: note({ approvedAt: "2026-11-10T11:00:00.000Z" }), n: 1 }] });
    expect(action()).not.toBeNull();
  });
  it("stays once the review ended and the approved note was deleted (Approve All's undo window over)", async () => {
    await draw({ pins: [] });
    expect(action()).not.toBeNull();
  });
  it("stays after Dismiss with words: the note is the agent's again", async () => {
    await draw({ pins: [{ comment: note({ consumedAt: null, note: "Still tight", history: [{ note: "Tighter", at: KEPT }], walkKeptAt: "2026-11-10T11:00:00.000Z" }), n: 1 }] });
    expect(action()).not.toBeNull();
  });
  it("leaves once the agent takes a Send after the picture was kept", async () => {
    await draw({ pins: [] });
    expect(action()).not.toBeNull();
    await act(async () => {
      round?.observe({ working: true, startedAt: "2026-11-10T12:00:00.000Z", finishedAt: "2026-11-10T10:45:00.000Z", step: null, queued: 1, sessionEndedAt: null, questions: null });
    });
    expect(action()).toBeNull();
  });
  it("leaves every frame of the round once the agent takes a Send, an approved note and one still waiting for its verdict included", async () => {
    for (const pins of [[{ comment: note({ approvedAt: "2026-11-10T11:00:00.000Z" }), n: 1 }], [{ comment: note(), n: 1 }]]) {
      await draw({ pins, isChanged: true, startedAt: "2026-11-10T12:00:00.000Z" });
      expect(action()).toBeNull();
    }
  });
  it("leaves when the next round's picture replaces the frame's: the record no longer names the picture shown", async () => {
    await draw({ frameShot: shot(null, "now2") });
    expect(action()).toBeNull();
  });
  it("keeps the frame's own reasons for a record without its time, and stays absent while the original shows", async () => {
    await draw({ frameShot: shot({ hash: "was1", w: 1440, h: 1200 }) });
    expect(action()).toBeNull();
    await draw({ frameShot: shot({ hash: "was1", w: 1440, h: 1200 }), isChanged: true });
    expect(action()).not.toBeNull();
  });
});

describe("keptThisRound", () => {
  const previous = { hash: "was1", w: 1, h: 1, at: KEPT };
  it("is true for a picture kept at or after the last work began, or with no work known", () => {
    expect(keptThisRound(previous, { startedAt: "2026-11-10T10:00:00.000Z" })).toBe(true);
    expect(keptThisRound(previous, { startedAt: KEPT })).toBe(true);
    expect(keptThisRound(previous, null)).toBe(true);
    expect(keptThisRound(previous, { startedAt: null })).toBe(true);
  });
  it("is false after a later start, and for a record without its time", () => {
    expect(keptThisRound(previous, { startedAt: "2026-11-10T10:30:00.001Z" })).toBe(false);
    expect(keptThisRound({ hash: "was1", w: 1, h: 1 }, null)).toBe(false);
    expect(keptThisRound(null, null)).toBe(false);
  });
});

describe("the shot's data", () => {
  it("names when the frame's picture last changed under its record, else when it was kept", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "hold-keeps-"));
    try {
      const canvasDir = path.join(dir, "design-canvas");
      const shots = path.join(canvasDir, "shots", "tasks");
      mkdirSync(path.join(shots, "previous"), { recursive: true });
      const one = (id: string, hash: string) => ({ screenId: id, url: `/${id}`, file: `${id}.webp`, w: 1440, h: 900, bytes: 1, capturedAt: KEPT, claims: [], stable: true, tries: 1, hash });
      writeFileSync(path.join(shots, "manifest.json"), JSON.stringify({ shots: [one("home", "now1"), one("list", "now2")] }));
      writeFileSync(
        path.join(shots, "previous", "index.json"),
        JSON.stringify({ frames: { home: { hash: "was1", current: "now1", w: 1440, h: 900, at: "2026-11-09T10:00:00.000Z", changedAt: KEPT }, list: { hash: "was2", current: "now2", w: 1440, h: 900, at: KEPT } } }),
      );
      const route = shotsRoute({ tasks: { flows: [], screens: [] } as never }, { canvasDir: () => canvasDir, hidden: () => false });
      const manifest = (await (await route.GET(new Request("http://localhost/api/design-canvas/shots?canvas=tasks"))).json()) as { shots: Array<{ screenId: string; previous?: { at?: string } }> };
      const at = Object.fromEntries(manifest.shots.map((s) => [s.screenId, s.previous?.at]));
      expect(at).toEqual({ home: KEPT, list: KEPT });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("a Design System card's hold through the review of its round", () => {
  const cells = { "b/r/c": { w: 420, h: 40, hash: "new1" } };
  const BUTTON = { id: "button", name: "Button", group: "Buttons", source: "components/ui/button.tsx", blocks: [{ id: "b", title: "States", rows: [{ id: "r", label: "Default" }], columns: [{ id: "c", label: "Default" }], cells }] };
  const layout = layoutSystem({ builtAt: "x", sets: [BUTTON] } as never);
  const card = async ({ at = KEPT as string | null, mark = undefined as "changed" | undefined, pins = [] as FramePin[], startedAt = "2026-11-10T10:00:00.000Z" } = {}) => {
    await act(async () => {
      root.render(
        createElement(
          WithRound,
          null,
          createElement(SystemWorld, {
            layout,
            canvas: "tasks",
            comments: { pinsFor: () => pins, nextNumber: 1, commenting: false, onSave: async () => undefined, onDeletePin: () => undefined, onEditPin: async () => undefined, onFeedback: async () => undefined, openPin: null, onOpenPin: () => undefined },
            marks: mark ? { button: mark } : {},
            previous: { button: { hash: "old0000000000000", cells: ["b/r/c"], ...(at ? { at } : {}) } },
          } as never),
        ),
      );
    });
    await act(async () => {
      round?.observe({ working: false, startedAt, finishedAt: "2026-11-10T10:45:00.000Z", step: null, queued: 0, sessionEndedAt: null, questions: null });
    });
  };
  const cardNote = (extra: Partial<CanvasComment> = {}) => note({ screenId: "system:button", ...extra });
  it("stays after Approve, after Dismiss with words, and once the review ended with nothing left on the card", async () => {
    await card({ pins: [{ comment: cardNote({ approvedAt: "2026-11-10T11:00:00.000Z" }), n: 1 }] });
    expect(action()).not.toBeNull();
    await card({ pins: [{ comment: cardNote({ consumedAt: null, note: "Still tight" }), n: 1 }] });
    expect(action()).not.toBeNull();
    await card({});
    expect(action()).not.toBeNull();
  });
  it("leaves once the agent takes a Send, and keeps only the card's own reasons for a record without its time", async () => {
    await card({});
    await act(async () => {
      round?.observe({ working: true, startedAt: "2026-11-10T12:00:00.000Z", finishedAt: "2026-11-10T10:45:00.000Z", step: null, queued: 1, sessionEndedAt: null, questions: null });
    });
    expect(action()).toBeNull();
    await card({ at: null });
    expect(action()).toBeNull();
    await card({ at: null, mark: "changed" });
    expect(action()).not.toBeNull();
  });
});
