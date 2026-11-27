import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { commentPaths, readCommentFile, writeCommentFile } from "../comment-file.mjs";
import { commentsRoute } from "../comments-route";
import { inReview, reviewable } from "../comments-client";
import type { CanvasComment } from "../types";

/**
 * The comments route keeps the reviewer's notes theirs until Hand Off, and carries the agent's question and the reviewer's answer
 * in a note's box:
 *   - a new note is written with `handedOffAt: null`; Send records what it carried on every open record, and so does Copy
 *     (`{ handoff: "copy" }`), which writes no marker; a reopen is the reviewer's again until the next Hand Off;
 *   - a tool asks in one note's box (`{ id, ask, options }`): once per Hand Off of a note, on a carried, unworked note, any number of options;
 *   - the page answers in a box (`{ id, reply: { option?, text? } }`): checked against the signed record, the words kept in the
 *     record, only `{ at, id }` written for the waiting agent, changeable until a wait has taken it; nothing picked and nothing
 *     typed is refused with the line the box shows;
 *   - editing the words of a note whose question waits drops the question; a reopen keeps the question, options and answer in
 *     its history;
 *   - a note marked worked by removing its frame (`removed`) records `removedAt` and is closed: no longer in review.
 */
const PNG = Buffer.from(
  "89504e470d0a1a0a0000000d4948445200000001000000010806000000" + "1f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082",
  "hex",
);
const note = (id: string, extra: Partial<CanvasComment> = {}): CanvasComment => ({
  id,
  flowId: "f",
  screenId: "list",
  label: "List",
  route: "/list",
  state: null,
  region: { xPct: 10, yPct: 10, wPct: 20, hPct: 20 },
  image: `design-canvas/comments/trips/${id}.png`,
  note: `words of ${id}`,
  createdAt: "2026-11-01T10:00:00.000Z",
  ...extra,
});

describe("notes in the comments route", () => {
  let dir: string;
  let env: string | undefined;
  let route: ReturnType<typeof commentsRoute>;
  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), "canvas-notes-route-"));
    env = process.env.CANVAS_ANSWERS_FILE;
    process.env.CANVAS_ANSWERS_FILE = path.join(dir, "machine", "answers.json");
    mkdirSync(path.join(dir, "shots", "trips"), { recursive: true });
    writeFileSync(path.join(dir, "shots", "trips", "manifest.json"), JSON.stringify({ shots: [{ screenId: "list" }] }));
    route = commentsRoute({ canvasDir: () => dir, hidden: () => false });
  });
  afterEach(() => {
    if (env === undefined) delete process.env.CANVAS_ANSWERS_FILE;
    else process.env.CANVAS_ANSWERS_FILE = env;
    rmSync(dir, { recursive: true, force: true });
  });

  const request = (method: string, body?: unknown, page = true, query = "") =>
    new Request(`http://localhost/api/design-canvas/comments?canvas=trips${query}`, {
      method,
      headers: { "content-type": "application/json", ...(page ? { "sec-fetch-site": "same-origin" } : {}) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  const records = async () => (await readCommentFile(commentPaths(dir, "trips"))).comments as CanvasComment[];
  const seed = (comments: CanvasComment[]) => writeCommentFile(commentPaths(dir, "trips"), { comments });
  const rounds = () => path.join(dir, "rounds", "trips");

  it("writes a new note as the reviewer's, and Send records what it carried", async () => {
    const posted = await route.POST(request("POST", { note: "Tighter", screenId: "list", region: { xPct: 1, yPct: 1, wPct: 5, hPct: 5 }, image: `data:image/png;base64,${PNG.toString("base64")}` }));
    expect(posted.status).toBe(200);
    expect((await records())[0].handedOffAt).toBeNull();
    const sent = await route.POST(request("POST", { handoff: true }));
    expect(sent.status).toBe(200);
    const [carried] = await records();
    expect(typeof carried.handedOffAt).toBe("string");
    expect(existsSync(path.join(rounds(), "handoff.json"))).toBe(true);
  });

  it("Copy records what it carried and writes no marker; a worked note and an older record are left as they are", async () => {
    await seed([note("c1", { handedOffAt: null }), note("c2", { handedOffAt: null, consumedAt: "2026-11-02T00:00:00Z" }), note("c3")]);
    const copied = await route.POST(request("POST", { handoff: "copy" }));
    expect(copied.status).toBe(200);
    expect(((await copied.json()) as { listening: boolean }).listening).toBe(false);
    const [one, two, three] = await records();
    expect(typeof one.handedOffAt).toBe("string");
    expect(two.handedOffAt).toBeNull();
    expect("handedOffAt" in three).toBe(false);
    expect(existsSync(path.join(rounds(), "handoff.json"))).toBe(false);
    expect((await route.POST(request("POST", { handoff: "Act on all" }))).status).toBe(400);
  });

  it("a reopen is the reviewer's again, and keeps the question, the options and the answer in its history", async () => {
    const reply = { option: 2, text: "smaller", at: "2026-11-03T00:00:00Z" };
    await seed([
      note("c4", {
        handedOffAt: "2026-11-02T00:00:00Z",
        consumedAt: "2026-11-04T00:00:00Z",
        question: { text: "Which corner?", at: "2026-11-02T01:00:00Z", options: ["Left", "Right"], reply },
        answer: { text: "Moved it right", at: "2026-11-04T00:00:00Z" },
      }),
    ]);
    const reopened = await route.PATCH(request("PATCH", { id: "c4", note: "Still too big", reopen: true }));
    expect(reopened.status).toBe(200);
    const [after] = await records();
    expect(after.handedOffAt).toBeNull();
    expect(after.question).toBeNull();
    expect(after.history?.[0]).toMatchObject({ note: "words of c4", answer: "Moved it right", question: { text: "Which corner?", options: ["Left", "Right"], reply } });
  });

  it("asks in one note's box once, only on a carried and unworked note, with as many options as it needs", async () => {
    await seed([note("c5", { handedOffAt: "2026-11-02T00:00:00Z" }), note("c6", { handedOffAt: null })]);
    const asked = await route.PATCH(request("PATCH", { id: "c5", ask: "Which corner?", options: ["Left", "Right"] }, false));
    expect(asked.status).toBe(200);
    const [after] = await records();
    expect(after.question).toMatchObject({ text: "Which corner?", options: ["Left", "Right"] });
    expect(after.consumedAt ?? null).toBeNull();
    expect((await route.PATCH(request("PATCH", { id: "c5", ask: "Again?" }, false))).status).toBe(409);
    expect((await records())[0].askedFor).toBe("2026-11-02T00:00:00Z");
    expect((await route.PATCH(request("PATCH", { id: "c6", ask: "Which?" }, false))).status).toBe(409);
    /* Any number of options: the box scrolls them; an empty list is still no list. */
    expect((await route.PATCH(request("PATCH", { id: "c5", ask: "Which?", options: [] }, false))).status).toBe(400);
  });

  it("takes the reviewer's answer only from the page, checked against the record, and writes only which note for the agent", async () => {
    await seed([note("c7", { handedOffAt: "2026-11-02T00:00:00Z", question: { text: "Which corner?", at: "2026-11-02T01:00:00Z", options: ["Left", "Right"] } })]);
    expect((await route.PATCH(request("PATCH", { id: "c7", reply: { option: 1 } }, false))).status).toBe(403);
    expect((await route.PATCH(request("PATCH", { id: "c7", reply: { option: 3 } }))).status).toBe(400);
    const empty = await route.PATCH(request("PATCH", { id: "c7", reply: { text: "  " } }));
    expect(empty.status).toBe(400);
    expect(((await empty.json()) as { error: string }).error).toBe("pick an option or write an answer");
    expect((await route.PATCH(request("PATCH", { id: "c7", reply: { option: 1, prompt: "x" } }))).status).toBe(400);

    const answered = await route.PATCH(request("PATCH", { id: "c7", reply: { option: 2, text: " a bit lower " } }));
    expect(answered.status).toBe(200);
    expect(((await answered.json()) as { listening: boolean }).listening).toBe(false);
    const [after] = await records();
    expect(after.question?.reply).toMatchObject({ option: 2, text: "a bit lower" });
    expect(after.consumedAt ?? null).toBeNull();
    const marker = JSON.parse(readFileSync(path.join(rounds(), "reply-c7.json"), "utf8"));
    expect(Object.keys(marker)).toEqual(["at", "id"]);
    expect(marker).toEqual({ at: after.question?.reply?.at, id: "c7" });

    const states = async () => ((await (await route.GET(request("GET", undefined, true, "&replies=1"))).json()) as { replies: unknown[] }).replies;
    expect(await states()).toEqual([{ id: "c7", state: "kept" }]);

    /* Changed before an agent took it; then taken, it can no longer change. */
    expect((await route.PATCH(request("PATCH", { id: "c7", reply: { text: "Neither" } }))).status).toBe(200);
    const now = (await records())[0].question?.reply;
    expect(now).toMatchObject({ option: null, text: "Neither" });
    rmSync(path.join(rounds(), "reply-c7.json"));
    writeFileSync(path.join(rounds(), "taken-reply-c7.json"), JSON.stringify({ at: now?.at, id: "c7" }));
    expect(await states()).toEqual([{ id: "c7", state: "taken" }]);
    expect((await route.PATCH(request("PATCH", { id: "c7", reply: { option: 1 } }))).status).toBe(409);
  });

  it("an answer to the options of a worked note's answer hands the note back to the agent", async () => {
    await seed([note("c8", { handedOffAt: "2026-11-02T00:00:00Z", consumedAt: "2026-11-03T00:00:00Z", answer: { text: "Three that fit:", at: "2026-11-03T00:00:00Z", options: ["Save", "Keep", "Done"] } })]);
    const answered = await route.PATCH(request("PATCH", { id: "c8", reply: { option: 3 } }));
    expect(answered.status).toBe(200);
    const [after] = await records();
    expect(after.consumedAt ?? null).toBeNull();
    expect(after.answer?.reply).toMatchObject({ option: 3, text: null });
    /* The agent cannot write over the answer the reviewer chose from. */
    expect((await route.PATCH(request("PATCH", { id: "c8", consumed: true, answer: "Another" }, false))).status).toBe(409);
  });

  it("editing the words of a note whose question waits drops the question", async () => {
    await seed([note("c9", { handedOffAt: "2026-11-02T00:00:00Z", question: { text: "Which?", at: "2026-11-02T01:00:00Z" } })]);
    expect((await route.PATCH(request("PATCH", { id: "c9", note: "Make it the left corner" }))).status).toBe(200);
    const [after] = await records();
    expect(after.question).toBeNull();
    expect(after.note).toBe("Make it the left corner");
  });

  it("a note worked by removing its frame records it, closed: no longer in review, its picture kept, nothing served for it", async () => {
    await seed([note("c10", { handedOffAt: "2026-11-02T00:00:00Z", screenId: "gone" }), note("c11", { handedOffAt: "2026-11-02T00:00:00Z" })]);
    mkdirSync(path.join(dir, "comments", "trips"), { recursive: true });
    writeFileSync(path.join(dir, "comments", "trips", "c10.png"), PNG);
    writeFileSync(path.join(dir, "comments", "trips", "c11.png"), PNG);
    expect((await route.PATCH(request("PATCH", { ids: ["c10"], consumed: true, removed: true }, false))).status).toBe(200);
    const [after] = await records();
    expect(typeof after.removedAt).toBe("string");
    expect(after.consumedAt).toBe(after.removedAt);
    expect(reviewable(after)).toBe(false);
    expect(inReview(after)).toBe(false);
    /* The saved picture is not served on its own any more: the comments are, as always. */
    const read = await route.GET(request("GET", undefined, true, "&picture=c10"));
    expect(read.headers.get("content-type")).toContain("application/json");
    expect((await route.PATCH(request("PATCH", { ids: ["c11"], removed: true }, false))).status).toBe(403);
    expect(readdirSync(path.join(dir, "comments", "trips")).sort()).toEqual(["c10.png", "c11.png"]);
  });

  it("asks again after the note was reopened and handed off once more, and records the Hand Off it asked in", async () => {
    await seed([note("c12", { handedOffAt: "2026-11-02T00:00:00Z", consumedAt: "2026-11-03T00:00:00Z", askedFor: "2026-11-02T00:00:00Z", question: { text: "Which?", at: "2026-11-02T01:00:00Z", reply: { option: null, text: "Left", at: "2026-11-02T02:00:00Z" } } })]);
    expect((await route.PATCH(request("PATCH", { id: "c12", note: "Still too big", reopen: true }))).status).toBe(200);
    expect((await route.POST(request("POST", { handoff: true }))).status).toBe(200);
    const asked = await route.PATCH(request("PATCH", { id: "c12", ask: "Smaller, or moved?" }, false));
    expect(asked.status).toBe(200);
    const [after] = await records();
    expect(after.askedFor).toBe(after.handedOffAt);
    expect(after.history?.[0].question?.text).toBe("Which?");
    expect((await route.PATCH(request("PATCH", { id: "c12", ask: "And?" }, false))).status).toBe(409);
  });

  it("keeps a note sent back during the review in the walk until the review ends, and a worked one leaves it", async () => {
    await seed([
      note("c13", { handedOffAt: "2026-11-02T00:00:00Z", consumedAt: "2026-11-03T00:00:00Z" }),
      note("c14", { handedOffAt: "2026-11-02T00:00:00Z", question: { text: "Which?", at: "2026-11-02T01:00:00Z", options: ["A", "B"] } }),
    ]);
    expect((await route.PATCH(request("PATCH", { id: "c13", note: "Still too big", reopen: true }))).status).toBe(200);
    expect((await route.PATCH(request("PATCH", { id: "c14", reply: { option: 1 } }))).status).toBe(200);
    let [one, two] = await records();
    expect(typeof one.walkKeptAt).toBe("string");
    expect(typeof two.walkKeptAt).toBe("string");
    expect((await route.PATCH(request("PATCH", { ids: ["c13", "c14"], walk: false }, false))).status).toBe(403);
    expect((await route.PATCH(request("PATCH", { ids: ["c13"], walk: false }))).status).toBe(200);
    [one, two] = await records();
    expect(one.walkKeptAt ?? null).toBeNull();
    expect(typeof two.walkKeptAt).toBe("string");
    /* Worked again by the agent: it waits for the reviewer in its own right. */
    expect((await route.PATCH(request("PATCH", { ids: ["c14"], consumed: true }, false))).status).toBe(200);
    expect((await records())[1].walkKeptAt ?? null).toBeNull();
  });
});
