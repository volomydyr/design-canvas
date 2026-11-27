/**
 * The option check refuses emoji drawn as interface and icons or pictures an option draws itself (option-lint.mjs
 * `ownDrawingProblems`, read by the `.tsx` check, the hook's check and every adapter's check).
 *
 *   CANVAS_TEST_PROJECT=<a project with typescript> node --test tool/tests/option-drawings.test.mjs
 *
 * What these tests prove:
 *   - Emoji in an option's text or strings are refused, naming the line; the legal marks are not emoji; a comment is not read.
 *   - Fixed SVG path data or polygon points in an option are refused as a drawing of its own, in a `<path d>`, a string, or an
 *     Android `pathData`; a path built from data (a chart line) is not; a path built in native code from fixed points is.
 *   - What the product's own code already draws passes: the same emoji, the same path data.
 *   - A `design-canvas:bespoke` line excuses neither.
 *   - The `.tsx` check (lintOption, as the hook runs it) and an adapter's own check (optionChecker) both carry the refusal.
 *   The `.tsx` part takes TypeScript from CANVAS_TEST_PROJECT and skips without it.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { lintOption, optionChecker, ownDrawingProblems, projectTypescript } from "../option-lint.mjs";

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
/** A product with its own icon (a path) and its own star rating (an emoji it already prints). */
function project() {
  const root = mkdtempSync(path.join(tmpdir(), "option-drawings-"));
  made.push(root);
  write(root, "package.json", JSON.stringify({ name: "planner", private: true }));
  write(root, "components/ui/button.tsx", "export const Button = (p: any) => <button {...p} />;\n");
  write(root, "components/icons.tsx", 'export const Bell = () => <svg viewBox="0 0 24 24"><path d="M12 2a6 6 0 0 0-6 6v4l-2 3h16l-2-3V8a6 6 0 0 0-6-6z" /></svg>;\n');
  write(root, "components/rating.tsx", 'export const Rating = ({ n }: { n: number }) => <span>{"⭐".repeat(n)}</span>;\n');
  mkdirSync(path.join(root, "design-canvas", "project", "explore", "tasks", "start"), { recursive: true });
  return root;
}
const FILE = (root) => path.join(root, "design-canvas/project/explore/tasks/start/1-header.tsx");
const drawn = (root, text) => ownDrawingProblems({ root, file: FILE(root), text }).join("\n");

test("emoji drawn as interface are refused, naming the line; legal marks and comments are not", () => {
  const root = project();
  assert.match(drawn(root, 'export const states = {\n  default: () => <span>🎉 Done</span>,\n};\n'), /^design-canvas\/project\/explore\/tasks\/start\/1-header\.tsx:2: draws emoji as interface \(🎉\): use the product's own icons or the icon library the option's plan names, never emoji$/);
  assert.match(drawn(root, 'const label = "Saved ✔";\n'), /:1: draws emoji as interface \(✔\)/);
  assert.match(drawn(root, 'const flag = "🇺🇸";\n'), /draws emoji as interface/);
  assert.equal(drawn(root, 'const legal = "© 2026 Planner™, Registered®";\n'), "");
  assert.equal(drawn(root, '// a 🎉 in a comment is not drawn\n/* nor ✔ here */\nconst ok = "https://example.com/a";\n'), "");
  assert.equal(drawn(root, 'const done = "✓ Done";\nconst next = "Next →";\n'), "", "a check mark and an arrow of plain text are no emoji");
  assert.equal(drawn(root, 'export const states = { default: () => <span>{"⭐".repeat(3)}</span> };\n'), "", "the product prints this emoji itself");
});

test("an icon or picture the option draws itself is refused; data-drawn lines and the product's own drawings pass", () => {
  const root = project();
  const own = 'export const states = {\n  default: () => <svg viewBox="0 0 24 24"><path d="M3 12h18M12 3v18" /></svg>,\n};\n';
  assert.match(drawn(root, own), /^design-canvas\/project\/explore\/tasks\/start\/1-header\.tsx:2: draws its own icon or picture \(fixed path data\): take it from the product's own icons or the library the option's plan names, never a drawing made in the option$/);
  assert.match(drawn(root, 'const ICON = "M4 4 L20 4 L20 20 Z";\n'), /:1: draws its own icon or picture/);
  assert.match(drawn(root, 'const tick = <path d={"m5 12 5 5 9-11"} />;\n'), /draws its own icon or picture/);
  assert.match(drawn(root, '<polygon points="12,2 15,9 22,9 17,14 19,21 12,17" />\n'), /draws its own icon or picture/);
  assert.match(drawn(root, '<vector><path android:pathData="M12,2L2,22h20z" /></vector>\n'), /draws its own icon or picture/);
  assert.equal(drawn(root, "const line = <path d={points.map((p, i) => `${i ? 'L' : 'M'}${p.x} ${p.y}`).join(' ')} />;\n"), "", "a chart line drawn from data");
  assert.equal(drawn(root, 'const label = "Monday 12";\nconst size = "M";\n'), "", "words are no path");
  assert.equal(drawn(root, 'const bell = <path d="M12 2a6 6 0 0 0-6 6v4l-2 3h16l-2-3V8a6 6 0 0 0-6-6z" />;\n'), "", "the product's own icon, word for word");
  assert.equal(drawn(root, 'const bell = <path d="M12,2 a6,6 0 0 0 -6,6 v4 l-2,3 h16 l-2,-3 V8 a6,6 0 0 0 -6,-6 z" />;\n'), "", "the product's own icon, spaced differently");
});

test("a shape built in native code from fixed points is a drawing too", () => {
  const root = project();
  const swift = "Path { path in\n  path.move(to: CGPoint(x: 2, y: 2))\n  path.addLine(to: CGPoint(x: 22, y: 2))\n  path.addLine(to: CGPoint(x: 12, y: 20))\n}\n";
  assert.match(drawn(root, swift), /:2: draws its own shape from fixed points \(3 path calls\)/);
  const compose = "val p = Path().apply {\n  moveTo(2f, 2f)\n  lineTo(22f, 2f)\n  lineTo(12f, 20f)\n  close()\n}\n";
  assert.match(drawn(root, compose), /draws its own shape from fixed points/);
  assert.equal(drawn(root, "path.moveTo(0, size.height)\npath.lineTo(size.width * progress, size.height)\n"), "", "a path from the layout's own sizes");
});

test("a bespoke line excuses neither emoji nor a drawing", () => {
  const root = project();
  const text = '// design-canvas:bespoke a one-off celebration mark\nconst party = <span>🎉</span>;\n// design-canvas:bespoke a custom icon\nconst plus = <path d="M12 5v14M5 12h14" />;\n';
  const problems = drawn(root, text);
  assert.match(problems, /:2: draws emoji as interface/);
  assert.match(problems, /:4: draws its own icon or picture/);
});

test("an adapter's own option check carries the refusal beside its own problems", async () => {
  const root = project();
  const adapter = { option: { ext: ".js", pattern: /^\d+-[a-z0-9-]+\.js$/, idOf: (file) => path.basename(file, ".js") }, lintOption: () => ({ problems: ["its own problem"] }) };
  const checker = optionChecker({ root, canvasDir: path.join(root, "design-canvas"), slug: "tasks", adapter });
  const result = await checker.check({ file: FILE(root).replace(/\.tsx$/, ".js"), text: 'export const states = { default: () => "<b>🔥 Hot</b>" };\n', question: { states: [{ id: "default" }] } });
  assert.equal(result.problems[0], "its own problem");
  assert.match(result.problems[1], /1-header\.js:1: draws emoji as interface \(🔥\)/);
  const asynchronous = { ...adapter, lintOption: async () => [] };
  const later = await optionChecker({ root, canvasDir: path.join(root, "design-canvas"), slug: "tasks", adapter: asynchronous }).check({ file: FILE(root), text: 'const p = "M1 1 L9 9 L1 9 Z";\n', question: { states: [] } });
  assert.match(later.problems.join("\n"), /draws its own icon or picture/);
});

withTs("the .tsx check (the hook's and the round's) refuses them, and a clean option still passes", () => {
  const root = project();
  mkdirSync(path.join(root, "node_modules"), { recursive: true });
  symlinkSync(TS_FROM, path.join(root, "node_modules", "typescript"));
  const ts = projectTypescript(root);
  const question = { options: 2, states: [{ id: "default" }] };
  const lint = (text) => lintOption({ ts, root, file: FILE(root), text, question, words: "", inScreen: false }).problems.join("\n");
  const clean = 'import { Button } from "@/components/ui/button";\nexport const option = { label: "Start From the Header", note: "A button in the header" };\nexport const states = { default: () => <Button>New Task</Button> };\n';
  write(root, "tsconfig.json", JSON.stringify({ compilerOptions: { paths: { "@/*": ["./*"] } } }));
  assert.equal(lint(clean), "");
  assert.match(lint(clean.replace("New Task", "✨ New Task")), /:3: draws emoji as interface \(✨\)/);
  assert.match(lint(clean.replace("<Button>New Task</Button>", '<Button><svg width="16" height="16" viewBox="0 0 16 16"><path d="M8 2v12M2 8h12" /></svg>New Task</Button>')), /:3: draws its own icon or picture/);
});
