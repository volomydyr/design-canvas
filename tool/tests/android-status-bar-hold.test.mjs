/**
 * The Android emulator's status bar is steady in every picture. SystemUI's demo mode (the clock at 09:41, full battery and bars)
 * is set once when a run starts, and SystemUI can drop it mid-run (under load it restarts), after which pictures show the real
 * clock: a frame's picture and its Open proof, taken minutes apart, then differ by the clock. While a run holds the status bar
 * quiet, the emulator layer asserts demo mode again right before every screenshot, in one adb call; after the run gives the
 * status bar back, a screenshot sends nothing more.
 *
 * Stand-in adb (fake-bin.cjs): no emulator starts.
 *
 *   node --test tool/tests/android-status-bar-hold.test.mjs
 */
import assert from "node:assert/strict";
import path from "node:path";
import { after, before, test } from "node:test";

import { deviceFor } from "../device/index.mjs";
import { fakeWorld, record } from "./fixtures/device-records/fake-world.mjs";

let world;
before(() => {
  world = fakeWorld();
});
after(() => world.done());

const S = "emulator-5554";
const phone = () => deviceFor({ emulator: { device: S } }, "android", { env: world.env, pollMs: 1 });
const script = () =>
  world.script([
    { bin: "adb", args: ["devices"], stdoutFile: record("adb-devices-one.txt") },
    { bin: "adb", args: ["-s", S, "emu", "avd", "name"], stdoutFile: record("emu-avd-name-phone.txt") },
    { bin: "emulator", args: ["-list-avds"], stdoutFile: record("emulator-list-avds.txt") },
    { bin: "adb", args: ["-s", S, "shell", "settings", "get", "global", "sysui_demo_allowed"], stdout: "0\n" },
    { bin: "adb", args: ["-s", S, "exec-out", "screencap", "-p"], stdoutFile: record("shot-android.png") },
  ]);

/** The adb calls on the phone, from the first after `from`, each as one line without `adb -s <serial>`. */
const onPhone = () => world.lines().filter((line) => line.startsWith(`adb -s ${S} `) && !line.endsWith("emu avd name") && !line.includes("dumpsys window")).map((line) => line.slice(`adb -s ${S} `.length));
const CLOCK = "am broadcast -a com.android.systemui.demo -e command clock -e hhmm 0941";
const SHOT = "exec-out screencap -p";

test("while the status bar is held quiet, demo mode is asserted again in one call right before every screenshot", async () => {
  script();
  const layer = phone();
  assert.equal((await layer.quietStatusBar()).ok, true);
  const setUp = onPhone().length;
  assert.equal((await layer.screenshot(path.join(world.dir, "a.png"))).ok, true);
  assert.equal((await layer.screenshot(path.join(world.dir, "b.png"))).ok, true);
  const later = onPhone().slice(setUp);
  assert.equal(later.length, 4, later.join("\n"));
  for (const at of [0, 2]) {
    assert.ok(later[at].startsWith("shell ") && later[at].includes(CLOCK), `demo mode before picture ${at / 2 + 1}: ${later[at]}`);
    for (const part of ["-e command enter", "-e command battery -e level 100", "-e command network -e wifi show", "-e command notifications -e visible false"]) assert.ok(later[at].includes(part), part);
    assert.equal(later[at + 1], SHOT);
  }
});

test("another layer on the same emulator (an Open proof's) holds it too; once the run gives the status bar back, nothing more is sent", async () => {
  script();
  const run = phone();
  await run.quietStatusBar();
  const proof = phone();
  let from = onPhone().length;
  await proof.screenshot(path.join(world.dir, "c.png"));
  assert.ok(onPhone().slice(from)[0].includes(CLOCK), "the Open proof's picture holds the clock at 09:41");

  assert.equal((await run.restoreStatusBar()).ok, true);
  from = onPhone().length;
  await proof.screenshot(path.join(world.dir, "d.png"));
  assert.deepEqual(onPhone().slice(from), [SHOT]);
});

test("a screenshot outside a quiet run sends no demo commands", async () => {
  script();
  await phone().screenshot(path.join(world.dir, "e.png"));
  assert.deepEqual(onPhone(), [SHOT]);
});
