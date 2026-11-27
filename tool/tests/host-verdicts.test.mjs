/**
 * Options built in one project and photographed on a canvas of another: the reviewer's likes and dislikes are given on that
 * other canvas, so the question map's own commands (`--next-round`, `--done`) read them from there. The map names that canvas
 * once (`verdictsFrom`), or a run names it (`--verdicts-from <root> --verdicts-canvas <slug>`). Each verdict there belongs to
 * the option whose page its frame photographs (`/design-canvas/explore/<slug>/<question>/<option>`, under any base path); a
 * frame of another question or another map is ignored, and that canvas's review file is only ever read.
 *
 *   node --test tool/tests/host-verdicts.test.mjs
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const TOOL = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
const temp = (name) => {
  const dir = mkdtempSync(path.join(tmpdir(), name));
  made.push(dir);
  return dir;
};
/* This machine's signing key is kept beside a throwaway answers file, so the test never reads or makes the real one. */
process.env.CANVAS_ANSWERS_FILE = path.join(temp("host-verdicts-key-"), "answers.json");
const { commentPaths, readCommentFile, writeCommentFile } = await import(pathToFileURL(path.join(TOOL, "..", "core", "comment-file.mjs")).href);

const write = (root, file, text) => {
  mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  writeFileSync(path.join(root, file), text);
};

const SLUG = "photo-window";
const HOST = "photo-workspace";
const OPTIONS = ["1-chips", "2-strip", "3-filters"];
const MAP = {
  canvas: SLUG,
  title: "Photo Window",
  note: "n",
  questions: [
    {
      id: "pickers",
      surface: "The Pickers",
      title: "How Do Presets and Your Own Share a Picker?",
      note: "n",
      asked: "three shapes for the picker",
      options: 3,
      plan: OPTIONS.map((one) => ({ answers: `The picker drawn as ${one}` })),
      today: { route: "/" },
      slot: "app/page.tsx:3",
      reuse: [],
      states: [{ id: "outfit", label: "Outfit Picker", source: "app/page.tsx:3" }],
      cases: [],
    },
  ],
};

/** The project the options are built in: the map and its three option files. */
function prototype(map = MAP) {
  const root = temp("host-verdicts-prototype-");
  write(root, "package.json", JSON.stringify({ name: "prototype", private: true }));
  write(root, "app/page.tsx", "export default function Page() {\n  return null;\n}\n");
  write(root, `design-canvas/project/explore/${SLUG}/map.json`, JSON.stringify(map, null, 2));
  for (const one of OPTIONS) write(root, `design-canvas/project/explore/${SLUG}/pickers/${one}.tsx`, "export default function Option() {\n  return null;\n}\n");
  return root;
}

/** The project whose canvas photographs the options: its signed review file and the capture's record of what each frame showed. */
async function host(comments, shots) {
  const root = temp("host-verdicts-host-");
  write(root, "package.json", JSON.stringify({ name: "host", private: true }));
  const canvasDir = path.join(root, "design-canvas");
  await writeCommentFile(commentPaths(canvasDir, HOST), { comments }, "test fixture");
  write(root, `design-canvas/shots/${HOST}/manifest.json`, JSON.stringify({ shots }));
  return root;
}

const PAGE = (question, option) => `/media/design-canvas/explore/${SLUG}/${question}/${option}?state=outfit`;
/* Recorded from conversation: the record carries no address of its own, so the capture's record says what the frame showed. */
const LIKE = { id: "v1", screenId: "r2-strip-outfit", kind: "like", route: "", note: "Liked in conversation, not clicked on the canvas.", createdAt: "2026-11-12T10:00:00.000Z" };
const SHOTS = OPTIONS.map((one) => ({ screenId: `r2-${one.split("-")[1]}-outfit`, url: PAGE("pickers", one) }));
/* Frames of the host that are not this map's options: another question of it, and the same question of another map. */
const ELSEWHERE = [
  { id: "c4", screenId: "r1-look-set", kind: "like", route: PAGE("model-image", "2-strip"), createdAt: "2026-11-12T09:00:00.000Z" },
  { id: "c5", screenId: "r9-strip", kind: "like", route: "/design-canvas/explore/other-canvas/pickers/2-strip", createdAt: "2026-11-12T09:00:00.000Z" },
];

const run = (root, ...args) => spawnSync(process.execPath, [path.join(TOOL, "explore-map.mjs"), "--canvas", SLUG, ...args, "--project", root], { encoding: "utf8" });
const optionThere = (root, one) => existsSync(path.join(root, `design-canvas/project/explore/${SLUG}/pickers/${one}.tsx`));

test("a like given on the canvas of another project picks the option whose page that frame photographs, and is marked done there", async () => {
  const hostRoot = await host([LIKE, ...ELSEWHERE], SHOTS);
  const hostPaths = commentPaths(path.join(hostRoot, "design-canvas"), HOST);
  const root = prototype({ ...MAP, verdictsFrom: { project: hostRoot, canvas: HOST } });

  /* The like is the pick: keeping all three is refused with the liked one named. */
  const all = run(root, "--next-round", "pickers", "--keep", "1,2,3", "--options", "3");
  assert.notEqual(all.status, 0);
  assert.match(all.stderr, /the reviewer liked 2-strip on this panel/);

  const done = run(root, "--done");
  assert.equal(done.status, 0, done.stderr);
  assert.match(done.stdout, new RegExp(`The Pickers: design-canvas/project/explore/${SLUG}/pickers/2-strip\\.tsx`));

  const next = run(root, "--next-round", "pickers", "--keep", "2-strip", "--options", "1");
  assert.equal(next.status, 0, next.stderr);
  assert.ok(optionThere(root, "2-strip"), "the liked option stays");
  assert.ok(!optionThere(root, "1-chips") && !optionThere(root, "3-filters"), "the other two are set aside");
  assert.ok(existsSync(path.join(root, `design-canvas/rounds/explore-${SLUG}-pickers-round1/1-chips.tsx`)));
  /* The like the round acted on is marked done in that canvas's own signed file; nothing else there changes. */
  const after = await readCommentFile(hostPaths);
  assert.equal(after.integrity, "ok", "still a file the canvas signed");
  assert.ok(after.comments.find((one) => one.id === "v1").consumedAt, "the like is done there");
  for (const id of ["c4", "c5"]) assert.equal(after.comments.find((one) => one.id === id).consumedAt, undefined, `${id} is untouched`);

  /* The round acted on the like, so it is spent here, as a like on this project's own canvas is. */
  const again = run(root, "--next-round", "pickers", "--keep", "none", "--options", "1");
  assert.notEqual(again.status, 0);
  assert.match(again.stderr, /no option on this panel is liked or disliked/);
});

test("without the link to the other canvas, the round says no option is liked; frames of another question or map are ignored", async () => {
  const hostRoot = await host([LIKE], SHOTS);
  const unlinked = run(prototype(), "--next-round", "pickers", "--keep", "2-strip", "--options", "1");
  assert.notEqual(unlinked.status, 0);
  assert.match(unlinked.stderr, /no option on this panel is liked or disliked, so none leaves/);
  assert.match(unlinked.stderr, /name it once in the map: "verdictsFrom"/, "and says where the link goes");

  const elsewhere = await host(ELSEWHERE, []);
  const ignored = run(prototype({ ...MAP, verdictsFrom: { project: elsewhere, canvas: HOST } }), "--next-round", "pickers", "--keep", "2-strip", "--options", "1");
  assert.notEqual(ignored.status, 0);
  assert.match(ignored.stderr, /no option on this panel is liked or disliked/);

  /* A run can name the canvas itself, without the map's link. */
  const named = run(prototype(), "--done", "--verdicts-from", hostRoot, "--verdicts-canvas", HOST);
  assert.equal(named.status, 0, named.stderr);
  assert.match(named.stdout, /pickers\/2-strip\.tsx/);
  assert.doesNotMatch(named.stdout, /3 options remain/);
});

test("a link that names no project with a canvas folder is refused before anything moves", () => {
  const root = prototype({ ...MAP, verdictsFrom: { project: path.join(tmpdir(), "no-such-project-for-host-verdicts"), canvas: HOST } });
  const result = run(root, "--next-round", "pickers", "--keep", "2-strip", "--options", "1");
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /verdictsFrom/);
  assert.ok(OPTIONS.every((one) => optionThere(root, one)), "nothing is set aside");
});

test("only a signed file of the other canvas decides, and its record's own address wins over the capture's", async () => {
  /* An unsigned file (written by hand, never by the canvas) is refused. */
  const unsignedRoot = temp("host-verdicts-unsigned-");
  write(unsignedRoot, "package.json", JSON.stringify({ name: "host", private: true }));
  write(unsignedRoot, `design-canvas/comments/${HOST}.json`, JSON.stringify({ comments: [LIKE] }));
  write(unsignedRoot, `design-canvas/shots/${HOST}/manifest.json`, JSON.stringify({ shots: SHOTS }));
  const refused = run(prototype({ ...MAP, verdictsFrom: { project: unsignedRoot, canvas: HOST } }), "--next-round", "pickers", "--keep", "2-strip", "--options", "1");
  assert.notEqual(refused.status, 0);
  assert.match(refused.stderr, /signed|changed outside the canvas/);

  /* A like whose signed record names 1-chips's page counts for 1-chips, whatever the capture's record says of that frame. */
  const own = { ...LIKE, id: "v2", screenId: "r2-strip-outfit", route: PAGE("pickers", "1-chips") };
  const hostRoot = await host([own], SHOTS);
  const kept = run(prototype({ ...MAP, verdictsFrom: { project: hostRoot, canvas: HOST } }), "--next-round", "pickers", "--keep", "1-chips", "--options", "1");
  assert.equal(kept.status, 0, kept.stderr);
});
