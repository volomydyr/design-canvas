/**
 * Tests for snap's check step and verdict (`snap.mjs` without `--explore`): Open is proved in the reviewer's own app, so with
 * that app not answering the run is NOT READY in one line and no canvas check runs; the Design System run's own failures reach
 * the judgment list; the verdict is the last PASS or FAIL line of each check; a first Cleanup audit names the canvases whose frames
 * record no parts.
 *
 *   node --test tool/tests/snap.test.mjs
 *
 * A whole snap needs an install, a production build and the explorer, so the step is tested through the rules it decides by,
 * and the program itself only where it stops before any of that.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import net from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { canvasSlugOk, cleanupPartial, clearStarter, declareCanvas, handOverLine, partsMissing, reviewerAppDown, snapVerdict, systemJudgment } from "../snap.mjs";
import { toolArgs } from "./skill-tools.mjs";

const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

test("a fresh install's starter screen list is emptied, so the install check passes and snap declares its own canvas", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "snap-starter-"));
  made.push(dir);
  const canvasDir = path.join(dir, "design-canvas");
  const flows = path.join(canvasDir, "project", "flows.ts");
  mkdirSync(path.dirname(flows), { recursive: true });
  writeFileSync(flows, readFileSync(new URL("../../stubs/project-flows.starter.ts", import.meta.url), "utf8"));
  assert.equal(clearStarter(canvasDir), true);
  assert.ok(!readFileSync(flows, "utf8").includes('id: "example"'), "the starter's example is gone");
  assert.equal(declareCanvas({ root: dir, canvasDir, slug: "signup" }), true);
  assert.match(readFileSync(flows, "utf8"), /export const CANVASES: CanvasRegistry = \{\n  signup: SignupCanvas,\n\};/);
  assert.equal(clearStarter(canvasDir), false, "a declared screen list is never replaced");
});

const ran = (status, last) => ({ status, output: `12 frame(s) checked on camera in 3.1s\n\n${last}\n` });

test("the reviewer's app: no address, or nothing answering at it, is one plain line; an app that answers is none", async () => {
  assert.match(await reviewerAppDown(null), /^design-canvas\/settings\.json names no "appUrl", the reviewer's running app every Open button lands in/);
  const server = net.createServer((socket) => socket.end());
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  try {
    assert.equal(await reviewerAppDown(`http://127.0.0.1:${port}`), null);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
  assert.match(await reviewerAppDown(`http://127.0.0.1:${port}`), new RegExp(`^the reviewer's app at http://127\\.0\\.0\\.1:${port} is not running \\(ECONNREFUSED\\), and every Open button lands there: start it, then run snap again$`));
});

test("with the reviewer's app down, the canvas checks do not run and the verdict is NOT READY, saying so in one line", () => {
  const appDown = "the reviewer's app at http://localhost:3301 is not running (ECONNREFUSED), and every Open button lands there: start it, then run snap again";
  const verdict = snapVerdict({ results: [{ slug: "camera", capture: { status: 0 }, check: null }], systemCheck: ran(0, "PASS"), appDown });
  assert.equal(verdict.ready, false);
  assert.equal(verdict.line, `NOT READY: ${appDown} (check: not run; design system: PASS)`);
});

test("READY FOR REVIEW only when every capture and every check passed; the verdict is each check's last PASS or FAIL line", () => {
  const passing = [
    { slug: "camera", capture: { status: 0 }, check: { status: 0, output: "PASS\nnotes printed after it\n" } },
    { slug: "home", capture: { status: 0 }, check: ran(0, "PASS") },
  ];
  assert.deepEqual(snapVerdict({ results: passing, systemCheck: ran(0, "PASS") }), { ready: true, line: "READY FOR REVIEW (check: camera: PASS; home: PASS; design system: PASS)" });
  const failing = snapVerdict({ results: [{ slug: "camera", capture: { status: 0 }, check: ran(1, "FAIL (2): open 2") }] });
  assert.equal(failing.ready, false);
  assert.equal(failing.line, "NOT READY: fix the lines above and run snap again before the reviewer is told (check: FAIL (2): open 2)");
  const capture = snapVerdict({ results: [{ slug: "camera", capture: { status: 1 }, check: ran(0, "PASS") }] });
  assert.equal(capture.ready, false);
  const system = snapVerdict({ results: [{ slug: "camera", capture: { status: 0 }, check: ran(0, "PASS") }], systemCheck: ran(1, "FAIL (1): missing state 1") });
  assert.equal(system.line, "NOT READY: fix the lines above and run snap again before the reviewer is told (check: PASS; design system: FAIL (1): missing state 1)");
});

test("the hand-over link: the canvas list once the project holds more than one canvas, else its one canvas", () => {
  const link = "http://localhost:4999/design-canvas";
  assert.equal(handOverLine({ link, slugs: ["home"] }), `the canvas, the one link to hand over: ${link}/home`);
  assert.equal(handOverLine({ link: `${link}/`, slugs: ["home", "home"] }), `the canvas, the one link to hand over: ${link}/home`);
  assert.equal(handOverLine({ link, slugs: ["home", "budget", "first-run"] }), `the canvas list (3 canvases), the one link to hand over: ${link}`);
  /* A built Design System is a canvas of the list too. */
  assert.equal(handOverLine({ link, slugs: ["home"], systemBuilt: true }), `the canvas list (2 canvases), the one link to hand over: ${link}`);
  assert.equal(handOverLine({ link: null, slugs: ["home"] }), "the canvas: (serve.mjs printed no link: run it again)");
});

test("the Design System run's failures reach the judgment list: a part not shown alone, one not photographed, nothing shot, a refusal, its exit", () => {
  const output = [
    "  button states/default/hover: the part does not render alone (no provider): give it what it needs in design-canvas/project/system.tsx, or leave the set out there",
    "  dialog: not photographed (page crashed), its earlier pictures kept: run this again with --only dialog",
    "The design system declaration has problems, so nothing was shot:",
    "  sets[2]: no id",
    "system-capture: REFUSED to queue parts for review. The review file was changed outside the canvas",
    "design system: 40 set(s) in design-canvas/shots/_system/manifest.json",
  ].join("\n");
  const judged = systemJudgment({ status: 1, output });
  assert.equal(judged.length, 5, judged.join("\n"));
  assert.match(judged[0], /^a part that does not render alone: button/);
  assert.match(judged[1], /^a Design System part that was not photographed: dialog: not photographed \(page crashed\), its earlier pictures kept/);
  assert.match(judged[2], /^the Design System was not photographed: The design system declaration has problems/);
  assert.match(judged[3], /^the Design System: system-capture: REFUSED to queue parts for review/);
  assert.match(judged[4], /could not do its whole job \(exit 1\)/);
  assert.match(systemJudgment({ status: 2, output: "" })[0], /refused before it started \(exit 2\)/);
  assert.deepEqual(systemJudgment({ status: 0, output: "design system: 40 set(s), 9 left out as bigger than a panel or drawing nothing alone: a, b" }), []);
});

test("a canvas slug: lowercase letters, digits and single dashes; snap refuses any other before it touches the project", () => {
  for (const good of ["product", "media-editor", "a1"]) assert.equal(canvasSlugOk(good), true, good);
  for (const bad of ["camera--flows", "../x", "Camera", "-a", ""]) assert.equal(canvasSlugOk(bad), false, bad);
  const root = mkdtempSync(path.join(tmpdir(), "canvas-snap-"));
  made.push(root);
  spawnSync("git", ["init", "-q"], { cwd: root });
  const run = spawnSync(process.execPath, toolArgs("snap.mjs", root, ["--canvas", "camera--flows"]), { cwd: root, encoding: "utf8" });
  assert.equal(run.status, 2, `${run.stdout}${run.stderr}`);
  assert.match(run.stderr, /snap: "camera--flows" is not a canvas slug: lowercase letters, digits and single dashes/);
  assert.doesNotMatch(run.stdout, /checking the install/);
});

test("a first Cleanup audit names every other canvas whose frames record no parts, and none this run captured", () => {
  const canvasDir = mkdtempSync(path.join(tmpdir(), "canvas-snap-parts-"));
  made.push(canvasDir);
  const manifest = (slug, shots) => {
    mkdirSync(path.join(canvasDir, "shots", slug), { recursive: true });
    writeFileSync(path.join(canvasDir, "shots", slug, "manifest.json"), JSON.stringify({ shots }));
  };
  manifest("camera", [{ screenId: "a" }, { screenId: "b" }]);
  manifest("explore-menu", [{ screenId: "q-1", parts: {} }, { screenId: "q-2" }]);
  manifest("together", [{ screenId: "x", parts: { Button: 1 }, copies: {} }]);
  manifest("_system", [{ screenId: "set" }]);
  manifest("design-system", [{ screenId: "set" }]);
  assert.deepEqual(partsMissing(canvasDir, ["camera"]), [{ slug: "explore-menu", frames: 1 }]);
  assert.deepEqual(partsMissing(canvasDir, ["camera", "explore-menu"]), []);
  const [line, ...rest] = cleanupPartial(partsMissing(canvasDir, []));
  assert.equal(rest.length, 0);
  assert.match(line, /^the Cleanup tab is partial: camera \(2 frame\(s\)\), explore-menu \(1 frame\(s\)\) were photographed before the Design System existed/);
  assert.deepEqual(cleanupPartial([]), []);
});
