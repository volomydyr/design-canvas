import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { loadComments, markViewed, personPresent, PERSON_INPUT } from "../comments-client";
import { nextWaiting } from "../../tool/new-frames.mjs";
import { firstVisit, machineVisit } from "../comments-route";
import type { CanvasCommentFile } from "../types";

/** Requests come from the canvas page, which a browser marks same-origin; a test that means another sender says so. */
const Request = class extends globalThis.Request {
  constructor(input: RequestInfo | URL, init: RequestInit = {}) {
    const headers = new Headers(init.headers);
    if (!headers.has("sec-fetch-site")) headers.set("sec-fetch-site", "same-origin");
    super(input, { ...init, headers });
  }
};


/**
 * The first visit records `viewedAt` and empties the waiting queue in one write, once. The capture queues nothing
 * before it (tool/tests/new-frames.test.mjs), so the marks a canvas collects while it is built are never shown.
 */
describe("firstVisit", () => {
  const file: CanvasCommentFile = { contract: "", updatedAt: "t", comments: [], waiting: { a: "new", b: "changed" } };

  it("records the visit and empties the queue", () => {
    expect(firstVisit(file, "2026-02-01T00:00:00.000Z")).toEqual({ ...file, viewedAt: "2026-02-01T00:00:00.000Z", waiting: {} });
  });

  it("is null once a visit is recorded, so a later visit changes nothing", () => {
    expect(firstVisit({ ...file, viewedAt: "2026-01-01T00:00:00.000Z" }, "2026-02-01T00:00:00.000Z")).toBeNull();
  });
});

describe("the comments route's first-visit write", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), "canvas-first-visit-"));
    vi.spyOn(process, "cwd").mockReturnValue(dir);
    vi.resetModules();
  });
  afterEach(() => {
    vi.restoreAllMocks();
    rmSync(dir, { recursive: true, force: true });
  });

  const review = (slug: string) => path.join(dir, "design-canvas", "comments", `${slug}.json`);
  const seed = (slug: string, body: unknown) => {
    mkdirSync(path.dirname(review(slug)), { recursive: true });
    writeFileSync(review(slug), JSON.stringify(body));
  };
  const visit = async (slug: string) => {
    const route = await import("../comments-route");
    const response = await route.PATCH(
      new Request(`http://localhost/api/design-canvas/comments?canvas=${slug}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ viewed: true }),
      }),
    );
    expect(response.status).toBe(200);
    return (await response.json()) as CanvasCommentFile;
  };
  const onDisk = (slug: string) => JSON.parse(readFileSync(review(slug), "utf8")) as CanvasCommentFile;

  it("sets viewedAt once and clears the queue, keeping the comments", async () => {
    seed("t", { comments: [{ id: "c1", screenId: "a", note: "x" }], waiting: { a: "new", b: "changed" } });
    const answered = await visit("t");
    expect(answered.waiting).toBeUndefined();
    expect(answered.viewedAt).toMatch(/^\d{4}-\d\d-\d\dT/);
    const first = onDisk("t");
    expect(first.viewedAt).toBe(answered.viewedAt);
    expect(first.waiting).toBeUndefined();
    expect(first.comments.map((one) => one.id)).toEqual(["c1"]);

    const again = await visit("t");
    expect(again.viewedAt).toBe(first.viewedAt);
    expect(readFileSync(review("t"), "utf8")).toBe(`${JSON.stringify(first, null, 2)}\n`);
  });

  it("keeps viewedAt through every later write, so the visit is never recorded twice", async () => {
    seed("t", { comments: [] });
    const { viewedAt } = await visit("t");
    const route = await import("../comments-route");
    await route.PATCH(
      new Request("http://localhost/api/design-canvas/comments?canvas=t", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ reviewed: ["a"] }),
      }),
    );
    expect(onDisk("t").viewedAt).toBe(viewedAt);
  });

  it("creates the review file for a canvas opened before anything wrote one", async () => {
    await visit("fresh");
    expect(existsSync(review("fresh"))).toBe(true);
    expect(onDisk("fresh").viewedAt).toBeTruthy();
  });
});

/** A person already at the page. */
const here = async () => undefined;

describe("the client's first-visit calls", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });
  const answer = (status: number, body: unknown = {}) =>
    vi.fn(async () => new Response(JSON.stringify(body), { status }));

  it("reports a canvas never visited only when the file was read", async () => {
    vi.stubGlobal("fetch", answer(200, { comments: [] }));
    expect((await loadComments("t")).unvisited).toBe(true);
    vi.stubGlobal("fetch", answer(200, { comments: [], viewedAt: "2026-01-01T00:00:00.000Z" }));
    expect((await loadComments("t")).unvisited).toBe(false);
    vi.stubGlobal("fetch", answer(500));
    expect((await loadComments("t")).unvisited).toBe(false);
  });

  it("sends one PATCH naming the canvas, once per page load, and returns the queue the file now holds", async () => {
    const fetch = answer(200, { comments: [], viewedAt: "x" });
    vi.stubGlobal("fetch", fetch);
    expect(await markViewed("trips", here)).toEqual({});
    expect(await markViewed("trips", here)).toBeNull();
    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/design-canvas/comments?canvas=trips");
    expect(init.method).toBe("PATCH");
    expect(JSON.parse(String(init.body))).toEqual({ viewed: true });
  });

  it("never counts an automated browser as the visit", async () => {
    const fetch = answer(200, { comments: [], viewedAt: "x" });
    vi.stubGlobal("fetch", fetch);
    vi.stubGlobal("navigator", { webdriver: true });
    await expect(markViewed("automated", here)).resolves.toBeNull();
    expect(fetch).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it("fails quietly where writes are refused or the request fails", async () => {
    const refused = answer(405);
    vi.stubGlobal("fetch", refused);
    await expect(markViewed("refused", here)).resolves.toBeNull();
    expect(refused).toHaveBeenCalledTimes(1);
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new Error("offline"))));
    await expect(markViewed("offline", here)).resolves.toBeNull();
  });
});

describe("only a person's browser is a visit", () => {
  const ask = (headers: Record<string, string>) => new Request("http://localhost/api/design-canvas/comments?canvas=t", { method: "PATCH", headers });
  const PERSON_UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36";

  it("tells the canvas's own browsers from a person's", () => {
    expect(machineVisit(ask({ "x-design-canvas-machine": "cover" }))).toMatch(/machine/);
    expect(machineVisit(ask({ "x-design-canvas-view": "live" }))).toMatch(/view/);
    expect(machineVisit(ask({ "user-agent": "Mozilla/5.0 HeadlessChrome/142.0.0.0" }))).toMatch(/headless/);
    expect(machineVisit(ask({ "user-agent": PERSON_UA, referer: "http://localhost:4107/design-canvas/?cover=first-run&agent=1" }))).toMatch(/cover/);
    expect(machineVisit(ask({ "user-agent": PERSON_UA, referer: "http://localhost:4107/design-canvas/first-run?agent=1" }))).toMatch(/agent/);
    expect(machineVisit(ask({ "user-agent": PERSON_UA, referer: "http://localhost:4107/design-canvas/first-run" }))).toBeNull();
  });

  it("waits for real input on a visible page, never a script's or a hidden tab's", async () => {
    const listeners = new Map<string, (event: Event) => void>();
    const doc = {
      visibilityState: "hidden" as DocumentVisibilityState,
      addEventListener: (name: string, fn: (event: Event) => void) => listeners.set(name, fn),
      removeEventListener: (name: string) => listeners.delete(name),
    };
    let done = false;
    void personPresent(doc as unknown as Document).then(() => (done = true));
    expect([...listeners.keys()].sort()).toEqual([...PERSON_INPUT].sort());
    const fire = async (name: string, isTrusted: boolean) => {
      listeners.get(name)?.({ isTrusted } as Event);
      await Promise.resolve();
    };
    await fire("pointerdown", true);
    expect(done).toBe(false);
    doc.visibilityState = "visible";
    await fire("keydown", false);
    expect(done).toBe(false);
    await fire("wheel", true);
    expect(done).toBe(true);
    expect(listeners.size).toBe(0);
  });

  it("sends nothing until a person is at the page", async () => {
    const fetch = vi.fn(async () => new Response(JSON.stringify({ comments: [], viewedAt: "x" }), { status: 200 }));
    vi.stubGlobal("fetch", fetch);
    let arrive = () => {};
    const present = () => new Promise<void>((resolve) => (arrive = resolve));
    const pending = markViewed("waits", present);
    await Promise.resolve();
    expect(fetch).not.toHaveBeenCalled();
    arrive();
    expect(await pending).toEqual({});
    expect(fetch).toHaveBeenCalledTimes(1);
    vi.unstubAllGlobals();
  });

  describe("a run, its covers and its check, then a later run adding frames", () => {
    let dir: string;
    beforeEach(() => {
      dir = mkdtempSync(path.join(tmpdir(), "canvas-machine-visit-"));
      vi.spyOn(process, "cwd").mockReturnValue(dir);
      vi.resetModules();
    });
    afterEach(() => {
      vi.restoreAllMocks();
      rmSync(dir, { recursive: true, force: true });
    });
    const onDisk = () => JSON.parse(readFileSync(path.join(dir, "design-canvas", "comments", "first-run.json"), "utf8")) as CanvasCommentFile;
    const patch = async (headers: Record<string, string>, body: unknown) => {
      const route = await import("../comments-route");
      const response = await route.PATCH(
        new Request("http://localhost/api/design-canvas/comments?canvas=first-run", { method: "PATCH", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) }),
      );
      expect(response.status).toBe(200);
      return (await response.json()) as CanvasCommentFile;
    };
    /* The capture's queue step, as capture.mjs calls it: two frames this run met for the first time. */
    const laterRun = (file: CanvasCommentFile) =>
      nextWaiting({
        waiting: file.waiting ?? {},
        frames: { new: ["spent-7", "spent-8"], changed: [], unchanged: ["home"], renamed: [], removed: [] },
        before: [{ screenId: "home", hash: "h1" }],
        after: [{ screenId: "home", hash: "h1" }, { screenId: "spent-7", hash: "s7" }, { screenId: "spent-8", hash: "s8" }],
        declared: new Set(["home", "spent-7", "spent-8"]),
        viewed: Boolean(file.viewedAt),
      });

    it("queues no new mark until the reviewer's first real visit, then queues the next run's frames", async () => {
      mkdirSync(path.join(dir, "design-canvas", "comments"), { recursive: true });
      writeFileSync(path.join(dir, "design-canvas", "comments", "first-run.json"), JSON.stringify({ comments: [] }));
      const PERSON_UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36";
      /* The covers, the check's live proof, a headless page and an agent's page each send the visit and Mark Seen. */
      for (const headers of [
        { "x-design-canvas-machine": "cover", referer: "http://localhost:4107/design-canvas/?cover=first-run&agent=1" },
        { "x-design-canvas-view": "live", "x-design-canvas-machine": "check" },
        { "user-agent": "Mozilla/5.0 HeadlessChrome/142.0.0.0" },
        { "user-agent": PERSON_UA, referer: "http://localhost:4107/design-canvas/first-run?agent=1" },
      ]) {
        await patch(headers, { viewed: true });
        await patch(headers, { reviewed: ["home"] });
      }
      expect(onDisk().viewedAt).toBeUndefined();
      expect(laterRun(onDisk())).toEqual({});

      /* The reviewer opens the canvas: the visit is recorded, and only what arrives after it is queued. */
      const visited = await patch({ "user-agent": PERSON_UA, referer: "http://localhost:4107/design-canvas/first-run" }, { viewed: true });
      expect(visited.viewedAt).toMatch(/^\d{4}-/);
      expect(laterRun(onDisk())).toEqual({ "spent-7": "new", "spent-8": "new" });
    });
  });
});
