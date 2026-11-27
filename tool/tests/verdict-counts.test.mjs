/**
 * What Send to Agent counts, and how a round moves on with no verdict to go by:
 *   1. a verdict the agent recorded from the chat (`verdicts.mjs record`, marked `recordedBy: "agent"`) is never counted in Send to
 *      Agent, its menu or its total, and still decides the next round; a verdict the reviewer pressed counts as before;
 *   2. `explore-map.mjs --next-round` lets options go on what the reviewer decided in the chat (`--from-chat "<why>"`) when the panel
 *      has no verdict, recorded as the agent's action with its reason beside the options set aside, never as a verdict;
 *   3. a section of one option, which shows no verdict buttons, shows no verdict in any count either.
 *
 * The counts are read from the hand-off the page builds (tool/app/dist/handoff.mjs, `handoffPrompt`) and, in the browser test, from
 * the Send to Agent button and its menu on the real canvas (runs with DESIGN_REF_PORT set, tool/tests/browser-port.mjs).
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { browserSkip, withPort } from "./browser-port.mjs";

const TOOL = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const SKILL = path.dirname(TOOL);
const HARNESS = path.join(TOOL, "design-ref");
const made = [];
after(() => made.forEach((dir) => rmSync(dir, { recursive: true, force: true })));
const write = (root, file, text) => {
  mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  writeFileSync(path.join(root, file), text);
};
const logic = () => import(pathToFileURL(path.join(TOOL, "app", "dist", "handoff.mjs")).href);

/* Two sections: one with two options, one with a single option. */
const DECLARATION = {
  title: "Editor",
  flows: [],
  explorations: [
    { id: "list", surface: "List", title: "How the list reads", round: 1, screens: [{ id: "list-1-cards", label: "Cards", route: "/" }, { id: "list-2-rows", label: "Rows", route: "/" }] },
    { id: "editor", surface: "Editor", title: "How the editor reads", round: 1, screens: [{ id: "editor-1-timeline-card", label: "Timeline card", route: "/editor" }] },
  ],
};
const verdict = (id, screenId, kind, extra = {}) => ({ id, flowId: "", screenId, kind, label: screenId, route: "/", state: null, region: { x: 0, y: 0, w: 1, h: 1 }, image: "", note: "", createdAt: "2026-11-20T10:00:00.000Z", handedOffAt: "2026-11-20T10:00:00.000Z", ...extra });

test("1 and 3. Send counts the reviewer's verdicts only: not one the agent recorded, not one on a section of one option", async () => {
  const { handoffPrompt, allScreens } = await logic();
  const built = (comments) => handoffPrompt({ canvas: "editor", file: "design-canvas/comments/editor.json", explore: true, mapped: true, comments, removing: null, screens: allScreens(DECLARATION) });
  const pressed = verdict("v1", "list-1-cards", "dislike");
  const recorded = verdict("v2", "list-2-rows", "dislike", { recordedBy: "agent", note: "Disliked in conversation, not clicked on the canvas." });
  const alone = verdict("v3", "editor-1-timeline-card", "dislike", { recordedBy: "agent" });
  const aloneLike = verdict("v4", "editor-1-timeline-card", "like");
  /* The reviewer's press counts as it always has. */
  assert.deepEqual(built([pressed]).waiting.map((one) => one.id), ["v1"]);
  assert.equal(built([pressed]).summary, "1 disliked");
  /* The agent's own record is not counted. */
  const both = built([pressed, recorded]);
  assert.deepEqual(both.waiting.map((one) => one.id), ["v1"], "the agent's record is not the reviewer's to send");
  assert.equal(both.summary, "1 disliked");
  /* The reported case: one option, a dislike recorded by the agent, nothing pressed and no comments. */
  const reported = built([alone]);
  assert.deepEqual(reported.waiting, []);
  assert.equal(reported.summary, "Nothing waiting yet");
  /* A section of one option has no verdict buttons: no verdict on it counts, whoever wrote it. */
  assert.deepEqual(built([aloneLike]).waiting, []);
  /* The verdicts still decide the round: with both options disliked, one by the reviewer and one by the agent, the section goes. */
  assert.match(both.text, /Every option in list was disliked: node .*explore-map\.mjs --canvas editor --remove list/);
});

test("1. verdicts.mjs record marks the verdict as the agent's, and says Send does not count it", () => {
  const root = mkdtempSync(path.join(tmpdir(), "verdict-counts-"));
  made.push(root);
  const canvasDir = path.join(root, "design-canvas");
  /* The sample canvas's own files: a signed review file and a declaration. */
  const fixture = path.join(TOOL, "tests", "fixtures", "design-sample-current", "design-canvas");
  spawnSync("cp", ["-R", fixture, canvasDir]);
  write(root, "package.json", JSON.stringify({ name: "sample", private: true }));
  const run = spawnSync(process.execPath, [path.join(TOOL, "verdicts.mjs"), "record", "--canvas", "sample", "--screen", "list-compact", "--value", "dislike", "--project", root], { cwd: root, encoding: "utf8", env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" } });
  assert.equal(run.status, 0, `${run.stdout}\n${run.stderr}`);
  assert.match(run.stdout, /Send to Claude does not count it/);
  const record = JSON.parse(readFileSync(path.join(canvasDir, "comments", "sample.json"), "utf8")).comments.find((one) => one.screenId === "list-compact" && one.kind === "dislike");
  assert.equal(record.recordedBy, "agent");
  assert.ok(record.handedOffAt);
});

/* ------------------------------------------------------------------ 2. --from-chat */

const MAP = {
  canvas: "video",
  title: "Video",
  note: "Directions for the editor.",
  questions: [
    {
      id: "editor",
      surface: "The Editor",
      title: "How Does the Editor Read?",
      note: "Today the editor is one long page",
      asked: "a new direction for the editor",
      options: 1,
      plan: [{ answers: "The timeline as one card under the preview" }],
      today: { route: "/" },
      slot: "app/page.tsx:3",
      reuse: [],
      states: [{ id: "default", label: "Editing", source: "app/page.tsx:3" }],
      cases: [],
    },
  ],
};

test("2. --next-round lets an option go on the chat's words, with no verdict: recorded as the agent's action, never as a verdict", () => {
  const root = mkdtempSync(path.join(tmpdir(), "verdict-counts-"));
  made.push(root);
  write(root, "package.json", JSON.stringify({ name: "video", private: true }));
  write(root, "app/page.tsx", "export default function Page() {\n  return (\n    <main />\n  );\n}\n");
  const canvasDir = path.join(root, "design-canvas");
  mkdirSync(path.join(canvasDir, "project"), { recursive: true });
  const two = { ...MAP, questions: [{ ...MAP.questions[0], plan: [{ answers: "The timeline as a strip under the preview" }, { answers: "The timeline beside the preview" }] }] };
  write(root, "design-canvas/project/explore/video/map.json", JSON.stringify(two));
  write(root, "design-canvas/project/explore/video/editor/1-timeline-card.tsx", "export const option = { label: \"Timeline Card\", note: \"A card\" };\nexport const states = { default: () => null };\n");
  const run = (...args) => spawnSync(process.execPath, [path.join(TOOL, "explore-map.mjs"), "--canvas", "video", ...args, "--project", root], { cwd: root, encoding: "utf8", env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" } });
  /* No verdict: refused, and the refusal names the way. */
  const refused = run("--next-round", "editor", "--keep", "none", "--options", "2");
  assert.notEqual(refused.status, 0);
  assert.match(refused.stderr, /no option on this panel is liked or disliked, so none leaves: .* When the reviewer said in the chat which go, keep what they kept and add --from-chat "<what they decided, in your words>"/);
  /* A reason too thin to be one is refused. */
  assert.match(run("--next-round", "editor", "--keep", "none", "--options", "2", "--from-chat", "no").stderr, /--from-chat "<why>" says, in at least 4 words of your own/);
  /* With the reason: the option goes aside, the reason beside it, and no verdict is written. */
  const done = run("--next-round", "editor", "--keep", "none", "--options", "2", "--from-chat", "rejected the timeline card and asked for two new directions");
  assert.equal(done.status, 0, `${done.stdout}\n${done.stderr}`);
  const aside = path.join(canvasDir, "rounds", "explore-video-editor-round1");
  assert.ok(existsSync(path.join(aside, "1-timeline-card.tsx")), "set aside, never deleted");
  const record = JSON.parse(readFileSync(path.join(aside, "from-chat.json"), "utf8"));
  assert.deepEqual([record.by, record.reason, record.kept, record.setAside], ["agent", "rejected the timeline card and asked for two new directions", [], ["1-timeline-card"]]);
  const review = path.join(canvasDir, "comments", "video.json");
  const verdicts = existsSync(review) ? (JSON.parse(readFileSync(review, "utf8")).comments ?? []).filter((one) => one.kind === "like" || one.kind === "dislike") : [];
  assert.deepEqual(verdicts, [], "no verdict is written");
});

/* ------------------------------------------------------------------ the counts as the page shows them */

test("1 and 3 on the page: Send to Agent and its menu leave out the agent's verdict and a one-option section's", { skip: browserSkip, timeout: 300_000 }, async () => {
  const { chromium } = createRequire(path.join(SKILL, "package.json"))("playwright");
  const { sampleProject, startCanvas } = await import(pathToFileURL(path.join(HARNESS, "current.mjs")).href);
  const { settle } = await import(pathToFileURL(path.join(HARNESS, "render.mjs")).href);
  const project = sampleProject();
  const file = path.join(project.canvasDir, "comments", "sample.json");
  const flows = path.join(project.canvasDir, "project", "flows.ts");
  const record = () => {
    const out = spawnSync(process.execPath, [path.join(TOOL, "verdicts.mjs"), "record", "--canvas", "sample", "--screen", "list-compact", "--value", "dislike", "--project", project.root], { cwd: project.root, encoding: "utf8" });
    assert.equal(out.status, 0, out.stderr);
  };
  const seen = {};
  await withPort(async (port) => {
    let canvas = await startCanvas({ port, project });
    const browser = await chromium.launch();
    const read = async () => {
      /* A wait listening on the canvas, fresh, under this live process: without one the button offers Copy Prompt instead. */
      const rounds = path.join(project.canvasDir, "rounds", "sample");
      mkdirSync(rounds, { recursive: true });
      writeFileSync(path.join(rounds, `listening-${process.pid}.json`), `${JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() })}\n`);
      const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
      await page.goto(`${canvas.base}/design-canvas/sample`);
      await page.waitForSelector("[data-canvas-handoff-send]");
      await settle(page);
      const button = (await page.locator("[data-canvas-handoff-send]").innerText()).replace(/\s+/g, " ").trim();
      await page.locator('[data-canvas-toolbar] [aria-label="More send options"]').click();
      await page.waitForTimeout(300);
      const menu = (await page.locator("[data-canvas-toolbar]").innerText()).replace(/\s+/g, " ");
      await page.close();
      return { button, menu };
    };
    try {
      project.resetComments();
      seen.pressed = await read();
      /* The dislike on the second option, recorded from the chat: the same verdict, the agent's. */
      record();
      seen.recorded = await read();
      /* The section down to one option: its like is not counted either. */
      project.resetComments();
      const data = JSON.parse(readFileSync(file, "utf8"));
      data.comments = data.comments.filter((one) => one.screenId !== "list-compact");
      writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`);
      const text = readFileSync(flows, "utf8");
      writeFileSync(flows, text.replace(/\n {8}\{\n {10}id: "list-compact",[\s\S]*?\n {8}\},/, ""));
      assert.ok(!readFileSync(flows, "utf8").includes("list-compact"), "the section is down to one option");
      /* The changed screen list reaches the page once a round passes, as the round tools record it (passed-state.mjs). */
      const { passRound } = await import(pathToFileURL(path.join(SKILL, "tool", "passed-state.mjs")).href);
      assert.deepEqual(await passRound({ canvasDir: project.canvasDir, slugs: ["sample"], covers: false }), []);
      /* The declaration is read when the canvas starts: a fresh start reads the section of one option. */
      await canvas.close();
      canvas = await startCanvas({ port, project });
      seen.alone = await read();
    } finally {
      await browser.close();
      await canvas.close();
      project.remove();
    }
  });
  /* The fixture: two notes, a like on one option and the reviewer's dislike on the other. Its records predate the hand-off
     stamp, so they count as carried (`handedOff` in core/note-state.mjs) and the menu names them as sent; the counts are the point. */
  assert.equal(seen.pressed.button, "Send to Claude 4", JSON.stringify(seen.pressed));
  assert.match(seen.pressed.menu, /Sent: 2 comments, 1 like and 1 dislike/);
  assert.equal(seen.recorded.button, "Send to Claude 3", JSON.stringify(seen.recorded));
  assert.match(seen.recorded.menu, /Sent: 2 comments and 1 like(?! and)/);
  assert.equal(seen.alone.button, "Send to Claude 2", JSON.stringify(seen.alone));
  assert.match(seen.alone.menu, /Sent: 2 comments(?!,| and)/);
});
