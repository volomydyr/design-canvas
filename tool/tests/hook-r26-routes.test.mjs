/**
 * Tests for where `tool/hook.mjs` finds its project, how its two routes share an event, and the capture source guard.
 *
 *   node --test tool/tests/hook-r26-routes.test.mjs
 *
 * What these tests prove:
 *   - A session started in a parent folder that holds no canvas, working in `worktrees/x/` that does, gets the canvas's rules: a
 *     hand-written canvas file there is refused, by the plugin's route and by an entry without `--project`; a snap run attached to
 *     a Bash call that changes into the worktree, or names it with `--project`, is refused too. The same call with nothing that
 *     reaches a canvas passes, and so does a file in the parent folder.
 *   - A copy of the skill (a `design-canvas/` folder holding SKILL.md) above the edited file is never taken for a project.
 *   - The plugin route stands aside when an install's entry in the session's project settings runs the hook for that event, and
 *     acts when that entry's hook file is gone or its matcher does not take the tool.
 *   - The plugin's hooks.json keeps its module and names hook.mjs with `--plugin` for the same events and tools the install wires.
 *   - "captureFrom": "dev" added to a canvas folder's settings.json is refused, by Write, Edit and a shell write, with a line that
 *     names snap's --capture-from dev; any other edit of settings.json passes, and so does an edit that keeps a setting already there.
 *   - `snap.mjs --capture-from dev` writes the setting itself (and `build` takes it out), keeping the other settings; without an
 *     "appUrl", or with another value, it stops in one line before anything else and writes nothing.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

const TOOL = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const SKILL = path.join(TOOL, "..");
const HOOK = path.join(TOOL, "hook.mjs");
const { hookCommand } = await import(path.join(SKILL, "scripts", "seams.mjs"));

const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

/** A parent folder with no canvas, holding `worktrees/x/`, a project with one. */
function parentWithWorktree() {
  const parent = realpathSync(mkdtempSync(path.join(tmpdir(), "hook-r26-")));
  made.push(parent);
  const project = path.join(parent, "worktrees", "x");
  mkdirSync(path.join(project, "design-canvas", "project", "canvases"), { recursive: true });
  writeFileSync(path.join(project, "design-canvas", "settings.json"), '{\n  "appUrl": "http://localhost:3000"\n}\n');
  mkdirSync(path.join(project, ".git"));
  mkdirSync(path.join(parent, "framework"), { recursive: true });
  return { parent, project };
}

/** The hook as Claude Code runs it: the event on stdin, the session's folder in the environment and as the working folder. */
function hook(input, { args = ["--plugin"], session }) {
  const env = { ...process.env, CLAUDE_PROJECT_DIR: session };
  const run = spawnSync(process.execPath, [HOOK, ...args], { input: JSON.stringify({ cwd: session, ...input }), cwd: session, env, encoding: "utf8" });
  assert.equal(run.status, 0);
  return run.stdout ? JSON.parse(run.stdout) : null;
}
const denied = (out) => out?.hookSpecificOutput?.permissionDecision === "deny" ? out.hookSpecificOutput.permissionDecisionReason : null;

const handWritten = (file) => ({ hook_event_name: "PreToolUse", tool_name: "Write", tool_input: { file_path: file, content: "export default { flows: [] };\n" } });
const snapRun = (command) => ({ hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command } });

test("a session in a parent folder gets the canvas rules for a file inside a worktree that holds design-canvas/", () => {
  const { parent, project } = parentWithWorktree();
  const file = path.join(project, "design-canvas", "project", "canvases", "orders.ts");
  assert.match(denied(hook(handWritten(file), { session: parent })) ?? "", /a canvas starts from the one command/);
  assert.match(denied(hook(handWritten(file), { args: [], session: parent })) ?? "", /a canvas starts from the one command/);
  /* The relative spelling, against the session's folder. */
  assert.match(denied(hook(handWritten("worktrees/x/design-canvas/project/canvases/orders.ts"), { session: parent })) ?? "", /a canvas starts from the one command/);
  assert.equal(hook({ ...handWritten(path.join(parent, "framework", "notes.ts")) }, { session: parent }), null, "a file outside every canvas project passes");
});

test("a session in a parent folder gets the canvas rules for a Bash call that works in the worktree", () => {
  const { parent } = parentWithWorktree();
  const snap = `node ${path.join(TOOL, "snap.mjs")} --canvas orders`;
  assert.match(denied(hook(snapRun(`cd worktrees/x && ${snap}`), { session: parent })) ?? "", /snap\.mjs can run longer/);
  assert.match(denied(hook(snapRun(`cd "worktrees/x" ; ${snap}`), { session: parent })) ?? "", /snap\.mjs can run longer/);
  assert.match(denied(hook(snapRun(`${snap} --project worktrees/x`), { session: parent })) ?? "", /snap\.mjs can run longer/);
  assert.match(denied(hook(snapRun(`${snap} --project=worktrees/x`), { session: parent })) ?? "", /snap\.mjs can run longer/);
  assert.match(denied(hook({ ...snapRun(snap), cwd: path.join(parent, "worktrees", "x", "src") }, { session: parent })) ?? "", /snap\.mjs can run longer/, "the working folder is inside the worktree");
  assert.equal(hook(snapRun(snap), { session: parent }), null, "nothing in the call reaches a canvas");
  assert.equal(hook(snapRun(`cd framework && ${snap}`), { session: parent }), null);
});

test("a copy of the skill above the edited file is not a project", () => {
  const home = realpathSync(mkdtempSync(path.join(tmpdir(), "hook-r26-home-")));
  made.push(home);
  mkdirSync(path.join(home, "design-canvas", "project", "canvases"), { recursive: true });
  writeFileSync(path.join(home, "design-canvas", "SKILL.md"), "---\nname: design-canvas\n---\n");
  writeFileSync(path.join(home, "design-canvas", "settings.json"), "{}\n");
  mkdirSync(path.join(home, "notes"));
  assert.equal(hook(handWritten(path.join(home, "notes", "orders.ts")), { session: path.join(home, "notes") }), null);
});

test("the plugin route stands aside while an install's entry runs the hook, and acts when it would not", () => {
  const { project } = parentWithWorktree();
  const file = path.join(project, "design-canvas", "project", "canvases", "orders.ts");
  const settings = (hookFile, matcher = "Write|Edit|MultiEdit") => {
    mkdirSync(path.join(project, ".claude"), { recursive: true });
    writeFileSync(
      path.join(project, ".claude", "settings.local.json"),
      JSON.stringify({ hooks: { PreToolUse: [{ matcher, hooks: [{ type: "command", command: hookCommand(hookFile), timeout: 10 }] }] } }),
    );
  };
  settings(HOOK);
  assert.equal(hook(handWritten(file), { session: project }), null, "the install's entry runs: the plugin's call does nothing");
  assert.match(denied(hook(handWritten(file), { args: ["--project", project], session: project })) ?? "", /a canvas starts from the one command/, "the install's entry itself refuses");
  settings(path.join(project, "gone", "tool", "hook.mjs"));
  assert.match(denied(hook(handWritten(file), { session: project })) ?? "", /a canvas starts from the one command/, "an entry whose hook file is gone runs nothing");
  settings(HOOK, "Bash");
  assert.match(denied(hook(handWritten(file), { session: project })) ?? "", /a canvas starts from the one command/, "an entry for other tools does not cover a Write");
});

test("the plugin's hooks.json keeps its module and wires hook.mjs for the events the install wires", () => {
  const plugin = JSON.parse(readFileSync(path.join(SKILL, "hooks", "hooks.json"), "utf8"));
  assert.deepEqual(plugin.modules, ["./canvas-mod.tsx"]);
  const wired = (event) => plugin.hooks[event].map((entry) => [entry.matcher, entry.hooks.map((one) => one.command)]);
  for (const [, commands] of [...wired("PreToolUse"), ...wired("PostToolUse")])
    for (const command of commands) assert.match(command, /node "\$\{CLAUDE_PLUGIN_ROOT\}\/tool\/hook\.mjs" --plugin 2>\/dev\/null; exit 0$/);
  assert.deepEqual(wired("PreToolUse").map(([matcher]) => matcher), ["Bash", "Write|Edit|MultiEdit", "Read|Agent|Task"]);
  assert.deepEqual(wired("PostToolUse").map(([matcher]) => matcher), ["Bash|Write|Edit|MultiEdit|Read"]);
});

test('"captureFrom": "dev" written into a canvas folder\'s settings.json is refused; other settings edits pass', () => {
  const { parent, project } = parentWithWorktree();
  const settingsFile = path.join(project, "design-canvas", "settings.json");
  const before = readFileSync(settingsFile, "utf8");
  const edit = (old_string, new_string) => ({ hook_event_name: "PreToolUse", tool_name: "Edit", tool_input: { file_path: settingsFile, old_string, new_string } });
  const refusal = /"captureFrom": "dev" is never set .*production build it makes, and snap itself switches to the dev server when the build fails\. If a page works only on the dev server, run snap with --capture-from dev; otherwise leave it, the run builds the app$/;

  assert.match(denied(hook(edit('"appUrl": "http://localhost:3000"', '"appUrl": "http://localhost:3000",\n  "captureFrom": "dev"'), { session: parent })) ?? "", refusal);
  assert.match(denied(hook({ hook_event_name: "PreToolUse", tool_name: "Write", tool_input: { file_path: settingsFile, content: '{ "appUrl": "http://localhost:3000", "captureFrom":"dev" }\n' } }, { session: parent })) ?? "", refusal);
  assert.equal(hook(edit("3000", "3001"), { session: parent }), null, "another edit of settings.json passes");
  assert.equal(hook(edit('"appUrl": "http://localhost:3000"', '"appUrl": "http://localhost:3000",\n  "captureFrom": "build"'), { session: parent }), null);

  const shell = (command) => hook({ hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command } }, { session: parent });
  assert.match(denied(shell(`cd worktrees/x && node -e "const fs=require('fs');const f='design-canvas/settings.json';const s=JSON.parse(fs.readFileSync(f,'utf8'));s.captureFrom='dev';fs.writeFileSync(f,JSON.stringify(s))"`)) ?? "", refusal);
  assert.match(denied(shell(`cd worktrees/x && echo '{"appUrl":"http://localhost:3000","captureFrom":"dev"}' > design-canvas/settings.json`)) ?? "", refusal);
  assert.match(denied(shell(`cd worktrees/x && jq '.captureFrom = "dev"' design-canvas/settings.json > s.tmp && mv s.tmp design-canvas/settings.json`)) ?? "", refusal);
  assert.equal(shell(`cd worktrees/x && grep -n '"captureFrom": "dev"' design-canvas/settings.json`), null, "a read passes");
  assert.equal(shell(`cd worktrees/x && echo '{"appUrl":"http://localhost:3001"}' > design-canvas/settings.json`), null, "a shell write without the setting passes");

  /* The setting already there (snap wrote it): an edit that keeps it passes. */
  writeFileSync(settingsFile, '{\n  "appUrl": "http://localhost:3000",\n  "captureFrom": "dev"\n}\n');
  assert.equal(hook(edit("3000", "3001"), { session: parent }), null);
  writeFileSync(settingsFile, before);
});

test("snap's --capture-from writes the setting itself, and stops in one line when it cannot", async () => {
  const { project } = parentWithWorktree();
  const canvasDir = path.join(project, "design-canvas");
  const settingsFile = path.join(canvasDir, "settings.json");
  const { writeCaptureFrom } = await import(path.join(TOOL, "snap.mjs"));
  writeFileSync(settingsFile, '{\n  "appUrl": "http://localhost:3000",\n  "locales": ["en"]\n}\n');
  assert.equal(writeCaptureFrom(canvasDir, "dev"), null);
  assert.deepEqual(JSON.parse(readFileSync(settingsFile, "utf8")), { appUrl: "http://localhost:3000", locales: ["en"], captureFrom: "dev" });
  assert.equal(writeCaptureFrom(canvasDir, "build"), null);
  assert.deepEqual(JSON.parse(readFileSync(settingsFile, "utf8")), { appUrl: "http://localhost:3000", locales: ["en"] });

  /* As a command: the flag is read before anything else runs. */
  const snap = (...args) => spawnSync(process.execPath, [path.join(TOOL, "snap.mjs"), "--project", project, ...args], { cwd: project, encoding: "utf8", timeout: 60000 });
  writeFileSync(settingsFile, "{}\n");
  const noAddress = snap("--capture-from", "dev");
  assert.equal(noAddress.status, 2);
  assert.match(noAddress.stderr, /^snap: --capture-from dev photographs the dev server at "appUrl", and design-canvas\/settings\.json has none/m);
  const wrong = snap("--capture-from", "development");
  assert.equal(wrong.status, 2);
  assert.match(wrong.stderr, /^snap: --capture-from takes dev .* or build/m);
  assert.equal(readFileSync(settingsFile, "utf8"), "{}\n", "nothing written");
});
