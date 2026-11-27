/**
 * The preflight reads the states file the capture runs, and reads its states however they are written.
 *
 *   node --test tool/tests/states-file.test.mjs
 *
 *   1. On a stack whose pins go through the canvas runtime (a plain web app: no package.json, pages served from public/), the
 *      capture runs design-canvas/project/states.js (`runtimeParts` in runtime-bundle.mjs). The preflight reads that file too,
 *      never asks for a states.ts the capture would not run, and names states.js when a pin is missing from it.
 *   2. A state is a function under its name, written as a property (`"name": function () {}`, `name: () => {}`) or as a method
 *      (`"name"() {}`, `name() {}`, `async name() {}`): both are names. A function the file declares for itself, a call and an
 *      `if (...) {` are not.
 *
 * No browser and no server.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import * as rules from "../preflight-rules.mjs";
import { TOOL } from "./skill-tools.mjs";

const { stateNames, unknownStates } = rules;

const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
const write = (root, rel, text) => {
  mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  writeFileSync(path.join(root, rel), text);
};

/* Written as the slide app's file was, half as properties and half as methods. */
const STATES_JS = `/** Named states, run in the page before the app's scripts. */
export const STATES = {
  "setup-hi": function () {
    localStorage.removeItem("pocket.v1");
  },
  "setup-goal"() {
    localStorage.setItem("pocket.v1.setup", "{\\"step\\": \\"goal\\"}");
  },
  readyBudget() {
    localStorage.setItem("pocket.v1", "{}");
  },
  async "setup-paste"() {
    if (window.navigator) {
      localStorage.setItem("pocket.v1.setup", "{\\"step\\": \\"paste\\"}");
    }
  },
};
function helper() {
  return 1;
}
`;

const screen = (id, extra = {}) => ({ id, label: id, route: "/", kind: "Pocket", source: ["public/index.html"], expect: ["Pocket"], ...extra });

/** A plain web app whose canvas pins states through states.js only, as the installer leaves one. */
function plainApp(screens) {
  const root = mkdtempSync(path.join(tmpdir(), "canvas-states-file-"));
  made.push(root);
  write(root, "build.py", "print('built')\n");
  write(root, "src/pocket.html", "<!doctype html><title>Pocket</title><h1>Pocket</h1>\n");
  write(root, "public/index.html", "<!doctype html><html><head><title>Pocket</title></head><body><h1>Pocket</h1><script src=\"/app.js\"></script></body></html>\n");
  write(root, "public/app.js", "document.body.dataset.ready = '1';\n");
  write(root, "design-canvas/settings.json", JSON.stringify({ prepare: "python3 build.py", prepareWatch: ["src"] }));
  write(root, "design-canvas/project/system-later.txt", "later\n");
  write(root, "design-canvas/project/states.js", STATES_JS);
  write(
    root,
    "design-canvas/generated/main.json",
    JSON.stringify({ generatedAt: "2026-11-13T18:40:00Z", pages: ["/"], kinds: [], flows: [{ id: "page-home", title: "Pocket", screens: [screen("home")], edges: [] }] }, null, 2),
  );
  write(
    root,
    "design-canvas/project/canvases/main.ts",
    `import explored from "../../generated/main.json";\n` +
      `export const MainCanvas = { title: "Pocket", flows: [...explored.flows, { id: "first-run", title: "First run", edges: [], screens: ${JSON.stringify(screens)} }] };\n`,
  );
  write(root, "design-canvas/project/flows.ts", 'import { MainCanvas } from "./canvases/main";\n\nexport const CANVASES = {\n  main: MainCanvas,\n};\n');
  return root;
}

const preflight = (root) => spawnSync(process.execPath, [path.join(TOOL, "preflight.mjs"), "--canvas", "main", "--project", root], { encoding: "utf8", timeout: 60_000 });
const lines = (out, pattern) => out.split("\n").filter((line) => pattern.test(line)).map((line) => line.trim());

test("a plain app's pins are read from states.js, the file its capture runs: no states.ts is asked for, and a missing pin names states.js", () => {
  const root = plainApp([
    screen("hi", { state: "setup-hi" }),
    screen("goal", { state: "setup-goal" }),
    screen("ready", { state: "readyBudget" }),
    screen("paste", { state: "setup-paste" }),
    screen("gone", { state: "setup-gone" }),
  ]);
  const run = preflight(root);
  const out = run.stdout + run.stderr;
  assert.deepEqual(lines(out, /states\.ts/), [], `nothing asks for a states.ts:\n${out}`);
  assert.deepEqual(
    lines(out, /pins the state/),
    ['- gone: pins the state "setup-gone", which design-canvas/project/states.js does not have, so the frame would show the default: add the state, or name one that exists'],
    `only the state the file lacks is refused, and the file named is states.js:\n${out}`,
  );
});

test("the states file is the one the capture runs: states.js where pins go through the canvas runtime, states.ts elsewhere", () => {
  const { statesFileFor } = rules;
  assert.equal(typeof statesFileFor, "function", "the preflight names the file it reads");
  assert.equal(statesFileFor({ platform: "web", stack: { kind: "plain", pin: "runtime" } }), "design-canvas/project/states.js");
  assert.equal(statesFileFor({ platform: "web", stack: { kind: "vue", pin: "runtime" } }), "design-canvas/project/states.js");
  assert.equal(statesFileFor({ platform: "web", stack: { kind: "next", pin: "layout" } }), "design-canvas/project/states.ts");
  assert.equal(statesFileFor(null), "design-canvas/project/states.ts", "no platform found: the file the pin component reads");
  assert.match(unknownStates([{ id: "x", state: "a" }], null, { file: "design-canvas/project/states.js" }).problems[0], /this project has no design-canvas\/project\/states\.js$/);
});

test("a state written as a method is a name, as one written as a property is; a declared function, a call and an if are not", () => {
  const { names } = stateNames([STATES_JS]);
  for (const name of ["setup-hi", "setup-goal", "readyBudget", "setup-paste"]) assert.ok(names.has(name), `${name} is read: ${[...names].join(", ")}`);
  for (const name of ["helper", "if", "removeItem", "setItem", "function"]) assert.ok(!names.has(name), `${name} is not a state`);
  const more = stateNames([
    "export const STATES = {\n  'menu-open'  () { open(); },\n  *gen() {},\n  plain(a, b) {\n    run(a);\n  },\n  get later() { return 1; },\n};\nwhile (x) { y(); }\nfor (const a of b) {}\nswitch (k) {}\ncatch (e) {}\n",
  ]).names;
  for (const name of ["menu-open", "gen", "plain"]) assert.ok(more.has(name), `${name} is read`);
  for (const name of ["while", "for", "switch", "catch", "open", "run"]) assert.ok(!more.has(name), `${name} is not a state`);
  assert.deepEqual(unknownStates([{ id: "m", state: "setup-goal" }, { id: "n", state: "readyBudget" }], [STATES_JS]), { problems: [], notes: [] });
});
