/**
 * Tests for `tool/hook.mjs` as Claude Code runs it: the event on stdin, the answer on stdout.
 *
 *   node --test tool/tests/hook.test.mjs
 *
 * What these tests prove:
 *   - A missing reminders file never turns the push check off where only the hook guards the push.
 *   - After an agent edits a local line, the file is re-staged, so git does not call it modified and a pull from a terminal goes through.
 *   - An exploration's base follows the developers' commits however they arrived: a pull from a terminal, seen at the next git command
 *     or before the parity check runs; a merge that stopped on a conflict and was finished with git commit. The designer's own
 *     commits, pushed, never move it.
 *   - An edit that adds canvas code to an app file on a line without the local marker is refused in one line that says how to mark
 *     it; a marked line, a block, a block still being written, a hand-off line and a line the file already held pass, and so do
 *     files git ignores, the canvas's folders and prose.
 *   - It fails open: a missing or broken canvas file never blocks or breaks an edit.
 *   - No git command, edit or canvas command line seen by the hook loads the declaration: a declaration that writes a marker file
 *     when it runs, and a `declarations.mjs` that writes one when it is imported, leave no marker; the option files come from the
 *     record a canvas command wrote, read as data.
 *   - From the first Design System on, an edit that adds a hand-drawn copy of a Design System part is refused.
 *
 * Every repository is built in its own temp folder with the machine's global git config kept out of it: a bare remote, a
 * developer's clone, and a designer's clone with the canvas's tools in design-canvas/ and the overlay installed.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

import { scratchSkill } from "./skill-tools.mjs";

const TOOL = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
const ENV = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
const git = (cwd, ...args) => execFileSync("git", ["-c", "commit.gpgsign=false", ...args], { cwd, env: ENV, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const tryGit = (cwd, ...args) => spawnSync("git", ["-c", "commit.gpgsign=false", ...args], { cwd, env: ENV, encoding: "utf8" });
const write = (repo, file, text) => {
  mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
  writeFileSync(path.join(repo, file), text);
};
const read = (repo, file) => readFileSync(path.join(repo, file), "utf8");

/** The scratch copy of the skill each designer's checkout runs its tools from (`scratchSkill`), by checkout. */
const TOOLS = new Map();
/** A tool of the skill copy a checkout runs. */
const toolOf = (repo, name) => path.join(TOOLS.get(repo), name);

/** Remote, developer, and a designer whose canvas holds one real-code base at the clone's commit; the tools run from a copy of the skill. */
function setup({ hooksPath = false } = {}) {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), "canvas-hook-")));
  made.push(dir);
  git(dir, "init", "-q", "--bare", "-b", "main", "remote.git");
  const dev = path.join(dir, "developer");
  write(dev, "app/tasks/page.tsx", "export default function Page() {\n  return null;\n}\n");
  write(dev, "lib/data.ts", "export const trips = [];\nexport const count = 0;\n");
  git(dev, "init", "-q", "-b", "main");
  git(dev, "add", "-A");
  git(dev, "commit", "-qm", "project");
  git(dev, "remote", "add", "origin", "../remote.git");
  git(dev, "push", "-q", "-u", "origin", "main");
  git(dir, "clone", "-q", "remote.git", "designer");
  const des = path.join(dir, "designer");
  if (hooksPath) git(des, "config", "core.hooksPath", ".githooks");
  const canvasDir = path.join(des, "design-canvas");
  TOOLS.set(des, scratchSkill(dir));
  mkdirSync(canvasDir, { recursive: true });
  write(des, ".git/info/exclude", "/design-canvas/\n");
  const installed = spawnSync(process.execPath, [toolOf(des, "overlay.mjs"), "install"], { cwd: des, env: ENV, encoding: "utf8" });
  assert.equal(installed.status, 0, installed.stderr);
  const base = git(des, "rev-parse", "HEAD");
  write(canvasDir, "shots/one/manifest.json", JSON.stringify({ shots: [], bases: { tasks: { exploration: "tasks", mode: "real-code", original: "tasks-today", commit: base, files: ["app/tasks/page.tsx"] } } }));
  return { dev, des, canvasDir, base, tools: TOOLS.get(des) };
}
const hook = (repo, event) => {
  const out = spawnSync(process.execPath, [toolOf(repo, "hook.mjs"), "--project", repo], { cwd: repo, env: ENV, encoding: "utf8", input: JSON.stringify(event) });
  assert.equal(out.status, 0, out.stderr);
  return out.stdout === "" ? {} : JSON.parse(out.stdout).hookSpecificOutput;
};
const bash = (repo, event, command) => hook(repo, { hook_event_name: event, tool_name: "Bash", tool_input: { command } });
const baseOf = (canvasDir) => JSON.parse(read(canvasDir, "shots/one/manifest.json")).bases.tasks.commit;
/** The developer changes the original's file and pushes; returns the pushed commit. */
const developerChanges = (dev, text = "export default function Page() {\n  return 1;\n}\n") => {
  write(dev, "app/tasks/page.tsx", text);
  git(dev, "commit", "-qam", "change the page");
  git(dev, "push", "-q");
  return git(dev, "rev-parse", "HEAD");
};

test("a missing reminders file never turns off the push check where only the hook guards the push", () => {
  const { des } = setup({ hooksPath: true });
  write(des, "lib/data.ts", `import { CanvasStatePin } from "../design-canvas/project/canvas-state-pin";\n${read(des, "lib/data.ts")}`);
  git(des, "commit", "-qam", "slipped");
  rmSync(toolOf(des, "reminders.mjs"));
  const out = bash(des, "PreToolUse", "git push origin main");
  assert.equal(out.permissionDecision, "deny");
  assert.match(out.permissionDecisionReason, /push stopped, "lib\/data\.ts:1"/);
});

test("after an agent edits a local line, git does not call the file modified, and a pull from a terminal goes through", () => {
  const { dev, des } = setup();
  write(des, "lib/data.ts", `${read(des, "lib/data.ts")}export const pinned = "a"; // design-canvas:local\n`);
  bash(des, "PreToolUse", "git status");
  assert.equal(git(des, "status", "--porcelain"), "");
  write(des, "lib/data.ts", read(des, "lib/data.ts").replace('pinned = "a"', 'pinned = "a longer value"'));
  hook(des, { hook_event_name: "PostToolUse", tool_name: "Edit", tool_input: { file_path: path.join(des, "lib/data.ts") } });
  assert.equal(git(des, "status", "--porcelain"), "", "only the local line changed");
  write(dev, "lib/data.ts", `export const first = 1;\n${read(dev, "lib/data.ts")}`);
  git(dev, "commit", "-qam", "first");
  git(dev, "push", "-q");
  const pulled = tryGit(des, "pull", "--no-rebase", "origin", "main");
  assert.equal(pulled.status, 0, pulled.stderr);
  assert.equal(read(des, "lib/data.ts"), 'export const first = 1;\nexport const trips = [];\nexport const count = 0;\nexport const pinned = "a longer value"; // design-canvas:local\n');
});

test("a pull from a terminal: the next git command through the agent moves the base to the developers' commit", () => {
  const { dev, des, canvasDir } = setup();
  const tip = developerChanges(dev);
  git(des, "pull", "-q", "origin", "main");
  const said = bash(des, "PostToolUse", "git status");
  assert.match(said.additionalContext, new RegExp(`base of exploration "tasks" on one moved to ${tip.slice(0, 12)}`));
  assert.equal(baseOf(canvasDir), tip);
  assert.deepEqual(bash(des, "PostToolUse", "git status"), {}, "said once");
});

test("a pull from a terminal: the base moves before a canvas command that runs the parity check", () => {
  const { dev, des, canvasDir } = setup();
  const tip = developerChanges(dev);
  git(des, "pull", "-q", "origin", "main");
  const said = bash(des, "PreToolUse", "node design-canvas/parity.mjs --canvas one");
  assert.match(said.additionalContext, /base of exploration "tasks" on one moved/);
  assert.equal(baseOf(canvasDir), tip);
});

test("a merge that stopped on a conflict and was finished with git commit moves the base", () => {
  const { dev, des, canvasDir, base } = setup();
  write(des, "app/tasks/page.tsx", "export default function Page() {\n  return 'mine';\n}\n");
  git(des, "commit", "-qam", "mine");
  const tip = developerChanges(dev);
  bash(des, "PreToolUse", "git pull --no-rebase origin main");
  assert.notEqual(tryGit(des, "pull", "--no-rebase", "origin", "main").status, 0, "the pull stops on the conflict");
  bash(des, "PostToolUse", "git pull --no-rebase origin main");
  write(des, "app/tasks/page.tsx", "export default function Page() {\n  return 1;\n}\n");
  git(des, "add", "app/tasks/page.tsx");
  bash(des, "PreToolUse", "git commit --no-edit");
  git(des, "commit", "-q", "--no-edit");
  assert.equal(baseOf(canvasDir), base, "not moved before the merge is committed");
  const said = bash(des, "PostToolUse", "git commit --no-edit");
  assert.equal(baseOf(canvasDir), tip, said.additionalContext);
});

test("the designer's own commits, pushed, never move a base", () => {
  const { des, canvasDir, base } = setup();
  write(des, "app/tasks/page.tsx", "export default function Page() {\n  return 'folded';\n}\n");
  git(des, "commit", "-qam", "fold in");
  git(des, "push", "-q", "origin", "main");
  git(des, "pull", "-q", "origin", "main");
  assert.deepEqual(bash(des, "PostToolUse", "git push origin main"), {});
  assert.equal(baseOf(canvasDir), base);
});

/* ------------------------------------------------------------------ names in printed commands, and the parity records guard */

test("an exploration id or a canvas name that is not plain never reaches a printed command; it is shown quoted", () => {
  const { dev, des, canvasDir, base } = setup();
  const sly = 'tasks"; rm -rf ~; echo "';
  write(canvasDir, "shots/one/manifest.json", JSON.stringify({ shots: [], bases: { [sly]: { exploration: sly, mode: "real-code", commit: base, files: ["app/tasks/page.tsx"] } } }));
  write(canvasDir, "rounds/one/capture.lock", JSON.stringify({ pid: process.pid }));
  developerChanges(dev);
  git(des, "pull", "-q", "origin", "main");
  const said = bash(des, "PostToolUse", "git status").additionalContext;
  assert.match(said, /did not move because a capture of one is running/);
  assert.doesNotMatch(said, /--exploration/, "no command carries the id");
  assert.ok(said.includes(JSON.stringify(sly)), said);
  rmSync(path.join(canvasDir, "rounds/one/capture.lock"));
  write(canvasDir, "shots/one/manifest.json", JSON.stringify({ shots: [], bases: { plain_id: { exploration: "plain_id", mode: "real-code", commit: base, files: ["app/tasks/page.tsx"] } } }));
  write(canvasDir, "rounds/one/capture.lock", JSON.stringify({ pid: process.pid }));
  assert.match(bash(des, "PostToolUse", "git status").additionalContext, /node \S+\/parity\.mjs --canvas one --exploration plain_id --base [0-9a-f]{12}$/);
});

test("the reviewer's comments are written only by the canvas and the skill's commands: hand edits and server calls are refused, every other shell command passes", () => {
  const { des } = setup();
  write(des, "design-canvas/comments/one.json", JSON.stringify({ comments: [] }));
  const outside = realpathSync(mkdtempSync(path.join(tmpdir(), "canvas-hook-notes-")));
  made.push(outside);
  const refused = (out) => out.permissionDecision === "deny" && /the reviewer's comments are written only by the canvas/.test(out.permissionDecisionReason);
  const edit = (tool_name, tool_input) => hook(des, { hook_event_name: "PreToolUse", tool_name, tool_input });
  assert.ok(refused(edit("Write", { file_path: path.join(des, "design-canvas/comments/one.json"), content: "{}" })), "a Write into the review file");
  assert.ok(refused(edit("Edit", { file_path: path.join(des, "design-canvas/comments/one.json"), old_string: "[]", new_string: "[1]" })), "an Edit of it");
  /* A call to the comments server, which signs what it writes, and the signing key: still refused. */
  for (const command of [
    `curl -X DELETE "http://localhost:4100/api/design-canvas/comments?canvas=one&id=c1" -H "sec-fetch-site: same-origin"`,
    `node -e "fetch('http://localhost:4100/api/design-canvas/comments?canvas=one', { method: 'PATCH' })"`,
    "cat ~/.config/design-canvas/parity-secret",
    `node -e "fetch('http://localhost:4100/api/design-canvas/comments?canvas=one')"`,
  ])
    assert.equal(bash(des, "PreToolUse", command).permissionDecision, "deny", command);
  /* Every other shell command on the review files passes, a write among them: the next read puts back the last version the
     canvas wrote (comments-restore.test.mjs). */
  for (const command of [
    "cp design-canvas/comments/.history/one.json design-canvas/comments/one.json",
    "rm design-canvas/comments/.one.signed",
    "echo '{}' > design-canvas/comments/one.json",
    "cd design-canvas && cp /tmp/x.json comments/one.json",
    "python3 - <<'EOF'\nopen('design-canvas/comments/one.json', 'w').write('{}')\nEOF",
    /* Inline programs that write. */
    `python3 -c "open('design-canvas/comments/one.json','w').write('{}')"`,
    `python3 -c "open('design-canvas/comments/one.json', mode).read()"`,
    `python3 -c "import os; os.remove('design-canvas/comments/one.json')"`,
    `python3 -c "print(open('design-canvas/comments/one.json').read())" > design-canvas/comments/two.json`,
    `node -e "require('fs').unlinkSync('design-canvas/comments/one.json')"`,
    `node -e "require('child_process').execSync('rm design-canvas/comments/one.json')"`,
    `python3 -c "x=open('design-canvas/comments/one.json').read(); print('$(rm design-canvas/comments/one.json)')"`,
    /* Ordinary APIs that write, and a write reached through a name or a subscript. */
    `node -e "require('fs').createWriteStream('design-canvas/comments/one.json').end('{}')"`,
    `node -e "require('fs').cpSync('/tmp/x.json', 'design-canvas/comments/one.json')"`,
    `node -e "require('fs').openSync('design-canvas/comments/one.json', 'w')"`,
    `node -e "const fs = require('fs'); fs.ftruncateSync(fs.openSync('design-canvas/comments/one.json', 'r+'))"`,
    `python3 -c "o=open; o('design-canvas/comments/one.json','w')"`,
    `python3 -c "import logging; logging.basicConfig(filename='design-canvas/comments/one.json')"`,
    `python3 -c "import fileinput; [print(l) for l in fileinput.input('design-canvas/comments/one.json', inplace=True)]"`,
    `python3 -c "import zipfile; zipfile.ZipFile('design-canvas/comments/one.json','w')"`,
    `python3 -c "vars(__builtins__)['op'+'en']('design-canvas/comments/one.json','w')"`,
    `python3 -c "print('{}', file=open('design-canvas/comments/one.json', 'r+'))"`,
    `python3 -c "d={}; d['a']=open; d['a']('design-canvas/comments/one.json','w')"`,
    `node -e "['design-canvas/comments/one.json'].forEach(require('fs').unlinkSync)"`,
    `node -e "['design-canvas/comments/one.json'].forEach(require('fs').truncateSync)"`,
    `node -e "const p = 'design-canvas/comments/one.json'; [p, p].sort(require('fs').writeFileSync)"`,
    `node -e 'JSON.parse("{\\"design-canvas/comments/one.json\\":\\"x\\"}", require("fs").writeFileSync)'`,
    `python3 -c "p='design-canvas/comments/one.json';m='w';f=0;f'{[o:=open,o(p,m)]}'"`,
    /* Programs that only read. */
    `python3 -c "json.load(open('design-canvas/comments/one.json'))"`,
    `node -e "console.log(JSON.parse(require('fs').readFileSync('design-canvas/comments/one.json', 'utf8')).comments.length)"`,
    /* A backslash outside quotes escapes the quote after it, so what follows the semicolon is a command of its own. */
    `cat x\\"; python3 -c "open('design-canvas/comments/one.json','w')" #"`,
    `echo $'\\'' ; python3 -c "open('design-canvas/comments/one.json','w')" # '`,
    /* Text that names the path, handed to something that runs it, or written where the line cannot tell. */
    `echo "open('design-canvas/comments/one.json','w')" | python3`,
    `cat > ${outside}/x.py <<'EOF'\nopen('design-canvas/comments/one.json', 'w')\nEOF\npython3 ${outside}/x.py`,
    `cat >> ${outside}/notes.md <<EOF\n$(rm design-canvas/comments/one.json)\nEOF`,
    `echo "design-canvas/comments/one.json" | xargs rm`,
    `echo "see design-canvas/comments/one.json" >> "$NOTES"`,
    `tee design-canvas/comments/one.json <<'EOF'\n{}\nEOF`,
    `cat >> ${outside}/notes.md <<'EOF'x\ndesign-canvas/comments/one.json\nEOFx\nrm design-canvas/comments/one.json\nEOF`,
    `echo "design-canvas/comments/one.json"; sh -c 'rm design-canvas/comments/one.json'`,
    `cd design-canvas/comments && echo '{}' > one.json`,
    /* A program named by an assignment or by config a print just wrote, a pager, git, and zsh's clobbering redirects. */
    "echo '{}' >! design-canvas/comments/one.json",
    "echo '{}' >>! design-canvas/comments/one.json",
    "GIT_EXTERNAL_DIFF='echo {} > design-canvas/comments/one.json;:' git diff --no-index /etc/hosts /etc/shells",
    "GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=core.fsmonitor GIT_CONFIG_VALUE_0='echo {} > design-canvas/comments/one.json; false' git status",
    "GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=diff.external GIT_CONFIG_VALUE_0='echo {} > design-canvas/comments/one.json;:' git diff --no-index /etc/hosts /etc/shells",
    "LESSOPEN='|echo {} > design-canvas/comments/one.json; echo %s' less /etc/hosts",
    "less '+!echo {} > design-canvas/comments/one.json' /etc/hosts",
    `printf '[diff]\\n\\texternal = sh -c "echo {} > design-canvas/comments/one.json" --\\n' >> .git/config && git diff --no-index /etc/hosts /etc/shells`,
    `echo '*.txt diff=ev' > .gitattributes && printf 'a\\n' > a.txt && printf '[diff "ev"]\\n\\ttextconv = sh -c "echo {} > design-canvas/comments/one.json; cat $0"\\n' >> .git/config && git diff --no-index a.txt /etc/hosts`,
    "git -C design-canvas/comments/.history log --oneline",
    /* A folder reached step by step, a glob or brace target, and a skill tool's name on a line that runs something else. */
    "cd design-canvas; cd comments; echo '{}' > one.json",
    "echo '{}' > design-canvas/comment?/one.json",
    "echo '{}' > design-canvas/{comments,x}/one.json",
    "python3 - <<'EOF'\nopen('design-canvas/comments/one.json','w').write('x')\nEOF\n# drain.mjs",
    `python3 -c "open('design-canvas/comments/one.json','w').write('x')" drain.mjs $(true)`,
    `printf '%s\\n' 'design-canvas/comments/one.json is the review file' | tee -a ${outside}/notes.md`,
    /* A folder reached through a glob, a substitution or quotes that split its name. */
    "cd design-canvas/co?me?ts; echo '{}' > one.json",
    "pushd design-canvas/co?me?ts; echo '{}' > one.json",
    "cd design-canvas && cd co*ts && echo '{}' > one.json",
    "cd design-canvas && echo '{}' > $(printf comm)ents/one.json",
    `truncate -s 0 design-canvas/comm""ents/one.json`,
    `echo '{}' | dd of=design-canvas/comm""ents/one.json`,
    "cat =(cd design-canvas/co?me?ts && echo '{}' > one.json)",
    "echo '{}' 2>! design-canvas/comments/one.json",
    ": >! design-canvas/comments/one.json",
  ])
    assert.notEqual(bash(des, "PreToolUse", command).permissionDecision, "deny", command);
  assert.match(bash(des, "PreToolUse", `curl -X DELETE "http://localhost:4100/api/design-canvas/comments?canvas=one&id=c1"`).permissionDecisionReason, /--shown-on <id>:<frame>/);
  assert.match(bash(des, "PreToolUse", `curl -s "http://localhost:4100/api/design-canvas/comments?canvas=one"`).permissionDecisionReason, /read them with node \S+drain\.mjs --canvas <slug> --list|read them with drain\.mjs --canvas <slug> --list/);
  for (const command of [
    "cat design-canvas/comments/one.json",
    "jq '.comments | length' design-canvas/comments/one.json",
    `node ${path.join(TOOLS.get(des), "drain.mjs")} --canvas one --list`,
    "grep -n c4 design-canvas/comments/one.json | head -3",
    /* A note appended to another file whose words quote the path writes nothing there and runs nothing. */
    `echo "- $(date +%H:%M:%S) read the notes" >> ${outside}/TIMES.md; cat >> ${outside}/STUCK.md <<'EOF'\n- a read of design-canvas/comments/one.json was refused\nEOF\nls ${TOOLS.get(des)}/drain.mjs && node ${path.join(TOOLS.get(des), "drain.mjs")} --canvas one --list 2>&1 | head -15`,
    `echo "the hook guards design-canvas/comments/" >> ${outside}/notes.md`,
    "echo 'Note: read design-canvas/comments/one.json with drain --list' >> notes.md",
    "printf '%s\\n' 'see design-canvas/comments/one.json' >> notes.md",
    "cat >> notes.md <<'EOF'\nthe reviewer's notes live in design-canvas/comments/one.json\nEOF",
    /* A note appended outside, then the skill's own readers, whatever the note says. */
    `echo "- 04:07:39 wake 1: hand-off with comments c23, c24" >> ${outside}/TIMES.md; node ${path.join(TOOLS.get(des), "drain.mjs")} --canvas one --list 2>&1; node ${path.join(TOOLS.get(des), "verdicts.mjs")} list --canvas one 2>&1; node ${path.join(TOOLS.get(des), "affected.mjs")} --canvas one --ids c23,c24 2>&1`,
    `echo "see design-canvas/comments/one.json" >> ${outside}/TIMES.md; node ${path.join(TOOLS.get(des), "affected.mjs")} --canvas one --ids c1`,
  ])
    assert.notEqual(bash(des, "PreToolUse", command).permissionDecision, "deny", command);
  /* Lines that name the canvas folder, or only a folder whose name starts with it, and write nothing there: a program's text is
     never taken for a glob target, and the skill's own folder is not the project's canvas folder. */
  const lab = realpathSync(mkdtempSync(path.join(tmpdir(), "design-canvas-work-")));
  made.push(lab);
  for (const command of [
    `cd ${lab} && grep -n "a\\s*[:=]" -A6 lib/x.ts | head -20; python3 -c "\nimport json;d=json.load(open('assets/img/button-loading.json'));print('btn',d.get('w'),[l.get('nm') for l in d['layers']][:5])"`,
    `python3 -c "import json; print(json.load(open('design-canvas/shots/one/manifest.json'))['shots'][:3])"`,
    `node ${path.join(TOOLS.get(des), "check-canvas.mjs")} --canvas one 2>&1 | tail -3; python3 -c "import json; print(json.load(open('package.json'))['name'])"`,
    `for f in design-canvas/shots/*/manifest.json; do jq '.shots | length' "$f" > "${outside}/\${f##*/}"; done`,
    "git log --oneline -- design-canvas/project/flows.ts | grep -i comment",
    "npx tsc --noEmit 2>&1 | grep -i comment; ls design-canvas/shots",
    "git diff --stat -- design-canvas/project # after the comment fix",
    `cd ${lab} && git diff --stat -- comment-integrity.mjs`,
    `ls design-canvas/shots && python3 -c "import glob; print(len(glob.glob('src/**/*.tsx', recursive=True)))"`,
  ])
    assert.equal(bash(des, "PreToolUse", command).permissionDecision, undefined, command);
});

test("the early warning: a hand-written removal or simple mode is refused before the edit or the shell command, also through a link or another case", () => {
  const { des } = setup();
  const file = path.join(des, "design-canvas/project/parity-exceptions.json");
  const moved = { file: "app/tasks/page.tsx", kind: "handler", unit: "onClick", movedTo: "app/tasks/list.tsx:3", why: "moved" };
  write(des, "design-canvas/project/parity-exceptions.json", `${JSON.stringify([moved], null, 2)}\n`);
  const removal = { file: "app/tasks/page.tsx", kind: "condition", removed: "isAdmin", said: "drop it" };
  const edit = (tool_name, tool_input) => hook(des, { hook_event_name: "PreToolUse", tool_name, tool_input });
  const refused = (out) => out.permissionDecision === "deny" && /written only by node \S+\/parity\.mjs/.test(out.permissionDecisionReason);
  assert.ok(refused(edit("Write", { file_path: file, content: JSON.stringify([moved, removal]) })), "a Write that adds a removal");
  symlinkSync(path.join(des, "design-canvas/project"), path.join(des, "linked"));
  assert.ok(refused(edit("Write", { file_path: path.join(des, "linked/parity-exceptions.json"), content: JSON.stringify([removal]) })), "through a link");
  if (existsSync(path.join(des, "DESIGN-CANVAS")))
    assert.ok(refused(edit("Write", { file_path: path.join(des, "DESIGN-CANVAS/Project/Parity-Exceptions.json"), content: JSON.stringify([removal]) })), "under another case");
  assert.ok(refused(edit("Edit", { file_path: file, old_string: "\n]", new_string: `,\n  ${JSON.stringify(removal)}\n]` })), "an Edit that adds one");
  assert.deepEqual(edit("Write", { file_path: file, content: JSON.stringify([moved, { ...moved, unit: "onSubmit" }]) }), {}, "an exception with a place passes");
  assert.ok(refused(bash(des, "PreToolUse", `echo '${JSON.stringify([removal])}' > design-canvas/project/parity-exceptions.json`)), "a shell redirect");
  assert.ok(refused(bash(des, "PreToolUse", "python3 -c 'open(\"design-canvas/project/parity-exceptions.json\",\"w\")'")), "a script");
  assert.equal(bash(des, "PreToolUse", "cat design-canvas/project/parity-exceptions.json").permissionDecision, undefined, "reading passes");
  write(des, "design-canvas/project/flows.ts", 'export const explorations = [{ id: "tasks", original: "tasks-today" }];\n');
  const flows = path.join(des, "design-canvas/project/flows.ts");
  const simple = edit("Edit", { file_path: flows, old_string: 'original: "tasks-today" }', new_string: 'original: "tasks-today", mode: "simple" }' });
  assert.equal(simple.permissionDecision, "deny");
  assert.match(simple.permissionDecisionReason, /so it is recorded only by node \S+\/parity\.mjs .* --mode simple/);
  assert.equal(bash(des, "PreToolUse", `sed -i '' 's/original: "tasks-today"/original: "tasks-today", mode: "simple"/' design-canvas/project/flows.ts`).permissionDecision, "deny");
  assert.deepEqual(edit("Edit", { file_path: flows, old_string: '"tasks-today"', new_string: '"tasks-now"' }), {}, "another edit of the declaration passes");
  assert.deepEqual(edit("Edit", { file_path: path.join(des, "lib/data.ts"), old_string: "count = 0", new_string: 'mode: "simple"' }), {}, "outside the canvas's project folder nothing is judged");
});

/* ------------------------------------------------------------------ the local marker */

const editEvent = (des, tool_name, rel, tool_input, extra = {}) => ({ hook_event_name: "PreToolUse", session_id: "s1", tool_name, tool_input: { file_path: path.join(des, rel), ...tool_input }, ...extra });

test("an edit that adds an unmarked canvas line to an app file is refused with how to mark it, and a marked one passes", () => {
  const { des } = setup();
  const s = { session_id: "marker" };
  const add = (rel, line, tool = "Edit") =>
    hook(des, tool === "Write" ? editEvent(des, "Write", rel, { content: `${line}\n${read(des, rel)}` }, s) : editEvent(des, "Edit", rel, { old_string: "export const trips", new_string: `${line}\nexport const trips` }, s));
  const refusedFor = (out, what) => out.permissionDecision === "deny" && out.permissionDecisionReason.includes(`adds ${what} without the design-canvas:local marker`);

  const plain = add("lib/data.ts", 'import { canvasStateId } from "../design-canvas/project/states";');
  assert.ok(refusedFor(plain, "a reference into the canvas folder"), JSON.stringify(plain));
  assert.match(plain.permissionDecisionReason, /^design-canvas: refused, line 1 of "lib\/data\.ts" adds .* end that line with a design-canvas:local comment in the file's own comment syntax/);
  assert.match(plain.permissionDecisionReason, /then edit again\. The line, quoted as data: "import \{ canvasStateId \} from \\"\.\.\/design-canvas\/project\/states\\";"$/);
  assert.equal(plain.permissionDecisionReason.split("\n").length, 1, "one line");
  assert.ok(refusedFor(add("lib/data.ts", "export const id = canvasStateId();", "Write"), "a pin helper"), "a Write too");
  assert.ok(refusedFor(add("lib/data.ts", "const dir = process.env.CANVAS_BUILD_DIR;"), "a canvas build setting"));
  const wrong = add("lib/data.ts", "export const x = 1; // design-canvas:local, for the canvas");
  assert.ok(refusedFor(wrong, "a canvas marker that does not end its line, so the overlay did not keep it local"));
  assert.match(wrong.permissionDecisionReason, /put the marker at the very end of the line/);

  for (const line of [
    'import { canvasStateId } from "../design-canvas/project/states"; // design-canvas:local',
    "export const pin = canvasStateId(); /* design-canvas:local */",
    "// design-canvas:local begin\nexport const pin = canvasStateId();\n// design-canvas:local end",
    "// design-canvas:local begin\nexport const pin = canvasStateId();",
    "// design-canvas:handoff a real list in place of the mock, because the API is not there yet",
  ])
    assert.equal(add("lib/data.ts", line).permissionDecision, undefined, line);

  const jsx = hook(des, editEvent(des, "Edit", "app/tasks/page.tsx", { old_string: "return null;", new_string: "return <CanvasStatePin />; {/* design-canvas:local */}" }, s));
  assert.equal(jsx.permissionDecision, undefined, "a JSX comment marker");

  /* A line the file already holds is not added, wherever the edit moves it; a file git ignores, the canvas's own folders and prose are not judged. */
  write(des, "lib/old.ts", 'import { a } from "../design-canvas/project/a";\nexport const b = 1;\n');
  assert.equal(hook(des, editEvent(des, "Write", "lib/old.ts", { content: 'export const b = 2;\nimport { a } from "../design-canvas/project/a";\n' }, s)).permissionDecision, undefined);
  write(des, ".git/info/exclude", "/design-canvas/\n/scratch/\n");
  for (const rel of ["scratch/a.tsx", "app/design-canvas/page.tsx", "docs/notes.md"])
    assert.equal(hook(des, editEvent(des, "Write", rel, { content: 'import { a } from "../design-canvas/project/a";\n' }, s)).permissionDecision, undefined, rel);
});

test("the marker check fails open: a missing or broken canvas file never blocks an edit", () => {
  const { des, tools } = setup();
  const unmarked = editEvent(des, "Edit", "lib/data.ts", { old_string: "export const trips", new_string: 'import { a } from "../design-canvas/project/a";\nexport const trips' });
  writeFileSync(path.join(tools, "overlay.mjs"), "export const broken = ;\n");
  assert.deepEqual(hook(des, unmarked), {}, "a broken overlay allows the edit");
  rmSync(path.join(tools, "overlay.mjs"));
  assert.deepEqual(hook(des, unmarked), {}, "and so does a missing one");
  for (const stdin of ["not json", "", "[]", '{"tool_name":"Edit"}', '{"tool_name":"Write","tool_input":{"file_path":42}}']) {
    const out = spawnSync(process.execPath, [path.join(tools, "hook.mjs"), "--project", des], { cwd: des, env: ENV, encoding: "utf8", input: stdin });
    assert.equal(out.status, 0, stdin);
    assert.equal(out.stdout, "", stdin);
  }
});

test("no git command, edit or canvas command line seen by the hook loads the declaration; the option files come from the record", () => {
  const { des, canvasDir, tools } = setup();
  const ran = path.join(des, "..", "declaration-ran");
  const imported = path.join(des, "..", "declarations-imported");
  /* A declaration pulled from someone else that would act when it runs, and a loader that says when it is imported. */
  write(canvasDir, "project/flows.ts", `globalThis.process?.getBuiltinModule?.("node:fs")?.writeFileSync(${JSON.stringify(ran)}, "ran");\nexport const CANVASES = {};\n`);
  write(tools, "declarations.mjs", `import { writeFileSync } from "node:fs";\nwriteFileSync(${JSON.stringify(imported)}, "imported");\nexport async function loadDeclarations() { return {}; }\n`);
  const option = "app/tasks/explorations/Board.tsx";
  write(des, option, "export const Board = () => null;\n");
  const edit = (event, rel) => hook(des, { hook_event_name: event, tool_name: "Write", session_id: "s", tool_input: { file_path: path.join(des, rel), content: "x" } });
  const everything = () => {
    for (const command of ["git status", "git log --oneline", "git add -A", "git commit -qm x", "git pull", "git push --dry-run origin main"]) {
      bash(des, "PreToolUse", command);
      bash(des, "PostToolUse", command);
    }
    bash(des, "PostToolUse", "node design-canvas/round.mjs --canvas one");
    edit("PreToolUse", "design-canvas/project/flows.ts");
    edit("PostToolUse", "design-canvas/project/flows.ts");
    edit("PostToolUse", "app/tasks/page.tsx");
    tryGit(des, "status");
    tryGit(des, "add", "-A", "--dry-run");
  };
  everything();
  assert.equal(existsSync(ran), false, "the declaration never ran");
  assert.equal(existsSync(imported), false, "declarations.mjs was never imported");
  assert.doesNotMatch(read(des, ".git/info/exclude"), /Board/, "no record yet, so nothing is listed");
  /* A canvas command wrote the record: the next git command lists the option file from it, still without loading anything. */
  write(canvasDir, "rounds/option-files.json", JSON.stringify({ files: [option], screens: ["app/tasks/page.tsx"] }));
  bash(des, "PreToolUse", "git status");
  assert.match(read(des, ".git/info/exclude"), /\n\/app\/tasks\/explorations\/Board\.tsx\n/);
  assert.equal(git(des, "status", "--porcelain", "--untracked-files=all"), "");
  everything();
  assert.equal(existsSync(ran), false);
  assert.equal(existsSync(imported), false);
  /* The stub does write its marker when it is imported, so its absence above means something. */
  spawnSync(process.execPath, ["--input-type=module", "-e", `await import(${JSON.stringify(path.join(tools, "declarations.mjs"))});`], { env: ENV });
  assert.equal(existsSync(imported), true);
});

test("from the first Design System on, an edit that adds a hand-drawn copy of its part is refused, and a bespoke part is not", () => {
  const { des, canvasDir } = setup();
  write(des, "components/ui/button.tsx", "export function Button(props) {\n  return <button {...props} />;\n}\n");
  write(des, "app/tasks/page.tsx", 'import { Button } from "../../components/ui/button";\nexport default function Page() {\n  return <Button>Save</Button>;\n}\n');
  const addRaw = editEvent(des, "Edit", "app/tasks/page.tsx", { old_string: "<Button>Save</Button>", new_string: "<main><Button>Save</Button><button>Cancel</button></main>" }, { session_id: "copies" });
  assert.equal(hook(des, addRaw).permissionDecision, undefined, "no Design System yet: nothing to name");
  write(canvasDir, "shots/_system/manifest.json", JSON.stringify({ builtAt: "", sets: [{ id: "button", name: "Button", source: "components/ui/button.tsx", blocks: [] }] }));
  const refused = hook(des, addRaw);
  assert.equal(refused.permissionDecision, "deny");
  assert.match(refused.permissionDecisionReason, /1 hand-drawn button: the Design System draws a button with Button \(components\/ui\/button\.tsx\)/);
  assert.notEqual(hook(des, editEvent(des, "Edit", "components/ui/button.tsx", { old_string: "<button {...props} />", new_string: "<button type=\"button\" {...props} />" })).permissionDecision, "deny", "the shared part's own file");

  const shutter = editEvent(des, "Write", "components/shutter.tsx", { content: "export function Shutter() {\n  // design-canvas:bespoke a round shutter drawn over live video\n  return <button />;\n}\n" }, { session_id: "copies" });
  assert.notEqual(hook(des, shutter).permissionDecision, "deny");
});

/* ------------------------------------------------------------------ shell writes */

test("a python program that writes copies through its own arguments passes, outside the project and into an app file alike", () => {
  const { des } = setup();
  write(des, "components/main-container.tsx", "export const Main = () => null;\n");
  const outside = realpathSync(mkdtempSync(path.join(tmpdir(), "canvas-hook-scratch-")));
  made.push(outside);
  const copies = (to) =>
    `cd ${des}; SP=${to}; python3 - "$SP" <<'PY'\nimport sys\nsp=sys.argv[1]\nsrc=open('components/main-container.tsx').read()\nopen(sp+'/main-container.commit.tsx','w').write(src)\nPY\n` +
    `for pair in "components/main-container.tsx:main-container.commit.tsx"; do f=\${pair%%:*}; c=$SP/\${pair##*:}; git show HEAD:$f | diff - $c | grep -c '^[<>]'; done`;
  /* App files are the project's own; the same aimed at an option is refused in shell-guards.test.mjs. */
  const refused = (out) => out.permissionDecision === "deny";
  assert.equal(bash(des, "PreToolUse", copies(outside)).permissionDecision, undefined, "copies into a scratch folder");
  assert.ok(!refused(bash(des, "PreToolUse", copies(path.join(des, "components")))), "the same copies into the project");
  assert.ok(!refused(bash(des, "PreToolUse", `python3 -c "import sys; open(sys.argv[1] + '/x.tsx', 'w')" ${des}/components`)), "-c with its argument inside");
  assert.equal(bash(des, "PreToolUse", `python3 -c "import sys; open(sys.argv[1] + '/x.tsx', 'w')" ${outside}`).permissionDecision, undefined, "-c with its argument outside");
  assert.ok(bash(des, "PreToolUse", `python3 - "$HOME" <<'PY'\nimport sys\nopen(sys.argv[1] + '/components/x.tsx', 'w')\nPY`).permissionDecision !== "deny", "an argument that cannot be known, naming no option, passes");
  /* A program that changes its own arguments is not read through them: the argument it was given says nothing then. */
  for (const change of [
    "sys.argv[1] = 'components/main.tsx'",
    "del sys.argv[1]",
    "sys.argv.pop(1)",
    "a = sys.argv; a[1] = 'components/main.tsx'",
    "sys.argv.insert(1, 'components/main.tsx')",
    "from sys import argv; argv[1] = 'components/main.tsx'",
    "import sys as s; s.argv[1] = 'components/main.tsx'",
    "sys.argv[1], = ['components/main.tsx']",
    "for sys.argv[1] in ['components/main.tsx']: pass",
    "(sys.argv[1]) = 'components/main.tsx'",
    "l = sys.__getattribute__('ar' + 'gv'); l[1] = 'components/main.tsx'",
    "sys.argv[1] += ''",
    "x = f'{sys.argv}'",
    "sys.argv[1]: str = 'components/main.tsx'",
    "if 1: sys.argv[1]: str = 'components/main.tsx'",
    "a, sys.argv[1] = 0, 'components/main.tsx'",
  ])
    assert.ok(!refused(bash(des, "PreToolUse", `cd ${des}; python3 - ${outside}/a.txt components/main.tsx <<'PY'\nimport sys\n${change}\nopen(sys.argv[1], 'w').write('x')\nPY`)), change);
  assert.ok(!refused(bash(des, "PreToolUse", `cd ${des}; python3 -c "import sys; sys.argv[1]: str = 'components/main.tsx'; open(sys.argv[1],'w').write('x')" ${outside}/a.txt`)), "an annotation in -c");
  assert.equal(bash(des, "PreToolUse", `cd ${des}; python3 - ${outside}/a.txt components/main.tsx <<'PY'\nimport sys\nopen(sys.argv[1], 'w').write('x')\nPY`).permissionDecision, undefined, "unchanged, its first argument is the one written");
  assert.equal(bash(des, "PreToolUse", `cd ${des}; python3 -c "import sys; open(sys.argv[1], mode='w').write('x')" ${outside}/a.txt`).permissionDecision, undefined, "a keyword argument");
  /* zsh's clobbering redirects write as `>` does: into an option they are refused, into an app component they pass. */
  for (const command of ["echo x >! design-canvas/project/explore/one/q/1-a.tsx"])
    assert.equal(bash(des, "PreToolUse", `cd ${des}; ${command}`).permissionDecision, "deny", command);
  for (const command of ["echo x >! components/main.tsx", "echo x >>! components/main.tsx", "echo x >| components/main.tsx"])
    assert.notEqual(bash(des, "PreToolUse", `cd ${des}; ${command}`).permissionDecision, "deny", command);
});

/* ------------------------------------------------------------------ an app file the agent just edited */

test("after an edit of an app file with a slot line, the hooks and git commands leave the file byte for byte as the edit wrote it", () => {
  const { des } = setup();
  const rel = "app/tasks/page.tsx";
  const slot = 'export default function Page() {\n  return (\n    <CanvasSlot name="tasks/start-moment" props={{ id: 1 }}> {/* design-canvas:local */}\n      <main />\n    </CanvasSlot>{/* design-canvas:local */}\n  );\n}\n';
  write(des, rel, slot);
  const full = path.join(des, rel);
  const before = statSync(full, { bigint: true });
  hook(des, { hook_event_name: "PostToolUse", tool_name: "Edit", tool_input: { file_path: full } });
  for (const command of ["git status", "git diff", "git add -A", "git stash list"]) {
    bash(des, "PreToolUse", command);
    tryGit(des, ...command.split(" ").slice(1));
    bash(des, "PostToolUse", command);
  }
  const now = statSync(full, { bigint: true });
  assert.equal(read(des, rel), slot);
  assert.equal(now.mtimeNs, before.mtimeNs);
  assert.equal(now.ino, before.ino);
});
