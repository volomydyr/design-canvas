/**
 * Tests for moving an older in-app install out with the same install command, no flag.
 *
 *   node --test tool/tests/install-move.test.mjs
 *
 * What these tests prove, on a project laid out as an older in-app install left it (every tool and the whole
 * core copied into design-canvas/, the share page, a README with the tool's half, a package.json and node_modules beside the canvas,
 * the canvas pages and routes in the app, the hook entry running the copied hook, the git hooks calling the copied overlay):
 *   - every copy moves out, kept byte for byte under design-canvas/rounds/older-install/ at its project path, and the core keeps only
 *     the three files the app compiles, current;
 *   - the data (project/, shots/, comments/ with its history repo, evidence/, review/ but the share page, settings.json) is byte for
 *     byte what it was, and the specimen page the app renders stays;
 *   - the hook entry runs the skill's hook, the git hooks call the skill's overlay, and the older copies of both are gone;
 *   - check-install passes, git status is empty, and a second install changes nothing.
 *
 * Every project is built in its own temp folder with the machine's global git config kept out of it.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

import { KIT } from "../../scripts/in-project.mjs";

const SKILL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const INSTALLER = path.join(SKILL, "scripts", "install-canvas.mjs");
const CHECKER = path.join(SKILL, "scripts", "check-install.mjs");
const { CONTRACT } = await import(path.join(SKILL, "core", "comment-file.mjs"));

const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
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
const write = (root, file, text) => {
  mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  writeFileSync(path.join(root, file), text);
};
const read = (root, file) => readFileSync(path.join(root, file), "utf8");
const install = (dir, repo) => spawnSync(process.execPath, [INSTALLER, "--target", repo], { cwd: repo, env: envFor(dir), encoding: "utf8" });
const check = (dir, repo) => spawnSync(process.execPath, [CHECKER, "--target", repo], { cwd: repo, env: envFor(dir), encoding: "utf8" });

/** Every file under `root` (folders followed, `.git` of the project skipped) with its hash, as one sorted list. */
function tree(root, { skip = () => false } = {}) {
  const out = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir).sort()) {
      const at = path.join(dir, name);
      const rel = path.relative(root, at).split(path.sep).join("/");
      if (rel === ".git" || skip(rel)) continue;
      if (statSync(at).isDirectory()) walk(at);
      else out.push(`${rel} ${createHash("sha256").update(readFileSync(at)).digest("hex")}`);
    }
  };
  walk(root);
  return out;
}

const LAYOUT_TEAM = 'export default function RootLayout({ children }) {\n  return (\n    <html lang="en">\n      <body>\n        {children}\n      </body>\n    </html>\n  );\n}\n';
const LAYOUT_OLDER =
  'import { CanvasStatePin } from "../design-canvas/project/canvas-state-pin"; // design-canvas:local\nexport default function RootLayout({ children }) {\n  return (\n    <html lang="en">\n      <body>\n        <CanvasStatePin /> {/* design-canvas:local */}\n        {children}\n      </body>\n    </html>\n  );\n}\n';
const FLOWS = `import type { CanvasDeclaration, CanvasRegistry } from "../core/types";

export const CANVAS: CanvasDeclaration = {
  title: "Main",
  note: "The main pages",
  viewport: { w: 1440, h: 900 },
  frameScale: 0.8,
  flows: [
    {
      id: "start",
      title: "Start",
      note: "A visitor opens the app",
      screens: [
        { id: "home", label: "Home", note: "The first page", route: "/", kind: "Pages", source: ["app/page.tsx"], expect: ["Welcome"] },
        { id: "about", label: "About", note: "Who we are", route: "/about", kind: "Pages", source: ["app/page.tsx"], expect: ["About"] },
      ],
      edges: [{ from: "home", to: "about", label: "Presses About us", origin: "About us" }],
    },
  ],
};

export const CANVASES: CanvasRegistry = { main: CANVAS };
`;
const STATES =
  '"use client";\nimport { CANVAS_STATE_PARAM } from "../core/types";\n\nexport function canvasPinsAllowed(): boolean {\n  if (typeof process !== "undefined" && (process.env.NODE_ENV === "test" || process.env.VITEST || process.env.JEST_WORKER_ID)) return false;\n  return process.env.NODE_ENV !== "production";\n}\n\nexport function applyCanvasState() {\n  return { state: new URLSearchParams("").get(CANVAS_STATE_PARAM), known: true };\n}\n';
const PIN = '"use client";\nimport { CANVAS_STATE_PARAM } from "../core/types";\nimport { applyCanvasState } from "./states";\n\nexport function CanvasStatePin() {\n  applyCanvasState();\n  return CANVAS_STATE_PARAM ? null : null;\n}\n';
const SYSTEM = 'import type { SystemDeclaration } from "../core/system";\n\nexport const SYSTEM: SystemDeclaration = {\n  sets: [{ id: "button", name: "Button", level: "atoms", group: "Actions", source: "app/page.tsx", blocks: [] }],\n};\n';
const SPECIMEN_PAGE =
  '"use client";\nimport { SystemSpecimen } from "../../../../design-canvas/core/system-specimen";\nimport { SYSTEM } from "../../../../design-canvas/project/system";\n\nexport default function DesignCanvasSystemPage() {\n  return <SystemSpecimen system={SYSTEM} />;\n}\n';
const README = "# design-canvas\n\nThe tool's own description, overwritten on every install.\n\n<!-- design-canvas:project -->\n## This project\n\nThe app runs on port 3123.\n";

/** A project with an older in-app install: committed team files, then everything that install left on top, kept out of git. */
function olderInAppInstall(dir) {
  const repo = path.join(dir, "repo");
  write(repo, "package.json", '{\n  "name": "team",\n  "scripts": { "dev": "next dev -p 3123" }\n}\n');
  write(repo, ".gitignore", "node_modules/\n");
  write(repo, "app/layout.tsx", LAYOUT_TEAM);
  write(repo, "app/page.tsx", "export default function Page() {\n  return <p>Welcome</p>;\n}\n");
  git(dir, repo, "init", "-q", "-b", "main");
  git(dir, repo, "add", "-A");
  git(dir, repo, "commit", "-qm", "team");
  /* The canvas kept local, as the older installer did. */
  const exclude = path.join(repo, ".git", "info", "exclude");
  writeFileSync(exclude, `${existsSync(exclude) ? readFileSync(exclude, "utf8") : ""}/design-canvas/\n/app/design-canvas/\n/app/api/design-canvas/\n/.next-canvas/\n`);
  /* The copies: every tool, the whole core, the share page, the old stylesheet and canvas page, Playwright beside the canvas. */
  for (const one of readdirSync(path.join(SKILL, "tool"), { withFileTypes: true }))
    if (one.isFile() && one.name !== "README.md") write(repo, `design-canvas/${one.name}`, readFileSync(path.join(SKILL, "tool", one.name), "utf8"));
  for (const one of readdirSync(path.join(SKILL, "core"), { withFileTypes: true })) if (one.isFile()) write(repo, `design-canvas/core/${one.name}`, readFileSync(path.join(SKILL, "core", one.name), "utf8"));
  write(repo, "design-canvas/core/types.ts", `${read(SKILL, "core/types.ts")}\n// an older version\n`);
  write(repo, "design-canvas/canvas.css", "/* the old prebuilt stylesheet */\n");
  write(repo, "design-canvas/review/page.html", read(SKILL, "tool/review/page.html"));
  write(repo, "design-canvas/README.md", README);
  write(repo, "design-canvas/package.json", '{ "private": true, "dependencies": { "playwright": "1.50.0" } }\n');
  write(repo, "design-canvas/node_modules/playwright/package.json", '{ "name": "playwright", "version": "1.50.0" }\n');
  /* The canvas pages and routes in the app, and the specimen page, which stays. */
  write(repo, "app/design-canvas/page.tsx", 'import "../../design-canvas/canvas.css";\nimport { CanvasIndex } from "../../design-canvas/canvas-page";\n');
  write(repo, "app/design-canvas/[canvas]/page.tsx", 'import "../../../design-canvas/canvas.css";\nimport { CanvasPage } from "../../../design-canvas/canvas-page";\n');
  write(repo, "app/design-canvas/system/[set]/page.tsx", SPECIMEN_PAGE);
  write(repo, "app/api/design-canvas/comments/route.ts", 'export { DELETE, GET, PATCH, POST } from "../../../../design-canvas/core/comments-route";\n');
  write(repo, "app/api/design-canvas/shots/route.ts", 'import { shotsRoute } from "../../../../design-canvas/core/shots-route";\n');
  /* The data. */
  write(repo, "design-canvas/project/flows.ts", FLOWS);
  write(repo, "design-canvas/project/states.ts", STATES);
  write(repo, "design-canvas/project/canvas-state-pin.tsx", PIN);
  write(repo, "design-canvas/project/system.tsx", SYSTEM);
  write(repo, "design-canvas/settings.json", '{\n  "appUrl": "http://localhost:3123"\n}\n');
  write(repo, "design-canvas/shots/main/home.webp", "picture of home");
  write(repo, "design-canvas/shots/main/manifest.json", JSON.stringify({ shots: [{ screenId: "home", file: "home.webp" }] }));
  write(repo, "design-canvas/shots/_system/button/manifest.json", "{}\n");
  write(repo, "design-canvas/comments/main.json", `${JSON.stringify({ contract: CONTRACT, maxId: 1, viewedAt: "2026-10-01T00:00:00.000Z", waiting: {}, comments: [{ id: "c1", note: "Bigger title", screenId: "home", image: "design-canvas/comments/main/c1.png" }] }, null, 2)}\n`);
  write(repo, "design-canvas/comments/main/c1.png", "the annotated picture");
  const history = path.join(repo, "design-canvas/comments/.history");
  mkdirSync(history, { recursive: true });
  git(dir, history, "init", "-q", "-b", "main");
  copyFileSync(path.join(repo, "design-canvas/comments/main.json"), path.join(history, "main.json"));
  git(dir, history, "add", "-A");
  git(dir, history, "commit", "-qm", "main: c1");
  write(repo, "design-canvas/evidence/main/home.png", "evidence");
  write(repo, "design-canvas/review/main.json", '{ "title": "Main" }\n');
  /* The hook entry that runs the copied hook, beside a setting of the user's own. */
  write(
    repo,
    ".claude/settings.local.json",
    `${JSON.stringify({ permissions: { allow: ["Bash(ls)"] }, hooks: { Stop: [{ hooks: [{ type: "command", command: 'node "$CLAUDE_PROJECT_DIR/design-canvas/hook.mjs"' }] }] } }, null, 2)}\n`,
  );
  writeFileSync(exclude, `${readFileSync(exclude, "utf8")}.claude/settings.local.json\n`);
  /* The layout's pin lines, and the git hooks the copied overlay installed for itself. */
  write(repo, "app/layout.tsx", LAYOUT_OLDER);
  const overlay = spawnSync(process.execPath, [path.join(repo, "design-canvas", "overlay.mjs"), "install"], { cwd: repo, env: envFor(dir), encoding: "utf8" });
  assert.equal(overlay.status, 0, overlay.stderr);
  return repo;
}

/** The data an install must leave byte for byte. */
const DATA = (rel) => /^design-canvas\/(?:project|shots|comments|evidence|review|settings\.json)(?:\/|$)/.test(rel) && rel !== "design-canvas/review/page.html";

test("an older in-app install is moved out by the same install: copies kept, data byte for byte, hooks on the skill, git status empty", () => {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), "canvas-install-move-")));
  made.push(dir);
  const repo = olderInAppInstall(dir);
  const dataBefore = tree(repo).filter((line) => DATA(line.split(" ")[0]));
  /* The copies, and the older kit file that differs from the skill's (the others are the skill's already). */
  const copied = tree(repo).filter(
    (line) =>
      /^design-canvas\/(?:[^/]+\.mjs|canvas-page\.tsx|canvas\.css|core\/(?!system)|package\.json|review\/page\.html)/.test(line) || /^app\/(?:design-canvas\/(?!system)|api\/)/.test(line),
  );
  assert.ok(copied.some((line) => line.startsWith("design-canvas/core/types.ts ")));
  const runnerBefore = read(repo, ".git/design-canvas/run");
  assert.match(runnerBefore, /design-canvas\/overlay\.mjs'/, "the older git hooks call the copied overlay");

  const result = install(dir, repo);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /^Older install: \d+ copies of the canvas moved out \(the tools, the core beyond the three files the app compiles, the share page, the canvas's pages and routes in the app\)\. The canvas runs from the skill now\. Each one is kept in design-canvas\/rounds\/older-install\/\.$/m);
  assert.doesNotMatch(result.stdout, /Not done/);
  assert.doesNotMatch(result.stdout, /Write design-canvas\/project\/flows\.ts/, "a real screen list is not asked for again");

  /* The canvas folder holds only data and the kit; the app only the specimen page. The specimen page draws its parts inside
     generated/system-frame.tsx, so the install writes that starter beside the data. */
  assert.deepEqual(readdirSync(path.join(repo, "design-canvas")).sort(), ["README.md", "comments", "core", "evidence", "generated", "project", "review", "rounds", "settings.json", "shots"]);
  assert.deepEqual(readdirSync(path.join(repo, "design-canvas/generated")), ["system-frame.tsx"]);
  assert.deepEqual(readdirSync(path.join(repo, "design-canvas/core")).sort(), [...KIT].sort());
  for (const file of KIT) assert.equal(read(repo, `design-canvas/core/${file}`), read(SKILL, `core/${file}`), `${file} is current`);
  assert.deepEqual(readdirSync(path.join(repo, "design-canvas/review")), ["main.json"]);
  assert.deepEqual(readdirSync(path.join(repo, "app")).sort(), ["design-canvas", "layout.tsx", "page.tsx"]);
  assert.deepEqual(readdirSync(path.join(repo, "app/design-canvas")), ["system"]);
  assert.equal(read(repo, "app/design-canvas/system/[set]/page.tsx"), SPECIMEN_PAGE);

  /* Every copy is kept, byte for byte, at its project path; a code file with `.kept` after its name, so nothing compiles it. */
  const kept = new Set(tree(path.join(repo, "design-canvas/rounds/older-install")).map((line) => line.replace(/\.kept /, " ")));
  for (const line of copied) assert.ok(kept.has(line), `kept: ${line.split(" ")[0]}`);
  assert.equal(read(repo, "design-canvas/rounds/older-install/design-canvas/node_modules/playwright/package.json"), '{ "name": "playwright", "version": "1.50.0" }\n');
  assert.equal(read(repo, "design-canvas/rounds/older-install/design-canvas/README.md"), README);
  assert.equal(read(repo, "design-canvas/README.md"), "<!-- design-canvas:project -->\n## This project\n\nThe app runs on port 3123.\n", "the project's half stays");

  /* The data is what it was. */
  assert.deepEqual(tree(repo).filter((line) => DATA(line.split(" ")[0])), dataBefore);
  assert.equal(git(dir, path.join(repo, "design-canvas/comments/.history"), "log", "--format=%s"), "main: c1\n");

  /* The hook entry runs the skill's hook; the user's own setting stays. */
  const local = JSON.parse(read(repo, ".claude/settings.local.json"));
  assert.deepEqual(local.permissions, { allow: ["Bash(ls)"] });
  const commands = Object.values(local.hooks).flat().flatMap((entry) => entry.hooks.map((hook) => hook.command));
  assert.ok(commands.length >= 3);
  for (const command of commands) {
    assert.ok(command.includes(path.join(SKILL, "tool", "hook.mjs")), command);
    assert.doesNotMatch(command, /\$CLAUDE_PROJECT_DIR\/design-canvas\/hook\.mjs/);
  }
  /* The git hooks call the skill's overlay; no copy of it is left in the git folder. */
  assert.ok(read(repo, ".git/design-canvas/run").includes(`T='${path.join(SKILL, "tool", "overlay.mjs")}'`));
  assert.ok(!existsSync(path.join(repo, ".git/design-canvas/overlay.mjs")));
  assert.match(read(repo, ".git/hooks/pre-commit"), /design-canvas overlay hook/);

  /* The check passes and git sees nothing of the canvas. */
  const checked = check(dir, repo);
  assert.equal(checked.status, 0, checked.stdout + checked.stderr);
  assert.match(checked.stdout, /the canvas runs from the skill: no copy of it is in the project/);
  assert.equal(git(dir, repo, "status", "--porcelain", "--untracked-files=all"), "");

  /* A second install changes nothing. */
  const before = tree(repo);
  const again = install(dir, repo);
  assert.equal(again.status, 0, again.stdout);
  assert.doesNotMatch(again.stdout, /moved out|wrote {2}design-canvas\/core/);
  assert.deepEqual(tree(repo), before);
});

test("check-install names each piece of an older in-app install that is still there, and the fix", () => {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), "canvas-install-move-")));
  made.push(dir);
  const repo = olderInAppInstall(dir);
  const checked = check(dir, repo);
  assert.equal(checked.status, 1);
  assert.match(checked.stdout, /- an older install's copies of the canvas are still in the project \(design-canvas\/[^)]*, and \d+ more\)\. The canvas runs from the skill: run install-canvas\.mjs, which moves them out to design-canvas\/rounds\/older-install\/ and leaves the data as it is/);
  assert.match(checked.stdout, /- design-canvas\/README\.md holds the tool's own text from an older install/);
  assert.match(checked.stdout, /- design-canvas\/core\/types\.ts differs from the skill's/);
  assert.match(checked.stdout, /- \.claude\/settings\.local\.json has an older install's hook entry, which runs a copy inside the project/);
  assert.match(checked.stdout, /- the overlay's runner calls [^\n]*\/repo\/design-canvas\/overlay\.mjs, an older install's copy, not the skill's overlay/);
  assert.match(checked.stdout, /- \.claude\/settings\.local\.json has no PreToolUse entry for the canvas's hook/);
  for (const line of checked.stdout.split("\n").filter((one) => one.startsWith("  - "))) assert.doesNotMatch(line, /[–—]/, line);
});
