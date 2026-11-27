/**
 * A foldable's two folds as two frames of one page (`fold` on a screen): the device capture photographs the frames for the way
 * the phone is folded now, keeps the other fold's pictures, and ends with one line saying what to do next. Against the device
 * tests' stand-in `xcrun` and a recorded `simctl io enumerate` of a real iPhone Duo; no simulator is started.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";

import { captureDevice, foldNext, foldPlan } from "../capture-device.mjs";
import { deviceFor } from "../device/index.mjs";
import { encodePng } from "../device-look.mjs";
import { createFakeDriver, fakeClock } from "../drivers/fake.mjs";
import { lintDeclaration } from "../preflight-rules.mjs";
import { fakeWorld, record } from "./fixtures/device-records/fake-world.mjs";

const DUO = "E4DB9B4E-B4DA-4F03-884B-1FF12D2A3A23";
const LIST = ["simctl", "list", "devices", "available", "--json"];
const REFUSAL = "Cannot choose between 2 displays. Specify one with --display:\n    --display=3  LCD-1 (primary-1) 2007x2853\n    --display=1  LCD (primary) 1398x2034\nInvalid argument\n";
const DUO_LIST = JSON.stringify({
  devices: { "com.apple.CoreSimulator.SimRuntime.iOS-27-1": [{ udid: DUO, name: "iPhone Duo", state: "Booted", isAvailable: true, deviceTypeIdentifier: "com.apple.CoreSimulator.SimDeviceType.iPhone-Duo" }] },
});

let world;
let dir;
let black;
let lit;
before(() => {
  world = fakeWorld();
  dir = mkdtempSync(path.join(tmpdir(), "duo-folds-"));
  black = path.join(dir, "black.png");
  lit = path.join(dir, "lit.png");
  const dark = new Uint8Array(8 * 8 * 4).map((_, at) => (at % 4 === 3 ? 255 : 0));
  writeFileSync(black, encodePng({ w: 8, h: 8, data: dark }));
  writeFileSync(lit, encodePng({ w: 8, h: 8, data: dark.map(() => 255) }));
});
after(() => {
  world.done();
  rmSync(dir, { recursive: true, force: true });
});

const listed = { bin: "xcrun", args: LIST, stdout: DUO_LIST };
const refused = { bin: "xcrun", args: ["simctl", "io", DUO, "screenshot", "*"], code: 22, stderr: REFUSAL };
const enumerated = { bin: "xcrun", args: ["simctl", "io", DUO, "enumerate"], stdoutFile: record("simctl-io-enumerate-duo.txt") };
const shot = (screen, picture, times) => ({ bin: "xcrun", args: ["simctl", "io", DUO, "screenshot", `--display=${screen}`, "*"], copy: { from: picture, toArg: -1 }, ...(times ? { times } : {}) });
/* The phone folded: the inner screen black, the cover screen lit; unfolded, the other way round. */
const folded = (times) => [shot("1", lit, times), shot("3", black)];
const unfolded = (times) => [shot("1", black), shot("3", lit, times)];
const duo = () => deviceFor({ simulator: { device: DUO } }, "ios", { env: world.env, deviceHub: path.join(dir, "none.app"), simulatorApp: path.join(dir, "none.app") });

const FLOWS = `export const MAIN = { title: "Shop", flows: [{ id: "pages", title: "Pages", screens: [
  { id: "home-folded", label: "Folded", kind: "Home", route: "/home", fold: "folded" },
  { id: "home-unfolded", label: "Unfolded", kind: "Home", route: "/home", fold: "unfolded" },
  { id: "more-folded", label: "Folded", kind: "More", route: "/more", fold: "folded" },
  { id: "more-unfolded", label: "Unfolded", kind: "More", route: "/more", fold: "unfolded" },
] }] };\n`;

function project(flows = FLOWS) {
  const root = mkdtempSync(path.join(dir, "app-"));
  const put = (file, text) => {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), text);
  };
  put("package.json", JSON.stringify({ name: "shop", private: true }));
  put("design-canvas/settings.json", JSON.stringify({ simulator: { driver: "xcuitest", app: "com.example.shop", device: DUO, settle: 0 } }));
  put("design-canvas/project/flows.ts", flows);
  return { root, canvasDir: path.join(root, "design-canvas") };
}
const run = async ({ root, canvasDir }) => {
  const lines = [];
  const home = { route: "/home", surfaces: [], nodes: [] };
  const driver = createFakeDriver({ states: { home, more: { ...home, route: "/more" } }, routes: { "/home": "home", "/more": "more" } });
  const result = await captureDevice({
    root,
    canvasDir,
    slug: "main",
    device: duo(),
    driver,
    clock: fakeClock(),
    log: (line = "") => lines.push(String(line)),
    platform: "ios",
    writePictures: async (from, to, small) => {
      writeFileSync(to, readFileSync(from));
      writeFileSync(small, readFileSync(from));
    },
  });
  return { result, lines };
};
const manifest = (canvasDir) => Object.fromEntries(JSON.parse(readFileSync(path.join(canvasDir, "shots", "main", "manifest.json"), "utf8")).shots.map((one) => [one.screenId, one]));

test("the plan: frames with no fold always, a fold's frames only while the phone is folded that way, a wrong fold refused", async () => {
  const screens = [{ id: "a" }, { id: "b", fold: "folded" }, { id: "c", fold: "unfolded" }];
  const phone = (fold) => ({ label: "the iOS Simulator", foldState: async () => ({ ok: true, fold }) });
  const now = await foldPlan(phone("folded"), screens);
  assert.deepEqual([now.fold, now.now.map((one) => one.id), now.later.map((one) => one.id)], ["folded", ["a", "b"], ["c"]]);
  assert.equal(foldNext(now), "Unfold the phone, then run again: 1 frame(s) wait for the unfolded phone (c)");
  const open = await foldPlan(phone("unfolded"), screens);
  assert.equal(foldNext(open), "Fold the phone, then run again: 1 frame(s) wait for the folded phone (b)");
  assert.deepEqual((await foldPlan(phone(null), [{ id: "a" }])).later, [], "no fold declared: the phone is never asked");
  assert.match((await foldPlan(phone("folded"), [{ id: "x", fold: "half" }])).why, /fold "half" is not a fold/);
  assert.match((await foldPlan(phone(null), screens)).why, /this phone has one screen/);
  assert.match((await foldPlan({ label: "the Android emulator" }, screens)).why, /the Android emulator cannot say how it is folded/);
});

test("folded, then unfolded: two runs fill one page's two frames, each run keeps the other's pictures and says what to do next", async () => {
  const app = project();
  world.script([listed, refused, enumerated, ...folded()]);
  const first = await run(app);
  assert.deepEqual(first.result.written, ["home-folded", "more-folded"], first.result.failures.join("\n"));
  assert.deepEqual(first.result.waiting, ["home-unfolded", "more-unfolded"]);
  assert.ok(first.lines.includes("\nnext: Unfold the phone, then run again: 2 frame(s) wait for the unfolded phone (home-unfolded, more-unfolded)"), first.lines.join("\n"));

  world.script([listed, refused, enumerated, ...unfolded()]);
  const second = await run(app);
  assert.deepEqual(second.result.written, ["home-unfolded", "more-unfolded"], second.result.failures.join("\n"));
  const shots = manifest(app.canvasDir);
  assert.deepEqual(Object.keys(shots).sort(), ["home-folded", "home-unfolded", "more-folded", "more-unfolded"]);
  assert.equal(shots["home-folded"].fold, "folded");
  assert.equal(shots["home-unfolded"].fold, "unfolded");
});

test("a run where every frame waits for the other fold stops with the one line", async () => {
  const app = project();
  world.script([listed, refused, enumerated, ...folded()]);
  const { result } = await run({ ...app });
  assert.equal(result.stopped, false);
  const onlyOpen = project(FLOWS.replace(/fold: "folded"/g, 'fold: "unfolded"').replace(/-folded"/g, '-u2"'));
  world.script([listed, refused, enumerated, ...folded()]);
  const stopped = (await run(onlyOpen)).result;
  assert.equal(stopped.stopped, true);
  assert.match(stopped.failures[0], /Unfold the phone, then run again: 4 frame\(s\) wait for the unfolded phone/);
});

test("the phone folded during the run: the frame shot on the wrong screen is refused, never filed under its fold", async () => {
  const app = project();
  /* The plan's read and home-folded's two shots on the cover screen; then the phone is unfolded. */
  world.script([listed, refused, enumerated, shot("1", lit, 3), ...unfolded()]);
  const { result } = await run(app);
  assert.deepEqual(result.written, ["home-folded"]);
  assert.match(result.failures.join("\n"), /more-folded: the phone was unfolded when it was photographed, and this frame is for the folded phone/);
});

test("a page folded and unfolded at one address is two pictures, not a duplicate", () => {
  const screens = [
    { id: "home-folded", url: "/home", route: "/home", device: "phone", fold: "folded" },
    { id: "home-unfolded", url: "/home", route: "/home", device: "phone", fold: "unfolded" },
  ];
  const problems = lintDeclaration({ screens, groups: [], explorations: [], kinds: [] });
  assert.equal(problems.filter((one) => /one picture twice/.test(one)).length, 0, problems.join("\n"));
  const twice = lintDeclaration({ screens: [screens[0], { ...screens[0], id: "again" }], groups: [], explorations: [], kinds: [] });
  assert.equal(twice.filter((one) => /one picture twice/.test(one)).length, 1, "the same fold twice is still a duplicate");
});
