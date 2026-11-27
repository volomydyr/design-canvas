import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { handoffPrompt } from "../handoff";
import type { CanvasComment } from "../types";

/** Requests come from the canvas page, which a browser marks same-origin; a test that means another sender says so. */
const Request = class extends globalThis.Request {
  constructor(input: RequestInfo | URL, init: RequestInit = {}) {
    const headers = new Headers(init.headers);
    if (!headers.has("sec-fetch-site")) headers.set("sec-fetch-site", "same-origin");
    super(input, { ...init, headers });
  }
};


/**
 * A comment on a component's card is filed under `system:<set id>`: the route takes it when the design system has pictures of
 * that set, and the Hand Off tells the agent the fix goes in the component's file and its pictures are retaken.
 */
describe("comments on the Design System tab", () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), "canvas-system-comments-"));
    const system = path.join(dir, "design-canvas", "shots", "_system");
    mkdirSync(system, { recursive: true });
    writeFileSync(path.join(system, "manifest.json"), JSON.stringify({ builtAt: "2026-01-01T00:00:00.000Z", sets: [{ id: "button" }] }));
    vi.spyOn(process, "cwd").mockReturnValue(dir);
    vi.resetModules();
  });
  afterEach(() => {
    vi.restoreAllMocks();
    rmSync(dir, { recursive: true, force: true });
  });

  const post = (route: { POST: (request: Request) => Promise<Response> }, screenId: string) =>
    route.POST(
      new Request("http://localhost/api/design-canvas/comments?canvas=t", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          note: "Why are there two of these?",
          screenId,
          flowId: "system",
          label: "Button",
          route: "components/button.tsx",
          region: { xPct: 1, yPct: 1, wPct: 10, hPct: 10 },
          image: "data:image/png;base64,iVBORw0KGgo=",
        }),
      }),
    );

  it("takes a comment on a set the design system has, with the component's file as its route", async () => {
    const route = await import("../comments-route");
    const response = await post(route, "system:button");
    expect(response.status).toBe(200);
    const { comments } = (await response.json()) as { comments: CanvasComment[] };
    expect(comments).toHaveLength(1);
    expect(comments[0]).toMatchObject({ screenId: "system:button", flowId: "system", route: "components/button.tsx" });
  });

  it("refuses a set the design system has no pictures of", async () => {
    const route = await import("../comments-route");
    const response = await post(route, "system:nope");
    expect(response.status).toBe(400);
    expect(((await response.json()) as { error: string }).error).toContain('the design system has no picture of "nope"');
  });

  it("hands the agent the component's file and the retake, never calling the note homeless", () => {
    const comment: CanvasComment = {
      id: "c1",
      flowId: "system",
      screenId: "system:button",
      label: "Button",
      route: "components/button.tsx",
      state: null,
      region: { xPct: 0, yPct: 0, wPct: 10, hPct: 10 },
      image: "c1.png",
      note: "Why are there two of these?",
      createdAt: "2026-01-01T00:00:00.000Z",
    };
    const { text } = handoffPrompt({ canvas: "t", file: "design-canvas/comments/t.json", explore: false, settled: false, comments: [comment], removing: null, screens: [] });
    expect(text).toContain("1 of them (c1) are on the Design System tab");
    expect(text).toContain("node <skill>/tool/system-capture.mjs --only button, and mark them worked:");
    expect(text).toContain("drain.mjs --canvas t --ids c1");
    expect(text).not.toContain("no longer declares");
  });
});
