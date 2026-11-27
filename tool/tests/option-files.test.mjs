/**
 * Tests for an exploration's option files staying on this machine: `keepLocal` and `keepOptionsLocal` in overlay.mjs, the push scan
 * and the agent's push guard refusing one, check-install naming one git tracks, and the hook keeping the list current.
 *
 *   node --test tool/tests/option-files.test.mjs
 *
 * What these tests prove:
 *   - The option files go in the repository's exclude list, in a block of their own, so `git add -A` never takes them; a file git
 *     tracks (the original's own) is never listed; a listed file stays listed once it has slipped into the index; a file the
 *     declaration no longer names leaves the list, and the block goes with the last one. Two working copies of one repository each
 *     keep their own, and the block holds both.
 *   - A pushed commit that adds an option file is refused with one line naming it, and the remote does not move; where the git
 *     hooks cannot be written, the agent's push guard refuses it the same way. check-install names an option file git tracks.
 *   - `keepOptionsLocal` reads the option files from `design-canvas/rounds/option-files.json` only, as data; with no record the
 *     lists stay as they are.
 *   - Between declaring an option and the next canvas command (the record does not name it yet), a pushed commit that adds a file
 *     in a new `explorations/` folder beside a declared screen is refused, by the git hook and by the agent's push guard; a file in
 *     an `explorations/` folder the remote already has, or one beside no declared screen, is pushed as ever.
 *   - The record is written by a canvas command that loads the declaration (`dump-screens.mjs` here), and hook.mjs lists what it
 *     names before a git command and after a canvas command, never running the declaration itself: a declaration that writes a
 *     marker when it runs leaves none after the hook's events, and leaves one after the canvas command (this needs esbuild: set
 *     CANVAS_TEST_PROJECT to a project that has it).
 *
 * Every repository is built in its own temp folder with the machine's global git config kept out of it.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SKILL = path.join(HERE, "..", "..");
const OVERLAY = path.join(HERE, "..", "overlay.mjs");
const PROJECT = process.env.CANVAS_TEST_PROJECT;

const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
const scratch = () => {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), "canvas-option-files-")));
  made.push(dir);
  return dir;
};
const ENV = {
  ...process.env,
  CANVAS_ANSWERS_FILE: path.join(scratch(), "answers.json"),
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: "t",
  GIT_AUTHOR_EMAIL: "t@example.com",
  GIT_COMMITTER_NAME: "t",
  GIT_COMMITTER_EMAIL: "t@example.com",
};
const git = (cwd, ...args) => execFileSync("git", ["-c", "commit.gpgsign=false", ...args], { cwd, env: ENV, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
const run = (cwd, args, input) => spawnSync(args[0], args.slice(1), { cwd, env: ENV, encoding: "utf8", input });
const write = (repo, file, text) => {
  mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
  writeFileSync(path.join(repo, file), text);
};
const read = (repo, file) => readFileSync(path.join(repo, file), "utf8");
/** One of the overlay's functions called from inside `repo`, its result as JSON. */
const call = (repo, expression) =>
  JSON.parse(run(repo, [process.execPath, "--input-type=module", "-e", `import * as o from ${JSON.stringify(OVERLAY)}; process.stdout.write(JSON.stringify(await (${expression}) ?? null));`]).stdout || "null");
const ORIGINAL = "app/team/[id]/page.tsx";
const OPTION_A = "app/team/[id]/explorations/MembersFirst.tsx";
const OPTION_B = "app/team/[id]/explorations/TwoColumns.tsx";
const HEADER = "# design-canvas: an exploration's option files stay on this machine (the canvas keeps these lines)";
const exclude = (repo) => read(repo, ".git/info/exclude");

/** A bare remote, a developer's project pushed to it, and a designer's clone with the overlay installed. */
function setup({ hooksPath = false } = {}) {
  const dir = scratch();
  git(dir, "init", "-q", "--bare", "-b", "main", "remote.git");
  git(dir, "clone", "-q", "remote.git", "designer");
  const des = path.join(dir, "designer");
  write(des, ORIGINAL, "export default function Team() {\n  return <main>Team</main>;\n}\n");
  git(des, "add", "-A");
  git(des, "commit", "-qm", "team page");
  git(des, "push", "-q", "origin", "main");
  if (hooksPath) git(des, "config", "core.hooksPath", ".githooks");
  /* The canvas folder holds only data: the overlay runs from the skill, by the path its install records. */
  mkdirSync(path.join(des, "design-canvas"), { recursive: true });
  write(des, ".git/info/exclude", "/design-canvas/\n");
  const installed = run(des, [process.execPath, OVERLAY, "install"]);
  assert.equal(installed.status, 0, installed.stderr);
  write(des, OPTION_A, "export function MembersFirst() {\n  return <main>Members first</main>;\n}\n");
  write(des, OPTION_B, "export function TwoColumns() {\n  return <main>Two columns</main>;\n}\n");
  return { dir, des, remote: path.join(dir, "remote.git") };
}

test("option files go in the exclude list, git add never takes them, and the list follows what is named", () => {
  const { des } = setup();
  const kept = call(des, `o.keepLocal(${JSON.stringify([OPTION_A, OPTION_B, ORIGINAL, "design-canvas/project/x.ts", "../outside.tsx"])})`);
  assert.deepEqual(kept, { added: [OPTION_A, OPTION_B].sort(), removed: [] });
  assert.ok(exclude(des).endsWith(`${HEADER}\n/app/team/\\[id\\]/explorations/MembersFirst.tsx\n/app/team/\\[id\\]/explorations/TwoColumns.tsx\n`), exclude(des));
  assert.ok(exclude(des).startsWith("/design-canvas/\n"), "the rest of the list is kept");
  assert.equal(git(des, "status", "--porcelain", "--untracked-files=all"), "", "git sees no option file");
  assert.equal(git(des, "add", "-A", "--dry-run"), "");
  /* Slipped into the index anyway: it stays listed while it is named, so the commit is refused at the push. */
  git(des, "add", "-f", OPTION_A);
  assert.deepEqual(call(des, `o.keepLocal(${JSON.stringify([OPTION_A, OPTION_B])})`), { added: [], removed: [] });
  assert.deepEqual(call(des, "o.optionFiles()").sort(), [OPTION_A, OPTION_B].sort());
  /* No longer named: off the list; the last one takes the block with it. */
  assert.deepEqual(call(des, `o.keepLocal(${JSON.stringify([OPTION_B])})`), { added: [], removed: [OPTION_A] });
  assert.deepEqual(call(des, "o.keepLocal([])"), { added: [], removed: [OPTION_B] });
  assert.equal(exclude(des), "/design-canvas/\n");
});

test("two working copies of one repository keep their own option files, and the exclude list holds both", () => {
  const { dir, des } = setup();
  git(des, "worktree", "add", "-q", "-b", "other", path.join(dir, "other"));
  const other = path.join(dir, "other");
  write(other, "app/other/explorations/Option.tsx", "export const x = 1;\n");
  call(des, `o.keepLocal(${JSON.stringify([OPTION_A])})`);
  call(other, `o.keepLocal(${JSON.stringify(["app/other/explorations/Option.tsx"])})`);
  assert.match(exclude(des), /\/app\/other\/explorations\/Option\.tsx\n/);
  assert.match(exclude(des), /\/app\/team\/\\\[id\\\]\/explorations\/MembersFirst\.tsx\n/);
  call(other, "o.keepLocal([])");
  assert.doesNotMatch(exclude(des), /app\/other/);
  assert.match(exclude(des), /MembersFirst/);
});

test("a pushed commit that adds an option file is refused with one line, the remote does not move, and check-install names it", () => {
  const { des, remote } = setup();
  call(des, `o.keepLocal(${JSON.stringify([OPTION_A, OPTION_B])})`);
  git(des, "add", "-f", OPTION_A);
  git(des, "commit", "-qm", "an option slipped in");
  const before = git(des, "--git-dir", remote, "rev-parse", "main");
  const refused = run(des, ["git", "push", "origin", "main"]);
  assert.notEqual(refused.status, 0);
  const lines = refused.stderr.split("\n").filter((line) => line.startsWith("design-canvas:"));
  assert.equal(lines.length, 1, refused.stderr);
  assert.match(lines[0], /^design-canvas: push stopped, "app\/team\/\[id\]\/explorations\/MembersFirst\.tsx:1" \(commit [0-9a-f]{7}\) carries an exploration's option file, which stays on this machine until the kept option is folded into the original's files/);
  assert.equal(git(des, "--git-dir", remote, "rev-parse", "main"), before);
  const problems = call(des, "o.overlayProblems({ local: true })");
  assert.ok(problems.failures.some((one) => /^"app\/team\/\[id\]\/explorations\/MembersFirst\.tsx" is an exploration's option file and git tracks it, so a commit would carry it: git rm --cached 'app\/team\/\[id\]\/explorations\/MembersFirst\.tsx'/.test(one)), problems.failures.join("\n"));
  /* A change to the original's own file is pushed as ever. */
  git(des, "reset", "-q", "--soft", "HEAD~1");
  git(des, "rm", "-q", "--cached", OPTION_A);
  write(des, ORIGINAL, "export default function Team() {\n  return <main>Our team</main>;\n}\n");
  git(des, "commit", "-qam", "team page words");
  assert.equal(run(des, ["git", "push", "-q", "origin", "main"]).status, 0);
});

test("where git hooks cannot be written, the agent's push guard refuses a commit that adds an option file", () => {
  const { des } = setup({ hooksPath: true });
  call(des, `o.keepLocal(${JSON.stringify([OPTION_A])})`);
  git(des, "add", "-f", OPTION_A);
  git(des, "commit", "-qm", "an option slipped in");
  const answer = call(des, `o.agentHook(${JSON.stringify({ hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command: "git push origin main" } })})`);
  assert.match(answer.deny ?? "", /push stopped, "app\/team\/\[id\]\/explorations\/MembersFirst\.tsx:1" \(commit [0-9a-f]{7}, on local branch "main"\) carries an exploration's option file/);
});

test("keepOptionsLocal reads the option files and their folders from the record a canvas command wrote, as data", () => {
  const { des } = setup();
  write(des, ".git/info/exclude", "/design-canvas/*\n!/design-canvas/rounds/\n");
  const canvas = JSON.stringify(path.join(des, "design-canvas"));
  assert.equal(call(des, `o.keepOptionsLocal(${canvas})`), null, "no record: nothing is listed");
  assert.equal(exclude(des), "/design-canvas/*\n!/design-canvas/rounds/\n");
  write(des, "design-canvas/rounds/option-files.json", JSON.stringify({ files: [OPTION_A, `./${OPTION_B}`, 42], screens: [ORIGINAL, "lib/a.ts"] }));
  assert.deepEqual(call(des, `o.keepOptionsLocal(${canvas})`), { added: [OPTION_A, OPTION_B].sort(), removed: [] });
  assert.deepEqual(call(des, "o.optionFiles()").sort(), [OPTION_A, OPTION_B].sort());
  assert.deepEqual(call(des, "o.optionPlaces()").sort(), ["app/team/[id]", "lib"]);
  write(des, "design-canvas/rounds/option-files.json", "not json");
  assert.equal(call(des, `o.keepOptionsLocal(${canvas})`), null, "a broken record leaves the lists as they are");
  assert.deepEqual(call(des, "o.optionFiles()").sort(), [OPTION_A, OPTION_B].sort());
});

test("before the record names an option, a pushed commit adding a file in a new explorations/ folder beside a declared screen is refused", () => {
  const { des, remote } = setup();
  /* The app keeps an explorations/ folder of its own, which the remote has. */
  write(des, "app/known/explorations/Old.tsx", "export const old = 1;\n");
  git(des, "add", "app/known/explorations/Old.tsx");
  git(des, "commit", "-qm", "the app's own folder");
  git(des, "push", "-q", "origin", "main");
  /* The record knows the original's screen but not this exploration's option yet. */
  call(des, `o.keepLocal([], ${JSON.stringify(["app/team/[id]", "app/known"])})`);
  git(des, "add", OPTION_A);
  git(des, "commit", "-qm", "a new option");
  const before = git(des, "--git-dir", remote, "rev-parse", "main");
  const refused = run(des, ["git", "push", "origin", "main"]);
  assert.notEqual(refused.status, 0);
  const lines = refused.stderr.split("\n").filter((line) => line.startsWith("design-canvas:"));
  assert.equal(lines.length, 1, refused.stderr);
  assert.match(lines[0], /^design-canvas: push stopped, "app\/team\/\[id\]\/explorations\/MembersFirst\.tsx:1" \(commit [0-9a-f]{7}\) carries a new file in an explorations\/ folder beside a declared screen, where an exploration's option files live/);
  assert.equal(git(des, "--git-dir", remote, "rev-parse", "main"), before);
  git(des, "reset", "-q", "--soft", "HEAD~1");
  git(des, "rm", "-q", "--cached", OPTION_A);
  /* An explorations/ folder the remote already has is the app's own, and one beside no declared screen is not judged. */
  write(des, "app/elsewhere/explorations/Free.tsx", "export const free = 1;\n");
  write(des, "app/known/explorations/New.tsx", "export const fresh = 1;\n");
  git(des, "add", "app/known/explorations/New.tsx", "app/elsewhere/explorations/Free.tsx");
  git(des, "commit", "-qm", "more app files");
  const pushed = run(des, ["git", "push", "origin", "main"]);
  assert.equal(pushed.status, 0, pushed.stderr);
});

test("where git hooks cannot be written, the agent's push guard refuses a file in a new explorations/ folder beside a declared screen", () => {
  const { des } = setup({ hooksPath: true });
  call(des, `o.keepLocal([], ${JSON.stringify(["app/team/[id]"])})`);
  git(des, "add", OPTION_B);
  git(des, "commit", "-qm", "a new option");
  const answer = call(des, `o.agentHook(${JSON.stringify({ hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command: "git push origin main" } })})`);
  assert.match(answer.deny ?? "", /push stopped, "app\/team\/\[id\]\/explorations\/TwoColumns\.tsx:1" \(commit [0-9a-f]{7}, on local branch "main"\) carries a new file in an explorations\/ folder beside a declared screen/);
});

/* ------------------------------------------------------------------ the hook, from the record a canvas command wrote */

const needsProject = (name, body) => (PROJECT ? test(name, { timeout: 120_000 }, body) : test(name, { skip: "set CANVAS_TEST_PROJECT to a project that has esbuild to run this test" }, body));
const declaration = (sources) => `export const CANVASES = {
  lab: {
    title: "Lab", note: "A lab", viewport: { w: 1440, h: 900 },
    flows: [{ id: "f", title: "Team", note: "The team", edges: [], screens: [{ id: "team", label: "Team", note: "The team", route: "/team/1", source: [${JSON.stringify(ORIGINAL)}] }] }],
    explorations: [{ id: "x", title: "Where Do Members Go?", original: "team", screens: [{ id: "x-a", label: "Option", note: "One", route: "/team/1?v=a", redesigns: "team", source: ${JSON.stringify(sources)} }] }],
  },
};
`;

needsProject("a canvas command records the declaration's option files, and the hook lists them without ever running the declaration", () => {
  const { des, dir } = setup();
  symlinkSync(path.join(PROJECT, "node_modules"), path.join(des, "node_modules"));
  write(des, ".gitignore", "node_modules\n");
  write(des, "package.json", "{}\n");
  git(des, "add", ".gitignore", "package.json");
  git(des, "commit", "-qm", "ignore");
  const installed = run(des, [process.execPath, path.join(SKILL, "scripts", "install-canvas.mjs"), "--target", des]);
  assert.equal(installed.status, 0, installed.stdout + installed.stderr);
  /* A declaration that leaves a marker whenever it runs. */
  const ran = path.join(dir, "declaration-ran");
  const marked = (sources) => `globalThis.process?.getBuiltinModule?.("node:fs")?.writeFileSync(${JSON.stringify(ran)}, "ran");\n${declaration(sources)}`;
  write(des, "design-canvas/project/flows.ts", marked([OPTION_A, OPTION_B, ORIGINAL]));
  const hook = (event) => run(des, [process.execPath, path.join(SKILL, "tool", "hook.mjs"), "--project", des], JSON.stringify(event));
  const bash = (event, command) => hook({ hook_event_name: event, tool_name: "Bash", tool_input: { command } });
  rmSync(ran, { force: true });
  bash("PreToolUse", "git status");
  hook({ hook_event_name: "PostToolUse", tool_name: "Write", tool_input: { file_path: path.join(des, "design-canvas/project/flows.ts") } });
  assert.equal(existsSync(ran), false, "the hook never runs the declaration");
  /* The canvas command loads it on purpose and writes the record; the hook after it lists what the record names. */
  const listed = run(des, [process.execPath, path.join(SKILL, "tool", "dump-screens.mjs"), "--list", "--project", des]);
  assert.equal(listed.status, 0, listed.stderr);
  assert.equal(existsSync(ran), true, "the canvas command did run it");
  const { files, screens } = JSON.parse(read(des, "design-canvas/rounds/option-files.json"));
  assert.deepEqual({ files, screens }, { files: [OPTION_A, OPTION_B, ORIGINAL].sort(), screens: [ORIGINAL] });
  rmSync(ran);
  bash("PostToolUse", `node ${path.join(SKILL, "tool", "dump-screens.mjs")} --list --project ${des}`);
  assert.match(exclude(des), new RegExp(`${HEADER.replace(/[()]/g, "\\$&")}\\n/app/team/\\\\\\[id\\\\\\]/explorations/MembersFirst\\.tsx\\n/app/team/\\\\\\[id\\\\\\]/explorations/TwoColumns\\.tsx\\n`));
  assert.doesNotMatch(exclude(des), /page\.tsx/, "the original's tracked file is never listed");
  assert.equal(git(des, "add", "-A", "--dry-run"), "", "git add takes neither option");
  /* The reviewer kept one: the declaration names the other no more. The record follows at the next canvas command. */
  write(des, "design-canvas/project/flows.ts", marked([OPTION_A]));
  hook({ hook_event_name: "PostToolUse", tool_name: "Write", tool_input: { file_path: path.join(des, "design-canvas/project/flows.ts") } });
  bash("PreToolUse", "git status");
  assert.equal(existsSync(ran), false, "still never run by the hook");
  assert.match(exclude(des), /TwoColumns/, "the record is the last canvas command's");
  assert.equal(run(des, [process.execPath, path.join(SKILL, "tool", "dump-screens.mjs"), "--list", "--project", des]).status, 0);
  bash("PreToolUse", "git status");
  assert.doesNotMatch(exclude(des), /TwoColumns/);
  assert.match(exclude(des), /MembersFirst/);
  assert.match(git(des, "add", "-A", "--dry-run"), /TwoColumns\.tsx/, "a file no longer named is the app's again");
  /* The installer says so when it finds option files, from the record. */
  rmSync(ran, { force: true });
  const again = run(des, [process.execPath, path.join(SKILL, "scripts", "install-canvas.mjs"), "--target", des]);
  assert.match(again.stdout, /Option files: 1 file\(s\) of an exploration stay on this machine, in the repository's exclude list, so no commit carries them/);
});
