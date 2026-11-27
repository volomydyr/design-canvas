/**
 * design-canvas — the Design System from the code: every component the project defines, drawn alone in all its variants and
 * states, with sample content written once and kept in the project.
 *
 * Read by system-generate.mjs (`codeFirstSets`) for a web project whose parts are drawn on a specimen page (Next, and any web
 * stack whose specimen is the TypeScript page). A phone app's parts and a plain app's cuts are chosen as before.
 *
 *   1. What there is (`codeInventory`): every component file the project's source holds outside its routes, tests and the canvas,
 *      each a part, an icon (drawn on one Icons sheet), or left out with the exact reason (a provider draws nothing of its own, a
 *      piece of one page lives on its screen, a server-only file cannot be drawn in the browser).
 *   2. What each part takes (`propsOf`): its props, read from its own file's types (a union of words is a variant, a switch is a
 *      variant, a state prop is a column).
 *   3. What it is drawn with (`samplesFor`): props, words and data for each variant, from what the screens handed the part when
 *      they draw it (real content), else from a value some screen handed a prop of the same name, else a plain sample by the prop's
 *      name and type. Kept in design-canvas/project/samples.json: an entry the generator wrote is written again only when the
 *      part's props change; an entry anyone edited (`"by"` no longer "generator") is never written again.
 *   4. Where it is drawn (`specimenFrame`): inside the layout most of the app's pages share, so a part has the providers and data
 *      the app gives its screens (the signed-in user, the app's settings) without any sample for them.
 *   5. The design code (`designTokens`): the custom properties the app's stylesheets define (colors, type, spacing, corners,
 *      shadows, motion), drawn as one sheet.
 *
 * The screens supply only where each part is used and real-use examples: a part is on the Design System whether or not a screen
 * draws it.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

import ts from "typescript";
import { blankPicture, decodePng } from "./device-look.mjs";

/** Where the kept samples are, under design-canvas/. */
export const SAMPLES_FILE = path.join("project", "samples.json");
/** Who wrote an entry the generator may write again. Any other value is someone's edit, kept as it is. */
export const BY_GENERATOR = "generator";

/**
 * The generator's own version, part of every entry's `props` stamp: a better generator writes its own entries again (data shapes,
 * ids from the screens' addresses), and never an entry anyone edited.
 */
export const SAMPLER = 5;

/** The most rows one part's sheet gets from its types: past it, the rest are named in the sheet's note. */
export const MOST_ROWS = 10;

const hash = (text) => createHash("sha256").update(String(text)).digest("hex").slice(0, 12);
const words = (name) => String(name).replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[-_]+/g, " ").trim();
const capital = (text) => (text ? `${text[0].toUpperCase()}${text.slice(1)}` : text);
const slug = (text) => String(text).replace(/([a-z0-9])([A-Z])/g, "$1-$2").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "part";

/* ------------------------------------------------------------------ 1. what there is */

const TEST_FILE = /(?:^|\/)(?:__tests__|__mocks__|tests?|e2e|stories)\/|\.(?:test|spec|stories)\.[a-z]+$/;
const PICTURE_FILE = /(?:^|\/)(?:svgs?|icons|illustrations|logos?)(?:\/|\.[a-z]+$)/i;
const PLUMBING_NAME = /(?:Provider|Context|Boundary|Layout|Wrapper|Root|Portal|Script)$/;
const SERVER_ONLY = /["']use server["']|["']server-only["']|["']next\/headers["']|\bexport\s+default\s+async\s+function\b|\bexport\s+async\s+function\s+[A-Z]/;
/** A folder of the app's routes: a component there is a piece of a page unless other files share it. */
const ROUTE_FOLDER = /^(?:src\/)?(?:app|pages|routes)\//;
const COMPONENT_EXT = /\.(?:tsx|jsx)$/;
/** A name that says a whole surface rather than a part (as `SURFACE_NAME` in system-generate.mjs). */
const SURFACE_NAME = /(?:Screen|View|Shell|Panel|Canvas|Section|Page|Client|Container|Gate|Entry|Layout|Body|Header|Controls|Settings|Manage)$/;
/** A name that says a whole page or a page's body wherever it lives: a screen, never a part of the Design System. */
const SCREEN_PART = /(?:Screen|Page|PageBody|PageContent|PageLayout)$/;
/** A call that fetches what a part draws from the app's server. */
const FETCHES = /\buse[A-Z]\w*Query\s*\(|\buseQuery\s*\(|\buseSWR\s*\(|\bfetch\s*\(/;

/**
 * Every component the project's code defines, `[{ file, part, kind, why? }]`: `kind` is "part" (drawn on its own sheet), "icon"
 * (a picture component: drawn on the Icons sheet), or "left" (with `why`, the exact reason it is not drawn). Read from the
 * component index (components.mjs) and the files themselves. `isRoute(file)` says a route file (a page), which is a screen.
 */
export function codeInventory(index, { readFile, isRoute = () => false, leftOut = () => false }) {
  const out = [];
  for (const [file, entry] of Object.entries(index?.components ?? {})) {
    if (file.split("/").includes("node_modules") || file.startsWith("design-canvas/")) continue;
    if (!COMPONENT_EXT.test(file) || TEST_FILE.test(file) || leftOut(file) || isRoute(file)) continue;
    const text = readFile(file);
    if (text === null) continue;
    const names = (entry.exports ?? []).filter((name) => /^[A-Z]/.test(name) && !/^use[A-Z]/.test(name));
    /* A default export with no name of its own is the file's name. */
    const parts = names.length > 0 ? names : /\bexport\s+default\b/.test(text) ? [path.basename(file).replace(/\.[a-z]+$/, "")] : [];
    for (const part of parts) {
      const one = { file, part };
      if (PICTURE_FILE.test(file) || /(?:Icon|Logo|Svg)$/.test(part)) out.push({ ...one, kind: "icon" });
      else if (SERVER_ONLY.test(text)) out.push({ ...one, kind: "left", why: "it runs only on the server, so the browser cannot draw it alone" });
      else if (SCREEN_PART.test(part)) out.push({ ...one, kind: "left", why: "it is a whole page, so it is shown on its screens, not on the Design System" });
      else if (PLUMBING_NAME.test(part)) out.push({ ...one, kind: "left", why: "it draws nothing of its own: it gives what it holds a context or a boundary" });
      /* Under the routes, a part is one that two or more areas of the app share; anything else is a piece of its pages. */
      else if (ROUTE_FOLDER.test(file) && ((entry.areas ?? 0) < 2 || SURFACE_NAME.test(part)))
        out.push({ ...one, kind: "left", why: `a piece of ${(entry.areas ?? 0) < 2 ? "one area's pages" : "a page"} (${(entry.importedBy ?? [])[0] ?? file}), shown on its screens` });
      else out.push({ ...one, kind: "part" });
    }
  }
  return out.sort((a, b) => a.file.localeCompare(b.file) || a.part.localeCompare(b.part));
}

/* ------------------------------------------------------------------ 2. what each part takes */

/** Props that set a state, never a look: each is a column (`STATE_COLUMNS`) or content. */
const STATE_PROP = /^(?:disabled|isDisabled|busy|loading|isLoading|pending|isPending|error|isInvalid|invalid|hasError|open|isOpen|defaultOpen|checked|isSelected|selected|active|isActive|value|defaultValue|readOnly|isReadOnly|required|isRequired|autoFocus)$/;
/** The columns a part's props give it, beside the ones its job gives (hover, focus, pressed): prop name to the state it sets. */
export const STATE_COLUMNS = [
  { id: "disabled", label: "Disabled", props: ["disabled", "isDisabled"], value: true },
  { id: "busy", label: "Busy", props: ["isLoading", "loading", "busy", "isPending", "pending"], value: true },
  { id: "error", label: "Error", props: ["error", "errorMessage", "isInvalid", "invalid", "hasError"], value: null },
  { id: "selected", label: "Selected", props: ["isSelected", "selected", "isActive", "active", "checked"], value: true },
];
/** The states a person points at, forced by the capture, for the jobs a person presses or types into. */
export const POINTED_STATES = [
  { id: "hover", label: "Hover", force: "hover" },
  { id: "focus", label: "Focus", force: "focus" },
  { id: "pressed", label: "Pressed", force: "active" },
];
export const POINTED_JOBS = ["button", "text field", "select", "toggle", "tabs", "menu"];
/** A list prop the part draws its rows from: empty, it is the part's Empty state. */
const LIST_PROP = /^(?:data|items|rows|options|list|results|values|entries|children)$/;

/** The kind of a type written in code: `{ kind, values?, type? }`. */
function kindOfType(node, file, sf, seen = new Set()) {
  if (!node) return { kind: "unknown" };
  if (ts.isParenthesizedTypeNode(node)) return kindOfType(node.type, file, sf, seen);
  if (node.kind === ts.SyntaxKind.BooleanKeyword) return { kind: "bool" };
  if (node.kind === ts.SyntaxKind.StringKeyword) return { kind: "string" };
  if (node.kind === ts.SyntaxKind.NumberKeyword) return { kind: "number" };
  if (ts.isFunctionTypeNode(node)) return { kind: "fn" };
  if (ts.isArrayTypeNode(node) || ts.isTupleTypeNode(node)) return { kind: "list", type: node.getText(sf) };
  if (ts.isLiteralTypeNode(node)) {
    if (ts.isStringLiteral(node.literal)) return { kind: "enum", values: [node.literal.text] };
    if (node.literal.kind === ts.SyntaxKind.TrueKeyword || node.literal.kind === ts.SyntaxKind.FalseKeyword) return { kind: "bool" };
    if (ts.isNumericLiteral(node.literal)) return { kind: "number" };
    return { kind: "unknown" };
  }
  if (ts.isUnionTypeNode(node)) {
    const parts = node.types.map((one) => kindOfType(one, file, sf, seen)).filter((one) => one.kind !== "nothing");
    if (parts.length > 0 && parts.every((one) => one.kind === "enum")) return { kind: "enum", values: [...new Set(parts.flatMap((one) => one.values))] };
    if (parts.length > 0 && parts.every((one) => one.kind === "bool")) return { kind: "bool" };
    if (parts.some((one) => one.kind === "node")) return { kind: "node" };
    if (parts.some((one) => one.kind === "number")) return { kind: "number" };
    if (parts.some((one) => one.kind === "string")) return { kind: "string" };
    if (parts.some((one) => one.kind === "list")) return parts.find((one) => one.kind === "list");
    return parts[0] ?? { kind: "unknown" };
  }
  if (node.kind === ts.SyntaxKind.UndefinedKeyword || node.kind === ts.SyntaxKind.NullKeyword) return { kind: "nothing" };
  if (ts.isTypeReferenceNode(node)) {
    const name = node.typeName.getText(sf);
    const last = name.split(".").pop();
    if (/^(?:ReactNode|ReactElement|Element|ReactChild|ReactChildren|JSX\.Element)$/.test(last)) return { kind: "node" };
    if (/^(?:Array|ReadonlyArray)$/.test(last)) return { kind: "list", type: node.getText(sf) };
    if (/^(?:Function|EventHandler|MouseEventHandler|ChangeEventHandler|Dispatch|SetStateAction)$/.test(last) || /Handler$/.test(last)) return { kind: "fn" };
    if (/^(?:Date)$/.test(last)) return { kind: "date" };
    if (!seen.has(name)) {
      seen.add(name);
      const local = localType(sf, name);
      if (local && ts.isTypeAliasDeclaration(local)) return kindOfType(local.type, file, sf, seen);
    }
    return { kind: "object", type: name, ...(node.typeArguments?.length ? { shape: node.getText(sf) } : {}) };
  }
  if (ts.isTypeLiteralNode(node)) return { kind: "object", type: "{...}", shape: node.getText(sf) };
  /* `ChartData<...> & { focusLabel?: string }`: the named shape it is built on. */
  if (ts.isIntersectionTypeNode(node)) {
    const parts = node.types.map((one) => kindOfType(one, file, sf, seen));
    return parts.find((one) => one.kind === "object" && one.type !== "{...}") ?? parts.find((one) => one.kind !== "unknown") ?? parts[0] ?? { kind: "unknown" };
  }
  return { kind: "unknown", type: node.getText(sf).slice(0, 40) };
}

/** A type or interface the file declares by name. */
function localType(sf, name) {
  for (const statement of sf.statements)
    if ((ts.isInterfaceDeclaration(statement) || ts.isTypeAliasDeclaration(statement)) && statement.name.text === name) return statement;
  return null;
}

/** The members of a props type written in the file, `{ members, inherits }`: `inherits` names the types it extends. */
function membersOf(node, sf, seen = new Set()) {
  const members = [];
  const inherits = [];
  const fromMembers = (list) => {
    for (const member of list ?? []) {
      if (!ts.isPropertySignature(member) && !ts.isMethodSignature(member)) continue;
      const name = member.name?.getText(sf)?.replace(/^["']|["']$/g, "");
      if (!name) continue;
      members.push({ name, optional: Boolean(member.questionToken), ...(ts.isMethodSignature(member) ? { kind: "fn" } : kindOfType(member.type, sf.fileName, sf)) });
    }
  };
  const walk = (one) => {
    if (!one) return;
    if (ts.isParenthesizedTypeNode(one)) return walk(one.type);
    if (ts.isTypeLiteralNode(one)) return fromMembers(one.members);
    if (ts.isIntersectionTypeNode(one)) return one.types.forEach(walk);
    if (ts.isTypeReferenceNode(one)) {
      const name = one.typeName.getText(sf);
      const local = seen.has(name) ? null : localType(sf, name);
      seen.add(name);
      if (!local) return inherits.push(one.getText(sf));
      if (ts.isInterfaceDeclaration(local)) {
        fromMembers(local.members);
        for (const clause of local.heritageClauses ?? []) for (const type of clause.types) inherits.push(type.getText(sf));
        return;
      }
      return walk(local.type);
    }
  };
  walk(node);
  return { members, inherits };
}

/** The function that is the component `part` in the file: its declaration, an arrow or function assigned to it, or the first argument of a wrapper (forwardRef, memo). */
function componentFunction(sf, part) {
  const unwrap = (expr) => {
    if (!expr) return null;
    if (ts.isArrowFunction(expr) || ts.isFunctionExpression(expr)) return expr;
    if (ts.isParenthesizedExpression(expr) || ts.isAsExpression(expr)) return unwrap(expr.expression);
    /* memo(BarChartComponent): the function the wrapper is handed by name. */
    if (ts.isIdentifier(expr) && expr.text !== part) return componentFunction(sf, expr.text);
    if (ts.isCallExpression(expr)) for (const arg of expr.arguments) {
      const found = unwrap(arg);
      if (found) return found;
    }
    return null;
  };
  let found = null;
  const visit = (node) => {
    if (found) return;
    if (ts.isFunctionDeclaration(node) && (node.name?.text === part || (!node.name && node.modifiers?.some((m) => m.kind === ts.SyntaxKind.DefaultKeyword)))) found = node;
    else if (ts.isVariableDeclaration(node) && node.name.getText?.(sf) === part) found = unwrap(node.initializer);
    else if (ts.isExportAssignment(node) && !found) {
      const fn = unwrap(node.expression);
      if (fn) found = fn;
    }
    if (!found) ts.forEachChild(node, visit);
  };
  visit(sf);
  return found;
}

/**
 * A part's props as its file writes them: `{ props: [{ name, kind, values?, optional, initial? }], inherits, rest }`. `rest` says
 * the part hands what it does not name to what it draws (`...props`), so a library control's states reach it. Null when the file
 * does not define the part as a function.
 */
export function propsOf(text, part, file = "part.tsx") {
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, /\.tsx$/.test(file) ? ts.ScriptKind.TSX : ts.ScriptKind.JSX);
  const fn = componentFunction(sf, part);
  if (!fn) return null;
  const param = fn.parameters?.[0];
  const typed = param?.type ? membersOf(param.type, sf) : { members: [], inherits: [] };
  /* forwardRef<Ref, Props>(...): the props are the call's second type argument. */
  if (!param?.type && ts.isCallExpression(fn.parent) && fn.parent.typeArguments?.length >= 2) Object.assign(typed, membersOf(fn.parent.typeArguments[1], sf));
  const initial = new Map();
  let rest = false;
  if (param && ts.isObjectBindingPattern(param.name)) {
    for (const element of param.name.elements) {
      if (element.dotDotDotToken) {
        rest = true;
        continue;
      }
      const name = (element.propertyName ?? element.name).getText(sf);
      if (element.initializer) {
        const init = element.initializer;
        const value =
          ts.isStringLiteral(init) || ts.isNoSubstitutionTemplateLiteral(init)
            ? init.text
            : init.kind === ts.SyntaxKind.TrueKeyword
              ? true
              : init.kind === ts.SyntaxKind.FalseKeyword
                ? false
                : ts.isNumericLiteral(init)
                  ? Number(init.text)
                  : undefined;
        if (value !== undefined) initial.set(name, value);
      }
      if (!typed.members.some((one) => one.name === name)) {
        const value = initial.get(name);
        /* Untyped, it is needed unless it has a default. */
        typed.members.push({ name, optional: initial.has(name), kind: typeof value === "boolean" ? "bool" : typeof value === "number" ? "number" : typeof value === "string" ? "string" : name === "children" ? "node" : "unknown" });
      }
    }
  }
  const props = typed.members.map((one) => (initial.has(one.name) ? { ...one, initial: initial.get(one.name) } : one));
  return { props, inherits: typed.inherits, rest };
}

/* ------------------------------------------------------------------ 3. what it is drawn with */

/** Plain samples by a prop's name, for words: common, real-looking, short. */
const WORD_SAMPLES = [
  [/^(?:title|heading|header)$/i, "Overview"],
  [/(?:^|[a-z])(?:Title|Heading)$/, "Overview"],
  [/label$/i, "Visitors"],
  [/^(?:text|message|description|subtitle|summary|caption|hint|info|tooltip|content)$/i, "Visitors this week"],
  [/placeholder/i, "Search"],
  [/(?:href|url|link|path|to|src)$/i, "/websites"],
  [/email/i, "alex@example.com"],
  [/(?:username|user)$/i, "alex"],
  [/name$/i, "Marketing site"],
  [/domain$/i, "example.com"],
  [/(?:date|time|At)$/, "2026-11-26T09:41:00.000Z"],
  [/color$/i, "#2680eb"],
  [/(?:currency)$/i, "USD"],
  [/(?:locale|lang|language)$/i, "en-US"],
  [/(?:value|query|search|filter|term)$/i, "example"],
  [/id$/i, "1"],
];
const NUMBER_SAMPLES = [
  [/(?:^|[a-z])(?:value|Value|total|Total)$/, 1280],
  [/(?:count|Count)$/, 24],
  [/(?:change|Change|diff|delta)$/i, 12],
  [/^(?:page)$/i, 1],
  [/(?:pageSize|limit|perPage)$/i, 10],
  [/(?:percent|pct|ratio)$/i, 42],
  [/(?:width|height|size)$/i, 240],
];
const wordFor = (name) => WORD_SAMPLES.find(([test]) => test.test(name))?.[1] ?? capital(words(name).toLowerCase());
const numberFor = (name) => NUMBER_SAMPLES.find(([test]) => test.test(name))?.[1] ?? 3;

/**
 * Values the screens handed props, by the prop's name, across every part (`{ name: value }`, the most common plain value): a
 * `websiteId` any screen handed is a real one, so a part drawn alone shows real data.
 */
export function handedPool(uses) {
  const counts = new Map();
  for (const use of uses?.values?.() ?? [])
    for (const one of use.handed ?? []) {
      for (const [name, value] of Object.entries(one.p ?? {})) {
        if (value === null || value === undefined) continue;
        const plain = ["string", "number", "boolean"].includes(typeof value) || (typeof value === "object" && value.$c);
        if (!plain) continue;
        const key = JSON.stringify(value);
        const byName = counts.get(name) ?? counts.set(name, new Map()).get(name);
        byName.set(key, (byName.get(key) ?? 0) + (one.n ?? 1));
      }
    }
  const pool = {};
  /* A name every kind of part uses for its own words (a button's `type` is not a chart's) is never lent from one part to another. */
  for (const [name, values] of counts) if (!GENERIC_PROP.test(name)) pool[name] = JSON.parse([...values.entries()].sort((a, b) => b[1] - a[1])[0][0]);
  return pool;
}

/** Prop names too general to mean the same thing on two parts. */
const GENERIC_PROP = /^(?:type|kind|variant|size|mode|value|defaultValue|name|id|key|label|title|as|role|className|style|children|color|tone|status)$/;

/** The value a prop is drawn with, when nothing recorded gives it one; `undefined` leaves it out (optional and not needed). */
function sampleValue(prop, pool, types = "") {
  /* A prop whose declared type is data is drawn with sample data of that type even when the part can go without: without it a
     chart or a table is blank. */
  const data =
    dataSampleOf(prop.type) ??
    (/^chartData$/i.test(prop.name) && ["unknown", "object"].includes(prop.kind) ? dataSampleOf("ChartData") : null) ??
    (["list", "object", "unknown"].includes(prop.kind) ? dataFromType(prop.shape ?? prop.type, types, { name: prop.name }) : null);
  if (data) return data;
  if (Object.hasOwn(pool, prop.name) && prop.kind !== "fn" && prop.kind !== "list") {
    const value = pool[prop.name];
    if (prop.kind === "enum" && !prop.values?.includes(value)) return prop.values?.[0];
    return value;
  }
  if (prop.initial !== undefined) return prop.optional ? undefined : prop.initial;
  if (prop.optional && prop.kind !== "node") return undefined;
  switch (prop.kind) {
    case "bool":
      return prop.optional ? undefined : false;
    case "string":
      return wordFor(prop.name);
    case "number":
      return numberFor(prop.name);
    case "enum":
      return prop.values?.[0];
    case "fn":
      return { $fn: true };
    case "list":
      return [];
    case "date":
      return { $date: "2026-11-26T09:41:00.000Z" };
    case "node":
      return prop.optional && prop.name !== "children" ? undefined : wordFor(prop.name === "children" ? "label" : prop.name);
    case "object":
      if (dataSampleOf(prop.type)) return dataSampleOf(prop.type);
      return prop.optional ? undefined : {};
    default:
      if (/(?:^date|Date|At)$/.test(prop.name)) return prop.optional ? undefined : { $date: "2026-11-26T09:41:00.000Z" };
      return prop.optional ? undefined : wordFor(prop.name);
  }
}

/**
 * A sample value as code: words, numbers and lists as they are, `{ $c: Name }` an element of the component it names (an icon
 * handed as a prop), `{ $fn: true }` a function that does nothing, `{ $date }` a date.
 */
export function sampleCode(value, icon) {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    if (value.$c) return icon(value.$c) ? `<${icon(value.$c)} />` : "null";
    if (value.$fn) return "() => {}";
    if (value.$date) return `new Date(${JSON.stringify(value.$date)})`;
    /* A record holding a date, a function or an element is written field by field. */
    if (JSON.stringify(value).includes('"$')) return `{ ${Object.entries(value).map(([key, one]) => `${JSON.stringify(key)}: ${sampleCode(one, icon)}`).join(", ")} }`;
  }
  if (Array.isArray(value) && JSON.stringify(value).includes('"$')) return `[${value.map((one) => sampleCode(one, icon)).join(", ")}]`;
  return JSON.stringify(value);
}

/** A variant's row label in plain words: "Good" for a `variant`, "Size small" for another words prop, "Show text" for a switch. */
function rowLabel(prop, value) {
  const said = capital(words(String(value)).toLowerCase());
  if (prop.kind === "bool") return value ? capital(words(prop.name).toLowerCase()) : `${capital(words(prop.name).toLowerCase())} off`;
  return /^(?:variant|kind|type|appearance|look|tone|intent|theme)$/i.test(prop.name) ? said : `${capital(words(prop.name).toLowerCase())} ${said.toLowerCase()}`;
}

/** Rows a sample table or list is drawn with: plain, real-looking records. */
export const SAMPLE_ROWS = [
  { id: "1", name: "Marketing site", domain: "example.com", username: "alex", createdAt: "2026-11-20T09:41:00.000Z", x: "/pricing", y: 1280 },
  { id: "2", name: "Product blog", domain: "blog.example.com", username: "sam", createdAt: "2026-11-18T14:05:00.000Z", x: "/docs", y: 860 },
  { id: "3", name: "Help center", domain: "help.example.com", username: "jordan", createdAt: "2026-11-12T16:30:00.000Z", x: "/", y: 420 },
];
/**
 * The data a part is drawn with when a prop's type is a known data shape, written once into its kept sample: a chart's data
 * (Chart.js `ChartData`: a week of visitors and views) and a query's result (TanStack's `UseQueryResult` of a page of rows).
 * Null for any other type.
 */
export function dataSampleOf(type) {
  const name = String(type ?? "").split("<")[0].split(".").pop();
  if (name === "ChartData")
    return {
      labels: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"],
      datasets: [
        { label: "Visitors", data: [120, 190, 150, 220, 300, 260, 340] },
        { label: "Views", data: [210, 320, 280, 390, 520, 470, 610] },
      ],
    };
  /* A bubble or scatter chart plots points, not a value per label: the same week, as points (`r` only for bubbles). */
  if (name === "ChartPoints" || name === "ChartBubbles")
    return {
      datasets: [
        { label: "Visitors", data: [120, 190, 150, 220, 300, 260, 340].map((y, x) => ({ x: x + 1, y, ...(name === "ChartBubbles" ? { r: 6 + Math.round(y / 40) } : {}) })) },
        { label: "Views", data: [210, 320, 280, 390, 520, 470, 610].map((y, x) => ({ x: x + 1, y, ...(name === "ChartBubbles" ? { r: 6 + Math.round(y / 60) } : {}) })) },
      ],
    };
  if (name === "UseQueryResult")
    return { data: { data: SAMPLE_ROWS, count: SAMPLE_ROWS.length, page: 1, pageSize: 10 }, isLoading: false, isFetching: false, isFetched: true, isSuccess: true, error: null, status: "success" };
  return null;
}


/* ------------------------------------------------------------------ data drawn from a prop's declared type */

/** How many records a data prop is drawn with: enough for a chart's line to have a shape. */
export const DATA_RECORDS = 7;
/** Short labels a record's words are drawn with. */
const RECORD_LABELS = ["Chrome", "Safari", "Firefox", "Edge", "Opera", "Brave", "Arc", "Vivaldi", "Samsung", "Yandex", "Other", "Unknown"];
/** Varied counts, never all the same and never zero. */
const COUNTS = [128, 342, 215, 476, 389, 512, 274, 431, 198, 365, 287, 449];

/** The body of the first `{ ... }` at or after `at` in `text`, braces balanced; null when it never closes. */
function braceBody(text, at) {
  const open = text.indexOf("{", at);
  if (open < 0) return null;
  let depth = 0;
  for (let i = open; i < text.length; i += 1) {
    if (text[i] === "{") depth += 1;
    else if (text[i] === "}" && --depth === 0) return text.slice(open + 1, i);
  }
  return null;
}

/** The top-level members of an object type's body, `[{ name, type, optional }]`; an index signature is `{ index: true, type }`. */
function membersIn(body) {
  const fields = [];
  let level = 0;
  let member = "";
  const flush = () => {
    const index = /^\s*\[\s*\w+\s*:\s*(?:string|number)\s*\]\s*:\s*([\s\S]+?)\s*$/.exec(member);
    const m = /^\s*(?:readonly\s+)?["']?([A-Za-z_$][\w$]*)["']?(\?)?\s*:\s*([\s\S]+?)\s*$/.exec(member);
    if (index) fields.push({ index: true, type: index[1] });
    else if (m) fields.push({ name: m[1], optional: Boolean(m[2]), type: m[3] });
    member = "";
  };
  for (const char of body) {
    if ("{([<".includes(char)) level += 1;
    if ("})]>".includes(char)) level -= 1;
    if ((char === ";" || char === "\n" || char === ",") && level === 0) flush();
    else member += char;
  }
  flush();
  return fields;
}

/** What a type name is declared as in `types` (the part's file and the files it imports): the fields of an interface, or an alias's type text. */
function declared(name, types) {
  const iface = new RegExp(`\\binterface\\s+${name}\\b(?:<[^>{]*>)?\\s*(?:extends\\s+([^{]+))?\\{`).exec(types);
  if (iface) {
    const fields = membersIn(braceBody(types, iface.index + iface[0].length - 1) ?? "");
    /* What it extends, when that is declared too. */
    for (const base of (iface[1] ?? "").split(",").map((one) => one.trim().split("<")[0]).filter(Boolean)) {
      const more = base !== name ? declared(base, types) : null;
      if (more?.fields) for (const one of more.fields) if (!fields.some((field) => field.name === one.name)) fields.push(one);
    }
    return { fields };
  }
  const alias = new RegExp(`\\btype\\s+${name}\\b(?:<[^>=]*>)?\\s*=\\s*`).exec(types);
  if (!alias) return null;
  const rest = types.slice(alias.index + alias[0].length);
  if (rest.trimStart().startsWith("{")) return { fields: membersIn(braceBody(rest, 0) ?? "") };
  return { alias: /^[^;\n]+/.exec(rest)?.[0]?.trim() ?? "" };
}

/** A type's text without `readonly`, wrapping parentheses and the `| undefined` / `| null` it may carry. */
function plainType(type) {
  let text = String(type ?? "").trim().replace(/^readonly\s+/, "");
  const parts = splitTop(text, "|").map((one) => one.trim()).filter((one) => !/^(?:undefined|null)$/.test(one));
  if (parts.length === 1) text = parts[0];
  while (/^\(([\s\S]*)\)$/.test(text) && splitTop(text.slice(1, -1), ")").length === 1) text = text.slice(1, -1).trim();
  return text;
}

/** `text` split on `sep` where no bracket is open. */
function splitTop(text, sep) {
  const out = [];
  let level = 0;
  let one = "";
  for (const char of text) {
    if ("{([<".includes(char)) level += 1;
    if ("})]>".includes(char)) level -= 1;
    if (char === sep && level === 0) {
      out.push(one);
      one = "";
    } else one += char;
  }
  out.push(one);
  return out;
}

/** The element type of a list type (`X[]`, `Array<X>`), or null. */
function elementOf(type) {
  const text = plainType(type);
  if (/\[\]$/.test(text)) return text.slice(0, -2).trim();
  const generic = /^(?:Readonly)?Array\s*<([\s\S]+)>$/.exec(text);
  return generic ? generic[1].trim() : null;
}

/** A number for field `name` of record `i`: a percentage, a coordinate, a duration, else a varied count. */
function numberAt(name, i) {
  if (/(?:percent|pct|ratio|rate|share)$/i.test(name)) return [42, 67, 18, 85, 53, 29, 74, 61, 36, 90, 47, 12][i % 12];
  if (/(?:timestamp|time|At)$/.test(name)) return Date.parse(dayAt(i, DATA_RECORDS));
  if (/^x$|left/i.test(name)) return 60 + i * 120;
  if (/^y$|top/i.test(name)) return COUNTS[i % COUNTS.length];
  if (/^r$|radius/i.test(name)) return 6 + (i % 5) * 3;
  if (/(?:hour)$/i.test(name)) return i % 24;
  if (/(?:day|weekday)$/i.test(name)) return i % 7;
  return COUNTS[i % COUNTS.length];
}

/** A day `i` days before the last of the recent ones, as an ISO string. */
const dayAt = (i, count) => new Date(Date.UTC(2026, 10, 26 - (count - 1 - i), 9, 41)).toISOString();

/** Words for field `name` of record `i` of `count`: a date when the name says one, an id, a path, else a short label. */
function wordsAt(name, i, count) {
  /* A series point's words axis (`x` beside a number `y`, or `t`) is its time. */
  if (/(?:date|time|day|^t$|^x$|At$|timestamp)/i.test(name)) return dayAt(i, count);
  if (/id$/i.test(name)) return String(i + 1);
  if (/(?:url|path|page)$/i.test(name)) return ["/", "/pricing", "/docs", "/blog", "/about", "/signup", "/login", "/contact", "/careers", "/help", "/terms", "/privacy"][i % 12];
  if (/color$/i.test(name)) return ["#2680eb", "#e68619", "#2da44e", "#d1242f", "#8250df", "#0ea5e9", "#f59e0b"][i % 7];
  if (/country/i.test(name)) return ["US", "DE", "FR", "JP", "GB", "BR", "IN", "CA", "AU", "ES", "IT", "NL"][i % 12];
  return RECORD_LABELS[i % RECORD_LABELS.length];
}

/**
 * Sample data for a declared type, or null when the type is not data: a list of numbers (a series), a list of number lists (a
 * grid, 7 by 24), a list of records whose fields include a number or a date (7 records, each field filled by its type and name), a
 * map of numbers, or one record whose fields hold such data. `types` is the text the type names are looked up in.
 */
export function dataFromType(type, types = "", { count = DATA_RECORDS, depth = 0, name = "" } = {}) {
  if (depth > 4) return null;
  const text = plainType(type);
  const known = dataSampleOf(text);
  if (known) return known;
  const element = elementOf(text);
  if (element !== null) {
    const inner = plainType(element);
    if (inner === "number") return Array.from({ length: count }, (_, i) => COUNTS[i % COUNTS.length]);
    if (elementOf(inner) !== null && plainType(elementOf(inner)) === "number")
      return Array.from({ length: 7 }, (_, day) => Array.from({ length: 24 }, (_, hour) => ((day * 7 + hour * 13) % 23) + (hour > 8 && hour < 20 ? 12 : 1)));
    const fields = fieldsFor(inner, types);
    if (!fields || !measured(fields, types, depth)) return null;
    return Array.from({ length: count }, (_, i) => recordAt(fields, types, i, count, depth));
  }
  const map = /^Record\s*<\s*(?:string|number)\s*,\s*([\s\S]+)>$/.exec(text);
  if (map && plainType(map[1]) === "number") return Object.fromEntries(Array.from({ length: count }, (_, i) => [wordsAt(name, i, count), COUNTS[i % COUNTS.length]]));
  const fields = fieldsFor(text, types);
  if (!fields) return null;
  const index = fields.find((one) => one.index);
  if (index && plainType(index.type) === "number") return Object.fromEntries(Array.from({ length: count }, (_, i) => [RECORD_LABELS[i], COUNTS[i % COUNTS.length]]));
  /* One record that holds data: each data field filled, the rest by their type. */
  const holds = fields.filter((one) => !one.index && dataFromType(one.type, types, { count, depth: depth + 1, name: one.name }));
  if (holds.length === 0) return null;
  return recordAt(fields, types, count - 1, count, depth);
}

/** The fields of an inline object type or a declared one, following aliases; null when neither. */
function fieldsFor(type, types, seen = new Set()) {
  const text = plainType(type);
  if (text.startsWith("{")) return membersIn(braceBody(text, 0) ?? "");
  const name = /^([A-Za-z_$][\w$]*)(?:<[\s\S]*>)?$/.exec(text)?.[1];
  if (!name || seen.has(name) || /^(?:string|number|boolean|any|unknown|object|Date)$/.test(name)) return null;
  seen.add(name);
  const found = declared(name, types);
  if (!found) return null;
  if (found.fields) return found.fields;
  return fieldsFor(found.alias, types, seen);
}

/** Whether a record's fields carry a measure: a number, a date, or a nested list of data. */
function measured(fields, types, depth) {
  return fields.some((one) => {
    if (one.index) return plainType(one.type) === "number";
    const t = plainType(one.type);
    return t === "number" || t === "Date" || (elementOf(t) !== null && dataFromType(t, types, { depth: depth + 1 }) !== null);
  });
}

/** Record `i` of `count` with the given fields: optional ones left out unless they hold data, each filled by its type and name. */
function recordAt(fields, types, i, count, depth) {
  const record = {};
  for (const field of fields) {
    if (field.index) continue;
    const t = plainType(field.type);
    let value;
    if (t === "number") value = numberAt(field.name, i);
    else if (t === "string") value = wordsAt(field.name, i, count);
    else if (t === "boolean") value = false;
    else if (t === "Date") value = { $date: dayAt(i, count) };
    else if (/^(?:'[^']*'|"[^"]*")(?:\s*\|\s*(?:'[^']*'|"[^"]*"))*$/.test(t)) value = splitTop(t, "|")[0].trim().slice(1, -1);
    else value = dataFromType(t, types, { count: elementOf(t) !== null ? 3 : count, depth: depth + 1, name: field.name }) ?? undefined;
    if (value === undefined || (field.optional && !(typeof value === "object" && value !== null))) continue;
    record[field.name] = value;
  }
  return record;
}

/** The text of the files `file` imports from inside the project (`./x`, `../x`, `@/x` for `src/x`), for looking up the types its props name. */
export function importedText(file, text, readFile) {
  const out = [];
  const seen = new Set();
  for (const match of String(text).matchAll(/\bfrom\s+["']([^"']+)["']/g)) {
    const spec = match[1];
    const base = spec.startsWith(".") ? path.posix.join(path.posix.dirname(file), spec) : spec.startsWith("@/") ? `src/${spec.slice(2)}` : spec.startsWith("~/") ? `src/${spec.slice(2)}` : null;
    if (!base || seen.has(base)) continue;
    seen.add(base);
    for (const candidate of [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`, `${base}/index.tsx`]) {
      try {
        const one = readFile(candidate);
        if (typeof one === "string" && one.length > 0) {
          out.push(one);
          break;
        }
      } catch {
        /* not this one */
      }
    }
  }
  return out.join("\n");
}

/** Whether a prop's declared type is data (a series, records with measures, a chart's data, a query's result, a map of numbers). */
export function dataTyped(prop, types = "") {
  if (prop.kind === "fn" || prop.kind === "node" || prop.kind === "enum" || prop.kind === "bool") return false;
  if (dataSampleOf(prop.type) !== null || dataFromType(prop.shape ?? prop.type, types) !== null) return true;
  /* A record of series whose points are untyped (`{ views: any[] }`) is data no sample can be built for. */
  const fields = prop.kind === "object" ? fieldsFor(prop.shape ?? prop.type, types) : null;
  return Boolean(fields?.some((one) => !one.index && /^(?:any|unknown)$/.test(plainType(elementOf(one.type) ?? ""))));
}

/** A value that carries data to draw: a known data shape, or a list with rows in it. */
const carriesData = (value) => {
  if (Array.isArray(value)) return value.length > 0;
  if (!value || typeof value !== "object" || value.$c || value.$fn || value.$date) return false;
  return Object.values(value).some((one) => typeof one === "number" || carriesData(one));
};

/**
 * Why a part is left off the Design System for having no data to show, or null, read from its props and its sample only: a prop
 * whose declared type is data that its sample leaves without any (alone it showed empty axes or zeros), or a part that fetches
 * what it draws by an id alone (alone it showed an empty panel). It is shown on its screens instead. `types` is the text its
 * props' type names are looked up in.
 */
export function noDataWhy({ text = "", sample, read, types = "" }) {
  const base = sample?.variants?.[0]?.props ?? {};
  const props = read?.props ?? [];
  const empty = props.filter((one) => dataTyped(one, types || text) && !carriesData(base[one.name]));
  const filled = props.some((one) => carriesData(base[one.name]));
  if (empty.length > 0 && !filled) return `its ${empty.map((one) => one.name).join(", ")} ${empty.length === 1 ? "is" : "are"} data no sample fills, so alone it showed empty axes or zeros`;
  if (filled) return null;
  const fetches = FETCHES.test(String(text));
  const idsOnly = props.length > 0 && props.every((one) => /Id$|^id$/.test(one.name) || one.optional);
  const shaped = (sample?.needs ?? []).length > 0;
  if (fetches && (idsOnly || shaped)) return "it draws what the server returns, and drawn alone it showed an empty panel";
  return null;
}

/**
 * Whether a state cell's picture (PNG bytes, cell key `row/column`) is blank or nearly blank: a state that draws next to
 * nothing (a busy page body with its content hidden) is not drawn. A Default cell is judged by the exact check only.
 */
export function blankStateCell(key, bytes) {
  const column = String(key).split("/").pop();
  if (!column || column === "default") return false;
  try {
    return blankPicture(decodePng(bytes));
  } catch {
    return false;
  }
}

/** A prop is one that draws a variant: a words prop with two or more values, or a look switch. Never a state, content or a handler. */
const variantProp = (prop) =>
  !STATE_PROP.test(prop.name) &&
  !/^(?:on[A-Z]|render|class|className|style|id$|key$|ref$|as$|asChild$)/.test(prop.name) &&
  ((prop.kind === "enum" && (prop.values?.length ?? 0) >= 2) || prop.kind === "bool");

/**
 * Each part's sample: `{ by, props, variants: [{ id, label, props, children }], states: { [column]: props }, columns, needs }`.
 * The first row is the part as most screens draw it (`recorded`, the screens' most common real props and words), else its props'
 * plain samples; then one row per value of each words prop and per look switch, up to `MOST_ROWS`. `columns` are its states:
 * Default; Hover, Focus and Pressed for a control a person points at; and Disabled, Busy, Error, Selected where its props say it
 * takes them, and Empty where it draws rows from a list. `needs` names the props it takes that no sample can give (a record
 * shaped by the product), for its line on the tab.
 */
export function sampleOf({ part, job, read, recorded = null, pool = {}, propsText = "", types = "" }) {
  const props = read?.props ?? [];
  const base = {};
  const needs = [];
  for (const prop of props) {
    const value = sampleValue(prop, pool, types);
    if (value !== undefined) base[prop.name] = value;
    if (!prop.optional && prop.kind === "object" && !Object.hasOwn(pool, prop.name) && !carriesData(value)) needs.push(prop.name);
  }
  let children = [];
  if (Object.hasOwn(base, "children")) {
    if (typeof base.children === "string") children = [base.children];
    delete base.children;
  }
  /* What the screens hand it, where they draw it: real words, real ids. A recorded child that is another component is not kept. */
  if (recorded) {
    for (const [name, value] of Object.entries(recorded.p ?? {})) if (value !== undefined) base[name] = value;
    const said = (recorded.c ?? []).filter((item) => typeof item === "string" || item?.i);
    if (said.length > 0) children = said;
  }
  const rows = [{ id: "default", label: "Default", props: base, children }];
  const taken = new Set(["default"]);
  const add = (label, props) => {
    if (rows.length >= MOST_ROWS) return;
    let id = slug(label);
    for (let n = 2; taken.has(id); n += 1) id = `${slug(label)}-${n}`;
    taken.add(id);
    rows.push({ id, label, props, children });
  };
  const ordered = [...props.filter(variantProp)].sort((a, b) => Number(b.kind === "enum") - Number(a.kind === "enum") || Number(/^variant$/i.test(b.name)) - Number(/^variant$/i.test(a.name)));
  let more = 0;
  for (const prop of ordered) {
    if (prop.kind === "enum") {
      const current = base[prop.name] ?? prop.initial ?? null;
      for (const value of prop.values) {
        if (value === current) continue;
        if (rows.length >= MOST_ROWS) more += 1;
        else add(rowLabel(prop, value), { ...base, [prop.name]: value });
      }
      /* The Default row names its value when the prop has no default of its own. */
      if (current !== null && rows[0].label === "Default" && prop.initial === undefined) rows[0].label = rowLabel(prop, current);
    } else {
      const current = base[prop.name] ?? prop.initial ?? false;
      if (rows.length >= MOST_ROWS) more += 1;
      else add(rowLabel(prop, !current), { ...base, [prop.name]: !current });
    }
  }
  /* A row that turns a chart into a bubble or scatter chart is drawn with points: its labeled week would plot nothing. */
  for (const row of rows) {
    const kind = row.props?.type;
    if (kind !== "bubble" && kind !== "scatter") continue;
    for (const [name, value] of Object.entries(row.props))
      if (value && typeof value === "object" && Array.isArray(value.labels) && Array.isArray(value.datasets)) row.props = { ...row.props, [name]: dataSampleOf(kind === "bubble" ? "ChartBubbles" : "ChartPoints") };
  }
  /* The states, as columns, and the props that set each. */
  const columns = ["default"];
  const states = {};
  const names = new Set(props.map((one) => one.name));
  const pointed = POINTED_JOBS.includes(job ?? "");
  if (pointed) columns.push("hover", "focus", "pressed");
  for (const state of STATE_COLUMNS) {
    const prop = state.props.find((name) => names.has(name)) ?? (pointed && read?.rest && state.id === "disabled" ? "isDisabled" : null);
    if (!prop) continue;
    columns.push(state.id);
    states[state.id] = { [prop]: state.value ?? (props.find((one) => one.name === prop)?.kind === "bool" ? true : "This field is required") };
  }
  const list = props.find((one) => LIST_PROP.test(one.name) && one.kind === "list");
  if (list) {
    columns.push("empty");
    states.empty = { [list.name]: [] };
  }
  return {
    by: BY_GENERATOR,
    props: hash(`${SAMPLER}\n${propsText || JSON.stringify(props)}`),
    part,
    variants: rows,
    columns,
    states,
    ...(more > 0 ? { more } : {}),
    ...(needs.length > 0 ? { needs } : {}),
  };
}

/** The kept samples, `{ parts: { "<file>#<part>": entry } }`; empty when none are kept yet or the file does not parse. */
export function readSamples(canvasDir) {
  try {
    const kept = JSON.parse(readFileSync(path.join(canvasDir, SAMPLES_FILE), "utf8"));
    return kept && typeof kept.parts === "object" ? kept : { parts: {} };
  } catch {
    return { parts: {} };
  }
}

/**
 * The samples this run draws with, and what changed: an entry kept from before is used as it is when its part's props did not
 * change, or when anyone edited it (`by` is not the generator); a new part, or one whose props changed, gets a new entry; a part the
 * code no longer defines loses its entry. Returns `{ samples, written, kept, dropped }` (`written` the keys written this run).
 */
export function mergeSamples(kept, fresh) {
  const parts = {};
  const written = [];
  let reused = 0;
  for (const [key, entry] of Object.entries(fresh)) {
    const before = kept.parts?.[key];
    if (before && (before.by !== BY_GENERATOR || before.props === entry.props)) {
      parts[key] = before;
      reused += 1;
    } else {
      parts[key] = entry;
      written.push(key);
    }
  }
  const dropped = Object.keys(kept.parts ?? {}).filter((key) => !Object.hasOwn(fresh, key));
  return {
    samples: {
      about:
        "What each part is drawn with on the Design System: one row per variant, its props and words, and the props each state sets. An entry the generator wrote (by: generator) is written again when the part's props change; set by to anything else and it is kept as written.",
      parts,
    },
    written,
    kept: reused,
    dropped,
  };
}

/* ------------------------------------------------------------------ 4. where it is drawn */

const LAYOUT_FILES = ["layout.tsx", "layout.jsx", "layout.js", "layout.ts"];
const PAGE_FILE = /^page\.(?:tsx|jsx|js|ts)$/;

/** How many page files a folder holds, at any depth. */
function pagesUnder(dir) {
  let count = 0;
  let entries = [];
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return 0;
  }
  for (const one of entries) {
    if (one.isDirectory()) {
      if (one.name === "design-canvas" || one.name === "api" || one.name.startsWith("_")) continue;
      count += pagesUnder(path.join(dir, one.name));
    } else if (PAGE_FILE.test(one.name)) count += 1;
  }
  return count;
}

/**
 * The layout a Next app's specimen page is drawn inside: the route group (a `(name)` folder right under the app folder) with a
 * layout of its own that holds the most of the app's pages, when it holds most of them. Its layout gives the parts what it gives
 * those pages (a signed-in user, the app's settings, its providers). `{ file, pages, of }` with `file` relative to the project,
 * or null (the root layout alone, which every page has anyway). A layout that runs only on the server cannot wrap a page drawn in
 * the browser: null, and `why` says so.
 */
export function specimenFrame(root, appDir) {
  if (!appDir) return null;
  const app = path.join(root, appDir);
  if (!existsSync(app)) return null;
  const all = pagesUnder(app);
  let best = null;
  for (const one of readdirSync(app, { withFileTypes: true })) {
    if (!one.isDirectory() || !/^\(.+\)$/.test(one.name)) continue;
    const layout = LAYOUT_FILES.map((name) => path.join(app, one.name, name)).find((file) => existsSync(file));
    if (!layout) continue;
    const pages = pagesUnder(path.join(app, one.name));
    if (!best || pages > best.pages) best = { file: path.relative(root, layout).split(path.sep).join("/"), pages };
  }
  if (!best || best.pages * 2 <= all) return null;
  const text = readFileSync(path.join(root, best.file), "utf8");
  /* A layout is a server file (it may export metadata), so the frame is what it wraps its pages in, imported from where the layout
     imports it: the elements between its root and `{children}`. */
  const wraps = layoutWrappers(text, best.file);
  if (!wraps) return { ...best, of: all, file: null, why: `${best.file} does not wrap its pages in components it imports, so the parts are drawn inside the root layout alone` };
  return { ...best, of: all, wraps };
}

/**
 * What a layout wraps its pages in: the elements from its returned root down to `{children}`, each with the module it is imported
 * from and its plain props (`[{ tag, from, props }]`, `from` the layout's own specifier, null for React's own `Suspense` and
 * `Fragment`). Null when the default export returns no `{children}`, or when a wrapper is defined in the layout itself.
 */
export function layoutWrappers(text, file = "layout.tsx") {
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const imports = new Map();
  for (const statement of sf.statements) {
    if (!ts.isImportDeclaration(statement) || !statement.importClause || statement.importClause.isTypeOnly) continue;
    const from = statement.moduleSpecifier.text;
    if (statement.importClause.name) imports.set(statement.importClause.name.text, { from, name: "default" });
    const bindings = statement.importClause.namedBindings;
    if (bindings && ts.isNamedImports(bindings)) for (const one of bindings.elements) imports.set(one.name.text, { from, name: (one.propertyName ?? one.name).text });
  }
  let fn = null;
  for (const statement of sf.statements) {
    if (ts.isFunctionDeclaration(statement) && statement.modifiers?.some((m) => m.kind === ts.SyntaxKind.DefaultKeyword)) fn = statement;
    if (ts.isExportAssignment(statement)) fn = ts.isIdentifier(statement.expression) ? componentFunction(sf, statement.expression.text) : statement.expression;
  }
  if (!fn) return null;
  /* The path of elements from the returned JSX down to the expression `{children}`. */
  let found = null;
  const walk = (node, trail) => {
    if (found) return;
    if (ts.isJsxExpression(node) && node.expression && /^(?:props\.)?children$/.test(node.expression.getText(sf))) {
      found = trail;
      return;
    }
    if (ts.isJsxElement(node)) {
      const tag = node.openingElement.tagName.getText(sf);
      const props = {};
      for (const attr of node.openingElement.attributes.properties)
        if (ts.isJsxAttribute(attr) && attr.initializer && ts.isStringLiteral(attr.initializer)) props[attr.name.getText(sf)] = attr.initializer.text;
      for (const child of node.children) walk(child, [...trail, { tag, props }]);
      return;
    }
    ts.forEachChild(node, (child) => walk(child, trail));
  };
  walk(fn, []);
  if (!found || found.length === 0) return null;
  const out = [];
  for (const one of found) {
    const base = one.tag.split(".")[0];
    if (/^(?:Suspense|Fragment|React)$/.test(base)) {
      out.push({ ...one, from: null, name: one.tag.replace(/^React\./, "") });
      continue;
    }
    const imported = imports.get(base);
    if (!imported) return null;
    out.push({ ...one, from: imported.from, name: imported.name });
  }
  return out;
}

/** The frame module the specimen page imports (`generated/system-frame.tsx`): what the chosen layout wraps its pages in, or nothing. */
export function frameFile(frame, fromGenerated) {
  const head = "/* Written by design-canvas's system-generate.mjs: what the layout most of the app's pages share wraps them in, so the\n   Design System's parts are drawn with what those pages have. */\n";
  if (!frame?.wraps) return `${head}import type { ReactNode } from "react";\n\nexport function SpecimenFrame({ children }: { children: ReactNode }) {\n  return <>{children}</>;\n}\n`;
  const builtins = [...new Set(frame.wraps.filter((one) => !one.from).map((one) => one.name))].sort();
  const lines = [head, `import { ${[...builtins, "type ReactNode"].join(", ")} } from "react";`];
  const local = frame.wraps.map((one, at) => (one.from ? `Wrap${at}` : one.name));
  frame.wraps.forEach((one, at) => {
    if (!one.from) return;
    const from = one.from.startsWith(".") ? fromGenerated(path.posix.join(path.posix.dirname(frame.file), one.from)) : one.from;
    lines.push(one.name === "default" ? `import Wrap${at} from ${JSON.stringify(from)};` : `import { ${one.name} as Wrap${at} } from ${JSON.stringify(from)};`);
  });
  const open = frame.wraps.map((one, at) => `<${local[at]}${Object.entries(one.props).map(([k, v]) => ` ${k}=${JSON.stringify(v)}`).join("")}>`).join("");
  const close = [...frame.wraps].reverse().map((one, at) => `</${local[frame.wraps.length - 1 - at]}>`).join("");
  lines.push("");
  lines.push("export function SpecimenFrame({ children }: { children: ReactNode }) {", `  return ${open}{children}${close};`, "}", "");
  return lines.join("\n");
}

/* ------------------------------------------------------------------ 5. the design code */

/** A stock palette a utility kit ships (Tailwind's `--color-red-500`): counted on the sheet, never drawn swatch by swatch. */
const STOCK_PALETTE = /^--color-(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-\d+$/;
const COLOR_VALUE = /^(?:#[0-9a-f]{3,8}|(?:rgb|rgba|hsl|hsla|lab|lch|oklab|oklch|color)\(|var\(--[a-z0-9-]*(?:color|palette)[a-z0-9-]*)/i;
/** What kind of token a custom property is, by its name, then its value. */
export function tokenKind(name, value) {
  const n = name.toLowerCase();
  if (/shadow|elevation/.test(n)) return "shadows";
  if (/radius|rounded|corner/.test(n)) return "corners";
  if (/duration|easing|ease|transition|motion|animation/.test(n)) return "motion";
  if (/font-size|text-size|font-weight|line-height|letter-spacing|font-family|^--[a-z]+-font|--(?:text|font)-[a-z0-9]+$/.test(n) && !COLOR_VALUE.test(value)) return "type";
  if (/spacing|space|gap|padding|margin|size-\d|--[a-z]+-\d+$/.test(n) && /^-?[\d.]+(?:px|rem|em)$/.test(value.trim())) return "spacing";
  if (COLOR_VALUE.test(value.trim()) || /color|palette|surface|background|foreground|border|text|primary|accent|status/.test(n)) return COLOR_VALUE.test(value.trim()) || /^var\(/.test(value.trim()) ? "colors" : null;
  return null;
}

/** The stylesheets the app's root layout imports, as files: its own and a package's (`@kit/styles.css`). */
export function rootStylesheets(root, appDir) {
  if (!appDir) return [];
  const layout = LAYOUT_FILES.map((name) => path.join(root, appDir, name)).find((file) => existsSync(file));
  if (!layout) return [];
  const text = readFileSync(layout, "utf8");
  const out = [];
  for (const m of text.matchAll(/import\s+["']([^"']+\.css)["']/g)) {
    const spec = m[1];
    const candidates = spec.startsWith(".") ? [path.resolve(path.dirname(layout), spec)] : [path.join(root, "node_modules", spec)];
    const found = candidates.find((file) => existsSync(file) && statSync(file).isFile());
    if (found) out.push(found);
  }
  return out;
}

/**
 * The app's design code: every custom property its root stylesheets define on the page's root, `{ colors, type, spacing, corners,
 * shadows, motion }` each `[{ name, value }]`, plus `stock` (how many stock palette colors it carries) and `files`.
 */
export function designTokens(files) {
  const found = new Map();
  const defs = {};
  for (const file of files) {
    let text = "";
    try {
      text = readFileSync(file, "utf8");
    } catch {
      continue;
    }
    /* Declarations in rules on the root: `:root`, `html`, `body`, a theme class or attribute on them, `:host`. */
    for (const rule of text.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const selector = rule[1].trim();
      if (!/(?:^|,)\s*(?::root|html|body|:host|\.light|\[data-theme[^\]]*\])/.test(selector) || /\.dark|\[data-theme=["']?dark/.test(selector)) continue;
      for (const decl of rule[2].matchAll(/(--[a-zA-Z0-9-]+)\s*:\s*([^;]+)/g)) {
        /* Every place a token is defined, for the Cleanup: one name defined twice is one row on the sheet and one item there. */
        const at = rule.index + rule[1].length + 1 + decl.index;
        const line = text.slice(0, at).split("\n").length;
        (defs[decl[1]] ??= []).push({ file, line, value: decl[2].trim() });
        if (!found.has(decl[1])) found.set(decl[1], decl[2].trim());
      }
    }
  }
  const out = { colors: [], type: [], spacing: [], corners: [], shadows: [], motion: [], stock: 0, files: files.length, defs };
  for (const [name, value] of found) {
    if (STOCK_PALETTE.test(name)) {
      out.stock += 1;
      continue;
    }
    const kind = tokenKind(name, value);
    if (kind) out[kind].push({ name, value });
  }
  return out;
}

/** The token sheet's rows, in reading order, with the words each row is labeled with. */
export const TOKEN_ROWS = [
  { id: "colors", label: "Colors" },
  { id: "type", label: "Type" },
  { id: "spacing", label: "Spacing" },
  { id: "corners", label: "Corners" },
  { id: "shadows", label: "Shadows" },
  { id: "motion", label: "Motion" },
];

/** A length in CSS pixels (a root em is 16 px), or null when the value is not one plain length. */
export function pixelsOf(value) {
  const m = /^\s*(-?\d*\.?\d+)(px|rem|em)?\s*$/.exec(String(value ?? ""));
  if (!m) return null;
  const n = Number(m[1]) * (m[2] === "rem" || m[2] === "em" ? 16 : 1);
  return Math.round(n * 100) / 100;
}
const ALIAS = /^var\(\s*(--[a-zA-Z0-9-]+)\s*(?:,[^)]*)?\)$/;
/** A scale step of a base palette (`--zen-palette-500`, `--gray-50`) or plain black and white. */
const PALETTE_STEP = /-(?:\d{2,3}|black|white)$|^--color-(?:black|white)$/;

/**
 * The token sheet's rows, one per kind and meaning, each token once: base colors (the palette's own values), then semantic colors
 * (named for a use, each shown as the base color it stands for), type sizes (with their line height, never a row of their own),
 * font weights, font families, the rest of the type settings, spacing and corners (each with its length in pixels), shadows,
 * motion. `[{ id, label, tokens: [{ name, value, alias?, px?, lineHeight? }] }]`, rows with no token left out.
 */
export function tokenRows(tokens) {
  const all = (kind) => tokens?.[kind] ?? [];
  const colors = all("colors").map((one) => ({ ...one, ...(ALIAS.test(one.value) ? { alias: ALIAS.exec(one.value)[1] } : {}) }));
  const base = colors.filter((one) => !one.alias && PALETTE_STEP.test(one.name));
  const semantic = colors.filter((one) => !base.includes(one));
  const type = all("type");
  const lineOf = new Map(type.filter((one) => /--line-height$/.test(one.name)).map((one) => [one.name.replace(/--line-height$/, ""), one.value]));
  const sizes = type.filter((one) => !/line-height|weight|family|tracking|leading|letter/.test(one.name)).map((one) => ({ ...one, px: pixelsOf(one.value), ...(lineOf.has(one.name) ? { lineHeight: lineOf.get(one.name) } : {}) }));
  const weights = type.filter((one) => /weight/.test(one.name));
  const families = type.filter((one) => /family|font$|-font-/.test(one.name) && !/weight/.test(one.name));
  const placed = new Set([...sizes, ...weights, ...families].map((one) => one.name));
  const details = type.filter((one) => !placed.has(one.name) && !/--line-height$/.test(one.name));
  const lengths = (list) => list.map((one) => ({ ...one, px: pixelsOf(one.value) }));
  return [
    { id: "base-colors", label: "Base colors", kind: "colors", tokens: base },
    { id: "semantic-colors", label: "Semantic colors", kind: "colors", tokens: semantic },
    { id: "type-sizes", label: "Type sizes", kind: "type", tokens: sizes },
    { id: "font-weights", label: "Font weights", kind: "weights", tokens: weights },
    { id: "font-families", label: "Font families", kind: "families", tokens: families },
    { id: "type-details", label: "Line and letter spacing", kind: "motion", tokens: details },
    { id: "spacing", label: "Spacing", kind: "spacing", tokens: lengths(all("spacing")) },
    { id: "corners", label: "Corners", kind: "corners", tokens: lengths(all("corners")) },
    { id: "shadows", label: "Shadows", kind: "shadows", tokens: all("shadows") },
    { id: "motion", label: "Motion", kind: "motion", tokens: all("motion") },
  ].filter((row) => row.tokens.length > 0);
}

/**
 * How many tokens a row of a token sheet puts on one line: all of them up to four, else four or three, whichever leaves the last
 * line fullest, so a sheet never ends on one lone token under a full line.
 */
export function tokenColumns(n) {
  /* At most four to a line: a wider sheet ran past the page column the parts are drawn in and lost its left edge. */
  if (n <= 4) return Math.max(1, n);
  const gap = (c) => (n % c === 0 ? 0 : c - (n % c));
  return [4, 3].sort((a, b) => gap(a) - gap(b) || b - a)[0];
}

/**
 * A type size's line height in pixels, from the code's value: a ratio (`1.5`, `calc(1.25/.875)`), a length (`20px`, `1.25rem`) or a
 * percentage, against the size in pixels. Null when it cannot be read as a number.
 */
export function lineHeightPx(px, lineHeight) {
  const text = String(lineHeight ?? "").trim();
  const length = pixelsOf(text);
  if (/(?:px|r?em)$/.test(text) && length !== null) return length;
  const percent = /^(\d*\.?\d+)%$/.exec(text);
  if (percent) return Math.round(px * Number(percent[1])) / 100;
  const calc = /^calc\(\s*(\d*\.?\d+)\s*\/\s*(\d*\.?\d+)\s*\)$/.exec(text);
  const ratio = calc ? Number(calc[1]) / Number(calc[2]) : /^\d*\.?\d+$/.test(text) ? Number(text) : null;
  return ratio === null || !Number.isFinite(ratio) ? null : Math.round(px * ratio * 100) / 100;
}
/** A type size and its line height in words: "12px, line 16px", or the code's own line height when it is no number. */
const sizeLine = (one) => {
  if (!one.lineHeight) return `${one.px}px`;
  const line = lineHeightPx(one.px, one.lineHeight);
  return `${one.px}px, line ${line === null ? one.lineHeight : `${line}px`}`;
};

/** A token's second line: what a semantic color stands for, a length in pixels, a type size with its line height, else its value. */
export function tokenCaption(one) {
  if (one.alias) return `uses ${one.alias}`;
  if (typeof one.px === "number") return sizeLine(one);
  return String(one.value ?? "");
}

/**
 * How a token row draws, as TSX: every token of the row with its name and its value in plain words, drawn with the app's own value
 * (`var(--name)`): a color as a swatch, a type size as text at that size, a length as a bar of that length, a corner as a box with
 * that radius, a shadow under a card. Lines are balanced (`tokenColumns`).
 */
export function tokenCellCode(kind, tokens) {
  const list = JSON.stringify(tokens.map((one) => ({ name: one.name, caption: tokenCaption(one), px: typeof one.px === "number" ? one.px : null })));
  const columns = tokenColumns(tokens.length);
  const width = ["spacing"].includes(kind) ? 220 : 180;
  const label = `<span style={{ font: "11px/1.3 ui-monospace, SFMono-Regular, Menlo, monospace", color: "#3a4650" }}>{one.name}</span><span style={{ font: "11px/1.3 ui-monospace, SFMono-Regular, Menlo, monospace", color: "#6b7780" }}>{one.caption}</span>`;
  const grid = (cell) =>
    `<div style={{ display: "grid", gridTemplateColumns: "repeat(${columns}, ${width}px)", gap: 16, padding: 4, background: "#ffffff" }}>{${list}.map((one) => (<div key={one.name} style={{ display: "flex", flexDirection: "column", gap: 4 }}>${cell}${label}</div>))}</div>`;
  switch (kind) {
    case "colors":
      return grid(`<div style={{ height: 40, borderRadius: 6, background: \`var(\${one.name})\`, boxShadow: "inset 0 0 0 1px rgba(15, 27, 36, 0.12)" }} />`);
    case "type":
      return grid(`<span style={{ fontSize: \`var(\${one.name})\`, lineHeight: 1.2, color: "#14202a", whiteSpace: "nowrap", overflow: "hidden" }}>Aa</span>`);
    case "weights":
      return grid(`<span style={{ fontWeight: \`var(\${one.name})\` as never, fontSize: 20, color: "#14202a" }}>Aa Visitors</span>`);
    case "families":
      return grid(`<span style={{ fontFamily: \`var(\${one.name})\`, fontSize: 18, color: "#14202a" }}>Visitors 1280</span>`);
    case "spacing":
      return grid(`<div style={{ height: 24, display: "flex", alignItems: "center" }}><div style={{ height: 12, width: one.px ?? \`var(\${one.name})\`, maxWidth: ${width}, background: "#4f9fd8", borderRadius: 2 }} /></div>`);
    case "corners":
      return grid(`<div style={{ height: 48, width: 72, borderRadius: one.px ?? \`var(\${one.name})\`, border: "1px solid #8a96a0", background: "#f4f6f8" }} />`);
    case "shadows":
      return grid(`<div style={{ height: 48, width: 120, margin: 8, borderRadius: 6, background: "#ffffff", boxShadow: \`var(\${one.name})\` }} />`);
    default:
      return `<div style={{ display: "grid", gridTemplateColumns: "repeat(2, 320px)", gap: 8, padding: 4, background: "#ffffff" }}>{${list}.map((one) => (<div key={one.name} style={{ display: "flex", justifyContent: "space-between", gap: 12, font: "11px/1.3 ui-monospace, SFMono-Regular, Menlo, monospace", color: "#3a4650" }}><span>{one.name}</span><span>{one.caption}</span></div>))}</div>`;
  }
}

/** A short, stable fingerprint of what a set is drawn with: its rows, their props and words, its columns and state props. */
export const drawnWith = (entry) => hash(JSON.stringify({ variants: (entry.variants ?? []).map(({ id, label, props, children }) => ({ id, label, props, children })), columns: entry.columns, states: entry.states }));

/* ------------------------------------------------------------------ the sets, from the code */

/** Props that place or style a box and say nothing of what it shows. */
const LAYOUT_PROP = /^(?:children|className|style|id|as|asChild|ref|key|gap|padding\w*|margin\w*|width|height|minWidth|minHeight|maxWidth|maxHeight|flex\w*|align\w*|justify\w*|direction|wrap|overflow\w*|position|top|left|right|bottom|zIndex|display|grid\w*|area|order|isCollapsed|collapsed|sticky|scroll\w*|animate|initial|exit|transition|variants|layout|delay|duration)$/;
/**
 * Why a part is a wrapper left off the sheets, or null: it takes nothing but what it holds and where it sits (`LAYOUT_PROP`), its
 * code writes `{children}`, and it paints nothing of its own (no border, fill, shadow or words). Its look is its contents', seen on
 * its screens.
 */
export function wrapperOf(read, definition) {
  if (!definition || !/\{\s*(?:props\.)?children\s*\}/.test(definition)) return null;
  if ((read?.props ?? []).some((one) => !LAYOUT_PROP.test(one.name))) return null;
  if (/\b(?:border\w*|background\w*|bg|shadow\w*|boxShadow|outline)\s*[=:]/.test(definition) || /\bt\(|>\s*[A-Za-z][^<{}]*</.test(definition)) return null;
  return "a wrapper: it lays out only what it is handed and paints nothing itself, so it is seen in place on its screens, never alone";
}

/** The width a wide part with no width of its own is drawn at: a page's content column. */
export const WIDE_PART = 720;

/**
 * A caller that draws `part` with the app's own data and needs nothing itself: a component of a file that imports the part's file,
 * writes the part, and whose own props are all optional, outside the routes and the server. `{ file, part,
 * exported, importPath }`, or null when none does.
 */
export function callerOf(index, { file, part, readFile, isRoute = () => false, exportKind, fileFrom }) {
  for (const from of [...(index.components?.[file]?.importedBy ?? [])].sort()) {
    if (isRoute(from) || TEST_FILE.test(from)) continue;
    const text = readFile(from);
    if (!text || SERVER_ONLY.test(text) || !new RegExp(`<${part}[\\s/>]`).test(text)) continue;
    for (const name of index.components?.[from]?.exports ?? []) {
      if (!/^[A-Z]/.test(name) || name === part) continue;
      const read = propsOf(text, name, from);
      if (!read || read.props.some((one) => !one.optional)) continue;
      const exported = exportKind(text, name, from);
      if (exported) return { file: from, part: name, exported, importPath: fileFrom(from) };
    }
  }
  return null;
}

/** Groups the code's parts sit in beside the jobs' (`JOBS` in system-generate.mjs), by a word of the part's name, in this order. */
const NAME_GROUPS = [
  [/(?:Select|Selector|Picker|ComboBox|Combobox|Dropdown)(?:Item|Option)?$/, "Selects"],
  [/(?:Chart|Map|Sparkline|Legend|Graph|Funnel)$/, "Charts"],
  [/(?:Nav|NavMenu|Breadcrumbs?|Pager|Pagination|Link)$/, "Navigation"],
  [/(?:Form)$/, "Forms"],
  [/Filter/, "Filters"],
  [/(?:Setting|Settings|Preference|Preferences)$/, "Forms"],
  [/(?:Page|Body|Header|Footer|Section|SectionHeader|Area|ScrollArea|Layout|Container|Stack|Divider|Spacer|Sidebar|Toolbar)$/, "Layout"],
  [/(?:Data|Traffic|Stats|Stat|Summary|Overview|Report|Timeline)$/, "Data display"],
  [/(?:Table|Grid|List|Row)$/, "Tables"],
  [/(?:Card|Metric|MetricsBar|Stat|Panel|Tile)$/, "Cards"],
  [/(?:Label|Text|Heading|Title|Display|Distance|Avatar|Favicon|Empty|Placeholder|Loading|LoadingPanel|Error|ErrorMessage|Message|Notice|Badge|Icon)$/, "Content and status"],
];
/** The group a folder's name says its parts belong to, when the part's own name says nothing. */
const FOLDER_GROUPS = [
  [/^(?:inputs?|controls?|fields?)$/, "Inputs"],
  [/^(?:forms?)$/, "Forms"],
  [/^(?:charts?|graphs?)$/, "Charts"],
  [/^(?:tables?|lists?)$/, "Tables"],
  [/^(?:nav|navigation|menus?)$/, "Navigation"],
  [/^(?:modals?|dialogs?|sheets?|overlays?)$/, "Dialogs and sheets"],
  [/^(?:metrics?|data|stats|analytics|property-data)$/, "Data display"],
  [/^(?:layouts?|common|shared|ui|primitives)$/, "Layout"],
];
/**
 * The group a part of the code sits in, by its role: its job's group, else what its name says, else what its folder says, else
 * Content and status. Never "Other": a design system has no section of leftovers.
 */
export function codeGroup(part, job, jobs, file = "") {
  if (job && jobs[job]) return jobs[job];
  const named = NAME_GROUPS.find(([test]) => test.test(part))?.[1];
  if (named) return named;
  const folders = String(file).split("/").slice(0, -1).reverse();
  for (const folder of folders) {
    const found = FOLDER_GROUPS.find(([test]) => test.test(folder.toLowerCase()))?.[1];
    if (found) return found;
  }
  return "Content and status";
}

/**
 * What a part does, from what its code draws at its root, in plain words, when that is not what its name says: a "button" whose
 * root opens a menu opens a menu. Null when its root says nothing more.
 */
export function doesOf(root) {
  const tag = String(root ?? "").split(".").pop();
  if (/^(?:MenuTrigger|DropdownMenu|DropdownMenuTrigger|Menu)$/.test(tag)) return "opens a menu";
  if (/^(?:DialogTrigger|Dialog|Modal|ModalTrigger|Sheet|Drawer)$/.test(tag)) return "opens a dialog";
  if (/^(?:PopoverTrigger|Popover)$/.test(tag)) return "opens a popover";
  if (/^(?:TooltipTrigger|Tooltip)$/.test(tag)) return "shows a tooltip";
  if (/^(?:a|Link|NextLink)$/.test(tag)) return "goes to a page";
  return null;
}

/** The job a part's name or folder gives it in a form: a field when it is an input, a select when it chooses. */
const READ_JOB = (part) => (/Select$|Picker$|ComboBox$|Combobox$/.test(part) ? "select" : /(?:Input|Field|SearchField)$/.test(part) ? "text field" : null);

/**
 * The Design System's sets from the code (`setsFor`'s shape, so the specimen file, the plan and the capture read them as they
 * always did): one per part of `codeInventory`, its rows and columns from its sample (`sampleOf`, kept in project/samples.json),
 * its screens and real-use pictures from what the screens draw (`uses`, drawnUses in system-generate.mjs); one Icons set with a
 * row per picture component; and one Design tokens set (`tokens`, `designTokens`) when the app's stylesheets define any.
 *
 * Returns `{ sets, inventory, samples, left, counts }`. `helpers` carries system-generate's readers: `jobOf(index, file, part)`,
 * `variantsOf(use, file, part, job)` (its partVariants, for the screens' real content and the picture to cut), `iconFrom(name)`,
 * `fileFrom(file)`, `exportKind(text, part, file)`, `jobs` (the job to group table), `label(use, part, job)`.
 */
export function codeSets(index, { readFile, uses, isRoute, leftOut = () => false, kept = { parts: {} }, tokens = null, helpers, limit = null, urlPool = {} }) {
  const inventory = codeInventory(index, { readFile, isRoute, leftOut });
  /* What the screens handed a prop wins; the ids in the screens' own addresses fill the rest (a `websiteId` of a real website). */
  const pool = { ...urlPool, ...handedPool(uses) };
  const fresh = {};
  const sets = [];
  const left = inventory.filter((one) => one.kind === "left").map(({ file, part, why }) => ({ file, part, why }));
  const ids = new Set(["design-tokens", "icons"]);
  const idFor = (name) => {
    let id = slug(name);
    for (let n = 2; ids.has(id); n += 1) id = `${slug(name)}-${n}`;
    ids.add(id);
    return id;
  };
  /* The shared folders first, then the parts the app's areas share: a timing of the first few reads the product's own kit. */
  let parts = inventory.filter((one) => one.kind === "part").sort((a, b) => Number(ROUTE_FOLDER.test(a.file)) - Number(ROUTE_FOLDER.test(b.file)));
  if (limit) parts = parts.slice(0, limit);
  for (const { file, part } of parts) {
    const text = readFile(file);
    const exported = helpers.exportKind(text, part, file);
    if (!exported) {
      left.push({ file, part, why: "its file does not export it, so nothing outside the file can draw it" });
      continue;
    }
    const read = propsOf(text, part, file) ?? { props: [], inherits: [], rest: false };
    /* The types its props name are looked up in its own file and the files it imports. */
    const types = `${text}\n${importedText(file, text, readFile)}`;
    /* Data props it takes from a type it extends and hands on (`...props`) are drawn too. */
    if (read.rest) for (const name of read.inherits ?? []) {
      const fields = declared(String(name).split("<")[0].trim(), types)?.fields ?? [];
      for (const field of fields)
        if (!field.index && !read.props.some((one) => one.name === field.name) && dataFromType(field.type, types))
          read.props.push({ name: field.name, optional: field.optional, kind: elementOf(field.type) !== null ? "list" : "object", type: plainType(field.type) });
    }
    /* A wrapper draws only what it is handed: on its own it showed sample words in an empty box. Left out, with the reason. */
    const wrapperWhy = wrapperOf(read, helpers.definitionOf?.(file, part) ?? null);
    if (wrapperWhy) {
      left.push({ file, part, why: wrapperWhy });
      continue;
    }
    const use = uses.get(`${file}#${part}`) ?? null;
    const job = READ_JOB(part) ?? helpers.jobOf(file, part) ?? null;
    /* The screens' real content, and the picture a cell falls back to: the part as its screens draw it most. */
    const real = use ? helpers.variantsOf(use, file, part, job ?? "button") : [];
    const top = real[0] ?? null;
    const recorded = top?.recorded ? { p: top.props, c: top.children } : null;
    /* A recorded value that names a component (an icon handed as a prop) is kept only when its import is found. */
    if (recorded) {
      for (const [name, value] of Object.entries(recorded.p ?? {})) if (value?.$c && !helpers.iconFrom(value.$c)) delete recorded.p[name];
      recorded.c = (recorded.c ?? []).filter((item) => typeof item === "string" || (item?.i && helpers.iconFrom(item.i)));
    }
    const propsText = JSON.stringify(read);
    const key = `${file}#${part}`;
    fresh[key] = sampleOf({ part, job, read, recorded, pool, propsText, types });
    const sample = kept.parts?.[key] && (kept.parts[key].by !== BY_GENERATOR || kept.parts[key].props === fresh[key].props) ? kept.parts[key] : fresh[key];
    const emptyWhy = noDataWhy({ text, sample, read, types });
    if (emptyWhy) {
      left.push({ file, part, why: emptyWhy });
      continue;
    }
    const id = idFor(part);
    const screens = use ? [...use.screens].sort() : [];
    const root = (() => {
      try {
        return helpers.rootOf(file, part);
      } catch {
        return null;
      }
    })();
    const icons = {};
    const variants = (sample.variants ?? []).map((row, at) => {
      for (const value of Object.values(row.props ?? {})) if (value?.$c && helpers.iconFrom(value.$c)) icons[value.$c] = helpers.iconFrom(value.$c);
      for (const item of row.children ?? []) if (item?.i && helpers.iconFrom(item.i)) icons[item.i] = helpers.iconFrom(item.i);
      return {
        id: row.id,
        label: row.label,
        look: {},
        screens: at === 0 ? screens : [],
        props: row.props ?? {},
        children: row.children ?? [],
        size: top?.size ?? null,
        from: top?.from ?? null,
        recorded: true,
        replay: true,
      };
    });
    /* What it opens, read from all it draws when its root only wraps it (a tooltip around a menu's trigger). */
    const opens = /<(?:MenuTrigger|DropdownMenuTrigger)\b/.test(text) ? "opens a menu" : /<(?:DialogTrigger|ModalTrigger)\b/.test(text) ? "opens a dialog" : null;
    const rooted = doesOf(root);
    const does = rooted && rooted !== "shows a tooltip" ? rooted : (opens ?? rooted);
    const overlay = ["dialog", "sheet"].includes(job ?? "") && /(?:Modal|Dialog|Sheet|Drawer)$/.test(part) ? { shoot: "[role=dialog]" } : null;
    /* A part drawn from a live query, or that needs a record no sample can give, is drawn as a caller draws it with the app's own
       data (`callerOf`): one row, said in the sheet's note. */
    const live = read.props.some((one) => one.kind === "object" && String(one.type ?? "").split("<")[0] === "UseQueryResult") || (sample.needs?.length ?? 0) > 0;
    const via = live ? callerOf(index, { file, part, readFile, isRoute, exportKind: helpers.exportKind, fileFrom: helpers.fileFrom }) : null;
    if (via) {
      variants.splice(0, variants.length, { ...variants[0], id: "default", label: "Default", props: {}, children: [], via });
    }
    /* A part that returns several siblings (a fragment) is laid out as they are on a page, one under the other, at a page's width:
       in a cell's row they sat side by side and ran into each other. */
    const fragment = /return\s*\(?\s*<(?:>|Fragment\b|React\.Fragment\b)/.test(text);
    /* A wide part with no width of its own (a table, a chart, a form) is drawn at a page column's width, not squeezed to its words. */
    const wide = ["Tables", "Charts", "Forms", "Filters", "Data display"].includes(codeGroup(part, job, helpers.jobs, file)) && ![...POINTED_JOBS, "pill or badge"].includes(job ?? "") && !/(?:Button|Link)$/.test(part);
    if (wide) for (const one of variants) if (!one.size) one.size = { w: WIDE_PART, h: null };
    /* Several siblings are drawn in a column that fills the cell's width, one under the other. */
    const column = fragment;
    sets.push({
      id,
      name: helpers.label(use, part, job),
      group: codeGroup(part, job, helpers.jobs, file),
      source: file,
      part,
      exported,
      importPath: helpers.fileFrom(file),
      job,
      screens: screens.length,
      columns: sample.columns ?? ["default"],
      busy: null,
      stateProps: via ? {} : (sample.states ?? {}),
      variants,
      icons,
      code: true,
      /* What it is drawn with and how it is laid out: a change to either photographs it again. */
      drawn: hash(`${via ? `via ${via.file}#${via.part}` : drawnWith(sample)}\n${column ? "column" : ""}${wide ? ` ${WIDE_PART}` : ""}`),
      ...(via ? { columns: ["default"], vias: [via], codeNote: `Drawn as ${words(via.part)} draws it, with the app's own data.` } : {}),
      ...(column ? { column: true } : {}),
      ...(does ? { does } : {}),
      ...(root ? { root } : {}),
      ...(overlay ? { overlay } : {}),
      /* Drawn through a caller, it needs nothing the sheet must name. */
      ...(sample.needs?.length && !via ? { needs: sample.needs } : {}),
      ...(sample.more ? { more: sample.more } : {}),
      ...(read.inherits?.length ? { inherits: read.inherits } : {}),
    });
  }
  /* The picture components, one sheet: a row each. */
  const icons = limit ? [] : inventory.filter((one) => one.kind === "icon");
  const drawable = icons.filter((one) => helpers.exportKind(readFile(one.file), one.part, one.file));
  if (drawable.length > 0) {
    /* Named as a person says them: "Add User", never the code's prefix for its picture components ("SvgAddUser"). */
    const plain = (part) => part.replace(/^(?:Svg|Icon|Ico)(?=[A-Z0-9])/, "");
    const rows = drawable.map((one) => ({ id: slug(plain(one.part)), label: capital(words(plain(one.part))), part: one.part, file: one.file, exported: helpers.exportKind(readFile(one.file), one.part, one.file) }));
    const seen = new Set();
    for (const row of rows) {
      let id = row.id;
      for (let n = 2; seen.has(id); n += 1) id = `${row.id}-${n}`;
      seen.add(id);
      row.id = id;
    }
    sets.push({
      id: "icons",
      name: "Icons and logos",
      group: "Icons",
      source: drawable[0].file.split("/").slice(0, -1).join("/") || drawable[0].file,
      part: null,
      exported: "named",
      importPath: null,
      job: null,
      screens: 0,
      columns: ["default"],
      busy: null,
      stateProps: {},
      pictures: rows.map((row) => ({ ...row, importPath: helpers.fileFrom(row.file) })),
      variants: rows.map((row) => ({ id: row.id, label: row.label, look: {}, screens: [], props: {}, children: [], size: null, from: null, recorded: true, replay: true })),
      icons: {},
      code: true,
      drawn: hash(rows.map((row) => `${row.file}#${row.part} ${row.label}`).join("\n")),
    });
  }
  /* The design code as data, one set per kind of token (`kind: "tokens"`), as every platform writes it: the page draws Foundations
     from each row's name, value and note (swatches, a type ramp, scales), so nothing is photographed for them. */
  if (tokens && !limit) for (const set of tokenSets(tokens)) sets.push(set);
  const counts = {
    found: inventory.length,
    parts: inventory.filter((one) => one.kind === "part").length,
    icons: icons.length,
    left: left.length,
  };
  return { sets, inventory, fresh, left, counts };
}

/* ------------------------------------------------------------------ one item built twice */

/** Two looks as the screens measured them (`elementLook`), alike when all but the inner text's weight agree. */
const LOOK_FIELDS = 7;
export const sameLook = (a, b) => Boolean(a && b) && String(a).split("|").slice(0, LOOK_FIELDS).join("|") === String(b).split("|").slice(0, LOOK_FIELDS).join("|");

/**
 * Parts of the code that draw one item twice: on two or more screens, an instance of each lines up with one of the other in one
 * column (the same left edge and width), one under the other, with one look, both something a person presses (a recorded role),
 * and the same component writes both (the site navigation's own file). `parts` are `[{ id, component, source, name }]`, `shots`
 * as `shotsOf` gives them. Returns `[{ ids: [a, b], screens, where, as }]`, `where` the component that writes both, `as` what
 * the item is when its writer says so ("Navigation item").
 */
export function sameItems(parts, shots) {
  const pairs = new Map();
  for (const shot of shots) {
    if (!shot.drew) continue;
    const instances = [];
    for (const part of parts) {
      const record = shot.drew[part.component];
      if (!record || (record.file && record.file !== part.source) || !(record.roles ?? []).length) continue;
      for (const one of record.v ?? []) if (one?.b && record.looks?.[one.l]) instances.push({ part, box: one.b, look: record.looks[one.l], by: record.by ?? [] });
    }
    for (let i = 0; i < instances.length; i += 1)
      for (let j = i + 1; j < instances.length; j += 1) {
        const a = instances[i];
        const b = instances[j];
        if (a.part.id === b.part.id || a.box.w < 80) continue;
        const column = Math.abs(a.box.x - b.box.x) <= 2 && Math.abs(a.box.w - b.box.w) <= 2;
        const apart = a.box.y + a.box.h <= b.box.y + 1 || b.box.y + b.box.h <= a.box.y + 1;
        const writer = a.by.find((name) => b.by.includes(name));
        if (!column || !apart || !writer || !sameLook(a.look, b.look)) continue;
        const ids = [a.part.id, b.part.id].sort();
        const key = ids.join("+");
        const pair = pairs.get(key) ?? pairs.set(key, { ids, screens: new Set(), where: new Map(), examples: [] }).get(key);
        /* A few screens where both sit, each with the two parts' own boxes, never the whole screen: the Cleanup crops them. */
        if (!pair.screens.has(`${shot.canvas}/${shot.screenId}`) && pair.examples.length < 3 && shot.file)
          pair.examples.push({ canvas: shot.canvas, screenId: shot.screenId, file: shot.file, boxes: [a, b].sort((x, y) => (x.part.id < y.part.id ? -1 : 1)).map((one) => ({ x: one.box.x, y: one.box.y, w: one.box.w, h: one.box.h })) });
        pair.screens.add(`${shot.canvas}/${shot.screenId}`);
        pair.where.set(writer, (pair.where.get(writer) ?? 0) + 1);
      }
  }
  return [...pairs.values()]
    .filter((pair) => pair.screens.size >= 2)
    .map((pair) => {
      const where = [...pair.where.entries()].sort((x, y) => y[1] - x[1])[0][0];
      return { ids: pair.ids, screens: pair.screens.size, where, as: /Nav|Sidebar|Menu|Header|TopBar/i.test(where) ? "Navigation item" : null, examples: pair.examples };
    })
    .sort((x, y) => y.screens - x.screens);
}

/** The group a part sits in when it draws an item of the site's navigation. */
export const NAVIGATION_GROUP = "Navigation";

/**
 * Why a part's name misleads, in plain words, or null: its name says one job and its code does another (a "button" that opens a
 * menu), or it draws an item its name does not say (a part drawn as the site navigation's item, named for its element). `nameJob`
 * is the job its name says (`jobOf`).
 */
export function misnamedOf(set, nameJob) {
  if (!set.part) return null;
  const name = set.name;
  if (nameJob === "button" && set.does === "opens a menu") return `${name} is called a button, and it opens a menu`;
  if (nameJob === "button" && set.does === "goes to a page") return `${name} is called a button, and it goes to a page`;
  const as = set.sameItem?.as;
  if (as && !/Nav|Item/i.test(set.part)) return `${name} draws a ${as.toLowerCase()}, the same one ${set.sameItem.name} draws, and its name does not say so`;
  return null;
}

/* ------------------------------------------------------------------ the route: everything at once, or the core first */

/** The groups a person reaches for first: what the core of a Design System is, photographed first when the whole takes long. */
export const CORE_GROUPS = ["Design tokens", "Buttons", "Fields", "Selects", "Toggles and tabs", "Cards", "Menus and tooltips", "Dialogs and sheets", "Navigation", "Badges"];
/** Seconds a part took to photograph on the Umami copy (28.5 s for its first 20 shared parts on four lanes), before a project's own. */
export const SECONDS_PER_PART = 1.43;
/** How long a whole first build may take before the core goes first and the rest after the link: about a couple of minutes. */
export const ALL_AT_ONCE_SECONDS = 150;

/**
 * How a whole Design System from the code is photographed, by measurement: `{ route, seconds, core, rest }`. `route` is "all"
 * when the parts fit in `ALL_AT_ONCE_SECONDS` at this project's measured time per part (`perPart`, the last build's, else
 * `SECONDS_PER_PART`), else "core first": the core sets (`CORE_GROUPS`) before the link, the rest after it, in the background.
 */
export function photographRoute(plan, perPart = null) {
  const sets = plan?.sets ?? [];
  const seconds = Math.round(sets.length * (perPart > 0 ? perPart : SECONDS_PER_PART));
  if (seconds <= ALL_AT_ONCE_SECONDS) return { route: "all", seconds, core: sets.map((one) => one.id), rest: [] };
  const core = sets.filter((one) => CORE_GROUPS.includes(one.group)).map((one) => one.id);
  return { route: "core first", seconds, core, rest: sets.map((one) => one.id).filter((id) => !core.includes(id)) };
}

/**
 * Ids the screens' own addresses carry, by the prop name a part takes them as: `/websites/<id>` is a `websiteId`, `/teams/<id>`
 * a `teamId`, the most common one of each. A part drawn alone with one shows a real record, never an error for an unknown id.
 */
export function addressPool(shots) {
  const counts = new Map();
  for (const shot of shots ?? []) {
    let pathname = "";
    try {
      pathname = new URL(String(shot.url ?? ""), "http://canvas.invalid").pathname;
    } catch {
      continue;
    }
    for (const m of pathname.matchAll(/\/([a-z][a-z-]*?)s\/([0-9a-f]{8}-[0-9a-f-]{27,}|\d+)(?=\/|$)/gi)) {
      const name = `${m[1].replace(/-([a-z])/g, (_, letter) => letter.toUpperCase())}Id`;
      const byName = counts.get(name) ?? counts.set(name, new Map()).get(name);
      byName.set(m[2], (byName.get(m[2]) ?? 0) + 1);
    }
  }
  return Object.fromEntries([...counts].map(([name, ids]) => [name, [...ids.entries()].sort((a, b) => b[1] - a[1])[0][0]]));
}

/* ------------------------------------------------------------------ the design code in the Cleanup */

const SOURCE_EXT = /\.(?:css|scss|tsx|ts|jsx|js)$/;
/** The project's own source files that can read a token or write a raw value: under src/ (or app/, components/), never packages or the canvas. */
export function projectSources(root) {
  const out = [];
  const walk = (dir, rel) => {
    let entries = [];
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const one of entries) {
      if (one.name.startsWith(".") || one.name === "node_modules" || one.name === "design-canvas") continue;
      const next = rel ? `${rel}/${one.name}` : one.name;
      if (one.isDirectory()) walk(path.join(dir, one.name), next);
      else if (SOURCE_EXT.test(one.name) && !TEST_FILE.test(next)) out.push(next);
    }
  };
  for (const top of ["src", "app", "components", "styles"]) if (existsSync(path.join(root, top))) walk(path.join(root, top), top);
  return out;
}

/** A color as six lowercase hex digits (`#fff` is `#ffffff`, `rgb(255 255 255)` too), or null for anything else. */
export function hexOf(value) {
  const text = String(value ?? "").trim().toLowerCase();
  /* A see-through color keeps its alpha as two more digits, so it never matches an opaque token. */
  let m = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/.exec(text);
  if (m) {
    const full = m[1].length <= 4 ? [...m[1]].map((c) => c + c).join("") : m[1];
    return `#${full.length === 8 && full.endsWith("ff") ? full.slice(0, 6) : full}`;
  }
  m = /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)(?:[\s,/]+([\d.]+%?))?/.exec(text);
  if (!m) return null;
  const alpha = m[4] === undefined ? 1 : m[4].endsWith("%") ? Number(m[4].slice(0, -1)) / 100 : Number(m[4]);
  const hex = [m[1], m[2], m[3]].map((n) => Number(n).toString(16).padStart(2, "0")).join("");
  return `#${hex}${alpha < 1 ? Math.round(alpha * 255).toString(16).padStart(2, "0") : ""}`;
}
const channels = (hex) => [1, 3, 5, 7].map((at) => (hex.length > at ? parseInt(hex.slice(at, at + 2), 16) : 255));

/**
 * What the Cleanup shows about the design code (`cleanup-token-fields.md`): the same value under two names, one token defined in
 * two places, tokens nothing reads, near-duplicate values, and raw colors components write instead of a token. Each finding is an
 * item `{ id, kind: "tokens", finding, title, suggestion, tokens: [{ name, value, kind, file, line }], uses, pictures, screens,
 * files }`. `tokens` from `designTokens` (with `defs`), `sources` the project's files (`projectSources`), `stylesheets` the root
 * stylesheets the tokens came from (their own `var()` reads count as uses).
 */
export function tokenFindings(tokens, { root, sources = [], stylesheets = [], readFile = (file) => readFileSync(path.join(root, file), "utf8") } = {}) {
  if (!tokens) return [];
  const rel = (file) => (path.isAbsolute(file) ? path.relative(root, file).split(path.sep).join("/") : file);
  const kindOf = (group) => ({ colors: "color", type: "type", spacing: "spacing", corners: "radius", shadows: "shadow", motion: "motion" })[group];
  const all = [];
  for (const group of ["colors", "type", "spacing", "corners", "shadows", "motion"])
    for (const one of tokens[group] ?? []) {
      const def = tokens.defs?.[one.name]?.[0];
      all.push({ name: one.name, value: one.value, kind: kindOf(group), file: def ? rel(def.file) : null, line: def?.line ?? null });
    }
  const items = [];
  const item = (finding, list, title, suggestion, uses = []) =>
    items.push({
      id: `tokens-${createHash("sha256").update([finding, ...list.map((one) => one.name).sort(), ...uses.map((one) => `${one.file}:${one.line}`)].join("\n")).digest("hex").slice(0, 10)}`,
      kind: "tokens",
      finding,
      title,
      suggestion,
      tokens: list,
      uses,
      pictures: [],
      screens: [],
      files: [...new Set([...list.map((one) => one.file), ...uses.map((one) => one.file)].filter(Boolean))],
    });
  const names = (list) => (list.length <= 3 ? list.map((one) => one.name).join(" and ").replace(/ and (?=[^ ]+ and )/, ", ") : `${list.slice(0, 2).map((one) => one.name).join(", ")} and ${list.length - 2} more`);
  /* Tokens defined in two places: one item per set of places, listing every such token and each definition. */
  const twice = new Map();
  for (const [name, defs] of Object.entries(tokens.defs ?? {})) {
    const files = new Set(defs.map((one) => one.file));
    const repeated = files.size > 1 || defs.some((one, at) => defs.findIndex((other) => other.file === one.file && other.value === one.value) !== at);
    if (!repeated || STOCK_PALETTE.test(name)) continue;
    const kind = all.find((one) => one.name === name)?.kind ?? "color";
    const where = [...files].map(rel).sort().join(" and ");
    twice.set(where, [...(twice.get(where) ?? []), ...defs.map((one) => ({ name, value: one.value, kind, file: rel(one.file), line: one.line }))]);
  }
  for (const [where, list] of twice) {
    const count = new Set(list.map((one) => one.name)).size;
    /* The places in words, never file names; a finding inside a dependency's own files only is not the project's to clean up. */
    const dependency = (file) => /(?:^|\/)node_modules\//.test(file);
    const places = where.split(" and ");
    if (places.every(dependency)) continue;
    const said = places.some(dependency) ? "in the UI kit and again in your app's styles" : "in your app's styles";
    item("defined-twice", list, count === 1 ? `${list[0].name} is defined ${list.length} times, ${said}` : `${count} tokens are each defined twice, ${said}`, "Keep one definition of each and remove the others");
  }
  /* The same value under two names (aliases written as var() are how a semantic token is meant to read, never this). */
  const plain = all.filter((one) => !ALIAS.test(one.value));
  const keyOf = (one) => (one.kind === "color" ? hexOf(one.value) : ["spacing", "radius"].includes(one.kind) ? (pixelsOf(one.value) === null ? null : `${one.kind}:${pixelsOf(one.value)}`) : null);
  const byValue = new Map();
  for (const one of plain) {
    const key = keyOf(one);
    if (key) byValue.set(key, [...(byValue.get(key) ?? []), one]);
  }
  for (const list of byValue.values())
    if (list.length > 1) item("same-value", list, `${names(list)} hold the same value, ${list[0].value}`, `Keep ${list[0].name}, and make the others read it`);
  /* Near-duplicate colors and lengths: a slip, or one value meant twice. */
  const colors = [...byValue.entries()].filter(([key]) => key.startsWith("#"));
  for (let i = 0; i < colors.length; i += 1)
    for (let j = i + 1; j < colors.length; j += 1) {
      const a = channels(colors[i][0]);
      const b = channels(colors[j][0]);
      const far = Math.max(...a.map((n, at) => Math.abs(n - b[at])));
      if (far > 0 && far <= 6) item("near-duplicate", [colors[i][1][0], colors[j][1][0]], `${colors[i][1][0].name} and ${colors[j][1][0].name} are almost the same color`, "Use one color for both");
    }
  /* Tokens nothing reads: no var(--name) in the project's files or the stylesheets that define the tokens. */
  let read = "";
  for (const file of [...sources, ...stylesheets.map(rel)]) {
    try {
      read += `\n${readFile(file)}`;
    } catch {
      /* A file that went away reads nothing. */
    }
  }
  const unused = all.filter((one) => !new RegExp(`var\\(\\s*${one.name.replace(/[-]/g, "\\-")}\\s*[,)]`).test(read) && !/--line-height$/.test(one.name));
  if (unused.length > 0) item("unused", unused, `${unused.length === 1 ? `${unused[0].name} is` : `${unused.length} tokens are`} not used anywhere`, unused.length === 1 ? "Remove it, or use it where its value is written by hand" : "Remove them, or use them where their values are written by hand");
  /* Raw colors written in components instead of a token. */
  const raw = new Map();
  for (const file of sources) {
    if (/(?:^|\/)(?:svgs?|icons?)\//i.test(file)) continue;
    let text = "";
    try {
      text = readFile(file);
    } catch {
      continue;
    }
    const lines = text.split("\n");
    lines.forEach((line, at) => {
      if (/^\s*(?:\/\/|\*|\/\*)/.test(line) || /--[a-zA-Z0-9-]+\s*:/.test(line)) return;
      for (const m of line.matchAll(/#[0-9a-fA-F]{3,8}\b|rgba?\([^)]*\)/g)) {
        const hex = hexOf(m[0]);
        if (!hex) continue;
        raw.set(hex, [...(raw.get(hex) ?? []), { file, line: at + 1, text: line.trim().slice(0, 120), value: m[0] }]);
      }
    });
  }
  /* A token's own value written by hand: one item per token. Values no token holds: one item for all of them. */
  const loose = [];
  for (const [hex, uses] of [...raw.entries()].sort((a, b) => b[1].length - a[1].length)) {
    const token = plain.find((one) => one.kind === "color" && hexOf(one.value) === hex);
    if (!token) {
      loose.push(...uses);
      continue;
    }
    const count = `${uses.length} place${uses.length === 1 ? "" : "s"}`;
    item("hard-coded", [token], `${uses[0].value} is written by hand in ${count}, and ${token.name} holds it`, `Use var(${token.name}) there`, uses.slice(0, 8));
  }
  if (loose.length > 0) {
    const values = new Set(loose.map((one) => hexOf(one.value))).size;
    item("hard-coded", [], `${values} color${values === 1 ? " is" : "s are"} written by hand in ${loose.length} place${loose.length === 1 ? "" : "s"}, and no token holds ${values === 1 ? "it" : "them"}`, "Make each a token, or use the nearest one", loose.slice(0, 12));
  }
  return items;
}


/** The Foundations groups the web's token rows become, in reading order, as the page names them (`SYSTEM_TOKEN_GROUPS`). */
const TOKEN_GROUPS = { "base-colors": "Colors", "semantic-colors": "Colors", "type-sizes": "Type", spacing: "Spacing", corners: "Corner radius", motion: "Motion" };

/**
 * The design code as token sets: one per kind and meaning (`tokenRows`), `kind: "tokens"`, its group one of the page's Foundations
 * groups, each token a row `{ id, label, value, note }`: `label` its name, `value` its CSS value as written (a semantic color reads
 * `var(--base)`, which the page shows as "= --base"), `note` its length in pixels or what it is. Font weights, families and
 * shadows have no Foundations sheet yet: they are named in the Type set's note.
 */
export function tokenSets(tokens) {
  const rows = tokenRows(tokens);
  const out = [];
  const skipped = [];
  for (const row of rows) {
    const group = TOKEN_GROUPS[row.id];
    if (!group) {
      skipped.push(`${row.label.toLowerCase()} (${row.tokens.length})`);
      continue;
    }
    const id = `tokens-${row.id}`;
    const note = (one) => (row.id === "type-sizes" && typeof one.px === "number" ? sizeLine(one) : typeof one.px === "number" ? `${one.px}px` : "");
    out.push({
      id,
      name: row.label,
      group,
      source: tokens.defs?.[row.tokens[0]?.name]?.[0]?.file ? "design code" : "design code",
      part: null,
      exported: null,
      importPath: null,
      job: null,
      kind: "tokens",
      screens: 0,
      columns: ["default"],
      busy: null,
      stateProps: {},
      tokenRows: row.tokens.map((one) => ({ id: slug(one.name), label: one.name, value: one.value, ...(note(one) ? { note: note(one) } : {}) })),
      /* One picture of the whole kind (the first row's cell): the page draws Foundations from the rows' data, and shows a set only
         when it has a picture. */
      tokenCell: { kind: row.kind, tokens: row.tokens },
      variants: row.tokens.map((one, at) => ({ id: slug(one.name), label: one.name, look: {}, screens: [], props: {}, children: [], size: null, from: null, recorded: true, replay: at === 0 })),
      icons: {},
      code: true,
      drawn: hash(JSON.stringify(row.tokens)),
    });
  }
  const colors = out.find((one) => one.id === "tokens-base-colors") ?? out.find((one) => one.group === "Colors");
  if (colors && tokens.stock) colors.codeNote = `The kit's stock palette adds ${tokens.stock} more colors, which are counted here and not drawn one by one.`;
  const type = out.find((one) => one.group === "Type");
  if (type && skipped.length > 0) type.codeNote = `Also in the design code: ${skipped.join(", ")}.`;
  return out;
}
