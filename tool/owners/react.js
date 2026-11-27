/**
 * design-canvas — the React owner reader: who created each element on a page, from React's own record of it (a development
 * build keeps it on every element, `__reactFiber$…`, as `_debugOwner`). drawn-parts.mjs measures what a shot draws over the
 * answers of a reader like this one; the other stacks have readers of their own beside it (tool/owners/index.mjs).
 *
 * Runs in the page: the default export is sent into the page as its source text beside the measuring, so its body reads
 * nothing from outside itself, imports nothing and keeps only plain data from its argument.
 *
 *   const reader = reactOwners({ project, builtName })
 *     project                    Set of the project's component names (its files' exports and each part's names)
 *     builtName(name)            the plain name of one a bundler renamed (`Button2`), else the name
 *
 *   reader.recordOf(el) -> record | null     the element's own record (its fiber); null when React keeps none on it
 *   reader.owners(record) -> [{ name, node, own }]
 *                                            the components that created it, nearest first; `node` is one instance, `own`
 *                                            whether its name is the project's
 *   reader.idOf(node) -> number              one id per component instance
 *   reader.sourceOf(node) -> path | null     the file that wrote that instance, when the build keeps it
 *   reader.handed(node) -> { p, c } | null   what the screen handed that instance (drawn-parts.mjs's `v`)
 */
export default function reactOwners({ project, builtName }) {
  const fiberOf = (el) => {
    for (const key in el) if (key.startsWith("__reactFiber$")) return el[key];
    return null;
  };
  const nameOf = (type) => {
    if (!type) return null;
    if (typeof type === "function") return type.displayName || type.name || null;
    if (typeof type === "object") return type.displayName || nameOf(type.render) || nameOf(type.type) || null;
    return null;
  };
  /* A component is what runs a render: a function, or one wrapped (forwardRef, memo), named or not, as a development build's
     owners are. A context provider renders nothing of its own and is none. */
  const isComponent = (one) => typeof one.type === "function" || (typeof one.type === "object" && one.type !== null && (typeof one.type.render === "function" || typeof one.type.type === "function" || typeof one.type.type === "object"));
  /* Every props object of the elements a component was handed (its children, and elements in its other props), so a subtree
     it only places can be told from one it draws: React keeps an element's props object as its fiber's props. */
  const handed = new WeakMap();
  const handedTo = (component) => {
    const key = component.alternate && handed.has(component.alternate) ? component.alternate : component;
    if (handed.has(key)) return handed.get(key);
    const found = new WeakSet();
    const walk = (value, depth) => {
      if (!value || depth > 8 || typeof value !== "object") return;
      if (Array.isArray(value)) return value.forEach((one) => walk(one, depth + 1));
      if (value.$$typeof && value.props && typeof value.props === "object") {
        found.add(value.props);
        walk(value.props.children, depth + 1);
        for (const [prop, one] of Object.entries(value.props)) if (prop !== "children" && one && typeof one === "object" && one.$$typeof) walk(one, depth + 1);
      }
    };
    const props = component.memoizedProps ?? {};
    walk(props.children, 0);
    for (const [prop, one] of Object.entries(props)) if (prop !== "children" && one && typeof one === "object") walk(one, 0);
    handed.set(key, found);
    return found;
  };
  /* Who created a fiber, in a build that keeps no owners: the nearest component above it that was not merely handed the
     subtree it sits in. A panel that places its children is passed, and the screen that wrote them is found above it. */
  const creators = new WeakMap();
  const creatorOf = (fiber) => {
    if (creators.has(fiber)) return creators.get(fiber);
    const below = [fiber];
    let found = null;
    for (let at = fiber.return, guard = 0; at && guard < 400; at = at.return, guard += 1) {
      if (isComponent(at)) {
        const given = handedTo(at);
        if (!below.some((one) => one.memoizedProps && typeof one.memoizedProps === "object" && given.has(one.memoizedProps))) {
          found = at;
          break;
        }
      }
      below.push(at);
    }
    creators.set(fiber, found);
    return found;
  };
  /* One id per component instance: React keeps two copies of a fiber (`alternate`), and an element may point at either. */
  const ids = new WeakMap();
  let next = 0;
  const idOf = (fiber) => {
    const known = ids.get(fiber) ?? (fiber.alternate ? ids.get(fiber.alternate) : undefined);
    if (known !== undefined) return known;
    next += 1;
    ids.set(fiber, next);
    return next;
  };
  /* The components that created an element, nearest first: its owner, the owner's owner, and so on. A production build
     keeps no owners (React records them in development only), so there the components the element sits inside stand in for
     them, nearest first: the canvas builds its own copy with names kept (production-app.mjs), which is what makes them
     readable. */
  const owners = (fiber) => {
    const out = [];
    if (fiber && !("_debugOwner" in fiber)) {
      for (let at = creatorOf(fiber), guard = 0; at && guard < 200; at = creatorOf(at), guard += 1) {
        const name = builtName(nameOf(at.type));
        out.push({ name, node: at, own: Boolean(name && project.has(name)) });
      }
      return out;
    }
    for (let at = fiber?._debugOwner, guard = 0; at && guard < 200; at = at._debugOwner, guard += 1) {
      const name = nameOf(at.type) ?? (typeof at.name === "string" ? at.name : null);
      out.push({ name, node: at, own: Boolean(name && project.has(name)) });
    }
    return out;
  };
  /* Its source file when the build keeps it: React keeps it on either copy of the fiber. */
  const sourceOf = (fiber) => (fiber._debugSource ?? fiber.alternate?._debugSource)?.fileName ?? null;
  /* What a screen handed an instance, kept small: its plain props (words, numbers, switches, short lists of them), the name of a
     component handed as a prop (an icon), and its children as words and the components among them (`{ i }` an icon written
     with no children of its own, with the classes that size it; `{ x }` a component holding children, which no props replay).
     Never its classes, styles, handlers, ids or accessibility words: those are the screen's, not the part's look. */
  const SKIPPED_PROP = /^(?:children|className|style|key|ref|id|name|href|src|srcSet|htmlFor|form|tabIndex|role|title|alt|dangerouslySetInnerHTML)$|^(?:on[A-Z]|data-|aria-)/;
  const within = (text, max) => (text.length <= max ? text : null);
  const componentName = (value) => {
    if (typeof value === "function") return /^[A-Z]/.test(value.displayName || value.name || "") ? value.displayName || value.name : null;
    if (value && typeof value === "object" && value.$$typeof && !value.props) return nameOf(value);
    return null;
  };
  const plain = (value) => {
    if (typeof value === "string") return within(value, 60);
    if (typeof value === "number") return Number.isFinite(value) ? value : null;
    if (typeof value === "boolean") return value;
    if (Array.isArray(value) && value.length <= 4 && value.every((one) => ["string", "number", "boolean"].includes(typeof one) && String(one).length <= 30)) return value;
    return null;
  };
  const childrenOf = (node, out, depth) => {
    if (out.length >= 6 || depth > 5 || node === null || node === undefined || typeof node === "boolean") return;
    if (typeof node === "string" || typeof node === "number") {
      const text = String(node).replace(/\s+/g, " ");
      if (!text.trim()) return;
      if (typeof out[out.length - 1] === "string") out[out.length - 1] = `${out[out.length - 1]}${text}`.slice(0, 80);
      else out.push(text.slice(0, 80));
      return;
    }
    if (Array.isArray(node)) return node.forEach((one) => childrenOf(one, out, depth + 1));
    if (!node.$$typeof || !node.props) return;
    /* A plain element is passed through for its words. */
    if (typeof node.type === "string") return childrenOf(node.props.children, out, depth + 1);
    const name = nameOf(node.type);
    if (!name) return;
    const sized = typeof node.props.className === "string" && node.props.className.length <= 80 ? { k: node.props.className } : {};
    out.push(node.props.children === undefined || node.props.children === null ? { i: name, ...sized } : { x: name });
  };
  const handedProps = (fiber) => {
    const props = fiber?.memoizedProps;
    if (!props || typeof props !== "object") return null;
    const p = {};
    for (const [key, value] of Object.entries(props)) {
      if (SKIPPED_PROP.test(key)) continue;
      const named = componentName(value);
      if (named) {
        p[key] = { $c: named };
        continue;
      }
      if (value && typeof value === "object" && value.$$typeof && value.props) {
        const inner = nameOf(value.type);
        if (inner && typeof value.type !== "string" && (value.props.children === undefined || value.props.children === null)) p[key] = { $c: inner };
        continue;
      }
      const kept = plain(value);
      if (kept !== null) p[key] = kept;
    }
    const c = [];
    childrenOf(props.children, c, 0);
    return { p, c };
  };
  return { recordOf: fiberOf, owners, idOf, sourceOf, handed: handedProps };
}
