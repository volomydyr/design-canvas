/**
 * Tests for the explorer's output staying on its canvas: a canvas made by snap is ready only from a snap run that ended READY FOR
 * REVIEW, and hand-written frames add to what the explorer reached, never replace it.
 *
 *   node --test tool/tests/explorer-complete.test.mjs
 *
 * What these tests prove:
 *   - snap records each canvas's outcome beside the explorer's output (`generated/<slug>.snap.json`), and a canvas whose last
 *     snap run ended NOT READY, or never finished, fails the check with the command that makes it ready.
 *   - A canvas missing any frame the explorer reached fails the check, naming how many and a few of them; one that keeps every
 *     explored frame and adds its own passes.
 *   - A canvas with no explorer output (an exploration's own canvas, the Design System) is not held to either rule.
 *   - The hook refuses an edit that takes the explorer's flows out of a canvas file snap generated, and lets an edit that adds
 *     frames after them through.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

const TOOL = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
const write = (root, file, text) => {
  mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  writeFileSync(path.join(root, file), text);
};

/* The explorer's output for one page: five states, as the run that was blocked by first-visit popups wrote it. */
const EXPLORED = ["photo-studio", "photo-studio-black-friday", "photo-studio-close", "photo-studio-loading", "photo-studio-empty"];
const HAND = Array.from({ length: 26 }, (_, at) => `hand-${at + 1}`);
const screen = (id) => ({ id, route: "/photo-studio", url: "/photo-studio" });

function project() {
  const root = mkdtempSync(path.join(tmpdir(), "explorer-complete-"));
  made.push(root);
  const canvasDir = path.join(root, "design-canvas");
  write(
    root,
    "design-canvas/generated/workspace.json",
    `${JSON.stringify({ generatedAt: "2026-11-11T11:00:52.529Z", appUrl: "http://localhost:3101", pages: ["/photo-studio"], kinds: [], flows: [{ id: "page-workspace", screens: EXPLORED.map(screen), edges: [] }] }, null, 2)}\n`,
  );
  return { root, canvasDir };
}

test("a, a canvas whose last snap run ended NOT READY fails the check, and says to fix what blocked it and run snap again", async () => {
  const { explorerProblems } = await import("../check-canvas.mjs");
  const { recordSnapRun } = await import("../snap.mjs");
  const { canvasDir } = project();
  recordSnapRun(canvasDir, "workspace", { ready: false, line: "check: FAIL (3): failed frame 3", route: "/photo-studio" });
  const problems = explorerProblems({ canvasDir, slug: "workspace", screens: [...EXPLORED, ...HAND].map(screen), parent: 1 });
  assert.equal(problems.length, 1, problems.join("\n"));
  assert.match(problems[0], /NOT READY/);
  assert.match(problems[0], /check: FAIL \(3\): failed frame 3/);
  assert.match(problems[0], /dismiss\.json/, "names the usual blocker: a first-visit popup");
  assert.match(problems[0], /snap\.mjs --canvas workspace --routes \/photo-studio/);
});

test("a, a snap run that never finished leaves its canvas failing, except for the check that run itself started", async () => {
  const { explorerProblems } = await import("../check-canvas.mjs");
  const { recordSnapRun } = await import("../snap.mjs");
  const { canvasDir } = project();
  recordSnapRun(canvasDir, "workspace", { ready: null, pid: 4242, route: "/photo-studio" });
  const screens = EXPLORED.map(screen);
  const stopped = explorerProblems({ canvasDir, slug: "workspace", screens, parent: 1 });
  assert.equal(stopped.length, 1, stopped.join("\n"));
  assert.match(stopped[0], /never finished/);
  assert.match(stopped[0], /snap\.mjs --canvas workspace --routes \/photo-studio/);
  assert.deepEqual(explorerProblems({ canvasDir, slug: "workspace", screens, parent: 4242 }), [], "snap's own check judges the canvas on its frames");
});

test("b, a canvas whose declaration lacks the frames the explorer reached fails the check, naming how many and a few", async () => {
  const { explorerProblems } = await import("../check-canvas.mjs");
  const { recordSnapRun } = await import("../snap.mjs");
  const { canvasDir } = project();
  recordSnapRun(canvasDir, "workspace", { ready: true, line: "PASS", route: "/photo-studio" });
  const problems = explorerProblems({ canvasDir, slug: "workspace", screens: HAND.map(screen), parent: 1 });
  assert.equal(problems.length, 1, problems.join("\n"));
  assert.match(problems[0], /5 of the 5 frame\(s\) the explorer reached/);
  for (const id of EXPLORED.slice(0, 3)) assert.ok(problems[0].includes(id), `names ${id}`);
  assert.match(problems[0], /explored\.flows/);
  const one = explorerProblems({ canvasDir, slug: "workspace", screens: [...EXPLORED.slice(1), ...HAND].map(screen), parent: 1 });
  assert.equal(one.length, 1, "one explored frame dropped is enough");
  assert.match(one[0], /1 of the 5 frame\(s\)/);
});

test("c, a canvas that keeps every explored frame and adds its own passes, after a snap run that ended READY FOR REVIEW", async () => {
  const { explorerProblems } = await import("../check-canvas.mjs");
  const { recordSnapRun } = await import("../snap.mjs");
  const { canvasDir } = project();
  recordSnapRun(canvasDir, "workspace", { ready: true, line: "PASS", route: "/photo-studio" });
  assert.deepEqual(explorerProblems({ canvasDir, slug: "workspace", screens: [...EXPLORED, ...HAND].map(screen), parent: 1 }), []);
});

test("a canvas with no explorer output and no snap run, an exploration's or the Design System's, is held to neither rule", async () => {
  const { explorerProblems } = await import("../check-canvas.mjs");
  const { canvasDir } = project();
  write(path.dirname(canvasDir), "design-canvas/generated/explore-tasks.json", "{}\n");
  assert.deepEqual(explorerProblems({ canvasDir, slug: "tasks", screens: HAND.map(screen), parent: 1 }), []);
  assert.deepEqual(explorerProblems({ canvasDir, slug: "design-system", screens: [], parent: 1 }), []);
});

test("snap's outcome for one canvas: ready only when its capture and check passed and the reviewer's app answered", async () => {
  const { canvasOutcome } = await import("../snap.mjs");
  const ok = { status: 0, output: "PASS\n" };
  assert.deepEqual(canvasOutcome({ capture: ok, check: ok, appDown: null }), { ready: true, line: "PASS" });
  assert.equal(canvasOutcome({ capture: ok, check: { status: 1, output: "FAIL (2): open 2\n" }, appDown: null }).line, "FAIL (2): open 2");
  assert.equal(canvasOutcome({ capture: { status: 1, output: "" }, check: ok, appDown: null }).ready, false);
  const down = canvasOutcome({ capture: ok, check: null, appDown: "the reviewer's app is not running" });
  assert.deepEqual(down, { ready: false, line: "the reviewer's app is not running" });
});

function hook(root, input) {
  const run = spawnSync(process.execPath, [path.join(TOOL, "hook.mjs"), "--project", root], { input: JSON.stringify(input), encoding: "utf8" });
  return run.stdout ? JSON.parse(run.stdout) : null;
}
const denied = (answer) => answer?.hookSpecificOutput?.permissionDecision === "deny";

test("the hook refuses an edit that takes the explorer's flows out of a generated canvas file, and lets frames added after them through", () => {
  const { root } = project();
  const generated = `import type { CanvasDeclaration, CanvasFlow } from "../../core/types";
import explored from "../../generated/workspace.json";

const { devices } = explored as unknown as Pick<CanvasDeclaration, "devices">;

export const WorkspaceCanvas: CanvasDeclaration = {
  title: "Workspace",
  viewport: { w: 1440, h: 900 },
  frameScale: 0.8,
  ...(devices ? { devices } : {}),
  kinds: explored.kinds,
  flows: [...(explored.flows as unknown as CanvasFlow[])],
};
`;
  write(root, "design-canvas/project/canvases/workspace.ts", generated);
  const file = path.join(root, "design-canvas/project/canvases/workspace.ts");
  const edit = (old_string, new_string) => hook(root, { hook_event_name: "PreToolUse", tool_name: "Edit", tool_input: { file_path: file, old_string, new_string } });
  const replaced = edit("flows: [...(explored.flows as unknown as CanvasFlow[])],", "flows,");
  assert.ok(denied(replaced), JSON.stringify(replaced));
  assert.match(replaced.hookSpecificOutput.permissionDecisionReason, /explorer/);
  assert.match(replaced.hookSpecificOutput.permissionDecisionReason, /dismiss\.json/);
  const rewritten = hook(root, { hook_event_name: "PreToolUse", tool_name: "Write", tool_input: { file_path: file, content: generated.replace("[...(explored.flows as unknown as CanvasFlow[])]", "[]") } });
  assert.ok(denied(rewritten), "a whole-file rewrite without the explorer's flows is refused too");
  const added = edit("flows: [...(explored.flows as unknown as CanvasFlow[])],", "flows: [...(explored.flows as unknown as CanvasFlow[]), ...handWritten],");
  assert.ok(!denied(added), JSON.stringify(added));
  const elsewhere = hook(root, { hook_event_name: "PreToolUse", tool_name: "Write", tool_input: { file_path: path.join(root, "design-canvas/project/canvases/other.ts"), content: 'import explored from "../../generated/other.json";\nexport const OtherCanvas = { flows: explored.flows };\n' } });
  assert.ok(!denied(elsewhere), "a new canvas reading the explorer's output is still written as before");
});
