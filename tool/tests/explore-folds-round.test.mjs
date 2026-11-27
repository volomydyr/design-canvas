/**
 * The exploration round on a foldable, run for real: `explore-round.mjs` in a copy of the skill whose spawned tools are stubs, against
 * the device tests' stand-in `xcrun` and a recorded `simctl io enumerate` of a two-screen phone. No simulator, browser or build.
 *
 *   node --test tool/tests/explore-folds-round.test.mjs
 *
 * What these tests prove:
 *   - `--device` reaches the capture and the check, and the phone it names is the one whose fold the round reads.
 *   - Run one, on the phone held folded, asks the capture for the folded frames only, says the unfolded ones are owed in the
 *     capture's own line, and ends `ROUND CAPTURED: Unfold the phone, then run again: ...` (exit 3), never `ROUND FAIL`, while the
 *     check owes those frames.
 *   - Run two, on the other phone held unfolded, asks for the unfolded frames only, never retakes the folded ones, and ends
 *     `ROUND READY FOR REVIEW` once the check passes.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, unlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { encodePng } from "../device-look.mjs";
import { fakeWorld, record } from "./fixtures/device-records/fake-world.mjs";
import { withBeside, withGo, withReferences, withPlans } from "./plan-fixture.mjs";

const TOOL = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const SKILL = path.dirname(TOOL);
const made = [];
const temp = (name) => {
  const dir = mkdtempSync(path.join(tmpdir(), `explore-folds-round-${name}-`));
  made.push(dir);
  return dir;
};
const write = (root, rel, text) => {
  mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  writeFileSync(path.join(root, rel), text);
};

/* Two simulators of one foldable model: one held folded, one held unfolded. */
const FOLDED_PHONE = "11111111-AAAA-4000-8000-000000000001";
const UNFOLDED_PHONE = "22222222-BBBB-4000-8000-000000000002";
const OPTIONS = ["1-shelf", "2-grid", "3-list", "4-cards", "5-stack"];
const PAGES = [
  ["library-open", "Library, Unfolded", "unfolded"],
  ["library-closed", "Library, Folded", "folded"],
];
/* Each page exists today, so its original is photographed with its options, on the same fold. */
const pageOf = (fold) => (fold === "folded" ? "library-closed" : "library-open");
const frameIds = (fold) => [`${pageOf(fold)}-today`, ...OPTIONS.map((id) => `${pageOf(fold)}-${id}`)];

/* ------------------------------------------------------------------ the stubbed skill */

/**
 * The tools the round spawns, as stubs: each logs its arguments (`RP_LOG`). The capture stub writes a picture for every frame
 * `--only` names, filed under the fold its phone is held (`FOLD_OF`, by the phone `--device` names). The check stub owes a fold's
 * frames with no picture, in the device capture's own line, as the real check does.
 */
const STUBS = {
  "scripts/check-install.mjs": "",
  "scripts/install-canvas.mjs": "",
  "tool/capture-device.mjs": `
    const shotsDir = path.join(root, "design-canvas", "shots", arg("--canvas"));
    mkdirSync(shotsDir, { recursive: true });
    const file = path.join(shotsDir, "manifest.json");
    const now = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : { shots: [] };
    const fold = JSON.parse(process.env.FOLD_OF)[arg("--device")];
    /* As the round reads the phone: its lit screen's picture over a scale of 3 (8 and 12 pixels wide in this stand-in). */
    const width = fold === "folded" ? 3 : 4;
    const taken = arg("--only").split(",");
    for (const id of taken) writeFileSync(path.join(shotsDir, id + ".webp"), "picture");
    now.shots = [...now.shots.filter((one) => !taken.includes(one.screenId)), ...taken.map((id) => ({ screenId: id, file: id + ".webp", w: width, h: 874, fold, capturedAt: new Date().toISOString() }))];
    writeFileSync(file, JSON.stringify(now));`,
  "tool/preflight.mjs": "",
  "tool/serve.mjs": `console.log("the canvas: http://localhost:4999/design-canvas");`,
  "tool/check-canvas.mjs": `
    const { foldNext, otherFold } = await import(${JSON.stringify(pathToFileURL(path.join(TOOL, "capture-device.mjs")).href)});
    const file = path.join(root, "design-canvas", "shots", arg("--canvas"), "manifest.json");
    const shots = new Set((existsSync(file) ? JSON.parse(readFileSync(file, "utf8")).shots : []).map((one) => one.screenId));
    /* As the real check: --within holds it to those frames; the canvas's older frames that fail (OLD_FAILING) fail it otherwise. */
    const within = arg("--within") ? arg("--within").split(",") : null;
    const lines = JSON.parse(process.env.OLD_FAILING ?? "[]").filter((id) => !within || within.includes(id)).map((id) => id + ": failed its last capture and still shows the picture from before it");
    for (const fold of ["unfolded", "folded"]) {
      const later = JSON.parse(process.env.FRAMES).filter((one) => one.fold === fold && !shots.has(one.id) && (!within || within.includes(one.id)));
      if (later.length) lines.push(foldNext({ fold: otherFold(fold), later }));
    }
    if (lines.length) {
      console.log(lines.length + " FAILURE(S):\\n" + lines.map((one) => "  - " + one).join("\\n") + "\\n\\nFAIL (" + lines.length + "): missing state " + lines.length);
      process.exit(1);
    }
    console.log("PASS");`,
};

function stubText(body) {
  return `import { appendFileSync, existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const isMain = (() => { try { return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } })();
if (isMain) {
  const argv = process.argv.slice(2);
  const arg = (name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : null);
  const root = arg("--project") ?? arg("--target");
  appendFileSync(process.env.RP_LOG, JSON.stringify({ tool: path.basename(fileURLToPath(import.meta.url)), args: argv.filter((one, at) => one !== "--project" && argv[at - 1] !== "--project") }) + "\\n");
  ${body}
  process.exit(0);
}
`;
}

/**
 * A copy of the skill: every tool linked to the real one; the round and `project-root.mjs` (so the tools it spawns are this copy's)
 * copied; the adapter folder holding only an iPhone adapter that can do nothing but photograph on the device; the spawned tools
 * replaced by stubs. The round reads the device capture's rules from the real module, which this copy's stub re-exports.
 */
function stubbedSkill() {
  const dir = temp("skill");
  for (const sub of ["tool", "scripts"]) {
    mkdirSync(path.join(dir, sub));
    for (const name of readdirSync(path.join(SKILL, sub))) symlinkSync(path.join(SKILL, sub, name), path.join(dir, sub, name));
  }
  for (const name of ["core", "stubs", "node_modules", "package.json"]) symlinkSync(path.join(SKILL, name), path.join(dir, name));
  for (const rel of ["tool/explore-round.mjs", "tool/project-root.mjs"]) {
    rmSync(path.join(dir, rel));
    copyFileSync(path.join(SKILL, rel), path.join(dir, rel));
  }
  unlinkSync(path.join(dir, "tool", "platforms"));
  mkdirSync(path.join(dir, "tool", "platforms"));
  /* Every other platform's adapter as it is (other tools import some of them by name); the iPhone's is the stand-in below. */
  for (const name of readdirSync(path.join(TOOL, "platforms")).filter((one) => one !== "ios.mjs")) symlinkSync(path.join(TOOL, "platforms", name), path.join(dir, "tool", "platforms", name));
  /* Options in a file kind of their own, checked by the adapter, so no TypeScript is needed and no Swift registry is written. */
  write(
    dir,
    "tool/platforms/ios.mjs",
    `import path from "node:path";
export const capabilities = { capture: "device", explorer: "device", openProof: "device", system: false };
export const option = { ext: ".opt", file: (n, name) => n + "-" + name + ".opt", pattern: /^\\d+-[a-z0-9-]+\\.opt$/, idOf: (file) => path.basename(file, ".opt"), registry: () => null };
export const lintOption = (file) => ({ problems: [], newCopy: [], states: ["default"], fields: { label: path.basename(file, ".opt").slice(2), note: "A layout" } });
`,
  );
  for (const [rel, body] of Object.entries(STUBS)) {
    rmSync(path.join(dir, rel), { force: true });
    /* Tools other tools import from lend the real module's exports. */
    const reexport = ["tool/capture-device.mjs", "tool/check-canvas.mjs"].includes(rel) ? `export * from ${JSON.stringify(pathToFileURL(path.join(SKILL, rel)).href)};\n` : "";
    writeFileSync(path.join(dir, rel), `${reexport}${stubText(body)}`);
  }
  return dir;
}

/* ------------------------------------------------------------------ the project and the phones */

/** An iPhone app with a question map of one page in both folds, five options each, and its canvas declared. */
/** `hand`: the canvas exists already, written by hand with an older screen of its own, and the exploration joins it. */
function project({ hand = false } = {}) {
  const root = temp("project");
  write(root, "Shop.xcodeproj/project.pbxproj", "// !$*UTF8*$!\n");
  write(root, "design-canvas/settings.json", JSON.stringify({ simulator: { driver: "xcuitest", app: "com.example.shelf", device: FOLDED_PHONE, settle: 0 } }));
  if (!hand) write(root, "design-canvas/project/flows.ts", "export const CANVASES = {\n};\n");
  else {
    write(root, "design-canvas/project/flows.ts", 'import { ShelfCanvas } from "./canvases/shelf";\n\nexport const CANVASES = {\n  shelf: ShelfCanvas,\n};\n');
    write(
      root,
      "design-canvas/project/canvases/shelf.ts",
      'export const ShelfCanvas = { title: "Library", note: "The library app", flows: [{ id: "pages", title: "Pages", note: "The pages", screens: [{ id: "home", label: "Home", route: "/home" }], edges: [] }] };\n',
    );
  }
  const question = ([id, surface, fold]) => ({
    id,
    surface,
    fold,
    title: "How Is the Library Laid Out?",
    note: "Today the library is one long list on both screens",
    asked: "five layouts for the library, each on the inner and the outer screen",
    options: OPTIONS.length,
    plan: OPTIONS.map((one) => ({ answers: `The ${one.slice(2)} layout` })),
    today: { route: "/library" },
    standalone: true,
    reuse: [],
    states: [{ id: "default", label: "Books Listed", new: true }],
    cases: [],
  });
  write(root, "design-canvas/project/explore/shelf/map.json", JSON.stringify(withPlans({ canvas: "shelf", title: "Library", note: "How the library is laid out on a foldable", questions: PAGES.map(question) }, root)));
  for (const [page] of PAGES)
    for (const id of OPTIONS)
      write(root, `design-canvas/project/explore/shelf/${page}/${id}.opt`, `the ${id.slice(2)} layout\n`);
  /* Old enough that a run's pictures are newer than the files they were drawn from. */
  const old = new Date(Date.now() - 60_000);
  for (const [page] of PAGES) for (const id of OPTIONS) utimesSync(path.join(root, `design-canvas/project/explore/shelf/${page}/${id}.opt`), old, old);
  utimesSync(path.join(root, "design-canvas/project/explore/shelf/map.json"), old, old);
  /* The plan was shown and the reviewer said go (explore-go.mjs): the round's subject here is the folds. */
  withGo(root, "shelf");
  withReferences(root, "shelf");
  withBeside(root, "shelf");
  return root;
}

let world;
let black;
let lit;
let litWide;
before(() => {
  world = fakeWorld();
  /* The round spawns its tools with `node`, found on the stand-in PATH. */
  symlinkSync(process.execPath, path.join(world.bin, "node"));
  const dark = new Uint8Array(8 * 8 * 4).map((_, at) => (at % 4 === 3 ? 255 : 0));
  black = path.join(world.dir, "black.png");
  lit = path.join(world.dir, "lit.png");
  writeFileSync(black, encodePng({ w: 8, h: 8, data: dark }));
  writeFileSync(lit, encodePng({ w: 8, h: 8, data: dark.map(() => 255) }));
  /* The inner screen is the wider one. */
  litWide = path.join(world.dir, "lit-wide.png");
  writeFileSync(litWide, encodePng({ w: 12, h: 12, data: new Uint8Array(12 * 12 * 4).fill(255) }));
});
after(() => {
  world?.done();
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

/** The stand-in Xcode tools for a phone held `fold`: its list entry, its two screens, and the lit one. */
function phone(udid, fold) {
  const list = JSON.stringify({ devices: { "com.apple.CoreSimulator.SimRuntime.iOS-27-1": [{ udid, name: "iPhone Duo", state: "Booted", isAvailable: true, deviceTypeIdentifier: "com.apple.CoreSimulator.SimDeviceType.iPhone-Duo" }] } });
  const shot = (screen, picture) => ({ bin: "xcrun", args: ["simctl", "io", udid, "screenshot", `--display=${screen}`, "*"], copy: { from: picture, toArg: -1 } });
  return [
    { bin: "xcrun", args: ["simctl", "list", "devices", "available", "--json"], stdout: list },
    { bin: "xcrun", args: ["simctl", "list", "devicetypes", "--json"], stdout: JSON.stringify({ devicetypes: [{ identifier: "com.apple.CoreSimulator.SimDeviceType.iPhone-Duo", bundlePath: "/duo.simdevicetype" }] }) },
    { bin: "plutil", args: [], prefix: true, stdout: "3\n" },
    { bin: "xcrun", args: ["simctl", "io", udid, "screenshot", "*"], code: 22, stderr: "Cannot choose between 2 displays. Specify one with --display:\nInvalid argument\n" },
    { bin: "xcrun", args: ["simctl", "io", udid, "enumerate"], stdoutFile: record("simctl-io-enumerate-duo.txt") },
    { bin: "xcrun", args: ["devicectl"], prefix: true, code: 1, stderr: "no devicectl here" },
    ...(fold === "folded" ? [shot("1", lit), shot("3", black)] : [shot("1", black), shot("3", litWide)]),
  ];
}

/** A real run of the round in the stubbed skill, on the phone `device` names. */
function round(skill, root, device, fold, env = {}, args = []) {
  const log = path.join(skill, "log.jsonl");
  writeFileSync(log, "");
  world.script(phone(device, fold));
  const frames = PAGES.flatMap(([page, , pageFold]) => ["today", ...OPTIONS].map((id) => ({ id: `${page}-${id}`, fold: pageFold })));
  return new Promise((done) => {
    const child = spawn(process.execPath, [path.join(skill, "tool", "explore-round.mjs"), "--canvas", "shelf", "--device", device, ...args, "--project", root], {
      cwd: root,
      env: {
        ...world.env,
        RP_LOG: log,
        /* The linked tools find this copy's adapter folder and stubs, not the real skill's. */
        NODE_OPTIONS: "--preserve-symlinks",
        FOLD_OF: JSON.stringify({ [FOLDED_PHONE]: "folded", [UNFOLDED_PHONE]: "unfolded" }),
        FRAMES: JSON.stringify(frames),
        ...env,
        CANVAS_SWAP_RATE_MB: "1000000",
        CANVAS_SERVER_LIMIT_GB: "1000",
      },
    });
    let output = "";
    child.stdout.on("data", (chunk) => (output += chunk));
    child.stderr.on("data", (chunk) => (output += chunk));
    child.on("close", (status) => {
      const steps = readFileSync(log, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line));
      done({ status, output, argsOf: (name) => steps.find((one) => one.tool === name)?.args ?? null });
    });
  });
}
const onlyOf = (args) => args[args.indexOf("--only") + 1].split(",");

test("run one on the folded phone owes the unfolded frames and ends ROUND CAPTURED; run two on the unfolded phone takes them and is ready", async () => {
  const skill = stubbedSkill();
  const root = project();

  const one = await round(skill, root, FOLDED_PHONE, "folded");
  assert.equal(one.status, 3, one.output);
  const capture = one.argsOf("capture-device.mjs");
  assert.ok(capture, one.output);
  assert.deepEqual(onlyOf(capture), frameIds("folded"), "only the folded frames are asked for");
  assert.equal(capture[capture.indexOf("--device") + 1], FOLDED_PHONE, "the capture is on the phone --device names");
  const check = one.argsOf("check-canvas.mjs");
  assert.equal(check[check.indexOf("--device") + 1], FOLDED_PHONE, "and so is the check");
  const owedLine = `Unfold the phone, then run again: 6 frame(s) wait for the unfolded phone (${frameIds("unfolded").join(", ")})`;
  assert.ok(one.output.includes(owedLine), one.output);
  const last = one.output.trim().split("\n").at(-1);
  assert.equal(last, `ROUND CAPTURED: ${owedLine} (check: every other frame passed)`);
  assert.doesNotMatch(one.output, /ROUND FAIL|from the check: Unfold/, "owed, never failed");

  const two = await round(skill, root, UNFOLDED_PHONE, "unfolded");
  assert.equal(two.status, 0, two.output);
  const second = two.argsOf("capture-device.mjs");
  assert.deepEqual(onlyOf(second), frameIds("unfolded"), "only the unfolded frames: the folded ones keep their pictures");
  assert.equal(second[second.indexOf("--device") + 1], UNFOLDED_PHONE);
  assert.equal(two.output.trim().split("\n").at(-1), "ROUND READY FOR REVIEW (check: PASS)");
  const shots = JSON.parse(readFileSync(path.join(root, "design-canvas/shots/shelf/manifest.json"), "utf8")).shots;
  assert.deepEqual(shots.map((one) => `${one.screenId}:${one.fold}`).sort(), [...frameIds("folded").map((id) => `${id}:folded`), ...frameIds("unfolded").map((id) => `${id}:unfolded`)].sort());

  /* Run three on the folded phone again: nothing changed, nothing is taken, nothing owed. */
  const three = await round(skill, root, FOLDED_PHONE, "folded");
  assert.equal(three.status, 0, three.output);
  assert.equal(three.argsOf("capture-device.mjs"), null, "no capture: every picture is current");
  assert.ok(existsSync(path.join(root, "design-canvas/shots/shelf/manifest.json")));
});

test("on a canvas whose older screens fail, the round checks only the exploration's frames: owed folds still end ROUND CAPTURED, and the last line says what was not rechecked", async () => {
  const skill = stubbedSkill();
  const root = project({ hand: true });
  const failing = { OLD_FAILING: JSON.stringify(["home"]) };
  const unchecked = "the canvas's other screens were not rechecked in this run";

  const one = await round(skill, root, FOLDED_PHONE, "folded", failing);
  assert.equal(one.status, 3, one.output);
  assert.match(one.output, /added the exploration to the shelf canvas, beside its own screens/);
  const check = one.argsOf("check-canvas.mjs");
  const within = check[check.indexOf("--within") + 1].split(",").sort();
  assert.deepEqual(within, [...frameIds("folded"), ...frameIds("unfolded")].sort(), "the check is held to the exploration's own frames");
  const capture = one.argsOf("capture-device.mjs");
  assert.ok(!onlyOf(capture).includes("home"), "and the capture never takes the canvas's own screens");
  const last = one.output.trim().split("\n").at(-1);
  assert.match(last, /^ROUND CAPTURED: Unfold the phone, then run again: 6 frame\(s\) wait for the unfolded phone \(/);
  assert.ok(last.includes(`(check: every other frame passed; ${unchecked}: node `) && last.endsWith("/tool/check-canvas.mjs --canvas shelf checks them)"), last);
  assert.doesNotMatch(one.output, /ROUND FAIL|home: failed its last capture/);

  const two = await round(skill, root, UNFOLDED_PHONE, "unfolded", failing);
  assert.equal(two.status, 0, two.output);
  assert.ok(two.output.trim().split("\n").at(-1).startsWith(`ROUND READY FOR REVIEW (check: PASS; ${unchecked}: `), two.output);
});

test("a round that fails on one of its own frames still names the frames the other fold owes", async () => {
  const skill = stubbedSkill();
  const root = project({ hand: true });
  const one = await round(skill, root, FOLDED_PHONE, "folded", { OLD_FAILING: JSON.stringify(["home", "library-closed-1-shelf"]) });
  assert.equal(one.status, 1, one.output);
  assert.match(one.output, /from the check: library-closed-1-shelf: failed its last capture/);
  assert.doesNotMatch(one.output, /from the check: home:/, "the canvas's own screens are not checked here");
  const last = one.output.trim().split("\n").at(-1);
  assert.match(last, /^ROUND FAIL \(check: FAIL \(2\).*\)\. Once fixed: Unfold the phone, then run again: 6 frame\(s\) wait for the unfolded phone \(/);
});

test("--all on one phone owes the other fold's frames, and the next run on the other phone really takes them", async () => {
  const skill = stubbedSkill();
  const root = project();
  assert.equal((await round(skill, root, FOLDED_PHONE, "folded")).status, 3);
  assert.equal((await round(skill, root, UNFOLDED_PHONE, "unfolded")).status, 0);
  const all = await round(skill, root, UNFOLDED_PHONE, "unfolded", {}, ["--all"]);
  assert.equal(all.status, 3, all.output);
  assert.deepEqual(onlyOf(all.argsOf("capture-device.mjs")), frameIds("unfolded"), "this fold's frames, all of them");
  assert.match(all.output.trim().split("\n").at(-1), /^ROUND CAPTURED: Fold the phone, then run again: 6 frame\(s\) wait for the folded phone/);
  const paid = await round(skill, root, FOLDED_PHONE, "folded");
  assert.equal(paid.status, 0, paid.output);
  assert.deepEqual(onlyOf(paid.argsOf("capture-device.mjs")), frameIds("folded"), "the owed frames are taken again, not let off");
  const settled = await round(skill, root, FOLDED_PHONE, "folded");
  assert.equal(settled.status, 0, settled.output);
  assert.equal(settled.argsOf("capture-device.mjs"), null, "and then nothing is due or owed");
});
