/**
 * Tests for the copy an install wires: `install-canvas.mjs` points the project's hook entries and the repository's overlay runner
 * at the copy of the skill it runs from, and says in one line each when they pointed at another copy.
 *
 *   node --test tool/tests/hook-r26-install.test.mjs
 *
 * What these tests prove:
 *   - Hook entries and an overlay runner that name another installed copy are rewritten to this copy, each with one line naming
 *     both folders; the hook entries of other tools in the same file stay.
 *   - A second install says nothing about another copy.
 *
 * Every project is built in its own temp folder with the machine's global git config kept out of it.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

const SKILL = realpathSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "..", ".."));
const INSTALLER = path.join(SKILL, "scripts", "install-canvas.mjs");
const { hookCommand, hookFileOf } = await import(path.join(SKILL, "scripts", "seams.mjs"));
const { runnerTarget } = await import(path.join(SKILL, "scripts", "catch-up.mjs"));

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

const LAYOUT = 'import type { ReactNode } from "react";\n\nexport default function RootLayout({ children }: { children: ReactNode }) {\n  return (\n    <html lang="en">\n      <body>{children}</body>\n    </html>\n  );\n}\n';

test("an install rewrites hook entries and an overlay runner that name another copy of the skill", () => {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), "hook-r26-install-")));
  made.push(dir);
  const repo = path.join(dir, "repo");
  for (const [file, text] of Object.entries({ "package.json": "{}\n", "app/layout.tsx": LAYOUT, "next.config.mjs": "export default {};\n", "tsconfig.json": '{ "compilerOptions": {} }\n' }))
    write(repo, file, text);
  git(dir, repo, "init", "-q", "-b", "main");
  git(dir, repo, "add", "-A");
  git(dir, repo, "commit", "-qm", "project");

  /* Another installed copy, as a plugin cache keeps one per version. */
  const other = path.join(dir, "plugins", "cache", "design-canvas", "0123456789ab");
  write(other, "tool/hook.mjs", "");
  write(other, "tool/overlay.mjs", "");
  const otherEntry = { type: "command", command: hookCommand(path.join(other, "tool", "hook.mjs")), timeout: 10 };
  const someoneElse = { type: "command", command: "echo another tool" };
  write(
    repo,
    ".claude/settings.local.json",
    JSON.stringify({ hooks: { PreToolUse: [{ matcher: "Write|Edit|MultiEdit", hooks: [otherEntry, someoneElse] }], PostToolUse: [{ matcher: "Bash", hooks: [otherEntry] }] } }, null, 2),
  );
  write(repo, ".git/design-canvas/run", `#!/bin/sh\nT='${path.join(other, "tool", "overlay.mjs")}'\nexec node "$T" "$@"\n`);

  const first = spawnSync(process.execPath, [INSTALLER, "--target", repo], { cwd: repo, env: envFor(dir), encoding: "utf8" });
  const out = first.stdout + first.stderr;
  const settings = JSON.parse(readFileSync(path.join(repo, ".claude", "settings.local.json"), "utf8"));
  const commands = Object.values(settings.hooks).flatMap((entries) => entries.flatMap((entry) => entry.hooks.map((one) => one.command)));
  const files = [...new Set(commands.map(hookFileOf).filter(Boolean))];
  assert.deepEqual(files, [path.join(SKILL, "tool", "hook.mjs")], "every canvas entry runs this copy's hook");
  assert.ok(commands.includes("echo another tool"), "another tool's hook stays");
  assert.ok(out.includes(`Canvas hooks: they ran ${path.join(other, "tool", "hook.mjs")}, another copy of the skill; they now run this copy, ${path.join(SKILL, "tool", "hook.mjs")}.`), out);

  assert.equal(runnerTarget(repo), path.join(SKILL, "tool", "overlay.mjs"), "the runner calls this copy's overlay");
  assert.ok(out.includes(`called ${path.join(other, "tool", "overlay.mjs")}, another copy of the skill; it now calls this copy, ${path.join(SKILL, "tool", "overlay.mjs")}.`), out);

  const second = spawnSync(process.execPath, [INSTALLER, "--target", repo], { cwd: repo, env: envFor(dir), encoding: "utf8" });
  assert.doesNotMatch(second.stdout + second.stderr, /another copy of the skill/);
});
