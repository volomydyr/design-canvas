/**
 * A busy app on a slow emulator. On the real emulator under load the canvas's provider answered `where` with
 * `{ ok: false, why: "the app's main thread did not answer within 10s" }` right after a cold start, while the app was still drawing
 * its first frame, and the explorer gave up the page ("FAIL /trips ... the app's main thread did not answer within 10s"). The answer
 * is a passing state, not the app's: the compose driver asks a reading method (hello, where, tree, drew) again, a few times; a
 * press (act) is never sent twice, since the first one still runs once the main thread is free.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import { deviceFor } from "../device/index.mjs";
import * as compose from "../drivers/compose.mjs";
import { fakeWorld, record } from "./fixtures/device-records/fake-world.mjs";

let world;
before(() => {
  world = fakeWorld();
});
after(() => world.done());

const S = "emulator-5554";
const APP = "com.example.trips";
const URI = `content://${APP}.designcanvas`;
const settings = { emulator: { app: APP, driver: "compose", device: S } };
const android = () => deviceFor(settings, "android", { env: world.env, pollMs: 1 });
const said = (answer) => `Result: Bundle[{answer=${Buffer.from(JSON.stringify(answer), "utf8").toString("base64url")}}]\n`;
const answers = (method, answer, more = {}) => ({ bin: "adb", args: ["-s", S, "shell", "content", "call", "--uri", URI, "--method", method], prefix: true, stdout: said(answer), ...more });
const BUSY = { ok: false, why: "the app's main thread did not answer within 10s" };
const base = [
  { bin: "adb", args: ["devices"], stdoutFile: record("adb-devices-one.txt") },
  { bin: "adb", args: ["-s", S, "emu", "avd", "name"], stdoutFile: record("emu-avd-name-phone.txt") },
  { bin: "emulator", args: ["-list-avds"], stdoutFile: record("emulator-list-avds.txt") },
  { bin: "adb", args: ["-s", S, "shell", "cmd", "package", "resolve-activity", "--brief", "-a", "android.intent.action.MAIN", "-c", "android.intent.category.LAUNCHER", APP], stdoutFile: record("resolve-activity-trips.txt") },
];
const calls = (method) => world.calls().filter((one) => one.args.includes("content") && one.args.includes(method)).length;

test("an open whose first where finds the main thread busy asks again and opens", async () => {
  world.script([...base, answers("where", BUSY, { times: 2 }), answers("where", { ok: true, address: "/trips", press: "1", applied: true, route: "trips" })]);
  const driver = await compose.createDriver({ device: android(), settings });
  assert.deepEqual(await driver.open({ address: "/trips", press: 1, fresh: true }), { ok: true });
  assert.equal(calls("where"), 3);
});

test("a tree read while the main thread is busy is read again", async () => {
  const tree = { ok: true, density: 2.625, route: "trips", pinned: null, windows: [{ key: "r1", kind: "activity", title: null, bounds: [0, 0, 1080, 2424] }], nodes: [] };
  world.script([...base, answers("tree", BUSY, { times: 1 }), answers("tree", tree)]);
  const driver = await compose.createDriver({ device: android(), settings });
  const read = await driver.tree();
  assert.equal(read.route, "/trips");
  assert.equal(calls("tree"), 2);
});

test("a press is sent once, even when the answer says the main thread was busy", async () => {
  world.script([...base, answers("act", BUSY)]);
  const driver = await compose.createDriver({ device: android(), settings });
  const done = await driver.act({ node: { id: "r1:5", label: "Save" }, action: "tap" });
  assert.equal(done.ok, false);
  assert.equal(calls("act"), 1);
});

test("a main thread that stays busy is reported, after a few tries", async () => {
  world.script([...base, answers("where", BUSY)]);
  const driver = await compose.createDriver({ device: android(), settings });
  const opened = await driver.open({ address: "/trips", press: 1, fresh: true });
  assert.equal(opened.ok, false);
  assert.match(opened.why, /main thread did not answer/);
  assert.ok(calls("where") >= 3 && calls("where") <= 6, `asked ${calls("where")} times`);
});
