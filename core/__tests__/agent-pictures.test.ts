/**
 * The agent's pictures on a question or an answer and on each of its options: the tool's flags and checks (tool/agent-pictures.mjs),
 * the route that moves them beside the comment, and the hand-off that keeps them out of the reviewer's list.
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, truncateSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { deflateSync } from "node:zlib";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { agentPicturesIn, attachmentFilesOf, attachmentsIn, MAX_ATTACHMENT_BYTES } from "../attachment-files.mjs";
import { replyPrompt } from "../handoff";
import type { CanvasComment } from "../types";

/* The tool's own module, plain JavaScript beside the skill's other tools. */
const tool = new URL("../../tool/agent-pictures.mjs", import.meta.url).href;
const { agentPictureFlags, stageAgentPictures } = (await import(/* @vite-ignore */ tool)) as {
  agentPictureFlags: (argv: string[], options: string[] | null) => any;
  stageAgentPictures: (canvasDir: string, slug: string, shown: unknown) => any;
};

const CRC = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return (bytes: Buffer) => {
    let c = 0xffffffff;
    for (const byte of bytes) c = table[(c ^ byte) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
})();
const chunk = (type: string, data: Buffer) => {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(CRC(body));
  return Buffer.concat([length, body, crc]);
};
/** A real PNG of one color, `w` by `h`. */
function png(w: number, h: number): Buffer {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(w, 0);
  header.writeUInt32BE(h, 4);
  header[8] = 8;
  header[9] = 2;
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(w * 3, 120)]);
  const raw = Buffer.concat(Array.from({ length: h }, () => row));
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", header), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

describe("the agent's pictures on a question, an answer and their options", { timeout: 60_000 }, () => {
  let dir: string;
  let route: typeof import("../comments-route");
  const canvasDir = () => path.join(dir, "design-canvas");
  const images = () => path.join(canvasDir(), "comments", "t");
  const pendingFiles = () => (existsSync(path.join(images(), ".pending")) ? readdirSync(path.join(images(), ".pending")) : []);
  const attachedFiles = () => (existsSync(images()) ? readdirSync(images()).filter((name) => /-a\d+\./.test(name)).sort() : []);
  const at = (query = "") => `http://localhost/api/design-canvas/comments?canvas=t${query}`;
  /* A tool's request carries no fetch mark; the page's says it came from the canvas page. */
  const json = (method: string, body: unknown, page = false) =>
    new Request(at(), { method, headers: { "content-type": "application/json", ...(page ? { "sec-fetch-site": "same-origin" } : {}) }, body: JSON.stringify(body) });
  const patch = async (body: Record<string, unknown>) => {
    const response = await route.PATCH(json("PATCH", body));
    return { status: response.status, body: (await response.json()) as { comments?: CanvasComment[]; error?: string } };
  };
  const one = (body: { comments?: CanvasComment[] }) => body.comments?.find((comment) => comment.id === "c1") as CanvasComment;
  /** A file of this test, written once. */
  const file = (name: string, bytes: Buffer) => {
    const where = path.join(dir, "files", name);
    mkdirSync(path.dirname(where), { recursive: true });
    writeFileSync(where, bytes);
    return where;
  };
  /** One handed-off note, with one picture of the reviewer's. */
  const handedOffNote = async () => {
    mkdirSync(path.join(canvasDir(), "shots", "t"), { recursive: true });
    writeFileSync(path.join(canvasDir(), "shots", "t", "manifest.json"), JSON.stringify({ shots: [{ screenId: "s1" }] }));
    const staged = await route.POST(new Request(at("&attachment=1"), { method: "POST", headers: { "content-type": "application/octet-stream", "sec-fetch-site": "same-origin" }, body: png(5, 5) }));
    const token = ((await staged.json()) as { token: string }).token;
    const image = `data:image/png;base64,${png(4, 4).toString("base64")}`;
    const made = await route.POST(json("POST", { note: "Which header?", screenId: "s1", region: { xPct: 1, yPct: 1, wPct: 10, hPct: 10 }, image, attachments: [{ token, name: "theirs.png" }] }, true));
    expect(made.status, JSON.stringify([staged.status, await made.clone().text()])).toBe(200);
    await route.POST(json("POST", { handoff: "copy" }, true));
  };
  const OPTIONS = ["A bar across the top", "A floating card", "Nothing at the top"];
  const flags = () => [
    "--ask-picture", file("reference.png", png(30, 20)),
    "--option-picture", `1:${file("bar.png", png(40, 10))}`,
    "--option-picture", `2:${file("card-1.png", png(20, 20))}`,
    "--option-picture", `2:${file("card-2.png", png(21, 20))}`,
    "--option-picture", `2:${file("card-3.png", png(22, 20))}`,
  ];

  beforeEach(async () => {
    dir = mkdtempSync(path.join(tmpdir(), "canvas-agent-pictures-"));
    vi.spyOn(process, "cwd").mockReturnValue(dir);
    vi.resetModules();
    route = await import("../comments-route");
  });
  afterEach(() => {
    vi.restoreAllMocks();
    rmSync(dir, { recursive: true, force: true });
  });

  it("the flags: pictures on the words and on options by number, checked as a reviewer's are, refused with the reason and nothing written", () => {
    const shown = agentPictureFlags(flags(), OPTIONS);
    expect(shown.error).toBeUndefined();
    expect(shown.words.map((one: { name: string }) => one.name)).toEqual(["reference.png"]);
    expect(shown.options.map((list: Array<{ name: string }>) => list.map((one) => one.name))).toEqual([["bar.png"], ["card-1.png", "card-2.png", "card-3.png"], []]);

    const words = file("notes.txt", Buffer.from("words, not a picture"));
    const cases: Array<[string[], string[] | null, RegExp]> = [
      [["--ask-picture", words], OPTIONS, /--ask-picture: .*notes\.txt is not a picture: a PNG, JPEG, WebP or GIF/],
      [["--ask-picture", path.join(dir, "files", "missing.png")], OPTIONS, /--ask-picture: .*missing\.png cannot be read \(ENOENT\)/],
      [["--ask-picture"], OPTIONS, /--ask-picture needs a file after it/],
      [["--option-picture", `4:${file("x.png", png(2, 2))}`], OPTIONS, /--option-picture 4:.*: there is no option 4; the options file holds 3 \(1 to 3\)/],
      [["--option-picture", `0:${file("x.png", png(2, 2))}`], OPTIONS, /there is no option 0/],
      [["--option-picture", file("x.png", png(2, 2))], OPTIONS, /--option-picture takes <option number>:<file>, such as 2:sketch\.png/],
      [["--option-picture", `two:${file("x.png", png(2, 2))}`], OPTIONS, /--option-picture takes <option number>:<file>/],
      [["--option-picture", `1:${file("x.png", png(2, 2))}`], null, /--option-picture goes with the options it shows \(--options-file\)/],
    ];
    for (const [argv, options, why] of cases) expect(agentPictureFlags(argv, options).error, argv.join(" ")).toMatch(why);
    expect(pendingFiles()).toEqual([]);
  });

  it("refuses a picture over 50 MB by its size, before reading it", () => {
    /* A picture grown one byte past the ceiling, sparse on disk: its size alone refuses it. */
    const big = file("big.png", png(2, 2));
    truncateSync(big, MAX_ATTACHMENT_BYTES + 1);
    expect(agentPictureFlags(["--ask-picture", big], null).error).toMatch(/big\.png is over 50 MB, the most a picture may be/);
  });

  it("a question carries them: beside the comment, numbered after the reviewer's, served, nothing left waiting, and gone with the comment", async () => {
    await handedOffNote();
    const body = stageAgentPictures(canvasDir(), "t", agentPictureFlags(flags(), OPTIONS));
    expect(pendingFiles()).toHaveLength(5);
    const asked = await patch({ id: "c1", ask: "Which way should the header go?", options: OPTIONS, ...body });
    expect(asked.status, asked.body.error).toBe(200);
    const question = one(asked.body).question!;
    expect(question.pictures?.map((one) => [one.file, one.name, one.width])).toEqual([["design-canvas/comments/t/c1-a2.png", "reference.png", 30]]);
    expect(question.optionPictures?.map((list) => list.map((one) => one.file))).toEqual([
      ["design-canvas/comments/t/c1-a3.png"],
      ["design-canvas/comments/t/c1-a4.png", "design-canvas/comments/t/c1-a5.png", "design-canvas/comments/t/c1-a6.png"],
      [],
    ]);
    expect(pendingFiles()).toEqual([]);
    expect(attachedFiles()).toEqual(["c1-a1.png", "c1-a2.png", "c1-a3.png", "c1-a4.png", "c1-a5.png", "c1-a6.png"]);
    expect((await route.GET(new Request(at("&attachment=c1-a5.png")))).status).toBe(200);
    /* Only the reviewer's go into a hand-off's list; every file is the comment's. */
    const comment = one(asked.body);
    expect(attachmentsIn(comment).map((one) => one.attachment.name)).toEqual(["theirs.png"]);
    expect(agentPicturesIn(comment)).toHaveLength(5);
    expect(attachmentFilesOf(comment)).toHaveLength(6);
    await route.DELETE(new Request(at("&id=c1"), { method: "DELETE", headers: { "sec-fetch-site": "same-origin" } }));
    expect(attachedFiles()).toEqual([]);
  });

  it("the route refuses a list per option that does not match the options, pictures with no options, and pictures on an earlier round's answer, letting the staged ones go", async () => {
    await handedOffNote();
    const shown = agentPictureFlags(flags(), OPTIONS);
    const body = stageAgentPictures(canvasDir(), "t", shown);
    const short = await patch({ id: "c1", ask: "Which?", options: OPTIONS, pictures: body.pictures, optionPictures: body.optionPictures.slice(0, 2) });
    expect(short.status).toBe(400);
    expect(short.body.error).toBe("optionPictures holds one list of pictures per option, in their order");
    expect(pendingFiles()).toEqual([]);
    const again = stageAgentPictures(canvasDir(), "t", { ...shown, words: [] });
    const bare = await patch({ id: "c1", ask: "Which?", optionPictures: again.optionPictures });
    expect(bare.body.error).toBe("an option's pictures go with its options");
    const round = await patch({ id: "c1", answer: "Yes", round: 1, pictures: stageAgentPictures(canvasDir(), "t", { ...shown, options: [[], [], []] }).pictures });
    expect(round.body.error).toBe("pictures go with a question or an answer to the current words");
    expect(pendingFiles()).toEqual([]);
    expect(attachedFiles()).toEqual(["c1-a1.png"]);
  });

  it("an answer carries them too, and a round sent back keeps them with its answer", async () => {
    await handedOffNote();
    const body = stageAgentPictures(canvasDir(), "t", agentPictureFlags(flags(), OPTIONS));
    const answered = await patch({ id: "c1", consumed: true, answer: "Here are three ways", options: OPTIONS, ...body });
    expect(answered.status, answered.body.error).toBe(200);
    expect(one(answered.body).answer?.optionPictures?.[1]).toHaveLength(3);
    const reopened = await route.PATCH(new Request(at(), { method: "PATCH", headers: { "content-type": "application/json", "sec-fetch-site": "same-origin" }, body: JSON.stringify({ id: "c1", note: "Not quite", reopen: true }) }));
    const round = ((await reopened.json()) as { comments: CanvasComment[] }).comments.find((comment) => comment.id === "c1")!.history![0];
    expect(round.answerPictures?.map((one) => one.name)).toEqual(["reference.png"]);
    expect(round.optionPictures?.[0].map((one) => one.name)).toEqual(["bar.png"]);
    expect(attachedFiles()).toHaveLength(6);
  });

  it("the hand-off reads the reviewer's pick and words, and lists none of the agent's pictures", () => {
    const shot = (n: number) => ({ file: `design-canvas/comments/main/c4-a${n}.png`, name: `${n}.png`, width: 10, height: 10, bytes: 100 });
    const comment: CanvasComment = {
      id: "c4",
      flowId: "f",
      screenId: "s",
      label: "S",
      route: "/",
      state: null,
      region: { xPct: 0, yPct: 0, wPct: 1, hPct: 1 },
      image: "design-canvas/comments/main/c4.png",
      note: "Which header?",
      createdAt: "2026-01-01T00:00:00.000Z",
      handedOffAt: "2026-01-01T00:00:00.000Z",
      question: {
        text: "Which way?",
        at: "2026-01-01T00:00:00.000Z",
        options: OPTIONS,
        pictures: [shot(1)],
        optionPictures: [[shot(2)], [shot(3), shot(4)], []],
        reply: { option: 2, text: "Like this, softer", at: "2026-01-01T00:00:00.000Z" },
      },
    };
    const text = replyPrompt({ canvas: "main", comment });
    expect(text).toContain('"picked":{"number":2,"option":"A floating card"}');
    expect(text).toContain('"remarkOnThePick":"Like this, softer"');
    expect(text).not.toContain("c4-a");
  });
});
