/**
 * The design skill held by the hook (design-skill-guard.mjs, `designSkillGuard` in hook.mjs).
 *
 *   node --test tool/tests/design-skill-guard.test.mjs
 *
 * What these tests prove:
 *   - The designer's directions are refused until the session called the Impeccable skill, and pass after.
 *   - A builder (a fork: `agent_id`, its own transcript under <session>/subagents/) is refused although the designer called it, and
 *     passes once it called it itself; option files, look files (named by a direction's lookName) and, after the go, the builder's
 *     other app files are all held, by an edit tool and by a shell command that writes them.
 *   - With references kept, a builder that called the skill is refused until it opened one of its own direction's pictures.
 *   - Without Impeccable the frontend-design skill is asked for; with neither nothing is refused and one note is given once.
 *   - A builder's direction that passed its look stays open until the round is handed to the reviewer (`--seen` or the round's
 *     ready link), then refuses its files until a new go or the next pages; a hand-over before the pass does not close it.
 *   - Files outside the explorations, and the canvas folder's other files, are never held.
 *   - Through the real hook: the refusal reaches Claude Code as a deny, and the call after the Skill call passes.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

import { builderDirection, designSkill, designSkillVerdict, filesRead, lookLocked, lookPassed, ownTranscript, recordHandOver, recordLookPass, shellWrites, skillsCalled, unreadableChecks } from "../design-skill-guard.mjs";

const TOOL = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
const write = (root, file, text) => {
  mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  writeFileSync(path.join(root, file), text);
};

/** A transcript line as Claude Code writes an assistant's tool call. */
const call = (name, input) => JSON.stringify({ type: "assistant", message: { role: "assistant", content: [{ type: "tool_use", id: "t", name, input }] } });

/** A project with one exploration (`main`), two directions, a home with the skills `skills` installed, and a transcript folder. */
function project({ skills = ["impeccable"], references = false, go = false } = {}) {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), "design-skill-")));
  made.push(dir);
  const root = path.join(dir, "app");
  const home = path.join(dir, "home");
  for (const one of skills)
    write(home, one === "frontend-design" ? `.claude/plugins/cache/official/frontend-design/1.0.0/skills/frontend-design/SKILL.md` : `.claude/skills/${one}/SKILL.md`, "---\nname: x\n---\n");
  const refs = references ? [{ ref: "references/budget/a-budget.jpg", of: "A", takes: "the header", page: "budget" }] : { none: "asked, has none" };
  const refs2 = references ? [{ ref: "references/budget/b-budget.jpg", of: "B", takes: "the list", page: "budget" }] : { none: "asked, has none" };
  write(
    root,
    "design-canvas/project/explore/main/directions.json",
    JSON.stringify({ directions: [
      { id: "1-ledger", label: "Budget as one ledger", lookName: "ledger", references: refs, pages: { budget: {} } },
      { id: "2-cards", label: "Budget as cards", lookName: "cards", references: refs2, pages: { budget: {} } },
    ] }),
  );
  write(root, "design-canvas/project/explore/main/map.json", "{}");
  if (references) {
    write(root, "design-canvas/evidence/main/references/budget/a-budget.jpg", "x");
    write(root, "design-canvas/evidence/main/references/budget/b-budget.jpg", "x");
  }
  if (go) write(root, "design-canvas/rounds/explore-main.go.json", JSON.stringify({ go: { at: "2026-11-25T10:00:00.000Z" } }));
  const transcripts = path.join(dir, "transcripts");
  mkdirSync(path.join(transcripts, "s1", "subagents"), { recursive: true });
  const main = path.join(transcripts, "s1.jsonl");
  writeFileSync(main, "");
  return { root, home, canvasDir: path.join(root, "design-canvas"), main, sub: (agent) => path.join(transcripts, "s1", "subagents", `agent-${agent}.jsonl`) };
}
const input = (one, agent = null, tool = "Write") => ({ session_id: "s1", transcript_path: one.main, tool_name: tool, ...(agent ? { agent_id: agent, agent_type: "fork" } : {}) });
const verdict = (one, file, agent = null) => designSkillVerdict({ input: input(one, agent), root: one.root, canvasDir: one.canvasDir, files: [path.join(one.root, file)], home: one.home });

test("the designer's directions wait for its own Impeccable call", () => {
  const one = project();
  assert.equal(designSkill(one.root, one.home), "impeccable");
  const before = verdict(one, "design-canvas/project/explore/main/directions.json");
  assert.match(before.refuse, /made with the Impeccable skill \(the Skill tool, skill "impeccable"\), and this session has not called it yet/);
  writeFileSync(one.main, `${call("Skill", { skill: "impeccable" })}\n`);
  assert.equal(verdict(one, "design-canvas/project/explore/main/directions.json"), null);
  /* The canvas folder's other files and the app before the go are never held. */
  writeFileSync(one.main, "");
  assert.equal(verdict(one, "design-canvas/project/explore/main/map.json"), null);
  assert.equal(verdict(one, "design-canvas/project/canvases/main.ts"), null);
  assert.equal(verdict(one, "src/app.js"), null);
  assert.equal(verdict(one, "src/app.js", "a1"), null, "before the go a subagent's app file is not a direction's");
});

test("a builder calls the skill itself: the designer's call does not count for it", () => {
  const one = project({ go: true });
  writeFileSync(one.main, `${call("Skill", { skill: "impeccable" })}\n`);
  writeFileSync(one.sub("b1"), `${JSON.stringify({ type: "fork-context-ref" })}\n`);
  for (const file of ["design-canvas/project/explore/main/budget/1-ledger.js", "src/looks/ledger.css", "src/looks/ledger.head.html", "src/components/Row.tsx"])
    assert.match(verdict(one, file, "b1")?.refuse ?? "", /this agent has not called it yet\. Call it now and follow it.*every builder calls it itself/, file);
  writeFileSync(one.sub("b1"), `${JSON.stringify({ type: "fork-context-ref" })}\n${call("Skill", { skill: "impeccable:impeccable" })}\n`);
  assert.equal(verdict(one, "src/looks/ledger.css", "b1"), null);
  assert.equal(verdict(one, "design-canvas/project/explore/main/budget/1-ledger.js", "b1"), null);
  /* A subagent's transcript that cannot be read lets the write through, but says once that the check could not run. */
  const blind = verdict(one, "src/looks/ledger.css", "b9");
  assert.equal(blind.refuse, undefined);
  assert.match(blind.note, /the check that this agent called the Impeccable skill .* could not run: its own record \(.*agent-b9\.jsonl\) could not be read.*Call it yourself before writing designs/);
  assert.equal(verdict(one, "src/looks/ledger.css", "b9"), null, "said once");
  const missed = unreadableChecks(one.canvasDir);
  assert.equal(missed.length, 1);
  assert.match(missed[0].who, /^s1:b9$/);
});

test("with references, a builder opens its own direction's pictures before its first file", () => {
  const one = project({ references: true, go: true });
  writeFileSync(one.sub("b1"), `${call("Skill", { skill: "impeccable" })}\n`);
  assert.match(verdict(one, "src/looks/ledger.css", "b1").refuse, /the direction 1-ledger is built from its reference pictures, and this agent has not opened one yet\. Open them with the Read tool \(design-canvas\/evidence\/main\/references\/budget\/a-budget\.jpg\)/);
  writeFileSync(one.sub("b1"), `${call("Skill", { skill: "impeccable" })}\n${call("Read", { file_path: path.join(one.canvasDir, "evidence/main/references/budget/b-budget.jpg") })}\n`);
  assert.ok(verdict(one, "src/looks/ledger.css", "b1").refuse, "another direction's picture does not count");
  writeFileSync(one.sub("b1"), `${call("Skill", { skill: "impeccable" })}\n${call("Read", { file_path: path.join(one.canvasDir, "evidence/main/references/budget/a-budget.jpg") })}\n`);
  assert.equal(verdict(one, "src/looks/ledger.css", "b1"), null);
  assert.equal(verdict(one, "design-canvas/project/explore/main/budget/1-ledger.js", "b1"), null);
});

test("without Impeccable the frontend-design skill is asked for; with neither, one note and no refusal", () => {
  const fallback = project({ skills: ["frontend-design"] });
  assert.equal(designSkill(fallback.root, fallback.home), "frontend-design");
  assert.match(verdict(fallback, "design-canvas/project/explore/main/directions.json").refuse, /frontend-design skill \(the Skill tool, skill "frontend-design"\)/);
  writeFileSync(fallback.main, `${call("Skill", { skill: "frontend-design:frontend-design" })}\n`);
  assert.equal(verdict(fallback, "design-canvas/project/explore/main/directions.json"), null);
  const none = project({ skills: [] });
  assert.equal(designSkill(none.root, none.home), null);
  assert.match(verdict(none, "design-canvas/project/explore/main/directions.json").note, /neither Impeccable nor the frontend-design skill is installed/);
  assert.equal(verdict(none, "design-canvas/project/explore/main/directions.json"), null, "the note is given once");
});

test("the transcript readers and the shell's written files", () => {
  assert.deepEqual([...skillsCalled(`${call("Skill", { skill: "impeccable" })}\n${call("Skill", { skill: "frontend-design:frontend-design" })}`)].sort(), ["frontend-design", "impeccable"]);
  assert.equal(skillsCalled(`${call("Bash", { command: "echo impeccable" })}`).size, 0, "a word in a command is no call");
  assert.ok(skillsCalled(call("Read", { file_path: "/p/.claude/skills/impeccable/SKILL.md" })).has("impeccable"), "a skill installed mid-session loads by reading its SKILL.md");
  assert.equal(skillsCalled(call("Read", { file_path: "/p/.claude/skills/impeccable/reference/craft.md" })).size, 0, "another file of the skill is no load");
  assert.deepEqual(filesRead(call("Read", { file_path: "/p/a b.jpg" })), ["/p/a b.jpg"]);
  assert.equal(ownTranscript({ transcript_path: "/t/s1.jsonl", session_id: "s1" }), "/t/s1.jsonl");
  assert.equal(ownTranscript({ transcript_path: "/t/s1.jsonl", session_id: "s1", agent_id: "a7" }), "/t/s1/subagents/agent-a7.jsonl");
  assert.deepEqual(shellWrites("cat > src/looks/ledger.css <<'E'\nx\nE", "/r"), ["/r/src/looks/ledger.css"]);
  assert.deepEqual(shellWrites("python3 - <<'E'\np='src/looks/ledger.js'; s=open(p).read(); open(p,'w').write(s)\nE", "/r"), ["/r/src/looks/ledger.js"]);
  assert.deepEqual(shellWrites("grep -n row src/looks/ledger.css", "/r"), [], "a read writes nothing");
});

test("through the real hook: refused before the builder's own call, passed after", () => {
  const one = project({ go: true });
  write(one.root, ".claude/skills/impeccable/SKILL.md", "---\nname: impeccable\n---\n");
  writeFileSync(one.main, `${call("Skill", { skill: "impeccable" })}\n`);
  writeFileSync(one.sub("b1"), "");
  const run = () =>
    spawnSync(process.execPath, [path.join(TOOL, "hook.mjs"), "--project", one.root], {
      cwd: one.root,
      input: JSON.stringify({ ...input(one, "b1"), hook_event_name: "PreToolUse", cwd: one.root, tool_input: { file_path: path.join(one.root, "src/looks/ledger.css"), content: "a{}" } }),
      encoding: "utf8",
      env: { ...process.env, HOME: one.home, CLAUDE_PROJECT_DIR: one.root },
    });
  const refused = JSON.parse(run().stdout || "{}");
  assert.equal(refused.hookSpecificOutput?.permissionDecision, "deny", JSON.stringify(refused));
  assert.match(refused.hookSpecificOutput.permissionDecisionReason, /this agent has not called it yet/);
  writeFileSync(one.sub("b1"), `${call("Skill", { skill: "impeccable" })}\n`);
  const passed = run().stdout;
  assert.ok(!/"deny"/.test(passed), passed);
});

test("a direction that passed its look stays open until the round is handed over; then its builder is refused until a new go", () => {
  const one = project({ go: true });
  const prompt = JSON.stringify({ type: "user", message: { role: "user", content: "You build direction 1-ledger: run node explore-map.mjs --canvas main --brief 1-ledger and follow it." } });
  writeFileSync(one.sub("b1"), `${prompt}\n${call("Skill", { skill: "impeccable" })}\n`);
  assert.equal(builderDirection(`${prompt}`), "1-ledger");
  assert.equal(verdict(one, "src/looks/ledger.css", "b1"), null, "before its pass the builder writes freely");
  recordLookPass({ canvasDir: one.canvasDir, slug: "main", id: "1-ledger", at: "2026-11-25T10:10:00.000Z" });
  assert.equal(lookPassed(one.canvasDir, "main", "1-ledger"), true);
  /* Passed, not yet handed over: a fix found before the round is still welcome, and its look runs again. */
  assert.equal(lookLocked(one.canvasDir, "main", "1-ledger"), false);
  for (const file of ["src/looks/ledger.css", "design-canvas/project/explore/main/budget/1-ledger.js", "src/components/Row.tsx"])
    assert.equal(verdict(one, file, "b1"), null, `before the hand-over: ${file}`);
  /* The round is handed to the reviewer: the direction's work is done. */
  recordHandOver({ canvasDir: one.canvasDir, slug: "main", at: "2026-11-25T10:20:00.000Z" });
  assert.equal(lookLocked(one.canvasDir, "main", "1-ledger"), true);
  for (const file of ["src/looks/ledger.css", "design-canvas/project/explore/main/budget/1-ledger.js", "src/components/Row.tsx"])
    assert.match(verdict(one, file, "b1")?.refuse ?? "", /the direction 1-ledger passed its look and this round is with the reviewer, so its work is done: report back now/, file);
  /* Another builder's direction is not closed by it, and the designer is never held. */
  const other = JSON.stringify({ type: "user", message: { role: "user", content: "You build direction 2-cards: run node explore-map.mjs --canvas main --brief 2-cards and follow it." } });
  writeFileSync(one.sub("b2"), `${other}\n${call("Skill", { skill: "impeccable" })}\n`);
  assert.equal(verdict(one, "src/looks/cards.css", "b2"), null);
  writeFileSync(one.main, `${call("Skill", { skill: "impeccable" })}\n`);
  assert.equal(verdict(one, "src/looks/ledger.css"), null, "the designer is not held by a builder's pass");
  /* The next round's go, from the reviewer's notes, opens the direction again. */
  write(one.root, "design-canvas/rounds/explore-main.go.json", JSON.stringify({ go: { at: "2026-11-25T12:00:00.000Z" } }));
  assert.equal(lookPassed(one.canvasDir, "main", "1-ledger"), false);
  assert.equal(verdict(one, "src/looks/ledger.css", "b1"), null);
});

test("the round's ready link counts as the hand-over; a hand-over before the pass, or the next pages, leave the direction open", () => {
  const one = project({ go: true });
  const prompt = JSON.stringify({ type: "user", message: { role: "user", content: "You build direction 1-ledger: run node explore-map.mjs --canvas main --brief 1-ledger and follow it." } });
  writeFileSync(one.sub("b1"), `${prompt}\n${call("Skill", { skill: "impeccable" })}\n`);
  /* Part 1 was handed over before this pass (the next pages under the same go): the new pass is not closed by it. */
  write(one.root, "design-canvas/rounds/main/round-link.json", JSON.stringify({ at: "2026-11-25T10:20:00.000Z", hash: "q" }));
  recordLookPass({ canvasDir: one.canvasDir, slug: "main", id: "1-ledger", at: "2026-11-25T10:30:00.000Z" });
  assert.equal(verdict(one, "src/looks/ledger.css", "b1"), null, "handed over before this pass");
  /* The round ready for review writes its link: handed over after the pass. */
  write(one.root, "design-canvas/rounds/main/round-link.json", JSON.stringify({ at: "2026-11-25T10:40:00.000Z", hash: "q" }));
  assert.match(verdict(one, "src/looks/ledger.css", "b1")?.refuse ?? "", /this round is with the reviewer/);
  /* --next-pages clears the passes: the new pages are new work. */
  write(one.root, "design-canvas/rounds/explore-main.passed.json", "{}\n");
  assert.equal(lookLocked(one.canvasDir, "main", "1-ledger"), false);
  assert.equal(verdict(one, "src/looks/ledger.css", "b1"), null);
});

test("a round ready for review (--seen) records the hand-over; a round not passed records none", async () => {
  const { acceptSeen } = await import("../explore-map.mjs");
  const one = project({ go: true });
  recordLookPass({ canvasDir: one.canvasDir, slug: "main", id: "1-ledger", at: "2026-11-25T10:10:00.000Z" });
  acceptSeen({ canvasDir: one.canvasDir, slug: "main", state: { passed: false, options: [] } });
  assert.equal(lookLocked(one.canvasDir, "main", "1-ledger"), false, "a failed round is not handed over");
  acceptSeen({ canvasDir: one.canvasDir, slug: "main", state: { passed: true, options: [] } });
  assert.equal(lookLocked(one.canvasDir, "main", "1-ledger"), true);
});
