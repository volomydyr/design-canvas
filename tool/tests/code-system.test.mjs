/**
 * The Design System built from the code (tool/code-system.mjs and its parts of system-generate.mjs, cleanup.mjs, snap.mjs): every
 * component the code defines is inventoried, read for its props, given kept samples, drawn inside the layout most pages share, and
 * checked for one item built twice and for names that mislead. No app, no browser.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

import { auditItems, codeItems, explorationCanvases, shotsWithCopies, todaysAppShot } from "../cleanup.mjs";
import {
  BY_GENERATOR,
  codeGroup,
  hexOf,
  tokenColumns,
  tokenFindings,
  tokenRows,
  wrapperOf,
  codeSets,
  addressPool,
  callerOf,
  dataSampleOf,
  codeInventory,
  designTokens,
  frameFile,
  layoutWrappers,
  mergeSamples,
  misnamedOf,
  photographRoute,
  propsOf,
  sameItems,
  sameLook,
  sampleCode,
  sampleOf,
  specimenFrame,
  tokenKind,
} from "../code-system.mjs";
import { codeRoute, systemFromCode, systemWork } from "../snap.mjs";
import { codePartsInPlace, codeSetLines, planFile, systemFile, systemPlan, takeGenerated } from "../system-generate.mjs";

const scratch = (name) => mkdtempSync(path.join(tmpdir(), `code-system-${name}-`));

test("every component the code defines is a part, an icon, or left out with its exact reason", () => {
  const files = {
    "src/components/common/Badge.tsx": "export function Badge() { return <span />; }",
    "src/components/svg/Logo.tsx": "export function Logo() { return <svg />; }",
    "src/components/common/ErrorBoundary.tsx": "export class ErrorBoundary {}",
    "src/app/(main)/websites/WebsiteHeader.tsx": "export function WebsiteHeader() { return <div />; }",
    "src/app/(main)/shared/MetricBox.tsx": "export function MetricBox() { return <div />; }",
    "src/app/(main)/websites/page.tsx": "export default function Page() { return <div />; }",
    "src/components/common/Badge.test.tsx": "export function Fake() { return null; }",
    "src/components/common/Actions.tsx": '"use server";\nexport function Actions() { return null; }',
  };
  const index = {
    components: {
      "src/components/common/Badge.tsx": { exports: ["Badge"] },
      "src/components/svg/Logo.tsx": { exports: ["Logo"] },
      "src/components/common/ErrorBoundary.tsx": { exports: ["ErrorBoundary"] },
      "src/app/(main)/websites/WebsiteHeader.tsx": { exports: ["WebsiteHeader"], areas: 1, importedBy: ["src/app/(main)/websites/page.tsx"] },
      "src/app/(main)/shared/MetricBox.tsx": { exports: ["MetricBox"], areas: 3 },
      "src/app/(main)/websites/page.tsx": { exports: [] },
      "src/components/common/Badge.test.tsx": { exports: ["Fake"] },
      "src/components/common/Actions.tsx": { exports: ["Actions"] },
      "node_modules/kit/Button.tsx": { exports: ["Button"] },
    },
  };
  const found = codeInventory(index, { readFile: (file) => files[file] ?? null, isRoute: (file) => /\/page\.tsx$/.test(file) });
  const by = Object.fromEntries(found.map((one) => [one.part, one]));
  assert.equal(by.Badge.kind, "part");
  assert.equal(by.MetricBox.kind, "part", "two areas of the app share it");
  assert.equal(by.Logo.kind, "icon");
  assert.equal(by.ErrorBoundary.kind, "left");
  assert.match(by.ErrorBoundary.why, /draws nothing of its own/);
  assert.equal(by.WebsiteHeader.kind, "left");
  assert.match(by.WebsiteHeader.why, /a piece of one area's pages \(src\/app\/\(main\)\/websites\/page\.tsx\)/);
  assert.match(by.Actions.why, /only on the server/);
  assert.equal(by.Fake, undefined, "a test file is no component");
  assert.equal(by.Button, undefined, "a package's part is not the project's");
  assert.equal(by.Page, undefined, "a route file is a screen");
});

test("a part's props are read from its own file: words unions, switches, defaults, memo and forwardRef, untyped props", () => {
  const badge = propsOf(
    "type Tone = 'good' | 'bad';\nexport interface BadgeProps extends KitProps { variant: Tone; dot?: boolean; children: React.ReactNode; onPress?: () => void; when: Date; page: string | number }\nexport function Badge({ variant, dot = true, ...rest }: BadgeProps) { return null; }",
    "Badge",
    "Badge.tsx",
  );
  const kinds = Object.fromEntries(badge.props.map((one) => [one.name, one]));
  assert.deepEqual(kinds.variant.values, ["good", "bad"]);
  assert.equal(kinds.dot.kind, "bool");
  assert.equal(kinds.dot.initial, true);
  assert.equal(kinds.children.kind, "node");
  assert.equal(kinds.onPress.kind, "fn");
  assert.equal(kinds.when.kind, "date");
  assert.equal(kinds.page.kind, "number", "a number or its words reads as a number");
  assert.deepEqual(badge.inherits, ["KitProps"]);
  assert.equal(badge.rest, true);
  const chart = propsOf("function ChartInner({ stacked }: { stacked?: boolean }) { return null; }\nexport const Chart = memo(ChartInner);", "Chart", "Chart.tsx");
  assert.equal(chart.props[0].name, "stacked");
  const ref = propsOf("export const Field = forwardRef<HTMLInputElement, { size: 'sm' | 'lg' }>(function Field(props, ref) { return null; });", "Field", "Field.tsx");
  assert.deepEqual(ref.props[0].values, ["sm", "lg"]);
  const plain = propsOf("export function DateDisplay({ startDate, endDate, compact = false }) { return null; }", "DateDisplay", "DateDisplay.tsx");
  const untyped = Object.fromEntries(plain.props.map((one) => [one.name, one]));
  assert.equal(untyped.startDate.optional, false, "untyped and no default: the part needs it");
  assert.equal(untyped.compact.optional, true);
  assert.equal(propsOf("export const x = 1;", "Nothing", "x.tsx"), null);
});

test("a sample has a row per variant, its states as columns, and plain real-looking content", () => {
  const read = propsOf(
    "export interface P { variant: 'good' | 'warning' | 'danger'; dot?: boolean; children: React.ReactNode; isDisabled?: boolean; isLoading?: boolean; error?: string; data: Row[]; onPress: () => void; websiteId: string }\nexport function Badge(p: P) { return null; }",
    "Badge",
    "Badge.tsx",
  );
  const sample = sampleOf({ part: "Badge", job: "button", read, pool: { websiteId: "a1b2" } });
  assert.equal(sample.by, BY_GENERATOR);
  assert.deepEqual(
    sample.variants.map((one) => one.label),
    ["Good", "Warning", "Danger", "Dot"],
  );
  assert.equal(sample.variants[1].props.variant, "warning");
  assert.deepEqual(sample.variants[0].children, ["Visitors"]);
  assert.equal(sample.variants[0].props.websiteId, "a1b2", "a value some screen handed a prop of that name");
  assert.deepEqual(sample.variants[0].props.onPress, { $fn: true });
  assert.deepEqual(sample.columns, ["default", "hover", "focus", "pressed", "disabled", "busy", "error", "empty"]);
  assert.deepEqual(sample.states.disabled, { isDisabled: true });
  assert.deepEqual(sample.states.empty, { data: [] });
  /* What the screens hand it is the first row's content. */
  const recorded = sampleOf({ part: "Badge", job: "pill or badge", read, recorded: { p: { variant: "danger" }, c: ["Expired"] } });
  assert.deepEqual(recorded.variants[0].children, ["Expired"]);
  assert.equal(recorded.variants[0].label, "Danger");
  assert.deepEqual(recorded.columns.slice(0, 2), ["default", "disabled"], "a badge is not pointed at");
  assert.equal(sampleCode({ $c: "Globe" }, () => "Icon0"), "<Icon0 />");
  assert.equal(sampleCode({ $fn: true }, () => null), "() => {}");
  assert.equal(sampleCode({ $date: "2026-11-26T09:41:00.000Z" }, () => null), 'new Date("2026-11-26T09:41:00.000Z")');
});

test("samples are written once: kept when the props did not change, kept forever once edited, written again when the props change", () => {
  const fresh = { "a.tsx#A": { by: BY_GENERATOR, props: "p1", variants: [{ id: "default" }] }, "b.tsx#B": { by: BY_GENERATOR, props: "p2", variants: [] }, "c.tsx#C": { by: BY_GENERATOR, props: "new", variants: [{ id: "x" }] } };
  const kept = {
    parts: {
      "a.tsx#A": { by: BY_GENERATOR, props: "p1", variants: [{ id: "default", note: "as written before" }] },
      "b.tsx#B": { by: "agent", props: "old", variants: [{ id: "hand" }] },
      "c.tsx#C": { by: BY_GENERATOR, props: "old", variants: [] },
      "gone.tsx#Gone": { by: BY_GENERATOR, props: "p", variants: [] },
    },
  };
  const merged = mergeSamples(kept, fresh);
  assert.equal(merged.samples.parts["a.tsx#A"].variants[0].note, "as written before");
  assert.equal(merged.samples.parts["b.tsx#B"].variants[0].id, "hand", "an edited entry is never written again");
  assert.equal(merged.samples.parts["c.tsx#C"].props, "new");
  assert.deepEqual(merged.written, ["c.tsx#C"]);
  assert.equal(merged.kept, 2);
  assert.deepEqual(merged.dropped, ["gone.tsx#Gone"]);
  assert.equal(merged.samples.parts["gone.tsx#Gone"], undefined);
});

test("the parts are drawn inside what the layout most pages share wraps them in, imported from where the layout imports it", () => {
  const root = scratch("frame");
  try {
    const app = path.join(root, "src", "app");
    for (const dir of ["(main)/websites", "(main)/settings", "(main)/boards", "login"]) mkdirSync(path.join(app, dir), { recursive: true });
    for (const dir of ["(main)/websites", "(main)/settings", "(main)/boards", "login"]) writeFileSync(path.join(app, dir, "page.tsx"), "export default function P() { return null; }");
    writeFileSync(
      path.join(app, "(main)", "layout.tsx"),
      "import type { Metadata } from 'next';\nimport { Suspense } from 'react';\nimport { App } from './App';\nexport default function ({ children }) {\n  return (<Suspense><App mode=\"full\">{children}</App></Suspense>);\n}\nexport const metadata: Metadata = {};\n",
    );
    const frame = specimenFrame(root, "src/app");
    assert.equal(frame.file, "src/app/(main)/layout.tsx");
    assert.equal(frame.pages, 3);
    assert.equal(frame.of, 4);
    assert.deepEqual(
      frame.wraps.map((one) => [one.name, one.from]),
      [
        ["Suspense", null],
        ["App", "./App"],
      ],
    );
    const text = frameFile(frame, (file) => `../../${file.replace(/\.tsx?$/, "")}`);
    assert.match(text, /import \{ Suspense, type ReactNode \} from "react";/);
    assert.match(text, /import \{ App as Wrap1 \} from "\.\.\/\.\.\/src\/app\/\(main\)\/App";/);
    assert.match(text, /return <Suspense><Wrap1 mode="full">\{children\}<\/Wrap1><\/Suspense>;/);
    assert.doesNotMatch(text, /metadata|\/layout"/, "never the layout file itself: it may export metadata, which a client page cannot import");
    assert.equal(layoutWrappers("export default function L({ children }) { return <Local>{children}</Local>; }\nfunction Local({ children }) { return children; }"), null, "a wrapper the layout defines itself is not reachable");
    assert.match(frameFile(null, String), /return <>\{children\}<\/>;/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("the design code is every custom property the root stylesheets define, by kind, the kit's stock palette only counted", () => {
  const root = scratch("tokens");
  try {
    const css = path.join(root, "app.css");
    writeFileSync(
      css,
      ":root{--zen-primary:#2680eb;--color-red-500:oklch(63% .2 25);--radius-md:.375rem;--shadow-sm:0 1px 2px #0001;--text-sm:.875rem;--spacing:.25rem;--ease-out:cubic-bezier(0,0,.2,1)}\n.dark{--zen-primary:#fff}\n.button{--local:1px}",
    );
    const tokens = designTokens([css]);
    assert.deepEqual(tokens.colors, [{ name: "--zen-primary", value: "#2680eb" }], "the light value, never the dark theme's");
    assert.equal(tokens.stock, 1);
    assert.equal(tokens.corners[0].name, "--radius-md");
    assert.equal(tokens.shadows[0].name, "--shadow-sm");
    assert.equal(tokens.type[0].name, "--text-sm");
    assert.equal(tokens.spacing[0].name, "--spacing");
    assert.equal(tokens.motion[0].name, "--ease-out");
    assert.equal(tokenKind("--zen-gap", ".75rem"), "spacing");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

/* The site navigation of a screen: two link rows and the account control, one column, one look; a page button elsewhere. */
const navLook = "rgba(0, 0, 0, 0)|lab(7.7 0 0)|0px solid lab(7.7 0 0)|0px|14px 400|36px|0px 0px|14px 400";
const navShot = (screenId) => ({
  canvas: "websites",
  screenId,
  drew: {
    Link: { file: "src/components/common/Link.tsx", roles: ["a[role=button]"], by: ["SideNav", "DataTable"], looks: [navLook], v: [{ b: { x: 17, y: 77, w: 222, h: 36 }, l: 0 }, { b: { x: 17, y: 121, w: 222, h: 36 }, l: 0 }] },
    UserButton: { file: "src/components/input/UserButton.tsx", roles: ["button~trigger"], by: ["SideNav"], looks: [navLook.replace(/400$/, "500")], v: [{ b: { x: 17, y: 845, w: 222, h: 40 }, l: 0 }] },
    PageButton: { file: "src/components/input/PageButton.tsx", roles: ["button"], by: ["PageHeader"], looks: ["rgb(1, 2, 3)|x|y|4px|14px 500|36px|8px 16px|"], v: [{ b: { x: 1200, y: 20, w: 90, h: 36 }, l: 0 }] },
  },
});
const navParts = [
  { id: "link", component: "Link", source: "src/components/common/Link.tsx", name: "Link" },
  { id: "user-button", component: "UserButton", source: "src/components/input/UserButton.tsx", name: "User Button" },
  { id: "page-button", component: "PageButton", source: "src/components/input/PageButton.tsx", name: "Page Button" },
];

test("one item built twice is found from what the screens measured: one column, one look, the same writer, on two or more screens", () => {
  assert.equal(sameLook(navLook, navLook.replace(/400$/, "700")), true, "the inner text's weight aside");
  assert.equal(sameLook(navLook, navLook.replace("36px", "40px")), false);
  const found = sameItems(navParts, [navShot("a"), navShot("b")]);
  assert.deepEqual(found, [{ ids: ["link", "user-button"], screens: 2, where: "SideNav", as: "Navigation item", examples: [] }], "no picture file, so no example to crop");
  assert.deepEqual(sameItems(navParts, [navShot("a")]), [], "one screen is not enough");
});

test("the Cleanup tab offers the item built twice and the misleading names, from the plan, on every run", () => {
  const userButton = { part: "UserButton", name: "User Button", does: "opens a menu", sameItem: { with: "link", name: "Link", where: "SideNav", screens: 30, as: "Navigation item" } };
  assert.equal(misnamedOf(userButton, "button"), "User Button is called a button, and it opens a menu");
  const link = { part: "Link", name: "Link", does: "goes to a page", sameItem: { with: "user-button", name: "User Button", where: "SideNav", screens: 30, as: "Navigation item" } };
  assert.equal(misnamedOf(link, null), "Link draws a navigation item, the same one User Button draws, and its name does not say so");
  assert.equal(misnamedOf({ part: "NavItem", name: "Nav Item", sameItem: link.sameItem }, null), null);
  const plan = {
    sets: [
      { id: "user-button", name: "User Button", source: "src/components/input/UserButton.tsx", fromCode: true, does: "opens a menu", sameItem: userButton.sameItem, misnamed: misnamedOf(userButton, "button") },
      { id: "link", name: "Link", source: "src/components/common/Link.tsx", fromCode: true, sameItem: link.sameItem, misnamed: misnamedOf(link, null) },
    ],
  };
  const system = { sets: [{ id: "link", name: "Link", blocks: [{ cells: { "variants/default/default": { hash: "h", w: 222, h: 36 } } }] }] };
  const items = codeItems({ plan, system });
  assert.deepEqual(
    items.map((one) => [one.kind, one.title]),
    [
      ["alike", "User Button and Link draw the same navigation item"],
      ["names", "User Button is called a button, and it opens a menu"],
      ["names", "Link draws a navigation item, the same one User Button draws, and its name does not say so"],
    ],
  );
  assert.match(items[0].suggestion, /^Make one Navigation item part for SideNav and draw both with it: on 30 screens/);
  assert.equal(items[0].pictures.length, 1, "the picture of each part that has one");
  assert.match(items[1].suggestion, /^Name it for what it is: a Navigation item that opens a menu$/);
  assert.deepEqual(codeItems({ plan: { sets: [] }, system }), []);
});

test("each frame records where each part of the code is drawn, from what it recorded, with no picture taken again", () => {
  const canvasDir = path.join(scratch("parts"), "design-canvas");
  try {
    mkdirSync(path.join(canvasDir, "generated"), { recursive: true });
    mkdirSync(path.join(canvasDir, "shots", "websites"), { recursive: true });
    writeFileSync(planFile(canvasDir), JSON.stringify({ sets: [{ id: "link", fromCode: true, component: "Link", source: "src/components/common/Link.tsx" }, { id: "icons", fromCode: true, component: null }] }));
    const shot = navShot("a");
    writeFileSync(path.join(canvasDir, "shots", "websites", "manifest.json"), JSON.stringify({ shots: [{ screenId: "a", file: "a.png", drew: { Link: { file: "src/components/common/Link.tsx", boxes: [{ x: 1, y: 2, w: 3, h: 4 }, { x: 1, y: 2, w: 3, h: 4 }] }, Other: shot.drew.PageButton } }, { screenId: "old" }] }));
    assert.equal(codePartsInPlace(canvasDir), 1);
    const written = JSON.parse(readFileSync(path.join(canvasDir, "shots", "websites", "manifest.json"), "utf8"));
    assert.deepEqual(written.shots[0].parts, { link: [{ x: 1, y: 2, w: 3, h: 4 }] });
    assert.equal(written.shots[1].parts, undefined, "a frame that recorded nothing is left as it is");
  } finally {
    rmSync(path.dirname(canvasDir), { recursive: true, force: true });
  }
});

test("a set of the code is written with its columns' props, its rows' samples, an overlay shot alone, and its plan fields", () => {
  const set = {
    id: "badge",
    name: "Badge",
    group: "Badges",
    source: "src/components/common/Badge.tsx",
    part: "Badge",
    exported: "named",
    importPath: "../../src/components/common/Badge",
    job: "pill or badge",
    screens: 2,
    columns: ["default", "hover", "pressed", "disabled", "empty"],
    stateProps: { disabled: { isDisabled: true }, empty: { data: [] } },
    variants: [{ id: "good", label: "Good", screens: ["a"], props: { variant: "good", icon: { $c: "Globe" }, onPress: { $fn: true } }, children: ["Live"], replay: true }],
    icons: { Globe: "@/components/icons" },
    code: true,
    drawn: "abc",
    does: "opens a menu",
    overlay: { shoot: "[role=dialog]" },
  };
  const text = systemFile([set]);
  assert.match(text, /import \{ Badge as Part0 \} from "\.\.\/\.\.\/src\/components\/common\/Badge";/);
  assert.match(text, /"columns": |columns: \[\{"id":"default","label":"Default"\},\{"id":"hover","label":"Hover","force":"hover"\},\{"id":"pressed","label":"Pressed","force":"active"\},\{"id":"disabled","label":"Disabled"\},\{"id":"empty","label":"Empty"\}\]/);
  assert.match(text, /overlay: \{"shoot":"\[role=dialog\]"\},/);
  assert.match(text, /const state = \(\{"disabled":\{"isDisabled":true\},"empty":\{"data":\[\]\}\} as Record<string, Record<string, unknown>>\)\[column\] \?\? \{\};/);
  assert.match(text, /"icon": <Icon0 \/>, "onPress": \(\) => \{\}/);
  assert.match(text, />\{"Live"\}<\/Part0>/);
  assert.equal(codeSetLines(set, 0, () => "Icon0")[0], "    {");
  const planned = systemPlan([set]).sets[0];
  assert.equal(planned.fromCode, true);
  assert.equal(planned.component, "Badge");
  assert.equal(planned.drawn, "abc");
  assert.equal(planned.does, "opens a menu");
  assert.equal(planned.part, undefined, "a part of the code's chip is its readable name (chip), never its code name");
});

test("a project with no system file of its own gets the starter, so the generated sets are taken and the specimen page installed", () => {
  const dir = scratch("take");
  try {
    const file = path.join(dir, "design-canvas", "project", "system.tsx");
    assert.equal(takeGenerated(file), true);
    const text = readFileSync(file, "utf8");
    assert.match(text, /export const SYSTEM: SystemDeclaration = \{ sets: \[\] \};/);
    assert.match(text, /import \{ GENERATED \} from "\.\.\/generated\/system";/);
    assert.equal(takeGenerated(file), false, "once");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a web app drawn on the specimen page keeps a Design System it has current on every run; never starts one unasked", () => {
  const canvasDir = path.join(scratch("work"), "design-canvas");
  try {
    mkdirSync(path.join(canvasDir, "project"), { recursive: true });
    assert.equal(systemWork({ canvasDir, asked: null, fromCode: true }), "off");
    assert.equal(systemWork({ canvasDir, asked: null, fromCode: false }), "off");
    mkdirSync(path.join(canvasDir, "shots", "_system"), { recursive: true });
    writeFileSync(path.join(canvasDir, "shots", "_system", "manifest.json"), JSON.stringify({ sets: [{ id: "button" }] }));
    assert.equal(systemWork({ canvasDir, asked: null, fromCode: true }), "asked", "a Design System it already has is kept current");
    writeFileSync(path.join(canvasDir, "project", "system-later.txt"), "on hold\n");
    assert.equal(systemWork({ canvasDir, asked: "all", fromCode: true }), "hold");
    assert.equal(systemFromCode({ kind: "web", system: true }, null, false), true, "Next, with no adapter file");
    assert.equal(systemFromCode({ kind: "web", system: true }, null, true), false, "a plain app's parts are cut from its screens");
    assert.equal(systemFromCode({ kind: "device", system: true }, { file: "x", platform: "ios", capabilities: {} }, false), false);
  } finally {
    rmSync(path.dirname(canvasDir), { recursive: true, force: true });
  }
});

test("the route is measured: every part at once when it fits in about two minutes, else the core first and the rest after the link", () => {
  const plan = (n, group) => ({ sets: Array.from({ length: n }, (_, at) => ({ id: `p${at}`, group: at % 2 ? group : "Charts" })) });
  const small = photographRoute(plan(20, "Buttons"));
  assert.equal(small.route, "all");
  assert.equal(small.core.length, 20);
  const big = photographRoute(plan(147, "Buttons"));
  assert.equal(big.route, "core first");
  assert.equal(big.seconds, 210, "the Umami copy's 1.43 s per part");
  assert.equal(big.core.length, 73);
  assert.equal(big.rest.length, 74);
  assert.equal(photographRoute(plan(147, "Buttons"), 0.5).route, "all", "a project's own faster measurement");
  const canvasDir = path.join(scratch("route"), "design-canvas");
  try {
    mkdirSync(path.join(canvasDir, "generated"), { recursive: true });
    mkdirSync(path.join(canvasDir, "rounds"), { recursive: true });
    assert.equal(codeRoute(canvasDir), null, "no plan yet");
    writeFileSync(path.join(canvasDir, "generated", "system-plan.json"), JSON.stringify(plan(147, "Buttons")));
    assert.equal(codeRoute(canvasDir).route, "core first");
    writeFileSync(path.join(canvasDir, "rounds", "system-timing.json"), JSON.stringify({ count: 147, ms: 60000 }));
    assert.equal(codeRoute(canvasDir).route, "all", "the last whole build's time per part");
  } finally {
    rmSync(path.dirname(canvasDir), { recursive: true, force: true });
  }
});

test("two parts of the code built on one kit control are two uses of it, never offered as the same part twice", () => {
  const cell = { "variants/default/default": { hash: "h", w: 80, h: 32, look: "same" } };
  const set = (id, name, source) => ({ id, name, source, blocks: [{ cells: cell }] });
  const system = { sets: [set("export-button", "Export Button", "src/ExportButton.tsx"), set("copy-button", "Copy Button", "src/CopyButton.tsx"), set("plain-button", "Plain Button", "src/PlainButton.tsx")] };
  const index = {
    components: {
      "src/ExportButton.tsx": { exports: ["ExportButton"], draws: ["Button", "Icon"], importers: 2 },
      "src/CopyButton.tsx": { exports: ["CopyButton"], draws: ["LoadingButton"], importers: 2 },
      "src/PlainButton.tsx": { exports: ["PlainButton"], draws: ["span"], importers: 2 },
    },
  };
  const jobOf = (name) => (/Button$/.test(name) ? "button" : null);
  const plan = { sets: system.sets.map((one) => ({ id: one.id, fromCode: true })) };
  const titles = (items) => items.filter((one) => one.kind === "alike").map((one) => one.title);
  assert.deepEqual(titles(auditItems({ index, system, shared: {}, jobOf, shots: [], plan })), ["Copy Button and Plain Button look and work alike"]);
  assert.equal(titles(auditItems({ index, system, shared: {}, jobOf, shots: [] })).length, 2, "screen-chosen parts keep the rule as it was");
});

test("data shapes get their data, ids come from the screens' addresses, and a live-data part is drawn through a caller", () => {
  assert.deepEqual(dataSampleOf("ChartData<any, any, unknown>").labels.length, 7);
  assert.equal(dataSampleOf("UseQueryResult<PageResult<any>, any>").data.data.length, 3);
  assert.equal(dataSampleOf("Website"), null);
  const chart = propsOf("export interface P { chartData?: ChartData<any> & { focusLabel?: string } }\nexport function Chart({ chartData }: P) { return null; }", "Chart", "Chart.tsx");
  assert.equal(chart.props[0].type, "ChartData", "an intersection reads as the shape it is built on");
  assert.equal(sampleOf({ part: "Chart", job: null, read: chart }).variants[0].props.chartData.datasets[0].label, "Visitors", "even when the part can go without");
  const bar = propsOf("export function BarChart({ chartData, unit }) { return null; }", "BarChart", "BarChart.tsx");
  assert.equal(sampleOf({ part: "BarChart", job: null, read: bar }).variants[0].props.chartData.labels[0], "Mon", "an untyped chartData too");
  assert.deepEqual(addressPool([{ url: "/websites/decd820b-f019-47b4-b6e1-d6d1520d4939/settings" }, { url: "http://x/teams/22222222-0000-4000-8000-000000000001/websites/decd820b-f019-47b4-b6e1-d6d1520d4939" }, { url: "/settings" }]), {
    websiteId: "decd820b-f019-47b4-b6e1-d6d1520d4939",
    teamId: "22222222-0000-4000-8000-000000000001",
  });
  const files = {
    "src/common/DataGrid.tsx": "export function DataGrid({ query }: { query: UseQueryResult<any> }) { return null; }",
    "src/users/UsersDataTable.tsx": "export function UsersDataTable({ showActions }: { showActions?: boolean }) { return <DataGrid query={q} />; }",
    "src/users/Needy.tsx": "export function Needy({ userId }: { userId: string }) { return <DataGrid query={q} />; }",
    "src/app/users/page.tsx": "export default function Page() { return <DataGrid query={q} />; }",
  };
  const index = { components: { "src/common/DataGrid.tsx": { importedBy: ["src/app/users/page.tsx", "src/users/Needy.tsx", "src/users/UsersDataTable.tsx"] }, "src/users/UsersDataTable.tsx": { exports: ["UsersDataTable"] }, "src/users/Needy.tsx": { exports: ["Needy"] }, "src/app/users/page.tsx": { exports: [] } } };
  const via = callerOf(index, { file: "src/common/DataGrid.tsx", part: "DataGrid", readFile: (file) => files[file], isRoute: (file) => /page\.tsx$/.test(file), exportKind: () => "named", fileFrom: (file) => `../../${file}` });
  assert.deepEqual(via, { file: "src/users/UsersDataTable.tsx", part: "UsersDataTable", exported: "named", importPath: "../../src/users/UsersDataTable.tsx" }, "never a caller that needs props of its own, never a page");
});

test("a part drawn through a caller, and a part of several siblings, are written as such into the specimen file", () => {
  const base = { group: "Tables", source: "src/a.tsx", exported: "named", importPath: "../../src/a", columns: ["default"], stateProps: {}, icons: {}, code: true, drawn: "d" };
  const via = { file: "src/users/UsersDataTable.tsx", part: "UsersDataTable", exported: "named", importPath: "../../src/users/UsersDataTable" };
  const text = systemFile([
    { ...base, id: "data-grid", name: "Data Grid", part: "DataGrid", vias: [via], variants: [{ id: "default", label: "Default", screens: [], props: {}, children: [], replay: true, via }] },
    { ...base, id: "table", name: "Table", part: "Table", column: true, variants: [{ id: "default", label: "Default", screens: [], props: { title: "Visitors" }, children: [], replay: true }] },
  ]);
  assert.match(text, /import \{ UsersDataTable as Via0x0 \} from "\.\.\/\.\.\/src\/users\/UsersDataTable";/);
  assert.match(text, /return column === "default" \? <Via0x0 \/> : null;/);
  assert.match(text, /return <div style=\{\{ display: "flex", flexDirection: "column", width: "100%" \}\}><Part1 /);
});

test("picture components are named as a person says them, and the stock palette's line is a whole sentence", () => {
  const index = { components: { "src/svg/SvgAddUser.tsx": { exports: ["SvgAddUser"] }, "src/svg/Logo.tsx": { exports: ["Logo"] } } };
  const files = { "src/svg/SvgAddUser.tsx": "export function SvgAddUser() { return <svg />; }", "src/svg/Logo.tsx": "export function Logo() { return <svg />; }" };
  const helpers = { exportKind: () => "named", fileFrom: (file) => file, iconFrom: () => null, jobs: {}, jobOf: () => null, rootOf: () => null, variantsOf: () => [], label: (_, part) => part };
  const built = codeSets(index, { readFile: (file) => files[file] ?? null, uses: new Map(), isRoute: () => false, tokens: { colors: [{ name: "--a", value: "#fff" }], type: [], spacing: [], corners: [], shadows: [], motion: [], stock: 242 }, helpers });
  assert.deepEqual(built.sets.find((one) => one.id === "icons").variants.map((one) => [one.id, one.label]), [["logo", "Logo"], ["add-user", "Add User"]]);
  const note = built.sets.find((one) => one.kind === "tokens" && one.group === "Colors").codeNote;
  assert.deepEqual(built.sets.filter((one) => one.kind === "tokens").map((one) => [one.group, one.tokenRows[0]]), [["Colors", { id: "a", label: "--a", value: "#fff" }]], "a token is a row: its name, its value, its note");
  assert.equal(note, "The kit's stock palette adds 242 more colors, which are counted here and not drawn one by one.");
  assert.match(note, /^[A-Z].*\.$/);
});

test("a chart row turned into a bubble or scatter chart is drawn with a week of points, every other row with the labeled week", () => {
  const read = propsOf("export interface P { type?: 'bar' | 'bubble' | 'scatter'; chartData?: ChartData<any> }\nexport function Chart({ type, chartData }: P) { return null; }", "Chart", "Chart.tsx");
  const rows = Object.fromEntries(sampleOf({ part: "Chart", job: null, read }).variants.map((one) => [one.label, one.props.chartData]));
  assert.deepEqual(rows.Bar.labels, ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]);
  const bubble = rows.Bubble.datasets[0].data;
  assert.equal(bubble.length, 7);
  assert.deepEqual(bubble[0], { x: 1, y: 120, r: 9 });
  assert.ok(bubble.every((one) => one.r > 0 && Number.isInteger(one.x)));
  assert.deepEqual(rows.Scatter.datasets[1].data[6], { x: 7, y: 610 }, "a scatter chart's points have no radius");
  assert.equal(rows.Bubble.labels, undefined);
});

test("the Cleanup reads today's app only: never an exploration's canvas, an option page or a part an option file wrote", () => {
  const canvasDir = path.join(scratch("explore"), "design-canvas");
  try {
    mkdirSync(path.join(canvasDir, "project", "explore", "checkout"), { recursive: true });
    for (const slug of ["checkout", "websites"]) mkdirSync(path.join(canvasDir, "shots", slug), { recursive: true });
    const copies = { button: [{ box: { x: 1, y: 1, w: 80, h: 32 }, by: "Thing", look: "l" }] };
    writeFileSync(path.join(canvasDir, "shots", "checkout", "manifest.json"), JSON.stringify({ shots: [{ screenId: "a", file: "a.png", copies }] }));
    writeFileSync(
      path.join(canvasDir, "shots", "websites", "manifest.json"),
      JSON.stringify({ shots: [{ screenId: "b", file: "b.png", copies }, { screenId: "c", file: "c.png", url: "/design-canvas/explore/checkout/q/o", copies }, { screenId: "d", file: "d.png", copies: { button: [{ box: { x: 1, y: 1, w: 80, h: 32 }, from: "design-canvas/project/explore/x.tsx" }] } }] }),
    );
    assert.deepEqual([...explorationCanvases(canvasDir)], ["checkout"]);
    assert.deepEqual(shotsWithCopies(canvasDir).map((one) => `${one.canvas}/${one.screenId}`), ["websites/b"]);
    assert.equal(todaysAppShot({ canvas: "websites", url: "/websites" }), true);
    assert.equal(todaysAppShot({ canvas: "websites", option: "o" }), false);
  } finally {
    rmSync(path.dirname(canvasDir), { recursive: true, force: true });
  }
});

test("tokens: one row per kind and meaning, semantic colors shown as the base color they use, lengths with their pixels, balanced lines", () => {
  const rows = tokenRows({
    colors: [{ name: "--gray-50", value: "#fafafa" }, { name: "--surface", value: "var(--gray-50)" }],
    type: [{ name: "--text-sm", value: ".875rem" }, { name: "--text-sm--line-height", value: "1.25rem" }, { name: "--font-weight-bold", value: "700" }],
    spacing: [{ name: "--spacing", value: ".25rem" }],
    corners: [],
    shadows: [],
    motion: [],
  });
  assert.deepEqual(rows.map((one) => one.id), ["base-colors", "semantic-colors", "type-sizes", "font-weights", "spacing"]);
  assert.equal(rows[1].tokens[0].alias, "--gray-50");
  assert.deepEqual(rows[2].tokens, [{ name: "--text-sm", value: ".875rem", px: 14, lineHeight: "1.25rem" }], "the line height is the size's, never a row of its own");
  assert.equal(rows[4].tokens[0].px, 4);
  assert.equal(tokenColumns(4), 4);
  assert.equal(tokenColumns(5), 3, "never one lone token under a full line: three and two");
  assert.equal(tokenColumns(7), 4);
  assert.equal(tokenColumns(9), 3);
});

test("token findings name the same value twice, a token defined twice, unused tokens, and colors written by hand", () => {
  const root = scratch("findings");
  try {
    mkdirSync(path.join(root, "src"), { recursive: true });
    writeFileSync(path.join(root, "a.css"), ":root{--white:#fff;--surface:#FFFFFF;--used:4px;--lonely:2px}\n");
    writeFileSync(path.join(root, "b.css"), ":root{--white:#fff}\n");
    writeFileSync(path.join(root, "src", "Card.css"), ".card{padding:var(--used);color:#ffffff;background:rgba(0,0,0,.5)}\n");
    const tokens = { colors: [{ name: "--white", value: "#fff" }, { name: "--surface", value: "#FFFFFF" }], type: [], spacing: [{ name: "--used", value: "4px" }, { name: "--lonely", value: "2px" }], corners: [], shadows: [], motion: [], defs: { "--white": [{ file: path.join(root, "a.css"), line: 1, value: "#fff" }, { file: path.join(root, "b.css"), line: 1, value: "#fff" }] } };
    const found = tokenFindings(tokens, { root, sources: ["src/Card.css"], stylesheets: [path.join(root, "a.css"), path.join(root, "b.css")] });
    const by = Object.fromEntries(found.map((one) => [one.finding + (one.tokens.length ? "" : "-loose"), one]));
    assert.match(by["defined-twice"].title, /^--white is defined 2 times, in your app's styles$/);
    assert.match(by["same-value"].title, /--white and --surface hold the same value/);
    assert.ok(by.unused.tokens.some((one) => one.name === "--lonely") && !by.unused.tokens.some((one) => one.name === "--used"));
    assert.equal(by["hard-coded"].tokens[0].name, "--white");
    assert.deepEqual(by["hard-coded"].uses[0], { file: "src/Card.css", line: 1, text: ".card{padding:var(--used);color:#ffffff;background:rgba(0,0,0,.5)}", value: "#ffffff" });
    assert.ok(by["hard-coded-loose"], "a see-through black no token holds is its own finding, never --white or black");
    for (const one of found) for (const field of ["id", "kind", "finding", "title", "suggestion", "tokens", "uses", "pictures", "screens", "files"]) assert.ok(field in one, `${one.finding} has ${field}`);
    assert.equal(hexOf("rgba(0,0,0,.5)"), "#00000080");
    const items = codeItems({ plan: { sets: [], code: { tokenFindings: found } }, system: { sets: [] } });
    assert.equal(items.length, found.length, "the Cleanup takes them as they are");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("every part has a group named for its role, never Other, and a bare wrapper is left out with its reason", () => {
  const jobs = { button: "Buttons" };
  assert.equal(codeGroup("PageBody", null, jobs, "src/components/common/PageBody.tsx"), "Layout");
  assert.equal(codeGroup("MultiSelectItem", null, jobs, "src/components/common/X.tsx"), "Selects");
  assert.equal(codeGroup("WeeklyTraffic", null, jobs, "src/components/metrics/WeeklyTraffic.tsx"), "Data display");
  assert.equal(codeGroup("ThemeSetting", null, jobs, "src/app/settings/ThemeSetting.tsx"), "Forms");
  assert.equal(codeGroup("Thing", null, jobs, "src/zzz/Thing.tsx"), "Content and status");
  const bare = { props: [{ name: "children", kind: "node", optional: false }, { name: "gap", kind: "string", optional: true }] };
  assert.match(wrapperOf(bare, "export function Stack({ children, gap }) { return <Row gap={gap}>{children}</Row>; }"), /^a wrapper: it lays out only what it is handed/);
  assert.equal(wrapperOf(bare, "export function Card({ children }) { return <Box border background=\"raised\">{children}</Box>; }"), null, "a box with a look of its own is a part");
  assert.equal(wrapperOf({ props: [...bare.props, { name: "title", kind: "string", optional: true }] }, "function P({ children, title }) { return <div>{title}{children}</div>; }"), null);
});
