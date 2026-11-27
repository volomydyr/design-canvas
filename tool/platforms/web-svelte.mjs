/**
 * design-canvas — the adapter of a Svelte 5 app (SvelteKit, svelte-spa-router, or no router), built by Vite. The shared parts are
 * in web-react.mjs (`frameworkAdapter`); this file says how Svelte writes them:
 *
 *   options       `<n>-<name>.svelte`, one component per option taking `state` and `props`; its `<script module>` exports
 *                 `option`, `states` and, for a whole page, `page`; the registry is design-canvas/generated/explore.svelte.ts
 *   slot          `<CanvasSlot name="<slug>/<question>" props={{ ... }}><!-- design-canvas:local -->` ... `</CanvasSlot><!-- ... -->`,
 *                 imported in the component's `<script>` from design-canvas/project/canvas-slot.svelte
 *   page slot     the same component named `*page` around the root layout's `{@render children()}` (or `<slot />`), or
 *                 svelte-spa-router's `<Router ... />`
 *   routes        SvelteKit `src/routes/**\/+page.svelte`; svelte-spa-router's route keys, as hash addresses (`/#/settings`)
 *   lintOption    the .tsx check's rules on the component (`markupLint`), parsed by the project's own `svelte/compiler` when installed
 *   specimen      generated/system.ts: each variant as `{ component, props }`, its words as a `children` snippet
 *   parts         each `.svelte` file by its base name, as the Svelte owner reader names it; a SvelteKit route file (`+page`,
 *                 `+layout`, `+error`) by its route (`/trips/[id]`). Svelte hands no props over, so its variants come from cuts.
 */
import { baseName, filesUnder, frameworkAdapter, LOCAL, markupLint, optionRecord, PAGE_SLOT, projectModule, readSource, scriptImport, sfcBlocks, specimenText, without } from "./web-react.mjs";

const SLOT_FILE = "canvas-slot.svelte";

const isModule = (attrs) => /\bmodule\b|context\s*=\s*["']module["']/.test(attrs);
/** An option file's parts: its markup (the file without its scripts and styles), its scripts, the module script's exports. */
function split(text) {
  const scripts = sfcBlocks(text, ["script"]);
  const styles = sfcBlocks(text, ["style"]);
  const markup = without(text, [...scripts, ...styles]);
  const problems = scripts
    .filter((one) => !isModule(one.attrs) && /\bexport\s+const\s+(?:option|states|page)\b/.test(one.code))
    .map((one) => ({ at: one.at, line: "the component's own <script> cannot export the option's words: put `option`, `states` and `page` in <script module>" }));
  return { markup: [{ code: markup, at: 0 }], scripts, module: scripts.find((one) => isModule(one.attrs)) ?? null, problems };
}

/** Text with Svelte's `{...}` expressions and blocks taken out, nested braces included. */
function withoutExpressions(text) {
  let out = text;
  for (let before = ""; before !== out; ) {
    before = out;
    out = out.replace(/\{[^{}]*\}/g, " ");
  }
  return out;
}

const SVELTE_LINT = markupLint({
  split,
  expression: withoutExpressions,
  tagCheck: (tag, known) => (/^[A-Z]/.test(tag.name) && !known.has(tag.name.split(".")[0]) ? `<${tag.name}> is not imported from anywhere` : null),
  compile: (text, file, root) => {
    const compiler = projectModule(root, ["svelte/compiler"]);
    if (typeof compiler?.parse !== "function") return [];
    try {
      compiler.parse(text, { filename: file, modern: true });
      return [];
    } catch (error) {
      return [{ line: error.start?.line ?? error.position?.[0] ?? 1, message: String(error.message ?? error).split("\n")[0] }];
    }
  },
  exportsWhere: "<script module>",
});

const SPECIMEN = {
  head: [
    'import { createRawSnippet } from "svelte";',
    'import type { SystemDeclaration } from "../core/system";',
    "/* A part's words as the `children` snippet it renders. */",
    "const text = (words: string) => createRawSnippet(() => ({ render: () => `<span>${words.replace(/&/g, \"&amp;\").replace(/</g, \"&lt;\")}</span>` }));",
  ],
  type: "SystemDeclaration",
  importPart: (set, n, spec) => `import Part${n} from ${JSON.stringify(spec)};`,
  /* Words only: an icon inside a part has no snippet here, so that variant keeps the picture cut from its screen. */
  draw: ({ part, props, children }) =>
    children.some((one) => typeof one !== "string")
      ? null
      : `{ component: ${part}, props: { ...${props}, ...state${children.length ? `, children: text(${JSON.stringify(children.join(""))})` : ""} } }`,
};
const importLine = (spec) => `import CanvasSlot from ${JSON.stringify(spec)}; // ${LOCAL}`;

/** The keys of a svelte-spa-router route map (`"/settings": Settings`), as the hash addresses the app is opened at. */
function hashRoutes(text) {
  return [...text.matchAll(/(["'])(\/[^"'\n]*)\1\s*:/g)].map((one) => one[2]).filter((key) => !key.includes("*")).map((key) => (key === "/" ? "/" : `/#${key}`));
}

export const SVELTE = {
  kind: "svelte",
  label: "Svelte",
  option: optionRecord(".svelte", { file: "generated/explore.svelte.ts", component: { from: "svelte", name: "Component", type: "Component<any>" }, keepExt: true }),
  slot: {
    file: SLOT_FILE,
    imports: (spec) => [importLine(spec)],
    open: (name) => `<CanvasSlot name="${name}" props={{ <the values the options need> }}><!-- ${LOCAL} -->`,
    close: () => `</CanvasSlot><!-- ${LOCAL} -->`,
  },
  page: {
    file: SLOT_FILE,
    open: `<CanvasSlot name="${PAGE_SLOT}"><!-- ${LOCAL} -->`,
    closeInside: `</CanvasSlot><!-- ${LOCAL} -->`,
    importLine,
    /* The import goes into the instance script, never the module one; a component with none has no place for it. */
    addImport: (text, line) => scriptImport(text, line, /^\s*<script(?![^>]*\b(?:module|context=["']module["']))[^>]*>\s*$/),
    has: (text) => /<CanvasSlot name="\*page"><!-- design-canvas:local -->/.test(text) && /canvas-slot\.svelte["'];?\s*\/\/ design-canvas:local/.test(text),
  },
  outlet: { exts: [".svelte"], line: /^\s*(?:\{@render children\??\.?\(\)\}|<slot\s*\/>|<Router\b[^>]*\/>)\s*$/, words: "{@render children()}" },
  stubs({ explore, specimen }) {
    if (!explore && !specimen) return { files: [], pageSlot: false };
    return {
      files: [
        { path: "design-canvas/project/canvas-slot.svelte", from: "stubs/web/canvas-slot.svelte" },
        { path: "design-canvas/project/system-specimen.svelte", from: "stubs/web/system-specimen.svelte" },
        { path: "design-canvas/generated/explore.svelte.ts", from: "stubs/web/generated-explore.svelte.ts", overwrite: false },
      ],
      pageSlot: true,
    };
  },
  routes(root, found) {
    const app = found.appDir && found.appDir !== "." ? `${found.appDir}/` : "";
    const routes = [];
    /* SvelteKit: each +page.svelte is a route of its folders; `(group)` folders vanish, `[id]` is a dynamic segment. */
    for (const file of filesUnder(root, `${app}src/routes`, ["+page.svelte"])) {
      const parts = file.slice(`${app}src/routes/`.length).split("/").slice(0, -1).filter((one) => !/^\(.*\)$/.test(one));
      routes.push({ route: `/${parts.join("/")}`, file });
    }
    for (const file of filesUnder(root, `${app}src`, [".js", ".ts", ".mjs", ".svelte"])) {
      const text = readSource(root, file);
      if (/from\s+["']svelte-spa-router(?:\/wrap)?["']/.test(text)) for (const route of hashRoutes(text)) routes.push({ route, file });
    }
    return routes;
  },
  kit: () => ["types.ts", "system.ts"],
  lintOption: SVELTE_LINT,
  specimenSource: (sets, ctx) => ({ file: "generated/system.ts", text: specimenText(SPECIMEN, sets, ctx) }),
  parts: {
    exts: [".svelte"],
    isPart: (file) => file.endsWith(".svelte"),
    name: (file) => {
      const route = /(?:^|\/)src\/routes\/(.*?)\/?\+(?:page|layout|error)\.svelte$/.exec(file);
      if (!route) return baseName(file, ".svelte");
      const parts = route[1].split("/").filter((one) => one && !/^\(.*\)$/.test(one));
      return `/${parts.join("/")}`;
    },
  },
};

export default frameworkAdapter(SVELTE);
