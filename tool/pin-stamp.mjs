/**
 * design-canvas — what one pinned state is made of.
 *
 * Every canvas of a project keeps its pins in one file (`design-canvas/project/states.ts`), each a function under its state id.
 * A frame pinned to `?canvas=<id>` runs that one function, plus the file's shared code it calls, so its stamp holds exactly that:
 * the key `design-canvas/project/states.ts#<id>`, hashed from the pin's own code and the file's top-level code it reaches, and
 * the project files those parts import (`pinImports`). A pin added or changed for another canvas, or a store only another pin
 * imports, leaves this frame's stamp as it was.
 *
 * The slice, read with the project's own `typescript`:
 *   - top-level statements that are not declarations (the file applying the pin when it loads) always count;
 *   - from there, every top-level name a counted part uses counts too, and every imported name it uses names a file;
 *   - inside an object, a function under a quoted key is a pin: it counts only when its key is this state's id.
 * No `typescript`, a file that does not parse, or a state id the file does not hold as a key: the whole file and its imports
 * count. The failure is always "recaptured something it did not need to", never "skipped something it should have".
 *
 * `capture.mjs` writes the key and `recapture.mjs` re-reads it through `sourceStamp`, so the two cannot disagree.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

import { IMPORT_RE } from "./closure.mjs";

export const PINS_FILE = "design-canvas/project/states.ts";
/**
 * The named states of a stack whose pin is the runtime, project-relative. Kept here, not in runtime-bundle.mjs (which re-exports
 * it), because runtime-bundle.mjs imports explore-map.mjs: the preflight rules reading it from there made explore-map.mjs import
 * itself while its own command was still running, and that command never finished.
 */
export const STATES_FILE = "design-canvas/project/states.js";
const KEY_MARK = "#";

/** The stamp key of one pinned state. */
export const pinKey = (stateId) => `${PINS_FILE}${KEY_MARK}${stateId}`;

/** The state a frame's address pins, or null. */
export function pinnedState(url) {
  const match = /[?&]canvas=([^&#]+)/.exec(url ?? "");
  return match ? decodeURIComponent(match[1]) : null;
}

const hash = (text) => createHash("sha256").update(text).digest("hex").slice(0, 16);

/** The mark on a line that exists only for the review (a pin reader, a review query): never product work. */
export const LOCAL_LINE = "design-canvas:local";
/* A block's edge as the overlay reads one (`lineKind` in overlay.mjs): a comment on a line of its own. */
const BLOCK_EDGE = /^\s*(?:\/\/|\/\*|\{\s*\/\*|#|<!--|\*)?\s*design-canvas:local\s+(begin|end)\s*(?:\*\/\s*\}?|-->)?\s*$/;

/**
 * A file's product code: its text without what exists only for the review, a line holding the mark and every line of a marked
 * `begin` ... `end` block (the overlay's two forms). A `begin` with no `end` leaves the rest of the file in, as the overlay hands git
 * the whole file then.
 */
export function productText(text) {
  const lines = text.split("\n");
  const local = new Array(lines.length).fill(false);
  for (let at = 0; at < lines.length; at += 1) {
    if (BLOCK_EDGE.exec(lines[at])?.[1] !== "begin") continue;
    let end = at + 1;
    while (end < lines.length && BLOCK_EDGE.exec(lines[end])?.[1] !== "end") end += 1;
    if (end >= lines.length) break;
    local.fill(true, at, end + 1);
    at = end;
  }
  return lines.filter((line, at) => !local[at] && !line.includes(LOCAL_LINE)).join("\n");
}

/** The hash a stamp records of a file's product code, so Changed Screens can tell product work from canvas plumbing. */
export const productStamp = (text) => hash(productText(text));

const typescriptOf = new Map();
function typescript(root) {
  if (!typescriptOf.has(root)) {
    let ts = null;
    try {
      ts = createRequire(path.join(root, "package.json"))("typescript");
    } catch {
      /* No typescript in the project: the whole file counts. */
    }
    typescriptOf.set(root, ts);
  }
  return typescriptOf.get(root);
}

/** Every import specifier the whole file names: the fallback when the slice cannot be read. */
const allSpecifiers = (text) => [...text.matchAll(IMPORT_RE)].map((match) => match[1] ?? match[2]).filter(Boolean);

/**
 * The slice of the pins file one state runs: `{ text, specifiers }`, or null when it cannot be read (no typescript, no such key).
 * Pure over the file's text, so a test can hold it without a project.
 */
export function pinSlice(ts, text, stateId) {
  if (!ts) return null;
  let source;
  try {
    source = ts.createSourceFile(PINS_FILE, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  } catch {
    return null;
  }
  const imported = new Map();
  const declared = new Map();
  const always = [];
  const nameOf = (node) => (node && (ts.isIdentifier(node) || ts.isStringLiteral(node)) ? node.text : null);
  for (const statement of source.statements) {
    if (ts.isImportDeclaration(statement)) {
      const spec = statement.moduleSpecifier.text;
      const clause = statement.importClause;
      if (!clause) continue;
      if (clause.name) imported.set(clause.name.text, spec);
      const bindings = clause.namedBindings;
      if (bindings && ts.isNamespaceImport(bindings)) imported.set(bindings.name.text, spec);
      if (bindings && ts.isNamedImports(bindings)) for (const one of bindings.elements) imported.set(one.name.text, spec);
      continue;
    }
    const names = [];
    if (ts.isVariableStatement(statement)) {
      for (const one of statement.declarationList.declarations) {
        const walkNames = (node) => {
          if (ts.isIdentifier(node)) names.push(node.text);
          else node.forEachChild?.((child) => (ts.isBindingElement(child) ? walkNames(child.name) : walkNames(child)));
        };
        walkNames(one.name);
      }
    } else if (
      (ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement) || ts.isEnumDeclaration(statement) ||
        ts.isInterfaceDeclaration(statement) || ts.isTypeAliasDeclaration(statement)) &&
      statement.name
    )
      names.push(statement.name.text);
    if (names.length === 0) always.push(statement);
    else for (const name of names) declared.set(name, statement);
  }

  /* A map of pins: an object holding a function under a quoted key, or an object spread into a map of pins (`...OTHER`, or
     `...otherStates()`, the object that function returns). Every quoted key in one is a pin, however its value is made (a
     function, or a call that returns one): only this state's own counts. */
  const spreadName = ({ expression }) =>
    ts.isIdentifier(expression) ? expression.text : ts.isCallExpression(expression) && ts.isIdentifier(expression.expression) ? expression.expression.text : null;
  const isFunction = (node) => ts.isMethodDeclaration(node) || (ts.isPropertyAssignment(node) && (ts.isArrowFunction(node.initializer) || ts.isFunctionExpression(node.initializer)));
  const objects = [];
  const collect = (node) => {
    if (ts.isObjectLiteralExpression(node)) objects.push(node);
    node.forEachChild(collect);
  };
  collect(source);
  const pinMaps = new Set(objects.filter((object) => object.properties.some((one) => one.name && ts.isStringLiteral(one.name) && isFunction(one))));
  const returnedBy = (fn) => {
    const out = [];
    const walk = (node) => {
      if (node !== fn && ts.isFunctionLike(node)) return;
      if (ts.isReturnStatement(node) && node.expression && ts.isObjectLiteralExpression(node.expression)) out.push(node.expression);
      node.forEachChild(walk);
    };
    walk(fn);
    return out;
  };
  const spreadInto = (object) =>
    object.properties.filter(ts.isSpreadAssignment).flatMap((spread) => {
      const name = spreadName(spread);
      const statement = name ? declared.get(name) : null;
      if (!statement) return [];
      if (ts.isFunctionDeclaration(statement)) return returnedBy(statement);
      if (ts.isVariableStatement(statement))
        return statement.declarationList.declarations.filter((one) => one.initializer && ts.isObjectLiteralExpression(one.initializer)).map((one) => one.initializer);
      return [];
    });
  for (let grew = true; grew; ) {
    grew = false;
    for (const object of [...pinMaps])
      for (const inner of spreadInto(object))
        if (!pinMaps.has(inner)) {
          pinMaps.add(inner);
          grew = true;
        }
  }
  /* A top-level part spread into a map of pins supplies pins, however it builds them (a loop with computed names included). */
  const pinSources = new Set(
    [...pinMaps].flatMap((object) => object.properties.filter(ts.isSpreadAssignment).map((spread) => declared.get(spreadName(spread) ?? "")).filter(Boolean)),
  );
  const isPinMap = (object) => pinMaps.has(object);
  const isPin = (node) =>
    (ts.isPropertyAssignment(node) || ts.isMethodDeclaration(node)) && nameOf(node.name) !== null && ts.isObjectLiteralExpression(node.parent) && isPinMap(node.parent);
  /* What each top-level part holds: whether it holds pins, whether one of them is this state, and the parts its maps of pins
     spread in. A part that holds pins, none of them this one and none spread in from a part that leads to it, is other states'
     code (a function building another canvas's pins, with its own helpers): it is left out whole. Pins calling each other's
     maps (`STATES["x"]()`) do not count as leading: only the spreads that build the map do. */
  const property = (node) => (ts.isPropertyAssignment(node) || ts.isMethodDeclaration(node)) && nameOf(node.name);
  const infoOf = new Map();
  for (const statement of new Set(declared.values())) {
    const info = { spreads: new Set(), holdsPins: false, holdsOurs: false };
    const walk = (node) => {
      if (ts.isTypeNode(node)) return;
      if (property(node) === stateId) info.holdsOurs = true;
      if (isPin(node)) {
        info.holdsPins = true;
        if (nameOf(node.name) !== stateId) return;
      }
      if (ts.isObjectLiteralExpression(node) && pinMaps.has(node))
        for (const spread of node.properties.filter(ts.isSpreadAssignment)) {
          const inner = declared.get(spreadName(spread) ?? "");
          if (inner) info.spreads.add(inner);
        }
      node.forEachChild(walk);
    };
    walk(statement);
    infoOf.set(statement, info);
  }
  const leads = new Set([...infoOf].filter(([, info]) => info.holdsOurs).map(([statement]) => statement));
  for (let grew = true; grew; ) {
    grew = false;
    for (const [statement, info] of infoOf)
      if (!leads.has(statement) && [...info.spreads].some((one) => leads.has(one))) {
        leads.add(statement);
        grew = true;
      }
  }
  const otherStates = (statement) => (infoOf.get(statement)?.holdsPins || pinSources.has(statement)) && !leads.has(statement);

  let found = false;
  /* Another state's pin: cut from the slice's text, so adding or editing it leaves this one's stamp as it was. */
  const skipped = [];
  const counted = new Set();
  const specifiers = new Set();
  const queue = [...always];
  const visit = (node) => {
    /* Types never run: a name used only as a type pulls in nothing. */
    if (ts.isTypeNode(node)) return;
    if (isPin(node) && nameOf(node.name) !== stateId) {
      /* From its full start, so the comment above the pin goes with it. */
      skipped.push([node.pos, node.end]);
      return;
    }
    if ((ts.isPropertyAssignment(node) || ts.isMethodDeclaration(node)) && nameOf(node.name) === stateId) found = true;
    if (ts.isIdentifier(node)) {
      const parent = node.parent;
      /* A property's own name (`a.name`, `{ name: … }`) is not a use of a top-level name. */
      const isPropertyName =
        (parent && ts.isPropertyAccessExpression(parent) && parent.name === node) ||
        (parent && (ts.isPropertyAssignment(parent) || ts.isMethodDeclaration(parent)) && parent.name === node);
      if (!isPropertyName) {
        if (imported.has(node.text)) specifiers.add(imported.get(node.text));
        const statement = declared.get(node.text);
        if (statement && !counted.has(statement) && !otherStates(statement)) {
          counted.add(statement);
          queue.push(statement);
        }
      }
    }
    node.forEachChild((child) => visit(child));
  };
  while (queue.length > 0) {
    const statement = queue.shift();
    counted.add(statement);
    visit(statement);
  }
  if (!found) return null;
  /* The counted statements in file order, so the slice reads the same whatever order they were reached in. */
  const cut = [...new Map(skipped.map((one) => [one.join(":"), one])).values()].sort((a, b) => a[0] - b[0]);
  const textOf = (statement) => {
    let text = "";
    let at = statement.getStart(source);
    for (const [start, end] of cut) {
      if (start < at || end > statement.end) continue;
      text += source.text.slice(at, start);
      at = end;
    }
    return text + source.text.slice(at, statement.end);
  };
  const parts = source.statements.filter((one) => counted.has(one) || always.includes(one)).map(textOf);
  return { text: parts.join("\n"), specifiers: [...specifiers].sort() };
}

const sliceCache = new Map();
/** The slice of the pins file in this project for one state, read once per file content: `{ hash, specifiers }`. */
function sliceOf(root, stateId) {
  const at = path.join(root, PINS_FILE);
  if (!existsSync(at)) return { hash: "missing", specifiers: [] };
  const text = readFileSync(at, "utf8");
  const key = `${root}\0${hash(text)}\0${stateId}`;
  if (!sliceCache.has(key)) {
    const slice = pinSlice(typescript(root), text, stateId);
    sliceCache.set(key, slice ? { hash: hash(slice.text), specifiers: slice.specifiers } : { hash: hash(text), specifiers: allSpecifiers(text) });
  }
  return sliceCache.get(key);
}

/** The hash a stamp records for one source: a plain file's content, or one pin's slice for a `states.ts#<id>` key. */
export function sourceStamp(root, rel) {
  const at = rel.indexOf(KEY_MARK);
  if (at > 0 && rel.slice(0, at) === PINS_FILE) return sliceOf(root, rel.slice(at + 1)).hash;
  const file = path.join(root, rel);
  return existsSync(file) ? hash(readFileSync(file)) : "missing";
}

/** The specifiers one pinned state's slice imports, for the import walk to follow from the pins file. */
export const pinImports = (root, stateId) => sliceOf(root, stateId).specifiers;
