/**
 * The option check where an agent meets it: option-lint.mjs on a file's text, and hook.mjs before and after an edit of one.
 *
 *   CANVAS_TEST_PROJECT=<a project with typescript> node --test tool/tests/option-check.test.mjs
 *
 * What these tests prove:
 *   - A tag whose name the file binds itself (a parameter, a name taken apart from a list, a local const) is not "imported from
 *     nowhere"; a tag bound nowhere still is.
 *   - An edit is judged on the whole file it leaves. An Edit that changes a name without its import (or the import without the
 *     name) is refused, and the refusal says to change both in one edit and why; the same change made as one MultiEdit passes.
 *   - The after-edit hook leaves an option file exactly as the edit wrote it: same bytes, same inode, same modification time.
 *   The option check reads files with the project's own TypeScript: these tests take it from CANVAS_TEST_PROJECT and skip without it.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

import { lintOption, projectTypescript } from "../option-lint.mjs";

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

const OPTION_REL = "design-canvas/project/explore/cam/startup/1-checklist.tsx";
const MAP = { canvas: "cam", title: "Camera", questions: [{ id: "startup", surface: "The Startup Card", title: "What Does the Card Show?", options: 2, states: [{ id: "main", label: "Main" }] }] };

/** A project with its own icons, a git repository, the canvas folder and one question map. */
function project() {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "option-check-")));
  made.push(root);
  write(root, "package.json", JSON.stringify({ name: "camera", private: true }));
  write(root, "tsconfig.json", JSON.stringify({ compilerOptions: { paths: { "@/*": ["./*"] } } }));
  write(root, "components/icons.tsx", "export const Power = () => <svg />;\nexport const Bluetooth = () => <svg />;\nexport const BluetoothOff = () => <svg />;\n");
  mkdirSync(path.join(root, "node_modules"), { recursive: true });
  if (TS_FROM && existsSync(TS_FROM)) symlinkSync(TS_FROM, path.join(root, "node_modules", "typescript"));
  write(root, "design-canvas/project/explore/cam/map.json", JSON.stringify(MAP));
  spawnSync("git", ["init", "-q"], { cwd: root });
  return root;
}

const OPTION = `import { Bluetooth, Power } from "@/components/icons";

const CHECKS = [
  { Icon: Power, text: "Turn it on" },
  { Icon: Bluetooth, text: "Pair it" },
];

function Row({ icon: Glyph, text }: { icon: typeof Power; text: string }) {
  return <li><Glyph /> {text}</li>;
}

export const option = { label: "Checklist", note: "A numbered list of what to check" };
export const states = {
  main: () => {
    const First = CHECKS[0].Icon;
    return (
      <ul>
        <li><Bluetooth /> Connect</li>
        <li><First /> First</li>
        {CHECKS.map(({ Icon, text }) => (
          <li key={text}><Icon /> {text}</li>
        ))}
        {CHECKS.map((check) => <Row key={check.text} icon={check.Icon} text={check.text} />)}
      </ul>
    );
  },
};
`;

function hook(root, input) {
  const run = spawnSync(process.execPath, [path.join(TOOL, "hook.mjs"), "--project", root], { input: JSON.stringify(input), encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  return run.stdout ? JSON.parse(run.stdout).hookSpecificOutput : {};
}

withTs("a tag the file binds itself is not imported from nowhere; a tag bound nowhere is", () => {
  const root = project();
  const lint = (text) => lintOption({ ts: projectTypescript(root), root, file: path.join(root, OPTION_REL), text, question: MAP.questions[0], words: "" }).problems;
  assert.deepEqual(lint(OPTION), []);
  const missing = lint(OPTION.replace("<li><Bluetooth /> Connect</li>", "<li><Missing /> Connect</li>"));
  assert.equal(missing.length, 1, missing.join("\n"));
  assert.match(missing[0], /:18: <Missing> is not imported from anywhere$/);
});

withTs("an edit is judged on the whole file it leaves: a name and its import changed apart are refused with why, changed together they pass", () => {
  const root = project();
  write(root, OPTION_REL, OPTION);
  const file = path.join(root, OPTION_REL);
  const useOnly = { old_string: "<li><Bluetooth /> Connect</li>", new_string: "<li><BluetoothOff /> Connect</li>" };
  const importOnly = { old_string: 'import { Bluetooth, Power } from "@/components/icons";', new_string: 'import { BluetoothOff, Power } from "@/components/icons";' };
  const edit = (tool_name, tool_input) => hook(root, { hook_event_name: "PreToolUse", tool_name, tool_input: { file_path: file, ...tool_input } });

  const first = edit("Edit", useOnly);
  assert.equal(first.permissionDecision, "deny");
  assert.match(first.permissionDecisionReason, /<BluetoothOff> is not imported from anywhere/);
  assert.match(first.permissionDecisionReason, /change a name and its import in one edit \(one Edit whose text spans both lines, a MultiEdit, or a Write of the whole file\)$/);
  const second = edit("Edit", importOnly);
  assert.equal(second.permissionDecision, "deny");
  assert.match(second.permissionDecisionReason, /<Bluetooth> is not imported from anywhere/);
  assert.match(second.permissionDecisionReason, /in one edit/);

  /* The same change as one edit: Bluetooth stays imported for the list, BluetoothOff is added for the row. */
  const both = edit("MultiEdit", { edits: [useOnly, { old_string: "import { Bluetooth, Power }", new_string: "import { Bluetooth, BluetoothOff, Power }" }] });
  assert.equal(both.permissionDecision, undefined, JSON.stringify(both));
  const whole = edit("Write", { content: OPTION.replace("<Bluetooth /> Connect", "<Nowhere /> Connect") });
  assert.equal(whole.permissionDecision, "deny");
  assert.doesNotMatch(whole.permissionDecisionReason, /in one edit/, "a Write is already the whole file");
});

withTs("the after-edit hook leaves an option file exactly as the edit wrote it", () => {
  const root = project();
  write(root, OPTION_REL, OPTION);
  const file = path.join(root, OPTION_REL);
  const before = statSync(file, { bigint: true });
  for (const tool_name of ["Edit", "Write", "MultiEdit"]) hook(root, { hook_event_name: "PostToolUse", tool_name, tool_input: { file_path: file } });
  const now = statSync(file, { bigint: true });
  assert.equal(readFileSync(file, "utf8"), OPTION);
  assert.equal(now.ino, before.ino);
  assert.equal(now.mtimeNs, before.mtimeNs);
  assert.equal(now.ctimeNs, before.ctimeNs);
  assert.ok(existsSync(path.join(root, "design-canvas/generated/explore.tsx")), "the registry it rebuilds is its own file");
});
