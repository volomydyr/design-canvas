/**
 * The shell write refusal (`exploreShellGuard` in hook.mjs, with shell-writes.mjs): it guards the files only the edit tools check,
 * an exploration's options, its question map and the option registry. App files are the project's own code: a shell copy or edit
 * of one passes (a port's `cp` and `git show >` copy step among them).
 *
 *   - Option, map and registry writes stay refused, whatever shape the command takes.
 *   - App files written from the shell pass.
 *   - A read-only command is no write: an `open(` in a grep pattern, or a python `open()` whose only other argument is a keyword
 *     that is not the mode, writes nothing.
 *   - A command whose every target was worked out, none of them guarded, passes even when its text names an option path.
 *   - A command with a target that cannot be worked out is judged by its text, refused when that names an option path or it runs
 *     inside an exploration's folder, with a refusal that says the target could not be told.
 *
 * Run: node --test tool/tests/shell-guards.test.mjs
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

import { shellWrites } from "../shell-writes.mjs";
import { scratchSkill } from "./skill-tools.mjs";

const TOOL = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
const write = (root, file, text) => {
  mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  writeFileSync(path.join(root, file), text);
};

const OPTION = "design-canvas/project/explore/tasks/start/1-header.tsx";
const MAP_FILE = "design-canvas/project/explore/tasks/map.json";
const REGISTRY = "design-canvas/generated/explore-options.ts";

function project() {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "shell-guards-")));
  made.push(root);
  write(root, "package.json", JSON.stringify({ name: "planner", private: true }));
  write(root, "components/ui/card.tsx", "export const Card = () => null;\n");
  write(root, "app/page.tsx", "export default function Page() {\n  return null;\n}\n");
  write(root, OPTION, "export const Option = () => null;\n");
  write(root, MAP_FILE, "{}\n");
  write(root, REGISTRY, "export {};\n");
  write(root, "transcript.jsonl", '{"type":"user","message":"Base directory for this skill: /x/skills/design-canvas"}\n');
  return root;
}

function hookWith(tool, root, command, cwd = root) {
  const run = spawnSync(process.execPath, [path.join(tool, "hook.mjs"), "--project", root], {
    input: JSON.stringify({ hook_event_name: "PreToolUse", tool_name: "Bash", transcript_path: path.join(root, "transcript.jsonl"), cwd, tool_input: { command } }),
    encoding: "utf8",
  });
  const out = run.stdout ? JSON.parse(run.stdout).hookSpecificOutput : null;
  return out?.permissionDecision === "deny" ? out.permissionDecisionReason : null;
}
const reasonOf = (root, command, cwd) => hookWith(TOOL, root, command, cwd);

test("app files are copied and edited from the shell: a port's copy step and a script's edit pass", () => {
  const root = project();
  const other = realpathSync(mkdtempSync(path.join(tmpdir(), "shell-guards-source-")));
  made.push(other);
  write(other, "app/page.tsx", "export default function Source() {\n  return null;\n}\n");
  for (const command of [
    `cp ${other}/app/page.tsx app/media/page.tsx`,
    `cp ${other}/app/page.tsx components/ui/card.tsx`,
    `git -C ${other} show "HEAD:app/page.tsx" > app/media/page.tsx`,
    "sed -i '' 's/Card/Panel/' components/ui/card.tsx",
    "python3 - <<'EOF'\np='components/ui/card.tsx'\ns=open(p).read()\nopen(p,'w').write(s.replace('Card','Panel'))\nEOF",
    "cat > components/ui/new-part.tsx <<'EOF'\nexport const Part = () => null;\nEOF",
    "echo x | tee components/ui/card.tsx",
    "for f in components/ui/*.tsx; do sed -i '' 's/a/b/' \"$f\"; done",
    `node -e "require('fs').writeFileSync(process.argv[1] + '/card.tsx', '')" components/ui`,
  ])
    assert.equal(reasonOf(root, command), null, command);
});

test("an exploration's options, question map and option registry stay refused from the shell, in every shape", () => {
  const root = project();
  const option = (reason) => /writes design-canvas\/project\/explore\/tasks\/start\/1-header\.tsx, an exploration option or its registry/.test(reason ?? "");
  for (const command of [
    `cat > ${OPTION} <<'EOF'\nx\nEOF`,
    `echo x > ${OPTION}`,
    `echo x 1>${OPTION}`,
    `echo x >! ${OPTION}`,
    `echo x | tee ${OPTION}`,
    `sed -i '' 's/a/b/' ${OPTION}`,
    `cp /dev/null ${OPTION}`,
    `cd design-canvas/project/explore/tasks/start && sed -i '' 's/a/b/' 1-header.tsx`,
    `python3 - <<'EOF'\np='${OPTION}'\nopen(p,'w').write('x')\nEOF`,
    `node -e "require('fs').writeFileSync('${OPTION}', '')"`,
    `bash -c 'echo x > ${OPTION}'`,
    `timeout 30 sed -i '' 's/a/b/' ${OPTION}`,
  ])
    assert.ok(option(reasonOf(root, command)), `${command}\n→ ${reasonOf(root, command)}`);
  assert.match(reasonOf(root, `python3 -c "open('${MAP_FILE}','w').write('{}')"`) ?? "", /an exploration's question map/);
  assert.match(reasonOf(root, `echo x > ${REGISTRY}`) ?? "", /an exploration option or its registry/);
  /* Targets this reading cannot work out, judged by the text or by the folder the command runs in. */
  for (const [command, cwd] of [
    [`find design-canvas/project/explore -name '*.tsx' -exec sed -i '' 's/a/b/' {} \\;`, root],
    [`echo x > design-canvas/project/explore/tasks/start/*.tsx`, root],
    [`python3 - <<'EOF'\nfor f in ['${OPTION}']:\n    open(f, 'w').write('')\nEOF`, root],
    [`for f in *.tsx; do sed -i '' 's/a/b/' "$f"; done`, path.join(root, "design-canvas/project/explore/tasks/start")],
    [`cd design-canvas/project/explore/tasks/start && for f in *.tsx; do sed -i '' 's/a/b/' "$f"; done`, root],
    [`cd design-canvas && cd project/explore/tasks/start && python3 - <<'EOF'\nimport glob\nfor f in glob.glob('*.tsx'):\n    open(f, 'w').write('')\nEOF`, root],
    [`python3 - <<'EOF'\nimport glob\nfor f in glob.glob('*.tsx'):\n    open(f, 'w').write('')\nEOF`, path.join(root, "design-canvas/project/explore/tasks")],
    /* A link made by the same command can lead a plain path into an exploration. */
    [`ln -s design-canvas/project/explore/tasks/start opt && echo x > opt/1-header.tsx`, root],
  ]) {
    const reason = reasonOf(root, command, cwd);
    assert.ok(reason, `refused: ${command}`);
    assert.doesNotMatch(reason, /app component/, command);
  }
});

test("no refusal names an app component, and an option's refusal points to the edit tools, where its check runs", () => {
  const root = project();
  const reason = reasonOf(root, `echo x > ${OPTION}`);
  assert.match(reason, /Write the file with the Write or Edit tool: the option check runs there/);
  const unknown = reasonOf(root, `python3 - <<'EOF'\nfor f in ['${OPTION}']:\n    open(f, 'w').write('')\nEOF`);
  assert.match(unknown, /could not tell which file/);
  assert.doesNotMatch(unknown, /app component/);
});

test("a read-only command is no write: an open( in a grep pattern, or a python open() with a keyword that is not the mode", () => {
  const root = project();
  for (const command of [
    `grep -n "confirmDialog.open({" ${OPTION}`,
    `grep -rn "open(" design-canvas/project/explore | head -5`,
    `python3 -c "print(open('${MAP_FILE}', errors='ignore').read())"`,
    `python3 -c "print(open('${MAP_FILE}').read())"`,
    `python3 - <<'EOF'\nimport json\nprint(json.load(open('${MAP_FILE}', encoding='utf8')))\nEOF`,
  ])
    assert.equal(reasonOf(root, command), null, command);
  /* The reading of the files a command writes agrees. */
  assert.deepEqual(shellWrites(`grep -n "confirmDialog.open({" ${OPTION}`, { cwd: root }).writes, []);
  assert.deepEqual(shellWrites(`python3 -c "print(open('a.json', errors='ignore').read())"`, { cwd: root }).writes, []);
  /* A mode that writes, or one that cannot be read, is still a write. */
  assert.ok(reasonOf(root, `python3 -c "open('${OPTION}', mode='w').write('x')"`));
  assert.ok(reasonOf(root, `python3 -c "m='w'; open('${OPTION}', m, encoding='utf8').write('x')"`));
});

test("every target worked out and none guarded: the command passes, even when its text names an option path", () => {
  const root = project();
  for (const command of [
    `python3 - <<'EOF'\np='docs/README.md'\ns='see ${OPTION}'\nopen(p,'w').write(s)\nEOF`,
    `p="STATUS.md"; python3 -c "open('STATUS.md','w').write('${OPTION} is done')"`,
    `echo "${OPTION} is done" >> notes.md`,
    `node -e "console.log(require('${path.join(root, MAP_FILE)}'))"`,
  ])
    assert.equal(reasonOf(root, command), null, command);
});

test("the text reading, used when the precise reading cannot load, judges option paths only and reads open's mode by name", () => {
  const root = project();
  const outside = realpathSync(mkdtempSync(path.join(tmpdir(), "shell-guards-skill-")));
  made.push(outside);
  const textOnly = scratchSkill(outside);
  writeFileSync(path.join(textOnly, "shell-writes.mjs"), "throw new Error('no reading');\n");
  const before = (command) => hookWith(textOnly, root, command);
  assert.ok(before(`echo x > ${OPTION}`), "an option write");
  assert.ok(before(`python3 - <<'EOF'\np='${OPTION}'\nopen(p,'w').write('x')\nEOF`), "a write through a variable, judged by the whole command");
  assert.equal(before("echo x > components/ui/card.tsx"), null, "an app file");
  assert.equal(before(`python3 -c "print(open('${MAP_FILE}', errors='ignore').read())"`), null, "a read with a keyword argument");
});

/* The shapes the app-file tests in explore.test.mjs and hook.test.mjs used to prove the reading with, aimed at an option now. */
test("the reading's shapes, aimed at an option: wrappers, folders, variables, globs, links, comments and a program's own arguments", () => {
  const root = project();
  const outside = realpathSync(mkdtempSync(path.join(tmpdir(), "shell-guards-outside-")));
  made.push(outside);
  const dir = "design-canvas/project/explore/tasks/start";
  const refused = (command, cwd) => reasonOf(root, command, cwd) !== null;
  for (const command of [
    /* Behind any wrapper, after a cd, through a variable, a loop, a program, find, bash -c and pathlib. */
    `timeout 30 sed -i '' 's/a/b/' ${OPTION}`,
    `timeout -s KILL 5 tee ${OPTION} < /dev/null`,
    `nice -n 5 cp /dev/null ${OPTION}`,
    `stdbuf -oL tee ${OPTION}`,
    `sudo -u nobody sed -i '' 's/a/b/' ${OPTION}`,
    `env -i PATH=/usr/bin sed -i '' 's/a/b/' ${OPTION}`,
    `env -C ${path.join(root, dir)} sed -i '' 's/a/b/' 1-header.tsx`,
    `flock /tmp/canvas.lock -c 'echo x > ${OPTION}'`,
    `cd ${dir} && sed -i '' -e 's/a|b/c/' 1-header.tsx`,
    `cd ${path.dirname(root)} && sed -i '' 's/x/y/' ${path.basename(root)}/${OPTION}`,
    `F=${OPTION}; echo x > "$F"`,
    `python3 - <<'EOF'\nfrom pathlib import Path\n(Path('${dir}') / '1-header.tsx').write_text('x')\nEOF`,
    /* Targets this reading cannot work out, refused by the text reading. */
    `echo x > ${dir}/*.tsx`,
    `echo x > ${dir}/{1-header,2-footer}.tsx`,
    `echo x > ${dir}/1-header.ts{x,}`,
    `echo x > ${dir}/1-header.ts?`,
    `echo x > ${dir}/1-header.$NOT_SET`,
    `echo x > "$(echo ${dir}/1-header).tsx"`,
    `echo x > /tmp/../${path.relative("/", root)}/${OPTION}`,
    `git show HEAD:${OPTION} | tee ${OPTION}`,
    `ln -s ${path.join(root, dir)} ${outside}/c && echo x > ${outside}/c/1-header.tsx`,
    `python3 - <<'EOF'\nimport os\nos.symlink('${path.join(root, dir)}', '${outside}/d')\nopen('${outside}/d/1-header.tsx', 'w').write('x')\nEOF`,
    `node -e "const out = process.argv[1]; require('fs').writeFileSync(require('path').join(out, '${OPTION}'), '')"`,
    `deno eval "require('fs').writeFileSync('${OPTION}', '')"`,
    /* A comment or a docstring never moves the target out. */
    `python3 - <<'EOF'\nx = '${OPTION}'  # ; x = '${outside}/notes.md'\nopen(x, 'w').write('')\nEOF`,
    `node - <<'EOF'\nlet x = "${OPTION}"; /* ; x = "${outside}/notes.md" */\nrequire("fs").writeFileSync(x, String())\nEOF`,
    `python3 - <<'EOF'\nx = '${OPTION}'\n"""\nx = '${outside}/notes.md'\n"""\nopen(x, 'w').write('')\nEOF`,
    `node - <<'EOF'\nlet x = "${OPTION}";\n/*\nx = "${outside}/notes.md"\n*/\nrequire("fs").writeFileSync(x, String())\nEOF`,
    `python3 - <<'EOF'\nx = '${OPTION}'\nn = 7 // 2; s = """\nx = '${outside}/notes.md'\n"""\nopen(x, 'w').write('')\nEOF`,
    `node - <<'EOF'\nlet x = "${OPTION}"; /* ; x = "${outside}/notes.md" */\nrequire("fs").writeFileSync(x, "")\nEOF`,
    /* One write call never hides the next one, and an escaped quote never makes a first argument look like one plain path. */
    `node - <<'EOF'\nconst fs = require("fs"); const p = process.argv[2] + "/${OPTION}"; fs.writeFileSync("${outside}/notes.md", ""); fs.writeFileSync(p, "")\nEOF`,
    `node - <<'EOF'\nconst p = process.argv[2] + "/${OPTION}";\nrequire("fs").writeFileSync("${outside}/x\\\\", " + p, "")\nEOF`,
    /* A redirect into a quoted path. */
    `cat > "${OPTION}" <<'EOF'\nx\nEOF`,
    /* zsh's clobbering redirects. */
    `echo x >>! ${OPTION}`,
    `echo x >| ${OPTION}`,
    /* An open whose arguments hold a quote in a comment. */
    `python3 - <<'EOF'\nf = open('${OPTION}',  # it's the option\n    'w')\nEOF`,
  ])
    assert.ok(refused(command), command);
  /* A program that changes its own arguments is not read through them. */
  for (const change of [
    "sys.argv[1] = 'OPTION'",
    "del sys.argv[1]",
    "sys.argv.pop(1)",
    "a = sys.argv; a[1] = 'OPTION'",
    "sys.argv.insert(1, 'OPTION')",
    "from sys import argv; argv[1] = 'OPTION'",
    "import sys as s; s.argv[1] = 'OPTION'",
    "sys.argv[1], = ['OPTION']",
    "for sys.argv[1] in ['OPTION']: pass",
    "(sys.argv[1]) = 'OPTION'",
    "l = sys.__getattribute__('ar' + 'gv'); l[1] = 'OPTION'",
    "sys.argv[1] += ''",
    "x = f'{sys.argv}'",
    "sys.argv[1]: str = 'OPTION'",
    "if 1: sys.argv[1]: str = 'OPTION'",
    "a, sys.argv[1] = 0, 'OPTION'",
  ].map((one) => one.replace("OPTION", OPTION)))
    assert.ok(refused(`python3 - ${outside}/a.txt ${OPTION} <<'PY'\nimport sys\n${change}\nopen(sys.argv[1], 'w').write('x')\nPY`), change);
  assert.ok(refused(`python3 -c "import sys; open(sys.argv[1] + '/1-header.tsx', 'w')" ${path.join(root, dir)}`), "-c with its argument inside");
  assert.equal(reasonOf(root, `python3 -c "import sys; open(sys.argv[1] + '/1-header.tsx', 'w')" ${outside}`), null, "-c with its argument outside");
  assert.equal(reasonOf(root, `python3 - ${outside}/a.txt ${OPTION} <<'PY'\nimport sys\nopen(sys.argv[1], 'w').write('x')\nPY`), null, "its first argument is the one written");
  /* The same words run outside the project write outside it; an exploration archived out of the project passes. */
  mkdirSync(path.join(outside, dir), { recursive: true });
  assert.equal(reasonOf(root, `echo x > ${OPTION}`, outside), null);
  assert.equal(reasonOf(root, `mv design-canvas/project/explore/tasks ${outside}/`), null);
  assert.equal(reasonOf(root, `git show HEAD:${OPTION} > ${outside}/option-base.tsx`), null);
});

/* The comments guard: the edit tools and the signing key are refused, and so is a direct call to the comments server, whose writes
   the server signs itself. Every other shell command on the review files passes: a read, git, a script, an assignment, and a shell
   write, which the next read puts back from the history (comments-restore.test.mjs). */
test("the comments guard refuses an edit, the signing key and a call to the comments server, and nothing else from the shell", () => {
  const root = project();
  write(root, "design-canvas/comments/one.json", JSON.stringify({ comments: [] }));
  const reviewer = /the reviewer's comments are written only by the canvas/;
  const edit = (tool_name, tool_input) => {
    const run = spawnSync(process.execPath, [path.join(TOOL, "hook.mjs"), "--project", root], { input: JSON.stringify({ hook_event_name: "PreToolUse", tool_name, tool_input }), encoding: "utf8" });
    return run.stdout ? JSON.parse(run.stdout).hookSpecificOutput.permissionDecisionReason : null;
  };
  assert.match(edit("Write", { file_path: path.join(root, "design-canvas/comments/one.json"), content: "{}" }) ?? "", reviewer);
  assert.match(edit("Edit", { file_path: path.join(root, "design-canvas/comments/one.json"), old_string: "[]", new_string: "[1]" }) ?? "", reviewer);
  assert.match(reasonOf(root, "cat ~/.config/design-canvas/parity-secret") ?? "", /signing key/);
  for (const command of [
    `curl -X DELETE "http://localhost:4100/api/design-canvas/comments?canvas=one&id=c1" -H "sec-fetch-site: same-origin"`,
    `curl -s -X PATCH localhost:4100/api/design-canvas/comments?canvas=one -H 'content-type: application/json' -d '{"id":"c1","reopen":true}'`,
    `curl -s "http://127.0.0.1:4100/api/design-canvas/comments?canvas=one"`,
    `node -e "fetch('http://localhost:4100/api/design-canvas/comments?canvas=one', { method: 'PATCH' })"`,
    `python3 -c "import urllib.request as u; u.urlopen(u.Request('http://localhost:4100/api/design-canvas/comments?canvas=one', method='DELETE'))"`,
    `U=http://localhost:4100; curl -X POST "$U/api/design-canvas/comments?canvas=one" -d '{}'`,
  ])
    assert.match(reasonOf(root, command) ?? "", reviewer, command);
  for (const command of [
    "cat design-canvas/comments/one.json",
    "sed -n 1,20p design-canvas/comments/one.json",
    `python3 -c "import json; print(json.load(open('design-canvas/comments/one.json')))"`,
    "git diff --stat design-canvas/comments/",
    "git -C design-canvas/comments/.history log --oneline",
    "P=design-canvas; ls $P/comments/ | sort",
    "stat design-canvas/comments/one.json; less design-canvas/comments/one.json",
    "cp design-canvas/comments/one/c61.png /tmp/c61.png",
    "magick design-canvas/comments/one/c61.png -crop 100x100+0+0 /tmp/c61-crop.png",
    "echo '{}' > design-canvas/comments/one.json",
    "cp design-canvas/comments/.history/one.json design-canvas/comments/one.json",
    `python3 -c "open('design-canvas/comments/one.json','w').write('{}')"`,
    "cd design-canvas/comments && echo '{}' > one.json",
  ])
    assert.equal(reasonOf(root, command), null, command);
});
