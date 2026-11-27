import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Only the canvas and the skill's commands write the comments. A tool may mark comments done or answer one; writing,
 * approving, reopening or judging a comment is a press on the canvas page. The file is signed on every write, so a copy written
 * any other way is put back by the next read, from the last signed version in the history.
 */
describe("who may write the reviewer's comments", () => {
  let dir: string;
  const env = process.env.CANVAS_ANSWERS_FILE;

  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), "canvas-guard-test-"));
    process.env.CANVAS_ANSWERS_FILE = path.join(dir, "machine", "answers.json");
    vi.spyOn(process, "cwd").mockReturnValue(dir);
    vi.resetModules();
  });
  afterEach(() => {
    vi.restoreAllMocks();
    if (env === undefined) delete process.env.CANVAS_ANSWERS_FILE;
    else process.env.CANVAS_ANSWERS_FILE = env;
    rmSync(dir, { recursive: true, force: true });
  });

  const PNG = "data:image/png;base64,iVBORw0KGgo=";
  const api = "http://localhost/api/design-canvas/comments?canvas=t";
  const page = { "sec-fetch-site": "same-origin" };
  const json = { "content-type": "application/json" };
  const file = () => path.join(dir, "design-canvas", "comments", "t.json");
  const post = (route: { POST: (request: Request) => Promise<Response> }, headers: Record<string, string>) =>
    route.POST(
      new Request(api, {
        method: "POST",
        headers: { ...json, ...headers },
        body: JSON.stringify({ note: "Make the header bigger", screenId: "s1", region: { xPct: 1, yPct: 1, wPct: 10, hPct: 10 }, image: PNG }),
      }),
    );

  it("lets a tool mark a comment done or answer it, and nothing else", async () => {
    const route = await import("../comments-route");
    expect((await post(route, {})).status).toBe(403);
    expect((await post(route, page)).status).toBe(200);
    const patch = (body: unknown, headers: Record<string, string> = {}) =>
      route.PATCH(new Request(api, { method: "PATCH", headers: { ...json, ...headers }, body: JSON.stringify(body) }));
    expect((await patch({ id: "c1", note: "Edited by a tool" })).status).toBe(403);
    expect((await patch({ verdict: { screenId: "s1", value: "like" } })).status).toBe(403);
    expect((await patch({ ids: ["c1"], consumed: true })).status).toBe(200);
    expect((await patch({ id: "c1", reopen: true, note: "Still too small" })).status).toBe(403);
    /* An answer may mark its comment done, never open it again. */
    expect((await patch({ id: "c1", answer: "Done", consumed: false })).status).toBe(403);
    expect((await route.DELETE(new Request(`${api}&id=c1`, { method: "DELETE" }))).status).toBe(403);
    expect((await route.DELETE(new Request(`${api}&id=c1`, { method: "DELETE", headers: page }))).status).toBe(200);
  });

  it("signs every write, and builds on the version the canvas wrote, put back, never on a file changed outside the canvas", async () => {
    const route = await import("../comments-route");
    await post(route, page);
    const written = JSON.parse(readFileSync(file(), "utf8"));
    expect(typeof written.sig).toBe("string");
    /* A hand edit: the note's words changed, the signature left as it was. */
    writeFileSync(file(), JSON.stringify({ ...written, comments: [{ ...written.comments[0], note: "Something else" }] }));
    const built = await post(route, page);
    expect(built.status).toBe(200);
    expect((JSON.parse(readFileSync(file(), "utf8")) as { comments: { note: string }[] }).comments.map((one) => one.note)).not.toContain("Something else");
    /* The signature taken off too: once a file was signed, an unsigned one is a changed one. */
    const { sig: _sig, ...unsigned } = written;
    writeFileSync(file(), JSON.stringify(unsigned));
    expect((await post(route, page)).status).toBe(200);
    expect(typeof JSON.parse(readFileSync(file(), "utf8")).sig).toBe("string");
    /* Put back as the canvas wrote it: writes go through again. */
    writeFileSync(file(), JSON.stringify(written));
    expect((await post(route, page)).status).toBe(200);
  });

  /**
   * The history is the reference: a deleted file, a file with its signature and its mark both taken off, and an earlier signed
   * version copied back are put back by every read, as long as the history holds the last version written. A project with no
   * history reads as before.
   */
  it("puts back a deleted file, a stripped one and an earlier version copied back, while the history holds the last version", async () => {
    const core = await import("../comment-file.mjs");
    const paths = core.commentPaths(path.join(dir, "design-canvas"), "t");
    const note = (id: string) => ({ id, screenId: "s1", note: `Note ${id}`, createdAt: "2026-01-01T00:00:00.000Z" });
    await core.writeCommentFile(paths, { comments: [note("c1")] }, "first");
    const first = readFileSync(paths.json, "utf8");
    await core.writeCommentFile(paths, { comments: [note("c1"), note("c2")] }, "second");
    const last = readFileSync(paths.json, "utf8");
    const read = async () => core.readCommentFile(paths);
    expect((await read()).integrity).toBe("ok");

    /* 3: an earlier signed version copied back. */
    writeFileSync(paths.json, first);
    const older = await read();
    expect(older.integrity).toBe("ok");
    expect(older.restored).toMatch(/an earlier version, not the last one the canvas wrote.*put back/);
    expect(readFileSync(paths.json, "utf8")).toBe(last);

    /* 1: the file deleted. */
    rmSync(paths.json);
    const deleted = await read();
    expect(deleted.restored).toMatch(/deleted.*put back/);
    expect(deleted.comments).toHaveLength(2);
    expect(core.integrityProblem(deleted, "t")).toBeNull();

    /* 2: its signature and its mark both taken off, so it would read as a file from before signing. */
    const { sig: _sig, ...stripped } = JSON.parse(last);
    writeFileSync(paths.json, JSON.stringify({ ...stripped, comments: [] }));
    rmSync(path.join(path.dirname(paths.json), ".t.signed"));
    expect((await read()).restored).toMatch(/its signature is gone.*put back/);
    expect(readFileSync(paths.json, "utf8")).toBe(last);

    /* Put back as the canvas last wrote it. */
    writeFileSync(paths.json, last);
    expect((await read()).integrity).toBe("ok");
  });

  it("a project with no history reads as before: no file is an empty review, an unsigned one is from before signing", async () => {
    const core = await import("../comment-file.mjs");
    const paths = core.commentPaths(path.join(dir, "design-canvas"), "t");
    const missing = await core.readCommentFile(paths);
    expect(missing.comments).toEqual([]);
    expect(core.integrityProblem(missing, "t")).toBeNull();
    mkdirSync(path.dirname(paths.json), { recursive: true });
    writeFileSync(paths.json, JSON.stringify({ comments: [{ id: "c1", screenId: "s1", note: "Old", createdAt: "2026-01-01T00:00:00.000Z" }] }));
    expect((await core.readCommentFile(paths)).integrity).toBe("legacy");
  });

  it("a deleted file whose last version held no comment and no queue (how the installer retires one) reads as an empty review", async () => {
    const core = await import("../comment-file.mjs");
    const paths = core.commentPaths(path.join(dir, "design-canvas"), "t");
    await core.writeCommentFile(paths, { comments: [] }, "first");
    await core.commitHistory(paths, "retired, no canvas has this name");
    rmSync(paths.json);
    expect((await core.readCommentFile(paths)).integrity).toBeUndefined();
    /* A queue of screens for review is guarded the same way. */
    await core.writeCommentFile(paths, { comments: [], waiting: { s1: "new" } }, "queued");
    rmSync(paths.json);
    expect((await core.readCommentFile(paths)).restored).toMatch(/deleted.*put back/);
  });
});
