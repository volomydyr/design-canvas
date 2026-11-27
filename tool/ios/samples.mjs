/**
 * design-canvas: the iPhone Design System's sample content, written once and kept in the project
 * (`design-canvas/project/samples.swift`). Every part the app can draw alone has a block there: one function per variant, each
 * drawing the part with content a person would recognize, handed the cell's state (`s.disabled`, `s.busy`).
 *
 *   keepSamples({ root, canvasDir, catalog, index, enums })   the file brought up to date: a block written for each new part
 *                          (`draftBlock`), every block of a removed part dropped, every other block kept exactly as it is, so
 *                          a person or an agent who changed a sample keeps that change. Returns `{ text, changed, samples,
 *                          added, dropped, left }`, `samples` by set id: `{ variants: [{ variant, label, fn }], columns, text }`
 *   draftBlock(part, ctx)  a new part's block: its variants from its own code (each case of an enum it takes, with the values
 *                          a case carries; a Bool switch named is...), each call written from its previews' and call sites'
 *                          literal values, else from the parameter's type (a closure does nothing, a binding is constant, a
 *                          string is a literal the app passes for that label somewhere, else the label's words). A part the
 *                          draft cannot write is a `// left:` line with why, and is cut from a screen that draws it
 *   readSamples(text)      the blocks of a file
 *   breakBlocks(text, errors)  the blocks the compiler refused, each turned into a `// left:` line with its error and its
 *                          code kept as comments for whoever fixes it; `errors` are `{ line, message }` of samples.swift
 *   sampleColumns(part, block)  the states a part is drawn in: Default, Pressed (a part a person presses), Disabled (a
 *                          control, or a sample that reads `s.disabled`), Busy (a sample that reads `s.busy`), Dark, Large text
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { existsSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import path from "node:path";

import { codeOf } from "../lang/raw-controls.mjs";
import { isLiteral, splitTop, swiftString } from "../lang/swift.mjs";
import { enumFor } from "./catalog.mjs";

/** Where the samples are kept, under design-canvas/. */
export const SAMPLES_FILE = "project/samples.swift";
/** The most variants a part's block is drafted with. */
const MOST_VARIANTS = 8;
const PART_LINE = /^\s*\/\/ part: ([a-z0-9-]+) (\S+) (.+?)\s*$/;
const SAMPLE_LINE = /^\s*\/\/ sample: ([a-z0-9-]+)\/([a-z0-9-]+)(?: "((?:[^"\\]|\\.)*)")?\s*$/;
const LEFT_LINE = /^\s*\/\/ left: ([a-z0-9-]+) (.+?)\s*$/;
const FUNC_LINE = /^\s*(?:@MainActor\s+)?static\s+func\s+([A-Za-z_]\w*)\s*\(/;
const DISABLED = /^(?:is)?disabled$/i;
const ENABLED = /^(?:is)?enabled$/i;
const BUSY = /^(?:is)?(?:loading|busy|uploading|submitting|pending|saving|processing|sending)$/i;
/** Jobs a person can turn off: they get a Disabled column whether or not the part says so. */
const CONTROL_JOBS = new Set(["button", "text field", "select", "toggle", "tabs"]);
/** Labels too plain to borrow another part's value for. */
const GENERIC_LABELS = new Set(["text", "title", "subtitle", "description", "label", "message", "value", "content", "body", "detail", "details", "caption"]);
/** A sample's stand-in text by its parameter's name, when no caller in the app passes one. */
const WORDS = { title: "A short title", text: "Sample text", subtitle: "A short subtitle", description: "A short description of what this does", placeholder: "Search", label: "Label", name: "Name", message: "A short message", feature: "Reminders", featureName: "Reminders", condition: "Asthma", gender: "Female", markdown: "A short **note** with one bold word", customTitle: "Title", uploadDate: "Nov 18, 2026", date: "Nov 18, 2026" };

const words = (name) =>
  String(name)
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .trim()
    .toLowerCase();
const capital = (text) => (text ? `${text[0].toUpperCase()}${text.slice(1)}` : text);
const slug = (text) =>
  String(text)
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "") || "default";
const fnName = (set, variant) => `${set}_${variant}`.replace(/[^A-Za-z0-9]+(.)?/g, (_, c) => (c ? c.toUpperCase() : "")).replace(/^[0-9]/, "_$&");

/* ------------------------------------------------------------------ what the app hands its parts */

/** Words a written value may hold besides labels, members, types and literals. */
const OWN_WORDS = new Set(["true", "false", "nil", "in", "_", "let", "var", "if", "else", "return", "some", "any", "as", "is", "self", "Self", "try"]);

/** Whether a call's text names nothing of its caller's code (no local variable, no property): it can be written anywhere. */
export function selfContained(text) {
  const code = codeOf(text);
  for (const m of code.matchAll(/(?<![\w.$#@])([a-z_][\w]*)\b(\s*:)?/g)) {
    if (m[2]) continue;
    if (OWN_WORDS.has(m[1])) continue;
    return false;
  }
  return !/\$[a-z]/i.test(code);
}

/** A written value that names a static member or a type (`.white`, `DesignTokens.red600`, `Color.blue`): writable anywhere. */
const STATIC_REF = /^(?:\.[a-z_]\w*|[A-Z]\w*(?:\.[A-Za-z_]\w*)+)$/;

/** Every literal the app hands a label, by label, from every part's previews and call sites: the draft's first choice. */
export function literalTable(index) {
  const table = new Map();
  const add = (label, text) => {
    if (!label || !text) return;
    const list = table.get(label) ?? table.set(label, []).get(label);
    if (!list.includes(text)) list.push(text);
  };
  for (const entry of Object.values(index?.components ?? {}))
    for (const part of Object.values(entry?.swift?.parts ?? {}))
      for (const site of [...(part.previews ?? []), ...(part.sites ?? [])])
        for (const arg of site.args ?? []) if (arg.text && ((isLiteral(arg.value) && selfContained(arg.text)) || STATIC_REF.test(arg.text.trim()))) add(arg.label, arg.text.trim());
  return table;
}

/** The value a part's own previews and call sites hand a label, previews first. */
function ownLiteral(part, label) {
  for (const site of [...(part.previews ?? []), ...(part.sites ?? [])])
    for (const arg of site.args ?? []) if (arg.label === label && arg.text && ((isLiteral(arg.value) && selfContained(arg.text)) || STATIC_REF.test(arg.text.trim()))) return arg.text.trim();
  return null;
}

/** A closure that does nothing, taking as many values as its type says. */
function closureOf(type) {
  const head = /^\s*(?:@\w+\s+)*\(([^)]*)\)\s*(?:async\s+)?(?:throws\s+)?->/.exec(type);
  const count = head && head[1].trim() !== "" ? splitTop(head[1], 0, head[1].length).length : 0;
  return count === 0 ? "{}" : `{ ${Array(count).fill("_").join(", ")} in }`;
}

/** Whether a type is a closure, and whether it returns a view (a builder's content). */
const isClosure = (type) => /\)\s*(?:async\s+)?(?:throws\s+)?->/.test(type) && /^\s*(?:@\w+\s+)*\(/.test(type);
const viewClosure = (type) => isClosure(type) && /->\s*(?:some\s+View|AnyView|[A-Z]\w*)\s*$/.test(type) && !/->\s*(?:Void|Bool|String|Int|Double|CGFloat)\s*$/.test(type);

/**
 * A value for a parameter, as Swift text, or null when the draft cannot write one: the part's own literal, then any literal the
 * app hands that label, then the type's stand-in. `ctx` carries the enums, the literal table, and the types the app declares.
 */
export function valueFor(param, part, ctx, depth = 0) {
  const label = param.label ?? param.name;
  const type = String(param.type ?? "").trim();
  const own = label ? ownLiteral(part, label) : null;
  if (own && !/^\.constant\(/.test(own)) return own;
  return standIn(type, label, part, ctx, depth);
}

function standIn(type, label, part, ctx, depth) {
  const bare = type.replace(/^@\w+\s+/, "").trim();
  const binding = /^Binding<([\s\S]+)>$/.exec(bare);
  if (binding) {
    /* A field's text starts empty, so its placeholder shows. */
    if (binding[1].trim() === "String") return '.constant("")';
    const inner = standIn(binding[1].trim(), label, part, ctx, depth + 1);
    return inner === null ? null : `.constant(${inner})`;
  }
  if (isClosure(bare)) return viewClosure(bare) ? "{ DesignCanvasSampleContent() }" : closureOf(bare);
  if (/\?$/.test(bare) || /^Optional</.test(bare)) {
    const known = ctx.literals?.get(label)?.find((one) => one !== "nil");
    /* An optional's stand-in is nothing, unless the app hands that label something (an icon's name). */
    return known && /icon|image|symbol/i.test(label ?? "") ? known : "nil";
  }
  /* What another part is handed under a plain label (`text`, `title`) says nothing about this one: only a specific label's
     value (an icon's asset name, a condition) is taken from elsewhere. */
  const known = GENERIC_LABELS.has(label) ? undefined : ctx.literals?.get(label)?.[0];
  if (/^String$/.test(bare) && part.job === "button" && /^(?:text|title|label)$/.test(label ?? "")) return swiftString("Continue");
  if (/^String$/.test(bare)) return known ?? swiftString(WORDS[label] ?? capital(words(label ?? "text")));
  if (/^(?:Int|Int\d+|UInt)$/.test(bare)) return known ?? (/total|count|steps|max/i.test(label ?? "") ? "5" : /current|index|selected/i.test(label ?? "") ? "2" : "1");
  if (/^(?:Double|CGFloat|Float|TimeInterval)$/.test(bare)) return known ?? (/delay|duration/i.test(label ?? "") ? "0" : /size/i.test(label ?? "") ? "44" : /progress|fraction|value/i.test(label ?? "") ? "0.4" : "16");
  if (/^Bool$/.test(bare)) return "false";
  if (/^Color$/.test(bare)) return known ?? ".accentColor";
  if (/^Font$/.test(bare)) return known ?? ".body";
  if (/^Alignment$/.test(bare)) return ".center";
  if (/^HorizontalAlignment$/.test(bare)) return ".center";
  if (/^Image$/.test(bare)) return 'Image(systemName: "photo")';
  /* A file on the phone, written when the sample is drawn: a part that opens what a URL holds (a file preview) needs a real file,
     never an address on the web. */
  if (/^URL$/.test(bare)) return '{ () -> URL in let url = FileManager.default.temporaryDirectory.appendingPathComponent("Blood test results.txt"); try? Data("Blood test results\\nCholesterol: 182 mg/dL\\nGlucose: 94 mg/dL\\n".utf8).write(to: url); return url }()';
  if (/^Date$/.test(bare)) return "Date(timeIntervalSince1970: 1_795_000_000)";
  if (/^UUID$/.test(bare)) return 'UUID(uuidString: "00000000-0000-0000-0000-000000000001")!';
  if (/^Data$/.test(bare)) return "Data()";
  if (/^AnyView$/.test(bare)) return "AnyView(DesignCanvasSampleContent())";
  const array = /^\[([^:\]]+)\]$/.exec(bare);
  if (array) {
    if (/^String$/.test(array[1].trim())) return known && known.startsWith("[") ? known : `[${swiftString("Asthma")}, ${swiftString("Diabetes")}]`;
    const one = depth < 2 ? standIn(array[1].trim(), label, part, ctx, depth + 1) : null;
    return one === null ? "[]" : `[${one}, ${one}]`;
  }
  if (/^\[[^\]]+:[^\]]+\]$/.test(bare)) return "[:]";
  if (/^Set</.test(bare)) return "[]";
  const found = enumFor(bare, part.qualified ?? part.name, ctx.enums ?? {});
  if (found) {
    const plain = found.cases.find((one) => one.params.length === 0);
    if (plain) return `.${plain.name}`;
    const first = found.cases[0];
    const args = caseArgs(first, part, ctx, depth + 1);
    return args === null ? null : `.${first.name}(${args})`;
  }
  /* A type the app declares: its own sample member when it has one, else its memberwise initializer, two levels deep. */
  /* Nearest the part first: `CardContent` inside `OnboardingCard` is `OnboardingCard.CardContent`. */
  let named = bare;
  for (let scope = part.qualified ?? part.name; scope; scope = scope.includes(".") ? scope.slice(0, scope.lastIndexOf(".")) : null)
    if (ctx.types?.has(`${scope}.${bare}`)) {
      named = `${scope}.${bare}`;
      break;
    }
  const declared = ctx.types?.get(named);
  if (declared && depth < 3) {
    if (declared.sample) return `${named}.${declared.sample}`;
    if (declared.params) {
      const args = [];
      for (const one of declared.params) {
        if (one.default !== null && one.default !== undefined) continue;
        const value = standIn(String(one.type ?? ""), one.label ?? one.name, part, ctx, depth + 1);
        if (value === null) return null;
        args.push(one.label ? `${one.label}: ${value}` : value);
      }
      return `${named}(${args.join(", ")})`;
    }
  }
  return null;
}

/** The values one enum case carries, written for the call (`title: "Continue"`), its defaults left out; null when one cannot be. */
function caseArgs(one, part, ctx, depth) {
  const args = [];
  for (const param of one.params) {
    if (param.default !== null) continue;
    const value = standIn(param.type, param.label, part, ctx, depth);
    if (value === null) return null;
    args.push(param.label ? `${param.label}: ${value}` : value);
  }
  return args.join(", ");
}

/* ------------------------------------------------------------------ the variants */

/** A parameter's place in a cell: the state it carries (`s.disabled`), or null. */
function stateOf(param) {
  const name = param.label ?? param.name;
  if (!/^(?:Bool|Binding<Bool>)$/.test(String(param.type ?? "").trim())) return null;
  const bound = /^Binding/.test(param.type);
  if (DISABLED.test(name)) return bound ? ".constant(s.disabled)" : "s.disabled";
  if (ENABLED.test(name)) return bound ? ".constant(!s.disabled)" : "!s.disabled";
  if (BUSY.test(name)) return bound ? ".constant(s.busy)" : "s.busy";
  return null;
}

/**
 * The variants of a part, from its parameters: `[{ id, label, set: { [label]: text } }]`, one per enum case (with each nested
 * plain enum case the case carries) and per `is...` switch, at most `MOST_VARIANTS`.
 */
function variantsOf(part, params, ctx) {
  const keys = [];
  for (const param of params) {
    const name = param.label ?? param.name;
    if (stateOf(param)) continue;
    const found = enumFor(param.type, part.qualified ?? part.name, ctx.enums ?? {});
    if (found && found.cases.length >= 2) {
      const values = [];
      for (const one of found.cases) {
        if (one.params.length === 0) {
          values.push({ id: slug(one.name), label: capital(words(one.name)), text: `.${one.name}` });
          continue;
        }
        /* A case that carries a plain enum is one variant per value of it (`.stateful(state: .loading, ...)`). */
        const nested = one.params.find((p) => p.default === null && enumFor(p.type, found.qualified, ctx.enums ?? {})?.cases.every((c) => c.params.length === 0));
        const nestedCases = nested ? enumFor(nested.type, found.qualified, ctx.enums ?? {}).cases : [null];
        for (const inner of nestedCases) {
          const args = [];
          let ok = true;
          for (const p of one.params) {
            if (p.default !== null && p !== nested) continue;
            const value = p === nested ? `.${inner.name}` : standIn(p.type, p.label, part, ctx, 1);
            if (value === null) {
              ok = false;
              break;
            }
            args.push(p.label ? `${p.label}: ${value}` : value);
          }
          if (!ok) continue;
          values.push({ id: slug(inner ? `${one.name}-${inner.name}` : one.name), label: capital(words(inner ? `${one.name} ${inner.name}` : one.name)), text: `.${one.name}(${args.join(", ")})` });
        }
      }
      if (values.length > 0) keys.push({ name, values, from: "enum" });
      continue;
    }
    if (/^Bool$/.test(String(param.type ?? "").trim()) && /^is[A-Z]/.test(name))
      keys.push({ name, values: [null, { id: slug(name.slice(2)), label: capital(words(name.slice(2))), text: "true" }], from: "switch" });
  }
  let combos = [{ id: "default", label: "Default", set: {} }];
  for (const key of keys.slice(0, 2)) {
    const next = [];
    for (const combo of combos)
      for (const value of key.values) {
        if (value === null) {
          next.push(combo);
          continue;
        }
        const plain = combo.id === "default";
        next.push({ id: plain ? value.id : `${combo.id}-${value.id}`, label: plain ? value.label : `${combo.label}, ${value.label.toLowerCase()}`, set: { ...combo.set, [key.name]: value.text } });
      }
    combos = next;
  }
  /* An enum key leaves no plain default: every row is one of its cases. */
  if (keys[0]?.from === "enum") combos = combos.filter((one) => one.id !== "default");
  return combos.slice(0, MOST_VARIANTS);
}

/* ------------------------------------------------------------------ one part's block */

/** The arguments of a call, in the init's order: the variant's values, the state's, then what the draft writes; null when one cannot be. */
function argsFor(part, params, set, ctx, keys = new Set()) {
  const args = [];
  for (const param of params) {
    const label = param.label ?? param.name;
    /* A switch the variants turn on is off in every other variant. */
    let text = set[label] ?? stateOf(param) ?? (keys.has(label) ? "false" : null);
    if (text === null || text === undefined) {
      if (param.default !== null && param.default !== undefined) continue;
      text = valueFor(param, part, ctx);
    }
    if (text === null) return { why: `no sample value for ${label ?? "its first value"} (${param.type})` };
    args.push(param.label ? `${param.label}: ${text}` : text);
  }
  return { args };
}

/** The init a draft calls: the one whose every needed value it can write, fewest needed first. */
function chooseInit(part, ctx) {
  const lists = (part.params ?? [[]]).map((list) => list ?? []);
  const scored = lists
    .map((list) => ({ list, needed: list.filter((one) => one.default === null || one.default === undefined).length }))
    .sort((a, b) => a.needed - b.needed);
  for (const one of scored) if (argsFor(part, one.list, {}, ctx).args) return one.list;
  return scored[0]?.list ?? [];
}

/** The view a style or modifier dresses in its sample. */
function dressedBy(part, call, ctx = {}) {
  if (part.kind === "modifier") return `DesignCanvasSampleContent().modifier(${call})`;
  switch (part.style) {
    case "buttonStyle":
      /* The label as the app writes it where it applies the style: its text's font and color are set there. */
      return `Button(action: {}) { ${ctx.styleLabel?.(part) ?? 'Text("Continue")'} }.buttonStyle(${call})`;
    case "toggleStyle":
      return `Toggle("Notifications", isOn: .constant(true)).toggleStyle(${call})`;
    case "textFieldStyle":
      return `TextField("Search", text: .constant("")).textFieldStyle(${call})`;
    case "labelStyle":
      return `Label("Label", systemImage: "star").labelStyle(${call})`;
    case "progressViewStyle":
      return `ProgressView(value: 0.4).progressViewStyle(${call})`;
    case "menuStyle":
      return `Menu("Options") { Button("First") {} }.menuStyle(${call})`;
    default:
      return null;
  }
}

/**
 * A view handed the objects it reads from its environment (`@EnvironmentObject`), which SwiftUI otherwise stops the app for:
 * the type's shared instance when it has one, else a new one.
 */
function withEnvironment(view, part, ctx) {
  let out = view;
  for (const type of part.environment ?? []) {
    const known = ctx.types?.get(type);
    out = `${out}.environmentObject(${known?.shared ? `${type}.${known.shared}` : `${type}()`})`;
  }
  return out;
}

/**
 * A view modifier's block. One with no look of its own (it lays out, animates or handles a gesture) is listed, not drawn: a still
 * picture of it shows nothing. One with a look is drawn through the first part that applies it in the app (followed up through
 * private parts to one the specimen can reach), as that part's first sample, so it is seen on what the app puts it on.
 */
function modifierBlock(part, ctx, head, left) {
  if (part.group === "Layout modifiers") return left("it only lays out what it is given (padding, frames, stacks): listed, not drawn, since a picture of it shows nothing of its own");
  if (part.group === "Motion modifiers") return left("it only moves what it is given (an animation): listed, not drawn, since a still picture shows nothing of it");
  if (/Gesture/.test(part.name)) return left("it only handles a gesture: listed, not drawn, since a picture shows nothing of it");
  const caller = callerOf(part, ctx.catalog);
  if (!caller) return left("no part the specimen can draw applies it in the app, so there is nothing real to show it on: listed, not drawn");
  const drawn = draftBlock(caller, { ...ctx, catalog: null });
  if (drawn.variants.length === 0) return left(`it is drawn through ${caller.name}, which has no sample: listed, not drawn`);
  const first = drawn.variants[0];
  const lines = [
    head,
    `  // sample: ${part.id}/default ${swiftString(`On ${labelWords(caller.name)}`)}`,
    `  // drawn through ${caller.name} (${caller.file}), the first part that applies it in the app`,
    `  static func ${fnName(part.id, "default")}(_ s: DesignCanvasSampleState) -> AnyView {`,
    `    DesignCanvasSamples.${first.fn}(s)`,
    "  }",
  ];
  return { text: `${lines.join("\n")}\n`, variants: [{ variant: "default", label: `On ${labelWords(caller.name)}`, fn: fnName(part.id, "default") }], why: null };
}

const labelWords = (name) => (name.replace(/(?:View|Style|Modifier)$/, "") || name).replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase();

/** The first part that applies a modifier (its call sites first), followed up through private parts to one drawn alone. */
function callerOf(part, catalog) {
  if (!catalog) return null;
  const byName = new Map(catalog.parts.map((one) => [one.name, one]));
  const start = (part.sites ?? []).filter((one) => one.preview === null || one.preview === undefined).map((one) => byName.get(one.in)).filter(Boolean);
  const seen = new Set();
  let wave = start;
  for (let depth = 0; depth < 4 && wave.length > 0; depth += 1) {
    const found = wave.find((one) => one.alone && one.kind === "view");
    if (found) return found;
    const next = [];
    for (const one of wave) {
      if (seen.has(one.name)) continue;
      seen.add(one.name);
      for (const other of catalog.parts) if (other.draws?.includes(one.name) && !seen.has(other.name)) next.push(other);
    }
    wave = next;
  }
  return null;
}

/** The stand-ins a sample hands a part for the content it arranges (`standIn`). */
const STAND_IN_CONTENT = /DesignCanvasSampleContent\(\)/;
/**
 * True when a call's arguments hand it stand-in content and nothing of its own to show: every other value is a switch, a number,
 * an enum case or nil, with no words, image or other view. Such a container's picture is only grey boxes.
 */
export function placeholderOnly(args) {
  const values = args.map((one) => one.replace(/^\w+:\s*/, ""));
  if (!values.some((one) => STAND_IN_CONTENT.test(one))) return false;
  return values.filter((one) => !STAND_IN_CONTENT.test(one)).every((one) => !/["']|\b[A-Z]\w*\s*[({]/.test(one));
}

/** A call written from its name and arguments: a view's trailing builder closure as a labeled argument. */
const callOf = (name, args) => `${name}(${args.join(", ")})`;

/**
 * A new part's block (see the header): `{ text, variants, why }`, `why` set (and `variants` empty) when no sample could be
 * drafted. `part` is a catalog part (ios/catalog.mjs), `ctx` `{ enums, literals, types }`.
 */
export function draftBlock(part, ctx) {
  const head = `  // part: ${part.id} ${part.name} ${part.file}`;
  const left = (why) => ({ text: `${head}\n  // left: ${part.id} ${why}\n`, variants: [], why });
  if (!part.alone) return left(part.why ?? "it cannot be drawn alone");
  if (part.kind === "modifier") return modifierBlock(part, ctx, head, left);
  if (part.kind === "style" && !dressedBy(part, "X", ctx)) return left(`a ${part.style ?? "style"} the draft has no sample control for`);
  const params = chooseInit(part, ctx);
  const variants = variantsOf(part, params, ctx);
  const switchKeys = new Set(variants.flatMap((one) => Object.entries(one.set).filter(([, text]) => text === "true").map(([key]) => key)));
  /* A part with no variant and a preview that names nothing of its file is drawn as its preview draws it. */
  const preview = variants.length === 1 && variants[0].id === "default" ? (part.previews ?? []).find((one) => !one.unsure && one.text && one.trailing?.length === 0 && selfContained(one.text) && one.text.startsWith(`${part.name}(`)) : null;
  const written = [];
  let why = null;
  for (const variant of variants) {
    let body;
    if (preview) body = (ctx.callText?.(preview) ?? preview.text).replace(/\n\s*/g, " ");
    else {
      const got = argsFor(part, params, variant.set, ctx, switchKeys);
      if (!got.args) {
        why = got.why;
        continue;
      }
      if (placeholderOnly(got.args)) {
        why = "it only arranges content it is handed, and its sample would show stand-in boxes, never the app's own content: listed, not drawn";
        continue;
      }
      body = callOf(part.name, got.args);
    }
    const view = withEnvironment(part.kind === "view" ? body : dressedBy(part, body, ctx), part, ctx);
    written.push({ variant: variant.id, label: variant.label, fn: fnName(part.id, variant.id), view });
  }
  if (written.length === 0) return left(why ?? "no sample could be written for it");
  const lines = [head];
  for (const one of written) {
    lines.push(`  // sample: ${part.id}/${one.variant} ${swiftString(one.label)}`);
    lines.push(`  static func ${one.fn}(_ s: DesignCanvasSampleState) -> AnyView {`);
    lines.push(`    AnyView(${one.view})`);
    lines.push("  }");
  }
  return { text: `${lines.join("\n")}\n`, variants: written.map(({ variant, label, fn }) => ({ variant, label, fn })), why: null };
}

/* ------------------------------------------------------------------ the file */

const HEADER = [
  "// design-canvas: sample content for the Design System, one function per variant of each part the app draws alone.",
  "//",
  "// Written once by system-generate.mjs from each part's previews and call sites, then kept: change a sample here and every",
  "// later run keeps your change (a part removed from the app loses its block, a new part gets one). Each function draws the",
  "// part as a person would see it, handed the cell's state: `s.disabled` for the Disabled column, `s.busy` for Busy. A part",
  "// whose block says `// left:` is not drawn alone (the reason follows); write a function under it to draw it.",
  "//",
  "// Runs only when the canvas launched the app, never for a real user. Compiled in Debug builds only.",
  "//",
  "// DELETE WITH: the design-canvas/ folder.",
  "",
  "#if DEBUG",
  "import SwiftUI",
  "",
  "@MainActor",
  "extension DesignCanvasSamples {",
];
const FOOTER = ["}", "#endif", ""];

/** The blocks of a samples file: `Map(set id -> { name, file, text, variants: [{ variant, label, fn }], left })`, in file order. */
export function readSamples(text) {
  const blocks = new Map();
  if (!text) return blocks;
  const lines = String(text).split("\n");
  let current = null;
  let pending = null;
  const close = () => {
    if (current) current.text = `${current.lines.join("\n")}\n`;
  };
  for (const line of lines) {
    const part = PART_LINE.exec(line);
    if (part) {
      close();
      current = { id: part[1], name: part[2], file: part[3], lines: [line], variants: [], left: null };
      blocks.set(part[1], current);
      continue;
    }
    if (!current) continue;
    if (/^\}\s*$/.test(line) || /^#endif/.test(line)) {
      close();
      current = null;
      continue;
    }
    current.lines.push(line);
    const sample = SAMPLE_LINE.exec(line);
    if (sample && sample[1] === current.id) {
      pending = { variant: sample[2], label: sample[3] ? JSON.parse(`"${sample[3]}"`) : capital(words(sample[2])), fn: null };
      continue;
    }
    const leftLine = LEFT_LINE.exec(line);
    if (leftLine && leftLine[1] === current.id) current.left = leftLine[2];
    const fn = FUNC_LINE.exec(line);
    if (fn && pending) {
      pending.fn = fn[1];
      current.variants.push(pending);
      pending = null;
    }
  }
  close();
  for (const block of blocks.values()) delete block.lines;
  return blocks;
}

/** The columns a part is drawn in (see the header). */
export function sampleColumns(part, blockText = "") {
  const columns = ["default"];
  const layout = part.group === "Layout modifiers" || part.group === "Motion modifiers";
  if (part.pressable) columns.push("pressed");
  if (part.pressable || CONTROL_JOBS.has(part.job) || /\bs\.disabled\b/.test(blockText)) columns.push("disabled");
  if (/\bs\.busy\b/.test(blockText)) columns.push("busy");
  if (!layout) columns.push("dark", "large-text");
  return columns;
}

/** The file's text from its blocks, in catalog order. */
const fileText = (blocks) => [...HEADER, ...blocks.map((one) => one.replace(/\n+$/, "")), ...FOOTER].join("\n");

/**
 * The samples file brought up to date (see the header). Nothing is written here: the caller writes `text` when `changed`.
 */
export function keepSamples({ canvasDir, catalog, ctx, file = path.join(canvasDir, SAMPLES_FILE) }) {
  const before = existsSync(file) ? readFileSync(file, "utf8") : null;
  const kept = readSamples(before);
  const blocks = [];
  const samples = new Map();
  const added = [];
  const left = [];
  for (const part of catalog.parts) {
    const had = kept.get(part.id);
    let block;
    /* A kept block still drawn on stand-in content, where a fresh draft finds nothing of its own to show, is written again (a
       block someone gave real content keeps it): its picture would only be grey boxes. */
    const standIn = had && had.name === part.name && STAND_IN_CONTENT.test(had.text) ? draftBlock(part, ctx) : null;
    if (standIn && standIn.variants.length === 0) block = { id: part.id, text: standIn.text, variants: [], left: standIn.why };
    else if (had && had.name === part.name) block = had;
    else {
      const draft = draftBlock(part, ctx);
      block = { id: part.id, text: draft.text, variants: draft.variants, left: draft.why };
      added.push(part.id);
    }
    blocks.push(block.text);
    if (block.variants.length > 0) samples.set(part.id, { variants: block.variants, columns: sampleColumns(part, block.text), text: block.text });
    else left.push({ id: part.id, part: part.name, file: part.file, why: block.left ?? "its block has no sample" });
  }
  const dropped = [...kept.keys()].filter((id) => !catalog.parts.some((one) => one.id === id));
  const text = fileText(blocks);
  return { text, changed: text !== before, samples, added, dropped, left };
}

/**
 * The blocks the compiler refused, each made a `// left:` line with its first error and its code kept as comments, so the rest
 * still builds; `errors` are `{ line, message }` with 1-based lines of the samples file. Returns `{ text, broken: [set id] }`.
 */
export function breakBlocks(text, errors) {
  const lines = String(text).split("\n");
  const owner = [];
  let current = null;
  lines.forEach((line, at) => {
    const part = PART_LINE.exec(line);
    if (part) current = part[1];
    else if (/^\}\s*$/.test(line)) current = null;
    owner[at] = current;
  });
  const broken = new Map();
  for (const error of errors) {
    const id = owner[error.line - 1];
    if (id && !broken.has(id)) broken.set(id, error.message);
  }
  if (broken.size === 0) return { text, broken: [] };
  const out = [];
  lines.forEach((line, at) => {
    const id = owner[at];
    if (!id || !broken.has(id)) return out.push(line);
    if (PART_LINE.test(line)) {
      out.push(line);
      out.push(`  // left: ${id} its sample does not compile (${broken.get(id).replace(/\s+/g, " ").slice(0, 160)}): fix the code below and take the slashes off`);
      return;
    }
    if (LEFT_LINE.test(line)) return;
    out.push(line.trim() === "" ? line : `  //${line}`);
  });
  return { text: out.join("\n"), broken: [...broken.keys()] };
}

/* ------------------------------------------------------------------ the cells */

/** How a size token is drawn, from its name: a height upright, an icon or square size as a square, any other length across. */
export function sizeAxis(name) {
  if (/height/i.test(name)) return ".vertical";
  if (/icon|avatar|image|square|size$|Size$/i.test(name) && !/width/i.test(name)) return ".square";
  return ".horizontal";
}

/** The curve an Animation token's code names (`Animation.easeOut(duration: 0.5)` is ease out). */
const CURVE = /\b(easeInOut|easeIn|easeOut|linear|interactiveSpring|spring|bouncy|snappy|smooth)\b/;

/** A token's cell, as Swift, by its group (ios/catalog.mjs `swiftTokens`). */
export function tokenView(token) {
  const ref = token.ref;
  if (token.textColor) return `DesignCanvasToken.text(Text("The quick brown fox jumps")${ref})`;
  switch (token.group) {
    case "Colors":
      return `DesignCanvasToken.color(${ref})`;
    case "Type":
      return `DesignCanvasToken.font(${ref})`;
    case "Text styles":
      return `DesignCanvasToken.text(Text("The quick brown fox jumps")${ref})`;
    case "Spacing":
      return `DesignCanvasToken.dimension(CGFloat(${ref}), axis: .horizontal)`;
    case "Corner radius":
      return `DesignCanvasToken.radius(CGFloat(${ref}))`;
    case "Sizes":
      /* A size drawn as the dimension it is: a height upright, a width across, an icon or a square size as that square. */
      return `DesignCanvasToken.dimension(CGFloat(${ref}), axis: ${sizeAxis(token.name)})`;
    case "Motion": {
      const curve = CURVE.exec(String(token.value ?? ""));
      if (token.type === "Animation" || token.owner === "Animation" || curve) return `DesignCanvasToken.curve(${swiftString(curve?.[1] ?? "linear")})`;
      return `DesignCanvasToken.duration(Double(${ref}))`;
    }
    default:
      return null;
  }
}

/**
 * The specimen registry's cells for code sets (ios/catalog.mjs `codeSets`): `[{ set, variant, state, view }]`, a part's from its
 * sample function with the cell's state handed in, a token's from its group's drawing. A variant with no sample has no cell.
 */
export function codeCells(sets) {
  const cells = [];
  for (const set of sets) {
    for (const variant of set.variants) {
      if (!variant.replay) continue;
      for (const state of set.columns) {
        let view = null;
        if (set.kind === "tokens") view = variant.token ? tokenView(variant.token) : null;
        else if (variant.fn) view = `DesignCanvasSamples.${variant.fn}(DesignCanvasSampleState(disabled: ${state === "disabled"}, busy: ${state === "busy"}))`;
        /* A part that fills what holds it is drawn in the phone's size (`DesignCanvasPhoneSize` in the runtime). */
        if (view) cells.push({ set: set.id, variant: variant.id, state, view: set.screen && set.kind !== "tokens" ? `DesignCanvasPhoneSize { ${view} }` : view });
      }
    }
  }
  return cells;
}

/** The line that starts the samples inside the registry: project/samples.swift is compiled as part of it, never on its own. */
export const SAMPLES_MARK = "// design-canvas:samples: project/samples.swift follows, line for line";

/**
 * The registry with the project's samples after it: the app compiles the samples inside the registry file it already builds, so
 * the install adds no file to the app. A compiler error on line L past the mark is line L minus the mark's line of samples.swift.
 */
export function withSamples(registry, samples) {
  const head = String(registry).replace(/\n*$/, "\n");
  return samples ? `${head}${SAMPLES_MARK}\n${samples}` : head;
}

/**
 * After a failed build: the samples the compiler refused made `// left:` lines (`breakBlocks`) in project/samples.swift, the
 * registry's cells the compiler refused or that call a sample no longer there taken out, and the samples put in it again.
 * `errors` are the build's (`{ file, line, message }`, absolute paths). Returns `{ samples: [set id], cells: n }`, what was taken
 * out; nothing when no error is in the registry or the samples.
 */
export function healAfterBuild(canvasDir, errors, { registry = path.join(canvasDir, "generated", "ios", "CanvasSpecimens.swift") } = {}) {
  const out = { samples: [], cells: 0 };
  if (!existsSync(registry)) return out;
  const same = (a, b) => {
    try {
      return path.resolve(a) === path.resolve(b) || realpathSync(a) === realpathSync(b);
    } catch {
      return false;
    }
  };
  const lines = readFileSync(registry, "utf8").split("\n");
  const mark = lines.indexOf(SAMPLES_MARK);
  const head = mark === -1 ? lines : lines.slice(0, mark);
  const inRegistry = errors.filter((one) => one.file && same(one.file, registry));
  const samplesFile = path.join(canvasDir, SAMPLES_FILE);
  let samplesText = existsSync(samplesFile) ? readFileSync(samplesFile, "utf8") : "";
  const sampleErrors = inRegistry.filter((one) => mark !== -1 && one.line > mark + 1).map((one) => ({ ...one, line: one.line - (mark + 1) }));
  if (sampleErrors.length > 0) {
    const done = breakBlocks(samplesText, sampleErrors);
    if (done.broken.length > 0) {
      samplesText = done.text;
      writeFileSync(samplesFile, samplesText);
      out.samples = done.broken;
    }
  }
  const defined = new Set([...samplesText.matchAll(/^\s*(?:@MainActor\s+)?static\s+func\s+([A-Za-z_]\w*)\s*\(/gm)].map((m) => m[1]));
  const bad = new Set(inRegistry.filter((one) => mark === -1 || one.line <= mark).map((one) => one.line));
  const kept = head.filter((line, at) => {
    if (!/^\s*DesignCanvasCell\(/.test(line)) return true;
    const fn = /DesignCanvasSamples\.([A-Za-z_]\w*)\(/.exec(line)?.[1];
    const drop = bad.has(at + 1) || Boolean(fn && !defined.has(fn));
    if (drop) out.cells += 1;
    return !drop;
  });
  if (out.cells > 0 || out.samples.length > 0) writeFileSync(registry, withSamples(kept.join("\n"), samplesText));
  return out;
}
