// @vitest-environment jsdom
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

/* JSX compiles to `React.createElement` with nothing configured, so the layer is loaded once React is global. */
(globalThis as { React?: typeof React }).React = React;
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { commentPaths, readCommentFile, writeCommentFile } from "../comment-file.mjs";
import { commentsRoute } from "../comments-route";
import type { CanvasComment } from "../types";

const { CommentLayer } = await import("../canvas-comments");

const ASKED = "Do you mean the first option is always preselected when someone lands here, or what?";
const comment = (): CanvasComment => ({
  id: "c17",
  flowId: "f",
  screenId: "home",
  label: "Home",
  route: "/",
  state: null,
  region: { xPct: 10, yPct: 10, wPct: 20, hPct: 20 },
  image: "design-canvas/comments/t/c17.png",
  note: "I see no answer yet",
  createdAt: "2026-11-01T10:00:00.000Z",
  history: [
    { note: "Make the header teal", at: "2026-11-02T10:00:00.000Z" },
    { note: ASKED, at: "2026-11-03T10:00:00.000Z" },
  ],
});

/**
 * An answer to a question asked in an earlier round is written onto that round (`PATCH { id, answer, round }`, a tool's write),
 * with the time it was given, and it consumes the note like any answer.
 */
describe("the route writes an answer onto an earlier round", () => {
  let dir: string;
  let env: string | undefined;
  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), "canvas-history-answers-"));
    env = process.env.CANVAS_ANSWERS_FILE;
    process.env.CANVAS_ANSWERS_FILE = path.join(dir, "machine", "answers.json");
  });
  afterEach(() => {
    if (env === undefined) delete process.env.CANVAS_ANSWERS_FILE;
    else process.env.CANVAS_ANSWERS_FILE = env;
    rmSync(dir, { recursive: true, force: true });
  });

  /* A tool's request: no browser marks it same-origin. */
  const patch = (body: unknown) =>
    commentsRoute({ canvasDir: () => dir }).PATCH(
      new globalThis.Request("http://localhost/api/design-canvas/comments?canvas=t", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      }),
    );

  it("puts the answer under the round that asked, and leaves the current words unanswered", async () => {
    await writeCommentFile(commentPaths(dir, "t"), { comments: [comment()] });
    const response = await patch({ id: "c17", consumed: true, answer: "Yes, the first option is preselected.", round: 2 });
    expect(response.status).toBe(200);
    const [after] = (await readCommentFile(commentPaths(dir, "t"))).comments as CanvasComment[];
    expect(after.history?.[1].answer).toBe("Yes, the first option is preselected.");
    expect(typeof after.history?.[1].answeredAt).toBe("string");
    expect(after.history?.[0].answer).toBeUndefined();
    expect(after.answer ?? null).toBeNull();
    expect(after.consumedAt).toBeTruthy();
  });

  it("refuses a round the note does not have", async () => {
    await writeCommentFile(commentPaths(dir, "t"), { comments: [comment()] });
    for (const round of [0, 3, 1.5, "2"]) {
      const response = await patch({ id: "c17", consumed: true, answer: "Yes.", round });
      expect(response.status).toBe(400);
    }
    const [after] = (await readCommentFile(commentPaths(dir, "t"))).comments as CanvasComment[];
    expect(after.consumedAt ?? null).toBeNull();
  });
});

/**
 * An answer written onto an earlier round after the reviewer sent it back sits on that round's tab, under the words it answers,
 * as the round's Answer. The box opens on the newest round.
 */
describe("an earlier round answered after it was sent back", () => {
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

  const render = (one: CanvasComment) =>
    act(() =>
      root.render(
        createElement(CommentLayer, {
          w: 1000,
          h: 800,
          picture: null,
          target: { screenId: "home", groupId: "f" },
          pins: [{ comment: one, n: 17 }],
          nextNumber: 18,
          commenting: false,
          onSave: async () => {},
          onDeletePin: () => {},
          onEditPin: async () => {},
          onFeedback: async () => {},
          openPin: "c17",
          onOpenPin: () => {},
        }),
      ),
    );
  const round = (n: number) => host.querySelector(`[data-canvas-round="${n}"]`)?.textContent ?? "";
  const show = (n: number) => act(() => host.querySelector<HTMLElement>(`[data-canvas-round-tab="${n}"]`)!.click());

  it("shows on its round's tab, the answer under the words it answers", () => {
    const one = comment();
    one.consumedAt = "2026-11-04T10:00:00.000Z";
    one.history![1] = { ...one.history![1], answer: "Yes, the first option is preselected.", answeredAt: "2026-11-04T10:00:00.000Z" };
    render(one);
    expect(host.querySelector('[data-canvas-round-tab="3"]')?.getAttribute("aria-selected")).toBe("true");
    expect(round(2)).toBe("");
    show(2);
    expect(round(2)).toContain(ASKED);
    expect(round(2)).toContain("Yes, the first option is preselected.");
    expect(round(2).indexOf(ASKED)).toBeLessThan(round(2).indexOf("Yes, the first option is preselected."));
    expect(round(2)).not.toContain("Make the header teal");
    show(1);
    expect(round(1)).toContain("Make the header teal");
  });

  it("stays on its own round once the note is sent back another time", () => {
    const one = comment();
    one.history![1] = { ...one.history![1], answer: "Yes, the first option is preselected.", answeredAt: "2026-11-04T10:00:00.000Z" };
    one.history!.push({ note: "I see no answer yet", at: "2026-11-05T10:00:00.000Z" });
    one.note = "Thanks, now make it the second one";
    render(one);
    expect(host.querySelector('[data-canvas-round-tab="4"]')?.getAttribute("aria-selected")).toBe("true");
    expect(round(4)).not.toContain(ASKED);
    show(2);
    expect(round(2)).toContain("Yes, the first option is preselected.");
  });
});
