/**
 * design-canvas — the Angular owner reader: who created each element on a page. A development build publishes Angular's debug
 * calls on `window.ng`: `getOwningComponent(el)` is the component whose template wrote the element (projected content is its
 * author's), `getComponent(el)` the component an element hosts, `getHostElement(cmp)` its host, and `getDirectiveMetadata(cmp)`
 * its inputs. A host element is read as its own component's, the box that component draws; its owner is the component whose
 * template wrote the host.
 *
 * A production build publishes none of them. There the style encapsulation Angular applies by default still marks each
 * component's host `_nghost-<id>` and each element its template wrote `_ngcontent-<id>`, so an element's owner is the nearest
 * host above it carrying its id, named by the host's tag (`app-button`). Inputs cannot be read there, and a component whose
 * styles are not encapsulated leaves no marks: its elements read as inside the app with no owner.
 *
 * Runs in the page: the default export is sent into the page as its source text, so its body reads nothing from outside
 * itself and imports nothing. The answers are the ones tool/owners/react.js describes.
 */
export default function angularOwners({ project, builtName }) {
  const ng = typeof window !== "undefined" ? window.ng : null;
  const debug = Boolean(ng && typeof ng.getOwningComponent === "function" && typeof ng.getHostElement === "function");
  const safe = (read) => {
    try {
      return read() ?? null;
    } catch {
      return null;
    }
  };
  const own = (name) => Boolean(name && project.has(builtName(name)));
  /* A class keeps its name in a development build; one with static fields is emitted as `_Name`. Of the class's name, that
     name without the underscore and the host's tag, the one the project knows, else the class's, else the tag. */
  const nameOf = (cmp, host) => {
    const raw = cmp?.constructor?.name ?? "";
    const bare = raw.replace(/^_+/, "");
    const tag = host?.localName ?? null;
    const named = [raw, bare, tag].filter(Boolean);
    return named.find((one) => project.has(builtName(one))) ?? (bare.length > 2 ? bare : (tag ?? (bare || null)));
  };

  /* Production marks: the id after `_nghost-` on a host, after `_ngcontent-` on what a template wrote. */
  const markOf = (el, prefix) => {
    for (const attr of el.attributes ?? []) if (attr.name.startsWith(prefix)) return attr.name.slice(prefix.length);
    return null;
  };
  const authorHost = (el) => {
    const id = markOf(el, "_ngcontent-");
    return id ? (el.parentElement?.closest(`[${CSS.escape(`_nghost-${id}`)}]`) ?? null) : null;
  };

  const recordOf = (el) => {
    if (debug) return safe(() => ng.getComponent?.(el)) || safe(() => ng.getOwningComponent(el)) ? el : null;
    return el.closest?.("[ng-version]") ? el : null;
  };
  const owners = (el) => {
    const out = [];
    if (debug) {
      const seen = new Set();
      for (let cmp = safe(() => ng.getComponent?.(el)) ?? safe(() => ng.getOwningComponent(el)), guard = 0; cmp && !seen.has(cmp) && guard < 200; guard += 1) {
        seen.add(cmp);
        const host = safe(() => ng.getHostElement(cmp));
        const name = nameOf(cmp, host);
        out.push({ name, node: cmp, own: own(name) });
        cmp = host ? safe(() => ng.getOwningComponent(host)) : null;
      }
      return out;
    }
    for (let host = markOf(el, "_nghost-") !== null ? el : authorHost(el), guard = 0; host && guard < 200; host = authorHost(host), guard += 1) {
      const name = host.localName;
      out.push({ name, node: host, own: own(name) });
    }
    return out;
  };
  const ids = new WeakMap();
  let next = 0;
  const idOf = (node) => {
    if (!ids.has(node)) ids.set(node, (next += 1));
    return ids.get(node);
  };
  /* Angular keeps no source file on a component. */
  const sourceOf = () => null;

  /* What its template's caller bound, read off the instance by each input's property: plain values, a signal input's value, and a
     component class handed as an input by its name. A function is never called unless it is a signal (it may be a handler).
     Never accessibility words, ids or classes. */
  const SKIPPED_INPUT = /^(?:class|className|style|id|name|href|src|role|title|alt|tabindex|tabIndex)$|^(?:on[A-Z]|data-|aria-|attr\.)/;
  const isSignal = (value) => typeof value === "function" && Object.getOwnPropertySymbols(value).some((symbol) => symbol.description === "SIGNAL");
  const plain = (value) => {
    if (typeof value === "string") return value.length <= 60 ? value : null;
    if (typeof value === "number") return Number.isFinite(value) ? value : null;
    if (typeof value === "boolean") return value;
    if (Array.isArray(value) && value.length <= 4 && value.every((one) => ["string", "number", "boolean"].includes(typeof one) && String(one).length <= 30)) return value;
    return null;
  };
  const handed = (node) => {
    if (!debug || node instanceof Element) return null;
    const inputs = safe(() => ng.getDirectiveMetadata?.(node))?.inputs;
    if (!inputs || Object.keys(inputs).length === 0) return null;
    const p = {};
    for (const [input, property] of Object.entries(inputs)) {
      if (SKIPPED_INPUT.test(input)) continue;
      const key = typeof property === "string" ? property : Array.isArray(property) ? property[0] : input;
      let value = safe(() => node[key]);
      if (isSignal(value)) value = safe(() => value());
      if (typeof value === "function" && value.ɵcmp) {
        p[input] = { $c: value.name.replace(/^_+/, "") };
        continue;
      }
      const kept = plain(value);
      if (kept !== null) p[input] = kept;
    }
    return { p, c: [] };
  };
  return { recordOf, owners, idOf, sourceOf, handed };
}
