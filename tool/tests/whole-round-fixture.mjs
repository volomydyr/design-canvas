/**
 * A round on the sample canvas (tool/tests/fixtures/design-sample-current/), written to disk the way the tools write one, for the
 * tests of what a reviewer's page is served while it is unfinished (passed-state.mjs) and for the review recording.
 *
 *   sampleRound()          a throwaway project holding the sample, its first round passed (`passRound`)
 *   .start()               the agent at work, a round open, and the round's writes on disk: a new frame in the screen list
 *                          (`welcome-new`), the `welcome` frame photographed again (its picture changed, its earlier picture kept),
 *                          both queued for review, note c4 marked worked with an answer, and a question asked in note c5's box
 *   .kill()                the agent's session gone in the middle of it, as a closed terminal leaves it
 *   .pass()                the round passes: its mark taken away, recorded as passed, the work ended
 *
 * The signing key lives in the project's own folder, so nothing is written to this machine's canvas settings.
 */
import { createHash } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const SKILL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const FIXTURE = path.join(SKILL, "tool", "tests", "fixtures", "design-sample-current", "design-canvas");
export const SLUG = "sample";
export const NEW_FRAME = "welcome-new";
export const CHANGED_FRAME = "welcome";
export const WORKED_NOTE = "c4";
export const ASKED_NOTE = "c5";
export const QUESTION = "Should the empty list keep its illustration";
export const ANSWER = "The button now reads Save changes";

const hashOf = (bytes) => createHash("sha256").update(bytes).digest("hex").slice(0, 16);
const readJson = (file) => JSON.parse(readFileSync(file, "utf8"));
const writeJson = (file, value) => writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);

export async function sampleRound({ root = null } = {}) {
  const project = root ?? realpathSync(mkdtempSync(path.join(tmpdir(), "whole-round-")));
  const canvasDir = path.join(project, "design-canvas");
  rmSync(canvasDir, { recursive: true, force: true });
  cpSync(FIXTURE, canvasDir, { recursive: true });
  writeFileSync(path.join(project, "package.json"), JSON.stringify({ name: "whole-round", private: true }));
  process.env.CANVAS_ANSWERS_FILE ??= path.join(project, ".machine", "answers.json");
  const core = await import(pathToFileURL(path.join(SKILL, "core", "comment-file.mjs")).href);
  const { passRound } = await import(pathToFileURL(path.join(SKILL, "tool", "passed-state.mjs")).href);
  const agent = await import(pathToFileURL(path.join(SKILL, "tool", "agent-status.mjs")).href);
  const { writeBatch } = await import(pathToFileURL(path.join(SKILL, "tool", "questions.mjs")).href);
  const shots = path.join(canvasDir, "shots", SLUG);
  const paths = core.commentPaths(canvasDir, SLUG);
  /* The sample's review file, signed under this project's key, as the canvas would have written it. */
  await core.writeCommentFile(paths, await core.readCommentFile(paths), "the sample");
  const before = {
    hash: readJson(path.join(shots, "manifest.json")).shots.find((one) => one.screenId === CHANGED_FRAME).hash,
    frames: readJson(path.join(shots, "manifest.json")).shots.map((one) => one.screenId),
  };
  const first = await passRound({ canvasDir, slugs: [SLUG], covers: false });
  if (first.length > 0) throw new Error(first.join("\n"));
  const roundDir = path.join(canvasDir, "rounds", SLUG, "20261123-120000");
  let after = null;

  const start = async () => {
    agent.startWork(canvasDir, SLUG, { fresh: true, session: null, step: { text: "Capturing screens", done: 1, total: 2 } });
    mkdirSync(roundDir, { recursive: true });
    writeFileSync(path.join(roundDir, "open"), `${new Date().toISOString()}\n`);
    /* A frame added to the screen list. */
    const flows = path.join(canvasDir, "project", "flows.ts");
    const source = readFileSync(flows, "utf8");
    const anchor = '        {\n          id: "welcome",';
    if (!source.includes(anchor)) throw new Error("the sample's screen list changed: its welcome frame is not where this fixture adds one");
    writeFileSync(
      flows,
      source.replace(anchor, `        {\n          id: "${NEW_FRAME}",\n          label: "Welcome, new look",\n          note: "The welcome page as this round draws it",\n          route: "/welcome",\n          kind: "Pages",\n        },\n${anchor}`),
    );
    /* The capture: the changed frame's picture written in place with its earlier one kept, and the new frame's picture. */
    const manifest = readJson(path.join(shots, "manifest.json"));
    const was = readFileSync(path.join(shots, `${CHANGED_FRAME}.webp`));
    const changed = readFileSync(path.join(shots, "home.webp"));
    const added = readFileSync(path.join(shots, "item-list.webp"));
    mkdirSync(path.join(shots, "previous"), { recursive: true });
    writeFileSync(path.join(shots, "previous", `${CHANGED_FRAME}.webp`), was);
    const welcome = manifest.shots.find((one) => one.screenId === CHANGED_FRAME);
    writeJson(path.join(shots, "previous", "index.json"), { frames: { [CHANGED_FRAME]: { hash: welcome.hash, current: hashOf(changed), w: welcome.w, h: welcome.h, at: new Date().toISOString() } } });
    writeFileSync(path.join(shots, `${CHANGED_FRAME}.webp`), changed);
    const home = manifest.shots.find((one) => one.screenId === "home");
    const list = manifest.shots.find((one) => one.screenId === "item-list");
    welcome.hash = hashOf(changed);
    welcome.w = home.w;
    welcome.h = home.h;
    delete welcome.small;
    writeFileSync(path.join(shots, `${NEW_FRAME}.webp`), added);
    const { small: _small, ...newShot } = { ...list, screenId: NEW_FRAME, file: `design-canvas/shots/${SLUG}/${NEW_FRAME}.webp`, hash: hashOf(added), origins: [] };
    manifest.shots.unshift(newShot);
    writeJson(path.join(shots, "manifest.json"), manifest);
    after = { hash: welcome.hash, frames: manifest.shots.map((one) => one.screenId) };
    /* The review file: both frames queued, the worked note, the question in a note's box. */
    const file = await core.readCommentFile(paths);
    const now = new Date().toISOString();
    const comments = file.comments.map((one) =>
      one.id === WORKED_NOTE
        ? { ...one, consumedAt: now, answer: { text: ANSWER, at: now } }
        : one.id === ASKED_NOTE
          ? { ...one, question: { text: QUESTION, at: now }, askedFor: one.handedOffAt === undefined ? "before hand-offs were recorded" : one.handedOffAt }
          : one,
    );
    await core.writeCommentFile(paths, { ...file, comments, waiting: { ...(file.waiting ?? {}), [CHANGED_FRAME]: "changed", [NEW_FRAME]: "new" } }, "the round's writes");
    writeBatch(canvasDir, SLUG, { startedAt: agent.readAgent(canvasDir, SLUG).startedAt, askedAt: now, ids: [ASKED_NOTE], remindedAt: null, reminded: [], closedAt: null, left: [] });
  };

  const kill = () => {
    const state = agent.readAgent(canvasDir, SLUG);
    /* This process under another start time: a session the canvas finds gone, as one whose terminal closed. */
    writeJson(agent.agentFile(canvasDir, SLUG), { ...state, session: { pid: process.pid, start: "Thu Jan  1 00:00:00 1970" }, updatedAt: new Date().toISOString() });
  };

  const pass = async () => {
    rmSync(path.join(roundDir, "open"), { force: true });
    const lines = await passRound({ canvasDir, slugs: [SLUG], covers: false });
    if (lines.length > 0) throw new Error(lines.join("\n"));
    agent.finishWork(canvasDir, SLUG);
  };

  return { root: project, canvasDir, before, after: () => after, start, kill, pass, remove: () => rmSync(project, { recursive: true, force: true }) };
}
