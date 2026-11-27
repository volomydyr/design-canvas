/**
 * A part of the app that opens only as a full-screen dialog over another page (tool/tests/fixtures/media-editor: a video editor
 * opened from a media viewer's Edit, or straight away by the pin `?canvas=video-editor-open`), explored as its own canvas:
 *
 *   - `--start` with `--anchor`: the anchor holds while any of its matches shows, though the first one in the page is hidden (a
 *     closed menu's item); placeholders the editor covers (a row of related clips that never finishes loading under it) do not
 *     keep its state loading, and the app leaves that row out because the explorer marks the page as the capture does; the
 *     editor, a dialog with no aria-modal over the modal viewer, is the surface its presses are taken from
 *   - `--routes` with a query: the pinned page keeps its query in every frame, and the same path with and without it is two pages
 *
 * Builds the fixture with the Next of CANVAS_TEST_PROJECT:
 *
 *   CANVAS_TEST_PROJECT=/path/to/project node --test tool/tests/explore-dialog-only.test.mjs
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";

import { portFree } from "../server/app.mjs";
import { NO_SKILL_DEPS, toolArgs } from "./skill-tools.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PROJECT = process.env.CANVAS_TEST_PROJECT;
const ready = PROJECT && !NO_SKILL_DEPS && existsSync(path.join(PROJECT, "node_modules", "next"));
const skip = ready ? { timeout: 900_000 } : { skip: "set CANVAS_TEST_PROJECT to a project that has next, playwright and esbuild to run this test" };

const run = (command, args, options = {}) =>
  new Promise((resolve) => {
    let output = "";
    const child = spawn(command, args, { ...options, stdio: ["ignore", "pipe", "pipe"] });
    child.stdout.on("data", (chunk) => (output += chunk));
    child.stderr.on("data", (chunk) => (output += chunk));
    child.on("close", (code) => resolve({ code, output }));
  });

let app = null;
let base = null;
let built = null;
const made = [];
before(async () => {
  if (!ready) return;
  built = mkdtempSync(path.join(tmpdir(), "media-editor-"));
  made.push(built);
  cpSync(path.join(HERE, "fixtures", "media-editor"), built, { recursive: true });
  symlinkSync(path.join(PROJECT, "node_modules"), path.join(built, "node_modules"));
  const next = path.join(built, "node_modules", ".bin", "next");
  const build = await run(next, ["build"], { cwd: built, env: { ...process.env, NEXT_TELEMETRY_DISABLED: "1" } });
  assert.equal(build.code, 0, build.output);
  let port = 3480;
  while (!(await portFree(port))) port += 1;
  app = spawn(next, ["start", "-p", String(port)], { cwd: built, stdio: "ignore", env: { ...process.env, NEXT_TELEMETRY_DISABLED: "1" } });
  base = `http://localhost:${port}`;
  for (let at = 0; at < 300; at += 1) {
    const up = await fetch(`${base}/media`, { signal: AbortSignal.timeout(500) }).then((one) => one.ok, () => false);
    if (up) break;
    await new Promise((done) => setTimeout(done, 100));
  }
});
after(() => {
  app?.kill("SIGTERM");
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

/** Explores the built fixture as its own canvas; resolves to `{ code, output, screens }`. */
async function explore(args) {
  const root = mkdtempSync(path.join(tmpdir(), "media-editor-explore-"));
  made.push(root);
  cpSync(path.join(HERE, "fixtures", "media-editor"), root, { recursive: true });
  symlinkSync(path.join(PROJECT, "node_modules"), path.join(root, "node_modules"));
  mkdirSync(path.join(root, "design-canvas"), { recursive: true });
  writeFileSync(path.join(root, "design-canvas", "settings.json"), JSON.stringify({ appUrl: base, pictureScale: 1 }));
  const explored = await run(process.execPath, toolArgs("explore.mjs", root, ["--canvas", "editor", "--url", base, "--no-tablet", "--no-phone", ...args]), { cwd: root });
  const file = path.join(root, "design-canvas", "generated", "editor.json");
  const screens = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")).flows.flatMap((flow) => flow.screens) : [];
  return { ...explored, screens };
}
const pressed = (screen) => (screen.steps ?? []).map((step) => Object.values(step).find((value) => typeof value === "string"));
const summary = (screens) => JSON.stringify(screens.map((one) => [one.route, pressed(one).join(" > ")]));

test("an editor opened by --start over a modal viewer is explored as its own surface: its tools pressed, the page under it never", skip, async () => {
  const start = JSON.stringify([{ click: "Open Morning Walk" }, { click: "Edit" }]);
  const { code, output, screens } = await explore(["--routes", "/media", "--start", start, "--anchor", "Edit Video"]);
  assert.equal(code, 0, output);
  assert.doesNotMatch(output, /leave it loading/, "the related clips under the editor do not keep it loading");
  const last = screens.map((one) => pressed(one).at(-1));
  for (const tool of ["Trim", "Crop", "Filters", "Text", "Reset all"]) assert.ok(last.includes(tool), `the editor's ${tool} is pressed: ${summary(screens)}`);
  for (const host of ["More actions", "Close", "Open Studio Tour"]) assert.ok(!last.includes(host), `nothing of the page under it (${host}): ${summary(screens)}`);
  for (const one of screens) assert.deepEqual(pressed(one).slice(0, 2), ["Open Morning Walk", "Edit"], `every state starts in the editor: ${summary(screens)}`);
});

test("a route named with its query keeps it: the pinned editor is its own page, beside the same path without the query", skip, async () => {
  const pinned = await explore(["--routes", "/media?canvas=video-editor-open", "--anchor", "Edit Video"]);
  assert.equal(pinned.code, 0, pinned.output);
  assert.deepEqual([...new Set(pinned.screens.map((one) => one.route))], ["/media?canvas=video-editor-open"], summary(pinned.screens));
  assert.ok(pinned.screens.some((one) => pressed(one).at(-1) === "Trim"), `the editor's tools: ${summary(pinned.screens)}`);
  const both = await explore(["--routes", "/media,/media?canvas=video-editor-open", "--depth", "1"]);
  assert.equal(both.code, 0, both.output);
  const roots = both.screens.filter((one) => pressed(one).length === 0).map((one) => one.route).sort();
  assert.deepEqual(roots, ["/media", "/media?canvas=video-editor-open"], `two pages: ${summary(both.screens)}`);
});
