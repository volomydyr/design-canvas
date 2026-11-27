/**
 * design-canvas — what a file's components are: the reading every tool that sorts a project's files by component shares.
 *
 * An exported name is a component when it is capitalized, not ALL_CAPS, and is a function declaration or a `const` holding an
 * arrow function, a function expression or a `memo(`, `forwardRef(` or `lazy(` call, or an alias of a component that already
 * exists (`DialogPrimitive.Root`, `observer(Panel)`, `styled(Button)`, a `styled.div` template); a constant, a schema or a
 * context is logic and is never counted. `stripComments` takes comments out first, so a commented-out export is never read.
 * The component lookup (`components.mjs`), the Design System sets (`system-generate.mjs`), what a fix reaches (`affected.mjs`),
 * the coverage and the preflight read files through it.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
/** A name an agent would call a component: capitalized, and not a CONSTANT. */
export function isComponentName(name) {
  return /^[A-Z]\w*$/.test(name) && !/^[A-Z][A-Z0-9_]*$/.test(name);
}

/**
 * Does this text draw JSX? A closing tag, a self-closing tag or a fragment: every JSX element is one of those, and a type
 * argument such as `Array<string>` or a comparison is none of them.
 *
 * A self-closing tag is read attribute by attribute (`selfClosingAt`), not by a pattern: an attribute's value in braces can
 * hold an arrow (`=>`) or a type argument (`Event<Element>`), and a pattern that stops at the first `<` or `>` misses a file
 * whose only JSX is such a tag.
 */
export function hasJsx(text) {
  if (/<\/[A-Za-z][\w.]*\s*>|<>|<\/>/.test(text)) return true;
  for (const m of text.matchAll(/<[A-Za-z][\w.]*/g)) {
    if (selfClosingAt(text, m.index + m[0].length)) return true;
  }
  return false;
}

/**
 * Does a JSX self-closing tag end here? `i` is right after the tag's name. Only what a tag is made of is walked: an optional
 * type argument (`<List<Row> ... />`), attribute names, an optional `=` with a quoted or braced value, and spreads
 * (`{...props}`). Anything else (a comma, a paren, an operator) means this `<` is a comparison or a type, and the answer is false.
 */
function selfClosingAt(text, i) {
  const n = text.length;
  const skipSpace = (k) => {
    while (k < n && /\s/.test(text[k])) k++;
    return k;
  };
  i = skipSpace(i);
  if (text[i] === "<") {
    i = angleEnd(text, i);
    if (i < 0) return false;
    i = skipSpace(i);
  }
  for (;;) {
    if (i >= n) return false;
    if (text[i] === "/" && text[i + 1] === ">") return true;
    if (text[i] === "{") {
      i = braceEnd(text, i);
    } else if (/[A-Za-z_$]/.test(text[i])) {
      while (i < n && /[\w$:.-]/.test(text[i])) i++;
      i = skipSpace(i);
      if (text[i] === "=") {
        i = skipSpace(i + 1);
        if (text[i] === '"' || text[i] === "'") i = stringEnd(text, i);
        else if (text[i] === "{") i = braceEnd(text, i);
        else return false;
      }
    } else {
      return false;
    }
    if (i < 0) return false;
    i = skipSpace(i);
  }
}

/** The index after a quoted string that opens at `i` ('...' or "..."), or -1 when it never closes. */
function stringEnd(text, i) {
  const quote = text[i];
  for (let k = i + 1; k < text.length; k++) {
    if (text[k] === "\\") k++;
    else if (text[k] === quote) return k + 1;
  }
  return -1;
}

/** The index after a template literal that opens at `i`, its `${...}` parts walked as braces. -1 when it never closes. */
function templateEnd(text, i) {
  for (let k = i + 1; k < text.length; k++) {
    if (text[k] === "\\") k++;
    else if (text[k] === "`") return k + 1;
    else if (text[k] === "$" && text[k + 1] === "{") {
      const end = braceEnd(text, k + 1);
      if (end < 0) return -1;
      k = end - 1;
    }
  }
  return -1;
}

/** The index after the brace that closes the one at `i`, past strings, template literals and comments. -1 when unbalanced. */
function braceEnd(text, i) {
  let depth = 0;
  for (let k = i; k < text.length; k++) {
    const c = text[k];
    if (c === "{") depth++;
    else if (c === "}") {
      if (--depth === 0) return k + 1;
    } else if (c === '"' || c === "'" || c === "`") {
      const end = c === "`" ? templateEnd(text, k) : stringEnd(text, k);
      if (end < 0) return -1;
      k = end - 1;
    } else if (c === "/" && text[k + 1] === "*") {
      const end = text.indexOf("*/", k + 2);
      if (end < 0) return -1;
      k = end + 1;
    } else if (c === "/" && text[k + 1] === "/") {
      const end = text.indexOf("\n", k);
      if (end < 0) return -1;
      k = end;
    }
  }
  return -1;
}

/** The index after the `>` that closes the type argument opening at `i` (`<Row>`, `<Map<K, V>>`), or -1. */
function angleEnd(text, i) {
  let depth = 0;
  for (let k = i; k < text.length; k++) {
    if (text[k] === "<") depth++;
    else if (text[k] === ">") {
      if (--depth === 0) return k + 1;
    } else if (!/[\w$.,\s[\]|&]/.test(text[k])) return -1;
  }
  return -1;
}

/**
 * What an import or export statement holds between its keyword and its `from`: the comments in it, and where it ends. `start`
 * is the index right after the keyword. Only the characters a clause is made of are walked over (names, braces, commas, stars,
 * spaces, comments); anything else (a paren, an `=`, a quote, a `;`) means this is no import clause, and the answer is null.
 * The walk also stops at the next `import` or `export` word, so a text full of those words is still read in one pass.
 * `{ spans, end }`: `spans` are `[from, to, isBlock]` for each comment, `end` the index to carry on from. A plain export list
 * (`export { A, B }`, no `from`) counts too, up to its closing brace. Null when it is no clause.
 */
function clauseComments(src, start, isExport) {
  const n = src.length;
  const spans = [];
  let i = start;
  let depth = 0;
  let braceEnd = -1;
  let spansAtBrace = 0;
  while (i < n) {
    const c = src[i];
    if (c === "/" && src[i + 1] === "*") {
      const end = src.indexOf("*/", i + 2);
      if (end === -1) return null;
      spans.push([i, end + 2, true]);
      i = end + 2;
    } else if (c === "/" && src[i + 1] === "/") {
      let end = i;
      while (end < n && src[end] !== "\n" && src[end] !== "\r") end++;
      spans.push([i, end, false]);
      i = end;
    } else if (/\s/.test(c) || c === "," || c === "*") {
      i++;
    } else if (c === "{") {
      depth++;
      i++;
    } else if (c === "}") {
      if (--depth < 0) break;
      i++;
      if (depth === 0) {
        braceEnd = i;
        spansAtBrace = spans.length;
      }
    } else if (/[\w$]/.test(c)) {
      let end = i + 1;
      while (end < n && /[\w$]/.test(src[end])) end++;
      const word = src.slice(i, end);
      if (word === "import" || word === "export") break;
      if (word === "from" && depth === 0) {
        /* Between `from` and the quote there may be spaces and comments of its own. */
        const after = [];
        let k = end;
        for (;;) {
          while (k < n && /\s/.test(src[k])) k++;
          if (src[k] === "/" && src[k + 1] === "*" && src.indexOf("*/", k + 2) !== -1) {
            const close = src.indexOf("*/", k + 2) + 2;
            after.push([k, close, true]);
            k = close;
          } else if (src[k] === "/" && src[k + 1] === "/") {
            let close = k;
            while (close < n && src[close] !== "\n" && src[close] !== "\r") close++;
            after.push([k, close, false]);
            k = close;
          } else break;
        }
        if (src[k] === '"' || src[k] === "'") return { spans: [...spans, ...after], end: k };
      }
      i = end;
    } else {
      break;
    }
  }
  return isExport && braceEnd !== -1 ? { spans: spans.slice(0, spansAtBrace), end: braceEnd } : null;
}

/**
 * The text with its comments taken out, so code that is only talked about in a comment (`// was: import { X } from "..."`) is
 * never read as code. Strings and template literals are skipped over whole, so a `//` inside `"http://x"` is not a comment. A
 * quoted string ends at the end of its line, which bounds the damage of an apostrophe in JSX text (`<p>Don't</p>`) or a quote
 * inside a regular expression to that one line. A block comment becomes one space (so two words never run together); a line
 * comment loses everything up to its line break.
 *
 * Which block comments count: a slash-star is the start of a comment only where a comment really is: at the start of a line
 * (after spaces, or right after another comment that was one), or inside an import or export statement (between its keyword
 * and its `from`). A slash-star anywhere else is left alone, because there it may be a regular expression (`/[/*]/`) or JSX
 * text, and reading it as a comment would hide every import after it. The cost goes the harmless way: a block comment that
 * trails code on a line and talks about an import is read as that import, which can only make the check stricter.
 * A `//` comment is still taken out wherever it stands, since it only ever costs the rest of its own line.
 */
export function stripComments(text) {
  const src = String(text ?? "");
  const n = src.length;
  let out = "";
  let last = 0;
  let i = 0;
  /* Just after the last block comment taken out at the start of a line: a second comment right behind it still starts a line. */
  let leadEnd = -1;
  const atLineStart = (at) => {
    let k = at - 1;
    while (k >= 0 && (src[k] === " " || src[k] === "\t" || src[k] === "﻿")) k--;
    return k < 0 || src[k] === "\n" || src[k] === "\r" || k === leadEnd - 1;
  };
  while (i < n) {
    const c = src[i];
    const next = src[i + 1];
    if (c === "/" && next === "/") {
      out += src.slice(last, i);
      while (i < n && src[i] !== "\n" && src[i] !== "\r") i++;
      last = i;
    } else if (c === "/" && next === "*") {
      if (atLineStart(i)) {
        out += src.slice(last, i) + " ";
        const end = src.indexOf("*/", i + 2);
        i = end === -1 ? n : end + 2;
        last = i;
        leadEnd = i;
      } else {
        i++;
      }
    } else if ((c === "i" || c === "e") && (src.startsWith("import", i) || src.startsWith("export", i)) && !/[\w$.]/.test(src[i - 1] ?? "") && !/[\w$]/.test(src[i + 6] ?? "")) {
      const clause = clauseComments(src, i + 6, c === "e");
      if (clause === null) {
        i += 6;
      } else {
        for (const [from, to, isBlock] of clause.spans) {
          out += src.slice(last, from) + (isBlock ? " " : "");
          last = to;
        }
        i = clause.end;
      }
    } else if (c === '"' || c === "'") {
      i++;
      while (i < n && src[i] !== c && src[i] !== "\n") i += src[i] === "\\" ? 2 : 1;
      i++;
    } else if (c === "`") {
      i++;
      while (i < n && src[i] !== "`") i += src[i] === "\\" ? 2 : 1;
      i++;
    } else {
      i++;
    }
  }
  return out + src.slice(last);
}

/**
 * Where the value of `const NAME ...` starts: just after the `=`, skipping an optional type annotation (`: React.FC<Props>`,
 * which may itself hold `=>`, brackets and braces). `from` is the index right after the name. -1 when there is no `=`.
 */
function initializerStart(text, from) {
  let i = from;
  while (i < text.length && /\s/.test(text[i])) i++;
  if (text[i] === "=" && text[i + 1] !== ">") return i + 1;
  if (text[i] !== ":") return -1;
  let depth = 0;
  for (i++; i < text.length && i < from + 600; i++) {
    const c = text[i];
    if (c === "=" && text[i + 1] === ">") i++;
    else if (c === "<" || c === "(" || c === "{" || c === "[") depth++;
    else if (c === ">" || c === ")" || c === "}" || c === "]") depth--;
    else if (c === "=" && depth <= 0) return i + 1;
    else if (c === ";" && depth <= 0) return -1;
  }
  return -1;
}

/**
 * The index just after the `>` that closes the type arguments starting at `<`, or -1.
 *
 * A scan, not a regex: type arguments can hold parentheses and function types
 * (`forwardRef<HTMLButtonElement, { onSelect?: () => void }>(...)`), which a pattern such as `<[^()]*>` cannot cross. A `=>`
 * inside a function type is not a closing angle, and a bracket of another kind is skipped whole.
 */
function closingAngle(text, open) {
  let angle = 0;
  for (let i = open; i < text.length && i < open + 2000; i++) {
    const c = text[i];
    if (c === "(" || c === "{" || c === "[") {
      let depth = 0;
      for (; i < text.length && i < open + 2000; i++) {
        const d = text[i];
        if (d === "(" || d === "{" || d === "[") depth++;
        else if (d === ")" || d === "}" || d === "]") {
          depth--;
          if (depth === 0) break;
        }
      }
      continue;
    }
    if (c === "<") angle++;
    else if (c === ">") {
      if (text[i - 1] === "=") continue;
      angle--;
      if (angle === 0) return i + 1;
    }
  }
  return -1;
}

/** `head` with the type arguments that start at `from` taken out, so a pattern that only cares about the call can read it. */
function withoutTypeArgs(head, from) {
  if (head[from] !== "<") return head;
  const close = closingAngle(head, from);
  return close === -1 ? head : head.slice(0, from) + head.slice(close);
}

/** The index just after the `)` that closes the `(` at `open`, or -1. Strings are not understood: good enough for a parameter list. */
function closingParen(text, open) {
  let depth = 0;
  for (let i = open; i < text.length && i < open + 3000; i++) {
    if (text[i] === "(") depth++;
    else if (text[i] === ")" && --depth === 0) return i + 1;
  }
  return -1;
}

/**
 * A call that wraps a component it is handed: `observer(Panel)`, `withAuth(Panel)`, `styled(Button)`, with or without type
 * arguments. Returns the wrapped name, or null. The first argument has to be a capitalized name, so `createContext(null)`,
 * `cva("a", {...})` and `memo(function ...)` are not it. A callee that is plainly not a wrapper is skipped: a hook
 * (`useMemo(Foo)`), a `create...` factory, and the built-ins whose argument is data (`Object.freeze(Foo)`, `z.object(Shape)`).
 */
function wrappedComponent(head, text, seen) {
  const CALL = /^([A-Za-z_$][\w$]*(?:\s*\.\s*[A-Za-z_$][\w$]*)*)\s*(?:<[^()]*>)?\s*\(\s*([A-Z][\w$]*)\s*[,)]/;
  let m = CALL.exec(head);
  if (!m) {
    /* Type arguments holding a function type (`observer<{ onX?: () => void }>(Panel)`) stop the pattern above: read the
       call without them. */
    const callee = /^[A-Za-z_$][\w$]*(?:\s*\.\s*[A-Za-z_$][\w$]*)*\s*/.exec(head);
    if (callee) m = CALL.exec(withoutTypeArgs(head, callee[0].length));
  }
  if (!m || !isComponentName(m[2])) return null;
  if (/^(?:use[A-Z_]|create|Object\b|Array\b|Number\b|String\b|Boolean\b|Symbol\b|Promise\b|Math\b|JSON\b|Map\b|Set\b|Date\b|z\s*\.|zod\b|yup\b)/.test(m[1])) return null;
  /* The wrapper only makes a component when what it wraps is one: a call such as `extendTheme(Base)` or `combine(Parts)` is logic. */
  if (!isComponentInFile(text, m[2], seen)) return null;
  return m[2];
}

/** Is the name drawn as a JSX tag in the text: `<Panel` followed by a space, a slash or the end of the tag? */
function usedAsTag(text, name) {
  return new RegExp(`<${name.replace(/\$/g, "\\$")}(?=[\\s/>])`).test(text);
}

/** Is the name a component as far as this one file can tell: declared as one here, or drawn as a JSX tag here? */
function isComponentInFile(text, name, seen) {
  return usedAsTag(text, name) || localIsComponent(text, name, seen);
}

/**
 * Is the value that starts at `start` a component? An arrow function, a function expression, or a call of `memo(`,
 * `forwardRef(`, `lazy(` (also as `React.memo(` and so on, with or without type arguments). A string, a number, a zod schema,
 * a `createContext(...)` and every other call is a constant, not a component, with three exceptions that make a component
 * out of one that already exists, an alias, each only where the file itself shows it is a component and not a value:
 *   - a member expression that ends in a capitalized name (`DialogPrimitive.Root`), only when the same object is a JSX tag
 *     namespace in the file (a `<DialogPrimitive.` tag appears), so `Tokens.Palette` and `Enums.Status` stay constants;
 *   - a call that is handed a capitalized name (`observer(Panel)`, `styled(Button)`), only when that first argument is itself
 *     a component here: declared as one in this file, or drawn as a JSX tag in it, so `extendTheme(Base)` and
 *     `defineRoutes(Config)` stay logic;
 *   - a tagged template such as `styled.div` followed by a template literal, which counts only when the file draws JSX.
 * `seen` holds the names being judged, so two constants that wrap each other end the walk instead of looping.
 */
function isComponentInitializer(text, start, seen = new Set()) {
  let i = start;
  while (i < text.length && /\s/.test(text[i])) i++;
  const head = text.slice(i, i + 240);
  /* `memo(`, `forwardRef(`, `lazy(`, with or without type arguments. The type arguments are skipped by scanning rather
     than by a pattern, because they often hold a function type (`closingAngle` says why). */
  const wrapper = /^(?:React\.)?(?:memo|forwardRef|lazy)\s*/.exec(head);
  if (wrapper) {
    let at = i + wrapper[0].length;
    if (text[at] === "<") {
      const close = closingAngle(text, at);
      if (close !== -1) at = close;
    }
    if (/^\s*\(/.test(text.slice(at, at + 40))) return true;
  }
  if (wrappedComponent(head, text, seen) !== null) return true;
  if (/^styled\s*\(\s*["'][a-z][\w-]*["']\s*\)/.test(head)) return true;
  if (/^(?:styled|tw)(?:\s*\.\s*[A-Za-z_$][\w$]*|\s*\([^()]*\))(?:\s*\.\s*attrs\s*\([\s\S]{0,160}?\))?\s*(?:<[^`]{0,160}>)?\s*`/.test(head)) return hasJsx(text);
  const member = /^[A-Za-z_$][\w$]*(?:\s*\.\s*[A-Za-z_$][\w$]*)+/.exec(head);
  if (member && isComponentName(member[0].split(".").pop().trim())) {
    /* It has to end there: `Foo.Bar()` and `Foo.Bar + 1` are values, not the component itself. */
    const rest = head.slice(member[0].length);
    const after = /^(\s*)(.?)/.exec(rest);
    const ends = after[2] === "" || /[;,)}]/.test(after[2]) || (/[\r\n]/.test(after[1]) && /[A-Za-z_$]/.test(after[2]));
    /* And the object has to be drawn as a JSX namespace in this file (`<Foo.` somewhere), or it is just a value read off it. */
    const object = member[0].split(".")[0].trim().replace(/\$/g, "\\$");
    if (ends && new RegExp(`<${object}\\s*\\.`).test(text)) return true;
  }
  if (/^(?:async\s+)?function\b/.test(head)) return true;
  const asyncWord = /^async\s+/.exec(head);
  let j = i + (asyncWord ? asyncWord[0].length : 0);
  if (text[j] === "<") {
    const paren = text.indexOf("(", j);
    if (paren === -1 || paren - j > 200) return false;
    j = paren;
  }
  if (text[j] === "(") {
    const close = closingParen(text, j);
    return close !== -1 && /^\s*(?::[\s\S]{0,200}?)?=>/.test(text.slice(close, close + 260));
  }
  return /^[\w$]+\s*=>/.test(text.slice(j, j + 80));
}

/** Is the local declaration of `name` in this text a component: a function, a class that extends Component, or such a const? */
function localIsComponent(text, name, seen = new Set()) {
  if (seen.has(name)) return false;
  seen = new Set(seen).add(name);
  const word = name.replace(/\$/g, "\\$");
  if (new RegExp(`(?:^|[^\\w$.])(?:async\\s+)?function\\s*\\*?\\s*${word}(?![\\w$])`).test(text)) return true;
  if (new RegExp(`(?:^|[^\\w$.])class\\s+${word}\\s+extends\\s+(?:React\\.)?(?:Pure)?Component\\b`).test(text)) return true;
  const decl = new RegExp(`(?:^|[^\\w$.])(?:const|let|var)\\s+${word}(?![\\w$])`).exec(text);
  if (!decl) return false;
  const start = initializerStart(text, decl.index + decl[0].length);
  return start !== -1 && isComponentInitializer(text, start, seen);
}

/**
 * The components a file exports, as `{ named, defaultName }`. A component is a capitalized name that is not ALL_CAPS and that
 * is a function declaration, a class extending Component, or a `const` whose value is an arrow function, a function
 * expression or a `memo(`/`forwardRef(`/`lazy(` call. A constant (`Spacing = "3rem"`), a schema (`FormSchema =
 * z.object(...)`), a context (`createContext(...)`) or a number is not one: it is logic, and logic is never refused.
 * `defaultName` is the name of the default export when that is a component, else null. An anonymous default export has no
 * name to give, so it is left out.
 */
export function componentExports(text) {
  const src = stripComments(text);
  const named = new Set();
  let defaultName = null;
  const ok = (name) => isComponentName(name);

  for (const m of src.matchAll(/\bexport\s+(?:async\s+)?function\s*\*?\s*([A-Z][\w$]*)/g)) if (ok(m[1])) named.add(m[1]);
  for (const m of src.matchAll(/\bexport\s+(?:abstract\s+)?class\s+([A-Z][\w$]*)\s+extends\s+(?:React\.)?(?:Pure)?Component\b/g)) if (ok(m[1])) named.add(m[1]);
  for (const m of src.matchAll(/\bexport\s+(?:const|let|var)\s+([A-Z][\w$]*)/g)) {
    if (!ok(m[1])) continue;
    const start = initializerStart(src, m.index + m[0].length);
    if (start !== -1 && isComponentInitializer(src, start)) named.add(m[1]);
  }
  /* `export { A, B as C }` without `from`: the local binding decides. With `from` it is a re-export, followed elsewhere. */
  for (const m of src.matchAll(/\bexport\s*\{([^}]*)\}(\s*from\b)?/g)) {
    if (m[2]) continue;
    for (const part of m[1].split(",")) {
      if (/^\s*type\s/.test(part)) continue;
      const [local, exported] = part.trim().split(/\s+as\s+/).map((one) => one.trim());
      if (!local || !/^[A-Za-z_$][\w$]*$/.test(local)) continue;
      if (!localIsComponent(src, local)) continue;
      const out = exported ?? local;
      if (out === "default") {
        if (ok(local)) defaultName = local;
      } else if (ok(out)) named.add(out);
    }
  }
  const fn = /\bexport\s+default\s+(?:async\s+)?function\s*\*?\s*([A-Z][\w$]*)/.exec(src);
  if (fn && ok(fn[1])) defaultName = fn[1];
  const cls = /\bexport\s+default\s+class\s+([A-Z][\w$]*)\s+extends\s+(?:React\.)?(?:Pure)?Component\b/.exec(src);
  if (cls && ok(cls[1])) defaultName = cls[1];
  const wrapped = /\bexport\s+default\s+(?:React\.)?(?:memo|forwardRef)\s*(?:<[^()]*>)?\s*\(\s*(?:function\s+)?([A-Z][\w$]*)/.exec(src);
  if (wrapped && ok(wrapped[1])) defaultName = wrapped[1];
  /* `export default observer(Panel)`, `export default withAuth(Panel)`: the same wrapper idea with any wrapper's name. */
  const defaultCall = /\bexport\s+default\s+([^;\n]{1,240})/.exec(src);
  const wrappedName = defaultCall ? wrappedComponent(defaultCall[1], src, new Set()) : null;
  if (wrappedName !== null && defaultName === null) defaultName = wrappedName;
  const plain = /\bexport\s+default\s+([A-Z][\w$]*)\s*(?:;|\n|$)/.exec(src);
  if (plain && ok(plain[1]) && localIsComponent(src, plain[1])) defaultName = plain[1];
  return { named: [...named], defaultName };
}

/** The exported component names of a file, the default export's name included: what the registry lists for it. */
export function exportedComponents(text) {
  const { named, defaultName } = componentExports(text);
  return defaultName !== null && !named.includes(defaultName) ? [...named, defaultName] : named;
}

/** A file that is never a part of the design: tests, build output, dependencies, native tool caches, the canvas itself. */
export function isNeverDesign(rel) {
  return /(^|\/)(design-canvas|node_modules|\.next|__tests__|Pods|\.expo|\.dart_tool|\.gradle)\//.test(rel) || /\.(test|spec)\.[^/]+$/.test(rel);
}

/**
 * Is this a file the TSX readers above read (`.tsx`, `.jsx`)? Every other language's parts come from the platform adapter's
 * `sourceIndex` (`components.mjs`).
 */
export function isTsxSource(file) {
  return /\.(tsx|jsx)$/.test(String(file));
}
