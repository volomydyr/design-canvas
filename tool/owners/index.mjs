/**
 * design-canvas — the owner readers: per web stack, how the page tells which component created an element. drawn-parts.mjs
 * measures a shot over one reader's answers; the stack record names the reader (`stack.ownerReader`, tool/stack.mjs).
 *
 *   readerNameOf(stack) -> name                the stack's reader, "react" when there is no stack (today's)
 *   ownerReader(name = "react") -> factory     the reader file's default export, sent into the page as its source text
 *
 * A reader is the file `tool/owners/<name>.js`, one of OWNER_READERS. Its default export takes `{ project, builtName }` and
 * answers recordOf, owners, idOf, sourceOf and handed (the contract is written out in react.js; `handed` is also given the
 * instance's first element, which a reader with no props to read, Svelte's, reads instead). A reader whose file is not
 * there reads as the DOM reader, which reads any page by its classes, except React's, which every page was read with before the
 * readers were split; a name outside the list is refused. A page the framework's reader finds no records on (a production build)
 * is read again by the DOM reader (`drawnParts` in drawn-parts.mjs, `fallbackReaderOf`).
 */
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

/** The readers a stack may name, as project-settings.mjs accepts them. */
export const OWNER_READERS = ["react", "vue", "svelte", "angular", "dom"];

/** The folder the reader files are in. */
export const OWNERS_DIR = path.dirname(fileURLToPath(import.meta.url));

/** The reader a stack record names; "react" for no stack (a caller that passes none keeps today's reading). */
export const readerNameOf = (stack) => stack?.ownerReader ?? "react";

const loaded = new Map();

/** The reader a page is read with again when `name`'s finds no records on it: the DOM reader for a framework's, else none. */
export const fallbackReaderOf = (name) => (name === "react" || name === "dom" ? null : "dom");

/** The reader factory of one name: its file's default export. */
export async function ownerReader(name = "react", { dir = OWNERS_DIR } = {}) {
  if (!OWNER_READERS.includes(name)) throw new Error(`No owner reader named "${name}": one of ${OWNER_READERS.join(", ")}`);
  const file = path.join(dir, `${name}.js`);
  const used = existsSync(file) ? file : path.join(dir, name === "react" ? "react.js" : "dom.js");
  if (!loaded.has(used)) loaded.set(used, import(pathToFileURL(used).href).then((one) => one.default));
  return loaded.get(used);
}
