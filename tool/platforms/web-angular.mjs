/**
 * design-canvas — the adapter of an Angular app (standalone components, the Angular router), built by the Angular CLI. The shared
 * parts are in web-react.mjs (`frameworkAdapter`); this file says how Angular writes them:
 *
 *   options       `<n>-<name>.ts`, a standalone component per option (its default export) with inputs `state` and `props`; the
 *                 file also exports `option`, `states` and, for a whole page, `page`; the registry is
 *                 design-canvas/generated/explore.angular.ts
 *   slot          `<canvas-slot name="<slug>/<question>" [props]="{ ... }"><!-- design-canvas:local -->` ...
 *                 `</canvas-slot><!-- ... -->` in the template, and in the component's file the import plus `CanvasSlot,` inside
 *                 its `imports: [` list, each a marked line
 *   page slot     the same element named `*page` around `<router-outlet />` in the root component's template file
 *   routes        `path:` entries of `Routes` arrays (children joined; redirects and `**` left out)
 *   lintOption    the .tsx check's rules on the component and its template (`markupLint`), parsed by the project's TypeScript
 *   specimen      generated/system.angular.ts: each variant as `{ component, inputs, text }`, which project/system.angular.ts
 *                 takes in
 *   parts         each `@Component` class by its name without a leading `_` (as the Angular owner reader names it), with its
 *                 selector tag as an alias (`app-button`: what a production build's page names the part by)
 *
 * The specimen and its sets live in Angular's own files (design-canvas/project/system-specimen.angular.ts and system.angular.ts):
 * an Angular build type-checks what it imports, and core/system.ts names React's types.
 */
import path from "node:path";

import { filesUnder, frameworkAdapter, LOCAL, markupLint, objectRoutes, optionRecord, PAGE_SLOT, projectModule, readSource, specimenText } from "./web-react.mjs";

const SLOT_FILE = "canvas-slot.angular.ts";

/**
 * An option file's parts: the whole file is its script and module; its markup is the `template:` of its `@Component`, or the file
 * `templateUrl` names (its problems then point at that line). A default-exported component with a `state` input is required.
 */
function split(text, file) {
  const problems = [];
  const inline = /\btemplate\s*:\s*`([\s\S]*?)`/.exec(text);
  const url = /\btemplateUrl\s*:\s*["'`]([^"'`]+)["'`]/.exec(text);
  /* A template file's lines are read on one line, so each of its problems names the templateUrl line. */
  const markup = inline ? [{ code: inline[1], at: inline.index + inline[0].indexOf("`") + 1 }] : url ? [{ code: readSource(path.dirname(file), url[1]).replace(/\n/g, " "), at: url.index }] : [];
  if (!/\bexport\s+default\s+class\b/.test(text)) problems.push({ at: 0, line: "exports no default component: the option is the file's `export default class`, a standalone component" });
  else if (!/@Input\([^)]*\)\s*state\b|\bstate\s*=\s*input\b/.test(text)) problems.push({ at: text.search(/\bexport\s+default\s+class\b/), line: "the component takes no `state` input: the slot hands each option the state it draws" });
  return { markup, scripts: [{ code: text, at: 0 }], module: { code: text, at: 0 }, problems };
}

/** The components an `@Component` lists in its `imports: [...]`, each with where it is named. */
function listed(text) {
  const list = /@Component\s*\(\s*\{[\s\S]*?\bimports\s*:\s*\[([^\]]*)\]/.exec(text);
  if (!list) return [];
  const start = list.index + list[0].length - list[1].length - 1;
  return [...list[1].matchAll(/[A-Za-z_$][\w$]*/g)].map((one) => ({ name: one[0], at: start + one.index }));
}

const ANGULAR_LINT = markupLint({
  split,
  expression: (text) => text.replace(/\{\{[\s\S]*?\}\}/g, " ").replace(/@(?:if|else if|else|for|switch|case|default|empty|defer|placeholder|loading|error)\b\s*(?:\([^)]*\))?\s*\{/g, " ").replace(/[{}]/g, " "),
  listed,
  compile: (text, file, root) => {
    const ts = projectModule(root, ["typescript"]);
    if (typeof ts?.transpileModule !== "function") return [];
    const out = ts.transpileModule(text, { fileName: file, reportDiagnostics: true, compilerOptions: { experimentalDecorators: true, target: ts.ScriptTarget?.ES2022 } });
    return (out.diagnostics ?? []).map((one) => ({
      line: one.file && one.start !== undefined ? one.file.getLineAndCharacterOfPosition(one.start).line + 1 : 1,
      message: ts.flattenDiagnosticMessageText(one.messageText, " "),
    }));
  },
});

/** The class a part's file exports under its part name, as written: the index names `_Button` as `Button` (the owner reader's name). */
const classOf = (root, set) => {
  const name = String(set.part ?? "").replace(/\W/g, "");
  const written = new RegExp(`export\\s+(?:default\\s+)?class\\s+(_*${name})\\b`).exec(readSource(root, set.source))?.[1];
  return written ?? set.part;
};
const specimenOf = (root) => ({
  head: ['import type { SystemDeclaration } from "../project/system-specimen.angular";'],
  type: "SystemDeclaration",
  importPart: (set, n, spec) => `import { ${classOf(root, set)} as Part${n} } from ${JSON.stringify(spec.replace(/\.ts$/, ""))};`,
  /* Words only: an icon inside a part is no projected text, so that variant keeps the picture cut from its screen. */
  draw: ({ part, props, children }) =>
    children.some((one) => typeof one !== "string")
      ? null
      : `{ component: ${part}, inputs: { ...${props}, ...state }${children.length ? `, text: ${JSON.stringify(children.join(""))}` : ""} }`,
});
const tsImport = (spec) => `import { CanvasSlot } from ${JSON.stringify(spec.replace(/\.ts$/, ""))}; // ${LOCAL}`;
const LISTED = `CanvasSlot, // ${LOCAL}`;
/** The component file beside a template: `app.component.html` -> `app.component.ts`. */
const componentOf = (file) => file.replace(/\.html$/, ".ts");

/**
 * The component file with the slot imported: the import after the last import statement, and `CanvasSlot,` as the first entry of
 * an `imports: [` list that ends its line. Null when there is no such list (one written on one line has no place for an added
 * line), so the installer prints the lines as a to-do.
 */
function addImport(text, line) {
  const lines = text.split("\n");
  const list = lines.findIndex((one) => /\bimports\s*:\s*\[\s*$/.test(one));
  if (list < 0) return null;
  let last = -1;
  for (let at = 0; at < list; at += 1) if (/^\s*import\b.*["'];?\s*$|^\s*\}\s*from\s*["'][^"']+["'];?\s*$/.test(lines[at])) last = at;
  const indent = /^\s*/.exec(lines[list + 1] ?? "")[0] || `${/^\s*/.exec(lines[list])[0]}  `;
  lines.splice(list + 1, 0, `${indent}${LISTED}`);
  lines.splice(last + 1, 0, line);
  return lines.join("\n");
}
const hasImport = (text) => /canvas-slot\.angular["'];?\s*\/\/ design-canvas:local/.test(text) && /^\s*CanvasSlot,\s*\/\/ design-canvas:local\s*$/m.test(text);

export const ANGULAR = {
  kind: "angular",
  label: "Angular",
  option: optionRecord(".ts", { file: "generated/explore.angular.ts", component: { from: "@angular/core", name: "Type", type: "Type<unknown>" }, keepExt: false }),
  slot: {
    file: SLOT_FILE,
    imports: (spec) => [tsImport(spec), LISTED],
    open: (name) => `<canvas-slot name="${name}" [props]="{ <the values the options need> }"><!-- ${LOCAL} -->`,
    close: () => `</canvas-slot><!-- ${LOCAL} -->`,
  },
  page: {
    file: SLOT_FILE,
    open: `<canvas-slot name="${PAGE_SLOT}"><!-- ${LOCAL} -->`,
    closeInside: `</canvas-slot><!-- ${LOCAL} -->`,
    importLine: tsImport,
    importText: (spec) => `In the component's file, also marked: ${tsImport(spec)}, and ${LISTED} inside its imports: [ list`,
    importInto: componentOf,
    addImport,
    has: (text) => /<canvas-slot name="\*page"><!-- design-canvas:local -->/.test(text),
    hasImport,
    importTodo: (line) => `import the canvas's slot into the root component, on lines that never reach a commit: ${line}, and ${LISTED} as the first entry of its imports: [ list, on a line of its own`,
  },
  outlet: { exts: [".html"], line: /^\s*<router-outlet\b[^>]*?(?:\/>|>\s*<\/router-outlet>)\s*$/, words: "<router-outlet />" },
  stubs({ explore, specimen }) {
    if (!explore && !specimen) return { files: [], pageSlot: false };
    return {
      files: [
        { path: "design-canvas/project/canvas-slot.angular.ts", from: "stubs/web/canvas-slot.angular.ts" },
        { path: "design-canvas/project/system-specimen.angular.ts", from: "stubs/web/system-specimen.angular.ts" },
        { path: "design-canvas/project/system.angular.ts", from: "stubs/web/project-system.angular.starter.ts", overwrite: false },
        { path: "design-canvas/generated/explore.angular.ts", from: "stubs/web/generated-explore.angular.ts", overwrite: false },
        { path: "design-canvas/generated/system.angular.ts", from: "stubs/web/generated-system.angular.ts", overwrite: false },
      ],
      pageSlot: true,
    };
  },
  routes(root, found) {
    const app = found.appDir && found.appDir !== "." ? `${found.appDir}/` : "";
    const routes = [];
    for (const file of filesUnder(root, `${app}src`, [".ts"])) {
      const text = readSource(root, file);
      if (/from\s+["']@angular\/router["']/.test(text) && /\bpath\s*:/.test(text)) for (const route of objectRoutes(text)) routes.push({ route, file: path.posix.normalize(file) });
    }
    return routes;
  },
  kit: () => ["types.ts", "system.ts"],
  lintOption: ANGULAR_LINT,
  specimenSource: (sets, ctx) => ({ file: "generated/system.angular.ts", text: specimenText(specimenOf(ctx.root), sets, ctx) }),
  parts: {
    exts: [".ts"],
    isPart: (file, text) => file.endsWith(".ts") && /@Component\s*\(/.test(text),
    name: (file, text) => /export\s+(?:default\s+)?class\s+_*([A-Za-z]\w*)/.exec(text)?.[1] ?? null,
    aliases: (text) => {
      const selector = /\bselector\s*:\s*["'`]([^"'`]+)["'`]/.exec(text)?.[1] ?? "";
      return selector.split(",").map((one) => one.trim()).filter((one) => /^[a-z][a-z0-9]*-[a-z0-9-]*$/.test(one));
    },
  },
};

export default frameworkAdapter(ANGULAR);
