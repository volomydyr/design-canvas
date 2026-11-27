/**
 * A frame photographed from another app (`app`, a name in settings `apps`) is drawn by code this project does not hold, so it is
 * stamped by its declaration alone: an edit to this project's global stylesheet or sources puts it out of date nowhere (the
 * capture's own selection, the recapture plan, the preflight's live memory), and a stamp written before this rule, which still
 * lists this project's global inputs, does not either. Its own declaration still does. A frame of this project is judged as
 * before. And a capture run with `--only` says the frames it was not asked for were not checked.
 *
 *   node --test tool/tests/other-app-stamp.test.mjs
 *
 * The plans stop before a browser starts (`--plan`); one capture and one preflight run for real against a tiny server here.
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";

import { filesReachedFrom } from "../closure.mjs";
import { globalInputs, preflightFile } from "../live-pass.mjs";
import { sourceStamp } from "../pin-stamp.mjs";
import { declStamp, pictureStamp, staleFrames } from "../recapture.mjs";
import { NO_SKILL_DEPS, TOOL, toolArgs } from "./skill-tools.mjs";

const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

function write(root, rel, text) {
  const at = path.join(root, rel);
  mkdirSync(path.dirname(at), { recursive: true });
  writeFileSync(at, text);
}

/**
 * The stamp the capture wrote before this rule, for any frame: every file its sources and the global inputs reach. A frame of
 * another app declares no source, so its stamp lists the global inputs alone.
 */
function oldStamp(root, screen, declaration) {
  const sources = {};
  const slotless = {};
  for (const rel of filesReachedFrom([...(screen.source ?? []), ...globalInputs(root)], root)) {
    sources[rel] = sourceStamp(root, rel);
    if (/\.(tsx?|jsx?)$/.test(rel)) slotless[rel] = pictureStamp(readFileSync(path.join(root, rel), "utf8"));
  }
  return { product: { ...sources }, decl: declStamp(screen, declaration), sources, slotless };
}

/* `sparse`: the fixture's page is one heading, which the capture would otherwise take for a page that never drew. */
const own = { id: "home", label: "Home", route: "/home", url: "/home", view: "flow", source: ["app/home/page.tsx"], expect: ["Home"], network: [], oneViewport: true, sparse: true };
const original = { id: "home-original", label: "Home", route: "/home", url: "/home", view: "reference", app: "original", expect: ["Home"], network: [], oneViewport: true, sparse: true };

/**
 * A project with this project's frame and another app's frame, both pictured and stamped the old way, with the other app named
 * in its settings at `appAt`. Returns the project, the declaration and the plan the capture would take.
 */
function project({ appAt = "http://127.0.0.1:9" } = {}) {
  const root = mkdtempSync(path.join(tmpdir(), "canvas-other-app-stamp-"));
  made.push(root);
  write(root, "package.json", "{}\n");
  write(root, "app/globals.css", ":root { --primary: 191.3 70.9% 35.1%; }\n");
  write(root, "tailwind.config.ts", "export default { content: [] };\n");
  write(root, "app/home/page.tsx", "export default function Home() {\n  return <h1>Home</h1>;\n}\n");
  write(root, "design-canvas/settings.json", JSON.stringify({ apps: { original: appAt } }));
  const screens = [own, original].map((one) => ({ ...one }));
  const declaration = { viewport: { w: 800, h: 600 }, screens, network: [], explorations: [], successors: {} };
  const screensFile = path.join(root, "screens.json");
  const declare = () => writeFileSync(screensFile, JSON.stringify(declaration));
  declare();
  const shots = screens.map((screen) => ({ screenId: screen.id, file: `${screen.id}.webp`, hash: `${screen.id}-1`, claims: [], stable: true, controls: [], stamp: oldStamp(root, screen, declaration) }));
  write(root, "design-canvas/shots/other/manifest.json", JSON.stringify({ shots }));
  for (const shot of shots) write(root, `design-canvas/shots/other/${shot.file}`, "a picture");
  const plan = (args = []) => {
    const run = spawnSync(process.execPath, [path.join(TOOL, "capture.mjs"), "--canvas", "other", "--screens-file", screensFile, "--url", "http://127.0.0.1:9", "--plan", ...args, "--project", root], {
      cwd: root,
      encoding: "utf8",
      env: { ...process.env, CLAUDECODE: "" },
    });
    const line = run.stdout.split("\n").find((one) => one.startsWith("plan: "));
    assert.ok(line !== undefined, `capture --plan printed no plan (exit ${run.status}):\n${run.stdout}\n${run.stderr}`);
    return line.slice("plan: ".length).split(",").filter(Boolean);
  };
  const stale = () => staleFrames({ frames: screens, shots, hashOf: (rel) => sourceStamp(root, rel), declOf: (frame) => declStamp(frame, declaration), root }).stale;
  return { root, screens, declaration, declare, shots, screensFile, plan, stale };
}

const skip = NO_SKILL_DEPS ? { skip: NO_SKILL_DEPS } : {};

/* ------------------------------------------------------------------ the recapture plan (`staleFrames`) */

test("staleFrames: an edit to this project's global stylesheet puts this project's frame out of date, not another app's", () => {
  const { root, stale } = project();
  assert.deepEqual(stale(), [], "nothing changed yet");
  write(root, "app/globals.css", ":root { --primary: 186.3 70.5% 42.5%; }\n");
  assert.deepEqual(stale(), [{ id: "home", files: ["app/globals.css"], why: "edited" }]);
});

test("staleFrames: this project's sources and pin adapter reach no frame of another app; its own declaration does", () => {
  const { root, screens, stale } = project();
  write(root, "app/home/page.tsx", "export default function Home() {\n  return <h1>Home, edited</h1>;\n}\n");
  write(root, "tailwind.config.ts", "export default { content: ['app/**'] };\n");
  assert.deepEqual(stale().map((one) => one.id), ["home"]);
  screens[1].expect = ["Home", "Welcome"];
  assert.deepEqual(stale().find((one) => one.id === "home-original"), { id: "home-original", files: [], why: "declaration" });
});

test("staleFrames: another app's frame with no picture is still listed as having none", () => {
  const { shots, stale } = project();
  shots.splice(1, 1);
  assert.deepEqual(stale().find((one) => one.id === "home-original"), { id: "home-original", files: [], why: "no picture" });
});

/* ------------------------------------------------------------------ the capture's own selection (`changedSince`) */

test("capture --plan: an edit to globals.css retakes this project's frame only, though the stamp on disk lists globals.css for both", skip, () => {
  const { root, plan, shots } = project();
  assert.ok(Object.hasOwn(shots[1].stamp.sources, "app/globals.css"), "the old stamp of the other app's frame lists the global stylesheet");
  assert.deepEqual(plan(), [], "nothing changed yet");
  write(root, "app/globals.css", ":root { --primary: 186.3 70.5% 42.5%; }\n");
  assert.deepEqual(plan(), ["home"]);
});

test("capture --plan: another app's frame is retaken when its own declaration changes, and this project's frame as before", skip, () => {
  const { root, screens, declare, plan } = project();
  screens[1].expect = ["Home", "Welcome"];
  declare();
  assert.deepEqual(plan(), ["home-original"]);
  write(root, "app/home/page.tsx", "export default function Home() {\n  return <h1>Home, edited</h1>;\n}\n");
  assert.deepEqual(plan(), ["home", "home-original"]);
});

/* ------------------------------------------------------------------ a real capture and a real preflight, on a tiny server */

let server;
let base;
before(async () => {
  if (NO_SKILL_DEPS) return;
  server = http.createServer((_req, res) => {
    res.writeHead(200, { "content-type": "text/html" });
    res.end('<!doctype html><html><head><meta charset="utf-8"><title>Fixture</title></head><body style="font:16px sans-serif"><h1>Home</h1></body></html>');
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server?.close());

function run(script, root, args) {
  return new Promise((resolve) => {
    let out = "";
    const child = spawn(process.execPath, toolArgs(script, root, args), { cwd: root, env: { ...process.env, CLAUDECODE: "" } });
    child.stdout.on("data", (chunk) => (out += chunk));
    child.stderr.on("data", (chunk) => (out += chunk));
    child.on("close", (code) => resolve({ code, out }));
  });
}

test(
  "a capture stamps another app's frame by its declaration alone, and under --only says the rest were not checked",
  NO_SKILL_DEPS ? { skip: NO_SKILL_DEPS } : { timeout: 120_000 },
  async () => {
    const one = project({ appAt: base });
    const { code, out } = await run("capture.mjs", one.root, ["--canvas", "other", "--screens-file", one.screensFile, "--url", base, "--no-warm", "--no-login-check", "--no-delta", "--lanes", "1", "--only", "home-original"]);
    assert.equal(code, 0, out);
    const shots = JSON.parse(readFileSync(path.join(one.root, "design-canvas/shots/other/manifest.json"), "utf8")).shots;
    const taken = shots.find((shot) => shot.screenId === "home-original");
    assert.deepEqual(taken.stamp.sources, {}, "no file of this project");
    assert.deepEqual(taken.stamp.product, {});
    assert.equal(taken.stamp.decl, declStamp(one.screens[1], one.declaration));
    /* The frame not asked for keeps the stamp it had. */
    assert.deepEqual(shots.find((shot) => shot.screenId === "home").stamp, one.shots[0].stamp);
    assert.doesNotMatch(out, /left alone: nothing in their import closure/);
    assert.match(out, /1 not asked for with --only: their stamps were not checked/);
  },
);

/** The flows file the preflight reads: this project's frame, redesigning another app's frame in a reference flow. */
const FLOWS = (expect, extra = {}) =>
  `export const CANVASES = ${JSON.stringify({
    other: {
      title: "Other",
      note: "Fixture.",
      viewport: { w: 800, h: 600 },
      frameScale: 0.8,
      flows: [
        { id: "main", title: "Main", note: "Pages.", edges: [], screens: [{ id: "home", label: "Home", note: "The home page", kind: "Pages", route: "/home", expect: ["Home"], oneViewport: true, source: ["app/home/page.tsx"], redesigns: "home-original" }] },
        { id: "main-original", title: "Original", note: "Before.", reference: true, app: "original", edges: [], screens: [{ id: "home-original", label: "Home", note: "The home page before", route: "/home", expect, oneViewport: true, ...extra }] },
      ],
    },
  })};\n`;

test(
  "the preflight's live memory: a proof of another app's frame holds after globals.css changes, not after its own entry does",
  NO_SKILL_DEPS ? { skip: NO_SKILL_DEPS } : { timeout: 120_000 },
  async () => {
    const { root } = project({ appAt: base });
    write(root, "design-canvas/project/flows.ts", FLOWS(["Home"]));
    const preflight = () => run("preflight.mjs", root, ["--canvas", "other", "--url", base, "--live", "--no-claims", "--only", "home-original"]);
    const opened = (out) => Number(/live: opening (\d+) frame/.exec(out)?.[1] ?? 0);

    const first = await preflight();
    assert.equal(opened(first.out), 1, first.out);
    const memory = JSON.parse(readFileSync(preflightFile(path.join(root, "design-canvas"), "other"), "utf8"));
    assert.deepEqual(memory.closures[memory.frames["home-original"]?.closure], [], `no file of this project:\n${first.out}`);

    write(root, "app/globals.css", ":root { --primary: 186.3 70.5% 42.5%; }\n");
    const second = await preflight();
    assert.equal(opened(second.out), 0, second.out);
    assert.match(second.out, /live: 1 frame\(s\) proved here before/);

    write(root, "design-canvas/project/flows.ts", FLOWS(["Home"], { expectMissing: ["Gone"] }));
    const third = await preflight();
    assert.equal(opened(third.out), 1, third.out);
  },
);
