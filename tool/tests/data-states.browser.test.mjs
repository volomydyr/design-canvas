/**
 * The explorer's own data states on a real page, through the real capture and the real check (`capture.mjs`, `check-canvas.mjs`,
 * `data-states.mjs`) against the fixture app and the skill's canvas server:
 *
 *   - a failed read the page shows nothing of (the picture is the page at rest) is dropped from the canvas with one note, and a
 *     loading state whose words never show is dropped too: the capture and the check both pass, READY
 *   - an empty state that really shows ("No tasks yet") is kept, photographed and checked
 *   - a frame written by hand that does not show its words is still a failure of the capture and of the check
 *
 * The browser parts need the skill's own node_modules (`npm install` at the skill root); without them they are skipped by name.
 *
 *   DESIGN_REF_PORT=<free port> node --test tool/tests/data-states.browser.test.mjs
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { readRun } from "../capture-gates.mjs";
import { readDropped } from "../data-states.mjs";
import { NO_SKILL_DEPS, stopCanvasServer, toolArgs, TOOL } from "./skill-tools.mjs";

const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

function run(root, script, args) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, toolArgs(script, root, args), { cwd: root });
    let out = "";
    child.stdout.on("data", (chunk) => (out += chunk));
    child.stderr.on("data", (chunk) => (out += chunk));
    child.on("close", (code) => resolve({ code, out }));
  });
}

const frame = (id, route, extra = {}) => ({ id, label: id.split("-").map((word) => `${word[0].toUpperCase()}${word.slice(1)}`).join(" "), note: `The page at ${route}`, route, kind: "Fixture", steps: [], oneViewport: true, ...extra });
const NOTES = { loading: "While its data is still loading", empty: "When its data comes back with nothing in it", failed: "When its data fails to load" };
const dataFrame = (id, route, word, rule, extra = {}) => frame(id, route, { note: NOTES[word], dataState: word, network: [rule], ...extra });

/** The explorer's output for the canvas, as explore.mjs writes it. */
const EXPLORED = {
  generatedAt: "2026-12-01T00:00:00.000Z",
  appUrl: null,
  pages: ["/report", "/tasks"],
  kinds: [{ id: "Fixture", whatBelongs: "The fixture's pages" }],
  flows: [
    {
      id: "page-report",
      title: "Report",
      note: "What /report shows",
      screens: [
        frame("report", "/report", { expect: ["Weekly Report"] }),
        dataFrame("report-failed-api-rest-trips", "/report", "failed", { fail: "/api/rest/trips" }, { expect: ["Weekly Report"] }),
      ],
      edges: [{ from: "report", to: "report-failed-api-rest-trips", label: "When Data Fails" }],
    },
    {
      id: "page-tasks",
      title: "Tasks",
      note: "What /tasks shows",
      screens: [
        frame("tasks", "/tasks", { expect: ["Task 1"] }),
        dataFrame("tasks-empty-tasklist", "/tasks", "empty", { answer: "TaskList", data: { taskList: { data: [], totalRecords: 0 } } }, { expect: ["No tasks yet"], expectMissing: ["Task 1"] }),
        dataFrame("tasks-loading-tasklist", "/tasks", "loading", { hold: "TaskList" }, { expect: ["Select website"] }),
      ],
      edges: [
        { from: "tasks", to: "tasks-empty-tasklist", label: "When Data Is Empty" },
        { from: "tasks", to: "tasks-loading-tasklist", label: "When Data Is Loading" },
      ],
    },
  ],
};

/** A frame written by hand, with the explorer's note and a rule, whose words the page never shows. */
const HAND = { id: "hand", title: "By hand", note: "A frame written by hand", screens: [frame("plain-offline", "/plain", { note: NOTES.failed, network: [{ fail: "/api/rest/trips" }], expect: ["Not on this page"] })], edges: [] };

function project(url, { hand }) {
  const root = mkdtempSync(path.join(tmpdir(), "canvas-data-states-"));
  made.push(root);
  const canvas = path.join(root, "design-canvas");
  mkdirSync(path.join(canvas, "project"), { recursive: true });
  mkdirSync(path.join(canvas, "generated"), { recursive: true });
  writeFileSync(path.join(canvas, "settings.json"), JSON.stringify({ appUrl: url }));
  writeFileSync(path.join(canvas, "generated", "fx.json"), JSON.stringify({ ...EXPLORED, appUrl: url }, null, 2));
  writeFileSync(
    path.join(canvas, "project", "flows.ts"),
    `import explored from "../generated/fx.json";\n` +
      `export const CANVASES = { fx: { title: "Fixture", note: "The fixture canvas.", viewport: { w: 1440, h: 900 }, frameScale: 0.8, kinds: explored.kinds, ` +
      `flows: [...(explored.flows as any[])${hand ? `, ${JSON.stringify(HAND)}` : ""}] } };\n`,
  );
  return { root, canvas };
}

async function fixtureApp() {
  const app = spawn(process.execPath, [path.join(TOOL, "tests", "fixture-app.mjs"), "0"], { stdio: ["ignore", "pipe", "inherit"] });
  const port = await new Promise((resolve, reject) => {
    app.on("exit", () => reject(new Error("the fixture app ended before it was listening")));
    app.stdout.on("data", (chunk) => {
      const found = /fixture listening (\d+)/.exec(String(chunk));
      if (found) resolve(Number(found[1]));
    });
  });
  return { app, url: `http://127.0.0.1:${port}` };
}

const idsOf = (file) => JSON.parse(readFileSync(file, "utf8")).flows.flatMap((flow) => flow.screens.map((one) => one.id));

test("data states that show nothing of their own are dropped with a note and the canvas is READY; one that shows is kept", { skip: NO_SKILL_DEPS, timeout: 600_000 }, async () => {
  const { app, url } = await fixtureApp();
  const { root, canvas } = project(url, { hand: false });
  try {
    const captured = await run(root, "capture.mjs", ["--canvas", "fx", "--url", url, "--no-login-check", "--all", "--no-warm"]);
    assert.equal(captured.code, 0, captured.out);
    assert.match(captured.out, /2 data state\(s\) the explorer made show nothing of their own and were dropped from the canvas/);
    assert.match(
      captured.out,
      /report-failed-api-rest-trips dropped, a data state the explorer made: the page shows the same when its data fails to load as at rest \(report\), so its failed state is the page itself; it is not made again while the page's files stay as they are/,
    );
    assert.match(captured.out, /tasks-loading-tasklist dropped, a data state the explorer made: the page does not show the words the explorer read while its data is loading \("Select website" never showed\)/);
    assert.ok(!/PROBLEM\(S\)/.test(captured.out), captured.out);

    /* Out of the canvas: the explorer's output, the pictures and the record of failed captures no longer hold them. */
    const generated = path.join(canvas, "generated", "fx.json");
    assert.deepEqual(idsOf(generated), ["report", "tasks", "tasks-empty-tasklist"]);
    const manifest = JSON.parse(readFileSync(path.join(canvas, "shots", "fx", "manifest.json"), "utf8"));
    assert.deepEqual(manifest.shots.map((one) => one.screenId).sort(), ["report", "tasks", "tasks-empty-tasklist"]);
    assert.ok(!existsSync(path.join(canvas, "shots", "fx", "report-failed-api-rest-trips.webp")));
    assert.ok(manifest.shots.find((one) => one.screenId === "tasks-empty-tasklist").claims.every((one) => one.met), "the empty state that shows is photographed with its words");
    assert.deepEqual(readRun(canvas, "fx").failed, []);
    assert.deepEqual(readDropped(canvas, "fx").map((one) => [one.id, one.rule, one.word]).sort(), [
      ["report-failed-api-rest-trips", "fail /api/rest/trips", "failed"],
      ["tasks-loading-tasklist", "hold TaskList", "loading"],
    ]);

    const checked = await run(root, "check-canvas.mjs", ["--canvas", "fx", "--url", url, "--live-all"]);
    assert.equal(checked.code, 0, checked.out);
    assert.equal(checked.out.trim().split("\n").at(-1), "PASS");
    assert.match(checked.out, /3 frame\(s\) checked on fx/);
  } finally {
    stopCanvasServer(root);
    app.kill("SIGTERM");
  }
});

test("a frame written by hand that does not show its words still fails the capture and the check", { skip: NO_SKILL_DEPS, timeout: 600_000 }, async () => {
  const { app, url } = await fixtureApp();
  const { root, canvas } = project(url, { hand: true });
  try {
    const captured = await run(root, "capture.mjs", ["--canvas", "fx", "--url", url, "--no-login-check", "--all", "--no-warm"]);
    assert.equal(captured.code, 1, captured.out);
    assert.match(captured.out, /plain-offline: .*does not have "Not on this page"/);
    assert.ok(!/plain-offline dropped/.test(captured.out), "a frame written by hand is never dropped");
    assert.deepEqual(readRun(canvas, "fx").failed, ["plain-offline"]);

    const checked = await run(root, "check-canvas.mjs", ["--canvas", "fx", "--url", url, "--live-all"]);
    assert.equal(checked.code, 1, checked.out);
    assert.match(checked.out, /plain-offline/);
    assert.match(checked.out.trim().split("\n").at(-1), /^FAIL \(\d+\): .*failed frame/);
    assert.ok(!/plain-offline dropped/.test(checked.out));
  } finally {
    stopCanvasServer(root);
    app.kill("SIGTERM");
  }
});
