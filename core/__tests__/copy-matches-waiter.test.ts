// @vitest-environment node
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import * as React from "react";
import { afterAll, describe, expect, it } from "vitest";

import { shotsRoute } from "../shots-route";
import type { CanvasComment, CanvasDeclaration } from "../types";
import { expandVariants } from "../variants";

/**
 * Copy and Send hand over the same instructions: the prompt the page puts on the clipboard (`pageHandoff`, with `mapped` read from
 * the shots route's `?mapped=1`) is the prompt the waiter prints when Send wakes it (`buildPrompt` in tool/wait-handoff.mjs), for
 * an exploration built from a question map and for one written by hand.
 *
 * The waiter is the skill's own: `DESIGN_CANVAS_SKILL`, or the folder above core/ when that folder is the skill (it holds
 * SKILL.md). Inside the skill the comparison always runs, so a missing waiter or hand-off bundle (`node tool/app/build.mjs`)
 * fails it; only a copy of core/ outside the skill with no `DESIGN_CANVAS_SKILL` skips it, and says so.
 */
const HERE = path.dirname(fileURLToPath(import.meta.url));
const ABOVE = path.resolve(HERE, "..", "..");
const SKILL = process.env.DESIGN_CANVAS_SKILL ?? ABOVE;
const WAITER = path.join(SKILL, "tool", "wait-handoff.mjs");
const BUNDLE = path.join(SKILL, "tool", "app", "dist", "handoff.mjs");
const inSkill = Boolean(process.env.DESIGN_CANVAS_SKILL) || existsSync(path.join(ABOVE, "SKILL.md"));
const SKIPPED = "skipped: this core/ is outside the skill; set DESIGN_CANVAS_SKILL to the skill folder to run it";
if (!inSkill) console.warn(`copy-matches-waiter ${SKIPPED}`);

(globalThis as { React?: typeof React }).React = React;
const { pageHandoff } = await import("../canvas-handoff");

const DECLARATION: CanvasDeclaration = {
  title: "Trips",
  flows: [{ id: "browse", title: "Browse trips", screens: [{ id: "trip-list", label: "Trip list", route: "/trips" }] }],
  explorations: [
    {
      id: "layout",
      title: "How should the trip list read?",
      surface: "Trip list",
      screens: [
        { id: "layout-1-board", label: "Board", route: "/x/board" },
        { id: "layout-2-table", label: "Table", route: "/x/table" },
        { id: "layout-3-cards", label: "Cards", route: "/x/cards" },
      ],
    },
  ],
} as CanvasDeclaration;

const comment = (id: string, screenId: string, extra: Partial<CanvasComment> = {}): CanvasComment =>
  ({
    id,
    flowId: "browse",
    screenId,
    label: screenId,
    route: "/trips",
    state: null,
    region: { xPct: 0, yPct: 0, wPct: 10, hPct: 10 },
    image: `design-canvas/comments/trips/${id}.png`,
    note: "Tighten the spacing",
    createdAt: "2026-01-01T00:00:00.000Z",
    ...extra,
  }) as CanvasComment;

/* A note, a like and a dislike: the plain line and an exploration round. */
const COMMENTS = [
  comment("c1", "trip-list"),
  comment("c2", "layout-1-board", { kind: "like", flowId: "layout", note: "Liked." }),
  comment("c3", "layout-2-table", { kind: "dislike", flowId: "layout", note: "Disliked." }),
];

const roots: string[] = [];
afterAll(() => roots.forEach((root) => rmSync(root, { recursive: true, force: true })));

/** A throwaway project: the declaration, a captured canvas, and the review file signed with its own machine key. */
async function project(mapped: boolean) {
  const root = mkdtempSync(path.join(tmpdir(), "canvas-copy-waiter-"));
  roots.push(root);
  const canvasDir = path.join(root, "design-canvas");
  mkdirSync(path.join(canvasDir, "project"), { recursive: true });
  writeFileSync(path.join(canvasDir, "project", "flows.ts"), `export const CANVASES = ${JSON.stringify({ trips: DECLARATION })};\n`);
  mkdirSync(path.join(canvasDir, "shots", "trips"), { recursive: true });
  writeFileSync(path.join(canvasDir, "shots", "trips", "manifest.json"), JSON.stringify({ shots: [] }));
  if (mapped) {
    mkdirSync(path.join(canvasDir, "project", "explore", "trips"), { recursive: true });
    writeFileSync(path.join(canvasDir, "project", "explore", "trips", "map.json"), "{}");
  }
  process.env.CANVAS_ANSWERS_FILE = path.join(root, "machine", "answers.json");
  const { commentPaths, writeCommentFile } = await import(pathToFileURL(path.join(SKILL, "core", "comment-file.mjs")).href);
  await writeCommentFile(commentPaths(canvasDir, "trips"), { comments: COMMENTS });
  return canvasDir;
}

describe.skipIf(!inSkill)(inSkill ? "Copy's prompt is the waiter's prompt" : `Copy's prompt is the waiter's prompt (${SKIPPED})`, () => {
  it("has the skill's waiter and its hand-off bundle to compare with", () => {
    expect(existsSync(WAITER), `no waiter at ${WAITER}`).toBe(true);
    expect(existsSync(BUNDLE), `no hand-off bundle at ${BUNDLE}: run node tool/app/build.mjs`).toBe(true);
  });
  for (const mapped of [true, false]) {
    it(`on an exploration ${mapped ? "built from a question map" : "written by hand"}, from any tab`, async () => {
      const canvasDir = await project(mapped);
      const route = shotsRoute({ trips: DECLARATION }, { canvasDir: () => canvasDir, hidden: () => false });
      const answer = await (await route.GET(new Request("http://localhost/api/design-canvas/shots?canvas=trips&mapped=1"))).json();
      expect(answer).toEqual({ mapped });
      const page = pageHandoff({
        canvas: "trips",
        declaration: expandVariants(DECLARATION),
        mapped: answer.mapped,
        comments: COMMENTS,
        removing: null,
      });
      const { buildPrompt } = await import(pathToFileURL(WAITER).href);
      const waiter = await buildPrompt(canvasDir, "trips");
      expect(waiter.error).toBeUndefined();
      expect(page.text).toBe(waiter.text);
      /* The round is there, and names the map's commands only when there is a map. */
      expect(page.text).toContain("The next round of the exploration");
      expect(page.text.includes("explore-map.mjs")).toBe(mapped);
    });
  }

  it("on the Design System canvas, as the canvas server adds it (no screens, no map)", async () => {
    const canvasDir = await project(false);
    mkdirSync(path.join(canvasDir, "shots", "_system"), { recursive: true });
    writeFileSync(path.join(canvasDir, "shots", "_system", "manifest.json"), JSON.stringify({ sets: [{ id: "button" }] }));
    const onParts = [
      comment("c1", "system:button", { flowId: "system", note: "Make the corners rounder" }),
      comment("c2", "cleanup:copies-1", { flowId: "cleanup", note: "Use the shared Button here" }),
    ];
    const { commentPaths, writeCommentFile } = await import(pathToFileURL(path.join(SKILL, "core", "comment-file.mjs")).href);
    await writeCommentFile(commentPaths(canvasDir, "design-system"), { comments: onParts });
    /* What tool/server/app.mjs serves for it, and the page asks no map for it. */
    const system = { title: "Design System", note: "The shared parts of the product, grouped by what they do", viewport: { w: 1440, h: 900 }, flows: [], system: true } as CanvasDeclaration;
    const page = pageHandoff({ canvas: "design-system", declaration: system, mapped: false, comments: onParts, removing: null });
    const { buildPrompt } = await import(pathToFileURL(WAITER).href);
    const waiter = await buildPrompt(canvasDir, "design-system");
    expect(waiter.error).toBeUndefined();
    expect(page.text).toBe(waiter.text);
    expect(page.text).toContain("--canvas design-system in the background");
  });
});
