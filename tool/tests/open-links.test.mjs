/**
 * Tests for where a frame's Open lands, as the preflight and the oracle judge it from the declaration: a link written by hand
 * (`opens`) fails on every frame, and a pressed or answered frame whose Open would land on its bare route fails wherever nothing
 * replays it (`handWrittenOpens` and `bareOpens` in preflight-rules.mjs, the first also through `lintAll`).
 *
 *   node --test tool/tests/open-links.test.mjs
 *
 * No browser and no app; the last test runs the real preflight, with the skill's own esbuild.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { bareOpens, handWrittenOpens, lintAll } from "../preflight-rules.mjs";
import { NO_SKILL_DEPS, toolArgs } from "./skill-tools.mjs";

const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

/* A frame in the served shape: its route, the address it is captured at, and whatever else it declares. */
const frame = (id, route, extra = {}) => ({ id, label: id, note: id, flowId: "camera", view: "flow", route, url: route, kind: "Pages", ...extra });

test("a link written by hand fails on any frame, whatever it names, and says how Open is reached instead", () => {
  const screens = [
    frame("camera", "/camera"),
    frame("camera-dark", "/camera", { opens: "http://localhost:3000/camera" }),
    frame("light-menu", "/camera", { steps: [{ click: "Light" }], opens: "/camera?light=open" }),
    frame("editor-adjust", "/media", { view: "exploration", opens: "http://localhost:3000/media" }),
    frame("pinned", "/camera", { state: "dark" }),
  ];
  const problems = handWrittenOpens(screens);
  assert.equal(problems.length, 3);
  assert.match(problems[0], /^camera-dark: its Open link is written by hand \(opens: "http:\/\/localhost:3000\/camera"\)/);
  assert.match(problems[0], /reach this state that way, and delete opens$/);
  assert.match(problems[1], /^light-menu: /);
  assert.match(problems[2], /^editor-adjust: its Open link is written by hand .*reach this state that way, and delete opens$/);
});

test("an empty link is still a link written by hand; a frame with none passes", () => {
  assert.equal(handWrittenOpens([frame("a", "/a", { opens: "" })]).length, 1);
  assert.deepEqual(handWrittenOpens([frame("a", "/a"), frame("b", "/b", { opens: null })]), []);
  assert.deepEqual(handWrittenOpens(undefined), []);
});

test("the preflight and the oracle refuse a hand-written link through the one static check (lintAll), as a declaration failure", () => {
  const decl = { screens: [frame("camera", "/camera"), frame("camera-dark", "/camera?hint=dark", { opens: "/camera" })], groups: [{ id: "camera", edges: [] }], explorations: [], kinds: [{ id: "Pages", whatBelongs: "Pages" }] };
  const { declaration } = lintAll(decl);
  assert.equal(declaration.filter((line) => line.includes("written by hand")).length, 1);
  assert.match(declaration.find((line) => line.includes("written by hand")), /^camera-dark: /);
});

test("a pressed or answered frame lands short of its picture where nothing replays it (on its bare route, or on its pin before its presses), and each such frame fails", () => {
  const screens = [
    frame("camera", "/camera"),
    frame("light-menu", "/camera", { steps: [{ click: "Light" }] }),
    frame("camera-loading", "/camera", { network: [{ hold: "Presets" }] }),
    frame("settings-failed", "/camera", { steps: [{ click: "Settings" }], network: [{ fail: "Settings" }] }),
    frame("camera-dark", "/camera", { state: "dark", steps: [{ click: "Light" }] }),
    frame("old-editor", "/media", { frozen: true, steps: [{ click: "Edit" }] }),
    frame("by-hand", "/camera", { steps: [{ click: "Light" }], opens: "/camera" }),
  ];
  const problems = bareOpens(screens, { replays: false });
  assert.deepEqual(problems.map((line) => line.split(":")[0]), ["light-menu", "camera-loading", "settings-failed", "camera-dark"]);
  assert.match(problems[0], /lands on the bare route \/camera while the picture shows a state reached by steps, and nothing replays them here/);
  assert.match(problems[1], /reached by network rules,/);
  assert.match(problems[2], /reached by steps and network rules,/);
  assert.match(problems[3], /lands on the pinned state "dark" of \/camera without its presses while the picture shows the page after them, and nothing replays them here/);
});

test("through the canvas server Open replays the frame, so no frame lands on its bare route", () => {
  const screens = [frame("light-menu", "/camera", { steps: [{ click: "Light" }] }), frame("camera-loading", "/camera", { network: [{ hold: "Presets" }] })];
  assert.deepEqual(bareOpens(screens, { replays: true }), []);
});

test("a frame at its route's default state and an explanation never land on a bare route that lies", () => {
  const screens = [
    frame("camera", "/camera"),
    { id: "outside", label: "Outside", note: "Outside", explain: "An email" },
  ];
  assert.deepEqual(bareOpens(screens, { replays: false }), []);
});

test("the real preflight fails a declaration whose frame writes its Open link by hand, and names the frame", { skip: NO_SKILL_DEPS }, () => {
  const root = mkdtempSync(path.join(tmpdir(), "canvas-open-links-"));
  made.push(root);
  mkdirSync(path.join(root, "design-canvas", "project"), { recursive: true });
  writeFileSync(
    path.join(root, "design-canvas", "project", "flows.ts"),
    `import type { CanvasDeclaration } from "../core/types";
export const CAMERA: CanvasDeclaration = {
  title: "Camera", note: "The camera", viewport: { w: 1440, h: 900 }, frameScale: 0.8,
  kinds: [{ id: "Pages", whatBelongs: "Whole pages" }],
  flows: [{ id: "shoot", title: "Shoot", note: "Taking a picture", edges: [], screens: [
    { id: "camera", label: "Camera", note: "The camera", route: "/camera", kind: "Pages" },
    { id: "camera-light", label: "Light Menu", note: "The light menu", route: "/camera", kind: "Pages", steps: [{ click: "Light" }], opens: "http://localhost:3000/camera" },
  ] }],
};
`,
  );
  const run = spawnSync(process.execPath, toolArgs("preflight.mjs", root, ["--canvas", "camera"]), { cwd: root, encoding: "utf8", timeout: 60_000 });
  const out = `${run.stdout}${run.stderr}`;
  assert.equal(run.status, 1, out);
  assert.match(out, /camera-light: its Open link is written by hand \(opens: "http:\/\/localhost:3000\/camera"\)/);
  assert.match(out, /PREFLIGHT FAIL \(1\): declaration 1/);
});
