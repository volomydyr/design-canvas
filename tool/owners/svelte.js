/**
 * design-canvas — the Svelte owner reader: who created each element on a page, from what a Svelte 5 development build keeps on
 * every element it creates, `__svelte_meta`: `loc.file`, the component file whose template wrote the element, and `parent`, the
 * dev stack at that moment (svelte internal/client/dev/elements.js, context.js). A stack entry of type "component" is one
 * component instance, recorded in the file whose template wrote its tag (`file`) under that tag (`componentTag`).
 *
 * Which entry is the instance of a file: every entry a file wrote sits inside that file's instance, the snippets it handed
 * other components included, so its instance is the nearest component entry beyond the last one written in that file. Tags are
 * not compared: a component imported under another name (`<PrimaryButton>`) or through a namespace (`<Ui.Link>`) is found the
 * same way. A component that renders itself is read as one instance.
 *
 * Runs in the page: the default export is sent into the page as its source text, so its body reads nothing from outside
 * itself and imports nothing. The answers are the ones tool/owners/react.js describes. Svelte keeps no props a page can read, so
 * `handed(node, el)` reads what the instance's root element `el` carries instead, as switches named in plain words (the variants
 * the Design System's cuts show): a modifier class beside its first one that a stylesheet styles together with it (`.btn.primary`
 * gives `primary`) or that extends it the BEM way (`btn--primary` gives `primary`), never a scoped-style hash (`svelte-1abc23`)
 * or a class no rule pairs with it (a utility class); and the states it shows (`pressed`, `selected`, `checked`, `disabled`). Its
 * words are its content.
 */
export default function svelteOwners({ project, builtName }) {
  const fileName = (file) => (typeof file === "string" ? (file.match(/([^/\\]+?)(?:\.svelte)?$/)?.[1] ?? null) : null);
  const pascal = (text) => text.replace(/(?:^|[-_])(\w)/g, (one) => one.toUpperCase()).replace(/[-_]/g, "");
  /* A component is named by its file; the project's spelling of it when the index spells it in pascal case. */
  const nameOf = (file) => {
    const base = fileName(file);
    if (!base) return null;
    return [base, pascal(base)].find((one) => project.has(builtName(one))) ?? base;
  };
  const recordOf = (el) => (el.__svelte_meta && el.__svelte_meta.loc ? el.__svelte_meta : null);
  /* One node per instance: a stack entry, or for the mounted root (which no entry records) one per file. */
  const nodes = new WeakMap();
  const roots = new Map();
  const nodeOf = (entry, file) => {
    if (!entry) {
      if (!roots.has(file)) roots.set(file, { file });
      return roots.get(file);
    }
    if (!nodes.has(entry)) nodes.set(entry, { file, entry });
    return nodes.get(entry);
  };
  const owners = (meta) => {
    const entries = [];
    for (let at = meta.parent, guard = 0; at && guard < 400; at = at.parent, guard += 1) if (at.type === "component") entries.push(at);
    const out = [];
    let file = meta.loc.file;
    let from = 0;
    for (let guard = 0; file && guard < 200; guard += 1) {
      let start = from;
      for (let at = from; at < entries.length; at += 1) if (entries[at].file === file) start = at + 1;
      const entry = entries[start] ?? null;
      const name = nameOf(file);
      out.push({ name, node: nodeOf(entry, file), own: Boolean(name && project.has(builtName(name))) });
      if (!entry) break;
      file = entry.file;
      from = start + 1;
    }
    return out;
  };
  const ids = new WeakMap();
  let next = 0;
  const idOf = (node) => {
    if (!ids.has(node)) ids.set(node, (next += 1));
    return ids.get(node);
  };
  const sourceOf = (node) => node.file ?? null;
  /* The classes styled together in one compound selector of the page's stylesheets (`.btn.primary:hover`), read once. */
  let paired = null;
  const pairedWith = (base) => {
    if (!paired) {
      paired = new Map();
      const walk = (rules, depth) => {
        for (const rule of rules ?? []) {
          if (rule.cssRules && !rule.selectorText && depth < 6) walk(rule.cssRules, depth + 1);
          for (const selector of String(rule.selectorText ?? "").split(","))
            for (const compound of selector.trim().split(/\s*[\s>+~]\s*/)) {
              const classes = [...compound.matchAll(/\.(-?[_a-zA-Z][\w-]*)/g)].map((one) => one[1]);
              for (const one of classes) for (const other of classes) if (other !== one) (paired.get(one) ?? paired.set(one, new Set()).get(one)).add(other);
            }
        }
      };
      for (const sheet of document.styleSheets ?? []) {
        try {
          walk(sheet.cssRules, 0);
        } catch {
          /* A stylesheet from another origin keeps its rules to itself. */
        }
      }
    }
    return paired.get(base) ?? new Set();
  };
  const HASHED = /^svelte-[a-z0-9]+$/i;
  /* A word a reviewer reads: letters and digits, words joined by one hyphen or underscore. */
  const WORD = /^[a-z][a-z0-9]*(?:[-_][a-z0-9]+)*$/i;
  const modifierOf = (base, cls) => {
    if (cls.startsWith(`${base}--`)) return cls.slice(base.length + 2);
    return pairedWith(base).has(cls) ? cls : null;
  };
  const handed = (node, el) => {
    if (!el || !el.classList || typeof el.getAttribute !== "function") return null;
    const [base, ...rest] = [...el.classList].filter((one) => !HASHED.test(one));
    const p = {};
    for (const cls of base ? rest : []) {
      const word = modifierOf(base, cls);
      if (word && WORD.test(word)) p[word] = true;
    }
    for (const [attribute, key] of [["aria-pressed", "pressed"], ["aria-selected", "selected"], ["aria-checked", "checked"]]) if (el.getAttribute(attribute) === "true") p[key] = true;
    if (el.disabled === true || el.getAttribute("aria-disabled") === "true") p.disabled = true;
    /* As laid out, so the words of two of its elements stay two words. */
    const words = String(el.innerText ?? el.textContent ?? "").replace(/\s+/g, " ").trim();
    return { p, c: words ? [words.slice(0, 80)] : [] };
  };
  return { recordOf, owners, idOf, sourceOf, handed };
}
