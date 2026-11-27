/**
 * Tests for two hook refusals: the person's own words stay out of what a repository shares, and a canvas local line reads the
 * page address only through the states file's helpers.
 *
 *   node --test tool/tests/privacy-and-settings.test.mjs
 *
 * What these tests prove:
 *   - The person's messages are read from the transcript's end: typed messages count; tool results, a skill's text, task
 *     notifications, a subagent's prompt, the harness's wrappers and text the person put in quotes or backticks do not.
 *   - An edit that adds 12 or more of their words in a row to a file git tracks, or would commit, is refused, naming the file and
 *     the first words; the same edit into a file git ignores (the canvas folder) passes; 11 words in a row, a short shared phrase
 *     and words the file already held pass.
 *   - A shell command that writes such a copy into a tracked file is refused and one that writes it into the canvas folder passes;
 *     a `git commit` whose message holds a copy is refused, by -m or by the file -F names, and a neutral message passes.
 *   - A design-canvas:local line in app code that reads the canvas parameter from the page address is refused, naming
 *     canvasCapturing() and canvasStateId(), also when the same line calls a helper; a line whose every read goes through a
 *     helper, an unmarked line, the freeze of traps.md trap 16, the canvas's own folders and a line the file already held pass.
 *   - A long transcript is read within its bound, and a broken guard module allows the edit.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { canvasParamReads } from "../overlay.mjs";
import { copiedRun, ownWords, personMessages, personRuns, RUN, wordsOf } from "../privacy-guard.mjs";
import { scratchSkill } from "./skill-tools.mjs";

const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
const ENV = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
const git = (cwd, ...args) => execFileSync("git", ["-c", "commit.gpgsign=false", ...args], { cwd, env: ENV, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const write = (root, file, text) => {
  mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  writeFileSync(path.join(root, file), text);
};
const read = (root, file) => readFileSync(path.join(root, file), "utf8");

/* A note the person typed, 20 words, and a second message holding a quoted label and a code span. */
const NOTE = "the second row keeps jumping when the panel opens so pin its height before the photo loads and check again";
const NOTE_WORDS = NOTE.split(" ");
const QUOTED = 'set the title to "Add photos so every visitor sees each detail before they decide to keep the piece" please';
const TOOL_OUTPUT = "the build finished with three warnings about unused imports in the header file and two more in the footer file";
const NOTIFIED = "a background task reported that every frame of the round was captured and the contact sheet was written";
const PROMPT = "a subagent prompt that the person never typed holds these twelve words and a few more after them";

const said = (uuid, content) => ({ type: "user", uuid, origin: { kind: "human" }, message: { role: "user", content } });
const ENTRIES = [
  { type: "user", isMeta: true, message: { content: [{ type: "text", text: "Base directory for this skill: /x/design-canvas" }] } },
  { type: "user", isSidechain: true, message: { role: "user", content: PROMPT } },
  said("u1", `${NOTE}<system-reminder>a reminder the harness added with many words that are not the person's at all here</system-reminder>`),
  { type: "assistant", uuid: "a1", message: { role: "assistant", content: [{ type: "tool_use", id: "t1", name: "Bash", input: { command: "npm run build" } }] } },
  { type: "user", uuid: "r1", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: TOOL_OUTPUT }] } },
  { type: "user", uuid: "n1", origin: { kind: "task-notification" }, message: { role: "user", content: `<task-notification>${NOTIFIED}</task-notification>` } },
  said("u2", [{ type: "text", text: QUOTED }]),
];
function transcript(dir, entries = ENTRIES) {
  const file = path.join(dir, "session.jsonl");
  writeFileSync(file, entries.map((one) => JSON.stringify(one)).join("\n") + "\n");
  return file;
}

/** A project with one tracked app file, the canvas folder ignored as the install leaves it, and the tools from a skill copy. */
function project() {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), "canvas-privacy-")));
  made.push(dir);
  const root = path.join(dir, "app");
  write(root, "lib/data.ts", "export const trips = [];\nexport const count = 0;\n");
  write(root, "app/list/page.tsx", "export default function Page() {\n  return null;\n}\n");
  git(root, "init", "-q", "-b", "main");
  git(root, "add", "-A");
  git(root, "commit", "-qm", "project");
  write(root, ".git/info/exclude", "/design-canvas/\n/scratch/\n");
  mkdirSync(path.join(root, "design-canvas", "rounds"), { recursive: true });
  const tools = scratchSkill(dir);
  return { dir, root, tools, file: transcript(dir) };
}
const hook = ({ root, tools }, event) => {
  const out = spawnSync(process.execPath, [path.join(tools, "hook.mjs"), "--project", root], { cwd: root, env: ENV, encoding: "utf8", input: JSON.stringify(event) });
  assert.equal(out.status, 0, out.stderr);
  return out.stdout === "" ? {} : JSON.parse(out.stdout).hookSpecificOutput;
};
const edit = (p, rel, tool_input, tool_name = "Edit") => ({ hook_event_name: "PreToolUse", session_id: "s1", transcript_path: p.file, cwd: p.root, tool_name, tool_input: { file_path: path.join(p.root, rel), ...tool_input } });
const bash = (p, command) => ({ hook_event_name: "PreToolUse", session_id: "s1", transcript_path: p.file, cwd: p.root, tool_name: "Bash", tool_input: { command } });
const addLine = (p, rel, line) => edit(p, rel, { old_string: "export const trips", new_string: `${line}\nexport const trips` });
const denied = (out) => out.permissionDecision === "deny";
const words = (from, count) => NOTE_WORDS.slice(from, from + count).join(" ");

/* ------------------------------------------------------------------ the person's words, read */

test("only what the person typed counts, without the harness's wrappers or the strings they quoted", () => {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), "canvas-privacy-")));
  made.push(dir);
  const file = transcript(dir);
  const messages = personMessages(file);
  assert.equal(messages.length, 2, "two typed messages");
  const runs = personRuns(file);
  assert.ok(runs.has(wordsOf(NOTE).slice(0, RUN).join(" ")), "the note");
  for (const other of [TOOL_OUTPUT, NOTIFIED, PROMPT, "a reminder the harness added with many words that are not the person's at all here"])
    assert.equal(copiedRun(other, "", runs), null, other);
  assert.equal(copiedRun("Add photos so every visitor sees each detail before they decide to keep the piece", "", runs), null, "a quoted label");
  assert.equal(ownWords('keep "a b" and `c d` and ```e f``` out').replace(/\s+/g, " ").trim(), "keep and and out");
  assert.equal(copiedRun(`intro words ${NOTE} outro`, "", runs).count, NOTE_WORDS.length, "the longest stretch");
  assert.equal(copiedRun(NOTE, NOTE, runs), null, "words the text already held are not new");
  assert.equal(copiedRun(words(0, 11), "", runs), null, "eleven in a row");
  assert.equal(copiedRun(words(0, 12).toUpperCase().replace(/ /g, ",  "), "", runs).count, 12, "case, punctuation and spacing do not matter");
});

test("a long transcript is read within its bound, newest first", () => {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), "canvas-privacy-")));
  made.push(dir);
  const file = transcript(dir, [said("old", "an old note far back in the session that is outside the window the guard reads")]);
  const big = JSON.stringify({ type: "user", uuid: "r", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "t", content: "x".repeat(1024 * 1024) }] } });
  for (let at = 0; at < 40; at += 1) appendFileSync(file, `${big}\n`);
  appendFileSync(file, `${JSON.stringify(said("new", NOTE))}\n`);
  const started = performance.now();
  const messages = personMessages(file, { window: 8 * 1024 * 1024 });
  assert.ok(performance.now() - started < 1000, "bounded read");
  assert.deepEqual(messages, [NOTE], "the old note is past the bound");
  assert.equal(personMessages(file, { window: 64 * 1024 * 1024 }).length, 2, "a wider bound reaches it");
  assert.equal(personMessages(path.join(dir, "missing.jsonl")).length, 0, "no transcript, no words");
});

/* ------------------------------------------------------------------ the person's words, refused */

test("an edit that puts 15 of the person's words in a row into a tracked file is refused, the same in an ignored file passes", () => {
  const p = project();
  const copy = words(2, 15);
  const out = hook(p, addLine(p, "lib/data.ts", `// ${copy}`));
  assert.ok(denied(out), JSON.stringify(out));
  assert.equal(
    out.permissionDecisionReason,
    'design-canvas: refused, this edit puts 15 words in a row from the person\'s own messages into "lib/data.ts", a file git tracks or would commit, so they would travel with the repository to everyone it is shared with. ' +
      "Say it in neutral words of your own (a comment carries only the reason a reader needs); their exact words stay in the chat, or in the canvas's own records under design-canvas/, which git never sees. " +
      'The copied words begin: "row keeps jumping when the panel opens so ..."',
  );
  assert.ok(denied(hook(p, edit(p, "lib/new.ts", { content: `export const note = "${copy}";\n` }, "Write"))), "a new file git would commit");
  assert.ok(denied(hook(p, edit(p, "lib/data.ts", { edits: [{ old_string: "export const count", new_string: `// ${copy}\nexport const count` }] }, "MultiEdit"))), "a MultiEdit");

  for (const rel of ["design-canvas/notes.md", "scratch/notes.md"])
    assert.deepEqual(hook(p, edit(p, rel, { content: `${NOTE}\n` }, "Write")), {}, rel);
  assert.deepEqual(hook(p, addLine(p, "lib/data.ts", `// ${words(0, 11)}`)), {}, "eleven words in a row");
  assert.deepEqual(hook(p, addLine(p, "lib/data.ts", "// pin its height before the photo loads")), {}, "a short shared phrase");
  assert.deepEqual(hook(p, addLine(p, "lib/data.ts", `// ${TOOL_OUTPUT}`)), {}, "words from a tool's output");
  assert.deepEqual(hook(p, addLine(p, "lib/data.ts", "// Add photos so every visitor sees each detail before they decide to keep the piece")), {}, "a string the person quoted");
  write(p.root, "lib/held.ts", `// ${copy}\nexport const a = 1;\n`);
  git(p.root, "add", "lib/held.ts");
  assert.deepEqual(hook(p, edit(p, "lib/held.ts", { old_string: "export const a = 1;", new_string: "export const a = 2;" })), {}, "words the file already held");
  assert.deepEqual(hook(p, { ...addLine(p, "lib/data.ts", `// ${copy}`), transcript_path: path.join(p.dir, "none.jsonl") }), {}, "no transcript");
});

test("a shell write of the copy into a tracked file is refused, into the canvas folder it passes", () => {
  const p = project();
  const copy = words(0, 14);
  const out = hook(p, bash(p, `printf '%s\\n' '${copy}' >> lib/data.ts`));
  assert.ok(denied(out), JSON.stringify(out));
  assert.match(out.permissionDecisionReason, /^design-canvas: refused, this command writes 14 words in a row from the person's own messages into "lib\/data\.ts", a file git tracks or would commit/);
  assert.ok(denied(hook(p, bash(p, `cat > lib/notes.txt <<'EOF'\n${NOTE}\nEOF`))), "a heredoc into a new file git would commit");
  assert.deepEqual(hook(p, bash(p, `cat >> design-canvas/notes.md <<'EOF'\n${NOTE}\nEOF`)), {}, "the canvas folder");
  assert.deepEqual(hook(p, bash(p, `grep -n '${copy}' lib/data.ts`)), {}, "a read");
  assert.deepEqual(hook(p, bash(p, `printf '%s\\n' 'the panel keeps its height now' >> lib/data.ts`)), {}, "neutral words");
});

test("a commit whose message holds the copy is refused, by -m or -F, and a neutral message passes", () => {
  const p = project();
  const out = hook(p, bash(p, `git add -A && git commit -m "Fix: ${words(3, 13)}"`));
  assert.ok(denied(out), JSON.stringify(out));
  assert.equal(
    out.permissionDecisionReason,
    "design-canvas: refused, this commit's message holds 13 words in a row from the person's own messages, and a commit carries them to everyone the repository is shared with. " +
      'Write the message in neutral words of your own, then commit again. The copied words begin: "keeps jumping when the panel opens so pin ..."',
  );
  write(p.dir, "msg.txt", `Panel height\n\n${NOTE}\n`);
  assert.ok(denied(hook(p, bash(p, `git commit -F ${path.join(p.dir, "msg.txt")}`))), "-F names the message file");
  assert.ok(denied(hook(p, bash(p, `git commit -F - <<'EOF'\nPanel height\n\n${NOTE}\nEOF`))), "a heredoc message");
  assert.deepEqual(hook(p, bash(p, 'git commit -m "Keep the second row steady while the panel opens"')), {}, "a neutral message");
});

/* ------------------------------------------------------------------ the canvas param, read through the helpers */

test("a local line that reads the canvas param from the address is refused, naming the helpers; a helper call passes", () => {
  const p = project();
  const direct = 'const capped = new URLSearchParams(window.location.search).has("canvas"); // design-canvas:local';
  const out = hook(p, addLine(p, "lib/data.ts", direct));
  assert.ok(denied(out), JSON.stringify(out));
  assert.equal(
    out.permissionDecisionReason,
    'design-canvas: refused, line 1 of "lib/data.ts" is a design-canvas:local line that reads the canvas setting from the page address directly. ' +
      "Open carries the same address as the capture, so whatever it changes for a photograph changes the page the reviewer opens too (a list cut to its first rows). " +
      "Gate a change meant only for the picture on canvasCapturing(), and read which state is pinned with canvasStateId(), which goes through canvasPinsAllowed(); both are in design-canvas/project/states.ts. " +
      `The line, quoted as data: ${JSON.stringify(direct)}`,
  );
  for (const line of [
    'const rows = useSearchParams().get("canvas") ? 8 : undefined; /* design-canvas:local */',
    "// design-canvas:local begin\nconst pinned = searchParams?.canvas;\n// design-canvas:local end",
    "// design-canvas:local begin\nconst open = window.location.href.includes(\"design-canvas-open=\");",
    "// design-canvas:local begin\nconst still = typeof window !== \"undefined\" && new URLSearchParams(window.location.search).has(\"canvas\");\nif (prefersReducedMotion || still) return;\n// design-canvas:local end",
  ])
    assert.ok(denied(hook(p, addLine(p, "lib/data.ts", line))), line);

  /* A helper on the same line does not excuse a direct read beside it: the cap that reached Open was written this way. */
  for (const line of [
    'const rows = canvasPinsAllowed() && new URLSearchParams(window.location.search).has("canvas") ? 8 : undefined; // design-canvas:local',
    'const rows = canvasCapturing() || searchParams.get("canvas") ? 8 : undefined; // design-canvas:local',
    'const pinned = canvasStateId() ?? useSearchParams().get("canvas"); // design-canvas:local',
  ]) {
    const same = hook(p, addLine(p, "lib/data.ts", line));
    assert.ok(denied(same), line);
    assert.match(same.permissionDecisionReason, /Gate a change meant only for the picture on canvasCapturing\(\)/);
  }

  for (const line of [
    "const capped = canvasCapturing(); // design-canvas:local",
    "const pinned = canvasStateId(); // design-canvas:local",
    "const rows = canvasPinsAllowed() && canvasCapturing() ? 8 : undefined; // design-canvas:local",
    'const page = new URLSearchParams(window.location.search).get("page");',
    "if (\n  prefersReducedMotion\n  || canvasCapturing() // design-canvas:local\n) return;",
  ])
    assert.deepEqual(hook(p, addLine(p, "lib/data.ts", line)), {}, line);

  assert.deepEqual(canvasParamReads("app/design-canvas/page.tsx", "", `${direct}\n`), [], "the canvas's own folders");
  assert.deepEqual(canvasParamReads("lib/data.ts", `${direct}\n`, `export const a = 1;\n${direct}\n`), [], "a line the file already held");
  assert.equal(canvasParamReads("lib/data.ts", "", `export const a = 1;\n${direct}\n`)[0].line, 2);
});

test("it fails open: a broken guard module allows the edit and the command", () => {
  const p = project();
  writeFileSync(path.join(p.tools, "privacy-guard.mjs"), "export const broken = ;\n");
  assert.deepEqual(hook(p, addLine(p, "lib/data.ts", `// ${NOTE}`)), {});
  assert.deepEqual(hook(p, bash(p, `git commit -m "${NOTE}"`)), {});
  assert.equal(read(p.root, "lib/data.ts"), "export const trips = [];\nexport const count = 0;\n");
});
