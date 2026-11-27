/**
 * Edits sent side by side to one option file, as the option check in hook.mjs judges them: each one alone, on the text it would
 * leave. A change made in two halves (an opening tag and its closing tag) must not be able to land one half without the other.
 *
 *   CANVAS_TEST_PROJECT=<a project with typescript> node --test tool/tests/option-edits.test.mjs
 *
 * What these tests prove:
 *   - Each half of a wrapping change (`<>` before a dialog, `</>` after it) is refused on its own, whatever order the two are
 *     judged in, so the file on disk is never left with one half: it stays as it was, and it parses.
 *   - The refusal names the syntax error instead of the export problems a broken parse reads as, and (for an Edit or MultiEdit)
 *     says to make the change in one edit; the same change as one MultiEdit passes, and a Write that does not parse is refused.
 *   - A file that already fails to parse is not held to it: the edit that completes it, and any other edit, are judged as before.
 *   The option check reads files with the project's own TypeScript: these tests take it from CANVAS_TEST_PROJECT and skip without it.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

const TOOL = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const TS_FROM = process.env.CANVAS_TEST_PROJECT && path.join(process.env.CANVAS_TEST_PROJECT, "node_modules", "typescript");
const withTs = TS_FROM && existsSync(TS_FROM) ? test : (name, run) => test(name, { skip: "set CANVAS_TEST_PROJECT to a project with typescript" }, run);
const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
const write = (root, file, text) => {
  mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  writeFileSync(path.join(root, file), text);
};

const OPTION_REL = "design-canvas/project/explore/stock/receive-done/1-receipt.tsx";
const MAP = { canvas: "stock", title: "Stock", questions: [{ id: "receive-done", surface: "Stock Received", title: "What Shows After Receiving?", options: 2, states: [{ id: "main", label: "Main" }] }] };

/** A project with its own dialog part, a git repository, the canvas folder and one question map. */
function project() {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "option-edits-")));
  made.push(root);
  write(root, "package.json", JSON.stringify({ name: "stock", private: true }));
  write(root, "tsconfig.json", JSON.stringify({ compilerOptions: { paths: { "@/*": ["./*"] } } }));
  write(root, "components/action-dialog.tsx", "export const ActionDialog = (props: { open: boolean; title: string; children?: unknown }) => null;\n");
  mkdirSync(path.join(root, "node_modules"), { recursive: true });
  if (TS_FROM && existsSync(TS_FROM)) symlinkSync(TS_FROM, path.join(root, "node_modules", "typescript"));
  write(root, "design-canvas/project/explore/stock/map.json", JSON.stringify(MAP));
  spawnSync("git", ["init", "-q"], { cwd: root });
  return root;
}

/* The shape of the options where the half-edited file was met: the component first, its exports after it. */
const OPTION = `import { ActionDialog } from "@/components/action-dialog";

function Receipt(props: { open: boolean }) {
  return (
    <ActionDialog
      open={props.open}
      title="Receive Stock"
    >
      <p>Three pieces received</p>
    </ActionDialog>
  );
}

export const option = { label: "A Receipt", note: "The pieces received, listed like a receipt" };
export const states = {
  main: () => <Receipt open />,
};
`;

/* One change in two halves: a screen-reader title beside the dialog needs a fragment around both. */
const OPENING = { old_string: "    <ActionDialog\n      open={props.open}", new_string: '    <>\n    <span className="sr-only">Receive Stock</span>\n    <ActionDialog\n      open={props.open}' };
const CLOSING = { old_string: "    </ActionDialog>\n  );", new_string: "    </ActionDialog>\n    </>\n  );" };

function hook(root, input) {
  const run = spawnSync(process.execPath, [path.join(TOOL, "hook.mjs"), "--project", root], { input: JSON.stringify(input), encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  return run.stdout ? JSON.parse(run.stdout).hookSpecificOutput : {};
}

/** An edit as the agent's tool makes it: judged by the hook first, written only when the hook lets it through. */
function edit(root, tool_name, tool_input) {
  const file = path.join(root, OPTION_REL);
  const verdict = hook(root, { hook_event_name: "PreToolUse", tool_name, tool_input: { file_path: file, ...tool_input } });
  if (verdict.permissionDecision === "deny") return verdict;
  const text = readFileSync(file, "utf8");
  const edits = tool_name === "MultiEdit" ? tool_input.edits : [tool_input];
  writeFileSync(file, edits.reduce((now, one) => now.replace(one.old_string, () => one.new_string), text));
  return verdict;
}

for (const [order, first, second] of [
  ["opening first", OPENING, CLOSING],
  ["closing first", CLOSING, OPENING],
]) {
  withTs(`a change in two halves sent as two edits (${order}) lands neither half, and the file stays whole`, () => {
    const root = project();
    write(root, OPTION_REL, OPTION);
    const one = edit(root, "Edit", first);
    const two = edit(root, "Edit", second);
    assert.equal(one.permissionDecision, "deny", "the first half alone leaves a file that does not parse");
    assert.equal(two.permissionDecision, "deny", "the second half alone leaves a file that does not parse");
    assert.equal(readFileSync(path.join(root, OPTION_REL), "utf8"), OPTION, "neither half was written");
    for (const verdict of [one, two]) {
      assert.match(verdict.permissionDecisionReason, /does not parse/);
      assert.match(verdict.permissionDecisionReason, /:\d+: /, "names the line of the syntax error");
      assert.match(verdict.permissionDecisionReason, /in one edit \(one Edit whose text spans them, a MultiEdit, or a Write of the whole file\)/);
      assert.doesNotMatch(verdict.permissionDecisionReason, /exports no `option` object/, "a broken parse is named as such, not as missing exports");
    }
  });
}

withTs("the same change as one MultiEdit passes; a Write of a file that does not parse is refused without the one-edit line", () => {
  const root = project();
  write(root, OPTION_REL, OPTION);
  const both = edit(root, "MultiEdit", { edits: [OPENING, CLOSING] });
  assert.equal(both.permissionDecision, undefined, JSON.stringify(both));
  assert.match(readFileSync(path.join(root, OPTION_REL), "utf8"), /<>\n[\s\S]*<\/>\n {2}\);/);
  const half = edit(root, "Write", { content: OPTION.replace(CLOSING.old_string, CLOSING.new_string) });
  assert.equal(half.permissionDecision, "deny");
  assert.match(half.permissionDecisionReason, /does not parse/);
  assert.doesNotMatch(half.permissionDecisionReason, /in one edit/, "a Write is already the whole file");
});

withTs("a file that already fails to parse is judged as before: the edit that completes it passes, and so does another edit", () => {
  const root = project();
  const halfEdited = OPTION.replace(CLOSING.old_string, CLOSING.new_string);
  write(root, OPTION_REL, halfEdited);
  const other = edit(root, "Edit", { old_string: "Three pieces received", new_string: "Three pieces in stock" });
  assert.equal(other.permissionDecision, undefined, JSON.stringify(other));
  const completes = edit(root, "Edit", OPENING);
  assert.equal(completes.permissionDecision, undefined, JSON.stringify(completes));
});

withTs("an edit that keeps the file parsing is judged by the option check alone, as before", () => {
  const root = project();
  write(root, OPTION_REL, OPTION);
  const raw = edit(root, "Edit", { old_string: "<p>Three pieces received</p>", new_string: "<button>Done</button>" });
  assert.equal(raw.permissionDecision, "deny");
  assert.match(raw.permissionDecisionReason, /a raw <button>/);
  assert.doesNotMatch(raw.permissionDecisionReason, /does not parse/);
  const fine = edit(root, "Edit", { old_string: "Three pieces received", new_string: "Three pieces in stock" });
  assert.equal(fine.permissionDecision, undefined, JSON.stringify(fine));
});
