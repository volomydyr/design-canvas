/**
 * design-canvas — the adapter of a Vue 3 app (Vue Router, or Nuxt's file routes), built by Vite. The shared parts are in
 * web-react.mjs (`frameworkAdapter`); this file says how Vue writes them:
 *
 *   options       `<n>-<name>.vue`, one component per option taking `state` and `props`; its normal `<script>` block exports
 *                 `option`, `states` and, for a whole page, `page`; the registry is design-canvas/generated/explore.vue.ts
 *   slot          `<CanvasSlot name="<slug>/<question>" :props="{ ... }"><!-- design-canvas:local -->` ... `</CanvasSlot><!-- ... -->`,
 *                 imported in the file's `<script setup>` from design-canvas/project/canvas-slot.vue
 *   page slot     the same component named `*page` around `<RouterView />` (Nuxt: `<NuxtPage />`)
 *   routes        Vue Router `path:` entries (children joined), Nuxt `pages/**.vue`
 *   lintOption    the .tsx check's rules on the SFC (`markupLint`), parsed by the project's own `vue/compiler-sfc` when installed
 *   specimen      generated/system.ts: each variant as `h(Part, props, () => children)`, which project/system.tsx takes in
 *   parts         each `.vue` file, by Vue's own name for it: `defineOptions({ name })` or the default export's `name`, else the
 *                 file's base name (the `__name` Vite's Vue plugin gives a `<script setup>` component), as the Vue owner reader
 *                 reports it on a page
 */
import { baseName, filesUnder, frameworkAdapter, LOCAL, markupLint, objectRoutes, optionRecord, PAGE_SLOT, projectModule, readSource, scriptImport, sfcBlocks, specimenText } from "./web-react.mjs";

const SLOT_FILE = "canvas-slot.vue";

/* Components Vue and its router register for every template: no import names them. */
const BUILT_IN = new Set(["Transition", "TransitionGroup", "KeepAlive", "Teleport", "Suspense", "Component", "RouterLink", "RouterView", "NuxtLink", "NuxtPage", "ClientOnly"]);

/** An option file's parts: its top-level template (nested `<template>` tags inside it kept), its scripts, the normal script's exports. */
function split(text) {
  const scripts = sfcBlocks(text, ["script"]);
  const start = text.search(/<template(?:\s[^>]*)?>/);
  const end = text.lastIndexOf("</template>");
  const markup = start >= 0 && end > start ? [{ code: text.slice(text.indexOf(">", start) + 1, end), at: text.indexOf(">", start) + 1 }] : [];
  const setup = scripts.filter((one) => /\bsetup\b/.test(one.attrs));
  const normal = scripts.find((one) => !/\bsetup\b/.test(one.attrs)) ?? null;
  const problems = setup
    .filter((one) => /\bexport\s+const\s+(?:option|states|page)\b/.test(one.code))
    .map((one) => ({ at: one.at, line: "`<script setup>` cannot export: put `option`, `states` and `page` in a normal <script> block beside it" }));
  return { markup, scripts, module: normal, problems };
}

const VUE_LINT = markupLint({
  split,
  expression: (text) => text.replace(/\{\{[\s\S]*?\}\}/g, " "),
  tagCheck: (tag, known) => (/^[A-Z]/.test(tag.name) && !BUILT_IN.has(tag.name) && !known.has(tag.name.split(".")[0]) ? `<${tag.name}> is not imported from anywhere` : null),
  compile: (text, file, root) => {
    const compiler = projectModule(root, ["vue/compiler-sfc", "@vue/compiler-sfc"]);
    if (!compiler?.parse) return [];
    return (compiler.parse(text, { filename: file }).errors ?? []).map((error) => ({ line: error.loc?.start?.line ?? 1, message: String(error.message ?? error).split("\n")[0] }));
  },
  exportsWhere: "a normal <script> block",
});

/** A recorded child as Vue's `h` writes it: words as they are, an icon as its component. */
const childOf = (child, icon) => (typeof child === "string" ? JSON.stringify(child) : `h(${icon(child.i)}${child.k ? `, { class: ${JSON.stringify(child.k)} }` : ""})`);
const SPECIMEN = {
  head: ['import { h } from "vue";', 'import type { SystemDeclaration } from "../core/system";'],
  type: "SystemDeclaration",
  importPart: (set, n, spec) => `import Part${n} from ${JSON.stringify(spec)};`,
  draw: ({ part, props, children, icon }) =>
    `h(${part}, { ...${props}, ...state }${children.length ? `, () => [${children.map((one) => childOf(one, icon)).join(", ")}]` : ""})`,
};
const importLine = (spec) => `import CanvasSlot from ${JSON.stringify(spec)}; // ${LOCAL}`;

export const VUE = {
  kind: "vue",
  label: "Vue",
  option: optionRecord(".vue", { file: "generated/explore.vue.ts", component: { from: "vue", name: "Component", type: "Component" }, keepExt: true }),
  slot: {
    file: SLOT_FILE,
    imports: (spec) => [importLine(spec)],
    open: (name) => `<CanvasSlot name="${name}" :props="{ <the values the options need> }"><!-- ${LOCAL} -->`,
    close: () => `</CanvasSlot><!-- ${LOCAL} -->`,
  },
  page: {
    file: SLOT_FILE,
    open: `<CanvasSlot name="${PAGE_SLOT}"><!-- ${LOCAL} -->`,
    closeInside: `</CanvasSlot><!-- ${LOCAL} -->`,
    importLine,
    /* The import goes into `<script setup>`: a component with none has no place for it, and the lines are a to-do. */
    addImport: (text, line) => scriptImport(text, line, /^\s*<script\b[^>]*\bsetup\b[^>]*>\s*$/),
    has: (text) => /<CanvasSlot name="\*page"><!-- design-canvas:local -->/.test(text) && /canvas-slot\.vue["'];?\s*\/\/ design-canvas:local/.test(text),
  },
  outlet: { exts: [".vue"], line: /^\s*<(RouterView|router-view|NuxtPage)\b[^>]*?(?:\/>|>\s*<\/\1>)\s*$/, words: "<RouterView />" },
  stubs({ explore, specimen }) {
    if (!explore && !specimen) return { files: [], pageSlot: false };
    return {
      files: [
        { path: "design-canvas/project/canvas-slot.vue", from: "stubs/web/canvas-slot.vue" },
        { path: "design-canvas/project/system-specimen.vue", from: "stubs/web/system-specimen.vue" },
        { path: "design-canvas/generated/explore.vue.ts", from: "stubs/web/generated-explore.vue.ts", overwrite: false },
      ],
      pageSlot: true,
    };
  },
  routes(root, found) {
    const app = found.appDir && found.appDir !== "." ? `${found.appDir}/` : "";
    const routes = [];
    for (const file of filesUnder(root, `${app}src`, [".ts", ".js", ".mjs", ".vue"])) {
      const text = readSource(root, file);
      if (/from\s+["']vue-router["']/.test(text)) for (const route of objectRoutes(text)) routes.push({ route, file });
    }
    /* Nuxt: every page file is a route; `index` is its folder, `[id]` a dynamic segment. */
    for (const file of filesUnder(root, `${app}pages`, [".vue"])) {
      const parts = file.slice(`${app}pages/`.length).replace(/\.vue$/, "").split("/");
      if (parts[parts.length - 1] === "index") parts.pop();
      routes.push({ route: `/${parts.join("/")}`, file });
    }
    return routes;
  },
  kit: () => ["types.ts", "system.ts"],
  lintOption: VUE_LINT,
  specimenSource: (sets, ctx) => ({ file: "generated/system.ts", text: specimenText(SPECIMEN, sets, ctx) }),
  parts: {
    exts: [".vue"],
    isPart: (file) => file.endsWith(".vue"),
    name: (file, text) =>
      /defineOptions\(\s*\{[^}]*?\bname\s*:\s*["'`]([^"'`]+)["'`]/.exec(text)?.[1] ??
      /export\s+default\s+(?:defineComponent\(\s*)?\{[^}]*?\bname\s*:\s*["'`]([^"'`]+)["'`]/.exec(text)?.[1] ??
      baseName(file, ".vue"),
  },
};

export default frameworkAdapter(VUE);
