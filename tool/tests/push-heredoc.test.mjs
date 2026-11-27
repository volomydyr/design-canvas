/**
 * A command line whose commit message is a heredoc: the heredoc's body is the message, not commands (`gitCommands`). The push
 * guard reads no such forms: every line here that runs git and mentions push is in its scope (`mentionsPush`) and gets the full
 * scan of every branch (tool/tests/push-blunt.test.mjs runs them against a repository).
 *
 *   node --test tool/tests/push-heredoc.test.mjs
 */
import assert from "node:assert/strict";
import { test } from "node:test";

const { gitCommands, mentionsPush } = await import("../overlay.mjs");
const subs = (line) => gitCommands(line).map((one) => [one.sub, ...one.args].join(" "));

const COMMITTED_THEN_PUSHED = [
  "git add -u && git commit -q -F - <<'EOF'",
  "Tasks: the window's scrim, and Add Unit Cost's field (P-81)",
  "",
  "Co-Authored-By: Someone <someone@example.com>",
  "EOF",
  'echo "commit exit $?"; git log --oneline -1; git push origin feature/tasks 2>&1 | tail -4 | cut -c1-200; git ls-remote --heads origin feature/tasks',
].join("\n");

test("a push after a quoted heredoc is read with its branch, and the line is in the push guard's scope", () => {
  assert.equal(mentionsPush(COMMITTED_THEN_PUSHED), true);
  assert.deepEqual(subs(COMMITTED_THEN_PUSHED), ["add -u", "commit -q -F -", "log --oneline -1", "push origin feature/tasks", "ls-remote --heads origin feature/tasks"]);
});

test("a <<- heredoc, a double-quoted and a bare delimiter end where the shell ends them", () => {
  assert.deepEqual(subs("git commit -F - <<-\"END\"\n\tit's done\n\tEND\ngit push origin main"), ["commit -F -", "push origin main"]);
  assert.deepEqual(subs("git commit -F - <<END\nit is done\nEND\ngit push origin main"), ["commit -F -", "push origin main"]);
});

test("an unquoted heredoc whose body runs a push is in scope", () => {
  assert.equal(mentionsPush("cat <<END\n$(git push origin --all)\nEND"), true);
});

test("a substitution elsewhere on the line changes nothing: a push is in scope", () => {
  assert.equal(mentionsPush('git push origin feature/tasks; echo "lines: $(git grep -l x HEAD -- . | wc -l)"'), true);
  assert.equal(mentionsPush(COMMITTED_THEN_PUSHED + '; echo "n: $(git grep -l x HEAD | wc -l)"'), true);
});

test("a substitution that can push, or that feeds the push's own words, is in scope", () => {
  assert.equal(mentionsPush("git log -1; echo $(git push origin --all)"), true, "a push inside a substitution");
  assert.equal(mentionsPush("git push origin $(git branch --show-current)"), true, "the push's own refspec");
  assert.equal(mentionsPush("git push origin `git rev-parse --abbrev-ref HEAD`"), true, "a backtick refspec");
  assert.equal(mentionsPush("x=$(git $cmd); git push origin main"), true, "a git whose subcommand cannot be read");
  assert.equal(mentionsPush("git push origin 'main"), true, "a quote left open");
  assert.equal(mentionsPush("bash -c 'git push origin main'"), true, "a line handed to another shell");
  assert.equal(mentionsPush("git push origin main"), true);
});

test("what the security review found is in scope: a shift taken for a heredoc, a quoted <<, a wrapped shell, a variable fed by a substitution", () => {
  assert.equal(mentionsPush("echo $((1<<2))\ngit push origin leak $(echo x)"), true, "an arithmetic shift hides no line");
  assert.equal(mentionsPush("echo $((1<<2))\ngit push origin leak"), true, "a body that holds git, or never closes, is unreadable");
  assert.equal(mentionsPush("echo \"<<'EOF'\"\ngit push origin main $(echo leak)\nEOF"), true, "a << inside quotes opens no heredoc");
  for (const line of ["env -i bash -c 'git push origin leak'", "sudo bash -c 'git push origin leak'", "xargs sh -c 'git push origin leak' < f", "{ bash -c 'git push origin leak'; }", "timeout 5 bash -c 'git push origin leak'", "nice -n 5 sh -c 'git push origin leak'"])
    assert.equal(mentionsPush(line), true, line);
  assert.equal(mentionsPush("b=$(git branch --show-current); git push origin $b"), true, "a variable fed by a substitution");
  assert.equal(mentionsPush('git push origin "$@"; echo $(date)'), true, "a positional expansion beside a substitution");
});

test("an assignment's shift beside a push is in scope, and a quoted script that runs git but no push is not", () => {
  assert.equal(mentionsPush('let x=1<<"2"\ngit push origin leak\n2'), true);
  assert.equal(mentionsPush("python3 - <<'EOF'\nimport subprocess\nsubprocess.run([\"git\", \"show\", \"HEAD\"])\nEOF"), false);
});

test("the second security review's cases are in scope, and so is a commit message that mentions a push", () => {
  assert.equal(mentionsPush('echo $[1<<"2"]\ngit push origin leak\n2'), true, "an arithmetic $[ ]");
  assert.equal(mentionsPush('echo ${x:1<<"2"}\ngit push origin leak\n2'), true, "inside ${ }");
  assert.equal(mentionsPush("python3 - <<'EOF'\nimport subprocess\nsubprocess.run(['git', 'push', 'origin', 'leak'])\nEOF\ngit status"), true, "a script that pushes");
  assert.equal(mentionsPush("git commit -F - <<'EOF'\nPush the button\nEOF\ngit push origin main"), true, "a commit message that mentions a push");
});
