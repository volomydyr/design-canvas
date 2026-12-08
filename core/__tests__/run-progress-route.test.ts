// @vitest-environment node
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";

import { shotsRoute } from "../shots-route";

/**
 * `?run=1`: the snap run under way, which the canvas list shows while it has no canvas yet. Only a run that has not ended and
 * whose process still runs is under way; its count never reads as done before it ends, as on the mod's row.
 */
const roots: string[] = [];
afterAll(() => roots.forEach((root) => rmSync(root, { recursive: true, force: true })));

function project(record: unknown, listeners: Array<{ pid: number; ageMs?: number }> = []) {
  const root = mkdtempSync(path.join(tmpdir(), "run-progress-route-"));
  roots.push(root);
  const canvasDir = path.join(root, "design-canvas");
  mkdirSync(path.join(canvasDir, "rounds", "_passed"), { recursive: true });
  if (record !== undefined) writeFileSync(path.join(canvasDir, "rounds", "_passed", "snap-run.json"), JSON.stringify(record));
  for (const one of listeners) {
    const file = path.join(canvasDir, "rounds", "home", `listening-${one.pid}.json`);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify({ pid: one.pid }));
    const at = (Date.now() - (one.ageMs ?? 0)) / 1000;
    utimesSync(file, at, at);
  }
  return shotsRoute({}, { canvasDir: () => canvasDir, hidden: () => false });
}
const answer = async (route: ReturnType<typeof shotsRoute>) =>
  (await (await route.GET(new Request("http://localhost/api/design-canvas/shots?run=1", { headers: { "sec-fetch-site": "same-origin" } }))).json()) as { run: unknown; stopped: boolean; listening?: boolean };
const run = async (route: ReturnType<typeof shotsRoute>) => (await answer(route)).run;

const startedAt = "2026-11-30T12:00:00.000Z";

describe("the run under way, for the empty canvas list", () => {
  it("is the live run's words and counts, its count kept below the total", async () => {
    expect(await run(project({ pid: process.pid, startedAt, endedAt: null, ready: null, label: "Capturing Home and 3 more", done: 2, total: 8, canvases: [] }))).toEqual({
      label: "Capturing Home and 3 more",
      done: 2,
      total: 8,
      startedAt,
    });
    expect(await run(project({ pid: process.pid, startedAt, endedAt: null, ready: null, label: "Opening the canvas", done: 8, total: 8, canvases: [] }))).toMatchObject({ done: 7, total: 8 });
    expect(await run(project({ pid: process.pid, startedAt, endedAt: null, ready: null, label: "Exploring the app", canvases: [] }))).toEqual({ label: "Exploring the app", startedAt });
  });

  it("is none with no record, after the run ended, or once its process is gone", async () => {
    expect(await run(project(undefined))).toBe(null);
    expect(await run(project({ pid: process.pid, startedAt, endedAt: "2026-11-30T12:03:00.000Z", ready: true, label: "Canvases ready", canvases: [] }))).toBe(null);
    /* A process id far above any the system hands out. */
    expect(await run(project({ pid: 2_000_000_000, startedAt, endedAt: null, ready: null, label: "Exploring the app", canvases: [] }))).toBe(null);
    expect(await run(project("not a record"))).toBe(null);
  });

  it("says the last run stopped only when it ended without being ready", async () => {
    const ended = "2026-11-30T12:03:00.000Z";
    const stopped = { pid: process.pid, startedAt, endedAt: ended, ready: false, label: "The last run stopped", canvases: [] };
    expect(await answer(project(stopped))).toEqual({ run: null, stopped: true, listening: false });
    expect((await answer(project({ pid: process.pid, startedAt, endedAt: ended, ready: true, label: "Canvases ready", canvases: [] }))).stopped).toBe(false);
    expect((await answer(project({ pid: process.pid, startedAt, endedAt: null, ready: null, label: "Exploring the app", canvases: [] }))).stopped).toBe(false);
    expect((await answer(project(undefined))).stopped).toBe(false);
  });

  it("says a stopped run is being fixed only while a Claude session's listening record is fresh and its process runs", async () => {
    const stopped = { pid: process.pid, startedAt, endedAt: "2026-11-30T12:03:00.000Z", ready: false, label: "The last run stopped", canvases: [] };
    expect((await answer(project(stopped, [{ pid: process.pid }]))).listening).toBe(true);
    expect((await answer(project(stopped, [{ pid: process.pid, ageMs: 10_000 }]))).listening).toBe(false);
    expect((await answer(project(stopped, [{ pid: 2_000_000_000 }]))).listening).toBe(false);
  });
});
