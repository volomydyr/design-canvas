/**
 * The installer's closing list names only what is really left for the agent, in the skill's own terms.
 *
 *   node --test tool/tests/install-closing-list.test.mjs
 *
 * A new install's list used to open with "Write design-canvas/project/flows.ts and name every canvas in its CANVASES record",
 * while the skill says every canvas starts from snap, which writes the canvas files, and the hook refuses a canvas file written by
 * hand. Now the list holds only the lines the agent adds to the app's own files, and the closing words say that snap declares
 * each canvas from the running app.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

const SKILL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const INSTALLER = path.join(SKILL, "scripts", "install-canvas.mjs");
const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
const env = (dir) => ({
  ...process.env,
  CANVAS_ANSWERS_FILE: path.join(dir, "answers.json"),
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
  XDG_CONFIG_HOME: path.join(dir, "xdg"),
});

/** A new Next project: a root layout and a next config the installer can write its build folder line into. */
function project() {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), "canvas-closing-list-")));
  made.push(dir);
  const root = path.join(dir, "app");
  const files = {
    "package.json": JSON.stringify({ scripts: { dev: "next dev -p 4610" }, dependencies: { next: "15.0.0" } }),
    "node_modules/next/package.json": JSON.stringify({ name: "next", version: "15.0.0" }),
    "next.config.mjs": "const nextConfig = {\n  reactStrictMode: true,\n};\n\nexport default nextConfig;\n",
    "app/layout.tsx": "export default function Layout({ children }) {\n  return (\n    <html>\n      <body>{children}</body>\n    </html>\n  );\n}\n",
    "app/page.tsx": "export default function Page() {\n  return null;\n}\n",
  };
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    writeFileSync(path.join(root, rel), text);
  }
  execFileSync("git", ["init", "-q"], { cwd: root, env: env(dir) });
  return { dir, root };
}

/** The numbered lines under "Still to do by the agent", or ["Nothing"] when it says nothing is left. */
function todosOf(out) {
  const lines = out.split("\n");
  const at = lines.findIndex((line) => line.startsWith("Still to do by the agent"));
  assert.ok(at >= 0, out);
  const rest = lines.slice(at + 1);
  const end = rest.findIndex((line, index) => index > 3 && (line.startsWith("Marked canvas lines") || line.startsWith("The canvas runs from the skill")));
  return rest
    .slice(0, end < 0 ? rest.length : end)
    .map((line) => line.trim())
    .filter((line) => /^\d+\. /.test(line) || line.startsWith("Nothing"));
}

test("a new install's closing list asks for no hand-written declaration, and the closing words name snap for the canvases", () => {
  const { dir, root } = project();
  const result = spawnSync(process.execPath, [INSTALLER, "--target", root], { cwd: root, env: env(dir), encoding: "utf8" });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const todos = todosOf(result.stdout);
  for (const line of todos) assert.doesNotMatch(line, /flows\.ts|CANVASES|declar/i, `the list asks for a hand-written declaration: ${line}`);
  assert.deepEqual(todos, ["Nothing: every piece is in place."], todos.join("\n"));
  assert.match(
    result.stdout,
    /No canvas is declared yet: snap declares each one from the running app, and the hook refuses a canvas file written by hand\./,
  );
  assert.doesNotMatch(result.stdout, /Write design-canvas\/project\/flows\.ts/);
});

test("once a canvas is declared, the closing words say nothing about declaring one", () => {
  const { dir, root } = project();
  assert.equal(spawnSync(process.execPath, [INSTALLER, "--target", root], { cwd: root, env: env(dir), encoding: "utf8" }).status, 0);
  /* What snap leaves: the starter's example flow replaced by a real canvas. */
  writeFileSync(
    path.join(root, "design-canvas", "project", "flows.ts"),
    'import type { CanvasRegistry } from "../core/types";\nexport const CANVASES: CanvasRegistry = {\n  home: { slug: "home", title: "Home", flows: [] },\n};\n',
  );
  const again = spawnSync(process.execPath, [INSTALLER, "--target", root], { cwd: root, env: env(dir), encoding: "utf8" });
  assert.doesNotMatch(again.stdout, /No canvas is declared yet/);
});
