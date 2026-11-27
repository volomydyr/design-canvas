/**
 * Tests for what a file's components are (`component-exports.mjs`) and what it imports (`imports.mjs`): the readings the component
 * lookup, the Design System sets and what a fix reaches share.
 *
 *   node --test tool/tests/imports.test.mjs
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { componentExports, exportedComponents, stripComments } from "../component-exports.mjs";
import { findDefinition, importItems } from "../imports.mjs";

const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
const IMPORT_LINE = `import { RegionBreakdown } from "@/components/library/region-breakdown";\n`;

test("a component is a function, an arrow, a function expression or a memo/forwardRef/lazy call; a constant is logic", () => {
  const text = [
    `export function Plain() { return <a />; }`,
    `export async function AsyncOne() { return <a />; }`,
    `export const Arrow = () => <a />;`,
    `export const ArrowBody = ({ a, b = fn() }: Props) => { return <a />; };`,
    `export const SingleParam = props => <a />;`,
    `export const AsyncArrow = async () => <a />;`,
    `export const Generic = <T,>(props: P<T>) => <a />;`,
    `export const Typed: React.FC<Props> = (props) => <a />;`,
    `export const TypedFn: (a: string) => JSX.Element = (a) => <a />;`,
    `export const ReturnType = (a: string): JSX.Element => <a />;`,
    `export const Expr = function () { return <a />; };`,
    `export const NamedExpr = function Inner() { return <a />; };`,
    `export const Memoed = memo(function Inner() { return <a />; });`,
    `export const Forwarded = forwardRef<HTMLDivElement, Props>((props, ref) => <a />);`,
    `export const Lazied = lazy(() => import("./x"));`,
    `export const ReactMemo = React.memo(Inner);`,
    `export const ReactForward = React.forwardRef((props, ref) => <a />);`,
    `export class Klass extends React.Component {}`,
    /* Not components. */
    `export const Spacing = "3rem";`,
    `export const FormSchema = z.object({ a: z.string() });`,
    `export const FormContext = createContext(null);`,
    `export const BarHeight = 3.25;`,
    `export const Config = { a: 1 };`,
    `export const Call = (1 + 2) * 3;`,
    `export const Typed2: Record<string, number> = { a: 1 };`,
    `export const ALL_CAPS = () => <a />;`,
    `export const useThing = () => 1;`,
    `export class ApiError extends Error {}`,
    `export function useHook() {}`,
  ].join("\n");
  assert.deepEqual(componentExports(text).named, [
    "Plain", "AsyncOne", "Klass", "Arrow", "ArrowBody", "SingleParam", "AsyncArrow", "Generic", "Typed", "TypedFn", "ReturnType", "Expr", "NamedExpr", "Memoed", "Forwarded", "Lazied", "ReactMemo", "ReactForward",
  ]);
  /* A comment never makes one. */
  assert.deepEqual(exportedComponents(`// export const Ghost = () => <a />;\n/* export function Shadow() {} */\n`), []);
});

test("type arguments holding a function type still declare a component", () => {
  /* A wrapper whose inline props type holds a function type is still a component, not logic. */
  const found = componentExports(
    [
      `export const MenuRow = forwardRef<HTMLButtonElement, { label: string; onSelect?: () => void }>((p, r) => <a />);`,
      `export const Spread = React.forwardRef<\n  HTMLDivElement,\n  { onDone?: (value: string) => void }\n>((p, r) => <a />);`,
      `export const Memoed = React.memo<{ onX?: () => void }>((p) => <a />);`,
      `export const Lazied2 = lazy<{ onX?: () => void }>(() => import("./x"));`,
      `const Inner = (p) => <a />;`,
      `export const Watched = observer<{ onX?: () => void }>(Inner);`,
      /* Still logic: a call that is not a wrapper, whatever its type arguments hold. */
      `export const Total = sum<{ f?: () => void }>(items);`,
      `export const Shape = z.object<{ f?: () => void }>({ a: 1 });`,
    ].join("\n"),
  );
  assert.deepEqual(found.named.sort(), ["Lazied2", "Memoed", "MenuRow", "Spread", "Watched"]);
  /* An unterminated type argument list cannot hang the scan or invent a component. */
  assert.deepEqual(componentExports(`export const Broken = forwardRef<HTMLDivElement, { a: (`).named, []);
});

test("export lists and default exports count only when the local declaration is a component", () => {
  const text = [
    `const Local = () => <a />;`,
    `const Limit = 5;`,
    `function Fn() { return <a />; }`,
    `export { Local, Limit, Fn as Renamed, Local as default };`,
  ].join("\n");
  const found = componentExports(text);
  assert.deepEqual(found.named.sort(), ["Local", "Renamed"]);
  assert.equal(found.defaultName, "Local");
  assert.equal(componentExports(`const Schema = z.object({});\nexport default Schema;\n`).defaultName, null);
  assert.equal(componentExports(`const Panel = () => <a />;\nexport default Panel;\n`).defaultName, "Panel");
  assert.equal(componentExports(`export default function Page() { return <a />; }\n`).defaultName, "Page");
  assert.equal(componentExports(`const Panel = () => <a />;\nexport default memo(Panel);\n`).defaultName, "Panel");
  assert.equal(componentExports(`export default function useThing() {}\n`).defaultName, null);
  /* A re-export from elsewhere is not a declaration in this file. */
  assert.deepEqual(componentExports(`export { Other } from "./other";\n`).named, []);
});

const TOGGLE_GROUP = `"use client"

import * as React from "react"
import * as ToggleGroupPrimitive from "@radix-ui/react-toggle-group"
import { type VariantProps } from "class-variance-authority"

import { cn } from "@/lib/utils"
import { toggleVariants } from "@/components/ui/toggle"


const ToggleGroupContext = React.createContext<
  VariantProps<typeof toggleVariants>
>({
  size: "default",
  variant: "default",
})

function ToggleGroup({
  className,
  variant,
  size,
  children,
  ...props
}: React.ComponentProps<typeof ToggleGroupPrimitive.Root> &
  VariantProps<typeof toggleVariants>) {
  return (
    <ToggleGroupPrimitive.Root
      data-slot="toggle-group"
      className={cn("group/toggle-group flex w-fit items-center rounded-md", className)}
      {...props}
    >
      <ToggleGroupContext.Provider value={{ variant, size }}>
        {children}
      </ToggleGroupContext.Provider>
    </ToggleGroupPrimitive.Root>
  )
}

function ToggleGroupItem({ className, children, variant, size, ...props }: React.ComponentProps<typeof ToggleGroupPrimitive.Item> & VariantProps<typeof toggleVariants>) {
  const context = React.useContext(ToggleGroupContext)
  return (
    <ToggleGroupPrimitive.Item data-slot="toggle-group-item" {...props}>
      {children}
    </ToggleGroupPrimitive.Item>
  )
}

export { ToggleGroup, ToggleGroupItem }
`;

test("an alias is a component: a member expression ending in a capitalized name, a call handed a capitalized name, a styled template", () => {
  const text = [
    /* The file draws the namespaces and the components the aliases below point at, which is what makes them components. */
    `export function Marker() { return <i><DialogPrimitive.Root /><Radix.Tooltip.Provider /><Radix.Menu.Item /><Panel /><Button /></i>; }`,
    `export const Dialog = DialogPrimitive.Root;`,
    `export const Deep = Radix.Tooltip.Provider`,
    `export const Spaced = Radix . Menu . Item ;`,
    `export const Observed = observer(Panel);`,
    `export const Authed = withAuth(Panel);`,
    `export const Typed = observer<Props>(Panel, { a: 1 });`,
    `export const Wrapped = styled(Button);`,
    `export const Tagged = styled(Button)\`color: red;\`;`,
    `export const Div = styled.div\`color: red;\`;`,
    `export const Attrs = styled.div.attrs({ a: 1 })\`color: red;\`;`,
    `export const Generic = styled.span<{ a: string }>\`color: red;\`;`,
    `export const Mui = styled("div")(({ theme }) => ({}));`,
    `export const Twin = tw.div\`flex\`;`,
    /* Not aliases. */
    `export const Setting = Config.defaults;`,
    `export const Version = Package.VERSION;`,
    `export const Called = Radix.Root();`,
    `export const Chained = Radix.Root.displayName;`,
    `export const Sum = Radix.Root + 1;`,
    `export const Context = createContext(Panel);`,
    `export const Frozen = Object.freeze(Panel);`,
    `export const Shape = z.object(Base);`,
    `export const Hooked = useThing(Panel);`,
    `export const Lower = observer(panel);`,
    `export const Number5 = observer(5);`,
    `export const AllCaps = observer(PANEL);`,
  ].join("\n");
  assert.deepEqual(componentExports(text).named, ["Marker", "Dialog", "Deep", "Spaced", "Observed", "Authed", "Typed", "Wrapped", "Tagged", "Div", "Attrs", "Generic", "Mui", "Twin"]);
  /* A styled template counts only when the file draws JSX. */
  assert.deepEqual(componentExports("const Panel = () => null;\nexport const Div = styled.div`color: red;`;\nexport const Obs = observer(Panel);").named, ["Obs"]);
  /* A local alias exported in a list, as the shadcn dialog does it, and a default export that is an alias or a wrapper. */
  assert.deepEqual(componentExports(`const Dialog = DialogPrimitive.Root;\nconst Content = React.forwardRef<A, B>((p, r) => <DialogPrimitive.Content ref={r} />);\nconst NOTE = Radix.Thing;\nexport { Dialog, Content as DialogContent, NOTE };\n`).named, ["Dialog", "DialogContent"]);
  assert.equal(componentExports(`const Menu = Radix.Root;\nconst Use = () => <Radix.Root />;\nexport default Menu;\n`).defaultName, "Menu");
  assert.equal(componentExports(`const Panel = () => <i />;\nexport default observer(Panel);\n`).defaultName, "Panel");
  assert.equal(componentExports(`const Panel = () => <i />;\nexport default withAuth(Panel, { a: 1 });\n`).defaultName, "Panel");
  assert.equal(componentExports(`const Panel = () => <i />;\nexport default createStore(Panel);\n`).defaultName, null);
  assert.deepEqual(exportedComponents(`const Panel = () => <DialogPrimitive.Root />;\nexport const Dialog = DialogPrimitive.Root;\nexport default observer(Panel);\n`), ["Dialog", "Panel"]);
  /* ToggleGroup (a function declaration, exported in a list) is a component either way: the alias rules add nothing to it and take nothing away. */
  assert.deepEqual(componentExports(TOGGLE_GROUP), { named: ["ToggleGroup", "ToggleGroupItem"], defaultName: null });
  assert.deepEqual(exportedComponents(TOGGLE_GROUP), ["ToggleGroup", "ToggleGroupItem"]);
});

test("logic constants in a file with JSX are never components, whether written one per line or as one declaration list", () => {
  const draws = `export function Screen() {\n  return <section><Header /></section>;\n}\n`;
  const lines = [
    `export const Theme = extendTheme(Base);`,
    `export const Palette = Tokens.Palette;`,
    `export const Status = Enums.Status;`,
    `export const Reducer = combine(Parts);`,
    `export const Config = makeConfig(Defaults);`,
    `export const Routes = defineRoutes(Config);`,
  ];
  assert.deepEqual(componentExports(`${draws}${lines.join("\n")}\n`).named, ["Screen"]);
  assert.deepEqual(componentExports(`${draws}export const Theme = extendTheme(Base), Palette = Tokens.Palette, Status = Enums.Status, Reducer = combine(Parts), Config = makeConfig(Defaults), Routes = defineRoutes(Config);\n`).named, ["Screen"]);
  /* The same names exported in a list after plain declarations, and as defaults. */
  assert.deepEqual(componentExports(`${draws}const Theme = extendTheme(Base);\nconst Palette = Tokens.Palette;\nconst Routes = defineRoutes(Config);\nexport { Theme, Palette, Routes };\n`).named, ["Screen"]);
  assert.equal(componentExports(`${draws}export default combine(Parts);\n`).defaultName, null);
  assert.deepEqual(exportedComponents(`${draws}${lines.join("\n")}\n`), ["Screen"]);
  /* A wrapped name that is only a constant of the file is no component either, and two constants wrapping each other end the walk. */
  assert.deepEqual(componentExports(`${draws}const Base = { a: 1 };\nexport const Theme = extendTheme(Base);\n`).named, ["Screen"]);
  assert.deepEqual(componentExports(`${draws}export const A = wrap(B);\nconst B = wrap(A);\n`).named, ["Screen"]);
  /* A tag of another object, or of a longer name, does not make the alias a component. */
  assert.deepEqual(componentExports(`const X = () => <Other.Root />;\nexport const Dialog = DialogPrimitive.Root;\n`).named, []);
  assert.deepEqual(componentExports(`const X = () => <PanelBig />;\nexport const Wrapped = observer(Panel);\n`).named, []);
  /* What still holds: an object drawn as a tag namespace, a wrapper of a same-file component, a wrapper of a component drawn as a tag, styled templates. */
  assert.deepEqual(componentExports(`const X = () => <Primitive.Root />;\nexport const Dialog = Primitive.Root;\n`).named, ["Dialog"]);
  assert.deepEqual(componentExports(`function Panel() { return <i />; }\nexport const Observed = observer(Panel);\nexport const Chain = withAuth(Observed);\n`).named, ["Observed", "Chain"]);
  for (const tag of ["<Panel />", "<Panel/>", "<Panel>x</Panel>", "<Panel\n  a=\"1\" />"]) {
    assert.deepEqual(componentExports(`const X = () => <b>${tag}</b>;\nexport const Observed = observer(Panel);\n`).named, ["Observed"], tag);
  }
  assert.deepEqual(componentExports("const X = () => <i />;\nexport const Box = styled.div`color: red;`;\nexport const Tw = tw.p`flex`;\n").named, ["Box", "Tw"]);
});

test("comments are taken out before imports are read, and a comment inside the braces does not hide one", () => {
  /* A `//` comment goes wherever it stands; a block comment goes at the start of a line and inside an import, not mid-line. */
  assert.equal(stripComments(`a // b\nc /* d */ e "x//y" 'p/*q' \`r//s\``), `a \nc /* d */ e "x//y" 'p/*q' \`r//s\``);
  assert.equal(stripComments(`a\n  /* d */ e\n/** doc\n * more */ f`), `a\n    e\n  f`);
  assert.deepEqual(importItems(`// was: import { Zed } from "z"\n/* import { Zod } from "zz" */\nimport A from "a" // import { Zip } from "zi"\n`).map((one) => [one.specifier, one.imported]), [["a", "default"]]);
  assert.deepEqual(importItems(`import {\n  // note about X\n  X,\n  /* and Y */ Y as Z,\n} from "./x";\n`).map((one) => [one.specifier, one.imported, one.local]), [["./x", "X", "X"], ["./x", "Y", "Z"]]);
});

test("imports with no spaces are read, in linear time", () => {
  assert.deepEqual(importItems(`import{A,B as C}from"a";import D from'd';import*as NS from"n";export{E}from"e";import type{T}from"t";`).map((one) => [one.keyword, one.specifier, one.imported, one.local, one.isType]), [
    ["import", "a", "A", "A", false],
    ["import", "a", "B", "C", false],
    ["import", "d", "default", "D", false],
    ["import", "n", "*", "NS", false],
    ["export", "e", "E", "E", false],
    ["import", "t", "T", "T", true],
  ]);
  /* A long whitespace run is read in linear time. */
  const started = Date.now();
  importItems("import " + " ".repeat(20000));
  assert.ok(Date.now() - started < 300, `a long run of spaces took ${Date.now() - started} ms`);
});

test("a slash-star in a regex literal or in JSX text is not a comment, so the imports after it are still read", () => {
  const IMPORT_SPEC = "@/components/library/region-breakdown";
  const specifiers = (text) => importItems(text).map((one) => one.specifier);
  /* The text is kept whole, and the import after it is seen. */
  for (const before of [`const re = /[/*]/;\n`, `const re = /a\\/*b/;\n`, `const t = <p>a /* b</p>;\n`, `const re = /[/*]/; const s = "x";\n`]) {
    assert.equal(stripComments(before + IMPORT_LINE), before + IMPORT_LINE, before);
    assert.deepEqual(specifiers(before + IMPORT_LINE), [IMPORT_SPEC], before);
  }
  /* A block comment at the start of a line (after spaces, or behind another one) and one inside an import statement still go. */
  assert.deepEqual(specifiers(`  /* import { A } from "a" */\nimport B from "b";\n/* x */ /* import { C } from "c" */\n`), ["b"]);
  assert.equal(stripComments(`/* one */ /* two */ x`), `    x`);
  assert.deepEqual(importItems(`import /* c */ A /* d */, { /* e */ B } from /* f */ "m";\nexport { /* g */ H } from "h";\nexport * /* i */ as NS from "n";\n`).map((one) => [one.keyword, one.specifier, one.imported, one.local]), [
    ["import", "m", "B", "B"],
    ["import", "m", "default", "A"],
    ["export", "h", "H", "H"],
    ["export", "n", "*", "NS"],
  ]);
  /* A plain export list loses its comments too, and a clause that is no import or export-from leaves a slash-star alone. */
  assert.equal(stripComments(`export { A, /* x */ B };\nconst r = /[/*]/;`), `export { A,   B };\nconst r = /[/*]/;`);
  assert.equal(stripComments(`export const a = { b: 1 }; const re = /[/*]/;`), `export const a = { b: 1 }; const re = /[/*]/;`);
  assert.equal(stripComments(`import("x" /* y */);`), `import("x" /* y */);`);
  /* The documented cost: a block comment trailing code that talks about an import is read as that import (stricter, never looser). */
  assert.deepEqual(specifiers(`foo(); /* import { Z } from "z" */\n`), ["z"]);
  /* Linear on long repeats of these shapes. */
  for (const junk of ["/*".repeat(300000), "import {a".repeat(5000), "import ".repeat(20000), "export { a ".repeat(5000), "/".repeat(2000000)]) {
    const started = Date.now();
    stripComments(junk);
    assert.ok(Date.now() - started < 1500, `${junk.slice(0, 12)} took ${Date.now() - started} ms`);
  }
});

test("a block or line comment inside a dynamic import call does not hide the import", () => {
  const specs = (text) => importItems(text).filter((one) => one.keyword === "import()").map((one) => one.specifier);
  assert.deepEqual(specs(`const T = lazy(() => import(/* webpackChunkName: "t" */ "@/components/trash"));`), ["@/components/trash"]);
  assert.deepEqual(specs(`const T = lazy(() => import("@/components/trash" /* x */));`), ["@/components/trash"]);
  assert.deepEqual(specs(`const T = lazy(() => import(/* a */ /* b */ '@/components/trash' /* c */ /* d */));`), ["@/components/trash"]);
  assert.deepEqual(specs(`const T = () => import(\n  // chunk name\n  "@/components/trash", // why\n);`), ["@/components/trash"]);
  /* Plain forms still read, and a call that names no string, or has code after the specifier, is still no import. */
  assert.deepEqual(specs(`import("a");import( 'b' )`), ["a", "b"]);
  assert.deepEqual(specs(`import(/* x */ name);import("a" + b);`), []);
  /* A commented-out call is still not read, and an unterminated comment does not run away. */
  assert.deepEqual(specs(`// import(/* x */ "gone")\nconst a = 1;`), []);
  const started = Date.now();
  for (const junk of ["import(/*".repeat(80000), "import(/* x */ ".repeat(80000)]) importItems(junk);
  assert.ok(Date.now() - started < 3000);
});

test("a name is followed through barrels to the file that defines it, five levels deep, and a cycle of barrels ends", () => {
  const root = mkdtempSync(path.join(tmpdir(), "imports-"));
  made.push(root);
  const write = (file, text) => {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), text);
  };
  write("tsconfig.json", JSON.stringify({ compilerOptions: { paths: { "@/*": ["./*"] } } }));
  for (let at = 0; at < 6; at += 1) write(`chain6/c${at}.ts`, `export * from "./c${at + 1}";\n`);
  write("chain6/c6.tsx", "export const DeepSix = () => <i />;\n");
  for (let at = 0; at < 5; at += 1) write(`chain5/c${at}.ts`, `export { DeepFive } from "./c${at + 1}";\n`);
  write("chain5/c5.tsx", "export function DeepFive() {\n  return <i />;\n}\n");
  write("loop/a.ts", 'export * from "./b";\n');
  write("loop/b.ts", 'export * from "./a";\n');
  const readText = (at) => readFileSync(at, "utf8");
  const found = findDefinition({ at: path.join(root, "chain5/c0.ts"), name: "DeepFive", root, readText });
  assert.equal(path.relative(root, found.at), "chain5/c5.tsx", "five hops are followed");
  assert.equal(findDefinition({ at: path.join(root, "chain6/c0.ts"), name: "DeepSix", root, readText }), null, "six hops are not");
  assert.equal(findDefinition({ at: path.join(root, "loop/a.ts"), name: "Ghost", root, readText }), null, "a cycle ends");
});
