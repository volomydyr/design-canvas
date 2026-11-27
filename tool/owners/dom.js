/**
 * design-canvas — the DOM owner reader, for pages no framework records (plain HTML and script): the parts are the product's
 * style classes. An element is drawn by the nearest element at or above it that has a class identity: a custom element's tag
 * (`x-card`), else the first of its classes the project knows (`.btn`), else the first with paint rules of its own in the
 * page's stylesheets (a fill, a border or a shadow under a selector of that class alone, `.row`), so a layout class that only
 * places things is none. The parts above it are its owners, nearest first, as a component's owners are.
 *
 * A part's variants are the classes written beside its identity that the stylesheets style together with it (`.btn.primary`,
 * `.row.slim`) or that extend its name (`.card--featured`), handed as switches (`{ primary: true }`), with `disabled` and
 * `aria-pressed`, and its words. Any build reads the same: the classes are on the page.
 *
 * Runs in the page: the default export is sent into the page as its source text, so its body reads nothing from outside
 * itself and imports nothing. The answers are the ones tool/owners/react.js describes; an element's record is itself, so
 * every page has records, and one inside no part has no owners.
 */
export default function domOwners({ project, builtName }) {
  /* Each class with paint rules of its own (and the stylesheet of its first), and each class's modifiers, from every stylesheet
     the page can read (one from another origin keeps its rules to itself). */
  const painted = new Map();
  const modifiers = new Map();
  const NONE = /^(?:|none|hidden|transparent|initial|inherit|unset|revert|revert-layer|rgba\(0,\s*0,\s*0,\s*0\)|0|0px)$/i;
  const SIDES = ["top", "right", "bottom", "left"];
  const paints = (style) => {
    const has = (prop) => !NONE.test(style.getPropertyValue(prop).trim());
    if (has("background-color") || has("background-image") || has("box-shadow")) return true;
    return SIDES.some((side) => has(`border-${side}-style`) && style.getPropertyValue(`border-${side}-width`).trim() !== "0px" && has(`border-${side}-width`));
  };
  const LONE = /^(?:[a-z][\w-]*)?\.(-?[_a-zA-Z][\w-]*)$/;
  const fileOf = (sheet) => {
    for (let at = sheet; at; at = at.parentStyleSheet)
      if (at.href) {
        try {
          return decodeURIComponent(new URL(at.href).pathname).replace(/^\/+/, "");
        } catch {
          return null;
        }
      }
    return null;
  };
  const styled = [];
  const walk = (rules, sheet, depth) => {
    for (const rule of rules) {
      if (rule.cssRules && depth < 6 && !rule.selectorText) walk(rule.cssRules, sheet, depth + 1);
      if (!rule.selectorText || !rule.style) continue;
      for (const selector of rule.selectorText.split(",").map((one) => one.trim())) {
        const lone = LONE.exec(selector);
        if (lone && !painted.has(lone[1]) && paints(rule.style)) painted.set(lone[1], fileOf(sheet));
        /* The classes styled together in one compound (`.btn.primary:hover`), for the modifiers once identities are known. */
        for (const compound of selector.split(/\s*[\s>+~]\s*/)) {
          const classes = [...compound.matchAll(/\.(-?[_a-zA-Z][\w-]*)/g)].map((one) => one[1]);
          if (classes.length > 1) styled.push(classes);
        }
      }
    }
  };
  for (const sheet of document.styleSheets) {
    let rules = null;
    try {
      rules = sheet.cssRules;
    } catch {
      rules = null;
    }
    if (rules) walk(rules, sheet, 0);
  }
  for (const classes of styled)
    for (const one of classes) {
      if (!painted.has(one) && !project.has(`.${one}`)) continue;
      const set = modifiers.get(one) ?? modifiers.set(one, new Set()).get(one);
      for (const other of classes) if (other !== one) set.add(other);
    }

  const known = (name) => project.has(name) || project.has(builtName(name));
  /* An element's identity: { name, cls } (cls null for a custom element), or null. */
  const identities = new WeakMap();
  const identityOf = (el) => {
    if (identities.has(el)) return identities.get(el);
    let found = null;
    if (el.namespaceURI === "http://www.w3.org/1999/xhtml" && el.localName.includes("-")) found = { name: el.localName, cls: null };
    else {
      const classes = [...(el.classList ?? [])];
      const cls = classes.find((one) => known(`.${one}`)) ?? classes.find((one) => painted.has(one)) ?? null;
      if (cls) found = { name: `.${cls}`, cls };
    }
    identities.set(el, found);
    return found;
  };
  const recordOf = (el) => el;
  const owners = (el) => {
    const out = [];
    for (let at = el, guard = 0; at && at !== document.body && at !== document.documentElement && guard < 400; at = at.parentElement, guard += 1) {
      const identity = identityOf(at);
      if (identity) out.push({ name: identity.name, node: at, own: known(identity.name) });
    }
    return out;
  };
  const ids = new WeakMap();
  let next = 0;
  const idOf = (node) => {
    if (!ids.has(node)) ids.set(node, (next += 1));
    return ids.get(node);
  };
  const sourceOf = (node) => {
    const identity = identityOf(node);
    return identity?.cls ? (painted.get(identity.cls) ?? null) : null;
  };
  const handed = (node) => {
    const identity = identityOf(node);
    if (!identity) return null;
    const p = {};
    const styledWith = identity.cls ? (modifiers.get(identity.cls) ?? new Set()) : new Set();
    for (const one of node.classList ?? []) {
      if (one === identity.cls) continue;
      if (identity.cls && one.startsWith(`${identity.cls}--`)) p[one.slice(identity.cls.length + 2)] = true;
      else if (styledWith.has(one)) p[one] = true;
    }
    if (node.disabled === true || node.getAttribute("aria-disabled") === "true") p.disabled = true;
    if (node.getAttribute("aria-pressed") === "true") p.pressed = true;
    const c = [];
    const words = (node.textContent ?? "").replace(/\s+/g, " ").trim();
    if (words) c.push(words.slice(0, 80));
    else {
      const picture = node.querySelector?.("svg, img");
      if (picture) c.push({ i: picture.localName });
    }
    return { p, c };
  };
  /* How an element is built where it is drawn, for telling two uses of one class apart and finding the whole it belongs to: its
     tag and role, its parent element (its first class, else its tag) and the other classes written beside its identity that the
     stylesheets do not style with it (a base class it varies: `story` beside `s-goal`). */
  const shapeOf = (node) => {
    const identity = identityOf(node);
    if (!identity) return null;
    const styledWith = identity.cls ? (modifiers.get(identity.cls) ?? new Set()) : new Set();
    const w = [...(node.classList ?? [])].filter((one) => one !== identity.cls && !styledWith.has(one) && !(identity.cls && one.startsWith(`${identity.cls}--`)));
    const up = node.parentElement && node.parentElement !== document.body ? node.parentElement : null;
    const first = up ? [...(up.classList ?? [])][0] : null;
    const role = node.getAttribute?.("role");
    return { t: role ? `${node.localName}[role=${role}]` : node.localName, u: up ? (first ? `.${first}` : up.localName) : null, up, w };
  };
  return { recordOf, owners, idOf, sourceOf, handed, shapeOf };
}
