/**
 * The long-run refusal (`longRunGuard` in hook.mjs): the skill's long tools (snap, round, capture-run, system-capture,
 * explore-round) run longer than one Bash call's time limit, and the harness stops a call at that limit in the foreground and with
 * `run_in_background` alike, so one of them run attached to the call is refused before it starts.
 *
 *   - The attached snap run, foreground or with run_in_background, is refused with the detached form and the separate wait.
 *   - A run started detached (`nohup ... &`, `sh -c '...' &`, a subshell or a list ending in `&`) passes.
 *   - `--help`, the short tools (explore-map, preflight, drain, check-canvas) and commands that only name a tool pass.
 *
 * Run: node --test tool/tests/hook-foreground-run.test.mjs
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { SKILL, toolFile } from "./skill-tools.mjs";

const HOOK = toolFile("hook.mjs");
const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

function project() {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "hook-long-run-")));
  made.push(root);
  mkdirSync(path.join(root, "design-canvas", "rounds"), { recursive: true });
  writeFileSync(path.join(root, "package.json"), JSON.stringify({ name: "planner", private: true }));
  writeFileSync(
    path.join(root, "session.jsonl"),
    `${JSON.stringify({ type: "user", message: { content: [{ type: "text", text: `Base directory for this skill: ${SKILL}\n\n# Design canvas` }] } })}\n`,
  );
  return root;
}

/** The hook's refusal for one Bash call, or null when it lets the call through. */
function refusal(root, command, extra = {}) {
  const run = spawnSync(process.execPath, [HOOK, "--project", root], {
    input: JSON.stringify({ hook_event_name: "PreToolUse", tool_name: "Bash", transcript_path: path.join(root, "session.jsonl"), cwd: root, tool_input: { command, ...extra } }),
    encoding: "utf8",
  });
  assert.equal(run.status, 0, run.stderr);
  const out = run.stdout ? JSON.parse(run.stdout).hookSpecificOutput : null;
  return out?.permissionDecision === "deny" ? out.permissionDecisionReason : null;
}

const SNAP = toolFile("snap.mjs");
/* The call that was cut: snap attached to the Bash call, its output in a log, an end line after it. */
const ATTACHED = (root) =>
  `cd ${root}; node ${SNAP} > design-canvas/rounds/snap-2.log 2>&1; echo "SNAP EXIT $?" >> design-canvas/rounds/snap-2.log; tail -45 design-canvas/rounds/snap-2.log`;

test("snap run attached to the call is refused, in the foreground and with run_in_background, with the detached form", () => {
  const root = project();
  for (const extra of [{ timeout: 600000 }, { timeout: 600000, run_in_background: true }, {}]) {
    const reason = refusal(root, ATTACHED(root), extra);
    assert.ok(reason, JSON.stringify(extra));
    assert.match(reason, /^design-canvas: refused\. snap\.mjs can run longer than one command's time limit, in the foreground and with run_in_background alike/);
    assert.match(reason, /nohup sh -c 'node <skill>\/tool\/snap\.mjs \.\.\. > design-canvas\/rounds\/snap-<n>\.log 2>&1; echo "SNAP EXIT \$\?" >> design-canvas\/rounds\/snap-<n>\.log' > \/dev\/null 2>&1 &/);
    assert.match(reason, /wait for that log's SNAP EXIT line with a separate command \(Monitor, or an until-loop under 10 minutes, repeated\)/);
    assert.ok(!reason.includes("\n"), "one line");
  }
});

test("the other long tools are refused attached too, each named with its own end line", () => {
  const root = project();
  for (const [name, args] of [
    ["round", "--canvas library --only a"],
    ["capture-run", "--canvas library"],
    ["system-capture", "--only buttons"],
    ["explore-round", "--canvas tasks"],
  ]) {
    const reason = refusal(root, `node ${toolFile(`${name}.mjs`)} ${args}`, { run_in_background: true });
    assert.match(reason ?? "", new RegExp(`refused\\. ${name}\\.mjs can run longer.*${name.toUpperCase()} EXIT`), name);
  }
  assert.ok(refusal(root, `cd ${root} && node "${SNAP}" --canvas library | tail -40`), "quoted path, piped");
  assert.ok(refusal(root, `FORCE=1 nohup node ${SNAP} > design-canvas/rounds/snap-1.log 2>&1`), "nohup without &");
  assert.ok(refusal(root, `node ${SNAP} > design-canvas/rounds/snap-1.log 2>&1; sleep 1 &`), "only the job after it is backgrounded");
  assert.ok(refusal(root, `sh -c 'node ${SNAP} > design-canvas/rounds/snap-1.log 2>&1 ; echo "SNAP EXIT $?"'`), "inside sh -c, not detached");
  assert.ok(refusal(root, `bash -lc "node ${SNAP} --canvas library"`), "inside bash -lc, not detached");
});

test("a run started detached passes", () => {
  const root = project();
  const log = "design-canvas/rounds/snap-3.log";
  for (const command of [
    `cd ${root}; nohup sh -c 'node ${SNAP} > ${log} 2>&1; echo "SNAP EXIT $?" >> ${log}' > /dev/null 2>&1 &`,
    `cd ${root} && nohup node ${SNAP} --canvas library > ${log} 2>&1 &`,
    `cd ${root}; (node ${SNAP} > ${log} 2>&1; echo "SNAP EXIT $?" >> ${log}) &`,
    `node ${SNAP} > ${log} 2>&1 && echo done >> ${log} &`,
    `nohup bash -lc "node ${SNAP} > ${log} 2>&1; echo \\"SNAP EXIT \\$?\\" >> ${log}" > /dev/null 2>&1 & echo started`,
  ])
    assert.equal(refusal(root, command), null, command);
  assert.equal(refusal(root, `nohup node ${SNAP} > ${log} 2>&1 &`, { run_in_background: true }), null, "detached and backgrounded");
});

test("--help, the short tools and commands that only name a long tool pass", () => {
  const root = project();
  for (const command of [
    `node ${SNAP} --help`,
    `node ${toolFile("round.mjs")} -h | head -20`,
    `node ${toolFile("explore-map.mjs")} --canvas tasks --done`,
    `node ${toolFile("snap-preflight.mjs")}`,
    `node ${toolFile("drain.mjs")} --canvas library`,
    `node ${toolFile("check-canvas.mjs")} --canvas library`,
    `node ${toolFile("round-retake.mjs")} --canvas library`,
    `pgrep -fl snap.mjs; tail -8 design-canvas/rounds/snap-2.log`,
    `grep -n "snap.mjs" ${SKILL}/SKILL.md`,
    `until grep -q "SNAP EXIT" design-canvas/rounds/snap-3.log; do sleep 15; done`,
    `node --test ${SKILL}/tool/tests/hook-foreground-run.test.mjs`,
    `node --check ${SNAP}`,
    `cd ${SKILL} && node --check tool/snap.mjs && node --check tool/round.mjs && echo ok`,
    `node -c ${toolFile("capture-run.mjs")}`,
  ])
    assert.equal(refusal(root, command), null, command);
});
