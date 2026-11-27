/**
 * Tests for a hand-written frame standing for a frame the explorer reached (`explored` on a screen): the explorer rule counts an
 * explored frame as declared when a hand-written frame of the same state claims it, and only then.
 *
 *   node --test tool/tests/explorer-claim.test.mjs
 *
 * What these tests prove:
 *   - A hand-written frame on the same address with the same number of presses claims an explored frame, and the check passes.
 *   - A claim on another address, or with another number of presses, is a different state: it claims nothing and says why.
 *   - A claim naming a frame the explorer did not reach is refused, so a stale claim never hides a missing frame.
 *   - Explored frames nobody declares or claims still fail the check.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

/* The explorer's output for one page: the page at rest and the page with its menu open. */
const EXPLORED = [
  { id: "task-7", route: "/tasks/7", steps: [] },
  { id: "task-7-menu", route: "/tasks/7", steps: [{ click: "More" }] },
];

function project() {
  const root = mkdtempSync(path.join(tmpdir(), "explorer-claim-"));
  made.push(root);
  const canvasDir = path.join(root, "design-canvas");
  mkdirSync(path.join(canvasDir, "generated"), { recursive: true });
  writeFileSync(
    path.join(canvasDir, "generated", "tasks.json"),
    `${JSON.stringify({ pages: ["/tasks/7"], kinds: [], flows: [{ id: "page-tasks", screens: EXPLORED, edges: [] }] }, null, 2)}\n`,
  );
  return canvasDir;
}

test("a hand-written frame of the same state claims the explored frame, and the canvas passes", async () => {
  const { explorerProblems } = await import("../check-canvas.mjs");
  const canvasDir = project();
  const screens = [
    { id: "task-detail", route: "/tasks/7?tab=all", steps: [], explored: "task-7" },
    { id: "task-actions", route: "/tasks/7", steps: [{ click: "More" }], explored: ["task-7-menu"] },
  ];
  assert.deepEqual(explorerProblems({ canvasDir, slug: "tasks", screens }), []);
});

test("a claim on another address or with another number of presses claims nothing, and says why", async () => {
  const { explorerProblems } = await import("../check-canvas.mjs");
  const canvasDir = project();
  const screens = [
    { id: "task-7", route: "/tasks/7", steps: [] },
    { id: "task-list", route: "/tasks", steps: [{ click: "More" }], explored: "task-7-menu" },
  ];
  const problems = explorerProblems({ canvasDir, slug: "tasks", screens });
  assert.ok(problems.some((one) => /task-list claims task-7-menu/.test(one) && /\/tasks\/7/.test(one)), problems.join("\n"));
  assert.ok(problems.some((one) => /1 of the 2 frame\(s\) the explorer reached/.test(one)), "the unclaimed frame is still missing");
  const presses = explorerProblems({ canvasDir, slug: "tasks", screens: [{ id: "task-7", route: "/tasks/7" }, { id: "rest", route: "/tasks/7", steps: [], explored: "task-7-menu" }] });
  assert.ok(presses.some((one) => /rest claims task-7-menu/.test(one) && /press/.test(one)), presses.join("\n"));
});

test("a claim naming a frame the explorer did not reach is refused", async () => {
  const { explorerProblems } = await import("../check-canvas.mjs");
  const canvasDir = project();
  const screens = [
    { id: "task-7", route: "/tasks/7", steps: [] },
    { id: "task-7-menu", route: "/tasks/7", steps: [{ click: "More" }] },
    { id: "extra", route: "/tasks/7", steps: [], explored: "task-9" },
  ];
  const problems = explorerProblems({ canvasDir, slug: "tasks", screens });
  assert.equal(problems.length, 1, problems.join("\n"));
  assert.match(problems[0], /extra claims task-9/);
  assert.match(problems[0], /the explorer did not reach/);
});

test("explored frames nobody declares or claims still fail the check", async () => {
  const { explorerProblems } = await import("../check-canvas.mjs");
  const canvasDir = project();
  const problems = explorerProblems({ canvasDir, slug: "tasks", screens: [{ id: "task-detail", route: "/tasks/7", steps: [] }] });
  assert.equal(problems.length, 1, problems.join("\n"));
  assert.match(problems[0], /2 of the 2 frame\(s\) the explorer reached/);
  assert.match(problems[0], /explored/);
});
