/**
 * Tests for `recapture.mjs`: which frames an edit puts out of date, and the command that recaptures them.
 *
 *   node --test tool/tests/recapture.test.mjs
 *
 * The stamps in these fixtures are built the way `capture.mjs` builds them (the import closure from `closure.mjs`, each file
 * hashed to 16 hex characters), so the tests hold the mapping to what a real manifest records.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

import { filesReachedFrom } from "../closure.mjs";
import { declStamp, fileStamp, holderRunning, lanesFor, staleFrames, takeLock } from "../recapture.mjs";
import { scratchSkill } from "./skill-tools.mjs";

const TOOL = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

function project(files) {
  const root = mkdtempSync(path.join(tmpdir(), "canvas-recapture-test-"));
  made.push(root);
  for (const [rel, text] of Object.entries(files)) write(root, rel, text);
  return root;
}
function write(root, rel, text) {
  const at = path.join(root, rel);
  mkdirSync(path.dirname(at), { recursive: true });
  writeFileSync(at, text);
}

/** A shot as the capture writes it: the stamp lists every file the frame's source reaches, with its hash at capture time. */
const shotOf = (root, screenId, source) => ({
  screenId,
  stamp: { decl: "d", sources: Object.fromEntries(filesReachedFrom(source, root).map((rel) => [rel, fileStamp(root, rel)])) },
});

const APP = {
  "components/button.tsx": "export const Button = () => null;\n",
  "components/badge.tsx": "export const Badge = () => null;\n",
  "app/home/page.tsx": 'import { Button } from "@/components/button";\nexport default () => null;\n',
  "app/tasks/page.tsx": 'import { Button } from "../../components/button";\nimport { Badge } from "@/components/badge";\nexport default () => null;\n',
  "app/settings/page.tsx": 'import { Badge } from "@/components/badge";\nexport default () => null;\n',
  "app/about/page.tsx": "export default () => null;\n",
};
const SOURCES = {
  home: ["app/home/page.tsx"],
  tasks: ["app/tasks/page.tsx"],
  settings: ["app/settings/page.tsx"],
  about: ["app/about/page.tsx"],
};
function captured() {
  const root = project(APP);
  const shots = Object.entries(SOURCES).map(([id, source]) => shotOf(root, id, source));
  const frames = Object.keys(SOURCES).map((id) => ({ id }));
  return { root, shots, frames, hashOf: (rel) => fileStamp(root, rel) };
}

test("nothing edited: no frame is out of date", () => {
  const { shots, frames, hashOf } = captured();
  assert.deepEqual(staleFrames({ frames, shots, hashOf }), { stale: [], edited: [] });
});

test("an edited shared component puts exactly the frames that import it out of date, directly or through another file", () => {
  const { root, shots, frames, hashOf } = captured();
  write(root, "components/button.tsx", "export const Button = () => 'changed';\n");
  const { stale, edited } = staleFrames({ frames, shots, hashOf });
  assert.deepEqual(stale.map((one) => one.id), ["home", "tasks"]);
  assert.deepEqual(stale[0], { id: "home", files: ["components/button.tsx"], why: "edited" });
  assert.deepEqual(edited, ["components/button.tsx"]);
});

test("two edits: each frame lists the files of its own that changed", () => {
  const { root, shots, frames, hashOf } = captured();
  write(root, "components/button.tsx", "export const Button = () => 1;\n");
  write(root, "components/badge.tsx", "export const Badge = () => 2;\n");
  const { stale } = staleFrames({ frames, shots, hashOf });
  assert.deepEqual(
    stale.map((one) => [one.id, one.files]),
    [
      ["home", ["components/button.tsx"]],
      ["tasks", ["components/badge.tsx", "components/button.tsx"]],
      ["settings", ["components/badge.tsx"]],
    ],
  );
});

test("a file saved with the same bytes changes nothing, and a deleted file counts as an edit", () => {
  const { root, shots, frames, hashOf } = captured();
  write(root, "components/button.tsx", APP["components/button.tsx"]);
  assert.deepEqual(staleFrames({ frames, shots, hashOf }).stale, []);
  rmSync(path.join(root, "components/badge.tsx"));
  assert.deepEqual(staleFrames({ frames, shots, hashOf }).stale.map((one) => one.id), ["tasks", "settings"]);
});

test("a new import is seen, because adding it edits a file already in the closure", () => {
  const { root, shots, frames, hashOf } = captured();
  write(root, "app/about/page.tsx", 'import { Badge } from "@/components/badge";\nexport default () => null;\n');
  assert.deepEqual(staleFrames({ frames, shots, hashOf }).stale.map((one) => one.id), ["about"]);
});

test("a frame with no picture is listed; frozen, explanation and unstamped frames and wireframe keys are left alone", () => {
  const { root, shots, hashOf } = captured();
  write(root, "components/button.tsx", "export const Button = () => 3;\n");
  const frames = [
    { id: "home", frozen: true },
    { id: "tasks" },
    { id: "brand-new" },
    { id: "why", explain: true },
    { id: "old" },
    { id: "sketch" },
  ];
  const all = [
    ...shots,
    { screenId: "old" },
    { screenId: "sketch", stamp: { decl: "d", sources: { "wireframe:http://localhost:1/a.html": "abc" } } },
  ];
  assert.deepEqual(
    staleFrames({ frames, shots: all, hashOf }).stale.map((one) => [one.id, one.why]),
    [
      ["tasks", "edited"],
      ["brand-new", "no picture"],
    ],
  );
});

test("each file is hashed once, however many frames list it", () => {
  const { shots, frames, root } = captured();
  const counts = new Map();
  staleFrames({
    frames,
    shots,
    hashOf: (rel) => {
      counts.set(rel, (counts.get(rel) ?? 0) + 1);
      return fileStamp(root, rel);
    },
  });
  assert.ok([...counts.values()].every((count) => count === 1), JSON.stringify([...counts]));
});

test("a frame whose own declaration changed is out of date, and only that frame", () => {
  const { shots, frames, hashOf } = captured();
  const declOf = (frame) => (frame.id === "tasks" ? "changed" : "d");
  assert.deepEqual(staleFrames({ frames, shots, hashOf, declOf }).stale, [{ id: "tasks", files: [], why: "declaration" }]);
  assert.deepEqual(staleFrames({ frames, shots, hashOf }).stale, [], "with no declOf, the declaration is not compared");
});

test("declStamp leaves out the words on a tile and the canvas's write policy, and sees what changes the page", () => {
  const screen = { id: "a", url: "/a", label: "A", note: "One", expect: ["A"] };
  const same = declStamp(screen, { network: [{ writes: "abort" }] });
  assert.equal(declStamp({ ...screen, label: "Renamed", note: "Other", kind: "K" }, {}), same);
  assert.equal(declStamp({ ...screen, device: "desktop", expectMissing: [], steps: [] }, {}), same, "defaults stamp as absent");
  assert.notEqual(declStamp({ ...screen, expect: ["B"] }, {}), same);
  assert.notEqual(declStamp(screen, { network: [{ hold: "Q" }] }), same, "a canvas-wide rule changes what the page shows");
});

/* ------------------------------------------------------------------ lanes */

test("a large set runs fewer lanes unless CANVAS_LANES says", () => {
  assert.equal(lanesFor(10, {}), undefined);
  assert.equal(lanesFor(11, {}), 2);
  assert.equal(lanesFor(40, { CANVAS_LANES: "6" }), undefined);
});

/* ------------------------------------------------------------------ the command */

/**
 * A project with a canvas folder and no declaration, and a scratch copy of the skill its tools run from (`tools`), so a test can
 * put a stand-in capture there. `args(...)` is a tool's argument list with the project named.
 */
function canvasFolder() {
  const root = project({ "package.json": "{}\n" });
  const dir = path.join(root, "design-canvas");
  mkdirSync(dir, { recursive: true });
  const holder = mkdtempSync(path.join(tmpdir(), "canvas-recapture-skill-"));
  made.push(holder);
  const tools = scratchSkill(holder);
  return { root, dir, tools, real: realpathSync(root), args: (...rest) => [path.join(tools, "recapture.mjs"), ...rest, "--project", root] };
}

test("the plain command says another recapture is going and stops, instead of capturing beside it", () => {
  const { dir, args } = canvasFolder();
  mkdirSync(path.join(dir, "rounds"), { recursive: true });
  writeFileSync(path.join(dir, "rounds", "recapture.lock"), JSON.stringify({ pid: process.pid }));
  const run = spawnSync(process.execPath, args(), { encoding: "utf8" });
  assert.equal(run.status, 1);
  assert.match(run.stderr, /another recapture is capturing right now/);
});

const PROJECT = process.env.CANVAS_TEST_PROJECT;
test("an edit to one canvas's declaration file puts only that canvas's changed frame out of date", PROJECT ? {} : { skip: "set CANVAS_TEST_PROJECT to a project that has esbuild" }, async () => {
  const { root, dir, tools, real, args } = canvasFolder();
  symlinkSync(path.join(PROJECT, "node_modules"), path.join(root, "node_modules"));
  const canvas = (prefix, expect) => ({ title: prefix, viewport: { w: 800, h: 600 }, flows: [{ id: "f", title: "F", screens: [{ id: `${prefix}-home`, label: "Home", route: "/", expect: [expect] }, { id: `${prefix}-list`, label: "List", route: "/list" }] }] });
  const writeCanvas = (slug, value) => write(root, `design-canvas/project/canvases/${slug}.ts`, `export const ${slug.toUpperCase()} = ${JSON.stringify(value)};\n`);
  writeCanvas("one", canvas("one", "Welcome"));
  writeCanvas("two", canvas("two", "Welcome"));
  write(root, "design-canvas/project/flows.ts", 'import { ONE } from "./canvases/one";\nimport { TWO } from "./canvases/two";\nexport const CANVASES = { one: ONE, two: TWO };\n');
  /* Each canvas's manifest stamped the way the capture stamps it: the served shape, through declStamp. */
  const { project: served } = await import(path.join(tools, "dump-screens.mjs"));
  const { declarationFor, loadDeclarations } = await import(path.join(tools, "declarations.mjs"));
  const loaded = await loadDeclarations(dir);
  for (const slug of ["one", "two"]) {
    const declaration = served(declarationFor(loaded, slug).declaration);
    const shots = declaration.screens.map((screen) => ({ screenId: screen.id, stamp: { decl: declStamp(screen, declaration), sources: {} } }));
    write(root, `design-canvas/shots/${slug}/manifest.json`, JSON.stringify({ shots }));
  }
  const plan = () => spawnSync(process.execPath, args("--plan"), { cwd: root, encoding: "utf8" });
  assert.deepEqual(plan().stdout.trim().split("\n"), ["one: up to date", "two: up to date"], plan().stderr);
  writeCanvas("two", canvas("two", "Hello"));
  assert.deepEqual(plan().stdout.trim().split("\n"), ["one: up to date", "two: 1 frame(s) out of date: two-home (its declaration)"]);
  /* A label is no part of the picture; a frame that left the declaration is. */
  writeCanvas("one", { ...canvas("one", "Welcome"), flows: [{ id: "f", title: "F", screens: [{ id: "one-home", label: "Start", route: "/", expect: ["Welcome"] }] }] });
  assert.equal(plan().stdout.trim().split("\n")[0], "one: 1 picture(s) of frames the declaration no longer has: one-list");
});

test("a lock whose pid now belongs to another process is taken over; one its writer still holds is not", () => {
  const dir = project({});
  const file = path.join(dir, "rounds", "capture.lock");
  /* Written long before the live process with that pid started: the pid was reused. */
  write(dir, "rounds/capture.lock", JSON.stringify({ pid: process.pid, at: "2000-01-01T00:00:00.000Z" }));
  assert.equal(holderRunning(JSON.parse(readFileSync(file, "utf8"))), false);
  assert.equal(takeLock(file), true);
  assert.equal(JSON.parse(readFileSync(file, "utf8")).pid, process.pid);
  /* Written by this process, which is running: held. */
  assert.equal(holderRunning(JSON.parse(readFileSync(file, "utf8"))), true);
  assert.equal(takeLock(file), false);
});
