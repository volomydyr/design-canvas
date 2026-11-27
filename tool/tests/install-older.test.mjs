/**
 * Tests for an upgrade over an older install: what `install-canvas.mjs` takes out of the team's files by itself, what it says it
 * could not do (and then exits 1), and what it retires of the old review and picture layouts.
 *
 *   node --test tool/tests/install-older.test.mjs
 *
 * What these tests prove:
 *   - An older install's setup in the team's files (an ignore block, a linter exclusion, a Tailwind plugin for the canvas's own
 *     stylesheet, a build folder with a two-line comment and the dev indicator turned off, the type folders a capture build added
 *     with the include list laid out again, Playwright and Tailwind among the dependencies, the lockfile they changed) goes back to
 *     the team's lines, the seam lines of today's shape stay marked, a new attributes file of canvas lines goes, the canvas pages and
 *     their own stylesheet move out (the canvas runs from the skill), Playwright leaves the team's dependencies and is not installed
 *     anywhere in the project, the old starter's pin check gets its test-runner guard, and check-install then passes. Each file as it
 *     was is kept. A second install changes nothing. (The whole move of an older in-app install is in install-move.test.mjs.)
 *   - What cannot be done safely (an app file with an unmarked canvas import, package.json with other changes beside the canvas's
 *     dependencies) is one line each with its fix, and the install exits 1.
 *   - A shared canvas keeps its ignore lines.
 *   - A comment of several lines is marked whole.
 *   - The old review layouts: numbered copies move into comments/.migrated/, a review for no declared canvas that holds no comments is
 *     removed (its last version committed to the history), one that holds comments is kept and named, every review file carries
 *     today's contract, and the flat pictures an earlier run copied are removed on the next run. (These read the declaration with the
 *     skill's own esbuild.)
 *
 * Every project is built in its own temp folder with the machine's global git config kept out of it.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SKILL = path.join(HERE, "..", "..");
const INSTALLER = path.join(SKILL, "scripts", "install-canvas.mjs");
const CHECKER = path.join(SKILL, "scripts", "check-install.mjs");
const { CONTRACT } = await import(path.join(SKILL, "core", "comment-file.mjs"));
const { canvasRegion, changedRegions, markOlder } = await import(path.join(SKILL, "scripts", "seams.mjs"));

const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
function scratch() {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), "canvas-install-older-")));
  made.push(dir);
  return dir;
}
/* A stand-in npm on the PATH: it records what it was asked and lays out the package it was asked for, as npm would. */
function fakeNpm(dir) {
  const bin = path.join(dir, "bin");
  mkdirSync(bin, { recursive: true });
  writeFileSync(
    path.join(bin, "npm"),
    `#!/bin/sh\necho "$@" >> "${path.join(dir, "npm-calls.txt")}"\nprefix=""; spec=""\nwhile [ $# -gt 0 ]; do case "$1" in --prefix) prefix="$2"; shift;; playwright@*) spec="$1";; esac; shift; done\n` +
      `mkdir -p "$prefix/node_modules/playwright" && printf '{"name":"playwright","version":"%s"}' "\${spec#playwright@}" > "$prefix/node_modules/playwright/package.json"\n`,
  );
  chmodSync(path.join(bin, "npm"), 0o755);
  return bin;
}
const envFor = (dir) => ({
  ...process.env,
  PATH: `${fakeNpm(dir)}:${process.env.PATH}`,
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
const read = (repo, file) => readFileSync(path.join(repo, file), "utf8");
const install = (dir, repo, ...flags) => spawnSync(process.execPath, [INSTALLER, "--target", repo, ...flags], { cwd: repo, env: envFor(dir), encoding: "utf8" });
const check = (dir, repo) => spawnSync(process.execPath, [CHECKER, "--target", repo], { cwd: repo, env: envFor(dir), encoding: "utf8" });
const fakePackage = (root, name, version) => write(root, `node_modules/${name}/package.json`, JSON.stringify({ name, version }));
const withoutMarked = (text) => text.split("\n").filter((line) => !line.includes("design-canvas:local")).join("\n");

/* ------------------------------------------------------------------ the team's project, and what an older install left in it */

const TEAM = {
  ".gitignore": "node_modules/\n.next/\n",
  "biome.json": '{\n  "files": {\n    "includes": ["**", "!!**/dist"]\n  }\n}\n',
  "postcss.config.mjs": "export default {\n  plugins: {\n    'postcss-preset-env': {},\n  },\n};\n",
  "next.config.mjs":
    "/** @type {import('next').NextConfig} */\nexport default withIntl({\n  reactStrictMode: false,\n  devIndicators: {\n    position: 'bottom-right',\n  },\n  env: {},\n});\n",
  "tsconfig.json":
    '{\n  "compilerOptions": {\n    "lib": ["dom", "esnext"]\n  },\n  "include": [\n    "next-env.d.ts",\n    "**/*.tsx",\n    ".next/types/**/*.ts"\n  ]\n}\n',
  "package.json": '{\n  "name": "team",\n  "devDependencies": {\n    "postcss": "^8.5.0",\n    "typescript": "^5.0.0"\n  }\n}\n',
  "pnpm-lock.yaml": "lockfileVersion: '9.0'\n\nimporters:\n  .:\n    devDependencies:\n      postcss: 8.5.0\n",
  "app/layout.tsx":
    'import "./globals.css";\n\nexport default function RootLayout({ children }) {\n  return (\n    <html lang="en">\n      <body>\n        {children}\n      </body>\n    </html>\n  );\n}\n',
  "app/globals.css": "body { margin: 0; }\n",
  "lib/data.ts": "export const rows = [];\n",
};
const OLDER = {
  ".gitignore":
    "node_modules/\n.next/\n\n# design feedback from the review canvas, with its annotated pictures. One reviewer's working notes:\n# consumed and then dead.\n# DELETE WITH: the design-canvas/ folder.\ndesign-canvas/comments/\ndesign-canvas/comments.json\ndesign-canvas/comments.json.*\n\n# The canvas capture's production build. DELETE WITH: the design-canvas/ folder.\n.next-canvas/\n",
  "biome.json": '{\n  "files": {\n    "includes": ["**", "!!**/dist", "!!design-canvas"]\n  }\n}\n',
  "postcss.config.mjs":
    "export default {\n  plugins: {\n    // Only the canvas's stylesheet uses Tailwind directives. DELETE WITH: the design-canvas/ folder.\n    '@tailwindcss/postcss': {},\n    'postcss-preset-env': {},\n  },\n};\n",
  "next.config.mjs":
    "/** @type {import('next').NextConfig} */\nexport default withIntl({\n  reactStrictMode: false,\n  // The canvas capture builds into its own folder. DELETE WITH: the design-canvas/ folder.\n  distDir: process.env.CANVAS_BUILD_DIR || '.next',\n  // The dev indicator would be photographed into every frame captured on the dev server.\n  // DELETE WITH: the design-canvas/ folder (restore the indicator block).\n  devIndicators: false,\n  env: {},\n});\n",
  "tsconfig.json":
    '{\n  "compilerOptions": {\n    "lib": [\n      "dom",\n      "esnext"\n    ]\n  },\n  "include": [\n    "next-env.d.ts",\n    "**/*.tsx",\n    ".next/types/**/*.ts",\n    ".next-canvas/types/**/*.ts",\n    ".next-canvas/dev/types/**/*.ts"\n  ]\n}\n',
  "package.json":
    '{\n  "name": "team",\n  "devDependencies": {\n    "@tailwindcss/postcss": "^4.1.0",\n    "playwright": "1.50.0",\n    "postcss": "^8.5.0",\n    "tailwindcss": "^4.1.0",\n    "typescript": "^5.0.0"\n  }\n}\n',
  "pnpm-lock.yaml": "lockfileVersion: '9.0'\n\nimporters:\n  .:\n    devDependencies:\n      '@tailwindcss/postcss': 4.1.0\n      playwright: 1.50.0\n      postcss: 8.5.0\n      tailwindcss: 4.1.0\n",
  ".gitattributes":
    "\n# The capture manifest is generated by design-canvas and carries a per-file hash map. Committed on\n# purpose, shown as one line rather than thousands.\n# DELETE WITH: the design-canvas/ folder.\ndesign-canvas/shots/**/manifest.json -diff linguist-generated=true\n",
};

/* The canvas pages an older install wrote into the app. */
const OLD_INDEX_PAGE = 'import { CanvasIndex } from "../../design-canvas/canvas-page";\nimport { CANVASES } from "../../design-canvas/project/flows";\n\nexport default function DesignCanvasIndexPage() {\n  return <CanvasIndex canvases={CANVASES} />;\n}\n';
const OLD_CANVAS_PAGE = 'import { CanvasPage } from "../../../design-canvas/canvas-page";\nimport { CANVASES } from "../../../design-canvas/project/flows";\n\nexport default async function DesignCanvasPage({ params }) {\n  const { canvas } = await params;\n  return <CanvasPage canvases={CANVASES} canvas={canvas} />;\n}\n';

/** The team's project, committed, then the older install's edits and files on top, with the canvas pages it left. */
function olderInstall(dir, { older = OLDER } = {}) {
  const repo = path.join(dir, "repo");
  for (const [file, text] of Object.entries(TEAM)) write(repo, file, text);
  git(dir, repo, "init", "-q", "-b", "main");
  git(dir, repo, "add", "-A");
  git(dir, repo, "commit", "-qm", "team");
  for (const [file, text] of Object.entries(older)) write(repo, file, text);
  /* The older starter's pin check, without the test-runner guard, and a declaration that is not the starter. */
  write(repo, "design-canvas/project/flows.ts", 'export const CANVASES = { main: { title: "Main", flows: [] } };\n');
  write(repo, "design-canvas/project/states.ts", 'export function canvasPinsAllowed(): boolean {\n  return process.env.NODE_ENV !== "production";\n}\n');
  /* The canvas pages as an older install left them: importing a stylesheet of their own, with its Tailwind directives. */
  write(repo, "app/design-canvas/page.tsx", `import "./canvas.css";\n${OLD_INDEX_PAGE}`);
  write(repo, "app/design-canvas/[canvas]/page.tsx", `import "../canvas.css";\n${OLD_CANVAS_PAGE}`);
  write(repo, "app/design-canvas/canvas.css", '@import "tailwindcss";\n@source "../../design-canvas";\n');
  /* Playwright was the team's (and is still installed in the project). */
  fakePackage(repo, "playwright", "1.50.0");
  return repo;
}

/* ------------------------------------------------------------------ the pure parts */

test("a region is the canvas's when its added lines are canvas text, comments, lines under a canvas comment, or a comma change", () => {
  const regions = changedRegions(["a\n", "b\n", "c\n"], ["a\n", "x\n", "b\n", "c\n", "y\n"]);
  assert.deepEqual(regions, [
    { aFrom: 1, bFrom: 1, aTo: 1, bTo: 2 },
    { aFrom: 3, bFrom: 4, aTo: 3, bTo: 5 },
  ]);
  assert.equal(canvasRegion(["  // Only the canvas uses this. DELETE WITH: the design-canvas/ folder.\n", "  'plugin': {},\n"], []), true, "a line under a canvas comment");
  assert.equal(canvasRegion(["\n", "# about the canvas\n", "design-canvas/comments/\n"], []), true);
  assert.equal(canvasRegion(['    "a.ts",\n', '    ".next-canvas/types/**/*.ts"\n'], ['    "a.ts"\n']), true, "the team's line again with a comma");
  assert.equal(canvasRegion(["  // DELETE WITH: the design-canvas/ folder.\n", "\n", "  team: true,\n"], []), false, "a blank line ends what a comment covers");
  assert.equal(canvasRegion(["  poweredByHeader: false,\n"], []), false, "no canvas text at all");
  assert.equal(canvasRegion(["  images: {}, // design-canvas:local\n", "  // design-canvas/ note\n"], []), "own", "a local line of the user's own");
});

test("an older install's comment of several lines is marked whole, not one line of it", () => {
  const text = "const config = {\n  // The dev indicator would be photographed into every frame.\n  // DELETE WITH: the design-canvas/ folder.\n  distDir: process.env.CANVAS_BUILD_DIR || '.next',\n};\n";
  const { text: out, marked, manual } = markOlder(text, "const config = {\n};\n", "next.config.mjs");
  assert.deepEqual(marked.map((one) => one.line), [2, 3, 4]);
  assert.deepEqual(manual, []);
  assert.equal(out.split("\n").filter((line) => line.endsWith("// design-canvas:local")).length, 3);
});

/* ------------------------------------------------------------------ the upgrade */

test("an upgrade takes an older install's setup out of the team's files by itself, and check-install then passes", () => {
  const dir = scratch();
  const repo = olderInstall(dir);
  const result = install(dir, repo);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.doesNotMatch(result.stdout, /Not done/);
  assert.match(result.stdout, /Older install: its setup lines are taken out of [^\n]*\.gitignore[^\n]*biome\.json[^\n]*package\.json[^\n]*pnpm-lock\.yaml/);
  assert.match(result.stdout, /Older install: \.gitattributes held only canvas lines/);
  assert.match(result.stdout, /Older install: 3 copies of the canvas moved out/);
  assert.match(result.stdout, /^Playwright: it was among the team's dependencies for the canvas, so it is out of package\.json\. The canvas loads it from the skill\.$/m);
  assert.match(result.stdout, /Older starter: canvasPinsAllowed\(\)/);
  /* The team's files are the team's again, apart from today's seam lines, marked. */
  for (const file of [".gitignore", "biome.json", "postcss.config.mjs", "package.json", "pnpm-lock.yaml"]) assert.equal(read(repo, file), TEAM[file], file);
  assert.equal(withoutMarked(read(repo, "next.config.mjs")), TEAM["next.config.mjs"]);
  assert.match(read(repo, "next.config.mjs"), /\n {2}distDir: process\.env\.CANVAS_BUILD_DIR \|\| '\.next', \/\/ design-canvas:local\n {2}devIndicators: \{\n/);
  assert.equal(withoutMarked(read(repo, "tsconfig.json")), TEAM["tsconfig.json"], "the include list as the team laid it out");
  assert.match(read(repo, "tsconfig.json"), /"\.next-canvas\/types\/\*\*\/\*\.ts", \/\/ design-canvas:local\n {4}"\.next-canvas\/dev\/types\/\*\*\/\*\.ts", \/\/ design-canvas:local\n {4}"\.next\/types\/\*\*\/\*\.ts"\n/);
  assert.ok(!existsSync(path.join(repo, ".gitattributes")));
  assert.ok(!existsSync(path.join(repo, "app/design-canvas")), "the canvas pages and their stylesheet are out of the app");
  assert.equal(read(repo, "design-canvas/rounds/older-install/app/design-canvas/page.tsx.kept"), `import "./canvas.css";\n${OLD_INDEX_PAGE}`);
  assert.ok(existsSync(path.join(repo, "design-canvas/rounds/older-install/app/design-canvas/canvas.css")));
  assert.match(read(repo, "design-canvas/project/states.ts"), /canvasPinsAllowed\(\): boolean \{\n {2}if \(process\.env\.NODE_ENV === "test" \|\| process\.env\.VITEST \|\| process\.env\.JEST_WORKER_ID\) return false;\n/);
  assert.ok(!existsSync(path.join(dir, "npm-calls.txt")), "npm is never asked to install anything into the project");
  assert.ok(!existsSync(path.join(repo, "design-canvas/node_modules")));
  /* Every file as it was is kept. */
  for (const file of [".gitignore", "next.config.mjs", "package.json", "pnpm-lock.yaml", ".gitattributes"])
    assert.equal(read(repo, `design-canvas/rounds/older-install/${file}${/\.m?[jt]sx?$/.test(file) ? ".kept" : ""}`), OLDER[file] ?? null, file);
  /* git sees only the seams' files as the team's, and a commit carries nothing of the canvas. */
  assert.equal(git(dir, repo, "status", "--porcelain", "--untracked-files=all"), "");
  const checked = check(dir, repo);
  assert.equal(checked.status, 0, checked.stdout + checked.stderr);
  assert.match(checked.stdout, /every piece the app needs is in place, and git status shows nothing of the canvas/);
  assert.doesNotMatch(checked.stdout, /older install|changes the team's lines|adds playwright/);
  /* A second install changes nothing. */
  const files = [".gitignore", "next.config.mjs", "tsconfig.json", "package.json", "design-canvas/project/states.ts"];
  const before = files.map((file) => read(repo, file));
  const again = install(dir, repo);
  assert.equal(again.status, 0, again.stdout);
  assert.doesNotMatch(again.stdout, /Older install|Older starter|Playwright:|moved out/);
  assert.deepEqual(files.map((file) => read(repo, file)), before);
});

test("an upgrade over an earlier upgrade that marked half a comment and left the team's lines changed finishes the job", () => {
  const dir = scratch();
  const repo = olderInstall(dir);
  /* What the earlier installer left: the overlay in place and some of the next config's old lines marked, the rest not. */
  write(
    repo,
    "next.config.mjs",
    OLDER["next.config.mjs"]
      .replace("folder. DELETE WITH: the design-canvas/ folder.\n", "folder. DELETE WITH: the design-canvas/ folder. // design-canvas:local\n")
      .replace("|| '.next',\n", "|| '.next', // design-canvas:local\n")
      .replace("(restore the indicator block).\n", "(restore the indicator block). // design-canvas:local\n"),
  );
  const result = install(dir, repo);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.equal(withoutMarked(read(repo, "next.config.mjs")), TEAM["next.config.mjs"]);
  assert.equal(read(repo, "next.config.mjs").split("\n").filter((line) => line.includes("design-canvas:local")).length, 1, "only the build folder line stays");
  assert.equal(check(dir, repo).status, 0);
});

test("what cannot be done safely is one line each with its fix, and the install exits 1", () => {
  const dir = scratch();
  const repo = olderInstall(dir, {
    older: {
      ...OLDER,
      /* The team's own change beside the canvas's dependencies: package.json cannot simply go back. */
      "package.json": OLDER["package.json"].replace('"name": "team",', '"name": "team",\n  "private": true,'),
      "lib/data.ts": 'import { canvasStateId } from "../design-canvas/project/states";\nexport const rows = [];\n',
    },
  });
  const result = install(dir, repo);
  assert.equal(result.status, 1, result.stdout + result.stderr);
  const block = result.stdout.slice(result.stdout.indexOf("Not done, because it could not be done safely."));
  assert.match(block, /^Not done, because it could not be done safely\. Fix each, then run this installer again:\n/);
  assert.match(block, /- pnpm-lock\.yaml: run the project's install so the lockfile drops what package\.json no longer lists/);
  assert.match(block, /- "lib\/data\.ts:1" carries a reference into the canvas folder on a line without the design-canvas:local marker, so it would be committed: mark it or remove it/);
  assert.match(read(repo, "package.json"), /"private": true,/, "the team's own change stays");
  assert.doesNotMatch(read(repo, "package.json"), /playwright|tailwind/, "the canvas's dependencies go");
  assert.equal(read(repo, "lib/data.ts"), 'import { canvasStateId } from "../design-canvas/project/states";\nexport const rows = [];\n', "app code is never rewritten");
  for (const line of block.split("\n").slice(1).filter(Boolean)) assert.doesNotMatch(line, /[–—]|\b[A-Z]{4,}\b/, line);
});

test("a shared canvas keeps its ignore lines, and still loses the lines a push would refuse", () => {
  const dir = scratch();
  const repo = olderInstall(dir);
  const result = install(dir, repo, "--share");
  assert.ok(read(repo, ".gitignore").startsWith(OLDER[".gitignore"]), "a shared canvas's ignore lines are wanted");
  assert.equal(read(repo, "biome.json"), OLDER["biome.json"], "a linter exclusion of a committed canvas is the team's call");
  assert.equal(read(repo, "postcss.config.mjs"), TEAM["postcss.config.mjs"], "a reference into the canvas folder is refused by a push");
  assert.equal(withoutMarked(read(repo, "next.config.mjs")), TEAM["next.config.mjs"]);
  assert.match(read(repo, "package.json"), /"playwright": "1\.50\.0"/, "a shared canvas leaves the team's package.json to the team");
  assert.doesNotMatch(result.stdout, /Playwright: it was among/);
});

/* ------------------------------------------------------------------ the old review and picture layouts */

const OLD_CONTRACT = "Design comments from /design-canvas — an older protocol text.";

test("the old review layouts are retired: copies moved, an empty review of no canvas removed, contracts brought up to date", () => {
  const dir = scratch();
  const repo = path.join(dir, "repo");
  write(repo, "package.json", "{}\n");
  write(repo, "design-canvas/project/flows.ts", 'export const CANVASES = { settings: { title: "Settings", note: "n", viewport: { w: 1440, h: 900 }, flows: [] } };\n');
  const review = (comments) => `${JSON.stringify({ contract: OLD_CONTRACT, updatedAt: "2026-01-01T00:00:00.000Z", comments, viewedAt: "2026-01-02T00:00:00.000Z" }, null, 2)}\n`;
  write(repo, "design-canvas/comments/settings.json", review([{ id: "c1", note: "Bigger title", screenId: "a" }]));
  write(repo, "design-canvas/comments/settings.json.1", review([]));
  write(repo, "design-canvas/comments/main.json", review([]));
  write(repo, "design-canvas/comments/gone.json", review([{ id: "c2", note: "Keep me", screenId: "b" }]));
  /* The flat pictures an earlier run copied into a canvas's folder. */
  write(repo, "design-canvas/shots/manifest.json.migrated", JSON.stringify({ shots: [{ screenId: "a", file: "a.webp" }] }));
  write(repo, "design-canvas/shots/a.webp", "flat");
  write(repo, "design-canvas/shots/small/a.webp", "flat");
  write(repo, "design-canvas/shots/settings/a.webp", "kept");
  const result = install(dir, repo);
  assert.match(result.stdout, /retired: comments\/: 1 numbered copy of review files[^\n]*moved into comments\/\.migrated\//);
  assert.match(result.stdout, /retired: comments\/main\.json: no canvas is called main and it held no comments, so it is removed \(its last version is in comments\/\.history\)/);
  assert.match(result.stdout, /retired: comments\/gone\.json holds 1 comment\(s\) for a canvas called gone, which the declaration does not name: kept/);
  assert.match(result.stdout, /retired: comments\/: 2 review file\(s\) now carry today's contract text/);
  assert.match(result.stdout, /retired: shots\/: the flat pictures an earlier upgrade copied into each canvas's folder are removed \(1 picture\(s\)\)/);
  const comments = path.join(repo, "design-canvas", "comments");
  assert.ok(!existsSync(path.join(comments, "main.json")));
  assert.ok(existsSync(path.join(comments, ".migrated", "settings.json.1")));
  assert.ok(!existsSync(path.join(comments, "settings.json.1")));
  const settings = JSON.parse(read(comments, "settings.json"));
  assert.equal(settings.contract, CONTRACT);
  assert.deepEqual(settings.comments, [{ id: "c1", note: "Bigger title", screenId: "a" }], "the records are untouched");
  assert.equal(settings.updatedAt, "2026-01-01T00:00:00.000Z");
  assert.equal(JSON.parse(read(comments, "gone.json")).contract, CONTRACT);
  assert.match(execFileSync("git", ["-C", path.join(comments, ".history"), "log", "-p", "--format=%s", "--", "main.json"], { encoding: "utf8" }), /main: retired/);
  assert.match(execFileSync("git", ["-C", path.join(comments, ".history"), "log", "-p", "--format=%s", "--", "settings.json"], { encoding: "utf8" }), /^-.*\u2014 an older protocol text/m, "the text it had is in the history");
  for (const file of ["shots/a.webp", "shots/small", "shots/manifest.json.migrated"]) assert.ok(!existsSync(path.join(repo, "design-canvas", file)), file);
  assert.equal(read(repo, "design-canvas/shots/settings/a.webp"), "kept");
  for (const line of result.stdout.split("\n").filter((one) => one.startsWith("retired:"))) assert.doesNotMatch(line, /[–—]/, line);
  /* Nothing left to do on a second run. */
  assert.doesNotMatch(install(dir, repo).stdout, /^retired: (?!comments\/gone\.json)/m);
});
