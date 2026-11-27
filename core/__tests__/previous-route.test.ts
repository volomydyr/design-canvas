// @vitest-environment node
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";

import { shotsRoute } from "../shots-route";
import type { CanvasDeclaration, CanvasShotManifest } from "../types";

/**
 * The earlier pictures the capture keeps (`tool/previous-pictures.mjs`): the manifest names one on a shot only while it came
 * before the picture the shot has now, and the picture is served only under its own hash and only for a declared frame.
 */
const roots: string[] = [];
afterAll(() => roots.forEach((root) => rmSync(root, { recursive: true, force: true })));

/** Requests come from the canvas page, which a browser marks same-origin. */
const Request = class extends globalThis.Request {
  constructor(input: RequestInfo | URL, init: RequestInit = {}) {
    const headers = new Headers(init.headers);
    if (!headers.has("sec-fetch-site")) headers.set("sec-fetch-site", "same-origin");
    super(input, { ...init, headers });
  }
};

const declaration = {
  title: "Tasks",
  note: "n",
  viewport: { w: 1440, h: 900 },
  frameScale: 0.5,
  flows: [{ id: "main", title: "Main", note: "n", screens: [{ id: "home", label: "Home", route: "/home" }, { id: "list", label: "List", route: "/list" }, { id: "about", label: "About", route: "/about" }], edges: [] }],
} as unknown as CanvasDeclaration;
const shot = (screenId: string, hash: string) => ({ screenId, url: `/${screenId}`, file: `${screenId}.webp`, w: 1440, h: 900, bytes: 1, capturedAt: "x", claims: [], stable: true, tries: 1, hash });

function project(frames: Record<string, unknown> | null) {
  const root = mkdtempSync(path.join(tmpdir(), "previous-route-"));
  roots.push(root);
  const canvasDir = path.join(root, "design-canvas");
  mkdirSync(path.join(canvasDir, "shots", "tasks"), { recursive: true });
  writeFileSync(path.join(canvasDir, "shots", "tasks", "manifest.json"), JSON.stringify({ shots: [shot("home", "now1"), shot("list", "now2"), shot("about", "now3")] }));
  if (frames) {
    const dir = path.join(canvasDir, "shots", "tasks", "previous");
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, "index.json"), JSON.stringify({ frames }));
    writeFileSync(path.join(dir, "home.webp"), Buffer.from("earlier home"));
    writeFileSync(path.join(dir, "list.webp"), Buffer.from("earlier list"));
  }
  return shotsRoute({ tasks: declaration }, { canvasDir: () => canvasDir, hidden: () => false });
}
const get = (route: ReturnType<typeof shotsRoute>, query: string) => route.GET(new Request(`http://localhost/api/design-canvas/shots?canvas=tasks${query}`));

describe("the earlier picture, served", () => {
  it("is named on a shot only while it came before the shot's picture now", async () => {
    const route = project({
      home: { hash: "was1", current: "now1", w: 1440, h: 1200 },
      list: { hash: "was2", current: "older", w: 1440, h: 900 },
      about: { hash: "was3", current: "now3", w: 1440, h: 900, scale: 2 },
    });
    const manifest = (await (await get(route, "")).json()) as CanvasShotManifest;
    const byId = Object.fromEntries(manifest.shots.map((one) => [one.screenId, one as unknown as { previous?: unknown }]));
    expect(byId.home.previous).toEqual({ hash: "was1", w: 1440, h: 1200 });
    expect(byId.list.previous).toBeUndefined();
    expect(byId.about.previous).toEqual({ hash: "was3", w: 1440, h: 900, scale: 2 });
  });

  it("serves the picture under its own hash only", async () => {
    const route = project({ home: { hash: "was1", current: "now1", w: 1440, h: 900 } });
    const ok = await get(route, "&id=home&previous=was1");
    expect(ok.status).toBe(200);
    expect(ok.headers.get("content-type")).toBe("image/webp");
    expect(Buffer.from(await ok.arrayBuffer()).toString()).toBe("earlier home");
    expect((await get(route, "&id=home&previous=other")).status).toBe(404);
    expect((await get(route, "&id=list&previous=was2")).status).toBe(404);
    expect((await get(route, "&id=../x&previous=was1")).status).toBe(404);
  });

  it("leaves the manifest as it is when nothing is kept", async () => {
    const manifest = (await (await get(project(null), "")).json()) as CanvasShotManifest;
    expect(manifest.shots.every((one) => !("previous" in one))).toBe(true);
  });
});
