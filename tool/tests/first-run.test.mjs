/**
 * Tests for a person's first run of the installer: what it says before each slow download, how much it downloads (the skill's
 * runtime packages only, the capture's headless shell only), the build folder line in the default next config of every recent
 * create-next-app, and a project that is not a git repository yet.
 *
 *   node --test tool/tests/first-run.test.mjs
 *
 * Nothing here downloads: the installs are faked, Playwright is asked with --dry-run, and the one real install is pointed at a
 * download host nothing answers on.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { isBuiltin } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  addedLinesProblem,
  browserReady,
  buildDirInExport,
  ensureSkillBrowser,
  ensureSkillDeps,
  markOlder,
  skillBrowserCommand,
  skillDepsCommand,
  withBuildDir,
  withKeptNames,
} from "../../scripts/seams.mjs";
import { scratchSkill } from "./skill-tools.mjs";

const SKILL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const INSTALLER = path.join(SKILL, "scripts", "install-canvas.mjs");
const CHECKER = path.join(SKILL, "scripts", "check-install.mjs");

const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
const scratch = (name) => {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), `canvas-first-run-${name}-`)));
  made.push(dir);
  return dir;
};

/* No global git config or global ignore file of this machine reaches a project here. */
const envFor = (dir, extra = {}) => ({
  ...process.env,
  CANVAS_ANSWERS_FILE: path.join(dir, ".answers.json"),
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
  XDG_CONFIG_HOME: path.join(dir, "xdg-config-home"),
  ...extra,
});
const git = (dir, cwd, ...args) =>
  execFileSync("git", ["-c", "user.name=test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", ...args], {
    cwd,
    env: envFor(dir),
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });

const LAYOUT = "export default function Layout({ children }) {\n  return (\n    <html>\n      <body>\n        {children}\n      </body>\n    </html>\n  );\n}\n";
const TSCONFIG = '{\n  "compilerOptions": { "strict": true },\n  "include": [\n    "next-env.d.ts",\n    "**/*.ts",\n    "**/*.tsx"\n  ]\n}\n';

/** A project folder: `files` maps a relative path to its text; Next is "installed" at `next` when given. */
function project(dir, files = {}, { next = null } = {}) {
  const root = path.join(dir, "app-under-test");
  const all = { "package.json": "{}\n", "app/layout.tsx": LAYOUT, ...files };
  if (next) all["node_modules/next/package.json"] = JSON.stringify({ name: "next", version: next });
  for (const [rel, text] of Object.entries(all)) {
    mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    writeFileSync(path.join(root, rel), text);
  }
  return root;
}
const install = (dir, root, args = [], extra = {}, installer = INSTALLER) =>
  spawnSync(process.execPath, [installer, "--target", root, ...args], { cwd: root, env: envFor(dir, extra), encoding: "utf8" });
const check = (dir, root, args = []) => spawnSync(process.execPath, [CHECKER, "--target", root, ...args], { cwd: root, env: envFor(dir), encoding: "utf8" });
const read = (root, rel) => readFileSync(path.join(root, rel), "utf8");

/* ------------------------------------------------------------------ 1. a plain line before each slow step */

test("the packages: one plain line with the size and time before npm runs, and npm installs the runtime packages only", () => {
  const skill = scratch("deps");
  writeFileSync(path.join(skill, "package.json"), JSON.stringify({ dependencies: { tool: "1.0.0" }, devDependencies: { viewer: "2.0.0" } }));
  const events = [];
  const run = (command, args, options) => {
    events.push(["run", command, args, options.cwd]);
    mkdirSync(path.join(skill, "node_modules", "tool"), { recursive: true });
    writeFileSync(path.join(skill, "node_modules", "tool", "package.json"), JSON.stringify({ version: "1.0.0" }));
    return { status: 0, stdout: "", stderr: "" };
  };
  const said = ensureSkillDeps(skill, { say: (line) => events.push(["say", line]), run });
  assert.deepEqual(said, { ran: true });
  assert.equal(events.length, 2, JSON.stringify(events));
  assert.equal(events[0][0], "say", "the line comes before npm runs");
  assert.match(events[0][1], /^Canvas tools: downloading their packages into the skill, about \d+ MB \(about \d+ MB on disk\), this takes under a minute$/);
  assert.equal(events[1][1], "npm");
  assert.ok(events[1][2].includes("ci") && events[1][2].includes("--omit=dev"), events[1][2].join(" "));
  /* Nothing to do: nothing said, nothing run. */
  events.length = 0;
  assert.deepEqual(ensureSkillDeps(skill, { say: (line) => events.push(["say", line]), run }), { ran: false });
  assert.deepEqual(events, []);
  assert.equal(skillDepsCommand("/a/skill"), "npm ci --omit=dev --prefix /a/skill");
  assert.equal(skillDepsCommand("/a b/skill"), 'npm ci --omit=dev --prefix "/a b/skill"');
});

test("the browser: one plain line with the size and time before Playwright downloads, the headless shell only, and where it went", () => {
  const skill = scratch("browser");
  const browsers = path.join(skill, "browsers");
  const shell = path.join(browsers, "chromium_headless_shell-1");
  const events = [];
  const run = (command, args) => {
    if (args.includes("--dry-run")) return { status: 0, stdout: `Chrome Headless Shell\n  Install location:    ${shell}\n  Download url: x\n`, stderr: "" };
    events.push(["run", args.slice(1)]);
    mkdirSync(shell, { recursive: true });
    writeFileSync(path.join(shell, "INSTALLATION_COMPLETE"), "");
    return { status: 0, stdout: "", stderr: "" };
  };
  const result = ensureSkillBrowser(skill, { say: (line) => events.push(["say", line]), run });
  assert.equal(result.ran, true);
  assert.equal(result.folder, browsers, "the folder Playwright keeps its browsers in, on this computer");
  assert.equal(events[0][0], "say", "the line comes before the download");
  assert.match(events[0][1], /^Canvas tools: downloading the capture's browser, about \d+ MB \(about \d+ MB on disk\), this can take a few minutes$/);
  assert.deepEqual(events[1], ["run", ["install", "--only-shell", "chromium"]]);
  events.length = 0;
  assert.equal(ensureSkillBrowser(skill, { say: (line) => events.push(["say", line]), run }).ran, false, "installed: nothing again");
  assert.deepEqual(events, []);
  assert.match(skillBrowserCommand("/a/skill"), /cli\.js" install --only-shell chromium$/);
});

test("the sign-in window's browser is the full Chromium, installed on its own line the first time a window needs it", () => {
  const skill = scratch("window");
  const full = path.join(skill, "browsers", "chromium-1");
  const events = [];
  const run = (command, args) => {
    if (args.includes("--dry-run")) {
      assert.ok(args.includes("--no-shell"), "asked about the full browser, not the shell");
      return { status: 0, stdout: `Chrome for Testing\n  Install location:    ${full}\n`, stderr: "" };
    }
    events.push(["run", args.slice(1)]);
    return { status: 1, stdout: "", stderr: "Error: download failed: connect ECONNREFUSED\n" };
  };
  const result = ensureSkillBrowser(skill, { kind: "window", say: (line) => events.push(["say", line]), run });
  assert.match(events[0][1], /^Canvas tools: downloading the browser for the sign-in window, about \d+ MB \(about \d+ MB on disk\), this can take a few minutes$/);
  assert.deepEqual(events[1], ["run", ["install", "--no-shell", "chromium"]]);
  assert.equal(result.error, "Error: download failed: connect ECONNREFUSED");
  assert.match(skillBrowserCommand("/a/skill", "window"), /cli\.js" install --no-shell chromium$/);
});

test("whether a browser is in place is Playwright's own answer for this machine's browser folder", () => {
  const dir = scratch("ready");
  const browsers = path.join(dir, "browsers");
  mkdirSync(browsers);
  const env = { ...process.env, PLAYWRIGHT_BROWSERS_PATH: browsers };
  assert.equal(browserReady(SKILL, "shell", { env }), false, "an empty browser folder holds no shell");
  assert.equal(browserReady(SKILL, "window", { env }), false);
  const asked = spawnSync(process.execPath, [path.join(SKILL, "node_modules", "playwright", "cli.js"), "install", "--dry-run", "--only-shell", "chromium"], { env, encoding: "utf8" });
  const shell = /Install location:\s*(.+)/.exec(asked.stdout)[1].trim();
  assert.equal(path.dirname(shell), browsers);
  mkdirSync(shell);
  assert.equal(browserReady(SKILL, "shell", { env }), false, "a folder without Playwright's completion mark is a broken download");
  writeFileSync(path.join(shell, "INSTALLATION_COMPLETE"), "");
  assert.equal(browserReady(SKILL, "shell", { env }), true);
  assert.equal(browserReady(SKILL, "window", { env }), false, "the shell is not the full browser");
});

test("a real first run says what it downloads before it starts, and a failed download names the one command", () => {
  const dir = scratch("real");
  const browsers = path.join(dir, "browsers");
  mkdirSync(browsers);
  const root = project(dir);
  /* Nothing answers on this host, so the download fails at once and nothing is fetched. */
  const result = install(dir, root, [], { PLAYWRIGHT_BROWSERS_PATH: browsers, PLAYWRIGHT_DOWNLOAD_HOST: "http://127.0.0.1:9" });
  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.match(result.stdout.split("\n")[0], /^Canvas tools: downloading the capture's browser, about \d+ MB \(about \d+ MB on disk\), this can take a few minutes$/);
  assert.match(result.stderr, /install --only-shell chromium, then this installer again\.$/m);
  assert.ok(!existsSync(path.join(root, "design-canvas")), "nothing written");
});

test("the installer prints the before line with a write that reaches a pipe at once, before the slow step blocks", () => {
  const text = readFileSync(INSTALLER, "utf8");
  const deps = text.indexOf("ensureSkillDeps(SKILL, { say");
  const browser = text.indexOf("ensureSkillBrowser(SKILL, { say");
  assert.ok(deps > 0 && browser > deps, "both steps are given the line to say");
  assert.match(text, /const sayNow = \(line\) => writeSync\(1, `\$\{line\}\\n`\);/);
  assert.match(text, /Canvas tools: the capture's browser is installed, in Playwright's browser folder on this computer \(\$\{browser\.folder\}\)/);
  assert.doesNotMatch(text, /beside the skill's Playwright/);
});

/* ------------------------------------------------------------------ 5. the runtime packages only */

test("no tool a person's run uses imports a package that is only a devDependency", () => {
  const pkg = JSON.parse(readFileSync(path.join(SKILL, "package.json"), "utf8"));
  const runtime = new Set(Object.keys(pkg.dependencies));
  const dev = new Set(Object.keys(pkg.devDependencies));
  const files = [];
  const walk = (dir) => {
    for (const one of readdirSync(dir, { withFileTypes: true })) {
      const at = path.join(dir, one.name);
      /* tests/ runs only in the skill's own suite, app/ holds the viewer's sources and its build, and design-ref/ is a maintainer
         tool with a package.json of its own. */
      if (one.isDirectory()) {
        if (!["tests", "app", "design-ref", "node_modules"].includes(one.name)) walk(at);
      } else if (/\.m?js$/.test(one.name)) files.push(at);
    }
  };
  walk(path.join(SKILL, "tool"));
  walk(path.join(SKILL, "scripts"));
  const found = [];
  for (const file of files) {
    for (const line of readFileSync(file, "utf8").split("\n")) {
      /* Comment lines name imports in prose; a type-only import is erased before anything runs. */
      if (/^\s*(?:\/\/|\*|\/\*)/.test(line) || /^\s*import\s+type\b/.test(line)) continue;
      const match = /^\s*(?:import|export)\b[^"'`]*?from\s*["']([^"']+)["']|^\s*import\s*["']([^"']+)["']|\bimport\(\s*["']([^"']+)["']\s*\)|\brequire\(\s*["']([^"']+)["']\s*\)/.exec(line);
      const spec = match && (match[1] ?? match[2] ?? match[3] ?? match[4]);
      if (!spec || spec.startsWith(".") || spec.startsWith("/") || isBuiltin(spec)) continue;
      const name = spec.startsWith("@") ? spec.split("/").slice(0, 2).join("/") : spec.split("/")[0];
      if (dev.has(name) || !runtime.has(name)) found.push(`${path.relative(SKILL, file)}: ${spec}`);
    }
  }
  assert.deepEqual(found, []);
});

/* ------------------------------------------------------------------ 2. the default next configs */

/* The next config each recent create-next-app writes, by version and file. */
const DEFAULT_CONFIGS = {
  "13.0 js": { file: "next.config.js", next: "13.0.7", text: "/** @type {import('next').NextConfig} */\nconst nextConfig = {\n  reactStrictMode: true,\n  swcMinify: true,\n}\n\nmodule.exports = nextConfig\n" },
  "13.5 js": { file: "next.config.js", next: "13.5.6", text: "/** @type {import('next').NextConfig} */\nconst nextConfig = {}\n\nmodule.exports = nextConfig\n" },
  "14.0 js": { file: "next.config.js", next: "14.0.4", text: "/** @type {import('next').NextConfig} */\nconst nextConfig = {}\n\nmodule.exports = nextConfig\n" },
  "14.2 mjs": { file: "next.config.mjs", next: "14.2.15", text: "/** @type {import('next').NextConfig} */\nconst nextConfig = {};\n\nexport default nextConfig;\n" },
  "15 mjs": { file: "next.config.mjs", next: "15.1.0", text: "/** @type {import('next').NextConfig} */\nconst nextConfig = {};\n\nexport default nextConfig;\n" },
  "15 ts": {
    file: "next.config.ts",
    next: "15.1.0",
    text: 'import type { NextConfig } from "next";\n\nconst nextConfig: NextConfig = {\n  /* config options here */\n};\n\nexport default nextConfig;\n',
  },
};

/** The config the file exports, read by Node with the environment given (a .ts file through Node's type stripping). */
function configWith(root, file, env) {
  const run = spawnSync(process.execPath, ["--input-type=module", "-e", `const m = await import(${JSON.stringify(path.join(root, file))}); console.log(JSON.stringify(m.default ?? m));`], {
    cwd: root,
    env: { ...process.env, NODE_NO_WARNINGS: "1", ...env },
    encoding: "utf8",
  });
  assert.equal(run.status, 0, run.stderr);
  return JSON.parse(run.stdout);
}

for (const [name, { file, next, text }] of Object.entries(DEFAULT_CONFIGS)) {
  test(`create-next-app ${name}: the installer writes the build folder line, marked, and check-install passes it`, () => {
    const dir = scratch("config");
    const root = project(dir, { [file]: text, "tsconfig.json": TSCONFIG }, { next });
    const result = install(dir, root);
    assert.equal(result.status, 0, result.stderr);
    const after = read(root, file);
    assert.match(after, /CANVAS_BUILD_DIR \|\| "\.next"/);
    assert.doesNotMatch(result.stdout, /next\.config\.\w+: make the build folder come from the environment/, "no to-do for the build folder");
    assert.equal(addedLinesProblem(text, after), null, "added, marked lines only, so no commit carries them");
    assert.equal(buildDirInExport(after), true);
    const checked = check(dir, root);
    assert.doesNotMatch(checked.stdout + checked.stderr, /does not read CANVAS_BUILD_DIR/, checked.stdout);
    assert.equal(configWith(root, file, { CANVAS_BUILD_DIR: ".next-canvas" }).distDir, ".next-canvas");
    assert.equal(configWith(root, file, {}).distDir, ".next");
    if (Number(next.split(".")[0]) < 15 && !/swcMinify/.test(text)) {
      assert.equal(configWith(root, file, { CANVAS_BUILD_DIR: ".next-canvas" }).swcMinify, false, "the canvas's build keeps component names");
      assert.equal(configWith(root, file, {}).swcMinify, true);
    }
  });
}

test("the one-line form: a marked line after the declaration, the export untouched, and only when it is safe", () => {
  const mjs = DEFAULT_CONFIGS["14.2 mjs"].text;
  assert.equal(
    withBuildDir(mjs),
    "/** @type {import('next').NextConfig} */\nconst nextConfig = {};\n" +
      'nextConfig.distDir = process.env.CANVAS_BUILD_DIR || ".next"; // design-canvas:local\n\nexport default nextConfig;\n',
  );
  assert.match(withKeptNames(mjs), /^const nextConfig = \{\};\nnextConfig\.swcMinify = !process\.env\.CANVAS_BUILD_DIR; \/\/ design-canvas:local$/m);
  /* A TypeScript config whose empty object has no type: assigning a key would not type-check, so it stays a to-do. */
  assert.equal(withBuildDir("const nextConfig = {};\nexport default nextConfig;\n", { typescript: true }), null);
  assert.match(withBuildDir('import type { NextConfig } from "next";\nconst nextConfig: NextConfig = {};\nexport default nextConfig;\n', { typescript: true }), /^nextConfig\.distDir = /m);
  /* Another object's empty declaration, or an export of something else, is not the exported config. */
  assert.equal(withBuildDir("const other = {};\nexport default wrap(other);\n"), null);
  assert.equal(buildDirInExport('const other = {};\nother.distDir = process.env.CANVAS_BUILD_DIR || ".next"; // design-canvas:local\nconst nextConfig = {};\nexport default nextConfig;\n'), false);
});

test("an older install's unmarked one-line build folder line is marked in place", () => {
  const text = 'const nextConfig = {};\nnextConfig.distDir = process.env.CANVAS_BUILD_DIR || ".next";\nexport default nextConfig;\n';
  const out = markOlder(text, "const nextConfig = {};\nexport default nextConfig;\n", "next.config.mjs");
  assert.deepEqual(out.manual, []);
  assert.match(out.text, /^nextConfig\.distDir = process\.env\.CANVAS_BUILD_DIR \|\| "\.next"; \/\/ design-canvas:local$/m);
});

test("check-install names the one-line form for a one-line config that lacks it", () => {
  const dir = scratch("advice");
  const root = project(dir, { "next.config.mjs": DEFAULT_CONFIGS["14.2 mjs"].text }, { next: "14.2.15" });
  assert.equal(install(dir, root).status, 0);
  writeFileSync(path.join(root, "next.config.mjs"), DEFAULT_CONFIGS["14.2 mjs"].text);
  const out = check(dir, root).stdout;
  assert.match(out, /next\.config\.mjs does not read CANVAS_BUILD_DIR: add `nextConfig\.distDir = process\.env\.CANVAS_BUILD_DIR \|\| "\.next"; \/\/ design-canvas:local` on the line after its declaration/);
});

/* ------------------------------------------------------------------ 3. not a git repository yet */

test("a folder with no git yet gets no lines in .gitignore or .gitattributes, and one line saying to run the installer after git init", () => {
  const dir = scratch("nogit");
  const root = project(dir, { ".gitignore": "node_modules/\n" });
  const result = install(dir, root);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(read(root, ".gitignore"), "node_modules/\n", "the project's own file is left as it was");
  assert.ok(!existsSync(path.join(root, ".gitattributes")), "no attributes file is made");
  const lines = result.stdout.split("\n").filter((line) => /not a git repository yet/.test(line));
  assert.deepEqual(lines, ["Canvas: this folder is not a git repository yet. After git init, run this installer again and it keeps the canvas out of commits."]);
  const checked = check(dir, root);
  assert.doesNotMatch(checked.stdout, /\.gitignore does not ignore/);
  assert.match(checked.stdout, /not a git repository yet/);
});

test("after git init, the next canvas build's install step keeps the canvas out of commits itself", () => {
  const dir = scratch("gitlater");
  const root = project(dir);
  assert.equal(install(dir, root).status, 0);
  git(dir, root, "init", "-q");
  /* The canvas build's first step (snap.mjs): the check fails on what a commit would carry, so the installer runs. */
  const first = check(dir, root, ["--working"]);
  assert.notEqual(first.status, 0);
  assert.match(first.stdout, /git does not ignore design-canvas\/comments/);
  assert.equal(install(dir, root).status, 0);
  const status = git(dir, root, "status", "--porcelain", "--untracked-files=all");
  assert.doesNotMatch(status, /design-canvas|\.next-canvas|settings\.local\.json/, status);
  assert.match(readFileSync(path.join(root, ".git", "info", "exclude"), "utf8"), /^\/design-canvas\/$/m);
  assert.ok(!existsSync(path.join(root, ".gitignore")) && !existsSync(path.join(root, ".gitattributes")));
  assert.doesNotMatch(check(dir, root, ["--working"]).stdout, /git does not ignore|git status shows/);
});

test("the shared canvas's .gitignore note says the captured screens in normal case", () => {
  const dir = scratch("shared");
  const root = project(dir);
  git(dir, root, "init", "-q");
  assert.equal(install(dir, root, ["--share"]).status, 0);
  const text = read(root, ".gitignore");
  assert.match(text, /The captured screens in design-canvas\/shots\//);
  assert.doesNotMatch(text, /CAPTURED SCREENS/);
  assert.doesNotMatch(readFileSync(INSTALLER, "utf8"), /CAPTURED SCREENS/);
});

/* ------------------------------------------------------------------ 4. the maintainer tool's full browser */

test("the reference render says plainly what to install when the full Chromium is missing", async () => {
  const { launchReferenceBrowser } = await import("../design-ref/render.mjs");
  const missing = { launch: async () => { throw new Error("browserType.launch: Executable doesn't exist at /x/chromium-1/chrome\n╔═══╗"); } };
  await assert.rejects(launchReferenceBrowser(missing), (error) => {
    assert.match(error.message, /^render\.mjs draws with Playwright's full Chromium, and the skill's install puts only the capture's headless shell in place: run node .+cli\.js" install --no-shell chromium, then this again$/);
    return true;
  });
  const other = { launch: async () => { throw new Error("something else"); } };
  await assert.rejects(launchReferenceBrowser(other), /^Error: something else$/);
});

/* The packages test in install-seams.test.mjs runs a bare copy of the skill against npm's cache; this one checks what it left. */
test("a bare copy's first install, from npm's cache, says its line first and puts no devDependency in node_modules", (t) => {
  const dir = scratch("bare");
  const skill = path.dirname(scratchSkill(dir, { installer: true }));
  if (existsSync(path.join(skill, "node_modules"))) unlinkSync(path.join(skill, "node_modules"));
  for (const file of ["package.json", "package-lock.json"]) copyFileSync(path.join(SKILL, file), path.join(skill, file));
  const probe = spawnSync("npm", ["ci", "--omit=dev", "--dry-run", "--offline", "--no-audit", "--no-fund"], { cwd: skill, encoding: "utf8" });
  if (probe.status !== 0) {
    t.skip("npm's cache does not hold the skill's packages");
    return;
  }
  const root = project(dir);
  const result = install(dir, root, [], { npm_config_offline: "true" }, path.join(skill, "scripts", "install-canvas.mjs"));
  assert.equal(result.status, 0, result.stderr);
  const lines = result.stdout.split("\n");
  assert.match(lines[0], /^Canvas tools: downloading their packages into the skill/);
  assert.match(lines[1], /^Canvas tools: their packages are installed once, inside the skill/);
  for (const name of ["react", "tailwindcss", "postcss"]) assert.ok(!existsSync(path.join(skill, "node_modules", name)), `${name} is a devDependency`);
  assert.ok(existsSync(path.join(skill, "node_modules", "playwright")) && existsSync(path.join(skill, "node_modules", "esbuild")));
});
