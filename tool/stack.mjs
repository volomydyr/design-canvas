/**
 * design-canvas — which platform a project is, and for a web project which stack: one detector for every tool.
 *
 *   platformOf(root, { settings }) -> { platform, stack, expoRouter, appDir, why } | null
 *
 * `platform` is "web", "react-native", "ios", "android" or "flutter". `stack` is the web stack record (null on every other
 * platform); for Next every field is the literal value today's tools use, so a Next project keeps exactly today's behavior.
 * `expoRouter` is true only for a React Native app that uses Expo Router. `appDir` is the folder, relative to the root, whose
 * package decided (`.` unless a workspace of a monorepo did). `why` is one line naming what decided, printed by install and check.
 * Null when the folder holds none of the markers, so install refuses it as before.
 *
 * Order: settings `platform` / `stack` win; then a package.json naming `next` (web/next); `react-native` or `expo`
 * (react-native); a pubspec.yaml on the Flutter SDK (flutter); any other package.json (web, the stack from its dependencies, or
 * from a workspace's when the root names no UI framework); a Gradle module applying `com.android.application` (android); an
 * Xcode project or workspace, an XcodeGen or Tuist project, or an app Package.swift, at the root or one folder down (ios); an
 * index.html at the root, in public/ or in src/ (web/plain). So a Next app with an android/ folder, a Capacitor app and an
 * Electron app stay web, and a bare React Native or Flutter app with ios/ and android/ folders stays React Native or Flutter.
 *
 * Only `node:` modules are imported: project-root.mjs imports this file, and the hook loads that one inside a try.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

export const PLATFORMS = ["web", "react-native", "ios", "android", "flutter"];
export const STACK_KINDS = ["next", "react", "vue", "svelte", "angular", "plain"];
const STACK_FIELDS = ["kind", "router", "bundler", "desktop", "optionExt", "sourceExts", "ownerReader", "pin", "slot", "specimen", "devProbe", "build", "devOverlays", "hmrSockets"];

/** Folders never searched for markers: installed packages, build output, tool caches, the canvas's own folder. */
const SKIPPED = new Set(["node_modules", "Pods", "build", "DerivedData", "dist", "out", "vendor", "design-canvas"]);

const readText = (file) => {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return null;
  }
};
const isDir = (at) => {
  try {
    return statSync(at).isDirectory();
  } catch {
    return false;
  }
};
const entries = (dir) => {
  try {
    return readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
  } catch {
    return [];
  }
};
/** The folders directly inside `dir` worth searching, by name. */
const subfolders = (dir) => entries(dir).filter((one) => one.isDirectory() && !one.name.startsWith(".") && !SKIPPED.has(one.name)).map((one) => one.name);
const rel = (root, file) => path.relative(root, file).split(path.sep).join("/") || ".";

/** A package.json read: `{ deps }`, `{ deps: {}, broken: true }` when it does not parse, or null when there is none. */
function packageAt(dir) {
  const text = readText(path.join(dir, "package.json"));
  if (text === null) return null;
  try {
    const pkg = JSON.parse(text);
    return { pkg, deps: { ...pkg?.dependencies, ...pkg?.devDependencies } };
  } catch {
    return { pkg: {}, deps: {}, broken: true };
  }
}

const isNative = (deps) => Boolean(deps["react-native"] || deps.expo);
const UI = ["next", "react-native", "expo", "@angular/core", "svelte", "@sveltejs/kit", "vue", "nuxt", "react", "preact"];
const uiOf = (deps) => UI.find((name) => deps[name]) ?? null;

/* ------------------------------------------------------------------ the web stack record */

/** The Next record: every value is what today's tools hold as a literal (browser-guards, system-capture, capture-run, dev-server). */
const nextStack = () => ({
  kind: "next",
  router: "file",
  bundler: "next",
  desktop: null,
  optionExt: ".tsx",
  sourceExts: [],
  ownerReader: "react",
  pin: "layout",
  slot: "jsx",
  specimen: "next-route",
  devProbe: { hmrPath: "/_next/webpack-hmr", productionPath: "/__nextjs_launch-editor", poweredBy: "Next.js" },
  build: { cmd: "npx next build", serve: "npx next start --port {port}" },
  devOverlays: ["nextjs-portal", "#__next-build-watcher"],
  hmrSockets: [/_next\/webpack-hmr|turbopack-hmr|__nextjs_hmr/],
});

const kindOf = (deps) => {
  if (deps.next) return "next";
  if (deps["@angular/core"]) return "angular";
  if (deps.svelte || deps["@sveltejs/kit"]) return "svelte";
  if (deps.vue || deps.nuxt) return "vue";
  if (deps.react || deps.preact) return "react";
  return "plain";
};

const PER_KIND = {
  react: { optionExt: ".tsx", sourceExts: [], slot: "jsx" },
  vue: { optionExt: ".vue", sourceExts: [".vue"], slot: "vue" },
  svelte: { optionExt: ".svelte", sourceExts: [".svelte"], slot: "svelte" },
  angular: { optionExt: ".ts", sourceExts: [".component.html"], slot: "angular" },
  plain: { optionExt: ".js", sourceExts: [".html"], slot: "dom" },
};

/* The values below for stacks other than Next are starting defaults; the tasks that first use each field confirm them on a fixture. */
const VITE_SOCKET = /\/\?token=[\w-]+$/;
const PER_BUNDLER = {
  vite: {
    devProbe: { clientPath: "/@vite/client" },
    build: { cmd: "npx vite build --outDir .canvas-build --mode development", serve: "npx vite preview --outDir .canvas-build --port {port} --strictPort" },
    devOverlays: ["vite-error-overlay"],
    hmrSockets: [VITE_SOCKET],
  },
  angular: {
    devProbe: null,
    build: { cmd: "npx ng build --configuration development --output-path .canvas-build", serve: null, static: ".canvas-build/browser" },
    devOverlays: [],
    hmrSockets: [VITE_SOCKET],
  },
  webpack: { devProbe: null, build: { cmd: null, serve: null }, devOverlays: ["#webpack-dev-server-client-overlay"], hmrSockets: [/\/ws$/] },
  none: { devProbe: null, build: { cmd: null, serve: null }, devOverlays: [], hmrSockets: [] },
};

/** The folder a plain app is served from: the first of public/, src/ and the root that holds an index.html. */
const servedFolder = (root) => ["public", "src"].find((one) => readText(path.join(root, one, "index.html")) !== null) ?? ".";

/* A link or an assignment to a `#/` address: the app routes by the hash. */
const HASH_ROUTE = /(?:href\s*=\s*["'`]|location\.hash\s*=\s*["'`])#\//;
/* A framework's component files too: an app with no router package may switch its pages on `location.hash` in them. */
const PAGE_EXTS = [".html", ".htm", ".js", ".mjs", ".jsx", ".tsx", ".svelte", ".vue"];

/**
 * Whether an app's pages or scripts link `#/` addresses (`<a href="#/settings">`, `location.hash = "#/settings"`): its
 * screens are hash routes. Read from the files at the served folder's top and in src/, two folders deep in each, at most
 * `HASH_FILES` files; a root that is the served folder is read without its folders, which hold the project's other files.
 */
const HASH_FILES = 200;
function linksHashRoutes(root) {
  let left = HASH_FILES;
  /* `depth`: how many folder levels below `dir` are read too. */
  const scan = (dir, depth) => {
    for (const one of entries(dir)) {
      if (left <= 0) return false;
      if (one.name.startsWith(".") || SKIPPED.has(one.name)) continue;
      const at = path.join(dir, one.name);
      if (one.isDirectory()) {
        if (depth > 0 && scan(at, depth - 1)) return true;
      } else if (PAGE_EXTS.some((ext) => one.name.endsWith(ext))) {
        left -= 1;
        if (HASH_ROUTE.test(readText(at) ?? "")) return true;
      }
    }
    return false;
  };
  return [...new Set([servedFolder(root), "src"])].some((dir) => (dir === "." ? scan(root, 0) : isDir(path.join(root, dir)) && scan(path.join(root, dir), 2)));
}

/** The web stack record for a project whose deciding package has `deps`; `kind` forces the stack. */
function webStack(root, deps, { kind = kindOf(deps), prepare } = {}) {
  const desktop = deps.electron ? "electron" : deps["@tauri-apps/cli"] || deps["@tauri-apps/api"] || isDir(path.join(root, "src-tauri")) ? "tauri" : null;
  if (kind === "next") return { ...nextStack(), desktop };
  const bundler =
    kind === "angular"
      ? "angular"
      : deps.vite || deps["electron-vite"] || deps.nuxt || deps["@sveltejs/kit"]
        ? "vite"
        : deps.webpack || deps["react-scripts"]
          ? "webpack"
          : "none";
  const router =
    deps.nuxt || deps["@sveltejs/kit"]
      ? "file"
      : deps["svelte-spa-router"]
        ? "hash"
        : (kind === "react" && (deps["react-router"] || deps["react-router-dom"] || deps["@tanstack/react-router"] || deps.wouter)) ||
            (kind === "vue" && deps["vue-router"]) ||
            (kind === "angular" && deps["@angular/router"])
          ? "history"
          : linksHashRoutes(root)
            ? "hash"
            : "none";
  const tools = PER_BUNDLER[bundler];
  const build = kind === "plain" && bundler === "none" ? { cmd: typeof prepare === "string" ? prepare : null, serve: null, static: servedFolder(root) } : { ...tools.build };
  return {
    kind,
    router,
    bundler,
    desktop,
    ...PER_KIND[kind],
    sourceExts: [...PER_KIND[kind].sourceExts],
    /* Preact draws no React fiber records, so its parts are read from the page like a plain app's. */
    ownerReader: kind === "react" ? (deps.react ? "react" : "dom") : kind === "plain" ? "dom" : kind,
    pin: "runtime",
    /* Svelte hands its parts no props a page can read back, so its variants are the pictures cut from its screens. */
    specimen: kind === "plain" || kind === "svelte" ? "cuts" : "page-slot",
    devProbe: tools.devProbe ? { ...tools.devProbe } : null,
    build,
    devOverlays: [...tools.devOverlays],
    hmrSockets: [...tools.hmrSockets],
  };
}

/* ------------------------------------------------------------------ monorepo workspaces */

/** The workspace patterns of a root: package.json `workspaces` (a list, or `{ packages }`), else pnpm-workspace.yaml's `packages`. */
function workspacePatterns(root, pkg) {
  const listed = Array.isArray(pkg?.workspaces) ? pkg.workspaces : Array.isArray(pkg?.workspaces?.packages) ? pkg.workspaces.packages : null;
  if (listed) return listed.filter((one) => typeof one === "string");
  const yaml = readText(path.join(root, "pnpm-workspace.yaml"));
  if (!yaml) return [];
  const block = yaml.match(/^packages:\s*\n((?:\s+-.*\n?)+)/m);
  return block ? [...block[1].matchAll(/-\s*["']?([^"'\n#]+?)["']?\s*(?:#.*)?$/gm)].map((one) => one[1].trim()) : [];
}

/** The workspace folders of a root, relative, sorted: `dir/*` and `dir/**` take every folder in `dir`, a plain path is itself. */
function workspaceDirs(root, pkg) {
  const dirs = new Set();
  for (const pattern of workspacePatterns(root, pkg)) {
    if (pattern.startsWith("!")) continue;
    const clean = pattern.replace(/^\.\//, "").replace(/\/+$/, "");
    const star = clean.match(/^([^*]*?)\/?\*{1,2}$/);
    if (star) for (const name of subfolders(path.join(root, star[1]))) dirs.add(star[1] ? `${star[1]}/${name}` : name);
    else if (!clean.includes("*")) dirs.add(clean);
  }
  return [...dirs].sort();
}

/** The workspace package that decides a monorepo whose root names no UI framework: a Next one, else a native one, else any UI. */
function deciderWorkspace(root, pkg) {
  const members = workspaceDirs(root, pkg)
    .map((dir) => ({ dir, read: packageAt(path.join(root, dir)) }))
    .filter((one) => one.read && !one.read.broken);
  return (
    members.find((one) => one.read.deps.next) ??
    members.find((one) => isNative(one.read.deps)) ??
    members.find((one) => uiOf(one.read.deps)) ??
    null
  );
}

/* ------------------------------------------------------------------ native markers */

/** The Gradle build files of the root, of each folder in it, and of each folder one further down. */
function gradleModules(root) {
  const files = [];
  const add = (dir) => {
    for (const name of ["build.gradle", "build.gradle.kts"]) if (readText(path.join(dir, name)) !== null) files.push(path.join(dir, name));
  };
  add(root);
  for (const one of subfolders(root)) {
    add(path.join(root, one));
    for (const two of subfolders(path.join(root, one))) add(path.join(root, one, two));
  }
  return files;
}

/** The version-catalog accessors (`libs.plugins.android.application`) whose plugin id is `com.android.application`. */
function catalogAccessors(root) {
  const accessors = new Set();
  for (const dir of [".", ...subfolders(root)]) {
    const toml = readText(path.join(root, dir, "gradle", "libs.versions.toml"));
    const plugins = toml?.match(/^\[plugins\]\s*\n([\s\S]*?)(?=^\[|(?![\s\S]))/m)?.[1] ?? "";
    for (const line of plugins.split("\n")) {
      const entry = line.match(/^\s*([\w.-]+)\s*=\s*(.*)$/);
      if (entry && /["']com\.android\.application["':]/.test(entry[2])) accessors.add(`libs.plugins.${entry[1].replace(/[-_]/g, ".")}`);
    }
  }
  return [...accessors];
}

/** The Gradle build file that applies `com.android.application` (directly or through the version catalog), or null. */
function androidModule(root) {
  const modules = gradleModules(root);
  if (modules.length === 0) return null;
  const accessors = catalogAccessors(root);
  return (
    modules.find((file) =>
      (readText(file) ?? "")
        .split("\n")
        .some((line) => !/^\s*\/\//.test(line) && !/\bapply\s+false\b/.test(line) && (/["']com\.android\.application["']/.test(line) || accessors.some((one) => line.includes(`(${one})`)))),
    ) ?? null
  );
}

/** What makes the root an iOS app, one line, or null: looked for at the root, then one folder down. */
function iosMarker(root) {
  for (const dir of [".", ...subfolders(root)]) {
    const at = path.join(root, dir);
    const items = entries(at);
    const bundle = (ext) => items.find((one) => one.isDirectory() && one.name.endsWith(ext));
    const workspace = bundle(".xcworkspace");
    if (workspace) return `${rel(root, path.join(at, workspace.name))} is an Xcode workspace`;
    const project = bundle(".xcodeproj");
    if (project) return `${rel(root, path.join(at, project.name))} is an Xcode project`;
    const xcodegen = readText(path.join(at, "project.yml"));
    if (xcodegen && /^targets:/m.test(xcodegen) && /type:\s*application\b/.test(xcodegen) && /(platform|supportedDestinations):\s*\[?\s*iOS\b/.test(xcodegen))
      return `${rel(root, path.join(at, "project.yml"))} is an XcodeGen project with an iOS app target`;
    const tuist = readText(path.join(at, "Project.swift"));
    if (tuist && /import\s+ProjectDescription/.test(tuist) && /\.iOS\b/.test(tuist)) return `${rel(root, path.join(at, "Project.swift"))} is a Tuist project`;
    const swiftPackage = readText(path.join(at, "Package.swift"));
    if (swiftPackage && (/\.iOSApplication\s*\(/.test(swiftPackage) || (/\.executableTarget\s*\(/.test(swiftPackage) && /\.iOS\s*\(/.test(swiftPackage))))
      return `${rel(root, path.join(at, "Package.swift"))} is an app package`;
  }
  return null;
}

/* ------------------------------------------------------------------ detection */

/** Settings as given, or the project's design-canvas/settings.json read as plain JSON (its own check validates it). */
function settingsOf(root, settings) {
  if (settings === null) return {};
  if (settings !== undefined) return settings;
  try {
    const read = JSON.parse(readFileSync(path.join(root, "design-canvas", "settings.json"), "utf8"));
    return read && typeof read === "object" ? read : {};
  } catch {
    return {};
  }
}

/** The settings' `stack`: a kind name, or an object of record fields with an optional kind. Unknown values are ignored here. */
function stackChoice(value) {
  if (typeof value === "string") return STACK_KINDS.includes(value) ? { kind: value, fields: {} } : null;
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const kind = STACK_KINDS.includes(value.kind) ? value.kind : null;
  const fields = Object.fromEntries(Object.entries(value).filter(([key]) => key !== "kind" && STACK_FIELDS.includes(key)));
  return kind || Object.keys(fields).length > 0 ? { kind, fields } : null;
}

/** Detection from the files alone: the record plus the deciding package's dependencies. */
function detect(root, prepare) {
  const web = (deps, why, appDir = ".") => ({ platform: "web", stack: webStack(root, deps, { prepare }), expoRouter: false, appDir, why, deps });
  const native = (platform, why, deps = {}, appDir = ".") => ({ platform, stack: null, expoRouter: platform === "react-native" && Boolean(deps["expo-router"]), appDir, why, deps });
  const own = packageAt(root);
  const deps = own?.deps ?? {};
  if (deps.next) return web(deps, "package.json names next");
  if (isNative(deps)) return native("react-native", `package.json names ${deps["react-native"] ? "react-native" : "expo"}`, deps);
  const pubspec = readText(path.join(root, "pubspec.yaml"));
  if (pubspec && /^\s+sdk:\s*["']?flutter["']?\s*$/m.test(pubspec)) return native("flutter", "pubspec.yaml depends on the Flutter SDK");
  if (own) {
    if (own.broken) return web({}, "package.json could not be read");
    const ui = uiOf(deps);
    if (ui) return web(deps, `package.json names ${ui}`);
    const member = deciderWorkspace(root, own.pkg);
    if (member) {
      const name = member.read.deps.next ? "next" : isNative(member.read.deps) ? (member.read.deps["react-native"] ? "react-native" : "expo") : uiOf(member.read.deps);
      const why = `${member.dir}/package.json names ${name} (a workspace of the root package.json)`;
      return isNative(member.read.deps) && !member.read.deps.next ? native("react-native", why, member.read.deps, member.dir) : web(member.read.deps, why, member.dir);
    }
    /* A package.json that names no UI framework beside an Xcode project at the root (a backend's or a script's packages) is not
       the app: the iPhone app is. */
    const rootXcode = entries(root).find((one) => one.isDirectory() && (one.name.endsWith(".xcworkspace") || one.name.endsWith(".xcodeproj")));
    if (rootXcode) return native("ios", `${rootXcode.name} is an Xcode project at the root, and package.json names no UI framework`);
    return web(deps, "package.json names no UI framework");
  }
  const gradle = androidModule(root);
  if (gradle) return native("android", `${rel(root, gradle)} applies com.android.application`);
  const ios = iosMarker(root);
  if (ios) return native("ios", ios);
  const page = ["index.html", "public/index.html", "src/index.html"].find((one) => readText(path.join(root, one)) !== null);
  if (page) return web({}, `${page}, and no package.json`);
  return null;
}

/** The project's platform and web stack (see the header). Never throws: anything unreadable counts as absent. */
export function platformOf(root, { settings } = {}) {
  const chosen = settingsOf(root, settings);
  let found = detect(root, chosen.prepare);
  const platform = PLATFORMS.includes(chosen.platform) ? chosen.platform : null;
  const stack = stackChoice(chosen.stack);
  if (platform && platform !== "web") {
    const deps = found?.deps ?? packageAt(root)?.deps ?? {};
    found = { platform, stack: null, expoRouter: platform === "react-native" && Boolean(deps["expo-router"]), appDir: found?.appDir ?? ".", why: `settings.json names platform ${platform}` };
  } else if (platform === "web" || stack) {
    const base = found?.platform === "web" ? found : { appDir: ".", deps: packageAt(root)?.deps ?? {}, why: null };
    const deps = base.deps ?? {};
    const record = webStack(root, deps, { kind: stack?.kind ?? kindOf(deps), prepare: chosen.prepare });
    Object.assign(record, stack?.fields ?? {});
    const why = stack?.kind ? `settings.json names stack ${stack.kind}` : platform === "web" && found?.platform !== "web" ? "settings.json names platform web" : (base.why ?? "settings.json names a stack");
    found = { platform: "web", stack: record, expoRouter: false, appDir: base.appDir, why };
  }
  if (!found) return null;
  const { deps, ...record } = found;
  return record;
}
