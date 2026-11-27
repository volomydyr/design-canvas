/**
 * The words of a command line are not the person's words: a tool's path, its flags and the ids handed to them, and a file path on
 * its own, never count, in what the person wrote (a block pasted from a terminal or a report, not fenced) and in what the hook
 * judges (an edit, a shell command, a commit). The person's own prose is still refused as before, also when it names a path.
 *
 *   node --test tool/tests/privacy-command-words.test.mjs
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { copiedRun, personRuns, wordsOf } from "../privacy-guard.mjs";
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

/* Synthetic texts. A tool's path long enough to hold twelve words by itself, a command line with flags and a list of ids, and
   the person's prose, one sentence naming a file in the middle of it. */
const TOOL = "~/work/design-studio-lab/release-three/tool/capture-sim-device.mjs";
const IDS = "storefront-cart-empty-folded,storefront-cart-full-folded,storefront-checkout-address-folded";
const COMMAND = `node ${TOOL} --canvas storefront-phone --only ${IDS} --device phone-large`;
const FILE = "/Users/sam/code/acme-design-studio/worktrees/storefront-feature-cart/design-canvas/project/canvases/storefront-cart.ts";
const PROSE = "the price column wraps on small screens so give it a fixed width and keep the currency next to the number";
const PROSE_WITH_PATH = "when the cart opens the totals row in lib/cart/totals.ts jumps by a few pixels so pin its height before the photos load";
const PASTE = `the run stopped here, this is what it printed\n\n$ ${COMMAND}\ncapture: 3 frames, 1 failed\n\nand the canvas file is ${FILE}`;

const typed = (uuid, content) => ({ type: "user", uuid, userType: "external", entrypoint: "cli", isSidechain: false, origin: { kind: "human" }, message: { role: "user", content } });

function session() {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), "canvas-command-words-")));
  made.push(dir);
  const transcript = path.join(dir, "s1.jsonl");
  writeFileSync(transcript, [typed("u1", PASTE), typed("u2", PROSE), typed("u3", PROSE_WITH_PATH)].map((one) => JSON.stringify(one)).join("\n") + "\n");
  const root = path.join(dir, "app");
  write(root, "lib/data.ts", "export const trips = [];\n");
  write(root, "notes/run.txt", "runs\n");
  git(root, "init", "-q", "-b", "main");
  git(root, "add", "-A");
  git(root, "commit", "-qm", "project");
  write(root, ".git/info/exclude", "/design-canvas/\n");
  mkdirSync(path.join(root, "design-canvas", "rounds"), { recursive: true });
  return { root, transcript };
}
const hook = (s, tool_name, tool_input) => {
  const out = spawnSync(process.execPath, [toolFile("hook.mjs"), "--project", s.root], {
    cwd: s.root,
    env: ENV,
    encoding: "utf8",
    input: JSON.stringify({ hook_event_name: "PreToolUse", session_id: "s1", transcript_path: s.transcript, cwd: s.root, tool_name, tool_input }),
  });
  assert.equal(out.status, 0, out.stderr);
  return out.stdout === "" ? {} : JSON.parse(out.stdout).hookSpecificOutput;
};
const denied = (out) => out.permissionDecision === "deny";
const addLine = (s, line) => ({ file_path: path.join(s.root, "lib/data.ts"), old_string: "export const trips", new_string: `// ${line}\nexport const trips` });

test("a tool's path, its flags, a list of ids and a file path hold no words of the person's", () => {
  assert.deepEqual(wordsOf(COMMAND), ["node"]);
  assert.deepEqual(wordsOf(FILE), []);
  assert.deepEqual(wordsOf(`see ${FILE}, then run it`), ["see", "then", "run", "it"]);
  /* A commit's quoted message is words; its flag is not. */
  assert.deepEqual(wordsOf('git commit -m "keep the totals row still"'), ["git", "commit", "keep", "the", "totals", "row", "still"]);
  /* Prose keeps its slashes and dashes: and/or, a dash between words, a bullet. */
  assert.deepEqual(wordsOf("pick one and/or both - the left-hand one"), ["pick", "one", "and", "or", "both", "the", "left", "hand", "one"]);
});

test("a command line or a path the person pasted is not counted; their prose still is", () => {
  const s = session();
  const runs = personRuns(s.transcript);
  assert.equal(copiedRun(COMMAND, "", runs), null, "the command they pasted");
  assert.equal(copiedRun(`cp ${FILE} lib/copy.ts`, "", runs), null, "the path they pasted");
  assert.ok(copiedRun(PROSE, "", runs), "their prose");
  assert.ok(copiedRun(PROSE_WITH_PATH, "", runs), "their prose naming a file");
});

test("the hook lets a command run that repeats a pasted command or path, and still refuses the person's prose", () => {
  const s = session();
  for (const [command, what] of [
    [`${COMMAND} > notes/run.txt`, "the pasted command, its output kept in a tracked file"],
    [`cp ${FILE} lib/copy.ts`, "a copy of the pasted file into the project"],
    [`git add ${FILE} && git commit -m "Keep the cart totals steady"`, "a commit naming the pasted path"],
  ]) {
    const out = hook(s, "Bash", { command });
    assert.deepEqual(out, {}, `${what}: ${out.permissionDecisionReason ?? ""}`);
  }
  for (const [tool, input, what] of [
    ["Edit", addLine(s, PROSE), "their prose in a tracked file"],
    ["Edit", addLine(s, PROSE_WITH_PATH), "their prose naming a file, in a tracked file"],
    ["Bash", { command: `printf '%s\\n' '${PROSE}' >> notes/run.txt` }, "a shell write of their prose"],
    ["Bash", { command: `git commit -am "${PROSE_WITH_PATH}"` }, "a commit message of their prose"],
  ]) {
    const out = hook(s, tool, input);
    assert.ok(denied(out), `${what}: ${JSON.stringify(out)}`);
    assert.match(out.permissionDecisionReason, /words in a row from the person's own messages/);
  }
});
