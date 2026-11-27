/**
 * design-canvas — the Vue owner reader: who created each element on a page, from Vue's own record of it. Vue 3 keeps two fields
 * on every element it mounts in a development build (or with `__VUE_PROD_DEVTOOLS__`): `__vnode`, whose `ctx` is the component
 * whose render wrote the element, and `__vueParentComponent`, the component it is mounted in. They differ for slot content: a
 * button a screen hands a card is the screen's, as React's owner says, and `ctx` is read first for that reason. Vue 2 keeps only
 * the instance on each component's root element (`__vue__`), so there an element is the nearest such instance's.
 *
 * Runs in the page: the default export is sent into the page as its source text, so its body reads nothing from outside
 * itself and imports nothing. The answers are the ones tool/owners/react.js describes.
 *
 *   recordOf(el)    the component that wrote it (Vue 3), or `{ vm }` (Vue 2); null when Vue keeps nothing on it
 *   owners(record)  that component, the component that wrote it, and so on: [{ name, node, own }], nearest first
 *   idOf(node)      one id per instance
 *   sourceOf(node)  its `__file`, when the build keeps it
 *   handed(node)    what the caller passed: its props (`vnode.props`) and the words and components of its default slot
 */
export default function vueOwners({ project, builtName }) {
  /* Vue names a component from `name`, `__name` (script setup) or its file, in its own pascal case (formatComponentName). */
  const classify = (text) => text.replace(/(?:^|[-_])(\w)/g, (one) => one.toUpperCase()).replace(/[-_]/g, "");
  const fileName = (file) => (typeof file === "string" ? (file.match(/([^/\\]+)\.\w+$/)?.[1] ?? null) : null);
  /* Of the names it goes by, the one the project knows, else the first. */
  const pick = (candidates) => {
    const named = candidates.filter((one) => typeof one === "string" && one);
    return named.find((one) => project.has(builtName(one))) ?? named[0] ?? null;
  };
  const nameOf = (type) => {
    if (!type) return null;
    const file = fileName(type.__file);
    if (typeof type === "function") return pick([type.displayName, type.name, file && classify(file)]);
    return pick([type.__name, type.name, file && classify(file)]);
  };
  const legacyName = (vm) => {
    const options = vm.$options ?? {};
    const file = fileName(options.__file);
    return pick([options.name, file && classify(file), options._componentTag && classify(options._componentTag)]);
  };
  const isLegacy = (record) => Boolean(record && record.vm);
  const own = (name) => Boolean(name && project.has(builtName(name)));

  const recordOf = (el) => {
    const creator = el.__vnode?.ctx ?? el.__vueParentComponent;
    if (creator) return creator;
    /* Vue 2: the instance whose root element is this one or the nearest above it. */
    for (let at = el, guard = 0; at && guard < 200; at = at.parentElement, guard += 1) if (at.__vue__) return { vm: at.__vue__ };
    return null;
  };
  /* The instance that wrote a component: the one whose render created its vnode, else the one it is mounted in. */
  const creatorOf = (instance) => instance.vnode?.ctx ?? instance.parent ?? null;
  const owners = (record) => {
    const out = [];
    if (isLegacy(record)) {
      for (let vm = record.vm, guard = 0; vm && guard < 200; vm = vm.$vnode?.context ?? vm.$parent ?? null, guard += 1) {
        const name = legacyName(vm);
        out.push({ name, node: vm, own: own(name) });
      }
      return out;
    }
    const seen = new Set();
    for (let at = record, guard = 0; at && !seen.has(at) && guard < 200; at = creatorOf(at), guard += 1) {
      seen.add(at);
      const name = nameOf(at.type);
      out.push({ name, node: at, own: own(name) });
    }
    return out;
  };
  const ids = new WeakMap();
  let next = 0;
  const idOf = (node) => {
    if (!ids.has(node)) ids.set(node, (next += 1));
    return ids.get(node);
  };
  const sourceOf = (node) => (node.$options ? node.$options.__file : node.type?.__file) ?? null;

  /* What a caller handed, kept small as the React reader keeps it: plain props, a component handed as a prop by its name, and
     the default slot's words and components. Never classes, styles, handlers, refs, ids or accessibility words. */
  const SKIPPED_PROP = /^(?:children|class|className|style|key|ref|ref_for|ref_key|id|name|href|src|srcset|for|form|tabindex|tabIndex|role|title|alt|innerHTML|textContent)$|^(?:on[A-Z]|onVnode|data-|aria-)/;
  const within = (text, max) => (text.length <= max ? text : null);
  const plain = (value) => {
    if (typeof value === "string") return within(value, 60);
    if (typeof value === "number") return Number.isFinite(value) ? value : null;
    if (typeof value === "boolean") return value;
    if (Array.isArray(value) && value.length <= 4 && value.every((one) => ["string", "number", "boolean"].includes(typeof one) && String(one).length <= 30)) return value;
    return null;
  };
  /* A component handed as a value: its definition (an object with a render, a setup or a compiled name), or a vnode of one. */
  const componentName = (value) => {
    if (!value || (typeof value !== "object" && typeof value !== "function")) return null;
    if (value.__v_isVNode) return typeof value.type === "string" || typeof value.type === "symbol" ? null : nameOf(value.type);
    if (typeof value === "function") return /^[A-Z]/.test(value.displayName || value.name || "") ? value.displayName || value.name : null;
    if (value.__name || typeof value.render === "function" || typeof value.setup === "function") return nameOf(value);
    return null;
  };
  const keyOf = (type) => (typeof type === "symbol" ? Symbol.keyFor(type) : null);
  /* The fragment the component's own render made of its default slot (renderSlot keys it `_default`), searched in what it
     rendered and in the components it handed the slot on to. */
  const defaultSlot = (vnode, depth) => {
    if (!vnode || typeof vnode !== "object" || depth > 8) return null;
    if (keyOf(vnode.type) === "v-fgt" && vnode.key === "_default") return vnode;
    if (Array.isArray(vnode.children))
      for (const child of vnode.children) {
        const found = defaultSlot(child, depth + 1);
        if (found) return found;
      }
    return vnode.component ? defaultSlot(vnode.component.subTree, depth + 1) : null;
  };
  const words = (text, out) => {
    const said = String(text).replace(/\s+/g, " ");
    if (!said.trim()) return;
    if (typeof out[out.length - 1] === "string") out[out.length - 1] = `${out[out.length - 1]}${said}`.slice(0, 80);
    else out.push(said.trim().slice(0, 80));
  };
  const childrenOf = (node, out, depth) => {
    if (out.length >= 6 || depth > 5 || node === null || node === undefined || typeof node === "boolean") return;
    if (typeof node === "string" || typeof node === "number") return words(node, out);
    if (Array.isArray(node)) return node.forEach((one) => childrenOf(one, out, depth + 1));
    if (typeof node !== "object") return;
    const symbol = keyOf(node.type);
    if (symbol === "v-txt") return words(node.children ?? "", out);
    if (symbol === "v-fgt") return childrenOf(node.children, out, depth + 1);
    if (symbol || !node.type) return;
    /* A plain element is passed through for its words. */
    if (typeof node.type === "string") return childrenOf(node.children, out, depth + 1);
    const name = nameOf(node.type);
    if (!name) return;
    const sized = typeof node.props?.class === "string" && node.props.class.length <= 80 ? { k: node.props.class } : {};
    out.push(node.children === null || node.children === undefined ? { i: name, ...sized } : { x: name });
  };
  const handedProps = (props) => {
    const p = {};
    for (const [key, value] of Object.entries(props ?? {})) {
      if (SKIPPED_PROP.test(key)) continue;
      const named = componentName(value);
      if (named) {
        p[key] = { $c: named };
        continue;
      }
      const kept = plain(value);
      if (kept !== null) p[key] = kept;
    }
    return p;
  };
  const handed = (node) => {
    if (node.$options) return { p: handedProps(node.$options.propsData), c: [] };
    if (!node.vnode) return null;
    const c = [];
    const slot = defaultSlot(node.subTree, 0);
    if (slot) childrenOf(slot.children, c, 0);
    return { p: handedProps(node.vnode.props), c };
  };
  return { recordOf, owners, idOf, sourceOf, handed };
}
