/**
 * The installer on every platform: what it refuses, what it writes into a project that is not a Next app, and the seam a platform
 * adapter fills (`installPlan` in tool/platforms/index.mjs): its files and links, its marked lines in the team's files, its to-dos,
 * its settings for a new canvas and its kit, each checked again by `check-install.mjs`.
 *
 *   node --test tool/tests/install-platforms.test.mjs
 *
 * The phone projects are copies of the marker trees under fixtures/detect/. An adapter here is a small file put into a scratch copy
 * of the skill (`skillWith`), since no platform has one yet; it stands for the adapters the platform lanes write. Projects that
 * declare a state run the skill's own esbuild, so they need the skill's packages.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

import { appDir } from "../../scripts/ignore-rules.mjs";
import { fixedClock, KIT, kitOf } from "../../scripts/in-project.mjs";
import { addedLinesProblem, markAgain, markFor } from "../../scripts/seams.mjs";
import { NO_SKILL_DEPS, scratchSkill } from "./skill-tools.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SKILL = path.resolve(HERE, "..", "..");
const TREES = path.join(HERE, "fixtures", "detect");

const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
function scratchDir(prefix = "canvas-platforms-") {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), prefix)));
  made.push(dir);
  return dir;
}

/* The machine's own git settings and global ignore file stay out of these projects (see install-checks.test.mjs). */
const envFor = (dir) => ({
  ...process.env,
  CANVAS_ANSWERS_FILE: path.join(dir, "answers.json"),
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
  XDG_CONFIG_HOME: path.join(dir, "xdg-config-home"),
});
const gitIn = (root, ...args) =>
  execFileSync("git", ["-c", "user.name=test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", ...args], {
    cwd: root,
    env: envFor(path.dirname(root)),
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
const gitStatus = (root, ...args) => spawnSync("git", args, { cwd: root, env: envFor(path.dirname(root)), encoding: "utf8" });

/** A copy of a marker tree (or a folder of `files`), in its own scratch folder; a git checkout with one commit unless `git: false`. */
function projectFrom({ tree = null, files = {}, git = true } = {}) {
  const root = path.join(scratchDir(), "repo");
  if (tree) cpSync(path.join(TREES, tree), root, { recursive: true });
  else mkdirSync(root, { recursive: true });
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    writeFileSync(path.join(root, rel), text);
  }
  if (git) {
    gitIn(root, "init", "-q");
    gitIn(root, "add", "-A");
    gitIn(root, "commit", "-qm", "the team's project", "--no-verify");
  }
  return root;
}

/** A scratch copy of the skill with its installer, its platform registry, and the adapter files given (`<id>.mjs` -> text). */
function skillWith(adapters = {}) {
  const dir = scratchDir("canvas-platforms-skill-");
  const skill = path.dirname(scratchSkill(dir, { installer: true }));
  cpSync(path.join(SKILL, "tool", "platforms"), path.join(skill, "tool", "platforms"), { recursive: true });
  for (const [id, text] of Object.entries(adapters)) writeFileSync(path.join(skill, "tool", "platforms", `${id}.mjs`), text);
  return skill;
}

const run = (script, root, skill = SKILL) => {
  const result = spawnSync(process.execPath, [path.join(skill, "scripts", script), "--target", root], { cwd: root, env: envFor(path.dirname(root)), encoding: "utf8" });
  return { status: result.status, out: `${result.stdout}${result.stderr}` };
};
const install = (root, skill) => run("install-canvas.mjs", root, skill);
const check = (root, skill) => run("check-install.mjs", root, skill);
/** The failure lines of a check-install run, without their leading "  - ". */
const failuresOf = (out) => {
  const lines = out.split("\n");
  const at = lines.findIndex((line) => /FAILURE\(S\):$/.test(line));
  return at < 0 ? [] : lines.slice(at + 1).filter((line) => line.startsWith("  - ")).map((line) => line.slice(4));
};
/** Every check-install failure except the one about the starter declaration, which no test here replaces. */
const otherFailures = (out) => failuresOf(out).filter((line) => !/project\/flows\.ts is still the starter/.test(line));
/** The numbered to-do lines the installer prints. */
const todosOf = (out) => {
  const lines = out.split("\n");
  const at = lines.findIndex((line) => line.startsWith("Still to do by the agent"));
  return at < 0 ? [] : lines.slice(at).filter((line) => /^ {2}\d+\. /.test(line)).map((line) => line.replace(/^ {2}\d+\. /, ""));
};
const read = (root, rel) => readFileSync(path.join(root, rel), "utf8");
const excludeOf = (root) => {
  const file = path.join(root, ".git", "info", "exclude");
  return existsSync(file) ? readFileSync(file, "utf8") : "";
};
/** Every file and link under a folder, relative, sorted (the git folder left out). */
function listing(root, dir = root) {
  const out = [];
  for (const name of readdirSync(dir)) {
    if (dir === root && name === ".git") continue;
    const at = path.join(dir, name);
    if (lstatSync(at).isDirectory()) out.push(...listing(root, at));
    else out.push(path.relative(root, at).split(path.sep).join("/"));
  }
  return out.sort();
}

/** What makes a project need every app-side piece: a screen with a state, a Design System set, an exploration's question map. */
function declareEverything(root) {
  const flows = path.join(root, "design-canvas", "project", "flows.ts");
  writeFileSync(flows, readFileSync(flows, "utf8").replace(/route: "(\/[^"]*)",/, 'route: "$1",\n          state: "empty",'));
  assert.match(read(root, "design-canvas/project/flows.ts"), /state: "empty"/, "the starter has a screen to give a state");
  const system = path.join(root, "design-canvas", "project", "system.tsx");
  writeFileSync(system, readFileSync(system, "utf8").replace(/sets:\s*\[\s*\]/, 'sets: [{ id: "button", name: "Button", level: "atoms", group: "Actions", source: "x.tsx", blocks: [] }]'));
  assert.match(read(root, "design-canvas/project/system.tsx"), /id: "button"/, "the starter has an empty set list to fill");
  mkdirSync(path.join(root, "design-canvas", "project", "explore", "main"), { recursive: true });
  writeFileSync(path.join(root, "design-canvas", "project", "explore", "main", "map.json"), '{ "questions": [] }\n');
}

/* ------------------------------------------------------------------ what the installer refuses */

test("a folder that is no project of any platform is refused with today's words, and nothing is written", () => {
  for (const files of [{}, { "README.md": "notes\n" }, { "notes/index.txt": "x\n" }]) {
    const root = projectFrom({ files, git: false });
    const result = install(root);
    assert.equal(result.status, 1, result.out);
    assert.equal(result.out.trim(), `No package.json in ${root}. Point --target at the repo root.`);
    assert.ok(!existsSync(path.join(root, "design-canvas")), "nothing written");
  }
});

/* ------------------------------------------------------------------ phones and plain pages, each by its adapter */

test("a plain web app with no package.json installs, and no Next page or app folder is written into it", () => {
  const root = projectFrom({ tree: "plain" });
  const before = listing(root);
  const result = install(root);
  assert.equal(result.status, 0, result.out);
  assert.ok(existsSync(path.join(root, "design-canvas", "project", "flows.ts")), result.out);
  assert.ok(!existsSync(path.join(root, "app")), "no root app folder");
  assert.deepEqual(listing(root).filter((file) => !file.startsWith("design-canvas/") && !file.startsWith(".claude/")), before, "only the canvas's folders are new");
});

const ANDROID_DEBUG = [
  "app/src/debug/AndroidManifest.xml",
  ...["CanvasAddress", "CanvasInspection", "CanvasSemantics", "CanvasSlot", "CanvasState", "DesignCanvasProvider", "SpecimenActivity"].map((name) => `app/src/debug/java/designcanvas/${name}.kt`),
];
/* Each phone platform's adapter plan on its marker tree: the files it writes outside the canvas's folder (excluded, so git shows
   nothing), its canvas files, the to-dos it prints once everything is declared, and a new canvas's settings. */
const PHONE_PLANS = [
  {
    tree: "ios-swiftui",
    label: "iPhone",
    /* The marker tree's project file is a header only, so the plan stops at the to-do that says so. */
    outside: [],
    canvas: [],
    todos: [/^Shop\.xcodeproj could not be read \(the project file does not read at character \d+: a value was expected\): add the canvas's files by hand, then run install-canvas\.mjs again$/],
    settings: {},
  },
  {
    tree: "android-compose",
    label: "Android",
    outside: ANDROID_DEBUG,
    canvas: ["design-canvas/project/CanvasStates.kt"],
    marked: ["app/build.gradle.kts"],
    todos: [
      /^app\/build\.gradle\.kts: the debug build needs androidx\.compose\.ui:ui-tooling /,
      /^app\/build\.gradle\.kts: the canvas's own page draws with androidx\.activity:activity-compose, which this module does not name: add it$/,
      /^no rememberNavController\(\) found: bind the app's navigation once where it is created, on a line marked design-canvas:local: designcanvas\.CanvasNav\.bind\(/,
      /^design-canvas\/project\/CanvasStates\.kt: write what each declared state sets up, so a frame that names it opens in it$/,
    ],
    settings: { emulator: { app: "com.example.trips", driver: "compose" } },
  },
  {
    tree: "flutter",
    label: "Flutter",
    outside: [],
    canvas: ["design-canvas/flutter/design_canvas.dart", "design-canvas/flutter/canvas_main.dart", "design-canvas/generated/explore.dart", "design-canvas/project/states.dart", "design-canvas/README.md"],
    todos: [
      /^start the app for the canvas and leave it running \(the canvas never builds it; design-canvas\/README\.md says the same\): flutter run -d <device id from `flutter devices`> -t design-canvas\/flutter\/canvas_main\.dart /,
      /^a screen declares a state: write its pin in design-canvas\/project\/states\.dart, one entry per state the declaration names/,
    ],
    settings: { simulator: { driver: "flutter" } },
  },
];

for (const { tree, label, outside, canvas, marked = [], todos: expected, settings } of PHONE_PLANS) {
  test(`${label === "Flutter" ? "a" : "an"} ${label} app installs with no package.json by its adapter's plan: nothing lands in an app folder, the kit leaves the web specimen out, and the plan's files, to-dos and settings are written`, { skip: NO_SKILL_DEPS }, () => {
    const root = projectFrom({ tree });
    const before = listing(root);
    const first = install(root);
    assert.equal(first.status, 0, first.out);
    assert.doesNotMatch(first.out, /No package\.json/);
    assert.doesNotMatch(first.out, /appUrl/, "a phone app has no web address to ask for");
    assert.deepEqual(JSON.parse(read(root, "design-canvas/settings.json")), settings, "a new canvas's settings are the plan's");
    declareEverything(root);
    const second = install(root);
    assert.equal(second.status, 0, second.out);
    assert.deepEqual(readdirSync(path.join(root, "design-canvas", "core")).sort(), ["system.ts", "types.ts"]);
    assert.deepEqual(kitOf(root), ["types.ts", "system.ts"]);
    /* Outside the canvas's folder only the plan's own files, each in the exclude list, so git shows nothing of the canvas. */
    const added = listing(root).filter((file) => !before.includes(file) && !file.startsWith("design-canvas/") && !file.startsWith(".claude/"));
    assert.deepEqual(added, [...outside].sort(), `new files outside the canvas: ${added.join(", ")}`);
    for (const file of outside) assert.match(excludeOf(root), new RegExp(`^/${file.replace(/[.]/g, "\\.")}$`, "m"));
    for (const file of canvas) assert.ok(existsSync(path.join(root, file)), `${file} written`);
    /* The team's files are as they were, but for the plan's marked lines, which a commit never carries. */
    for (const file of before)
      if (!file.startsWith(".git") && !marked.includes(file)) assert.equal(read(root, file), readFileSync(path.join(TREES, tree, file), "utf8"), `${file} unchanged`);
    for (const file of marked) assert.match(read(root, file), /\/\/ design-canvas:local$/m, `${file} has the plan's marked line`);
    assert.equal(gitStatus(root, "status", "--porcelain", "--untracked-files=all").stdout.trim(), "", "git status shows nothing of the canvas");
    assert.equal(appDir(root), null, "no App Router folder on a phone platform");
    /* An Android module is named app/ too: its lines are the plan's own files, never an App Router folder of the canvas's. */
    const appLines = excludeOf(root).split("\n").filter((line) => /^\/(?:src\/)?app\//.test(line) && !outside.includes(line.slice(1)));
    assert.deepEqual(appLines, [], "no exclude line names an app folder");
    assert.match(excludeOf(root), /^\/design-canvas\/$/m);
    const todos = todosOf(second.out);
    for (const line of expected) assert.ok(todos.some((one) => line.test(one)), `${line}\n${todos.join("\n")}`);
    assert.ok(!todos.some((line) => /has no place for/.test(line)), "an adapter's plan answers for the platform's places");
    const checked = check(root);
    assert.deepEqual(otherFailures(checked.out), [], checked.out);
  });
}

test("an Android app's app/ folder is its Gradle module, never the canvas's App Router folder", () => {
  const root = projectFrom({ tree: "android-compose", git: false });
  assert.equal(appDir(root), null);
  /* A Next app with an android/ folder (Capacitor-style) is still a Next app, with today's folder. */
  assert.equal(appDir(projectFrom({ tree: "next-with-android-folder", git: false })), "app");
});

/* ------------------------------------------------------------------ React Native */

test("an Expo app keeps today's install: its option route, a kit without the web specimen, no pin and no to-do about places", { skip: NO_SKILL_DEPS }, () => {
  const root = projectFrom({ tree: "expo" });
  assert.equal(install(root).status, 0);
  declareEverything(root);
  const result = install(root);
  assert.equal(result.status, 0, result.out);
  assert.ok(existsSync(path.join(root, "src/app/design-canvas/explore/[slug]/[question]/[option].tsx")), result.out);
  /* A set makes the app's own specimen part of the kit, beside the canvas's part in the app; the web specimen never is. */
  assert.deepEqual(readdirSync(path.join(root, "design-canvas", "core")).sort(), ["system-specimen.native.tsx", "system.ts", "types.ts"]);
  assert.ok(!existsSync(path.join(root, "design-canvas/project/canvas-state-pin.tsx")));
  assert.ok(!existsSync(path.join(root, "src/app/design-canvas/system")));
  assert.ok(!todosOf(result.out).some((line) => /has no place for/.test(line)), result.out);
  assert.equal(appDir(root), "src/app");
});

test("a React Native app in a workspace gets its option route in the workspace's own app folder, and the exclude list covers it", { skip: NO_SKILL_DEPS }, () => {
  const root = projectFrom({ tree: "monorepo-rn" });
  assert.equal(appDir(root), "apps/mobile/src/app");
  assert.equal(install(root).status, 0);
  declareEverything(root);
  const result = install(root);
  assert.equal(result.status, 0, result.out);
  assert.ok(existsSync(path.join(root, "apps/mobile/src/app/design-canvas/explore/[slug]/[question]/[option].tsx")), result.out);
  assert.ok(!existsSync(path.join(root, "app")), "nothing at the workspace root's app/");
  assert.match(excludeOf(root), /^\/apps\/mobile\/src\/app\/design-canvas\/$/m);
  assert.deepEqual(readdirSync(path.join(root, "design-canvas", "core")).sort(), ["system-specimen.native.tsx", "system.ts", "types.ts"]);
  assert.equal(gitStatus(root, "status", "--porcelain", "--untracked-files=all").stdout.trim(), "", "git status shows nothing of the canvas");
});

/* ------------------------------------------------------------------ a seam with no place is a to-do (web.md W2) */

const LAYOUTLESS = { "package.json": "{}\n", "src/main.ts": "document.body.textContent = 'x';\n" };

test("a screen with a state in a web app with no root layout prints a to-do for the pin, instead of nothing", { skip: NO_SKILL_DEPS }, () => {
  const root = projectFrom({ files: LAYOUTLESS });
  assert.equal(install(root).status, 0);
  const flows = path.join(root, "design-canvas", "project", "flows.ts");
  writeFileSync(flows, readFileSync(flows, "utf8").replace(/route: "(\/[^"]*)",/, 'route: "$1",\n          state: "empty",'));
  const result = install(root);
  const todos = todosOf(result.out);
  assert.ok(
    todos.some((line) => /^app\/layout: a screen declares a state, and this project has no root layout to render the state pin in: render <CanvasStatePin \/>/.test(line)),
    todos.join("\n"),
  );
});

test("a Next app with no next config prints a to-do for the capture's build folder, instead of nothing", () => {
  const root = projectFrom({
    files: {
      "package.json": '{ "dependencies": { "next": "15.1.0" } }\n',
      "node_modules/next/package.json": '{ "name": "next", "version": "15.1.0" }\n',
      "app/layout.tsx": "export default function Layout({ children }) {\n  return (\n    <html>\n      <body>\n        {children}\n      </body>\n    </html>\n  );\n}\n",
    },
    git: false,
  });
  const todos = todosOf(install(root).out);
  assert.ok(todos.some((line) => /^next\.config: this Next app has no next config, so the capture's build folder has no place/.test(line) && /CANVAS_BUILD_DIR/.test(line)), todos.join("\n"));
});

/* ------------------------------------------------------------------ an adapter's install plan */

/* An older Xcode project, as the canvas's lines would go into it: file references by their path under design-canvas/. */
const PBXPROJ = `// !$*UTF8*$!
{
	objects = {

/* Begin PBXBuildFile section */
		A1000001 /* ShopApp.swift in Sources */ = {isa = PBXBuildFile; fileRef = A2000001 /* ShopApp.swift */; };
/* End PBXBuildFile section */

/* Begin PBXFileReference section */
		A2000001 /* ShopApp.swift */ = {isa = PBXFileReference; lastKnownFileType = sourcecode.swift; path = ShopApp.swift; sourceTree = "<group>"; };
/* End PBXFileReference section */
	};
	objectVersion = 56;
}
`;

const IOS_ADAPTER = `
const PBX = "Shop.xcodeproj/project.pbxproj";
export default {
  installPlan(ctx) {
    return {
      files: [
        { path: "design-canvas/ios/DesignCanvas.swift", text: "enum DesignCanvas { static func start() {} }\\n" },
        { path: "Shop/DesignCanvas/DesignCanvas.swift", link: "../../design-canvas/ios/DesignCanvas.swift" },
        { path: "design-canvas/project/states.swift", text: "// the project's states\\n", overwrite: false },
      ],
      localLines: [
        {
          file: "Shop/ShopApp.swift",
          has: /DesignCanvas\\.start\\(\\)/,
          add: (text) => (/^struct \\w+: App \\{$/m.test(text) ? text.replace(/^(struct \\w+: App \\{)$/m, "$1\\n    init() { DesignCanvas.start() } // design-canvas:local") : null),
          todo: "call DesignCanvas.start() first in the app's init, on a line ending in // design-canvas:local",
        },
        {
          file: PBX,
          has: /design-canvas\\/ios\\/DesignCanvas\\.swift/,
          canvasLine: /design-canvas\\/|DesignCanvas/,
          add: (text) =>
            text
              .replace("/* End PBXBuildFile section */", "\\t\\tC1000001 /* DesignCanvas.swift in Sources */ = {isa = PBXBuildFile; fileRef = C2000001 /* DesignCanvas.swift */; }; /* design-canvas:local */\\n/* End PBXBuildFile section */")
              .replace("/* End PBXFileReference section */", "\\t\\tC2000001 /* DesignCanvas.swift */ = {isa = PBXFileReference; path = ../design-canvas/ios/DesignCanvas.swift; sourceTree = SOURCE_ROOT; }; /* design-canvas:local */\\n/* End PBXFileReference section */"),
          todo: "add design-canvas/ios/DesignCanvas.swift to the app target",
        },
        { file: "Shop/Missing.swift", has: /x/, add: (text) => text, todo: "the file this line belongs in is not in the project" },
      ],
      todo: ["ctx " + JSON.stringify({ platform: ctx.platform, fresh: ctx.fresh, needs: ctx.needs, settings: ctx.settings, skill: ctx.skill === undefined ? null : "given" })],
      settings: { backendSafe: false },
    };
  },
};
`;

test("an adapter's plan writes its files and links, its marked lines in the team's files, its to-dos and a new canvas's settings; check-install verifies them", { skip: NO_SKILL_DEPS }, () => {
  const skill = skillWith({ ios: IOS_ADAPTER });
  const root = projectFrom({ tree: "ios-swiftui", files: { "Shop.xcodeproj/project.pbxproj": PBXPROJ } });
  const result = install(root, skill);
  assert.equal(result.status, 0, result.out);
  /* Files, the link, and the project's own file kept on a second run. */
  assert.equal(read(root, "design-canvas/ios/DesignCanvas.swift"), "enum DesignCanvas { static func start() {} }\n");
  assert.ok(lstatSync(path.join(root, "Shop/DesignCanvas/DesignCanvas.swift")).isSymbolicLink());
  assert.equal(readlinkSync(path.join(root, "Shop/DesignCanvas/DesignCanvas.swift")), "../../design-canvas/ios/DesignCanvas.swift");
  assert.equal(read(root, "Shop/DesignCanvas/DesignCanvas.swift"), "enum DesignCanvas { static func start() {} }\n", "the link resolves");
  writeFileSync(path.join(root, "design-canvas/project/states.swift"), "// edited by the project\n");
  /* Marked lines, each an added line only. */
  assert.match(read(root, "Shop/ShopApp.swift"), /^struct ShopApp: App \{\n {4}init\(\) \{ DesignCanvas\.start\(\) \} \/\/ design-canvas:local\n/m);
  const pbx = read(root, "Shop.xcodeproj/project.pbxproj");
  assert.equal(pbx.split("\n").filter((line) => line.endsWith("/* design-canvas:local */")).length, 2, pbx);
  /* The overlay keeps the shared project file's edit out of a commit: git sees the team's file. */
  assert.equal(gitStatus(root, "diff", "--quiet", "HEAD", "--", "Shop.xcodeproj/project.pbxproj", "Shop/ShopApp.swift").status, 0, "a commit carries none of the canvas's lines");
  /* The plan's file outside the canvas folder is in the exclude list; the settings are the plan's, for this new canvas. */
  assert.match(excludeOf(root), /^\/Shop\/DesignCanvas\/DesignCanvas\.swift$/m);
  assert.deepEqual(JSON.parse(read(root, "design-canvas/settings.json")), { backendSafe: false });
  const todos = todosOf(result.out);
  assert.ok(todos.some((line) => /^Shop\/Missing\.swift: the file this line belongs in is not in the project$/.test(line)), todos.join("\n"));
  const ctx = JSON.parse(todos.find((line) => line.startsWith("ctx ")).slice(4));
  assert.deepEqual(ctx, { platform: "ios", fresh: true, needs: { pin: false, specimen: false, explore: false }, settings: null, skill: "given" });
  assert.ok(!todos.some((line) => /has no place for/.test(line)), "an adapter's plan answers for the platform's places");
  assert.deepEqual(otherFailures(check(root, skill).out), []);

  /* A second install: the project's own file and the settings stay, the ctx says the canvas is not new. */
  writeFileSync(path.join(root, "design-canvas/settings.json"), '{ "backendSafe": true }\n');
  const again = install(root, skill);
  assert.equal(again.status, 0, again.out);
  assert.equal(read(root, "design-canvas/project/states.swift"), "// edited by the project\n");
  assert.equal(read(root, "design-canvas/settings.json"), '{ "backendSafe": true }\n');
  assert.equal(JSON.parse(todosOf(again.out).find((line) => line.startsWith("ctx ")).slice(4)).fresh, false);
  assert.equal(read(root, "Shop.xcodeproj/project.pbxproj"), pbx, "a line already there is not added twice");

  /* A marked line gone: the check names it and the install puts it back. */
  writeFileSync(path.join(root, "Shop/ShopApp.swift"), readFileSync(path.join(TREES, "ios-swiftui", "Shop/ShopApp.swift")));
  assert.ok(otherFailures(check(root, skill).out).some((line) => /^Shop\/ShopApp\.swift is missing the canvas's line: call DesignCanvas\.start\(\) first in the app's init.*: run install-canvas\.mjs$/.test(line)), check(root, skill).out);
  install(root, skill);
  assert.deepEqual(otherFailures(check(root, skill).out), []);

  /* A link gone: named, and made again. */
  rmSync(path.join(root, "Shop/DesignCanvas/DesignCanvas.swift"));
  assert.ok(otherFailures(check(root, skill).out).some((line) => /^Shop\/DesignCanvas\/DesignCanvas\.swift is missing: run install-canvas\.mjs$/.test(line)), check(root, skill).out);
  install(root, skill);
  assert.ok(lstatSync(path.join(root, "Shop/DesignCanvas/DesignCanvas.swift")).isSymbolicLink());
});

test("a shared project file a tool rewrote without the canvas's marks is named by the check, and the install marks its lines again", { skip: NO_SKILL_DEPS }, () => {
  const skill = skillWith({ ios: IOS_ADAPTER });
  const root = projectFrom({ tree: "ios-swiftui", files: { "Shop.xcodeproj/project.pbxproj": PBXPROJ } });
  assert.equal(install(root, skill).status, 0);
  /* Xcode writes the file again in its own format, which drops every comment it did not write. */
  const rewritten = read(root, "Shop.xcodeproj/project.pbxproj").replace(/ \/\* design-canvas:local \*\//g, "");
  writeFileSync(path.join(root, "Shop.xcodeproj/project.pbxproj"), rewritten);
  const failures = otherFailures(check(root, skill).out);
  assert.ok(
    failures.some((line) => /^Shop\.xcodeproj\/project\.pbxproj:\d+ is the canvas's line without the design-canvas:local mark, as when a tool rewrites the file, so a commit would carry it: run install-canvas\.mjs, which marks it again/.test(line)),
    failures.join("\n"),
  );
  const again = install(root, skill);
  assert.equal(again.status, 0, again.out);
  assert.match(again.out, /Shop\.xcodeproj\/project\.pbxproj: 2 canvas line\(s\) had lost the design-canvas:local mark and are marked again/);
  assert.equal(read(root, "Shop.xcodeproj/project.pbxproj").split("\n").filter((line) => line.endsWith("/* design-canvas:local */")).length, 2);
  assert.deepEqual(otherFailures(check(root, skill).out), []);
  assert.equal(gitStatus(root, "diff", "--quiet", "HEAD", "--", "Shop.xcodeproj/project.pbxproj").status, 0);
});

test("an adapter line that is not marked, or that changes a team line, is refused and the file is left as it was", { skip: NO_SKILL_DEPS }, () => {
  const skill = skillWith({
    ios: `export default { installPlan: () => ({ localLines: [
      { file: "Shop/ShopApp.swift", has: /start/, add: (text) => text.replace("import SwiftUI", "import SwiftUI\\nimport DesignCanvasKit"), todo: "import it" },
      { file: "Shop.xcodeproj/project.pbxproj", has: /canvas/, add: (text) => text.replace("objectVersion = 56;", "objectVersion = 56; // design-canvas:local"), todo: "list it" },
    ] }) };`,
  });
  const root = projectFrom({ tree: "ios-swiftui", files: { "Shop.xcodeproj/project.pbxproj": PBXPROJ } });
  const result = install(root, skill);
  assert.equal(result.status, 1, result.out);
  const notDone = result.out.slice(result.out.indexOf("Not done"));
  assert.match(notDone, /Shop\/ShopApp\.swift: the iPhone support's line for this file is not written, because line 2 \("import DesignCanvasKit"\) would be committed: it ends in no design-canvas:local mark/);
  assert.match(notDone, /Shop\.xcodeproj\/project\.pbxproj: the iPhone support's line for this file is not written, because it changes the team's line \d+/);
  assert.equal(read(root, "Shop/ShopApp.swift"), readFileSync(path.join(TREES, "ios-swiftui", "Shop/ShopApp.swift"), "utf8"));
  assert.equal(read(root, "Shop.xcodeproj/project.pbxproj"), PBXPROJ);
});

const WEB_PLAIN_ADAPTER = `
export default {
  installPlan: (ctx) => ({ phoneOnly: true, kit: ["types.ts", "system.ts"], settings: { prepare: "python3 build.py" } }),
};
`;

test("a new web canvas from an adapter is photographed at a fixed date, a phone-only one by touch; an existing canvas keeps its settings", { skip: NO_SKILL_DEPS }, () => {
  const skill = skillWith({ "web-plain": WEB_PLAIN_ADAPTER });
  const root = projectFrom({ tree: "plain" });
  const result = install(root, skill);
  assert.equal(result.status, 0, result.out);
  const settings = JSON.parse(read(root, "design-canvas/settings.json"));
  const day = (offset) => {
    const at = new Date(Date.now() + offset);
    return `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, "0")}-${String(at.getDate()).padStart(2, "0")}T09:41:00`;
  };
  assert.ok([day(0), day(-60_000)].includes(settings.clock), settings.clock);
  assert.deepEqual({ ...settings, clock: "x" }, { prepare: "python3 build.py", clock: "x", devices: { phone: { touch: true, only: true } } });
  assert.match(result.out, /^Settings: a new canvas, so every frame is taken as at \d{4}-\d\d-\d\dT09:41:00 \(the "clock" setting\), and phone frames as by touch \(devices\.phone\.touch\)/m);
  /* The plan's kit: the app compiles no specimen page. */
  assert.deepEqual(readdirSync(path.join(root, "design-canvas", "core")).sort(), ["system.ts", "types.ts"]);
  assert.deepEqual(otherFailures(check(root, skill).out), []);

  const existing = projectFrom({ tree: "plain", files: { "design-canvas/settings.json": '{ "appUrl": "http://localhost:5173" }\n' } });
  install(existing, skill);
  assert.equal(read(existing, "design-canvas/settings.json"), '{ "appUrl": "http://localhost:5173" }\n', "an existing canvas keeps its pictures");
});

test("a new Next canvas is photographed at a fixed date, and an existing Next canvas's settings are left byte for byte", () => {
  const fresh = projectFrom({ tree: "next" });
  const result = install(fresh);
  assert.equal(result.status, 0, result.out);
  const settings = JSON.parse(read(fresh, "design-canvas/settings.json"));
  assert.deepEqual(Object.keys(settings), ["clock"], "the starter fixture's dev script names no port");
  assert.ok([fixedClock(), fixedClock(new Date(Date.now() - 60_000))].includes(settings.clock), settings.clock);
  assert.match(result.out, /^Settings: a new canvas, so every frame is taken as at \d{4}-\d\d-\d\dT09:41:00 \(the "clock" setting\)\. /m);
  assert.doesNotMatch(read(fresh, "design-canvas/settings.json"), /devices|touch/, "touch only for a phone-only web app");

  const existing = projectFrom({ tree: "next", files: { "design-canvas/settings.json": '{ "appUrl": "http://localhost:3000" }\n' } });
  const again = install(existing);
  assert.equal(again.status, 0, again.out);
  assert.equal(read(existing, "design-canvas/settings.json"), '{ "appUrl": "http://localhost:3000" }\n');
  assert.doesNotMatch(again.out, /^Settings:/m);
});

test("a new iPhone or Android canvas gets no clock: a phone picture's fixed time is the device's status bar", () => {
  for (const tree of ["ios-swiftui", "android-compose"]) {
    const root = projectFrom({ tree });
    const result = install(root);
    assert.equal(result.status, 0, result.out);
    const settings = JSON.parse(read(root, "design-canvas/settings.json"));
    assert.equal(settings.clock, undefined, tree);
    assert.deepEqual(settings, PHONE_PLANS.find((one) => one.tree === tree).settings, `${tree}: only the adapter's settings`);
    assert.doesNotMatch(result.out, /"clock"|^Settings:/m, tree);
  }
});

test("an adapter plan that names a path outside the project, or a kit file the skill does not have, stops the install before anything is written", () => {
  for (const [plan, said] of [
    ['({ files: [{ path: "../outside.txt", text: "x" }] })', /the iPhone support's install plan is not valid: files\[0\]\.path "\.\.\/outside\.txt" is outside the project/],
    ['({ kit: ["nope.ts"] })', /the iPhone support's install plan is not valid: kit names nope\.ts, which is not a file of the skill's core/],
  ]) {
    const skill = skillWith({ ios: `export default { installPlan: () => ${plan} };` });
    const root = projectFrom({ tree: "ios-swiftui", git: false });
    const result = install(root, skill);
    assert.equal(result.status, 1, result.out);
    assert.match(result.out, said);
    assert.ok(!existsSync(path.join(root, "design-canvas")), "nothing written");
    assert.ok(!existsSync(path.join(path.dirname(root), "outside.txt")));
  }
});

/* ------------------------------------------------------------------ the pieces, alone */

test("kitOf: a plan's kit wins; without one, the web kit is today's three files and a phone's leaves the web specimen out", () => {
  assert.deepEqual(kitOf(projectFrom({ tree: "next", git: false })), KIT);
  assert.deepEqual(kitOf(projectFrom({ tree: "expo", git: false })), ["types.ts", "system.ts"]);
  assert.deepEqual(kitOf(projectFrom({ tree: "flutter", git: false })), ["types.ts", "system.ts"]);
  assert.deepEqual(kitOf(projectFrom({ tree: "next", git: false }), { kit: ["types.ts"] }), ["types.ts"]);
});

test("markFor, markAgain and addedLinesProblem: one mark per syntax, only lines the team's version lacks, added lines only", () => {
  assert.equal(markFor("App.xcodeproj/project.pbxproj"), "/* design-canvas:local */");
  assert.equal(markFor("app/src/debug/AndroidManifest.xml"), "<!-- design-canvas:local -->");
  assert.equal(markFor("project.yml"), "# design-canvas:local");
  assert.equal(markFor("app/build.gradle.kts"), "// design-canvas:local");
  assert.equal(markFor("Shop/ShopApp.swift"), "// design-canvas:local");

  const committed = "a\nDesignCanvas team line\nb\n";
  const work = "a\nDesignCanvas team line\nDesignCanvas.swift ref\nb\nDesignCanvas marked /* design-canvas:local */\n";
  const again = markAgain(work, committed, /DesignCanvas/, "x.pbxproj");
  assert.deepEqual(again.marked, [{ file: "x.pbxproj", line: 3, text: "DesignCanvas.swift ref" }]);
  assert.equal(again.text, "a\nDesignCanvas team line\nDesignCanvas.swift ref /* design-canvas:local */\nb\nDesignCanvas marked /* design-canvas:local */\n");

  assert.equal(addedLinesProblem("a\nb\n", "a\nx // design-canvas:local\nb\n"), null);
  assert.equal(addedLinesProblem("a\nb\n", "a\n// design-canvas:local begin\nx\n// design-canvas:local end\nb\n"), null);
  assert.match(addedLinesProblem("a\nb\n", "a\nx\nb\n"), /^line 2 \("x"\) would be committed: it ends in no design-canvas:local mark$/);
  assert.match(addedLinesProblem("a\nb\n", "a\nc // design-canvas:local\n"), /^it changes the team's line 2$/);
});
