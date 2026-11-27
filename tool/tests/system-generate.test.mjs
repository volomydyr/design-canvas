/**
 * The Design System tab written from what the screens drew (tool/system-generate.mjs): how a part's recorded instances become
 * named variants, which states it has, which group each job sits in, the file the project imports and the plan the capture
 * reads. No app, no browser.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { leftOutByTsconfig } from "../closure.mjs";
import { rootElement } from "../components.mjs";
import { GROUPS, lookDefaults, partVariants, passedSystemCheck, placeOf, readSystemCheck, recordSystemCheck, setsFor, statesOf, systemFile, systemLater, systemPlan, variantName } from "../system-generate.mjs";

test("a part the project's tsconfig keeps out of its type check is read as left out", () => {
  const root = mkdtempSync(path.join(tmpdir(), "system-tsconfig-"));
  try {
    writeFileSync(
      path.join(root, "tsconfig.json"),
      '{\n  "compilerOptions": {},\n  "include": ["**/*.ts", "**/*.tsx"], // the app\'s own\n  "exclude": ["node_modules", "src/components/common",],\n}\n',
    );
    const leftOut = leftOutByTsconfig(root);
    assert.equal(leftOut("src/components/common/Empty.tsx"), true);
    assert.equal(leftOut("src/components/ui/button.tsx"), false);
    assert.equal(leftOut("src/styles/app.css"), true, "outside include");
    assert.equal(leftOutByTsconfig(path.join(root, "none"))("src/components/common/Empty.tsx"), false, "no tsconfig, nothing left out");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("Other reads last", () => {
  assert.deepEqual(GROUPS, ["Buttons", "Fields", "Selects", "Toggles and tabs", "Badges", "Cards", "Tables", "Dialogs and sheets", "Menus and tooltips", "Other"]);
});

test("a part whose name gives no job is placed by what it draws at its root, and a list or layout shape is Other", () => {
  /* The root is the outermost return: early nulls and returns inside a .map are passed over, a fragment reads as its first child. */
  const limit = `export function ProductLimit({ open }) {
  if (!open) return null;
  const rows = items.map((one) => { return <li key={one}>{"{"}</li>; });
  return (
    <Dialog open={open}><DialogContent>{rows}</DialogContent></Dialog>
  );
}
export const Other = () => <div />;`;
  assert.equal(rootElement(limit, "ProductLimit"), "Dialog");
  assert.equal(rootElement(limit, "Other"), "div");
  assert.equal(rootElement("export const Wrap = forwardRef((props, ref) => (\n  <>\n    <ToggleGroupPrimitive.Root ref={ref} />\n  </>\n));", "Wrap"), "ToggleGroupPrimitive.Root");
  assert.equal(rootElement("export function Ghost() { return null; }", "Ghost"), null);
  assert.equal(placeOf("ProductLimit", "Dialog"), "dialog", "a part drawing a dialog sits with the dialogs");
  assert.equal(placeOf("ShareEyebrow", "Tag"), "pill or badge");
  assert.equal(placeOf("SliderTip", "TooltipProvider"), "tooltip", "a library primitive is read by its own name");
  assert.equal(placeOf("ChipGroup", "ToggleGroupPrimitive.Root"), "toggle");
  assert.equal(placeOf("AiToolTile", "button"), "button", "a raw element's job");
  assert.equal(placeOf("UserSelect", "div"), "select", "the name's job comes first");
  assert.equal(placeOf("CreditsRow", "div"), null, "a row is no group of its own");
  assert.equal(placeOf("GripTile", "li"), null);
  assert.equal(placeOf("SharePageHeader", "header"), null, "a layout piece is no group of its own");
  assert.equal(placeOf("Accordion", "CollapsibleSection"), null);
  assert.equal(placeOf("Panel", "aside"), null);
  assert.equal(placeOf("Avatar", "AvatarPrimitive.Root"), null, "nothing says: Other");
});

test("a job word anywhere in a library part's name places it", () => {
  assert.equal(placeOf("RadioGroup", "RadioGroupPrimitive.Root"), "toggle");
  assert.equal(placeOf("Command", "CommandPrimitive"), "menu");
  assert.equal(placeOf("Label", "LabelPrimitive.Root"), "text field");
  assert.equal(placeOf("FormControl", "Slot"), "text field");
  assert.equal(placeOf("Slider", "SliderPrimitive.Root"), "text field");
  assert.equal(placeOf("SearchBar", "div"), "text field", "a search bar is a field, not a layout bar");
  assert.equal(placeOf("ProgressBar", "div"), null, "a progress bar stays in Other");
  for (const name of ["Progress", "Skeleton", "Toast", "Avatar", "Carousel"]) assert.equal(placeOf(name, "div"), null, `${name} stays in Other`);
  assert.equal(placeOf("SearchButton", "button"), "button", "the last word's job still comes first");
  assert.equal(placeOf("StatusBar", "div"), null, "a shape word with no job word is Other");
});

test("the generator's groups and the tab's are one list, and the capture's slug is the Design System canvas's", () => {
  const core = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "core");
  const systemTs = readFileSync(path.join(core, "system.ts"), "utf8");
  const listed = systemTs.match(/export const SYSTEM_GROUPS = \[([^\]]*)\]/)?.[1];
  const other = systemTs.match(/export const SYSTEM_OTHER = "([^"]+)"/)?.[1];
  assert.ok(listed && other, "SYSTEM_GROUPS and SYSTEM_OTHER are read from core/system.ts");
  assert.deepEqual(GROUPS, [...[...listed.matchAll(/"([^"]+)"/g)].map((one) => one[1]), other]);
  const slug = readFileSync(path.join(core, "types.ts"), "utf8").match(/export const DESIGN_SYSTEM_SLUG = "([^"]+)"/)?.[1];
  const capture = readFileSync(path.join(core, "..", "tool", "system-capture.mjs"), "utf8").match(/const DESIGN_SYSTEM_SLUG = "([^"]+)"/)?.[1];
  assert.ok(slug && capture);
  assert.equal(capture, slug);
});

/* A kit button as the screens drew it: what each instance was handed, on which screen, and where it sat. */
const KIT_TEXT = `import { Button } from "@/components/tasks/ui-button";
export const KitButton = React.forwardRef(function KitButton({ tone = "secondary", size = "md", icon: Icon, className, children, ...rest }, ref) {
  return <Button ref={ref} className={className} {...rest}>{Icon ? <Icon /> : null}{children}</Button>;
});`;
const handed = (screen, p, c, extra = {}) => ({ name: "KitButton", screen, canvas: "pd", shot: `${screen}.webp`, frame: { w: 1440, h: 900 }, p, c, n: 1, b: { x: 10, y: 10, w: 120, h: 36 }, ...extra });
const kitUse = () => ({
  part: "KitButton",
  file: "components/kit/kit-button.tsx",
  screens: new Set(["a", "b", "c"]),
  on: new Map(),
  pictures: new Map(["a", "b", "c"].map((screen) => [screen, { canvas: "pd", file: `${screen}.webp`, frame: { w: 1440, h: 900 } }])),
  handed: [
    handed("a", { tone: "primary" }, ["Save Changes"]),
    handed("a", { icon: { $c: "Printer" } }, ["Print Label"]),
    handed("b", { icon: { $c: "Printer" } }, ["Print Label"], { n: 3 }),
    handed("b", { icon: { $c: "Printer" } }, ["Print"]),
    handed("c", { size: "sm", icon: { $c: "Printer" } }, ["Print Label"]),
    handed("a", { icon: { $c: "Ellipsis" } }, undefined, { b: { x: 0, y: 0, w: 36, h: 36 } }),
    handed("b", { icon: { $c: "Ellipsis" } }, undefined),
    handed("c", { icon: { $c: "Ellipsis" } }, undefined),
    handed("c", { tone: "label-danger" }, [{ i: "Trash2", k: "size-4" }, "Remove Stone"]),
    /* The library button inside each kit button is how the kit button is built, never its variants. */
    { ...handed("a", { variant: "default" }, ["Save Changes"]), name: "Button" },
  ],
});
const KIT_PROPS = { tone: ["primary", "secondary", "ghost", "label", "label-danger"], size: ["md", "sm"] };

test("a part's variants: its instances grouped by the props that set its look, named in plain words, counted in screens", () => {
  assert.deepEqual(lookDefaults(KIT_TEXT), { tone: "secondary", size: "md" });
  const variants = partVariants(kitUse(), { text: KIT_TEXT, declared: KIT_PROPS });
  assert.deepEqual(
    variants.map((one) => [one.id, one.label, one.screens.length]),
    [
      ["secondary-icon-only", "Secondary, icon only", 3],
      ["secondary", "Secondary", 2],
      ["label-danger", "Label, danger", 1],
      ["primary", "Primary", 1],
      ["secondary-small", "Secondary, small", 1],
    ],
  );
  const secondary = variants.find((one) => one.id === "secondary");
  assert.deepEqual(secondary.children, ["Print Label"], "the content most of its instances got");
  assert.deepEqual(secondary.props, { icon: { $c: "Printer" } });
  assert.deepEqual(secondary.from, { canvas: "pd", file: "a.webp", box: { x: 10, y: 10, w: 120, h: 36 } }, "cut from where that content sits");
  assert.deepEqual(variants[0].size, { w: 36, h: 36 });
  /* A part no screen handed anything: one Default, cut from its biggest box. */
  const bare = partVariants({ part: "Card", screens: new Set(["a"]), handed: [], on: new Map([["a", [{ x: 0, y: 0, w: 300, h: 200 }, { x: 0, y: 0, w: 20, h: 20 }]]]), pictures: new Map([["a", { canvas: "pd", file: "a.webp", frame: { w: 1440 } }]]) });
  assert.deepEqual(bare.map((one) => [one.label, one.recorded ?? false, one.from.box.w]), [["Default", false, 300]]);
});

test("a variant's name: the naming prop always, a size only when it is not the usual one, switches by their words", () => {
  const keys = { words: ["variant", "size"], switches: ["grouped"] };
  assert.equal(variantName({ variant: "default", size: "default" }, keys, { size: "default" }), "Default");
  assert.equal(variantName({ variant: "outline", size: "sm" }, keys), "Outline, small");
  assert.equal(variantName({ variant: "ghost", size: "lg", grouped: true }, keys), "Ghost, large, grouped");
  assert.equal(variantName({}, { words: [], switches: [] }), "Default");
});

test("a part's states: Hover and Focus for what a person points at, Disabled and Busy only when the part takes them", () => {
  assert.deepEqual(statesOf("button", ["export function B({ busy, disabled }) {}"]), { columns: ["default", "hover", "focus", "disabled", "busy"], busy: "busy" });
  assert.deepEqual(statesOf("button", ["export function B() {}"], new Set(["loading"])), { columns: ["default", "hover", "focus", "busy"], busy: "loading" });
  assert.deepEqual(statesOf("text field", ["<input disabled={disabled} />"]), { columns: ["default", "hover", "focus", "disabled"], busy: null });
  assert.deepEqual(statesOf("pill or badge", ["disabled busy"]), { columns: ["default", "disabled", "busy"], busy: "busy" });
  assert.deepEqual(statesOf("dialog", ["disabled"]), { columns: ["default"], busy: null }, "a part cut from its screens has its Default only");
});

test("the file draws each control with the props the screens handed it; a dialog is planned as pictures cut from its screens", () => {
  const index = {
    components: {
      "components/kit/kit-button.tsx": { exports: ["KitButton"], imports: ["components/tasks/ui-button.tsx"], props: KIT_PROPS },
      "components/tasks/ui-button.tsx": { exports: ["Button"], imports: [] },
      "components/ui/dialog.tsx": { exports: ["Dialog", "DialogContent"], imports: [] },
      "components/toolbar.tsx": { exports: ["Toolbar"], imports: [] },
    },
  };
  const texts = {
    "components/kit/kit-button.tsx": KIT_TEXT,
    "components/tasks/ui-button.tsx": "export function Button({ busy, disabled, ...props }) { return <button disabled={disabled || busy} {...props} />; }",
    "components/ui/dialog.tsx": "export const Dialog = Root;\nexport const DialogContent = (props) => <Content {...props} />;",
    "components/toolbar.tsx": 'import { Printer, Ellipsis } from "lucide-react";\nimport { Trash2 } from "lucide-react";\nexport function Toolbar() { return null; }',
  };
  const dialogUse = { part: "Dialog", screens: new Set(["a"]), handed: [], on: new Map([["a", [{ x: 400, y: 40, w: 640, h: 820 }]]]), pictures: new Map([["a", { canvas: "pd", file: "a.webp", frame: { w: 1440 } }]]) };
  const sets = setsFor(index, {
    fileFrom: (file) => `../../${file.replace(/\.tsx$/, "")}`,
    readFile: (file) => texts[file] ?? null,
    drawn: [
      { file: "components/kit/kit-button.tsx", part: "KitButton", job: "button", screens: 3, use: kitUse() },
      { file: "components/ui/dialog.tsx", part: "Dialog", job: "dialog", screens: 1, use: dialogUse },
    ],
  });
  assert.deepEqual(sets.map((one) => [one.id, one.group, one.columns.join(",")]), [["kit-button", "Buttons", "default,hover,focus,disabled,busy"], ["dialog", "Dialogs and sheets", "default"]]);
  const file = systemFile(sets);
  assert.match(file, /^import \{ KitButton as Part0 \} from "\.\.\/\.\.\/components\/kit\/kit-button";$/m);
  assert.match(file, /^import \{ Ellipsis as Icon\d \} from "lucide-react";$/m);
  assert.match(file, /rows: \[\{"id":"secondary-icon-only","label":"Secondary, icon only","screens":3\}/);
  assert.match(file, /case "secondary-small":\n\s+return <Part0 \{\.\.\.\(\{ "size": "sm", "icon": Icon\d \} as Record<string, never>\)\} \{\.\.\.\(state as Record<string, never>\)\}>\{"Print Label"\}<\/Part0>;/);
  assert.match(file, /case "label-danger":\n\s+return <Part0 [^\n]*><Icon\d className="size-4" \/>\{"Remove Stone"\}<\/Part0>;/);
  assert.match(file, /const state = column === "disabled" \? \{ disabled: true \} : column === "busy" \? \{ "busy": true \} : \{\};/);
  assert.doesNotMatch(file, /Dialog/, "a dialog's content is its caller's: never drawn from props");
  assert.doesNotMatch(file, />KitButton</, "never the part's own name as its content");
  const plan = systemPlan(sets).sets.find((one) => one.id === "dialog");
  assert.deepEqual(plan.variants, [{ id: "default", label: "Default", screens: ["a"], replay: false, size: { w: 640, h: 820 }, from: { canvas: "pd", file: "a.webp", box: { x: 400, y: 40, w: 640, h: 820 } } }]);
  /* An icon no project file imports cannot be drawn: that variant is cut from its screen. */
  const lost = setsFor({ ...index, components: { ...index.components, "components/toolbar.tsx": { exports: ["Toolbar"], imports: [] } } }, {
    fileFrom: (one) => one,
    readFile: (one) => (one === "components/toolbar.tsx" ? "export function Toolbar() { return null; }" : (texts[one] ?? null)),
    drawn: [{ file: "components/kit/kit-button.tsx", part: "KitButton", job: "button", screens: 3, use: kitUse() }],
  });
  assert.deepEqual(lost[0].variants.filter((one) => one.replay).map((one) => one.id), ["primary"]);
  assert.deepEqual(setsFor(index, { fileFrom: (one) => one, drawn: null }), [], "no screen recorded what it draws: no Design System");
});

test("--later puts the tab on hold with no other argument, and --now ends the hold", () => {
  const root = mkdtempSync(path.join(tmpdir(), "system-later-"));
  try {
    mkdirSync(path.join(root, "design-canvas"), { recursive: true });
    const tool = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "system-generate.mjs");
    const run = (...args) => spawnSync(process.execPath, [tool, ...args, "--project", root], { encoding: "utf8" });
    const canvasDir = path.join(root, "design-canvas");
    assert.equal(systemLater(canvasDir), null);
    const held = run("--later");
    assert.equal(held.status, 0, held.stderr);
    assert.ok(systemLater(canvasDir), "on hold");
    assert.notEqual(run("--later", "--said-file", "said.txt").status, 0, "--said-file is not a flag it takes");
    assert.equal(run("--now").status, 0);
    assert.equal(systemLater(canvasDir), null);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("an unknown flag or a folder with no canvas writes nothing", () => {
  const root = mkdtempSync(path.join(tmpdir(), "system-guard-"));
  try {
    const tool = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "system-generate.mjs");
    const run = (...args) => spawnSync(process.execPath, [tool, ...args, "--project", root], { encoding: "utf8" });
    const help = run("--help");
    assert.notEqual(help.status, 0);
    assert.match(help.stderr, /--help is not a flag it takes/);
    const bare = run();
    assert.notEqual(bare.status, 0);
    assert.match(bare.stderr, /no canvas installed/);
    assert.equal(existsSync(path.join(root, "design-canvas")), false, "nothing written");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a file's area: its feature folder under components, its first route segment under app, route groups skipped", async () => {
  const { areaOf } = await import("../components.mjs");
  assert.equal(areaOf("src/components/share-page/filters/rail.tsx"), "components/share-page");
  assert.equal(areaOf("components/button.tsx"), "components");
  assert.equal(areaOf("app/(shell)/tasks/[id]/page.tsx"), "app/tasks");
  assert.equal(areaOf("lib/format.ts"), "lib");
});

test("the Design System check's verdict: its failures kept, and a pass trusted only on the pictures it judged", () => {
  const root = mkdtempSync(path.join(tmpdir(), "system-check-"));
  try {
    const canvasDir = path.join(root, "design-canvas");
    mkdirSync(path.join(canvasDir, "shots", "_system"), { recursive: true });
    const built = (at) => writeFileSync(path.join(canvasDir, "shots", "_system", "manifest.json"), JSON.stringify({ builtAt: at, sets: [] }));
    built("t1");
    const failedRun = "checking\n\n1 FAILURE(S):\n  - input: no picture of \"Input\" rendered\nFAIL: 1 failure";
    const failed = recordSystemCheck(canvasDir, { status: 1, output: failedRun, builtAt: "t1" });
    assert.equal(failed.ok, false);
    assert.deepEqual(failed.failures, ['input: no picture of "Input" rendered']);
    assert.equal(failed.verdict, "FAIL: 1 failure");
    assert.equal(passedSystemCheck(canvasDir), null, "a failed check is run again");
    assert.deepEqual(recordSystemCheck(canvasDir, { status: 2, output: "", builtAt: "t1" }).failures, ["exit 2"], "a check that said nothing still fails");
    recordSystemCheck(canvasDir, { status: 0, output: "PASS", builtAt: "t1" });
    assert.equal(passedSystemCheck(canvasDir)?.ok, true);
    built("t2");
    assert.equal(passedSystemCheck(canvasDir), null, "new pictures are checked again");
    assert.equal(readSystemCheck(canvasDir)?.builtAt, "t1");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
