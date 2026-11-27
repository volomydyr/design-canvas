#!/usr/bin/env node
/**
 * Builds the prebuilt canvas tool into tool/app/dist/, which is committed: every project runs these same bytes, and nothing
 * is built on a user's machine.
 *
 *   node tool/app/build.mjs            write dist/
 *   node tool/app/build.mjs --check    build into a scratch folder and compare with dist/: exit 1 on any difference
 *
 * dist/canvas.js     the viewer (src/main.tsx over core/ and tool/canvas-page.tsx), React bundled in, `next/navigation`
 *                    replaced by src/next-navigation.ts
 * dist/canvas.css    the viewer's classes, compiled the way the reference host compiled them: Tailwind 3 under the host's theme
 *                    pieces and global CSS (tool/design-ref/host-theme.mjs), exactly the reference build's pipeline
 * dist/font.css, dist/inter.woff2
 *                    the host's font setup, as the reference build has it (the canvas text itself asks for a family that this
 *                    does not register, so it draws in the system face, as it did in the host)
 * dist/api.mjs       the comments and shots routes for tool/serve.mjs (src/api.ts over the same core files)
 * dist/handoff.mjs   the Hand Off prompt (core/handoff.ts) and `allScreens` (core/types.ts), for tool/wait-handoff.mjs, which
 *                    builds the prompt from the review file with the core's own wording
 *
 * Needs the skill's own dependencies once (`npm install` at the skill root).
 */
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import esbuild from "esbuild";
import postcss from "postcss";
import tailwind from "tailwindcss";

import { FONT_CSS, GLOBAL_CSS, PLUGINS, THEME } from "../design-ref/host-theme.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SKILL = path.resolve(HERE, "..", "..");
export const DIST = path.join(HERE, "dist");
/** Where the server serves the files of dist/ (`tool/serve.mjs`). */
export const ASSETS = "/_canvas";

/**
 * The viewer reads its environment from the page. The core asks `process.env` whether it runs in a production build
 * (`canvasHidden` in core/types.ts), which a Next build answered at build time. One bundle serves both, so each core file
 * gets a `process` of its own whose `env` is what the server put on the page (`window.__DESIGN_CANVAS_ENV__`). React keeps the
 * build-time value: its production build, which draws the same and runs faster on a canvas of many frames.
 */
const pageEnv = {
  name: "page-env",
  setup(build) {
    build.onLoad({ filter: /[\\/](core[\\/][^\\/]+|tool[\\/]canvas-page)\.tsx?$/ }, (args) => ({
      contents: `const process = { env: (globalThis as any).__DESIGN_CANVAS_ENV__ ?? {} };\n${readFileSync(args.path, "utf8")}`,
      loader: args.path.endsWith(".tsx") ? "tsx" : "ts",
    }));
  },
};

/**
 * tool/canvas-page.tsx is written for where the install puts it, beside `core/` in a project's `design-canvas/` folder; in the
 * skill the core is one folder up from it.
 */
const pageBesideCore = {
  name: "page-beside-core",
  setup(build) {
    build.onResolve({ filter: /^\.\/core\// }, (args) =>
      path.basename(args.importer) === "canvas-page.tsx"
        ? build.resolve(`./${args.path.slice(2)}`, { kind: args.kind, resolveDir: SKILL })
        : undefined,
    );
  },
};

/* The page is compiled with these settings only: a tsconfig.json placed in the skill folder (Claude Code writes one there for
   mods when the folder is loaded with --plugin-dir) must never change how the page compiles. */
const OWN_TSCONFIG = { compilerOptions: {} };

export async function build(out = DIST) {
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });

  await esbuild.build({
    absWorkingDir: SKILL,
    tsconfigRaw: OWN_TSCONFIG,
    entryPoints: [path.join(HERE, "src", "main.tsx")],
    bundle: true,
    outfile: path.join(out, "canvas.js"),
    format: "iife",
    jsx: "automatic",
    target: "es2020",
    /* Names are kept: a minified name is any two letters, and the skill's own text checks read every committed file. */
    minifyWhitespace: true,
    minifySyntax: true,
    alias: { "next/navigation": path.join(HERE, "src", "next-navigation.ts") },
    define: { "process.env.NODE_ENV": JSON.stringify("production") },
    /* The bundle names each package file by its path from the skill. Following a linked node_modules to where it really is
       would write that place into the bundle, and the same sources would build differently in another folder. */
    preserveSymlinks: true,
    plugins: [pageBesideCore, pageEnv],
    logLevel: "warning",
  });

  await esbuild.build({
    absWorkingDir: SKILL,
    tsconfigRaw: OWN_TSCONFIG,
    entryPoints: [path.join(HERE, "src", "api.ts")],
    bundle: true,
    outfile: path.join(out, "api.mjs"),
    format: "esm",
    platform: "node",
    target: "node18",
    logLevel: "warning",
  });

  /* The tools run under bare node, so the core's hand-off wording reaches them as a plain module rather than a second copy. */
  await esbuild.build({
    absWorkingDir: SKILL,
    tsconfigRaw: OWN_TSCONFIG,
    stdin: {
      contents:
        'export { handoffPrompt, replyPrompt, requestClosing, requestDone, requestProblem, requestPrompt } from "./core/handoff";\nexport { allScreens, twinPlan } from "./core/types";\n',
      resolveDir: SKILL,
      sourcefile: "handoff-entry.ts",
      loader: "ts",
    },
    bundle: true,
    outfile: path.join(out, "handoff.mjs"),
    format: "esm",
    platform: "node",
    target: "node18",
    logLevel: "warning",
  });

  const config = {
    content: [
      path.join(SKILL, "core", "**", "*.{ts,tsx}"),
      `!${path.join(SKILL, "core", "**", "__tests__", "**")}`,
      path.join(SKILL, "tool", "canvas-page.tsx"),
      path.join(HERE, "src", "**", "*.{ts,tsx}"),
    ],
    darkMode: ["class"],
    // The classes the host's root layout put on <html> and <body>, which its own content globs compiled.
    safelist: ["h-full", "w-full", "overflow-hidden", "antialiased"],
    theme: THEME,
    plugins: PLUGINS,
  };
  const css = await postcss([tailwind(config)]).process(`@tailwind base;\n@tailwind components;\n@tailwind utilities;\n${GLOBAL_CSS}`, { from: undefined });
  writeFileSync(path.join(out, "canvas.css"), css.css);

  copyFileSync(path.join(SKILL, "node_modules", "@fontsource-variable", "inter", "files", "inter-latin-wght-normal.woff2"), path.join(out, "inter.woff2"));
  writeFileSync(path.join(out, "font.css"), FONT_CSS(`${ASSETS}/inter.woff2`));
  /* The Settings menu's small surprise: its photos, served from dist/ like the font. */
  for (const name of readdirSync(path.join(HERE, "easter"))) if (name.endsWith(".webp")) copyFileSync(path.join(HERE, "easter", name), path.join(out, name));
  return out;
}

/** The files of two builds that differ, or are in one only. */
export function differences(a, b) {
  const names = [...new Set([...readdirSync(a), ...readdirSync(b)])].sort();
  return names.filter((name) => {
    try {
      return !readFileSync(path.join(a, name)).equals(readFileSync(path.join(b, name)));
    } catch {
      return true;
    }
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.includes("--check")) {
    const scratch = mkdtempSync(path.join(tmpdir(), "canvas-build-"));
    try {
      await build(scratch);
      const changed = differences(scratch, DIST);
      if (changed.length) {
        console.error(`build: dist/ is not what the sources build: ${changed.join(", ")} (run node tool/app/build.mjs)`);
        process.exit(1);
      }
      console.log("build: dist/ matches the sources");
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  } else {
    /* Built beside dist/ and swapped in only once it succeeded: a running canvas serves dist/, and a failed build must not
       leave it empty. */
    const next = `${DIST}.next`;
    const old = `${DIST}.old`;
    try {
      await build(next);
      rmSync(old, { recursive: true, force: true });
      if (existsSync(DIST)) renameSync(DIST, old);
      renameSync(next, DIST);
      rmSync(old, { recursive: true, force: true });
    } finally {
      rmSync(next, { recursive: true, force: true });
    }
    console.log(`build: wrote ${path.relative(process.cwd(), DIST) || "."}`);
  }
}
