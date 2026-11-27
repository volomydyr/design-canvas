/**
 * Tests for an exploration whose originals come from another app (`today.app`) joining that app's canvas of the page.
 *
 * The options are built here (a prototype); today's page is photographed on another app named in settings `apps`. When a project
 * on this machine serves that app (its settings `appUrl` is the address `apps` names) and one of its canvases declares today's page
 * as its own screen, the exploration goes on that canvas (SKILL.md, "Options built in another app"): its option frames are
 * declared there and this map names it in `verdictsFrom`. A map that would start a canvas here instead is refused by
 * `explore-map.mjs --check` and `snap.mjs --explore` before anything is written, naming that canvas, as an exploration of a page
 * of this project that has a canvas is (`joinProblems`, rule-checks.test.mjs). Projects are found through the machine's canvas
 * list (`canvas-ports.json`, CANVAS_PORTS_FILE here).
 *
 *   node --test tool/tests/cross-app-join.test.mjs
 *
 * What these tests prove:
 *   - A `today.app` question whose page is a screen of a canvas of the project serving that app is refused, naming that canvas,
 *     its project and the `verdictsFrom` line, both by the function and by the two commands, with nothing written.
 *   - The same map passes once it names that canvas in `verdictsFrom`, or when its own canvas already exists here.
 *   - A page that app's canvases do not declare as a screen of their own (another page, a before of an exploration, a frame of
 *     a third app), an app no listed project serves and an empty canvas list leave the map to make its own canvas.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

import { joinProblems } from "../explore-map.mjs";

const TOOL = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const made = [];
const before = process.env.CANVAS_PORTS_FILE;
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
  if (before === undefined) delete process.env.CANVAS_PORTS_FILE;
  else process.env.CANVAS_PORTS_FILE = before;
});
const write = (root, file, text) => {
  mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  writeFileSync(path.join(root, file), text);
};
const folder = (name) => {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), `cross-app-join-${name}-`)));
  made.push(dir);
  return dir;
};

/**
 * The machine: a prototype whose settings name the original app, the project serving that app with a canvas of its studio page
 * (and a before of /plans, and a frame of a third app at /billing), and the canvas list naming both projects.
 */
const machine = ({ hostUrl = "http://localhost:3101", listed = true } = {}) => {
  const proto = folder("proto");
  write(proto, "package.json", JSON.stringify({ name: "prototype", private: true }));
  write(proto, "design-canvas/settings.json", JSON.stringify({ appUrl: "http://localhost:3102", apps: { original: "http://localhost:3101" } }));
  write(proto, "design-canvas/project/canvases/home.ts", `export const HomeCanvas = { title: "Home", viewport: { w: 1280, h: 860 }, flows: [{ id: "home", title: "Home", edges: [], screens: [{ id: "home", label: "Home", route: "/" }] }] };\n`);
  write(proto, "design-canvas/project/flows.ts", 'import { HomeCanvas } from "./canvases/home";\n\nexport const CANVASES = {\n  home: HomeCanvas,\n};\n');
  const host = folder("host");
  write(host, "package.json", JSON.stringify({ name: "original", private: true }));
  write(host, "design-canvas/settings.json", JSON.stringify({ appUrl: hostUrl, apps: { prototype: "http://localhost:3102", billing: "http://localhost:3105" } }));
  write(
    host,
    "design-canvas/project/canvases/studio-workspace.ts",
    `export const StudioCanvas = { title: "Studio", viewport: { w: 1440, h: 900 }, flows: [
  { id: "studio", title: "Studio", edges: [], screens: [{ id: "studio-open", label: "Studio", route: "/photo-studio?tab=models" }] },
  { id: "plans-today", title: "Today", reference: true, edges: [], screens: [{ id: "plans-today", label: "Plans", route: "/plans" }] },
  { id: "billing", title: "Billing", app: "billing", edges: [], screens: [{ id: "billing", label: "Billing", route: "/billing" }] },
] };\n`,
  );
  write(host, "design-canvas/project/flows.ts", 'import { StudioCanvas } from "./canvases/studio-workspace";\n\nexport const CANVASES = {\n  "studio-workspace": StudioCanvas,\n};\n');
  const list = folder("ports");
  const ports = path.join(list, "canvas-ports.json");
  writeFileSync(ports, JSON.stringify(listed ? { [proto]: 4100, [host]: 4101, [path.join(list, "gone")]: 4102 } : {}));
  process.env.CANVAS_PORTS_FILE = ports;
  return { proto, host, ports, canvasDir: path.join(proto, "design-canvas") };
};

const question = (id, today) => ({
  id,
  surface: `Surface ${id}`,
  title: `${id}?`,
  note: "n",
  options: 1,
  asked: "one window for one photo or ten",
  plan: [{ answers: "a" }],
  today,
  standalone: true,
  states: [{ id: "default", label: "Default", new: true }],
  cases: [],
});
const mapOf = (slug, questions, extra = {}) => ({ canvas: slug, title: "Studio window", note: "n", questions, ...extra });
const studio = { route: "/photo-studio", app: "original", expect: ["Tasks"] };

test("a question whose original is on a page another app's canvas shows is refused a canvas of its own, naming that canvas and verdictsFrom", async () => {
  const { host, canvasDir } = machine();
  const problems = await joinProblems({ canvasDir, slug: "studio-window", map: mapOf("studio-window", [question("opening", studio)]) });
  assert.equal(problems.length, 1, problems.join("\n"));
  assert.match(problems[0], /^question opening: today's page \/photo-studio on the app "original" is already on the studio-workspace canvas of /);
  assert.ok(problems[0].includes(host), "names the project that holds the canvas");
  assert.match(problems[0], /declare the options on that canvas \(SKILL\.md, "Options built in another app"\)/);
  assert.ok(problems[0].includes(`"verdictsFrom": { "project": "${host}", "canvas": "studio-workspace" }`), problems[0]);
  /* An address that ends in data is the same page whatever the record. */
  const record = mapOf("studio-window", [question("record", { route: "/photo-studio/7a1c2d3e-4b5f-4a6b-8c7d-9e0f1a2b3c4d", app: "original" })]);
  assert.deepEqual(await joinProblems({ canvasDir, slug: "studio-window", map: record }), [], "a page of its own (/photo-studio/<id>) is another page");
  /* The loopback address written another way is the same app. */
  const other = machine({ hostUrl: "http://127.0.0.1:3101/" });
  assert.equal((await joinProblems({ canvasDir: other.canvasDir, slug: "studio-window", map: mapOf("studio-window", [question("opening", studio)]) })).length, 1);
});

test("the map passes once it names that canvas, or when its canvas here already exists", async () => {
  const { host, canvasDir } = machine();
  const joined = mapOf("studio-window", [question("opening", studio)], { verdictsFrom: { project: host, canvas: "studio-workspace" } });
  assert.deepEqual(await joinProblems({ canvasDir, slug: "studio-window", map: joined }), []);
  /* A canvas of that name here already: not a new canvas, as for a page of this project. */
  assert.deepEqual(await joinProblems({ canvasDir, slug: "home", map: mapOf("home", [question("opening", studio)]) }), []);
});

test("a page the app's canvases do not show as their own, an app no listed project serves, and no canvas list make a canvas of their own", async () => {
  const { canvasDir, ports } = machine();
  const own = (today) => joinProblems({ canvasDir, slug: "studio-window", map: mapOf("studio-window", [question("q", today)]) });
  assert.deepEqual(await own({ route: "/returns", app: "original" }), [], "a page no canvas there declares");
  assert.deepEqual(await own({ route: "/plans", app: "original" }), [], "a page shown there only as an exploration's before");
  assert.deepEqual(await own({ route: "/billing", app: "original" }), [], "a page shown there only as a frame of a third app");
  /* The settings name an app no project on the canvas list serves. */
  write(path.dirname(canvasDir), "design-canvas/settings.json", JSON.stringify({ appUrl: "http://localhost:3102", apps: { original: "http://localhost:3999" } }));
  assert.deepEqual(await own(studio), []);
  /* No canvas list on this machine. */
  rmSync(ports);
  assert.deepEqual(await own(studio), []);
  const empty = machine({ listed: false });
  assert.deepEqual(await joinProblems({ canvasDir: empty.canvasDir, slug: "studio-window", map: mapOf("studio-window", [question("q", studio)]) }), []);
});

test("explore-map --check and snap --explore refuse the canvas of its own before anything is written", () => {
  const { proto, ports } = machine();
  write(proto, "design-canvas/project/explore/studio-window/map.json", JSON.stringify(mapOf("studio-window", [question("opening", studio)])));
  const env = { ...process.env, CANVAS_PORTS_FILE: ports };
  const check = spawnSync(process.execPath, [path.join(TOOL, "explore-map.mjs"), "--canvas", "studio-window", "--check", "--project", proto], { encoding: "utf8", env });
  assert.equal(check.status, 1);
  assert.match(check.stderr, /question opening: today's page \/photo-studio on the app "original" is already on the studio-workspace canvas/);
  const snap = spawnSync(process.execPath, [path.join(TOOL, "snap.mjs"), "--explore", "studio-window", "--project", proto], { encoding: "utf8", env });
  assert.equal(snap.status, 1);
  assert.match(snap.stderr, /question opening: today's page \/photo-studio on the app "original" is already on the studio-workspace canvas/);
  assert.ok(!existsSync(path.join(proto, "design-canvas", "generated")), "nothing generated");
  assert.ok(!existsSync(path.join(proto, "design-canvas", "project", "canvases", "studio-window.ts")), "no canvas file written");
});
