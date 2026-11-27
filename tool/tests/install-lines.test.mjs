/**
 * Tests that `check-install.mjs` names every line the installer writes into the project's own files that is missing, together,
 * in one run: the build folder line (distDir) and, on Next 13 and 14, the kept names line (swcMinify) in the next config, and
 * the capture build's type folders in tsconfig.json. Under `--working` (a round, a snap) the last two are notes: without them the
 * frames are still photographed, only the parts in them go unnamed or a team file changes. A config that keeps names with the older minifier for every build (`swcMinify: false`) needs no line, and
 * Next 15 and later need none.
 *
 *   node --test tool/tests/install-lines.test.mjs
 *
 * Every project is built in its own temp folder with the machine's global git config and ignore file kept out of it.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SKILL = path.join(HERE, "..", "..");
const INSTALLER = path.join(SKILL, "scripts", "install-canvas.mjs");
const CHECKER = path.join(SKILL, "scripts", "check-install.mjs");

const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
function scratch() {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), "canvas-install-lines-")));
  made.push(dir);
  return dir;
}
const envFor = (dir) => ({
  ...process.env,
  CANVAS_ANSWERS_FILE: path.join(dir, "answers.json"),
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
  XDG_CONFIG_HOME: path.join(dir, "xdg-config-home"),
  GIT_AUTHOR_NAME: "t",
  GIT_AUTHOR_EMAIL: "t@example.com",
  GIT_COMMITTER_NAME: "t",
  GIT_COMMITTER_EMAIL: "t@example.com",
});
const git = (dir, cwd, ...args) => execFileSync("git", ["-c", "commit.gpgsign=false", ...args], { cwd, env: envFor(dir), encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
const write = (repo, file, text) => {
  mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
  writeFileSync(path.join(repo, file), text);
};

const LAYOUT = 'export default function RootLayout({ children }) {\n  return (\n    <html lang="en">\n      <body>\n        {children}\n      </body>\n    </html>\n  );\n}\n';
const TSCONFIG = '{\n  "compilerOptions": { "strict": false },\n  "include": [\n    "next-env.d.ts",\n    "**/*.tsx"\n  ]\n}\n';

/** A small committed Next project of the given major version, its config and tsconfig as given. */
function project(dir, { major, config, tsconfig = TSCONFIG }) {
  const repo = path.join(dir, "repo");
  const files = {
    "package.json": "{}\n",
    ".gitignore": "node_modules/\n",
    "app/layout.tsx": LAYOUT,
    "next.config.mjs": config,
    "tsconfig.json": tsconfig,
    "node_modules/next/package.json": `{ "name": "next", "version": "${major}.2.0" }\n`,
  };
  for (const [file, text] of Object.entries(files)) write(repo, file, text);
  git(dir, repo, "init", "-q", "-b", "main");
  git(dir, repo, "add", "-A");
  git(dir, repo, "commit", "-qm", "project");
  return repo;
}
const install = (dir, repo) => spawnSync(process.execPath, [INSTALLER, "--target", repo], { cwd: repo, env: envFor(dir), encoding: "utf8" });
const check = (dir, repo, ...flags) => spawnSync(process.execPath, [CHECKER, "--target", repo, ...flags], { cwd: repo, env: envFor(dir), encoding: "utf8" });
const failuresOf = (out) => {
  const at = out.indexOf("FAILURE(S):");
  return at < 0 ? [] : out.slice(at).split("\n").slice(1).filter((line) => line.startsWith("  - "));
};
const notesOf = (out) => {
  const at = out.indexOf("notes:");
  if (at < 0) return [];
  const lines = [];
  for (const line of out.slice(at).split("\n").slice(1)) {
    if (!line.startsWith("  - ")) break;
    lines.push(line);
  }
  return lines;
};

test("on Next 14 every missing line the installer could not write is named in one run: distDir, swcMinify and the type folders", () => {
  const dir = scratch();
  /* A config that sets both keys already and a one-line include: the installer has no place for any of the three lines. */
  const repo = project(dir, { major: 14, config: 'const nextConfig = {\n  distDir: "build",\n  swcMinify: true,\n};\nexport default nextConfig;\n', tsconfig: '{ "include": ["next-env.d.ts", "**/*.tsx"] }\n' });
  install(dir, repo);
  const plain = check(dir, repo);
  assert.equal(plain.status, 1);
  const failures = failuresOf(plain.stdout);
  assert.ok(failures.some((line) => /next\.config\.mjs does not read CANVAS_BUILD_DIR/.test(line)), plain.stdout);
  assert.ok(failures.some((line) => /next\.config\.mjs does not keep component names in the canvas's own build: .*swcMinify: !process\.env\.CANVAS_BUILD_DIR/.test(line)), plain.stdout);
  assert.ok(failures.some((line) => /tsconfig\.json does not list "\.next-canvas\/types\/\*\*\/\*\.ts" and "\.next-canvas\/dev\/types\/\*\*\/\*\.ts" in include/.test(line)), plain.stdout);
  /* For a round, the kept names line and the type folders are notes: the frames are still photographed. The build folder still fails. */
  const working = check(dir, repo, "--working");
  assert.equal(working.status, 1);
  assert.deepEqual(failuresOf(working.stdout).filter((line) => /next\.config\.mjs|tsconfig/.test(line)).length, 1, working.stdout);
  assert.ok(failuresOf(working.stdout).some((line) => /does not read CANVAS_BUILD_DIR/.test(line)), working.stdout);
  assert.ok(notesOf(working.stdout).some((line) => /does not keep component names/.test(line)), working.stdout);
  assert.ok(notesOf(working.stdout).some((line) => /tsconfig\.json does not list/.test(line)), working.stdout);
});

test("a plain Next 14 config gets every line from the installer, and the check then passes them", () => {
  const dir = scratch();
  const repo = project(dir, { major: 14, config: "const nextConfig = {\n  reactStrictMode: true,\n};\nexport default nextConfig;\n" });
  install(dir, repo);
  const out = check(dir, repo, "--working").stdout;
  assert.ok(!/does not read CANVAS_BUILD_DIR|does not keep component names|tsconfig\.json does not list/.test(out), out);
});

test("swcMinify: false keeps names for every build and needs no line; Next 15 needs none", () => {
  const dir = scratch();
  const config = 'const nextConfig = {\n  distDir: process.env.CANVAS_BUILD_DIR || ".next", // design-canvas:local\n  swcMinify: false,\n};\nexport default nextConfig;\n';
  const repo = project(dir, { major: 13, config });
  install(dir, repo);
  assert.ok(!/does not keep component names/.test(check(dir, repo, "--working").stdout));

  const later = scratch();
  const fifteen = project(later, { major: 15, config: 'const nextConfig = {\n  distDir: process.env.CANVAS_BUILD_DIR || ".next", // design-canvas:local\n};\nexport default nextConfig;\n' });
  install(later, fifteen);
  assert.ok(!/does not keep component names/.test(check(later, fifteen, "--working").stdout));
});
