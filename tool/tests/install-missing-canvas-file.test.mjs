/**
 * A canvas line in an app file that imports a canvas file which is not there: the installer writes the file back when the skill
 * writes it, and names the line when it does not, and the install check fails on both.
 *
 *   node --test tool/tests/install-missing-canvas-file.test.mjs
 *
 * The case: an exploration left `import { CanvasSlot } from "../../../../design-canvas/project/canvas-slot"; // design-canvas:local`
 * in a page of a Next app, then the project's design-canvas/ folder was removed. The next install recreated the starters and said
 * every piece was in place, while the slot was missing and every page of the app failed to compile.
 *
 * Throwaway projects in a temp folder, the machine's global git config kept out.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

const SKILL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const INSTALLER = path.join(SKILL, "scripts", "install-canvas.mjs");
const CHECKER = path.join(SKILL, "scripts", "check-install.mjs");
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

const PAGE = "src/app/(main)/websites/WebsitesPage.tsx";

/** A Next project that keeps its App Router in src/app, with a page that holds a canvas line importing `spec`. */
function project(spec) {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), "canvas-missing-file-")));
  made.push(dir);
  const root = path.join(dir, "app");
  const files = {
    "package.json": JSON.stringify({ scripts: { dev: "next dev -p 4611" }, dependencies: { next: "15.0.0" } }),
    "node_modules/next/package.json": JSON.stringify({ name: "next", version: "15.0.0" }),
    "next.config.mjs": "const nextConfig = {\n  reactStrictMode: true,\n};\n\nexport default nextConfig;\n",
    "src/app/layout.tsx": "export default function Layout({ children }) {\n  return (\n    <html>\n      <body>{children}</body>\n    </html>\n  );\n}\n",
    "src/app/page.tsx": "export default function Page() {\n  return null;\n}\n",
    [PAGE]: "export function WebsitesPage() {\n  return <div>Websites</div>;\n}\n",
  };
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    writeFileSync(path.join(root, rel), text);
  }
  const git = (...args) => execFileSync("git", ["-c", "user.name=test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", ...args], { cwd: root, env: env(dir), stdio: "pipe" });
  git("init", "-q");
  git("add", "-A");
  git("commit", "-qm", "start");
  const run = (file) => {
    const done = spawnSync(process.execPath, [file, "--target", root], { cwd: root, env: env(dir), encoding: "utf8" });
    return { status: done.status, out: `${done.stdout}${done.stderr}` };
  };
  /* The first install, then the canvas line an exploration added, then the canvas folder removed. */
  assert.equal(run(INSTALLER).status, 0);
  writeFileSync(
    path.join(root, PAGE),
    `import { CanvasSlot } from "${spec}"; // design-canvas:local\nexport function WebsitesPage() {\n  return <div>Websites</div>;\n}\n`,
  );
  return { root, install: () => run(INSTALLER), check: () => run(CHECKER) };
}

/** The numbered lines under "Still to do by the agent", or ["Nothing..."] when it says nothing is left. */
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

/** The lines of the check's FAILURE(S) block. */
const failuresOf = (out) => {
  const lines = out.split("\n");
  const at = lines.findIndex((line) => /FAILURE\(S\):$/.test(line));
  return at < 0 ? [] : lines.slice(at + 1).filter((line) => line.startsWith("  - ")).map((line) => line.slice(4));
};

test("a canvas line importing the slot of a removed canvas folder: the check names it, and the install writes the slot back", () => {
  const { root, install, check } = project("../../../../design-canvas/project/canvas-slot");
  rmSync(path.join(root, "design-canvas", "project", "canvas-slot.tsx"), { force: true });

  /* With the folder still there, the check fails on the missing slot first, so a round installs before it builds anything. */
  const before = check();
  assert.notEqual(before.status, 0);
  assert.ok(
    failuresOf(before.out).includes(`design-canvas/project/canvas-slot.tsx is missing and ${PAGE}:1 imports it, so the app cannot compile that file: run install-canvas.mjs, which writes it back`),
    before.out,
  );

  rmSync(path.join(root, "design-canvas"), { recursive: true, force: true });
  const result = install();
  assert.equal(result.status, 0, result.out);
  const slot = path.join(root, "design-canvas", "project", "canvas-slot.tsx");
  assert.ok(existsSync(slot), "the slot is written back");
  assert.equal(readFileSync(slot, "utf8"), readFileSync(path.join(SKILL, "stubs", "project-canvas-slot.tsx"), "utf8"));
  /* The slot imports the option registry, which is written with it, and the states starter, which the install writes anyway. */
  assert.ok(existsSync(path.join(root, "design-canvas", "generated", "explore.tsx")), "the registry the slot imports is written too");
  assert.ok(existsSync(path.join(root, "design-canvas", "project", "states.ts")));
  assert.match(result.out, new RegExp(`wrote  design-canvas/project/canvas-slot\\.tsx \\(written back: it was missing and ${PAGE.replace(/[()]/g, "\\$&")}:1 imports it\\)`));
  assert.match(result.out, /wrote  design-canvas\/generated\/explore\.tsx \(written back: it was missing and design-canvas\/project\/canvas-slot\.tsx imports it\)/);
  assert.deepEqual(todosOf(result.out), ["Nothing: every piece is in place."]);

  /* Afterwards the check has nothing to say about it. */
  assert.doesNotMatch(check().out, /imports it|canvas line \(design-canvas:local\) that imports/);

  /* A second install writes nothing back. */
  assert.doesNotMatch(install().out, /written back/);
});

test("a canvas line importing a canvas file the skill does not write: the closing list and the check name the line", () => {
  const { root, install, check } = project("../../../../design-canvas/project/mystery-panel");
  rmSync(path.join(root, "design-canvas"), { recursive: true, force: true });
  const line = `${PAGE}:1 is a canvas line (design-canvas:local) that imports design-canvas/project/mystery-panel, which does not exist and is not a file the skill writes, so the app cannot compile that file: put the file back, or remove the canvas lines that use it`;

  const result = install();
  const todos = todosOf(result.out);
  assert.ok(!todos.some((one) => one.startsWith("Nothing")), result.out);
  assert.ok(todos.some((one) => one.endsWith(line)), todos.join("\n"));
  assert.ok(!existsSync(path.join(root, "design-canvas", "project", "mystery-panel.tsx")));

  const checked = check();
  assert.notEqual(checked.status, 0);
  assert.ok(failuresOf(checked.out).includes(line), checked.out);
});
