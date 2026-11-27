/**
 * Tests for whose words the privacy guard counts as the person's, in the transcript layout the harness writes.
 *
 *   node --test tool/tests/privacy-own-words.test.mjs
 *
 * The layout: the session's transcript is `<session>.jsonl`; a subagent's own transcript is
 * `<session>/subagents/agent-<id>.jsonl`, whose first entry is the task it was given (`isSidechain`). A hook that fires inside a
 * subagent gets the session's transcript as `transcript_path`, with `agent_id` and `agent_type` beside it.
 *
 * What these tests prove:
 *   - Counted: a message the person typed, text they pasted into it, a message they sent while the agent was working (a
 *     `queued_command` attachment from a human), and the text they gave a slash command other than `/compact`.
 *   - Never counted: a subagent's task (in the session's Agent call and as the subagent's first entry), its report, a peer
 *     session's message, a task notification, a compaction summary, the text given to `/compact`, a hook's added context, and
 *     the shell command the person ran with `!` (a line of code, like a code block).
 *   - The same holds inside a subagent: its task's words pass, the person's words are refused in the main session and in a
 *     subagent alike, and a read-only command naming a path from the task passes.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { copiedRun, personMessages, personRuns } from "../privacy-guard.mjs";
import { toolFile } from "./skill-tools.mjs";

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

/* Synthetic texts, each well past twelve words. */
const NOTE = "the price column wraps on small screens so give it a fixed width and keep the currency next to the number";
const PASTED = "here is what the supplier wrote\n\nevery ring in the spring batch ships with a certificate and a cleaning cloth inside the box";
const MIDTURN = "while you are at it make the empty state say that no orders arrived yet this week and link to the help page";
const WORKTREE = "/Users/sam/code/acme-design-studio/worktrees/storefront-feature-product-details-design";
const BRIEF = `Check the capture timing of the storefront rounds and report which frames took longest to open in ${WORKTREE}/captures/rounds`;
const REPORT = "the report says every frame of the storefront round opened within two seconds and the slowest one was the cart page";
const PEER = "another session wrote that the checkout copy was approved by the team and the release goes out on the next train";
const NOTIFIED = "a background task finished and wrote the contact sheet for all forty frames of the storefront round to disk";
const SUMMARY = "the conversation so far covered the storefront redesign and the price column fix and the empty state wording change";
const HOOK_CONTEXT = "a hook added this context about the storefront project so the agent reads the design notes before it edits";
const SHELL = `node ~/tools/clear-marks.mjs --project ${WORKTREE} --canvas storefront --round latest`;
const COMPACTED = "drop the storefront round details because they live in the round record and preserve the open question about the cart page";
const COMMAND_ASK = "make a new task for the storefront cart page so the price column keeps its width on the smallest phone screens";
const command = (name, args) => `<command-name>/${name}</command-name>\n            <command-message>${name}</command-message>\n            <command-args>${args}</command-args>`;

const HUMAN = { userType: "external", entrypoint: "cli", isSidechain: false, promptId: "p1", permissionMode: "default", promptSource: "repl" };
const typed = (uuid, content) => ({ ...HUMAN, type: "user", uuid, origin: { kind: "human" }, message: { role: "user", content } });
const queued = (prompt, origin, extra = {}) => ({ type: "attachment", isSidechain: false, userType: "external", attachment: { type: "queued_command", prompt, commandMode: "prompt", origin, ...extra } });

const MAIN = [
  typed("u1", NOTE),
  typed("u2", [{ type: "text", text: PASTED }]),
  { type: "assistant", uuid: "a1", message: { role: "assistant", content: [{ type: "tool_use", id: "t1", name: "Agent", input: { description: "Check capture timing", prompt: BRIEF } }] } },
  queued(MIDTURN, { kind: "human" }, { humanTurn: true }),
  queued(`<cross-session-message from="peer">${PEER}</cross-session-message>`, { kind: "peer", from: "peer" }, { isMeta: true }),
  queued(`<task-notification><summary>${NOTIFIED}</summary></task-notification>`, { kind: "task-notification" }),
  { type: "user", uuid: "r1", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: [{ type: "text", text: REPORT }] }] } },
  { ...HUMAN, type: "user", uuid: "p2", isMeta: true, origin: { kind: "peer", from: "peer" }, message: { role: "user", content: `Another Claude session sent a message: <agent-message from="peer">${PEER}</agent-message>` } },
  { type: "user", uuid: "s1", isCompactSummary: true, message: { role: "user", content: SUMMARY } },
  { type: "attachment", isSidechain: false, attachment: { type: "hook_additional_context", content: [HOOK_CONTEXT], hookName: "UserPromptSubmit" } },
  { type: "user", uuid: "b1", userType: "external", entrypoint: "cli", isSidechain: false, promptId: "p3", message: { role: "user", content: `<bash-input>${SHELL}</bash-input>` } },
  { type: "user", uuid: "b2", userType: "external", entrypoint: "cli", isSidechain: false, promptId: "p3", message: { role: "user", content: "<bash-stdout>cleared 12 marks</bash-stdout><bash-stderr></bash-stderr>" } },
  { type: "user", uuid: "c1", userType: "external", entrypoint: "cli", isSidechain: false, promptId: "p4", message: { role: "user", content: command("compact", COMPACTED) } },
  { type: "user", uuid: "c2", userType: "external", entrypoint: "cli", isSidechain: false, promptId: "p5", message: { role: "user", content: command("new-task", COMMAND_ASK) } },
];
const SIDE = [
  { parentUuid: null, isSidechain: true, promptId: "p9", agentId: "a1", type: "user", userType: "external", entrypoint: "cli", message: { role: "user", content: BRIEF } },
  { isSidechain: true, agentId: "a1", type: "assistant", message: { role: "assistant", content: [{ type: "tool_use", id: "t2", name: "Bash", input: { command: "ls" } }] } },
  { isSidechain: true, agentId: "a1", type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "t2", content: REPORT }] } },
];
const lines = (entries) => entries.map((one) => JSON.stringify(one)).join("\n") + "\n";

/** A session's transcript and one subagent's, laid out as the harness writes them, and a project with one tracked file. */
function session() {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), "canvas-own-words-")));
  made.push(dir);
  const main = path.join(dir, "s1.jsonl");
  writeFileSync(main, lines(MAIN));
  const side = path.join(dir, "s1", "subagents", "agent-a1.jsonl");
  mkdirSync(path.dirname(side), { recursive: true });
  writeFileSync(side, lines(SIDE));
  const root = path.join(dir, "app");
  write(root, "lib/data.ts", "export const trips = [];\n");
  git(root, "init", "-q", "-b", "main");
  git(root, "add", "-A");
  git(root, "commit", "-qm", "project");
  write(root, ".git/info/exclude", "/design-canvas/\n");
  mkdirSync(path.join(root, "design-canvas", "rounds"), { recursive: true });
  return { dir, root, main, side };
}

const hook = (s, event) => {
  const out = spawnSync(process.execPath, [toolFile("hook.mjs"), "--project", s.root], { cwd: s.root, env: ENV, encoding: "utf8", input: JSON.stringify(event) });
  assert.equal(out.status, 0, out.stderr);
  return out.stdout === "" ? {} : JSON.parse(out.stdout).hookSpecificOutput;
};
/* The main session's event, and a subagent's: the session's transcript with the subagent named beside it. */
const inMain = (s, tool_name, tool_input) => ({ hook_event_name: "PreToolUse", session_id: "s1", transcript_path: s.main, cwd: s.root, tool_name, tool_input });
const inAgent = (s, tool_name, tool_input, transcript_path = s.main) => ({ ...inMain(s, tool_name, tool_input), transcript_path, agent_id: "a1", agent_type: "general-purpose" });
const addLine = (s, line) => ({ file_path: path.join(s.root, "lib/data.ts"), old_string: "export const trips", new_string: `// ${line}\nexport const trips` });
const denied = (out) => out.permissionDecision === "deny";

/* ------------------------------------------------------------------ what counts */

test("the person's typed, pasted and mid-turn messages count; nothing else in the session does", () => {
  const s = session();
  const runs = personRuns(s.main);
  for (const [text, what] of [
    [NOTE, "a typed message"],
    [PASTED.split("\n").pop(), "text pasted into a typed message"],
    [MIDTURN, "a message sent while the agent worked"],
    [COMMAND_ASK, "the text given to a slash command other than /compact"],
  ])
    assert.ok(copiedRun(text, "", runs), what);
  for (const [text, what] of [
    [BRIEF, "a subagent's task"],
    [REPORT, "a subagent's report"],
    [PEER, "a peer session's message"],
    [NOTIFIED, "a task notification"],
    [SUMMARY, "a compaction summary"],
    [HOOK_CONTEXT, "a hook's added context"],
    [SHELL, "a command the person ran with !"],
    [WORKTREE, "a path from that command"],
    [COMPACTED, "the text given to /compact"],
  ])
    assert.equal(copiedRun(text, "", runs), null, what);
});

test("a subagent's own transcript holds no words of the person's: its task is not theirs", () => {
  const s = session();
  assert.deepEqual(personMessages(s.side), []);
  assert.equal(copiedRun(BRIEF, "", personRuns(s.side)), null);
});

/* ------------------------------------------------------------------ what is refused, in the main session and in a subagent */

test("the person's words are refused in a tracked file from the main session and from a subagent alike", () => {
  const s = session();
  for (const [event, where] of [
    [inMain, "main session"],
    [inAgent, "subagent"],
  ]) {
    for (const text of [NOTE, MIDTURN]) {
      const out = hook(s, event(s, "Edit", addLine(s, text)));
      assert.ok(denied(out), `${where}, ${text.slice(0, 30)}: ${JSON.stringify(out)}`);
      assert.match(out.permissionDecisionReason, /words in a row from the person's own messages into "lib\/data\.ts"/);
    }
    assert.ok(denied(hook(s, event(s, "Bash", { command: `printf '%s\\n' '${NOTE}' >> lib/data.ts` }))), `${where}: a shell write`);
  }
});

test("a subagent's task, its report, a peer's message and the text given to /compact pass, in the main session and in a subagent", () => {
  const s = session();
  for (const [event, where] of [
    [inMain, "main session"],
    [inAgent, "subagent"],
    [(one, tool, input) => inAgent(one, tool, input, one.side), "subagent given its own transcript"],
  ])
    for (const text of [BRIEF, REPORT, PEER, NOTIFIED, SUMMARY, HOOK_CONTEXT, COMPACTED])
      { const out = hook(s, event(s, "Edit", addLine(s, text))); assert.deepEqual(out, {}, `${where}: ${text.slice(0, 40)} ${out.permissionDecisionReason ?? ""}`); }
});

test("a path from the person's ! command or from a task passes, in an edit, a shell write and a read", () => {
  const s = session();
  for (const event of [inMain, inAgent]) {
    assert.deepEqual(hook(s, event(s, "Edit", addLine(s, `see ${WORKTREE}/captures/rounds for the captures`))), {}, "an edit naming the path");
    assert.deepEqual(hook(s, event(s, "Bash", { command: `printf '%s\\n' '${WORKTREE}/captures/rounds' >> lib/data.ts` })), {}, "a shell write of the path");
    assert.deepEqual(
      hook(s, event(s, "Bash", { command: `P=${WORKTREE}; cd $P/captures/rounds && ls | head; python3 -c "import json; print(json.load(open('delta.json')))"` })),
      {},
      "a read through a variable",
    );
  }
});
